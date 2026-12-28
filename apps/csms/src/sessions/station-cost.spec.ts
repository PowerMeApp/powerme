import { DEFAULT_SMART_SEARCH } from './smart-search.js';
import { stationCostVnd } from './station-cost.js';
import {
  rankStationResults,
  type SearchStation,
  type StationSearchResult,
} from './station-search.js';

const estimate = {
  soc_percent: 25.5,
  target_soc_percent: 79.9,
  capacity_kwh: 60,
  rated_range_km: 400,
  assumptions: DEFAULT_SMART_SEARCH,
  est_range_km: 76.5,
};

it('keeps case 203 at 115200 VND without rounding the energy or changing the ETA', async () => {
  const result: StationSearchResult = {
    selection_mode: 'smart',
    estimate: { ...estimate, vehicle_max_dc_kw: 150 },
    vehicle_spec_confidence: { level: 'high', reasons: [] },
    items: [
      {
        site_id: '2',
        distance_m: 0,
        tariff: { max_price_per_kwh_vnd: 3000 },
        connectors: [
          {
            connector_id: '5',
            is_online: true,
            status_quality: 'fresh',
            driver_status: 'available',
            status: 'Available',
            available_now: true,
            max_power_kw: '150',
          },
        ],
      } as SearchStation,
    ],
    total: 1,
    page: 1,
    pageSize: 3,
  };
  const { items } = await rankStationResults(result, async () => [
    { distance_m: 0, duration_s: 60, computed_at: '2026-12-22T00:00:00Z' },
  ]);
  const energy = (60 * (79.9 - 25.5)) / 100 / 0.85;
  expect(items[0]).toMatchObject({
    est_energy_kwh: energy,
    est_cost_vnd_max: 115200,
    est_total_min: 1 + (energy / 150) * 60,
  });
});

it('rounds up for a real fraction even when a tiny route rounds away in floating point', () => {
  expect(stationCostVnd(estimate, 0, 3000)).toBe(115200);
  expect(stationCostVnd(estimate, 1e-15, 3000)).toBe(115201);
  expect(stationCostVnd(estimate, 1.5, 3000)).toBe(115202);
});

it('uses the configured range factor and efficiency and the original decimal distance', () => {
  const custom = {
    ...estimate,
    soc_percent: 40,
    target_soc_percent: 60,
    capacity_kwh: 50.5,
    assumptions: { ...DEFAULT_SMART_SEARCH, range_factor: 0.625, charge_efficiency: 0.8 },
  };
  // 50.5 kWh × (0.2 + 12.5 / 250000) × 3200 / 0.8 = 40410.1 VND.
  expect(stationCostVnd(custom, 12.5, 3200)).toBe(40411);
  expect(stationCostVnd(custom, 1250, 3200)).toBe(41410);
});

it('keeps unavailable prices null and free tariffs zero', () => {
  expect(stationCostVnd(null, 0, 3000)).toBeNull();
  expect(stationCostVnd({ ...estimate, capacity_kwh: null }, 0, 0)).toBeNull();
  expect(stationCostVnd({ ...estimate, target_soc_percent: undefined }, 0, 3000)).toBeNull();
  expect(stationCostVnd(estimate, 0, undefined)).toBeNull();
  expect(stationCostVnd(estimate, 1, 0)).toBe(0);
  expect(stationCostVnd(estimate, 0, Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  expect(stationCostVnd(estimate, 0, Number.MAX_SAFE_INTEGER)).toBeNull();
});

it('accepts an exact safe maximum and rejects even a tiny overflow', () => {
  const oneKwh = { ...estimate, capacity_kwh: 8.5, soc_percent: 50, target_soc_percent: 60 };
  expect(stationCostVnd(oneKwh, 0, Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  expect(stationCostVnd(oneKwh, 1e-18, Number.MAX_SAFE_INTEGER)).toBeNull();
});
