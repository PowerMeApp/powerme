import { isConnectorNo } from '../stations/connector-policy.js';
import type { ReservationCollection } from '../sessions/reservation-collections.js';
import { NavigationSessions, NAVIGATION_BASE } from './navigation-sessions.js';
import { VietmapNavigation } from './vietmap-navigation.js';
import {
  isNavigationSdk,
  navigationAllow,
  navigationNoBody,
  navigationOwner,
  navigationSdk,
} from './navigation.http.js';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { invoiceLinkKey } from '../billing/e-invoice-link.js';
import type { EInvoiceService } from '../billing/e-invoice.service.js';
import type { LoyaltyService } from '../billing/loyalty.service.js';
import type { TopUpService } from '../billing/top-up.service.js';
import type { Db } from '../db/db.module.js';
import type { DriverChargingService } from '../sessions/driver-charging.service.js';
import { ChargingError } from '../sessions/charging-error.js';
import { availableConnector } from '../sessions/availability.js';
import type { EstimateStationRoads, StationSearchInput } from '../sessions/station-search.js';
import { normalizeEmail, DriverAccounts, DriverRateLimited } from './driver-account.js';
import {
  authenticateDriverSession,
  databaseId,
  type DriverPrincipal,
  DriverApiConfig,
  DriverApiError,
  driverClientIp,
} from './driver-auth.js';
import {
  chargeRouteMethod,
  chargingErrorStatus,
  handleChargeRoute,
  isChargePath,
} from './charges.http.js';
import { handleRoad, isRoadPath } from './road.http.js';
import {
  handleVehicleRoute,
  isVehiclePath,
  VEHICLE_JSON,
  vehicleRouteAllow,
} from './vehicles.http.js';
import { handleTopUpRoute, isTopUpPath, topUpRouteMethod } from './top-ups.http.js';
import {
  handleInvoiceFile,
  invoicePublicOrigin,
  isInvoiceFilePath,
} from './e-invoice-file.http.js';
import { handleLoyaltyRoute, isLoyaltyPath } from './loyalty.http.js';
import {
  CLOSE_PATH,
  handleAccountClosureRoute,
  isAccountClosurePath,
} from './account-closure.http.js';
import { handlePushDeviceRoute, PUSH_DEVICE_ALLOW, PUSH_DEVICE_PATH } from './push-device.http.js';
import { PROMOTIONS_PATH, runningPromotions } from './promotions.http.js';
import {
  handleSubscriptionRoute,
  isSubscriptionPath,
  subscriptionRouteMethod,
} from './subscriptions.http.js';
import type { SubscriptionService } from '../subscriptions/subscription.service.js';
import type { AccountClosureService } from '../billing/account-closure.service.js';
import { RoadDiscovery } from './road-discovery.js';
import { ProviderUnavailable, VietmapAdapter } from './vietmap.js';
import { DriverReportError, type DriverReportResult } from '../stations/faults/fault.service.js';

/** FE-17 (UC-CHG-05): what the fault-report route needs from FaultService. */
export interface DriverFaultReports {
  reportFromDriver(
    driverId: number,
    connectorId: number,
    description: string,
  ): Promise<DriverReportResult>;
}

/**
 * Service tuỳ chọn của listener, truyền theo tên (T149) thay cho tham số vị trí. Thiếu service nào
 * thì route của nó trả 503 riêng.
 */
export interface DriverServices {
  navigation?: NavigationSessions;
  /** T32 Phần 5: route top-up; không có → 503 payment_unconfigured. */
  topUps?: TopUpService;
  /** FE-17: báo lỗi súng; không có → 503 faults_unavailable. */
  faults?: DriverFaultReports;
  /** T149: điểm thưởng; không có → 503 loyalty_unavailable. */
  loyalty?: LoyaltyService;
  /**
   * T32 Phần 14: tài xế xem hoá đơn PDF (`invoice` của GET top-up, `invoice-link`, route file);
   * không có → không có `invoice`, hai route kia 503.
   */
  eInvoices?: EInvoiceService;
  /** T162: đóng tài khoản (`/me/account/close-preview`, `/me/account/close`); không có → 503. */
  accountClosure?: AccountClosureService;
  /** T259: gói thành viên; không có → 503 subscriptions_unavailable. */
  subscriptions?: SubscriptionService;
}

