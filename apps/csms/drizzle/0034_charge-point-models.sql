-- =============================================================================
-- PowerMe CSMS — migration 0034_charge-point-models (QA-17, UC-ADM-03 / UC-OPS-01 / FR-21)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0033. Schema Drizzle
-- (apps/csms/src/db/schema/stations.ts) phải khớp bảng và cột này.
--
-- Vì sao: trước bản này `charge_points.model` là chuỗi tự do ("D1-120") và operator khai tay loại súng
-- + kW lúc onboard (khai nhầm `type2` là trạm biến mất với xe CCS2). Danh mục model lấy từ tài liệu
-- nhà sản xuất (catalogue Ruihua 2026 trang 15 cho YJ-EU; manual D1 V1.1 mục 1.4 cho D1):
--   - admin đăng ký trụ bằng cách CHỌN model → rated_power_kw lấy từ danh mục;
--   - onboard tự sinh súng theo model (số súng, loại đầu nối, kW);
--   - BootNotification.chargePointModel được đối chiếu với model đã đăng ký;
--   - Driver API trả thông số trụ (điện áp, dòng) để app nói xe nào phù hợp.
--
-- Chỉ THÊM một bảng, một cột nullable (không viết lại bảng) và dữ liệu danh mục → một transaction.
-- Trụ cũ giữ `model_id` NULL (model tự do như trước), trừ trụ demo "D1-120" được gán RHDC120K-D1.
-- Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper test/helpers/apply-migrations.ts).
-- =============================================================================

BEGIN;

CREATE TABLE charge_point_models (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Mã model của nhà sản xuất, cũng là chuỗi trụ gửi trong BootNotification.chargePointModel.
  code varchar(20) NOT NULL,
  vendor varchar(20) NOT NULL,
  -- Dòng sản phẩm; simulator vẽ hình theo giá trị này.
  series varchar(10) NOT NULL,
  -- Tiền tố trong mã in trên trụ: PM-{display_prefix}-{tỉnh}-{nnnn}.
  display_prefix varchar(6) NOT NULL,
  rated_power_kw numeric(7, 2) NOT NULL,
  connector_type connector_type NOT NULL,
  connector_count smallint NOT NULL,
  min_voltage_v integer NOT NULL,
  max_voltage_v integer NOT NULL,
  max_current_a integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT charge_point_models_code_key UNIQUE (code),
  CONSTRAINT charge_point_models_code_check CHECK (code ~ '^[A-Za-z0-9._-]{2,20}$'),
  CONSTRAINT charge_point_models_display_prefix_check CHECK (display_prefix ~ '^[A-Z0-9]{1,6}$'),
  CONSTRAINT charge_point_models_rated_power_kw_check CHECK (rated_power_kw > 0),
  CONSTRAINT charge_point_models_connector_count_check CHECK (connector_count BETWEEN 1 AND 2),
  CONSTRAINT charge_point_models_voltage_check CHECK (min_voltage_v > 0 AND max_voltage_v > min_voltage_v),
  CONSTRAINT charge_point_models_max_current_a_check CHECK (max_current_a > 0)
);

COMMENT ON TABLE charge_point_models IS
  'QA-17: danh mục model trụ theo tài liệu nhà sản xuất; admin chọn khi đăng ký, onboard sinh súng theo model.';

ALTER TABLE charge_points ADD COLUMN model_id bigint REFERENCES charge_point_models (id);
CREATE INDEX charge_points_model_id_idx ON charge_points (model_id);

COMMENT ON COLUMN charge_points.model_id IS
  'QA-17: model trong danh mục; NULL = trụ khai model tự do (trước QA-17). Có model_id thì model = code.';

-- Catalogue Ruihua 2026 tr.15 (YJ-EU: 200–1000 V, 200 A mọi công suất) và manual D1 V1.1 mục 1.4
-- (D1: 150–1000 V; 200 A cho 60–120 kW, 250 A cho 160 kW). Cả hai dòng: 2 súng CCS2 dùng chung công
-- suất; mỗi súng tối đa bằng công suất định mức khi súng kia rảnh.
INSERT INTO charge_point_models (
  code, vendor, series, display_prefix, rated_power_kw, connector_type, connector_count,
  min_voltage_v, max_voltage_v, max_current_a
) VALUES
  ('RHDC60K-D1',     'Ruihua', 'D1',    'D1',  60, 'ccs2', 2, 150, 1000, 200),
  ('RHDC80K-D1',     'Ruihua', 'D1',    'D1',  80, 'ccs2', 2, 150, 1000, 200),
  ('RHDC120K-D1',    'Ruihua', 'D1',    'D1', 120, 'ccs2', 2, 150, 1000, 200),
  ('RHDC160K-D1',    'Ruihua', 'D1',    'D1', 160, 'ccs2', 2, 150, 1000, 250),
  ('RHDC60K-YJ-EU',  'Ruihua', 'YJ-EU', 'YJ',  60, 'ccs2', 2, 200, 1000, 200),
  ('RHDC80K-YJ-EU',  'Ruihua', 'YJ-EU', 'YJ',  80, 'ccs2', 2, 200, 1000, 200),
  ('RHDC120K-YJ-EU', 'Ruihua', 'YJ-EU', 'YJ', 120, 'ccs2', 2, 200, 1000, 200),
  ('RHDC160K-YJ-EU', 'Ruihua', 'YJ-EU', 'YJ', 160, 'ccs2', 2, 200, 1000, 200);

-- Trụ demo gốc (demo/seed.sql, RH24D1-00001) là D1 120 kW: gán vào danh mục, giữ chuỗi model cũ.
UPDATE charge_points
   SET model_id = (SELECT id FROM charge_point_models WHERE code = 'RHDC120K-D1'),
       updated_at = now()
 WHERE model = 'D1-120' AND model_id IS NULL;

COMMIT;
