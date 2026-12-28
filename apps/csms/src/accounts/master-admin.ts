/**
 * Luật Admin chính (ADR-0034), dùng trong transaction của route tài khoản Admin:
 *
 * - Đúng một Admin chính, cố định (migration 0060 / seed demo chọn; không có route cấp / gỡ). Chỉ Admin
 *   chính được tạo Admin, xem / sửa / khoá / mở khoá Admin khác, đổi vai trò (mọi tài khoản) và xem
 *   nhật ký. Admin thường quản lý nhân viên Operator, không thấy Admin khác; làm việc của Admin chính
 *   → 403 `master_admin_required`. Cờ đọc từ DB mỗi request (RolesGuard), dashboard chỉ ẩn nút.
 * - Việc nhạy cảm còn hỏi lại mật khẩu của chính người làm (`current_password`): thiếu → 403
 *   `reauth_required`, sai → 403 `invalid_current_password`. Token bị lộ không đủ để chiếm quyền Admin.
 * - Admin chính không bị khoá hay đổi vai trò: chỉ họ tác động được lên Admin, và không ai tự khoá
 *   mình hay tự đổi vai trò của mình.
 */
import type { PoolClient } from 'pg';
import { verifyChargePointPassword } from '../stations/charge-point-credential.js';
import { AuthError } from '../users/auth.js';

type Client = Pick<PoolClient, 'query'>;

export interface AccountActor {
  userId: string;
  isMaster: boolean;
  ip: string;
}

export function assertMaster(actor: AccountActor): void {
  if (!actor.isMaster) throw new AuthError(403, 'master_admin_required');
}

/** Hỏi lại mật khẩu của người làm. Không log, không trả về mật khẩu. */
export async function reauthenticate(
  client: Client,
  actor: AccountActor,
  body: Record<string, unknown>,
): Promise<void> {
  const password = body['current_password'];
  if (password === undefined) throw new AuthError(403, 'reauth_required');
  if (typeof password !== 'string' || [...password].length > 128)
    throw new AuthError(403, 'invalid_current_password');
  const hash = (
    await client.query<{ password_hash: string | null }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [actor.userId],
    )
  ).rows[0]?.password_hash;
  if (!hash || !(await verifyChargePointPassword(password, hash)))
    throw new AuthError(403, 'invalid_current_password');
}
