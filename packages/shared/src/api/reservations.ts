export type ReservationScope = 'operator' | 'admin';
export type ReservationStatus =
  'active' | 'fulfilled' | 'cancelled_free' | 'cancelled_late' | 'expired_no_show' | 'voided';
export type CancellationResult =
  | 'pending'
  | 'unknown'
  | 'accepted'
  | 'rejected'
  | 'offline'
  | 'cancelled'
  | 'expired_unconfirmed'
  | 'superseded';
export interface ReservationCancellation {
  cause: 'driver' | 'operator';
  reason?: string | null;
  result: CancellationResult;
  requested_at: string;
  message_code?: string;
}
export interface ReservationRow {
  id: string;
  reservation_no: number;
  status: ReservationStatus;
  delivery_state: string;
  expiry_reason: string | null;
  cancellation: ReservationCancellation | null;
  created_at: string;
  expires_at: string;
  updated_at: string;
  driver_id: string;
  driver_name?: string | null;
  site_id: string;
  charge_point_id?: string;
  display_code: string | null;
  connector_no: number;
  held_vnd: number;
  fee_vnd: number;
  eta_seconds: number | null;
  tariff_band: string | null;
  buffer_minutes: number | null;
  hold_minutes: number | null;
  policy_version: string | null;
  hold_mode: string | null;
  no_show_fee_vnd: number | null;
  late_cancel_fee_vnd: number | null;
}
export interface ReservationNote {
  operational_note: string | null;
  note_version: number;
  note_updated_at: string | null;
}
export interface ReservationDetail extends ReservationRow, ReservationNote {
  vehicle: { id: string; brand: string | null; model_name: string | null } | null;
  site: { id: string; name: string; address: string | null };
  charge_point: { id: string; display_code: string | null };
  connector: { id: string; number: number; type: string };
  history_complete: boolean;
}
export interface ReservationPage<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}
export interface ReservationQuery {
  status?: string;
  site_id?: string;
  driver_id?: string;
  driver_q?: string;
  date_from?: string;
  date_to?: string;
  sort?: string;
  order?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}
export type ReservationCollection =
  'events' | 'actions' | 'transactions' | 'sessions' | 'connectors';
export interface ReservationCollectionQuery {
  type?: string;
  status?: string;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}
export interface ReservationEvent {
  id: string;
  event: string;
  from_status: ReservationStatus | null;
  to_status: ReservationStatus | null;
  occurred_at: string;
  expiry_reason: string | null;
  cancellation: ReservationCancellation | null;
}
export interface ReservationAction {
  id: string;
  actor_id: string;
  note: string | null;
  recorded_at: string;
}
export interface ReservationTransaction {
  id: string;
  type: string;
  amount_vnd: string | number;
  created_at: string;
}
export interface ReservationSession {
  id: string;
  transaction_no: number;
  status: string;
  origin: string;
  payment_mode: string;
  started_at: string;
  ended_at: string | null;
  statement: {
    session_id: string;
    energy_wh: number;
    amount_vnd: string | number;
    created_at: string;
  } | null;
}
export interface ReservationConnector {
  id: string;
  number: number;
  type: string;
  status: string;
}
export interface ReservationCollections {
  events: ReservationEvent;
  actions: ReservationAction;
  transactions: ReservationTransaction;
  sessions: ReservationSession;
  connectors: ReservationConnector;
}
export interface ReservationCancelResponse {
  reservation_no: number;
  outcome: CancellationResult;
  action: ReservationCancellation & { id: string };
}
