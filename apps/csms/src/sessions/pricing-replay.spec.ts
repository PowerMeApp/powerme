/**
 * T257 — Pricing Lab, phần cắt phiên (hàm thuần, không DB): trục giờ, ba bộ biên, chia tiền đã chốt.
 * Mã ca theo Report 5: TC-F19-04, TC-F19-05.
 */
import {
  boundaryRequests,
  dayWindows,
  evnWeeklyBands,
  planSession,
  priceSession,
  replayBands,
  resolveTimeline,
  type PlannedSession,
  type SettledSegmentRow,
  type SettledSessionRow,
} from './pricing-replay.js';
import { windowsFromBands, type WeeklyBand } from './tariff-bands.js';

/** Thời điểm theo giờ Việt Nam. */
const ms = (iso: string) => Date.parse(`${iso}+07:00`);
/** Mốc giờ của dòng SQL (mili giây). */
const vn = ms;

/** Nháp ba khung, cao điểm [peakStart, peakEnd) thứ Hai–thứ Bảy, Chủ nhật không cao điểm. */
function draftBands(
  peakStart = '17:30',
  peakEnd = '22:30',
  prices = [3000, 5000, 7000],
): WeeklyBand[] {
  const [off, normal, peak] = prices as [number, number, number];
  const weekdays = [1, 2, 3, 4, 5, 6] as const;
  return [
    {
      id: 'p0',
      band: 'off_peak',
      timeStart: '00:00',
      timeEnd: '06:00',
      days: [1, 2, 3, 4, 5, 6, 7],
      pricePerKwhVnd: off,
    },
    {
      id: 'p1',
      band: 'normal',
      timeStart: '06:00',
      timeEnd: peakStart,
      days: weekdays,
      pricePerKwhVnd: normal,
    },
    {
      id: 'p2',
      band: 'peak',
      timeStart: peakStart,
      timeEnd: peakEnd,
      days: weekdays,
      pricePerKwhVnd: peak,
    },
    {
      id: 'p3',
      band: 'normal',
      timeStart: peakEnd,
      timeEnd: '24:00',
      days: weekdays,
      pricePerKwhVnd: normal,
    },
    {
      id: 'p4',
      band: 'normal',
      timeStart: '06:00',
      timeEnd: '24:00',
      days: [7],
      pricePerKwhVnd: normal,
    },
  ];
}
const flat = (price: number): WeeklyBand[] => [
  {
    id: 'f',
    band: 'normal',
    timeStart: '00:00',
    timeEnd: '24:00',
    days: [1, 2, 3, 4, 5, 6, 7],
    pricePerKwhVnd: price,
  },
];

function session(
  start: string,
  end: string,
  energy: number,
  over: Partial<SettledSessionRow> = {},
): SettledSessionRow {
  return {
    id: '1',
    site_id: '9',
    priced_clock: 'cp',
    priced_ended_at: vn(end),
    cp_started_at: vn(start),
    cp_stopped_at: vn(end),
    received_started_at: vn(start),
    received_stopped_at: vn(end),
    meter_start_wh: '1000',
    meter_stop_wh: String(1000 + energy),
    energy_wh: String(energy),
    charged_vnd: '0',
    discounts_vnd: '0',
    ...over,
  };
}
/** Phần cũ; `price` → exact = Wh × giá; `amount` (không exact) = dòng cũ. */
function segment(
  start: string,
  end: string,
  wh: number,
  price: number | { amount: number },
): SettledSegmentRow {
  return {
    session_id: '1',
    segment_start: vn(start),
    segment_end: vn(end),
    energy_wh: String(wh),
    amount_vnd:
      typeof price === 'number' ? String(Math.round((wh * price) / 1000)) : String(price.amount),
    exact: typeof price === 'number' ? String(wh * price) : null,
  };
}

const LOW = evnWeeklyBands('low');
const MEDIUM = evnWeeklyBands('medium');

