import { scaledInteger } from './charge-mode-policy.js';
import type { StationSearchResult } from './station-search.js';

// Use the decimal spelling of each input, including scientific notation for very small values.
function decimal(value: number): [bigint, bigint] {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const places = mantissa!.split('.')[1]?.length ?? 0;
  const digits = scaledInteger(mantissa!, places)!;
  const scale = places - Number(exponent);
  return scale < 0 ? [digits * 10n ** BigInt(-scale), 1n] : [digits, 10n ** BigInt(scale)];
}

export function stationCostVnd(
  estimate: StationSearchResult['estimate'],
  distanceM: number,
  price: number | undefined,
): number | null {
  if (!estimate || price === undefined || !Number.isSafeInteger(price) || price < 0) return null;
  const {
    soc_percent: soc,
    target_soc_percent: target,
    capacity_kwh: capacity,
    rated_range_km: range,
  } = estimate;
  const { range_factor: factor, charge_efficiency: efficiency } = estimate.assumptions;
  if (
    target === undefined ||
    !Number.isFinite(target) ||
    !Number.isFinite(soc) ||
    soc < 0 ||
    target <= soc ||
    !Number.isFinite(distanceM) ||
    distanceM < 0 ||
    capacity == null ||
    range == null ||
    ![capacity, range, factor, efficiency].every((n) => Number.isFinite(n) && n > 0)
  )
    return null;

  const [start, startUnit] = decimal(soc);
  const [end, endUnit] = decimal(target);
  const [metres, metreUnit] = decimal(distanceM);
  const [km, kmUnit] = decimal(range);
  const [rangeFactor, factorUnit] = decimal(factor);
  const [kwh, kwhUnit] = decimal(capacity);
  const [eff, effUnit] = decimal(efficiency);

  // Battery fraction needed = (target - SoC) / 100 + metres / (1000 × rated km × range factor).
  const gain = end * startUnit - start * endUnit;
  const gainUnit = 100n * startUnit * endUnit;
  const travel = metres * kmUnit * factorUnit;
  const travelUnit = 1000n * metreUnit * km * rangeFactor;
  const numerator = (gain * travelUnit + travel * gainUnit) * kwh * effUnit * BigInt(price);
  const denominator = gainUnit * travelUnit * kwhUnit * eff;
  const cost = (numerator + denominator - 1n) / denominator;
  return cost <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cost) : null;
}
