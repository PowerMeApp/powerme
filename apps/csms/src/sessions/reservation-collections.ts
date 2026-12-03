import type { Db } from '../db/db.module.js';
import { AuthError } from '../users/auth.js';
import { DriverApiError } from '../driver/driver-auth.js';
import {
  connectorStatusEnum,
  connectorTypeEnum,
  creditTransactionTypeEnum,
  reservationStatusEnum,
  sessionOriginEnum,
  sessionStatusEnum,
} from '../db/schema/enums.js';

export type ReservationCollection =
  'events' | 'actions' | 'transactions' | 'sessions' | 'connectors';
export const bookingStatuses = reservationStatusEnum.enumValues;
export const bookingNumber = (v: string) => /^[1-9][0-9]{0,9}$/.test(v) && Number(v) <= 2147483647;
export const bookingDatabaseId = (v: string) => /^[1-9][0-9]{0,14}$/.test(v);
export const queryError = (staff: boolean) =>
  staff ? new AuthError(400, 'invalid_input') : new DriverApiError(400, 'invalid_input');

export function reservationPage(q: URLSearchParams, filters: string[], staff: boolean) {
  const bad = () => queryError(staff);
  for (const key of q.keys())
    if (
      !['page', 'page_size', 'date_from', 'date_to', ...filters].includes(key) ||
      q.getAll(key).length !== 1
    )
      throw bad();
  const page = q.get('page') ?? '1',
    size = q.get('page_size') ?? '50';
  if (
    !/^[1-9]\d{0,4}$/.test(page) ||
    !/^[1-9]\d{0,2}$/.test(size) ||
    Number(size) > 100 ||
    Number(page) > 10000 ||
    (Number(page) - 1) * Number(size) > 100000
  )
    throw bad();
  const date = (key: string) => {
    const v = q.get(key);
    if (v === null) return null;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
      v.startsWith('0000') ||
      !Number.isFinite(Date.parse(v)) ||
      new Date(v).toISOString().slice(0, 10) !== v
    )
      throw bad();
    return v;
  };
  const from = date('date_from'),
    to = date('date_to');
  if (from && to && from > to) throw bad();
  return {
    page: Number(page),
    page_size: Number(size),
    offset: (Number(page) - 1) * Number(size),
    from,
    to,
  };
}
export function reservationFilter(
  q: URLSearchParams,
  key: string,
  values: readonly string[],
  staff: boolean,
) {
  const value = q.get(key);
  if (value !== null && !values.includes(value)) throw queryError(staff);
  return value;
}

