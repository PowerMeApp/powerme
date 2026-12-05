/**
 * T224 — trạm Hoạt động / Tạm ngừng (đổi qua lại, không xoá: giữ lịch sử phiên và doanh thu), cho
 * cả hai mặt API, cùng một trang trạm của dashboard:
 *   POST /api/{admin|operator}/v1/sites/{id}/suspend   { reason }  → Tạm ngừng
 *   POST /api/{admin|operator}/v1/sites/{id}/resume    { reason }  → Hoạt động lại
 *   GET  /api/{admin|operator}/v1/sites/{id}/status-events          lịch sử trạng thái (cả lịch sử)
 *   GET  /api/{admin|operator}/v1/sites/{id}/faults?status=&from=&to=&page=&page_size=
 *        sự cố của mọi trụ trong trạm, mới trước; from / to là NGÀY giờ Việt Nam (gồm cả hai đầu)
 * Phạm vi: Admin mọi trạm (trạm không có → 404); Operator chỉ trạm của tài khoản (T209, BR-P58),
 * trạm khác → 404 (không lộ là có). Người thực hiện lấy từ token, không bao giờ từ body.
 *
 * Mọi chuyển trạng thái đi qua MỘT hàm `siteTransition` (máy trạng thái). Tạm ngừng không đổi vòng
 * đời trụ (trụ chỉ dùng được khi trạm đang hoạt động — chặn phía tài xế là việc của T220) và bị từ
 * chối khi trạm còn phiên pending / active / paused / stopping / orphaned chưa dừng hoặc một lệnh bắt đầu sạc chưa thành
 * phiên (409 `site_has_running_session`).
 */
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { guideFor, OFFLINE_ERROR_CODE } from '../stations/faults/error-code-guide.js';
import { AuthError } from '../users/auth.js';
import type { Principal } from '../users/roles-guard.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

export type SiteStatus = 'active' | 'suspended';
export type SiteStatusAction = 'suspend' | 'resume';

/** STM trạm (T224): hai trạng thái, hai chuyển. */
const TRANSITIONS: Record<SiteStatusAction, { from: SiteStatus; to: SiteStatus }> = {
  suspend: { from: 'active', to: 'suspended' },
  resume: { from: 'suspended', to: 'active' },
};

export type TransitionResult =
  | { ok: true; to: SiteStatus }
  | { ok: false; error: 'site_already_suspended' | 'site_already_active' };

/** The one state machine of a site's status: `action` from `current`, or why it is refused. */
export function siteTransition(current: SiteStatus, action: SiteStatusAction): TransitionResult {
  const t = TRANSITIONS[action];
  if (current === t.from) return { ok: true, to: t.to };
  return {
    ok: false,
    error: current === 'suspended' ? 'site_already_suspended' : 'site_already_active',
  };
}

export const MAX_REASON = 500;

export type SiteStatusRoute =
  | { kind: 'action'; siteId: string; action: SiteStatusAction; method: 'POST' }
  | { kind: 'events'; siteId: string; method: 'GET' }
  | { kind: 'faults'; siteId: string; method: 'GET' };

const PATH = /^\/sites\/([1-9][0-9]{0,15})\/(suspend|resume|status-events|faults)$/;

/** `rest` = path after /api/{admin|operator}/v1; null if it is another route. */
export function matchSiteStatusRoute(rest: string): SiteStatusRoute | null {
  const m = PATH.exec(rest);
  if (!m) return null;
  const siteId = m[1]!;
  if (m[2] === 'status-events') return { kind: 'events', siteId, method: 'GET' };
  if (m[2] === 'faults') return { kind: 'faults', siteId, method: 'GET' };
  return { kind: 'action', siteId, action: m[2] as SiteStatusAction, method: 'POST' };
}

/** `/sites/{id}/faults` takes a query (read by the router before its QUERY_PATHS check). */
export const SITE_QUERY_PATH = /^\/api\/(?:operator|admin)\/v1\/sites\/[1-9][0-9]{0,15}\/faults$/;

export interface RouteResult {
  status: number;
  body: unknown;
}

const notFound = () => ({
  status: 404,
  body: { error: 'site_not_found', detail: 'Không tìm thấy trạm' },
});

/** Operator: only the account's own site. Admin: any site that exists. Returns false → 404. */
async function inScope(db: Db, principal: Principal, siteId: string) {
  if (principal.role !== 'admin') return principal.siteId === siteId;
  const r = await db.$client.query('SELECT 1 FROM sites WHERE id=$1', [siteId]);
  return r.rowCount === 1;
}

function parseReason(body: Record<string, unknown> | undefined): string | null {
  if (!body || Object.keys(body).some((k) => k !== 'reason')) return null;
  const r = body['reason'];
  if (typeof r !== 'string') return null;
  const t = r.trim();
  return t.length >= 1 && t.length <= MAX_REASON ? t : null;
}

