/**
 * Module chủ: `subscriptions` (T259, migration 0063, ADR-0037) — gói thành viên.
 * subscription_plans, plan_benefits, driver_subscriptions, subscription_periods.
 *
 * Module khác không đọc thẳng các bảng này; `billing` chỉ gọi hàm ở
 * `subscriptions/subscription-closure.ts` lúc đóng tài khoản.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { creditTransactions } from './billing.js';
import { tariffBandEnum } from './enums.js';
import { drivers, users } from './users.js';

const id = () => bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
const at = (name: string) => timestamp(name, { withTimezone: true });

/** Phiên bản gói, áp toàn mạng. draft → published → retired; đã mở bán thì trigger chặn sửa. */
export const subscriptionPlans = pgTable(
  'subscription_plans',
  {
    id: id(),
    planCode: text('plan_code').notNull(),
    versionNo: integer('version_no').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    billingPeriod: text('billing_period').$type<'monthly' | 'annual'>().notNull(),
    priceVnd: bigint('price_vnd', { mode: 'number' }).notNull(),
    status: text('status').$type<'draft' | 'published' | 'retired'>().notNull().default('draft'),
    createdBy: bigint('created_by', { mode: 'number' }).references(() => users.id),
    publishedBy: bigint('published_by', { mode: 'number' }).references(() => users.id),
    publishedAt: at('published_at'),
    retiredAt: at('retired_at'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('subscription_plans_code_version_key').on(t.planCode, t.versionNo),
    uniqueIndex('subscription_plans_one_published')
      .on(t.planCode)
      .where(sql`${t.status} = 'published'`),
    uniqueIndex('subscription_plans_one_draft')
      .on(t.planCode)
      .where(sql`${t.status} = 'draft'`),
    index('subscription_plans_created_by_idx').on(t.createdBy),
    index('subscription_plans_published_by_idx').on(t.publishedBy),
    check(
      'subscription_plans_code_check',
      sql`${t.planCode} ~ '^[A-Z0-9-]{3,30}$' AND ${t.versionNo} >= 1`,
    ),
    check(
      'subscription_plans_text_check',
      sql`char_length(${t.name}) BETWEEN 1 AND 80 AND (${t.description} IS NULL OR char_length(${t.description}) BETWEEN 1 AND 300)`,
    ),
    check('subscription_plans_period_check', sql`${t.billingPeriod} IN ('monthly', 'annual')`),
    check('subscription_plans_price_check', sql`${t.priceVnd} BETWEEN 1000 AND 5000000`),
    check(
      'subscription_plans_status_check',
      sql`(${t.status} = 'draft' AND ${t.publishedAt} IS NULL AND ${t.publishedBy} IS NULL AND ${t.retiredAt} IS NULL) OR (${t.status} = 'published' AND ${t.publishedAt} IS NOT NULL AND ${t.retiredAt} IS NULL) OR (${t.status} = 'retired' AND ${t.publishedAt} IS NOT NULL AND ${t.retiredAt} IS NOT NULL)`,
    ),
  ],
);

/** Quyền lợi của một phiên bản gói; chỉ ghi `value > 0`, thiếu dòng = 0. */
export const planBenefits = pgTable(
  'plan_benefits',
  {
    id: id(),
    planId: bigint('plan_id', { mode: 'number' })
      .notNull()
      .references(() => subscriptionPlans.id),
    kind: text('kind').$type<'energy_discount_pct' | 'extra_grace_min'>().notNull(),
    /** Chỉ có với `energy_discount_pct`. */
    band: tariffBandEnum('band'),
    value: integer('value').notNull(),
  },
  (t) => [
    unique('plan_benefits_plan_kind_band_key').on(t.planId, t.kind, t.band).nullsNotDistinct(),
    check(
      'plan_benefits_value_check',
      sql`CASE ${t.kind} WHEN 'energy_discount_pct' THEN ${t.band} IS NOT NULL AND ${t.value} BETWEEN 1 AND 50 WHEN 'extra_grace_min' THEN ${t.band} IS NULL AND ${t.value} BETWEEN 1 AND 120 ELSE false END`,
    ),
  ],
);

/** Gói của tài xế (STM-12). Mọi mốc giờ trừ `updated_at` do service ghi từ cùng một `now`. */
export const driverSubscriptions = pgTable(
  'driver_subscriptions',
  {
    id: id(),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    planId: bigint('plan_id', { mode: 'number' })
      .notNull()
      .references(() => subscriptionPlans.id),
    origin: text('origin').$type<'purchase' | 'switch'>().notNull(),
    status: text('status')
      .$type<'active' | 'cancel_scheduled' | 'expired'>()
      .notNull()
      .default('active'),
    startedAt: at('started_at').notNull(),
    /** Mốc neo tính kỳ theo lịch giờ VN (`subscription-period.ts`). */
    anchorAt: at('anchor_at').notNull(),
    anchorPeriodNo: integer('anchor_period_no').notNull().default(1),
    currentPeriodNo: integer('current_period_no').notNull().default(1),
    currentPeriodStart: at('current_period_start').notNull(),
    currentPeriodEnd: at('current_period_end').notNull(),
    /** Lúc vòng quét xét gói; NULL ⇔ expired. */
    nextAttemptAt: at('next_attempt_at'),
    renewalDeferredSince: at('renewal_deferred_since'),
    cancelledAt: at('cancelled_at'),
    endedAt: at('ended_at'),
    endReason: text('end_reason').$type<
      | 'cancelled'
      | 'term_ended'
      | 'insufficient_credit'
      | 'account_suspended'
      | 'account_closed'
      | 'switched'
    >(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('driver_subscriptions_driver_key_key').on(t.driverId, t.idempotencyKey),
    uniqueIndex('driver_subscriptions_one_open')
      .on(t.driverId)
      .where(sql`${t.status} <> 'expired'`),
    index('driver_subscriptions_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} <> 'expired'`),
    index('driver_subscriptions_plan_id_idx').on(t.planId),
    check('driver_subscriptions_origin_check', sql`${t.origin} IN ('purchase', 'switch')`),
    check('driver_subscriptions_key_check', sql`char_length(${t.idempotencyKey}) BETWEEN 8 AND 64`),
    check(
      'driver_subscriptions_period_check',
      sql`${t.currentPeriodEnd} > ${t.currentPeriodStart} AND ${t.anchorPeriodNo} >= 1 AND ${t.currentPeriodNo} >= ${t.anchorPeriodNo}`,
    ),
    check(
      'driver_subscriptions_status_check',
      sql`${t.status} IN ('active', 'cancel_scheduled', 'expired') AND (${t.status} <> 'active' OR ${t.cancelledAt} IS NULL) AND (${t.status} <> 'cancel_scheduled' OR ${t.cancelledAt} IS NOT NULL)`,
    ),
    check(
      'driver_subscriptions_end_reason_check',
      sql`${t.endReason} IN ('cancelled', 'term_ended', 'insufficient_credit', 'account_suspended', 'account_closed', 'switched')`,
    ),
    check(
      'driver_subscriptions_expired_check',
      sql`(${t.status} = 'expired') = (${t.endedAt} IS NOT NULL) AND (${t.status} = 'expired') = (${t.endReason} IS NOT NULL) AND (${t.status} = 'expired') = (${t.nextAttemptAt} IS NULL)`,
    ),
  ],
);

/** Mỗi lần thu phí gói một dòng: biên nhận và nguồn số liệu. `created_at` = lúc thu. */
export const subscriptionPeriods = pgTable(
  'subscription_periods',
  {
    id: id(),
    subscriptionId: bigint('subscription_id', { mode: 'number' })
      .notNull()
      .references(() => driverSubscriptions.id),
    periodNo: integer('period_no').notNull(),
    kind: text('kind').$type<'purchase' | 'renewal' | 'switch'>().notNull(),
    periodStart: at('period_start').notNull(),
    periodEnd: at('period_end').notNull(),
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    creditTransactionId: bigint('credit_transaction_id', { mode: 'number' })
      .notNull()
      .references(() => creditTransactions.id),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    unique('subscription_periods_sub_no_key').on(t.subscriptionId, t.periodNo),
    unique('subscription_periods_credit_transaction_id_key').on(t.creditTransactionId),
    index('subscription_periods_created_at_idx').on(t.createdAt),
    check(
      'subscription_periods_kind_check',
      sql`${t.kind} IN ('purchase', 'renewal', 'switch') AND (${t.kind} = 'renewal') = (${t.periodNo} > 1)`,
    ),
    check(
      'subscription_periods_values_check',
      sql`${t.periodNo} >= 1 AND ${t.amountVnd} > 0 AND ${t.periodEnd} > ${t.periodStart}`,
    ),
  ],
);
