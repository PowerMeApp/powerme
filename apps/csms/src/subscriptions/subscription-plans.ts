/**
 * Gói thành viên phía Admin (T259; FR-27, BR-P72, ADR-0037): nháp, mở bán, ngưng bán, số liệu.
 *
 * Mọi route ghi khoá mọi dòng cùng `plan_code` theo thứ tự id, và chỉ khoá `subscription_plans`. Mua gói
 * lấy `subscription_plans … FOR SHARE` sau ví, nên mở bán chờ được lượt mua mà không bao giờ chờ ngược ví.
 */
import type { PoolClient } from 'pg';
import { dayRangeSql, type DayRange } from '../billing/ledger-filter.js';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { PlanRejected } from './subscription-errors.js';
import type { BillingPeriod } from './subscription-period.js';
import {
  PLAN_COLUMNS,
  planBody,
  type PlanBenefits,
  type PlanBody,
  type PlanRow,
} from './subscription-plan-view.js';

type PersonRef = { id: string; full_name: string } | null;
export const PLAN_STATUSES = ['draft', 'published', 'retired'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export interface AdminPlanBody extends PlanBody {
  status: PlanStatus;
  /** Mọi gói chưa hết hạn của phiên bản này, gồm đã hẹn huỷ. */
  active_subscribers: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  published_by: PersonRef;
  created_by: PersonRef;
  retired_at: string | null;
}

export interface PlanInput extends PlanBenefits {
  name: string;
  description: string | null;
  price_vnd: number;
}
export interface NewPlanInput extends PlanInput {
  plan_code: string;
  billing_period: BillingPeriod;
}

interface AdminPlanRow extends PlanRow {
  status: PlanStatus;
  active_subscribers: number;
  created_at: Date;
  updated_at: Date;
  published_at: Date | null;
  retired_at: Date | null;
  published_by: PersonRef;
  created_by: PersonRef;
}

const person = (col: string) =>
  `(SELECT json_build_object('id', u.id::text, 'full_name', u.full_name) FROM users u WHERE u.id = ${col})`;
const SELECT = `SELECT ${PLAN_COLUMNS}, p.status, p.created_at, p.updated_at, p.published_at,
    p.retired_at, ${person('p.created_by')} AS created_by, ${person('p.published_by')} AS published_by,
    (SELECT count(*)::int FROM driver_subscriptions s
     WHERE s.plan_id = p.id AND s.status <> 'expired') AS active_subscribers
  FROM subscription_plans p`;

const body = (r: AdminPlanRow): AdminPlanBody => ({
  ...planBody(r),
  status: r.status,
  active_subscribers: r.active_subscribers,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
  published_at: r.published_at?.toISOString() ?? null,
  published_by: r.published_by,
  created_by: r.created_by,
  retired_at: r.retired_at?.toISOString() ?? null,
});

export async function getPlan(c: Pick<PoolClient, 'query'>, id: string): Promise<AdminPlanBody> {
  const row = (await c.query<AdminPlanRow>(`${SELECT} WHERE p.id = $1`, [id])).rows[0];
  if (!row) throw new PlanRejected('not_found');
  return body(row);
}

/** Mọi phiên bản, mới sửa trước. */
export async function listPlans(
  db: Db,
  f: { status: PlanStatus | null; planCode: string | null; page: number; pageSize: number },
) {
  const where = ` WHERE ($1::text IS NULL OR p.status = $1) AND ($2::text IS NULL OR p.plan_code = $2)`;
  const [count, rows] = await Promise.all([
    db.$client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM subscription_plans p${where}`,
      [f.status, f.planCode],
    ),
    db.$client.query<AdminPlanRow>(
      `${SELECT}${where} ORDER BY p.updated_at DESC, p.id DESC LIMIT $3 OFFSET $4`,
      [f.status, f.planCode, f.pageSize, (f.page - 1) * f.pageSize],
    ),
  ]);
  return {
    items: rows.rows.map(body),
    total: Number(count.rows[0]!.n),
    page: f.page,
    page_size: f.pageSize,
  };
}

interface LockedPlan {
  id: string;
  version_no: number;
  status: PlanStatus;
  billing_period: BillingPeriod;
}

const lockCode = async (c: PoolClient, code: string): Promise<LockedPlan[]> =>
  (
    await c.query<LockedPlan>(
      `SELECT id::text AS id, version_no, status, billing_period FROM subscription_plans
       WHERE plan_code = $1 ORDER BY id FOR UPDATE`,
      [code],
    )
  ).rows;

/** Khoá cả nhóm mã của phiên bản `id`, trả nhóm và chính nó. */
async function lockPlan(
  c: PoolClient,
  id: string,
): Promise<{ plan: LockedPlan; all: LockedPlan[] }> {
  const code = (
    await c.query<{ plan_code: string }>('SELECT plan_code FROM subscription_plans WHERE id = $1', [
      id,
    ])
  ).rows[0]?.plan_code;
  const all = code === undefined ? [] : await lockCode(c, code);
  const plan = all.find((p) => p.id === id);
  if (!plan) throw new PlanRejected('not_found');
  return { plan, all };
}

async function lockDraft(c: PoolClient, id: string) {
  const locked = await lockPlan(c, id);
  if (locked.plan.status !== 'draft') throw new PlanRejected('subscription_plan_immutable');
  return locked;
}

async function writeBenefits(c: PoolClient, id: string, b: PlanBenefits): Promise<void> {
  await c.query('DELETE FROM plan_benefits WHERE plan_id = $1', [id]);
  const rows: [string, string | null, number][] = [
    ...Object.entries(b.energy_discount_pct).map(([band, v]): [string, string, number] => [
      'energy_discount_pct',
      band,
      v,
    ]),
    ['extra_grace_min', null, b.extra_grace_min],
  ];
  for (const [kind, band, value] of rows)
    if (value > 0)
      await c.query(
        'INSERT INTO plan_benefits(plan_id, kind, band, value) VALUES($1, $2, $3, $4)',
        [id, kind, band, value],
      );
}

/** Tạo nháp: mã mới → bản 1, mã đã có → bản kế tiếp. @throws PlanRejected */
export async function createDraft(
  db: Db,
  adminId: string,
  i: NewPlanInput,
  now: Date = new Date(),
): Promise<AdminPlanBody> {
  try {
    return await chargeTransaction(db, async (c) => {
      const all = await lockCode(c, i.plan_code);
      if (all.some((p) => p.status === 'draft')) throw new PlanRejected('plan_draft_exists');
      if (all.some((p) => p.billing_period !== i.billing_period))
        throw new PlanRejected('plan_period_mismatch');
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO subscription_plans(plan_code, version_no, name, description, billing_period,
             price_vnd, created_by, created_at) VALUES($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id::text AS id`,
          [
            i.plan_code,
            Math.max(0, ...all.map((p) => p.version_no)) + 1,
            i.name,
            i.description,
            i.billing_period,
            i.price_vnd,
            adminId,
            now,
          ],
        )
      ).rows[0]!.id;
      await writeBenefits(c, id, i);
      return getPlan(c, id);
    });
  } catch (error) {
    // Hai Admin cùng tạo một mã: bên sau vướng unique của bên trước.
    const e = error as { code?: string; constraint?: string };
    if (
      e.code === '23505' &&
      (e.constraint === 'subscription_plans_one_draft' ||
        e.constraint === 'subscription_plans_code_version_key')
    )
      throw new PlanRejected('plan_draft_exists');
    throw error;
  }
}

