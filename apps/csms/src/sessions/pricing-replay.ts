/**
 * T257 — Pricing Lab: chạy lại các phiên ĐÃ QUYẾT TOÁN theo một bộ giá nháp, theo lô (NFR-09: 90 ngày,
 * ~20.800 phiên trong 5 giây). Chỉ đọc; số câu SQL cố định, không tăng theo số phiên.
 *
 * Không có công thức tính tiền thứ hai: mỗi phần đã quyết toán (`session_tariff_segments`) được cắt
 * lại bằng `splitByWindows` theo các mảnh sinh từ ba bộ biên (khung nháp, khung EVN, biên các phần cũ),
 * tiền phiên = `grossOf`, phân bổ về mảnh = `allocateAmounts` (pricing-core.ts).
 *
 * - Trục giờ dựng lại từ số đã chốt: `cp` / `cp_offset` → độ lệch = `priced_ended_at − cp_stopped_at`;
 *   `csms` → cả phiên một khung nháp và một khung EVN lúc `received_started_at` (như `receiptSegment`).
 *   Phiên cũ thiếu `priced_clock` → suy từ các phần cũ (ưu tiên giờ trụ khi cả hai khớp).
 * - Biên cũ dùng đúng số Wh đã chốt: mỗi phần cũ là một lần `splitByWindows` với meterStart/Stop =
 *   Wh luỹ kế đã chốt, nên điện năng từng phần cũ không đổi và phép kẹp có sẵn giữ Wh nội suy ở biên
 *   mới nằm giữa hai biên cũ.
 * - Biên mới nằm trong một phần cũ cần số đo: mỗi biên đọc đúng ba mẫu mà `meterAt` dùng (trùng mốc,
 *   ngay trước, ngay sau), cùng điều kiện và thứ tự như `ChargeSettlementService.meterPoints`, trong MỘT
 *   câu SQL cho mọi phiên. Thiếu mẫu → nội suy giữa hai đầu phần (như quyết toán).
 *
 * Tốc độ: mốc giờ đọc từ SQL dạng số mili giây (không dựng `Date` cho hàng chục nghìn dòng), cửa sổ
 * khung giá dựng bằng `windowsFromBands` một lần cho mỗi ngày Việt Nam rồi dùng lại (`dayWindows`).
 */
import type { PoolClient } from 'pg';
import type { MeterPoint } from '../reconciliation/tariff-clock.js';
import type { TariffWindow } from './charge-mode-policy.js';
import { EVN_EV_CHARGING_PRICES, type EvnVoltage } from './evn-ev-charging-prices.js';
import { ENERGY_REGISTER_FILTER, ENERGY_WH_SQL } from './meter-energy-sql.js';
import { allocateAmounts, grossOf, splitByWindows, type TariffSource } from './pricing-core.js';
import type { ReplayPiece, ReplaySessionResult } from './pricing-lab.js';
import { evnBands, windowsFromBands, type Band, type WeeklyBand } from './tariff-bands.js';

const DAY_MS = 86_400_000;
const MAX_SPAN_MS = 366 * DAY_MS;
/** Giờ Việt Nam: UTC+7 cố định (như tariff-bands.ts). */
const VN_OFFSET_MS = 7 * 3_600_000;
/** Số phiên xử lý giữa hai lần nhường event loop. */
export const REPLAY_BATCH = 250;

export type SkipReason = 'missing_timeline' | 'segments_inconsistent' | 'not_priceable';

export interface ReplayFilter {
  /** null = mọi trạm. */
  siteIds: string[] | null;
  /** Ngày Việt Nam 'YYYY-MM-DD', tính cả hai đầu. */
  from: string;
  to: string;
}

/** Một phiên đã quyết toán; mốc giờ là mili giây kể từ epoch. */
export interface SettledSessionRow {
  id: string;
  site_id: string;
  priced_clock: string | null;
  priced_ended_at: number | null;
  cp_started_at: number;
  cp_stopped_at: number | null;
  received_started_at: number;
  received_stopped_at: number | null;
  meter_start_wh: string;
  meter_stop_wh: string | null;
  energy_wh: string | null;
  charged_vnd: string;
  /** T259: ưu đãi gói + khuyến mãi đã trừ (VND). */
  discounts_vnd: string;
}

export interface SettledSegmentRow {
  session_id: string;
  segment_start: number;
  segment_end: number;
  energy_wh: string;
  amount_vnd: string;
  exact: string | null;
}

