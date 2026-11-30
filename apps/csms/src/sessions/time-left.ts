export interface EstimateInput {
  now: Date;
  online: boolean;
  fresh: boolean;
  connectorStatus: string;
  status: string;
  startedAt: Date;
  stopped: boolean;
  mode: string;
  limit: number | null;
  consumedWh: number | null;
  powerW: number | null;
  historyMinutes: number[];
  costMinutes?: number | null;
  soc?: number | null;
  capacityWh?: number | null;
  socFresh?: boolean;
  capabilityW?: number | null;
  capacitySource?: string;
}
export interface TimeLeftEstimate {
  kind: 'limit' | 'soc_curve' | 'history' | 'unknown';
  min_minutes: number | null;
  max_minutes: number | null;
  estimate_minutes: number | null;
  computed_at: string;
  reason: string | null;
  basis: string | null;
  quality: 'uncalibrated' | 'unknown';
  sample_count: number;
  fallback_reasons: string[];
  target: 'charging_end' | 'bulk_soc';
  target_soc?: number;
  capacity_source?: string;
  connector_available: false;
}
const down = (n: number) => Math.floor(Math.max(0, n) / 5) * 5;
const up = (n: number) => Math.ceil(Math.max(0, n) / 5) * 5;

export function estimateTimeLeft(i: EstimateInput): TimeLeftEstimate {
  const out: TimeLeftEstimate = {
    kind: 'unknown',
    min_minutes: null,
    max_minutes: null,
    estimate_minutes: null,
    computed_at: i.now.toISOString(),
    reason: null,
    basis: null,
    quality: 'unknown',
    sample_count: 0,
    fallback_reasons: [],
    target: 'charging_end',
    connector_available: false,
  };
  const unknown = (reason: string) => ({ ...out, reason });
  if (!i.online) return unknown('charge_point_offline');
  if (!i.fresh) return unknown('stale_status');
  if (i.stopped) return unknown('session_ended');
  if (i.connectorStatus === 'Finishing') return unknown('finishing');
  if (i.status === 'paused' || ['SuspendedEV', 'SuspendedEVSE'].includes(i.connectorStatus))
    return unknown('paused');
  if (i.status !== 'active' || i.connectorStatus !== 'Charging') return unknown('not_in_use');
  const elapsed = (i.now.getTime() - i.startedAt.getTime()) / 60000;
  if (!Number.isFinite(elapsed) || elapsed < 0) return unknown('invalid_session_clock');
  const range = (
    kind: TimeLeftEstimate['kind'],
    value: number,
    low: number,
    high: number,
    basis: string,
  ) => ({
    ...out,
    kind,
    estimate_minutes: value,
    min_minutes: down(low),
    max_minutes: up(high),
    basis,
    quality: 'uncalibrated' as const,
  });
  if (i.mode === 'timed' && i.limit !== null && Number.isSafeInteger(i.limit) && i.limit > 0) {
    const minutes = Math.max(0, i.limit - elapsed);
    return range('limit', minutes, minutes, minutes, 'received_clock_duration_limit');
  }
  if (i.powerW === 0) return unknown('zero_power');
  if (
    i.mode === 'energy_kwh' &&
    i.limit !== null &&
    i.consumedWh !== null &&
    i.powerW !== null &&
    i.powerW > 0 &&
    Number.isSafeInteger(i.limit) &&
    i.limit > 0 &&
    Number.isFinite(i.consumedWh) &&
    i.consumedWh >= 0
  ) {
    const minutes = (Math.max(0, i.limit - i.consumedWh) / i.powerW) * 60;
    return range('limit', minutes, minutes, minutes, 'remaining_wh_over_observed_5min_power');
  }
  if (
    i.mode === 'amount_vnd' &&
    i.costMinutes != null &&
    Number.isFinite(i.costMinutes) &&
    i.costMinutes >= 0
  ) {
    return range(
      'limit',
      i.costMinutes,
      i.costMinutes,
      i.costMinutes,
      'canonical_tariff_remaining_budget',
    );
  }
  if (i.mode !== 'full')
    out.fallback_reasons.push(
      i.mode === 'amount_vnd' ? 'cost_projection_unavailable' : 'limit_evidence_unavailable',
    );
  if (
    i.mode === 'full' &&
    i.socFresh &&
    i.soc != null &&
    Number.isFinite(i.soc) &&
    i.soc >= 0 &&
    i.soc < 80 &&
    i.capacityWh != null &&
    Number.isFinite(i.capacityWh) &&
    i.capacityWh > 0 &&
    i.capacityWh <= 500000 &&
    i.capabilityW != null &&
    Number.isFinite(i.capabilityW) &&
    i.capabilityW > 0 &&
    i.powerW != null &&
    i.powerW > 0
  ) {
    const minutes =
      ((((80 - i.soc) / 100) * i.capacityWh) / Math.min(i.powerW, i.capabilityW)) * 60;
    return {
      ...range(
        'soc_curve',
        minutes,
        minutes,
        minutes,
        'generic_dc_constant_power_to_80_uncalibrated',
      ),
      target: 'bulk_soc',
      target_soc: 80,
      capacity_source: i.capacitySource ?? 'unspecified',
    };
  }
  out.fallback_reasons.push(
    i.mode === 'full' ? 'soc_evidence_unavailable' : 'soc_limit_target_unavailable',
  );
  const residuals = i.historyMinutes
    .filter((n) => Number.isFinite(n) && n >= elapsed)
    .map((n) => n - elapsed)
    .sort((a, b) => a - b);
  out.sample_count = residuals.length;
  if (residuals.length < 3) return unknown('insufficient_history');
  const middle = Math.floor(residuals.length / 2);
  const median =
    residuals.length % 2 ? residuals[middle]! : (residuals[middle - 1]! + residuals[middle]!) / 2;
  return range(
    'history',
    median,
    residuals[0]!,
    residuals.at(-1)!,
    'same_charge_point_survivor_residual_median',
  );
}
export interface PowerSample {
  receivedAt: Date;
  cpAt: Date;
  value: number;
  unit: string | null;
  measurand: string;
}
// Anchor CP spans to the latest live receipt; supports multiple samples in one frame.
export function recentPower(samples: PowerSample[], now: Date): number | null {
  if (samples.length < 2) return null;
  const first = samples[0]!;
  const last = samples.at(-1)!;
  const end = last.receivedAt.getTime();
  if (!Number.isFinite(end) || end > now.getTime() || now.getTime() - end > 60000) return null;
  const offset = end - last.cpAt.getTime();
  if (!Number.isFinite(offset) || Math.abs(offset) > 60000) return null;
  const start = end - 300000;
  if (first.cpAt.getTime() + offset > start || first.cpAt.getTime() + offset < start - 120000)
    return null;
  let total = 0;
  let priorValue = 0;
  const energy = first.measurand === 'Energy.Active.Import.Register';
  for (let j = 0; j < samples.length; j++) {
    const sample = samples[j]!;
    if (
      sample.measurand !== first.measurand ||
      !Number.isFinite(sample.value) ||
      sample.value < 0 ||
      !(energy ? ['Wh', 'kWh'] : ['W', 'kW']).includes(sample.unit ?? '')
    )
      return null;
    const value = sample.value * (sample.unit === 'kW' || sample.unit === 'kWh' ? 1000 : 1);
    const before = samples[j - 1];
    if (before) {
      const dt = sample.cpAt.getTime() - before.cpAt.getTime();
      const receiptDelta = sample.receivedAt.getTime() - before.receivedAt.getTime();
      if (
        !Number.isFinite(dt) ||
        dt <= 0 ||
        dt > 120000 ||
        receiptDelta < 0 ||
        (receiptDelta > 0 && Math.abs(dt - receiptDelta) > 60000)
      )
        return null;
      const overlap = Math.max(
        0,
        Math.min(sample.cpAt.getTime() + offset, end) -
          Math.max(before.cpAt.getTime() + offset, start),
      );
      if (energy) {
        if (value < priorValue) return null;
        total += (((value - priorValue) * overlap) / dt) * 3600000;
      } else total += priorValue * overlap;
    }
    priorValue = value;
  }
  if (!energy && last.value === 0) return 0;
  const watts = total / 300000;
  return Number.isFinite(watts) && watts >= 0 && watts <= 1000000 ? watts : null;
}

