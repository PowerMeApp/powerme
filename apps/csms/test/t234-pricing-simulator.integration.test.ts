/**
 * T234 — Price Simulator qua HTTP thật (`ConsoleServer` → operator-api) trên Postgres thật.
 *
 * TC-SIM-01 (phiên thật hai khung, đồng hồ cp / cp_offset / csms, khớp từng dòng quyết toán) nằm ở
 * `wf01-driver-charging.integration.test.ts`, vì dùng lại fixture OCPP thật của file đó. File này:
 * - TC-SIM-02: profile qua nửa đêm với mẫu có band vắt ngày 22:00–06:00, và bảng giá trạm;
 * - TC-SIM-03: biên [start, end) — kết thúc đúng lúc đổi khung không sinh dòng 0 Wh;
 * - TC-SIM-04: `per_minute_vnd` tách khỏi tiền điện, làm tròn một lần;
 * - TC-SIM-05: 400 / 404 / 409, route không ghi gì;
 * - TC-SIM-06: 401 / 403;
 * - phiên bị kẹp credit: `credit_capped_vnd` > 0, `diff_vnd` ≠ 0 với chính bảng giá trạm.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t234-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't234', audience: 'dashboard' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50_000,
  cutoffReserveVnd: 10_000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600_000,
};
const SIMULATE = '/api/admin/v1/pricing/simulate';
const TEMPLATES = '/api/admin/v1/pricing/templates';
/** Thời điểm theo giờ Việt Nam. */
const vn = (iso: string) => `${iso}+07:00`;
const at = (iso: string) => new Date(vn(iso)).toISOString();

type Body = Record<string, any>;

