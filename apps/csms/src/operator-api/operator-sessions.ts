import { collectionPage, filterSql } from '../sessions/session-query.js';
/**
 * Operator session queues (FE-12, screen 23, UC-OPS-05, WF-03) behind RolesGuard `operator_staff`:
 *   GET  /api/operator/v1/sessions?queue=unattributed|review[&page=1..][&page_size=1..100]
 *        → { queue, items, total, page, page_size }
 *   POST /api/operator/v1/sessions/{id}/assign    { driver_id, note }      (F-12, BR-P06/P08)
 *   POST /api/operator/v1/sessions/{id}/close     { reason, note }         (F-12)
 *   POST /api/operator/v1/sessions/{id}/resolve   { resolution, note }     (STM-1 #17)
 *   GET  /api/operator/v1/sessions/{id}            chi tiết chỉ đọc + phân rã khung giờ (T221)
 *
 * A thin wrapper: all rules (operator scope, row lock, BR-P08 blockers, idempotency, settlement)
 * stay in Trí's services (BE-18 SessionReviewService, BE-24 UnattributedSessionService). The only
 * difference from the console routes is the actor: the token's staff user, never a body field
 * (docs/BE-24-UNATTRIBUTED.md "khi có đăng nhập operator … chỉ cần thay nguồn operatorUserId").
 * Lists are scoped to the token's Operator. Error codes and HTTP statuses are the console's.
 */
import { FaultActionError } from '../console/fault-actions.js';
import type { Db } from '../db/db.module.js';
import { breakdownFields, loadSessionBreakdown } from '../sessions/session-breakdown.js';
import { meterTelemetry } from '../sessions/session-collections.js';
import { ITEM_SQL, SESSION_SORT, toItem, type Row } from './admin-sessions.js';
import { orderBy, takeSort } from './list-sort.js';
import {
  DECISION_EVENTS,
  NOT_ASSIGNABLE_SQL,
  STOPPED_STATUSES,
} from '../sessions/unattributed-session.service.js';
import { DECISION_DETAIL } from '../console/console.commands.js';
import {
  SessionReviewError,
  type SessionReviewService,
} from '../sessions/session-review.service.js';
import {
  UnattributedSessionError,
  type UnattributedSessionService,
} from '../sessions/unattributed-session.service.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';
import { maskDriver, maskTag } from '../users/pii-mask.js';

export interface SessionQueueDeps {
  review?: SessionReviewService;
  unattributed?: UnattributedSessionService;
}

type Queue = 'unattributed' | 'review';
type SessionAction = 'assign' | 'close' | 'resolve' | 'assignment-options';

export type SessionRoute =
  | { kind: 'general'; query: URLSearchParams }
  | { kind: 'list'; queue: Queue; page: number; pageSize: number }
  | { kind: 'action'; id: number; action: SessionAction }
  | { kind: 'detail'; id: number };

const SESSION_PATH =
  /^\/sessions(?:\/([1-9][0-9]{0,14})\/(assign|close|resolve|assignment-options))?$/;
/** Contract §2.4: page from 1, page_size 1–100 (default 50). */
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
/**
 * The services read at most 500 rows per queue (newest first); pages are cut from those. A queue of
 * more than 500 undecided sessions for one Operator is far beyond the pilot, and `total` says 500.
 */
const QUEUE_CAP = 500;

/** Matches `rest` (path after /api/operator/v1); null if it is not a session route. */
export function matchSessionRoute(rest: string, query: URLSearchParams): SessionRoute | null {
  const keys = [...query.keys()];
  // T221: GET /sessions/{id}. Một đoạn không phải id hợp lệ → 400, không rơi xuống 404 route lạ.
  const detail = /^\/sessions\/([^/]+)$/.exec(rest);
  if (detail) {
    if (!/^[1-9][0-9]{0,14}$/.test(detail[1]!) || keys.length > 0)
      throw new FaultActionError(400, 'invalid_input', 'sessionId');
    return { kind: 'detail', id: Number(detail[1]) };
  }
  const m = SESSION_PATH.exec(rest);
  if (!m) return null;
  if (m[1]) {
    if (keys.length > 0) throw new FaultActionError(400, 'invalid_input', 'query');
    return { kind: 'action', id: Number(m[1]), action: m[2] as SessionAction };
  }
  if (!query.has('queue')) {
    collectionPage(takeQ(takeNeedsAction(takeSort(query, SESSION_SORT).rest).rest).rest, [
      'status',
      'payment_mode',
      'charge_point_id',
      'connector_id',
      'from',
      'to',
    ]);
    return { kind: 'general', query };
  }
  if (
    keys.some((k) => !['queue', 'page', 'page_size'].includes(k)) ||
    new Set(keys).size !== keys.length
  )
    throw new FaultActionError(400, 'invalid_input', 'query');
  const queue = query.get('queue') ?? 'unattributed';
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (queue !== 'unattributed' && queue !== 'review') ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE) ||
    !(page >= 1 && (page - 1) * pageSize < QUEUE_CAP)
  )
    throw new FaultActionError(
      400,
      'invalid_input',
      `queue=unattributed|review, page_size=1..${MAX_PAGE_SIZE}, page within the first ${QUEUE_CAP} rows`,
    );
  return { kind: 'list', queue, page, pageSize };
}

