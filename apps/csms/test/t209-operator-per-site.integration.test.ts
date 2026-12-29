/**
 * T209 (BR-P58, decision of Ân 01/12/2026): one Operator account per site. Over real HTTP
 * (ConsoleServer) and Postgres, on the T108a revenue fixture (Operator A has sites A1 and A2):
 *   staff A  → site A1 (charge points A1, A2)   staff B → site B1   staff A2 → no site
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
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { SessionReviewService } from '../src/sessions/session-review.service.js';
import { UnattributedSessionService } from '../src/sessions/unattributed-session.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { FaultService } from '../src/stations/faults/fault.service.js';
import type { ScheduledTask, Scheduler } from '../src/common/scheduler.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { buildRevenueFixture } from './helpers/revenue-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t209-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't209', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };

class ManualScheduler implements Scheduler {
  schedule(_delayMs: number, _fn: () => void): ScheduledTask {
    return { cancel: () => undefined };
  }
}

describeDb('T209 one Operator account per site (BR-P58)', () => {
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
  async function login(email: string) {
    const r = await call('POST', '/api/auth/v1/login', undefined, { email, password: PASSWORD });
    return r.body.access_token as string;
  }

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
    // A session in review and an open fault at site A2 (charge point A3), one fault at site A1.
    ids['A2.review'] = String(
      (
        await q(
          `INSERT INTO sessions(charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
             status,cp_started_at,received_started_at,cp_stopped_at,received_stopped_at,
             meter_start_wh,meter_stop_wh,energy_wh)
           VALUES($1,$2,1,'T209-R','rfid','unattributed','review','2026-11-02T00:00:00Z',
             '2026-11-02T00:00:00Z','2026-11-02T01:00:00Z','2026-11-02T01:00:00Z',0,500,500)
           RETURNING id`,
          [ids['cpA3'], ids['connA3']],
        )
      )[0].id,
    );
    for (const cp of ['A1', 'A3'])
      ids[`fault${cp}`] = String(
        (
          await q(
            `INSERT INTO fault_events(charge_point_id,source,error_code,status,raised_at)
             VALUES($1,'ocpp','GroundFailure','raised',now()) RETURNING id`,
            [ids[`cp${cp}`]],
          )
        )[0].id,
      );

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    const registry = new ConnectionRegistry(db);
    const policy: ChargePolicy = {
      minimumStartVnd: 50000,
      cutoffReserveVnd: 10000,
      pointsExpiryMonths: 12,
      commandTimeoutMs: 150,
      stationStaleAfterMs: 600000,
    };
    const settlement = new ChargeSettlementService(
      db,
      new CreditLedgerService(db),
      new LoyaltyService(policy),
      policy,
    );
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(
        db,
        registry,
        new FaultService(db, config, new ManualScheduler()),
        new SessionReviewService(db, settlement),
        new UnattributedSessionService(db, settlement),
      ),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['staffA', 'staffB', 'staffA2'])
      tokens[key] = await login(`${key.toLowerCase()}@fe16.test`);
    tokens['admin'] = await login('admin@fe16.test');
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('TC-BRP58-01 staff A sees only site A (sites, charge points, sessions)', async () => {
    const sites = await call('GET', '/api/operator/v1/sites', tokens['staffA']);
    expect(sites.status).toBe(200);
    expect(sites.body.items.map((s: any) => s.id)).toEqual([ids['siteA1']]);
    expect(sites.body.total).toBe(1);

    const cps = await call('GET', '/api/operator/v1/charge-points', tokens['staffA']);
    expect(cps.status).toBe(200);
    expect(cps.body.items.map((c: any) => c.id).sort()).toEqual([ids['cpA1'], ids['cpA2']].sort());

    const review = await call('GET', '/api/operator/v1/sessions?queue=review', tokens['staffA']);
    expect(review.status).toBe(200);
    const seen = review.body.items.map((s: any) => s.session_id);
    expect(seen).toContain(ids['A.review']);
    expect(seen).not.toContain(ids['A2.review']);

    const faults = await call('GET', '/api/operator/v1/faults', tokens['staffA']);
    expect(faults.status).toBe(200);
    const faultIds = faults.body.items.map((f: any) => f.id);
    expect(faultIds).toContain(ids['faultA1']);
    expect(faultIds).not.toContain(ids['faultA3']);
  });

  it('TC-BRP58-02 staff A calling a charge point / session / fault of site B gets 404', async () => {
    // Site A2 is another site of the same Operator: before T209 staff A could reach it.
    const detail = await call(
      'GET',
      `/api/operator/v1/charge-points/${ids['cpA3']}`,
      tokens['staffA'],
    );
    expect(detail.status).toBe(404);
    const metrics = await call(
      'GET',
      `/api/operator/v1/charge-points/${ids['cpA3']}/metrics`,
      tokens['staffA'],
    );
    expect(metrics.status).toBe(404);
    const resolve = await call(
      'POST',
      `/api/operator/v1/sessions/${ids['A2.review']}/resolve`,
      tokens['staffA'],
      { resolution: 'accept_cp', note: 'T209 check' },
    );
    expect(resolve.status).toBe(404);
    const ack = await call(
      'POST',
      `/api/operator/v1/faults/${ids['faultA3']}/acknowledge`,
      tokens['staffA'],
    );
    expect(ack.status).toBe(404);
    // QA-29 report reject: a waiting driver report on site A2 is not staff A's.
    const driver = (
      await q(
        "INSERT INTO users(email,full_name,role) VALUES('drv@t209.test','D','driver') RETURNING id::text AS id",
      )
    )[0].id;
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t',now())", [
      driver,
    ]);
    const report = (
      await q(
        `INSERT INTO fault_reports(driver_id,connector_id,description) VALUES($1,$2,'T209')
         RETURNING id::text AS id`,
        [driver, ids['connA3']],
      )
    )[0].id;
    const reject = await call(
      'POST',
      `/api/operator/v1/fault-reports/${report}/reject`,
      tokens['staffA'],
    );
    expect(reject.status).toBe(404);
    const reset = await call(
      'POST',
      `/api/operator/v1/charge-points/${ids['cpA3']}/commands/reset`,
      tokens['staffA'],
      { type: 'Soft' },
    );
    expect(reset.status).toBe(404);
    // A site_id parameter of another site → 404.
    const revenue = await call(
      'GET',
      `/api/operator/v1/revenue?from=2026-11-01&to=2026-11-30&site_id=${ids['siteA2']}`,
      tokens['staffA'],
    );
    expect(revenue.status).toBe(404);
  });

  it('TC-BRP58-03 staff A revenue counts only site A', async () => {
    const r = await call(
      'GET',
      '/api/operator/v1/revenue?from=2026-11-01&to=2026-11-30&group_by=charge_point',
      tokens['staffA'],
    );
    expect(r.status).toBe(200);
    // Site A1 = charge points A1 + A2: billed 10 000 + 20 000 + 30 000 + 40 000 (A2), 5 000 Wh;
    // unattributed: unknown card 700 Wh + free vend 300 Wh. Site A2 (A3) is left out.
    expect(r.body.totals).toEqual({
      csms_billed_session_count: 4,
      csms_billed_energy_wh: 5000,
      csms_billed_revenue_vnd: 100000,
      unattributed_session_count: 2,
      unattributed_energy_wh: 1000,
    });
    expect(r.body.rows.map((x: any) => x.key).sort()).toEqual([ids['cpA1'], ids['cpA2']].sort());
  });

  it('TC-BRP58-04 Admin creating a second staff for site A gets 409 site_has_operator', async () => {
    const body = {
      email: 'second@t209.test',
      full_name: 'Second A1',
      role: 'operator_staff',
      staff_role: 'technician',
      site_id: ids['siteA1'],
      initial_password: randomBytes(12).toString('hex'),
    };
    const r = await call('POST', '/api/admin/v1/users', tokens['admin'], body);
    expect([r.status, r.body.error]).toEqual([409, 'site_has_operator']);
    const missing = await call('POST', '/api/admin/v1/users', tokens['admin'], {
      ...body,
      site_id: '999999',
    });
    expect([missing.status, missing.body.error]).toEqual([404, 'site_not_found']);
    const { site_id: _s, ...noSite } = body;
    expect((await call('POST', '/api/admin/v1/users', tokens['admin'], noSite)).status).toBe(400);

    // Site A2 is free: created there, the account belongs to the site's Operator.
    const ok = await call('POST', '/api/admin/v1/users', tokens['admin'], {
      ...body,
      site_id: ids['siteA2'],
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      operator: { id: ids['opA'] },
      site_id: ids['siteA2'],
      site_code: 'FE16-siteA2',
    });
    // PATCH moves staff A2 to site A1 → 409; clearing is fine.
    const move = await call('PATCH', `/api/admin/v1/users/${ok.body.id}`, tokens['admin'], {
      site_id: ids['siteA1'],
    });
    expect([move.status, move.body.error]).toEqual([409, 'site_has_operator']);
    const clear = await call('PATCH', `/api/admin/v1/users/${ok.body.id}`, tokens['admin'], {
      site_id: null,
    });
    expect([clear.status, clear.body.site_id, clear.body.site_code]).toEqual([200, null, null]);
    const list = await call('GET', '/api/admin/v1/users?role=operator_staff', tokens['admin']);
    const staffA = list.body.items.find((u: any) => u.id === ids['staffA']);
    expect(staffA).toMatchObject({ site_id: ids['siteA1'], site_code: 'FE16-siteA1' });
  });

  it('TC-BRP58-05 staff without a site gets 403 site_not_assigned (except /me)', async () => {
    for (const path of [
      '/api/operator/v1/sites',
      '/api/operator/v1/charge-points',
      '/api/operator/v1/sessions?queue=review',
      '/api/operator/v1/faults',
      '/api/operator/v1/revenue?from=2026-11-01&to=2026-11-30',
      '/api/operator/v1/charge-points/unassigned',
      '/api/operator/v1/tariffs',
    ]) {
      const r = await call('GET', path, tokens['staffA2']);
      expect([path, r.status, r.body.error]).toEqual([path, 403, 'site_not_assigned']);
    }
    const me = await call('GET', '/api/operator/v1/me', tokens['staffA2']);
    expect(me.status).toBe(200);
    expect(me.body.site_id).toBeNull();
    const meA = await call('GET', '/api/operator/v1/me', tokens['staffA']);
    expect(meA.body).toMatchObject({ site_id: ids['siteA1'], site_code: 'FE16-siteA1' });
  });

  it('TC-BRP58-06 Operator edits only its own site tariff (default refused, other site 404), Admin edits the default', async () => {
    const schedule = {
      effective_from: '2099-01-01',
      periods: [
        { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 3000 },
        { band: 'normal', time_start: '06:00', time_end: '18:00', price_per_kwh_vnd: 4000 },
        { band: 'peak', time_start: '18:00', time_end: '24:00', price_per_kwh_vnd: 5000 },
      ],
    };
    // The Operator default is the Admin's: without its own site_id the account's PUT is refused.
    const op = await call('PUT', '/api/operator/v1/tariffs', tokens['staffA'], schedule);
    expect([op.status, op.body.error]).toEqual([400, 'site_id_required']);
    // QA-29 site schedule (site overrides the Operator default): staff A writes site A1 only.
    const sibling = `/api/operator/v1/tariffs?site_id=${ids['siteA2']}`;
    expect((await call('PUT', sibling, tokens['staffA'], schedule)).status).toBe(404);
    expect((await call('GET', sibling, tokens['staffA'])).status).toBe(404);
    const own = `/api/operator/v1/tariffs?site_id=${ids['siteA1']}`;
    const ownPut = await call('PUT', own, tokens['staffA'], schedule);
    // The site schedule starts in 2099, so today the site still uses the Operator default.
    expect([ownPut.status, ownPut.body.source]).toEqual([200, 'operator']);
    expect(ownPut.body.upcoming.map((s: any) => s.effective_from)).toContain('2099-01-01');
    // Only site A1 got the schedule; the Operator default is untouched.
    expect(
      (
        await q('SELECT DISTINCT site_id::text AS s FROM tariff_periods WHERE effective_from=$1', [
          '2099-01-01',
        ])
      ).map((r: any) => r.s),
    ).toEqual([ids['siteA1']]);
    await q('DELETE FROM tariff_periods WHERE site_id=$1', [ids['siteA1']]);
    const promo = await call('POST', '/api/operator/v1/promotions', tokens['staffA'], {});
    expect(promo.status).toBe(403);
    expect((await call('GET', '/api/operator/v1/tariffs', tokens['staffA'])).status).toBe(200);
    expect((await call('GET', '/api/operator/v1/promotions', tokens['staffA'])).status).toBe(200);

    const admin = await call(
      'PUT',
      `/api/admin/v1/operators/${ids['opA']}/tariffs`,
      tokens['admin'],
      schedule,
    );
    expect(admin.status).toBe(200);
    const view = await call(
      'GET',
      `/api/admin/v1/operators/${ids['opA']}/tariffs`,
      tokens['admin'],
    );
    expect(view.body.upcoming.map((s: any) => s.effective_from)).toContain('2099-01-01');
    // Staff of Operator A read the schedule the Admin wrote.
    const staffView = await call('GET', '/api/operator/v1/tariffs', tokens['staffA']);
    expect(staffView.body.upcoming.map((s: any) => s.effective_from)).toContain('2099-01-01');
    const unknown = await call(
      'PUT',
      '/api/admin/v1/operators/999999/tariffs',
      tokens['admin'],
      schedule,
    );
    expect([unknown.status, unknown.body.error]).toEqual([404, 'operator_not_found']);
    expect(
      (
        await call(
          'PUT',
          `/api/admin/v1/operators/${ids['opA']}/tariffs`,
          tokens['staffA'],
          schedule,
        )
      ).status,
    ).toBe(403);
  });
});
