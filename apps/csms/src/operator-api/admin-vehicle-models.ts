/**
 * QA-24 — Admin quản lý danh mục mẫu xe và nguồn thông số (RolesGuard `admin`):
 *   GET   /api/admin/v1/vehicle-models        mọi mẫu (cả đã ẩn), kèm số xe đang dùng và mức tin cậy
 *   POST  /api/admin/v1/vehicle-models        thêm mẫu → 201
 *   PATCH /api/admin/v1/vehicle-models/{id}   sửa thông số / nguồn / ẩn-hiện → 200
 *   POST  /api/admin/v1/vehicle-models/import[?dry_run=1]  nhập nhiều mẫu một lần (T173)
 *
 * VÌ SAO: app tài xế lọc cổng hợp xe và ước tính tầm đi, thời gian sạc, chi phí từ thông số mẫu xe.
 * Số phải có nguồn: Admin ghi loại nguồn (hãng công bố / bên thứ ba / ước lượng / chưa xác minh) và
 * link; backend tính mức tin cậy (hàm `vehicle_spec_confidence`, migration 0037) để app nói rõ ước
 * tính đáng tin tới đâu. Tài xế chọn thẳng một mẫu trong danh sách (không có cấp phiên bản).
 *
 * LUẬT
 *   - Không xoá mẫu: `is_active=false` ẩn khỏi danh sách chọn xe, xe tài xế đã thêm vẫn giữ (lịch sử
 *     phiên, gợi ý vẫn đọc được thông số).
 *   - manufacturer / third_party phải có `spec_source_url` (https); trùng (brand, model_name) → 409.
 *   - Mỗi lần ghi đặt `specs_updated_at=now()` và `specs_updated_by` = Admin của token (không lấy từ
 *     body); `updated_at=now()`.
 *   - Nhập file (T173): khớp mẫu theo (brand, model_name); mỗi dòng kiểm như POST; cột tuỳ chọn bỏ
 *     trống ở mẫu đã có thì giữ giá trị cũ. `dry_run=1` chỉ báo
 *     kết quả từng dòng; không có thì ghi tất cả trong một transaction, có dòng lỗi thì không ghi (422).
 */
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import { dryRunParam, importRows } from './admin-charge-point-models.js';
import { SPEC_CONFIDENCE_SQL } from '../sessions/vehicle-fit.js';

const logger = new Logger('AdminVehicleModels');
const CONNECTOR_TYPES = ['ccs2', 'chademo', 'gbt', 'type2'];
const SOURCES = ['manufacturer', 'third_party', 'estimate', 'unverified'];
const FIELDS = [
  'brand',
  'model_name',
  'connector_type',
  'battery_capacity_kwh',
  'rated_range_km',
  'max_dc_kw',
  'is_vinfast',
  'spec_source',
  'spec_source_url',
  'spec_source_note',
  'is_active',
] as const;
type Field = (typeof FIELDS)[number];
const REQUIRED_ON_CREATE: Field[] = ['brand', 'model_name', 'connector_type', 'spec_source'];

export interface VehicleModelsRoute {
  kind: 'list' | 'create' | 'update' | 'import';
  id?: string;
  methods: readonly string[];
}

/** `rest` = đường dẫn sau /api/admin/v1. */
export function matchVehicleModelsRoute(rest: string, method?: string): VehicleModelsRoute | null {
  if (rest === '/vehicle-models')
    return { kind: method === 'POST' ? 'create' : 'list', methods: ['GET', 'POST'] };
  if (rest === '/vehicle-models/import') return { kind: 'import', methods: ['POST'] };
  const m = /^\/vehicle-models\/([1-9][0-9]{0,18})$/.exec(rest);
  return m ? { kind: 'update', id: m[1]!, methods: ['PATCH'] } : null;
}

class InputError extends Error {}
const bad = (detail: string) => new InputError(detail);

function text(v: unknown, name: string, max: number, nullable: boolean): string | null {
  if (v === null && nullable) return null;
  if (typeof v !== 'string') throw bad(`${name} phải là chuỗi`);
  const t = v.trim();
  if (!t) {
    if (nullable) return null;
    throw bad(`${name} không được trống`);
  }
  if (t.length > max) throw bad(`${name} tối đa ${max} ký tự`);
  return t;
}
function num(v: unknown, name: string, max: number, integer = false): number | null {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > max)
    throw bad(`${name} phải là số trong (0, ${max}]`);
  if (integer && !Number.isInteger(v)) throw bad(`${name} phải là số nguyên`);
  return integer ? v : Math.round(v * 100) / 100;
}

