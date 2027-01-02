/**
 * T257 phần C (FR-24, BR-P65, BR-P69, ADR-0029) — giá nháp của Admin:
 *   POST   /api/admin/v1/tariff-versions                → 201 TariffVersion (nháp)
 *   GET    /api/admin/v1/tariff-versions?operator_id=&site_id=&page=&page_size= → nháp, mới sửa trước
 *   GET    /api/admin/v1/tariff-versions/{id}           → TariffVersion (mọi trạng thái)
 *   PUT    /api/admin/v1/tariff-versions/{id}           → TariffVersion (thay ngày và khung)
 *   DELETE /api/admin/v1/tariff-versions/{id}           → 204
 *   POST   /api/admin/v1/tariff-versions/{id}/publish   → TariffPlanDetail (như …/tariff-plans/{id})
 * Operator gọi → 403 ở RolesGuard, trước khi chạm DB.
 *
 * Nháp là dòng `tariff_versions` status 'draft', KHÔNG có dòng `tariff_periods`: tính tiền, giá
 * tài xế thấy và snapshot phiên chỉ đọc `tariff_periods`, nên nháp không ảnh hưởng gì. Nháp giữ
 * `version_no` âm (−1, −2…) cho khỏi chiếm số công bố; API trả null. Công bố đi cùng đường với tạo
 * giá trực tiếp (`placeVersion`): số dương kế tiếp, kiểm ngày, phí chiếm chỗ chép từ bản đang áp
 * LÚC CÔNG BỐ, thay bản cùng ngày, đóng bản đang mở, ghi `tariff_periods` — một transaction.
 *
 * Khoá: mọi route ghi lấy `operators … FOR UPDATE` trước, rồi dòng nháp `FOR UPDATE` — cùng thứ tự
 * với `createSchedule` (chỉ lấy `operators` rồi mới đụng dòng giá), nên không deadlock.
 */
import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';
import {
  ALL_DAYS,
  adoptIn,
  detail,
  ID_RE,
  invalid,
  onlyKeys,
  parsePeriods,
  placeVersion,
  requireSiteOf,
  validDate,
  type PeriodInput,
  type PlanScope,
  type Querier,
} from './tariff-plans.js';

/** Giá tối đa của nháp, như Pricing Lab (#443): nháp nào lưu được cũng mô phỏng được. */
const MAX_DRAFT_PRICE_VND = 100_000;

// Hình dạng JSON trả ra — giữ khớp `packages/shared/src/api/tariffVersions.ts` (CSMS không import
// gói shared: image Docker chỉ build `apps/csms/src`).
type PersonRef = { id: string; full_name: string } | null;
interface TariffVersionBody {
  id: string;
  operator_id: string;
  scope: 'default' | 'site';
  site_id: string | null;
  site_name: string | null;
  site_code: string | null;
  status: 'draft' | 'published' | 'retired';
  version_no: number | null;
  effective_from: string;
  periods: PeriodInput[];
  created_by: PersonRef;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  published_by: PersonRef;
}

interface VersionRow extends Omit<
  TariffVersionBody,
  'created_at' | 'updated_at' | 'published_at' | 'periods'
> {
  periods: (Omit<PeriodInput, 'days'> & { days?: PeriodInput['days'] })[];
  created_at: Date;
  updated_at: Date;
  published_at: Date | null;
}

const person = (col: string) =>
  `(SELECT json_build_object('id',u.id::text,'full_name',u.full_name) FROM users u WHERE u.id=${col})`;

const VERSION_SQL = `SELECT v.id::text AS id, v.operator_id::text AS operator_id,
    CASE WHEN v.site_id IS NULL THEN 'default' ELSE 'site' END AS scope,
    v.site_id::text AS site_id, s.site_name, s.site_code, v.status,
    CASE WHEN v.status='draft' THEN NULL ELSE v.version_no END AS version_no,
    to_char(v.effective_from,'YYYY-MM-DD') AS effective_from, v.periods,
    ${person('v.created_by')} AS created_by, v.created_at, v.updated_at, v.published_at,
    ${person('v.published_by')} AS published_by
  FROM tariff_versions v LEFT JOIN sites s ON s.id=v.site_id`;

function toBody(r: VersionRow): TariffVersionBody {
  return {
    ...r,
    periods: r.periods.map((p) => ({ ...p, days: p.days ?? [...ALL_DAYS] })),
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
    published_at: r.published_at ? r.published_at.toISOString() : null,
  };
}

async function readVersion(client: Querier, id: string) {
  const row = (await client.query<VersionRow>(`${VERSION_SQL} WHERE v.id=$1`, [id])).rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  return toBody(row);
}

/** `parsePeriods` cộng trần giá của nháp. */
function draftPeriods(list: unknown): PeriodInput[] {
  const periods = parsePeriods(list);
  if (periods.some((p) => p.price_per_kwh_vnd > MAX_DRAFT_PRICE_VND)) invalid();
  return periods;
}

