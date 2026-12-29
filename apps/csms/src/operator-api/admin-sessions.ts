import { adminTelemetry } from '../sessions/session-collections.js';
import { FILTER_KEYS, filterSql, sessionFilters } from '../sessions/session-query.js';
/**
 * T151 — Admin tra phiên và sửa số tiền phiên bằng bút toán bù (contract §3.9 / §3.9a), RolesGuard
 * `admin`, dưới /api/admin/v1:
 *   GET  /sessions[?q=&settled=true&page=&page_size=] tìm phiên theo mã phiên / tài xế / idTag (T236)
 *   GET  /sessions/{sessionId}                        chi tiết chỉ đọc + các lần sửa
 *   POST /sessions/{sessionId}/credit-corrections     { amount_vnd, note } + Idempotency-Key
 *                                                     → SessionCorrectionService.correct (201 / 200)
 *
 * Vì sao: phiên csms_billed bị trừ sai cần một đường trả lại tiền có ghi người sửa và lý do (BR-P54).
 * Hai route đọc dùng tên trường của `SessionListItem` / `SessionDetail` (§3.9, Trí khai trước), thêm
 * trường T151; các tham số lọc cũ (operator_id / status / payment_mode / from / to) chưa làm.
 * POST: lưu Idempotency-Key trên dòng sổ (khác các lệnh hoàn tiền "nhận nhưng không lưu"): bút toán
 * bù không có khoá tự nhiên. Domain errors → `{ error, detail }`; 401 / 403 / 405 / 415 / 413 từ
 * router (operator-api.http.ts).
 */
import type { IncomingMessage } from 'node:http';
import type { Db } from '../db/db.module.js';
import { SessionCorrectionRejected } from '../billing/billing-errors.js';
import type {
  SessionCorrectionResult,
  SessionCorrectionService,
} from '../billing/session-correction.service.js';
import { breakdownFields, loadSessionBreakdown } from '../sessions/session-breakdown.js';
import { AuthError } from '../users/auth.js';
import { driverMatchParams, driverMatchSql, maskEmail, maskTag } from '../users/pii-mask.js';
import { orderBy, takeSort } from './list-sort.js';
import { intParam } from './operator-faults.js';

export type AdminSessionsRoute =
  | { kind: 'list'; methods: readonly ['GET'] }
  | { kind: 'detail'; sessionId: number; methods: readonly ['GET'] }
  | { kind: 'correct'; sessionId: number; methods: readonly ['POST'] };

/** `rest` = path after /api/admin/v1. */
export function matchAdminSessionsRoute(rest: string): AdminSessionsRoute | null {
  if (rest === '/sessions') return { kind: 'list', methods: ['GET'] };
  const m = /^\/sessions\/([1-9][0-9]{0,15})(\/credit-corrections)?$/.exec(rest);
  if (!m) return null;
  return m[2]
    ? { kind: 'correct', sessionId: Number(m[1]), methods: ['POST'] }
    : { kind: 'detail', sessionId: Number(m[1]), methods: ['GET'] };
}

const LIST_KEYS = [
  'q',
  'settled',
  'page',
  'page_size',
  ...FILTER_KEYS.filter((k) => k !== 'vehicle_id'),
];
/** Cột sắp xếp được của hai danh sách phiên (CTE `filtered`). */
export const SESSION_SORT = {
  started_at: 'started_at',
  energy_wh: 'energy_wh',
  debit_vnd: 'debit_vnd',
  status: 'status',
  site_name: 'site_name',
  serial_number: 'serial_number',
};
export const SESSION_PAGE_SIZE = 50;
const MAX_PAGE = 10_000;
const NOTE_MIN = 10;
const NOTE_MAX = 500;
/** Schema `IdempotencyKey` của hợp đồng (§2.5). */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,64}$/;

/**
 * Trường của `SessionListItem` + T151. Phiên → trụ (inner) → site (left), tài xế (left). T221: route
 * operator `GET /sessions/{id}` dùng lại (operator-sessions.ts).
 */
