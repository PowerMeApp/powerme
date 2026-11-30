/**
 * QA-17 — thông số trụ (danh mục `charge_point_models`) và mức phù hợp với xe của tài xế, gắn vào từng
 * súng trên `GET /stations` và `GET /connectors/by-code/{code}/{no}` (Driver API §5, §6).
 *
 * Phù hợp = cùng loại đầu nối (hai route trên đã chỉ trả súng cùng đầu nối với xe, nên `compatible`
 * luôn true ở đó) + công suất thực tế = min(súng, xe). App dùng `effective_kw` / `limited_by` để nói
 * "xe của bạn sạc tối đa X kW ở súng này" thay vì tự tính. Điện áp / dòng của trụ chỉ để hiển thị:
 * danh mục xe chưa có điện áp pin, nên CSMS không kết luận theo điện áp.
 */

/** SELECT-list (bảng `pm` = charge_point_models LEFT JOIN theo cp.model_id) → cột phẳng. */
export const CHARGER_MODEL_COLUMNS = `pm.code AS model_code,pm.vendor AS model_vendor,pm.series AS model_series,
  pm.min_voltage_v AS model_min_voltage_v,pm.max_voltage_v AS model_max_voltage_v,pm.max_current_a AS model_max_current_a`;

/** Biểu thức jsonb của `charger_model` từ các cột phẳng trên; NULL khi trụ không có model danh mục. */
export const CHARGER_MODEL_JSON = `CASE WHEN model_code IS NULL THEN NULL ELSE jsonb_build_object(
  'code',model_code,'vendor',model_vendor,'series',model_series,'min_voltage_v',model_min_voltage_v,
  'max_voltage_v',model_max_voltage_v,'max_current_a',model_max_current_a) END`;

export interface ChargerModel {
  code: string;
  vendor: string;
  series: string;
  min_voltage_v: number;
  max_voltage_v: number;
  max_current_a: number;
}

export interface VehicleFit {
  compatible: boolean;
  /** Công suất tối đa xe nhận được ở súng này (kW); null khi không biết công suất súng. */
  effective_kw: number | null;
  /** Bên giới hạn công suất: `vehicle` (xe nhận chậm hơn súng), `charger`, hoặc null khi bằng nhau / không rõ. */
  limited_by: 'vehicle' | 'charger' | null;
}

const positive = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
};

/** Súng `chargerKw` (max_power_kw, thiếu thì rated_power_kw của trụ) với xe nhận tối đa `vehicleKw`. */
export function vehicleFit(chargerKw: unknown, vehicleKw: unknown): VehicleFit {
  const charger = positive(chargerKw);
  const vehicle = positive(vehicleKw);
  if (charger === null) return { compatible: true, effective_kw: null, limited_by: null };
  if (vehicle === null || vehicle === charger)
    return { compatible: true, effective_kw: charger, limited_by: null };
  return vehicle < charger
    ? { compatible: true, effective_kw: vehicle, limited_by: 'vehicle' }
    : { compatible: true, effective_kw: charger, limited_by: 'charger' };
}

/**
 * QA-24: mức tin cậy thông số mẫu xe `m` (hàm SQL của migration 0037) — {level, reasons}. Một chỗ tính
 * cho danh sách mẫu xe, xe của tài xế và gợi ý trạm.
 */
export const SPEC_CONFIDENCE_SQL = `vehicle_spec_confidence(m.spec_source,m.battery_capacity_kwh,
  m.rated_range_km,m.max_dc_kw,m.connector_type)`;

/** QA-24: kết quả của `SPEC_CONFIDENCE_SQL`. */
export interface SpecConfidence {
  level: 'high' | 'medium' | 'low';
  /** source_third_party | source_estimate | source_unverified | missing_battery | missing_range | missing_dc_power */
  reasons: string[];
}
