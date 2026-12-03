/**
 * Test tích hợp migration 0041 (T209, BR-P58): `operator_staff.site_id` (FK sites, NULL được) và
 * UNIQUE (site_id) — một trạm tối đa một tài khoản Operator, nhiều tài khoản chưa giao trạm vẫn được.
 * Nâng cấp từ DB có 0000…0040 và tài khoản staff sẵn: không tự giao trạm (site_id NULL).
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, Db } from '../src/db/db.module.js';
import { operatorStaff } from '../src/db/schema/users.js';
import { listMigrations, migrate, MIGRATIONS_DIR } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0041 = '0041_operator-staff-site';
const BEFORE = listMigrations().filter((n) => n < M0041);

describe('migration 0041 — tĩnh', () => {
  it('chỉ một file mang số 0041, đứng sau 0040', () => {
    expect(listMigrations().filter((n) => n.startsWith('0041'))).toEqual([M0041]);
    expect(BEFORE[BEFORE.length - 1]).toBe('0040_site_tariffs');
  });

  it('schema TS khai khớp: site_id nullable, UNIQUE operator_staff_site_id_key', () => {
    const cfg = getTableConfig(operatorStaff);
    expect(cfg.columns.find((c) => c.name === 'site_id')?.notNull).toBe(false);
    expect(cfg.uniqueConstraints.map((u) => u.name)).toContain('operator_staff_site_id_key');
    expect(cfg.foreignKeys.map((f) => f.reference().foreignTable)).toHaveLength(3);
  });
});

describeDb('migration 0041 — DB thật', () => {
  let db: Db;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await db.$client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const name of BEFORE)
      await db.$client.query(readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8'));
    await db.$client.query(
      `CREATE TABLE _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
       INSERT INTO _migrations (name) VALUES ${BEFORE.map((n) => `('${n}')`).join(', ')};`,
    );
    const op = (
      await q("INSERT INTO operators(tax_code,legal_name) VALUES('0400004001','Op') RETURNING id")
    )[0].id;
    await q(
      `INSERT INTO sites(site_code,operator_id,site_name) VALUES('M40-A',$1,'A'),('M40-B',$1,'B')`,
      [op],
    );
    for (const email of ['a@m40.test', 'b@m40.test', 'c@m40.test']) {
      const id = (
        await q(
          "INSERT INTO users(email,full_name,role) VALUES($1,$2,'operator_staff') RETURNING id",
          [email, email],
        )
      )[0].id;
      await q(
        "INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'manager')",
        [id, op],
      );
    }
    // T228: các migration sau 0041 cũng được áp; 0041 phải là cái đầu tiên (như 0017 / 0018).
    expect((await migrate(db.$client))[0]).toBe(M0041);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('không tự giao trạm: tài khoản cũ có site_id NULL (nhiều NULL không đụng UNIQUE)', async () => {
    expect(await q('SELECT count(*)::int AS n FROM operator_staff WHERE site_id IS NULL')).toEqual([
      { n: 3 },
    ]);
  });

  it('một trạm một tài khoản; site lạ bị FK chặn', async () => {
    const [a] = await q("SELECT id FROM sites WHERE site_code='M40-A'");
    const staff = await q('SELECT user_id FROM operator_staff ORDER BY user_id');
    await q('UPDATE operator_staff SET site_id=$2 WHERE user_id=$1', [staff[0].user_id, a.id]);
    await expect(
      q('UPDATE operator_staff SET site_id=$2 WHERE user_id=$1', [staff[1].user_id, a.id]),
    ).rejects.toMatchObject({ code: '23505', constraint: 'operator_staff_site_id_key' });
    await expect(
      q('UPDATE operator_staff SET site_id=999999 WHERE user_id=$1', [staff[2].user_id]),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