function plan(row: SettledSessionRow, segs: SettledSegmentRow[], draft: WeeklyBand[], evn = LOW) {
  const p = planSession(row, segs, replayBands(draft, evn));
  if (typeof p === 'string') throw new Error(p);
  return p;
}
/** Không có mẫu giữa phiên: Wh tại biên nội suy tuyến tính giữa hai đầu phần cũ. */
const price = (p: PlannedSession) => priceSession(p, new Map())!;
const evnPrices = (r: ReturnType<typeof price>) =>
  r.pieces.map((p) => (p.energyWh ? Number(p.evnMilli / p.energyWh) : null));

describe('T257 pricing-replay', () => {
  it('TC-F19-04 phiên 17:00–18:00 thứ Bảy → hai phần EVN, bình thường và cao điểm', () => {
    const r = price(
      plan(
        session('2026-12-26T17:00:00', '2026-12-26T18:00:00', 10_000),
        [segment('2026-12-26T17:00:00', '2026-12-26T18:00:00', 10_000, 6500)],
        flat(6500),
      ),
    );
    expect(r.pieces.map((p) => p.energyWh)).toEqual([5000n, 5000n]);
    expect(evnPrices(r)).toEqual([2700, 4212]);
    expect(r.pieces.map((p) => p.start)).toEqual([
      ms('2026-12-26T17:00:00'),
      ms('2026-12-26T17:30:00'),
    ]);
    // Nháp = giá đang áp: tiền nháp = tiền đã chốt.
    expect(r.draftGrossVnd).toBe(65_000n);
    expect(r.actualGrossVnd).toBe(65_000n);
  });

  it('TC-F19-05 phiên 18:00–19:00 Chủ nhật → một phần, bình thường', () => {
    const r = price(
      plan(
        session('2026-12-27T18:00:00', '2026-12-27T19:00:00', 10_000),
        [segment('2026-12-27T18:00:00', '2026-12-27T19:00:00', 10_000, 6500)],
        draftBands(),
      ),
    );
    expect(r.pieces).toHaveLength(1);
    expect(evnPrices(r)).toEqual([2700]);
    expect(r.pieces[0]!.draftBand).toBe('normal');
    expect(r.draftGrossVnd).toBe(50_000n);
  });

  it('khung nháp khác khung EVN (cao điểm nháp 18:00–21:00): giá bán và giá vốn đúng từng phần', () => {
    // Thứ Hai 17:00–19:00, 12 000 Wh đều: biên 17:30 (EVN) và 18:00 (nháp).
    const r = price(
      plan(
        session('2026-12-28T17:00:00', '2026-12-28T19:00:00', 12_000),
        [segment('2026-12-28T17:00:00', '2026-12-28T19:00:00', 12_000, 6000)],
        draftBands('18:00', '21:00'),
      ),
    );
    expect(r.pieces.map((p) => [p.draftBand, p.energyWh])).toEqual([
      ['normal', 3000n],
      ['normal', 3000n],
      ['peak', 6000n],
    ]);
    expect(evnPrices(r)).toEqual([2700, 4212, 4212]);
    expect(r.pieces.map((p) => p.draftMilli)).toEqual([15_000_000n, 15_000_000n, 42_000_000n]);
    expect(r.draftGrossVnd).toBe(72_000n);
    // Giá cũ 6000 chia đúng Wh của từng mảnh.
    expect(r.pieces.map((p) => p.actualMilli)).toEqual([18_000_000n, 18_000_000n, 36_000_000n]);
    expect(r.pieces.reduce((s, p) => s + p.actualVnd, 0n)).toBe(r.actualGrossVnd);
    expect(r.pieces.reduce((s, p) => s + p.draftVnd, 0n)).toBe(r.draftGrossVnd);
  });

  it('phiên qua nửa đêm và qua thứ Bảy → Chủ nhật; trung áp', () => {
    // Thứ Bảy 22:00 → Chủ nhật 01:00, 3 000 Wh đều.
    const r = price(
      plan(
        session('2026-12-26T22:00:00', '2026-12-27T01:00:00', 3000),
        [segment('2026-12-26T22:00:00', '2026-12-27T01:00:00', 3000, 5000)],
        draftBands(),
        MEDIUM,
      ),
    );
    expect(r.pieces.map((p) => [p.draftBand, p.energyWh])).toEqual([
      ['peak', 500n],
      ['normal', 1500n],
      ['off_peak', 1000n],
    ]);
    expect(evnPrices(r)).toEqual([3758, 2549, 1534]);
    expect(r.pieces.map((p) => p.start)).toEqual([
      ms('2026-12-26T22:00:00'),
      ms('2026-12-26T22:30:00'),
      ms('2026-12-27T00:00:00'),
    ]);
  });

  it('biên cũ giữ đúng Wh đã chốt, kể cả khi mẫu công tơ nói khác (bằng chứng biên của operator)', () => {
    // Phần cũ chia ở 18:00 với 2 000 Wh (operator ghi), mẫu công tơ lúc 17:45 đã 4 000 Wh.
    const row = session('2026-12-28T17:00:00', '2026-12-28T19:00:00', 6000);
    const segs = [
      segment('2026-12-28T17:00:00', '2026-12-28T18:00:00', 2000, 4000),
      segment('2026-12-28T18:00:00', '2026-12-28T19:00:00', 4000, 8000),
    ];
    const p = plan(row, segs, flat(5000));
    // Biên EVN 17:30 nằm trong phần đầu → cần mẫu; 18:00 là biên cũ → không.
    expect(boundaryRequests(p).map((b) => [b.partIndex, b.at])).toEqual([
      [0, ms('2026-12-28T17:30:00')],
    ]);
    const r = priceSession(
      p,
      new Map([[0, [{ id: 'm1', at: ms('2026-12-28T17:45:00'), receivedAt: 0, wh: 1000 + 4000 }]]]),
    )!;
    // Nội suy 17:30 giữa (17:00, 1000) và (17:45, 5000) = 3666,67 → kẹp ở Wh đã chốt 3000.
    expect(r.pieces.map((p) => p.energyWh)).toEqual([2000n, 0n, 4000n]);
    expect(r.actualGrossVnd).toBe(8000n + 32_000n);
    expect(r.draftGrossVnd).toBe(30_000n);
  });

  it('dòng cũ thiếu exact: milli = amount_vnd × 1000, chia theo Wh, tổng khớp', () => {
    const r = price(
      plan(
        session('2026-12-26T17:00:00', '2026-12-26T18:00:00', 3),
        [segment('2026-12-26T17:00:00', '2026-12-26T18:00:00', 3, { amount: 10 })],
        flat(6500),
      ),
    );
    // 3 Wh đều: 17:30 → round(1,5) = 2 Wh; 10 000 milli chia 2:1 → 6666 / 3334.
    expect(r.pieces.map((p) => p.energyWh)).toEqual([2n, 1n]);
    expect(r.pieces.map((p) => p.actualMilli)).toEqual([6666n, 3334n]);
    expect(r.actualGrossVnd).toBe(10n);
    expect(r.pieces.reduce((s, p) => s + p.actualVnd, 0n)).toBe(10n);
  });

  it('giờ CSMS: cả phiên một khung nháp, một khung EVN lúc nhận StartTransaction', () => {
    const row = session('2026-12-28T17:00:00', '2026-12-28T19:00:00', 10_000, {
      priced_clock: 'csms',
      cp_started_at: vn('2026-12-28T05:00:00'),
      cp_stopped_at: vn('2026-12-28T07:00:00'),
    });
    const p = plan(
      row,
      [segment('2026-12-28T17:00:00', '2026-12-28T19:00:00', 10_000, 5000)],
      draftBands(),
    );
    expect(p.timeline.clock).toBe('csms');
    expect(boundaryRequests(p)).toEqual([]);
    const r = price(p);
    expect(r.pieces).toHaveLength(1);
    expect(r.pieces[0]!.draftBand).toBe('normal');
    expect(evnPrices(r)).toEqual([2700]);
  });

  it('trục giờ: cp_offset từ priced_ended_at; phiên cũ thiếu priced_clock khớp cả hai → giờ trụ', () => {
    const offset = session('2026-12-28T17:00:00', '2026-12-28T18:00:00', 10, {
      priced_clock: 'cp_offset',
      priced_ended_at: vn('2026-12-28T18:00:30'),
    });
    expect(resolveTimeline(offset, [])).toEqual({
      clock: 'cp_offset',
      start: ms('2026-12-28T17:00:30'),
      end: ms('2026-12-28T18:00:30'),
      offsetMs: 30_000,
    });
    const legacy = session('2026-12-28T17:00:00', '2026-12-28T18:00:00', 10, {
      priced_clock: null,
      priced_ended_at: null,
    });
    const one = [segment('2026-12-28T17:00:00', '2026-12-28T18:00:00', 10, 5000)];
    expect(resolveTimeline(legacy, one)?.clock).toBe('cp');
    // Chỉ khớp giờ CSMS.
    const csmsOnly = { ...legacy, cp_started_at: vn('2026-12-28T10:00:00') };
    expect(resolveTimeline(csmsOnly, one)?.clock).toBe('csms');
    // Không khớp gì → bỏ qua.
    const none = { ...csmsOnly, received_started_at: vn('2026-12-28T16:00:00') };
    expect(resolveTimeline(none, one)).toBeNull();
    expect(planSession(none, one, replayBands(flat(1), LOW))).toBe('missing_timeline');
  });

  it('phần cũ không liền, không phủ trục hoặc tổng Wh lệch → segments_inconsistent', () => {
    const row = session('2026-12-28T17:00:00', '2026-12-28T19:00:00', 100);
    const gap = [
      segment('2026-12-28T17:00:00', '2026-12-28T18:00:00', 50, 1000),
      segment('2026-12-28T18:00:01', '2026-12-28T19:00:00', 50, 1000),
    ];
    expect(planSession(row, gap, replayBands(flat(1), LOW))).toBe('segments_inconsistent');
    const short = [segment('2026-12-28T17:00:00', '2026-12-28T19:00:00', 99, 1000)];
    expect(planSession(row, short, replayBands(flat(1), LOW))).toBe('segments_inconsistent');
    expect(planSession(row, [], replayBands(flat(1), LOW))).toBe('segments_inconsistent');
  });

  it('phiên 0 giây: một mảnh, không cần mẫu', () => {
    const p = plan(
      session('2026-12-28T17:00:00', '2026-12-28T17:00:00', 0),
      [segment('2026-12-28T17:00:00', '2026-12-28T17:00:00', 0, 5000)],
      flat(4000),
    );
    expect(boundaryRequests(p)).toEqual([]);
    const r = price(p);
    expect(r.pieces).toHaveLength(1);
    expect(r.draftGrossVnd).toBe(0n);
  });

  it('dayWindows (dựng theo ngày, dùng lại) = windowsFromBands trên mọi khoảng, kể cả qua nửa đêm', () => {
    const cases: [string, string][] = [
      ['2026-12-26T17:00:00', '2026-12-26T18:00:00'],
      ['2026-12-26T22:00:00', '2026-12-28T01:00:00'],
      ['2026-12-27T00:00:00', '2026-12-27T00:00:00'],
      ['2026-12-27T23:59:59', '2026-12-28T00:00:00'],
      ['2026-12-28T06:00:00', '2026-12-28T06:00:00'],
      ['2026-12-31T23:30:00', '2027-01-01T00:30:00'],
    ];
    for (const bands of [draftBands('18:00', '21:00'), LOW, flat(1)]) {
      const cached = dayWindows(bands);
      for (const [from, to] of cases)
        expect(cached(ms(from), ms(to))).toEqual(
          windowsFromBands(bands, new Date(ms(from)), new Date(ms(to))),
        );
    }
  });
});
