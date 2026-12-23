/**
 * FE-12 — screen 23 session queues over real HTTP (ConsoleServer → operator API) and Postgres:
 * GET /api/operator/v1/sessions?queue=unattributed|review, POST …/sessions/{id}/assign|close|resolve.
 * The routes only wrap Trí's services (BE-18, BE-24); these tests cover what the wrapper adds:
 * token → actor (never a body field), lists scoped to the token's Operator (BR-P16), paging,
 * input checks, error statuses. Business rules themselves are tested in be24 / be18.
 * Needs DATABASE_URL; resets its schema.
 */
import { randomBytes } from 'node:crypto';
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
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { SessionReviewService } from '../src/sessions/session-review.service.js';
import { UnattributedSessionService } from '../src/sessions/unattributed-session.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { assignStaffSites } from './helpers/staff-sites.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'fe12', audience: 'dashboard' };

describeDb('FE-12 operator session queues (screen 23; UC-OPS-05, F-12, STM-1 #17)', () => {
  let db: Db;
  let server: ConsoleServer;
  let commands: ConsoleCommands;
  let base = '';
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  let txNo = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const r = await fetch(`${base}/api/operator/v1${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: (await r.json()) as any };
  }
  const get = (path: string, token?: string) => call('GET', path, token);
  const post = (path: string, token: string | undefined, body: unknown) =>
    call('POST', path, token, body);

  /** A stopped session on Operator `op`'s charge point. */
  async function session(key: string, op: 'A' | 'B', status: string, origin = 'rfid') {
    txNo += 1;
    ids[key] = (
      await q(
        `INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
           status,meter_start_wh,meter_stop_wh,energy_wh,cp_started_at,received_started_at,cp_stopped_at,received_stopped_at)
         VALUES($1,$2,$3,1,$4,$5,'unattributed',$6,0,2000,2000,now()-interval '1 hour',now()-interval '1 hour',
           now()-($1::int*interval '1 minute'),now()-($1::int*interval '1 minute'))
         RETURNING id::text AS id`,
        [txNo, ids[`cp${op}`], ids[`c${op}`], `FE12-${key}`, origin, status],
      )
    )[0].id;
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    for (const op of ['A', 'B'] as const) {
      ids[`op${op}`] = (
        await q(
          'INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id::text AS id',
          [`040000000${op === 'A' ? 1 : 2}`, `Operator ${op}`],
        )
      )[0].id;
      const site = (
        await q(
          `INSERT INTO sites(site_code,operator_id,site_name,address,latitude,longitude)
           VALUES($1,$2,$3,'x',10.7,106.7) RETURNING id::text AS id`,
          [`FE12-${op}`, ids[`op${op}`], `Tram ${op}`],
        )
      )[0].id;
      ids[`cp${op}`] = (
        await q(
          `INSERT INTO charge_points(serial_number,site_id,model,lifecycle)
           VALUES($1,$2,'D1-120','in_service') RETURNING id::text AS id`,
          [`FE12-CP-${op}`, site],
        )
      )[0].id;
      ids[`c${op}`] = (
        await q(
          `INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw)
           VALUES($1,1,'ccs2',60) RETURNING id::text AS id`,
          [ids[`cp${op}`]],
        )
      )[0].id;
      ids[`staff${op}`] = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash)
           VALUES($1,$2,'operator_staff',$3) RETURNING id::text AS id`,
          [`staff${op.toLowerCase()}@fe12.test`, `Staff ${op}`, hash],
        )
      )[0].id;
      await q(
        "INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'technician')",
        [ids[`staff${op}`], ids[`op${op}`]],
      );
    }
    for (const [key, credit] of [
      ['driver', true],
      ['noCredit', false],
    ] as const) {
      ids[key] = (
        await q(
          "INSERT INTO users(email,full_name,role) VALUES($1,$2,'driver') RETURNING id::text AS id",
          [`${key}@fe12.test`, key],
        )
      )[0].id;
      await q(
        "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t',now())",
        [ids[key]],
      );
      if (credit)
        await q(
          "INSERT INTO credit_accounts(driver_id,status,balance_vnd) VALUES($1,'active',200000)",
          [ids[key]],
        );
    }
    // Operator A: three unattributed (one free vend) and one in review. Operator B: one of each.
    await session('A1', 'A', 'closed');
    await session('A2', 'A', 'closed');
    await session('Afree', 'A', 'closed', 'free_vend');
    await session('Areview', 'A', 'review');
    await session('B1', 'B', 'closed');
    await session('Breview', 'B', 'review');

    // T209 (BR-P58): every Operator account needs its one site.
    await assignStaffSites(db.$client);
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
    };
    const registry = new ConnectionRegistry(db);
    // T148 (#218): settlement needs the ledger, loyalty and charge policy (same fixture as BE-24).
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
    commands = new ConsoleCommands(
      db,
      registry,
      undefined,
      new SessionReviewService(db, settlement),
      new UnattributedSessionService(db, settlement),
    );
    server = new ConsoleServer(config, new ConsoleQueries(db, config, registry), commands, db);
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const op of ['a', 'b']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `staff${op}@fe12.test`, password: PASSWORD }),
      });
      tokens[op] = ((await r.json()) as any).access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('401 without a token', async () => {
    expect((await get('/sessions')).status).toBe(401);
    expect((await post(`/sessions/${ids['A1']}/close`, undefined, {})).status).toBe(401);
  });

  it('lists only the Operator’s queue, newest first, with the free-vend blocker and paging', async () => {
    const a = (await get('/sessions?queue=unattributed', tokens['a'])).body;
    // An unattributed session still in `review` is in both queues (BE-24 STOPPED_STATUSES).
    expect(a).toMatchObject({ queue: 'unattributed', total: 4, page: 1, page_size: 50 });
    expect(a.items.map((s: any) => s.session_id)).toEqual([
      ids['A1'],
      ids['A2'],
      ids['Afree'],
      ids['Areview'],
    ]);
    expect(a.items[0]).toMatchObject({
      charge_point_serial: 'FE12-CP-A',
      charge_point_id: ids['cpA'],
      site_id: expect.stringMatching(/^[1-9][0-9]*$/),
      site_name: 'Tram A',
      connector_no: 1,
      id_tag: '***2-A1', // T236: Operator chỉ thấy 4 ký tự cuối của idTag
      energy_wh: 2000,
      not_assignable_reason: null,
    });
    expect(a.items[0]).not.toHaveProperty('operator_id');
    expect(a.items[2].not_assignable_reason).toBe('free_vend_not_billable');
    // Explicit queues retain the decision projection.
    const b = (await get('/sessions?queue=unattributed', tokens['b'])).body;
    expect(b.items.map((s: any) => s.session_id)).toEqual([ids['B1'], ids['Breview']]);
    const review = (await get('/sessions?queue=review', tokens['a'])).body;
    expect(review).toMatchObject({ queue: 'review', total: 1 });
    expect(review.items[0]).toMatchObject({
      session_id: ids['Areview'],
      stopped: true,
      charge_point_id: ids['cpA'],
      site_name: 'Tram A',
    });
    const page2 = (await get('/sessions?queue=unattributed&page=2&page_size=2', tokens['a'])).body;
    expect(page2).toMatchObject({ total: 4, page: 2, page_size: 2 });
    expect(page2.items.map((s: any) => s.session_id)).toEqual([ids['Afree'], ids['Areview']]);
  });

  it('T223 general list marks sessions waiting for a decision and filters them (needs_action)', async () => {
    const all = (await get('/sessions', tokens['a'])).body;
    const byId = Object.fromEntries(all.items.map((x: any) => [x.id, x]));
    // Same rules as the two queues: unattributed + stopped + undecided → assign; review → resolve.
    expect(byId[ids['A1']!]).toMatchObject({
      needs_action: ['assign'],
      not_assignable_reason: null,
    });
    expect(byId[ids['Afree']!]).toMatchObject({
      needs_action: ['assign'],
      not_assignable_reason: 'free_vend_not_billable',
    });
    expect(byId[ids['Areview']!].needs_action).toEqual(['assign', 'resolve']);
    // A billed session that needs nothing.
    txNo += 1;
    const [billed] = await q(
      `INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
         status,meter_start_wh,meter_stop_wh,energy_wh,cp_started_at,received_started_at,cp_stopped_at,received_stopped_at)
       VALUES($1,$2,$3,1,'FE12-billed','rfid','csms_billed','reconciled',0,1000,1000,now()-interval '3 hours',
         now()-interval '3 hours',now()-interval '2 hours',now()-interval '2 hours') RETURNING id::text AS id`,
      [txNo, ids['cpA'], ids['cA']],
    );
    try {
      const listed = (await get('/sessions', tokens['a'])).body.items.find(
        (x: any) => x.id === billed.id,
      );
      expect(listed).toMatchObject({ needs_action: [], not_assignable_reason: null });
      const pending = (await get('/sessions?needs_action=true', tokens['a'])).body;
      expect(pending.total).toBe(4);
      expect(pending.items.map((x: any) => x.id)).not.toContain(billed.id);
      expect(
        (await get('/sessions?needs_action=true&status=review', tokens['a'])).body.items.map(
          (x: any) => x.id,
        ),
      ).toEqual([ids['Areview']]);
      // Another Operator's site is never counted.
      expect((await get('/sessions?needs_action=true', tokens['b'])).body.total).toBe(2);
      for (const bad of ['needs_action=yes', 'needs_action=true&needs_action=true'])
        expect((await get('/sessions?' + bad, tokens['a'])).status).toBe(400);
    } finally {
      // Inserting a reconciled session queues its settlement job; remove both.
      await q('DELETE FROM charge_settlement_jobs WHERE session_id=$1', [billed.id]);
      await q('DELETE FROM sessions WHERE id=$1', [billed.id]);
    }
  });

  it('T222 general list filters all own-site sessions with uncapped totals and stable database paging', async () => {
    const all = await get('/sessions', tokens['a']);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(4);
    expect(all.body.items.map((x: any) => x.id)).toEqual([
      ids['Areview'],
      ids['Afree'],
      ids['A2'],
      ids['A1'],
    ]);
    expect(all.body.items[0]).not.toHaveProperty('driver');
    for (const query of [
      'status=review',
      `charge_point_id=${ids['cpA']}&connector_id=${ids['cA']}&status=review&payment_mode=unattributed`,
    ]) {
      const result = await get('/sessions?' + query, tokens['a']);
      expect(result.status).toBe(200);
      expect(result.body.total).toBe(1);
      expect(result.body.items[0].id).toBe(ids['Areview']);
    }
    expect((await get(`/sessions?charge_point_id=${ids['cpB']}`, tokens['a'])).body.total).toBe(0);
    expect(
      (await get(`/sessions?charge_point_id=${ids['cpA']}&connector_id=${ids['cB']}`, tokens['a']))
        .body.total,
    ).toBe(0);
    const at = all.body.items[0].started_at;
    expect(
      (await get('/sessions?' + new URLSearchParams({ from: at, status: 'review' }), tokens['a']))
        .body.total,
    ).toBe(1);
    expect(
      (await get('/sessions?' + new URLSearchParams({ to: at, status: 'review' }), tokens['a']))
        .body.total,
    ).toBe(0);
    const offset = new Date(Date.parse(at) + 7 * 3600000).toISOString().replace('Z', '+07:00');
    expect(
      (
        await get(
          '/sessions?' + new URLSearchParams({ from: offset, status: 'review' }),
          tokens['a'],
        )
      ).body.total,
    ).toBe(1);
    const second = await get('/sessions?page=2&page_size=2', tokens['a']);
    expect(second.body.items.map((x: any) => x.id)).toEqual([ids['A2'], ids['A1']]);
    const beyond = await get('/sessions?page=100&page_size=100', tokens['a']);
    expect(beyond.body).toMatchObject({ total: 4, items: [] });
    await q(
      `INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,status,meter_start_wh,cp_started_at,received_started_at)
      SELECT 10000+n,$1,$2,1,'bulk-'||n,'rfid','unattributed','reconciled',0,'2026-01-01'::timestamptz+n*interval '1 second','2026-01-01'::timestamptz+n*interval '1 second' FROM generate_series(1,501) n`,
      [ids['cpA'], ids['cA']],
    );
    const large = await get('/sessions?status=reconciled&page=6&page_size=100', tokens['a']);
    expect(large.body).toMatchObject({ total: 501, page: 6 });
    expect(large.body.items).toHaveLength(1);
  });

  it('T222 history is current-site scoped, paged, filtered and does not fabricate legacy rows', async () => {
    const path = `/sessions/${ids['A1']}/status-history`;
    expect((await get(path, tokens['a'])).body).toMatchObject({ items: [], total: 0 });
    await q(
      `INSERT INTO session_status_history(session_id,from_status,to_status,event,actor,note,occurred_at)
      VALUES($1,'active','closed','STOP_TRANSACTION','station','internal','2026-12-01T01:00:00Z'),
      ($1,'closed','reconciled','RECONCILE_OK','system','internal','2026-12-01T01:00:00Z')`,
      [ids['A1']],
    );
    const h = await get(path + '?page_size=1', tokens['a']);
    expect(h.status).toBe(200);
    expect(h.body).toMatchObject({ total: 2, page_size: 1 });
    expect(h.body.items[0]).toMatchObject({ event: 'RECONCILE_OK', note: 'internal' });
    expect(
      (await get(path + '?event=STOP_TRANSACTION&from_status=active&to_status=closed', tokens['a']))
        .body.total,
    ).toBe(1);
    expect((await get(path + '?page=9', tokens['a'])).body).toMatchObject({ total: 2, items: [] });
    expect((await get(path, tokens['b'])).status).toBe(404);
    expect((await get(path + '?unknown=1', tokens['b'])).status).toBe(404);
    expect((await get('/sessions/999999/status-history', tokens['a'])).status).toBe(404);
    expect((await get(path + '?bad=1')).status).toBe(401);
    for (const query of [
      'bad=1',
      'event=x&event=x',
      'page=0',
      'to_status=bogus',
      'from=2026-02-30T00:00:00Z',
    ])
      expect((await get(path + '?' + query, tokens['a'])).status).toBe(400);
  });

  it('T241 meter values: own-site read-only in detail and collection; other site 404; pauses / records stay Admin-only', async () => {
    await q(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit)
       SELECT $1,now()-n*interval '1 minute',now()-n*interval '1 minute','Energy.Active.Import.Register',n*100,'Wh'
       FROM generate_series(1,3) n`,
      [ids['Areview']],
    );
    await q(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit)
       VALUES($1,now(),now(),'Power.Active.Import',7.2,'kW')`,
      [ids['Areview']],
    );
    const detail = await get(`/sessions/${ids['Areview']}`, tokens['a']);
    expect(detail.status).toBe(200);
    expect(detail.body.meter_values).toHaveLength(4);
    expect(detail.body.meter_values_total).toBe(4);
    expect(detail.body.meter_values[0]).toMatchObject({
      measurand: 'Power.Active.Import',
      value: 7.2,
      unit: 'kW',
    });
    for (const k of ['pauses', 'reconciliation_records', 'driver', 'corrections'])
      expect(detail.body).not.toHaveProperty(k);
    // A session with no samples still carries the (empty) fields.
    expect((await get(`/sessions/${ids['A1']}`, tokens['a'])).body).toMatchObject({
      meter_values: [],
      meter_values_total: 0,
    });

    const path = `/sessions/${ids['Areview']}/meter-values`;
    const page = await get(
      path + '?page_size=2&measurand=Energy.Active.Import.Register',
      tokens['a'],
    );
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ total: 3, page: 1, page_size: 2 });
    expect(page.body.items).toHaveLength(2);
    expect(page.body.items[0]).toMatchObject({ value: 100, unit: 'Wh' });
    // Another site's staff: 404 for both, before the query is checked (no existence leak).
    expect((await get(`/sessions/${ids['Areview']}`, tokens['b'])).status).toBe(404);
    expect((await get(path, tokens['b'])).status).toBe(404);
    expect((await get(path + '?unknown=1', tokens['b'])).status).toBe(404);
    expect((await get(`/sessions/${ids['B1']}/meter-values`, tokens['a'])).status).toBe(404);
    expect((await get('/sessions/999999/meter-values', tokens['a'])).status).toBe(404);
    expect((await get(path)).status).toBe(401);
    for (const query of ['unknown=1', 'page=0', 'page=1&page=2'])
      expect((await get(path + '?' + query, tokens['a'])).status).toBe(400);
    expect((await post(path, tokens['a'], {})).status).toBe(405);
    // Energy chart: the whole session, oldest first, relative to the start meter; same scope.
    const series = `/sessions/${ids['Areview']}/energy-series`;
    const chart = await get(series, tokens['a']);
    expect(chart.status).toBe(200);
    expect(chart.body).toMatchObject({ energy_total: 3, power_total: 1, replayed_total: 0 });
    expect(chart.body.power[0].kw).toBe(7.2);
    const times = chart.body.energy.map((p: { at: string }) => Date.parse(p.at));
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect((await get(series, tokens['b'])).status).toBe(404);
    expect((await get('/sessions/999999/energy-series', tokens['a'])).status).toBe(404);
    expect((await get('/sessions/abc/energy-series', tokens['a'])).status).toBe(400);
    expect((await get(series + '?page=1', tokens['a'])).status).toBe(400);
    expect((await get(series)).status).toBe(401);
    expect((await post(series, tokens['a'], {})).status).toBe(405);
    // Pauses and reconciliation records are not opened to the Operator.
    for (const collection of ['pauses', 'reconciliation-records'])
      expect((await get(`/sessions/${ids['Areview']}/${collection}`, tokens['a'])).status).toBe(
        404,
      );
    // Money corrections are Admin-only (T151): an Operator token is refused.
    const correction = await fetch(
      `${base}/api/admin/v1/sessions/${ids['Areview']}/credit-corrections`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens['a']}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 't241-op-correction',
        },
        body: JSON.stringify({ amount_vnd: 1000, note: 'Operator khong duoc sua tien' }),
      },
    );
    expect(correction.status).toBe(403);
  });

  it('T222 normalizes equivalent time offsets for lists and status history', async () => {
    const history = `/sessions/${ids['A2']}/status-history`;
    const { body } = await get(`/sessions/${ids['A2']}`, tokens['a']);
    const startedAt = Date.parse(body.started_at);
    const utc = {
      from: new Date(startedAt - 60_000).toISOString(),
      to: new Date(startedAt + 60_000).toISOString(),
    };
    const plusSixteen = (at: string) =>
      new Date(Date.parse(at) + 16 * 3_600_000).toISOString().replace('Z', '+16:00');
    const offset = { from: plusSixteen(utc.from), to: plusSixteen(utc.to) };
    await q(
      `INSERT INTO session_status_history(session_id,from_status,to_status,event,actor,occurred_at)
      VALUES($1,'active','closed','STOP_TRANSACTION','station',$2)`,
      [ids['A2'], body.started_at],
    );
    for (const path of ['/sessions', history]) {
      const request = (params: Record<string, string>) =>
        get(path + '?' + new URLSearchParams(params), tokens['a']);
      const expected = await request(utc);
      expect(expected.status).toBe(200);
      if (path === history) expect(expected.body.total).toBe(1);
      else
        expect(expected.body.items).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: ids['A2'] })]),
        );
      expect(await request(offset)).toEqual(expected);
      for (const from of [
        '0001-01-01T00:00:00+01:00',
        '9999-12-31T23:00:00-01:00',
        '2026-12-01T16:00:00+24:00',
      ])
        expect((await request({ from })).status).toBe(400);
    }
  });

  it('rejects bad queries and bodies (400 / 405 / 415)', async () => {
    for (const path of [
      '/sessions?queue=busy',
      '/sessions?page=0',
      '/sessions?page_size=101',
      '/sessions?queue=unattributed&page=11&page_size=50',
      '/sessions?limit=5',
    ])
      expect((await get(path, tokens['a'])).status).toBe(400);
    expect((await get(`/sessions/${ids['A1']}/assign`, tokens['a'])).status).toBe(405);
    const bad = [
      { note: 'x' }, // no driver_id
      { driver_id: 'abc', note: 'x' },
      { driver_id: ids['driver'] }, // no note
      { driver_id: ids['driver'], note: '   ' }, // blank note (service: invalid_input)
    ];
    for (const body of bad)
      expect((await post(`/sessions/${ids['A1']}/assign`, tokens['a'], body)).status).toBe(400);
    const r = await fetch(`${base}/api/operator/v1/sessions/${ids['A1']}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens['a']}`, 'Content-Type': 'text/plain' },
      body: 'x',
    });
    expect(r.status).toBe(415);
  });

  it('T236-10 assignment options expose eligible matches only for the owning operator, masked', async () => {
    const path = `/sessions/${ids['A1']}/assignment-options`;
    expect((await post(path, tokens['b'], { query: 'driver' })).status).toBe(404);
    expect((await post(path, tokens['a'], { query: 'd' })).status).toBe(400);
    // T236: một phần email không ra; email đầy đủ (mọi kiểu hoa thường) ra, trả bản che.
    expect((await post(path, tokens['a'], { query: '@FE12.TEST' })).body.items).toEqual([]);
    const result = await post(path, tokens['a'], { query: 'DRIVER@fe12.test' });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      items: [{ id: ids['driver'], full_name: 'd***', email: 'd***@fe12.test' }],
      amount_vnd: null,
    });
    const stale = await post(`/sessions/${ids['A1']}/assign`, tokens['a'], {
      driver_id: ids['driver'],
      note: 'driver confirmed',
      expected_amount_vnd: 935,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('assignment_amount_changed');
  });

  it('assign: actor is the token’s staff user; another Operator’s session is 404; idempotent', async () => {
    expect(
      (
        await post(`/sessions/${ids['A1']}/assign`, tokens['b'], {
          driver_id: ids['driver'],
          note: 'Không phải của B',
        })
      ).status,
    ).toBe(404);
    const r = await post(`/sessions/${ids['A1']}/assign`, tokens['a'], {
      driver_id: ids['driver'],
      note: 'Tài xế gọi điện xác nhận',
      operator_user_id: ids['staffB'], // ignored: the actor comes from the token
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      session_id: ids['A1'],
      decision: 'assigned',
      driver_id: ids['driver'],
      payment_mode: 'csms_billed',
      already_resolved: false,
    });
    const [h] = await q(
      "SELECT actor,note FROM session_status_history WHERE session_id=$1 AND event='UNATTRIBUTED_ASSIGNED'",
      [ids['A1']],
    );
    expect(h).toMatchObject({ actor: ids['staffA'] });
    expect(h.note).toContain('Tài xế gọi điện xác nhận');
    const again = await post(`/sessions/${ids['A1']}/assign`, tokens['a'], {
      driver_id: Number(ids['driver']),
      note: 'Gọi lại',
    });
    expect(again.body.already_resolved).toBe(true);
    const list = (await get('/sessions', tokens['a'])).body;
    expect(list.items.map((s: any) => s.session_id)).not.toContain(ids['A1']);
  });

  it('assign errors keep the console statuses: 422 driver without credit, 409 free vend', async () => {
    const noCredit = await post(`/sessions/${ids['A2']}/assign`, tokens['a'], {
      driver_id: ids['noCredit'],
      note: 'x',
    });
    expect(noCredit).toMatchObject({ status: 422, body: { error: 'driver_not_eligible' } });
    const free = await post(`/sessions/${ids['Afree']}/assign`, tokens['a'], {
      driver_id: ids['driver'],
      note: 'x',
    });
    expect(free).toMatchObject({ status: 409, body: { error: 'free_vend_not_billable' } });
  });

  it('close keeps the session unattributed; a second, different decision is 409', async () => {
    const r = await post(`/sessions/${ids['Afree']}/close`, tokens['a'], {
      reason: 'free_vend_ok',
      note: 'Khuyến mãi khai trương',
    });
    expect(r).toMatchObject({
      status: 200,
      body: { decision: 'closed', reason: 'free_vend_ok', payment_mode: 'unattributed' },
    });
    expect(
      (
        await post(`/sessions/${ids['Afree']}/close`, tokens['a'], {
          reason: 'BAD CODE',
          note: 'x',
        })
      ).status,
    ).toBe(400);
    const assign = await post(`/sessions/${ids['Afree']}/assign`, tokens['a'], {
      driver_id: ids['driver'],
      note: 'x',
    });
    expect(assign.status).toBe(409);
  });

  it('TC-F12-03 resolve: review → reconciled, actor from the token; again is 409 not_in_review', async () => {
    expect(
      (
        await post(`/sessions/${ids['Breview']}/resolve`, tokens['a'], {
          resolution: 'meter_confirmed',
          note: 'x',
        })
      ).status,
    ).toBe(404);
    const r = await post(`/sessions/${ids['Areview']}/resolve`, tokens['a'], {
      resolution: 'meter_confirmed',
      note: 'Đã xem ảnh công tơ',
    });
    expect(r).toMatchObject({
      status: 200,
      body: { session_id: ids['Areview'], status: 'reconciled' },
    });
    const [h] = await q(
      "SELECT actor FROM session_status_history WHERE session_id=$1 AND event='OPERATOR_RESOLVED'",
      [ids['Areview']],
    );
    expect(h.actor).toBe(ids['staffA']);
    const again = await post(`/sessions/${ids['Areview']}/resolve`, tokens['a'], {
      resolution: 'meter_confirmed',
      note: 'x',
    });
    expect(again).toMatchObject({ status: 409, body: { error: 'not_in_review' } });
  });

  it('T223 needs_action follows the decisions: assigned, closed and resolved sessions drop out', async () => {
    const all = (await get('/sessions', tokens['a'])).body;
    const byId = Object.fromEntries(all.items.map((x: any) => [x.id, x]));
    expect(byId[ids['A1']!].needs_action).toEqual([]); // assigned → csms_billed
    expect(byId[ids['Afree']!].needs_action).toEqual([]); // closed, still unattributed
    // Resolved (reconciled) but still without a driver: only the assign decision is left.
    expect(byId[ids['Areview']!].needs_action).toEqual(['assign']);
    const pending = (await get('/sessions?needs_action=true', tokens['a'])).body;
    expect(pending.items.map((x: any) => x.id).sort()).toEqual([ids['A2'], ids['Areview']].sort());
    // The session page gets the same fields: no more Gán / Đóng after "Đóng".
    expect((await get(`/sessions/${ids['Afree']}`, tokens['a'])).body).toMatchObject({
      payment_mode: 'unattributed',
      needs_action: [],
      not_assignable_reason: 'free_vend_not_billable',
    });
    expect((await get(`/sessions/${ids['A2']}`, tokens['a'])).body).toMatchObject({
      needs_action: ['assign'],
      not_assignable_reason: null,
    });
  });

  it('the console queue (no login) still lists every Operator', async () => {
    const rows = (await commands.unattributedQueue(50)) as { session_id: number }[];
    expect(rows.map((r) => String(r.session_id))).toContain(ids['B1']);
  });
});
