/** Screen 28: labels and error text (FE-19). */
import type { UserAccount } from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';

export const ROLE: Record<UserAccount['role'], string> = {
  driver: 'Tài xế',
  operator_staff: 'Nhân viên vận hành',
  admin: 'Quản trị viên',
};
export const STAFF_ROLE = { manager: 'Quản lý', technician: 'Kỹ thuật viên' } as const;
export const STATUS: Record<UserAccount['account_status'], [string, string]> = {
  active: ['Đang hoạt động', ''],
  suspended: ['Đang bị khoá', 'major'],
  closed: ['Đã đóng', 'muted'],
};

/** The form field a server refusal is about (shown under it); null = form-level. */
export function userErrorField(
  err: unknown,
): 'email' | 'phone_number' | 'operator_id' | 'site_id' | null {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'email_taken':
      return 'email';
    case 'phone_taken':
      return 'phone_number';
    case 'operator_not_found':
      return 'operator_id';
    case 'site_has_operator':
    case 'site_not_found':
    case 'site_of_other_operator':
      return 'site_id';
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
      return 'Trạm này đã có tài khoản Operator';
    case 'site_of_other_operator':
      return 'Trạm thuộc đơn vị vận hành khác';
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

/** ADR-0034: refusals of the account and password routes, in the words the user sees. */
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
    case 'last_master_admin':
      return 'Phải luôn còn ít nhất một Quản trị viên chính đang hoạt động';
    case 'cannot_change_own_master':
      return 'Không tự đổi quyền Quản trị viên chính của chính mình';
    case 'not_an_admin':
      return 'Tài khoản này không phải quản trị viên';
    case 'password_already_set':
      return 'Tài khoản đã có mật khẩu, không cần lời mời';
    case 'account_not_active':
      return 'Tài khoản không ở trạng thái hoạt động';
    case 'invalid_token':
      return 'Link không còn dùng được (đã dùng, đã hết hạn hoặc đã có link mới hơn). Hãy yêu cầu link mới.';
    case 'too_many_attempts':
      return 'Thử quá nhiều lần, vui lòng đợi một lúc rồi thử lại';
  }
  return errorMessage(err);
}

/** Client-side hint, the same minimum as the CSMS (the CSMS checks the rest). */
export const PASSWORD_MIN = 10;
