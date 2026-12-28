/**
 * Luật Admin chính (ADR-0034), dùng trong transaction của route tài khoản Admin:
 *
 * - Chỉ Admin chính được tạo Admin, sửa / khoá / mở khoá Admin khác, đổi vai trò từ hoặc sang Admin,
 *   cấp / gỡ quyền Admin chính. Admin thường nhận 403 `master_admin_required`. Cờ đọc từ DB mỗi
 *   request (RolesGuard), dashboard chỉ ẩn nút.
 * - Việc nhạy cảm còn hỏi lại mật khẩu của chính người làm (`current_password`): thiếu → 403
 *   `reauth_required`, sai → 403 `invalid_current_password`. Token bị lộ không đủ để chiếm quyền Admin.
 * - Luôn còn ít nhất một Admin chính đang hoạt động (409 `last_master_admin`). Kiểm dưới khoá hàng
 *   `admins` của mọi Admin chính, nên hai Admin chính không gỡ quyền nhau cùng lúc được.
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

/** Vai trò hiện tại và cờ Admin chính của một tài khoản (khoá hàng users). */
export async function accountKind(
  client: Client,
  userId: string,
): Promise<{ role: string; isMaster: boolean; status: string; email: string } | null> {
  return (
    (
      await client.query<{
        role: string;
        is_master: boolean | null;
        status: string;
        email: string;
      }>(
        `SELECT u.role::text AS role, a.is_master, u.account_status::text AS status, u.email
         FROM users u LEFT JOIN admins a ON a.user_id = u.id WHERE u.id = $1 FOR UPDATE OF u`,
        [userId],
      )
    ).rows.map((r) => ({
      role: r.role,
      isMaster: r.is_master === true,
      status: r.status,
      email: r.email,
    }))[0] ?? null
  );
}

/**
 * Sau khi bỏ `excluding` (bị khoá, bị gỡ quyền hay đổi vai trò) vẫn còn ít nhất một Admin chính đang
 * hoạt động. Khoá hàng `admins` của mọi Admin chính trước khi đếm.
 */
export async function assertMasterRemains(client: Client, excluding: string): Promise<void> {
  const rows = (
    await client.query<{ user_id: string; status: string }>(
      `SELECT a.user_id::text AS user_id, u.account_status::text AS status
       FROM admins a JOIN users u ON u.id = a.user_id
       WHERE a.is_master ORDER BY a.user_id FOR UPDATE OF a`,
    )
  ).rows;
  if (!rows.some((r) => r.user_id !== excluding && r.status === 'active'))
    throw new AuthError(409, 'last_master_admin');
}
