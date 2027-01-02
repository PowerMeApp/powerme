/**
 * T271-B — đọc một phiên cho thông báo: cột của phiên + `loadIdleProgress` (đúng hàm `progress` dùng).
 * Dùng chung cho vòng quét và lần kiểm lại trước khi gửi. Chỉ SELECT, không khoá.
 */
import type { PoolClient } from 'pg';
import { loadIdleProgress, type IdleProgressResult } from '../sessions/idle-evidence.js';
import type { NoticeSession } from './session-notice-plan.js';

type Querier = Pick<PoolClient, 'query'>;

/** Đồng hồ của vòng quét và lần kiểm lại (test thay được). */
export const SESSION_NOTICE_CLOCK = Symbol('SESSION_NOTICE_CLOCK');
export type NoticeClock = () => Date;
export const systemClock: NoticeClock = () => new Date();

/** Cột cần cho một phiên; `s` = sessions, `k` = connectors, `st` = sites, `n` = nhu cầu sạc của xe. */
export const NOTICE_SESSION_COLUMNS = `s.id::text AS id, s.driver_id::text AS driver_id,
  s.connector_id::text AS connector_id, s.charge_point_id::text AS charge_point_id, s.connector_no,
  s.received_started_at, s.received_stopped_at, s.delivered_offline, s.stop_reason,
  k.connector_type::text AS connector_type, st.site_name, n.full_soc`;

export interface NoticeSessionRow {
  id: string;
  driver_id: string | null;
  connector_id: string;
  charge_point_id: string;
  connector_no: number;
  received_started_at: Date;
  received_stopped_at: Date | null;
  delivered_offline: boolean;
  stop_reason: string | null;
  connector_type: string;
  site_name: string;
  full_soc: number | null;
}

/** Một phiên theo id (lần kiểm lại trước khi gửi); null = không có. */
export async function loadNoticeSessionRow(
  c: Querier,
  sessionId: number,
): Promise<NoticeSessionRow | null> {
  return (
    (
      await c.query<NoticeSessionRow>(
        `SELECT ${NOTICE_SESSION_COLUMNS}
         FROM sessions s JOIN connectors k ON k.id = s.connector_id
         JOIN charge_points cp ON cp.id = s.charge_point_id JOIN sites st ON st.id = cp.site_id
         LEFT JOIN session_ev_charging_needs n ON n.session_id = s.id
         WHERE s.id = $1`,
        [sessionId],
      )
    ).rows[0] ?? null
  );
}

export function noticeSession(r: NoticeSessionRow): NoticeSession {
  return {
    siteName: r.site_name,
    connectorNo: r.connector_no,
    receivedStartedAt: r.received_started_at,
    receivedStoppedAt: r.received_stopped_at,
    deliveredOffline: r.delivered_offline,
    fullSoc: r.full_soc === null ? null : Number(r.full_soc),
  };
}

export function loadNoticeProgress(
  c: Querier,
  r: NoticeSessionRow,
  now: Date,
): Promise<IdleProgressResult> {
  return loadIdleProgress(
    c,
    {
      sessionId: Number(r.id),
      chargePointId: r.charge_point_id,
      connectorId: r.connector_id,
      connectorNo: r.connector_no,
      receivedStartedAt: r.received_started_at,
      receivedStoppedAt: r.received_stopped_at,
      deliveredOffline: r.delivered_offline,
      stopReason: r.stop_reason,
      connectorType: r.connector_type,
    },
    now,
    r.full_soc === null ? null : Number(r.full_soc),
  );
}
