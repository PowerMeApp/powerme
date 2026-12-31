/** WF-05 (T172): admin assigns the serial, catalog model and site. Staff can list and
 * activate registered devices at their operator's sites. Activation returns credentials once.
 */
import { collectionPage } from '../sessions/session-query.js';
import { orderBy, takeSort } from './list-sort.js';
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { parseAssignedRegisterBody } from '../console/console.router.js';
import {
  OnboardingError,
  type ChargePointOnboardingService,
} from '../stations/charge-point-onboarding.service.js';
import { AuthError, type DashboardRole } from '../users/auth.js';
import { announcePendingToSimulator, simulatorHmiUrl } from './charge-point-simulator.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

const LIFECYCLES: readonly string[] = [
  'registered',
  'awaiting_connection',
  'in_service',
  'disabled',
  'decommissioned',
];

export interface OnboardingRoute {
  kind:
    | 'changeSite'
    | 'register'
    | 'registry'
    | 'activate'
    | 'unassigned'
    | 'credential'
    | 'disable'
    | 'enable'
    | 'decommission'
    | 'lifecycle-events'
    | 'connections';
  /** The charge point id from the path (`changeSite`, `activate`, `credential`, `disable`, `enable`). */
  chargePointId?: string;
  /** RolesGuard surface. */
  role: DashboardRole;
  /** Methods served on this path (405 with this `Allow` otherwise). */
  methods: readonly ('GET' | 'POST' | 'PATCH')[];
}

