/**
 * QA-17 — danh mục model trụ (migration 0034) xuyên suốt: admin đăng ký theo model → operator onboard
 * không khai súng (sinh theo model, mã in PM-YJ-…) → simulator nhận model + dòng máy (không mật khẩu)
 * → BootNotification đối chiếu model → Driver API trả thông số trụ + công suất thực tế với xe.
 *
 * Use case: trạm FPT (QA-15) lắp một trụ RHDC120K-YJ-EU; tài xế VF e34 (nhận DC tối đa 50 kW) thấy trụ
 * 120 kW nhưng app nói "xe của bạn sạc tối đa 50 kW" (limited_by = vehicle).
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
import { BootModelCheckService } from '../src/ocpp-gateway/boot-model-check.service.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { announcePendingToSimulator } from '../src/operator-api/charge-point-simulator.js';
import type { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { searchStations } from '../src/sessions/station-search.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { ChargePointOnboardingService } from '../src/stations/charge-point-onboarding.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-17';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'qa17', audience: 'dashboard' };
const REGISTER = '/api/admin/v1/charge-points';
const MODELS = '/api/admin/v1/charge-point-models';
const ONBOARD = '/api/operator/v1/charge-points/onboard';

describeDb('QA-17 charge point model catalog', () => {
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

  beforeAll(async () => {
    Logger.overrideLogger(false);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    ids['op'] = (
      await q(
        `INSERT INTO operators(tax_code,legal_name) VALUES('0400000017','Operator QA17') RETURNING id::text AS id`,
      )
    )[0].id;
    ids['site'] = (
      await q(
        `INSERT INTO sites(site_code,operator_id,site_name,address,latitude,longitude)
         VALUES('HCM-ONB-QA17',$1,'Tram FPT QA17','x',10.8411,106.8098) RETURNING id::text AS id`,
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
          [`${key}@qa17.test`, key, role, hash],
        )
      )[0].id;
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    await q(
      `INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'technician')`,
      [ids['staff'], ids['op']],
    );
    await q(
      `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'qa17',now())`,
      [ids['driver']],
    );
    const vm = (
      await q(
        `INSERT INTO vehicle_models(brand,model_name,connector_type,battery_capacity_kwh,rated_range_km,max_dc_kw)
         VALUES('VinFast','VF e34 QA17','ccs2',42,318,50) RETURNING id::text AS id`,
      )
    )[0].id;
    ids['vehicle'] = (
      await q(
        `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number,is_default)
         VALUES($1,$2,'51K-QA17',true) RETURNING id::text AS id`,
        [ids['driver'], vm],
      )
    )[0].id;

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      ocppPort: 0,
      consolePort: 0,
      ocppPublicUrl: 'ws://127.0.0.1:19717/ocpp',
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
        body: JSON.stringify({ email: `${key}@qa17.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('migration 0034: 8 Ruihua models with manufacturer specs; CHECKs reject nonsense', async () => {
    const rows = await q(
      `SELECT code,series,display_prefix,rated_power_kw::float8 AS kw,connector_type::text AS t,connector_count AS n,
         min_voltage_v AS vmin,max_voltage_v AS vmax,max_current_a AS a FROM charge_point_models ORDER BY id`,
    );
    expect(rows.map((r) => r.code)).toEqual([
      'RHDC60K-D1',
      'RHDC80K-D1',
      'RHDC120K-D1',
      'RHDC160K-D1',
      'RHDC60K-YJ-EU',
      'RHDC80K-YJ-EU',
      'RHDC120K-YJ-EU',
      'RHDC160K-YJ-EU',
    ]);
    expect(rows[2]).toEqual({
      code: 'RHDC120K-D1',
      series: 'D1',
      display_prefix: 'D1',
      kw: 120,
      t: 'ccs2',
      n: 2,
      vmin: 150,
      vmax: 1000,
      a: 200,
    });
    expect(rows[3].a).toBe(250);
    expect(rows[6]).toMatchObject({ series: 'YJ-EU', display_prefix: 'YJ', vmin: 200, a: 200 });
    for (const bad of [
      `('X1','v','s','X',10,'ccs2',3,200,1000,200)`, // 3 súng
      `('X2','v','s','X',10,'ccs2',2,1000,200,200)`, // điện áp ngược
      `('X3','v','s','x',10,'ccs2',2,200,1000,200)`, // prefix thường
      `('X4','v','s','X',0,'ccs2',2,200,1000,200)`, // 0 kW
    ])
      await expect(
        q(
          `INSERT INTO charge_point_models(code,vendor,series,display_prefix,rated_power_kw,connector_type,
             connector_count,min_voltage_v,max_voltage_v,max_current_a) VALUES ${bad}`,
        ),
      ).rejects.toThrow(/violates check constraint/);
  });

  it('GET charge-point-models: admin only, no query', async () => {
    expect((await call('GET', MODELS)).status).toBe(401);
    expect((await call('GET', MODELS, tokens['staff'])).status).toBe(403);
    expect((await call('GET', `${MODELS}?x=1`, tokens['admin'])).status).toBe(400);
    const r = await call('GET', MODELS, tokens['admin']);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(8);
    expect(r.body.items[0]).toEqual({
      code: 'RHDC60K-D1',
      vendor: 'Ruihua',
      series: 'D1',
      rated_power_kw: 60,
      connector_type: 'ccs2',
      connector_count: 2,
      min_voltage_v: 150,
      max_voltage_v: 1000,
      max_current_a: 200,
    });
  });

  it('register by model_code: model and power from the catalog; bad combos are 400', async () => {
    const bad = async (body: unknown) => call('POST', REGISTER, tokens['admin'], body);
    expect((await bad({ serial_number: 'QA17-X', model_code: 'NOPE-1' })).body.error).toBe(
      'unknown_model',
    );
    for (const body of [
      { serial_number: 'QA17-X', model_code: 'RHDC120K-YJ-EU', model: 'D1-120' },
      { serial_number: 'QA17-X', model_code: 'RHDC120K-YJ-EU', rated_power_kw: 60 },
      { serial_number: 'QA17-X', model_code: 'có dấu' },
    ])
      expect((await bad(body)).status).toBe(400);
    expect(await q(`SELECT 1 FROM charge_points WHERE serial_number='QA17-X'`)).toHaveLength(0);

    const r = await call('POST', REGISTER, tokens['admin'], {
      serial_number: 'QA17-YJ-0001',
      model_code: 'RHDC120K-YJ-EU',
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ model: 'RHDC120K-YJ-EU', rated_power_kw: 120 });
    const [row] = await q(
      `SELECT m.code FROM charge_points cp JOIN charge_point_models m ON m.id=cp.model_id
        WHERE cp.serial_number='QA17-YJ-0001'`,
    );
    expect(row.code).toBe('RHDC120K-YJ-EU');
  });

  it('onboard without connectors: two ccs2 guns at the model power, code PM-YJ-…; mismatches are 400', async () => {
    const site_id = Number(ids['site']);
    const wrongType = await call('POST', ONBOARD, tokens['staff'], {
      serial_number: 'QA17-YJ-0001',
      site_id,
      connectors: [{ connector_no: 1, connector_type: 'type2' }, { connector_no: 2 }],
    });
    expect(wrongType.status).toBe(400);
    const tooFast = await call('POST', ONBOARD, tokens['staff'], {
      serial_number: 'QA17-YJ-0001',
      site_id,
      connectors: [{ connector_no: 1, max_power_kw: 150 }, { connector_no: 2 }],
    });
    expect(tooFast.status).toBe(400);
    const oneGun = await call('POST', ONBOARD, tokens['staff'], {
      serial_number: 'QA17-YJ-0001',
      site_id,
      connectors: [{ connector_no: 1 }],
    });
    expect(oneGun.status).toBe(400);

    const r = await call('POST', ONBOARD, tokens['staff'], {
      serial_number: 'QA17-YJ-0001',
      site_id,
    });
    expect(r.status).toBe(201);
    expect(r.body.display_code).toBe('PM-YJ-HCM-0001');
    const guns = await q(
      `SELECT c.connector_no AS no,c.connector_type::text AS t,c.max_power_kw::float8 AS kw FROM connectors c
         JOIN charge_points cp ON cp.id=c.charge_point_id WHERE cp.serial_number='QA17-YJ-0001' ORDER BY 1`,
    );
    expect(guns).toEqual([
      { no: 1, t: 'ccs2', kw: 120 },
      { no: 2, t: 'ccs2', kw: 120 },
    ]);
    ids['cp'] = (
      await q(`SELECT id::text AS id FROM charge_points WHERE serial_number='QA17-YJ-0001'`)
    )[0].id;
  });

  it('a free-text model (before QA-17) still needs connectors on onboard', async () => {
    expect(
      (
        await call('POST', REGISTER, tokens['admin'], {
          serial_number: 'QA17-FREE-01',
          model: 'D1-120',
          rated_power_kw: 120,
        })
      ).status,
    ).toBe(201);
    const r = await call('POST', ONBOARD, tokens['staff'], {
      serial_number: 'QA17-FREE-01',
      site_id: Number(ids['site']),
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('invalid_input');
    expect(
      (
        await q(`SELECT lifecycle::text AS l FROM charge_points WHERE serial_number='QA17-FREE-01'`)
      )[0].l,
    ).toBe('registered');
  });

  it('simulator announcement carries model + series, never a password', async () => {
    let sent: Record<string, unknown> = {};
    const fake = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch;
    expect(await announcePendingToSimulator(db, ids['cp']!, 'http://sim.test', fake)).toBe(true);
    expect(sent).toMatchObject({
      username: 'QA17-YJ-0001',
      spec: 'dc120:120/120',
      model: 'RHDC120K-YJ-EU',
      series: 'YJ-EU',
      code: 'PM-YJ-HCM-0001',
    });
    expect(JSON.stringify(sent)).not.toMatch(/password/i);
  });

  it('BootNotification model: match, mismatch (warning only), free-text model not checked', async () => {
    const check = new BootModelCheckService(db);
    expect(await check.check('QA17-YJ-0001', 'RHDC120K-YJ-EU')).toBe('match');
    expect(await check.check('QA17-YJ-0001', 'RHDC120K-D1')).toBe('mismatch');
    expect(await check.check('QA17-FREE-01', 'anything')).toBe('not_catalogued');
    expect(await check.check('NO-SUCH-CP', 'RHDC120K-D1')).toBe('not_catalogued');
  });

  it('Driver API: station search and QR lookup carry charger_model and vehicle_fit', async () => {
    await q(
      `UPDATE charge_points SET lifecycle='in_service',is_online=true,last_message_at=now(),
         online_changed_at=now()-interval '1 minute',updated_at=now() WHERE id=$1`,
      [ids['cp']],
    );
    await q(
      `UPDATE connectors SET status='Available',status_changed_at=now(),updated_at=now() WHERE charge_point_id=$1`,
      [ids['cp']],
    );
    const client = await db.$client.connect();
    let result;
    try {
      result = await searchStations(client, ids['driver']!, ids['vehicle']!, {}, 600000, 900000);
    } finally {
      client.release();
    }
    const station = result.items.find((s) => s.site_code === 'HCM-ONB-QA17');
    expect(station).toBeDefined();
    const expectedModel = {
      code: 'RHDC120K-YJ-EU',
      vendor: 'Ruihua',
      series: 'YJ-EU',
      min_voltage_v: 200,
      max_voltage_v: 1000,
      max_current_a: 200,
    };
    for (const c of station!.connectors) {
      expect(c.charger_model).toEqual(expectedModel);
      // VF e34 nhận tối đa 50 kW DC: súng 120 kW bị xe giới hạn.
      expect(c.vehicle_fit).toEqual({ compatible: true, effective_kw: 50, limited_by: 'vehicle' });
    }

    const charging = new DriverChargingService(
      db,
      new ConnectionRegistry(db),
      {} as ChargeSettlementService,
    );
    const byCode = await charging.resolveConnector(
      ids['driver']!,
      ids['vehicle']!,
      'PM-YJ-HCM-0001',
      2,
    );
    expect(byCode).toMatchObject({
      connector_no: 2,
      charger_model: expectedModel,
      vehicle_fit: { compatible: true, effective_kw: 50, limited_by: 'vehicle' },
    });
    expect(byCode).not.toHaveProperty('model_code');
    expect(byCode).not.toHaveProperty('vehicle_kw');
  });
});