/** Plain decimal, no sign or leading zero; NaN otherwise. */
function intParam(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  return /^[1-9][0-9]{0,5}$/.test(raw) ? Number(raw) : NaN;
}

/**
 * T221 — chi tiết một phiên (chỉ đọc) của trạm mình: cùng điều kiện phạm vi với lockOperatorSession
 * (operator + trạm của token, BR-P58) nhưng không khoá dòng. Phiên trạm khác hay không tồn tại đều
 * 404, không lộ phiên có tồn tại hay không. Không lộ thêm thông tin tài xế so với list: bỏ `driver`,
 * các lần sửa (số dư ví, email admin), điểm, trường hành động của admin.
 * T241: kèm 100 mẫu công tơ đầu (`meter_values`, `meter_values_total`) cho biểu đồ điện năng chỉ
 * đọc; không kèm pauses / reconciliation_records (vẫn chỉ Admin).
 */
export async function getOperatorSession(db: Db, sessionId: number, principal: Principal) {
  const row = (
    await db.$client.query(
      `${ITEM_SQL} WHERE s.id = $1 AND st.operator_id = $2 AND st.id = ANY($3::bigint[])`,
      [sessionId, principal.operatorId, scopeSites(principal)],
    )
  ).rows[0] as Row | undefined;
  if (!row) throw new FaultActionError(404, 'not_found', 'Không có phiên này');
  const { driver: _driver, ...item } = toItem(row);
  // T223: same decision fields as the list, so the page's buttons follow the decisions taken.
  const [decision] = (
    await db.$client.query(
      `SELECT array_remove(ARRAY[
           CASE WHEN ${ASSIGN_SQL} THEN 'assign' END,
           CASE WHEN ${RESOLVE_SQL} THEN 'resolve' END
         ], NULL) AS needs_action,
         ${NOT_ASSIGNABLE_SQL} AS not_assignable_reason
       FROM sessions s LEFT JOIN rfid_cards rc ON rc.id=s.rfid_card_id WHERE s.id=$3`,
      [STOPPED_STATUSES, DECISION_EVENTS, sessionId],
    )
  ).rows;
  return {
    ...item,
    needs_action: (decision?.needs_action as string[] | undefined) ?? [],
    not_assignable_reason: (decision?.not_assignable_reason as string | null | undefined) ?? null,
    cp_started_at: row['cp_started_at'] as Date,
    cp_stopped_at: (row['cp_stopped_at'] as Date | null) ?? null,
    ...breakdownFields(await loadSessionBreakdown(db.$client, sessionId)),
    ...(await meterTelemetry(db, sessionId)),
  };
}

/** Operator list keys besides `needs_action` (T222). */
const GENERAL_KEYS = ['status', 'payment_mode', 'charge_point_id', 'connector_id', 'from', 'to'];

/**
 * T223: `needs_action=true` keeps only sessions waiting for a staff decision. Taken out before
 * `collectionPage`, which rejects unknown keys; any other value (or a repeat) is 400.
 */
export function takeNeedsAction(query: URLSearchParams): {
  needsAction: boolean;
  rest: URLSearchParams;
} {
  const values = query.getAll('needs_action');
  if (values.length === 0) return { needsAction: false, rest: query };
  if (values.length > 1 || values[0] !== 'true')
    throw new FaultActionError(400, 'invalid_input', 'needs_action');
  const rest = new URLSearchParams(query);
  rest.delete('needs_action');
  return { needsAction: true, rest };
}

/** `q` của danh sách Operator: 1–100 ký tự, không ký tự điều khiển; sai hoặc lặp → 400. */
export function takeQ(query: URLSearchParams): { q: string | null; rest: URLSearchParams } {
  const values = query.getAll('q');
  if (values.length === 0) return { q: null, rest: query };
  const q = values[0]!.trim();
  if (values.length > 1 || !q || q.length > 100 || /[\x00-\x1f\x7f]/.test(q))
    throw new FaultActionError(400, 'invalid_input', 'q');
  const rest = new URLSearchParams(query);
  rest.delete('q');
  return { q, rest };
}

