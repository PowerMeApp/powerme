/**
 * Module chủ: `tariffs` (WP5).
 * tariff_plans, tariff_periods, promotions, session_tariff_segments.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  date,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { discountTypeEnum, tariffBandEnum } from './enums.js';
import { sessions } from './sessions.js';
import { operators, sites } from './stations.js';
import { users } from './users.js';

/** Khung giờ của một biểu giá như người dùng nhập (T210c). */
export interface TariffPlanPeriod {
  band: 'off_peak' | 'normal' | 'peak';
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: number;
}

/**
 * T210c (0052): lịch sử biểu giá, chỉ thêm. `siteId` NULL = biểu giá chung (Admin), có = giá riêng
 * của trạm (Operator). Mỗi lần tạo giá mới là một dòng, không sửa / xoá / dùng lại. Ngày kết thúc
 * và trạng thái suy ra từ `tariff_periods.plan_id`; `replacedAt` = bị thay trước khi bắt đầu.
 */
export const tariffPlans = pgTable(
  'tariff_plans',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    operatorId: bigint('operator_id', { mode: 'number' })
      .notNull()
      .references(() => operators.id, { onDelete: 'cascade' }),
    siteId: bigint('site_id', { mode: 'number' }).references(() => sites.id),
    periods: jsonb('periods').$type<TariffPlanPeriod[]>().notNull(),
    effectiveFrom: date('effective_from').notNull(),
    replacedAt: timestamp('replaced_at', { withTimezone: true }),
    replacedBy: bigint('replaced_by', { mode: 'number' }).references(
      (): AnyPgColumn => tariffPlans.id,
    ),
    createdBy: bigint('created_by', { mode: 'number' }).references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('tariff_plans_scope_idx').on(t.operatorId, t.siteId, t.effectiveFrom),
    index('tariff_plans_site_id_idx').on(t.siteId),
    index('tariff_plans_replaced_by_idx').on(t.replacedBy),
    index('tariff_plans_created_by_idx').on(t.createdBy),
    check(
      'tariff_plans_periods_check',
      sql`jsonb_typeof(${t.periods}) = 'array' AND jsonb_array_length(${t.periods}) BETWEEN 1 AND 24`,
    ),
    check(
      'tariff_plans_replaced_check',
      sql`${t.replacedBy} IS NULL OR ${t.replacedAt} IS NOT NULL`,
    ),
  ],
);

/** Khung giá theo giờ trong ngày của một operator. Giá VND/kWh integer (ADR-0009). */
export const tariffPeriods = pgTable(
  'tariff_periods',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    operatorId: bigint('operator_id', { mode: 'number' })
      .notNull()
      .references(() => operators.id, { onDelete: 'cascade' }),
    siteId: bigint('site_id', { mode: 'number' }).references(() => sites.id),
    band: tariffBandEnum('band').notNull(),
    /** Giờ địa phương Asia/Ho_Chi_Minh; khung qua nửa đêm thì tách thành hai dòng. */
    timeStart: time('time_start').notNull(),
    timeEnd: time('time_end').notNull(),
    pricePerKwhVnd: bigint('price_per_kwh_vnd', { mode: 'number' }).notNull(),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    /** T210c (0052): biểu giá sinh ra dòng này khi được đặt làm đang dùng. */
    planId: bigint('plan_id', { mode: 'number' }).references(() => tariffPlans.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('tariff_periods_site_id_idx').on(t.siteId),
    index('tariff_periods_plan_id_idx').on(t.planId),
    unique('tariff_periods_operator_band_range_key')
      .on(t.operatorId, t.siteId, t.band, t.timeStart, t.timeEnd, t.effectiveFrom)
      .nullsNotDistinct(),
    check('tariff_periods_price_check', sql`${t.pricePerKwhVnd} >= 0`),
    check(
      'tariff_periods_effective_check',
      sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`,
    ),
  ],
);

export const promotions = pgTable(
  'promotions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    promotionCode: varchar('promotion_code', { length: 20 }).notNull(),
    operatorId: bigint('operator_id', { mode: 'number' })
      .notNull()
      .references(() => operators.id),
    discountType: discountTypeEnum('discount_type').notNull(),
    /** percent: 0..100 · fixed_vnd: số VND integer. */
    discountValue: bigint('discount_value', { mode: 'number' }).notNull(),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
    validTo: timestamp('valid_to', { withTimezone: true }).notNull(),
    /** T210c (0052): người tạo / sửa lần cuối / kết thúc sớm; NULL = trước 0052 hoặc không có. */
    createdBy: bigint('created_by', { mode: 'number' }).references(() => users.id),
    updatedBy: bigint('updated_by', { mode: 'number' }).references(() => users.id),
    endedBy: bigint('ended_by', { mode: 'number' }).references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('promotions_promotion_code_key').on(t.promotionCode),
    index('promotions_operator_id_idx').on(t.operatorId),
    index('promotions_created_by_idx').on(t.createdBy),
    index('promotions_updated_by_idx').on(t.updatedBy),
    index('promotions_ended_by_idx').on(t.endedBy),
    check(
      'promotions_discount_value_check',
      sql`${t.discountValue} >= 0 AND (${t.discountType} <> 'percent' OR ${t.discountValue} <= 100)`,
    ),
    check('promotions_valid_check', sql`${t.validTo} > ${t.validFrom}`),
  ],
);

/** Phiên cắt theo khung giá: một phiên qua nhiều khung giờ thì có nhiều segment. */
export const sessionTariffSegments = pgTable(
  'session_tariff_segments',
  {
    sessionId: bigint('session_id', { mode: 'number' })
      .notNull()
      .references(() => sessions.id, { onDelete: 'restrict' }),
    tariffPeriodId: bigint('tariff_period_id', { mode: 'number' })
      .notNull()
      .references(() => tariffPeriods.id),
    segmentStart: timestamp('segment_start', { withTimezone: true }).notNull(),
    segmentEnd: timestamp('segment_end', { withTimezone: true }).notNull(),
    energyWh: bigint('energy_wh', { mode: 'number' }).notNull(),
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    exactAmountMilliVnd: numeric('exact_amount_milli_vnd', { precision: 40, scale: 0 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'session_tariff_segments_pkey',
      columns: [t.sessionId, t.tariffPeriodId, t.segmentStart],
    }),
    index('session_tariff_segments_tariff_period_id_idx').on(t.tariffPeriodId),
    check('session_tariff_segments_range_check', sql`${t.segmentEnd} >= ${t.segmentStart}`),
    check('session_tariff_segments_nonneg_check', sql`${t.energyWh} >= 0 AND ${t.amountVnd} >= 0`),
  ],
);
