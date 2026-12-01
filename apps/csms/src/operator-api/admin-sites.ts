/**
 * QA-25 — Admin dựng trạm và trụ cho đơn vị vận hành (contract §3.2b), RolesGuard `admin`:
 *   GET  /api/admin/v1/sites?operator_id=          danh sách site, kèm số trụ theo model và trạng thái
 *   POST /api/admin/v1/sites                       tạo site cho một đơn vị + (tuỳ chọn) N trụ theo model
 *   POST /api/admin/v1/sites/{id}/charge-points    thêm N trụ theo model vào site có sẵn
 *   PATCH /api/admin/v1/sites/{id}                 T207: sửa tên, địa chỉ, toạ độ, cờ VinFast; site_code
 *                                                  không đổi (BR-P53), trụ và mã in không đụng tới
 *
 * VÌ SAO: bên vận hành nền tảng là bên nhập trụ Ruihua về bán. Khách (đơn vị vận hành) mua, ví dụ, 3 trụ
 * RHDC120K-D1 cho trạm Thủ Đức → Admin tạo site, chọn model + số lượng, CSMS sinh serial, mã in trên
 * trụ, súng theo danh mục model (QA-17) và mật khẩu Basic Auth từng trụ (trả MỘT lần). Trụ ở
 * `awaiting_connection`; có simulator thì trụ hiện "Chờ kích hoạt" ở /sim/ như sau onboard (QA-16).
 * Màn 19 (đơn vị tự onboard serial lẻ) vẫn giữ.
 *
 * Công suất, loại súng, số súng khoá theo model: Admin không khai tay. Đơn vị (quản lý) chỉnh sau ở
 * trang trụ (QA-23). Mật khẩu không bao giờ log; mọi response `Cache-Control: no-store` (router).
 */
import { Logger } from '@nestjs/common';
import type { Db } from '../db/db.module.js';
import {
  MAX_PROVISION_CHARGE_POINTS,
  OnboardingError,
  type ChargePointOnboardingService,
  type ProvisionSiteInput,
  type ProvisionSiteResult,
} from '../stations/charge-point-onboarding.service.js';
import { AuthError } from '../users/auth.js';
import { announcePendingToSimulator, simulatorHmiUrl } from './charge-point-simulator.js';

export type AdminSitesRoute =
  | { kind: 'list'; methods: readonly ['GET', 'POST'] }
  | { kind: 'create'; methods: readonly ['GET', 'POST'] }
  | { kind: 'add'; siteId: number; methods: readonly ['POST'] }
  | { kind: 'update'; siteId: number; methods: readonly ['PATCH'] };

const logger = new Logger('AdminSites');

/** `rest` = path after /api/admin/v1. */
export function matchAdminSitesRoute(rest: string, method?: string): AdminSitesRoute | null {
  if (rest === '/sites')
    return method === 'POST'
      ? { kind: 'create', methods: ['GET', 'POST'] }
      : { kind: 'list', methods: ['GET', 'POST'] };
  const m = /^\/sites\/([1-9][0-9]{0,15})\/charge-points$/.exec(rest);
  if (m) return { kind: 'add', siteId: Number(m[1]), methods: ['POST'] };
  const u = /^\/sites\/([1-9][0-9]{0,15})$/.exec(rest);
  return u ? { kind: 'update', siteId: Number(u[1]), methods: ['PATCH'] } : null;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; detail: string };
const bad = (detail: string): Parsed<never> => ({ ok: false, detail });
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const extraKey = (o: Record<string, unknown>, allowed: string[]) =>
  Object.keys(o).find((k) => !allowed.includes(k));

/** Mã site: tỉnh trước dấu '-' đầu tiên (dùng làm phần tỉnh của mã in), vd. HCM-TD-03. */
const SITE_CODE_RE = /^[A-Z]{2,4}(?:-[A-Z0-9]{1,8}){1,3}$/;
const MODEL_CODE_RE = /^[A-Za-z0-9._-]{2,20}$/;

