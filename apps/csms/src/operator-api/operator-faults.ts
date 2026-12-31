/**
 * Operator fault API (FE-04a, UC-OPS-03, screen 21; D37–D42) behind RolesGuard `operator_staff`:
 *   GET  /api/operator/v1/faults?status=open|all|raised|acknowledged|resetting|resolved
 *        [&page=1..][&page_size=1..100][&charge_point_id=][&severity=critical|major|minor|none]
 *        → { items, total, page, page_size }
 *   POST /api/operator/v1/faults/{id}/acknowledge | close     (no body)
 *   POST /api/operator/v1/faults/{id}/reset                   { type: Soft|Hard, force?: boolean }
 *   GET  /api/operator/v1/fault-reports?status=waiting[&page=1..][&page_size=1..100]
 *        → { items, total, page, page_size }: driver reports still below BR-P42, one row per connector
 * T226: GET /api/admin/v1/faults takes the same query and lists every Operator (list only).
 * Every Operator call is scoped to the token's Operator (a FaultEvent of another Operator is 404) and records
 * the staff user as actor. Manager and technician may both act (D42). Logic: console/fault-actions.ts.
 */
import { takeSort } from './list-sort.js';
import { sessionFilters } from '../sessions/session-query.js';
import { FAULT_SORT, type FaultListExtra } from '../stations/faults/fault-queries.js';
import { FaultActionError, type FaultActions, type FaultActor } from '../console/fault-actions.js';
import { sql } from 'drizzle-orm';
import type { Db, DbExecutor } from '../db/db.module.js';
import { OFFLINE_ERROR_CODE, type FaultSeverity } from '../stations/faults/error-code-guide.js';
import { listWaitingReports } from '../stations/faults/fault-queries.js';
import { REPORT_WINDOW_MS } from '../stations/faults/fault.types.js';
import type {
  FaultListFilter,
  FaultListItem,
  ResetType,
} from '../stations/faults/fault.service.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';

/** Wire types mirrored in packages/shared/src/api/faults.ts (D14: the CSMS does not import it). */
type FaultAction = 'acknowledge' | 'reset' | 'close';

const FAULT_PATH = /^\/faults(?:\/([1-9][0-9]{0,14})\/(acknowledge|reset|close))?$/;
/** Contract §2.4: page from 1, page_size 1–100 (default 50). */
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
export const MAX_PAGE = 10_000;
const STATUSES: readonly string[] = [
  'open',
  'all',
  'raised',
  'acknowledged',
  'resetting',
  'resolved',
] satisfies FaultListFilter[];
const SEVERITIES: readonly string[] = [
  'critical',
  'major',
  'minor',
  'none',
] satisfies FaultSeverity[];

export type FaultRoute =
  | {
      kind: 'list';
      status: FaultListFilter;
      page: number;
      pageSize: number;
      extra: FaultListExtra;
      /** FE-05: only this charge point (still scoped to the Operator). */
      chargePointId?: number;
      /** Screen 21 "Mức độ": the severity shown on the row. */
      severity?: FaultSeverity;
    }
  | { kind: 'action'; id: number; action: FaultAction };

const FAULT_KEYS = [
  'status',
  'page',
  'page_size',
  'charge_point_id',
  'severity',
  'from',
  'to',
  'site_id',
];

/** `from` / `to` (RFC 3339, cùng quy tắc danh sách phiên) và `site_id`; sai → 400. */
function faultPeriod(query: URLSearchParams): Omit<FaultListExtra, 'sort'> {
  const picked = new URLSearchParams(
    [...query].filter(([k]) => k === 'from' || k === 'to' || k === 'site_id'),
  );
  const { from, to, site_id: siteId } = sessionFilters(picked, ['from', 'to', 'site_id']);
  if (siteId !== undefined && siteId.length > 15)
    throw new FaultActionError(400, 'invalid_input', 'site_id');
  return {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(siteId ? { siteId: Number(siteId) } : {}),
  };
}

