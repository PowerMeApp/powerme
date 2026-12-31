import { randomUUID } from 'node:crypto';
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { DriverApiError } from '../driver/driver-auth.js';
import { AuthError } from '../users/auth.js';
import { chargeTransaction } from './charge-sql.js';

export const CANCELLATION_CLOCK_TOLERANCE_MS = 1000;

export function cancellationExpiryReason(action: { cause: string; result: string }) {
  if (action.cause === 'operator') return 'operator_cancel_unconfirmed_expiry';
  if (action.result === 'accepted') return 'driver_cancel_receipt_missing';
  return null;
}

interface CancellationInput {
  cause: 'driver' | 'operator';
  actor: string;
  number: string;
  reason?: string;
  key?: string;
  operatorId?: string;
  /** T246: the stations the Operator request covers; the booking's station must be one of them. */
  siteIds?: string[];
}

export async function requestCancellation(
  db: Db,
  registry: ConnectionRegistry | undefined,
  input: CancellationInput,
) {
  const error = (code: string) =>
    input.cause === 'operator' ? new AuthError(409, code) : new DriverApiError(409, code);
  const prepared = await chargeTransaction(db, async (c) => {
    const seed = (
      await c.query(
        `SELECT r.*,cp.serial_number,x.connector_no,now() AS db_now FROM reservations r
       JOIN connectors x ON x.id=r.connector_id JOIN charge_points cp ON cp.id=x.charge_point_id
       WHERE r.reservation_no=$1 AND ($2::bigint IS NULL OR r.driver_id=$2)`,
        [input.number, input.cause === 'driver' ? input.actor : null],
      )
    ).rows[0];
    if (!seed) throw new DriverApiError(404, 'reservation_not_found');
    await c.query('SELECT id FROM credit_accounts WHERE driver_id=$1 FOR UPDATE', [seed.driver_id]);
    const r = {
      ...seed,
      ...(
        await c.query('SELECT *,now() AS db_now FROM reservations WHERE id=$1 FOR UPDATE', [
          seed.id,
        ])
      ).rows[0],
    };
    if (input.cause === 'operator') {
      const actor = (
        await c.query(
          `SELECT u.role,u.account_status,s.operator_id::text,o.status AS operator_status,
          st.operator_user_id::text AS assigned_user,
          cp.site_id::text AS booking_site,st.operator_id::text AS booking_operator
         FROM users u JOIN operator_staff s ON s.user_id=u.id JOIN operators o ON o.id=s.operator_id
         JOIN connectors x ON x.id=$2 JOIN charge_points cp ON cp.id=x.charge_point_id JOIN sites st ON st.id=cp.site_id
         WHERE u.id=$1 FOR SHARE OF u,s,o,cp,st`,
          [input.actor, r.connector_id],
        )
      ).rows[0];
      if (
        !actor ||
        actor.role !== 'operator_staff' ||
        actor.account_status !== 'active' ||
        actor.operator_status !== 'active'
      )
        throw new AuthError(403, 'forbidden');
      if (
        actor.operator_id !== input.operatorId ||
        actor.assigned_user !== input.actor ||
        !input.siteIds?.includes(String(actor.booking_site)) ||
        actor.operator_id !== actor.booking_operator
      )
        throw new AuthError(404, 'reservation_not_found');
    }
    const previous = (
      await c.query(
        'SELECT * FROM reservation_cancellations WHERE reservation_id=$1 ORDER BY requested_at DESC,id DESC',
        [r.id],
      )
    ).rows;
    if (input.key) {
      const replay = previous.find((a) => a.request_key === input.key);
      if (replay) {
        if (
          replay.actor_id !== input.actor ||
          replay.reason !== input.reason ||
          replay.cause !== input.cause
        )
          throw error('idempotency_conflict');
        return { r, action: replay, send: false };
      }
      if (previous.some((a) => a.cause === 'operator' && a.reason !== input.reason))
        throw error('cancellation_payload_conflict');
    }
    if (r.status !== 'active' || r.expires_at <= r.db_now) throw error('reservation_terminal');
    const pending = previous.find((a) => ['pending', 'unknown', 'accepted'].includes(a.result));
    if (pending) {
      if (pending.cause !== input.cause || input.cause === 'operator')
        throw error('cancellation_pending');
      return { r, action: pending, send: false };
    }
    const action = (
      await c.query(
        `INSERT INTO reservation_cancellations(id,reservation_id,actor_id,cause,reason,request_key)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
        [randomUUID(), r.id, input.actor, input.cause, input.reason ?? null, input.key ?? null],
      )
    ).rows[0];
    await c.query(
      "INSERT INTO reservation_events(reservation_id,event,cancellation_id) VALUES($1,'cancellation_requested',$2)",
      [r.id, action.id],
    );
    return { r, action, send: true };
  });
  const { r, action } = prepared;
  if (prepared.send) {
    const connection = registry?.get(r.serial_number);
    let result = connection ? 'unknown' : 'offline';
    let evidence:
      | { actionId?: string; number?: number; gun?: number; outcome?: string; at?: number }
      | undefined;
    if (connection) {
      try {
        if (input.cause === 'driver') {
          const reply = await connection.client.call(
            'CancelReservation',
            { reservationId: Number(input.number) },
            { callTimeoutMs: 10000 },
          );
          const status = (reply as { status?: string })?.status;
          if (status === 'Accepted') result = 'accepted';
          else if (status === 'Rejected') result = 'rejected';
        } else {
          const reply = (await connection.client.call(
            'DataTransfer',
            {
              vendorId: 'vn.powerme.reservation',
              messageId: 'Cancel',
              data: JSON.stringify({
                actionId: action.id,
                number: Number(input.number),
                gun: r.connector_no,
              }),
            },
            { callTimeoutMs: 10000 },
          )) as { status?: string; data?: string };
          if (['Rejected', 'UnknownVendorId', 'UnknownMessageId'].includes(reply?.status ?? ''))
            result = 'rejected';
          if (reply?.status === 'Accepted' && typeof reply.data === 'string') {
            const parsed = JSON.parse(reply.data);
            if (
              parsed?.actionId === action.id &&
              parsed.number === Number(input.number) &&
              parsed.gun === r.connector_no &&
              parsed.outcome === 'cancelled' &&
              Number.isSafeInteger(parsed.at)
            )
              evidence = parsed;
          }
        }
      } catch {
        // Persist uncertainty; only explicit rejection or no dispatch permits a new attempt.
      }
    }
    await chargeTransaction(db, async (c) => {
      await c.query('SELECT id FROM credit_accounts WHERE driver_id=$1 FOR UPDATE', [r.driver_id]);
      const current = (
        await c.query(
          'SELECT *,clock_timestamp() AS db_now FROM reservations WHERE id=$1 FOR UPDATE',
          [r.id],
        )
      ).rows[0];
      const a = (
        await c.query('SELECT * FROM reservation_cancellations WHERE id=$1 FOR UPDATE', [action.id])
      ).rows[0];
      if (!['pending', 'unknown', 'accepted'].includes(a.result)) return;
      if (current.status !== 'active') {
        await c.query("UPDATE reservation_cancellations SET result='superseded' WHERE id=$1", [
          action.id,
        ]);
        return;
      }
      if (
        evidence &&
        evidence.at! >= a.requested_at.getTime() - CANCELLATION_CLOCK_TOLERANCE_MS &&
        evidence.at! < current.expires_at.getTime() &&
        evidence.at! <= current.db_now.getTime() + CANCELLATION_CLOCK_TOLERANCE_MS
      ) {
        await c.query(
          "UPDATE reservations SET status='voided',updated_at=now(),status_occurred_at=to_timestamp($2/1000.0) WHERE id=$1",
          [r.id, Math.max(evidence.at!, a.requested_at.getTime())],
        );
        result = 'cancelled';
      }
      await c.query('UPDATE reservation_cancellations SET result=$2 WHERE id=$1', [
        action.id,
        result,
      ]);
    });
  }
  const current = (
    await db.$client.query(
      'SELECT id,cause,reason,result,requested_at FROM reservation_cancellations WHERE id=$1',
      [action.id],
    )
  ).rows[0];
  return {
    reservation_no: Number(input.number),
    action:
      input.cause === 'operator'
        ? current
        : {
            id: current.id,
            cause: current.cause,
            result: current.result,
            requested_at: current.requested_at,
          },
    outcome:
      input.cause === 'driver' && current.result === 'accepted'
        ? 'cancel_accepted'
        : current.result,
  };
}

/** Database time and SKIP LOCKED make restarts and concurrent schedulers safe without resending. */
export async function sweepReservations(db: Db) {
  return chargeTransaction(db, async (c) => {
    const candidates = (
      await c.query(
        `SELECT r.id,r.driver_id FROM reservations r WHERE r.status='active' AND r.expires_at<=now()
       AND (r.delivery_state IN ('pending_dispatch','unknown') OR EXISTS (
         SELECT 1 FROM reservation_cancellations a WHERE a.reservation_id=r.id
           AND a.result IN ('pending','unknown','accepted') AND (a.cause='operator' OR a.result='accepted')))
       ORDER BY r.expires_at,r.id LIMIT 100`,
      )
    ).rows;
    let count = 0;
    for (const row of candidates) {
      const account = await c.query(
        'SELECT id FROM credit_accounts WHERE driver_id=$1 FOR UPDATE SKIP LOCKED',
        [row.driver_id],
      );
      if (!account.rowCount) continue;
      const locked = (
        await c.query(
          "SELECT * FROM reservations WHERE id=$1 AND status='active' AND expires_at<=now() FOR UPDATE SKIP LOCKED",
          [row.id],
        )
      ).rows[0];
      if (!locked) continue;
      const a = (
        await c.query(
          "SELECT cause,result FROM reservation_cancellations WHERE reservation_id=$1 AND result IN ('pending','unknown','accepted') FOR UPDATE",
          [row.id],
        )
      ).rows[0];
      const expiryReason = a && cancellationExpiryReason(a);
      if (!expiryReason && !['pending_dispatch', 'unknown'].includes(locked.delivery_state))
        continue;
      await c.query(
        "UPDATE reservations SET status='voided',expiry_reason=$2,updated_at=now(),status_occurred_at=expires_at WHERE id=$1 AND status='active'",
        [row.id, expiryReason ?? 'reserve_unconfirmed_expiry'],
      );
      await c.query(
        "UPDATE reservation_cancellations SET result='expired_unconfirmed' WHERE reservation_id=$1 AND result IN ('pending','unknown','accepted')",
        [row.id],
      );
      count++;
    }
    return count;
  });
}