function parseItems(v: unknown, required: boolean): Parsed<ProvisionSiteInput['chargePoints']> {
  if (v === undefined && !required) return { ok: true, value: [] };
  if (!Array.isArray(v) || v.length > 8) return bad('charge_points must be an array (≤ 8 models)');
  const out: ProvisionSiteInput['chargePoints'] = [];
  for (const it of v) {
    if (!isObj(it) || extraKey(it, ['model_code', 'count']))
      return bad('each charge_points item is {model_code, count}');
    const code = it['model_code'];
    const count = it['count'];
    if (typeof code !== 'string' || !MODEL_CODE_RE.test(code)) return bad('model_code is invalid');
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1)
      return bad('count must be a positive integer');
    out.push({ modelCode: code, count });
  }
  const total = out.reduce((n, i) => n + i.count, 0);
  if (new Set(out.map((i) => i.modelCode)).size !== out.length)
    return bad('each model_code appears once');
  if (total > MAX_PROVISION_CHARGE_POINTS)
    return bad(`at most ${MAX_PROVISION_CHARGE_POINTS} charge points at a time`);
  if (required && total < 1) return bad('add at least one charge point');
  return { ok: true, value: out };
}

const optText = (v: unknown, max: number): Parsed<string | null | undefined> => {
  if (v === undefined || v === null) return { ok: true, value: v as null | undefined };
  if (typeof v !== 'string') return bad('must be a string');
  const t = v.trim();
  if (t.length > max) return bad(`at most ${max} characters`);
  return { ok: true, value: t || null };
};

const SITE_NAME_ERROR = 'site_name must be 1–120 characters';
const validSiteName = (name: unknown): name is string =>
  typeof name === 'string' && !!name.trim() && name.trim().length <= 120;

/** Both or neither; numbers in range. Returns the error detail, or null when valid. */
function checkCoordinates(lat: unknown, lng: unknown): string | null {
  if ((lat == null) !== (lng == null)) return 'latitude and longitude go together';
  if (
    lat != null &&
    (typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !(lat >= -90 && lat <= 90) ||
      !(lng >= -180 && lng <= 180))
  )
    return 'latitude / longitude out of range';
  return null;
}

export function parseCreateSiteBody(v: unknown): Parsed<ProvisionSiteInput> {
  if (!isObj(v)) return bad('body must be a JSON object');
  const extra = extraKey(v, [
    'operator_id',
    'site_code',
    'site_name',
    'address',
    'latitude',
    'longitude',
    'vinfast_only',
    'charge_points',
  ]);
  if (extra) return bad(`unknown field ${extra}`);
  const opId = Number(v['operator_id']);
  if (
    !(typeof v['operator_id'] === 'number' || typeof v['operator_id'] === 'string') ||
    !Number.isSafeInteger(opId) ||
    opId < 1
  )
    return bad('operator_id must be a positive integer');
  const code = v['site_code'];
  if (typeof code !== 'string' || code.length > 20 || !SITE_CODE_RE.test(code))
    return bad('site_code looks like HCM-TD-03 (province first, upper case, ≤ 20 characters)');
  const name = v['site_name'];
  if (!validSiteName(name)) return bad(SITE_NAME_ERROR);
  const address = optText(v['address'], 300);
  if (!address.ok) return bad(`address ${address.detail}`);
  const lat = v['latitude'];
  const lng = v['longitude'];
  const coords = checkCoordinates(lat, lng);
  if (coords) return bad(coords);
  const vf = v['vinfast_only'];
  if (vf !== undefined && typeof vf !== 'boolean') return bad('vinfast_only must be a boolean');
  const items = parseItems(v['charge_points'], false);
  if (!items.ok) return items;
  return {
    ok: true,
    value: {
      newSite: {
        operatorId: opId,
        siteCode: code,
        siteName: name.trim(),
        address: address.value ?? null,
        latitude: (lat as number | null | undefined) ?? null,
        longitude: (lng as number | null | undefined) ?? null,
        vinfastOnly: vf ?? false,
      },
      chargePoints: items.value,
    },
  };
}

export function parseAddChargePointsBody(siteId: number, v: unknown): Parsed<ProvisionSiteInput> {
  if (!isObj(v)) return bad('body must be a JSON object');
  const extra = extraKey(v, ['charge_points']);
  if (extra) return bad(`unknown field ${extra}`);
  const items = parseItems(v['charge_points'], true);
  if (!items.ok) return items;
  return { ok: true, value: { siteId, chargePoints: items.value } };
}

