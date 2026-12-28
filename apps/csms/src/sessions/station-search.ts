import {
  freshConnectorStatus,
  matchingVehicleConnector,
  operativeConnector,
  activeSite,
  inServiceChargePoint,
} from './availability.js';
import { arrivalForecast, chargeForecast } from './arrival-energy.js';
import { readTimeLeftBatch } from './time-left-batch.js';
import { stationCostVnd } from './station-cost.js';
import { chooseArrivalConnector } from './station-wait.js';
import type { TimeLeftEstimate } from './time-left.js';
import type { WaitAtArrival } from './station-wait.js';
import type { PoolClient } from 'pg';
import { ChargingError } from './charging-error.js';
import {
  type DriverTariffPreview,
  type TariffPreviewClock,
  currentTariffPriceSql,
  driverTariffPreviews,
} from './tariff-preview.js';
import { tariffScope } from './tariff-scope.js';
import {
  CHARGER_MODEL_COLUMNS,
  CHARGER_MODEL_JSON,
  type ChargerModel,
  type VehicleFit,
  vehicleFit,
  SPEC_CONFIDENCE_SQL,
  type SpecConfidence,
} from './vehicle-fit.js';
import {
  DEFAULT_SMART_SEARCH,
  EMPTY_SMART_FIELDS,
  SmartFields,
  SmartSearchConfig,
} from './smart-search.js';

export interface StationSearchInput {
  query?: string;
  latitude?: number;
  longitude?: number;
  radiusKm?: number;
  availability?: 'all' | 'available' | 'in_use' | 'freeing_soon' | 'unavailable' | 'offline';
  sort?: 'name' | 'distance' | 'smart' | 'price';
  chargingSpeed?: 'ultra_fast';
  socPercent?: number;
  targetSocPercent?: number;
  page?: number;
  pageSize?: number;
}
export type DriverConnectorStatus =
  'available' | 'in_use' | 'freeing_soon' | 'unavailable' | 'offline' | 'unknown';
export interface SearchConnector {
  time_left?: TimeLeftEstimate | null;
  wait_at_arrival?: WaitAtArrival | null;
  est_charge_min?: number | null;
  connector_id: string;
  connector_no: number;
  charge_point_id: string;
  display_code: string | null;
  connector_type: string;
  suspended: boolean;
  vehicle_kw?: string | null;
  max_power_kw: string | null;
  rated_power_kw: string | null;
  status: string;
  driver_status: DriverConnectorStatus;
  status_quality: 'fresh' | 'stale' | 'unknown';
  status_updated_at: string | null;
  last_message_at: string | null;
  is_online: boolean;
  online_changed_at: string | null;
  lifecycle: string;
  available_now: boolean;
  /** QA-17: thông số trụ theo danh mục; null = trụ khai model tự do. */
  charger_model: ChargerModel | null;
  /** QA-17: mức phù hợp với xe đang chọn (công suất thực tế = min(súng, xe)). */
  vehicle_fit: VehicleFit;
}
export interface SearchStation extends SmartFields {
  site_id: string;
  site_code: string;
  site_name: string;
  address: string | null;
  operator_id: string;
  operator_name: string;
  latitude: string | null;
  longitude: string | null;
  distance_m: number | null;
  road_estimate?: RoadEstimate;
  connectors: SearchConnector[];
  /** BE-50: biểu giá hôm nay của Operator; null = Operator chưa có biểu giá. */
  tariff: DriverTariffPreview | null;
}
export interface RoadEstimate {
  distance_m: number;
  duration_s: number;
  computed_at: string;
  congested_distance_m?: number;
}
export interface StationSearchResult {
  forecastVehiclePower?: ReadonlyMap<string, number | null>;
  route_coverage?: { candidates: number; succeeded: number; unavailable: number; partial: boolean };
  estimate: {
    soc_percent: number;
    est_range_km: number | null;
    assumptions: SmartSearchConfig;
    capacity_kwh?: number | null;
    rated_range_km?: number | null;
    vehicle_max_dc_kw?: number | null;
    target_soc_percent?: number;
  } | null;
  smart_unavailable_reason?: 'no_soc' | 'no_location' | 'missing_vehicle_specs';
  /** QA-24: mức tin cậy thông số mẫu xe đang chọn — mọi ước tính của trang dựa trên các số này. */
  vehicle_spec_confidence: SpecConfidence;
  items: SearchStation[];
  total: number;
  page: number;
  pageSize: number;
  ranking_source?: 'vietmap_route' | 'brief' | 'unavailable';
  selection_mode?: 'smart' | 'road_nearest';
  candidate_policy?: 'nearest_six_by_straight_line';
  nearest_unavailable_reason?:
    'no_location' | 'location_consent_required' | 'provider_unavailable' | 'no_candidates';
}

