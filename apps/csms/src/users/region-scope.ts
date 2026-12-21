import type { Db } from '../db/db.module.js';
import { AuthError } from './auth.js';

export async function operatorRegionScope(
  db: Db,
  userId: string,
  operatorId: string,
  preferred: string | null,
  requested?: string,
) {
  if (requested !== undefined && !/^[1-9][0-9]{0,17}$/.test(requested))
    throw new AuthError(400, 'invalid_input');
  const { rows } = await db.$client.query<{ region_id: string; site_id: string | null }>(
    `SELECT r.id::text AS region_id, st.id::text AS site_id
      FROM operator_region_assignments a
      JOIN regions r ON r.id=a.region_id AND r.archived_at IS NULL
      LEFT JOIN sites st ON st.region_id=r.id AND st.operator_id=$2
      WHERE a.operator_user_id=$1
      ORDER BY st.id, r.id`,
    [userId, operatorId],
  );
  const regionIds = [...new Set(rows.map((row) => row.region_id))];
  const siteIds = rows.flatMap((row) => (row.site_id === null ? [] : [row.site_id]));
  if (requested !== undefined) {
    if (!regionIds.length) throw new AuthError(403, 'no_region_assigned');
    if (!siteIds.includes(requested)) throw new AuthError(404, 'not_found');
  }
  const siteId =
    requested ?? (preferred && siteIds.includes(preferred) ? preferred : (siteIds[0] ?? null));
  return { regionIds, siteIds, siteId };
}
