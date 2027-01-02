import { sessionCollection } from '../sessions/session-collections.js';
import { AuthError } from '../users/auth.js';
/**
 * BE-22 — route sạc và credit của app tài xế (hợp đồng #69, `docs/api/driver-api.openapi.yaml`).
 *
 * Tầng này chỉ: khớp đường dẫn + method, kiểm input HTTP (header Idempotency-Key, body JSON phẳng,
 * id bigint dạng chuỗi), gọi `DriverChargingService` có sẵn, rồi đổi kết quả sang snake_case với
 * id dạng chuỗi (hợp đồng §8). Luật nghiệp vụ (D4 start intent, BR-P18 giữ trước, BR-P01 dừng,
 * BR-P45 bảng kê) nằm hết trong service. Quyền sở hữu: service luôn lọc theo driver_id lấy từ
 * token, nên id của người khác ra `not_found` (404) — không phân biệt "không có" và "không của bạn".
 */
import type { IncomingMessage } from 'node:http';
import type { Db } from '../db/db.module.js';
import type { ChargeStartInput } from '../sessions/charge-mode-policy.js';
import type { ChargeSnapshot, DriverChargingService } from '../sessions/driver-charging.service.js';
import { creditSummary, creditTransactions } from './driver-credit.js';
import { driverSessions } from './driver-sessions.js';
import { databaseId, DriverApiError } from './driver-auth.js';

const BASE = '/api/driver/v1';
/** Hợp đồng: 8–128 ký tự; service nhận tối đa 100 nên hợp đồng chốt 8–100 (BE-22). */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,100}$/;

type Route =
  | { name: 'time_left'; connectorId: string }
  | { name: 'start' }
  | { name: 'start_status'; key: string }
  | { name: 'status_history'; sessionId: string }
  | { name: 'progress' | 'stop' | 'statement'; sessionId: string }
  | { name: 'credit' | 'credit_transactions' | 'sessions' };

const METHOD: Record<Route['name'], 'GET' | 'POST'> = {
  time_left: 'GET',
  start: 'POST',
  start_status: 'GET',
  progress: 'GET',
  sessions: 'GET',
  status_history: 'GET',
  stop: 'POST',
  statement: 'GET',
  credit: 'GET',
  credit_transactions: 'GET',
};

/** Đường dẫn thuộc nhóm charges/sessions/credit (kể cả dạng sai để trả 400 thay vì 404 chung). */
export function isChargePath(path: string): boolean {
  return (
    new RegExp(`^${BASE}/connectors/[^/]+/time-left$`).test(path) ||
    path === `${BASE}/charges` ||
    path.startsWith(`${BASE}/charges/`) ||
    path === `${BASE}/sessions` ||
    path.startsWith(`${BASE}/sessions/`) ||
    path === `${BASE}/credit` ||
    path === `${BASE}/credit/transactions`
  );
}

/** Method cho phép của một đường dẫn charges (cho preflight CORS); null nếu không khớp route. */
export function chargeRouteMethod(path: string): 'GET' | 'POST' | null {
  try {
    return METHOD[matchRoute(path).name];
  } catch {
    return null;
  }
}

function matchRoute(path: string): Route {
  const estimate = new RegExp(`^${BASE}/connectors/([^/]+)/time-left$`).exec(path);
  if (estimate) return { name: 'time_left', connectorId: databaseId(estimate[1]) };
  if (path === `${BASE}/charges`) return { name: 'start' };
  if (path === `${BASE}/sessions`) return { name: 'sessions' };
  if (path === `${BASE}/credit`) return { name: 'credit' };
  if (path === `${BASE}/credit/transactions`) return { name: 'credit_transactions' };
  const charge = new RegExp(`^${BASE}/charges/([^/]+)$`).exec(path);
  if (charge) return { name: 'start_status', key: idempotencyKey(decode(charge[1]!)) };
  const history = new RegExp(`^${BASE}/sessions/([^/]+)/status-history$`).exec(path);
  if (history) return { name: 'status_history', sessionId: databaseId(history[1]) };
  const session = new RegExp(`^${BASE}/sessions/([^/]+)/(progress|stop|statement)$`).exec(path);
  if (session)
    return {
      name: session[2] as 'progress' | 'stop' | 'statement',
      sessionId: databaseId(session[1]),
    };
  throw new DriverApiError(404, 'not_found');
}

