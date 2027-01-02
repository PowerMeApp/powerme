/** T228 customer page: labels and error text. The CSMS decides; these only name what it sends. */
import type { AccountStatusEvent, ClosureBlocker, CustomerTopUp } from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';

export const CREDIT_TX: Record<string, string> = {
  top_up: 'Nạp tiền',
  session_debit: 'Trừ phiên sạc',
  refund: 'Hoàn tiền',
  adjustment: 'Điều chỉnh',
  reservation_fee: 'Phí giữ chỗ',
  idle_fee: 'Phí chiếm chỗ',
  subscription_fee: 'Phí gói thành viên',
};

export const ADJUSTMENT_REASON: Record<string, string> = {
  manual: 'Điều chỉnh thủ công',
  closure_non_refundable: 'Đóng tài khoản: phần không hoàn được',
  closure_waiver: 'Đóng tài khoản: từ bỏ số dư',
  session_correction: 'Sửa số tiền phiên',
};

export const TOP_UP_STATUS: Record<CustomerTopUp['status'], [string, string]> = {
  pending: ['Đang chờ thanh toán', 'warn'],
  credited: ['Đã cộng', ''],
  failed: ['Thất bại', 'major'],
  expired: ['Hết hạn', 'muted'],
  refunded: ['Đã hoàn', 'muted'],
};

export const REFUND_STATUS: Record<string, string> = {
  requested: 'Chờ CSKH hoàn',
  done: 'Đã hoàn',
  failed: 'Cổng từ chối',
};

export const INVOICE_STATUS: Record<string, string> = {
  requested: 'Đang xuất',
  issued: 'Đã xuất',
  failed: 'Lỗi, đang thử lại',
  needs_review: 'Cần xem lại',
};

export const LOYALTY_TX: Record<string, string> = {
  earn: 'Tích điểm',
  redeem: 'Dùng điểm',
  expire: 'Hết hạn',
  adjust: 'Điều chỉnh',
  restore: 'Hoàn điểm',
};

export const STATUS_EVENT: Record<AccountStatusEvent, string> = {
  lock: 'Khoá',
  unlock: 'Mở khoá',
  self_close: 'Tài xế tự đóng',
  admin_close: 'Admin đóng',
};

/** One blocker of 409 `account_closure_blocked`, as the Admin reads it. */
export function blockerText(b: ClosureBlocker): string {
  switch (b.code) {
    case 'top_up_pending':
      return `Lần nạp #${b.top_up_id} đang chờ thanh toán`;
    case 'session_unsettled':
      return 'intent_id' in b
        ? `Lệnh sạc #${b.intent_id} chưa xong`
        : `Phiên sạc #${b.session_id} chưa tất toán`;
    case 'connector_not_released':
      return `Súng sạc của phiên #${b.session_id} chưa rút khỏi xe (phí chiếm chỗ chưa chốt)`;
    case 'rfid_hold':
      return `Thẻ RFID đang giữ tiền cho phiên #${b.session_id}`;
    case 'reservation_active':
      return `Đặt chỗ #${b.reservation_no} đang giữ tiền: chờ hết hạn, hoặc nhờ nhân viên vận hành trạm huỷ (không phí)`;
  }
}

export function customerError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'account_closure_blocked':
      return 'Chưa đóng được tài khoản, còn việc phải xong trước:';
    case 'invalid_transition':
      return 'Tài khoản đã đổi trạng thái, trang đã được làm mới';
    case 'not_found':
      return 'Không tìm thấy khách hàng này';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ';
  }
  return errorMessage(err);
}
