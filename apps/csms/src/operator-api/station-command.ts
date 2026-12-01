import { createHash } from 'node:crypto';
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { AuthError } from '../users/auth.js';
import type { Principal } from '../users/roles-guard.js';

export async function stationCommand(
  db: Db,
  registry: ConnectionRegistry | undefined,
  actor: Principal,
  id: string,
  action: 'reset' | 'stop' | 'driver',
  body: Record<string, unknown>,
) {
  const p = (
    await db.$client.query(
      // T209 (BR-P58): only a charge point of the caller's site; another one is 404.
      'SELECT p.serial_number FROM charge_points p WHERE p.id=$1 AND p.site_id=$2',
      [id, actor.siteId],
    )
  ).rows[0];
  if (!p) throw new AuthError(404, 'not_found');
  if (action === 'driver') {
    if (Object.keys(body).length !== 1 || typeof body.email !== 'string' || body.email.length > 254)
      throw new AuthError(400, 'invalid_input');
    const vehicles = await db.$client.query(
      `SELECT u.id::text AS driver_id,u.full_name,v.id::text AS vehicle_id,v.plate_number,m.model_name FROM users u JOIN vehicles v ON v.driver_id=u.id JOIN vehicle_models m ON m.id=v.vehicle_model_id WHERE u.role='driver' AND lower(u.email)=lower($1) AND u.account_status='active' AND v.removed_at IS NULL ORDER BY v.is_default DESC,v.id`,
      [body.email.trim()],
    );
    return { vehicles: vehicles.rows };
  }
  if (
    typeof body.request_id !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(body.request_id) ||
    Object.keys(body).length !== (action === 'reset' ? 1 : 2)
  )
    throw new AuthError(400, 'invalid_input');
  const key = createHash('sha256')
    .update(`staff:${actor.userId}:${id}:${action}:${body.request_id}`)
    .digest('hex');
  const prior = async () =>
    (
      await db.$client.query(
        'SELECT id::text AS command_id,status FROM remote_commands WHERE idempotency_key=$1',
        [key],
      )
    ).rows[0];
  const old = await prior();
  if (old) return old;
  const conn = registry?.get(p.serial_number);
  if (!conn) throw new AuthError(409, 'station_offline');
  const open = (
    await db.$client.query(
      "SELECT id,connector_no,transaction_no,status FROM sessions WHERE charge_point_id=$1 AND status IN ('pending','active','paused','stopping','orphaned') AND received_stopped_at IS NULL",
      [id],
    )
  ).rows;
  if (action === 'reset' && open.length) throw new AuthError(409, 'sessions_active');
  if (action === 'reset') {
    const pending = await db.$client.query(
      "SELECT 1 FROM driver_charge_intents i JOIN connectors c ON c.id=i.connector_id WHERE c.charge_point_id=$1 AND i.session_id IS NULL AND i.state IN ('sent','accepted','unknown') LIMIT 1",
      [id],
    );
    if (pending.rowCount) throw new AuthError(409, 'sessions_active');
  }
  const session = open.find((s) => s.id === body.session_id);
  if (action === 'stop' && !session) throw new AuthError(409, 'session_not_stoppable');
  const method = action === 'reset' ? 'Reset' : 'RemoteStopTransaction';
  const payload =
    action === 'reset' ? { type: 'Soft' } : { transactionId: session!.transaction_no };
  const inserted = (
    await db.$client.query(
      `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,requested_by,idempotency_key,sent_at) VALUES($1,$2,$3,$4,'sent',$5,$6,now()) ON CONFLICT DO NOTHING RETURNING id`,
      [id, session?.connector_no ?? null, method, payload, actor.userId, key],
    )
  ).rows[0];
  if (!inserted) return prior();
  let status = 'failed';
  let response: unknown = null;
  try {
    response = await conn.client.call(method, payload, { timeoutMs: 15000 });
    const answer = (response as { status?: string } | null)?.status;
    if (answer === 'Accepted' || answer === 'Rejected') status = answer.toLowerCase();
  } catch (error) {
    if (error instanceof Error && /timeout|timed out/i.test(error.name + ' ' + error.message))
      status = 'timeout';
  }
  await db.$client.query(
    "UPDATE remote_commands SET status=$2::text::remote_command_status,response=$3,responded_at=CASE WHEN $2::text='timeout' THEN NULL ELSE now() END,updated_at=now() WHERE id=$1 AND status='sent'",
    [inserted.id, status, response],
  );
  return { command_id: String(inserted.id), status };
}
