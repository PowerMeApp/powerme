/**
 * T253 phần C (BR-P67, ADR-0029, migration 0057) trên Postgres thật: phí chiếm chỗ sau khi rút súng.
 *
 * Phiên thật qua StartTransaction → MeterValues → StopTransaction → quyết toán
 * (`ChargeSettlementService.settle`), rồi StatusNotification Available và `IdleFeeService.sweep(now)`.
 * Kiểm: một dòng sổ cái `idle_fee` / phiên, tiền điện / điểm / bảng kê không đổi, ví âm chặn phiên mới,
 * quét lặp và song song, phiên chưa quyết toán, đổi giá giữa phiên, chặn đóng tài khoản
 * (`connector_not_released`, tài xế và Admin qua HTTP), phiên không có snapshot giá, CSMS khởi động
 * lại trong lúc súng còn cắm.
 *
 * Mọi phiên ngày cố định 10/12/2026 (giờ VN), dừng lúc 10:00, giá phẳng 2 000 đ/kWh, biểu phí mặc định
 * (10 phút miễn phí, 1 000 đ/phút tới phút 60). Mỗi ca một trụ riêng.
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { SignJWT } from 'jose';
import { AccountClosureService } from '../src/billing/account-closure.service.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { RefundService } from '../src/billing/refund.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { OfflineGraceService } from '../src/ocpp-gateway/offline-grace.service.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { DEFAULT_IDLE_FEE, type IdleFeeSchedule } from '../src/sessions/idle-fee.js';
import { IdleFeeService } from '../src/sessions/idle-fee.service.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t253c-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't253c', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};
const ALL = [1, 2, 3, 4, 5, 6, 7];
/** Lúc trụ ngừng cấp điện (StopTransaction) của mọi phiên: 10/12/2026 10:00 giờ VN. */
const D_MS = Date.parse('2026-12-10T10:00:00+07:00');
/** `m` phút sau lúc dừng (âm = trước). */
const at = (m: number) => new Date(D_MS + m * 60_000);
const EPOCH_OPENED = new Date('2026-12-01T00:00:00+07:00');
/** Biểu phí khác hẳn mặc định, cho ca đổi giá giữa phiên: 5 phút miễn phí, 3 000 đ/phút. */
const OTHER_IDLE: IdleFeeSchedule = {
  graceMin: 5,
  capVnd: 500_000,
  steps: [{ fromMinute: 6, toMinute: null, vndPerMinute: 3_000 }],
};

