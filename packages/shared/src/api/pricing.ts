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

// ---- T210c: named tariff plans ("Biểu giá") ------------------------------------------------

/** Derived from the plan's price rows: none · starts later · covers today · all past. */
export type TariffPlanState = 'draft' | 'upcoming' | 'in_use' | 'ended';

/** A row of GET …/tariff-plans: general fields only (no bands). */
export interface TariffPlan {
  id: string;
  name: string;
  /** default = the company default set by the Admin; site = one site's own price. */
  scope: 'default' | 'site';
  site_id: string | null;
  site_name: string | null;
  site_code: string | null;
  state: TariffPlanState;
  /** The range in force, else the next one, else the last one; null for a draft. */
  effective_from: string | null;
  effective_to: string | null;
  band_count: number;
  min_price_vnd: number;
  max_price_vnd: number;
  created_by: PersonRef;
  updated_by: PersonRef;
  created_at: string;
  updated_at: string;
  /** The caller may rename, edit, delete and activate it. */
  can_edit: boolean;
  /** It has priced at least one day: bands are fixed and it cannot be deleted. */
  locked: boolean;
}

export interface TariffPlanDetail extends TariffPlan {
  periods: TariffPeriod[];
  /** Every time it was put in use, by start date. */
  ranges: { effective_from: string; effective_to: string | null }[];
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
  q?: string;
  state?: '' | TariffPlanState;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

export interface TariffPlanCreate {
  name: string;
  /** Omitted / null: the company default (Admin). An Operator account: its own site. */
  site_id?: string | null;
  periods: TariffPeriod[];
}

export type TariffPlanPatch = Partial<Pick<TariffPlanCreate, 'name' | 'periods'>>;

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
