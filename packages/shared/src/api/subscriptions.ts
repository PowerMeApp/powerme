/** T259 (FR-27, ADR-0037): membership plans. Driver API 0.42.0, Operator/Admin API 0.55.0. */

export type SubscriptionBillingPeriod = 'monthly' | 'annual';
export type SubscriptionPlanStatus = 'draft' | 'published' | 'retired';

export interface SubscriptionEnergyDiscount {
  off_peak: number;
  normal: number;
  peak: number;
}

export interface SubscriptionPlan {
  plan_id: string;
  plan_code: string;
  version_no: number;
  name: string;
  description: string | null;
  billing_period: SubscriptionBillingPeriod;
  price_vnd: number;
  benefits: { energy_discount_pct: SubscriptionEnergyDiscount; extra_grace_min: number };
}

export interface AdminSubscriptionPlan extends SubscriptionPlan {
  status: SubscriptionPlanStatus;
  /** Subscriptions of this version that have not expired, scheduled cancellations included. */
  active_subscribers: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  published_by: { id: string; full_name: string } | null;
  created_by: { id: string; full_name: string } | null;
  retired_at: string | null;
}

export interface AdminSubscriptionPlanPage {
  items: AdminSubscriptionPlan[];
  total: number;
  page: number;
  page_size: number;
}

/** PUT body: every field of a draft; code and billing period cannot change. */
export interface SubscriptionPlanUpdate {
  name: string;
  description: string | null;
  price_vnd: number;
  energy_discount_pct: SubscriptionEnergyDiscount;
  extra_grace_min: number;
}

export interface SubscriptionPlanCreate extends SubscriptionPlanUpdate {
  plan_code: string;
  billing_period: SubscriptionBillingPeriod;
}

export interface SubscriptionStats {
  from: string;
  to: string;
  now: { active: number; cancel_scheduled: number };
  period: {
    purchases: number;
    renewals: number;
    switches: number;
    expired: {
      cancelled: number;
      term_ended: number;
      insufficient_credit: number;
      account_suspended: number;
      account_closed: number;
    };
    revenue_vnd: number;
  };
  /** Versions with an open subscription or revenue in the period. */
  plans: {
    plan_id: string;
    plan_code: string;
    version_no: number;
    name: string;
    /** Status `active` only, so the sum equals `now.active`. */
    active: number;
    revenue_vnd: number;
  }[];
}
