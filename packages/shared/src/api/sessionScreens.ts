/**
 * T223 — "Phiên sạc" list and detail screens (Operator and Admin). Types only, snake_case as on the
 * wire. Contracts: T222 (list filters, status history, admin detail adds meter_values / pauses /
 * reconciliation_records) and T221 (tariff segments, rounding, adjustments, pricing note). Fields
 * those tasks add are optional so the screens still work against a CSMS without them.
 */
import type { CorrectionBlockedReason, CreditCorrection } from './adminSessions.js';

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
  from?: string;
  to?: string;
  q?: string;
  page?: number;
  page_size?: number;
}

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

/** T221: one tariff band the session was priced in. Σ amount_vnd + rounding_vnd = debit. */
export interface SessionTariffSegment {
  /** Tariff band name (e.g. "Giờ cao điểm"). */
  label: string;
  from: string;
  to: string;
  energy_wh: number;
  price_per_kwh_vnd: number;
  amount_vnd: number;
}

/** GET /api/operator/v1/sessions/{id} and GET /api/admin/v1/sessions/{id}. */
export interface SessionDetailView extends SessionRow {
  cp_started_at?: string | null;
  cp_stopped_at?: string | null;
  billing_mode?: SessionChargeMode | null;
  limit_value?: number | null;
  vehicle?: { model_name: string | null; plate_number?: string | null } | null;
  meter_values?: SessionMeterValue[];
  pauses?: SessionPause[];
  reconciliation_records?: SessionReconciliationRecord[];
  /** T221. */
  segments?: SessionTariffSegment[];
  rounding_vnd?: number | null;
  /** T221: why the whole session was priced in one band (charger clock not trusted). */
  pricing_note?: string | null;
  /** T221: amount edits of the session (same shape as the Admin `corrections`). */
  adjustments?: CreditCorrection[];
  points_earned?: number | null;
  /** Unattributed sessions that can only be closed (BR-P08), as in the screen 23 queue. */
  not_assignable_reason?: 'free_vend_not_billable' | 'wallet_card_not_billable' | null;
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

/** GET /api/{operator|admin}/v1/sessions/{id}/status-history — oldest first, whole history. */
export interface SessionStatusHistory {
  items: SessionStatusChange[];
}
