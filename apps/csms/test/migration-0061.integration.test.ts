/**
 * Test tích hợp migration 0061 (T253 phần C): enum `idle_fee`, ràng buộc một dòng phí chiếm chỗ mỗi
 * phiên, cột kết quả trên `session_tariff_snapshots`, và backfill `before_rollout` cho phiên đã dừng
 * trước khi triển khai (không thu ngược). Luồng nghiệp vụ ở `t253c-idle-fee.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, type Db } from '../src/db/db.module.js';
import { creditTransactions } from '../src/db/schema/billing.js';
import { sessionTariffSnapshots } from '../src/db/schema/tariffs.js';
import {
  listMigrations,
  migrate,
  MIGRATIONS_DIR,
  resetAndMigrate,
} from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0061 = '0061_idle-fee';
const BEFORE = listMigrations().filter((n) => n < M0061);
const AFTER = listMigrations().filter((n) => n > M0061);

describe('migration 0061 — tĩnh', () => {
  it('chỉ một file mang số 0061', () => {
    expect(listMigrations().filter((n) => n.startsWith('0061'))).toEqual([M0061]);
  });

  it('schema TS khai khớp: CHECK, index, unique', () => {
    const tx = getTableConfig(creditTransactions);
    expect(tx.checks.map((c) => c.name)).toEqual(
      expect.arrayContaining(['credit_transactions_idle_fee_check']),
    );
    expect(tx.indexes.map((i) => i.config.name)).toEqual(
      expect.arrayContaining(['credit_transactions_one_idle_fee_per_session']),
    );
    const n = getTableConfig(sessionTariffSnapshots);
    expect(n.columns.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        'delivery_ended_at',
        'idle_ended_at',
        'idle_end_reason',
        'idle_debit_id',
      ]),
    );
    expect(n.checks.map((c) => c.name).sort()).toEqual([
      'session_tariff_snapshots_idle_check',
      'session_tariff_snapshots_idle_debit_check',
      'session_tariff_snapshots_idle_reason_check',
      'session_tariff_snapshots_idle_result_check',
    ]);
    expect(n.indexes.map((i) => i.config.name).sort()).toEqual([
      'session_tariff_snapshots_idle_pending_idx',
      'session_tariff_snapshots_tariff_version_id_idx',
    ]);
    expect(n.uniqueConstraints.map((u) => u.name)).toEqual([
      'session_tariff_snapshots_idle_debit_id_key',
    ]);
  });
});

describeDb('migration 0061 — nâng cấp từ 0056', () => {
  let db: Db;
  const ids: Record<string, string> = {};
  const q = (sql: string, p: unknown[] = []) => db.$client.query(sql, p);
  const one = async (sql: string, p: unknown[] = []) => String((await q(sql, p)).rows[0]!.id);
  const reject = (p: Promise<unknown>) =>
    p.then(
      () => {
        throw new Error('phải bị từ chối');
      },
      (e: { code?: string; constraint?: string }) => e,
    );

  async function session(tag: string, stoppedAt: string | null): Promise<string> {
    const sid = await one(
      `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,driver_id,origin,
         payment_mode,status,cp_started_at,received_started_at,cp_stopped_at,received_stopped_at,
         meter_start_wh,meter_stop_wh,energy_wh)
       VALUES($1,$2,1,$3,$4,'rfid','csms_billed',$5,'2026-03-10T09:00:00+07:00',
         '2026-03-10T09:00:00+07:00',$6,$6,0,$7,$7) RETURNING id`,
      [
        ids['conn'],
        ids['cp'],
        tag,
        ids['driver'],
        stoppedAt ? 'closed' : 'active',
        stoppedAt,
        stoppedAt ? 1000 : null,
      ],
    );
    await q('INSERT INTO session_tariff_snapshots(session_id,tariff_version_id) VALUES($1,$2)', [
      sid,
      ids['version'],
    ]);
    return sid;
  }

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await q('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const name of BEFORE)
      await q(readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8'));
    await q(
      `CREATE TABLE _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
       INSERT INTO _migrations (name) VALUES ${BEFORE.map((n) => `('${n}')`).join(', ')};`,
    );
    ids['op'] = await one(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400006101','M61') RETURNING id",
    );
    ids['site'] = await one(
      `INSERT INTO sites(site_code,operator_id,site_name) VALUES('M57-Q1',$1,'Trạm') RETURNING id`,
      [ids['op']],
    );
    ids['version'] = await one(
      `INSERT INTO tariff_versions(operator_id,periods,effective_from,version_no)
       VALUES($1,'[{"band":"normal"}]','2026-01-01',1) RETURNING id`,
      [ids['op']],
    );
    ids['cp'] = await one(
      `INSERT INTO charge_points(serial_number,site_id) VALUES('M57-CP',$1) RETURNING id`,
      [ids['site']],
    );
    ids['conn'] = await one(
      'INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id',
      [ids['cp']],
    );
    ids['driver'] = await one(
      `INSERT INTO users(email,full_name,role) VALUES('d@m57.test','D','driver') RETURNING id`,
    );
    await q(`INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())`, [
      ids['driver'],
    ]);
    ids['account'] = await one('INSERT INTO credit_accounts(driver_id) VALUES($1) RETURNING id', [
      ids['driver'],
    ]);
    ids['stopped'] = await session('M57STOP', '2026-03-10T10:00:00+07:00');
    ids['running'] = await session('M57RUN', null);
    expect(await migrate(db.$client)).toEqual([M0061, ...AFTER]);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('phiên đã dừng trước 0061 → before_rollout 0 đồng; phiên đang chạy còn NULL', async () => {
    const { rows } = await q(
      `SELECT session_id::text AS sid, idle_minutes, idle_fee_vnd::int AS fee, idle_end_reason,
         delivery_ended_at, idle_ended_at, idle_debit_id
       FROM session_tariff_snapshots ORDER BY session_id`,
    );
    const at = new Date('2026-03-10T10:00:00+07:00');
    expect(rows).toEqual([
      {
        sid: ids['stopped'],
        idle_minutes: 0,
        fee: 0,
        idle_end_reason: 'before_rollout',
        delivery_ended_at: at,
        idle_ended_at: at,
        idle_debit_id: null,
      },
      {
        sid: ids['running'],
        idle_minutes: null,
        fee: null,
        idle_end_reason: null,
        delivery_ended_at: null,
        idle_ended_at: null,
        idle_debit_id: null,
      },
    ]);
  });

  it('enum có idle_fee; idle_fee thiếu session_id bị CHECK chặn; hai dòng một phiên bị unique chặn', async () => {
    const ins = (no: number, sid: string | null) =>
      q(
        `INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,
           balance_after_vnd,session_id) VALUES($1,$2,'idle_fee',-1000,-1000,$3) RETURNING id`,
        [ids['account'], no, sid],
      );
    const noSession = await reject(ins(1, null));
    expect(noSession.constraint).toBe('credit_transactions_idle_fee_check');
    ids['debit'] = String((await ins(1, ids['stopped']!)).rows[0]!.id);
    const dup = await reject(ins(2, ids['stopped']!));
    expect(dup.constraint).toBe('credit_transactions_one_idle_fee_per_session');
  });

  it('CHECK kết quả: thiếu cột trong nhóm, lý do lạ, phí > 0 không có dòng sổ, dòng sổ với phí 0', async () => {
    const set = (sql: string, p: unknown[] = []) =>
      q(`UPDATE session_tariff_snapshots SET ${sql}, updated_at=now() WHERE session_id=$1`, [
        ids['running'],
        ...p,
      ]);
    const full = `idle_minutes=25, idle_end_reason='released',
      delivery_ended_at=now(), idle_ended_at=now()`;
    expect((await reject(set('idle_minutes=5'))).constraint).toBe(
      'session_tariff_snapshots_idle_result_check',
    );
    expect(
      (await reject(set(`${full}, idle_fee_vnd=0`.replace("'released'", "'other'")))).constraint,
    ).toBe('session_tariff_snapshots_idle_reason_check');
    expect((await reject(set(`${full}, idle_fee_vnd=15000`))).constraint).toBe(
      'session_tariff_snapshots_idle_debit_check',
    );
    expect(
      (await reject(set(`${full}, idle_fee_vnd=0, idle_debit_id=$2`, [ids['debit']]))).constraint,
    ).toBe('session_tariff_snapshots_idle_debit_check');
    await set(`${full}, idle_fee_vnd=0`);
  });

  it('một dòng sổ chỉ gắn một snapshot (UNIQUE idle_debit_id)', async () => {
    const full = `idle_minutes=25, idle_fee_vnd=15000, idle_end_reason='released',
      delivery_ended_at=now(), idle_ended_at=now(), idle_debit_id=$2, updated_at=now()`;
    await q(`UPDATE session_tariff_snapshots SET ${full} WHERE session_id=$1`, [
      ids['stopped'],
      ids['debit'],
    ]);
    const e = await reject(
      q(`UPDATE session_tariff_snapshots SET ${full} WHERE session_id=$1`, [
        ids['running'],
        ids['debit'],
      ]),
    );
    expect(e.constraint).toBe('session_tariff_snapshots_idle_debit_id_key');
  });
});

describeDb('migration 0061 — DB trống', () => {
  let db: Db;
  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('áp đủ mọi migration, enum có idle_fee ngay sau reservation_fee', async () => {
    const { rows } = await db.$client.query(
      `SELECT enumlabel FROM pg_enum WHERE enumtypid='credit_transaction_type'::regtype
       ORDER BY enumsortorder`,
    );
    const labels = rows.map((r) => String(r.enumlabel));
    expect(labels.indexOf('idle_fee')).toBe(labels.indexOf('reservation_fee') + 1);
  });
});