export const ITEM_SQL = `
  SELECT s.id::text AS id, s.transaction_no, s.charge_point_id::text AS charge_point_id,
    cp.serial_number, s.connector_no, s.id_tag, s.origin::text AS origin,
    s.payment_mode::text AS payment_mode, s.status::text AS status,
    s.received_started_at AS started_at, s.received_stopped_at AS ended_at,
    s.cp_started_at, s.cp_stopped_at, s.meter_start_wh, s.meter_stop_wh, s.energy_wh,
    s.stop_reason, s.delivered_offline,
    s.driver_id::text AS driver_id, u.email AS driver_email,
    st.id::text AS site_id, st.site_name,
    (SELECT -d.amount_vnd FROM credit_transactions d
     WHERE d.session_id = s.id AND d.transaction_type = 'session_debit') AS debit_vnd,
    (SELECT coalesce(sum(c.amount_vnd), 0) FROM credit_transactions c
     WHERE c.session_id = s.id AND c.adjustment_reason = 'session_correction') AS corrected_vnd,
    idle_snap.idle_fee_vnd, idle_snap.idle_minutes
  FROM sessions s
  JOIN charge_points cp ON cp.id = s.charge_point_id
  LEFT JOIN sites st ON st.id = cp.site_id
  LEFT JOIN users u ON u.id = s.driver_id
  LEFT JOIN session_tariff_snapshots idle_snap ON idle_snap.session_id = s.id`;

export type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function toItem(r: Row) {
  return {
    id: r['id'] as string,
    transaction_no: Number(r['transaction_no']),
    charge_point_id: r['charge_point_id'] as string,
    serial_number: r['serial_number'] as string,
    connector_no: Number(r['connector_no']),
    id_tag: maskTag(r['id_tag'] as string)!, // T236: Operator và Admin chỉ thấy 4 ký tự cuối
    origin: r['origin'] as string,
    payment_mode: r['payment_mode'] as string,
    status: r['status'] as string,
    started_at: r['started_at'] as Date,
    ended_at: (r['ended_at'] as Date | null) ?? null,
    meter_start_wh: Number(r['meter_start_wh']),
    meter_stop_wh: num(r['meter_stop_wh']),
    energy_wh: num(r['energy_wh']),
    stop_reason: (r['stop_reason'] as string | null) ?? null,
    delivered_offline: Boolean(r['delivered_offline']),
    debit_vnd: num(r['debit_vnd']),
    // T151
    driver:
      r['driver_id'] === null
        ? null
        : {
            id: r['driver_id'] as string,
            email: maskEmail((r['driver_email'] as string | null) ?? null),
          },
    site_id: (r['site_id'] as string | null) ?? null,
    site_name: (r['site_name'] as string | null) ?? null,
    corrected_vnd: Number(r['corrected_vnd']),
    // T253 phần C: phí chiếm chỗ đã chốt (dòng `idle_fee`); null = chưa chốt hoặc không có snapshot.
    idle_fee_vnd: num(r['idle_fee_vnd']),
    idle_minutes: num(r['idle_minutes']),
  };
}

/** Kiểm query của GET /sessions; sai → 400 `invalid_input`. */
export function parseSessionSearch(query: URLSearchParams): {
  q: string | null;
  settled: boolean;
  page: number;
  pageSize: number;
} {
  sessionFilters(query, LIST_KEYS);
  const keys = [...query.keys()];
  const q = query.has('q') ? query.get('q')!.trim() : null;
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), SESSION_PAGE_SIZE);
  if (
    keys.some((k) => !LIST_KEYS.includes(k)) ||
    new Set(keys).size !== keys.length ||
    (query.has('settled') && query.get('settled') !== 'true') ||
    (q !== null && ([...q].length < 1 || [...q].length > 254)) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= SESSION_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  return { q, settled: query.has('settled'), page, pageSize };
}

/**
 * Phiên mới nhất trước. T236: `q` khớp mã phiên (`q` toàn chữ số), idTag đúng bằng `q`, hoặc tài xế
 * của phiên theo `driverMatchSql` (email / SĐT / biển số / UID thẻ chính xác, họ tên chứa `q`). Một
 * phần email không còn ra kết quả — để không dò được email đầy đủ từ bản che.
 */
