/**
 * T225 / T227 — charge point and connector history, connector operation (suspend / resume) and the
 * lifecycle actions that now need a reason. Types only, snake_case as on the wire. The CSMS routes
 * are not merged yet: fields the contracts do not name follow the OpenAPI naming and are optional.
 */
import type { ChargePointLifecycle, ConnectorStatus } from './monitoring.js';

/** STM-3 transition name (charge_point_lifecycle_events.event). */
export type ChargePointLifecycleEventName =
  'REGISTER' | 'ACTIVATE' | 'FIRST_CONNECT' | 'DISABLE' | 'ENABLE' | 'DECOMMISSION' | (string & {});

/** GET /api/{operator|admin}/v1/charge-points/{id}/lifecycle-events — one STM-3 transition. */
export interface ChargePointLifecycleEvent {
  id: string;
  charge_point_id: string;
  /** null for REGISTER (the record is created). */
  from: ChargePointLifecycle | null;
  to: ChargePointLifecycle;
  event: ChargePointLifecycleEventName;
  actor_user_id: string | null;
  /** Name or email of the actor; null for the system / the charge point. */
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
  connected_at: string;
  /** null while still connected. */
  disconnected_at: string | null;
  /** Why the socket closed (close code text, `heartbeat_timeout`, `replaced`…). */
  close_reason?: string | null;
  remote_address?: string | null;
}
export interface ChargePointConnectionList {
  items: ChargePointConnection[];
}

/** T227: operational status set by the Operator, separate from the OCPP status. */
export type ConnectorOperationalStatus = 'operative' | 'suspended';

/** GET …/connectors/{id}/status-history — from connector_status_events, newest first. */
export interface ConnectorStatusEvent {
  id: string;
  connector_id: string;
  /** Previous status when the CSMS sends it; otherwise the dashboard derives it. */
  previous_status?: ConnectorStatus | null;
  status: ConnectorStatus;
  error_code: string | null;
  at: string;
}
export interface ConnectorStatusEventList {
  items: ConnectorStatusEvent[];
}

export type ConnectorAdminEventKind = 'suspend' | 'resume' | 'specs_change';

/** GET …/connectors/{id}/admin-events — what the Operator changed on one connector. */
export interface ConnectorAdminEvent {
  id: string;
  connector_id: string;
  kind: ConnectorAdminEventKind;
  /** `specs_change`: connector_type / max_power_kw before and after; null for suspend / resume. */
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

/** GET …/connectors/{id}/fault-reports — reports drivers sent for this connector. */
export interface ConnectorFaultReport {
  id: string;
  connector_id: string;
  /** waiting | confirmed | rejected | expired … */
  status: string;
  description: string;
  reported_at: string;
  driver_name?: string | null;
}
export interface ConnectorFaultReportList {
  items: ConnectorFaultReport[];
}

/** Body of disable / enable / decommission (T225) and connector suspend / resume (T227). */
export interface ReasonRequest {
  reason: string;
}

/**
 * T225: why the charge point did not confirm ChangeAvailability. The lifecycle still changed;
 * the dashboard shows a warning.
 */
export type AvailabilityWarningCode =
  'availability_rejected' | 'availability_scheduled' | 'availability_no_response' | (string & {});
export interface AvailabilityWarning {
  code: AvailabilityWarningCode;
  detail?: string;
}

/** POST /api/operator/v1/connectors/{id}/suspend | resume */
export interface ConnectorOperationResult {
  connector_id: string;
  operational_status: ConnectorOperationalStatus;
  warning?: AvailabilityWarning | null;
}
