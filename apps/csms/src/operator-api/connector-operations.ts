import { sql } from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import { connectorStatusEnum } from '../db/schema/enums.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { collectionPage } from '../sessions/session-query.js';
import { AuthError } from '../users/auth.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';

const transitions = {
  suspend: { from: 'operative', to: 'suspended' },
  resume: { from: 'suspended', to: 'operative' },
} as const;
const historyScope = `FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
  LEFT JOIN sites st ON st.id=cp.site_id`;
const historyFilter = `WHERE c.id=$1
  AND ($2::bigint[] IS NULL OR (st.id=ANY($2::bigint[]) AND st.operator_id=$3))`;
// T226: history is paged and filtered on the server (page, page_size 1–100, default 50), newest
// first. `total` counts the filtered rows. status-history takes previous_status (LAG) and
// unexpected_total over the WHOLE history of the connector, before any filter or page, so the
// "from" column stays right on every page and the abnormal-transition count is a fact of the gun.
type HistoryFilter = { key: string; values?: readonly string[]; where: (p: string) => string };
const history = {
  'status-history': {
    rows: `SELECT id,connector_no,status,error_code,vendor_error_code,info,cp_timestamp,received_at,
      unexpected_transition,LAG(status) OVER (PARTITION BY connector_id ORDER BY received_at,id)
      AS previous_status FROM connector_status_events WHERE connector_id=$1`,
    order: 'received_at DESC,id DESC',
    time: 'received_at',
    totals: `,(SELECT count(*) FROM connector_status_events
      WHERE connector_id=$1 AND unexpected_transition)::text AS unexpected_total`,
    filters: [
      {
        key: 'to_status',
        values: connectorStatusEnum.enumValues,
        where: (p: string) => `status::text=${p}`,
      },
    ] as HistoryFilter[],
  },
  'admin-events': {
    rows: `SELECT id,kind,"before","after",actor_user_id::text,reason,at
      FROM connector_admin_events WHERE connector_id=$1`,
    order: 'id DESC',
    time: 'at',
    totals: '',
    filters: [
      {
        key: 'kind',
        values: ['suspend', 'resume', 'specs_change'],
        where: (p: string) => `kind=${p}`,
      },
    ] as HistoryFilter[],
  },
  'fault-reports': {
    rows: `SELECT id,report_no::text,description,reported_at,fault_event_id::text,cleared_at
      FROM fault_reports WHERE connector_id=$1`,
    order: 'reported_at DESC,id DESC',
    time: 'reported_at',
    totals: '',
    filters: [
      {
        key: 'cleared',
        values: ['true', 'false'],
        where: (p: string) => `(cleared_at IS NOT NULL)=${p}::boolean`,
      },
    ] as HistoryFilter[],
  },
} as const;
type Action = keyof typeof transitions | keyof typeof history;

export function matchConnectorOperations(pathname: string) {
  const match =
    /^\/api\/(operator|admin)\/v1\/connectors\/([1-9][0-9]{0,18})\/(suspend|resume|status-history|admin-events|fault-reports)$/.exec(
      pathname,
    );
  if (!match) return null;
  const action = match[3] as Action;
  return {
    role: match[1] === 'admin' ? ('admin' as const) : ('operator_staff' as const),
    id: match[2]!,
    action,
    method: action === 'suspend' || action === 'resume' ? 'POST' : 'GET',
  };
}

export function connectorAdminReason(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 500)
    throw new AuthError(400, 'invalid_input');
  return value.trim();
}

