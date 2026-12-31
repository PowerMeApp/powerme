/**
 * T253 phần D — `idleLive` (bảng `idle-live.spec.ts` §6 của đề T253-D). Ca gốc: Charging 08:00,
 * SuspendedEV 09:20 (D = 09:30), SoC 80, phiên chưa dừng, một kết nối nghe trụ tới `now`, biểu phí mặc định.
 * Ngày cố định, giờ có múi `+07:00`: không phụ thuộc giờ / múi giờ máy chạy test.
 */
import { DEFAULT_IDLE_FEE, type IdleFeeSchedule } from './idle-fee.js';
import { idleLive, type IdleLiveInput } from './idle-live.js';
import type { IdleStatusEvent } from './idle-window.js';

const at = (t: string) => new Date(`2026-03-10T${t.length === 5 ? `${t}:00` : t}+07:00`);
const iso = (hhmm: string) => at(hhmm).toISOString();
const ev = (time: string, status: string, connectorNo = 1): IdleStatusEvent => ({
  connectorNo,
  status,
  receivedAt: at(time),
});
const base = [ev('07:59', 'Preparing'), ev('08:00', 'Charging'), ev('09:20', 'SuspendedEV')];

function live(now: string, over: Partial<IdleLiveInput> = {}): IdleLiveInput {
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
const kinds = (i: IdleLiveInput) => idleLive(i).notices.map((n) => `${n.kind}@${n.at}`);
const withSchedule = (schedule: IdleFeeSchedule) => ({ fee: { schedule, onAc: true } });

describe('idleLive — bảng §6, ca gốc theo now', () => {
  const cases: [string, string, number, number, number, string[]][] = [
    ['08:30', 'none', 0, 0, 0, []],
    ['09:25', 'waiting', 0, 0, 0, [`vehicle_paused@${iso('09:20')}`]],
    [
      '09:35',
      'grace',
      5,
      0,
      0,
      [`vehicle_paused@${iso('09:20')}`, `charging_ended@${iso('09:30')}`],
    ],
    [
      '09:39',
      'grace',
      9,
      0,
      0,
      [
        `vehicle_paused@${iso('09:20')}`,
        `charging_ended@${iso('09:30')}`,
        `idle_grace_ending@${iso('09:38')}`,
      ],
    ],
    [
      '09:50',
      'accruing',
      20,
      10_000,
      1_000,
      [
        `vehicle_paused@${iso('09:20')}`,
        `charging_ended@${iso('09:30')}`,
        `idle_grace_ending@${iso('09:38')}`,
        `idle_fee_started@${iso('09:40')}`,
      ],
    ],
    [
      '10:31',
      'accruing',
      61,
      52_000,
      2_000,
      [
        `vehicle_paused@${iso('09:20')}`,
        `charging_ended@${iso('09:30')}`,
        `idle_grace_ending@${iso('09:38')}`,
        `idle_fee_started@${iso('09:40')}`,
      ],
    ],
  ];
  // Ca 08:30: chưa có SuspendedEV.
  const at0830 = live('08:30', { statuses: base.slice(0, 2) });
  it.each(cases)('now %s → %s', (now, state, minutes, amount, rate, expected) => {
    const i = now === '08:30' ? at0830 : live(now);
    const { idle } = idleLive(i);
    expect(idle).toMatchObject({ state, minutes, amount_vnd: amount, rate_vnd_per_minute: rate });
    expect(kinds(i)).toEqual(expected);
  });

  it('các trường đếm ngược lúc 9:50', () => {
    const { idle, notices } = idleLive(live('09:50'));
    expect(idle).toEqual({
      state: 'accruing',
      server_time: iso('09:50'),
      provisional: true,
      suspended_at: iso('09:20'),
      counts_from: iso('09:30'),
      fee_starts_at: iso('09:40'),
      minutes: 20,
      amount_vnd: 10_000,
      rate_vnd_per_minute: 1_000,
      next_rate_at: iso('10:30'),
      next_rate_vnd_per_minute: 2_000,
      cap_vnd: 1_000_000,
      cap_at: new Date(at('09:30').getTime() + 328 * 60_000).toISOString(),
      ended_at: null,
      end_reason: null,
    });
    expect(notices.find((n) => n.kind === 'idle_fee_started')).toMatchObject({
      rate_vnd_per_minute: 1_000,
    });
    expect(notices.find((n) => n.kind === 'charging_ended')).toMatchObject({
      idle_fee_applies: true,
    });
    expect(notices.find((n) => n.kind === 'vehicle_paused')).toMatchObject({
      idle_fee_applies: true,
    });
  });

  it('lúc 9:25 (waiting): counts_from là D dự kiến 9:30, fee_starts_at 9:40', () => {
    expect(idleLive(live('09:25')).idle).toMatchObject({
      counts_from: iso('09:30'),
      fee_starts_at: iso('09:40'),
      suspended_at: iso('09:20'),
    });
  });

  it.each([
    ['09:29:59', 'waiting', 0, 0],
    ['09:30:00', 'grace', 0, 0],
    ['09:39:59', 'grace', 9, 0],
    ['09:40:00', 'accruing', 10, 0],
    ['09:41:00', 'accruing', 11, 1_000],
  ])(
    'biên: xe ngừng 9:20, lúc %s → %s, %i phút, %i đ; phí bắt đầu phút thứ 20',
    (now, state, minutes, amount) => {
      const { idle, notices } = idleLive(live(now));
      expect(idle).toMatchObject({
        state,
        minutes,
        amount_vnd: amount,
        suspended_at: iso('09:20'),
        fee_starts_at: iso('09:40'),
      });
      const started = notices.find((n) => n.kind === 'idle_fee_started')?.at ?? null;
      expect(started).toBe(state === 'accruing' ? iso('09:40') : null);
    },
  );

  it('gọi hai lần ra cùng key', () => {
    const a = idleLive(live('10:31')).notices.map((n) => n.key);
    const b = idleLive(live('10:31')).notices.map((n) => n.key);
    expect(a).toEqual(b);
    expect(a).toContain(`charging_ended@${iso('09:30')}`);
  });
});

describe('idleLive — các ca khác', () => {
  it('xe sạc lại 9:45 → none, mất mốc cũ', () => {
    const i = live('09:50', { statuses: [...base, ev('09:45', 'Charging')] });
    expect(idleLive(i).idle).toMatchObject({ state: 'none', counts_from: null, minutes: 0 });
    expect(kinds(i)).toEqual([]);
  });

  it('xe ngừng lại lần nữa → khoá mới', () => {
    const i = live('10:30', {
      statuses: [...base, ev('09:45', 'Charging'), ev('10:15', 'SuspendedEV')],
    });
    expect(kinds(i)).toEqual([`vehicle_paused@${iso('10:15')}`, `charging_ended@${iso('10:25')}`]);
  });

  it('rút súng ở phút 5 (dừng 9:34, Available 9:35) → closed, không có mốc phí', () => {
    const i = live('09:50', {
      receivedStoppedAt: at('09:34'),
      statuses: [...base, ev('09:35', 'Available')],
    });
    expect(idleLive(i).idle).toMatchObject({
      state: 'closed',
      provisional: false,
      minutes: 5,
      amount_vnd: 0,
      ended_at: iso('09:35'),
      end_reason: 'released',
    });
    expect(kinds(i)).toEqual([`vehicle_paused@${iso('09:20')}`, `charging_ended@${iso('09:30')}`]);
  });

  it('phiên chưa từng có Charging → không waiting, không vehicle_paused', () => {
    const i = live('09:40', { statuses: [ev('07:59', 'Preparing'), ev('09:00', 'SuspendedEV')] });
    expect(idleLive(i).idle).toMatchObject({
      state: 'none',
      suspended_at: null,
      counts_from: null,
    });
    expect(kinds(i)).toEqual([]);
  });

  it.each([
    [0, '09:30', null],
    [2, '09:32', null],
    [25, '09:55', '09:53'],
  ])('graceMin %i → fee_starts_at %s, idle_grace_ending %s', (graceMin, starts, warn) => {
    const schedule: IdleFeeSchedule = {
      ...DEFAULT_IDLE_FEE,
      graceMin,
      steps: [
        { fromMinute: graceMin + 1, toMinute: 60, vndPerMinute: 1_000 },
        { fromMinute: 61, toMinute: null, vndPerMinute: 2_000 },
      ],
    };
    const i = live('10:00', withSchedule(schedule));
    const { idle, notices } = idleLive(i);
    expect(idle?.fee_starts_at).toBe(iso(starts));
    expect(idle?.state).toBe('accruing');
    const grace = notices.find((n) => n.kind === 'idle_grace_ending');
    expect(grace?.at ?? null).toBe(warn === null ? null : iso(warn));
    expect(notices.find((n) => n.kind === 'idle_fee_started')?.at).toBe(iso(starts));
  });

  it('trần 0 → closed not_charged, 0 đồng, mốc không doạ phí', () => {
    const i = live('10:00', withSchedule({ ...DEFAULT_IDLE_FEE, capVnd: 0 }));
    const { idle, notices } = idleLive(i);
    expect(idle).toMatchObject({
      state: 'closed',
      amount_vnd: 0,
      fee_starts_at: null,
      cap_at: null,
      end_reason: 'not_charged',
    });
    expect(notices.map((n) => [n.kind, n.idle_fee_applies])).toEqual([
      ['vehicle_paused', false],
      ['charging_ended', false],
    ]);
  });

  it('súng AC mà phiên bản không thu → vehicle_paused / charging_ended có idle_fee_applies false', () => {
    const i = live('10:00', {
      connectorType: 'type2',
      fee: { schedule: DEFAULT_IDLE_FEE, onAc: false },
    });
    expect(idleLive(i).notices.map((n) => n.idle_fee_applies)).toEqual([false, false]);
  });

  it('không có snapshot → idle null, mốc vẫn có, idle_fee_applies false', () => {
    const i = live('10:00', { fee: null });
    expect(idleLive(i)).toEqual({
      idle: null,
      notices: [
        {
          key: `vehicle_paused@${iso('09:20')}`,
          kind: 'vehicle_paused',
          at: iso('09:20'),
          idle_fee_applies: false,
        },
        {
          key: `charging_ended@${iso('09:30')}`,
          kind: 'charging_ended',
          at: iso('09:30'),
          idle_fee_applies: false,
        },
      ],
    });
  });

  it('bậc giá 0 ngay sau miễn phí → fee_starts_at ở bậc có giá đầu tiên', () => {
    const schedule: IdleFeeSchedule = {
      graceMin: 10,
      capVnd: 1_000_000,
      steps: [
        { fromMinute: 11, toMinute: 20, vndPerMinute: 0 },
        { fromMinute: 21, toMinute: null, vndPerMinute: 1_000 },
      ],
    };
    const g = idleLive(live('09:45', withSchedule(schedule))).idle;
    expect(g).toMatchObject({
      state: 'grace',
      fee_starts_at: iso('09:50'),
      rate_vnd_per_minute: 0,
      next_rate_at: iso('09:50'),
      next_rate_vnd_per_minute: 1_000,
    });
    const i = live('09:55', withSchedule(schedule));
    expect(idleLive(i).idle).toMatchObject({ state: 'accruing', minutes: 25, amount_vnd: 5_000 });
    expect(kinds(i)).toContain(`idle_grace_ending@${iso('09:48')}`);
  });

  it('quá mốc trần, trụ im lặng → vẫn accruing, 328 phút, 1.000.000 đ', () => {
    const now = new Date(at('09:30').getTime() + 400 * 60_000);
    const i: IdleLiveInput = {
      ...live('09:30'),
      now,
      connections: [{ openedAt: at('07:00'), closedAt: null, lastMessageAt: at('10:00') }],
    };
    expect(idleLive(i).idle).toMatchObject({
      state: 'accruing',
      minutes: 328,
      amount_vnd: 1_000_000,
      rate_vnd_per_minute: 0,
      next_rate_at: null,
    });
  });

  it('final: đọc thẳng từ snapshot, mốc tính với D / lúc dừng đếm đã chốt', () => {
    const i = live('12:00', {
      receivedStoppedAt: at('10:55'),
      statuses: [...base, ev('11:00', 'Available')],
      final: {
        state: 'final',
        minutes: 90,
        amount_vnd: 110_000,
        delivery_ended_at: at('09:30'),
        ended_at: at('11:00'),
        end_reason: 'released',
      },
    });
    expect(idleLive(i).idle).toMatchObject({
      state: 'final',
      provisional: false,
      minutes: 90,
      amount_vnd: 110_000,
      counts_from: iso('09:30'),
      ended_at: iso('11:00'),
      rate_vnd_per_minute: 0,
    });
    expect(kinds(i)).toEqual([
      `vehicle_paused@${iso('09:20')}`,
      `charging_ended@${iso('09:30')}`,
      `idle_grace_ending@${iso('09:38')}`,
      `idle_fee_started@${iso('09:40')}`,
    ]);
  });

  it('target_soc_reached: mốc riêng, còn khi xe sạc lại', () => {
    const i = live('09:50', {
      statuses: [...base, ev('09:45', 'Charging')],
      targetSocReachedAt: at('08:40'),
    });
    expect(kinds(i)).toEqual([`target_soc_reached@${iso('08:40')}`]);
  });
});
