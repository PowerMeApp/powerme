/**
 * BE-44 — WF-05 routes behind RolesGuard (ADR-0018), thin wrappers over ChargePointOnboardingService:
 *   POST /api/admin/v1/charge-points               admin           UC-ADM-03, STM-3 #1 → 201 RegistryChargePoint
 *   GET  /api/admin/v1/charge-points?lifecycle=&page=&page_size=  admin  UC-ADM-03 → RegistryChargePointPage
 *   POST /api/operator/v1/charge-points/onboard    operator_staff  UC-OPS-01, STM-3 #2 → 201 OnboardResult
 *   GET  /api/admin/v1/charge-point-models         admin           QA-17 danh mục model → {items}
 *   GET  /api/operator/v1/charge-points/unassigned?q=&page=&page_size=  operator_staff
 *        registered serials not yet onboarded (they belong to no Operator yet; any operator staff may claim one) → RegistryChargePointPage
 *   POST /api/operator/v1/charge-points/{id}/credential  operator_staff  new password for an
 *        awaiting_connection charge point of the caller's Operator → 200 OnboardResult
 * Both lists take `q`: a case-insensitive prefix of the serial, display code or model.
 *
 * Same bodies, checks and error codes as the console routes (T119): the body parsers come from
 * console.router.ts, the rules (role, 1–2 connectors, the site must belong to the caller's Operator,
 * 409 serial_not_registered / already_onboarded / serial_already_registered) stay in the service.
 * The acting user is the JWT principal (RolesGuard re-reads role, lock and Operator from the DB),
 * never CONSOLE_ACTOR_*. Manager and technician may both onboard (as for faults, D42).
 * The onboard response carries the Charge Point password once (only the scrypt hash is stored);
 * nothing here logs bodies or error messages, and every response is `Cache-Control: no-store`.
 */
import type { Db } from '../db/db.module.js';
import { parseOnboardBody, parseRegisterBody } from '../console/console.router.js';
import {
  OnboardingError,
  type ChargePointOnboardingService,
} from '../stations/charge-point-onboarding.service.js';
import { AuthError, type DashboardRole } from '../users/auth.js';
import { announcePendingToSimulator, simulatorHmiUrl } from './charge-point-simulator.js';
import type { Principal } from '../users/roles-guard.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

const LIFECYCLES: readonly string[] = [
  'registered',
  'awaiting_connection',
  'in_service',
  'disabled',
  'decommissioned',
];

export interface OnboardingRoute {
  kind: 'register' | 'registry' | 'onboard' | 'models' | 'unassigned' | 'credential';
  /** `credential` only: the charge point id from the path. */
  chargePointId?: string;
  /** RolesGuard surface. */
  role: DashboardRole;
  /** Methods served on this path (405 with this `Allow` otherwise). */
  methods: readonly ('GET' | 'POST')[];
}

/** Full pathname → route, or null when it is not one of the three. Query checked in `run`. */
export function matchOnboardingRoute(pathname: string, method?: string): OnboardingRoute | null {
  if (pathname === '/api/operator/v1/charge-points/onboard')
    return { kind: 'onboard', role: 'operator_staff', methods: ['POST'] };
  if (pathname === '/api/admin/v1/charge-point-models')
    return { kind: 'models', role: 'admin', methods: ['GET'] };
  if (pathname === '/api/operator/v1/charge-points/unassigned')
    return { kind: 'unassigned', role: 'operator_staff', methods: ['GET'] };
  const credential = /^\/api\/operator\/v1\/charge-points\/([1-9][0-9]{0,18})\/credential$/.exec(
    pathname,
  );
  if (credential)
    return {
      kind: 'credential',
      role: 'operator_staff',
      methods: ['POST'],
      chargePointId: credential[1]!,
    };
  if (pathname !== '/api/admin/v1/charge-points') return null;
  return {
    kind: method === 'GET' ? 'registry' : 'register',
    role: 'admin',
    methods: ['GET', 'POST'],
  };
}

export interface OnboardingRouteResult {
  status: number;
  body: unknown;
}