/** Matches `rest` (path after /api/operator/v1); null if it is not a fault route. */
export function matchFaultRoute(rest: string, search: URLSearchParams): FaultRoute | null {
  const m = FAULT_PATH.exec(rest);
  if (!m) return null;
  const { rest: query, sort } = m[1] ? { rest: search, sort: null } : takeSort(search, FAULT_SORT);
  if (m[1]) {
    if ([...query.keys()].length > 0) throw new FaultActionError(400, 'invalid_input', 'query');
    return { kind: 'action', id: Number(m[1]), action: m[2] as FaultAction };
  }
  const keys = [...query.keys()];
  if (keys.some((k) => !FAULT_KEYS.includes(k)) || new Set(keys).size !== keys.length)
    throw new FaultActionError(400, 'invalid_input', 'query');
  const status = query.get('status') ?? 'open';
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    !STATUSES.includes(status) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new FaultActionError(
      400,
      'invalid_input',
      `status=${STATUSES.join('|')}, page=1..${MAX_PAGE}, page_size=1..${MAX_PAGE_SIZE}`,
    );
  const cp = query.get('charge_point_id');
  if (cp !== null && !/^[1-9][0-9]{0,14}$/.test(cp))
    throw new FaultActionError(400, 'invalid_input', 'charge_point_id');
  const severity = query.get('severity');
  if (severity !== null && !SEVERITIES.includes(severity))
    throw new FaultActionError(400, 'invalid_input', `severity=${SEVERITIES.join('|')}`);
  return {
    kind: 'list',
    status: status as FaultListFilter,
    page,
    pageSize,
    extra: { sort, ...faultPeriod(query) },
    ...(cp === null ? {} : { chargePointId: Number(cp) }),
    ...(severity === null ? {} : { severity: severity as FaultSeverity }),
  };
}

/** Plain decimal, no sign or leading zero; NaN otherwise. */
export function intParam(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  return /^(0|[1-9][0-9]{0,5})$/.test(raw) ? Number(raw) : NaN;
}

/** `body` is the parsed JSON object for `reset`, undefined otherwise. Returns the response body. */
export async function runFaultRoute(
  route: FaultRoute,
  principal: Principal,
  actions: FaultActions,
  body?: Record<string, unknown>,
): Promise<unknown> {
  // T226: an Admin lists every Operator's faults (no scope) and never acts on one.
  const actor: FaultActor | null =
    principal.role === 'admin'
      ? null
      : {
          userId: Number(principal.userId),
          operatorId: Number(principal.operatorId),
          // T246: every assigned station, or the one the request names.
          siteIds: scopeSites(principal).map(Number),
        };
  if (route.kind === 'list') {
    const [rows, total] = await Promise.all([
      actions.list(
        route.status,
        route.pageSize,
        actor,
        (route.page - 1) * route.pageSize,
        route.chargePointId,
        route.severity,
        route.extra,
      ),
      actions.count(route.status, actor, route.chargePointId, route.severity, route.extra),
    ]);
    return {
      items: rows.map((f) => toDto(f, actions)),
      total,
      page: route.page,
      page_size: route.pageSize,
    };
  }
  if (!actor) throw new FaultActionError(404, 'not_found', 'fault');
  switch (route.action) {
    case 'acknowledge':
      return ids(await actions.acknowledge(route.id, actor));
    case 'close':
      return ids(await actions.close(route.id, actor));
    case 'reset': {
      const { type, force } = resetInput(body);
      const r = await actions.reset(route.id, type, force, actor);
      return {
        fault_id: String(r.fault_id),
        command_id: String(r.command_id),
        reset_status: r.reset_status,
        fault_status: r.fault_status,
        forced: r.forced,
      };
    }
  }
}

function resetInput(body: Record<string, unknown> | undefined) {
  const keys = Object.keys(body ?? {});
  const type = body?.['type'];
  const force = body?.['force'] ?? false;
  if (
    keys.some((k) => k !== 'type' && k !== 'force') ||
    (type !== 'Soft' && type !== 'Hard') ||
    typeof force !== 'boolean'
  )
    throw new FaultActionError(400, 'invalid_input', 'type: Soft|Hard, force?: boolean');
  return { type: type as ResetType, force };
}

function ids(r: { id: number; status: string }) {
  return { id: String(r.id), status: r.status };
}

