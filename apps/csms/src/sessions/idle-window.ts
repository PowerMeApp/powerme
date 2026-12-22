/**
 * T253 phần C (BR-P67, ADR-0029) — cửa sổ chiếm chỗ của một phiên đã dừng, hàm thuần.
 *
 * Nhận dữ liệu đã đọc sẵn và `now`; không đọc DB, không đọc giờ hệ thống. Chỉ dùng GIỜ CSMS NHẬN
 * (`received_at`), không dùng giờ trụ.
 *
 * - Bắt đầu đếm (D): lúc nhận StopTransaction; lùi về lúc nhận `SuspendedEV` đầu tiên sau lần
 *   `Charging` cuối khi pin đã đầy (SoC cuối ≥ 99) — xe tự ngừng nhận điện mà tài xế chưa dừng phiên.
 * - Không thu (0 phút): trần 0 / trụ AC không thu, StopTransaction phát lại, phiên dừng do lỗi trụ,
 *   súng đã trống, hoặc trụ đã mất kết nối ngay tại D.
 * - Dừng đếm: sự kiện sớm nhất sau D trong `END_ORDER`; chưa có thì `open`.
 * - Epoch tại D chưa ghi `closed_at` (CSMS tắt đột ngột, `recoverAfterRestart` chưa chạy / lỗi / trụ nối
 *   lại trước): có epoch mới hơn → coi như mất kết nối lúc bản tin cuối của epoch đó (không có → D);
 *   là epoch mới nhất → chỉ chốt `cap` / `timeout` khi đã nhận bản tin ở hoặc sau mốc đó (trụ còn
 *   sống thì có Heartbeat), chưa thì `open`. Không bao giờ tính thời gian CSMS tắt.
 * Số phút dùng `idleMinutes` (phần A), không vượt `minutesToCap`. Phí tính ở `IdleFeeService`.
 */
import { idleMinutes, minutesToCap, type IdleFeeSchedule } from './idle-fee.js';

export type IdleEndReason =
  | 'not_charged'
  | 'offline_stop'
  | 'fault'
  | 'released'
  | 'disconnected'
  | 'next_session'
  | 'cap'
  | 'timeout';

export interface IdleStatusEvent {
  /** Súng của phiên, hoặc 0 = cả trụ. */
  connectorNo: number;
  status: string;
  receivedAt: Date;
}

export interface IdleConnection {
  openedAt: Date;
  closedAt: Date | null;
  /**
   * Lúc CSMS nhận bản tin chiều vào cuối cùng của epoch này kể từ lúc phiên bắt đầu
   * (`ocpp_message_log`); null = không có. Chỉ cần cho epoch chưa có `closedAt`.
   */
  lastMessageAt: Date | null;
}

export interface IdleWindowInput {
  now: Date;
  receivedStoppedAt: Date;
  deliveredOffline: boolean;
  stopReason: string | null;
  connectorType: string;
  connectorNo: number;
  schedule: IdleFeeSchedule;
  onAc: boolean;
  /** StatusNotification của súng và của cả trụ, kể từ lúc phiên bắt đầu. */
  statuses: readonly IdleStatusEvent[];
  /** SoC cuối cùng của phiên (meter_values `SoC`); null = trụ không báo. */
  lastSoc: number | null;
  /** Các kết nối (epoch) của trụ. */
  connections: readonly IdleConnection[];
  /** Lúc nhận StartTransaction của phiên kế tiếp trên cùng súng; null = chưa có. */
  nextSessionStartedAt: Date | null;
}

export type IdleWindow =
  | { state: 'open' }
  | {
      state: 'closed';
      deliveryEndedAt: Date;
      endedAt: Date;
      minutes: number;
      reason: IdleEndReason;
    };

/** Mốc SoC coi là pin đầy (lựa chọn của nhóm, ADR-0029). */
export const IDLE_FULL_SOC = 99;
/** Không phiên nào đếm quá 24 giờ (lựa chọn của nhóm, ADR-0029). */
export const IDLE_TIMEOUT_MIN = 24 * 60;

/** StopTransaction.reason (OCPP 1.6) coi là lỗi trụ: không thu phí chiếm chỗ. */
const FAULT_STOP_REASONS: ReadonlySet<string> = new Set([
  'PowerLoss',
  'HardReset',
  'SoftReset',
  'Reboot',
  'EmergencyStop',
]);
const DELIVERING: ReadonlySet<string> = new Set(['Charging', 'SuspendedEV', 'SuspendedEVSE']);
const RELEASED: ReadonlySet<string> = new Set(['Available', 'Reserved']);
const FAULTED: ReadonlySet<string> = new Set(['Faulted', 'Unavailable']);

/** Thứ tự ưu tiên khi hai sự kiện dừng đếm cùng thời điểm. */
const END_ORDER: readonly IdleEndReason[] = [
  'released',
  'fault',
  'disconnected',
  'next_session',
  'cap',
  'timeout',
];

const ms = (d: Date) => d.getTime();
const addMinutes = (d: Date, m: number) => new Date(ms(d) + m * 60_000);

