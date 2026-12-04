BEGIN;
CREATE TABLE vehicle_model_spec_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 vehicle_model_id bigint NOT NULL REFERENCES vehicle_models(id),
 field text NOT NULL,
 before_value jsonb,
 after_value jsonb,
 source jsonb NOT NULL,
 actor_id bigint REFERENCES users(id),
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vehicle_model_spec_events_model_time ON vehicle_model_spec_events(vehicle_model_id,occurred_at DESC,id DESC);
CREATE INDEX vehicle_model_spec_events_actor_idx ON vehicle_model_spec_events(actor_id);
CREATE FUNCTION audit_vehicle_model_specs() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior jsonb; next jsonb; k text; model vehicle_models; actor bigint;
BEGIN
 IF TG_TABLE_NAME='vehicle_models' THEN
   model := NEW;
   prior := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
   next := to_jsonb(NEW);
   FOREACH k IN ARRAY ARRAY['brand','model_name','connector_type','battery_capacity_kwh','rated_range_km','max_dc_kw','max_ac_kw','is_active','spec_source','spec_source_url','spec_source_note'] LOOP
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
CREATE TRIGGER vehicle_model_specs_audit AFTER INSERT OR UPDATE ON vehicle_models FOR EACH ROW EXECUTE FUNCTION audit_vehicle_model_specs();
CREATE TRIGGER vehicle_model_mapping_audit AFTER INSERT OR UPDATE OR DELETE ON vehicle_model_connector_types FOR EACH ROW EXECUTE FUNCTION audit_vehicle_model_specs();
-- Scalar edits cap all explicit mappings; increases preserve their intentionally lower limits.
CREATE FUNCTION cap_vehicle_model_mapping_power() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE vehicle_model_connector_types SET max_kw=CASE WHEN max_kw IS NULL THEN CASE WHEN current='ac' THEN NEW.max_ac_kw ELSE NEW.max_dc_kw END ELSE least(max_kw,CASE WHEN current='ac' THEN NEW.max_ac_kw ELSE NEW.max_dc_kw END) END
 WHERE vehicle_model_id=NEW.id AND (max_kw IS NULL OR max_kw>CASE WHEN current='ac' THEN NEW.max_ac_kw ELSE NEW.max_dc_kw END);
 RETURN NEW;
END;
$$;
CREATE TRIGGER zz_cap_vehicle_model_mapping_power AFTER UPDATE OF max_ac_kw,max_dc_kw ON vehicle_models FOR EACH ROW EXECUTE FUNCTION cap_vehicle_model_mapping_power();
CREATE TRIGGER vehicle_model_spec_events_append_only BEFORE UPDATE OR DELETE ON vehicle_model_spec_events FOR EACH ROW EXECUTE FUNCTION session_status_history_append_only();
COMMIT;
