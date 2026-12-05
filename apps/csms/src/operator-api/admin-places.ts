/**
 * Address search for "Tạo trạm" (Admin), behind RolesGuard `admin`:
 *   GET /api/admin/v1/places/autocomplete?q=&latitude=&longitude=  → { items: AddressSuggestion[] }
 *   GET /api/admin/v1/places/resolve?ref_id=                         → Place (address + coordinates)
 *   GET /api/admin/v1/places/reverse?latitude=&longitude=            → { items } at that point
 * Same Vietmap search the Driver API uses (`driver/vietmap.ts`, key VIETMAP_SEARCH_API_KEY) and the
 * same two-minute memory cache and rate budget (`ProviderCache`), keyed by the Admin user. The key
 * stays on the server. No key or a provider failure → 503 `places_unavailable`.
 */
import { DriverApiError } from '../driver/driver-auth.js';
import { ProviderCache } from '../driver/provider-cache.js';
import { ProviderUnavailable, VietmapAdapter, type Coordinate } from '../driver/vietmap.js';

export type PlacesRoute =
  | { kind: 'autocomplete'; text: string; focus?: Coordinate }
  | { kind: 'resolve'; refId: string }
  | { kind: 'reverse'; at: Coordinate };

type Reply = { status: number; body: unknown };
const bad = (error: string): Reply => ({ status: 400, body: { error, detail: error } });
const REF_ID = /^(auto|geocode):[A-Za-z0-9_-]{1,2048}$/;

/** `rest` = path after /api/admin/v1. Null if it is another route; a Reply for a bad query. */
export function matchPlacesRoute(rest: string, q: URLSearchParams): PlacesRoute | Reply | null {
  if (rest === '/places/reverse') {
    for (const key of q.keys())
      if (!['latitude', 'longitude'].includes(key) || q.getAll(key).length !== 1)
        return bad('invalid_input');
    const latitude = coordinate(q.get('latitude'), 90);
    const longitude = coordinate(q.get('longitude'), 180);
    return typeof latitude === 'number' && typeof longitude === 'number'
      ? { kind: 'reverse', at: { latitude, longitude } }
      : bad('invalid_input');
  }
  if (rest !== '/places/autocomplete' && rest !== '/places/resolve') return null;
  const resolve = rest === '/places/resolve';
  const allowed = resolve ? ['ref_id'] : ['q', 'latitude', 'longitude'];
  for (const key of q.keys())
    if (!allowed.includes(key) || q.getAll(key).length !== 1) return bad('invalid_input');
  if (resolve) {
    const refId = q.get('ref_id') ?? '';
    return REF_ID.test(refId) ? { kind: 'resolve', refId } : bad('invalid_input');
  }
  const text = q.get('q') ?? '';
  if (text.trim().length < 2 || text.length > 120 || /[\x00-\x1f\x7f]/.test(text))
    return bad('invalid_search');
  const latitude = coordinate(q.get('latitude'), 90);
  const longitude = coordinate(q.get('longitude'), 180);
  if (
    latitude === null ||
    longitude === null ||
    (latitude === undefined) !== (longitude === undefined)
  )
    return bad('invalid_input');
  return {
    kind: 'autocomplete',
    text,
    ...(latitude !== undefined && longitude !== undefined
      ? { focus: { latitude, longitude } }
      : {}),
  };
}

/** undefined = absent, null = invalid. */
function coordinate(raw: string | null, max: number): number | undefined | null {
  if (raw === null) return undefined;
  const n = Number(raw);
  return /^-?(?:\d+\.?\d*|\.\d+)$/.test(raw) && Number.isFinite(n) && Math.abs(n) <= max ? n : null;
}

export class AdminPlaces {
  constructor(
    private readonly provider: VietmapAdapter,
    private readonly cache = new ProviderCache(),
  ) {}

  async run(route: PlacesRoute, adminId: string): Promise<Reply> {
    try {
      if (route.kind === 'reverse') {
        // ~1 m grid so small pin moves share the cache.
        const at = {
          latitude: Math.round(route.at.latitude * 1e5) / 1e5,
          longitude: Math.round(route.at.longitude * 1e5) / 1e5,
        };
        const r = await this.cache.run(`admin:${adminId}`, JSON.stringify(['reverse', at]), () =>
          this.provider.reverse(at),
        );
        return { status: 200, body: { items: r.value } };
      }
      if (route.kind === 'resolve') {
        const r = await this.cache.run(
          `admin:${adminId}`,
          JSON.stringify(['place', route.refId]),
          () => this.provider.place(route.refId),
        );
        return { status: 200, body: r.value };
      }
      const r = await this.cache.run(
        `admin:${adminId}`,
        JSON.stringify(['autocomplete', route.text, route.focus]),
        () => this.provider.autocomplete(route.text, route.focus),
      );
      return { status: 200, body: { items: r.value } };
    } catch (error) {
      if (error instanceof ProviderUnavailable)
        return {
          status: 503,
          body: { error: 'places_unavailable', detail: error.reason },
        };
      if (error instanceof DriverApiError)
        return { status: error.status, body: { error: error.code, detail: error.code } };
      throw error;
    }
  }
}
