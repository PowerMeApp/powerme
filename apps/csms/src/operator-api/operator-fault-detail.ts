/**
 * `GET /api/{operator|admin}/v1/faults/{id}`: everything known about one FaultEvent, for the fault
 * detail page of screen 21 (UC-OPS-03). The list row (`toDto`, same severity, hint and allowed
 * actions) plus:
 *   - `site_id`, `connector_id`: to link the station page and the connector drawer;
 *   - `session`: the session that was charging on that connector when the fault was raised (no FK:
 *     same connector, started before `raised_at`, not stopped before it), or null;
 *   - `reports`: every driver report attached to it, full text (driver id for Admin only: an
 *     Operator has no driver page);
 *   - `status_event`: what the charge point sent when the fault was raised (StatusNotification error
 *     code, vendor code, info) — null for offline and driver-report faults;
 *   - `acknowledged_by`: the staff member who took it;
 *   - `resets`: Reset commands sent to the charge point since the fault was raised;
 *   - `timeline`: raised / acknowledged / reset / resolved, oldest first.
 * An Operator sees only its own site's faults (T209, BR-P58): anything else is 404, as in the list.
 * An Admin reads every fault and never acts on one (`allowed_actions` is empty).
 */
import { FaultActionError, type FaultActions } from '../console/fault-actions.js';
import type { Db } from '../db/db.module.js';
import { OFFLINE_ERROR_CODE } from '../stations/faults/error-code-guide.js';
import { listFaults } from '../stations/faults/fault-queries.js';
import type { Principal } from '../users/roles-guard.js';
import { toDto } from './operator-faults.js';

const DETAIL_PATH = /^\/faults\/([1-9][0-9]{0,14})$/;
/** A StatusNotification up to this long after `raised_at` still counts as the one that raised it. */
const RAISE_MATCH_MS = 5_000;

/** `rest` = path after /api/operator/v1; the fault id, or null for another route. */
export function matchFaultDetailRoute(rest: string, query: URLSearchParams): number | null {
  const m = DETAIL_PATH.exec(rest);
  if (!m) return null;
  if ([...query.keys()].length > 0) throw new FaultActionError(400, 'invalid_input', 'query');
  return Number(m[1]);
}

interface ReportRow {
  report_no: string;
  driver_id: string | null;
  connector_no: number | null;
  description: string;
  reported_at: Date;
  cleared_at: Date | null;
}
interface StatusRow {
  status: string;
  error_code: string;
  vendor_error_code: string | null;
  info: string | null;
  cp_timestamp: Date | null;
  received_at: Date;
}
interface ResetRow {
  id: string;
  type: string | null;
  status: string;
  requested_at: Date;
  sent_at: Date | null;
  responded_at: Date | null;
  requested_by: string | null;
  error: string | null;
}
interface SessionRow {
  id: string;
  received_started_at: Date;
  received_stopped_at: Date | null;
  stop_reason: string | null;
}

