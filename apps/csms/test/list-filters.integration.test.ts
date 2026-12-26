/**
 * Bộ lọc, tìm kiếm và trang chi tiết thêm cho dashboard: model trụ (tìm, loại súng, phân trang, một
 * model, trụ theo model), thẻ RFID (một thẻ, phiên của thẻ, sắp xếp), sự cố (khoảng ngày, trạm) và
 * tìm phiên của Operator.
 *
 * Cần DATABASE_URL (DB test riêng — schema bị drop); thiếu thì skip.
 */
import { createDb, type Db } from '../src/db/db.module.js';
import {
  getChargePointModel,
  listChargePointModels,
} from '../src/operator-api/admin-charge-point-models.js';
import { runRfidRoute } from '../src/operator-api/admin-rfid-cards.js';
import { listAdminSessions } from '../src/operator-api/admin-sessions.js';
import { runOnboardingRoute } from '../src/operator-api/charge-point-onboarding.js';
import { matchFaultRoute } from '../src/operator-api/operator-faults.js';
import { listOperatorSessions } from '../src/operator-api/operator-sessions.js';
import { countFaults, listFaults } from '../src/stations/faults/fault-queries.js';
import { BillingExceptionsQuery } from '../src/billing/billing-exceptions.query.js';
import { matchBillingRoute } from '../src/operator-api/admin-billing.js';
import { runPaymentsRoute, matchPaymentsRoute } from '../src/operator-api/admin-payments.js';
import {
  parseChargePointList,
  runMonitoringRoute,
} from '../src/operator-api/operator-monitoring.js';
import {
  matchRevenueRoute,
  revenuePage,
  type RevenueReport,
} from '../src/operator-api/revenue-report.js';
import type { Principal } from '../src/users/roles-guard.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
type Item = Record<string, any>;