const FAULT_REPORT_PATH = /^\/api\/driver\/v1\/connectors\/([^/]+)\/fault-reports$/;
const REPORT_ERROR_STATUS = { invalid_description: 400, not_found: 404, duplicate_report: 409 };

const BASE = '/api/driver/v1';
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
/** BE-21/BE-22: body JSON của /auth/* và POST /charges tối đa 16 KiB (refresh token ≤ 8192 ký tự, form đăng ký). */
const AUTH_BODY_LIMIT = 16 * 1024;
// BE-49: logout = đăng xuất THIẾT BỊ NÀY (thu hồi refresh token đó, migration 0033).
const AUTH_ROUTES = ['registration-otp', 'register', 'login', 'refresh', 'logout'] as const;
/**
 * BE-49 (UC-ACC-02, màn 13): hồ sơ có email / số điện thoại tách khỏi `GET /me` — `/me` là bootstrap
 * app gọi thường xuyên và cố ý không trả trường riêng tư (test MB03 driver-smart).
 */
const PROFILE_PATH = `${BASE}/me/profile`;
/** BE-49: đăng xuất MỌI thiết bị (Cài đặt → Bảo mật), cần access token; tăng users.token_version. */
const LOGOUT_ALL_PATH = `${BASE}/me/logout-all`;

