/**
 * T253 phần C — `resolveIdleWindow` (bảng §8 của đề T253-C). Phiên dừng lúc 10:00 (giờ VN) ngày cố
 * định, biểu phí mặc định; mọi giờ truyền vào, không phụ thuộc thứ / giờ máy chạy test.
 */
import { DEFAULT_IDLE_FEE, idleFee, type IdleFeeSchedule } from './idle-fee.js';
import {
  IDLE_TIMEOUT_MIN,
  idleCountStart,
  resolveIdleWindow,
  type IdleConnection,
  type IdleStatusEvent,
  type IdleWindowInput,
} from './idle-window.js';

const at = (hhmmss: string) => new Date(`2026-03-10T${hhmmss}+07:00`);
const ev = (time: string, status: string, connectorNo = 1): IdleStatusEvent => ({
  connectorNo,
  status,
  receivedAt: at(time),
});

/** `m` phút sau lúc dừng 10:00. */
const min = (m: number) => new Date(at('10:00:00').getTime() + m * 60_000);

/** Mặc định trụ còn sống: epoch mở từ 08:00, bản tin cuối (Heartbeat) đúng lúc `now`. */
function input(over: Partial<IdleWindowInput> = {}): IdleWindowInput {
  const now = over.now ?? at('23:59:00');
  return {
    now,
    receivedStoppedAt: at('10:00:00'),
    deliveredOffline: false,
    stopReason: 'Remote',
    connectorType: 'ccs2',
    connectorNo: 1,
    schedule: DEFAULT_IDLE_FEE,
    onAc: true,
    statuses: [ev('09:00:00', 'Preparing'), ev('09:01:00', 'Charging')],
    lastSoc: null,
    connections: [{ openedAt: at('08:00:00'), closedAt: null, lastMessageAt: now }],
    nextSessionStartedAt: null,
    ...over,
  };
}
const withEvents = (...extra: IdleStatusEvent[]) =>
  input({ statuses: [...input().statuses, ...extra] });

/** Kết quả gọn để so bảng: phút, phí, lý do (hoặc 'open'). */
function result(i: IdleWindowInput) {
  const w = resolveIdleWindow(i);
  if (w.state === 'none') return 'none';
  if (w.state === 'open') return 'open';
  return { minutes: w.minutes, fee: idleFee(w.minutes, i.schedule), reason: w.reason };
}

