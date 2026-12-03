/**
 * T234 — Price Simulator (chỉ Admin): so một phiên đã quyết toán, hoặc một profile giả định, dưới
 * nhiều bảng giá (bảng giá thật của trạm và bảng giá mẫu `pricing-templates.json`).
 *
 *   GET  /api/admin/v1/pricing/templates   danh mục mẫu + tỷ giá tham khảo
 *   POST /api/admin/v1/pricing/simulate    { source, tariffs } → mỗi bảng giá một kết quả
 *
 * KHÔNG có công thức thứ hai: phiên thật đi qua `ChargeSettlementService.priceStoppedSession` (cùng
 * trục giờ, chuỗi số đo, bằng chứng biên, giờ CSMS một khung như quyết toán), profile đi qua
 * `splitByWindows` với hai điểm số đo; tiền = `grossOf` (làm tròn một lần), từng dòng làm tròn riêng
 * từ milli-VND như `loadSessionBreakdown`. Chạy trong transaction READ ONLY: route không ghi gì.
 */
import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import type { ChargeSettlementService } from '../sessions/charge-settlement.service.js';
import type { TariffWindow } from '../sessions/charge-mode-policy.js';
import { grossOf, splitByWindows, type PricedSession } from '../sessions/pricing-core.js';
import {
  findPricingTemplate,
  PRICING_TEMPLATES,
  templateBand,
  templateTariffSource,
  windowsFromTemplate,
  type PricingTemplate,
} from '../sessions/pricing-templates.js';
import { loadSessionBreakdown } from '../sessions/session-breakdown.js';
import { AuthError } from '../users/auth.js';

export type PricingSimulatorRoute =
  | { kind: 'templates'; methods: readonly ['GET'] }
  | { kind: 'simulate'; methods: readonly ['POST'] };

/** `rest` = đường dẫn sau /api/admin/v1. */
export function matchPricingSimulatorRoute(rest: string): PricingSimulatorRoute | null {
  if (rest === '/pricing/templates') return { kind: 'templates', methods: ['GET'] };
  if (rest === '/pricing/simulate') return { kind: 'simulate', methods: ['POST'] };
  return null;
}

// Hình dạng JSON trả ra — giữ khớp `packages/shared/src/api/pricingSimulator.ts` (CSMS không import
// gói shared: image Docker chỉ build `apps/csms/src`).
interface SimulatedSegment {
  label: string;
  from: string;
  to: string;
  energy_wh: number;
  price_per_kwh_vnd: number;
  amount_vnd: number;
}
interface SimulatedTariffResult {
  tariff: { kind: 'template' | 'site'; id: string; name: string };
  segments: SimulatedSegment[];
  energy_total_vnd: number;
  rounding_vnd: number;
  time_fee_vnd: number;
  total_vnd: number;
  actual_billed_vnd?: number;
  diff_vnd?: number;
  credit_capped_vnd?: number;
}
type SimulatedSourceInfo =
  | {
      kind: 'session';
      session_id: number;
      site_id: string;
      start: string;
      end: string;
      energy_wh: number;
      pricing_clock: 'cp' | 'cp_offset' | 'csms';
    }
  | { kind: 'profile'; start: string; end: string; energy_wh: number };

export function listPricingTemplates() {
  return PRICING_TEMPLATES;
}

const MAX_TARIFFS = 8;
const MAX_SPAN_MS = 366 * 86_400_000;
/** Trần profile: 10 MWh — đủ cho mọi phiên thật, chặn số vô lý. */
const MAX_PROFILE_WH = 10_000_000;
const ISO_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

type TariffRef = { kind: 'template'; template: PricingTemplate } | { kind: 'site'; siteId: string };
type SourceInput =
  | { kind: 'session'; sessionId: number }
  | { kind: 'profile'; start: Date; end: Date; energyWh: bigint };

export interface SimulatorReply {
  status: number;
  body: unknown;
}

