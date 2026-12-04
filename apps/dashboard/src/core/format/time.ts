/**
 * Dates on detail pages and history tables, always in Vietnam time (the business day of tariffs
 * and reports). `dayRange` turns a picked day range into the half-open [from, to) instants the
 * list APIs take, so "01/12 → 03/12" includes the whole of 03/12.
 */
import dayjs from 'dayjs';

const VN = 'Asia/Ho_Chi_Minh';

/** 03/12/2026 14:05 (— when absent). */
export const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('vi-VN', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: VN,
      })
    : '—';

/** A picked range of days ('YYYY-MM-DD', either end may be open). */
export type DayRange = [string | null, string | null];
export const NO_RANGE: DayRange = [null, null];

/** API `from` / `to` (ISO, +07:00) of a picked range; `to` is the start of the next day. */
export function dayRange([from, to]: DayRange): { from?: string; to?: string } {
  return {
    ...(from ? { from: `${from}T00:00:00+07:00` } : {}),
    ...(to ? { to: `${dayjs(to).add(1, 'day').format('YYYY-MM-DD')}T00:00:00+07:00` } : {}),
  };
}

/** True when `iso` falls in the picked range (client-side filtering of a full history list). */
export function inRange(iso: string, range: DayRange): boolean {
  const { from, to } = dayRange(range);
  const t = Date.parse(iso);
  return (!from || t >= Date.parse(from)) && (!to || t < Date.parse(to));
}
