/**
 * T253 phần C + D (ADR-0029) — đọc dữ liệu OCPP đã lưu cho `resolveIdleWindow`.
 *
 * Dùng chung cho vòng quét `IdleFeeService` (số bị trừ) và `progress` của app (số hiển thị), để hai số đi
 * cùng một đường. Chỉ SELECT, không khoá, không ghi.
 *
 * Giới hạn trên: phiên đã dừng → 24 giờ + 1 phút sau lúc dừng (khoảng có thể ảnh hưởng tới cửa sổ);
 * phiên chưa dừng → `now`.
 */
import type { PoolClient } from 'pg';
import { IDLE_TIMEOUT_MIN, type IdleConnection, type IdleStatusEvent } from './idle-window.js';

type Querier = Pick<PoolClient, 'query'>;

export interface IdleSessionRef {
  sessionId: number;
  chargePointId: string;
  connectorId: string;
  connectorNo: number;
  receivedStartedAt: Date;
  /** null = phiên chưa dừng. */
  receivedStoppedAt: Date | null;
}

export interface IdleEvidence {
  statuses: IdleStatusEvent[];
  lastSoc: number | null;
  connections: IdleConnection[];
  nextSessionStartedAt: Date | null;
}

export function idleHorizon(s: IdleSessionRef, now: Date): Date {
  return s.receivedStoppedAt
    ? new Date(s.receivedStoppedAt.getTime() + (IDLE_TIMEOUT_MIN + 1) * 60_000)
    : now;
}

/** StatusNotification của súng và của cả trụ, từ lúc phiên bắt đầu tới giới hạn trên. */
export async function loadIdleStatuses(
  c: Querier,
  s: IdleSessionRef,
  now: Date,
): Promise<IdleStatusEvent[]> {
  return (
    await c.query<{ connector_no: number; status: string; received_at: Date }>(
      `SELECT connector_no, status::text AS status, received_at FROM connector_status_events
       WHERE charge_point_id = $1 AND connector_no IN ($2, 0)
         AND received_at >= $3 AND received_at <= $4
       ORDER BY received_at, id`,
      [s.chargePointId, s.connectorNo, s.receivedStartedAt, idleHorizon(s, now)],
    )
  ).rows.map((r) => ({
    connectorNo: r.connector_no,
    status: r.status,
    receivedAt: r.received_at,
  }));
}

/** Toàn bộ dữ liệu cho `resolveIdleWindow`; `statuses` đã đọc thì truyền vào để khỏi đọc lại. */
export async function loadIdleEvidence(
  c: Querier,
  s: IdleSessionRef,
  now: Date,
  statuses?: IdleStatusEvent[],
): Promise<IdleEvidence> {
  const horizon = idleHorizon(s, now);
  const soc = (
    await c.query<{ value: string }>(
      `SELECT value::text AS value FROM meter_values
       WHERE session_id = $1 AND measurand = 'SoC'
       ORDER BY received_at DESC, id DESC LIMIT 1`,
      [s.sessionId],
    )
  ).rows[0];
  // Epoch chưa ghi closed_at (CSMS tắt đột ngột): lúc nhận bản tin cuối của epoch, kể từ lúc phiên
  // bắt đầu, không chặn trên bằng horizon (`resolveIdleWindow` cần biết trụ còn sống tới đâu). Lấy
  // thêm epoch đầu tiên mở sau horizon: nó cho biết epoch trước đã bị thay.
  const connections = (
    await c.query<{ opened_at: Date; closed_at: Date | null; last_message_at: Date | null }>(
      `SELECT k.opened_at, k.closed_at,
         CASE WHEN k.closed_at IS NULL THEN (
           SELECT m.received_at FROM ocpp_message_log m
           WHERE m.charge_point_id = k.charge_point_id AND m.epoch = k.epoch
             AND m.direction = 'in' AND m.received_at >= $2
           ORDER BY m.received_at DESC LIMIT 1)
         END AS last_message_at
       FROM charge_point_connections k
       WHERE k.charge_point_id = $1 AND (k.closed_at IS NULL OR k.closed_at >= $2)
         AND (k.opened_at <= $3 OR k.epoch = (
           SELECT min(n.epoch) FROM charge_point_connections n
           WHERE n.charge_point_id = $1 AND n.opened_at > $3))
       ORDER BY k.opened_at, k.epoch`,
      [s.chargePointId, s.receivedStartedAt, horizon],
    )
  ).rows.map((r) => ({
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    lastMessageAt: r.last_message_at,
  }));
  // Phiên chưa dừng: chưa thể có phiên kế tiếp trên cùng súng.
  const next = s.receivedStoppedAt
    ? (
        await c.query<{ at: Date }>(
          `SELECT received_started_at AS at FROM sessions
           WHERE connector_id = $1 AND id <> $2 AND received_started_at > $3
           ORDER BY received_started_at LIMIT 1`,
          [s.connectorId, s.sessionId, s.receivedStartedAt],
        )
      ).rows[0]
    : undefined;
  return {
    statuses: statuses ?? (await loadIdleStatuses(c, s, now)),
    lastSoc: soc ? Number(soc.value) : null,
    connections,
    nextSessionStartedAt: next?.at ?? null,
  };
}
