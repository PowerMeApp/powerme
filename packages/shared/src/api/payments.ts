/**
 * T233 — Admin manual credit adjustments (four-eyes above a threshold), payment status history and
 * the "Giao dịch thanh toán" screen. Types only, snake_case as on the wire.
 * Sources: apps/csms/src/operator-api/admin-credit-adjustments.ts, admin-payments.ts,
 * apps/csms/src/billing/payments.query.ts (OpenAPI 0.25.0; refund detail and ledger filters: 0.27.0,
 * T233b).
 */
import type { ExceptionDriver, RefundKind, RefundQueueItem } from './billing.js';
import type { CustomerPage, CustomerPageQuery, CustomerTopUp } from './customers.js';

export type CreditAdjustmentStatus = 'pending_approval' | 'applied' | 'rejected';
export type ManualAdjustmentReason = 'compensation' | 'cs_promotion' | 'correction' | 'other';

/** POST /users/{id}/credit-adjustments body (plus header `Idempotency-Key`). */
export interface CreditAdjustmentRequest {
  /** Non-zero integer; negative takes credit away. */
  amount_vnd: number;
  reason_code: ManualAdjustmentReason;
  /** 10–500 characters after trim. */
  note: string;
}

/**
 * 201 (posted at once), 202 (above the threshold, waiting for another Admin), and the body of
 * approve / reject (200) and of the list.
 */
export interface CreditAdjustment {
  id: string;
  driver: { id: string; full_name: string; email: string };
  amount_vnd: number;
  reason_code: ManualAdjustmentReason;
  note: string;
  status: CreditAdjustmentStatus;
  created_by: { id: string; email: string };
  created_at: string;
  decided_by: { id: string; email: string } | null;
  decided_at: string | null;
  decision_note: string | null;
  credit_transaction_id: string | null;
  balance_after_vnd: number | null;
}

export type CreditAdjustmentPage = CustomerPage<CreditAdjustment>;

export interface CreditAdjustmentListQuery {
  status?: CreditAdjustmentStatus;
  page?: number;
  page_size?: number;
}

/** Shared list filters: VN calendar days `YYYY-MM-DD`, each end optional. */
export interface PaymentPageQuery {
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
  /** Top-ups and refunds: a column the API allows. */
  sort?: string;
  order?: 'asc' | 'desc';
}

export type InvoiceStatusFilter = 'requested' | 'issued' | 'failed' | 'needs_review' | 'none';

export interface PaymentTopUpsQuery extends PaymentPageQuery {
  status?: CustomerTopUp['status'];
  used_points?: boolean;
  invoice_status?: InvoiceStatusFilter;
  /** Exact `gateway_reference` / VNPay transaction no., or part of the driver's email. */
  q?: string;
}

/** GET /billing/top-ups item. */
export interface PaymentTopUp extends CustomerTopUp {
  gateway_transaction_no: string | null;
  driver: ExceptionDriver;
}

export interface PaymentRefundsQuery extends PaymentPageQuery {
  status?: 'requested' | 'done' | 'failed';
  kind?: RefundKind;
  /** Refund / top-up number, gateway numbers, or the driver. */
  q?: string;
}

/** GET /billing/refunds/all item: any status. */
export interface PaymentRefund extends Omit<RefundQueueItem, 'status'> {
  status: 'requested' | 'done' | 'failed';
  completed_at: string | null;
  gateway_refund_no: string | null;
}

export type CreditTransactionType =
  | 'top_up'
  | 'session_debit'
  | 'refund'
  | 'adjustment'
  | 'reservation_fee'
  /** T253: idle fee after charging (BR-P67), one per session. */
  | 'idle_fee'
  /** T259: membership plan fee (negative, no session / top-up / reservation). */
  | 'subscription_fee';

export interface PaymentLedgerQuery extends PaymentPageQuery {
  /** T233b: one driver (none → empty page). */
  driver_id?: string;
  transaction_type?: CreditTransactionType;
  adjustment_reason?: 'manual' | 'closure_non_refundable' | 'closure_waiver' | 'session_correction';
}

/** GET /billing/ledger item. */
export interface PaymentLedgerEntry {
  transaction_id: string;
  entry_no: number;
  transaction_type: string;
  amount_vnd: number;
  balance_after_vnd: number;
  session_id: string | null;
  top_up_id: string | null;
  reservation_id: string | null;
  adjustment_reason: string | null;
  /** Set on `manual` rows written by T233. */
  credit_adjustment_id: string | null;
  created_at: string;
  driver: ExceptionDriver;
}

