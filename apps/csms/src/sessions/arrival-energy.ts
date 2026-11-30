import type { SmartSearchConfig } from './smart-search.js';
export type Reach = 'ok' | 'tight' | 'risky' | 'unreachable' | 'unknown';
export interface ArrivalForecast {
  reach: Reach;
  arrival_soc_percent: number | null;
  route_energy_kwh: number | null;
  capacity_source: 'catalog_nominal_proxy' | 'unknown';
  consumption_source: 'catalog_capacity_range_conservative' | 'unknown';
  quality: 'uncalibrated';
  voltage_compatibility: 'unknown';
}
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
export function arrivalForecast(
  soc: number,
  roadM: number | null,
  capacity: number | null,
  range: number | null,
  cfg: SmartSearchConfig,
): ArrivalForecast {
  const known =
    positive(capacity) &&
    positive(range) &&
    roadM !== null &&
    Number.isFinite(roadM) &&
    roadM >= 0 &&
    Number.isFinite(soc) &&
    soc >= 0 &&
    soc <= 100;
  const energy = known ? ((roadM / 1000) * capacity) / (range * cfg.range_factor) : null;
  const arrival = energy === null ? null : soc - (energy / capacity!) * 100;
  return {
    reach:
      arrival === null
        ? 'unknown'
        : arrival <= 0
          ? 'unreachable'
          : arrival >= cfg.arrival_ok_soc
            ? 'ok'
            : arrival >= cfg.arrival_tight_soc
              ? 'tight'
              : 'risky',
    arrival_soc_percent: arrival,
    route_energy_kwh: energy,
    capacity_source: positive(capacity) ? 'catalog_nominal_proxy' : 'unknown',
    consumption_source:
      positive(capacity) && positive(range) ? 'catalog_capacity_range_conservative' : 'unknown',
    quality: 'uncalibrated',
    voltage_compatibility: 'unknown',
  };
}
export function chargeForecast(
  target: number | undefined,
  arrival: number | null,
  capacity: number | null,
  charger: number | null,
  vehicle: number | null,
  cfg: SmartSearchConfig,
) {
  const gain =
    target !== undefined && arrival !== null && arrival > 0 && positive(capacity)
      ? (capacity * (target - arrival)) / 100
      : null;
  const metered = gain === null ? null : gain / cfg.charge_efficiency;
  const end = target ?? null;
  const reason =
    target === undefined
      ? 'not_requested'
      : gain === null
        ? 'arrival_unknown'
        : end! > 80
          ? 'taper_model_unavailable'
          : !positive(charger) || !positive(vehicle)
            ? 'power_unknown'
            : null;
  return {
    minutes: reason === null ? (metered! / Math.min(charger!, vehicle!)) * 60 : null,
    battery_gain_kwh: gain,
    metered_need_kwh: metered,
    end_soc_percent: end,
    reason,
  };
}
