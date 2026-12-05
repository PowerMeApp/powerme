/**
 * Fault statistics routes for the home pages over real HTTP (ConsoleServer) and Postgres:
 *   GET /api/operator/v1/faults/stats?from=&to=
 *   GET /api/admin/v1/faults/stats?from=&to=&operator_id=
 * Vietnam days, severity from the error code, kinds, resolved count and mean time to resolve, top
 * charge points, Operator scope (BR-P16) and parameters. Needs DATABASE_URL; resets its schema.
 * Operators, stations, charge points and accounts: helpers/revenue-fixture.ts.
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
import { FaultService } from '../src/stations/faults/fault.service.js';
import { assignStaffSites } from './helpers/staff-sites.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { buildRevenueFixture } from './helpers/revenue-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'fe16', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb16', audience: 'app' };
const NOV = 'from=2026-11-01&to=2026-11-30';

describeDb('Fault statistics routes (home page charts; BR-P16)', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  let ids: Record<string, string>;
  const tokens: Record<string, string> = {};
  async function call(path: string, token?: string) {
    const r = await fetch(`${base}/api${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return { status: r.status, body: (await r.json()) as any };
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    ids = (await buildRevenueFixture(db, await hashChargePointPassword(PASSWORD))).ids;
    const fault = (
      cp: string,
      source: 'ocpp' | 'driver_report',
      code: string | null,
      raisedAt: string,
      resolvedAfterS: number | null,
    ) =>
      db.$client.query(
        `INSERT INTO fault_events(charge_point_id,source,error_code,status,raised_at,resolved_at)
         VALUES($1,$2,$3,$4,$5::timestamptz,$5::timestamptz + make_interval(secs => $6::int))`,
        [
          ids[`cp${cp}`],
          source,
          code,
          resolvedAfterS === null ? 'raised' : 'resolved',
          raisedAt,
          resolvedAfterS,
        ],
      );
    // 04/11 23:30 in Vietnam (still the 4th), critical, resolved after 1 h.
    await fault('A1', 'ocpp', 'GroundFailure', '2026-11-04T16:30:00Z', 3600);
    // 05/11 00:30 in Vietnam: the next day, major, still open.
    await fault('A1', 'ocpp', 'HighTemperature', '2026-11-04T17:30:00Z', null);
    // Offline alert (major), resolved after 30 min.
    await fault('A2', 'ocpp', 'Offline', '2026-11-05T03:00:00Z', 1800);
    // Driver report without a code → OtherError (minor).
    await fault('A3', 'driver_report', null, '2026-11-10T03:00:00Z', null);
    // 31/10 23:59 in Vietnam: before the period.
    await fault('A1', 'ocpp', 'EVCommunicationError', '2026-10-31T16:59:00Z', 60);
    // Operator B.
    await fault('B1', 'ocpp', 'GroundFailure', '2026-11-06T03:00:00Z', null);

    // T209 (BR-P58): every Operator account needs its one site.
    await assignStaffSites(db.$client);
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry, new FaultService(db, config)),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staffa', 'staffb']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@fe16.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as any).access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('401 without a token, 403 on the other surface', async () => {
    expect((await call(`/operator/v1/faults/stats?${NOV}`)).status).toBe(401);
    expect((await call(`/admin/v1/faults/stats?${NOV}`, tokens['staffa'])).status).toBe(403);
    expect((await call(`/operator/v1/faults/stats?${NOV}`, tokens['admin'])).status).toBe(403);
  });

  it('operator: only its own site charge points, by Vietnam day, severity and kind', async () => {
    const { status, body } = await call(`/operator/v1/faults/stats?${NOV}`, tokens['staffa']);
    expect(status).toBe(200);
    // T209 (BR-P58): staff A works on site A1 (A1, A2); the driver report on A3 (site A2) is left out.
    expect(body.totals).toEqual({
      raised: 3,
      resolved: 2,
      by_severity: { critical: 1, major: 2, minor: 0, none: 0 },
      by_kind: { faulted: 2, offline: 1, driver_report: 0 },
      mean_time_to_resolve_s: 2700,
    });
    expect(body.days).toEqual([
      { day: '2026-11-04', critical: 1, major: 0, minor: 0, none: 0, total: 1 },
      { day: '2026-11-05', critical: 0, major: 2, minor: 0, none: 0, total: 2 },
    ]);
    expect(body.top_charge_points.map((c: any) => [c.serial_number, c.count])).toEqual([
      ['FE16-A1', 2],
      ['FE16-A2', 1],
    ]);
    expect(body.top_charge_points[0].charge_point_id).toBe(ids['cpA1']);

    const b = await call(`/operator/v1/faults/stats?${NOV}`, tokens['staffb']);
    expect(b.body.totals.raised).toBe(1);
    expect(b.body.top_charge_points.map((c: any) => c.serial_number)).toEqual(['FE16-B1']);
  });

  it('admin: every Operator, or one with operator_id', async () => {
    const all = await call(`/admin/v1/faults/stats?${NOV}`, tokens['admin']);
    expect(all.status).toBe(200);
    expect(all.body.totals.raised).toBe(5);
    expect(all.body.totals.by_severity.critical).toBe(2);
    const b = await call(
      `/admin/v1/faults/stats?${NOV}&operator_id=${ids['opB']}`,
      tokens['admin'],
    );
    expect(b.body.totals.raised).toBe(1);
    const oct = await call(`/admin/v1/faults/stats?from=2026-10-01&to=2026-10-31`, tokens['admin']);
    expect(oct.body.totals).toMatchObject({ raised: 1, resolved: 1, mean_time_to_resolve_s: 60 });
  });

  it('an empty period has zero totals and no days', async () => {
    const { body } = await call(
      `/operator/v1/faults/stats?from=2026-12-01&to=2026-12-31`,
      tokens['staffa'],
    );
    expect(body.totals.raised).toBe(0);
    expect(body.totals.mean_time_to_resolve_s).toBeNull();
    expect(body.days).toEqual([]);
    expect(body.top_charge_points).toEqual([]);
  });

  it('400 on bad parameters', async () => {
    const bad = async (q: string, surface = 'operator', who = 'staffa') =>
      (await call(`/${surface}/v1/faults/stats?${q}`, tokens[who])).body.error;
    expect(await bad('from=2026-11-01')).toBe('invalid_input');
    expect(await bad('from=2026-11-31&to=2026-12-01')).toBe('invalid_input');
    expect(await bad('from=2026-11-30&to=2026-11-01')).toBe('invalid_period');
    expect(await bad('from=2025-01-01&to=2026-11-01')).toBe('invalid_period');
    expect(await bad(`${NOV}&operator_id=${ids['opB']}`)).toBe('invalid_input');
    expect(await bad(`${NOV}&operator_id=abc`, 'admin', 'admin')).toBe('invalid_input');
  });

  // T226: the Admin charge point page shows closed faults too (status=all), over every Operator.
  describe('GET /api/admin/v1/faults (T226, list only)', () => {
    it('lists every Operator, filters by charge point and keeps resolved faults', async () => {
      const all = await call('/admin/v1/faults?status=all', tokens['admin']);
      expect(all.status).toBe(200);
      expect(all.body.total).toBe(6);
      const a1 = await call(
        `/admin/v1/faults?status=all&charge_point_id=${ids['cpA1']}`,
        tokens['admin'],
      );
      expect(a1.body.total).toBe(3);
      expect(a1.body.items.map((f: any) => f.status).sort()).toEqual([
        'raised',
        'resolved',
        'resolved',
      ]);
      expect(a1.body.items.every((f: any) => f.charge_point_id === ids['cpA1'])).toBe(true);
      const resolved = await call(
        `/admin/v1/faults?status=resolved&charge_point_id=${ids['cpA1']}`,
        tokens['admin'],
      );
      expect(resolved.body.total).toBe(2);
      // Operator B's fault is visible to the Admin, never to staff A.
      const b1 = await call(
        `/admin/v1/faults?status=all&charge_point_id=${ids['cpB1']}`,
        tokens['admin'],
      );
      expect(b1.body.total).toBe(1);
      // Staff A: its site's A1 (3) and A2 (1); the Operator route keeps its scope.
      const staff = await call('/operator/v1/faults?status=all', tokens['staffa']);
      expect(staff.body.total).toBe(4);
    });

    it('401 / 403, bad query 400, and no Admin action on a fault', async () => {
      expect((await call('/admin/v1/faults')).status).toBe(401);
      expect((await call('/admin/v1/faults', tokens['staffa'])).status).toBe(403);
      expect((await call('/admin/v1/faults?status=closed', tokens['admin'])).status).toBe(400);
      expect((await call('/admin/v1/faults?charge_point_id=x', tokens['admin'])).status).toBe(400);
      const fault = (await call('/admin/v1/faults?status=all', tokens['admin'])).body.items[0];
      for (const action of ['acknowledge', 'close']) {
        const r = await fetch(`${base}/api/admin/v1/faults/${fault.id}/${action}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokens['admin']}` },
        });
        expect(r.status).toBe(404);
      }
    });
  });

  describe('GET /api/admin/v1/faults/{id} (fault detail page, read-only)', () => {
    it('any Operator, no allowed_actions; staff A sees its site only; driver id for the Admin', async () => {
      const b1 = (
        await call(`/admin/v1/faults?status=all&charge_point_id=${ids['cpB1']}`, tokens['admin'])
      ).body.items[0];
      const r = await call(`/admin/v1/faults/${b1.id}`, tokens['admin']);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        id: b1.id,
        charge_point_id: ids['cpB1'],
        error_code: 'GroundFailure',
        allowed_actions: [],
        session: null,
      });
      expect(r.body.site_id).toEqual(expect.any(String));
      // The Operator route keeps its scope: another Operator's fault is 404 for staff A.
      expect((await call(`/operator/v1/faults/${b1.id}`, tokens['staffa'])).status).toBe(404);
      expect((await call(`/admin/v1/faults/${b1.id}`, tokens['staffa'])).status).toBe(403);
      expect((await call('/admin/v1/faults/999999', tokens['admin'])).status).toBe(404);
      // A driver report shows the driver id to the Admin only.
      const a3 = (
        await call(`/admin/v1/faults?status=all&charge_point_id=${ids['cpA3']}`, tokens['admin'])
      ).body.items[0];
      const [driver] = (
        await db.$client.query<{ id: string }>('SELECT user_id::text AS id FROM drivers LIMIT 1')
      ).rows;
      expect(driver).toBeDefined();
      await db.$client.query(
        `INSERT INTO fault_reports(driver_id,connector_id,description,reported_at,fault_event_id)
         SELECT $1,c.id,'Sung khong sac',now(),$2 FROM connectors c WHERE c.charge_point_id=$3 LIMIT 1`,
        [driver!.id, a3.id, ids['cpA3']],
      );
      const ra = await call(`/admin/v1/faults/${a3.id}`, tokens['admin']);
      expect(ra.body.reports[0].driver_id).toBe(driver!.id);
    });
  });

  // T226: the registry links every charge point to its page, including one registered with no site.
  describe('Admin detail of a charge point with no site (T226)', () => {
    let id = '';
    beforeAll(async () => {
      id = (
        await db.$client.query<{ id: string }>(
          `INSERT INTO charge_points(serial_number,site_id,lifecycle)
           VALUES('FE16-NOSITE',NULL,'registered') RETURNING id::text`,
        )
      ).rows[0]!.id;
    });

    it('Admin gets the page with site null; Operators and the network list never see it', async () => {
      const r = await call(`/admin/v1/charge-points/${id}/detail`, tokens['admin']);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        id,
        serial_number: 'FE16-NOSITE',
        lifecycle: 'registered',
        site: null,
        connectors: [],
        open_faults: [],
      });
      expect((await call(`/operator/v1/charge-points/${id}`, tokens['staffa'])).status).toBe(404);
      const network = await call('/admin/v1/network/charge-points?page_size=100', tokens['admin']);
      expect(network.status).toBe(200);
      expect(network.body.items.map((c: any) => c.serial_number)).not.toContain('FE16-NOSITE');
      // A charge point with a site is unchanged.
      const a1 = await call(`/admin/v1/charge-points/${ids['cpA1']}/detail`, tokens['admin']);
      expect(a1.body.site).toMatchObject({ site_code: expect.any(String) });
    });

    it('Admin Hiệu suất: metrics of any charge point, with or without a site', async () => {
      const a1 = await call(`/admin/v1/charge-points/${ids['cpA1']}/metrics`, tokens['admin']);
      expect(a1.status).toBe(200);
      expect(a1.body.items.map((r: any) => r.days)).toEqual(expect.arrayContaining([7, 30]));
      // Same numbers as the Operator route of that site.
      const staff = await call(
        `/operator/v1/charge-points/${ids['cpA1']}/metrics`,
        tokens['staffa'],
      );
      expect(a1.body).toEqual(staff.body);
      const noSite = await call(`/admin/v1/charge-points/${id}/metrics`, tokens['admin']);
      expect(noSite.status).toBe(200);
      expect(noSite.body.items).toEqual([]);
      expect((await call('/admin/v1/charge-points/999999/metrics', tokens['admin'])).status).toBe(
        404,
      );
      expect((await call(`/admin/v1/charge-points/${id}/metrics`)).status).toBe(401);
      expect((await call(`/admin/v1/charge-points/${id}/metrics`, tokens['staffa'])).status).toBe(
        403,
      );
      expect(
        (await call(`/admin/v1/charge-points/${id}/metrics?days=7`, tokens['admin'])).status,
      ).toBe(400);
    });
  });
});
