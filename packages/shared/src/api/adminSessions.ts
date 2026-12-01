/**
 * T151 — Admin tra phiên và sửa số tiền phiên bằng bút toán bù. Types only, snake_case as on the wire.
 * Source: apps/csms/src/operator-api/admin-sessions.ts (contract §3.9 / §3.9a).
 */

/** One session in GET /api/admin/v1/sessions (`SessionListItem` + T151 fields). */
export interface AdminSessionItem {
  id: string;
  transaction_no: number;
  charge_point_id: string;
  serial_number: string;
  connector_no: number;
  id_tag: string;
  origin: string;
  payment_mode: 'csms_billed' | 'unattributed';
  status: string;
  started_at: string;
  ended_at: string | null;
  meter_start_wh: number;
  meter_stop_wh: number | null;
  energy_wh: number | null;
  stop_reason: string | null;
  delivered_offline: boolean;
  /** Charged amount (`session_debit`), null when not settled. */
  debit_vnd: number | null;
  driver: { id: string; email: string | null } | null;
  site_id: string | null;
  site_name: string | null;
  /** Sum of the corrections so far. */
  corrected_vnd: number;
}

export interface AdminSessionPage {
  items: AdminSessionItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface CreditCorrectionActor {
  id: string;
  email: string;
}

/** One correction of a session (a `session_correction` ledger row). */
export interface CreditCorrection {
  id: string;
  created_at: string;
  amount_vnd: number;
  balance_after_vnd: number;
  created_by: CreditCorrectionActor;
  note: string;
  points_reversed: number;
  /** Points owed but no longer in the account (skipped, never negative). */
  points_not_reversed: number;
}

export type CorrectionBlockedReason = 'session_not_billed' | 'account_closed' | 'fully_corrected';

/** GET /api/admin/v1/sessions/{id}. */
export interface AdminSessionDetail extends AdminSessionItem {
  cp_started_at: string;
  cp_stopped_at: string | null;
  points_earned: number | null;
  /** debit − corrected; 0 when the session cannot be corrected. */
  correctable_vnd: number;
  correction_blocked_reason: CorrectionBlockedReason | null;
  corrections: CreditCorrection[];
}

/** Body of POST /api/admin/v1/sessions/{id}/credit-corrections (+ header Idempotency-Key). */
export interface CreditCorrectionRequest {
  amount_vnd: number;
  /** 10–500 characters after trim. */
  note: string;
}

/** 201 (written) or 200 (same key + same content resent). */
export interface CreditCorrectionResult {
  id: string;
  session_id: string;
  amount_vnd: number;
  balance_after_vnd: number;
  points_reversed: number;
  points_not_reversed: number;
  /** Corrected total up to this correction. */
  corrected_vnd: number;
  correctable_vnd: number;
  created_by: CreditCorrectionActor;
  note: string;
  created_at: string;
}