export interface Timeline {
  clock: 'cp' | 'cp_offset' | 'csms';
  start: number;
  end: number;
  offsetMs: number;
}

/** Mẫu công tơ đọc được quanh một biên mới (giờ tính giá đã cộng độ lệch). */
export interface BoundarySample {
  id: string;
  at: number;
  receivedAt: number;
  wh: number;
}

/** Một mảnh điện: khoảng giữa hai biên liên tiếp của ba bộ biên. */
interface Slice {
  start: number;
  end: number;
  draftBand: Band;
  draftPrice: bigint;
  evnPrice: bigint;
}

/** Một phần đã quyết toán, chờ cắt lại. */
interface PlannedPart {
  start: number;
  end: number;
  meterStart: bigint;
  meterStop: bigint;
  energy: bigint;
  /** Milli-VND đã chốt của phần (exact, dòng cũ = amount_vnd × 1000). */
  milli: bigint;
  slices: Slice[];
}

export interface PlannedSession {
  row: SettledSessionRow;
  timeline: Timeline;
  parts: PlannedPart[];
}

/** Bảng khung EVN theo cấp điện áp, dạng `WeeklyBand` (để dùng `windowsFromBands`). */
export function evnWeeklyBands(voltage: EvnVoltage): WeeklyBand[] {
  return evnBands(EVN_EV_CHARGING_PRICES.prices[voltage]).map((b, i) => ({ ...b, id: `evn${i}` }));
}

/** Bộ khung giá theo thứ làm `TariffSource` (không dùng bằng chứng biên), như `templateTariffSource`. */
export function bandsTariffSource(bands: readonly WeeklyBand[]): TariffSource {
  return {
    boundaryEvidence: false,
    windows: async (_c, start, end) => windowsFromBands(bands, start, end),
    receipt: async (_c, at) => {
      const w = windowAt(windowsFromBands(bands, at, at), at.getTime());
      return w ? { id: w.id, price: w.price } : undefined;
    },
  };
}

function windowAt(windows: readonly TariffWindow[], at: number): TariffWindow | undefined {
  return windows.find((w) => w.starts.getTime() <= at && w.ends.getTime() > at);
}

/** Cửa sổ giá giao với `[start, end]` (ms), như `windowsFromBands`. */
export type WindowsFn = (start: number, end: number) => TariffWindow[];

/**
 * `windowsFromBands` dựng một lần cho mỗi ngày Việt Nam rồi dùng lại. Cùng kết quả với
 * `windowsFromBands(bands, start, end)`: cùng điều kiện `starts <= end AND ends > start`, mỗi ngày đã
 * sắp theo (giờ bắt đầu, id) và không cửa sổ nào vắt qua nửa đêm, nên nối các ngày vẫn đúng thứ tự.
 */
export function dayWindows(bands: readonly WeeklyBand[]): WindowsFn {
  const days = new Map<number, TariffWindow[]>();
  const day = (n: number) => {
    let list = days.get(n);
    if (!list) {
      const midnight = n * DAY_MS - VN_OFFSET_MS;
      list = windowsFromBands(bands, new Date(midnight), new Date(midnight + DAY_MS - 1));
      days.set(n, list);
    }
    return list;
  };
  const vnDay = (ms: number) => Math.floor((ms + VN_OFFSET_MS) / DAY_MS);
  return (start, end) => {
    const result: TariffWindow[] = [];
    for (let n = vnDay(start); n <= vnDay(end); n++)
      for (const w of day(n))
        if (w.starts.getTime() <= end && w.ends.getTime() > start) result.push(w);
    return result;
  };
}

/** Khung nháp và khung EVN của một lần chạy. */
export interface ReplayBands {
  draft: WindowsFn;
  evn: WindowsFn;
  /** id khung nháp → loại khung. */
  draftBand: ReadonlyMap<string, Band>;
}

export function replayBands(draft: readonly WeeklyBand[], evn: readonly WeeklyBand[]): ReplayBands {
  return {
    draft: dayWindows(draft),
    evn: dayWindows(evn),
    draftBand: new Map(draft.map((b) => [b.id, b.band])),
  };
}

/**
 * Trục giờ tính giá từ số đã chốt. Phiên cũ thiếu `priced_clock`: khớp giờ trụ (độ lệch đầu = độ lệch
 * cuối) → cp / cp_offset; không thì khớp giờ CSMS (một phần, đúng hai mốc nhận) → csms; không thì null.
 */
