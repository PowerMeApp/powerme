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

-- Preserve unambiguous access. With several candidates, only the one whose legacy
-- preferred site matches may inherit the assignment.
WITH candidates AS (
  SELECT s.id AS site_id, os.user_id, os.site_id = s.id AS legacy_site
  FROM sites s
  JOIN regions r ON r.id=s.region_id AND r.archived_at IS NULL
  JOIN operator_region_assignments a ON a.region_id=r.id
  JOIN operator_staff os ON os.user_id=a.operator_user_id AND os.operator_id=s.operator_id
  JOIN operators o ON o.id=os.operator_id AND o.status='active'
  JOIN users u ON u.id=os.user_id AND u.role='operator_staff' AND u.account_status='active'
), selected AS (
  SELECT site_id, CASE WHEN count(*)=1 THEN min(user_id)
    ELSE min(user_id) FILTER (WHERE legacy_site) END AS user_id
  FROM candidates
  GROUP BY site_id
  HAVING count(*)=1 OR count(*) FILTER (WHERE legacy_site)=1
), assigned AS (
  UPDATE sites s SET operator_user_id=p.user_id,updated_at=now()
  FROM selected p WHERE s.id=p.site_id
  RETURNING s.id,s.operator_user_id
)
INSERT INTO site_assignment_events(site_id,operator_user_id,action)
SELECT id,operator_user_id,'assign' FROM assigned;

COMMIT;
