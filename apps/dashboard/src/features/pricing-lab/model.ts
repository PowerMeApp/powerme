/**
 * T257 Pricing Lab (FR-24, UI-46/47): pure helpers. Every amount of money (revenue, EVN energy
 * cost, gross margin) comes from the CSMS; the dashboard only works out two things here: the cost
 * of driving 100 km and where a price sits among competitor prices. The rest is form plumbing:
 * weekday coverage of the bands (same rule as the CSMS), the EVN preset, and stable keys that say
 * whether two sets of bands or two simulation inputs are the same.
 */
import type {
  CompetitorPrice,
  PricingLabSimulationRequest,
  PricingLabSkipReason,
  PricingLabVoltage,
  TariffBand,
  TariffPeriod,
} from '@powerme/shared';
import { ALL_DAYS, DAY_LONG, daysLabel, everyDay } from '../pricing/format';
import { END_RE, minutes, START_RE } from '../pricing/schema';

/** One band row of the draft form (price as typed). */
export interface LabPeriodForm {
  band: TariffBand;
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: string;
  /** ISO weekdays, at least one; all seven = every day. */
  days: number[];
}

export const MAX_PRICE_VND = 100_000;
export const MAX_DAYS = 90;
export const MAX_SITES = 200;
export const DEFAULT_DAYS = 30;

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** "Khung giờ EVN": the five bands of the EVN EV-charging tariff, prices left for the user. */
export function evnPreset(): LabPeriodForm[] {
  const all = [...ALL_DAYS];
  const row = (
    band: TariffBand,
    time_start: string,
    time_end: string,
    days: number[] = all,
  ): LabPeriodForm => ({ band, time_start, time_end, price_per_kwh_vnd: '', days });
  return [
    row('off_peak', '00:00', '06:00'),
    row('normal', '06:00', '17:30'),
    row('peak', '17:30', '22:30', [1, 2, 3, 4, 5, 6]),
    row('normal', '17:30', '22:30', [7]),
    row('normal', '22:30', '24:00'),
  ];
}

/** A price as typed → number; anything else stays a string (never equal to a valid price). */
const priceValue = (v: string | number) =>
  typeof v === 'number' ? v : /^\d+$/.test(v.trim()) ? Number(v.trim()) : v;

/**
 * Form rows → API bands: sorted by start time then weekdays (the order the plan routes return),
 * `days` left out when the band applies every day.
 */
export function toApiPeriods(rows: readonly LabPeriodForm[]): TariffPeriod[] {
  return rows
    .map((r) => {
      const p: TariffPeriod = {
        band: r.band,
        time_start: r.time_start.trim(),
        time_end: r.time_end.trim(),
        price_per_kwh_vnd: priceValue(r.price_per_kwh_vnd) as number,
      };
      if (!everyDay(r.days)) p.days = [...new Set(r.days)].sort((a, b) => a - b);
      return p;
    })
    .sort(byStartThenDays);
}

function byStartThenDays(a: TariffPeriod, b: TariffPeriod) {
  return (
    a.time_start.localeCompare(b.time_start) ||
    (a.days ?? ALL_DAYS).join(',').localeCompare((b.days ?? ALL_DAYS).join(','))
  );
}

/** API bands → form rows. */
export const fromApiPeriods = (periods: readonly TariffPeriod[]): LabPeriodForm[] =>
  periods.map((p) => ({
    band: p.band,
    time_start: p.time_start,
    time_end: p.time_end,
    price_per_kwh_vnd: String(p.price_per_kwh_vnd),
    days: p.days && p.days.length ? [...p.days] : [...ALL_DAYS],
  }));

/** Same key ⇔ same bands, whatever the row order and however "every day" is written. */
export function periodsKey(periods: readonly TariffPeriod[]) {
  return JSON.stringify(
    periods
      .map((p) => {
        const days = everyDay(p.days)
          ? 'all'
          : [...new Set(p.days)].sort((x, y) => x - y).join(',');
        return `${p.time_start}|${days}|${p.time_end}|${p.band}|${String(p.price_per_kwh_vnd)}`;
      })
      .sort(),
  );
}

export interface CoverageIssue {
  /** Row index, or null for a day with no band at all. */
  index: number | null;
  field: 'time_start' | 'time_end' | null;
  message: string;
}

/** "Chủ nhật", "T2–T7", or nothing when the problem is on every day. */
const dayPrefix = (days: number[]) =>
  days.length === 7 ? '' : `${days.length === 1 ? DAY_LONG[days[0]!] : daysLabel(days)}: `;

