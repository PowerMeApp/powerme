import { VietmapAdapter } from '../driver/vietmap.js';
import { AdminPlaces, matchPlacesRoute, type PlacesRoute } from './admin-places.js';

const reply = (body: unknown, status = 200) =>
  jest
    .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockImplementation(async () => new Response(JSON.stringify(body), { status }));
const q = (s: string) => new URLSearchParams(s);
const route = (rest: string, s: string) => matchPlacesRoute(rest, q(s)) as PlacesRoute;

describe('matchPlacesRoute', () => {
  it('ignores other paths', () => {
    expect(matchPlacesRoute('/sites', q(''))).toBeNull();
  });
  it('parses autocomplete with an optional focus', () => {
    expect(route('/places/autocomplete', 'q=Thu+Duc')).toEqual({
      kind: 'autocomplete',
      text: 'Thu Duc',
    });
    expect(route('/places/autocomplete', 'q=Thu+Duc&latitude=10.8&longitude=106.7')).toEqual({
      kind: 'autocomplete',
      text: 'Thu Duc',
      focus: { latitude: 10.8, longitude: 106.7 },
    });
  });
  it.each([
    ['q=a', 'invalid_search'],
    ['q=' + 'x'.repeat(121), 'invalid_search'],
    ['q=ab%01', 'invalid_search'],
    ['q=ab&latitude=10', 'invalid_input'],
    ['q=ab&latitude=91&longitude=1', 'invalid_input'],
    ['q=ab&q=cd', 'invalid_input'],
    ['q=ab&x=1', 'invalid_input'],
  ])('rejects autocomplete %s', (query, error) => {
    expect(matchPlacesRoute('/places/autocomplete', q(query))).toEqual({
      status: 400,
      body: { error, detail: error },
    });
  });
  it('checks ref_id on resolve', () => {
    expect(route('/places/resolve', 'ref_id=auto:abc_1')).toEqual({
      kind: 'resolve',
      refId: 'auto:abc_1',
    });
    expect(matchPlacesRoute('/places/resolve', q('ref_id=evil'))).toMatchObject({ status: 400 });
    // Autocomplete v4 also returns `vm:<KIND>:…` ids, often first; they must resolve too.
    expect(route('/places/resolve', 'ref_id=vm:ADDRESS:MM03541B_x-1')).toEqual({
      kind: 'resolve',
      refId: 'vm:ADDRESS:MM03541B_x-1',
    });
    for (const bad of ['vm:ADDRESS:', 'vm:address:X', 'vm::X', 'vm:ADDRESS:a/b'])
      expect(
        matchPlacesRoute('/places/resolve', q(`ref_id=${encodeURIComponent(bad)}`)),
      ).toMatchObject({ status: 400 });
    expect(matchPlacesRoute('/places/resolve', q('ref_id=auto:a&q=x'))).toMatchObject({
      status: 400,
    });
  });
});

describe('matchPlacesRoute reverse', () => {
  it('needs both coordinates in range', () => {
    expect(route('/places/reverse', 'latitude=10.7769&longitude=106.7009')).toEqual({
      kind: 'reverse',
      at: { latitude: 10.7769, longitude: 106.7009 },
    });
    for (const bad of ['latitude=10', 'latitude=91&longitude=1', 'latitude=1&longitude=1&q=x'])
      expect(matchPlacesRoute('/places/reverse', q(bad))).toMatchObject({ status: 400 });
  });
});

describe('AdminPlaces', () => {
  const record = { ref_id: 'auto:abc', display: 'Thủ Đức', name: 'Thủ Đức', address: 'TP HCM' };

  it('returns suggestions and caches them per admin', async () => {
    const network = reply([record]);
    const places = new AdminPlaces(new VietmapAdapter('k', network));
    const r = route('/places/autocomplete', 'q=Thu+Duc');
    expect(await places.run(r, '1')).toEqual({ status: 200, body: { items: [record] } });
    await places.run(r, '1');
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('resolves a place to its coordinates', async () => {
    const network = reply({ ...record, lat: 10.85, lng: 106.77 });
    const places = new AdminPlaces(new VietmapAdapter('k', network));
    expect(await places.run(route('/places/resolve', 'ref_id=auto:abc'), '1')).toEqual({
      status: 200,
      body: { ...record, latitude: 10.85, longitude: 106.77 },
    });
  });

  it('answers 503 without a key or when Vietmap fails', async () => {
    const r = route('/places/autocomplete', 'q=Thu+Duc');
    expect(await new AdminPlaces(new VietmapAdapter(undefined, reply([]))).run(r, '1')).toEqual({
      status: 503,
      body: { error: 'places_unavailable', detail: 'unconfigured' },
    });
    expect(await new AdminPlaces(new VietmapAdapter('k', reply({}, 403))).run(r, '1')).toEqual({
      status: 503,
      body: { error: 'places_unavailable', detail: 'credentials' },
    });
  });

  it('reverse: addresses at the pin from reverse/v3', async () => {
    const network = reply([{ ...record, ref_id: 'vm:ADDRESS:X', lat: 10.7769, lng: 106.7009 }]);
    const places = new AdminPlaces(new VietmapAdapter('k', network));
    const r = route('/places/reverse', 'latitude=10.7769&longitude=106.7009');
    expect(await places.run(r, '1')).toEqual({
      status: 200,
      body: { items: [{ ...record, ref_id: 'vm:ADDRESS:X' }] },
    });
    const url = new URL(String(network.mock.calls[0]![0]));
    expect(url.pathname).toBe('/api/reverse/v3');
    expect(url.searchParams.get('lat')).toBe('10.7769');
    expect(url.searchParams.get('lng')).toBe('106.7009');
  });
});
