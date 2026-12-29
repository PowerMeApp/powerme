BEGIN;

DROP TRIGGER ensure_site_region ON sites;
DROP TRIGGER sync_legacy_staff_region ON operator_staff;
DROP FUNCTION ensure_site_region();
DROP FUNCTION sync_legacy_staff_region();

ALTER TABLE sites DROP COLUMN region_id;
DROP TABLE operator_region_assignments, region_assignment_events, regions;

COMMIT;
