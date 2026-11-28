import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Db } from '../db/db.module.js';
import { databaseId, DriverApiError } from './driver-auth.js';
import { resolveRoadDestination } from './road-discovery.js';
import type { Coordinate } from './vietmap.js';
import { navigationRequest, VietmapNavigation } from './vietmap-navigation.js';

export const NAVIGATION_BASE = '/api/driver/v1/navigation-sessions';
const LEASE_MS = 180000;
interface Lease {
  id: string;
  hash: Buffer;
  driver: string;
  vehicle: string;
  site: string;
  includeVinfastOnly: boolean;
  destination: Coordinate;
  until: number;
  abort: AbortController;
}
export class NavigationSessions {
  private readonly leases = new Map<string, Lease>();
  private readonly budgets = new Map<string, { until: number; count: number }>();
  private readonly active = new Map<string, number>();
  private inflight = 0;
  constructor(
    private readonly db: Db,
    private readonly provider: VietmapNavigation,
    private readonly now = Date.now,
  ) {}
  async create(driver: string, body: Record<string, unknown>) {
    if (
      Object.keys(body).some(
        (k) => !['vehicle_id', 'site_id', 'location_consent', 'include_vinfast_only'].includes(k),
      ) ||
      body.location_consent !== true ||
      typeof body.include_vinfast_only !== 'boolean'
    )
      throw new DriverApiError(400, 'invalid_input');
    const vehicle = databaseId(body.vehicle_id);
    const site = databaseId(body.site_id);
    this.provider.assertConfigured();
    this.sweep();
    const destination = await resolveRoadDestination(
      this.db,
      driver,
      vehicle,
      site,
      body.include_vinfast_only,
    );
    this.sweep();
    for (const lease of this.leases.values()) if (lease.driver === driver) this.revoke(lease);
    if (this.leases.size >= 512) throw new DriverApiError(429, 'navigation_busy');
    const token = randomBytes(32).toString('base64url');
    const lease: Lease = {
      id: randomUUID(),
      hash: digest(token),
      driver,
      vehicle,
      site,
      includeVinfastOnly: body.include_vinfast_only,
      destination,
      until: this.now() + LEASE_MS,
      abort: new AbortController(),
    };
    this.leases.set(lease.id, lease);
    return { ...this.response(lease), token };
  }
  async renew(driver: string, id: string) {
    this.sweep();
    const lease = this.leases.get(id);
    if (!lease || lease.driver !== driver) throw new DriverApiError(404, 'not_found');
    try {
      await this.eligible(lease);
      this.live(lease);
      lease.until = this.now() + LEASE_MS;
      return this.response(lease);
    } catch (error) {
      this.revoke(lease);
      throw error;
    }
  }
  cancel(driver: string, id: string) {
    this.sweep();
    const lease = this.leases.get(id);
    if (!lease) return;
    if (lease.driver !== driver) throw new DriverApiError(404, 'not_found');
    this.revoke(lease);
  }
  // A disabled owner fails ordinary Bearer auth before renewal reaches the service.
  async revokeIneligible(id: string) {
    const lease = this.leases.get(id);
    if (!lease) return;
    try {
      await this.eligible(lease);
    } catch {
      this.revoke(lease);
    }
  }
  async route(
    id: string,
    token: string,
    rawCoordinates: string,
    query: URLSearchParams,
    caller?: AbortSignal,
  ) {
    this.sweep();
    const lease = this.leases.get(id);
    if (!lease || !/^[A-Za-z0-9_-]{43}$/.test(token) || !timingSafeEqual(lease.hash, digest(token)))
      throw new DriverApiError(401, 'navigation_unauthorized');
    const input = navigationRequest(rawCoordinates, query, lease.destination);
    if (caller?.aborted) throw new DriverApiError(401, 'navigation_unauthorized');
    this.reserve(lease.driver);
    this.inflight++;
    this.active.set(lease.driver, (this.active.get(lease.driver) ?? 0) + 1);
    try {
      try {
        await this.eligible(lease);
      } catch (error) {
        this.revoke(lease);
        throw error;
      }
      this.live(lease);
      const signal = AbortSignal.any([
        lease.abort.signal,
        AbortSignal.timeout(Math.max(1, lease.until - this.now())),
        ...(caller ? [caller] : []),
      ]);
      signal.throwIfAborted();
      const result = await this.provider.route(input, signal);
      this.live(lease);
      signal.throwIfAborted();
      return result;
    } finally {
      this.inflight--;
      const active = (this.active.get(lease.driver) ?? 1) - 1;
      if (active) this.active.set(lease.driver, active);
      else this.active.delete(lease.driver);
    }
  }
  private async eligible(lease: Lease) {
    const point = await resolveRoadDestination(
      this.db,
      lease.driver,
      lease.vehicle,
      lease.site,
      lease.includeVinfastOnly,
    );
    if (
      point.latitude !== lease.destination.latitude ||
      point.longitude !== lease.destination.longitude
    )
      throw new DriverApiError(409, 'navigation_destination_changed');
  }
  private response(lease: Lease) {
    return {
      id: lease.id,
      destination: { ...lease.destination },
      expires_at: new Date(lease.until).toISOString(),
      renew_after_seconds: 60,
      proxy_base_url: `${NAVIGATION_BASE}/${lease.id}/sdk/route/`,
    };
  }
  private live(lease: Lease) {
    if (lease.until <= this.now() || this.leases.get(lease.id) !== lease) {
      this.revoke(lease);
      throw new DriverApiError(401, 'navigation_unauthorized');
    }
  }
  private revoke(lease: Lease) {
    if (this.leases.get(lease.id) === lease) this.leases.delete(lease.id);
    lease.abort.abort();
  }
  private sweep() {
    for (const lease of this.leases.values()) if (lease.until <= this.now()) this.revoke(lease);
  }
  private reserve(driver: string) {
    const now = this.now();
    for (const [key, budget] of this.budgets) if (budget.until <= now) this.budgets.delete(key);
    const personal = this.budgets.get(driver);
    const global = this.budgets.get('*');
    if (
      this.inflight >= 8 ||
      (this.active.get(driver) ?? 0) >= 1 ||
      this.budgets.size + Number(!personal) + Number(!global) > 1024
    )
      throw new DriverApiError(429, 'navigation_busy');
    if ((personal?.count ?? 0) >= 12 || (global?.count ?? 0) >= 120)
      throw new DriverApiError(429, 'navigation_rate_limited');
    this.budgets.set(driver, {
      until: personal?.until ?? now + 60000,
      count: (personal?.count ?? 0) + 1,
    });
    this.budgets.set('*', { until: global?.until ?? now + 60000, count: (global?.count ?? 0) + 1 });
  }
}
function digest(token: string) {
  return createHash('sha256').update(token).digest();
}
