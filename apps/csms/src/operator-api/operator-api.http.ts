import { Logger } from '@nestjs/common';
import {
  reservationCollection,
  type ReservationCollection,
} from '../sessions/reservation-collections.js';
import {
  listReservations,
  managementReservation,
  scopedReservation,
  updateReservationNote,
} from './reservations.js';
import { requestCancellation } from '../sessions/reservation-cancellation.js';
import { sessionCollection, type SessionCollection } from '../sessions/session-collections.js';
import { sessionEnergySeries } from '../sessions/session-energy-series.js';
import {
  sessionOcppFrame,
  sessionOcppFrames,
  sessionTelemetrySeries,
} from '../sessions/session-telemetry.js';
import { stationCommand } from './station-command.js';
import type { DriverChargingService } from '../sessions/driver-charging.service.js';
import { ChargingError } from '../sessions/charging-error.js';
import { chargingErrorStatus } from '../driver/charges.http.js';
/**
 * IOperatorAPI (Report 4 component 02 `operator-api`, ADR-0018) on the console port:
 *   POST /api/auth/v1/login   public, staff and admins (screens 16, 26)
 *   POST /api/auth/v1/refresh public, refresh token → new 900 s access token (T125)
 *   GET|PATCH /api/auth/v1/me, PUT …/me/password, POST …/password/reset  self service
 *        (ADR-0035, account-routes.ts); rate limits for these and for account actions run first
 *        (rate-limit.ts)
 *   GET /api/admin/v1/audit-events
 *        master Admin only (ADR-0035)
 *   GET  /api/operator/v1/me  operator_staff
 *   GET  /api/operator/v1/faults, POST …/faults/{id}/acknowledge|reset|close  (FE-04a, operator-faults.ts)
 *   GET  /api/operator/v1/fault-reports?status=waiting  (WF-04, screen 21 waiting driver reports)
 *   GET  /api/operator/v1/charge-points, GET /api/operator/v1/summary  (FE-03, operator-monitoring.ts)
 *   GET  /api/operator/v1/charge-points/{id}  (FE-05, screen 20)
 *   GET  /api/operator/v1/sites  (FE-02, station picker of screen 19, operator-sites.ts)
 *   GET /api/operator/v1/tariffs[?site_id=own], PUT …/tariffs?site_id=own (QA-29 site schedule; T209:
 *        own site only), GET …/promotions (read only, a write is 403);
 *        GET|PUT /api/admin/v1/operators/{id}/tariffs[?site_id=], GET|POST …/promotions,
 *        PATCH …/promotions/{pid}, POST …/promotions/{pid}/deactivate  admin  (T209, operator-pricing.ts)
 *   GET  /api/operator/v1/sessions?queue=, POST …/sessions/{id}/assign|close|resolve  (FE-12, screen 23,
 *        operator-sessions.ts; logic in Trí's SessionReviewService / UnattributedSessionService)
 *   GET  /api/operator/v1/revenue[.csv], GET /api/admin/v1/revenue[.csv]  (T108a, revenue-report.ts)
 *   GET  /api/operator/v1/faults/stats, GET /api/admin/v1/faults/stats  (home page charts, fault-stats.ts)
 *   GET  /api/operator/v1/home-summary, GET /api/admin/v1/home-summary  (home page revenue, home-summary.ts)
 *   GET  /api/admin/v1/faults  admin, list only, every Operator  (T226, operator-faults.ts)
 *   GET  /api/admin/v1/charge-points/{id}/metrics  admin, any site  (T226, operator-metrics.ts)
 *   GET  /api/admin/v1/transactions[.csv]  (T108b, admin-transactions.ts)
 *   GET  /api/admin/v1/billing/exceptions, POST …/billing/e-invoices/{id}/retry,
 *        …/billing/top-ups/{id}/recheck|exception-reviewed, …/billing/payment-conflicts/{id}/review
 *        (T32 Phần 10a, admin-billing.ts); …/billing/top-ups/{id}/refund|late-refund,
 *        GET …/billing/refunds, POST …/billing/refunds/{id}/confirm|fail|redo (hoàn thủ công)
 *   GET  /api/admin/v1/billing/top-ups[/{id}], …/billing/refunds/all, …/billing/ledger  admin
 *        (T233 màn Giao dịch thanh toán, admin-payments.ts → billing/payments.query.ts)
 *   POST /api/admin/v1/users/{id}/credit-adjustments, GET …/credit-adjustments,
 *        POST …/credit-adjustments/{id}/approve|reject  admin  (T233, admin-credit-adjustments.ts →
 *        CreditAdjustmentService)
 *   GET  /api/admin/v1/me     admin
 *   GET  /api/admin/v1/summary  admin  (FE-14, screen 27, admin-platform.ts)
 *   GET  /api/admin/v1/users?role=driver&q=  admin  (T161 driver search for screen 30, admin-users.ts)
 *   POST /api/admin/v1/users, GET|PATCH …/users/{id}, PUT …/users/{id}/role, POST …/lock|unlock|password-reset
 *        admin  (FE-19, screen 28, admin-user-actions.ts); POST …/users/{id}/close (T228)
 *   GET  /api/admin/v1/users/{id}/credit-transactions|top-ups|refunds|loyalty|rfid-cards|vehicles|
 *        status-events  admin  (T228 customer page, admin-customers.ts)
 *   GET  /api/admin/v1/network/charge-points, GET /api/admin/v1/operators  admin  (FE-18, screen 31,
 *        admin-network.ts, admin-operators.ts)
 *   GET|POST /api/admin/v1/sites, POST /api/admin/v1/sites/{id}/charge-points  admin  (QA-25, admin-sites.ts)
 *   PATCH /api/admin/v1/sites/{id}  admin  (T207, admin-sites.ts); GET …/sites/{id}  (T224)
 *   GET /api/admin/v1/places/{autocomplete,resolve,reverse}  admin  ("Tạo trạm" address search, admin-places.ts)
 *   POST /api/{admin|operator}/v1/sites/{id}/suspend|resume, GET …/sites/{id}/status-events|faults
 *        (T224, site-status.ts: admin any site, operator its own site, other → 404)
 *   GET  /api/admin/v1/sessions?q=, GET …/sessions/{id}, POST …/sessions/{id}/credit-corrections
 *        admin  (T151 sửa số tiền phiên bằng bút toán bù, admin-sessions.ts → SessionCorrectionService)
 *   POST /api/operator/v1/charge-points/{id}/activate, GET|POST /api/admin/v1/charge-points  (BE-44, WF-05,
 *        charge-point-onboarding.ts → ChargePointOnboardingService)
 *   POST /api/operator/v1/pricing-lab/simulations, GET …/pricing-lab/competitor-prices|vehicle-models
 *        (T257-E, admin-pricing-lab.ts, every site assigned to the caller)
 *   PUT  /api/admin/v1/charge-points/{id}/free-vend-tag  admin  (T196 UC-ADM-05, admin-free-vend-tag.ts)
 * RolesGuard runs before route matching, so an unknown path without a valid token is 401, not 404.
 * T209 (BR-P58): every /api/operator/v1 route except /me needs the caller's site (403
 * T245 validates the operating site against region assignments. Sites outside scope return 404.
 * CORS: localhost origins (Vite dev server) plus DASHBOARD_ALLOWED_ORIGINS (staging, BE-46). JSON: snake_case, string ids, `{ error, detail }`.
 */
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import type { Db } from '../db/db.module.js';
import { driverClientIp, type DriverApiConfig } from '../driver/driver-auth.js';
import { FaultActionError, type FaultActions } from '../console/fault-actions.js';
import { AuthError, StaffAccounts, type DashboardAuthConfig } from '../users/auth.js';
import { matchSiteAssignmentRoute, runSiteAssignmentRoute } from './admin-site-assignments.js';
import { requireSite, rolesGuard, type Principal } from '../users/roles-guard.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { matchAdminRoute, runAdminSummary } from './admin-platform.js';
import type { ChargePointOnboardingService } from '../stations/charge-point-onboarding.service.js';
import { matchOnboardingRoute, runOnboardingRoute } from './charge-point-onboarding.js';
import { matchSimulatorRoute, runSimulatorRoute } from './charge-point-simulator.js';
import { matchSpecsRoute, runSpecsRoute } from './charge-point-specs.js';
import { matchConnectorOperations, runConnectorOperation } from './connector-operations.js';
import { matchFreeVendTagRoute, runFreeVendTagRoute } from './admin-free-vend-tag.js';
import { BillingExceptionsQuery } from '../billing/billing-exceptions.query.js';
import {
  billingRouteHasBody,
  billingRouteMethod,
  matchBillingRoute,
  runBillingRoute,
  type AdminBillingDeps,
} from './admin-billing.js';
import { faultStats, matchFaultStatsRoute } from './fault-stats.js';
import { homeSummary, matchHomeSummaryRoute } from './home-summary.js';
import { operatorMetrics } from './operator-metrics.js';
import {
  matchFaultReportRoute,
  rejectWaitingFaultReport,
  matchFaultRoute,
  runFaultReportRoute,
  runFaultRoute,
} from './operator-faults.js';
import { faultDetail, matchFaultDetailRoute } from './operator-fault-detail.js';
import {
  getOperatorSession,
  listOperatorSessions,
  matchSessionRoute,
  runSessionRoute,
  type SessionQueueDeps,
} from './operator-sessions.js';
import {
  matchMonitoringRoute,
  runMonitoringRoute,
  chargePointDetail,
  type MonitoringThresholds,
} from './operator-monitoring.js';
import {
  exportTransactions,
  listTransactions,
  matchTransactionsRoute,
} from './admin-transactions.js';
import { matchRfidRoute, runRfidRoute } from './admin-rfid-cards.js';
import {
  listPricingTemplates,
  matchPricingSimulatorRoute,
  runPricingSimulation,
} from './admin-pricing-simulator.js';
import { matchTariffVersionRoute, runTariffVersionRoute } from './admin-tariff-versions.js';
import {
  listCompetitorPrices,
  listLabVehicleModels,
  matchOperatorPricingLabRoute,
  matchPricingLabRoute,
  runPricingLab,
} from './admin-pricing-lab.js';
import type { ChargeSettlementService } from '../sessions/charge-settlement.service.js';
import { matchUsersRoute, searchUsers } from './admin-users.js';
import { matchVehicleModelsRoute, runVehicleModelsRoute } from './admin-vehicle-models.js';
import {
  listChargePointModels,
  getChargePointModel,
  matchChargePointModelsRoute,
  runChargePointModelsRoute,
} from './admin-charge-point-models.js';
import { assertEditableProfile, matchUserAction, runUserAction } from './admin-user-actions.js';
import {
  matchSessionNotificationsRoute,
  runSessionNotificationsRoute,
} from './admin-session-notifications.js';
import { auditQuery, listAuditEvents } from '../accounts/admin-audit.js';
import { ACCOUNT_ROUTE_METHODS, matchAccountRoute, runAccountRoute } from './account-routes.js';
import { REAUTH_POLICY, RESET_LINK_POLICY, RequestRateLimits } from './rate-limit.js';
import { matchCustomerRoute, runCustomerRoute } from './admin-customers.js';
import {
  creditAdjustmentKey,
  creditAdjustmentRouteHasBody,
  creditAdjustmentRouteMethod,
  matchCreditAdjustmentRoute,
  runCreditAdjustmentRoute,
} from './admin-credit-adjustments.js';
import { matchPaymentsRoute, runPaymentsRoute } from './admin-payments.js';
import { matchPiiRoute, piiRouteMethod, runPiiRoute } from './admin-pii.js';
import { listNetwork, matchNetworkRoute } from './admin-network.js';
import { listOperators, matchOperatorsRoute } from './admin-operators.js';
import { AdminPlaces, matchPlacesRoute } from './admin-places.js';
import { VietmapAdapter } from '../driver/vietmap.js';
import {
  listAdminSites,
  matchAdminSitesRoute,
  runAdminSitesRoute,
  getAdminSite,
  updateAdminSite,
} from './admin-sites.js';
import {
  correctionIdempotencyKey,
  getAdminSession,
  listAdminSessions,
  matchAdminSessionsRoute,
  runSessionCorrection,
} from './admin-sessions.js';
import { listSites, matchSitesRoute } from './operator-sites.js';
import {
  changeSiteStatus,
  listSiteFaults,
  listSiteStatusEvents,
  matchSiteStatusRoute,
  SITE_QUERY_PATH,
} from './site-status.js';
import {
  matchAdminPricingRoute,
  matchPricingRoute,
  requireOperatorExists,
  runPricingRoute,
} from './operator-pricing.js';
import { toRevenueCsv } from './revenue-csv.js';
import { matchRevenueRoute, revenuePage, revenueReport } from './revenue-report.js';
import { toTransactionsCsv } from './transactions-csv.js';

