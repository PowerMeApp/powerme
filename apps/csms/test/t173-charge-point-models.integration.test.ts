/**
 * T173 — Admin quản lý danh mục model trụ (migration 0039) và nhập từ file, cùng nhập file mẫu xe:
 *   - thêm model hai súng khác loại (CCS2 + GB/T) → đăng ký trụ → kích hoạt sinh đúng hai súng;
 *   - model đã có trụ dùng chỉ đổi được ẩn/hiện và thông số thêm; model ẩn không nhận trụ mới;
 *   - nhập file: dry_run chỉ báo, có dòng lỗi thì không ghi gì, lưu được thì ghi một lần;
 *   - mẫu xe: nhập file theo (hãng, tên mẫu), giữ xe tài xế đã thêm.
 *
 * Needs DATABASE_URL (own test DB — the schema is dropped); otherwise skipped.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { ChargePointOnboardingService } from '../src/stations/charge-point-onboarding.service.js';
import { assignStaffSites } from './helpers/staff-sites.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-173';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't173', audience: 'dashboard' };
const MODELS = '/api/admin/v1/charge-point-models';
const IMPORT = `${MODELS}/import`;
const VEHICLES = '/api/admin/v1/vehicle-models';
const REGISTER = '/api/admin/v1/charge-points';

const YJ_EUG = {
  code: 'RHDC200K-YJ-EUG',
  vendor: 'Ruihua',
  series: 'YJ-EU',
  display_prefix: 'YJ',
  rated_power_kw: 200,
  min_voltage_v: 200,
  max_voltage_v: 1000,
  connectors: [
    { type: 'ccs2', max_current_a: 200 },
    { type: 'gbt', max_current_a: 250 },
  ],
  specs: { 'Cấp bảo vệ': 'IP55' },
};

describeDb('T173 charge point model catalog and catalog import', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }
  const admin = (method: string, path: string, body?: unknown) =>
    call(method, path, tokens['admin'], body);
  const modelId = async (code: string) =>
    (await q('SELECT id::text AS id FROM charge_point_models WHERE code=$1', [code]))[0]
      .id as string;

  beforeAll(async () => {
    Logger.overrideLogger(false);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    ids['op'] = (
      await q(
        `INSERT INTO operators(tax_code,legal_name) VALUES('0400000173','Operator T173') RETURNING id::text AS id`,
      )
    )[0].id;
    ids['site'] = (
      await q(
        `INSERT INTO sites(site_code,operator_id,site_name) VALUES('HCM-T173',$1,'Tram T173') RETURNING id::text AS id`,
        [ids['op']],
      )
    )[0].id;
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
      ['driver', 'driver'],
    ] as const)
      ids[key] = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id::text AS id`,
          [`${key}@t173.test`, key, role, hash],
        )
      )[0].id;
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    await q(
      `INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'technician')`,
      [ids['staff'], ids['op']],
    );
    await q(
      `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t173',now())`,
      [ids['driver']],
    );

    // T209 (BR-P58): every Operator account needs its one site.
    await assignStaffSites(db.$client);
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      ocppPort: 0,
      consolePort: 0,
      ocppPublicUrl: 'ws://127.0.0.1:19173/ocpp',
      dashboardAuth: DASH,
    };
    delete (config as { consoleActorAdminId?: number }).consoleActorAdminId;
    delete (config as { consoleActorStaffId?: number }).consoleActorStaffId;
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      undefined,
      new ChargePointOnboardingService(db, config),
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staff']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@t173.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('migration 0039 backfills one entry per gun from the flat columns', async () => {
    const rows = await q(
      `SELECT code,connectors,is_active,specs FROM charge_point_models WHERE code='RHDC160K-D1'`,
    );
    expect(rows[0]).toEqual({
      code: 'RHDC160K-D1',
      connectors: [
        { no: 1, type: 'ccs2', max_current_a: 250 },
        { no: 2, type: 'ccs2', max_current_a: 250 },
      ],
      is_active: true,
      specs: {},
    });
  });

  it('routes are admin only', async () => {
    expect((await call('GET', MODELS)).status).toBe(401);
    for (const [m, p] of [
      ['GET', MODELS],
      ['POST', MODELS],
      ['POST', IMPORT],
      ['GET', `${MODELS}/1`],
      ['PATCH', `${MODELS}/1`],
      ['POST', `${VEHICLES}/import`],
    ] as const)
      expect((await call(m, p, tokens['staff'], m === 'GET' ? undefined : {})).status).toBe(403);
    expect((await admin('GET', `${MODELS}?active=maybe`)).status).toBe(400);
    expect((await admin('POST', `${IMPORT}?dry_run=maybe`, { rows: [] })).status).toBe(400);
  });

  it('TC-F14-16 creates a two-gun model (CCS2 + GB/T); summary columns follow the guns', async () => {
    const r = await admin('POST', MODELS, YJ_EUG);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      code: YJ_EUG.code,
      connectors: [
        { no: 1, type: 'ccs2', max_current_a: 200 },
        { no: 2, type: 'gbt', max_current_a: 250 },
      ],
      connector_type: 'ccs2',
      connector_count: 2,
      max_current_a: 250,
      specs: { 'Cấp bảo vệ': 'IP55' },
      is_active: true,
      in_use: 0,
    });
    expect((await admin('POST', MODELS, YJ_EUG)).body.error).toBe('model_code_taken');
    const bad = await admin('POST', MODELS, {
      ...YJ_EUG,
      code: 'X',
      min_voltage_v: 1000,
      max_voltage_v: 200,
      connectors: [],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.detail).toMatch(/Mã model/);
    expect(bad.body.detail).toMatch(/Điện áp thấp nhất phải nhỏ hơn/);
    expect(bad.body.detail).toMatch(/1 đến 8 súng/);
  });

  it('TC-F14-16 activation creates the guns of the model: connector 2 is GB/T', async () => {
    const reg = await admin('POST', REGISTER, {
      serial_number: 'T173-EUG-01',
      model_code: YJ_EUG.code,
      site_id: Number(ids['site']),
    });
    expect(reg.status).toBe(201);
    const act = await call(
      'POST',
      `/api/operator/v1/charge-points/${reg.body.id}/activate`,
      tokens['staff'],
      {},
    );
    expect(act.status).toBe(201);
    expect(
      await q(
        `SELECT connector_no AS no,connector_type::text AS type,max_power_kw::float8 AS kw
           FROM connectors WHERE charge_point_id=$1 ORDER BY connector_no`,
        [reg.body.id],
      ),
    ).toEqual([
      { no: 1, type: 'ccs2', kw: 200 },
      { no: 2, type: 'gbt', kw: 200 },
    ]);
  });

  it('TC-F14-17 a model in use only changes is_active and specs; a hidden model takes no new charge point', async () => {
    const id = await modelId(YJ_EUG.code);
    const locked = await admin('PATCH', `${MODELS}/${id}`, { rated_power_kw: 180 });
    expect(locked.status).toBe(409);
    expect(locked.body.error).toBe('model_in_use');
    const ok = await admin('PATCH', `${MODELS}/${id}`, {
      is_active: false,
      specs: { 'Cấp bảo vệ': 'IP65' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ is_active: false, in_use: 1, specs: { 'Cấp bảo vệ': 'IP65' } });
    const listed = await admin('GET', `${MODELS}?active=true`);
    expect(listed.body.items.map((m: { code: string }) => m.code)).not.toContain(YJ_EUG.code);
    const reg = await admin('POST', REGISTER, {
      serial_number: 'T173-EUG-02',
      model_code: YJ_EUG.code,
      site_id: Number(ids['site']),
    });
    expect(reg.status).toBe(409);
    expect(reg.body.error).toBe('model_inactive');
    expect((await admin('PATCH', `${MODELS}/999999`, { is_active: true })).status).toBe(404);
  });

  it('TC-F14-18 import: dry run reports each row; a bad row blocks the whole save', async () => {
    const L7 = { ...YJ_EUG, code: 'RHAC7K-L7-EU', series: 'L7-EU', display_prefix: 'L7' };
    const rows = [
      { ...L7, rated_power_kw: 7, connectors: [{ type: 'type2', max_current_a: 32 }], specs: {} },
      // unused seed model: a new power is an update
      {
        code: 'RHDC60K-D1',
        vendor: 'Ruihua',
        series: 'D1',
        display_prefix: 'D1',
        rated_power_kw: 60,
        min_voltage_v: 150,
        max_voltage_v: 1000,
        connectors: [
          { type: 'ccs2', max_current_a: 200 },
          { type: 'ccs2', max_current_a: 200 },
        ],
      },
      // in use: changing the guns is refused
      { ...YJ_EUG, connectors: [{ type: 'ccs2', max_current_a: 200 }] },
      { ...L7, display_prefix: 'l7' },
    ];
    const dry = await admin('POST', `${IMPORT}?dry_run=1`, { rows });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ dry_run: true, created: 1, unchanged: 1 });
    expect(dry.body.rows.map((r: { action: string | null }) => r.action)).toEqual([
      'create',
      'unchanged',
      null,
      null,
    ]);
    expect(dry.body.rows[2].errors[0]).toMatch(/đã có trụ dùng/);
    expect(dry.body.rows[3].errors.join(' ')).toMatch(/Tiền tố mã in/);
    expect(dry.body.rows[3].errors.join(' ')).toMatch(/trùng với dòng 1/);

    const save = await admin('POST', IMPORT, { rows });
    expect(save.status).toBe(422);
    expect(save.body.error).toBe('import_invalid');
    expect(await q(`SELECT 1 FROM charge_point_models WHERE code='RHAC7K-L7-EU'`)).toHaveLength(0);

    const good = await admin('POST', IMPORT, {
      rows: [rows[0], { ...rows[1], specs: { 'Dây sạc': '5 m' } }],
    });
    expect(good.status).toBe(200);
    expect(good.body).toMatchObject({ dry_run: false, created: 1, updated: 1, unchanged: 0 });
    const l7 = await q(
      `SELECT connector_type::text AS t,connector_count AS n,max_current_a AS a FROM charge_point_models WHERE code='RHAC7K-L7-EU'`,
    );
    expect(l7[0]).toEqual({ t: 'type2', n: 1, a: 32 });
  });

  it('TC-F14-19 vehicle model import: matches on brand + model name, keeps drivers vehicles', async () => {
    const vm = (
      await q(
        `INSERT INTO vehicle_models(brand,model_name,connector_type,battery_capacity_kwh,spec_source)
         VALUES('VinFast','VF 8 T173','ccs2',82,'estimate') RETURNING id::text AS id`,
      )
    )[0].id;
    await q(
      `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number,is_default) VALUES($1,$2,'51K-T173',true)`,
      [ids['driver'], vm],
    );
    const rows = [
      {
        brand: 'VinFast',
        model_name: 'VF 8 T173',
        connector_type: 'ccs2',
        battery_capacity_kwh: 87.7,
        spec_source: 'estimate',
      },
      {
        brand: 'BYD',
        model_name: 'Atto 3 T173',
        connector_type: 'ccs2',
        battery_capacity_kwh: 60.5,
        spec_source: 'manufacturer',
      },
    ];
    const dry = await admin('POST', `${VEHICLES}/import?dry_run=1`, { rows });
    expect(dry.body.rows[0]).toMatchObject({ key: 'VinFast VF 8 T173', action: 'update' });
    expect(dry.body.rows[1].errors).toEqual([
      'Nguồn "hãng công bố" hoặc "bên thứ ba" phải có link nguồn',
    ]);
    expect((await admin('POST', `${VEHICLES}/import`, { rows })).status).toBe(422);

    rows[1] = { ...rows[1], spec_source_url: 'https://www.byd.com/atto3' } as (typeof rows)[1];
    const save = await admin('POST', `${VEHICLES}/import`, { rows });
    expect(save.status).toBe(200);
    expect(save.body).toMatchObject({ created: 1, updated: 1 });
    expect(
      await q(
        `SELECT m.battery_capacity_kwh::float8 AS kwh,m.specs_updated_by::text AS by,
           (SELECT count(*)::int FROM vehicles v WHERE v.vehicle_model_id=m.id) AS cars
         FROM vehicle_models m WHERE m.id=$1`,
        [vm],
      ),
    ).toEqual([{ kwh: 87.7, by: ids['admin'], cars: 1 }]);
    const again = await admin('POST', `${VEHICLES}/import?dry_run=true`, { rows });
    expect(again.body).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
  });
  it.each([1, 4, 8])('T235 creates, imports and activates a model with %i guns', async (n) => {
    const row = {
      ...YJ_EUG,
      code: `DEMO-T235-${n}`,
      vendor: 'PowerMe demo',
      connectors: Array.from({ length: n }, (_, i) => ({
        type: i === 3 ? 'type2' : i === 2 ? 'gbt' : 'ccs2',
        max_current_a: 200,
      })),
    };
    expect((await admin('POST', IMPORT, { rows: [row] })).status).toBe(200);
    const reg = await admin('POST', REGISTER, {
      serial_number: `T235-${n}`,
      model_code: row.code,
      site_id: Number(ids['site']),
    });
    expect(reg.status).toBe(201);
    const act = await call(
      'POST',
      `/api/operator/v1/charge-points/${reg.body.id}/activate`,
      tokens['staff'],
      {},
    );
    expect(act.status).toBe(201);
    const guns = await q(
      'SELECT connector_no,connector_type::text AS type FROM connectors WHERE charge_point_id=$1 ORDER BY connector_no',
      [reg.body.id],
    );
    expect(guns).toEqual(row.connectors.map((g, i) => ({ connector_no: i + 1, type: g.type })));
    expect(
      (await admin('GET', MODELS)).body.items.find((m: { code: string }) => m.code === row.code)
        .connector_count,
    ).toBe(n);
  });
  it.each([0, 9])('T235 rejects %i guns at model API and import without writing', async (n) => {
    const row = {
      ...YJ_EUG,
      code: `DEMO-BAD-${n}`,
      connectors: Array.from({ length: n }, () => ({ type: 'ccs2', max_current_a: 200 })),
    };
    expect((await admin('POST', MODELS, row)).status).toBe(400);
    expect((await admin('POST', IMPORT, { rows: [row] })).status).toBe(422);
    expect(await q('SELECT id FROM charge_point_models WHERE code=$1', [row.code])).toEqual([]);
  });
});
