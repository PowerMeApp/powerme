/**
 * Pricing & Promotions (UC-OPS-06/07, screen 24, FE-06) — types only, snake_case as on the wire.
 * Source: apps/csms/src/operator-api/operator-pricing.ts.
 */

/** BR-P02: three time-of-day bands (DB `tariff_band`). */
export type TariffBand = 'off_peak' | 'normal' | 'peak';

export interface TariffPeriod {
  band: TariffBand;
  /** HH:MM, local time (Asia/Ho_Chi_Minh). */
  time_start: string;
  /** HH:MM or 24:00 (end of day), exclusive. */
  time_end: string;
  price_per_kwh_vnd: number;
}

/** One schedule: periods covering the whole day from `effective_from`. */
export interface TariffSchedule {
  effective_from: string;
  effective_to: string | null;
  periods: TariffPeriod[];
}

/** GET /api/operator/v1/tariffs */
export interface TariffScheduleView {
  source?: 'site' | 'operator';
  current: TariffSchedule | null;
  upcoming: TariffSchedule[];
}

/** PUT /api/operator/v1/tariffs */
export interface TariffScheduleRequest {
  effective_from: string;
  periods: TariffPeriod[];
}

export type DiscountType = 'percent' | 'fixed_vnd';

export interface Promotion {
  id: string;
  promotion_code: string;
  discount_type: DiscountType;
  /** percent: 0–100; fixed_vnd: VND. */
  discount_value: number;
  valid_from: string;
  valid_to: string;
  /** valid_from ≤ now < valid_to */
  active: boolean;
  /** T210c: who created / last edited / ended it early; null before migration 0051. */
  created_by?: PersonRef;
  updated_by?: PersonRef;
  ended_by?: PersonRef;
}

/** T210c: a staff or Admin account named on a record. */
export type PersonRef = { id: string; full_name: string } | null;

export interface PromotionPage {
  items: Promotion[];
  total: number;
  page: number;
  page_size: number;
}

/**
 * Query of GET /api/admin/v1/operators/{id}/promotions (T210 review): filters and paging on the
 * server. `q` part of the code (accents, case ignored); `state` running | upcoming | ended;
 * `from` / `to` ISO instants, validity overlapping [from, to).
 */
export interface AdminPromotionQuery {
  operatorId: string;
  q?: string;
  state?: '' | 'running' | 'upcoming' | 'ended';
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface PromotionCreate {
  promotion_code: string;
  discount_type: DiscountType;
  discount_value: number;
  valid_from: string;
  valid_to: string;
}

/** The code never changes. */
export type PromotionPatch = Partial<Omit<PromotionCreate, 'promotion_code'>>;

// ---- T210c: price history ("Biểu giá") ---------------------------------------------------

/**
 * upcoming: starts later · in_use: covers today · ended: all past · replaced: a new price with the
 * same start date took its place before it started (it never priced a day).
 */
export type TariffPlanState = 'upcoming' | 'in_use' | 'ended' | 'replaced';

/** A row of GET …/tariff-plans: one price created from a date (no bands). Never edited or deleted. */
export interface TariffPlan {
  id: string;
  /** default = the company default set by the Admin; site = one site's own price. */
  scope: 'default' | 'site';
  site_id: string | null;
  site_name: string | null;
  site_code: string | null;
  state: TariffPlanState;
  /** First day (00:00 Vietnam time). */
  effective_from: string;
  /** Last day; null when no later price follows it, or when it was replaced. */
  effective_to: string | null;
  band_count: number;
  min_price_vnd: number;
  max_price_vnd: number;
  created_by: PersonRef;
  created_at: string;
  replaced_at: string | null;
  /** The price that replaced it; null when the site went back to the default from that day. */
  replaced_by: string | null;
}

export interface TariffPlanDetail extends TariffPlan {
  periods: TariffPeriod[];
}

export interface TariffPlanPage {
  items: TariffPlan[];
  total: number;
  page: number;
  page_size: number;
}

export interface TariffPlanQuery {
  scope?: '' | 'default' | 'site';
  site_id?: string;
  state?: '' | TariffPlanState;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface TariffPlanCreate {
  /** Omitted / null: the company default (Admin). An Operator account: its own site. */
  site_id?: string | null;
  /** Site: tomorrow at the earliest; default: today at the earliest (Vietnam time). */
  effective_from: string;
  periods: TariffPeriod[];
}

export interface TariffBoardScope {
  current: TariffPlanDetail | null;
  upcoming: TariffPlan[];
}

/** GET …/tariff-plans/current: what prices a site today, and the company default. */
export interface TariffBoard {
  site: TariffBoardScope | null;
  default: TariffBoardScope;
  /** site: its own price; operator: the company default; null: no price at all. */
  source: 'site' | 'operator' | null;
}
