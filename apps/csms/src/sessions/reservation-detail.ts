import type { Db } from '../db/db.module.js';
import { reservationCollection, type ReservationCollection } from './reservation-collections.js';

/** Explicit projections keep credentials and staff notes out of driver detail. */
export async function reservationDetail(db: Db, id: string, staff: boolean) {
  const row = (
    await db.$client.query(
      `SELECT
    CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('id',v.id::text,'brand',m.brand,'model_name',m.model_name) END AS vehicle,
    jsonb_build_object('id',st.id::text,'name',st.site_name,'address',st.address) AS site,
    jsonb_build_object('id',cp.id::text,'display_code',cp.display_code) AS charge_point,
    jsonb_build_object('id',x.id::text,'number',x.connector_no,'type',x.connector_type) AS connector,
    r.delivery_state,r.expiry_reason,
    (SELECT jsonb_build_object('cause',a.cause,${staff ? "'reason',a.reason," : ''}'result',a.result,'requested_at',a.requested_at,'message_code',CASE WHEN a.cause='operator' THEN 'operator_cancellation_'||a.result ELSE 'driver_cancellation_'||a.result END)
      FROM reservation_cancellations a WHERE a.reservation_id=r.id ORDER BY a.requested_at DESC,a.id DESC LIMIT 1) AS cancellation,
    r.history_complete${staff ? ',r.operational_note,r.note_version,r.note_updated_at' : ''}
    FROM reservations r JOIN connectors x ON x.id=r.connector_id JOIN charge_points cp ON cp.id=x.charge_point_id
    JOIN sites st ON st.id=cp.site_id LEFT JOIN vehicles v ON v.id=r.vehicle_id AND v.driver_id=r.driver_id
    LEFT JOIN vehicle_models m ON m.id=v.vehicle_model_id WHERE r.id=$1`,
      [id],
    )
  ).rows[0];
  const kinds: ReservationCollection[] = [
    'connectors',
    'transactions',
    'sessions',
    'events',
    ...(staff ? ['actions' as const] : []),
  ];
  const names = {
    connectors: 'guns',
    transactions: 'fee_transactions',
    sessions: 'sessions',
    events: 'timeline',
    actions: 'management_actions',
  };
  const pages = await Promise.all(
    kinds.map((kind) =>
      reservationCollection(db, id, kind, new URLSearchParams({ page_size: '10' }), staff),
    ),
  );
  row.collection_pages = {};
  for (let i = 0; i < kinds.length; i++) {
    const page = pages[i]!,
      name = names[kinds[i]!];
    row[name] = page.items;
    row.collection_pages[name] = {
      total: page.total,
      page: page.page,
      page_size: page.page_size,
      collection: kinds[i],
    };
  }
  return row;
}
