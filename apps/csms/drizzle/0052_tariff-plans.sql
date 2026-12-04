-- =============================================================================
-- PowerMe CSMS — migration 0052_tariff-plans (T210c: lịch sử biểu giá, người tạo khuyến mãi)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0050.
-- Schema Drizzle (apps/csms/src/db/schema/tariffs.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0052.md.
--
-- 1. Bảng tariff_plans: mỗi lần tạo giá mới (biểu giá chung: site_id NULL, Admin; giá riêng của một
--    trạm: Operator) là một dòng, không sửa, không xoá, không dùng lại — danh sách là lịch sử.
--    `periods` jsonb là các khung giờ như người dùng nhập; `effective_from` là ngày bắt đầu (00:00
--    giờ VN). Biểu giá sắp áp dụng bị thay bởi một biểu giá mới CÙNG ngày bắt đầu thì giữ lại với
--    `replaced_at` / `replaced_by` (dòng tariff_periods của nó bị xoá, tính tiền không bao giờ thấy).
-- 2. tariff_periods.plan_id: dòng giá trỏ về biểu giá sinh ra nó. Ngày kết thúc và trạng thái
--    (sắp áp dụng / đang dùng / đã kết thúc) suy từ các dòng này. Cách tính tiền (tariffScope,
--    quyết toán) không đổi.
-- 3. Backfill: mỗi nhóm (operator_id, site_id, effective_from) có sẵn thành một biểu giá; dòng cũ
--    trỏ về nó.
-- 4. promotions.created_by / updated_by / ended_by: người tạo, sửa lần cuối, kết thúc sớm (từ nay;
--    dòng cũ để NULL = "không rõ").
--
-- FK NO ACTION (C3), mỗi FK có index (A5). Cả file trong MỘT transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. Lịch sử biểu giá.
CREATE TABLE tariff_plans (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id    bigint NOT NULL REFERENCES operators (id) ON DELETE CASCADE,
  site_id        bigint REFERENCES sites (id),
  periods        jsonb NOT NULL,
  effective_from date NOT NULL,
  replaced_at    timestamptz,
  replaced_by    bigint REFERENCES tariff_plans (id),
  created_by     bigint REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tariff_plans_periods_check CHECK (
    jsonb_typeof(periods) = 'array' AND jsonb_array_length(periods) BETWEEN 1 AND 24
  ),
  CONSTRAINT tariff_plans_replaced_check CHECK (replaced_by IS NULL OR replaced_at IS NOT NULL)
);
COMMENT ON TABLE tariff_plans IS
  'T210c: lịch sử biểu giá, chỉ thêm. site_id NULL = biểu giá chung (Admin); có site_id = giá riêng của trạm (Operator). Không sửa, không xoá.';
COMMENT ON COLUMN tariff_plans.periods IS
  'Khung giờ như người dùng nhập: [{band, time_start, time_end, price_per_kwh_vnd}], phủ đủ 00:00–24:00 (kiểm ở API).';
COMMENT ON COLUMN tariff_plans.replaced_at IS
  'Bị thay trước khi bắt đầu (biểu giá mới cùng ngày bắt đầu, hoặc trạm chuyển về giá chung từ ngày đó). Không còn dòng tariff_periods.';

CREATE INDEX tariff_plans_scope_idx ON tariff_plans (operator_id, site_id, effective_from);
CREATE INDEX tariff_plans_site_id_idx ON tariff_plans (site_id);
CREATE INDEX tariff_plans_replaced_by_idx ON tariff_plans (replaced_by);
CREATE INDEX tariff_plans_created_by_idx ON tariff_plans (created_by);

-- 2. Dòng giá trỏ về biểu giá.
ALTER TABLE tariff_periods ADD COLUMN plan_id bigint REFERENCES tariff_plans (id);
CREATE INDEX tariff_periods_plan_id_idx ON tariff_periods (plan_id);
COMMENT ON COLUMN tariff_periods.plan_id IS
  'T210c: biểu giá sinh ra dòng này. NULL = ghi ngoài API (seed, SQL tay); API gom lại khi đọc.';

-- 3. Backfill từ các lịch có sẵn.
INSERT INTO tariff_plans (operator_id, site_id, periods, effective_from, created_at, updated_at)
SELECT operator_id, site_id,
       jsonb_agg(jsonb_build_object(
         'band', band::text,
         'time_start', to_char(time_start, 'HH24:MI'),
         'time_end', CASE WHEN time_end = '24:00:00' THEN '24:00' ELSE to_char(time_end, 'HH24:MI') END,
         'price_per_kwh_vnd', price_per_kwh_vnd
       ) ORDER BY time_start),
       effective_from, min(created_at), min(created_at)
FROM tariff_periods
GROUP BY operator_id, site_id, effective_from
ORDER BY operator_id, site_id NULLS FIRST, effective_from;

UPDATE tariff_periods tp SET plan_id = p.id, updated_at = now()
FROM tariff_plans p
WHERE p.operator_id = tp.operator_id AND p.site_id IS NOT DISTINCT FROM tp.site_id
  AND p.effective_from = tp.effective_from;

-- 4. Ai tạo / sửa / kết thúc khuyến mãi.
ALTER TABLE promotions
  ADD COLUMN created_by bigint REFERENCES users (id),
  ADD COLUMN updated_by bigint REFERENCES users (id),
  ADD COLUMN ended_by   bigint REFERENCES users (id);
CREATE INDEX promotions_created_by_idx ON promotions (created_by);
CREATE INDEX promotions_updated_by_idx ON promotions (updated_by);
CREATE INDEX promotions_ended_by_idx ON promotions (ended_by);
COMMENT ON COLUMN promotions.created_by IS 'T210c: người tạo (Admin). NULL = tạo trước 0052, không rõ.';
COMMENT ON COLUMN promotions.ended_by IS 'T210c: người bấm Kết thúc sớm. NULL = hết hạn tự nhiên hoặc trước 0052.';

COMMIT;