/**
 * The same rules as the two decision queues (screen 23), per session `s`:
 * - assign: UnattributedSessionService.listPending (stopped, no driver, no decision yet);
 * - resolve: SessionReviewService.listInReview (status `review`).
 * $1 = STOPPED_STATUSES, $2 = DECISION_EVENTS.
 */
const ASSIGN_SQL = `(s.payment_mode='unattributed' AND s.received_stopped_at IS NOT NULL
  AND s.status = ANY($1::session_status[])
  AND NOT EXISTS (SELECT 1 FROM session_status_history h
    WHERE h.session_id=s.id AND h.event = ANY($2::text[])))`;
const RESOLVE_SQL = `(s.status='review')`;

export async function listOperatorSessions(db: Db, principal: Principal, query: URLSearchParams) {
  const sorted = takeSort(query, SESSION_SORT);
  const order = orderBy(sorted.sort, 'started_at DESC,id::bigint DESC');
  const { needsAction, rest } = takeNeedsAction(sorted.rest);
  const { q, rest: general } = takeQ(rest);
  // T246: `site_id` narrows to one assigned station; RolesGuard checked it and `scopeSites` applies it.
  const unscoped = new URLSearchParams([...general].filter(([k]) => k !== 'site_id'));
  const { page, pageSize, filters } = collectionPage(unscoped, GENERAL_KEYS);
  const params: unknown[] = [
    STOPPED_STATUSES,
    DECISION_EVENTS,
    principal.operatorId,
    scopeSites(principal),
  ];
  const where = filterSql(filters, params);
  if (q !== null) {
    // Mã phiên / mã giao dịch chính xác, hoặc một phần seri / mã trụ. Không tìm theo tài xế, idTag
    // (BR-P58, T236).
    params.push(q);
    const n = `$${params.length}::text`;
    where.push(`(s.id::text=${n} OR s.transaction_no::text=${n}
      OR strpos(lower(concat_ws(' ',cp.serial_number,cp.display_code)),lower(${n}))>0)`);
  }
  if (needsAction) where.push(`(${ASSIGN_SQL} OR ${RESOLVE_SQL})`);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await db.$client.query(
    `WITH filtered AS (${ITEM_SQL} WHERE st.operator_id=$3 AND st.id=ANY($4::bigint[])
      ${where.length ? 'AND ' + where.join(' AND ') : ''})
     SELECT totals.total,p.* FROM (SELECT count(*)::text AS total FROM filtered) totals
     LEFT JOIN LATERAL (
       SELECT f.*,
         array_remove(ARRAY[
           CASE WHEN ${ASSIGN_SQL} THEN 'assign' END,
           CASE WHEN ${RESOLVE_SQL} THEN 'resolve' END
         ], NULL) AS needs_action,
         ${NOT_ASSIGNABLE_SQL} AS not_assignable_reason
       FROM (SELECT *,row_number() OVER(ORDER BY ${order}) AS pos FROM filtered ORDER BY pos
         LIMIT $${params.length - 1} OFFSET $${params.length}) f
       JOIN sessions s ON s.id=f.id::bigint
       LEFT JOIN rfid_cards rc ON rc.id=s.rfid_card_id
     ) p ON true
     ORDER BY p.pos`,
    params,
  );
  return {
    items: rows
      .filter((r) => r.id !== null)
      .map((r) => {
        const { driver: _driver, ...item } = toItem(r);
        return {
          ...item,
          needs_action: (r['needs_action'] as string[] | null) ?? [],
          not_assignable_reason: (r['not_assignable_reason'] as string | null) ?? null,
        };
      }),
    total: Number(rows[0].total),
    page,
    page_size: pageSize,
  };
}

