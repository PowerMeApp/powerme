/**
 * Khoá đăng nhập tài xế khi đóng tài khoản (T162, WF-02 D6 h; `UserAccountService.disableLogin` của
 * CD-2). Ân (chủ WF-05) đồng ý dùng `users.account_status = 'closed'` (enum đã có).
 *
 * - Access token cũ: `token_version` tăng → `authenticateDriver` trả 401 `unauthorized` ngay (so `ver`
 *   trước `account_status`); token không có claim `ver` (phát trước 0033) → 403 `forbidden` vì status.
 * - Refresh token cũ: `DriverAccounts.refresh` trả 401 `invalid_refresh_token` (cùng thứ tự kiểm),
 *   như "đăng xuất mọi thiết bị".
 * - Đăng nhập lại (email / SĐT): `DriverAccounts.login` trả 403 `account_locked`.
 * - Admin `unlock` không mở lại tài khoản `closed`.
 *
 * Chạy trong transaction của bên gọi (đóng tài khoản), khoá dòng `users` bằng UPDATE. Không đường nào
 * khoá `users` rồi mới khoá `credit_accounts`, nên gọi sau khi đã khoá ví không tạo vòng.
 */
import type { PoolClient } from 'pg';

export async function closeDriverLogin(
  c: Pick<PoolClient, 'query'>,
  userId: number,
): Promise<void> {
  const r = await c.query(
    `UPDATE users SET account_status = 'closed', token_version = token_version + 1, updated_at = now()
     WHERE id = $1 AND role = 'driver'`,
    [userId],
  );
  if (r.rowCount !== 1) throw new Error(`driver_user_not_found: ${userId}`);
}
