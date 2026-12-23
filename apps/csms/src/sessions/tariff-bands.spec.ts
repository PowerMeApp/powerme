/**
 * T253a — khung giá theo thứ (tariff-bands.ts, BR-P66), hàm thuần. Mốc giờ viết rõ +07:00; chạy cả
 * file với TZ=UTC và TZ=America/New_York phải cho cùng kết quả (hàm không dùng múi giờ của máy).
 * 26/12/2026 là thứ Bảy, 27/12 Chủ nhật, 28/12 thứ Hai.
 */
import type { MeterPoint } from '../reconciliation/tariff-clock.js';
import { grossOf, splitByWindows } from './pricing-core.js';
import { checkWeeklyBands, evnBands, windowsFromBands, type WeeklyBand } from './tariff-bands.js';

/** Giá thấp điểm / bình thường / cao điểm: 4.000 / 5.500 / 7.000 đ/kWh. */
const EVN: WeeklyBand[] = evnBands({ off_peak: 4_000, normal: 5_500, peak: 7_000 }).map((b, i) => ({
  ...b,
  id: `n${i + 1}`,
}));
// n1 thấp điểm 00–06 (1–7) · n2 bình thường 06–17:30 (1–6) · n3 cao điểm 17:30–22:30 (1–6)
// n4 bình thường 22:30–24 (1–6) · n5 bình thường CN 06–24.

const at = (local: string) => new Date(`${local}+07:00`);
const ms = (local: string) => at(local).getTime();
const windows = (start: string, end: string) =>
  windowsFromBands(EVN, at(start), at(end)).map((w) => ({
    id: w.id,
    price: w.price,
    starts: w.starts.toISOString(),
    ends: w.ends.toISOString(),
  }));
const w = (id: string, price: number, starts: string, ends: string) => ({
  id,
  price: String(price),
  starts: at(starts).toISOString(),
  ends: at(ends).toISOString(),
});