/** Call only after authenticating and resolving the booking's owner/site scope. */
export async function reservationCollection(
  db: Db,
  id: string,
  kind: ReservationCollection,
  q: URLSearchParams,
  staff: boolean,
) {
  if (kind === 'actions' && !staff) throw new DriverApiError(404, 'reservation_not_found');
  const events = ['created', 'status_changed', 'note_updated', 'cancellation_requested'];
  const definitions = {
    events: {
      from: 'FROM reservation_events e JOIN reservations r ON r.id=e.reservation_id',
      where: staff ? 'true' : 'e.action_id IS NULL',
      date: 'e.occurred_at',
      order: 'e.id DESC',
      types: staff ? events : ['created', 'status_changed', 'cancellation_requested'],
      statuses: bookingStatuses,
      type: 'e.event',
      status: 'e.to_status::text',
      item: `jsonb_build_object('id',e.id::text,'event',e.event,'from_status',e.from_status,'to_status',e.to_status,'occurred_at',e.occurred_at,'expiry_reason',CASE WHEN e.to_status='voided' THEN r.expiry_reason ELSE NULL END,'cancellation',(SELECT jsonb_build_object('cause',a.cause,${staff ? "'reason',a.reason," : ''}'result',a.result,'message_code',CASE WHEN a.cause='operator' THEN 'operator_cancellation_'||a.result ELSE 'driver_cancellation_'||a.result END) FROM reservation_cancellations a WHERE a.id=e.cancellation_id))`,
    },
    actions: {
      from: 'FROM reservation_actions a JOIN reservations r ON r.id=a.reservation_id',
      where: 'true',
      date: 'a.recorded_at',
      order: 'a.id DESC',
      types: ['note'],
      statuses: null,
      type: "'note'::text",
      status: null,
      item: `jsonb_build_object('id',a.id::text,'actor_id',a.actor_id::text,'note',a.note,'recorded_at',a.recorded_at)`,
    },
    transactions: {
      from: 'FROM credit_transactions t JOIN credit_accounts ca ON ca.id=t.credit_account_id JOIN reservations r ON r.id=t.reservation_id',
      where: 'ca.driver_id=r.driver_id',
      date: 't.created_at',
      order: 't.id DESC',
      types: creditTransactionTypeEnum.enumValues,
      statuses: null,
      type: 't.transaction_type::text',
      status: null,
      item: `jsonb_build_object('id',t.id::text,'type',t.transaction_type,'amount_vnd',t.amount_vnd,'created_at',t.created_at)`,
    },
    sessions: {
      from: 'FROM sessions s JOIN reservations r ON r.id=s.reservation_id LEFT JOIN charging_statements cs ON cs.session_id=s.id AND cs.driver_id=r.driver_id',
      where: 's.driver_id=r.driver_id AND s.connector_id=r.connector_id',
      date: 's.received_started_at',
      order: 's.id DESC',
      types: sessionOriginEnum.enumValues,
      statuses: sessionStatusEnum.enumValues,
      type: 's.origin::text',
      status: 's.status::text',
      item: `jsonb_build_object('id',s.id::text,'transaction_no',s.transaction_no,'status',s.status,'origin',s.origin,'payment_mode',s.payment_mode,'started_at',s.received_started_at,'ended_at',s.received_stopped_at,
        'statement',CASE WHEN cs.session_id IS NULL THEN NULL ELSE jsonb_build_object('session_id',cs.session_id::text,'energy_wh',cs.energy_wh,'amount_vnd',cs.amount_vnd,'created_at',cs.created_at) END)`,
    },
    connectors: {
      from: 'FROM reservations r JOIN connectors x ON x.id=r.connector_id JOIN connectors g ON g.charge_point_id=x.charge_point_id',
      where: 'true',
      date: 'g.created_at',
      order: 'g.connector_no ASC,g.id ASC',
      types: connectorTypeEnum.enumValues,
      statuses: connectorStatusEnum.enumValues,
      type: 'g.connector_type::text',
      status: 'g.status::text',
      item: `jsonb_build_object('id',g.id::text,'number',g.connector_no,'type',g.connector_type,'status',g.status)`,
    },
  };
  const d = definitions[kind];
  const page = reservationPage(q, d.statuses ? ['type', 'status'] : ['type'], staff);
  const type = reservationFilter(q, 'type', d.types, staff);
  const status = d.statuses ? reservationFilter(q, 'status', d.statuses, staff) : null;
  const args: unknown[] = [id, type, page.from, page.to];
  let where = `WHERE r.id=$1 AND ${d.where} AND ($2::text IS NULL OR ${d.type}=$2)
    AND ($3::date IS NULL OR ${d.date}>=($3::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
    AND ($4::date IS NULL OR ${d.date}<(($4::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))`;
  if (d.status) {
    args.push(status);
    where += ` AND ($5::text IS NULL OR ${d.status}=$5)`;
  }
  const total = Number(
    (await db.$client.query(`SELECT count(*) ${d.from} ${where}`, args)).rows[0].count,
  );
  const limit = args.length + 1,
    offset = args.length + 2;
  const rows = (
    await db.$client.query(
      `SELECT ${d.item} AS item ${d.from} ${where} ORDER BY ${d.order} LIMIT $${limit} OFFSET $${offset}`,
      [...args, page.page_size, page.offset],
    )
  ).rows;
  return { items: rows.map((row) => row.item), total, page: page.page, page_size: page.page_size };
}
