/** Lỗi nghiệp vụ của gói thành viên (T259). Route đổi `code` sang HTTP theo hợp đồng API. */
export type SubscriptionRejectCode =
  | 'insufficient_credit'
  | 'subscription_exists'
  | 'annual_term_active'
  | 'switch_not_allowed'
  | 'idempotency_conflict'
  | 'account_closed'
  | 'account_locked'
  | 'plan_not_available'
  | 'subscription_not_found';

export class SubscriptionRejected extends Error {
  constructor(
    readonly code: SubscriptionRejectCode,
    /** Chỉ với `insufficient_credit`. */
    readonly funds?: { missingVnd: number; rfidUnresolved: boolean },
  ) {
    super(`subscription_rejected: ${code}`);
    this.name = 'SubscriptionRejected';
  }
}

export type PlanRejectCode =
  | 'not_found'
  | 'subscription_plan_immutable'
  | 'plan_not_published'
  | 'plan_draft_exists'
  | 'plan_period_mismatch';

export class PlanRejected extends Error {
  constructor(readonly code: PlanRejectCode) {
    super(`subscription_plan_rejected: ${code}`);
    this.name = 'PlanRejected';
  }
}
