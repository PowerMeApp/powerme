import type { Db } from '../db/db.module.js';
import { scopeSites, type Principal } from '../users/roles-guard.js';
import { AuthError } from '../users/auth.js';
import { maskTag } from '../users/pii-mask.js';
import { MAX_POINTS, thin } from './session-energy-series.js';

/**
 * T252 — Session Telemetry Inspector (UI-51, UC-OPS-14, FR-26, BR-P75/P76) for Admin and Operator.
 *
 * - `telemetry-series`: every measurand of the WHOLE session (BR-P75), one line each, at most
 *   `MAX_POINTS` points, each point keeping the id of the OCPP frame it came from (FR-26: every value
 *   traceable to a stored frame). Live samples come over the T249 WebSocket; this is the history.
 * - `ocpp-frames`: the frames of this session — its StartTransaction, MeterValues, StopTransaction,
 *   the connector's status and maintenance commands — and their replies, from
 *   `ocpp_message_log` (partitioned by `received_at`, so every query is bounded by the session's
 *   time window).
 * - `ocpp-frames/{frameId}`: one frame and its pair within the same connection epoch.
 *
 * T236: an idTag inside a frame is a driver's card UID, so it is masked (`maskTag`) everywhere.
 */
type Scope = { principal: Principal } | { admin: true };

const ID = /^[1-9][0-9]{0,18}$/;
const validId = (id: string) => ID.test(id) && BigInt(id) <= 9223372036854775807n;

interface SessionWindow {
  id: string;
  charge_point_id: string;
  connector_no: number;
  transaction_no: number;
  meter_start_wh: string;
  from: Date;
  to: Date;
  /** Still charging (active, paused, orphaned): only then is there a current power limit. */
  running: boolean;
}

/**
 * The session if the caller may see it, with the time window of its frames: a minute before the
 * StartTransaction arrived (Authorize, status changes) to a minute after it stopped (late replies);
 * a running session up to now. Operator: a station assigned to the account (T246: every one, or
 * `site_id`); no station → 403 `site_not_assigned`; another station → 404.
 */
async function sessionWindow(db: Db, id: string, scope: Scope): Promise<SessionWindow> {
  if (!validId(id)) throw new AuthError(400, 'invalid_input');
  const params: unknown[] = [id];
  let owner = 'TRUE';
  if ('principal' in scope) {
    params.push(scope.principal.operatorId, scopeSites(scope.principal));
    owner = 'st.operator_id=$2 AND st.id=ANY($3::bigint[])';
  }
  const { rows } = await db.$client.query<SessionWindow>(
    `SELECT s.id::text, s.charge_point_id::text, s.connector_no, s.transaction_no,
            s.meter_start_wh::text,
            s.received_started_at - interval '1 minute' AS "from",
            coalesce(s.received_stopped_at + interval '1 minute', now()) AS "to",
            s.status IN ('active','paused','orphaned') AS running
     FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
     LEFT JOIN sites st ON st.id=cp.site_id WHERE s.id=$1 AND ${owner}`,
    params,
  );
  if (!rows[0]) throw new AuthError(404, 'not_found');
  return rows[0];
}

// ---------------------------------------------------------------------------------------------
// Series

/** Lines of the chart, in display units. Phase samples (L1/L2/L3) are not the charger's totals. */
const LINES = {
  'Energy.Active.Import.Register': 'kWh',
  'Power.Active.Import': 'kW',
  'Power.Offered': 'kW',
  'Current.Import': 'A',
  'Current.Offered': 'A',
  Voltage: 'V',
  SoC: '%',
  Temperature: '°C',
} as const;
export type Measurand = keyof typeof LINES;
export const MEASURANDS = Object.keys(LINES) as Measurand[];

export interface SeriesRow {
  /** `meter_values.id`: the last one is the WebSocket cursor (T249) that follows this history. */
  id?: string;
  cp_timestamp: Date;
  received_at: Date;
  measurand: string;
  value: string | number;
  unit: string | null;
  replayed: boolean;
  message_log_id: string | null;
}