/** The `OperatorFault` wire shape; also used by the charge point detail (FE-05). */
export function toDto(f: FaultListItem, actions: FaultActions) {
  const deadline =
    f.status === 'resetting' && f.resetRequestedAt
      ? new Date(f.resetRequestedAt.getTime() + actions.resetTimeoutS * 1000).toISOString()
      : null;
  return {
    id: String(f.id),
    charge_point_id: String(f.chargePointId),
    event_no: f.eventNo,
    kind:
      f.source === 'driver_report'
        ? 'driver_report'
        : f.errorCode === OFFLINE_ERROR_CODE
          ? 'offline'
          : ('faulted' as 'faulted' | 'offline' | 'driver_report'),
    charge_point_serial: f.serial,
    station_name: f.siteName,
    connector_no: f.connectorNo,
    error_code: f.errorCode,
    severity: f.severity,
    hint: f.hint,
    status: f.status,
    raised_at: f.raisedAt.toISOString(),
    acknowledged_at: f.acknowledgedAt?.toISOString() ?? null,
    resolved_at: f.resolvedAt?.toISOString() ?? null,
    reset:
      f.resetCommandId === null
        ? null
        : {
            command_id: String(f.resetCommandId),
            status: f.resetCommandStatus ?? 'pending',
            deadline,
          },
    charge_point_online: f.isOnline,
    /** Driver reports attached to this FaultEvent (F-05). */
    report_count: f.reportCount,
    report_descriptions: f.reportDescriptions ?? [],
    allowed_actions: actions.allowedActions(f.status),
  };
}

export interface FaultReportRoute {
  status: 'waiting';
  page: number;
  pageSize: number;
}

/**
 * `GET /fault-reports?status=waiting` (WF-04, screen 21 "Báo cáo chờ xác minh"). `status` defaults to
 * `waiting`, the only value: reports attached to a FaultEvent already show in `/faults`.
 */
export function matchFaultReportRoute(
  rest: string,
  query: URLSearchParams,
): FaultReportRoute | null {
  if (rest !== '/fault-reports') return null;
  const keys = [...query.keys()];
  if (
    keys.some((k) => !['status', 'page', 'page_size'].includes(k)) ||
    new Set(keys).size !== keys.length
  )
    throw new FaultActionError(400, 'invalid_input', 'query');
  const status = query.get('status') ?? 'waiting';
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    status !== 'waiting' ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new FaultActionError(
      400,
      'invalid_input',
      `status=waiting, page=1..${MAX_PAGE}, page_size=1..${MAX_PAGE_SIZE}`,
    );
  return { status, page, pageSize };
}

/** The `WaitingFaultReport` list (packages/shared/src/api/faults.ts), scoped to the token's Operator. */
export async function runFaultReportRoute(
  route: FaultReportRoute,
  principal: Principal,
  db: DbExecutor,
  at: Date = new Date(),
) {
  const { items, total } = await listWaitingReports(
    db,
    Number(principal.operatorId),
    route.pageSize,
    (route.page - 1) * route.pageSize,
    REPORT_WINDOW_MS,
    at,
    scopeSites(principal).map(Number),
  );
  return {
    items: items.map((g) => ({
      connector_id: String(g.connectorId),
      charge_point_id: String(g.chargePointId),
      charge_point_serial: g.serial,
      display_code: g.displayCode,
      station_name: g.siteName,
      connector_no: g.connectorNo,
      connector_status: g.connectorStatus,
      driver_count: g.driverCount,
      report_count: g.reportCount,
      first_reported_at: g.firstReportedAt.toISOString(),
      last_reported_at: g.lastReportedAt.toISOString(),
      /** The row leaves the list when its newest report leaves the 2 h window (BR-P42). */
      expires_at: new Date(g.lastReportedAt.getTime() + REPORT_WINDOW_MS).toISOString(),
      latest_description: g.latestDescription,
      latest_report_id: g.latestReportId,
    })),
    total,
    page: route.page,
    page_size: route.pageSize,
  };
}

export async function rejectWaitingFaultReport(db: Db, principal: Principal, id: string) {
  return db.transaction(async (tx) => {
    const report = (
      await tx.execute<{ connector_id: string }>(sql`
      SELECT r.connector_id::text FROM fault_reports r
      JOIN connectors c ON c.id=r.connector_id
      JOIN charge_points cp ON cp.id=c.charge_point_id JOIN sites st ON st.id=cp.site_id
      WHERE r.id=${id} AND st.operator_id=${principal.operatorId}
        AND st.id::text = ANY(${`{${scopeSites(principal).join(',')}}`}::text[])
      FOR NO KEY UPDATE OF c
    `)
    ).rows[0];
    if (!report) throw new FaultActionError(404, 'not_found', 'fault_report');
    const changed = await tx.execute(sql`
      UPDATE fault_reports SET cleared_at=now(), cleared_by=${principal.userId}, updated_at=now()
      WHERE id=${id} AND fault_event_id IS NULL AND cleared_at IS NULL
      RETURNING id
    `);
    if (!changed.rows.length) throw new FaultActionError(409, 'report_not_waiting', 'fault_report');
    return { id };
  });
}
