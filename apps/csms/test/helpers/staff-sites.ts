/**
 * T209 (BR-P58, migration 0041): an Operator account sees only its one site and gets 403
 * `site_not_assigned` without one. Fixtures written before T209 create staff with no site; this
 * gives each such account, in user id order, the lowest-id site of its Operator that no account
 * holds yet, or a new empty site `T209-AUTO-<user id>` when every site is taken (one site per
 * account, UNIQUE site_id). Returns user id → site id.
 */
export async function assignStaffSites(client: {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}): Promise<Record<string, string>> {
  const staff = (
    await client.query(
      `SELECT user_id::text AS user_id,operator_id::text AS operator_id FROM operator_staff
       WHERE site_id IS NULL ORDER BY user_id`,
    )
  ).rows as { user_id: string; operator_id: string }[];
  const out: Record<string, string> = {};
  for (const s of staff) {
    let site = (
      await client.query(
        `SELECT id::text AS id FROM sites st WHERE operator_id=$1
           AND NOT EXISTS (SELECT 1 FROM operator_staff o WHERE o.site_id=st.id)
         ORDER BY id LIMIT 1`,
        [s.operator_id],
      )
    ).rows[0]?.id as string | undefined;
    if (!site)
      site = (
        await client.query(
          `INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id::text AS id`,
          [`T209-AUTO-${s.user_id}`, s.operator_id, `T209-AUTO-${s.user_id}`],
        )
      ).rows[0].id as string;
    await client.query(
      `WITH staff AS (UPDATE operator_staff SET site_id=$2 WHERE user_id=$1 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
      [s.user_id, site],
    );
    out[s.user_id] = site;
  }
  return out;
}
