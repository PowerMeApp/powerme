/**
 * FE-06 — screen 24 Pricing & Promotions (UC-OPS-06, UC-OPS-07, BR-P02) behind RolesGuard
 * `operator_staff`, always scoped to the caller's Operator (BR-P16; manager and technician alike,
 * contract N5):
 *   GET  /api/operator/v1/tariffs?at=YYYY-MM-DD  → TariffScheduleView {current, upcoming[]}
 *   PUT  /api/operator/v1/tariffs                → new schedule from `effective_from` (≥ today)
 *   GET  /api/operator/v1/promotions?active=&q=&state=&from=&to=&page=&page_size=  → PromotionPage
 *   POST /api/operator/v1/promotions             → 201 Promotion
 *   PATCH /api/operator/v1/promotions/{id}       → Promotion (not expired; code immutable)
 *   POST /api/operator/v1/promotions/{id}/deactivate → Promotion (ends it now)
 *
 * T209 (BR-P58, decision 01/12/2026): the Operator routes are READ ONLY (a write is 403 in the
 * router); the Admin writes an Operator's prices under /api/admin/v1/operators/{id}/… with the same
 * bodies and answers (`matchAdminPricingRoute`). How a price is calculated does not change.
 *
 * Tariffs are per Operator with 3 bands (DB `tariff_band`, contract §6 #3). A schedule is the set of
 * `tariff_periods` rows with one `effective_from`; it must cover 00:00–24:00 with no gap or overlap,
 * because settlement needs exactly one period at every instant. Rows of a schedule that has started
 * are never edited or deleted (`session_tariff_segments` points at them): a new schedule closes the
 * previous one (`effective_to` = day before) and replaces any schedule that has not started yet.
 * Settlement applies the best promotion running when the session started (T259, BR-P74, ADR-0038); each
 * item carries `applied_sessions` and `discount_total_vnd`, counting only sessions it took money off.
 * `Idempotency-Key` on PUT is accepted and not stored; the same PUT twice gives the same schedule.
 */
import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';
import {
  type Band,
  ID_RE,
  invalid,
  matchPlanRoute,
  onlyKeys,
  parsePeriods,
  type PlanRoute,
  createSchedule,
  type Querier,
  runPlanRoute,
  searchText,
  today,
  TODAY_SQL,
  validDate,
} from './tariff-plans.js';

const CODE_RE = /^[A-Z0-9_-]{3,20}$/;

export type PricingRoute = (
  | { kind: 'tariffs'; methods: readonly string[] }
  | { kind: 'promotions'; methods: readonly string[] }
  | { kind: 'promotion'; id: string; methods: readonly string[] }
  | { kind: 'deactivate'; id: string; methods: readonly string[] }
  | PlanRoute
) & {
  /** Admin route only (T209): the Operator from the path. */
  operatorId?: string;
};

/** T209: `rest` after /api/admin/v1 = /operators/{id}/tariffs|promotions[/{pid}[/deactivate]]. */
export function matchAdminPricingRoute(rest: string): PricingRoute | null {
  const m = /^\/operators\/([^/]+)(\/(?:tariffs|tariff-plans|promotions)(?:\/.*)?)$/.exec(rest);
  if (!m) return null;
  const route = matchPricingRoute(m[2]!);
  if (!route) return null;
  if (!ID_RE.test(m[1]!)) throw new AuthError(404, 'not_found');
  return { ...route, operatorId: m[1]! };
}

/** T209: the Admin pricing routes name an Operator; unknown → 404 `operator_not_found`. */
export async function requireOperatorExists(db: Db, operatorId: string): Promise<string> {
  const r = await db.$client.query('SELECT 1 FROM operators WHERE id=$1', [operatorId]);
  if (!r.rowCount) throw new AuthError(404, 'operator_not_found');
  return operatorId;
}