/** Thay toàn bộ nội dung nháp. @throws PlanRejected */
export async function updateDraft(db: Db, id: string, i: PlanInput): Promise<AdminPlanBody> {
  return chargeTransaction(db, async (c) => {
    await lockDraft(c, id);
    await c.query(
      `UPDATE subscription_plans SET name = $2, description = $3, price_vnd = $4, updated_at = now()
       WHERE id = $1`,
      [id, i.name, i.description, i.price_vnd],
    );
    await writeBenefits(c, id, i);
    return getPlan(c, id);
  });
}

/** Xoá nháp: quyền lợi trước (FK NO ACTION), rồi gói. @throws PlanRejected */
export async function deleteDraft(db: Db, id: string): Promise<void> {
  await chargeTransaction(db, async (c) => {
    await lockDraft(c, id);
    await c.query('DELETE FROM plan_benefits WHERE plan_id = $1', [id]);
    await c.query('DELETE FROM subscription_plans WHERE id = $1', [id]);
  });
}

const RETIRE = `UPDATE subscription_plans SET status = 'retired', retired_at = $2, updated_at = now()
  WHERE id = $1`;

/** Mở bán; bản cùng mã đang bán tự ngưng trong cùng transaction. @throws PlanRejected */
export async function publishPlan(
  db: Db,
  adminId: string,
  id: string,
  now: Date = new Date(),
): Promise<AdminPlanBody> {
  return chargeTransaction(db, async (c) => {
    const { all } = await lockDraft(c, id);
    // Ngưng bản cũ trước: unique một phần chỉ cho một bản đang bán mỗi mã.
    for (const old of all.filter((p) => p.status === 'published'))
      await c.query(RETIRE, [old.id, now]);
    await c.query(
      `UPDATE subscription_plans SET status = 'published', published_at = $2, published_by = $3,
         updated_at = now() WHERE id = $1`,
      [id, now, adminId],
    );
    return getPlan(c, id);
  });
}

