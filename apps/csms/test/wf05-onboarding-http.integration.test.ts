import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
/**
 * Integration test WF-05 through the console HTTP routes (T119, owner Trần Đức Ân, WP1).
 *
 * Same workflow as `wf05-onboarding.integration.test.ts`, but driven the way the demo and the
 * future dashboard drive it: real Postgres, the real ConsoleServer (node:http) with
 * CONSOLE_ACTOR_ADMIN_ID / CONSOLE_ACTOR_STAFF_ID, and a real OCPP-J WebSocket.
 *
 *   DS-09  POST /api/admin/charge-points (Admin, UC-ADM-03, STM-3 #1) → POST
 *          /api/operator/charge-points/onboard (staff, UC-OPS-01, STM-3 #2) → the charge point
 *          connects with the returned credential → in_service (STM-3 #3), connectors Available.
 *   DS-10  wrong password → 401 and a log line; unregistered serial → 409; plus 403 for another
 *          operator's site and for an actor without the right role.
 *
 * Report 5 IDs: the STM-3 moves exercised here are TC-STM3-01..03 (unit-tested one by one in
 * charge-point-lifecycle-policy.spec.ts); no new IDs are invented here.
 *
 * Needs DATABASE_URL (skipped without it). Uses OCPP port 19606; console on a random port.
 */
import { Logger } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { RPCClient } from 'ocpp-rpc';
import type { CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, Db } from '../src/db/db.module.js';
import {
  admins,
  chargePoints,
  connectors,
  operators,
  operatorStaff,
  sites,
  users,
} from '../src/db/schema/index.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { dispatchChangeAvailability } from '../src/ocpp-gateway/change-availability.js';
import { InboundSerializer } from '../src/ocpp-gateway/inbound-serializer.js';
import { OcppHandlers } from '../src/ocpp-gateway/ocpp-handlers.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { OcppServer } from '../src/ocpp-gateway/ocpp-server.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { ReplayDetector } from '../src/reconciliation/replay-detector.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { ChargePointAuthService } from '../src/stations/charge-point-auth.service.js';
import { FaultService } from '../src/stations/faults/fault.service.js';
import { ChargePointOnboardingService } from '../src/stations/charge-point-onboarding.service.js';
import { assignStaffSites } from './helpers/staff-sites.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const OCPP_PORT = 19606;
const SERIAL = 'SIM-0005';

const BASE_CONFIG: CsmsConfig = {
  databaseUrl: DATABASE_URL ?? '',
  ocppPort: OCPP_PORT,
  heartbeatIntervalS: 300,
  sessionStartTimeoutS: 120,
  sessionHardCapH: 24,
  replaySkewThresholdS: 5,
  meterValueSampleIntervalS: 10,
  reconcileGapFactor: 3,
  reconcileEnergyToleranceWh: 1,
  consoleEnabled: false,
  consoleHost: '127.0.0.1',
  consolePort: 0,
  ocppPublicUrl: `ws://127.0.0.1:${OCPP_PORT}/ocpp`,
  // The point of T119: the onboarded charge point must connect WITHOUT the legacy switch.
  allowLegacyNoCredential: false,
};

type ClientOptions = ConstructorParameters<typeof RPCClient>[0];

function chargePointClient(identity: string, password: string | null) {
  return new RPCClient({
    endpoint: `ws://127.0.0.1:${OCPP_PORT}/ocpp`,
    identity,
    password,
    protocols: ['ocpp1.6'],
    strictMode: true,
    reconnect: false,
  } as unknown as ClientOptions);
}

