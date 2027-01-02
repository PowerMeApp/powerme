/**
 * T271-B (BR-P68, ADR-0033) — quy tắc chọn mốc thông báo theo phiên. Hàm thuần, dùng chung cho vòng quét
 * (`session-notice-scan.service.ts`, đưa vào hàng đợi) và lần kiểm lại trước khi gửi
 * (`session-notice-guard.ts`), để hai nơi không bao giờ hiểu khác nhau.
 *
 * Đầu vào là kết quả của `loadIdleProgress` (cùng hàm `progress` của app dùng): mốc lấy từ `idle`,
 * `notices`, `start`; không có quy tắc chọn D thứ hai ở đây.
 *
 * - `episode_at`: `target_soc_reached` = lúc CSMS nhận bắt đầu phiên; ba loại kia = `Charging` cuối của
 *   súng (`lastChargingAt`), chưa có thì lúc bắt đầu phiên. Không đổi khi D đổi quy tắc.
 * - Hạn gửi: mốc + 30 phút; `idle_grace_ending` hết hạn đúng lúc bắt đầu tính phí. Đã quá hạn thì
 *   không đưa vào hàng đợi (deploy lần đầu, CSMS tắt lâu không gửi thông báo cũ).
 * - Súng đã rút / có phiên kế tiếp (`connectorReleased`, không chỉ `end_reason`) → không gửi ba loại về
 *   ngừng sạc và phí. Phiên phát lại sau mất mạng (`offline_stop`) → không gửi. Lỗi trụ → vẫn báo ngừng
 *   sạc, không nhắc phí.
 * - Phiên chưa dừng: chỉ báo khi xe đã ngừng liên tục ≥ 60 s tính từ lúc bắt đầu ngừng (`suspendedAt`);
 *   quy tắc 10 phút đã đủ từ trước. Chỉ là độ trễ thông báo, không đổi D hay tiền.
 */
import type { NotificationKind } from './notification.service.js';
import type { IdleProgressResult } from '../sessions/idle-evidence.js';
import { IDLE_GRACE_WARNING_MIN, idleFeeStartRate } from '../sessions/idle-live.js';
import {
  chargingEndedContent,
  feeStartedContent,
  graceEndingContent,
  targetSocContent,
  type NoticeContent,
  type NoticePlace,
} from './session-notice-content.js';

export const NOTICE_TTL_MS = 30 * 60_000;
/** Phiên chưa dừng: xe phải ngừng liên tục ngần này trước khi báo (chống báo khi xe đầy pin nhấp nháy). */
export const PAUSE_SETTLE_MS = 60_000;
/** Chưa có D mà vẫn cùng lần ngừng: xét lại sau ngần này. */
export const NO_START_RECHECK_MS = 60_000;

export const SESSION_NOTICE_KINDS: readonly NotificationKind[] = [
  'target_soc_reached',
  'charging_ended',
  'idle_grace_ending',
  'idle_fee_started',
];
/** Loại gửi thêm email (Ân chốt). */
const EMAIL_KINDS: ReadonlySet<NotificationKind> = new Set(['charging_ended', 'idle_fee_started']);

export interface NoticeSession {
  siteName: string;
  connectorNo: number;
  receivedStartedAt: Date;
  receivedStoppedAt: Date | null;
  deliveredOffline: boolean;
  /** `session_ev_charging_needs.full_soc` (mức pin đặt trước); null = không có. */
  fullSoc: number | null;
}

/** Lý do không còn gửi (ghi vào `status_reason` khi huỷ). */
export type NoticeAbsentReason =
  | 'connector_released'
  | 'charging_resumed'
  | 'idle_window_closed'
  | 'session_stopped'
  | 'offline_stop'
  | 'not_applicable';

export type NoticeEvaluation =
  /** Lần ngừng / mốc này không (còn) được báo. */
  | { state: 'absent'; reason: NoticeAbsentReason }
  /**
   * Cùng lần ngừng nhưng chưa tới lúc báo: mốc ở tương lai, chưa đủ 60 s, hoặc tạm chưa có D. `at` /
   * `expiresAt` null = chưa biết mốc (giữ nguyên giá trị cũ).
   */
  | { state: 'wait'; at: Date | null; expiresAt: Date | null; wakeAt: Date }
  | { state: 'expired'; at: Date; expiresAt: Date }
  | { state: 'due'; at: Date; expiresAt: Date; content: NoticeContent; email: boolean };

const ms = (d: Date) => d.getTime();
const date = (s: string | null | undefined) => (s ? new Date(s) : null);

/** `episode_at` của loại `kind` theo dữ liệu hiện tại. */
export function episodeFor(kind: NotificationKind, s: NoticeSession, p: IdleProgressResult): Date {
  return kind === 'target_soc_reached' ? s.receivedStartedAt : p.episodeAt;
}

/** D hiện tại (cùng giá trị `progress` dùng); null = chưa có. */
function countStart(p: IdleProgressResult): Date | null {
  if (!p.idle) return p.start.at;
  if (p.idle.state === 'none' || p.idle.state === 'waiting') return null;
  return date(p.idle.counts_from);
}

function timed(
  at: Date,
  expiresAt: Date,
  now: Date,
  content: () => NoticeContent,
  kind: NotificationKind,
): NoticeEvaluation {
  if (ms(now) < ms(at)) return { state: 'wait', at, expiresAt, wakeAt: at };
  if (ms(now) >= ms(expiresAt)) return { state: 'expired', at, expiresAt };
  return { state: 'due', at, expiresAt, content: content(), email: EMAIL_KINDS.has(kind) };
}

