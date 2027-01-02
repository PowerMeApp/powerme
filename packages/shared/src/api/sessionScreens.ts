/**
 * T223 — "Phiên sạc" list and detail screens (Operator and Admin). Types only, snake_case as on the
 * wire. Contracts: T222 (list filters, status history, admin detail adds meter_values / pauses /
 * reconciliation_records) and T221 (tariff segments, rounding, adjustments, pricing note). Fields
 * those tasks add are optional so the screens still work against a CSMS without them.
 */
import type {
  CorrectionBlockedReason,
  CreditCorrection,
  SessionBreakdownFields,
} from './adminSessions.js';

/** STM-1 states (openapi `SessionStatus`). */
export type SessionStatus =
  | 'pending'
  | 'active'
  | 'paused'
  | 'stopping'
  | 'closed'
  | 'review'
  | 'reconciled'
  | 'orphaned'
  | 'failed';

/** openapi `PaymentMode`. */
export type SessionPaymentMode = 'csms_billed' | 'unattributed';

/** Driver charge mode (Driver API §17); `limit_value` is minutes / Wh / VND by mode. */
export type SessionChargeMode = 'full' | 'timed' | 'energy_kwh' | 'amount_vnd';

/**
 * Query of GET /api/operator/v1/sessions (without `queue`) and GET /api/admin/v1/sessions. The
 * Operator route is always limited to the staff's own site; `site_id`, `driver_id` and `q` are
 * Admin only. `from` / `to`: ISO instants, half-open [from, to) on `started_at`.
 */
export interface SessionListQuery {
  status?: SessionStatus;
  payment_mode?: SessionPaymentMode;
  site_id?: string;
  charge_point_id?: string;
  connector_id?: string;
  driver_id?: string;
  /** Sessions started with this RFID card. */
  rfid_card_id?: string;
  from?: string;
  to?: string;
  q?: string;
  /** T223, Operator only: just the sessions waiting for a staff decision. */
  needs_action?: boolean;
  page?: number;
  page_size?: number;
}

/** T223: a decision the Operator still has to take on a session (rules of screen 23's queues). */
export type SessionNeededAction = 'assign' | 'resolve';

/** One row of either list (openapi `SessionListItem`; the Admin route adds driver / site / money). */
export interface SessionRow {
  id: string;
  transaction_no: number;
  charge_point_id: string;
  serial_number: string;
  display_code?: string | null;
  connector_no: number;
  connector_id?: string | null;
  /** BR-P05: only roles allowed to see it get it. */
  id_tag?: string;
  origin: string;
  payment_mode: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  meter_start_wh?: number;
  meter_stop_wh?: number | null;
  energy_wh: number | null;
  stop_reason?: string | null;
  delivered_offline?: boolean;
  has_conflict?: boolean;
  /** `session_debit`, null when not settled. */
  debit_vnd?: number | null;
  driver?: { id: string; email: string | null; full_name?: string | null } | null;
  site_id?: string | null;
  site_name?: string | null;
  /** Sum of the amount corrections so far. */
  corrected_vnd?: number;
  /** T253: idle fee charged; null = not final yet or no tariff snapshot. */
  idle_fee_vnd?: number | null;
  idle_minutes?: number | null;
  /**
   * T223, Operator list only: `assign` = stopped without a driver and not decided yet (Gán tài xế /
   * Đóng); `resolve` = in review (Chốt đối soát). Empty = nothing to decide.
   */
  needs_action?: SessionNeededAction[];
  /** T223, Operator list: set = the session can only be closed, not assigned (BR-P08). */
  not_assignable_reason?: 'free_vend_not_billable' | 'wallet_card_not_billable' | null;
}

export interface SessionRowPage {
  items: SessionRow[];
  total: number;
  page: number;
  page_size: number;
}

/** openapi `MeterValue`. */
export interface SessionMeterValue {
  id: string;
  cp_timestamp: string;
  received_at: string;
  measurand: string;
  value: number;
  unit?: string | null;
  context?: string | null;
  phase?: string | null;
  replayed: boolean;
}

/**
 * GET /api/{operator|admin}/v1/sessions/{id}/energy-series: the whole session for the energy chart,
 * oldest first. At most 500 evenly spaced points per line; `*_total` counts the real samples.
 */
export interface SessionEnergySeries {
  energy: { at: string; kwh: number }[];
  energy_total: number;
  power: { at: string; kw: number }[];
  power_total: number;
  /** Samples the charge point sent again after a reconnect. */
  replayed_total: number;
}

// ---- T252: Session Telemetry Inspector (UI-51, FR-26, BR-P75/P76) ----

export type TelemetryMeasurand =
  | 'Energy.Active.Import.Register'
  | 'Power.Active.Import'
  | 'Power.Offered'
  | 'Current.Import'
  | 'Current.Offered'
  | 'Voltage'
  | 'SoC'
  | 'Temperature';
/** BR-P76; null = no reason found (or not enough data). */
export type PowerLimitReason =
  'battery_nearly_full' | 'station_limiting_power' | 'station_sharing_power' | null;

