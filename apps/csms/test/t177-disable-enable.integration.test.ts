/**
 * T177 (UC-OPS-02, STM-3 #4 DISABLE / #5 ENABLE, ADR-0016 D-C): an Operator account takes a charge
 * point of its own site out of service and returns it, over the real Operator API (node:http
 * ConsoleServer, dashboard JWT) on real Postgres.
 *
 *   TC-STM3-04  in_service → disabled over HTTP
 *   TC-STM3-05  disabled → in_service over HTTP
 *   refusals    wrong state 409 invalid_transition, open session / pending start 409 session_running,
 *               another site or Operator 404, wrong role 403, bad body 400
 *   drivers     a disabled charge point is not in station search, not found by its printed code and
 *               cannot be started (app start or dashboard remote start)
 *
 * Needs DATABASE_URL (skipped without it); resets the schema of that database.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { loadChargePolicy } from '../src/sessions/charge-policy.config.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { ChargePointOnboardingService } from '../src/stations/charge-point-onboarding.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const LOGIN = randomBytes(18).toString('hex');
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't177', audience: 'dashboard' };

describeDb('T177 disable / enable a charge point (STM-3 #4 / #5)', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  async function call(
    method: string,
    path: string,
    opts: { token?: string; driver?: string; body?: unknown; key?: string } = {},
  ) {
    const headers: Record<string, string> = {};
    if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
    if (opts.driver) headers['X-Driver-Id'] = opts.driver;
    if (opts.key) headers['Idempotency-Key'] = opts.key;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
  }
  const toggle = (
    action: 'disable' | 'enable',
    cp: string,
    token: string,
    body: unknown = { reason: 'T177 test' },
  ) => call('POST', `/api/operator/v1/charge-points/${cp}/${action}`, { token, body });
  const lifecycle = async (cp: string) =>
    (await q('SELECT lifecycle FROM charge_points WHERE id=$1', [cp]))[0].lifecycle as string;
  const searchedCodes = async () =>
    (
      await call('GET', `/api/driver/v1/stations?vehicle_id=${ids['vehicle']}`, {
        driver: ids['driver'],
      })
    ).body.items.flatMap((s: any) => s.connectors.map((c: any) => c.display_code));

  async function chargePoint(key: string, site: string, lifecycleValue: string) {
    ids[key] = String(
      (
        await q(
          `INSERT INTO charge_points(serial_number,display_code,site_id,rated_power_kw,lifecycle,
             is_online,last_message_at,online_changed_at,current_epoch)
           VALUES($1,$2,$3,120,$4,true,now(),now()-interval '1 minute',1) RETURNING id`,
          [`T177-${key}`, `T177-${key}`, site, lifecycleValue],
        )
      )[0].id,
    );
    ids[`${key}.conn`] = String(
      (
        await q(
          `INSERT INTO connectors(charge_point_id,connector_no,max_power_kw,status,status_changed_at)
           VALUES($1,1,120,'Available',now()) RETURNING id`,
          [ids[key]],
        )
      )[0].id,
    );
  }
  async function staff(key: string, operator: string, site: string | null) {
    const [u] = await q(
      `INSERT INTO users(email,full_name,role,password_hash)
       VALUES($1,$2,'operator_staff',$3) RETURNING id::text AS id`,
      [`${key}@t177.test`, key, await hashChargePointPassword(LOGIN)],
    );
    await q(
      `WITH staff AS (INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
         VALUES($1,$2,'manager',$3) RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=staff.user_id,updated_at=now() FROM staff WHERE sites.id=staff.site_id`,
      [u.id, operator, site],
    );
    ids[key] = u.id;
  }
  async function login(email: string) {
    const r = await call('POST', '/api/auth/v1/login', { body: { email, password: LOGIN } });
    expect(r.status).toBe(200);
    return r.body.access_token as string;
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const [opA, opB] = await q(
      `INSERT INTO operators(tax_code,legal_name) VALUES('0100001771','T177 A'),('0100001772','T177 B')
       RETURNING id::text AS id`,
    );
    const site = async (code: string, op: string) =>
      (
        await q(
          `INSERT INTO sites(operator_id,site_code,site_name,latitude,longitude)
           VALUES($1,$2,$3,10.776,106.700) RETURNING id::text AS id`,
          [op, code, `Site ${code}`],
        )
      )[0].id as string;
    ids['siteA1'] = await site('T177-A1', opA.id);
    ids['siteA2'] = await site('T177-A2', opA.id);
    ids['siteB'] = await site('T177-B', opB.id);
    await chargePoint('cp', ids['siteA1']!, 'in_service');
    await chargePoint('waiting', ids['siteA1']!, 'awaiting_connection');
    await chargePoint('legacy', ids['siteA1']!, 'offline');
    await chargePoint('sibling', ids['siteA2']!, 'in_service');
    await chargePoint('foreign', ids['siteB']!, 'in_service');
    await staff('staffA', opA.id, ids['siteA1']!);
    await staff('staffB', opB.id, ids['siteB']!);
    const [admin] = await q(
      `INSERT INTO users(email,full_name,role,password_hash)
       VALUES('admin@t177.test','Admin','admin',$1) RETURNING id`,
      [await hashChargePointPassword(LOGIN)],
    );
    await q('INSERT INTO admins(user_id) VALUES($1)', [admin.id]);

    const [model] = await q(
      `INSERT INTO vehicle_models(brand,model_name,battery_capacity_kwh,rated_range_km,max_dc_kw)
       VALUES('T','T177',60,400,100) RETURNING id`,
    );
    const [driver] = await q(
      "INSERT INTO users(email,full_name,role) VALUES('driver@t177.test','Driver','driver') RETURNING id::text AS id",
    );
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      driver.id,
    ]);
    await q('INSERT INTO credit_accounts(driver_id,balance_vnd) VALUES($1,500000)', [driver.id]);
    ids['driver'] = driver.id;
    ids['vehicle'] = (
      await q(
        `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number)
         VALUES($1,$2,'T177-1') RETURNING id::text AS id`,
        [driver.id, model.id],
      )
    )[0].id;

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { devAuth: true },
    };
    const registry = new ConnectionRegistry(db);
    const policy = loadChargePolicy({});
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      new DriverChargingService(
        db,
        registry,
        new ChargeSettlementService(
          db,
          new CreditLedgerService(db),
          new LoyaltyService(policy),
          policy,
        ),
        policy,
      ),
      new ChargePointOnboardingService(db, config),
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    tokens['staffA'] = await login('staffA@t177.test');
    tokens['staffB'] = await login('staffB@t177.test');
    tokens['admin'] = await login('admin@t177.test');
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('TC-STM3-04 in_service → disabled over HTTP (note accepted as reason)', async () => {
    expect(await searchedCodes()).toContain('T177-cp');
    const r = await toggle('disable', ids['cp']!, tokens['staffA']!, { note: 'Thay cáp súng 1' });
    expect([r.status, r.body]).toEqual([
      200,
      {
        charge_point_id: ids['cp'],
        lifecycle: 'disabled',
        warnings: ['change_availability_timeout'],
      },
    ]);
    expect(await lifecycle(ids['cp']!)).toBe('disabled');
  });

  it('TC-STM3-04 a disabled charge point is not offered to drivers and cannot be started', async () => {
    expect(await lifecycle(ids['cp']!)).toBe('disabled');
    // Station search (UC-CHG-01) and the printed-code lookup (QR) no longer show it.
    expect(await searchedCodes()).not.toContain('T177-cp');
    const byCode = await call(
      'GET',
      `/api/driver/v1/connectors/by-code/T177-cp/1?vehicle_id=${ids['vehicle']}`,
      { driver: ids['driver'] },
    );
    expect(byCode.status).toBe(404);
    // App start (POST /charges).
    const start = await call('POST', '/api/driver/v1/charges', {
      driver: ids['driver'],
      key: `t177-${randomUUID()}`,
      body: {
        connector_id: ids['cp.conn'],
        vehicle_id: ids['vehicle'],
        mode: 'energy_kwh',
        energy_limit_wh: 10000,
      },
    });
    expect([start.status, start.body.error]).toEqual([409, 'connector_unavailable']);
    // Dashboard remote start on behalf of a driver.
    const remote = await call(
      'POST',
      `/api/operator/v1/charge-points/${ids['cp']}/commands/start`,
      {
        token: tokens['staffA'],
        body: {
          driver_id: Number(ids['driver']),
          vehicle_id: Number(ids['vehicle']),
          connector_id: Number(ids['cp.conn']),
          energy_limit_wh: 10000,
          request_id: randomUUID(),
        },
      },
    );
    expect([remote.status, remote.body.error]).toEqual([409, 'connector_unavailable']);
    expect(await q('SELECT id FROM driver_charge_intents')).toHaveLength(0);
  });

  it('TC-STM3-04 refusals: disable twice or before onboarding is 409 invalid_transition', async () => {
    const again = await toggle('disable', ids['cp']!, tokens['staffA']!);
    expect([again.status, again.body.error]).toEqual([409, 'invalid_transition']);
    const waiting = await toggle('disable', ids['waiting']!, tokens['staffA']!);
    expect([waiting.status, waiting.body.error]).toEqual([409, 'invalid_transition']);
    expect(await lifecycle(ids['waiting']!)).toBe('awaiting_connection');
  });

  it('TC-STM3-05 disabled → in_service over HTTP, drivers see it again', async () => {
    const r = await toggle('enable', ids['cp']!, tokens['staffA']!);
    expect([r.status, r.body]).toEqual([
      200,
      {
        charge_point_id: ids['cp'],
        lifecycle: 'in_service',
        warnings: ['change_availability_timeout'],
      },
    ]);
    expect(await lifecycle(ids['cp']!)).toBe('in_service');
    expect(await searchedCodes()).toContain('T177-cp');
    const again = await toggle('enable', ids['cp']!, tokens['staffA']!);
    expect([again.status, again.body.error]).toEqual([409, 'invalid_transition']);
  });

  it('TC-STM3-04 legacy lifecycle "offline" counts as in_service (policy unchanged)', async () => {
    const r = await toggle('disable', ids['legacy']!, tokens['staffA']!);
    expect([r.status, r.body.lifecycle]).toEqual([200, 'disabled']);
  });

  it('TC-STM3-04 refused while a session is open or a start is pending (409 session_running)', async () => {
    const [session] = await q(
      `INSERT INTO sessions(charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
         status,cp_started_at,received_started_at,meter_start_wh)
       VALUES($1,$2,1,'T177-OPEN','rfid','unattributed','active',now(),now(),0) RETURNING id`,
      [ids['cp'], ids['cp.conn']],
    );
    const open = await toggle('disable', ids['cp']!, tokens['staffA']!);
    expect([open.status, open.body.error]).toEqual([409, 'session_running']);
    await q('DELETE FROM sessions WHERE id=$1', [session.id]);

    const [intent] = await q(
      `INSERT INTO driver_charge_intents(driver_id,connector_id,vehicle_id,idempotency_key,
         request_hash,id_tag,energy_limit_wh,reserved_vnd,state)
       VALUES($1,$2,$3,'t177-pending','h','T177PENDING',10000,0,'sent') RETURNING id`,
      [ids['driver'], ids['cp.conn'], ids['vehicle']],
    );
    const pending = await toggle('disable', ids['cp']!, tokens['staffA']!);
    expect([pending.status, pending.body.error]).toEqual([409, 'session_running']);
    await q('DELETE FROM driver_charge_intents WHERE id=$1', [intent.id]);
    expect(await lifecycle(ids['cp']!)).toBe('in_service');
  });

  it('TC-STM3-04 another site, another Operator, wrong role and bad body are refused', async () => {
    // T209: a sibling site of the same Operator and another Operator's charge point look missing.
    for (const cp of ['sibling', 'foreign']) {
      const r = await toggle('disable', ids[cp]!, tokens['staffA']!);
      expect([cp, r.status]).toEqual([cp, 404]);
      expect(await lifecycle(ids[cp]!)).toBe('in_service');
    }
    const admin = await toggle('disable', ids['cp']!, tokens['admin']!);
    expect(admin.status).toBe(403);
    const noToken = await call('POST', `/api/operator/v1/charge-points/${ids['cp']}/disable`, {
      body: {},
    });
    expect(noToken.status).toBe(401);
    for (const body of [
      {},
      { extra: 1 },
      { note: '' },
      { note: '   ' },
      { note: 'x'.repeat(501) },
    ]) {
      const r = await toggle('disable', ids['cp']!, tokens['staffA']!, body);
      expect([JSON.stringify(body).slice(0, 20), r.status, r.body.error]).toEqual([
        JSON.stringify(body).slice(0, 20),
        400,
        'invalid_input',
      ]);
    }
    const get = await call('GET', `/api/operator/v1/charge-points/${ids['cp']}/disable`, {
      token: tokens['staffA'],
    });
    expect(get.status).toBe(405);
    expect(await lifecycle(ids['cp']!)).toBe('in_service');
  });

  it('TC-F24-03 Admin token on the Operator suspend route → 403, the gun is unchanged', async () => {
    const gun = ids['cp.conn']!;
    const read = async () =>
      (
        await q(
          `SELECT status::text,operational_status,status_changed_at,updated_at,
             (SELECT count(*)::int FROM connector_admin_events WHERE connector_id=$1) AS events,
             (SELECT count(*)::int FROM remote_commands WHERE charge_point_id=$2) AS commands
           FROM connectors WHERE id=$1`,
          [gun, ids['cp']],
        )
      )[0];
    const before = await read();
    expect(before).toMatchObject({ operational_status: 'operative', events: 0 });
    const r = await call('POST', `/api/operator/v1/connectors/${gun}/suspend`, {
      token: tokens['admin'],
      body: { reason: 'Inspection' },
    });
    expect([r.status, r.body.error]).toEqual([403, 'forbidden']);
    expect(await read()).toEqual(before);
  });

  it('T227 denies writes outside the site, on a disabled point, or during charging or a pending start', async () => {
    const suspend = (connector: string, token?: string) =>
      call('POST', `/api/operator/v1/connectors/${connector}/suspend`, {
        token,
        body: { reason: 'Inspection' },
      });
    const gun = ids['cp.conn']!;
    expect((await suspend(gun)).status).toBe(401);
    expect((await suspend(ids['sibling.conn']!, tokens['staffA'])).status).toBe(404);
    expect((await suspend(ids['legacy.conn']!, tokens['staffA'])).body.error).toBe(
      'charge_point_unavailable',
    );
    const [session] = await q(
      `INSERT INTO sessions(charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
           status,cp_started_at,received_started_at,meter_start_wh)
       VALUES($1,$2,1,'T227-TEST','rfid','unattributed','active',now(),now(),0) RETURNING id`,
      [ids['cp'], gun],
    );
    expect(await suspend(gun, tokens['staffA'])).toMatchObject({
      status: 409,
      body: { error: 'session_running' },
    });
    await q('DELETE FROM sessions WHERE id=$1', [session.id]);
    const [intent] = await q(
      `INSERT INTO driver_charge_intents(driver_id,connector_id,vehicle_id,idempotency_key,
          request_hash,id_tag,energy_limit_wh,reserved_vnd,state)
       VALUES($1,$2,$3,'t227-pending','hash','T227PENDING',10000,0,'sent') RETURNING id`,
      [ids['driver'], gun, ids['vehicle']],
    );
    expect(await suspend(gun, tokens['staffA'])).toMatchObject({
      status: 409,
      body: { error: 'session_running' },
    });
    await q('DELETE FROM driver_charge_intents WHERE id=$1', [intent.id]);
    const reports = await call(
      'GET',
      `/api/operator/v1/connectors/${ids['sibling.conn']}/fault-reports`,
      {
        token: tokens['staffA'],
      },
    );
    expect(reports.status).toBe(404);
    await q('INSERT INTO fault_reports(driver_id,connector_id,description) VALUES($1,$2,$3)', [
      ids['driver'],
      gun,
      'Cáp bị đứt',
    ]);
    const adminReports = await call('GET', `/api/admin/v1/connectors/${gun}/fault-reports`, {
      token: tokens['admin'],
    });
    expect(adminReports.status).toBe(200);
    expect(adminReports.body.items[0]).toMatchObject({ description: 'Cáp bị đứt' });
    expect(adminReports.body.items[0]).not.toHaveProperty('driver_id');
    expect(
      await q('SELECT 1 FROM connector_admin_events WHERE connector_id=$1', [gun]),
    ).toHaveLength(0);
  });
});
