/**
 * Test tích hợp migration 0036 (T162, WF-02 D6 đóng tài khoản): enum `credit_adjustment_reason`,
 * cột `credit_transactions.adjustment_reason` và CHECK `credit_transactions_adjustment_reason_check`.
 *
 * Vì sao tồn tại: đóng tài khoản dựng lại số không hoàn được / số từ bỏ theo lý do của dòng
 * `adjustment`. Dòng `adjustment` có sẵn (ghi tay / test) phải được gán `manual`, nếu không nâng cấp
 * vỡ ở CHECK; và CHECK phải chặn cả hai chiều (adjustment thiếu lý do, loại khác có lý do).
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

const M0036 = '0036_credit-adjustment-reason';
const BEFORE = listMigrations().filter((n) => n < M0036);
const AFTER = listMigrations().filter((n) => n > M0036);

describe('migration 0036 — tĩnh', () => {
  it('chỉ một file mang số 0036, đứng sau 0035', () => {
    expect(listMigrations().filter((n) => n.startsWith('0036'))).toEqual([M0036]);
    expect(BEFORE).toContain('0035_session-ev-charging-needs');
  });

  it('schema TS khai khớp: enum ba giá trị của 0036 (0038 thêm session_correction), cột nullable, CHECK mới', () => {
    expect(creditAdjustmentReasonEnum.enumName).toBe('credit_adjustment_reason');
    expect(creditAdjustmentReasonEnum.enumValues.slice(0, 3)).toEqual([
      'manual',
      'closure_non_refundable',
      'closure_waiver',
    ]);
    const cfg = getTableConfig(creditTransactions);
    const col = cfg.columns.find((x) => x.name === 'adjustment_reason')!;
    expect([col.getSQLType(), col.notNull]).toEqual(['credit_adjustment_reason', false]);
    expect(cfg.checks.map((c) => c.name)).toContain('credit_transactions_adjustment_reason_check');
  });
});

describeDb('migration 0036 — adjustment_reason (đóng tài khoản)', () => {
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

  /** Ví mới (tài xế mới), trả id ví. */
  async function account(): Promise<number> {
    seq += 1;
    const user = (
      await one(
        `INSERT INTO users (email, full_name, role) VALUES ($1, 'X', 'driver') RETURNING id`,
        [`m36-${seq}@t`],
      )
    )['id'];
    await q(
      `INSERT INTO drivers (user_id, consent_version, consent_given_at) VALUES ($1, 'v1', now())`,
      [user],
    );
    return Number(
      (await one('INSERT INTO credit_accounts (driver_id) VALUES ($1) RETURNING id', [user]))['id'],
    );
  }

  /** INSERT thô một dòng sổ; `reason` undefined = không ghi cột (như code trước 0036). */
  function entry(acc: number, no: number, type: string, amount: number, reason?: string | null) {
    const withReason = reason !== undefined;
    return q(
      `INSERT INTO credit_transactions (credit_account_id, entry_no, transaction_type, amount_vnd,
         balance_after_vnd${withReason ? ', adjustment_reason' : ''})
       VALUES ($1, $2, $3, $4, $4${withReason ? ', $5' : ''}) RETURNING id`,
      withReason ? [acc, no, type, amount, reason] : [acc, no, type, amount],
    );
  }

  it('nâng cấp DB có dòng adjustment cũ: gán manual, dòng khác NULL, tiền không đổi; chạy lại không áp gì', async () => {
    await db.$client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const name of BEFORE)
      await db.$client.query(readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8'));
    await db.$client.query(
      `CREATE TABLE _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
       INSERT INTO _migrations (name) VALUES ${BEFORE.map((n) => `('${n}')`).join(', ')};`,
    );
    const acc = await account();
    await entry(acc, 1, 'adjustment', 200000);
    await entry(acc, 2, 'adjustment', -50000);
    await entry(acc, 3, 'refund', -1000);
    const money = () =>
      q(
        `SELECT entry_no::int, amount_vnd::int, balance_after_vnd::int, created_at
         FROM credit_transactions ORDER BY entry_no`,
      );
    const before = await money();

    expect(await migrate(db.$client)).toEqual([M0036, ...AFTER]);
    expect(await money()).toEqual(before);
    expect(
      await q(
        `SELECT transaction_type::text AS type, adjustment_reason::text AS reason
         FROM credit_transactions ORDER BY entry_no`,
      ),
    ).toEqual([
      { type: 'adjustment', reason: 'manual' },
      { type: 'adjustment', reason: 'manual' },
      { type: 'refund', reason: null },
    ]);
    expect(await migrate(db.$client)).toEqual([]);
  });

  describe('DB sạch (0000 → mới nhất)', () => {
    beforeAll(async () => {
      await resetAndMigrate(db.$client);
    });

    it('adjustment thiếu lý do → credit_transactions_adjustment_reason_check', async () => {
      const acc = await account();
      expect((await rejection(entry(acc, 1, 'adjustment', 1000))).constraint).toBe(
        'credit_transactions_adjustment_reason_check',
      );
      expect((await rejection(entry(acc, 1, 'adjustment', 1000, null))).constraint).toBe(
        'credit_transactions_adjustment_reason_check',
      );
    });

    it('loại khác adjustment mà có lý do → bị từ chối', async () => {
      const acc = await account();
      for (const reason of ['manual', 'closure_waiver'])
        expect((await rejection(entry(acc, 1, 'refund', -1000, reason))).constraint).toBe(
          'credit_transactions_adjustment_reason_check',
        );
      await entry(acc, 1, 'refund', -1000, null);
    });

    it('adjustment với từng lý do → được; giá trị lạ → lỗi enum', async () => {
      const acc = await account();
      await entry(acc, 1, 'adjustment', 1000, 'manual');
      await entry(acc, 2, 'adjustment', -400, 'closure_non_refundable');
      await entry(acc, 3, 'adjustment', -600, 'closure_waiver');
      expect((await rejection(entry(acc, 4, 'adjustment', 1, 'khac'))).code).toBe('22P02');
      expect(
        (
          await one(
            `SELECT count(*)::int AS n FROM credit_transactions
             WHERE credit_account_id = $1 AND adjustment_reason IS NOT NULL`,
            [acc],
          )
        )['n'],
      ).toBe(3);
    });

    it('COMMENT ghi nghĩa ba giá trị', async () => {
      const c = String(
        (
          await one(
            `SELECT col_description('credit_transactions'::regclass,
               (SELECT attnum FROM pg_attribute WHERE attrelid = 'credit_transactions'::regclass
                AND attname = 'adjustment_reason')) AS c`,
          )
        )['c'],
      );
      expect(c).toContain('manual');
      expect(c).toContain('closure_non_refundable');
      expect(c).toContain('closure_waiver');
    });
  });
});
