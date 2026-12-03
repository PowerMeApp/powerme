/**
 * T234 — bảng giá mẫu cho Price Simulator (chỉ để so sánh, không dùng quyết toán).
 *
 * Dữ liệu ở `pricing-templates.json` (giá công khai, có link `source`, ghi rõ tham khảo / ước lượng).
 * Kiểm cấu trúc và độ phủ 24h ngay lúc nạp module: sai là CSMS không khởi động được và unit test đỏ,
 * không bao giờ lỗi lúc chạy route.
 *
 * Chốt T234: band của mẫu đặt theo GIỜ ĐỊA PHƯƠNG VIỆT NAM (`Asia/Ho_Chi_Minh`, UTC+7, không DST),
 * như thể trạm ở VN áp bảng giá đó — để giờ cao điểm so được trên cùng một phiên. `timezone` của
 * mẫu chỉ để hiển thị. Band vắt ngày (end ≤ start, vd. 22:00–06:00) chỉ được dùng với `days: "all"`
 * để không chồng ở chỗ chuyển giữa ngày thường và cuối tuần.
 */
import type { TariffWindow } from './charge-mode-policy.js';
import type { TariffSource } from './pricing-core.js';
import templatesJson from './pricing-templates.json';

export type TemplateDays = 'all' | 'weekday' | 'weekend';
export type TemplateRegion = 'VN' | 'CN' | 'US' | 'EU';

export interface TemplateBand {
  label: string;
  start: string;
  end: string;
  price_per_kwh_vnd: number;
  original?: string;
  days: TemplateDays;
}

export interface PricingTemplate {
  id: string;
  name: string;
  region: TemplateRegion;
  source: string;
  note?: string;
  timezone: string;
  per_minute_vnd?: number;
  bands: TemplateBand[];
}

export interface PricingFx {
  as_of: string;
  CNY: number;
  USD: number;
  EUR: number;
  note: string;
}

export interface PricingTemplateCatalog {
  fx: PricingFx;
  templates: PricingTemplate[];
}

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** Giờ Việt Nam: UTC+7 cố định. */
const VN_OFFSET_MS = 7 * 3_600_000;
const HHMM = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

const TEMPLATE_KEYS = new Set([
  'id',
  'name',
  'region',
  'source',
  'note',
  'timezone',
  'per_minute_vnd',
  'bands',
]);
const BAND_KEYS = new Set(['label', 'start', 'end', 'price_per_kwh_vnd', 'original', 'days']);
const FX_KEYS = ['as_of', 'CNY', 'USD', 'EUR', 'note'];

function fail(where: string, why: string): never {
  throw new Error(`pricing-templates: ${where}: ${why}`);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const isPositiveInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** "HH:MM" → phút trong ngày; "24:00" chỉ hợp lệ khi là `end`. */
function minutes(value: unknown, isEnd: boolean, where: string): number {
  if (isEnd && value === '24:00') return 1440;
  const m = typeof value === 'string' ? HHMM.exec(value) : null;
  if (!m) fail(where, `giờ không hợp lệ ${JSON.stringify(value)}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** [start, end) phút của band trong một ngày; band vắt ngày tách thành hai đoạn. */
function bandIntervals(band: TemplateBand): [number, number][] {
  const s = minutes(band.start, false, band.label);
  const e = minutes(band.end, true, band.label);
  return e > s
    ? [[s, e]]
    : [
        [s, 1440],
        [0, e],
      ];
}

const appliesTo = (band: TemplateBand, weekend: boolean) =>
  band.days === 'all' || band.days === (weekend ? 'weekend' : 'weekday');

function checkTemplate(raw: unknown, index: number): PricingTemplate {
  const where = `templates[${index}]`;
  if (!isObject(raw)) fail(where, 'không phải object');
  for (const key of Object.keys(raw)) if (!TEMPLATE_KEYS.has(key)) fail(where, `khoá lạ ${key}`);
  const t = raw as unknown as PricingTemplate;
  if (!isText(t.id) || !/^[a-z0-9-]{1,40}$/.test(t.id)) fail(where, 'id');
  for (const key of ['name', 'source', 'timezone'] as const)
    if (!isText(t[key])) fail(t.id, `thiếu ${key}`);
  if (!/^https:\/\//.test(t.source)) fail(t.id, 'source phải là link https');
  if (t.note !== undefined && !isText(t.note)) fail(t.id, 'note');
  if (!['VN', 'CN', 'US', 'EU'].includes(t.region)) fail(t.id, 'region');
  if (t.per_minute_vnd !== undefined && !isPositiveInt(t.per_minute_vnd))
    fail(t.id, 'per_minute_vnd phải là số nguyên dương');
  if (!Array.isArray(t.bands) || t.bands.length === 0 || t.bands.length > 48)
    fail(t.id, 'bands rỗng hoặc quá nhiều');
  t.bands.forEach((band, i) => {
    const at = `${t.id}.bands[${i}]`;
    if (!isObject(band)) fail(at, 'không phải object');
    for (const key of Object.keys(band)) if (!BAND_KEYS.has(key)) fail(at, `khoá lạ ${key}`);
    if (!isText(band.label)) fail(at, 'label');
    if (!isPositiveInt(band.price_per_kwh_vnd))
      fail(at, 'price_per_kwh_vnd phải là số nguyên dương');
    if (band.original !== undefined && !isText(band.original)) fail(at, 'original');
    if (!['all', 'weekday', 'weekend'].includes(band.days)) fail(at, 'days');
    const s = minutes(band.start, false, at);
    const e = minutes(band.end, true, at);
    if (e === s) fail(at, 'start = end');
    if (e < s && band.days !== 'all') fail(at, 'band vắt ngày chỉ dùng với days "all"');
  });
  // Mỗi loại ngày: các band áp dụng phủ kín [00:00, 24:00), không hở, không chồng.
  for (const weekend of [false, true]) {
    const parts = t.bands
      .filter((band) => appliesTo(band, weekend))
      .flatMap(bandIntervals)
      .sort((a, b) => a[0] - b[0]);
    let cursor = 0;
    for (const [s, e] of parts) {
      if (s < cursor)
        fail(t.id, `band chồng nhau lúc ${s} phút (${weekend ? 'cuối tuần' : 'ngày thường'})`);
      if (s > cursor)
        fail(t.id, `band hở lúc ${cursor} phút (${weekend ? 'cuối tuần' : 'ngày thường'})`);
      cursor = e;
    }
    if (cursor !== 1440)
      fail(t.id, `band hở lúc ${cursor} phút (${weekend ? 'cuối tuần' : 'ngày thường'})`);
  }
  return t;
}

/** Kiểm và trả danh mục; ném lỗi ngay khi dữ liệu sai. */
export function loadPricingTemplates(raw: unknown): PricingTemplateCatalog {
  if (!isObject(raw)) fail('gốc', 'không phải object');
  for (const key of Object.keys(raw))
    if (key !== 'fx' && key !== 'templates') fail('gốc', `khoá lạ ${key}`);
  const fx = raw['fx'];
  if (!isObject(fx) || Object.keys(fx).sort().join() !== [...FX_KEYS].sort().join())
    fail('fx', `phải có đúng ${FX_KEYS.join(', ')}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fx['as_of'])) || !isText(fx['note']))
    fail('fx', 'as_of / note');
  for (const cur of ['CNY', 'USD', 'EUR']) if (!isPositiveInt(fx[cur])) fail('fx', cur);
  const list = raw['templates'];
  if (!Array.isArray(list) || list.length === 0) fail('templates', 'rỗng');
  const templates = list.map(checkTemplate);
  const ids = new Set(templates.map((t) => t.id));
  if (ids.size !== templates.length) fail('templates', 'id trùng');
  return { fx: fx as unknown as PricingFx, templates };
}

