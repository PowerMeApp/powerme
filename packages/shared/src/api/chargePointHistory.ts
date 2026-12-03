/**
 * T225 / T227 — charge point and connector history, connector operation (suspend / resume) and the
 * lifecycle actions that now need a reason. Types only, snake_case as on the wire, as the routes
 * of T225 (merged) and T227 return them. History routes return at most the latest 100 rows.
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
export interface ChargePointConnectionList {
  items: ChargePointConnection[];
}

/** T227: operational status set by the Operator, separate from the OCPP status. */
export type ConnectorOperationalStatus = 'operative' | 'suspended';

/**
 * GET …/connectors/{id}/status-history (T227) — rows of connector_status_events, newest first, at
 * most 100. The previous status is not sent: the dashboard takes it from the row before.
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
}
export interface ConnectorStatusEventList {
  items: ConnectorStatusEvent[];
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
export interface ConnectorAdminEventList {
  items: ConnectorAdminEvent[];
}

/**
 * GET …/connectors/{id}/fault-reports (T227) — reports drivers sent for this connector, newest first,
 * at most 100. No driver identity (by design). `cleared_at` set = handled.
 */
export interface ConnectorFaultReport {
  id: string;
  report_no: string;
  description: string;
  reported_at: string;
  fault_event_id: string | null;
  cleared_at: string | null;
}
export interface ConnectorFaultReportList {
  items: ConnectorFaultReport[];
}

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
