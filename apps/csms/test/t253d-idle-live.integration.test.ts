/**
 * T253 phần D (T250, T254, ADR-0029) trên Postgres thật: `progress` trả `idle` / `notices`, số trên app
 * khớp số bị trừ.
 *
 * Phiên qua luồng OCPP thật (StartTransaction → StatusNotification → MeterValues → StopTransaction →
 * quyết toán), ngày cố định 10/12/2026 (giờ VN): Charging 08:00, SuspendedEV 09:00, SoC 80 → D = 9:30.
 * `progress` gọi qua `DriverChargingService.progress(…, now)` cho các mốc giờ, qua HTTP cho quyền và
 * trạng thái `final`. Mỗi ca một trụ riêng. Helper chép từ `t253c-idle-fee.integration.test.ts`.
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { SignJWT } from 'jose';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { DEFAULT_IDLE_FEE, type IdleFeeSchedule } from '../src/sessions/idle-fee.js';
import { IdleFeeService } from '../src/sessions/idle-fee.service.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};
const ALL = [1, 2, 3, 4, 5, 6, 7];
/** Giờ VN ngày 10/12/2026, dạng `hh:mm` hoặc `hh:mm:ss`. */
const at = (t: string) => new Date(`2026-12-10T${t.length === 5 ? `${t}:00` : t}+07:00`);
const iso = (t: string) => at(t).toISOString();
const EPOCH_OPENED = new Date('2026-12-01T00:00:00+07:00');

