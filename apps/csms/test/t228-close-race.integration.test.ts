/**
 * T228b — Admin đóng tài khoản (`POST /api/admin/v1/users/{id}/close`) chồng lên tạo khoản nạp, bắt
 * đầu sạc qua app QR, đặt chỗ; RFID sau khi đóng. HTTP thật cho lock / close, service thật cho phía
 * tài xế, Postgres thật. Cần DATABASE_URL.
 *
 * Cuộc đua thật nằm ở đâu (đọc code, không đoán):
 * - Admin đóng chỉ đi từ `suspended`, và tài xế `suspended` bị chặn ngay ở lớp xác thực (token → 403
 *   `account_locked`) hoặc ở `DriverChargingService.driver()`. Nên "đóng ‖ nạp / sạc" chỉ chồng nhau
 *   khi request ĐÃ qua bước kiểm `users` lúc tài khoản còn active (bước đó không khoá), rồi Admin khoá
 *   + đóng commit trước khi request lấy được khoá ví.
 * - Admin đóng KHÔNG đóng ví (ví giữ `active`, T228), nên kiểm `credit_accounts.status` dưới khoá ví
 *   không đủ: nạp / sạc / đặt chỗ phải kiểm lại `users.account_status` sau khi khoá ví. Admin đóng giữ
 *   khoá ví tới lúc commit và đổi `users` trong cùng transaction, nên ai lấy khoá ví sau đều thấy
 *   `closed`.
 * - Gọi `TopUpService.create` / `DriverChargingService.start` / `DriverReservations.create` thẳng (không
 *   qua HTTP) chính là "bước xác thực đã qua trước lúc khoá". Với sạc / đặt chỗ, cổng giữ khoá dòng
 *   `connectors` (khoá đầu tiên của hai đường đó) để request đứng chờ sau bước kiểm `users`.
 * Thứ tự vào hàng chờ khoá do test ép (`gate` + `waitForLockWaiters`, như T228-20…22), không dựa vào
 * may rủi thời gian.
 *
 * Bất biến (mọi ca): đúng 1 dòng `admin_close` khi đóng 200, 0 khi 409; tài khoản `closed` thì không còn
 * top-up `pending`, intent mở, reservation `active` nào (Admin đóng bị chặn bởi những thứ đó, nên còn tồn
 * tại nghĩa là được tạo sau khi đóng; không so `created_at` vì `now()` là giờ BẮT ĐẦU transaction, một
 * request chờ khoá có `created_at` trước `closed_at` dù commit sau); sổ cái đúng dòng mong đợi;
 * `account_closure_reviews` ≤ 1.
 */