/** Thân POST/PATCH → giá trị cột đã kiểm (chỉ các trường có mặt). */
export function parseVehicleModelBody(
  body: Record<string, unknown> | undefined,
  create: boolean,
): Partial<Record<Field, unknown>> {
  const b = body ?? {};
  const extra = Object.keys(b).find((k) => !(FIELDS as readonly string[]).includes(k));
  if (extra) throw bad(`trường lạ ${extra}`);
  if (!create && Object.keys(b).length === 0) throw bad('không có trường nào để sửa');
  if (create) {
    const missing = REQUIRED_ON_CREATE.find((k) => b[k] === undefined);
    if (missing) throw bad(`thiếu ${missing}`);
  }
  const out: Partial<Record<Field, unknown>> = {};
  for (const [k, v] of Object.entries(b) as [Field, unknown][]) {
    switch (k) {
      case 'brand':
        out[k] = text(v, k, 60, false);
        break;
      case 'model_name':
        out[k] = text(v, k, 80, false);
        break;
      case 'connector_type':
        if (typeof v !== 'string' || !CONNECTOR_TYPES.includes(v))
          throw bad(`connector_type phải là một trong ${CONNECTOR_TYPES.join(', ')}`);
        out[k] = v;
        break;
      case 'battery_capacity_kwh':
        out[k] = num(v, k, 1000);
        break;
      case 'rated_range_km':
        out[k] = num(v, k, 2000, true);
        break;
      case 'max_dc_kw':
        out[k] = num(v, k, 1000);
        break;
      case 'is_vinfast':
      case 'is_active':
        if (typeof v !== 'boolean') throw bad(`${k} phải là true/false`);
        out[k] = v;
        break;
      case 'spec_source':
        if (typeof v !== 'string' || !SOURCES.includes(v))
          throw bad(`spec_source phải là một trong ${SOURCES.join(', ')}`);
        out[k] = v;
        break;
      case 'spec_source_url': {
        const url = text(v, k, 500, true);
        if (url !== null && !/^https:\/\/\S+$/.test(url))
          throw bad('spec_source_url phải là link https');
        out[k] = url;
        break;
      }
      case 'spec_source_note':
        out[k] = text(v, k, 300, true);
        break;
    }
  }
  return out;
}

const SELECT = `SELECT m.id::text AS vehicle_model_id,m.brand,m.model_name,m.connector_type::text AS connector_type,
    m.battery_capacity_kwh::float8 AS battery_capacity_kwh,m.rated_range_km,m.max_dc_kw::float8 AS max_dc_kw,
    m.is_vinfast,m.is_active,m.spec_source,m.spec_source_url,m.spec_source_note,m.specs_updated_at,
    u.full_name AS specs_updated_by_name,
    (SELECT count(*)::int FROM vehicles v WHERE v.vehicle_model_id=m.id AND v.removed_at IS NULL) AS vehicles_in_use,
    ${SPEC_CONFIDENCE_SQL} AS spec_confidence
  FROM vehicle_models m LEFT JOIN users u ON u.id=m.specs_updated_by`;

function row(r: Record<string, unknown>) {
  const at = r['specs_updated_at'] as Date | null;
  return { ...r, specs_updated_at: at ? at.toISOString() : null };
}

export interface VehicleModelsResult {
  status: number;
  body: unknown;
}