/** T207: the editable fields of a site; omitted = unchanged, null clears an optional field. */
export interface SiteUpdate {
  siteName?: string;
  address?: string | null;
  coordinates?: { latitude: number; longitude: number } | null;
  vinfastOnly?: boolean;
}

const UPDATABLE = ['site_name', 'address', 'latitude', 'longitude', 'vinfast_only'];

export function parseUpdateSiteBody(v: unknown): Parsed<SiteUpdate> {
  if (!isObj(v)) return bad('body must be a JSON object');
  // BR-P53: the province part of site_code is in every display code, so the code never changes.
  if ('site_code' in v) return bad('site_code cannot be changed');
  const extra = extraKey(v, UPDATABLE);
  if (extra) return bad(`unknown field ${extra}`);
  if (Object.keys(v).length === 0) return bad('send at least one field to change');
  const out: SiteUpdate = {};
  if ('site_name' in v) {
    const name = v['site_name'];
    if (!validSiteName(name)) return bad(SITE_NAME_ERROR);
    out.siteName = name.trim();
  }
  if ('address' in v) {
    const address = optText(v['address'], 300);
    if (!address.ok) return bad(`address ${address.detail}`);
    out.address = address.value ?? null;
  }
  if ('latitude' in v || 'longitude' in v) {
    const lat = v['latitude'];
    const lng = v['longitude'];
    const coords = checkCoordinates(lat, lng);
    if (coords) return bad(coords);
    out.coordinates = lat == null ? null : { latitude: lat as number, longitude: lng as number };
  }
  if ('vinfast_only' in v) {
    const vf = v['vinfast_only'];
    if (typeof vf !== 'boolean') return bad('vinfast_only must be a boolean');
    out.vinfastOnly = vf;
  }
  return { ok: true, value: out };
}

/**
 * T207 — PATCH /api/admin/v1/sites/{id}. Only the sites row changes (and its updated_at); charge
 * points and their display codes are untouched. 200 = the site as GET lists it.
 */
export async function updateAdminSite(
  db: Db,
  siteId: number,
  adminUserId: number,
  body: unknown,
): Promise<AdminSitesResult> {
  const input = parseUpdateSiteBody(body);
  if (!input.ok) return { status: 400, body: { error: 'invalid_input', detail: input.detail } };
  const u = input.value;
  const sets: string[] = [];
  const params: unknown[] = [siteId];
  const set = (column: string, value: unknown) => {
    params.push(value);
    sets.push(`${column}=$${params.length}`);
  };
  if (u.siteName !== undefined) set('site_name', u.siteName);
  if (u.address !== undefined) set('address', u.address);
  if (u.coordinates !== undefined) {
    set('latitude', u.coordinates?.latitude ?? null);
    set('longitude', u.coordinates?.longitude ?? null);
  }
  if (u.vinfastOnly !== undefined) set('vinfast_only', u.vinfastOnly);
  const updated = await db.$client.query<{ site_code: string }>(
    `UPDATE sites SET ${sets.join(',')},updated_at=now() WHERE id=$1 RETURNING site_code`,
    params,
  );
  if (updated.rowCount === 0)
    return {
      status: 404,
      body: { error: 'site_not_found', detail: `site ${siteId} does not exist` },
    };
  logger.log(`site updated: ${updated.rows[0]!.site_code} by admin ${adminUserId}`);
  const [site] = await listAdminSites(db, new URLSearchParams(), siteId);
  return { status: 200, body: site };
}

interface SiteRow {
  site_id: string;
  site_code: string;
  site_name: string;
  operator_id: string;
  operator_name: string;
  address: string | null;
  latitude: string | null;
  longitude: string | null;
  vinfast_only: boolean;
  charge_points: number;
  in_service: number;
  awaiting_connection: number;
  models: { model_code: string; count: number }[];
  created_at: Date;
}

