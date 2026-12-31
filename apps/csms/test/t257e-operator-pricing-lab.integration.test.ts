/**
 * T257-E — Pricing Lab của Operator qua HTTP thật trên Postgres thật: phạm vi trạm lấy từ DB (bỏ trống
 * `site_ids` = mọi trạm ĐƯỢC GÁN), khoá chung với Admin, route mẫu xe và giá đối thủ.
 *
 * Hệ thống có ba trạm có phiên: S1, S2 gán cho `staff`, S3 thì không. Operator gọi publish → 403
 * (TC-F19-06) đã có ở t257c-tariff-drafts.integration.test.ts.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { PRICING_LAB_NOTES, tryAcquirePricingLab } from '../src/operator-api/admin-pricing-lab.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { insertSettled, seedLabBase, type LabBase } from './helpers/pricing-lab-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = randomBytes(12).toString('hex');
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't257e', audience: 'dashboard' };
const OP = '/api/operator/v1/pricing-lab';
const ADMIN_SIM = '/api/admin/v1/pricing-lab/simulations';
const MON_SAT = [1, 2, 3, 4, 5, 6];
/** Khung giờ EVN: cao điểm tối T2–T7, Chủ nhật giờ đó là bình thường. */
const EVN = [
  { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 4000 },
  { band: 'normal', time_start: '06:00', time_end: '17:30', price_per_kwh_vnd: 5500 },
  {
    band: 'peak',
    time_start: '17:30',
    time_end: '22:30',
    price_per_kwh_vnd: 7000,
    days: MON_SAT,
  },
  { band: 'normal', time_start: '17:30', time_end: '22:30', price_per_kwh_vnd: 5500, days: [7] },
  { band: 'normal', time_start: '22:30', time_end: '24:00', price_per_kwh_vnd: 5500 },
];

type Body = Record<string, any>;

it('ghi chú hiện nguyên văn cho người dùng: không chứa tên trường (dấu _)', () => {
  expect(PRICING_LAB_NOTES).toHaveLength(6);
  for (const note of PRICING_LAB_NOTES) expect(note).not.toContain('_');
});