export async function runVehicleModelsRoute(
  db: Db,
  adminUserId: string,
  route: VehicleModelsRoute,
  body: Record<string, unknown> | undefined,
  query: URLSearchParams = new URLSearchParams(),
): Promise<VehicleModelsResult> {
  if (route.kind === 'import') return runVehicleImport(db, adminUserId, body ?? {}, query);
  if ([...query.keys()].length) return { status: 400, body: { error: 'invalid_input' } };
  if (route.kind === 'list') {
    const rows = (
      await db.$client.query(`${SELECT} ORDER BY m.is_active DESC,m.brand,m.model_name,m.id`)
    ).rows;
    return { status: 200, body: { items: rows.map(row) } };
  }
  let values: Partial<Record<Field, unknown>>;
  try {
    values = parseVehicleModelBody(body, route.kind === 'create');
  } catch (e) {
    if (e instanceof InputError)
      return { status: 400, body: { error: 'invalid_input', detail: e.message } };
    throw e;
  }
  const cols = Object.keys(values) as Field[];
  const params = cols.map((c) => values[c]);
  try {
    let id: string | undefined;
    if (route.kind === 'create') {
      id = (
        await db.$client.query<{ id: string }>(
          `INSERT INTO vehicle_models(${cols.join(',')},specs_updated_at,specs_updated_by)
           VALUES(${cols.map((c, i) => `$${i + 1}${c === 'connector_type' ? '::connector_type' : ''}`).join(',')},now(),$${cols.length + 1})
           RETURNING id::text AS id`,
          [...params, adminUserId],
        )
      ).rows[0]!.id;
    } else {
      const sets = cols.map(
        (c, i) => `${c}=$${i + 1}${c === 'connector_type' ? '::connector_type' : ''}`,
      );
      const r = await db.$client.query<{ id: string }>(
        `UPDATE vehicle_models SET ${sets.join(',')},specs_updated_at=now(),
           specs_updated_by=$${cols.length + 1},updated_at=now()
         WHERE id=$${cols.length + 2} RETURNING id::text AS id`,
        [...params, adminUserId, route.id],
      );
      if (!r.rowCount)
        return {
          status: 404,
          body: { error: 'vehicle_model_not_found', detail: 'Không có mẫu xe này' },
        };
      id = r.rows[0]!.id;
    }
    logger.log(`vehicle model ${id} ${route.kind}d by admin ${adminUserId}: ${cols.join(',')}`);
    const saved = (await db.$client.query(`${SELECT} WHERE m.id=$1`, [id])).rows[0]!;
    return { status: route.kind === 'create' ? 201 : 200, body: row(saved) };
  } catch (e) {
    const err = e as { code?: string; constraint?: string };
    if (err.code === '23505')
      return {
        status: 409,
        body: { error: 'vehicle_model_exists', detail: 'Đã có mẫu xe cùng hãng và tên mẫu' },
      };
    if (err.code === '23514' && err.constraint === 'vehicle_models_spec_source_url_required_check')
      return {
        status: 400,
        body: {
          error: 'source_url_required',
          detail: 'Nguồn "hãng công bố" hoặc "bên thứ ba" phải có link nguồn',
        },
      };
    if (err.code === '23514')
      return { status: 400, body: { error: 'invalid_input', detail: 'Giá trị không hợp lệ' } };
    throw e;
  }
}

/**
 * Một dòng nhập file → giá trị cột đã kiểm và MỌI lỗi (kiểm từng trường bằng `parseVehicleModelBody`,
 * cộng luật cần link nguồn của DB), để màn nhập hiện hết lỗi một dòng một lần.
 */
export function checkVehicleRow(r: Record<string, unknown>): {
  values?: Partial<Record<Field, unknown>>;
  errors: string[];
} {
  const errors: string[] = [];
  const values: Partial<Record<Field, unknown>> = {};
  const extra = Object.keys(r).filter((k) => !(FIELDS as readonly string[]).includes(k));
  if (extra.length) errors.push(`Trường lạ: ${extra.join(', ')}`);
  for (const k of REQUIRED_ON_CREATE) if (r[k] === undefined) errors.push(`Thiếu ${k}`);
  for (const k of FIELDS) {
    if (r[k] === undefined) continue;
    try {
      Object.assign(values, parseVehicleModelBody({ [k]: r[k] }, false));
    } catch (e) {
      if (e instanceof InputError) errors.push(e.message);
      else throw e;
    }
  }
  if (
    ['manufacturer', 'third_party'].includes(values['spec_source'] as string) &&
    !values['spec_source_url']
  )
    errors.push('Nguồn "hãng công bố" hoặc "bên thứ ba" phải có link nguồn');
  return errors.length ? { errors } : { values, errors };
}

/** Defaults of the optional fields a new model's row leaves out (an existing model keeps its own). */
const VEHICLE_DEFAULTS: Partial<Record<Field, unknown>> = {
  battery_capacity_kwh: null,
  rated_range_km: null,
  max_dc_kw: null,
  is_vinfast: false,
  spec_source_url: null,
  spec_source_note: null,
  is_active: true,
};

