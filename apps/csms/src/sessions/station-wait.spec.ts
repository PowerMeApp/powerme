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

it('no-energy mode retains a best connector when charging duration is unknown', () => {
  const c = { ...connector('3'), est_charge_min: null };
  expect(chooseArrivalConnector([c], 20, DEFAULT_SMART_SEARCH, at, false)?.connector_id).toBe('3');
});
