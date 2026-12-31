import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';

const ID = /^[1-9][0-9]{0,17}$/;
const siteRoute = /^\/sites\/([1-9][0-9]{0,17})\/(operator|assignment-events)$/;

export function matchSiteAssignmentRoute(path: string) {
  if (path === '/site-assignments') return { kind: 'list' as const, method: 'GET' as const };
  const site = siteRoute.exec(path);
  if (!site) return null;
  return site[2] === 'operator'
    ? { kind: 'assign' as const, method: 'PUT' as const, siteId: site[1]! }
    : { kind: 'events' as const, method: 'GET' as const, siteId: site[1]! };
}

type Route = NonNullable<ReturnType<typeof matchSiteAssignmentRoute>>;
const siteColumns = `s.id::text AS site_id, s.site_code, s.site_name, s.operator_id::text,
  (SELECT legal_name FROM operators WHERE id=s.operator_id) AS operator_name`;

export async function runSiteAssignmentRoute(
  db: Db,
  actor: string,
  route: Route,
  body: Record<string, unknown>,
) {
  if (route.kind === 'list') {
    const {
      rows: [result],
    } = await db.$client.query(
      `SELECT
        coalesce((SELECT json_agg(staff ORDER BY staff.operator_user_id) FROM (
          SELECT os.user_id::text AS operator_user_id, os.operator_id::text, u.full_name,
            u.email, o.legal_name AS operator_name,
            u.account_status, o.status AS operator_status, coalesce((
              SELECT json_agg(assigned ORDER BY assigned.site_code) FROM (
                SELECT ${siteColumns} FROM sites s WHERE s.operator_user_id=os.user_id
              ) assigned
            ), '[]') AS sites
          FROM operator_staff os JOIN users u ON u.id=os.user_id
          JOIN operators o ON o.id=os.operator_id
        ) staff), '[]') AS operators,
        coalesce((SELECT json_agg(unassigned ORDER BY unassigned.site_code) FROM (
          SELECT ${siteColumns} FROM sites s WHERE s.operator_user_id IS NULL
        ) unassigned), '[]') AS unassigned_sites`,
    );
    return result;
  }

  if (route.kind === 'events') {
    const {
      rows: [result],
    } = await db.$client.query(
      `SELECT coalesce((
        SELECT json_agg(json_build_object('id',e.id::text,'site_id',e.site_id::text,
          'operator_user_id',e.operator_user_id::text,'operator_name',ou.full_name,
          'operator_email',ou.email,'actor_id',e.actor_id::text,'actor_name',au.full_name,
          'action',e.action,'created_at',e.created_at) ORDER BY e.id DESC)
        FROM site_assignment_events e LEFT JOIN users ou ON ou.id=e.operator_user_id
        LEFT JOIN users au ON au.id=e.actor_id WHERE e.site_id=s.id
      ), '[]') AS items FROM sites s WHERE s.id=$1`,
      [route.siteId],
    );
    if (!result) throw new AuthError(404, 'site_not_found');
    return result;
  }

  const operator = body.operator_user_id;
  if (
    Object.keys(body).length !== 1 ||
    (operator !== null && (typeof operator !== 'string' || !ID.test(operator)))
  )
    throw new AuthError(400, 'invalid_input');

  return chargeTransaction(db, async (client) => {
    const {
      rows: [site],
    } = await client.query<{ operator_id: string; operator_user_id: string | null }>(
      `SELECT operator_id::text, operator_user_id::text FROM sites WHERE id=$1 FOR UPDATE`,
      [route.siteId],
    );
    if (!site) throw new AuthError(404, 'site_not_found');
    const previous = site.operator_user_id;
    const result = { site_id: route.siteId, operator_user_id: operator };
    if (operator === previous) return result;
    if (operator !== null) {
      if (previous !== null) throw new AuthError(409, 'site_has_operator');
      // Any active Operator account. PowerMe has one client company (BR-P11, BR-P16), so the
      // operator_id match is an integrity guard, not a rule of its own: Operator queries still
      // filter by operator_id, and a mismatch only comes from wrong data (ADR-0034, 31/12).
      const eligible = await client.query(
        `SELECT 1 FROM operator_staff os JOIN users u ON u.id=os.user_id
         JOIN operators o ON o.id=os.operator_id
         WHERE os.user_id=$1 AND os.operator_id=$2 AND u.role='operator_staff'
           AND u.account_status='active' AND o.status='active' FOR SHARE OF os,u,o`,
        [operator, site.operator_id],
      );
      if (!eligible.rowCount) throw new AuthError(404, 'operator_staff_not_found');
    }
    await client.query('UPDATE sites SET operator_user_id=$2,updated_at=now() WHERE id=$1', [
      route.siteId,
      operator,
    ]);
    await client.query(
      `INSERT INTO site_assignment_events(site_id,operator_user_id,actor_id,action)
       VALUES($1,$2,$3,$4)`,
      [route.siteId, operator ?? previous, actor, operator === null ? 'unassign' : 'assign'],
    );
    return result;
  });
}
