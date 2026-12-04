/**
 * Lỗi của sổ cái billing (T32 Phần 3).
 *
 * Mọi lỗi ở đây ném ra **trước** khi có câu SQL nào thất bại, nên transaction của bên gọi vẫn dùng
 * được (không bị Postgres đánh dấu aborted như khi gặp 23505).
 */
import type { ClosureBlocker } from './account-closure.js';

/** Dòng sổ cái credit trả về cho bên gọi (`post`, hoặc dòng cũ trong `LedgerEntryExists`). */
export interface LedgerEntry {
  id: number;
  creditAccountId: number;
  entryNo: number;
  transactionType: string;
  amountVnd: number;
  balanceAfterVnd: number;
  topUpId: number | null;
  sessionId: number | null;
}

export class CreditAccountNotFound extends Error {
  constructor(readonly accountId: number) {
    super(`credit_account_not_found: ${accountId}`);
    this.name = 'CreditAccountNotFound';
  }
}

export type LedgerRejectReason =
  /** Tài khoản closed chỉ nhận refund / adjustment (D6). */
  | 'account_closed'
  /** Không phải safe integer, hoặc sai dấu theo loại dòng. */
  | 'invalid_amount'
  /** Thiếu tham chiếu mà CHECK của bảng bắt buộc (top_up_id, session_id, reservation_id). */
  | 'missing_reference'
  /** top-up / phiên không thuộc tài khoản này. */
  | 'reference_mismatch'
  /** Ghi lên tài khoản closed làm số dư âm. */
  | 'closed_account_overdraw';

export class LedgerPostRejected extends Error {
  constructor(readonly reason: LedgerRejectReason) {
    super(`ledger_post_rejected: ${reason}`);
    this.name = 'LedgerPostRejected';
  }
}

/** Lý do từ chối dùng điểm cho top-up (BR-P35, `quoteRedemption`). */
export type RedemptionRejectReason =
  /** `amountVnd` không phải safe integer > 0. */
  | 'invalid_amount'
  /** `requestedPoints` không phải số nguyên > 0. */
  | 'invalid_points'
  /** Điểm còn sống < 500, hoặc số điểm yêu cầu < 500. */
  | 'below_minimum'
  /** Số điểm yêu cầu vượt điểm còn sống. */
  | 'insufficient_points'
  /** Vượt trần 50 % số tiền nạp (hoặc trần quá nhỏ để đạt 500 điểm). */
  | 'exceeds_cap';

export class RedemptionRejected extends Error {
  constructor(readonly reason: RedemptionRejectReason) {
    super(`redemption_rejected: ${reason}`);
    this.name = 'RedemptionRejected';
  }
}

/**
 * Mã từ chối tạo / đọc top-up (T32 Phần 5, SD-2a, D2). Route đổi sang HTTP
 * (`driver/top-ups.http.ts`); mã là giá trị `error` của hợp đồng driver (snake_case).
 */
export type TopUpRejectCode =
  /** Cùng Idempotency-Key, body khác (hoặc dòng không tạo qua API, `request_hash` NULL). → 409 */
  | 'idempotency_conflict'
  /** Tài khoản credit đã đóng (D6). → 409 */
  | 'account_closed'
  /** Còn top-up pending chưa quá `expires_at`; kèm `topUpId`, `paymentUrl`. → 409 */
  | 'top_up_pending'
  /** Còn top-up pending đã quá `expires_at`, đang chờ querydr chốt (D4 ⊕); kèm `topUpId`. → 409 */
  | 'pending_top_up_confirming'
  /** BR-P22: mỗi lần nạp 50.000–2.000.000 VND. → 422 */
  | 'amount_out_of_range'
  /** BR-P22: số dư + số nạp > 5.000.000 VND. → 422 */
  | 'balance_limit_exceeded'
  /** BR-P35: điểm còn sống < 500 hoặc số điểm xin < 500. → 422 */
  | 'points_below_minimum'
  /** BR-P35: xin nhiều hơn điểm còn sống. → 422 */
  | 'points_unavailable'
  /** BR-P35: vượt trần 50 % số tiền nạp. → 422 */
  | 'points_exceed_cap'
  /** Thiếu VNPAY_TMN_CODE / VNPAY_HASH_SECRET. → 503 */
  | 'payment_unconfigured'
  /** Không có top-up này, hoặc của tài xế khác. → 404 */
  | 'not_found';

export class TopUpRejected extends Error {
  constructor(
    readonly code: TopUpRejectCode,
    readonly extra: { topUpId?: number; paymentUrl?: string } = {},
  ) {
    super(`top_up_rejected: ${code}`);
    this.name = 'TopUpRejected';
  }
}

