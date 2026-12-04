/**
 * T233 (A1) — điều chỉnh credit thủ công, chỉ Admin (RolesGuard `admin`), dưới /api/admin/v1:
 *   POST /users/{id}/credit-adjustments   { amount_vnd, reason_code, note } + Idempotency-Key
 *        → 201 đã ghi sổ (|amount| ≤ ngưỡng) | 202 chờ Admin khác duyệt; gửi lại cùng key → cùng mã
 *   POST /credit-adjustments/{id}/approve  → 200 (ghi sổ lúc duyệt; người tạo tự duyệt → 409)
 *   POST /credit-adjustments/{id}/reject   { note } → 200 (người tạo tự từ chối = huỷ)
 *   GET  /credit-adjustments[?status=&page=&page_size=]  → `{items,total,page,page_size}`
 * Logic (ngưỡng, quyền duyệt, trạng thái) ở `CreditAdjustmentService`; route chỉ kiểm đầu vào và
 * map lỗi. `{id}` của POST tạo phải là tài xế: không có / staff / admin → 404.
 */
import type { IncomingMessage } from 'node:http';
import { CreditAdjustmentRejected } from '../billing/billing-errors.js';
import {
  CREDIT_ADJUSTMENT_STATUSES,
  type CreditAdjustmentStatus,
} from '../billing/credit-adjustment-state-machine.js';
import {
  MANUAL_ADJUSTMENT_REASONS,
  type CreditAdjustmentService,
  type CreditAdjustmentView,
  type ManualAdjustmentReason,
} from '../billing/credit-adjustment.service.js';
import { InvalidTransition } from '../billing/invalid-transition.js';
import { isDatabaseId } from '../db/database-id.js';
import { AuthError } from '../users/auth.js';
import { maskEmail, maskName } from '../users/pii-mask.js';
import { correctionIdempotencyKey } from './admin-sessions.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

export type CreditAdjustmentRoute =
  | { kind: 'create'; userId: number }
  | { kind: 'approve'; id: number }
  | { kind: 'reject'; id: number }
  | { kind: 'list'; status?: CreditAdjustmentStatus; page: number; pageSize: number };

const CREATE_PATH = /^\/users\/([^/]+)\/credit-adjustments$/;
const ACTION_PATH = /^\/credit-adjustments\/([^/]+)\/(approve|reject)$/;
const LIST_KEYS = ['status', 'page', 'page_size'];
const NOTE_MIN = 10;
const NOTE_MAX = 500;
const DECISION_NOTE_MAX = 500;
/** Trần |amount_vnd|: BALANCE_MAX của ví là 10 triệu (BR-P22), để rộng cho ví âm / bồi thường lớn. */
const AMOUNT_MAX = 1_000_000_000;

/** `rest` = đường sau /api/admin/v1; null nếu là route khác. Query sai → 400, id sai → 404. */
export function matchCreditAdjustmentRoute(
  rest: string,
  query: URLSearchParams,
): CreditAdjustmentRoute | null {
  if (rest === '/credit-adjustments') {
    const keys = [...query.keys()];
    const status = query.get('status');
    const page = intParam(query.get('page'), 1);
    const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
    if (
      keys.some((k) => !LIST_KEYS.includes(k)) ||
      new Set(keys).size !== keys.length ||
      (status !== null && !(CREDIT_ADJUSTMENT_STATUSES as readonly string[]).includes(status)) ||
      !(page >= 1 && page <= MAX_PAGE) ||
      !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
    )
      throw new AuthError(400, 'invalid_input');
    return {
      kind: 'list',
      ...(status !== null && { status: status as CreditAdjustmentStatus }),
      page,
      pageSize,
    };
  }
  const create = CREATE_PATH.exec(rest);
  const action = create ? null : ACTION_PATH.exec(rest);
  if (!create && !action) return null;
  if ([...query.keys()].length) throw new AuthError(400, 'invalid_input');
  const id = (create ?? action)![1];
  if (!isDatabaseId(id)) throw new AuthError(404, 'not_found');
  if (create) return { kind: 'create', userId: Number(id) };
  return { kind: action![2] as 'approve' | 'reject', id: Number(id) };
}

export const creditAdjustmentRouteMethod = (r: CreditAdjustmentRoute) =>
  r.kind === 'list' ? 'GET' : 'POST';

/** approve không có body; create / reject đọc body JSON. */
export const creditAdjustmentRouteHasBody = (r: CreditAdjustmentRoute) =>
  r.kind === 'create' || r.kind === 'reject';

/** Header Idempotency-Key của POST tạo (cùng quy tắc T151: đúng một header, 8–64 ký tự an toàn). */
export function creditAdjustmentKey(r: CreditAdjustmentRoute, req: IncomingMessage) {
  return r.kind === 'create' ? correctionIdempotencyKey(req) : undefined;
}

