/**
 * T210c — price history ("Biểu giá", migration 0052), behind the same routes as FE-06:
 *   GET  …/tariff-plans?scope=&site_id=&state=&from=&to=&page=&page_size= → TariffPlanPage
 *   POST …/tariff-plans                       → 201 TariffPlanDetail (created and applied)
 *   GET  …/tariff-plans/current?site_id=      → TariffBoard (what is in force for a site / default)
 *   POST …/tariff-plans/use-default           → TariffBoard (the site goes back to the default)
 *   GET  …/tariff-plans/{id}                  → TariffPlanDetail
 * `…` is /api/operator/v1 (an Operator account: its own site's prices, reads the default) or
 * /api/admin/v1/operators/{id} (the Admin: the default and every site).
 *
 * Prices are only created, never edited, deleted or reused: the list is the history. Creating one
 * from a date writes its bands as `tariff_periods` rows (`tariff_version_id`) at once, slotted into the
 * timeline of its scope (`createSchedule`). An upcoming price with the SAME start date is replaced:
 * its rows go, the plan stays as `replaced`.
 *
 * T253 (0056, ADR-0029): a plan is a numbered, published `tariff_versions` row (BR-P65). Scopes:
 * a site's own price, a region's price (Admin) and the Operator default; billing picks them in that
 * order (`tariffScope`). Bands carry `days` (ISO weekdays, BR-P66), each weekday covered 00:00–24:00.
 * Each version has its idle fee (BR-P67, Admin only); left out, it is copied from the version in
 * force for that scope on the start day.
 */
import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import {
  checkIdleFeeSchedule,
  DEFAULT_IDLE_FEE,
  type IdleFeeSchedule,
} from '../sessions/idle-fee.js';
import { checkWeeklyBands, type IsoWeekday } from '../sessions/tariff-bands.js';
import { AuthError } from '../users/auth.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

export type Band = 'off_peak' | 'normal' | 'peak';
export const BANDS = ['off_peak', 'normal', 'peak'] as const;
const START_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const END_RE = /^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ID_RE = /^[1-9][0-9]{0,18}$/;
export const TODAY_SQL = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;
const PLAN_STATES = ['upcoming', 'in_use', 'ended', 'replaced'] as const;
type PlanState = (typeof PLAN_STATES)[number];

export type Querier = Pick<PoolClient, 'query'>;

export interface PeriodInput {
  band: Band;
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: number;
  /** T253: ISO weekdays (1 = Monday … 7 = Sunday), ascending, no duplicate. */
  days: IsoWeekday[];
}

export const ALL_DAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];

/** Where a price applies: a site, a region (Admin), or both null = the Operator default. */
export interface PlanScope {
  siteId: string | null;
  regionId: string | null;
}

const DEFAULT_SCOPE: PlanScope = { siteId: null, regionId: null };
/** SQL: rows of one scope, `$s` / `$r` the site and region parameters. */
const sameScope = (s: string, r: string, alias = '') =>
  `${alias}site_id IS NOT DISTINCT FROM ${s}::bigint AND ${alias}region_id IS NOT DISTINCT FROM ${r}::bigint`;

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

/**
 * The bands of a schedule or plan: shape (400 invalid_input), then coverage of every weekday
 * (400 tariff_gap_or_overlap). `days` left out = every day; stored ascending.
 */
export function parsePeriods(list: unknown): PeriodInput[] {
  if (!Array.isArray(list) || list.length < 1 || list.length > 24) invalid();
  const periods = list.map((p: unknown) => {
    if (typeof p !== 'object' || p === null || Array.isArray(p)) return invalid();
    const o = p as Record<string, unknown>;
    if (
      Object.keys(o).some(
        (k) => !['band', 'time_start', 'time_end', 'price_per_kwh_vnd', 'days'].includes(k),
      )
    )
      invalid();
    const { band, time_start, time_end, price_per_kwh_vnd: price, days } = o;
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
    return {
      band: band as Band,
      time_start,
      time_end,
      price_per_kwh_vnd: price,
      days: parseDays(days),
    };
  });
  try {
    checkWeeklyBands(
      periods.map((p, i) => ({
        id: String(i),
        band: p.band,
        timeStart: p.time_start,
        timeEnd: p.time_end,
        days: p.days,
        pricePerKwhVnd: p.price_per_kwh_vnd,
      })),
    );
  } catch {
    throw new AuthError(400, 'tariff_gap_or_overlap');
  }
  return [...periods].sort(
    (a, b) => minutes(a.time_start) - minutes(b.time_start) || a.days[0]! - b.days[0]!,
  );
}