const invalid = (): never => {
  throw new AuthError(400, 'invalid_input');
};
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const exactKeys = (o: Record<string, unknown>, keys: string[]) =>
  Object.keys(o).length === keys.length && keys.every((k) => k in o);
const positiveInt = (v: unknown, max = Number.MAX_SAFE_INTEGER) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= max;

/**
 * Thời điểm ISO có múi giờ. Kiểm ngày/giờ trên chính chuỗi: `new Date` tự lăn 2026-02-30 thành
 * 02/03 và nhận 24:00, nên phải chặn trước (ngày thật của tháng kể cả năm nhuận, giờ 0–23, phút và
 * giây 0–59, độ lệch tối đa ±14:59).
 */
function instant(v: unknown): Date {
  const m = typeof v === 'string' ? ISO_INSTANT.exec(v) : null;
  if (!m) return invalid();
  // Nhóm tuỳ chọn (giây, độ lệch khi là Z) vắng → 0.
  const [year, month, day, hour, minute, second, offH, offM] = m
    .slice(1, 9)
    .map((g) => Number(g ?? 0)) as [number, number, number, number, number, number, number, number];
  // setUTCFullYear giữ nguyên các năm 0000–0099; Date.UTC cộng thêm 1900 cho các năm này.
  const monthEnd = new Date(0);
  monthEnd.setUTCFullYear(year, month, 0);
  const daysInMonth = monthEnd.getUTCDate();
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offH > 14 ||
    offM > 59
  ) {
    return invalid();
  }
  const at = new Date(v as string);
  return Number.isFinite(at.getTime()) ? at : invalid();
}

/** Kiểm body; mọi sai lệch (thiếu, thừa, khoá lạ, giá trị ngoài miền) → 400 `invalid_input`. */
export function parseSimulateBody(body: Record<string, unknown>): {
  source: SourceInput;
  tariffs: TariffRef[];
} {
  if (!exactKeys(body, ['source', 'tariffs'])) invalid();
  const source = body['source'];
  if (!isObject(source) || Object.keys(source).length !== 1) invalid();
  const s = source as Record<string, unknown>;
  let parsed: SourceInput;
  if ('session_id' in s) {
    if (!positiveInt(s['session_id'])) invalid();
    parsed = { kind: 'session', sessionId: s['session_id'] as number };
  } else if ('profile' in s) {
    const p = s['profile'];
    if (!isObject(p) || !exactKeys(p, ['start', 'end', 'energy_wh'])) invalid();
    const profile = p as Record<string, unknown>;
    const start = instant(profile['start']);
    const end = instant(profile['end']);
    if (end <= start || end.getTime() - start.getTime() > MAX_SPAN_MS) invalid();
    if (!positiveInt(profile['energy_wh'], MAX_PROFILE_WH)) invalid();
    parsed = { kind: 'profile', start, end, energyWh: BigInt(profile['energy_wh'] as number) };
  } else return invalid();

  const list = body['tariffs'];
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_TARIFFS) invalid();
  const seen = new Set<string>();
  const tariffs = (list as unknown[]).map((item): TariffRef => {
    let ref: TariffRef;
    if (typeof item === 'string') {
      const template = findPricingTemplate(item);
      if (!template) return invalid();
      ref = { kind: 'template', template };
    } else if (isObject(item) && exactKeys(item, ['site']) && positiveInt(item['site']))
      ref = { kind: 'site', siteId: String(item['site']) };
    else return invalid();
    const key = ref.kind === 'site' ? `site:${ref.siteId}` : ref.template.id;
    if (seen.has(key)) invalid();
    seen.add(key);
    return ref;
  });
  return { source: parsed, tariffs };
}

interface SiteRow {
  id: string;
  operator_id: string;
  site_name: string;
}

