/**
 * T257 — Pricing Lab, hàm thuần (không DB): giá vốn điện EVN, doanh thu trước VAT, lãi gộp và gộp kết
 * quả chạy lại (`pricing-replay.ts`) theo tổng, theo loại khung giá nháp và theo trạm.
 *
 * BR-P77: lãi gộp/kWh = giá bán / (1 + VAT) − giá EVN của khung / hiệu suất trụ.
 *
 * Tiền tính bằng số nguyên tới bước cuối: mỗi khối giữ Wh, Σ(Wh × giá EVN) (milli-VND) và doanh thu
 * gồm VAT (VND, đã làm tròn theo phiên rồi phân bổ về khung bằng `allocateAmounts`); các số suy ra
 * (trước VAT, giá vốn, lãi gộp, trung bình/kWh) là phân số, làm tròn nửa lên MỘT lần khi trả ra. Vì vậy
 * `energy_wh` và `revenue_vnd` khớp tuyệt đối giữa tổng các nhóm và `totals`; các số suy ra có thể lệch
 * vài đồng. Số thực tế và số nháp dùng cùng VAT, cùng giá vốn: chênh lệch chỉ do giá bán.
 */
import type { EvnVoltage } from './evn-ev-charging-prices.js';
import type { TariffBand } from './tariff-preview.js';

export interface LabAssumptions {
  voltage: EvnVoltage;
  /** Hiệu suất trụ, số nguyên 50–100 (%). */
  efficiencyPercent: number;
  /** Thuế suất GTGT, một trong 0, 5, 8, 10 (%). */
  vatPercent: number;
}

/** Làm tròn nửa lên `num / den` (den > 0), đúng cả khi num âm. */
export function roundRatio(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new RangeError('roundRatio: mẫu số phải dương');
  const twice = 2n * num + den;
  const d = 2n * den;
  // Chia BigInt cắt về 0; cần chia lấy sàn.
  const q = twice / d;
  return twice % d !== 0n && twice < 0n ? q - 1n : q;
}

/** BR-P77 cho một mức giá (TC-F19-03): đ/kWh, làm tròn một lần. */
export function marginPerKwh(
  priceInclVat: number,
  vatPercent: number,
  evnPrice: number,
  efficiencyPercent: number,
): number {
  const vat = BigInt(100 + vatPercent);
  const eff = BigInt(efficiencyPercent);
  return Number(
    roundRatio(BigInt(priceInclVat) * 100n * eff - BigInt(evnPrice) * 100n * vat, vat * eff),
  );
}

/** Số cộng dồn của một khối (tổng, một loại khung, một trạm). */
export interface LabAccumulator {
  sessions: number;
  energyWh: bigint;
  /** Σ Wh × giá EVN chưa VAT (milli-VND), chưa chia hiệu suất. */
  evnMilli: bigint;
  actualVnd: bigint;
  draftVnd: bigint;
  creditCappedVnd: bigint;
  /** T259: ưu đãi gói + khuyến mãi; `actualVnd` và `draftVnd` đều CHƯA trừ. */
  discountsVnd: bigint;
}

export const emptyAccumulator = (): LabAccumulator => ({
  sessions: 0,
  energyWh: 0n,
  evnMilli: 0n,
  actualVnd: 0n,
  draftVnd: 0n,
  creditCappedVnd: 0n,
  discountsVnd: 0n,
});

export interface LabBranch {
  revenue_vnd: number;
  revenue_ex_vat_vnd: number;
  energy_cost_vnd: number;
  gross_margin_vnd: number;
  gross_margin_per_kwh_vnd: number | null;
  avg_price_per_kwh_vnd: number | null;
}

export interface LabBlock {
  energy_wh: number;
  actual: LabBranch;
  draft: LabBranch;
  diff_revenue_vnd: number;
  diff_margin_vnd: number;
}

