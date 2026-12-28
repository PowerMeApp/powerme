import { createDb, type Db } from '../src/db/db.module.js';
import { sessionEnergySeries } from '../src/sessions/session-energy-series.js';
import { startAdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const databaseUrl = process.env['DATABASE_URL'];
const describeDb = databaseUrl ? describe : describe.skip;

describeDb('T245: khu vực và phạm vi Operator qua HTTP', () => {
  let db: Db;
  let consoleApi: Awaited<ReturnType<typeof startAdminConsole>>;
  let siteA: string;
  let siteB: string;
  let regionA: string;
  let regionB: string;
  let sessionB: string;
  const call = (method: string, path: string, body?: unknown) =>
    consoleApi.call(method, '/admin/v1' + path, consoleApi.adminToken, body);
  const operator = (path: string, site?: string) =>
    consoleApi.call(
      'GET',
      '/operator/v1' + path,
      consoleApi.staffToken,
      undefined,
      site ? { 'X-Site-Id': site } : {},
    );
  const change = (region: string, action: 'assign' | 'unassign') =>
    call('POST', '/regions/' + region + '/operators', {
      operator_user_id: consoleApi.staffId,
      action,
    });
  const visibleSites = async () => {
    const result = await operator('/sites');
    expect(result.status).toBe(200);
    return result.body.items.map((item: { id: string }) => item.id);
  };

  beforeAll(async () => {
    db = createDb(databaseUrl!);
    await resetAndMigrate(db.$client);
    consoleApi = await startAdminConsole(db, 't245');
    const {
      rows: [initial],
    } = await db.$client.query(
      'SELECT id::text, region_id::text, operator_id::text FROM sites WHERE site_code=$1',
      ['t245-1'],
    );
    siteA = initial.id;
    regionA = initial.region_id;
    const {
      rows: [added],
    } = await db.$client.query(
      "INSERT INTO sites(site_code, site_name,operator_id) VALUES('T245-B','B',$1) RETURNING id::text, region_id::text",
      [initial.operator_id],
    );
    siteB = added.id;
    regionB = added.region_id;
  });
  afterAll(async () => {
    await consoleApi?.stop();
    await db?.$client.end();
  });

  it('giữ phạm vi site cũ, từ chối site ngoài khu vực và mở quyền bằng assignment', async () => {
    expect(await visibleSites()).toEqual([siteA]);
    expect(await operator('/sites/' + siteB + '/status-events')).toMatchObject({ status: 404 });
    expect(await operator('/summary', siteB)).toMatchObject({ status: 404 });
    expect(await change(regionB, 'assign')).toMatchObject({ status: 200, body: { changed: true } });
    expect(await change(regionB, 'assign')).toMatchObject({
      status: 200,
      body: { changed: false },
    });
    expect(await visibleSites()).toEqual(expect.arrayContaining([siteA, siteB]));
    expect(await operator('/summary', siteB)).toMatchObject({ status: 200 });
    expect(await operator('/sites/' + siteB + '/status-events')).toMatchObject({ status: 200 });
    expect(await change(regionB, 'unassign')).toMatchObject({
      status: 200,
      body: { changed: true },
    });
    expect(await operator('/summary', siteB)).toMatchObject({ status: 404 });
    const { rows } = await db.$client.query(
      'SELECT actor_id::text, action FROM region_assignment_events WHERE region_id=$1 ORDER BY id',
      [regionB],
    );
    expect(rows).toEqual([
      { actor_id: consoleApi.adminId, action: 'assign' },
      { actor_id: consoleApi.adminId, action: 'unassign' },
    ]);
    await expect(
      db.$client.query('DELETE FROM region_assignment_events WHERE region_id=$1', [regionB]),
    ).rejects.toThrow();
  });

  it('Admin tạo, đổi tên, chuyển site và chỉ lưu trữ khu vực rỗng', async () => {
    const denied = await consoleApi.call('GET', '/admin/v1/regions', consoleApi.staffToken);
    expect(denied.status).toBe(403);
    const created = await call('POST', '/regions', { code: 'T245-NEW', name: 'Khu vực mới' });
    expect(created.status).toBe(201);
    const id = created.body.id;
    expect(await call('PATCH', '/regions/' + id, { name: 'Tên mới' })).toMatchObject({
      status: 200,
      body: { name: 'Tên mới' },
    });
    expect(await call('PUT', '/sites/' + siteB + '/region', { region_id: id })).toMatchObject({
      status: 200,
      body: { region_id: id },
    });
    expect(await call('DELETE', '/regions/' + id)).toMatchObject({
      status: 409,
      body: { error: 'region_has_sites' },
    });
    expect(await call('PUT', '/sites/' + siteB + '/region', { region_id: regionB })).toMatchObject({
      status: 200,
    });
    expect(await call('DELETE', '/regions/' + id)).toMatchObject({
      status: 200,
      body: { archived_at: expect.any(String) },
    });
    expect(await change(id, 'assign')).toMatchObject({
      status: 409,
      body: { error: 'region_archived' },
    });
    expect(await call('GET', '/regions')).toMatchObject({
      status: 200,
      body: { items: expect.arrayContaining([expect.objectContaining({ id, site_count: 0 })]) },
    });
  });

  it('cho nhiều tài khoản cùng khu vực nhưng không lộ site của đơn vị khác', async () => {
    const {
      rows: [staff],
    } = await db.$client.query(
      `WITH u AS (
         INSERT INTO users(email,full_name,role)
         VALUES('other@t245.test','Operator thứ hai','operator_staff') RETURNING id
       )
       INSERT INTO operator_staff(user_id,operator_id,staff_role)
       SELECT u.id,s.operator_id,'manager' FROM u CROSS JOIN sites s WHERE s.id=$1
       RETURNING user_id::text`,
      [siteA],
    );
    expect(
      await call('POST', '/regions/' + regionA + '/operators', {
        operator_user_id: staff.user_id,
        action: 'assign',
      }),
    ).toMatchObject({ status: 200, body: { changed: true } });
    const {
      rows: [foreign],
    } = await db.$client.query(
      `WITH o AS (
         INSERT INTO operators(tax_code,legal_name) VALUES('0400000245','Đơn vị khác') RETURNING id
       )
       INSERT INTO sites(site_code,site_name,operator_id,region_id)
       SELECT 'T245-FOREIGN','Trạm đơn vị khác',id,$1 FROM o RETURNING id::text`,
      [regionA],
    );
    expect(await visibleSites()).not.toContain(foreign.id);
    expect(await operator('/summary', foreign.id)).toMatchObject({ status: 404 });
    const listed = await call('GET', '/regions');
    expect(
      listed.body.items.find((r: { id: string }) => r.id === regionA).operator_user_ids,
    ).toEqual(expect.arrayContaining([consoleApi.staffId, staff.user_id]));
  });

  it('energy-series: xem được phiên ở trạm thứ hai khi gửi X-Site-Id của trạm đó', async () => {
    const {
      rows: [session],
    } = await db.$client.query(
      `WITH cp AS (
         INSERT INTO charge_points(serial_number,site_id,lifecycle)
         VALUES('T245-CP-B',$1,'in_service') RETURNING id
       ), c AS (
         INSERT INTO connectors(charge_point_id,connector_no) SELECT id,1 FROM cp RETURNING id,charge_point_id
       )
       INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
         status,meter_start_wh,cp_started_at,received_started_at)
       SELECT 245001,charge_point_id,id,1,'T245','rfid','unattributed','active',0,now(),now() FROM c
       RETURNING id::text`,
      [siteB],
    );
    sessionB = session.id;
    const path = '/sessions/' + sessionB + '/energy-series';
    // Chưa có khu vực của trạm B: chọn trạm B cũng không được.
    expect(await operator(path, siteB)).toMatchObject({ status: 404 });
    expect(await change(regionB, 'assign')).toMatchObject({ status: 200, body: { changed: true } });
    expect(await operator(path, siteB)).toMatchObject({
      status: 200,
      body: { energy: [], energy_total: 0 },
    });
    // Đang chọn trạm A: phiên của trạm B ngoài phạm vi.
    expect(await operator(path, siteA)).toMatchObject({ status: 404 });
    // home-summary theo trạm đang chọn: trạm B được, trạm không được gán thì không.
    const home = await operator('/home-summary', siteB);
    expect(home.status).toBe(200);
    expect(home.body.periods.map((p: { key: string }) => p.key)).toEqual([
      'today',
      'week',
      'month',
      'last_month',
    ]);
    expect(home.body.days).toHaveLength(30);
    expect(await operator('/home-summary?from=2026-01-01', siteB)).toMatchObject({
      status: 400,
      body: { error: 'invalid_input' },
    });
    expect(await call('GET', '/home-summary')).toMatchObject({ status: 200 });
    expect(await change(regionB, 'unassign')).toMatchObject({ status: 200 });
  });

  it('bỏ gán khu vực cuối cùng thu hồi ngay quyền của token cũ', async () => {
    expect(await change(regionA, 'unassign')).toMatchObject({
      status: 200,
      body: { changed: true },
    });
    expect(await operator('/sites')).toMatchObject({
      status: 403,
      body: { error: 'no_region_assigned' },
    });
    expect(await operator('/summary')).toMatchObject({
      status: 403,
      body: { error: 'no_region_assigned' },
    });
    expect(await operator('/sessions/' + sessionB + '/energy-series')).toMatchObject({
      status: 403,
      body: { error: 'no_region_assigned' },
    });
    expect(await operator('/home-summary')).toMatchObject({
      status: 403,
      body: { error: 'no_region_assigned' },
    });
    // Kiểm cả trong hàm, không chỉ dựa vào cổng chung của listener.
    await expect(
      sessionEnergySeries(db, sessionB, {
        principal: {
          userId: consoleApi.staffId,
          role: 'operator_staff',
          operatorId: '1',
          siteId: null,
          regionIds: [],
        },
      }),
    ).rejects.toMatchObject({ status: 403, code: 'no_region_assigned' });
    expect(await operator('/me')).toMatchObject({
      status: 200,
      body: { site_id: null, region_ids: [] },
    });
  });
});
