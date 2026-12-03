/**
 * QA-25 — Admin (bên nhập trụ Ruihua về bán) dựng trạm cho đơn vị vận hành, trên Postgres + HTTP thật:
 *   GET|POST /api/admin/v1/sites, POST /api/admin/v1/sites/{id}/charge-points  (admin-sites.ts →
 *   ChargePointOnboardingService.provisionSite)
 *
 * Chứng minh: chỉ admin; tạo site + N trụ theo model trong một transaction (serial `{model}-{nnnnn}`,
 * mã in `PM-{prefix}-{tỉnh}-{nnnn}`, súng theo danh mục, `awaiting_connection`); mật khẩu từng trụ
 * khớp bản băm, chỉ có trong response tạo (không ở log, danh sách); đơn vị khách thấy trụ và cấp lại
 * được mật khẩu; mọi lỗi (trùng mã site, model lạ, đơn vị không có / bị khoá, thân sai) không để lại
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
    await q('UPDATE operator_staff SET site_id=$2 WHERE user_id=$1', [ids['staffa'], ids['siteA']]);
    await q('UPDATE operator_staff SET site_id=$2 WHERE user_id=$1', [ids['staffb'], ids['siteB']]);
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

  it('tạo site + 3 trụ theo model: serial, mã in, súng theo danh mục, mật khẩu một lần', async () => {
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
      awaiting_connection: 3,
      in_service: 0,
      models: [
        { model_code: 'RHDC120K-D1', count: 2 },
        { model_code: 'RHDC60K-YJ-EU', count: 1 },
      ],
    });
    siteId = r.body.site.site_id;
    const cps = r.body.charge_points;
    created.push(...cps);
    expect(cps.map((c: any) => [c.serial_number, c.display_code, c.lifecycle])).toEqual([
      ['RHDC120K-D1-00001', 'PM-D1-HCM-0001', 'awaiting_connection'],
      ['RHDC120K-D1-00002', 'PM-D1-HCM-0002', 'awaiting_connection'],
      ['RHDC60K-YJ-EU-00001', 'PM-YJ-HCM-0003', 'awaiting_connection'],
    ]);
    expect(cps[0].ocpp_url).toBe('ws://127.0.0.1:19644/ocpp/RHDC120K-D1-00001');
    expect(cps[0].identity).toBe('RHDC120K-D1-00001');
    expect(cps.every((c: any) => !('simulator_pending' in c))).toBe(true);

    const rows = await q(
      `SELECT cp.id::text AS id,cp.site_id::text AS site_id,cp.model,cp.rated_power_kw::text AS kw,
         cp.basic_auth_password_hash AS hash,
         (SELECT json_agg(json_build_object('no',c.connector_no,'type',c.connector_type,'kw',c.max_power_kw::float8,'status',c.status) ORDER BY c.connector_no)
            FROM connectors c WHERE c.charge_point_id=cp.id) AS guns
       FROM charge_points cp ORDER BY cp.id`,
    );
    expect(rows.map((x) => [x.site_id, x.model, x.kw])).toEqual([
      [siteId, 'RHDC120K-D1', '120.00'],
      [siteId, 'RHDC120K-D1', '120.00'],
      [siteId, 'RHDC60K-YJ-EU', '60.00'],
    ]);
    expect(rows[2].guns).toEqual([
      { no: 1, type: 'ccs2', kw: 60, status: 'Unavailable' },
      { no: 2, type: 'ccs2', kw: 60, status: 'Unavailable' },
    ]);
    for (const [i, c] of cps.entries()) {
      expect(c.charge_point_id).toBe(rows[i].id);
      expect(await verifyChargePointPassword(c.password, rows[i].hash)).toBe(true);
    }
    expect(new Set(cps.map((c: any) => c.password)).size).toBe(3);
    // Mật khẩu không nằm trong log hay danh sách.
    for (const c of cps) expect(logs.join('\n')).not.toContain(c.password);
    const list = await call('GET', SITES, tokens['admin']);
    for (const c of cps) expect(list.text).not.toContain(c.password);
  });

  it('thêm trụ vào site có sẵn: số serial và mã in chạy tiếp', async () => {
    const r = await call('POST', addPath(siteId), tokens['admin'], {
      charge_points: [{ model_code: 'RHDC120K-D1', count: 1 }],
    });
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(false);
    expect(r.body.site).toMatchObject({ charge_points: 4, awaiting_connection: 4 });
    expect(r.body.charge_points.map((c: any) => [c.serial_number, c.display_code])).toEqual([
      ['RHDC120K-D1-00003', 'PM-D1-HCM-0004'],
    ]);
  });

  it('đơn vị nhận trụ: thấy trong danh sách trụ của mình và cấp lại được mật khẩu', async () => {
    // T209 (BR-P58): the Admin gives the new site to Operator A's account (it held HCM-QA25-A).
    const moved = await call('PATCH', `/api/admin/v1/users/${ids['staffa']}`, tokens['admin'], {
      site_id: siteId,
    });
    expect(moved.status).toBe(200);
    const mine = await call('GET', '/api/operator/v1/charge-points', tokens['staffa']);
    expect(mine.status).toBe(200);
    expect(mine.text).toContain('PM-D1-HCM-0001');
    const other = await call('GET', '/api/operator/v1/charge-points', tokens['staffb']);
    expect(other.text).not.toContain('PM-D1-HCM-0001');
    const re = await call('POST', credentialPath(created[0].charge_point_id), tokens['staffa'], {});
    expect(re.status).toBe(200);
    expect(re.body.password).not.toBe(created[0].password);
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
