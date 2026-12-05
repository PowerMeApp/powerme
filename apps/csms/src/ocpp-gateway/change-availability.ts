import type { Db } from '../db/db.module.js';
import { recoveryHoldsConnector } from '../sessions/availability.js';
import type { OcppClientLike } from './connection-registry.js';

export async function dispatchChangeAvailability(
  db: Db,
  commandId: number,
  client: OcppClientLike | undefined,
  timeoutMs: number,
) {
  const command = (
    await db.$client.query(
      `SELECT r.payload,
      (r.payload->>'type' <> 'Operative' OR (cp.lifecycle='in_service'
        AND (st.id IS NULL OR st.status='active') AND
        NOT EXISTS (SELECT 1 FROM connectors c WHERE c.charge_point_id=cp.id
          AND (r.connector_no=0 OR r.connector_no=c.connector_no) AND
          (c.operational_status='suspended' OR ${recoveryHoldsConnector('$1::bigint')}))))
        AS permitted
      FROM remote_commands r JOIN charge_points cp ON cp.id=r.charge_point_id
      LEFT JOIN sites st ON st.id=cp.site_id WHERE r.id=$1`,
      [commandId],
    )
  ).rows[0]!;
  let response: unknown = null;
  let status: 'accepted' | 'scheduled' | 'rejected' | 'timeout' = 'timeout';
  if (!command.permitted) {
    status = 'rejected';
    response = { status: 'Rejected', reason: 'administratively_unavailable' };
  } else
    try {
      response = await client?.call('ChangeAvailability', command.payload, {
        callTimeoutMs: timeoutMs,
      });
      if ((response as { status?: string })?.status === 'Accepted') status = 'accepted';
      else if ((response as { status?: string })?.status === 'Scheduled') status = 'scheduled';
      else if ((response as { status?: string })?.status === 'Rejected') status = 'rejected';
    } catch {
      // The station may still have received the command; preserve the unknown outcome.
    }
  await db.$client.query(
    `UPDATE remote_commands SET status=$2::remote_command_status,response=$3,
      responded_at=now(),error=$4,updated_at=now() WHERE id=$1 AND status='sent'`,
    [
      commandId,
      status === 'scheduled' ? 'accepted' : status,
      JSON.stringify(response),
      status === 'scheduled' ? 'scheduled' : status === 'timeout' ? 'outcome_unknown' : null,
    ],
  );
  return status;
}