describeDb('T257-E Pricing Lab của Operator (HTTP + Postgres thật)', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  let lab: LabBase;
  let s3 = 0;
  const users: Record<string, number> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, any>[];

  async function call(
    method: string,
    path: string,
    token?: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Body };
  }
  const request = (over: Body = {}) => ({
    from: '2026-12-21',
    to: '2026-12-21',
    periods: EVN,
    assumptions: { voltage: 'low', efficiency_percent: 100, vat_percent: 8 },
    ...over,
  });
  const simulate = (over: Body = {}, token = tokens['staff'], headers = {}) =>
    call('POST', `${OP}/simulations`, token, request(over), headers);
  const sitesOf = (b: Body) => b.by_site.map((s: Body) => Number(s.site_id));

  beforeAll(async () => {
    const quiet = () => undefined;
    Logger.overrideLogger({ log: quiet, warn: quiet, error: quiet });
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    lab = await seedLabBase(db, 't257e');
    s3 = Number(
      (
        await q(
          "INSERT INTO sites(site_code,operator_id,site_name) VALUES('t257e-S3',$1,'Trạm S3') RETURNING id",
          [lab.operator],
        )
      )[0]!.id,
    );
    const cp = (
      await q(
        "INSERT INTO charge_points(serial_number,display_code,site_id) VALUES('t257e-CP3','PM-t257e-3',$1) RETURNING id",
        [s3],
      )
    )[0]!.id;
    const connector = (
      await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id', [
        cp,
      ])
    )[0]!.id;
    // Thứ Hai 21/12, 18:00–18:30 (cao điểm EVN): S1 1 000 Wh, S2 2 000 Wh, S3 40 000 Wh.
    const settle = (base: LabBase, site: 'S1' | 'S2', wh: number) =>
      insertSettled(db, base, {
        site,
        clock: 'cp',
        start: '2026-12-21T18:00:00+07:00',
        end: '2026-12-21T18:30:00+07:00',
        parts: [['2026-12-21T18:30:00+07:00', wh, 5000]],
      });
    await settle(lab, 'S1', 1000);
    await settle(lab, 'S2', 2000);
    const third = { cp: Number(cp), connector: Number(connector) };
    await settle({ ...lab, cps: { ...lab.cps, S1: third } }, 'S1', 40_000);

    const hash = await hashChargePointPassword(PASSWORD);
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
      ['nosite', 'operator_staff'],
    ] as const) {
      const id = Number(
        (
          await q(
            'INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id',
            [`${key}@t257e.test`, key, role, hash],
          )
        )[0]!.id,
      );
      users[key] = id;
      if (role === 'admin') await q('INSERT INTO admins(user_id) VALUES($1)', [id]);
      else
        await q(
          "INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'manager')",
          [id, lab.operator],
        );
    }

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
    };
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of Object.keys(users)) {
      const r = await call('POST', '/api/auth/v1/login', undefined, {
        email: `${key}@t257e.test`,
        password: PASSWORD,
      });
      expect(r.status).toBe(200);
      tokens[key] = r.body.access_token;
    }
  });

  beforeEach(async () => {
    await q('UPDATE sites SET operator_user_id=$1,updated_at=now() WHERE id=ANY($2::bigint[])', [
      users['staff'],
      [lab.sites.S1, lab.sites.S2],
    ]);
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('không gửi site_ids, gửi null, gửi [] → chỉ các trạm được gán, không có trạm thứ ba', async () => {
    const admin = await call('POST', ADMIN_SIM, tokens['admin'], request());
    expect(sitesOf(admin.body)).toEqual([lab.sites.S1, lab.sites.S2, s3]);
    expect(admin.body.totals.energy_wh).toBe(43_000);
    for (const over of [{}, { site_ids: null }, { site_ids: [] }]) {
      const r = await simulate(over);
      expect(r.status).toBe(200);
      expect(sitesOf(r.body)).toEqual([lab.sites.S1, lab.sites.S2]);
      expect(r.body.sessions_priced).toBe(2);
      expect(r.body.totals).toMatchObject({
        energy_wh: 3000,
        sessions: 2,
        actual: { revenue_vnd: 15_000 },
        draft: { revenue_vnd: 21_000 },
      });
      expect(r.body.skipped.total).toBe(0);
      expect(JSON.stringify(r.body)).not.toContain('S3');
    }
  });

  it('X-Site-Id chỉ chọn trạm đang làm việc, không thu hẹp phạm vi mô phỏng', async () => {
    const r = await simulate({}, tokens['staff'], { 'X-Site-Id': String(lab.sites.S2) });
    expect(sitesOf(r.body)).toEqual([lab.sites.S1, lab.sites.S2]);
  });

  it('trạm thứ ba, lẫn trạm mình với trạm thứ ba, id không tồn tại → cùng một câu 404', async () => {
    const replies = [];
    for (const site_ids of [[s3], [lab.sites.S1, s3], [999_999], [lab.sites.S1, 999_999]])
      replies.push(await simulate({ site_ids }));
    for (const r of replies)
      expect(r).toEqual({
        status: 404,
        body: { error: 'site_not_found', detail: 'Không có trạm này' },
      });
    // 404 trước khi giữ khoá: đang có mô phỏng khác thì vẫn là 404, tức là không chạy gì.
    const release = tryAcquirePricingLab()!;
    try {
      expect((await simulate({ site_ids: [s3] })).status).toBe(404);
    } finally {
      release();
    }
  });

  it('chưa được gán trạm → 403 site_not_assigned ở cả ba route', async () => {
    for (const [method, path, body] of [
      ['POST', `${OP}/simulations`, request()],
      ['GET', `${OP}/competitor-prices`, undefined],
      ['GET', `${OP}/vehicle-models`, undefined],
    ] as const) {
      const r = await call(method, path, tokens['nosite'], body);
      expect([path, r.status, r.body.error]).toEqual([path, 403, 'site_not_assigned']);
    }
  });

  it('trạm vừa bị gỡ khỏi Operator: lần gọi sau không còn tính, gọi thẳng → 404', async () => {
    expect((await simulate()).body.sessions_priced).toBe(2);
    await q('UPDATE sites SET operator_user_id=NULL,updated_at=now() WHERE id=$1', [lab.sites.S2]);
    const r = await simulate();
    expect(sitesOf(r.body)).toEqual([lab.sites.S1]);
    expect(r.body.totals.energy_wh).toBe(1000);
    expect((await simulate({ site_ids: [lab.sites.S2] })).status).toBe(404);
  });

  it('cùng trạm, cùng đầu vào: kết quả của Operator bằng kết quả của Admin', async () => {
    for (const site_ids of [[lab.sites.S1], [lab.sites.S2, lab.sites.S1]]) {
      const own = await simulate({ site_ids });
      const admin = await call('POST', ADMIN_SIM, tokens['admin'], request({ site_ids }));
      expect(own.status).toBe(200);
      expect(own.body.sessions_priced).toBe(site_ids.length);
      expect(own.body).toEqual(admin.body);
    }
  });

  it('sai vai → 403; thiếu token → 401; body sai → 400; sai method → 405; có query → 400', async () => {
    for (const [method, path] of [
      ['POST', `${OP}/simulations`],
      ['GET', `${OP}/competitor-prices`],
      ['GET', `${OP}/vehicle-models`],
    ] as const) {
      const body = method === 'POST' ? request() : undefined;
      expect((await call(method, path, tokens['admin'], body)).status).toBe(403);
      expect((await call(method, path, undefined, body)).status).toBe(401);
      expect((await call(method, `${path}?country=VN`, tokens['staff'], body)).status).toBe(400);
      expect((await call('DELETE', path, tokens['staff'])).status).toBe(405);
    }
    expect((await call('POST', ADMIN_SIM, tokens['staff'], request())).status).toBe(403);
    expect((await call('GET', '/api/admin/v1/competitor-prices', tokens['staff'])).status).toBe(
      403,
    );
    expect((await simulate({ scope: 'all' })).body.error).toBe('invalid_input');
    expect((await simulate({ periods: EVN.slice(0, 3) })).body.error).toBe('tariff_gap_or_overlap');
  });

  it('đang có mô phỏng của Admin → Operator nhận 409 simulation_busy, xong thì chạy được', async () => {
    const release = tryAcquirePricingLab()!;
    try {
      const busy = await simulate();
      expect([busy.status, busy.body.error]).toEqual([409, 'simulation_busy']);
    } finally {
      release();
    }
    expect((await simulate()).status).toBe(200);
  });

  it('không route nào ghi vào DB: nội dung mọi bảng giữ nguyên', async () => {
    const tables = (
      await q("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")
    ).map((r) => r['tablename'] as string);
    const contents = async () => {
      const out: Record<string, unknown> = {};
      for (const t of tables)
        out[t] = (
          await q(
            `SELECT count(*)::int AS n, md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM "${t}" x`,
          )
        )[0];
      return out;
    };
    const before = await contents();
    expect(before['sessions']).toMatchObject({ n: 3 });
    expect((await simulate()).status).toBe(200);
    expect((await call('GET', `${OP}/competitor-prices`, tokens['staff'])).status).toBe(200);
    expect((await call('GET', `${OP}/vehicle-models`, tokens['staff'])).status).toBe(200);
    expect(await contents()).toEqual(before);
  });

  it('giá đối thủ: cùng danh sách với Admin', async () => {
    const own = await call('GET', `${OP}/competitor-prices`, tokens['staff']);
    const admin = await call('GET', '/api/admin/v1/competitor-prices', tokens['admin']);
    expect(own.body.items.length).toBeGreaterThan(0);
    expect(own.body).toEqual(admin.body);
  });

  it('mẫu xe: đúng các trường đã nêu, không có mẫu đã tắt', async () => {
    await q(`INSERT INTO vehicle_models(brand,model_name,connector_type,battery_capacity_kwh,rated_range_km,is_active)
      VALUES('T257E','Đang bật','ccs2',60.5,400,true),('T257E','Đã tắt','ccs2',60,400,false),
            ('T257E','Thiếu số','ccs2',NULL,NULL,true)`);
    const r = await call('GET', `${OP}/vehicle-models`, tokens['staff']);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(['items']);
    for (const m of r.body.items)
      expect(Object.keys(m).sort()).toEqual([
        'battery_capacity_kwh',
        'brand',
        'model_name',
        'rated_range_km',
        'spec_confidence',
        'vehicle_model_id',
      ]);
    const mine = r.body.items.filter((m: Body) => m.brand === 'T257E');
    expect(mine).toEqual([
      expect.objectContaining({
        model_name: 'Thiếu số',
        battery_capacity_kwh: null,
        rated_range_km: null,
      }),
      expect.objectContaining({
        model_name: 'Đang bật',
        battery_capacity_kwh: 60.5,
        rated_range_km: 400,
        spec_confidence: { level: expect.any(String), reasons: expect.any(Array) },
      }),
    ]);
  });
});
