/**
 * T257 — Pricing Lab: chạy lại các phiên đã quyết toán theo một bộ giá nháp, so doanh thu
 * và lãi gộp với số đã thu.
 *
 *   POST /api/admin/v1/pricing-lab/simulations   { site_ids, from, to, periods, assumptions }
 *   GET  /api/admin/v1/competitor-prices          ?country=VN&item=energy (tuỳ chọn)
 *   POST /api/operator/v1/pricing-lab/simulations        như route Admin, chỉ các trạm được gán
 *   GET  /api/operator/v1/pricing-lab/competitor-prices  như route Admin, không nhận query
 *   GET  /api/operator/v1/pricing-lab/vehicle-models     mẫu xe đang bật, để tính chi phí 100 km
 *
 * Trạm được phép đi vào bằng tham số `PricingLabScope` (từ `principal`, không từ body): Operator bỏ
 * trống `site_ids` là mọi trạm ĐƯỢC GÁN, không phải mọi trạm của hệ thống.
 *
 * Nháp chỉ nằm trong body; route chạy trong transaction READ ONLY nên quyết toán, sổ cái và số tiền
 * hiện có không đổi. Cách tính ở `sessions/pricing-replay.ts` và `sessions/pricing-lab.ts`. Kiểm body
 * theo cùng kiểu với Price Simulator T234 (`admin-pricing-simulator.ts`): khoá lạ ở mọi cấp → 400.
 *
 * CSMS chỉ chạy một instance (common/scheduler.ts): cờ trong bộ nhớ đủ để mỗi lúc chỉ một mô phỏng.
 */
import type { PoolClient } from 'pg';
import { VAT_RATES, vatRateAt } from '../billing/e-invoice.js';
import type { Db } from '../db/db.module.js';
import { EVN_EV_CHARGING_PRICES, type EvnVoltage } from '../sessions/evn-ev-charging-prices.js';
import {
  aggregateReplay,
  labBlock,
  type LabAccumulator,
  type LabAssumptions,
  type LabBlock,
} from '../sessions/pricing-lab.js';
import { replaySessions, type SkipReason } from '../sessions/pricing-replay.js';
import {
  checkWeeklyBands,
  type Band,
  type IsoWeekday,
  type WeeklyBand,
} from '../sessions/tariff-bands.js';
import { SPEC_CONFIDENCE_SQL, type SpecConfidence } from '../sessions/vehicle-fit.js';
import { AuthError } from '../users/auth.js';

export type PricingLabRoute =
  | { kind: 'simulations'; methods: readonly ['POST'] }
  | { kind: 'competitor-prices'; methods: readonly ['GET'] };

/** `rest` = đường dẫn sau /api/admin/v1. */
export function matchPricingLabRoute(rest: string): PricingLabRoute | null {
  if (rest === '/pricing-lab/simulations') return { kind: 'simulations', methods: ['POST'] };
  if (rest === '/competitor-prices') return { kind: 'competitor-prices', methods: ['GET'] };
  return null;
}

export type OperatorPricingLabRoute =
  PricingLabRoute | { kind: 'vehicle-models'; methods: readonly ['GET'] };

/** `rest` = đường dẫn sau /api/operator/v1. */
export function matchOperatorPricingLabRoute(rest: string): OperatorPricingLabRoute | null {
  if (rest === '/pricing-lab/simulations') return { kind: 'simulations', methods: ['POST'] };
  if (rest === '/pricing-lab/competitor-prices')
    return { kind: 'competitor-prices', methods: ['GET'] };
  if (rest === '/pricing-lab/vehicle-models') return { kind: 'vehicle-models', methods: ['GET'] };
  return null;
}

/** Trạm người gọi được mô phỏng: Admin mọi trạm, Operator đúng các trạm được gán. */
export type PricingLabScope = { kind: 'all' } | { kind: 'sites'; siteIds: readonly string[] };

