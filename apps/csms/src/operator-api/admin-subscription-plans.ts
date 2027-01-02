/**
 * T259 (FR-27, BR-P72, ADR-0037) — gói thành viên phía Admin, dưới /api/admin/v1 (Operator gọi → 403 ở
 * RolesGuard):
 *   GET    /subscription-plans?status=&plan_code=&page=&page_size=   mọi phiên bản, mới sửa trước
 *   POST   /subscription-plans                    → 201, nháp
 *   GET    /subscription-plans/{id}
 *   PUT    /subscription-plans/{id}               sửa nháp, gửi đủ mọi trường
 *   DELETE /subscription-plans/{id}               → 204, xoá nháp
 *   POST   /subscription-plans/{id}/publish       mở bán, bản cũ cùng mã tự ngưng
 *   POST   /subscription-plans/{id}/retire        ngưng bán
 *   GET    /subscription-stats?from=&to=          số liệu theo ngày VN
 * Tầng này chỉ kiểm input; nghiệp vụ ở `subscriptions/subscription-plans.ts`.
 */
import { parseDayRange } from '../billing/ledger-filter.js';
import type { Db } from '../db/db.module.js';
import { PlanRejected, type PlanRejectCode } from '../subscriptions/subscription-errors.js';
import {
  createDraft,
  deleteDraft,
  getPlan,
  listPlans,
  PLAN_STATUSES,
  publishPlan,
  retirePlan,
  subscriptionStats,
  updateDraft,
  type NewPlanInput,
  type PlanInput,
  type PlanStatus,
} from '../subscriptions/subscription-plans.js';
import { AuthError } from '../users/auth.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';
import { ID_RE, invalid, onlyKeys } from './tariff-plans.js';

const CODE_RE = /^[A-Z0-9-]{3,30}$/;
const EDIT_KEYS = ['name', 'description', 'price_vnd', 'energy_discount_pct', 'extra_grace_min'];
const BANDS = ['off_peak', 'normal', 'peak'];

function exactKeys(v: unknown, keys: string[]): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) invalid();
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== keys.length || keys.some((k) => !Object.hasOwn(o, k))) invalid();
  return o;
}

function int(v: unknown, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) invalid();
  return v as number;
}

/** Đã trim; đếm theo ký tự Unicode như `char_length` của Postgres, không nhận ký tự điều khiển. */
function label(v: unknown, max: number): string {
  if (typeof v !== 'string') invalid();
  const s = (v as string).trim();
  // eslint-disable-next-line no-control-regex
  if (!s || [...s].length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) invalid();
  return s;
}

function planInput(o: Record<string, unknown>): PlanInput {
  const pct = exactKeys(o['energy_discount_pct'], BANDS);
  const input: PlanInput = {
    name: label(o['name'], 80),
    description: o['description'] === null ? null : label(o['description'], 300),
    price_vnd: int(o['price_vnd'], 1000, 5_000_000),
    energy_discount_pct: {
      off_peak: int(pct['off_peak'], 0, 50),
      normal: int(pct['normal'], 0, 50),
      peak: int(pct['peak'], 0, 50),
    },
    extra_grace_min: int(o['extra_grace_min'], 0, 120),
  };
  const d = input.energy_discount_pct;
  if (d.off_peak + d.normal + d.peak + input.extra_grace_min === 0) invalid();
  return input;
}

function newPlanInput(raw: unknown): NewPlanInput {
  const o = exactKeys(raw, ['plan_code', 'billing_period', ...EDIT_KEYS]);
  const code = o['plan_code'];
  const period = o['billing_period'];
  if (typeof code !== 'string' || !CODE_RE.test(code)) invalid();
  if (period !== 'monthly' && period !== 'annual') invalid();
  return {
    ...planInput(o),
    plan_code: code as string,
    billing_period: period as 'monthly' | 'annual',
  };
}