export function budgetMinutes(
  budget: number,
  power: number,
  now: Date,
  windows: import('./charge-mode-policy.js').TariffWindow[],
): number | null {
  if (!Number.isFinite(budget) || budget < 0 || !Number.isFinite(power) || power <= 0) return null;
  if (budget === 0) return 0;
  const relevant = windows.filter((w) => w.ends.getTime() > now.getTime());
  for (let n = 0; n < relevant.length; n++) {
    const w = relevant[n]!;
    if (
      !Number.isFinite(w.starts.getTime()) ||
      !Number.isFinite(w.ends.getTime()) ||
      w.ends <= w.starts ||
      !/^\d+$/.test(w.price) ||
      !Number.isSafeInteger(Number(w.price)) ||
      (n > 0 && w.starts.getTime() !== relevant[n - 1]!.ends.getTime())
    )
      return null;
  }
  let cursor = now.getTime();
  let remaining = budget;
  for (const w of windows) {
    const left = Math.max(now.getTime(), w.starts.getTime());
    const right = w.ends.getTime();
    const price = Number(w.price);
    if (right <= now.getTime()) continue;
    if (
      left !== cursor ||
      !Number.isSafeInteger(price) ||
      price < 0 ||
      !Number.isFinite(right) ||
      right <= left
    )
      return null;
    const perMs = (power * price) / 3600000000;
    const cost = (right - left) * perMs;
    if (perMs > 0 && cost >= remaining) return (left - now.getTime() + remaining / perMs) / 60000;
    remaining -= cost;
    cursor = right;
  }
  return null;
}
