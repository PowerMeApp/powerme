-- Đối chiếu quyền T245 trước khi chuyển sang gán trạm trực tiếp. Chỉ đọc.
BEGIN READ ONLY;

WITH candidates AS (
  SELECT s.id AS site_id, a.operator_user_id, os.site_id = s.id AS legacy_site
  FROM sites s
  JOIN regions r ON r.id = s.region_id AND r.archived_at IS NULL
  JOIN operator_region_assignments a ON a.region_id = r.id
  JOIN operator_staff os ON os.user_id = a.operator_user_id AND os.operator_id = s.operator_id
  JOIN operators o ON o.id = os.operator_id AND o.status = 'active'
  JOIN users u ON u.id = os.user_id AND u.role = 'operator_staff' AND u.account_status = 'active'
), per_site AS (
  SELECT s.id AS site_id, s.site_code,
    count(c.operator_user_id) AS candidate_count,
    count(c.operator_user_id) FILTER (WHERE c.legacy_site) AS legacy_count
  FROM sites s
  LEFT JOIN candidates c ON c.site_id = s.id
  GROUP BY s.id, s.site_code
)
SELECT json_build_object(
  'total_sites', count(*),
  'auto_assigned', count(*) FILTER (WHERE candidate_count = 1 OR legacy_count = 1),
  'without_candidate', count(*) FILTER (WHERE candidate_count = 0),
  'prefer_legacy', count(*) FILTER (WHERE candidate_count > 1 AND legacy_count = 1),
  'ambiguous_sites', coalesce(
    json_agg(site_code ORDER BY site_id) FILTER (WHERE candidate_count > 1 AND legacy_count <> 1),
    '[]'::json
  )
)
FROM per_site;

SELECT json_build_object(
  'external_region_fks', coalesce(json_agg(conrelid::regclass::text || '.' || conname), '[]'::json)
)
FROM pg_constraint
WHERE contype = 'f'
  AND confrelid = 'regions'::regclass
  AND conrelid NOT IN (
    'sites'::regclass, 'operator_region_assignments'::regclass, 'region_assignment_events'::regclass
  );

ROLLBACK;