/** `days`: 1–7 distinct integers 1..7; left out = every day. */
function parseDays(v: unknown): IsoWeekday[] {
  if (v === undefined) return [...ALL_DAYS];
  if (
    !Array.isArray(v) ||
    v.length < 1 ||
    v.length > 7 ||
    v.some((d) => !Number.isInteger(d) || d < 1 || d > 7) ||
    new Set(v).size !== v.length
  )
    invalid();
  return [...(v as IsoWeekday[])].sort((a, b) => a - b);
}

/** Stored bands (jsonb) of plans made before T253 have no `days`: every day. */
function withDays(periods: (Omit<PeriodInput, 'days'> & { days?: IsoWeekday[] })[]) {
  return periods.map((p) => ({ ...p, days: p.days ?? [...ALL_DAYS] }));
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
 * equal to it); the default and regions are the Admin's (403). Another site → 404; a region that does
 * not exist or is archived → 404 region_not_found; both a site and a region → 400.
 */
async function writeScope(
  client: Querier,
  caller: PlanCaller,
  body: Record<string, unknown>,
): Promise<PlanScope> {
  const siteId = body['site_id'];
  const regionId = body['region_id'];
  if (caller.ownSite !== null) {
    if ('region_id' in body) throw new AuthError(403, 'forbidden');
    if (siteId === null) throw new AuthError(403, 'forbidden');
    if (siteId !== undefined && siteId !== caller.ownSite) throw new AuthError(404, 'not_found');
    return { siteId: caller.ownSite, regionId: null };
  }
  const site = siteId === undefined ? null : siteId;
  const region = regionId === undefined ? null : regionId;
  if (site !== null && region !== null) invalid();
  if (region !== null) {
    if (typeof region !== 'string' || !ID_RE.test(region)) invalid();
    await requireRegion(client, region);
    return { siteId: null, regionId: region };
  }
  if (site === null) return DEFAULT_SCOPE;
  if (typeof site !== 'string') invalid();
  await requireSiteOf(client, caller.operatorId, site);
  return { siteId: site, regionId: null };
}

/** An active region (404 region_not_found otherwise). */
async function requireRegion(client: Querier, regionId: string) {
  const r = await client.query('SELECT 1 FROM regions WHERE id=$1 AND archived_at IS NULL', [
    regionId,
  ]);
  if (!r.rowCount) throw new AuthError(404, 'region_not_found');
}

/** The region of a site (every site has one since 0055). */
async function regionOf(client: Querier, siteId: string) {
  const r = await client.query<{ id: string }>(
    'SELECT region_id::text AS id FROM sites WHERE id=$1',
    [siteId],
  );
  return r.rows[0]?.id ?? null;
}

/** Whether a session was priced with this plan's rows. */
async function planUsed(client: Querier, planId: string) {
  const r = await client.query(
    `SELECT 1 FROM tariff_periods tp JOIN session_tariff_segments sts ON sts.tariff_period_id=tp.id
     WHERE tp.tariff_version_id=$1 LIMIT 1`,
    [planId],
  );
  return !!r.rowCount;
}

/**
 * The not-yet-replaced price of one scope starting exactly on `from` loses its rows and is kept as
 * replaced (by `by`, or null when the scope goes back to the next one). 409 schedule_in_use if a
 * session was already priced with it (only possible for a default starting today).
 */
async function replaceSameDay(
  client: Querier,
  operatorId: string,
  scope: PlanScope,
  from: string,
  by: string | null,
) {
  const same = await client.query<{ id: string }>(
    `SELECT id::text AS id FROM tariff_versions
     WHERE operator_id=$1 AND ${sameScope('$2', '$5')} AND effective_from=$3::date
       AND replaced_at IS NULL AND status <> 'draft' AND id <> coalesce($4::bigint, 0)`,
    [operatorId, scope.siteId, from, by, scope.regionId],
  );
  for (const { id } of same.rows) {
    if (await planUsed(client, id)) throw new AuthError(409, 'schedule_in_use');
    await client.query('DELETE FROM tariff_periods WHERE tariff_version_id=$1', [id]);
    await client.query(
      `UPDATE tariff_versions SET status='retired', replaced_at=now(), replaced_by=$2, updated_at=now()
       WHERE id=$1`,
      [id, by],
    );
  }
}