/** Runs after RolesGuard; `body` is the parsed JSON object for POST routes. */
export async function runOnboardingRoute(
  route: OnboardingRoute,
  principal: Principal,
  db: Db,
  query: URLSearchParams,
  service: ChargePointOnboardingService | undefined,
  body?: Record<string, unknown>,
  announce: typeof announcePendingToSimulator = announcePendingToSimulator,
): Promise<OnboardingRouteResult> {
  if (route.kind === 'registry') return { status: 200, body: await listRegistry(db, query) };
  if (route.kind === 'models') {
    if ([...query.keys()].length) throw new AuthError(400, 'invalid_input');
    return { status: 200, body: { items: await listModels(db) } };
  }
  if (route.kind === 'unassigned')
    return { status: 200, body: await listRegistry(db, query, 'registered') };
  if ([...query.keys()].length) throw new AuthError(400, 'invalid_input');
  if (!service)
    return {
      status: 503,
      body: { error: 'onboarding_unavailable', detail: 'Onboarding service not wired' },
    };
  const actor = Number(principal.userId);
  try {
    if (route.kind === 'credential') {
      if (body && Object.keys(body).length) throw new AuthError(400, 'invalid_input');
      return {
        status: 200,
        body: onboardBody(await service.reissueCredential(actor, Number(route.chargePointId))),
      };
    }
    if (route.kind === 'register') {
      const input = parseRegisterBody(body);
      if (!input.ok) return { status: 400, body: { error: input.error, detail: input.detail } };
      const r = await service.registerDevice(actor, input.value);
      const row = await registryRows(db, { id: String(r.chargePointId) }, 1, 0);
      return { status: 201, body: row[0] };
    }
    const input = parseOnboardBody(body);
    if (!input.ok) return { status: 400, body: { error: input.error, detail: input.detail } };
    const r = await service.onboard(actor, input.value);
    // QA-16: trụ đã ghi DB (transaction xong) → simulator hiện trụ "Chờ kích hoạt". Không gửi mật
    // khẩu; simulator lỗi / không có thì onboard vẫn 201 bình thường (announce không ném lỗi).
    const simulator = simulatorHmiUrl();
    const pending = simulator ? await announce(db, String(r.chargePointId), simulator) : false;
    return {
      status: 201,
      body: {
        ...onboardBody(r),
        // QA-13: route /simulator còn tồn tại; QA-16: simulator_pending = simulator đã nhận trụ ở
        // "Chờ kích hoạt" (dashboard hiện câu nhắc nhập mật khẩu ở trang trụ).
        ...(simulator ? { simulator_available: true, simulator_pending: pending } : {}),
      },
    };
  } catch (error) {
    if (error instanceof OnboardingError)
      return { status: error.status, body: { error: error.code, detail: error.message } };
    throw error;
  }
}

/** QA-17: danh mục model trụ cho ô chọn model ở màn đăng ký trụ (màn 29). */
async function listModels(db: Db) {
  const rows = (
    await db.$client.query<{
      code: string;
      vendor: string;
      series: string;
      rated_power_kw: string;
      connector_type: string;
      connector_count: number;
      min_voltage_v: number;
      max_voltage_v: number;
      max_current_a: number;
    }>(
      `SELECT code,vendor,series,rated_power_kw::text AS rated_power_kw,connector_type::text AS connector_type,
         connector_count,min_voltage_v,max_voltage_v,max_current_a
       FROM charge_point_models m ORDER BY m.series,m.rated_power_kw,m.code`,
    )
  ).rows;
  return rows.map((r) => ({ ...r, rated_power_kw: Number(r.rated_power_kw) }));
}

/** OnboardResult on the wire; the password is in it once and is never logged. */
function onboardBody(r: Awaited<ReturnType<ChargePointOnboardingService['onboard']>>) {
  return {
    charge_point_id: String(r.chargePointId),
    display_code: r.displayCode,
    lifecycle: r.lifecycle,
    ocpp_url: r.ocppUrl,
    identity: r.identity,
    password: r.password,
  };
}

