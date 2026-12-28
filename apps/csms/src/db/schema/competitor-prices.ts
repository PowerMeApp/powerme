/**
 * T257 — giá đối thủ tham khảo cho Pricing Lab (migration 0062). Chỉ để tham khảo khi Admin đặt giá
 * nháp; không cột nào nối vào tính tiền. Khớp từng cột với `drizzle/0062_competitor-price-refs.sql`.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';

export const competitorPriceRefs = pgTable(
  'competitor_price_refs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    operator: varchar('operator', { length: 100 }).notNull(),
    country: char('country', { length: 2 }).notNull(),
    tier: varchar('tier', { length: 100 }).notNull(),
    chargerType: varchar('charger_type', { length: 50 }).notNull(),
    item: varchar('item', { length: 16 }).notNull(),
    timeBand: varchar('time_band', { length: 100 }).notNull(),
    price: numeric('price', { precision: 14, scale: 4 }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    unit: varchar('unit', { length: 16 }).notNull(),
    priceVnd: bigint('price_vnd', { mode: 'number' }).notNull(),
    /** NULL = nguồn không ghi rõ. */
    vatIncluded: boolean('vat_included'),
    sourceUrl: varchar('source_url', { length: 500 }).notNull(),
    /** YYYY-MM-DD hoặc YYYY-MM. */
    sourceDate: text('source_date').notNull(),
    checkDate: date('check_date').notNull(),
    confidence: varchar('confidence', { length: 8 }).notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('competitor_price_refs_item_check', sql`${t.item} IN ('energy', 'idle')`),
    check(
      'competitor_price_refs_unit_check',
      sql`${t.unit} IN ('per_kwh', 'per_minute', 'per_session')`,
    ),
    check(
      'competitor_price_refs_confidence_check',
      sql`${t.confidence} IN ('high', 'medium', 'low')`,
    ),
    check('competitor_price_refs_country_check', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check('competitor_price_refs_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'competitor_price_refs_source_date_check',
      sql`${t.sourceDate} ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$'`,
    ),
    check('competitor_price_refs_source_url_check', sql`${t.sourceUrl} ~ '^https://'`),
    check('competitor_price_refs_price_check', sql`${t.price} >= 0 AND ${t.priceVnd} >= 0`),
    unique('competitor_price_refs_key').on(
      t.operator,
      t.country,
      t.tier,
      t.chargerType,
      t.item,
      t.timeBand,
    ),
  ],
);