describe('resolveIdleWindow — bảng §8', () => {
  const cases: [string, IdleWindowInput, ReturnType<typeof result>][] = [
    [
      'Available 10:08',
      withEvents(ev('10:08:00', 'Available')),
      { minutes: 8, fee: 0, reason: 'released' },
    ],
    [
      'Available 10:25',
      withEvents(ev('10:25:00', 'Available')),
      { minutes: 25, fee: 15_000, reason: 'released' },
    ],
    [
      'Mất kết nối 10:22, nối lại 10:30, Available 10:40',
      input({
        statuses: [...input().statuses, ev('10:40:00', 'Available')],
        connections: [
          { openedAt: at('08:00:00'), closedAt: at('10:22:00'), lastMessageAt: null },
          { openedAt: at('10:30:00'), closedAt: null, lastMessageAt: at('10:40:00') },
        ],
      }),
      { minutes: 22, fee: 12_000, reason: 'disconnected' },
    ],
    [
      'Faulted 10:15, Available 10:50',
      withEvents(ev('10:15:00', 'Faulted'), ev('10:50:00', 'Available')),
      { minutes: 15, fee: 5_000, reason: 'fault' },
    ],
    [
      'Faulted ngay sau dừng (cùng giây), Available 10:40',
      input({
        statuses: [
          ...input().statuses,
          {
            connectorNo: 1,
            status: 'Faulted',
            receivedAt: new Date(at('10:00:00').getTime() + 400),
          },
          ev('10:40:00', 'Available'),
        ],
      }),
      { minutes: 0, fee: 0, reason: 'fault' },
    ],
    [
      'Faulted trước dừng, sau Charging cuối',
      withEvents(ev('09:55:00', 'Faulted'), ev('10:30:00', 'Available')),
      { minutes: 0, fee: 0, reason: 'fault' },
    ],
    [
      'stop_reason = PowerLoss',
      input({
        stopReason: 'PowerLoss',
        statuses: [...input().statuses, ev('10:40:00', 'Available')],
      }),
      { minutes: 0, fee: 0, reason: 'fault' },
    ],
    [
      'Phiên khác bắt đầu 10:14',
      input({ nextSessionStartedAt: at('10:14:00') }),
      { minutes: 14, fee: 4_000, reason: 'next_session' },
    ],
    [
      'Finishing, Preparing, rồi Available 10:25',
      withEvents(
        ev('10:00:01', 'Finishing'),
        ev('10:10:00', 'Preparing'),
        ev('10:25:00', 'Available'),
      ),
      { minutes: 25, fee: 15_000, reason: 'released' },
    ],
    [
      'connector_no = 0 báo Available 10:05, súng Available 10:25',
      withEvents(ev('10:05:00', 'Available', 0), ev('10:25:00', 'Available')),
      { minutes: 25, fee: 15_000, reason: 'released' },
    ],
    ['Không có sự kiện, now 15:27', input({ now: at('15:27:59') }), 'open'],
    [
      'Không có sự kiện, now 15:28',
      input({ now: at('15:28:00') }),
      { minutes: 328, fee: 1_000_000, reason: 'cap' },
    ],
    [
      'SuspendedEV 09:40, SoC 100, Available 10:05',
      input({
        lastSoc: 100,
        statuses: [...input().statuses, ev('09:40:00', 'SuspendedEV'), ev('10:05:00', 'Available')],
      }),
      { minutes: 25, fee: 15_000, reason: 'released' },
    ],
    [
      'SuspendedEV 09:55 (chưa đủ 10 phút), SoC 80, Available 10:05',
      input({
        lastSoc: 80,
        statuses: [...input().statuses, ev('09:55:00', 'SuspendedEV'), ev('10:05:00', 'Available')],
      }),
      { minutes: 5, fee: 0, reason: 'released' },
    ],
    [
      'SuspendedEV 09:40, Charging 09:45 (SoC 100) → tính từ 10:00',
      input({
        lastSoc: 100,
        statuses: [
          ...input().statuses,
          ev('09:40:00', 'SuspendedEV'),
          ev('09:45:00', 'Charging'),
          ev('10:25:00', 'Available'),
        ],
      }),
      { minutes: 25, fee: 15_000, reason: 'released' },
    ],
    [
      'delivered_offline',
      input({
        deliveredOffline: true,
        statuses: [...input().statuses, ev('10:40:00', 'Available')],
      }),
      { minutes: 0, fee: 0, reason: 'offline_stop' },
    ],
    [
      'Súng type2, on_ac = false',
      input({ connectorType: 'type2', onAc: false }),
      { minutes: 0, fee: 0, reason: 'not_charged' },
    ],
    // Sửa sau review plan: CSMS khởi động lại ghi closed_at = bản tin cuối = StopTransaction.
    [
      'Epoch đóng đúng lúc D, nối lại 10:05, Available 10:40',
      input({
        statuses: [...input().statuses, ev('10:40:00', 'Available')],
        connections: [
          { openedAt: at('08:00:00'), closedAt: at('10:00:00'), lastMessageAt: null },
          { openedAt: at('10:05:00'), closedAt: null, lastMessageAt: at('10:40:00') },
        ],
      }),
      { minutes: 0, fee: 0, reason: 'disconnected' },
    ],
    [
      'Epoch đóng trước D 1 giây',
      input({
        statuses: [...input().statuses, ev('10:40:00', 'Available')],
        connections: [
          { openedAt: at('08:00:00'), closedAt: at('09:59:59'), lastMessageAt: null },
          { openedAt: at('10:05:00'), closedAt: null, lastMessageAt: at('10:40:00') },
        ],
      }),
      { minutes: 0, fee: 0, reason: 'disconnected' },
    ],
  ];
  it.each(cases)('%s', (_name, i, expected) => {
    expect(result(i)).toEqual(expected);
  });
});

