import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { reservationDetail } from '../sessions/reservation-detail.js';
import { escapeLike, maskName } from '../users/pii-mask.js';
import { orderBy, takeSort } from './list-sort.js';
import { AuthError } from '../users/auth.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';

const bad = () => new AuthError(400, 'invalid_input');
const missing = () => new AuthError(404, 'reservation_not_found');
const statuses = [
  'active',
  'fulfilled',
  'cancelled_free',
  'cancelled_late',
  'expired_no_show',
  'voided',
];
const id = (v: string) => /^[1-9][0-9]{0,14}$/.test(v);
const reservationNumber = (v: string) => /^[1-9][0-9]{0,9}$/.test(v) && Number(v) <= 2147483647;
const joins = `FROM reservations r JOIN connectors x ON x.id=r.connector_id
  JOIN charge_points cp ON cp.id=x.charge_point_id JOIN sites st ON st.id=cp.site_id`;
const fields = `r.id::text,r.reservation_no,r.status,r.delivery_state,r.expiry_reason,(SELECT jsonb_build_object('cause',a.cause,'reason',a.reason,'result',a.result,'requested_at',a.requested_at,'message_code',a.cause||'_cancellation_'||a.result) FROM reservation_cancellations a WHERE a.reservation_id=r.id ORDER BY a.requested_at DESC,a.id DESC LIMIT 1) AS cancellation,r.created_at,r.expires_at,r.updated_at,
  r.eta_seconds,r.tariff_band,r.buffer_minutes,r.hold_minutes,r.policy_version,r.hold_mode,r.no_show_fee_vnd,r.late_cancel_fee_vnd,
  CASE WHEN r.status='active' THEN r.no_show_fee_vnd ELSE 0 END AS held_vnd,
  coalesce((SELECT -sum(t.amount_vnd) FROM credit_transactions t JOIN credit_accounts ca ON ca.id=t.credit_account_id
    WHERE t.reservation_id=r.id AND ca.driver_id=r.driver_id),0)::integer AS fee_vnd,
  r.driver_id::text,(SELECT u.full_name FROM users u WHERE u.id=r.driver_id) AS driver_name,st.id::text AS site_id,cp.id::text AS charge_point_id,cp.display_code,x.connector_no`;
