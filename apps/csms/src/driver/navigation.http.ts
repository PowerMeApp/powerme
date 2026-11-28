import type { IncomingMessage } from 'node:http';
import { DriverApiError } from './driver-auth.js';
import { NAVIGATION_BASE, NavigationSessions } from './navigation-sessions.js';

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const SDK = new RegExp(
  `^${NAVIGATION_BASE}/(${ID})/sdk/route/directions/v5/mapbox/driving-traffic/([^/]+)$`,
);
const OWNER = new RegExp(`^${NAVIGATION_BASE}/(${ID})(/renew)?$`);
export function navigationOwner(path: string) {
  return OWNER.exec(path);
}
export function navigationAllow(path: string): string | undefined {
  if (path === NAVIGATION_BASE || OWNER.exec(path)?.[2]) return 'POST, OPTIONS';
  if (OWNER.test(path)) return 'DELETE, OPTIONS';
  if (isNavigationSdk(path)) return 'GET, OPTIONS';
  return undefined;
}
export function isNavigationSdk(path: string) {
  return (
    path.startsWith(`${NAVIGATION_BASE}/`) &&
    /^\/[^/]+\/sdk(?:\/|$)/.test(path.slice(NAVIGATION_BASE.length))
  );
}
export function navigationNoBody(req: IncomingMessage) {
  if (
    req.headers['transfer-encoding'] !== undefined ||
    (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0')
  )
    throw new DriverApiError(400, 'invalid_input');
}
export async function navigationSdk(
  req: IncomingMessage,
  url: URL,
  sessions: NavigationSessions,
  signal: AbortSignal,
) {
  const match = SDK.exec(url.pathname);
  if (!match) throw new DriverApiError(404, 'not_found');
  if (req.method !== 'GET') throw new DriverApiError(405, 'method_not_allowed');
  navigationNoBody(req);
  const count = req.rawHeaders.filter(
    (name, i) => i % 2 === 0 && name.toLowerCase() === 'x-powerme-navigation',
  ).length;
  const token = req.headers['x-powerme-navigation'];
  if (count !== 1 || typeof token !== 'string')
    throw new DriverApiError(401, 'navigation_unauthorized');
  let coordinates: string;
  try {
    coordinates = decodeURIComponent(match[2]!);
  } catch {
    throw new DriverApiError(400, 'invalid_input');
  }
  return sessions.route(match[1]!, token, coordinates, url.searchParams, signal);
}
