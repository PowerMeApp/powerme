/**
 * T233 manual credit adjustments: labels, form rules (the same as the CSMS,
 * `admin-credit-adjustments.ts`) and error text. Who may approve is the CSMS's call: a 409 shows
 * its reason here, the screen does not hide buttons.
 */
import { z } from 'zod';
import type { CreditAdjustmentStatus, ManualAdjustmentReason } from '@powerme/shared';
import type { ApiError } from '../../core/api/api';
import { billingError } from '../billing/format';

export const MANUAL_REASON: Record<ManualAdjustmentReason, string> = {
  compensation: 'Bồi thường',
  cs_promotion: 'Khuyến mãi CSKH',
  correction: 'Sửa sai',
  other: 'Khác',
};

export const ADJUSTMENT_STATUS: Record<CreditAdjustmentStatus, readonly [string, string]> = {
  pending_approval: ['Chờ duyệt', 'warn'],
  applied: ['Đã ghi sổ', 'ok'],
  rejected: ['Đã từ chối', 'muted'],
};

const NOTE_MIN = 10;
const NOTE_MAX = 500;

export const adjustmentSchema = z.object({
  amount: z
    .string()
    .trim()
    .regex(/^-?\d{1,13}$/, 'Nhập số nguyên (đồng), số âm để trừ')
    .refine((v) => Number(v) !== 0, 'Số tiền phải khác 0'),
  reason_code: z.enum(['compensation', 'cs_promotion', 'correction', 'other'], {
    message: 'Chọn lý do',
  }),
  note: z
    .string()
    .trim()
    .min(NOTE_MIN, `Ghi chú ít nhất ${NOTE_MIN} ký tự`)
    .max(NOTE_MAX, `Tối đa ${NOTE_MAX} ký tự`),
});
export type AdjustmentForm = z.input<typeof adjustmentSchema>;
export type AdjustmentValues = z.output<typeof adjustmentSchema>;

export const rejectSchema = z.object({
  note: z.string().trim().min(1, 'Nhập lý do từ chối').max(NOTE_MAX, `Tối đa ${NOTE_MAX} ký tự`),
});
export type RejectForm = z.input<typeof rejectSchema>;

/** Signed amount: "+50.000 ₫" / "-50.000 ₫". */
export const signedVnd = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('vi-VN')} ₫`;

export function adjustmentError(err: unknown): string {
  const e = err as Partial<ApiError> | undefined;
  switch (e?.code) {
    case 'self_approval_forbidden':
      return 'Bạn là người tạo yêu cầu này nên không được tự duyệt; cần một Admin khác duyệt.';
    case 'idempotency_conflict':
      return 'Yêu cầu này đã được gửi với nội dung khác. Đóng hộp thoại và mở lại để tạo yêu cầu mới.';
    case 'account_closed':
      return 'Tài khoản của tài xế đã đóng: chỉ được trừ credit, không được cộng.';
    case 'closed_account_overdraw':
      return 'Tài khoản của tài xế đã đóng: số trừ vượt số dư còn lại.';
    case 'invalid_idempotency_key':
      return 'Mã chống gửi trùng không hợp lệ. Đóng hộp thoại và mở lại.';
    case 'invalid_transition':
      return 'Yêu cầu này không còn chờ duyệt (đã được duyệt hoặc từ chối), danh sách đã được làm mới.';
    case 'not_found':
      return 'Không tìm thấy tài xế hoặc yêu cầu điều chỉnh này.';
    case 'billing_unavailable':
      return 'Máy chủ chưa bật thanh toán, thử lại sau.';
  }
  return billingError(err);
}
