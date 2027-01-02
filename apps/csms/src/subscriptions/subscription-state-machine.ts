/**
 * SubscriptionStateMachine (STM-12, T259) — trạng thái gói của tài xế (`driver_subscriptions.status`),
 * lớp THUẦN (không DB, không Nest), cùng mẫu với các máy ở `billing/*-state-machine.ts`.
 *
 *   #1 ● → active                    mua hoặc đổi, tiền đã trừ trong cùng transaction
 *   #2 active → active               RENEW: gói tháng tới hạn, đủ tiền khả dụng
 *   #3 active → cancel_scheduled     CANCEL: hiệu lực cuối kỳ
 *   #4 active → expired              EXPIRE: hết kỳ năm, thiếu tiền, tài khoản khoá / đóng
 *   #5 cancel_scheduled → expired    EXPIRE: hết kỳ đã trả, tài khoản khoá / đóng
 *   #6 active → expired              SWITCH: đổi sang gói năm
 *   #7 cancel_scheduled → expired    SWITCH
 * `expired` là trạng thái cuối. Không có `pending_payment`: trừ ví ngay khi mua (ADR-0037).
 */
import { InvalidTransition } from '../billing/invalid-transition.js';

export const SUBSCRIPTION_STATUSES = ['active', 'cancel_scheduled', 'expired'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_EVENTS = ['RENEW', 'CANCEL', 'EXPIRE', 'SWITCH'] as const;
export type SubscriptionEvent = (typeof SUBSCRIPTION_EVENTS)[number];

export type SubscriptionEndReason =
  | 'cancelled'
  | 'term_ended'
  | 'insufficient_credit'
  | 'account_suspended'
  | 'account_closed'
  | 'switched';

const TRANSITIONS: Record<
  SubscriptionStatus,
  Partial<Record<SubscriptionEvent, SubscriptionStatus>>
> = {
  active: { RENEW: 'active', CANCEL: 'cancel_scheduled', EXPIRE: 'expired', SWITCH: 'expired' },
  cancel_scheduled: { EXPIRE: 'expired', SWITCH: 'expired' },
  expired: {},
};

/** Trạng thái đích. @throws InvalidTransition */
export function applySubscriptionEvent(
  from: SubscriptionStatus,
  event: SubscriptionEvent,
): SubscriptionStatus {
  const to = TRANSITIONS[from][event];
  if (!to) throw new InvalidTransition('STM-12', from, event);
  return to;
}
