/**
 * T210c — named tariff plans ("Biểu giá", migration 0051), behind the same routes as FE-06:
 *   GET    …/tariff-plans?scope=&site_id=&q=&state=&from=&to=&page=&page_size= → TariffPlanPage
 *   POST   …/tariff-plans                       → 201 TariffPlanDetail (a draft)
 *   GET    …/tariff-plans/current?site_id=      → TariffBoard (what is in force for a site / default)
 *   POST   …/tariff-plans/use-default           → TariffBoard (the site goes back to the default)
 *   GET    …/tariff-plans/{id}                  → TariffPlanDetail
 *   PATCH  …/tariff-plans/{id}                  → TariffPlanDetail (name; bands until it starts)
 *   DELETE …/tariff-plans/{id}                  → 204 (draft or upcoming only)
 *   POST   …/tariff-plans/{id}/activate         → TariffPlanDetail (in use from `effective_from`)
 * `…` is /api/operator/v1 (an Operator account: its own site's plans, reads the default) or
 * /api/admin/v1/operators/{id} (the Admin: the default and every site).
 *
 * A plan is a name and its bands. A draft has no `tariff_periods` row, so settlement never sees it.
 * "Activate" writes the bands as `tariff_periods` rows with `plan_id`, with the same rules as the
 * old PUT /tariffs (`applySchedule`), so how a price is calculated does not change. State and dates
 * are derived from those rows: draft (none) · upcoming · in_use · ended.
 */
import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

export type Band = 'off_peak' | 'normal' | 'peak';
export const BANDS = ['off_peak', 'normal', 'peak'] as const;
const START_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const END_RE = /^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ID_RE = /^[1-9][0-9]{0,18}$/;
export const TODAY_SQL = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;
const PLAN_STATES = ['draft', 'upcoming', 'in_use', 'ended'] as const;
type PlanState = (typeof PLAN_STATES)[number];
const MAX_Q = 100;

export type Querier = Pick<PoolClient, 'query'>;

export interface PeriodInput {
  band: Band;
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: number;
}

/** Who calls: the Operator account's own site, or null for the Admin. */
export interface PlanCaller {
  operatorId: string;
  ownSite: string | null;
  userId: string | null;
}

export function invalid(): never {
  throw new AuthError(400, 'invalid_input');
}

/** Only these keys, each at most once. */
export function onlyKeys(query: URLSearchParams, allowed: string[]) {
  const keys = [...query.keys()];
  if (keys.some((k) => !allowed.includes(k)) || new Set(keys).size !== keys.length) invalid();
}

