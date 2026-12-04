/**
 * Charging session words shared by screen 23 (queues) and the "Phiên sạc" list and detail pages
 * (T223): states, payment, origin, reconciliation kinds, amounts, and session error text. Raw codes
 * are never shown when a label exists.
 */
import type { SessionChargeMode, SessionPaymentMode, SessionStatus } from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';
import type { StateLabels } from '../../ui/HistoryTable';

/** STM-1 states → [label, tone]. */
export const SESSION_STATUS: StateLabels & Record<SessionStatus, readonly [string, string]> = {
  pending: ['Chờ bắt đầu', 'muted'],
  active: ['Đang sạc', 'ok'],
  paused: ['Tạm dừng', 'minor'],
  stopping: ['Đang dừng', 'minor'],
  orphaned: ['Mất kết nối', 'major'],
  closed: ['Đã kết thúc', 'muted'],
  review: ['Cần xem lại', 'major'],
  reconciled: ['Đã đối soát', 'ok'],
  failed: ['Không bắt đầu được', 'critical'],
};

/** Operator session list / page refresh while focused (new sessions to decide show up). */
export const SESSION_POLL_MS = 10_000;

/** States the session can still be charging in (no "Kết thúc" yet). */
export const RUNNING = new Set(['pending', 'active', 'paused', 'stopping', 'orphaned']);

/** How the session is paid, in plain words (raw `payment_mode` never shown). */
export const PAYMENT: Record<string, string> = {
  csms_billed: 'Tính tiền',
  unattributed: 'Không định danh',
  station_wallet: 'Thẻ ví tại trụ',
};
/** Filter options of `payment_mode` (contract enum). */
export const PAYMENT_FILTER: readonly (readonly [SessionPaymentMode, string])[] = [
  ['csms_billed', PAYMENT.csms_billed!],
  ['unattributed', PAYMENT.unattributed!],
];

export const ORIGIN: Record<string, string> = {
  rfid: 'Thẻ RFID',
  free_vend: 'Sạc miễn phí',
  app: 'App',
  app_qr: 'App (quét mã)',
  hmi_password: 'Mật khẩu trên trụ',
  remote: 'Lệnh từ xa',
};

export const CHARGE_MODE: Record<SessionChargeMode, string> = {
  full: 'Sạc đầy',
  timed: 'Theo thời gian',
  energy_kwh: 'Theo kWh',
  amount_vnd: 'Theo số tiền',
};

/** "Sạc đầy", "Theo kWh · 20 kWh"… from the mode and its limit. */
export function chargeModeText(
  mode: SessionChargeMode | null | undefined,
  limit: number | null | undefined,
): string {
  if (!mode) return '—';
  const label = CHARGE_MODE[mode] ?? mode;
  if (limit === null || limit === undefined || mode === 'full') return label;
  const value =
    mode === 'timed'
      ? `${limit.toLocaleString('vi-VN')} phút`
      : mode === 'energy_kwh'
        ? kwh(limit)
        : vnd(limit);
  return `${label} · ${value}`;
}

export const NOT_ASSIGNABLE: Record<string, string> = {
  free_vend_not_billable: 'Sạc miễn phí — không bao giờ tính tiền, chỉ đóng được',
  wallet_card_not_billable: 'Thẻ ví đã trả tại trụ — chỉ đóng được',
};

/** Reconciliation record kinds, in plain words; the raw detail stays in the tooltip. */
export const RECORD: Record<string, string> = {
  conflict: 'Số đo cuối không khớp chuỗi đo',
  meter_evidence_conflict: 'Bản tin lặp mang số đo khác',
  gap_detected: 'Mất liên lạc giữa phiên',
  gap_closed: 'Đã nối lại sau mất liên lạc',
  late_sample: 'Mẫu đo đến muộn',
  meter_gap: 'Thiếu mẫu đo',
  unknown_id_tag: 'Thẻ không xác định',
  orphan_stop: 'Kết thúc phiên không rõ phiên',
  replay: 'Bản tin gửi lại',
  duplicate: 'Bản tin trùng',
  tariff_clock_fallback: 'Đồng hồ trụ không tin được, tính một khung giá',
  tariff_clock_offset: 'Đã chỉnh lệch đồng hồ trụ',
  tariff_boundary_interpolated: 'Nội suy số đo ở ranh giới khung giá',
};