export interface TelemetryPoint {
  at: string;
  value: number;
  /** `ocpp_message_log.id` of the MeterValues frame; null for samples before migration 0054. */
  frame_id: string | null;
  replayed: boolean;
}

/** GET …/sessions/{id}/telemetry-series. */
export interface SessionTelemetrySeries {
  lines: {
    measurand: TelemetryMeasurand;
    unit: 'kWh' | 'kW' | 'A' | 'V' | '%' | '°C';
    total: number;
    points: TelemetryPoint[];
  }[];
  /** `after` for the T249 socket: only samples newer than this history. */
  cursor: string;
  meter_start_wh: number;
  max_points: number;
  replayed_total: number;
  /** Only where the reason changed. */
  reasons: { at: string; frame_id: string | null; reason: PowerLimitReason }[];
  current_reason: PowerLimitReason;
}

/** One sample pushed by `wss …/sessions/{id}/telemetry` (T249, docs/api/session-telemetry.md). */
export interface LiveTelemetrySample {
  id: string;
  cp_timestamp: string;
  received_at: string;
  measurand: string;
  value: string | number;
  unit: string | null;
  context?: string | null;
  phase: string | null;
  replayed: boolean;
  message_log_id: string | null;
  power_limit_reason: PowerLimitReason;
}

export interface SessionOcppFrame {
  id: string;
  direction: 'in' | 'out';
  /** 2 CALL, 3 CALLRESULT, 4 CALLERROR; null for a frame that could not be parsed. */
  message_type: 2 | 3 | 4 | null;
  unique_id: string;
  /** A reply carries the action of its CALL. */
  action: string | null;
  cp_timestamp: string | null;
  received_at: string;
  replayed: boolean | null;
  validation_error: string | null;
}

export interface SessionOcppFramePage {
  items: SessionOcppFrame[];
  total: number;
  page: number;
  page_size: number;
  /** Actions present in the session, for the filter. */
  actions: string[];
}

/** GET …/ocpp-frames/{frameId}: the frame (idTag masked, T236) and its CALL or reply. */
export interface SessionOcppFrameView {
  frame: SessionOcppFrame & { raw: unknown };
  pair: (SessionOcppFrame & { raw: unknown }) | null;
}

/** One pause of the session (StatusNotification SuspendedEV / SuspendedEVSE). */
export interface SessionPause {
  paused_at: string;
  resumed_at: string | null;
  pause_cause: 'ev' | 'evse' | string;
}

/** openapi `ReconciliationRecord`. */
export interface SessionReconciliationRecord {
  id: string;
  session_id: string;
  transaction_no?: number | null;
  record_type: string;
  kind: string;
  gap_start?: string | null;
  gap_end?: string | null;
  energy_difference_wh?: number | null;
  reviewed: boolean;
  resolution?: string | null;
  created_at: string;
}

/** GET /api/operator/v1/sessions/{id} and GET /api/admin/v1/sessions/{id}. */
/**
 * T221 / T259 fields (`segments`, `gross_vnd`, `rounding_vnd`, `discounts`, `credit_capped_vnd`) come from
 * `SessionBreakdownFields`; optional so the screen still opens against an older CSMS.
 */
export interface SessionDetailView extends SessionRow, Partial<SessionBreakdownFields> {
  cp_started_at?: string | null;
  cp_stopped_at?: string | null;
  billing_mode?: SessionChargeMode | null;
  limit_value?: number | null;
  vehicle?: { model_name: string | null; plate_number?: string | null } | null;
  /**
   * T222: at most the 100 newest rows of each, with the full count in `*_total`. Admin gets all
   * three; the Operator detail gets `meter_values` only since T241 (absent on an older CSMS).
   */
  meter_values?: SessionMeterValue[];
  meter_values_total?: number;
  pauses?: SessionPause[];
  pauses_total?: number;
  reconciliation_records?: SessionReconciliationRecord[];
  reconciliation_records_total?: number;
  /** T221: why the whole session was priced in one band (charger clock not trusted). */
  pricing_note?: string | null;
  /** T221: amount edits of the session (same shape as the Admin `corrections`). */
  adjustments?: CreditCorrection[];
  points_earned?: number | null;
  /** Admin route (T151). */
  correctable_vnd?: number;
  correction_blocked_reason?: CorrectionBlockedReason | null;
  corrections?: CreditCorrection[];
}

/** One row of `session_status_history`. */
export interface SessionStatusChange {
  id: string;
  /** null = first state. */
  from_status: string | null;
  to_status: string;
  /** State machine event, e.g. START_TRANSACTION, STATION_OFFLINE, OPERATOR_RESOLVED. */
  event: string;
  /** `station`, `system`, or the user id of the staff / admin who decided. */
  actor: string;
  /** Email of the user when `actor` is a user id. */
  actor_email?: string | null;
  note: string | null;
  occurred_at: string;
}

/**
 * GET /api/{operator|admin}/v1/sessions/{id}/status-history (T222): newest first, paged
 * (page_size default 50, max 100). No `actor_email` on the wire yet.
 */
export interface SessionStatusHistory {
  items: SessionStatusChange[];
  total: number;
  page: number;
  page_size: number;
}
