/**
 * QA-25 — Admin (bên nhập trụ Ruihua về bán) dựng trạm cho đơn vị vận hành, trên Postgres + HTTP thật:
 *   GET|POST /api/admin/v1/sites, POST /api/admin/v1/sites/{id}/charge-points  (admin-sites.ts →
 *   ChargePointOnboardingService.provisionSite)
 *
 * Chứng minh: chỉ admin; tạo site + N trụ theo model trong một transaction (serial `{model}-{nnnnn}`);
 * WF-05 phương án A: trụ chỉ `registered` (chưa mật khẩu, mã in, súng), đơn vị thấy ở "Chờ kích hoạt"
 * chứ không ở danh sách trụ, kích hoạt ở màn 19 mới có mã in `PM-{prefix}-{tỉnh}-{nnnn}`, súng theo
 * danh mục và mật khẩu một lần (khớp bản băm, không ở log); mọi lỗi (trùng mã site, model lạ, đơn vị không có / bị khoá, thân sai) không để lại
 * dòng nào.
 *
 * Cần DATABASE_URL (DB test riêng — schema bị drop); thiếu thì skip.
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { SignJWT } from 'jose';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import {
  hashChargePointPassword,
  verifyChargePointPassword,
} from '../src/stations/charge-point-credential.js';
import { ChargePointOnboardingService } from '../src/stations/charge-point-onboarding.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'qa25', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'qa25d', audience: 'app' };
const SITES = '/api/admin/v1/sites';
const addPath = (id: string) => `/api/admin/v1/sites/${id}/charge-points`;
const credentialPath = (id: string) => `/api/operator/v1/charge-points/${id}/credential`;

describeDb('QA-25 Admin dựng trạm và trụ theo model', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const logs: string[] = [];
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
    return { status: r.status, headers: r.headers, text, body: text ? JSON.parse(text) : null };
  }
  beforeAll(async () => {
    const keep = (m: unknown) => void logs.push(String(m));
    Logger.overrideLogger({ log: keep, warn: keep, error: keep });
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    for (const op of ['A', 'B']) {
      ids[`op${op}`] = (
        await q(
          `INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id::text AS id`,
          [`040000000${op === 'A' ? 1 : 2}`, `Operator ${op}`],
        )
      )[0].id;
      ids[`site${op}`] = (
        await q(
          `INSERT INTO sites(site_code,operator_id,site_name,address,latitude,longitude)
           VALUES($1,$2,$3,'x',10.7,106.7) RETURNING id::text AS id`,
          [`HCM-QA25-${op}`, ids[`op${op}`], `Tram ${op}`],
        )
      )[0].id;
    }
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staffa', 'operator_staff'],
      ['techa', 'operator_staff'],
      ['staffb', 'operator_staff'],
      ['driver', 'driver'],
    ] as const) {
      ids[key] = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash)
           VALUES($1,$2,$3,$4) RETURNING id::text AS id`,
          [`${key}@qa25.test`, key, role, hash],
        )
      )[0].id;
    }
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    for (const [key, op, staffRole] of [
      ['staffa', 'A', 'manager'],
      ['techa', 'A', 'technician'],
      ['staffb', 'B', 'manager'],
    ] as const)
      await q('INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,$3)', [
        ids[key],
        ids[`op${op}`],
        staffRole,
      ]);

    // T209 (BR-P58): one site per Operator account; techa (no route here uses it) stays unassigned.
    await q(
      `WITH staff AS (UPDATE operator_staff SET site_id=$2 WHERE user_id=$1 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
      [ids['staffa'], ids['siteA']],
    );
    await q(
      `WITH staff AS (UPDATE operator_staff SET site_id=$2 WHERE user_id=$1 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
      [ids['staffb'], ids['siteB']],
    );
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      ocppPort: 0,
      consolePort: 0,
      ocppPublicUrl: 'ws://127.0.0.1:19644/ocpp',
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    // No CONSOLE_ACTOR_*: the JWT routes must not depend on it.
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
    for (const key of ['admin', 'staffa', 'techa', 'staffb']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@qa25.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as any).access_token;
    }
    const now = Math.floor(Date.now() / 1000);
    tokens['driver'] = await new SignJWT({ role: 'driver' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(ids['driver']!)
      .setIssuer(DRIVER.issuer)
      .setAudience(DRIVER.audience)
      .setIssuedAt(now)
      .setExpirationTime(now + 600)
      .sign(DRIVER.secret);
  });

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  const createBody = (over: Record<string, unknown> = {}) => ({
    operator_id: Number(ids['opA']),
    site_code: 'HCM-TD-25',
    site_name: 'Trạm Thủ Đức QA25',
    address: '1 Võ Văn Ngân, Thủ Đức',
    latitude: 10.85,
    longitude: 106.77,
    charge_points: [
      { model_code: 'RHDC120K-D1', count: 2 },
      { model_code: 'RHDC60K-YJ-EU', count: 1 },
    ],
    ...over,
  });
  const counts = async () =>
    (
      await q(
        `SELECT (SELECT count(*) FROM sites)::int AS sites,(SELECT count(*) FROM charge_points)::int AS cps`,
      )
    )[0];

  it('401 without a token, 403 for operator staff and drivers', async () => {
    expect((await call('POST', SITES, undefined, createBody())).status).toBe(401);
    expect((await call('GET', SITES)).status).toBe(401);
    for (const who of ['staffa', 'driver']) {
      expect((await call('POST', SITES, tokens[who], createBody())).status).toBe(403);
      expect((await call('GET', SITES, tokens[who])).status).toBe(403);
    }
    expect(await counts()).toEqual({ sites: 2, cps: 0 });
  });

  let siteId = '';
  const created: any[] = [];

  it('tạo site + 3 trụ theo model: serial theo model, trụ chỉ `registered` (chưa mật khẩu, mã in, súng)', async () => {
    const r = await call('POST', SITES, tokens['admin'], createBody());
    expect(r.status).toBe(201);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.body.created).toBe(true);
    expect(r.body.site).toMatchObject({
      site_code: 'HCM-TD-25',
      site_name: 'Trạm Thủ Đức QA25',
      operator_id: ids['opA'],
      operator_name: 'Operator A',
      latitude: 10.85,
      longitude: 106.77,
      charge_points: 3,
      awaiting_connection: 0,
      in_service: 0,
      models: [
        { model_code: 'RHDC120K-D1', count: 2 },
        { model_code: 'RHDC60K-YJ-EU', count: 1 },
      ],
    });
    siteId = r.body.site.site_id;
    const cps = r.body.charge_points;
    created.push(...cps);
    // WF-05 phương án A: Admin chỉ đăng ký; đơn vị kích hoạt ở màn 19.
    expect(cps.map((c: any) => [c.serial_number, c.model_code, c.lifecycle])).toEqual([
      ['RHDC120K-D1-00001', 'RHDC120K-D1', 'registered'],
      ['RHDC120K-D1-00002', 'RHDC120K-D1', 'registered'],
      ['RHDC60K-YJ-EU-00001', 'RHDC60K-YJ-EU', 'registered'],
    ]);
    for (const c of cps)
      expect(Object.keys(c).sort()).toEqual([
        'charge_point_id',
        'lifecycle',
        'model_code',
        'serial_number',
      ]);

    const rows = await q(
      `SELECT cp.id::text AS id,cp.site_id::text AS site_id,cp.model,cp.rated_power_kw::text AS kw,
         cp.lifecycle,cp.display_code,cp.basic_auth_password_hash AS hash,
         (SELECT count(*)::int FROM connectors c WHERE c.charge_point_id=cp.id) AS guns,
         (SELECT string_agg(h.event::text,',' ORDER BY h.id) FROM charge_point_lifecycle_events h
            WHERE h.charge_point_id=cp.id) AS events
       FROM charge_points cp ORDER BY cp.id`,
    );
    expect(rows.map((x) => [x.id, x.site_id, x.model, x.kw, x.lifecycle])).toEqual([
      [cps[0].charge_point_id, siteId, 'RHDC120K-D1', '120.00', 'registered'],
      [cps[1].charge_point_id, siteId, 'RHDC120K-D1', '120.00', 'registered'],
      [cps[2].charge_point_id, siteId, 'RHDC60K-YJ-EU', '60.00', 'registered'],
    ]);
    for (const x of rows) {
      expect(x).toMatchObject({ display_code: null, hash: null, guns: 0, events: 'REGISTER' });
    }
  });

  it('thêm trụ vào site có sẵn: số serial chạy tiếp, trụ `registered`', async () => {
    const r = await call('POST', addPath(siteId), tokens['admin'], {
      charge_points: [{ model_code: 'RHDC120K-D1', count: 1 }],
    });
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(false);
    expect(r.body.site).toMatchObject({ charge_points: 4, awaiting_connection: 0 });
    expect(r.body.charge_points.map((c: any) => [c.serial_number, c.lifecycle])).toEqual([
      ['RHDC120K-D1-00003', 'registered'],
    ]);
  });

  it('đơn vị nhận trụ ở "Chờ kích hoạt", không ở danh sách; kích hoạt mới có mã in, súng, mật khẩu', async () => {
    // T209 (BR-P58): the Admin gives the new site to Operator A's account (it held HCM-QA25-A).
    const moved = await call('PATCH', `/api/admin/v1/users/${ids['staffa']}`, tokens['admin'], {
      site_id: siteId,
    });
    expect(moved.status).toBe(200);
    const LIST = '/api/operator/v1/charge-points';
    // Chưa kích hoạt: không ở danh sách trụ (trừ khi lọc "Đã đăng ký"), có ở "Chờ kích hoạt".
    const before = await call('GET', LIST, tokens['staffa']);
    expect(before.status).toBe(200);
    expect(before.body.total).toBe(0);
    // Trang tổng quan: trụ chưa kích hoạt không tính vào tổng / mất kết nối.
    const home = await call('GET', '/api/operator/v1/summary', tokens['staffa']);
    expect(home.status).toBe(200);
    expect(home.body.charge_points).toMatchObject({ total: 0, offline: 0 });
    expect(home.body.charge_points.by_lifecycle).toEqual({ registered: 4 });
    const asked = await call('GET', `${LIST}?lifecycle=registered`, tokens['staffa']);
    expect(asked.body.total).toBe(4);
    const pending = await call('GET', `${LIST}/unassigned`, tokens['staffa']);
    expect(pending.status).toBe(200);
    expect(pending.body.items.map((c: any) => c.serial_number).sort()).toEqual([
      'RHDC120K-D1-00001',
      'RHDC120K-D1-00002',
      'RHDC120K-D1-00003',
      'RHDC60K-YJ-EU-00001',
    ]);
    const other = await call('GET', `${LIST}/unassigned`, tokens['staffb']);
    expect(other.text).not.toContain('RHDC120K-D1-00001');

    // Đơn vị khác không kích hoạt được.
    const activate = (id: string, who: string) =>
      call('POST', `${LIST}/${id}/activate`, tokens[who], {});
    expect((await activate(created[0].charge_point_id, 'staffb')).status).toBe(404);

    const a = await activate(created[0].charge_point_id, 'staffa');
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({
      display_code: 'PM-D1-HCM-0001',
      lifecycle: 'awaiting_connection',
      identity: 'RHDC120K-D1-00001',
      ocpp_url: 'ws://127.0.0.1:19644/ocpp/RHDC120K-D1-00001',
    });
    const yj = await activate(created[2].charge_point_id, 'staffa');
    expect(yj.body.display_code).toBe('PM-YJ-HCM-0002');
    const rows = await q(
      `SELECT cp.id::text AS id,cp.basic_auth_password_hash AS hash,
         (SELECT json_agg(json_build_object('no',c.connector_no,'type',c.connector_type,'kw',c.max_power_kw::float8,'status',c.status) ORDER BY c.connector_no)
            FROM connectors c WHERE c.charge_point_id=cp.id) AS guns,
         (SELECT h.actor_user_id::text FROM charge_point_lifecycle_events h
            WHERE h.charge_point_id=cp.id AND h.event='ACTIVATE') AS activated_by
       FROM charge_points cp WHERE cp.id IN ($1,$2) ORDER BY cp.id`,
      [created[0].charge_point_id, created[2].charge_point_id],
    );
    expect(await verifyChargePointPassword(a.body.password, rows[0].hash)).toBe(true);
    expect(await verifyChargePointPassword(yj.body.password, rows[1].hash)).toBe(true);
    expect(rows[1].guns).toEqual([
      { no: 1, type: 'ccs2', kw: 60, status: 'Unavailable' },
      { no: 2, type: 'ccs2', kw: 60, status: 'Unavailable' },
    ]);
    // Người kích hoạt là nhân sự của đơn vị, không phải Admin.
    expect(rows.map((x) => x.activated_by)).toEqual([ids['staffa'], ids['staffa']]);
    // Mật khẩu không nằm trong log hay danh sách trạm.
    expect(logs.join('\n')).not.toContain(a.body.password);
    expect((await call('GET', SITES, tokens['admin'])).text).not.toContain(a.body.password);

    // Đã kích hoạt: vào danh sách trụ; cấp lại được mật khẩu (trụ chưa từng kết nối).
    const after = await call('GET', LIST, tokens['staffa']);
    expect(after.body.items.map((c: any) => c.display_code).sort()).toEqual([
      'PM-D1-HCM-0001',
      'PM-YJ-HCM-0002',
    ]);
    const home2 = await call('GET', '/api/operator/v1/summary', tokens['staffa']);
    expect(home2.body.charge_points).toMatchObject({ total: 2, offline: 2 });
    const re = await call('POST', credentialPath(created[0].charge_point_id), tokens['staffa'], {});
    expect(re.status).toBe(200);
    expect(re.body.password).not.toBe(a.body.password);
    expect(
      (await call('POST', credentialPath(created[0].charge_point_id), tokens['staffb'], {})).status,
    ).toBe(404);
  });

  it('lỗi: không tạo gì cả khi bất kỳ phần nào sai', async () => {
    const before = await counts();
    const cases: [unknown, number, string][] = [
      [createBody(), 409, 'site_code_exists'],
      [
        createBody({
          site_code: 'HCM-TD-26',
          charge_points: [{ model_code: 'KHONG-CO', count: 1 }],
        }),
        400,
        'unknown_model',
      ],
      [createBody({ site_code: 'HCM-TD-26', operator_id: 999999 }), 404, 'operator_not_found'],
      [createBody({ site_code: 'hcm-td-26' }), 400, 'invalid_input'],
      [createBody({ site_code: 'HCM-TD-26', latitude: 10, longitude: null }), 400, 'invalid_input'],
      [
        createBody({
          site_code: 'HCM-TD-26',
          charge_points: [{ model_code: 'RHDC120K-D1', count: 21 }],
        }),
        400,
        'invalid_input',
      ],
      [createBody({ site_code: 'HCM-TD-26', rated_power_kw: 50 }), 400, 'invalid_input'],
    ];
    for (const [body, status, error] of cases) {
      const r = await call('POST', SITES, tokens['admin'], body);
      expect([r.status, r.body.error]).toEqual([status, error]);
    }
    const missing = await call('POST', addPath('999999'), tokens['admin'], {
      charge_points: [{ model_code: 'RHDC120K-D1', count: 1 }],
    });
    expect([missing.status, missing.body.error]).toEqual([404, 'site_not_found']);
    expect(
      (await call('POST', addPath(siteId), tokens['admin'], { charge_points: [] })).status,
    ).toBe(400);
    await q(`UPDATE operators SET status='suspended',updated_at=now() WHERE id=$1`, [ids['opB']]);
    const r = await call(
      'POST',
      SITES,
      tokens['admin'],
      createBody({ site_code: 'HCM-TD-27', operator_id: Number(ids['opB']) }),
    );
    expect([r.status, r.body.error]).toEqual([409, 'operator_not_active']);
    await q(`UPDATE operators SET status='active',updated_at=now() WHERE id=$1`, [ids['opB']]);
    expect(await counts()).toEqual(before);
  });

  it('tạo site chưa có trụ; danh sách lọc theo đơn vị; query lạ → 400', async () => {
    const r = await call('POST', SITES, tokens['admin'], {
      operator_id: Number(ids['opA']),
      site_code: 'DN-HC-01',
      site_name: 'Trạm Hải Châu',
    });
    expect(r.status).toBe(201);
    expect(r.body.charge_points).toEqual([]);
    expect(r.body.site).toMatchObject({ charge_points: 0, models: [], latitude: null });
    const a = await call('GET', `${SITES}?operator_id=${ids['opA']}`, tokens['admin']);
    expect(a.body.items.map((s: any) => s.site_code)).toEqual([
      'DN-HC-01',
      'HCM-TD-25',
      'HCM-QA25-A',
    ]);
    const b = await call('GET', `${SITES}?operator_id=${ids['opB']}`, tokens['admin']);
    expect(b.body.items.map((s: any) => s.site_code)).toEqual(['HCM-QA25-B']);
    expect((await call('GET', `${SITES}?operator=1`, tokens['admin'])).status).toBe(400);
    expect((await call('GET', `${SITES}?operator_id=x`, tokens['admin'])).status).toBe(400);
    expect((await call('PUT', SITES, tokens['admin'], {})).status).toBe(405);
  });

  // T207 — PATCH /api/admin/v1/sites/{id}: Admin sửa trạm, không đổi site_code (BR-P53, UC-ADM-11).
  const sitePath = (id: string) => `/api/admin/v1/sites/${id}`;

  it('TC-F14-09 401 without a token, 403 for operator staff and drivers; nothing changes', async () => {
    const before = await q('SELECT site_name,updated_at FROM sites WHERE id=$1', [siteId]);
    expect((await call('PATCH', sitePath(siteId), undefined, { site_name: 'X' })).status).toBe(401);
    for (const who of ['staffa', 'techa', 'driver'])
      expect((await call('PATCH', sitePath(siteId), tokens[who], { site_name: 'X' })).status).toBe(
        403,
      );
    expect(await q('SELECT site_name,updated_at FROM sites WHERE id=$1', [siteId])).toEqual(before);
  });

  it('TC-F14-09 200: Admin edits name, address, coordinates; site code and charge points stay', async () => {
    const cpsBefore = await q(
      'SELECT id,display_code,site_id,lifecycle FROM charge_points WHERE site_id=$1 ORDER BY id',
      [siteId],
    );
    const [{ updated_at: before }] = await q('SELECT updated_at FROM sites WHERE id=$1', [siteId]);
    logs.length = 0;
    const r = await call('PATCH', sitePath(siteId), tokens['admin'], {
      site_name: '  Trạm Thủ Đức (đã sửa)  ',
      address: '2 Võ Văn Ngân, Thủ Đức',
      latitude: 10.851,
      longitude: 106.772,
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.body).toMatchObject({
      site_id: siteId,
      site_code: 'HCM-TD-25',
      site_name: 'Trạm Thủ Đức (đã sửa)',
      address: '2 Võ Văn Ngân, Thủ Đức',
      latitude: 10.851,
      longitude: 106.772,
      operator_id: ids['opA'],
      charge_points: cpsBefore.length,
    });
    const list = await call('GET', SITES, tokens['admin']);
    expect(list.body.items.find((s: any) => s.site_id === siteId)).toEqual(r.body);
    const [{ updated_at: after }] = await q('SELECT updated_at FROM sites WHERE id=$1', [siteId]);
    expect(new Date(after).getTime()).toBeGreaterThan(new Date(before).getTime());
    expect(
      await q(
        'SELECT id,display_code,site_id,lifecycle FROM charge_points WHERE site_id=$1 ORDER BY id',
        [siteId],
      ),
    ).toEqual(cpsBefore);
    expect(logs.some((l) => l.includes(`site updated: HCM-TD-25 by admin ${ids['admin']}`))).toBe(
      true,
    );

    // A subset is enough; null clears the address and both coordinates together.
    const clear = await call('PATCH', sitePath(siteId), tokens['admin'], {
      address: null,
      latitude: null,
      longitude: null,
    });
    expect(clear.status).toBe(200);
    expect(clear.body).toMatchObject({
      site_name: 'Trạm Thủ Đức (đã sửa)',
      address: null,
      latitude: null,
      longitude: null,
    });
  });

  it('TC-F14-09 400: site_code sent, empty body, unknown field, bad value or any query; nothing changes', async () => {
    const snapshot = () => q('SELECT * FROM sites WHERE id=$1', [siteId]);
    const before = await snapshot();
    const code = await call('PATCH', sitePath(siteId), tokens['admin'], {
      site_code: 'HCM-TD-99',
      site_name: 'Y',
    });
    expect([code.status, code.body.error, code.body.detail]).toEqual([
      400,
      'invalid_input',
      'site_code cannot be changed',
    ]);
    for (const body of [
      {},
      { operator_id: Number(ids['opB']) },
      { charge_points: [] },
      { nope: 1 },
      { site_name: '' },
      { site_name: 'x'.repeat(121) },
      { address: 'x'.repeat(301) },
      { latitude: 10.8 },
      { latitude: 91, longitude: 106 },
      { latitude: '10.8', longitude: '106.7' },
      { vinfast_only: 'yes' },
    ]) {
      const r = await call('PATCH', sitePath(siteId), tokens['admin'], body);
      expect([JSON.stringify(body), r.status, r.body.error]).toEqual([
        JSON.stringify(body),
        400,
        'invalid_input',
      ]);
    }
    const query = await call('PATCH', `${sitePath(siteId)}?x=1`, tokens['admin'], {
      site_name: 'Z',
    });
    expect(query.status).toBe(400);
    expect(await snapshot()).toEqual(before);
  });

  it('TC-F14-09 404 unknown site; 405 for other methods', async () => {
    const r = await call('PATCH', sitePath('999999'), tokens['admin'], { site_name: 'Không có' });
    expect([r.status, r.body.error]).toEqual([404, 'site_not_found']);
    // T224: GET reads one site (the station page); other methods are 405.
    const put = await call('PUT', sitePath(siteId), tokens['admin'], { site_name: 'X' });
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('GET, PATCH, OPTIONS');
  });
});