function decode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new DriverApiError(400, 'invalid_idempotency_key');
  }
}

function idempotencyKey(raw: unknown): string {
  if (typeof raw !== 'string' || !IDEMPOTENCY_KEY.test(raw))
    throw new DriverApiError(400, 'invalid_idempotency_key');
  return raw;
}

/** Đúng một header Idempotency-Key (Node nối nhiều header lạ bằng ", " nên phải đếm rawHeaders). */
export function headerKey(req: IncomingMessage): string {
  const count = req.rawHeaders.filter(
    (_, i) => i % 2 === 0 && req.rawHeaders[i]?.toLowerCase() === 'idempotency-key',
  ).length;
  if (count !== 1) throw new DriverApiError(400, 'invalid_idempotency_key');
  return idempotencyKey(req.headers['idempotency-key']);
}

/** id bigint hợp lệ nhưng vượt số an toàn của JS: không thể là dòng nào service đọc được → 404. */
export function safeId(id: string): number {
  const value = Number(id);
  if (!Number.isSafeInteger(value)) throw new DriverApiError(404, 'not_found');
  return value;
}

function noQuery(q: URLSearchParams, allowed: string[] = []) {
  for (const key of q.keys())
    if (!allowed.includes(key) || q.getAll(key).length !== 1)
      throw new DriverApiError(400, 'invalid_input');
}

const idOrNull = (v: number | string | null | undefined) =>
  v === null || v === undefined ? null : String(v);
const intOrNull = (v: number | string | null | undefined) => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error('integer_out_of_range');
  return n;
};

export function chargeSnapshotJson(s: ChargeSnapshot) {
  return {
    intent_id: String(s.intentId),
    command_id: idOrNull(s.commandId),
    session_id: idOrNull(s.sessionId),
    outcome: s.outcome,
    effect_confirmed: s.effectConfirmed,
    version: s.version,
    max_energy_wh: s.maxEnergyWh,
    mode: s.mode,
    max_duration_minutes: s.maxDurationMinutes,
    max_amount_vnd: s.maxAmountVnd,
  };
}

// Hàng `progress` là hàng pg thô (bigint chuỗi); hợp đồng: Wh/VND là số nguyên, id là chuỗi.
function progressJson(row: Record<string, any>) {
  const consumed = intOrNull(row['consumed_wh']);
  const price = intOrNull(row['price_per_kwh_vnd']);
  return {
    session_id: String(row['id']),
    status: row['status'],
    origin: row['origin'],
    payment_mode: row['payment_mode'],
    can_stop: row['can_stop'] === true,
    statement_available: row['statement_available'] === true,
    updated_at: row['updated_at'],
    meter_start_wh: intOrNull(row['meter_start_wh']),
    meter_stop_wh: intOrNull(row['meter_stop_wh']),
    energy_wh: intOrNull(row['energy_wh']),
    consumed_wh: consumed,
    telemetry_quality: row['telemetry_quality'],
    billing_mode: row['billing_mode'],
    limit_value: intOrNull(row['limit_value']),
    elapsed_seconds: intOrNull(row['elapsed_seconds']),
    metered_cost_vnd_min: row['metered_cost_vnd_min'] ?? null,
    metered_cost_vnd_max: row['metered_cost_vnd_max'] ?? null,
    metered_cost_quality: row['metered_cost_quality'] ?? 'unknown',
    metered_cost_vnd_estimate: row['metered_cost_vnd_estimate'] ?? null,
    metered_cost_clock: row['metered_cost_clock'] ?? null,
    reserved_vnd: intOrNull(row['reserved_vnd']),
    // BE-22 (hợp đồng §11 #2): cận trên = ceil(Wh × giá cao nhất hiện hành / 1000), cùng công thức
    // giữ trước BR-P18 và est_cost_vnd_max của /stations. Không phải quyết toán (BR-P45 → statement).
    estimated_cost_vnd:
      row['estimated_cost_vnd'] !== undefined
        ? intOrNull(row['estimated_cost_vnd'])
        : consumed === null || price === null
          ? null
          : Math.ceil((consumed * price) / 1000),
    billing_review_required: row['billing_review_required'] === true,
    settlement_state: row['settlement_state'] ?? null,
    settlement_reason: row['settlement_reason'] ?? null,
    settlement_retry_at: row['settlement_retry_at'] ?? null,
    time_left: row['time_left'] ?? null,
    // QA-18 / ADR-0022: thông số pin xe trụ DC báo (DataTransfer) + mức phù hợp; null = chưa có.
    ev_info: row['ev_info'] ?? null,
    ev_fit: row['ev_fit'] ?? null,
    // T253 phần D (T250, T254): chiếm chỗ + mốc thông báo; `idle` null = phiên không có snapshot giá.
    idle: row['idle'] ?? null,
    notices: row['notices'] ?? [],
    charge_point: {
      lifecycle: row['lifecycle'],
      is_online: row['is_online'],
      online_changed_at: row['online_changed_at'] ?? null,
      last_message_at: row['last_message_at'] ?? null,
    },
  };
}

