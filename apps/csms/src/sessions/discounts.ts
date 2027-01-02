/**
 * T259 (BR-P74, ADR-0038) — ưu đãi của một phiên sạc, hàm thuần (không đọc DB, không đọc giờ hệ thống).
 * Chỗ DUY NHẤT tính tiền giảm: gói thành viên trước, rồi một khuyến mãi trên phần còn lại.
 *
 * Tính theo từng phần (khung giá đã áp), milli-VND (`bigint`) như `pricing-core.ts`. Tổng giảm không đưa
 * một phần xuống dưới giá sàn (giá vốn điện); giá đã dưới sàn thì giữ nguyên, không giảm và không nâng.
 * Tiền phiên làm tròn một lần (BR-P45), nên `gross − planDiscountVnd − promoDiscountVnd = due`.
 */
import { EVN_EV_CHARGING_PRICES, type EvnVoltage } from './evn-ev-charging-prices.js';
import { grossOf } from './pricing-core.js';
import type { TariffBand } from './tariff-preview.js';

/** Hai giả định của giá sàn: điện mua ở cấp hạ áp (giá EVN cao nhất) và hiệu suất trụ 95 %. */
export const FLOOR_VOLTAGE: EvnVoltage = 'low';
export const FLOOR_EFFICIENCY_PERCENT = 95n;

export interface DiscountPart {
  /** Tiền trước giảm (milli-VND) = Wh × giá bán. */
  numerator: bigint;
  energyWh: bigint;
  band: TariffBand;
}

export interface SessionPromotion {
  id: bigint;
  type: 'percent' | 'fixed_vnd';
  /** percent: %, fixed_vnd: VND mỗi phiên. */
  value: bigint;
}

export interface DiscountInput {
  parts: readonly DiscountPart[];
  /** % giảm của gói theo khung; null = phiên không có gói. */
  planPercent: Record<TariffBand, number> | null;
  /** Các mã còn hạn lúc bắt đầu sạc; hàm tự chọn một. */
  promotions: readonly SessionPromotion[];
  vatPercent: number;
}

export interface DiscountResult {
  /** Cùng thứ tự với `parts` (milli-VND); `net` = numerator − plan − promo. */
  parts: { plan: bigint; promo: bigint; net: bigint }[];
  /** VND, làm tròn một lần cho cả phiên. */
  gross: bigint;
  due: bigint;
  planDiscountVnd: bigint;
  promoDiscountVnd: bigint;
  /** null = không mã nào giảm được đồng nào. */
  promotionId: bigint | null;
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const sum = (xs: readonly bigint[]) => xs.reduce((s, x) => s + x, 0n);

/** Giá vốn điện gồm VAT của một phần (milli-VND), làm tròn lên. */
export function floorOf(part: Pick<DiscountPart, 'energyWh' | 'band'>, vatPercent: number): bigint {
  const evn = BigInt(EVN_EV_CHARGING_PRICES.prices[FLOOR_VOLTAGE][part.band]);
  const cost = part.energyWh * evn * BigInt(100 + vatPercent);
  return (cost + FLOOR_EFFICIENCY_PERCENT - 1n) / FLOOR_EFFICIENCY_PERCENT;
}

/** Tiền giảm từng phần của một mã, trên phần còn lại sau gói. */
function promoParts(
  promo: SessionPromotion,
  rest: readonly { net: bigint; room: bigint }[],
): bigint[] {
  if (promo.type === 'percent') return rest.map((r) => min((r.net * promo.value) / 100n, r.room));
  // Số tiền cố định chia theo phần còn giảm được, cộng dồn để tổng đúng bằng `total`.
  const room = sum(rest.map((r) => r.room));
  const total = min(promo.value * 1000n, room);
  let cumulative = 0n;
  let given = 0n;
  return rest.map((r) => {
    cumulative += r.room;
    const upTo = room === 0n ? 0n : (total * cumulative) / room;
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

export function applyDiscounts(input: DiscountInput): DiscountResult {
  const afterPlan = input.parts.map((p) => {
    const spare = p.numerator - floorOf(p, input.vatPercent);
    const room = spare > 0n ? spare : 0n;
    const percent = BigInt(input.planPercent?.[p.band] ?? 0);
    const plan = min((p.numerator * percent) / 100n, room);
    return { plan, net: p.numerator - plan, room: room - plan };
  });
  let best: { id: bigint; parts: bigint[]; total: bigint } | null = null;
  for (const promo of input.promotions) {
    const parts = promoParts(promo, afterPlan);
    const total = sum(parts);
    if (!best || total > best.total || (total === best.total && promo.id < best.id))
      best = { id: promo.id, parts, total };
  }
  const gross = grossOf(input.parts);
  const beforePromo = grossOf(afterPlan.map((p) => ({ numerator: p.net })));
  const due = grossOf(afterPlan.map((p, i) => ({ numerator: p.net - (best?.parts[i] ?? 0n) })));
  // Mã không đổi được đồng nào sau khi làm tròn thì coi như không áp.
  const applied = due < beforePromo ? best : null;
  return {
    parts: afterPlan.map((p, i) => {
      const promo = applied?.parts[i] ?? 0n;
      return { plan: p.plan, promo, net: p.net - promo };
    }),
    gross,
    due,
    planDiscountVnd: gross - beforePromo,
    promoDiscountVnd: beforePromo - due,
    promotionId: applied?.id ?? null,
  };
}
