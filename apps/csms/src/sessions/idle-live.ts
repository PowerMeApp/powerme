/**
 * T253 phần D (T250, T254, BR-P68, ADR-0029) — trạng thái chiếm chỗ và mốc thông báo cho `progress`.
 *
 * Hàm thuần: nhận dữ liệu đã đọc (cùng đường với vòng quét, `idle-evidence.ts`) và `now`, không đọc DB,
 * không đọc giờ hệ thống. Không lưu sự kiện: mỗi lần gọi tính lại từ dữ liệu OCPP; `key` của mốc chỉ phụ
 * thuộc loại và thời điểm, nên gọi lại ra cùng khoá, app tự chống báo trùng.
 *
 * - `final`: số đọc thẳng từ snapshot đã chốt, không tính lại (chỉ `notices` tính lại với D và lúc dừng
 *   đếm của snapshot).
 * - Còn lại: `resolveIdleWindow` + `idleMinutes` / `idleFee` (phần A, C); số phút không vượt
 *   `minutesToCap`, kể cả khi cửa sổ còn mở vì chưa nghe trụ sau mốc trần.
 */
import { idleFee, idleMinutes, minutesToCap, type IdleFeeSchedule } from './idle-fee.js';
import { idleCountStart, resolveIdleWindow, type IdleWindowInput } from './idle-window.js';
import type { IdleFeeStatement, VersionIdleFee } from './session-tariff-snapshot.js';

export type IdleProgressState = 'none' | 'waiting' | 'grace' | 'accruing' | 'closed' | 'final';

export interface IdleProgress {
  state: IdleProgressState;
  server_time: string;
  provisional: boolean;
  suspended_at: string | null;
  counts_from: string | null;
  fee_starts_at: string | null;
  minutes: number;
  amount_vnd: number;
  rate_vnd_per_minute: number;
  next_rate_at: string | null;
  next_rate_vnd_per_minute: number | null;
  cap_vnd: number;
  cap_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
}

export type IdleNoticeKind =
  | 'target_soc_reached'
  | 'vehicle_paused'
  | 'charging_ended'
  | 'idle_grace_ending'
  | 'idle_fee_started';

export interface IdleNotice {
  key: string;
  kind: IdleNoticeKind;
  at: string;
  /** Chỉ `idle_fee_started`. */
  rate_vnd_per_minute?: number;
  /** `vehicle_paused`, `charging_ended`: false = phiên này không thu phí chiếm chỗ. */
  idle_fee_applies?: boolean;
}

export interface IdleLiveInput extends Omit<IdleWindowInput, 'schedule' | 'onAc'> {
  /** Biểu phí của snapshot; null = phiên không có snapshot (không thu, `idle` null). */
  fee: VersionIdleFee | null;
  /** Kết quả đã chốt trên snapshot; null = chưa chốt. */
  final: Extract<IdleFeeStatement, { state: 'final' }> | null;
  /** Mẫu SoC đầu tiên ≥ `full_soc` xe báo; null = chưa tới / xe không báo. */
  targetSocReachedAt: Date | null;
}

/** Mốc báo trước khi hết miễn phí (phút). */
export const IDLE_GRACE_WARNING_MIN = 2;
/** Lý do chốt không bao giờ thu, dù cửa sổ có dài. */
const WAIVED_FINAL: ReadonlySet<string> = new Set(['account_closed', 'before_rollout']);
const KIND_ORDER: readonly IdleNoticeKind[] = [
  'target_soc_reached',
  'vehicle_paused',
  'charging_ended',
  'idle_grace_ending',
  'idle_fee_started',
];

const ms = (d: Date) => d.getTime();
const addMinutes = (d: Date, m: number) => new Date(ms(d) + m * 60_000);
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Giá của phút thứ `m` (đếm từ 1, gồm phút miễn phí); 0 khi miễn phí hoặc ngoài bậc. */
function rateAt(m: number, s: IdleFeeSchedule): number {
  if (m <= s.graceMin) return 0;
  const step = s.steps.find((x) => x.fromMinute <= m && (x.toMinute === null || m <= x.toMinute));
  return step?.vndPerMinute ?? 0;
}

/** Phút đầu tiên có giá > 0; null = không bao giờ thu (trần 0 hoặc mọi bậc 0 đồng). */
function firstPaidMinute(s: IdleFeeSchedule): number | null {
  if (s.capVnd === 0) return null;
  for (const step of s.steps) {
    const from = Math.max(step.fromMinute, s.graceMin + 1);
    if ((step.toMinute ?? Number.POSITIVE_INFINITY) >= from && step.vndPerMinute > 0) return from;
  }
  return null;
}

/**
 * T271-B: giá mỗi phút của phút đầu tiên có thu (mức "từ {giờ}" trong thông báo); null = không bao giờ
 * thu. Cùng `firstPaidMinute` / `rateAt` với `progress`.
 */
export function idleFeeStartRate(s: IdleFeeSchedule): number | null {
  const m = firstPaidMinute(s);
  return m === null ? null : rateAt(m, s);
}

