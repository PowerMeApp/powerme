/**
 * Dòng `driver_subscriptions`: khoá, cho hết hạn (T259). Hàm thuần nhận client của transaction bên gọi;
 * không import Nest hay service nào, để cả `billing/` (đóng tài khoản) dùng được mà không tạo vòng.
 *
 * Thứ tự khoá ở mọi đường ghi: `credit_accounts` → `driver_subscriptions` → `subscription_plans`.
 * Bên gọi phải khoá ví TRƯỚC khi gọi `lockOpenSubscription`.
 */
import type { PoolClient } from 'pg';
import type { BillingPeriod } from './subscription-period.js';
import {
  applySubscriptionEvent,
  type SubscriptionEndReason,
  type SubscriptionStatus,
} from './subscription-state-machine.js';

export type SubscriptionClient = Pick<PoolClient, 'query'>;

export interface SubscriptionRow {
  id: string;
  plan_id: string;
  status: SubscriptionStatus;
  anchor_at: Date;
  anchor_period_no: number;
  current_period_no: number;
  current_period_end: Date;
  next_attempt_at: Date | null;
  renewal_deferred_since: Date | null;
  plan_name: string;
  billing_period: BillingPeriod;
  /** Giá của đúng phiên bản tài xế đã mua. */
  price_vnd: string;
}

const SELECT = `SELECT s.id::text AS id, s.plan_id::text AS plan_id, s.status, s.anchor_at,
    s.anchor_period_no, s.current_period_no, s.current_period_end, s.next_attempt_at,
    s.renewal_deferred_since, p.name AS plan_name, p.billing_period, p.price_vnd::text AS price_vnd
  FROM driver_subscriptions s JOIN subscription_plans p ON p.id = s.plan_id`;

/** Gói chưa hết hạn của tài xế, đã khoá. */
export async function lockOpenSubscription(
  c: SubscriptionClient,
  driverId: number | string,
): Promise<SubscriptionRow | null> {
  const r = await c.query<SubscriptionRow>(
    `${SELECT} WHERE s.driver_id = $1 AND s.status <> 'expired' FOR UPDATE OF s`,
    [driverId],
  );
  return r.rows[0] ?? null;
}

/** Như trên nhưng chỉ đọc. */
export async function readOpenSubscription(
  c: SubscriptionClient,
  driverId: number | string,
): Promise<SubscriptionRow | null> {
  const r = await c.query<SubscriptionRow>(
    `${SELECT} WHERE s.driver_id = $1 AND s.status <> 'expired'`,
    [driverId],
  );
  return r.rows[0] ?? null;
}

/**
 * Kỳ đã trả đã qua mà gói không tự gia hạn (gói năm, đã hẹn huỷ): coi như không còn gói dù vòng quét
 * chưa chạy tới. Trả lý do hết hạn, hoặc null khi gói còn hiệu lực / đang chờ gia hạn.
 */
export function lapseReason(
  s: Pick<SubscriptionRow, 'status' | 'billing_period' | 'current_period_end'>,
  now: Date,
): SubscriptionEndReason | null {
  if (s.current_period_end.getTime() > now.getTime()) return null;
  if (s.status === 'cancel_scheduled') return 'cancelled';
  return s.billing_period === 'annual' ? 'term_ended' : null;
}

/** Cho gói hết hạn. Dòng phải đang được khoá. */
export async function endSubscription(
  c: SubscriptionClient,
  s: Pick<SubscriptionRow, 'id' | 'status'>,
  reason: SubscriptionEndReason,
  now: Date,
): Promise<void> {
  const to = applySubscriptionEvent(s.status, reason === 'switched' ? 'SWITCH' : 'EXPIRE');
  await c.query(
    `UPDATE driver_subscriptions SET status = $2, ended_at = $3, end_reason = $4,
       next_attempt_at = NULL, updated_at = now() WHERE id = $1`,
    [s.id, to, now, reason],
  );
}