export function validDate(v: string) {
  if (!DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Same normalisation as the SQL function `powerme_search_text` (migration 0006). */
export const searchText = (t: string) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

export async function today(client: Querier) {
  return (await client.query<{ d: string }>(`SELECT to_char(${TODAY_SQL},'YYYY-MM-DD') AS d`))
    .rows[0]!.d;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** BR-P02 / settlement: exactly one period at every minute of the day. */
export function coversDay(periods: { time_start: string; time_end: string }[]) {
  const sorted = [...periods].sort((a, b) => minutes(a.time_start) - minutes(b.time_start));
  let at = 0;
  for (const p of sorted) {
    const start = minutes(p.time_start);
    const end = minutes(p.time_end);
    if (start !== at || end <= start) return false;
    at = end;
  }
  return at === 24 * 60;
}

/** The bands of a schedule or plan: shape (400 invalid_input), then coverage (400 gap_or_overlap). */
export function parsePeriods(list: unknown): PeriodInput[] {
  if (!Array.isArray(list) || list.length < 1 || list.length > 24) invalid();
  const periods = list.map((p: unknown) => {
    if (typeof p !== 'object' || p === null || Array.isArray(p)) return invalid();
    const o = p as Record<string, unknown>;
    if (
      Object.keys(o).some(
        (k) => !['band', 'time_start', 'time_end', 'price_per_kwh_vnd'].includes(k),
      )
    )
      invalid();
    const { band, time_start, time_end, price_per_kwh_vnd: price } = o;
    if (
      !BANDS.includes(band as Band) ||
      typeof time_start !== 'string' ||
      !START_RE.test(time_start) ||
      typeof time_end !== 'string' ||
      !END_RE.test(time_end) ||
      typeof price !== 'number' ||
      !Number.isSafeInteger(price) ||
      price < 0
    )
      invalid();
    return { band: band as Band, time_start, time_end, price_per_kwh_vnd: price };
  });
  if (!coversDay(periods)) throw new AuthError(400, 'tariff_gap_or_overlap');
  return [...periods].sort((a, b) => minutes(a.time_start) - minutes(b.time_start));
}

/** A site of this Operator (404 otherwise). */
async function requireSiteOf(client: Querier, operatorId: string, siteId: string) {
  if (!ID_RE.test(siteId)) invalid();
  const site = await client.query('SELECT 1 FROM sites WHERE id=$1 AND operator_id=$2', [
    siteId,
    operatorId,
  ]);
  if (!site.rowCount) throw new AuthError(404, 'not_found');
}

/**
 * The scope a write goes to. An Operator account writes its own site only (`site_id` left out or
 * equal to it); the default is the Admin's (403). Another site → 404.
 */
async function writeScope(client: Querier, caller: PlanCaller, siteId: unknown) {
  if (caller.ownSite !== null) {
    if (siteId === null) throw new AuthError(403, 'forbidden');
    if (siteId !== undefined && siteId !== caller.ownSite) throw new AuthError(404, 'not_found');
    return caller.ownSite;
  }
  if (siteId === undefined || siteId === null) return null;
  if (typeof siteId !== 'string') invalid();
  await requireSiteOf(client, caller.operatorId, siteId);
  return siteId;
}

/**
 * Writes a schedule from `effectiveFrom` for one scope (inside the caller's transaction), with the
 * rules of the old PUT /tariffs: no past date, a site never starts today (sessions running today
 * keep one price), schedules starting on or after the date are replaced unless a session used one
 * (409 schedule_in_use), and the one still in force ends the day before. `planFor` runs after the
 * replaced rows are gone and names the plan the new rows belong to.
 */
export async function applySchedule(
  client: PoolClient,
  operatorId: string,
  siteId: string | null,
  effectiveFrom: string,
  periods: PeriodInput[],
  planFor: () => Promise<string>,
) {
  // One schedule change per Operator at a time.
  await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [operatorId]);
  const day = await today(client);
  if (effectiveFrom < day || (siteId && effectiveFrom === day))
    throw new AuthError(400, 'effective_from_in_past');
  const used = await client.query(
    `SELECT 1 FROM tariff_periods tp JOIN session_tariff_segments sts ON sts.tariff_period_id=tp.id
     WHERE tp.operator_id=$1 AND tp.site_id IS NOT DISTINCT FROM $3::bigint AND tp.effective_from >= $2::date LIMIT 1`,
    [operatorId, effectiveFrom, siteId],
  );
  if (used.rowCount) throw new AuthError(409, 'schedule_in_use');
  await client.query(
    'DELETE FROM tariff_periods WHERE operator_id=$1 AND site_id IS NOT DISTINCT FROM $3::bigint AND effective_from >= $2::date',
    [operatorId, effectiveFrom, siteId],
  );
  await client.query(
    `UPDATE tariff_periods SET effective_to = $2::date - 1, updated_at = now()
     WHERE operator_id=$1 AND site_id IS NOT DISTINCT FROM $3::bigint AND effective_from < $2::date
       AND (effective_to IS NULL OR effective_to >= $2::date)`,
    [operatorId, effectiveFrom, siteId],
  );
  const planId = await planFor();
  for (const p of periods)
    await client.query(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,site_id,plan_id)
       VALUES($1,$2,$3::time,$4::time,$5,$6::date,$7,$8)`,
      [
        operatorId,
        p.band,
        p.time_start,
        p.time_end,
        p.price_per_kwh_vnd,
        effectiveFrom,
        siteId,
        planId,
      ],
    );
}

const dmy = (ymd: string) => ymd.split('-').reverse().join('/');

/**
 * Old PUT /tariffs: the schedule becomes a plan named after its start date ("Biểu giá chung từ
 * dd/mm/yyyy", "Biểu giá <mã trạm> từ …", as in the 0051 backfill). A plan of that name left
 * without rows by this very replacement is reused, so the same PUT twice gives the same plan.
 */
export async function putScheduleAsPlan(
  client: PoolClient,
  operatorId: string,
  siteId: string | null,
  effectiveFrom: string,
  periods: PeriodInput[],
  userId: string | null,
) {
  await applySchedule(client, operatorId, siteId, effectiveFrom, periods, async () => {
    const code = siteId
      ? (
          await client.query<{ c: string }>('SELECT site_code AS c FROM sites WHERE id=$1', [
            siteId,
          ])
        ).rows[0]!.c
      : 'chung';
    const base = `Biểu giá ${code} từ ${dmy(effectiveFrom)}`;
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} (${n})`;
      const found = (
        await client.query<{ id: string; has_rows: boolean }>(
          `SELECT p.id::text AS id, EXISTS(SELECT 1 FROM tariff_periods x WHERE x.plan_id=p.id) AS has_rows
           FROM tariff_plans p WHERE p.operator_id=$1 AND coalesce(p.site_id,0)=coalesce($2::bigint,0)
             AND lower(p.name)=lower($3) FOR UPDATE`,
          [operatorId, siteId, name],
        )
      ).rows[0];
      if (found?.has_rows) continue;
      if (found) {
        await client.query(
          'UPDATE tariff_plans SET periods=$2::jsonb, updated_by=$3, updated_at=now() WHERE id=$1',
          [found.id, JSON.stringify(periods), userId],
        );
        return found.id;
      }
      return (
        await client.query<{ id: string }>(
          `INSERT INTO tariff_plans(operator_id,site_id,name,periods,created_by,updated_by)
           VALUES($1,$2,$3,$4::jsonb,$5,$5) RETURNING id::text AS id`,
          [operatorId, siteId, name, JSON.stringify(periods), userId],
        )
      ).rows[0]!.id;
    }
  });
}

