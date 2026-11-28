import { NavigationSessions } from './navigation-sessions.js';
import { VietmapNavigation } from './vietmap-navigation.js';
import type { Db } from '../db/db.module.js';

export const destination = { latitude: 10.889, longitude: 106.801 };
export const routeJson = () => ({
  code: 'Ok',
  waypoints: [
    { name: '', location: [106.8, 10.888] },
    { name: '', location: [106.801, 10.889] },
  ],
  routes: [
    {
      distance: 200,
      duration: 30,
      geometry: '????',
      legs: [
        {
          distance: 200,
          duration: 30,
          steps: [
            {
              distance: 200,
              duration: 30,
              geometry: '????',
              name: 'Đường A',
              mode: 'driving',
              maneuver: {
                type: 'depart',
                instruction: 'Đi thẳng',
                location: [106.8, 10.888],
                bearing_before: 0,
                bearing_after: 90,
              },
              voiceInstructions: [
                {
                  distanceAlongGeometry: 0,
                  announcement: 'Đi thẳng',
                  ssmlAnnouncement: '<speak>Đi thẳng</speak>',
                },
              ],
              bannerInstructions: [
                {
                  distanceAlongGeometry: 0,
                  primary: {
                    text: 'Đi thẳng',
                    type: 'depart',
                    components: [{ type: 'text', text: 'Đi thẳng' }],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
});
const input = {
  vehicle_id: '2',
  site_id: '3',
  location_consent: true,
  include_vinfast_only: false,
};
const coords = '106.8,10.888;106.801,10.889.json';
const query = () =>
  new URLSearchParams(
    'geometries=polyline6&steps=true&overview=full&alternatives=true&voice_instructions=true&banner_instructions=true&language=vi&voice_units=metric&apikey=powerme-navigation',
  );
function fixture() {
  let now = 1000000;
  let eligible = true;
  let point = { ...destination };
  let calls = 0;
  const db = {
    $client: { query: async () => ({ rows: eligible ? [point] : [], rowCount: eligible ? 1 : 0 }) },
  } as unknown as Db;
  const provider = new VietmapNavigation('synthetic-provider-secret', async () => {
    calls++;
    return Response.json(routeJson());
  });
  const sessions = new NavigationSessions(db, provider, () => now);
  return {
    sessions,
    get calls() {
      return calls;
    },
    advance: (ms: number) => {
      now += ms;
    },
    disable: () => {
      eligible = false;
    },
    move: () => {
      point = { latitude: 11, longitude: 107 };
    },
    db,
  };
}
it('renews the same capability at 60 seconds and expires it 180 seconds after renewal', async () => {
  const f = fixture();
  const lease = await f.sessions.create('1', input);
  f.advance(60000);
  const renewed = await f.sessions.renew('1', lease.id);
  expect(renewed.expires_at).toBe(new Date(1240000).toISOString());
  expect(renewed).not.toHaveProperty('token');
  f.advance(179999);
  expect(await f.sessions.route(lease.id, lease.token, coords, query())).toEqual(routeJson());
  f.advance(1);
  await expect(f.sessions.route(lease.id, lease.token, coords, query())).rejects.toMatchObject({
    status: 401,
  });
});
it('invalidates prior sessions, cancellation, restart and cross-driver access', async () => {
  const f = fixture();
  const first = await f.sessions.create('1', input);
  const lease = await f.sessions.create('1', input);
  await expect(f.sessions.route(first.id, first.token, coords, query())).rejects.toMatchObject({
    status: 401,
  });
  await expect(f.sessions.renew('9', lease.id)).rejects.toMatchObject({ status: 404 });
  expect(() => f.sessions.cancel('9', lease.id)).toThrow('not_found');
  await expect(
    new NavigationSessions(f.db, new VietmapNavigation('test')).route(
      lease.id,
      lease.token,
      coords,
      query(),
    ),
  ).rejects.toMatchObject({ status: 401 });
  f.sessions.cancel('1', lease.id);
  f.sessions.cancel('1', lease.id);
  await expect(f.sessions.route(lease.id, lease.token, coords, query())).rejects.toMatchObject({
    status: 401,
  });
  expect(f.calls).toBe(0);
});
it.each(['disable', 'move'] as const)(
  'revokes eligibility changes (%s) on renewal without resurrecting the lease',
  async (change) => {
    const f = fixture();
    const lease = await f.sessions.create('1', input);
    f[change]();
    await expect(f.sessions.renew('1', lease.id)).rejects.toBeDefined();
    await expect(f.sessions.route(lease.id, lease.token, coords, query())).rejects.toMatchObject({
      status: 401,
    });
  },
);
it('rechecks eligibility before SDK requests and rejects wrong capabilities', async () => {
  const f = fixture();
  const lease = await f.sessions.create('1', input);
  await expect(f.sessions.route(lease.id, 'x'.repeat(43), coords, query())).rejects.toMatchObject({
    status: 401,
  });
  f.disable();
  await expect(f.sessions.route(lease.id, lease.token, coords, query())).rejects.toBeDefined();
  expect(f.calls).toBe(0);
});
it.each([
  '106.8,10.888;107,11',
  '106.8,10.888;106.801,10.889;106.801,10.889',
  'NaN,10;106.801,10.889',
  '181,10;106.801,10.889',
  '106.8,91;106.801,10.889',
  '106.8,10.888;106.801,10.889/evil',
])('rejects substituted/invalid coordinates %s', async (raw) => {
  const f = fixture();
  const lease = await f.sessions.create('1', input);
  await expect(f.sessions.route(lease.id, lease.token, raw, query())).rejects.toMatchObject({
    status: 400,
  });
  expect(f.calls).toBe(0);
});
it('allows a moving reroute origin and about two meters of destination rounding', async () => {
  const f = fixture();
  const lease = await f.sessions.create('1', input);
  await f.sessions.route(lease.id, lease.token, '106.9,10.9;106.801001,10.889001', query());
  expect(f.calls).toBe(1);
});
it('bounds sessions and navigation requests independently of the search/ranking lane', async () => {
  const f = fixture();
  const lease = await f.sessions.create('1', input);
  for (let i = 0; i < 12; i++) await f.sessions.route(lease.id, lease.token, coords, query());
  await expect(f.sessions.route(lease.id, lease.token, coords, query())).rejects.toMatchObject({
    status: 429,
  });
  f.advance(60000);
  await f.sessions.route(lease.id, lease.token, coords, query());
  expect(f.calls).toBe(13);
});
it('bounds the store at 512 active drivers', async () => {
  const f = fixture();
  for (let i = 1; i <= 512; i++) await f.sessions.create(String(i), input);
  await expect(f.sessions.create('513', input)).rejects.toMatchObject({
    status: 429,
    code: 'navigation_busy',
  });
  f.advance(180000);
  await expect(f.sessions.create('513', input)).resolves.toHaveProperty('token');
});
it('rejects expired renewal and keeps a stable capability across a trip longer than 15 minutes', async () => {
  const f = fixture();
  const lease = await f.sessions.create('1', input);
  for (let i = 0; i < 20; i++) {
    f.advance(60000);
    await f.sessions.renew('1', lease.id);
  }
  await expect(f.sessions.route(lease.id, lease.token, coords, query())).resolves.toEqual(
    routeJson(),
  );
  f.advance(180000);
  await expect(f.sessions.renew('1', lease.id)).rejects.toMatchObject({ status: 404 });
});
it('enforces one in-flight route per driver and eight globally, releasing slots on cancellation', async () => {
  const f = fixture();
  let started!: () => void;
  let count = 0;
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const provider = new VietmapNavigation('synthetic-key', async (_url, init) => {
    count++;
    if (count === 8) started();
    await Promise.race([
      gate,
      new Promise<void>((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new Error('abort')), { once: true }),
      ),
    ]);
    return Response.json(routeJson());
  });
  const sessions = new NavigationSessions(f.db, provider);
  const leases = await Promise.all(
    Array.from({ length: 9 }, (_, i) => sessions.create(String(i + 1), input)),
  );
  const jobs = leases
    .slice(0, 8)
    .map((lease) => sessions.route(lease.id, lease.token, coords, query()));
  await ready;
  await expect(
    sessions.route(leases[0]!.id, leases[0]!.token, coords, query()),
  ).rejects.toMatchObject({ code: 'navigation_busy' });
  await expect(
    sessions.route(leases[8]!.id, leases[8]!.token, coords, query()),
  ).rejects.toMatchObject({ code: 'navigation_busy' });
  finish();
  await Promise.all(jobs);
  await expect(sessions.route(leases[8]!.id, leases[8]!.token, coords, query())).resolves.toEqual(
    routeJson(),
  );
});
it('enforces the global minute budget across drivers', async () => {
  const f = fixture();
  for (let i = 1; i <= 10; i++) {
    const lease = await f.sessions.create(String(i), input);
    for (let j = 0; j < 12; j++) await f.sessions.route(lease.id, lease.token, coords, query());
  }
  const lease = await f.sessions.create('11', input);
  await expect(f.sessions.route(lease.id, lease.token, coords, query())).rejects.toMatchObject({
    code: 'navigation_rate_limited',
  });
  expect(f.calls).toBe(120);
});
it('does not forward after cancellation while eligibility validation is awaiting DB', async () => {
  let blocked = false;
  let start!: () => void;
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let calls = 0;
  const db = {
    $client: {
      query: async () => {
        if (blocked) {
          start();
          await gate;
        }
        return { rows: [destination], rowCount: 1 };
      },
    },
  } as unknown as Db;
  const sessions = new NavigationSessions(
    db,
    new VietmapNavigation('synthetic-key', async () => {
      calls++;
      return Response.json(routeJson());
    }),
  );
  const lease = await sessions.create('1', input);
  blocked = true;
  const route = sessions.route(lease.id, lease.token, coords, query());
  await ready;
  sessions.cancel('1', lease.id);
  finish();
  await expect(route).rejects.toMatchObject({ status: 401 });
  expect(calls).toBe(0);
});
it('does not resurrect a lease when cancellation races renewal', async () => {
  let blocked = false;
  let start!: () => void;
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const db = {
    $client: {
      query: async () => {
        if (blocked) {
          start();
          await gate;
        }
        return { rows: [destination], rowCount: 1 };
      },
    },
  } as unknown as Db;
  const sessions = new NavigationSessions(db, new VietmapNavigation('synthetic-key'));
  const lease = await sessions.create('1', input);
  blocked = true;
  const renew = sessions.renew('1', lease.id);
  await ready;
  sessions.cancel('1', lease.id);
  finish();
  await expect(renew).rejects.toMatchObject({ status: 401 });
  await expect(sessions.route(lease.id, lease.token, coords, query())).rejects.toMatchObject({
    status: 401,
  });
});

it('keeps a replacement lease alive when an earlier auth-rejection eligibility check finishes late', async () => {
  let pauseNext = false;
  let start!: () => void;
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const db = {
    $client: {
      query: async () => {
        if (pauseNext) {
          pauseNext = false;
          start();
          await gate;
          return { rows: [], rowCount: 0 };
        }
        return { rows: [destination], rowCount: 1 };
      },
    },
  } as unknown as Db;
  const sessions = new NavigationSessions(
    db,
    new VietmapNavigation('synthetic-key', async () => Response.json(routeJson())),
  );
  const old = await sessions.create('1', input);
  pauseNext = true;
  const check = sessions.revokeIneligible(old.id);
  await ready;
  const replacement = await sessions.create('1', input);
  finish();
  await check;
  await expect(sessions.route(old.id, old.token, coords, query())).rejects.toMatchObject({
    status: 401,
  });
  await expect(sessions.route(replacement.id, replacement.token, coords, query())).resolves.toEqual(
    routeJson(),
  );
});
it.each(['cancel', 'replace'])('aborts an in-flight provider route on %s', async (action) => {
  const f = fixture();
  let start!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  let signal: AbortSignal | undefined;
  const provider = new VietmapNavigation(
    'synthetic-key',
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        signal = init!.signal!;
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        start();
      }),
  );
  const sessions = new NavigationSessions(f.db, provider);
  const lease = await sessions.create('1', input);
  const route = sessions.route(lease.id, lease.token, coords, query());
  const rejected = expect(route).rejects.toMatchObject({ message: 'provider_unavailable' });
  await ready;
  if (action === 'cancel') sessions.cancel('1', lease.id);
  else await sessions.create('1', input);
  await rejected;
  expect(signal!.aborted).toBe(true);
  await expect(sessions.route(lease.id, lease.token, coords, query())).rejects.toMatchObject({
    status: 401,
  });
});
