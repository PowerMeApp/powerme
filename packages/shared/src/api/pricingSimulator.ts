/**
 * T234 — Price Simulator (Admin): `GET /api/admin/v1/pricing/templates`,
 * `POST /api/admin/v1/pricing/simulate`. Mọi số tiền do CSMS tính (cùng đường quyết toán); dashboard
 * chỉ hiển thị. Thời điểm là chuỗi ISO 8601.
 */

export type PricingTemplateDays = 'all' | 'weekday' | 'weekend';
export type PricingTemplateRegion = 'VN' | 'CN' | 'US' | 'EU';

export interface PricingTemplateBand {
  label: string;
  /** "HH:MM" theo giờ Việt Nam (chốt T234); `end` có thể là "24:00" hoặc nhỏ hơn `start` (vắt ngày). */
  start: string;
  end: string;
  price_per_kwh_vnd: number;
  /** Giá gốc trước quy đổi, vd. "1,20 CNY/kWh". */
  original?: string;
  days: PricingTemplateDays;
}

export interface PricingTemplate {
  id: string;
  name: string;
  region: PricingTemplateRegion;
  /** Link nguồn công khai (tham khảo). */
  source: string;
  note?: string;
  /** Chỉ để hiển thị: band luôn tính theo giờ Việt Nam. */
  timezone: string;
  per_minute_vnd?: number;
  bands: PricingTemplateBand[];
}

export interface PricingFx {
  as_of: string;
  CNY: number;
  USD: number;
  EUR: number;
  note: string;
}

export interface PricingTemplatesResponse {
  fx: PricingFx;
  templates: PricingTemplate[];
}

/** Id mẫu, hoặc bảng giá thật của một trạm. */
export type SimulateTariffRef = string | { site: number };

export type SimulateSource =
  { session_id: number } | { profile: { start: string; end: string; energy_wh: number } };

export interface SimulatePricingRequest {
  source: SimulateSource;
  /** 1–8 phần tử, không trùng. */
  tariffs: SimulateTariffRef[];
}

export interface SimulatedSegment {
  /** Label band của mẫu, hoặc `tariff_periods.band` khi là trạm. */
  label: string;
  from: string;
  to: string;
  energy_wh: number;
  price_per_kwh_vnd: number;
  /** round_half_up(Wh × giá / 1000) — làm tròn riêng từng dòng. */
  amount_vnd: number;
}

export interface SimulatedTariffResult {
  tariff: { kind: 'template' | 'site'; id: string; name: string };
  segments: SimulatedSegment[];
  /** Tiền điện cả phiên, làm tròn một lần (BR-P45). */
  energy_total_vnd: number;
  /** energy_total_vnd − Σ segments[].amount_vnd. */
  rounding_vnd: number;
  /** round(số phút thực × per_minute_vnd); 0 khi mẫu không có phí theo phút. */
  time_fee_vnd: number;
  /** energy_total_vnd + time_fee_vnd. */
  total_vnd: number;
  /** Chỉ khi nguồn là phiên: charging_statements.amount_vnd. */
  actual_billed_vnd?: number;
  /** total_vnd − actual_billed_vnd. */
  diff_vnd?: number;
  /** Phiên bị kẹp vì hết credit: diff ≠ 0 kể cả với bảng giá thật của trạm. */
  credit_capped_vnd?: number;
  /** T259: ưu đãi gói + khuyến mãi đã trừ của phiên; các mức giá giả lập chưa trừ ưu đãi. */
  discounts_vnd?: number;
}

export type SimulatedSourceInfo =
  | {
      kind: 'session';
      session_id: number;
      site_id: string;
      /** Trục giờ tính giá của quyết toán (đã cộng độ lệch đồng hồ nếu có). */
      start: string;
      end: string;
      energy_wh: number;
      pricing_clock: 'cp' | 'cp_offset' | 'csms';
    }
  | { kind: 'profile'; start: string; end: string; energy_wh: number };

export interface SimulatePricingResponse {
  source: SimulatedSourceInfo;
  results: SimulatedTariffResult[];
}
