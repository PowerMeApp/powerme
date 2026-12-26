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
import { idleLive, type IdleNotice, type IdleProgress } from './idle-live.js';
import { IDLE_TIMEOUT_MIN, type IdleConnection, type IdleStatusEvent } from './idle-window.js';
import { loadIdleFeeStatement, loadSessionIdleSchedule } from './session-tariff-snapshot.js';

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

export interface IdleProgressRef extends IdleSessionRef {
  deliveredOffline: boolean;
  stopReason: string | null;
  connectorType: string;
}

/**
 * T253 phần D — `idle` và `notices` cho `GET /sessions/{id}/progress`. Chỉ đọc. Phiên chưa dừng mà
 * đang sạc bình thường (không có `SuspendedEV` sau `Charging` cuối) thì không đọc thêm SoC / kết nối.
 */
export async function loadIdleProgress(
  c: Querier,
  s: IdleProgressRef,
  now: Date,
  fullSoc: number | null,
): Promise<{ idle: IdleProgress | null; notices: IdleNotice[] }> {
  const fee = await loadSessionIdleSchedule(c, s.sessionId);
  const statuses = await loadIdleStatuses(c, s, now);
  const target =
    fullSoc === null
      ? null
      : ((
          await c.query<{ at: Date }>(
            `SELECT received_at AS at FROM meter_values
             WHERE session_id = $1 AND measurand = 'SoC' AND value::float8 >= $2
             ORDER BY received_at, id LIMIT 1`,
            [s.sessionId, fullSoc],
          )
        ).rows[0]?.at ?? null);
  const common = {
    now,
    receivedStoppedAt: s.receivedStoppedAt,
    deliveredOffline: s.deliveredOffline,
    stopReason: s.stopReason,
    connectorType: s.connectorType,
    connectorNo: s.connectorNo,
    fee,
    targetSocReachedAt: target,
  };
  if (!s.receivedStoppedAt && !pausedAfterLastCharging(statuses, s.connectorNo, now))
    return idleLive({
      ...common,
      statuses,
      lastSoc: null,
      connections: [],
      nextSessionStartedAt: null,
      final: null,
    });
  const statement = s.receivedStoppedAt ? await loadIdleFeeStatement(c, s.sessionId) : null;
  return idleLive({
    ...common,
    ...(await loadIdleEvidence(c, s, now, statuses)),
    final: statement?.state === 'final' ? statement : null,
  });
}

/** Súng có `SuspendedEV` sau lần `Charging` cuối (hoặc từ đầu phiên nếu chưa có `Charging`). */
function pausedAfterLastCharging(statuses: IdleStatusEvent[], connectorNo: number, now: Date) {
  let paused = false;
  for (const e of statuses) {
    if (e.connectorNo !== connectorNo || e.receivedAt.getTime() > now.getTime()) continue;
    if (e.status === 'Charging') paused = false;
    else if (e.status === 'SuspendedEV') paused = true;
  }
  return paused;
}