/** Matches `rest` (path after /api/operator/v1); null if it is not a pricing route. */
export function matchPricingRoute(rest: string): PricingRoute | null {
  if (rest === '/tariff-plans' || rest.startsWith('/tariff-plans/')) return matchPlanRoute(rest);
  if (rest === '/tariffs') return { kind: 'tariffs', methods: ['GET', 'PUT'] };
  if (rest === '/promotions') return { kind: 'promotions', methods: ['GET', 'POST'] };
  const m = /^\/promotions\/([^/]+)(\/deactivate)?$/.exec(rest);
  if (!m) return null;
  if (!ID_RE.test(m[1]!)) throw new AuthError(404, 'not_found');
  return m[2]
    ? { kind: 'deactivate', id: m[1]!, methods: ['POST'] }
    : { kind: 'promotion', id: m[1]!, methods: ['PATCH'] };
}

/**
 * `ownSite`: the caller's site for an Operator account (T209), null for the Admin, who writes the
 * Operator default and any site of that Operator.
 */
export async function runPricingRoute(
  db: Db,
  operatorId: string,
  ownSite: string | null,
  route: PricingRoute,
  method: string,
  query: URLSearchParams,
  body?: Record<string, unknown>,
  /** T210c: the caller, recorded as creator / editor of plans and promotions. */
  userId: string | null = null,
): Promise<{ status: number; body: unknown }> {
  if (
    route.kind === 'plans' ||
    route.kind === 'plan-board' ||
    route.kind === 'use-default' ||
    route.kind === 'plan'
  )
    return runPlanRoute(db, { operatorId, ownSite, userId }, route, method, query, body);
  if (route.kind === 'tariffs') {
    onlyKeys(query, method === 'GET' ? ['at', 'site_id'] : ['site_id']);
    const siteId = query.get('site_id');
    if (ownSite !== null) {
      // T209: an Operator account works on its one site. It reads the Operator default (no site_id)
      // and its own site's schedule (QA-29); it writes only its own site. Another site -> 404.
      if (siteId !== null && siteId !== ownSite) throw new AuthError(404, 'not_found');
      // Writing the Operator default is the Admin's: the account must name its own site.
      if (method !== 'GET' && siteId === null) throw new AuthError(400, 'site_id_required');
    }
    if (siteId !== null) {
      if (!ID_RE.test(siteId)) invalid();
      const site = await db.$client.query('SELECT 1 FROM sites WHERE id=$1 AND operator_id=$2', [
        siteId,
        operatorId,
      ]);
      if (!site.rowCount) throw new AuthError(404, 'not_found');
    }
    if (method === 'GET') {
      const at = query.get('at');
      if (at !== null && !validDate(at)) invalid();
      return { status: 200, body: await tariffView(db, operatorId, at, siteId) };
    }
    return { status: 200, body: await putSchedule(db, operatorId, body!, siteId, userId) };
  }
  // Promotions stay per Operator: an Operator account reads them, only the Admin writes (T209).
  if (ownSite !== null && method !== 'GET') throw new AuthError(403, 'forbidden');
  if (route.kind === 'promotions') {
    if (method === 'GET') return { status: 200, body: await listPromotions(db, operatorId, query) };
    onlyKeys(query, []);
    return { status: 201, body: await createPromotion(db, operatorId, body!, userId) };
  }
  onlyKeys(query, []);
  if (route.kind === 'promotion')
    return { status: 200, body: await patchPromotion(db, operatorId, route.id, body!, userId) };
  return { status: 200, body: await deactivatePromotion(db, operatorId, route.id, userId) };
}

// ---- Tariffs -----------------------------------------------------------------------------

interface PeriodRow {
  effective_from: string;
  effective_to: string | null;
  band: Band;
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: string;
  days: number[];
}

/** Rows of one scope: `$3` site (null = the Operator default). */
const PERIODS_SQL = `SELECT to_char(effective_from,'YYYY-MM-DD') AS effective_from,
    to_char(effective_to,'YYYY-MM-DD') AS effective_to,band::text AS band,
    to_char(time_start,'HH24:MI') AS time_start,
    CASE WHEN time_end='24:00:00' THEN '24:00' ELSE to_char(time_end,'HH24:MI') END AS time_end,
    price_per_kwh_vnd::text AS price_per_kwh_vnd, days
  FROM tariff_periods WHERE operator_id=$1 AND site_id IS NOT DISTINCT FROM $3::bigint`;

