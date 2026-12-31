import type { Db } from '../db/db.module.js';
import { AuthError } from '../users/auth.js';

/**
 * BR-P43: intersect status intervals with live inbound traffic on the CSMS clock. Only a charge
 * point of the request's stations (T246); another one is 404. T226: the Admin passes `siteIds`
 * null for any charge point (a missing one is still 404).
 */
export async function operatorMetrics(
  db: Db,
  siteIds: string[] | null,
  id: string,
  offlineMs: number,
) {
  const result = await db.$client.query(
    `WITH cp AS (
      SELECT p.id FROM charge_points p WHERE p.id=$1 AND ($2::bigint[] IS NULL OR p.site_id=ANY($2::bigint[]))
    ), guns AS (
      SELECT c.* FROM connectors c JOIN cp ON cp.id=c.charge_point_id
    ), periods AS (
      SELECT days,now()-days*interval '1 day' AS since FROM (VALUES(7),(30)) d(days)
    ), live AS (
      SELECT range_agg(tstzrange(m.received_at,least(now(),e.closed_at,
        m.received_at+$3*interval '1 millisecond'),'[)')) AS spans
      FROM cp JOIN ocpp_message_log m ON m.charge_point_id=cp.id
      JOIN charge_point_connections e ON e.charge_point_id=cp.id AND e.epoch=m.epoch
      WHERE m.direction='in' AND m.received_at<=least(now(),e.closed_at)
        AND m.received_at>=now()-interval '30 days'-$3*interval '1 millisecond'
    ), events AS (
      SELECT e.connector_id,e.status,e.received_at,
        lead(e.received_at,1,now()) OVER(PARTITION BY e.connector_id ORDER BY e.received_at,e.id) AS until
      FROM connector_status_events e JOIN guns g ON g.id=e.connector_id WHERE e.received_at<=now()
    ), measured AS (
      SELECT p.days,g.connector_no,
        CASE WHEN first_report.at IS NOT NULL THEN extract(epoch FROM now()-greatest(p.since,first_report.at)) END AS observed,
        times.uptime, times.busy, attempts.starts,attempts.failed,
        (SELECT count(*) FROM fault_events f WHERE f.connector_id=g.id AND f.raised_at BETWEEN p.since AND now()) AS faults
      FROM periods p CROSS JOIN guns g CROSS JOIN live
      LEFT JOIN LATERAL (SELECT min(received_at) AS at FROM events WHERE connector_id=g.id) first_report ON true
      LEFT JOIN LATERAL (
        SELECT sum(extract(epoch FROM upper(span)-lower(span))) FILTER(WHERE status NOT IN ('Faulted','Unavailable')) AS uptime,
          sum(extract(epoch FROM upper(span)-lower(span))) FILTER(WHERE status IN ('Preparing','Charging','SuspendedEV','SuspendedEVSE')) AS busy
        FROM events e CROSS JOIN LATERAL unnest(live.spans * tstzmultirange(
          tstzrange(least(e.until,greatest(e.received_at,p.since)),e.until,'[)'))) span
        WHERE e.connector_id=g.id AND e.until>p.since AND first_report.at IS NOT NULL
      ) times ON true
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER(WHERE state IN ('rejected','effect','settled')) AS starts,
          count(*) FILTER(WHERE state='rejected') AS failed FROM driver_charge_intents i
        WHERE i.command_id IS NOT NULL AND i.connector_id=g.id AND i.created_at BETWEEN p.since AND now()
      ) attempts ON true

    )
    SELECT days,connector_no,
      round(100*sum(coalesce(uptime,0))/nullif(sum(observed),0),2)::float8 AS uptime_pct,
      round(100*sum(coalesce(busy,0))/nullif(sum(observed),0),2)::float8 AS utilisation_pct,
      sum(faults)::int + CASE WHEN connector_no IS NULL THEN
        (SELECT count(*)::int FROM fault_events f JOIN cp ON cp.id=f.charge_point_id
         WHERE f.connector_id IS NULL AND f.raised_at BETWEEN now()-days*interval '1 day' AND now()) ELSE 0 END AS fault_count,
      round(100*sum(failed)/nullif(sum(starts),0),2)::float8 AS failed_start_pct
    FROM measured GROUP BY GROUPING SETS ((days,connector_no),(days)) ORDER BY days,connector_no NULLS FIRST`,
    [id, siteIds, offlineMs],
  );
  if (!result.rowCount) {
    const exists = await db.$client.query(
      'SELECT 1 FROM charge_points p WHERE p.id=$1 AND ($2::bigint[] IS NULL OR p.site_id=ANY($2::bigint[]))',
      [id, siteIds],
    );
    if (!exists.rowCount) throw new AuthError(404, 'not_found');
  }
  return { items: result.rows };
}
