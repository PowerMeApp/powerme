-- =============================================================================
-- PowerMe CSMS — migration 0053_vehicle-charge-curves (T251-C, BR-P79: đường cong sạc theo mẫu xe)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0052.
-- Schema Drizzle (apps/csms/src/db/schema/sessions.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0053.md.
--
-- 1. vehicle_models.voltage_class: lớp điện áp pin 400 / 800 V (NULL = chưa rõ).
-- 2. Bảng vehicle_charge_curves: mỗi dòng là một điểm [SoC %, kW DC xe nhận tối đa] của một mẫu xe,
--    ở SoH 100 %, pin 25–40 °C. is_assumed = điểm là giả định; không giả định thì phải có source_url.
--    Dữ liệu KHÔNG nạp ở đây: nguồn duy nhất là simulator/d1-hmi/vehicle-profiles.json, sinh thành
--    khối SQL trong apps/csms/demo/seed-app.sql bằng apps/csms/scripts/gen-vehicle-curves.mjs.
-- 3. RHDC120K-D1: manual Ruihua D1 V1.1 mục 1.4 ghi dòng ra tối đa 250 A; 0034 đã nhập 200 A.
--    Chỉ sửa khi cột tóm tắt VÀ mọi súng còn đúng 200 A (không đè số Admin đã sửa).
--    Dòng YJ-EU giữ 200 A theo catalogue Ruihua 2026; không đổi model nào khác.
-- 4. audit_vehicle_model_specs (0048): thêm voltage_class vào danh sách cột ghi lịch sử. Phần còn
--    lại giữ nguyên từng chữ; trigger giữ nguyên.
--
-- FK NO ACTION (C3); FK vehicle_model_id là cột đầu của PK nên đã có index (A5).
-- Cả file trong MỘT transaction. Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

ALTER TABLE vehicle_models
  ADD COLUMN voltage_class smallint,
  ADD CONSTRAINT vehicle_models_voltage_class_check CHECK (voltage_class IN (400, 800));

CREATE TABLE vehicle_charge_curves (
  vehicle_model_id bigint NOT NULL REFERENCES vehicle_models(id),
  soc_pct smallint NOT NULL,
  max_kw numeric(6,2) NOT NULL,
  is_assumed boolean NOT NULL,
  source_url text,
  source_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vehicle_charge_curves_pkey PRIMARY KEY (vehicle_model_id, soc_pct),
  CONSTRAINT vehicle_charge_curves_soc_pct_check CHECK (soc_pct BETWEEN 0 AND 100),
  CONSTRAINT vehicle_charge_curves_max_kw_check CHECK (max_kw > 0),
  CONSTRAINT vehicle_charge_curves_source_check CHECK (is_assumed OR source_url IS NOT NULL),
  CONSTRAINT vehicle_charge_curves_source_url_check CHECK (source_url IS NULL
    OR (source_url ~ '^https://[^[:space:]]+$' AND char_length(source_url) <= 500)),
  CONSTRAINT vehicle_charge_curves_source_note_check CHECK (source_note IS NULL
    OR char_length(source_note) BETWEEN 1 AND 300)
);

-- Manual D1 V1.1 mục 1.4 ghi 250 A cho 120 kW; 0034 nhập 200 A. Chỉ sửa khi còn đúng giá trị gốc,
-- không đè số Admin đã sửa.
UPDATE charge_point_models m
   SET max_current_a = 250,
       connectors = (SELECT jsonb_agg(e.c || '{"max_current_a":250}'::jsonb ORDER BY e.o)
                       FROM jsonb_array_elements(m.connectors) WITH ORDINALITY AS e(c, o)),
       updated_at = now()
 WHERE m.code = 'RHDC120K-D1' AND m.max_current_a = 200
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(m.connectors) AS x(c)
                    WHERE (x.c->>'max_current_a')::int <> 200);

-- 0048 + voltage_class trong danh sách cột (sau max_ac_kw). Không gì khác đổi.
CREATE OR REPLACE FUNCTION audit_vehicle_model_specs() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior jsonb; next jsonb; k text; model vehicle_models; actor bigint;
BEGIN
 IF TG_TABLE_NAME='vehicle_models' THEN
   model := NEW;
   prior := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
   next := to_jsonb(NEW);
   FOREACH k IN ARRAY ARRAY['brand','model_name','connector_type','battery_capacity_kwh','rated_range_km','max_dc_kw','max_ac_kw','voltage_class','is_active','spec_source','spec_source_url','spec_source_note'] LOOP
     IF prior->k IS DISTINCT FROM next->k THEN
       INSERT INTO vehicle_model_spec_events(vehicle_model_id,field,before_value,after_value,source,actor_id)
       VALUES(NEW.id,k,prior->k,next->k,jsonb_build_object('type',NEW.spec_source,'url',NEW.spec_source_url,'note',NEW.spec_source_note),NEW.specs_updated_by);
     END IF;
   END LOOP;
 ELSE
   SELECT * INTO model FROM vehicle_models WHERE id=coalesce(NEW.vehicle_model_id,OLD.vehicle_model_id);
   prior := CASE WHEN TG_OP='INSERT' THEN NULL ELSE to_jsonb(OLD)-'vehicle_model_id' END;
   next := CASE WHEN TG_OP='DELETE' THEN NULL ELSE to_jsonb(NEW)-'vehicle_model_id' END;
   actor := nullif(current_setting('powerme.actor',true),'')::bigint;
   IF prior IS DISTINCT FROM next THEN
     INSERT INTO vehicle_model_spec_events(vehicle_model_id,field,before_value,after_value,source,actor_id)
     VALUES(model.id,'connector_types',prior,next,jsonb_build_object('type',model.spec_source,'url',model.spec_source_url,'note',model.spec_source_note),actor);
   END IF;
 END IF;
 RETURN coalesce(NEW,OLD);
END;
$$;

COMMENT ON COLUMN vehicle_models.voltage_class IS
  'Lớp điện áp pin 400/800 V (BR-P79). NULL = chưa rõ. Seed đặt theo simulator/d1-hmi/vehicle-profiles.json.';
COMMENT ON TABLE vehicle_charge_curves IS
  'Đường cong SoC → kW DC tối đa xe nhận, SoH 100 %, pin 25–40 °C (BR-P79, T251). Sinh từ simulator/d1-hmi/vehicle-profiles.json vào seed-app.sql; không gõ tay.';
COMMENT ON COLUMN vehicle_charge_curves.is_assumed IS
  'true = đường cong của mẫu này là giả định (curve nằm trong assumed của JSON).';

COMMIT;
