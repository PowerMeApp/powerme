/**
 * T151 — route Admin tra phiên và sửa số tiền phiên, trên Postgres + HTTP thật:
 *   GET  /api/admin/v1/sessions?q=, GET …/sessions/{id}, POST …/sessions/{id}/credit-corrections
 *   (admin-sessions.ts → SessionCorrectionService), và trường `adjustment_reason` của lịch sử
 *   Charging Credit trên driver API.
 *
 * Chứng minh: chỉ admin (staff / driver 403, không token 401); tìm theo mã phiên và email (không
 * phân biệt hoa thường, ký tự LIKE theo nghĩa đen); chi tiết có số đã trừ / đã sửa / còn sửa được,
 * lý do khoá nút và danh sách các lần sửa; POST: 201 rồi 200 khi gửi lại cùng key, header / body sai
 * → 400 không ghi gì, mã 409 / 404 theo hợp đồng; app thấy `adjustment_reason = session_correction`.
 * Logic tiền / điểm: `session-correction.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — schema bị drop); thiếu thì skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { SignJWT } from 'jose';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import type { BackgroundWorkConfig } from '../src/billing/background-work.config.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import type { EInvoiceProviderAdapter } from '../src/billing/e-invoice-provider.js';
import { EInvoiceService } from '../src/billing/e-invoice.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { RefundService } from '../src/billing/refund.service.js';
import { SessionCorrectionService } from '../src/billing/session-correction.service.js';
import { TopUpService } from '../src/billing/top-up.service.js';
import { VnpayAdapter } from '../src/billing/vnpay.adapter.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { creditTransactions } from '../src/driver/driver-credit.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't151', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 't151d', audience: 'app' };
const WORK: BackgroundWorkConfig = {
  enabled: false,
  intervalMs: 30_000,
  batchSize: 20,
  leaseMs: 120_000,
};
const LIST = '/api/admin/v1/sessions';
const detailPath = (id: number | string) => `/api/admin/v1/sessions/${id}`;
const correctPath = (id: number | string) => `/api/admin/v1/sessions/${id}/credit-corrections`;
const NOTE = 'Tru bao sai kWh, tra lai theo bien ban';

describeDb('T151 route Admin sửa số tiền phiên', () => {
  let db: Db;
  let server: ConsoleServer;
  let ledger: CreditLedgerService;
  let loyalty: LoyaltyService;
  let base = '';
  let seq = 0;
  let site = 0;
  const ids: Record<string, number> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const num = async (sql: string, params: unknown[] = []) =>
    Number(Object.values((await q(sql, params))[0]!)[0]);

  async function call(
    method: string,
    path: string,
    opts: { token?: string; key?: string | string[]; body?: unknown } = {},
  ) {
    const headers = new Headers();
    if (opts.token) headers.set('Authorization', `Bearer ${opts.token}`);
    if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
    for (const k of opts.key === undefined ? [] : [opts.key].flat())
      headers.append('Idempotency-Key', k);
    const r = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }
  const admin = (
    method: string,
    path: string,
    opts: { key?: string | string[]; body?: unknown } = {},
  ) => call(method, path, { ...opts, token: tokens['admin'] });

  /** Tài xế + ví 200.000 + một phiên đã quyết toán `amount` (earn amount/1000). */
  async function billedSession(email: string, amount: number, payment = 'csms_billed') {
    seq += 1;
    const driver = await num(
      `INSERT INTO users (email, full_name, role) VALUES ($1, 'Tài Xế', 'driver') RETURNING id`,
      [email],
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
      [`RTREF${seq}`, creditAccountId, String(71_000_000 + seq), `rt-key-${seq}`],
    );
    await ledger.post(db.$client, creditAccountId, 'top_up', 200_000, { topUpId: topUp });
    const cp = await num(
      `INSERT INTO charge_points (serial_number, display_code, site_id) VALUES ($1, $2, $3) RETURNING id`,
      [`RT-CP-${seq}`, `PM-RT-${String(seq).padStart(4, '0')}`, site],
    );
    const conn = await num(
      'INSERT INTO connectors (charge_point_id, connector_no) VALUES ($1, 1) RETURNING id',
      [cp],
    );
    const session = await num(
      `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin, payment_mode,
         status, cp_started_at, received_started_at, meter_start_wh, driver_id,
         received_stopped_at, cp_stopped_at, meter_stop_wh, energy_wh)
       VALUES ($1, $2, 1, $3, 'rfid', $4, 'reconciled', now() - interval '2 hours',
         now() - interval '2 hours', 0, $5, now() - interval '1 hour', now() - interval '1 hour',
         15000, 15000) RETURNING id`,
      [conn, cp, `RT${seq}`, payment, payment === 'csms_billed' ? driver : null],
    );
    if (payment === 'csms_billed') {
      const c = await db.$client.connect();
      try {
        await c.query('BEGIN');
        await ledger.post(c, creditAccountId, 'session_debit', -amount, { sessionId: session });
        await loyalty.earnForSession(c, driver, session, Math.floor(amount / 1000));
        await c.query('COMMIT');
      } finally {
        c.release();
      }
    }
    return { driver, session, account: creditAccountId };
  }

  beforeAll(async () => {
    const quiet = () => undefined;
    Logger.overrideLogger({ log: quiet, warn: quiet, error: quiet });
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    ledger = new CreditLedgerService(db);
    loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
    const hash = await hashChargePointPassword(PASSWORD);
    const op = await num(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400151001','T151 Op') RETURNING id",
    );
    site = await num(
      "INSERT INTO sites(site_code,operator_id,site_name) VALUES('HCM-T151',$1,'Trạm T151') RETURNING id",
      [op],
    );
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
    ] as const)
      ids[key] = await num(
        `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id`,
        [`${key}@t151.test`, key, role, hash],
      );
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    await q("INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'manager')", [
      ids['staff'],
      op,
    ]);

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      ocppPort: 0,
      consolePort: 0,
      ocppPublicUrl: 'ws://127.0.0.1:19651/ocpp',
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    delete (config as { consoleActorAdminId?: number }).consoleActorAdminId;
    delete (config as { consoleActorStaffId?: number }).consoleActorStaffId;
    const runner = { register: jest.fn(), kick: jest.fn() } as unknown as BackgroundWorkRunner;
    const eInvoices = new EInvoiceService(db, {} as EInvoiceProviderAdapter, runner, WORK);
    const refunds = new RefundService(db, eInvoices);
    const topUps = new TopUpService(
      db,
      ledger,
      loyalty,
      new VnpayAdapter({ configured: false } as never),
      runner,
      WORK,
      undefined,
      refunds,
    );
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      undefined,
      undefined,
      topUps,
      undefined,
      loyalty,
      eInvoices,
      refunds,
      undefined,
      new SessionCorrectionService(db, ledger, loyalty),
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staff']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@t151.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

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

  it('TC-F06-13 T151-05 không phải admin: operator_staff / driver → 403, không token → 401, không ghi gì', async () => {
    const { driver, session } = await billedSession('rt-05@t151.test', 80_000);
    const driverJwt = await driverToken(driver);
    for (const [method, path] of [
      ['GET', LIST],
      ['GET', detailPath(session)],
      ['POST', correctPath(session)],
    ] as const) {
      const body = method === 'POST' ? { amount_vnd: 1_000, note: NOTE } : undefined;
      const key = method === 'POST' ? 't151-rt-05-key' : undefined;
      expect((await call(method, path, { token: tokens['staff'], key, body })).status).toBe(403);
      expect((await call(method, path, { token: driverJwt, key, body })).status).toBe(403);
      expect((await call(method, path, { key, body })).status).toBe(401);
    }
    expect(
      await num(
        "SELECT count(*)::int FROM credit_transactions WHERE adjustment_reason='session_correction'",
      ),
    ).toBe(0);
  });

  it('T241 Admin không có quyền dừng phiên: lệnh stop của Operator → 403, không có route stop phía admin', async () => {
    const { session } = await billedSession('rt-241@t151.test', 30_000);
    const cp = await num('SELECT charge_point_id FROM sessions WHERE id=$1', [session]);
    const body = { session_id: String(session) };
    expect(
      (await admin('POST', `/api/operator/v1/charge-points/${cp}/commands/stop`, { body })).status,
    ).toBe(403);
    for (const path of [
      `/api/admin/v1/charge-points/${cp}/commands/stop`,
      `/api/admin/v1/sessions/${session}/stop`,
    ])
      expect((await admin('POST', path, { body })).status).toBe(404);
  });

  it('T222 admin filters, strict dates, scoped history and real bounded telemetry', async () => {
    const a = await billedSession('t222@t151.test', 50000);
    const row = (
      await q(
        'SELECT s.*,cp.site_id FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id WHERE s.id=$1',
        [a.session],
      )
    )[0]!;
    const filters = {
      status: 'reconciled',
      site_id: String(row['site_id']),
      charge_point_id: String(row['charge_point_id']),
      connector_id: String(row['connector_id']),
      driver_id: String(a.driver),
      payment_mode: 'csms_billed',
      from: (row['received_started_at'] as Date).toISOString(),
      to: new Date((row['received_started_at'] as Date).getTime() + 1).toISOString(),
      q: 'T222@t151.test', // T236: email đầy đủ (một phần email không còn khớp)
    };
    for (const [key, value] of Object.entries(filters)) {
      const result = await admin('GET', LIST + '?' + new URLSearchParams({ [key]: value }));
      expect(result.status).toBe(200);
      expect(result.body.items.some((x: any) => x.id === String(a.session))).toBe(true);
    }
    const combined = await admin('GET', LIST + '?' + new URLSearchParams(filters));
    expect(combined.body.total).toBe(1);
    expect(
      (await admin('GET', LIST + '?' + new URLSearchParams({ ...filters, page: '9' }))).body,
    ).toMatchObject({ total: 1, items: [] });
    for (const query of [
      'status=invalid',
      'payment_mode=free',
      'site_id=0',
      'connector_id=9223372036854775808',
      'from=2026-99-01T00:00:00Z',
      'from=2026-02-29T00:00:00Z',
      'from=0000-01-01T00:00:00Z',
      'from=2026-12-01',
      'from=2026-12-01T00:00:00',
      'from=2026-12-02T00:00:00Z&to=2026-12-02T00:00:00Z',
      'driver_id=1&driver_id=2',
    ])
      expect((await admin('GET', LIST + '?' + query)).status).toBe(400);
    await q(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit) SELECT $1,now(),now(),'SoC',n,'Percent' FROM generate_series(1,105) n`,
      [a.session],
    );
    await q(`INSERT INTO session_pauses(session_id,paused_at,pause_cause) VALUES($1,now(),'ev')`, [
      a.session,
    ]);
    await q(
      `INSERT INTO reconciliation_records(session_id,record_no,record_type) VALUES($1,1,'meter_gap')`,
      [a.session],
    );
    await q(
      `INSERT INTO session_status_history(session_id,from_status,to_status,event,note) VALUES($1,'closed','reconciled','RECONCILE_OK','private')`,
      [a.session],
    );
    const detail = await admin('GET', detailPath(a.session));
    expect(detail.status).toBe(200);
    expect(detail.body.meter_values).toHaveLength(100);
    expect(detail.body.meter_values_total).toBe(105);
    expect(detail.body.pauses[0]).toMatchObject({ pause_cause: 'ev' });
    expect(detail.body.reconciliation_records[0]).toMatchObject({ record_type: 'meter_gap' });
    for (const collection of [
      'status-history',
      'meter-values',
      'pauses',
      'reconciliation-records',
    ]) {
      const path = detailPath(a.session) + '/' + collection;
      expect((await admin('GET', path)).status).toBe(200);
      expect((await call('GET', path)).status).toBe(401);
      expect((await call('GET', path, { token: tokens['staff'] })).status).toBe(403);
      expect((await admin('GET', detailPath(999999) + '/' + collection)).status).toBe(404);
      for (const query of ['unknown=1', 'page=0', 'page=1&page=2'])
        expect((await admin('GET', path + '?' + query)).status).toBe(400);
    }
    const next = await admin(
      'GET',
      detailPath(a.session) + '/meter-values?page=2&page_size=100&measurand=SoC',
    );
    expect(next.body).toMatchObject({ total: 105 });
    expect(next.body.items).toHaveLength(5);
  });

  it('GET /sessions/{id}/energy-series: trọn phiên dù mẫu khác lấp đầy 100 dòng nhúng', async () => {
    const a = await billedSession('bieu-do@t151.test', 10_000);
    await q(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit)
       SELECT $1,now()+n*interval '10 seconds',now(),m,n,NULL
       FROM generate_series(1,700) n, unnest(ARRAY['SoC','Voltage','Energy.Active.Import.Register']) m`,
      [a.session],
    );
    const r = await admin('GET', detailPath(a.session) + '/energy-series');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ energy_total: 700, power_total: 0, power: [] });
    expect(r.body.energy).toHaveLength(500);
    expect((await admin('GET', detailPath(999999) + '/energy-series')).status).toBe(404);
  });

  it('GET /sessions?settled=true: chỉ phiên đã trừ tiền, lọc trước khi phân trang', async () => {
    const a = await billedSession('da-quyet-toan@t151.test', 12_000);
    const all = await admin('GET', `${LIST}?page_size=50`);
    const settled = await admin('GET', `${LIST}?settled=true&page_size=50`);
    expect(settled.status).toBe(200);
    expect(settled.body.items.some((x: any) => x.id === String(a.session))).toBe(true);
    expect(settled.body.items.every((x: any) => x.debit_vnd !== null)).toBe(true);
    expect(settled.body.total).toBeLessThanOrEqual(all.body.total);
    // Một phiên chưa trừ tiền mới hơn không chiếm chỗ của trang.
    await q(
      `INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,status,meter_start_wh,cp_started_at,received_started_at)
       SELECT 990001,charge_point_id,connector_id,connector_no,'MOI','rfid','unattributed','closed',0,now(),now()+interval '1 day'
       FROM sessions WHERE id=$1`,
      [a.session],
    );
    const first = await admin('GET', `${LIST}?settled=true&page_size=1`);
    expect(first.body.total).toBe(settled.body.total);
    expect(first.body.items[0].debit_vnd).not.toBeNull();
    await q(`DELETE FROM sessions WHERE transaction_no=990001`);
    for (const query of ['settled=false', 'settled=', 'settled=true&settled=true'])
      expect((await admin('GET', LIST + '?' + query)).status).toBe(400);
  });

  it('GET /sessions: tìm theo mã phiên, email đầy đủ (hoa thường), idTag chính xác; một phần email không ra (T236); query sai → 400', async () => {
    const a = await billedSession('Tim.Kiem_01@t151.test', 50_000);
    const b = await billedSession('timxkiem-02@t151.test', 60_000);
    const byId = await admin('GET', `${LIST}?q=${a.session}`);
    expect(byId.status).toBe(200);
    // q toàn số: mã phiên bằng q. T236: email và idTag trả bản che.
    const hit = byId.body.items.find((i: { id: string }) => i.id === String(a.session));
    expect(hit).toMatchObject({
      id: String(a.session),
      payment_mode: 'csms_billed',
      status: 'reconciled',
      energy_wh: 15_000,
      debit_vnd: 50_000,
      corrected_vnd: 0,
      driver: { id: String(a.driver), email: 'T***@t151.test' },
      id_tag: '***',
      site_name: 'Trạm T151',
      serial_number: expect.stringMatching(/^RT-CP-/),
    });

    const byEmail = await admin(
      'GET',
      `${LIST}?q=${encodeURIComponent(' TIM.KIEM_01@T151.TEST ')}`,
    );
    expect(byEmail.body.items.map((i: { id: string }) => i.id)).toEqual([String(a.session)]);
    // Một phần email (kể cả `_` / `%`) không ra gì.
    for (const part of ['TIM.KIEM_', 'kiem', 'tim%'])
      expect((await admin('GET', `${LIST}?q=${encodeURIComponent(part)}`)).body.total).toBe(0);
    const tagB = String(
      (await q('SELECT id_tag FROM sessions WHERE id = $1', [b.session]))[0]!.id_tag,
    );
    const byTag = await admin('GET', `${LIST}?q=${encodeURIComponent(tagB)}`);
    expect(byTag.body.items.map((i: { id: string }) => i.id)).toEqual([String(b.session)]);
    expect(byTag.body).toMatchObject({ total: 1, page: 1, page_size: 50 });
    expect((await admin('GET', LIST)).body.items.length).toBeGreaterThanOrEqual(2);

    for (const bad of ['?operator_id=1', '?q=', '?page_size=51', '?page=0', '?q=a&q=b'])
      expect((await admin('GET', `${LIST}${bad}`)).body.error).toBe('invalid_input');
  });

  it('TC-F06-09 POST: 201 rồi gửi lại cùng key → 200 cùng body; chi tiết có các lần sửa; app thấy adjustment_reason', async () => {
    const { driver, session } = await billedSession('rt-post@t151.test', 80_000);
    const before = await admin('GET', detailPath(session));
    expect(before.body).toMatchObject({
      debit_vnd: 80_000,
      corrected_vnd: 0,
      correctable_vnd: 80_000,
      correction_blocked_reason: null,
      points_earned: 80,
      corrections: [],
    });

    const body = { amount_vnd: 30_000, note: `  ${NOTE}  ` };
    const first = await admin('POST', correctPath(session), { key: 't151-rt-post-1', body });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      session_id: String(session),
      amount_vnd: 30_000,
      balance_after_vnd: 150_000,
      points_reversed: 30,
      points_not_reversed: 0,
      corrected_vnd: 30_000,
      correctable_vnd: 50_000,
      created_by: { id: String(ids['admin']), email: 'admin@t151.test' },
      note: NOTE,
    });
    const again = await admin('POST', correctPath(session), { key: 't151-rt-post-1', body });
    expect(again).toEqual({ status: 200, body: first.body });

    const detail = await admin('GET', detailPath(session));
    expect(detail.body).toMatchObject({
      corrected_vnd: 30_000,
      correctable_vnd: 50_000,
      corrections: [
        {
          id: first.body.id,
          amount_vnd: 30_000,
          balance_after_vnd: 150_000,
          created_by: { id: String(ids['admin']), email: 'admin@t151.test' },
          note: NOTE,
          points_reversed: 30,
          points_not_reversed: 0,
        },
      ],
    });

    // Driver API (route cần DriverChargingService, không dựng ở đây): gọi đúng hàm của route.
    const history = { body: await creditTransactions(db, String(driver), new URLSearchParams()) };
    expect(
      history.body.items.map(
        (i: { transaction_type: string; adjustment_reason: string | null }) => [
          i.transaction_type,
          i.adjustment_reason,
        ],
      ),
    ).toEqual([
      ['adjustment', 'session_correction'],
      ['session_debit', null],
      ['top_up', null],
    ]);
    expect(history.body.items[0]).toMatchObject({
      session_id: String(session),
      amount_vnd: 30_000,
    });

    const full = await admin('POST', correctPath(session), {
      key: 't151-rt-post-2',
      body: { amount_vnd: 50_000, note: NOTE },
    });
    expect(full.status).toBe(201);
    expect((await admin('GET', detailPath(session))).body).toMatchObject({
      correctable_vnd: 0,
      correction_blocked_reason: 'fully_corrected',
    });
  });

  it('TC-F06-12 POST: header / body sai → 400 không ghi gì; mã lỗi 404 / 409 theo hợp đồng; 405', async () => {
    const { session } = await billedSession('rt-err@t151.test', 40_000);
    const unbilled = await billedSession('rt-unattr@t151.test', 0, 'unattributed');
    const ok = { amount_vnd: 1_000, note: NOTE };
    for (const key of [
      undefined,
      'short',
      'co dau cach 123',
      'x'.repeat(65),
      ['t151-dup-1', 't151-dup-2'],
    ])
      expect((await admin('POST', correctPath(session), { key, body: ok })).body.error).toBe(
        'invalid_idempotency_key',
      );
    for (const body of [
      { amount_vnd: 0, note: NOTE },
      { amount_vnd: 1.5, note: NOTE },
      { amount_vnd: '1000', note: NOTE },
      { amount_vnd: 1_000, note: '   ngắn   ' },
      { amount_vnd: 1_000, note: 'x'.repeat(501) },
      { amount_vnd: 1_000 },
      { ...ok, session_id: 1 },
    ])
      expect(
        (await admin('POST', correctPath(session), { key: 't151-rt-bad', body })).body.error,
      ).toBe('invalid_input');
    expect(
      await num(
        "SELECT count(*)::int FROM credit_transactions WHERE session_id=$1 AND adjustment_reason='session_correction'",
        [session],
      ),
    ).toBe(0);

    expect(await admin('POST', correctPath(999_999_999), { key: 't151-rt-404', body: ok })).toEqual(
      {
        status: 404,
        body: expect.objectContaining({ error: 'not_found' }),
      },
    );
    expect((await admin('GET', detailPath(999_999_999))).status).toBe(404);
    expect(
      (await admin('POST', correctPath(unbilled.session), { key: 't151-rt-409a', body: ok })).body
        .error,
    ).toBe('session_not_billed');
    expect((await admin('GET', detailPath(unbilled.session))).body).toMatchObject({
      debit_vnd: null,
      correctable_vnd: 0,
      correction_blocked_reason: 'session_not_billed',
    });
    expect(
      (
        await admin('POST', correctPath(session), {
          key: 't151-rt-409b',
          body: { amount_vnd: 40_001, note: NOTE },
        })
      ).body.error,
    ).toBe('correction_exceeds_debit');
    expect(
      (await admin('POST', correctPath(session), { key: 't151-rt-409c', body: ok })).status,
    ).toBe(201);
    expect(
      (
        await admin('POST', correctPath(session), {
          key: 't151-rt-409c',
          body: { amount_vnd: 2_000, note: NOTE },
        })
      ).body.error,
    ).toBe('idempotency_conflict');
    expect((await admin('DELETE', detailPath(session))).status).toBe(405);
    expect((await admin('GET', correctPath(session))).status).toBe(405);
  });
});
