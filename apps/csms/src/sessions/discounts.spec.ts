/** T259 (BR-P74, ADR-0038) — hàm thuần tính ưu đãi của phiên: bảng ví dụ đúng từng đồng và các bất biến. */
import { applyDiscounts, floorOf, type SessionPromotion } from './discounts.js';
import { allocateAmounts } from './pricing-core.js';
import type { TariffBand } from './tariff-preview.js';

const part = (band: TariffBand, price: number, energyWh = 10_000) => ({
  band,
  energyWh: BigInt(energyWh),
  numerator: BigInt(energyWh) * BigInt(price),
});
const pct = (id: number, value: number): SessionPromotion => ({
  id: BigInt(id),
  type: 'percent',
  value: BigInt(value),
});
const fixed = (id: number, value: number): SessionPromotion => ({
  id: BigInt(id),
  type: 'fixed_vnd',
  value: BigInt(value),
});
const all = (p: number) => ({ off_peak: p, normal: p, peak: p });
const run = (
  parts: ReturnType<typeof part>[],
  planPercent: Record<TariffBand, number> | null,
  promotions: SessionPromotion[],
) => applyDiscounts({ parts, planPercent, promotions, vatPercent: 10 });
const total = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);

describe('applyDiscounts — bảng ví dụ (10 kWh, VAT 10 %)', () => {
  it.each([
    // khung, giá, % gói, % mã, gross, giảm gói, giảm mã, due
    ['normal', 3800, 10, 0, 38_000, 3_800, 0, 34_200],
    ['normal', 3800, 0, 10, 38_000, 0, 3_800, 34_200],
    ['normal', 3800, 10, 10, 38_000, 3_800, 2_937, 31_263],
    ['peak', 5500, 0, 20, 55_000, 0, 6_229, 48_771],
    ['off_peak', 2400, 15, 10, 24_000, 3_600, 1_642, 18_758],
    ['normal', 3000, 10, 10, 30_000, 0, 0, 30_000],
  ] as const)('%s %i đ, gói %i %%, mã %i %%', (band, price, plan, promo, gross, a, b, due) => {
    const r = run([part(band, price)], plan ? all(plan) : null, promo ? [pct(1, promo)] : []);
    expect([r.gross, r.planDiscountVnd, r.promoDiscountVnd, r.due].map(Number)).toEqual([
      gross,
      a,
      b,
      due,
    ]);
    expect(r.promotionId).toBe(b > 0 ? 1n : null);
  });
});

describe('applyDiscounts — chọn mã và chia tiền', () => {
  const three = [part('off_peak', 2400), part('normal', 3800), part('peak', 5500)];

  it('ba khung, ba mức giảm của gói: mỗi khung dùng đúng % của nó', () => {
    const r = run(three, { off_peak: 15, normal: 10, peak: 5 }, []);
    expect(r.parts.map((p) => p.plan)).toEqual([3_600_000n, 3_800_000n, 2_750_000n]);
    expect(r.due).toBe(117_000n - 10_150n);
  });

  it('fixed_vnd chia qua ba khung theo phần giảm được, tổng đúng bằng giá trị mã', () => {
    const r = run(three, null, [fixed(1, 10_000)]);
    expect(total(r.parts.map((p) => p.promo))).toBe(10_000_000n);
    expect(r.parts.every((p) => p.promo > 0n)).toBe(true);
    expect(r.promoDiscountVnd).toBe(10_000n);
    // Tiền đã trừ phân bổ từ numerator SAU giảm: không khung nào gánh hết phần giảm.
    const parts = allocateAmounts(
      r.parts.map((p) => ({ numerator: p.net })),
      r.due,
    );
    expect(total(parts)).toBe(r.due);
    parts.forEach((x, i) => expect(x).toBeLessThan(three[i]!.numerator / 1000n));
  });

  it('fixed_vnd lớn hơn phần giảm được: dừng ở giá sàn từng khung', () => {
    const r = run(three, null, [fixed(1, 1_000_000)]);
    expect(r.parts.map((p) => p.net)).toEqual(three.map((p) => floorOf(p, 10)));
  });

  it('hai mã giảm bằng nhau → id nhỏ hơn, không phụ thuộc thứ tự', () => {
    const p = [part('normal', 3800)];
    expect(run(p, null, [pct(9, 10), pct(4, 10)]).promotionId).toBe(4n);
    expect(run(p, null, [pct(4, 10), fixed(9, 3_800)]).promotionId).toBe(4n);
  });

  it('chọn mã giảm nhiều tiền hơn: fixed_vnd thắng mã %, và ngược lại', () => {
    const p = [part('normal', 3800)];
    expect(run(p, null, [pct(1, 10), fixed(2, 5_000)]).promotionId).toBe(2n);
    expect(run(p, null, [pct(1, 10), fixed(2, 3_000)]).promotionId).toBe(1n);
  });

  it('mã giảm dưới mức làm tròn coi như không áp', () => {
    const r = run([part('normal', 3800, 1)], null, [pct(1, 1)]);
    expect(r).toMatchObject({ gross: 4n, due: 4n, promoDiscountVnd: 0n, promotionId: null });
    expect(r.parts[0]!.promo).toBe(0n);
  });

  it('0 Wh và phiên không có phần nào: mọi số bằng 0, không áp mã', () => {
    for (const parts of [[part('normal', 3800, 0)], []])
      expect(run(parts, all(10), [pct(1, 10), fixed(2, 5_000)])).toMatchObject({
        gross: 0n,
        due: 0n,
        planDiscountVnd: 0n,
        promoDiscountVnd: 0n,
        promotionId: null,
      });
  });
});

it('đầu vào ngẫu nhiên: không dưới sàn, không nâng giá, tổng khớp, không ưu đãi thì y nguyên', () => {
  // Bộ sinh cố định (mulberry32) để lần đỏ nào cũng chạy lại được.
  let seed = 259;
  const rnd = (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const bands: TariffBand[] = ['off_peak', 'normal', 'peak'];
  for (let i = 0; i < 2_000; i++) {
    const parts = Array.from({ length: 1 + rnd(5) }, () =>
      part(bands[rnd(3)]!, rnd(9_000), rnd(90_000)),
    );
    const promotions = Array.from({ length: rnd(4) }, (_, k) =>
      rnd(2) ? pct(k + 1, 1 + rnd(100)) : fixed(k + 1, 1 + rnd(200_000)),
    );
    const r = run(parts, { off_peak: rnd(51), normal: rnd(51), peak: rnd(51) }, promotions);
    expect(r.gross - r.planDiscountVnd - r.promoDiscountVnd).toBe(r.due);
    r.parts.forEach((p, k) => {
      const { numerator } = parts[k]!;
      const floor = floorOf(parts[k]!, 10);
      expect(p.plan >= 0n && p.promo >= 0n).toBe(true);
      expect(p.net).toBe(numerator - p.plan - p.promo);
      expect(p.net >= (numerator < floor ? numerator : floor)).toBe(true);
    });
    const plain = run(parts, null, []);
    expect(plain.parts.map((p) => p.net)).toEqual(parts.map((p) => p.numerator));
    expect(plain.due).toBe(plain.gross);
  }
});
