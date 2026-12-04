-- T235: database identity bounds; the API owns the upper limit of eight.
BEGIN;
ALTER TABLE connectors DROP CONSTRAINT connectors_connector_no_check,
  ADD CONSTRAINT connectors_connector_no_check CHECK (connector_no >= 1);
ALTER TABLE connector_status_events DROP CONSTRAINT connector_status_events_connector_no_check,
  ADD CONSTRAINT connector_status_events_connector_no_check CHECK (connector_no >= 0);
ALTER TABLE remote_commands DROP CONSTRAINT remote_commands_connector_no_check,
  ADD CONSTRAINT remote_commands_connector_no_check CHECK (connector_no IS NULL OR connector_no >= 0);
ALTER TABLE charge_point_models DROP CONSTRAINT charge_point_models_connector_count_check,
  DROP CONSTRAINT charge_point_models_connectors_check,
  ADD CONSTRAINT charge_point_models_connector_count_check CHECK (connector_count >= 1),
  ADD CONSTRAINT charge_point_models_connectors_check
    CHECK (jsonb_typeof(connectors) = 'array' AND jsonb_array_length(connectors) = connector_count);
COMMENT ON TABLE connectors IS 'Physical guns numbered >= 1, unique per charge point; API limit is eight.';
COMMIT;
