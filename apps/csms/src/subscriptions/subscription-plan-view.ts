/**
 * JSON của một gói (hợp đồng T259, `Plan`), dùng chung cho Driver API và Admin API. Giữ khớp
 * `packages/shared/src/api/subscriptions.ts` (CSMS không import gói shared: image Docker chỉ build
 * `apps/csms/src`).
 */
import type { BillingPeriod } from './subscription-period.js';

export interface PlanBenefits {
  energy_discount_pct: { off_peak: number; normal: number; peak: number };
  extra_grace_min: number;
}

export interface PlanBody {
  plan_id: string;
  plan_code: string;
  version_no: number;
  name: string;
  description: string | null;
  billing_period: BillingPeriod;
  price_vnd: number;
  benefits: PlanBenefits;
}

export interface PlanRow extends Omit<PlanBody, 'price_vnd' | 'benefits'> {
  price_vnd: string;
  /** Khoá là khung giờ hoặc `extra_grace_min`. */
  benefits: Record<string, number>;
}

/** Cột của `subscription_plans p`. */
export const PLAN_COLUMNS = `p.id::text AS plan_id, p.plan_code, p.version_no, p.name, p.description,
  p.billing_period, p.price_vnd::text AS price_vnd,
  (SELECT coalesce(jsonb_object_agg(coalesce(b.band::text, b.kind), b.value), '{}'::jsonb)
   FROM plan_benefits b WHERE b.plan_id = p.id) AS benefits`;

export function planBody(r: PlanRow): PlanBody {
  return {
    plan_id: r.plan_id,
    plan_code: r.plan_code,
    version_no: r.version_no,
    name: r.name,
    description: r.description,
    billing_period: r.billing_period,
    price_vnd: Number(r.price_vnd),
    benefits: {
      energy_discount_pct: {
        off_peak: r.benefits['off_peak'] ?? 0,
        normal: r.benefits['normal'] ?? 0,
        peak: r.benefits['peak'] ?? 0,
      },
      extra_grace_min: r.benefits['extra_grace_min'] ?? 0,
    },
  };
}
