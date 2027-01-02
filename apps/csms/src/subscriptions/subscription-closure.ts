/**
 * Phần gói thành viên khi đóng tài khoản (T259). `billing/account-closure.service.ts` (tài xế tự đóng)
 * và `billing/admin-account-closure.ts` (Admin đóng) gọi hai hàm này; file không phụ thuộc module nào
 * của Nest nên không có vòng `billing` ↔ `subscriptions`.
 *
 * Ví của tài khoản do Admin đóng vẫn `active`: thiếu bước này thì vòng quét gia hạn sẽ trừ tiền người
 * đã đóng tài khoản.
 */
import {
  endSubscription,
  lapseReason,
  lockOpenSubscription,
  readOpenSubscription,
  type SubscriptionClient,
} from './subscription-rows.js';

/** Kết thúc gói ngay, không hoàn phí. Bên gọi đã khoá ví. Trả true khi có gói bị kết thúc. */
export async function endSubscriptionForClosure(
  c: SubscriptionClient,
  driverId: number | string,
  now: Date = new Date(),
): Promise<boolean> {
  const s = await lockOpenSubscription(c, driverId);
  if (!s) return false;
  await endSubscription(c, s, 'account_closed', now);
  return true;
}

export interface ClosureSubscription {
  planName: string;
  currentPeriodEnd: Date;
}

/** Gói sẽ mất nếu đóng tài khoản bây giờ (cho close-preview); không khoá. */
export async function closureSubscription(
  c: SubscriptionClient,
  driverId: number | string,
  now: Date = new Date(),
): Promise<ClosureSubscription | null> {
  const s = await readOpenSubscription(c, driverId);
  if (!s || lapseReason(s, now)) return null;
  return { planName: s.plan_name, currentPeriodEnd: s.current_period_end };
}
