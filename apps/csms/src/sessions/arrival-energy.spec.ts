import { arrivalForecast, chargeForecast } from './arrival-energy.js';
import { DEFAULT_SMART_SEARCH as cfg } from './smart-search.js';
it.each([
  [10, 'ok'],
  [9.96, 'tight'],
  [5, 'tight'],
  [4.99, 'risky'],
  [0.01, 'risky'],
  [0, 'unreachable'],
])('classifies exact arrival %s without rounding', (soc, reach) => {
  expect(arrivalForecast(Number(soc), 0, 60, 300, cfg).reach).toBe(reach);
});
it('uses real road energy once and exposes nominal baseline provenance', () => {
  const f = arrivalForecast(30, 45000, 60, 300, cfg);
  expect(f.arrival_soc_percent).toBeCloseTo(10);
  expect(f.route_energy_kwh).toBeCloseTo(12);
  expect(f.capacity_source).toBe('catalog_nominal_proxy');
  expect(f.quality).toBe('uncalibrated');
});
it('missing capacity/range or route remains unknown, never zero', () => {
  expect(arrivalForecast(30, null, 60, 300, cfg).reach).toBe('unknown');
  expect(arrivalForecast(30, 1000, null, 300, cfg).arrival_soc_percent).toBeNull();
});
it('target derives battery and metered need with efficiency once', () => {
  expect(chargeForecast(70, 20, 60, 30, 50, cfg)).toMatchObject({
    minutes: (30 / cfg.charge_efficiency / 30) * 60,
    battery_gain_kwh: 30,
    metered_need_kwh: 30 / cfg.charge_efficiency,
    reason: null,
  });
});
it('missing vehicle power and near-full charge have honest unknown durations', () => {
  expect(chargeForecast(70, 20, 60, 30, null, cfg).minutes).toBeNull();
  expect(chargeForecast(95, 90, 60, 30, 50, cfg).reason).toBe('taper_model_unavailable');
  expect(chargeForecast(undefined, 90, 60, 30, 50, cfg).reason).toBe('not_requested');
  expect(chargeForecast(80, null, 60, 30, 50, cfg).metered_need_kwh).toBeNull();
});

it('positive starting SoC can become negative on a long real route', () => {
  expect(arrivalForecast(1, 30000, 60, 300, cfg).reach).toBe('unreachable');
});

import {
  rankStationResults,
  type StationSearchResult,
  type SearchStation,
} from './station-search.js';
it('reach priority precedes known total; no-energy mode remains usable with missing power', async () => {
  const station = (id: string, power: string | null) =>
    ({
      site_id: id,
      distance_m: Number(id) * 100,
      connectors: [
        {
          connector_id: id,
          is_online: true,
          status_quality: 'fresh',
          driver_status: 'available',
          available_now: true,
          status: 'Available',
          max_power_kw: power,
          rated_power_kw: null,
        },
      ],
      reach: null,
      est_total_min: null,
    }) as SearchStation;
  const result = {
    selection_mode: 'smart',
    ranking_source: 'unavailable',
    estimate: {
      soc_percent: 50,
      est_range_km: 112.5,
      assumptions: cfg,
      capacity_kwh: 60,
      rated_range_km: 300,
      vehicle_max_dc_kw: 50,
      target_soc_percent: 80,
    },
    items: [station('2', '30'), station('1', null)],
    page: 1,
    pageSize: 3,
    total: 2,
  } as StationSearchResult;
  const routes = async (c: readonly SearchStation[]) =>
    c.map((s) => ({
      distance_m: s.site_id === '1' ? 90000 : 100000,
      duration_s: 60,
      computed_at: '2026-11-30T00:00:00Z',
    }));
  const energy = await rankStationResults(result, routes);
  expect(energy.items.map((s) => s.site_id)).toEqual(['1', '2']);
  expect(energy.items[0]).toMatchObject({ reach: 'ok', est_total_min: null });
  expect(energy.items[1]!.est_total_min).not.toBeNull();
  delete result.estimate!.target_soc_percent;
  const noEnergy = await rankStationResults(result, routes);
  expect(noEnergy.items[0]).toMatchObject({
    best_connector_id: '1',
    est_total_min: 1,
    est_charge_min: null,
  });
});
it('partial or invalid road batch cannot create a valid arrival forecast', async () => {
  const r = {
    selection_mode: 'smart',
    estimate: {
      soc_percent: 50,
      est_range_km: 100,
      capacity_kwh: 60,
      rated_range_km: 300,
      assumptions: cfg,
    },
    items: [
      {
        site_id: '1',
        distance_m: 1,
        connectors: [{ is_online: true, status_quality: 'fresh', driver_status: 'available' }],
      },
    ],
    page: 1,
    pageSize: 3,
    total: 1,
  } as StationSearchResult;
  const out = await rankStationResults(r, async () => [
    { distance_m: NaN, duration_s: 1, computed_at: '2026-11-30T00:00:00Z' },
  ]);
  expect(out.ranking_source).toBe('unavailable');
  expect(out.items[0]).toMatchObject({ reach: 'unknown', est_total_min: null });
  expect(out.items[0]!.road_estimate).toBeUndefined();
});
