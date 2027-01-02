/**
 * Test tích hợp đóng tài khoản (T162; WF-02 D6 + bổ sung 29/11; SRS UC-ACC-02, BR-P21, MSG23):
 * `AccountClosureService.requestClosure` / `previewClosure`, `LoyaltyService.forfeitOnClosure`,
 * `earnForSession` từ chối ví đóng, `closure_refunded_at`.
 *
 * Vì sao tồn tại: đóng tài khoản là một transaction ghi sổ cái, refund, điểm, thẻ và đăng nhập; mọi
 * điều kiện chặn và việc tuần tự hoá với top-up / bắt đầu sạc chỉ kiểm được trên Postgres thật. Ca
 * đua được ép thứ tự tất định: một transaction "cổng" giữ khoá ví, các bên xếp hàng (thấy qua
 * `pg_stat_activity`), rồi cổng COMMIT — hàng đợi khoá dòng của Postgres là FIFO.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AccountClosureService } from '../src/billing/account-closure.service.js';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import type { BackgroundWorkConfig } from '../src/billing/background-work.config.js';
import {
  AccountAlreadyClosed,
  ClosureNotAllowed,
  LedgerPostRejected,
  TopUpRejected,
} from '../src/billing/billing-errors.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { RefundService } from '../src/billing/refund.service.js';
import { TopUpService } from '../src/billing/top-up.service.js';
import { VnpayAdapter, vnpSecureHash, vnpSignData } from '../src/billing/vnpay.adapter.js';
import type { VnpayConfig } from '../src/billing/vnpay.config.js';
import { createDb, Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { hasUnsettledSession } from '../src/sessions/unsettled-sessions.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const LOCK_WAIT_TIMEOUT_MS = 5000;
const IP = '203.0.113.7';
const VNPAY: VnpayConfig = {
  configured: true,
  tmnCode: 'TESTTMN1',
  hashSecret: 'TESTSECRETNOTREAL',
  payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  returnUrl: 'http://localhost:3000/billing/vnpay/return',
};
const WORK: BackgroundWorkConfig = {
  enabled: true,
  intervalMs: 30_000,
  batchSize: 20,
  leaseMs: 120_000,
};
const POLICY: ChargePolicy = {
  minimumStartVnd: 50_000,
  cutoffReserveVnd: 10_000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 3000,
  stationStaleAfterMs: 600_000,
};

describeDb('đóng tài khoản tài xế (T162, D6)', () => {
  let db: Db;
  let seq = 0;
  let txn = 90_000_000;
  const runner = { register: jest.fn(), kick: jest.fn() } as unknown as BackgroundWorkRunner;
  let ledger: CreditLedgerService;
  let loyalty: LoyaltyService;
  let refunds: RefundService;
  let topUps: TopUpService;
  let closure: AccountClosureService;
  let charging: DriverChargingService;
  let admin: number;
  let logSpy: jest.SpyInstance;

  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const one = async (sql: string, params: unknown[] = []) => (await q(sql, params))[0]!;
  const num = async (sql: string, params: unknown[] = []) =>
    Number(Object.values(await one(sql, params))[0]);

  async function inTx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await db.$client.connect();
    try {
      await c.query('BEGIN');
      const r = await work(c);
      await c.query('COMMIT');
      return r;
    } catch (err) {
      await c.query('ROLLBACK');
      throw err;
    } finally {
      c.release();
    }
  }

  async function rejection(p: Promise<unknown>): Promise<unknown> {
    try {
      await p;
    } catch (err) {
      return err;
    }
    throw new Error('kỳ vọng bị từ chối nhưng đã chạy được');
  }

  /** Chờ tới khi có đúng `n` backend đứng chờ khoá (trong DB này). */
  async function waitForLockWaiters(n: number): Promise<void> {
    const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
    for (;;) {
      const waiting = await num(
        `SELECT count(*)::int FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (waiting >= n) return;
      if (Date.now() > deadline) throw new Error(`chỉ ${waiting}/${n} backend chờ khoá`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  /** Transaction "cổng" giữ khoá ví tới khi gọi `release` (COMMIT). */
  async function gate(accountId: number) {
    const c = await db.$client.connect();
    await c.query('BEGIN');
    await c.query('SELECT 1 FROM credit_accounts WHERE id=$1 FOR UPDATE', [accountId]);
    return {
      c,
      release: async () => {
        await c.query('COMMIT');
        c.release();
      },
    };
  }

  // ------------------------------------------------------------------ fixture
  interface Driver {
    driver: number;
    account: number;
    loyaltyAccount: number;
  }

  async function newDriver(): Promise<Driver> {
    seq += 1;
    const driver = await num(
      `INSERT INTO users (email, full_name, role, phone_number)
       VALUES ($1, 'Tài Xế', 'driver', $2) RETURNING id`,
      [`ac-${seq}@t162.test`, `+8490${String(1_000_000 + seq).slice(-7)}`],
    );
    await q(
      `INSERT INTO drivers (user_id, consent_version, consent_given_at) VALUES ($1, 'v1', now())`,
      [driver],
    );
    const ids = await ledger.ensureAccounts(driver);
    return { driver, account: ids.creditAccountId, loyaltyAccount: ids.loyaltyAccountId };
  }

  /** Top-up đã cộng tiền (INSERT `credited` + `post top_up`), `completed_at` lùi `minutesAgo`. */
  async function credited(d: Driver, amount: number, discount = 0, minutesAgo = 60) {
    seq += 1;
    const id = await num(
      `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, points_redeemed,
         points_discount_vnd, amount_paid_vnd, status, gateway_transaction_no, idempotency_key,
         expires_at, created_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'credited', $7, $8, now() + interval '15 minutes',
         now() - interval '2 days', now() - make_interval(mins => $9))
       RETURNING id`,
      [
        `ACREF${seq}`,
        d.account,
        amount,
        discount / 10,
        discount,
        amount - discount,
        String(60_000_000 + seq),
        `ac-key-${seq}`,
        minutesAgo,
      ],
    );
    await ledger.post(db.$client, d.account, 'top_up', amount, { topUpId: id });
    return id;
  }

  async function earn(d: Driver, points: number, expiresIn = '6 months') {
    await q(
      `INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,expires_at)
       SELECT $1,coalesce(max(entry_no),0)+1,'earn',$2,now()+$3::interval
       FROM loyalty_transactions WHERE loyalty_account_id=$1`,
      [d.loyaltyAccount, points, expiresIn],
    );
    await q('UPDATE loyalty_accounts SET points_balance=points_balance+$2 WHERE id=$1', [
      d.loyaltyAccount,
      points,
    ]);
  }

  let station: { op: number; site: number };
  async function connector(): Promise<{ cp: number; connector: number }> {
    seq += 1;
    const cp = await num(
      `INSERT INTO charge_points (serial_number, display_code, site_id) VALUES ($1, $2, $3)
       RETURNING id`,
      [`AC-CP-${seq}`, `PM-AC-${String(seq).padStart(4, '0')}`, station.site],
    );
    const conn = await num(
      'INSERT INTO connectors (charge_point_id, connector_no) VALUES ($1, 1) RETURNING id',
      [cp],
    );
    return { cp, connector: conn };
  }

  type SessionOpts = {
    status?: string;
    stopped?: boolean;
    origin?: string;
    payment?: string;
  };
  async function session(d: Driver, o: SessionOpts = {}): Promise<number> {
    const { cp, connector: conn } = await connector();
    return num(
      `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin, payment_mode,
         status, cp_started_at, received_started_at, meter_start_wh, driver_id,
         received_stopped_at, cp_stopped_at, meter_stop_wh, energy_wh)
       VALUES ($1, $2, 1, $3, $4, $5, $6, now() - interval '2 hours', now() - interval '2 hours', 0,
         $7, CASE WHEN $8 THEN now() - interval '1 hour' END,
         CASE WHEN $8 THEN now() - interval '1 hour' END, CASE WHEN $8 THEN 1000 END,
         CASE WHEN $8 THEN 1000 END)
       RETURNING id`,
      [
        conn,
        cp,
        `AC${seq}`,
        o.origin ?? 'rfid',
        o.payment ?? 'csms_billed',
        o.status ?? 'active',
        d.driver,
        o.stopped ?? false,
      ],
    );
  }

  /** Bảng kê cho phiên (F1): session_debit 0 + earn 0 thật qua service. */
  async function statement(d: Driver, sessionId: number) {
    await inTx(async (c) => {
      const debit = await ledger.post(c, d.account, 'session_debit', 0, { sessionId });
      const e = await loyalty.earnForSession(c, d.driver, sessionId, 0);
      await c.query(
        `INSERT INTO charging_statements (session_id, driver_id, energy_wh, amount_vnd, earned_points,
           debit_id, loyalty_entry_id) VALUES ($1, $2, 1000, 0, 0, $3, $4)`,
        [sessionId, d.driver, debit.id, e.id],
      );
    });
  }

  async function vehicle(d: Driver): Promise<number> {
    seq += 1;
    const model = await num(
      `INSERT INTO vehicle_models (brand, model_name) VALUES ('B', $1) RETURNING id`,
      [`ACM${seq}`],
    );
    return num(
      `INSERT INTO vehicles (driver_id, vehicle_model_id, plate_number) VALUES ($1, $2, $3)
       RETURNING id`,
      [d.driver, model, `51K-${String(seq).padStart(5, '0')}`],
    );
  }

  async function intent(
    d: Driver,
    state: string,
    sessionId: number | null = null,
    c: Pick<PoolClient, 'query'> = db.$client,
  ): Promise<number> {
    const { connector: conn } = await connector();
    const veh = await vehicle(d);
    seq += 1;
    return Number(
      (
        await c.query<{ id: string }>(
          `INSERT INTO driver_charge_intents (driver_id, vehicle_id, connector_id, id_tag,
             idempotency_key, request_hash, energy_limit_wh, reserved_vnd, state, session_id)
           VALUES ($1, $2, $3, $4, $5, 'h', 1000, 0, $6, $7) RETURNING id`,
          [d.driver, veh, conn, `ACI${seq}`, `ac-i-${seq}`, state, sessionId],
        )
      ).rows[0]!.id,
    );
  }

  const hold = (d: Driver, sessionId: number, state = 'held') =>
    q(
      `INSERT INTO rfid_credit_holds (session_id, credit_account_id, amount_vnd, reason, state,
         released_at) VALUES ($1, $2, 0, 'live_start', $3::varchar, CASE WHEN $3::varchar = 'released' THEN now() END)`,
      [sessionId, d.account, state],
    );
  const stopJob = (sessionId: number, state: string) =>
    q(
      `INSERT INTO rfid_stop_jobs (session_id, reason, attempt_limit, state, exhausted_at)
       VALUES ($1, 'insufficient_credit', 4, $2::varchar, CASE WHEN $2::varchar = 'exhausted' THEN now() END)`,
      [sessionId, state],
    );

  async function card(d: Driver | null, status: string): Promise<number> {
    seq += 1;
    return num(
      `INSERT INTO rfid_cards (card_identifier, card_kind, driver_id, status)
       VALUES ($1, 'online', $2, $3) RETURNING id`,
      [`ACCARD${seq}`, d?.driver ?? null, status],
    );
  }

  /** Top-up thật: `create` → IPN đã ký → `credited`. */
  async function realTopUp(d: Driver, amountVnd: number): Promise<number> {
    const { topUp } = await topUps.create(d.driver, `ac-topup-${++seq}`, { amountVnd }, IP);
    const ref = String(
      (await one('SELECT gateway_reference FROM top_ups WHERE id=$1', [topUp.topUpId]))[
        'gateway_reference'
      ],
    );
    const p: Record<string, string> = {
      vnp_TmnCode: VNPAY.tmnCode,
      vnp_Amount: String(topUp.amountPaidVnd * 100),
      vnp_BankCode: 'NCB',
      vnp_BankTranNo: 'VNP14000000',
      vnp_CardType: 'ATM',
      vnp_OrderInfo: `Nap tien PowerMe ${ref}`,
      vnp_PayDate: '20261129103000',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: String(++txn),
      vnp_TxnRef: ref,
    };
    const reply = await topUps.applyPaymentResult({
      ...p,
      vnp_SecureHash: vnpSecureHash(vnpSignData(p), VNPAY.hashSecret),
    });
    expect(reply.RspCode).toBe('00');
    return topUp.topUpId;
  }

  const close = (d: Driver, waiveBalance = false) =>
    closure.requestClosure(d.driver, { waiveBalance });
  const blockersOf = async (p: Promise<unknown>) => {
    const err = await rejection(p);
    expect(err).toBeInstanceOf(ClosureNotAllowed);
    return (err as ClosureNotAllowed).blockers;
  };
  const accountRow = (d: Driver) =>
    one(
      `SELECT status::text, balance_vnd::int AS balance, closed_at, closure_refunded_at
       FROM credit_accounts WHERE id=$1`,
      [d.account],
    );
  const adjustments = (d: Driver) =>
    q(
      `SELECT adjustment_reason::text AS reason, amount_vnd::int AS amount FROM credit_transactions
       WHERE credit_account_id=$1 AND transaction_type='adjustment' ORDER BY entry_no`,
      [d.account],
    );
  async function expectInvariant(d: Driver) {
    const sum = await num(
      'SELECT coalesce(sum(amount_vnd),0)::bigint FROM credit_transactions WHERE credit_account_id=$1',
      [d.account],
    );
    expect(Number((await accountRow(d))['balance'])).toBe(sum);
  }

  beforeAll(async () => {
    db = createDb(DATABASE_URL as string);
    await resetAndMigrate(db.$client);
    ledger = new CreditLedgerService(db);
    loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
    refunds = new RefundService(db);
    topUps = new TopUpService(
      db,
      ledger,
      loyalty,
      new VnpayAdapter(VNPAY),
      runner,
      WORK,
      undefined,
      refunds,
    );
    closure = new AccountClosureService(db, ledger, loyalty, refunds);
    charging = new DriverChargingService(
      db,
      new ConnectionRegistry(db),
      new ChargeSettlementService(db, ledger, loyalty, POLICY),
      POLICY,
    );
    const op = await num(
      "INSERT INTO operators(tax_code,legal_name) VALUES('T162','T162 Op') RETURNING id",
    );
    const site = await num(
      "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T162',$1,'T162 Site') RETURNING id",
      [op],
    );
    station = { op, site };
    admin = await num(
      `INSERT INTO users (email, full_name, role) VALUES ('ac-admin@t162.test', 'A', 'admin')
       RETURNING id`,
    );
    await q('INSERT INTO admins (user_id) VALUES ($1)', [admin]);
  });
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  // ------------------------------------------------------------------ đóng thành công
  describe('đóng thành công (D6 d–j)', () => {
    it('chia newest-first, mỗi phần ≤ tiền đã trả; refund account_closure; số dư 0; log account_closed', async () => {
      const d = await newDriver();
      const old = await credited(d, 100_000, 0, 300);
      const mid = await credited(d, 50_000, 0, 200);
      const newest = await credited(d, 30_000, 0, 100);
      await inTx((c) => ledger.post(c, d.account, 'refund', -100_000)); // đã tiêu bớt
      // số dư 80.000 → newest 30.000, mid 50.000, old không đụng
      const { result, replayed } = await close(d);
      expect(replayed).toBe(false);
      expect(result).toMatchObject({
        closed: true,
        refundTotalVnd: 80_000,
        nonRefundableVnd: 0,
        waivedVnd: 0,
        pointsForfeited: 0,
      });
      expect(result.closureRef).toMatch(new RegExp(`^DC-${d.driver}-\\d{14}$`));
      const rows = await q(
        `SELECT top_up_id::int, amount_vnd::int, status::text, kind::text, requested_by
         FROM refunds WHERE id = ANY($1::bigint[]) ORDER BY id`,
        [result.refundIds],
      );
      expect(rows).toEqual([
        {
          top_up_id: newest,
          amount_vnd: 30_000,
          status: 'requested',
          kind: 'account_closure',
          requested_by: null,
        },
        {
          top_up_id: mid,
          amount_vnd: 50_000,
          status: 'requested',
          kind: 'account_closure',
          requested_by: null,
        },
      ]);
      expect(await num('SELECT count(*)::int FROM refunds WHERE top_up_id=$1', [old])).toBe(0);
      // T233: refund do tài xế đóng tài khoản → payment_status_events nguồn system, actor NULL.
      expect(
        await q(
          `SELECT ref_id::text AS ref, from_status, to_status, source::text AS source, actor_user_id
           FROM payment_status_events WHERE kind = 'refund' AND ref_id = ANY($1::bigint[])
           ORDER BY id`,
          [result.refundIds],
        ),
      ).toEqual(
        result.refundIds.map((ref) => ({
          ref,
          from_status: null,
          to_status: 'requested',
          source: 'system',
          actor_user_id: null,
        })),
      );
      const acc = await accountRow(d);
      expect(acc).toMatchObject({ status: 'closed', balance: 0, closure_refunded_at: null });
      expect(acc['closed_at']).toBeInstanceOf(Date);
      expect(await adjustments(d)).toEqual([]);
      await expectInvariant(d);
      const logs = logSpy.mock.calls
        .map((c) => String(c[0]))
        .filter((m) => m.includes('"event":"account_closed"'))
        .map((m) => JSON.parse(m));
      expect(logs).toEqual([
        expect.objectContaining({
          driver_id: d.driver,
          refund_ids: result.refundIds,
          refund_total_vnd: 80_000,
          waive: false,
          closure_ref: result.closureRef,
        }),
      ]);
    });

    it('phần dư không hoàn được (giảm giá bằng điểm) → một dòng closure_non_refundable, số dư 0', async () => {
      const d = await newDriver();
      const t = await credited(d, 100_000, 20_000); // credit 100.000, trả 80.000
      const { result } = await close(d);
      expect(result).toMatchObject({ refundTotalVnd: 80_000, nonRefundableVnd: 20_000 });
      expect(
        await one('SELECT top_up_id::int, amount_vnd::int FROM refunds WHERE id=$1', [
          result.refundIds[0],
        ]),
      ).toEqual({ top_up_id: t, amount_vnd: 80_000 });
      expect(await adjustments(d)).toEqual([{ reason: 'closure_non_refundable', amount: -20_000 }]);
      expect(await accountRow(d)).toMatchObject({ status: 'closed', balance: 0 });
      await expectInvariant(d);
    });

    it('số dư 0 → không refund, closure_refunded_at = closed_at', async () => {
      const d = await newDriver();
      const { result } = await close(d);
      expect(result).toMatchObject({ refundIds: [], refundTotalVnd: 0, nonRefundableVnd: 0 });
      const acc = await accountRow(d);
      expect(acc['closure_refunded_at']).toEqual(acc['closed_at']);
    });

    it('waive: không refund, một dòng closure_waiver, closure_refunded_at = closed_at, số dư 0', async () => {
      const d = await newDriver();
      await credited(d, 100_000, 20_000);
      const { result } = await close(d, true);
      expect(result).toMatchObject({
        refundIds: [],
        refundTotalVnd: 0,
        nonRefundableVnd: 0,
        waivedVnd: 100_000,
      });
      expect(await adjustments(d)).toEqual([{ reason: 'closure_waiver', amount: -100_000 }]);
      expect(
        await num(
          `SELECT count(*)::int FROM refunds f JOIN top_ups t ON t.id=f.top_up_id
           WHERE t.credit_account_id=$1`,
          [d.account],
        ),
      ).toBe(0);
      const acc = await accountRow(d);
      expect(acc).toMatchObject({ status: 'closed', balance: 0 });
      expect(acc['closure_refunded_at']).toEqual(acc['closed_at']);
      await expectInvariant(d);
    });

    it('điểm về 0 bằng một dòng expire (expires_at NULL); thẻ active → blocked, thẻ khác không đụng', async () => {
      const d = await newDriver();
      const other = await newDriver();
      await earn(d, 700);
      await earn(d, 300, '2 months');
      const active = await card(d, 'active');
      const blocked = await card(d, 'blocked');
      const othersCard = await card(other, 'active');
      const unlinked = await card(null, 'unlinked');
      const { result } = await close(d);
      expect(result.pointsForfeited).toBe(1000);
      expect(
        await q(
          `SELECT transaction_type::text AS type, points::int, expires_at FROM loyalty_transactions
           WHERE loyalty_account_id=$1 AND transaction_type='expire'`,
          [d.loyaltyAccount],
        ),
      ).toEqual([{ type: 'expire', points: -1000, expires_at: null }]);
      expect(
        await num('SELECT points_balance FROM loyalty_accounts WHERE id=$1', [d.loyaltyAccount]),
      ).toBe(0);
      const status = async (id: number) =>
        await one('SELECT status::text, driver_id::int FROM rfid_cards WHERE id=$1', [id]);
      expect(await status(active)).toEqual({ status: 'blocked', driver_id: d.driver });
      expect(await status(blocked)).toEqual({ status: 'blocked', driver_id: d.driver });
      expect(await status(othersCard)).toEqual({ status: 'active', driver_id: other.driver });
      expect((await status(unlinked))['status']).toBe('unlinked');
    });

    it('users.account_status = closed và token_version tăng 1', async () => {
      const d = await newDriver();
      await close(d);
      expect(
        await one('SELECT account_status::text, token_version FROM users WHERE id=$1', [d.driver]),
      ).toEqual({ account_status: 'closed', token_version: 1 });
    });

    it('T228 self_close qua state machine: một dòng user_status_events, actor = chính tài xế, lý do cố định', async () => {
      const d = await newDriver();
      await close(d);
      expect(
        await q(
          `SELECT event::text, from_status::text, to_status::text, actor_user_id::int AS actor, reason
           FROM user_status_events WHERE user_id=$1`,
          [d.driver],
        ),
      ).toEqual([
        {
          event: 'self_close',
          from_status: 'active',
          to_status: 'closed',
          actor: d.driver,
          reason: 'driver_self_close',
        },
      ]);
    });

    it('preview khớp kết quả đóng (hai phương án)', async () => {
      const d = await newDriver();
      await credited(d, 100_000, 20_000);
      await earn(d, 500);
      const preview = await closure.previewClosure(d.driver);
      expect(preview).toEqual({
        balanceVnd: 100_000,
        refundableVnd: 80_000,
        nonRefundableVnd: 20_000,
        waivedVnd: 100_000,
        pointsForfeited: 500,
        blockers: [],
        subscription: null,
      });
      const { result } = await close(d);
      expect(result).toMatchObject({
        refundTotalVnd: preview.refundableVnd,
        nonRefundableVnd: preview.nonRefundableVnd,
        pointsForfeited: preview.pointsForfeited,
      });
      await expect(closure.previewClosure(d.driver)).rejects.toBeInstanceOf(AccountAlreadyClosed);
    });

    it('closure_refunded_at ghi khi refund account_closure cuối done (confirmDone)', async () => {
      const d = await newDriver();
      await credited(d, 30_000, 0, 200);
      await credited(d, 20_000, 0, 100);
      const { result } = await close(d);
      expect(result.refundIds).toHaveLength(2);
      await refunds.confirmDone(Number(result.refundIds[0]), `ACRF${++seq}`, admin);
      expect((await accountRow(d))['closure_refunded_at']).toBeNull();
      await refunds.confirmDone(Number(result.refundIds[1]), `ACRF${++seq}`, admin);
      expect((await accountRow(d))['closure_refunded_at']).toBeInstanceOf(Date);
    });
  });

  // ------------------------------------------------------------------ gọi lại
  describe('gọi lại → kết quả cũ (D6 b)', () => {
    it('dựng theo adjustment_reason và expire NULL; closureRef không đổi; không ghi thêm', async () => {
      const d = await newDriver();
      // Dòng manual trước khi đóng (không bao giờ được đếm) + điểm đã hết hạn theo lô.
      await inTx((c) =>
        ledger.post(c, d.account, 'adjustment', 5_000, { adjustmentReason: 'manual' }),
      );
      await credited(d, 100_000, 20_000);
      await earn(d, 400, '1 second');
      await earn(d, 600);
      await new Promise((r) => setTimeout(r, 1100));
      await inTx((c) => loyalty.expireDueForAccount(c, d.loyaltyAccount));
      const first = await close(d);
      // 105.000: hoàn 80.000, dư 25.000 (gồm 5.000 manual); điểm còn 600.
      expect(first.result).toMatchObject({
        refundTotalVnd: 80_000,
        nonRefundableVnd: 25_000,
        pointsForfeited: 600,
      });
      const count = () =>
        num(
          `SELECT (SELECT count(*) FROM credit_transactions WHERE credit_account_id=$1)
             + (SELECT count(*) FROM loyalty_transactions WHERE loyalty_account_id=$2)
             + (SELECT count(*) FROM refunds)`,
          [d.account, d.loyaltyAccount],
        );
      const before = await count();
      const again = await close(d);
      expect(again).toEqual({ result: first.result, replayed: true });
      expect(await close(d, true)).toEqual({ result: first.result, replayed: true });
      expect(await count()).toBe(before);
    });

    it('kết quả cũ của waive', async () => {
      const d = await newDriver();
      await credited(d, 40_000);
      const first = await close(d, true);
      expect((await close(d)).result).toEqual(first.result);
    });
  });

  // ------------------------------------------------------------------ blockers
  describe('điều kiện chặn (D6 c + bổ sung 29/11, MSG23)', () => {
    async function expectBlocked(d: Driver, expected: object[]) {
      const blockers = await blockersOf(close(d));
      expect(blockers).toEqual(expected);
      expect((await closure.previewClosure(d.driver)).blockers).toEqual(expected);
      expect((await accountRow(d))['status']).not.toBe('closed');
      expect(
        await one('SELECT account_status::text, token_version FROM users WHERE id=$1', [d.driver]),
      ).toEqual({ account_status: 'active', token_version: 0 });
    }

    it('in_shortfall → negative_balance', async () => {
      const d = await newDriver();
      await inTx((c) =>
        ledger.post(c, d.account, 'adjustment', -7_000, { adjustmentReason: 'manual' }),
      );
      await expectBlocked(d, [{ code: 'negative_balance', balanceVnd: -7_000 }]);
    });

    it('top-up pending → top_up_pending', async () => {
      const d = await newDriver();
      const { topUp } = await topUps.create(d.driver, `ac-p-${++seq}`, { amountVnd: 100_000 }, IP);
      await expectBlocked(d, [{ code: 'top_up_pending', topUpId: String(topUp.topUpId) }]);
    });

    it('intent pending chưa có phiên → session_unsettled intent_id', async () => {
      const d = await newDriver();
      const i = await intent(d, 'sent');
      await expectBlocked(d, [{ code: 'session_unsettled', intentId: String(i) }]);
      expect(await hasUnsettledSession(db.$client, d.driver)).toBe(true);
    });

    it.each([
      ['active', false],
      ['orphaned', false],
      ['review', false],
      ['closed', true],
      ['reconciled', true],
    ])('phiên %s (stopped=%p) chưa có bảng kê → session_unsettled', async (status, stopped) => {
      const d = await newDriver();
      const s = await session(d, { status, stopped });
      await expectBlocked(d, [{ code: 'session_unsettled', sessionId: String(s) }]);
    });

    it('phiên app (app_qr) chưa xong cũng chặn', async () => {
      const d = await newDriver();
      const s = await session(d, { origin: 'app_qr', status: 'stopping' });
      await expectBlocked(d, [{ code: 'session_unsettled', sessionId: String(s) }]);
    });

    it('job settlement pending của phiên reconciled có stop → session_unsettled', async () => {
      const d = await newDriver();
      const s = await session(d, { status: 'reconciled', stopped: true });
      await q(
        `INSERT INTO charge_settlement_jobs (session_id, reason) VALUES ($1, 'awaiting_reconciliation')
         ON CONFLICT (session_id) DO UPDATE SET state='pending'`,
        [s],
      );
      await expectBlocked(d, [{ code: 'session_unsettled', sessionId: String(s) }]);
    });

    it("job ineligible (reason 'ineligible') trên phiên reconciled có stop vẫn chặn", async () => {
      const d = await newDriver();
      const s = await session(d, { status: 'reconciled', stopped: true });
      await q(
        `INSERT INTO charge_settlement_jobs (session_id, state, reason) VALUES ($1, 'ineligible', 'ineligible')
         ON CONFLICT (session_id) DO UPDATE SET state='ineligible', reason='ineligible'`,
        [s],
      );
      await expectBlocked(d, [{ code: 'session_unsettled', sessionId: String(s) }]);
    });

    it('refund requested và failed chặn (mọi kind); done không chặn', async () => {
      const d = await newDriver();
      const a = await credited(d, 50_000, 0, 300);
      const b = await credited(d, 50_000, 0, 200);
      const c = await credited(d, 50_000, 0, 100);
      const ra = (await topUps.refund(a, admin)).refundId;
      const rb = (await topUps.refund(b, admin)).refundId;
      const rc = (await topUps.refund(c, admin)).refundId;
      await refunds.markFailed(rb, 'cổng từ chối', admin);
      await refunds.confirmDone(rc, `ACRF${++seq}`, admin);
      await expectBlocked(d, [
        { code: 'refund_open', refundId: String(ra), kind: 'top_up' },
        { code: 'refund_open', refundId: String(rb), kind: 'top_up' },
      ]);
      await refunds.confirmDone(ra, `ACRF${++seq}`, admin);
      await refunds.redo(rb, admin);
      await refunds.confirmDone(rb, `ACRF${++seq}`, admin);
      expect((await close(d)).replayed).toBe(false);
    });

    it('hold RFID held chặn; nhả xong (có bảng kê) thì đóng được', async () => {
      const d = await newDriver();
      const s = await session(d, { status: 'reconciled', stopped: true });
      await hold(d, s);
      await expectBlocked(d, [
        { code: 'session_unsettled', sessionId: String(s) },
        { code: 'rfid_hold', sessionId: String(s) },
      ]);
      await statement(d, s);
      await q(
        "UPDATE rfid_credit_holds SET state='released', released_at=now(), updated_at=now() WHERE session_id=$1",
        [s],
      );
      expect((await close(d)).replayed).toBe(false);
    });

    it('stop job đang retry chặn rfid_hold; completed / exhausted không chặn', async () => {
      const d = await newDriver();
      const s1 = await session(d, { status: 'reconciled', stopped: false });
      const s2 = await session(d, { status: 'reconciled', stopped: false });
      const s3 = await session(d, { status: 'reconciled', stopped: false });
      await stopJob(s1, 'retry');
      await stopJob(s2, 'completed');
      await stopJob(s3, 'exhausted');
      await expectBlocked(d, [{ code: 'rfid_hold', sessionId: String(s1) }]);
    });

    it('nhiều blocker cùng lúc → đủ danh sách theo thứ tự mã, preview và POST cùng mã', async () => {
      const d = await newDriver();
      const t = await credited(d, 50_000);
      const r = (await topUps.refund(t, admin)).refundId;
      await inTx((c) =>
        ledger.post(c, d.account, 'adjustment', -1_000, { adjustmentReason: 'manual' }),
      );
      const s = await session(d, { status: 'active' });
      await hold(d, s);
      const i = await intent(d, 'accepted');
      await expectBlocked(d, [
        { code: 'negative_balance', balanceVnd: -1_000 },
        { code: 'session_unsettled', sessionId: String(s) },
        { code: 'session_unsettled', intentId: String(i) },
        { code: 'refund_open', refundId: String(r), kind: 'top_up' },
        { code: 'rfid_hold', sessionId: String(s) },
      ]);
    });

    it('đặt chỗ active (giữ 20.000 đ) → reservation_active reservation_no; huỷ rồi đóng lại được (T228b)', async () => {
      const d = await newDriver();
      await credited(d, 50_000);
      const { connector: conn } = await connector();
      const veh = await vehicle(d);
      const no = await num(
        `INSERT INTO reservations (driver_id, connector_id, hold_mode, expires_at, vehicle_id,
           delivery_state) VALUES ($1, $2, 'reserve_now', now() + interval '10 minutes', $3, 'accepted')
         RETURNING reservation_no`,
        [d.driver, conn, veh],
      );
      await expectBlocked(d, [{ code: 'reservation_active', reservationNo: no }]);
      // Đặt chỗ kết thúc (huỷ miễn phí) → hết chặn, đóng hoàn đủ số dư (đặt chỗ không ghi sổ khi giữ).
      await q(
        `UPDATE reservations SET status='cancelled_free', updated_at=now(), status_occurred_at=now()
         WHERE reservation_no=$1`,
        [no],
      );
      expect((await closure.previewClosure(d.driver)).blockers).toEqual([]);
      const closed = await close(d);
      expect(closed.replayed).toBe(false);
      expect(closed.result).toMatchObject({ refundTotalVnd: 50_000 });
      expect((await accountRow(d))['status']).toBe('closed');
    });
  });

  // ------------------------------------------------------------------ phiên đã xong về tiền
  describe('phiên đã xong về tiền không chặn (F1–F3)', () => {
    it('F3: phiên reconciled không có stop, kèm intent accepted và hold held → đóng được', async () => {
      const d = await newDriver();
      const s = await session(d, { status: 'reconciled', stopped: false });
      await intent(d, 'accepted', s);
      await hold(d, s);
      expect(await hasUnsettledSession(db.$client, d.driver)).toBe(false);
      expect((await closure.previewClosure(d.driver)).blockers).toEqual([]);
      expect((await close(d)).replayed).toBe(false);
    });

    it('F3 nhưng stop job đang retry → chặn rfid_hold', async () => {
      const d = await newDriver();
      const s = await session(d, { status: 'reconciled', stopped: false });
      await intent(d, 'effect', s);
      await hold(d, s);
      await stopJob(s, 'retry');
      expect(await blockersOf(close(d))).toEqual([{ code: 'rfid_hold', sessionId: String(s) }]);
    });

    it('F2: phiên failed không chặn; F1: phiên có bảng kê không chặn; phiên unattributed không tính', async () => {
      const d = await newDriver();
      await session(d, { status: 'failed' });
      const paid = await session(d, { status: 'reconciled', stopped: true });
      await statement(d, paid);
      await session(d, { status: 'active', payment: 'unattributed' });
      expect((await close(d)).replayed).toBe(false);
    });
  });

  // ------------------------------------------------------------------ nạp bù rồi đóng
  it('in_shortfall → nạp thật (create + IPN) → active → đóng được, hoàn đúng top-up vừa nạp', async () => {
    const d = await newDriver();
    await inTx((c) =>
      ledger.post(c, d.account, 'adjustment', -20_000, { adjustmentReason: 'manual' }),
    );
    expect((await accountRow(d))['status']).toBe('in_shortfall');
    const t = await realTopUp(d, 100_000);
    expect(await accountRow(d)).toMatchObject({ status: 'active', balance: 80_000 });
    const { result } = await close(d);
    expect(result).toMatchObject({ refundTotalVnd: 80_000, nonRefundableVnd: 0 });
    expect(
      await one('SELECT top_up_id::int, amount_vnd::int FROM refunds WHERE id=$1', [
        result.refundIds[0],
      ]),
    ).toEqual({ top_up_id: t, amount_vnd: 80_000 });
  });

  // ------------------------------------------------------------------ sau khi đóng
  it('earnForSession từ chối tài khoản closed (account_closed), không ghi gì', async () => {
    const d = await newDriver();
    const s = await session(d, { status: 'reconciled', stopped: true });
    await statement(d, s); // để phiên không chặn đóng
    const s2 = await session(d, { status: 'failed' });
    await close(d);
    const err = await rejection(inTx((c) => loyalty.earnForSession(c, d.driver, s2, 10)));
    expect(err).toBeInstanceOf(LedgerPostRejected);
    expect((err as LedgerPostRejected).reason).toBe('account_closed');
  });

  // ------------------------------------------------------------------ đua
  describe('đua (khoá credit_accounts trước mọi kiểm tra)', () => {
    it('đóng xếp trước tạo top-up → top-up bị từ chối account_closed, không có pending', async () => {
      const d = await newDriver();
      await credited(d, 50_000);
      const g = await gate(d.account);
      const closing = close(d);
      await waitForLockWaiters(1);
      const creating = topUps.create(d.driver, `ac-race-${++seq}`, { amountVnd: 100_000 }, IP);
      await waitForLockWaiters(2);
      await g.release();
      expect((await closing).replayed).toBe(false);
      const err = await rejection(creating);
      expect(err).toBeInstanceOf(TopUpRejected);
      expect((err as TopUpRejected).code).toBe('account_closed');
      expect(
        await num(
          "SELECT count(*)::int FROM top_ups WHERE credit_account_id=$1 AND status='pending'",
          [d.account],
        ),
      ).toBe(0);
    });

    it('tạo top-up xếp trước đóng → đóng bị chặn top_up_pending, tài khoản không closed', async () => {
      const d = await newDriver();
      const g = await gate(d.account);
      const creating = topUps.create(d.driver, `ac-race-${++seq}`, { amountVnd: 100_000 }, IP);
      await waitForLockWaiters(1);
      const closing = close(d);
      await waitForLockWaiters(2);
      await g.release();
      const { topUp } = await creating;
      expect(await blockersOf(closing)).toEqual([
        { code: 'top_up_pending', topUpId: String(topUp.topUpId) },
      ]);
      expect((await accountRow(d))['status']).toBe('active');
    });

    it('đóng xếp trước bắt đầu sạc (DriverChargingService.start thật) → start credit_unavailable', async () => {
      const d = await newDriver();
      const { connector: conn } = await connector();
      const veh = await vehicle(d);
      const g = await gate(d.account);
      const closing = close(d);
      await waitForLockWaiters(1);
      const starting = charging.start(d.driver, `ac-start-${++seq}`, {
        connectorId: conn,
        vehicleId: veh,
        mode: 'energy_kwh',
        energyLimitWh: 10_000,
      } as Parameters<typeof charging.start>[2]);
      await waitForLockWaiters(2);
      await g.release();
      expect((await closing).replayed).toBe(false);
      await expect(starting).rejects.toMatchObject({ code: 'credit_unavailable' });
      expect(
        await num('SELECT count(*)::int FROM driver_charge_intents WHERE driver_id=$1', [d.driver]),
      ).toBe(0);
    });

    it('bắt đầu sạc (giữ khoá ví, ghi intent như start) xếp trước đóng → đóng bị chặn session_unsettled', async () => {
      const d = await newDriver();
      const c = await db.$client.connect();
      let i = 0;
      try {
        await c.query('BEGIN');
        await c.query('SELECT 1 FROM credit_accounts WHERE id=$1 FOR UPDATE', [d.account]);
        i = await intent(d, 'sent', null, c);
        const closing = close(d);
        await waitForLockWaiters(1);
        await c.query('COMMIT');
        expect(await blockersOf(closing)).toEqual([
          { code: 'session_unsettled', intentId: String(i) },
        ]);
      } finally {
        c.release();
      }
    });

    it('hai lệnh đóng song song → ghi sổ đúng một lần, cả hai cùng kết quả', async () => {
      const d = await newDriver();
      await credited(d, 60_000, 10_000);
      await earn(d, 200);
      const g = await gate(d.account);
      const a = close(d);
      const b = close(d);
      await waitForLockWaiters(2);
      await g.release();
      const [ra, rb] = await Promise.all([a, b]);
      expect(ra.result).toEqual(rb.result);
      expect([ra.replayed, rb.replayed].sort()).toEqual([false, true]);
      expect(
        await num(
          `SELECT count(*)::int FROM credit_transactions WHERE credit_account_id=$1
           AND transaction_type IN ('refund','adjustment')`,
          [d.account],
        ),
      ).toBe(2);
      expect(
        await num(
          `SELECT count(*)::int FROM loyalty_transactions WHERE loyalty_account_id=$1
           AND transaction_type='expire'`,
          [d.loyaltyAccount],
        ),
      ).toBe(1);
      await expectInvariant(d);
    });
  });
});