export type EstimateStationRoads = (
  candidates: readonly SearchStation[],
) => Promise<readonly (RoadEstimate | null)[] | undefined>;

export async function searchStations(
  c: PoolClient,
  driverId: number | string,
  vehicleId: number | string,
  input: StationSearchInput,
  staleAfterMs: number,
  offlineAfterMs: number,
  settings: SmartSearchConfig = DEFAULT_SMART_SEARCH,
  deferRanking = false,
): Promise<StationSearchResult> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ChargingError('invalid_search');
  // Old APKs send smart/target80 without SoC or route consent; keep ordinary discovery.
  if (input.sort === 'smart' && input.socPercent === undefined && !deferRanking)
    input = { ...input, sort: input.latitude === undefined ? 'name' : 'distance' };
  const {
    query = '',
    latitude,
    longitude,
    radiusKm,
    availability = 'all',
    chargingSpeed,
    sort = input.socPercent !== undefined && latitude !== undefined
      ? 'smart'
      : latitude === undefined
        ? 'name'
        : 'distance',
    page = 1,
    pageSize = input.sort === 'smart' && input.socPercent === undefined ? 3 : 20,
    socPercent,
  } = input;
  const targetSocPercent = socPercent === undefined ? undefined : input.targetSocPercent;
  const located = latitude !== undefined || longitude !== undefined;
  if (
    typeof query !== 'string' ||
    query.length > 120 ||
    /[\x00-\x1f\x7f]/.test(query) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100000 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100 ||
    !['all', 'available', 'in_use', 'freeing_soon', 'unavailable', 'offline'].includes(
      availability,
    ) ||
    !['name', 'distance', 'smart', 'price'].includes(sort) ||
    (chargingSpeed !== undefined && chargingSpeed !== 'ultra_fast') ||
    (targetSocPercent !== undefined &&
      (!Number.isFinite(targetSocPercent) ||
        targetSocPercent <= socPercent! ||
        targetSocPercent > 100)) ||
    (socPercent !== undefined &&
      (!Number.isFinite(socPercent) || socPercent < 0 || socPercent > 100)) ||
    (located &&
      (typeof latitude !== 'number' ||
        typeof longitude !== 'number' ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180)) ||
    (sort === 'distance' && !located) ||
    (radiusKm !== undefined &&
      (!located || !Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 20040))
  )
    throw new ChargingError('invalid_search');
  const vehicle = (
    await c.query(
      `SELECT m.id AS model_id,m.battery_capacity_kwh::float8,m.rated_range_km,m.max_dc_kw::float8,
        ${SPEC_CONFIDENCE_SQL} AS spec_confidence FROM vehicles v
    JOIN vehicle_models m ON m.id=v.vehicle_model_id WHERE v.id=$1 AND v.driver_id=$2 AND v.removed_at IS NULL`,
      [vehicleId, driverId],
    )
  ).rows[0];
  if (!vehicle) throw new ChargingError('not_found');
  const reason =
    socPercent === undefined
      ? 'no_soc'
      : !located
        ? 'no_location'
        : !(
              Number.isFinite(vehicle.battery_capacity_kwh) &&
              vehicle.battery_capacity_kwh > 0 &&
              Number.isFinite(vehicle.rated_range_km) &&
              vehicle.rated_range_km > 0
            )
          ? 'missing_vehicle_specs'
          : undefined;
  const estimate =
    socPercent === undefined || !located
      ? null
      : {
          soc_percent: socPercent!,
          est_range_km: reason
            ? null
            : ((vehicle.rated_range_km * socPercent!) / 100) * settings.range_factor,
          assumptions: { ...settings },
          capacity_kwh: vehicle.battery_capacity_kwh,
          rated_range_km: vehicle.rated_range_km,
          vehicle_max_dc_kw: vehicle.max_dc_kw,
          target_soc_percent: targetSocPercent,
        };
  const roadNearest = sort === 'smart' && socPercent === undefined;
  const smart = sort === 'smart' && socPercent !== undefined;
  const effectiveSort = sort === 'smart' ? (located ? 'distance' : 'name') : sort;
  const radius = radiusKm ?? null;
  // Materialize status filters once. Otherwise OFFSET 0 keeps the indexed per-site probe
  // local so EXISTS can stop as soon as one fresh connector qualifies.
  const filterStatus = availability !== 'all';
  // Count matching sites first. Only the page (six road candidates) needs connector JSON.
  const row = (
    await c.query<{
      items: (SearchStation & { max_tariff_vnd: string | null })[];
      total: number;
      tariff_clock: TariffPreviewClock;
    }>(
      `
    WITH open_connectors AS MATERIALIZED (
      SELECT i.connector_id FROM driver_charge_intents i WHERE i.connector_released_at IS NULL
        AND i.state NOT IN ('rejected','settled','released')
      UNION ALL
      SELECT s.connector_id FROM sessions s WHERE s.received_stopped_at IS NULL
        AND s.status IN ('pending','active','paused','stopping','orphaned')
    ), base AS (
      SELECT cp.site_id,c.id AS connector_id,c.connector_no,c.connector_type,
        c.max_power_kw,cp.rated_power_kw,vmct.max_kw AS vehicle_kw,
        NOT (${operativeConnector}) AS suspended,c.status,c.status_changed_at AS status_updated_at,cp.id AS charge_point_id,
        cp.display_code,cp.is_online,cp.online_changed_at,cp.last_message_at,cp.lifecycle,cp.model_id,
        CASE WHEN NOT cp.is_online OR cp.last_message_at IS NULL OR
          cp.last_message_at < now()-($8::bigint*interval '1 millisecond') THEN true ELSE false END AS offline,
        CASE WHEN c.status_changed_at IS NULL THEN 'unknown'
          WHEN ${freshConnectorStatus('$7')} THEN 'fresh' ELSE 'stale' END AS status_quality,
        (c.id IN (SELECT connector_id FROM open_connectors)) IS TRUE OR
        EXISTS(SELECT 1 FROM sessions s WHERE s.connector_id=c.id AND s.received_stopped_at>c.status_changed_at)
          AS occupied
      FROM charge_points cp
      ${
        filterStatus
          ? 'JOIN connectors c ON c.charge_point_id=cp.id'
          : 'CROSS JOIN LATERAL (SELECT * FROM connectors WHERE charge_point_id=cp.id OFFSET 0) c'
      }
      JOIN vehicle_model_connector_types vmct ON ${matchingVehicleConnector('$1')}
      WHERE ${inServiceChargePoint}
        -- A CP total alone cannot establish the capacity of an unrated physical gun.
        AND (NOT $15::boolean OR (c.connector_type<>'type2' AND c.max_power_kw>=150
          AND (cp.rated_power_kw IS NULL OR cp.rated_power_kw>=150)))
        -- WF-04/AD-7: an open FaultEvent hides its connector; a whole-charge-point one (connector_id
        -- NULL, e.g. Offline) hides all of them. Driver-report events hide too (STM-6 Fig 14, AD-7).
        AND (NOT (${operativeConnector}) OR NOT EXISTS(SELECT 1 FROM fault_events f WHERE f.charge_point_id=cp.id
          AND (f.connector_id=c.id OR f.connector_id IS NULL)
          AND f.status<>'resolved'))
    ), classified AS ${filterStatus ? 'MATERIALIZED' : 'NOT MATERIALIZED'} (
      SELECT site_id,connector_id,connector_no,connector_type,max_power_kw,rated_power_kw,vehicle_kw,suspended,status,
        status_updated_at,charge_point_id,display_code,is_online,online_changed_at,last_message_at,lifecycle,model_id,status_quality,
        CASE WHEN suspended THEN 'unavailable' WHEN offline THEN 'offline'
        WHEN status='Available' AND (status_quality<>'fresh' OR occupied) THEN 'unknown'
        WHEN status='Available' THEN 'available'
        WHEN status IN ('Preparing','Charging','SuspendedEV','SuspendedEVSE') THEN 'in_use'
        WHEN status='Finishing' THEN 'freeing_soon' ELSE 'unavailable' END AS driver_status
      FROM base
    ), filtered AS NOT MATERIALIZED (
      SELECT * FROM classified WHERE NOT $15::boolean OR $5='all' OR driver_status=$5
    ), eligible_sites AS (
      SELECT st.id AS site_id,st.site_code,st.site_name,st.address,st.latitude,st.longitude,
        o.id AS operator_id,o.legal_name AS operator_name,
        CASE WHEN $3::double precision IS NULL OR latitude IS NULL OR longitude IS NULL THEN NULL ELSE
          round((6371000*2*asin(sqrt(least(1.0,greatest(0.0,
            power(sin(radians(latitude::double precision-$3)/2),2)+
            cos(radians($3))*cos(radians(latitude::double precision))*
            power(sin(radians(longitude::double precision-$4)/2),2))))))::numeric)::double precision END AS distance_m
      FROM sites st JOIN operators o ON o.id=st.operator_id AND o.status='active'
      WHERE ${activeSite}
        -- A display code and the requested status may match different connectors at the same site.
        AND ($2='' OR st.id IN (SELECT f.site_id FROM filtered f JOIN sites s ON s.id=f.site_id
          WHERE strpos(powerme_search_text(concat_ws(' ',s.site_code,s.site_name,s.address,f.display_code)),$2)>0))
        -- Smart matching below already proves connector existence unless fallback or a status filter needs it here.
        AND (($14::boolean AND NOT $12::boolean AND $5='all') OR st.id IN (
          SELECT site_id FROM filtered WHERE $5='all' OR driver_status=$5))
    ), matched AS (
      SELECT * FROM eligible_sites g WHERE ($6::double precision IS NULL OR distance_m<=$6*1000)
        AND (NOT $14::boolean OR (distance_m IS NOT NULL AND EXISTS(
          SELECT 1 FROM filtered f WHERE f.site_id=g.site_id AND f.status_quality='fresh'
            AND f.is_online AND f.driver_status IN ('available','in_use','freeing_soon')${filterStatus ? '' : ' OFFSET 0'})))
    ), selected AS (
      SELECT * FROM matched
      UNION ALL
      (SELECT * FROM eligible_sites WHERE $12::boolean AND NOT EXISTS(SELECT 1 FROM matched)
        AND distance_m IS NOT NULL ORDER BY
          EXISTS(SELECT 1 FROM filtered f WHERE f.site_id=eligible_sites.site_id
            AND f.driver_status IN ('available','freeing_soon','in_use')
            AND coalesce(f.max_power_kw,f.rated_power_kw)>0) DESC,
          distance_m,site_id LIMIT $13)
    ), priced AS (
      SELECT selected.*,${sort === 'price' ? currentTariffPriceSql('selected.site_id', 'selected.operator_id') : 'NULL::numeric'} AS current_price
      FROM selected
    ), page_sites AS (
      SELECT * FROM priced ORDER BY
        CASE WHEN $9='price' THEN current_price END ASC NULLS LAST,
        CASE WHEN $9='price' THEN site_id END ASC,
        CASE WHEN $9='distance' THEN distance_m END ASC NULLS LAST,
        CASE WHEN $14 THEN site_id END,
        CASE WHEN NOT $14 THEN powerme_search_text(site_name) END COLLATE "C",site_id LIMIT $10 OFFSET $11
    ), page_connectors AS MATERIALIZED (
      SELECT f.*,${CHARGER_MODEL_COLUMNS}
      FROM page_sites p JOIN filtered f USING (site_id)
      LEFT JOIN charge_point_models pm ON pm.id=f.model_id
    ), payload AS (
      SELECT site_id,
        jsonb_agg(jsonb_build_object('connector_id',connector_id::text,'connector_no',connector_no,
          'suspended',suspended,'vehicle_kw',vehicle_kw::text,'charge_point_id',charge_point_id::text,'display_code',display_code,'connector_type',connector_type,
          'max_power_kw',max_power_kw::text,'rated_power_kw',rated_power_kw::text,'status',status,'driver_status',driver_status,
          'status_quality',status_quality,'status_updated_at',status_updated_at,'last_message_at',last_message_at,
          'is_online',is_online,'online_changed_at',online_changed_at,'lifecycle',lifecycle,
          'available_now',driver_status='available','charger_model',${CHARGER_MODEL_JSON})
          ORDER BY charge_point_id,connector_no) AS connectors
      FROM page_connectors GROUP BY site_id
    ), page AS (
      SELECT * FROM page_sites JOIN payload USING (site_id)
    )
    SELECT (SELECT count(*)::integer FROM selected) AS total,
      jsonb_build_object('today',to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM-DD'),
        'now_time',to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','HH24:MI:SS')) AS tariff_clock,
      coalesce((SELECT jsonb_agg(jsonb_build_object('site_id',site_id::text,'site_code',site_code,
        'site_name',site_name,'address',address,'operator_id',operator_id::text,'operator_name',operator_name,
        'latitude',latitude::text,'longitude',longitude::text,
        'distance_m',distance_m,'connectors',connectors,
        'max_tariff_vnd',(SELECT max(t.price_per_kwh_vnd)::text FROM tariff_periods t
          WHERE t.operator_id=page.operator_id AND ${tariffScope('page.site_id')})) ORDER BY
          CASE WHEN $9='price' THEN current_price END ASC NULLS LAST,
          CASE WHEN $9='price' THEN site_id END ASC,
          CASE WHEN $9='distance' THEN distance_m END ASC NULLS LAST,
          CASE WHEN $14 THEN site_id END,
          CASE WHEN NOT $14 THEN powerme_search_text(site_name) END COLLATE "C",site_id) FROM page),'[]'::jsonb) AS items
    `,
      [
        vehicle.model_id,
        query
          .trim()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[đĐ]/g, 'd')
          .toLowerCase(),
        latitude ?? null,
        longitude ?? null,
        availability,
        radius,
        staleAfterMs,
        offlineAfterMs,
        effectiveSort,
        smart || roadNearest ? ROAD_CANDIDATE_LIMIT : pageSize,
        smart || roadNearest ? 0 : (page - 1) * pageSize,
        false,
        settings.fallback_limit,
        smart || roadNearest,
        chargingSpeed === 'ultra_fast',
      ],
    )
  ).rows[0]!;
  // BE-50: biểu giá hôm nay theo Operator (một truy vấn cho cả trang), cùng nguồn với max_tariff_vnd.
  const tariffs = await driverTariffPreviews(
    c,
    row.items.map((s) => s.site_id),
    row.tariff_clock,
  );
  const timeLeft =
    smart || availability === 'freeing_soon'
      ? await readTimeLeftBatch(
          c,
          row.items.flatMap((st) => st.connectors.map((c) => c.connector_id)),
          staleAfterMs,
        )
      : new Map<string, TimeLeftEstimate>();
  const forecastVehiclePower = new Map<string, number | null>();
  const items = row.items.map(({ max_tariff_vnd: _maxTariff, ...rest }) => {
    for (const connector of rest.connectors) {
      connector.vehicle_fit = vehicleFit(
        connector.max_power_kw ?? connector.rated_power_kw,
        connector.vehicle_kw,
      );
      if (sort === 'smart') {
        // An unknown DC limit keeps the ETA unknown. AC can use the charger's rating.
        forecastVehiclePower.set(
          connector.connector_id,
          connector.vehicle_kw == null && connector.connector_type !== 'type2'
            ? null
            : connector.vehicle_fit.effective_kw,
        );
      }
      delete connector.vehicle_kw;
      connector.time_left = timeLeft.get(connector.connector_id) ?? null;
      connector.wait_at_arrival = null;
      connector.est_charge_min = null;
    }
    const station = {
      ...rest,
      tariff: tariffs.get(String(rest.site_id)) ?? null,
      ...EMPTY_SMART_FIELDS,
    };
    return station;
  });
  const result: StationSearchResult = {
    forecastVehiclePower,
    items,
    total: row.total,
    page,
    pageSize,
    estimate,
    vehicle_spec_confidence: vehicle.spec_confidence,
    ...(sort === 'smart'
      ? {
          ranking_source: 'unavailable' as const,
          selection_mode: roadNearest ? ('road_nearest' as const) : ('smart' as const),
        }
      : {}),
    ...(sort === 'smart'
      ? {
          candidate_policy: 'nearest_six_by_straight_line' as const,
          ...(!located ? { nearest_unavailable_reason: 'no_location' as const } : {}),
        }
      : {}),
    ...(reason ? { smart_unavailable_reason: reason } : {}),
  };
  return deferRanking ? result : rankStationResults(result);
}

