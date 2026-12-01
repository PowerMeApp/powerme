import type { Db } from '../db/db.module.js';
import type { RoadEstimate, SearchStation } from '../sessions/station-search.js';
import { DriverApiError } from './driver-auth.js';
import { ProviderCache } from './provider-cache.js';
import { Coordinate, ProviderUnavailable, VietmapAdapter } from './vietmap.js';

const RANKING_DEADLINE_MS = 4000;
const RANKING_CONCURRENCY = 2;

export class RoadDiscovery {
  constructor(
    private readonly db: Db,
    private readonly provider: VietmapAdapter,
    private readonly cache = new ProviderCache(),
  ) {}

  async autocomplete(driver: string, vehicle: string, text: string, focus?: Coordinate) {
    await ownedRoadVehicle(this.db, driver, vehicle);
    return this.cache.run(driver, JSON.stringify(['autocomplete', text, focus]), () =>
      this.provider.autocomplete(text, focus),
    );
  }
  async place(driver: string, vehicle: string, ref: string) {
    await ownedRoadVehicle(this.db, driver, vehicle);
    return this.cache.run(driver, JSON.stringify(['place', ref]), () => this.provider.place(ref));
  }

  // Call only after the authenticated station query has released its transaction.
  async estimateStationRoads(
    driver: string,
    from: Coordinate,
    candidates: readonly SearchStation[],
    caller: AbortSignal,
    retryRoutes = false,
  ): Promise<(RoadEstimate | null)[] | undefined> {
    const started = Date.now();
    const signal = AbortSignal.any([
      caller,
      AbortSignal.timeout(retryRoutes ? 6000 : RANKING_DEADLINE_MS),
    ]);
    const roads: (RoadEstimate | null)[] = candidates.map(() => null);
    const failures: { site_id: string; reason: string; status?: number; duration_ms: number }[] =
      [];
    const completed: { site_id: string; duration_ms: number; cached: boolean }[] = [];
    let next = 0;
    const worker = async () => {
      while (!signal.aborted && next < candidates.length) {
        const index = next++;
        const station = candidates[index]!;
        const attempt = Date.now();
        try {
          const destination = {
            latitude: Number(station.latitude),
            longitude: Number(station.longitude),
          };
          if (
            station.latitude === null ||
            station.longitude === null ||
            !Number.isFinite(destination.latitude) ||
            !Number.isFinite(destination.longitude) ||
            Math.abs(destination.latitude) > 90 ||
            Math.abs(destination.longitude) > 180
          )
            throw new ProviderUnavailable('no_route');
          const { value, computed_at, cached } = await this.cache.run(
            driver,
            JSON.stringify(['ranking-road', station.site_id, from, destination]),
            () => this.provider.route(from, destination),
            signal,
            'ranking',
          );
          roads[index] = { ...value, computed_at };
          completed.push({ site_id: station.site_id, duration_ms: Date.now() - attempt, cached });
        } catch (error) {
          if (
            !(error instanceof ProviderUnavailable) &&
            !(error instanceof DriverApiError && error.status === 429)
          )
            throw error;
          failures.push({
            site_id: station.site_id,
            reason: caller.aborted
              ? 'cancelled'
              : error instanceof ProviderUnavailable
                ? error.reason
                : error.code,
            status: error instanceof ProviderUnavailable ? error.httpStatus : error.status,
            duration_ms: Date.now() - attempt,
          });
        }
      }
    };
    await Promise.all(Array.from({ length: RANKING_CONCURRENCY }, () => worker()));
    // Keep index association, including slots not attempted before the deadline.
    const succeeded = roads.filter((road) => road !== null).length;
    console.info(
      JSON.stringify({
        event: 'station_routing',
        candidates: candidates.length,
        succeeded,
        unavailable: candidates.length - succeeded,
        attempted: next,
        duration_ms: Date.now() - started,
        cancelled: caller.aborted,
        deadline_reached: signal.aborted && !caller.aborted,
        completed,
        failures,
        not_attempted_site_ids: candidates.slice(next).map((s) => s.site_id),
      }),
    );
    return caller.aborted ? undefined : roads;
  }

  async route(
    driver: string,
    vehicle: string,
    site: string,
    from: Coordinate,
    includeVinfastOnly: boolean,
    signal?: AbortSignal,
  ) {
    const destination = await resolveRoadDestination(
      this.db,
      driver,
      vehicle,
      site,
      includeVinfastOnly,
    );
    const result = await this.cache.run(
      driver,
      JSON.stringify(['road', site, from, destination]),
      () => this.provider.roadRoute(from, destination),
      signal,
    );
    return {
      site_id: site,
      ...result.value,
      computed_at: result.computed_at,
      cached: result.cached,
      quality: 'provider_estimate',
    };
  }
}

async function ownedRoadVehicle(db: Db, driver: string, vehicle: string) {
  const result = await db.$client.query(
    `SELECT v.id FROM vehicles v JOIN users u ON u.id=v.driver_id
       JOIN drivers d ON d.user_id=u.id WHERE v.id=$1 AND v.driver_id=$2 AND v.removed_at IS NULL
       AND u.role='driver' AND u.account_status='active'`,
    [vehicle, driver],
  );
  if (!result.rowCount) throw new DriverApiError(404, 'not_found');
}

export async function resolveRoadDestination(
  db: Db,
  driver: string,
  vehicle: string,
  site: string,
  includeVinfastOnly: boolean,
): Promise<Coordinate> {
  await ownedRoadVehicle(db, driver, vehicle);
  const destination = (
    await db.$client.query<Coordinate>(
      `SELECT st.latitude::float8,st.longitude::float8 FROM sites st
       JOIN operators o ON o.id=st.operator_id AND o.status='active'
       WHERE st.id=$1 AND EXISTS(SELECT 1 FROM charge_points cp
         JOIN connectors c ON c.charge_point_id=cp.id
         JOIN vehicles v ON v.id=$2 AND v.driver_id=$3 AND v.removed_at IS NULL
         JOIN vehicle_models m ON m.id=v.vehicle_model_id
         WHERE cp.site_id=st.id AND cp.lifecycle='in_service' AND m.connector_type=c.connector_type
         AND (NOT st.vinfast_only OR m.is_vinfast OR $4))`,
      [site, vehicle, driver, includeVinfastOnly],
    )
  ).rows[0];
  if (!destination) throw new DriverApiError(404, 'not_found');
  if (destination.latitude === null || destination.longitude === null)
    throw new DriverApiError(503, 'station_location_unavailable');
  if (
    !Number.isFinite(destination.latitude) ||
    !Number.isFinite(destination.longitude) ||
    Math.abs(destination.latitude) > 90 ||
    Math.abs(destination.longitude) > 180
  )
    throw new DriverApiError(503, 'station_location_unavailable');
  return destination;
}
