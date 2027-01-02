/**
 * T224 — trạm Hoạt động / Tạm ngừng, qua HTTP thật (ConsoleServer) và Postgres, trên fixture doanh
 * thu T108a (Operator A: trạm A1 có phiên `active` ở trụ A1, trạm A2 trụ A3; Operator B: trạm B1):
 *   staff A → trạm A1   staff B → trạm B1   staff A2 → chưa giao trạm
 * Route: POST /api/{admin|operator}/v1/sites/{id}/suspend|resume, GET …/status-events, GET …/faults,
 * GET /api/admin/v1/sites (lọc + phân trang ở server), GET /api/admin/v1/sites/{id}.
 * Mỗi route: thành công, 400, 401, 403 sai vai trò, 404 ngoài phạm vi.
 * Trạm tạm ngừng chặn trụ mới: kích hoạt, đăng ký có site, đổi site, thêm theo lô → 409 site_suspended.
 * Needs DATABASE_URL; resets its schema.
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
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { buildRevenueFixture } from './helpers/revenue-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t224-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't224', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 't224d', audience: 'app' };

describeDb('T224 site status: suspend / resume, history, faults, admin site list', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  let ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
  }
  const admin = (id: string | undefined, what: string) => `/api/admin/v1/sites/${id}/${what}`;
  const op = (id: string | undefined, what: string) => `/api/operator/v1/sites/${id}/${what}`;
  const statusOf = async (id: string | undefined) =>
    (await q('SELECT status::text AS s FROM sites WHERE id=$1', [id]))[0].s;
  const eventCount = async () =>
    (await q('SELECT count(*)::int AS n FROM site_status_events'))[0].n;

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    ids = (await buildRevenueFixture(db, await hashChargePointPassword(PASSWORD))).ids;
    await q(
      `WITH staff AS (UPDATE operator_staff SET site_id=$2 WHERE user_id=$1 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
      [ids['staffA'], ids['siteA1']],
    );
    await q(
      `WITH staff AS (UPDATE operator_staff SET site_id=$2 WHERE user_id=$1 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
      [ids['staffB'], ids['siteB1']],
    );
    await q("UPDATE sites SET site_name='Trạm Thủ Đức',updated_at=now() WHERE id=$1", [
      ids['siteB1'],
    ]);
    // Faults of site A2 (charge point A3) on 01/12 and 03/12 Vietnam time; one of site A1.
    for (const [key, cp, status, at] of [
      ['f1', 'A3', 'resolved', '2026-11-30T17:30:00Z'], // 01/12 00:30 VN
      ['f2', 'A3', 'raised', '2026-12-02T18:00:00Z'], // 03/12 01:00 VN
      ['f3', 'A3', 'acknowledged', '2026-12-03T02:00:00Z'], // 03/12 09:00 VN
      ['f4', 'A1', 'raised', '2026-12-03T02:00:00Z'],
    ] as const)
      ids[key] = (
        await q(
          `INSERT INTO fault_events(charge_point_id,connector_id,source,error_code,status,raised_at,acknowledged_at,resolved_at)
           VALUES($1,CASE WHEN $4 THEN $5::bigint END,'ocpp','GroundFailure',$2::fault_event_status,$3::timestamptz,
             CASE WHEN $2::fault_event_status<>'raised' THEN $3::timestamptz END,
             CASE WHEN $2::fault_event_status='resolved' THEN $3::timestamptz + interval '1 hour' END)
           RETURNING id::text AS id`,
          // Two open faults on charge point A3: one on the whole charge point, one on gun 1.
          [ids[`cp${cp}`], status, at, key === 'f3', ids['connA3']],
        )
      )[0].id;

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      ocppPort: 0,
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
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
    for (const key of ['admin', 'staffA', 'staffB', 'staffA2']) {
      const r = await call('POST', '/api/auth/v1/login', undefined, {
        email: `${key.toLowerCase()}@fe16.test`,
        password: PASSWORD,
      });
      tokens[key] = r.body.access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  describe('POST …/suspend | …/resume', () => {
    it('Admin suspends a site without sessions, then resumes it; charge points keep their lifecycle', async () => {
      const lifecycles = await q(
        'SELECT id,lifecycle::text FROM charge_points WHERE site_id=$1 ORDER BY id',
        [ids['siteA2']],
      );
      const s = await call('POST', admin(ids['siteA2'], 'suspend'), tokens['admin'], {
        reason: '  Bảo trì lưới điện  ',
      });
      expect(s.status).toBe(200);
      expect(s.body).toMatchObject({
        site_id: ids['siteA2'],
        status: 'suspended',
        event: {
          from_status: 'active',
          to_status: 'suspended',
          actor_user_id: ids['admin'],
          actor_email: 'admin@fe16.test',
          reason: 'Bảo trì lưới điện',
        },
      });
      expect(await statusOf(ids['siteA2'])).toBe('suspended');
      expect(
        await q('SELECT id,lifecycle::text FROM charge_points WHERE site_id=$1 ORDER BY id', [
          ids['siteA2'],
        ]),
      ).toEqual(lifecycles);
      const r = await call('POST', admin(ids['siteA2'], 'resume'), tokens['admin'], {
        reason: 'Xong bảo trì',
      });
      expect([r.status, r.body.status, r.body.event.from_status]).toEqual([
        200,
        'active',
        'suspended',
      ]);
      expect(await statusOf(ids['siteA2'])).toBe('active');
    });

    it('409 when already in the target state: suspend twice, resume while active; nothing written', async () => {
      const resume = await call('POST', admin(ids['siteA2'], 'resume'), tokens['admin'], {
        reason: 'x',
      });
      expect([resume.status, resume.body.error]).toEqual([409, 'site_already_active']);
      await call('POST', admin(ids['siteA2'], 'suspend'), tokens['admin'], { reason: 'Lần 1' });
      const before = await eventCount();
      const again = await call('POST', admin(ids['siteA2'], 'suspend'), tokens['admin'], {
        reason: 'Lần 2',
      });
      expect([again.status, again.body.error]).toEqual([409, 'site_already_suspended']);
      expect(await eventCount()).toBe(before);
      await call('POST', admin(ids['siteA2'], 'resume'), tokens['admin'], { reason: 'Mở lại' });
    });

    it('TC-F24-02 409 site_has_running_session while a session runs; suspended once it stops', async () => {
      const before = await eventCount();
      const r = await call('POST', admin(ids['siteA1'], 'suspend'), tokens['admin'], {
        reason: 'Bảo trì',
      });
      expect([r.status, r.body.error, r.body.running_sessions]).toEqual([
        409,
        'site_has_running_session',
        1,
      ]);
      expect(await statusOf(ids['siteA1'])).toBe('active');
      expect(await eventCount()).toBe(before);
      // Every running status is refused on the Operator route: active, pending, paused, stopping too.
      for (const status of ['active', 'pending', 'paused', 'stopping', 'orphaned']) {
        await q('UPDATE sessions SET status=$2,updated_at=now() WHERE id=$1', [
          ids['A.active'],
          status,
        ]);
        const again = await call('POST', op(ids['siteA1'], 'suspend'), tokens['staffA'], {
          reason: 'Bảo trì',
        });
        expect([status, again.status, again.body.error]).toEqual([
          status,
          409,
          'site_has_running_session',
        ]);
      }
      expect(await statusOf(ids['siteA1'])).toBe('active');
      expect(await eventCount()).toBe(before);
      await q(
        "UPDATE sessions SET status='closed',received_stopped_at=now(),cp_stopped_at=now(),updated_at=now() WHERE id=$1",
        [ids['A.active']],
      );
      const ok = await call('POST', op(ids['siteA1'], 'suspend'), tokens['staffA'], {
        reason: 'Bảo trì',
      });
      expect(ok.status).toBe(200);
      await call('POST', op(ids['siteA1'], 'resume'), tokens['staffA'], { reason: 'Xong' });
    });

    it('409 site_has_running_session while a driver start is pending (no session yet)', async () => {
      const model = (
        await q("INSERT INTO vehicle_models(brand,model_name) VALUES('VF','VF8') RETURNING id")
      )[0].id;
      const vehicle = (
        await q(
          "INSERT INTO vehicles(plate_number,driver_id,vehicle_model_id) VALUES('51A-22401',$1,$2) RETURNING id",
          [ids['driver'], model],
        )
      )[0].id;
      const intent = (
        await q(
          `INSERT INTO driver_charge_intents(driver_id,connector_id,vehicle_id,idempotency_key,request_hash,
             id_tag,energy_limit_wh,reserved_vnd,state)
           VALUES($1,$2,$3,'t224','h','T224INTENT',1000,0,'accepted') RETURNING id`,
          [ids['driver'], ids['connB1'], vehicle],
        )
      )[0].id;
      const r = await call('POST', op(ids['siteB1'], 'suspend'), tokens['staffB'], {
        reason: 'Bảo trì',
      });
      expect([r.status, r.body.error]).toEqual([409, 'site_has_running_session']);
      await q("UPDATE driver_charge_intents SET state='released' WHERE id=$1", [intent]);
    });

    it('Operator suspends and resumes its own site; the actor is the token user', async () => {
      const s = await call('POST', op(ids['siteB1'], 'suspend'), tokens['staffB'], {
        reason: 'Mất điện',
      });
      expect([s.status, s.body.event.actor_user_id]).toEqual([200, ids['staffB']]);
      const r = await call('POST', op(ids['siteB1'], 'resume'), tokens['staffB'], {
        reason: 'Có điện lại',
      });
      expect([r.status, r.body.status]).toEqual([200, 'active']);
    });

    it('400 when the reason is missing, empty, blank, too long, not a string, or with another field', async () => {
      const before = await eventCount();
      for (const body of [
        {},
        { reason: '' },
        { reason: '   ' },
        { reason: 'x'.repeat(501) },
        { reason: 5 },
        { reason: 'ok', actor_user_id: ids['staffA'] },
      ]) {
        const a = await call('POST', admin(ids['siteA2'], 'suspend'), tokens['admin'], body);
        expect([JSON.stringify(body), a.status, a.body.error]).toEqual([
          JSON.stringify(body),
          400,
          'invalid_input',
        ]);
        const o = await call('POST', op(ids['siteA1'], 'suspend'), tokens['staffA'], body);
        expect(o.status).toBe(400);
      }
      expect(await eventCount()).toBe(before);
      expect(await statusOf(ids['siteA2'])).toBe('active');
    });

    it('401 without a token, 403 for the wrong role or a staff without a site', async () => {
      for (const path of [admin(ids['siteA2'], 'suspend'), op(ids['siteA1'], 'resume')])
        expect((await call('POST', path, undefined, { reason: 'x' })).status).toBe(401);
      expect(
        (await call('POST', admin(ids['siteA1'], 'suspend'), tokens['staffA'], { reason: 'x' }))
          .status,
      ).toBe(403);
      expect(
        (await call('POST', op(ids['siteA1'], 'suspend'), tokens['admin'], { reason: 'x' })).status,
      ).toBe(403);
      const noSite = await call('POST', op(ids['siteA1'], 'suspend'), tokens['staffA2'], {
        reason: 'x',
      });
      expect([noSite.status, noSite.body.error]).toEqual([403, 'site_not_assigned']);
    });

    it('404 out of scope: another site for an Operator, an unknown site for the Admin', async () => {
      for (const site of [ids['siteA2'], ids['siteB1'], '999999']) {
        const r = await call('POST', op(site, 'suspend'), tokens['staffA'], { reason: 'x' });
        expect([r.status, r.body.error]).toEqual([404, 'site_not_found']);
      }
      const a = await call('POST', admin('999999', 'resume'), tokens['admin'], { reason: 'x' });
      expect([a.status, a.body.error]).toEqual([404, 'site_not_found']);
      expect(await statusOf(ids['siteA2'])).toBe('active');
      // GET on an action path is 405.
      expect((await call('GET', admin(ids['siteA2'], 'suspend'), tokens['admin'])).status).toBe(
        405,
      );
    });
  });

  describe('GET …/status-events', () => {
    it('newest first, with actor and reason; same rows for the Admin and the site Operator', async () => {
      const a = await call('GET', admin(ids['siteB1'], 'status-events'), tokens['admin']);
      expect(a.status).toBe(200);
      expect(a.body.items.map((e: any) => [e.from_status, e.to_status, e.reason])).toEqual([
        ['suspended', 'active', 'Có điện lại'],
        ['active', 'suspended', 'Mất điện'],
      ]);
      expect(a.body.items[0]).toMatchObject({
        actor_user_id: ids['staffB'],
        actor_email: 'staffb@fe16.test',
      });
      const o = await call('GET', op(ids['siteB1'], 'status-events'), tokens['staffB']);
      expect(o.body).toEqual(a.body);
      const none = await call('GET', admin(ids['siteA2'], 'status-events'), tokens['admin']);
      expect(none.body.items.length).toBeGreaterThan(0);
    });

    it('400 with a query, 401, 403, 404', async () => {
      expect(
        (await call('GET', `${admin(ids['siteB1'], 'status-events')}?x=1`, tokens['admin'])).status,
      ).toBe(400);
      expect((await call('GET', admin(ids['siteB1'], 'status-events'))).status).toBe(401);
      expect(
        (await call('GET', admin(ids['siteB1'], 'status-events'), tokens['staffB'])).status,
      ).toBe(403);
      expect((await call('GET', op(ids['siteB1'], 'status-events'), tokens['staffA'])).status).toBe(
        404,
      );
      expect((await call('GET', admin('999999', 'status-events'), tokens['admin'])).status).toBe(
        404,
      );
    });
  });

  describe('GET …/faults', () => {
    it('every fault of the site, newest first; status and Vietnam day filters; paging', async () => {
      const all = await call('GET', admin(ids['siteA2'], 'faults'), tokens['admin']);
      expect(all.status).toBe(200);
      expect(all.body.items.map((f: any) => f.id)).toEqual([ids['f3'], ids['f2'], ids['f1']]);
      expect(all.body).toMatchObject({ total: 3, page: 1, page_size: 50 });
      expect(all.body.items[0]).toMatchObject({
        charge_point_id: ids['cpA3'],
        charge_point_serial: 'FE16-A3',
        kind: 'faulted',
        severity: expect.any(String),
        status: 'acknowledged',
      });
      const open = await call(
        'GET',
        `${admin(ids['siteA2'], 'faults')}?status=open`,
        tokens['admin'],
      );
      expect(open.body.items.map((f: any) => f.id)).toEqual([ids['f3'], ids['f2']]);
      // 03/12 VN starts at 02/12 17:00Z: f2 (18:00Z) is on 03/12, f1 on 01/12.
      const day = await call(
        'GET',
        `${admin(ids['siteA2'], 'faults')}?from=2026-12-03&to=2026-12-03`,
        tokens['admin'],
      );
      expect(day.body.items.map((f: any) => f.id)).toEqual([ids['f3'], ids['f2']]);
      const first = await call(
        'GET',
        `${admin(ids['siteA2'], 'faults')}?from=2026-12-01&to=2026-12-01`,
        tokens['admin'],
      );
      expect(first.body.items.map((f: any) => f.id)).toEqual([ids['f1']]);
      const page2 = await call(
        'GET',
        `${admin(ids['siteA2'], 'faults')}?page=2&page_size=2`,
        tokens['admin'],
      );
      expect([page2.body.total, page2.body.items.map((f: any) => f.id)]).toEqual([3, [ids['f1']]]);
      const own = await call('GET', op(ids['siteA1'], 'faults'), tokens['staffA']);
      expect(own.body.items.map((f: any) => f.id)).toEqual([ids['f4']]);
    });

    it('400 bad query, 401, 403, 404', async () => {
      for (const s of [
        'status=closed',
        'from=2026-12-32',
        'from=2026-02-31',
        'to=2026-04-31',
        'from=0000-01-01',
        'to=0000-12-31',
        'from=2026-12-03&to=2026-12-01',
        'x=1',
      ])
        expect(
          (await call('GET', `${admin(ids['siteA2'], 'faults')}?${s}`, tokens['admin'])).status,
        ).toBe(400);
      const badDate = await call(
        'GET',
        `${op(ids['siteA1'], 'faults')}?from=0000-01-01`,
        tokens['staffA'],
      );
      expect(badDate.status).toBe(400);
      expect((await call('GET', op(ids['siteA1'], 'faults'))).status).toBe(401);
      expect((await call('GET', op(ids['siteA1'], 'faults'), tokens['admin'])).status).toBe(403);
      expect((await call('GET', op(ids['siteA2'], 'faults'), tokens['staffA'])).status).toBe(404);
      expect(
        (await call('GET', `${op(ids['siteA2'], 'faults')}?from=0000-01-01`, tokens['staffA']))
          .status,
      ).toBe(404);
      expect((await call('GET', admin('999999', 'faults'), tokens['admin'])).status).toBe(404);
    });
  });

  describe('GET /api/admin/v1/sites (server filters) and GET …/sites/{id}', () => {
    const list = async (search: string) => {
      const r = await call('GET', `/api/admin/v1/sites${search}`, tokens['admin']);
      expect(r.status).toBe(200);
      return r.body;
    };

    it('q without marks, status, has_operator, paging and total', async () => {
      await call('POST', admin(ids['siteA2'], 'suspend'), tokens['admin'], { reason: 'Đóng' });
      const all = await list('');
      expect(all).toMatchObject({ total: 3, page: 1, page_size: 50 });
      expect(all.items.find((s: any) => s.site_id === ids['siteA2'])).toMatchObject({
        status: 'suspended',
        has_operator: false,
      });
      expect((await list('?q=thu%20duc')).items.map((s: any) => s.site_id)).toEqual([
        ids['siteB1'],
      ]);
      expect((await list('?q=FE16-SITEA')).total).toBe(2);
      expect((await list('?status=suspended')).items.map((s: any) => s.site_id)).toEqual([
        ids['siteA2'],
      ]);
      expect((await list('?status=active')).total).toBe(2);
      expect((await list('?has_operator=true')).items.map((s: any) => s.site_id).sort()).toEqual(
        [ids['siteA1'], ids['siteB1']].sort(),
      );
      expect((await list('?has_operator=false&status=suspended')).total).toBe(1);
      const p = await list('?page=2&page_size=2');
      expect([p.total, p.items.length, p.page, p.page_size]).toEqual([3, 1, 2, 2]);
      expect((await list(`?operator_id=${ids['opB']}`)).total).toBe(1);
      await call('POST', admin(ids['siteA2'], 'resume'), tokens['admin'], { reason: 'Mở' });
    });

    it('400 for unknown or malformed parameters (vinfast_only is no filter)', async () => {
      for (const s of [
        'vinfast_only=true',
        'status=closed',
        'has_operator=yes',
        'page=0',
        'page_size=501',
        `q=${'x'.repeat(101)}`,
        'q=a&q=b',
      ])
        expect((await call('GET', `/api/admin/v1/sites?${s}`, tokens['admin'])).status).toBe(400);
    });

    it('GET …/sites/{id}: the list row; 401, 403, 404', async () => {
      const one = await call('GET', `/api/admin/v1/sites/${ids['siteB1']}`, tokens['admin']);
      expect(one.status).toBe(200);
      expect((await list('')).items.find((s: any) => s.site_id === ids['siteB1'])).toEqual(
        one.body,
      );
      expect((await call('GET', `/api/admin/v1/sites/${ids['siteB1']}`)).status).toBe(401);
      expect(
        (await call('GET', `/api/admin/v1/sites/${ids['siteB1']}`, tokens['staffB'])).status,
      ).toBe(403);
      const missing = await call('GET', '/api/admin/v1/sites/999999', tokens['admin']);
      expect([missing.status, missing.body.error]).toEqual([404, 'site_not_found']);
      expect(
        (await call('GET', `/api/admin/v1/sites/${ids['siteB1']}?x=1`, tokens['admin'])).status,
      ).toBe(400);
    });

    it('the Operator site list carries the status', async () => {
      const r = await call('GET', '/api/operator/v1/sites', tokens['staffB']);
      expect(r.body.items[0]).toMatchObject({ id: ids['siteB1'], status: 'active' });
    });
  });

  describe('a suspended site takes no new charge points (409 site_suspended)', () => {
    const REGISTER = '/api/admin/v1/charge-points';
    const MODEL = 'RHDC120K-D1';
    const cpCount = async () => (await q('SELECT count(*)::int AS n FROM charge_points'))[0].n;
    const connectorCount = async () => (await q('SELECT count(*)::int AS n FROM connectors'))[0].n;
    const cpRow = async (id: string) =>
      (
        await q(
          'SELECT site_id::text AS site_id,lifecycle::text AS lifecycle FROM charge_points WHERE id=$1',
          [id],
        )
      )[0];
    let onA1 = '';
    let onA2 = '';

    beforeAll(async () => {
      // Registered while both sites are active.
      for (const [serial, site] of [
        ['T224C-A1', 'siteA1'],
        ['T224C-A2', 'siteA2'],
      ] as const) {
        const r = await call('POST', REGISTER, tokens['admin'], {
          serial_number: serial,
          model_code: MODEL,
          site_id: Number(ids[site]),
        });
        expect(r.status).toBe(201);
        if (site === 'siteA1') onA1 = r.body.id;
        else onA2 = r.body.id;
      }
      const s = await call('POST', admin(ids['siteA1'], 'suspend'), tokens['admin'], {
        reason: 'Bảo trì T224C',
      });
      expect(s.status).toBe(200);
    });

    it('activate on a suspended site: 409, the charge point stays registered without guns', async () => {
      const [cps, guns] = [await cpCount(), await connectorCount()];
      const r = await call(
        'POST',
        `/api/operator/v1/charge-points/${onA1}/activate`,
        tokens['staffA'],
        {},
      );
      expect([r.status, r.body.error]).toEqual([409, 'site_suspended']);
      expect(r.body.detail).toEqual(expect.any(String));
      expect(await cpRow(onA1)).toEqual({ site_id: ids['siteA1'], lifecycle: 'registered' });
      expect([await cpCount(), await connectorCount()]).toEqual([cps, guns]);
    });

    it('register with a suspended site: 409, no row', async () => {
      const before = await cpCount();
      const r = await call('POST', REGISTER, tokens['admin'], {
        serial_number: 'T224C-NEW',
        model_code: MODEL,
        site_id: Number(ids['siteA1']),
      });
      expect([r.status, r.body.error]).toEqual([409, 'site_suspended']);
      expect(await cpCount()).toBe(before);
      expect(await q("SELECT 1 FROM charge_points WHERE serial_number='T224C-NEW'")).toEqual([]);
    });

    it('PATCH a registered charge point to a suspended site: 409, site unchanged', async () => {
      const r = await call('PATCH', `/api/admin/v1/charge-points/${onA2}`, tokens['admin'], {
        site_id: Number(ids['siteA1']),
      });
      expect([r.status, r.body.error]).toEqual([409, 'site_suspended']);
      expect(await cpRow(onA2)).toEqual({ site_id: ids['siteA2'], lifecycle: 'registered' });
    });

    it('batch add to a suspended site: 409, nothing created', async () => {
      const [cps, guns] = [await cpCount(), await connectorCount()];
      const r = await call('POST', admin(ids['siteA1'], 'charge-points'), tokens['admin'], {
        charge_points: [{ model_code: MODEL, count: 2 }],
      });
      expect([r.status, r.body.error]).toEqual([409, 'site_suspended']);
      expect([await cpCount(), await connectorCount()]).toEqual([cps, guns]);
    });

    it('after resume: activate and batch add succeed', async () => {
      const r = await call('POST', admin(ids['siteA1'], 'resume'), tokens['admin'], {
        reason: 'Xong bảo trì T224C',
      });
      expect(r.status).toBe(200);
      const a = await call(
        'POST',
        `/api/operator/v1/charge-points/${onA1}/activate`,
        tokens['staffA'],
        {},
      );
      expect([a.status, a.body.lifecycle]).toEqual([201, 'awaiting_connection']);
      const before = await cpCount();
      const b = await call('POST', admin(ids['siteA1'], 'charge-points'), tokens['admin'], {
        charge_points: [{ model_code: MODEL, count: 1 }],
      });
      expect(b.status).toBe(201);
      expect(await cpCount()).toBe(before + 1);
      const p = await call('PATCH', `/api/admin/v1/charge-points/${onA2}`, tokens['admin'], {
        site_id: Number(ids['siteA1']),
      });
      expect(p.status).toBe(200);
    });
  });
});
