/**
 * T228 (A5) — Admin customer page, behind RolesGuard `admin`, under /api/admin/v1:
 *   GET /users/{id}/credit-transactions  → the driver's credit ledger (reuses `creditTransactions`)
 *   GET /users/{id}/top-ups              → top-ups with refund and e-invoice status
 *   GET /users/{id}/refunds              → refunds + credit adjustments in one list (`type`)
 *   GET /users/{id}/loyalty              → points summary + history (reuses `LoyaltyService`)
 *   GET /users/{id}/rfid-cards           → the driver's cards (reuses the RFID list of WP3/T146)
 *   GET /users/{id}/vehicles             → vehicles, removed ones included (`removed`, `removed_at`)
 *   GET /users/{id}/status-events        → account status history (T228), any role
 * The first six are for drivers only: unknown id, or a staff / admin account → 404 `not_found`.
 * Query: `page` (1–10000), `page_size` (1–100, default 50), each at most once; anything else → 400.
 * T233b: `credit-transactions` also takes `transaction_type`, `from`, `to` (VN dates, same rules as
 * `GET /billing/ledger` and the Driver API: `billing/ledger-filter.ts`).
 * Every list is `{items,total,page,page_size}`, newest first. The driver's sessions are
 * `GET /admin/v1/sessions?driver_id=` (T222), not here.
 */
import { LoyaltyLedgerCorrupt } from '../billing/billing-errors.js';
import type { LoyaltyService } from '../billing/loyalty.service.js';
import { parseCreditTransactionFilter } from '../billing/ledger-filter.js';
import { listTopUps } from '../billing/payments.query.js';
import { isDatabaseId } from '../db/database-id.js';
import type { Db } from '../db/db.module.js';
import { creditTransactions } from '../driver/driver-credit.js';
import { loyaltyEntryJson, loyaltySummaryJson, readSnapshot } from '../driver/loyalty.http.js';
import { VEHICLE_JSON } from '../driver/vehicles.http.js';
import { AuthError } from '../users/auth.js';
import { maskEmail, maskName, maskPlate } from '../users/pii-mask.js';
import { runRfidRoute } from './admin-rfid-cards.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

const VIEWS = [
  'credit-transactions',
  'top-ups',
  'refunds',
  'loyalty',
  'rfid-cards',
  'vehicles',
  'status-events',
] as const;
export type CustomerView = (typeof VIEWS)[number];

export interface CustomerRoute {
  view: CustomerView;
  userId: string;
  page: number;
  pageSize: number;
  /** `credit-transactions` only: the validated ledger filter keys, as given. */
  filter?: Record<string, string>;
}

const PATH = /^\/users\/([1-9][0-9]{0,18})\/([a-z-]+)$/;
const KEYS = ['page', 'page_size'];
const LEDGER_KEYS = ['transaction_type', 'from', 'to'];

/** `rest` = path after /api/admin/v1; null if it is another route. Checks the query (400). */
export function matchCustomerRoute(rest: string, query: URLSearchParams): CustomerRoute | null {
  const m = PATH.exec(rest);
  if (!m || !(VIEWS as readonly string[]).includes(m[2]!)) return null;
  if (!isDatabaseId(m[1])) throw new AuthError(404, 'not_found');
  const keys = [...query.keys()];
  const allowed = m[2] === 'credit-transactions' ? [...KEYS, ...LEDGER_KEYS] : KEYS;
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    keys.some((k) => !allowed.includes(k)) ||
    new Set(keys).size !== keys.length ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  const route: CustomerRoute = { view: m[2] as CustomerView, userId: m[1]!, page, pageSize };
  if (m[2] === 'credit-transactions') {
    const parsed = parseCreditTransactionFilter(query);
    if (!parsed.ok) throw new AuthError(400, parsed.code);
    route.filter = Object.fromEntries(
      LEDGER_KEYS.flatMap((k) => (query.has(k) ? [[k, query.get(k)!]] : [])),
    );
  }
  return route;
}

interface Reply {
  status: number;
  body: unknown;
}

