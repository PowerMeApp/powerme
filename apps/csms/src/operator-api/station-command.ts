import { createHash } from 'node:crypto';
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { AuthError } from '../users/auth.js';
import {
  driverMatchParams,
  driverMatchSql,
  maskEmail,
  maskName,
  maskPlate,
} from '../users/pii-mask.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';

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
      // T246: only a charge point of the request's stations; another one is 404.
      `SELECT p.serial_number FROM charge_points p JOIN sites st ON st.id=p.site_id
       WHERE p.id=$1 AND p.site_id=ANY($2::bigint[]) AND st.operator_id=$3`,
      [id, scopeSites(actor), actor.operatorId],
    )
  ).rows[0];
  if (!p) throw new AuthError(404, 'not_found');
  if (action === 'driver') return driverSearch(db, body);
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
    response = await conn.client.call(method, payload, { callTimeoutMs: 15000 });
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

const VEHICLE_SQL = `SELECT u.id::text AS driver_id,u.full_name,u.email,v.id::text AS vehicle_id,
    v.plate_number,m.model_name,v.is_default
  FROM users u JOIN vehicles v ON v.driver_id=u.id AND v.removed_at IS NULL
  JOIN vehicle_models m ON m.id=v.vehicle_model_id
  WHERE u.role='driver' AND u.account_status='active'`;

/**
 * FR-10 "Bắt đầu sạc hộ": find the driver and their vehicles.
 * - `{ query }` (T226, autosuggest): 2–254 characters; active drivers with at least one vehicle;
 *   at most 10 drivers, same rules as the assign-driver search
 *   (`UnattributedSessionService.assignmentOptions`). → `{ items: [{driver, vehicles[]}] }`.
 *   T236: exact email / phone / plate / RFID UID or part of the name (`driverMatchSql`).
 * - `{ email }` (before T226): exact email. → `{ vehicles: [...] }`, one row per vehicle.
 * T236: name, email and plate in both answers are masked (pii-mask.ts).
 */
async function driverSearch(db: Db, body: Record<string, unknown>) {
  const keys = Object.keys(body);
  if (keys.length === 1 && typeof body.email === 'string' && body.email.length <= 254) {
    const vehicles = await db.$client.query(
      `SELECT driver_id,full_name,vehicle_id,plate_number,model_name FROM (${VEHICLE_SQL}
         AND lower(u.email)=lower($1) ORDER BY v.is_default DESC,v.id) x`,
      [body.email.trim()],
    );
    return {
      vehicles: vehicles.rows.map((v) => ({
        ...v,
        full_name: maskName(v.full_name),
        plate_number: maskPlate(v.plate_number),
      })),
    };
  }
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  if (keys.length !== 1 || query.length < 2 || query.length > 254)
    throw new AuthError(400, 'invalid_input');
  const { rows } = await db.$client.query<{
    driver_id: string;
    full_name: string;
    email: string;
    vehicle_id: string;
    plate_number: string;
    model_name: string;
    is_default: boolean;
  }>(
    `WITH found AS (
       SELECT u.id FROM users u
       WHERE u.role='driver' AND u.account_status='active'
         AND ${driverMatchSql('u', 1)}
         AND EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id=u.id AND v.removed_at IS NULL)
       ORDER BY u.full_name,u.id LIMIT 10)
     ${VEHICLE_SQL} AND u.id IN (SELECT id FROM found)
     ORDER BY u.full_name,u.id,v.is_default DESC,v.id`,
    driverMatchParams(query),
  );
  const items: {
    driver_id: string;
    full_name: string;
    email: string;
    vehicles: {
      vehicle_id: string;
      plate_number: string;
      model_name: string;
      is_default: boolean;
    }[];
  }[] = [];
  for (const r of rows) {
    let d = items.at(-1);
    if (d?.driver_id !== r.driver_id) {
      d = {
        driver_id: r.driver_id,
        full_name: maskName(r.full_name)!,
        email: maskEmail(r.email)!,
        vehicles: [],
      };
      items.push(d);
    }
    d.vehicles.push({
      vehicle_id: r.vehicle_id,
      plate_number: maskPlate(r.plate_number)!,
      model_name: r.model_name,
      is_default: r.is_default,
    });
  }
  return { items };
}
