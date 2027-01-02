/**
 * T228 (A3) — Admin đóng tài khoản tài xế đang khoá: `POST /api/admin/v1/users/{id}/close {note}`
 * (route ở `operator-api/admin-user-actions.ts`).
 *
 * Một transaction, thứ tự khoá như T162 (`account-closure.service.ts`): `credit_accounts` →
 * `rfid_cards` → `users` (state machine) → INSERT `account_closure_reviews`.
 *  1. Đọc `users` không khoá, `assertTransition(admin_close)`: 404 / 409 sớm (không phải tài xế, chưa
 *     khoá, đã đóng) trước khi khoá ví. State machine kiểm lại dưới khoá ở bước 4.
 *  2. Khoá ví (`FOR UPDATE`, không tạo ví nếu chưa có: số dư 0). Đường TẠO lý do chặn đều khoá ví trước
 *     (`account-closure.ts`), nên phải chờ.
 *  3. Lý do chặn của T162, chỉ giữ `session_unsettled`, `top_up_pending`, `rfid_hold`,
 *     `reservation_active` → 409 kèm danh sách (cùng JSON với app). Số dư âm và refund đang mở KHÔNG
 *     chặn: CSKH xử lý sau. API Admin đặt chỗ chỉ đọc (`/admin/v1/reservations/{n}/cancel` → 405), nên
 *     với `reservation_active` Admin chờ đặt chỗ hết hạn (tối đa 15 phút), hoặc nhờ nhân viên vận hành
 *     trạm huỷ (không phí); hết hạn thì phí không đến vẫn ghi vào ví
 *     của tài khoản đang khoá, đúng luật đặt chỗ hiện có. (Nhân viên vận hành của trạm vẫn huỷ được
 *     qua `/operator/v1/reservations/{n}/cancel`, không phí.)
 *  3b. T259: gói thành viên kết thúc ngay (`account_closed`, không hoàn phí). Ví vẫn mở nên thiếu bước
 *     này thì vòng quét gia hạn sẽ trừ tiền người đã đóng tài khoản.
 *  4. Thẻ `active` → `blocked` (D-AF); `admin_close` suspended → closed, `token_version + 1`, lịch sử.
 *  5. Số dư ≠ 0 → một dòng `account_closure_reviews` (Billing Exceptions `closed_account_balances`).
 *
 * KHÔNG ghi sổ, KHÔNG tạo refund, KHÔNG huỷ điểm, KHÔNG bỏ số dư. Ví giữ nguyên trạng thái (`active` /
 * `in_shortfall`, `closed_at` NULL): ledger từ chối gần hết bút toán trên ví `closed`, nên đóng ví sẽ
 * chặn CSKH ghi sổ về sau (T233). Tài xế không vào lại được (token, login 403) và thẻ đã khoá.
 *
 * Ví còn mở nên các đường nạp / sạc / đặt chỗ không thể chỉ dựa vào `credit_accounts.status`: request
 * đã qua bước kiểm `users` (không khoá) lúc tài khoản còn active có thể tới khoá ví sau khi đóng commit.
 * `TopUpService.createIn`, `DriverChargingService.start`, `DriverReservations.create` vì vậy đọc lại
 * `users.account_status` NGAY SAU khi khoá ví (không khoá `users`): giao dịch này giữ khoá ví tới lúc
 * commit `closed`, nên bên tới sau luôn thấy `closed` (test `t228-close-race.integration.test.ts`).
 */
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import {
  AccountNotFound,
  assertTransition,
  transitionAccount,
} from '../users/account-state-machine.js';
import { endSubscriptionForClosure } from '../subscriptions/subscription-closure.js';
import { blockActiveCards, blockerJson, computeBlockers } from './account-closure.js';

/** Lý do chặn khi Admin đóng (tập con của T162). */
const ADMIN_BLOCKERS: ReadonlySet<string> = new Set([
  'session_unsettled',
  'connector_not_released',
  'top_up_pending',
  'rfid_hold',
  'reservation_active',
]);

const DETAIL =
  'Chưa đóng được tài khoản: còn top-up đang mở, phiên sạc chưa tất toán, súng sạc chưa rút khỏi xe, ' +
  'thẻ RFID đang giữ tiền hoặc ' +
  'đặt chỗ đang giữ tiền. Admin không huỷ được đặt chỗ: chờ đặt chỗ hết hạn (tối đa 15 phút; phí không ' +
  'đến vẫn ghi vào tài khoản đang khoá), hoặc nhờ nhân viên vận hành trạm huỷ (không phí), rồi đóng lại';

