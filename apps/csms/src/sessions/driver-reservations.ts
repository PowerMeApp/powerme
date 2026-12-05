import {
  bookingNumber,
  bookingDatabaseId,
  bookingStatuses,
  queryError,
  reservationPage,
  reservationFilter,
  reservationCollection,
  type ReservationCollection,
} from './reservation-collections.js';
import {
  CANCELLATION_CLOCK_TOLERANCE_MS,
  cancellationExpiryReason,
  requestCancellation,
  sweepReservations,
} from './reservation-cancellation.js';
import { reservationDetail } from './reservation-detail.js';
import { createHash, randomInt } from 'node:crypto';
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import { CreditLedgerService } from '../billing/credit-ledger.service.js';
import { DriverApiError } from '../driver/driver-auth.js';
import { availableCreditSql, unresolvedRfidSql } from './credit-availability.js';
import { chargeTransaction } from './charge-sql.js';
import {
  availableConnector,
  freshConnectorStatus,
  matchingVehicleConnector,
} from './availability.js';

import { driverTariffPreviews, type TariffBand } from './tariff-preview.js';

const hold = 20000;
export const RESERVATION_PREVIEW_POLICY = Object.freeze({
  held_vnd: hold,
  late_cancel_fee_vnd: hold / 2,
  no_show_fee_vnd: hold,
  free_cancel_grace_seconds: 60,
  late_cancel_window_seconds: 300,
  policy_version: 'eta-tariff-v1',
});

export function bookingWindow(etaSeconds: number, band: TariffBand) {
  if (!Number.isFinite(etaSeconds) || etaSeconds < 0)
    throw new DriverApiError(503, 'eta_unavailable');
  const buffer = band === 'peak' ? 5 : 3;
  const minutes = Math.max(5, Math.ceil(etaSeconds / 60) + buffer);
  return {
    eta_seconds: etaSeconds,
    buffer_minutes: buffer,
    hold_minutes: minutes,
    eligible: minutes <= 15,
  };
}
export function lateCancellation(start: number, end: number, at: number) {
  return (
    at - start >= RESERVATION_PREVIEW_POLICY.free_cancel_grace_seconds * 1000 &&
    end - at <= RESERVATION_PREVIEW_POLICY.late_cancel_window_seconds * 1000
  );
}