/** Value in the line's unit; null = a unit the line cannot show (it is left out, not guessed). */
export function toLineUnit(r: SeriesRow, startWh: number): number | null {
  const v = Number(r.value);
  if (!Number.isFinite(v)) return null;
  switch (r.measurand) {
    case 'Energy.Active.Import.Register':
      if (r.unit !== null && r.unit !== 'Wh' && r.unit !== 'kWh') return null;
      return Math.max(0, v * (r.unit === 'kWh' ? 1000 : 1) - startWh) / 1000;
    case 'Power.Active.Import':
    case 'Power.Offered':
      if (r.unit !== null && r.unit !== 'W' && r.unit !== 'kW') return null;
      return r.unit === 'kW' ? v : v / 1000;
    case 'Current.Import':
    case 'Current.Offered':
      return r.unit === null || r.unit === 'A' ? v : null;
    case 'Voltage':
      return r.unit === null || r.unit === 'V' ? v : null;
    case 'SoC':
      return r.unit === null || r.unit === 'Percent' ? v : null;
    case 'Temperature':
      if (r.unit === null || r.unit === 'Celsius') return v;
      if (r.unit === 'Fahrenheit') return Math.round((((v - 32) * 5) / 9) * 10) / 10;
      if (r.unit === 'K') return Math.round((v - 273.15) * 10) / 10;
      return null;
    default:
      return null;
  }
}

export type PowerLimitReason =
  'battery_nearly_full' | 'station_limiting_power' | 'station_sharing_power';

/** One MeterValues frame of the session, reduced to what the power rules (BR-P76) need. */
interface Snapshot {
  at: Date;
  received_at: Date;
  frame_id: string | null;
  kw?: number;
  offered_kw?: number;
  soc?: number;
  temp?: number;
}

/**
 * BR-P76, same order and thresholds as the live socket (T249 / T266, docs/api/session-telemetry.md):
 * SoC ≥ 80 % and power < 70 % of offered → battery nearly full; offered dropped from the previous
 * frame with ≥ 55 °C → the station limits power; offered dropped while another session charges at
 * the same charge point → the station shares power. `sharing(at)` answers the last question.
 */
export function powerLimitReason(
  s: Snapshot,
  previous: Snapshot | undefined,
  sharing: (at: Date) => boolean,
): PowerLimitReason | null {
  if (s.kw === undefined) return null;
  if (s.soc !== undefined && s.soc >= 80 && s.offered_kw !== undefined && s.kw < 0.7 * s.offered_kw)
    return 'battery_nearly_full';
  const dropped =
    s.offered_kw !== undefined &&
    previous?.offered_kw !== undefined &&
    s.offered_kw < previous.offered_kw;
  if (!dropped) return null;
  if (s.temp !== undefined && s.temp >= 55) return 'station_limiting_power';
  if (sharing(s.received_at)) return 'station_sharing_power';
  return null;
}

