/** Screen 24: labels, pills and error text (FE-06, T210c named plans). */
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

// ---- T210c: named tariff plans ----------------------------------------------------------------

export const PLAN_STATE: Record<TariffPlanState, [string, string]> = {
  in_use: ['Đang dùng', 'ok'],
  upcoming: ['Sắp áp dụng', 'gold'],
  draft: ['Nháp', 'muted'],
  ended: ['Đã kết thúc', 'muted'],
};

/** dd/mm/yyyy from YYYY-MM-DD. */
export const dayLabel = (ymd: string) => ymd.split('-').reverse().join('/');

/** "01/12/2026 – nay", "từ 05/12/2026", "—" for a draft. */
export function effectiveText(p: Pick<TariffPlan, 'effective_from' | 'effective_to'>) {
  if (!p.effective_from) return '—';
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
    case 'tariff_plan_name_taken':
      return 'Tên biểu giá đã được dùng trong phạm vi này';
    case 'tariff_plan_locked':
      return 'Biểu giá đã được dùng để tính tiền nên không sửa được khung giờ. Hãy nhân bản thành biểu giá mới';
    case 'tariff_plan_in_use':
      return 'Biểu giá đã được dùng để tính tiền nên không xoá được';
    case 'no_default_tariff':
      return 'Công ty chưa có giá chung vào ngày đó, trạm chưa thể dùng giá chung';
    case 'forbidden':
      return 'Bạn không có quyền thay đổi mục này';
    case 'tariff_gap_or_overlap':
      return 'Các khung giờ phải phủ kín 00:00–24:00 và không chồng nhau';
    case 'effective_from_in_past':
      return 'Ngày áp dụng không được ở quá khứ';
    case 'schedule_in_use':
      return 'Biểu giá bắt đầu hôm nay đã có phiên sạc dùng, hãy chọn từ ngày mai';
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
