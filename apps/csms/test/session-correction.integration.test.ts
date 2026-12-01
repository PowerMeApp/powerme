/**
 * T151 — Admin sửa số tiền phiên bằng bút toán bù (`SessionCorrectionService`), trên Postgres thật.
 *
 * Vì sao tồn tại: phiên csms_billed đã quyết toán bị trừ sai trả lại tiền bằng một dòng
 * `adjustment` DƯƠNG lý do `session_correction` (không bao giờ sửa `session_debit`), kèm đảo điểm
 * đã earn theo tỉ lệ (BR-P37) không để điểm âm. Test chứng minh: số tiền / người ghi / ghi chú trên
 * dòng sổ, trần theo số đã trừ (kể cả hai request song song), Idempotency-Key (gửi lại, khác nội
 * dung, cùng key hai phiên song song), điểm cộng dồn và phần không trừ được, sổ điểm phát lại đúng
 * sau khi đảo (redeem / hết hạn / đóng tài khoản), số dư âm được gỡ, đóng tài khoản hoàn cả phần đã
 * bù. Route HTTP: `admin-sessions-route.integration.test.ts`.
 *
 * Dữ liệu dựng như account-closure: top-up `credited` + `post top_up`, phiên đã dừng `reconciled`,
 * quyết toán = `post session_debit` + `earnForSession` + `charging_statements` trong một transaction.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AccountClosureService } from '../src/billing/account-closure.service.js';
import { SessionCorrectionRejected } from '../src/billing/billing-errors.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { RefundService } from '../src/billing/refund.service.js';
import {
  SessionCorrectionService,
  type SessionCorrectionInput,
} from '../src/billing/session-correction.service.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { evaluateOnlineCard } from '../src/sessions/card-eligibility.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const POLICY: ChargePolicy = {
  minimumStartVnd: 50_000,
  cutoffReserveVnd: 10_000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 3000,
  stationStaleAfterMs: 600_000,
};
const NOTE = 'Tru sai kWh do tru bao loi cong to';

describeDb('T151 Admin sửa số tiền phiên bằng bút toán bù', () => {
  let db: Db;
  let seq = 0;
  let ledger: CreditLedgerService;
  let loyalty: LoyaltyService;
  let service: SessionCorrectionService;
  let closure: AccountClosureService;
  let charging: DriverChargingService;
  let admin: number;
  let site: number;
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
  const codeOf = async (p: Promise<unknown>) => {
    const err = await rejection(p);
    expect(err).toBeInstanceOf(SessionCorrectionRejected);
    return (err as SessionCorrectionRejected).code;
  };

  // ------------------------------------------------------------------ fixture
  interface Driver {
    driver: number;
    account: number;
    loyaltyAccount: number;
    email: string;
  }

  async function newDriver(): Promise<Driver> {
    seq += 1;
    const email = `sc-${seq}@t151.test`;
    const driver = await num(
      `INSERT INTO users (email, full_name, role) VALUES ($1, 'Tài Xế', 'driver') RETURNING id`,
      [email],
    );
    await q(
      `INSERT INTO drivers (user_id, consent_version, consent_given_at) VALUES ($1, 'v1', now())`,
      [driver],
    );
    const ids = await ledger.ensureAccounts(driver);
    return { driver, account: ids.creditAccountId, loyaltyAccount: ids.loyaltyAccountId, email };
  }

  /** Top-up đã cộng tiền; `discount` = phần giảm bằng điểm (points_redeemed = discount / 10). */
  async function credited(d: Driver, amount: number, discount = 0): Promise<number> {
    seq += 1;
    const id = await num(
      `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, points_redeemed,
         points_discount_vnd, amount_paid_vnd, status, gateway_transaction_no, idempotency_key,
         expires_at, created_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'credited', $7, $8, now() + interval '15 minutes',
         now() - interval '2 days', now() - interval '1 hour')
       RETURNING id`,
      [
        `SCREF${seq}`,
        d.account,
        amount,
        discount / 10,
        discount,
        amount - discount,
        String(70_000_000 + seq),
        `sc-key-${seq}`,
      ],
    );
    await ledger.post(db.$client, d.account, 'top_up', amount, { topUpId: id });
    return id;
  }

  /** Phiên đã dừng, `reconciled`. */
  async function session(d: Driver | null, payment = 'csms_billed'): Promise<number> {
    seq += 1;
    const cp = await num(
      `INSERT INTO charge_points (serial_number, display_code, site_id) VALUES ($1, $2, $3)
       RETURNING id`,
      [`SC-CP-${seq}`, `PM-SC-${String(seq).padStart(4, '0')}`, site],
    );
    const conn = await num(
      'INSERT INTO connectors (charge_point_id, connector_no) VALUES ($1, 1) RETURNING id',
      [cp],
    );
    return num(
      `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin, payment_mode,
         status, cp_started_at, received_started_at, meter_start_wh, driver_id,
         received_stopped_at, cp_stopped_at, meter_stop_wh, energy_wh)
       VALUES ($1, $2, 1, $3, 'rfid', $4, 'reconciled', now() - interval '2 hours',
         now() - interval '2 hours', 0, $5, now() - interval '1 hour', now() - interval '1 hour',
         20000, 20000)
       RETURNING id`,
      [conn, cp, `SC${seq}`, payment, d?.driver ?? null],
    );
  }

  /** Quyết toán như charge-settlement: session_debit + earn + bảng kê, một transaction. */
  async function billed(d: Driver, amount: number, points = Math.floor(amount / 1000)) {
    const id = await session(d);
    await inTx(async (c) => {
      const debit = await ledger.post(c, d.account, 'session_debit', -amount, { sessionId: id });
      const e = await loyalty.earnForSession(c, d.driver, id, points);
      await c.query(
        `INSERT INTO charging_statements (session_id, driver_id, energy_wh, amount_vnd, earned_points,
           debit_id, loyalty_entry_id) VALUES ($1, $2, 20000, $3, $4, $5, $6)`,
        [id, d.driver, amount, points, debit.id, e.id],
      );
    });
    return id;
  }

  let keySeq = 0;
  const key = () => `t151-key-${++keySeq}-abcdef`;
  const input = (
    sessionId: number,
    amountVnd: number,
    over: Partial<SessionCorrectionInput> = {},
  ): SessionCorrectionInput => ({
    sessionId,
    adminUserId: admin,
    amountVnd,
    note: NOTE,
    idempotencyKey: key(),
    ...over,
  });

  const accountRow = (d: Driver) =>
    one(`SELECT status::text, balance_vnd::int AS balance FROM credit_accounts WHERE id=$1`, [
      d.account,
    ]);
  async function expectInvariant(d: Driver) {
    const sum = await num(
      'SELECT coalesce(sum(amount_vnd),0)::bigint FROM credit_transactions WHERE credit_account_id=$1',
      [d.account],
    );
    expect(Number((await accountRow(d))['balance'])).toBe(sum);
  }
  /** points_balance = Σ points ≥ 0, và sổ phát lại theo lô không lỗi (summary dùng replayLots). */
  async function points(d: Driver): Promise<{ balance: number; live: number }> {
    const balance = await num('SELECT points_balance::int FROM loyalty_accounts WHERE id=$1', [
      d.loyaltyAccount,
    ]);
    const sum = await num(
      'SELECT coalesce(sum(points),0)::int FROM loyalty_transactions WHERE loyalty_account_id=$1',
      [d.loyaltyAccount],
    );
    expect(balance).toBe(sum);
    expect(balance).toBeGreaterThanOrEqual(0);
    const summary = await loyalty.summary(db.$client, d.driver);
    return { balance, live: summary.pointsAvailable };
  }
  const corrections = (sessionId: number) =>
    q(
      `SELECT amount_vnd::int AS amount, created_by_user_id::int AS by, note, idempotency_key AS key,
         points_reversed AS rev, points_not_reversed AS nrev
       FROM credit_transactions WHERE session_id=$1 AND adjustment_reason='session_correction'
       ORDER BY entry_no`,
      [sessionId],
    );
  const adjustRows = (d: Driver) =>
    q(
      `SELECT points::int AS points, session_id::int AS session, expires_at FROM loyalty_transactions
       WHERE loyalty_account_id=$1 AND transaction_type='adjust' ORDER BY entry_no`,
      [d.loyaltyAccount],
    );
  const counts = async (d: Driver) => ({
    credit: await num('SELECT count(*)::int FROM credit_transactions WHERE credit_account_id=$1', [
      d.account,
    ]),
    loyalty: await num(
      'SELECT count(*)::int FROM loyalty_transactions WHERE loyalty_account_id=$1',
      [d.loyaltyAccount],
    ),
  });

  beforeAll(async () => {
    db = createDb(DATABASE_URL as string);
    await resetAndMigrate(db.$client);
    ledger = new CreditLedgerService(db);
    loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
    service = new SessionCorrectionService(db, ledger, loyalty);
    closure = new AccountClosureService(db, ledger, loyalty, new RefundService(db));
    charging = new DriverChargingService(
      db,
      new ConnectionRegistry(db),
      new ChargeSettlementService(db, ledger, loyalty, POLICY),
      POLICY,
    );
    const op = await num(
      "INSERT INTO operators(tax_code,legal_name) VALUES('T151','T151 Op') RETURNING id",
    );
    site = await num(
      "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T151',$1,'T151 Site') RETURNING id",
      [op],
    );
    admin = await num(
      `INSERT INTO users (email, full_name, role) VALUES ('sc-admin@t151.test', 'A', 'admin')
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

  // ------------------------------------------------------------------ ghi tiền
  it('TC-F06-09 T151-01 sửa thành công: dòng adjustment session_correction, session_debit không đổi, số dư tăng, có người ghi + ghi chú; log không có ghi chú', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 80_000);
    const debitBefore = await one(
      "SELECT id, amount_vnd::int AS amount, balance_after_vnd::int AS after FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'",
      [s],
    );
    const k = key();
    const { result, replayed } = await service.correct(
      input(s, 30_000, { note: `  ${NOTE}  `.trim(), idempotencyKey: k }),
    );

    expect(replayed).toBe(false);
    expect(result).toMatchObject({
      sessionId: s,
      amountVnd: 30_000,
      balanceAfterVnd: 150_000,
      correctedVnd: 30_000,
      correctableVnd: 50_000,
      createdBy: { id: admin, email: 'sc-admin@t151.test' },
      note: NOTE,
    });
    expect(await corrections(s)).toEqual([
      { amount: 30_000, by: admin, note: NOTE, key: k, rev: 30, nrev: 0 },
    ]);
    const row = await one(
      'SELECT transaction_type::text AS type, balance_after_vnd::int AS after FROM credit_transactions WHERE id=$1',
      [result.id],
    );
    expect(row).toEqual({ type: 'adjustment', after: 150_000 });
    expect(
      await one(
        "SELECT id, amount_vnd::int AS amount, balance_after_vnd::int AS after FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'",
        [s],
      ),
    ).toEqual(debitBefore);
    expect(await accountRow(d)).toEqual({ status: 'active', balance: 150_000 });
    await expectInvariant(d);

    const logged = logSpy.mock.calls
      .map((c) => c[0])
      .find((m) => m?.msg === 'session_credit_correction');
    expect(logged).toEqual({
      msg: 'session_credit_correction',
      session_id: s,
      admin_id: admin,
      credit_transaction_id: result.id,
      amount_vnd: 30_000,
      points_reversed: 30,
      points_not_reversed: 0,
    });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain(NOTE);
  });

  it('TC-F06-10 T151-02 nhiều lần sửa cộng dồn; lần vượt số đã trừ → correction_exceeds_debit, không ghi gì', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 80_000);
    await service.correct(input(s, 30_000));
    const second = await service.correct(input(s, 49_000));
    expect([second.result.correctedVnd, second.result.correctableVnd]).toEqual([79_000, 1_000]);
    const before = await counts(d);
    expect(await codeOf(service.correct(input(s, 1_001)))).toBe('correction_exceeds_debit');
    expect(await counts(d)).toEqual(before);
    const last = await service.correct(input(s, 1_000));
    expect([last.result.correctedVnd, last.result.correctableVnd]).toEqual([80_000, 0]);
    expect(await codeOf(service.correct(input(s, 1)))).toBe('correction_exceeds_debit');
    expect((await accountRow(d))['balance']).toBe(200_000);
    await expectInvariant(d);
  });

  it('TC-F06-11 T151-03 gửi lại cùng Idempotency-Key cùng nội dung → kết quả cũ, không thêm dòng tiền / điểm', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 80_000);
    const k = key();
    const first = await service.correct(input(s, 20_000, { idempotencyKey: k }));
    await service.correct(input(s, 10_000));
    const before = await counts(d);
    const again = await service.correct(input(s, 20_000, { idempotencyKey: k }));
    expect(again.replayed).toBe(true);
    // Số của lần sửa đó, không phải trạng thái hiện tại (đã có lần sửa sau).
    expect(again.result).toEqual(first.result);
    expect(await counts(d)).toEqual(before);
  });

  it('TC-F06-11 T151-04 cùng key, khác số tiền / ghi chú / phiên → idempotency_conflict, không ghi gì', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 80_000);
    const other = await billed(d, 10_000);
    const k = key();
    await service.correct(input(s, 20_000, { idempotencyKey: k }));
    const before = await counts(d);
    expect(await codeOf(service.correct(input(s, 20_001, { idempotencyKey: k })))).toBe(
      'idempotency_conflict',
    );
    expect(
      await codeOf(service.correct(input(s, 20_000, { idempotencyKey: k, note: `${NOTE}!` }))),
    ).toBe('idempotency_conflict');
    expect(await codeOf(service.correct(input(other, 20_000, { idempotencyKey: k })))).toBe(
      'idempotency_conflict',
    );
    expect(await counts(d)).toEqual(before);
  });

  it('TC-F06-11 T151-04b cùng key, hai phiên khác nhau chạy song song → một bên ghi, bên kia idempotency_conflict, không sót dòng điểm', async () => {
    const a = await newDriver();
    const b = await newDriver();
    await credited(a, 200_000);
    await credited(b, 200_000);
    const sa = await billed(a, 80_000);
    const sb = await billed(b, 80_000);
    const k = key();
    const [ra, rb] = await Promise.allSettled([
      service.correct(input(sa, 40_000, { idempotencyKey: k })),
      service.correct(input(sb, 40_000, { idempotencyKey: k })),
    ]);
    const settled = [ra, rb];
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(SessionCorrectionRejected);
    expect((failed.reason as SessionCorrectionRejected).code).toBe('idempotency_conflict');
    const loser = ra.status === 'rejected' ? a : b;
    expect(await adjustRows(loser)).toEqual([]);
    expect((await accountRow(loser))['balance']).toBe(120_000);
    expect((await points(loser)).balance).toBe(80);
    await expectInvariant(a);
    await expectInvariant(b);
  });

  it('TC-F06-12 T151-06 phiên unattributed / chưa có session_debit → session_not_billed; không có phiên → not_found', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const unattributed = await session(null, 'unattributed');
    const notSettled = await session(d);
    expect(await codeOf(service.correct(input(unattributed, 1_000)))).toBe('session_not_billed');
    expect(await codeOf(service.correct(input(notSettled, 1_000)))).toBe('session_not_billed');
    expect(await codeOf(service.correct(input(999_999_999, 1_000)))).toBe('not_found');
    expect(
      await num(
        "SELECT count(*)::int FROM credit_transactions WHERE adjustment_reason='session_correction' AND session_id = ANY($1)",
        [[unattributed, notSettled]],
      ),
    ).toBe(0);
  });

  it('TC-F06-12 T151-07 ví đã đóng → account_closed, không ghi gì', async () => {
    const d = await newDriver();
    await credited(d, 100_000);
    const s = await billed(d, 80_000);
    const closed = await closure.requestClosure(d.driver, { waiveBalance: false });
    expect(closed.result.closed).toBe(true);
    const before = await counts(d);
    expect(await codeOf(service.correct(input(s, 10_000)))).toBe('account_closed');
    expect(await counts(d)).toEqual(before);
  });

  it('TC-F06-15 T151-08 số dư âm: sau bù đủ mức tối thiểu → thẻ RFID hết Blocked, app không còn credit_unavailable', async () => {
    const d = await newDriver();
    await credited(d, 60_000);
    const s = await billed(d, 100_000);
    expect(await accountRow(d)).toEqual({ status: 'in_shortfall', balance: -40_000 });
    expect(await evaluateOnlineCard(db, d.driver, POLICY)).toMatchObject({
      eligible: false,
      reason: 'credit_in_shortfall',
      status: 'Blocked',
    });
    const conn = await num('SELECT connector_id::int FROM sessions WHERE id=$1', [s]);
    const model = await num(
      `INSERT INTO vehicle_models (brand, model_name, connector_type) VALUES ('B', 'SC08', 'ccs2')
       RETURNING id`,
    );
    const veh = await num(
      `INSERT INTO vehicles (driver_id, vehicle_model_id, plate_number) VALUES ($1, $2, '51K-15108')
       RETURNING id`,
      [d.driver, model],
    );
    const start = () =>
      charging.start(d.driver, `sc-start-${++seq}`, {
        connectorId: conn,
        vehicleId: veh,
        mode: 'energy_kwh',
        energyLimitWh: 1_000,
      } as Parameters<typeof charging.start>[2]);
    await expect(start()).rejects.toMatchObject({ code: 'credit_unavailable' });

    await service.correct(input(s, 100_000));
    expect(await accountRow(d)).toEqual({ status: 'active', balance: 60_000 });
    expect(await evaluateOnlineCard(db, d.driver, POLICY)).toEqual({
      eligible: true,
      driverId: d.driver,
    });
    // Ví đã active: start qua bước kiểm credit và xe, dừng ở bước sau (trụ của test không nối OCPP).
    await expect(start()).rejects.toMatchObject({ code: 'connector_unavailable' });
    await expectInvariant(d);
  });

  // ------------------------------------------------------------------ điểm (BR-P37)
  it('TC-F06-14 T151-09 điểm theo tỉ lệ cộng dồn: nhiều lần sửa, sửa hết debit = trừ đủ điểm earn; dòng adjust mang phiên + hạn của lô', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 80_000);
    const earnExpiry = (
      await one(
        "SELECT expires_at FROM loyalty_transactions WHERE session_id=$1 AND transaction_type='earn'",
        [s],
      )
    )['expires_at'] as Date;

    const r1 = await service.correct(input(s, 20_000));
    expect([r1.result.pointsReversed, r1.result.pointsNotReversed]).toEqual([20, 0]);
    expect(await points(d)).toEqual({ balance: 60, live: 60 });
    const r2 = await service.correct(input(s, 30_000));
    expect(r2.result.pointsReversed).toBe(30);
    const r3 = await service.correct(input(s, 30_000));
    expect(r3.result.pointsReversed).toBe(30);
    expect(await points(d)).toEqual({ balance: 0, live: 0 });
    const rows = await adjustRows(d);
    expect(rows.map((r) => [r.points, r.session])).toEqual([
      [-20, s],
      [-30, s],
      [-30, s],
    ]);
    for (const r of rows) expect((r.expires_at as Date).getTime()).toBe(earnExpiry.getTime());

    // earn 3, debit 10.000, sửa 2 × 5.000: 1 rồi 2 (tổng 3), không phải 1 + 1.
    const s2 = await billed(d, 10_000, 3);
    const a = await service.correct(input(s2, 5_000));
    const b = await service.correct(input(s2, 5_000));
    expect([a.result.pointsReversed, b.result.pointsReversed]).toEqual([1, 2]);
    expect((await points(d)).balance).toBe(0);
  });

  it('TC-F06-14 T151-10 điểm bị chặn ở điểm còn lại: không âm, points_not_reversed đúng, lần sau không đòi lại; phiên không earn → không có dòng điểm', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 80_000); // earn 80
    // Đã tiêu 70 điểm của lô phiên cho một top-up (redeem mang hạn của lô).
    const topUp = await credited(d, 100_000, 700);
    await inTx((c) => loyalty.redeemForTopUp(c, d.driver, topUp));
    expect(await points(d)).toEqual({ balance: 10, live: 10 });

    const half = await service.correct(input(s, 40_000)); // cần 40, còn 10
    expect([half.result.pointsReversed, half.result.pointsNotReversed]).toEqual([10, 30]);
    expect(await points(d)).toEqual({ balance: 0, live: 0 });

    // Có điểm mới từ phiên khác; lần sửa sau chỉ trừ phần của lần này (80 − (10 + 30) = 40).
    await billed(d, 100_000); // earn 100
    const rest = await service.correct(input(s, 40_000));
    expect([rest.result.pointsReversed, rest.result.pointsNotReversed]).toEqual([40, 0]);
    expect(await points(d)).toEqual({ balance: 60, live: 60 });

    const noEarn = await billed(d, 50_000, 0);
    const before = await counts(d);
    const r = await service.correct(input(noEarn, 50_000));
    expect([r.result.pointsReversed, r.result.pointsNotReversed]).toEqual([0, 0]);
    const after = await counts(d);
    expect(after).toEqual({ credit: before.credit + 1, loyalty: before.loyalty });
  });

  it('TC-F06-10 T151-11 hai request song song (khác key) cùng phiên: tổng không vượt số đã trừ, một bên correction_exceeds_debit', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 80_000);
    const settled = await Promise.allSettled([
      service.correct(input(s, 50_000)),
      service.correct(input(s, 50_000)),
    ]);
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((failed.reason as SessionCorrectionRejected).code).toBe('correction_exceeds_debit');
    expect((await corrections(s)).map((c) => c.amount)).toEqual([50_000]);
    expect((await points(d)).balance).toBe(30);
    await expectInvariant(d);
  });

  it('TC-F06-14 T151-12b sau khi sửa: redeem cho top-up, hết hạn và phát lại lô vẫn đúng', async () => {
    const d = await newDriver();
    await credited(d, 200_000);
    const s = await billed(d, 100_000, 1_000);
    await service.correct(input(s, 50_000)); // đảo 500, còn 500
    expect(await points(d)).toEqual({ balance: 500, live: 500 });

    const topUp = await credited(d, 100_000, 5_000); // dùng 500 điểm
    const redeemed = await inTx((c) => loyalty.redeemForTopUp(c, d.driver, topUp));
    expect([redeemed.redeemedPoints, redeemed.shortfallPoints]).toEqual([500, 0]);
    expect(await points(d)).toEqual({ balance: 0, live: 0 });

    // Một lô khác còn điểm, hết hạn sau 2 năm: job hết hạn chỉ trừ phần còn lại (sau đảo).
    const s2 = await billed(d, 100_000, 1_000);
    await service.correct(input(s2, 25_000)); // đảo 250
    const farFuture = new Date(Date.now() + 2 * 365 * 86_400_000);
    const expired = await inTx((c) => loyalty.expireDueForAccount(c, d.loyaltyAccount, farFuture));
    expect(expired.expiredPoints).toBe(750);
    expect((await points(d)).balance).toBe(0);
  });

  it('TC-F06-15 T151-13 đóng tài khoản sau khi sửa: tiền được bù nằm trong phần hoàn, điểm còn lại bị huỷ', async () => {
    const d = await newDriver();
    await credited(d, 100_000);
    const s = await billed(d, 80_000); // số dư 20.000, earn 80
    await service.correct(input(s, 30_000)); // số dư 50.000, đảo 30 điểm
    const preview = await closure.previewClosure(d.driver);
    expect(preview).toMatchObject({
      balanceVnd: 50_000,
      refundableVnd: 50_000,
      nonRefundableVnd: 0,
      pointsForfeited: 50,
      blockers: [],
    });
    const { result } = await closure.requestClosure(d.driver, { waiveBalance: false });
    expect(result).toMatchObject({
      refundTotalVnd: 50_000,
      nonRefundableVnd: 0,
      waivedVnd: 0,
      pointsForfeited: 50,
    });
    expect(await accountRow(d)).toEqual({ status: 'closed', balance: 0 });
    expect(
      await q(
        `SELECT adjustment_reason::text AS reason FROM credit_transactions
         WHERE credit_account_id=$1 AND transaction_type='adjustment' ORDER BY entry_no`,
        [d.account],
      ),
    ).toEqual([{ reason: 'session_correction' }]);
    await expectInvariant(d);
    expect((await points(d)).balance).toBe(0);
  });
});