describeDb('lọc, tìm và chi tiết cho dashboard', () => {
  let db: Db;
  let modelId: number;
  let cardId: string;
  const q = async (text: string, params: unknown[] = []) =>
    (await db.$client.query<Item>(text, params)).rows;
  const s = (text: string) => new URLSearchParams(text);
  const bad = { status: 400 };

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    await q(
      `INSERT INTO operators(id,legal_name,tax_code) OVERRIDING SYSTEM VALUE VALUES(901,'Đơn vị','0900000901')`,
    );
    await q(`INSERT INTO sites(id,operator_id,site_code,site_name) OVERRIDING SYSTEM VALUE
      VALUES(901,901,'A','Trạm A'),(902,901,'B','Trạm B')`);
    modelId = Number(
      (await q('SELECT id::text AS id FROM charge_point_models ORDER BY id LIMIT 1'))[0]!['id'],
    );
    await q(
      `INSERT INTO charge_points(id,serial_number,display_code,site_id,lifecycle,model_id)
      OVERRIDING SYSTEM VALUE VALUES(901,'SR-ONE','PM-1',901,'in_service',$1),(902,'SR-TWO','PM-2',902,'in_service',NULL)`,
      [modelId],
    );
    await q(`INSERT INTO connectors(id,charge_point_id,connector_no) OVERRIDING SYSTEM VALUE
      VALUES(901,901,1),(902,902,1)`);
    const driver = (
      await q(
        `INSERT INTO users(email,full_name,role) VALUES('lai@x.test','Tài xế','driver') RETURNING id::text AS id`,
      )
    )[0]!['id'];
    await q(`INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())`, [
      driver,
    ]);
    cardId = (
      await q(
        `INSERT INTO rfid_cards(card_identifier,card_kind,driver_id,status)
         VALUES('SECRETUID01','online',$1,'active') RETURNING id::text AS id`,
        [driver],
      )
    )[0]!['id'];
    await q(
      `INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
        status,meter_start_wh,meter_stop_wh,energy_wh,cp_started_at,received_started_at,cp_stopped_at,received_stopped_at,rfid_card_id)
      SELECT 9000+n,901,901,1,'SECRETUID01','rfid','unattributed','closed',0,10,10,now()-n*interval '1 hour',
        now()-n*interval '1 hour',now()-n*interval '50 minutes',now()-n*interval '50 minutes',
        CASE WHEN n=1 THEN $1::bigint END FROM generate_series(1,2) n`,
      [cardId],
    );
    await q(`INSERT INTO fault_events(event_no,charge_point_id,connector_id,source,error_code,status,raised_at)
      VALUES(9001,901,901,'ocpp','OtherError','raised','2026-12-10T03:00:00Z'),
            (9002,902,902,'ocpp','GroundFailure','raised','2026-12-11T03:00:00Z')`);
  }, 120_000);
  afterAll(async () => db?.$client.end());

  it('model: tìm, lọc loại súng, phân trang; không có page thì trả hết', async () => {
    const all = await listChargePointModels(db, s(''));
    expect(all.total).toBe(all.items.length);
    expect(all).not.toHaveProperty('page');
    const first = await listChargePointModels(db, s('page=1&page_size=1&sort=code'));
    expect(first).toMatchObject({ total: all.total, page: 1, page_size: 1 });
    expect(first.items).toHaveLength(1);
    const code = all.items[0]!.code;
    const hit = await listChargePointModels(db, s(`q=${code.toLowerCase()}`));
    expect(hit.items.map((m) => m.code)).toContain(code);
    expect((await listChargePointModels(db, s('q=%25'))).total).toBe(0);
    const type = all.items[0]!.connectors[0]!.type;
    const typed = await listChargePointModels(db, s(`connector_type=${type}`));
    expect(typed.total).toBeGreaterThan(0);
    expect(typed.items.every((m) => m.connectors.some((c) => c.type === type))).toBe(true);
    const [on, off] = await Promise.all([
      listChargePointModels(db, s('active=true')),
      listChargePointModels(db, s('active=false')),
    ]);
    expect(on.total + off.total).toBe(all.total);
  });

  it.each(['code', 'rated_power_kw', 'in_use', 'updated_at'])('model: sắp theo %s', async (c) => {
    for (const order of ['asc', 'desc'])
      expect(
        (await listChargePointModels(db, s(`sort=${c}&order=${order}`))).total,
      ).toBeGreaterThan(0);
  });

  it.each(['page_size=5', 'page=0', 'active=x', 'q=a&q=b', 'sort=specs', 'connector_type=a%20b'])(
    'model: ?%s → 400',
    async (query) => {
      await expect(listChargePointModels(db, s(query))).rejects.toMatchObject(bad);
    },
  );

  it('một model và các trụ dùng model đó', async () => {
    expect(await getChargePointModel(db, modelId)).toMatchObject({
      id: String(modelId),
      in_use: 1,
    });
    await expect(getChargePointModel(db, 999_999)).rejects.toMatchObject({ status: 404 });
    const registry = (query: string) =>
      runOnboardingRoute(
        { kind: 'registry' } as never,
        { userId: '1', role: 'admin' },
        db,
        s(query),
        undefined as never,
      );
    const r = (await registry(`model_id=${modelId}`)).body as { items: Item[]; total: number };
    expect(r.total).toBe(1);
    expect(r.items.map((i) => i['serial_number'])).toEqual(['SR-ONE']);
    await expect(registry('model_id=0')).rejects.toMatchObject(bad);
  });

  it('một thẻ: UID của thẻ đã gắn tài xế bị che; phiên của thẻ lọc theo rfid_card_id', async () => {
    const card = await runRfidRoute(db, cardId, 'GET', s(''));
    expect(card).toMatchObject({ status: 200, body: { id: cardId, status: 'active' } });
    expect(JSON.stringify(card.body)).not.toContain('SECRETUID01');
    expect(JSON.stringify(card.body)).not.toContain('lai@x.test');
    await expect(runRfidRoute(db, '999999', 'GET', s(''))).rejects.toMatchObject({ status: 404 });
    await expect(runRfidRoute(db, cardId, 'GET', s('q=1'))).rejects.toMatchObject(bad);
    const sessions = (await listAdminSessions(db, s(`rfid_card_id=${cardId}`))) as {
      total: number;
    };
    expect(sessions.total).toBe(1);
  });

  it('thẻ: sắp theo ngày, trạng thái, loại; không sắp theo UID / tài xế (T236)', async () => {
    for (const c of ['issued_at', 'status', 'card_kind'])
      expect((await runRfidRoute(db, null, 'GET', s(`sort=${c}&order=desc`))).status).toBe(200);
    for (const c of ['card_identifier', 'driver', 'email'])
      await expect(runRfidRoute(db, null, 'GET', s(`sort=${c}`))).rejects.toMatchObject(bad);
  });

  it('sự cố: from / to nửa mở và trạm; danh sách và tổng khớp nhau', async () => {
    const run = async (query: string) => {
      const r = matchFaultRoute('/faults', s(query))!;
      if (r.kind !== 'list') throw new Error('list');
      const [items, total] = await Promise.all([
        listFaults(
          db,
          r.status,
          50,
          undefined,
          0,
          undefined,
          undefined,
          undefined,
          undefined,
          r.extra,
        ),
        countFaults(db, r.status, undefined, undefined, undefined, undefined, r.extra),
      ]);
      expect(total).toBe(items.length);
      return (items as unknown as Item[]).map((i) => Number(i['eventNo'] ?? i['event_no'])).sort();
    };
    expect(await run('status=all')).toEqual([9001, 9002]);
    expect(await run('status=all&from=2026-12-11T03:00:00Z')).toEqual([9002]);
    expect(await run('status=all&to=2026-12-11T03:00:00Z')).toEqual([9001]);
    expect(await run('status=all&site_id=902')).toEqual([9002]);
    for (const query of [
      'from=2026-12-11',
      'site_id=0',
      'site_id=1&site_id=2',
      'site_id=9999999999999999',
    ])
      expect(() => matchFaultRoute('/faults', s(query))).toThrow();
  });

  it('Operator tìm phiên theo mã phiên, mã giao dịch, trụ; không theo idTag; giữ phạm vi trạm', async () => {
    const at = (siteId: string): Principal =>
      ({ userId: '1', role: 'operator_staff', operatorId: '901', siteId }) as Principal;
    const total = async (query: string, siteId = '901') =>
      ((await listOperatorSessions(db, at(siteId), s(query))) as { total: number }).total;
    expect(await total('q=9001')).toBe(1);
    expect(await total('q=sr-one')).toBe(2);
    expect(await total('q=pm-1')).toBe(2);
    expect(await total('q=SECRETUID01')).toBe(0);
    expect(await total('q=%25')).toBe(0);
    expect(await total('q=sr-one', '902')).toBe(0);
    await expect(total('q=')).rejects.toMatchObject(bad);
    await expect(total('q=a&q=b')).rejects.toMatchObject(bad);
  });

  it('lịch sử trụ: phân trang, khoảng ngày, trạng thái; tổng là số dòng khớp', async () => {
    await q(`INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at,closed_at)
      SELECT 901,n,'2026-12-01T00:00:00Z'::timestamptz+n*interval '1 day',
        CASE WHEN n<5 THEN '2026-12-01T01:00:00Z'::timestamptz+n*interval '1 day' END
      FROM generate_series(1,5) n`);
    const run = async (kind: string, query: string) =>
      (
        await runOnboardingRoute(
          { kind, chargePointId: '901', role: 'admin' } as never,
          { userId: '1', role: 'admin' },
          db,
          s(query),
          undefined as never,
        )
      ).body as { items: Item[]; total: number };
    const epochs = async (query: string) => {
      const r = await run('connections', query);
      return [r.total, ...r.items.map((i) => i['epoch'])];
    };
    expect(await epochs('page=1&page_size=2')).toEqual([5, 5, 4]);
    expect(await epochs('page=3&page_size=2')).toEqual([5, 1]);
    expect(await epochs('page=9&page_size=2')).toEqual([5]);
    expect(await epochs('state=open')).toEqual([1, 5]);
    expect(await epochs('from=2026-12-02T00:00:00Z&to=2026-12-04T00:00:00Z')).toEqual([2, 2, 1]);
    expect((await run('lifecycle-events', 'state=in_service')).total).toBeGreaterThanOrEqual(0);
    for (const query of ['state=in_service', 'x=1', 'page_size=101'])
      await expect(run('connections', query)).rejects.toMatchObject(bad);
  });

  it('trụ của trạm: `online` đếm mọi dòng, không chỉ trang này', async () => {
    await q(`UPDATE charge_points SET is_online=true,last_message_at=now() WHERE id=901`);
    const at = {
      userId: '1',
      role: 'operator_staff',
      operatorId: '901',
      siteId: '901',
    } as Principal;
    const page = (query: string) =>
      runMonitoringRoute(parseChargePointList(s(query), false), at, db, {
        staleAfterMs: 600_000,
        offlineAfterMs: 900_000,
      });
    expect(await page('')).toMatchObject({ total: 1, online: 1 });
    expect(await page('page=5')).toMatchObject({ items: [], total: 1, online: 1 });
  });

  it('Billing Exceptions: mỗi mục một trang riêng; trang quá cuối vẫn đúng tổng', async () => {
    const driver = (await q("SELECT id::text AS id FROM users WHERE email='lai@x.test'"))[0]!['id'];
    await q('INSERT INTO credit_accounts(driver_id) VALUES($1) ON CONFLICT DO NOTHING', [driver]);
    const admin = (
      await q(
        `WITH u AS (INSERT INTO users(email,full_name,role)
           VALUES('dong-tk@x.test','Quản trị','admin') RETURNING id)
         INSERT INTO admins(user_id) SELECT id FROM u RETURNING user_id::text AS id`,
      )
    )[0]!['id'];
    await q(
      `INSERT INTO account_closure_reviews(user_id,credit_account_id,balance_vnd,created_by)
       SELECT driver_id,id,1000,$2 FROM credit_accounts WHERE driver_id=$1`,
      [driver, admin],
    );
    const exceptions = new BillingExceptionsQuery(db);
    const first = await exceptions.list(10);
    expect(first.closed_account_balances).toMatchObject({ total: 1 });
    const past = await exceptions.list(10, { closed_account_balances: 3 });
    expect(past.closed_account_balances).toEqual({ total: 1, items: [] });
    expect(await exceptions.listRefunds(['requested'], 10, 2)).toMatchObject({
      total: 0,
      blocking_total: 0,
      items: [],
    });
    expect(matchBillingRoute('/billing/exceptions', s('page_size=10&late_payments=2'))).toEqual({
      kind: 'exceptions',
      pageSize: 10,
      pages: { late_payments: 2 },
    });
    for (const query of ['page=1', 'late_payments=0', 'page_size=201', 'page_size=1&page_size=2'])
      expect(() => matchBillingRoute('/billing/exceptions', s(query))).toThrow();
  });

  it('hoàn tiền: ô tìm chạy được và không nhận chuỗi rỗng', async () => {
    const run = (query: string) =>
      runPaymentsRoute(db, matchPaymentsRoute('/billing/refunds/all', s(query))!);
    expect((await run('q=GD123')).body).toMatchObject({ total: 0, items: [] });
    await expect(run('q=')).rejects.toMatchObject(bad);
  });

  it('doanh thu: điền ngày, tìm, sắp xếp, cắt trang; tổng cả kỳ giữ nguyên', () => {
    const row = (day: string, vnd: number) => ({
      key: day,
      day,
      operator_id: null,
      operator_name: null,
      site_id: null,
      site_name: null,
      charge_point_id: null,
      serial_number: null,
      csms_billed_session_count: 1,
      csms_billed_energy_wh: 1,
      csms_billed_revenue_vnd: vnd,
      unattributed_session_count: 0,
      unattributed_energy_wh: 0,
    });
    const report = {
      from: '2026-11-01',
      to: '2026-11-30',
      group_by: 'day',
      rows: [row('2026-11-05', 500), row('2026-11-06', 900)],
      totals: { csms_billed_revenue_vnd: 1400 },
    } as unknown as RevenueReport;
    const view = (query: string) => {
      const r = matchRevenueRoute(
        'admin',
        '/revenue',
        s(`from=2026-11-01&to=2026-11-30&${query}`),
      )!;
      return revenuePage(report, r.view!);
    };
    const first = view('page=1&page_size=10');
    expect([first.total, first.all_total, first.rows.length]).toEqual([30, 30, 10]);
    expect(first.rows[0]).toMatchObject({ day: '2026-11-01', csms_billed_revenue_vnd: 0 });
    expect(first.totals.csms_billed_revenue_vnd).toBe(1400);
    const found = view('page=1&q=05/11');
    expect([found.total, found.all_total, found.rows[0]!.day]).toEqual([1, 30, '2026-11-05']);
    const top = view('page=1&page_size=2&sort=csms_billed_revenue_vnd&order=desc');
    expect(top.rows.map((r) => r.day)).toEqual(['2026-11-06', '2026-11-05']);
    const parse = (rest: string, query: string) =>
      matchRevenueRoute('admin', rest, s(`from=2026-11-01&to=2026-11-30&${query}`));
    for (const query of ['q=a', 'page=0', 'page=1&sort=site_name', 'page=1&order=asc'])
      expect(() => parse('/revenue', query)).toThrow();
    expect(() => parse('/revenue.csv', 'page=1')).toThrow();
  });
});