export type PaymentStatusSource =
  'create' | 'ipn' | 'querydr' | 'expire' | 'admin' | 'recheck' | 'return' | 'system';

export interface PaymentStatusEvent {
  /** null when created. */
  from_status: string | null;
  to_status: string;
  source: PaymentStatusSource;
  actor: { id: string; email: string } | null;
  at: string;
}

/** GET /billing/top-ups/{id} */
export interface PaymentTopUpDetail {
  top_up: PaymentTopUp & {
    driver: ExceptionDriver & { email: string };
    expires_at: string;
    refunded_at: string | null;
    exception_reviewed_at: string | null;
    late_payment: {
      gateway_transaction_no: string;
      amount_vnd: number;
      paid_at: string;
      refunded_at: string | null;
    } | null;
  };
  /** The backend's answer to "may Admin press Kiểm tra lại" (`POST …/recheck`). */
  recheck_eligible: boolean;
  status_events: PaymentStatusEvent[];
  payment_conflicts: {
    id: string;
    gateway_transaction_no: string;
    amount_vnd: number;
    paid_at: string;
    source: 'ipn' | 'querydr' | 'recheck';
    reason: 'extra_payment' | 'amount_differs';
    created_at: string;
    reviewed_at: string | null;
    review_note: string | null;
  }[];
  invoice: {
    id: string;
    status: string;
    invoice_no: string | null;
    amount_vnd: number;
    vat_amount_vnd: number;
    vat_rate: number;
    issued_at: string | null;
    last_error_kind: string | null;
    last_error_message: string | null;
    created_at: string;
    adjustments: {
      id: string;
      refund_id: string | null;
      status: string;
      adjustment_no: number | null;
      amount_vnd: number;
      created_at: string;
    }[];
  } | null;
  refunds: (PaymentRefund & { status_events: PaymentStatusEvent[] })[];
  ledger_entries: PaymentLedgerEntry[];
}

/** T233b: GET /users/{id}/credit-transactions filters (same as the Driver API). */
export interface CustomerCreditTransactionsQuery extends CustomerPageQuery {
  transaction_type?: CreditTransactionType;
  from?: string;
  to?: string;
}

/**
 * T233b: how the ledger rows of a refund were found. `refund` = the top-up's own `refund` row
 * (written when Admin decided, not reversed when the refund fails) · `closure` = the one row of the
 * whole account closure, shared by all its refunds · `none` = late payment, never in the wallet.
 */
export type RefundLedgerScope = 'refund' | 'closure' | 'none';

/** GET /billing/refunds/{id} (T233b) */
export interface PaymentRefundDetail {
  /** Same shape as the list row, so the Billing Exceptions dialogs take it as is. */
  refund: PaymentRefund & { driver: ExceptionDriver & { email: string } };
  /** Admin who asked for the refund; null = the system (account closure). */
  requester: { id: string; email: string } | null;
  top_up: {
    top_up_id: string;
    status: CustomerTopUp['status'];
    amount_vnd: number;
    amount_paid_vnd: number;
    gateway_reference: string;
    gateway_transaction_no: string | null;
    created_at: string;
    completed_at: string | null;
  };
  /** Only for `account_closure` (the driver closed the account, T162). */
  closure: {
    closed_at: string;
    closure_refunded_at: string | null;
    closure_ref: string;
    refunds: {
      refund_id: string;
      top_up_id: string;
      amount_vnd: number;
      status: PaymentRefund['status'];
    }[];
  } | null;
  status_events: PaymentStatusEvent[];
  invoice_adjustment: {
    id: string;
    refund_id: string;
    status: string;
    adjustment_no: number | null;
    amount_vnd: number;
    created_at: string;
    e_invoice_id: string;
    /** Number of the original invoice. */
    invoice_no: string | null;
    issued_at: string | null;
    provider_adjustment_no: string | null;
    last_error_kind: string | null;
    last_error_message: string | null;
  } | null;
  ledger_scope: RefundLedgerScope;
  /** Text to show on the ledger tab (closure, late payment, failed top-up refund). */
  ledger_note: string | null;
  ledger_entries: PaymentLedgerEntry[];
  /** Which recording buttons apply now (STM-10, decided by the CSMS). */
  actions: { confirm: boolean; fail: boolean; redo: boolean };
}
