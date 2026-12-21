BEGIN;

CREATE TABLE regions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code varchar(40) NOT NULL UNIQUE,
  name text NOT NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sites ADD COLUMN region_id bigint REFERENCES regions(id);
-- Khu vực riêng cho từng trạm hiện hữu để quyền cũ không tự mở rộng.
INSERT INTO regions(code, name)
SELECT 'SITE-' || id, site_name FROM sites;
UPDATE sites s SET region_id = r.id, updated_at = now()
FROM regions r WHERE r.code = 'SITE-' || s.id;
ALTER TABLE sites ALTER COLUMN region_id SET NOT NULL, ALTER COLUMN region_id SET DEFAULT 0;
CREATE INDEX sites_region_id_idx ON sites(region_id);

CREATE TABLE operator_region_assignments (
  operator_user_id bigint NOT NULL REFERENCES operator_staff(user_id) ON DELETE CASCADE,
  region_id bigint NOT NULL REFERENCES regions(id),
  assigned_by bigint REFERENCES users(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operator_user_id, region_id)
);
CREATE INDEX operator_region_assignments_region_id_idx ON operator_region_assignments(region_id);
CREATE INDEX operator_region_assignments_assigned_by_idx ON operator_region_assignments(assigned_by);

CREATE TABLE region_assignment_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_user_id bigint NOT NULL REFERENCES users(id),
  region_id bigint NOT NULL REFERENCES regions(id),
  actor_id bigint REFERENCES users(id),
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT region_assignment_events_action_check CHECK (action IN ('assign', 'unassign'))
);
CREATE INDEX region_assignment_events_operator_user_id_idx ON region_assignment_events(operator_user_id);
CREATE INDEX region_assignment_events_region_id_idx ON region_assignment_events(region_id);
CREATE INDEX region_assignment_events_actor_id_idx ON region_assignment_events(actor_id);
CREATE TRIGGER region_assignment_events_append_only BEFORE UPDATE OR DELETE ON region_assignment_events
FOR EACH ROW EXECUTE FUNCTION session_status_history_append_only();

WITH assigned AS (
  INSERT INTO operator_region_assignments(operator_user_id, region_id)
  SELECT os.user_id, s.region_id FROM operator_staff os JOIN sites s ON s.id=os.site_id
  WHERE os.operator_id=s.operator_id
  RETURNING operator_user_id, region_id
)
INSERT INTO region_assignment_events(operator_user_id, region_id, action)
SELECT operator_user_id, region_id, 'assign' FROM assigned;

ALTER TABLE operator_staff DROP CONSTRAINT operator_staff_site_id_key;
CREATE INDEX operator_staff_site_id_idx ON operator_staff(site_id);

CREATE FUNCTION ensure_site_region() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.region_id IS NULL OR NEW.region_id = 0 THEN
    INSERT INTO regions(code, name) VALUES ('SITE-' || NEW.id, NEW.site_name)
    RETURNING id INTO NEW.region_id;
  ELSE
    PERFORM 1 FROM regions WHERE id=NEW.region_id AND archived_at IS NULL FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'site region must be active' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ensure_site_region BEFORE INSERT OR UPDATE OF region_id ON sites
FOR EACH ROW EXECUTE FUNCTION ensure_site_region();

-- Đồng bộ màn gán trạm cũ và seed. Chỉ gỡ quyền phát sinh từ luồng gán trạm cũ.
CREATE FUNCTION sync_legacy_staff_region() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous_region bigint;
  next_region bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT region_id INTO previous_region FROM sites WHERE id=OLD.site_id;
  END IF;
  SELECT region_id INTO next_region FROM sites
  WHERE id=NEW.site_id AND operator_id=NEW.operator_id;
  IF previous_region IS NOT DISTINCT FROM next_region THEN RETURN NEW; END IF;

  DELETE FROM operator_region_assignments
  WHERE operator_user_id=NEW.user_id AND region_id=previous_region AND assigned_by IS NULL;
  IF FOUND THEN
    INSERT INTO region_assignment_events(operator_user_id, region_id, action)
    VALUES (NEW.user_id, previous_region, 'unassign');
  END IF;

  IF next_region IS NOT NULL THEN
    INSERT INTO operator_region_assignments(operator_user_id, region_id)
    VALUES (NEW.user_id, next_region) ON CONFLICT DO NOTHING;
    IF FOUND THEN
      INSERT INTO region_assignment_events(operator_user_id, region_id, action)
      VALUES (NEW.user_id, next_region, 'assign');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_legacy_staff_region AFTER INSERT OR UPDATE OF site_id, operator_id ON operator_staff
FOR EACH ROW EXECUTE FUNCTION sync_legacy_staff_region();

COMMIT;
