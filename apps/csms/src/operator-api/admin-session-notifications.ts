/**
 * T271-B — `GET /api/admin/v1/sessions/{id}/notifications`: Admin tra cứu từng lần gửi push / email của
 * một phiên (hàng đợi kiêm nhật ký `session_notifications`, migration 0059, ADR-0033).
 *
 * Chỉ Admin (route dưới `/api/admin/v1`, `rolesGuard('admin')`: Operator → 403). Phiên không có → 404.
 * Theo thời gian tạo. Không trả email, mã Firebase (`registration_id`), `provider_message_id`.
 * Không phân trang: mỗi phiên tối đa 4 loại × (10 máy + 1 email) cho mỗi lần ngừng sạc.
 */
import type { Db } from '../db/db.module.js';

/** Cùng hình dạng với `SessionNotificationItem` của `packages/shared` (dashboard). */
interface SessionNotificationItem {
  id: string;
  kind: string;
  channel: 'push' | 'email';
  title: string;
  body: string;
  notice_at: string;
  episode_at: string;
  status: string;
  status_reason: string | null;
  attempt_count: number;
  sent_at: string | null;
  created_at: string;
  device_id: string | null;
  platform: string | null;
}

export function matchSessionNotificationsRoute(rest: string): { sessionId: string } | null {
  const m = /^\/sessions\/([1-9][0-9]{0,15})\/notifications$/.exec(rest);
  return m ? { sessionId: m[1]! } : null;
}

export async function runSessionNotificationsRoute(
  db: Db,
  sessionId: string,
): Promise<{ status: number; body: unknown }> {
  const { rows } = await db.$client.query<{
    exists: boolean;
    item: SessionNotificationItem | null;
  }>(
    `SELECT EXISTS (SELECT 1 FROM sessions WHERE id = $1) AS exists, i.item
     FROM (SELECT 1) one
     LEFT JOIN LATERAL (
       SELECT json_build_object(
         'id', n.id::text, 'kind', n.kind, 'channel', n.channel, 'title', n.title, 'body', n.body,
         'notice_at', n.notice_at, 'episode_at', n.episode_at, 'status', n.status,
         'status_reason', n.status_reason, 'attempt_count', n.attempt_count, 'sent_at', n.sent_at,
         'created_at', n.created_at, 'device_id', n.device_id::text, 'platform', d.platform
       ) AS item, n.created_at, n.id
       FROM session_notifications n LEFT JOIN driver_push_devices d ON d.id = n.device_id
       WHERE n.session_id = $1
     ) i ON true
     ORDER BY i.created_at, i.id`,
    [sessionId],
  );
  if (!rows[0]?.exists)
    return { status: 404, body: { error: 'not_found', detail: 'Không có phiên này' } };
  return {
    status: 200,
    body: { items: rows.flatMap((r) => (r.item ? [iso(r.item)] : [])) },
  };
}

/** `json_build_object` trả timestamptz dạng chuỗi Postgres; đổi về ISO 8601 UTC như mọi route. */
function iso(item: SessionNotificationItem): SessionNotificationItem {
  const at = (v: string | null) => (v === null ? null : new Date(v).toISOString());
  return {
    ...item,
    notice_at: at(item.notice_at)!,
    episode_at: at(item.episode_at)!,
    sent_at: at(item.sent_at),
    created_at: at(item.created_at)!,
  };
}