function branch(revenue: bigint, energyWh: bigint, evnMilli: bigint, a: LabAssumptions): LabBranch {
  const vat = BigInt(100 + a.vatPercent);
  const eff = BigInt(a.efficiencyPercent);
  // Mẫu chung D = (100 + VAT) × hiệu suất × 1000: doanh thu trước VAT = revenue × 100 / (100 + VAT),
  // giá vốn = evnMilli × 100 / (hiệu suất × 1000).
  const d = vat * eff * 1000n;
  const marginNum = revenue * 100n * eff * 1000n - evnMilli * 100n * vat;
  return {
    revenue_vnd: Number(revenue),
    revenue_ex_vat_vnd: Number(roundRatio(revenue * 100n, vat)),
    energy_cost_vnd: Number(roundRatio(evnMilli * 100n, eff * 1000n)),
    gross_margin_vnd: Number(roundRatio(marginNum, d)),
    gross_margin_per_kwh_vnd:
      energyWh > 0n ? Number(roundRatio(marginNum * 1000n, d * energyWh)) : null,
    avg_price_per_kwh_vnd: energyWh > 0n ? Number(roundRatio(revenue * 1000n, energyWh)) : null,
  };
}

export function labBlock(acc: LabAccumulator, a: LabAssumptions): LabBlock {
  return {
    energy_wh: Number(acc.energyWh),
    actual: branch(acc.actualVnd, acc.energyWh, acc.evnMilli, a),
    draft: branch(acc.draftVnd, acc.energyWh, acc.evnMilli, a),
    diff_revenue_vnd: Number(acc.draftVnd - acc.actualVnd),
    // Cùng giá vốn hai bên: chênh lãi gộp = chênh doanh thu trước VAT, làm tròn một lần.
    diff_margin_vnd: Number(
      roundRatio((acc.draftVnd - acc.actualVnd) * 100n, BigInt(100 + a.vatPercent)),
    ),
  };
}

/** Một mảnh điện của một phiên, đã phân bổ tiền (đầu ra của `pricing-replay.ts`). */
export interface ReplayPiece {
  /** Mốc giờ tính giá (ms). */
  start: number;
  end: number;
  draftBand: TariffBand;
  energyWh: bigint;
  evnMilli: bigint;
  /** Milli-VND chưa làm tròn: theo giá nháp, và phần milli đã chốt chia về mảnh. */
  draftMilli: bigint;
  actualMilli: bigint;
  /** VND đã phân bổ từ tiền phiên (làm tròn một lần theo phiên). */
  actualVnd: bigint;
  draftVnd: bigint;
}

export interface ReplaySessionResult {
  sessionId: string;
  siteId: string;
  energyWh: bigint;
  actualGrossVnd: bigint;
  draftGrossVnd: bigint;
  chargedVnd: bigint;
  discountsVnd: bigint;
  pieces: ReplayPiece[];
}

const BAND_ORDER: readonly TariffBand[] = ['off_peak', 'normal', 'peak'];

/** Gộp kết quả từng phiên thành ba nhóm số liệu (cộng số nguyên, chưa làm tròn gì). */
export function aggregateReplay(
  sessions: readonly ReplaySessionResult[],
  draftBands: readonly TariffBand[],
) {
  const totals = emptyAccumulator();
  const byBand = new Map<TariffBand, LabAccumulator>(
    BAND_ORDER.filter((b) => draftBands.includes(b)).map((b) => [b, emptyAccumulator()]),
  );
  const bySite = new Map<string, LabAccumulator>();
  for (const s of sessions) {
    const capped = s.actualGrossVnd - s.discountsVnd - s.chargedVnd;
    let site = bySite.get(s.siteId);
    if (!site) bySite.set(s.siteId, (site = emptyAccumulator()));
    for (const acc of [totals, site]) {
      acc.sessions += 1;
      acc.creditCappedVnd += capped;
      acc.discountsVnd += s.discountsVnd;
    }
    for (const p of s.pieces) {
      for (const acc of [totals, site, byBand.get(p.draftBand)!]) {
        acc.energyWh += p.energyWh;
        acc.evnMilli += p.evnMilli;
        acc.actualVnd += p.actualVnd;
        acc.draftVnd += p.draftVnd;
      }
    }
  }
  return { totals, byBand, bySite };
}
