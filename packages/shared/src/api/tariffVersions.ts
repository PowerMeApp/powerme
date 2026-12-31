/**
 * T257 phần C (FR-24, BR-P65, BR-P69) — giá nháp của Admin, dưới /api/admin/v1/tariff-versions.
 * Giữ khớp `apps/csms/src/operator-api/admin-tariff-versions.ts` (CSMS không import gói này).
 *
 * Thứ tự gọi của màn hình: tạo nháp (POST) → sửa (PUT) → mô phỏng bằng Pricing Lab → công bố
 * (POST …/{id}/publish). Công bố lấy nội dung nháp ĐANG LƯU, không phải nội dung đang hiện trên màn.
 */
import type { PersonRef, TariffPeriod } from './pricing.js';

/** draft (sửa, xoá được) · published (đã công bố) · retired (bị thay trước khi bắt đầu). */
export type TariffVersionStatus = 'draft' | 'published' | 'retired';

/** Một phiên bản giá ở mọi trạng thái (GET/POST/PUT …/tariff-versions). */
export interface TariffVersion {
  id: string;
  operator_id: string;
  /** default = giá chung của đơn vị; site = giá riêng của một trạm. Không đổi sau khi tạo. */
  scope: 'default' | 'site';
  site_id: string | null;
  site_name: string | null;
  site_code: string | null;
  status: TariffVersionStatus;
  /** null khi còn nháp; số cấp lúc công bố (liền sau bản công bố cuối của phạm vi). */
  version_no: number | null;
  /** Nháp: ngày dự kiến áp dụng (có thể đã qua; chỉ chặn lúc công bố). */
  effective_from: string;
  periods: TariffPeriod[];
  created_by: PersonRef;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  published_by: PersonRef;
}

export interface TariffVersionPage {
  items: TariffVersion[];
  total: number;
  page: number;
  page_size: number;
}

/** GET …/tariff-versions: chỉ nháp, mới sửa trước. */
export interface TariffVersionQuery {
  operator_id?: string;
  site_id?: string;
  page?: number;
  page_size?: number;
}

export interface TariffVersionCreate {
  operator_id: string;
  /** Bỏ trống / null: giá chung của đơn vị. */
  site_id?: string | null;
  effective_from: string;
  /** Mỗi thứ phủ kín 00:00–24:00; giá 0…100 000 đ/kWh. */
  periods: TariffPeriod[];
}

/** PUT …/tariff-versions/{id}: thay cả hai. */
export interface TariffVersionUpdate {
  effective_from: string;
  periods: TariffPeriod[];
}

/**
 * POST …/tariff-versions/{id}/publish: luôn gửi JSON, tối thiểu `{}`. `effective_from` đổi ngày
 * ngay lúc công bố. Trả `TariffPlanDetail` của phiên bản vừa công bố.
 */
export interface TariffVersionPublish {
  effective_from?: string;
  /** Nháp đã kiểm tra trước khi công bố. Không khớp với DB dưới khóa → 409 tariff_draft_changed. */
  expected_draft?: TariffVersionUpdate;
}
