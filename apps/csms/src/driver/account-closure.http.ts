/**
 * T162 — tài xế tự đóng tài khoản (UC-ACC-02, SRS màn 13; WF-02 D6, `docs/api/driver-api.openapi.yaml`).
 * Hàm thuần theo mẫu `loyalty.http.ts`, gọi sau `authenticateDriver` (Bearer như các route `/me/*`).
 *
 * - `GET  /me/account/close-preview` → 200 số liệu hai phương án (hoàn / từ bỏ) + `blockers[]`.
 * - `POST /me/account/close` body `{waive_balance?: boolean}` (body rỗng = `{}`) → 200 kết quả;
 *   còn lý do chặn → 409 `account_closure_blocked` + `blockers[]` (cùng shape với preview).
 *
 * Sau khi đóng, mọi request mang token cũ bị `authenticateDriver` chặn 401 `unauthorized` (`ver` cũ;
 * token không có `ver` → 403 `forbidden`). "Gọi lại → 200
 * kết quả cũ" chỉ xảy ra với request đã qua xác thực trước khi lệnh đóng đầu commit (chờ khoá ví).
 * JSON snake_case, id dạng chuỗi (DRIVER-API-HOP-DONG §8).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ClosureBlocker } from '../billing/account-closure.js';
import type {
  AccountClosureService,
  ClosurePreview,
  ClosureResult,
} from '../billing/account-closure.service.js';
import { AccountAlreadyClosed, ClosureNotAllowed } from '../billing/billing-errors.js';
import { DriverApiError } from './driver-auth.js';

const BASE = '/api/driver/v1/me/account';
export const CLOSE_PREVIEW_PATH = `${BASE}/close-preview`;
export const CLOSE_PATH = `${BASE}/close`;
const CLOSE_FIELDS = ['waive_balance'];
const BODY_LIMIT = 16 * 1024;

const DETAIL =
  'Chưa đóng được tài khoản: còn số dư âm, top-up đang mở, phiên sạc chưa tất toán, yêu cầu hoàn tiền chưa xong hoặc thẻ RFID đang giữ tiền';

export function isAccountClosurePath(path: string): boolean {
  return path === CLOSE_PREVIEW_PATH || path === CLOSE_PATH;
}

export interface AccountClosureRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  path: string;
  search: string;
  driverId: number;
  closure?: AccountClosureService;
  /** `readJsonObject` của `driver.http.ts` (415 / 413 / 400 như các route driver khác). */
  readJson: () => Promise<Record<string, unknown>>;
}

export function blockerJson(b: ClosureBlocker): Record<string, unknown> {
  switch (b.code) {
    case 'negative_balance':
      return { code: b.code, balance_vnd: b.balanceVnd };
    case 'top_up_pending':
      return { code: b.code, top_up_id: b.topUpId };
    case 'session_unsettled':
      return 'intentId' in b
        ? { code: b.code, intent_id: b.intentId }
        : { code: b.code, session_id: b.sessionId };
    case 'refund_open':
      return { code: b.code, refund_id: b.refundId, kind: b.kind };
    case 'rfid_hold':
      return { code: b.code, session_id: b.sessionId };
  }
}

const previewJson = (p: ClosurePreview) => ({
  balance_vnd: p.balanceVnd,
  refundable_vnd: p.refundableVnd,
  non_refundable_vnd: p.nonRefundableVnd,
  waived_vnd: p.waivedVnd,
  points_forfeited: p.pointsForfeited,
  blockers: p.blockers.map(blockerJson),
});

const resultJson = (r: ClosureResult) => ({
  closed: true,
  closure_ref: r.closureRef,
  refund_ids: r.refundIds,
  refund_total_vnd: r.refundTotalVnd,
  non_refundable_vnd: r.nonRefundableVnd,
  waived_vnd: r.waivedVnd,
  points_forfeited: r.pointsForfeited,
});

/** Body tuỳ chọn: không có Content-Type thì phải rỗng (= `{}`), có thì theo `readJson`. */
async function closeBody(ctx: AccountClosureRouteContext): Promise<Record<string, unknown>> {
  if (ctx.req.headers['content-type'] === undefined) {
    let size = 0;
    for await (const chunk of ctx.req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        ctx.res.setHeader('Connection', 'close');
        throw new DriverApiError(413, 'payload_too_large');
      }
    }
    if (size > 0) throw new DriverApiError(415, 'unsupported_media_type');
    return {};
  }
  return ctx.readJson();
}

export async function handleAccountClosureRoute(
  ctx: AccountClosureRouteContext,
): Promise<{ status: number; body: unknown }> {
  const preview = ctx.path === CLOSE_PREVIEW_PATH;
  const method = preview ? 'GET' : 'POST';
  if (ctx.req.method !== method) {
    ctx.res.setHeader('Allow', `${method}, OPTIONS`);
    throw new DriverApiError(405, 'method_not_allowed');
  }
  if (ctx.search) throw new DriverApiError(400, 'invalid_input');
  if (!ctx.closure) throw new DriverApiError(503, 'account_closure_unavailable');
  try {
    if (preview) {
      return { status: 200, body: previewJson(await ctx.closure.previewClosure(ctx.driverId)) };
    }
    const body = await closeBody(ctx);
    if (Object.keys(body).some((k) => !CLOSE_FIELDS.includes(k)))
      throw new DriverApiError(400, 'invalid_input');
    const waive = body['waive_balance'];
    if (waive !== undefined && typeof waive !== 'boolean')
      throw new DriverApiError(400, 'invalid_input');
    const { result } = await ctx.closure.requestClosure(ctx.driverId, {
      waiveBalance: waive === true,
    });
    return { status: 200, body: resultJson(result) };
  } catch (error) {
    if (error instanceof ClosureNotAllowed) {
      return {
        status: 409,
        body: {
          error: 'account_closure_blocked',
          detail: DETAIL,
          blockers: error.blockers.map(blockerJson),
        },
      };
    }
    // Không tới được qua HTTP (auth chặn tài khoản đã đóng); giữ cho chắc.
    if (error instanceof AccountAlreadyClosed) throw new DriverApiError(403, 'forbidden');
    throw error;
  }
}