// Hình dạng JSON trả ra — giữ khớp `packages/shared/src/api/pricingLab.ts` (CSMS không import gói
// shared: image Docker chỉ build `apps/csms/src`).
interface SiteBlock extends LabBlock {
  site_id: string;
  site_name: string;
  sessions: number;
  credit_capped_vnd: number;
}
interface BandBlock extends LabBlock {
  band: Band;
}
export interface PricingLabSimulation {
  range: { from: string; to: string; starts_at: string; ends_at: string };
  assumptions: {
    voltage: EvnVoltage;
    efficiency_percent: number;
    vat_percent: number;
    evn: {
      effective_from: string;
      basis: string;
      source_url: string;
      checked_at: string;
      prices_ex_vat_per_kwh_vnd: Record<Band, number>;
    };
  };
  sessions_priced: number;
  skipped: { total: number; by_reason: Record<SkipReason, number> };
  totals: LabBlock & { sessions: number; credit_capped_vnd: number };
  by_band: BandBlock[];
  by_site: SiteBlock[];
  notes: string[];
}

export interface PricingLabReply {
  status: number;
  body: unknown;
}

const MAX_SITES = 200;
const MAX_PERIODS = 24;
const MAX_DAYS = 90;
const MAX_PRICE = 100_000;
const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const BANDS: readonly Band[] = ['off_peak', 'normal', 'peak'];
const ALL_DAYS: readonly IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];

/** Màn hình hiện nguyên văn: viết cho người dùng, không dùng tên trường. */
export const PRICING_LAB_NOTES: readonly string[] = [
  'Số phiên và giờ sạc giữ nguyên như thực tế; không mô phỏng việc khách đổi thói quen khi giá đổi.',
  'Giá vốn điện là giá EVN hiện hành cho trạm sạc, áp cho cả khoảng ngày được chọn.',
  'Doanh thu thực tế là số tính lúc quyết toán, gồm cả phần không thu được do vượt số tiền đã giữ cho phiên hoặc tài xế thiếu số dư, và chưa trừ các khoản Admin trả lại sau đó.',
  'Phiên bị bỏ qua không nằm trong tổng, bảng theo khung giờ và bảng theo trạm.',
  'Phiên có đồng hồ trụ không tin được thì tính theo giờ máy chủ: cả phiên lấy một khung giá lúc bắt đầu.',
  'Điện năng và doanh thu khớp tuyệt đối giữa tổng và hai bảng; các số còn lại làm tròn riêng nên có thể lệch vài đồng.',
];

const invalid = (): never => {
  throw new AuthError(400, 'invalid_input');
};
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every((k) => k in o) &&
  Object.keys(o).every((k) => required.includes(k) || optional.includes(k));
const intIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;

/** Ngày 'YYYY-MM-DD' có thật → số ngày từ epoch (UTC, chỉ để đếm). */
function dayNumber(v: unknown): number {
  const m = typeof v === 'string' ? DATE.exec(v) : null;
  if (!m) return invalid();
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(year, month - 1, day);
  const d = new Date(t);
  if (
    year < 2000 ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  )
    return invalid();
  return t / DAY_MS;
}

export interface PricingLabInput {
  siteIds: string[] | null;
  from: string;
  to: string;
  periods: WeeklyBand[];
  assumptions: LabAssumptions;
}

