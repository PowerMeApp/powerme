/**
 * Module chủ: `tariffs` (WP5).
 * tariff_versions, idle_fee_steps, tariff_periods, promotions, session_tariff_segments,
 * session_tariff_snapshots.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { creditTransactions } from './billing.js';
import { discountTypeEnum, tariffBandEnum } from './enums.js';
import { sessions } from './sessions.js';
import { operators, regions, sites } from './stations.js';
import { users } from './users.js';

/** Khung giờ của một biểu giá như người dùng nhập (T210c). */
export interface TariffPlanPeriod {
  band: 'off_peak' | 'normal' | 'peak';
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: number;
}

/**
 * T253 (0056, trước là `tariff_plans` 0052): phiên bản biểu giá. Phạm vi: `siteId` (giá riêng của
 * trạm), `regionId` (giá khu vực), cả hai NULL = giá chung. draft → published → retired; bản đã công
 * bố không sửa được (trigger `tariff_version_immutable`, BR-P65), chỉ được đánh dấu bị thay
 * (`replacedAt`). Ngày kết thúc suy từ `tariff_periods.tariff_version_id`. Biểu phí chiếm chỗ
 * (BR-P67) theo phiên bản: `idleGraceMin`, `idleCapVnd` (0 = không thu), `idleOnAc`, `idleFeeSteps`.
 */
export const tariffVersions = pgTable(
  'tariff_versions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    operatorId: bigint('operator_id', { mode: 'number' })
      .notNull()
      .references(() => operators.id, { onDelete: 'cascade' }),
    siteId: bigint('site_id', { mode: 'number' }).references(() => sites.id),
    regionId: bigint('region_id', { mode: 'number' }).references(() => regions.id),
    versionNo: integer('version_no').notNull(),
    status: text('status').$type<'draft' | 'published' | 'retired'>().notNull().default('draft'),
    periods: jsonb('periods').$type<TariffPlanPeriod[]>().notNull(),
    effectiveFrom: date('effective_from').notNull(),
    /** Chưa dùng: quyết toán chưa tính phí phiên, không đưa ra API. */
    sessionFeeVnd: bigint('session_fee_vnd', { mode: 'number' }).notNull().default(0),
    idleGraceMin: integer('idle_grace_min').notNull().default(10),
    idleCapVnd: bigint('idle_cap_vnd', { mode: 'number' }).notNull().default(1_000_000),
    idleOnAc: boolean('idle_on_ac').notNull().default(true),
    replacedAt: timestamp('replaced_at', { withTimezone: true }),
    replacedBy: bigint('replaced_by', { mode: 'number' }).references(
      (): AnyPgColumn => tariffVersions.id,
    ),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedBy: bigint('published_by', { mode: 'number' }).references(() => users.id),
    createdBy: bigint('created_by', { mode: 'number' }).references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('tariff_versions_scope_idx').on(t.operatorId, t.siteId, t.effectiveFrom),
    index('tariff_versions_site_id_idx').on(t.siteId),
    index('tariff_versions_region_id_idx').on(t.regionId),
    index('tariff_versions_replaced_by_idx').on(t.replacedBy),
    index('tariff_versions_published_by_idx').on(t.publishedBy),
    index('tariff_versions_created_by_idx').on(t.createdBy),
    unique('tariff_versions_version_key')
      .on(t.operatorId, t.regionId, t.siteId, t.versionNo)
      .nullsNotDistinct(),
    check(
      'tariff_versions_periods_check',
      sql`jsonb_typeof(${t.periods}) = 'array' AND jsonb_array_length(${t.periods}) BETWEEN 1 AND 24`,
    ),
    check(
      'tariff_versions_replaced_check',
      sql`${t.replacedBy} IS NULL OR ${t.replacedAt} IS NOT NULL`,
    ),
    check(
      'tariff_versions_scope_check',
      sql`NOT (${t.siteId} IS NOT NULL AND ${t.regionId} IS NOT NULL)`,
    ),
    check(
      'tariff_versions_status_check',
      sql`${t.status} IN ('draft', 'published', 'retired') AND (${t.status} = 'retired') = (${t.replacedAt} IS NOT NULL)`,
    ),
    check(
      'tariff_versions_amounts_check',
      sql`${t.sessionFeeVnd} >= 0 AND ${t.idleGraceMin} >= 0 AND ${t.idleCapVnd} >= 0`,
    ),
  ],
);