/** Giá + label của các khung `tariff_periods` (theo id) để dựng dòng phân rã của trạm. */
async function periodInfo(c: PoolClient, ids: string[]) {
  const { rows } = await c.query<{ id: string; band: string; price: string }>(
    `SELECT id::text AS id,band::text AS band,price_per_kwh_vnd::text AS price
     FROM tariff_periods WHERE id = ANY($1::bigint[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, { label: r.band, price: Number(r.price) }]));
}

async function toResult(
  c: PoolClient,
  ref: TariffRef,
  sites: Map<string, SiteRow>,
  priced: PricedSession,
  start: Date,
  end: Date,
): Promise<SimulatedTariffResult> {
  const info =
    ref.kind === 'site'
      ? await periodInfo(
          c,
          priced.segments.map((s) => s.tariffId),
        )
      : new Map(
          priced.segments.map((s) => {
            const band = templateBand(ref.template, s.tariffId)!;
            return [s.tariffId, { label: band.label, price: band.price_per_kwh_vnd }];
          }),
        );
  const segments: SimulatedSegment[] = priced.segments.map((s) => ({
    label: info.get(s.tariffId)?.label ?? s.tariffId,
    from: s.start.toISOString(),
    to: s.end.toISOString(),
    energy_wh: Number(s.energy),
    price_per_kwh_vnd: info.get(s.tariffId)?.price ?? 0,
    amount_vnd: Number((s.numerator + 500n) / 1000n),
  }));
  const energyTotal = grossOf(priced.segments);
  const lines = segments.reduce((sum, s) => sum + BigInt(s.amount_vnd), 0n);
  // Phí theo phút: số phút thực (ms / 60 000) × giá, làm tròn nửa lên MỘT lần, tách khỏi tiền điện.
  const perMinute = ref.kind === 'template' ? BigInt(ref.template.per_minute_vnd ?? 0) : 0n;
  const timeFee = (BigInt(end.getTime() - start.getTime()) * perMinute + 30_000n) / 60_000n;
  const tariff =
    ref.kind === 'site'
      ? { kind: 'site' as const, id: `site:${ref.siteId}`, name: sites.get(ref.siteId)!.site_name }
      : { kind: 'template' as const, id: ref.template.id, name: ref.template.name };
  return {
    tariff,
    segments,
    energy_total_vnd: Number(energyTotal),
    rounding_vnd: Number(energyTotal - lines),
    time_fee_vnd: Number(timeFee),
    total_vnd: Number(energyTotal + timeFee),
  };
}

const notPriceable = (ref: TariffRef): SimulatorReply => ({
  status: 409,
  body: {
    error: 'tariff_not_priceable',
    detail: 'Bảng giá không phủ kín hoặc chồng nhau trên khoảng thời gian của phiên',
    tariff: ref.kind === 'site' ? `site:${ref.siteId}` : ref.template.id,
  },
});

async function simulate(
  c: PoolClient,
  settlement: ChargeSettlementService,
  source: SourceInput,
  tariffs: TariffRef[],
): Promise<SimulatorReply> {
  let sessionSite: string | null = null;
  if (source.kind === 'session') {
    const row = (
      await c.query<{ site_id: string; settled: boolean }>(
        `SELECT cp.site_id::text AS site_id,
           EXISTS(SELECT 1 FROM charging_statements cs WHERE cs.session_id=s.id) AS settled
         FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id WHERE s.id=$1`,
        [source.sessionId],
      )
    ).rows[0];
    if (!row)
      return { status: 404, body: { error: 'session_not_found', detail: 'Không có phiên này' } };
    if (!row.settled)
      return {
        status: 409,
        body: { error: 'session_not_settled', detail: 'Phiên chưa được quyết toán' },
      };
    sessionSite = row.site_id;
  }
  const siteIds = tariffs.flatMap((t) => (t.kind === 'site' ? [t.siteId] : []));
  const sites = new Map(
    (
      await c.query<SiteRow>(
        `SELECT id::text AS id,operator_id::text AS operator_id,site_name FROM sites
         WHERE id = ANY($1::bigint[])`,
        [siteIds],
      )
    ).rows.map((r) => [r.id, r]),
  );
  if (siteIds.some((id) => !sites.has(id)))
    return { status: 404, body: { error: 'site_not_found', detail: 'Không có trạm này' } };

  const results: SimulatedTariffResult[] = [];
  let info: SimulatedSourceInfo;
  if (source.kind === 'session') {
    // Số đã trừ và phần bị kẹp credit, đúng định nghĩa T221 (session-breakdown.ts).
    const breakdown = (await loadSessionBreakdown(c, source.sessionId))!;
    let timeline: { clock: 'cp' | 'cp_offset' | 'csms'; start: Date; end: Date } | null = null;
    let energyWh = 0n;
    for (const ref of tariffs) {
      // Trạm của chính phiên: đúng nguồn mặc định của quyết toán (có bằng chứng biên). Trạm khác hoặc
      // mẫu: không dùng bằng chứng biên (gắn với biên của trạm phiên), số đo tại biên nội suy.
      const tariffSource =
        ref.kind === 'template'
          ? templateTariffSource(ref.template)
          : ref.siteId === sessionSite
            ? undefined
            : settlement.stationTariffSource(sites.get(ref.siteId)!.operator_id, ref.siteId, false);
      const priced = await settlement.priceStoppedSession(c, source.sessionId, tariffSource);
      if (!priced?.priced) return notPriceable(ref);
      timeline = priced.timeline;
      energyWh = priced.energyWh;
      const result = await toResult(c, ref, sites, priced.priced, timeline.start, timeline.end);
      results.push({
        ...result,
        actual_billed_vnd: breakdown.charged_vnd,
        diff_vnd: result.total_vnd - breakdown.charged_vnd,
        credit_capped_vnd: breakdown.credit_capped_vnd,
      });
    }
    info = {
      kind: 'session',
      session_id: source.sessionId,
      site_id: sessionSite!,
      start: timeline!.start.toISOString(),
      end: timeline!.end.toISOString(),
      energy_wh: Number(energyWh),
      pricing_clock: timeline!.clock,
    };
  } else {
    // Profile: công suất đều — hai điểm số đo, `splitByWindows` nội suy tuyến tính tại mỗi biên.
    const { start, end, energyWh } = source;
    for (const ref of tariffs) {
      const windows: TariffWindow[] =
        ref.kind === 'template'
          ? windowsFromTemplate(ref.template, start, end)
          : await settlement.tariffWindows(
              c,
              sites.get(ref.siteId)!.operator_id,
              start,
              end,
              ref.siteId,
            );
      const priced = splitByWindows({
        start,
        end,
        meterStartWh: 0n,
        meterStopWh: energyWh,
        energyWh,
        windows,
        boundaryEvidence: new Map(),
        meterPoints: [
          { at: start.getTime(), wh: 0 },
          { at: end.getTime(), wh: Number(energyWh) },
        ],
      });
      if (!priced) return notPriceable(ref);
      results.push(await toResult(c, ref, sites, priced, start, end));
    }
    info = {
      kind: 'profile',
      start: start.toISOString(),
      end: end.toISOString(),
      energy_wh: Number(energyWh),
    };
  }
  return { status: 200, body: { source: info, results } };
}

/** POST /pricing/simulate. Thiếu `settlement` (dựng không đủ dịch vụ) → 503. */
export async function runPricingSimulation(
  db: Db,
  settlement: ChargeSettlementService | undefined,
  body: Record<string, unknown>,
): Promise<SimulatorReply> {
  const { source, tariffs } = parseSimulateBody(body);
  if (!settlement) throw new AuthError(503, 'simulator_unavailable');
  const c = await db.$client.connect();
  try {
    // Một ảnh chụp nhất quán, và bảo đảm cứng là route không ghi gì.
    await c.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return await simulate(c, settlement, source, tariffs);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    c.release();
  }
}
