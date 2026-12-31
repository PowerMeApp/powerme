/**
 * T271-B — quy tắc chọn mốc (`evaluateNotice`, `planSessionNotices`) trên kết quả của
 * `buildIdleProgress` (phần thuần của `loadIdleProgress`, cùng đường với `progress`).
 *
 * Ca gốc như `idle-live.spec.ts`: Charging 08:00, SuspendedEV 09:20, SoC 80, biểu phí mặc định →
 * D = 09:30 (quy tắc 10 phút), bắt đầu tính phí 09:40, báo trước 09:38.
 */
import { buildIdleProgress } from '../sessions/idle-evidence.js';
import { DEFAULT_IDLE_FEE, type IdleFeeSchedule } from '../sessions/idle-fee.js';
import type { IdleLiveInput } from '../sessions/idle-live.js';
import type { IdleStatusEvent } from '../sessions/idle-window.js';
import type { NotificationKind } from './notification.service.js';
import {
  episodeFor,
  evaluateNotice,
  planSessionNotices,
  type NoticeSession,
} from './session-notice-plan.js';

const at = (t: string) => new Date(`2026-03-10T${t.length === 5 ? `${t}:00` : t}+07:00`);
const ev = (time: string, status: string, connectorNo = 1): IdleStatusEvent => ({
  connectorNo,
  status,
  receivedAt: at(time),
});
const STARTED = at('07:58');
const base = [ev('07:59', 'Preparing'), ev('08:00', 'Charging'), ev('09:20', 'SuspendedEV')];

function input(now: string, over: Partial<IdleLiveInput> = {}): IdleLiveInput {
  return {
    now: at(now),
    receivedStoppedAt: null,
    deliveredOffline: false,
    stopReason: null,
    connectorType: 'ccs2',
    connectorNo: 1,
    statuses: base,
    lastSoc: 80,
    connections: [{ openedAt: at('07:00'), closedAt: null, lastMessageAt: at(now) }],
    nextSessionStartedAt: null,
    fee: { schedule: DEFAULT_IDLE_FEE, onAc: true },
    final: null,
    targetSocReachedAt: null,
    ...over,
  };
}
const session = (over: Partial<NoticeSession> = {}): NoticeSession => ({
  siteName: 'Trạm A',
  connectorNo: 1,
  receivedStartedAt: STARTED,
  receivedStoppedAt: null,
  deliveredOffline: false,
  fullSoc: null,
  ...over,
});
const prog = (i: IdleLiveInput) => buildIdleProgress(i, STARTED);

/** Ca chung cho cả hai: `evaluateNotice` của một loại với `episode_at` hiện tại. */
function evaluate(kind: NotificationKind, i: IdleLiveInput, s = session()) {
  const p = prog(i);
  return evaluateNotice(kind, episodeFor(kind, s, p), s, p, i.now);
}
const plan = (i: IdleLiveInput, s = session()) => planSessionNotices(s, prog(i), i.now);
const dueKinds = (i: IdleLiveInput, s = session()) => plan(i, s).due.map((n) => n.kind);

/** Phiên đã dừng lúc `stop`, StatusNotification thêm `extra`. */
function stopped(now: string, stop: string, extra: IdleStatusEvent[] = [], over = {}) {
  return input(now, {
    receivedStoppedAt: at(stop),
    statuses: [ev('07:59', 'Preparing'), ev('08:00', 'Charging'), ...extra],
    ...over,
  });
}
const stoppedSession = (stop: string) => session({ receivedStoppedAt: at(stop) });

