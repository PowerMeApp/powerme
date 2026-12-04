/**
 * QA-24 — thông số mẫu xe có nguồn và mức tin cậy (migration 0037):
 *   Admin cập nhật thông số + nguồn → tài xế chọn một mẫu xe → backend lọc / tính gợi ý từ thông số
 *   → Driver API trả kèm mức tin cậy.
 *
 * Use case: Admin điền nguồn VinFast công bố cho "VF 8 Plus" → tài xế thấy "Tin cậy cao"; một mẫu xe
 * chỉ có số trên diễn đàn → "Trung bình"; mẫu seed chưa ai xác minh → "Thấp". Mẫu bị ẩn biến khỏi
 * danh sách chọn xe nhưng xe tài xế đã thêm vẫn giữ.
 *
 * Needs DATABASE_URL (own test DB — the schema is dropped); otherwise skipped.
 */
import type { IncomingMessage } from 'node:http';
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { handleVehicleRoute } from '../src/driver/vehicles.http.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { searchStations } from '../src/sessions/station-search.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-24';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'qa24', audience: 'dashboard' };
const LIST = '/api/admin/v1/vehicle-models';
const VINFAST_URL = 'https://vinfastauto.com/vn_vi/vf-8';

describeDb('QA-24 vehicle model specs and confidence', () => {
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
  /** Driver API route xe, gọi thẳng (không cần JWT tài xế). */
  async function driver(method: string, path: string, body: Record<string, unknown> = {}) {
    try {
      return await handleVehicleRoute({
        req: { method } as IncomingMessage,
        path: `/api/driver/v1${path}`,
        q: new URLSearchParams(),
        driverId: ids['driver']!,
        db,
        readBody: async () => body,
        drainBody: async () => undefined,
        setAllow: () => undefined,
      });
    } catch (e) {
      return { status: (e as { status: number }).status, body: { error: (e as Error).message } };
    }
  }

  beforeAll(async () => {
    Logger.overrideLogger(false);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
      ['driver', 'driver'],
    ] as const)
      ids[key] = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id::text AS id`,
          [`${key}@qa24.test`, `Nguoi ${key}`, role, hash],
        )
      )[0].id;
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    ids['op'] = (
      await q(
        `INSERT INTO operators(tax_code,legal_name) VALUES('0400000024','Operator QA24') RETURNING id::text AS id`,
      )
    )[0].id;
    await q(`INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'manager')`, [
      ids['staff'],
      ids['op'],
    ]);
    await q(
      `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'qa24',now())`,
      [ids['driver']],
    );
    // Mẫu xe "seed": có trước 0037 → nguồn mặc định unverified.
    ids['seeded'] = (
      await q(
        `INSERT INTO vehicle_models(brand,model_name,connector_type,battery_capacity_kwh,rated_range_km,max_dc_kw)
         VALUES('VinFast','VF 8 Plus','ccs2',87.7,457,150) RETURNING id::text AS id`,
      )
    )[0].id;
    ids['vehicle'] = (
      await q(
        `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number,is_default)
         VALUES($1,$2,'51K-QA24',true) RETURNING id::text AS id`,
        [ids['driver'], ids['seeded']],
      )
    )[0].id;

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      ocppPort: 0,
      consolePort: 0,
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
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staff']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@qa24.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
  });

  it.each(['', '/connector-types', '/compatible-sites', '/vehicles', '/stats', '/spec-events'])(
    'T229 auth and missing model %s',
    async (suffix) => {
      expect((await call('GET', `${LIST}/${ids.seeded}${suffix}`)).status).toBe(401);
      expect((await call('GET', `${LIST}/${ids.seeded}${suffix}`, tokens.staff)).status).toBe(403);
      expect((await call('GET', `${LIST}/999999${suffix}`, tokens.admin)).status).toBe(404);
      expect(
        (await call('GET', `${LIST}/${ids.seeded}${suffix}?unexpected=x`, tokens.admin)).status,
      ).toBe(400);
      expect((await call('GET', `${LIST}/${ids.seeded}${suffix}`, tokens.admin)).status).toBe(200);
    },
  );
  it('catalog paging/filter and duplicate/date validation', async () => {
    const r = await call(
      'GET',
      `${LIST}?brand=VinFast&page=1&page_size=1&connector_type=ccs2`,
      tokens.admin,
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 1, page: 1, page_size: 1 });
    expect(r.body.items).toHaveLength(1);
    expect((await call('GET', `${LIST}?page=2&page_size=1`, tokens.admin)).body.items).toEqual([]);
    for (const suffix of [
      '/vehicles?page_size=101',
      '/stats?from=2026-02-30T00:00:00Z',
      '/spec-events?from=2026-01-01T24:00:00Z',
      '/vehicles?page=1&page=2',
    ])
      expect((await call('GET', `${LIST}/${ids.seeded}${suffix}`, tokens.admin)).status).toBe(400);
  });
  it('mapping CRUD, concurrency, power cap, no-op and audit metadata', async () => {
    const path = `${LIST}/${ids.seeded}/connector-types`;
    expect(
      (await call('PATCH', `${LIST}/${ids.seeded}`, tokens.admin, { max_ac_kw: 11 })).status,
    ).toBe(200);
    const count = async () =>
      Number(
        (
          await q('SELECT count(*) AS n FROM vehicle_model_spec_events WHERE vehicle_model_id=$1', [
            ids.seeded,
          ])
        )[0].n,
      );
    const before = await count();
    expect(
      (await call('PATCH', `${LIST}/${ids.seeded}`, tokens.admin, { max_ac_kw: 11 })).status,
    ).toBe(200);
    expect(await count()).toBe(before);
    expect((await call('PATCH', `${path}/type2/ac`, tokens.admin, { max_kw: 12 })).status).toBe(
      422,
    );
    const body = { connector_type: 'chademo', current: 'dc', max_kw: 50 };
    const both = await Promise.all([
      call('POST', path, tokens.admin, body),
      call('POST', path, tokens.admin, body),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await call('PATCH', `${path}/chademo/dc`, tokens.admin, { max_kw: 40 })).status).toBe(
      200,
    );
    expect((await call('DELETE', `${path}/chademo/dc`, tokens.admin)).status).toBe(204);
    expect((await call('DELETE', `${path}/chademo/dc`, tokens.admin)).status).toBe(404);
    const events = (
      await call('GET', `${LIST}/${ids.seeded}/spec-events?field=connector_types`, tokens.admin)
    ).body;
    expect(events.total).toBeGreaterThan(0);
    expect(events.items[0]).toMatchObject({
      actor_id: ids.admin,
      field: 'connector_types',
      source: { type: 'unverified' },
    });
    const m = (await call('GET', `${LIST}/${ids.seeded}`, tokens.admin)).body;
    expect(m.specs_updated_by_name).toBe('Nguoi admin');
  });
  it('import dry-run no events, replacement atomic, invalid batch rollback', async () => {
    const before = (await q('SELECT count(*)::int AS n FROM vehicle_model_spec_events'))[0].n;
    const model = {
      brand: 'Import',
      model_name: 'T229',
      connector_type: 'ccs2',
      spec_source: 'unverified',
      max_dc_kw: 100,
      max_ac_kw: 7,
      connector_mappings: [{ connector_type: 'ccs2', current: 'dc', max_kw: 80 }],
    };
    expect(
      (await call('POST', `${LIST}/import?dry_run=1`, tokens.admin, { rows: [model] })).status,
    ).toBe(200);
    expect((await q('SELECT count(*)::int AS n FROM vehicle_model_spec_events'))[0].n).toBe(before);
    expect(
      (
        await call('POST', `${LIST}/import`, tokens.admin, {
          rows: [model, { ...model, model_name: 'Bad', max_dc_kw: -1 }],
        })
      ).status,
    ).toBe(422);
    expect(
      (await q("SELECT count(*)::int AS n FROM vehicle_models WHERE brand='Import'"))[0].n,
    ).toBe(0);
    expect((await call('POST', `${LIST}/import`, tokens.admin, { rows: [model] })).status).toBe(
      200,
    );
    const id = (await q("SELECT id::text FROM vehicle_models WHERE brand='Import'"))[0].id;
    expect((await call('GET', `${LIST}/${id}/connector-types`, tokens.admin)).body.items).toEqual([
      { connector_type: 'ccs2', current: 'dc', max_kw: 80 },
    ]);
    const n = (await q('SELECT count(*)::int AS n FROM vehicle_model_spec_events'))[0].n;
    expect((await call('POST', `${LIST}/import`, tokens.admin, { rows: [model] })).status).toBe(
      200,
    );
    expect((await q('SELECT count(*)::int AS n FROM vehicle_model_spec_events'))[0].n).toBe(n);
  });
  it('empty stats return null estimates, vehicles do not expand customer PII', async () => {
    const stats = (await call('GET', `${LIST}/${ids.seeded}/stats`, tokens.admin)).body;
    expect(stats).toEqual({
      sessions_total: 0,
      measured_sessions: 0,
      average_kwh: null,
      average_power_kw: null,
    });
    const vehicles = (await call('GET', `${LIST}/${ids.seeded}/vehicles?q=51K-QA24`, tokens.admin))
      .body;
    expect(vehicles.total).toBe(1);
    expect(Object.keys(vehicles.items[0]).sort()).toEqual([
      'driver_id',
      'is_default',
      'plate_number',
      'removed_at',
      'vehicle_id',
    ]);
  });
  it('mapping-only import, explicit null cap and mapping no-op preserve correct metadata', async () => {
    const model = {
      brand: 'Import',
      model_name: 'T229',
      connector_type: 'ccs2',
      spec_source: 'unverified',
      max_dc_kw: 100,
      max_ac_kw: 7,
      connector_mappings: [{ connector_type: 'ccs2', current: 'dc', max_kw: 70 }],
    };
    expect((await call('POST', `${LIST}/import`, tokens.admin, { rows: [model] })).status).toBe(
      200,
    );
    const id = (await q("SELECT id::text FROM vehicle_models WHERE brand='Import'"))[0].id;
    expect(
      (
        await call('POST', `${LIST}/import?dry_run=1`, tokens.admin, {
          rows: [
            {
              ...model,
              max_dc_kw: null,
              connector_mappings: [{ connector_type: 'ccs2', current: 'dc', max_kw: 150 }],
            },
          ],
        })
      ).body.rows[0].errors,
    ).toEqual([]);
    const path = `${LIST}/${id}/connector-types/ccs2/dc`;
    const prior = (await call('GET', `${LIST}/${id}`, tokens.admin)).body.specs_updated_at;
    expect((await call('PATCH', path, tokens.admin, { max_kw: 70 })).status).toBe(200);
    expect((await call('GET', `${LIST}/${id}`, tokens.admin)).body.specs_updated_at).toBe(prior);
    expect((await call('PATCH', path + '?bad=x', tokens.admin, { max_kw: 60 })).status).toBe(400);
    expect((await call('DELETE', path + '?bad=x', tokens.admin)).status).toBe(400);
    expect(
      (await call('GET', `${LIST}/${id}/connector-types`, tokens.admin)).body.items[0].max_kw,
    ).toBe(70);
  });

  it('compatible sites use T220 and actual stats use measured session energy and elapsed time', async () => {
    const site = (
      await q(
        "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T229',$1,'T229 Site') RETURNING id::text",
        [ids.op],
      )
    )[0].id;
    const cp = (
      await q(
        "INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle,rated_power_kw) VALUES('T229','T229', $1,'in_service',120) RETURNING id::text",
        [site],
      )
    )[0].id;
    const c = (
      await q(
        "INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status) VALUES($1,1,'ccs2',120,'Available') RETURNING id::text",
        [cp],
      )
    )[0].id;
    const path = `${LIST}/${ids.seeded}`;
    const r = await call('GET', path + '/compatible-sites?site_id=' + site, tokens.admin);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.items[0]).toMatchObject({ site_id: site, charge_point_id: cp, connector_id: c });
    await q("UPDATE connectors SET operational_status='suspended' WHERE id=$1", [c]);
    expect((await call('GET', path + '/compatible-sites', tokens.admin)).body.total).toBe(0);
    await q(
      "INSERT INTO sessions(charge_point_id,connector_id,connector_no,id_tag,status,origin,payment_mode,cp_started_at,driver_id,vehicle_id,received_started_at,received_stopped_at,meter_start_wh,meter_stop_wh) VALUES($1,$2,1,'T229','closed','app_qr','csms_billed','2026-01-01T00:00:00Z',$3,$4,'2026-01-01T00:00:00Z','2026-01-01T01:00:00Z',1000,11000)",
      [cp, c, ids.driver, ids.vehicle],
    );
    expect(
      (
        await call(
          'GET',
          path + '/stats?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z',
          tokens.admin,
        )
      ).body,
    ).toEqual({ sessions_total: 1, measured_sessions: 1, average_kwh: 10, average_power_kw: 10 });
  });
});
