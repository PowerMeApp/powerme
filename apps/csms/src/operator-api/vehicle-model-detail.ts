import { orderBy, takeSort } from './list-sort.js';
import type { Db } from '../db/db.module.js';
import { PLATE_KEY_SQL } from '../driver/vehicles.http.js';
import { maskPlate, plateKey } from '../users/pii-mask.js';
import type { VehicleModelsRoute, VehicleModelsResult } from './admin-vehicle-models.js';
import {
  availableConnector,
  matchingVehicleConnector,
  connectorPowerKw,
} from '../sessions/availability.js';

type Row = Record<string, unknown>;
const invalid = () => ({ status: 400, body: { error: 'invalid_input' } });
const missing = () => ({ status: 404, body: { error: 'vehicle_model_not_found' } });
const types = ['ccs2', 'chademo', 'gbt', 'type2'];
const maxId = 9223372036854775807n;
function params(q: URLSearchParams, allowed: string[]) {
  const out: Record<string, string> = {};
  for (const [key, value] of q) {
    if (!allowed.includes(key) || key in out || !value.trim()) throw Error('invalid_input');
    out[key] = value;
  }
  for (const k of ['page', 'page_size', 'site_id', 'charge_point_id', 'driver_id'])
    if (out[k] && (!/^[1-9][0-9]{0,18}$/.test(out[k]!) || BigInt(out[k]!) > maxId))
      throw Error('invalid_input');
  const page = Number(out.page ?? 1),
    pageSize = Number(out.page_size ?? 20);
  if (page > 100000 || pageSize > 100) throw Error('invalid_input');
  for (const k of ['from', 'to'])
    if (out[k]) {
      const v = out[k]!;
      if (
        v.slice(11, 13) > '23' ||
        v.slice(14, 16) > '59' ||
        v.slice(17, 19) > '59' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(v) ||
        !Number.isFinite(Date.parse(v))
      )
        throw Error('invalid_input');
      const d = v.slice(0, 10),
        utc = new Date(`${d}T00:00:00Z`);
      if (utc.toISOString().slice(0, 10) !== d || d.startsWith('0000'))
        throw Error('invalid_input');
    }
  if (out.from && out.to && Date.parse(out.from) >= Date.parse(out.to))
    throw Error('invalid_input');
  return { v: out, page, pageSize };
}
async function paged(db: Db, select: string, values: unknown[], page: number, pageSize: number) {
  const n = values.length;
  const order = select
    .slice(select.lastIndexOf(' ORDER BY ') + 10)
    .replace(/m\.id/g, 'vehicle_model_id::bigint')
    .replace(/st\.id/g, 'site_id::bigint')
    .replace(/cp\.id/g, 'charge_point_id::bigint')
    .replace(/c\.id/g, 'connector_id::bigint')
    .replace(/v\.id/g, 'vehicle_id::bigint');
  const base = select.slice(0, select.lastIndexOf(' ORDER BY '));
  const r = await db.$client.query(
    `WITH filtered AS (${base}), numbered AS (SELECT *,row_number() OVER(ORDER BY ${order.replace(/\b(?:m|st|cp|c|v)\./g, '').replace(/\bid DESC$/, 'id DESC')}) AS ordinal FROM filtered), totals AS (SELECT count(*)::int AS total FROM filtered)
    SELECT totals.total,coalesce((SELECT jsonb_agg(to_jsonb(p)-'ordinal' ORDER BY ordinal) FROM (SELECT * FROM numbered ORDER BY ordinal LIMIT $${n + 1} OFFSET $${n + 2}) p),'[]'::jsonb) AS items FROM totals`,
    [...values, pageSize, (page - 1) * pageSize],
  );
  return { status: 200, body: { ...r.rows[0], page, page_size: pageSize } };
}
/** `?sort=` (list-sort.ts): tên cột của danh sách, vì `paged` sắp trên CTE đã lọc. */
const VEHICLE_MODEL_SORT = {
  model_name: "concat(brand,' ',model_name)",
  battery_capacity_kwh: 'battery_capacity_kwh',
  rated_range_km: 'rated_range_km',
  max_dc_kw: 'max_dc_kw',
  vehicles_in_use: 'vehicles_in_use',
  specs_updated_at: 'specs_updated_at',
};

