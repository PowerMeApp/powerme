-- =============================================================================
-- PowerMe CSMS — migration 0039_charge-point-model-connectors (T173, WF-05 phương án A)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0038. Schema Drizzle
-- (apps/csms/src/db/schema/stations.ts) phải khớp bảng và cột này.
--
-- Vì sao: Admin quản lý danh mục model trụ trên dashboard (màn "Model trụ": thêm, sửa, ẩn, nhập từ
-- file). Bảng 0034 chỉ lưu MỘT loại súng × số súng, nên không lưu được trụ hai súng khác loại
-- (vd. YJ-EUG: súng A CCS2 200 A + súng B GB/T 250 A). Bản này thêm:
--   - connectors  mảng súng [{no, type, max_current_a}], 1–2 phần tử; kích hoạt trụ sinh súng theo mảng;
--   - specs       thông số catalogue chỉ để hiển thị (IP, khối lượng, dây sạc, phiên bản OCPP…);
--   - is_active   false = ẩn khỏi ô chọn model khi đăng ký trụ; trụ đã đăng ký vẫn giữ model.
--
-- Các cột phẳng cũ (connector_type, connector_count, max_current_a) GIỮ NGUYÊN làm số tóm tắt: API ghi
-- lại mỗi lần lưu (loại súng 1, số súng, dòng lớn nhất). Driver API, gợi ý trạm, thời gian còn lại và
-- đối chiếu BootNotification vẫn đọc các cột này, không đổi.
--
-- Chỉ THÊM cột + backfill → một transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper test/helpers/apply-migrations.ts).
-- =============================================================================

BEGIN;

ALTER TABLE charge_point_models
  ADD COLUMN connectors jsonb,
  ADD COLUMN specs jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN is_active boolean NOT NULL DEFAULT true;

-- Backfill: mỗi model cũ có connector_count súng cùng loại, cùng dòng tối đa.
UPDATE charge_point_models m
   SET connectors = (
         SELECT jsonb_agg(
                  jsonb_build_object('no', g, 'type', m.connector_type::text, 'max_current_a', m.max_current_a)
                  ORDER BY g)
           FROM generate_series(1, m.connector_count) AS g),
       updated_at = now();

ALTER TABLE charge_point_models
  ALTER COLUMN connectors SET NOT NULL,
  ADD CONSTRAINT charge_point_models_connectors_check
    CHECK (jsonb_typeof(connectors) = 'array' AND jsonb_array_length(connectors) BETWEEN 1 AND 2),
  ADD CONSTRAINT charge_point_models_specs_check CHECK (jsonb_typeof(specs) = 'object');

COMMENT ON COLUMN charge_point_models.connectors IS
  'T173: súng theo thứ tự [{no, type: ccs2|chademo|gbt|type2, max_current_a}]; kích hoạt trụ sinh súng theo mảng này.';
COMMENT ON COLUMN charge_point_models.specs IS
  'T173: thông số catalogue chỉ để hiển thị (khoá → chuỗi), không dùng cho tính toán.';
COMMENT ON COLUMN charge_point_models.is_active IS
  'T173: false = ẩn khỏi danh sách chọn khi đăng ký trụ; trụ đã đăng ký giữ nguyên model.';

COMMIT;