/**
 * Rows grouped into schedules, one per `effective_from`, periods by start time. T253: a band shows
 * `days` only when it does not apply every day (this older view keeps its shape for full weeks).
 */
function schedules(rows: PeriodRow[]) {
  const map = new Map<
    string,
    { effective_from: string; effective_to: string | null; periods: unknown[] }
  >();
  for (const r of rows) {
    let s = map.get(r.effective_from);
    if (!s) {
      s = { effective_from: r.effective_from, effective_to: r.effective_to, periods: [] };
      map.set(r.effective_from, s);
    }
    s.periods.push({
      band: r.band,
      time_start: r.time_start,
      time_end: r.time_end,
      price_per_kwh_vnd: Number(r.price_per_kwh_vnd),
      ...(r.days.length < 7 ? { days: r.days } : {}),
    });
  }
  return [...map.values()];
}

/** The schedule of one scope in force on `day` and the ones that start later. */
async function scopeSchedules(
  db: Db,
  operatorId: string,
  at: string | null,
  day: string,
  siteId: string | null,
) {
  const { rows } = await db.$client.query<PeriodRow>(
    `${PERIODS_SQL} AND (effective_to IS NULL OR effective_to >= coalesce($2::date, ${TODAY_SQL}))
     ORDER BY effective_from, time_start, days[1]`,
    [operatorId, at, siteId],
  );
  const all = schedules(rows);
  return {
    current: all.filter((s) => s.effective_from <= day).at(-1) ?? null,
    upcoming: all.filter((s) => s.effective_from > day),
  };
}

/**
 * The schedule in force on `at` (default today) and the ones that start later. For a site: its own,
 * else the Operator default, as billing picks it (`source`).
 */
async function tariffView(
  db: Db,
  operatorId: string,
  at: string | null,
  siteId: string | null,
): Promise<{
  current: ReturnType<typeof schedules>[number] | null;
  upcoming: ReturnType<typeof schedules>;
  source?: 'site' | 'operator';
}> {
  const day = at ?? (await today(db.$client));
  const own = await scopeSchedules(db, operatorId, at, day, siteId);
  if (!siteId) return own;
  if (own.current) return { source: 'site', ...own };
  const def = await scopeSchedules(db, operatorId, at, day, null);
  return { source: 'operator', current: def.current, upcoming: own.upcoming };
}

/** Body of the old PUT /tariffs: `effective_from` and the bands. */
function parseSchedule(body: Record<string, unknown>) {
  if (Object.keys(body).some((k) => k !== 'effective_from' && k !== 'periods')) invalid();
  const from = body['effective_from'];
  if (typeof from !== 'string' || !validDate(from)) invalid();
  return { effective_from: from, periods: parsePeriods(body['periods']) };
}

/** T210c: the schedule becomes a named plan, applied with the same rules as before. */
async function putSchedule(
  db: Db,
  operatorId: string,
  body: Record<string, unknown>,
  siteId: string | null,
  userId: string | null,
) {
  const input = parseSchedule(body);
  await chargeTransaction(db, (client) =>
    createSchedule(client, operatorId, { siteId }, input.effective_from, input.periods, userId),
  );
  return tariffView(db, operatorId, null, siteId);
}

// ---- Promotions --------------------------------------------------------------------------

interface PromotionRow {
  id: string;
  promotion_code: string;
  discount_type: 'percent' | 'fixed_vnd';
  discount_value: string;
  valid_from: Date;
  valid_to: Date;
  active: boolean;
  created_by: Person;
  updated_by: Person;
  ended_by: Person;
}

/** T210c: who created / last edited / ended a promotion; null before migration 0051. */
type Person = { id: string; full_name: string } | null;

const person = (col: string) =>
  `(SELECT json_build_object('id',u.id::text,'full_name',u.full_name) FROM users u WHERE u.id=promotions.${col}) AS ${col}`;

const PROMOTION_SQL = `SELECT id::text AS id,promotion_code,discount_type::text AS discount_type,
    discount_value::text AS discount_value,valid_from,valid_to,
    (valid_from <= now() AND now() < valid_to) AS active,
    ${person('created_by')},${person('updated_by')},${person('ended_by')}
  FROM promotions`;

interface PromotionUsage {
  sessions: number;
  discount: number;
}