/** `body` is the parsed JSON object for actions, undefined for the list. */
export async function runSessionRoute(
  route: Exclude<SessionRoute, { kind: 'detail' | 'general' }>,
  principal: Principal,
  deps: SessionQueueDeps,
  body?: Record<string, unknown>,
): Promise<unknown> {
  const operatorId = Number(principal.operatorId);
  // T246: lists cover the request's stations; mutations recheck inside the transaction that the
  // session is on a station assigned to the caller (and on the named one, if any).
  const sites = scopeSites(principal).map(Number);
  const siteId = principal.siteId ?? undefined;
  const staffId = Number(principal.userId);
  return mapDecisionErrors(async () => {
    if (route.kind === 'list') {
      const rows =
        route.queue === 'unattributed'
          ? (await requireUnattributed(deps).listPending(QUEUE_CAP, operatorId, sites)).map(
              ({ operator_id: _op, station, ...r }) => ({
                ...r,
                id_tag: maskTag(r.id_tag)!, // T236
                session_id: String(r.session_id),
                charge_point_serial: station,
              }),
            )
          : (await requireReview(deps).listInReview(QUEUE_CAP, operatorId, sites)).map(
              ({ operator_id: _op, station, ...r }) => ({
                ...r,
                id_tag: maskTag(r.id_tag)!, // T236
                session_id: String(r.session_id),
                charge_point_serial: station,
              }),
            );
      const from = (route.page - 1) * route.pageSize;
      return {
        queue: route.queue,
        items: rows.slice(from, from + route.pageSize),
        total: rows.length,
        page: route.page,
        page_size: route.pageSize,
      };
    }
    if (route.action === 'assignment-options') {
      const query = text(body, 'query').trim();
      if (query.length < 2 || query.length > 254)
        throw new FaultActionError(400, 'invalid_input', 'query');
      const options = await requireUnattributed(deps).assignmentOptions(
        route.id,
        staffId,
        query,
        siteId,
      );
      // T236: Operator chỉ thấy bản che của tài xế tìm được.
      return { ...options, items: options.items.map(maskDriver) };
    }
    const note = text(body, 'note');
    switch (route.action) {
      case 'assign': {
        const amount = body?.['expected_amount_vnd'];
        if (
          amount !== undefined &&
          (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0)
        )
          throw new FaultActionError(400, 'invalid_input', 'expected_amount_vnd');
        const r = await requireUnattributed(deps).assign(
          route.id,
          staffId,
          driverId(body),
          note,
          amount,
          siteId,
        );
        return {
          session_id: String(r.sessionId),
          decision: r.decision,
          driver_id: String(r.driverId),
          payment_mode: r.paymentMode,
          already_resolved: r.alreadyResolved,
          records_reviewed: r.recordsReviewed,
          settlement: r.settlement,
        };
      }
      case 'close': {
        const r = await requireUnattributed(deps).close(
          route.id,
          staffId,
          text(body, 'reason'),
          note,
          siteId,
        );
        return {
          session_id: String(r.sessionId),
          decision: r.decision,
          reason: r.reason,
          payment_mode: r.paymentMode,
          already_resolved: r.alreadyResolved,
          records_reviewed: r.recordsReviewed,
        };
      }
      case 'resolve': {
        const r = await requireReview(deps).resolveReview(
          route.id,
          staffId,
          text(body, 'resolution'),
          note,
          siteId,
        );
        return {
          session_id: String(r.sessionId),
          status: r.status,
          records_reviewed: r.recordsReviewed,
          settlement: r.settlement,
        };
      }
    }
  });
}

/** The field must be a string; the service checks its content (codes, note 1–500 characters). */
function text(body: Record<string, unknown> | undefined, field: string): string {
  const value = body?.[field];
  if (typeof value !== 'string') throw new FaultActionError(400, 'invalid_input', field);
  return value;
}

/** `driver_id` as a string id (contract) or a positive integer. */
function driverId(body: Record<string, unknown> | undefined): number {
  const value = body?.['driver_id'];
  if (typeof value === 'string' && /^[1-9][0-9]{0,14}$/.test(value)) return Number(value);
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  throw new FaultActionError(400, 'invalid_input', 'driver_id');
}

function requireUnattributed(deps: SessionQueueDeps): UnattributedSessionService {
  if (!deps.unattributed)
    throw new FaultActionError(
      503,
      'sessions_unavailable',
      'UnattributedSessionService chưa được nạp',
    );
  return deps.unattributed;
}

function requireReview(deps: SessionQueueDeps): SessionReviewService {
  if (!deps.review)
    throw new FaultActionError(503, 'sessions_unavailable', 'SessionReviewService chưa được nạp');
  return deps.review;
}

/** Same mapping as ConsoleCommands: 400 · 403 · 404 · 422 driver_not_eligible · 409 the rest. */
async function mapDecisionErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SessionReviewError || err instanceof UnattributedSessionError) {
      const status =
        err.code === 'invalid_input'
          ? 400
          : err.code === 'forbidden'
            ? 403
            : err.code === 'not_found'
              ? 404
              : err.code === 'driver_not_eligible'
                ? 422
                : 409;
      throw new FaultActionError(status, err.code, DECISION_DETAIL[err.code]);
    }
    throw err;
  }
}
