/**
 * Lịch sử trạng thái thanh toán (T233, migration 0048): mỗi chuyển `top_ups.status` (STM-4) và
 * `refunds.status` (STM-10) một dòng `payment_status_events`, ghi trong CÙNG transaction với câu
 * UPDATE / INSERT trạng thái (không dùng trigger). Chỉ thêm, không sửa.
 *
 * Nguồn (`source`):
 *   - `create`  tài xế tạo top-up (STM-4 #1), actor = tài xế;
 *   - `ipn` / `querydr`  kết quả thanh toán (#2 #3 #8, và #4 khi querydr trả lời dứt khoát);
 *   - `expire`  pending → expired không có kết quả thanh toán: hết lịch querydr (`unresolved_04` /
 *               `unresolved_07`) hoặc hết lượt giữ chỗ (`retry_exhausted`);
 *   - `admin`   thao tác Admin (#7, STM-10 #1 của refund Admin, #2 #3 #4), actor = Admin;
 *   - `system`  refund do tài xế đóng tài khoản (T162, `requested_by` NULL);
 *   - `recheck` / `return`: giữ chỗ trong enum, KHÔNG có đường ghi — `recheckTopUp` không đổi
 *     `status` (chỉ nhận top-up `expired`, trạng thái cuối), Return URL không bao giờ ghi DB
 *     (nguyên tắc 1 của billing).
 * Kết quả không đổi trạng thái (`late_payment`, `already_applied`, `conflicting_result`, `stale`,
 * `rejected`) không ghi dòng nào.
 */
import type { LedgerClient } from './credit-ledger.service.js';
import type { RefundStatus } from './refund-state-machine.js';
import type { TopUpStatus } from './top-up-state-machine.js';

export type PaymentStatusEventSource =
  'create' | 'ipn' | 'querydr' | 'expire' | 'admin' | 'recheck' | 'return' | 'system';

export type PaymentStatusEventInput =
  | {
      kind: 'top_up';
      refId: number;
      from: TopUpStatus | null;
      to: TopUpStatus;
      source: PaymentStatusEventSource;
      actorUserId: number | null;
    }
  | {
      kind: 'refund';
      refId: number;
      from: RefundStatus | null;
      to: RefundStatus;
      source: PaymentStatusEventSource;
      actorUserId: number | null;
    };

export async function recordPaymentStatusEvent(
  c: LedgerClient,
  e: PaymentStatusEventInput,
): Promise<void> {
  await c.query(
    `INSERT INTO payment_status_events (kind, ref_id, from_status, to_status, source, actor_user_id)
     VALUES ($1::payment_status_event_kind, $2, $3, $4, $5::payment_status_event_source, $6)`,
    [e.kind, e.refId, e.from, e.to, e.source, e.actorUserId],
  );
}

/**
 * Nguồn của pending → failed / expired / credited từ `applyLockedResult`: hết lịch querydr / hết lượt
 * giữ chỗ (đánh dấu bằng `exception_kind` có sẵn) là `expire`; còn lại là nguồn kết quả
 * (`ipn` / `querydr` / `recheck`).
 */
export function resultEventSource(
  source: 'ipn' | 'querydr' | 'recheck',
  exceptionKind: string | null | undefined,
): PaymentStatusEventSource {
  return exceptionKind === 'unresolved_04' ||
    exceptionKind === 'unresolved_07' ||
    exceptionKind === 'retry_exhausted'
    ? 'expire'
    : source;
}
