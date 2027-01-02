/**
 * Sắp xếp danh sách ở server (list-sort.ts): chạy MỌI cột của từng route trên Postgres thật (biểu
 * thức SQL sai tên cột chỉ lộ ở đây), kiểm thứ tự hai chiều, phân trang không trùng / sót dòng khi
 * giá trị bằng nhau, và danh sách có tài xế không sắp được theo trường bị che (T236).
 *
 * Cần DATABASE_URL (DB test riêng — schema bị drop); thiếu thì skip.
 */
import { createDb, type Db } from '../src/db/db.module.js';
import { runOnboardingRoute } from '../src/operator-api/charge-point-onboarding.js';
import { listAdminSessions } from '../src/operator-api/admin-sessions.js';
import { listAdminSites } from '../src/operator-api/admin-sites.js';
import {
  listTransactions,
  matchTransactionsRoute,
} from '../src/operator-api/admin-transactions.js';
import { matchUsersRoute, searchUsers } from '../src/operator-api/admin-users.js';
import { matchFaultRoute } from '../src/operator-api/operator-faults.js';
import {
  parseChargePointList,
  runMonitoringRoute,
} from '../src/operator-api/operator-monitoring.js';
import { matchPaymentsRoute, runPaymentsRoute } from '../src/operator-api/admin-payments.js';
import { runVehicleModelsRoute } from '../src/operator-api/admin-vehicle-models.js';
import { REFUND_SORT, TOP_UP_SORT } from '../src/billing/payments.query.js';
import { listReservations } from '../src/operator-api/reservations.js';
import { listOperatorSessions } from '../src/operator-api/operator-sessions.js';
import { FAULT_SORT, listFaults } from '../src/stations/faults/fault-queries.js';
import type { Principal } from '../src/users/roles-guard.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
type Item = Record<string, any>;
type Page = { items: Item[]; total: number };

