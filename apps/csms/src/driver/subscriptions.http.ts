/**
 * T259 — route gói thành viên của app tài xế (`docs/api/driver-api.openapi.yaml`, 0.42.0). Hàm thuần theo
 * mẫu `top-ups.http.ts` / `loyalty.http.ts`; luật nghiệp vụ nằm trong `SubscriptionService`.
 *
 *   GET  /subscription-plans             gói đang bán
 *   GET  /subscriptions/current          gói của tôi
 *   POST /subscriptions                  mua (Idempotency-Key)
 *   POST /subscriptions/current/switch   đổi tháng sang năm (Idempotency-Key)
 *   POST /subscriptions/current/cancel   huỷ, hiệu lực cuối kỳ (không body)
 *   GET  /subscriptions/receipts         biên nhận, phân trang
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  SubscriptionRejected,
  type SubscriptionRejectCode,
} from '../subscriptions/subscription-errors.js';
import type { SubscriptionService } from '../subscriptions/subscription.service.js';
import { optionalJsonBody } from './account-closure.http.js';
import { headerKey, safeId } from './charges.http.js';
import { DriverApiError } from './driver-auth.js';
import { onlyQuery, pageParam } from './loyalty.http.js';

const BASE = '/api/driver/v1';
const ROUTES = {
  [`${BASE}/subscription-plans`]: 'GET',
  [`${BASE}/subscriptions/current`]: 'GET',
  [`${BASE}/subscriptions/receipts`]: 'GET',
  [`${BASE}/subscriptions`]: 'POST',
  [`${BASE}/subscriptions/current/switch`]: 'POST',
  [`${BASE}/subscriptions/current/cancel`]: 'POST',
} as const;

export function isSubscriptionPath(path: string): boolean {
  return (
    path === `${BASE}/subscription-plans` ||
    path === `${BASE}/subscriptions` ||
    path.startsWith(`${BASE}/subscriptions/`)
  );
}

/** Method của một đường dẫn (cho preflight CORS); null nếu không khớp route. */
export function subscriptionRouteMethod(path: string): 'GET' | 'POST' | null {
  return Object.hasOwn(ROUTES, path) ? ROUTES[path as keyof typeof ROUTES]! : null;
}

const ERRORS: Record<SubscriptionRejectCode, [number, string]> = {
  insufficient_credit: [422, 'Số dư khả dụng không đủ để trả phí gói'],
  subscription_exists: [409, 'Bạn đang có gói còn hiệu lực'],
  annual_term_active: [409, 'Đang dùng gói năm, chưa đổi gói được'],
  switch_not_allowed: [409, 'Chỉ đổi được sang gói năm'],
  idempotency_conflict: [409, 'Idempotency-Key này đã dùng cho một yêu cầu khác'],
  account_closed: [409, 'Tài khoản đã đóng'],
  account_locked: [403, 'Tài khoản đang bị khoá'],
  plan_not_available: [404, 'Gói không có hoặc không còn bán'],
  subscription_not_found: [404, 'Bạn không có gói nào đang dùng'],
};
const RFID_DETAIL =
  'Còn phiên sạc bằng thẻ RFID chưa quyết toán, thử lại sau khi phiên được tính tiền';

function errorReply(e: SubscriptionRejected): { status: number; body: unknown } {
  const [status, detail] = ERRORS[e.code];
  return {
    status,
    body: {
      error: e.code,
      detail: e.funds?.rfidUnresolved && e.funds.missingVnd === 0 ? RFID_DETAIL : detail,
      ...(e.funds && { missing_vnd: e.funds.missingVnd }),
    },
  };
}

function planId(body: Record<string, unknown>): number {
  const raw = body['plan_id'];
  if (Object.keys(body).length !== 1 || typeof raw !== 'string' || !/^[1-9][0-9]{0,18}$/.test(raw))
    throw new DriverApiError(400, 'invalid_input');
  const id = Number(raw);
  if (!Number.isSafeInteger(id)) throw new SubscriptionRejected('plan_not_available');
  return id;
}

export interface SubscriptionRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  path: string;
  q: URLSearchParams;
  driverId: string;
  /** Không có (server dựng không kèm module) → 503 subscriptions_unavailable. */
  subscriptions?: SubscriptionService;
  readJson: () => Promise<Record<string, unknown>>;
}

export async function handleSubscriptionRoute(
  ctx: SubscriptionRouteContext,
): Promise<{ status: number; body: unknown }> {
  const method = subscriptionRouteMethod(ctx.path);
  if (!method) throw new DriverApiError(404, 'not_found');
  if (ctx.req.method !== method) {
    ctx.res.setHeader('Allow', `${method}, OPTIONS`);
    throw new DriverApiError(405, 'method_not_allowed');
  }
  const route = ctx.path.slice(BASE.length);
  onlyQuery(ctx.q, route === '/subscriptions/receipts' ? ['page', 'page_size'] : []);
  const service = ctx.subscriptions;
  if (!service) throw new DriverApiError(503, 'subscriptions_unavailable');
  const driver = safeId(ctx.driverId);
  try {
    switch (route) {
      case '/subscription-plans':
        return { status: 200, body: await service.plans() };
      case '/subscriptions/current':
        return { status: 200, body: await service.current(driver) };
      case '/subscriptions/receipts':
        return {
          status: 200,
          body: await service.receipts(
            driver,
            pageParam(ctx.q, 'page', 1, 100000),
            pageParam(ctx.q, 'page_size', 20, 100),
          ),
        };
      case '/subscriptions/current/cancel': {
        if (Object.keys(await optionalJsonBody(ctx)).length)
          throw new DriverApiError(400, 'invalid_input');
        return { status: 200, body: await service.cancel(driver) };
      }
      default: {
        // Hợp đồng: 8–64 ký tự (`headerKey` nhận tới 100; cột DB có CHECK 64).
        const key = headerKey(ctx.req);
        if (key.length > 64) throw new DriverApiError(400, 'invalid_idempotency_key');
        const plan = planId(await ctx.readJson());
        const r =
          route === '/subscriptions'
            ? await service.purchase(driver, key, plan)
            : await service.switchToAnnual(driver, key, plan);
        return { status: r.created ? 201 : 200, body: r.body };
      }
    }
  } catch (error) {
    if (error instanceof SubscriptionRejected) return errorReply(error);
    throw error;
  }
}