describeDb('T234 Price Simulator (HTTP + Postgres thật)', () => {
  let db: Db;
  let server: ConsoleServer;
  let ledger: CreditLedgerService;
  let settlement: ChargeSettlementService;
  let base = '';
  let seq = 0;
  const ids: Record<string, number> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const num = async (sql: string, params: unknown[] = []) =>
    Number(Object.values((await q(sql, params))[0]!)[0]);

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Body };
  }
  const simulate = (body: unknown, token = tokens['admin']) => call('POST', SIMULATE, token, body);
  const profile = (start: string, end: string, energy_wh: number) => ({
    profile: { start: vn(start), end: vn(end), energy_wh },
  });

  /** Tài xế có ví 200 000 và một xe (như t221). */
  async function newDriver() {
    seq += 1;
    const driver = await num(
      `INSERT INTO users (email, full_name, role) VALUES ($1, 'Tài Xế', 'driver') RETURNING id`,
      [`d-${seq}@t234.test`],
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
      [`T234REF${seq}`, creditAccountId, String(72_340_000 + seq), `t234-key-${seq}`],
    );
    await ledger.post(db.$client, creditAccountId, 'top_up', 200_000, { topUpId: topUp });
    const vehicle = await num(
      `INSERT INTO vehicles (plate_number, driver_id, vehicle_model_id, is_default)
       VALUES ($1, $2, $3, true) RETURNING id`,
      [`51K-234.${String(seq).padStart(2, '0')}`, driver, ids['model']],
    );
    return { driver, vehicle };
  }

  /**
   * Phiên đã dừng `reconciled` ở trạm S1, giờ CSMS (TARIFF_CLOCK_UNTRUSTED, một khung — T134),
   * 15 001 Wh. `app_qr` kèm intent giữ `reserved` đồng (để kẹp credit).
   */
  async function stoppedSession(
    d: { driver: number; vehicle: number },
    opts: { origin?: 'rfid' | 'app_qr'; reserved?: number } = {},
  ) {
    seq += 1;
    const cp = await num(
      `INSERT INTO charge_points (serial_number, display_code, site_id) VALUES ($1, $2, $3) RETURNING id`,
      [`T234-CP-${seq}`, `PM-T234-${String(seq).padStart(3, '0')}`, ids['S1']],
    );
    const conn = await num(
      'INSERT INTO connectors (charge_point_id, connector_no) VALUES ($1, 1) RETURNING id',
      [cp],
    );
    const session = await num(
      `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin, payment_mode,
         status, cp_started_at, received_started_at, meter_start_wh, driver_id, vehicle_id,
         received_stopped_at, cp_stopped_at, meter_stop_wh, energy_wh, stop_reason)
       VALUES ($1, $2, 1, $3, $4, 'csms_billed', 'reconciled', now() - interval '2 hours',
         now() - interval '2 hours', 1000, $5, $6, now() - interval '1 hour', now() - interval '1 hour',
         16001, 15001, 'EVDisconnected') RETURNING id`,
      [conn, cp, `T234TAG${seq}`, opts.origin ?? 'rfid', d.driver, d.vehicle],
    );
    await q(
      `INSERT INTO session_status_history (session_id, from_status, to_status, event, note)
       VALUES ($1, 'active', 'active', 'TARIFF_CLOCK_UNTRUSTED', 'tariff_clock_invalid_timestamp t234')`,
      [session],
    );
    if (opts.origin === 'app_qr')
      await q(
        `INSERT INTO driver_charge_intents (driver_id, vehicle_id, connector_id, id_tag,
           idempotency_key, request_hash, energy_limit_wh, reserved_vnd, state, session_id)
         VALUES ($1, $2, $3, $4, $5, 'h', 100000, $6, 'effect', $7)`,
        [d.driver, d.vehicle, conn, `T234TAG${seq}`, `t234-intent-${seq}`, opts.reserved, session],
      );
    return session;
  }

  beforeAll(async () => {
    const quiet = () => undefined;
    Logger.overrideLogger({ log: quiet, warn: quiet, error: quiet });
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    ledger = new CreditLedgerService(db);
    settlement = new ChargeSettlementService(db, ledger, new LoyaltyService(POLICY), POLICY);
    const hash = await hashChargePointPassword(PASSWORD);
    ids['op'] = await num(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400234001','T234 Op') RETURNING id",
    );
    ids['op2'] = await num(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400234002','T234 Op hở giờ') RETURNING id",
    );
    ids['S1'] = await num(
      "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T234-S1',$1,'Trạm S1') RETURNING id",
      [ids['op']],
    );
    ids['S2'] = await num(
      "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T234-S2',$1,'Trạm hở giờ') RETURNING id",
      [ids['op2']],
    );
    // S1: đồng giá 3 000 đ/kWh cả ngày. Op2 (S2): chỉ có khung 00:00–12:00 → hở từ 12:00.
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
       VALUES($1,'normal','00:00','24:00',3000,'2026-01-01'),
             ($2,'normal','00:00','12:00',2000,'2026-01-01')`,
      [ids['op'], ids['op2']],
    );
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
    ] as const) {
      ids[key] = await num(
        'INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id',
        [`${key}@t234.test`, key, role, hash],
      );
    }
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    await q(
      `WITH staff AS (INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
         VALUES($1,$2,'manager',$3) RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=staff.user_id,updated_at=now() FROM staff WHERE sites.id=staff.site_id`,
      [ids['staff'], ids['op'], ids['S1']],
    );
    ids['model'] = await num(
      "INSERT INTO vehicle_models(brand,model_name) VALUES('T234','EV') RETURNING id",
    );

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
    };
    const registry = new ConnectionRegistry(db);
    // Thứ tự tham số như Nest tiêm (console.server.ts); `settlement` là tham số cuối (T234).
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      new DriverChargingService(db, registry, settlement, POLICY),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      settlement,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staff']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@t234.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('TC-SIM-06 không token → 401, tài khoản Operator → 403, cả hai route; Admin đọc được danh mục', async () => {
    for (const [method, path, body] of [
      ['GET', TEMPLATES, undefined],
      ['POST', SIMULATE, { source: { session_id: 1 }, tariffs: ['vn-dong-gia'] }],
    ] as const) {
      expect((await call(method, path, undefined, body)).status).toBe(401);
      expect((await call(method, path, 'khong-phai-jwt', body)).status).toBe(401);
      const staff = await call(method, path, tokens['staff'], body);
      expect(staff.status).toBe(403);
    }
    const r = await call('GET', TEMPLATES, tokens['admin']);
    expect(r.status).toBe(200);
    expect(r.body['fx']).toMatchObject({ as_of: '2026-12-03', USD: expect.any(Number) });
    expect(r.body['templates']).toHaveLength(7);
    expect(r.body['templates'][0]).toMatchObject({
      id: 'vn-3-khung',
      region: 'VN',
      source: expect.stringMatching(/^https:\/\//),
      bands: expect.arrayContaining([
        expect.objectContaining({ label: 'Thấp điểm', start: '22:00', end: '04:00' }),
      ]),
    });
    // Sai method → 405, có query → 400.
    expect((await call('POST', TEMPLATES, tokens['admin'], {})).status).toBe(405);
    expect((await call('GET', SIMULATE, tokens['admin'])).status).toBe(405);
    expect((await call('GET', `${TEMPLATES}?region=VN`, tokens['admin'])).status).toBe(400);
  });

  it('BR-P69: không còn API giả lập giá công khai — hai đường cũ trả 404, không cần đăng nhập', async () => {
    const body = {
      source: profile('2026-12-02T21:00:00', '2026-12-03T07:00:20', 10001),
      tariffs: ['cn-2-khung', 'eu-flat-per-minute', 'vn-3-khung'],
    };
    expect((await simulate(body)).status).toBe(200);
    const templates = await call('GET', '/api/public/v1/pricing/templates');
    expect(templates.status).toBe(404);
    expect(templates.body).toEqual({ error: 'not_found', detail: expect.any(String) });
    const simulated = await call('POST', '/api/public/v1/pricing/simulate', undefined, body);
    expect(simulated.status).toBe(404);
    expect(simulated.body).toEqual({ error: 'not_found', detail: expect.any(String) });
  });

  it('TC-SIM-02 profile qua nửa đêm: band vắt ngày 22:00–06:00 thành một dòng, Wh nội suy đều; bảng giá trạm chia ở nửa đêm', async () => {
    const r = await simulate({
      source: profile('2026-12-02T21:00:00', '2026-12-03T07:00:00', 10_000),
      tariffs: ['cn-2-khung', { site: ids['S1'] }],
    });
    expect(r.status).toBe(200);
    expect(r.body['source']).toEqual({
      kind: 'profile',
      start: at('2026-12-02T21:00:00'),
      end: at('2026-12-03T07:00:00'),
      energy_wh: 10_000,
    });
    const [cn, site] = r.body['results'];
    // 10 giờ đều: 21–22 Peak 1 000 Wh, 22–06 Valley 8 000 Wh, 06–07 Peak 1 000 Wh.
    expect(cn.segments).toEqual([
      {
        label: 'Peak',
        from: at('2026-12-02T21:00:00'),
        to: at('2026-12-02T22:00:00'),
        energy_wh: 1000,
        price_per_kwh_vnd: 5455,
        amount_vnd: 5455,
      },
      {
        label: 'Valley',
        from: at('2026-12-02T22:00:00'),
        to: at('2026-12-03T06:00:00'),
        energy_wh: 8000,
        price_per_kwh_vnd: 4262,
        amount_vnd: 34096,
      },
      {
        label: 'Peak',
        from: at('2026-12-03T06:00:00'),
        to: at('2026-12-03T07:00:00'),
        energy_wh: 1000,
        price_per_kwh_vnd: 5455,
        amount_vnd: 5455,
      },
    ]);
    expect(cn).toMatchObject({
      tariff: { kind: 'template', id: 'cn-2-khung' },
      energy_total_vnd: 45006,
      rounding_vnd: 0,
      time_fee_vnd: 0,
      total_vnd: 45006,
    });
    expect(cn).not.toHaveProperty('actual_billed_vnd');
    // Bảng giá trạm đồng giá: hai ngày → hai dòng chia ở nửa đêm, 3 000 + 7 000 Wh.
    expect(site.tariff).toEqual({ kind: 'site', id: `site:${ids['S1']}`, name: 'Trạm S1' });
    expect(site.segments.map((s: Body) => [s.label, s.to, s.energy_wh])).toEqual([
      ['normal', at('2026-12-03T00:00:00'), 3000],
      ['normal', at('2026-12-03T07:00:00'), 7000],
    ]);
    expect(site.total_vnd).toBe(30_000);
  });

  it('TC-SIM-03 biên [start, end): kết thúc đúng lúc đổi khung không sinh dòng 0 Wh ở khung sau', async () => {
    const r = await simulate({
      source: profile('2026-12-02T15:00:00', '2026-12-02T16:00:00', 7_001),
      tariffs: ['us-tou', 'cn-2-khung'],
    });
    expect(r.status).toBe(200);
    const [us, cn] = r.body['results'];
    // us-tou: 15:00–16:00 là Partial peak; 16:00 là lúc Peak bắt đầu → không có dòng Peak.
    expect(us.segments).toEqual([
      expect.objectContaining({ label: 'Partial peak', energy_wh: 7001, amount_vnd: 76157 }),
    ]);
    // 7 001 Wh × 10 878 = 76 156 878 milli-VND → 76 157 (làm tròn một lần).
    expect(us).toMatchObject({ energy_total_vnd: 76157, rounding_vnd: 0 });
    expect(cn.segments).toHaveLength(1);
    // Bắt đầu đúng lúc đổi khung: không có dòng 0 Wh ở khung trước.
    const exact = await simulate({
      source: profile('2026-12-02T22:00:00', '2026-12-02T23:00:00', 1_000),
      tariffs: ['cn-2-khung'],
    });
    expect(exact.body['results'][0].segments).toEqual([
      expect.objectContaining({ label: 'Valley', energy_wh: 1000 }),
    ]);
  });

  it('TC-SIM-04 phí theo phút tách khỏi tiền điện, làm tròn một lần', async () => {
    // 30 phút 20 giây = 30,333… phút × 2 900 = 87 966,67 → 87 967.
    const r = await simulate({
      source: profile('2026-12-02T10:00:00', '2026-12-02T10:30:20', 20_000),
      tariffs: ['eu-flat-per-minute', 'vn-dong-gia'],
    });
    expect(r.status).toBe(200);
    const [eu, vnFlat] = r.body['results'];
    expect(eu).toMatchObject({
      energy_total_vnd: 400_200,
      time_fee_vnd: 87_967,
      total_vnd: 488_167,
    });
    expect(eu.segments).toEqual([
      expect.objectContaining({
        energy_wh: 20_000,
        price_per_kwh_vnd: 20_010,
        amount_vnd: 400_200,
      }),
    ]);
    expect(vnFlat).toMatchObject({ time_fee_vnd: 0, total_vnd: vnFlat.energy_total_vnd });
  });

  it('TC-SIM-05 400 invalid_input cho mọi body sai', async () => {
    const ok = profile('2026-12-02T10:00:00', '2026-12-02T11:00:00', 1000);
    const bad: unknown[] = [
      {},
      { tariffs: ['vn-dong-gia'] },
      { source: ok },
      { source: { ...ok, session_id: 1 }, tariffs: ['vn-dong-gia'] },
      { source: {}, tariffs: ['vn-dong-gia'] },
      { source: ok, tariffs: [] },
      {
        source: ok,
        tariffs: Array(9)
          .fill(0)
          .map((_, i) => ({ site: i + 1 })),
      },
      { source: ok, tariffs: ['khong-co-mau-nay'] },
      { source: ok, tariffs: ['vn-dong-gia', 'vn-dong-gia'] },
      { source: ok, tariffs: [{ site: 0 }] },
      { source: ok, tariffs: [{ site: '7' }] },
      { source: ok, tariffs: [{ site: 7, extra: 1 }] },
      { source: ok, tariffs: ['vn-dong-gia'], note: 'trường lạ' },
      { source: { session_id: 1.5 }, tariffs: ['vn-dong-gia'] },
      { source: { session_id: -1 }, tariffs: ['vn-dong-gia'] },
      {
        source: profile('2026-12-02T11:00:00', '2026-12-02T11:00:00', 1000),
        tariffs: ['vn-dong-gia'],
      },
      {
        source: profile('2026-12-02T11:00:00', '2026-12-02T10:00:00', 1000),
        tariffs: ['vn-dong-gia'],
      },
      {
        source: profile('2026-01-01T00:00:00', '2027-01-03T00:00:00', 1000),
        tariffs: ['vn-dong-gia'],
      },
      {
        source: profile('2026-12-02T10:00:00', '2026-12-02T11:00:00', 0),
        tariffs: ['vn-dong-gia'],
      },
      {
        source: profile('2026-12-02T10:00:00', '2026-12-02T11:00:00', 1.5),
        tariffs: ['vn-dong-gia'],
      },
      { source: { profile: { ...ok.profile, power_kw: 7 } }, tariffs: ['vn-dong-gia'] },
      {
        source: { profile: { ...ok.profile, start: '2026-12-02 10:00' } },
        tariffs: ['vn-dong-gia'],
      },
      {
        source: { profile: { ...ok.profile, start: '2026-12-02T10:00:00' } },
        tariffs: ['vn-dong-gia'],
      },
      // Ngày/giờ lịch không tồn tại: new Date tự lăn sang ngày khác, phải chặn ở chuỗi.
      ...[
        '2026-02-30T08:00+07:00',
        '2026-02-29T08:00+07:00', // 2026 không nhuận
        '2026-04-31T08:00Z',
        '2026-03-01T24:00+07:00',
        '2026-03-01T08:60Z',
        '2026-03-01T08:00+15:00',
      ].flatMap((at) => [
        // Còn lại đều hợp lệ (start < end, dưới 366 ngày) → 400 chỉ vì thời điểm sai.
        {
          source: { profile: { start: at, end: '2026-12-02T11:00+07:00', energy_wh: 1000 } },
          tariffs: ['vn-dong-gia'],
        },
        {
          source: { profile: { start: '2026-01-01T00:00+07:00', end: at, energy_wh: 1000 } },
          tariffs: ['vn-dong-gia'],
        },
      ]),
    ];
    for (const body of bad) {
      const r = await simulate(body);
      expect([JSON.stringify(body), r.status, r.body['error']]).toEqual([
        JSON.stringify(body),
        400,
        'invalid_input',
      ]);
    }
    // 29/02 của năm nhuận vẫn hợp lệ.
    const leap = await simulate({
      source: {
        profile: {
          start: '2028-02-29T08:00+07:00',
          end: '2028-02-29T09:00+07:00',
          energy_wh: 1000,
        },
      },
      tariffs: ['vn-dong-gia'],
    });
    expect(leap.status).toBe(200);
  });

  it('xử lý ngày nhuận Gregorian của năm 0000', async () => {
    const valid = await simulate({
      source: profile('0000-02-29T08:00:00', '0000-02-29T09:00:00', 1000),
      tariffs: ['vn-dong-gia'],
    });
    expect(valid.status).toBe(200);
    expect(valid.body['source']).toMatchObject({
      start: '0000-02-29T01:00:00.000Z',
      end: '0000-02-29T02:00:00.000Z',
    });

    const invalid = await simulate({
      source: profile('0000-02-29T08:00:00', '0000-02-30T09:00:00', 1000),
      tariffs: ['vn-dong-gia'],
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body['error']).toBe('invalid_input');
  });

  it('TC-SIM-05 404 session_not_found / site_not_found, 409 session_not_settled / tariff_not_priceable; không ghi gì', async () => {
    const counts = async () =>
      q(
        `SELECT (SELECT count(*) FROM session_tariff_segments) AS segments,
           (SELECT count(*) FROM charging_statements) AS statements,
           (SELECT count(*) FROM credit_transactions) AS credit`,
      );
    const d = await newDriver();
    const unsettled = await stoppedSession(d);
    const before = await counts();

    let r = await simulate({ source: { session_id: 999_999 }, tariffs: ['vn-dong-gia'] });
    expect([r.status, r.body['error']]).toEqual([404, 'session_not_found']);
    r = await simulate({
      source: profile('2026-12-02T10:00:00', '2026-12-02T11:00:00', 1000),
      tariffs: [{ site: 999_999 }],
    });
    expect([r.status, r.body['error']]).toEqual([404, 'site_not_found']);
    r = await simulate({ source: { session_id: unsettled }, tariffs: ['vn-dong-gia'] });
    expect([r.status, r.body['error']]).toEqual([409, 'session_not_settled']);
    // Bảng giá của Op2 hở từ 12:00: profile 11:00–13:00 không tính được.
    r = await simulate({
      source: profile('2026-12-02T11:00:00', '2026-12-02T13:00:00', 1000),
      tariffs: ['vn-dong-gia', { site: ids['S2'] }],
    });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'tariff_not_priceable', tariff: `site:${ids['S2']}` });
    // Trong khung có giá thì tính được.
    r = await simulate({
      source: profile('2026-12-02T10:00:00', '2026-12-02T11:00:00', 1000),
      tariffs: [{ site: ids['S2'] }],
    });
    expect([r.status, r.body['results'][0].total_vnd]).toEqual([200, 2000]);
    expect(await counts()).toEqual(before);
  });

  it('phiên bị kẹp credit: bảng giá trạm cho đúng gross, diff = credit_capped_vnd > 0', async () => {
    const d = await newDriver();
    const session = await stoppedSession(d, { origin: 'app_qr', reserved: 20_000 });
    expect(await settlement.settle(session)).toBe('posted');
    const r = await simulate({
      source: { session_id: session },
      tariffs: [{ site: ids['S1'] }, 'vn-dong-gia'],
    });
    expect(r.status).toBe(200);
    expect(r.body['source']).toMatchObject({
      kind: 'session',
      session_id: session,
      site_id: String(ids['S1']),
      energy_wh: 15_001,
      pricing_clock: 'csms',
    });
    const [site, flat] = r.body['results'];
    // 15 001 Wh × 3 000 = 45 003; chỉ trừ được 20 000 (khoản giữ).
    expect(site).toMatchObject({
      energy_total_vnd: 45_003,
      total_vnd: 45_003,
      actual_billed_vnd: 20_000,
      credit_capped_vnd: 25_003,
      diff_vnd: 25_003,
    });
    expect(site.segments).toEqual([
      expect.objectContaining({ label: 'normal', energy_wh: 15_001, amount_vnd: 45_003 }),
    ]);
    expect(flat).toMatchObject({ actual_billed_vnd: 20_000, credit_capped_vnd: 25_003 });
  });
});