/** FE-03: what the monitoring routes need besides the DB. */
export interface MonitoringDeps {
  charging?: DriverChargingService;
  thresholds: MonitoringThresholds;
  /** `connected` is true only when this process holds the socket. */
  registry?: ConnectionRegistry;
  /** BE-44 (WF-05). Missing → onboarding POST routes answer 503 `onboarding_unavailable`. */
  onboarding?: ChargePointOnboardingService;
  /** T234: Price Simulator dùng đúng đường tính giá của quyết toán. Thiếu → 503 `simulator_unavailable`. */
  pricing?: ChargeSettlementService;
  /** "Tạo trạm" address search; default: Vietmap with the Driver API's search key. */
  places?: AdminPlaces;
}

/** Same thresholds as the Driver API (`loadChargePolicy`): 2 × heartbeat, 900 s. */
const DEFAULT_THRESHOLDS: MonitoringThresholds = {
  staleAfterMs: 600_000,
  offlineAfterMs: 900_000,
};

const rateLogger = new Logger('OperatorApiRateLimit');

/** Paths `ConsoleServer` hands to this listener, before its own `/api/admin/*` routes. */
export const OPERATOR_API_PATH = /^\/api\/(auth|operator|admin)\/v1(?:\/|\?|$)/;

/** Paths that take a query string (contract §2.2a: RolesGuard runs first, then the parameters). */
const QUERY_PATHS =
  /^\/api\/(?:operator\/v1\/(?:faults(?:\/stats)?|fault-reports|charge-points|sessions|sites|tariffs|tariff-plans(?:\/current)?|promotions|revenue(?:\.csv)?)|admin\/v1\/(?:tariff-versions|competitor-prices|(?:revenue|transactions)(?:\.csv)?|faults(?:\/stats)?|users|audit-events|users\/[1-9][0-9]{0,18}\/(?:credit-transactions|top-ups|refunds|loyalty|rfid-cards|vehicles|status-events|pii-access-log)|operators|network\/charge-points|places\/(?:autocomplete|resolve|reverse)|billing\/(?:exceptions|refunds(?:\/all)?|top-ups|ledger)|credit-adjustments|sites|sessions|charge-point-models(?:\/import)?|vehicle-models(?:\/[1-9][0-9]{0,18}(?:\/(?:connector-types|compatible-sites|vehicles|stats|spec-events))?|\/import)?|operators\/[1-9][0-9]{0,18}\/(?:tariffs|tariff-plans(?:\/current)?|promotions)))$/;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const BODY_LIMIT = 16 * 1024;
