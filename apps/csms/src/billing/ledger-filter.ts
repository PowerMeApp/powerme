/**
 * T233b — luật lọc sổ cái dùng chung cho ba route: Driver API `GET /credit/transactions`, Admin
 * `GET /users/{id}/credit-transactions` (cả hai qua `creditTransactions`) và `GET /billing/ledger`.
 * Hàm thuần, không ném lỗi HTTP: mỗi route tự đổi `code` sang lỗi của bề mặt mình.
 */

export const TRANSACTION_TYPES = [
  'top_up',
  'session_debit',
  'refund',
  'adjustment',
  'reservation_fee',
  'idle_fee',
  'subscription_fee',
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** Khoảng ngày VN, mỗi đầu tuỳ chọn (đã kiểm `YYYY-MM-DD`, from ≤ to). */
export interface DayRange {
  from?: string;
  to?: string;
}

export type FilterError = 'invalid_input' | 'invalid_period';
export type Parsed<T> = { ok: true; value: T } | { ok: false; code: FilterError };

const DAY = /^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/;
export const MAX_DAYS = 366;

/** Ngày lịch thật `YYYY-MM-DD` → ms UTC; sai → null. */
function dayMs(raw: string): number | null {
  if (!DAY.test(raw)) return null;
  const [y, m, d] = raw.split('-').map(Number) as [number, number, number];
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d)
    return null;
  return ms;
}

/** `from` / `to` (null = không truyền): ngày sai → `invalid_input`; from > to, quá 366 ngày → `invalid_period`. */
export function parseDayRange(from: string | null, to: string | null): Parsed<DayRange> {
  const fromMs = from === null ? null : dayMs(from);
  const toMs = to === null ? null : dayMs(to);
  if ((from !== null && fromMs === null) || (to !== null && toMs === null))
    return { ok: false, code: 'invalid_input' };
  if (
    fromMs !== null &&
    toMs !== null &&
    (fromMs > toMs || (toMs - fromMs) / 86_400_000 + 1 > MAX_DAYS)
  )
    return { ok: false, code: 'invalid_period' };
  const value: DayRange = {};
  if (from !== null) value.from = from;
  if (to !== null) value.to = to;
  return { ok: true, value };
}

export interface CreditTransactionFilter extends DayRange {
  transactionType?: TransactionType;
}

/** Bộ lọc tuỳ chọn của sổ cái một tài xế (`transaction_type`, `from`, `to`); không truyền = không lọc. */
export function parseCreditTransactionFilter(q: URLSearchParams): Parsed<CreditTransactionFilter> {
  const type = q.get('transaction_type');
  if (type !== null && !(TRANSACTION_TYPES as readonly string[]).includes(type))
    return { ok: false, code: 'invalid_input' };
  const range = parseDayRange(q.get('from'), q.get('to'));
  if (!range.ok) return range;
  return {
    ok: true,
    value: { ...range.value, ...(type !== null && { transactionType: type as TransactionType }) },
  };
}

/**
 * `[from 00:00, to + 1 ngày 00:00)` giờ VN trên cột `col` — cùng nghĩa với
 * `(col AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN from AND to` nhưng dùng được index. Thêm tham
 * số vào `params`.
 */
export function dayRangeSql(col: string, range: DayRange, params: unknown[]): string[] {
  const out: string[] = [];
  if (range.from) {
    params.push(range.from);
    out.push(`${col} >= ($${params.length}::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`);
  }
  if (range.to) {
    params.push(range.to);
    out.push(`${col} < (($${params.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`);
  }
  return out;
}
