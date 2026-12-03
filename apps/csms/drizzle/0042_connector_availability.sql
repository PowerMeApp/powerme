BEGIN;

ALTER TABLE sites ADD COLUMN status text NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'suspended'));
ALTER TABLE connectors ADD COLUMN operational_status text NOT NULL DEFAULT 'operative'
  CHECK (operational_status IN ('operative', 'suspended'));
ALTER TABLE vehicle_models ADD COLUMN max_ac_kw numeric(6,2) CHECK (max_ac_kw > 0);

CREATE TABLE vehicle_model_connector_types (
  vehicle_model_id bigint NOT NULL REFERENCES vehicle_models(id),
  connector_type connector_type NOT NULL,
  current text NOT NULL CHECK (current IN ('ac', 'dc')),
  max_kw numeric(6,2) CHECK (max_kw > 0),
  PRIMARY KEY (vehicle_model_id, connector_type, current)
);

UPDATE vehicle_models SET max_ac_kw = max_dc_kw
WHERE connector_type = 'type2' AND max_dc_kw > 0;

INSERT INTO vehicle_model_connector_types (vehicle_model_id, connector_type, current, max_kw)
SELECT id, connector_type, CASE WHEN connector_type = 'type2' THEN 'ac' ELSE 'dc' END,
       CASE WHEN connector_type = 'type2' THEN max_ac_kw WHEN max_dc_kw > 0 THEN max_dc_kw END
FROM vehicle_models
UNION ALL
SELECT id, 'type2'::connector_type, 'ac', max_ac_kw FROM vehicle_models
WHERE connector_type = 'ccs2' OR (connector_type = 'chademo' AND max_ac_kw IS NOT NULL);

-- Existing create/import paths still edit the primary connector and AC/DC limits on the model.
CREATE FUNCTION sync_vehicle_model_connector_types() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.connector_type <> NEW.connector_type THEN
    DELETE FROM vehicle_model_connector_types
      WHERE vehicle_model_id = NEW.id AND connector_type = OLD.connector_type;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.connector_type NOT IN ('ccs2', 'type2')
    AND NEW.max_ac_kw IS NULL AND (OLD.connector_type = 'ccs2' OR OLD.max_ac_kw IS NOT NULL) THEN
    DELETE FROM vehicle_model_connector_types
      WHERE vehicle_model_id = NEW.id AND connector_type = 'type2' AND current = 'ac';
  END IF;

  INSERT INTO vehicle_model_connector_types (vehicle_model_id, connector_type, current, max_kw)
  VALUES (NEW.id, NEW.connector_type, CASE WHEN NEW.connector_type = 'type2' THEN 'ac' ELSE 'dc' END,
          CASE WHEN NEW.connector_type = 'type2' THEN NEW.max_ac_kw WHEN NEW.max_dc_kw > 0 THEN NEW.max_dc_kw END)
  ON CONFLICT (vehicle_model_id, connector_type, current) DO UPDATE SET max_kw = EXCLUDED.max_kw;

  IF NEW.connector_type <> 'type2' AND (NEW.connector_type = 'ccs2' OR NEW.max_ac_kw IS NOT NULL) THEN
    INSERT INTO vehicle_model_connector_types (vehicle_model_id, connector_type, current, max_kw)
    VALUES (NEW.id, 'type2', 'ac', NEW.max_ac_kw)
    ON CONFLICT (vehicle_model_id, connector_type, current) DO UPDATE SET max_kw = EXCLUDED.max_kw;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER sync_vehicle_model_connector_types
AFTER INSERT OR UPDATE OF connector_type, max_dc_kw, max_ac_kw ON vehicle_models
FOR EACH ROW EXECUTE FUNCTION sync_vehicle_model_connector_types();

ALTER TABLE sites DROP COLUMN vinfast_only;
ALTER TABLE vehicle_models DROP COLUMN is_vinfast;

COMMIT;