/** T259: sessions each promotion took money off, one grouped query for the whole page. */
async function promotionUsage(client: Querier, ids: string[]) {
  const { rows } = await client.query<{ id: string; sessions: string; discount: string }>(
    `SELECT s.promotion_id::text AS id,count(*)::text AS sessions,
       sum(cs.promo_discount_vnd)::text AS discount
     FROM sessions s JOIN charging_statements cs ON cs.session_id=s.id
     WHERE s.promotion_id = ANY($1::bigint[]) AND cs.promo_discount_vnd > 0
     GROUP BY s.promotion_id`,
    [ids],
  );
  return new Map<string, PromotionUsage>(
    rows.map((r) => [r.id, { sessions: Number(r.sessions), discount: Number(r.discount) }]),
  );
}

function present(r: PromotionRow, usage: Map<string, PromotionUsage>) {
  return {
    id: r.id,
    promotion_code: r.promotion_code,
    discount_type: r.discount_type,
    discount_value: Number(r.discount_value),
    valid_from: r.valid_from.toISOString(),
    valid_to: r.valid_to.toISOString(),
    active: r.active,
    created_by: r.created_by,
    updated_by: r.updated_by,
    ended_by: r.ended_by,
    applied_sessions: usage.get(r.id)?.sessions ?? 0,
    discount_total_vnd: usage.get(r.id)?.discount ?? 0,
  };
}

const PROMOTION_STATES = ['running', 'upcoming', 'ended'];
const MAX_Q = 100;

/**
 * T210 review: every filter runs in SQL so paging covers all promotions (not the first 100).
 * `q` is part of the code (accents and case ignored); `state` running | upcoming | ended;
 * `from` / `to` ISO instants, validity [valid_from, valid_to) overlapping [from, to).
 * `active` stays for older callers (true = running).
 */
async function listPromotions(db: Db, operatorId: string, query: URLSearchParams) {
  onlyKeys(query, ['active', 'q', 'state', 'from', 'to', 'page', 'page_size']);
  const active = query.get('active');
  const q = (query.get('q') ?? '').trim();
  const state = query.get('state');
  const instant = (k: string) => {
    const v = query.get(k);
    return v === null ? null : timestamp(v);
  };
  const from = instant('from');
  const to = instant('to');
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (active !== null && active !== 'true' && active !== 'false') ||
    q.length > MAX_Q ||
    /[\x00-\x1f\x7f]/.test(q) ||
    (state !== null && !PROMOTION_STATES.includes(state)) ||
    (from && to && from.getTime() >= to.getTime()) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    invalid();
  const where = ` WHERE operator_id=$1
    AND ($2::boolean IS NULL OR (valid_from <= now() AND now() < valid_to) = $2)
    AND ($3::text IS NULL OR strpos(powerme_search_text(promotion_code),$3)>0)
    AND ($4::text IS NULL
      OR ($4='running' AND valid_from <= now() AND now() < valid_to)
      OR ($4='upcoming' AND valid_from > now())
      OR ($4='ended' AND valid_to <= now()))
    AND ($5::timestamptz IS NULL OR valid_to > $5)
    AND ($6::timestamptz IS NULL OR valid_from < $6)`;
  const params = [
    operatorId,
    active === null ? null : active === 'true',
    q ? searchText(q) : null,
    state,
    from,
    to,
  ];
  const [count, rows] = await Promise.all([
    db.$client.query<{ n: string }>('SELECT count(*)::text AS n FROM promotions' + where, params),
    db.$client.query<PromotionRow>(
      PROMOTION_SQL + where + ' ORDER BY valid_from DESC,id DESC LIMIT $7 OFFSET $8',
      [...params, pageSize, (page - 1) * pageSize],
    ),
  ]);
  const usage = await promotionUsage(
    db.$client,
    rows.rows.map((r) => r.id),
  );
  return {
    items: rows.rows.map((r) => present(r, usage)),
    total: Number(count.rows[0]!.n),
    page,
    page_size: pageSize,
  };
}

function timestamp(v: unknown): Date {
  if (typeof v !== 'string') return invalid();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? invalid() : d;
}

