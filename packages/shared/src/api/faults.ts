/**
 * Operator fault API (FE-04a, WF-04, screen 21) — types only, snake_case as on the wire.
 * Source: apps/csms/src/operator-api/operator-faults.ts.
 */

/** How the FaultEvent was raised (D39): OCPP Faulted, charge point Offline > 900 s, driver report. */
export type FaultKind = 'faulted' | 'offline' | 'driver_report';
export type FaultStatus = 'raised' | 'acknowledged' | 'resetting' | 'resolved';
export type FaultSeverity = 'critical' | 'major' | 'minor' | 'none';
/** `status` filter of the list: `open` = not resolved, `all`, or one STM-6 status. */
export type FaultListStatus = 'open' | 'all' | FaultStatus;
/** STM-6 transitions an Operator can trigger: t2, t4, t7. */
export type FaultAction = 'acknowledge' | 'reset' | 'close';
export type ResetType = 'Soft' | 'Hard';

export interface OperatorFault {
  id: string;
  event_no: number;
  kind: FaultKind;
  /** FE-05: links to Charge Point Detail (screen 20). */
  charge_point_id: string;
  charge_point_serial: string;
  /** Charging Station name; null when the charge point has no site yet. */
  station_name: string | null;
  /** 0 = whole charge point; null = unknown connector. */
  connector_no: number | null;
  error_code: string | null;
  severity: FaultSeverity;
  hint: string;
  status: FaultStatus;
  raised_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  /** The last Reset command; `deadline` only while `resetting`. */
  reset: { command_id: string; status: string; deadline: string | null } | null;
  charge_point_online: boolean;
  /** Driver reports attached to this FaultEvent (F-05, BR-P42). */
  report_count: number;
  report_descriptions?: string[];
  /** Server-computed from STM-6 (D38); the dashboard keeps no copy of the state machine. */
  allowed_actions: FaultAction[];
}

/** GET /api/operator/v1/faults query. Server order (D39) is kept across pages. */
export interface OperatorFaultQuery {
  status?: FaultListStatus;
  /** FE-05: only this charge point. */
  charge_point_id?: string;
  /** Screen 21 "Mức độ": the severity shown on the row. */
  severity?: FaultSeverity;
  /** From 1 (contract §2.4). */
  page?: number;
  /** 1..100, default 50. */
  page_size?: number;
}

/** GET /api/operator/v1/faults — the contract's list shape (§2.4). */
export interface OperatorFaultList {
  items: OperatorFault[];
  /** Rows matching the filter for this Operator. */
  total: number;
  page: number;
  page_size: number;
}

/** POST /api/operator/v1/faults/{id}/acknowledge | close */
export interface FaultActionResponse {
  id: string;
  status: FaultStatus;
}

/** POST /api/operator/v1/faults/{id}/reset */
export interface ResetRequest {
  type: ResetType;
  /** Resend after 409 `sessions_active` to cut those sessions (D40). */
  force?: boolean;
}

export interface ResetResponse {
  fault_id: string;
  command_id: string;
  reset_status: 'Accepted' | 'Rejected';
  fault_status: FaultStatus | null;
  forced: boolean;
}

/** Extra fields of the 409 `sessions_active` error body. */
export interface SessionsActiveError {
  sessions: { connector_no: number; session_id: string }[];
}

/** Faults of each severity. */
export interface FaultSeverityCounts {
  critical: number;
  major: number;
  minor: number;
  none: number;
}

/**
 * GET /api/operator/v1/faults/stats?from=&to= and GET /api/admin/v1/faults/stats?from=&to=&operator_id=
 * (home page charts). FaultEvents raised in the period; days in Asia/Ho_Chi_Minh.
 * Source: apps/csms/src/operator-api/fault-stats.ts.
 */
export interface FaultStats {
  from: string;
  to: string;
  generated_at: string;
  totals: {
    raised: number;
    /** Of those raised in the period, how many are resolved now. */
    resolved: number;
    by_severity: FaultSeverityCounts;
    by_kind: Record<FaultKind, number>;
    /** Mean of resolved_at − raised_at over the resolved ones, in seconds; null when none. */
    mean_time_to_resolve_s: number | null;
  };
  /** Days with at least one fault, in order (the dashboard fills the others). */
  days: (FaultSeverityCounts & { day: string; total: number })[];
  /** Charge points with the most faults in the period (at most 5). */
  top_charge_points: {
    charge_point_id: string;
    serial_number: string;
    station_name: string | null;
    count: number;
  }[];
}

/**
 * GET /api/operator/v1/fault-reports?status=waiting (WF-04, screen 21 "Báo cáo chờ xác minh"): one
 * connector whose driver reports are still below BR-P42 — not yet a FaultEvent. It becomes one when
 * a second driver reports within 2 h, or the connector is Faulted / Unavailable / offline.
 */
export interface WaitingFaultReport {
  connector_id: string;
  charge_point_id: string;
  charge_point_serial: string;
  /** Code printed on the charge point; null before it is assigned. */
  display_code: string | null;
  station_name: string | null;
  connector_no: number;
  /** Last OCPP connector status, null when never reported. */
  connector_status: string | null;
  /** Distinct drivers among the waiting reports (BR-P42 needs 2). */
  driver_count: number;
  report_count: number;
  first_reported_at: string;
  last_reported_at: string;
  /** When the row leaves the list if nothing else happens (newest report + 2 h). */
  expires_at: string;
  latest_description: string;
  latest_report_id?: string;
}

export interface WaitingFaultReportList {
  items: WaitingFaultReport[];
  total: number;
  page: number;
  page_size: number;
}

/**
 * GET /api/{operator|admin}/v1/faults/{id} — screen 21 fault detail page. The list row plus what is
 * known about the fault: the StatusNotification that raised it, every driver report, who took it,
 * the Reset commands sent since it was raised, the session it interrupted and a timeline. Another
 * site's fault is 404 for an Operator; an Admin reads every fault with no `allowed_actions`.
 */
export interface OperatorFaultDetail extends OperatorFault {
  source: 'ocpp' | 'driver_report' | 'operator';
  /** Station of the charge point, for the station link; null before it is placed on a site. */
  site_id: string | null;
  /** For the connector drawer link (`?gun=`); null for a whole-charge-point fault. */
  connector_id: string | null;
  /** The session charging on that connector when the fault was raised (inferred, no FK). */
  session: {
    id: string;
    started_at: string;
    stopped_at: string | null;
    stop_reason: string | null;
  } | null;
  acknowledged_by: string | null;
  /** null for offline and driver-report faults (no StatusNotification raised them). */
  status_event: {
    status: string;
    error_code: string;
    vendor_error_code: string | null;
    info: string | null;
    cp_timestamp: string | null;
    received_at: string;
  } | null;
  reports: {
    report_no: number;
    /** Admin only (customer page link); null for an Operator. */
    driver_id: string | null;
    connector_no: number | null;
    description: string;
    reported_at: string;
    cleared_at: string | null;
  }[];
  resets: {
    command_id: string;
    type: ResetType;
    status: string;
    requested_at: string;
    sent_at: string | null;
    responded_at: string | null;
    requested_by: string | null;
    /** Why it failed or timed out, or a note such as "still faulted after the reboot". */
    error: string | null;
  }[];
  timeline: { at: string; event: 'raised' | 'acknowledged' | 'reset' | 'resolved' }[];
}