/**
 * BR-P66: on each weekday the bands that apply cover 00:00–24:00 with no gap or overlap. The first
 * problem of each day is reported on the row that causes it; the same problem on several days is
 * one message naming them ("Chủ nhật: Hở giờ: khung trước kết thúc 17:30").
 */
export function weekdayIssues(
  rows: readonly Pick<LabPeriodForm, 'time_start' | 'time_end' | 'days'>[],
): CoverageIssue[] {
  if (rows.some((p) => !START_RE.test(p.time_start.trim()) || !END_RE.test(p.time_end.trim())))
    return [];
  const found = new Map<
    string,
    { issue: Omit<CoverageIssue, 'message'>; text: string; days: number[] }
  >();
  const add = (day: number, issue: Omit<CoverageIssue, 'message'>, text: string) => {
    const key = `${issue.index}|${issue.field}|${text}`;
    const hit = found.get(key);
    if (hit) hit.days.push(day);
    else found.set(key, { issue, text, days: [day] });
  };
  for (const day of ALL_DAYS) {
    const order = rows
      .map((p, i) => ({
        start: minutes(p.time_start.trim()),
        end: minutes(p.time_end.trim()),
        i,
        days: p.days,
      }))
      .filter((p) => p.days.includes(day))
      .sort((a, b) => a.start - b.start);
    if (!order.length) {
      add(day, { index: null, field: null }, 'Chưa có khung giờ nào');
      continue;
    }
    let at = 0;
    let done = false;
    for (const p of order) {
      if (p.start !== at) {
        add(
          day,
          { index: p.i, field: 'time_start' },
          at === 0
            ? 'Khung đầu tiên phải bắt đầu lúc 00:00'
            : p.start < at
              ? `Chồng lên khung trước (kết thúc ${hhmm(at)})`
              : `Hở giờ: khung trước kết thúc ${hhmm(at)}`,
        );
        done = true;
        break;
      }
      if (p.end <= p.start) {
        add(day, { index: p.i, field: 'time_end' }, 'Giờ kết thúc phải sau giờ bắt đầu');
        done = true;
        break;
      }
      at = p.end;
    }
    if (!done && at !== 24 * 60)
      add(
        day,
        { index: order.at(-1)!.i, field: 'time_end' },
        'Khung cuối cùng phải kết thúc lúc 24:00',
      );
  }
  return [...found.values()].map(({ issue, text, days }) => ({
    ...issue,
    message: `${dayPrefix(days.sort((a, b) => a - b))}${text}`,
  }));
}

// ---- Simulation input ------------------------------------------------------------------------

export interface LabSimInput {
  /** Empty = every site. */
  siteIds: string[];
  from: string;
  to: string;
  voltage: PricingLabVoltage;
  /** As typed; 50–100. */
  efficiency: string;
  /** '' = the VAT rate in force (not sent). */
  vat: '' | '0' | '5' | '8' | '10';
}

/** Days from `from` to `to`, both counted (YYYY-MM-DD). */
export const daySpan = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** What is wrong with the simulation inputs (besides the bands), or null. */
export function simInputProblem(s: LabSimInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.from) || !/^\d{4}-\d{2}-\d{2}$/.test(s.to))
    return 'Chọn khoảng ngày';
  const span = daySpan(s.from, s.to);
  if (span < 1) return 'Ngày kết thúc phải từ ngày bắt đầu trở đi';
  if (span > MAX_DAYS) return `Tối đa ${MAX_DAYS} ngày mỗi lần`;
  if (s.siteIds.length > MAX_SITES) return `Tối đa ${MAX_SITES} trạm mỗi lần`;
  const eff = Number(s.efficiency);
  if (!/^\d+$/.test(s.efficiency.trim()) || eff < 50 || eff > 100)
    return 'Hiệu suất là số nguyên từ 50 đến 100';
  return null;
}

/** The request for these inputs (the bands as the form holds them). */
export function simRequest(
  rows: readonly LabPeriodForm[],
  s: LabSimInput,
): PricingLabSimulationRequest {
  return {
    ...(s.siteIds.length ? { site_ids: [...s.siteIds].map(Number).sort((a, b) => a - b) } : {}),
    from: s.from,
    to: s.to,
    periods: toApiPeriods(rows),
    assumptions: {
      voltage: s.voltage,
      efficiency_percent: Number(s.efficiency),
      ...(s.vat === '' ? {} : { vat_percent: Number(s.vat) }),
    },
  };
}

/** Key of one simulation input: bands, sites, dates and assumptions as sent. */
export const inputKey = (req: PricingLabSimulationRequest) => JSON.stringify(req);