/** The price of one scope still open on `from` (started before it) ends the day before. */
async function endBefore(client: Querier, operatorId: string, scope: PlanScope, from: string) {
  await client.query(
    `UPDATE tariff_periods SET effective_to = $3::date - 1, updated_at = now()
     WHERE operator_id=$1 AND ${sameScope('$2', '$4')} AND effective_from < $3::date
       AND (effective_to IS NULL OR effective_to >= $3::date)`,
    [operatorId, scope.siteId, from, scope.regionId],
  );
}

/**
 * Creates a price for one scope from `from` (inside the caller's transaction) and slots it into
 * that scope's timeline: no past date, a site or region never starts today (sessions running today
 * keep one price); a price starting the same day is replaced; the one open on that day ends the day
 * before; the new one ends the day before the next later start (an upcoming price with another date
 * stays). `idleFee` left out: copied from the version in force for the scope on `from`, read BEFORE
 * the same-day price is replaced. Also the old PUT /tariffs.
 */
export async function createSchedule(
  client: PoolClient,
  operatorId: string,
  scope: PlanScope,
  from: string,
  periods: PeriodInput[],
  userId: string | null,
  idleFee?: VersionIdleFee,
) {
  // One schedule change per Operator at a time; version numbers are given under this lock.
  await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [operatorId]);
  await adoptIn(client, operatorId);
  const day = await today(client);
  if (from < day || ((scope.siteId || scope.regionId) && from === day))
    throw new AuthError(400, 'effective_from_in_past');
  const fee = idleFee ?? (await inheritIdleFee(client, operatorId, scope, from));
  // T253: draft → idle fee → published, in this transaction (published versions cannot change).
  const id = (
    await client.query<{ id: string }>(
      `INSERT INTO tariff_versions(operator_id,site_id,region_id,periods,effective_from,created_by,version_no)
       VALUES($1,$2,$6,$3::jsonb,$4::date,$5,
         (SELECT coalesce(max(version_no),0)+1 FROM tariff_versions
          WHERE operator_id=$1 AND ${sameScope('$2', '$6')}))
       RETURNING id::text AS id`,
      [operatorId, scope.siteId, JSON.stringify(periods), from, userId, scope.regionId],
    )
  ).rows[0]!.id;
  await publishVersions(client, [id], fee, userId);
  await replaceSameDay(client, operatorId, scope, from, id);
  await endBefore(client, operatorId, scope, from);
  const next = (
    await client.query<{ to: string | null }>(
      `SELECT to_char(min(effective_from) - 1,'YYYY-MM-DD') AS "to" FROM tariff_periods
       WHERE operator_id=$1 AND ${sameScope('$2', '$4')} AND effective_from > $3::date`,
      [operatorId, scope.siteId, from, scope.regionId],
    )
  ).rows[0]!.to;
  for (const p of periods)
    await client.query(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,
         effective_to,site_id,region_id,days,tariff_version_id)
       VALUES($1,$2,$3::time,$4::time,$5,$6::date,$7::date,$8,$9,$10::smallint[],$11)`,
      [
        operatorId,
        p.band,
        p.time_start,
        p.time_end,
        p.price_per_kwh_vnd,
        from,
        next,
        scope.siteId,
        scope.regionId,
        p.days,
        id,
      ],
    );
  return id;
}

/**
 * The idle fee of the version in force on `day` for this scope, falling back like billing does
 * within the scope only: a site → its region → the default; a region → the default; the default →
 * itself. None → `DEFAULT_VERSION_IDLE_FEE`.
 */
async function inheritIdleFee(
  client: Querier,
  operatorId: string,
  scope: PlanScope,
  day: string,
): Promise<VersionIdleFee> {
  const region = scope.regionId ?? (scope.siteId ? await regionOf(client, scope.siteId) : null);
  const r = await client.query<{ id: string }>(
    `SELECT t.tariff_version_id::text AS id FROM tariff_periods t
     WHERE t.operator_id=$1 AND t.tariff_version_id IS NOT NULL
       AND t.effective_from<=$4::date AND (t.effective_to IS NULL OR t.effective_to>=$4::date)
       AND ((t.site_id=$2::bigint)
         OR (t.site_id IS NULL AND t.region_id=$3::bigint)
         OR (t.site_id IS NULL AND t.region_id IS NULL))
     ORDER BY (t.site_id IS NULL), (t.region_id IS NULL), t.effective_from DESC
     LIMIT 1`,
    [operatorId, scope.siteId, region, day],
  );
  return r.rows[0] ? loadVersionIdleFee(client, r.rows[0].id) : DEFAULT_VERSION_IDLE_FEE;
}

/** The idle fee stored with a version (columns + `idle_fee_steps`). */
export async function loadVersionIdleFee(
  client: Querier,
  versionId: string,
): Promise<VersionIdleFee> {
  const r = await client.query<{
    grace: number;
    cap: string;
    on_ac: boolean;
    steps: { fromMinute: number; toMinute: number | null; vndPerMinute: string }[];
  }>(
    `SELECT v.idle_grace_min AS grace, v.idle_cap_vnd::text AS cap, v.idle_on_ac AS on_ac,
       coalesce((SELECT json_agg(json_build_object('fromMinute',s.from_minute,'toMinute',s.to_minute,
         'vndPerMinute',s.vnd_per_minute::text) ORDER BY s.from_minute)
         FROM idle_fee_steps s WHERE s.tariff_version_id=v.id),'[]') AS steps
     FROM tariff_versions v WHERE v.id=$1`,
    [versionId],
  );
  const row = r.rows[0]!;
  return {
    schedule: {
      graceMin: row.grace,
      capVnd: Number(row.cap),
      steps: row.steps.map((x) => ({ ...x, vndPerMinute: Number(x.vndPerMinute) })),
    },
    onAc: row.on_ac,
  };
}

/** `idle_fee` of POST /tariff-plans (Admin): any mistake → 400 invalid_idle_fee. */
function parseIdleFee(v: unknown): VersionIdleFee {
  const bad = (): never => {
    throw new AuthError(400, 'invalid_idle_fee');
  };
  const isObj = (x: unknown): x is Record<string, unknown> =>
    typeof x === 'object' && x !== null && !Array.isArray(x);
  if (!isObj(v)) return bad();
  if (Object.keys(v).some((k) => !['grace_min', 'cap_vnd', 'on_ac', 'steps'].includes(k))) bad();
  const { grace_min, cap_vnd, on_ac, steps } = v;
  if (on_ac !== undefined && typeof on_ac !== 'boolean') bad();
  if (!Array.isArray(steps) || steps.length > 20) bad();
  const schedule: IdleFeeSchedule = {
    graceMin: grace_min as number,
    capVnd: cap_vnd as number,
    steps: (steps as unknown[]).map((x) => {
      if (!isObj(x)) return bad();
      if (Object.keys(x).some((k) => !['from_minute', 'to_minute', 'vnd_per_minute'].includes(k)))
        bad();
      return {
        fromMinute: x['from_minute'] as number,
        toMinute: (x['to_minute'] ?? null) as number | null,
        vndPerMinute: x['vnd_per_minute'] as number,
      };
    }),
  };
  try {
    checkIdleFeeSchedule(schedule);
  } catch {
    bad();
  }
  return { schedule, onAc: typeof on_ac === 'boolean' ? on_ac : true };
}

/**
 * Rows written outside these routes (demo/seed.sql, lab scripts, SQL by hand on a DB migrated
 * before it was seeded) have no plan. Before any plan route runs, each such group
 * (site, effective_from) becomes a plan, so the pages show what billing uses. One cheap query when
 * there is nothing to adopt.
 */
export async function adoptLooseRows(db: Db, operatorId: string) {
  const loose = await db.$client.query(
    'SELECT 1 FROM tariff_periods WHERE operator_id=$1 AND tariff_version_id IS NULL LIMIT 1',
    [operatorId],
  );
  if (loose.rowCount === 0) return;
  await chargeTransaction(db, async (client) => {
    await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [operatorId]);
    await adoptIn(client, operatorId);
  });
}

async function adoptIn(client: Querier, operatorId: string) {
  // One version per group (scope, effective_from), numbered after the scope's last version.
  const created = await client.query<{ id: string }>(
    `INSERT INTO tariff_versions(operator_id,site_id,region_id,periods,effective_from,version_no,created_at,updated_at)
     SELECT $1, g.site_id, g.region_id, g.periods, g.effective_from,
       coalesce((SELECT max(v.version_no) FROM tariff_versions v WHERE v.operator_id=$1
         AND v.site_id IS NOT DISTINCT FROM g.site_id AND v.region_id IS NOT DISTINCT FROM g.region_id),0)
         + row_number() OVER (PARTITION BY g.site_id, g.region_id ORDER BY g.effective_from),
       g.created_at, g.created_at
     FROM (
       SELECT site_id, region_id, effective_from, min(created_at) AS created_at,
         jsonb_agg(jsonb_build_object(
           'band', band::text,
           'time_start', to_char(time_start,'HH24:MI'),
           'time_end', CASE WHEN time_end='24:00:00' THEN '24:00' ELSE to_char(time_end,'HH24:MI') END,
           'price_per_kwh_vnd', price_per_kwh_vnd,
           'days', to_jsonb(days)
         ) ORDER BY time_start, days[1]) AS periods
       FROM tariff_periods WHERE operator_id=$1 AND tariff_version_id IS NULL
       GROUP BY site_id, region_id, effective_from
     ) g
     RETURNING id::text AS id`,
    [operatorId],
  );
  if (!created.rowCount) return;
  await publishVersions(
    client,
    created.rows.map((r) => r.id),
    DEFAULT_VERSION_IDLE_FEE,
    null,
  );
  await client.query(
    `UPDATE tariff_periods tp SET tariff_version_id=p.id, updated_at=now()
     FROM tariff_versions p
     WHERE tp.operator_id=$1 AND tp.tariff_version_id IS NULL AND p.id=ANY($2::bigint[])
       AND p.site_id IS NOT DISTINCT FROM tp.site_id AND p.region_id IS NOT DISTINCT FROM tp.region_id
       AND p.effective_from=tp.effective_from`,
    [operatorId, created.rows.map((r) => r.id)],
  );
}

/** Biểu phí chiếm chỗ của một phiên bản (BR-P67) và có thu ở trụ AC không. */
export interface VersionIdleFee {
  schedule: IdleFeeSchedule;
  onAc: boolean;
}

export const DEFAULT_VERSION_IDLE_FEE: VersionIdleFee = { schedule: DEFAULT_IDLE_FEE, onAc: true };

/**
 * T253: draft versions get their idle fee (columns, then `idle_fee_steps`) and are published, in
 * this order: once published neither may change (trigger `tariff_version_immutable`).
 */
async function publishVersions(
  client: Querier,
  ids: string[],
  fee: VersionIdleFee,
  userId: string | null,
) {
  await client.query(
    `UPDATE tariff_versions SET idle_grace_min=$2, idle_cap_vnd=$3, idle_on_ac=$4, updated_at=now()
     WHERE id=ANY($1::bigint[]) AND status='draft'`,
    [ids, fee.schedule.graceMin, fee.schedule.capVnd, fee.onAc],
  );
  await client.query(
    `INSERT INTO idle_fee_steps(tariff_version_id,from_minute,to_minute,vnd_per_minute)
     SELECT v.id, s.f, s.t, s.p FROM unnest($1::bigint[]) AS v(id)
     CROSS JOIN unnest($2::int[], $3::int[], $4::bigint[]) AS s(f, t, p)`,
    [
      ids,
      fee.schedule.steps.map((x) => x.fromMinute),
      fee.schedule.steps.map((x) => x.toMinute),
      fee.schedule.steps.map((x) => x.vndPerMinute),
    ],
  );
  await client.query(
    `UPDATE tariff_versions SET status='published', published_at=now(), published_by=$2, updated_at=now()
     WHERE id=ANY($1::bigint[]) AND status='draft'`,
    [ids, userId],
  );
}

// ---- Reading plans -------------------------------------------------------------------------

type PlanKind = 'default' | 'region' | 'site';

interface PlanRow {
  id: string;
  version_no: number;
  scope: PlanKind;
  site_id: string | null;
  site_name: string | null;
  site_code: string | null;
  region_id: string | null;
  region_name: string | null;
  periods: (Omit<PeriodInput, 'days'> & { days?: IsoWeekday[] })[];
  state: PlanState;
  effective_from: string;
  effective_to: string | null;
  replaced_at: Date | null;
  replaced_by: string | null;
  created_by: { id: string; full_name: string } | null;
  created_at: Date;
}

/** Every published price of the Operator with its state (from its rows and `replaced_at`). */
const PLANS_SQL = `SELECT * FROM (
  SELECT p.id::text AS id, p.version_no, p.site_id::text AS site_id, s.site_name, s.site_code,
    p.region_id::text AS region_id, r.name AS region_name, p.periods,
    CASE WHEN p.site_id IS NOT NULL THEN 'site' WHEN p.region_id IS NOT NULL THEN 'region'
         ELSE 'default' END AS scope,
    p.created_at, p.replaced_at, p.replaced_by::text AS replaced_by,
    (SELECT json_build_object('id',u.id::text,'full_name',u.full_name) FROM users u WHERE u.id=p.created_by) AS created_by,
    to_char(p.effective_from,'YYYY-MM-DD') AS effective_from,
    to_char(g.effective_to,'YYYY-MM-DD') AS effective_to,
    p.effective_from AS start_day,
    CASE WHEN p.replaced_at IS NOT NULL THEN p.effective_from ELSE g.effective_to END AS last_day,
    CASE WHEN p.replaced_at IS NOT NULL THEN 'replaced'
         WHEN p.effective_from > ${TODAY_SQL} THEN 'upcoming'
         WHEN g.effective_to IS NULL OR g.effective_to >= ${TODAY_SQL} THEN 'in_use'
         ELSE 'ended' END AS state,
    p.operator_id
  FROM tariff_versions p
  LEFT JOIN sites s ON s.id=p.site_id
  LEFT JOIN regions r ON r.id=p.region_id
  LEFT JOIN LATERAL (
    SELECT x.effective_to FROM tariff_periods x WHERE x.tariff_version_id=p.id LIMIT 1
  ) g ON true
  WHERE p.status <> 'draft'
) v`;

/**
 * SQL: the plans an Operator account (`$n` = its site) may see: its site's, its site's region's and
 * the default (QA-29, T253). `$n` NULL (Admin) = all.
 */
const visibleTo = (
  n: string,
) => `(${n}::bigint IS NULL OR v.scope='default' OR v.site_id::bigint=${n}
    OR v.region_id::bigint=(SELECT vs.region_id FROM sites vs WHERE vs.id=${n}::bigint))`;

function summary(r: PlanRow) {
  const prices = r.periods.map((p) => p.price_per_kwh_vnd);
  return {
    id: r.id,
    version_no: r.version_no,
    scope: r.scope,
    site_id: r.site_id,
    site_name: r.site_name,
    site_code: r.site_code,
    region_id: r.region_id,
    region_name: r.region_name,
    state: r.state,
    effective_from: r.effective_from,
    effective_to: r.state === 'replaced' ? null : r.effective_to,
    band_count: r.periods.length,
    min_price_vnd: Math.min(...prices),
    max_price_vnd: Math.max(...prices),
    created_by: r.created_by,
    created_at: r.created_at.toISOString(),
    replaced_at: r.replaced_at ? r.replaced_at.toISOString() : null,
    replaced_by: r.replaced_by,
  };
}

async function detail(client: Querier, caller: PlanCaller, id: string) {
  const row = (
    await client.query<PlanRow>(
      `${PLANS_SQL} WHERE v.id=$1 AND v.operator_id=$2 AND ${visibleTo('$3')}`,
      [id, caller.operatorId, caller.ownSite],
    )
  ).rows[0];
  // An Operator account sees its own site's prices, its region's and the default ones, nothing else.
  if (!row) throw new AuthError(404, 'not_found');
  const fee = await loadVersionIdleFee(client, id);
  return {
    ...summary(row),
    periods: withDays(row.periods),
    idle_fee: {
      grace_min: fee.schedule.graceMin,
      cap_vnd: fee.schedule.capVnd,
      on_ac: fee.onAc,
      steps: fee.schedule.steps.map((x) => ({
        from_minute: x.fromMinute,
        to_minute: x.toMinute,
        vnd_per_minute: x.vndPerMinute,
      })),
    },
  };
}

async function listPlans(db: Db, caller: PlanCaller, query: URLSearchParams) {
  onlyKeys(query, ['scope', 'site_id', 'state', 'from', 'to', 'page', 'page_size']);
  const scope = query.get('scope');
  const siteId = query.get('site_id');
  const state = query.get('state');
  const from = query.get('from');
  const to = query.get('to');
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (scope !== null && scope !== 'default' && scope !== 'site' && scope !== 'region') ||
    (siteId !== null && !ID_RE.test(siteId)) ||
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
  // `from` / `to`: the price was (or will be) in force on a day of the range; a replaced price
  // counts on its start day only.
  const where = ` WHERE v.operator_id=$1
    AND ${visibleTo('$2')}
    AND ($3::text IS NULL OR v.scope=$3)
    AND ($4::bigint IS NULL OR v.site_id::bigint=$4)
    AND ($5::text IS NULL OR v.state=$5)
    AND ($7::date IS NULL OR v.start_day <= $7::date)
    AND ($6::date IS NULL OR v.last_day IS NULL OR v.last_day >= $6::date)`;
  const params = [caller.operatorId, caller.ownSite, scope, siteId, state, from, to];
  const [count, rows] = await Promise.all([
    db.$client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM (${PLANS_SQL}${where}) c`,
      params,
    ),
    db.$client.query<PlanRow>(
      `${PLANS_SQL}${where}
       ORDER BY v.start_day DESC, v.id::bigint DESC
       LIMIT $8 OFFSET $9`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
  ]);
  return {
    items: rows.rows.map(summary),
    total: Number(count.rows[0]!.n),
    page,
    page_size: pageSize,
  };
}

