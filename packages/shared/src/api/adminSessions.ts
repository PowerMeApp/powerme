/**
 * T151 — Admin tra phiên và sửa số tiền phiên bằng bút toán bù. Types only, snake_case as on the wire.
 * Source: apps/csms/src/operator-api/admin-sessions.ts (contract §3.9 / §3.9a).
 */
import type { SessionMeterValue } from './sessionScreens.js';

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
  /** T253: idle fee charged (`idle_fee` row); null = not final yet or no tariff snapshot. */
  idle_fee_vnd: number | null;
  /** T253: idle minutes counted (incl. the free minutes); null = not final yet or no snapshot. */
  idle_minutes: number | null;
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

/** T221 — one part of the session inside one tariff window (data fixed at settlement). */
export interface SessionTariffSegment {
  /** tariff_periods.band. */
  label: 'off_peak' | 'normal' | 'peak';
  from: string;
  to: string;
  energy_wh: number;
  price_per_kwh_vnd: number;
  /** round_half_up(exact_amount_milli_vnd / 1000), rounded per line. */
  amount_vnd: number;
}

/** T259 (BR-P74) — what settlement took off; a part that took nothing off is null. */
export interface SessionDiscounts {
  plan: { plan_name: string; amount_vnd: number } | null;
  promotion: { promotion_code: string; amount_vnd: number } | null;
}

/**
 * T221 — tariff-window breakdown. Not settled yet → `segments: []` and nulls.
 * Invariant: Σ segments[].amount_vnd + rounding_vnd − discounts.plan − discounts.promotion
 * − credit_capped_vnd = debit_vnd.
 */
export interface SessionBreakdownFields {
  segments: SessionTariffSegment[];
  /** Whole session rounded once (BR-P45), before discounts and the credit cap. */
  gross_vnd: number | null;
  /** gross_vnd − Σ segments[].amount_vnd; may be negative. */
  rounding_vnd: number | null;
  /** T259: null until settled. */
  discounts: SessionDiscounts | null;
  /** gross_vnd − discounts − debited amount; 0 unless credit was short at settlement. */
  credit_capped_vnd: number | null;
}

/**
 * GET /api/operator/v1/sessions/{id} (T221): own site only, no driver details. T241 adds the 100
 * newest meter values (energy chart, read-only); pauses / reconciliation records stay Admin-only.
 */
export interface OperatorSessionDetail
  extends Omit<AdminSessionItem, 'driver'>, SessionBreakdownFields {
  cp_started_at: string;
  cp_stopped_at: string | null;
  meter_values: SessionMeterValue[];
  meter_values_total: number;
}

/**
 * GET /api/admin/v1/sessions/{id}. The API always returns the T221 breakdown; it is optional here only
 * so the dashboard's existing fixtures keep compiling until T223 uses it.
 */
export interface AdminSessionDetail extends AdminSessionItem, Partial<SessionBreakdownFields> {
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

/** T271-B: `GET /admin/v1/sessions/{id}/notifications` — một lần gửi push / email của phiên. */
export interface SessionNotificationItem {
  id: string;
  kind: 'target_soc_reached' | 'charging_ended' | 'idle_grace_ending' | 'idle_fee_started';
  channel: 'push' | 'email';
  title: string;
  body: string;
  /** Mốc thật của sự kiện (phần sau `@` của `notice_key`). */
  notice_at: string;
  /** Lần ngừng sạc mà thông báo thuộc về (`target_soc_reached`: lúc bắt đầu phiên). */
  episode_at: string;
  status: 'pending' | 'sent' | 'failed' | 'cancelled' | 'expired' | 'skipped';
  /** Mã lỗi / lý do huỷ (`connector_released`, `charging_resumed`, `fcm_unavailable`…); null = không có. */
  status_reason: string | null;
  attempt_count: number;
  sent_at: string | null;
  created_at: string;
  /** Chỉ kênh `push`; email là null. */
  device_id: string | null;
  platform: 'android' | null;
}

export interface SessionNotificationList {
  items: SessionNotificationItem[];
}
