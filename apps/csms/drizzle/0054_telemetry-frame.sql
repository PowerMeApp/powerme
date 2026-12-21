ALTER TABLE meter_values ADD COLUMN message_log_id bigint;
CREATE INDEX meter_values_session_id_id_idx ON meter_values (session_id, id);