const ROAD_CANDIDATE_LIMIT = 6;
const reachOrder = { ok: 0, tight: 1, risky: 2, unknown: 3, unreachable: 4 };

export async function rankStationResults(
  result: StationSearchResult,
  estimateRoads?: EstimateStationRoads,
): Promise<StationSearchResult> {
  const { estimate, page, pageSize } = result;
  if (result.selection_mode === 'road_nearest') {
    const unavailable = (
      reason: StationSearchResult['nearest_unavailable_reason'],
    ): StationSearchResult => ({
      ...result,
      items: [],
      total: 0,
      ranking_source: 'unavailable',
      nearest_unavailable_reason: reason,
    });
    if (result.nearest_unavailable_reason) return unavailable(result.nearest_unavailable_reason);
    if (!estimateRoads) return unavailable('location_consent_required');
    const candidates = result.items
      .filter((s) => s.distance_m !== null)
      .sort((a, b) => a.distance_m! - b.distance_m! || compareIds(a.site_id, b.site_id))
      .slice(0, ROAD_CANDIDATE_LIMIT);
    if (!candidates.length)
      return {
        ...unavailable('no_candidates'),
        route_coverage: routeCoverage(candidates, undefined),
      };
    const roads = await estimateRoads(candidates);
    const coverage = routeCoverage(candidates, roads);
    if (!coverage.succeeded)
      return { ...unavailable('provider_unavailable'), route_coverage: coverage };
    const ranked = candidates.flatMap((station, index) =>
      validRoad(roads?.[index]) ? [{ ...station, road_estimate: roads![index]! }] : [],
    );
    ranked.sort(
      (a, b) =>
        a.road_estimate.distance_m - b.road_estimate.distance_m ||
        a.road_estimate.duration_s - b.road_estimate.duration_s ||
        compareIds(a.site_id, b.site_id),
    );
    return {
      ...result,
      ranking_source: 'vietmap_route',
      route_coverage: coverage,
      nearest_unavailable_reason: undefined,
      total: ranked.length,
      items: ranked.slice((page - 1) * pageSize, page * pageSize),
    };
  }
  if (result.selection_mode !== 'smart') return result;
  const forecastPower = (connector: SearchConnector) =>
    result.forecastVehiclePower
      ? (result.forecastVehiclePower.get(connector.connector_id) ?? null)
      : (estimate?.vehicle_max_dc_kw ?? null);
  const candidates = result.items
    .filter(
      (s) =>
        s.distance_m !== null &&
        s.connectors.some(
          (c) =>
            c.is_online &&
            c.status_quality === 'fresh' &&
            ['available', 'in_use', 'freeing_soon'].includes(c.driver_status),
        ),
    )
    .sort((a, b) => a.distance_m! - b.distance_m! || compareIds(a.site_id, b.site_id))
    .slice(0, ROAD_CANDIDATE_LIMIT);
  const roads = estimateRoads && candidates.length ? await estimateRoads(candidates) : undefined;
  const coverage = routeCoverage(candidates, roads);
  const usable = coverage.succeeded > 0;
  const items = candidates
    .map((s, i): SearchStation | undefined => {
      const road = validRoad(roads?.[i]) ? roads![i]! : undefined;
      if (!road) return undefined;
      const cfg = estimate?.assumptions ?? DEFAULT_SMART_SEARCH;
      const forecast = arrivalForecast(
        estimate?.soc_percent ?? NaN,
        road?.distance_m ?? null,
        estimate?.capacity_kwh ?? null,
        estimate?.rated_range_km ?? null,
        cfg,
      );
      const target = estimate?.target_soc_percent;
      for (const c of s.connectors)
        c.est_charge_min = chargeForecast(
          target,
          forecast.arrival_soc_percent,
          estimate?.capacity_kwh ?? null,
          Number(c.max_power_kw ?? c.rated_power_kw) || null,
          forecastPower(c),
          cfg,
        ).minutes;
      const drive = road ? road.duration_s / 60 : null;
      const best =
        drive === null
          ? undefined
          : chooseArrivalConnector(
              s.connectors,
              drive,
              cfg,
              road!.computed_at,
              target !== undefined,
            );
      const charge = chargeForecast(
        target,
        forecast.arrival_soc_percent,
        estimate?.capacity_kwh ?? null,
        best ? Number(best.max_power_kw ?? best.rated_power_kw) || null : null,
        best ? forecastPower(best) : null,
        cfg,
      );
      const wait = best?.wait_at_arrival?.max_minutes ?? null;
      return {
        ...s,
        road_estimate: road,
        reach: forecast.reach,
        arrival_forecast: forecast,
        charge_forecast: charge,
        best_connector_id: best?.connector_id ?? null,
        est_drive_min: drive,
        est_wait_min: wait,
        wait_at_arrival: best?.wait_at_arrival ?? null,
        time_left: best?.time_left ?? null,
        est_energy_kwh: charge.metered_need_kwh,
        est_cost_vnd_max:
          charge.metered_need_kwh === null
            ? null
            : stationCostVnd(estimate, road.distance_m, s.tariff?.max_price_per_kwh_vnd),
        est_charge_min: charge.minutes,
        est_total_min:
          drive !== null && wait !== null && (target === undefined || charge.minutes !== null)
            ? drive + wait + (target === undefined ? 0 : charge.minutes!)
            : null,
      };
    })
    .filter((s): s is SearchStation => s !== undefined && s.reach !== 'unreachable');
  items.sort((a, b) =>
    compareRank(
      a,
      b,
      usable && items.every((s) => s.road_estimate?.congested_distance_m !== undefined),
    ),
  );
  return {
    ...result,
    ranking_source: usable ? 'vietmap_route' : 'unavailable',
    route_coverage: coverage,
    nearest_unavailable_reason: !candidates.length
      ? 'no_candidates'
      : !estimateRoads
        ? 'location_consent_required'
        : !usable
          ? 'provider_unavailable'
          : undefined,
    total: items.length,
    items: items.slice((page - 1) * pageSize, page * pageSize),
  };
}

