import { DriverApiError } from './driver-auth.js';
import { Coordinate, ProviderUnavailable } from './vietmap.js';

const MAX_BYTES = 1024 * 1024;
const NUMBER = '-?(?:\\d{1,3}(?:\\.\\d{1,16})?)';
const COORDINATES = new RegExp(`^(${NUMBER}),(${NUMBER});(${NUMBER}),(${NUMBER})(\\.json)?$`);
const QUERY: Record<string, RegExp> = {
  alternatives: /^(true|false)$/,
  geometries: /^polyline6$/,
  overview: /^full$/,
  steps: /^true$/,
  voice_instructions: /^true$/,
  banner_instructions: /^true$/,
  language: /^(vi|en|en-US|vi-VN)$/,
  voice_units: /^(metric|imperial)$/,
  continue_straight: /^(true|false)$/,
  roundabout_exits: /^(true|false)$/,
  enable_refresh: /^(true|false)$/,
  annotations:
    /^(distance|duration|speed|congestion|congestion_numeric|maxspeed)(,(distance|duration|speed|congestion|congestion_numeric|maxspeed))*$/,
  exclude: /^(toll|motorway|ferry|unpaved)(,(toll|motorway|ferry|unpaved))*$/,
};
export interface NavigationRequest {
  coordinates: string;
  query: URLSearchParams;
}
export function navigationRequest(
  raw: string,
  query: URLSearchParams,
  destination: Coordinate,
): NavigationRequest {
  const match = COORDINATES.exec(raw);
  if (!match) throw new DriverApiError(400, 'invalid_input');
  const values = match.slice(1, 5).map(Number);
  if (!position(values.slice(0, 2)) || !position(values.slice(2, 4)))
    throw new DriverApiError(400, 'invalid_input');
  const dLat = ((values[3]! - destination.latitude) * Math.PI) / 180;
  const dLon = ((values[2]! - destination.longitude) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((values[3]! * Math.PI) / 180) *
      Math.cos((destination.latitude * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  if (6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(h))) > 2)
    throw new DriverApiError(400, 'invalid_input');
  const params = new URLSearchParams();
  for (const [key, value] of query) {
    if (query.getAll(key).length !== 1 || value.length > 256)
      throw new DriverApiError(400, 'invalid_input');
    if (key === 'apikey' || key === 'access_token') {
      if (value !== 'powerme-navigation') throw new DriverApiError(400, 'invalid_input');
      continue;
    }
    if (key === 'bearings') {
      const parts = value.split(';');
      if (
        parts.length !== 2 ||
        parts.some(
          (part) =>
            part !== '' &&
            (!/^\d{1,3}(?:\.\d{1,16})?,\d{1,3}(?:\.\d{1,16})?$/.test(part) ||
              part.split(',').some((n, i) => Number(n) > (i === 0 ? 360 : 180))),
        )
      )
        throw new DriverApiError(400, 'invalid_input');
    } else if (!Object.hasOwn(QUERY, key) || !QUERY[key]!.test(value))
      throw new DriverApiError(400, 'invalid_input');
    params.set(key, value);
  }
  for (const [key, value] of Object.entries({
    geometries: 'polyline6',
    overview: 'full',
    steps: 'true',
    voice_instructions: 'true',
    banner_instructions: 'true',
  }))
    params.set(key, value);
  return { coordinates: raw, query: params };
}

export class VietmapNavigation {
  constructor(
    private readonly key?: string,
    private readonly request: typeof fetch = fetch,
    private readonly timeoutMs = 8000,
  ) {}
  assertConfigured() {
    if (!this.key?.trim()) throw new ProviderUnavailable('unconfigured');
  }
  async route(input: NavigationRequest, caller?: AbortSignal): Promise<Record<string, unknown>> {
    this.assertConfigured();
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(this.timeoutMs),
      ...(caller ? [caller] : []),
    ]);
    const url = new URL(
      `https://maps.vietmap.vn/api/navigations/route/directions/v5/mapbox/driving-traffic/${input.coordinates}`,
    );
    url.search = input.query.toString();
    url.searchParams.set('apikey', this.key!);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      signal.throwIfAborted();
      const response = await this.request(url, { method: 'GET', redirect: 'error', signal });
      if (!response.ok || response.redirected) {
        controller.abort();
        throw new ProviderUnavailable(
          response.status === 429
            ? 'rate_limited'
            : response.status === 401
              ? 'credentials'
              : response.status === 403
                ? 'restricted_or_quota'
                : 'invalid_response',
        );
      }
      if (Number(response.headers.get('content-length')) > MAX_BYTES || !response.body)
        throw new ProviderUnavailable('invalid_response');
      reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) throw new ProviderUnavailable('invalid_response');
        chunks.push(value);
      }
      signal.throwIfAborted();
      const data: unknown = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
      );
      const serialized = JSON.stringify(data);
      if (
        serialized.includes(this.key!) ||
        /(?:apikey|access_token)[=]|maps\.vietmap\.vn\/api\/navigations/.test(serialized)
      )
        throw new ProviderUnavailable('invalid_response');
      return mapbox(data);
    } catch (error) {
      if (error instanceof ProviderUnavailable) throw error;
      throw new ProviderUnavailable(
        signal.aborted
          ? 'timeout'
          : error instanceof SyntaxError || (error instanceof TypeError && reader)
            ? 'invalid_response'
            : 'network',
      );
    } finally {
      controller.abort();
      await reader?.cancel().catch(() => undefined);
    }
  }
}
function object(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new ProviderUnavailable('invalid_response');
  return raw as Record<string, unknown>;
}
function list(raw: unknown, min: number, max: number): unknown[] {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max)
    throw new ProviderUnavailable('invalid_response');
  return raw;
}
function number(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0;
}
function text(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length <= 8192;
}
function position(raw: unknown): boolean {
  return (
    Array.isArray(raw) &&
    raw.length === 2 &&
    raw.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    Math.abs(raw[0] as number) <= 180 &&
    Math.abs(raw[1] as number) <= 90
  );
}
function requireValid(valid: boolean) {
  if (!valid) throw new ProviderUnavailable('invalid_response');
}
function polyline(raw: unknown, minPoints = 2) {
  requireValid(typeof raw === 'string' && raw.length <= 240000);
  const point = [0, 0];
  let components = 0;
  let value = 0;
  let shift = 0;
  for (const char of raw as string) {
    const chunk = char.charCodeAt(0) - 63;
    requireValid(chunk >= 0 && chunk <= 63 && shift <= 25);
    value += (chunk & 31) * 2 ** shift;
    if (chunk >= 32) {
      shift += 5;
      continue;
    }
    const axis = components++ % 2;
    point[axis] = point[axis]! + (value % 2 ? -Math.floor(value / 2) - 1 : Math.floor(value / 2));
    requireValid(Math.abs(point[axis]!) <= (axis === 0 ? 90 : 180) * 1000000);
    value = 0;
    shift = 0;
  }
  requireValid(
    shift === 0 && components % 2 === 0 && components >= minPoints * 2 && components <= 40000,
  );
}
function mapbox(raw: unknown): Record<string, unknown> {
  const data = object(raw);
  requireValid(data.code === 'Ok');
  for (const waypoint of list(data.waypoints, 2, 2))
    requireValid(position(object(waypoint).location));
  for (const item of list(data.routes, 1, 3)) {
    const route = object(item);
    requireValid(number(route.distance) && number(route.duration));
    polyline(route.geometry);
    for (const legItem of list(route.legs, 1, 1)) {
      const leg = object(legItem);
      requireValid(number(leg.distance) && number(leg.duration));
      for (const stepItem of list(leg.steps, 1, 2000)) {
        const step = object(stepItem);
        requireValid(number(step.distance) && number(step.duration));
        polyline(step.geometry, 1);
        const maneuver = object(step.maneuver);
        requireValid(text(maneuver.type) && position(maneuver.location));
        if (step.voiceInstructions !== undefined)
          for (const instruction of list(step.voiceInstructions, 0, 100)) {
            const voice = object(instruction);
            requireValid(
              number(voice.distanceAlongGeometry) &&
                text(voice.announcement) &&
                text(voice.ssmlAnnouncement),
            );
          }
        if (step.bannerInstructions !== undefined)
          for (const instruction of list(step.bannerInstructions, 0, 100)) {
            const banner = object(instruction);
            requireValid(number(banner.distanceAlongGeometry) && text(object(banner.primary).text));
          }
      }
    }
  }
  return data;
}
