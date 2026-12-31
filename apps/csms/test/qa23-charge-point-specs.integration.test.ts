/**
 * QA-23 — quản lý của đơn vị vận hành sửa thông số trụ của đơn vị mình:
 *   PUT /api/operator/v1/charge-points/{id}/specs
 *
 * Use case: chủ trạm hạ súng 2 từ 60 xuống 40 kW vì lưới điện yếu và sửa súng 2 khai nhầm CCS2 thành
 * CHAdeMO; app tài xế lọc cổng và ước tính theo số mới. Kỹ thuật viên chỉ xem; đơn vị khác không
 * thấy trụ; trụ theo danh mục model không đổi được loại đầu nối hay kW trụ; đang có phiên thì chặn.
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
import { FaultService } from '../src/stations/faults/fault.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { ChargePointOnboardingService } from '../src/stations/charge-point-onboarding.service.js';
import { assignStaffSites } from './helpers/staff-sites.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-23';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'qa23', audience: 'dashboard' };
const specs = (id: string) => `/api/operator/v1/charge-points/${id}/specs`;

describeDb('QA-23 manager edits charge point specs', () => {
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
  const guns = async (cp: string) =>
    (
      await q(
        `SELECT connector_no,connector_type::text AS t,max_power_kw::float8 AS kw
           FROM connectors WHERE charge_point_id=$1 ORDER BY connector_no`,
        [cp],
      )
    ).map((r) => `${r.connector_no}:${r.t}:${r.kw}`);

  async function chargePoint(key: string, site: string, opts: { model?: string; rated?: number }) {
    const modelId = opts.model
      ? (await q('SELECT id::text AS id FROM charge_point_models WHERE code=$1', [opts.model]))[0]
          .id
      : null;
    ids[key] = (
      await q(
        `INSERT INTO charge_points(serial_number,display_code,site_id,model,model_id,rated_power_kw,lifecycle)
         VALUES($1,$2,$3,$4,$5,$6,'in_service') RETURNING id::text AS id`,
        [
          `QA23-${key}`,
          `PM-QA23-${key}`,
          site,
          opts.model ?? 'D1-120',
          modelId,
          opts.rated ?? null,
        ],
      )
    )[0].id;
    for (const [no, kw] of [
      [1, 120],
      [2, 60],
    ])
      await q(
        `INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw)
         VALUES($1,$2,'ccs2',$3)`,
        [ids[key], no, kw],
      );
  }

  beforeAll(async () => {
    Logger.overrideLogger(false);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    for (const op of ['A', 'B']) {
      ids[`op${op}`] = (
        await q(
          `INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id::text AS id`,
          [`040000023${op === 'A' ? 1 : 2}`, `Operator QA23 ${op}`],
        )
      )[0].id;
      ids[`site${op}`] = (
        await q(
          `INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id::text AS id`,
          [`HCM-QA23-${op}`, ids[`op${op}`], `Tram QA23 ${op}`],
        )
      )[0].id;
    }
    for (const [key, op, staffRole] of [
      ['manager', 'A', 'manager'],
      ['tech', 'A', 'technician'],
      ['managerB', 'B', 'manager'],
    ] as const) {
      ids[key] = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,'operator_staff',$3)
           RETURNING id::text AS id`,
          [`${key}@qa23.test`, key, hash],
        )
      )[0].id;
      await q(`INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,$3)`, [
        ids[key],
        ids[`op${op}`],
        staffRole,
      ]);
    }
    await chargePoint('free', ids['siteA']!, { rated: 120 });
    await chargePoint('catalog', ids['siteA']!, { model: 'RHDC120K-YJ-EU', rated: 120 });
    await chargePoint('other', ids['siteB']!, { rated: 120 });

    // T209 (BR-P58): every Operator account needs its one site.
    await assignStaffSites(db.$client);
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
      new ConsoleCommands(db, registry, new FaultService(db, config)),
      db,
      undefined,
      new ChargePointOnboardingService(db, config),
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['manager', 'tech', 'managerB']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@qa23.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
  });

  const body = (gun2: { type?: string; kw?: number | null } = {}, extra: object = {}) => ({
    reason: 'Đối chiếu tem súng',
    connectors: [
      { connector_no: 1, connector_type: 'ccs2', max_power_kw: 120 },
      { connector_no: 2, connector_type: gun2.type ?? 'ccs2', max_power_kw: gun2.kw ?? 60 },
    ],
    ...extra,
  });

  it('manager sửa súng 2 (CHAdeMO, 40 kW) và kW trụ của trụ ngoài danh mục', async () => {
    const before = (
      await q('SELECT updated_at FROM connectors WHERE charge_point_id=$1 AND connector_no=2', [
        ids['free'],
      ])
    )[0].updated_at;
    const r = await call('PUT', specs(ids['free']!), tokens['manager'], {
      reason: ' Cập nhật theo công suất thực tế ',
      rated_power_kw: 100,
      connectors: [
        { connector_no: 1, connector_type: 'ccs2', max_power_kw: 100 },
        { connector_no: 2, connector_type: 'chademo', max_power_kw: 40 },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      charge_point_id: ids['free'],
      rated_power_kw: 100,
      model_code: null,
      connectors: [
        { connector_no: 1, connector_type: 'ccs2', max_power_kw: 100 },
        { connector_no: 2, connector_type: 'chademo', max_power_kw: 40 },
      ],
    });
    expect(await guns(ids['free']!)).toEqual(['1:ccs2:100', '2:chademo:40']);
    expect(
      (
        await q('SELECT rated_power_kw::float8 AS kw FROM charge_points WHERE id=$1', [ids['free']])
      )[0].kw,
    ).toBe(100);
    const after = (
      await q('SELECT updated_at FROM connectors WHERE charge_point_id=$1 AND connector_no=2', [
        ids['free'],
      ])
    )[0].updated_at;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
    const history = await q(
      `SELECT c.connector_no,e.kind,e.reason,e."before",e."after",e.actor_user_id::text
       FROM connector_admin_events e JOIN connectors c ON c.id=e.connector_id
       WHERE c.charge_point_id=$1 ORDER BY c.connector_no`,
      [ids['free']],
    );
    expect(history).toMatchObject([
      {
        connector_no: 1,
        kind: 'specs_change',
        reason: 'Cập nhật theo công suất thực tế',
        before: { max_power_kw: 120 },
        after: { max_power_kw: 100 },
        actor_user_id: ids['manager'],
      },
      {
        connector_no: 2,
        kind: 'specs_change',
        reason: 'Cập nhật theo công suất thực tế',
        before: { connector_type: 'ccs2', max_power_kw: 60 },
        after: { connector_type: 'chademo', max_power_kw: 40 },
        actor_user_id: ids['manager'],
      },
    ]);
  });

  it('ADR-0035: không còn chức vụ (nhân viên nào cũng qua), trụ của đơn vị khác 404, không token 401', async () => {
    // Body sai để không đổi trụ: qua được kiểm quyền thì gặp 400, không còn 403 manager_only.
    const tech = await call('PUT', specs(ids['free']!), tokens['tech'], body({ kw: -1 }));
    expect([tech.status, tech.body.error]).toEqual([400, 'invalid_input']);
    const other = await call('PUT', specs(ids['other']!), tokens['manager'], body());
    expect(other).toMatchObject({ status: 404, body: { error: 'charge_point_not_found' } });
    expect((await call('PUT', specs(ids['free']!), undefined, body())).status).toBe(401);
    // Đơn vị B cũng không sửa được trụ của A.
    const b = await call('PUT', specs(ids['free']!), tokens['managerB'], body());
    expect(b.status).toBe(404);
    expect(await guns(ids['other']!)).toEqual(['1:ccs2:120', '2:ccs2:60']);
  });

  it('thân sai: kW súng vượt kW trụ, thiếu súng, trường lạ, loại đầu nối lạ, sai method', async () => {
    const cases: unknown[] = [
      body({}, { reason: undefined }),
      body({}, { reason: ' ' }),
      body({ kw: 150 }), // trụ đang 100 kW
      { connectors: [{ connector_no: 1, connector_type: 'ccs2', max_power_kw: 50 }] },
      body({}, { operator_id: ids['opB'] }),
      body({ type: 'tesla' }),
      body({ kw: -1 }),
      {
        reason: 'Required test field',
        connectors: [
          { connector_no: 1, connector_type: 'ccs2' },
          { connector_no: 2, connector_type: 'ccs2', max_power_kw: 1 },
        ],
      },
    ];
    for (const c of cases) {
      const r = await call('PUT', specs(ids['free']!), tokens['manager'], c);
      expect([r.status, r.body.error]).toEqual([400, 'invalid_input']);
    }
    expect(await guns(ids['free']!)).toEqual(['1:ccs2:100', '2:chademo:40']);
    const patch = await call('PATCH', specs(ids['free']!), tokens['manager'], body());
    expect(patch.status).toBe(405);
  });

  it('trụ theo danh mục model: không đổi loại đầu nối / kW trụ, hạ được kW súng', async () => {
    const type = await call(
      'PUT',
      specs(ids['catalog']!),
      tokens['manager'],
      body({ type: 'chademo' }),
    );
    expect(type).toMatchObject({ status: 400, body: { error: 'model_mismatch' } });
    const rated = await call(
      'PUT',
      specs(ids['catalog']!),
      tokens['manager'],
      body({}, { rated_power_kw: 150 }),
    );
    expect(rated).toMatchObject({ status: 400, body: { error: 'model_mismatch' } });
    const ok = await call('PUT', specs(ids['catalog']!), tokens['manager'], body({ kw: 45 }));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ rated_power_kw: 120, model_code: 'RHDC120K-YJ-EU' });
    expect(await guns(ids['catalog']!)).toEqual(['1:ccs2:120', '2:ccs2:45']);
    // Màn 20 khoá ô theo model nhờ catalog_model_code trong chi tiết trụ. T209: the technician
    // account has its own site now (one account per site), so the site A manager reads it.
    const detail = await call(
      'GET',
      `/api/operator/v1/charge-points/${ids['catalog']}`,
      tokens['manager'],
    );
    expect(detail.status).toBe(200);
    expect(detail.body.catalog_model_code).toBe('RHDC120K-YJ-EU');
    const free = await call(
      'GET',
      `/api/operator/v1/charge-points/${ids['free']}`,
      tokens['manager'],
    );
    expect(free.body.catalog_model_code).toBeNull();
  });

  it('đang có phiên chưa kết thúc → 409, phiên xong thì sửa được', async () => {
    const conn = (
      await q('SELECT id FROM connectors WHERE charge_point_id=$1 AND connector_no=1', [
        ids['catalog'],
      ])
    )[0].id;
    const sid = (
      await q(
        `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,
           status,cp_started_at,meter_start_wh) VALUES($1,$2,1,'QA23TAG','rfid','unattributed','active',now(),0)
         RETURNING id`,
        [conn, ids['catalog']],
      )
    )[0].id;
    const busy = await call('PUT', specs(ids['catalog']!), tokens['manager'], body({ kw: 30 }));
    expect(busy).toMatchObject({ status: 409, body: { error: 'session_in_progress' } });
    expect(await guns(ids['catalog']!)).toEqual(['1:ccs2:120', '2:ccs2:45']);
    await q('DELETE FROM sessions WHERE id=$1', [sid]);
    const ok = await call('PUT', specs(ids['catalog']!), tokens['manager'], body({ kw: 30 }));
    expect(ok.status).toBe(200);
  });

  it('preserves per-gun catalogue types on a mixed CCS2 / GB-T model', async () => {
    const model = (await q(`SELECT id FROM charge_point_models WHERE code='RHDC120K-YJ-EU'`))[0].id;
    const previous = (await q('SELECT connectors FROM charge_point_models WHERE id=$1', [model]))[0]
      .connectors;
    try {
      await q(`UPDATE charge_point_models SET connectors=$2 WHERE id=$1`, [
        model,
        JSON.stringify([
          { no: 1, type: 'ccs2', max_current_a: 200 },
          { no: 2, type: 'gbt', max_current_a: 200 },
        ]),
      ]);
      await q(
        "UPDATE connectors SET connector_type='gbt' WHERE charge_point_id=$1 AND connector_no=2",
        [ids['catalog']],
      );
      const result = await call(
        'PUT',
        specs(ids['catalog']!),
        tokens['manager'],
        body({ type: 'gbt', kw: 30 }),
      );
      expect(result.status).toBe(200);
      expect(await guns(ids['catalog']!)).toEqual(['1:ccs2:120', '2:gbt:30']);
      const invalid = await call(
        'PUT',
        specs(ids['catalog']!),
        tokens['manager'],
        body({ type: 'ccs2', kw: 30 }),
      );
      expect(invalid).toMatchObject({ status: 400, body: { error: 'model_mismatch' } });
    } finally {
      await q('UPDATE charge_point_models SET connectors=$2 WHERE id=$1', [
        model,
        JSON.stringify(previous),
      ]);
      await q(
        "UPDATE connectors SET connector_type='ccs2' WHERE charge_point_id=$1 AND connector_no=2",
        [ids['catalog']],
      );
    }
  });
  it('refuses spec edits during a pending driver start before a session exists', async () => {
    const driver = (
      await q(
        "INSERT INTO users(email,full_name,role) VALUES('pending@qa23.test','Pending','driver') RETURNING id",
      )
    )[0].id;
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      driver,
    ]);
    const model = (
      await q("INSERT INTO vehicle_models(brand,model_name) VALUES('Review','Review') RETURNING id")
    )[0].id;
    const vehicle = (
      await q(
        "INSERT INTO vehicles(plate_number,driver_id,vehicle_model_id) VALUES('QA23-INTENT',$1,$2) RETURNING id",
        [driver, model],
      )
    )[0].id;
    const gun = (
      await q('SELECT id FROM connectors WHERE charge_point_id=$1 AND connector_no=1', [
        ids['catalog'],
      ])
    )[0].id;
    const intent = (
      await q(
        `INSERT INTO driver_charge_intents(driver_id,connector_id,vehicle_id,idempotency_key,request_hash,id_tag,energy_limit_wh,reserved_vnd,state)
      VALUES($1,$2,$3,'qa23-pending','h','QA23-PENDING',1000,0,'sent') RETURNING id`,
        [driver, gun, vehicle],
      )
    )[0].id;
    try {
      const before = await guns(ids['catalog']!);
      const result = await call('PUT', specs(ids['catalog']!), tokens['manager'], body({ kw: 20 }));
      expect(result).toMatchObject({ status: 409, body: { error: 'session_in_progress' } });
      expect(await guns(ids['catalog']!)).toEqual(before);
    } finally {
      await q('DELETE FROM driver_charge_intents WHERE id=$1', [intent]);
    }
  });
  it('trụ đã ngừng (decommissioned) → 409 invalid_lifecycle', async () => {
    await q(`UPDATE charge_points SET lifecycle='decommissioned',updated_at=now() WHERE id=$1`, [
      ids['free'],
    ]);
    const r = await call(
      'PUT',
      specs(ids['free']!),
      tokens['manager'],
      body({ kw: 40, type: 'chademo' }),
    );
    expect(r).toMatchObject({ status: 409, body: { error: 'invalid_lifecycle' } });
    await q(`UPDATE charge_points SET lifecycle='in_service',updated_at=now() WHERE id=$1`, [
      ids['free'],
    ]);
  });
});
