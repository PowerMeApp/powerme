/**
 * T246: the fields the Gán trạm screen (UI-43), the staff pages and the station pages read on top of
 * T270 — every station of an account (`sites`), the station's account (`operator_user`), names in
 * the assignment list and history — and creating an Operator account without a station.
 */
import { randomUUID } from 'node:crypto';
import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;

describeDb('T246: dữ liệu cho màn Gán trạm và tài khoản nhiều trạm', () => {
  let db: Db;
  let consoleApi: Awaited<ReturnType<typeof startAdminConsole>>;
  let company: string;

  const admin = (method: string, path: string, body?: unknown) =>
    consoleApi.call(method, '/admin/v1' + path, consoleApi.adminToken, body);

  async function site(code: string, operatorId = company) {
    const {
      rows: [row],
    } = await db.$client.query(
      `INSERT INTO sites(site_code,site_name,operator_id) VALUES($1,$2,$3) RETURNING id::text`,
      [code, 'Trạm ' + code, operatorId],
    );
    return row.id as string;
  }

  async function createStaff(email: string, extra: Record<string, unknown>) {
    return admin('POST', '/users', {
      email,
      full_name: 'Operator ' + email.split('@')[0],
      initial_password: randomUUID(),
      role: 'operator_staff',
      ...extra,
    });
  }

  beforeAll(async () => {
    db = createDb(url!);
    await resetAndMigrate(db.$client);
    consoleApi = await startAdminConsole(db, 't246');
    const {
      rows: [row],
    } = await db.$client.query('SELECT operator_id::text FROM operator_staff WHERE user_id=$1', [
      consoleApi.staffId,
    ]);
    company = row.operator_id;
  });

  afterAll(async () => {
    await consoleApi?.stop();
    await db?.$client.end();
  });

  it('creates an Operator account without a station: operator_id is enough, sites = []', async () => {
    const created = await createStaff('t246-nosite@example.test', { operator_id: company });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ site_id: null, sites: [], operator: { id: company } });
    // Neither a station nor an Operator: nothing to attach the account to.
    expect((await createStaff('t246-none@example.test', {})).status).toBe(400);
    // A suspended company: its staff cannot log in, so no welcome email with a useless password.
    const {
      rows: [suspended],
    } = await db.$client.query(
      `INSERT INTO operators(tax_code,legal_name,status) VALUES('0400999246','T246 ngưng','suspended')
       RETURNING id::text`,
    );
    expect(
      await createStaff('t246-suspended@example.test', { operator_id: suspended.id }),
    ).toMatchObject({ status: 409, body: { error: 'operator_inactive' } });
  });

  it('a station given at creation is assigned with history; sites lists every station', async () => {
    const first = await site('T246-A');
    const second = await site('T246-B');
    const created = await createStaff('t246-two@example.test', { site_id: first });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect((await admin('PUT', `/sites/${second}/operator`, { operator_user_id: id })).status).toBe(
      200,
    );
    const read = await admin('GET', '/users/' + id);
    expect(read.body).toMatchObject({
      site_id: first,
      sites: [
        { site_id: first, site_code: 'T246-A', site_name: 'Trạm T246-A' },
        { site_id: second, site_code: 'T246-B', site_name: 'Trạm T246-B' },
      ],
    });
    const list = await admin('GET', '/users?role=operator_staff&q=t246-two');
    expect(list.body.items[0].sites).toHaveLength(2);
    // The station list and page show who runs it.
    const sites = await admin('GET', '/sites?q=T246-A');
    expect(sites.body.items[0]).toMatchObject({
      has_operator: true,
      operator_user: { id, email: 't246-two@example.test', full_name: 'Operator t246-two' },
    });
    expect((await admin('GET', '/sites/' + first)).body.operator_user).toMatchObject({ id });
    // History: the assign at creation, with names for the screen.
    expect((await admin('GET', `/sites/${first}/assignment-events`)).body.items).toMatchObject([
      {
        operator_user_id: id,
        operator_email: 't246-two@example.test',
        operator_name: 'Operator t246-two',
        actor_id: consoleApi.adminId,
        actor_name: expect.any(String),
        action: 'assign',
      },
    ]);
  });

  it('the assignment list carries the account email and the company names', async () => {
    const free = await site('T246-FREE');
    const list = await admin('GET', '/site-assignments');
    expect(list.status).toBe(200);
    expect(list.body.operators).toContainEqual(
      expect.objectContaining({
        operator_user_id: consoleApi.staffId,
        email: expect.stringContaining('@'),
        operator_name: expect.any(String),
      }),
    );
    expect(list.body.unassigned_sites).toContainEqual(
      expect.objectContaining({
        site_id: free,
        operator_id: company,
        operator_name: expect.any(String),
      }),
    );
    // Unassigned station of the list: no account.
    expect((await admin('GET', '/sites/' + free)).body.operator_user).toBeNull();
  });

  it('ADR-0036: an Operator request covers every assigned station; site_id narrows to one', async () => {
    const [a, b, other] = [
      await site('T246-ALL-A'),
      await site('T246-ALL-B'),
      await site('T246-ALL-X'),
    ];
    for (const [serial, at] of [
      ['T246-CP-A', a],
      ['T246-CP-B', b],
      ['T246-CP-X', other],
    ] as const)
      await db.$client.query(
        `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle)
         VALUES($1,$1,$2,'in_service')`,
        [serial, at],
      );
    const email = 't246-all@example.test';
    const password = randomUUID();
    const created = await createStaff(email, { site_id: a, initial_password: password });
    expect(created.status).toBe(201);
    await admin('PUT', `/sites/${b}/operator`, { operator_user_id: created.body.id });
    const login = await consoleApi.call('POST', '/auth/v1/login', undefined, { email, password });
    const token = (
      await consoleApi.call('PUT', '/auth/v1/me/password', login.body.access_token, {
        current_password: password,
        new_password: randomUUID(),
      })
    ).body.access_token as string;
    const get = (path: string) => consoleApi.call('GET', '/operator/v1' + path, token);
    const serials = async (path: string) =>
      ((await get(path)).body.items as { serial_number: string }[])
        .map((cp) => cp.serial_number)
        .sort();

    // No station picked: both assigned stations, never the third one.
    expect(await serials('/charge-points')).toEqual(['T246-CP-A', 'T246-CP-B']);
    expect((await get('/summary')).body.charge_points.total).toBe(2);
    // `site_id` narrows to one; a station not assigned to the account is 404.
    expect(await serials('/charge-points?site_id=' + b)).toEqual(['T246-CP-B']);
    expect((await get('/summary?site_id=' + a)).body.charge_points.total).toBe(1);
    expect((await get('/home-summary?site_id=' + a)).status).toBe(200);
    expect((await get('/charge-points?site_id=' + other)).status).toBe(404);
    expect((await get('/summary?site_id=' + other)).status).toBe(404);
    // One charge point of each assigned station opens; another station's is 404.
    const ids = (
      await db.$client.query<{ id: string; serial_number: string }>(
        `SELECT id::text, serial_number FROM charge_points WHERE serial_number LIKE 'T246-CP-%'`,
      )
    ).rows;
    const byId = (serial: string) => ids.find((r) => r.serial_number === serial)!.id;
    expect((await get('/charge-points/' + byId('T246-CP-A') + '/metrics')).status).toBe(200);
    expect((await get('/charge-points/' + byId('T246-CP-B') + '/metrics')).status).toBe(200);
    expect((await get('/charge-points/' + byId('T246-CP-X') + '/metrics')).status).toBe(404);
    // Writing a station price needs the station when the account has several.
    const schedule = {
      effective_from: '2099-01-01',
      periods: [{ start: '00:00', end: '24:00', price_per_kwh_vnd: 3500 }],
    };
    expect(await consoleApi.call('PUT', '/operator/v1/tariffs', token, schedule)).toMatchObject({
      status: 400,
      body: { error: 'site_id_required' },
    });
  });
});