/** Ngưng bán; người đang dùng không bị ảnh hưởng. @throws PlanRejected */
export async function retirePlan(
  db: Db,
  id: string,
  now: Date = new Date(),
): Promise<AdminPlanBody> {
  return chargeTransaction(db, async (c) => {
    const { plan } = await lockPlan(c, id);
    if (plan.status !== 'published') throw new PlanRejected('plan_not_published');
    await c.query(RETIRE, [id, now]);
    return getPlan(c, id);
  });
}

/**
 * Số liệu theo ngày Việt Nam. Lần thu đọc `subscription_periods.created_at`, hết hạn đọc
 * `driver_subscriptions.ended_at` (giờ ứng dụng ghi), không đọc `credit_transactions.created_at`.
 * Một câu SQL = một snapshot.
 */
export async function subscriptionStats(db: Db, range: Required<DayRange>) {
  const params: unknown[] = [];
  const paid = dayRangeSql('r.created_at', range, params).join(' AND ');
  const ended = dayRangeSql('s.ended_at', range, params).join(' AND ');
  const expired = (reason: string) =>
    `'${reason}', count(*) FILTER (WHERE s.end_reason = '${reason}')`;
  const row = (
    await db.$client.query<{ now: unknown; paid: object; expired: unknown; plans: unknown }>(
      `WITH paid AS (
         SELECT s.plan_id, r.kind, r.amount_vnd FROM subscription_periods r
         JOIN driver_subscriptions s ON s.id = r.subscription_id WHERE ${paid}
       ), plan_rows AS (
         SELECT p.id, p.plan_code, p.version_no, p.name,
           (SELECT count(*) FROM driver_subscriptions s WHERE s.plan_id = p.id AND s.status = 'active') AS active,
           (SELECT count(*) FROM driver_subscriptions s WHERE s.plan_id = p.id AND s.status <> 'expired') AS open,
           (SELECT coalesce(sum(amount_vnd), 0)::bigint FROM paid WHERE paid.plan_id = p.id) AS revenue
         FROM subscription_plans p WHERE p.status <> 'draft'
       )
       SELECT
         (SELECT json_build_object('active', count(*) FILTER (WHERE s.status = 'active'),
            'cancel_scheduled', count(*) FILTER (WHERE s.status = 'cancel_scheduled'))
          FROM driver_subscriptions s) AS now,
         (SELECT json_build_object('purchases', count(*) FILTER (WHERE kind = 'purchase'),
            'renewals', count(*) FILTER (WHERE kind = 'renewal'),
            'switches', count(*) FILTER (WHERE kind = 'switch'),
            'revenue_vnd', coalesce(sum(amount_vnd), 0)::bigint) FROM paid) AS paid,
         (SELECT json_build_object(${[
           'cancelled',
           'term_ended',
           'insufficient_credit',
           'account_suspended',
           'account_closed',
         ]
           .map(expired)
           .join(', ')}) FROM driver_subscriptions s WHERE ${ended}) AS expired,
         (SELECT coalesce(json_agg(json_build_object('plan_id', id::text, 'plan_code', plan_code,
            'version_no', version_no, 'name', name, 'active', active, 'revenue_vnd', revenue)
            ORDER BY plan_code, version_no), '[]'::json)
          FROM plan_rows WHERE open > 0 OR revenue > 0) AS plans`,
      params,
    )
  ).rows[0]!;
  return {
    from: range.from,
    to: range.to,
    now: row.now,
    period: { ...row.paid, expired: row.expired },
    plans: row.plans,
  };
}
