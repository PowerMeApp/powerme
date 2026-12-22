/**
 * Đóng tài khoản tài xế (T162, WF-02 D6 + bổ sung 29/11): hàm thuần dùng chung cho `requestClosure`
 * và `previewClosure`, và câu đọc danh sách lý do chặn (blockers).
 *
 * Blockers chỉ đọc, không khoá. Bên gọi `requestClosure` đã khoá `credit_accounts` của tài xế, và
 * mọi đường TẠO lý do chặn đều khoá ví trước (top-up `create`, `DriverChargingService.start`,
 * StartTransaction RFID, Admin tạo refund `top_up_id → credit_accounts`, `DriverReservations.create`),
 * nên phải chờ. Đường GỠ lý do chặn không khoá ví (markFailed / redo / confirmDone, stop job xong) chỉ
 * có thể làm chặn thừa, không bao giờ cho đóng sai. Chốt đặt chỗ (hết hạn / huỷ / đến) khoá ví →
 * reservation và ghi phí giữ chỗ trong CÙNG transaction rời `active`, nên không có "phí chưa thu xong". Không `FOR UPDATE` `top_ups` sau `credit_accounts` (billing/CLAUDE.md).
 */
import type { LedgerClient } from './credit-ledger.service.js';
import {
  byNumericId,
  findUnsettledSessions,
  settledSessionSql,
} from '../sessions/unsettled-sessions.js';

/** Mã lý do chặn (MSG23), cùng bộ ở preview và lỗi 409 của POST. */
export type ClosureBlockerCode =
  | 'negative_balance'
  | 'top_up_pending'
  | 'session_unsettled'
  /** T253 phần C: phiên đã quyết toán nhưng phí chiếm chỗ chưa chốt (súng chưa rút khỏi xe). */
  | 'connector_not_released'
  | 'refund_open'
  | 'rfid_hold'
  | 'reservation_active';

/** Một mục chặn, kèm id liên quan để app liệt kê từng mục. Id là chuỗi (bigint). */
export type ClosureBlocker =
  | { code: 'negative_balance'; balanceVnd: number }
  | { code: 'top_up_pending'; topUpId: string }
  | { code: 'session_unsettled'; sessionId: string }
  | { code: 'session_unsettled'; intentId: string }
  | { code: 'connector_not_released'; sessionId: string }
  | { code: 'refund_open'; refundId: string; kind: string }
  | { code: 'rfid_hold'; sessionId: string }
  | { code: 'reservation_active'; reservationNo: number };

/** JSON snake_case của một mục chặn (MSG23), dùng chung cho app (T162) và Admin đóng (T228). */
export function blockerJson(b: ClosureBlocker): Record<string, unknown> {
  switch (b.code) {
    case 'negative_balance':
      return { code: b.code, balance_vnd: b.balanceVnd };
    case 'top_up_pending':
      return { code: b.code, top_up_id: b.topUpId };
    case 'session_unsettled':
      return 'intentId' in b
        ? { code: b.code, intent_id: b.intentId }
        : { code: b.code, session_id: b.sessionId };
    case 'connector_not_released':
      return { code: b.code, session_id: b.sessionId };
    case 'refund_open':
      return { code: b.code, refund_id: b.refundId, kind: b.kind };
    case 'rfid_hold':
      return { code: b.code, session_id: b.sessionId };
    case 'reservation_active':
      return { code: b.code, reservation_no: b.reservationNo };
  }
}

/** Thứ tự hiển thị: theo bảng mã của D6 (c), rồi theo id. */
export const BLOCKER_ORDER: readonly ClosureBlockerCode[] = [
  'negative_balance',
  'top_up_pending',
  'session_unsettled',
  'connector_not_released',
  'refund_open',
  'rfid_hold',
  'reservation_active',
];

export interface ClosureShare {
  topUpId: number;
  amountVnd: number;
}

export interface ClosureSplit {
  shares: ClosureShare[];
  refundableVnd: number;
  nonRefundableVnd: number;
}