/** Danh mục đã kiểm lúc nạp module (CSMS không khởi động nếu sai). */
export const PRICING_TEMPLATES: PricingTemplateCatalog = loadPricingTemplates(templatesJson);

export function findPricingTemplate(id: string): PricingTemplate | undefined {
  return PRICING_TEMPLATES.templates.find((t) => t.id === id);
}

/** Id cửa sổ của band thứ `index` — dùng để tra lại label / giá (`templateBand`). */
const windowId = (template: PricingTemplate, index: number) => `${template.id}#${index}`;

export function templateBand(template: PricingTemplate, id: string): TemplateBand | undefined {
  const m = /#(\d+)$/.exec(id);
  return m && id === windowId(template, Number(m[1])) ? template.bands[Number(m[1])] : undefined;
}

/** Số ngày VN (đếm từ epoch) chứa thời điểm `ms`. */
const vnDay = (ms: number) => Math.floor((ms + VN_OFFSET_MS) / DAY_MS);

/**
 * Cửa sổ giá của mẫu giao với `[start, end]`, đúng kiểu `TariffWindow` mà `splitByWindows` nhận, sắp
 * theo thời gian. Cùng điều kiện chọn như `ChargeSettlementService.tariffWindows`
 * (`starts <= end AND ends > start`). Sinh theo từng ngày VN, xét `days` theo ngày VN; band vắt ngày
 * thuộc ngày nó bắt đầu (bắt đầu từ ngày trước `start` để lấy phần vắt sang).
 */
export function windowsFromTemplate(
  template: PricingTemplate,
  start: Date,
  end: Date,
): TariffWindow[] {
  const from = start.getTime();
  const to = end.getTime();
  const result: TariffWindow[] = [];
  for (let day = vnDay(from) - 1; day <= vnDay(to); day++) {
    const midnight = day * DAY_MS - VN_OFFSET_MS;
    const weekday = new Date(day * DAY_MS).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    template.bands.forEach((band, index) => {
      if (!appliesTo(band, weekend)) return;
      const s = minutes(band.start, false, band.label);
      let e = minutes(band.end, true, band.label);
      if (e <= s) e += 1440;
      const starts = midnight + s * MINUTE_MS;
      const ends = midnight + e * MINUTE_MS;
      if (starts <= to && ends > from)
        result.push({
          id: windowId(template, index),
          price: String(band.price_per_kwh_vnd),
          starts: new Date(starts),
          ends: new Date(ends),
        });
    });
  }
  return result.sort((a, b) => a.starts.getTime() - b.starts.getTime());
}

/**
 * Mẫu làm `TariffSource`: không có bằng chứng biên (bằng chứng gắn với biên của trạm), số đo tại biên
 * nội suy từ chuỗi số đo của phiên. Giờ CSMS (T134): cả phiên một band — band có hiệu lực lúc bắt đầu.
 */
export function templateTariffSource(template: PricingTemplate): TariffSource {
  return {
    boundaryEvidence: false,
    windows: async (_c, start, end) => windowsFromTemplate(template, start, end),
    receipt: async (_c, at) => {
      const hits = windowsFromTemplate(template, at, at).filter(
        (w) => w.starts.getTime() <= at.getTime() && w.ends.getTime() > at.getTime(),
      );
      return hits.length === 1 ? { id: hits[0]!.id, price: hits[0]!.price } : undefined;
    },
  };
}
