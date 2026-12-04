BEGIN;

CREATE TABLE charge_point_lifecycle_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  charge_point_id bigint NOT NULL REFERENCES charge_points(id),
  "from" charge_point_lifecycle,
  "to" charge_point_lifecycle NOT NULL,
  event text NOT NULL CHECK (event IN ('REGISTER','ACTIVATE','FIRST_CONNECT','DISABLE','ENABLE','DECOMMISSION')),
  actor_user_id bigint REFERENCES users(id),
  reason text,
  at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT charge_point_lifecycle_events_reason_check CHECK (
    event NOT IN ('DISABLE','ENABLE','DECOMMISSION')
      OR (reason IS NOT NULL AND char_length(btrim(reason)) BETWEEN 1 AND 500)
  )
);

CREATE INDEX charge_point_lifecycle_events_history_idx
  ON charge_point_lifecycle_events (charge_point_id, id DESC);
CREATE INDEX charge_point_lifecycle_events_actor_idx
  ON charge_point_lifecycle_events (actor_user_id);

COMMIT;