async function runVehicleImport(
  db: Db,
  adminUserId: string,
  body: Record<string, unknown>,
  query: URLSearchParams,
): Promise<VehicleModelsResult> {
  const dryRun = dryRunParam(query);
  const rows = importRows(body);
  if (typeof rows === 'string')
    return { status: 400, body: { error: 'invalid_input', detail: rows } };
  return db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE vehicle_models IN SHARE ROW EXCLUSIVE MODE`);
    const existing = new Map<string, Record<string, unknown>>(
      (
        await tx.execute<Record<string, unknown>>(
          sql`SELECT id::text AS id,brand,model_name,connector_type::text AS connector_type,
                battery_capacity_kwh::float8 AS battery_capacity_kwh,rated_range_km,max_dc_kw::float8 AS max_dc_kw,
                is_vinfast,is_active,spec_source,spec_source_url,spec_source_note FROM vehicle_models`,
        )
      ).rows.map((r) => [`${String(r['brand'])}\u0000${String(r['model_name'])}`, r] as const),
    );
    const seen = new Map<string, number>();
    const plan: { id?: string; values: Partial<Record<Field, unknown>>; action: string }[] = [];
    const results = rows.map((raw, i) => {
      const row = i + 1;
      const r =
        typeof raw === 'object' && raw !== null && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : null;
      const label = r
        ? `${String(r['brand'] ?? '').trim()} ${String(r['model_name'] ?? '').trim()}`.trim()
        : '';
      const { values, errors } = r
        ? checkVehicleRow(r)
        : { values: undefined, errors: ['Dòng không hợp lệ'] };
      let action: string | null = null;
      if (values) {
        const key = `${String(values['brand'])}\u0000${String(values['model_name'])}`;
        const dup = seen.get(key);
        if (dup) errors.push(`Trùng hãng và tên mẫu với dòng ${dup}`);
        else seen.set(key, row);
        const cur = existing.get(key);
        // New model: omitted optional fields take their defaults. Existing model: they stay as is.
        const full = cur ? values : { ...VEHICLE_DEFAULTS, ...values };
        const diff = cur
          ? FIELDS.filter((f) => f in full && JSON.stringify(full[f]) !== JSON.stringify(cur[f]))
          : [];
        if (!errors.length) {
          action = !cur ? 'create' : diff.length ? 'update' : 'unchanged';
          plan.push({ id: cur?.['id'] as string | undefined, values: full, action });
        }
      }
      return { row, key: label, action, errors };
    });
    const count = (a: string) => results.filter((r) => r.action === a).length;
    const result = {
      dry_run: dryRun,
      rows: results,
      created: count('create'),
      updated: count('update'),
      unchanged: count('unchanged'),
    };
    const bad = results.filter((r) => r.errors.length).length;
    if (dryRun) return { status: 200, body: result };
    if (bad)
      return {
        status: 422,
        body: {
          error: 'import_invalid',
          detail: `${bad} dòng có lỗi, chưa lưu dòng nào`,
          ...result,
        },
      };
    for (const p of plan) {
      if (p.action === 'unchanged') continue;
      const cols = Object.keys(p.values) as Field[];
      const vals = cols.map((c) =>
        c === 'connector_type' ? sql`${p.values[c]}::connector_type` : sql`${p.values[c]}`,
      );
      if (p.action === 'create')
        await tx.execute(
          sql`INSERT INTO vehicle_models(${sql.raw(cols.join(','))},specs_updated_at,specs_updated_by)
              VALUES(${sql.join(vals, sql`,`)},now(),${adminUserId})`,
        );
      else
        await tx.execute(
          sql`UPDATE vehicle_models SET updated_at=now(),specs_updated_at=now(),${sql.join(
            cols.map((c, i) => sql`${sql.raw(c)}=${vals[i]}`),
            sql`,`,
          )},specs_updated_by=${adminUserId}
              WHERE id=${p.id}`,
        );
    }
    logger.log(
      `vehicle models imported by admin ${adminUserId}: ${result.created} created, ${result.updated} updated`,
    );
    return { status: 200, body: result };
  });
}