describe('T253a tariff-bands', () => {
  it('evnBands: đúng 5 dòng, Chủ nhật không có cao điểm', () => {
    expect(evnBands({ off_peak: 1, normal: 2, peak: 3 })).toEqual([
      {
        band: 'off_peak',
        timeStart: '00:00',
        timeEnd: '06:00',
        days: [1, 2, 3, 4, 5, 6, 7],
        pricePerKwhVnd: 1,
      },
      {
        band: 'normal',
        timeStart: '06:00',
        timeEnd: '17:30',
        days: [1, 2, 3, 4, 5, 6],
        pricePerKwhVnd: 2,
      },
      {
        band: 'peak',
        timeStart: '17:30',
        timeEnd: '22:30',
        days: [1, 2, 3, 4, 5, 6],
        pricePerKwhVnd: 3,
      },
      {
        band: 'normal',
        timeStart: '22:30',
        timeEnd: '24:00',
        days: [1, 2, 3, 4, 5, 6],
        pricePerKwhVnd: 2,
      },
      { band: 'normal', timeStart: '06:00', timeEnd: '24:00', days: [7], pricePerKwhVnd: 2 },
    ]);
    expect(() => checkWeeklyBands(EVN)).not.toThrow();
  });

  it('thứ Bảy 17:00–18:00: bình thường 06:00–17:30 và cao điểm 17:30–22:30', () => {
    expect(windows('2026-12-26T17:00:00', '2026-12-26T18:00:00')).toEqual([
      w('n2', 5_500, '2026-12-26T06:00:00', '2026-12-26T17:30:00'),
      w('n3', 7_000, '2026-12-26T17:30:00', '2026-12-26T22:30:00'),
    ]);
  });

  it('Chủ nhật 18:00–19:00: chỉ bình thường 06:00–24:00', () => {
    expect(windows('2026-12-27T18:00:00', '2026-12-27T19:00:00')).toEqual([
      w('n5', 5_500, '2026-12-27T06:00:00', '2026-12-28T00:00:00'),
    ]);
  });

  it('thứ Bảy 22:00 → Chủ nhật 07:00: 4 cửa sổ', () => {
    expect(windows('2026-12-26T22:00:00', '2026-12-27T07:00:00')).toEqual([
      w('n3', 7_000, '2026-12-26T17:30:00', '2026-12-26T22:30:00'),
      w('n4', 5_500, '2026-12-26T22:30:00', '2026-12-27T00:00:00'),
      w('n1', 4_000, '2026-12-27T00:00:00', '2026-12-27T06:00:00'),
      w('n5', 5_500, '2026-12-27T06:00:00', '2026-12-28T00:00:00'),
    ]);
  });

  it('Chủ nhật 23:30 → thứ Hai 00:30: bình thường CN, thấp điểm thứ Hai', () => {
    expect(windows('2026-12-27T23:30:00', '2026-12-28T00:30:00')).toEqual([
      w('n5', 5_500, '2026-12-27T06:00:00', '2026-12-28T00:00:00'),
      w('n1', 4_000, '2026-12-28T00:00:00', '2026-12-28T06:00:00'),
    ]);
  });

  it('thứ Hai 17:00–17:30: 2 cửa sổ (biên cuối vẫn lấy, như tariffWindows)', () => {
    expect(windows('2026-12-28T17:00:00', '2026-12-28T17:30:00')).toEqual([
      w('n2', 5_500, '2026-12-28T06:00:00', '2026-12-28T17:30:00'),
      w('n3', 7_000, '2026-12-28T17:30:00', '2026-12-28T22:30:00'),
    ]);
  });

  it('start hoặc end không hợp lệ → ném lỗi', () => {
    const bad = new Date('không phải ngày');
    expect(() => windowsFromBands(EVN, bad, at('2026-12-26T18:00:00'))).toThrow(/không hợp lệ/);
    expect(() => windowsFromBands(EVN, at('2026-12-26T18:00:00'), bad)).toThrow(/không hợp lệ/);
  });

  const replace = (id: string, patch: Partial<WeeklyBand>) =>
    EVN.map((b) => (b.id === id ? { ...b, ...patch } : b));
  it.each([
    [
      'thiếu khung ở thứ Ba',
      replace('n2', { days: [1, 3, 4, 5, 6] }),
      /thứ Ba: hở từ 06:00 đến 17:30/,
    ],
    [
      'chồng khung ở thứ Hai',
      replace('n2', { timeEnd: '18:00' }),
      /thứ Hai: khung chồng nhau lúc 17:30/,
    ],
    ['khung vắt nửa đêm 22:00–06:00', replace('n1', { timeStart: '22:00' }), /vắt nửa đêm/],
    ['days rỗng', replace('n5', { days: [] }), /days rỗng/],
    ['thứ 0', replace('n5', { days: [0 as never] }), /thứ 0 không hợp lệ/],
    ['thứ 8', replace('n5', { days: [8 as never] }), /thứ 8 không hợp lệ/],
  ])('từ chối: %s', (_name, bands, message) => {
    expect(() => checkWeeklyBands(bands)).toThrow(message);
    expect(() =>
      windowsFromBands(bands, at('2026-12-26T17:00:00'), at('2026-12-26T18:00:00')),
    ).toThrow(message);
  });

  /** Nối với splitByWindows + grossOf như quyết toán; điện năng là chuỗi số đo tích luỹ (Wh). */
  function price(start: string, end: string, points: [string, number][]) {
    const meterPoints: MeterPoint[] = points.map(([t, wh]) => ({ at: ms(t), wh }));
    const stop = BigInt(points[points.length - 1]![1]);
    const priced = splitByWindows({
      start: at(start),
      end: at(end),
      meterStartWh: 0n,
      meterStopWh: stop,
      energyWh: stop,
      windows: windowsFromBands(EVN, at(start), at(end)),
      boundaryEvidence: new Map(),
      meterPoints,
    });
    if (!priced) throw new Error('splitByWindows trả undefined');
    return {
      parts: priced.segments.map((s) => [
        s.tariffId,
        Number(s.energy),
        Number(s.numerator / 1000n),
      ]),
      gross: Number(grossOf(priced.segments)),
    };
  }

  it('TC-F19-04 thứ Bảy 17:00–18:00 qua cao điểm: 33.000 + 28.000 = 61.000 đ', () => {
    expect(
      price('2026-12-26T17:00:00', '2026-12-26T18:00:00', [
        ['2026-12-26T17:00:00', 0],
        ['2026-12-26T17:30:00', 6_000],
        ['2026-12-26T18:00:00', 10_000],
      ]),
    ).toEqual({
      parts: [
        ['n2', 6_000, 33_000],
        ['n3', 4_000, 28_000],
      ],
      gross: 61_000,
    });
  });

  it('TC-F19-05 Chủ nhật 18:00–19:00 không có cao điểm: 55.000 đ', () => {
    expect(
      price('2026-12-27T18:00:00', '2026-12-27T19:00:00', [
        ['2026-12-27T18:00:00', 0],
        ['2026-12-27T19:00:00', 10_000],
      ]),
    ).toEqual({ parts: [['n5', 10_000, 55_000]], gross: 55_000 });
  });

  it('thứ Bảy 22:00 → Chủ nhật 07:00: 4 phần, 292.500 đ', () => {
    expect(
      price('2026-12-26T22:00:00', '2026-12-27T07:00:00', [
        ['2026-12-26T22:00:00', 0],
        ['2026-12-26T22:30:00', 5_000],
        ['2026-12-27T00:00:00', 20_000],
        ['2026-12-27T06:00:00', 50_000],
        ['2026-12-27T07:00:00', 60_000],
      ]),
    ).toEqual({
      parts: [
        ['n3', 5_000, 35_000],
        ['n4', 15_000, 82_500],
        ['n1', 30_000, 120_000],
        ['n5', 10_000, 55_000],
      ],
      gross: 292_500,
    });
  });
});
