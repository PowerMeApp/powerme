/**
 * T257 — Pricing Lab, hàm thuần: lãi gộp (BR-P77), làm tròn một lần, gộp nhóm.
 * Mã ca theo Report 5: TC-F19-03.
 */
import { EVN_EV_CHARGING_PRICES } from './evn-ev-charging-prices.js';
import {
  aggregateReplay,
  emptyAccumulator,
  labBlock,
  marginPerKwh,
  roundRatio,
  type ReplaySessionResult,
} from './pricing-lab.js';

describe('T257 pricing-lab', () => {
  it('TC-F19-03 giá 6.500 gồm VAT 8 %, giá vốn 1.620, hiệu suất 1,0 → 4.399 đ/kWh', () => {
    expect(marginPerKwh(6500, 8, 1620, 100)).toBe(4399);
    // Hiệu suất 95 %: 6500/1,08 − 1620/0,95 = 6018,52 − 1705,26 = 4313,25.
    expect(marginPerKwh(6500, 8, 1620, 95)).toBe(4313);
    // VAT 10 %, cao điểm trung áp: 6500/1,1 − 3758 = 2151,09.
    expect(marginPerKwh(6500, 10, EVN_EV_CHARGING_PRICES.prices.medium.peak, 100)).toBe(2151);
  });

  it('roundRatio làm tròn nửa lên, kể cả số âm', () => {
    expect(roundRatio(5n, 2n)).toBe(3n);
    expect(roundRatio(-5n, 2n)).toBe(-2n);
    expect(roundRatio(-7n, 2n)).toBe(-3n);
    expect(roundRatio(-1n, 3n)).toBe(0n);
    expect(roundRatio(-2n, 3n)).toBe(-1n);
    expect(roundRatio(10n, 5n)).toBe(2n);
    expect(() => roundRatio(1n, 0n)).toThrow(RangeError);
  });

  it('labBlock: số suy ra tính từ phân số, làm tròn một lần; không có điện → trung bình null', () => {
    const acc = {
      ...emptyAccumulator(),
      energyWh: 10_000n,
      evnMilli: 10_000n * 2700n,
      actualVnd: 50_000n,
      draftVnd: 60_000n,
    };
    const block = labBlock(acc, { voltage: 'low', efficiencyPercent: 95, vatPercent: 8 });
    // 50000/1,08 = 46296,30; 27000/0,95 = 28421,05; lãi = 17875,24; /10 kWh = 1787,52.
    expect(block.actual).toEqual({
      revenue_vnd: 50_000,
      revenue_ex_vat_vnd: 46_296,
      energy_cost_vnd: 28_421,
      gross_margin_vnd: 17_875,
      gross_margin_per_kwh_vnd: 1_788,
      avg_price_per_kwh_vnd: 5_000,
    });
    expect(block.draft.energy_cost_vnd).toBe(28_421);
    expect(block.diff_revenue_vnd).toBe(10_000);
    // 10000/1,08 = 9259,26 (một lần, không lấy hiệu hai số đã làm tròn 55556 − 46296 = 9260).
    expect(block.diff_margin_vnd).toBe(9_259);
    const empty = labBlock(emptyAccumulator(), {
      voltage: 'low',
      efficiencyPercent: 95,
      vatPercent: 10,
    });
    expect(empty.actual.gross_margin_per_kwh_vnd).toBeNull();
    expect(empty.actual.avg_price_per_kwh_vnd).toBeNull();
    expect(empty.actual.revenue_vnd).toBe(0);
  });

  it('aggregateReplay: điện và doanh thu cộng đúng giữa tổng, khung, trạm; kẹp số dư theo phiên', () => {
    const piece = (band: 'normal' | 'peak', wh: bigint, actual: bigint, draft: bigint) => ({
      start: 0,
      end: 0,
      draftBand: band,
      energyWh: wh,
      evnMilli: wh * 2700n,
      draftMilli: draft * 1000n,
      actualMilli: actual * 1000n,
      actualVnd: actual,
      draftVnd: draft,
    });
    const sessions: ReplaySessionResult[] = [
      {
        sessionId: '1',
        siteId: '2',
        energyWh: 3000n,
        actualGrossVnd: 9000n,
        draftGrossVnd: 12_000n,
        chargedVnd: 8000n,
        discountsVnd: 0n,
        pieces: [piece('normal', 1000n, 3000n, 3000n), piece('peak', 2000n, 6000n, 9000n)],
      },
      {
        sessionId: '2',
        siteId: '1',
        energyWh: 500n,
        actualGrossVnd: 1500n,
        draftGrossVnd: 1500n,
        chargedVnd: 1500n,
        discountsVnd: 0n,
        pieces: [piece('normal', 500n, 1500n, 1500n)],
      },
    ];
    const { totals, byBand, bySite } = aggregateReplay(sessions, ['off_peak', 'normal', 'peak']);
    expect([...byBand.keys()]).toEqual(['off_peak', 'normal', 'peak']);
    expect(byBand.get('off_peak')!.energyWh).toBe(0n);
    expect(totals.energyWh).toBe(3500n);
    expect(totals.actualVnd).toBe(10_500n);
    expect(totals.draftVnd).toBe(13_500n);
    expect(totals.creditCappedVnd).toBe(1000n);
    expect(totals.sessions).toBe(2);
    const sum = (m: Map<unknown, { energyWh: bigint; actualVnd: bigint; draftVnd: bigint }>) =>
      [...m.values()].reduce(
        (s, a) => [s[0]! + a.energyWh, s[1]! + a.actualVnd, s[2]! + a.draftVnd],
        [0n, 0n, 0n],
      );
    expect(sum(byBand)).toEqual([3500n, 10_500n, 13_500n]);
    expect(sum(bySite)).toEqual([3500n, 10_500n, 13_500n]);
    expect(bySite.get('2')!.creditCappedVnd).toBe(1000n);
  });
});