export async function listVehicleModelCatalog(
  db: Db,
  search: URLSearchParams,
  select: string,
  serialize: (r: Row) => Row,
): Promise<VehicleModelsResult> {
  const { rest: q, sort } = takeSort(search, VEHICLE_MODEL_SORT);
  try {
    const { v, page, pageSize } = params(q, [
      'q',
      'brand',
      'is_active',
      'connector_type',
      'page',
      'page_size',
    ]);
    const args: unknown[] = [];
    const where = ['TRUE'];
    const add = (column: string, value: unknown, op = '=') => {
      args.push(value);
      where.push(`${column} ${op} $${args.length}`);
    };
    if (v.q) add("concat(m.brand,' ',m.model_name)", `%${v.q}%`, 'ILIKE');
    if (v.brand) add('m.brand', v.brand);
    if (v.is_active) {
      if (!['true', 'false'].includes(v.is_active)) return invalid();
      add('m.is_active', v.is_active === 'true');
    }
    if (v.connector_type) {
      if (!types.includes(v.connector_type)) return invalid();
      args.push(v.connector_type);
      where.push(
        `EXISTS(SELECT 1 FROM vehicle_model_connector_types ct WHERE ct.vehicle_model_id=m.id AND ct.connector_type=$${args.length})`,
      );
    }
    // Mapping and catalog predicates share the same statement snapshot as the total.
    const result = await paged(
      db,
      `${select} WHERE ${where.join(' AND ')} ORDER BY ${orderBy(sort, 'm.is_active DESC,m.brand,m.model_name,m.id')}`,
      args,
      page,
      pageSize,
    );
    const b = result.body as { items: Row[] };
    b.items = b.items.map((r) =>
      serialize({
        ...r,
        specs_updated_at: r.specs_updated_at ? new Date(String(r.specs_updated_at)) : null,
      }),
    );
    return result;
  } catch (e) {
    if ((e as Error).message === 'invalid_input') return invalid();
    throw e;
  }
}
export async function vehicleModelDetailRoute(
  db: Db,
  actor: string,
  route: VehicleModelsRoute,
  body: Row | undefined,
  q: URLSearchParams,
  select: string,
  serialize: (r: Row) => Row,
): Promise<VehicleModelsResult> {
  if (!route.id || BigInt(route.id) > maxId) return missing();
  const model = (await db.$client.query(`${select} WHERE m.id=$1`, [route.id])).rows[0];
  if (!model) return missing();
  try {
    if (route.kind === 'detail') {
      params(q, []);
      return { status: 200, body: serialize(model) };
    }
    if (route.kind === 'connector-types' && route.operation !== 'GET')
      return await mappingWrite(db, actor, route, body, q);
    const { v, page, pageSize } = params(q, [
      'page',
      'page_size',
      ...(route.kind === 'connector-types'
        ? ['connector_type', 'current']
        : route.kind === 'compatible-sites'
          ? ['q', 'site_id', 'charge_point_id', 'status']
          : route.kind === 'vehicles'
            ? ['q', 'driver_id', 'removed']
            : route.kind === 'spec-events'
              ? ['field', 'source', 'from', 'to']
              : ['from', 'to']),
    ]);
    const args: unknown[] = [route.id];
    const where: string[] = [];
    const add = (expr: string, val: unknown, op = '=') => {
      args.push(val);
      where.push(`${expr} ${op} $${args.length}`);
    };
    if (route.kind === 'connector-types') {
      if (v.connector_type) {
        if (!types.includes(v.connector_type)) return invalid();
        add('connector_type', v.connector_type);
      }
      if (v.current) {
        if (!['ac', 'dc'].includes(v.current)) return invalid();
        add('current', v.current);
      }
      return paged(
        db,
        `SELECT connector_type::text,current,max_kw::float8 AS max_kw FROM vehicle_model_connector_types WHERE vehicle_model_id=$1 ${where.length ? 'AND ' + where.join(' AND ') : ''} ORDER BY connector_type,current`,
        args,
        page,
        pageSize,
      );
    }
    if (route.kind === 'compatible-sites') {
      if (v.q) add("concat(st.site_name,' ',cp.display_code)", `%${v.q}%`, 'ILIKE');
      if (v.site_id) add('st.id', v.site_id);
      if (v.charge_point_id) add('cp.id', v.charge_point_id);
      if (v.status) {
        if (
          ![
            'Available',
            'Preparing',
            'Charging',
            'SuspendedEV',
            'SuspendedEVSE',
            'Finishing',
            'Reserved',
            'Unavailable',
            'Faulted',
          ].includes(v.status)
        )
          return invalid();
        add('c.status::text', v.status);
      }
      return paged(
        db,
        `SELECT st.id::text AS site_id,st.site_name AS site_name,cp.id::text AS charge_point_id,cp.display_code,c.id::text AS connector_id,c.connector_no,c.connector_type::text,c.status::text,${connectorPowerKw}::float8 AS max_power_kw,vmct.max_kw::float8 AS vehicle_max_kw
        FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id JOIN sites st ON st.id=cp.site_id JOIN vehicle_model_connector_types vmct ON ${matchingVehicleConnector('$1')}
        WHERE ${availableConnector} ${where.length ? 'AND ' + where.join(' AND ') : ''} ORDER BY st.id,cp.id,c.connector_no,c.id`,
        args,
        page,
        pageSize,
      );
    }
    if (route.kind === 'vehicles') {
      // T236: plate compared by the 0018 key (spaces, `-`, `.`, case ignored); answer masked.
      if (v.q) add(PLATE_KEY_SQL.replace('plate_number', 'v.plate_number'), plateKey(v.q) ?? '');
      if (v.driver_id) add('v.driver_id', v.driver_id);
      if (v.removed && !['true', 'false'].includes(v.removed)) return invalid();
      where.push(v.removed === 'true' ? 'v.removed_at IS NOT NULL' : 'v.removed_at IS NULL');
      const res = await paged(
        db,
        `SELECT v.id::text AS vehicle_id,v.driver_id::text AS driver_id,v.plate_number,v.is_default,v.removed_at FROM vehicles v WHERE v.vehicle_model_id=$1 AND ${where.join(' AND ')} ORDER BY v.id DESC`,
        args,
        page,
        pageSize,
      );
      const body = res.body as { items: { plate_number: string }[] };
      body.items = body.items.map((x) => ({ ...x, plate_number: maskPlate(x.plate_number)! }));
      return res;
    }
    if (route.kind === 'spec-events') {
      if (v.field) add('field', v.field);
      if (v.source) add("source->>'type'", v.source);
      if (v.from) add('occurred_at', v.from, '>=');
      if (v.to) add('occurred_at', v.to, '<');
      return paged(
        db,
        `SELECT id::text,field,before_value,after_value,source,actor_id::text,occurred_at FROM vehicle_model_spec_events WHERE vehicle_model_id=$1 ${where.length ? 'AND ' + where.join(' AND ') : ''} ORDER BY occurred_at DESC,id DESC`,
        args,
        page,
        pageSize,
      );
    }
    if (v.from) add('s.received_started_at', v.from, '>=');
    if (v.to) add('s.received_started_at', v.to, '<');
    const stats = (
      await db.$client.query(
        `WITH eligible AS (SELECT s.* FROM sessions s JOIN vehicles v ON v.id=s.vehicle_id WHERE v.vehicle_model_id=$1 ${where.length ? 'AND ' + where.join(' AND ') : ''}), measured AS (SELECT (meter_stop_wh-meter_start_wh)/1000.0 AS kwh,extract(epoch FROM (received_stopped_at-received_started_at))/3600.0 AS hours FROM eligible WHERE meter_stop_wh>=meter_start_wh AND received_stopped_at>received_started_at)
      SELECT (SELECT count(*)::int FROM eligible) AS sessions_total,count(*)::int AS measured_sessions,avg(kwh)::float8 AS average_kwh,(sum(kwh)/nullif(sum(hours),0))::float8 AS average_power_kw FROM measured`,
        args,
      )
    ).rows[0];
    return { status: 200, body: stats };
  } catch (e) {
    if ((e as Error).message === 'invalid_input') return invalid();
    throw e;
  }
}
async function mappingWrite(
  db: Db,
  actor: string,
  route: VehicleModelsRoute,
  body: Row | undefined,
  q: URLSearchParams,
): Promise<VehicleModelsResult> {
  params(q, []);
  const b = body ?? {};
  const deleting = route.operation === 'DELETE';
  const allowed = route.connector ? ['max_kw'] : ['connector_type', 'current', 'max_kw'];
  if (Object.keys(b).some((k) => !allowed.includes(k)) || (!deleting && !('max_kw' in b)))
    return invalid();
  const type = route.connector ?? b.connector_type,
    current = route.current ?? b.current,
    power = b.max_kw;
  if (
    !types.includes(String(type)) ||
    !['ac', 'dc'].includes(String(current)) ||
    (type === 'type2') !== (current === 'ac')
  )
    return invalid();
  if (
    !deleting &&
    power !== null &&
    (typeof power !== 'number' || !Number.isFinite(power) || power <= 0 || power > 1000)
  )
    return invalid();
  const c = await db.$client.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('powerme.actor',$1,true)", [actor]);
    const m = (
      await c.query('SELECT max_ac_kw,max_dc_kw FROM vehicle_models WHERE id=$1 FOR UPDATE', [
        route.id,
      ])
    ).rows[0];
    if (!m) {
      await c.query('ROLLBACK');
      return missing();
    }
    const cap = Number(current === 'ac' ? m.max_ac_kw : m.max_dc_kw);
    if (power !== null && cap > 0 && Number(power) > cap) {
      await c.query('ROLLBACK');
      return { status: 422, body: { error: 'mapping_power_exceeds_model' } };
    }
    let r;
    if (deleting)
      r = await c.query(
        'DELETE FROM vehicle_model_connector_types WHERE vehicle_model_id=$1 AND connector_type=$2 AND current=$3 RETURNING connector_type::text,current,max_kw::float8 AS max_kw',
        [route.id, type, current],
      );
    else if (route.connector) {
      const old = (
        await c.query(
          'SELECT max_kw::float8 AS max_kw FROM vehicle_model_connector_types WHERE vehicle_model_id=$1 AND connector_type=$2 AND current=$3',
          [route.id, type, current],
        )
      ).rows[0];
      if (old && old.max_kw === power) {
        await c.query('COMMIT');
        return { status: 200, body: { connector_type: type, current, max_kw: power } };
      }
      r = await c.query(
        'UPDATE vehicle_model_connector_types SET max_kw=$4 WHERE vehicle_model_id=$1 AND connector_type=$2 AND current=$3 RETURNING connector_type::text,current,max_kw::float8 AS max_kw',
        [route.id, type, current, power],
      );
    } else
      r = await c.query(
        'INSERT INTO vehicle_model_connector_types(vehicle_model_id,connector_type,current,max_kw) VALUES($1,$2,$3,$4) RETURNING connector_type::text,current,max_kw::float8 AS max_kw',
        [route.id, type, current, power],
      );
    if (r.rowCount)
      await c.query(
        'UPDATE vehicle_models SET specs_updated_at=now(),specs_updated_by=$2,updated_at=now() WHERE id=$1',
        [route.id, actor],
      );
    await c.query('COMMIT');
    return r.rowCount
      ? { status: deleting ? 204 : route.connector ? 200 : 201, body: deleting ? null : r.rows[0] }
      : { status: 404, body: { error: 'mapping_not_found' } };
  } catch (e) {
    await c.query('ROLLBACK');
    if ((e as { code: string }).code === '23505')
      return { status: 409, body: { error: 'mapping_exists' } };
    throw e;
  } finally {
    c.release();
  }
}
