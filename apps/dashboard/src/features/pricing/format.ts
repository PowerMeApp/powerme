/** Screen 24: labels, pills and error text (FE-06, T210c price history). */
import type {
  PersonRef,
  Promotion,
  TariffBand,
  TariffPlan,
  TariffPlanState,
} from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';

export const BAND: Record<TariffBand, [string, string]> = {
  peak: ['Cao điểm', 'major'],
  normal: ['Bình thường', ''],
  off_peak: ['Thấp điểm', 'muted'],
};

export const vnd = (n: number) => `${n.toLocaleString('vi-VN')} ₫`;

export type PromotionState = 'running' | 'upcoming' | 'ended';

export const PROMOTION_STATE: Record<PromotionState, [string, string]> = {
  running: ['Đang chạy', ''],
  upcoming: ['Sắp chạy', 'muted'],
  ended: ['Đã kết thúc', 'muted'],
};

export function promotionState(p: Promotion, now = Date.now()): PromotionState {
  if (p.active) return 'running';
  return new Date(p.valid_from).getTime() > now ? 'upcoming' : 'ended';
}

/** Đang chạy / Sắp chạy / Đã kết thúc. */
export const promotionStatus = (p: Promotion, now = Date.now()): [string, string] =>
  PROMOTION_STATE[promotionState(p, now)];

/** "10%" or "20.000 ₫". */
export const discountText = (p: Pick<Promotion, 'discount_type' | 'discount_value'>) =>
  p.discount_type === 'percent' ? `${p.discount_value}%` : vnd(p.discount_value);

export const promotionEnded = (p: Promotion, now = Date.now()) =>
  new Date(p.valid_to).getTime() <= now;

/** ISO → value of <input type="datetime-local"> in the browser's time zone. */
export function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---- T210c: price history ----------------------------------------------------------------------

export const PLAN_STATE: Record<TariffPlanState, [string, string]> = {
  in_use: ['Đang dùng', 'ok'],
  upcoming: ['Sắp áp dụng', 'gold'],
  ended: ['Đã kết thúc', 'muted'],
  replaced: ['Đã bị thay thế', 'muted'],
};

/** "#12": how a price is named in lists and links. */
export const planCode = (p: Pick<TariffPlan, 'id'>) => `#${p.id}`;

/** "Biểu giá #12". */
export const planTitle = (p: Pick<TariffPlan, 'id'>) => `Biểu giá ${planCode(p)}`;

/** dd/mm/yyyy from YYYY-MM-DD. */
export const dayLabel = (ymd: string) => ymd.split('-').reverse().join('/');

/** "01/12/2026 – 04/12/2026", "từ 05/12/2026". */
export function effectiveText(p: Pick<TariffPlan, 'effective_from' | 'effective_to'>) {
  return p.effective_to
    ? `${dayLabel(p.effective_from)} – ${dayLabel(p.effective_to)}`
    : `từ ${dayLabel(p.effective_from)}`;
}

/** "Giá chung" or the site's code and name. */
export const planScope = (p: Pick<TariffPlan, 'site_id' | 'site_code' | 'site_name'>) =>
  p.site_id ? `${p.site_code ?? ''} · ${p.site_name ?? ''}` : 'Giá chung công ty';

/** "2.800 – 5.500 ₫/kWh". */
export const priceRange = (p: Pick<TariffPlan, 'min_price_vnd' | 'max_price_vnd'>) =>
  p.min_price_vnd === p.max_price_vnd
    ? `${vnd(p.min_price_vnd)}/kWh`
    : `${p.min_price_vnd.toLocaleString('vi-VN')} – ${vnd(p.max_price_vnd)}/kWh`;

/** A person on a record; records made before migration 0051 have none. */
export const personName = (p: PersonRef | undefined) => p?.full_name ?? 'Không rõ';

/** YYYY-MM-DD in the browser's (Vietnam) calendar, `offsetDays` from today. */
export function localDate(offsetDays: number) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function pricingError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'no_default_tariff':
      return 'Công ty chưa có giá chung vào ngày đó, trạm chưa thể dùng giá chung';
    case 'forbidden':
      return 'Bạn không có quyền tạo giá này';
    case 'tariff_gap_or_overlap':
      return 'Các khung giờ phải phủ kín 00:00–24:00 và không chồng nhau';
    case 'effective_from_in_past':
      return 'Ngày áp dụng không được ở quá khứ';
    case 'schedule_in_use':
      return 'Biểu giá bắt đầu ngày đó đã có phiên sạc dùng nên không thay được, hãy chọn ngày khác';
    case 'promotion_code_taken':
      return 'Mã khuyến mãi đã được dùng';
    case 'promotion_expired':
      return 'Khuyến mãi đã kết thúc, danh sách đã được làm mới';
    case 'not_found':
      return 'Không tìm thấy mục này';
    case 'operator_not_found':
      return 'Không tìm thấy đơn vị vận hành';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ';
  }
  return errorMessage(err);
}

// ---- T257: weekdays of a band (TariffPeriod.days, ISO 1 = Monday … 7 = Sunday) -----------------

export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** Short names in tables: T2 … T7, CN. */
export const DAY_SHORT = ['', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;
/** Full names in messages. */
export const DAY_LONG = [
  '',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
  'Chủ nhật',
] as const;

/** Left out, or all seven days: the band applies every day. */
export const everyDay = (days: readonly number[] | undefined) =>
  !days || ALL_DAYS.every((d) => days.includes(d));

/** "Cả tuần", "T2–T7", "CN", "T2, T4", "T7, CN": runs of three days or more are written a–b. */
export function daysLabel(days: readonly number[] | undefined) {
  if (everyDay(days)) return 'Cả tuần';
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j += 1;
    if (j - i >= 2) parts.push(`${DAY_SHORT[sorted[i]!]}–${DAY_SHORT[sorted[j]!]}`);
    else for (let k = i; k <= j; k += 1) parts.push(DAY_SHORT[sorted[k]!]!);
    i = j + 1;
  }
  return parts.join(', ');
}

/**
 * ISO weekday and minutes since midnight in Vietnam (UTC+7, no daylight saving) at `at`, whatever
 * time zone the viewing machine is set to.
 */
export function vnClock(at: Date) {
  const d = new Date(at.getTime() + 7 * 3_600_000);
  return { weekday: d.getUTCDay() || 7, minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** YYYY-MM-DD in Vietnam, `offsetDays` from today (not the browser's calendar). */
export function vnDate(offsetDays = 0, now = Date.now()) {
  return new Date(now + 7 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
}
