/**
 * Test tích hợp migration 0063 (T259 phần A): enum `subscription_fee`, bốn bảng gói thành viên, CHECK,
 * unique một phần và trigger chống sửa gói đã mở bán. Nghiệp vụ ở `t259a-*.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { createDb, type Db } from '../src/db/db.module.js';
import { creditTransactions } from '../src/db/schema/billing.js';
import {
  driverSubscriptions,
  planBenefits,
  subscriptionPeriods,
  subscriptionPlans,
} from '../src/db/schema/subscriptions.js';
import { listMigrations, resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const TABLES: PgTable[] = [
  subscriptionPlans,
  planBenefits,
  driverSubscriptions,
  subscriptionPeriods,
];

it('migration 0063 — chỉ một file mang số 0063', () => {
  expect(listMigrations().filter((n) => n.startsWith('0063'))).toEqual(['0063_subscriptions']);
});

describeDb('migration 0063 — gói thành viên', () => {
  let db: Db;
  let driver: string;
  let account: string;
  let seq = 0;
  const q = async (sql: string, p: unknown[] = []) =>
    (await db.$client.query(sql, p)).rows as Record<string, unknown>[];
  const one = async (sql: string, p: unknown[] = []) => String((await q(sql, p))[0]!['id']);
  const reject = (p: Promise<unknown>) =>
    p.then(
      () => {
        throw new Error('phải bị từ chối');
      },
      (e: { code?: string; constraint?: string; message: string }) => e,
    );
  const plan = (o: Record<string, unknown> = {}) => {
    const v = { code: `GOI-${++seq}`, no: 1, period: 'monthly', price: 99000, ...o };
    return one(
      `INSERT INTO subscription_plans(plan_code,version_no,name,billing_period,price_vnd)
       VALUES($1,$2,'Gói',$3,$4) RETURNING id`,
      [v.code, v.no, v.period, v.price],
    );
  };
  const publish = (id: string) =>
    q(
      `UPDATE subscription_plans SET status='published',published_at=now(),updated_at=now() WHERE id=$1`,
      [id],
    );
  const sub = (planId: string, extra = '', values = '') =>
    one(
      `INSERT INTO driver_subscriptions(driver_id,plan_id,origin,started_at,anchor_at,
         current_period_start,current_period_end,next_attempt_at,idempotency_key,created_at${extra})
       VALUES($1,$2,'purchase','2026-03-01Z','2026-03-01Z','2026-03-01Z','2026-04-01Z','2026-04-01Z',
         $3,'2026-03-01Z'${values}) RETURNING id`,
      [driver, planId, `key-0063-${++seq}`],
    );

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    driver = await one(
      `INSERT INTO users(email,full_name,role) VALUES('d@m63.test','D','driver') RETURNING id`,
    );
    await q(`INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())`, [
      driver,
    ]);
    account = await one('INSERT INTO credit_accounts(driver_id) VALUES($1) RETURNING id', [driver]);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('schema TS khớp DB: cột, CHECK, unique, index; không seed gói nào', async () => {
    for (const table of TABLES) {
      const t = getTableConfig(table);
      const cols = await q(
        `SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name=$1`,
        [t.name],
      );
      expect(cols.map((c) => `${c['column_name']}:${c['is_nullable']}`).sort()).toEqual(
        t.columns.map((c) => `${c.name}:${c.notNull ? 'NO' : 'YES'}`).sort(),
      );
      const cons = await q(
        `SELECT conname, contype FROM pg_constraint WHERE conrelid=$1::regclass AND contype IN ('c','u')`,
        [t.name],
      );
      expect(cons.map((c) => c['conname']).sort()).toEqual(
        [...t.checks.map((c) => c.name), ...t.uniqueConstraints.map((u) => u.name)].sort(),
      );
      const idx = await q(
        `SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
         WHERE i.indrelid=$1::regclass
           AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid=i.indexrelid)`,
        [t.name],
      );
      expect(idx.map((c) => c['relname']).sort()).toEqual(
        t.indexes.map((i) => i.config.name).sort(),
      );
      expect(await q(`SELECT 1 FROM ${t.name}`)).toEqual([]);
    }
    expect(getTableConfig(creditTransactions).checks.map((c) => c.name)).toContain(
      'credit_transactions_subscription_fee_check',
    );
  });

  it('subscription_fee: phải âm và không kèm tham chiếu', async () => {
    const session = await one(
      `WITH o AS (INSERT INTO operators(tax_code,legal_name) VALUES('0400006301','M63') RETURNING id),
        s AS (INSERT INTO sites(site_code,operator_id,site_name) SELECT 'M63-Q1',id,'T' FROM o RETURNING id),
        c AS (INSERT INTO charge_points(serial_number,site_id) SELECT 'M63-CP',id FROM s RETURNING id)
       INSERT INTO connectors(charge_point_id,connector_no) SELECT id,1 FROM c RETURNING id`,
    ).then((conn) =>
      one(
        `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,driver_id,origin,
           payment_mode,status,cp_started_at,received_started_at,meter_start_wh)
         SELECT id,charge_point_id,1,'M63',$2,'rfid','csms_billed','active',now(),now(),0
         FROM connectors WHERE id=$1 RETURNING id`,
        [conn, driver],
      ),
    );
    const ins = (amount: number, sid: string | null) =>
      one(
        `INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,
           balance_after_vnd,session_id) VALUES($1,$2,'subscription_fee',$3,0,$4) RETURNING id`,
        [account, ++seq, amount, sid],
      );
    for (const bad of [ins(1000, null), ins(-1000, session)])
      expect((await reject(bad)).constraint).toBe('credit_transactions_subscription_fee_check');
    await ins(-1000, null);
  });

  it('gói: khoảng giá trị, một nháp và một bản đang bán mỗi mã', async () => {
    expect((await reject(plan({ code: 'abc' }))).constraint).toBe('subscription_plans_code_check');
    for (const price of [999, 5_000_001])
      expect((await reject(plan({ price }))).constraint).toBe('subscription_plans_price_check');
    expect((await reject(plan({ period: 'weekly' }))).constraint).toBe(
      'subscription_plans_period_check',
    );
    const v1 = await plan({ code: 'MOT' });
    expect((await reject(plan({ code: 'MOT', no: 2 }))).constraint).toBe(
      'subscription_plans_one_draft',
    );
    await publish(v1);
    const v2 = await plan({ code: 'MOT', no: 2 });
    expect((await reject(publish(v2))).constraint).toBe('subscription_plans_one_published');
    expect(
      (
        await reject(
          q(`UPDATE subscription_plans SET status='published',updated_at=now() WHERE id=$1`, [v2]),
        )
      ).constraint,
    ).toBe('subscription_plans_status_check');
  });

  it('quyền lợi: band theo loại, khoảng giá trị, không trùng', async () => {
    const id = await plan();
    const add = (kind: string, band: string | null, value: number) =>
      q('INSERT INTO plan_benefits(plan_id,kind,band,value) VALUES($1,$2,$3,$4)', [
        id,
        kind,
        band,
        value,
      ]);
    for (const bad of [
      add('energy_discount_pct', null, 10),
      add('energy_discount_pct', 'peak', 0),
      add('energy_discount_pct', 'peak', 51),
      add('extra_grace_min', 'peak', 10),
      add('extra_grace_min', null, 121),
      add('free_kwh', null, 10),
    ])
      expect((await reject(bad)).constraint).toBe('plan_benefits_value_check');
    await add('extra_grace_min', null, 10);
    expect((await reject(add('extra_grace_min', null, 20))).constraint).toBe(
      'plan_benefits_plan_kind_band_key',
    );
  });

  it('trigger: gói đã mở bán không sửa, không xoá, không về nháp; quyền lợi cũng vậy', async () => {
    const id = await plan();
    const other = await plan();
    await q(`INSERT INTO plan_benefits(plan_id,kind,value) VALUES($1,'extra_grace_min',10)`, [id]);
    await q(`INSERT INTO plan_benefits(plan_id,kind,value) VALUES($1,'extra_grace_min',5)`, [
      other,
    ]);
    await publish(id);
    for (const bad of [
      q('UPDATE subscription_plans SET price_vnd=1000,updated_at=now() WHERE id=$1', [id]),
      q(
        `UPDATE subscription_plans SET status='draft',published_at=NULL,updated_at=now() WHERE id=$1`,
        [id],
      ),
      q('DELETE FROM subscription_plans WHERE id=$1', [id]),
      q('UPDATE plan_benefits SET value=20 WHERE plan_id=$1', [id]),
      q('UPDATE plan_benefits SET plan_id=$1 WHERE plan_id=$2', [id, other]),
      q('UPDATE plan_benefits SET plan_id=$2 WHERE plan_id=$1', [id, other]),
      q('DELETE FROM plan_benefits WHERE plan_id=$1', [id]),
      q(
        `INSERT INTO plan_benefits(plan_id,kind,band,value) VALUES($1,'energy_discount_pct','peak',5)`,
        [id],
      ),
    ]) {
      const e = await reject(bad);
      expect(e.code).toBe('23514');
      expect(e.message).toMatch(/^subscription_plan_immutable/);
    }
    await q(
      `UPDATE subscription_plans SET status='retired',retired_at=now(),updated_at=now() WHERE id=$1`,
      [id],
    );
  });

  it('gói của tài xế: một gói mở, expired đi cùng ended_at / end_reason / next_attempt_at', async () => {
    const id = await plan();
    const s = await sub(id);
    expect((await reject(sub(id))).constraint).toBe('driver_subscriptions_one_open');
    const set = (sql: string) =>
      q(`UPDATE driver_subscriptions SET ${sql},updated_at=now() WHERE id=$1`, [s]);
    for (const bad of [
      "status='expired'",
      "status='expired',ended_at=now(),end_reason='cancelled'",
      'next_attempt_at=NULL',
      "end_reason='cancelled'",
    ])
      expect((await reject(set(bad))).constraint).toBe('driver_subscriptions_expired_check');
    expect((await reject(set("status='cancel_scheduled'"))).constraint).toBe(
      'driver_subscriptions_status_check',
    );
    await set("status='expired',ended_at=now(),end_reason='cancelled',next_attempt_at=NULL");
    await sub(id);
  });

  it('kỳ: renewal ⇔ kỳ > 1, một dòng sổ cái chỉ gắn một kỳ', async () => {
    const s = (await q(`SELECT id::text FROM driver_subscriptions WHERE status<>'expired'`))[0]![
      'id'
    ];
    const debit = await one(
      `SELECT id FROM credit_transactions WHERE transaction_type='subscription_fee'`,
    );
    const add = (no: number, kind: string) =>
      q(
        `INSERT INTO subscription_periods(subscription_id,period_no,kind,period_start,period_end,
           amount_vnd,credit_transaction_id,created_at)
         VALUES($1,$2,$3,'2026-03-01Z','2026-04-01Z',1000,$4,'2026-03-01Z')`,
        [s, no, kind, debit],
      );
    expect((await reject(add(1, 'renewal'))).constraint).toBe('subscription_periods_kind_check');
    await add(1, 'purchase');
    expect((await reject(add(2, 'renewal'))).constraint).toBe(
      'subscription_periods_credit_transaction_id_key',
    );
  });
});