function compareRank(a: SearchStation, b: SearchStation, compareTraffic = false): number {
  return (
    (a.reach === null ? 3 : reachOrder[a.reach]) - (b.reach === null ? 3 : reachOrder[b.reach]) ||
    compareNullable(a.est_total_min, b.est_total_min) ||
    (compareTraffic
      ? compareNullable(
          a.road_estimate?.congested_distance_m ?? null,
          b.road_estimate?.congested_distance_m ?? null,
        )
      : 0) ||
    compareNullable(
      a.road_estimate?.distance_m ?? a.distance_m,
      b.road_estimate?.distance_m ?? b.distance_m,
    ) ||
    compareIds(a.site_id, b.site_id)
  );
}

function compareNullable(a: number | null, b: number | null): number {
  return a === null ? (b === null ? 0 : 1) : b === null ? -1 : a - b;
}
function compareIds(a: string, b: string): number {
  return BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0;
}

function validRoad(road: RoadEstimate | null | undefined): road is RoadEstimate {
  return (
    !!road &&
    Number.isFinite(road.distance_m) &&
    road.distance_m >= 0 &&
    Number.isFinite(road.duration_s) &&
    road.duration_s >= 0 &&
    Number.isFinite(Date.parse(road.computed_at))
  );
}
function routeCoverage(
  candidates: readonly SearchStation[],
  roads: readonly (RoadEstimate | null)[] | undefined,
) {
  const succeeded = candidates.reduce((n, _, i) => n + Number(validRoad(roads?.[i])), 0);
  return {
    candidates: candidates.length,
    succeeded,
    unavailable: candidates.length - succeeded,
    partial: succeeded > 0 && succeeded < candidates.length,
  };
}
