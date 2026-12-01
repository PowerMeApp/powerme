/**
 * Test tích hợp migration 0038 (T151): giá trị enum `session_correction`, năm cột của lần Admin sửa
 * số tiền phiên trên `credit_transactions` và các CHECK / UNIQUE / index đi kèm.
 *
 * Vì sao tồn tại: lần sửa phiên phải luôn mang người ghi, ghi chú, khoá chống trùng và số điểm
 * (màn hình + gửi lại cùng key dựng kết quả từ chính dòng sổ), và các cột đó không được lọt sang
 * dòng loại khác. Enum mới được thêm trong transaction riêng: nâng cấp DB đã có 0000…0037 (có dòng
 * adjustment sẵn) không được vỡ vì dùng giá trị enum chưa commit.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, Db } from '../src/db/db.module.js';
import { creditTransactions } from '../src/db/schema/billing.js';
import { creditAdjustmentReasonEnum } from '../src/db/schema/enums.js';
import {
  listMigrations,
  MIGRATIONS_DIR,
  migrate,
  resetAndMigrate,
} from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0038 = '0038_session-credit-correction';
const BEFORE = listMigrations().filter((n) => n < M0038);
const AFTER = listMigrations().filter((n) => n > M0038);
const NEW_COLUMNS = [
  'created_by_user_id',
  'note',
  'idempotency_key',
  'points_reversed',
  'points_not_reversed',
];

describe('migration 0038 — tĩnh', () => {
  it('chỉ một file mang số 0038, đứng sau 0037', () => {
    expect(listMigrations().filter((n) => n.startsWith('0038'))).toEqual([M0038]);
    expect(BEFORE).toContain('0037_vehicle-model-specs-source');
  });

  it('schema TS khai khớp: enum thêm session_correction, năm cột nullable, CHECK / UNIQUE / index', () => {
    expect(creditAdjustmentReasonEnum.enumValues).toEqual([
      'manual',
      'closure_non_refundable',
      'closure_waiver',
      'session_correction',
    ]);
    const cfg = getTableConfig(creditTransactions);
    for (const name of NEW_COLUMNS)
      expect(cfg.columns.find((c) => c.name === name)?.notNull).toBe(false);
    expect(cfg.checks.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        'credit_transactions_session_correction_check',
        'credit_transactions_note_check',
        'credit_transactions_idempotency_key_check',
        'credit_transactions_points_reversed_check',
        'credit_transactions_points_not_reversed_check',
      ]),
    );
    expect(cfg.uniqueConstraints.map((u) => u.name)).toContain(
      'credit_transactions_idempotency_key_key',
    );
    expect(cfg.indexes.map((i) => i.config.name)).toEqual(
      expect.arrayContaining([
        'credit_transactions_session_corrections_idx',
        'credit_transactions_created_by_user_id_idx',
      ]),
    );
  });
});

describeDb('T151-14 migration 0038 — cột lần sửa phiên', () => {
  let db: Db;
  let seq = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const one = async (sql: string, params: unknown[] = []) => (await q(sql, params))[0]!;
  const rejection = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as { code?: string; constraint?: string };
    }
    throw new Error('expected rejection');
  };

  beforeAll(async () => {
    db = createDb(DATABASE_URL as string);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  async function user(role: string): Promise<number> {
    seq += 1;
    return Number(
      (
        await one(`INSERT INTO users (email, full_name, role) VALUES ($1, 'X', $2) RETURNING id`, [
          `m38-${seq}@t`,
          role,
        ])
      )['id'],
    );
  }

  /** Ví + một phiên của tài xế mới; trả id ví, phiên. */
  async function wallet(): Promise<{ acc: number; session: number }> {
    const driver = await user('driver');
    await q(
      `INSERT INTO drivers (user_id, consent_version, consent_given_at) VALUES ($1, 'v1', now())`,
      [driver],
    );
    const acc = Number(
      (await one('INSERT INTO credit_accounts (driver_id) VALUES ($1) RETURNING id', [driver]))[
        'id'
      ],
    );
    seq += 1;
    const cp = (
      await one(`INSERT INTO charge_points (serial_number) VALUES ($1) RETURNING id`, [
        `M38-${seq}`,
      ])
    )['id'];
    const conn = (
      await one(
        'INSERT INTO connectors (charge_point_id, connector_no) VALUES ($1, 1) RETURNING id',
        [cp],
      )
    )['id'];
    const session = Number(
      (
        await one(
          `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin,
             payment_mode, status, cp_started_at, meter_start_wh, driver_id)
           VALUES ($1, $2, 1, 'M38', 'rfid', 'csms_billed', 'active', now(), 0, $3) RETURNING id`,
          [conn, cp, driver],
        )
      )['id'],
    );
    return { acc, session };
  }

  let admin = 0;
  type Correction = {
    by?: number | null;
    note?: string | null;
    key?: string | null;
    session?: number | null;
    rev?: number | null;
    nrev?: number | null;
    amount?: number;
    reason?: string;
    type?: string;
  };
  let entry = 0;
  /** INSERT thô một dòng sổ; mặc định là một lần sửa phiên hợp lệ. */
  function row(acc: number, session: number, o: Correction = {}) {
    entry += 1;
    const v = (k: keyof Correction, d: unknown) => (k in o ? o[k] : d);
    return q(
      `INSERT INTO credit_transactions (credit_account_id, entry_no, transaction_type, amount_vnd,
         balance_after_vnd, adjustment_reason, session_id, created_by_user_id, note, idempotency_key,
         points_reversed, points_not_reversed)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        acc,
        entry,
        v('type', 'adjustment'),
        v('amount', 1000),
        v('reason', 'session_correction'),
        v('session', session),
        v('by', admin),
        v('note', 'Ghi chu hop le'),
        v('key', `m38-key-${entry}`),
        v('rev', 0),
        v('nrev', 0),
      ],
    );
  }

  it('nâng cấp DB 0000…0037 có dòng adjustment sẵn: không lỗi enum, cột mới NULL, tiền không đổi; chạy lại không áp gì', async () => {
    await db.$client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const name of BEFORE)
      await db.$client.query(readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8'));
    await db.$client.query(
      `CREATE TABLE _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
       INSERT INTO _migrations (name) VALUES ${BEFORE.map((n) => `('${n}')`).join(', ')};`,
    );
    const { acc } = await wallet();
    await q(
      `INSERT INTO credit_transactions (credit_account_id, entry_no, transaction_type, amount_vnd,
         balance_after_vnd, adjustment_reason)
       VALUES ($1, 1, 'adjustment', 5000, 5000, 'manual'),
              ($1, 2, 'adjustment', -1000, 4000, 'closure_waiver'),
              ($1, 3, 'refund', -500, 3500, NULL)`,
      [acc],
    );
    const before = await q(
      'SELECT entry_no::int, amount_vnd::int, balance_after_vnd::int FROM credit_transactions ORDER BY entry_no',
    );
    expect(await migrate(db.$client)).toEqual([M0038, ...AFTER]);
    expect(
      await q(
        'SELECT entry_no::int, amount_vnd::int, balance_after_vnd::int FROM credit_transactions ORDER BY entry_no',
      ),
    ).toEqual(before);
    expect(
      await one(
        `SELECT count(*) FILTER (WHERE ${NEW_COLUMNS.map((c) => `${c} IS NOT NULL`).join(' OR ')})::int AS n
         FROM credit_transactions`,
      ),
    ).toEqual({ n: 0 });
    expect(await migrate(db.$client)).toEqual([]);
  });

  describe('DB sạch (0000 → mới nhất)', () => {
    let acc = 0;
    let session = 0;
    beforeAll(async () => {
      await resetAndMigrate(db.$client);
      admin = await user('admin');
      await q('INSERT INTO admins (user_id) VALUES ($1)', [admin]);
      ({ acc, session } = await wallet());
    });

    it('lần sửa đủ cột → được; nhiều lần sửa cùng phiên → được', async () => {
      await row(acc, session);
      await row(acc, session, { rev: 3, nrev: 2 });
    });

    it.each([
      ['thiếu người ghi', { by: null }],
      ['thiếu ghi chú', { note: null }],
      ['thiếu key', { key: null }],
      ['thiếu phiên', { session: null }],
      ['thiếu điểm đã trừ', { rev: null }],
      ['thiếu điểm không trừ được', { nrev: null }],
      ['số tiền âm', { amount: -1000 }],
    ] as const)(
      'session_correction %s → credit_transactions_session_correction_check',
      async (_, o) => {
        expect((await rejection(row(acc, session, o))).constraint).toBe(
          'credit_transactions_session_correction_check',
        );
      },
    );

    it.each([
      ['adjustment manual', { reason: 'manual' }],
      ['adjustment closure_waiver', { reason: 'closure_waiver', amount: -1000 }],
    ] as const)('%s mang cột của lần sửa → bị từ chối', async (_, o) => {
      expect((await rejection(row(acc, session, o))).constraint).toBe(
        'credit_transactions_session_correction_check',
      );
    });

    it('dòng loại khác (refund) mang cột mới → bị từ chối; không mang → được', async () => {
      const base = { type: 'refund', amount: -100, reason: null as unknown as string };
      expect((await rejection(row(acc, session, { ...base, session: null }))).constraint).toBe(
        'credit_transactions_session_correction_check',
      );
      await row(acc, session, {
        ...base,
        session: null,
        by: null,
        note: null,
        key: null,
        rev: null,
        nrev: null,
      });
    });

    it('ghi chú: chưa trim / < 10 / > 500 ký tự → credit_transactions_note_check', async () => {
      for (const note of [' Ghi chu hop le', 'ngan', 'x'.repeat(501)])
        expect((await rejection(row(acc, session, { note }))).constraint).toBe(
          'credit_transactions_note_check',
        );
      await row(acc, session, { note: 'x'.repeat(500) });
    });

    it('key ngoài 8–64 ký tự → credit_transactions_idempotency_key_check; trùng key → UNIQUE', async () => {
      for (const key of ['short', 'k'.repeat(65)])
        expect((await rejection(row(acc, session, { key }))).constraint).toBe(
          'credit_transactions_idempotency_key_check',
        );
      await row(acc, session, { key: 'm38-dup-key' });
      const dup = await rejection(row(acc, session, { key: 'm38-dup-key' }));
      expect([dup.code, dup.constraint]).toEqual([
        '23505',
        'credit_transactions_idempotency_key_key',
      ]);
    });

    it('điểm âm → CHECK; người ghi không phải admin → FK admins', async () => {
      expect((await rejection(row(acc, session, { rev: -1 }))).constraint).toBe(
        'credit_transactions_points_reversed_check',
      );
      expect((await rejection(row(acc, session, { nrev: -1 }))).constraint).toBe(
        'credit_transactions_points_not_reversed_check',
      );
      const notAdmin = await user('operator_staff');
      expect((await rejection(row(acc, session, { by: notAdmin }))).constraint).toBe(
        'credit_transactions_created_by_user_id_fkey',
      );
    });
  });
});