/** Lần đổi giá kế tiếp sau phút `m` (trước trần); null = không còn. */
function nextRate(m: number, s: IdleFeeSchedule, capMin: number | null) {
  const points = [s.graceMin + 1, ...s.steps.flatMap((x) => [x.fromMinute, (x.toMinute ?? -2) + 1])]
    .filter((p) => p > m && (capMin === null || p <= capMin))
    .sort((a, b) => a - b);
  for (const p of points) if (rateAt(p, s) !== rateAt(p - 1, s)) return p;
  return null;
}

export function idleLive(input: IdleLiveInput): {
  idle: IdleProgress | null;
  notices: IdleNotice[];
} {
  const { now, fee, final } = input;
  const start = idleCountStart(input);
  const schedule = fee?.schedule ?? null;
  const capMin = schedule ? minutesToCap(schedule) : null;
  const paidFrom = schedule ? firstPaidMinute(schedule) : null;
  // Trụ AC mà phiên bản không thu: không bao giờ thu (cùng điều kiện `not_charged` của phần C).
  const neverCharged = !fee || paidFrom === null || (input.connectorType === 'type2' && !fee.onAc);

  // D, lúc dừng đếm, và trạng thái.
  let d: Date | null;
  let endedAt: Date | null = null;
  let endReason: string | null = null;
  let minutes = 0;
  let amount = 0;
  let state: IdleProgressState;
  let waived = neverCharged;
  if (final) {
    d = final.delivery_ended_at;
    endedAt = final.ended_at;
    endReason = final.end_reason;
    minutes = final.minutes;
    amount = final.amount_vnd;
    state = 'final';
    waived ||= ms(endedAt) === ms(d) || WAIVED_FINAL.has(endReason);
  } else if (fee) {
    const w = resolveIdleWindow({ ...input, schedule: fee.schedule, onAc: fee.onAc });
    if (w.state === 'none') {
      d = null;
      state = start.expectedAt ? 'waiting' : 'none';
    } else if (w.state === 'open') {
      d = w.deliveryEndedAt;
      minutes = Math.min(idleMinutes(d, now), capMin ?? Number.POSITIVE_INFINITY);
      amount = idleFee(minutes, fee.schedule);
      state = paidFrom === null || ms(now) < ms(addMinutes(d, paidFrom - 1)) ? 'grace' : 'accruing';
    } else {
      d = w.deliveryEndedAt;
      endedAt = w.endedAt;
      endReason = w.reason;
      minutes = w.minutes;
      amount = idleFee(w.minutes, fee.schedule);
      state = 'closed';
      waived ||= ms(endedAt) === ms(d);
    }
  } else {
    d = start.at;
    state = 'none';
  }

  // Mốc giá tính từ D (hoặc D dự kiến khi đang chờ).
  const base = d ?? (state === 'waiting' ? start.expectedAt : null);
  const feeStartsAt = base && !waived && paidFrom !== null ? addMinutes(base, paidFrom - 1) : null;
  const running = state === 'grace' || state === 'accruing';
  const capped = capMin !== null && minutes >= capMin;
  const rate = running && schedule && !capped ? rateAt(minutes + 1, schedule) : 0;
  const next = running && schedule && !waived ? nextRate(minutes + 1, schedule, capMin) : null;
  const idle: IdleProgress | null = fee
    ? {
        state,
        server_time: now.toISOString(),
        provisional: !final && input.receivedStoppedAt === null,
        suspended_at: iso(start.suspendedAt),
        counts_from: iso(base),
        fee_starts_at: iso(feeStartsAt),
        minutes,
        amount_vnd: amount,
        rate_vnd_per_minute: rate,
        next_rate_at: next !== null && base ? iso(addMinutes(base, next - 1)) : null,
        next_rate_vnd_per_minute: next !== null && schedule ? rateAt(next, schedule) : null,
        cap_vnd: fee.schedule.capVnd,
        cap_at: base && capMin !== null && !waived ? iso(addMinutes(base, capMin)) : null,
        ended_at: iso(endedAt),
        end_reason: endReason,
      }
    : null;

  // Mốc thông báo: ≤ now, mốc chiếm chỗ không muộn hơn lúc dừng đếm.
  const applies = !waived;
  const notices: IdleNotice[] = [];
  const push = (kind: IdleNoticeKind, at: Date, extra: Partial<IdleNotice> = {}) => {
    if (ms(at) > ms(now)) return;
    if (kind !== 'target_soc_reached' && endedAt && ms(at) > ms(endedAt)) return;
    notices.push({ key: `${kind}@${at.toISOString()}`, kind, at: at.toISOString(), ...extra });
  };
  if (input.targetSocReachedAt) push('target_soc_reached', input.targetSocReachedAt);
  for (const p of start.pausedAt)
    if (!d || ms(p) <= ms(d)) push('vehicle_paused', p, { idle_fee_applies: applies });
  if (d) push('charging_ended', d, { idle_fee_applies: applies });
  if (d && feeStartsAt && schedule) {
    const warn = addMinutes(feeStartsAt, -IDLE_GRACE_WARNING_MIN);
    if (ms(warn) > ms(d)) push('idle_grace_ending', warn);
    push('idle_fee_started', feeStartsAt, { rate_vnd_per_minute: rateAt(paidFrom!, schedule) });
  }
  notices.sort(
    (a, b) =>
      ms(new Date(a.at)) - ms(new Date(b.at)) ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  );
  return { idle, notices };
}