function statementJson(row: Record<string, any>) {
  return {
    session_id: String(row['session_id']),
    driver_id: String(row['driver_id']),
    energy_wh: intOrNull(row['energy_wh']),
    amount_vnd: intOrNull(row['amount_vnd']),
    earned_points: intOrNull(row['earned_points']),
    debit_id: String(row['debit_id']),
    loyalty_entry_id: String(row['loyalty_entry_id']),
    created_at: row['created_at'],
    // T221: thông tin phiên + phân rã khung giờ (session-breakdown.ts); trường cũ giữ nguyên.
    started_at: row['started_at'],
    stopped_at: row['stopped_at'] ?? null,
    stop_reason: row['stop_reason'] ?? null,
    site: row['site'] ?? null,
    charge_point_display_code: row['charge_point_display_code'] ?? null,
    connector_no: row['connector_no'],
    vehicle: row['vehicle'] ?? null,
    segments: row['breakdown']?.segments ?? [],
    gross_vnd: row['breakdown']?.gross_vnd ?? null,
    rounding_vnd: row['breakdown']?.rounding_vnd ?? null,
    // T259: ưu đãi gói và khuyến mãi đã trừ; phần không có là null.
    discounts: row['breakdown']?.discounts ?? { plan: null, promotion: null },
    credit_capped_vnd: row['breakdown']?.credit_capped_vnd ?? null,
    adjustments: row['adjustments'] ?? [],
    pricing_note: row['pricing_note'] ?? null,
    meter_values: row['meter_values'] ?? [],
    // T253 phần C: `amount_vnd` vẫn là tiền điện; phí chiếm chỗ tách riêng, `total_vnd` = cộng hai
    // (phí 0 khi còn `pending`). `idle_fee` null = phiên không có snapshot giá (không thu).
    idle_fee: row['idle_fee'] ?? null,
    total_vnd:
      row['amount_vnd'] === null || row['amount_vnd'] === undefined
        ? null
        : Number(row['amount_vnd']) + (row['idle_fee']?.amount_vnd ?? 0),
  };
}

export function startInput(body: Record<string, unknown>): ChargeStartInput {
  const fields: Record<string, string | null> = {
    full: null,
    timed: 'duration_minutes',
    energy_kwh: 'energy_limit_wh',
    amount_vnd: 'amount_limit_vnd',
  };
  const mode = body['mode'];
  if (mode === undefined) throw new DriverApiError(400, 'invalid_input');
  if (typeof mode !== 'string' || !Object.hasOwn(fields, mode))
    throw new DriverApiError(400, 'unsupported_mode');
  const field = fields[mode];
  if (field === undefined) throw new DriverApiError(400, 'unsupported_mode');
  const allowed = ['connector_id', 'vehicle_id', 'mode', ...(field ? [field] : [])];
  if (Object.keys(body).some((key) => !allowed.includes(key)))
    throw new DriverApiError(400, 'invalid_input');
  const identity = {
    connectorId: safeId(databaseId(body['connector_id'])),
    vehicleId: safeId(databaseId(body['vehicle_id'])),
  };
  const value = field ? body[field] : null;
  if (field && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1))
    throw new DriverApiError(400, 'invalid_input');
  switch (body['mode']) {
    case 'full':
      return { ...identity, mode: 'full' };
    case 'timed':
      return { ...identity, mode: 'timed', durationMinutes: value as number };
    case 'energy_kwh':
      return { ...identity, mode: 'energy_kwh', energyLimitWh: value as number };
    case 'amount_vnd':
      return { ...identity, mode: 'amount_vnd', amountLimitVnd: value as number };
    default:
      throw new DriverApiError(400, 'unsupported_mode');
  }
}