/** Kiểm body. Sai hình dạng → 400 `invalid_input`; khung giá hở / chồng → 400 `tariff_gap_or_overlap`. */
export function parsePricingLabBody(
  body: Record<string, unknown>,
  now = new Date(),
): PricingLabInput {
  if (!onlyKeys(body, ['from', 'to', 'periods'], ['site_ids', 'assumptions'])) invalid();
  let siteIds: string[] | null = null;
  const sites = body['site_ids'];
  if (sites !== undefined && sites !== null) {
    if (!Array.isArray(sites) || sites.length > MAX_SITES) invalid();
    const list = sites as unknown[];
    if (!list.every((id) => intIn(id, 1, Number.MAX_SAFE_INTEGER))) invalid();
    if (new Set(list).size !== list.length) invalid();
    if (list.length) siteIds = list.map(String);
  }
  const from = dayNumber(body['from']);
  const to = dayNumber(body['to']);
  if (to < from || to - from + 1 > MAX_DAYS) invalid();

  const raw = body['periods'];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PERIODS) invalid();
  const periods = (raw as unknown[]).map((p, i): WeeklyBand => {
    if (
      !isObject(p) ||
      !onlyKeys(p, ['band', 'time_start', 'time_end', 'price_per_kwh_vnd'], ['days'])
    )
      return invalid();
    const { band, time_start: start, time_end: end, price_per_kwh_vnd: price, days } = p;
    if (typeof band !== 'string' || !BANDS.includes(band as Band)) invalid();
    if (typeof start !== 'string' || !HHMM.test(start)) invalid();
    if (typeof end !== 'string' || (end !== '24:00' && !HHMM.test(end))) invalid();
    if ((end as string) <= (start as string)) invalid();
    if (!intIn(price, 0, MAX_PRICE)) invalid();
    let weekdays: IsoWeekday[] = [...ALL_DAYS];
    if (days !== undefined) {
      if (!Array.isArray(days) || days.length === 0 || days.length > 7) invalid();
      const list = days as unknown[];
      if (!list.every((d) => intIn(d, 1, 7)) || new Set(list).size !== list.length) invalid();
      weekdays = list as IsoWeekday[];
    }
    return {
      id: `p${i}`,
      band: band as Band,
      timeStart: start as string,
      timeEnd: end as string,
      days: weekdays,
      pricePerKwhVnd: price as number,
    };
  });
  try {
    checkWeeklyBands(periods);
  } catch {
    throw new AuthError(400, 'tariff_gap_or_overlap');
  }

  const a = body['assumptions'];
  const assumptions: LabAssumptions = {
    voltage: 'low',
    efficiencyPercent: 95,
    vatPercent: vatRateAt(now),
  };
  if (a !== undefined) {
    if (!isObject(a) || !onlyKeys(a, [], ['voltage', 'efficiency_percent', 'vat_percent']))
      invalid();
    const o = a as Record<string, unknown>;
    if (o['voltage'] !== undefined) {
      if (o['voltage'] !== 'low' && o['voltage'] !== 'medium') invalid();
      assumptions.voltage = o['voltage'] as EvnVoltage;
    }
    if (o['efficiency_percent'] !== undefined) {
      if (!intIn(o['efficiency_percent'], 50, 100)) invalid();
      assumptions.efficiencyPercent = o['efficiency_percent'] as number;
    }
    if (o['vat_percent'] !== undefined) {
      if (typeof o['vat_percent'] !== 'number' || !VAT_RATES.includes(o['vat_percent'])) invalid();
      assumptions.vatPercent = o['vat_percent'] as number;
    }
  }
  return {
    siteIds,
    from: body['from'] as string,
    to: body['to'] as string,
    periods,
    assumptions,
  };
}

let running = false;

/** Giữ chỗ chạy mô phỏng; false = đang có một lần chạy khác. Trả hàm nhả chỗ. */
export function tryAcquirePricingLab(): (() => void) | null {
  if (running) return null;
  running = true;
  let released = false;
  return () => {
    if (!released) running = false;
    released = true;
  };
}

const withCounts = (acc: LabAccumulator, a: LabAssumptions) => ({
  ...labBlock(acc, a),
  sessions: acc.sessions,
  credit_capped_vnd: Number(acc.creditCappedVnd),
});

const siteNotFound = (): PricingLabReply => ({
  status: 404,
  body: { error: 'site_not_found', detail: 'Không có trạm này' },
});

/** Trạm cần chạy lại của Operator: luôn là danh sách; undefined = có trạm ngoài phạm vi. */
function assignedSites(
  siteIds: readonly string[],
  requested: readonly string[] | null,
): string[] | undefined {
  if (requested === null) return [...siteIds];
  return requested.every((id) => siteIds.includes(id)) ? [...requested] : undefined;
}

