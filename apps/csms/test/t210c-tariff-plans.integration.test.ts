/**
 * T210c — named tariff plans ("Biểu giá") over real HTTP and Postgres. The Admin writes the company
 * default and any site's plans (/api/admin/v1/operators/{id}/tariff-plans…); an Operator account
 * writes its own site's plans and reads the default (/api/operator/v1/tariff-plans…). A draft never
 * reaches billing; activating writes `tariff_periods` with the old PUT /tariffs rules, and billing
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
  /** The price billing uses for `site` at 12:00 on `day`, and which plan it comes from. */
  async function billed(site: string, day: string) {
    const r = await q(
      `SELECT t.price_per_kwh_vnd::int AS price, p.name FROM tariff_periods t
       LEFT JOIN tariff_plans p ON p.id=t.plan_id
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
      "INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,'manager',$3)",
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
    ({ today, tomorrow, d2, d3 } = (
      await q(
        `SELECT to_char(t,'YYYY-MM-DD') AS today,to_char(t+1,'YYYY-MM-DD') AS tomorrow,
           to_char(t+2,'YYYY-MM-DD') AS d2,to_char(t+3,'YYYY-MM-DD') AS d3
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

  describe('Admin: company default', () => {
    it('creates a draft that billing never sees, with its creator', async () => {
      const r = await call('admin', 'POST', '/tariff-plans', {
        name: '  Giá điện   chung 2027 ',
        periods: bands(2000),
      });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({
        name: 'Giá điện chung 2027',
        scope: 'default',
        site_id: null,
        state: 'draft',
        effective_from: null,
        band_count: 3,
        min_price_vnd: 2000,
        max_price_vnd: 4000,
        created_by: { full_name: 'Quản trị A' },
        can_edit: true,
        locked: false,
        ranges: [],
      });
      ids['def'] = r.body.id;
      expect(await q('SELECT 1 FROM tariff_periods WHERE plan_id=$1', [ids['def']])).toEqual([]);
      expect(await billed(ids['s1']!, today)).toEqual([]);
    });

    it('rejects a name taken in the same scope (any case), gaps and unknown keys', async () => {
      expect(
        (
          await call('admin', 'POST', '/tariff-plans', {
            name: 'giá điện chung 2027',
            periods: bands(1),
          })
        ).body,
      ).toMatchObject({ error: 'tariff_plan_name_taken' });
      expect(
        (
          await call('admin', 'POST', '/tariff-plans', {
            name: 'Thiếu giờ',
            periods: bands(1).slice(0, 2),
          })
        ).body,
      ).toMatchObject({ error: 'tariff_gap_or_overlap' });
      expect(
        (await call('admin', 'POST', '/tariff-plans', { name: 'X', periods: bands(1), extra: 1 }))
          .status,
      ).toBe(400);
      expect(
        (await call('admin', 'POST', '/tariff-plans', { name: ' ', periods: bands(1) })).status,
      ).toBe(400);
    });

    it('sets it in use from today; billing uses it; bands and delete are then locked', async () => {
      const r = await call('admin', 'POST', `/tariff-plans/${ids['def']}/activate`, {
        effective_from: today,
      });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        state: 'in_use',
        effective_from: today,
        effective_to: null,
        locked: true,
        ranges: [{ effective_from: today, effective_to: null }],
      });
      expect(await billed(ids['s1']!, today)).toEqual(['Giá điện chung 2027 3000']);
      expect(
        (await call('admin', 'PATCH', `/tariff-plans/${ids['def']}`, { periods: bands(9) })).body,
      ).toMatchObject({ error: 'tariff_plan_locked' });
      expect((await call('admin', 'DELETE', `/tariff-plans/${ids['def']}`)).body).toMatchObject({
        error: 'tariff_plan_in_use',
      });
      const renamed = await call('admin', 'PATCH', `/tariff-plans/${ids['def']}`, {
        name: 'Giá chung EVN 2027',
      });
      expect(renamed.status).toBe(200);
      expect(renamed.body.name).toBe('Giá chung EVN 2027');
      expect(await billed(ids['s1']!, today)).toEqual(['Giá chung EVN 2027 3000']);
    });

    it('the old PUT /tariffs makes a named plan; the same PUT twice gives the same plan', async () => {
      const body = { effective_from: d3, periods: bands(2100) };
      expect((await call('admin', 'PUT', '/tariffs', body)).status).toBe(200);
      expect((await call('admin', 'PUT', '/tariffs', body)).status).toBe(200);
      const name = `Biểu giá chung từ ${d3.split('-').reverse().join('/')}`;
      const plans = await q('SELECT id FROM tariff_plans WHERE name=$1', [name]);
      expect(plans).toHaveLength(1);
      expect(await billed(ids['s1']!, d3)).toEqual([`${name} 3100`]);
      // Clean up: deleting the upcoming plan gives the default its open end back.
      const del = await call('admin', 'DELETE', `/tariff-plans/${plans[0].id}`);
      expect(del.status).toBe(204);
      expect(await billed(ids['s1']!, d3)).toEqual(['Giá chung EVN 2027 3000']);
      expect(
        (await call('admin', 'GET', `/tariff-plans/${ids['def']}`)).body.effective_to,
      ).toBeNull();
    });
  });

  describe('Operator: its own site', () => {
    it('lists its site and the default (read-only) but not another site', async () => {
      const other = await call('admin', 'POST', '/tariff-plans', {
        name: 'Giá Q2',
        site_id: ids['s2'],
        periods: bands(2600),
      });
      expect(other.status).toBe(201);
      ids['q2'] = other.body.id;
      const r = await call('staff', 'GET', '/tariff-plans');
      expect(r.status).toBe(200);
      expect(r.body.items.map((p: any) => [p.name, p.can_edit])).toEqual([
        ['Giá chung EVN 2027', false],
      ]);
      expect((await call('staff', 'GET', `/tariff-plans/${ids['q2']}`)).status).toBe(404);
      expect((await call('staff', 'GET', `/tariff-plans?site_id=${ids['s2']}`)).status).toBe(404);
      // The Admin sees every scope.
      const all = await call('admin', 'GET', '/tariff-plans');
      expect(all.body.items.map((p: any) => p.name)).toEqual(['Giá chung EVN 2027', 'Giá Q2']);
    });

    it('cannot write the default', async () => {
      expect(
        (await call('staff', 'PATCH', `/tariff-plans/${ids['def']}`, { name: 'Đổi' })).status,
      ).toBe(403);
      expect((await call('staff', 'DELETE', `/tariff-plans/${ids['def']}`)).status).toBe(403);
      expect(
        (
          await call('staff', 'POST', '/tariff-plans', {
            name: 'Chung',
            site_id: null,
            periods: bands(1),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call('staff', 'POST', '/tariff-plans', {
            name: 'Trạm khác',
            site_id: ids['s2'],
            periods: bands(1),
          })
        ).status,
      ).toBe(404);
    });

    it('creates and activates its site plan from tomorrow (never today)', async () => {
      const r = await call('staff', 'POST', '/tariff-plans', {
        name: 'Giá trạm Q1',
        periods: bands(3000),
      });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({
        scope: 'site',
        site_id: ids['s1'],
        site_code: 'Q1',
        can_edit: true,
        created_by: { full_name: 'Nhân viên Q1' },
      });
      ids['q1'] = r.body.id;
      const path = `/tariff-plans/${ids['q1']}/activate`;
      expect((await call('staff', 'POST', path, { effective_from: today })).body).toMatchObject({
        error: 'effective_from_in_past',
      });
      const on = await call('staff', 'POST', path, { effective_from: tomorrow });
      expect(on.body).toMatchObject({ state: 'upcoming', effective_from: tomorrow });
      expect(await billed(ids['s1']!, today)).toEqual(['Giá chung EVN 2027 3000']);
      expect(await billed(ids['s1']!, tomorrow)).toEqual(['Giá trạm Q1 4000']);
      // Another site keeps the default.
      expect(await billed(ids['s2']!, tomorrow)).toEqual(['Giá chung EVN 2027 3000']);
    });

    it('editing an upcoming plan rewrites its rows', async () => {
      const r = await call('staff', 'PATCH', `/tariff-plans/${ids['q1']}`, {
        periods: bands(3300),
      });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ state: 'upcoming', min_price_vnd: 3300 });
      expect(await billed(ids['s1']!, tomorrow)).toEqual(['Giá trạm Q1 4300']);
    });

    it('board: what the site uses today and next, and the default', async () => {
      const r = await call('staff', 'GET', '/tariff-plans/current');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        source: 'operator',
        site: { current: null, upcoming: [{ name: 'Giá trạm Q1', effective_from: tomorrow }] },
        default: {
          current: { name: 'Giá chung EVN 2027', periods: bands(2000) },
          upcoming: [],
        },
      });
      expect(
        (await call('staff', 'GET', `/tariff-plans/current?site_id=${ids['s2']}`)).status,
      ).toBe(404);
      // The Admin asks for any site.
      const q2 = await call('admin', 'GET', `/tariff-plans/current?site_id=${ids['s2']}`);
      expect(q2.body).toMatchObject({ source: 'operator', site: { current: null } });
    });

    it('a later plan ends the previous one; deleting it gives the end back', async () => {
      const r = await call('staff', 'POST', '/tariff-plans', {
        name: 'Giá Q1 mùa hè',
        periods: bands(3500),
      });
      ids['q1b'] = r.body.id;
      await call('staff', 'POST', `/tariff-plans/${ids['q1b']}/activate`, { effective_from: d3 });
      expect((await call('staff', 'GET', `/tariff-plans/${ids['q1']}`)).body.effective_to).toBe(d2);
      expect(await billed(ids['s1']!, d3)).toEqual(['Giá Q1 mùa hè 4500']);
      expect((await call('staff', 'DELETE', `/tariff-plans/${ids['q1b']}`)).status).toBe(204);
      expect((await call('staff', 'GET', `/tariff-plans/${ids['q1b']}`)).status).toBe(404);
      expect(
        (await call('staff', 'GET', `/tariff-plans/${ids['q1']}`)).body.effective_to,
      ).toBeNull();
      expect(await billed(ids['s1']!, d3)).toEqual(['Giá trạm Q1 4300']);
    });

    it('"use the default" ends the site price the day before; billing falls back', async () => {
      expect(
        (await call('staff', 'POST', '/tariff-plans/use-default', { effective_from: today })).body,
      ).toMatchObject({ error: 'effective_from_in_past' });
      const r = await call('staff', 'POST', '/tariff-plans/use-default', { effective_from: d2 });
      expect(r.status).toBe(200);
      expect((await call('staff', 'GET', `/tariff-plans/${ids['q1']}`)).body).toMatchObject({
        effective_from: tomorrow,
        effective_to: tomorrow,
      });
      expect(await billed(ids['s1']!, tomorrow)).toEqual(['Giá trạm Q1 4300']);
      expect(await billed(ids['s1']!, d2)).toEqual(['Giá chung EVN 2027 3000']);
    });

    it('"use the default" needs a default in force (409 no_default_tariff)', async () => {
      const plan = await call(
        'admin',
        'POST',
        '/tariff-plans',
        { name: 'B riêng', site_id: ids['sB'], periods: bands(1) },
        ids['opB'],
      );
      await call(
        'admin',
        'POST',
        `/tariff-plans/${plan.body.id}/activate`,
        { effective_from: tomorrow },
        ids['opB'],
      );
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
      expect(
        (
          await call('admin', 'POST', '/tariff-plans', {
            name: 'X',
            site_id: ids['sB'],
            periods: bands(1),
          })
        ).status,
      ).toBe(404);
    });
  });

  describe('list filters', () => {
    it('search ignores accents and case; scope, state and site filters; paging', async () => {
      const names = async (query: string) =>
        (await call('admin', 'GET', `/tariff-plans?${query}`)).body.items.map((p: any) => p.name);
      expect(await names('q=GIA CHUNG')).toEqual(['Giá chung EVN 2027']);
      expect(await names('scope=default')).toEqual(['Giá chung EVN 2027']);
      expect(await names(`scope=site&site_id=${ids['s1']}`)).toEqual(['Giá trạm Q1']);
      expect(await names('state=draft')).toEqual(['Giá Q2']);
      expect(await names('state=upcoming')).toEqual(['Giá trạm Q1']);
      expect(await names(`from=${d2}&to=${d3}`)).toEqual(['Giá chung EVN 2027']);
      const page = await call('admin', 'GET', '/tariff-plans?page_size=1&page=2');
      expect(page.body).toMatchObject({ total: 3, page: 2, page_size: 1 });
      expect(page.body.items).toHaveLength(1);
      for (const bad of ['state=x', 'scope=x', 'from=2026-13-01', `from=${d3}&to=${today}`, 'x=1'])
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

  it('rows written outside the API (seed SQL) are adopted as named plans before any plan route', async () => {
    const op = ids['opB']!;
    // A draft already holds the name the adopted default would get.
    const draft = await call(
      'admin',
      'POST',
      '/tariff-plans',
      {
        name: `Biểu giá chung từ ${today.split('-').reverse().join('/')}`,
        site_id: null,
        periods: bands(1000),
      },
      op,
    );
    expect(draft.status).toBe(201);
    for (const site of [null, ids['sB']])
      await q(
        `INSERT INTO tariff_periods(operator_id,site_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
         VALUES($1,$2,'normal','00:00','24:00',$3,$4::date)`,
        [op, site, site ? 4200 : 3900, today],
      );
    const list = await call('admin', 'GET', '/tariff-plans', undefined, op);
    expect(list.status).toBe(200);
    const dmy = today.split('-').reverse().join('/');
    // (Plans made by earlier cases for this Operator are left out.)
    const named = list.body.items.filter((p: any) => p.name.startsWith('Biểu giá'));
    expect(named.map((p: any) => [p.name, p.state]).sort()).toEqual(
      [
        [`Biểu giá B1 từ ${dmy}`, 'in_use'],
        [`Biểu giá chung từ ${dmy}`, 'draft'],
        [`Biểu giá chung từ ${dmy} (2)`, 'in_use'],
      ].sort(),
    );
    expect(
      await q(
        'SELECT count(*)::int AS n FROM tariff_periods WHERE operator_id=$1 AND plan_id IS NULL',
        [op],
      ),
    ).toEqual([{ n: 0 }]);
    // Idempotent: a second read adds nothing.
    expect((await call('admin', 'GET', '/tariff-plans', undefined, op)).body.total).toBe(
      list.body.total,
    );
  });
});