export interface ChargeRouteContext {
  req: IncomingMessage;
  path: string;
  q: URLSearchParams;
  driverId: string;
  db: Db;
  service: DriverChargingService;
  /** Đọc body JSON object (415/413/400 theo mẫu /auth/*). */
  readBody: () => Promise<Record<string, unknown>>;
  /** Bỏ body không dùng (POST stop) nhưng vẫn giữ giới hạn kích thước. */
  drainBody: () => Promise<void>;
  setAllow: (methods: string) => void;
}

export async function handleChargeRoute(
  ctx: ChargeRouteContext,
): Promise<{ status: number; body: unknown }> {
  const route = matchRoute(ctx.path);
  const method = METHOD[route.name];
  if (ctx.req.method !== method) {
    ctx.setAllow(`${method}, OPTIONS`);
    throw new DriverApiError(405, 'method_not_allowed');
  }
  if (route.name === 'sessions' || route.name === 'status_history') {
    try {
      const body =
        route.name === 'status_history'
          ? await sessionCollection(ctx.db, route.sessionId, 'status-history', ctx.q, {
              driverId: ctx.driverId,
            })
          : await driverSessions(ctx.db, ctx.driverId, ctx.q);
      return { status: 200, body };
    } catch (error) {
      if (error instanceof AuthError) throw new DriverApiError(error.status, error.code);
      throw error;
    }
  }
  noQuery(
    ctx.q,
    route.name === 'credit_transactions'
      ? ['page', 'page_size', 'transaction_type', 'from', 'to']
      : [],
  );
  const driver = safeId(ctx.driverId);
  switch (route.name) {
    case 'time_left':
      return {
        status: 200,
        body: await ctx.service.connectorTimeLeft(driver, safeId(route.connectorId)),
      };
    case 'start': {
      const key = headerKey(ctx.req);
      const input = startInput(await ctx.readBody());
      return {
        status: 202,
        body: chargeSnapshotJson(await ctx.service.start(driver, key, input)),
      };
    }
    case 'start_status':
      return {
        status: 200,
        body: chargeSnapshotJson(await ctx.service.getStart(driver, route.key)),
      };
    case 'progress':
      return {
        status: 200,
        body: progressJson(await ctx.service.progress(driver, safeId(route.sessionId))),
      };
    case 'stop': {
      const key = headerKey(ctx.req);
      const sessionId = safeId(route.sessionId);
      await ctx.drainBody();
      const row = (await ctx.service.stop(driver, key, sessionId)) as Record<string, unknown>;
      return {
        status: 202,
        body: {
          command_id: String(row['command_id']),
          command_status: row['command_status'],
          session_status: row['session_status'],
          effect_confirmed: row['effect_confirmed'] === true,
        },
      };
    }
    case 'statement':
      return {
        status: 200,
        body: statementJson(await ctx.service.statement(driver, safeId(route.sessionId))),
      };
    case 'credit':
      return { status: 200, body: await creditSummary(ctx.db, ctx.driverId) };
    case 'credit_transactions':
      return { status: 200, body: await creditTransactions(ctx.db, ctx.driverId, ctx.q) };
  }
}

/**
 * `ChargingError.code` → HTTP (hợp đồng §7). Mã ngoài bảng (đường operator T72, lỗi lạ) → 500 đã
 * làm sạch; không trả mã nội bộ cho app.
 */
const CONFLICT = new Set([
  'idempotency_conflict',
  'credit_unavailable',
  'connector_unavailable',
  'site_suspended',
  'connector_suspended',
  'connector_busy_or_unknown',
  'tariff_unavailable',
  'power_unavailable',
  'session_not_stoppable',
  'stop_pending_or_unknown',
]);
const BAD_REQUEST = new Set([
  'reserved_idempotency_key',
  'unsupported_mode',
  'vehicle_not_owned_or_incompatible',
]);

export function chargingErrorStatus(code: string): number {
  if (code === 'not_found') return 404;
  if (code === 'forbidden') return 403;
  if (code === 'policy_unconfigured') return 503;
  if (CONFLICT.has(code)) return 409;
  if (BAD_REQUEST.has(code) || code.startsWith('invalid_')) return 400;
  return 500;
}
