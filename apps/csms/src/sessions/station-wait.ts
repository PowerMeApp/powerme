import type { SmartSearchConfig } from './smart-search.js';
import type { SearchConnector } from './station-search.js';
export interface WaitAtArrival {
  min_minutes: number | null;
  max_minutes: number | null;
  source:
    | 'time_left_limit'
    | 'time_left_history'
    | 'time_left_soc_curve'
    | 'brief_available'
    | 'brief_freeing_soon'
    | 'brief_in_use'
    | 'unknown';
  computed_at: string;
}
export function waitAtArrival(
  c: SearchConnector,
  eta: number,
  settings: SmartSearchConfig,
  at: string,
): WaitAtArrival {
  const unknown: WaitAtArrival = {
    min_minutes: null,
    max_minutes: null,
    source: 'unknown',
    computed_at: at,
  };
  if (!c.is_online || !Number.isFinite(eta) || eta < 0) return unknown;
  let brief: number;
  let source: WaitAtArrival['source'];
  if (c.available_now && c.driver_status === 'available') {
    brief = settings.available_wait_min;
    source = 'brief_available';
  } else if (c.driver_status === 'freeing_soon') {
    brief = settings.freeing_soon_wait_min;
    source = 'brief_freeing_soon';
  } else if (c.driver_status === 'in_use') {
    brief = settings.in_use_wait_min;
    source = 'brief_in_use';
  } else return unknown;
  const e = c.time_left;
  if (
    c.status === 'Charging' &&
    c.status_quality === 'fresh' &&
    e?.target === 'charging_end' &&
    e.kind !== 'unknown' &&
    e.min_minutes !== null &&
    e.max_minutes !== null &&
    e.min_minutes >= 0 &&
    e.max_minutes >= e.min_minutes &&
    Number.isFinite(e.max_minutes)
  )
    return {
      min_minutes: Math.max(0, e.min_minutes - eta),
      max_minutes: Math.max(0, e.max_minutes - eta),
      source: `time_left_${e.kind}`,
      computed_at: e.computed_at,
    };
  return { min_minutes: brief, max_minutes: brief, source, computed_at: at };
}
export function chooseArrivalConnector(
  connectors: SearchConnector[],
  eta: number,
  settings: SmartSearchConfig,
  at: string,
  includeCharge = true,
): SearchConnector | undefined {
  for (const c of connectors) c.wait_at_arrival = waitAtArrival(c, eta, settings, at);
  return connectors
    .filter(
      (c) => c.status_quality === 'fresh' && c.is_online && c.wait_at_arrival?.max_minutes != null,
    )
    .sort(
      (a, b) =>
        (includeCharge ? Number(a.est_charge_min == null) - Number(b.est_charge_min == null) : 0) ||
        a.wait_at_arrival!.max_minutes! +
          (includeCharge ? (a.est_charge_min ?? 0) : 0) -
          (b.wait_at_arrival!.max_minutes! + (includeCharge ? (b.est_charge_min ?? 0) : 0)) ||
        (BigInt(a.connector_id) < BigInt(b.connector_id)
          ? -1
          : BigInt(a.connector_id) > BigInt(b.connector_id)
            ? 1
            : 0),
    )[0];
}