export function createDriverListener(
  db: Db,
  service: DriverChargingService,
  config: DriverApiConfig,
  road = new RoadDiscovery(db, new VietmapAdapter(config.searchKey), undefined),
  accounts = new DriverAccounts(db, config),
  {
    topUps,
    faults,
    loyalty,
    eInvoices,
    accountClosure,
    subscriptions,
    navigation = new NavigationSessions(db, new VietmapNavigation(config.searchKey)),
  }: DriverServices = {},
): RequestListener {
  // T32 Phần 14: khoá ký link xem hoá đơn, dẫn xuất từ khoá JWT (không cần biến môi trường mới).
  const linkKey = config.secret ? invoiceLinkKey(config.secret) : undefined;
  return (req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent)
        send(res, 500, { error: 'internal_error', detail: 'Lỗi nội bộ của CSMS' });
      else res.end();
    });
  };
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    const allowed = !origin || LOCAL_ORIGIN.test(origin) || config.allowedOrigins?.includes(origin);
    if (origin && allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    try {
      if (!allowed) throw new DriverApiError(403, 'forbidden_origin');
      const authMatch = /^\/api\/driver\/v1\/auth\/([^/]*)$/.exec(
        new URL(req.url ?? '', 'http://driver.local').pathname,
      );
      if (authMatch) {
        await handleAuth(req, res, authMatch[1]!);
        return;
      }
      if (req.method === 'OPTIONS') {
        // BE-22 / T32 Phần 5: route POST của charges/sessions/top-ups cần thêm Content-Type và
        // Idempotency-Key.
        // BE-34: route xe ghi (POST/PATCH/DELETE) cần Content-Type, không dùng Idempotency-Key.
        // FE-17: POST báo lỗi súng là route ghi như charges.
        const preflightPath = new URL(req.url ?? '', 'http://driver.local').pathname;
        const write =
          chargeRouteMethod(preflightPath) === 'POST' ||
          topUpRouteMethod(preflightPath) === 'POST' ||
          subscriptionRouteMethod(preflightPath) === 'POST' ||
          FAULT_REPORT_PATH.test(preflightPath) ||
          preflightPath === LOGOUT_ALL_PATH ||
          preflightPath.startsWith(BASE + '/reservations') ||
          preflightPath === CLOSE_PATH;
        // BE-49: PATCH /me/profile cần Content-Type như route xe.
        // T271: PUT/DELETE thiết bị nhận push cần Content-Type.
        const vehicleAllow =
          preflightPath === PROFILE_PATH
            ? 'GET, PATCH, OPTIONS'
            : preflightPath === PUSH_DEVICE_PATH
              ? PUSH_DEVICE_ALLOW
              : vehicleRouteAllow(preflightPath);
        res.setHeader(
          'Access-Control-Allow-Methods',
          (preflightPath.startsWith(BASE + '/reservations') ? 'GET, POST, OPTIONS' : null) ??
            navigationAllow(preflightPath) ??
            vehicleAllow ??
            (write ? 'POST, OPTIONS' : 'GET, OPTIONS'),
        );
        const headers = config.devAuth ? 'Authorization, X-Driver-Id' : 'Authorization';
        res.setHeader(
          'Access-Control-Allow-Headers',
          navigationAllow(preflightPath)
            ? `${headers}, Content-Type, X-PowerMe-Navigation`
            : write
              ? `${headers}, Content-Type, Idempotency-Key`
              : vehicleAllow && vehicleAllow !== 'GET, OPTIONS'
                ? `${headers}, Content-Type`
                : headers,
        );
        res.writeHead(204);
        res.end();
        return;
      }
      const url = new URL(req.url ?? '', 'http://driver.local');
      if (isInvoiceFilePath(url.pathname)) {
        // T32 Phần 14: trình duyệt mở link, không có JWT; token HMAC 5 phút thay cho xác thực.
        const controller = new AbortController();
        const cancel = () => {
          if (!res.writableEnded) controller.abort();
        };
        res.once('close', cancel);
        if (res.destroyed) cancel();
        try {
          await handleInvoiceFile(req, res, url, { eInvoices, linkKey }, controller.signal);
        } finally {
          res.off('close', cancel);
        }
        return;
      }
      if (isNavigationSdk(url.pathname)) {
        res.setHeader('Allow', 'GET, OPTIONS');
        const controller = new AbortController();
        const cancel = () => {
          if (!res.writableEnded) controller.abort();
        };
        res.once('close', cancel);
        if (res.destroyed) cancel();
        try {
          send(res, 200, await navigationSdk(req, url, navigation, controller.signal));
        } finally {
          res.off('close', cancel);
        }
        return;
      }
      let driverId: string;
      let principal: DriverPrincipal;
      try {
        principal = await authenticateDriverSession(req, db, config);
        driverId = principal.driverId;
      } catch (error) {
        const owner = navigationOwner(url.pathname);
        if (req.method === 'POST' && owner?.[2]) await navigation.revokeIneligible(owner[1]!);
        throw error;
      }
      const booking =
        /^\/api\/driver\/v1\/reservations(?:\/([1-9]\d{0,9})(?:\/(cancel|events|actions|transactions|sessions|connectors))?)?$/.exec(
          url.pathname,
        );
      const preview = url.pathname === BASE + '/reservations/preview';
      if (booking || preview) {
        const no = booking?.[1] ?? null;
        if (no && Number(no) > 2147483647) throw new DriverApiError(400, 'invalid_input');
        if (no && booking?.[2] && booking[2] !== 'cancel') {
          if (req.method !== 'GET') throw new DriverApiError(405, 'method_not_allowed');
          if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0)
            throw new DriverApiError(400, 'invalid_input');
          send(
            res,
            200,
            await service.reservations.collection(
              driverId,
              no,
              booking[2] as ReservationCollection,
              url.searchParams,
            ),
          );
          return;
        }
        only(
          url.searchParams,
          req.method === 'GET' && !no
            ? ['status', 'site_id', 'vehicle_id', 'date_from', 'date_to', 'page', 'page_size']
            : [],
        );
        if (booking && req.method === 'GET' && !booking[2])
          send(
            res,
            200,
            await service.reservations.read(
              driverId,
              no,
              url.searchParams.get('status'),
              url.searchParams,
            ),
          );
        else if (req.method === 'POST' && !no) {
          const body = await readJsonObject(req, res);
          const vehicle = databaseId(body.vehicle_id);
          const connector = databaseId(body.connector_id);
          const { latitude, longitude } = body;
          if (body.location_consent !== true)
            throw new DriverApiError(400, 'location_consent_required');
          if (
            typeof latitude !== 'number' ||
            typeof longitude !== 'number' ||
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            Math.abs(latitude) > 90 ||
            Math.abs(longitude) > 180
          )
            throw new DriverApiError(400, 'origin_coordinates_required');
          const result = await db.$client.query(
            `SELECT cp.site_id, (${availableConnector}) AS available
             FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
             LEFT JOIN sites st ON st.id=cp.site_id WHERE c.id=$1`,
            [connector],
          );
          if (!result.rows[0]) throw new DriverApiError(404, 'not_found');
          if (!result.rows[0].available) throw new DriverApiError(409, 'connector_unavailable');
          const site = String(result.rows[0].site_id);
          const route = await road.route(driverId, vehicle, site, { latitude, longitude });
          if (preview) send(res, 200, await service.reservations.quote(site, route.duration_s));
          else {
            const booking = await service.reservations.create(
              driverId,
              connector,
              vehicle,
              site,
              route.duration_s,
            );
            send(res, booking.outcome === 'accepted' ? 201 : 202, booking);
          }
        } else if (req.method === 'POST' && no && booking?.[2])
          send(res, 202, await service.reservations.cancel(driverId, no));
        else throw new DriverApiError(405, 'method_not_allowed');
        return;
      }
      const owner = navigationOwner(url.pathname);
      if (url.pathname === NAVIGATION_BASE || owner) {
        const allowed = navigationAllow(url.pathname)!;
        res.setHeader('Allow', allowed);
        if (req.method !== allowed.split(',')[0])
          throw new DriverApiError(405, 'method_not_allowed');
        if (url.search) throw new DriverApiError(400, 'invalid_input');
        if (url.pathname === NAVIGATION_BASE)
          send(res, 201, await navigation.create(driverId, await readJsonObject(req, res)));
        else {
          navigationNoBody(req);
          if (owner![2]) send(res, 200, await navigation.renew(driverId, owner![1]!));
          else {
            navigation.cancel(driverId, owner![1]!);
            send(res, 204, null);
          }
        }
        return;
      }
      const q = url.searchParams;
      const path = url.pathname;
      const reportPath = FAULT_REPORT_PATH.exec(path);
      if (reportPath) {
        // FE-17: POST /connectors/{connector_id}/fault-reports — description only (W5), BR-P42.
        if (req.method !== 'POST') {
          res.setHeader('Allow', 'POST, OPTIONS');
          throw new DriverApiError(405, 'method_not_allowed');
        }
        if (url.search) throw new DriverApiError(400, 'invalid_input');
        const connectorId = databaseId(decodeURIComponent(reportPath[1]!));
        if (!faults) throw new DriverApiError(503, 'faults_unavailable');
        const body = await readJsonObject(req, res);
        if (Object.keys(body).some((k) => k !== 'description'))
          throw new DriverApiError(400, 'invalid_input');
        let report: DriverReportResult;
        try {
          report = await faults.reportFromDriver(
            Number(driverId),
            Number(connectorId),
            typeof body['description'] === 'string' ? body['description'] : '',
          );
        } catch (error) {
          if (error instanceof DriverReportError)
            throw new DriverApiError(REPORT_ERROR_STATUS[error.code], error.code);
          throw error;
        }
        send(res, 201, {
          report_id: String(report.reportId),
          report_no: String(report.reportNo),
          connector_id: String(report.connectorId),
          reported_at: report.reportedAt.toISOString(),
          fault_event_id: report.faultEventId === null ? null : String(report.faultEventId),
          reported_issue: report.reportedIssue,
        });
        return;
      }
      if (isRoadPath(path)) {
        if (req.method !== 'GET') {
          res.setHeader('Allow', 'GET, OPTIONS');
          throw new DriverApiError(405, 'method_not_allowed');
        }
        const controller = new AbortController();
        const cancel = () => {
          if (!res.writableEnded) controller.abort();
        };
        res.once('close', cancel);
        try {
          send(res, 200, await handleRoad(path, q, driverId, road, controller.signal));
        } finally {
          res.off('close', cancel);
        }
        return;
      }
      if (isChargePath(path)) {
        const result = await handleChargeRoute({
          req,
          path,
          q,
          driverId,
          db,
          service,
          readBody: () => readJsonObject(req, res),
          drainBody: () => drainBody(req, res),
          setAllow: (methods) => res.setHeader('Allow', methods),
        });
        send(res, result.status, result.body);
        return;
      }
      if (isVehiclePath(path)) {
        const result = await handleVehicleRoute({
          req,
          path,
          q,
          driverId,
          db,
          readBody: () => readJsonObject(req, res),
          drainBody: () => drainBody(req, res),
          setAllow: (methods) => res.setHeader('Allow', methods),
        });
        send(res, result.status, result.body);
        return;
      }
      if (isTopUpPath(path)) {
        const result = await handleTopUpRoute({
          req,
          path,
          q,
          driverId,
          topUps,
          clientAddress: driverClientIp(req, config),
          readBody: () => readJsonObject(req, res),
          setAllow: (methods) => res.setHeader('Allow', methods),
          eInvoices,
          linkKey,
          publicOrigin: () => invoicePublicOrigin(req, config.trustProxy === true),
        });
        send(res, result.status, result.body);
        return;
      }
      if (isLoyaltyPath(path)) {
        const result = await handleLoyaltyRoute({
          req,
          path,
          q,
          driverId,
          db,
          loyalty,
          setAllow: (methods) => res.setHeader('Allow', methods),
        });
        send(res, result.status, result.body);
        return;
      }
      if (path === PROMOTIONS_PATH) {
        if (req.method !== 'GET') {
          res.setHeader('Allow', 'GET, OPTIONS');
          throw new DriverApiError(405, 'method_not_allowed');
        }
        if (url.search) throw new DriverApiError(400, 'invalid_input');
        send(res, 200, await runningPromotions(db));
        return;
      }
      if (isSubscriptionPath(path)) {
        const result = await handleSubscriptionRoute({
          req,
          res,
          path,
          q,
          driverId,
          subscriptions,
          readJson: () => readJsonObject(req, res),
        });
        send(res, result.status, result.body);
        return;
      }
      if (path === LOGOUT_ALL_PATH) {
        if (req.method !== 'POST') {
          res.setHeader('Allow', 'POST, OPTIONS');
          throw new DriverApiError(405, 'method_not_allowed');
        }
        if (url.search) throw new DriverApiError(400, 'invalid_input');
        await drainBody(req, res);
        await accounts.logoutAll(driverId);
        send(res, 204, null);
        return;
      }
      if (path === PUSH_DEVICE_PATH) {
        await handlePushDeviceRoute({
          req,
          search: url.search,
          principal,
          db,
          setAllow: (methods) => res.setHeader('Allow', methods),
          readJson: () => readJsonObject(req, res),
          drain: () => drainBody(req, res),
        });
        send(res, 204, null);
        return;
      }
      if (isAccountClosurePath(path)) {
        const result = await handleAccountClosureRoute({
          req,
          res,
          path,
          search: url.search,
          driverId: Number(driverId),
          closure: accountClosure,
          readJson: () => readJsonObject(req, res),
        });
        send(res, result.status, result.body);
        return;
      }
      if (path === PROFILE_PATH) {
        if (req.method !== 'GET' && req.method !== 'PATCH') {
          res.setHeader('Allow', 'GET, PATCH, OPTIONS');
          throw new DriverApiError(405, 'method_not_allowed');
        }
        if (url.search) throw new DriverApiError(400, 'invalid_input');
        if (req.method === 'PATCH') {
          const body = await readJsonObject(req, res);
          if (!(await accounts.updateProfile(driverId, body)))
            throw new DriverApiError(403, 'forbidden');
        }
        const profile = (
          await db.$client.query(
            `SELECT u.id::text AS user_id,u.full_name,u.email,u.phone_number FROM users u
             JOIN drivers d ON d.user_id=u.id
             WHERE u.id=$1 AND u.role='driver' AND u.account_status='active'`,
            [driverId],
          )
        ).rows[0];
        if (!profile) throw new DriverApiError(403, 'forbidden');
        send(res, 200, profile);
        return;
      }
      const connector = new RegExp(`^${BASE}/connectors/by-code/([^/]+)/([^/]+)$`).exec(path);
      if (path.startsWith(`${BASE}/connectors/by-code/`) && !connector)
        throw new DriverApiError(400, 'invalid_connector_reference');
      if (![`${BASE}/stations`, `${BASE}/me`].includes(path) && !connector)
        throw new DriverApiError(404, 'not_found');
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        throw new DriverApiError(405, 'method_not_allowed');
      }
      if (path === `${BASE}/me`) {
        only(q, []);
        const row = (
          await db.$client.query(
            `SELECT u.id::text AS user_id,u.full_name,u.role,u.account_status,
            coalesce((SELECT jsonb_agg(${VEHICLE_JSON} ORDER BY v.is_default DESC,v.id)
              FROM vehicles v JOIN vehicle_models m ON m.id=v.vehicle_model_id
              WHERE v.driver_id=u.id AND v.removed_at IS NULL),'[]'::jsonb) AS vehicles
           FROM users u JOIN drivers d ON d.user_id=u.id WHERE u.id=$1 AND u.role='driver' AND u.account_status='active'`,
            [driverId],
          )
        ).rows[0];
        if (!row) throw new DriverApiError(403, 'forbidden');
        send(res, 200, row);
        return;
      }
      if (connector) {
        only(q, ['vehicle_id']);
        let code: string;
        try {
          code = decodeURIComponent(connector[1]!);
        } catch {
          throw new DriverApiError(400, 'invalid_connector_reference');
        }
        if (
          /[\/\\\x00-\x1f\x7f]/.test(code) ||
          !/^[1-9][0-9]*$/.test(connector[2]!) ||
          !isConnectorNo(Number(connector[2]))
        )
          throw new DriverApiError(400, 'invalid_connector_reference');
        send(
          res,
          200,
          await service.resolveConnector(
            driverId,
            databaseId(q.get('vehicle_id')),
            code,
            Number(connector[2]),
          ),
        );
        return;
      }
      only(q, [
        'vehicle_id',
        'q',
        'latitude',
        'longitude',
        'radius_km',
        'availability',
        'charging_speed',
        'sort',
        'page',
        'page_size',
        'soc_percent',
        'target_soc_percent',
        'retry_routes',
        'location_consent',
      ]);
      const vehicleId = databaseId(q.get('vehicle_id'));
      const input: StationSearchInput = {};
      if (q.has('q')) input.query = q.get('q')!;
      for (const [external, internal] of [
        ['latitude', 'latitude'],
        ['longitude', 'longitude'],
        ['radius_km', 'radiusKm'],
        ['page', 'page'],
        ['page_size', 'pageSize'],
        ['soc_percent', 'socPercent'],
        ['target_soc_percent', 'targetSocPercent'],
      ] as const) {
        if (q.has(external)) {
          const raw = q.get(external)!;
          if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(raw)) throw new DriverApiError(400, 'invalid_search');
          input[internal] = Number(raw);
        }
      }
      if (q.has('availability'))
        input.availability = q.get('availability') as StationSearchInput['availability'];
      if (q.has('sort')) input.sort = q.get('sort') as StationSearchInput['sort'];
      if (q.has('charging_speed'))
        input.chargingSpeed = q.get('charging_speed') as StationSearchInput['chargingSpeed'];
      const retryRoutes = q.get('retry_routes');
      if (retryRoutes !== null && retryRoutes !== 'true' && retryRoutes !== 'false')
        throw new DriverApiError(400, 'invalid_search');
      if (retryRoutes === 'true' && input.sort !== 'smart')
        throw new DriverApiError(400, 'invalid_search');
      const consent = q.get('location_consent');
      if (consent !== null && consent !== 'true' && consent !== 'false')
        throw new DriverApiError(400, 'invalid_search');
      const controller = new AbortController();
      const cancel = () => controller.abort();
      const { latitude, longitude } = input;
      const estimateRoads: EstimateStationRoads | undefined =
        consent === 'true' &&
        input.sort === 'smart' &&
        latitude !== undefined &&
        longitude !== undefined
          ? (candidates) =>
              road.estimateStationRoads(
                driverId,
                { latitude, longitude },
                candidates,
                controller.signal,
                retryRoutes === 'true',
              )
          : undefined;
      res.once('close', cancel);
      if (res.destroyed) cancel();
      try {
        const result = await service.findStations(driverId, vehicleId, input, estimateRoads);
        if (controller.signal.aborted) return;
        send(res, 200, {
          items: result.items.map((station) => ({
            ...station,
            latitude: station.latitude === null ? null : Number(station.latitude),
            longitude: station.longitude === null ? null : Number(station.longitude),
            connectors: station.connectors.map((c) => ({
              ...c,
              max_power_kw: c.max_power_kw === null ? null : Number(c.max_power_kw),
              rated_power_kw: c.rated_power_kw === null ? null : Number(c.rated_power_kw),
            })),
          })),
          estimate: result.estimate,
          ...(result.route_coverage ? { route_coverage: result.route_coverage } : {}),
          ...(result.selection_mode ? { selection_mode: result.selection_mode } : {}),
          ...(result.candidate_policy ? { candidate_policy: result.candidate_policy } : {}),
          ...(result.nearest_unavailable_reason
            ? { nearest_unavailable_reason: result.nearest_unavailable_reason }
            : {}),
          ...(result.ranking_source ? { ranking_source: result.ranking_source } : {}),
          ...(result.smart_unavailable_reason
            ? { smart_unavailable_reason: result.smart_unavailable_reason }
            : {}),
          total: result.total,
          page: result.page,
          page_size: result.pageSize,
        });
      } finally {
        res.off('close', cancel);
      }
    } catch (error) {
      if (error instanceof DriverApiError) {
        if (error.status === 429)
          res.setHeader(
            'Retry-After',
            String(error instanceof DriverRateLimited ? error.retryAfterS : 60),
          );
        if (error.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
        send(res, error.status, { error: error.code, detail: error.code });
        return;
      }
      if (error instanceof ProviderUnavailable) {
        send(res, 503, { error: 'provider_unavailable', detail: error.reason });
        return;
      }
      if (error instanceof ChargingError) {
        const status = chargingErrorStatus(error.code);
        send(res, status, {
          error: status === 500 ? 'internal_error' : error.code,
          detail: status === 500 ? 'Lỗi nội bộ của CSMS' : error.code,
        });
        return;
      }
      throw error;
    }
  }

  /**
   * BE-21: POST /auth/register | /auth/login | /auth/refresh (BE-49: | /auth/logout) — không cần bearer. Chỉ nhận
   * `application/json`, body tối đa AUTH_BODY_LIMIT, object JSON phẳng; lỗi theo mẫu DriverApiError.
   */
  async function handleAuth(req: IncomingMessage, res: ServerResponse, route: string) {
    if (!(AUTH_ROUTES as readonly string[]).includes(route))
      throw new DriverApiError(404, 'not_found');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      throw new DriverApiError(405, 'method_not_allowed');
    }
    if (new URL(req.url ?? '', 'http://driver.local').search)
      throw new DriverApiError(400, 'invalid_input');
    accounts.assertConfigured();
    const body = await readJsonObject(req, res);
    const ip = driverClientIp(req, config);
    if (route === 'registration-otp') {
      if (Object.keys(body).length !== 1) throw new DriverApiError(400, 'invalid_input');
      await accounts.registrationOtp.request(normalizeEmail(body['email']), ip);
      send(res, 200, { expires_in: 300, resend_after: 60 });
    } else if (route === 'register') send(res, 201, await accounts.register(body, ip));
    else if (route === 'login') send(res, 200, await accounts.login(body, ip));
    else if (route === 'refresh') send(res, 200, await accounts.refresh(body));
    else {
      await accounts.logout(body);
      send(res, 204, null);
    }
  }
}