describe('planSessionNotices — ca gốc theo now', () => {
  it('09:25 đang chờ đủ 10 phút: chưa có gì, hẹn 09:30', () => {
    expect(plan(input('09:25'))).toEqual({ due: [], wakeAt: at('09:30') });
  });

  it('biên: xe ngừng 9 phút 59 giây chưa báo; đủ 10 phút thì báo ngừng sạc', () => {
    expect(dueKinds(input('09:29:59'))).toEqual([]);
    expect(dueKinds(input('09:30:00'))).toEqual(['charging_ended']);
  });

  it('09:35: ngừng sạc (có email, hạn 10:00), hẹn 09:38', () => {
    const r = plan(input('09:35'));
    expect(r.due).toEqual([
      expect.objectContaining({
        kind: 'charging_ended',
        episodeAt: at('08:00'),
        at: at('09:30'),
        expiresAt: at('10:00'),
        email: true,
      }),
    ]);
    expect(r.due[0]!.content.body).toContain('trước 09:40');
    expect(r.wakeAt).toEqual(at('09:38'));
  });

  it('09:39: thêm báo trước (không email, hạn đúng lúc tính phí)', () => {
    const r = plan(input('09:39'));
    expect(r.due.map((n) => [n.kind, n.email, n.expiresAt])).toEqual([
      ['charging_ended', true, at('10:00')],
      ['idle_grace_ending', false, at('09:40')],
    ]);
    expect(r.wakeAt).toEqual(at('09:40'));
  });

  it('09:50: báo trước đã quá hạn thì bỏ; bắt đầu tính phí có email', () => {
    expect(dueKinds(input('09:50'))).toEqual(['charging_ended', 'idle_fee_started']);
  });

  it('CSMS tắt lâu: mọi mốc quá hạn, không đưa vào hàng đợi', () => {
    expect(plan(input('11:45'))).toEqual({ due: [], wakeAt: null });
  });
});

describe('episode_at', () => {
  it('giữ nguyên khi D đổi (SoC 99 kéo D về 09:20) và khi phiên dừng sau đó', () => {
    const a = prog(input('09:35'));
    const b = prog(input('09:35', { lastSoc: 99 }));
    const c = prog(stopped('10:05', '10:00', [ev('09:20', 'SuspendedEV')]));
    expect(a.start.at).toEqual(at('09:30'));
    expect(b.start.at).toEqual(at('09:20'));
    expect([a.episodeAt, b.episodeAt, c.episodeAt]).toEqual([
      at('08:00'),
      at('08:00'),
      at('08:00'),
    ]);
    expect(a.notices.find((n) => n.kind === 'charging_ended')?.episode_at).toBe(
      at('08:00').toISOString(),
    );
  });

  it('đổi khi xe sạc lại: dòng của lần ngừng cũ → charging_resumed', () => {
    const i = input('10:05', {
      statuses: [...base, ev('09:45', 'Charging')],
    });
    const p = prog(i);
    expect(p.episodeAt).toEqual(at('09:45'));
    expect(evaluateNotice('charging_ended', at('08:00'), session(), p, i.now)).toEqual({
      state: 'absent',
      reason: 'charging_resumed',
    });
  });

  it('không có Charging nào → lúc bắt đầu phiên', () => {
    const p = prog(input('10:05', { statuses: [ev('07:59', 'Preparing')] }));
    expect(p.episodeAt).toEqual(STARTED);
  });

  it('target_soc_reached dùng lúc bắt đầu phiên, sạc lại không huỷ nhầm', () => {
    const s = session({ fullSoc: 80 });
    const i = input('08:45', {
      statuses: [...base.slice(0, 2), ev('08:41', 'SuspendedEV'), ev('08:42', 'Charging')],
      targetSocReachedAt: at('08:40'),
    });
    const p = prog(i);
    expect(episodeFor('target_soc_reached', s, p)).toEqual(STARTED);
    expect(evaluateNotice('target_soc_reached', STARTED, s, p, i.now)).toMatchObject({
      state: 'due',
      at: at('08:40'),
      expiresAt: at('09:10'),
      email: false,
      content: { body: 'Xe tại Trạm A, súng 1 đã đạt 80%.' },
    });
  });

  it('target_soc_reached: phiên đã dừng → không gửi', () => {
    const s = session({ fullSoc: 80, receivedStoppedAt: at('08:44') });
    const i = stopped('08:45', '08:44', [], { targetSocReachedAt: at('08:40') });
    expect(evaluate('target_soc_reached', i, s)).toEqual({
      state: 'absent',
      reason: 'session_stopped',
    });
  });
});

