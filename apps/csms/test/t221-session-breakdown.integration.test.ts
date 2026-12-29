/**
 * T221 — phân rã khung giờ trong statement tài xế, chi tiết phiên Admin và route mới
 * `GET /api/operator/v1/sessions/{id}`, trên Postgres thật qua HTTP thật.
 *
 * Phiên được quyết toán bằng `ChargeSettlementService.settle()` thật. Mỗi phiên có sự kiện
 * `TARIFF_CLOCK_UNTRUSTED` nên tính theo giờ CSMS (một khung, T134) — không cần dựng khung OCPP.
 * Ca hai khung giờ qua OCPP thật nằm ở `driver-charges.integration.test.ts` ("amount uses cumulative
 * tariff portions"). Chứng minh:
 * - statement giữ trường cũ, thêm thông tin phiên / segments / gross / rounding / credit_capped /
 *   adjustments / pricing_note / meter_values; bất biến Σ dòng + rounding − credit_capped = số đã trừ;
 * - phiên bị kẹp credit (khoản giữ của intent < gross): credit_capped > 0, rounding nhỏ;
 * - sửa tiền phiên (T151) chỉ thêm `adjustments[]` (không có ghi chú nội bộ của Admin), không đổi các số;
 * - Admin detail có bốn trường; Operator detail 200 / 400 / 401 / 403 / 404 (trạm khác = 404).
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { SignJWT } from 'jose';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { SessionCorrectionService } from '../src/billing/session-correction.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import {
  CSMS_CLOCK_PRICING_NOTE,
  STATEMENT_METER_POINTS_MAX,
} from '../src/sessions/session-breakdown.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t221-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't221', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 't221d', audience: 'app' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50_000,
  cutoffReserveVnd: 10_000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600_000,
};
/** Giá lẻ để exact_amount_milli_vnd có phần lẻ: 15 001 Wh × 3 333 = 49 998 333 milli-VND. */
const PRICE = 3333;
const ENERGY = 15_001;
const GROSS = 49_998;
const statementPath = (id: number) => `/api/driver/v1/sessions/${id}/statement`;
const adminPath = (id: number | string) => `/api/admin/v1/sessions/${id}`;
const operatorPath = (id: number | string) => `/api/operator/v1/sessions/${id}`;

type Body = Record<string, any>;

