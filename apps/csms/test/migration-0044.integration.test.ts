/**
 * Test tích hợp migration 0044 (T228): enum `user_status_event`, bảng `user_status_events` (lịch sử
 * trạng thái tài khoản) và `account_closure_reviews` (việc CSKH khi Admin đóng tài khoản còn số dư).
 * Nâng cấp từ DB có 0000…0043 và tài khoản sẵn: không backfill, hai bảng rỗng.
 * Ràng buộc nghiệp vụ của review (resolved_*, số dư ≠ 0, UNIQUE) kiểm thêm ở
 * `t228-account-state.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, Db } from '../src/db/db.module.js';
import { accountClosureReviews } from '../src/db/schema/billing.js';
import { userStatusEvents } from '../src/db/schema/users.js';
import { listMigrations, migrate, MIGRATIONS_DIR } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0044 = '0044_user-status-events';
const BEFORE = listMigrations().filter((n) => n < M0044);

describe('migration 0044 — tĩnh', () => {
  it('chỉ một file mang số 0044, đứng sau 0043', () => {
    expect(listMigrations().filter((n) => n.startsWith('0044'))).toEqual([M0044]);
    expect(BEFORE[BEFORE.length - 1]).toBe('0043_charge_point_lifecycle_events');
  });

  it('schema TS khai khớp: cột NOT NULL, CHECK, UNIQUE, index', () => {
    const ev = getTableConfig(userStatusEvents);
    expect(ev.columns.filter((c) => c.notNull).map((c) => c.name)).toEqual([
      'id',
      'user_id',
      'from_status',
      'to_status',
      'event',
      'actor_user_id',
      'reason',
      'created_at',
    ]);
    expect(ev.checks.map((c) => c.name).sort()).toEqual([
      'user_status_events_change_check',
      'user_status_events_reason_check',
    ]);
    const rv = getTableConfig(accountClosureReviews);
    expect(rv.uniqueConstraints.map((u) => u.name)).toEqual([
      'account_closure_reviews_user_id_key',
    ]);
    expect(rv.checks.map((c) => c.name).sort()).toEqual([
      'account_closure_reviews_balance_check',
      'account_closure_reviews_resolved_check',
    ]);
    expect(rv.indexes.map((i) => i.config.name).sort()).toEqual([
      'account_closure_reviews_created_by_idx',
      'account_closure_reviews_credit_account_idx',
      'account_closure_reviews_open_idx',
      'account_closure_reviews_resolved_by_idx',
    ]);
  });
});

describeDb('migration 0044 — DB thật', () => {
  let db: Db;
  let driver = '';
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
    driver = (
      await q(
        `INSERT INTO users(email,full_name,role,account_status) VALUES('d@m42.test','D','driver','suspended')
         RETURNING id::text AS id`,
      )
    )[0].id;
    expect((await migrate(db.$client))[0]).toBe(M0044);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('không backfill: hai bảng rỗng, tài khoản cũ giữ nguyên trạng thái', async () => {
    expect(await q('SELECT count(*)::int AS n FROM user_status_events')).toEqual([{ n: 0 }]);
    expect(await q('SELECT count(*)::int AS n FROM account_closure_reviews')).toEqual([{ n: 0 }]);
    expect(await q('SELECT account_status::text AS s FROM users WHERE id=$1', [driver])).toEqual([
      { s: 'suspended' },
    ]);
  });

  it('enum user_status_event đủ bốn giá trị theo thứ tự', async () => {
    expect(
      (await q('SELECT unnest(enum_range(NULL::user_status_event))::text AS v')).map((r) => r.v),
    ).toEqual(['lock', 'unlock', 'self_close', 'admin_close']);
  });

  it('user_status_events: reason rỗng, from = to, user lạ bị chặn', async () => {
    const ins = (from: string, to: string, reason: string, user = driver) =>
      q(
        `INSERT INTO user_status_events(user_id,from_status,to_status,event,actor_user_id,reason)
         VALUES($1,$2,$3,'lock',$1,$4)`,
        [user, from, to, reason],
      ).catch((e: { constraint?: string }) => e.constraint);
    expect(await ins('active', 'suspended', '  ')).toBe('user_status_events_reason_check');
    expect(await ins('active', 'active', 'x')).toBe('user_status_events_change_check');
    expect(await ins('active', 'suspended', 'x', '999999')).toBe('user_status_events_user_id_fkey');
    expect(await ins('active', 'suspended', 'Khoá thử')).toEqual([]);
  });
});