/** Type, value and validity: percent 0–100, fixed_vnd ≥ 0, valid_to after valid_from. */
function checkDiscount(type: unknown, value: unknown, from: Date, to: Date) {
  if (type !== 'percent' && type !== 'fixed_vnd') invalid();
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid();
  if (type === 'percent' && value > 100) invalid();
  if (!(to.getTime() > from.getTime())) invalid();
}

async function createPromotion(
  db: Db,
  operatorId: string,
  body: Record<string, unknown>,
  userId: string | null,
) {
  const allowed = ['promotion_code', 'discount_type', 'discount_value', 'valid_from', 'valid_to'];
  if (Object.keys(body).some((k) => !allowed.includes(k))) invalid();
  const code = body['promotion_code'];
  if (typeof code !== 'string' || !CODE_RE.test(code)) invalid();
  const from = timestamp(body['valid_from']);
  const to = timestamp(body['valid_to']);
  checkDiscount(body['discount_type'], body['discount_value'], from, to);
  try {
    const { rows } = await db.$client.query<{ id: string }>(
      `INSERT INTO promotions(promotion_code,operator_id,discount_type,discount_value,valid_from,valid_to,created_by,updated_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$7) RETURNING id::text AS id`,
      [code, operatorId, body['discount_type'], body['discount_value'], from, to, userId],
    );
    return readPromotion(db.$client, operatorId, rows[0]!.id);
  } catch (error) {
    if ((error as { constraint?: string }).constraint === 'promotions_promotion_code_key')
      throw new AuthError(409, 'promotion_code_taken');
    throw error;
  }
}

async function readPromotion(client: Querier, operatorId: string, id: string) {
  const row = (
    await client.query<PromotionRow>(PROMOTION_SQL + ' WHERE id=$1 AND operator_id=$2', [
      id,
      operatorId,
    ])
  ).rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  return present(row, await promotionUsage(client, [row.id]));
}

/** A promotion of this Operator, locked; 404 otherwise, 409 when it has already ended. */
async function lockOpen(client: PoolClient, operatorId: string, id: string) {
  const row = (
    await client.query<PromotionRow & { ended: boolean }>(
      PROMOTION_SQL.replace('FROM promotions', ',(valid_to <= now()) AS ended FROM promotions') +
        ' WHERE id=$1 AND operator_id=$2 FOR UPDATE',
      [id, operatorId],
    )
  ).rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  if (row.ended) throw new AuthError(409, 'promotion_expired');
  return row;
}

async function patchPromotion(
  db: Db,
  operatorId: string,
  id: string,
  body: Record<string, unknown>,
  userId: string | null,
) {
  const allowed = ['discount_type', 'discount_value', 'valid_from', 'valid_to'];
  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => !allowed.includes(k))) invalid();
  return chargeTransaction(db, async (client) => {
    const cur = await lockOpen(client, operatorId, id);
    const type = body['discount_type'] ?? cur.discount_type;
    const value = body['discount_value'] ?? Number(cur.discount_value);
    const from = body['valid_from'] === undefined ? cur.valid_from : timestamp(body['valid_from']);
    const to = body['valid_to'] === undefined ? cur.valid_to : timestamp(body['valid_to']);
    checkDiscount(type, value, from, to);
    await client.query(
      `UPDATE promotions SET discount_type=$3,discount_value=$4,valid_from=$5,valid_to=$6,
         updated_by=$7,updated_at=now() WHERE id=$1 AND operator_id=$2`,
      [id, operatorId, type, value, from, to, userId],
    );
    return readPromotion(client, operatorId, id);
  });
}

/** Ends the promotion now; one that has not started yet ends before it starts. */
async function deactivatePromotion(db: Db, operatorId: string, id: string, userId: string | null) {
  return chargeTransaction(db, async (client) => {
    await lockOpen(client, operatorId, id);
    await client.query(
      `UPDATE promotions SET valid_from = least(valid_from, now() - interval '1 millisecond'),
         valid_to = now(), ended_by = $3, updated_by = $3, updated_at = now()
       WHERE id=$1 AND operator_id=$2`,
      [id, operatorId, userId],
    );
    return readPromotion(client, operatorId, id);
  });
}
