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
import { idleLive, type IdleLiveInput, type IdleNotice, type IdleProgress } from './idle-live.js';
import {
  connectorReleased,
  IDLE_TIMEOUT_MIN,
  idleCountStart,
  lastChargingAt,
  type IdleConnection,
  type IdleCountStart,
  type IdleStatusEvent,
} from './idle-window.js';
import {
  loadIdleFeeStatement,
  loadSessionIdleSchedule,
  type VersionIdleFee,
} from './session-tariff-snapshot.js';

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

/** Mốc thông báo của `progress` kèm lần ngừng sạc mà nó thuộc về (T271-B). */
export type SessionNotice = IdleNotice & { episode_at: string };

export interface IdleProgressResult {
  idle: IdleProgress | null;
  notices: SessionNotice[];
  // T271-B: các trường dưới chỉ dùng trong máy chủ (vòng quét thông báo, kiểm lại trước khi gửi).
  /** `episode_at` của ba loại ngừng sạc / phí: `Charging` cuối, chưa có thì lúc bắt đầu phiên. */
  episodeAt: Date;
  /** D và các mốc phụ, cùng lần tính với `idle`. */
  start: IdleCountStart;
  /** Súng đã rút / đã có phiên kế tiếp (`connectorReleased`). */
  released: boolean;
  /** Biểu phí của snapshot; null = không có snapshot. */
  fee: VersionIdleFee | null;
}

/**
 * T253 phần D — `idle` và `notices` cho `GET /sessions/{id}/progress`. Chỉ đọc. Phiên chưa dừng mà
 * đang sạc bình thường (không có `SuspendedEV` sau `Charging` cuối) thì không đọc thêm SoC / kết nối.
 * T271-B dùng lại đúng hàm này cho vòng quét thông báo và lần kiểm lại trước khi gửi.
 */
export async function loadIdleProgress(
  c: Querier,
  s: IdleProgressRef,
  now: Date,
  fullSoc: number | null,
): Promise<IdleProgressResult> {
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
  let input: IdleLiveInput;
  if (!s.receivedStoppedAt && !pausedAfterLastCharging(statuses, s.connectorNo, now)) {
    input = {
      ...common,
      statuses,
      lastSoc: null,
      connections: [],
      nextSessionStartedAt: null,
      final: null,
    };
  } else {
    const statement = s.receivedStoppedAt ? await loadIdleFeeStatement(c, s.sessionId) : null;
    input = {
      ...common,
      ...(await loadIdleEvidence(c, s, now, statuses)),
      final: statement?.state === 'final' ? statement : null,
    };
  }
  return buildIdleProgress(input, s.receivedStartedAt);
}

/** Phần thuần của `loadIdleProgress`: từ dữ liệu đã đọc ra kết quả (test dựng thẳng được). */
export function buildIdleProgress(
  input: IdleLiveInput,
  receivedStartedAt: Date,
): IdleProgressResult {
  const { idle, notices } = idleLive(input);
  const episodeAt = lastChargingAt(input) ?? receivedStartedAt;
  return {
    idle,
    notices: notices.map((n) => ({
      ...n,
      episode_at: (n.kind === 'target_soc_reached' ? receivedStartedAt : episodeAt).toISOString(),
    })),
    episodeAt,
    start: idleCountStart(input),
    released: connectorReleased(input),
    fee: input.fee,
  };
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