describeDb('T253d — progress: trạng thái chiếm chỗ và mốc thông báo', () => {
  let db: Db;
  let ledger: CreditLedgerService;
  let settlement: ChargeSettlementService;
  let sessionsService: SessionsService;
  let charging: DriverChargingService;
  let idle: IdleFeeService;
  let server: ConsoleServer;
  let base = '';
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
          WHERE operator_id=$1 AND site_id IS NULL),$4,$5)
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
    const messageId = `t253d-${++logId}`;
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
      identity: `T253D-CP-${cpId}`,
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

  async function newDriver(fund = 300_000): Promise<Driver> {
    seq += 1;
    const id = await one(
      "INSERT INTO users(email,full_name,role) VALUES($1,'Tài Xế','driver') RETURNING id",
      [`d${seq}@t253d.test`],
    );
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      id,
    ]);
    const { creditAccountId } = await ledger.ensureAccounts(Number(id));
    const card = `T253D-CARD-${seq}`;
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
      [`T253DREF${seq}`, d.account, amount, String(62_000_000 + seq), `t253d-key-${seq}`],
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
        [`T253D-CP-${seq}`, `PM-D1-HCM-${String(2630 + seq)}`, site, at('10:00')],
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
    return { cp, connector, serial: `T253D-CP-${seq}` };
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
    tx: number;
  }

  async function heartbeat(cp: number, t: string) {
    await ocppFrame(cp, at(t), 'Heartbeat', {});
  }

  /** Phiên đang chạy: Charging 08:00, SoC 80 lúc 08:30, `SuspendedEV` 09:00 (trừ khi `paused` false). */
  async function begin(idTag: string, site: string, paused = true): Promise<Charge> {
    const st = await station(site);
    const req = { connectorId: 1, idTag, meterStart: 0, timestamp: iso('08:00') };
    await status(st.cp, at('07:59'), 'Preparing');
    const r = await sessionsService.onStartTransaction(
      req,
      await ocppFrame(st.cp, at('08:00'), 'StartTransaction', req),
    );
    await status(st.cp, at('08:00:30'), 'Charging');
    const sample = {
      connectorId: 1,
      transactionId: r.transactionId,
      meterValue: [
        {
          timestamp: iso('08:30'),
          sampledValue: [
            {
              value: '10000',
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
      await ocppFrame(st.cp, at('08:30'), 'MeterValues', sample),
    );
    if (paused) await status(st.cp, at('09:00'), 'SuspendedEV');
    const sid = Number(
      (await q('SELECT id FROM sessions WHERE transaction_no=$1', [r.transactionId]))[0]!.id,
    );
    return { sid, cp: st.cp, tx: r.transactionId };
  }

  /** StopTransaction lúc `stopAt`, Finishing ngay sau, Available lúc `releaseAt`, rồi quyết toán. */
  async function finish(c: Charge, stopAt: Date, releaseAt: Date) {
    const end = {
      transactionId: c.tx,
      meterStop: 10_000,
      timestamp: stopAt.toISOString(),
      reason: 'Local',
    };
    await sessionsService.onStopTransaction(
      end as never,
      await ocppFrame(c.cp, stopAt, 'StopTransaction', end),
    );
    await status(c.cp, new Date(stopAt.getTime() + 1000), 'Finishing');
    await status(c.cp, releaseAt, 'Available');
    expect(await settlement.settle(c.sid)).toBe('posted');
  }

  const progress = (d: Driver, c: Charge, now: Date) =>
    charging.progress(Number(d.id), c.sid, now) as Promise<Record<string, any>>;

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
  /** Tiền điện, điểm, bảng kê của phiên (không gồm id / số dư, khác nhau giữa hai phiên). */
  async function money(sid: number) {
    return q(
      `SELECT cs.energy_wh::int AS wh, cs.amount_vnd::int AS amount, cs.earned_points,
         t.amount_vnd::int AS debit, l.points AS points, s.total_cost_vnd::int AS total_cost
       FROM charging_statements cs JOIN credit_transactions t ON t.id=cs.debit_id
       JOIN loyalty_transactions l ON l.id=cs.loyalty_entry_id JOIN sessions s ON s.id=cs.session_id
       WHERE cs.session_id=$1`,
      [sid],
    );
  }

  /** Ảnh chụp những gì `progress` có thể chạm tới, để kiểm nó không ghi. */
  async function footprint(sid: number) {
    return q(
      `SELECT (SELECT row_to_json(n) FROM session_tariff_snapshots n WHERE n.session_id=$1) AS snap,
         (SELECT row_to_json(s) FROM sessions s WHERE s.id=$1) AS session,
         (SELECT count(*)::int FROM credit_transactions) AS ledger,
         (SELECT count(*)::int FROM loyalty_transactions) AS points,
         (SELECT count(*)::int FROM ocpp_message_log) AS log,
         (SELECT count(*)::int FROM connector_status_events) AS statuses,
         (SELECT count(*)::int FROM session_status_history) AS history,
         (SELECT count(*)::int FROM charge_settlement_jobs) AS jobs,
         (SELECT json_agg(a ORDER BY a.id) FROM credit_accounts a) AS wallets`,
      [sid],
    );
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    for (const [i, op] of ['MAIN', 'LEGACY'].entries())
      ids[op] = await one('INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id', [
        `040025398${i}`,
        `T253d ${op}`,
      ]);
    for (const op of ['MAIN', 'LEGACY'])
      ids[`S_${op}`] = await one(
        'INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id',
        [`T253D-${op}`, ids[op], `Trạm ${op}`],
      );
    await version(ids['MAIN']!, '2026-01-01');
    // Giá cũ, chưa có phiên bản (trước 0056): phiên không có snapshot.
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,days)
       VALUES($1,'normal','00:00','24:00',2000,'2026-01-01',$2::smallint[])`,
      [ids['LEGACY'], ALL],
    );
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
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
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('ca gốc: 9:50 báo 10 000 đ, ví chưa bị trừ; rút súng 11:00 + quét → đúng một dòng −110 000, progress final', async () => {
    const d = await newDriver();
    const c = await begin(d.card, ids['S_MAIN']!);
    const walletBefore = await wallet(d);
    await heartbeat(c.cp, '09:20');
    expect((await progress(d, c, at('09:20'))).idle).toMatchObject({
      state: 'waiting',
      counts_from: iso('09:30'),
      provisional: true,
    });
    await heartbeat(c.cp, '09:45');
    const live = await progress(d, c, at('09:50'));
    expect(live.idle).toMatchObject({
      state: 'accruing',
      provisional: true,
      suspended_at: iso('09:00'),
      counts_from: iso('09:30'),
      fee_starts_at: iso('09:40'),
      minutes: 20,
      amount_vnd: 10_000,
      rate_vnd_per_minute: 1_000,
    });
    expect(live.notices.map((n: any) => n.kind)).toEqual([
      'vehicle_paused',
      'charging_ended',
      'idle_grace_ending',
      'idle_fee_started',
    ]);
    expect(await wallet(d)).toEqual(walletBefore);
    expect(await idleDebits(c.sid)).toEqual([]);

    await finish(c, at('10:55'), at('11:00'));
    expect(await idle.sweep(at('12:00'))).toMatchObject({ charged: 1 });
    expect(await idleDebits(c.sid)).toEqual([expect.objectContaining({ amount: -110_000 })]);
    const token = await driverToken(d.id);
    const final = await http('GET', `/api/driver/v1/sessions/${c.sid}/progress`, token);
    expect(final.status).toBe(200);
    expect(final.body.idle).toMatchObject({
      state: 'final',
      provisional: false,
      counts_from: iso('09:30'),
      minutes: 90,
      amount_vnd: 110_000,
      ended_at: iso('11:00'),
      end_reason: 'released',
    });
    expect(final.body.notices.map((n: any) => n.key)).toEqual(live.notices.map((n: any) => n.key));
  });

  it.each(['09:45:50', '10:31:50', '10:55:50'])(
    'số trên app khớp số trừ: rút súng lúc %s',
    async (release) => {
      const d = await newDriver();
      const c = await begin(d.card, ids['S_MAIN']!);
      const r = at(release);
      const before = new Date(r.getTime() - 30_000);
      await heartbeat(c.cp, '09:31');
      const shown = (await progress(d, c, before)).idle;
      expect(shown.state).toMatch(/grace|accruing/);
      await finish(c, new Date(r.getTime() - 20_000), r);
      await idle.sweep(at('13:00'));
      const row = (
        await q(
          'SELECT idle_fee_vnd::int AS fee FROM session_tariff_snapshots WHERE session_id=$1',
          [c.sid],
        )
      )[0]!;
      expect(row.fee).toBe(shown.amount_vnd);
      expect(row.fee).toBeGreaterThan(0);
    },
  );

  it('tiền điện, điểm, bảng kê không đổi so với cùng phiên không có SuspendedEV', async () => {
    const d = await newDriver();
    const paused = await begin(d.card, ids['S_MAIN']!);
    await finish(paused, at('10:55'), at('11:00'));
    const plain = await begin(d.card, ids['S_MAIN']!, false);
    await finish(plain, at('10:55'), at('11:00'));
    await idle.sweep(at('12:00'));
    expect(await idleDebits(paused.sid)).toEqual([expect.objectContaining({ amount: -110_000 })]);
    expect(await idleDebits(plain.sid)).toEqual([]);
    expect(await money(paused.sid)).toEqual(await money(plain.sid));
    expect(await money(paused.sid)).toEqual([
      expect.objectContaining({ wh: 10_000, amount: 20_000 }),
    ]);
  });

  it('tài xế khác gọi progress → 404', async () => {
    const owner = await newDriver();
    const other = await newDriver();
    const c = await begin(owner.card, ids['S_MAIN']!);
    const r = await http(
      'GET',
      `/api/driver/v1/sessions/${c.sid}/progress`,
      await driverToken(other.id),
    );
    expect(r.status).toBe(404);
  });

  it('phiên không có snapshot → idle null, notices vẫn có charging_ended (không doạ phí)', async () => {
    const d = await newDriver();
    const c = await begin(d.card, ids['S_LEGACY']!);
    await finish(c, at('10:55'), at('11:00'));
    const r = await http(
      'GET',
      `/api/driver/v1/sessions/${c.sid}/progress`,
      await driverToken(d.id),
    );
    expect(r.status).toBe(200);
    expect(r.body.idle).toBeNull();
    expect(r.body.notices).toEqual([
      {
        key: `vehicle_paused@${iso('09:00')}`,
        kind: 'vehicle_paused',
        at: iso('09:00'),
        idle_fee_applies: false,
        episode_at: iso('08:00:30'),
      },
      {
        key: `charging_ended@${iso('09:30')}`,
        kind: 'charging_ended',
        at: iso('09:30'),
        idle_fee_applies: false,
        episode_at: iso('08:00:30'),
      },
    ]);
  });

  it('phiên đang sạc bình thường → idle none, notices rỗng', async () => {
    const d = await newDriver();
    const c = await begin(d.card, ids['S_MAIN']!, false);
    const p = await progress(d, c, at('09:00'));
    expect(p.idle).toMatchObject({ state: 'none', counts_from: null, minutes: 0 });
    expect(p.notices).toEqual([]);
  });

  it('progress không ghi gì vào DB', async () => {
    const d = await newDriver();
    const c = await begin(d.card, ids['S_MAIN']!);
    await heartbeat(c.cp, '09:45');
    const token = await driverToken(d.id);
    const before = await footprint(c.sid);
    await progress(d, c, at('09:50'));
    await http('GET', `/api/driver/v1/sessions/${c.sid}/progress`, token);
    expect(await footprint(c.sid)).toEqual(before);
    await finish(c, at('10:55'), at('11:00'));
    const stopped = await footprint(c.sid);
    await progress(d, c, at('11:30'));
    await http('GET', `/api/driver/v1/sessions/${c.sid}/progress`, token);
    expect(await footprint(c.sid)).toEqual(stopped);
  });
});
