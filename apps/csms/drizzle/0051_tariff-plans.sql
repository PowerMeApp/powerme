-- =============================================================================
-- PowerMe CSMS — migration 0051_tariff-plans (T210c: biểu giá có tên, người tạo khuyến mãi)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0050.
-- Schema Drizzle (apps/csms/src/db/schema/tariffs.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0051.md.
--
-- 1. Bảng tariff_plans: một biểu giá có tên, của biểu giá chung (site_id NULL, Admin) hoặc của một
--    trạm (Operator). `periods` jsonb là các khung giờ như người dùng nhập. Biểu giá chưa áp dụng
--    (nháp) KHÔNG có dòng tariff_periods nào, nên tính tiền không thấy nó.
-- 2. tariff_periods.plan_id: dòng giá được sinh khi "đặt làm đang dùng" trỏ về biểu giá. Một biểu
--    giá có thể được áp dụng nhiều lần (mỗi lần một effective_from). Ngày hiệu lực và trạng thái
--    (nháp / sắp áp dụng / đang dùng / đã kết thúc) suy ra từ các dòng này, không lưu hai lần.
--    Cách tính tiền (tariffScope, quyết toán) không đổi.
-- 3. Backfill: mỗi nhóm (operator_id, site_id, effective_from) có sẵn thành một biểu giá
--    "Biểu giá chung từ dd/mm/yyyy" / "Biểu giá <mã trạm> từ dd/mm/yyyy"; dòng cũ trỏ về nó.
-- 4. promotions.created_by / updated_by / ended_by: người tạo, sửa lần cuối, kết thúc sớm (từ nay;
--    dòng cũ để NULL = "không rõ").
--
-- FK NO ACTION (C3), mỗi FK có index (A5). Cả file trong MỘT transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. Biểu giá có tên.
CREATE TABLE tariff_plans (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id bigint NOT NULL REFERENCES operators (id) ON DELETE CASCADE,
  site_id     bigint REFERENCES sites (id),
  name        varchar(80) NOT NULL,
  periods     jsonb NOT NULL,
  created_by  bigint REFERENCES users (id),
  updated_by  bigint REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tariff_plans_name_check CHECK (btrim(name) = name AND length(name) BETWEEN 1 AND 80),
  CONSTRAINT tariff_plans_periods_check CHECK (
    jsonb_typeof(periods) = 'array' AND jsonb_array_length(periods) BETWEEN 1 AND 24
  )
);
COMMENT ON TABLE tariff_plans IS
  'T210c: biểu giá có tên. site_id NULL = biểu giá chung của Operator (Admin đặt); có site_id = giá riêng của trạm (Operator đặt). Nháp = chưa có dòng tariff_periods.';
COMMENT ON COLUMN tariff_plans.periods IS
  'Khung giờ như người dùng nhập: [{band, time_start, time_end, price_per_kwh_vnd}], phủ đủ 00:00–24:00 (kiểm ở API).';

-- Tên không trùng trong cùng một phạm vi (biểu giá chung hoặc một trạm), không phân biệt hoa thường.
CREATE UNIQUE INDEX tariff_plans_name_key
  ON tariff_plans (operator_id, coalesce(site_id, 0), lower(name));
CREATE INDEX tariff_plans_site_id_idx ON tariff_plans (site_id);
CREATE INDEX tariff_plans_created_by_idx ON tariff_plans (created_by);
CREATE INDEX tariff_plans_updated_by_idx ON tariff_plans (updated_by);

-- 2. Dòng giá trỏ về biểu giá.
ALTER TABLE tariff_periods ADD COLUMN plan_id bigint REFERENCES tariff_plans (id);
CREATE INDEX tariff_periods_plan_id_idx ON tariff_periods (plan_id);
COMMENT ON COLUMN tariff_periods.plan_id IS
  'T210c: biểu giá sinh ra dòng này khi được đặt làm đang dùng. NULL chỉ còn ở DB chưa backfill.';

-- 3. Backfill từ các lịch có sẵn.
INSERT INTO tariff_plans (operator_id, site_id, name, periods, created_at, updated_at)
SELECT g.operator_id, g.site_id,
       CASE WHEN g.site_id IS NULL THEN 'Biểu giá chung' ELSE 'Biểu giá ' || s.site_code END
         || ' từ ' || to_char(g.effective_from, 'DD/MM/YYYY'),
       g.periods, g.created_at, g.created_at
FROM (
  SELECT operator_id, site_id, effective_from, min(created_at) AS created_at,
         jsonb_agg(jsonb_build_object(
           'band', band::text,
           'time_start', to_char(time_start, 'HH24:MI'),
           'time_end', CASE WHEN time_end = '24:00:00' THEN '24:00' ELSE to_char(time_end, 'HH24:MI') END,
           'price_per_kwh_vnd', price_per_kwh_vnd
         ) ORDER BY time_start) AS periods
  FROM tariff_periods
  GROUP BY operator_id, site_id, effective_from
) g
LEFT JOIN sites s ON s.id = g.site_id
ORDER BY g.operator_id, g.site_id NULLS FIRST, g.effective_from;

UPDATE tariff_periods tp SET plan_id = p.id, updated_at = now()
FROM tariff_plans p
WHERE p.operator_id = tp.operator_id AND p.site_id IS NOT DISTINCT FROM tp.site_id
  AND p.name = CASE WHEN tp.site_id IS NULL THEN 'Biểu giá chung'
                    ELSE 'Biểu giá ' || (SELECT site_code FROM sites WHERE id = tp.site_id) END
               || ' từ ' || to_char(tp.effective_from, 'DD/MM/YYYY');

-- 4. Ai tạo / sửa / kết thúc khuyến mãi.
ALTER TABLE promotions
  ADD COLUMN created_by bigint REFERENCES users (id),
  ADD COLUMN updated_by bigint REFERENCES users (id),
  ADD COLUMN ended_by   bigint REFERENCES users (id);
CREATE INDEX promotions_created_by_idx ON promotions (created_by);
CREATE INDEX promotions_updated_by_idx ON promotions (updated_by);
CREATE INDEX promotions_ended_by_idx ON promotions (ended_by);
COMMENT ON COLUMN promotions.created_by IS 'T210c: người tạo (Admin). NULL = tạo trước 0051, không rõ.';
COMMENT ON COLUMN promotions.ended_by IS 'T210c: người bấm Kết thúc sớm. NULL = hết hạn tự nhiên hoặc trước 0051.';

COMMIT;