/** The chart data from the rows of one session (cp clock order); `others` = other sessions' spans. */
export function buildTelemetrySeries(
  rows: readonly SeriesRow[],
  startWh: number,
  others: readonly { from: Date; to: Date | null }[],
  /** Every sample of the session (phases included), for the cursor; default `rows`. */
  all: readonly SeriesRow[] = rows,
) {
  const live = rows.filter((r) => !r.replayed);
  const lines = MEASURANDS.map((measurand) => {
    const points = rows
      .filter((r) => r.measurand === measurand)
      .flatMap((r) => {
        const value = toLineUnit(r, startWh);
        return value === null
          ? []
          : [{ at: r.cp_timestamp, value, frame_id: r.message_log_id, replayed: r.replayed }];
      });
    return { measurand, unit: LINES[measurand], total: points.length, points: thin(points) };
  }).filter((l) => l.total > 0);

  // Power-limit reasons: one snapshot per frame (live samples only, as on the socket).
  const byFrame = new Map<string, Snapshot>();
  for (const r of live) {
    const key = `${r.message_log_id ?? ''}|${r.cp_timestamp.toISOString()}`;
    const s = byFrame.get(key) ?? {
      at: r.cp_timestamp,
      received_at: r.received_at,
      frame_id: r.message_log_id,
    };
    const v = toLineUnit(r, startWh);
    if (v !== null) {
      if (r.measurand === 'Power.Active.Import') s.kw = v;
      if (r.measurand === 'Power.Offered') s.offered_kw = v;
      if (r.measurand === 'SoC') s.soc = v;
      if (r.measurand === 'Temperature') s.temp = v;
    }
    byFrame.set(key, s);
  }
  const sharing = (at: Date) => others.some((o) => o.from <= at && (o.to === null || o.to > at));
  // Only the changes, so a long session stays small: the chart marks where the reason changed.
  const reasons: { at: Date; frame_id: string | null; reason: PowerLimitReason | null }[] = [];
  let previous: Snapshot | undefined;
  let last: PowerLimitReason | null = null;
  for (const s of byFrame.values()) {
    if (s.kw === undefined) continue;
    const reason = powerLimitReason(s, previous, sharing);
    if (reason !== last) reasons.push({ at: s.at, frame_id: s.frame_id, reason });
    last = reason;
    if (s.offered_kw !== undefined) previous = s;
  }
  const ids = all.flatMap((r) => (r.id === undefined ? [] : [BigInt(r.id)]));
  return {
    lines,
    /** Send as `after` on the socket: samples newer than this history. */
    cursor: ids.reduce((a, b) => (b > a ? b : a), 0n).toString(),
    /** Meter at the start (Wh): live energy samples are drawn from it, like `lines`. */
    meter_start_wh: startWh,
    max_points: MAX_POINTS,
    replayed_total: rows.filter((r) => r.replayed).length,
    reasons,
    current_reason: last,
  };
}

export async function sessionTelemetrySeries(db: Db, id: string, scope: Scope) {
  const session = await sessionWindow(db, id, scope);
  const [{ rows }, others] = await Promise.all([
    db.$client.query<SeriesRow & { drawn: boolean }>(
      // Every sample (phases too) moves the cursor; only totals of known measurands are drawn.
      `SELECT id::text,cp_timestamp,received_at,measurand,value,unit,replayed,message_log_id::text,
              (coalesce(phase,'')='' AND measurand = ANY($2::text[])) AS drawn
       FROM meter_values WHERE session_id=$1 ORDER BY cp_timestamp,id`,
      [id, MEASURANDS],
    ),
    db.$client.query<{ from: Date; to: Date | null }>(
      `SELECT other.received_started_at AS "from",
              CASE WHEN other.received_stopped_at IS NULL AND other.status<>'active'
                   THEN other.received_started_at ELSE other.received_stopped_at END AS "to"
       FROM sessions other WHERE other.charge_point_id=$1 AND other.id<>$2
         AND other.received_started_at < $4
         AND coalesce(other.received_stopped_at, now()) > $3`,
      [session.charge_point_id, id, session.from, session.to],
    ),
  ]);
  const series = buildTelemetrySeries(
    rows.filter((r) => r.drawn),
    Number(session.meter_start_wh),
    others.rows,
    rows,
  );
  // A finished session has no power limit now; its last reason stays in `reasons`.
  return session.running ? series : { ...series, current_reason: null };
}

// ---------------------------------------------------------------------------------------------
// Frames

/** idTag fields of OCPP 1.6 payloads that carry a card UID (T236). */
const TAG_KEYS = new Set(['idTag', 'parentIdTag']);

/** A copy of `value` with every idTag / parentIdTag masked, at any depth (localAuthorizationList…). */
export function maskFrame(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskFrame);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        TAG_KEYS.has(k) && typeof v === 'string' ? maskTag(v) : maskFrame(v),
      ]),
    );
  }
  return value;
}

