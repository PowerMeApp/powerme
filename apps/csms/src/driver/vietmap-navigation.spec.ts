import { VietmapNavigation, navigationRequest } from './vietmap-navigation.js';
const destination = { latitude: 10.889, longitude: 106.801 };
const coords = '106.8,10.888;106.801,10.889.json';
const q = () =>
  new URLSearchParams(
    'geometries=polyline6&steps=true&alternatives=true&voice_instructions=true&banner_instructions=true&overview=full&apikey=powerme-navigation',
  );
const valid = () => ({
  code: 'Ok',
  waypoints: [{ location: [106.8, 10.888] }, { location: [106.801, 10.889] }],
  routes: [
    {
      distance: 100,
      duration: 20,
      geometry: '????',
      legs: [
        {
          distance: 100,
          duration: 20,
          steps: [
            {
              distance: 100,
              duration: 20,
              geometry: '????',
              maneuver: { type: 'depart', location: [106.8, 10.888] },
              voiceInstructions: [
                {
                  distanceAlongGeometry: 0,
                  announcement: 'Đi thẳng',
                  ssmlAnnouncement: '<speak>Đi thẳng</speak>',
                },
              ],
              bannerInstructions: [{ distanceAlongGeometry: 0, primary: { text: 'Đi thẳng' } }],
            },
          ],
        },
      ],
    },
  ],
});
it('constructs only the fixed upstream, injects server key, strips placeholders and preserves SDK JSON', async () => {
  const network = jest
    .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValue(Response.json(valid()));
  const result = await new VietmapNavigation('synthetic-secret', network).route(
    navigationRequest(coords, q(), destination),
  );
  expect(result).toEqual(valid());
  const [url, init] = network.mock.calls[0]!;
  const u = new URL(String(url));
  expect(u.origin + u.pathname).toBe(
    'https://maps.vietmap.vn/api/navigations/route/directions/v5/mapbox/driving-traffic/106.8,10.888;106.801,10.889.json',
  );
  expect(u.searchParams.get('apikey')).toBe('synthetic-secret');
  expect(u.searchParams.has('access_token')).toBe(false);
  expect(init?.redirect).toBe('error');
  expect(init?.headers).toBeUndefined();
});
it.each([
  'apikey=evil',
  'access_token=evil',
  'steps=true&steps=false',
  'url=https://evil.test',
  'profile=walking',
  'geometries=geojson',
  'steps=false',
  'annotations=secret',
  'bearings=1,25;2,25;3,25',
  'radiuses=100;100',
])('rejects unknown, duplicated or unsupported SDK query %s', (query) => {
  const params = q();
  const incoming = new URLSearchParams(query);
  for (const key of new Set(incoming.keys())) params.delete(key);
  for (const [key, value] of incoming) params.append(key, value);
  expect(() => navigationRequest(coords, params, destination)).toThrow('invalid_input');
});
it.each([301, 302, 401, 403, 429, 500])(
  'sanitizes upstream HTTP %s without returning response/key/URL',
  async (status) => {
    const provider = new VietmapNavigation(
      'synthetic-secret',
      async () => new Response('https://private/apikey=synthetic-secret', { status }),
    );
    await expect(provider.route(navigationRequest(coords, q(), destination))).rejects.toMatchObject(
      { message: 'provider_unavailable' },
    );
  },
);
it.each(['network', 'json', 'size', 'schema', 'polyline', 'step', 'echo'])(
  'rejects malformed/unsafe provider %s',
  async (mode) => {
    const data = valid();
    if (mode === 'schema') data.routes = [];
    if (mode === 'polyline') data.routes[0]!.geometry = 'invalid';
    if (mode === 'step') data.routes[0]!.legs[0]!.steps[0]!.maneuver.location = [106, 999];
    if (mode === 'echo')
      data.routes[0]!.legs[0]!.steps[0]!.voiceInstructions[0]!.announcement = 'synthetic-secret';
    const provider = new VietmapNavigation('synthetic-secret', async () => {
      if (mode === 'network') throw new Error('https://private/apikey=synthetic-secret');
      return new Response(
        mode === 'json' ? '{' : mode === 'size' ? 'x'.repeat(1048577) : JSON.stringify(data),
      );
    });
    await expect(provider.route(navigationRequest(coords, q(), destination))).rejects.toMatchObject(
      { message: 'provider_unavailable' },
    );
  },
);
it('aborts the provider on timeout and caller cancellation', async () => {
  const network: typeof fetch = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('synthetic-secret')), {
        once: true,
      });
    });
  await expect(
    new VietmapNavigation('synthetic-secret', network, 5).route(
      navigationRequest(coords, q(), destination),
    ),
  ).rejects.toMatchObject({ reason: 'timeout' });
  const cancel = new AbortController();
  const promise = new VietmapNavigation('synthetic-secret', network).route(
    navigationRequest(coords, q(), destination),
    cancel.signal,
  );
  cancel.abort();
  await expect(promise).rejects.toMatchObject({ reason: 'timeout' });
});
it('accepts a zero-distance arrival step with one geometry point', async () => {
  const data = valid();
  data.routes[0]!.legs[0]!.steps.push({
    distance: 0,
    duration: 0,
    geometry: '??',
    maneuver: { type: 'arrive', location: [106.801, 10.889] },
    voiceInstructions: [],
    bannerInstructions: [],
  });
  const provider = new VietmapNavigation('synthetic-secret', async () => Response.json(data));
  await expect(provider.route(navigationRequest(coords, q(), destination))).resolves.toEqual(data);
});
it('bounds streamed provider JSON even without a reliable content-length', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(600000));
      controller.enqueue(new Uint8Array(600000));
    },
    cancel() {
      cancelled = true;
    },
  });
  await expect(
    new VietmapNavigation('synthetic-secret', async () => new Response(stream)).route(
      navigationRequest(coords, q(), destination),
    ),
  ).rejects.toMatchObject({ reason: 'invalid_response' });
  expect(cancelled).toBe(true);
});
it('rejects an advertised oversized response before reading it', async () => {
  await expect(
    new VietmapNavigation(
      'synthetic-secret',
      async () => new Response('{}', { headers: { 'Content-Length': '1048577' } }),
    ).route(navigationRequest(coords, q(), destination)),
  ).rejects.toMatchObject({ reason: 'invalid_response' });
});
it('accepts native double serialization precision for origin and destination', () => {
  expect(() =>
    navigationRequest(
      '106.80000000000001,10.888000000000001;106.80100000000001,10.889000000000001.json',
      q(),
      destination,
    ),
  ).not.toThrow();
});

it.each(['steps=true%0A', 'alternatives=false%0D%0A', 'bearings=90,25%0A;'])(
  'rejects control characters in SDK query %s',
  (query) => {
    expect(() => navigationRequest(coords, new URLSearchParams(query), destination)).toThrow(
      'invalid_input',
    );
  },
);
it('rejects a trailing newline in SDK coordinates', () => {
  expect(() => navigationRequest(coords + '\n', q(), destination)).toThrow('invalid_input');
});
it('requires at least two points in whole-route geometry', async () => {
  const data = valid();
  data.routes[0]!.geometry = '??';
  await expect(
    new VietmapNavigation('synthetic-secret', async () => Response.json(data)).route(
      navigationRequest(coords, q(), destination),
    ),
  ).rejects.toMatchObject({ reason: 'invalid_response' });
});
