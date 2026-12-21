/**
 * Test tích hợp seed tài xế và lịch sử demo (BE-27, T232).
 *
 * Demo local và staging cùng nạp seed.sql, seed-app.sql rồi seed-history.sql. Test kiểm tra dữ liệu
 * tìm trạm, bảo toàn sổ cái phát sinh, lịch sử quyết toán và khả năng nạp lại.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì cả describe bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createDb, Db } from '../src/db/db.module.js';
import { searchStations } from '../src/sessions/station-search.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const DEMO = path.join(__dirname, '..', 'demo');
const SEED_SQL = readFileSync(path.join(DEMO, 'seed.sql'), 'utf8');
const SEED_APP_SQL = readFileSync(path.join(DEMO, 'seed-app.sql'), 'utf8');
const SEED_HISTORY_SQL = readFileSync(path.join(DEMO, 'seed-history.sql'), 'utf8');
const [DS01, DS02, DS03] = [
  'app.ds01@powerme.test',
  'app.ds02@powerme.test',
  'app.ds03@powerme.test',
];
const EMAILS = [DS01, DS02, DS03];
// Toạ độ chợ Bến Thành (Quận 1).
const Q1 = { latitude: 10.7725, longitude: 106.698 };

const COUNTS = `SELECT
  (SELECT count(*) FROM sites)::int AS sites,
  (SELECT count(*) FROM charge_points)::int AS charge_points,
  (SELECT count(*) FROM connectors)::int AS connectors,
  (SELECT count(*) FROM vehicle_models)::int AS vehicle_models,
  (SELECT count(*) FROM users)::int AS users,
  (SELECT count(*) FROM vehicles)::int AS vehicles,
  (SELECT count(*) FROM credit_accounts)::int AS credit_accounts,
  (SELECT count(*) FROM top_ups)::int AS top_ups,
  (SELECT count(*) FROM credit_transactions)::int AS credit_transactions,
  (SELECT count(*) FROM loyalty_accounts)::int AS loyalty_accounts,
  (SELECT count(*) FROM loyalty_transactions)::int AS loyalty_transactions,
  (SELECT count(*) FROM sessions)::int AS sessions,
  (SELECT count(*) FROM session_tariff_segments)::int AS segments,
  (SELECT count(*) FROM meter_values)::int AS meter_values,
  (SELECT count(*) FROM charging_statements)::int AS statements,
  (SELECT count(*) FROM refunds)::int AS refunds,
  (SELECT count(*) FROM e_invoices)::int AS invoices,
  (SELECT count(*) FROM charge_point_lifecycle_events)::int AS lifecycle_events,
  (SELECT count(*) FROM fault_reports)::int AS fault_reports,
  (SELECT count(*) FROM fault_events)::int AS fault_events`;

describeDb('Seed app và lịch sử tài xế (BE-27, T232)', () => {
  let db: Db;
  const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) =>
    (await db.$client.query(sql, args)).rows as T[];
  const seedAll = async () => {
    await db.$client.query(SEED_SQL);
    await db.$client.query(SEED_APP_SQL);
    await db.$client.query(SEED_HISTORY_SQL);
  };
  const driver = async (email: string) =>
    (await q<{ id: string }>('SELECT id::text AS id FROM users WHERE email=$1', [email]))[0]!.id;
  const vehicle = async (plate: string) =>
    (
      await q<{ id: string }>('SELECT id::text AS id FROM vehicles WHERE plate_number=$1', [plate])
    )[0]!.id;
  const search = async (email: string, plate: string, extra = {}) => {
    const c = await db.$client.connect();
    try {
      return await searchStations(
        c,
        await driver(email),
        await vehicle(plate),
        { ...Q1, sort: 'distance', pageSize: 50, ...extra },
        60_000,
        120_000,
      );
    } finally {
      c.release();
    }
  };

  beforeAll(async () => {
    db = createDb(DATABASE_URL as string);
    await resetAndMigrate(db.$client);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('lần đầu: 11 trạm, 14 trụ, 26 súng, 11 mẫu xe, 3 tài xế, 5 xe; trụ in_service không credential', async () => {
    await seedAll();
    const [row] = await q(
      `SELECT (SELECT count(*) FROM sites WHERE site_code LIKE 'HCM-APP-%')::int AS sites,
        (SELECT count(*) FROM charge_points WHERE serial_number LIKE 'PMAPP-%')::int AS cps,
        (SELECT count(*) FROM charge_points WHERE serial_number LIKE 'PMAPP-%'
           AND lifecycle='in_service' AND basic_auth_password_hash IS NULL AND NOT is_online
           AND last_message_at IS NULL AND online_changed_at IS NULL)::int AS cps_offline_no_cred,
        (SELECT count(*) FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
           WHERE cp.serial_number LIKE 'PMAPP-%')::int AS connectors,
        (SELECT array_agg(DISTINCT c.connector_type::text ORDER BY c.connector_type::text) FROM connectors c
           JOIN charge_points cp ON cp.id=c.charge_point_id WHERE cp.serial_number LIKE 'PMAPP-%') AS kinds,
        (SELECT count(*) FROM vehicle_models)::int AS models,
        (SELECT count(*) FROM users u JOIN drivers d ON d.user_id=u.id
           WHERE u.email = ANY($1) AND u.role='driver' AND u.account_status='active')::int AS drivers,
        (SELECT count(*) FROM vehicles v JOIN users u ON u.id=v.driver_id WHERE u.email = ANY($1))::int AS vehicles,
        (SELECT count(*) FROM users WHERE email = ANY($1) AND password_hash IS NOT NULL)::int AS with_password`,
      [EMAILS],
    );
    expect(row).toEqual({
      sites: 11,
      cps: 14,
      cps_offline_no_cred: 14,
      connectors: 26,
      kinds: ['ccs2', 'chademo', 'type2'],
      models: 11,
      drivers: 3,
      vehicles: 5,
      // Mật khẩu do seed-demo.mjs đặt từ DEMO_DRIVER_PASSWORD, không bao giờ từ SQL trong repo.
      with_password: 0,
    });
  });

  it('QA-15: ba trạm FPT trống không hiện trên bản đồ; có trụ in_service ccs2 thì hiện cho DS-01', async () => {
    await seedAll();
    const sites = await q<{ site_code: string; cps: number }>(
      `SELECT s.site_code,(SELECT count(*) FROM charge_points cp WHERE cp.site_id=s.id)::int AS cps
         FROM sites s WHERE s.site_code LIKE '%-ONB-FPT-01' ORDER BY s.site_code`,
    );
    expect(sites).toEqual([
      { site_code: 'CT-ONB-FPT-01', cps: 0 },
      { site_code: 'DN-ONB-FPT-01', cps: 0 },
      { site_code: 'HCM-ONB-FPT-01', cps: 0 },
    ]);
    const fpt = { latitude: 10.8411, longitude: 106.8098, radiusKm: 1 };
    const before = await search(DS01, '51K-901.01', fpt);
    expect(before.items.map((s) => s.site_code)).toEqual([]);

    // Như kết quả onboard + lần nối đầu (STM-3 #2, #3): trụ in_service, một súng ccs2.
    await db.$client.query(
      `WITH cp AS (
         INSERT INTO charge_points (serial_number, display_code, site_id, model, rated_power_kw, lifecycle)
         SELECT 'QA15-FPT-TEST', 'PM-D1-HCM-9901', s.id, 'D1-120', 120, 'in_service'
           FROM sites s WHERE s.site_code='HCM-ONB-FPT-01' RETURNING id)
       INSERT INTO connectors (charge_point_id, connector_no, connector_type, max_power_kw)
       SELECT id, 1, 'ccs2', 120 FROM cp`,
    );
    const after = await search(DS01, '51K-901.01', fpt);
    expect(after.items.map((s) => s.site_code)).toEqual(['HCM-ONB-FPT-01']);
    await db.$client.query(
      `DELETE FROM connectors WHERE charge_point_id=(SELECT id FROM charge_points WHERE serial_number='QA15-FPT-TEST');
       DELETE FROM charge_points WHERE serial_number='QA15-FPT-TEST'`,
    );
  });

  it('số dư = sổ cái: DS-01 200.000, DS-02 30.000, DS-03 100.000 + 600 điểm (lô earn có hạn)', async () => {
    const rows = await q(
      `SELECT u.email, ca.balance_vnd::int AS balance,
         (SELECT sum(amount_vnd) FROM credit_transactions ct WHERE ct.credit_account_id=ca.id)::int AS ledger,
         (SELECT balance_after_vnd FROM credit_transactions ct WHERE ct.credit_account_id=ca.id
           ORDER BY entry_no DESC LIMIT 1)::int AS last_after,
         la.points_balance::int AS points,
         (SELECT coalesce(sum(points),0) FROM loyalty_transactions lt WHERE lt.loyalty_account_id=la.id)::int AS points_ledger,
         (SELECT bool_and(transaction_type='earn' AND expires_at > now()) FROM loyalty_transactions lt
           WHERE lt.loyalty_account_id=la.id) AS lots_alive
       FROM users u JOIN credit_accounts ca ON ca.driver_id=u.id JOIN loyalty_accounts la ON la.driver_id=u.id
       WHERE u.email = ANY($1) ORDER BY u.email`,
      [EMAILS],
    );
    expect(rows).toEqual([
      {
        email: DS01,
        balance: 200000,
        ledger: 200000,
        last_after: 200000,
        points: 0,
        points_ledger: 0,
        lots_alive: null,
      },
      {
        email: DS02,
        balance: 30000,
        ledger: 30000,
        last_after: 30000,
        points: 0,
        points_ledger: 0,
        lots_alive: null,
      },
      {
        email: DS03,
        balance: 100000,
        ledger: 100000,
        last_after: 100000,
        points: 600,
        points_ledger: 600,
        lots_alive: true,
      },
    ]);
  });

  it('chạy lại hai lần: không nhân đôi dòng nào', async () => {
    const [before] = await q(COUNTS);
    await seedAll();
    await seedAll();
    const [after] = await q(COUNTS);
    expect(after).toEqual(before);
  });

  it('T232: lịch sử sạc có biểu đồ, khung cao điểm và quyết toán khớp sổ cái', async () => {
    const [row] = await q(`
      WITH history AS (SELECT * FROM sessions WHERE id_tag LIKE 'T232-HISTORY-%')
      SELECT count(*)::int AS sessions,
         bool_and((h.cp_started_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN
           (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 14 AND
           (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 7) AS recent,
         array_agg(DISTINCT h.status::text ORDER BY h.status::text) AS statuses,
         count(*) FILTER (WHERE h.payment_mode = 'unattributed' AND h.driver_id IS NULL)::int AS unattributed,
         bool_and((SELECT count(*) FROM meter_values mv WHERE mv.session_id = h.id) = 5) AS samples,
         bool_or(c.connector_type = 'type2' AND vm.connector_type = 'ccs2') AS ccs2_on_type2,
         count(st.session_id)::int AS statements,
         bool_and(coalesce((SELECT sum(seg.energy_wh) = st.energy_wh AND sum(seg.amount_vnd) = st.amount_vnd
            AND count(DISTINCT t.band) = 2 AND bool_or(t.band = 'peak')
            FROM session_tariff_segments seg JOIN tariff_periods t ON t.id = seg.tariff_period_id
            WHERE seg.session_id = st.session_id), false)
            AND ct.amount_vnd = -st.amount_vnd AND lt.points = st.earned_points)
            FILTER (WHERE st.session_id IS NOT NULL) AS settled
      FROM history h JOIN connectors c ON c.id = h.connector_id
      LEFT JOIN vehicles v ON v.id = h.vehicle_id
      LEFT JOIN vehicle_models vm ON vm.id = v.vehicle_model_id
      LEFT JOIN charging_statements st ON st.session_id = h.id
      LEFT JOIN credit_transactions ct ON ct.id = st.debit_id
      LEFT JOIN loyalty_transactions lt ON lt.id = st.loyalty_entry_id`);
    expect(row).toEqual({
      sessions: 24,
      recent: true,
      statuses: ['closed', 'failed', 'reconciled', 'review'],
      unattributed: 2,
      samples: true,
      ccs2_on_type2: true,
      statements: 18,
      settled: true,
    });
  });

  it('T232: lịch sử ví, hóa đơn, hoàn tiền, sự cố và vòng đời trụ có dữ liệu', async () => {
    const [row] = await q(`
      SELECT
        (SELECT array_agg(status::text ORDER BY status::text) FROM top_ups
           WHERE credit_account_id = ca.id) AS top_ups,
        (SELECT count(*)::int FROM refunds r JOIN top_ups t ON t.id = r.top_up_id
           WHERE t.credit_account_id = ca.id AND r.status = 'done') AS refunds,
        (SELECT count(*)::int FROM e_invoices e JOIN top_ups t ON t.id = e.top_up_id
           WHERE t.credit_account_id = ca.id AND e.status = 'issued' AND e.vat_amount_vnd > 0) AS invoices,
        ca.balance_vnd = (SELECT sum(amount_vnd) FROM credit_transactions WHERE credit_account_id = ca.id)
          AS balance_matches,
        (SELECT array_agg(f.status::text ORDER BY f.status::text) FROM fault_events f
           JOIN charge_points cp ON cp.id = f.charge_point_id WHERE cp.serial_number = 'PMDEMO-T232-01') AS faults,
        (SELECT array_agg(event ORDER BY at) FROM charge_point_lifecycle_events e
           JOIN charge_points cp ON cp.id = e.charge_point_id WHERE cp.serial_number = 'PMDEMO-T232-01') AS lifecycle,
        (SELECT count(*)::int FROM connectors c JOIN charge_points cp ON cp.id = c.charge_point_id
           WHERE cp.serial_number = 'PMDEMO-T232-01' AND c.operational_status = 'suspended') AS suspended_connectors,
        (SELECT account_status::text FROM users WHERE email = 'app.history.suspended@powerme.test') AS suspended
      FROM users u JOIN credit_accounts ca ON ca.driver_id = u.id WHERE u.email = 'app.history@powerme.test'`);
    expect(row).toEqual({
      top_ups: ['credited', 'expired', 'failed', 'refunded'],
      refunds: 1,
      invoices: 1,
      balance_matches: true,
      faults: ['raised', 'resolved'],
      lifecycle: ['DISABLE', 'ENABLE'],
      suspended_connectors: 1,
      suspended: 'suspended',
    });
  });

  it('không ghi đè dữ liệu phát sinh: sổ cái đã có dòng mới, xe mặc định do app đổi, trạng thái súng', async () => {
    const [acc] = await q<{ id: string }>(
      `SELECT ca.id::text AS id FROM credit_accounts ca JOIN users u ON u.id=ca.driver_id WHERE u.email=$1`,
      [DS01],
    );
    // Giả lập app đã phát sinh: một điều chỉnh -50.000, đổi xe mặc định, một StatusNotification.
    await q(
      `INSERT INTO credit_transactions (credit_account_id, entry_no, transaction_type, amount_vnd, balance_after_vnd, adjustment_reason)
       VALUES ($1, 2, 'adjustment', -50000, 150000, 'manual')`,
      [acc!.id],
    );
    await q(`UPDATE credit_accounts SET balance_vnd=150000 WHERE id=$1`, [acc!.id]);
    await q(`UPDATE vehicles SET is_default = (plate_number = '51K-901.02')
             WHERE plate_number IN ('51K-901.01','51K-901.02')`);
    await q(`UPDATE connectors SET status='Faulted', status_changed_at=now()
             WHERE charge_point_id=(SELECT id FROM charge_points WHERE serial_number='PMAPP-Q3-01A') AND connector_no=2`);
    await seedAll();
    const [after] = await q(
      `SELECT ca.balance_vnd::int AS balance, (SELECT count(*) FROM credit_transactions WHERE credit_account_id=ca.id)::int AS entries,
         (SELECT string_agg(plate_number, ',') FROM vehicles WHERE driver_id=ca.driver_id AND is_default) AS default_plate,
         (SELECT status::text FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
           WHERE cp.serial_number='PMAPP-Q3-01A' AND c.connector_no=2) AS status
       FROM credit_accounts ca WHERE ca.id=$1`,
      [acc!.id],
    );
    expect(after).toEqual({
      balance: 150000,
      entries: 2,
      default_plate: '51K-901.02',
      status: 'Faulted',
    });
  });

  it('tìm trạm gần Quận 1: xe CCS2 thấy súng Type 2 và phân biệt offline với tạm ngừng', async () => {
    const r = await search(DS01, '51K-901.01');
    const codes = r.items.map((s) => s.site_code);
    expect(codes).toEqual(
      expect.arrayContaining(['HCM-APP-Q1-01', 'HCM-APP-Q7-01', 'HCM-APP-TB-01']),
    );
    expect(codes).toContain('HCM-APP-Q10-01'); // chỉ Type2
    const distances = r.items.map((s) => s.distance_m!);
    expect([...distances].sort((a, b) => a - b)).toEqual(distances);
    const q1 = r.items.find((s) => s.site_code === 'HCM-APP-Q1-01')!;
    expect(q1.distance_m!).toBeLessThan(200);
    expect(q1.connectors.every((c) => ['ccs2', 'type2'].includes(c.connector_type))).toBe(true);
    const suspended = q1.connectors.filter((c) => c.suspended);
    expect(suspended).toEqual([
      expect.objectContaining({
        display_code: 'PM-DC60-HCM-9320',
        connector_no: 2,
        driver_status: 'unavailable',
      }),
    ]);
    expect(
      q1.connectors.filter((c) => !c.suspended).every((c) => c.driver_status === 'offline'),
    ).toBe(true);
  });

  it('xe CCS2, Leaf CHAdeMO + Type 2 và xe chỉ Type 2 thấy đúng cổng', async () => {
    const ioniq = (await search(DS03, '51K-903.01')).items.map((s) => s.site_code);
    expect(ioniq).toContain('HCM-APP-Q1-01');
    expect(
      ioniq.filter((c) => ['HCM-APP-Q7-01', 'HCM-APP-TD-02', 'HCM-APP-TB-01'].includes(c)),
    ).toHaveLength(3);
    const leaf = (await search(DS01, '51K-901.02')).items.map((s) => s.site_code).sort();
    expect(leaf).toEqual([
      'HCM-APP-Q1-01',
      'HCM-APP-Q10-01',
      'HCM-APP-Q3-01',
      'HCM-APP-TD-01',
      'HCM-APP-TD-02',
      'HCM-DEMO-01',
    ]);
    const mini = (await search(DS03, '51K-903.02')).items.map((s) => s.site_code).sort();
    expect(mini).toEqual([
      'HCM-APP-Q1-01',
      'HCM-APP-Q10-01',
      'HCM-APP-TD-01',
      'HCM-APP-TD-02',
      'HCM-DEMO-01',
    ]);
  });

  it('BE-30: tài xế mẫu có số điện thoại E.164 khác nhau (cả hai tài xế demo của seed.sql)', async () => {
    const rows = await q(
      `SELECT email, phone_number FROM users
       WHERE email = ANY($1) OR email LIKE '%.demo@powerme.test' AND role = 'driver' ORDER BY email`,
      [EMAILS],
    );
    expect(rows).toEqual([
      { email: DS01, phone_number: '+84900000101' },
      { email: DS02, phone_number: '+84900000102' },
      { email: DS03, phone_number: '+84900000103' },
      { email: 'driver.demo@powerme.test', phone_number: '+84900000001' },
      { email: 'driver2.demo@powerme.test', phone_number: '+84900000002' },
    ]);
  });

  // Chạy cuối: dựng lại DB.
  it('BE-30: số mẫu đã có người khác dùng → tài xế mẫu không có số, seed không lỗi; số trống lại thì seed lần sau điền vào', async () => {
    await resetAndMigrate(db.$client);
    await q(
      `INSERT INTO users (email, full_name, phone_number, role) VALUES ('nguoi-khac@example.invalid', 'Nguoi Khac', '+84900000102', 'driver')`,
    );
    await seedAll();
    const phones = async () =>
      (
        await q<{ email: string; phone_number: string | null }>(
          'SELECT email, phone_number FROM users WHERE email = ANY($1) ORDER BY email',
          [EMAILS],
        )
      ).map((r) => r.phone_number);
    expect(await phones()).toEqual(['+84900000101', null, '+84900000103']);
    await q(`UPDATE users SET phone_number = NULL WHERE email = 'nguoi-khac@example.invalid'`);
    await seedAll();
    expect(await phones()).toEqual(['+84900000101', '+84900000102', '+84900000103']);
    // Không ghi đè số đã có.
    await q(`UPDATE users SET phone_number = '+84911111111' WHERE email = $1`, [DS01]);
    await seedAll();
    expect(await phones()).toEqual(['+84911111111', '+84900000102', '+84900000103']);
  });
});
