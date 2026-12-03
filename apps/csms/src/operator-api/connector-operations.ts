import { sql } from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { AuthError } from '../users/auth.js';
import { requireSite, type Principal } from '../users/roles-guard.js';

const transitions = {
  suspend: { from: 'operative', to: 'suspended' },
  resume: { from: 'suspended', to: 'operative' },
} as const;
const historyScope = `FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
  LEFT JOIN sites st ON st.id=cp.site_id`;
const historyFilter = `WHERE c.id=$1 AND ($2::bigint IS NULL OR (st.id=$2 AND st.operator_id=$3))`;
const history = {
  'status-history': `SELECT h.id::text,h.connector_no,h.status,h.error_code,h.vendor_error_code,h.info,
    h.cp_timestamp,h.received_at,h.unexpected_transition ${historyScope}
    LEFT JOIN connector_status_events h ON h.connector_id=c.id
    ${historyFilter} ORDER BY h.received_at DESC,h.id DESC LIMIT 100`,
  'admin-events': `SELECT h.id::text,h.kind,h."before",h."after",h.actor_user_id::text,h.reason,h.at
    ${historyScope} LEFT JOIN connector_admin_events h ON h.connector_id=c.id
    ${historyFilter} ORDER BY h.id DESC LIMIT 100`,
  'fault-reports': `SELECT h.id::text,h.report_no::text,h.description,h.reported_at,h.fault_event_id::text,h.cleared_at
    ${historyScope} LEFT JOIN fault_reports h ON h.connector_id=c.id
    ${historyFilter} ORDER BY h.reported_at DESC,h.id DESC LIMIT 100`,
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
) {
  const { id, action } = route;
  if (BigInt(id) > 9223372036854775807n) throw new AuthError(400, 'invalid_input');
  const site = principal.role === 'operator_staff' ? requireSite(principal) : null;
  if (action !== 'suspend' && action !== 'resume') {
    const { rows } = await db.$client.query(history[action], [id, site, principal.operatorId]);
    if (!rows.length) throw new AuthError(404, 'not_found');
    // LEFT JOIN retains an authorized connector even when its history is empty.
    return { items: rows[0].id === null ? [] : rows };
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
      WHERE c.id=${id} AND cp.site_id=${site} FOR UPDATE OF c`)
    ).rows;
    if (!gun) throw new AuthError(404, 'not_found');
    const [cp] = (
      await tx.execute<{ serial_number: string; lifecycle: string }>(sql`
      SELECT cp.serial_number,cp.lifecycle FROM charge_points cp
      JOIN sites st ON st.id=cp.site_id
      WHERE cp.id=${gun.charge_point_id} AND cp.site_id=${site}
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
