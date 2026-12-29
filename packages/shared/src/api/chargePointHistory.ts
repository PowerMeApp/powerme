/**
 * T225 / T227 — charge point and connector history, connector operation (suspend / resume) and the
 * lifecycle actions that now need a reason. Types only, snake_case as on the wire, as the routes
 * of T225 (merged) and T227 return them. Charge point history routes return at most the latest 100
 * rows; connector history routes are paged (T226: `page`, `page_size` 1–100, default 50).
 */
import type { ChargePointLifecycle, ConnectorStatus } from './monitoring.js';

/** STM-3 transition name (charge_point_lifecycle_events.event). */
export type ChargePointLifecycleEventName =
  'REGISTER' | 'ACTIVATE' | 'FIRST_CONNECT' | 'DISABLE' | 'ENABLE' | 'DECOMMISSION' | (string & {});

/** GET /api/{operator|admin}/v1/charge-points/{id}/lifecycle-events — one STM-3 transition. */
export interface ChargePointLifecycleEvent {
  id: string;
  /** null for REGISTER (the record is created). */
  from: ChargePointLifecycle | null;
  to: ChargePointLifecycle;
  event: ChargePointLifecycleEventName;
  /** null for the system / the charge point (FIRST_CONNECT). */
  actor_user_id: string | null;
  /** Not sent by T225 yet; the dashboard falls back to "Người dùng #id". */
  actor_name?: string | null;
  reason: string | null;
  at: string;
}
export interface ChargePointLifecycleEventList {
  items: ChargePointLifecycleEvent[];
  total: number;
  page: number;
  page_size: number;
}

/** GET …/charge-points/{id}/connections — one OCPP WebSocket connection (epoch). */
export interface ChargePointConnection {
  epoch: number;
  opened_at: string;
  /** null while still connected. */
  closed_at: string | null;
  /** Why the socket closed (close code text, `heartbeat_timeout`, `replaced`…). */
  close_reason?: string | null;
  remote_address?: string | null;
}
/** Filters of the two charge point histories; `state` = resulting lifecycle, or open / closed. */
export interface ChargePointHistoryQuery {
  from?: string;
  to?: string;
  state?: string;
}
export interface ChargePointConnectionList {
  items: ChargePointConnection[];
  total: number;
  page: number;
  page_size: number;
}

/** T227: operational status set by the Operator, separate from the OCPP status. */
export type ConnectorOperationalStatus = 'operative' | 'suspended';

/**
 * T226: one page of a connector history route (`?page=&page_size=`, page_size 1–100, default 50),
 * newest first. Filters (`from` / `to` plus the route's own one, see the *Query types) are applied
 * on the server before counting and paging: `total` counts the rows that match them.
 */
export interface ConnectorHistoryPage<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

/**
 * GET …/connectors/{id}/status-history (T227, paged T226) — rows of connector_status_events, newest
 * first. `previous_status` is taken over the whole history, so it is right on older pages too.
 */
export interface ConnectorStatusEvent {
  id: string;
  connector_no: number;
  status: ConnectorStatus;
  error_code: string | null;
  vendor_error_code?: string | null;
  info?: string | null;
  /** Time on the charge point's clock (may be wrong). */
  cp_timestamp: string | null;
  /** When the CSMS received it: the time the dashboard shows. */
  received_at: string;
  unexpected_transition?: boolean;
  /** Status of the connector's previous event (by received_at); null for its first event. */
  previous_status: ConnectorStatus | null;
}
export interface ConnectorStatusEventList extends ConnectorHistoryPage<ConnectorStatusEvent> {
  /** Events flagged `unexpected_transition` in the whole history (ignores filters and page). */
  unexpected_total: number;
}

/** Day window of a connector history (RFC 3339; `from` inclusive, `to` exclusive, from < to). */
export interface ConnectorHistoryRange {
  from?: string;
  to?: string;
}
/** Filters of GET …/connectors/{id}/status-history: `to_status` = the status reported. */
export interface ConnectorStatusHistoryQuery extends ConnectorHistoryRange {
  to_status?: ConnectorStatus;
}
/** Filters of GET …/connectors/{id}/admin-events. */
export interface ConnectorAdminEventQuery extends ConnectorHistoryRange {
  kind?: ConnectorAdminEventKind;
}
/** Filters of GET …/connectors/{id}/fault-reports: `cleared` true = Đã xử lý, false = Đang mở. */
export interface ConnectorFaultReportQuery extends ConnectorHistoryRange {
  cleared?: 'true' | 'false';
}

export type ConnectorAdminEventKind = 'suspend' | 'resume' | 'specs_change';

/** GET …/connectors/{id}/admin-events — what the Operator changed on one connector. */
export interface ConnectorAdminEvent {
  id: string;
  kind: ConnectorAdminEventKind;
  /**
   * suspend / resume: `{operational_status}`; specs_change: `{connector_type, max_power_kw,
   * rated_power_kw}` before and after.
   */
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actor_user_id: string | null;
  actor_name?: string | null;
  reason: string | null;
  at: string;
}
export type ConnectorAdminEventList = ConnectorHistoryPage<ConnectorAdminEvent>;

/**
 * GET …/connectors/{id}/fault-reports (T227, paged T226) — reports drivers sent for this connector,
 * newest first. No driver identity (by design). `cleared_at` set = handled.
 */
export interface ConnectorFaultReport {
  id: string;
  report_no: string;
  description: string;
  reported_at: string;
  fault_event_id: string | null;
  cleared_at: string | null;
}
export type ConnectorFaultReportList = ConnectorHistoryPage<ConnectorFaultReport>;

/** Body of disable / enable / decommission (T225) and connector suspend / resume (T227). */
export interface ReasonRequest {
  reason: string;
}

/**
 * T225 / T227: why the charge point did not confirm ChangeAvailability, as
 * `change_availability_<status>` (e.g. `change_availability_rejected`, `…_scheduled`, `…_timeout`).
 * The change is saved anyway; the dashboard shows a warning.
 */
export type AvailabilityWarningCode = `change_availability_${string}` | (string & {});

/** POST /api/operator/v1/connectors/{id}/suspend | resume */
export interface ConnectorOperationResult {
  connector_id: string;
  operational_status: ConnectorOperationalStatus;
  /** Only present when the charge point did not accept the command. */
  warnings?: AvailabilityWarningCode[];
}