describeDb('T221 phân rã khung giờ trong statement và chi tiết phiên', () => {
  let db: Db;
  let server: ConsoleServer;
  let ledger: CreditLedgerService;
  let loyalty: LoyaltyService;
  let settlement: ChargeSettlementService;
  let base = '';
  let seq = 0;
  const ids: Record<string, number> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const num = async (sql: string, params: unknown[] = []) =>
    Number(Object.values((await q(sql, params))[0]!)[0]);

  async function call(method: string, path: string, token?: string) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Body };
  }

  async function driverToken(driverId: number) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ role: 'driver' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(String(driverId))
      .setIssuer(DRIVER.issuer)
      .setAudience(DRIVER.audience)
      .setIssuedAt(now)
      .setExpirationTime(now + 600)
      .sign(DRIVER.secret);
  }

  /** Tài xế có ví 200 000 (top-up đã cộng) và một xe. */
  async function newDriver() {
    seq += 1;
    const driver = await num(
      `INSERT INTO users (email, full_name, role) VALUES ($1, 'Tài Xế', 'driver') RETURNING id`,
      [`d-${seq}@t221.test`],
    );
    await q(
      `INSERT INTO drivers (user_id, consent_version, consent_given_at) VALUES ($1, 'v1', now())`,
      [driver],
    );
    const { creditAccountId } = await ledger.ensureAccounts(driver);
    const topUp = await num(
      `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd, status,
         gateway_transaction_no, idempotency_key, expires_at, created_at, completed_at)
       VALUES ($1, $2, 200000, 200000, 'credited', $3, $4, now() + interval '15 minutes',
         now() - interval '1 day', now() - interval '1 hour') RETURNING id`,
      [`T221REF${seq}`, creditAccountId, String(72_100_000 + seq), `t221-key-${seq}`],
    );
    await ledger.post(db.$client, creditAccountId, 'top_up', 200_000, { topUpId: topUp });
    const vehicle = await num(
      `INSERT INTO vehicles (plate_number, driver_id, vehicle_model_id, is_default)
       VALUES ($1, $2, $3, true) RETURNING id`,
      [`51K-221.${String(seq).padStart(2, '0')}`, driver, ids['model']],
    );
    return { driver, vehicle, token: await driverToken(driver) };
  }

  /**
   * Phiên đã dừng `reconciled` ở trạm `siteKey`, giờ CSMS (TARIFF_CLOCK_UNTRUSTED), `samples` mẫu
   * công tơ. `app_qr` kèm intent giữ `reserved` đồng; `rfid` không intent.
   */
  async function stoppedSession(
    d: { driver: number; vehicle: number },
    opts: {
      origin?: 'rfid' | 'app_qr';
      reserved?: number;
      samples?: number;
      siteKey?: string;
    } = {},
  ) {
    seq += 1;
    const cp = await num(
      `INSERT INTO charge_points (serial_number, display_code, site_id) VALUES ($1, $2, $3) RETURNING id`,
      [`T221-CP-${seq}`, `PM-T221-${String(seq).padStart(3, '0')}`, ids[opts.siteKey ?? 'S1']],
    );
    const conn = await num(
      'INSERT INTO connectors (charge_point_id, connector_no) VALUES ($1, 2) RETURNING id',
      [cp],
    );
    const session = await num(
      `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin, payment_mode,
         status, cp_started_at, received_started_at, meter_start_wh, driver_id, vehicle_id,
         received_stopped_at, cp_stopped_at, meter_stop_wh, energy_wh, stop_reason)
       VALUES ($1, $2, 2, $3, $4, 'csms_billed', 'reconciled', now() - interval '2 hours',
         now() - interval '2 hours', 1000, $5, $6, now() - interval '1 hour', now() - interval '1 hour',
         $7, $8, 'EVDisconnected') RETURNING id`,
      [
        conn,
        cp,
        `T221TAG${seq}`,
        opts.origin ?? 'rfid',
        d.driver,
        d.vehicle,
        1000 + ENERGY,
        ENERGY,
      ],
    );
    await q(
      `INSERT INTO session_status_history (session_id, from_status, to_status, event, note)
       VALUES ($1, 'active', 'active', 'TARIFF_CLOCK_UNTRUSTED', 'tariff_clock_invalid_timestamp t221')`,
      [session],
    );
    const samples = opts.samples ?? 0;
    for (let i = 0; i < samples; i++)
      await q(
        `INSERT INTO meter_values (session_id, cp_timestamp, received_at, measurand, value, unit)
         VALUES ($1, now() - interval '2 hours' + $2 * interval '1 second',
           now() - interval '2 hours' + $2 * interval '1 second',
           'Energy.Active.Import.Register', $3, 'Wh')`,
        [session, (i + 1) * 10, 1000 + Math.round(((i + 1) * ENERGY) / samples)],
      );
    if (opts.origin === 'app_qr')
      await q(
        `INSERT INTO driver_charge_intents (driver_id, vehicle_id, connector_id, id_tag,
           idempotency_key, request_hash, energy_limit_wh, reserved_vnd, state, session_id)
         VALUES ($1, $2, $3, $4, $5, 'h', 100000, $6, 'effect', $7)`,
        [d.driver, d.vehicle, conn, `T221TAG${seq}`, `t221-intent-${seq}`, opts.reserved, session],
      );
    return session;
  }

  /** Bất biến T221 trên một body có bốn trường; trả về Σ dòng. */
  function expectInvariant(body: Body, charged: number) {
    const lines = (body['segments'] as Body[]).reduce((s, x) => s + x['amount_vnd'], 0);
    expect(lines + body['rounding_vnd'] - body['credit_capped_vnd']).toBe(charged);
    expect(body['gross_vnd'] - body['credit_capped_vnd']).toBe(charged);
    expect(Math.abs(body['rounding_vnd'])).toBeLessThanOrEqual(body['segments'].length);
    return lines;
  }

  beforeAll(async () => {
    const quiet = () => undefined;
    Logger.overrideLogger({ log: quiet, warn: quiet, error: quiet });
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    ledger = new CreditLedgerService(db);
    loyalty = new LoyaltyService(POLICY);
    settlement = new ChargeSettlementService(db, ledger, loyalty, POLICY);
    const hash = await hashChargePointPassword(PASSWORD);
    ids['op'] = await num(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400221001','T221 Op') RETURNING id",
    );
    for (const s of ['S1', 'S2'])
      ids[s] = await num(
        'INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id',
        [`T221-${s}`, ids['op'], `Trạm ${s}`],
      );
    for (const [key, role, site] of [
      ['admin', 'admin', null],
      ['s1', 'operator_staff', 'S1'],
      ['s2', 'operator_staff', 'S2'],
    ] as const) {
      ids[key] = await num(
        'INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id',
        [`${key}@t221.test`, key, role, hash],
      );
      if (site)
        await q(
          `WITH staff AS (INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
         VALUES($1,$2,'manager',$3) RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=staff.user_id,updated_at=now() FROM staff WHERE sites.id=staff.site_id`,
          [ids[key], ids['op'], ids[site]],
        );
    }
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
       VALUES($1,'normal','00:00','24:00',$2,'2026-01-01')`,
      [ids['op'], PRICE],
    );
    ids['model'] = await num(
      "INSERT INTO vehicle_models(brand,model_name) VALUES('T221','EV') RETURNING id",
    );

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      new DriverChargingService(db, registry, settlement, POLICY),
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 's1', 's2']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@t221.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('T221-01 statement: trường cũ giữ nguyên, thêm thông tin phiên, 1 segment giờ CSMS kèm pricing_note, credit_capped 0, bất biến', async () => {
    const d = await newDriver();
    const session = await stoppedSession(d, { samples: 250 });
    // Chưa quyết toán → 404 như cũ.
    expect((await call('GET', statementPath(session), d.token)).status).toBe(404);
    expect(await settlement.settle(session)).toBe('posted');

    const r = await call('GET', statementPath(session), d.token);
    expect(r.status).toBe(200);
    const b = r.body;
    expect(b).toMatchObject({
      session_id: String(session),
      driver_id: String(d.driver),
      energy_wh: ENERGY,
      amount_vnd: GROSS,
      earned_points: 49,
      stop_reason: 'EVDisconnected',
      site: { id: String(ids['S1']), name: 'Trạm S1' },
      charge_point_display_code: expect.stringMatching(/^PM-T221-/),
      connector_no: 2,
      vehicle: { id: String(d.vehicle), label: expect.stringMatching(/^51K-221\./) },
      gross_vnd: GROSS,
      rounding_vnd: 0,
      credit_capped_vnd: 0,
      adjustments: [],
      pricing_note: CSMS_CLOCK_PRICING_NOTE,
    });
    expect(b['debit_id']).toMatch(/^[1-9][0-9]*$/);
    expect(b['started_at']).toEqual(expect.any(String));
    expect(b['stopped_at']).toEqual(expect.any(String));
    expect(b['segments']).toEqual([
      {
        label: 'normal',
        from: b['started_at'],
        to: b['stopped_at'],
        energy_wh: ENERGY,
        price_per_kwh_vnd: PRICE,
        amount_vnd: GROSS,
      },
    ]);
    expectInvariant(b, b['amount_vnd']);
    expect(await num('SELECT total_cost_vnd FROM sessions WHERE id=$1', [session])).toBe(
      b['amount_vnd'],
    );
    // 250 mẫu → tối đa 200 điểm, giữ điểm đầu và cuối, theo giờ CSMS (received_at).
    const points = b['meter_values'] as { at: string; wh: number }[];
    expect(points).toHaveLength(STATEMENT_METER_POINTS_MAX);
    const all = await q(
      `SELECT received_at, value FROM meter_values WHERE session_id=$1 ORDER BY received_at`,
      [session],
    );
    expect(points[0]).toEqual({
      at: (all[0]!['received_at'] as Date).toISOString(),
      wh: Math.round(Number(all[0]!['value'])),
    });
    expect(points.at(-1)).toEqual({
      at: (all.at(-1)!['received_at'] as Date).toISOString(),
      wh: 1000 + ENERGY,
    });
    expect(points.every((p, i) => i === 0 || p.at > points[i - 1]!.at)).toBe(true);
  });

  it('T221-02 phiên bị kẹp credit (khoản giữ < gross): credit_capped > 0, rounding vẫn nhỏ, bất biến', async () => {
    const d = await newDriver();
    const session = await stoppedSession(d, { origin: 'app_qr', reserved: 20_000 });
    expect(await settlement.settle(session)).toBe('posted');
    const b = (await call('GET', statementPath(session), d.token)).body;
    expect(b['amount_vnd']).toBe(20_000);
    expect(b['gross_vnd']).toBe(GROSS);
    expect(b['credit_capped_vnd']).toBe(GROSS - 20_000);
    expect(b['rounding_vnd']).toBe(0);
    // Mỗi dòng vẫn là điện × giá của chính dòng, không phải số đã phân bổ.
    expect(b['segments'][0]['amount_vnd']).toBe(GROSS);
    expectInvariant(b, 20_000);
    expect(await num('SELECT total_cost_vnd FROM sessions WHERE id=$1', [session])).toBe(20_000);
    expect(
      await num('SELECT amount_vnd FROM session_tariff_segments WHERE session_id=$1', [session]),
    ).toBe(20_000);
  });

  it('T221-03 sửa tiền phiên chỉ thêm adjustments[] (không có ghi chú Admin), không đổi các số; tài xế khác → 404', async () => {
    const d = await newDriver();
    const other = await newDriver();
    const session = await stoppedSession(d);
    expect(await settlement.settle(session)).toBe('posted');
    const before = (await call('GET', statementPath(session), d.token)).body;
    await new SessionCorrectionService(db, ledger, loyalty).correct({
      sessionId: session,
      adminUserId: ids['admin']!,
      amountVnd: 5_000,
      note: 'Tru sai kWh, tra lai theo bien ban T221',
      idempotencyKey: `t221-correct-${session}`,
    });
    const after = (await call('GET', statementPath(session), d.token)).body;
    expect(after['adjustments']).toEqual([
      {
        id: expect.stringMatching(/^[1-9][0-9]*$/),
        amount_vnd: 5_000,
        created_at: expect.any(String),
      },
    ]);
    // Ghi chú là nội bộ của Admin: không có ở statement, vẫn có ở chi tiết phiên Admin.
    expect(after['adjustments'][0]).not.toHaveProperty('note');
    expect((await call('GET', adminPath(session), tokens['admin'])).body['corrections']).toEqual([
      expect.objectContaining({ note: 'Tru sai kWh, tra lai theo bien ban T221' }),
    ]);
    const { adjustments: _a, ...restAfter } = after;
    const { adjustments: _b, ...restBefore } = before;
    expect(restAfter).toEqual(restBefore);
    expect((await call('GET', statementPath(session), other.token)).status).toBe(404);
  });

  it('T221-04 Admin detail có segments / gross / rounding / credit_capped; chưa quyết toán → [] và null', async () => {
    const d = await newDriver();
    const settled = await stoppedSession(d, { origin: 'app_qr', reserved: 30_000 });
    expect(await settlement.settle(settled)).toBe('posted');
    const r = await call('GET', adminPath(settled), tokens['admin']);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      debit_vnd: 30_000,
      gross_vnd: GROSS,
      rounding_vnd: 0,
      credit_capped_vnd: GROSS - 30_000,
      segments: [
        { label: 'normal', energy_wh: ENERGY, price_per_kwh_vnd: PRICE, amount_vnd: GROSS },
      ],
    });
    expectInvariant(r.body, r.body['debit_vnd']);

    const pending = await stoppedSession(d);
    expect((await call('GET', adminPath(pending), tokens['admin'])).body).toMatchObject({
      segments: [],
      gross_vnd: null,
      rounding_vnd: null,
      credit_capped_vnd: null,
    });
  });

  it('T221-05 Operator detail 200: phiên trạm mình, có phân rã, không lộ tài xế', async () => {
    const d = await newDriver();
    const session = await stoppedSession(d);
    expect(await settlement.settle(session)).toBe('posted');
    const r = await call('GET', operatorPath(session), tokens['s1']);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      id: String(session),
      site_id: String(ids['S1']),
      site_name: 'Trạm S1',
      status: 'reconciled',
      payment_mode: 'csms_billed',
      energy_wh: ENERGY,
      stop_reason: 'EVDisconnected',
      debit_vnd: GROSS,
      corrected_vnd: 0,
      cp_started_at: expect.any(String),
      cp_stopped_at: expect.any(String),
      gross_vnd: GROSS,
      rounding_vnd: 0,
      credit_capped_vnd: 0,
      segments: [{ label: 'normal', amount_vnd: GROSS }],
    });
    for (const hidden of [
      'driver',
      'corrections',
      'points_earned',
      'correctable_vnd',
      'correction_blocked_reason',
    ])
      expect(r.body).not.toHaveProperty(hidden);
    expect(JSON.stringify(r.body)).not.toContain('@t221.test');
  });

  it('T221-06 Operator detail 400 / 401 / 403 / 404: id sai, không token, sai role, trạm khác, không có', async () => {
    const d = await newDriver();
    const session = await stoppedSession(d);
    expect((await call('GET', operatorPath('abc'), tokens['s1'])).status).toBe(400);
    expect((await call('GET', operatorPath('0'), tokens['s1'])).status).toBe(400);
    expect((await call('GET', `${operatorPath(session)}?x=1`, tokens['s1'])).status).toBe(400);
    expect((await call('GET', operatorPath(session))).status).toBe(401);
    expect((await call('GET', operatorPath(session), d.token)).status).toBe(403);
    expect((await call('GET', operatorPath(session), tokens['admin'])).status).toBe(403);
    const otherSite = await call('GET', operatorPath(session), tokens['s2']);
    expect(otherSite.status).toBe(404);
    expect(otherSite.body).toMatchObject({ error: 'not_found' });
    const missing = await call('GET', operatorPath(999_999_999), tokens['s1']);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(otherSite.body);
    // Phiên trạm S2 thì s2 xem được.
    const s2Session = await stoppedSession(d, { siteKey: 'S2' });
    expect((await call('GET', operatorPath(s2Session), tokens['s2'])).status).toBe(200);
    expect((await call('POST', operatorPath(session), tokens['s1'])).status).toBe(405);
  });
});
