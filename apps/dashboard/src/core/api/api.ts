import type { VehicleModelPage, VehicleModelStats, VehicleModelMapping } from '@powerme/shared';
/**
 * RTK Query against the real CSMS operator API (PKG-2: core/api; D2, D17). Adds the Bearer token,
 * normalises errors to `ApiError`, and signs the user out when a protected call says the session
 * is no longer valid (401, or 403 for a locked account / Operator or a wrong role). A 401 with a
 * refresh token first trades it for a new 900 s access token (one call shared by every request
 * that failed meanwhile) and retries once (T125, contract §2.2b).
 */
import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
} from '@reduxjs/toolkit/query/react';
import type {
  AccountClosureResolved,
  ClosureBlocker,
  CloseAccountResult,
  CustomerCreditTransaction,
  CustomerLoyalty,
  CustomerPage,
  CustomerCreditTransactionsQuery,
  CustomerPageQuery,
  CustomerRefund,
  CustomerTopUp,
  CustomerVehicle,
  UserStatusEvent,
  PiiAccessLogEntry,
  PiiReveal,
  PiiRevealRequest,
  CreditAdjustment,
  CreditAdjustmentListQuery,
  CreditAdjustmentPage,
  CreditAdjustmentRequest,
  PaymentLedgerEntry,
  PaymentLedgerQuery,
  PaymentRefund,
  PaymentRefundDetail,
  PaymentRefundsQuery,
  PaymentTopUp,
  PaymentTopUpDetail,
  PaymentTopUpsQuery,
  ChargePointLifecycleResult,
  AddSiteChargePointsRequest,
  CreditCorrectionRequest,
  CreditCorrectionResult,
  AdminSessionPage,
  AdminSite,
  AdminSiteList,
  AdminSiteQuery,
  TariffScheduleView,
  SiteFaultList,
  SiteFaultQuery,
  SiteStatusAction,
  SiteStatusEventList,
  SiteStatusResult,
  CreateSiteRequest,
  UpdateSiteRequest,
  ProvisionSiteResult,
  AddressSuggestion,
  ResolvedPlace,
  AdminSummary,
  BillingExceptions,
  BillingExceptionPages,
  ChargePointHistoryQuery,
  RevenueView,
  InvoiceRetryResult,
  RecheckResult,
  RefundConfirmed,
  RefundFailed,
  RefundQueue,
  RefundRedone,
  RefundRequested,
  ApiErrorBody,
  // T226: charge point / connector detail (T225, T227 contracts).
  ChargePointConnectionList,
  ChargePointLifecycleEventList,
  ConnectorAdminEventList,
  ConnectorFaultReportList,
  ConnectorFaultReportQuery,
  ConnectorAdminEventQuery,
  ConnectorStatusHistoryQuery,
  ConnectorOperationResult,
  ConnectorStatusEventList,
  ChargePointLifecycle,
  ChargePointPage,
  ChargePointSpecs,
  ChargePointSpecsInput,
  CreateStaffUserRequest,
  CreateRfidCardRequest,
  OperatorChargePointDetail,
  OperatorSummary,
  DashboardMe,
  FaultActionResponse,
  FaultListStatus,
  FaultSeverity,
  LoginRequest,
  LoginResponse,
  NetworkChargePointPage,
  NetworkQuery,
  OnboardResult,
  OperatorFaultDetail,
  OperatorFaultList,
  WaitingFaultReportList,
  PlatformOperatorPage,
  Promotion,
  AdminPromotionQuery,
  PromotionCreate,
  PromotionPage,
  PromotionPatch,
  RefreshResponse,
  RegisterDeviceRequest,
  ChangeChargePointSiteRequest,
  FreeVendTagRequest,
  RegistryChargePoint,
  RegistryChargePointPage,
  RfidCard,
  RfidCardPage,
  RfidCardQuery,
  ResetRequest,
  ResetResponse,
  AssignSessionRequest,
  CloseSessionRequest,
  ResolveSessionRequest,
  SessionDecisionResponse,
  SessionQueue,
  SessionQueuePage,
  RevenueQuery,
  RevenueReport,
  SessionsActiveError,
  NoteRequest,
  SetRoleRequest,
  SitePage,
  UpdateUserRequest,
  UserAccount,
  SiteAssignmentEvent,
  SiteAssignmentList,
  SiteAssignmentResult,
  AuditEventPage,
  ChangePasswordRequest,
  MyProfile,
  ResetPasswordRequest,
  ResetPasswordResponse,
  SendResetLinkResponse,
  TokenPair,
  UpdateMyProfileRequest,
  UserQuery,
  TariffBoard,
  TariffPlanCreate,
  TariffPlanDetail,
  TariffPlanPage,
  TariffPlanQuery,
  TransactionPage,
  TransactionQuery,
  UpdateRfidCardRequest,
  UserAccountPage,
  FaultStats,
  HomeSummary,
  AdminVehicleModel,
  VehicleModelInput,
  AdminChargePointModel,
  ChargePointModelInput,
  ImportResult,
  PricingTemplatesResponse,
  SimulatePricingRequest,
  SimulatePricingResponse,
  CompetitorPriceList,
  PricingLabSimulation,
  PricingLabSimulationRequest,
  TariffPlan,
  TariffVersion,
  TariffVersionCreate,
  TariffVersionPage,
  TariffVersionQuery,
  TariffVersionUpdate,
  TariffVersionPublish,
  RemoteStartDriver,
  SessionDetailView,
  SessionOcppFramePage,
  SessionOcppFrameView,
  SessionTelemetrySeries,
  SessionListQuery,
  SessionRowPage,
  SessionStatusHistory,
} from '@powerme/shared';
import {
  loggedOut,
  passwordChanged,
  passwordChangeRequired,
  tokenRefreshed,
  tokensReplaced,
  type AuthState,
} from '../auth/authSlice';
import { env } from '../config/env';
import { sortQuery, type Sort } from '../search/sort';

/** Rows per page on screen 21. */
export const FAULT_PAGE_SIZE = 10;
/** Rows per page of the "Báo cáo chờ xác minh" section of screen 21. */
export const WAITING_REPORT_PAGE_SIZE = 10;
/** Rows per page on screen 23. */
export const SESSION_PAGE_SIZE = 10;
/** Rows per page on screen 18. */
export const CHARGE_POINT_PAGE_SIZE = 10;
/** Rows per page of the transaction list on screen 35. */
export const TRANSACTION_PAGE_SIZE = 10;
/** Rows per page of each Billing Exceptions list. */
export const BILLING_PAGE_SIZE = 10;
/** Rows per page of "Model trụ". */
export const MODEL_PAGE_SIZE = 20;
/** Rows per page on screen 30. */
export const RFID_PAGE_SIZE = 10;
/** Rows per page on screen 28. */
export const USER_PAGE_SIZE = 10;
/** ADR-0035: rows per page of the master Admin's account audit log. */
export const AUDIT_PAGE_SIZE = 20;
/** T228: rows per page of each customer-page tab. */
export const CUSTOMER_PAGE_SIZE = 10;

function customerPath({ id, page = 1 }: CustomerPageQuery, view: string) {
  return `admin/v1/users/${id}/${view}?page=${page}&page_size=${CUSTOMER_PAGE_SIZE}`;
}
/** Rows per page on screen 31. */
export const NETWORK_PAGE_SIZE = 10;
/** Rows per page of the device registry. */
export const REGISTRY_PAGE_SIZE = 10;
/** Rows per page of "Chờ kích hoạt" on the charge point list. */
export const UNASSIGNED_PAGE_SIZE = 5;
/** Rows per page of screen 19 "Kích hoạt trụ". */
export const ACTIVATION_PAGE_SIZE = 10;
/** Rows per page of the admin "Trạm & trụ" screen (paged on the server, T224). */
export const ADMIN_SITE_PAGE_SIZE = 10;
/** T224: one request loads every site for the site picker (CSMS maximum). */
export const SITE_PICKER_SIZE = 500;
/** T224: rows per page of the "Sự cố" tab of a station page. */
export const SITE_FAULT_PAGE_SIZE = 10;
/** Serial suggestions shown under the serial field of the onboarding page. */
export const SERIAL_SUGGESTION_SIZE = 10;
/** Matches shown by the driver picker of screen 30. */
export const DRIVER_SEARCH_SIZE = 10;

/** T223: rows per page of the "Phiên sạc" lists. */
export const SESSION_LIST_PAGE_SIZE = 20;
/** Giả lập giá: settled sessions per page. */
export const SETTLED_PAGE_SIZE = 10;
/** T223: which API a session screen reads. */
export type SessionScope = 'operator' | 'admin';

/** T223: query string of the session lists (empty values left out, fixed key order). */
export function sessionListSearch(q: SessionListQuery): string {
  const p = new URLSearchParams();
  const keys = [
    'q',
    'status',
    'payment_mode',
    'site_id',
    'charge_point_id',
    'connector_id',
    'driver_id',
    'rfid_card_id',
    'from',
    'to',
  ] as const;
  for (const k of keys) {
    const v = q[k]?.trim();
    if (v) p.set(k, v);
  }
  if (q.needs_action) p.set('needs_action', 'true');
  p.set('page', String(q.page ?? 1));
  p.set('page_size', String(q.page_size ?? SESSION_LIST_PAGE_SIZE));
  return p.toString();
}

/** Screen 18 map (FE-03c): one request of up to the contract maximum, no pager. */
export const CHARGE_POINT_MAP_SIZE = 100;

/** Screen 18 filters; omitted = all (decommissioned hidden by the server, D24). */
export interface ChargePointFilter {
  lifecycle?: ChargePointLifecycle;
  online?: boolean;
  page: number;
  /** Station page (FE-07): only this Charging Station's charge points. */
  siteId?: string;
  /** Default CHARGE_POINT_PAGE_SIZE; the station page and the map ask for up to 100. */
  pageSize?: number;
  sort?: Sort;
  /** FE-07 searches: charge point code / serial / id, and station code / name / id, separately. */
  chargePointQ?: string;
  siteQ?: string;
}

/** One catalog model of GET admin/v1/charge-point-models (QA-17, T173). */
export type ChargePointModel = AdminChargePointModel;
export interface ChargePointModelFilter {
  q?: string;
  connector_type?: string;
  active?: 'true' | 'false';
  sort?: Sort;
}
export interface ChargePointModelPage {
  items: ChargePointModel[];
  total: number;
  page: number;
  page_size: number;
}

