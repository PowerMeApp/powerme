BEGIN;

CREATE TABLE connector_admin_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connector_id bigint NOT NULL REFERENCES connectors(id),
  kind text NOT NULL CHECK (kind IN ('suspend','resume','specs_change')),
  "before" jsonb NOT NULL,
  "after" jsonb NOT NULL,
  actor_user_id bigint NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX connector_admin_events_history_idx ON connector_admin_events (connector_id, id DESC);
CREATE INDEX connector_admin_events_actor_idx ON connector_admin_events (actor_user_id);

COMMIT;