function draftDate(v: unknown): string {
  if (typeof v !== 'string' || !validDate(v)) invalid();
  return v as string;
}

const lockOperator = (client: Querier, operatorId: string) =>
  client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [operatorId]);

interface LockedDraft {
  operatorId: string;
  scope: PlanScope;
  effectiveFrom: string;
  periods: unknown;
}

/**
 * Khoá `operators` rồi dòng nháp. Không có (hoặc bị xoá trong lúc chờ khoá) → 404; không còn là
 * nháp → 409 tariff_version_immutable, trước mọi kiểm tra body.
 */
async function lockDraft(client: PoolClient, id: string): Promise<LockedDraft> {
  const first = await client.query<{ operator_id: string }>(
    'SELECT operator_id::text AS operator_id FROM tariff_versions WHERE id=$1',
    [id],
  );
  if (!first.rowCount) throw new AuthError(404, 'not_found');
  // Phạm vi (operator, trạm) không đổi sau khi tạo, nên đọc trước khi khoá vẫn đúng.
  await lockOperator(client, first.rows[0]!.operator_id);
  const row = (
    await client.query<{
      operator_id: string;
      site_id: string | null;
      status: string;
      effective_from: string;
      periods: unknown;
    }>(
      `SELECT operator_id::text AS operator_id, site_id::text AS site_id, status, periods,
         to_char(effective_from,'YYYY-MM-DD') AS effective_from
       FROM tariff_versions WHERE id=$1 FOR UPDATE`,
      [id],
    )
  ).rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  if (row.status !== 'draft') throw new AuthError(409, 'tariff_version_immutable');
  return {
    operatorId: row.operator_id,
    scope: { siteId: row.site_id },
    effectiveFrom: row.effective_from,
    periods: row.periods,
  };
}

async function createDraft(db: Db, userId: string, body: Record<string, unknown>) {
  const keys = ['operator_id', 'site_id', 'effective_from', 'periods'];
  if (Object.keys(body).some((k) => !keys.includes(k))) invalid();
  const operatorId = body['operator_id'];
  if (typeof operatorId !== 'string' || !ID_RE.test(operatorId)) invalid();
  const siteId = body['site_id'] ?? null;
  if (siteId !== null && typeof siteId !== 'string') invalid();
  const from = draftDate(body['effective_from']);
  const periods = draftPeriods(body['periods']);
  return chargeTransaction(db, async (client) => {
    if (!(await lockOperator(client, operatorId as string)).rowCount)
      throw new AuthError(404, 'not_found');
    if (siteId !== null) await requireSiteOf(client, operatorId as string, siteId as string);
    const id = (
      await client.query<{ id: string }>(
        `INSERT INTO tariff_versions(operator_id,site_id,periods,effective_from,created_by,version_no)
         VALUES($1,$2,$3::jsonb,$4::date,$5,
           (SELECT least(coalesce(min(version_no),0),0)-1 FROM tariff_versions
            WHERE operator_id=$1 AND site_id IS NOT DISTINCT FROM $2::bigint))
         RETURNING id::text AS id`,
        [operatorId, siteId, JSON.stringify(periods), from, userId],
      )
    ).rows[0]!.id;
    return readVersion(client, id);
  });
}

