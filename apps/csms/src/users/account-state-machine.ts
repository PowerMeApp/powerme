/**
 * State machine tài khoản (T228): chỗ DUY NHẤT đổi `users.account_status`. Mỗi chuyển ghi một dòng
 * `user_status_events` (0044) trong cùng transaction.
 *
 * | event       | từ → đến           | role       | ai                                     |
 * |-------------|--------------------|------------|----------------------------------------|
 * | lock        | active → suspended | mọi role   | Admin (không tự khoá mình)              |
 * | unlock      | suspended → active | mọi role   | Admin (`closed` không mở lại)           |
 * | self_close  | active → closed    | driver     | tài xế tự đóng (T162, `requestClosure`) |
 * | admin_close | suspended → closed | driver     | Admin (`billing/admin-account-closure`) |
 * Mọi cặp khác → `AccountTransitionRejected('invalid_transition')` (route trả 409).
 *
 * Đóng (`self_close` / `admin_close`) còn tăng `token_version` (T162, WF-02 D6 h; trước đây
 * `closeDriverLogin`):
 * - Access token cũ: `authenticateDriver` trả 401 `unauthorized` ngay (so `ver` trước
 *   `account_status`); token không có claim `ver` (phát trước 0033) → 403 `forbidden` vì status.
 * - Refresh token cũ: `DriverAccounts.refresh` trả 401 `invalid_refresh_token`.
 * - Đăng nhập lại: `DriverAccounts.login` trả 403 `account_locked`.
 * Khoá không tăng `token_version`: RolesGuard / Driver API đọc lại `account_status` mỗi request.
 *
 * Chạy trong transaction của bên gọi, khoá dòng `users` (FOR UPDATE). Không đường nào khoá `users`
 * rồi mới khoá `credit_accounts`, nên bên gọi đã khoá ví (T162, Admin đóng) gọi hàm này sau cùng.
 */
import type { PoolClient } from 'pg';

export type AccountStatus = 'active' | 'suspended' | 'closed';
export type AccountEvent = 'lock' | 'unlock' | 'self_close' | 'admin_close';
export type AccountRole = 'driver' | 'operator_staff' | 'admin';

/** Lý do cố định khi tài xế tự đóng (không có ghi chú người nhập). */
export const SELF_CLOSE_REASON = 'driver_self_close';

const TRANSITIONS: Record<
  AccountEvent,
  { from: AccountStatus; to: AccountStatus; driverOnly: boolean }
> = {
  lock: { from: 'active', to: 'suspended', driverOnly: false },
  unlock: { from: 'suspended', to: 'active', driverOnly: false },
  self_close: { from: 'active', to: 'closed', driverOnly: true },
  admin_close: { from: 'suspended', to: 'closed', driverOnly: true },
};

/** Chuyển cấm. `code` là mã lỗi HTTP 409 (giữ đúng mã cũ của lock / unlock). */
export class AccountTransitionRejected extends Error {
  constructor(
    readonly code: 'invalid_transition' | 'cannot_lock_self',
    readonly from: string,
    readonly event: AccountEvent,
  ) {
    super(`account_transition_rejected: ${from} --${event}--> (${code})`);
    this.name = 'AccountTransitionRejected';
  }
}

export class AccountNotFound extends Error {
  constructor(readonly userId: string) {
    super(`account_not_found: ${userId}`);
    this.name = 'AccountNotFound';
  }
}

/**
 * Bảng chuyển, hàm thuần: trạng thái đích, hoặc ném `AccountTransitionRejected`. Bên gọi dùng để
 * kiểm sớm (trước khi khoá ví); `transitionAccount` gọi lại dưới khoá `users`.
 */
export function assertTransition(
  user: { role: string; status: string },
  event: AccountEvent,
  sameActor: boolean,
): AccountStatus {
  if (event === 'lock' && sameActor)
    throw new AccountTransitionRejected('cannot_lock_self', user.status, event);
  const t = TRANSITIONS[event];
  if (user.status !== t.from || (t.driverOnly && user.role !== 'driver'))
    throw new AccountTransitionRejected('invalid_transition', user.status, event);
  return t.to;
}

/**
 * Áp một sự kiện lên tài khoản: khoá dòng `users`, kiểm bảng chuyển, UPDATE, ghi lịch sử.
 *
 * @throws AccountNotFound
 * @throws AccountTransitionRejected
 */
export async function transitionAccount(
  c: Pick<PoolClient, 'query'>,
  i: { userId: string | number; event: AccountEvent; actorUserId: string | number; reason: string },
): Promise<{ from: AccountStatus; to: AccountStatus }> {
  const user = (
    await c.query<{ role: string; status: AccountStatus }>(
      'SELECT role::text AS role, account_status::text AS status FROM users WHERE id=$1 FOR UPDATE',
      [i.userId],
    )
  ).rows[0];
  if (!user) throw new AccountNotFound(String(i.userId));
  const to = assertTransition(user, i.event, String(i.userId) === String(i.actorUserId));
  await c.query(
    `UPDATE users SET account_status=$2::user_account_status,
       token_version = token_version + CASE WHEN $3 THEN 1 ELSE 0 END, updated_at=now()
     WHERE id=$1`,
    [i.userId, to, to === 'closed'],
  );
  await c.query(
    `INSERT INTO user_status_events(user_id,from_status,to_status,event,actor_user_id,reason)
     VALUES($1,$2,$3,$4,$5,$6)`,
    [i.userId, user.status, to, i.event, i.actorUserId, i.reason],
  );
  return { from: user.status, to };
}
