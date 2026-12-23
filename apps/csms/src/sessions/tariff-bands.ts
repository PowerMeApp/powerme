/**
 * T253a — khung giá theo thứ trong tuần (BR-P66), hàm thuần (không đọc DB, không đọc giờ hệ thống).
 *
 * Khung EVN: cao điểm 17:30–22:30 thứ Hai đến thứ Bảy; thấp điểm 00:00–06:00 mọi ngày; còn lại bình
 * thường; Chủ nhật không có cao điểm. Admin được đặt thêm khung riêng, miễn mỗi thứ phủ kín 24 giờ.
 * Giờ là giờ Việt Nam (UTC+7 cố định), không phụ thuộc múi giờ của máy chạy. Không có khung vắt nửa
 * đêm: như DB, tách thành hai dòng. Ngày lễ, Tết tính như ngày thường (theo thứ của ngày đó).
 *
 * Chưa nối vào quyết toán (T253 phần B, C); `windowsFromBands` trả đúng `TariffWindow` mà
 * `splitByWindows` (pricing-core.ts) nhận.
 */
import type { TariffWindow } from './charge-mode-policy.js';
import type { TariffBand } from './tariff-preview.js';

/** 1 = thứ Hai … 7 = Chủ nhật, như EXTRACT(ISODOW). */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type Band = TariffBand;

export interface WeeklyBand {
  id: string;
  band: Band;
  /** 'HH:MM', giờ VN, tính cả mốc này. */
  timeStart: string;
  /** 'HH:MM' hoặc '24:00', không gồm mốc này. */
  timeEnd: string;
  days: readonly IsoWeekday[];
  pricePerKwhVnd: number;
}

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** Giờ Việt Nam: UTC+7 cố định. */
const VN_OFFSET_MS = 7 * 3_600_000;
const HHMM = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
const WEEKDAYS: readonly IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
const DAY_NAMES = ['', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy', 'Chủ nhật'];

function fail(why: string): never {
  throw new Error(`tariff-bands: ${why}`);
}

/** "HH:MM" → phút trong ngày; "24:00" chỉ hợp lệ khi là giờ kết thúc. */
function minuteOf(value: string, isEnd: boolean, where: string): number {
  if (isEnd && value === '24:00') return 1440;
  const m = typeof value === 'string' ? HHMM.exec(value) : null;
  if (!m) fail(`${where}: giờ không hợp lệ ${JSON.stringify(value)}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Năm khung EVN (BR-P66) với giá của từng loại khung. */
export function evnBands(prices: Record<Band, number>): Omit<WeeklyBand, 'id'>[] {
  const weekdays: IsoWeekday[] = [1, 2, 3, 4, 5, 6];
  return [
    {
      band: 'off_peak',
      timeStart: '00:00',
      timeEnd: '06:00',
      days: [...WEEKDAYS],
      pricePerKwhVnd: prices.off_peak,
    },
    {
      band: 'normal',
      timeStart: '06:00',
      timeEnd: '17:30',
      days: weekdays,
      pricePerKwhVnd: prices.normal,
    },
    {
      band: 'peak',
      timeStart: '17:30',
      timeEnd: '22:30',
      days: weekdays,
      pricePerKwhVnd: prices.peak,
    },
    {
      band: 'normal',
      timeStart: '22:30',
      timeEnd: '24:00',
      days: weekdays,
      pricePerKwhVnd: prices.normal,
    },
    {
      band: 'normal',
      timeStart: '06:00',
      timeEnd: '24:00',
      days: [7],
      pricePerKwhVnd: prices.normal,
    },
  ];
}

/** Ném lỗi khi khung sai; mỗi thứ 1–7 phải được phủ kín 00:00–24:00, không hở, không chồng. */
export function checkWeeklyBands(bands: readonly WeeklyBand[]): void {
  const ids = new Set<string>();
  const perDay = new Map<IsoWeekday, [number, number][]>(WEEKDAYS.map((d) => [d, []]));
  for (const b of bands) {
    const at = `khung ${JSON.stringify(b.id)}`;
    if (typeof b.id !== 'string' || b.id === '') fail('id rỗng');
    if (ids.has(b.id)) fail(`${at}: id trùng`);
    ids.add(b.id);
    if (!['off_peak', 'normal', 'peak'].includes(b.band)) fail(`${at}: loại khung không hợp lệ`);
    if (!Number.isSafeInteger(b.pricePerKwhVnd) || b.pricePerKwhVnd < 0)
      fail(`${at}: giá phải là số nguyên ≥ 0`);
    if (!Array.isArray(b.days) || b.days.length === 0) fail(`${at}: days rỗng`);
    if (new Set(b.days).size !== b.days.length) fail(`${at}: days trùng`);
    for (const d of b.days) if (!WEEKDAYS.includes(d)) fail(`${at}: thứ ${d} không hợp lệ (1–7)`);
    const s = minuteOf(b.timeStart, false, at);
    const e = minuteOf(b.timeEnd, true, at);
    if (e <= s)
      fail(`${at}: ${b.timeStart}–${b.timeEnd} vắt nửa đêm hoặc rỗng, tách thành hai khung`);
    for (const d of b.days) perDay.get(d)!.push([s, e]);
  }
  for (const d of WEEKDAYS) {
    const parts = perDay.get(d)!.sort((a, b) => a[0] - b[0]);
    let cursor = 0;
    for (const [s, e] of parts) {
      if (s < cursor) fail(`${DAY_NAMES[d]}: khung chồng nhau lúc ${hhmm(s)}`);
      if (s > cursor) fail(`${DAY_NAMES[d]}: hở từ ${hhmm(cursor)} đến ${hhmm(s)}`);
      cursor = e;
    }
    if (cursor !== 1440) fail(`${DAY_NAMES[d]}: hở từ ${hhmm(cursor)} đến 24:00`);
  }
}

/** Số ngày VN (đếm từ epoch) chứa thời điểm `ms`. */
const vnDay = (ms: number) => Math.floor((ms + VN_OFFSET_MS) / DAY_MS);

/**
 * Cửa sổ giá giao với `[start, end]`, sắp theo thời gian (rồi theo id), giá là chuỗi. Cùng điều kiện
 * chọn như `ChargeSettlementService.tariffWindows` (`starts <= end AND ends > start`). Sinh theo từng
 * ngày VN, xét thứ theo ngày VN.
 */
export function windowsFromBands(
  bands: readonly WeeklyBand[],
  start: Date,
  end: Date,
): TariffWindow[] {
  checkWeeklyBands(bands);
  const from = start.getTime();
  const to = end.getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to)) fail('thời điểm không hợp lệ');
  const result: TariffWindow[] = [];
  for (let day = vnDay(from); day <= vnDay(to); day++) {
    const midnight = day * DAY_MS - VN_OFFSET_MS;
    const weekday = (new Date(day * DAY_MS).getUTCDay() || 7) as IsoWeekday;
    for (const b of bands) {
      if (!b.days.includes(weekday)) continue;
      const starts = midnight + minuteOf(b.timeStart, false, b.id) * MINUTE_MS;
      const ends = midnight + minuteOf(b.timeEnd, true, b.id) * MINUTE_MS;
      if (starts <= to && ends > from)
        result.push({
          id: b.id,
          price: String(b.pricePerKwhVnd),
          starts: new Date(starts),
          ends: new Date(ends),
        });
    }
  }
  return result.sort(
    (a, b) => a.starts.getTime() - b.starts.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