/** T226: the charge point detail page serves both areas; read routes exist under each. */
export type DetailScope = 'operator' | 'admin';
interface ScopedId {
  scope: DetailScope;
  id: string;
}
/** T226: one server page of a connector history route, with its filters (applied on the server). */
type ScopedPage<Q> = ScopedId & Q & { page: number };
/** Rows per page of the connector history tabs: one pager, the server pages and filters. */
export const CONNECTOR_HISTORY_PAGE_SIZE = 10;

/** `?page=&page_size=` plus every filter that is set, for a connector history route. */
function historyUrl(
  path: string,
  { scope, id, page, ...filters }: ScopedPage<object>,
  of: 'connectors' | 'charge-points' = 'connectors',
) {
  const p = new URLSearchParams({
    page: String(page),
    page_size: String(CONNECTOR_HISTORY_PAGE_SIZE),
  });
  for (const [key, value] of Object.entries(filters)) if (value) p.set(key, String(value));
  return `${scope}/v1/${of}/${id}/${path}?${p}`;
}

/** GET …/charge-points/{id}/metrics (7 and 30 days, whole charge point and per connector). */
export interface OperatorMetrics {
  items: {
    days: number;
    connector_no: number | null;
    uptime_pct: number | null;
    utilisation_pct: number | null;
    fault_count: number;
    failed_start_pct: number | null;
  }[];
}

export interface ApiError {
  /** HTTP status, or 'network' when the CSMS could not be reached. */
  status: number | 'network';
  code?: string;
  retryAfterS?: number;
  /** Sessions a Reset would cut (409 `sessions_active`, D40). */
  sessions?: SessionsActiveError['sessions'];
  /** The CSMS's own explanation; shown only where a route documents it as user-facing text. */
  detail?: string;
  /** T173: 422 `import_invalid` still lists each row's result and errors. */
  importResult?: ImportResult;
  /** T228: 409 `account_closure_blocked` lists what still blocks closing the account. */
  blockers?: ClosureBlocker[];
}

/** T252: OCPP frames per page on the session's "Bản tin OCPP" tab. */
export const FRAME_PAGE_SIZE = 50;

const SESSION_ENDED = new Set(['account_locked', 'operator_inactive', 'forbidden']);

const raw = fetchBaseQuery({
  baseUrl: `${window.location.origin}${env.apiBase}`,
  prepareHeaders: (headers, { getState }) => {
    const auth = (getState() as { auth: AuthState }).auth;
    if (auth.token) headers.set('Authorization', `Bearer ${auth.token}`);
    return headers;
  },
});

type Raw = typeof raw;
const authOf = (api: Parameters<Raw>[1]) => (api.getState() as { auth: AuthState }).auth;

/** One refresh at a time: every request that hit 401 meanwhile waits on the same call. */
let refreshing: Promise<'ok' | 'failed' | 'network'> | null = null;