export async function runConnectorOperation(
  db: Db,
  route: NonNullable<ReturnType<typeof matchConnectorOperations>>,
  principal: Principal,
  body: Record<string, unknown> | undefined,
  registry?: ConnectionRegistry,
  query?: URLSearchParams,
) {
  const { id, action } = route;
  if (BigInt(id) > 9223372036854775807n) throw new AuthError(400, 'invalid_input');
  // T246: the stations the request covers (null = Admin, every station).
  const site = principal.role === 'operator_staff' ? scopeSites(principal) : null;
  const siteList = `{${(site ?? []).join(',')}}`;
  if (action !== 'suspend' && action !== 'resume') {
    const visible = await db.$client.query(`SELECT 1 ${historyScope} ${historyFilter}`, [
      id,
      site,
      principal.operatorId,
    ]);
    if (!visible.rowCount) throw new AuthError(404, 'not_found');
    // Scope first (404), then the query: page / page_size, from / to (RFC 3339, from < to) and the
    // route's own filter, each once; anything else is 400.
    const spec = history[action];
    const q = query ?? new URLSearchParams();
    const { page, pageSize, filters } = collectionPage(q, [
      ...spec.filters.map((f) => f.key),
      'from',
      'to',
    ]);
    const values: unknown[] = [id];
    const conditions: string[] = [];
    for (const f of spec.filters) {
      const value = q.get(f.key);
      if (value === null) continue;
      if (f.values && !f.values.includes(value)) throw new AuthError(400, 'invalid_input');
      values.push(value);
      conditions.push(f.where(`$${values.length}`));
    }
    for (const key of ['from', 'to'] as const) {
      if (!filters[key]) continue;
      values.push(filters[key]);
      conditions.push(`${spec.time} ${key === 'from' ? '>=' : '<'} $${values.length}::timestamptz`);
    }
    values.push(pageSize, (page - 1) * pageSize);
    const { rows } = await db.$client.query(
      `WITH h AS (${spec.rows}),
      filtered AS (SELECT * FROM h${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''}),
      totals AS (SELECT count(*)::text AS total${spec.totals} FROM filtered)
      SELECT totals.*,p.* FROM totals
      LEFT JOIN LATERAL (SELECT * FROM filtered ORDER BY ${spec.order}
        LIMIT $${values.length - 1} OFFSET $${values.length}) p ON true
      ORDER BY ${spec.order
        .split(',')
        .map((key) => `p.${key}`)
        .join(',')}`,
      values,
    );
    const { total, unexpected_total } = rows[0];
    return {
      // LEFT JOIN keeps the totals row when the page is empty.
      items: rows
        .filter((row) => row.id !== null)
        .map(({ total: _total, unexpected_total: _unexpected, ...row }) => ({
          ...row,
          id: String(row.id),
        })),
      total: Number(total),
      page,
      page_size: pageSize,
      ...(action === 'status-history' ? { unexpected_total: Number(unexpected_total) } : {}),
    };
  }
  if (principal.role !== 'operator_staff') throw new AuthError(403, 'forbidden');
  if (!body || Object.keys(body).length !== 1) throw new AuthError(400, 'invalid_input');
  const reason = connectorAdminReason(body.reason);
  const transition = transitions[action];
  const point = await db.transaction(async (tx) => {
    const [gun] = (
      await tx.execute<{
        charge_point_id: string;
        connector_no: number;
        operational_status: string;
      }>(sql`SELECT c.charge_point_id::text,c.connector_no,c.operational_status
      FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
      WHERE c.id=${id} AND cp.site_id = ANY(${siteList}::bigint[]) FOR UPDATE OF c`)
    ).rows;
    if (!gun) throw new AuthError(404, 'not_found');
    const [cp] = (
      await tx.execute<{ serial_number: string; lifecycle: string }>(sql`
      SELECT cp.serial_number,cp.lifecycle FROM charge_points cp
      JOIN sites st ON st.id=cp.site_id
      WHERE cp.id=${gun.charge_point_id} AND cp.site_id = ANY(${siteList}::bigint[])
        AND st.operator_id=${principal.operatorId} FOR UPDATE OF cp`)
    ).rows;
    if (!cp) throw new AuthError(404, 'not_found');
    if (cp.lifecycle === 'disabled' || cp.lifecycle === 'decommissioned')
      throw new AuthError(409, 'charge_point_unavailable');
    if (gun.operational_status !== transition.from) throw new AuthError(409, 'invalid_transition');
    const busy = await tx.execute(sql`
      SELECT 1 FROM sessions WHERE connector_id=${id} AND received_stopped_at IS NULL
        AND status IN ('pending','active','paused','stopping','orphaned')
      UNION ALL
      SELECT 1 FROM driver_charge_intents WHERE connector_id=${id}
        AND connector_released_at IS NULL AND state NOT IN ('rejected','settled','released')
      LIMIT 1`);
    if (busy.rows.length) throw new AuthError(409, 'session_running');
    await tx.execute(
      sql`UPDATE connectors SET operational_status=${transition.to},updated_at=now() WHERE id=${id}`,
    );
    await tx.execute(sql`INSERT INTO connector_admin_events (connector_id,kind,"before","after",actor_user_id,reason)
      VALUES (${id},${action},jsonb_build_object('operational_status',${transition.from}::text),
        jsonb_build_object('operational_status',${transition.to}::text),${principal.userId},${reason})`);
    return { ...gun, ...cp };
  });
  const warnings = (await registry
    ?.syncAvailability(
      point.charge_point_id,
      point.serial_number,
      'in_service',
      principal.userId,
      undefined,
      { connectorNo: point.connector_no, status: transition.to },
    )
    .catch(() => ['change_availability_unconfirmed'])) ?? ['change_availability_timeout'];
  return {
    connector_id: id,
    operational_status: transition.to,
    ...(warnings.length ? { warnings } : {}),
  };
}