export async function faultDetail(
  db: Db,
  principal: Principal,
  actions: FaultActions,
  faultId: number,
) {
  const admin = principal.role === 'admin';
  const [fault] = await listFaults(
    db,
    'all',
    1,
    admin ? undefined : Number(principal.operatorId),
    0,
    undefined,
    undefined,
    admin ? undefined : Number(principal.siteId),
    faultId,
  );
  if (!fault) throw new FaultActionError(404, 'fault_not_found', `fault ${faultId} not found`);
  const base = { ...toDto(fault, actions), ...(admin ? { allowed_actions: [] } : {}) };
  const iso = (d: Date | null) => d?.toISOString() ?? null;

  const [reports, statusRows, ack, resets, sessions] = await Promise.all([
    db.$client.query<ReportRow>(
      `SELECT r.report_no::text AS report_no,r.driver_id::text AS driver_id,c.connector_no,r.description,r.reported_at,r.cleared_at
         FROM fault_reports r LEFT JOIN connectors c ON c.id=r.connector_id
        WHERE r.fault_event_id=$1 ORDER BY r.reported_at,r.id`,
      [faultId],
    ),
    // Only an OCPP fault was raised by a StatusNotification; offline / driver report have none.
    fault.source === 'ocpp' && fault.errorCode !== OFFLINE_ERROR_CODE
      ? db.$client.query<StatusRow>(
          `SELECT status::text AS status,error_code,vendor_error_code,info,cp_timestamp,received_at
             FROM connector_status_events
            WHERE charge_point_id=$1 AND connector_no=$2 AND error_code<>'NoError'
              AND received_at <= $3::timestamptz + make_interval(secs => $4)
            ORDER BY received_at DESC,id DESC LIMIT 1`,
          [fault.chargePointId, fault.connectorNo ?? 0, fault.raisedAt, RAISE_MATCH_MS / 1000],
        )
      : Promise.resolve({ rows: [] as StatusRow[] }),
    db.$client.query<{ full_name: string }>(
      `SELECT u.full_name FROM fault_events fe JOIN users u ON u.id=fe.acknowledged_by WHERE fe.id=$1`,
      [faultId],
    ),
    db.$client.query<ResetRow>(
      `SELECT rc.id::text AS id,rc.payload->>'type' AS type,rc.status::text AS status,
              rc.requested_at,rc.sent_at,rc.responded_at,u.full_name AS requested_by,rc.error
         FROM remote_commands rc LEFT JOIN users u ON u.id=rc.requested_by
        WHERE rc.charge_point_id=$1 AND rc.action='Reset' AND rc.requested_at >= $2
          AND ($3::timestamptz IS NULL OR rc.requested_at <= $3)
        ORDER BY rc.requested_at,rc.id`,
      [fault.chargePointId, fault.raisedAt, fault.resolvedAt],
    ),
    // The session the fault interrupted: on this connector, running at `raised_at` (a fault stops
    // it, so its stop may be a few seconds after). A whole-charge-point fault matches none.
    fault.connectorId === null
      ? Promise.resolve({ rows: [] as SessionRow[] })
      : db.$client.query<SessionRow>(
          `SELECT s.id::text AS id,s.received_started_at,s.received_stopped_at,s.stop_reason
             FROM sessions s
            WHERE s.connector_id=$1 AND s.received_started_at <= $2
              AND (s.received_stopped_at IS NULL
                   OR s.received_stopped_at >= $2::timestamptz - make_interval(secs => $3))
            ORDER BY s.received_started_at DESC,s.id DESC LIMIT 1`,
          [fault.connectorId, fault.raisedAt, RAISE_MATCH_MS / 1000],
        ),
  ]);

  const status = statusRows.rows[0];
  const timeline: { at: string; event: 'raised' | 'acknowledged' | 'reset' | 'resolved' }[] = [
    { at: fault.raisedAt.toISOString(), event: 'raised' as const },
    ...(fault.acknowledgedAt
      ? [{ at: fault.acknowledgedAt.toISOString(), event: 'acknowledged' as const }]
      : []),
    ...resets.rows.map((r) => ({ at: r.requested_at.toISOString(), event: 'reset' as const })),
    ...(fault.resolvedAt
      ? [{ at: fault.resolvedAt.toISOString(), event: 'resolved' as const }]
      : []),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return {
    ...base,
    source: fault.source,
    site_id: fault.siteId === null ? null : String(fault.siteId),
    connector_id: fault.connectorId === null ? null : String(fault.connectorId),
    session: sessions.rows[0]
      ? {
          id: sessions.rows[0].id,
          started_at: sessions.rows[0].received_started_at.toISOString(),
          stopped_at: iso(sessions.rows[0].received_stopped_at),
          stop_reason: sessions.rows[0].stop_reason,
        }
      : null,
    acknowledged_by: ack.rows[0]?.full_name ?? null,
    status_event: status
      ? {
          status: status.status,
          error_code: status.error_code,
          vendor_error_code: status.vendor_error_code,
          info: status.info,
          cp_timestamp: iso(status.cp_timestamp),
          received_at: status.received_at.toISOString(),
        }
      : null,
    reports: reports.rows.map((r) => ({
      report_no: Number(r.report_no),
      driver_id: admin ? r.driver_id : null,
      connector_no: r.connector_no,
      description: r.description,
      reported_at: r.reported_at.toISOString(),
      cleared_at: iso(r.cleared_at),
    })),
    resets: resets.rows.map((r) => ({
      command_id: r.id,
      type: r.type === 'Hard' ? 'Hard' : 'Soft',
      status: r.status,
      requested_at: r.requested_at.toISOString(),
      sent_at: iso(r.sent_at),
      responded_at: iso(r.responded_at),
      requested_by: r.requested_by,
      error: r.error,
    })),
    timeline,
  };
}