/** Lúc ngừng cấp điện (bắt đầu đếm). */
export function deliveryEndedAt(
  input: Pick<IdleWindowInput, 'receivedStoppedAt' | 'statuses' | 'lastSoc' | 'connectorNo'>,
): Date {
  const stop = input.receivedStoppedAt;
  if (input.lastSoc === null || input.lastSoc < IDLE_FULL_SOC) return stop;
  const own = input.statuses
    .filter((s) => s.connectorNo === input.connectorNo && ms(s.receivedAt) < ms(stop))
    .sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
  let lastCharging = -1;
  own.forEach((s, i) => {
    if (s.status === 'Charging') lastCharging = i;
  });
  const full = own.slice(lastCharging + 1).find((s) => s.status === 'SuspendedEV');
  return full ? full.receivedAt : stop;
}

export function resolveIdleWindow(input: IdleWindowInput): IdleWindow {
  const d = deliveryEndedAt(input);
  const zero = (reason: IdleEndReason): IdleWindow => ({
    state: 'closed',
    deliveryEndedAt: d,
    endedAt: d,
    minutes: 0,
    reason,
  });
  const cap = minutesToCap(input.schedule);
  const own = input.statuses
    .filter((s) => s.connectorNo === input.connectorNo)
    .sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
  const ownOrWhole = input.statuses.filter(
    (s) => s.connectorNo === input.connectorNo || s.connectorNo === 0,
  );

  // 1. Không thu, xét trước.
  if (cap === 0 || (input.connectorType === 'type2' && !input.onAc)) return zero('not_charged');
  if (input.deliveredOffline) return zero('offline_stop');
  if (input.stopReason !== null && FAULT_STOP_REASONS.has(input.stopReason)) return zero('fault');
  const lastDelivering = own
    .filter((s) => DELIVERING.has(s.status) && ms(s.receivedAt) <= ms(d))
    .at(-1);
  const since = lastDelivering ? ms(lastDelivering.receivedAt) : Number.NEGATIVE_INFINITY;
  if (
    ownOrWhole.some(
      (s) => s.status === 'Faulted' && ms(s.receivedAt) > since && ms(s.receivedAt) <= ms(d),
    )
  )
    return zero('fault');
  const atD = own.filter((s) => ms(s.receivedAt) <= ms(d)).at(-1);
  if (atD && RELEASED.has(atD.status)) return zero('released');
  // Kết nối đang mở tại D (epoch mới nhất mở trước D). Lúc mất kết nối: `closedAt`; chưa ghi mà đã có
  // epoch mới hơn → bản tin cuối của epoch (không có → D). Mất kết nối trước / đúng lúc D (vd. CSMS
  // khởi động lại ghi closed_at = bản tin cuối = StopTransaction) → chốt tại D; nối lại không đếm tiếp.
  const connections = [...input.connections].sort((a, b) => ms(a.openedAt) - ms(b.openedAt));
  let epochIdx = -1;
  connections.forEach((c, i) => {
    if (ms(c.openedAt) <= ms(d)) epochIdx = i;
  });
  const epoch = epochIdx >= 0 ? connections[epochIdx]! : null;
  const superseded = epochIdx >= 0 && epochIdx < connections.length - 1;
  const lostAt = !epoch
    ? null
    : (epoch.closedAt ?? (superseded ? (epoch.lastMessageAt ?? d) : null));
  if (lostAt && ms(lostAt) <= ms(d)) return zero('disconnected');
  // Epoch mới nhất chưa đóng: cap / timeout chỉ khi đã nghe trụ ở hoặc sau mốc đó.
  const heardAt = (mark: Date) =>
    !epoch ||
    lostAt !== null ||
    (epoch.lastMessageAt !== null && ms(epoch.lastMessageAt) >= ms(mark));

  // 2. Sự kiện dừng đếm: sớm nhất trong (D, now].
  const after = (s: IdleStatusEvent) => ms(s.receivedAt) > ms(d);
  const candidates: Partial<Record<IdleEndReason, Date>> = {
    released: own.find((s) => after(s) && RELEASED.has(s.status))?.receivedAt,
    fault: ownOrWhole
      .filter((s) => after(s) && FAULTED.has(s.status))
      .sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt))[0]?.receivedAt,
    disconnected: lostAt ?? undefined,
    next_session:
      input.nextSessionStartedAt && ms(input.nextSessionStartedAt) > ms(d)
        ? input.nextSessionStartedAt
        : undefined,
    cap: cap === null || !heardAt(addMinutes(d, cap)) ? undefined : addMinutes(d, cap),
    timeout: heardAt(addMinutes(d, IDLE_TIMEOUT_MIN)) ? addMinutes(d, IDLE_TIMEOUT_MIN) : undefined,
  };
  let best: { reason: IdleEndReason; at: Date } | null = null;
  for (const reason of END_ORDER) {
    const at = candidates[reason];
    if (!at || ms(at) > ms(input.now)) continue;
    if (!best || ms(at) < ms(best.at)) best = { reason, at };
  }
  if (!best) return { state: 'open' };
  const minutes = Math.min(idleMinutes(d, best.at), cap ?? Number.POSITIVE_INFINITY);
  return { state: 'closed', deliveryEndedAt: d, endedAt: best.at, minutes, reason: best.reason };
}
