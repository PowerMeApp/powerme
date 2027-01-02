/**
 * T253 phần C + D (BR-P67, ADR-0029) — cửa sổ chiếm chỗ của một phiên, hàm thuần.
 *
 * Nhận dữ liệu đã đọc sẵn và `now`; không đọc DB, không đọc giờ hệ thống. Chỉ dùng GIỜ CSMS NHẬN
 * (`received_at`), không dùng giờ trụ.
 *
 * - Bắt đầu đếm (D), `idleCountStart` (phần D gom mọi quy tắc chọn D vào đây để dễ đổi):
 *   1. pin đã đầy (SoC cuối ≥ 99) và có `SuspendedEV` sau lần `Charging` cuối → lúc nhận `SuspendedEV`
 *      đó (phần C);
 *   2. phần D: một đoạn `SuspendedEV` liên tục `IDLE_SUSPENDED_MIN` phút sau lần `Charging` cuối, trọn
 *      trong một kết nối → đầu đoạn + 10 phút, nếu sớm hơn lúc dừng;
 *   3. lúc nhận StopTransaction; phiên chưa dừng thì chưa có D.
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
  /** null = phiên chưa dừng (phần D, `progress`): D chỉ đến từ quy tắc 1 hoặc 2. */
  receivedStoppedAt: Date | null;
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
  /** Chưa có D (phiên chưa dừng, xe chưa ngừng nhận điện đủ lâu). */
  | { state: 'none' }
  | { state: 'open'; deliveryEndedAt: Date }
  | {
      state: 'closed';
      deliveryEndedAt: Date;
      endedAt: Date;
      minutes: number;
      reason: IdleEndReason;
    };

/** Mốc SoC coi là pin đầy (lựa chọn của nhóm, ADR-0029). */
export const IDLE_FULL_SOC = 99;
/** Phần D: `SuspendedEV` liên tục ngần này phút thì coi như sạc xong (Ân chốt 31/12/2026, ADR-0029). */
export const IDLE_SUSPENDED_MIN = 10;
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

export type CountInput = Pick<
  IdleWindowInput,
  'now' | 'receivedStoppedAt' | 'statuses' | 'lastSoc' | 'connectorNo' | 'connections'
>;

export interface IdleCountStart {
  /** D; null = chưa có (phiên chưa dừng). */
  at: Date | null;
  rule: 'full_soc' | 'suspended' | 'stop' | null;
  /** Đầu đoạn `SuspendedEV` hiện tại (chưa bị cắt, kết nối còn mở); null = không có. */
  suspendedAt: Date | null;
  /** D dự kiến khi đang chờ đủ `IDLE_SUSPENDED_MIN` phút (chưa có D); null = không chờ. */
  expectedAt: Date | null;
  /** Đầu các đoạn `SuspendedEV` (quy tắc 2) bắt đầu không muộn hơn D (hoặc `now`), theo thời gian. */
  pausedAt: Date[];
}

interface Segment {
  start: Date;
  /** Trạng thái khác của súng / lỗi cả trụ cắt đoạn; null = chưa. */
  cutAt: Date | null;
  /** Lúc mất kết nối của epoch chứa `start`; null = epoch mới nhất chưa đóng. */
  lostAt: Date | null;
  /** Epoch mới nhất chưa đóng: lúc nghe trụ gần nhất. */
  heardAt: Date | null;
  /** Không có epoch nào mở trước `start`. */
  orphan: boolean;
}

/** Epoch chứa `t` và lúc mất kết nối của nó (cùng quy tắc với `resolveIdleWindow`). */
function epochAt(connections: readonly IdleConnection[], t: Date) {
  let idx = -1;
  connections.forEach((c, i) => {
    if (ms(c.openedAt) <= ms(t)) idx = i;
  });
  if (idx < 0) return null;
  const epoch = connections[idx]!;
  const superseded = idx < connections.length - 1;
  const lostAt = epoch.closedAt ?? (superseded ? (epoch.lastMessageAt ?? t) : null);
  return { epoch, lostAt };
}

/** Bản tin trước lúc dừng (phiên đã dừng) hoặc tới `now` (phiên chưa dừng): phần dùng để chọn D. */
function seenBy(input: Pick<CountInput, 'now' | 'receivedStoppedAt'>) {
  const stop = input.receivedStoppedAt;
  return (s: IdleStatusEvent) =>
    stop ? ms(s.receivedAt) < ms(stop) : ms(s.receivedAt) <= ms(input.now);
}

/** Trạng thái của súng (không gồm cả trụ) đã thấy, theo thời gian, và vị trí `Charging` cuối. */
function ownStatuses(input: CountInput) {
  const seen = seenBy(input);
  const own = input.statuses
    .filter((s) => s.connectorNo === input.connectorNo && seen(s))
    .sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
  let lastCharging = -1;
  own.forEach((s, i) => {
    if (s.status === 'Charging') lastCharging = i;
  });
  return { own, lastCharging };
}

/**
 * T271-B: lúc nhận `Charging` cuối của súng (trước lúc dừng / tới `now`); null = chưa có. Đây là
 * `episode_at` của thông báo về ngừng sạc và phí: D đổi quy tắc (SoC 99, phiên dừng sau đó) không đổi
 * mốc này; xe sạc lại thì đổi.
 */
export function lastChargingAt(input: CountInput): Date | null {
  const { own, lastCharging } = ownStatuses(input);
  return lastCharging < 0 ? null : own[lastCharging]!.receivedAt;
}