/**
 * Rows written outside these routes (demo/seed.sql, lab scripts, SQL by hand on a DB migrated
 * before it was seeded) have no plan. Before any plan route runs, each such group
 * (site, effective_from) becomes a plan named like the 0051 backfill ("Biểu giá chung từ
 * dd/mm/yyyy", "Biểu giá <mã trạm> từ …", " (n)" if the name is taken), so the pages show what
 * billing uses. One cheap EXISTS when there is nothing to adopt.
 */
export async function adoptLooseRows(db: Db, operatorId: string) {
  const loose = await db.$client.query(
    'SELECT 1 FROM tariff_periods WHERE operator_id=$1 AND plan_id IS NULL LIMIT 1',
    [operatorId],
  );
  if (loose.rowCount === 0) return;
  await chargeTransaction(db, async (client) => {
    await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [operatorId]);
    const groups = await client.query<{
      site_id: string | null;
      site_code: string | null;
      from: string;
      periods: PeriodInput[];
      created_at: Date;
    }>(
      `SELECT tp.site_id::text AS site_id, s.site_code, to_char(tp.effective_from,'YYYY-MM-DD') AS "from",
              min(tp.created_at) AS created_at,
              jsonb_agg(jsonb_build_object(
                'band', tp.band::text,
                'time_start', to_char(tp.time_start,'HH24:MI'),
                'time_end', CASE WHEN tp.time_end='24:00:00' THEN '24:00' ELSE to_char(tp.time_end,'HH24:MI') END,
                'price_per_kwh_vnd', tp.price_per_kwh_vnd
              ) ORDER BY tp.time_start) AS periods
       FROM tariff_periods tp LEFT JOIN sites s ON s.id=tp.site_id
       WHERE tp.operator_id=$1 AND tp.plan_id IS NULL
       GROUP BY tp.site_id, s.site_code, tp.effective_from
       ORDER BY tp.site_id NULLS FIRST, tp.effective_from`,
      [operatorId],
    );
    for (const g of groups.rows) {
      const base = `Biểu giá ${g.site_id ? g.site_code : 'chung'} từ ${dmy(g.from)}`;
      let id: string | undefined;
      for (let n = 1; !id; n++) {
        id = (
          await client.query<{ id: string }>(
            `INSERT INTO tariff_plans(operator_id,site_id,name,periods,created_at,updated_at)
             SELECT $1::bigint,$2::bigint,$3::varchar,$4::jsonb,$5::timestamptz,$5::timestamptz
             WHERE NOT EXISTS(SELECT 1 FROM tariff_plans WHERE operator_id=$1
               AND coalesce(site_id,0)=coalesce($2::bigint,0) AND lower(name)=lower($3))
             RETURNING id::text AS id`,
            [
              operatorId,
              g.site_id,
              n === 1 ? base : `${base} (${n})`,
              JSON.stringify(g.periods),
              g.created_at,
            ],
          )
        ).rows[0]?.id;
      }
      await client.query(
        `UPDATE tariff_periods SET plan_id=$1, updated_at=now()
         WHERE operator_id=$2 AND plan_id IS NULL AND site_id IS NOT DISTINCT FROM $3::bigint
           AND effective_from=$4::date`,
        [id, operatorId, g.site_id, g.from],
      );
    }
  });
}