/** Lý do sổ điểm không phát lại được theo lô (`loyalty-lots.ts`). */
export type LoyaltyCorruptReason =
  /** Sai dấu theo loại dòng (earn ≥ 0, redeem < 0, restore > 0, expire < 0). */
  | 'invalid_points'
  /** earn / redeem / restore thiếu `expires_at`. */
  | 'missing_expires_at'
  /** `expires_at` không khớp lô earn nào đã có trước đó. */
  | 'unknown_lot'
  /** Lô bị trừ quá phần còn lại, hoặc trả quá phần đã earn. */
  | 'lot_overdrawn'
  /** `adjust` dương — chỉ có adjust 0 (D3 ⊕) và adjust âm đảo điểm phiên (BR-P37, T151). */
  | 'unsupported_adjust'
  /** `loyalty_accounts.points_balance` ≠ Σ `points`. */
  | 'balance_mismatch';

/**
 * Sổ điểm có dòng không đúng dạng hoặc lệch snapshot. Ném trước mọi câu ghi; không đoán cách sửa.
 */
export class LoyaltyLedgerCorrupt extends Error {
  constructor(
    readonly reason: LoyaltyCorruptReason,
    readonly entryNo: number | null = null,
  ) {
    super(`loyalty_ledger_corrupt: ${reason}${entryNo === null ? '' : ` (entry_no=${entryNo})`}`);
    this.name = 'LoyaltyLedgerCorrupt';
  }
}

export class LoyaltyAccountNotFound extends Error {
  constructor(readonly loyaltyAccountId: number) {
    super(`loyalty_account_not_found: ${loyaltyAccountId}`);
    this.name = 'LoyaltyAccountNotFound';
  }
}

/**
 * Đã có dòng sổ cái cho cùng top-up + loại, hoặc cùng phiên (session_debit / earn). Bên gọi cần
 * idempotent thì dùng `existing`.
 */
export class LedgerEntryExists extends Error {
  constructor(
    readonly existing: { id: number; entryNo: number },
    readonly constraint: string,
  ) {
    super(`ledger_entry_exists: ${constraint} (id=${existing.id})`);
    this.name = 'LedgerEntryExists';
  }
}

/**
 * Lý do từ chối quyết định hoàn (T32 Phần 9a, D1). Chuỗi ổn định để route Phần 10 đổi sang HTTP.
 */
export type RefundRejectReason =
  /** Không có top-up. */
  | 'not_found'
  /** Tài khoản đã đóng (D1). Hoàn khoản trễ vẫn được. */
  | 'account_closed'
  /** Top-up không ở `credited`. */
  | 'not_refundable'
  /** Số dư khả dụng < `amount_vnd`. */
  | 'insufficient_available_balance'
  /** Top-up không có khoản trễ. */
  | 'no_late_payment'
  /** Đã có refund `late_payment` của top-up này. */
  | 'already_requested';

export class RefundNotAllowed extends Error {
  constructor(readonly reason: RefundRejectReason) {
    super(`refund_not_allowed: ${reason}`);
    this.name = 'RefundNotAllowed';
  }
}

/**
 * Admin ghi nhận / đánh dấu thất bại / làm lại một refund không có (hoàn tiền thủ công, D1). Sai
 * trạng thái thì STM-10 ném `InvalidTransition`.
 */
export class RefundNotFound extends Error {
  constructor(readonly refundId: number) {
    super(`refund_not_found: ${refundId}`);
    this.name = 'RefundNotFound';
  }
}

/**
 * Mã hoàn của cổng đã được ghi cho một refund khác (STM-10 #2 guard, UNIQUE `gateway_refund_no`;
 * SD-2e `RefundNoUsed`). Route → 409 `refund_no_used`.
 */
export class RefundNoUsed extends Error {
  constructor(readonly gatewayRefundNo: string) {
    super(`refund_no_used: ${gatewayRefundNo}`);
    this.name = 'RefundNoUsed';
  }
}

/**
 * Admin đánh dấu đã xem (T32 Phần 10a): ngoại lệ top-up (`markExceptionReviewed`) hoặc lần trả mâu
 * thuẫn (`markConflictReviewed`). Route đổi: `not_found` → 404, còn lại → 409.
 */
export type AdminReviewRejectReason =
  /** Không có top-up / dòng mâu thuẫn. */
  | 'not_found'
  /** Top-up không có `exception_kind`. */
  | 'no_exception'
  /** Dòng mâu thuẫn đã có `reviewed_at`. */
  | 'already_reviewed';