function invalid(): never {
  throw new AuthError(400, 'invalid_input');
}

function noteOf(v: unknown, min: number, max: number): string {
  if (typeof v !== 'string') invalid();
  const t = v.trim();
  return [...t].length < min || [...t].length > max ? invalid() : t;
}

function parseCreate(body: Record<string, unknown>) {
  if (Object.keys(body).some((k) => !['amount_vnd', 'reason_code', 'note'].includes(k))) invalid();
  const amount = body['amount_vnd'];
  const reason = body['reason_code'];
  if (
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    amount === 0 ||
    Math.abs(amount) > AMOUNT_MAX ||
    typeof reason !== 'string' ||
    !(MANUAL_ADJUSTMENT_REASONS as readonly string[]).includes(reason)
  )
    invalid();
  return {
    amountVnd: amount,
    reasonCode: reason as ManualAdjustmentReason,
    note: noteOf(body['note'], NOTE_MIN, NOTE_MAX),
  };
}

function parseReject(body: Record<string, unknown>) {
  if (Object.keys(body).some((k) => k !== 'note')) invalid();
  return noteOf(body['note'], 1, DECISION_NOTE_MAX);
}

export function creditAdjustmentJson(v: CreditAdjustmentView) {
  return {
    id: String(v.id),
    // T236: tài xế che; created_by / decided_by là staff, giữ nguyên.
    driver: {
      id: String(v.driver.id),
      full_name: maskName(v.driver.fullName),
      email: maskEmail(v.driver.email),
    },
    amount_vnd: v.amountVnd,
    reason_code: v.reasonCode,
    note: v.note,
    status: v.status,
    created_by: { id: String(v.createdBy.id), email: v.createdBy.email },
    created_at: v.createdAt,
    decided_by: v.decidedBy ? { id: String(v.decidedBy.id), email: v.decidedBy.email } : null,
    decided_at: v.decidedAt,
    decision_note: v.decisionNote,
    credit_transaction_id: v.creditTransactionId === null ? null : String(v.creditTransactionId),
    balance_after_vnd: v.balanceAfterVnd,
  };
}

const REJECT_STATUS: Record<CreditAdjustmentRejected['code'], number> = {
  not_found: 404,
  idempotency_conflict: 409,
  self_approval_forbidden: 409,
  account_closed: 409,
  closed_account_overdraw: 409,
};

const REJECT_DETAIL: Record<CreditAdjustmentRejected['code'], string> = {
  not_found: 'Không có tài xế / yêu cầu điều chỉnh này',
  idempotency_conflict: 'Idempotency-Key này đã dùng cho một điều chỉnh khác',
  self_approval_forbidden: 'Người tạo yêu cầu không được tự duyệt; cần một Admin khác',
  account_closed: 'Ví đã đóng: chỉ nhận trừ tiền, không nhận cộng',
  closed_account_overdraw: 'Ví đã đóng: số trừ vượt số dư còn lại',
};

export async function runCreditAdjustmentRoute(
  route: CreditAdjustmentRoute,
  adminId: number,
  service: CreditAdjustmentService | undefined,
  body: Record<string, unknown> | undefined,
  idempotencyKey: string | undefined,
): Promise<{ status: number; body: unknown }> {
  // Đầu vào kiểm trước khi biết service có hay không (400 trước 503, như T151).
  const create = route.kind === 'create' ? parseCreate(body!) : null;
  const rejectNote = route.kind === 'reject' ? parseReject(body!) : null;
  if (!service)
    return {
      status: 503,
      body: { error: 'billing_unavailable', detail: 'Billing service not wired' },
    };
  try {
    switch (route.kind) {
      case 'list': {
        const p = await service.list(route);
        return {
          status: 200,
          body: {
            items: p.items.map(creditAdjustmentJson),
            total: p.total,
            page: p.page,
            page_size: p.pageSize,
          },
        };
      }
      case 'create': {
        const out = await service.create({
          driverId: route.userId,
          ...create!,
          idempotencyKey: idempotencyKey!,
          adminId,
        });
        return { status: out.httpStatus, body: creditAdjustmentJson(out.adjustment) };
      }
      case 'approve':
        return {
          status: 200,
          body: creditAdjustmentJson(await service.approve(route.id, adminId)),
        };
      case 'reject':
        return {
          status: 200,
          body: creditAdjustmentJson(await service.reject(route.id, adminId, rejectNote!)),
        };
    }
  } catch (err) {
    if (err instanceof CreditAdjustmentRejected)
      return {
        status: REJECT_STATUS[err.code],
        body: { error: err.code, detail: REJECT_DETAIL[err.code] },
      };
    if (err instanceof InvalidTransition)
      return {
        status: 409,
        body: {
          error: 'invalid_transition',
          detail: `Yêu cầu đã ở trạng thái ${err.from}`,
          from: err.from,
        },
      };
    throw err;
  }
}