/**
 * The start is identified by the transaction ID assigned in its reply. A remote start request
 * only names the connector and cannot establish ownership of a session. Connector status and
 * maintenance messages provide context and carry no transaction identity.
 */
const OWN_CALLS = `
  m.charge_point_id=$1 AND m.received_at >= $2 AND m.received_at <= $3 AND m.message_type=2 AND (
    (m.raw->3->>'transactionId') = $4::text
    OR m.id IN (SELECT mv.message_log_id FROM meter_values mv WHERE mv.session_id=$5
                 AND mv.message_log_id IS NOT NULL)
    OR ((m.raw->3->>'connectorId') = $6::text AND (
      m.action IN ('StatusNotification','ChangeAvailability','UnlockConnector')
      OR (m.action='StartTransaction' AND m.direction='in' AND EXISTS (
        SELECT 1 FROM ocpp_message_log r
        WHERE r.charge_point_id=$1 AND r.received_at >= $2 AND r.received_at <= $3
          AND r.epoch=m.epoch AND r.unique_id=m.unique_id AND r.direction='out'
          AND r.message_type=3 AND (r.raw->2->>'transactionId')=$4::text
          AND (r.received_at,r.id) > (m.received_at,m.id)
      ))
    ))
  )`;

const SESSION_CALLS = `WITH calls AS (
  SELECT m.id, m.epoch, m.unique_id, m.direction, m.action, m.received_at
  FROM ocpp_message_log m WHERE ${OWN_CALLS}
)`;

// The same message ID can be used again after the charger reconnects.
const CALL_REPLY = `m.message_type IN (3,4) AND c.epoch=m.epoch AND c.unique_id=m.unique_id
  AND c.direction<>m.direction AND (m.received_at,m.id) > (c.received_at,c.id)`;

const FRAME_SELECT = `m.id::text, m.direction, m.message_type, m.unique_id, m.action,
  m.cp_timestamp, m.received_at, m.replayed, m.validation_error`;

interface FrameRow {
  id: string;
  direction: 'in' | 'out';
  message_type: number | null;
  unique_id: string;
  action: string | null;
  cp_timestamp: Date | null;
  received_at: Date;
  replayed: boolean | null;
  validation_error: string | null;
  raw?: unknown;
}

const ACTION = /^[A-Za-z]{1,40}$/;
const FRAME_KEYS = new Set(['action', 'page', 'page_size']);

export function frameQuery(q: URLSearchParams) {
  for (const k of q.keys()) if (!FRAME_KEYS.has(k)) throw new AuthError(400, 'invalid_input');
  for (const k of FRAME_KEYS) if (q.getAll(k).length > 1) throw new AuthError(400, 'invalid_input');
  const action = q.get('action');
  if (action !== null && !ACTION.test(action)) throw new AuthError(400, 'invalid_input');
  const num = (k: string, d: number, max: number) => {
    const v = q.get(k);
    if (v === null) return d;
    if (!/^[1-9][0-9]{0,5}$/.test(v) || Number(v) > max) throw new AuthError(400, 'invalid_input');
    return Number(v);
  };
  return { action, page: num('page', 1, 100000), page_size: num('page_size', 50, 200) };
}

/**
 * The session's frames, oldest first. A CALL and its reply are both listed (the reply has no
 * action of its own; `action` is copied from its CALL so the action filter keeps the pair).
 * `actions` = the actions present, for the filter.
 */
