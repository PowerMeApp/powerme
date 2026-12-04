/**
 * Test tích hợp migration 0051 (T236): bảng `pii_access_log` (nhật ký Admin xem đầy đủ PII tài xế).
 * Nâng cấp từ DB có mọi migration trước 0051: bảng mới rỗng; kiểm từng CHECK, FK và index của FK
 * (A5). Luồng route ở `t236-pii-masking.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, Db } from '../src/db/db.module.js';
import { piiAccessLog } from '../src/db/schema/users.js';
import { listMigrations, migrate, MIGRATIONS_DIR } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0051 = '0051_pii-access-log';
const BEFORE = listMigrations().filter((n) => n < M0051);

describe('migration 0051 — tĩnh', () => {
  it('chỉ một file mang số 0051, đứng sau 0050 của T233', () => {
    expect(listMigrations().filter((n) => n.startsWith('0051'))).toEqual([M0051]);
    expect(BEFORE.at(-1)).toBe('0050_credit-adjustments-payment-events');
  });

  it('schema TS khai khớp: cột NOT NULL, CHECK, index', () => {
    const t = getTableConfig(piiAccessLog);
    expect(t.columns.filter((c) => c.notNull).map((c) => c.name)).toEqual([
      'id',
      'admin_user_id',
      'driver_user_id',
      'fields',
      'reason',
      'created_at',
    ]);
    expect(t.checks.map((c) => c.name).sort()).toEqual([
      'pii_access_log_fields_check',
      'pii_access_log_reason_check',
    ]);
    expect(t.indexes.map((i) => i.config.name).sort()).toEqual([
      'pii_access_log_admin_user_id_idx',
      'pii_access_log_driver_created_idx',
    ]);
  });
});

describeDb('migration 0051 — DB thật', () => {
  let db: Db;
  let driver = '';
  let admin = '';
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const fail = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { constraint?: string; code?: string }) => e.constraint ?? e.code,
    );
  const ins = (fields: string[], reason: string, adminId = admin, driverId = driver) =>
    fail(
      q(
        `INSERT INTO pii_access_log (admin_user_id, driver_user_id, fields, reason)
         VALUES ($1, $2, $3::text[], $4)`,
        [adminId, driverId, fields, reason],
      ),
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
    driver = (
      await q(
        `INSERT INTO users(email,full_name,role) VALUES('d@m51.test','D','driver') RETURNING id::text AS id`,
      )
    )[0].id;
    admin = (
      await q(
        `INSERT INTO users(email,full_name,role) VALUES('a@m51.test','A','admin') RETURNING id::text AS id`,
      )
    )[0].id;
    expect((await migrate(db.$client))[0]).toBe(M0051);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('không backfill: bảng rỗng', async () => {
    expect(await q('SELECT count(*)::int AS n FROM pii_access_log')).toEqual([{ n: 0 }]);
  });

  it('CHECK fields: khác rỗng, chỉ trong 5 trường', async () => {
    expect(await ins([], 'Lý do đủ dài để xem')).toBe('pii_access_log_fields_check');
    expect(await ins(['email', 'address'], 'Lý do đủ dài để xem')).toBe(
      'pii_access_log_fields_check',
    );
    expect(
      await ins(
        ['full_name', 'email', 'phone_number', 'plate_numbers', 'rfid_uids'],
        'Lý do đủ dài để xem',
      ),
    ).toBe('ok');
  });

  it('CHECK reason: 10–500 ký tự sau khi bỏ khoảng trắng hai đầu', async () => {
    expect(await ins(['email'], '   ngắn    ')).toBe('pii_access_log_reason_check');
    expect(await ins(['email'], 'x'.repeat(501))).toBe('pii_access_log_reason_check');
    expect(await ins(['email'], 'Đối soát KN')).toBe('ok');
    expect(await ins(['email'], 'x'.repeat(500))).toBe('ok');
  });

  it('FK tới users; mọi FK có index (A5), NO ACTION (C3)', async () => {
    expect(await ins(['email'], 'Lý do đủ dài để xem', '999999')).toBe(
      'pii_access_log_admin_user_id_fkey',
    );
    expect(await ins(['email'], 'Lý do đủ dài để xem', admin, '999999')).toBe(
      'pii_access_log_driver_user_id_fkey',
    );
    const rows = await q(
      `SELECT c.conname, c.confdeltype::text AS del,
         EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid
                   AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey) AS indexed
       FROM pg_constraint c
       WHERE c.contype = 'f' AND c.conrelid = 'pii_access_log'::regclass ORDER BY c.conname`,
    );
    expect(rows.map((r) => r.conname)).toEqual([
      'pii_access_log_admin_user_id_fkey',
      'pii_access_log_driver_user_id_fkey',
    ]);
    expect(rows.filter((r) => !r.indexed || r.del !== 'a')).toEqual([]);
  });
});