/** Site list for the Admin "Trạm & trụ" screen; `operator_id` filters to one Operator. */
export async function listAdminSites(db: Db, query: URLSearchParams, siteId?: number) {
  const keys = [...query.keys()];
  if (keys.some((k) => k !== 'operator_id') || keys.length > 1)
    throw new AuthError(400, 'invalid_input');
  const raw = query.get('operator_id');
  if (raw !== null && !/^[1-9][0-9]{0,15}$/.test(raw)) throw new AuthError(400, 'invalid_input');
  const rows = (
    await db.$client.query<SiteRow>(
      `SELECT s.id::text AS site_id,s.site_code,s.site_name,s.operator_id::text AS operator_id,
         o.legal_name AS operator_name,s.address,s.latitude::text AS latitude,s.longitude::text AS longitude,
         s.vinfast_only,
         count(cp.id)::int AS charge_points,
         count(cp.id) FILTER (WHERE cp.lifecycle='in_service')::int AS in_service,
         count(cp.id) FILTER (WHERE cp.lifecycle='awaiting_connection')::int AS awaiting_connection,
         coalesce((SELECT jsonb_agg(jsonb_build_object('model_code',x.code,'count',x.n) ORDER BY x.code)
             FROM (SELECT coalesce(c2.model,'?') AS code,count(*)::int AS n FROM charge_points c2
                    WHERE c2.site_id=s.id AND c2.lifecycle<>'decommissioned' GROUP BY 1) x),'[]'::jsonb) AS models,
         s.created_at
       FROM sites s JOIN operators o ON o.id=s.operator_id
       LEFT JOIN charge_points cp ON cp.site_id=s.id AND cp.lifecycle<>'decommissioned'
       WHERE ($1::bigint IS NULL OR s.operator_id=$1) AND ($2::bigint IS NULL OR s.id=$2)
       GROUP BY s.id,o.legal_name
       ORDER BY s.id DESC LIMIT 500`,
      [raw, siteId ?? null],
    )
  ).rows;
  return rows.map((r) => ({
    ...r,
    latitude: r.latitude === null ? null : Number(r.latitude),
    longitude: r.longitude === null ? null : Number(r.longitude),
  }));
}

export interface AdminSitesResult {
  status: number;
  body: unknown;
}

/** POST routes; `body` is the parsed JSON object. Announces each new charge point to the simulator. */
export async function runAdminSitesRoute(
  route: AdminSitesRoute,
  adminUserId: number,
  db: Db,
  service: ChargePointOnboardingService | undefined,
  body: unknown,
  announce: typeof announcePendingToSimulator = announcePendingToSimulator,
): Promise<AdminSitesResult> {
  const input =
    route.kind === 'add' ? parseAddChargePointsBody(route.siteId, body) : parseCreateSiteBody(body);
  if (!input.ok) return { status: 400, body: { error: 'invalid_input', detail: input.detail } };
  if (!service)
    return {
      status: 503,
      body: { error: 'onboarding_unavailable', detail: 'Onboarding service not wired' },
    };
  let r: ProvisionSiteResult;
  try {
    r = await service.provisionSite(adminUserId, input.value);
  } catch (error) {
    if (error instanceof OnboardingError)
      return { status: error.status, body: { error: error.code, detail: error.message } };
    throw error;
  }
  // Như onboard (QA-16): DB đã ghi xong → báo simulator từng trụ; lỗi simulator không làm hỏng 201.
  const simulator = simulatorHmiUrl();
  const pending = simulator
    ? await Promise.all(
        r.chargePoints.map((cp) => announce(db, String(cp.chargePointId), simulator)),
      )
    : [];
  const [site] = await listAdminSites(db, new URLSearchParams(), r.siteId);
  return {
    status: 201,
    body: {
      site,
      created: r.created,
      ...(simulator ? { simulator_available: true } : {}),
      charge_points: r.chargePoints.map((cp, i) => ({
        charge_point_id: String(cp.chargePointId),
        serial_number: cp.serialNumber,
        model_code: cp.modelCode,
        display_code: cp.displayCode,
        lifecycle: cp.lifecycle,
        ocpp_url: cp.ocppUrl,
        identity: cp.identity,
        password: cp.password,
        ...(simulator ? { simulator_pending: pending[i] ?? false } : {}),
      })),
    },
  };
}