/**
 * D6 (d): chia số dư về các top-up `credited` chưa hoàn, **mới nhất trước** (`credited` đã sắp sẵn),
 * mỗi phần ≤ `amountPaidVnd` (tiền thật đã trả qua cổng). Phần vượt tổng là phần dư không hoàn được.
 * Số dư ≤ 0 → không chia gì.
 */
export function splitClosureRefund(
  balanceVnd: number,
  credited: readonly { topUpId: number; amountPaidVnd: number }[],
): ClosureSplit {
  if (!Number.isSafeInteger(balanceVnd)) throw new Error('invalid_balance');
  let left = Math.max(balanceVnd, 0);
  const shares: ClosureShare[] = [];
  for (const t of credited) {
    if (left === 0) break;
    if (!Number.isSafeInteger(t.amountPaidVnd) || t.amountPaidVnd < 0) {
      throw new Error('invalid_amount_paid');
    }
    const amountVnd = Math.min(left, t.amountPaidVnd);
    if (amountVnd > 0) shares.push({ topUpId: t.topUpId, amountVnd });
    left -= amountVnd;
  }
  const refundableVnd = shares.reduce((s, x) => s + x.amountVnd, 0);
  return { shares, refundableVnd, nonRefundableVnd: Math.max(balanceVnd, 0) - refundableVnd };
}

const VN_OFFSET_MS = 7 * 3600_000;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/**
 * Mã tham chiếu đóng tài khoản cho CSKH: `DC-{driverId}-{closed_at giờ VN yyyyMMddHHmmss}`. Dựng lại
 * được mãi từ `credit_accounts.driver_id + closed_at` (không thêm bảng); CSKH tra tài xế bằng
 * `GET /api/admin/v1/users/{driverId}`.
 */
export function closureRef(driverId: number, closedAt: Date): string {
  const t = new Date(closedAt.getTime() + VN_OFFSET_MS);
  const stamp =
    pad(t.getUTCFullYear(), 4) +
    pad(t.getUTCMonth() + 1) +
    pad(t.getUTCDate()) +
    pad(t.getUTCHours()) +
    pad(t.getUTCMinutes()) +
    pad(t.getUTCSeconds());
  return `DC-${driverId}-${stamp}`;
}

/** Sắp blockers theo `BLOCKER_ORDER`, rồi theo id liên quan. */
export function sortBlockers(list: ClosureBlocker[]): ClosureBlocker[] {
  const ref = (b: ClosureBlocker): string =>
    'topUpId' in b
      ? b.topUpId
      : 'sessionId' in b
        ? b.sessionId
        : 'intentId' in b
          ? b.intentId
          : 'refundId' in b
            ? b.refundId
            : 'reservationNo' in b
              ? String(b.reservationNo)
              : '0';
  return [...list].sort((a, b) => {
    const byCode = BLOCKER_ORDER.indexOf(a.code) - BLOCKER_ORDER.indexOf(b.code);
    if (byCode !== 0) return byCode;
    // Intent (không phiên) xếp sau phiên trong cùng `session_unsettled`.
    const kind = Number('intentId' in a) - Number('intentId' in b);
    return kind !== 0 ? kind : byNumericId(ref(a), ref(b));
  });
}

export interface ClosureAccountState {
  id: number | string;
  status: string;
  balanceVnd: number;
}

/**
 * Mọi lý do chặn đóng tài khoản của tài xế (D6 c + bổ sung 29/11). Danh sách rỗng = đóng được.
 */