describe('resolveIdleWindow — mốc giờ và biên', () => {
  it('trả lúc ngừng cấp điện và lúc dừng đếm (giờ CSMS nhận)', () => {
    const w = resolveIdleWindow(
      input({
        lastSoc: 99,
        statuses: [...input().statuses, ev('09:40:00', 'SuspendedEV'), ev('10:05:00', 'Available')],
      }),
    );
    expect(w).toEqual({
      state: 'closed',
      deliveryEndedAt: at('09:40:00'),
      endedAt: at('10:05:00'),
      minutes: 25,
      reason: 'released',
    });
  });

  it('nhiều SuspendedEV liên tiếp → lấy cái đầu sau Charging cuối', () => {
    const w = resolveIdleWindow(
      input({
        lastSoc: 100,
        statuses: [
          ...input().statuses,
          ev('09:40:00', 'SuspendedEV'),
          ev('09:50:00', 'SuspendedEV'),
          ev('10:05:00', 'Available'),
        ],
      }),
    );
    expect(w).toMatchObject({ deliveryEndedAt: at('09:40:00'), minutes: 25 });
  });

  it('súng đã Available trước lúc nhận StopTransaction → released, 0 phút', () => {
    expect(result(withEvents(ev('09:59:58', 'Available')))).toEqual({
      minutes: 0,
      fee: 0,
      reason: 'released',
    });
  });

  it('hai sự kiện cùng lúc → theo thứ tự bảng (released trước fault trước disconnected)', () => {
    const t = at('10:20:00');
    const w = resolveIdleWindow(
      input({
        statuses: [...input().statuses, ev('10:20:00', 'Faulted', 0), ev('10:20:00', 'Available')],
        connections: [{ openedAt: at('08:00:00'), closedAt: t, lastMessageAt: null }],
        nextSessionStartedAt: t,
      }),
    );
    expect(w).toMatchObject({ reason: 'released', minutes: 20 });
    const w2 = resolveIdleWindow(
      input({
        statuses: [...input().statuses, ev('10:20:00', 'Unavailable', 0)],
        connections: [{ openedAt: at('08:00:00'), closedAt: t, lastMessageAt: null }],
      }),
    );
    expect(w2).toMatchObject({ reason: 'fault', minutes: 20 });
  });

  it('epoch chưa có closed_at nhưng đã có epoch sau → dừng ở bản tin cuối của epoch cũ, không ở lúc mở epoch sau', () => {
    expect(
      result(
        input({
          connections: [
            { openedAt: at('08:00:00'), closedAt: null, lastMessageAt: at('10:12:00') },
            { openedAt: at('10:30:00'), closedAt: null, lastMessageAt: at('11:00:00') },
          ] satisfies IdleConnection[],
          statuses: [...input().statuses, ev('11:00:00', 'Available')],
        }),
      ),
    ).toEqual({ minutes: 12, fee: 2_000, reason: 'disconnected' });
  });

  it('sự kiện sau now coi như chưa xảy ra', () => {
    expect(
      result(
        input({
          now: at('10:20:00'),
          statuses: [...input().statuses, ev('10:25:00', 'Available')],
        }),
      ),
    ).toBe('open');
  });

  it('biểu phí không chạm trần (bậc cuối 0 đ) → dừng ở 24 giờ', () => {
    const free: IdleFeeSchedule = {
      graceMin: 10,
      capVnd: 1_000_000,
      steps: [
        { fromMinute: 11, toMinute: 60, vndPerMinute: 1_000 },
        { fromMinute: 61, toMinute: null, vndPerMinute: 0 },
      ],
    };
    const i = input({ schedule: free, now: new Date(at('10:00:00').getTime() + 2 * 86400_000) });
    expect(result(i)).toEqual({ minutes: IDLE_TIMEOUT_MIN, fee: 50_000, reason: 'timeout' });
  });

  it('trần 0 đồng → not_charged', () => {
    expect(result(input({ schedule: { ...DEFAULT_IDLE_FEE, capVnd: 0 } }))).toEqual({
      minutes: 0,
      fee: 0,
      reason: 'not_charged',
    });
  });

  it('trụ AC mà phiên bản cho thu → vẫn thu', () => {
    expect(
      result(
        input({
          connectorType: 'type2',
          statuses: [...input().statuses, ev('10:25:00', 'Available')],
        }),
      ),
    ).toEqual({ minutes: 25, fee: 15_000, reason: 'released' });
  });

  it('Faulted của cả trụ trước dừng → fault; Available của cả trụ sau dừng không dừng đếm', () => {
    expect(result(withEvents(ev('09:30:00', 'Faulted', 0)))).toEqual({
      minutes: 0,
      fee: 0,
      reason: 'fault',
    });
    expect(
      result(
        input({
          now: at('10:30:00'),
          statuses: [...input().statuses, ev('10:05:00', 'Available', 0)],
        }),
      ),
    ).toBe('open');
  });
});

