-- =============================================================================
-- PowerMe CSMS — migration 0035_session-ev-charging-needs (QA-18, ADR-0022)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0034. Schema Drizzle
-- (apps/csms/src/db/schema/sessions.ts) phải khớp bảng này.
--
-- Vì sao: trụ DC CCS2 nhận thông số pin xe qua DIN 70121 / ISO 15118-2 (điện áp / dòng / công suất tối
-- đa, dung lượng, SoC, FullSOC / BulkSOC) nhưng OCPP 1.6J chỉ có measurand SoC. Trụ (simulator PowerMe)
-- gửi các thông số này bằng DataTransfer vendorId `vn.powerme.evinfo`, messageId
-- `NotifyEVChargingNeeds`, data theo DCChargingParameters của OCPP 2.0.1 (ADR-0022). CSMS lưu một dòng
-- mỗi phiên (bản tin sau ghi đè bản trước) để Driver API tính "xe nhận tối đa bao nhiêu kW ở trụ này"
-- và thời gian ước tính tới 80 % / đầy.
--
-- Chỉ THÊM một bảng → một transaction. Không đụng bảng nào khác.
-- Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper test/helpers/apply-migrations.ts).
-- =============================================================================

BEGIN;

CREATE TABLE session_ev_charging_needs (
  session_id bigint PRIMARY KEY REFERENCES sessions (id),
  -- Bắt buộc trong ISO 15118-2 / DIN 70121 (và trong DCChargingParameters của OCPP 2.0.1).
  ev_max_voltage_v integer NOT NULL,
  ev_max_current_a integer NOT NULL,
  -- Tuỳ chọn: xe không gửi thì NULL.
  ev_max_power_w integer,
  ev_energy_capacity_wh integer,
  energy_amount_wh integer,
  state_of_charge smallint,
  full_soc smallint,
  bulk_soc smallint,
  -- Đồng hồ trụ trong payload (nếu có) và đồng hồ CSMS lúc nhận.
  cp_timestamp timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_ev_charging_needs_max_check
    CHECK (ev_max_voltage_v BETWEEN 1 AND 1500 AND ev_max_current_a BETWEEN 1 AND 1000),
  CONSTRAINT session_ev_charging_needs_power_check
    CHECK (ev_max_power_w IS NULL OR ev_max_power_w BETWEEN 1 AND 1000000),
  CONSTRAINT session_ev_charging_needs_energy_check
    CHECK ((ev_energy_capacity_wh IS NULL OR ev_energy_capacity_wh BETWEEN 1 AND 500000)
       AND (energy_amount_wh IS NULL OR energy_amount_wh BETWEEN 0 AND 500000)),
  CONSTRAINT session_ev_charging_needs_soc_check
    CHECK ((state_of_charge IS NULL OR state_of_charge BETWEEN 0 AND 100)
       AND (full_soc IS NULL OR full_soc BETWEEN 0 AND 100)
       AND (bulk_soc IS NULL OR bulk_soc BETWEEN 0 AND 100))
);

COMMENT ON TABLE session_ev_charging_needs IS
  'QA-18 / ADR-0022: thông số pin xe trụ DC báo qua DataTransfer vn.powerme.evinfo/NotifyEVChargingNeeds; một dòng mỗi phiên, bản tin sau ghi đè.';

COMMIT;
