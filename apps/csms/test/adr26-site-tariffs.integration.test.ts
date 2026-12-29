/**
 * ADR-0026 (Ân 02/12/2026): a site's own price schedule overrides the Operator default. Built by
 * Trí in QA-29 (#341, migration 0040 `tariff_periods.site_id`, `sessions/tariff-scope.ts`); T209
 * limits who writes it. Over real Postgres: the money path (`ChargeSettlementService.tariffWindows`,
 * used by settlement and time-left) and the driver price preview (`driverTariffPreviews`, same rule
 * as the start reserve) pick a site's own schedule on the days it is in force, else the Operator's
 * default; over real HTTP the site's Operator account writes only its site, the Admin the default.
 * Operator A: default 3 000 VND/kWh since 01/01/2026, site S1 its own 4 000 since 01/06/2026, site
 * S2 none. Promotions stay per Operator (not per site). Needs DATABASE_URL; resets its schema.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { driverTariffPreviews } from '../src/sessions/tariff-preview.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-adr26-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'adr26', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
const flat = (price: number) => [
  { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: price },
];

describeDb('ADR-0026 site price schedule overrides the Operator default', () => {
  let db: Db;
  let server: ConsoleServer;
  let settlement: ChargeSettlementService;
  let base = '';
  let tomorrow = '';
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const one = async (sql: string, params: unknown[] = []) => String((await q(sql, params))[0].id);

  async function call(method: string, path: string, token: string, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json()) as any };
  }
  /** Prices of the windows the settlement sees for `site` over one Vietnam day. */
  async function pricesOn(site: string, day: string) {
    const c: PoolClient = await db.$client.connect();
    try {
      const w = await settlement.tariffWindows(
        c,
        ids['op']!,
        new Date(`${day}T00:00:00+07:00`),
        new Date(`${day}T23:59:00+07:00`),
        ids[site]!,
      );
      return w.map((x) => Number(x.price));
    } finally {
      c.release();
    }
  }
  async function period(site: string | null, price: number, from: string) {
    await q(
      `INSERT INTO tariff_periods(operator_id,site_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
       VALUES($1,$2,'normal','00:00','24:00',$3,$4::date)`,
      [ids['op'], site === null ? null : ids[site], price, from],
    );
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    ids['op'] = await one(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400002601','ADR26 Operator') RETURNING id",
    );
    for (const s of ['S1', 'S2'])
      ids[s] = await one(
        `INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id`,
        [`ADR26-${s}`, ids['op'], `Tram ${s}`],
      );
    const hash = await hashChargePointPassword(PASSWORD);
    for (const [key, site] of [
      ['s1', 'S1'],
      ['s2', 'S2'],
    ] as const) {
      ids[key] = await one(
        `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,'operator_staff',$3)
         RETURNING id`,
        [`${key}@adr26.test`, key, hash],
      );
      await q(
        `WITH staff AS (INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
         VALUES($1,$2,'manager',$3) RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=staff.user_id,updated_at=now() FROM staff WHERE sites.id=staff.site_id`,
        [ids[key], ids['op'], ids[site]],
      );
    }
    ids['admin'] = await one(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES('admin@adr26.test','A','admin',$1)
       RETURNING id`,
      [hash],
    );
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    await period(null, 3000, '2026-01-01');
    await period('S1', 4000, '2026-06-01');
    tomorrow = (
      await q(`SELECT to_char((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 1,'YYYY-MM-DD') AS d`)
    )[0].d;

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    const policy: ChargePolicy = {
      minimumStartVnd: 50000,
      cutoffReserveVnd: 10000,
      pointsExpiryMonths: 12,
      commandTimeoutMs: 150,
      stationStaleAfterMs: 600000,
    };
    settlement = new ChargeSettlementService(
      db,
      new CreditLedgerService(db),
      new LoyaltyService(policy),
      policy,
    );
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['s1', 's2', 'admin']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@adr26.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as any).access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('TC-ADR26-01 settlement prices a site with its own schedule, else with the default', async () => {
    expect(await pricesOn('S1', '2026-07-10')).toEqual([4000]);
    expect(await pricesOn('S2', '2026-07-10')).toEqual([3000]);
    // Before its own schedule starts, site S1 is priced with the default.
    expect(await pricesOn('S1', '2026-05-10')).toEqual([3000]);
  });

  it('TC-ADR26-02 the driver preview (= start reserve rule) is per site', async () => {
    const previews = await driverTariffPreviews(db.$client, [ids['S1']!, ids['S2']!]);
    expect(previews.get(ids['S1']!)?.max_price_per_kwh_vnd).toBe(4000);
    expect(previews.get(ids['S2']!)?.max_price_per_kwh_vnd).toBe(3000);
  });

  it('TC-ADR26-03 a site account writes its own site; the default and other sites stay', async () => {
    const before = await q(
      'SELECT id,price_per_kwh_vnd,effective_to FROM tariff_periods WHERE site_id IS NULL',
    );
    const r = await call('PUT', `/api/operator/v1/tariffs?site_id=${ids['S2']}`, tokens['s2']!, {
      effective_from: tomorrow,
      periods: flat(5000),
    });
    expect(r.status).toBe(200);
    expect(r.body.upcoming).toMatchObject([{ effective_from: tomorrow, periods: flat(5000) }]);
    // Until tomorrow site S2 is priced with the default (source operator).
    expect(r.body.source).toBe('operator');
    expect(r.body.current.periods).toEqual(flat(3000));
    expect(
      await q(
        'SELECT DISTINCT site_id::text AS s FROM tariff_periods WHERE price_per_kwh_vnd=5000',
      ),
    ).toEqual([{ s: ids['S2'] }]);
    expect(
      await q('SELECT id,price_per_kwh_vnd,effective_to FROM tariff_periods WHERE site_id IS NULL'),
    ).toEqual(before);
    expect(await pricesOn('S2', tomorrow)).toEqual([5000]);
    expect(await pricesOn('S1', tomorrow)).toEqual([4000]);
    // Site S1's account sees its own schedule, and cannot read or write site S2's.
    const s1 = await call('GET', `/api/operator/v1/tariffs?site_id=${ids['S1']}`, tokens['s1']!);
    expect([s1.body.source, s1.body.current.periods]).toEqual(['site', flat(4000)]);
    expect(s1.body.upcoming).toEqual([]);
    const other = `/api/operator/v1/tariffs?site_id=${ids['S2']}`;
    expect((await call('GET', other, tokens['s1']!)).status).toBe(404);
    expect(
      (await call('PUT', other, tokens['s1']!, { effective_from: tomorrow, periods: flat(1) }))
        .status,
    ).toBe(404);
  });

  it('TC-ADR26-04 the Admin writes the Operator default; site schedules stay', async () => {
    const r = await call('PUT', `/api/admin/v1/operators/${ids['op']}/tariffs`, tokens['admin']!, {
      effective_from: tomorrow,
      periods: flat(3500),
    });
    expect(r.status).toBe(200);
    expect(r.body).not.toHaveProperty('source');
    expect(
      await q('SELECT DISTINCT site_id FROM tariff_periods WHERE price_per_kwh_vnd=3500'),
    ).toEqual([{ site_id: null }]);
    expect(await pricesOn('S1', tomorrow)).toEqual([4000]);
    expect(await pricesOn('S2', tomorrow)).toEqual([5000]);
  });
});
