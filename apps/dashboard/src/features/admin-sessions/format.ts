/**
 * "Phiên sạc" (admin, T151): client rules matching the CSMS (`admin-sessions.ts`), labels and error
 * text of the session credit correction.
 */
import type { CorrectionBlockedReason } from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';

export const NOTE_MIN = 10;
export const NOTE_MAX = 500;

export interface CorrectionForm {
  amount: string;
  note: string;
}
export type CorrectionErrors = Partial<Record<keyof CorrectionForm, string>>;

/** Same rules as the CSMS: whole VND > 0 and ≤ what is left to correct; note 10–500 after trim. */
export function validateCorrection(
  v: CorrectionForm,
  correctableVnd: number,
): { errors: CorrectionErrors; amountVnd: number; note: string } {
  const errors: CorrectionErrors = {};
  const digits = v.amount.replace(/[.\s]/g, '');
  const amountVnd = /^\d{1,15}$/.test(digits) ? Number(digits) : NaN;
  if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0)
    errors.amount = 'Nhập số tiền là số nguyên dương (VND)';
  else if (amountVnd > correctableVnd)
    errors.amount = `Tối đa ${correctableVnd.toLocaleString('vi-VN')} ₫ (số còn sửa được)`;
  const note = v.note.trim();
  const length = [...note].length;
  if (length < NOTE_MIN || length > NOTE_MAX)
    errors.note = `Ghi chú ${NOTE_MIN}–${NOTE_MAX} ký tự (hiện ${length})`;
  return { errors, amountVnd, note };
}

export const BLOCKED: Record<CorrectionBlockedReason, string> = {
  session_not_billed: 'Phiên không trừ Charging Credit hoặc chưa quyết toán, không sửa được',
  account_closed: 'Ví tài xế đã đóng: tiền hoàn qua luồng đóng tài khoản',
  fully_corrected: 'Đã trả lại toàn bộ số tiền của phiên',
};

export const PAYMENT_MODE: Record<string, string> = {
  csms_billed: 'Trừ Charging Credit',
  unattributed: 'Chưa gán tài xế',
};

/** Server error codes of the correction POST → Vietnamese. */
export function correctionError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'session_not_billed':
      return BLOCKED.session_not_billed;
    case 'correction_exceeds_debit':
      return 'Tổng số tiền sửa vượt số đã trừ của phiên (có thể vừa có lần sửa khác), danh sách đã được làm mới';
    case 'account_closed':
      return BLOCKED.account_closed;
    case 'idempotency_conflict':
      return 'Lần gửi trước đã được ghi với nội dung khác. Đóng form và mở lại để sửa tiếp';
    case 'not_found':
      return 'Không tìm thấy phiên';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ, kiểm tra lại số tiền và ghi chú';
    case 'billing_unavailable':
      return 'Máy chủ chưa bật chức năng sửa số tiền phiên';
  }
  return errorMessage(err);
}