describe('súng đã rút (connectorReleased, không chỉ end_reason)', () => {
  const kinds: NotificationKind[] = ['charging_ended', 'idle_grace_ending', 'idle_fee_started'];

  it('có thu phí: rút 10:05 → cả ba loại connector_released', () => {
    const i = stopped('10:06', '10:00', [ev('10:05', 'Available')]);
    for (const k of kinds)
      expect(evaluate(k, i, stoppedSession('10:00'))).toEqual({
        state: 'absent',
        reason: 'connector_released',
      });
  });

  it('không thu (trần 0, not_charged) rồi rút súng → không gửi "vui lòng rút súng"', () => {
    const zero = { fee: { schedule: { ...DEFAULT_IDLE_FEE, capVnd: 0 }, onAc: true } };
    const before = evaluate(
      'charging_ended',
      stopped('10:02', '10:00', [], zero),
      stoppedSession('10:00'),
    );
    expect(before).toMatchObject({ state: 'due' });
    expect((before as { content: { body: string } }).content.body).toBe(
      'Trạm A, súng 1. Vui lòng rút súng khi thuận tiện.',
    );
    const after = stopped('10:06', '10:00', [ev('10:05', 'Available')], zero);
    expect(prog(after).idle?.end_reason).toBe('not_charged');
    expect(evaluate('charging_ended', after, stoppedSession('10:00'))).toEqual({
      state: 'absent',
      reason: 'connector_released',
    });
  });

  it('dừng do lỗi trụ: báo ngừng sạc không nhắc phí; rút súng rồi thì không báo', () => {
    const fault = { stopReason: 'EmergencyStop' };
    const r = plan(stopped('10:01', '10:00', [], fault), stoppedSession('10:00'));
    expect(r.due.map((n) => n.kind)).toEqual(['charging_ended']);
    expect(r.due[0]!.content.body).not.toMatch(/phí/);
    const after = stopped('10:06', '10:00', [ev('10:05', 'Available')], fault);
    expect(prog(after).idle?.end_reason).toBe('fault');
    expect(plan(after, stoppedSession('10:00')).due).toEqual([]);
  });

  it('không có snapshot giá: vẫn báo ngừng sạc (không nhắc phí); rút súng rồi thì không', () => {
    const r = plan(stopped('10:01', '10:00', [], { fee: null }), stoppedSession('10:00'));
    expect(r.due.map((n) => [n.kind, n.content.body])).toEqual([
      ['charging_ended', 'Trạm A, súng 1. Vui lòng rút súng khi thuận tiện.'],
    ]);
    const after = stopped('10:06', '10:00', [ev('10:05', 'Available')], { fee: null });
    expect(plan(after, stoppedSession('10:00')).due).toEqual([]);
  });

  it('đã có phiên kế tiếp trên súng → connector_released', () => {
    const i = stopped('10:06', '10:00', [], { nextSessionStartedAt: at('10:04') });
    expect(evaluate('charging_ended', i, stoppedSession('10:00'))).toEqual({
      state: 'absent',
      reason: 'connector_released',
    });
  });

  it('phiên phát lại sau mất mạng (offline_stop) → không báo', () => {
    const i = stopped('10:01', '10:00', [], { deliveredOffline: true });
    const s = session({ receivedStoppedAt: at('10:00'), deliveredOffline: true });
    expect(plan(i, s).due).toEqual([]);
    expect(evaluate('charging_ended', i, s)).toEqual({ state: 'absent', reason: 'offline_stop' });
  });

  it('trụ AC không thu: báo ngừng sạc không nhắc phí, không có mốc phí', () => {
    const ac = { connectorType: 'type2', fee: { schedule: DEFAULT_IDLE_FEE, onAc: false } };
    const r = plan(stopped('10:11', '10:00', [], ac), stoppedSession('10:00'));
    expect(r.due.map((n) => n.kind)).toEqual(['charging_ended']);
    expect(r.due[0]!.content.body).not.toMatch(/phí/);
  });
});