export function resolveTimeline(
  row: SettledSessionRow,
  segments: readonly SettledSegmentRow[],
): Timeline | null {
  const cpStart = row.cp_started_at;
  const cpStop = row.cp_stopped_at ?? undefined;
  const fromCp = (end: number): Timeline | null => {
    if (cpStop === undefined) return null;
    const offsetMs = end - cpStop;
    return { clock: offsetMs ? 'cp_offset' : 'cp', start: cpStart + offsetMs, end, offsetMs };
  };
  let timeline: Timeline | null;
  if (row.priced_clock && row.priced_ended_at !== null) {
    const end = row.priced_ended_at;
    timeline =
      row.priced_clock === 'csms'
        ? { clock: 'csms', start: row.received_started_at, end, offsetMs: 0 }
        : row.priced_clock === 'cp' || row.priced_clock === 'cp_offset'
          ? fromCp(end)
          : null;
  } else {
    const first = segments[0];
    const last = segments.at(-1);
    if (!first || !last) return null;
    const s0 = first.segment_start;
    const e1 = last.segment_end;
    if (cpStop !== undefined && s0 - cpStart === e1 - cpStop) timeline = fromCp(e1);
    else if (
      segments.length === 1 &&
      s0 === row.received_started_at &&
      e1 === row.received_stopped_at
    )
      timeline = { clock: 'csms', start: s0, end: e1, offsetMs: 0 };
    else timeline = null;
  }
  if (
    !timeline ||
    !Number.isFinite(timeline.start) ||
    !Number.isFinite(timeline.end) ||
    timeline.end < timeline.start ||
    timeline.end - timeline.start > MAX_SPAN_MS
  )
    return null;
  return timeline;
}

/**
 * Dựng các phần cũ và mảnh của một phiên (hàm thuần). Trả lý do bỏ qua khi số đã chốt không dựng lại
 * được (trục giờ, phần cũ không liền / không phủ trục / tổng Wh lệch).
 */
export function planSession(
  row: SettledSessionRow,
  segments: readonly SettledSegmentRow[],
  bands: ReplayBands,
): PlannedSession | SkipReason {
  const timeline = resolveTimeline(row, segments);
  if (!timeline) return 'missing_timeline';
  if (row.meter_stop_wh === null || row.energy_wh === null || !segments.length)
    return 'segments_inconsistent';
  const meterStart = BigInt(row.meter_start_wh);
  const energy = BigInt(row.energy_wh);
  if (BigInt(row.meter_stop_wh) - meterStart !== energy) return 'segments_inconsistent';
  let cursor = timeline.start;
  let sum = 0n;
  for (const s of segments) {
    if (s.segment_start !== cursor) return 'segments_inconsistent';
    cursor = s.segment_end;
    sum += BigInt(s.energy_wh);
  }
  if (cursor !== timeline.end || sum !== energy) return 'segments_inconsistent';
  const band = (windows: WindowsFn, at: number) => {
    const w = windowAt(windows(at, at), at)!;
    return { id: w.id, price: BigInt(w.price) };
  };
  const draftById = bands.draftBand;
  const milliOf = (s: SettledSegmentRow) =>
    s.exact === null ? BigInt(s.amount_vnd) * 1000n : BigInt(s.exact);

  if (timeline.clock === 'csms') {
    // Giờ CSMS: một phần cũ (receiptSegment), một khung nháp và một khung EVN lúc bắt đầu.
    if (segments.length !== 1) return 'segments_inconsistent';
    const d = band(bands.draft, timeline.start);
    const e = band(bands.evn, timeline.start);
    return {
      row,
      timeline,
      parts: [
        {
          start: timeline.start,
          end: timeline.end,
          meterStart,
          meterStop: meterStart + energy,
          energy,
          milli: milliOf(segments[0]!),
          slices: [
            {
              start: timeline.start,
              end: timeline.end,
              draftBand: draftById.get(d.id)!,
              draftPrice: d.price,
              evnPrice: e.price,
            },
          ],
        },
      ],
    };
  }

  const draftWindows = bands.draft(timeline.start, timeline.end);
  const evnWindows = bands.evn(timeline.start, timeline.end);
  const cuts = new Set<number>();
  const inside = (t: number) => t > timeline.start && t < timeline.end;
  for (const w of [...draftWindows, ...evnWindows])
    for (const t of [w.starts.getTime(), w.ends.getTime()]) if (inside(t)) cuts.add(t);
  for (const s of segments) if (inside(s.segment_end)) cuts.add(s.segment_end);
  const points = [timeline.start, ...[...cuts].sort((a, b) => a - b), timeline.end];
  if (points.length === 2 && timeline.start === timeline.end) points.pop();
  const slices: Slice[] = [];
  for (let i = 0; i < Math.max(1, points.length - 1); i++) {
    const start = points[i]!;
    const end = points[i + 1] ?? start;
    const d = windowAt(draftWindows, start)!;
    const e = windowAt(evnWindows, start)!;
    slices.push({
      start,
      end,
      draftBand: draftById.get(d.id)!,
      draftPrice: BigInt(d.price),
      evnPrice: BigInt(e.price),
    });
  }
  const parts: PlannedPart[] = [];
  let wh = meterStart;
  let index = 0;
  for (const s of segments) {
    const start = s.segment_start;
    const end = s.segment_end;
    const own: Slice[] = [];
    while (index < slices.length && slices[index]!.start < end) own.push(slices[index++]!);
    // Phần cũ 0 giây (phiên 0 giây) giữ đúng một mảnh.
    if (!own.length && start === end && slices[index]) own.push(slices[index++]!);
    if (!own.length) return 'segments_inconsistent';
    const e = BigInt(s.energy_wh);
    parts.push({
      start,
      end,
      meterStart: wh,
      meterStop: wh + e,
      energy: e,
      milli: milliOf(s),
      slices: own,
    });
    wh += e;
  }
  if (index !== slices.length) return 'segments_inconsistent';
  return { row, timeline, parts };
}