describeDb('WF-05 through the console HTTP routes (T119, DS-09 / DS-10)', () => {
  let db: Db;
  let ocpp: OcppServer;
  let registry: ConnectionRegistry;
  const consoles: ConsoleServer[] = [];
  const clients: RPCClient[] = [];
  const warnings: string[] = [];
  let base = '';
  let adminId = 0;
  let staffId = 0;
  let siteAId = 0;
  let siteBId = 0;
  let cpId = 0;
  const loginPassword = randomBytes(24).toString('hex');
  const jwtConfig = {
    secret: new Uint8Array(randomBytes(32)),
    issuer: 'wf05',
    audience: 'dashboard',
  };
  const tokens: Record<string, string> = {};
  let password = '';
  let live: RPCClient;

  async function startConsole(actors: { admin: number; staff: number }): Promise<string> {
    const config: CsmsConfig = {
      ...BASE_CONFIG,
      dashboardAuth: jwtConfig,
      consoleActorAdminId: actors.admin,
      consoleActorStaffId: actors.staff,
    };
    const server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry, new FaultService(db, config)),
      db,
      undefined,
      new ChargePointOnboardingService(db, config),
    );
    await server.start();
    consoles.push(server);
    return `http://127.0.0.1:${String(server.port)}`;
  }

  const post = (b: string, path: string, body: unknown, token?: string) =>
    fetch(`${b}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    Logger.overrideLogger({
      log: () => undefined,
      error: () => undefined,
      warn: (m: unknown) => void warnings.push(String(m)),
    });
    db = createDb(DATABASE_URL as string);
    await resetAndMigrate(db.$client);

    const [opA, opB] = await db
      .insert(operators)
      .values([
        { taxCode: '0300000011', legalName: 'Operator A' },
        { taxCode: '0300000012', legalName: 'Operator B' },
      ])
      .returning({ id: operators.id });
    const [sA, sB] = await db
      .insert(sites)
      .values([
        { siteCode: 'HCM-DEMO-01', operatorId: opA!.id, siteName: 'Site A' },
        { siteCode: 'HN-B-01', operatorId: opB!.id, siteName: 'Site B' },
      ])
      .returning({ id: sites.id });
    siteAId = sA!.id;
    siteBId = sB!.id;

    const passwordHash = await hashChargePointPassword(loginPassword);
    const [admin, staff] = await db
      .insert(users)
      .values([
        { email: 'admin.demo@powerme.test', fullName: 'Admin Demo', role: 'admin', passwordHash },
        {
          email: 'staff.demo@powerme.test',
          fullName: 'Staff Demo',
          role: 'operator_staff',
          passwordHash,
        },
      ])
      .returning({ id: users.id });
    adminId = admin!.id;
    staffId = staff!.id;
    await db.insert(admins).values({ userId: adminId });
    await db
      .insert(operatorStaff)
      .values({ userId: staffId, operatorId: opA!.id, staffRole: 'manager' });

    registry = new ConnectionRegistry(db);
    const sessions = new SessionsService(
      db,
      new SessionStateMachine(),
      new ReconciliationService(db, BASE_CONFIG),
      BASE_CONFIG,
    );
    ocpp = new OcppServer(
      BASE_CONFIG,
      registry,
      new OcppMessageLogger(db),
      new InboundSerializer(),
      new ReplayDetector(BASE_CONFIG.replaySkewThresholdS),
      new OcppHandlers(sessions, BASE_CONFIG),
      sessions,
      new ChargePointAuthService(db, BASE_CONFIG),
    );
    await ocpp.start();
    // T209 (BR-P58): every Operator account needs its one site.
    await assignStaffSites(db.$client);
    base = await startConsole({ admin: adminId, staff: staffId });
    for (const who of ['admin', 'staff']) {
      const login = await post(base, '/api/auth/v1/login', {
        email: who + '.demo@powerme.test',
        password: loginPassword,
      });
      expect(login.status).toBe(200);
      tokens[who] = ((await login.json()) as { access_token: string }).access_token;
    }
  });

  afterAll(async () => {
    for (const c of clients) await c.close({ force: true }).catch(() => undefined);
    for (const s of consoles) await s.stop();
    await ocpp?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['error']);
  });

  it('TC-F14-04 wrong actor cannot register; old onboarding path is removed', async () => {
    const wrong = await startConsole({ admin: staffId, staff: staffId });
    expect(
      (
        await post(wrong, '/api/admin/charge-points', {
          serial_number: SERIAL,
          model_code: 'RHDC120K-D1',
          site_id: siteAId,
        })
      ).status,
    ).toBe(403);
    expect((await post(base, '/api/operator/charge-points/onboard', {})).status).toBe(404);
  });
  it('TC-F09-05 unknown assigned pillar is 404', async () => {
    expect((await post(base, '/api/operator/charge-points/999999/activate', {})).status).toBe(404);
  });
  it('TC-F14-04 Admin registers the serial with site and catalog model', async () => {
    const res = await post(
      base,
      '/api/admin/v1/charge-points',
      {
        serial_number: SERIAL,
        model_code: 'RHDC120K-D1',
        site_id: siteAId,
      },
      tokens['admin'],
    );
    expect(res.status).toBe(201);
    const row = (await res.json()) as { id: string; lifecycle: string };
    expect(row.lifecycle).toBe('registered');
    cpId = Number(row.id);
  });
  it('TC-F09-04 DS-09 step 2: staff onboards it → 201 with the credential once, no-store (STM-3 #2, TC-STM3-02)', async () => {
    const res = await post(
      base,
      `/api/operator/v1/charge-points/${cpId}/activate`,
      {},
      tokens['staff'],
    );
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      display_code: 'PM-D1-HCM-0001',
      lifecycle: 'awaiting_connection',
      ocpp_url: `ws://127.0.0.1:${OCPP_PORT}/ocpp/${SERIAL}`,
      identity: SERIAL,
    });
    expect(typeof body['password']).toBe('string');
    password = body['password'] as string;
    expect(password.length).toBeGreaterThanOrEqual(16);

    const [cp] = await db
      .select({ lifecycle: chargePoints.lifecycle, hash: chargePoints.basicAuthPasswordHash })
      .from(chargePoints)
      .where(eq(chargePoints.serialNumber, SERIAL));
    expect(cp?.lifecycle).toBe('awaiting_connection');
    expect(cp?.hash).toBeTruthy();
    expect(cp?.hash).not.toContain(password);

    const again = await post(
      base,
      `/api/operator/v1/charge-points/${cpId}/activate`,
      {},
      tokens['staff'],
    );
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toBe('already_onboarded');
  });

  it('TC-F09-07 the password never reaches the log', () => {
    expect(warnings.join('\n')).not.toContain(password);
  });

  it('TC-F09-07 DS-10: the wrong password → 401 and a log line; the charge point stays awaiting_connection', async () => {
    const wrong = chargePointClient(SERIAL, 'wrong-password-123456');
    clients.push(wrong);
    await expect(wrong.connect()).rejects.toThrow(/Unauthorized/);
    expect(warnings.some((w) => w.includes(SERIAL) && w.includes('401'))).toBe(true);
    const [cp] = await db
      .select({ lifecycle: chargePoints.lifecycle })
      .from(chargePoints)
      .where(eq(chargePoints.serialNumber, SERIAL));
    expect(cp?.lifecycle).toBe('awaiting_connection');
  });

  it('DS-09 step 3: the returned credential connects → in_service, 2 connectors Available (TC-STM3-03)', async () => {
    const c = chargePointClient(SERIAL, password);
    live = c;
    clients.push(c);
    c.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    await c.connect();
    const boot = (await c.call('BootNotification', {
      chargePointVendor: 'Ruihua',
      chargePointModel: 'D1-120',
      chargePointSerialNumber: SERIAL,
    })) as { status: string };
    expect(boot.status).toBe('Accepted');
    for (const connectorId of [1, 2]) {
      await c.call('StatusNotification', {
        connectorId,
        errorCode: 'NoError',
        status: 'Available',
        timestamp: new Date().toISOString(),
      });
    }

    const [cp] = await db
      .select({ id: chargePoints.id, lifecycle: chargePoints.lifecycle })
      .from(chargePoints)
      .where(eq(chargePoints.serialNumber, SERIAL));
    expect(cp?.lifecycle).toBe('in_service');
    const cons = await db
      .select({ no: connectors.connectorNo, status: connectors.status })
      .from(connectors)
      .where(eq(connectors.chargePointId, cp!.id))
      .orderBy(asc(connectors.connectorNo));
    expect(cons).toEqual([
      { no: 1, status: 'Available' },
      { no: 2, status: 'Available' },
    ]);
  });
  it('a real four-gun HMI becomes Unavailable and refuses charging when its site is suspended', async () => {
    const modulePath = resolve(__dirname, '../../../simulator/d1-hmi/station.mjs');
    const { createStation } = await import(modulePath);
    const [site] = (
      await db.$client.query(
        `INSERT INTO sites(site_code,site_name,operator_id)
      SELECT 'HCM-REVIEW3','Demo3 regression',operator_id FROM sites WHERE id=$1 RETURNING id`,
        [siteAId],
      )
    ).rows;
    const serial = 'REVIEW-DEMO3-4';
    const [cp] = (
      await db.$client.query(
        `INSERT INTO charge_points(serial_number,site_id,lifecycle,basic_auth_password_hash,rated_power_kw)
      VALUES($1,$2,'in_service',$3,120) RETURNING id`,
        [serial, site.id, await hashChargePointPassword(password)],
      )
    ).rows;
    for (let no = 1; no <= 4; no++)
      await db.$client.query(
        `INSERT INTO connectors(charge_point_id,connector_no,max_power_kw)
      VALUES($1,$2,60)`,
        [cp.id, no],
      );
    const station = createStation({
      csmsUrl: `ws://127.0.0.1:${OCPP_PORT}/ocpp`,
      cpId: serial,
      password,
      authPassword: password,
      spec: 'dc120:60/60/60/60',
    });
    try {
      await station.start();
      expect(station.snapshot().net).toMatchObject({ state: 'online', booted: true });
      expect(station.snapshot().connectors.map((c: { status: string }) => c.status)).toEqual(
        Array(4).fill('Available'),
      );
      const suspend = await post(
        base,
        `/api/admin/v1/sites/${site.id}/suspend`,
        { reason: 'Demo3 maintenance' },
        tokens['admin']!,
      );
      expect(suspend.status).toBe(200);
      expect(((await suspend.json()) as { warnings?: string[] }).warnings).toBeUndefined();
      expect(station.snapshot().connectors.map((c: { status: string }) => c.status)).toEqual(
        Array(4).fill('Unavailable'),
      );
      for (let connector = 1; connector <= 4; connector++) {
        expect((await station.act('plug', { connector })).ok).toBe(false);
        expect((await station.act('password', { connector, password })).ok).toBe(false);
      }
      const resume = await post(
        base,
        `/api/admin/v1/sites/${site.id}/resume`,
        { reason: 'Maintenance complete' },
        tokens['admin']!,
      );
      expect(resume.status).toBe(200);
      expect(station.snapshot().connectors.map((c: { status: string }) => c.status)).toEqual(
        Array(4).fill('Available'),
      );
    } finally {
      await station.close();
    }
  });
  it('site suspend/resume reaches every gun and preserves individual locks, including reconnect without Boot', async () => {
    const commands: unknown[] = [];
    const handle = async ({ params }: { params?: unknown }) => {
      commands.push(params);
      return { status: 'Accepted' };
    };
    live.handle('ChangeAvailability', handle);
    const site = async (action: string) => {
      const response = await post(
        base,
        `/api/admin/v1/sites/${siteAId}/${action}`,
        { reason: 'Site maintenance' },
        tokens['admin']!,
      );
      expect(response.status).toBe(200);
      return response.json() as Promise<{ warnings?: string[] }>;
    };
    const [gun] = (
      await db.$client.query(
        'SELECT id FROM connectors WHERE charge_point_id=$1 AND connector_no=1',
        [cpId],
      )
    ).rows;
    await db.$client.query("UPDATE connectors SET operational_status='suspended' WHERE id=$1", [
      gun.id,
    ]);
    await site('suspend');
    expect(commands).toEqual([
      { connectorId: 1, type: 'Inoperative' },
      { connectorId: 2, type: 'Inoperative' },
    ]);
    const [unsafeRestore] = (
      await db.$client.query(
        `INSERT INTO remote_commands
      (charge_point_id,connector_no,action,payload,status,sent_at)
      VALUES($1,2,'ChangeAvailability','{"connectorId":2,"type":"Operative"}','sent',now()) RETURNING id`,
        [cpId],
      )
    ).rows;
    expect(await dispatchChangeAvailability(db, unsafeRestore.id, live, 1000)).toBe('rejected');
    expect(commands).toHaveLength(2);
    commands.length = 0;
    const resumedGun = await post(
      base,
      `/api/operator/v1/connectors/${gun.id}/resume`,
      { reason: 'Cable repaired' },
      tokens['staff']!,
    );
    expect(await resumedGun.json()).toMatchObject({ warnings: ['site_suspended'] });
    expect(commands).toEqual([{ connectorId: 1, type: 'Inoperative' }]);
    await db.$client.query("UPDATE connectors SET operational_status='suspended' WHERE id=$1", [
      gun.id,
    ]);
    commands.length = 0;
    await site('resume');
    expect(commands).toEqual([
      { connectorId: 1, type: 'Inoperative' },
      { connectorId: 2, type: 'Operative' },
    ]);
    await live.close();
    for (let i = 0; i < 100 && registry.get(SERIAL); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(registry.get(SERIAL)).toBeUndefined();
    expect((await site('suspend')).warnings).toContain('change_availability_timeout');
    commands.length = 0;
    live = chargePointClient(SERIAL, password);
    clients.push(live);
    live.handle('ChangeAvailability', handle);
    live.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    await live.connect(); // No BootNotification: ordinary reconnect must restore the site lock.
    for (let i = 0; i < 100 && commands.length < 2; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(commands).toEqual([
      { connectorId: 1, type: 'Inoperative' },
      { connectorId: 2, type: 'Inoperative' },
    ]);
    await site('resume');
    await post(
      base,
      `/api/operator/v1/connectors/${gun.id}/resume`,
      { reason: 'Restore fixture' },
      tokens['staff']!,
    );
    await live.close();
    for (let i = 0; i < 100 && registry.get(SERIAL); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(registry.get(SERIAL)).toBeUndefined();
    await site('suspend');
    expect((await site('resume')).warnings).toContain('change_availability_timeout');
    commands.length = 0;
    live = chargePointClient(SERIAL, password);
    clients.push(live);
    live.handle('ChangeAvailability', handle);
    live.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    await live.connect();
    for (let i = 0; i < 100 && commands.length < 2; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    await registry.syncAvailability(cpId, SERIAL, 'boot', null);
    expect(commands).toEqual([
      { connectorId: 1, type: 'Operative' },
      { connectorId: 2, type: 'Operative' },
    ]);
    const cpPath = `/api/admin/v1/charge-points/${cpId}`;
    expect(
      (
        await post(
          base,
          cpPath + '/disable',
          { reason: 'Individual maintenance' },
          tokens['admin']!,
        )
      ).status,
    ).toBe(200);
    await site('suspend');
    commands.length = 0;
    await site('resume');
    expect(commands).toEqual([{ connectorId: 0, type: 'Inoperative' }]);
    await live.close();
    for (let i = 0; i < 100 && registry.get(SERIAL); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(registry.get(SERIAL)).toBeUndefined();
    expect(
      (await post(base, cpPath + '/enable', { reason: 'Maintenance complete' }, tokens['admin']!))
        .status,
    ).toBe(200);
    commands.length = 0;
    live = chargePointClient(SERIAL, password);
    clients.push(live);
    live.handle('ChangeAvailability', handle);
    live.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    await live.connect();
    for (let i = 0; i < 100 && commands.length < 2; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(commands).toEqual([
      { connectorId: 1, type: 'Operative' },
      { connectorId: 2, type: 'Operative' },
    ]);
  });
  it('T227 changes only one connector over OCPP, preserves reported status and exposes scoped history', async () => {
    const [gun] = (
      await db.$client.query(
        'SELECT id::text,status FROM connectors WHERE charge_point_id=$1 AND connector_no=1',
        [cpId],
      )
    ).rows;
    const operator = '/api/operator/v1/connectors/' + gun.id;
    const admin = '/api/admin/v1/connectors/' + gun.id;
    const commands: unknown[] = [];
    let reply = 'Rejected';
    let onCommand: ((payload: unknown) => void) | undefined;
    const handleAvailability = async ({ params }: { params?: unknown }) => {
      commands.push(params);
      onCommand?.(params);
      return { status: reply };
    };
    live.handle('ChangeAvailability', handleAvailability);
    const toggle = (action: string, token: string, data: unknown = { reason: 'Cáp bị lỗi' }) =>
      post(base, operator + '/' + action, data, token);
    expect((await toggle('suspend', tokens['admin']!)).status).toBe(403);
    expect((await toggle('suspend', tokens['staff']!, {})).status).toBe(400);
    expect((await toggle('resume', tokens['staff']!)).status).toBe(409);
    const suspended = await toggle('suspend', tokens['staff']!);
    expect(suspended.status).toBe(200);
    expect(await suspended.json()).toEqual({
      connector_id: gun.id,
      operational_status: 'suspended',
      warnings: ['change_availability_rejected'],
    });
    expect((await toggle('suspend', tokens['staff']!)).status).toBe(409);
    const rows = (
      await db.$client.query(
        'SELECT status,operational_status FROM connectors WHERE charge_point_id=$1 ORDER BY connector_no',
        [cpId],
      )
    ).rows;
    expect(rows).toEqual([
      { status: gun.status, operational_status: 'suspended' },
      { status: 'Available', operational_status: 'operative' },
    ]);
    reply = 'Accepted';
    await live.close();
    live = chargePointClient(SERIAL, password);
    clients.push(live);
    live.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    live.handle('ChangeAvailability', handleAvailability);
    const bootFence = new Promise<unknown>((resolve) => {
      onCommand = resolve;
    });
    await live.connect();
    expect(await bootFence).toEqual({ connectorId: 1, type: 'Inoperative' });
    const resumed = await toggle('resume', tokens['staff']!);
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toEqual({ connector_id: gun.id, operational_status: 'operative' });
    expect(commands).toEqual([
      { connectorId: 1, type: 'Inoperative' },
      { connectorId: 1, type: 'Inoperative' },
      { connectorId: 1, type: 'Operative' },
    ]);
    const get = (path: string, token?: string) =>
      fetch(base + path, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
    expect((await get(admin + '/admin-events')).status).toBe(401);
    expect((await get(admin + '/admin-events', tokens['staff'])).status).toBe(403);
    const events = await get(admin + '/admin-events', tokens['admin']);
    expect(events.status).toBe(200);
    const history = (await events.json()) as { items: unknown[] };
    expect(history.items.slice(0, 2)).toMatchObject([
      {
        kind: 'resume',
        before: { operational_status: 'suspended' },
        after: { operational_status: 'operative' },
        actor_user_id: String(staffId),
        reason: 'Cáp bị lỗi',
      },
      { kind: 'suspend' },
    ]);
    const statuses = await get(operator + '/status-history', tokens['staff']);
    expect(statuses.status).toBe(200);
    expect(await statuses.json()).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ status: 'Available' })]),
    });
    const reports = await get(admin + '/fault-reports', tokens['admin']);
    expect(reports.status).toBe(200);
    expect(await reports.json()).toEqual({ items: [], total: 0, page: 1, page_size: 50 });
  });

  it.each(['status-history', 'admin-events', 'fault-reports'])(
    'T227 giới hạn %s theo cả trạm và đơn vị vận hành',
    async (action) => {
      const {
        rows: [site],
      } = await db.$client.query(
        `INSERT INTO sites(site_code,site_name,operator_id)
         SELECT $2,'History',operator_id FROM sites WHERE id=$1 RETURNING id`,
        [siteAId, 'T227-' + action],
      );
      const {
        rows: [gun],
      } = await db.$client.query(
        `WITH cp AS (INSERT INTO charge_points(serial_number,site_id) VALUES($1,$2) RETURNING id)
         INSERT INTO connectors(charge_point_id,connector_no) SELECT id,1 FROM cp RETURNING id`,
        ['T227-' + action, site.id],
      );
      const get = (role: 'staff' | 'admin') =>
        fetch(
          `${base}/api/${role === 'staff' ? 'operator' : 'admin'}/v1/connectors/${gun.id}/${action}`,
          {
            headers: { Authorization: 'Bearer ' + tokens[role] },
          },
        );

      // Cùng đơn vị nhưng khác trạm.
      expect((await get('staff')).status).toBe(404);
      await db.$client.query(
        `WITH staff AS (UPDATE operator_staff SET site_id=$1 WHERE user_id=$2 RETURNING user_id)
         UPDATE sites SET operator_user_id=staff.user_id,updated_at=now()
         FROM staff WHERE sites.id=$1`,
        [site.id, staffId],
      );
      try {
        const own = await get('staff');
        expect(own.status).toBe(200);
        expect(await own.json()).toEqual({
          items: [],
          total: 0,
          page: 1,
          page_size: 50,
          ...(action === 'status-history' ? { unexpected_total: 0 } : {}),
        });

        // Giữ trạm gốc để xác nhận trạm khác đơn vị trả 404 dù còn gán tài khoản.
        await db.$client.query(
          'UPDATE sites SET operator_id=(SELECT operator_id FROM sites WHERE id=$2),updated_at=now() WHERE id=$1',
          [site.id, siteBId],
        );
        expect((await get('staff')).status).toBe(404);
        expect((await get('admin')).status).toBe(200);
      } finally {
        await db.$client.query(
          `WITH staff AS (UPDATE operator_staff SET site_id=$1 WHERE user_id=$2 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
          [siteAId, staffId],
        );
      }
    },
  );

  it('T226 phân trang và lọc lịch sử súng ở server, previous_status và unexpected_total trên cả lịch sử', async () => {
    const {
      rows: [gun],
    } = await db.$client.query(
      `WITH cp AS (INSERT INTO charge_points(serial_number,site_id) VALUES('T226-PAGE',$1) RETURNING id)
       INSERT INTO connectors(charge_point_id,connector_no) SELECT id,1 FROM cp
       RETURNING id::text,charge_point_id`,
      [siteAId],
    );
    // 130 sự kiện, n=1 cũ nhất; trạng thái xoay vòng, cờ bất thường ở n=5, 50, 120.
    const statuses = ['Available', 'Preparing', 'Charging'];
    const statusOf = (n: number) => statuses[n % 3]!;
    await db.$client.query(
      `INSERT INTO connector_status_events
         (charge_point_id,connector_no,connector_id,status,received_at,unexpected_transition)
       SELECT $1,1,$2,($3::text[])[n%3+1]::connector_status,
         timestamptz '2026-11-01T00:00:00Z'+n*interval '1 minute',n IN (5,50,120)
       FROM generate_series(1,130) n`,
      [gun.charge_point_id, gun.id, statuses],
    );
    for (let i = 0; i < 3; i++)
      await db.$client.query(
        `INSERT INTO connector_admin_events(connector_id,kind,"before","after",actor_user_id,reason)
         VALUES($1,'specs_change','{}','{}',$2,$3)`,
        [gun.id, staffId, 'Lần ' + i],
      );
    const get = async (path: string, token = tokens['admin']) => {
      const res = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
      const body = (await res.json()) as { items: Record<string, unknown>[] };
      return { status: res.status, body };
    };
    const admin = `/api/admin/v1/connectors/${gun.id}`;
    const operator = `/api/operator/v1/connectors/${gun.id}`;

    const first = await get(admin + '/status-history?page=1&page_size=100');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ total: 130, page: 1, page_size: 100, unexpected_total: 3 });
    expect(first.body.items).toHaveLength(100);
    expect(first.body.items[0]).toMatchObject({
      status: statusOf(130),
      previous_status: statusOf(129),
      received_at: '2026-11-01T02:10:00.000Z',
    });
    const second = await get(admin + '/status-history?page=2&page_size=100');
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ total: 130, page: 2, page_size: 100, unexpected_total: 3 });
    expect(second.body.items).toHaveLength(30);
    // Đầu trang 2 là n=30: trạng thái trước là n=29 (không có trong trang); cuối trang là n=1.
    expect(second.body.items[0]).toMatchObject({
      status: statusOf(30),
      previous_status: statusOf(29),
    });
    expect(second.body.items[29]).toMatchObject({
      status: statusOf(1),
      previous_status: null,
      received_at: '2026-11-01T00:01:00.000Z',
    });
    // unexpected_total đếm cả lịch sử: trang 1 có 2 dòng gắn cờ (n=120, 50), trang 2 có 1 (n=5).
    expect(first.body.items.filter((e) => e['unexpected_transition'])).toHaveLength(2);
    expect(second.body.items.filter((e) => e['unexpected_transition'])).toEqual([
      expect.objectContaining({ received_at: '2026-11-01T00:05:00.000Z' }),
    ]);
    // Mặc định 50 dòng; quá trang cuối trả danh sách rỗng nhưng vẫn có total.
    expect((await get(admin + '/status-history')).body).toMatchObject({ page: 1, page_size: 50 });
    expect((await get(admin + '/status-history?page=4&page_size=50')).body).toEqual({
      items: [],
      total: 130,
      page: 4,
      page_size: 50,
      unexpected_total: 3,
    });

    // Operator cùng trạm đọc được, có tham số trang.
    const own = await get(operator + '/status-history?page=2&page_size=100', tokens['staff']);
    expect(own.status).toBe(200);
    expect(own.body.items).toHaveLength(30);

    for (const bad of ['?bad=1', '?page_size=101', '?page=0', '?page=1&page=2', '?page_size=abc']) {
      expect(await get(admin + '/status-history' + bad)).toMatchObject({
        status: 400,
        body: { error: 'invalid_input' },
      });
    }
    expect((await get(operator + '/admin-events?bad=1', tokens['staff'])).status).toBe(400);

    // admin-events / fault-reports cũng phân trang.
    const events = await get(admin + '/admin-events?page=2&page_size=2');
    expect(events.body).toMatchObject({ total: 3, page: 2, page_size: 2 });
    expect(events.body.items).toEqual([expect.objectContaining({ reason: 'Lần 0' })]);
    expect(events.body).not.toHaveProperty('unexpected_total');
    expect((await get(admin + '/fault-reports?page=1&page_size=10')).body).toEqual({
      items: [],
      total: 0,
      page: 1,
      page_size: 10,
    });

    // Lọc ở server (T226): total đếm dòng khớp lọc; previous_status và unexpected_total vẫn tính
    // trên cả lịch sử. 130 sự kiện: Available n%3=0 (43), Preparing n%3=1 (44), Charging n%3=2 (43).
    const charging = await get(admin + '/status-history?to_status=Charging&page_size=10');
    expect(charging.status).toBe(200);
    expect(charging.body).toMatchObject({ total: 43, page: 1, page_size: 10, unexpected_total: 3 });
    expect(charging.body.items).toHaveLength(10);
    expect(charging.body.items.every((e) => e['status'] === 'Charging')).toBe(true);
    // n=128 là Charging; trạng thái trước nó là n=127 (Preparing), dòng không khớp lọc.
    expect(charging.body.items[0]).toMatchObject({
      status: 'Charging',
      previous_status: 'Preparing',
    });
    const lastCharging = await get(
      admin + '/status-history?to_status=Charging&page=5&page_size=10',
    );
    expect(lastCharging.body.items).toHaveLength(3);
    expect(lastCharging.body.items.filter((e) => e['unexpected_transition'])).toHaveLength(1);
    // Khung giờ: from bao gồm, to không bao gồm → n=10..19.
    const window = '&from=2026-11-01T07:10:00%2B07:00&to=2026-11-01T00:20:00Z';
    const inWindow = await get(admin + '/status-history?page_size=100' + window);
    expect(inWindow.body).toMatchObject({ total: 10, unexpected_total: 3 });
    expect(inWindow.body.items[0]).toMatchObject({ received_at: '2026-11-01T00:19:00.000Z' });
    expect(inWindow.body.items[9]).toMatchObject({ received_at: '2026-11-01T00:10:00.000Z' });
    // Kết hợp: Charging trong n=10..19 là 11, 14, 17.
    expect((await get(admin + '/status-history?to_status=Charging' + window)).body).toMatchObject({
      total: 3,
    });
    // Operator cùng trạm lọc được.
    expect(
      (
        await get(
          operator + '/status-history?to_status=Available&page=2&page_size=10',
          tokens['staff'],
        )
      ).body,
    ).toMatchObject({ total: 43, page: 2 });

    await db.$client.query(
      `INSERT INTO connector_admin_events(connector_id,kind,"before","after",actor_user_id,reason)
       VALUES($1,'suspend','{"operational_status":"operative"}','{"operational_status":"suspended"}',$2,'Bảo trì')`,
      [gun.id, staffId],
    );
    const suspends = await get(admin + '/admin-events?kind=suspend');
    expect(suspends.body).toMatchObject({ total: 1 });
    expect(suspends.body.items).toEqual([
      expect.objectContaining({ kind: 'suspend', reason: 'Bảo trì' }),
    ]);
    expect((await get(admin + '/admin-events?kind=specs_change')).body).toMatchObject({ total: 3 });
    expect((await get(admin + '/admin-events?kind=resume')).body).toMatchObject({ total: 0 });

    const {
      rows: [driver],
    } = await db.$client.query(
      "INSERT INTO users(email,full_name,role) VALUES('driver@t226.test','Driver','driver') RETURNING id::text AS id",
    );
    await db.$client.query(
      "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())",
      [driver.id],
    );
    await db.$client.query(
      `INSERT INTO fault_reports(driver_id,connector_id,description,reported_at,cleared_at) VALUES
       ($1,$2,'Đang mở','2026-11-02T00:00:00Z',NULL),
       ($1,$2,'Đã xử lý','2026-11-01T00:00:00Z','2026-11-01T05:00:00Z')`,
      [driver.id, gun.id],
    );
    const open = await get(admin + '/fault-reports?cleared=false');
    expect(open.body).toMatchObject({ total: 1 });
    expect(open.body.items).toEqual([
      expect.objectContaining({ description: 'Đang mở', cleared_at: null }),
    ]);
    const cleared = await get(admin + '/fault-reports?cleared=true');
    expect(cleared.body.items).toEqual([expect.objectContaining({ description: 'Đã xử lý' })]);
    expect((await get(admin + '/fault-reports?from=2026-11-01T12:00:00Z')).body).toMatchObject({
      total: 1,
    });

    for (const bad of [
      '/status-history?to_status=Bogus',
      '/status-history?status=Charging',
      '/status-history?to_status=Charging&to_status=Available',
      '/status-history?from=2026-11-01',
      '/status-history?from=2026-11-02T00:00:00Z&to=2026-11-01T00:00:00Z',
      '/admin-events?kind=x',
      '/admin-events?to_status=Charging',
      '/fault-reports?cleared=maybe',
    ]) {
      expect(await get(admin + bad)).toMatchObject({
        status: 400,
        body: { error: 'invalid_input' },
      });
    }

    // Súng của trạm khác: 404 trước khi xét tham số (kể cả tham số sai).
    await db.$client.query('UPDATE charge_points SET site_id=$1 WHERE id=$2', [
      siteBId,
      gun.charge_point_id,
    ]);
    expect((await get(operator + '/status-history?page=2', tokens['staff'])).status).toBe(404);
    expect((await get(operator + '/status-history?bad=1', tokens['staff'])).status).toBe(404);
    expect((await get(operator + '/status-history?to_status=Bogus', tokens['staff'])).status).toBe(
      404,
    );
    expect((await get('/api/admin/v1/connectors/999999999/status-history?bad=1')).status).toBe(404);
    expect((await get(admin + '/status-history?page=2&page_size=100')).status).toBe(200);
  });

  it('T227 retries an offline resume on Boot until that connector accepts Operative', async () => {
    const {
      rows: [gun],
    } = await db.$client.query(
      'SELECT id::text FROM connectors WHERE charge_point_id=$1 AND connector_no=1',
      [cpId],
    );
    const toggle = (action: string) =>
      post(
        base,
        `/api/operator/v1/connectors/${gun.id}/${action}`,
        { reason: 'Maintenance' },
        tokens['staff'],
      );
    expect((await toggle('suspend')).status).toBe(200);
    await live.close();
    const resumed = await toggle('resume');
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toEqual({
      connector_id: gun.id,
      operational_status: 'operative',
      warnings: ['change_availability_timeout'],
    });

    live = chargePointClient(SERIAL, password);
    clients.push(live);
    const commands: unknown[] = [];
    let reply = 'Scheduled';
    let received: () => void;
    live.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    live.handle('ChangeAvailability', async ({ params }) => {
      commands.push(params);
      received();
      return { status: reply };
    });
    await live.connect();
    for (reply of ['Scheduled', 'Accepted']) {
      const next = new Promise<void>((resolve) => {
        received = resolve;
      });
      await live.call('BootNotification', {
        chargePointVendor: 'Ruihua',
        chargePointModel: 'D1-120',
      });
      await next;
    }
    // Queue one more Boot sync behind the accepted reply and wait for its command list to drain.
    await registry.syncAvailability(cpId, SERIAL, 'boot', null);
    expect(commands).toEqual([
      { connectorId: 1, type: 'Operative' },
      { connectorId: 1, type: 'Operative' },
    ]);
  });

  it('T225 requires reasons, keeps protected guns unavailable, reapplies disable on Boot and revokes credentials', async () => {
    const path = '/api/admin/v1/charge-points/' + cpId;
    const get = (suffix: string, token?: string) =>
      fetch(base + path + suffix, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
    expect((await get('/detail')).status).toBe(401);
    expect((await get('/detail', tokens['staff'])).status).toBe(403);
    const detail = await get('/detail', tokens['admin']);
    expect(detail.status).toBe(200);
    // T196 moved to the Admin detail page: the body carries the free-vend tag (null = off).
    expect(await detail.json()).toHaveProperty('free_vend_tag', null);
    expect((await get('/connections', tokens['admin'])).status).toBe(200);
    expect((await get('/connections?page=0', tokens['admin'])).status).toBe(400);
    const list = await fetch(base + '/api/admin/v1/charge-points?site_id=' + siteAId, {
      headers: { Authorization: 'Bearer ' + tokens['admin'] },
    });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ id: String(cpId) })]),
    });
    expect((await post(base, path + '/disable', {}, tokens['admin'])).status).toBe(400);
    expect(
      (await post(base, path + '/decommission', { reason: 'Live' }, tokens['admin'])).status,
    ).toBe(409);

    const commands: unknown[] = [];
    live.handle('ChangeAvailability', async ({ params }) => {
      commands.push(params);
      return { status: 'Scheduled' };
    });
    const disabled = await post(
      base,
      path + '/disable',
      { reason: 'Maintenance' },
      tokens['admin'],
    );
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toMatchObject({
      lifecycle: 'disabled',
      warnings: ['change_availability_scheduled'],
    });
    expect(commands).toEqual([{ connectorId: 0, type: 'Inoperative' }]);
    await live.close();
    const reconnected = chargePointClient(SERIAL, password);
    clients.push(reconnected);
    reconnected.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    let receivedBootFence: (payload: unknown) => void = () => {};
    const bootFence = new Promise<unknown>((resolve) => {
      receivedBootFence = resolve;
    });
    reconnected.handle('ChangeAvailability', async ({ params }) => {
      commands.push(params);
      receivedBootFence(params);
      return { status: 'Accepted' };
    });
    await reconnected.connect();
    await reconnected.call('BootNotification', {
      chargePointVendor: 'Ruihua',
      chargePointModel: 'D1-120',
    });
    expect(await bootFence).toEqual({ connectorId: 0, type: 'Inoperative' });
    await db.$client.query(
      "UPDATE connectors SET operational_status='suspended' WHERE charge_point_id=$1 AND connector_no=1",
      [cpId],
    );
    const enabled = await post(
      base,
      path + '/enable',
      { reason: 'Maintenance complete' },
      tokens['admin'],
    );
    expect(enabled.status).toBe(200);
    expect(commands.slice(-2)).toEqual([
      { connectorId: 1, type: 'Inoperative' },
      { connectorId: 2, type: 'Operative' },
    ]);
    expect(
      (await post(base, path + '/disable', { reason: 'Retiring' }, tokens['admin'])).status,
    ).toBe(200);
    expect(
      (await post(base, path + '/decommission', { reason: 'Retired' }, tokens['staff'])).status,
    ).toBe(403);
    expect(
      (await post(base, path + '/decommission', { reason: 'Retired' }, tokens['admin'])).status,
    ).toBe(200);
    expect((await get('/detail', tokens['admin'])).status).toBe(404);
    const denied = chargePointClient(SERIAL, password);
    clients.push(denied);
    await expect(denied.connect()).rejects.toThrow(/Unauthorized/);
    const history = (await (await get('/lifecycle-events', tokens['admin'])).json()) as {
      items: { event: string; reason: string | null; actor_user_id: string | null }[];
    };
    expect(history.items.map((entry) => entry.event)).toEqual([
      'DECOMMISSION',
      'DISABLE',
      'ENABLE',
      'DISABLE',
      'ENABLE',
      'DISABLE',
      'FIRST_CONNECT',
      'ACTIVATE',
      'REGISTER',
    ]);
    expect(history.items[0]).toMatchObject({ reason: 'Retired', actor_user_id: String(adminId) });
    expect(history.items[6]).toMatchObject({ actor_user_id: null });
  });

  it('T225 cancels a mistaken registration and rejects a second retirement', async () => {
    const created = await post(
      base,
      '/api/admin/v1/charge-points',
      {
        serial_number: 'T225-CANCEL',
        model_code: 'RHDC120K-D1',
        site_id: siteBId,
      },
      tokens['admin'],
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const path = '/api/admin/v1/charge-points/' + id + '/decommission';
    expect((await post(base, path, { reason: 'Wrong serial' }, tokens['admin'])).status).toBe(200);
    expect((await post(base, path, { reason: 'Duplicate' }, tokens['admin'])).status).toBe(409);
    const foreignHistory = await fetch(
      base + '/api/operator/v1/charge-points/' + id + '/lifecycle-events',
      {
        headers: { Authorization: 'Bearer ' + tokens['staff'] },
      },
    );
    expect(foreignHistory.status).toBe(404);
  });

  it('TC-F14-08 only admin can move a registered device, preserving connectors and a missing display code', async () => {
    const created = await post(
      base,
      '/api/admin/v1/charge-points',
      { serial_number: 'MOVE-206', model_code: 'RHDC120K-D1', site_id: siteAId },
      tokens['admin'],
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const patch = (body: unknown, token = tokens['admin'], query = '') =>
      fetch(base + '/api/admin/v1/charge-points/' + id + query, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
      });
    expect((await patch({ site_id: siteBId }, tokens['staff'])).status).toBe(403);
    expect((await patch({ site_id: siteBId, extra: true })).status).toBe(400);
    expect((await patch({ site_id: siteBId }, tokens['admin'], '?x=1')).status).toBe(400);
    expect((await patch({ site_id: 999999 })).status).toBe(404);
    expect(await (await patch({ site_id: siteBId })).json()).toMatchObject({
      display_code: null,
      site: { id: String(siteBId) },
    });
    await db.$client.query(
      "UPDATE charge_points SET display_code='PM-D1-HN-9999',updated_at=now() WHERE id=$1",
      [id],
    );
    const moved = await patch({ site_id: siteAId });
    expect(moved.status).toBe(200);
    const row = (await moved.json()) as { display_code: string };
    expect(row.display_code).toMatch(/^PM-D1-HCM-/);
    expect(await (await patch({ site_id: siteAId })).json()).toMatchObject({
      display_code: row.display_code,
    });
    expect(
      (await post(base, '/api/operator/v1/charge-points/' + id + '/activate', {}, tokens['staff']))
        .status,
    ).toBe(201);
    const late = await patch({ site_id: siteBId });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ error: 'not_registered' });
  });
});
