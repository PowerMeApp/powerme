import type { TariffWindow } from './charge-mode-policy.js';
import { grossOf, splitByWindows, type PricedSession } from './pricing-core.js';

/** Uniform hypothetical delivery uses the same boundary interpolation as settlement. */
export function priceUniformProfile(
  start: Date,
  end: Date,
  energyWh: bigint,
  windows: TariffWindow[],
) {
  return splitByWindows({
    start,
    end,
    meterStartWh: 0n,
    meterStopWh: energyWh,
    energyWh,
    windows,
    boundaryEvidence: new Map(),
    meterPoints: [
      { at: start.getTime(), wh: 0 },
      { at: end.getTime(), wh: Number(energyWh) },
    ],
  });
}

/** Public and Admin simulators share rounding, energy totals and optional time fees. */
export function pricingSimulationResult(
  tariff: { kind: 'template' | 'site'; id: string; name: string },
  priced: PricedSession,
  start: Date,
  end: Date,
  info: Map<string, { label: string; price: number }>,
  perMinute = 0n,
) {
  const segments = priced.segments.map((s) => ({
    label: info.get(s.tariffId)?.label ?? s.tariffId,
    from: s.start.toISOString(),
    to: s.end.toISOString(),
    energy_wh: Number(s.energy),
    price_per_kwh_vnd: info.get(s.tariffId)?.price ?? 0,
    amount_vnd: Number((s.numerator + 500n) / 1000n),
  }));
  const energyTotal = grossOf(priced.segments);
  const lines = segments.reduce((sum, s) => sum + BigInt(s.amount_vnd), 0n);
  const timeFee = (BigInt(end.getTime() - start.getTime()) * perMinute + 30_000n) / 60_000n;
  return {
    tariff,
    segments,
    energy_total_vnd: Number(energyTotal),
    rounding_vnd: Number(energyTotal - lines),
    time_fee_vnd: Number(timeFee),
    total_vnd: Number(energyTotal + timeFee),
  };
}