/** T253 (0056): bậc phí chiếm chỗ của một phiên bản giá; `toMinute` NULL = không giới hạn. */
export const idleFeeSteps = pgTable(
  'idle_fee_steps',
  {
    tariffVersionId: bigint('tariff_version_id', { mode: 'number' })
      .notNull()
      .references(() => tariffVersions.id, { onDelete: 'cascade' }),
    fromMinute: integer('from_minute').notNull(),
    toMinute: integer('to_minute'),
    vndPerMinute: bigint('vnd_per_minute', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'idle_fee_steps_pkey', columns: [t.tariffVersionId, t.fromMinute] }),
    check(
      'idle_fee_steps_values_check',
      sql`${t.fromMinute} >= 0 AND ${t.vndPerMinute} >= 0 AND (${t.toMinute} IS NULL OR ${t.toMinute} >= ${t.fromMinute})`,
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
    /** Phiên bản sinh ra dòng này (0052 `plan_id`, đổi tên ở 0056). */
    tariffVersionId: bigint('tariff_version_id', { mode: 'number' }).references(
      () => tariffVersions.id,
    ),
    /** T253 (0056): giá của khu vực; không có cùng lúc với `siteId`. */
    regionId: bigint('region_id', { mode: 'number' }).references(() => regions.id),
    /** T253 (0056, BR-P66): thứ áp dụng, ISO 1 = thứ Hai … 7 = Chủ nhật. */
    days: smallint('days')
      .array()
      .notNull()
      .default(sql`'{1,2,3,4,5,6,7}'`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('tariff_periods_site_id_idx').on(t.siteId),
    index('tariff_periods_tariff_version_id_idx').on(t.tariffVersionId),
    index('tariff_periods_region_id_idx').on(t.regionId),
    unique('tariff_periods_operator_band_range_key')
      .on(
        t.operatorId,
        t.siteId,
        t.regionId,
        t.band,
        t.timeStart,
        t.timeEnd,
        t.effectiveFrom,
        t.days,
      )
      .nullsNotDistinct(),
    check('tariff_periods_price_check', sql`${t.pricePerKwhVnd} >= 0`),
    check(
      'tariff_periods_days_check',
      sql`cardinality(${t.days}) BETWEEN 1 AND 7 AND ${t.days} <@ '{1,2,3,4,5,6,7}'::smallint[]`,
    ),
    check(
      'tariff_periods_scope_check',
      sql`NOT (${t.siteId} IS NOT NULL AND ${t.regionId} IS NOT NULL)`,
    ),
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

/**
 * T253 (0056, BR-P65): phiên bản giá áp cho phiên, chọn lúc StartTransaction. Không có dòng = không
 * thu phí chiếm chỗ. `idleMinutes` / `idleFeeVnd` NULL = chưa tính (T253 phần C).
 */
export const sessionTariffSnapshots = pgTable(
  'session_tariff_snapshots',
  {
    sessionId: bigint('session_id', { mode: 'number' })
      .primaryKey()
      .references(() => sessions.id, { onDelete: 'restrict' }),
    tariffVersionId: bigint('tariff_version_id', { mode: 'number' })
      .notNull()
      .references(() => tariffVersions.id),
    idleMinutes: integer('idle_minutes'),
    idleFeeVnd: bigint('idle_fee_vnd', { mode: 'number' }),
    /** T253 phần C (0057): lúc ngừng cấp điện (giờ CSMS nhận); bắt đầu đếm phút chiếm chỗ. */
    deliveryEndedAt: timestamp('delivery_ended_at', { withTimezone: true }),
    /** T253 phần C (0057): lúc dừng đếm (giờ CSMS nhận). */
    idleEndedAt: timestamp('idle_ended_at', { withTimezone: true }),
    /** T253 phần C (0057): lý do dừng đếm / không thu (`idle-window.ts`), hoặc `before_rollout`. */
    idleEndReason: text('idle_end_reason', {
      enum: [
        'not_charged',
        'offline_stop',
        'fault',
        'released',
        'disconnected',
        'next_session',
        'cap',
        'timeout',
        'account_closed',
        'before_rollout',
      ],
    }),
    /** T253 phần C (0057): dòng sổ cái `idle_fee`; có ⇔ `idle_fee_vnd > 0`. */
    idleDebitId: bigint('idle_debit_id', { mode: 'number' }).references(
      () => creditTransactions.id,
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('session_tariff_snapshots_tariff_version_id_idx').on(t.tariffVersionId),
    check(
      'session_tariff_snapshots_idle_check',
      sql`(${t.idleMinutes} IS NULL OR ${t.idleMinutes} >= 0) AND (${t.idleFeeVnd} IS NULL OR ${t.idleFeeVnd} >= 0)`,
    ),
    // T253 phần C (0057).
    index('session_tariff_snapshots_idle_pending_idx')
      .on(t.sessionId)
      .where(sql`${t.idleFeeVnd} IS NULL`),
    unique('session_tariff_snapshots_idle_debit_id_key').on(t.idleDebitId),
    check(
      'session_tariff_snapshots_idle_reason_check',
      sql`${t.idleEndReason} IN ('not_charged','offline_stop','fault','released','disconnected','next_session','cap','timeout','account_closed','before_rollout')`,
    ),
    check(
      'session_tariff_snapshots_idle_result_check',
      sql`(${t.idleMinutes} IS NULL AND ${t.idleFeeVnd} IS NULL AND ${t.idleEndReason} IS NULL AND ${t.deliveryEndedAt} IS NULL AND ${t.idleEndedAt} IS NULL) OR (${t.idleMinutes} IS NOT NULL AND ${t.idleFeeVnd} IS NOT NULL AND ${t.idleEndReason} IS NOT NULL AND ${t.deliveryEndedAt} IS NOT NULL AND ${t.idleEndedAt} IS NOT NULL)`,
    ),
    check(
      'session_tariff_snapshots_idle_debit_check',
      sql`(coalesce(${t.idleFeeVnd}, 0) > 0) = (${t.idleDebitId} IS NOT NULL)`,
    ),
  ],
);
