/** Screen 28: labels and error text (FE-19). */
import type { UserAccount } from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';

export const ROLE: Record<UserAccount['role'], string> = {
  driver: 'Tài xế',
  operator_staff: 'Nhân viên vận hành',
  admin: 'Quản trị viên',
};
export const STATUS: Record<UserAccount['account_status'], [string, string]> = {
  active: ['Đang hoạt động', ''],
  suspended: ['Đang bị khoá', 'major'],
  closed: ['Đã đóng', 'muted'],
};

/** The form field a server refusal is about (shown under it); null = form-level. */
export function userErrorField(err: unknown): 'email' | 'phone_number' | 'operator_id' | null {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'email_taken':
      return 'email';
    case 'phone_taken':
      return 'phone_number';
    case 'operator_not_found':
    case 'operator_inactive':
      return 'operator_id';
  }
  return null;
}

export function userError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'email_taken':
      return 'Email đã được dùng cho tài khoản khác';
    case 'phone_taken':
      return 'Số điện thoại đã được dùng cho tài khoản khác';
    case 'operator_not_found':
      return 'Không tìm thấy đơn vị vận hành này';
    case 'site_has_operator':
      // T246 (UI-43): the tracker's wording.
      return 'Trạm này đã có nhân viên phụ trách.';
    case 'operator_staff_not_found':
      return 'Tài khoản nhân viên vận hành không còn hoạt động, tải lại danh sách rồi chọn lại';
    case 'site_of_other_operator':
      return 'Trạm thuộc đơn vị vận hành khác';
    case 'operator_inactive':
      return 'Đơn vị vận hành đã ngừng hoạt động, nhân viên không đăng nhập được';
    case 'site_not_found':
      return 'Không tìm thấy trạm này';
    case 'role_change_not_allowed':
      return 'Không đổi được vai trò của tài xế';
    case 'cannot_change_own_role':
      return 'Không tự đổi vai trò của chính mình';
    case 'cannot_lock_self':
      return 'Không tự khoá tài khoản của chính mình';
    case 'invalid_transition':
      return 'Tài khoản đã đổi trạng thái, danh sách đã được làm mới';
    case 'not_found':
      return 'Không tìm thấy tài khoản này';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ';
  }
  return accountError(err);
}

/** ADR-0035: refusals of the account and password routes, in the words the user sees. */
export function accountError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'password_too_short':
      return 'Mật khẩu cần ít nhất 10 ký tự';
    case 'password_too_long':
      return 'Mật khẩu tối đa 128 ký tự';
    case 'password_too_common':
      return 'Mật khẩu quá dễ đoán, hãy chọn mật khẩu khác';
    case 'password_contains_identity':
      return 'Mật khẩu không được chứa email hay họ tên của bạn';
    case 'password_unchanged':
      return 'Mật khẩu mới phải khác mật khẩu hiện tại';
    case 'invalid_current_password':
      return 'Mật khẩu hiện tại không đúng';
    case 'reauth_required':
      return 'Nhập mật khẩu của bạn để xác nhận';
    case 'master_admin_required':
      return 'Chỉ Quản trị viên chính được làm việc này';
    case 'account_not_active':
      return 'Tài khoản không ở trạng thái hoạt động';
    case 'invalid_token':
      return 'Link không còn dùng được (đã dùng, đã hết hạn hoặc đã có link mới hơn). Hãy nhờ quản trị viên gửi link mới.';
    case 'cannot_reset_self':
      return 'Không gửi link cho chính mình: đổi mật khẩu ở "Hồ sơ của tôi"';
    case 'driver_password_self_only':
      return 'Tài xế đặt lại mật khẩu trong app';
    case 'password_change_required':
      return 'Bạn cần đổi mật khẩu trước khi tiếp tục';
    case 'too_many_attempts':
      return 'Thử quá nhiều lần, vui lòng đợi một lúc rồi thử lại';
  }
  return errorMessage(err);
}

/** Client-side hint, the same minimum as the CSMS (the CSMS checks the rest). */
export const PASSWORD_MIN = 10;
