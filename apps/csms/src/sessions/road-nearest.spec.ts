import {
  rankStationResults,
  type StationSearchResult,
  type SearchStation,
} from './station-search.js';
import { EMPTY_SMART_FIELDS } from './smart-search.js';
const at = '2026-11-29T08:00:00.000Z';
const station = (id: number): SearchStation =>
  ({
    ...EMPTY_SMART_FIELDS,
    site_id: String(id),
    distance_m: id * 100,
    latitude: '0',
    longitude: '0.1',
    connectors: [{ is_online: true, status_quality: 'fresh', driver_status: 'available' }],
  }) as SearchStation;
const result = (page = 1): StationSearchResult =>
  ({
    estimate: null,
    selection_mode: 'road_nearest',
    ranking_source: 'unavailable',
    items: Array.from({ length: 8 }, (_, i) => station(i + 1)),
    total: 8,
    page,
    pageSize: 3,
  }) as StationSearchResult;
it('routes six before pagination and orders actual road distance, duration and numeric ID', async () => {
  const route = jest.fn(async (c: readonly SearchStation[]) =>
    c.map((s) => ({ distance_m: (7 - Number(s.site_id)) * 1000, duration_s: 60, computed_at: at })),
  );
  const first = await rankStationResults(result(), route);
  expect(route.mock.calls[0]![0].map((s) => s.site_id)).toEqual(['1', '2', '3', '4', '5', '6']);
  expect(first).toMatchObject({
    selection_mode: 'road_nearest',
    ranking_source: 'vietmap_route',
    total: 6,
  });
  expect(first.items.map((s) => s.site_id)).toEqual(['6', '5', '4']);
  const next = await rankStationResults(result(2), route);
  expect(next.items.map((s) => s.site_id)).toEqual(['3', '2', '1']);
  expect(
    first.items.every((s) => s.est_total_min === null && s.reach === null && s.road_estimate),
  ).toBe(true);
});
it('ties use duration then numeric ID, never wait or charge', async () => {
  const r = result();
  r.items = [station(10), station(2), station(3)];
  const got = await rankStationResults(r, async (c) =>
    c.map((s) => ({ distance_m: 1000, duration_s: s.site_id === '3' ? 30 : 60, computed_at: at })),
  );
  expect(got.items.map((s) => s.site_id)).toEqual(['3', '2', '10']);
});
it.each([undefined, [], [{ distance_m: 1, duration_s: 1, computed_at: at }]])(
  'failed/partial routes cannot become a nearest list',
  async (roads) => {
    const got = await rankStationResults(result(), async () => roads);
    expect(got).toMatchObject({
      items: [],
      total: 0,
      ranking_source: 'unavailable',
      nearest_unavailable_reason: 'provider_unavailable',
    });
  },
);
it('missing consent never invokes routing or exposes straight-line nearest', async () => {
  expect(await rankStationResults(result())).toMatchObject({
    items: [],
    total: 0,
    nearest_unavailable_reason: 'location_consent_required',
  });
});
it('missing origin never calls provider', async () => {
  const route = jest.fn();
  const r = result();
  r.nearest_unavailable_reason = 'no_location';
  expect(await rankStationResults(r, route)).toMatchObject({
    items: [],
    nearest_unavailable_reason: 'no_location',
  });
  expect(route).not.toHaveBeenCalled();
});

import { RoadDiscovery } from '../driver/road-discovery.js';
import type { Db } from '../db/db.module.js';
import type { VietmapAdapter } from '../driver/vietmap.js';
it('cancelling one nearest caller leaves shared work/cache usable by another', async () => {
  let finish!: (v: { distance_m: number; duration_s: number }) => void;
  const route = jest.fn(
    () =>
      new Promise<{ distance_m: number; duration_s: number }>((resolve) => {
        finish = resolve;
      }),
  );
  const discovery = new RoadDiscovery({} as Db, { route } as unknown as VietmapAdapter);
  const first = new AbortController(),
    second = new AbortController();
  const c = [station(1)],
    from = { latitude: 0, longitude: 0 };
  const a = discovery.estimateStationRoads('7', from, c, first.signal);
  const b = discovery.estimateStationRoads('7', from, c, second.signal);
  await Promise.resolve();
  await Promise.resolve();
  first.abort();
  expect(await a).toBeUndefined();
  finish({ distance_m: 1000, duration_s: 60 });
  expect((await b)?.[0]).toMatchObject({ distance_m: 1000, duration_s: 60 });
  expect((await discovery.estimateStationRoads('7', from, c, second.signal))?.[0]).toMatchObject({
    distance_m: 1000,
  });
  expect(route).toHaveBeenCalledTimes(1);
});
