/**
 * QA-24 — danh mục mẫu xe và nguồn thông số (Admin):
 *   GET   /api/admin/v1/vehicle-models        → { items: AdminVehicleModel[] }
 *   POST  /api/admin/v1/vehicle-models        VehicleModelInput (đủ trường bắt buộc) → 201
 *   PATCH /api/admin/v1/vehicle-models/{id}   Partial<VehicleModelInput> → 200
 */
import type { ConnectorType } from './onboarding.js';

/** manufacturer = hãng công bố; third_party = báo / diễn đàn / trang so sánh. */
export type SpecSource = 'manufacturer' | 'third_party' | 'estimate' | 'unverified';

export type SpecConfidenceReason =
  | 'source_third_party'
  | 'source_estimate'
  | 'source_unverified'
  | 'missing_battery'
  | 'missing_range'
  | 'missing_dc_power';

/** Tính ở CSMS (hàm SQL `vehicle_spec_confidence`, migration 0037). */
export interface SpecConfidence {
  level: 'high' | 'medium' | 'low';
  reasons: SpecConfidenceReason[];
}

export interface VehicleModelInput {
  brand: string;
  model_name: string;
  connector_type: ConnectorType;
  battery_capacity_kwh?: number | null;
  rated_range_km?: number | null;
  max_dc_kw?: number | null;
  is_vinfast?: boolean;
  spec_source: SpecSource;
  /** https; bắt buộc khi manufacturer / third_party. */
  spec_source_url?: string | null;
  spec_source_note?: string | null;
  /** false = ẩn khỏi danh sách chọn xe (xe đã thêm vẫn giữ). */
  is_active?: boolean;
}

export interface AdminVehicleModel {
  vehicle_model_id: string;
  brand: string;
  model_name: string;
  connector_type: ConnectorType;
  battery_capacity_kwh: number | null;
  rated_range_km: number | null;
  max_dc_kw: number | null;
  is_vinfast: boolean;
  is_active: boolean;
  spec_source: SpecSource;
  spec_source_url: string | null;
  spec_source_note: string | null;
  specs_updated_at: string | null;
  specs_updated_by_name: string | null;
  /** Số xe tài xế đang dùng mẫu này. */
  vehicles_in_use: number;
  spec_confidence: SpecConfidence;
}