export type AdminCloseOutcome =
  | { kind: 'blocked'; body: { error: string; detail: string; blockers: unknown[] } }
  | { kind: 'closed'; balanceVnd: number; reviewId: string | null; cardsBlocked: number };

/**
 * @throws AccountNotFound
 * @throws AccountTransitionRejected
 */
export async function adminCloseDriver(
  db: Db,
  i: { userId: string; adminId: string; note: string },
): Promise<AdminCloseOutcome> {
  return chargeTransaction(db, async (c) => {
    // 1. Kiểm sớm, không khoá.
    const user = (
      await c.query<{ role: string; status: string }>(
        'SELECT role::text AS role, account_status::text AS status FROM users WHERE id=$1',
        [i.userId],
      )
    ).rows[0];
    if (!user) throw new AccountNotFound(i.userId);
    assertTransition(user, 'admin_close', i.userId === i.adminId);
    const driverId = i.userId;

    // 2. Khoá ví (nếu có).
    const acc = (
      await c.query<{ id: string; status: string; balance_vnd: string }>(
        `SELECT id::text AS id, status::text AS status, balance_vnd::text AS balance_vnd
         FROM credit_accounts WHERE driver_id=$1 FOR UPDATE`,
        [driverId],
      )
    ).rows[0];
    const balanceVnd = acc ? Number(acc.balance_vnd) : 0;

    // 3. Lý do chặn.
    const blockers = (
      await computeBlockers(c, driverId, {
        id: acc?.id ?? 0,
        status: acc?.status ?? 'active',
        balanceVnd,
      })
    ).filter((b) => ADMIN_BLOCKERS.has(b.code));
    if (blockers.length)
      return {
        kind: 'blocked',
        body: {
          error: 'account_closure_blocked',
          detail: DETAIL,
          blockers: blockers.map(blockerJson),
        },
      };

    // 3b. Gói thành viên (ví → gói).
    await endSubscriptionForClosure(c, driverId);

    // 4. Thẻ, rồi users (sau ví, như T162).
    const cardsBlocked = await blockActiveCards(c, driverId);
    await transitionAccount(c, {
      userId: driverId,
      event: 'admin_close',
      actorUserId: i.adminId,
      reason: i.note,
    });

    // 5. Việc cho CSKH.
    let reviewId: string | null = null;
    if (acc && balanceVnd !== 0) {
      reviewId = (
        await c.query<{ id: string }>(
          `INSERT INTO account_closure_reviews(user_id,credit_account_id,balance_vnd,created_by)
           VALUES($1,$2,$3,$4) RETURNING id::text AS id`,
          [driverId, acc.id, balanceVnd, i.adminId],
        )
      ).rows[0]!.id;
    }
    return { kind: 'closed', balanceVnd, reviewId, cardsBlocked };
  });
}

export type ResolveOutcome =
  | { kind: 'resolved'; resolvedAt: Date; resolvedBy: string; note: string }
  | { kind: 'not_found' }
  | { kind: 'already_resolved' };

/**
 * CSKH đã xử lý số dư của tài khoản Admin đóng (`POST /billing/account-closures/{id}/resolve`): chỉ
 * ghi người, lúc, ghi chú; KHÔNG động vào tiền (T233 / CSKH ghi sổ riêng). Gọi lại → `already_resolved`.
 */
export async function resolveClosureReview(
  db: Db,
  id: string,
  adminId: string,
  note: string,
): Promise<ResolveOutcome> {
  const row = (
    await db.$client.query<{ resolved_at: Date }>(
      `UPDATE account_closure_reviews
       SET resolved_at = now(), resolved_by = $2, resolution_note = $3, updated_at = now()
       WHERE id = $1 AND resolved_at IS NULL RETURNING resolved_at`,
      [id, adminId, note],
    )
  ).rows[0];
  if (row)
    return { kind: 'resolved', resolvedAt: row.resolved_at, resolvedBy: String(adminId), note };
  const exists = await db.$client.query('SELECT 1 FROM account_closure_reviews WHERE id = $1', [
    id,
  ]);
  return exists.rowCount ? { kind: 'already_resolved' } : { kind: 'not_found' };
}
