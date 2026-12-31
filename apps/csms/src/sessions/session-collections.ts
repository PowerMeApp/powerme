import { pauseCauseEnum, reconciliationRecordTypeEnum } from '../db/schema/enums.js';
import { reconciliationKind } from '../console/console.mappers.js';
import type { Db } from '../db/db.module.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';
import { AuthError } from '../users/auth.js';
import { collectionPage, SESSION_STATUSES } from './session-query.js';

export type SessionCollection =
  'status-history' | 'meter-values' | 'pauses' | 'reconciliation-records';
type Scope = { driverId: string } | { principal: Principal } | { admin: true };

const COLLECTIONS = {
  'status-history': {
    table: 'session_status_history',
    time: 'occurred_at',
    select: 'id::text,from_status,to_status,event,actor,note,occurred_at',
    filters: ['from_status', 'to_status', 'event', 'from', 'to'],
  },
  'meter-values': {
    table: 'meter_values',
    time: 'received_at',
    select: 'id::text,cp_timestamp,received_at,measurand,value,unit,context,phase,replayed,epoch',
    filters: ['measurand', 'from', 'to'],
  },
  pauses: {
    table: 'session_pauses',
    time: 'paused_at',
    select: 'id::text,paused_at,resumed_at,pause_cause',
    filters: ['pause_cause', 'from', 'to'],
  },
  'reconciliation-records': {
    table: 'reconciliation_records',
    time: 'created_at',
    select:
      'id::text,record_no,record_type,gap_start,gap_end,energy_difference_wh,reviewed_at,resolution,created_at',
    filters: ['record_type', 'from', 'to'],
  },
} as const;

export async function sessionCollection(
  db: Db,
  id: string,
  kind: SessionCollection,
  q: URLSearchParams,
  scope: Scope,
) {
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n)
    throw new AuthError(400, 'invalid_input');
  const spec = COLLECTIONS[kind];
  const params: unknown[] = [id];
  let owner = 'TRUE';
  if ('driverId' in scope) {
    params.push(scope.driverId);
    owner = 's.driver_id=$2';
  }
  if ('principal' in scope) {
    params.push(scope.principal.operatorId, scopeSites(scope.principal));
    owner = 'st.operator_id=$2 AND st.id=ANY($3::bigint[])';
  }
  const exists = await db.$client.query(
    `SELECT 1 FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id LEFT JOIN sites st ON st.id=cp.site_id WHERE s.id=$1 AND ${owner}`,
    params,
  );
  if (!exists.rowCount) throw new AuthError(404, 'not_found');
  const { page, pageSize, filters } = collectionPage(q, [...spec.filters]);
  const values: unknown[] = [...params];
  const conditions = ['session_id IN (SELECT id FROM visible)'];
  for (const key of spec.filters) {
    const value = key === 'from' || key === 'to' ? filters[key] : q.get(key);
    if (value == null) continue;
    if (key === 'from_status' || key === 'to_status') {
      if (!SESSION_STATUSES.includes(value)) throw new AuthError(400, 'invalid_input');
    } else if (key !== 'from' && key !== 'to' && !/^[A-Za-z][A-Za-z0-9_.-]{0,49}$/.test(value))
      throw new AuthError(400, 'invalid_input');
    if (key === 'pause_cause' && !(pauseCauseEnum.enumValues as readonly string[]).includes(value))
      throw new AuthError(400, 'invalid_input');
    if (
      key === 'record_type' &&
      !(reconciliationRecordTypeEnum.enumValues as readonly string[]).includes(value)
    )
      throw new AuthError(400, 'invalid_input');
    values.push(value);
    conditions.push(
      key === 'from' || key === 'to'
        ? `${spec.time} ${key === 'from' ? '>=' : '<'} $${values.length}::timestamptz`
        : `${key}::text=$${values.length}`,
    );
  }
  values.push(pageSize, (page - 1) * pageSize);
  const select =
    kind === 'status-history' && 'driverId' in scope
      ? 'id::text,from_status,to_status,event,occurred_at'
      : spec.select;
  const { rows } = await db.$client.query(
    `WITH visible AS (SELECT s.id FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id LEFT JOIN sites st ON st.id=cp.site_id WHERE s.id=$1 AND ${owner}),
    filtered AS (SELECT ${select} FROM ${spec.table} WHERE ${conditions.join(' AND ')})
    SELECT EXISTS(SELECT 1 FROM visible) AS accessible,totals.total,p.* FROM (SELECT count(*)::text AS total FROM filtered) totals
    LEFT JOIN LATERAL (SELECT * FROM filtered ORDER BY ${spec.time} DESC,id::bigint DESC LIMIT $${values.length - 1} OFFSET $${values.length}) p ON true
    ORDER BY p.${spec.time} DESC,p.id::bigint DESC`,
    values,
  );
  if (!rows[0].accessible) throw new AuthError(404, 'not_found');
  return {
    items: rows
      .filter((row) => row.id !== null)
      .map(({ total: _total, accessible: _accessible, ...row }) => {
        if (kind === 'meter-values') row.value = Number(row.value);
        if (kind === 'reconciliation-records') {
          row.session_id = id;
          row.kind = reconciliationKind(row.record_type, row.resolution);
          row.reviewed = row.reviewed_at !== null;
          row.energy_difference_wh =
            row.energy_difference_wh === null ? null : Number(row.energy_difference_wh);
        }
        return row;
      }),
    total: Number(rows[0].total),
    page,
    page_size: pageSize,
  };
}

const EMBEDDED = {
  'meter-values': 'meter_values',
  pauses: 'pauses',
  'reconciliation-records': 'reconciliation_records',
} as const;

/**
 * First 100 rows (+ `<key>_total`) of the given collections, embedded in a session detail. The
 * caller has already checked the session is visible to the token, so the query itself is unscoped.
 */
async function embeddedTelemetry(
  db: Db,
  sessionId: number,
  kinds: readonly (keyof typeof EMBEDDED)[],
) {
  const result: Record<string, unknown> = {};
  for (const name of kinds) {
    const key = EMBEDDED[name];
    const page = await sessionCollection(
      db,
      String(sessionId),
      name,
      new URLSearchParams('page_size=100'),
      { admin: true },
    );
    result[key] = page.items;
    result[`${key}_total`] = page.total;
  }
  return result;
}

export function adminTelemetry(db: Db, sessionId: number) {
  return embeddedTelemetry(db, sessionId, ['meter-values', 'pauses', 'reconciliation-records']);
}

/** T241: Operator detail gets the meter values only (energy chart), no pauses/reconciliation. */
export function meterTelemetry(db: Db, sessionId: number) {
  return embeddedTelemetry(db, sessionId, ['meter-values']);
}