describe('resolveIdleWindow — CSMS tắt đột ngột (epoch chưa ghi closed_at)', () => {
  const open1 = (last: Date | null): IdleConnection => ({
    openedAt: at('08:00:00'),
    closedAt: null,
    lastMessageAt: last,
  });

  it('(a) epoch mở, bản tin cuối phút 5, now phút 400 → open (không chốt cap)', () => {
    expect(result(input({ now: min(400), connections: [open1(min(5))] }))).toBe('open');
  });

  it('(b) như (a) nhưng trụ nối lại epoch mới ở phút 90 → 5 phút, disconnected', () => {
    expect(
      result(
        input({
          now: min(400),
          connections: [
            open1(min(5)),
            { openedAt: min(90), closedAt: null, lastMessageAt: min(400) },
          ],
        }),
      ),
    ).toEqual({ minutes: 5, fee: 0, reason: 'disconnected' });
  });

  it('(c) epoch mở, bản tin cuối phút 330 → 328 phút cap', () => {
    expect(result(input({ now: min(400), connections: [open1(min(330))] }))).toEqual({
      minutes: 328,
      fee: 1_000_000,
      reason: 'cap',
    });
  });

  it('(d) biểu phí không chạm trần: timeout chỉ khi đã nghe trụ sau 24 giờ', () => {
    const free: IdleFeeSchedule = {
      graceMin: 10,
      capVnd: 1_000_000,
      steps: [
        { fromMinute: 11, toMinute: 60, vndPerMinute: 1_000 },
        { fromMinute: 61, toMinute: null, vndPerMinute: 0 },
      ],
    };
    const now = min(IDLE_TIMEOUT_MIN + 600);
    expect(
      result(input({ schedule: free, now, connections: [open1(min(IDLE_TIMEOUT_MIN - 1))] })),
    ).toBe('open');
    expect(
      result(input({ schedule: free, now, connections: [open1(min(IDLE_TIMEOUT_MIN))] })),
    ).toEqual({ minutes: IDLE_TIMEOUT_MIN, fee: 50_000, reason: 'timeout' });
  });

  it('(e) epoch cũ chưa đóng, bản tin cuối đúng lúc dừng, đã có epoch mới → 0 phút, disconnected', () => {
    expect(
      result(
        input({
          now: min(400),
          statuses: [...input().statuses, ev('10:40:00', 'Available')],
          connections: [
            open1(min(0)),
            { openedAt: min(5), closedAt: null, lastMessageAt: min(400) },
          ],
        }),
      ),
    ).toEqual({ minutes: 0, fee: 0, reason: 'disconnected' });
  });

  it('epoch cũ chưa đóng, không có bản tin nào từ lúc bắt đầu phiên, đã có epoch mới → coi như mất lúc dừng', () => {
    expect(
      result(
        input({
          now: min(400),
          connections: [
            open1(null),
            { openedAt: min(90), closedAt: null, lastMessageAt: min(400) },
          ],
        }),
      ),
    ).toEqual({ minutes: 0, fee: 0, reason: 'disconnected' });
  });

  it('released / fault / next_session vẫn lấy sự kiện sớm nhất dù chưa nghe trụ tới mốc cap', () => {
    expect(
      result(
        input({
          now: min(400),
          connections: [open1(min(25))],
          statuses: [...input().statuses, ev('10:25:00', 'Available')],
        }),
      ),
    ).toEqual({ minutes: 25, fee: 15_000, reason: 'released' });
  });

  it('trụ không có dòng kết nối nào → giữ hành vi cũ: cap / timeout theo now', () => {
    expect(result(input({ now: at('15:28:00'), connections: [] }))).toEqual({
      minutes: 328,
      fee: 1_000_000,
      reason: 'cap',
    });
    expect(result(input({ now: at('15:27:59'), connections: [] }))).toBe('open');
  });
});

/**
 * Phần D (bảng §6 của đề T253-D): Charging 08:00, SuspendedEV 09:20, SoC 80, dừng 10:55,
 * Available 11:00, một kết nối thông suốt, biểu phí mặc định. Mỗi ca chỉ đổi phần ghi ra.
 */