const iso = (v: Date | null) => (v === null ? null : v.toISOString());
const page = <T>(r: CustomerRoute, items: T[], total: number) => ({
  items,
  total,
  page: r.page,
  page_size: r.pageSize,
});
/** `count(*) OVER()` is 0 rows past the last page: count again so `total` stays right. */
async function total(db: Db, rows: { total: string }[], countSql: string, id: string) {
  if (rows.length) return Number(rows[0]!.total);
  return Number((await db.$client.query<{ n: string }>(countSql, [id])).rows[0]!.n);
}

export async function runCustomerRoute(
  db: Db,
  r: CustomerRoute,
  loyalty: LoyaltyService | undefined,
): Promise<Reply> {
  const user = (
    await db.$client.query<{ role: string }>('SELECT role::text AS role FROM users WHERE id=$1', [
      r.userId,
    ])
  ).rows[0];
  if (!user || (r.view !== 'status-events' && user.role !== 'driver'))
    throw new AuthError(404, 'not_found');
  switch (r.view) {
    case 'credit-transactions':
      return {
        status: 200,
        body: await creditTransactions(
          db,
          r.userId,
          new URLSearchParams({
            ...r.filter,
            page: String(r.page),
            page_size: String(r.pageSize),
          }),
        ),
      };
    case 'rfid-cards':
      return runRfidRoute(
        db,
        null,
        'GET',
        new URLSearchParams({
          driver_id: r.userId,
          page: String(r.page),
          page_size: String(r.pageSize),
        }),
      );
    case 'loyalty':
      return loyaltyView(db, r, loyalty);
    case 'top-ups':
      return { status: 200, body: await topUps(db, r) };
    case 'refunds':
      return { status: 200, body: await refunds(db, r) };
    case 'vehicles':
      return { status: 200, body: await vehicles(db, r) };
    case 'status-events':
      return { status: 200, body: await statusEvents(db, r) };
  }
}

async function loyaltyView(db: Db, r: CustomerRoute, loyalty?: LoyaltyService): Promise<Reply> {
  if (!loyalty) return { status: 503, body: { error: 'loyalty_unavailable', detail: 'loyalty' } };
  try {
    const { summary, history } = await readSnapshot(db, async (c) => ({
      summary: await loyalty.summary(c, r.userId),
      history: await loyalty.history(c, r.userId, r.page, r.pageSize),
    }));
    return {
      status: 200,
      body: {
        summary: loyaltySummaryJson(summary),
        ...page(r, history.items.map(loyaltyEntryJson), history.total),
      },
    };
  } catch (error) {
    if (!(error instanceof LoyaltyLedgerCorrupt)) throw error;
    return { status: 500, body: { error: 'internal_error', detail: 'loyalty_ledger_corrupt' } };
  }
}

/** Top-ups of the driver's wallet, with the `top_up` refund and the e-invoice (one per top-up). */
/** T233: same query as the "Giao dịch thanh toán" screen (`billing/payments.query.ts`), one driver. */
function topUps(db: Db, r: CustomerRoute) {
  return listTopUps(db, { driverId: r.userId, page: r.page, pageSize: r.pageSize });
}

/**
 * Refunds (of the wallet's top-ups) and credit adjustments (`adjustment_reason` set: manual,
 * closure_*, session_correction) in ONE list: UNION ALL then ORDER / LIMIT, so pages stay right.
 * T233: a `manual` row takes its note / creator from `credit_adjustments` (the ledger row cannot
 * carry them, CHECK of 0038).
 */
