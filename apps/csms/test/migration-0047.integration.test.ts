/**
 * Test tích hợp migration 0047 (T224): bảng `site_status_events` (lịch sử Hoạt động / Tạm ngừng).
 * Cột `sites.status` (text, CHECK active | suspended) có từ 0042 của T220; 0047 chỉ thêm bảng, cùng tập
 * giá trị. Đường nâng cấp: DB có mọi migration trước 0047, có trạm sẵn (đang tạm ngừng) → giữ nguyên dữ liệu.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, Db } from '../src/db/db.module.js';
import { sites, siteStatusEvents } from '../src/db/schema/index.js';
import { listMigrations, migrate, MIGRATIONS_DIR } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0047 = '0047_site-status-events';
const BEFORE = listMigrations().filter((n) => n < M0047);

describe('migration 0047 — tĩnh', () => {
  it('chỉ một file mang số 0047, đứng sau T227 (0045)', () => {
    expect(listMigrations().filter((n) => n.startsWith('0047'))).toEqual([M0047]);
    expect(BEFORE).toContain('0045_connector_admin_events');
  });

  it('schema TS khai khớp: sites.status NOT NULL mặc định active, bảng sự kiện có bốn CHECK', () => {
    const status = getTableConfig(sites).columns.find((c) => c.name === 'status');
    expect([status?.notNull, status?.default]).toEqual([true, 'active']);
    const cfg = getTableConfig(siteStatusEvents);
    expect(cfg.columns.map((c) => c.name)).toEqual([
      'id',
      'site_id',
      'from_status',
      'to_status',
      'actor_user_id',
      'reason',
      'at',
    ]);
    expect(cfg.checks.map((c) => c.name).sort()).toEqual([
      'site_status_events_change_check',
      'site_status_events_from_status_check',
      'site_status_events_reason_check',
      'site_status_events_to_status_check',
    ]);
  });
});

describeDb('migration 0047 — DB thật', () => {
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
      await q("INSERT INTO operators(tax_code,legal_name) VALUES('0400004701','Op') RETURNING id")
    )[0].id;
    await q(
      `INSERT INTO sites(site_code,operator_id,site_name,status) VALUES('M47-A',$1,'A','suspended')`,
      [op],
    );
    expect(await migrate(db.$client)).toEqual(listMigrations().slice(BEFORE.length));
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('giữ trạng thái trạm có sẵn; CHECK chặn lý do rỗng, from = to và trạng thái lạ', async () => {
    const [site] = await q("SELECT id,status FROM sites WHERE site_code='M47-A'");
    expect(site.status).toBe('suspended');
    const admin = (
      await q(
        "INSERT INTO users(email,full_name,role) VALUES('a@m47.test','A','admin') RETURNING id",
      )
    )[0].id;
    const insert = (from: string, to: string, reason: string) =>
      q(
        `INSERT INTO site_status_events(site_id,from_status,to_status,actor_user_id,reason)
         VALUES($1,$2,$3,$4,$5)`,
        [site.id, from, to, admin, reason],
      );
    await insert('suspended', 'active', 'Bảo trì xong');
    await expect(insert('active', 'active', 'x')).rejects.toMatchObject({ code: '23514' });
    await expect(insert('active', 'suspended', '   ')).rejects.toMatchObject({ code: '23514' });
    await expect(insert('active', 'closed', 'x')).rejects.toMatchObject({ code: '23514' });
    expect(await q('SELECT count(*)::int AS n FROM site_status_events')).toEqual([{ n: 1 }]);
  });
});
