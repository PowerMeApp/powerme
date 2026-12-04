/**
 * T221 — lõi tính giá thuần (pricing-core.ts), không DB. Các ca: hai khung, biên [start, end), qua
 * nửa đêm cùng một khung 00–24h, cửa sổ hở, bằng chứng operator, nội suy, làm tròn một lần (BR-P45),
 * kẹp biên khi chuỗi đo không đơn điệu, tổng Wh lệch, phân bổ số tiền đã trừ.
 */
import type { TariffWindow } from './charge-mode-policy.js';
import { allocateAmounts, grossOf, splitByWindows, type SplitInput } from './pricing-core.js';

const at = (iso: string) => new Date(iso);
const ms = (iso: string) => at(iso).getTime();
const win = (id: string, price: number, starts: string, ends: string): TariffWindow => ({
  id,
  price: String(price),
  starts: at(starts),
  ends: at(ends),
});

/** Phiên 11:30–12:30 (+07) qua biên 12:00 giữa khung `a` (3 000) và `b` (5 000). */
function base(overrides: Partial<SplitInput> = {}): SplitInput {
  return {
    start: at('2026-07-10T11:30:00+07:00'),
    end: at('2026-07-10T12:30:00+07:00'),
    meterStartWh: 1000n,
    meterStopWh: 3000n,
    energyWh: 2000n,
    windows: [
      win('a', 3000, '2026-07-10T00:00:00+07:00', '2026-07-10T12:00:00+07:00'),
      win('b', 5000, '2026-07-10T12:00:00+07:00', '2026-07-11T00:00:00+07:00'),
    ],
    boundaryEvidence: new Map(),
    meterPoints: [
      { at: ms('2026-07-10T11:30:00+07:00'), wh: 1000 },
      { at: ms('2026-07-10T12:00:00+07:00'), wh: 1800 },
      { at: ms('2026-07-10T12:30:00+07:00'), wh: 3000 },
    ],
    ...overrides,
  };
}

