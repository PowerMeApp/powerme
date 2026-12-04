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
  max_ac_kw?: number | null;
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
  max_ac_kw: number | null;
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

export interface VehicleModelPage<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}
export interface VehicleModelMapping {
  connector_type: ConnectorType;
  current: 'ac' | 'dc';
  max_kw: number | null;
}
export interface VehicleModelStats {
  sessions_total: number;
  measured_sessions: number;
  average_kwh: number | null;
  average_power_kw: number | null;
}
export interface VehicleModelSpecEvent {
  id: string;
  field: string;
  before_value: unknown;
  after_value: unknown;
  source: { type: SpecSource; url: string | null; note: string | null };
  actor_id: string | null;
  occurred_at: string;
}
export interface VehicleModelRelatedVehicle {
  vehicle_id: string;
  driver_id: string;
  plate_number: string;
  is_default: boolean;
  removed_at: string | null;
}
export interface VehicleModelCompatibleConnector {
  site_id: string;
  site_name: string;
  charge_point_id: string;
  display_code: string;
  connector_id: string;
  connector_no: number;
  connector_type: ConnectorType;
  status: string;
  max_power_kw: number | null;
  vehicle_max_kw: number | null;
}
