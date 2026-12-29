/**
 * T228 — Admin customer page and account status history: types only, snake_case as on the wire.
 * Sources: apps/csms/src/operator-api/admin-customers.ts (GET …/users/{id}/…),
 * admin-user-actions.ts + billing/admin-account-closure.ts (POST …/users/{id}/close).
 */
import type { RfidCard } from './rfidCards.js';
import type { UserAccount, UserAccountStatus } from './users.js';

/** `{items,total,page,page_size}` of the customer routes (`page`, `page_size` ≤ 100). */
export interface CustomerPage<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface CustomerPageQuery {
  id: string;
  page?: number;
  page_size?: number;
}

export type AccountStatusEvent = 'lock' | 'unlock' | 'self_close' | 'admin_close';

/** GET /api/admin/v1/users/{id}/status-events (OpenAPI `UserStatusEvent`), any role. */
export interface UserStatusEvent {
  id: string;
  event: AccountStatusEvent;
  from_status: UserAccountStatus;
  to_status: UserAccountStatus;
  /** Admin's note, or a fixed system reason (`driver_self_close`). */
  reason: string;
  actor: { id: string; email: string; full_name: string };
  created_at: string;
}

/** GET …/credit-transactions — same shape as the app's credit ledger. */
export interface CustomerCreditTransaction {
  transaction_id: string;
  entry_no: number;
  transaction_type: string;
  amount_vnd: number;
  balance_after_vnd: number;
  session_id: string | null;
  top_up_id: string | null;
  reservation_id: string | null;
  adjustment_reason: string | null;
  created_at: string;
}

/** GET …/top-ups */
export interface CustomerTopUp {
  top_up_id: string;
  status: 'pending' | 'credited' | 'failed' | 'expired' | 'refunded';
  amount_vnd: number;
  points_redeemed: number;
  points_discount_vnd: number;
  amount_paid_vnd: number;
  gateway_reference: string;
  created_at: string;
  completed_at: string | null;
  exception_kind: string | null;
  refund_status: 'requested' | 'done' | 'failed' | null;
  invoice: { status: string; invoice_no: string | null; issued_at: string | null } | null;
}

/** GET …/refunds — refunds and credit adjustments in one list. */
export interface CustomerRefund {
  type: 'refund' | 'adjustment';
  id: string;
  /** `refunds.kind` or `credit_transactions.adjustment_reason`. */
  reason: string;
  /** Refund: amount refunded (positive); adjustment: signed ledger amount. */
  amount_vnd: number;
  status: string | null;
  top_up_id: string | null;
  session_id: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

/** GET …/loyalty — summary as the app's GET /loyalty, plus one page of history. */
export interface CustomerLoyalty extends CustomerPage<CustomerLoyaltyEntry> {
  summary: {
    status: 'none' | 'active';
    points_available: number;
    points_expiring_soon: number;
    expiring_within_days: number;
    expiring_soon: { expires_at: string; points: number }[];
    points_earned_total: number;
    points_redeemed_total: number;
    as_of: string;
  };
}

export interface CustomerLoyaltyEntry {
  transaction_id: string;
  entry_no: number;
  transaction_type: string;
  points: number;
  expires_at: string | null;
  session_id: string | null;
  top_up_id: string | null;
  created_at: string;
}

/** GET …/vehicles — removed vehicles included. */
export interface CustomerVehicle {
  vehicle_id: string;
  vehicle_model_id: string;
  plate_number: string;
  is_default: boolean;
  brand: string;
  model_name: string;
  connector_type: string | null;
  removed: boolean;
  removed_at: string | null;
  created_at: string;
}

/** GET …/rfid-cards — the RFID list of that driver. */
export type CustomerRfidCard = RfidCard;

/** One reason the Admin cannot close the account yet (409 `account_closure_blocked`). */
export type ClosureBlocker =
  | { code: 'top_up_pending'; top_up_id: string }
  | { code: 'session_unsettled'; session_id: string }
  | { code: 'session_unsettled'; intent_id: string }
  /** T253: the session is settled but its idle fee is not final yet (gun still in the car). */
  | { code: 'connector_not_released'; session_id: string }
  | { code: 'rfid_hold'; session_id: string }
  /** T228b: a booking still holding credit; the Admin waits for it to expire (no Admin cancel). */
  | { code: 'reservation_active'; reservation_no: number };

/** POST /api/admin/v1/users/{id}/close → 200 */
export interface CloseAccountResult {
  user: UserAccount;
  /** Wallet balance at closing (may be negative); the wallet itself is unchanged. */
  balance_vnd: number;
  /** Billing Exceptions item created when the balance is not 0. */
  closure_review_id: string | null;
  cards_blocked: number;
}

/**
 * T236 — the only way to a driver's full PII: Admin, with a reason, logged in `pii_access_log`
 * (apps/csms/src/operator-api/admin-pii.ts). Every other Operator / Admin route sends it masked.
 */
export type PiiField = 'full_name' | 'email' | 'phone_number' | 'plate_numbers' | 'rfid_uids';

/** POST /api/admin/v1/users/{id}/pii-reveal body: `reason` 10–500 characters after trim. */
export interface PiiRevealRequest {
  fields: PiiField[];
  reason: string;
}

/** → 200: only the fields asked for, plus the log row just written. */
export interface PiiReveal {
  driver_id: string;
  full_name?: string;
  email?: string;
  phone_number?: string | null;
  plate_numbers?: { vehicle_id: string; plate_number: string; removed_at: string | null }[];
  rfid_uids?: { card_id: string; card_identifier: string }[];
  access_log: { id: string; created_at: string };
}

/** GET /api/admin/v1/users/{id}/pii-access-log, newest first. */
export interface PiiAccessLogEntry {
  id: string;
  admin: { id: string; email: string };
  fields: PiiField[];
  reason: string;
  created_at: string;
}