async function refunds(db: Db, r: CustomerRoute) {
  const union = `SELECT 'refund' AS type, f.id, f.kind::text AS reason, f.amount_vnd,
      f.status::text AS status, f.top_up_id, NULL::bigint AS session_id,
      f.failure_reason AS note, f.requested_by AS created_by, f.created_at
    FROM refunds f JOIN top_ups t ON t.id = f.top_up_id
    JOIN credit_accounts a ON a.id = t.credit_account_id WHERE a.driver_id = $1
    UNION ALL
    SELECT 'adjustment', c.id, c.adjustment_reason::text, c.amount_vnd, NULL, c.top_up_id,
      c.session_id, COALESCE(c.note, ca.note), COALESCE(c.created_by_user_id, ca.created_by),
      c.created_at
    FROM credit_transactions c JOIN credit_accounts a ON a.id = c.credit_account_id
    LEFT JOIN credit_adjustments ca ON ca.credit_transaction_id = c.id
    WHERE a.driver_id = $1 AND c.adjustment_reason IS NOT NULL`;
  const rows = (
    await db.$client.query(
      `SELECT x.type, x.id::text AS id, x.reason, x.amount_vnd::text AS amount_vnd, x.status,
         x.top_up_id::text AS top_up_id, x.session_id::text AS session_id, x.note,
         x.created_by::text AS created_by, x.created_at, count(*) OVER()::text AS total
       FROM (${union}) x ORDER BY x.created_at DESC, x.type, x.id DESC LIMIT $2 OFFSET $3`,
      [r.userId, r.pageSize, (r.page - 1) * r.pageSize],
    )
  ).rows;
  const items = rows.map((x) => ({
    type: x.type as 'refund' | 'adjustment',
    id: x.id as string,
    reason: x.reason as string,
    amount_vnd: Number(x.amount_vnd),
    status: (x.status as string | null) ?? null,
    top_up_id: (x.top_up_id as string | null) ?? null,
    session_id: (x.session_id as string | null) ?? null,
    note: (x.note as string | null) ?? null,
    created_by: (x.created_by as string | null) ?? null,
    created_at: iso(x.created_at),
  }));
  return page(
    r,
    items,
    await total(db, rows, `SELECT count(*)::text AS n FROM (${union}) x`, r.userId),
  );
}

/** All vehicles of the driver, removed ones included (the app's `/me` hides them). */
async function vehicles(db: Db, r: CustomerRoute) {
  const from = `FROM vehicles v JOIN vehicle_models m ON m.id = v.vehicle_model_id
    WHERE v.driver_id = $1`;
  const rows = (
    await db.$client.query<{ vehicle: Record<string, unknown>; total: string }>(
      `SELECT ${VEHICLE_JSON} || jsonb_build_object('vehicle_model_id', m.id::text, 'removed', v.removed_at IS NOT NULL,
           'removed_at', v.removed_at, 'created_at', v.created_at) AS vehicle,
         count(*) OVER()::text AS total
       ${from} ORDER BY v.id DESC LIMIT $2 OFFSET $3`,
      [r.userId, r.pageSize, (r.page - 1) * r.pageSize],
    )
  ).rows;
  const items = rows.map((x) => ({
    ...x.vehicle,
    plate_number: maskPlate(x.vehicle['plate_number'] as string), // T236
    removed_at: x.vehicle['removed_at']
      ? new Date(String(x.vehicle['removed_at'])).toISOString()
      : null,
    created_at: new Date(String(x.vehicle['created_at'])).toISOString(),
  }));
  return page(r, items, await total(db, rows, `SELECT count(*)::text AS n ${from}`, r.userId));
}

async function statusEvents(db: Db, r: CustomerRoute) {
  const rows = (
    await db.$client.query(
      `SELECT e.id::text AS id, e.event::text AS event, e.from_status::text AS from_status,
         e.to_status::text AS to_status, e.reason, e.created_at, u.id::text AS actor_id,
         u.email AS actor_email, u.full_name AS actor_full_name, u.role::text AS actor_role,
         count(*) OVER()::text AS total
       FROM user_status_events e JOIN users u ON u.id = e.actor_user_id
       WHERE e.user_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT $2 OFFSET $3`,
      [r.userId, r.pageSize, (r.page - 1) * r.pageSize],
    )
  ).rows;
  const items = rows.map((x) => ({
    id: x.id as string,
    event: x.event as string,
    from_status: x.from_status as string,
    to_status: x.to_status as string,
    reason: x.reason as string,
    // T236: staff / admin actors stay readable; a driver acting on their own account is masked.
    actor:
      x.actor_role === 'driver'
        ? {
            id: x.actor_id as string,
            email: maskEmail(x.actor_email as string),
            full_name: maskName(x.actor_full_name as string),
          }
        : {
            id: x.actor_id as string,
            email: x.actor_email as string,
            full_name: x.actor_full_name as string,
          },
    created_at: iso(x.created_at),
  }));
  return page(
    r,
    items,
    await total(
      db,
      rows,
      'SELECT count(*)::text AS n FROM user_status_events WHERE user_id = $1',
      r.userId,
    ),
  );
}
