import { orderBy, takeSort } from './list-sort.js';
import { MAX_CONNECTORS_PER_CP } from '../stations/connector-policy.js';
/**
 * T173 — Admin quản lý danh mục model trụ (RolesGuard `admin`, migration 0039):
 *   GET   /api/admin/v1/charge-point-models[?active=true]  mọi model (hoặc chỉ model đang dùng được)
 *   POST  /api/admin/v1/charge-point-models                thêm model → 201
 *   PATCH /api/admin/v1/charge-point-models/{id}           sửa / ẩn-hiện → 200
 *   POST  /api/admin/v1/charge-point-models/import[?dry_run=1]  nhập nhiều model một lần
 *
 * VÌ SAO: Admin đăng ký trụ bằng cách chọn model; kích hoạt trụ sinh súng theo `connectors` của model
 * (WF-05 phương án A). Danh mục phải sửa được trên dashboard và nhập được từ file catalogue (Excel).
 *
 * LUẬT
 *   - Không xoá model: `is_active=false` ẩn khỏi ô chọn khi đăng ký trụ; trụ đã đăng ký giữ model.
 *   - Model đã có trụ dùng (`in_use` > 0) chỉ đổi được `is_active` và `specs`: súng, công suất, mã in
 *     của trụ đã sinh theo model, đổi model sẽ làm lệch dữ liệu trụ → 409 `model_in_use`.
 *   - Cột tóm tắt (`connector_type` = loại súng 1, `connector_count`, `max_current_a` = dòng lớn nhất)
 *     ghi lại mỗi lần lưu; Driver API và gợi ý trạm đọc các cột này.
 *   - Nhập file: từng dòng kiểm như POST; khớp model theo `code`. Dòng thiếu `specs` / `is_active`
 *     giữ giá trị đang có. `dry_run=1` chỉ báo kết quả từng
 *     dòng; không có `dry_run` thì ghi tất cả trong một transaction, có dòng lỗi thì không ghi gì (422).
 *   - Mỗi lần ghi đặt `updated_at=now()`.
 */
import { Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import { chargePointModels, type CatalogConnector } from '../db/schema/stations.js';
import { AuthError } from '../users/auth.js';

const logger = new Logger('AdminChargePointModels');

const CONNECTOR_TYPES = ['ccs2', 'chademo', 'gbt', 'type2'] as const;
const FIELDS = [
  'code',
  'vendor',
  'series',
  'display_prefix',
  'rated_power_kw',
  'min_voltage_v',
  'max_voltage_v',
  'connectors',
  'specs',
  'is_active',
] as const;
type Field = (typeof FIELDS)[number];
/** Đổi được khi model đã có trụ dùng. */
const FREE_WHEN_IN_USE: Field[] = ['specs', 'is_active'];
export const MAX_IMPORT_ROWS = 100;
const CODE_RE = /^[A-Za-z0-9._-]{2,20}$/;
const PREFIX_RE = /^[A-Z0-9]{1,6}$/;

export type ChargePointModelsRoute =
  | { kind: 'list'; methods: readonly ['GET', 'POST'] }
  | { kind: 'create'; methods: readonly ['GET', 'POST'] }
  | { kind: 'import'; methods: readonly ['POST'] }
  | { kind: 'detail'; id: number; methods: readonly ['GET', 'PATCH'] }
  | { kind: 'update'; id: number; methods: readonly ['GET', 'PATCH'] };

/** `rest` = đường dẫn sau /api/admin/v1. */
export function matchChargePointModelsRoute(
  rest: string,
  method?: string,
): ChargePointModelsRoute | null {
  if (rest === '/charge-point-models')
    return method === 'POST'
      ? { kind: 'create', methods: ['GET', 'POST'] }
      : { kind: 'list', methods: ['GET', 'POST'] };
  if (rest === '/charge-point-models/import') return { kind: 'import', methods: ['POST'] };
  const m = /^\/charge-point-models\/([1-9][0-9]{0,15})$/.exec(rest);
  if (!m) return null;
  const id = Number(m[1]);
  return method === 'GET'
    ? { kind: 'detail', id, methods: ['GET', 'PATCH'] }
    : { kind: 'update', id, methods: ['GET', 'PATCH'] };
}

/** A complete model after validation, in API field names. */
export interface ModelValues {
  code: string;
  vendor: string;
  series: string;
  display_prefix: string;
  rated_power_kw: number;
  min_voltage_v: number;
  max_voltage_v: number;
  connectors: CatalogConnector[];
  specs: Record<string, string>;
  is_active: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Kiểm một model đầy đủ (POST, dòng nhập file, hoặc PATCH đã gộp với giá trị cũ). Trả mọi lỗi để
 * màn nhập file hiện hết lỗi của một dòng một lần.
 */
export function checkModel(b: Record<string, unknown>): {
  value?: ModelValues;
  errors: string[];
} {
  const errors: string[] = [];
  const extra = Object.keys(b).filter((k) => !(FIELDS as readonly string[]).includes(k));
  if (extra.length) errors.push(`Trường lạ: ${extra.join(', ')}`);
  const str = (k: Field, label: string, max: number) => {
    const v = b[k];
    if (typeof v !== 'string' || !v.trim()) {
      errors.push(`Thiếu ${label}`);
      return '';
    }
    const t = v.trim();
    if (t.length > max) errors.push(`${label} tối đa ${max} ký tự`);
    return t;
  };
  const int = (k: Field, label: string, max: number) => {
    const v = b[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > max) {
      errors.push(`${label} phải là số nguyên từ 1 đến ${max}`);
      return 0;
    }
    return v;
  };
  const code = str('code', 'mã model', 20);
  if (code && !CODE_RE.test(code)) errors.push('Mã model 2–20 ký tự chữ, số, ".", "_" hoặc "-"');
  const vendor = str('vendor', 'hãng', 20);
  const series = str('series', 'dòng máy', 10);
  const prefix = str('display_prefix', 'tiền tố mã in', 6);
  if (prefix && !PREFIX_RE.test(prefix)) errors.push('Tiền tố mã in 1–6 ký tự HOA hoặc số');
  const kw = b['rated_power_kw'];
  let rated = 0;
  if (typeof kw !== 'number' || !Number.isFinite(kw) || kw <= 0 || kw > 10000)
    errors.push('Công suất (kW) phải là số lớn hơn 0');
  else rated = Math.round(kw * 100) / 100;
  const minV = int('min_voltage_v', 'Điện áp thấp nhất (V)', 2000);
  const maxV = int('max_voltage_v', 'Điện áp cao nhất (V)', 2000);
  if (minV && maxV && minV >= maxV) errors.push('Điện áp thấp nhất phải nhỏ hơn cao nhất');

  const guns: CatalogConnector[] = [];
  const list = b['connectors'];
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_CONNECTORS_PER_CP)
    errors.push(`Model có từ 1 đến ${MAX_CONNECTORS_PER_CP} súng`);
  else
    list.forEach((g, i) => {
      const no = i + 1;
      if (!isObj(g)) return void errors.push(`Súng ${no} không hợp lệ`);
      const type = g['type'];
      const amps = g['max_current_a'];
      if (typeof type !== 'string' || !(CONNECTOR_TYPES as readonly string[]).includes(type))
        errors.push(`Súng ${no}: loại phải là ${CONNECTOR_TYPES.join(', ')}`);
      if (typeof amps !== 'number' || !Number.isInteger(amps) || amps <= 0 || amps > 2000)
        errors.push(`Súng ${no}: dòng tối đa (A) phải là số nguyên lớn hơn 0`);
      const unknown = Object.keys(g).filter((k) => !['no', 'type', 'max_current_a'].includes(k));
      if (unknown.length) errors.push(`Súng ${no}: trường lạ ${unknown.join(', ')}`);
      guns.push({ no, type: type as CatalogConnector['type'], max_current_a: amps as number });
    });

  const specs: Record<string, string> = {};
  const rawSpecs = b['specs'] ?? {};
  if (!isObj(rawSpecs)) errors.push('Thông số thêm phải là danh sách tên → giá trị');
  else {
    const entries = Object.entries(rawSpecs);
    if (entries.length > 20) errors.push('Tối đa 20 thông số thêm');
    for (const [k, v] of entries) {
      if (!k.trim() || k.length > 40 || typeof v !== 'string' || v.length > 200)
        errors.push(`Thông số "${k}" không hợp lệ (tên ≤ 40, giá trị là chữ ≤ 200 ký tự)`);
      else specs[k.trim()] = v.trim();
    }
  }
  const active = b['is_active'] ?? true;
  if (typeof active !== 'boolean') errors.push('is_active phải là true/false');

  if (errors.length) return { errors };
  return {
    errors,
    value: {
      code,
      vendor,
      series,
      display_prefix: prefix,
      rated_power_kw: rated,
      min_voltage_v: minV,
      max_voltage_v: maxV,
      connectors: guns,
      specs,
      is_active: active as boolean,
    },
  };
}

/** Values → table columns, with the summary columns the driver API reads. */
function columns(v: ModelValues) {
  return {
    code: v.code,
    vendor: v.vendor,
    series: v.series,
    displayPrefix: v.display_prefix,
    ratedPowerKw: String(v.rated_power_kw),
    minVoltageV: v.min_voltage_v,
    maxVoltageV: v.max_voltage_v,
    connectors: v.connectors,
    connectorType: v.connectors[0]!.type,
    connectorCount: v.connectors.length,
    maxCurrentA: Math.max(...v.connectors.map((c) => c.max_current_a)),
    specs: v.specs,
    isActive: v.is_active,
  };
}

type ModelRow = {
  id: string;
  code: string;
  vendor: string;
  series: string;
  display_prefix: string;
  rated_power_kw: number;
  min_voltage_v: number;
  max_voltage_v: number;
  connectors: CatalogConnector[];
  connector_type: string;
  connector_count: number;
  max_current_a: number;
  specs: Record<string, string>;
  is_active: boolean;
  in_use: number;
  updated_at: Date | string;
};

const SELECT = `SELECT m.id::text AS id,m.code,m.vendor,m.series,m.display_prefix,
    m.rated_power_kw::float8 AS rated_power_kw,m.min_voltage_v,m.max_voltage_v,m.connectors,
    m.connector_type::text AS connector_type,m.connector_count,m.max_current_a,m.specs,m.is_active,
    (SELECT count(*)::int FROM charge_points cp WHERE cp.model_id=m.id) AS in_use,m.updated_at
  FROM charge_point_models m`;

const wire = (r: ModelRow) => ({
  ...r,
  updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at,
});

const MODEL_SORT = {
  code: 'm.code',
  rated_power_kw: 'm.rated_power_kw',
  in_use: '(SELECT count(*) FROM charge_points cp WHERE cp.model_id=m.id)',
  updated_at: 'm.updated_at',
};
const MODEL_LIST_KEYS = ['active', 'q', 'connector_type', 'page', 'page_size'];
const MAX_MODEL_PAGE_SIZE = 100;

/**
 * Danh mục cho màn "Model trụ" và ô chọn model (`active=true`). Không có `page` → trả hết (ô chọn,
 * xuất file); có `page` → một trang. `total` luôn là số dòng khớp bộ lọc.
 */
export async function listChargePointModels(db: Db, search: URLSearchParams) {
  const { rest: query, sort } = takeSort(search, MODEL_SORT);
  const keys = [...query.keys()];
  const active = query.get('active');
  const type = query.get('connector_type');
  const q = (query.get('q') ?? '').trim();
  const int = (raw: string | null, fallback: number) =>
    raw === null ? fallback : /^[1-9][0-9]{0,5}$/.test(raw) ? Number(raw) : NaN;
  const page = int(query.get('page'), 1);
  const pageSize = int(query.get('page_size'), 20);
  if (
    keys.some((k) => !MODEL_LIST_KEYS.includes(k)) ||
    new Set(keys).size !== keys.length ||
    (active !== null && active !== 'true' && active !== 'false') ||
    (type !== null && !/^[A-Za-z0-9_-]{1,20}$/.test(type)) ||
    q.length > 100 ||
    /[\x00-\x1f\x7f]/.test(q) ||
    (query.has('page_size') && !query.has('page')) ||
    !(page >= 1) ||
    !(pageSize >= 1 && pageSize <= MAX_MODEL_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  const where = `WHERE ($1::boolean IS NULL OR m.is_active=$1)
    AND ($2::text IS NULL
      OR strpos(lower(concat_ws(' ',m.code,m.vendor,m.series,m.display_prefix)),lower($2))>0)
    AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(m.connectors) c
      WHERE c->>'type'=$3))`;
  const params = [active === null ? null : active === 'true', q || null, type];
  const paged = query.has('page');
  const rows = (
    await db.$client.query<ModelRow>(
      `${SELECT} ${where}
       ORDER BY ${orderBy(sort, 'm.is_active DESC,m.series,m.rated_power_kw,m.code')}
       ${paged ? 'LIMIT $4 OFFSET $5' : ''}`,
      paged ? [...params, pageSize, (page - 1) * pageSize] : params,
    )
  ).rows;
  const total = paged
    ? Number(
        (
          await db.$client.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM charge_point_models m ${where}`,
            params,
          )
        ).rows[0]!.n,
      )
    : rows.length;
  return {
    items: rows.map(wire),
    total,
    ...(paged ? { page, page_size: pageSize } : {}),
  };
}

/** Một model, kèm `in_use`; trụ dùng model lấy ở `GET /charge-points?model_id=`. */
export async function getChargePointModel(db: Db, id: number) {
  const row = (await db.$client.query<ModelRow>(`${SELECT} WHERE m.id=$1`, [id])).rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  return wire(row);
}

/** API view of a row, for comparing and merging. */
const asValues = (r: ModelRow): ModelValues => ({
  code: r.code,
  vendor: r.vendor,
  series: r.series,
  display_prefix: r.display_prefix,
  rated_power_kw: Number(r.rated_power_kw),
  min_voltage_v: r.min_voltage_v,
  max_voltage_v: r.max_voltage_v,
  connectors: r.connectors,
  specs: r.specs,
  is_active: r.is_active,
});

/** Fields whose value differs (connectors and specs compared as JSON). */
function changed(a: ModelValues, b: ModelValues): Field[] {
  return FIELDS.filter((f) => JSON.stringify(a[f]) !== JSON.stringify(b[f]));
}

const lockedMessage = (fields: Field[]) =>
  `Model đã có trụ dùng, chỉ đổi được ẩn/hiện và thông số thêm (đang đổi: ${fields.join(', ')})`;

export interface ChargePointModelsResult {
  status: number;
  body: unknown;
}

/** POST / PATCH / import; `body` is the parsed JSON object. */
export async function runChargePointModelsRoute(
  db: Db,
  adminUserId: string,
  route: Exclude<ChargePointModelsRoute, { kind: 'list' | 'detail' }>,
  body: Record<string, unknown>,
  query: URLSearchParams,
): Promise<ChargePointModelsResult> {
  if (route.kind === 'import') return runImport(db, adminUserId, body, query);
  if ([...query.keys()].length) throw new AuthError(400, 'invalid_input');

  if (route.kind === 'create') {
    const { value, errors } = checkModel(body);
    if (!value) return { status: 400, body: { error: 'invalid_input', detail: errors.join('; ') } };
    try {
      const [row] = await db
        .insert(chargePointModels)
        .values(columns(value))
        .returning({ id: chargePointModels.id });
      logger.log(`charge point model ${value.code} created by admin ${adminUserId}`);
      return { status: 201, body: await one(db, String(row!.id)) };
    } catch (e) {
      if (pgCode(e) === '23505') return codeTaken();
      throw e;
    }
  }

  // PATCH: merge onto the current row, validate the whole model, then apply the in-use lock.
  const extra = Object.keys(body).filter((k) => !(FIELDS as readonly string[]).includes(k));
  if (!Object.keys(body).length || extra.length)
    return {
      status: 400,
      body: {
        error: 'invalid_input',
        detail: extra.length ? `Trường lạ: ${extra}` : 'Không có gì để sửa',
      },
    };
  return db.transaction(async (tx) => {
    const cur = (
      await tx.execute<ModelRow>(sql`${sql.raw(SELECT)} WHERE m.id=${route.id} FOR UPDATE OF m`)
    ).rows[0];
    if (!cur)
      return { status: 404, body: { error: 'model_not_found', detail: 'Không có model này' } };
    const before = asValues(cur);
    const { value, errors } = checkModel({ ...before, ...body });
    if (!value) return { status: 400, body: { error: 'invalid_input', detail: errors.join('; ') } };
    const diff = changed(before, value);
    const locked = diff.filter((f) => !FREE_WHEN_IN_USE.includes(f));
    if (cur.in_use > 0 && locked.length)
      return { status: 409, body: { error: 'model_in_use', detail: lockedMessage(locked) } };
    if (diff.length) {
      try {
        await tx
          .update(chargePointModels)
          .set({ ...columns(value), updatedAt: new Date() })
          .where(eq(chargePointModels.id, route.id));
      } catch (e) {
        if (pgCode(e) === '23505') return codeTaken();
        throw e;
      }
      logger.log(
        `charge point model ${route.id} updated by admin ${adminUserId}: ${diff.join(',')}`,
      );
    }
    const saved = (await tx.execute<ModelRow>(sql`${sql.raw(SELECT)} WHERE m.id=${route.id}`))
      .rows[0]!;
    return { status: 200, body: wire(saved) };
  });
}

/** Postgres error code; Drizzle wraps the driver error in `cause`. */
const pgCode = (e: unknown) =>
  (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code;

const codeTaken = () => ({
  status: 409,
  body: { error: 'model_code_taken', detail: 'Đã có model cùng mã' },
});

async function one(db: Db, id: string) {
  return wire((await db.$client.query<ModelRow>(`${SELECT} WHERE m.id=$1`, [id])).rows[0]!);
}

/** `dry_run` flag of an import: absent, or exactly `1` / `true`. */
export function dryRunParam(query: URLSearchParams): boolean {
  const keys = [...query.keys()];
  if (keys.some((k) => k !== 'dry_run') || keys.length > 1)
    throw new AuthError(400, 'invalid_input');
  const v = query.get('dry_run');
  if (v === null) return false;
  if (v !== '1' && v !== 'true') throw new AuthError(400, 'invalid_input');
  return true;
}

/** `{rows: [...]}` with 1..MAX_IMPORT_ROWS objects, or a 400 detail. */
export function importRows(body: Record<string, unknown>): unknown[] | string {
  const extra = Object.keys(body).filter((k) => k !== 'rows');
  const rows = body['rows'];
  if (extra.length || !Array.isArray(rows)) return 'Thân yêu cầu là { rows: [...] }';
  if (rows.length < 1) return 'File không có dòng nào';
  if (rows.length > MAX_IMPORT_ROWS) return `Tối đa ${MAX_IMPORT_ROWS} dòng mỗi lần nhập`;
  return rows;
}

async function runImport(
  db: Db,
  adminUserId: string,
  body: Record<string, unknown>,
  query: URLSearchParams,
): Promise<ChargePointModelsResult> {
  const dryRun = dryRunParam(query);
  const rows = importRows(body);
  if (typeof rows === 'string')
    return { status: 400, body: { error: 'invalid_input', detail: rows } };

  return db.transaction(async (tx) => {
    // Lock the whole catalog so two imports at once cannot both "create" the same code.
    await tx.execute(sql`LOCK TABLE charge_point_models IN SHARE ROW EXCLUSIVE MODE`);
    const existing = new Map(
      (await tx.execute<ModelRow>(sql.raw(SELECT))).rows.map((r) => [r.code, r] as const),
    );
    const seen = new Map<string, number>();
    const plan: { id?: string; value: ModelValues; action: 'create' | 'update' | 'unchanged' }[] =
      [];
    const results = rows.map((raw, i) => {
      const row = i + 1;
      const r = isObj(raw) ? raw : {};
      const key = typeof r['code'] === 'string' ? r['code'].trim() : '';
      // A file without the optional columns keeps what the model already has.
      const known = existing.get(key);
      const merged = known ? { specs: known.specs, is_active: known.is_active, ...r } : r;
      const { value, errors } = isObj(raw)
        ? checkModel(merged)
        : { value: undefined, errors: ['Dòng không hợp lệ'] };
      const dup = key ? seen.get(key) : undefined;
      if (dup) errors.push(`Mã trùng với dòng ${dup}`);
      else if (key) seen.set(key, row);
      if (value) {
        const cur = existing.get(value.code);
        if (cur) {
          const diff = changed(asValues(cur), value);
          const locked = diff.filter((f) => !FREE_WHEN_IN_USE.includes(f));
          if (cur.in_use > 0 && locked.length) errors.push(lockedMessage(locked));
          if (!errors.length)
            plan.push({ id: cur.id, value, action: diff.length ? 'update' : 'unchanged' });
        } else if (!errors.length) plan.push({ value, action: 'create' });
      }
      const action = errors.length ? null : plan[plan.length - 1]!.action;
      return { row, key, action, errors };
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
      if (p.action === 'create') await tx.insert(chargePointModels).values(columns(p.value));
      else if (p.action === 'update')
        await tx
          .update(chargePointModels)
          .set({ ...columns(p.value), updatedAt: new Date() })
          .where(eq(chargePointModels.id, Number(p.id)));
    }
    logger.log(
      `charge point models imported by admin ${adminUserId}: ${result.created} created, ${result.updated} updated`,
    );
    return { status: 200, body: result };
  });
}
