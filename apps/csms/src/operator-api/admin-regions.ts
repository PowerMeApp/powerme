import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';

const ID = '[1-9][0-9]{0,17}';
const regionPath = new RegExp(`^/regions(?:/(${ID})(/operators)?)?$`);
const sitePath = new RegExp(`^/sites/(${ID})/region$`);

export function matchRegionRoute(path: string) {
  const site = sitePath.exec(path);
  if (site) return { kind: 'site' as const, id: site[1]! };
  const region = regionPath.exec(path);
  if (!region) return null;
  if (!region[1]) return { kind: 'list' as const };
  return { kind: region[2] ? ('assignment' as const) : ('region' as const), id: region[1] };
}

type Route = NonNullable<ReturnType<typeof matchRegionRoute>>;
const columns = 'id::text AS id, code, name, archived_at';

function invalid(): never {
  throw new AuthError(400, 'invalid_input');
}

function fields(body: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(body).some((key) => !allowed.includes(key))) invalid();
}

function name(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 120) invalid();
  return value.trim();
}

function id(value: unknown) {
  if (typeof value !== 'string' || !new RegExp(`^${ID}$`).test(value)) invalid();
  return value;
}

export async function runRegionRoute(
  db: Db,
  actor: string,
  route: Route,
  method: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  if (route.kind === 'list') {
    if (method === 'GET') {
      const { rows } = await db.$client.query(
        `SELECT r.id::text AS id,r.code,r.name,r.archived_at,
          (SELECT count(*)::int FROM sites s WHERE s.region_id=r.id) AS site_count,
          COALESCE((SELECT json_agg(a.operator_user_id::text ORDER BY a.operator_user_id)
                    FROM operator_region_assignments a WHERE a.region_id=r.id),'[]') AS operator_user_ids
         FROM regions r ORDER BY r.code`,
      );
      return { status: 200, body: { items: rows } };
    }
    fields(body, ['code', 'name']);
    const code = body.code;
    if (
      typeof code !== 'string' ||
      !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code) ||
      code.startsWith('SITE-')
    )
      invalid();
    const { rows } = await db.$client.query(
      `INSERT INTO regions(code,name) VALUES($1,$2) ON CONFLICT (code) DO NOTHING RETURNING ${columns}`,
      [code, name(body.name)],
    );
    if (!rows[0]) throw new AuthError(409, 'region_code_exists');
    return { status: 201, body: rows[0] };
  }

  const regionId = route.kind === 'site' ? id(body.region_id) : route.id;
  return chargeTransaction(db, async (client) => {
    const {
      rows: [region],
    } = await client.query(`SELECT ${columns} FROM regions WHERE id=$1 FOR UPDATE`, [regionId]);
    if (!region) throw new AuthError(404, 'region_not_found');

    if (route.kind === 'region') {
      if (method === 'PATCH') {
        fields(body, ['name']);
        const { rows } = await client.query(
          `UPDATE regions SET name=$2,updated_at=now() WHERE id=$1 RETURNING ${columns}`,
          [regionId, name(body.name)],
        );
        return { status: 200, body: rows[0] };
      }
      if (
        await client
          .query('SELECT 1 FROM sites WHERE region_id=$1 LIMIT 1', [regionId])
          .then((r) => r.rowCount)
      )
        throw new AuthError(409, 'region_has_sites');
      const { rows } = await client.query(
        `UPDATE regions SET archived_at=COALESCE(archived_at,now()),updated_at=now()
          WHERE id=$1 RETURNING ${columns}`,
        [regionId],
      );
      return { status: 200, body: rows[0] };
    }

    if (route.kind === 'site') {
      fields(body, ['region_id']);
      if (region.archived_at) throw new AuthError(409, 'region_archived');
      const { rows } = await client.query(
        'UPDATE sites SET region_id=$2,updated_at=now() WHERE id=$1 RETURNING id::text AS site_id,region_id::text',
        [route.id, regionId],
      );
      if (!rows[0]) throw new AuthError(404, 'site_not_found');
      return { status: 200, body: rows[0] };
    }

    fields(body, ['operator_user_id', 'action']);
    const userId = id(body.operator_user_id);
    const action = body.action;
    if (action !== 'assign' && action !== 'unassign') invalid();
    if (action === 'assign' && region.archived_at) throw new AuthError(409, 'region_archived');
    const staff = await client.query(
      'SELECT 1 FROM operator_staff WHERE user_id=$1 FOR KEY SHARE',
      [userId],
    );
    if (!staff.rowCount) throw new AuthError(404, 'operator_staff_not_found');
    const change =
      action === 'assign'
        ? await client.query(
            `INSERT INTO operator_region_assignments(operator_user_id,region_id,assigned_by)
             VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,
            [userId, regionId, actor],
          )
        : await client.query(
            'DELETE FROM operator_region_assignments WHERE operator_user_id=$1 AND region_id=$2',
            [userId, regionId],
          );
    if (change.rowCount)
      await client.query(
        `INSERT INTO region_assignment_events(operator_user_id,region_id,actor_id,action)
         VALUES($1,$2,$3,$4)`,
        [userId, regionId, actor, action],
      );
    return {
      status: 200,
      body: {
        region_id: regionId,
        operator_user_id: userId,
        action,
        changed: Boolean(change.rowCount),
      },
    };
  });
}
