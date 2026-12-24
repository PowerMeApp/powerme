/**
 * Home page statistics (screens 17 / 27) — pure helpers, no React. Days are Vietnam days
 * (Asia/Ho_Chi_Minh), as in the revenue report (revenueModel.ts) and the fault stats route.
 */
import type { FaultSeverityCounts, FaultStats, RevenueBucket } from '@powerme/shared';
import { vnDay } from '../revenue/revenueModel';

const DAY_MS = 86_400_000;
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** `day` moved by `n` days (YYYY-MM-DD). */
export function addDays(day: string, n: number): string {
  return new Date(dayMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** First day of the month of `day`. */
const monthStart = (day: string) => `${day.slice(0, 8)}01`;

/** A period of whole days, both ends included. */
export interface Span {
  from: string;
  to: string;
}

/** Days shown by the trend charts. */
export const TREND_DAYS = 30;

/**
 * Periods the browser still asks for, from today in Vietnam: this month so far (top 5) and the
 * last 30 days (fault charts). The revenue cards and trends come from the server's home summary.
 */
export function insightPeriods(now = Date.now()) {
  const today = vnDay(now);
  return {
    month: { from: monthStart(today), to: today },
    trend: { from: addDays(today, -(TREND_DAYS - 1)), to: today } as Span,
  };
}

/** A day of revenue: a report row by day, or a day of the home summary. */
export type DayBucket = { day: string | null } & RevenueBucket;

/** One point per day of `span` (01/11 labels), from day rows; days without sessions are 0. */
export function revenueSeries(rows: readonly DayBucket[], span: Span) {
  const byDay = new Map(rows.filter((r) => r.day).map((r) => [r.day!, r]));
  return eachDay(span).map((day) => {
    const r = byDay.get(day);
    return {
      day,
      label: shortDay(day),
      revenue: r?.csms_billed_revenue_vnd ?? 0,
      sessions: (r?.csms_billed_session_count ?? 0) + (r?.unattributed_session_count ?? 0),
      kwh: ((r?.csms_billed_energy_wh ?? 0) + (r?.unattributed_energy_wh ?? 0)) / 1000,
    };
  });
}

/** One point per day of `span` from the fault stats (only days with faults come from the API). */
export function faultSeries(days: FaultStats['days'], span: Span) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const zero: FaultSeverityCounts = { critical: 0, major: 0, minor: 0, none: 0 };
  return eachDay(span).map((day) => {
    const d = byDay.get(day);
    return {
      day,
      label: shortDay(day),
      critical: d?.critical ?? zero.critical,
      major: d?.major ?? zero.major,
      minor: d?.minor ?? zero.minor,
      none: d?.none ?? zero.none,
    };
  });
}

function eachDay(span: Span): string[] {
  const out: string[] = [];
  for (let d = span.from; d <= span.to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 2026-11-05 → 05/11. */
export const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/** 5 400 s → "1 giờ 30 phút"; under a minute → "< 1 phút". */
export function formatDuration(s: number): string {
  if (s < 60) return '< 1 phút';
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days} ngày ${hours} giờ` : `${days} ngày`;
  if (hours > 0) return minutes > 0 ? `${hours} giờ ${minutes} phút` : `${hours} giờ`;
  return `${minutes} phút`;
}

/** 1 250 000 → "1,3 tr"; for chart axes only (tooltips show the full amount). */
export function compactVnd(n: number): string {
  if (Math.abs(n) >= 1e9)
    return `${(n / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tỷ`;
  if (Math.abs(n) >= 1e6)
    return `${(n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
  if (Math.abs(n) >= 1e3)
    return `${(n / 1e3).toLocaleString('vi-VN', { maximumFractionDigits: 0 })} k`;
  return n.toLocaleString('vi-VN');
}
