/**
 * T257 — Pricing Lab (Admin): `POST /api/admin/v1/pricing-lab/simulations`,
 * `GET /api/admin/v1/competitor-prices`. Mọi số do CSMS tính; dashboard chỉ hiển thị. Giữ khớp
 * `apps/csms/src/operator-api/admin-pricing-lab.ts` và `sessions/pricing-lab.ts`.
 */

export type PricingLabBand = 'off_peak' | 'normal' | 'peak';
export type PricingLabVoltage = 'low' | 'medium';
export type PricingLabSkipReason = 'missing_timeline' | 'segments_inconsistent' | 'not_priceable';

export interface PricingLabPeriod {
  band: PricingLabBand;
  /** "HH:MM" giờ Việt Nam. */
  time_start: string;
  /** "HH:MM" hoặc "24:00", lớn hơn `time_start`. */
  time_end: string;
  /** Đã gồm VAT, số nguyên 0–100.000. */
  price_per_kwh_vnd: number;
  /** ISO 1 = thứ Hai … 7 = Chủ nhật; bỏ = cả tuần. */
  days?: number[];
}

export interface PricingLabSimulationRequest {
  /** Bỏ, null hoặc rỗng = mọi trạm; tối đa 200. */
  site_ids?: number[] | null;
  /** "YYYY-MM-DD" giờ Việt Nam, tối đa 90 ngày tính cả hai đầu. */
  from: string;
  to: string;
  /** 1–24 khung, phủ kín 7 × 24 giờ, không chồng. */
  periods: PricingLabPeriod[];
  assumptions?: {
    voltage?: PricingLabVoltage;
    /** Số nguyên 50–100, mặc định 95. */
    efficiency_percent?: number;
    /** 0 | 5 | 8 | 10, mặc định thuế suất đang áp. */
    vat_percent?: number;
  };
}

export interface PricingLabBranch {
  revenue_vnd: number;
  revenue_ex_vat_vnd: number;
  energy_cost_vnd: number;
  gross_margin_vnd: number;
  /** null khi `energy_wh` = 0. */
  gross_margin_per_kwh_vnd: number | null;
  avg_price_per_kwh_vnd: number | null;
}

export interface PricingLabBlock {
  energy_wh: number;
  /** Số lúc quyết toán, trước ưu đãi và trước khi kẹp theo số dư. */
  actual: PricingLabBranch;
  draft: PricingLabBranch;
  diff_revenue_vnd: number;
  diff_margin_vnd: number;
}

export interface PricingLabTotals extends PricingLabBlock {
  sessions: number;
  credit_capped_vnd: number;
  /** T259: ưu đãi gói + khuyến mãi; doanh thu và lãi gộp hai bên đều chưa trừ. */
  discounts_vnd: number;
}

export interface PricingLabBandBlock extends PricingLabBlock {
  band: PricingLabBand;
}

export interface PricingLabSiteBlock extends PricingLabTotals {
  site_id: string;
  site_name: string;
}

export interface PricingLabSimulation {
  range: { from: string; to: string; starts_at: string; ends_at: string };
  assumptions: {
    voltage: PricingLabVoltage;
    efficiency_percent: number;
    vat_percent: number;
    evn: {
      effective_from: string;
      basis: string;
      source_url: string;
      checked_at: string;
      prices_ex_vat_per_kwh_vnd: Record<PricingLabBand, number>;
    };
  };
  sessions_priced: number;
  skipped: { total: number; by_reason: Record<PricingLabSkipReason, number> };
  totals: PricingLabTotals;
  /** Chỉ các khung có trong nháp, thứ tự off_peak, normal, peak. */
  by_band: PricingLabBandBlock[];
  by_site: PricingLabSiteBlock[];
  notes: string[];
}

export interface CompetitorPrice {
  id: number;
  operator: string;
  country: string;
  tier: string;
  charger_type: string;
  item: 'energy' | 'idle';
  time_band: string;
  price: number;
  currency: string;
  unit: 'per_kwh' | 'per_minute' | 'per_session';
  price_vnd: number;
  /** null = nguồn không ghi rõ. */
  vat_included: boolean | null;
  source_url: string;
  source_date: string;
  check_date: string;
  confidence: 'high' | 'medium' | 'low';
  note: string | null;
  /** Quá 90 ngày kể từ `check_date`. */
  stale: boolean;
  /** `confidence` khác `low`. */
  usable_as_default: boolean;
}

export interface CompetitorPriceList {
  as_of: string;
  items: CompetitorPrice[];
}