describeDb('T253c — phí chiếm chỗ sau khi rút súng', () => {
  let db: Db;
  let ledger: CreditLedgerService;
  let settlement: ChargeSettlementService;
  let sessionsService: SessionsService;
  let charging: DriverChargingService;
  let idle: IdleFeeService;
  let server: ConsoleServer;
  let base = '';
  let adminToken = '';
  let logId = 0;
  let seq = 0;
  const ids: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, any>[];
  const one = async (sql: string, params: unknown[] = []) => String((await q(sql, params))[0]!.id);

  async function http(method: string, path: string, token: string, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
  }

  async function driverToken(driver: string) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ role: 'driver' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(driver)
      .setIssuer(DRIVER.issuer)
      .setAudience(DRIVER.audience)
      .setIssuedAt(now)
      .setExpirationTime(now + 600)
      .sign(DRIVER.secret);
  }

  /** Phiên bản giá đã công bố (SQL, ngày cố định): draft → bậc phí → published → dòng giá phẳng. */
  async function version(op: string, from: string, idleFee: IdleFeeSchedule = DEFAULT_IDLE_FEE) {
    const id = await one(
      `INSERT INTO tariff_versions(operator_id,periods,effective_from,version_no,idle_grace_min,
         idle_cap_vnd)
       VALUES($1,$2::jsonb,$3::date,
         (SELECT coalesce(max(version_no),0)+1 FROM tariff_versions
          WHERE operator_id=$1 AND site_id IS NULL AND region_id IS NULL),$4,$5)
       RETURNING id`,
      [
        op,
        JSON.stringify([
          { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 2000 },
        ]),
        from,
        idleFee.graceMin,
        idleFee.capVnd,
      ],
    );
    for (const s of idleFee.steps)
      await q(
        `INSERT INTO idle_fee_steps(tariff_version_id,from_minute,to_minute,vnd_per_minute)
         VALUES($1,$2,$3,$4)`,
        [id, s.fromMinute, s.toMinute, s.vndPerMinute],
      );
    await q(
      "UPDATE tariff_versions SET status='published', published_at=now(), updated_at=now() WHERE id=$1",
      [id],
    );
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,
         effective_from,days,tariff_version_id)
       VALUES($1,'normal','00:00','24:00',2000,$2::date,$3::smallint[],$4)`,
      [op, from, ALL, id],
    );
    return id;
  }

  async function ocppFrame(cpId: number, ts: Date, action: string, params: object, epoch = 1) {
    const messageId = `t253c-${++logId}`;
    const messageLogId = await new OcppMessageLogger(db).log({
      chargePointId: cpId,
      epoch,
      direction: 'in',
      messageType: 2,
      uniqueId: messageId,
      action,
      cpTimestamp: ts,
      receivedAt: ts,
      raw: [2, messageId, action, params],
      replayed: false,
    });
    const ctx: InboundContext = {
      identity: `T253C-CP-${cpId}`,
      chargePointId: cpId,
      epoch,
      epochOpenedAt: EPOCH_OPENED,
      receivedAt: ts,
      cpTimestamp: ts,
      messageId,
      messageLogId,
      replay: { replayed: false, reason: null, skewS: 0 },
    };
    return ctx;
  }

  interface Driver {
    id: string;
    account: number;
    card: string;
  }

  async function newDriver(fund = 100_000): Promise<Driver> {
    seq += 1;
    const id = await one(
      "INSERT INTO users(email,full_name,role) VALUES($1,'Tài Xế','driver') RETURNING id",
      [`d${seq}@t253c.test`],
    );
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      id,
    ]);
    const { creditAccountId } = await ledger.ensureAccounts(Number(id));
    const card = `T253C-CARD-${seq}`;
    await q(
      "INSERT INTO rfid_cards(card_identifier,card_kind,status,driver_id) VALUES($1,'online','active',$2)",
      [card, id],
    );
    const d = { id, account: creditAccountId, card };
    if (fund > 0) await topUp(d, fund);
    return d;
  }

  /** Top-up đã cộng tiền, xong từ 2 giờ trước (không còn chặn đóng tài khoản). */
  async function topUp(d: Driver, amount: number) {
    seq += 1;
    const topUpId = await one(
      `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, points_redeemed,
         points_discount_vnd, amount_paid_vnd, status, gateway_transaction_no, idempotency_key,
         expires_at, created_at, completed_at)
       VALUES ($1, $2, $3, 0, 0, $3, 'credited', $4, $5, now() + interval '15 minutes',
         now() - interval '1 day', now() - interval '2 hours')
       RETURNING id`,
      [`T253CREF${seq}`, d.account, amount, String(62_000_000 + seq), `t253c-key-${seq}`],
    );
    await ledger.post(db.$client, d.account, 'top_up', amount, { topUpId: Number(topUpId) });
  }

  /** Một trụ mới (một súng) trên trạm `site`, đang nối epoch 1 từ 01/12. */
  async function station(site: string) {
    seq += 1;
    const cp = Number(
      await one(
        `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle,is_online,
           current_epoch,last_message_at)
         VALUES($1,$2,$3,'in_service',true,1,$4) RETURNING id`,
        [`T253C-CP-${seq}`, `PM-D1-HCM-${String(2530 + seq)}`, site, at(0)],
      ),
    );
    await q(
      'INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,$2)',
      [cp, EPOCH_OPENED],
    );
    const connector = Number(
      await one('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id', [
        cp,
      ]),
    );
    return { cp, connector, serial: `T253C-CP-${seq}` };
  }

  async function status(cp: number, ts: Date, value: string, connectorId = 1, epoch = 1) {
    const req = { connectorId, status: value, errorCode: 'NoError', timestamp: ts.toISOString() };
    await sessionsService.onStatusNotification(
      req as never,
      await ocppFrame(cp, ts, 'StatusNotification', req, epoch),
    );
  }

  interface Charge {
    sid: number;
    cp: number;
    connector: number;
    serial: string;
  }

  /**
   * Phiên 09:00–10:00 bằng `idTag` (thẻ RFID hoặc id_tag của intent app), `wh` Wh, SoC 80 %,
   * dừng `reason`. Có `faultAt` thì súng báo Faulted lúc đó (trước khi dừng).
   */
  async function charge(
    idTag: string,
    st: { cp: number; connector: number; serial: string },
    opts: { wh?: number; reason?: string; faultAt?: Date } = {},
  ): Promise<Charge> {
    const wh = opts.wh ?? 10_000;
    const startAt = at(-60);
    const req = { connectorId: 1, idTag, meterStart: 0, timestamp: startAt.toISOString() };
    await status(st.cp, at(-61), 'Preparing');
    const r = await sessionsService.onStartTransaction(
      req,
      await ocppFrame(st.cp, startAt, 'StartTransaction', req),
    );
    await status(st.cp, at(-59), 'Charging');
    const sample = {
      connectorId: 1,
      transactionId: r.transactionId,
      meterValue: [
        {
          timestamp: at(-30).toISOString(),
          sampledValue: [
            {
              value: String(wh / 2),
              measurand: 'Energy.Active.Import.Register' as const,
              unit: 'Wh' as const,
              context: 'Sample.Periodic' as const,
            },
            { value: '80', measurand: 'SoC' as const, unit: 'Percent' as const },
          ],
        },
      ],
    };
    await sessionsService.onMeterValues(
      sample as never,
      await ocppFrame(st.cp, at(-30), 'MeterValues', sample),
    );
    if (opts.faultAt) await status(st.cp, opts.faultAt, 'Faulted');
    const end = {
      transactionId: r.transactionId,
      meterStop: wh,
      timestamp: at(0).toISOString(),
      reason: opts.reason ?? 'Local',
    };
    await sessionsService.onStopTransaction(
      end as never,
      await ocppFrame(st.cp, at(0), 'StopTransaction', end),
    );
    await status(st.cp, new Date(D_MS + 1000), 'Finishing');
    const sid = Number(
      (await q('SELECT id FROM sessions WHERE transaction_no=$1', [r.transactionId]))[0]!.id,
    );
    return { sid, ...st };
  }

  /** Phiên RFID đã quyết toán (`posted`). */
  async function rfid(d: Driver, site: string, opts: Parameters<typeof charge>[2] = {}) {
    const c = await charge(d.card, await station(site), opts);
    expect(await settlement.settle(c.sid)).toBe('posted');
    return c;
  }

  /**
   * Phiên app: lệnh RemoteStart đã gửi + intent accepted giữ 50 000 đ (quyết toán phiên app không trừ
   * quá mức giữ), rồi trụ StartTransaction bằng id_tag đó.
   */
  async function app(d: Driver, site: string, opts: Parameters<typeof charge>[2] = {}) {
    const st = await station(site);
    const vehicle = await newVehicle(d);
    const command = await one(
      `INSERT INTO remote_commands (charge_point_id, connector_no, action, payload, status)
       VALUES ($1, 1, 'RemoteStartTransaction', '{}'::jsonb, 'sent') RETURNING id`,
      [st.cp],
    );
    const tag = `T253CAPP${seq}`;
    await q(
      `INSERT INTO driver_charge_intents (driver_id, vehicle_id, connector_id, command_id, id_tag,
         idempotency_key, request_hash, mode, reserved_vnd, state)
       VALUES ($1,$2,$3,$4,$5,$6,'h','full',50000,'accepted')`,
      [d.id, vehicle, st.connector, command, tag, `t253c-app-${seq}`],
    );
    const c = await charge(tag, st, opts);
    expect((await q('SELECT origin FROM sessions WHERE id=$1', [c.sid]))[0]!.origin).toBe('app_qr');
    expect(await settlement.settle(c.sid)).toBe('posted');
    return { ...c, vehicle };
  }

  async function newVehicle(d: Driver) {
    seq += 1;
    const model = await one(
      "INSERT INTO vehicle_models (brand, model_name) VALUES ('B', $1) RETURNING id",
      [`T253C-M${seq}`],
    );
    return Number(
      await one(
        'INSERT INTO vehicles (driver_id, vehicle_model_id, plate_number) VALUES ($1,$2,$3) RETURNING id',
        [d.id, model, `51K-${String(25300 + seq)}`],
      ),
    );
  }

  async function idleRow(sid: number) {
    return (
      await q(
        `SELECT idle_minutes, idle_fee_vnd::int AS fee, idle_end_reason AS reason,
           delivery_ended_at, idle_ended_at, idle_debit_id::text AS debit
         FROM session_tariff_snapshots WHERE session_id=$1`,
        [sid],
      )
    )[0];
  }
  async function idleDebits(sid: number) {
    return q(
      `SELECT id::text AS id, amount_vnd::int AS amount, session_id::text AS session_id
       FROM credit_transactions WHERE session_id=$1 AND transaction_type='idle_fee'`,
      [sid],
    );
  }
  async function wallet(d: Driver) {
    const [a] = await q(
      `SELECT a.balance_vnd::int AS balance, a.status,
         (SELECT coalesce(sum(amount_vnd),0)::int FROM credit_transactions t
          WHERE t.credit_account_id=a.id) AS ledger
       FROM credit_accounts a WHERE a.id=$1`,
      [d.account],
    );
    return a!;
  }
  /** Tiền điện, điểm và bảng kê của phiên — phải y nguyên trước và sau khi thu phí chiếm chỗ. */
  async function money(sid: number) {
    return q(
      `SELECT cs.energy_wh::int AS wh, cs.amount_vnd::int AS amount, cs.earned_points,
         cs.debit_id::text AS debit_id, t.amount_vnd::int AS debit, t.balance_after_vnd::int AS after,
         l.points AS points, s.total_cost_vnd::int AS total_cost
       FROM charging_statements cs JOIN credit_transactions t ON t.id=cs.debit_id
       JOIN loyalty_transactions l ON l.id=cs.loyalty_entry_id JOIN sessions s ON s.id=cs.session_id
       WHERE cs.session_id=$1`,
      [sid],
    );
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    for (const [i, op] of ['MAIN', 'CHANGE', 'LEGACY'].entries())
      ids[op] = await one('INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id', [
        `040025399${i}`,
        `T253c ${op}`,
      ]);
    for (const op of ['MAIN', 'CHANGE', 'LEGACY'])
      ids[`S_${op}`] = await one(
        'INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id',
        [`T253C-${op}`, ids[op], `Trạm ${op}`],
      );
    await version(ids['MAIN']!, '2026-01-01');
    ids['V_CHANGE_OLD'] = await version(ids['CHANGE']!, '2026-01-01');
    // Giá cũ, chưa có phiên bản (trước 0056): phiên không có snapshot → không thu.
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,days)
       VALUES($1,'normal','00:00','24:00',2000,'2026-01-01',$2::smallint[])`,
      [ids['LEGACY'], ALL],
    );

    const hash = await hashChargePointPassword(PASSWORD);
    const admin = await one(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES('admin@t253c.test','A','admin',$1)
       RETURNING id`,
      [hash],
    );
    await q('INSERT INTO admins(user_id) VALUES($1)', [admin]);

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
      meterValueSampleIntervalS: 3600,
    };
    ledger = new CreditLedgerService(db);
    const loyalty = new LoyaltyService(POLICY);
    settlement = new ChargeSettlementService(db, ledger, loyalty, POLICY);
    sessionsService = new SessionsService(
      db,
      new SessionStateMachine(),
      new ReconciliationService(db, config),
      config,
      POLICY,
    );
    idle = new IdleFeeService(db, ledger);
    const registry = new ConnectionRegistry(db);
    charging = new DriverChargingService(db, registry, settlement, POLICY);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      charging,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      new AccountClosureService(db, ledger, loyalty, new RefundService(db)),
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    const r = await fetch(`${base}/api/auth/v1/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@t253c.test', password: PASSWORD }),
    });
    adminToken = ((await r.json()) as any).access_token;
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('TC-F20-01 rút súng sau 25 phút → một dòng idle_fee −15 000, tiền điện / điểm / bảng kê không đổi', async () => {
    const d = await newDriver();
    const c = await rfid(d, ids['S_MAIN']!);
    const before = await money(c.sid);
    expect(before).toEqual([
      expect.objectContaining({ wh: 10_000, amount: 20_000, debit: -20_000 }),
    ]);
    const token = await driverToken(d.id);

    // Súng còn cắm: chưa chốt, bảng kê `pending`.
    expect(await idle.sweep(at(20))).toMatchObject({ open: 1, charged: 0 });
    const pending = await http('GET', `/api/driver/v1/sessions/${c.sid}/statement`, token);
    expect(pending.status).toBe(200);
    expect(pending.body).toMatchObject({
      amount_vnd: 20_000,
      total_vnd: 20_000,
      idle_fee: {
        state: 'pending',
        minutes: null,
        amount_vnd: null,
        delivery_ended_at: null,
        ended_at: null,
        end_reason: null,
      },
    });

    await status(c.cp, at(25), 'Available');
    expect(await idle.sweep(at(60))).toMatchObject({ charged: 1 });
    const row = await idleRow(c.sid);
    expect(row).toMatchObject({ idle_minutes: 25, fee: 15_000, reason: 'released' });
    expect(row!.delivery_ended_at).toEqual(at(0));
    expect(row!.idle_ended_at).toEqual(at(25));
    const debits = await idleDebits(c.sid);
    expect(debits).toEqual([{ id: row!.debit, amount: -15_000, session_id: String(c.sid) }]);
    expect(await money(c.sid)).toEqual(before);
    expect(await wallet(d)).toEqual({ balance: 65_000, status: 'active', ledger: 65_000 });
    // Không tích điểm cho phí chiếm chỗ: vẫn đúng một dòng điểm của phiên.
    expect(
      (
        await q(
          `SELECT count(*)::int AS n FROM loyalty_transactions l JOIN loyalty_accounts a
             ON a.id=l.loyalty_account_id WHERE a.driver_id=$1`,
          [d.id],
        )
      )[0]!.n,
    ).toBe(1);

    const final = await http('GET', `/api/driver/v1/sessions/${c.sid}/statement`, token);
    expect(final.body).toMatchObject({
      amount_vnd: 20_000,
      total_vnd: 35_000,
      adjustments: [],
      idle_fee: {
        state: 'final',
        minutes: 25,
        amount_vnd: 15_000,
        delivery_ended_at: at(0).toISOString(),
        ended_at: at(25).toISOString(),
        end_reason: 'released',
      },
    });
    const history = await http('GET', '/api/driver/v1/credit/transactions', token);
    expect(history.body.items[0]).toMatchObject({
      transaction_type: 'idle_fee',
      amount_vnd: -15_000,
      balance_after_vnd: 65_000,
      session_id: String(c.sid),
    });
    const admin = await http('GET', `/api/admin/v1/sessions/${c.sid}`, adminToken);
    expect(admin.status).toBe(200);
    expect(admin.body).toMatchObject({ idle_fee_vnd: 15_000, idle_minutes: 25, debit_vnd: 20_000 });
    expect(admin.body.corrections).toEqual([]);
  });

  it('TC-F20-02 rút súng sau 8 phút → 0 đ, không có dòng sổ cái', async () => {
    const d = await newDriver();
    const c = await rfid(d, ids['S_MAIN']!);
    await status(c.cp, at(8), 'Available');
    expect(await idle.sweep(at(60))).toMatchObject({ zero: 1 });
    expect(await idleRow(c.sid)).toMatchObject({
      idle_minutes: 8,
      fee: 0,
      reason: 'released',
      debit: null,
    });
    expect(await idleDebits(c.sid)).toEqual([]);
    expect(await wallet(d)).toMatchObject({ balance: 80_000 });
  });

  it('TC-F20-06 súng báo lỗi trước khi dừng, rút sau 40 phút → 0 đ', async () => {
    const d = await newDriver();
    const c = await rfid(d, ids['S_MAIN']!, { faultAt: at(-1) });
    await status(c.cp, at(40), 'Available');
    await idle.sweep(at(60));
    expect(await idleRow(c.sid)).toMatchObject({ idle_minutes: 0, fee: 0, reason: 'fault' });
    expect(await idleDebits(c.sid)).toEqual([]);
  });

  it('TC-F20-07 tài xế khác đọc bảng kê → 404', async () => {
    const owner = await newDriver();
    const other = await newDriver();
    const c = await rfid(owner, ids['S_MAIN']!);
    const r = await http(
      'GET',
      `/api/driver/v1/sessions/${c.sid}/statement`,
      await driverToken(other.id),
    );
    expect(r.status).toBe(404);
  });

  it.each(['rfid', 'app'] as const)(
    'ví thiếu (phiên %s): vẫn trừ đủ, ví −15 000 chặn phiên mới; nạp bù thì dùng lại được',
    async (kind) => {
      // 50 000 đ nạp, 25 kWh × 2 000 = 50 000 đ tiền điện → ví về 0, rồi phí chiếm chỗ 15 000.
      const d = await newDriver(50_000);
      const c =
        kind === 'rfid'
          ? await rfid(d, ids['S_MAIN']!, { wh: 25_000 })
          : await app(d, ids['S_MAIN']!, { wh: 25_000 });
      expect(await wallet(d)).toMatchObject({ balance: 0, status: 'active' });
      await status(c.cp, at(25), 'Available');
      await idle.sweep(at(60));
      expect(await wallet(d)).toEqual({
        balance: -15_000,
        status: 'in_shortfall',
        ledger: -15_000,
      });
      expect(await idleDebits(c.sid)).toEqual([expect.objectContaining({ amount: -15_000 })]);

      expect(await sessionsService.authorize(d.card, c.cp)).toBe('Blocked');
      const vehicle = 'vehicle' in c ? c.vehicle : await newVehicle(d);
      const other = await station(ids['S_MAIN']!);
      await expect(
        charging.start(Number(d.id), `t253c-again-${kind}`, {
          connectorId: other.connector,
          vehicleId: vehicle,
          mode: 'full',
        } as never),
      ).rejects.toMatchObject({ code: 'credit_unavailable' });

      await topUp(d, 65_000);
      expect(await wallet(d)).toEqual({ balance: 50_000, status: 'active', ledger: 50_000 });
      expect(await sessionsService.authorize(d.card, c.cp)).toBe('Accepted');
    },
  );

  it('quét hai lần và hai vòng song song → đúng một dòng idle_fee, số dư = Σ sổ cái', async () => {
    const d = await newDriver();
    const c = await rfid(d, ids['S_MAIN']!);
    await status(c.cp, at(30), 'Available');
    const results = await Promise.all([idle.sweep(at(60)), idle.sweep(at(60))]);
    expect(results.reduce((n, r) => n + r.charged, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.failed, 0)).toBe(0);
    await idle.sweep(at(90));
    expect(await idle.settleOne(c.sid, at(90))).toBe('skipped');
    expect(await idleDebits(c.sid)).toEqual([expect.objectContaining({ amount: -20_000 })]);
    expect(await wallet(d)).toEqual({ balance: 60_000, status: 'active', ledger: 60_000 });
  });

  it('phiên chưa quyết toán → chưa xét; quyết toán xong → thu theo đúng số phút đã chiếm', async () => {
    const d = await newDriver();
    const c = await charge(d.card, await station(ids['S_MAIN']!));
    await status(c.cp, at(25), 'Available');
    await idle.sweep(at(60));
    expect(await idleRow(c.sid)).toMatchObject({ fee: null, reason: null });
    expect(await idleDebits(c.sid)).toEqual([]);

    expect(await settlement.settle(c.sid)).toBe('posted');
    await idle.sweep(at(180));
    expect(await idleRow(c.sid)).toMatchObject({ idle_minutes: 25, fee: 15_000 });
  });

  it('đổi giá sau khi phiên bắt đầu → phí theo phiên bản đã lưu ở snapshot', async () => {
    const d = await newDriver();
    const c = await charge(d.card, await station(ids['S_CHANGE']!));
    // Phiên bản mới (cùng giá điện, biểu phí chiếm chỗ khác) có hiệu lực từ chính ngày của phiên.
    await q(
      "UPDATE tariff_periods SET effective_to='2026-12-09', updated_at=now() WHERE tariff_version_id=$1",
      [ids['V_CHANGE_OLD']],
    );
    await version(ids['CHANGE']!, '2026-12-10', OTHER_IDLE);
    expect(await settlement.settle(c.sid)).toBe('posted');
    expect(
      (
        await q(
          'SELECT tariff_version_id::text AS v FROM session_tariff_snapshots WHERE session_id=$1',
          [c.sid],
        )
      )[0]!.v,
    ).toBe(ids['V_CHANGE_OLD']);
    await status(c.cp, at(25), 'Available');
    await idle.sweep(at(60));
    // Biểu phí mới sẽ ra (25 − 5) × 3 000 = 60 000; snapshot giữ biểu phí mặc định → 15 000.
    expect(await idleRow(c.sid)).toMatchObject({ idle_minutes: 25, fee: 15_000 });
  });

  it('đóng tài khoản: 409 connector_not_released khi súng còn cắm; rút súng + quét → đóng được (tài xế và Admin)', async () => {
    // Tài xế tự đóng.
    const self = await newDriver();
    const a = await rfid(self, ids['S_MAIN']!);
    const token = await driverToken(self.id);
    const blocked = await http('POST', '/api/driver/v1/me/account/close', token);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({
      error: 'account_closure_blocked',
      blockers: [{ code: 'connector_not_released', session_id: String(a.sid) }],
    });
    const preview = await http('GET', '/api/driver/v1/me/account/close-preview', token);
    expect(preview.body.blockers).toEqual([
      { code: 'connector_not_released', session_id: String(a.sid) },
    ]);
    await status(a.cp, at(25), 'Available');
    await idle.sweep(at(60));
    const closed = await http('POST', '/api/driver/v1/me/account/close', token);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ closed: true });

    // Admin đóng hộ.
    const byAdmin = await newDriver();
    const b = await rfid(byAdmin, ids['S_MAIN']!);
    const U = '/api/admin/v1/users';
    expect(
      (await http('POST', `${U}/${byAdmin.id}/lock`, adminToken, { note: 'Khoá' })).status,
    ).toBe(200);
    const no = await http('POST', `${U}/${byAdmin.id}/close`, adminToken, { note: 'Đóng' });
    expect(no.status).toBe(409);
    expect(no.body).toMatchObject({
      error: 'account_closure_blocked',
      blockers: [{ code: 'connector_not_released', session_id: String(b.sid) }],
    });
    await status(b.cp, at(25), 'Available');
    await idle.sweep(at(60));
    const yes = await http('POST', `${U}/${byAdmin.id}/close`, adminToken, { note: 'Đóng' });
    expect(yes.status).toBe(200);
    expect(yes.body).toMatchObject({ user: { account_status: 'closed' } });
  });

  it('phiên không có snapshot giá (giá cũ chưa có phiên bản) → không thu, không chặn đóng tài khoản', async () => {
    const d = await newDriver();
    const c = await rfid(d, ids['S_LEGACY']!);
    expect(await q('SELECT 1 FROM session_tariff_snapshots WHERE session_id=$1', [c.sid])).toEqual(
      [],
    );
    await status(c.cp, at(40), 'Available');
    await idle.sweep(at(60));
    expect(
      await q(
        "SELECT 1 FROM credit_transactions WHERE session_id=$1 AND transaction_type='idle_fee'",
        [c.sid],
      ),
    ).toEqual([]);
    const token = await driverToken(d.id);
    const statement = await http('GET', `/api/driver/v1/sessions/${c.sid}/statement`, token);
    expect(statement.body).toMatchObject({ idle_fee: null, total_vnd: 20_000 });
    const preview = await http('GET', '/api/driver/v1/me/account/close-preview', token);
    expect(preview.body.blockers).toEqual([]);
  });

  it('CSMS khởi động lại sau khi dừng sạc, trụ nối lại, rút súng sau 40 phút → không thu (disconnected)', async () => {
    const d = await newDriver();
    const c = await rfid(d, ids['S_MAIN']!);
    // Trước khi CSMS tắt, bản tin cuối của trụ là Finishing ngay sau StopTransaction.
    await q('UPDATE charge_points SET last_message_at=$2, updated_at=now() WHERE id=$1', [
      c.cp,
      at(0),
    ]);
    const fresh = new ConnectionRegistry(db);
    const grace = new OfflineGraceService(
      db,
      { ...loadConfig({ DATABASE_URL }) },
      sessionsService,
      fresh,
      { schedule: () => ({ cancel() {} }) },
    );
    await grace.recoverAfterRestart(at(2));
    const [epoch1] = await q(
      'SELECT closed_at FROM charge_point_connections WHERE charge_point_id=$1 AND epoch=1',
      [c.cp],
    );
    expect(epoch1!.closed_at).toEqual(at(0));

    await fresh.open(
      c.serial,
      { identity: c.serial, call: async () => ({}), close: async () => undefined } as never,
      { openedAt: at(5) },
    );
    await status(c.cp, at(40), 'Available');
    await idle.sweep(at(60));
    expect(await idleRow(c.sid)).toMatchObject({
      idle_minutes: 0,
      fee: 0,
      reason: 'disconnected',
    });
    expect(await idleDebits(c.sid)).toEqual([]);
  });

  describe('CSMS tắt đột ngột sau StopTransaction (epoch 1 chưa ghi closed_at)', () => {
    /** Phiên đã quyết toán; bản tin cuối của trụ (Heartbeat) ở phút 5, rồi CSMS tắt. */
    async function crashed() {
      const d = await newDriver();
      const c = await rfid(d, ids['S_MAIN']!);
      await ocppFrame(c.cp, at(5), 'Heartbeat', {});
      await q('UPDATE charge_points SET last_message_at=$2, updated_at=now() WHERE id=$1', [
        c.cp,
        at(5),
      ]);
      return { d, c };
    }

    it('sweep chạy TRƯỚC recoverAfterRestart → open; sau recoverAfterRestart → 5 phút, 0 đ, disconnected', async () => {
      const { d, c } = await crashed();
      expect(
        (
          await q(
            'SELECT closed_at FROM charge_point_connections WHERE charge_point_id=$1 AND epoch=1',
            [c.cp],
          )
        )[0]!.closed_at,
      ).toBeNull();
      await idle.sweep(at(400));
      expect(await idleRow(c.sid)).toMatchObject({ fee: null, reason: null });
      expect(await idleDebits(c.sid)).toEqual([]);

      const grace = new OfflineGraceService(
        db,
        { ...loadConfig({ DATABASE_URL }) },
        sessionsService,
        new ConnectionRegistry(db),
        { schedule: () => ({ cancel() {} }) },
      );
      await grace.recoverAfterRestart(at(400));
      await idle.sweep(at(401));
      expect(await idleRow(c.sid)).toMatchObject({
        idle_minutes: 5,
        fee: 0,
        reason: 'disconnected',
      });
      expect((await idleRow(c.sid))!.idle_ended_at).toEqual(at(5));
      expect(await idleDebits(c.sid)).toEqual([]);
      expect(await wallet(d)).toMatchObject({ balance: 80_000 });
    });

    it('trụ nối lại (epoch 2) ở phút 90 trước khi epoch 1 được đóng, Available phút 95 → 5 phút, 0 đ', async () => {
      const { c } = await crashed();
      const fresh = new ConnectionRegistry(db);
      await fresh.open(
        c.serial,
        { identity: c.serial, call: async () => ({}), close: async () => undefined } as never,
        { openedAt: at(90) },
      );
      const epochs = await q(
        'SELECT epoch, closed_at FROM charge_point_connections WHERE charge_point_id=$1 ORDER BY epoch',
        [c.cp],
      );
      expect(epochs).toEqual([
        { epoch: 1, closed_at: null },
        { epoch: 2, closed_at: null },
      ]);
      await status(c.cp, at(95), 'Available', 1, 2);
      await idle.sweep(at(400));
      expect(await idleRow(c.sid)).toMatchObject({
        idle_minutes: 5,
        fee: 0,
        reason: 'disconnected',
      });
      expect(await idleDebits(c.sid)).toEqual([]);
    });
  });
});
