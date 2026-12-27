BEGIN;

ALTER TABLE sites ADD COLUMN operator_user_id bigint REFERENCES operator_staff(user_id);
CREATE INDEX sites_operator_user_id_idx ON sites(operator_user_id);

CREATE TABLE site_assignment_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  site_id bigint NOT NULL REFERENCES sites(id),
  operator_user_id bigint NOT NULL REFERENCES users(id),
  actor_id bigint REFERENCES users(id),
  action text NOT NULL CHECK (action IN ('assign', 'unassign')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_assignment_events_site_id_idx ON site_assignment_events(site_id, id);
CREATE INDEX site_assignment_events_operator_user_id_idx ON site_assignment_events(operator_user_id);
CREATE INDEX site_assignment_events_actor_id_idx ON site_assignment_events(actor_id);
CREATE TRIGGER site_assignment_events_append_only
BEFORE UPDATE OR DELETE ON site_assignment_events
FOR EACH ROW EXECUTE FUNCTION session_status_history_append_only();

COMMIT;