/** The price whose rows price today in one scope (null = none). */
async function planInForce(client: Querier, operatorId: string, scope: PlanScope) {
  const r = await client.query<{ plan_id: string | null }>(
    `SELECT tariff_version_id::text AS plan_id FROM tariff_periods
     WHERE operator_id=$1 AND ${sameScope('$2', '$3')}
       AND effective_from <= ${TODAY_SQL} AND (effective_to IS NULL OR effective_to >= ${TODAY_SQL})
     LIMIT 1`,
    [operatorId, scope.siteId, scope.regionId],
  );
  return r.rows[0]?.plan_id ?? null;
}

async function upcomingPlans(client: Querier, caller: PlanCaller, scope: PlanScope) {
  const r = await client.query<PlanRow>(
    `${PLANS_SQL} WHERE v.operator_id=$1 AND v.site_id IS NOT DISTINCT FROM $2::text
       AND v.region_id IS NOT DISTINCT FROM $3::text AND v.state='upcoming' ORDER BY v.start_day`,
    [caller.operatorId, scope.siteId, scope.regionId],
  );
  return r.rows.map(summary);
}

/** In force today and upcoming, for one scope. */
async function scopeBoard(client: Querier, caller: PlanCaller, scope: PlanScope) {
  const current = await planInForce(client, caller.operatorId, scope);
  return {
    current: current ? await detail(client, caller, current) : null,
    upcoming: await upcomingPlans(client, caller, scope),
  };
}