/**
 * T271-B: súng đã được rút sau lần `Charging` cuối (hoặc từ đầu phiên nếu chưa có `Charging`): đã có
 * `Available` / `Reserved` của súng tới `now`, hoặc đã có phiên kế tiếp trên súng. Khác `end_reason`
 * của cửa sổ: cửa sổ chốt ngay tại D (`not_charged`, `fault`, `disconnected`) vẫn giữ lý do đó dù sau
 * đấy khách đã rút súng. Xét mọi bản tin tới `now`, kể cả sau lúc dừng.
 */
export function connectorReleased(
  input: CountInput & { nextSessionStartedAt: Date | null },
): boolean {
  if (input.nextSessionStartedAt && ms(input.nextSessionStartedAt) <= ms(input.now)) return true;
  const since = lastChargingAt(input);
  return input.statuses.some(
    (s) =>
      s.connectorNo === input.connectorNo &&
      RELEASED.has(s.status) &&
      ms(s.receivedAt) <= ms(input.now) &&
      (since === null || ms(s.receivedAt) > ms(since)),
  );
}

/**
 * Lúc bắt đầu đếm (D) và các mốc phụ cho `progress`. Mọi quy tắc chọn D nằm ở đây. Quy tắc 10 phút
 * `SuspendedEV`: Ân chốt 31/12/2026, trước là 30 phút (ADR-0029 phần D, ADR-0033).
 */
export function idleCountStart(input: CountInput): IdleCountStart {
  const stop = input.receivedStoppedAt;
  const seen = seenBy(input);
  const { own, lastCharging } = ownStatuses(input);
  const fallback = (extra: Partial<IdleCountStart> = {}): IdleCountStart => ({
    at: stop,
    rule: stop ? 'stop' : null,
    suspendedAt: null,
    expectedAt: null,
    pausedAt: [],
    ...extra,
  });

  // 1. Pin đầy (phần C).
  if (input.lastSoc !== null && input.lastSoc >= IDLE_FULL_SOC) {
    const full = own.slice(lastCharging + 1).find((s) => s.status === 'SuspendedEV');
    return full
      ? {
          at: full.receivedAt,
          rule: 'full_soc',
          suspendedAt: full.receivedAt,
          expectedAt: null,
          pausedAt: [],
        }
      : fallback();
  }

  // 2. Phần D: SuspendedEV liên tục 10 phút, sau ít nhất một Charging, trong một kết nối.
  if (lastCharging < 0 || input.connections.length === 0) return fallback();
  const connections = [...input.connections].sort((a, b) => ms(a.openedAt) - ms(b.openedAt));
  const since = ms(own[lastCharging]!.receivedAt);
  const events = input.statuses
    .filter(
      (s) =>
        seen(s) &&
        ms(s.receivedAt) > since &&
        (s.connectorNo === input.connectorNo || (s.connectorNo === 0 && FAULTED.has(s.status))),
    )
    .sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
  const segments: Segment[] = [];
  let current: Segment | null = null;
  for (const e of events) {
    if (e.connectorNo === input.connectorNo && e.status === 'SuspendedEV') {
      // SuspendedEV lặp lại không đặt lại mốc, trừ khi kết nối của đoạn đã mất trước đó.
      if (
        current &&
        current.cutAt === null &&
        !(current.lostAt && ms(current.lostAt) <= ms(e.receivedAt))
      )
        continue;
      const found = epochAt(connections, e.receivedAt);
      current = {
        start: e.receivedAt,
        cutAt: null,
        lostAt: found?.lostAt ?? null,
        heardAt: found && found.lostAt === null ? found.epoch.lastMessageAt : null,
        orphan: !found,
      };
      segments.push(current);
    } else if (current && current.cutAt === null) {
      current.cutAt = e.receivedAt;
    }
  }
  const valid = (seg: Segment) => {
    const mark = addMinutes(seg.start, IDLE_SUSPENDED_MIN);
    if (seg.orphan) return null;
    if (seg.cutAt && ms(seg.cutAt) < ms(mark)) return null;
    if (seg.lostAt ? ms(seg.lostAt) < ms(mark) : !seg.heardAt || ms(seg.heardAt) < ms(mark))
      return null;
    if (stop ? ms(mark) >= ms(stop) : ms(mark) > ms(input.now)) return null;
    return mark;
  };
  for (const seg of segments) {
    const mark = valid(seg);
    if (!mark) continue;
    return {
      at: mark,
      rule: 'suspended',
      suspendedAt: seg.start,
      expectedAt: null,
      pausedAt: segments.filter((s) => ms(s.start) <= ms(seg.start)).map((s) => s.start),
    };
  }
  const last = segments.at(-1);
  const open = last && !last.orphan && last.cutAt === null && last.lostAt === null ? last : null;
  return fallback({
    suspendedAt: open?.start ?? null,
    expectedAt: open && !stop ? addMinutes(open.start, IDLE_SUSPENDED_MIN) : null,
    pausedAt: segments.map((s) => s.start),
  });
}

/** Lúc bắt đầu đếm (D); null = chưa có. */
export function deliveryEndedAt(input: CountInput): Date | null {
  return idleCountStart(input).at;
}

export function resolveIdleWindow(input: IdleWindowInput): IdleWindow {
  const d = deliveryEndedAt(input);
  if (!d) return { state: 'none' };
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
  if (!best) return { state: 'open', deliveryEndedAt: d };
  const minutes = Math.min(idleMinutes(d, best.at), cap ?? Number.POSITIVE_INFINITY);
  return { state: 'closed', deliveryEndedAt: d, endedAt: best.at, minutes, reason: best.reason };
}