/** Why the session stopped (OCPP StopTransaction `reason`). */
export const STOP_REASON: Record<string, string> = {
  Local: 'Dừng tại trụ',
  Remote: 'Dừng từ xa',
  EVDisconnected: 'Rút súng',
  EmergencyStop: 'Dừng khẩn cấp',
  HardReset: 'Khởi động lại cứng',
  SoftReset: 'Khởi động lại mềm',
  PowerLoss: 'Mất điện',
  Reboot: 'Trụ khởi động lại',
  DeAuthorized: 'Thẻ bị từ chối',
  UnlockCommand: 'Lệnh mở khoá súng',
  Other: 'Lý do khác',
};

/** State machine events (session_status_history.event) → words. */
export const SESSION_EVENT: Record<string, string> = {
  REMOTE_START_ACCEPTED: 'Trụ nhận lệnh bắt đầu',
  START_TRANSACTION: 'Trụ báo bắt đầu phiên',
  START_TIMEOUT: 'Quá thời gian chờ bắt đầu',
  STATUS_SUSPENDED: 'Trụ / xe tạm dừng',
  STATUS_CHARGING: 'Sạc tiếp',
  STOP_REQUESTED: 'Có yêu cầu dừng',
  REMOTE_STOP_REJECTED: 'Trụ từ chối lệnh dừng',
  STOP_TRANSACTION: 'Trụ báo kết thúc phiên',
  RECONCILE_OK: 'Đối soát khớp',
  RECONCILE_CONFLICT: 'Đối soát có mâu thuẫn',
  STATION_OFFLINE: 'Trụ mất kết nối',
  HARD_CAP_EXCEEDED: 'Quá thời gian chờ trụ nối lại',
  OPERATOR_RESOLVED: 'Người vận hành chốt đối soát',
  LIVE_MESSAGE: 'Trụ nối lại',
  LATE_SAMPLE_CONFLICT: 'Mẫu đo đến muộn mâu thuẫn',
};

/** Who changed the state: the station, the CSMS, or the user (email when the API gives it). */
export function actorText(actor: string, email?: string | null): string {
  if (email) return email;
  if (actor === 'station') return 'Trụ báo';
  if (actor === 'system') return 'Hệ thống';
  return `Người dùng #${actor}`;
}

export const vnd = (n: number) => `${n.toLocaleString('vi-VN')} ₫`;

export const kwh = (wh: number | null | undefined) =>
  wh === null || wh === undefined
    ? '—'
    : `${(wh / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} kWh`;

/** Session-specific error text; anything else falls back to the shared messages. */
export function sessionError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'not_found':
      return 'Không tìm thấy phiên này trong các trụ sạc của đơn vị vận hành';
    case 'assignment_amount_changed':
      return 'Số tiền đã thay đổi. Hãy chọn lại tài xế để xem số tiền mới.';
    case 'driver_not_eligible':
      return 'Tài xế không hoạt động hoặc không có tín dụng sạc đang mở';
    case 'free_vend_not_billable':
    case 'wallet_card_not_billable':
      return 'Phiên này không tính tiền được — chỉ đóng được';
    case 'already_resolved':
      return 'Phiên đã có quyết định khác, danh sách đã được làm mới';
    case 'not_in_review':
      return 'Phiên không còn chờ xem lại, danh sách đã được làm mới';
    case 'not_unattributed':
      return 'Phiên không còn là phiên chưa gắn tài xế';
    case 'session_not_stopped':
      return 'Phiên chưa kết thúc trên trụ — chưa quyết định được';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ (ghi chú 1–500 ký tự)';
    case 'sessions_unavailable':
      return 'Máy chủ chưa bật xử lý phiên';
  }
  return errorMessage(err);
}
