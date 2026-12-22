-- =============================================================================
-- PowerMe CSMS — migration 0056_tariff-versions (T253 phần B: bảng giá có phiên bản)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0055.
-- Schema Drizzle (apps/csms/src/db/schema/tariffs.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0056.md. Quyết định: ADR-0029.
--
-- 1. tariff_plans (0052) → tariff_versions: mỗi biểu giá là một PHIÊN BẢN đánh số theo phạm vi
--    (giá chung / khu vực / trạm), có trạng thái draft → published → retired. Bản đã công bố không
--    sửa được (BR-P65), chỉ được đánh dấu bị thay. Thêm biểu phí chiếm chỗ theo phiên bản (BR-P67):
--    phút miễn phí, trần, có thu ở trụ AC không, và bảng idle_fee_steps.
-- 2. tariff_periods: plan_id → tariff_version_id; thêm region_id (giá theo khu vực) và days (thứ
--    trong tuần, ISO 1 = thứ Hai … 7 = Chủ nhật, BR-P66). Dòng cũ áp đủ 7 thứ → tiền không đổi.
-- 3. session_tariff_snapshots: phiên bản giá áp cho phiên lúc bắt đầu sạc (phần C tính phí chiếm
--    chỗ theo đó). Phiên cũ không có dòng.
-- 4. Trigger chống sửa bản đã công bố và bậc phí của nó (SQLSTATE 23514).
--
-- FK NO ACTION (C3) trừ idle_fee_steps → tariff_versions (CASCADE) và session_tariff_snapshots →
-- sessions (RESTRICT); mỗi FK có index (A5). Cả file trong MỘT transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. tariff_plans → tariff_versions (đổi tên bảng không tự đổi tên constraint, index, sequence).
ALTER TABLE tariff_plans RENAME TO tariff_versions;
ALTER SEQUENCE tariff_plans_id_seq RENAME TO tariff_versions_id_seq;
ALTER TABLE tariff_versions RENAME CONSTRAINT tariff_plans_pkey TO tariff_versions_pkey;
ALTER TABLE tariff_versions RENAME CONSTRAINT tariff_plans_operator_id_fkey TO tariff_versions_operator_id_fkey;
ALTER TABLE tariff_versions RENAME CONSTRAINT tariff_plans_site_id_fkey TO tariff_versions_site_id_fkey;
ALTER TABLE tariff_versions RENAME CONSTRAINT tariff_plans_replaced_by_fkey TO tariff_versions_replaced_by_fkey;
ALTER TABLE tariff_versions RENAME CONSTRAINT tariff_plans_created_by_fkey TO tariff_versions_created_by_fkey;
ALTER TABLE tariff_versions RENAME CONSTRAINT tariff_plans_periods_check TO tariff_versions_periods_check;
ALTER TABLE tariff_versions RENAME CONSTRAINT tariff_plans_replaced_check TO tariff_versions_replaced_check;
ALTER INDEX tariff_plans_scope_idx RENAME TO tariff_versions_scope_idx;
ALTER INDEX tariff_plans_site_id_idx RENAME TO tariff_versions_site_id_idx;
ALTER INDEX tariff_plans_replaced_by_idx RENAME TO tariff_versions_replaced_by_idx;
ALTER INDEX tariff_plans_created_by_idx RENAME TO tariff_versions_created_by_idx;

ALTER TABLE tariff_versions
  ADD COLUMN region_id       bigint REFERENCES regions (id),
  ADD COLUMN version_no      int,
  ADD COLUMN status          text NOT NULL DEFAULT 'draft',
  ADD COLUMN session_fee_vnd bigint NOT NULL DEFAULT 0,
  ADD COLUMN idle_grace_min  int NOT NULL DEFAULT 10,
  ADD COLUMN idle_cap_vnd    bigint NOT NULL DEFAULT 1000000,
  ADD COLUMN idle_on_ac      boolean NOT NULL DEFAULT true,
  ADD COLUMN published_at    timestamptz,
  ADD COLUMN published_by    bigint REFERENCES users (id);

-- Dữ liệu cũ: số phiên bản theo (operator, trạm) theo thứ tự tạo; đã bị thay = retired.
UPDATE tariff_versions v SET version_no = n.no,
  status = CASE WHEN v.replaced_at IS NOT NULL THEN 'retired' ELSE 'published' END,
  published_at = v.created_at, published_by = v.created_by, updated_at = now()
FROM (
  SELECT id, row_number() OVER (PARTITION BY operator_id, site_id ORDER BY created_at, id) AS no
  FROM tariff_versions
) n
WHERE n.id = v.id;

ALTER TABLE tariff_versions
  ALTER COLUMN version_no SET NOT NULL,
  ADD CONSTRAINT tariff_versions_scope_check CHECK (NOT (site_id IS NOT NULL AND region_id IS NOT NULL)),
  ADD CONSTRAINT tariff_versions_status_check CHECK (
    status IN ('draft', 'published', 'retired') AND (status = 'retired') = (replaced_at IS NOT NULL)
  ),
  ADD CONSTRAINT tariff_versions_amounts_check CHECK (
    session_fee_vnd >= 0 AND idle_grace_min >= 0 AND idle_cap_vnd >= 0
  ),
  ADD CONSTRAINT tariff_versions_version_key
    UNIQUE NULLS NOT DISTINCT (operator_id, region_id, site_id, version_no);
CREATE INDEX tariff_versions_region_id_idx ON tariff_versions (region_id);
CREATE INDEX tariff_versions_published_by_idx ON tariff_versions (published_by);

COMMENT ON TABLE tariff_versions IS
  'T253 (0056, trước là tariff_plans 0052): phiên bản biểu giá. Phạm vi: site_id (giá riêng của trạm), region_id (giá khu vực), cả hai NULL = giá chung. draft → published → retired; bản đã công bố không sửa được (trigger tariff_version_immutable, BR-P65).';
COMMENT ON COLUMN tariff_versions.version_no IS
  'Số phiên bản trong phạm vi (operator, khu vực, trạm), cấp khi giữ khoá operators FOR UPDATE.';
COMMENT ON COLUMN tariff_versions.status IS
  'draft (đang soạn, sửa được) · published (đã công bố) · retired (bị thay trước khi bắt đầu, có replaced_at).';
COMMENT ON COLUMN tariff_versions.session_fee_vnd IS
  'Phí mỗi phiên. Chưa dùng: quyết toán chưa tính, không đưa ra API.';
COMMENT ON COLUMN tariff_versions.idle_grace_min IS
  'BR-P67: số phút miễn phí chiếm chỗ sau khi trụ ngừng cấp điện.';
COMMENT ON COLUMN tariff_versions.idle_cap_vnd IS
  'BR-P67: trần phí chiếm chỗ mỗi phiên. 0 = không thu phí chiếm chỗ.';
COMMENT ON COLUMN tariff_versions.idle_on_ac IS
  'BR-P67: có thu phí chiếm chỗ ở trụ AC không.';

-- Bậc phí chiếm chỗ của từng phiên bản.
CREATE TABLE idle_fee_steps (
  tariff_version_id bigint NOT NULL REFERENCES tariff_versions (id) ON DELETE CASCADE,
  from_minute       int NOT NULL,
  to_minute         int,
  vnd_per_minute    bigint NOT NULL,
  CONSTRAINT idle_fee_steps_pkey PRIMARY KEY (tariff_version_id, from_minute),
  CONSTRAINT idle_fee_steps_values_check CHECK (
    from_minute >= 0 AND vnd_per_minute >= 0 AND (to_minute IS NULL OR to_minute >= from_minute)
  )
);
COMMENT ON TABLE idle_fee_steps IS
  'T253 (0056): bậc phí chiếm chỗ của một phiên bản giá (BR-P67). Phút tính từ lúc ngừng cấp điện, cả hai đầu; to_minute NULL = không giới hạn. Không sửa được khi phiên bản không còn draft.';

-- Phiên bản cũ nhận biểu phí mặc định (= DEFAULT_IDLE_FEE ở src/sessions/idle-fee.ts).
INSERT INTO idle_fee_steps (tariff_version_id, from_minute, to_minute, vnd_per_minute)
SELECT v.id, s.f, s.t, s.p
FROM tariff_versions v
CROSS JOIN (VALUES (11, 60, 1000), (61, 120, 2000), (121, NULL, 4000)) AS s(f, t, p);

-- 2. tariff_periods: phiên bản, khu vực, thứ trong tuần.
ALTER TABLE tariff_periods RENAME COLUMN plan_id TO tariff_version_id;
ALTER TABLE tariff_periods RENAME CONSTRAINT tariff_periods_plan_id_fkey TO tariff_periods_tariff_version_id_fkey;
ALTER INDEX tariff_periods_plan_id_idx RENAME TO tariff_periods_tariff_version_id_idx;
ALTER TABLE tariff_periods
  ADD COLUMN region_id bigint REFERENCES regions (id),
  ADD COLUMN days smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
  ADD CONSTRAINT tariff_periods_days_check CHECK (
    cardinality(days) BETWEEN 1 AND 7 AND days <@ '{1,2,3,4,5,6,7}'::smallint[]
  ),
  ADD CONSTRAINT tariff_periods_scope_check CHECK (NOT (site_id IS NOT NULL AND region_id IS NOT NULL));
CREATE INDEX tariff_periods_region_id_idx ON tariff_periods (region_id);
-- Giữ tên (demo/seed.sql dùng ON CONFLICT ON CONSTRAINT), thêm khu vực và thứ.
ALTER TABLE tariff_periods DROP CONSTRAINT tariff_periods_operator_band_range_key;
ALTER TABLE tariff_periods ADD CONSTRAINT tariff_periods_operator_band_range_key
  UNIQUE NULLS NOT DISTINCT (operator_id, site_id, region_id, band, time_start, time_end, effective_from, days);
COMMENT ON COLUMN tariff_periods.tariff_version_id IS
  'T253 (0056, trước là plan_id): phiên bản sinh ra dòng này. NULL = ghi ngoài API (SQL tay); API gom lại khi đọc.';
COMMENT ON COLUMN tariff_periods.region_id IS
  'T253 (0056): giá của khu vực. Không có cùng lúc với site_id. Chọn giá: trạm → khu vực → chung (tariffScope).';
COMMENT ON COLUMN tariff_periods.days IS
  'T253 (0056, BR-P66): thứ áp dụng, ISO 1 = thứ Hai … 7 = Chủ nhật. Ngày lễ tính theo thứ của ngày đó.';

-- 3. Phiên bản giá của phiên sạc.
CREATE TABLE session_tariff_snapshots (
  session_id        bigint PRIMARY KEY REFERENCES sessions (id) ON DELETE RESTRICT,
  tariff_version_id bigint NOT NULL REFERENCES tariff_versions (id),
  idle_minutes      int,
  idle_fee_vnd      bigint,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_tariff_snapshots_idle_check CHECK (
    (idle_minutes IS NULL OR idle_minutes >= 0) AND (idle_fee_vnd IS NULL OR idle_fee_vnd >= 0)
  )
);
CREATE INDEX session_tariff_snapshots_tariff_version_id_idx ON session_tariff_snapshots (tariff_version_id);
COMMENT ON TABLE session_tariff_snapshots IS
  'T253 (0056, BR-P65): phiên bản giá áp cho phiên, chọn lúc StartTransaction (tariffScope, ngày VN lúc nhận; bản tin phát lại: giờ trụ). Không có dòng = không thu phí chiếm chỗ.';
COMMENT ON COLUMN session_tariff_snapshots.idle_minutes IS 'NULL = chưa tính (T253 phần C).';
COMMENT ON COLUMN session_tariff_snapshots.idle_fee_vnd IS 'NULL = chưa tính (T253 phần C).';

-- 4. Chống sửa bản đã công bố (tạo SAU backfill).
CREATE FUNCTION tariff_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
    NEW.status = 'draft'
    OR to_jsonb(NEW) - '{status,replaced_at,replaced_by,updated_at}'::text[]
       <> to_jsonb(OLD) - '{status,replaced_at,replaced_by,updated_at}'::text[]
  ) THEN
    RAISE EXCEPTION 'tariff_version_immutable: phiên bản giá % đã công bố, không sửa được', OLD.id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tariff_version_immutable BEFORE UPDATE ON tariff_versions
FOR EACH ROW EXECUTE FUNCTION tariff_version_immutable();

-- Xoá dây chuyền từ operators: dòng cha đã mất nên cho qua.
CREATE FUNCTION idle_fee_steps_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  version_id bigint := CASE WHEN TG_OP = 'DELETE' THEN OLD.tariff_version_id ELSE NEW.tariff_version_id END;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.tariff_version_id <> NEW.tariff_version_id THEN
    PERFORM 1 FROM tariff_versions WHERE id = OLD.tariff_version_id AND status <> 'draft';
    IF FOUND THEN
      RAISE EXCEPTION 'tariff_version_immutable: bậc phí của phiên bản % đã công bố', OLD.tariff_version_id
        USING ERRCODE = '23514';
    END IF;
  END IF;
  PERFORM 1 FROM tariff_versions WHERE id = version_id AND status <> 'draft';
  IF FOUND THEN
    RAISE EXCEPTION 'tariff_version_immutable: bậc phí của phiên bản % đã công bố', version_id
      USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER idle_fee_steps_immutable BEFORE INSERT OR UPDATE OR DELETE ON idle_fee_steps
FOR EACH ROW EXECUTE FUNCTION idle_fee_steps_immutable();

COMMIT;
