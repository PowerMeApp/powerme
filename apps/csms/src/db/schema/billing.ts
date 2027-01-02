/**
 * Module chủ: `billing` (WP5).
 * credit_accounts, credit_transactions, top_ups, refunds (0015), e_invoices, invoice_adjustments,
 * loyalty_accounts, loyalty_transactions, top_up_payment_conflicts (0024), credit_adjustments và
 * payment_status_events (0050, T233).
 *
 * Việc nền (refund, e-invoice, điều chỉnh) chạy bằng quét DB (WF-02 decisions D7): `status` +
 * `next_attempt_at` nằm trên dòng nghiệp vụ, có index `(status, next_attempt_at)`.
 *
 * Mọi số tiền là VND integer (`bigint`, ADR-0009). Cột dẫn xuất (/x trong ERD) — balance_vnd,
 * balance_after_vnd, amount_paid_vnd, points_balance — là cột thường, phải cập nhật CÙNG
 * transaction với dòng ledger tương ứng.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  creditAccountStatusEnum,
  creditAdjustmentReasonEnum,
  creditAdjustmentStatusEnum,
  creditTransactionTypeEnum,
  eInvoiceErrorKindEnum,
  eInvoiceStatusEnum,
  loyaltyTransactionTypeEnum,
  manualAdjustmentReasonEnum,
  paymentResultSourceEnum,
  paymentStatusEventKindEnum,
  paymentStatusEventSourceEnum,
  refundKindEnum,
  refundStatusEnum,
  topUpExceptionKindEnum,
  topUpPaymentConflictReasonEnum,
  topUpStatusEnum,
} from './enums.js';
import { reservations } from './ops.js';
import { sessions } from './sessions.js';
import { admins, drivers, users } from './users.js';

/** Ví tín dụng — đúng một ví cho mỗi tài xế (UNIQUE driver_id). */
export const creditAccounts = pgTable(
  'credit_accounts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    status: creditAccountStatusEnum('status').notNull().default('active'),
    /** Dẫn xuất = SUM(credit_transactions.amount_vnd); cập nhật cùng transaction với dòng ledger. */
    balanceVnd: bigint('balance_vnd', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Lúc ví đóng (UC-ACC-02). Có giá trị ⇔ status = closed (migration 0003). */
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /**
     * Lúc ví closed không còn refund `account_closure` nào chưa `done` (D1, D6): refund
     * `account_closure` cuối cùng chuyển `done`; hoặc = closed_at khi lúc đóng không tạo refund nào
     * (số dư 0, hoặc toàn bộ là phần dư). NULL chỉ có nghĩa là chưa hoàn xong. Không trước
     * closed_at. (COMMENT ON COLUMN sửa theo nghĩa này ở 0021.)
     */
    closureRefundedAt: timestamp('closure_refunded_at', { withTimezone: true }),
  },
  (t) => [
    unique('credit_accounts_driver_id_key').on(t.driverId),
    check(
      'credit_accounts_closed_check',
      sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`,
    ),
    check(
      'credit_accounts_closure_refunded_check',
      sql`${t.closureRefundedAt} IS NULL OR (${t.closedAt} IS NOT NULL AND ${t.closureRefundedAt} >= ${t.closedAt})`,
    ),
  ],
);

/** Nạp tiền qua cổng thanh toán (VNPay sandbox, QA-04). */
export const topUps = pgTable(
  'top_ups',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /**
     * vnp_TxnRef — mã do CSMS sinh lúc tạo top-up (SD-2a); BK, UNIQUE, NOT NULL từ migration 0003.
     * (Trước 0003 cột này mô tả là vnp_TransactionNo; nay mã đó nằm ở `gatewayTransactionNo`.)
     */
    gatewayReference: varchar('gateway_reference', { length: 100 }).notNull(),
    creditAccountId: bigint('credit_account_id', { mode: 'number' })
      .notNull()
      .references(() => creditAccounts.id),
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    /** Số điểm thưởng dùng cho top-up (BR-P35); `pointsDiscountVnd` là tiền giảm tương ứng. */
    pointsRedeemed: integer('points_redeemed').notNull().default(0),
    pointsDiscountVnd: bigint('points_discount_vnd', { mode: 'number' }).notNull().default(0),
    /** Dẫn xuất = amount_vnd - points_discount_vnd; ghi lúc tạo top-up. */
    amountPaidVnd: bigint('amount_paid_vnd', { mode: 'number' }).notNull(),
    status: topUpStatusEnum('status').notNull().default('pending'),
    /**
     * Header Idempotency-Key của app (8–100 ký tự). UNIQUE theo tài khoản
     * `(credit_account_id, idempotency_key)` từ 0019: hai tài xế trùng key không chặn nhau.
     */
    idempotencyKey: varchar('idempotency_key', { length: 100 }).notNull(),
    /**
     * sha256 hex của `JSON.stringify([amount_vnd, points_to_redeem])` tài xế gửi (0019), cùng cách
     * băm `driver_charge_intents.request_hash`. NULL = dòng không tạo qua API (seed / trước 0019).
     */
    requestHash: varchar('request_hash', { length: 64 }),
    /** vnp_TransactionNo — mã phía VNPay, ghi khi IPN/querydr báo đã trả (SD-2b). UNIQUE khi có. */
    gatewayTransactionNo: varchar('gateway_transaction_no', { length: 20 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Hết hạn thanh toán (BR-P13: tạo + 15 phút). Không có DEFAULT — TopUpService đặt. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /**
     * Lúc rời `pending` (nghĩa từ 0021): `pending → credited / failed` (IPN, querydr) hoặc
     * `pending → expired` (vòng quét, Phần 8). Không đổi khi `credited → refunded` và khi ghi khoản
     * trễ. Chưa có CHECK.
     */
    completedAt: timestamp('completed_at', { withTimezone: true }),
    /**
     * Lần querydr kế tiếp của top-up `pending` (T127, 0021; lịch đổi ở 0027): `expires_at + 2 phút`,
     * rồi + 15, 30, 45, 60 phút khi chưa ngã ngũ; + 75 chỉ khi lần hỏi ở + 60 trả RC 94 (Phần 8c).
     * NULL khi không còn `pending`.
     */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    /**
     * Số lần vòng quét giữ chỗ liên tiếp chưa ra kết quả (0027, D7): `claimDue` tăng, `lockLeased`
     * commit đặt về 0; vượt `UNFINISHED_CLAIM_LIMIT` → `expired` + `retry_exhausted`.
     */
    unfinishedClaims: integer('unfinished_claims').notNull().default(0),
    /**
     * Ngoại lệ cần Admin xem (0021, 0027): `loyalty_error` chỉ khi `credited` / `refunded` (Phần 6);
     * `unresolved_04` / `unresolved_07` / `retry_exhausted` chỉ khi `expired` (Phần 8, 8c). NULL = không có.
     */
    exceptionKind: topUpExceptionKindEnum('exception_kind'),
    /** Lúc Admin đánh dấu đã xem ngoại lệ (Phần 10); chỉ khi có `exceptionKind`. */
    exceptionReviewedAt: timestamp('exception_reviewed_at', { withTimezone: true }),
    /**
     * Lúc Admin quyết định hoàn top-up (STM-4 #7). Có giá trị ⇔ status = refunded. Admin nào:
     * refunds.requestedBy (kind top_up) — cột refunded_by bỏ ở 0015 (B5).
     */
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    /**
     * Khoản trễ (BR-P13, SD-2d, D4): khoản thanh toán thành công có `vnp_TransactionNo` khác khoản
     * đã ghi, tới khi top-up không còn `pending` (`expired`, `failed`, và lần trả thứ hai cho top-up
     * `credited` / `refunded`, T116). Không cộng ví, chờ Admin hoàn. Ba cột late_* ghi cùng lúc.
     * `lateGatewayRef` = **`vnp_TransactionNo`** của khoản trễ (refund `late_payment` gửi số này);
     * `latePaidAt` = `vnp_PayDate` (GMT+7), thiếu thì lúc nhận IPN; `lateAmountVnd` = `vnp_Amount / 100`.
     */
    lateGatewayRef: varchar('late_gateway_ref', { length: 100 }),
    latePaidAt: timestamp('late_paid_at', { withTimezone: true }),
    lateAmountVnd: bigint('late_amount_vnd', { mode: 'number' }),
    /** Lúc refund `late_payment` của top-up chuyển `done` (SD-2e, nghĩa từ 0015). */
    lateRefundedAt: timestamp('late_refunded_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('top_ups_gateway_reference_key').on(t.gatewayReference),
    // 0019: cột đầu credit_account_id nên UNIQUE này cũng là index của FK (thay index một cột).
    unique('top_ups_account_idempotency_key_key').on(t.creditAccountId, t.idempotencyKey),
    unique('top_ups_late_gateway_ref_key').on(t.lateGatewayRef),
    // Một giao dịch VNPay cộng cho đúng một top-up (BR-P13); partial vì NULL tới khi cổng báo trả.
    uniqueIndex('top_ups_gateway_transaction_no_key')
      .on(t.gatewayTransactionNo)
      .where(sql`${t.gatewayTransactionNo} IS NOT NULL`),
    // Mỗi tài khoản tối đa một top-up pending (WF-02 D2, 0019).
    uniqueIndex('top_ups_one_pending_per_account_key')
      .on(t.creditAccountId)
      .where(sql`${t.status} = 'pending'`),
    // Quét top-up pending quá hạn 15 phút (SD-2d, D7; migration 0015).
    index('top_ups_status_expires_at_idx').on(t.status, t.expiresAt),
    // Vòng quét querydr (Phần 8, D7): status = pending AND next_attempt_at <= now() (0021).
    index('top_ups_pending_next_attempt_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    check(
      'top_ups_amount_check',
      sql`${t.amountVnd} > 0 AND ${t.pointsDiscountVnd} >= 0 AND ${t.amountPaidVnd} = ${t.amountVnd} - ${t.pointsDiscountVnd}`,
    ),
    check('top_ups_points_redeemed_check', sql`${t.pointsRedeemed} >= 0`),
    // Có điểm ⇔ có giảm giá (BR-P35); tỉ lệ điểm/VND là chính sách, không ghi cứng.
    check('top_ups_points_check', sql`(${t.pointsRedeemed} = 0) = (${t.pointsDiscountVnd} = 0)`),
    check('top_ups_expires_at_check', sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      'top_ups_refunded_check',
      sql`(${t.status} = 'refunded') = (${t.refundedAt} IS NOT NULL)`,
    ),
    check(
      'top_ups_late_payment_check',
      sql`(${t.lateGatewayRef} IS NULL AND ${t.latePaidAt} IS NULL AND ${t.lateAmountVnd} IS NULL) OR (${t.lateGatewayRef} IS NOT NULL AND ${t.latePaidAt} IS NOT NULL AND ${t.lateAmountVnd} IS NOT NULL AND ${t.lateAmountVnd} >= 0)`,
    ),
    check(
      'top_ups_late_refunded_check',
      sql`${t.lateRefundedAt} IS NULL OR (${t.latePaidAt} IS NOT NULL AND ${t.lateRefundedAt} >= ${t.latePaidAt})`,
    ),
    // Khoản trễ trên mọi trạng thái trừ `pending` (0021, T116; 0003 chỉ cho `expired`).
    check(
      'top_ups_late_payment_status_check',
      sql`${t.lateGatewayRef} IS NULL OR ${t.status} <> 'pending'`,
    ),
    check(
      'top_ups_exception_reviewed_check',
      sql`${t.exceptionReviewedAt} IS NULL OR ${t.exceptionKind} IS NOT NULL`,
    ),
    check(
      'top_ups_exception_kind_status_check',
      sql`${t.exceptionKind} IS NULL OR (${t.exceptionKind} = 'loyalty_error' AND ${t.status} IN ('credited', 'refunded')) OR (${t.exceptionKind} IN ('unresolved_04', 'unresolved_07', 'retry_exhausted') AND ${t.status} = 'expired')`,
    ),
    check('top_ups_unfinished_claims_check', sql`${t.unfinishedClaims} >= 0`),
  ],
);

/** Sổ cái ví tín dụng, append-only. entry_no tăng dần trong từng ví. */
export const creditTransactions = pgTable(
  'credit_transactions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    creditAccountId: bigint('credit_account_id', { mode: 'number' })
      .notNull()
      .references(() => creditAccounts.id, { onDelete: 'restrict' }),
    entryNo: bigint('entry_no', { mode: 'number' }).notNull(),
    transactionType: creditTransactionTypeEnum('transaction_type').notNull(),
    /** Dương = cộng ví, âm = trừ ví. */
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    /** Dẫn xuất = số dư sau dòng này; cập nhật cùng transaction với credit_accounts.balance_vnd. */
    balanceAfterVnd: bigint('balance_after_vnd', { mode: 'number' }).notNull(),
    sessionId: bigint('session_id', { mode: 'number' }).references(() => sessions.id),
    topUpId: bigint('top_up_id', { mode: 'number' }).references(() => topUps.id),
    /**
     * Đặt chỗ mà dòng phí no-show này thu (migration 0011, BR-P27/P29). Có giá trị ⇔
     * transaction_type = 'reservation_fee'; UNIQUE ⇒ mỗi reservation tối đa một khoản phí.
     */
    reservationId: bigint('reservation_id', { mode: 'number' }).references(() => reservations.id),
    /**
     * Lý do của dòng `adjustment` (migration 0036, T162): bắt buộc ⇔ transaction_type = 'adjustment'.
     * `manual` = ghi tay / test / dòng có trước 0036; `closure_*` = ghi lúc đóng tài khoản (D6).
     */
    adjustmentReason: creditAdjustmentReasonEnum('adjustment_reason'),
    /**
     * Lần Admin sửa số tiền phiên (migration 0038, T151): năm cột dưới có giá trị ⇔
     * adjustment_reason = 'session_correction' (khi đó session_id NOT NULL, amount_vnd > 0).
     */
    createdByUserId: bigint('created_by_user_id', { mode: 'number' }).references(
      () => admins.userId,
    ),
    /** Ghi chú của Admin, 10–500 ký tự đã trim. */
    note: text('note'),
    /** Idempotency-Key của request, UNIQUE toàn bảng. */
    idempotencyKey: text('idempotency_key'),
    /** BR-P37: điểm đã trừ / không trừ được (tài khoản không còn) ở lần sửa này. */
    pointsReversed: integer('points_reversed'),
    pointsNotReversed: integer('points_not_reversed'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('credit_transactions_account_entry_no_key').on(t.creditAccountId, t.entryNo),
    // Một phiên tối đa một dòng trừ tiền.
    uniqueIndex('credit_transactions_one_debit_per_session')
      .on(t.sessionId)
      .where(sql`${t.transactionType} = 'session_debit'`),
    // Một top-up tối đa một dòng mỗi loại: một `top_up` + một `refund` (migration 0003, SD-2c E).
    uniqueIndex('credit_transactions_one_per_top_up_and_type')
      .on(t.topUpId, t.transactionType)
      .where(sql`${t.topUpId} IS NOT NULL`),
    // T253 phần C (0061): một phiên tối đa một dòng phí chiếm chỗ, luôn gắn phiên.
    uniqueIndex('credit_transactions_one_idle_fee_per_session')
      .on(t.sessionId)
      .where(sql`${t.transactionType} = 'idle_fee'`),
    check(
      'credit_transactions_idle_fee_check',
      sql`${t.transactionType} <> 'idle_fee' OR ${t.sessionId} IS NOT NULL`,
    ),
    // T259 (0063): phí gói thành viên — số âm, không tham chiếu top-up / phiên / đặt chỗ.
    check(
      'credit_transactions_subscription_fee_check',
      sql`${t.transactionType} <> 'subscription_fee' OR (${t.amountVnd} < 0 AND ${t.topUpId} IS NULL AND ${t.sessionId} IS NULL AND ${t.reservationId} IS NULL)`,
    ),
    check(
      'credit_transactions_session_debit_check',
      sql`${t.transactionType} <> 'session_debit' OR ${t.sessionId} IS NOT NULL`,
    ),
    check(
      'credit_transactions_top_up_check',
      sql`${t.transactionType} <> 'top_up' OR ${t.topUpId} IS NOT NULL`,
    ),
    // BR-P27/P29: phí no-show ⇔ có reservation_id; một khoản phí cho mỗi reservation.
    unique('credit_transactions_reservation_id_key').on(t.reservationId),
    check(
      'credit_transactions_reservation_fee_check',
      sql`(${t.transactionType} = 'reservation_fee') = (${t.reservationId} IS NOT NULL)`,
    ),
    // T162 (0036): adjustment luôn có lý do, loại khác không có.
    check(
      'credit_transactions_adjustment_reason_check',
      sql`(${t.transactionType} = 'adjustment') = (${t.adjustmentReason} IS NOT NULL)`,
    ),
    // T151 (0038): lần sửa phiên — người ghi, ghi chú, khoá, điểm có ⇔ session_correction.
    unique('credit_transactions_idempotency_key_key').on(t.idempotencyKey),
    check(
      'credit_transactions_session_correction_check',
      sql`CASE WHEN ${t.adjustmentReason} IS NOT DISTINCT FROM 'session_correction' THEN ${t.createdByUserId} IS NOT NULL AND ${t.note} IS NOT NULL AND ${t.idempotencyKey} IS NOT NULL AND ${t.sessionId} IS NOT NULL AND ${t.pointsReversed} IS NOT NULL AND ${t.pointsNotReversed} IS NOT NULL AND ${t.amountVnd} > 0 ELSE ${t.createdByUserId} IS NULL AND ${t.note} IS NULL AND ${t.idempotencyKey} IS NULL AND ${t.pointsReversed} IS NULL AND ${t.pointsNotReversed} IS NULL END`,
    ),
    check(
      'credit_transactions_note_check',
      sql`${t.note} IS NULL OR (${t.note} = btrim(${t.note}) AND char_length(${t.note}) BETWEEN 10 AND 500)`,
    ),
    check(
      'credit_transactions_idempotency_key_check',
      sql`${t.idempotencyKey} IS NULL OR char_length(${t.idempotencyKey}) BETWEEN 8 AND 64`,
    ),
    check(
      'credit_transactions_points_reversed_check',
      sql`${t.pointsReversed} IS NULL OR ${t.pointsReversed} >= 0`,
    ),
    check(
      'credit_transactions_points_not_reversed_check',
      sql`${t.pointsNotReversed} IS NULL OR ${t.pointsNotReversed} >= 0`,
    ),
    index('credit_transactions_session_corrections_idx')
      .on(t.sessionId)
      .where(sql`${t.adjustmentReason} = 'session_correction'`),
    index('credit_transactions_created_by_user_id_idx')
      .on(t.createdByUserId)
      .where(sql`${t.createdByUserId} IS NOT NULL`),
  ],
);

/** Hoá đơn điện tử cho top-up đã credited — một hoá đơn cho mỗi top-up (UNIQUE top_up_id). */
export const eInvoices = pgTable(
  'e_invoices',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** Số hoá đơn do nhà cung cấp HĐĐT cấp; null khi còn `requested`/`failed`. */
    invoiceNo: varchar('invoice_no', { length: 20 }),
    topUpId: bigint('top_up_id', { mode: 'number' })
      .notNull()
      .references(() => topUps.id),
    status: eInvoiceStatusEnum('status').notNull().default('requested'),
    /** Số thực thu (`top_ups.amount_paid_vnd`), ĐÃ GỒM VAT; phần giảm bằng điểm không lên hoá đơn. */
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    /** Phần thuế nằm trong `amount_vnd`: round(amount × vat_rate / (100 + vat_rate)), làm tròn nửa lên. */
    vatAmountVnd: bigint('vat_amount_vnd', { mode: 'number' }).notNull(),
    /**
     * Thuế suất GTGT đã dùng, phần trăm (0025, T32 Phần 7): theo thời điểm thu tiền
     * (`top_ups.completed_at`, `vatRateAt`), không theo lúc gọi nhà cung cấp. Không DEFAULT.
     * Hoá đơn điều chỉnh (Phần 9) dùng cột này, không suy ngược từ `vat_amount_vnd`.
     */
    vatRate: smallint('vat_rate').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    attemptCount: integer('attempt_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Lỗi lần gọi gần nhất (BR-P44, SD-2b): transient = tự thử lại · data = needs_review. */
    lastErrorKind: eInvoiceErrorKindEnum('last_error_kind'),
    lastErrorMessage: text('last_error_message'),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    /** Lúc worker được xử lý (D7, 0015): now() khi tạo, +5 phút / 30 phút / 2 giờ sau lỗi tạm thời. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow(),
    /** Lần giữ chỗ liên tiếp chưa ra kết quả (0027, D7); vượt giới hạn → `needs_review`. */
    unfinishedClaims: integer('unfinished_claims').notNull().default(0),
  },
  (t) => [
    unique('e_invoices_invoice_no_key').on(t.invoiceNo),
    unique('e_invoices_top_up_id_key').on(t.topUpId),
    index('e_invoices_status_next_attempt_at_idx').on(t.status, t.nextAttemptAt),
    check(
      'e_invoices_issued_check',
      sql`${t.status} <> 'issued' OR (${t.invoiceNo} IS NOT NULL AND ${t.issuedAt} IS NOT NULL)`,
    ),
    check(
      'e_invoices_last_error_check',
      sql`${t.lastErrorKind} IS NULL OR ${t.lastAttemptAt} IS NOT NULL`,
    ),
    check(
      'e_invoices_next_attempt_check',
      sql`${t.status} NOT IN ('requested', 'failed') OR ${t.nextAttemptAt} IS NOT NULL`,
    ),
    check('e_invoices_vat_rate_check', sql`${t.vatRate} IN (0, 5, 8, 10)`),
    check('e_invoices_unfinished_claims_check', sql`${t.unfinishedClaims} >= 0`),
  ],
);

/**
 * Hoàn tiền về nguồn thanh toán (STM-10 v2.0, migration 0015, 0032). Tạo cùng transaction với quyết
 * định hoàn (D1 phần 1); CSKH hoàn trên cổng merchant, Admin ghi nhận qua `RefundService.confirmDone` /
 * `markFailed` / `redo` (hoàn thủ công, D-AC). Cột của luồng gửi tự động cũ (#208) giữ, không ghi.
 */
export const refunds = pgTable(
  'refunds',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    topUpId: bigint('top_up_id', { mode: 'number' })
      .notNull()
      .references(() => topUps.id),
    kind: refundKindEnum('kind').notNull(),
    /** VND > 0; không vượt số đã trả của top-up (RefundService kiểm, DB không kiểm chéo bảng). */
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    /** `done` = Admin đã nhập mã hoàn của cổng; không có nghĩa tiền đã về tài xế (D1). */
    status: refundStatusEnum('status').notNull().default('requested'),
    /** Luồng gửi tự động cũ (#208), không dùng từ 0032. */
    attemptCount: integer('attempt_count').notNull().default(0),
    /**
     * admins.user_id của Admin quyết định hoàn (thay top_ups.refunded_by, B5);
     * NULL = hệ thống tạo (account_closure, SD-2f).
     */
    requestedBy: bigint('requested_by', { mode: 'number' }).references(() => admins.userId),
    /** Luồng gửi tự động cũ (#208), không dùng từ 0032 (lý do thất bại ở `failureReason`). */
    lastErrorKind: eInvoiceErrorKindEnum('last_error_kind'),
    lastErrorMessage: text('last_error_message'),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    /** Mã hoàn trên cổng merchant do Admin nhập khi done; UNIQUE. Dòng cũ done qua querydr: NULL (0028). */
    gatewayRefundNo: varchar('gateway_refund_no', { length: 20 }),
    /** Luồng cũ (#208, 0028): done nhờ querydr. Dòng mới luôn false. */
    confirmedViaQuery: boolean('confirmed_via_query').notNull().default(false),
    /** Luồng cũ (#208): lịch worker refund-send. Từ 0032 không DEFAULT, không CHECK, không ghi. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    /** Lý do Admin ghi khi failed (1–1000 ký tự); làm lại giữ lý do cũ (0032). */
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    /** Có giá trị ⇔ status = done. */
    completedAt: timestamp('completed_at', { withTimezone: true }),
    /** Luồng cũ (#208, 0027): bộ đếm lease của worker refund-send. Không dùng từ 0032. */
    unfinishedClaims: integer('unfinished_claims').notNull().default(0),
  },
  (t) => [
    unique('refunds_gateway_refund_no_key').on(t.gatewayRefundNo),
    // Mỗi top-up hoàn tối đa một lần theo từng loại do Admin quyết; account_closure không chặn.
    uniqueIndex('refunds_one_per_top_up_and_kind')
      .on(t.topUpId, t.kind)
      .where(sql`${t.kind} IN ('top_up', 'late_payment')`),
    index('refunds_top_up_id_idx').on(t.topUpId),
    index('refunds_requested_by_idx').on(t.requestedBy),
    index('refunds_status_next_attempt_at_idx').on(t.status, t.nextAttemptAt),
    check('refunds_amount_check', sql`${t.amountVnd} > 0`),
    check('refunds_attempt_count_check', sql`${t.attemptCount} >= 0`),
    check(
      'refunds_requested_by_check',
      sql`${t.kind} = 'account_closure' OR ${t.requestedBy} IS NOT NULL`,
    ),
    check('refunds_completed_check', sql`(${t.status} = 'done') = (${t.completedAt} IS NOT NULL)`),
    check(
      'refunds_gateway_refund_no_check',
      sql`${t.status} <> 'done' OR ${t.gatewayRefundNo} IS NOT NULL OR ${t.confirmedViaQuery}`,
    ),
    check(
      'refunds_confirmed_via_query_check',
      sql`NOT ${t.confirmedViaQuery} OR (${t.status} = 'done' AND ${t.gatewayRefundNo} IS NULL)`,
    ),
    check(
      'refunds_last_error_check',
      sql`${t.lastErrorKind} IS NULL OR ${t.lastAttemptAt} IS NOT NULL`,
    ),
    check(
      'refunds_failure_reason_length_check',
      sql`${t.failureReason} IS NULL OR char_length(${t.failureReason}) BETWEEN 1 AND 1000`,
    ),
    check(
      'refunds_failure_reason_check',
      sql`${t.status} <> 'failed' OR ${t.failureReason} IS NOT NULL`,
    ),
    check('refunds_unfinished_claims_check', sql`${t.unfinishedClaims} >= 0`),
  ],
);

/** Điều chỉnh hoá đơn, tạo sau khi refund done (D5); trạng thái và retry giống e_invoices (STM-7). */
export const invoiceAdjustments = pgTable(
  'invoice_adjustments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    eInvoiceId: bigint('e_invoice_id', { mode: 'number' })
      .notNull()
      .references(() => eInvoices.id, { onDelete: 'restrict' }),
    adjustmentNo: smallint('adjustment_no').notNull(),
    reason: text('reason').notNull(),
    /** Dương = điều chỉnh tăng, âm = giảm. */
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    /** Từ 0015: NULL tới khi issued (trước là NOT NULL DEFAULT now()). */
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    /** Refund đã done sinh ra điều chỉnh này (Refund 1 – 0..1 InvoiceAdjustment). */
    refundId: bigint('refund_id', { mode: 'number' }).references(() => refunds.id),
    status: eInvoiceStatusEnum('status').notNull().default('requested'),
    attemptCount: integer('attempt_count').notNull().default(0),
    lastErrorKind: eInvoiceErrorKindEnum('last_error_kind'),
    lastErrorMessage: text('last_error_message'),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow(),
    /** Số điều chỉnh do nhà cung cấp HĐĐT cấp; bắt buộc khi issued. */
    providerAdjustmentNo: varchar('provider_adjustment_no', { length: 20 }),
    /** Thêm ở 0015 (C2): issued_at nay NULL tới khi issued nên cần thời điểm tạo riêng. */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    /** Lần giữ chỗ liên tiếp chưa ra kết quả (0027, D7); xử lý khi vượt giới hạn: Phần 9. */
    unfinishedClaims: integer('unfinished_claims').notNull().default(0),
  },
  (t) => [
    unique('invoice_adjustments_invoice_adjustment_no_key').on(t.eInvoiceId, t.adjustmentNo),
    unique('invoice_adjustments_refund_id_key').on(t.refundId),
    unique('invoice_adjustments_provider_adjustment_no_key').on(t.providerAdjustmentNo),
    index('invoice_adjustments_status_next_attempt_at_idx').on(t.status, t.nextAttemptAt),
    check('invoice_adjustments_adjustment_no_check', sql`${t.adjustmentNo} >= 1`),
    check('invoice_adjustments_attempt_count_check', sql`${t.attemptCount} >= 0`),
    check(
      'invoice_adjustments_issued_check',
      sql`${t.status} <> 'issued' OR (${t.issuedAt} IS NOT NULL AND ${t.providerAdjustmentNo} IS NOT NULL)`,
    ),
    check(
      'invoice_adjustments_last_error_check',
      sql`${t.lastErrorKind} IS NULL OR ${t.lastAttemptAt} IS NOT NULL`,
    ),
    check(
      'invoice_adjustments_next_attempt_check',
      sql`${t.status} NOT IN ('requested', 'failed') OR ${t.nextAttemptAt} IS NOT NULL`,
    ),
    check('invoice_adjustments_unfinished_claims_check', sql`${t.unfinishedClaims} >= 0`),
  ],
);

/** Tài khoản điểm thưởng — đúng một cho mỗi tài xế. */
export const loyaltyAccounts = pgTable(
  'loyalty_accounts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    /** Dẫn xuất = SUM(loyalty_transactions.points); cập nhật cùng transaction với ledger. */
    pointsBalance: bigint('points_balance', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('loyalty_accounts_driver_id_key').on(t.driverId)],
);

export const loyaltyTransactions = pgTable(
  'loyalty_transactions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    loyaltyAccountId: bigint('loyalty_account_id', { mode: 'number' })
      .notNull()
      .references(() => loyaltyAccounts.id, { onDelete: 'restrict' }),
    entryNo: bigint('entry_no', { mode: 'number' }).notNull(),
    transactionType: loyaltyTransactionTypeEnum('transaction_type').notNull(),
    /** Dương = cộng điểm, âm = trừ điểm. */
    points: bigint('points', { mode: 'number' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    sessionId: bigint('session_id', { mode: 'number' }).references(() => sessions.id),
    topUpId: bigint('top_up_id', { mode: 'number' }).references(() => topUps.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('loyalty_transactions_account_entry_no_key').on(t.loyaltyAccountId, t.entryNo),
    index('loyalty_transactions_session_id_idx').on(t.sessionId),
    index('loyalty_transactions_top_up_id_idx').on(t.topUpId),
    // Một phiên tối đa một dòng earn (migration 0004 của WP3; khớp vào schema TS ở T32 Phần 3).
    uniqueIndex('loyalty_transactions_one_earn_per_session')
      .on(t.sessionId)
      .where(sql`${t.transactionType} = 'earn' AND ${t.sessionId} IS NOT NULL`),
    // Mỗi top-up tối đa một dòng adjust (điểm hết hạn trước lúc cộng tiền, D3 ⊕; 0021).
    uniqueIndex('loyalty_transactions_one_adjust_per_top_up')
      .on(t.topUpId)
      .where(sql`${t.transactionType} = 'adjust' AND ${t.topUpId} IS NOT NULL`),
  ],
);

/**
 * Lần trả thành công mâu thuẫn với kết quả đã ghi trên top-up (migration 0024, T32 Phần 8b, Ân
 * chốt 16/11). Một dòng mỗi (top-up, `vnp_TransactionNo`); `TopUpService.applyLockedResult` ghi
 * bằng `INSERT … ON CONFLICT DO NOTHING` dưới khoá `top_ups` → `credit_accounts`, không đụng
 * `top_ups` (`status`, `late_*`, `exception_kind`). Admin xem ở Billing Exceptions (Phần 10), không
 * có nút hoàn.
 */
export const topUpPaymentConflicts = pgTable(
  'top_up_payment_conflicts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    topUpId: bigint('top_up_id', { mode: 'number' })
      .notNull()
      .references(() => topUps.id),
    /** `vnp_TransactionNo` của lần trả mâu thuẫn (cùng kiểu `top_ups.late_gateway_ref`). */
    gatewayTransactionNo: varchar('gateway_transaction_no', { length: 100 }).notNull(),
    /** Số VNPay thực trừ, VND (`vnp_Amount / 100`) ≥ 0. Gửi lại với số khác không ghi đè. */
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    /** `vnp_PayDate`; thiếu thì `now()` của DB. */
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
    source: paymentResultSourceEnum('source').notNull(),
    reason: topUpPaymentConflictReasonEnum('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    /** Lúc Admin bấm "Đã xử lý" (Phần 10); có ⇔ có `reviewedBy`, bắt buộc `reviewNote`. */
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    /** admins.user_id của Admin đã xử lý (như `refunds.requested_by`). */
    reviewedBy: bigint('reviewed_by', { mode: 'number' }).references(() => admins.userId),
    reviewNote: text('review_note'),
  },
  (t) => [
    unique('top_up_payment_conflicts_top_up_txn_key').on(t.topUpId, t.gatewayTransactionNo),
    index('top_up_payment_conflicts_reviewed_by_idx').on(t.reviewedBy),
    index('top_up_payment_conflicts_unreviewed_idx')
      .on(t.createdAt)
      .where(sql`${t.reviewedAt} IS NULL`),
    check('top_up_payment_conflicts_amount_check', sql`${t.amountVnd} >= 0`),
    check(
      'top_up_payment_conflicts_reviewed_check',
      sql`(${t.reviewedAt} IS NULL) = (${t.reviewedBy} IS NULL)`,
    ),
    check(
      'top_up_payment_conflicts_review_note_check',
      sql`${t.reviewedAt} IS NULL OR btrim(coalesce(${t.reviewNote}, '')) <> ''`,
    ),
  ],
);

/**
 * T228 (migration 0044): Admin đóng tài khoản tài xế đang khoá mà ví còn số dư ≠ 0 → một việc cho
 * CSKH, hiện ở Billing Exceptions (`closed_account_balances`). Đóng không ghi sổ, không tạo refund;
 * "Đã xử lý" chỉ ghi người, lúc, ghi chú. Mỗi tài khoản tối đa một dòng (closed là trạng thái cuối).
 */
export const accountClosureReviews = pgTable(
  'account_closure_reviews',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    creditAccountId: bigint('credit_account_id', { mode: 'number' })
      .notNull()
      .references(() => creditAccounts.id),
    /** Số dư ví lúc đóng (âm được), để đối chiếu; số dư thật vẫn ở `credit_accounts`. */
    balanceVnd: bigint('balance_vnd', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: bigint('created_by', { mode: 'number' })
      .notNull()
      .references(() => admins.userId),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: bigint('resolved_by', { mode: 'number' }).references(() => admins.userId),
    resolutionNote: text('resolution_note'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('account_closure_reviews_user_id_key').on(t.userId),
    index('account_closure_reviews_credit_account_idx').on(t.creditAccountId),
    index('account_closure_reviews_created_by_idx').on(t.createdBy),
    index('account_closure_reviews_resolved_by_idx').on(t.resolvedBy),
    index('account_closure_reviews_open_idx')
      .on(t.createdAt)
      .where(sql`${t.resolvedAt} IS NULL`),
    check('account_closure_reviews_balance_check', sql`${t.balanceVnd} <> 0`),
    check(
      'account_closure_reviews_resolved_check',
      sql`(${t.resolvedAt} IS NULL AND ${t.resolvedBy} IS NULL AND ${t.resolutionNote} IS NULL)
        OR (${t.resolvedAt} IS NOT NULL AND ${t.resolvedBy} IS NOT NULL
          AND btrim(coalesce(${t.resolutionNote}, '')) <> '')`,
    ),
  ],
);

/**
 * T233 (migration 0050): điều chỉnh credit thủ công của Admin. Dưới ngưỡng ghi sổ ngay (`applied`,
 * `decided_*` NULL); trên ngưỡng chờ Admin khác duyệt. Dòng sổ (`adjustment`, `manual`) chỉ ghi qua
 * `CreditLedgerService.post`, nối bằng `credit_transaction_id`. Khoá bảng này trước `credit_accounts`.
 */
export const creditAdjustments = pgTable(
  'credit_adjustments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    creditAccountId: bigint('credit_account_id', { mode: 'number' })
      .notNull()
      .references(() => creditAccounts.id),
    /** Dương = cộng, âm = trừ; |amount| > ngưỡng → chờ duyệt. */
    amountVnd: bigint('amount_vnd', { mode: 'number' }).notNull(),
    reasonCode: manualAdjustmentReasonEnum('reason_code').notNull(),
    note: text('note').notNull(),
    status: creditAdjustmentStatusEnum('status').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdBy: bigint('created_by', { mode: 'number' })
      .notNull()
      .references(() => admins.userId),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Admin duyệt / từ chối; duyệt phải khác người tạo, tự từ chối được (= huỷ). */
    decidedBy: bigint('decided_by', { mode: 'number' }).references(() => admins.userId),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    creditTransactionId: bigint('credit_transaction_id', { mode: 'number' }).references(
      () => creditTransactions.id,
    ),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('credit_adjustments_idempotency_key_key').on(t.idempotencyKey),
    unique('credit_adjustments_credit_transaction_id_key').on(t.creditTransactionId),
    index('credit_adjustments_user_id_idx').on(t.userId, t.createdAt),
    index('credit_adjustments_credit_account_id_idx').on(t.creditAccountId),
    index('credit_adjustments_created_by_idx').on(t.createdBy),
    index('credit_adjustments_decided_by_idx')
      .on(t.decidedBy)
      .where(sql`${t.decidedBy} IS NOT NULL`),
    index('credit_adjustments_status_created_idx').on(t.status, t.createdAt),
    check('credit_adjustments_amount_check', sql`${t.amountVnd} <> 0`),
    check(
      'credit_adjustments_note_check',
      sql`${t.note} = btrim(${t.note}) AND char_length(${t.note}) BETWEEN 10 AND 500`,
    ),
    check(
      'credit_adjustments_decision_note_check',
      sql`${t.decisionNote} IS NULL OR (${t.decisionNote} = btrim(${t.decisionNote})
        AND char_length(${t.decisionNote}) BETWEEN 1 AND 500)`,
    ),
    check(
      'credit_adjustments_idempotency_key_check',
      sql`char_length(${t.idempotencyKey}) BETWEEN 8 AND 64`,
    ),
    check(
      'credit_adjustments_applied_check',
      sql`(${t.status} = 'applied') = (${t.creditTransactionId} IS NOT NULL)`,
    ),
    check(
      'credit_adjustments_decided_check',
      sql`(${t.decidedBy} IS NULL) = (${t.decidedAt} IS NULL)
        AND (${t.status} <> 'pending_approval' OR ${t.decidedBy} IS NULL)
        AND (${t.status} <> 'rejected' OR (${t.decidedBy} IS NOT NULL AND ${t.decisionNote} IS NOT NULL))
        AND (${t.decisionNote} IS NULL OR ${t.status} = 'rejected')`,
    ),
    check(
      'credit_adjustments_four_eyes_check',
      sql`${t.status} <> 'applied' OR ${t.decidedBy} IS NULL OR ${t.decidedBy} <> ${t.createdBy}`,
    ),
  ],
);

/**
 * T233 (migration 0050): mỗi chuyển `top_ups.status` / `refunds.status` một dòng, cùng transaction
 * (billing/payment-status-events.ts). Chỉ thêm, không sửa (không `updated_at`). `ref_id` đa hình nên
 * không có FK.
 */
export const paymentStatusEvents = pgTable(
  'payment_status_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kind: paymentStatusEventKindEnum('kind').notNull(),
    refId: bigint('ref_id', { mode: 'number' }).notNull(),
    /** NULL khi tạo. Text + CHECK theo `kind` vì `top_up_status` và `refund_status` khác enum. */
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    source: paymentStatusEventSourceEnum('source').notNull(),
    actorUserId: bigint('actor_user_id', { mode: 'number' }).references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('payment_status_events_ref_idx').on(t.kind, t.refId, t.at),
    index('payment_status_events_actor_user_id_idx')
      .on(t.actorUserId)
      .where(sql`${t.actorUserId} IS NOT NULL`),
    check(
      'payment_status_events_status_check',
      sql`(${t.kind} = 'top_up'
          AND ${t.toStatus} IN ('pending', 'credited', 'failed', 'expired', 'refunded')
          AND (${t.fromStatus} IS NULL
            OR ${t.fromStatus} IN ('pending', 'credited', 'failed', 'expired', 'refunded')))
        OR (${t.kind} = 'refund'
          AND ${t.toStatus} IN ('requested', 'done', 'failed')
          AND (${t.fromStatus} IS NULL OR ${t.fromStatus} IN ('requested', 'done', 'failed')))`,
    ),
    check(
      'payment_status_events_change_check',
      sql`${t.fromStatus} IS NULL OR ${t.fromStatus} <> ${t.toStatus}`,
    ),
    check(
      'payment_status_events_create_check',
      sql`${t.fromStatus} IS NOT NULL OR ${t.source} IN ('create', 'admin', 'system')`,
    ),
    check(
      'payment_status_events_actor_check',
      sql`CASE WHEN ${t.source} IN ('create', 'admin') THEN ${t.actorUserId} IS NOT NULL
        ELSE ${t.actorUserId} IS NULL END`,
    ),
  ],
);
