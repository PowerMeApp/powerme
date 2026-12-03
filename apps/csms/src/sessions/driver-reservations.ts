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

const hold = 20000;
const conflict = (code: string) => new DriverApiError(409, code);
export class DriverReservations {
  constructor(
    private db: Db,
    private registry: ConnectionRegistry,
    private stationStaleAfterMs: number,
    private durationSeconds = 900,
  ) {}
  async create(driver: string, connector: string, vehicle: string) {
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
      if (!gun || !this.registry.get(gun.serial_number)) throw conflict('connector_unavailable');
      const account = (
        await c.query(
          "SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1 AND status='active' FOR UPDATE",
          [driver],
        )
      ).rows[0];
      if (!account) throw conflict('credit_unavailable');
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
        AND status='fulfilled' AND updated_at>now()-interval '3 minutes'`,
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
          `INSERT INTO reservations(driver_id,connector_id,hold_mode,expires_at)
        VALUES ($1,$2,'reserve_now',now()+$3*interval '1 second') ON CONFLICT DO NOTHING RETURNING reservation_no,expires_at`,
          [driver, connector, this.durationSeconds],
        )
      ).rows[0];
      if (!booking) throw conflict('reservation_conflict');
      return { ...booking, ...gun };
    });
    const pin = String(randomInt(1000000)).padStart(6, '0');
    const idTag = createHash('sha256')
      .update(row.reservation_no + ':' + pin)
      .digest('hex')
      .slice(0, 20);
    let accepted = false;
    try {
      const reply = await this.registry.get(row.serial_number)?.client.call('ReserveNow', {
        connectorId: row.connector_no,
        reservationId: row.reservation_no,
        expiryDate: row.expires_at.toISOString(),
        idTag,
      });
      accepted = (reply as { status?: string } | undefined)?.status === 'Accepted';
    } catch {
      throw conflict('reservation_unconfirmed');
    } finally {
      if (!accepted)
        await this.db.$client.query(
          "UPDATE reservations SET status='voided',updated_at=now() WHERE reservation_no=$1 AND status='active'",
          [row.reservation_no],
        );
    }
    if (!accepted) throw conflict('reservation_rejected');
    return { reservation_no: row.reservation_no, expires_at: row.expires_at, held_vnd: hold, pin };
  }
  async read(driver: string, number: string | null, status: string | null) {
    const result = await this.db.$client.query(
      `SELECT r.reservation_no,r.status,r.created_at,r.expires_at,cp.display_code,x.connector_no,
      CASE WHEN r.status='active' THEN 20000 ELSE 0 END AS held_vnd, coalesce(-t.amount_vnd,0) AS fee_vnd
      FROM reservations r JOIN connectors x ON x.id=r.connector_id JOIN charge_points cp ON cp.id=x.charge_point_id
      LEFT JOIN credit_transactions t ON t.reservation_id=r.id WHERE r.driver_id=$1 AND ($2::bigint IS NULL OR r.reservation_no=$2)
      AND ($3::text IS NULL OR r.status::text=$3) ORDER BY r.id DESC LIMIT 100`,
      [driver, number, status],
    );
    if (number && !result.rows.length) throw new DriverApiError(404, 'reservation_not_found');
    return number ? result.rows[0] : { items: result.rows };
  }
  async cancel(driver: string, number: string) {
    const row = (
      await this.db.$client.query(
        `SELECT cp.serial_number,r.status FROM reservations r JOIN connectors x ON x.id=r.connector_id
      JOIN charge_points cp ON cp.id=x.charge_point_id WHERE r.driver_id=$1 AND r.reservation_no=$2`,
        [driver, number],
      )
    ).rows[0];
    if (!row) throw new DriverApiError(404, 'reservation_not_found');
    if (row.status !== 'active') return this.read(driver, number, null);
    const reply = await this.registry
      .get(row.serial_number)
      ?.client.call('CancelReservation', { reservationId: Number(number) });
    if ((reply as { status?: string } | undefined)?.status !== 'Accepted')
      throw conflict('cancel_unconfirmed');
    return { reservation_no: Number(number), outcome: 'cancel_accepted' };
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
      const r = (
        await c.query(
          `SELECT r.*,a.id AS account FROM reservations r JOIN connectors x ON x.id=r.connector_id
        JOIN credit_accounts a ON a.driver_id=r.driver_id WHERE x.charge_point_id=$1 AND x.connector_no=$2 AND r.reservation_no=$3 FOR UPDATE OF r,a`,
          [cp, event.gun, event.number],
        )
      ).rows[0];
      if (!r) return false;
      if (r.status !== 'active') return true;
      const end = r.expires_at.getTime();
      if (event.at < r.created_at.getTime() - 1000 || event.at > Date.now() + 1000) return false;
      if (
        (event.outcome === 'arrived' && event.at >= end) ||
        (event.outcome === 'absent' && event.at < end)
      )
        return false;
      const late = event.outcome === 'cancelled' && end - event.at <= 300000;
      const fee = event.outcome === 'absent' ? hold : late ? hold / 2 : 0;
      if (fee)
        await new CreditLedgerService(this.db).post(c, Number(r.account), 'reservation_fee', -fee, {
          reservationId: Number(r.id),
        });
      const status = {
        arrived: 'fulfilled',
        absent: 'expired_no_show',
        cancelled: late ? 'cancelled_late' : 'cancelled_free',
        fault: 'voided',
      }[event.outcome as string];
      await c.query('UPDATE reservations SET status=$2,updated_at=now() WHERE id=$1', [
        r.id,
        status,
      ]);
      return true;
    });
  }
}
