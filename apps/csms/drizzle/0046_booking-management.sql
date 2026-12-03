BEGIN;
ALTER TABLE reservations
  ADD COLUMN delivery_state text NOT NULL DEFAULT 'accepted' CHECK (delivery_state IN ('pending_dispatch','unknown','accepted','rejected','offline')),
  ADD COLUMN expiry_reason text,
  ADD COLUMN policy_version text,
  ADD COLUMN eta_seconds double precision,
  ADD COLUMN tariff_band text CHECK (tariff_band IN ('normal','peak','off_peak')),
  ADD COLUMN buffer_minutes integer,
  ADD COLUMN hold_minutes integer,
  ADD COLUMN vehicle_id bigint REFERENCES vehicles(id),
  ADD COLUMN operational_note text,
  ADD COLUMN note_version integer NOT NULL DEFAULT 0 CHECK (note_version >= 0),
  ADD COLUMN note_updated_at timestamptz,
  ADD COLUMN history_complete boolean NOT NULL DEFAULT false,
  ADD COLUMN status_occurred_at timestamptz,
  ADD COLUMN no_show_fee_vnd integer NOT NULL DEFAULT 20000 CHECK (no_show_fee_vnd = 20000),
  ADD COLUMN late_cancel_fee_vnd integer NOT NULL DEFAULT 10000 CHECK (late_cancel_fee_vnd = 10000),
  ADD CONSTRAINT reservations_note_length CHECK (length(operational_note) <= 2000);
ALTER TABLE reservations ALTER COLUMN history_complete SET DEFAULT true;
CREATE INDEX reservations_vehicle_id_idx ON reservations(vehicle_id);
CREATE INDEX reservations_created_at_idx ON reservations(created_at DESC, id DESC);
ALTER TABLE driver_charge_intents ADD COLUMN reservation_id bigint REFERENCES reservations(id);
CREATE INDEX driver_charge_intents_reservation_id_idx ON driver_charge_intents(reservation_id);
CREATE INDEX reservations_delivery_recovery_idx ON reservations(expires_at,id) WHERE status='active' AND delivery_state IN ('pending_dispatch','unknown');
CREATE TABLE reservation_cancellations (
  id uuid PRIMARY KEY,
  reservation_id bigint NOT NULL REFERENCES reservations(id),
  actor_id bigint NOT NULL REFERENCES users(id),
  cause text NOT NULL CHECK (cause IN ('driver','operator')),
  reason text CHECK (length(reason) BETWEEN 1 AND 2000),
  request_key text,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  result text NOT NULL DEFAULT 'pending' CHECK (result IN ('pending','unknown','accepted','rejected','offline','cancelled','expired_unconfirmed','superseded')),
  UNIQUE(reservation_id,request_key),
  UNIQUE(id,reservation_id),
  CHECK (cause <> 'operator' OR (reason IS NOT NULL AND request_key IS NOT NULL))
);
CREATE UNIQUE INDEX reservation_cancellations_one_pending ON reservation_cancellations(reservation_id) WHERE result IN ('pending','unknown','accepted');
CREATE INDEX reservation_cancellations_actor_idx ON reservation_cancellations(actor_id);
CREATE TABLE reservation_actions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reservation_id bigint NOT NULL REFERENCES reservations(id),
  actor_id bigint NOT NULL REFERENCES users(id),
  note text CHECK (length(note) <= 2000),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,reservation_id)
);
CREATE INDEX reservation_actions_reservation_idx ON reservation_actions(reservation_id,id);
CREATE INDEX reservation_actions_actor_idx ON reservation_actions(actor_id);
CREATE TABLE reservation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reservation_id bigint NOT NULL REFERENCES reservations(id),
  action_id bigint,
  cancellation_id uuid,
  event text NOT NULL,
  from_status reservation_status,
  to_status reservation_status,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(cancellation_id,reservation_id) REFERENCES reservation_cancellations(id,reservation_id),
  FOREIGN KEY(action_id,reservation_id) REFERENCES reservation_actions(id,reservation_id)
);
CREATE INDEX reservation_events_reservation_idx ON reservation_events(reservation_id,id);
CREATE INDEX reservation_events_action_idx ON reservation_events(action_id,reservation_id);
CREATE INDEX reservation_events_cancellation_idx ON reservation_events(cancellation_id,reservation_id);
CREATE FUNCTION record_reservation_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO reservation_events(reservation_id,event,to_status,occurred_at)
      VALUES(NEW.id,'created',NEW.status,NEW.created_at);
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO reservation_events(reservation_id,event,from_status,to_status,occurred_at)
      VALUES(NEW.id,'status_changed',OLD.status,NEW.status,coalesce(NEW.status_occurred_at,clock_timestamp()));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reservation_status_history AFTER INSERT OR UPDATE OF status ON reservations
  FOR EACH ROW EXECUTE FUNCTION record_reservation_status();
COMMENT ON COLUMN reservations.history_complete IS 'False for existing rows: no synthetic historical events or vehicle attribution.';
COMMENT ON COLUMN driver_charge_intents.reservation_id IS 'Verified owner/connector/vehicle fulfilled claim captured at app start; consumed once into sessions.reservation_id.';
COMMENT ON TABLE reservation_actions IS 'Staff-only immutable operational note history; null note records clearing. No cancellation or delivery state.';
COMMIT;