/** A session still running, or a driver start not yet a session (pending start). */
const RUNNING_SQL = `SELECT
  (SELECT count(*)::int FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
    WHERE cp.site_id=$1 AND s.received_stopped_at IS NULL
      AND s.status IN ('pending','active','paused','stopping','orphaned')) +
  (SELECT count(*)::int FROM driver_charge_intents i
    JOIN connectors c ON c.id=i.connector_id JOIN charge_points cp ON cp.id=c.charge_point_id
    WHERE cp.site_id=$1 AND i.session_id IS NULL AND i.connector_released_at IS NULL
      AND i.state NOT IN ('rejected','settled','released')) AS n`;

/** POST …/suspend | …/resume. */
export async function changeSiteStatus(
  db: Db,
  principal: Principal,
  siteId: string,
  action: SiteStatusAction,
  body: Record<string, unknown>,
  registry?: ConnectionRegistry,
): Promise<RouteResult> {
  // Scope first: another Operator's site is 404 even with a bad body (no hint that it exists).
  if (!(await inScope(db, principal, siteId))) return notFound();
  const reason = parseReason(body);
  if (reason === null)
    return {
      status: 400,
      body: { error: 'invalid_input', detail: `reason is required (1–${MAX_REASON} characters)` },
    };
  const result = await chargeTransaction(db, async (client) => {
    const site = (
      await client.query<{ status: SiteStatus }>(
        'SELECT status::text AS status FROM sites WHERE id=$1 FOR UPDATE',
        [siteId],
      )
    ).rows[0];
    if (!site) return notFound();
    const t = siteTransition(site.status, action);
    if (!t.ok)
      return {
        status: 409,
        body: {
          error: t.error,
          detail:
            t.error === 'site_already_suspended' ? 'Trạm đang tạm ngừng' : 'Trạm đang hoạt động',
        },
      };
    if (t.to === 'suspended') {
      const running = (await client.query<{ n: number }>(RUNNING_SQL, [siteId])).rows[0]!.n;
      if (running > 0)
        return {
          status: 409,
          body: {
            error: 'site_has_running_session',
            detail: `Trạm còn ${running} phiên sạc đang chạy hoặc đang bắt đầu`,
            running_sessions: running,
          },
        };
    }
    await client.query('UPDATE sites SET status=$2,updated_at=now() WHERE id=$1', [siteId, t.to]);
    const { id } = (
      await client.query<{ id: string }>(
        `INSERT INTO site_status_events(site_id,from_status,to_status,actor_user_id,reason)
         VALUES($1,$2,$3,$4,$5) RETURNING id::text AS id`,
        [siteId, site.status, t.to, principal.userId, reason],
      )
    ).rows[0]!;
    const event = (await client.query<EventRow>(`${EVENT_SELECT} WHERE e.id=$1`, [id])).rows[0]!;
    return { status: 200, body: { site_id: siteId, status: t.to, event: presentEvent(event) } };
  });
  if (result.status !== 200) return result;
  // RPC must run after commit so inbound StatusNotification can acquire the same rows.
  let warnings: string[] = [];
  try {
    const points = (
      await db.$client.query<{
        id: string;
        serial_number: string;
        lifecycle: 'in_service' | 'disabled';
      }>(
        `SELECT id::text,serial_number,lifecycle FROM charge_points
      WHERE site_id=$1 AND lifecycle IN ('in_service','disabled') ORDER BY id`,
        [siteId],
      )
    ).rows;
    warnings = [
      ...new Set(
        (
          await Promise.all(
            points.map(
              (cp) =>
                registry
                  ?.syncAvailability(cp.id, cp.serial_number, cp.lifecycle, principal.userId)
                  .catch(() => ['change_availability_unconfirmed']) ?? [
                  'change_availability_timeout',
                ],
            ),
          )
        ).flat(),
      ),
    ];
  } catch {
    warnings = ['change_availability_unconfirmed'];
  }
  return { ...result, body: { ...result.body, ...(warnings.length ? { warnings } : {}) } };
}

interface EventRow {
  id: string;
  from_status: SiteStatus;
  to_status: SiteStatus;
  actor_user_id: string;
  actor_name: string;
  actor_email: string;
  reason: string;
  at: Date;
}

const EVENT_SELECT = `SELECT e.id::text AS id,e.from_status::text AS from_status,e.to_status::text AS to_status,
    e.actor_user_id::text AS actor_user_id,u.full_name AS actor_name,u.email AS actor_email,e.reason,e.at
  FROM site_status_events e JOIN users u ON u.id=e.actor_user_id`;

const presentEvent = (r: EventRow) => ({
  id: r.id,
  from_status: r.from_status,
  to_status: r.to_status,
  actor_user_id: r.actor_user_id,
  actor_name: r.actor_name,
  actor_email: r.actor_email,
  reason: r.reason,
  at: r.at.toISOString(),
});

