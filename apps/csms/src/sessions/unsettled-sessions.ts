/**
 * Phiên sạc của tài xế "chưa xong về tiền" — `SessionQuery.hasUnsettledSession` của WF-02 D6 (c),
 * dùng khi đóng tài khoản (T162, `billing/account-closure.service.ts`).
 *
 * Đặt ở `sessions/` (miền WP3) nhưng là **hàm thuần nhận client**, không phải provider Nest: billing
 * gọi trực tiếp, không import `SessionsModule` (tránh vòng `OcppGatewayModule → BillingModule`).
 * Chỉ đọc, không khoá: settlement khoá phiên → job → ví, nên khoá phiên sau khi đã khoá ví là
 * ngược thứ tự. Mọi đường **tạo** phiên / intent tính tiền đều khoá `credit_accounts` trước, nên bên
 * gọi giữ khoá ví là đủ để không sót.
 *
 * Phiên `csms_billed` của tài xế **đã xong về tiền** khi thoả MỘT trong (review Khang 29/11):
 * - F1: có `charging_statements` (kể cả 0 đ) — settle() trả `already_posted`, không trừ lần nữa;
 * - F2: `status = 'failed'` (STM-1 #4 START_TIMEOUT, trạng thái cuối, intent đã `released`);
 * - F3: `status = 'reconciled'` và chưa có StopTransaction (`received_stopped_at IS NULL`):
 *   `session-review.service.ts` không gọi settle(), "không có gì để trừ".
 *
 * Job `charge_settlement_jobs.state = 'ineligible'` KHÔNG tính là xong: reason `ineligible` còn chạy
 * lại được (settle() nhận lại job `ineligible ≠ account_closed`, trigger 0005 xếp lại khi status /
 * `received_stopped_at` đổi, operator gán tài xế mở lại job) và có thể sinh khoản trừ — đóng ví trước
 * thì khoản đó bị từ chối `account_closed`. Reason `account_closed` chỉ có sau khi ví đã đóng.
 *
 * Intent / hold gắn với phiên đã xong không chặn: phiên F3 không qua settlement nên intent kẹt
 * `accepted` / `effect`, hold kẹt `held` mãi (chỉ settlement đổi sang `settled` / `released`).
 */
import type { PoolClient } from 'pg';

type Client = Pick<PoolClient, 'query'>;

/**
 * Điều kiện SQL "phiên `alias` đã xong về tiền" (F1–F3). `alias` là định danh SQL tin cậy do code
 * truyền (không nhận dữ liệu ngoài).
 */
export function settledSessionSql(alias: string): string {
  return `(EXISTS (SELECT 1 FROM charging_statements cs WHERE cs.session_id = ${alias}.id)
    OR ${alias}.status = 'failed'
    OR (${alias}.status = 'reconciled' AND ${alias}.received_stopped_at IS NULL))`;
}

export interface UnsettledSessions {
  /** Phiên chưa xong (phiên csms_billed, job `pending`, hoặc phiên của intent còn mở), tăng dần. */
  sessionIds: string[];
  /** Intent còn mở chưa gắn phiên (vd. `sent` / `accepted` của BE-18), tăng dần. */
  intentIds: string[];
}

/** D6 (c): phiên / intent / job quyết toán chưa xong của tài xế. Chỉ đọc. */
export async function findUnsettledSessions(
  c: Client,
  driverId: number | string,
): Promise<UnsettledSessions> {
  const sessions = await c.query<{ id: string }>(
    `SELECT s.id::text AS id FROM sessions s
     WHERE s.driver_id = $1 AND s.payment_mode = 'csms_billed' AND NOT ${settledSessionSql('s')}
     UNION
     SELECT s.id::text FROM charge_settlement_jobs j JOIN sessions s ON s.id = j.session_id
     WHERE s.driver_id = $1 AND j.state = 'pending' AND NOT ${settledSessionSql('s')}
     UNION
     SELECT s.id::text FROM driver_charge_intents i JOIN sessions s ON s.id = i.session_id
     WHERE i.driver_id = $1 AND i.state NOT IN ('rejected', 'settled', 'released')
       AND NOT ${settledSessionSql('s')}`,
    [driverId],
  );
  const intents = await c.query<{ id: string }>(
    `SELECT i.id::text AS id FROM driver_charge_intents i
     WHERE i.driver_id = $1 AND i.session_id IS NULL
       AND i.state NOT IN ('rejected', 'settled', 'released')
     ORDER BY i.id`,
    [driverId],
  );
  return {
    sessionIds: sessions.rows.map((r) => r.id).sort(byNumericId),
    intentIds: intents.rows.map((r) => r.id),
  };
}

/** `SessionQuery.hasUnsettledSession(driverId)` của D6 (c). */
export async function hasUnsettledSession(c: Client, driverId: number): Promise<boolean> {
  const r = await findUnsettledSessions(c, driverId);
  return r.sessionIds.length > 0 || r.intentIds.length > 0;
}

export function byNumericId(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