export async function sessionOcppFrames(db: Db, id: string, q: URLSearchParams, scope: Scope) {
  const f = frameQuery(q);
  const s = await sessionWindow(db, id, scope);
  const base = [s.charge_point_id, s.from, s.to, s.transaction_no, s.id, s.connector_no];
  const own = `${SESSION_CALLS},
    frames AS (
      SELECT ${FRAME_SELECT.replace('m.action', 'coalesce(m.action, c.action) AS action')}, m.id AS sort_id
      FROM ocpp_message_log m
      LEFT JOIN calls c ON ${CALL_REPLY}
      WHERE m.charge_point_id=$1 AND m.received_at >= $2 AND m.received_at <= $3
        AND (EXISTS (SELECT 1 FROM calls k WHERE k.id=m.id AND k.received_at=m.received_at)
          OR c.unique_id IS NOT NULL))`;
  const params = [...base, f.action, f.page_size, (f.page - 1) * f.page_size];
  const [page, actions] = await Promise.all([
    db.$client.query<FrameRow & { total: string }>(
      `${own} SELECT id,direction,message_type,unique_id,action,cp_timestamp,received_at,replayed,
         validation_error, count(*) OVER () AS total FROM frames
       WHERE ($7::text IS NULL OR action=$7) ORDER BY received_at, sort_id LIMIT $8 OFFSET $9`,
      params,
    ),
    db.$client.query<{ action: string }>(
      `${own} SELECT DISTINCT action FROM frames WHERE action IS NOT NULL ORDER BY action`,
      base,
    ),
  ]);
  const total = page.rows[0] ? Number(page.rows[0].total) : 0;
  return {
    items: page.rows.map(({ total: _total, ...r }) => r),
    total,
    page: f.page,
    page_size: f.page_size,
    actions: actions.rows.map((r) => r.action),
  };
}

/** One frame of the session with its JSON (idTag masked) and the frame it pairs with. */
export async function sessionOcppFrame(db: Db, id: string, frameId: string, scope: Scope) {
  if (!validId(frameId)) throw new AuthError(400, 'invalid_input');
  const s = await sessionWindow(db, id, scope);
  const base = [s.charge_point_id, s.from, s.to, s.transaction_no, s.id, s.connector_no];
  // The frame must be one of the session's CALLs, or the reply to one.
  const { rows } = await db.$client.query<FrameRow & { epoch: number; pair_at: string }>(
    `${SESSION_CALLS}
     SELECT ${FRAME_SELECT}, m.raw, m.epoch, m.received_at::text AS pair_at FROM ocpp_message_log m
     WHERE m.id=$7 AND m.charge_point_id=$1 AND m.received_at >= $2 AND m.received_at <= $3
       AND (
         EXISTS (SELECT 1 FROM calls c WHERE c.id=m.id AND c.received_at=m.received_at)
         OR EXISTS (SELECT 1 FROM calls c WHERE ${CALL_REPLY}))`,
    [...base, frameId],
  );
  if (!rows[0]) throw new AuthError(404, 'not_found');
  const { epoch, pair_at, ...frame } = rows[0];
  // For a reply, select only a CALL that belongs to this session.
  const pair = await db.$client.query<FrameRow>(
    `${SESSION_CALLS}
     SELECT ${FRAME_SELECT}, m.raw FROM ocpp_message_log m
     WHERE m.charge_point_id=$1 AND m.received_at >= $2 AND m.received_at <= $3
       AND m.epoch=$7 AND m.unique_id=$8 AND m.direction<>$9
       AND CASE WHEN $10::smallint=2 THEN
         m.message_type IN (3,4) AND (m.received_at,m.id) > ($11::timestamptz,$12::bigint)
       ELSE
         (m.received_at,m.id) < ($11::timestamptz,$12::bigint)
         AND EXISTS (SELECT 1 FROM calls c WHERE c.id=m.id AND c.received_at=m.received_at)
       END
     ORDER BY m.received_at, m.id LIMIT 1`,
    [...base, epoch, frame.unique_id, frame.direction, frame.message_type, pair_at, frame.id],
  );
  const show = (r: FrameRow) => ({ ...r, raw: maskFrame(r.raw) });
  return { frame: show(frame), pair: pair.rows[0] ? show(pair.rows[0]) : null };
}
