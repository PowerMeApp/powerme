import { createDb, type Db } from '../src/db/db.module.js';
import { sessionEnergySeries } from '../src/sessions/session-energy-series.js';
import { startAdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const databaseUrl = process.env['DATABASE_URL'];
const describeDb = databaseUrl ? describe : describe.skip;

describeDb('T270: gỡ khu vực và kiểm quyền Operator qua HTTP', () => {
  let db: Db;
  let consoleApi: Awaited<ReturnType<typeof startAdminConsole>>;
  let siteA: string;
  let siteB: string;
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
  beforeAll(async () => {
    db = createDb(databaseUrl!);
    await resetAndMigrate(db.$client);
    consoleApi = await startAdminConsole(db, 't270-scope');
    const {
      rows: [initial],
    } = await db.$client.query('SELECT id::text, operator_id::text FROM sites WHERE site_code=$1', [
      't270-scope-1',
    ]);
    siteA = initial.id;
    const {
      rows: [added],
    } = await db.$client.query(
      "INSERT INTO sites(site_code, site_name,operator_id) VALUES('T270-SCOPE-B','B',$1) RETURNING id::text",
      [initial.operator_id],
    );
    siteB = added.id;
  });
  afterAll(async () => {
    await consoleApi?.stop();
    await db?.$client.end();
  });

  it('gỡ bảng, cột và route phân quyền theo khu vực', async () => {
    const { rows } = await db.$client.query(`SELECT
      to_regclass('public.regions') AS regions,
      to_regclass('public.operator_region_assignments') AS assignments,
      to_regclass('public.region_assignment_events') AS events,
      EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='sites' AND column_name='region_id') AS site_region`);
    expect(rows).toEqual([{ regions: null, assignments: null, events: null, site_region: false }]);
    expect((await call('GET', '/regions')).status).toBe(404);
    expect((await call('PUT', '/sites/' + siteA + '/region', { region_id: '1' })).status).toBe(404);
  });

  it('energy-series: xem được phiên ở trạm thứ hai khi gửi X-Site-Id của trạm đó', async () => {
    const {
      rows: [session],
    } = await db.$client.query(
      `WITH cp AS (
         INSERT INTO charge_points(serial_number,site_id,lifecycle)
         VALUES('T270-SCOPE-CP-B',$1,'in_service') RETURNING id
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
    // Chưa được gán trạm B: chọn trạm B cũng không được.
    expect(await operator(path, siteB)).toMatchObject({ status: 404 });
    expect(
      await call('PUT', '/sites/' + siteB + '/operator', { operator_user_id: consoleApi.staffId }),
    ).toMatchObject({ status: 200 });
    expect(await operator(path, siteB)).toMatchObject({
      status: 200,
      body: { energy: [], energy_total: 0 },
    });
    // Đang chọn trạm A: phiên của trạm B ngoài phạm vi.
    expect(await operator(path, siteA)).toMatchObject({ status: 404 });
    // home-summary theo trạm đang chọn (#435): trạm B đã gán thì được; query lạ → 400.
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
    expect(
      await call('PUT', '/sites/' + siteB + '/operator', { operator_user_id: null }),
    ).toMatchObject({ status: 200 });
  });

  it('bỏ gán trạm cuối cùng thu hồi ngay quyền của token cũ', async () => {
    expect(
      await call('PUT', '/sites/' + siteA + '/operator', { operator_user_id: null }),
    ).toMatchObject({
      status: 200,
      body: { operator_user_id: null },
    });
    expect(await operator('/sites')).toMatchObject({
      status: 403,
      body: { error: 'site_not_assigned' },
    });
    expect(await operator('/summary')).toMatchObject({
      status: 403,
      body: { error: 'site_not_assigned' },
    });
    expect(await operator('/home-summary')).toMatchObject({
      status: 403,
      body: { error: 'site_not_assigned' },
    });
    expect(await operator('/sessions/' + sessionB + '/energy-series')).toMatchObject({
      status: 403,
      body: { error: 'site_not_assigned' },
    });
    // Kiểm cả trong hàm, không chỉ dựa vào cổng chung của listener.
    await expect(
      sessionEnergySeries(db, sessionB, {
        principal: {
          userId: consoleApi.staffId,
          role: 'operator_staff',
          operatorId: '1',
          siteId: null,
          siteIds: [],
        },
      }),
    ).rejects.toMatchObject({ status: 403, code: 'site_not_assigned' });
    expect(await operator('/me')).toMatchObject({
      status: 200,
      body: { site_id: null },
    });
  });
});