import { Logger } from '@nestjs/common';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import { TopUpRejected } from '../src/billing/billing-errors.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { TopUpService } from '../src/billing/top-up.service.js';
import { VnpayAdapter } from '../src/billing/vnpay.adapter.js';
import type { CsmsConfig } from '../src/config.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { DriverApiError } from '../src/driver/driver-auth.js';
import type { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { loadChargePolicy } from '../src/sessions/charge-policy.config.js';
import { ChargingError } from '../src/sessions/charging-error.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { DriverReservations } from '../src/sessions/driver-reservations.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const U = '/admin/v1/users';
const LOCK_WAIT_TIMEOUT_MS = 5000;
const IP = '203.0.113.7';
const BALANCE = 300_000;

describeDb('T228b Admin đóng tài khoản ‖ nạp / sạc / đặt chỗ', () => {
  let db: Db;
  let h: AdminConsole;
  let topUps: TopUpService;
  let charging: DriverChargingService;
  let bookings: DriverReservations;
  let sessions: SessionsService;
  let station: { op: string; site: string };
  let seq = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];
  const count = async (sql: string, params: unknown[] = []) => Number((await q(sql, params))[0].n);
  const lock = (id: string) =>
    h.call('POST', `${U}/${id}/lock`, h.adminToken, { note: 'Vi phạm điều khoản' });
  const close = (id: string) =>
    h.call('POST', `${U}/${id}/close`, h.adminToken, { note: 'Khách yêu cầu đóng qua tổng đài' });
  /** Lỗi trả về thay vì ném, để `overlap` chờ được cả hai bên. */
  const settle = <T>(p: Promise<T>) =>
    p.then(
      (r) => ({ ok: true as const, r }),
      (e: unknown) => ({ ok: false as const, e }),
    );

  /** Trụ đang online, súng `Available` có StatusNotification của epoch hiện tại (đủ cho start / đặt chỗ). */
  async function readyConnector() {
    seq += 1;
    const cp = (
      await q(
        `INSERT INTO charge_points(serial_number,display_code,site_id,rated_power_kw,lifecycle,
           is_online,current_epoch,online_changed_at,last_message_at)
         VALUES($1,$2,$3,22,'in_service',true,1,now()-interval '2 minutes',now()) RETURNING id::text AS id`,
        [`T228R-CP-${seq}`, `PM-T228R-${String(seq).padStart(4, '0')}`, station.site],
      )
    )[0].id as string;
    const at = (await q(`SELECT now()-interval '1 minute' AS at`))[0].at as Date;
    const connector = (
      await q(
        `INSERT INTO connectors(charge_point_id,connector_no,connector_type,status,status_changed_at)
         VALUES($1,1,'type2','Available',$2) RETURNING id::text AS id`,
        [cp, at],
      )
    )[0].id as string;
    await q(
      `INSERT INTO ocpp_message_log(charge_point_id,epoch,direction,message_type,unique_id,action,
         received_at,raw)
       VALUES($1,1,'in',2,$2,'StatusNotification',$3,$4::jsonb)`,
      [
        cp,
        `sn-${seq}`,
        at,
        JSON.stringify([
          2,
          `sn-${seq}`,
          'StatusNotification',
          { connectorId: 1, status: 'Available', errorCode: 'NoError' },
        ]),
      ],
    );
    await q(
      `INSERT INTO connector_status_events(charge_point_id,connector_no,connector_id,status,received_at)
       VALUES($1,1,$2,'Available',$3)`,
      [cp, connector, at],
    );
    return connector;
  }

  /** Tài xế đăng ký qua app, ví có `BALANCE` (một top-up đã cộng), một xe type2. */
  async function driver() {
    const d = await h.registerDriver();
    const { creditAccountId } = await h.ledger.ensureAccounts(Number(d.id));
    seq += 1;
    const topUp = (
      await q(
        `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
           status, gateway_transaction_no, idempotency_key, expires_at, completed_at)
         VALUES ($1, $2, $3, $3, 'credited', $4, $5, now() + interval '15 minutes', now())
         RETURNING id`,
        [`T228R${seq}`, creditAccountId, BALANCE, String(63_000_000 + seq), `t228r-${seq}`],
      )
    )[0].id;
    await h.ledger.post(db.$client, creditAccountId, 'top_up', BALANCE, {
      topUpId: Number(topUp),
    });
    const model = (
      await q(`INSERT INTO vehicle_models(brand,model_name) VALUES('B',$1) RETURNING id`, [
        `T228RM${seq}`,
      ])
    )[0].id;
    await q(
      `INSERT INTO vehicle_model_connector_types(vehicle_model_id,connector_type,current,max_kw)
       VALUES($1,'type2','ac',11) ON CONFLICT DO NOTHING`,
      [model],
    );
    const vehicle = (
      await q(
        `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number) VALUES($1,$2,$3)
         RETURNING id::text AS id`,
        [d.id, model, `51R-${String(seq).padStart(5, '0')}`],
      )
    )[0].id as string;
    return { id: d.id, account: creditAccountId, vehicle };
  }
  type Driver = Awaited<ReturnType<typeof driver>>;

  const createTopUp = (d: Driver) =>
    settle(topUps.create(Number(d.id), `t228r-tu-${++seq}`, { amountVnd: 100_000 }, IP));
  const startCharge = (d: Driver, connector: string) =>
    settle(
      charging.start(Number(d.id), `t228r-st-${++seq}`, {
        connectorId: Number(connector),
        vehicleId: Number(d.vehicle),
        mode: 'energy_kwh',
        energyLimitWh: 10_000,
      } as Parameters<typeof charging.start>[2]),
    );
  const reserve = (d: Driver, connector: string) =>
    settle(bookings.create(d.id, connector, d.vehicle, station.site, 300));

  /** Chờ tới khi có ít nhất `n` backend đứng chờ khoá (trong DB này). */
  async function waitForLockWaiters(n: number): Promise<void> {
    const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
    for (;;) {
      const waiting = await count(
        `SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (waiting >= n) return;
      if (Date.now() > deadline) throw new Error(`chỉ ${waiting}/${n} backend chờ khoá`);
      await new Promise((res) => setTimeout(res, 20));
    }
  }

  /** Cổng còn mở khi một ca hỏng giữa chừng: `afterEach` mở nốt để ca sau không treo. */
  const openGates = new Set<() => Promise<void>>();
  /** Transaction "cổng" giữ khoá một dòng tới khi `release` (COMMIT). */
  async function gate(table: 'credit_accounts' | 'connectors', id: string | number) {
    const c = await db.$client.connect();
    await c.query('BEGIN');
    await c.query(`SELECT 1 FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
    const release = async () => {
      if (!openGates.delete(release)) return;
      await c.query('COMMIT');
      c.release();
    };
    openGates.add(release);
    return { release };
  }
  afterEach(async () => {
    for (const release of [...openGates]) await release();
  });

  const closeEvents = (id: string) =>
    count(
      `SELECT count(*)::int AS n FROM user_status_events WHERE user_id=$1 AND event='admin_close'`,
      [id],
    );
  const ledgerRows = async (account: number) =>
    (
      await q(
        `SELECT transaction_type::text AS t, amount_vnd::text AS a FROM credit_transactions
         WHERE credit_account_id=$1 ORDER BY entry_no`,
        [account],
      )
    ).map((x: any) => [x.t, Number(x.a)]);

  /** Bất biến chung, `closed` = Admin đóng đã thành công. */
  async function expectInvariants(d: Driver, closed: boolean) {
    expect(await closeEvents(d.id)).toBe(closed ? 1 : 0);
    const status = (await q('SELECT account_status::text AS s FROM users WHERE id=$1', [d.id]))[0]
      .s;
    expect(status).toBe(closed ? 'closed' : 'suspended');
    if (closed) {
      expect(
        await count(
          `SELECT count(*)::int AS n FROM top_ups WHERE credit_account_id=$1 AND status='pending'`,
          [d.account],
        ),
      ).toBe(0);
      expect(
        await count(
          `SELECT count(*)::int AS n FROM driver_charge_intents
           WHERE driver_id=$1 AND state NOT IN ('rejected','settled','released')`,
          [d.id],
        ),
      ).toBe(0);
      expect(
        await count(
          `SELECT count(*)::int AS n FROM reservations WHERE driver_id=$1 AND status='active'`,
          [d.id],
        ),
      ).toBe(0);
    }
    // Không ai trong các đường này ghi sổ: đóng (T228) không ghi, nạp chưa trả, đặt chỗ chỉ giữ.
    expect(await ledgerRows(d.account)).toEqual([['top_up', BALANCE]]);
    expect(
      await count('SELECT count(*)::int AS n FROM account_closure_reviews WHERE user_id=$1', [
        d.id,
      ]),
    ).toBeLessThanOrEqual(1);
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't228r');
    const runner = {
      register: () => undefined,
      kick: () => undefined,
    } as unknown as BackgroundWorkRunner;
    const loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
    topUps = new TopUpService(
      db,
      h.ledger,
      loyalty,
      new VnpayAdapter({
        configured: true,
        tmnCode: 'TESTTMN1',
        hashSecret: 'TESTSECRETNOTREAL',
        payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
        returnUrl: 'http://localhost:3000/billing/vnpay/return',
      }),
      runner,
      { enabled: true, intervalMs: 30_000, batchSize: 20, leaseMs: 120_000 },
    );
    // Trụ giả luôn online ở epoch 1 và nhận mọi lệnh (RemoteStartTransaction, ReserveNow).
    const registry = {
      get: () => ({ epoch: 1, client: { call: async () => ({ status: 'Accepted' }) } }),
    } as unknown as ConnectionRegistry;
    const policy = loadChargePolicy({});
    charging = new DriverChargingService(
      db,
      registry,
      new ChargeSettlementService(db, h.ledger, loyalty, policy),
      policy,
    );
    bookings = new DriverReservations(db, registry, policy.stationStaleAfterMs);
    // authorize chỉ đọc DB: state machine / reconciliation / config không dùng tới.
    sessions = new SessionsService(db, {} as never, {} as never, {} as CsmsConfig, policy);
    const op = (
      await q(
        `INSERT INTO operators(tax_code,legal_name) VALUES('0400000229','T228R Op') RETURNING id::text AS id`,
      )
    )[0].id as string;
    const site = (
      await q(
        `INSERT INTO sites(site_code,operator_id,site_name) VALUES('t228r-race',$1,'T228R') RETURNING id::text AS id`,
        [op],
      )
    )[0].id as string;
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
       VALUES($1,'normal','00:00','24:00',3500,'2026-01-01')`,
      [op],
    );
    station = { op, site };
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('fixture: trụ sẵn sàng → start và đặt chỗ chạy được khi tài khoản active', async () => {
    const d = await driver();
    const started = await startCharge(d, await readyConnector());
    expect(started.ok).toBe(true);
    const booked = await reserve(d, await readyConnector());
    expect(booked).toMatchObject({ ok: true, r: { status: 'active' } });
  });

  it('T228-29 nạp vào hàng khoá ví trước ‖ Admin đóng → nạp pending, đóng 409 top_up_pending, không đóng', async () => {
    const d = await driver();
    await lock(d.id);
    const g = await gate('credit_accounts', d.account);
    const creating = createTopUp(d);
    await waitForLockWaiters(1);
    const closing = close(d.id);
    await waitForLockWaiters(2);
    await g.release();
    const [created, closed] = await Promise.all([creating, closing]);
    expect(created.ok).toBe(true);
    const topUpId = created.ok ? String(created.r.topUp.topUpId) : '';
    expect(closed.status).toBe(409);
    expect(closed.body).toMatchObject({
      error: 'account_closure_blocked',
      blockers: [{ code: 'top_up_pending', top_up_id: topUpId }],
    });
    await expectInvariants(d, false);
  });

  it('T228-30 Admin đóng vào hàng khoá ví trước ‖ nạp (đã qua xác thực) → đóng 200, nạp 409 account_closed, 0 top-up mới', async () => {
    const d = await driver();
    await lock(d.id);
    const g = await gate('credit_accounts', d.account);
    const closing = close(d.id);
    await waitForLockWaiters(1);
    const creating = createTopUp(d);
    await waitForLockWaiters(2);
    await g.release();
    const [closed, created] = await Promise.all([closing, creating]);
    expect(closed.status).toBe(200);
    expect(created.ok).toBe(false);
    expect(!created.ok && created.e).toBeInstanceOf(TopUpRejected);
    expect(!created.ok && (created.e as TopUpRejected).code).toBe('account_closed');
    expect(
      await count(
        `SELECT count(*)::int AS n FROM top_ups WHERE credit_account_id=$1 AND status<>'credited'`,
        [d.account],
      ),
    ).toBe(0);
    await expectInvariants(d, true);
  });

  describe('T228-31 Admin đóng ‖ bắt đầu sạc qua app QR (intent đang mở chặn đóng: session_unsettled)', () => {
    it('đóng trước: start đã qua kiểm users, chờ khoá súng; Admin khoá + đóng 200 → start forbidden, 0 intent, 0 lệnh', async () => {
      const d = await driver();
      const connector = await readyConnector();
      const g = await gate('connectors', connector);
      const starting = startCharge(d, connector);
      await waitForLockWaiters(1);
      expect((await lock(d.id)).status).toBe(200);
      expect((await close(d.id)).status).toBe(200);
      await g.release();
      const started = await starting;
      expect(started.ok).toBe(false);
      expect(!started.ok && started.e).toBeInstanceOf(ChargingError);
      expect(!started.ok && (started.e as ChargingError).code).toBe('forbidden');
      expect(
        await count('SELECT count(*)::int AS n FROM driver_charge_intents WHERE driver_id=$1', [
          d.id,
        ]),
      ).toBe(0);
      expect(
        await count(
          `SELECT count(*)::int AS n FROM remote_commands r JOIN connectors c
             ON c.charge_point_id=r.charge_point_id WHERE c.id=$1`,
          [connector],
        ),
      ).toBe(0);
      await expectInvariants(d, true);
    });

    it('start vào hàng khoá ví trước, Admin khoá chen giữa, đóng xếp sau → start forbidden (kiểm lại dưới khoá ví), đóng 200', async () => {
      const d = await driver();
      const connector = await readyConnector();
      const g = await gate('credit_accounts', d.account);
      const starting = startCharge(d, connector);
      await waitForLockWaiters(1);
      expect((await lock(d.id)).status).toBe(200);
      const closing = close(d.id);
      await waitForLockWaiters(2);
      await g.release();
      const [started, closed] = await Promise.all([starting, closing]);
      expect(!started.ok && (started.e as ChargingError).code).toBe('forbidden');
      expect(closed.status).toBe(200);
      await expectInvariants(d, true);
    });

    it('start xong khi tài khoản còn active, rồi Admin khoá + đóng → đóng 409 session_unsettled kèm intent_id', async () => {
      const d = await driver();
      const started = await startCharge(d, await readyConnector());
      expect(started.ok).toBe(true);
      const intentId = (
        await q('SELECT id::text AS id FROM driver_charge_intents WHERE driver_id=$1', [d.id])
      )[0].id;
      await lock(d.id);
      const closed = await close(d.id);
      expect(closed.status).toBe(409);
      expect(closed.body.blockers).toEqual([{ code: 'session_unsettled', intent_id: intentId }]);
      await expectInvariants(d, false);
    });
  });

  it('T228-32 sau khi Admin đóng: RFID Authorize bằng thẻ của tài xế → Blocked, không tạo phiên', async () => {
    const d = await driver();
    seq += 1;
    const tag = `T228RCARD${seq}`;
    await q(
      `INSERT INTO rfid_cards(card_identifier,card_kind,driver_id,status) VALUES($1,'online',$2,'active')`,
      [tag, d.id],
    );
    expect(await sessions.authorize(tag)).toBe('Accepted');
    await lock(d.id);
    expect((await close(d.id)).status).toBe(200);
    expect(await sessions.authorize(tag)).toBe('Blocked');
    expect(await count('SELECT count(*)::int AS n FROM sessions WHERE driver_id=$1', [d.id])).toBe(
      0,
    );
    await expectInvariants(d, true);
  });

  it('T228-33 Admin đóng trước ‖ tạo đặt chỗ (đã qua xác thực, chờ khoá súng) → 403 account_locked, 0 reservations', async () => {
    const d = await driver();
    const connector = await readyConnector();
    const g = await gate('connectors', connector);
    const booking = reserve(d, connector);
    await waitForLockWaiters(1);
    expect((await lock(d.id)).status).toBe(200);
    expect((await close(d.id)).status).toBe(200);
    await g.release();
    const booked = await booking;
    expect(booked.ok).toBe(false);
    expect(!booked.ok && booked.e).toBeInstanceOf(DriverApiError);
    expect(
      !booked.ok && [(booked.e as DriverApiError).status, (booked.e as DriverApiError).code],
    ).toEqual([403, 'account_locked']);
    expect(
      await count('SELECT count(*)::int AS n FROM reservations WHERE driver_id=$1', [d.id]),
    ).toBe(0);
    await expectInvariants(d, true);
  });

  it('T228-34 đặt chỗ giữ khoá ví trước ‖ Admin đóng → đóng 409 reservation_active kèm reservation_no, không đóng', async () => {
    // Đặt chỗ thật kiểm lại users dưới khoá ví, nên nếu Admin khoá trước khi nó lấy được khoá ví thì nó
    // bị từ chối (T228-33). Ca còn lại: đặt chỗ đang giữ khoá ví (đã qua kiểm) thì Admin khoá chen vào
    // (chỉ khoá users) rồi đóng xếp hàng sau. Transaction của test đóng vai bước giữa của create: giữ
    // khoá ví và ghi reservation như create.
    const d = await driver();
    const connector = await readyConnector();
    const c = await db.$client.connect();
    let reservationNo = 0;
    try {
      await c.query('BEGIN');
      await c.query('SELECT 1 FROM credit_accounts WHERE id=$1 FOR UPDATE', [d.account]);
      reservationNo = (
        await c.query(
          `INSERT INTO reservations(driver_id,connector_id,hold_mode,expires_at,vehicle_id,delivery_state)
           VALUES($1,$2,'reserve_now',now()+interval '10 minutes',$3,'accepted') RETURNING reservation_no`,
          [d.id, connector, d.vehicle],
        )
      ).rows[0].reservation_no;
      expect((await lock(d.id)).status).toBe(200);
      const closing = close(d.id);
      await waitForLockWaiters(1);
      await c.query('COMMIT');
      const closed = await closing;
      expect(closed.status).toBe(409);
      expect(closed.body).toMatchObject({
        error: 'account_closure_blocked',
        blockers: [{ code: 'reservation_active', reservation_no: reservationNo }],
      });
    } finally {
      c.release();
    }
    await expectInvariants(d, false);
  });
});
