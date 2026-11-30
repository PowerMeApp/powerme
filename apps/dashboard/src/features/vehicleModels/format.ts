/** QA-24 labels of the vehicle model catalog (admin) and Vietnamese text for its errors. */
import type {
  ConnectorType,
  SpecConfidence,
  SpecConfidenceReason,
  SpecSource,
} from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';

export const CONNECTOR_LABEL: Record<ConnectorType, string> = {
  ccs2: 'CCS2',
  chademo: 'CHAdeMO',
  gbt: 'GB/T',
  type2: 'Loại 2 (châu Âu)',
};

export const SOURCE_LABEL: Record<SpecSource, string> = {
  manufacturer: 'Hãng công bố',
  third_party: 'Bên thứ ba',
  estimate: 'Ước lượng',
  unverified: 'Chưa xác minh',
};

/** Sources that must come with an https link (same rule as the CSMS). */
export const SOURCE_NEEDS_URL: ReadonlySet<SpecSource> = new Set(['manufacturer', 'third_party']);

/** [label, tone] of each confidence level. */
export const CONFIDENCE: Record<SpecConfidence['level'], readonly [string, string]> = {
  high: ['Cao', 'ok'],
  medium: ['Trung bình', 'warn'],
  low: ['Thấp', 'muted'],
};

export const REASON_LABEL: Record<SpecConfidenceReason, string> = {
  source_third_party: 'Nguồn bên thứ ba',
  source_estimate: 'Chỉ là ước lượng',
  source_unverified: 'Chưa xác minh nguồn',
  missing_battery: 'Thiếu dung lượng pin',
  missing_range: 'Thiếu tầm đi',
  missing_dc_power: 'Thiếu công suất DC',
};

export const confidenceTitle = (c: SpecConfidence) =>
  c.reasons.length
    ? c.reasons.map((r) => REASON_LABEL[r] ?? r).join(', ')
    : 'Hãng công bố, đủ thông số';

/** Vietnamese text for each refusal of the vehicle model routes; never the raw code. */
export function vehicleModelError(err: unknown): string {
  switch ((err as Partial<ApiError> | undefined)?.code) {
    case 'source_url_required':
      return 'Nguồn hãng công bố hoặc bên thứ ba cần link nguồn (https)';
    case 'vehicle_model_exists':
      return 'Đã có mẫu xe cùng hãng và tên';
    case 'vehicle_model_not_found':
      return 'Không tìm thấy mẫu xe';
    case 'invalid_input':
      return 'Dữ liệu không hợp lệ, kiểm tra lại các trường';
  }
  return errorMessage(err);
}