/** `q` → a case-insensitive prefix pattern with LIKE wildcards escaped; null when absent. */
function prefixPattern(q: string | null): string | null {
  if (q === null) return null;
  const t = q.trim();
  if (!t || t.length > 48) throw new AuthError(400, 'invalid_input');
  return `${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Admin registry, or (`fixed` = 'registered') the operator's "not yet onboarded" list. */
async function listRegistry(db: Db, query: URLSearchParams, fixed?: 'registered') {
  const keys = [...query.keys()];
  const allowed = fixed ? ['q', 'page', 'page_size'] : ['lifecycle', 'q', 'page', 'page_size'];
  if (keys.some((k) => !allowed.includes(k)) || new Set(keys).size !== keys.length)
    throw new AuthError(400, 'invalid_input');
  const lifecycle = fixed ?? query.get('lifecycle');
  const q = prefixPattern(query.get('q'));
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (lifecycle !== null && !LIFECYCLES.includes(lifecycle)) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  const filter = { lifecycle, q, unassigned: !!fixed };
  const total = Number(
    (
      await db.$client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM charge_points cp WHERE ${REGISTRY_WHERE}`,
        [null, lifecycle, q, !!fixed],
      )
    ).rows[0]!.n,
  );
  const items = await registryRows(db, filter, pageSize, (page - 1) * pageSize);
  return { items, total, page, page_size: pageSize };
}

interface RegistryRow {
  id: string;
  serial_number: string;
  display_code: string | null;
  model: string | null;
  firmware_version: string | null;
  rated_power_kw: string | null;
  warranty_until: string | null;
  lifecycle: string;
  is_online: boolean;
  free_vend_tag: string | null;
  operator_id: string | null;
  operator_name: string | null;
  site_id: string | null;
  site_code: string | null;
  site_name: string | null;
  created_at: Date;
}

/** $1 id, $2 lifecycle, $3 serial / display code / model prefix pattern, $4 only charge points without a site. */
const REGISTRY_WHERE = `($1::bigint IS NULL OR cp.id=$1)
  AND ($2::charge_point_lifecycle IS NULL OR cp.lifecycle=$2)
  AND ($3::text IS NULL OR cp.serial_number ILIKE $3 OR cp.display_code ILIKE $3 OR cp.model ILIKE $3)
  AND (NOT $4::boolean OR cp.site_id IS NULL)`;

/** RegistryChargePoint rows, newest first; `id` picks one row (after register). */
async function registryRows(
  db: Db,
  filter: { id?: string; lifecycle?: string | null; q?: string | null; unassigned?: boolean },
  limit: number,
  offset: number,
) {
  const rows = (
    await db.$client.query<RegistryRow>(
      `SELECT cp.id::text AS id,cp.serial_number,cp.display_code,cp.model,cp.firmware_version,
         cp.rated_power_kw::text AS rated_power_kw,to_char(cp.warranty_until,'YYYY-MM-DD') AS warranty_until,
         cp.lifecycle::text AS lifecycle,cp.is_online,cp.free_vend_tag,
         o.id::text AS operator_id,o.legal_name AS operator_name,
         s.id::text AS site_id,s.site_code,s.site_name,cp.created_at
       FROM charge_points cp LEFT JOIN sites s ON s.id=cp.site_id
       LEFT JOIN operators o ON o.id=s.operator_id
       WHERE ${REGISTRY_WHERE}
       ORDER BY cp.id DESC LIMIT $5 OFFSET $6`,
      [
        filter.id ?? null,
        filter.lifecycle ?? null,
        filter.q ?? null,
        filter.unassigned ?? false,
        limit,
        offset,
      ],
    )
  ).rows;
  return rows.map((r) => ({
    id: r.id,
    serial_number: r.serial_number,
    display_code: r.display_code,
    model: r.model,
    firmware_version: r.firmware_version,
    rated_power_kw: r.rated_power_kw === null ? null : Number(r.rated_power_kw),
    warranty_until: r.warranty_until,
    lifecycle: r.lifecycle,
    is_online: r.is_online,
    free_vend_tag: r.free_vend_tag,
    operator: r.operator_id ? { id: r.operator_id, legal_name: r.operator_name } : null,
    site: r.site_id ? { id: r.site_id, site_code: r.site_code, site_name: r.site_name } : null,
    created_at: r.created_at.toISOString(),
  }));
}
