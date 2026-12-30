import { randomUUID } from 'node:crypto';
import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;

describeDb('T270: gán trạm trực tiếp và lịch sử', () => {
  let db: Db;
  let consoleApi: Awaited<ReturnType<typeof startAdminConsole>>;
  let company: string;
  let otherOperator: string;

  const call = (path: string, body?: unknown, token = consoleApi.adminToken) =>
    consoleApi.call(body === undefined ? 'GET' : 'PUT', '/admin/v1' + path, token, body);
  async function request(path: string, body?: unknown) {
    const result = await call(path, body);
    expect(result.status).toBe(200);
    return result.body;
  }

  async function site(code: string) {
    const {
      rows: [row],
    } = await db.$client.query(
      `INSERT INTO sites(site_code,site_name,operator_id) VALUES($1,$2,$3) RETURNING id::text`,
      [code, code, company],
    );
    return row.id as string;
  }

  beforeAll(async () => {
    db = createDb(url!);
    await resetAndMigrate(db.$client);
    consoleApi = await startAdminConsole(db, 't270');
    const {
      rows: [row],
    } = await db.$client.query('SELECT operator_id::text FROM operator_staff WHERE user_id=$1', [
      consoleApi.staffId,
    ]);
    company = row.operator_id;
    const {
      rows: [staff],
    } = await db.$client.query(
      `WITH u AS (
        INSERT INTO users(email,full_name,role)
        VALUES('t270-secondary@example.test','Operator T270','operator_staff') RETURNING id
      )
      INSERT INTO operator_staff(user_id,operator_id,staff_role)
      SELECT id,$1,'manager' FROM u RETURNING user_id::text`,
      [company],
    );
    otherOperator = staff.user_id;
  });

  afterAll(async () => {
    await consoleApi?.stop();
    await db?.$client.end();
  });

  it('gán nhiều trạm, bỏ gán và ghi lịch sử đúng một lần cho mỗi thay đổi', async () => {
    const assigned = await site('T270-ASSIGNED');
    const alsoAssigned = await site('T270-SECOND');
    const operator = { operator_user_id: consoleApi.staffId };
    const path = '/sites/' + assigned;
    await request(path + '/operator', operator);
    await request(path + '/operator', operator);
    await request('/sites/' + alsoAssigned + '/operator', operator);
    const list = await request('/site-assignments');
    expect(list.operators).toContainEqual(
      expect.objectContaining({
        ...operator,
        sites: expect.arrayContaining([
          expect.objectContaining({ site_id: assigned }),
          expect.objectContaining({ site_id: alsoAssigned }),
        ]),
      }),
    );
    await request(path + '/operator', { operator_user_id: null });
    await request(path + '/operator', { operator_user_id: null });
    expect((await request(path + '/assignment-events')).items).toMatchObject([
      { ...operator, action: 'unassign', actor_id: consoleApi.adminId },
      { ...operator, action: 'assign', actor_id: consoleApi.adminId },
    ]);
    expect((await request('/site-assignments')).unassigned_sites).toContainEqual(
      expect.objectContaining({ site_id: assigned }),
    );
    await expect(
      db.$client.query('DELETE FROM site_assignment_events WHERE site_id=$1', [assigned]),
    ).rejects.toThrow();
  });

  it('TC-F17-03/04/05/06: phạm vi 5 trạm, 1 trạm, ngoài phạm vi và sau thu hồi', async () => {
    const five = await Promise.all(
      Array.from({ length: 5 }, (_, index) => site('T270-SCOPE-' + index)),
    );
    const outside = await site('T270-OUTSIDE');
    const email = 't270-scope@example.test';
    const password = randomUUID();
    const created = await consoleApi.call('POST', '/admin/v1/users', consoleApi.adminToken, {
      email,
      full_name: 'Operator Scope',
      initial_password: password,
      role: 'operator_staff',
      site_id: five[0],
    });
    expect(created.status).toBe(201);
    for (const id of five.slice(1))
      await request('/sites/' + id + '/operator', { operator_user_id: created.body.id });
    const login = await consoleApi.call('POST', '/auth/v1/login', undefined, { email, password });
    expect(login.status).toBe(200);
    // T272: the first login changes the Admin-set password before any other call.
    const changed = await consoleApi.call('PUT', '/auth/v1/me/password', login.body.access_token, {
      current_password: password,
      new_password: randomUUID(),
    });
    expect(changed.status).toBe(200);
    // Reuse the same token while the Admin changes assignments.
    const get = (path: string, id?: string) =>
      consoleApi.call(
        'GET',
        '/operator/v1' + path,
        changed.body.access_token,
        undefined,
        id ? { 'X-Site-Id': id } : {},
      );
    const list = await get('/sites');
    expect(list.status).toBe(200);
    expect(list.body.items.map((item: { id: string }) => item.id)).toEqual(five);
    expect((await get('/summary', five[1])).status).toBe(200);
    expect((await get('/summary', outside)).status).toBe(404);
    for (const id of five.slice(0, -1))
      await request('/sites/' + id + '/operator', { operator_user_id: null });
    const remaining = five.at(-1);
    expect((await get('/sites')).body.items).toMatchObject([{ id: remaining }]);
    expect((await get('/me')).body.site_id).toBe(remaining);
    await request('/sites/' + remaining + '/operator', { operator_user_id: null });
    expect(await get('/summary')).toMatchObject({
      status: 403,
      body: { error: 'site_not_assigned' },
    });
  });

  it('TC-F17-07 hai yêu cầu gán cạnh tranh: một thành công, một trả 409 và không ghi lịch sử', async () => {
    const path = '/sites/' + (await site('T270-COMPETE'));
    const results = await Promise.all(
      [consoleApi.staffId, otherOperator].map((operator_user_id) =>
        call(path + '/operator', { operator_user_id }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body).toMatchObject({
      error: 'site_has_operator',
    });
    expect((await request(path + '/assignment-events')).items).toHaveLength(1);
  });

  it('chỉ Admin được gọi API, từ chối body sai và Operator không tồn tại', async () => {
    const path = '/sites/' + (await site('T270-AUTH')) + '/operator';
    const body = { operator_user_id: consoleApi.staffId };
    expect((await call(path, body, consoleApi.staffToken)).status).toBe(403);
    expect((await call(path, { operator_user_id: null, extra: true })).status).toBe(400);
    expect((await call(path, { operator_user_id: '999999' })).status).toBe(404);
  });
});
