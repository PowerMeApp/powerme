/**
 * Test tích hợp migration 0064 (T259 phần K + B): cột ưu đãi của `session_tariff_segments` và
 * `charging_statements`, giá trị mặc định, CHECK, FK và index. Nghiệp vụ ở
 * `t259b-session-discounts.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { getTableConfig } from 'drizzle-orm/pg-core';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { sessionTariffSegments } from '../src/db/schema/tariffs.js';
import { listMigrations, resetAndMigrate } from './helpers/apply-migrations.js';
import { subscriptionFixture } from './helpers/subscriptions.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

it('migration 0064 — chỉ một file mang số 0064', () => {
  expect(listMigrations().filter((n) => n.startsWith('0064'))).toEqual(['0064_session-discounts']);
});

describeDb('migration 0064 — ưu đãi phiên sạc', () => {
  let db: Db;
  let session: string;
  let driver: number;
  const q = async (sql: string, p: unknown[] = []) =>
    (await db.$client.query(sql, p)).rows as Record<string, any>[];
  const constraintOf = (p: Promise<unknown>) =>
    p.then(
      () => 'không bị từ chối',
      (e: { constraint?: string }) => e.constraint,
    );

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const f = subscriptionFixture(db, new CreditLedgerService(db), () => '0');
    const d = await f.driver();
    driver = d.id;
    // Ghi bảng kê theo đúng các cột cũ: hai khoản giảm phải tự về 0.
    await (
      await f.unresolvedRfid(d)
    )();
    session = (await q('SELECT session_id::text AS id FROM charging_statements'))[0]!['id'];
  });
  afterAll(() => db.$client.end());

  it('dòng ghi theo cột cũ: hai khoản giảm 0, không có gói', async () => {
    expect(
      await q(
        `SELECT driver_subscription_id AS sub, plan_discount_vnd::int AS plan,
           promo_discount_vnd::int AS promo FROM charging_statements`,
      ),
    ).toEqual([{ sub: null, plan: 0, promo: 0 }]);
  });

  it('bảng kê: số giảm âm, giảm theo gói mà không có gói, gói không tồn tại đều bị từ chối', async () => {
    const set = (v: string) =>
      constraintOf(q(`UPDATE charging_statements SET ${v} WHERE session_id=$1`, [session]));
    expect(await set('promo_discount_vnd=-1')).toBe('charging_statements_discount_check');
    expect(await set('plan_discount_vnd=-1')).toBe('charging_statements_discount_check');
    expect(await set('plan_discount_vnd=1')).toBe('charging_statements_discount_check');
    expect(await set('driver_subscription_id=999')).toBe(
      'charging_statements_driver_subscription_id_fkey',
    );
  });

  it('bảng kê: có gói thì ghi được số giảm theo gói, kể cả 0 đồng', async () => {
    const plan = (
      await q(
        `INSERT INTO subscription_plans(plan_code,version_no,name,billing_period,price_vnd)
         VALUES('GOI-0064',1,'Gói','monthly',99000) RETURNING id`,
      )
    )[0]!['id'];
    const sub = (
      await q(
        `INSERT INTO driver_subscriptions(driver_id,plan_id,origin,started_at,anchor_at,
           current_period_start,current_period_end,next_attempt_at,idempotency_key,created_at)
         VALUES($1,$2,'purchase','2026-03-01Z','2026-03-01Z','2026-03-01Z','2026-04-01Z',
           '2026-04-01Z','key-0064-1','2026-03-01Z') RETURNING id`,
        [driver, plan],
      )
    )[0]!['id'];
    for (const discount of [0, 500])
      await q(
        `UPDATE charging_statements SET driver_subscription_id=$2,plan_discount_vnd=$3
         WHERE session_id=$1`,
        [session, sub, discount],
      );
  });

  it('khung giá: mặc định 0 và từ chối số âm; schema TS khớp DB', async () => {
    const period = (
      await q(
        `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
         SELECT operator_id,'normal','00:00','24:00',3800,'2026-01-01' FROM sites LIMIT 1 RETURNING id`,
      )
    )[0]!['id'];
    const [row] = await q(
      `INSERT INTO session_tariff_segments(session_id,tariff_period_id,segment_start,segment_end,
         energy_wh,amount_vnd) VALUES($1,$2,now(),now(),0,0)
       RETURNING plan_discount_milli_vnd::int AS plan, promo_discount_milli_vnd::int AS promo`,
      [session, period],
    );
    expect(row).toEqual({ plan: 0, promo: 0 });
    for (const col of ['plan', 'promo'])
      expect(
        await constraintOf(q(`UPDATE session_tariff_segments SET ${col}_discount_milli_vnd=-1`)),
      ).toBe('session_tariff_segments_discount_check');
    const inDb = (
      await q(
        `SELECT column_name AS name FROM information_schema.columns
         WHERE table_name='session_tariff_segments'`,
      )
    ).map((r) => r['name'] as string);
    expect(
      getTableConfig(sessionTariffSegments)
        .columns.map((c) => c.name)
        .sort(),
    ).toEqual(inDb.sort());
  });
});