/** Biên mới (giờ tính giá) nằm hẳn trong từng phần cũ: chỉ các biên này cần mẫu công tơ. */
export function boundaryRequests(plan: PlannedSession) {
  return plan.parts.flatMap((part, partIndex) =>
    part.slices.slice(0, -1).map((slice) => ({ partIndex, at: slice.end, part })),
  );
}

/**
 * Tính một phiên đã lên kế hoạch với các mẫu quanh biên (`samples` theo phần cũ). undefined khi
 * `splitByWindows` không cắt được.
 */
export function priceSession(
  plan: PlannedSession,
  samples: ReadonlyMap<number, BoundarySample[]>,
): ReplaySessionResult | undefined {
  const pieces: ReplayPiece[] = [];
  for (const [partIndex, part] of plan.parts.entries()) {
    const windows: TariffWindow[] = part.slices.map((slice, i) => ({
      id: String(i),
      price: slice.draftPrice.toString(),
      starts: new Date(slice.start),
      ends: new Date(slice.end),
    }));
    const inner = (samples.get(partIndex) ?? [])
      .filter((p) => p.at > part.start && p.at < part.end)
      .sort(
        (a, b) =>
          a.at - b.at || a.receivedAt - b.receivedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    const meterPoints: MeterPoint[] = [
      { at: part.start, wh: Number(part.meterStart) },
      ...inner.map((p) => ({ at: p.at, wh: p.wh })),
      { at: part.end, wh: Number(part.meterStop) },
    ];
    const split = splitByWindows({
      start: new Date(part.start),
      end: new Date(part.end),
      meterStartWh: part.meterStart,
      meterStopWh: part.meterStop,
      energyWh: part.energy,
      windows,
      boundaryEvidence: new Map(),
      meterPoints,
    });
    if (!split || split.segments.length !== part.slices.length) return undefined;
    // Chia milli đã chốt của phần cũ theo Wh luỹ kế: tổng các mảnh đúng bằng milli của phần.
    let cumulative = 0n;
    let given = 0n;
    for (const [i, seg] of split.segments.entries()) {
      const slice = part.slices[i]!;
      cumulative += seg.energy;
      const upTo =
        part.energy === 0n
          ? i === 0
            ? part.milli
            : given
          : (part.milli * cumulative) / part.energy;
      pieces.push({
        start: seg.start.getTime(),
        end: seg.end.getTime(),
        draftBand: slice.draftBand,
        energyWh: seg.energy,
        evnMilli: seg.energy * slice.evnPrice,
        draftMilli: seg.numerator,
        actualMilli: upTo - given,
        actualVnd: 0n,
        draftVnd: 0n,
      });
      given = upTo;
    }
  }
  const actualGross = grossOf(pieces.map((p) => ({ numerator: p.actualMilli })));
  const draftGross = grossOf(pieces.map((p) => ({ numerator: p.draftMilli })));
  const actual = allocateAmounts(
    pieces.map((p) => ({ numerator: p.actualMilli })),
    actualGross,
  );
  const draftParts = allocateAmounts(
    pieces.map((p) => ({ numerator: p.draftMilli })),
    draftGross,
  );
  return {
    sessionId: plan.row.id,
    siteId: plan.row.site_id,
    energyWh: BigInt(plan.row.energy_wh!),
    actualGrossVnd: actualGross,
    draftGrossVnd: draftGross,
    chargedVnd: BigInt(plan.row.charged_vnd),
    discountsVnd: BigInt(plan.row.discounts_vnd),
    pieces: pieces.map((p, i) => ({ ...p, actualVnd: actual[i]!, draftVnd: draftParts[i]! })),
  };
}

const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Mốc giờ → mili giây (float8, cắt phần dưới mili giây như `Date` của node-pg). */
const ms = (column: string) => `floor(extract(epoch FROM ${column}) * 1000)::float8`;

const SESSION_FILTER = `FROM charging_statements cs
  JOIN sessions s ON s.id=cs.session_id
  JOIN charge_points cp ON cp.id=s.charge_point_id
  WHERE ($1::bigint[] IS NULL OR cp.site_id = ANY($1::bigint[]))
    AND s.received_started_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
    AND s.received_started_at < (($3::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`;

/**
 * Câu đọc mẫu quanh biên: với mỗi biên (phiên, mốc t, khoảng mở (lo, hi) của phần cũ — giờ trụ), lấy
 * mẫu đầu tiên trùng t, mẫu cuối cùng trước t và mẫu đầu tiên sau t, theo thứ tự
 * `cp_timestamp, received_at` của `meterPoints`. So sánh ở độ chính xác mili giây như JS.
 */
export const BOUNDARY_SAMPLES_SQL = `SELECT b.i::int AS i, x.id::text AS id,
  ${ms('x.at')} AS at, ${ms('x.received_at')} AS received_at, x.wh::text AS wh
FROM unnest($1::bigint[], $2::timestamptz[], $3::timestamptz[], $4::timestamptz[])
  WITH ORDINALITY AS b(sid, t, lo, hi, i)
CROSS JOIN LATERAL (
  (SELECT id, cp_timestamp AS at, received_at, ${ENERGY_WH_SQL} AS wh FROM meter_values
    WHERE session_id=b.sid AND ${ENERGY_REGISTER_FILTER}
      AND cp_timestamp >= b.t AND cp_timestamp < b.t + interval '1 millisecond'
    ORDER BY cp_timestamp, received_at LIMIT 1)
  UNION ALL
  (SELECT id, cp_timestamp AS at, received_at, ${ENERGY_WH_SQL} AS wh FROM meter_values
    WHERE session_id=b.sid AND ${ENERGY_REGISTER_FILTER}
      AND cp_timestamp >= b.lo + interval '1 millisecond' AND cp_timestamp < b.t
    ORDER BY cp_timestamp DESC, received_at DESC LIMIT 1)
  UNION ALL
  (SELECT id, cp_timestamp AS at, received_at, ${ENERGY_WH_SQL} AS wh FROM meter_values
    WHERE session_id=b.sid AND ${ENERGY_REGISTER_FILTER}
      AND cp_timestamp >= b.t + interval '1 millisecond' AND cp_timestamp < b.hi
    ORDER BY cp_timestamp, received_at LIMIT 1)
) x`;

export interface ReplayResult {
  sessions: ReplaySessionResult[];
  skipped: Record<SkipReason, number>;
  /** Số biên mới đã đọc mẫu công tơ (đo tốc độ). */
  boundariesRead: number;
}

/**
 * Chạy lại các phiên đã quyết toán trong `filter` theo `draft` (đã qua `checkWeeklyBands`). Người gọi
 * mở transaction READ ONLY. Ba câu SQL (phiên, phần cũ, mẫu quanh biên) bất kể số phiên; phần tính
 * nhường event loop sau mỗi `batch` phiên.
 */
export async function replaySessions(
  c: PoolClient,
  filter: ReplayFilter,
  draft: readonly WeeklyBand[],
  voltage: EvnVoltage,
  batch = REPLAY_BATCH,
): Promise<ReplayResult> {
  const params = [filter.siteIds, filter.from, filter.to];
  const rows = (
    await c.query<SettledSessionRow>(
      `SELECT s.id::text AS id, cp.site_id::text AS site_id, s.priced_clock,
         ${ms('s.priced_ended_at')} AS priced_ended_at, ${ms('s.cp_started_at')} AS cp_started_at,
         ${ms('s.cp_stopped_at')} AS cp_stopped_at, ${ms('s.received_started_at')} AS received_started_at,
         ${ms('s.received_stopped_at')} AS received_stopped_at,
         s.meter_start_wh::text AS meter_start_wh, s.meter_stop_wh::text AS meter_stop_wh,
         s.energy_wh::text AS energy_wh, cs.amount_vnd::text AS charged_vnd,
         (cs.plan_discount_vnd+cs.promo_discount_vnd)::text AS discounts_vnd
       ${SESSION_FILTER}
       ORDER BY s.id`,
      params,
    )
  ).rows;
  const segmentRows = (
    await c.query<SettledSegmentRow>(
      `SELECT sts.session_id::text AS session_id, ${ms('sts.segment_start')} AS segment_start,
         ${ms('sts.segment_end')} AS segment_end,
         sts.energy_wh::text AS energy_wh, sts.amount_vnd::text AS amount_vnd,
         sts.exact_amount_milli_vnd::text AS exact
       FROM session_tariff_segments sts
       WHERE sts.session_id IN (SELECT s.id ${SESSION_FILTER})
       ORDER BY sts.session_id, sts.segment_start, sts.segment_end`,
      params,
    )
  ).rows;
  const segments = new Map<string, SettledSegmentRow[]>();
  for (const s of segmentRows) {
    const list = segments.get(s.session_id);
    if (list) list.push(s);
    else segments.set(s.session_id, [s]);
  }
  const bands = replayBands(draft, evnWeeklyBands(voltage));
  const skipped: Record<SkipReason, number> = {
    missing_timeline: 0,
    segments_inconsistent: 0,
    not_priceable: 0,
  };
  const plans: PlannedSession[] = [];
  // Biên cần mẫu: mảng song song cho câu LATERAL, và chỗ trả mẫu về (phiên, phần cũ).
  const sid: string[] = [];
  const at: string[] = [];
  const lo: string[] = [];
  const hi: string[] = [];
  const target: { plan: number; part: number; offsetMs: number }[] = [];
  for (const [i, row] of rows.entries()) {
    if (i % batch === batch - 1) await yieldLoop();
    const plan = planSession(row, segments.get(row.id) ?? [], bands);
    if (typeof plan === 'string') {
      skipped[plan] += 1;
      continue;
    }
    const offset = plan.timeline.offsetMs;
    for (const b of boundaryRequests(plan)) {
      sid.push(row.id);
      at.push(new Date(b.at - offset).toISOString());
      lo.push(new Date(b.part.start - offset).toISOString());
      hi.push(new Date(b.part.end - offset).toISOString());
      target.push({ plan: plans.length, part: b.partIndex, offsetMs: offset });
    }
    plans.push(plan);
  }
  const samples = plans.map(() => new Map<number, BoundarySample[]>());
  if (sid.length) {
    const found = await c.query<{
      i: number;
      id: string;
      at: number;
      received_at: number;
      wh: string;
    }>(BOUNDARY_SAMPLES_SQL, [sid, at, lo, hi]);
    for (const [n, r] of found.rows.entries()) {
      if (n % (batch * 8) === batch * 8 - 1) await yieldLoop();
      const t = target[r.i - 1]!;
      const byPart = samples[t.plan]!;
      const list = byPart.get(t.part) ?? [];
      // Một mẫu có thể là hàng xóm của hai biên: giữ một lần.
      if (!list.some((p) => p.id === r.id))
        list.push({
          id: r.id,
          at: r.at + t.offsetMs,
          receivedAt: r.received_at,
          wh: Number(r.wh),
        });
      byPart.set(t.part, list);
    }
  }
  const sessions: ReplaySessionResult[] = [];
  for (const [i, plan] of plans.entries()) {
    if (i % batch === batch - 1) await yieldLoop();
    const priced = priceSession(plan, samples[i]!);
    if (priced) sessions.push(priced);
    else skipped.not_priceable += 1;
  }
  return { sessions, skipped, boundariesRead: sid.length };
}