/** GET …/status-events: the whole history of one site, newest first. */
export async function listSiteStatusEvents(
  db: Db,
  principal: Principal,
  siteId: string,
): Promise<RouteResult> {
  if (!(await inScope(db, principal, siteId))) return notFound();
  const rows = (
    await db.$client.query<EventRow>(
      `${EVENT_SELECT} WHERE e.site_id=$1 ORDER BY e.at DESC, e.id DESC`,
      [siteId],
    )
  ).rows;
  return { status: 200, body: { items: rows.map(presentEvent) } };
}

const FAULT_STATUSES = ['open', 'all', 'raised', 'acknowledged', 'resetting', 'resolved'];
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export interface SiteFaultQuery {
  status: string;
  from: string | null;
  to: string | null;
  page: number;
  pageSize: number;
}

/** Query of GET …/faults; 400 `invalid_input` on any unknown, repeated or malformed parameter. */
export function parseSiteFaultQuery(query: URLSearchParams): SiteFaultQuery {
  const keys = [...query.keys()];
  const status = query.get('status') ?? 'all';
  const from = query.get('from');
  const to = query.get('to');
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  // A real calendar day: Date rolls 2026-02-31 over to 03-03, so it must read back unchanged
  // (otherwise PostgreSQL fails on ::date and the route answers 500).
  const validDay = (d: string | null) =>
    d === null ||
    (DAY.test(d) &&
      !d.startsWith('0000') &&
      new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d);
  if (
    keys.some((k) => !['status', 'from', 'to', 'page', 'page_size'].includes(k)) ||
    new Set(keys).size !== keys.length ||
    !FAULT_STATUSES.includes(status) ||
    !validDay(from) ||
    !validDay(to) ||
    (from !== null && to !== null && from > to) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  return { status, from, to, page, pageSize };
}

interface FaultRow {
  id: string;
  event_no: string;
  source: string;
  charge_point_id: string;
  charge_point_serial: string;
  display_code: string | null;
  connector_no: number | null;
  error_code: string | null;
  status: string;
  raised_at: Date;
  acknowledged_at: Date | null;
  resolved_at: Date | null;
  report_count: number;
}

/** GET …/faults: every FaultEvent of the site's charge points, newest first, paged. */
export async function listSiteFaults(
  db: Db,
  principal: Principal,
  siteId: string,
  query: URLSearchParams,
): Promise<RouteResult> {
  if (!(await inScope(db, principal, siteId))) return notFound();
  const q = parseSiteFaultQuery(query);
  const params = [siteId, q.status, q.from, q.to];
  const where = `FROM fault_events f JOIN charge_points cp ON cp.id=f.charge_point_id
    LEFT JOIN connectors c ON c.id=f.connector_id
    WHERE cp.site_id=$1
      AND ($2::text='all' OR ($2::text='open' AND f.status<>'resolved') OR f.status::text=$2::text)
      AND ($3::date IS NULL OR f.raised_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
      AND ($4::date IS NULL OR f.raised_at < (($4::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))`;
  const [count, rows] = await Promise.all([
    db.$client.query<{ n: number }>(`SELECT count(*)::int AS n ${where}`, params),
    db.$client.query<FaultRow>(
      `SELECT f.id::text AS id,f.event_no::text AS event_no,f.source::text AS source,
         cp.id::text AS charge_point_id,cp.serial_number AS charge_point_serial,cp.display_code,
         c.connector_no,f.error_code,f.status::text AS status,f.raised_at,f.acknowledged_at,f.resolved_at,
         (SELECT count(*)::int FROM fault_reports r WHERE r.fault_event_id=f.id) AS report_count
       ${where} ORDER BY f.raised_at DESC, f.id DESC LIMIT $5 OFFSET $6`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize],
    ),
  ]);
  return {
    status: 200,
    body: {
      items: rows.rows.map((f) => {
        const g = guideFor(f.error_code);
        return {
          id: f.id,
          event_no: Number(f.event_no),
          kind:
            f.source === 'driver_report'
              ? 'driver_report'
              : f.error_code === OFFLINE_ERROR_CODE
                ? 'offline'
                : 'faulted',
          charge_point_id: f.charge_point_id,
          charge_point_serial: f.charge_point_serial,
          display_code: f.display_code,
          connector_no: f.connector_no ?? (f.source === 'ocpp' ? 0 : null),
          error_code: f.error_code,
          severity: g.severity,
          hint: g.hint,
          status: f.status,
          raised_at: f.raised_at.toISOString(),
          acknowledged_at: f.acknowledged_at?.toISOString() ?? null,
          resolved_at: f.resolved_at?.toISOString() ?? null,
          report_count: f.report_count,
        };
      }),
      total: count.rows[0]!.n,
      page: q.page,
      page_size: q.pageSize,
    },
  };
}