describe('cổng 60 giây (phiên chưa dừng)', () => {
  const full = { lastSoc: 99 };

  it('tính từ lúc xe bắt đầu ngừng: D = 09:20 (pin đầy), báo từ 09:21', () => {
    expect(plan(input('09:20:30', full))).toEqual({ due: [], wakeAt: at('09:21') });
    expect(dueKinds(input('09:21:00', full))).toEqual(['charging_ended']);
  });

  it('quy tắc 10 phút đã đủ 60 giây từ trước: không chờ thêm', () => {
    expect(dueKinds(input('09:30:01'))).toEqual(['charging_ended']);
  });

  it('xe đầy pin đổi trạng thái liên tục trong 60 giây: không có lần ngừng nào được báo', () => {
    const flap = [
      ...base,
      ev('09:20:20', 'Charging'),
      ev('09:20:30', 'SuspendedEV'),
      ev('09:20:45', 'Charging'),
      ev('09:20:50', 'SuspendedEV'),
    ];
    for (const now of ['09:20:10', '09:20:40', '09:20:55', '09:21:40'])
      expect(
        dueKinds(input(now, { ...full, statuses: flap.filter((e) => e.receivedAt <= at(now)) })),
      ).toEqual([]);
    expect(dueKinds(input('09:21:50', { ...full, statuses: flap }))).toEqual(['charging_ended']);
  });
});

describe('hoãn thay vì huỷ (cùng episode_at)', () => {
  it('tạm chưa có D: chờ, không huỷ', () => {
    const i = input('09:25');
    expect(evaluateNotice('charging_ended', at('08:00'), session(), prog(i), i.now)).toEqual({
      state: 'wait',
      at: null,
      expiresAt: null,
      wakeAt: at('09:30'),
    });
  });

  it('mốc ở tương lai: chờ tới mốc', () => {
    expect(evaluate('idle_fee_started', input('09:35'))).toMatchObject({
      state: 'wait',
      at: at('09:40'),
      expiresAt: at('10:10'),
      wakeAt: at('09:40'),
    });
  });
});

describe('mức phí', () => {
  /** Miễn phí 10 phút, phút 11: 1.000 đ, từ phút 12: 3.000 đ. */
  const stepped: IdleFeeSchedule = {
    graceMin: 10,
    capVnd: 500_000,
    steps: [
      { fromMinute: 11, toMinute: 11, vndPerMinute: 1_000 },
      { fromMinute: 12, toMinute: null, vndPerMinute: 3_000 },
    ],
  };
  const over = { fee: { schedule: stepped, onAc: true } };

  it('idle_fee_started gửi muộn: "hiện" theo mức lúc gửi; ngừng sạc ghi mức của phút đầu', () => {
    const late = evaluate('idle_fee_started', input('09:42', over));
    expect(late).toMatchObject({ state: 'due' });
    expect((late as { content: { body: string } }).content.body).toBe(
      'Trạm A, súng 1. Phí tính từ 09:40, hiện 3.000 đ/phút, tối đa 500.000 đ. Vui lòng rút súng.',
    );
    const ended = evaluate('charging_ended', input('09:35', over));
    expect((ended as { content: { body: string } }).content.body).toContain(
      'Từ 09:40: 1.000 đ/phút.',
    );
  });

  it('charging_ended tới muộn, đã qua giờ tính phí: câu "đã tính từ"', () => {
    const e = evaluate('charging_ended', input('09:45'));
    expect((e as { content: { body: string } }).content.body).toBe(
      'Trạm A, súng 1. Phí chiếm chỗ đã tính từ 09:40, 1.000 đ/phút. Vui lòng rút súng.',
    );
  });

  it('miễn phí ngắn hơn 2 phút: không có báo trước', () => {
    const short = {
      fee: {
        schedule: {
          ...DEFAULT_IDLE_FEE,
          graceMin: 1,
          steps: [{ fromMinute: 2, toMinute: null, vndPerMinute: 500 }],
        },
        onAc: true,
      },
    };
    expect(evaluate('idle_grace_ending', input('09:31', short))).toEqual({
      state: 'absent',
      reason: 'not_applicable',
    });
  });

  it('cửa sổ đã đóng (đã rút) → hai loại về phí idle_window_closed hoặc connector_released', () => {
    const i = stopped('10:30', '10:00', [ev('10:20', 'Faulted')]);
    expect(prog(i).idle?.state).toBe('closed');
    expect(evaluate('idle_fee_started', i, stoppedSession('10:00'))).toEqual({
      state: 'absent',
      reason: 'idle_window_closed',
    });
  });
});
