/**
 * T210c — price history ("Biểu giá") over real HTTP and Postgres. The Admin creates the company
 * default and any site's prices (/api/admin/v1/operators/{id}/tariff-plans…); an Operator account
 * creates its own site's prices and reads the default (/api/operator/v1/tariff-plans…). Prices are
 * only created (applied at once from a date), never edited or deleted. A price with the same start
 * date replaces an upcoming one (kept as `replaced`); other dates slot into the timeline. Billing
 * (`tariffScope`) picks the site price, else the default, exactly as before.
 * Also: promotions record who created / ended them. Needs DATABASE_URL; resets its schema.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { tariffScope } from '../src/sessions/tariff-scope.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't210c', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };

const bands = (price: number) => [
  { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: price },
  { band: 'normal', time_start: '06:00', time_end: '17:00', price_per_kwh_vnd: price + 1000 },
  { band: 'peak', time_start: '17:00', time_end: '24:00', price_per_kwh_vnd: price + 2000 },
];

describeDb('T210c named tariff plans', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  let today = '';
  let tomorrow = '';
  let d2 = '';
  let d3 = '';
  let d4 = '';
  let d5 = '';
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  /** `who` = 'admin' (admin route of operator A, or `op`) or 'staff' (the Operator route). */
  async function call(
    who: 'admin' | 'staff',
    method: string,
    path: string,
    body?: unknown,
    op = ids['opA'],
  ) {
    const url =
      who === 'admin'
        ? `${base}/api/admin/v1/operators/${op}${path}`
        : `${base}/api/operator/v1${path}`;
    const r = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${tokens[who]}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
  }
  /** The price billing uses for `site` at 12:00 on `day`, and which plan it comes from (`#id`). */
  async function billed(site: string, day: string) {
    const r = await q(
      `SELECT t.price_per_kwh_vnd::int AS price, '#' || t.tariff_version_id AS name FROM tariff_periods t
       WHERE t.operator_id=$1 AND ${tariffScope('$2::bigint', '$3::date')}
         AND t.time_start <= '12:00' AND t.time_end > '12:00'`,
      [ids['opA'], site, day],
    );
    return r.map((x) => `${x.name} ${x.price}`);
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    for (const [key, tax] of [
      ['opA', '0400000171'],
      ['opB', '0400000172'],
    ] as const)
      ids[key] = (
        await q(
          'INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id::text AS id',
          [tax, `Công ty ${tax}`],
        )
      )[0].id;
    for (const [key, op, code] of [
      ['s1', 'opA', 'Q1'],
      ['s2', 'opA', 'Q2'],
      ['sB', 'opB', 'B1'],
    ] as const)
      ids[key] = (
        await q(
          `INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id::text AS id`,
          [code, ids[op], `Trạm ${code}`],
        )
      )[0].id;
    const hash = await hashChargePointPassword(PASSWORD);
    const staff = (
      await q(
        `INSERT INTO users(email,full_name,role,password_hash) VALUES('s@t210c.test','Nhân viên Q1','operator_staff',$1)
         RETURNING id::text AS id`,
        [hash],
      )
    )[0].id;
    await q(
      `WITH staff AS (INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
         VALUES($1,$2,'manager',$3) RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=staff.user_id,updated_at=now() FROM staff WHERE sites.id=staff.site_id`,
      [staff, ids['opA'], ids['s1']],
    );
    const admin = (
      await q(
        `INSERT INTO users(email,full_name,role,password_hash) VALUES('a@t210c.test','Quản trị A','admin',$1)
         RETURNING id::text AS id`,
        [hash],
      )
    )[0].id;
    await q('INSERT INTO admins(user_id) VALUES($1)', [admin]);
    ({ today, tomorrow, d2, d3, d4, d5 } = (
      await q(
        `SELECT to_char(t,'YYYY-MM-DD') AS today,to_char(t+1,'YYYY-MM-DD') AS tomorrow,
           to_char(t+2,'YYYY-MM-DD') AS d2,to_char(t+3,'YYYY-MM-DD') AS d3,
           to_char(t+4,'YYYY-MM-DD') AS d4,to_char(t+5,'YYYY-MM-DD') AS d5
         FROM (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS t) x`,
      )
    )[0]);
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
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const [key, email] of [
      ['staff', 's@t210c.test'],
      ['admin', 'a@t210c.test'],
    ] as const) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as any).access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  const create = (who: 'admin' | 'staff', from: string, price: number, extra = {}, op?: string) =>
    call(
      who,
      'POST',
      '/tariff-plans',
      { effective_from: from, periods: bands(price), ...extra },
      op,
    );
  const get = async (id: string, who: 'admin' | 'staff' = 'admin') =>
    (await call(who, 'GET', `/tariff-plans/${id}`)).body;
  const plan: Record<string, string> = {};

  describe('Admin: company default', () => {
    it('creates a price applied at once from its date, with its creator', async () => {
      const r = await create('admin', today, 3000);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({
        scope: 'default',
        site_id: null,
        state: 'in_use',
        effective_from: today,
        effective_to: null,
        band_count: 3,
        min_price_vnd: 3000,
        max_price_vnd: 5000,
        created_by: { full_name: 'Quản trị A' },
        replaced_at: null,
        replaced_by: null,
      });
      expect(r.body).not.toHaveProperty('name');
      expect(r.body.periods).toHaveLength(3);
      plan['A1'] = r.body.id;
      expect(await billed(ids['s1']!, today)).toEqual([`#${plan['A1']} 4000`]);
    });

    it('rejects gaps, past dates, a name and missing fields', async () => {
      const gap = await call('admin', 'POST', '/tariff-plans', {
        effective_from: d5,
        periods: [{ band: 'normal', time_start: '00:00', time_end: '12:00', price_per_kwh_vnd: 1 }],
      });
      expect(gap.body).toMatchObject({ error: 'tariff_gap_or_overlap' });
      const past = await create('admin', '2020-01-01', 1);
      expect(past.body).toMatchObject({ error: 'effective_from_in_past' });
      for (const body of [
        { name: 'X', effective_from: d5, periods: bands(1) },
        { periods: bands(1) },
        { effective_from: 'mai', periods: bands(1) },
      ])
        expect((await call('admin', 'POST', '/tariff-plans', body)).status).toBe(400);
    });

    it('the same start date replaces an upcoming price; it stays in the history', async () => {
      plan['A2'] = (await create('admin', d2, 6000)).body.id;
      const r = await create('admin', d2, 7000);
      expect(r.status).toBe(201);
      plan['A3'] = r.body.id;
      expect(await get(plan['A2']!)).toMatchObject({
        state: 'replaced',
        replaced_by: plan['A3'],
        effective_from: d2,
        effective_to: null,
      });
      expect((await get(plan['A2']!)).replaced_at).toEqual(expect.any(String));
      expect(await get(plan['A3']!)).toMatchObject({ state: 'upcoming', effective_to: null });
      expect(await get(plan['A1']!)).toMatchObject({ state: 'in_use', effective_to: tomorrow });
      expect(await billed(ids['s1']!, d2)).toEqual([`#${plan['A3']} 8000`]);
    });

    it('another start date keeps the upcoming prices and slots in between', async () => {
      plan['A4'] = (await create('admin', d4, 9000)).body.id;
      plan['A5'] = (await create('admin', tomorrow, 2000)).body.id;
      expect(await get(plan['A1']!)).toMatchObject({ effective_to: today });
      expect(await get(plan['A5']!)).toMatchObject({ state: 'upcoming', effective_to: tomorrow });
      expect(await get(plan['A3']!)).toMatchObject({ state: 'upcoming', effective_to: d3 });
      expect(await get(plan['A4']!)).toMatchObject({ state: 'upcoming', effective_to: null });
      expect(await billed(ids['s1']!, today)).toEqual([`#${plan['A1']} 4000`]);
      expect(await billed(ids['s1']!, tomorrow)).toEqual([`#${plan['A5']} 3000`]);
      expect(await billed(ids['s1']!, d3)).toEqual([`#${plan['A3']} 8000`]);
      expect(await billed(ids['s1']!, d4)).toEqual([`#${plan['A4']} 10000`]);
    });

    it('the old PUT /tariffs creates a price the same way', async () => {
      const r = await call('admin', 'PUT', '/tariffs', { effective_from: d5, periods: bands(500) });
      expect(r.status).toBe(200);
      const [row] = await q(
        `SELECT id::text AS id, created_by IS NOT NULL AS by FROM tariff_versions
         WHERE operator_id=$1 AND site_id IS NULL AND effective_from=$2::date`,
        [ids['opA'], d5],
      );
      expect(row.by).toBe(true);
      expect(await get(plan['A4']!)).toMatchObject({ effective_to: d4 });
      expect(await billed(ids['s1']!, d5)).toEqual([`#${row.id} 1500`]);
    });

    it('nothing can be edited, deleted or re-applied', async () => {
      for (const [method, path] of [
        ['PATCH', `/tariff-plans/${plan['A3']}`],
        ['DELETE', `/tariff-plans/${plan['A3']}`],
        ['POST', `/tariff-plans/${plan['A3']}/activate`],
      ] as const)
        expect([404, 405]).toContain((await call('admin', method, path, {})).status);
    });
  });

  describe('Operator: its own site', () => {
    it('cannot create the default, another site, or a site price for today', async () => {
      expect((await create('staff', d2, 1, { site_id: null })).body).toMatchObject({
        error: 'forbidden',
      });
      expect((await create('staff', d2, 1, { site_id: ids['s2'] })).status).toBe(404);
      expect((await create('staff', today, 1)).body).toMatchObject({
        error: 'effective_from_in_past',
      });
    });

    it('creates its site price from tomorrow; the same day again replaces it', async () => {
      const first = await create('staff', tomorrow, 4100);
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({
        scope: 'site',
        site_id: ids['s1'],
        site_code: 'Q1',
        state: 'upcoming',
        created_by: { full_name: 'Nhân viên Q1' },
      });
      const second = await create('staff', tomorrow, 4200);
      plan['O1'] = first.body.id;
      plan['O2'] = second.body.id;
      expect(await get(plan['O1']!, 'staff')).toMatchObject({
        state: 'replaced',
        replaced_by: plan['O2'],
      });
      expect(await billed(ids['s1']!, today)).toEqual([`#${plan['A1']} 4000`]);
      expect(await billed(ids['s1']!, tomorrow)).toEqual([`#${plan['O2']} 5200`]);
      // The Admin's price for another site is not visible to this account.
      const other = await create('admin', tomorrow, 100, { site_id: ids['s2'] });
      expect((await call('staff', 'GET', `/tariff-plans/${other.body.id}`)).status).toBe(404);
      const list = await call('staff', 'GET', '/tariff-plans?page_size=100');
      expect(list.body.items.some((p: any) => p.site_id === ids['s2'])).toBe(false);
      expect(list.body.items.some((p: any) => p.scope === 'default')).toBe(true);
    });

    it('board: what the site uses today and next, and the default', async () => {
      const b = await call('staff', 'GET', '/tariff-plans/current');
      expect(b.status).toBe(200);
      expect(b.body).toMatchObject({
        source: 'operator',
        site: { current: null, upcoming: [{ id: plan['O2'] }] },
        default: { current: { id: plan['A1'] } },
      });
      expect(b.body.default.upcoming.map((p: any) => p.id)).toEqual([
        plan['A5'],
        plan['A3'],
        plan['A4'],
        expect.any(String),
      ]);
    });

    it('"use the default" replaces the same-day own price, ends the open one, keeps later ones', async () => {
      plan['O3'] = (await create('staff', d3, 4300)).body.id;
      plan['O4'] = (await create('staff', d5, 4500)).body.id;
      const r = await call('staff', 'POST', '/tariff-plans/use-default', { effective_from: d3 });
      expect(r.status).toBe(200);
      expect(await get(plan['O3']!, 'staff')).toMatchObject({
        state: 'replaced',
        replaced_by: null,
      });
      expect(await get(plan['O2']!, 'staff')).toMatchObject({ effective_to: d2 });
      expect(await billed(ids['s1']!, d2)).toEqual([`#${plan['O2']} 5200`]);
      expect(await billed(ids['s1']!, d3)).toEqual([`#${plan['A3']} 8000`]);
      expect(await billed(ids['s1']!, d5)).toEqual([`#${plan['O4']} 5500`]);
      expect(
        (await call('staff', 'POST', '/tariff-plans/use-default', { effective_from: today })).body,
      ).toMatchObject({ error: 'effective_from_in_past' });
    });

    it('"use the default" needs a default in force (409 no_default_tariff)', async () => {
      await create('admin', tomorrow, 1, { site_id: ids['sB'] }, ids['opB']);
      expect(
        (
          await call(
            'admin',
            'POST',
            '/tariff-plans/use-default',
            { site_id: ids['sB'], effective_from: d2 },
            ids['opB'],
          )
        ).body,
      ).toMatchObject({ error: 'no_default_tariff' });
      // Another Operator's site is not found from operator A's path.
      expect((await create('admin', d2, 1, { site_id: ids['sB'] })).status).toBe(404);
    });
  });

  describe('list filters', () => {
    it('scope, site, state and date filters; newest first; paging; bad input', async () => {
      const ids2 = async (query: string) =>
        (await call('admin', 'GET', `/tariff-plans?page_size=100&${query}`)).body.items.map(
          (p: any) => p.id,
        );
      expect(await ids2('state=replaced')).toEqual([plan['O3'], plan['A2'], plan['O1']]);
      expect(await ids2(`scope=site&site_id=${ids['s1']}&state=upcoming`)).toEqual([
        plan['O4'],
        plan['O2'],
      ]);
      expect(await ids2('scope=default&state=in_use')).toEqual([plan['A1']]);
      // In force (or replaced) on a day of the range.
      expect(await ids2(`scope=default&from=${d3}&to=${d3}`)).toEqual([plan['A3']]);
      expect(await ids2(`scope=default&from=${d2}&to=${d2}`)).toEqual([plan['A3'], plan['A2']]);
      const page = await call('admin', 'GET', '/tariff-plans?scope=default&page_size=2&page=2');
      expect(page.body).toMatchObject({ total: 6, page: 2, page_size: 2 });
      expect(page.body.items).toHaveLength(2);
      for (const bad of [
        'state=draft',
        'scope=x',
        'q=gia',
        'from=2026-13-01',
        `from=${d3}&to=${today}`,
      ])
        expect((await call('admin', 'GET', `/tariff-plans?${bad}`)).status).toBe(400);
    });
  });

  describe('promotions record who made and ended them', () => {
    it('created_by and ended_by from the Admin token; Operator reads them, cannot write', async () => {
      const now = Date.now();
      const created = await call('admin', 'POST', '/promotions', {
        promotion_code: 'T210C',
        discount_type: 'percent',
        discount_value: 10,
        valid_from: new Date(now).toISOString(),
        valid_to: new Date(now + 86_400_000).toISOString(),
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        created_by: { full_name: 'Quản trị A' },
        ended_by: null,
      });
      const ended = await call('admin', 'POST', `/promotions/${created.body.id}/deactivate`, {});
      expect(ended.body).toMatchObject({ active: false, ended_by: { full_name: 'Quản trị A' } });
      const list = await call('staff', 'GET', '/promotions?q=t210c');
      expect(list.body.items[0]).toMatchObject({
        promotion_code: 'T210C',
        created_by: { full_name: 'Quản trị A' },
        ended_by: { full_name: 'Quản trị A' },
      });
      expect(
        (await call('staff', 'POST', `/promotions/${created.body.id}/deactivate`, {})).status,
      ).toBe(403);
    });
  });

  it('rows written outside the API (seed SQL) become prices before any plan route', async () => {
    const op = ids['opB']!;
    for (const site of [null, ids['sB']])
      await q(
        `INSERT INTO tariff_periods(operator_id,site_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
         VALUES($1,$2,'normal','00:00','24:00',$3,$4::date)`,
        [op, site, site ? 4200 : 3900, d4],
      );
    const list = await call('admin', 'GET', `/tariff-plans?from=${d4}&to=${d4}`, undefined, op);
    expect(list.status).toBe(200);
    expect(
      list.body.items
        .filter((p: any) => p.effective_from === d4)
        .map((p: any) => [p.scope, p.min_price_vnd, p.created_by])
        .sort(),
    ).toEqual(
      [
        ['default', 3900, null],
        ['site', 4200, null],
      ].sort(),
    );
    expect(
      await q(
        'SELECT count(*)::int AS n FROM tariff_periods WHERE operator_id=$1 AND tariff_version_id IS NULL',
        [op],
      ),
    ).toEqual([{ n: 0 }]);
    // Idempotent: a second read adds nothing.
    expect(
      (await call('admin', 'GET', `/tariff-plans?from=${d4}&to=${d4}`, undefined, op)).body.total,
    ).toBe(list.body.total);
  });
});