export class AdminReviewRejected extends Error {
  constructor(readonly reason: AdminReviewRejectReason) {
    super(`admin_review_rejected: ${reason}`);
    this.name = 'AdminReviewRejected';
  }
}

/**
 * Admin retry một hoá đơn không có (T32 Phần 7, `EInvoiceService.adminRetry`). Route Phần 10 map sang
 * 404; sai trạng thái thì STM-7 ném `InvalidTransition` (→ 409).
 */
export class EInvoiceNotFound extends Error {
  constructor(readonly eInvoiceId: number) {
    super(`e_invoice_not_found: ${eInvoiceId}`);
    this.name = 'EInvoiceNotFound';
  }
}

/**
 * Admin retry một điều chỉnh hoá đơn không có (T32 Phần 9b,
 * `InvoiceAdjustmentService.adminRetryAdjustment`). Route (PR sau) map sang 404; sai trạng thái thì STM-7
 * ném `InvalidTransition` (→ 409).
 */
export class InvoiceAdjustmentNotFound extends Error {
  constructor(readonly invoiceAdjustmentId: number) {
    super(`invoice_adjustment_not_found: ${invoiceAdjustmentId}`);
    this.name = 'InvoiceAdjustmentNotFound';
  }
}

/**
 * Đóng tài khoản bị chặn (T162, D6 c, MSG23). `blockers` = đủ danh sách lý do (cùng bộ mã với
 * `previewClosure`); route trả 409 `account_closure_blocked` kèm danh sách. Ném trong transaction
 * đóng → bên gọi rollback, không ghi gì.
 */
export class ClosureNotAllowed extends Error {
  constructor(readonly blockers: readonly ClosureBlocker[]) {
    super(`closure_not_allowed: ${blockers.map((b) => b.code).join(',')}`);
    this.name = 'ClosureNotAllowed';
  }
}

/** Xem trước / đóng tài khoản đã `closed` qua service (route không tới được: auth chặn trước). */
export class AccountAlreadyClosed extends Error {
  constructor(readonly driverId: number) {
    super(`account_already_closed: ${driverId}`);
    this.name = 'AccountAlreadyClosed';
  }
}

/**
 * Mã từ chối Admin sửa số tiền phiên (T151, `SessionCorrectionService.correct`). Route
 * `operator-api/admin-sessions.ts` đổi sang HTTP; mã là giá trị `error` của hợp đồng (snake_case).
 */
export type SessionCorrectionRejectCode =
  /** Không có phiên này. → 404 */
  | 'not_found'
  /** Phiên không `csms_billed`, không có tài xế, hoặc chưa có dòng `session_debit`. → 409 */
  | 'session_not_billed'
  /** Tổng đã sửa + số tiền lần này > số đã trừ. → 409 */
  | 'correction_exceeds_debit'
  /** Ví tài xế đã đóng: tiền hoàn qua luồng đóng tài khoản (D6). → 409 */
  | 'account_closed'
  /** Cùng Idempotency-Key, khác phiên / số tiền / ghi chú. → 409 */
  | 'idempotency_conflict';

export class SessionCorrectionRejected extends Error {
  constructor(readonly code: SessionCorrectionRejectCode) {
    super(`session_correction_rejected: ${code}`);
    this.name = 'SessionCorrectionRejected';
  }
}

/**
 * Mã từ chối điều chỉnh credit thủ công (T233, `CreditAdjustmentService`). Route
 * `operator-api/admin-credit-adjustments.ts` đổi sang HTTP; mã là giá trị `error` của hợp đồng.
 */
export type CreditAdjustmentRejectCode =
  /** Không có tài xế này (hoặc là staff / admin), hoặc không có yêu cầu này. → 404 */
  | 'not_found'
  /** Cùng Idempotency-Key, khác tài xế / số tiền / lý do / ghi chú. → 409 */
  | 'idempotency_conflict'
  /** Người tạo duyệt yêu cầu của chính mình. → 409 */
  | 'self_approval_forbidden'
  /** Ví đã đóng: không nhận cộng (`CLOSED_ALLOWED` chỉ cho số âm). → 409 */
  | 'account_closed'
  /** Ví đã đóng: trừ quá số dư. → 409 */
  | 'closed_account_overdraw';

export class CreditAdjustmentRejected extends Error {
  constructor(readonly code: CreditAdjustmentRejectCode) {
    super(`credit_adjustment_rejected: ${code}`);
    this.name = 'CreditAdjustmentRejected';
  }
}