export async function listAdminSessions(db: Db, search: URLSearchParams) {
  const { rest: query, sort } = takeSort(search, SESSION_SORT);
  const order = orderBy(sort, 'started_at DESC,id::bigint DESC');
  const { q, settled, page, pageSize } = parseSessionSearch(query);
  const id = q !== null && /^[0-9]{1,15}$/.test(q) ? q : null;
  const params: unknown[] = q === null ? [] : [id, ...driverMatchParams(q)];
  const filters = filterSql(sessionFilters(query, LIST_KEYS), params);
  // $5 = q nguyên văn (tham số UID của driverMatchParams) — dùng lại cho idTag.
  if (q !== null)
    filters.push(`(s.id = $1::bigint OR s.id_tag = $5::text OR ${driverMatchSql('u', 2)})`);
  // Lọc trước khi phân trang (màn Giả lập giá chỉ chọn được phiên đã quyết toán = có `session_debit`).
  if (settled)
    filters.push(`EXISTS (SELECT 1 FROM credit_transactions d
      WHERE d.session_id = s.id AND d.transaction_type = 'session_debit')`);
  const where = filters.length ? filters.join(' AND ') : 'TRUE';
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await db.$client.query(
    `WITH filtered AS (${ITEM_SQL} WHERE ${where})
     SELECT totals.total,p.* FROM (SELECT count(*)::text AS total FROM filtered) totals
     LEFT JOIN LATERAL (SELECT *,row_number() OVER(ORDER BY ${order}) AS pos FROM filtered ORDER BY pos
       LIMIT $${params.length - 1} OFFSET $${params.length}) p ON true
     ORDER BY p.pos`,
    params,
  );
  return {
    items: rows.filter((r) => r.id !== null).map(toItem),
    total: Number(rows[0].total),
    page,
    page_size: pageSize,
  };
}

/** Chi tiết phiên (chỉ đọc) + các lần sửa; null = không có phiên. */
export async function getAdminSession(db: Db, sessionId: number) {
  const row = (await db.$client.query(`${ITEM_SQL} WHERE s.id = $1`, [sessionId])).rows[0] as
    Row | undefined;
  if (!row) return null;
  const extra = (
    await db.$client.query(
      `SELECT
         (SELECT status::text FROM credit_accounts WHERE driver_id = $2) AS account_status,
         (SELECT points FROM loyalty_transactions
          WHERE session_id = $1 AND transaction_type = 'earn') AS points_earned`,
      [sessionId, row['driver_id']],
    )
  ).rows[0] as Row;
  const corrections = (
    await db.$client.query(
      `SELECT t.id::text AS id, t.created_at, t.amount_vnd, t.balance_after_vnd,
         t.created_by_user_id::text AS created_by_id, u.email AS created_by_email, t.note,
         t.points_reversed, t.points_not_reversed
       FROM credit_transactions t JOIN users u ON u.id = t.created_by_user_id
       WHERE t.session_id = $1 AND t.adjustment_reason = 'session_correction'
       ORDER BY t.entry_no`,
      [sessionId],
    )
  ).rows as Row[];
  const item = toItem(row);
  const blocked =
    item.payment_mode !== 'csms_billed' || item.debit_vnd === null || item.driver === null
      ? 'session_not_billed'
      : extra['account_status'] === 'closed'
        ? 'account_closed'
        : item.corrected_vnd >= item.debit_vnd
          ? 'fully_corrected'
          : null;
  return {
    ...item,
    ...(await adminTelemetry(db, sessionId)),
    cp_started_at: row['cp_started_at'] as Date,
    cp_stopped_at: (row['cp_stopped_at'] as Date | null) ?? null,
    points_earned: num(extra['points_earned']),
    correctable_vnd: blocked === null ? item.debit_vnd! - item.corrected_vnd : 0,
    correction_blocked_reason: blocked,
    corrections: corrections.map((c) => ({
      id: c['id'] as string,
      created_at: c['created_at'] as Date,
      amount_vnd: Number(c['amount_vnd']),
      balance_after_vnd: Number(c['balance_after_vnd']),
      created_by: { id: c['created_by_id'] as string, email: c['created_by_email'] as string },
      note: c['note'] as string,
      points_reversed: Number(c['points_reversed']),
      points_not_reversed: Number(c['points_not_reversed']),
    })),
    // T221: phân rã khung giờ đã chốt lúc quyết toán (session-breakdown.ts).
    ...breakdownFields(await loadSessionBreakdown(db.$client, sessionId)),
  };
}

