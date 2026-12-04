/**
 * T233 (A3) — màn "Giao dịch thanh toán" của Admin (RolesGuard `admin`), dưới /api/admin/v1, chỉ đọc
 * (`billing/payments.query.ts`):
 *   GET /billing/top-ups[?status&from&to&used_points&invoice_status&q&page&page_size]
 *   GET /billing/refunds/all[?status&kind&from&to&page&page_size]   (mọi trạng thái; hàng chờ CSKH
 *       `GET /billing/refunds` giữ nguyên cho Billing Exceptions)
 *   GET /billing/ledger[?transaction_type&adjustment_reason&from&to&page&page_size]
 *   GET /billing/top-ups/{id}   chi tiết: lịch sử trạng thái, cổng thanh toán, hoá đơn, refund, bút toán
 *   GET /billing/refunds/{id}   chi tiết refund: top-up gốc, đợt đóng tài khoản, lịch sử, hoá đơn điều
 *       chỉnh, bút toán, hành động được phép (T233b)
 * Danh sách `{items,total,page,page_size}`, mới nhất trước; `page` 1–10000, `page_size` 1–100 (mặc
 * định 50). `from` / `to` = ngày giờ Việt Nam `YYYY-MM-DD`, mỗi đầu tuỳ chọn, from ≤ to, tối đa 366
 * ngày khi có cả hai. Tham số lạ, lặp, sai giá trị → 400 `invalid_input`; from > to → 400
 * `invalid_period`. Top-up / refund không có → 404.
 */
import {
  listAllRefunds,
  listLedger,
  listTopUps,
  refundDetail,
  topUpDetail,
  type DayRange,
  type InvoiceFilter,
} from '../billing/payments.query.js';
import { isDatabaseId } from '../db/database-id.js';
import type { Db } from '../db/db.module.js';
import { AuthError } from '../users/auth.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

const TOP_UP_STATUSES = ['pending', 'credited', 'failed', 'expired', 'refunded'];
const INVOICE_FILTERS = ['requested', 'issued', 'failed', 'needs_review', 'none'];
const REFUND_STATUSES = ['requested', 'done', 'failed'];
const REFUND_KINDS = ['top_up', 'late_payment', 'account_closure'];
const TRANSACTION_TYPES = ['top_up', 'session_debit', 'refund', 'adjustment', 'reservation_fee'];
const ADJUSTMENT_REASONS = [
  'manual',
  'closure_non_refundable',
  'closure_waiver',
  'session_correction',
];
const DAY = /^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/;
const MAX_DAYS = 366;
const Q_MAX = 100;

export type PaymentsRoute =
  | { kind: 'top_ups'; query: URLSearchParams }
  | { kind: 'refunds'; query: URLSearchParams }
  | { kind: 'ledger'; query: URLSearchParams }
  | { kind: 'top_up'; id: string }
  | { kind: 'refund'; id: string };

const LIST_KEYS = ['from', 'to', 'page', 'page_size'];

/** `rest` = đường sau /api/admin/v1; null nếu là route khác. */
export function matchPaymentsRoute(rest: string, query: URLSearchParams): PaymentsRoute | null {
  if (rest === '/billing/top-ups') return { kind: 'top_ups', query };
  if (rest === '/billing/refunds/all') return { kind: 'refunds', query };
  if (rest === '/billing/ledger') return { kind: 'ledger', query };
  const m = /^\/billing\/(top-ups|refunds)\/([^/]+)$/.exec(rest);
  if (!m) return null;
  if ([...query.keys()].length) throw new AuthError(400, 'invalid_input');
  if (!isDatabaseId(m[2])) throw new AuthError(404, 'not_found');
  return { kind: m[1] === 'refunds' ? 'refund' : 'top_up', id: m[2]! };
}

function invalid(): never {
  throw new AuthError(400, 'invalid_input');
}

