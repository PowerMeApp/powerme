import { waitAtArrival, chooseArrivalConnector } from './station-wait.js';
import { DEFAULT_SMART_SEARCH } from './smart-search.js';
import type { SearchConnector } from './station-search.js';
import type { TimeLeftEstimate } from './time-left.js';
const at = '2026-11-29T08:00:00.000Z';
const estimate = (min: number, max: number, target = 'charging_end') =>
  ({
    kind: 'limit',
    min_minutes: min,
    max_minutes: max,
    target,
    computed_at: at,
  }) as TimeLeftEstimate;
const connector = (id: string, min = 20, max = 25) =>
  ({
    connector_id: id,
    status: 'Charging',
    driver_status: 'in_use',
    status_quality: 'fresh',
    is_online: true,
    available_now: false,
    time_left: estimate(min, max),
    est_charge_min: 10,
  }) as unknown as SearchConnector;
it('subtracts actual ETA and never declares availability', () => {
  const c = connector('1');
  expect(waitAtArrival(c, 12, DEFAULT_SMART_SEARCH, at)).toEqual({
    min_minutes: 8,
    max_minutes: 13,
    source: 'time_left_limit',
    computed_at: at,
  });
  expect(waitAtArrival(c, 30, DEFAULT_SMART_SEARCH, at)).toMatchObject({
    min_minutes: 0,
    max_minutes: 0,
  });
  expect(c.available_now).toBe(false);
});
it('retains explicit brief source for bulk milestone, unknown, ambiguous or stale evidence', () => {
  for (const c of [
    { ...connector('1'), time_left: estimate(0, 5, 'bulk_soc') },
    {
      ...connector('1'),
      time_left: { kind: 'unknown', reason: 'ambiguous_session' } as TimeLeftEstimate,
    },
    { ...connector('1'), status_quality: 'stale' as const },
  ])
    expect(waitAtArrival(c, 30, DEFAULT_SMART_SEARCH, at)).toMatchObject({
      min_minutes: 30,
      max_minutes: 30,
      source: 'brief_in_use',
    });
  const finishing = {
    ...connector('1'),
    status: 'Finishing',
    driver_status: 'freeing_soon' as const,
  };
  expect(waitAtArrival(finishing, 30, DEFAULT_SMART_SEARCH, at)).toMatchObject({
    max_minutes: 5,
    source: 'brief_freeing_soon',
  });
  expect(
    waitAtArrival({ ...connector('1'), is_online: false }, 0, DEFAULT_SMART_SEARCH, at),
  ).toMatchObject({ max_minutes: null, source: 'unknown' });
});
it('reselects across connectors after ETA and breaks ties numerically', () => {
  const fast = { ...connector('2', 20, 20), max_power_kw: '60', est_charge_min: 5 };
  const free = {
    ...connector('10'),
    max_power_kw: '30',
    available_now: true,
    driver_status: 'available' as const,
    status: 'Available',
    est_charge_min: 10,
  };
  expect(chooseArrivalConnector([fast, free], 0, DEFAULT_SMART_SEARCH, at)?.connector_id).toBe(
    '10',
  );
  expect(chooseArrivalConnector([fast, free], 20, DEFAULT_SMART_SEARCH, at)?.connector_id).toBe(
    '2',
  );
  expect(
    chooseArrivalConnector([connector('10'), connector('2')], 20, DEFAULT_SMART_SEARCH, at)
      ?.connector_id,
  ).toBe('2');
});

import { rankStationResults, type StationSearchResult } from './station-search.js';
it('road rerank replaces the old best connector after actual ETA', async () => {
  const fast = { ...connector('2', 20, 20), max_power_kw: '60', est_charge_min: 5 };
  const free = {
    ...connector('10'),
    max_power_kw: '30',
    available_now: true,
    driver_status: 'available' as const,
    status: 'Available',
    est_charge_min: 10,
  };
  const result = {
    selection_mode: 'smart',
    estimate: {
      est_range_km: 100,
      assumptions: DEFAULT_SMART_SEARCH,
      soc_percent: 50,
      capacity_kwh: 60,
      rated_range_km: 300,
      vehicle_max_dc_kw: 100,
      target_soc_percent: 80,
    },
    page: 1,
    pageSize: 20,
    total: 1,
    ranking_source: 'brief',
    items: [
      {
        site_id: '1',
        distance_m: 1000,
        reach: 'ok',
        best_connector_id: '10',
        est_wait_min: 0,
        est_charge_min: 10,
        est_total_min: 12,
        connectors: [fast, free],
      },
    ],
  } as unknown as StationSearchResult;
  const ranked = await rankStationResults(result, async () => [
    { distance_m: 1000, duration_s: 1200, computed_at: at },
  ]);
  expect(ranked.items[0]).toMatchObject({
    best_connector_id: '2',
    est_wait_min: 0,
    est_charge_min: (ranked.items[0]!.est_energy_kwh! / 60) * 60,
    est_total_min: 20 + ranked.items[0]!.est_charge_min!,
    wait_at_arrival: { source: 'time_left_limit' },
  });
});

it('no-energy mode retains a best connector when charging duration is unknown', () => {
  const c = { ...connector('3'), est_charge_min: null };
  expect(chooseArrivalConnector([c], 20, DEFAULT_SMART_SEARCH, at, false)?.connector_id).toBe('3');
});
