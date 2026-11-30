import { performance } from 'node:perf_hooks';
import { RoadDiscovery } from './road-discovery.js';
import { ProviderUnavailable, type VietmapAdapter } from './vietmap.js';
import { DriverApiError } from './driver-auth.js';
import type { Db } from '../db/db.module.js';
import type { SearchStation } from '../sessions/station-search.js';
const stations = [1, 2, 3].map((id) => ({
  site_id: String(id),
  latitude: String(id),
  longitude: '1',
})) as SearchStation[];
const origin = { latitude: 0, longitude: 0 };
const road = (n: number) => ({ distance_m: n, duration_s: n });
const make = (route: jest.Mock) =>
  new RoadDiscovery({} as Db, { route } as unknown as VietmapAdapter);
beforeEach(() => jest.spyOn(console, 'info').mockImplementation(() => {}));
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});
it.each([new ProviderUnavailable('no_route'), new DriverApiError(429, 'provider_rate_limited')])(
  'keeps successful routes when one candidate fails',
  async (error) => {
    const route = jest.fn().mockRejectedValueOnce(error).mockResolvedValue(road(42));
    const got = await make(route).estimateStationRoads(
      '1',
      origin,
      stations,
      new AbortController().signal,
    );
    expect(got).toEqual([
      null,
      expect.objectContaining(road(42)),
      expect.objectContaining(road(42)),
    ]);
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining('"succeeded":2'));
    expect(console.info).toHaveBeenCalledWith(expect.not.stringContaining('latitude'));
  },
);
it('real 4-second deadline retains completed routes before shared work finishes safely into cache', async () => {
  let finish!: (v: ReturnType<typeof road>) => void;
  const route = jest
    .fn()
    .mockResolvedValueOnce(road(1))
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    )
    .mockResolvedValue(road(3));
  const d = make(route);
  const started = performance.now();
  const pending = d.estimateStationRoads('1', origin, stations, new AbortController().signal);
  const result = await pending;
  const elapsed = performance.now() - started;
  expect(elapsed).toBeGreaterThanOrEqual(3900);
  expect(elapsed).toBeLessThan(6000);
  expect(result).toEqual([
    expect.objectContaining(road(1)),
    null,
    expect.objectContaining(road(3)),
  ]);
  expect(console.info).toHaveBeenCalledWith(expect.stringContaining('"deadline_reached":true'));
  finish(road(2));
  await new Promise((resolve) => setImmediate(resolve));
  expect(result?.[1]).toBeNull();
  expect(await d.estimateStationRoads('1', origin, stations, new AbortController().signal)).toEqual(
    [1, 2, 3].map((n) => expect.objectContaining(road(n))),
  );
  expect(route).toHaveBeenCalledTimes(3);
}, 8000);
it('out-of-order completion preserves candidate association and two-worker bound', async () => {
  let finish!: (v: ReturnType<typeof road>) => void;
  let active = 0,
    peak = 0;
  const route = jest.fn(async (_from, destination: { latitude: number }) => {
    active++;
    peak = Math.max(peak, active);
    try {
      return destination.latitude === 1
        ? await new Promise<ReturnType<typeof road>>((r) => {
            finish = r;
          })
        : road(destination.latitude);
    } finally {
      active--;
    }
  });
  const pending = make(route).estimateStationRoads(
    '1',
    origin,
    stations,
    new AbortController().signal,
  );
  await new Promise((r) => setImmediate(r));
  finish(road(1));
  expect(await pending).toEqual([1, 2, 3].map((n) => expect.objectContaining(road(n))));
  expect(peak).toBe(2);
  expect(active).toBe(0);
});
it('all failures and zero candidates remain distinct without invented roads', async () => {
  const route = jest.fn().mockRejectedValue(new ProviderUnavailable('network'));
  const d = make(route);
  expect(await d.estimateStationRoads('1', origin, stations, new AbortController().signal)).toEqual(
    [null, null, null],
  );
  expect(await d.estimateStationRoads('1', origin, [], new AbortController().signal)).toEqual([]);
  expect(route).toHaveBeenCalledTimes(3);
});

it('explicit retry waits six seconds, reuses successful roads and fetches only misses', async () => {
  const route = jest
    .fn()
    .mockRejectedValueOnce(new ProviderUnavailable('network'))
    .mockResolvedValue(road(7));
  const d = make(route);
  await d.estimateStationRoads('1', origin, stations, new AbortController().signal);
  expect(route).toHaveBeenCalledTimes(3);
  route.mockImplementationOnce(() => new Promise(() => {}));
  const started = performance.now();
  const result = await d.estimateStationRoads(
    '1',
    origin,
    stations,
    new AbortController().signal,
    true,
  );
  expect(performance.now() - started).toBeGreaterThanOrEqual(5900);
  expect(performance.now() - started).toBeLessThan(8000);
  expect(result).toEqual([
    null,
    expect.objectContaining(road(7)),
    expect.objectContaining(road(7)),
  ]);
  expect(route).toHaveBeenCalledTimes(4);
}, 10000);

it('route cache expires and isolates exact origin and principal', async () => {
  const { ProviderCache } = await import('./provider-cache.js');
  let now = Date.now();
  const route = jest.fn().mockResolvedValue(road(1));
  const d = new RoadDiscovery(
    {} as Db,
    { route } as unknown as VietmapAdapter,
    new ProviderCache(() => now),
  );
  const run = (who = '1', from = origin) =>
    d.estimateStationRoads(who, from, stations, new AbortController().signal);
  await run();
  await run();
  expect(route).toHaveBeenCalledTimes(3);
  await run('2');
  await run('1', { latitude: 0.001, longitude: 0 });
  expect(route).toHaveBeenCalledTimes(9);
  now += 120001;
  await run();
  expect(route).toHaveBeenCalledTimes(12);
});
