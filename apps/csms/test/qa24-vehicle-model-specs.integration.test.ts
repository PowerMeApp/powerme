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
        `INSERT INTO vehicle_models(brand,model_name,connector_type,battery_capacity_kwh,rated_range_km,max_dc_kw,is_vinfast)
         VALUES('VinFast','VF 8 Plus','ccs2',87.7,457,150,true) RETURNING id::text AS id`,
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

  it('mẫu có trước 0037: nguồn "unverified" → tin cậy thấp, ở cả danh sách chọn xe và xe của tài xế', async () => {
    const models = await driver('GET', '/vehicle-models');
    expect(models.status).toBe(200);
    const vf8 = (models.body as { items: Record<string, unknown>[] }).items.find(
      (m) => m['vehicle_model_id'] === ids['seeded'],
    );
    expect(vf8).toMatchObject({
      spec_source: 'unverified',
      spec_source_url: null,
      spec_confidence: { level: 'low', reasons: ['source_unverified'] },
    });
    const own = (
      await q(
        `SELECT ${(await import('../src/driver/vehicles.http.js')).VEHICLE_JSON} AS v
           FROM vehicles v JOIN vehicle_models m ON m.id=v.vehicle_model_id WHERE v.id=$1`,
        [ids['vehicle']],
      )
    )[0].v;
    expect(own).toMatchObject({ spec_source: 'unverified', spec_confidence: { level: 'low' } });
  });

  it('chỉ Admin dùng được; nhân viên vận hành 403, không token 401', async () => {
    expect((await call('GET', LIST, tokens['staff'])).status).toBe(403);
    expect((await call('GET', LIST)).status).toBe(401);
    const list = await call('GET', LIST, tokens['admin']);
    expect(list.status).toBe(200);
    expect(list.body.items[0]).toMatchObject({
      vehicle_model_id: ids['seeded'],
      vehicles_in_use: 1,
      is_active: true,
      spec_confidence: { level: 'low' },
    });
  });

  it('Admin điền nguồn hãng công bố → tin cậy cao; ghi người sửa và thời điểm', async () => {
    const noUrl = await call('PATCH', `${LIST}/${ids['seeded']}`, tokens['admin'], {
      spec_source: 'manufacturer',
    });
    expect(noUrl).toMatchObject({ status: 400, body: { error: 'source_url_required' } });
    const ok = await call('PATCH', `${LIST}/${ids['seeded']}`, tokens['admin'], {
      spec_source: 'manufacturer',
      spec_source_url: VINFAST_URL,
      spec_source_note: 'Thông số bản Plus',
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      spec_source: 'manufacturer',
      spec_source_url: VINFAST_URL,
      specs_updated_by_name: 'Nguoi admin',
      spec_confidence: { level: 'high', reasons: [] },
    });
    expect(Date.parse(ok.body.specs_updated_at)).toBeGreaterThan(Date.now() - 60_000);
    // Thiếu công suất DC → hạ một bậc dù nguồn là hãng.
    const noDc = await call('PATCH', `${LIST}/${ids['seeded']}`, tokens['admin'], {
      max_dc_kw: null,
    });
    expect(noDc.body.spec_confidence).toEqual({ level: 'medium', reasons: ['missing_dc_power'] });
    await call('PATCH', `${LIST}/${ids['seeded']}`, tokens['admin'], { max_dc_kw: 150 });
  });

  it('thêm mẫu xe nguồn bên thứ ba → trung bình; trùng tên 409; thân sai 400', async () => {
    const created = await call('POST', LIST, tokens['admin'], {
      brand: 'BYD',
      model_name: 'Seal QA24',
      connector_type: 'ccs2',
      battery_capacity_kwh: 82.5,
      rated_range_km: 570,
      max_dc_kw: 150,
      spec_source: 'third_party',
      spec_source_url: 'https://example.com/byd-seal',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      brand: 'BYD',
      model_name: 'Seal QA24',
      is_active: true,
      vehicles_in_use: 0,
      spec_confidence: { level: 'medium', reasons: ['source_third_party'] },
    });
    ids['seal'] = created.body.vehicle_model_id;
    const dup = await call('POST', LIST, tokens['admin'], {
      brand: 'BYD',
      model_name: 'Seal QA24',
      connector_type: 'ccs2',
      spec_source: 'estimate',
    });
    expect(dup).toMatchObject({ status: 409, body: { error: 'vehicle_model_exists' } });
    for (const body of [
      { brand: 'X', model_name: 'Y', connector_type: 'ccs2' }, // thiếu spec_source
      { brand: 'X', model_name: 'Y', connector_type: 'tesla', spec_source: 'estimate' },
      {
        brand: 'X',
        model_name: 'Y',
        connector_type: 'ccs2',
        spec_source: 'estimate',
        max_dc_kw: -5,
      },
      {
        brand: 'X',
        model_name: 'Y',
        connector_type: 'ccs2',
        spec_source: 'estimate',
        specs_updated_by: 1,
      },
      {
        brand: 'X',
        model_name: 'Y',
        connector_type: 'ccs2',
        spec_source: 'estimate',
        spec_source_url: 'http://a.b',
      },
    ]) {
      const r = await call('POST', LIST, tokens['admin'], body);
      expect([r.status, r.body.error]).toEqual([400, 'invalid_input']);
    }
    expect(
      (await call('PATCH', `${LIST}/999999`, tokens['admin'], { is_active: false })).status,
    ).toBe(404);
    expect((await call('DELETE', `${LIST}/${ids['seal']}`, tokens['admin'])).status).toBe(405);
  });

  it('ẩn mẫu xe: biến khỏi danh sách chọn xe, không thêm xe mới được, xe đã có vẫn giữ', async () => {
    const hidden = await call('PATCH', `${LIST}/${ids['seeded']}`, tokens['admin'], {
      is_active: false,
    });
    expect(hidden.body.is_active).toBe(false);
    const models = (await driver('GET', '/vehicle-models')).body as {
      items: { vehicle_model_id: string }[];
    };
    expect(models.items.map((m) => m.vehicle_model_id)).not.toContain(ids['seeded']);
    expect(models.items.map((m) => m.vehicle_model_id)).toContain(ids['seal']);
    const add = await driver('POST', '/vehicles', {
      plate_number: '51K-QA2402',
      vehicle_model_id: ids['seeded'],
    });
    expect(add.status).toBe(400);
    expect(
      (await q('SELECT removed_at FROM vehicles WHERE id=$1', [ids['vehicle']]))[0].removed_at,
    ).toBeNull();
    await call('PATCH', `${LIST}/${ids['seeded']}`, tokens['admin'], { is_active: true });
  });

  it('gợi ý trạm trả mức tin cậy thông số xe đang chọn', async () => {
    const client = await db.$client.connect();
    try {
      const result = await searchStations(
        client,
        ids['driver']!,
        ids['vehicle']!,
        {},
        600000,
        900000,
      );
      expect(result.vehicle_spec_confidence).toEqual({ level: 'high', reasons: [] });
    } finally {
      client.release();
    }
  });
});