export async function computeBlockers(
  c: LedgerClient,
  driverId: number | string,
  account: ClosureAccountState,
): Promise<ClosureBlocker[]> {
  const out: ClosureBlocker[] = [];
  // Ví trả trước: in_shortfall ⇔ số dư âm (không có "hoá đơn chưa thanh toán").
  if (account.status === 'in_shortfall') {
    out.push({ code: 'negative_balance', balanceVnd: account.balanceVnd });
  }
  const pending = await c.query<{ id: string }>(
    `SELECT id::text AS id FROM top_ups WHERE credit_account_id = $1 AND status = 'pending'`,
    [account.id],
  );
  for (const r of pending.rows) out.push({ code: 'top_up_pending', topUpId: r.id });

  const unsettled = await findUnsettledSessions(c, driverId);
  for (const id of unsettled.sessionIds) out.push({ code: 'session_unsettled', sessionId: id });
  for (const id of unsettled.intentIds) out.push({ code: 'session_unsettled', intentId: id });

  // T253 phần C: phiên đã quyết toán (phiên chưa quyết toán đã là session_unsettled) mà phí chiếm chỗ
  // chưa chốt. Chỉ đọc; vòng quét khoá phiên → snapshot → ví, nên đọc dưới khoá ví vẫn đúng: snapshot
  // chưa commit thì còn NULL → chặn thừa, không bao giờ cho đóng sai. Phiên không snapshot không chặn.
  const idle = await c.query<{ id: string }>(
    `SELECT n.session_id::text AS id FROM session_tariff_snapshots n
     JOIN charging_statements cs ON cs.session_id = n.session_id
     WHERE cs.driver_id = $1 AND n.idle_fee_vnd IS NULL`,
    [driverId],
  );
  for (const r of idle.rows) out.push({ code: 'connector_not_released', sessionId: r.id });

  // Mọi kind; refund `account_closure` không thể có trước khi đóng.
  const refunds = await c.query<{ id: string; kind: string }>(
    `SELECT f.id::text AS id, f.kind::text AS kind FROM refunds f
     JOIN top_ups t ON t.id = f.top_up_id
     WHERE t.credit_account_id = $1 AND f.status IN ('requested', 'failed')`,
    [account.id],
  );
  for (const r of refunds.rows) out.push({ code: 'refund_open', refundId: r.id, kind: r.kind });

  // Hold còn giữ của phiên chưa xong; stop job đang chạy thì chặn bất kể phiên (có thể vẫn đang gửi
  // lệnh dừng tới trụ; job tự kết thúc ở completed / exhausted nên không chặn mãi).
  const holds = await c.query<{ id: string }>(
    `SELECT h.session_id::text AS id FROM rfid_credit_holds h
     JOIN credit_accounts ca ON ca.id = h.credit_account_id
     JOIN sessions s ON s.id = h.session_id
     WHERE ca.driver_id = $1 AND h.state = 'held' AND NOT ${settledSessionSql('s')}
     UNION
     SELECT j.session_id::text FROM rfid_stop_jobs j JOIN sessions s ON s.id = j.session_id
     WHERE s.driver_id = $1 AND j.state IN ('pending', 'inflight', 'awaiting_stop', 'retry')`,
    [driverId],
  );
  for (const r of holds.rows) out.push({ code: 'rfid_hold', sessionId: r.id });

  // Đặt chỗ đang giữ tiền (20.000 đ trong `availableCreditSql`): hết hạn không đến vẫn tính phí vào ví,
  // nên phải chờ đặt chỗ kết thúc (Khang chốt 05/12).
  const bookings = await c.query<{ no: number }>(
    `SELECT reservation_no AS no FROM reservations WHERE driver_id = $1 AND status = 'active'`,
    [driverId],
  );
  for (const r of bookings.rows) out.push({ code: 'reservation_active', reservationNo: r.no });

  return sortBlockers(out);
}

/**
 * D-AF: thẻ `active` của tài xế → `blocked`, giữ liên kết (để tra lại). Dùng chung cho tài xế tự đóng
 * (T162) và Admin đóng (T228). Trả số thẻ đã khoá.
 */
export async function blockActiveCards(
  c: LedgerClient,
  driverId: number | string,
): Promise<number> {
  const r = await c.query(
    `UPDATE rfid_cards SET status = 'blocked', updated_at = now()
     WHERE driver_id = $1 AND status = 'active' RETURNING id`,
    [driverId],
  );
  return r.rowCount ?? 0;
}