async function listDrafts(db: Db, query: URLSearchParams) {
  onlyKeys(query, ['operator_id', 'site_id', 'page', 'page_size']);
  const operatorId = query.get('operator_id');
  const siteId = query.get('site_id');
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (operatorId !== null && !ID_RE.test(operatorId)) ||
    (siteId !== null && !ID_RE.test(siteId)) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    invalid();
  const where = ` WHERE v.status='draft' AND ($1::bigint IS NULL OR v.operator_id=$1)
    AND ($2::bigint IS NULL OR v.site_id=$2)`;
  const [count, rows] = await Promise.all([
    db.$client.query<{ n: string }>(`SELECT count(*)::text AS n FROM tariff_versions v${where}`, [
      operatorId,
      siteId,
    ]),
    db.$client.query<VersionRow>(
      `${VERSION_SQL}${where} ORDER BY v.updated_at DESC, v.id DESC LIMIT $3 OFFSET $4`,
      [operatorId, siteId, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return {
    items: rows.rows.map(toBody),
    total: Number(count.rows[0]!.n),
    page,
    page_size: pageSize,
  };
}

async function updateDraft(db: Db, id: string, body: Record<string, unknown>) {
  return chargeTransaction(db, async (client) => {
    await lockDraft(client, id);
    const keys = Object.keys(body);
    if (keys.length !== 2 || !keys.includes('effective_from') || !keys.includes('periods'))
      invalid();
    const from = draftDate(body['effective_from']);
    const periods = draftPeriods(body['periods']);
    await client.query(
      `UPDATE tariff_versions SET effective_from=$2::date, periods=$3::jsonb, updated_at=now()
       WHERE id=$1`,
      [id, from, JSON.stringify(periods)],
    );
    return readVersion(client, id);
  });
}

async function deleteDraft(db: Db, id: string) {
  await chargeTransaction(db, async (client) => {
    await lockDraft(client, id);
    // Nháp không có idle_fee_steps hay tariff_periods, không ai trỏ tới.
    await client.query('DELETE FROM tariff_versions WHERE id=$1', [id]);
  });
}

/**
 * Công bố: khoá → `adoptIn` → `placeVersion` với `save` = gán số dương kế tiếp, ngày, khung đã
 * chuẩn hoá cho dòng (còn là nháp nên trigger cho sửa). Lỗi ở bước nào thì cả transaction lùi,
 * nháp nguyên là nháp.
 */
async function publishDraft(db: Db, userId: string, id: string, body: Record<string, unknown>) {
  return chargeTransaction(db, async (client) => {
    const draft = await lockDraft(client, id);
    if (Object.keys(body).some((k) => k !== 'effective_from' && k !== 'expected_draft')) invalid();
    const periods = parsePeriods(draft.periods);
    const expected = body['expected_draft'];
    if (expected !== undefined) {
      if (!expected || typeof expected !== 'object' || Array.isArray(expected)) invalid();
      const snapshot = expected as Record<string, unknown>;
      if (Object.keys(snapshot).length !== 2) invalid();
      const expectedDate = draftDate(snapshot['effective_from']);
      const expectedPeriods = draftPeriods(snapshot['periods']);
      // So sánh dữ liệu nháp đã mô phỏng khi đang giữ khóa, trước mọi thay đổi biểu giá.
      if (
        expectedDate !== draft.effectiveFrom ||
        JSON.stringify(expectedPeriods) !== JSON.stringify(periods)
      )
        throw new AuthError(409, 'tariff_draft_changed');
    }
    const from =
      body['effective_from'] === undefined
        ? draft.effectiveFrom
        : draftDate(body['effective_from']);
    await adoptIn(client, draft.operatorId);
    await placeVersion(
      client,
      draft.operatorId,
      draft.scope,
      from,
      periods,
      userId,
      undefined,
      async () =>
        (
          await client.query<{ id: string }>(
            `UPDATE tariff_versions SET effective_from=$2::date, periods=$3::jsonb, updated_at=now(),
               version_no=(SELECT coalesce(max(x.version_no) FILTER (WHERE x.version_no > 0),0)+1
                 FROM tariff_versions x WHERE x.operator_id=$4
                   AND x.site_id IS NOT DISTINCT FROM $5::bigint)
             WHERE id=$1 RETURNING id::text AS id`,
            [id, from, JSON.stringify(periods), draft.operatorId, draft.scope.siteId],
          )
        ).rows[0]!.id,
    );
    return detail(client, { operatorId: draft.operatorId, ownSites: null, userId }, id);
  });
}

// ---- Routes --------------------------------------------------------------------------------

export type TariffVersionRoute =
  | { kind: 'list'; methods: readonly string[] }
  | { kind: 'version'; id: string; methods: readonly string[] }
  | { kind: 'publish'; id: string; methods: readonly string[] };

/** `rest` = đường dẫn sau /api/admin/v1; null khi không phải route giá nháp. */
export function matchTariffVersionRoute(rest: string): TariffVersionRoute | null {
  if (rest === '/tariff-versions') return { kind: 'list', methods: ['GET', 'POST'] };
  const m = /^\/tariff-versions\/([^/]+)(\/publish)?$/.exec(rest);
  if (!m) return null;
  if (!ID_RE.test(m[1]!)) throw new AuthError(404, 'not_found');
  return m[2]
    ? { kind: 'publish', id: m[1]!, methods: ['POST'] }
    : { kind: 'version', id: m[1]!, methods: ['GET', 'PUT', 'DELETE'] };
}

export async function runTariffVersionRoute(
  db: Db,
  userId: string,
  route: TariffVersionRoute,
  method: string,
  query: URLSearchParams,
  body?: Record<string, unknown>,
): Promise<{ status: number; body?: unknown }> {
  if (route.kind === 'list') {
    if (method === 'GET') return { status: 200, body: await listDrafts(db, query) };
    onlyKeys(query, []);
    return { status: 201, body: await createDraft(db, userId, body!) };
  }
  onlyKeys(query, []);
  if (route.kind === 'publish')
    return { status: 200, body: await publishDraft(db, userId, route.id, body!) };
  if (method === 'GET') return { status: 200, body: await readVersion(db.$client, route.id) };
  if (method === 'PUT') return { status: 200, body: await updateDraft(db, route.id, body!) };
  await deleteDraft(db, route.id);
  return { status: 204 };
}
