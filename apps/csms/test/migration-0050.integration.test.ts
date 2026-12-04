/**
 * Test tích hợp migration 0050 (T233): enum + bảng `credit_adjustments` (điều chỉnh credit thủ công
 * có duyệt) và `payment_status_events` (lịch sử trạng thái top-up / refund).
 * Nâng cấp từ DB có mọi migration trước 0050 và một top-up sẵn: không backfill, hai bảng rỗng. Kiểm từng CHECK,
 * UNIQUE, FK và index của FK (A5). Luồng nghiệp vụ ở `t233-credit-adjustments.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, Db } from '../src/db/db.module.js';
import { creditAdjustments, paymentStatusEvents } from '../src/db/schema/billing.js';
import { listMigrations, migrate, MIGRATIONS_DIR } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0050 = '0050_credit-adjustments-payment-events';
const BEFORE = listMigrations().filter((n) => n < M0050);

describe('migration 0050 — tĩnh', () => {
  it('chỉ một file mang số 0050, đứng sau 0048 của T229 (0047 / 0049 có thể chưa có)', () => {
    expect(listMigrations().filter((n) => n.startsWith('0050'))).toEqual([M0050]);
    expect(BEFORE.filter((n) => n.startsWith('0048'))).toEqual(['0048_vehicle_model_spec_events']);
  });

  it('schema TS khai khớp: cột NOT NULL, CHECK, UNIQUE, index', () => {
    const ca = getTableConfig(creditAdjustments);
    expect(ca.columns.filter((c) => c.notNull).map((c) => c.name)).toEqual([
      'id',
      'user_id',
      'credit_account_id',
      'amount_vnd',
      'reason_code',
      'note',
      'status',
      'idempotency_key',
      'created_by',
      'created_at',
      'updated_at',
    ]);
    expect(ca.checks.map((c) => c.name).sort()).toEqual([
      'credit_adjustments_amount_check',
      'credit_adjustments_applied_check',
      'credit_adjustments_decided_check',
      'credit_adjustments_decision_note_check',
      'credit_adjustments_four_eyes_check',
      'credit_adjustments_idempotency_key_check',
      'credit_adjustments_note_check',
    ]);
    expect(ca.uniqueConstraints.map((u) => u.name).sort()).toEqual([
      'credit_adjustments_credit_transaction_id_key',
      'credit_adjustments_idempotency_key_key',
    ]);
    expect(ca.indexes.map((i) => i.config.name).sort()).toEqual([
      'credit_adjustments_created_by_idx',
      'credit_adjustments_credit_account_id_idx',
      'credit_adjustments_decided_by_idx',
      'credit_adjustments_status_created_idx',
      'credit_adjustments_user_id_idx',
    ]);
    const ev = getTableConfig(paymentStatusEvents);
    expect(ev.columns.filter((c) => c.notNull).map((c) => c.name)).toEqual([
      'id',
      'kind',
      'ref_id',
      'to_status',
      'source',
      'at',
    ]);
    expect(ev.checks.map((c) => c.name).sort()).toEqual([
      'payment_status_events_actor_check',
      'payment_status_events_change_check',
      'payment_status_events_create_check',
      'payment_status_events_status_check',
    ]);
    expect(ev.indexes.map((i) => i.config.name).sort()).toEqual([
      'payment_status_events_actor_user_id_idx',
      'payment_status_events_ref_idx',
    ]);
  });
});

describeDb('migration 0050 — DB thật', () => {
  let db: Db;
  let driver = '';
  let admin = '';
  let admin2 = '';
  let account = '';
  let tx = '';
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const fail = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { constraint?: string; code?: string }) => e.constraint ?? e.code,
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
        `INSERT INTO users(email,full_name,role) VALUES('d@m48.test','D','driver') RETURNING id::text AS id`,
      )
    )[0].id;
    await q(
      `INSERT INTO drivers (user_id, consent_version, consent_given_at) VALUES ($1, 'v1', now())`,
      [driver],
    );
    for (const email of ['a@m48.test', 'b@m48.test']) {
      const id = (
        await q(
          `INSERT INTO users(email,full_name,role) VALUES($1,'A','admin') RETURNING id::text AS id`,
          [email],
        )
      )[0].id as string;
      await q('INSERT INTO admins(user_id) VALUES($1)', [id]);
      if (!admin) admin = id;
      else admin2 = id;
    }
    account = (
      await q(
        `INSERT INTO credit_accounts(driver_id, balance_vnd) VALUES($1, 1000) RETURNING id::text AS id`,
        [driver],
      )
    )[0].id;
    tx = (
      await q(
        `INSERT INTO credit_transactions(credit_account_id, entry_no, transaction_type, amount_vnd,
           balance_after_vnd, adjustment_reason) VALUES($1, 1, 'adjustment', 1000, 1000, 'manual')
         RETURNING id::text AS id`,
        [account],
      )
    )[0].id;
    await q(
      `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
         status, idempotency_key, expires_at) VALUES ('M48', $1, 50000, 50000, 'pending', 'm48',
         now() + interval '15 minutes')`,
      [account],
    );
    expect((await migrate(db.$client))[0]).toBe(M0050);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('không backfill: hai bảng rỗng dù đã có top-up', async () => {
    expect(await q('SELECT count(*)::int AS n FROM credit_adjustments')).toEqual([{ n: 0 }]);
    expect(await q('SELECT count(*)::int AS n FROM payment_status_events')).toEqual([{ n: 0 }]);
  });

  it('bốn enum đủ giá trị theo thứ tự', async () => {
    const values = async (t: string) =>
      (await q(`SELECT unnest(enum_range(NULL::${t}))::text AS v`)).map((r) => r.v);
    expect(await values('credit_adjustment_status')).toEqual([
      'pending_approval',
      'applied',
      'rejected',
    ]);
    expect(await values('manual_adjustment_reason')).toEqual([
      'compensation',
      'cs_promotion',
      'correction',
      'other',
    ]);
    expect(await values('payment_status_event_kind')).toEqual(['top_up', 'refund']);
    expect(await values('payment_status_event_source')).toEqual([
      'create',
      'ipn',
      'querydr',
      'expire',
      'admin',
      'recheck',
      'return',
      'system',
    ]);
  });

  it('credit_adjustments: từng CHECK / UNIQUE / FK', async () => {
    let n = 0;
    const ins = (v: Record<string, unknown> = {}) => {
      n += 1;
      const row = {
        amount_vnd: 1000,
        note: 'Ghi chú đủ mười ký tự',
        status: 'pending_approval',
        idempotency_key: `m48-key-${n}`,
        created_by: admin,
        decided_by: null,
        decided_at: null,
        decision_note: null,
        credit_transaction_id: null,
        user_id: driver,
        ...v,
      };
      return fail(
        q(
          `INSERT INTO credit_adjustments (user_id, credit_account_id, amount_vnd, reason_code, note,
             status, idempotency_key, created_by, decided_by, decided_at, decision_note,
             credit_transaction_id)
           VALUES ($1, $2, $3, 'other', $4, $5::credit_adjustment_status, $6, $7, $8, $9, $10, $11)`,
          [
            row.user_id,
            account,
            row.amount_vnd,
            row.note,
            row.status,
            row.idempotency_key,
            row.created_by,
            row.decided_by,
            row.decided_at,
            row.decision_note,
            row.credit_transaction_id,
          ],
        ),
      );
    };
    const now = new Date();
    expect(await ins({ amount_vnd: 0 })).toBe('credit_adjustments_amount_check');
    expect(await ins({ note: 'ngắn' })).toBe('credit_adjustments_note_check');
    expect(await ins({ note: ' Ghi chú có dấu cách ' })).toBe('credit_adjustments_note_check');
    expect(await ins({ idempotency_key: 'short' })).toBe(
      'credit_adjustments_idempotency_key_check',
    );
    expect(await ins({ status: 'applied' })).toBe('credit_adjustments_applied_check');
    expect(await ins({ credit_transaction_id: tx })).toBe('credit_adjustments_applied_check');
    expect(await ins({ decided_by: admin2 })).toBe('credit_adjustments_decided_check');
    expect(await ins({ decided_by: admin2, decided_at: now })).toBe(
      'credit_adjustments_decided_check',
    );
    expect(await ins({ status: 'rejected', decided_by: admin2, decided_at: now })).toBe(
      'credit_adjustments_decided_check',
    );
    expect(
      await ins({ status: 'rejected', decided_by: admin2, decided_at: now, decision_note: '  ' }),
    ).toBe('credit_adjustments_decision_note_check');
    expect(await ins({ decision_note: 'x' })).toBe('credit_adjustments_decided_check');
    expect(
      await ins({
        status: 'applied',
        credit_transaction_id: tx,
        decided_by: admin,
        decided_at: now,
      }),
    ).toBe('credit_adjustments_four_eyes_check');
    expect(await ins({ user_id: '999999' })).toBe('credit_adjustments_user_id_fkey');
    expect(await ins({ created_by: driver })).toBe('credit_adjustments_created_by_fkey');
    // Hợp lệ: chờ duyệt; áp dụng qua duyệt (Admin khác); ghi ngay; người tạo tự từ chối.
    expect(await ins({ idempotency_key: 'm48-valid-1' })).toBe('ok');
    expect(
      await ins({
        status: 'applied',
        credit_transaction_id: tx,
        decided_by: admin2,
        decided_at: now,
      }),
    ).toBe('ok');
    expect(
      await ins({
        status: 'rejected',
        decided_by: admin,
        decided_at: now,
        decision_note: 'Huỷ yêu cầu của mình',
      }),
    ).toBe('ok');
    expect(await ins({ idempotency_key: 'm48-valid-1' })).toBe(
      'credit_adjustments_idempotency_key_key',
    );
    expect(await ins({ status: 'applied', credit_transaction_id: tx })).toBe(
      'credit_adjustments_credit_transaction_id_key',
    );
  });

  it('payment_status_events: trạng thái theo kind, from ≠ to, tạo, actor theo nguồn', async () => {
    const ins = (
      kind: string,
      from: string | null,
      to: string,
      source: string,
      actor: string | null,
    ) =>
      fail(
        q(
          `INSERT INTO payment_status_events (kind, ref_id, from_status, to_status, source, actor_user_id)
           VALUES ($1::payment_status_event_kind, 1, $2, $3, $4::payment_status_event_source, $5)`,
          [kind, from, to, source, actor],
        ),
      );
    expect(await ins('top_up', null, 'requested', 'create', driver)).toBe(
      'payment_status_events_status_check',
    );
    expect(await ins('refund', 'requested', 'credited', 'admin', admin)).toBe(
      'payment_status_events_status_check',
    );
    expect(await ins('top_up', 'pending', 'pending', 'ipn', null)).toBe(
      'payment_status_events_change_check',
    );
    expect(await ins('top_up', null, 'pending', 'ipn', null)).toBe(
      'payment_status_events_create_check',
    );
    expect(await ins('top_up', null, 'pending', 'create', null)).toBe(
      'payment_status_events_actor_check',
    );
    expect(await ins('top_up', 'pending', 'credited', 'ipn', admin)).toBe(
      'payment_status_events_actor_check',
    );
    expect(await ins('refund', null, 'requested', 'system', driver)).toBe(
      'payment_status_events_actor_check',
    );
    expect(await ins('top_up', 'credited', 'refunded', 'admin', '999999')).toBe(
      'payment_status_events_actor_user_id_fkey',
    );
    expect(await ins('top_up', null, 'pending', 'create', driver)).toBe('ok');
    expect(await ins('top_up', 'pending', 'expired', 'expire', null)).toBe('ok');
    expect(await ins('top_up', 'credited', 'refunded', 'admin', admin)).toBe('ok');
    expect(await ins('refund', null, 'requested', 'system', null)).toBe('ok');
    expect(await ins('refund', 'failed', 'requested', 'admin', admin)).toBe('ok');
  });

  it('mọi FK của hai bảng có index (A5), FK để NO ACTION (C3)', async () => {
    const rows = await q(
      `SELECT c.conname, c.confdeltype::text AS del,
         EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid
                   AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey) AS indexed
       FROM pg_constraint c
       WHERE c.contype = 'f' AND c.conrelid IN ('credit_adjustments'::regclass, 'payment_status_events'::regclass)
       ORDER BY c.conname`,
    );
    expect(rows.map((r) => r.conname)).toEqual([
      'credit_adjustments_created_by_fkey',
      'credit_adjustments_credit_account_id_fkey',
      'credit_adjustments_credit_transaction_id_fkey',
      'credit_adjustments_decided_by_fkey',
      'credit_adjustments_user_id_fkey',
      'payment_status_events_actor_user_id_fkey',
    ]);
    expect(rows.filter((r) => !r.indexed || r.del !== 'a')).toEqual([]);
  });
});