async function readJsonObject(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<Record<string, unknown>> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json\s*(;\s*charset=utf-8\s*)?$/i.test(type))
    throw new DriverApiError(415, 'unsupported_media_type');
  const declared = req.headers['content-length'];
  if (declared !== undefined && !(Number(declared) <= AUTH_BODY_LIMIT)) {
    // Không đọc phần thân quá cỡ; đóng kết nối sau khi trả lỗi.
    res.setHeader('Connection', 'close');
    throw new DriverApiError(413, 'payload_too_large');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > AUTH_BODY_LIMIT) {
      res.setHeader('Connection', 'close');
      throw new DriverApiError(413, 'payload_too_large');
    }
    chunks.push(chunk);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new DriverApiError(400, 'invalid_input');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new DriverApiError(400, 'invalid_input');
  return parsed as Record<string, unknown>;
}

/** BE-22: POST /sessions/{id}/stop không có body theo hợp đồng; bỏ phần thân nếu có, vẫn giới hạn cỡ. */
async function drainBody(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > AUTH_BODY_LIMIT) {
      res.setHeader('Connection', 'close');
      throw new DriverApiError(413, 'payload_too_large');
    }
  }
}

function only(q: URLSearchParams, allowed: string[]) {
  for (const key of q.keys())
    if (!allowed.includes(key) || q.getAll(key).length !== 1)
      throw new DriverApiError(400, 'invalid_input');
}

function send(res: ServerResponse, status: number, body: unknown) {
  if (status === 204) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  const value = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(value),
  });
  res.end(value);
}
