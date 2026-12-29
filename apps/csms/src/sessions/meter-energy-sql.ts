/**
 * T257 — điều kiện chọn mẫu điện năng tích luỹ trong `meter_values`, dùng chung cho quyết toán
 * (`ChargeSettlementService.meterPoints`) và Pricing Lab (`pricing-replay.ts`), để hai nơi luôn đọc
 * cùng một chuỗi số đo. Chỉ là mảnh SQL, không nhận tham số người dùng.
 */

/** Chỉ thanh ghi điện năng nhập, tổng các pha, đơn vị Wh / kWh (hoặc không ghi đơn vị). */
export const ENERGY_REGISTER_FILTER =
  "measurand='Energy.Active.Import.Register'\n         AND phase IS NULL AND (unit IN ('Wh','kWh') OR unit IS NULL)";

/** Giá trị đổi về Wh. */
export const ENERGY_WH_SQL = "CASE WHEN unit='kWh' THEN value*1000 ELSE value END";