/**
 * Trạng thái của thông báo `kind` thuộc lần ngừng `episodeAt` (vòng quét truyền `episodeFor`, lần kiểm
 * lại truyền `episode_at` của dòng) tại `now`.
 */
export function evaluateNotice(
  kind: NotificationKind,
  episodeAt: Date,
  s: NoticeSession,
  p: IdleProgressResult,
  now: Date,
): NoticeEvaluation {
  const place: NoticePlace = { siteName: s.siteName, connectorNo: s.connectorNo, now };
  if (kind === 'target_soc_reached') {
    if (s.receivedStoppedAt) return { state: 'absent', reason: 'session_stopped' };
    const n = p.notices.find((x) => x.kind === 'target_soc_reached');
    if (!n || s.fullSoc === null) return { state: 'absent', reason: 'not_applicable' };
    const at = new Date(n.at);
    return timed(
      at,
      new Date(ms(at) + NOTICE_TTL_MS),
      now,
      () => targetSocContent(place, s.fullSoc!),
      kind,
    );
  }

  // Ba loại về ngừng sạc và phí.
  if (p.released) return { state: 'absent', reason: 'connector_released' };
  if (ms(p.episodeAt) !== ms(episodeAt)) return { state: 'absent', reason: 'charging_resumed' };
  if (s.deliveredOffline) return { state: 'absent', reason: 'offline_stop' };
  const end = p.idle?.end_reason;
  if (end === 'released' || end === 'next_session')
    return { state: 'absent', reason: 'connector_released' };
  if (end === 'offline_stop') return { state: 'absent', reason: 'offline_stop' };

  const d = countStart(p);
  if (!d) {
    // Cùng lần ngừng, tạm chưa có D (đang chờ đủ 10 phút, hoặc dữ liệu chưa tới): chờ, không huỷ.
    const wake = p.start.expectedAt ?? new Date(ms(now) + NO_START_RECHECK_MS);
    return { state: 'wait', at: null, expiresAt: null, wakeAt: wake };
  }
  // Cổng 60 s cho phiên chưa dừng, tính từ lúc xe bắt đầu ngừng.
  const settledAt =
    !s.receivedStoppedAt && p.start.suspendedAt
      ? new Date(ms(p.start.suspendedAt) + PAUSE_SETTLE_MS)
      : null;
  const gate = (e: NoticeEvaluation): NoticeEvaluation =>
    settledAt && ms(now) < ms(settledAt) && e.state !== 'absent' && e.state !== 'expired'
      ? {
          state: 'wait',
          at: 'at' in e ? e.at : null,
          expiresAt: 'expiresAt' in e ? e.expiresAt : null,
          wakeAt: new Date(Math.max(ms(settledAt), 'wakeAt' in e ? ms(e.wakeAt) : 0)),
        }
      : e;

  const feeStartsAt = date(p.idle?.fee_starts_at);
  const startRate = p.fee ? idleFeeStartRate(p.fee.schedule) : null;
  const fee = feeStartsAt && startRate !== null ? { startsAt: feeStartsAt, rate: startRate } : null;

  if (kind === 'charging_ended')
    return gate(
      timed(d, new Date(ms(d) + NOTICE_TTL_MS), now, () => chargingEndedContent(place, fee), kind),
    );

  // Hai loại về phí: chỉ khi cửa sổ chiếm chỗ còn mở và phiên có thu.
  const open = p.idle?.state === 'grace' || p.idle?.state === 'accruing';
  if (!open || !fee || !p.fee) return { state: 'absent', reason: 'idle_window_closed' };
  if (kind === 'idle_grace_ending') {
    const warn = new Date(ms(fee.startsAt) - IDLE_GRACE_WARNING_MIN * 60_000);
    // Cùng điều kiện với `progress`: miễn phí ngắn hơn 2 phút thì không có mốc này.
    if (ms(warn) <= ms(d)) return { state: 'absent', reason: 'not_applicable' };
    return gate(timed(warn, fee.startsAt, now, () => graceEndingContent(place, fee), kind));
  }
  const cap = p.fee.schedule.capVnd;
  const current = p.idle?.rate_vnd_per_minute ?? fee.rate;
  return gate(
    timed(
      fee.startsAt,
      new Date(ms(fee.startsAt) + NOTICE_TTL_MS),
      now,
      () => feeStartedContent(place, { startsAt: fee.startsAt, rate: current }, cap),
      kind,
    ),
  );
}

export interface PlannedNotice {
  kind: NotificationKind;
  episodeAt: Date;
  at: Date;
  expiresAt: Date;
  content: NoticeContent;
  email: boolean;
}

/** Vòng quét: các mốc cần đưa vào hàng đợi lúc `now`, và lúc nên xét lại phiên (null = không cần). */
export function planSessionNotices(
  s: NoticeSession,
  p: IdleProgressResult,
  now: Date,
): { due: PlannedNotice[]; wakeAt: Date | null } {
  const due: PlannedNotice[] = [];
  let wakeAt: Date | null = null;
  for (const kind of SESSION_NOTICE_KINDS) {
    const episodeAt = episodeFor(kind, s, p);
    const e = evaluateNotice(kind, episodeAt, s, p, now);
    if (e.state === 'due')
      due.push({
        kind,
        episodeAt,
        at: e.at,
        expiresAt: e.expiresAt,
        content: e.content,
        email: e.email,
      });
    else if (e.state === 'wait' && (!wakeAt || ms(e.wakeAt) < ms(wakeAt))) wakeAt = e.wakeAt;
  }
  return { due, wakeAt };
}
