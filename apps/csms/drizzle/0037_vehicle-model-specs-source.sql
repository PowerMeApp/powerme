-- =============================================================================
-- PowerMe CSMS — migration 0037_vehicle-model-specs-source (QA-24)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0036. Schema Drizzle
-- (apps/csms/src/db/schema/sessions.ts) phải khớp.
--
-- Vì sao: app tài xế lọc cổng hợp xe và ước tính tầm đi, thời gian sạc, chi phí từ thông số mẫu
-- xe (pin, tầm đi, công suất DC tối đa). Tới 0036 các số này chỉ nạp từ seed, không ai biết lấy từ
-- đâu và Admin không sửa được. QA-24: Admin cập nhật thông số kèm NGUỒN tham khảo; backend tính
-- MỨC TIN CẬY từ nguồn + độ đủ dữ liệu; app hiện kết quả kèm mức tin cậy.
--
-- Cột mới của vehicle_models:
--   spec_source        manufacturer (hãng công bố) | third_party (báo, diễn đàn, trang so sánh)
--                      | estimate (ước lượng) | unverified (chưa xác minh — mặc định, mọi dòng có
--                      trước 0037: không bịa nguồn cho dữ liệu seed)
--   spec_source_url    link nguồn, https, ≤ 500 ký tự; bắt buộc khi manufacturer / third_party
--   spec_source_note   ghi chú ngắn (vd. "bản Plus, pin LFP"), ≤ 300 ký tự
--   specs_updated_at / specs_updated_by   lần Admin sửa thông số gần nhất (users.id)
--   is_active          false = không còn trong danh sách chọn xe; xe tài xế đã thêm vẫn giữ
--
-- Hàm vehicle_spec_confidence(...) → jsonb {level: high|medium|low, reasons: [...]}: điểm gốc theo
-- nguồn (manufacturer 2, third_party 1, còn lại 0), trừ 1 cho mỗi thông số lõi thiếu (pin, tầm đi,
-- công suất DC với xe không phải type2); ≥ 2 high, 1 medium, ≤ 0 low. Một chỗ tính cho Driver API
-- (danh sách mẫu xe, xe của tài xế, gợi ý trạm). IMMUTABLE, không đọc bảng.
--
-- Không đổi UNIQUE (brand, model_name): tài xế chọn thẳng một mẫu xe trong danh sách (không có cấp
-- hãng → mẫu → phiên bản); phiên bản nằm trong tên mẫu như trước ("VF 8 Plus").
--
-- Một transaction. Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper
-- test/helpers/apply-migrations.ts).
-- =============================================================================

BEGIN;

ALTER TABLE vehicle_models
  ADD COLUMN spec_source text NOT NULL DEFAULT 'unverified',
  ADD COLUMN spec_source_url text,
  ADD COLUMN spec_source_note text,
  ADD COLUMN specs_updated_at timestamptz,
  ADD COLUMN specs_updated_by bigint REFERENCES users(id),
  ADD COLUMN is_active boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT vehicle_models_spec_source_check
    CHECK (spec_source IN ('manufacturer', 'third_party', 'estimate', 'unverified')),
  ADD CONSTRAINT vehicle_models_spec_source_url_check
    CHECK (spec_source_url IS NULL
      OR (spec_source_url ~ '^https://[^[:space:]]+$' AND char_length(spec_source_url) <= 500)),
  ADD CONSTRAINT vehicle_models_spec_source_url_required_check
    CHECK (spec_source NOT IN ('manufacturer', 'third_party') OR spec_source_url IS NOT NULL),
  ADD CONSTRAINT vehicle_models_spec_source_note_check
    CHECK (spec_source_note IS NULL OR char_length(spec_source_note) BETWEEN 1 AND 300);

-- Mọi FK có index (ERD A5).
CREATE INDEX vehicle_models_specs_updated_by_idx ON vehicle_models (specs_updated_by);

CREATE FUNCTION vehicle_spec_confidence(
  src text, battery_kwh numeric, range_km integer, dc_kw numeric, conn connector_type
) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  WITH f AS (
    SELECT (battery_kwh IS NULL OR battery_kwh <= 0) AS no_battery,
           (range_km IS NULL OR range_km <= 0) AS no_range,
           (conn <> 'type2' AND (dc_kw IS NULL OR dc_kw <= 0)) AS no_dc
  ), s AS (
    SELECT f.*,
      (CASE src WHEN 'manufacturer' THEN 2 WHEN 'third_party' THEN 1 ELSE 0 END)
        - no_battery::int - no_range::int - no_dc::int AS score
    FROM f
  )
  SELECT jsonb_build_object(
    'level', CASE WHEN score >= 2 THEN 'high' WHEN score = 1 THEN 'medium' ELSE 'low' END,
    'reasons', to_jsonb(array_remove(ARRAY[
      CASE src WHEN 'third_party' THEN 'source_third_party' WHEN 'estimate' THEN 'source_estimate'
               WHEN 'unverified' THEN 'source_unverified' END,
      CASE WHEN no_battery THEN 'missing_battery' END,
      CASE WHEN no_range THEN 'missing_range' END,
      CASE WHEN no_dc THEN 'missing_dc_power' END
    ], NULL)))
  FROM s
$$;

COMMIT;