const conflict = (code: string) => new DriverApiError(409, code);
export class DriverReservations {
  constructor(
    private db: Db,
    private registry: ConnectionRegistry,
    private stationStaleAfterMs: number,
    private testDurationSeconds?: number,
  ) {}
  async quote(site: string, eta: number) {
    const tariff = (await driverTariffPreviews(this.db.$client, [site])).get(site)?.current;
    if (!tariff) throw conflict('tariff_unavailable');
    return { ...bookingWindow(eta, tariff.band), ...RESERVATION_PREVIEW_POLICY };
  }
  async create(driver: string, connector: string, vehicle: string, site: string, eta: number) {
    const row = await chargeTransaction(this.db, async (c) => {
      const gun = (
        await c.query(
          `SELECT cp.serial_number,cp.site_id,c.connector_no FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
         JOIN sites st ON st.id=cp.site_id JOIN operators o ON o.id=st.operator_id AND o.status='active'
         JOIN vehicles v ON v.id=$3 AND v.driver_id=$1 AND v.removed_at IS NULL
         JOIN vehicle_model_connector_types vmct ON ${matchingVehicleConnector('v.vehicle_model_id')}
         WHERE c.id=$2 AND c.status='Available' AND cp.is_online
           AND ${availableConnector} AND ${freshConnectorStatus('$4')}
         FOR UPDATE OF c`,
          [driver, connector, vehicle, this.stationStaleAfterMs],
        )
      ).rows[0];
      if (!gun || String(gun.site_id) !== site || !this.registry.get(gun.serial_number))
        throw conflict('connector_unavailable');
      const tariff = (await driverTariffPreviews(c, [site])).get(site)?.current;
      if (!tariff) throw conflict('tariff_unavailable');
      const window = bookingWindow(eta, tariff.band);
      if (!window.eligible) throw conflict('reservation_too_far');
      const account = (
        await c.query(
          "SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1 AND status='active' FOR UPDATE",
          [driver],
        )
      ).rows[0];
      if (!account) throw conflict('credit_unavailable');
      // T228: auth checked users before this transaction, without a lock. Admin close keeps the
      // wallet `active` but holds its lock until `users = closed` commits, so re-read users here
      // (no users lock: wallet → users, as in closure).
      const user = (
        await c.query<{ s: string }>('SELECT account_status::text AS s FROM users WHERE id=$1', [
          driver,
        ])
      ).rows[0];
      if (user?.s !== 'active') throw new DriverApiError(403, 'account_locked');
      const cancellations = (
        await c.query(
          `SELECT count(*) AS count FROM reservations r JOIN connectors x ON x.id=r.connector_id
        JOIN charge_points p ON p.id=x.charge_point_id WHERE r.driver_id=$1 AND p.site_id=$2 AND r.status='cancelled_free'
        AND r.updated_at > now()-interval '60 minutes' HAVING max(r.updated_at)>now()-interval '30 minutes'`,
          [driver, gun.site_id],
        )
      ).rows[0];
      if (Number(cancellations?.count) >= 2) throw conflict('reservation_cooldown');
      const busy = await c.query(
        `SELECT 1 FROM driver_charge_intents WHERE connector_id=$1 AND connector_released_at IS NULL
        AND state NOT IN ('rejected','released','settled') UNION ALL SELECT 1 FROM sessions WHERE connector_id=$1
        AND status IN ('pending','active','paused','stopping','orphaned') UNION ALL SELECT 1 FROM reservations WHERE connector_id=$1
        AND status='fulfilled' AND status_occurred_at>now()-interval '3 minutes'`,
        [connector],
      );
      if (busy.rowCount) throw conflict('connector_unavailable');
      const funds = (
        await c.query(
          `SELECT ${availableCreditSql('$1', '$2::bigint')} AS available, ${unresolvedRfidSql('$1')} AS unresolved`,
          [driver, account.balance_vnd],
        )
      ).rows[0];
      if (+funds.available < hold || +funds.unresolved) throw conflict('insufficient_credit');
      const booking = (
        await c.query(
          `INSERT INTO reservations(driver_id,connector_id,hold_mode,expires_at,vehicle_id,policy_version,eta_seconds,tariff_band,buffer_minutes,hold_minutes,delivery_state)
        VALUES ($1,$2,'reserve_now',now()+$3*interval '1 second',$4,$9,$5,$6,$7,$8,'pending_dispatch') ON CONFLICT DO NOTHING RETURNING reservation_no,expires_at`,
          [
            driver,
            connector,
            this.testDurationSeconds ?? window.hold_minutes * 60,
            vehicle,
            eta,
            tariff.band,
            window.buffer_minutes,
            window.hold_minutes,
            RESERVATION_PREVIEW_POLICY.policy_version,
          ],
        )
      ).rows[0];
      if (!booking) throw conflict('reservation_conflict');
      return { ...booking, ...gun, window };
    });
    const pin = String(randomInt(1000000)).padStart(6, '0');
    const idTag = createHash('sha256')
      .update(row.reservation_no + ':' + pin)
      .digest('hex')
      .slice(0, 20);
    const connection = this.registry.get(row.serial_number);
    let delivery = connection ? 'unknown' : 'offline';
    if (connection) {
      try {
        const reply = await connection.client.call(
          'ReserveNow',
          {
            connectorId: row.connector_no,
            reservationId: row.reservation_no,
            expiryDate: row.expires_at.toISOString(),
            idTag,
          },
          { callTimeoutMs: 10000 },
        );
        const status = (reply as { status?: string } | undefined)?.status;
        if (status === 'Accepted') delivery = 'accepted';
        else if (['Rejected', 'Faulted', 'Occupied', 'Unavailable'].includes(status ?? ''))
          delivery = 'rejected';
      } catch {
        // Once call starts, transport failure cannot prove non-delivery.
      }
    }
    const current = await chargeTransaction(this.db, async (c) => {
      await c.query('SELECT id FROM credit_accounts WHERE driver_id=$1 FOR UPDATE', [driver]);
      await c.query('SELECT id FROM reservations WHERE reservation_no=$1 FOR UPDATE', [
        row.reservation_no,
      ]);
      await c.query(
        "UPDATE reservations SET status='voided',expiry_reason='reserve_unconfirmed_expiry',updated_at=now(),status_occurred_at=expires_at WHERE reservation_no=$1 AND status='active' AND expires_at<=now() AND delivery_state IN ('pending_dispatch','unknown')",
        [row.reservation_no],
      );
      await c.query(
        `UPDATE reservations SET delivery_state=$2,
       status=CASE WHEN $2 IN ('rejected','offline') THEN 'voided'::reservation_status ELSE status END,
       updated_at=CASE WHEN $2 IN ('rejected','offline') THEN now() ELSE updated_at END,
       expiry_reason=CASE WHEN $2 IN ('rejected','offline') THEN 'reserve_'||$2 ELSE expiry_reason END
       WHERE reservation_no=$1 AND status='active' AND delivery_state IN ('pending_dispatch','unknown')`,
        [row.reservation_no, delivery],
      );
      return (
        await c.query(
          'SELECT status,delivery_state,expiry_reason FROM reservations WHERE reservation_no=$1',
          [row.reservation_no],
        )
      ).rows[0];
    });
    if (current.status === 'voided' && ['rejected', 'offline'].includes(current.delivery_state))
      throw conflict('reservation_rejected');
    const unknown = current.status === 'active' && current.delivery_state !== 'accepted';
    return {
      reservation_no: row.reservation_no,
      expires_at: row.expires_at,
      held_vnd: current.status === 'active' ? hold : 0,
      outcome:
        current.status !== 'active' ? current.status : unknown ? 'delivery_unknown' : 'accepted',
      status: current.status,
      delivery_state: current.delivery_state,
      expiry_reason: current.expiry_reason,
      ...row.window,
      ...(current.status === 'active' ? { pin } : {}),
    };
  }
  async read(
    driver: string,
    number: string | null,
    status: string | null,
    query?: URLSearchParams,
  ) {
    if (!number) return this.list(driver, query ?? new URLSearchParams(status ? { status } : {}));
    if (!bookingNumber(number)) throw queryError(false);
    const result = await this.db.$client.query(
      `SELECT r.id::text,r.reservation_no,r.status,r.delivery_state,r.expiry_reason,(SELECT jsonb_build_object('cause',a.cause,'result',a.result,'requested_at',a.requested_at,'message_code',a.cause||'_cancellation_'||a.result) FROM reservation_cancellations a WHERE a.reservation_id=r.id ORDER BY a.requested_at DESC,a.id DESC LIMIT 1) AS cancellation,r.created_at,r.expires_at,r.policy_version,r.eta_seconds,r.tariff_band,r.buffer_minutes,r.hold_minutes,cp.display_code,x.connector_no,
      CASE WHEN r.status='active' THEN 20000 ELSE 0 END AS held_vnd, coalesce((SELECT -sum(t.amount_vnd) FROM credit_transactions t JOIN credit_accounts ca ON ca.id=t.credit_account_id WHERE t.reservation_id=r.id AND ca.driver_id=r.driver_id),0)::bigint AS fee_vnd
      FROM reservations r JOIN connectors x ON x.id=r.connector_id JOIN charge_points cp ON cp.id=x.charge_point_id
      WHERE r.driver_id=$1 AND ($2::bigint IS NULL OR r.reservation_no=$2)
      AND ($3::text IS NULL OR r.status::text=$3) ORDER BY r.id DESC LIMIT 100`,
      [driver, number, status],
    );
    if (number && !result.rows.length) throw new DriverApiError(404, 'reservation_not_found');
    return number
      ? { ...result.rows[0], ...(await reservationDetail(this.db, result.rows[0].id, false)) }
      : { items: result.rows };
  }
  async list(driver: string, q: URLSearchParams) {
    const page = reservationPage(q, ['status', 'site_id', 'vehicle_id'], false);
    const status = reservationFilter(q, 'status', bookingStatuses, false);
    const site = q.get('site_id'),
      vehicle = q.get('vehicle_id');
    if ([site, vehicle].some((value) => value !== null && !bookingDatabaseId(value)))
      throw queryError(false);
    const from = `FROM reservations r JOIN connectors x ON x.id=r.connector_id JOIN charge_points cp ON cp.id=x.charge_point_id`;
    const where = `WHERE r.driver_id=$1 AND ($2::text IS NULL OR r.status::text=$2)
      AND ($3::bigint IS NULL OR cp.site_id=$3) AND ($4::bigint IS NULL OR r.vehicle_id=$4)
      AND ($5::date IS NULL OR r.created_at>=($5::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
      AND ($6::date IS NULL OR r.created_at<(($6::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))`;
    const args = [driver, status, site, vehicle, page.from, page.to];
    const total = Number(
      (await this.db.$client.query(`SELECT count(*) ${from} ${where}`, args)).rows[0].count,
    );
    const items = (
      await this.db.$client.query(
        `SELECT r.id::text,r.reservation_no,r.status,r.delivery_state,r.expiry_reason,(SELECT jsonb_build_object('cause',a.cause,'result',a.result,'requested_at',a.requested_at,'message_code',a.cause||'_cancellation_'||a.result) FROM reservation_cancellations a WHERE a.reservation_id=r.id ORDER BY a.requested_at DESC,a.id DESC LIMIT 1) AS cancellation,r.created_at,r.expires_at,r.policy_version,r.eta_seconds,r.tariff_band,r.buffer_minutes,r.hold_minutes,cp.display_code,x.connector_no,
      CASE WHEN r.status='active' THEN 20000 ELSE 0 END AS held_vnd,
      coalesce((SELECT -sum(t.amount_vnd) FROM credit_transactions t JOIN credit_accounts ca ON ca.id=t.credit_account_id WHERE t.reservation_id=r.id AND ca.driver_id=r.driver_id),0)::bigint AS fee_vnd
      ${from} ${where} ORDER BY r.id DESC LIMIT $7 OFFSET $8`,
        [...args, page.page_size, page.offset],
      )
    ).rows;
    return { items, total, page: page.page, page_size: page.page_size };
  }
  async collection(
    driver: string,
    number: string,
    kind: ReservationCollection,
    q: URLSearchParams,
  ) {
    if (!bookingNumber(number)) throw queryError(false);
    const row = (
      await this.db.$client.query(
        'SELECT id::text,history_complete FROM reservations WHERE driver_id=$1 AND reservation_no=$2',
        [driver, number],
      )
    ).rows[0];
    if (!row) throw new DriverApiError(404, 'reservation_not_found');
    const page = await reservationCollection(this.db, row.id, kind, q, false);
    return kind === 'events' ? { ...page, history_complete: row.history_complete } : page;
  }
  async cancel(driver: string, number: string) {
    try {
      const result = await requestCancellation(this.db, this.registry, {
        cause: 'driver',
        actor: driver,
        number,
      });
      if (['unknown', 'rejected', 'offline', 'pending'].includes(result.outcome))
        throw conflict('cancel_unconfirmed');
      return result;
    } catch (error) {
      if (error instanceof DriverApiError && error.code === 'reservation_terminal')
        return this.read(driver, number, null);
      throw error;
    }
  }
  async sweepExpired() {
    return sweepReservations(this.db);
  }
  async receipt(cp: number, data: string) {
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return false;
    }
    if (
      !event ||
      !Number.isSafeInteger(event.gun) ||
      !Number.isSafeInteger(event.number) ||
      !['arrived', 'absent', 'cancelled', 'fault'].includes(event.outcome) ||
      !Number.isSafeInteger(event.at)
    )
      return false;
    return chargeTransaction(this.db, async (c) => {
      const observed = (
        await c.query(
          `SELECT r.*,a.id AS account FROM reservations r JOIN connectors x ON x.id=r.connector_id
        JOIN credit_accounts a ON a.driver_id=r.driver_id WHERE x.charge_point_id=$1 AND x.connector_no=$2 AND r.reservation_no=$3`,
          [cp, event.gun, event.number],
        )
      ).rows[0];
      if (!observed) return false;
      await c.query('SELECT id FROM credit_accounts WHERE id=$1 FOR UPDATE', [observed.account]);
      const r = {
        ...(await c.query('SELECT * FROM reservations WHERE id=$1 FOR UPDATE', [observed.id]))
          .rows[0],
        account: observed.account,
      };
      if (r.status !== 'active') return true;
      const end = r.expires_at.getTime();
      if (event.at < r.created_at.getTime() - 1000 || event.at > Date.now() + 1000) return false;
      if (
        (['arrived', 'cancelled'].includes(event.outcome) && event.at >= end) ||
        (event.outcome === 'absent' && event.at < end)
      )
        return false;
      const intent = (
        await c.query(
          "SELECT * FROM reservation_cancellations WHERE reservation_id=$1 AND result IN ('pending','unknown','accepted') FOR UPDATE",
          [r.id],
        )
      ).rows[0];
      const correlated =
        typeof event.cancelActionId === 'string' && intent?.id === event.cancelActionId;
      if (event.outcome === 'cancelled' && event.cancelActionId && !correlated) return false;
      if (event.outcome === 'cancelled' && intent?.cause === 'operator' && !correlated)
        return false;
      const requestedAt = intent?.requested_at.getTime();
      if (
        event.outcome === 'cancelled' &&
        requestedAt !== undefined &&
        event.at < requestedAt - CANCELLATION_CLOCK_TOLERANCE_MS
      )
        return false;
      const occurredAt =
        event.outcome === 'cancelled' && requestedAt !== undefined
          ? Math.max(event.at, requestedAt)
          : event.at;
      const operator = intent?.cause === 'operator';
      const expiryReason = intent && cancellationExpiryReason(intent);
      if (event.outcome === 'absent' && expiryReason) {
        await c.query(
          "UPDATE reservations SET status='voided',expiry_reason=$2,updated_at=now(),status_occurred_at=expires_at WHERE id=$1",
          [r.id, expiryReason],
        );
        await c.query(
          "UPDATE reservation_cancellations SET result='expired_unconfirmed' WHERE id=$1",
          [intent.id],
        );
        return true;
      }
      if (event.outcome === 'absent' && r.delivery_state !== 'accepted') {
        if (intent)
          await c.query(
            "UPDATE reservation_cancellations SET result='expired_unconfirmed' WHERE id=$1",
            [intent.id],
          );
        await c.query(
          "UPDATE reservations SET status='voided',expiry_reason='reserve_unconfirmed_expiry',updated_at=now(),status_occurred_at=expires_at WHERE id=$1",
          [r.id],
        );
        return true;
      }
      const late =
        !operator &&
        event.outcome === 'cancelled' &&
        lateCancellation(r.created_at.getTime(), end, occurredAt);
      const fee =
        event.outcome === 'absent'
          ? RESERVATION_PREVIEW_POLICY.no_show_fee_vnd
          : late
            ? RESERVATION_PREVIEW_POLICY.late_cancel_fee_vnd
            : 0;
      if (fee)
        await new CreditLedgerService(this.db).post(c, Number(r.account), 'reservation_fee', -fee, {
          reservationId: Number(r.id),
        });
      const status = {
        arrived: 'fulfilled',
        absent: 'expired_no_show',
        cancelled: operator ? 'voided' : late ? 'cancelled_late' : 'cancelled_free',
        fault: 'voided',
      }[event.outcome as string];
      if (intent)
        await c.query('UPDATE reservation_cancellations SET result=$2 WHERE id=$1', [
          intent.id,
          event.outcome === 'cancelled' ? 'cancelled' : 'superseded',
        ]);
      await c.query(
        "UPDATE reservations SET status=$2::reservation_status,delivery_state=CASE WHEN $2::text='fulfilled' THEN 'accepted' ELSE delivery_state END,updated_at=now(),status_occurred_at=to_timestamp($3/1000.0) WHERE id=$1",
        [r.id, status, occurredAt],
      );
      return true;
    });
  }
}