async function list(db: Db, query: URLSearchParams) {
  onlyKeys(query, ['status', 'plan_code', 'page', 'page_size']);
  const status = query.get('status');
  const planCode = query.get('plan_code');
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    (status !== null && !(PLAN_STATUSES as readonly string[]).includes(status)) ||
    (planCode !== null && !CODE_RE.test(planCode)) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    invalid();
  return listPlans(db, { status: status as PlanStatus | null, planCode, page, pageSize });
}

async function stats(db: Db, query: URLSearchParams) {
  onlyKeys(query, ['from', 'to']);
  const from = query.get('from');
  const to = query.get('to');
  // Ngày sai, ngược, hay quá 366 ngày đều là invalid_input (hợp đồng T259 không có invalid_period).
  if (from === null || to === null || !parseDayRange(from, to).ok) invalid();
  return subscriptionStats(db, { from: from as string, to: to as string });
}

const DETAIL: Record<PlanRejectCode, string> = {
  not_found: 'Không có gói này',
  subscription_plan_immutable:
    'Gói đã mở bán hoặc ngưng bán, không sửa được; hãy tạo phiên bản mới',
  plan_not_published: 'Gói không đang bán',
  plan_draft_exists: 'Mã gói này đã có một bản nháp',
  plan_period_mismatch: 'Phiên bản mới phải cùng kỳ thanh toán với bản cũ',
};

export type SubscriptionPlanRoute =
  | { kind: 'list'; methods: readonly string[] }
  | { kind: 'stats'; methods: readonly string[] }
  | { kind: 'plan'; id: string; methods: readonly string[] }
  | { kind: 'publish'; id: string; methods: readonly string[] }
  | { kind: 'retire'; id: string; methods: readonly string[] };

/** `rest` = đường dẫn sau /api/admin/v1; null khi không phải route gói thành viên. */
export function matchSubscriptionPlanRoute(rest: string): SubscriptionPlanRoute | null {
  if (rest === '/subscription-plans') return { kind: 'list', methods: ['GET', 'POST'] };
  if (rest === '/subscription-stats') return { kind: 'stats', methods: ['GET'] };
  const m = /^\/subscription-plans\/([^/]+)(?:\/(publish|retire))?$/.exec(rest);
  if (!m) return null;
  if (!ID_RE.test(m[1]!) || !Number.isSafeInteger(Number(m[1])))
    throw new AuthError(404, 'not_found');
  return m[2]
    ? { kind: m[2] as 'publish' | 'retire', id: m[1]!, methods: ['POST'] }
    : { kind: 'plan', id: m[1]!, methods: ['GET', 'PUT', 'DELETE'] };
}

export async function runSubscriptionPlanRoute(
  db: Db,
  userId: string,
  route: SubscriptionPlanRoute,
  method: string,
  query: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
): Promise<{ status: number; body?: unknown }> {
  try {
    if (route.kind === 'stats') return { status: 200, body: await stats(db, query) };
    if (route.kind === 'list' && method === 'GET')
      return { status: 200, body: await list(db, query) };
    onlyKeys(query, []);
    if (route.kind === 'list')
      return { status: 201, body: await createDraft(db, userId, newPlanInput(await readBody())) };
    if (route.kind === 'publish')
      return { status: 200, body: await publishPlan(db, userId, route.id) };
    if (route.kind === 'retire') return { status: 200, body: await retirePlan(db, route.id) };
    if (method === 'GET') return { status: 200, body: await getPlan(db.$client, route.id) };
    if (method === 'PUT') {
      const input = planInput(exactKeys(await readBody(), EDIT_KEYS));
      return { status: 200, body: await updateDraft(db, route.id, input) };
    }
    await deleteDraft(db, route.id);
    return { status: 204 };
  } catch (error) {
    if (!(error instanceof PlanRejected)) throw error;
    return {
      status: error.code === 'not_found' ? 404 : 409,
      body: { error: error.code, detail: DETAIL[error.code] },
    };
  }
}