/** T173: catalog imports carry up to 100 rows. */
const IMPORT_BODY_LIMIT = 256 * 1024;

export function createOperatorApiListener(
  db: Db,
  config: DashboardAuthConfig,
  driverConfig?: DriverApiConfig,
  accounts = new StaffAccounts(db, config),
  /** FE-04a. Missing → fault routes answer 503 `faults_unavailable`. */
  faults?: FaultActions,
  monitoring: MonitoringDeps = { thresholds: DEFAULT_THRESHOLDS },
  /** FE-12. Missing services → session routes answer 503 `sessions_unavailable`. */
  sessions: SessionQueueDeps = {},
  /** T32 Phần 10a. Missing → billing routes answer 503 `billing_unavailable`. */
  billing?: AdminBillingDeps,
  /** ADR-0035: chạy việc gửi email tài khoản sau COMMIT (thiếu = chờ lượt quét kế). */
  accountEmails?: { kick(): void },
  /** ADR-0035: giới hạn tần suất (test truyền bộ riêng để điều khiển đồng hồ). */
  limits = new RequestRateLimits(undefined, Date.now, (policy, scope, fingerprint) =>
    rateLogger.warn(JSON.stringify({ event: 'rate_limited', policy, scope, key: fingerprint })),
  ),
): RequestListener {
  const billingExceptions = new BillingExceptionsQuery(db);
  const kick = accountEmails ? () => accountEmails.kick() : undefined;
  const places = monitoring.places ?? new AdminPlaces(new VietmapAdapter(driverConfig?.searchKey));
  return (req, res) => {
    void handle(req, res).catch((error: unknown) => {
      if (res.headersSent) return void res.end();
      if (error instanceof ChargingError)
        return send(res, chargingErrorStatus(error.code), {
          error: error.code,
          detail: error.code,
        });
      if (error instanceof FaultActionError)
        return send(res, error.status, {
          error: error.code,
          detail: error.message,
          ...error.extra,
        });
      if (!(error instanceof AuthError))
        return send(res, 500, { error: 'internal_error', detail: 'Lỗi nội bộ của CSMS' });
      if (error.retryAfterS !== undefined) res.setHeader('Retry-After', String(error.retryAfterS));
      send(res, error.status, { error: error.code, detail: error.code });
    });
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    if (origin) {
      if (!LOCAL_ORIGIN.test(origin) && !config.allowedOrigins?.includes(origin))
        throw new AuthError(403, 'forbidden_origin');
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, Idempotency-Key, X-Site-Id',
      );
      res.writeHead(204).end();
      return;
    }
    const url = new URL(req.url ?? '', 'http://operator-api.local');
    // ADR-0035: giới hạn tần suất theo IP chạy trước RolesGuard và trước khi đọc body.
    const ip = driverClientIp(req, driverConfig ?? {});
    const ratePolicy = limits.before(req.method ?? '', url.pathname, ip);
    const bookingRoute =
      /^\/api\/(operator|admin)\/v1\/reservations(?:\/([^/]+)(\/(?:cancel|events|actions|transactions|sessions|connectors))?)?$/.exec(
        url.pathname,
      );
    if (bookingRoute) {
      const principal = await rolesGuard(
        req,
        bookingRoute[1] === 'admin' ? 'admin' : 'operator_staff',
        db,
        config,
        driverConfig,
      );
      if (principal.role === 'operator_staff') requireSite(principal);
      const number = bookingRoute[2];
      if (!number) {
        allow(req, res, 'GET');
        if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0)
          throw new AuthError(400, 'invalid_input');
        return send(res, 200, await listReservations(db, principal, url.searchParams));
      }
      // Scope is checked before query/body validation, including mutation requests.
      const scoped = await scopedReservation(db, principal, number);
      if (bookingRoute[3] === '/cancel') {
        if (principal.role === 'admin') {
          res.setHeader('Allow', 'OPTIONS');
          throw new AuthError(405, 'method_not_allowed');
        }
        allow(req, res, 'POST');
        if (url.search) throw new AuthError(400, 'invalid_input');
        const body = await readJsonObject(req, res);
        const key = req.headers['idempotency-key'];
        if (
          Object.keys(body).some((k) => k !== 'reason') ||
          typeof body.reason !== 'string' ||
          !body.reason.trim() ||
          [...body.reason].length > 2000 ||
          typeof key !== 'string' ||
          !/^[A-Za-z0-9._:-]{1,128}$/.test(key) ||
          req.rawHeaders.filter((v, i) => i % 2 === 0 && v.toLowerCase() === 'idempotency-key')
            .length !== 1
        )
          throw new AuthError(400, 'invalid_input');
        return send(
          res,
          202,
          await requestCancellation(db, monitoring.registry, {
            cause: 'operator',
            actor: principal.userId,
            operatorId: principal.operatorId,
            siteId: principal.siteId!,
            number,
            reason: body.reason.trim(),
            key,
          }),
        );
      }
      if (bookingRoute[3]) {
        allow(req, res, 'GET');
        if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0)
          throw new AuthError(400, 'invalid_input');
        const kind = bookingRoute[3].slice(1) as ReservationCollection;
        const result = await reservationCollection(db, scoped.id, kind, url.searchParams, true);
        return send(res, 200, result);
      }
      if (url.search) throw new AuthError(400, 'invalid_input');

      if (req.method === 'PATCH')
        return send(
          res,
          200,
          await updateReservationNote(db, principal, number, await readJsonObject(req, res)),
        );
      allow(req, res, 'GET');
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0)
        throw new AuthError(400, 'invalid_input');
      return send(res, 200, await managementReservation(db, principal, number));
    }
    // WP3/T146: keep RFID method/query/body validation behind the admin guard.
    const rfidRoute = matchRfidRoute(url.pathname);
    if (rfidRoute) {
      await rolesGuard(req, 'admin', db, config, driverConfig);
      if (!rfidRoute.methods.includes(req.method ?? '')) {
        res.setHeader('Allow', rfidRoute.methods.join(', ') + ', OPTIONS');
        throw new AuthError(405, 'method_not_allowed');
      }
      if (
        req.method === 'GET' &&
        (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) > 0)
      )
        throw new AuthError(400, 'invalid_input');
      const body = req.method === 'GET' ? undefined : await readJsonObject(req, res);
      const result = await runRfidRoute(db, rfidRoute.cardId, req.method!, url.searchParams, body);
      return send(res, result.status, result.body);
    }
    // T196 (UC-ADM-05): Admin sets / clears a charge point's free-vend tag. Guard first.
    const freeVendRoute = matchFreeVendTagRoute(url.pathname);
    if (freeVendRoute) {
      const principal = await rolesGuard(req, 'admin', db, config, driverConfig);
      if (url.search) throw new AuthError(400, 'invalid_input');
      allow(req, res, 'PUT');
      const body = await readJsonObject(req, res);
      const result = await runFreeVendTagRoute(
        db,
        principal.userId,
        freeVendRoute.chargePointId,
        body,
      );
      return send(res, result.status, result.body);
    }
    // QA-13: "Nối bằng simulator" after onboarding — only where SIMULATOR_HMI_URL is set (else 404).
    const simulatorRoute = matchSimulatorRoute(url.pathname);
    if (simulatorRoute) {
      const principal = await rolesGuard(req, 'operator_staff', db, config, driverConfig);
      requireSite(principal);
      if (url.search) throw new AuthError(400, 'invalid_input');
      allow(req, res, 'POST');
      const body = await readJsonObject(req, res);
      const result = await runSimulatorRoute(simulatorRoute.chargePointId, principal, db, body);
      return send(res, result.status, result.body);
    }
    const connectorRoute = matchConnectorOperations(url.pathname);
    if (connectorRoute) {
      const principal = await rolesGuard(req, connectorRoute.role, db, config, driverConfig);
      // T226: history GETs take page / page_size (checked after scope); suspend / resume take none.
      if (connectorRoute.method === 'POST' && url.search) throw new AuthError(400, 'invalid_input');
      allow(req, res, connectorRoute.method);
      const body = connectorRoute.method === 'POST' ? await readJsonObject(req, res) : undefined;
      const result = await runConnectorOperation(
        db,
        connectorRoute,
        principal,
        body,
        monitoring.registry,
        url.searchParams,
      );
      return send(res, 200, result);
    }
    // QA-23: manager sửa thông số trụ của Operator mình (chỉ DB CSMS, không gửi lệnh xuống trụ).
    const specsRoute = matchSpecsRoute(url.pathname);
    if (specsRoute) {
      const principal = await rolesGuard(req, 'operator_staff', db, config, driverConfig);
      requireSite(principal);
      if (url.search) throw new AuthError(400, 'invalid_input');
      allow(req, res, 'PUT');
      const body = await readJsonObject(req, res);
      const result = await runSpecsRoute(specsRoute.chargePointId, principal, db, body);
      return send(res, result.status, result.body);
    }
    const adminDetail = /^\/api\/admin\/v1\/charge-points\/([1-9][0-9]{0,18})\/detail$/.exec(
      url.pathname,
    );
    if (adminDetail) {
      const principal = await rolesGuard(req, 'admin', db, config, driverConfig);
      if (url.search || BigInt(adminDetail[1]!) > 9223372036854775807n)
        throw new AuthError(400, 'invalid_input');
      allow(req, res, 'GET');
      return send(
        res,
        200,
        await chargePointDetail(
          db,
          principal,
          adminDetail[1]!,
          monitoring.thresholds,
          monitoring.registry,
          faults,
        ),
      );
    }
    // T226: Hiệu suất tab of the Admin charge point page; same numbers as the Operator route, any site.
    const adminMetrics = /^\/api\/admin\/v1\/charge-points\/([1-9][0-9]{0,18})\/metrics$/.exec(
      url.pathname,
    );
    if (adminMetrics) {
      await rolesGuard(req, 'admin', db, config, driverConfig);
      if (url.search || BigInt(adminMetrics[1]!) > 9223372036854775807n)
        throw new AuthError(400, 'invalid_input');
      allow(req, res, 'GET');
      return send(
        res,
        200,
        await operatorMetrics(db, null, adminMetrics[1]!, monitoring.thresholds.offlineAfterMs),
      );
    }
    // BE-44 (WF-05): own block, RolesGuard first, then method, body and query (contract §2.2a).
    const onboardingRoute = matchOnboardingRoute(url.pathname, req.method);
    if (onboardingRoute) {
      const principal = await rolesGuard(req, onboardingRoute.role, db, config, driverConfig);
      if (onboardingRoute.role === 'operator_staff') requireSite(principal);
      if (!(onboardingRoute.methods as readonly string[]).includes(req.method ?? '')) {
        res.setHeader('Allow', `${onboardingRoute.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      const body =
        req.method === 'POST' || req.method === 'PATCH'
          ? await readJsonObject(req, res)
          : undefined;
      const result = await runOnboardingRoute(
        onboardingRoute,
        principal,
        db,
        url.searchParams,
        monitoring.onboarding,
        body,
        undefined,
        monitoring.registry,
      );
      return send(res, result.status, result.body);
    }
    const [, surface, rest] = /^\/api\/(auth|operator|admin)\/v1(\/.*)?$/.exec(url.pathname) ?? [];
    // Only the fault, charge point, session, site, revenue, transactions, users and billing refund
    // list routes take a query; elsewhere it is 400.

    const isSessionPath = /^\/api\/(operator|admin)\/v1\/sessions(?:\/|$)/.test(url.pathname);
    const isSiteQueryPath = SITE_QUERY_PATH.test(url.pathname);
    if (url.search && !isSessionPath && !isSiteQueryPath && !QUERY_PATHS.test(url.pathname))
      throw new AuthError(400, 'invalid_input');
    if (surface === 'auth') {
      if (url.search) throw new AuthError(400, 'invalid_input');
      const accountRoute = matchAccountRoute(rest ?? '');
      if (accountRoute) {
        const methods = ACCOUNT_ROUTE_METHODS[accountRoute];
        if (!methods.includes(req.method ?? '')) {
          res.setHeader('Allow', `${methods.join(', ')}, OPTIONS`);
          throw new AuthError(405, 'method_not_allowed');
        }
        const result = await runAccountRoute(
          accountRoute,
          req,
          ip,
          ratePolicy,
          () => readJsonObject(req, res),
          { db, config, driverConfig, accounts, limits, kick },
        );
        return send(res, result.status, result.body);
      }
      if (rest !== '/login' && rest !== '/refresh') throw new AuthError(404, 'not_found');
      allow(req, res, 'POST');
      const body = await readJsonObject(req, res);
      send(
        res,
        200,
        rest === '/login'
          ? await accounts.login(body, driverClientIp(req, driverConfig ?? {}))
          : await accounts.refresh(body),
      );
      return;
    }
    if (surface !== 'operator' && surface !== 'admin') throw new AuthError(404, 'not_found');
    const role = surface === 'operator' ? 'operator_staff' : 'admin';
    const principal = await rolesGuard(req, role, db, config, driverConfig);
    const sessionCollectionPath =
      /^\/sessions\/[^/]+\/(status-history|meter-values|pauses|reconciliation-records|ocpp-frames)$/.test(
        rest ?? '',
      );
    if (url.search && !QUERY_PATHS.test(url.pathname) && !sessionCollectionPath && !isSiteQueryPath)
      throw new AuthError(400, 'invalid_input');
    if (surface === 'admin') {
      const assignment = matchSiteAssignmentRoute(rest ?? '');
      if (assignment) {
        allow(req, res, assignment.method);
        const body = assignment.method === 'PUT' ? await readJsonObject(req, res) : {};
        return send(res, 200, await runSiteAssignmentRoute(db, principal.userId, assignment, body));
      }
    }
    if (surface === 'operator' && rest === '/sites' && principal.siteIds?.length === 0)
      throw new AuthError(403, 'site_not_assigned');
    if (surface === 'operator' && rest !== '/me' && rest !== '/sites') requireSite(principal);
    const stationAction =
      surface === 'operator' &&
      /^\/charge-points\/([1-9][0-9]{0,17})\/commands\/(reset|stop|driver)$/.exec(rest ?? '');
    if (stationAction) {
      allow(req, res, 'POST');
      return send(
        res,
        200,
        await stationCommand(
          db,
          monitoring.registry,
          principal,
          stationAction[1]!,
          stationAction[2] as 'reset' | 'stop' | 'driver',
          await readJsonObject(req, res),
        ),
      );
    }
    const startPath =
      surface === 'operator' &&
      /^\/charge-points\/([1-9][0-9]{0,17})\/commands\/start$/.exec(rest ?? '');
    if (startPath) {
      allow(req, res, 'POST');
      if (!monitoring.charging) throw new AuthError(503, 'charging_unavailable');
      const body = await readJsonObject(req, res);
      const { driver_id, vehicle_id, connector_id, energy_limit_wh, request_id } = body;
      if (
        Object.keys(body).length !== 5 ||
        ![driver_id, vehicle_id, connector_id, energy_limit_wh].every(
          (n) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0,
        ) ||
        typeof request_id !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(request_id)
      )
        throw new AuthError(400, 'invalid_input');
      const snapshot = await monitoring.charging.start(
        Number(driver_id),
        `staff:${principal.userId}:${request_id}`,
        {
          mode: 'energy_kwh',
          energyLimitWh: Number(energy_limit_wh),
          vehicleId: Number(vehicle_id),
          connectorId: Number(connector_id),
        },
        {
          userId: principal.userId,
          operatorId: principal.operatorId!,
          siteId: principal.siteId!,
          chargePointId: startPath[1]!,
        },
      );
      return send(res, 200, snapshot);
    }
    // Before the fault list: `/faults/stats` is not a fault id.
    const faultStatsRoute = matchFaultStatsRoute(surface, rest ?? '', url.searchParams);
    if (faultStatsRoute) {
      allow(req, res, 'GET');
      // Operator scope from RolesGuard's DB read, never from the request (BR-P16).
      return send(
        res,
        200,
        await faultStats(db, {
          ...faultStatsRoute,
          operatorId: surface === 'operator' ? principal.operatorId! : faultStatsRoute.operatorId,
          siteId: surface === 'operator' ? principal.siteId! : null,
          realOnly: surface === 'admin',
        }),
      );
    }
    if (matchHomeSummaryRoute(rest ?? '', url.searchParams)) {
      allow(req, res, 'GET');
      // Operator: trạm đang chọn (`X-Site-Id`, T245); chưa được gán trạm → 403 (BR-P63).
      return send(
        res,
        200,
        await homeSummary(
          db,
          surface === 'operator'
            ? { operatorId: principal.operatorId!, siteId: requireSite(principal) }
            : { operatorId: null, siteId: null },
        ),
      );
    }
    const rejection =
      surface === 'operator'
        ? /^\/fault-reports\/([1-9][0-9]{0,14})\/reject$/.exec(rest ?? '')
        : null;
    if (rejection) {
      allow(req, res, 'POST');
      return send(res, 200, await rejectWaitingFaultReport(db, principal, rejection[1]!));
    }
    const faultReportRoute =
      surface === 'operator' ? matchFaultReportRoute(rest ?? '', url.searchParams) : null;
    if (faultReportRoute) {
      allow(req, res, 'GET');
      return send(res, 200, await runFaultReportRoute(faultReportRoute, principal, db));
    }
    // Screen 21 fault detail page: one fault with reports, raising StatusNotification, resets,
    // affected session, timeline. Admin reads it too (read-only, every Operator).
    const faultDetailId = matchFaultDetailRoute(rest ?? '', url.searchParams);
    if (faultDetailId !== null) {
      allow(req, res, 'GET');
      if (!faults)
        throw new FaultActionError(503, 'faults_unavailable', 'FaultService chưa được nạp');
      return send(res, 200, await faultDetail(db, principal, faults, faultDetailId));
    }
    // T226: Admin reads the same list over every Operator (closed faults of a charge point page);
    // acknowledge / reset / close stay with the Operator (an Admin action path falls through to 404).
    const faultMatch = matchFaultRoute(rest ?? '', url.searchParams);
    const faultRoute = surface === 'operator' || faultMatch?.kind === 'list' ? faultMatch : null;
    if (faultRoute) {
      allow(req, res, faultRoute.kind === 'list' ? 'GET' : 'POST');
      if (!faults)
        throw new FaultActionError(503, 'faults_unavailable', 'FaultService chưa được nạp');
      const body =
        faultRoute.kind === 'action' && faultRoute.action === 'reset'
          ? await readJsonObject(req, res)
          : undefined;
      send(res, 200, await runFaultRoute(faultRoute, principal, faults, body));
      return;
    }
    const collection =
      /^\/sessions\/([^/]+)\/(status-history|meter-values|pauses|reconciliation-records)$/.exec(
        rest ?? '',
      );
    // T241: Operator reads status history and meter values of its own site's sessions (404 for
    // another site); pauses and reconciliation records stay Admin-only.
    if (
      collection &&
      (surface === 'admin' ||
        collection[2] === 'status-history' ||
        collection[2] === 'meter-values')
    ) {
      allow(req, res, 'GET');
      return send(
        res,
        200,
        await sessionCollection(
          db,
          collection[1]!,
          collection[2] as SessionCollection,
          url.searchParams,
          surface === 'admin' ? { admin: true } : { principal },
        ),
      );
    }
    // Biểu đồ điện năng: trọn phiên (không giới hạn 100 mẫu như `meter_values` nhúng trong chi tiết).
    const energySeries = /^\/sessions\/([^/]+)\/energy-series$/.exec(rest ?? '');
    if (energySeries) {
      allow(req, res, 'GET');
      return send(
        res,
        200,
        await sessionEnergySeries(
          db,
          energySeries[1]!,
          surface === 'admin' ? { admin: true } : { principal },
        ),
      );
    }
    // T252 (UI-51): the Session Telemetry Inspector — every measurand, the OCPP frames, one frame.
    const telemetry = /^\/sessions\/([^/]+)\/(telemetry-series|ocpp-frames)(?:\/([^/]+))?$/.exec(
      rest ?? '',
    );
    if (telemetry && !(telemetry[2] === 'telemetry-series' && telemetry[3] !== undefined)) {
      allow(req, res, 'GET');
      const scope = surface === 'admin' ? ({ admin: true } as const) : { principal };
      const [, id, kind, frameId] = telemetry as unknown as [string, string, string, string?];
      if (kind === 'telemetry-series')
        return send(res, 200, await sessionTelemetrySeries(db, id, scope));
      if (frameId === undefined)
        return send(res, 200, await sessionOcppFrames(db, id, url.searchParams, scope));
      if (url.search) throw new AuthError(400, 'invalid_input');
      return send(res, 200, await sessionOcppFrame(db, id, frameId, scope));
    }
    const sessionRoute =
      surface === 'operator' ? matchSessionRoute(rest ?? '', url.searchParams) : null;
    if (sessionRoute) {
      allow(req, res, sessionRoute.kind === 'action' ? 'POST' : 'GET');
      if (sessionRoute.kind === 'general')
        return send(res, 200, await listOperatorSessions(db, principal, sessionRoute.query));
      if (sessionRoute.kind === 'detail')
        return send(res, 200, await getOperatorSession(db, sessionRoute.id, principal));
      const body = sessionRoute.kind === 'action' ? await readJsonObject(req, res) : undefined;
      send(res, 200, await runSessionRoute(sessionRoute, principal, sessions, body));
      return;
    }
    const monitoringRoute =
      surface === 'operator' ? matchMonitoringRoute(rest ?? '', url.searchParams) : null;
    if (monitoringRoute) {
      allow(req, res, 'GET');
      send(
        res,
        200,
        await runMonitoringRoute(
          monitoringRoute,
          principal,
          db,
          monitoring.thresholds,
          monitoring.registry,
          faults,
        ),
      );
      return;
    }
    // T209 + QA-29: an Operator account reads the default and writes its own site's schedule; the
    // Admin writes the Operator default, any site of it and promotions under /operators/{id}.
    const pricingRoute =
      surface === 'operator' ? matchPricingRoute(rest ?? '') : matchAdminPricingRoute(rest ?? '');
    if (pricingRoute) {
      if (!pricingRoute.methods.includes(req.method ?? '')) {
        res.setHeader('Allow', `${pricingRoute.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      const operatorId =
        surface === 'operator'
          ? principal.operatorId!
          : await requireOperatorExists(db, pricingRoute.operatorId!);
      const body =
        req.method === 'GET' || req.method === 'DELETE'
          ? undefined
          : await readJsonObject(req, res);
      const result = await runPricingRoute(
        db,
        operatorId,
        surface === 'operator' ? String(principal.siteId!) : null,
        pricingRoute,
        req.method!,
        url.searchParams,
        body,
        principal.userId,
      );
      if (result.status === 204) {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        return void res.end();
      }
      return send(res, result.status, result.body);
    }
    // T224: suspend / resume a site, its status history and faults (both surfaces, site-status.ts).
    const siteStatusRoute = matchSiteStatusRoute(rest ?? '');
    if (siteStatusRoute) {
      allow(req, res, siteStatusRoute.method);
      const { siteId } = siteStatusRoute;
      const result =
        siteStatusRoute.kind === 'action'
          ? await changeSiteStatus(
              db,
              principal,
              siteId,
              siteStatusRoute.action,
              await readJsonObject(req, res),
              monitoring.registry,
            )
          : siteStatusRoute.kind === 'events'
            ? await listSiteStatusEvents(db, principal, siteId)
            : await listSiteFaults(db, principal, siteId, url.searchParams);
      return send(res, result.status, result.body);
    }
    const sitesRoute =
      surface === 'operator' ? matchSitesRoute(rest ?? '', url.searchParams) : null;
    if (sitesRoute) {
      allow(req, res, 'GET');
      // Operator scope from RolesGuard's DB read, never from the request (BR-P16).
      return send(res, 200, await listSites(db, principal.siteIds ?? [], sitesRoute));
    }
    const revenueRoute = matchRevenueRoute(surface, rest ?? '', url.searchParams);
    if (revenueRoute) {
      allow(req, res, 'GET');
      // Operator scope from RolesGuard's DB read, never from the request (BR-P16, contract §2.2a).
      // T209: an Operator sees its own site only; a site_id of another site is 404.
      if (surface === 'operator' && revenueRoute.siteId && revenueRoute.siteId !== principal.siteId)
        throw new AuthError(404, 'not_found');
      const report = await revenueReport(db, {
        ...revenueRoute,
        operatorId: surface === 'operator' ? principal.operatorId! : revenueRoute.operatorId,
        siteId: surface === 'operator' ? principal.siteId! : revenueRoute.siteId,
      });
      if (revenueRoute.format === 'json')
        return send(res, 200, revenueRoute.view ? revenuePage(report, revenueRoute.view) : report);
      return sendCsv(
        res,
        `revenue_${revenueRoute.from}_${revenueRoute.to}.csv`,
        toRevenueCsv(report),
      );
    }
    const txRoute =
      surface === 'admin' ? matchTransactionsRoute(rest ?? '', url.searchParams) : null;
    if (txRoute) {
      allow(req, res, 'GET');
      if (txRoute.format === 'json')
        return send(
          res,
          200,
          await listTransactions(db, txRoute, txRoute.page, txRoute.pageSize, txRoute.sort),
        );
      // Over the row cap the service throws 400 `export_too_large` before any byte is sent (K10).
      return sendCsv(
        res,
        `transactions_${txRoute.from}_${txRoute.to}.csv`,
        toTransactionsCsv(await exportTransactions(db, txRoute)),
      );
    }
    const networkRoute =
      surface === 'admin' ? matchNetworkRoute(rest ?? '', url.searchParams) : null;
    if (networkRoute) {
      allow(req, res, 'GET');
      return send(
        res,
        200,
        await listNetwork(db, networkRoute, monitoring.thresholds, monitoring.registry),
      );
    }
    const operatorsRoute =
      surface === 'admin' ? matchOperatorsRoute(rest ?? '', url.searchParams) : null;
    if (operatorsRoute) {
      allow(req, res, 'GET');
      return send(res, 200, await listOperators(db, operatorsRoute));
    }
    // "Tạo trạm": gợi ý địa chỉ qua Vietmap (admin-places.ts).
    const placesRoute = surface === 'admin' ? matchPlacesRoute(rest ?? '', url.searchParams) : null;
    if (placesRoute) {
      allow(req, res, 'GET');
      const reply =
        'kind' in placesRoute ? await places.run(placesRoute, principal.userId) : placesRoute;
      return send(res, reply.status, reply.body);
    }
    // QA-25: Admin dựng trạm + trụ theo model cho đơn vị (admin-sites.ts).
    const adminSites = surface === 'admin' ? matchAdminSitesRoute(rest ?? '', req.method) : null;
    if (adminSites) {
      if (!(adminSites.methods as readonly string[]).includes(req.method ?? '')) {
        res.setHeader('Allow', `${adminSites.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      if (adminSites.kind === 'list')
        return send(res, 200, await listAdminSites(db, url.searchParams));
      if (url.search) throw new AuthError(400, 'invalid_input');
      if (adminSites.kind === 'update' && req.method === 'GET') {
        const site = await getAdminSite(db, adminSites.siteId);
        if (!site)
          return send(res, 404, { error: 'site_not_found', detail: 'Không tìm thấy trạm' });
        return send(res, 200, site);
      }
      const body = await readJsonObject(req, res);
      if (adminSites.kind === 'update') {
        const updated = await updateAdminSite(
          db,
          adminSites.siteId,
          Number(principal.userId),
          body,
        );
        return send(res, updated.status, updated.body);
      }
      const result = await runAdminSitesRoute(
        adminSites,
        Number(principal.userId),
        db,
        monitoring.onboarding,
        body,
      );
      return send(res, result.status, result.body);
    }
    // T257: giá nháp của Admin, công bố thành phiên bản (admin-tariff-versions.ts).
    const tariffVersions = surface === 'admin' ? matchTariffVersionRoute(rest ?? '') : null;
    if (tariffVersions) {
      if (!tariffVersions.methods.includes(req.method ?? '')) {
        res.setHeader('Allow', `${tariffVersions.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      const body =
        req.method === 'POST' || req.method === 'PUT' ? await readJsonObject(req, res) : undefined;
      const reply = await runTariffVersionRoute(
        db,
        principal.userId,
        tariffVersions,
        req.method!,
        url.searchParams,
        body,
      );
      if (reply.status === 204) {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        return void res.end();
      }
      return send(res, reply.status, reply.body);
    }
    // T234: Price Simulator — danh mục bảng giá mẫu, giả lập giá (admin-pricing-simulator.ts).
    const simulatorPricing = surface === 'admin' ? matchPricingSimulatorRoute(rest ?? '') : null;
    if (simulatorPricing) {
      allow(req, res, simulatorPricing.methods[0]);
      if (simulatorPricing.kind === 'templates') return send(res, 200, listPricingTemplates());
      const reply = await runPricingSimulation(
        db,
        monitoring.pricing,
        await readJsonObject(req, res),
      );
      return send(res, reply.status, reply.body);
    }
    // T257: Pricing Lab — chạy lại phiên đã quyết toán theo giá nháp (admin-pricing-lab.ts).
    const pricingLab = surface === 'admin' ? matchPricingLabRoute(rest ?? '') : null;
    if (pricingLab) {
      allow(req, res, pricingLab.methods[0]);
      if (pricingLab.kind === 'competitor-prices')
        return send(res, 200, await listCompetitorPrices(db, url.searchParams));
      const reply = await runPricingLab(db, { kind: 'all' }, await readJsonObject(req, res));
      return send(res, reply.status, reply.body);
    }
    // T257-E: cùng cách tính cho Operator, trên mọi trạm được gán (RolesGuard đọc từ DB), không chỉ
    // trạm đang chọn. Không route nào nhận query (không có trong QUERY_PATHS).
    const operatorLab = surface === 'operator' ? matchOperatorPricingLabRoute(rest ?? '') : null;
    if (operatorLab) {
      allow(req, res, operatorLab.methods[0]);
      if (operatorLab.kind === 'competitor-prices')
        return send(res, 200, await listCompetitorPrices(db, new URLSearchParams()));
      if (operatorLab.kind === 'vehicle-models')
        return send(res, 200, await listLabVehicleModels(db));
      const reply = await runPricingLab(
        db,
        { kind: 'sites', siteIds: principal.siteIds ?? [] },
        await readJsonObject(req, res),
      );
      return send(res, reply.status, reply.body);
    }
    // T271-B: Admin tra cứu thông báo đã gửi của một phiên (admin-session-notifications.ts).
    const sessionNotices = surface === 'admin' ? matchSessionNotificationsRoute(rest ?? '') : null;
    if (sessionNotices) {
      allow(req, res, 'GET');
      if (url.search) throw new AuthError(400, 'invalid_input');
      const result = await runSessionNotificationsRoute(db, sessionNotices.sessionId);
      return send(res, result.status, result.body);
    }
    // T151: Admin tra phiên, sửa số tiền phiên (admin-sessions.ts).
    const adminSessions = surface === 'admin' ? matchAdminSessionsRoute(rest ?? '') : null;
    if (adminSessions) {
      if (!(adminSessions.methods as readonly string[]).includes(req.method ?? '')) {
        res.setHeader('Allow', `${adminSessions.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      if (adminSessions.kind === 'list')
        return send(res, 200, await listAdminSessions(db, url.searchParams));
      if (url.search) throw new AuthError(400, 'invalid_input');
      if (adminSessions.kind === 'detail') {
        const detail = await getAdminSession(db, adminSessions.sessionId);
        if (!detail) return send(res, 404, { error: 'not_found', detail: 'Không có phiên này' });
        return send(res, 200, detail);
      }
      const key = correctionIdempotencyKey(req);
      const body = await readJsonObject(req, res);
      const result = await runSessionCorrection(
        billing?.sessionCorrections,
        adminSessions.sessionId,
        Number(principal.userId),
        key,
        body,
      );
      return send(res, result.status, result.body);
    }
    // T173: danh mục model trụ, nhập từ file (admin-charge-point-models.ts).
    const cpModels =
      surface === 'admin' ? matchChargePointModelsRoute(rest ?? '', req.method) : null;
    if (cpModels) {
      if (!(cpModels.methods as readonly string[]).includes(req.method ?? '')) {
        res.setHeader('Allow', `${cpModels.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      if (cpModels.kind === 'list')
        return send(res, 200, await listChargePointModels(db, url.searchParams));
      if (cpModels.kind === 'detail')
        return send(res, 200, await getChargePointModel(db, cpModels.id));
      const body = await readJsonObject(
        req,
        res,
        cpModels.kind === 'import' ? IMPORT_BODY_LIMIT : BODY_LIMIT,
      );
      const result = await runChargePointModelsRoute(
        db,
        principal.userId,
        cpModels,
        body,
        url.searchParams,
      );
      return send(res, result.status, result.body);
    }
    // QA-24: danh mục mẫu xe và nguồn thông số (Admin).
    const vehicleModels =
      surface === 'admin' ? matchVehicleModelsRoute(rest ?? '', req.method) : null;
    if (vehicleModels) {
      if (!vehicleModels.methods.includes(req.method ?? '')) {
        res.setHeader('Allow', `${vehicleModels.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      const body =
        req.method === 'GET' || req.method === 'DELETE'
          ? undefined
          : await readJsonObject(
              req,
              res,
              vehicleModels.kind === 'import' ? IMPORT_BODY_LIMIT : BODY_LIMIT,
            );
      const result = await runVehicleModelsRoute(
        db,
        principal.userId,
        vehicleModels,
        body,
        url.searchParams,
      );
      return send(res, result.status, result.body);
    }
    // T236: Admin reads a driver's full PII with a reason, logged in the same transaction.
    const piiRoute = surface === 'admin' ? matchPiiRoute(rest ?? '', url.searchParams) : null;
    if (piiRoute) {
      allow(req, res, piiRouteMethod(piiRoute));
      const body = piiRoute.kind === 'reveal' ? await readJsonObject(req, res) : undefined;
      const reply = await runPiiRoute(db, piiRoute, principal.userId, body);
      return send(res, reply.status, reply.body);
    }
    // T233: manual credit adjustments (before the customer page: same /users/{id}/… shape).
    const adjustmentRoute =
      surface === 'admin' ? matchCreditAdjustmentRoute(rest ?? '', url.searchParams) : null;
    if (adjustmentRoute) {
      allow(req, res, creditAdjustmentRouteMethod(adjustmentRoute));
      const key = creditAdjustmentKey(adjustmentRoute, req);
      const body = creditAdjustmentRouteHasBody(adjustmentRoute)
        ? await readJsonObject(req, res)
        : undefined;
      const reply = await runCreditAdjustmentRoute(
        adjustmentRoute,
        Number(principal.userId),
        billing?.creditAdjustments,
        body,
        key,
      );
      return send(res, reply.status, reply.body);
    }
    // T233: the "Giao dịch thanh toán" screen (read only, before the billing actions).
    const paymentsRoute =
      surface === 'admin' ? matchPaymentsRoute(rest ?? '', url.searchParams) : null;
    if (paymentsRoute) {
      allow(req, res, 'GET');
      const reply = await runPaymentsRoute(db, paymentsRoute);
      return send(res, reply.status, reply.body);
    }
    // T228: the customer page (one driver's credit, top-ups, refunds, points, cards, vehicles) and
    // any account's status history. GET only, `page` / `page_size`.
    const customerRoute =
      surface === 'admin' ? matchCustomerRoute(rest ?? '', url.searchParams) : null;
    if (customerRoute) {
      allow(req, res, 'GET');
      const reply = await runCustomerRoute(db, customerRoute, billing?.loyalty);
      return send(res, reply.status, reply.body);
    }
    const userAction = surface === 'admin' ? matchUserAction(rest ?? '', req.method) : null;
    if (userAction) {
      if (!userAction.methods.includes(req.method ?? '')) {
        res.setHeader('Allow', `${userAction.methods.join(', ')}, OPTIONS`);
        throw new AuthError(405, 'method_not_allowed');
      }
      // Only the list (GET /users) takes a query string.
      if (url.search) throw new AuthError(400, 'invalid_input');
      // T228 (A4): a driver's profile is the driver's own; refused before the body is read.
      if (userAction.kind === 'user' && req.method === 'PATCH')
        await assertEditableProfile(db, userAction.id);
      // ADR-0035: giới hạn theo Admin đang làm.
      if (ratePolicy && req.method !== 'GET') {
        const wait = limits.hit(ratePolicy, principal.userId, ip);
        if (wait) throw new AuthError(429, 'too_many_attempts', wait);
      }
      // T272: reset links per receiving account too, so one inbox is not flooded.
      if (userAction.kind === 'password_reset' && req.method === 'POST') {
        const wait = limits.hit(RESET_LINK_POLICY, `target:${userAction.id}`, ip);
        if (wait) throw new AuthError(429, 'too_many_attempts', wait);
      }
      const body = req.method === 'GET' ? undefined : await readJsonObject(req, res);
      // ADR-0035: wrong confirmation passwords have their own strict counter per Admin.
      const reauth = body?.['current_password'] !== undefined;
      if (reauth) limits.assertOpen(REAUTH_POLICY, principal.userId, ip);
      let result;
      try {
        result = await runUserAction(
          db,
          { userId: principal.userId, isMaster: principal.isMaster === true, ip },
          userAction,
          req.method!,
          body,
          kick,
        );
      } catch (error) {
        if (error instanceof AuthError && error.code === 'invalid_current_password')
          limits.fail(REAUTH_POLICY, principal.userId, ip);
        throw error;
      }
      if (reauth) limits.succeed(REAUTH_POLICY, principal.userId, ip);
      return send(res, result.status, result.body);
    }
    if (surface === 'admin' && rest === '/audit-events') {
      allow(req, res, 'GET');
      if (!principal.isMaster) throw new AuthError(403, 'master_admin_required');
      return send(res, 200, await listAuditEvents(db, auditQuery(url.searchParams)));
    }
    const usersRoute = surface === 'admin' ? matchUsersRoute(rest ?? '', url.searchParams) : null;
    if (usersRoute) {
      allow(req, res, 'GET');
      return send(
        res,
        200,
        await searchUsers(db, usersRoute, {
          userId: principal.userId,
          isMaster: principal.isMaster === true,
        }),
      );
    }
    const adminRoute = surface === 'admin' ? matchAdminRoute(rest ?? '') : null;
    if (adminRoute) {
      allow(req, res, 'GET');
      send(res, 200, await runAdminSummary(db, monitoring.thresholds));
      return;
    }
    const billingRoute =
      surface === 'admin' ? matchBillingRoute(rest ?? '', url.searchParams) : null;
    if (billingRoute) {
      allow(req, res, billingRouteMethod(billingRoute));
      if (!billing)
        return send(res, 503, {
          error: 'billing_unavailable',
          detail: 'BillingModule chưa được nạp',
        });
      const body = billingRouteHasBody(billingRoute) ? await readJsonObject(req, res) : undefined;
      const reply = await runBillingRoute(
        billingRoute,
        principal,
        billing,
        billingExceptions,
        body,
        db,
      );
      return send(res, reply.status, reply.body);
    }
    if (rest !== '/me') throw new AuthError(404, 'not_found');
    allow(req, res, 'GET');
    send(res, 200, await me(principal));
  }

  /** The signed-in user, so the dashboard can restore a session after a reload (F2). */
  async function me(p: Principal) {
    const row = (
      await db.$client.query<{
        email: string;
        full_name: string;
        operator_name: string | null;
        site_code: string | null;
        site_name: string | null;
        password_change_required: boolean;
      }>(
        `SELECT u.email,u.full_name,u.password_change_required,o.legal_name AS operator_name,
           st.site_code,st.site_name
         FROM users u LEFT JOIN operators o ON o.id=$2 LEFT JOIN sites st ON st.id=$3
         WHERE u.id=$1`,
        [p.userId, p.operatorId ?? null, p.siteId ?? null],
      )
    ).rows[0]!;
    return {
      user_id: p.userId,
      email: row.email,
      full_name: row.full_name,
      role: p.role,
      password_change_required: row.password_change_required,
      ...(p.operatorId
        ? {
            operator_id: p.operatorId,
            operator_name: row.operator_name,
            // Station selected for this request (null when the account has no assignments).
            site_id: p.siteId ?? null,
            site_code: row.site_code,
            site_name: row.site_name,
          }
        : {}),
    };
  }
}

function allow(req: IncomingMessage, res: ServerResponse, method: string) {
  if (req.method === method) return;
  res.setHeader('Allow', `${method}, OPTIONS`);
  throw new AuthError(405, 'method_not_allowed');
}

async function readJsonObject(req: IncomingMessage, res: ServerResponse, limit = BODY_LIMIT) {
  if (!/^application\/json\s*(;\s*charset=utf-8\s*)?$/i.test(req.headers['content-type'] ?? ''))
    throw new AuthError(415, 'unsupported_media_type');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) {
      res.setHeader('Connection', 'close');
      throw new AuthError(413, 'payload_too_large');
    }
    chunks.push(chunk);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new AuthError(400, 'invalid_input');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new AuthError(400, 'invalid_input');
  return parsed as Record<string, unknown>;
}

function send(res: ServerResponse, status: number, body: unknown) {
  const value = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(value),
  });
  res.end(value);
}

/** CSV download; Content-Length in bytes (BOM and Vietnamese are multi-byte). */
function sendCsv(res: ServerResponse, filename: string, body: string) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}