describe('T221 pricing-core', () => {
  it('cắt phiên qua biên hai khung, mỗi phần = Wh × giá của chính khung', () => {
    const r = splitByWindows(base())!;
    expect(r.interpolated).toBe(0);
    expect(r.segments).toEqual([
      {
        tariffId: 'a',
        start: at('2026-07-10T11:30:00+07:00'),
        end: at('2026-07-10T12:00:00+07:00'),
        energy: 800n,
        numerator: 2_400_000n,
      },
      {
        tariffId: 'b',
        start: at('2026-07-10T12:00:00+07:00'),
        end: at('2026-07-10T12:30:00+07:00'),
        energy: 1200n,
        numerator: 6_000_000n,
      },
    ]);
    expect(grossOf(r.segments)).toBe(8400n);
  });

  it('phiên qua nửa đêm giờ VN: hai cửa sổ của hai ngày, cùng khung normal 00–24h → 2 phần', () => {
    const r = splitByWindows(
      base({
        start: at('2026-07-10T23:30:00+07:00'),
        end: at('2026-07-11T00:30:00+07:00'),
        windows: [
          win('n', 3500, '2026-07-10T00:00:00+07:00', '2026-07-11T00:00:00+07:00'),
          win('n', 3500, '2026-07-11T00:00:00+07:00', '2026-07-12T00:00:00+07:00'),
        ],
        meterPoints: [
          { at: ms('2026-07-10T23:30:00+07:00'), wh: 1000 },
          { at: ms('2026-07-11T00:00:00+07:00'), wh: 2100 },
          { at: ms('2026-07-11T00:30:00+07:00'), wh: 3000 },
        ],
      }),
    )!;
    expect(r.segments.map((s) => [s.tariffId, s.end.toISOString(), s.energy])).toEqual([
      ['n', '2026-07-10T17:00:00.000Z', 1100n],
      ['n', '2026-07-10T17:30:00.000Z', 900n],
    ]);
    expect(grossOf(r.segments)).toBe(7000n);
  });

  it('biên [start, end): phiên dừng đúng biên không sinh phần 0 Wh của khung sau', () => {
    const r = splitByWindows(
      base({
        end: at('2026-07-10T12:00:00+07:00'),
        meterPoints: [
          { at: ms('2026-07-10T11:30:00+07:00'), wh: 1000 },
          { at: ms('2026-07-10T12:00:00+07:00'), wh: 3000 },
        ],
      }),
    )!;
    expect(r.segments).toHaveLength(1);
    expect(r.segments[0]).toMatchObject({ tariffId: 'a', energy: 2000n });
  });

  it('cửa sổ hở giữa phiên → undefined', () => {
    expect(
      splitByWindows(
        base({
          windows: [
            win('a', 3000, '2026-07-10T00:00:00+07:00', '2026-07-10T11:50:00+07:00'),
            win('b', 5000, '2026-07-10T12:00:00+07:00', '2026-07-11T00:00:00+07:00'),
          ],
        }),
      ),
    ).toBeUndefined();
    // Không cửa sổ nào cũng là hở.
    expect(splitByWindows(base({ windows: [] }))).toBeUndefined();
  });

  it('bằng chứng operator tại biên thắng mẫu công tơ; thiếu mẫu thì nội suy và đếm', () => {
    const evidence = splitByWindows(
      base({ boundaryEvidence: new Map([[ms('2026-07-10T12:00:00+07:00'), 1500n]]) }),
    )!;
    expect(evidence.segments.map((s) => s.energy)).toEqual([500n, 1500n]);
    expect(evidence.interpolated).toBe(0);

    const sparse = splitByWindows(
      base({
        meterPoints: [
          { at: ms('2026-07-10T11:30:00+07:00'), wh: 1000 },
          { at: ms('2026-07-10T12:30:00+07:00'), wh: 3000 },
        ],
      }),
    )!;
    expect(sparse.segments.map((s) => s.energy)).toEqual([1000n, 1000n]);
    expect(sparse.interpolated).toBe(1);
    expect(sparse.maxGapMs).toBe(3_600_000);
  });

  it('kẹp biên khi chuỗi đo không đơn điệu: không phần nào âm hay vượt meterStop', () => {
    const below = splitByWindows(
      base({
        meterPoints: [
          { at: ms('2026-07-10T11:30:00+07:00'), wh: 1000 },
          { at: ms('2026-07-10T12:00:00+07:00'), wh: 900 },
          { at: ms('2026-07-10T12:30:00+07:00'), wh: 3000 },
        ],
      }),
    )!;
    expect(below.segments.map((s) => s.energy)).toEqual([0n, 2000n]);
    const above = splitByWindows(
      base({
        meterPoints: [
          { at: ms('2026-07-10T11:30:00+07:00'), wh: 1000 },
          { at: ms('2026-07-10T12:00:00+07:00'), wh: 3500 },
          { at: ms('2026-07-10T12:30:00+07:00'), wh: 3000 },
        ],
      }),
    )!;
    expect(above.segments.map((s) => s.energy)).toEqual([2000n, 0n]);
  });

  it('tổng Wh các phần khác energy_wh → undefined', () => {
    expect(splitByWindows(base({ energyWh: 1999n }))).toBeUndefined();
  });

  it('làm tròn một lần cho cả phiên: 3 phần mỗi phần lẻ 0,4 đồng → gross hơn tổng làm tròn riêng 1 đồng', () => {
    const segments = [{ numerator: 1400n }, { numerator: 1400n }, { numerator: 1400n }];
    const separately = segments.reduce((sum, s) => sum + (s.numerator + 500n) / 1000n, 0n);
    expect(separately).toBe(3n);
    expect(grossOf(segments)).toBe(4n);
  });

  it('allocateAmounts: tổng = amount, kể cả khi amount < gross hoặc = 0', () => {
    const segments = [{ numerator: 1400n }, { numerator: 1400n }, { numerator: 1400n }];
    expect(allocateAmounts(segments, 4n)).toEqual([1n, 2n, 1n]);
    expect(allocateAmounts(segments, 2n)).toEqual([1n, 1n, 0n]);
    expect(allocateAmounts(segments, 0n)).toEqual([0n, 0n, 0n]);
    const big = [{ numerator: 2_400_000n }, { numerator: 6_000_000n }];
    for (const amount of [8400n, 5000n, 1n]) {
      const parts = allocateAmounts(big, amount);
      expect(parts.reduce((a, b) => a + b, 0n)).toBe(amount);
      expect(parts.every((p) => p >= 0n)).toBe(true);
    }
  });
});