function refreshAccess(api: Parameters<Raw>[1], extra: Parameters<Raw>[2]) {
  const refreshToken = authOf(api).refreshToken;
  if (!refreshToken) return Promise.resolve('failed' as const);
  refreshing ??= (async () => {
    const r = await raw(
      { url: 'auth/v1/refresh', method: 'POST', body: { refresh_token: refreshToken } },
      api,
      extra,
    );
    if (r.data) {
      api.dispatch(tokenRefreshed(r.data as RefreshResponse));
      return 'ok' as const;
    }
    return r.error?.status === 'FETCH_ERROR' ? ('network' as const) : ('failed' as const);
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

const baseQuery: BaseQueryFn<string | FetchArgs, unknown, ApiError> = async (args, api, extra) => {
  const url = typeof args === 'string' ? args : args.url;
  const sent = authOf(api).token;
  let result = await raw(args, api, extra);
  if (result.error?.status === 401 && !url.startsWith('auth/')) {
    // Another request may already have renewed the token while this one was in flight.
    const current = authOf(api).token;
    const renewed = current && current !== sent ? 'ok' : await refreshAccess(api, extra);
    if (renewed === 'ok') result = await raw(args, api, extra);
    else if (renewed === 'network')
      return { error: { status: 'network' }, meta: result.meta } as { error: ApiError };
  }
  if (!result.error) return { data: result.data, meta: result.meta };
  const e = result.error;
  const status =
    typeof e.status === 'number' ? e.status : 'originalStatus' in e ? e.originalStatus : 'network';
  const body = ('data' in e ? e.data : undefined) as
    (Partial<ApiErrorBody> & Partial<SessionsActiveError>) | undefined;
  const retry = Number(result.meta?.response?.headers.get('Retry-After'));
  const error: ApiError = {
    status,
    ...(typeof body?.error === 'string' ? { code: body.error } : {}),
    ...(retry > 0 ? { retryAfterS: retry } : {}),
    ...(Array.isArray(body?.sessions) ? { sessions: body.sessions } : {}),
    ...(typeof body?.detail === 'string' ? { detail: body.detail } : {}),
    ...(body?.error === 'import_invalid' && Array.isArray((body as Partial<ImportResult>).rows)
      ? { importResult: body as unknown as ImportResult }
      : {}),
    ...(body?.error === 'account_closure_blocked' &&
    Array.isArray((body as { blockers?: unknown }).blockers)
      ? { blockers: (body as { blockers: ClosureBlocker[] }).blockers }
      : {}),
  };
  if (
    !url.startsWith('auth/') &&
    (status === 401 || (status === 403 && SESSION_ENDED.has(error.code ?? '')))
  )
    api.dispatch(loggedOut());
  // T272: the API holds every call until the first password is changed; the guard shows that screen.
  if (status === 403 && error.code === 'password_change_required')
    api.dispatch(passwordChangeRequired());
  return { error, meta: result.meta };
};

export const api = createApi({
  reducerPath: 'api',
  baseQuery,
  tagTypes: [
    'Fault',
    'Summary',
    'ChargePoint',
    'Session',
    'Revenue',
    'AdminSummary',
    'RfidCard',
    'Registry',
    'Network',
    'Tariff',
    'Promotion',
    'User',
    'Me',
    'Billing',
    'PendingActivation',
    'AdminSite',
    'SiteStatus',
    'VehicleModel',
    'ChargePointModel',
    'AdminSession',
    'Customer',
    // T236
    'PiiAccessLog',
    // T226
    'ChargePointHistory',
    'ConnectorHistory',
    // T257
    'TariffVersion',
  ],
  endpoints: (b) => ({
    login: b.mutation<LoginResponse, LoginRequest>({
      query: (body) => ({ url: 'auth/v1/login', method: 'POST', body }),
    }),
    operatorMe: b.query<DashboardMe, void>({ query: () => 'operator/v1/me' }),
    adminMe: b.query<DashboardMe, void>({ query: () => 'admin/v1/me' }),
    // Screen 27 (FE-14, UC-ADM-07): platform counts.
    adminSummary: b.query<AdminSummary, void>({
      query: () => 'admin/v1/summary',
      providesTags: ['AdminSummary'],
    }),
    // Screen 21 (FE-04b, UC-OPS-03): FaultEvents of the signed-in staff's Operator.
    // One page of the server's order (D39); `page` is 1-based. T226: `scope: 'admin'` reads the
    // same list over every Operator (Admin charge point page, read only).
    operatorFaults: b.query<
      OperatorFaultList,
      {
        status: FaultListStatus;
        page: number;
        chargePointId?: string;
        severity?: FaultSeverity;
        scope?: DetailScope;
        /** Admin only: one station. */
        siteId?: string;
        /** Raised in [from, to), ISO instants. */
        from?: string;
        to?: string;
        sort?: Sort;
      }
    >({
      query: ({
        status,
        page,
        chargePointId,
        severity,
        scope = 'operator',
        siteId,
        from,
        to,
        sort,
      }) =>
        `${scope}/v1/faults?status=${status}&page=${page}&page_size=${FAULT_PAGE_SIZE}` +
        (chargePointId ? `&charge_point_id=${chargePointId}` : '') +
        (severity ? `&severity=${severity}` : '') +
        (siteId ? `&site_id=${siteId}` : '') +
        (from ? `&from=${encodeURIComponent(from)}` : '') +
        (to ? `&to=${encodeURIComponent(to)}` : '') +
        sortQuery(sort),
      providesTags: ['Fault'],
    }),
    // Screen 21, "Báo cáo chờ xác minh" (WF-04): driver reports still below BR-P42. Tagged Fault so
    // a fault action refetches it too.
    rejectFaultReport: b.mutation<{ id: string }, string>({
      query: (id) => ({ url: `operator/v1/fault-reports/${id}/reject`, method: 'POST' }),
      invalidatesTags: ['Fault'],
    }),
    waitingFaultReports: b.query<WaitingFaultReportList, { page: number }>({
      query: ({ page }) =>
        `operator/v1/fault-reports?status=waiting&page=${page}&page_size=${WAITING_REPORT_PAGE_SIZE}`,
      providesTags: ['Fault'],
    }),
    // Fault actions also change the open-fault tiles of screen 17.
    // Screen 21 fault detail page (both areas): reports, raising StatusNotification, resets,
    // affected session, timeline.
    faultDetail: b.query<OperatorFaultDetail, ScopedId>({
      query: ({ scope, id }) => `${scope}/v1/faults/${id}`,
      providesTags: ['Fault'],
    }),
    acknowledgeFault: b.mutation<FaultActionResponse, string>({
      query: (id) => ({ url: `operator/v1/faults/${id}/acknowledge`, method: 'POST' }),
      invalidatesTags: ['Fault', 'Summary'],
    }),
    resetFault: b.mutation<ResetResponse, { id: string } & ResetRequest>({
      query: ({ id, ...body }) => ({ url: `operator/v1/faults/${id}/reset`, method: 'POST', body }),
      invalidatesTags: ['Fault', 'Summary'],
    }),
    closeFault: b.mutation<FaultActionResponse, string>({
      query: (id) => ({ url: `operator/v1/faults/${id}/close`, method: 'POST' }),
      invalidatesTags: ['Fault', 'Summary'],
    }),
    // Screens 17 / 18 (FE-03, UC-OPS-02): the Operator's charge points and their live status.
    // T246: every assigned station, or one (`siteId`).
    operatorSummary: b.query<OperatorSummary, { siteId?: string } | void>({
      query: (arg) => `operator/v1/summary${arg?.siteId ? `?site_id=${arg.siteId}` : ''}`,
      providesTags: ['Summary'],
    }),
    operatorChargePoints: b.query<ChargePointPage, ChargePointFilter>({
      query: ({
        lifecycle,
        online,
        page,
        siteId,
        chargePointQ,
        siteQ,
        pageSize = CHARGE_POINT_PAGE_SIZE,
        sort,
      }) => {
        const q = new URLSearchParams();
        if (siteId) q.set('site_id', siteId);
        if (chargePointQ?.trim()) q.set('charge_point_q', chargePointQ.trim());
        if (siteQ?.trim()) q.set('site_q', siteQ.trim());
        if (lifecycle) q.set('lifecycle', lifecycle);
        if (online !== undefined) q.set('online', String(online));
        q.set('page', String(page));
        q.set('page_size', String(pageSize));
        return `operator/v1/charge-points?${q}${sortQuery(sort)}`;
      },
      providesTags: ['ChargePoint'],
    }),
    // Screen 20 (FE-05): one charge point, its open faults and latest commands.
    operatorCommand: b.mutation<
      { status?: string; outcome?: string },
      { id: string; action: 'reset' | 'stop' | 'start'; body: Record<string, unknown> }
    >({
      query: ({ id, action, body }) => ({
        url: `operator/v1/charge-points/${id}/commands/${action}`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['ChargePoint'],
    }),
    // FR-10 "Bắt đầu sạc hộ" (T226): driver autosuggest, part of the name or email (≥ 2 chars).
    remoteStartDrivers: b.query<{ items: RemoteStartDriver[] }, { id: string; query: string }>({
      query: ({ id, query }) => ({
        url: `operator/v1/charge-points/${id}/commands/driver`,
        method: 'POST',
        body: { query },
      }),
      keepUnusedDataFor: 0,
    }),
    operatorMetrics: b.query<OperatorMetrics, string>({
      query: (id) => `operator/v1/charge-points/${id}/metrics`,
    }),
    operatorChargePoint: b.query<OperatorChargePointDetail, string>({
      query: (id) => `operator/v1/charge-points/${id}`,
      providesTags: ['ChargePoint', 'Fault'],
    }),
    // Screen 19 "Kích hoạt trụ" (T174): staff activate a charge point the admin registered
    // at their assigned site; the password comes back once. It then shows on 17 / 18 as awaiting connection.
    operatorSites: b.query<SitePage, void>({
      query: () => 'operator/v1/sites?page_size=100',
      providesTags: ['SiteStatus'],
    }),
    activateChargePoint: b.mutation<OnboardResult, string>({
      query: (id) => ({
        url: `operator/v1/charge-points/${id}/activate`,
        method: 'POST',
        body: {},
      }),
      invalidatesTags: ['ChargePoint', 'Summary', 'PendingActivation', 'Registry'],
    }),
    // Charge points registered at the assigned site and not activated yet (screen 19 and the
    // "Chờ kích hoạt" block of the charge point list); `q` = serial or model prefix.
    pendingActivation: b.query<
      RegistryChargePointPage,
      { page: number; q?: string; pageSize?: number }
    >({
      query: ({ page, q, pageSize = UNASSIGNED_PAGE_SIZE }) => {
        const p = new URLSearchParams();
        if (q?.trim()) p.set('q', q.trim());
        p.set('page', String(page));
        p.set('page_size', String(pageSize));
        return `operator/v1/charge-points/unassigned?${p}`;
      },
      providesTags: ['PendingActivation'],
    }),
    // A new password for a charge point still waiting for its first connection ("Cấp lại mật khẩu").
    reissueCredential: b.mutation<OnboardResult, string>({
      query: (id) => ({
        url: `operator/v1/charge-points/${id}/credential`,
        method: 'POST',
        body: {},
      }),
    }),
    // T177 (STM-3 #4 / #5): take a charge point out of service or return it. T225: reason
    // required; Admin calls the same action on /admin (any site). `warning` = the charge point did
    // not accept ChangeAvailability (the lifecycle changed anyway).
    setChargePointInService: b.mutation<
      ChargePointLifecycleResult,
      { id: string; action: 'disable' | 'enable'; reason: string; scope?: DetailScope }
    >({
      query: ({ id, action, reason, scope = 'operator' }) => ({
        url: `${scope}/v1/charge-points/${id}/${action}`,
        method: 'POST',
        body: { reason },
      }),
      invalidatesTags: [
        'ChargePoint',
        'Summary',
        'ChargePointHistory',
        'Registry',
        'Network',
        'AdminSite',
      ],
    }),
    // QA-23: manager sửa thông số trụ (kW trụ, loại và kW từng súng) — chỉ DB CSMS.
    updateChargePointSpecs: b.mutation<
      ChargePointSpecs,
      { id: string; body: ChargePointSpecsInput }
    >({
      query: ({ id, body }) => ({
        url: `operator/v1/charge-points/${id}/specs`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: ['ChargePoint', 'ConnectorHistory'],
    }),
    // T210c "Bảng giá & khuyến mãi": price history (create only) and promotions. `operatorId` set = the
    // Admin route of that Operator (company default + every site); absent = the Operator account's
    // own route (its site, and the default read-only).
    tariffPlans: b.query<TariffPlanPage, TariffPlanQuery & { operatorId?: string }>({
      query: ({ operatorId, ...params }) => ({
        url: `${pricingBase(operatorId)}/tariff-plans`,
        params: definedParams(params),
      }),
      providesTags: ['Tariff'],
    }),
    tariffPlan: b.query<TariffPlanDetail, { operatorId?: string; id: string }>({
      query: ({ operatorId, id }) => `${pricingBase(operatorId)}/tariff-plans/${id}`,
      providesTags: ['Tariff'],
    }),
    tariffBoard: b.query<TariffBoard, { operatorId?: string; siteId?: string }>({
      query: ({ operatorId, siteId }) => ({
        url: `${pricingBase(operatorId)}/tariff-plans/current`,
        ...(siteId ? { params: { site_id: siteId } } : {}),
      }),
      providesTags: ['Tariff'],
    }),
    createTariffPlan: b.mutation<TariffPlanDetail, TariffPlanCreate & { operatorId?: string }>({
      query: ({ operatorId, ...body }) => ({
        url: `${pricingBase(operatorId)}/tariff-plans`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Tariff'],
    }),
    useDefaultTariff: b.mutation<
      TariffBoard,
      { operatorId?: string; siteId?: string; effective_from: string }
    >({
      query: ({ operatorId, siteId, effective_from }) => ({
        url: `${pricingBase(operatorId)}/tariff-plans/use-default`,
        method: 'POST',
        body: { effective_from, ...(siteId ? { site_id: siteId } : {}) },
      }),
      invalidatesTags: ['Tariff'],
    }),
    // T210 review: filters and paging run on the server, so every promotion is reachable. The
    // Operator route reads (T209); writes are the Admin's.
    promotions: b.query<PromotionPage, PromotionQuery>({
      query: ({ operatorId, ...params }) => ({
        url: `${pricingBase(operatorId)}/promotions`,
        params: definedParams(params),
      }),
      providesTags: ['Promotion'],
    }),
    createPromotion: b.mutation<Promotion, { operatorId: string } & PromotionCreate>({
      query: ({ operatorId, ...body }) => ({
        url: `admin/v1/operators/${operatorId}/promotions`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Promotion'],
    }),
    updatePromotion: b.mutation<Promotion, { operatorId: string; id: string } & PromotionPatch>({
      query: ({ operatorId, id, ...body }) => ({
        url: `admin/v1/operators/${operatorId}/promotions/${id}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Promotion'],
    }),
    deactivatePromotion: b.mutation<Promotion, { operatorId: string; id: string }>({
      query: ({ operatorId, id }) => ({
        url: `admin/v1/operators/${operatorId}/promotions/${id}/deactivate`,
        method: 'POST',
        body: {},
      }),
      invalidatesTags: ['Promotion'],
    }),
    // Screen 23 (FE-12, UC-OPS-05): unattributed / review queues and the Operator's decisions.
    // A decision also changes the queue counts on screen 17.
    operatorSessions: b.query<SessionQueuePage, { queue: SessionQueue; page: number }>({
      query: ({ queue, page }) =>
        `operator/v1/sessions?queue=${queue}&page=${page}&page_size=${SESSION_PAGE_SIZE}`,
      providesTags: ['Session'],
    }),
    assignmentOptions: b.query<
      { items: { id: string; full_name: string; email: string }[]; amount_vnd: number | null },
      { id: string; query: string }
    >({
      query: ({ id, query }) => ({
        url: `operator/v1/sessions/${id}/assignment-options`,
        method: 'POST',
        body: { query },
      }),
      keepUnusedDataFor: 0,
    }),
    assignSession: b.mutation<
      SessionDecisionResponse,
      { id: string; expected_amount_vnd?: number } & AssignSessionRequest
    >({
      query: ({ id, ...body }) => ({
        url: `operator/v1/sessions/${id}/assign`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Session', 'Summary'],
    }),
    closeSession: b.mutation<SessionDecisionResponse, { id: string } & CloseSessionRequest>({
      query: ({ id, ...body }) => ({
        url: `operator/v1/sessions/${id}/close`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Session', 'Summary'],
    }),
    resolveSession: b.mutation<SessionDecisionResponse, { id: string } & ResolveSessionRequest>({
      query: ({ id, ...body }) => ({
        url: `operator/v1/sessions/${id}/resolve`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Session', 'Summary'],
    }),
    // Screens 25 / 35 (FE-07, UC-OPS-09 / UC-ADM-10): revenue report of T108 (BR-P46).
    revenue: b.query<RevenueReport, { scope: RevenueScope; view?: RevenueView } & RevenueQuery>({
      query: ({ scope, view, ...q }) =>
        `${scope}/v1/revenue?${revenueSearch(q)}${view ? `&${pageSearch(view)}` : ''}`,
      providesTags: ['Revenue'],
    }),
    // Home pages (screens 17 / 27): revenue cards and the 30-day trend, summed on the server.
    homeSummary: b.query<HomeSummary, { scope: RevenueScope; siteId?: string }>({
      query: ({ scope, siteId }) => `${scope}/v1/home-summary${siteId ? `?site_id=${siteId}` : ''}`,
      providesTags: ['Revenue'],
    }),
    // Home pages (screens 17 / 27): faults raised per day, by severity and kind, in a period.
    faultStats: b.query<
      FaultStats,
      { scope: RevenueScope; from: string; to: string; siteId?: string }
    >({
      query: ({ scope, from, to, siteId }) =>
        `${scope}/v1/faults/stats?${new URLSearchParams({
          from,
          to,
          ...(siteId ? { site_id: siteId } : {}),
        }).toString()}`,
      providesTags: ['Fault'],
    }),
    // Same parameters and query as the JSON (contract: "CSV khớp màn hình"). A mutation so it goes
    // through baseQuery (Bearer + refresh on 401) and is never cached; the body is the CSV text.
    revenueCsv: b.mutation<string, { scope: RevenueScope } & RevenueQuery>({
      query: ({ scope, ...q }) => ({
        url: `${scope}/v1/revenue.csv?${revenueSearch(q)}`,
        responseHandler: (r) => (r.ok ? r.text() : r.json()),
      }),
    }),
    // Screen 35 (UC-ADM-10): transaction list of T108b, one stopped session per row (contract §4.1).
    adminTransactions: b.query<TransactionPage, TransactionQuery & { page: number; sort?: Sort }>({
      query: ({ page, sort, ...q }) =>
        `admin/v1/transactions?${transactionSearch(q)}&page=${page}&page_size=${TRANSACTION_PAGE_SIZE}${sortQuery(sort)}`,
      providesTags: ['Revenue'],
    }),
    // Same filters, no paging (page / page_size → 400); whole filtered set plus a TOTAL line.
    adminTransactionsCsv: b.mutation<string, TransactionQuery>({
      query: (q) => ({
        url: `admin/v1/transactions.csv?${transactionSearch(q)}`,
        responseHandler: (r) => (r.ok ? r.text() : r.json()),
      }),
    }),
    // Screen 30 (T161, UC-ADM-04): RFID card registry of T146 (contract §3.8a). A change also
    // changes the card counts of screen 27 (T161 point 5).
    adminRfidCard: b.query<RfidCard, string>({
      query: (id) => `admin/v1/rfid-cards/${id}`,
      providesTags: ['RfidCard'],
    }),
    adminRfidCards: b.query<RfidCardPage, RfidCardQuery & { page: number; sort?: Sort }>({
      query: ({ page, sort, ...f }) => {
        const p = new URLSearchParams();
        if (f.status) p.set('status', f.status);
        if (f.card_kind) p.set('card_kind', f.card_kind);
        if (f.q?.trim()) p.set('q', f.q.trim());
        p.set('page', String(page));
        p.set('page_size', String(RFID_PAGE_SIZE));
        return `admin/v1/rfid-cards?${p}${sortQuery(sort)}`;
      },
      providesTags: ['RfidCard'],
    }),
    createRfidCard: b.mutation<RfidCard, CreateRfidCardRequest>({
      query: (body) => ({ url: 'admin/v1/rfid-cards', method: 'POST', body }),
      invalidatesTags: ['RfidCard', 'AdminSummary'],
    }),
    updateRfidCard: b.mutation<RfidCard, { id: string } & UpdateRfidCardRequest>({
      query: ({ id, ...body }) => ({ url: `admin/v1/rfid-cards/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['RfidCard', 'AdminSummary'],
    }),
    // Device registry: registered charge points of the whole platform, newest first. Registering
    // one also changes the charge point counts of the admin home page.
    adminRegistry: b.query<
      RegistryChargePointPage,
      {
        page: number;
        lifecycle?: ChargePointLifecycle;
        q?: string;
        siteId?: string;
        modelId?: string;
        sort?: Sort;
      }
    >({
      query: ({ page, lifecycle, q, siteId, modelId, sort }) => {
        const p = new URLSearchParams();
        if (siteId) p.set('site_id', siteId);
        if (modelId) p.set('model_id', modelId);
        if (lifecycle) p.set('lifecycle', lifecycle);
        if (q?.trim()) p.set('q', q.trim());
        p.set('page', String(page));
        p.set('page_size', String(REGISTRY_PAGE_SIZE));
        return `admin/v1/charge-points?${p}${sortQuery(sort)}`;
      },
      providesTags: ['Registry'],
    }),
    changeChargePointSite: b.mutation<
      RegistryChargePoint,
      { id: string; body: ChangeChargePointSiteRequest }
    >({
      query: ({ id, body }) => ({ url: `admin/v1/charge-points/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Registry', 'AdminSite', 'Network', 'ChargePoint'],
    }),
    // T196 (UC-ADM-05): set or clear (null) the charge point's free-vend idTag.
    setFreeVendTag: b.mutation<RegistryChargePoint, { id: string; body: FreeVendTagRequest }>({
      query: ({ id, body }) => ({
        url: `admin/v1/charge-points/${id}/free-vend-tag`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: ['Registry', 'ChargePoint'],
    }),
    registerDevice: b.mutation<RegistryChargePoint, RegisterDeviceRequest>({
      query: (body) => ({ url: 'admin/v1/charge-points', method: 'POST', body }),
      invalidatesTags: ['Registry', 'AdminSummary'],
    }),
    // Screen 31 (FE-18, UC-ADM-07): every Operator's charge points, live; and the Operators.
    adminNetwork: b.query<
      NetworkChargePointPage,
      NetworkQuery & { page: number; pageSize?: number; sort?: Sort }
    >({
      query: ({ page, pageSize = NETWORK_PAGE_SIZE, sort, ...f }) => {
        const p = new URLSearchParams();
        if (f.operator_id) p.set('operator_id', f.operator_id);
        if (f.site_id) p.set('site_id', f.site_id);
        if (f.charge_point_q?.trim()) p.set('charge_point_q', f.charge_point_q.trim());
        if (f.site_q?.trim()) p.set('site_q', f.site_q.trim());
        if (f.lifecycle) p.set('lifecycle', f.lifecycle);
        if (f.online !== undefined) p.set('online', String(f.online));
        p.set('page', String(page));
        p.set('page_size', String(pageSize));
        return `admin/v1/network/charge-points?${p}${sortQuery(sort)}`;
      },
      providesTags: ['Network'],
    }),
    adminOperators: b.query<PlatformOperatorPage, void>({
      query: () => 'admin/v1/operators?page_size=100',
    }),
    // Ô lọc "Đơn vị vận hành": tìm trên server, không giới hạn 100 đơn vị.
    searchOperators: b.query<
      PlatformOperatorPage,
      { q?: string; page?: number; page_size?: number }
    >({
      query: ({ q, page = 1, page_size = 20 }) => {
        const p = new URLSearchParams({ page: String(page), page_size: String(page_size) });
        if (q?.trim()) p.set('q', q.trim());
        return `admin/v1/operators?${p}`;
      },
    }),
    // "Trạm & trụ" (QA-25): sites with charge point counts, and provisioning N charge points by
    // catalog model. New charge points also show on the registry, network and home counts.
    // T224: filters and paging on the server; no argument = the first page of 50.
    listAdminSites: b.query<AdminSiteList, (AdminSiteQuery & { sort?: Sort }) | void>({
      query: (f) => `admin/v1/sites${adminSiteSearch(f ?? {})}`,
      providesTags: ['AdminSite', 'SiteStatus'],
    }),
    // ---- T224: station page (Admin and Operator): one site, status, history, faults, tariff ----
    getAdminSite: b.query<AdminSite, string>({
      query: (id) => `admin/v1/sites/${id}`,
      providesTags: ['AdminSite', 'SiteStatus'],
    }),
    changeSiteStatus: b.mutation<
      SiteStatusResult,
      { scope: RevenueScope; siteId: string; action: SiteStatusAction; reason: string }
    >({
      query: ({ scope, siteId, action, reason }) => ({
        url: `${scope}/v1/sites/${siteId}/${action}`,
        method: 'POST',
        body: { reason },
      }),
      invalidatesTags: ['SiteStatus'],
    }),
    siteStatusEvents: b.query<SiteStatusEventList, { scope: RevenueScope; siteId: string }>({
      query: ({ scope, siteId }) => `${scope}/v1/sites/${siteId}/status-events`,
      providesTags: ['SiteStatus'],
    }),
    siteFaults: b.query<
      SiteFaultList,
      { scope: RevenueScope; siteId: string } & SiteFaultQuery & { page: number }
    >({
      query: ({ scope, siteId, page, status, from, to }) => {
        const p = new URLSearchParams();
        if (status) p.set('status', status);
        if (from) p.set('from', from);
        if (to) p.set('to', to);
        p.set('page', String(page));
        p.set('page_size', String(SITE_FAULT_PAGE_SIZE));
        return `${scope}/v1/sites/${siteId}/faults?${p}`;
      },
      providesTags: ['Fault'],
    }),
    // Admin read of a site's tariff (the site's own schedule, or the Operator default).
    operatorTariffs: b.query<TariffScheduleView, string>({
      query: (siteId) => ({ url: 'operator/v1/tariffs', params: { site_id: siteId } }),
      providesTags: ['Tariff'],
    }),
    adminSiteTariffs: b.query<TariffScheduleView, { operatorId: string; siteId: string }>({
      query: ({ operatorId, siteId }) => ({
        url: `admin/v1/operators/${operatorId}/tariffs`,
        params: { site_id: siteId },
      }),
      providesTags: ['Tariff'],
    }),
    // ---- end T224 ----
    // "Tạo trạm": Vietmap address suggestions and their coordinates (key stays on the CSMS).
    placeSuggestions: b.query<
      { items: AddressSuggestion[] },
      { q: string; latitude?: number; longitude?: number }
    >({
      query: (params) => ({ url: 'admin/v1/places/autocomplete', params }),
      keepUnusedDataFor: 120,
    }),
    /** Addresses at a point, nearest first (map click / typed coordinates → address). */
    reversePlace: b.query<{ items: AddressSuggestion[] }, { latitude: number; longitude: number }>({
      query: (params) => ({ url: 'admin/v1/places/reverse', params }),
      keepUnusedDataFor: 120,
    }),
    resolvePlace: b.query<ResolvedPlace, string>({
      query: (ref_id) => ({ url: 'admin/v1/places/resolve', params: { ref_id } }),
    }),
    createAdminSite: b.mutation<ProvisionSiteResult, CreateSiteRequest>({
      query: (body) => ({ url: 'admin/v1/sites', method: 'POST', body }),
      invalidatesTags: ['AdminSite', 'Registry', 'Network', 'AdminSummary'],
    }),
    // T207: edit a site; site_code stays (BR-P53). Display codes do not change.
    updateAdminSite: b.mutation<AdminSite, { siteId: string } & UpdateSiteRequest>({
      query: ({ siteId, ...body }) => ({ url: `admin/v1/sites/${siteId}`, method: 'PATCH', body }),
      invalidatesTags: ['AdminSite', 'Network'],
    }),
    addSiteChargePoints: b.mutation<
      ProvisionSiteResult,
      { siteId: string } & AddSiteChargePointsRequest
    >({
      query: ({ siteId, ...body }) => ({
        url: `admin/v1/sites/${siteId}/charge-points`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['AdminSite', 'Registry', 'Network', 'AdminSummary'],
    }),
    // T223: "Phiên sạc" list and detail (Operator: own site, Admin: platform). Filters, status
    // history and the detail fields of T221 / T222; tagged so screen 23 decisions and T151
    // corrections refresh them.
    sessionList: b.query<SessionRowPage, { scope: SessionScope; sort?: Sort } & SessionListQuery>({
      query: ({ scope, sort, ...q }) =>
        `${scope}/v1/sessions?${sessionListSearch(q)}${sortQuery(sort)}`,
      providesTags: ['Session', 'AdminSession'],
    }),
    // T234: Price Simulator — every amount comes from the CSMS (same path as settlement).
    getPricingTemplates: b.query<PricingTemplatesResponse, void>({
      query: () => 'admin/v1/pricing/templates',
    }),
    simulatePricing: b.mutation<SimulatePricingResponse, SimulatePricingRequest>({
      query: (body) => ({ url: 'admin/v1/pricing/simulate', method: 'POST', body }),
    }),
    // T257 Pricing Lab (Admin): draft prices, simulation over past sessions, competitor prices.
    // Saving, deleting or publishing a draft refreshes the draft list; publishing also the prices.
    tariffVersions: b.query<TariffVersionPage, TariffVersionQuery>({
      query: (q) => ({ url: 'admin/v1/tariff-versions', params: definedParams({ ...q }) }),
      providesTags: ['TariffVersion'],
    }),
    // Read again just before publishing (lazy, never from cache); no tag, so saving or publishing
    // does not refetch it on its own.
    tariffVersion: b.query<TariffVersion, string>({
      query: (id) => `admin/v1/tariff-versions/${id}`,
    }),
    createTariffVersion: b.mutation<TariffVersion, TariffVersionCreate>({
      query: (body) => ({ url: 'admin/v1/tariff-versions', method: 'POST', body }),
      invalidatesTags: ['TariffVersion'],
    }),
    updateTariffVersion: b.mutation<TariffVersion, TariffVersionUpdate & { id: string }>({
      query: ({ id, ...body }) => ({ url: `admin/v1/tariff-versions/${id}`, method: 'PUT', body }),
      invalidatesTags: ['TariffVersion'],
    }),
    deleteTariffVersion: b.mutation<void, string>({
      query: (id) => ({ url: `admin/v1/tariff-versions/${id}`, method: 'DELETE' }),
      invalidatesTags: ['TariffVersion'],
    }),
    publishTariffVersion: b.mutation<TariffPlanDetail, TariffVersionPublish & { id: string }>({
      query: ({ id, ...body }) => ({
        url: `admin/v1/tariff-versions/${id}/publish`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['TariffVersion', 'Tariff'],
    }),
    simulatePricingLab: b.mutation<PricingLabSimulation, PricingLabSimulationRequest>({
      query: (body) => ({ url: 'admin/v1/pricing-lab/simulations', method: 'POST', body }),
    }),
    competitorPrices: b.query<CompetitorPriceList, void>({
      query: () => 'admin/v1/competitor-prices',
    }),
    // Sites with their own price in force today (a default price does not reach them): every page
    // of 100 of …/tariff-plans?scope=site&state=in_use.
    siteTariffsInUse: b.query<TariffPlan[], string>({
      async queryFn(operatorId, _api, _options, baseQuery) {
        const items: TariffPlan[] = [];
        for (let page = 1; page <= 50; page++) {
          const r = await baseQuery(
            `admin/v1/operators/${operatorId}/tariff-plans?scope=site&state=in_use&page=${page}&page_size=100`,
          );
          if (r.error) return { error: r.error };
          const data = r.data as TariffPlanPage;
          items.push(...data.items);
          if (!data.items.length || items.length >= data.total) break;
        }
        return { data: items };
      },
      providesTags: ['Tariff'],
    }),
    // T234 (Giả lập giá) picks a settled session from the plain Admin search list.
    settledSessions: b.query<AdminSessionPage, { q: string; page: number }>({
      query: ({ q, page }) => {
        const p = new URLSearchParams({
          settled: 'true',
          page: String(page),
          page_size: String(SETTLED_PAGE_SIZE),
        });
        if (q.trim()) p.set('q', q.trim());
        return `admin/v1/sessions?${p}`;
      },
      providesTags: ['AdminSession'],
    }),
    // ---- T252: Session Telemetry Inspector (UI-51) ----
    sessionTelemetrySeries: b.query<SessionTelemetrySeries, { scope: SessionScope; id: string }>({
      query: ({ scope, id }) => `${scope}/v1/sessions/${id}/telemetry-series`,
      providesTags: ['Session', 'AdminSession'],
    }),
    sessionOcppFrames: b.query<
      SessionOcppFramePage,
      { scope: SessionScope; id: string; page: number; action?: string }
    >({
      query: ({ scope, id, page, action }) => {
        const p = new URLSearchParams({ page: String(page), page_size: String(FRAME_PAGE_SIZE) });
        if (action) p.set('action', action);
        return `${scope}/v1/sessions/${id}/ocpp-frames?${p}`;
      },
      providesTags: ['Session', 'AdminSession'],
    }),
    sessionOcppFrame: b.query<
      SessionOcppFrameView,
      { scope: SessionScope; id: string; frameId: string }
    >({
      query: ({ scope, id, frameId }) => `${scope}/v1/sessions/${id}/ocpp-frames/${frameId}`,
    }),
    /**
     * T252: renews the access token for a WebSocket (it sends the token once, so it cannot use the
     * 401 retry of `baseQuery`). Shares the one refresh in flight with the HTTP requests.
     */
    renewAccessToken: b.mutation<null, void>({
      queryFn: async (_arg, api, extra) => {
        const r = await refreshAccess(api, extra as Parameters<Raw>[2]);
        return r === 'ok'
          ? { data: null }
          : { error: { status: r === 'network' ? 'network' : 401 } as ApiError };
      },
    }),
    sessionDetail: b.query<SessionDetailView, { scope: SessionScope; id: string }>({
      query: ({ scope, id }) => `${scope}/v1/sessions/${id}`,
      providesTags: ['Session', 'AdminSession'],
    }),
    sessionStatusHistory: b.query<SessionStatusHistory, { scope: SessionScope; id: string }>({
      // T222 pages it (max 100); one page covers a normal session, the tab says when it does not.
      query: ({ scope, id }) => `${scope}/v1/sessions/${id}/status-history?page_size=100`,
      providesTags: ['Session', 'AdminSession'],
    }),
    // T151: Admin sửa số tiền phiên bằng bút toán bù (contract §3.9a). The key is generated once
    // per opened form, so a double click or a retry resends the same key.
    correctSessionCredit: b.mutation<
      CreditCorrectionResult,
      { sessionId: string; idempotencyKey: string } & CreditCorrectionRequest
    >({
      query: ({ sessionId, idempotencyKey, ...body }) => ({
        url: `admin/v1/sessions/${sessionId}/credit-corrections`,
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body,
      }),
      invalidatesTags: ['AdminSession'],
    }),
    // T173: charge point model catalog ("Model trụ"); `active` = only models new charge points may use.
    listChargePointModels: b.query<{ items: ChargePointModel[] }, { active?: boolean } | void>({
      query: (f) => `admin/v1/charge-point-models${f?.active ? '?active=true' : ''}`,
      providesTags: ['ChargePointModel'],
    }),
    /** Screen "Model trụ": one page with its filters. */
    chargePointModelPage: b.query<ChargePointModelPage, ChargePointModelFilter & { page: number }>({
      query: ({ page, sort, ...f }) =>
        `admin/v1/charge-point-models?${pageSearch({ ...f, page, page_size: MODEL_PAGE_SIZE })}${sortQuery(sort)}`,
      providesTags: ['ChargePointModel'],
    }),
    /** Every model matching the filters, for "Xuất danh sách". */
    allChargePointModels: b.query<{ items: ChargePointModel[] }, ChargePointModelFilter>({
      query: ({ sort, ...f }) => `admin/v1/charge-point-models?${pageSearch(f)}${sortQuery(sort)}`,
    }),
    chargePointModel: b.query<ChargePointModel, string>({
      query: (id) => `admin/v1/charge-point-models/${id}`,
      providesTags: ['ChargePointModel'],
    }),
    createChargePointModel: b.mutation<ChargePointModel, ChargePointModelInput>({
      query: (body) => ({ url: 'admin/v1/charge-point-models', method: 'POST', body }),
      invalidatesTags: ['ChargePointModel'],
    }),
    updateChargePointModel: b.mutation<
      ChargePointModel,
      { id: string } & Partial<ChargePointModelInput>
    >({
      query: ({ id, ...body }) => ({
        url: `admin/v1/charge-point-models/${id}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['ChargePointModel'],
    }),
    // T173: bulk import of a catalog. `dryRun` checks every row and writes nothing; without it the
    // CSMS writes all rows or none (422 `import_invalid`, the body still lists each row's errors).
    importCatalog: b.mutation<
      ImportResult,
      { catalog: 'charge-point-models' | 'vehicle-models'; rows: unknown[]; dryRun: boolean }
    >({
      query: ({ catalog, rows, dryRun }) => ({
        url: `admin/v1/${catalog}/import${dryRun ? '?dry_run=1' : ''}`,
        method: 'POST',
        body: { rows },
      }),
      invalidatesTags: (_r, _e, a) =>
        a.dryRun ? [] : [a.catalog === 'vehicle-models' ? 'VehicleModel' : 'ChargePointModel'],
    }),
    // Screen 28 (FE-19, UC-ADM-01/02): accounts and roles. Changes also move the screen-27 counts.
    adminUsers: b.query<UserAccountPage, UserQuery & { page: number; sort?: Sort }>({
      query: ({ page, sort, ...f }) => {
        const p = new URLSearchParams();
        if (f.role) p.set('role', f.role);
        if (f.account_status) p.set('account_status', f.account_status);
        if (f.operator_id) p.set('operator_id', f.operator_id);
        if (f.q?.trim()) p.set('q', f.q.trim());
        p.set('page', String(page));
        p.set('page_size', String(USER_PAGE_SIZE));
        return `admin/v1/users?${p}${sortQuery(sort)}`;
      },
      providesTags: ['User'],
    }),
    // T210 (BR-P58): every Operator account with its site, for the site list, the station page and
    // "Tạo trạm" (all pages of 100, joined by site_id in the browser). `adminUser` re-reads one
    // account just before a PATCH site_id, since the CSMS moves an account off its old site silently.
    operatorAccounts: b.query<UserAccount[], void>({
      async queryFn(_arg, _api, _options, baseQuery) {
        const items: UserAccount[] = [];
        for (let page = 1; page <= 50; page++) {
          const r = await baseQuery(
            `admin/v1/users?role=operator_staff&page=${page}&page_size=100`,
          );
          if (r.error) return { error: r.error };
          const data = r.data as UserAccountPage;
          items.push(...data.items);
          if (!data.items.length || items.length >= data.total) break;
        }
        return { data: items };
      },
      providesTags: ['User'],
    }),
    adminUser: b.query<UserAccount, string>({
      query: (id) => `admin/v1/users/${id}`,
      providesTags: ['User'],
    }),
    // T246 (T270, BR-P61–P64): the Gán trạm screen (UI-43). One account runs many sites, a site has
    // at most one account; moving a site = unassign, then assign (409 `site_has_operator` otherwise).
    siteAssignments: b.query<SiteAssignmentList, void>({
      query: () => 'admin/v1/site-assignments',
      providesTags: ['User', 'AdminSite'],
    }),
    siteAssignmentEvents: b.query<{ items: SiteAssignmentEvent[] }, string>({
      query: (siteId) => `admin/v1/sites/${siteId}/assignment-events`,
      providesTags: ['User', 'AdminSite'],
    }),
    assignSiteOperator: b.mutation<
      SiteAssignmentResult,
      { siteId: string; operator_user_id: string | null }
    >({
      query: ({ siteId, operator_user_id }) => ({
        url: `admin/v1/sites/${siteId}/operator`,
        method: 'PUT',
        body: { operator_user_id },
      }),
      invalidatesTags: ['User', 'AdminSite', 'AdminSummary'],
    }),
    createUser: b.mutation<UserAccount, CreateStaffUserRequest>({
      query: (body) => ({ url: 'admin/v1/users', method: 'POST', body }),
      invalidatesTags: ['User', 'AdminSummary'],
    }),
    updateUser: b.mutation<UserAccount, { id: string } & UpdateUserRequest>({
      query: ({ id, ...body }) => ({ url: `admin/v1/users/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['User'],
    }),
    setUserRole: b.mutation<UserAccount, { id: string; body: SetRoleRequest }>({
      query: ({ id, body }) => ({ url: `admin/v1/users/${id}/role`, method: 'PUT', body }),
      invalidatesTags: ['User', 'AdminSummary'],
    }),
    setUserLock: b.mutation<UserAccount, { id: string; lock: boolean } & NoteRequest>({
      query: ({ id, lock, note, current_password }) => ({
        url: `admin/v1/users/${id}/${lock ? 'lock' : 'unlock'}`,
        method: 'POST',
        body: { note, ...(current_password ? { current_password } : {}) },
      }),
      invalidatesTags: ['User', 'AdminSummary', 'Customer'],
    }),
    // ADR-0035: master Admin, audit log (master only) and the signed-in user's own account.
    auditEvents: b.query<AuditEventPage, { page: number; action?: string; user_id?: string }>({
      query: ({ page, action, user_id }) =>
        `admin/v1/audit-events?page=${page}&page_size=${AUDIT_PAGE_SIZE}` +
        (action ? `&action=${encodeURIComponent(action)}` : '') +
        (user_id ? `&user_id=${encodeURIComponent(user_id)}` : ''),
      providesTags: ['User'],
    }),
    myProfile: b.query<MyProfile, void>({
      query: () => 'auth/v1/me',
      providesTags: ['Me'],
    }),
    updateMyProfile: b.mutation<MyProfile, UpdateMyProfileRequest>({
      query: (body) => ({ url: 'auth/v1/me', method: 'PATCH', body }),
      invalidatesTags: ['Me', 'User'],
    }),
    /** New token pair: every other session (and the old tokens of this one) stop working. */
    changeMyPassword: b.mutation<TokenPair, ChangePasswordRequest>({
      query: (body) => ({ url: 'auth/v1/me/password', method: 'PUT', body }),
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          dispatch(tokensReplaced((await queryFulfilled).data));
          dispatch(passwordChanged());
        } catch {
          // Refused (wrong current password…): the page shows the error; the tokens stay.
        }
      },
    }),
    resetPassword: b.mutation<ResetPasswordResponse, ResetPasswordRequest>({
      query: (body) => ({ url: 'auth/v1/password/reset', method: 'POST', body }),
    }),
    // T272: forgotten password → an Admin sends the owner a one-time reset link by email.
    sendResetLink: b.mutation<SendResetLinkResponse, { id: string }>({
      query: ({ id }) => ({ url: `admin/v1/users/${id}/password-reset`, method: 'POST', body: {} }),
    }),
    // T228: Admin closes a suspended driver's account; a balance goes to Billing Exceptions.
    closeUser: b.mutation<CloseAccountResult, { id: string; note: string }>({
      query: ({ id, note }) => ({
        url: `admin/v1/users/${id}/close`,
        method: 'POST',
        body: { note },
      }),
      invalidatesTags: ['User', 'AdminSummary', 'Customer', 'Billing'],
    }),
    // T228 customer page: one tab = one route, each paged on its own (CUSTOMER_PAGE_SIZE).
    // T233b: plus the ledger filters (type, VN days), sent as they are.
    customerCreditTransactions: b.query<
      CustomerPage<CustomerCreditTransaction>,
      CustomerCreditTransactionsQuery
    >({
      query: ({ transaction_type, from, to, ...q }) =>
        customerPath(q, 'credit-transactions') +
        Object.entries({ transaction_type, from, to })
          .filter(([, v]) => v)
          .map(([k, v]) => `&${k}=${encodeURIComponent(v!)}`)
          .join(''),
      providesTags: ['Customer'],
    }),
    customerTopUps: b.query<CustomerPage<CustomerTopUp>, CustomerPageQuery>({
      query: (q) => customerPath(q, 'top-ups'),
      providesTags: ['Customer'],
    }),
    customerRefunds: b.query<CustomerPage<CustomerRefund>, CustomerPageQuery>({
      query: (q) => customerPath(q, 'refunds'),
      providesTags: ['Customer'],
    }),
    customerLoyalty: b.query<CustomerLoyalty, CustomerPageQuery>({
      query: (q) => customerPath(q, 'loyalty'),
      providesTags: ['Customer'],
    }),
    customerRfidCards: b.query<RfidCardPage, CustomerPageQuery>({
      query: (q) => customerPath(q, 'rfid-cards'),
      providesTags: ['Customer', 'RfidCard'],
    }),
    customerVehicles: b.query<CustomerPage<CustomerVehicle>, CustomerPageQuery>({
      query: (q) => customerPath(q, 'vehicles'),
      providesTags: ['Customer'],
    }),
    // T236: full PII of one driver. A mutation, not a query: the values stay in the page's state
    // only (never in the RTK cache), and each call writes one access-log row (hence the tag).
    revealDriverPii: b.mutation<PiiReveal, { id: string } & PiiRevealRequest>({
      query: ({ id, ...body }) => ({
        url: `admin/v1/users/${encodeURIComponent(id)}/pii-reveal`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['PiiAccessLog'],
    }),
    piiAccessLog: b.query<CustomerPage<PiiAccessLogEntry>, CustomerPageQuery>({
      query: (q) => customerPath(q, 'pii-access-log'),
      providesTags: ['PiiAccessLog'],
    }),
    userStatusEvents: b.query<CustomerPage<UserStatusEvent>, CustomerPageQuery>({
      query: (q) => customerPath(q, 'status-events'),
      providesTags: ['Customer'],
    }),
    // T222: sessions filtered by the current customer ID.
    customerSessions: b.query<AdminSessionPage, CustomerPageQuery>({
      query: ({ id, page = 1 }) =>
        `admin/v1/sessions?${new URLSearchParams({ driver_id: id, page: String(page), page_size: String(CUSTOMER_PAGE_SIZE) })}`,
      providesTags: ['AdminSession', 'Customer'],
    }),
    // Screens 32 / 33 (FE-09, UC-ADM-08) on Khang's #212 routes. Each action also moves the
    // billing counts of screen 27.
    // Each list has its own page (BILLING_PAGE_SIZE rows), all from one snapshot.
    billingExceptions: b.query<BillingExceptions, BillingExceptionPages>({
      query: (pages) =>
        `admin/v1/billing/exceptions?${pageSearch({ page_size: BILLING_PAGE_SIZE, ...pages })}`,
      providesTags: ['Billing'],
    }),
    retryInvoice: b.mutation<InvoiceRetryResult, string>({
      query: (id) => ({ url: `admin/v1/billing/e-invoices/${id}/retry`, method: 'POST' }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    recheckTopUp: b.mutation<RecheckResult, string>({
      query: (id) => ({ url: `admin/v1/billing/top-ups/${id}/recheck`, method: 'POST' }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    markExceptionReviewed: b.mutation<unknown, string>({
      query: (id) => ({ url: `admin/v1/billing/top-ups/${id}/exception-reviewed`, method: 'POST' }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    reviewConflict: b.mutation<unknown, { id: string; note: string }>({
      query: ({ id, note }) => ({
        url: `admin/v1/billing/payment-conflicts/${id}/review`,
        method: 'POST',
        body: { note },
      }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    // T228: customer care has dealt with a closed account's balance (records only, no money moves).
    resolveAccountClosure: b.mutation<AccountClosureResolved, { id: string; note: string }>({
      query: ({ id, note }) => ({
        url: `admin/v1/billing/account-closures/${id}/resolve`,
        method: 'POST',
        body: { note },
      }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    // Manual refunds (Khang's #257, BR-P51): customer service refunds in the VNPay merchant portal,
    // the Admin asks for the refund and records the outcome here.
    refundQueue: b.query<RefundQueue, number>({
      query: (page) => `admin/v1/billing/refunds?page=${page}&page_size=${BILLING_PAGE_SIZE}`,
      providesTags: ['Billing'],
    }),
    refundTopUp: b.mutation<RefundRequested, string>({
      query: (id) => ({ url: `admin/v1/billing/top-ups/${id}/refund`, method: 'POST' }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    refundLatePayment: b.mutation<RefundRequested, string>({
      query: (id) => ({ url: `admin/v1/billing/top-ups/${id}/late-refund`, method: 'POST' }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    confirmRefund: b.mutation<RefundConfirmed, { id: string; gateway_refund_no: string }>({
      query: ({ id, gateway_refund_no }) => ({
        url: `admin/v1/billing/refunds/${id}/confirm`,
        method: 'POST',
        body: { gateway_refund_no },
      }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    failRefund: b.mutation<RefundFailed, { id: string; reason: string }>({
      query: ({ id, reason }) => ({
        url: `admin/v1/billing/refunds/${id}/fail`,
        method: 'POST',
        body: { reason },
      }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    redoRefund: b.mutation<RefundRedone, string>({
      query: (id) => ({ url: `admin/v1/billing/refunds/${id}/redo`, method: 'POST' }),
      invalidatesTags: ['Billing', 'AdminSummary'],
    }),
    // T233: manual credit adjustment (contract §3.9b). The key is generated once per opened dialog,
    // so a retry after a network error resends the same key. 201 = posted, 202 = waiting for
    // another Admin (the CSMS decides by its threshold).
    createCreditAdjustment: b.mutation<
      { status: 201 | 202; adjustment: CreditAdjustment },
      { userId: string; idempotencyKey: string } & CreditAdjustmentRequest
    >({
      query: ({ userId, idempotencyKey, ...body }) => ({
        url: `admin/v1/users/${userId}/credit-adjustments`,
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body,
      }),
      transformResponse: (adjustment: CreditAdjustment, meta) => ({
        status: (meta as { response?: Response } | undefined)?.response?.status === 202 ? 202 : 201,
        adjustment,
      }),
      invalidatesTags: ['Billing', 'Customer'],
    }),
    creditAdjustments: b.query<CreditAdjustmentPage, CreditAdjustmentListQuery>({
      query: (q) => `admin/v1/credit-adjustments?${pageSearch(q)}`,
      providesTags: ['Billing'],
    }),
    approveCreditAdjustment: b.mutation<CreditAdjustment, string>({
      query: (id) => ({ url: `admin/v1/credit-adjustments/${id}/approve`, method: 'POST' }),
      invalidatesTags: ['Billing', 'Customer', 'AdminSummary'],
    }),
    rejectCreditAdjustment: b.mutation<CreditAdjustment, { id: string; note: string }>({
      query: ({ id, note }) => ({
        url: `admin/v1/credit-adjustments/${id}/reject`,
        method: 'POST',
        body: { note },
      }),
      invalidatesTags: ['Billing', 'Customer', 'AdminSummary'],
    }),
    // T233 "Giao dịch thanh toán": every filter goes to the CSMS, which pages (newest first).
    paymentTopUps: b.query<CustomerPage<PaymentTopUp>, PaymentTopUpsQuery>({
      query: (q) => `admin/v1/billing/top-ups?${pageSearch(q)}`,
      providesTags: ['Billing'],
    }),
    paymentRefunds: b.query<CustomerPage<PaymentRefund>, PaymentRefundsQuery>({
      query: (q) => `admin/v1/billing/refunds/all?${pageSearch(q)}`,
      providesTags: ['Billing'],
    }),
    paymentLedger: b.query<CustomerPage<PaymentLedgerEntry>, PaymentLedgerQuery>({
      query: (q) => `admin/v1/billing/ledger?${pageSearch(q)}`,
      providesTags: ['Billing'],
    }),
    paymentTopUp: b.query<PaymentTopUpDetail, string>({
      query: (id) => `admin/v1/billing/top-ups/${id}`,
      providesTags: ['Billing'],
    }),
    // T233b: refund page; confirm / fail / redo invalidate 'Billing', so it reloads after each.
    paymentRefund: b.query<PaymentRefundDetail, string>({
      query: (id) => `admin/v1/billing/refunds/${id}`,
      providesTags: ['Billing'],
    }),
    // QA-24: vehicle model catalog and where each spec comes from (all models, hidden ones too).
    adminVehicleModels: b.query<VehicleModelPage<AdminVehicleModel>, string | void>({
      query: (query) => 'admin/v1/vehicle-models' + (query ? '?' + query : ''),
      providesTags: ['VehicleModel'],
    }),
    createVehicleModel: b.mutation<AdminVehicleModel, VehicleModelInput>({
      query: (body) => ({ url: 'admin/v1/vehicle-models', method: 'POST', body }),
      invalidatesTags: ['VehicleModel'],
    }),
    updateVehicleModel: b.mutation<AdminVehicleModel, { id: string } & Partial<VehicleModelInput>>({
      query: ({ id, ...body }) => ({
        url: `admin/v1/vehicle-models/${id}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['VehicleModel'],
    }),
    adminVehicleModelDetail: b.query<AdminVehicleModel, string>({
      query: (id) => `admin/v1/vehicle-models/${id}`,
      providesTags: ['VehicleModel'],
    }),
    adminVehicleModelRelated: b.query<
      VehicleModelPage<Record<string, unknown>>,
      { id: string; tab: string; query: string }
    >({
      query: ({ id, tab, query }) => `admin/v1/vehicle-models/${id}/${tab}?${query}`,
      providesTags: ['VehicleModel'],
    }),
    adminVehicleModelStats: b.query<VehicleModelStats, { id: string; query: string }>({
      query: ({ id, query }) => `admin/v1/vehicle-models/${id}/stats${query ? '?' + query : ''}`,
      providesTags: ['VehicleModel'],
    }),
    vehicleModelMapping: b.mutation<
      VehicleModelMapping | null,
      {
        id: string;
        method: 'POST' | 'PATCH' | 'DELETE';
        key?: string;
        body?: Partial<VehicleModelMapping>;
      }
    >({
      query: ({ id, method, key, body }) => ({
        url: `admin/v1/vehicle-models/${id}/connector-types${key ? '/' + key : ''}`,
        method,
        body,
      }),
      invalidatesTags: ['VehicleModel'],
    }),
    // ---- T226: charge point detail (Admin + Operator) and connector drawer ----
    // T225: Admin reads any charge point (same body as the operator route, no site limit).
    adminChargePoint: b.query<OperatorChargePointDetail, string>({
      query: (id) => `admin/v1/charge-points/${id}/detail`,
      providesTags: ['ChargePoint'],
    }),
    adminChargePointMetrics: b.query<OperatorMetrics, string>({
      query: (id) => `admin/v1/charge-points/${id}/metrics`,
    }),
    chargePointLifecycleEvents: b.query<
      ChargePointLifecycleEventList,
      ScopedPage<ChargePointHistoryQuery>
    >({
      query: (q) => historyUrl('lifecycle-events', q, 'charge-points'),
      providesTags: ['ChargePointHistory'],
    }),
    chargePointConnections: b.query<ChargePointConnectionList, ScopedPage<ChargePointHistoryQuery>>(
      {
        query: (q) => historyUrl('connections', q, 'charge-points'),
        providesTags: ['ChargePointHistory'],
      },
    ),
    // T225: disabled → decommissioned, or registered (never activated) → decommissioned.
    decommissionChargePoint: b.mutation<ChargePointLifecycleResult, { id: string; reason: string }>(
      {
        query: ({ id, reason }) => ({
          url: `admin/v1/charge-points/${id}/decommission`,
          method: 'POST',
          body: { reason },
        }),
        invalidatesTags: [
          'ChargePoint',
          'ChargePointHistory',
          'Registry',
          'Network',
          'AdminSite',
          'AdminSummary',
        ],
      },
    ),
    // T227: connector history (Admin + Operator); T226: paged, 100 rows a page (the API maximum).
    connectorStatusHistory: b.query<
      ConnectorStatusEventList,
      ScopedPage<ConnectorStatusHistoryQuery>
    >({
      query: (arg) => historyUrl('status-history', arg),
      providesTags: ['ConnectorHistory'],
    }),
    connectorAdminEvents: b.query<ConnectorAdminEventList, ScopedPage<ConnectorAdminEventQuery>>({
      query: (arg) => historyUrl('admin-events', arg),
      providesTags: ['ConnectorHistory'],
    }),
    connectorFaultReports: b.query<ConnectorFaultReportList, ScopedPage<ConnectorFaultReportQuery>>(
      {
        query: (arg) => historyUrl('fault-reports', arg),
        providesTags: ['ConnectorHistory'],
      },
    ),
    // T227: Operator only (Admin 403).
    setConnectorOperation: b.mutation<
      ConnectorOperationResult,
      { id: string; action: 'suspend' | 'resume'; reason: string }
    >({
      query: ({ id, action, reason }) => ({
        url: `operator/v1/connectors/${id}/${action}`,
        method: 'POST',
        body: { reason },
      }),
      invalidatesTags: ['ChargePoint', 'ConnectorHistory'],
    }),
    // ---- end T226 ----
    // Driver picker of screen 30: active drivers by name, email or phone (T161, admin-users.ts).
    driverSearch: b.query<UserAccountPage, string>({
      query: (q) => {
        const p = new URLSearchParams({ role: 'driver', account_status: 'active', q: q.trim() });
        p.set('page_size', String(DRIVER_SEARCH_SIZE));
        return `admin/v1/users?${p}`;
      },
    }),
  }),
});

export const {
  useLoginMutation,
  useOperatorMeQuery,
  useAdminMeQuery,
  useAdminSummaryQuery,
  useOperatorFaultsQuery,
  useWaitingFaultReportsQuery,
  useRejectFaultReportMutation,
  useFaultDetailQuery,
  useAcknowledgeFaultMutation,
  useResetFaultMutation,
  useCloseFaultMutation,
  useOperatorSummaryQuery,
  useOperatorChargePointsQuery,
  useOperatorChargePointQuery,
  useOperatorCommandMutation,
  useRemoteStartDriversQuery,
  useOperatorMetricsQuery,
  useOperatorSitesQuery,
  useSiteAssignmentsQuery,
  useSiteAssignmentEventsQuery,
  useAssignSiteOperatorMutation,
  useActivateChargePointMutation,
  usePendingActivationQuery,
  useReissueCredentialMutation,
  useSetChargePointInServiceMutation,
  useUpdateChargePointSpecsMutation,
  // T226
  useAdminChargePointQuery,
  useAdminChargePointMetricsQuery,
  useChargePointLifecycleEventsQuery,
  useChargePointConnectionsQuery,
  useDecommissionChargePointMutation,
  useConnectorStatusHistoryQuery,
  useConnectorAdminEventsQuery,
  useConnectorFaultReportsQuery,
  useSetConnectorOperationMutation,
  useTariffPlansQuery,
  useTariffPlanQuery,
  useTariffBoardQuery,
  useCreateTariffPlanMutation,
  useUseDefaultTariffMutation,
  usePromotionsQuery,
  useCreatePromotionMutation,
  useUpdatePromotionMutation,
  useDeactivatePromotionMutation,
  useOperatorSessionsQuery,
  useAssignmentOptionsQuery,
  useAssignSessionMutation,
  useCloseSessionMutation,
  useResolveSessionMutation,
  useRevenueQuery,
  useRevenueCsvMutation,
  useFaultStatsQuery,
  useHomeSummaryQuery,
  useAdminTransactionsQuery,
  useAdminTransactionsCsvMutation,
  useAdminRfidCardsQuery,
  useAdminRfidCardQuery,
  useCreateRfidCardMutation,
  useUpdateRfidCardMutation,
  useDriverSearchQuery,
  useBillingExceptionsQuery,
  useRetryInvoiceMutation,
  useRecheckTopUpMutation,
  useMarkExceptionReviewedMutation,
  useReviewConflictMutation,
  useResolveAccountClosureMutation,
  useRefundQueueQuery,
  useRefundTopUpMutation,
  useRefundLatePaymentMutation,
  useConfirmRefundMutation,
  useFailRefundMutation,
  useRedoRefundMutation,
  useCreateCreditAdjustmentMutation,
  useCreditAdjustmentsQuery,
  useApproveCreditAdjustmentMutation,
  useRejectCreditAdjustmentMutation,
  usePaymentTopUpsQuery,
  usePaymentRefundsQuery,
  usePaymentRefundQuery,
  usePaymentLedgerQuery,
  usePaymentTopUpQuery,
  useAdminUsersQuery,
  useOperatorAccountsQuery,
  useLazyAdminUserQuery,
  useCreateUserMutation,
  useUpdateUserMutation,
  useSetUserRoleMutation,
  useSetUserLockMutation,
  useAuditEventsQuery,
  useMyProfileQuery,
  useUpdateMyProfileMutation,
  useChangeMyPasswordMutation,
  useSendResetLinkMutation,
  useResetPasswordMutation,
  useCloseUserMutation,
  useCustomerCreditTransactionsQuery,
  useCustomerTopUpsQuery,
  useCustomerRefundsQuery,
  useCustomerLoyaltyQuery,
  useCustomerRfidCardsQuery,
  useCustomerVehiclesQuery,
  useUserStatusEventsQuery,
  useRevealDriverPiiMutation,
  usePiiAccessLogQuery,
  useCustomerSessionsQuery,
  useAdminUserQuery,
  useAdminRegistryQuery,
  useAdminNetworkQuery,
  useAdminOperatorsQuery,
  useSearchOperatorsQuery,
  useChangeChargePointSiteMutation,
  useSetFreeVendTagMutation,
  useRegisterDeviceMutation,
  useListAdminSitesQuery,
  useGetPricingTemplatesQuery,
  useSimulatePricingMutation,
  useTariffVersionsQuery,
  useLazyTariffVersionQuery,
  useCreateTariffVersionMutation,
  useUpdateTariffVersionMutation,
  useDeleteTariffVersionMutation,
  usePublishTariffVersionMutation,
  useSimulatePricingLabMutation,
  useCompetitorPricesQuery,
  useSiteTariffsInUseQuery,
  useCreateAdminSiteMutation,
  usePlaceSuggestionsQuery,
  useReversePlaceQuery,
  useLazyResolvePlaceQuery,
  useAddSiteChargePointsMutation,
  useUpdateAdminSiteMutation,
  useListChargePointModelsQuery,
  useChargePointModelPageQuery,
  useLazyAllChargePointModelsQuery,
  useChargePointModelQuery,
  useCreateChargePointModelMutation,
  useUpdateChargePointModelMutation,
  useImportCatalogMutation,
  // T223
  useSessionListQuery,
  useSettledSessionsQuery,
  useSessionTelemetrySeriesQuery,
  useSessionOcppFramesQuery,
  useSessionOcppFrameQuery,
  useRenewAccessTokenMutation,
  useSessionDetailQuery,
  useSessionStatusHistoryQuery,
  useCorrectSessionCreditMutation,
  useAdminVehicleModelsQuery,
  useAdminVehicleModelDetailQuery,
  useAdminVehicleModelRelatedQuery,
  useAdminVehicleModelStatsQuery,
  useVehicleModelMappingMutation,
  useCreateVehicleModelMutation,
  useUpdateVehicleModelMutation,
  // T224
  useGetAdminSiteQuery,
  useChangeSiteStatusMutation,
  useSiteStatusEventsQuery,
  useSiteFaultsQuery,
  useAdminSiteTariffsQuery,
  useOperatorTariffsQuery,
} = api;

/** T210c: the Admin route of an Operator, or the Operator account's own route. */
function pricingBase(operatorId?: string) {
  return operatorId ? `admin/v1/operators/${operatorId}` : 'operator/v1';
}

/** Query parameters without the empty ones. */
function definedParams(params: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ) as Record<string, string | number>;
}

/** Promotions query on either route (T210c: the Operator filters too). */
export type PromotionQuery = Omit<AdminPromotionQuery, 'operatorId'> & { operatorId?: string };

export type RevenueScope = 'operator' | 'admin';

/** Query string of the revenue routes, in a fixed order (JSON and CSV ask the same thing). */
export function revenueSearch(q: RevenueQuery): string {
  const p = new URLSearchParams({ from: q.from, to: q.to, group_by: q.group_by });
  if (q.site_id) p.set('site_id', q.site_id);
  if (q.operator_id) p.set('operator_id', q.operator_id);
  return p.toString();
}

/** T224: query string of GET admin/v1/sites, in a fixed order; '' when nothing is set. */
export function adminSiteSearch(f: AdminSiteQuery & { sort?: Sort }): string {
  const p = new URLSearchParams();
  if (f.q?.trim()) p.set('q', f.q.trim());
  if (f.status) p.set('status', f.status);
  if (f.has_operator !== undefined) p.set('has_operator', String(f.has_operator));
  if (f.operator_id) p.set('operator_id', f.operator_id);
  if (f.page) p.set('page', String(f.page));
  if (f.page_size) p.set('page_size', String(f.page_size));
  if (f.sort) {
    p.set('sort', f.sort.sort);
    p.set('order', f.sort.order);
  }
  const t = p.toString();
  return t ? `?${t}` : '';
}

/** Query string of a T233 list: only the filters that are set, in the order given. */
function pageSearch(q: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q))
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  return p.toString();
}

/** Query string of the transaction routes, in a fixed order (JSON and CSV ask the same thing). */
export function transactionSearch(q: TransactionQuery): string {
  const p = new URLSearchParams({ from: q.from, to: q.to });
  for (const k of ['operator_id', 'site_id', 'charge_point_id', 'kind', 'origin'] as const) {
    const v = q[k];
    if (v) p.set(k, v);
  }
  return p.toString();
}

/** Vietnamese text for any error of this API. */
export function errorMessage(err: unknown): string {
  const e = err as Partial<ApiError> | undefined;
  if (!e || e.status === 'network' || e.status === undefined) return 'Không kết nối được máy chủ';
  switch (e.code) {
    case 'invalid_credentials':
      return 'Email hoặc mật khẩu không đúng';
    case 'account_locked':
      return 'Tài khoản đã bị khoá';
    case 'site_not_assigned':
      return 'Tài khoản chưa được giao trạm sạc. Liên hệ quản trị viên để được hỗ trợ';
    case 'operator_inactive':
      return 'Đơn vị vận hành đã ngừng hoạt động';
    case 'invalid_refresh_token':
      return 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại';
    case 'auth_unavailable':
      return 'Máy chủ chưa bật đăng nhập';
    // FE-04b fault actions (operator-api/operator-faults.ts).
    case 'invalid_transition':
      return 'Sự cố đã đổi trạng thái, danh sách đã được làm mới';
    case 'fault_not_acknowledged':
      return 'Phải xác nhận sự cố trước khi khởi động lại';
    case 'station_offline':
      return 'Trụ sạc đang mất kết nối, không gửi được lệnh khởi động lại';
    case 'reset_in_progress':
      return 'Trụ sạc đang chờ kết quả một lệnh khởi động lại khác, thử lại sau';
    case 'station_error':
      return 'Trụ sạc không trả lời lệnh khởi động lại hợp lệ, sự cố quay về "Đã xác nhận"';
    case 'not_found':
      return 'Không tìm thấy sự cố này';
    // FE-07 revenue (T108).
    case 'invalid_period':
      return 'Kỳ báo cáo không hợp lệ: ngày đầu phải trước ngày cuối và dài tối đa 366 ngày';
    case 'export_too_large':
      return 'Quá 100 000 dòng, hãy chọn kỳ ngắn hơn hoặc lọc thêm';
  }
  if (e.status === 429) {
    const minutes = Math.max(1, Math.ceil((e.retryAfterS ?? 60) / 60));
    return `Thử sai quá nhiều lần, thử lại sau ${minutes} phút`;
  }
  if (e.status === 401) return 'Phiên đăng nhập đã hết hạn';
  if (e.status === 403) return 'Không có quyền truy cập';
  if (e.status === 409) return 'Thao tác không còn hợp lệ, danh sách đã được làm mới';
  return 'Máy chủ gặp lỗi, thử lại sau';
}