/** `siteIds`: null = mọi trạm của hệ thống, chỉ khi phạm vi là `all`. */
async function simulate(
  c: PoolClient,
  input: PricingLabInput,
  siteIds: string[] | null,
): Promise<PricingLabReply> {
  const { rows: siteRows } = await c.query<{ id: string; site_name: string }>(
    `SELECT id::text AS id, site_name FROM sites
     WHERE $1::bigint[] IS NULL OR id = ANY($1::bigint[]) ORDER BY id`,
    [siteIds],
  );
  if (siteIds && siteRows.length !== siteIds.length) return siteNotFound();
  const { rows: rangeRows } = await c.query<{ starts_at: Date; ends_at: Date }>(
    `SELECT ($1::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AS starts_at,
       (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AS ends_at`,
    [input.from, input.to],
  );
  const replay = await replaySessions(
    c,
    { siteIds, from: input.from, to: input.to },
    input.periods,
    input.assumptions.voltage,
  );
  const draftBands = [...new Set(input.periods.map((p) => p.band))];
  const { totals, byBand, bySite } = aggregateReplay(replay.sessions, draftBands);
  const names = new Map(siteRows.map((r) => [r.id, r.site_name]));
  const a = input.assumptions;
  const skippedTotal = Object.values(replay.skipped).reduce((s, n) => s + n, 0);
  const body: PricingLabSimulation = {
    range: {
      from: input.from,
      to: input.to,
      starts_at: rangeRows[0]!.starts_at.toISOString(),
      ends_at: rangeRows[0]!.ends_at.toISOString(),
    },
    assumptions: {
      voltage: a.voltage,
      efficiency_percent: a.efficiencyPercent,
      vat_percent: a.vatPercent,
      evn: {
        effective_from: EVN_EV_CHARGING_PRICES.effective_from,
        basis: EVN_EV_CHARGING_PRICES.basis,
        source_url: EVN_EV_CHARGING_PRICES.source_url,
        checked_at: EVN_EV_CHARGING_PRICES.checked_at,
        prices_ex_vat_per_kwh_vnd: { ...EVN_EV_CHARGING_PRICES.prices[a.voltage] },
      },
    },
    sessions_priced: replay.sessions.length,
    skipped: { total: skippedTotal, by_reason: replay.skipped },
    totals: withCounts(totals, a),
    by_band: [...byBand].map(([band, acc]) => ({ band, ...labBlock(acc, a) })),
    by_site: [...bySite]
      .sort(([x], [y]) => Number(x) - Number(y))
      .map(([siteId, acc]) => ({
        site_id: siteId,
        site_name: names.get(siteId) ?? '',
        ...withCounts(acc, a),
      })),
    notes: [...PRICING_LAB_NOTES],
  };
  return { status: 200, body };
}

/** POST /pricing-lab/simulations. Đang chạy một lần khác → 409 `simulation_busy`. */
export async function runPricingLab(
  db: Db,
  scope: PricingLabScope,
  body: Record<string, unknown>,
): Promise<PricingLabReply> {
  const input = parsePricingLabBody(body);
  const siteIds =
    scope.kind === 'all' ? input.siteIds : assignedSites(scope.siteIds, input.siteIds);
  if (siteIds === undefined) return siteNotFound();
  const release = tryAcquirePricingLab();
  if (!release)
    return {
      status: 409,
      body: { error: 'simulation_busy', detail: 'Đang chạy một mô phỏng khác, thử lại sau' },
    };
  try {
    const c = await db.$client.connect();
    try {
      // Một ảnh chụp nhất quán, và bảo đảm cứng là route không ghi gì.
      await c.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await c.query("SET LOCAL statement_timeout = '20s'");
      return await simulate(c, input, siteIds);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '57014')
        throw new AuthError(503, 'simulation_timeout');
      throw error;
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
  } finally {
    release();
  }
}