describeDb('sắp xếp danh sách ở server', () => {
  let db: Db;
  let principal: Principal;
  const lists: Record<string, (q: URLSearchParams) => Promise<Page>> = {};
  const q = (text: string, params: unknown[] = []) => db.$client.query(text, params);

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    await q(
      `INSERT INTO operators(id,legal_name,tax_code) OVERRIDING SYSTEM VALUE VALUES(901,'Đơn vị','0900000901')`,
    );
    await q(`INSERT INTO sites(id,operator_id,site_code,site_name) OVERRIDING SYSTEM VALUE
      VALUES(901,901,'C','Trạm A'),(902,901,'A','Trạm C'),(903,901,'B','Trạm B')`);
    await q(`INSERT INTO charge_points(id,serial_number,display_code,site_id,lifecycle,rated_power_kw,last_message_at)
      OVERRIDING SYSTEM VALUE SELECT 900+n,'SR-'||(10-n),'PM-'||n,901,'in_service',CASE WHEN n<5 THEN 60 END,
      now()-n*interval '1 minute' FROM generate_series(1,6) n`);
    await q(`INSERT INTO connectors(id,charge_point_id,connector_no) OVERRIDING SYSTEM VALUE
      SELECT 900+n,900+n,1 FROM generate_series(1,6) n`);
    await q(`INSERT INTO sessions(transaction_no,charge_point_id,connector_id,connector_no,id_tag,origin,payment_mode,
        status,meter_start_wh,meter_stop_wh,energy_wh,cp_started_at,received_started_at,cp_stopped_at,received_stopped_at)
      SELECT 9000+n,900+n,900+n,1,'T'||n,'rfid','unattributed','closed',0,(n%3)*1000,(n%3)*1000,
        now()-n*interval '1 hour',now()-n*interval '1 hour',now()-n*interval '30 minutes',now()-n*interval '30 minutes'
      FROM generate_series(1,6) n`);
    await q(`INSERT INTO fault_events(event_no,charge_point_id,connector_id,source,error_code,status,raised_at)
      VALUES(9001,901,901,'ocpp','OtherError','raised',now()),
            (9002,902,902,'ocpp','GroundFailure','raised',now()-interval '1 hour')`);
    await q(`INSERT INTO users(email,full_name,role) VALUES('b@x.test','An','admin'),('a@x.test','Bình','admin'),
      ('d@x.test','Tài xế','driver')`);
    // Nạp tiền, hoàn tiền, đặt chỗ, mẫu xe: mỗi danh sách hai dòng khác giá trị.
    await q(`INSERT INTO drivers(user_id,consent_version,consent_given_at)
      SELECT id,'v1',now() FROM users WHERE email='d@x.test'`);
    await q(`INSERT INTO credit_accounts(driver_id) SELECT id FROM users WHERE email='d@x.test'
      ON CONFLICT DO NOTHING`);
    await q(`INSERT INTO top_ups(gateway_reference,credit_account_id,amount_vnd,amount_paid_vnd,status,
        gateway_transaction_no,idempotency_key,expires_at,created_at,completed_at)
      SELECT 'SORT'||n,a.id,n*100000,n*100000,'credited',(7000+n)::text,'sort-'||n,now(),
        now()-n*interval '1 hour',now() FROM generate_series(1,2) n, credit_accounts a`);
    await q(`INSERT INTO refunds(top_up_id,kind,amount_vnd,status,completed_at,confirmed_via_query)
      SELECT t.id,'account_closure',t.amount_vnd,'done',now(),true
      FROM top_ups t`);
    await q(`INSERT INTO vehicle_models(brand,model_name,connector_type,battery_capacity_kwh)
      VALUES('Sort','A','ccs2',40),('Sort','B','ccs2',80)`);
    await q(`INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number)
      SELECT d.user_id,(SELECT max(id) FROM vehicle_models),'51K-00001' FROM drivers d`);
    await q(`INSERT INTO reservations(driver_id,connector_id,hold_mode,expires_at,vehicle_id,delivery_state,status)
      SELECT v.driver_id,900+n,'reserve_now',now()+n*interval '10 minutes',v.id,'accepted','cancelled_free'
      FROM vehicles v, generate_series(1,2) n`);
    principal = { userId: '1', role: 'operator_staff', operatorId: '901', siteId: '901' };
    const thresholds = { staleAfterMs: 600_000, offlineAfterMs: 900_000 };
    lists['admin sessions'] = (s) => listAdminSessions(db, s);
    lists['operator sessions'] = (s) => listOperatorSessions(db, principal, s);
    lists['sites'] = (s) => listAdminSites(db, s);
    const MASTER_VIEW = { userId: '0', isMaster: true };
    lists['users'] = (s) => searchUsers(db, matchUsersRoute('/users', s)!, MASTER_VIEW);
    lists['staff'] = (s) => {
      s.set('role', 'staff_all');
      return searchUsers(db, matchUsersRoute('/users', s)!, MASTER_VIEW);
    };
    lists['charge points'] = (s) =>
      runMonitoringRoute(
        parseChargePointList(s, false),
        principal,
        db,
        thresholds,
      ) as Promise<Page>;
    lists['registry'] = async (s) =>
      (
        await runOnboardingRoute(
          { kind: 'registry' } as never,
          { userId: '1', role: 'admin' },
          db,
          s,
          undefined as never,
        )
      ).body as Page;
    lists['transactions'] = (s) => {
      const day = (ago: number) =>
        new Date(Date.now() + 7 * 3_600_000 - ago * 86_400_000).toISOString().slice(0, 10);
      s.set('from', day(7));
      s.set('to', day(0));
      const r = matchTransactionsRoute('/transactions', s)!;
      if (r.format !== 'json') throw new Error('json');
      return listTransactions(db, r, r.page, r.pageSize, r.sort) as Promise<Page>;
    };
    lists['faults'] = async (s) => {
      const r = matchFaultRoute('/faults', s)!;
      if (r.kind !== 'list') throw new Error('list');
      const items = await listFaults(
        db,
        r.status,
        r.pageSize,
        901,
        0,
        undefined,
        undefined,
        [901],
        undefined,
        r.extra,
      );
      return { items: items as unknown as Item[], total: items.length };
    };
    lists['top-ups'] = async (s) =>
      (await runPaymentsRoute(db, matchPaymentsRoute('/billing/top-ups', s)!)).body as Page;
    lists['refunds'] = async (s) =>
      (await runPaymentsRoute(db, matchPaymentsRoute('/billing/refunds/all', s)!)).body as Page;
    lists['reservations'] = (s) =>
      listReservations(db, { userId: '1', role: 'admin' }, s) as Promise<Page>;
    lists['vehicle models'] = async (s) =>
      (await runVehicleModelsRoute(db, '1', { kind: 'list' } as never, undefined, s)).body as Page;
  }, 120_000);

  afterAll(async () => db?.$client.end());

  const SESSION = ['started_at', 'energy_wh', 'debit_vnd', 'status', 'site_name', 'serial_number'];
  const USER = ['created_at', 'account_status', 'role', 'site_code'];
  const COLUMNS: Record<string, string[]> = {
    'admin sessions': SESSION,
    'operator sessions': SESSION,
    sites: ['site_code', 'site_name', 'status', 'charge_points', 'created_at'],
    users: USER,
    staff: [...USER, 'full_name', 'email'],
    'charge points': ['serial_number', 'display_code', 'site_name', 'lifecycle', 'last_message_at'],
    registry: [
      'serial_number',
      'display_code',
      'model',
      'rated_power_kw',
      'warranty_until',
      'lifecycle',
      'site_name',
      'created_at',
    ],
    transactions: ['period_at', 'energy_wh', 'amount_vnd', 'site_name'],
    faults: Object.keys(FAULT_SORT),
    'top-ups': Object.keys(TOP_UP_SORT),
    refunds: Object.keys(REFUND_SORT),
    reservations: ['created_at', 'expires_at', 'status'],
    'vehicle models': [
      'model_name',
      'battery_capacity_kwh',
      'rated_range_km',
      'max_dc_kw',
      'vehicles_in_use',
      'specs_updated_at',
    ],
  };

  it.each(Object.entries(COLUMNS).flatMap(([l, cols]) => cols.map((c) => [l, c] as const)))(
    '%s theo %s chạy được, đủ dòng ở cả hai chiều',
    async (list, column) => {
      const plain = await lists[list]!(new URLSearchParams());
      expect(plain.items.length).toBeGreaterThan(1);
      for (const order of ['asc', 'desc']) {
        const r = await lists[list]!(new URLSearchParams({ sort: column, order }));
        expect(r.total).toBe(plain.total);
        expect(r.items).toHaveLength(plain.items.length);
      }
    },
  );

  const values = async (list: string, sort: string, order: string, key = sort) =>
    (await lists[list]!(new URLSearchParams({ sort, order }))).items.map((i) => i[key]);

  it('thứ tự đúng ở cả hai chiều', async () => {
    expect(await values('sites', 'site_code', 'asc')).toEqual(['A', 'B', 'C']);
    expect(await values('sites', 'site_name', 'desc')).toEqual(['Trạm C', 'Trạm B', 'Trạm A']);
    expect((await values('sites', 'charge_points', 'desc'))[0]).toBe(6);
    const serials = await values('charge points', 'serial_number', 'asc');
    expect(serials).toEqual([...serials].sort());
    expect(await values('admin sessions', 'energy_wh', 'desc')).toEqual([
      2000, 2000, 1000, 1000, 0, 0,
    ]);
    expect(await values('operator sessions', 'energy_wh', 'asc')).toEqual([
      0, 0, 1000, 1000, 2000, 2000,
    ]);
    expect(await values('faults', 'severity', 'desc', 'errorCode')).toEqual([
      'GroundFailure',
      'OtherError',
    ]);
    expect(await values('staff', 'full_name', 'asc')).toEqual(['An', 'Bình']);
    expect(await values('top-ups', 'amount_vnd', 'desc')).toEqual([200000, 100000]);
    expect(await values('refunds', 'amount_vnd', 'asc')).toEqual([100000, 200000]);
    const kwh = (await values('vehicle models', 'battery_capacity_kwh', 'desc')).filter(Boolean);
    expect(kwh).toEqual([...kwh].sort((a, b) => b - a));
    expect((await values('vehicle models', 'vehicles_in_use', 'desc'))[0]).toBe(1);
    // Giá trị trống luôn ở cuối.
    for (const order of ['asc', 'desc'])
      expect((await values('registry', 'rated_power_kw', order)).slice(-2)).toEqual([null, null]);
  });

  it('phân trang khi nhiều dòng bằng nhau: không trùng, không sót', async () => {
    const seen: string[] = [];
    for (const page of ['1', '2', '3'])
      seen.push(
        ...(
          await lists['admin sessions']!(
            new URLSearchParams({ sort: 'status', page, page_size: '2' }),
          )
        ).items.map((i) => i.id as string),
      );
    expect(new Set(seen).size).toBe(6);
  });

  it('cột lạ → 400; danh sách có tài xế không sắp theo tên / email (T236)', async () => {
    for (const list of Object.keys(COLUMNS))
      await expect(
        (async () => lists[list]!(new URLSearchParams({ sort: 'password_hash' })))(),
      ).rejects.toMatchObject({ status: 400 });
    for (const role of ['', 'driver'])
      for (const sort of ['full_name', 'email'])
        expect(() =>
          matchUsersRoute('/users', new URLSearchParams({ sort, ...(role ? { role } : {}) })),
        ).toThrow('invalid_input');
    expect(() =>
      matchTransactionsRoute('/transactions.csv', new URLSearchParams({ sort: 'period_at' })),
    ).toThrow('invalid_input');
  });
});