// ---- Reading plans -------------------------------------------------------------------------

interface PlanRow {
  id: string;
  name: string;
  site_id: string | null;
  site_name: string | null;
  site_code: string | null;
  periods: PeriodInput[];
  state: PlanState;
  started: boolean;
  effective_from: string | null;
  effective_to: string | null;
  created_by: { id: string; full_name: string } | null;
  updated_by: { id: string; full_name: string } | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Every plan of the Operator with its derived state. The dates shown are the range in force today,
 * else the next upcoming one, else the last one that ended.
 */
const PLANS_SQL = `SELECT * FROM (
  SELECT p.id::text AS id, p.name, p.site_id::text AS site_id, s.site_name, s.site_code, p.periods,
    p.created_at, p.updated_at,
    (SELECT json_build_object('id',u.id::text,'full_name',u.full_name) FROM users u WHERE u.id=p.created_by) AS created_by,
    (SELECT json_build_object('id',u.id::text,'full_name',u.full_name) FROM users u WHERE u.id=p.updated_by) AS updated_by,
    to_char(g.effective_from,'YYYY-MM-DD') AS effective_from,
    to_char(g.effective_to,'YYYY-MM-DD') AS effective_to,
    CASE WHEN g.effective_from IS NULL THEN 'draft'
         WHEN g.effective_from > ${TODAY_SQL} THEN 'upcoming'
         WHEN g.effective_to IS NULL OR g.effective_to >= ${TODAY_SQL} THEN 'in_use'
         ELSE 'ended' END AS state,
    EXISTS(SELECT 1 FROM tariff_periods x WHERE x.plan_id=p.id AND x.effective_from <= ${TODAY_SQL}) AS started,
    p.operator_id
  FROM tariff_plans p
  LEFT JOIN sites s ON s.id=p.site_id
  LEFT JOIN LATERAL (
    SELECT x.effective_from, x.effective_to FROM tariff_periods x WHERE x.plan_id=p.id
    GROUP BY x.effective_from, x.effective_to
    ORDER BY (x.effective_from <= ${TODAY_SQL} AND (x.effective_to IS NULL OR x.effective_to >= ${TODAY_SQL})) DESC,
      (x.effective_from > ${TODAY_SQL}) DESC,
      CASE WHEN x.effective_from > ${TODAY_SQL} THEN x.effective_from END ASC,
      x.effective_from DESC
    LIMIT 1
  ) g ON true
) v`;

function summary(r: PlanRow, caller: PlanCaller) {
  const prices = r.periods.map((p) => p.price_per_kwh_vnd);
  return {
    id: r.id,
    name: r.name,
    scope: r.site_id ? ('site' as const) : ('default' as const),
    site_id: r.site_id,
    site_name: r.site_name,
    site_code: r.site_code,
    state: r.state,
    effective_from: r.effective_from,
    effective_to: r.effective_to,
    band_count: r.periods.length,
    min_price_vnd: Math.min(...prices),
    max_price_vnd: Math.max(...prices),
    created_by: r.created_by,
    updated_by: r.updated_by,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
    /** Name and bands, delete, activate: the Admin everywhere; an Operator on its own site. */
    can_edit: caller.ownSite === null || r.site_id === caller.ownSite,
    /** Bands are fixed once the plan has priced a day (its rows are billing history). */
    locked: r.started,
  };
}

async function detail(client: Querier, caller: PlanCaller, id: string) {
  const row = (
    await client.query<PlanRow>(`${PLANS_SQL} WHERE v.id=$1 AND v.operator_id=$2`, [
      id,
      caller.operatorId,
    ])
  ).rows[0];
  // An Operator account sees its own site's plans and the default ones (QA-29), nothing else.
  if (!row || (caller.ownSite !== null && row.site_id !== null && row.site_id !== caller.ownSite))
    throw new AuthError(404, 'not_found');
  const ranges = await client.query<{ effective_from: string; effective_to: string | null }>(
    `SELECT DISTINCT to_char(effective_from,'YYYY-MM-DD') AS effective_from,
       to_char(effective_to,'YYYY-MM-DD') AS effective_to
     FROM tariff_periods WHERE plan_id=$1 ORDER BY 1`,
    [id],
  );
  return { ...summary(row, caller), periods: row.periods, ranges: ranges.rows };
}

async function listPlans(db: Db, caller: PlanCaller, query: URLSearchParams) {
  onlyKeys(query, ['scope', 'site_id', 'q', 'state', 'from', 'to', 'page', 'page_size']);
  const scope = query.get('scope');
  const siteId = query.get('site_id');
  const q = (query.get('q') ?? '').trim();
  const state = query.get('state');
  const from = query.get('from');
  const to = query.get('to');
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (scope !== null && scope !== 'default' && scope !== 'site') ||
    (siteId !== null && !ID_RE.test(siteId)) ||
    q.length > MAX_Q ||
    /[\x00-\x1f\x7f]/.test(q) ||
    (state !== null && !PLAN_STATES.includes(state as PlanState)) ||
    (from !== null && !validDate(from)) ||
    (to !== null && !validDate(to)) ||
    (from !== null && to !== null && from > to) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    invalid();
  if (caller.ownSite !== null && siteId !== null && siteId !== caller.ownSite)
    throw new AuthError(404, 'not_found');
  const where = ` WHERE v.operator_id=$1
    AND ($2::bigint IS NULL OR v.site_id IS NULL OR v.site_id::bigint=$2)
    AND ($3::text IS NULL OR ($3='default') = (v.site_id IS NULL))
    AND ($4::bigint IS NULL OR v.site_id::bigint=$4)
    AND ($5::text IS NULL OR strpos(powerme_search_text(v.name),$5)>0)
    AND ($6::text IS NULL OR v.state=$6)
    AND ($7::date IS NULL AND $8::date IS NULL OR EXISTS(
      SELECT 1 FROM tariff_periods x WHERE x.plan_id=v.id::bigint
        AND ($8::date IS NULL OR x.effective_from <= $8::date)
        AND ($7::date IS NULL OR x.effective_to IS NULL OR x.effective_to >= $7::date)))`;
  const params = [
    caller.operatorId,
    caller.ownSite,
    scope,
    siteId,
    q ? searchText(q) : null,
    state,
    from,
    to,
  ];
  const [count, rows] = await Promise.all([
    db.$client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM (${PLANS_SQL}${where}) c`,
      params,
    ),
    db.$client.query<PlanRow>(
      `${PLANS_SQL}${where}
       ORDER BY v.site_id::bigint NULLS FIRST,
         array_position(ARRAY['in_use','upcoming','draft','ended'], v.state),
         v.effective_from DESC NULLS LAST, v.id::bigint DESC
       LIMIT $9 OFFSET $10`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return {
    items: rows.rows.map((r) => summary(r, caller)),
    total: Number(count.rows[0]!.n),
    page,
    page_size: pageSize,
  };
}

/** The plan whose rows price `day` in one scope (null = none). */
async function planInForce(client: Querier, operatorId: string, siteId: string | null) {
  const r = await client.query<{ plan_id: string | null }>(
    `SELECT plan_id::text AS plan_id FROM tariff_periods
     WHERE operator_id=$1 AND site_id IS NOT DISTINCT FROM $2::bigint
       AND effective_from <= ${TODAY_SQL} AND (effective_to IS NULL OR effective_to >= ${TODAY_SQL})
     LIMIT 1`,
    [operatorId, siteId],
  );
  return r.rows[0]?.plan_id ?? null;
}

async function upcomingPlans(client: Querier, caller: PlanCaller, siteId: string | null) {
  const r = await client.query<PlanRow>(
    `${PLANS_SQL} WHERE v.operator_id=$1 AND v.site_id IS NOT DISTINCT FROM $2::text
       AND v.state='upcoming' ORDER BY v.effective_from`,
    [caller.operatorId, siteId],
  );
  return r.rows.map((row) => summary(row, caller));
}

/**
 * What prices a site today (`source` site | operator, like `tariffScope`) and the default the Admin
 * set, for the Operator's board and the station page. Without `site_id` (Admin) only the default.
 */
async function board(client: Querier, caller: PlanCaller, siteId: string | null) {
  const defaultId = await planInForce(client, caller.operatorId, null);
  const def = {
    current: defaultId ? await detail(client, caller, defaultId) : null,
    upcoming: await upcomingPlans(client, caller, null),
  };
  if (siteId === null) return { site: null, default: def, source: null };
  const siteId2 = await planInForce(client, caller.operatorId, siteId);
  const site = {
    current: siteId2 ? await detail(client, caller, siteId2) : null,
    upcoming: await upcomingPlans(client, caller, siteId),
  };
  return {
    site,
    default: def,
    source: site.current ? ('site' as const) : def.current ? ('operator' as const) : null,
  };
}

function readSiteParam(caller: PlanCaller, query: URLSearchParams) {
  onlyKeys(query, ['site_id']);
  const siteId = query.get('site_id');
  if (caller.ownSite !== null) {
    if (siteId !== null && siteId !== caller.ownSite) throw new AuthError(404, 'not_found');
    return caller.ownSite;
  }
  return siteId;
}

// ---- Writing plans -------------------------------------------------------------------------

function parseName(v: unknown) {
  if (typeof v !== 'string') return invalid();
  const name = v.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) invalid();
  return name;
}

function nameTaken(error: unknown): never {
  if ((error as { constraint?: string }).constraint === 'tariff_plans_name_key')
    throw new AuthError(409, 'tariff_plan_name_taken');
  throw error;
}

async function createPlan(db: Db, caller: PlanCaller, body: Record<string, unknown>) {
  if (Object.keys(body).some((k) => !['name', 'site_id', 'periods'].includes(k))) invalid();
  const name = parseName(body['name']);
  const periods = parsePeriods(body['periods']);
  const siteId = await writeScope(db.$client, caller, body['site_id']);
  try {
    const id = (
      await db.$client.query<{ id: string }>(
        `INSERT INTO tariff_plans(operator_id,site_id,name,periods,created_by,updated_by)
         VALUES($1,$2,$3,$4::jsonb,$5,$5) RETURNING id::text AS id`,
        [caller.operatorId, siteId, name, JSON.stringify(periods), caller.userId],
      )
    ).rows[0]!.id;
    return detail(db.$client, caller, id);
  } catch (error) {
    return nameTaken(error);
  }
}

/** The plan, locked, if the caller may write it: 404 when unseen, 403 for the default (Operator). */
async function lockPlan(client: PoolClient, caller: PlanCaller, id: string) {
  const row = (
    await client.query<{ site_id: string | null; started: boolean }>(
      `SELECT site_id::text AS site_id,
         EXISTS(SELECT 1 FROM tariff_periods x WHERE x.plan_id=p.id AND x.effective_from <= ${TODAY_SQL}) AS started
       FROM tariff_plans p WHERE id=$1 AND operator_id=$2 FOR UPDATE`,
      [id, caller.operatorId],
    )
  ).rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  if (caller.ownSite !== null) {
    if (row.site_id === null) throw new AuthError(403, 'forbidden');
    if (row.site_id !== caller.ownSite) throw new AuthError(404, 'not_found');
  }
  return row;
}

async function patchPlan(db: Db, caller: PlanCaller, id: string, body: Record<string, unknown>) {
  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => k !== 'name' && k !== 'periods')) invalid();
  const name = body['name'] === undefined ? null : parseName(body['name']);
  const periods = body['periods'] === undefined ? null : parsePeriods(body['periods']);
  try {
    return await chargeTransaction(db, async (client) => {
      if (periods)
        await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [caller.operatorId]);
      const plan = await lockPlan(client, caller, id);
      if (periods && plan.started) throw new AuthError(409, 'tariff_plan_locked');
      await client.query(
        `UPDATE tariff_plans SET name=coalesce($2,name), periods=coalesce($3::jsonb,periods),
           updated_by=$4, updated_at=now() WHERE id=$1`,
        [id, name, periods && JSON.stringify(periods), caller.userId],
      );
      if (periods) {
        // Upcoming ranges of this plan take the new bands (none of them has priced a day yet).
        const ranges = await client.query<{ f: string; t: string | null; site: string | null }>(
          `SELECT DISTINCT to_char(effective_from,'YYYY-MM-DD') AS f, to_char(effective_to,'YYYY-MM-DD') AS t,
             site_id::text AS site FROM tariff_periods WHERE plan_id=$1`,
          [id],
        );
        await client.query('DELETE FROM tariff_periods WHERE plan_id=$1', [id]);
        for (const r of ranges.rows)
          for (const p of periods)
            await client.query(
              `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,effective_to,site_id,plan_id)
               VALUES($1,$2,$3::time,$4::time,$5,$6::date,$7::date,$8,$9)`,
              [
                caller.operatorId,
                p.band,
                p.time_start,
                p.time_end,
                p.price_per_kwh_vnd,
                r.f,
                r.t,
                r.site,
                id,
              ],
            );
      }
      return detail(client, caller, id);
    });
  } catch (error) {
    return nameTaken(error);
  }
}

/**
 * Removes a plan that never priced a day. Its upcoming ranges go away and the schedule they had
 * ended gets its end back (the next remaining start − 1, or open).
 */
async function deletePlan(db: Db, caller: PlanCaller, id: string) {
  await chargeTransaction(db, async (client) => {
    await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [caller.operatorId]);
    const plan = await lockPlan(client, caller, id);
    if (plan.started) throw new AuthError(409, 'tariff_plan_in_use');
    const starts = await client.query<{ f: string }>(
      `SELECT DISTINCT to_char(effective_from,'YYYY-MM-DD') AS f FROM tariff_periods WHERE plan_id=$1`,
      [id],
    );
    await client.query('DELETE FROM tariff_periods WHERE plan_id=$1', [id]);
    for (const { f } of starts.rows)
      await client.query(
        `UPDATE tariff_periods SET updated_at=now(), effective_to=(
           SELECT min(n.effective_from) - 1 FROM tariff_periods n
           WHERE n.operator_id=$1 AND n.site_id IS NOT DISTINCT FROM $2::bigint AND n.effective_from > $3::date)
         WHERE operator_id=$1 AND site_id IS NOT DISTINCT FROM $2::bigint AND effective_to = $3::date - 1`,
        [caller.operatorId, plan.site_id, f],
      );
    await client.query('DELETE FROM tariff_plans WHERE id=$1', [id]);
  });
}

async function activatePlan(db: Db, caller: PlanCaller, id: string, body: Record<string, unknown>) {
  if (Object.keys(body).some((k) => k !== 'effective_from')) invalid();
  const from = body['effective_from'];
  if (typeof from !== 'string' || !validDate(from)) invalid();
  return chargeTransaction(db, async (client) => {
    const plan = await lockPlan(client, caller, id);
    const { periods } = (
      await client.query<{ periods: PeriodInput[] }>(
        'SELECT periods FROM tariff_plans WHERE id=$1',
        [id],
      )
    ).rows[0]!;
    await applySchedule(client, caller.operatorId, plan.site_id, from, periods, async () => id);
    await client.query('UPDATE tariff_plans SET updated_by=$2, updated_at=now() WHERE id=$1', [
      id,
      caller.userId,
    ]);
    return detail(client, caller, id);
  });
}

/**
 * The site stops using its own price from `effective_from` (≥ tomorrow) and falls back to the
 * default (`tariffScope`). Needs a default in force that day (409 no_default_tariff).
 */
async function useDefault(db: Db, caller: PlanCaller, body: Record<string, unknown>) {
  if (Object.keys(body).some((k) => k !== 'site_id' && k !== 'effective_from')) invalid();
  const from = body['effective_from'];
  if (typeof from !== 'string' || !validDate(from)) invalid();
  if (caller.ownSite === null && body['site_id'] == null) invalid();
  return chargeTransaction(db, async (client) => {
    const siteId = (await writeScope(client, caller, body['site_id']))!;
    await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [caller.operatorId]);
    if (from <= (await today(client))) throw new AuthError(400, 'effective_from_in_past');
    const def = await client.query(
      `SELECT 1 FROM tariff_periods WHERE operator_id=$1 AND site_id IS NULL
         AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date) LIMIT 1`,
      [caller.operatorId, from],
    );
    if (!def.rowCount) throw new AuthError(409, 'no_default_tariff');
    await client.query(
      'DELETE FROM tariff_periods WHERE operator_id=$1 AND site_id=$2 AND effective_from >= $3::date',
      [caller.operatorId, siteId, from],
    );
    await client.query(
      `UPDATE tariff_periods SET effective_to = $3::date - 1, updated_at = now()
       WHERE operator_id=$1 AND site_id=$2 AND effective_from < $3::date
         AND (effective_to IS NULL OR effective_to >= $3::date)`,
      [caller.operatorId, siteId, from],
    );
    return board(client, caller, siteId);
  });
}

// ---- Routes --------------------------------------------------------------------------------

export type PlanRoute =
  | { kind: 'plans'; methods: readonly string[] }
  | { kind: 'plan-board'; methods: readonly string[] }
  | { kind: 'use-default'; methods: readonly string[] }
  | { kind: 'plan'; id: string; methods: readonly string[] }
  | { kind: 'activate'; id: string; methods: readonly string[] };

/** `rest` = /tariff-plans[/…]; null when it is not a plan route. */
export function matchPlanRoute(rest: string): PlanRoute | null {
  if (rest === '/tariff-plans') return { kind: 'plans', methods: ['GET', 'POST'] };
  if (rest === '/tariff-plans/current') return { kind: 'plan-board', methods: ['GET'] };
  if (rest === '/tariff-plans/use-default') return { kind: 'use-default', methods: ['POST'] };
  const m = /^\/tariff-plans\/([^/]+)(\/activate)?$/.exec(rest);
  if (!m) return null;
  if (!ID_RE.test(m[1]!)) throw new AuthError(404, 'not_found');
  return m[2]
    ? { kind: 'activate', id: m[1]!, methods: ['POST'] }
    : { kind: 'plan', id: m[1]!, methods: ['GET', 'PATCH', 'DELETE'] };
}

export async function runPlanRoute(
  db: Db,
  caller: PlanCaller,
  route: PlanRoute,
  method: string,
  query: URLSearchParams,
  body?: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  await adoptLooseRows(db, caller.operatorId);
  if (route.kind === 'plans') {
    if (method === 'GET') return { status: 200, body: await listPlans(db, caller, query) };
    onlyKeys(query, []);
    return { status: 201, body: await createPlan(db, caller, body!) };
  }
  if (route.kind === 'plan-board') {
    const siteId = readSiteParam(caller, query);
    if (siteId !== null && caller.ownSite === null)
      await requireSiteOf(db.$client, caller.operatorId, siteId);
    return { status: 200, body: await board(db.$client, caller, siteId) };
  }
  onlyKeys(query, []);
  if (route.kind === 'use-default')
    return { status: 200, body: await useDefault(db, caller, body!) };
  if (route.kind === 'activate')
    return { status: 200, body: await activatePlan(db, caller, route.id, body!) };
  if (method === 'GET') return { status: 200, body: await detail(db.$client, caller, route.id) };
  if (method === 'PATCH')
    return { status: 200, body: await patchPlan(db, caller, route.id, body!) };
  await deletePlan(db, caller, route.id);
  return { status: 204, body: undefined };
}