/** Một dòng giá đối thủ (bảng `competitor_price_refs`, migration 0062). */
export interface CompetitorPrice {
  id: number;
  operator: string;
  country: string;
  tier: string;
  charger_type: string;
  item: 'energy' | 'idle';
  time_band: string;
  price: number;
  currency: string;
  unit: 'per_kwh' | 'per_minute' | 'per_session';
  price_vnd: number;
  /** null = nguồn không ghi rõ. */
  vat_included: boolean | null;
  source_url: string;
  source_date: string;
  check_date: string;
  confidence: 'high' | 'medium' | 'low';
  note: string | null;
  /** Quá 90 ngày kể từ `check_date` (ngày Việt Nam). */
  stale: boolean;
  /** `confidence` khác `low`: màn hình được dùng làm giá so sánh mặc định. */
  usable_as_default: boolean;
}

/** Số ngày kể từ `check_date` mà dòng giá còn được coi là mới. */
export const COMPETITOR_STALE_AFTER_DAYS = 90;

/**
 * GET /competitor-prices. Query chỉ nhận `country` (mã 2 chữ hoa) và `item` (`energy` | `idle`), mỗi
 * khoá tối đa một lần; sai → 400 `invalid_input`. Việt Nam trước, rồi theo nước, đơn vị, mục, gói.
 */
export async function listCompetitorPrices(
  db: Db,
  query: URLSearchParams,
): Promise<{ as_of: string; items: CompetitorPrice[] }> {
  const keys = [...query.keys()];
  if (keys.some((k) => k !== 'country' && k !== 'item') || new Set(keys).size !== keys.length)
    invalid();
  const country = query.get('country');
  const item = query.get('item');
  if (country !== null && !/^[A-Z]{2}$/.test(country)) invalid();
  if (item !== null && item !== 'energy' && item !== 'idle') invalid();
  const { rows } = await db.$client.query<
    Omit<CompetitorPrice, 'id' | 'price'> & { id: string; price: string; as_of: string }
  >(
    `WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d)
     SELECT r.id::text AS id, r.operator, r.country, r.tier, r.charger_type, r.item, r.time_band,
       r.price::text AS price, r.currency, r.unit, r.price_vnd::text AS price_vnd, r.vat_included,
       r.source_url, r.source_date, r.check_date::text AS check_date, r.confidence, r.note,
       (today.d - r.check_date) > $3 AS stale, r.confidence <> 'low' AS usable_as_default,
       today.d::text AS as_of
     FROM competitor_price_refs r CROSS JOIN today
     WHERE ($1::text IS NULL OR r.country = $1) AND ($2::text IS NULL OR r.item = $2)
     ORDER BY r.country <> 'VN', r.country, r.operator, r.item, r.tier, r.time_band, r.id`,
    [country, item, COMPETITOR_STALE_AFTER_DAYS],
  );
  const asOf = rows[0]?.as_of ?? new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  return {
    as_of: asOf,
    items: rows.map(({ as_of: _asOf, ...r }) => ({
      ...r,
      id: Number(r.id),
      price: Number(r.price),
      price_vnd: Number(r.price_vnd),
    })),
  };
}

/** Một mẫu xe cho phần chi phí 100 km: chỉ thông số, không số xe, số khách hay người sửa. */
export interface LabVehicleModel {
  vehicle_model_id: string;
  brand: string;
  model_name: string;
  battery_capacity_kwh: number | null;
  rated_range_km: number | null;
  spec_confidence: SpecConfidence;
}

/** GET /pricing-lab/vehicle-models (Operator): mọi mẫu xe đang bật. */
export async function listLabVehicleModels(db: Db): Promise<{ items: LabVehicleModel[] }> {
  const { rows } = await db.$client.query<LabVehicleModel>(
    `SELECT m.id::text AS vehicle_model_id, m.brand, m.model_name,
       m.battery_capacity_kwh::float8 AS battery_capacity_kwh, m.rated_range_km,
       ${SPEC_CONFIDENCE_SQL} AS spec_confidence
     FROM vehicle_models m WHERE m.is_active ORDER BY m.brand, m.model_name, m.id`,
  );
  return { items: rows };
}
