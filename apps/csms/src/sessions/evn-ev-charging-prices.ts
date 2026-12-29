/**
 * T257 — giá điện EVN bán cho trạm sạc xe điện, dùng làm giá vốn điện của Pricing Lab (BR-P77).
 * Đơn vị đ/kWh, CHƯA gồm VAT. Khung giờ theo BR-P66 (`evnBands` ở tariff-bands.ts): thấp điểm
 * 00:00–06:00 mọi ngày, cao điểm 17:30–22:30 thứ Hai đến thứ Bảy, còn lại bình thường.
 *
 * Giá đổi thì thêm bản mới ở đây (và sửa test TC-F19-*), không đọc biến môi trường. Pricing Lab áp
 * giá hiện hành cho cả khoảng ngày được chọn (ghi trong `notes` của kết quả).
 */
import type { TariffBand } from './tariff-preview.js';

export type EvnVoltage = 'low' | 'medium';

export interface EvnEvChargingPrices {
  /** Ngày bắt đầu hiệu lực, giờ Việt Nam. */
  effective_from: string;
  basis: string;
  source_url: string;
  /** Ngày nhóm đối chiếu nguồn. */
  checked_at: string;
  vat_included: false;
  /** `low` = cấp điện áp tới 1 kV, `medium` = trên 1 kV. */
  prices: Record<EvnVoltage, Record<TariffBand, number>>;
}

export const EVN_EV_CHARGING_PRICES: EvnEvChargingPrices = {
  effective_from: '2026-11-01',
  basis: 'QĐ 2892/QĐ-BCT',
  source_url:
    'https://dantri.com.vn/kinh-doanh/gia-dien-rieng-cho-tram-sac-xe-dien-cao-nhat-hon-4200-dongkwh-20261105075403623.htm',
  checked_at: '2026-12-23',
  vat_included: false,
  prices: {
    low: { off_peak: 1620, normal: 2700, peak: 4212 },
    medium: { off_peak: 1534, normal: 2549, peak: 3758 },
  },
};
