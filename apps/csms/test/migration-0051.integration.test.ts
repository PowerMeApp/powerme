/**
 * Test tích hợp migration 0051 (T210c): bảng `tariff_plans`, `tariff_periods.plan_id`, backfill mỗi
 * lịch có sẵn thành một biểu giá có tên, và `promotions.created_by / updated_by / ended_by`.
 * Nâng cấp từ DB có mọi migration trước 0051, một biểu giá chung hai lần đổi giá và một giá riêng
 * của trạm: mỗi nhóm (operator, trạm, effective_from) thành một biểu giá, dòng cũ trỏ về nó, giá
 * không đổi. Luồng nghiệp vụ ở `t210c-tariff-plans.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, type Db } from '../src/db/db.module.js';
import { promotions, tariffPeriods, tariffPlans } from '../src/db/schema/tariffs.js';
import { listMigrations, migrate, MIGRATIONS_DIR } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0051 = '0051_tariff-plans';
const BEFORE = listMigrations().filter((n) => n < M0051);

describe('migration 0051 — tĩnh', () => {
  it('chỉ một file mang số 0051', () => {
    expect(listMigrations().filter((n) => n.startsWith('0051'))).toEqual([M0051]);
  });

  it('schema TS khai khớp: cột NOT NULL, CHECK, index', () => {
    const plans = getTableConfig(tariffPlans);
    expect(plans.columns.filter((c) => c.notNull).map((c) => c.name)).toEqual([
      'id',
      'operator_id',
      'name',
      'periods',
      'created_at',
      'updated_at',
    ]);
    expect(plans.checks.map((c) => c.name).sort()).toEqual([
      'tariff_plans_name_check',
      'tariff_plans_periods_check',
    ]);
    expect(plans.indexes.map((i) => i.config.name).sort()).toEqual([
      'tariff_plans_created_by_idx',
      'tariff_plans_name_key',
      'tariff_plans_site_id_idx',
      'tariff_plans_updated_by_idx',
    ]);
    expect(getTableConfig(tariffPeriods).indexes.map((i) => i.config.name)).toContain(
      'tariff_periods_plan_id_idx',
    );
    expect(getTableConfig(promotions).indexes.map((i) => i.config.name)).toEqual(
      expect.arrayContaining([
        'promotions_created_by_idx',
        'promotions_updated_by_idx',
        'promotions_ended_by_idx',
      ]),
    );
  });
});

describeDb('migration 0051 — nâng cấp DB có dữ liệu', () => {
  let db: Db;
  let op = '';
  let site = '';
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { constraint?: string; code?: string }) => e.constraint ?? e.code,
    );
  const band = (from: string, siteId: string | null, price: number, to: string | null = null) =>
    q(
      `INSERT INTO tariff_periods(operator_id,site_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,effective_to)
       VALUES($1,$2,'off_peak','00:00','06:00',$3,$4::date,$5::date),
             ($1,$2,'normal','06:00','24:00',$3+1000,$4::date,$5::date)`,
      [op, siteId, price, from, to],
    );

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await db.$client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const name of BEFORE)
      await db.$client.query(readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8'));
    await db.$client.query(
      `CREATE TABLE _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
       INSERT INTO _migrations (name) VALUES ${BEFORE.map((n) => `('${n}')`).join(', ')};`,
    );
    op = (
      await q(
        "INSERT INTO operators(tax_code,legal_name) VALUES('0400000510','M51') RETURNING id::text AS id",
      )
    )[0].id;
    site = (
      await q(
        `INSERT INTO sites(site_code,operator_id,site_name) VALUES('Q1',$1,'Trạm Q1') RETURNING id::text AS id`,
        [op],
      )
    )[0].id;
    await band('2026-01-01', null, 2000, '2026-05-31');
    await band('2026-06-01', null, 2500);
    await band('2026-07-01', site, 3000);
    await q(
      `INSERT INTO promotions(promotion_code,operator_id,discount_type,discount_value,valid_from,valid_to)
       VALUES('OLD51',$1,'percent',10,now(),now()+interval '1 day')`,
      [op],
    );
    expect(await migrate(db.$client)).toEqual([M0051]);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('mỗi lịch có sẵn thành một biểu giá có tên, khung giờ như cũ', async () => {
    const plans = await q(
      `SELECT name, site_id::text AS site_id, periods FROM tariff_plans WHERE operator_id=$1 ORDER BY id`,
      [op],
    );
    expect(plans).toEqual([
      {
        name: 'Biểu giá chung từ 01/01/2026',
        site_id: null,
        periods: [
          { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 2000 },
          { band: 'normal', time_start: '06:00', time_end: '24:00', price_per_kwh_vnd: 3000 },
        ],
      },
      expect.objectContaining({ name: 'Biểu giá chung từ 01/06/2026', site_id: null }),
      expect.objectContaining({ name: 'Biểu giá Q1 từ 01/07/2026', site_id: site }),
    ]);
  });

  it('mọi dòng giá trỏ về biểu giá của nhóm mình; giá và ngày không đổi', async () => {
    expect(await q('SELECT count(*)::int AS n FROM tariff_periods WHERE plan_id IS NULL')).toEqual([
      { n: 0 },
    ]);
    const rows = await q(
      `SELECT p.name, to_char(t.effective_from,'YYYY-MM-DD') AS f, to_char(t.effective_to,'YYYY-MM-DD') AS t,
         t.price_per_kwh_vnd::int AS price
       FROM tariff_periods t JOIN tariff_plans p ON p.id=t.plan_id
       WHERE t.band='off_peak' ORDER BY t.effective_from`,
    );
    expect(rows).toEqual([
      { name: 'Biểu giá chung từ 01/01/2026', f: '2026-01-01', t: '2026-05-31', price: 2000 },
      { name: 'Biểu giá chung từ 01/06/2026', f: '2026-06-01', t: null, price: 2500 },
      { name: 'Biểu giá Q1 từ 01/07/2026', f: '2026-07-01', t: null, price: 3000 },
    ]);
  });

  it('khuyến mãi cũ: người tạo / kết thúc để trống (không rõ)', async () => {
    expect(
      await q('SELECT created_by, updated_by, ended_by FROM promotions WHERE promotion_code=$1', [
        'OLD51',
      ]),
    ).toEqual([{ created_by: null, updated_by: null, ended_by: null }]);
  });

  it('tên không trùng trong một phạm vi (không phân biệt hoa thường); trạm khác thì được', async () => {
    const add = (name: string, siteId: string | null) =>
      code(
        q(
          `INSERT INTO tariff_plans(operator_id,site_id,name,periods) VALUES($1,$2,$3,'[{"band":"normal"}]'::jsonb)`,
          [op, siteId, name],
        ),
      );
    expect(await add('biểu giá chung từ 01/01/2026', null)).toBe('tariff_plans_name_key');
    expect(await add('Biểu giá chung từ 01/01/2026', site)).toBe('ok');
    expect(await add(' có khoảng trắng', null)).toBe('tariff_plans_name_check');
    expect(await add('', null)).toBe('tariff_plans_name_check');
    expect(
      await code(
        q(`INSERT INTO tariff_plans(operator_id,name,periods) VALUES($1,'Rỗng','[]'::jsonb)`, [op]),
      ),
    ).toBe('tariff_plans_periods_check');
  });
});