/** Ngày lịch thật `YYYY-MM-DD` → ms UTC; sai → 400. */
function dayMs(raw: string): number {
  if (!DAY.test(raw)) invalid();
  const [y, m, d] = raw.split('-').map(Number) as [number, number, number];
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d)
    invalid();
  return ms;
}

/** Kiểm khoá cho phép, không lặp; trả trang + khoảng ngày. */
function common(query: URLSearchParams, extra: string[]) {
  const keys = [...query.keys()];
  if (keys.some((k) => !LIST_KEYS.includes(k) && !extra.includes(k))) invalid();
  if (new Set(keys).size !== keys.length) invalid();
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (!(page >= 1 && page <= MAX_PAGE) || !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)) invalid();
  const range: DayRange = {};
  const from = query.get('from');
  const to = query.get('to');
  const fromMs = from === null ? null : dayMs(from);
  const toMs = to === null ? null : dayMs(to);
  if (fromMs !== null && toMs !== null) {
    if (fromMs > toMs || (toMs - fromMs) / 86_400_000 + 1 > MAX_DAYS)
      throw new AuthError(400, 'invalid_period');
  }
  if (from !== null) range.from = from;
  if (to !== null) range.to = to;
  return { page, pageSize, ...range };
}

/** Giá trị phải thuộc `allowed` nếu có. */
function oneOf(query: URLSearchParams, key: string, allowed: readonly string[]) {
  const v = query.get(key);
  if (v === null) return undefined;
  return allowed.includes(v) ? v : invalid();
}

export async function runPaymentsRoute(
  db: Db,
  route: PaymentsRoute,
): Promise<{ status: number; body: unknown }> {
  switch (route.kind) {
    case 'top_ups': {
      const q = route.query;
      const base = common(q, ['status', 'used_points', 'invoice_status', 'q']);
      const used = oneOf(q, 'used_points', ['true', 'false']);
      const text = q.get('q')?.trim();
      if (text !== undefined && ([...text].length < 1 || [...text].length > Q_MAX)) invalid();
      return {
        status: 200,
        body: await listTopUps(db, {
          ...base,
          ...(q.has('status') && { status: oneOf(q, 'status', TOP_UP_STATUSES)! }),
          ...(used !== undefined && { usedPoints: used === 'true' }),
          ...(q.has('invoice_status') && {
            invoiceStatus: oneOf(q, 'invoice_status', INVOICE_FILTERS) as InvoiceFilter,
          }),
          ...(text !== undefined && { q: text }),
        }),
      };
    }
    case 'refunds': {
      const q = route.query;
      const base = common(q, ['status', 'kind']);
      return {
        status: 200,
        body: await listAllRefunds(db, {
          ...base,
          ...(q.has('status') && { status: oneOf(q, 'status', REFUND_STATUSES)! }),
          ...(q.has('kind') && { kind: oneOf(q, 'kind', REFUND_KINDS)! }),
        }),
      };
    }
    case 'ledger': {
      const q = route.query;
      const base = common(q, ['transaction_type', 'adjustment_reason']);
      return {
        status: 200,
        body: await listLedger(db, {
          ...base,
          ...(q.has('transaction_type') && {
            transactionType: oneOf(q, 'transaction_type', TRANSACTION_TYPES)!,
          }),
          ...(q.has('adjustment_reason') && {
            adjustmentReason: oneOf(q, 'adjustment_reason', ADJUSTMENT_REASONS)!,
          }),
        }),
      };
    }
    case 'top_up': {
      const detail = await topUpDetail(db, route.id);
      if (!detail)
        return { status: 404, body: { error: 'not_found', detail: 'Không có top-up này' } };
      return { status: 200, body: detail };
    }
    case 'refund': {
      const detail = await refundDetail(db, route.id);
      if (!detail)
        return { status: 404, body: { error: 'not_found', detail: 'Không có refund này' } };
      return { status: 200, body: detail };
    }
  }
}