/** Đúng một header Idempotency-Key hợp lệ (Node nối nhiều header lạ bằng ", " nên đếm rawHeaders). */
export function correctionIdempotencyKey(req: IncomingMessage): string {
  const count = req.rawHeaders.filter(
    (_, i) => i % 2 === 0 && req.rawHeaders[i]?.toLowerCase() === 'idempotency-key',
  ).length;
  const raw = req.headers['idempotency-key'];
  if (count !== 1 || typeof raw !== 'string' || !IDEMPOTENCY_KEY.test(raw))
    throw new AuthError(400, 'invalid_idempotency_key');
  return raw;
}

/** Body `{ amount_vnd, note }`, không trường lạ; sai → 400 `invalid_input`. */
export function parseCorrectionBody(body: Record<string, unknown>): {
  amountVnd: number;
  note: string;
} {
  const amount = body['amount_vnd'];
  const note = typeof body['note'] === 'string' ? body['note'].trim() : null;
  if (
    Object.keys(body).some((k) => k !== 'amount_vnd' && k !== 'note') ||
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    note === null ||
    [...note].length < NOTE_MIN ||
    [...note].length > NOTE_MAX
  )
    throw new AuthError(400, 'invalid_input');
  return { amountVnd: amount, note };
}

const STATUS: Record<SessionCorrectionRejected['code'], number> = {
  not_found: 404,
  session_not_billed: 409,
  correction_exceeds_debit: 409,
  account_closed: 409,
  idempotency_conflict: 409,
};

const DETAIL: Record<SessionCorrectionRejected['code'], string> = {
  not_found: 'Không có phiên này',
  session_not_billed: 'Phiên không trừ Charging Credit (không csms_billed hoặc chưa quyết toán)',
  correction_exceeds_debit: 'Tổng số tiền sửa vượt số đã trừ của phiên',
  account_closed: 'Ví tài xế đã đóng: hoàn qua luồng đóng tài khoản',
  idempotency_conflict: 'Idempotency-Key này đã dùng cho một lần sửa khác',
};

export function correctionResultBody(r: SessionCorrectionResult) {
  return {
    id: String(r.id),
    session_id: String(r.sessionId),
    amount_vnd: r.amountVnd,
    balance_after_vnd: r.balanceAfterVnd,
    points_reversed: r.pointsReversed,
    points_not_reversed: r.pointsNotReversed,
    corrected_vnd: r.correctedVnd,
    correctable_vnd: r.correctableVnd,
    created_by: { id: String(r.createdBy.id), email: r.createdBy.email },
    note: r.note,
    created_at: r.createdAt,
  };
}

/** POST …/credit-corrections: 201 khi ghi, 200 khi gửi lại cùng key + cùng nội dung. */
export async function runSessionCorrection(
  service: SessionCorrectionService | undefined,
  sessionId: number,
  adminUserId: number,
  idempotencyKey: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const { amountVnd, note } = parseCorrectionBody(body);
  if (!service)
    return {
      status: 503,
      body: { error: 'billing_unavailable', detail: 'Billing service not wired' },
    };
  try {
    const { result, replayed } = await service.correct({
      sessionId,
      adminUserId,
      amountVnd,
      note,
      idempotencyKey,
    });
    return { status: replayed ? 200 : 201, body: correctionResultBody(result) };
  } catch (err) {
    if (!(err instanceof SessionCorrectionRejected)) throw err;
    return { status: STATUS[err.code], body: { error: err.code, detail: DETAIL[err.code] } };
  }
}