/** T246: [Operator, stations in scope]; the Admin sees every reservation. */
function scope(p: Principal): [string | null, string[] | null] {
  if (p.role !== 'admin' && !p.operatorId) throw new AuthError(403, 'forbidden');
  return p.role === 'admin' ? [null, null] : [p.operatorId!, scopeSites(p)];
}
const scoped = `($2::bigint IS NULL OR (st.operator_id=$2 AND st.id=ANY($3::bigint[])))`;
export async function scopedReservation(db: Db, p: Principal, number: string, c?: PoolClient) {
  if (!reservationNumber(number)) throw bad();
  const row = (
    await (c ?? db.$client).query(
      `SELECT ${fields} ${joins}
    WHERE r.reservation_no=$1 AND ${scoped}${c ? ' FOR UPDATE OF r' : ''}`,
      [number, ...scope(p)],
    )
  ).rows[0];
  if (!row) throw missing();
  return { ...row, driver_name: maskName(row.driver_name) };
}
export async function managementReservation(db: Db, p: Principal, number: string) {
  const row = await scopedReservation(db, p, number);
  return { ...row, ...(await reservationDetail(db, row.id, true)) };
}
/** `?sort=` (list-sort.ts); không có tên tài xế (T236). */
const RESERVATION_SORT = {
  created_at: 'r.created_at',
  expires_at: 'r.expires_at',
  status: 'r.status',
};
export async function listReservations(db: Db, p: Principal, search: URLSearchParams) {
  const { rest: q, sort } = takeSort(search, RESERVATION_SORT);
  const keys = [...q.keys()];
  const [operator, site] = scope(p);
  // Check a foreign scope before other filter validation, just like a foreign detail path.
  if (site && q.has('site_id') && !site.includes(q.get('site_id')!)) throw missing();
  if (
    keys.some(
      (k) =>
        ![
          'status',
          'site_id',
          'driver_id',
          'driver_q',
          'date_from',
          'date_to',
          'page',
          'page_size',
        ].includes(k),
    ) ||
    new Set(keys).size !== keys.length
  )
    throw bad();
  const status = q.get('status'),
    siteFilter = q.get('site_id'),
    driver = q.get('driver_id');
  const driverQ = q.has('driver_q') ? q.get('driver_q')!.trim() : null;
  const page = q.get('page') ?? '1',
    size = q.get('page_size') ?? '50';
  if (
    (status !== null && !statuses.includes(status)) ||
    (driverQ !== null && ([...driverQ].length < 2 || [...driverQ].length > 100)) ||
    [siteFilter, driver].some((v) => v !== null && !id(v)) ||
    !id(page) ||
    !id(size) ||
    Number(size) > 100 ||
    Number(page) > 10000 ||
    (Number(page) - 1) * Number(size) > 100000
  )
    throw bad();
  const date = (key: string) => {
    const v = q.get(key);
    if (v === null) return null;
    if (
      v.slice(0, 4) === '0000' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
      !Number.isFinite(Date.parse(v)) ||
      new Date(v).toISOString().slice(0, 10) !== v
    )
      throw bad();
    return v;
  };
  const from = date('date_from'),
    to = date('date_to');
  if (from && to && from > to) throw bad();
  const where = `WHERE ($1::bigint IS NULL OR (st.operator_id=$1 AND st.id=ANY($2::bigint[])))
    AND ($3::text IS NULL OR r.status::text=$3) AND ($4::bigint IS NULL OR st.id=$4)
    AND ($5::bigint IS NULL OR r.driver_id=$5)
    AND ($6::date IS NULL OR r.created_at>=($6::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
    AND ($7::date IS NULL OR r.created_at<(($7::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
    AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id=r.driver_id
      AND u.full_name ILIKE $8 ESCAPE E'\\\\'))`;
  const args = [
    operator,
    site,
    status,
    siteFilter,
    driver,
    from,
    to,
    driverQ === null ? null : '%' + escapeLike(driverQ) + '%',
  ];
  const result = await db.$client.query(
    `SELECT ${fields} ${joins} ${where} ORDER BY ${orderBy(sort, 'r.id DESC')} LIMIT $9 OFFSET $10`,
    [...args, Number(size), (Number(page) - 1) * Number(size)],
  );
  const total = (await db.$client.query(`SELECT count(*) ${joins} ${where}`, args)).rows[0].count;
  return {
    items: result.rows.map((r) => ({ ...r, driver_name: maskName(r.driver_name) })),
    total: Number(total),
    page: Number(page),
    page_size: Number(size),
  };
}
export async function updateReservationNote(
  db: Db,
  p: Principal,
  number: string,
  b: Record<string, unknown>,
) {
  return chargeTransaction(db, async (c) => {
    const r = await scopedReservation(db, p, number, c);
    if (
      Object.keys(b).some((k) => !['operational_note', 'note_version'].includes(k)) ||
      typeof b.operational_note !== 'string' ||
      [...b.operational_note].length > 2000 ||
      !Number.isSafeInteger(b.note_version) ||
      Number(b.note_version) < 0 ||
      Number(b.note_version) > 2147483646
    )
      throw bad();
    const changed = await c.query(
      `UPDATE reservations SET operational_note=$2,note_version=note_version+1,note_updated_at=clock_timestamp()
      WHERE id=$1 AND note_version=$3 RETURNING operational_note,note_version,note_updated_at`,
      [r.id, b.operational_note.trim() || null, b.note_version],
    );
    if (!changed.rowCount) throw new AuthError(409, 'note_version_conflict');
    const action = (
      await c.query(
        `INSERT INTO reservation_actions(reservation_id,actor_id,note)
      VALUES($1,$2,$3) RETURNING id`,
        [r.id, p.userId, b.operational_note.trim() || null],
      )
    ).rows[0];
    await c.query(
      "INSERT INTO reservation_events(reservation_id,action_id,event) VALUES($1,$2,'note_updated')",
      [r.id, action.id],
    );
    return changed.rows[0];
  });
}
