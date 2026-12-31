import type { Db } from '../db/db.module.js';
import { AuthError } from './auth.js';

/**
 * T270 / T246: the account's assigned stations, and the one the request names (checked), or null
 * when it names none (the request then covers every assigned station).
 */
export async function operatorSiteScope(
  db: Db,
  userId: string,
  operatorId: string,
  requested?: string,
) {
  if (requested !== undefined && !/^[1-9][0-9]{0,17}$/.test(requested))
    throw new AuthError(400, 'invalid_input');
  const { rows } = await db.$client.query<{ site_id: string }>(
    'SELECT id::text AS site_id FROM sites WHERE operator_user_id=$1 AND operator_id=$2 ORDER BY id',
    [userId, operatorId],
  );
  const siteIds = rows.map((row) => row.site_id);
  if (requested !== undefined) {
    if (!siteIds.length) throw new AuthError(403, 'site_not_assigned');
    if (!siteIds.includes(requested)) throw new AuthError(404, 'not_found');
  }
  return { siteIds, siteId: requested ?? null };
}