export const SKIP_REASON: Record<PricingLabSkipReason, string> = {
  missing_timeline: 'Thiếu dữ liệu điện năng theo thời gian',
  segments_inconsistent: 'Các đoạn giá của phiên không khớp nhau',
  not_priceable: 'Không tính lại được giá của phiên',
};

export const VOLTAGE: Record<PricingLabVoltage, string> = {
  low: 'Hạ áp (dưới 6 kV)',
  medium: 'Trung áp (6 kV – dưới 22 kV)',
};

// ---- 100 km -----------------------------------------------------------------------------------

/** kWh per 100 km from the published battery and range; null when either is missing. */
export function kwhPer100km(m: {
  battery_capacity_kwh: number | null;
  rated_range_km: number | null;
}): number | null {
  if (!m.battery_capacity_kwh || !m.rated_range_km) return null;
  return (m.battery_capacity_kwh / m.rated_range_km) * 100;
}

/** Cost of 100 km in VND at an average price (VAT included); null when either is unknown. */
export function cost100km(kwh: number | null, avgPricePerKwh: number | null): number | null {
  if (kwh === null || avgPricePerKwh === null || !(kwh > 0)) return null;
  return Math.round(kwh * avgPricePerKwh);
}

/** Petrol cost of 100 km; null until both numbers are typed. */
export function petrolCost100km(pricePerLitre: number | null, litresPer100: number | null) {
  if (!pricePerLitre || !litresPer100 || pricePerLitre <= 0 || litresPer100 <= 0) return null;
  return Math.round(pricePerLitre * litresPer100);
}

// ---- Competitors ------------------------------------------------------------------------------

/**
 * Reference prices to compare with: Vietnam, energy per kWh, usable as a default (confidence not
 * low), not stale, not a prepaid package.
 */
export const competitorRefs = (items: readonly CompetitorPrice[]) =>
  items.filter(
    (c) =>
      c.country === 'VN' &&
      c.item === 'energy' &&
      c.unit === 'per_kwh' &&
      c.usable_as_default &&
      !c.stale &&
      !c.tier.toLowerCase().startsWith('package'),
  );

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface CompetitorPositionResult {
  median: number;
  /** (price − median) / median, in %, one decimal. */
  diffPercent: number;
  /** How many reference prices are lower than this price. */
  above: number;
  total: number;
  /** Some reference does not say whether VAT is included. */
  vatUnknown: boolean;
}

export function competitorPosition(
  price: number | null,
  refs: readonly CompetitorPrice[],
): CompetitorPositionResult | null {
  const m = median(refs.map((r) => r.price_vnd));
  if (price === null || m === null) return null;
  return {
    median: m,
    diffPercent: Math.round(((price - m) / m) * 1000) / 10,
    above: refs.filter((r) => price > r.price_vnd).length,
    total: refs.length,
    vatUnknown: refs.some((r) => r.vat_included === null),
  };
}

/** "Thấp hơn 12,3% so với trung vị" / "Cao hơn …" / "Bằng trung vị". */
export function positionText(p: CompetitorPositionResult) {
  const pct = Math.abs(p.diffPercent).toLocaleString('vi-VN');
  return p.diffPercent === 0
    ? 'Bằng trung vị'
    : `${p.diffPercent < 0 ? 'Thấp' : 'Cao'} hơn ${pct}% so với trung vị`;
}

/** "cao hơn 1 trong 4 giá tham chiếu" (not "1/4", which reads as 25%). */
export const aboveText = (p: CompetitorPositionResult) =>
  `cao hơn ${p.above} trong ${p.total} giá tham chiếu`;

/** Fixed English words of the competitor rows (migration 0062), shown in Vietnamese. */
const COMPETITOR_WORDS: Record<string, string> = {
  'all day': 'Cả ngày',
  'not stated': 'Không rõ',
  standard: 'Tiêu chuẩn',
  'off-peak': 'Thấp điểm',
};
/**
 * A tier, time band or charger type for display: the fixed words above and "minute 11-60" /
 * "minute 121+" become Vietnamese; any other value is shown as stored. Notes are not translated.
 */
export function competitorLabel(value: string): string {
  const v = value.trim();
  const word = COMPETITOR_WORDS[v.toLowerCase()];
  if (word) return word;
  const range = /^minute (\d+)\s*-\s*(\d+)$/i.exec(v);
  if (range) return `Phút ${range[1]}–${range[2]}`;
  const from = /^minute (\d+)\+$/i.exec(v);
  if (from) return `Từ phút ${from[1]}`;
  return value;
}