/** Full pathname → route, or null when it is not one of the three. Query checked in `run`. */
export function matchOnboardingRoute(pathname: string, method?: string): OnboardingRoute | null {
  const change = /^\/api\/admin\/v1\/charge-points\/([1-9][0-9]{0,15})$/.exec(pathname);
  if (change)
    return { kind: 'changeSite', chargePointId: change[1], role: 'admin', methods: ['PATCH'] };
  const activate = /^\/api\/operator\/v1\/charge-points\/([1-9][0-9]{0,15})\/activate$/.exec(
    pathname,
  );
  if (activate)
    return {
      kind: 'activate',
      chargePointId: activate[1],
      role: 'operator_staff',
      methods: ['POST'],
    };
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
  // T177 (STM-3 #4 / #5): take a charge point out of service or return it.
  const toggle =
    /^\/api\/(admin|operator)\/v1\/charge-points\/([1-9][0-9]{0,15})\/(disable|enable|decommission|lifecycle-events|connections)$/.exec(
      pathname,
    );
  if (toggle && (toggle[1] === 'admin' || !['decommission', 'connections'].includes(toggle[3]!)))
    return {
      kind: toggle[3] as 'disable' | 'enable' | 'decommission' | 'lifecycle-events' | 'connections',
      role: toggle[1] === 'admin' ? 'admin' : 'operator_staff',
      methods: ['lifecycle-events', 'connections'].includes(toggle[3]!) ? ['GET'] : ['POST'],
      chargePointId: toggle[2]!,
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
/** Trạng thái lọc được của hai lịch sử trụ. */
const HISTORY = {
  'lifecycle-events': {
    states: LIFECYCLES,
    from: 'charge_point_lifecycle_events',
    where: '"to"::text',
    time: 'at',
    columns: 'id::text,"from","to",event,actor_user_id::text,reason,at',
    order: 'id DESC',
  },
  connections: {
    states: ['open', 'closed'] as readonly string[],
    from: 'charge_point_connections',
    where: "CASE WHEN closed_at IS NULL THEN 'open' ELSE 'closed' END",
    time: 'opened_at',
    columns: 'epoch,opened_at,closed_at,remote_address,close_reason',
    order: 'epoch DESC',
  },
} as const;

/** Một trang lịch sử, mới nhất trước: `page`, `page_size` ≤ 100, `from` / `to` (RFC 3339), `state`. */
async function chargePointHistory(
  db: Db,
  kind: keyof typeof HISTORY,
  chargePointId: string,
  search: URLSearchParams,
) {
  const spec = HISTORY[kind];
  const { page, pageSize, filters } = collectionPage(search, ['from', 'to', 'state'], 100, 100);
  const state = search.get('state');
  if (state !== null && !spec.states.includes(state)) throw new AuthError(400, 'invalid_input');
  const where = `WHERE charge_point_id=$1 AND ($2::text IS NULL OR ${spec.where}=$2)
    AND ($3::timestamptz IS NULL OR ${spec.time}>=$3) AND ($4::timestamptz IS NULL OR ${spec.time}<$4)`;
  const params = [chargePointId, state, filters['from'] ?? null, filters['to'] ?? null];
  const [rows, count] = await Promise.all([
    db.$client.query(
      `SELECT ${spec.columns} FROM ${spec.from} ${where} ORDER BY ${spec.order} LIMIT $5 OFFSET $6`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    db.$client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${spec.from} ${where}`, params),
  ]);
  return { items: rows.rows, total: count.rows[0]!.n, page, page_size: pageSize };
}

export async function runOnboardingRoute(
  route: OnboardingRoute,
  principal: Principal,
  db: Db,
  query: URLSearchParams,
  service: ChargePointOnboardingService | undefined,
  body?: Record<string, unknown>,
  announce: typeof announcePendingToSimulator = announcePendingToSimulator,
  registry?: ConnectionRegistry,
): Promise<OnboardingRouteResult> {
  if (route.kind === 'registry') return { status: 200, body: await listRegistry(db, query) };
  if (route.kind === 'unassigned' && !principal.operatorId) throw new AuthError(403, 'forbidden');
  if (route.kind === 'unassigned')
    return {
      status: 200,
      // T246: every assigned station, or the one `site_id` names (checked by RolesGuard).
      body: await listRegistry(
        db,
        query,
        'registered',
        principal.operatorId!,
        scopeSites(principal),
      ),
    };
  if (route.kind !== 'lifecycle-events' && route.kind !== 'connections' && [...query.keys()].length)
    throw new AuthError(400, 'invalid_input');
  if (route.kind === 'lifecycle-events' || route.kind === 'connections') {
    const parameters = [route.chargePointId, route.role === 'admin' ? null : scopeSites(principal)];
    const cp = await db.$client.query(
      'SELECT 1 FROM charge_points WHERE id=$1 AND ($2::bigint[] IS NULL OR site_id=ANY($2::bigint[]))',
      parameters,
    );
    if (!cp.rowCount) throw new AuthError(404, 'not_found');
    return {
      status: 200,
      body: await chargePointHistory(db, route.kind, route.chargePointId!, query),
    };
  }
  if (!service)
    return {
      status: 503,
      body: { error: 'onboarding_unavailable', detail: 'Onboarding service not wired' },
    };
  const actor = Number(principal.userId);
  try {
    if (route.kind === 'changeSite') {
      const siteId = body?.site_id;
      if (
        !body ||
        Object.keys(body).length !== 1 ||
        typeof siteId !== 'number' ||
        !Number.isSafeInteger(siteId) ||
        siteId < 1
      )
        throw new AuthError(400, 'invalid_input');
      await service.changeSite(actor, Number(route.chargePointId), siteId);
      const [row] = await registryRows(db, { id: route.chargePointId! }, 1, 0);
      return { status: 200, body: row };
    }
    if (route.kind === 'credential') {
      if (body && Object.keys(body).length) throw new AuthError(400, 'invalid_input');
      return {
        status: 200,
        body: onboardBody(
          await service.reissueCredential(
            actor,
            Number(route.chargePointId),
            principal.siteId ?? undefined,
          ),
        ),
      };
    }
    if (route.kind === 'disable' || route.kind === 'enable' || route.kind === 'decommission') {
      const keys = Object.keys(body ?? {});
      // Existing Operator clients send note; both forms now require a reason.
      const reason = body?.reason ?? (route.role === 'operator_staff' ? body?.note : undefined);
      if (
        keys.length !== 1 ||
        !Number.isSafeInteger(Number(route.chargePointId)) ||
        typeof reason !== 'string' ||
        !reason.trim() ||
        reason.trim().length > 500
      )
        throw new AuthError(400, 'invalid_input');
      const r = await service.setInService(
        actor,
        Number(route.chargePointId),
        route.kind === 'disable' ? 'DISABLE' : route.kind === 'enable' ? 'ENABLE' : 'DECOMMISSION',
        reason,
        route.role === 'admin' ? 'admin' : 'operator_staff',
        principal.siteId ?? undefined,
      );
      let warnings: string[] = [];
      if (r.lifecycle === 'decommissioned') {
        const client = registry?.get(r.serialNumber)?.client;
        if (client) {
          try {
            await client.close({ code: 1008, reason: 'Charge point decommissioned' });
          } catch {
            warnings = ['socket_close_failed'];
          }
        }
      } else if (r.lifecycle === 'disabled' || r.lifecycle === 'in_service') {
        warnings = (await registry
          ?.syncAvailability(r.chargePointId, r.serialNumber, r.lifecycle, actor)
          .catch(() => ['change_availability_unconfirmed'])) ?? ['change_availability_timeout'];
      }
      return {
        status: 200,
        body: {
          charge_point_id: String(r.chargePointId),
          lifecycle: r.lifecycle,
          ...(warnings.length ? { warnings } : {}),
        },
      };
    }
    if (route.kind === 'register') {
      const input = parseAssignedRegisterBody(body);
      if (!input.ok) return { status: 400, body: { error: input.error, detail: input.detail } };
      const r = await service.registerDevice(actor, input.value);
      const row = await registryRows(db, { id: String(r.chargePointId) }, 1, 0);
      return { status: 201, body: row[0] };
    }
    if (Object.keys(body ?? {}).length) throw new AuthError(400, 'invalid_input');
    const r = await service.activate(
      actor,
      Number(route.chargePointId),
      principal.siteId ?? undefined,
    );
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

/** OnboardResult on the wire; the password is in it once and is never logged. */
function onboardBody(r: Awaited<ReturnType<ChargePointOnboardingService['activate']>>) {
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

const REGISTRY_SORT = {
  serial_number: 'cp.serial_number',
  display_code: 'cp.display_code',
  model: 'cp.model',
  rated_power_kw: 'cp.rated_power_kw',
  warranty_until: 'cp.warranty_until',
  lifecycle: 'cp.lifecycle',
  site_name: 's.site_name',
  created_at: 'cp.created_at',
};

/** Admin registry, or (`fixed` = 'registered') the operator's "not yet onboarded" list. */
async function listRegistry(
  db: Db,
  search: URLSearchParams,
  fixed?: 'registered',
  operatorId?: string,
  siteIds?: string[],
) {
  const { rest: query, sort } = takeSort(search, REGISTRY_SORT);
  const keys = [...query.keys()];
  const allowed = fixed
    ? ['q', 'page', 'page_size', 'site_id']
    : ['lifecycle', 'q', 'page', 'page_size', 'site_id', 'model_id'];
  if (keys.some((k) => !allowed.includes(k)) || new Set(keys).size !== keys.length)
    throw new AuthError(400, 'invalid_input');
  const lifecycle = fixed ?? query.get('lifecycle');
  const selectedSite = query.get('site_id');
  if (selectedSite !== null) {
    if (!/^[1-9][0-9]{0,18}$/.test(selectedSite) || BigInt(selectedSite) > 9223372036854775807n)
      throw new AuthError(400, 'invalid_input');
    // Operator: RolesGuard already narrowed `siteIds` to this assigned station.
    if (!fixed) siteIds = [selectedSite];
  }
  const modelId = query.get('model_id');
  if (modelId !== null && !/^[1-9][0-9]{0,17}$/.test(modelId))
    throw new AuthError(400, 'invalid_input');
  const q = prefixPattern(query.get('q'));
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (lifecycle !== null && !LIFECYCLES.includes(lifecycle)) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  const filter = { lifecycle, q, operatorId, siteIds, modelId };
  const total = Number(
    (
      await db.$client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM charge_points cp LEFT JOIN sites s ON s.id=cp.site_id WHERE ${REGISTRY_WHERE}`,
        [null, lifecycle, q, operatorId ?? null, siteIds ?? null, modelId],
      )
    ).rows[0]!.n,
  );
  const items = await registryRows(db, filter, pageSize, (page - 1) * pageSize, sort);
  return { items, total, page, page_size: pageSize };
}

interface RegistryRow {
  id: string;
  serial_number: string;
  display_code: string | null;
  model: string | null;
  model_id: string | null;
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

/**
 * $1 id, $2 lifecycle, $3 serial / display code / model prefix pattern, $4 operator owning the
 * assigned site, $6 catalogue model, $5 the stations allowed (T246: an Operator request's stations;
 * the Admin's `site_id` filter as a one-item list).
 */
const REGISTRY_WHERE = `($1::bigint IS NULL OR cp.id=$1)
  AND cp.lifecycle<>'decommissioned'
  AND ($2::charge_point_lifecycle IS NULL OR cp.lifecycle=$2)
  AND ($3::text IS NULL OR cp.serial_number ILIKE $3 OR cp.display_code ILIKE $3 OR cp.model ILIKE $3)
  AND ($4::bigint IS NULL OR s.operator_id=$4)
  AND ($5::bigint[] IS NULL OR s.id=ANY($5::bigint[]))
  AND ($6::bigint IS NULL OR cp.model_id=$6)`;

/** RegistryChargePoint rows, newest first; `id` picks one row (after register, free-vend tag). */
export async function registryRows(
  db: Db,
  filter: {
    id?: string;
    lifecycle?: string | null;
    q?: string | null;
    operatorId?: string;
    siteIds?: string[];
    modelId?: string | null;
  },
  limit: number,
  offset: number,
  sort: string | null = null,
) {
  const rows = (
    await db.$client.query<RegistryRow>(
      `SELECT cp.id::text AS id,cp.serial_number,cp.display_code,cp.model,cp.model_id::text AS model_id,cp.firmware_version,
         cp.rated_power_kw::text AS rated_power_kw,to_char(cp.warranty_until,'YYYY-MM-DD') AS warranty_until,
         cp.lifecycle::text AS lifecycle,cp.is_online,cp.free_vend_tag,
         o.id::text AS operator_id,o.legal_name AS operator_name,
         s.id::text AS site_id,s.site_code,s.site_name,cp.created_at
       FROM charge_points cp LEFT JOIN sites s ON s.id=cp.site_id
       LEFT JOIN operators o ON o.id=s.operator_id
       WHERE ${REGISTRY_WHERE}
       ORDER BY ${orderBy(sort, 'cp.id DESC')} LIMIT $7 OFFSET $8`,
      [
        filter.id ?? null,
        filter.lifecycle ?? null,
        filter.q ?? null,
        filter.operatorId ?? null,
        filter.siteIds ?? null,
        filter.modelId ?? null,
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
    model_id: r.model_id,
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
