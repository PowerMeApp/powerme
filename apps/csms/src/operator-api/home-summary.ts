/**
 * Số liệu doanh thu của trang chủ (màn 17 Operator, màn 27 Admin), tính ở server:
 *   GET /api/operator/v1/home-summary[?site_id=]   (T246: mọi trạm được gán, hoặc một trạm)
 *   GET /api/admin/v1/home-summary                 (cả nền tảng; không nhận tham số) Ngày là ngày Việt Nam (Asia/Ho_Chi_Minh), như báo cáo doanh thu.
 *
 * Bốn thẻ: hôm nay (so với hôm qua), 7 ngày qua (so với 7 ngày trước đó), tháng này (so với cùng
 * kỳ tháng trước), tháng trước (không so sánh); và 30 ngày gần nhất theo ngày cho hai biểu đồ.
 * Tất cả lấy từ một lần đọc báo cáo doanh thu theo ngày (`revenueReport`, cùng cách xếp nhóm phiên),
 * nên các con số khớp với trang "Báo cáo doanh thu" cho cùng khoảng ngày.
 */
import type { Db } from '../db/db.module.js';
import { AuthError } from '../users/auth.js';
import { revenueReport, type RevenueBucket, type RevenueRow } from './revenue-report.js';

const DAY_MS = 86_400_000;
/** Việt Nam không đổi giờ theo mùa: UTC+7 quanh năm. */
const VN_OFFSET_MS = 7 * 3_600_000;
/** Số ngày của biểu đồ xu hướng (hôm nay là ngày cuối). */
export const TREND_DAYS = 30;

export type HomePeriodKey = 'today' | 'week' | 'month' | 'last_month';

export interface Span {
  from: string;
  to: string;
}

export interface HomePeriod extends Span, RevenueBucket {
  key: HomePeriodKey;
  /** Kỳ để so sánh; null với "tháng trước". */
  previous: (Span & { csms_billed_revenue_vnd: number }) | null;
  /** Thay đổi doanh thu so với `previous`, phần trăm làm tròn; null khi kỳ trước bằng 0. */
  change_pct: number | null;
}

export interface HomeSummary {
  today: string;
  periods: HomePeriod[];
  /** Mỗi ngày của 30 ngày gần nhất, ngày không có phiên là 0. */
  days: ({ day: string } & RevenueBucket)[];
  generated_at: string;
}

const vnDay = (ms: number) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const monthStart = (day: string) => `${day.slice(0, 8)}01`;

/** Các kỳ của trang chủ tính từ `now`; `query` là một khoảng phủ tất cả (tối đa 62 ngày). */
export function homePeriods(now: number) {
  const today = vnDay(now);
  const thisMonth = monthStart(today);
  const lastMonthEnd = addDays(thisMonth, -1);
  const lastMonthStart = monthStart(lastMonthEnd);
  // Cùng kỳ tháng trước: mùng 1 → cùng số ngày của hôm nay, cắt ở cuối tháng trước.
  const sameDay = Math.min(Number(today.slice(8)), Number(lastMonthEnd.slice(8)));
  const trend: Span = { from: addDays(today, -(TREND_DAYS - 1)), to: today };
  const cards: [HomePeriodKey, Span, Span | null][] = [
    ['today', { from: today, to: today }, { from: addDays(today, -1), to: addDays(today, -1) }],
    [
      'week',
      { from: addDays(today, -6), to: today },
      { from: addDays(today, -13), to: addDays(today, -7) },
    ],
    [
      'month',
      { from: thisMonth, to: today },
      {
        from: lastMonthStart,
        to: `${lastMonthStart.slice(0, 8)}${String(sameDay).padStart(2, '0')}`,
      },
    ],
    ['last_month', { from: lastMonthStart, to: lastMonthEnd }, null],
  ];
  const query: Span = {
    from: lastMonthStart < trend.from ? lastMonthStart : trend.from,
    to: today,
  };
  return { today, cards, trend, query };
}

const ZERO: RevenueBucket = {
  csms_billed_session_count: 0,
  csms_billed_energy_wh: 0,
  csms_billed_revenue_vnd: 0,
  unattributed_session_count: 0,
  unattributed_energy_wh: 0,
};

/** Tổng các dòng theo ngày nằm trong `span` (hai đầu tính cả). */
export function sumSpan(rows: readonly RevenueRow[], span: Span): RevenueBucket {
  const sum = { ...ZERO };
  for (const r of rows) {
    if (!r.day || r.day < span.from || r.day > span.to) continue;
    for (const k of Object.keys(ZERO) as (keyof RevenueBucket)[]) sum[k] += r[k];
  }
  return sum;
}

/** Phần trăm thay đổi từ `prev` sang `cur`, làm tròn; null khi không có gì để so. */
export function changePct(cur: number, prev: number): number | null {
  return prev === 0 ? null : Math.round(((cur - prev) / prev) * 100);
}

/**
 * Chỉ nhận `site_id` (T246: Operator thu hẹp về một trạm được gán; RolesGuard đã kiểm); tham số
 * khác → 400 `invalid_input`. false nếu là route khác.
 */
export function matchHomeSummaryRoute(rest: string, query: URLSearchParams): boolean {
  if (rest !== '/home-summary') return false;
  const keys = [...query.keys()];
  if (keys.some((k) => k !== 'site_id') || keys.length > 1)
    throw new AuthError(400, 'invalid_input');
  return true;
}

export async function homeSummary(
  db: Db,
  scope: { operatorId: string | null; siteIds: string[] | null },
  now = Date.now(),
): Promise<HomeSummary> {
  const p = homePeriods(now);
  const report = await revenueReport(db, { ...p.query, groupBy: 'day', ...scope, siteId: null });
  const rows = report.rows;
  const periods = p.cards.map(([key, span, prev]): HomePeriod => {
    const cur = sumSpan(rows, span);
    const before = prev ? sumSpan(rows, prev).csms_billed_revenue_vnd : 0;
    return {
      key,
      ...span,
      ...cur,
      previous: prev ? { ...prev, csms_billed_revenue_vnd: before } : null,
      change_pct: prev ? changePct(cur.csms_billed_revenue_vnd, before) : null,
    };
  });
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const days: HomeSummary['days'] = [];
  for (let d = p.trend.from; d <= p.trend.to; d = addDays(d, 1)) {
    const r = byDay.get(d);
    days.push({ day: d, ...(r ? sumSpan([r], { from: d, to: d }) : ZERO) });
  }
  return { today: p.today, periods, days, generated_at: report.generated_at };
}
