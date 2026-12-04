/**
 * CreditAdjustmentStateMachine — điều chỉnh credit thủ công của Admin (`credit_adjustments.status`,
 * T233), lớp THUẦN (không DB, không Nest), cùng mẫu với RefundStateMachine (STM-10).
 *
 * Vì sao tồn tại: luật chung T220–T238 "mỗi chuyển trạng thái đi qua một hàm state machine, chuyển
 * cấm → 409". CreditAdjustmentService chỉ gọi `initial()` / `apply()` rồi ghi kết quả xuống DB.
 * Chưa có diagram (giống T151); số `no` dùng trong test và `billing/CLAUDE.md`:
 *   #1 ● → applied            |amount| ≤ ngưỡng: ghi sổ ngay
 *   #2 ● → pending_approval   |amount| > ngưỡng: chờ Admin khác duyệt, chưa ghi sổ
 *   #3 pending_approval → applied   APPROVE (Admin khác người tạo; service kiểm, không nằm ở đây)
 *   #4 pending_approval → rejected  REJECT (kể cả người tạo = huỷ yêu cầu của mình, Khang 04/12)
 * `applied` và `rejected` là trạng thái cuối. Bộ 3 × 2 = 6 cặp: 2 được nhận · 4 ném InvalidTransition.
 */
import { InvalidTransition } from './invalid-transition.js';

export const CREDIT_ADJUSTMENT_STATUSES = ['pending_approval', 'applied', 'rejected'] as const;
export type CreditAdjustmentStatus = (typeof CREDIT_ADJUSTMENT_STATUSES)[number];

export const CREDIT_ADJUSTMENT_EVENTS = ['APPROVE', 'REJECT'] as const;
export type CreditAdjustmentEvent = (typeof CREDIT_ADJUSTMENT_EVENTS)[number];

export interface CreditAdjustmentTransition {
  no: string;
  from: CreditAdjustmentStatus;
  event: CreditAdjustmentEvent;
  to: CreditAdjustmentStatus;
}

export const CREDIT_ADJUSTMENT_TRANSITIONS: readonly CreditAdjustmentTransition[] = [
  { no: '#3', from: 'pending_approval', event: 'APPROVE', to: 'applied' },
  { no: '#4', from: 'pending_approval', event: 'REJECT', to: 'rejected' },
];

export interface CreditAdjustmentStep {
  to: CreditAdjustmentStatus;
  no: string;
}

export class CreditAdjustmentStateMachine {
  /** #1 / #2: trạng thái lúc tạo. */
  initial(requiresApproval: boolean): CreditAdjustmentStep {
    return requiresApproval ? { to: 'pending_approval', no: '#2' } : { to: 'applied', no: '#1' };
  }

  apply(from: CreditAdjustmentStatus, event: CreditAdjustmentEvent): CreditAdjustmentStep {
    const t = CREDIT_ADJUSTMENT_TRANSITIONS.find((x) => x.from === from && x.event === event);
    if (!t) throw new InvalidTransition('CA', from, event);
    return { to: t.to, no: t.no };
  }
}

/** |amount| vượt ngưỡng (so sánh nghiêm ngặt: đúng bằng ngưỡng vẫn ghi ngay). */
export function requiresApproval(amountVnd: number, thresholdVnd: number): boolean {
  return Math.abs(amountVnd) > thresholdVnd;
}