/**
 * What prices a site today (`source` site | region | operator, like `tariffScope`): the site's own
 * price, its region's and the default the Admin set, for the Operator's board and the station page.
 * Without `site_id` (Admin) only the default; with `regionId` (use-default of a region) that region
 * and the default.
 */
async function board(
  client: Querier,
  caller: PlanCaller,
  siteId: string | null,
  regionId: string | null = null,
) {
  const def = await scopeBoard(client, caller, DEFAULT_SCOPE);
  const region = siteId ? await regionOf(client, siteId) : regionId;
  const reg = region ? await scopeBoard(client, caller, { siteId: null, regionId: region }) : null;
  if (siteId === null && reg === null)
    return { site: null, region: null, default: def, source: null };
  const site = siteId ? await scopeBoard(client, caller, { siteId, regionId: null }) : null;
  return {
    site,
    region: reg,
    default: def,
    source: site?.current
      ? ('site' as const)
      : reg?.current
        ? ('region' as const)
        : def.current
          ? ('operator' as const)
          : null,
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

// ---- Creating prices -----------------------------------------------------------------------

async function createPlan(db: Db, caller: PlanCaller, body: Record<string, unknown>) {
  const keys = ['site_id', 'region_id', 'effective_from', 'periods', 'idle_fee'];
  if (Object.keys(body).some((k) => !keys.includes(k))) invalid();
  // T253: regions and the idle fee are the Admin's.
  if (caller.ownSite !== null && ('region_id' in body || 'idle_fee' in body))
    throw new AuthError(403, 'forbidden');
  const from = body['effective_from'];
  if (typeof from !== 'string' || !validDate(from)) invalid();
  const periods = parsePeriods(body['periods']);
  const idleFee =
    body['idle_fee'] === undefined || body['idle_fee'] === null
      ? undefined
      : parseIdleFee(body['idle_fee']);
  return chargeTransaction(db, async (client) => {
    const scope = await writeScope(client, caller, body);
    const id = await createSchedule(
      client,
      caller.operatorId,
      scope,
      from,
      periods,
      caller.userId,
      idleFee,
    );
    return detail(client, caller, id);
  });
}

/**
 * A site (or, Admin, a region) stops using its own price from `effective_from` (≥ tomorrow) and
 * falls back like billing does (`tariffScope`): a site to its region's price, else the default; a
 * region to the default. Its own price starting that day is replaced, the one open that day ends the
 * day before; later own prices stay. Needs a price to fall back to that day (409 no_default_tariff).
 * Answers the board of the site, or of the region (`site` null).
 */
async function useDefault(db: Db, caller: PlanCaller, body: Record<string, unknown>) {
  if (Object.keys(body).some((k) => !['site_id', 'region_id', 'effective_from'].includes(k)))
    invalid();
  if (caller.ownSite !== null && 'region_id' in body) throw new AuthError(403, 'forbidden');
  const from = body['effective_from'];
  if (typeof from !== 'string' || !validDate(from)) invalid();
  if (caller.ownSite === null && body['site_id'] == null && body['region_id'] == null) invalid();
  return chargeTransaction(db, async (client) => {
    const scope = await writeScope(client, caller, body);
    await client.query('SELECT id FROM operators WHERE id=$1 FOR UPDATE', [caller.operatorId]);
    if (from <= (await today(client))) throw new AuthError(400, 'effective_from_in_past');
    const region = scope.siteId ? await regionOf(client, scope.siteId) : null;
    const fallback = await client.query(
      `SELECT 1 FROM tariff_periods WHERE operator_id=$1 AND site_id IS NULL
         AND (region_id IS NULL OR region_id=$3::bigint)
         AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date) LIMIT 1`,
      [caller.operatorId, from, region],
    );
    if (!fallback.rowCount) throw new AuthError(409, 'no_default_tariff');
    await replaceSameDay(client, caller.operatorId, scope, from, null);
    await endBefore(client, caller.operatorId, scope, from);
    return board(client, caller, scope.siteId, scope.regionId);
  });
}

// ---- Routes --------------------------------------------------------------------------------

export type PlanRoute =
  | { kind: 'plans'; methods: readonly string[] }
  | { kind: 'plan-board'; methods: readonly string[] }
  | { kind: 'use-default'; methods: readonly string[] }
  | { kind: 'plan'; id: string; methods: readonly string[] };

/** `rest` = /tariff-plans[/…]; null when it is not a plan route. */
export function matchPlanRoute(rest: string): PlanRoute | null {
  if (rest === '/tariff-plans') return { kind: 'plans', methods: ['GET', 'POST'] };
  if (rest === '/tariff-plans/current') return { kind: 'plan-board', methods: ['GET'] };
  if (rest === '/tariff-plans/use-default') return { kind: 'use-default', methods: ['POST'] };
  const m = /^\/tariff-plans\/([^/]+)$/.exec(rest);
  if (!m) return null;
  if (!ID_RE.test(m[1]!)) throw new AuthError(404, 'not_found');
  return { kind: 'plan', id: m[1]!, methods: ['GET'] };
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
  return { status: 200, body: await detail(db.$client, caller, route.id) };
}