describe('resolveIdleWindow — phần D, SuspendedEV liên tục 10 phút', () => {
  const epoch1 = (closedAt: Date | null = null, last: Date | null = at('23:59:00')) => ({
    openedAt: at('07:00:00'),
    closedAt,
    lastMessageAt: last,
  });
  const epoch2 = (openedAt: string) => ({
    openedAt: at(openedAt),
    closedAt: null,
    lastMessageAt: at('23:59:00'),
  });
  const charging = [ev('08:00:00', 'Preparing'), ev('08:00:30', 'Charging')];
  const base = [...charging, ev('09:20:00', 'SuspendedEV')];
  function d(over: Partial<IdleWindowInput> = {}, extra: IdleStatusEvent[] = []): IdleWindowInput {
    return input({
      receivedStoppedAt: at('10:55:00'),
      lastSoc: 80,
      statuses: [...base, ...extra, ev('11:00:00', 'Available')],
      connections: [epoch1()],
      ...over,
    });
  }
  function row(i: IdleWindowInput) {
    const w = resolveIdleWindow(i);
    if (w.state !== 'closed') return w.state;
    return {
      d: w.deliveryEndedAt.toISOString(),
      minutes: w.minutes,
      fee: idleFee(w.minutes, i.schedule),
      reason: w.reason,
    };
  }
  const iso = (t: string) => at(t).toISOString();
  const cases: [string, IdleWindowInput, ReturnType<typeof row>][] = [
    ['Ca gốc', d(), { d: iso('09:30:00'), minutes: 90, fee: 110_000, reason: 'released' }],
    [
      'SoC không có (AC, on_ac = true)',
      d({ lastSoc: null, connectorType: 'type2', onAc: true }),
      { d: iso('09:30:00'), minutes: 90, fee: 110_000, reason: 'released' },
    ],
    [
      'SoC 100 (quy tắc cũ), SuspendedEV 9:00',
      d({
        lastSoc: 100,
        statuses: [...charging, ev('09:00:00', 'SuspendedEV'), ev('11:00:00', 'Available')],
      }),
      { d: iso('09:00:00'), minutes: 120, fee: 170_000, reason: 'released' },
    ],
    [
      'SuspendedEV 9:12, dừng 9:20 (chưa đủ 10 phút), Available 9:50',
      d({
        receivedStoppedAt: at('09:20:00'),
        statuses: [...charging, ev('09:12:00', 'SuspendedEV'), ev('09:50:00', 'Available')],
      }),
      { d: iso('09:20:00'), minutes: 30, fee: 20_000, reason: 'released' },
    ],
    [
      'SuspendedEV lặp lại 9:25',
      d({}, [ev('09:25:00', 'SuspendedEV')]),
      { d: iso('09:30:00'), minutes: 90, fee: 110_000, reason: 'released' },
    ],
    [
      'Charging 9:45, dừng 10:30, Available 10:40',
      d({
        receivedStoppedAt: at('10:30:00'),
        statuses: [...base, ev('09:45:00', 'Charging'), ev('10:40:00', 'Available')],
      }),
      { d: iso('10:30:00'), minutes: 10, fee: 0, reason: 'released' },
    ],
    [
      'SuspendedEVSE 9:25, SuspendedEV 9:40',
      d({}, [ev('09:25:00', 'SuspendedEVSE'), ev('09:40:00', 'SuspendedEV')]),
      { d: iso('09:50:00'), minutes: 70, fee: 70_000, reason: 'released' },
    ],
    [
      'Faulted 9:25, SuspendedEV 9:40',
      d({}, [ev('09:25:00', 'Faulted'), ev('09:40:00', 'SuspendedEV')]),
      { d: iso('09:50:00'), minutes: 70, fee: 70_000, reason: 'released' },
    ],
    [
      'Faulted 9:25, không có gì thêm',
      d({}, [ev('09:25:00', 'Faulted')]),
      { d: iso('10:55:00'), minutes: 0, fee: 0, reason: 'fault' },
    ],
    [
      'Mất kết nối 9:25, nối lại 9:35, SuspendedEV 9:35',
      d({ connections: [epoch1(at('09:25:00')), epoch2('09:35:00')] }, [
        ev('09:35:00', 'SuspendedEV'),
      ]),
      { d: iso('09:45:00'), minutes: 75, fee: 80_000, reason: 'released' },
    ],
    [
      'Mất kết nối 9:25, nối lại 9:35, không gửi lại trạng thái',
      d({ connections: [epoch1(at('09:25:00')), epoch2('09:35:00')] }),
      { d: iso('10:55:00'), minutes: 5, fee: 0, reason: 'released' },
    ],
    [
      'Mất kết nối 9:50',
      d({ connections: [epoch1(at('09:50:00')), epoch2('09:55:00')] }),
      { d: iso('09:30:00'), minutes: 20, fee: 10_000, reason: 'disconnected' },
    ],
    [
      'Không có Charging nào',
      d({
        statuses: [
          ev('08:00:00', 'Preparing'),
          ev('09:00:00', 'SuspendedEV'),
          ev('11:00:00', 'Available'),
        ],
      }),
      { d: iso('10:55:00'), minutes: 5, fee: 0, reason: 'released' },
    ],
    [
      'Epoch chưa ghi closed_at, đã có epoch mới (bản tin cuối 9:25, epoch 2 từ 9:35)',
      d({ connections: [epoch1(null, at('09:25:00')), epoch2('09:35:00')] }),
      { d: iso('10:55:00'), minutes: 5, fee: 0, reason: 'released' },
    ],
    [
      'Epoch mới nhất chưa đóng nhưng im lặng (bản tin cuối 9:25 < mốc 9:30)',
      d({ connections: [epoch1(null, at('09:25:00'))] }),
      { d: iso('10:55:00'), minutes: 5, fee: 0, reason: 'released' },
    ],
    [
      'Trụ không có dòng kết nối nào → không áp dụng quy tắc 10 phút',
      d({ connections: [] }),
      { d: iso('10:55:00'), minutes: 5, fee: 0, reason: 'released' },
    ],
  ];
  it.each(cases)('%s', (_name, i, expected) => {
    expect(row(i)).toEqual(expected);
  });

  it('stop_reason = PowerLoss → 0 phút, fault', () => {
    expect(result(d({ stopReason: 'PowerLoss' }))).toEqual({ minutes: 0, fee: 0, reason: 'fault' });
  });

  it('phiên chưa dừng: chưa đủ 10 phút → none; đủ 10 phút → open từ 9:30', () => {
    const live = (now: string) =>
      d({
        now: at(now),
        receivedStoppedAt: null,
        statuses: base,
        connections: [epoch1(null, at(now))],
      });
    expect(resolveIdleWindow(live('09:25:00'))).toEqual({ state: 'none' });
    expect(idleCountStart(live('09:25:00'))).toMatchObject({
      at: null,
      suspendedAt: at('09:20:00'),
      expectedAt: at('09:30:00'),
      pausedAt: [at('09:20:00')],
    });
    expect(resolveIdleWindow(live('09:35:00'))).toEqual({
      state: 'open',
      deliveryEndedAt: at('09:30:00'),
    });
  });

  it('biên: ngừng 9 phút 59 giây rồi sạc lại → không tính; D là lúc dừng phiên', () => {
    const resumed = [...base, ev('09:29:59', 'Charging')];
    const live = (now: string, statuses: IdleStatusEvent[]) =>
      d({
        now: at(now),
        receivedStoppedAt: null,
        statuses,
        connections: [epoch1(null, at(now))],
      });
    expect(resolveIdleWindow(live('09:29:59', base))).toEqual({ state: 'none' });
    expect(resolveIdleWindow(live('09:45:00', resumed))).toEqual({ state: 'none' });
    expect(
      row(
        d({
          receivedStoppedAt: at('10:30:00'),
          statuses: [...resumed, ev('10:40:00', 'Available')],
        }),
      ),
    ).toEqual({ d: iso('10:30:00'), minutes: 10, fee: 0, reason: 'released' });
  });

  it('biên: đoạn bị cắt ở 9 phút 59 giây → không tính; đủ đúng 10 phút → coi là sạc xong', () => {
    expect(row(d({}, [ev('09:29:59', 'SuspendedEVSE')]))).toMatchObject({ d: iso('10:55:00') });
    expect(row(d({}, [ev('09:30:00', 'SuspendedEVSE')]))).toMatchObject({ d: iso('09:30:00') });
    const now = at('09:30:00');
    expect(
      resolveIdleWindow(
        d({ now, receivedStoppedAt: null, statuses: base, connections: [epoch1(null, now)] }),
      ),
    ).toEqual({ state: 'open', deliveryEndedAt: now });
  });

  it.each([
    ['09:40:59', 10, 0],
    ['09:41:00', 11, 1_000],
  ])('biên: xe ngừng 9:20, rút súng %s → %i phút, %i đ', (release, minutes, fee) => {
    const i = d({ statuses: [...base, ev(release, 'Available')] });
    expect(row(i)).toEqual({ d: iso('09:30:00'), minutes, fee, reason: 'released' });
  });

  it('phiên chưa dừng, không có Charging → không chờ, không có mốc ngừng', () => {
    expect(
      idleCountStart(
        d({
          now: at('09:40:00'),
          receivedStoppedAt: null,
          statuses: [ev('08:00:00', 'Preparing'), ev('09:00:00', 'SuspendedEV')],
        }),
      ),
    ).toEqual({ at: null, rule: null, suspendedAt: null, expectedAt: null, pausedAt: [] });
  });
});
