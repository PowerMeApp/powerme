/**
 * FR-10 / T226: driver search for "Bắt đầu sạc hộ" (POST …/commands/driver `{query}`), the
 * autosuggest of the "Lệnh" tab, and the older exact `{email}` form. Over real HTTP (ConsoleServer)
 * and Postgres, on the T108a revenue fixture (staff A → site A1 with charge point A1).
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
const PASSWORD = 'mat-khau-fr10-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'fr10', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };

class ManualScheduler implements Scheduler {
  schedule(_delayMs: number, _fn: () => void): ScheduledTask {
    return { cancel: () => undefined };
  }
}

describeDb('FR-10 remote start: driver search (T226)', () => {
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
  let plate = 0;
  async function driver(email: string, name: string, vehicles: number, status = 'active') {
    const [u] = await q(
      `INSERT INTO users(email,full_name,role,account_status) VALUES($1,$2,'driver',$3)
       RETURNING id::text AS id`,
      [email, name, status],
    );
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t',now())", [
      u.id,
    ]);
    const [m] = await q(
      "INSERT INTO vehicle_models(brand,model_name) VALUES('VinFast',$1) RETURNING id",
      [`VF ${email}`],
    );
    for (let i = 0; i < vehicles; i++) {
      plate += 1;
      await q(
        'INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number,is_default) VALUES($1,$2,$3,$4)',
        [u.id, m.id, `51F-${String(plate).padStart(5, '0')}`, i === 1],
      );
    }
    return u.id as string;
  }
  const search = (body: unknown, cp = ids['cpA1'], token = tokens['staffA']) =>
    call('POST', `/api/operator/v1/charge-points/${cp}/commands/driver`, token, body);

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

  // T236: Operator chỉ nhận bản che (tên, email, biển số); email phải khớp chính xác.
  it('T236-10 finds active drivers with a vehicle by part of the name or the exact email, vehicles grouped (masked)', async () => {
    ids['lan'] = await driver('lan.nguyen@fr10.test', 'Nguyễn Thị Lan', 2);
    await driver('lan.off@fr10.test', 'Lan Bị Khoá', 1, 'suspended');
    await driver('lan.novehicle@fr10.test', 'Lan Không Xe', 0);
    const byName = await search({ query: 'thị lan' });
    expect(byName.status).toBe(200);
    expect(byName.body.items).toHaveLength(1);
    const [lan] = byName.body.items;
    expect(lan).toMatchObject({
      driver_id: ids['lan'],
      full_name: 'N*** T*** L***',
      email: 'l***@fr10.test',
    });
    // (model_name of the fixture embeds the email: only the email field itself must be masked.)
    expect(JSON.stringify(byName.body)).not.toMatch(/Nguyễn|"lan\.nguyen@|51F-/);
    // Default vehicle first.
    expect(lan.vehicles.map((v: any) => v.is_default)).toEqual([true, false]);
    expect(lan.vehicles[0]).toMatchObject({
      vehicle_id: expect.stringMatching(/^[1-9][0-9]*$/),
      plate_number: expect.stringMatching(/^\*\*\*.{3}$/),
      model_name: 'VF lan.nguyen@fr10.test',
    });
    // T236: part of the email finds nobody; the exact email (any case) does. Suspended and
    // vehicle-less drivers never appear.
    expect((await search({ query: 'LAN.' })).body.items).toEqual([]);
    const byEmail = await search({ query: ' LAN.NGUYEN@fr10.test ' });
    expect(byEmail.body.items.map((d: any) => d.driver_id)).toEqual([ids['lan']]);
  });

  it('returns at most 10 drivers', async () => {
    for (let i = 0; i < 12; i++) await driver(`many${i}@fr10many.test`, `Many ${i}`, 1);
    const r = await search({ query: 'Many' });
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(10);
  });

  it('rejects bad queries (400) and another site’s charge point (404)', async () => {
    for (const body of [
      { query: 'a' },
      { query: ' ' },
      { query: 'x'.repeat(255) },
      {},
      { query: 'lan', x: 1 },
    ])
      expect((await search(body)).status).toBe(400);
    expect((await search({ query: 'lan' }, ids['cpB1'])).status).toBe(404);
    expect(
      (
        await call(
          'POST',
          `/api/operator/v1/charge-points/${ids['cpA1']}/commands/driver`,
          undefined,
          {
            query: 'lan',
          },
        )
      ).status,
    ).toBe(401);
  });

  it('the exact {email} form still answers one row per vehicle', async () => {
    const r = await search({ email: 'LAN.NGUYEN@fr10.test' });
    expect(r.status).toBe(200);
    expect(r.body.vehicles).toHaveLength(2);
    expect(r.body.vehicles[0]).toMatchObject({
      driver_id: ids['lan'],
      full_name: 'N*** T*** L***',
      plate_number: expect.stringMatching(/^\*\*\*/),
    });
    expect((await search({ email: 'nobody@fr10.test' })).body.vehicles).toEqual([]);
  });
});
