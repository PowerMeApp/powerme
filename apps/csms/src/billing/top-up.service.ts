import { availableCreditSql, unresolvedRfidSql } from '../sessions/credit-availability.js';
/**
 * TopUpService — SD-2a: tài xế tạo top-up VNPay (T32 Phần 5, decisions D2); SD-2b: IPN cộng tiền
 * (T32 Phần 6, D3).
 *
 * Phần 5: `quote`, `create`, `get` — không ghi sổ cái, không trừ điểm, không hẹn timeout; `create`
 * đặt `next_attempt_at = expires_at + 2 phút` cho vòng quét querydr của Phần 8 (D7, T127).
 * Phần 6: `applyPaymentResult` — chỉ IPN có chữ ký hợp lệ mới cộng tiền (nguyên tắc 1); khoá
 * `top_ups` → `credit_accounts` → `loyalty_accounts` (thứ tự cố định ở mọi đường cộng tiền).
 * Phần 8 (SD-2d, D4): vòng quét `top-up-timeout` (`BackgroundWork`, giữ chỗ bằng lease D7) gọi
 * `onPendingTimeout` → querydr ngoài transaction → áp kết quả; `recheckTopUp` cho nút "Kiểm tra
 * lại" của Admin (route ở Phần 10). IPN, querydr và recheck ghi kết quả qua MỘT hàm
 * `applyLockedResult` (chỗ duy nhất ghi `credited`, `failed`, `expired`, khoản trễ, `loyalty_error`).
 * Phần 8b (theo review #143, Ân chốt 16/11): VNPay báo đã trả mà không cộng được (số thực trừ khác
 * `amount_paid_vnd`, hoặc tài khoản `closed`) khi còn `pending` → `failed` + khoản trễ (STM-4 #8);
 * khoản trễ luôn ghi số VNPay thực trừ; log `ipn_applied` / `querydr_applied` sau commit.
 * Phần 8b bổ sung (Ân chốt 16/11, migration 0024): lần trả thành công mâu thuẫn ghi một dòng
 * `top_up_payment_conflicts` (không đụng `top_ups`), log `${source}_conflicting_result` sau commit.
 * Phần 7 (SD-2c, Khang chốt 17/11): nhánh `credited` của `applyLockedResult` tạo dòng `e_invoices`
 * (`EInvoiceService.requestForTopUp`) trong CÙNG transaction cộng tiền; sau commit chỉ `kickIssue`.
 *
 * Ba lớp chống trùng (nguyên tắc 2 của billing):
 *   1. Idempotency-Key theo tài khoản + `request_hash` (migration 0019);
 *   2. khoá `credit_accounts … FOR UPDATE` trước mọi kiểm tra: hai request cùng tài xế chạy nối
 *      tiếp, request sau thấy dòng của request trước (cùng key) hoặc top-up pending (khác key); cả
 *      Admin đóng tài khoản (T228, ví vẫn `active`) cũng xếp hàng ở khoá này, nên `users = closed` đọc
 *      sau khoá → `account_closed`;
 *   3. UNIQUE `top_ups_account_idempotency_key_key` và partial UNIQUE
 *      `top_ups_one_pending_per_account_key`: nếu vẫn lọt 23505 (dòng ghi ngoài API) thì chạy lại
 *      transaction một lần, lần đó trả kết quả như bước 2 / bước 4, không ném 500.
 */
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DB, Db } from '../db/db.module.js';
import { BackgroundWork, BackgroundWorkRunner } from './background-work.js';
import { BACKGROUND_WORK_CONFIG, BackgroundWorkConfig } from './background-work.config.js';
import {
  AdminReviewRejected,
  LoyaltyLedgerCorrupt,
  RedemptionRejected,
  RefundNotAllowed,
  TopUpRejected,
} from './billing-errors.js';
import { CreditAccountStatus, CreditLedgerService, LedgerClient } from './credit-ledger.service.js';
import { LeasedRow, lockLeased, runLeasedBatch } from './due-rows.js';
import { EInvoiceService } from './e-invoice.service.js';
import { computeQuote } from './loyalty-lots.js';
import { LoyaltyService } from './loyalty.service.js';
import type { RefundStatus } from './refund-state-machine.js';
import { recordPaymentStatusEvent, resultEventSource } from './payment-status-events.js';
import { RefundService } from './refund.service.js';
import {
  ConflictReason,
  NotCreditableReason,
  TOP_UP_STATUSES,
  TopUpGuards,
  TopUpOutcome,
  TopUpStateMachine,
  TopUpStatus,
} from './top-up-state-machine.js';
import {
  classifyIpn,
  IpnResultKind,
  newGatewayReference,
  parseVnpDate,
  QueryResult,
  VnpayAdapter,
} from './vnpay.adapter.js';

/** D7: top-up pending hết hạn thanh toán sau 15 phút (`expires_at = now() + PENDING_TIMEOUT_MS`). */
export const PENDING_TIMEOUT_MS = 15 * 60 * 1000;
/**
 * T127 / D4: lần querydr đầu tiên lúc `expires_at + 2 phút` (IPN đang trên đường vẫn kịp tới).
 * `create` ghi `next_attempt_at = expires_at + QUERYDR_FIRST_DELAY_MS`; các mốc sau ở
 * `QUERYDR_SCHEDULE_MIN`. Mọi chỗ rời `pending` đặt `next_attempt_at = NULL`.
 */
export const QUERYDR_FIRST_DELAY_MS = 2 * 60 * 1000;
/**
 * Lịch querydr (T117 / D4 ⊕ ĐIỀU KIỆN, T127; T32 Phần 8, đổi ở 8c 19/11): các mốc tính **từ
 * `expires_at`**, phút. Kết quả chưa ngã ngũ → mốc kế = mốc nhỏ nhất có `expires_at + mốc > now()`
 * (đồng hồ DB). Không suy "lần thứ mấy" từ `next_attempt_at` vì lease ghi đè cột này. Không còn mốc
 * → hết lịch → `expired`.
 *
 * Bỏ +5 của lịch cũ `[2, 5, 10, 20, 40, 60]`: sandbox VNPay trả RC `94` (yêu cầu trùng) khi hỏi lại
 * cùng giao dịch trong khoảng ≤ 4,5 phút; cách 11 phút trở lên thì không bị chặn (thử 16/11). Các mốc
 * sau cách nhau ≥ 13 phút.
 */
export const QUERYDR_SCHEDULE_MIN: readonly number[] = [2, 15, 30, 45, 60];
/**
 * Mốc thêm (phút từ `expires_at`), CHỈ khi lần hỏi ở mốc +60 (`now() >= expires_at + 60 phút`) trả
 * RC `94`: lần đó bị VNPay chặn vì trùng, chưa phải câu trả lời. Ở +75 mà vẫn chưa ngã ngũ thì hết
 * lịch theo luật thường (TS 04 / 07 → `unresolved_*`), không có +90. RC `94` chưa xác thực chữ ký
 * cũng được nhận, chỉ để hẹn thêm lần này (D4, T32 Phần 8c).
 */
export const QUERYDR_RC94_EXTRA_MIN = 75;
if (QUERYDR_SCHEDULE_MIN[0]! * 60_000 !== QUERYDR_FIRST_DELAY_MS) {
  throw new Error('top-up: mốc querydr đầu phải bằng QUERYDR_FIRST_DELAY_MS');
}
if (QUERYDR_RC94_EXTRA_MIN <= QUERYDR_SCHEDULE_MIN[QUERYDR_SCHEDULE_MIN.length - 1]!) {
  throw new Error('top-up: mốc RC 94 phải sau mốc querydr cuối');
}
/** Tên `BackgroundWork` của vòng quét top-up quá hạn (D7). */
export const TOP_UP_TIMEOUT_WORK = 'top-up-timeout';
/** BR-P22 theo ADR-0013: mỗi lần nạp 50.000–2.000.000 VND, số dư sau nạp ≤ 5.000.000 VND. */
export const TOP_UP_MIN_VND = 50_000;
export const TOP_UP_MAX_VND = 2_000_000;
export const BALANCE_MAX_VND = 5_000_000;
/** Số lần sinh lại `gateway_reference` khi trùng UNIQUE (36^14 khả năng, gần như không xảy ra). */
export const GATEWAY_REFERENCE_ATTEMPTS = 5;

export interface CreateTopUpInput {
  amountVnd: number;
  /** Bỏ trống = 0 (không dùng điểm). */
  pointsToRedeem?: number;
}

export interface TopUpView {
  topUpId: number;
  status: TopUpStatus;
  amountVnd: number;
  pointsRedeemed: number;
  pointsDiscountVnd: number;
  amountPaidVnd: number;
  createdAt: Date;
  expiresAt: Date;
  /** Chỉ có khi `status = pending` và chưa quá `expires_at`; còn lại null. */
  paymentUrl: string | null;
}

export interface TopUpQuote {
  /** Điểm còn sống (D11), không phải `points_balance`. */
  pointsAvailable: number;
  /** Số điểm tối đa dùng được cho số tiền này; 0 khi dưới 500 điểm (không phải lỗi). */
  maxPoints: number;
  maxDiscountVnd: number;
}

/**
 * `request_hash` = sha256 hex của `JSON.stringify([amount_vnd, points_to_redeem])` — đúng cách băm
 * của `sessions/driver-charging.service.ts` (inline, không export). Chỉ băm giá trị tài xế gửi
 * sau chuẩn hoá (`points_to_redeem` bỏ trống → 0), không băm giá trị server tính.
 */
export function topUpRequestHash(amountVnd: number, pointsToRedeem = 0): string {
  return createHash('sha256')
    .update(JSON.stringify([amountVnd, pointsToRedeem]))
    .digest('hex');
}

/** RspCode trả VNPay (tài liệu PAY 2.1.0; câu Message theo code mẫu PHP). */
export type IpnRspCode = '00' | '01' | '02' | '04' | '97' | '99';
export interface IpnReply {
  RspCode: IpnRspCode;
  Message: string;
}
const IPN_MESSAGE: Record<IpnRspCode, string> = {
  '00': 'Confirm Success',
  '01': 'Order not found',
  '02': 'Order already confirmed',
  '04': 'invalid amount',
  '97': 'Invalid signature',
  '99': 'Unknow error',
};
export function ipnReply(code: IpnRspCode): IpnReply {
  return { RspCode: code, Message: IPN_MESSAGE[code] };
}

/**
 * Kết quả đã commit của IPN / querydr / recheck; truyền cho `afterPaymentCommitted` (Phần 7: chỉ
 * `credited` mới có hoá đơn, dòng tạo trong transaction; sau commit chỉ đánh thức việc xuất hoá đơn).
 * `expired` từ Phần 8 (vòng quét). `not_creditable` (Phần 8b, STM-4 #8): đã trả nhưng không cộng
 * được → `failed` + khoản trễ; không hoá đơn.
 */
export interface PaymentResultCommitted {
  topUpId: number;
  outcome: 'credited' | 'failed' | 'late_payment' | 'expired' | 'not_creditable';
  /** Chỉ có khi `outcome = 'not_creditable'`. */
  reason?: NotCreditableReason;
}

/** Dòng `top_ups` đã khoá FOR UPDATE, đủ cột cho `applyLockedResult`. */
type LockedTopUpRow = {
  id: string;
  status: TopUpStatus;
  credit_account_id: string;
  gateway_reference: string;
  amount_vnd: string;
  amount_paid_vnd: string;
  points_redeemed: number;
  gateway_transaction_no: string | null;
  late_gateway_ref: string | null;
  late_amount_vnd: string | null;
};

type RecheckTopUpRow = LockedTopUpRow & {
  created_at: Date;
  exception_kind: string | null;
  exception_reviewed_at: Date | null;
};

const LOCKED_COLS = `id, status, credit_account_id, gateway_reference, amount_vnd, amount_paid_vnd,
  points_redeemed, gateway_transaction_no, late_gateway_ref, late_amount_vnd`;

type ResultSource = 'ipn' | 'querydr' | 'recheck';

/** Dòng `credit_accounts` đã khoá FOR UPDATE. */
type LockedAccount = { id: string; driver_id: string; status: CreditAccountStatus };

/** Kết quả thanh toán đã chuẩn hoá, áp lên dòng đã khoá (IPN, querydr, recheck dùng chung). */
type LockedResult =
  | {
      event: 'PAYMENT_SUCCEEDED';
      transactionNo: string;
      payDate: Date | null;
      /** Số VNPay thực trừ, **VND** (`vnp_Amount / 100`; `vnp_Amount` luôn chia hết cho 100). */
      amountVnd: number;
    }
  | { event: 'PAYMENT_FAILED' }
  | {
      event: 'TIMEOUT_NOT_PAID';
      exceptionKind?: 'unresolved_04' | 'unresolved_07' | 'retry_exhausted';
    };

/** Trường log `ipn_applied` / `querydr_applied` / `payment_not_creditable` (ghi sau commit). */
interface AppliedLog {
  top_up_id: number;
  gateway_reference: string;
  outcome: PaymentResultCommitted['outcome'];
  vnp_TransactionNo: string | null;
  /**
   * `not_creditable`: lý do không cộng được. `retry_exhausted` (Phần 8c): `expired` do hết lượt giữ
   * chỗ, KHÔNG có querydr nào ra kết quả (log vẫn tên `querydr_applied`).
   */
  reason?: NotCreditableReason | 'retry_exhausted';
  amount_paid_vnd: number;
  late_amount_vnd?: number;
}

/** Log `${source}_conflicting_result`, ghi sau commit. */
interface ConflictLog {
  /** `log` chỉ khi VNPay gửi lại cùng giao dịch mâu thuẫn đã ghi, cùng số tiền. */
  level: 'error' | 'log';
  fields: Record<string, unknown>;
}

interface Applied {
  outcome: TopUpOutcome;
  /** Có khi đã ghi gì đó lên `top_ups`; luôn đi cùng `log`. */
  committed?: PaymentResultCommitted;
  log?: AppliedLog;
  /** Có khi `outcome = 'conflicting_result'`. */
  conflictLog?: ConflictLog;
}

/**
 * Kết quả quyết định hoàn (D1): refund đã tạo `requested`, chờ CSKH hoàn trên cổng merchant rồi Admin
 * ghi nhận (`RefundService.confirmDone`). Route trả 202.
 */
export interface RefundDecision {
  refundId: number;
  status: 'requested';
  /** `refunds.amount_vnd`: số CSKH hoàn trên cổng (`amount_paid_vnd` hoặc `late_amount_vnd`). */
  amountVnd: number;
}

/** Kết quả `recheckTopUp` (nút "Kiểm tra lại" của Admin, route ở Phần 10). */
export type RecheckResult =
  | {
      result: 'not_eligible';
      reason: 'not_found' | 'not_expired' | 'no_unresolved_exception' | 'already_reviewed';
    }
  | { result: 'late_payment_recorded' }
  | { result: 'already_recorded' }
  | { result: 'conflicting_result' }
  | { result: 'not_paid' }
  | {
      result: 'still_unresolved';
      reason: string;
      responseCode?: string;
      transactionStatus?: string;
    };

/** Kết quả `markExceptionReviewed` (Phần 10a). */
export interface ExceptionReviewed {
  exceptionKind: string;
  reviewedAt: Date;
  /** true = đã xem từ trước, `reviewedAt` là mốc cũ. */
  alreadyReviewed: boolean;
}

/** Kết quả `markConflictReviewed` (Phần 10a). */
export interface ConflictReviewed {
  reviewedAt: Date;
  reviewedBy: number;
  reviewNote: string;
}

type RecheckIneligible = Extract<RecheckResult, { result: 'not_eligible' }>['reason'];

function recheckIneligible(row: RecheckTopUpRow | undefined): RecheckIneligible | null {
  if (!row) return 'not_found';
  if (row.status !== 'expired') return 'not_expired';
  if (
    row.exception_kind !== 'unresolved_04' &&
    row.exception_kind !== 'unresolved_07' &&
    row.exception_kind !== 'retry_exhausted'
  )
    return 'no_unresolved_exception';
  if (row.exception_reviewed_at !== null) return 'already_reviewed';
  return null;
}

/** Lý do chưa ngã ngũ đáng warn / error (bảng 3.1: không tin response; hoặc VNPay trả lạ). */
const QUERY_WARN_REASONS = new Set(['signature', 'tmn_code', 'txn_ref']);
const QUERY_ERROR_REASONS = new Set(['transaction_type']);

interface IpnInput {
  ref: string;
  amountRaw: string;
  kind: IpnResultKind;
  oneZero: boolean;
  transactionNo: string;
}

interface TopUpRow {
  id: string;
  status: TopUpStatus;
  amount_vnd: string;
  points_redeemed: number;
  points_discount_vnd: string;
  amount_paid_vnd: string;
  gateway_reference: string;
  created_at: Date;
  expires_at: Date;
  request_hash: string | null;
  /** `status = 'pending' AND expires_at > now()`, tính bằng đồng hồ DB. */
  payable: boolean;
}

const cols = (t: string) =>
  `${t}.id, ${t}.status, ${t}.amount_vnd, ${t}.points_redeemed, ${t}.points_discount_vnd,
   ${t}.amount_paid_vnd, ${t}.gateway_reference, ${t}.created_at, ${t}.expires_at, ${t}.request_hash,
   (${t}.status = 'pending' AND ${t}.expires_at > now()) AS payable`;

/** 23505 trên hai ràng buộc chống trùng của 0019 → đọc lại thay vì 500. */
const RACE_CONSTRAINTS = new Set([
  'top_ups_account_idempotency_key_key',
  'top_ups_one_pending_per_account_key',
]);

function uniqueViolation(error: unknown): string | null {
  const e = error as { code?: string; constraint?: string } | null;
  return e && e.code === '23505' ? (e.constraint ?? '') : null;
}

const REDEMPTION_CODE = {
  below_minimum: 'points_below_minimum',
  insufficient_points: 'points_unavailable',
  exceeds_cap: 'points_exceed_cap',
} as const;

@Injectable()
export class TopUpService implements BackgroundWork, OnModuleInit {
  /** `BackgroundWork.name` của vòng quét top-up quá hạn (D7). */
  readonly name = TOP_UP_TIMEOUT_WORK;
  private readonly stm = new TopUpStateMachine();
  private readonly logger = new Logger(TopUpService.name);
  private warnedUnconfigured = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: CreditLedgerService,
    private readonly loyalty: LoyaltyService,
    private readonly vnpay: VnpayAdapter,
    // Phần 8. Tuỳ chọn để test Phần 5/6 dựng service bằng 4 tham số như cũ.
    @Optional() private readonly runner?: BackgroundWorkRunner,
    @Optional()
    @Inject(BACKGROUND_WORK_CONFIG)
    private readonly workConfig?: BackgroundWorkConfig,
    // Phần 7. Tuỳ chọn để test Phần 5–8b dựng service như cũ (không tạo hoá đơn); BillingModule luôn
    // tiêm (test đăng ký `e-invoice-issue` kiểm việc này).
    @Optional() private readonly eInvoices?: EInvoiceService,
    // Phần 9a. Tuỳ chọn để test dựng service không cần hoàn tiền; thiếu thì `refund` /
    // `refundLatePayment` ném `refund_service_unavailable` trước khi mở transaction.
    @Optional() private readonly refunds?: RefundService,
  ) {}

  /** Luôn đăng ký, kể cả khi `BILLING_WORKER_ENABLED=false` (billing/CLAUDE.md). */
  onModuleInit(): void {
    this.runner?.register(this);
  }

  /**
   * Vòng quét top-up quá hạn (SD-2d, D7): `status = 'pending' AND next_attempt_at <= now()`, giữ chỗ
   * từng dòng bằng `runLeasedBatch` rồi `onPendingTimeout`. VNPay chưa cấu hình → không giữ chỗ dòng
   * nào, trả 0 (warn một lần mỗi tiến trình: cấu hình chỉ đọc lúc khởi động).
   */
  async runDue(limit: number, signal: AbortSignal): Promise<number> {
    if (!this.workConfig) throw new Error('top_up_timeout_missing_config');
    if (!this.vnpay.configured) {
      if (!this.warnedUnconfigured) {
        this.warnedUnconfigured = true;
        this.log('warn', 'top_up_timeout_unconfigured', {
          detail: 'thiếu VNPAY_TMN_CODE / VNPAY_HASH_SECRET, top-up pending quá hạn giữ nguyên',
        });
      }
      return 0;
    }
    return runLeasedBatch(
      this.db.$client,
      {
        table: 'top_ups',
        statuses: ['pending'],
        leaseMs: this.workConfig.leaseMs,
        limit,
        onExhausted: (locked, c) => this.onClaimsExhausted(c, locked as LockedTopUpRow),
      },
      (row) => this.onPendingTimeout(row, signal),
      signal,
      this.logger,
    );
  }

  /**
   * SD-2d `onPendingTimeout` cho MỘT dòng đã giữ chỗ (tx1 của `runLeasedBatch`): querydr ngoài
   * transaction → tx2 `lockLeased` (`null` = IPN đã chốt / mất lease → bỏ kết quả) → khoá
   * `credit_accounts` → áp kết quả theo bảng 3.1. Chưa ngã ngũ → hẹn mốc kế; hết lịch → `expired`
   * (+ `unresolved_04/07` khi lần cuối là TS 04 / 07).
   */
  async onPendingTimeout(row: LeasedRow, signal?: AbortSignal): Promise<void> {
    const top = (
      await this.db.$client.query<{ gateway_reference: string; created_at: Date }>(
        'SELECT gateway_reference, created_at FROM top_ups WHERE id = $1',
        [row.id],
      )
    ).rows[0];
    if (!top) return;
    const result = await this.vnpay.queryTransaction(
      { gatewayReference: top.gateway_reference, createdAt: top.created_at },
      signal,
    );
    // Đang shutdown: không ghi gì, lease hết hạn thì dòng tự đến hạn lại.
    if (signal?.aborted) return;
    this.logQueryResult('querydr', row.id, top.gateway_reference, result);

    const applied = await this.transaction(async (c) => {
      const locked = await lockLeased<LockedTopUpRow>(c, 'top_ups', row);
      // Token = lease của mình. Mọi đường rời pending đặt next_attempt_at = NULL, nên còn khớp token
      // nghĩa là dòng vẫn pending; không khớp (IPN đã chốt, runner khác lấy lại) → bỏ kết quả.
      if (!locked) {
        this.log('log', 'querydr_lease_lost', { top_up_id: row.id, kind: result.kind });
        return undefined;
      }
      const account = await this.lockAccount(c, locked.credit_account_id);
      const r = await this.timeoutResult(c, locked, result);
      if (!r) return undefined;
      return this.applyLockedResult(c, locked, account, r, 'querydr', {
        vnp_TransactionNo: result.kind === 'paid' ? result.transactionNo : null,
      });
    });
    if (applied?.log) this.logApplied('querydr', applied.log);
    if (applied?.conflictLog) this.logConflict('querydr', applied.conflictLog);
    if (applied?.committed)
      await this.afterCommit(applied.committed, 'top_up_timeout_after_commit_failed');
  }

  /**
   * Hết lượt giữ chỗ (T32 Phần 8c, D7): vòng quét giữ chỗ dòng quá `UNFINISHED_CLAIM_LIMIT` lần liên
   * tiếp mà không ra kết quả (querydr / tx2 ném, sập). Chạy trong tx riêng của `runLeasedBatch`, dòng
   * đã khoá bằng lease; KHÔNG querydr. `pending → expired` (STM-4 #4, `TIMEOUT_NOT_PAID`) +
   * `exception_kind = 'retry_exhausted'` qua `applyLockedResult` (đặt `completed_at`,
   * `next_attempt_at = NULL`). Không giữ `pending`: tài xế sẽ bị chặn tạo top-up mới tới khi có
   * Admin. IPN thành công tới sau đó → khoản trễ; Admin "Kiểm tra lại" được (`recheckTopUp`).
   * Trả việc sau commit (log + `afterPaymentCommitted`) cho `runLeasedBatch` chạy sau COMMIT.
   */
  private async onClaimsExhausted(
    c: PoolClient,
    locked: LockedTopUpRow & { unfinished_claims?: number },
  ): Promise<(() => Promise<void>) | void> {
    const account = await this.lockAccount(c, locked.credit_account_id);
    const applied = await this.applyLockedResult(
      c,
      locked,
      account,
      { event: 'TIMEOUT_NOT_PAID', exceptionKind: 'retry_exhausted' },
      'querydr',
    );
    return async () => {
      this.log('warn', 'top_up_retry_exhausted', {
        top_up_id: Number(locked.id),
        gateway_reference: locked.gateway_reference,
        unfinished_claims: locked.unfinished_claims ?? null,
        outcome: applied.outcome,
      });
      if (applied.log) this.logApplied('querydr', applied.log);
      if (applied.committed)
        await this.afterCommit(applied.committed, 'top_up_timeout_after_commit_failed');
    };
  }

  /**
   * Admin hoàn top-up (SD-2e phần 1, D1; route ở Phần 10). Một transaction, khoá `top_ups` →
   * `credit_accounts`. Theo SD-2e (Khang chốt 23/11): sổ cái và guard dùng `amount_vnd` (số đã cộng
   * vào ví), CSKH hoàn `amount_paid_vnd` (tiền thật) trên cổng merchant, điểm trả lại riêng; nên ví về đúng như trước
   * khi nạp, tài xế không giữ phần giảm giá.
   *
   * `amount_paid_vnd` luôn > 0 với top-up tạo qua API: BR-P35 giảm tối đa 50 % (`computeQuote`, đường
   * duy nhất có điểm) và BR-P22 nạp tối thiểu 50.000, nên số trả ≥ 25.000. CHECK `top_ups_amount_check`
   * tự nó cho phép 0, nên dòng ghi ngoài API có số 0 → ném `refund_invalid_paid_amount`, rollback.
   *
   * Hoàn tiền thủ công (D1): không cần cấu hình VNPay, không gọi VNPay.
   *
   * @throws RefundNotAllowed `not_found` / `account_closed` / `not_refundable` /
   *   `insufficient_available_balance`, không ghi gì
   * @throws Error `refund_invalid_paid_amount` — dữ liệu sai, không ghi gì
   */
  async refund(topUpId: number, adminId: number): Promise<RefundDecision> {
    const refunds = this.requireRefundable();
    const created = await this.transaction(async (c) => {
      const top = (
        await c.query<LockedTopUpRow>(
          `SELECT ${LOCKED_COLS} FROM top_ups WHERE id = $1 FOR UPDATE`,
          [topUpId],
        )
      ).rows[0];
      if (!top) throw new RefundNotAllowed('not_found');
      const account = await this.lockAccount(c, top.credit_account_id);
      if (account.status === 'closed') throw new RefundNotAllowed('account_closed');
      if (top.status !== 'credited') throw new RefundNotAllowed('not_refundable');
      if (Number(top.amount_paid_vnd) <= 0)
        throw new Error(`refund_invalid_paid_amount: top_up ${topUpId}`);
      const amountVnd = Number(top.amount_vnd);
      // Cùng công thức `sessions/card-eligibility.ts`, đọc dưới khoá `credit_accounts`.
      const available = (
        await c.query<{ available_vnd: string; unresolved: string }>(
          `SELECT ${availableCreditSql('a.driver_id', 'a.balance_vnd')} AS available_vnd,
             ${unresolvedRfidSql('a.driver_id')} AS unresolved
           FROM credit_accounts a WHERE a.id = $1`,
          [account.id],
        )
      ).rows[0]!;
      const step = this.stm.apply(top.status, 'ADMIN_REFUND', {
        balanceCoversAmount:
          Number(available.unresolved) === 0 &&
          BigInt(available.available_vnd) >= BigInt(amountVnd),
      });
      if (step.outcome === 'rejected') throw new RefundNotAllowed('insufficient_available_balance');
      await c.query(
        `UPDATE top_ups SET status = $2::top_up_status, refunded_at = now(), updated_at = now()
         WHERE id = $1`,
        [topUpId, step.to],
      );
      await recordPaymentStatusEvent(c, {
        kind: 'top_up',
        refId: topUpId,
        from: top.status,
        to: step.to,
        source: 'admin',
        actorUserId: adminId,
      });
      await this.ledger.post(c, Number(account.id), 'refund', -amountVnd, { topUpId });
      if (Number(top.points_redeemed) > 0)
        await this.loyalty.restoreForTopUp(c, Number(account.driver_id), topUpId);
      const refundAmountVnd = Number(top.amount_paid_vnd);
      const refundId = await refunds.create(c, {
        topUpId,
        kind: 'top_up',
        amountVnd: refundAmountVnd,
        requestedBy: adminId,
      });
      return { refundId, amountVnd: refundAmountVnd };
    });
    this.logRefundRequested(created.refundId, topUpId, adminId, 'top_up');
    return { refundId: created.refundId, status: 'requested', amountVnd: created.amountVnd };
  }

  /**
   * Admin hoàn khoản trễ (D1, D4; route ở Phần 10): không ghi sổ cái, không đụng điểm, không đổi
   * `top_ups.status`; cho phép cả tài khoản `closed`. Số tiền = `late_amount_vnd`.
   *
   * @throws RefundNotAllowed `not_found` / `no_late_payment` /
   *   `already_requested`, không ghi gì
   */
  async refundLatePayment(topUpId: number, adminId: number): Promise<RefundDecision> {
    const refunds = this.requireRefundable();
    let created: { refundId: number; amountVnd: number };
    try {
      created = await this.transaction(async (c) => {
        const top = (
          await c.query<LockedTopUpRow>(
            `SELECT ${LOCKED_COLS} FROM top_ups WHERE id = $1 FOR UPDATE`,
            [topUpId],
          )
        ).rows[0];
        if (!top) throw new RefundNotAllowed('not_found');
        if (top.late_gateway_ref === null || top.late_amount_vnd === null)
          throw new RefundNotAllowed('no_late_payment');
        const amountVnd = Number(top.late_amount_vnd);
        const refundId = await refunds.create(c, {
          topUpId,
          kind: 'late_payment',
          amountVnd,
          requestedBy: adminId,
        });
        return { refundId, amountVnd };
      });
    } catch (error) {
      if (uniqueViolation(error) === 'refunds_one_per_top_up_and_kind')
        throw new RefundNotAllowed('already_requested');
      throw error;
    }
    this.logRefundRequested(created.refundId, topUpId, adminId, 'late_payment');
    return { refundId: created.refundId, status: 'requested', amountVnd: created.amountVnd };
  }

  /**
   * Điều kiện trước khi mở transaction: thiếu RefundService là lỗi lắp ghép, không được bỏ qua im
   * lặng. Không kiểm cấu hình VNPay: hoàn tiền thủ công không gọi VNPay (D1).
   */
  private requireRefundable(): RefundService {
    if (!this.refunds) throw new Error('refund_service_unavailable');
    return this.refunds;
  }

  /** Sau commit: log có cấu trúc kèm `admin_id` (chưa có bảng audit). */
  private logRefundRequested(
    refundId: number,
    topUpId: number,
    adminId: number,
    kind: 'top_up' | 'late_payment',
  ): void {
    this.log('log', 'refund_requested', {
      refund_id: refundId,
      top_up_id: topUpId,
      admin_id: adminId,
      kind,
    });
  }

  /**
   * "Kiểm tra lại" của Admin (chốt Khang 14/11; route, phân quyền, audit ở Phần 10). Chỉ cho top-up
   * `expired` có `exception_kind` `unresolved_04` / `unresolved_07` / `retry_exhausted` (Phần 8c)
   * chưa `exception_reviewed_at`.
   * querydr ngoài transaction, rồi khoá `top_ups` → `credit_accounts`, kiểm lại điều kiện dưới khoá.
   * Không đổi `status`, không ghi sổ cái.
   *
   * @throws TopUpRejected('payment_unconfigured') khi chưa cấu hình VNPay (không ghi gì)
   */
  async recheckTopUp(topUpId: number): Promise<RecheckResult> {
    if (!this.vnpay.configured) throw new TopUpRejected('payment_unconfigured');
    const select = `SELECT ${LOCKED_COLS}, created_at, exception_kind, exception_reviewed_at
                    FROM top_ups WHERE id = $1`;
    const read = (await this.db.$client.query<RecheckTopUpRow>(select, [topUpId])).rows[0];
    const ineligible = recheckIneligible(read);
    if (ineligible) return { result: 'not_eligible', reason: ineligible };
    const top = read!;
    const q = await this.vnpay.queryTransaction({
      gatewayReference: top.gateway_reference,
      createdAt: top.created_at,
    });
    this.logQueryResult('recheck', topUpId, top.gateway_reference, q);

    const out = await this.transaction(async (c) => {
      const locked = (await c.query<RecheckTopUpRow>(`${select} FOR UPDATE`, [topUpId])).rows[0];
      const changed = recheckIneligible(locked);
      if (changed) return { reply: { result: 'not_eligible', reason: changed } as RecheckResult };
      const row = locked!;
      const account = await this.lockAccount(c, row.credit_account_id);
      const markReviewed = () =>
        c.query(
          'UPDATE top_ups SET exception_reviewed_at = now(), updated_at = now() WHERE id = $1',
          [topUpId],
        );
      switch (q.kind) {
        case 'paid': {
          const applied = await this.applyLockedResult(
            c,
            row,
            account,
            {
              event: 'PAYMENT_SUCCEEDED',
              transactionNo: q.transactionNo,
              payDate: q.payDate,
              amountVnd: q.amount,
            },
            'recheck',
            { vnp_TransactionNo: q.transactionNo },
          );
          if (applied.outcome === 'late_payment') {
            await markReviewed();
            return {
              reply: { result: 'late_payment_recorded' } as RecheckResult,
              committed: applied.committed,
              log: applied.log,
            };
          }
          if (applied.outcome === 'already_applied') {
            await markReviewed();
            return { reply: { result: 'already_recorded' } as RecheckResult };
          }
          // Không đặt exception_reviewed_at: ngoại lệ unresolved_* chưa được giải quyết.
          if (applied.outcome === 'conflicting_result')
            return {
              reply: { result: 'conflicting_result' } as RecheckResult,
              conflictLog: applied.conflictLog,
            };
          // `expired` chỉ cho late_payment / already_applied / conflicting_result (STM-4); #8
          // (`not_creditable`) chỉ có ở `pending`.
          throw new Error(`recheck_unexpected_outcome: ${applied.outcome}`);
        }
        case 'failed':
        case 'not_found':
          await markReviewed();
          return { reply: { result: 'not_paid' } as RecheckResult };
        case 'unresolved':
          return {
            reply: {
              result: 'still_unresolved',
              reason: q.reason,
              ...(q.responseCode !== undefined && { responseCode: q.responseCode }),
              ...(q.transactionStatus !== undefined && {
                transactionStatus: q.transactionStatus,
              }),
            } as RecheckResult,
          };
      }
    });
    if (out.log) this.logApplied('recheck', out.log);
    if (out.conflictLog) this.logConflict('recheck', out.conflictLog);
    if (out.committed) await this.afterCommit(out.committed, 'recheck_after_commit_failed');
    return out.reply;
  }

  /**
   * Admin "Đã xem" một ngoại lệ top-up (Billing Exceptions, Phần 10a). Ghi `exception_reviewed_at`
   * khi có `exception_kind` và chưa xem; đã xem → trả mốc cũ (idempotent). Không đổi `status`.
   * Sau khi xem, `recheckTopUp` trả `not_eligible` / `already_reviewed` (D10).
   *
   * @throws AdminReviewRejected `not_found` / `no_exception`
   */
  async markExceptionReviewed(topUpId: number): Promise<ExceptionReviewed> {
    type Row = { exception_kind: string | null; exception_reviewed_at: Date | null };
    const updated = (
      await this.db.$client.query<Row>(
        `UPDATE top_ups SET exception_reviewed_at = now(), updated_at = now()
         WHERE id = $1 AND exception_kind IS NOT NULL AND exception_reviewed_at IS NULL
         RETURNING exception_kind::text, exception_reviewed_at`,
        [topUpId],
      )
    ).rows[0];
    if (updated)
      return {
        exceptionKind: updated.exception_kind!,
        reviewedAt: updated.exception_reviewed_at!,
        alreadyReviewed: false,
      };
    const row = (
      await this.db.$client.query<Row>(
        'SELECT exception_kind::text, exception_reviewed_at FROM top_ups WHERE id = $1',
        [topUpId],
      )
    ).rows[0];
    if (!row) throw new AdminReviewRejected('not_found');
    if (row.exception_kind === null || row.exception_reviewed_at === null)
      throw new AdminReviewRejected('no_exception');
    return {
      exceptionKind: row.exception_kind,
      reviewedAt: row.exception_reviewed_at,
      alreadyReviewed: true,
    };
  }

  /**
   * Admin "Đã xử lý" một lần trả mâu thuẫn (`top_up_payment_conflicts`, Phần 10a). `note` đã trim,
   * không rỗng (route kiểm; CHECK 0024 chặn thêm). Không hoàn gì: xử lý ngoài hệ thống.
   *
   * @throws AdminReviewRejected `not_found` / `already_reviewed`
   */
  async markConflictReviewed(
    conflictId: number,
    adminId: number,
    note: string,
  ): Promise<ConflictReviewed> {
    const updated = (
      await this.db.$client.query<{ reviewed_at: Date }>(
        `UPDATE top_up_payment_conflicts
         SET reviewed_at = now(), reviewed_by = $2, review_note = $3, updated_at = now()
         WHERE id = $1 AND reviewed_at IS NULL
         RETURNING reviewed_at`,
        [conflictId, adminId, note],
      )
    ).rows[0];
    if (updated) return { reviewedAt: updated.reviewed_at, reviewedBy: adminId, reviewNote: note };
    const exists = (
      await this.db.$client.query('SELECT 1 FROM top_up_payment_conflicts WHERE id = $1', [
        conflictId,
      ])
    ).rowCount;
    throw new AdminReviewRejected(exists ? 'already_reviewed' : 'not_found');
  }

  /**
   * Trạng thái refund `kind = 'top_up'` của top-up (Phần 10a): app hiện "Đang hoàn tiền" khi
   * `status = refunded` mà refund chưa `done`. Chỉ đường GET `/top-ups/{id}` gọi; null = chưa có.
   */
  async refundStatus(topUpId: number): Promise<RefundStatus | null> {
    const row = (
      await this.db.$client.query<{ status: RefundStatus }>(
        `SELECT status::text AS status FROM refunds WHERE top_up_id = $1 AND kind = 'top_up'`,
        [topUpId],
      )
    ).rows[0];
    return row?.status ?? null;
  }

  /** Báo giá dùng điểm cho số tiền nạp (BR-P35). Chỉ đọc. */
  async quote(driverId: number, amountVnd: number): Promise<TopUpQuote> {
    checkAmount(amountVnd);
    const pointsAvailable = await this.loyalty.livePoints(this.db.$client, driverId);
    try {
      const q = computeQuote(pointsAvailable, amountVnd);
      return { pointsAvailable, maxPoints: q.points, maxDiscountVnd: q.discountVnd };
    } catch (error) {
      if (
        error instanceof RedemptionRejected &&
        (error.reason === 'below_minimum' || error.reason === 'exceeds_cap')
      )
        return { pointsAvailable, maxPoints: 0, maxDiscountVnd: 0 };
      throw error;
    }
  }

  /**
   * Tạo top-up `pending` (SD-2a). `created = false` khi gửi lại cùng key cùng body (route trả 200
   * thay vì 201).
   *
   * @throws TopUpRejected
   */
  async create(
    driverId: number,
    key: string,
    input: CreateTopUpInput,
    ip: string,
  ): Promise<{ created: boolean; topUp: TopUpView }> {
    if (!this.vnpay.configured) throw new TopUpRejected('payment_unconfigured');
    const points = input.pointsToRedeem ?? 0;
    const hash = topUpRequestHash(input.amountVnd, points);
    const run = () =>
      this.transaction((c) => this.createIn(c, driverId, key, input.amountVnd, points, hash, ip));
    try {
      return await run();
    } catch (error) {
      const constraint = uniqueViolation(error);
      if (constraint === null || !RACE_CONSTRAINTS.has(constraint)) throw error;
      // Lọt 23505 dù đã khoá credit_accounts (dòng ghi ngoài API): đọc lại, gặp bước 2 hoặc 4.
      return run();
    }
  }

  /** Top-up của tài xế; không có hoặc của người khác → `not_found`. */
  async get(driverId: number, topUpId: number, ip: string): Promise<TopUpView> {
    const row = (
      await this.db.$client.query<TopUpRow>(
        `SELECT ${cols('t')} FROM top_ups t JOIN credit_accounts a ON a.id = t.credit_account_id
         WHERE t.id = $1 AND a.driver_id = $2`,
        [topUpId, driverId],
      )
    ).rows[0];
    if (!row) throw new TopUpRejected('not_found');
    return this.view(row, ip);
  }

  /**
   * SD-2b: áp kết quả thanh toán VNPay báo qua IPN (`GET /billing/vnpay/ipn`, D3). Nhận tham số
   * query thô; luôn trả `{RspCode, Message}` (route trả HTTP 200), không ném.
   *
   * Kiểm request (không ghi gì nếu lỗi): thiếu cấu hình → 99; chữ ký sai / thiếu / `vnp_TmnCode`
   * khác → 97; không thấy `vnp_TxnRef` → 01; IPN **không thành công** mà `vnp_Amount ≠
   * amount_paid_vnd × 100` → 04. Chưa ngã ngũ (`classifyIpn`) → không ghi gì, 00. Còn lại đi qua
   * `TopUpStateMachine` trong MỘT transaction: #2 cộng tiền + trừ điểm, #3 failed, #8 đã trả mà
   * không cộng được (sai số tiền / tài khoản `closed`) → `failed` + khoản trễ, 00 (Phần 8b; 00 để
   * VNPay ngừng gửi lại: 01 / 04 / 97 / 99 đều làm VNPay retry), khoản trễ ghi `late_*`, lặp → 02,
   * mâu thuẫn → 02 + log error. Lỗi bất ngờ → rollback, 99 (VNPay gọi lại).
   */
  async applyPaymentResult(params: Record<string, string>): Promise<IpnReply> {
    try {
      return await this.applyPaymentResultOrThrow(params);
    } catch (error) {
      this.log('error', 'ipn_unexpected_error', {
        gateway_reference: params['vnp_TxnRef'] ?? null,
        vnp_TransactionNo: params['vnp_TransactionNo'] ?? null,
        error: error instanceof Error ? error.message : String(error),
      });
      return ipnReply('99');
    }
  }

  /**
   * Điểm gọi sau commit. Phần 7 (Khang chốt 17/11): `outcome = 'credited'` → chỉ đánh thức việc
   * `e-invoice-issue` (`kickIssue`); dòng `e_invoices` đã tạo trong transaction cộng tiền, nên lỗi
   * hay sập ở đây không làm mất hoá đơn (vòng quét bắt lại). `late_payment` / `not_creditable` /
   * `failed` / `expired`: không hoá đơn. Realtime số dư mới, MSG26: repo chưa có kênh realtime cho tài
   * xế (chờ module `realtime`).
   */
  protected async afterPaymentCommitted(result: PaymentResultCommitted): Promise<void> {
    if (result.outcome === 'credited') this.eInvoices?.kickIssue();
  }

  private async applyPaymentResultOrThrow(p: Record<string, string>): Promise<IpnReply> {
    if (!this.vnpay.configured) {
      // 99 để VNPay gọi lại khi đã cấu hình (thiếu secret thì không kiểm được chữ ký).
      this.log('error', 'ipn_unconfigured', { gateway_reference: p['vnp_TxnRef'] ?? null });
      return ipnReply('99');
    }
    const sig = this.vnpay.verifyIpn(p);
    if (!sig.ok) {
      this.log('warn', 'ipn_invalid_signature', {
        reason: sig.reason,
        gateway_reference: p['vnp_TxnRef'] ?? null,
      });
      return ipnReply('97');
    }
    const ref = p['vnp_TxnRef'] ?? '';
    const amountRaw = p['vnp_Amount'] ?? '';
    const transactionNo = p['vnp_TransactionNo'] ?? '';
    const { kind, oneZero } = classifyIpn(p['vnp_ResponseCode'], p['vnp_TransactionStatus']);
    // Chữ ký đúng mà thiếu / sai dạng trường bắt buộc: không ghi gì, 99 để VNPay gọi lại.
    // vnp_TransactionNo chỉ đọc ở nhánh thành công (giao dịch huỷ có thể mang số 0).
    // Thành công mà vnp_Amount không chia hết cho 100: không ghi được khoản trễ bằng VND (Phần 8b).
    if (
      !/^[A-Za-z0-9]{1,100}$/.test(ref) ||
      !/^\d{1,15}$/.test(amountRaw) ||
      (kind === 'succeeded' &&
        (!/^\d{1,15}$/.test(transactionNo) || BigInt(amountRaw) % 100n !== 0n))
    ) {
      this.log('error', 'ipn_malformed', {
        gateway_reference: ref || null,
        vnp_Amount: amountRaw || null,
        vnp_TransactionNo: transactionNo || null,
      });
      return ipnReply('99');
    }

    const result = await this.transaction((c) =>
      this.applyIpnIn(c, p, { ref, amountRaw, kind, oneZero, transactionNo }),
    );
    if (result.log) this.logApplied('ipn', result.log);
    if (result.conflictLog) this.logConflict('ipn', result.conflictLog);
    if (result.committed) {
      // Đã commit: lỗi việc sau commit không được đổi RspCode (trả 99 sẽ làm VNPay gọi lại một IPN
      // đã áp dụng). Hoá đơn đã nằm trong DB (Phần 7), vòng quét `e-invoice-issue` bắt lại.
      await this.afterCommit(result.committed, 'ipn_after_commit_failed');
    }
    return ipnReply(result.code);
  }

  private async applyIpnIn(
    c: PoolClient,
    p: Record<string, string>,
    v: IpnInput,
  ): Promise<{
    code: IpnRspCode;
    committed?: PaymentResultCommitted;
    log?: AppliedLog;
    conflictLog?: ConflictLog;
  }> {
    // Thứ tự khoá cố định: top_ups → credit_accounts (→ loyalty_accounts trong redeemForTopUp).
    const top = (
      await c.query<LockedTopUpRow>(
        `SELECT ${LOCKED_COLS} FROM top_ups WHERE gateway_reference = $1 FOR UPDATE`,
        [v.ref],
      )
    ).rows[0];
    if (!top) return { code: '01' };
    const account = await this.lockAccount(c, top.credit_account_id);
    const topUpId = Number(top.id);
    const codes = {
      vnp_ResponseCode: p['vnp_ResponseCode'] ?? null,
      vnp_TransactionStatus: p['vnp_TransactionStatus'] ?? null,
    };

    // Chỉ IPN không thành công dừng ở đây (không có tiền bị trừ, VNPay gọi lại). IPN thành công sai số
    // tiền đi vào state machine (#8 khi còn pending, khoản trễ / mâu thuẫn khi đã rời pending).
    if (v.kind !== 'succeeded' && BigInt(v.amountRaw) !== BigInt(top.amount_paid_vnd) * 100n) {
      this.log('warn', 'ipn_amount_mismatch', {
        top_up_id: topUpId,
        gateway_reference: v.ref,
        vnp_Amount: v.amountRaw,
        amount_paid_vnd: Number(top.amount_paid_vnd),
      });
      return { code: '04' };
    }

    if (v.kind === 'unresolved') {
      // Không ghi gì; querydr (Phần 8) hỏi lại theo next_attempt_at khi còn pending.
      const fields = { top_up_id: topUpId, gateway_reference: v.ref, status: top.status, ...codes };
      if (top.status === 'pending' && v.oneZero)
        this.log('warn', 'ipn_unresolved_one_zero', fields);
      else this.log('log', 'ipn_unresolved', fields);
      return { code: '00' };
    }

    const r: LockedResult =
      v.kind === 'succeeded'
        ? {
            event: 'PAYMENT_SUCCEEDED',
            transactionNo: v.transactionNo,
            payDate: parseVnpDate(p['vnp_PayDate']),
            amountVnd: Number(BigInt(v.amountRaw) / 100n),
          }
        : { event: 'PAYMENT_FAILED' };
    const applied = await this.applyLockedResult(c, top, account, r, 'ipn', {
      vnp_TransactionNo: v.transactionNo || null,
      vnp_Amount: v.amountRaw,
      ...codes,
    });
    switch (applied.outcome) {
      case 'transition':
      case 'late_payment':
      case 'not_creditable':
        return { code: '00', committed: applied.committed, log: applied.log };
      case 'conflicting_result':
        return { code: '02', conflictLog: applied.conflictLog };
      case 'already_applied':
      case 'stale':
      case 'rejected':
        return { code: '02' };
    }
  }

  /**
   * Áp MỘT kết quả thanh toán lên top-up đã khoá (bên gọi đã khoá `top_ups` → `credit_accounts`
   * trong cùng transaction). Dùng chung cho IPN, querydr của vòng quét và `recheckTopUp` (Phần 8,
   * mục 5): chỗ DUY NHẤT ghi `credited` (+ sổ cái, điểm, `loyalty_error`), `failed`, `expired`
   * (+ `unresolved_04/07`) và khoản trễ. Mọi chuyển trạng thái đi qua `TopUpStateMachine`.
   * Phần 8b: guard số tiền / tài khoản `closed` tính ở đây, dưới khoá; khoản trễ = số VNPay thực trừ.
   */
  private async applyLockedResult(
    c: PoolClient,
    top: LockedTopUpRow,
    account: LockedAccount,
    r: LockedResult,
    source: ResultSource,
    logFields: Record<string, unknown> = {},
  ): Promise<Applied> {
    const topUpId = Number(top.id);
    const amountPaidVnd = Number(top.amount_paid_vnd);
    const guards: TopUpGuards =
      r.event === 'PAYMENT_SUCCEEDED'
        ? {
            transactionNo: r.transactionNo,
            appliedTransactionNo: top.gateway_transaction_no ?? undefined,
            recordedLateRef: top.late_gateway_ref,
            amountMismatch: r.amountVnd !== amountPaidVnd,
            accountClosed: account.status === 'closed',
            lateAmountMismatch:
              top.late_amount_vnd !== null && r.amountVnd !== Number(top.late_amount_vnd),
          }
        : {};
    const step = this.stm.apply(top.status, r.event, guards);
    const done = (committed: PaymentResultCommitted, lateAmountVnd?: number): Applied => ({
      outcome: step.outcome,
      committed,
      log: {
        top_up_id: topUpId,
        gateway_reference: top.gateway_reference,
        outcome: committed.outcome,
        vnp_TransactionNo: r.event === 'PAYMENT_SUCCEEDED' ? r.transactionNo : null,
        ...(committed.reason !== undefined && { reason: committed.reason }),
        amount_paid_vnd: amountPaidVnd,
        ...(lateAmountVnd !== undefined && { late_amount_vnd: lateAmountVnd }),
      },
    });

    switch (step.outcome) {
      case 'transition': {
        if (r.event === 'PAYMENT_SUCCEEDED') {
          await this.credit(
            c,
            top,
            Number(account.id),
            Number(account.driver_id),
            r.transactionNo,
            source,
          );
          // Phần 7: hoá đơn `requested` trong CÙNG transaction cộng tiền (sau credit() và bước điểm).
          // Chỉ ở nhánh này; khoản trễ / #8 / thất bại / hết hạn / mâu thuẫn không có hoá đơn.
          await this.eInvoices?.requestForTopUp(c, topUpId);
          return done({ topUpId, outcome: 'credited' });
        }
        // #3 failed / #4 expired: rời pending (completed_at, next_attempt_at NULL như Phần 6).
        const exceptionKind = r.event === 'TIMEOUT_NOT_PAID' ? (r.exceptionKind ?? null) : null;
        await c.query(
          `UPDATE top_ups SET status = $2::top_up_status, completed_at = now(),
             next_attempt_at = NULL,
             exception_kind = COALESCE($3::top_up_exception_kind, exception_kind),
             updated_at = now() WHERE id = $1`,
          [topUpId, step.to, exceptionKind],
        );
        // T233: hết lịch querydr (unresolved_04/07) / hết lượt giữ chỗ (retry_exhausted) → `expire`.
        await recordPaymentStatusEvent(c, {
          kind: 'top_up',
          refId: topUpId,
          from: top.status,
          to: step.to,
          source: resultEventSource(source, exceptionKind),
          actorUserId: null,
        });
        const left = done({ topUpId, outcome: step.to === 'expired' ? 'expired' : 'failed' });
        // Phần 8c: hết lượt giữ chỗ, không có querydr nào ra kết quả → đánh dấu trên log.
        if (exceptionKind === 'retry_exhausted') left.log!.reason = 'retry_exhausted';
        return left;
      }
      case 'not_creditable': {
        const reason = step.reason;
        if (
          r.event !== 'PAYMENT_SUCCEEDED' ||
          (reason !== 'amount_mismatch' && reason !== 'account_closed')
        )
          throw new Error('not_creditable_without_payment');
        // #8: rời pending sang failed + khoản trễ (số VNPay thực trừ) trong MỘT câu, vì CHECK
        // top_ups_late_payment_status_check cấm khoản trễ trên pending. Không cộng, không ghi sổ cái,
        // không trừ điểm, không hoá đơn (Phần 8b).
        await c.query(
          `UPDATE top_ups SET status = $2::top_up_status, completed_at = now(),
             next_attempt_at = NULL, late_gateway_ref = $3,
             late_paid_at = COALESCE($4::timestamptz, now()), late_amount_vnd = $5,
             updated_at = now() WHERE id = $1`,
          [topUpId, step.to, r.transactionNo, r.payDate, r.amountVnd],
        );
        await recordPaymentStatusEvent(c, {
          kind: 'top_up',
          refId: topUpId,
          from: top.status,
          to: step.to,
          source: resultEventSource(source, null),
          actorUserId: null,
        });
        return done({ topUpId, outcome: 'not_creditable', reason }, r.amountVnd);
      }
      case 'late_payment': {
        if (r.event !== 'PAYMENT_SUCCEEDED') throw new Error('late_payment_without_payment');
        // Giữ trạng thái; không cộng, không trừ điểm, không hoá đơn (D4). Ghi số VNPay thực trừ
        // (Phần 8b): Admin hoàn đúng số này (refund VNPay không cho hoàn quá số giao dịch).
        await c.query(
          `UPDATE top_ups SET late_gateway_ref = $2, late_paid_at = COALESCE($3::timestamptz, now()),
             late_amount_vnd = $4, updated_at = now() WHERE id = $1`,
          [topUpId, r.transactionNo, r.payDate, r.amountVnd],
        );
        return done({ topUpId, outcome: 'late_payment' }, r.amountVnd);
      }
      case 'conflicting_result': {
        // Admin xử lý ngoài hệ thống. Lần trả thành công mâu thuẫn (có reason) ghi một dòng
        // top_up_payment_conflicts (0024); báo lỗi trên top-up đã cộng chỉ log. Không đụng top_ups.
        const fields: Record<string, unknown> = {
          top_up_id: topUpId,
          gateway_reference: top.gateway_reference,
          status: top.status,
          gateway_transaction_no: top.gateway_transaction_no,
          late_gateway_ref: top.late_gateway_ref,
          amount_paid_vnd: amountPaidVnd,
          late_amount_vnd: top.late_amount_vnd === null ? null : Number(top.late_amount_vnd),
          paid_amount_vnd: r.event === 'PAYMENT_SUCCEEDED' ? r.amountVnd : null,
          ...logFields,
        };
        const reason = step.reason;
        if (
          r.event !== 'PAYMENT_SUCCEEDED' ||
          (reason !== 'extra_payment' && reason !== 'amount_differs')
        )
          return { outcome: step.outcome, conflictLog: { level: 'error', fields } };
        const recorded = await this.recordConflict(c, topUpId, r, source, reason);
        // VNPay gửi lại cùng giao dịch cùng số tiền: không phải mâu thuẫn mới → mức log.
        const level =
          !recorded.inserted && recorded.existingAmountVnd === r.amountVnd ? 'log' : 'error';
        return {
          outcome: step.outcome,
          conflictLog: {
            level,
            fields: {
              ...fields,
              reason,
              conflict_id: recorded.id,
              inserted: recorded.inserted,
              ...(!recorded.inserted && { existing_amount_vnd: recorded.existingAmountVnd }),
            },
          },
        };
      }
      case 'already_applied':
      case 'stale':
      case 'rejected':
        return { outcome: step.outcome };
    }
  }

  /**
   * Bảng 3.1 cho top-up `pending` của vòng quét. `null` = không gửi event: chưa ngã ngũ và còn mốc
   * (đã hẹn lại, `next_attempt_at` = mốc kế, tính bằng đồng hồ DB), hoặc dòng khớp token mà không
   * còn `pending` (log error `querydr_row_not_pending`, không ghi gì).
   */
  private async timeoutResult(
    c: PoolClient,
    top: LockedTopUpRow,
    q: QueryResult,
  ): Promise<LockedResult | null> {
    switch (q.kind) {
      case 'paid':
        return {
          event: 'PAYMENT_SUCCEEDED',
          transactionNo: q.transactionNo,
          payDate: q.payDate,
          amountVnd: q.amount,
        };
      case 'failed':
        return { event: 'PAYMENT_FAILED' };
      case 'not_found':
        return { event: 'TIMEOUT_NOT_PAID' };
      case 'unresolved': {
        // RC 94 (yêu cầu trùng): thêm mốc +75 vào lịch. Chỉ đổi lịch hỏi, không đổi phân loại hay
        // ghi gì. RC chưa xác thực chỉ để log, ngoại lệ duy nhất: 94 ở mốc +60 để hẹn thêm một lần
        // querydr (D4, T32 Phần 8c). Ở mốc +45 trở về trước, mốc +60 vẫn nhỏ hơn nên 94 không đổi gì.
        const rc94 = q.responseCode === '94' || q.unverified?.responseCode === '94';
        const schedule = rc94
          ? [...QUERYDR_SCHEDULE_MIN, QUERYDR_RC94_EXTRA_MIN]
          : QUERYDR_SCHEDULE_MIN;
        // Đọc trạng thái + mốc kế (dòng đã khoá ở tx2), không suy "hết lịch" từ việc UPDATE không
        // trả dòng nào.
        const sched = (
          await c.query<{ status: TopUpStatus; next_at: string | null; next_min: number | null }>(
            `SELECT t.status, n.next_at, n.m AS next_min
             FROM top_ups t
             LEFT JOIN LATERAL (
               SELECT m, (t.expires_at + make_interval(mins => m))::text AS next_at
               FROM unnest($2::int[]) AS m
               WHERE t.expires_at + make_interval(mins => m) > now()
               ORDER BY m LIMIT 1
             ) n ON true
             WHERE t.id = $1`,
            [Number(top.id), schedule],
          )
        ).rows[0]!;
        if (sched.status !== 'pending') {
          // Khớp token mà không còn pending: có đường rời pending quên đặt next_attempt_at = NULL.
          this.log('error', 'querydr_row_not_pending', {
            top_up_id: Number(top.id),
            status: sched.status,
            kind: q.kind,
            reason: q.reason,
          });
          return null;
        }
        const next = sched.next_at
          ? (
              await c.query<{ next_attempt_at: string }>(
                `UPDATE top_ups SET next_attempt_at = $2::timestamptz, updated_at = now()
                 WHERE id = $1 AND status = 'pending'
                 RETURNING next_attempt_at::text AS next_attempt_at`,
                [Number(top.id), sched.next_at],
              )
            ).rows[0]
          : undefined;
        if (next) {
          this.log('log', 'querydr_rescheduled', {
            top_up_id: Number(top.id),
            reason: q.reason,
            response_code: q.responseCode ?? null,
            transaction_status: q.transactionStatus ?? null,
            next_attempt_at: next.next_attempt_at,
            ...(sched.next_min === QUERYDR_RC94_EXTRA_MIN && { rc94_extension: true }),
          });
          return null;
        }
        // Hết lịch (đã qua expires_at + 60 phút, hoặc + 75 khi lần +60 trả RC 94): expired;
        // TS 04 / 07 → Billing Exceptions.
        const ts = q.responseCode === '00' ? q.transactionStatus : undefined;
        const exceptionKind =
          ts === '04' ? 'unresolved_04' : ts === '07' ? 'unresolved_07' : undefined;
        this.log('warn', 'querydr_schedule_exhausted', {
          top_up_id: Number(top.id),
          gateway_reference: top.gateway_reference,
          reason: q.reason,
          response_code: q.responseCode ?? null,
          transaction_status: q.transactionStatus ?? null,
          exception_kind: exceptionKind ?? null,
        });
        return exceptionKind
          ? { event: 'TIMEOUT_NOT_PAID', exceptionKind }
          : { event: 'TIMEOUT_NOT_PAID' };
      }
    }
  }

  /**
   * Ghi một dòng `top_up_payment_conflicts` (0024) cho lần trả thành công mâu thuẫn. Bên gọi đã
   * khoá `top_ups` → `credit_accounts`. VNPay gửi lại cùng giao dịch → `ON CONFLICT DO NOTHING`,
   * trả dòng đã có (không ghi đè `amount_vnd`).
   */
  private async recordConflict(
    c: PoolClient,
    topUpId: number,
    r: Extract<LockedResult, { event: 'PAYMENT_SUCCEEDED' }>,
    source: ResultSource,
    reason: ConflictReason,
  ): Promise<{ id: number; inserted: boolean; existingAmountVnd: number }> {
    const inserted = (
      await c.query<{ id: string }>(
        `INSERT INTO top_up_payment_conflicts
           (top_up_id, gateway_transaction_no, amount_vnd, paid_at, source, reason)
         VALUES ($1, $2, $3, COALESCE($4::timestamptz, now()), $5::payment_result_source,
           $6::top_up_payment_conflict_reason)
         ON CONFLICT (top_up_id, gateway_transaction_no) DO NOTHING
         RETURNING id`,
        [topUpId, r.transactionNo, r.amountVnd, r.payDate, source, reason],
      )
    ).rows[0];
    if (inserted)
      return { id: Number(inserted.id), inserted: true, existingAmountVnd: r.amountVnd };
    const prev = (
      await c.query<{ id: string; amount_vnd: string }>(
        `SELECT id, amount_vnd FROM top_up_payment_conflicts
         WHERE top_up_id = $1 AND gateway_transaction_no = $2`,
        [topUpId, r.transactionNo],
      )
    ).rows[0]!;
    return { id: Number(prev.id), inserted: false, existingAmountVnd: Number(prev.amount_vnd) };
  }

  /** Log `${source}_conflicting_result` SAU commit (kết quả bị rollback không được log). */
  private logConflict(source: ResultSource, log: ConflictLog): void {
    this.log(log.level, `${source}_conflicting_result`, log.fields);
  }

  /** Khoá `credit_accounts` (sau `top_ups`, thứ tự cố định); `status` cho guard #8. */
  private async lockAccount(c: PoolClient, accountId: string): Promise<LockedAccount> {
    return (
      await c.query<LockedAccount>(
        'SELECT id, driver_id, status FROM credit_accounts WHERE id = $1 FOR UPDATE',
        [accountId],
      )
    ).rows[0]!;
  }

  /**
   * Log kết quả đã áp dụng, gọi SAU commit (kết quả bị rollback không được log). `already_applied` /
   * `stale` không log (VNPay gửi lại tới 10 lần). #8 thêm `payment_not_creditable` mức error.
   */
  private logApplied(source: ResultSource, log: AppliedLog): void {
    if (source === 'ipn') this.log('log', 'ipn_applied', { ...log });
    else this.log('log', 'querydr_applied', { ...log, source });
    if (log.outcome === 'not_creditable')
      this.log('error', 'payment_not_creditable', {
        top_up_id: log.top_up_id,
        gateway_reference: log.gateway_reference,
        reason: log.reason ?? null,
        vnp_TransactionNo: log.vnp_TransactionNo,
        amount_paid_vnd: log.amount_paid_vnd,
        late_amount_vnd: log.late_amount_vnd ?? null,
        source,
      });
  }

  /** Việc sau commit: lỗi chỉ log, không đổi kết quả đã commit. */
  private async afterCommit(committed: PaymentResultCommitted, event: string): Promise<void> {
    try {
      await this.afterPaymentCommitted(committed);
    } catch (error) {
      this.log('error', event, {
        top_up_id: committed.topUpId,
        outcome: committed.outcome,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private logQueryResult(source: ResultSource, topUpId: number, ref: string, q: QueryResult) {
    const fields: Record<string, unknown> = {
      top_up_id: topUpId,
      gateway_reference: ref,
      kind: q.kind,
    };
    if (q.kind === 'unresolved') {
      fields['reason'] = q.reason;
      fields['response_code'] = q.responseCode ?? null;
      fields['transaction_status'] = q.transactionStatus ?? null;
      // Response không tin được (Phần 8b, 5.1): mã / câu thô CHƯA xác thực, chỉ để đọc log.
      if (q.unverified) {
        fields['unverified_response_code'] = q.unverified.responseCode ?? null;
        fields['unverified_message'] = q.unverified.message ?? null;
        fields['has_secure_hash'] = q.unverified.hasSecureHash;
      }
    } else if (q.kind === 'failed') {
      fields['response_code'] = q.responseCode;
      fields['transaction_status'] = q.transactionStatus;
    } else if (q.kind === 'paid') {
      fields['vnp_TransactionNo'] = q.transactionNo;
      fields['amount_vnd'] = q.amount;
    }
    const level =
      q.kind === 'unresolved' && QUERY_ERROR_REASONS.has(q.reason)
        ? 'error'
        : q.kind === 'unresolved' && QUERY_WARN_REASONS.has(q.reason)
          ? 'warn'
          : 'log';
    this.log(level, `${source}_result`, fields);
  }

  /** #2: pending → credited, ghi sổ cái, trừ điểm (D3). Bên gọi đã khoá top_ups + credit_accounts. */
  private async credit(
    c: PoolClient,
    top: LockedTopUpRow,
    accountId: number,
    driverId: number,
    transactionNo: string,
    source: ResultSource,
  ): Promise<void> {
    const topUpId = Number(top.id);
    await c.query(
      `UPDATE top_ups SET status = 'credited', gateway_transaction_no = $2, completed_at = now(),
         next_attempt_at = NULL, updated_at = now() WHERE id = $1`,
      [topUpId, transactionNo],
    );
    await recordPaymentStatusEvent(c, {
      kind: 'top_up',
      refId: topUpId,
      from: top.status,
      to: 'credited',
      source: resultEventSource(source, null),
      actorUserId: null,
    });
    // in_shortfall → active khi số dư ≥ 0 do post lo.
    await this.ledger.post(c, accountId, 'top_up', Number(top.amount_vnd), { topUpId });
    if (Number(top.points_redeemed) === 0) return;

    // Lỗi sổ điểm không được rollback việc cộng tiền (D3 ⊕, chốt Ân 13/11): SAVEPOINT bỏ mọi dòng
    // điểm ghi dở, không ghi adjust, đánh dấu exception_kind để Admin xem. Lỗi khác → rollback hết.
    await c.query('SAVEPOINT ipn_loyalty');
    try {
      await this.loyalty.redeemForTopUp(c, driverId, topUpId);
      await c.query('RELEASE SAVEPOINT ipn_loyalty');
    } catch (error) {
      if (!(error instanceof LoyaltyLedgerCorrupt)) throw error;
      await c.query('ROLLBACK TO SAVEPOINT ipn_loyalty');
      await c.query(
        `UPDATE top_ups SET exception_kind = 'loyalty_error', updated_at = now() WHERE id = $1`,
        [topUpId],
      );
      const loyaltyAccount = (
        await c.query<{ id: string }>('SELECT id FROM loyalty_accounts WHERE driver_id = $1', [
          driverId,
        ])
      ).rows[0];
      this.log('error', `${source}_loyalty_ledger_corrupt`, {
        reason: error.reason,
        entry_no: error.entryNo,
        top_up_id: topUpId,
        loyalty_account_id: loyaltyAccount ? Number(loyaltyAccount.id) : null,
        points_redeemed: Number(top.points_redeemed),
      });
    }
  }

  private log(level: 'log' | 'warn' | 'error', event: string, fields: Record<string, unknown>) {
    this.logger[level](JSON.stringify({ event, ...fields }));
  }

  /** Sinh `gateway_reference` (tách ra để test va chạm UNIQUE). */
  protected nextGatewayReference(): string {
    return newGatewayReference();
  }

  private async createIn(
    c: PoolClient,
    driverId: number,
    key: string,
    amountVnd: number,
    points: number,
    hash: string,
    ip: string,
  ): Promise<{ created: boolean; topUp: TopUpView }> {
    // 1. Tài khoản (D9), khoá trước mọi kiểm tra.
    await this.ledger.ensureAccounts(driverId, c);
    const account = (
      await c.query<{ id: string; status: string; balance_vnd: string }>(
        'SELECT id, status, balance_vnd FROM credit_accounts WHERE driver_id = $1 FOR UPDATE',
        [driverId],
      )
    ).rows[0]!;

    // 2. Gửi lại cùng key: cùng body → top-up cũ (không báo giá lại); khác / NULL → conflict.
    const prior = (
      await c.query<TopUpRow>(
        `SELECT ${cols('t')} FROM top_ups t WHERE t.credit_account_id = $1 AND t.idempotency_key = $2`,
        [account.id, key],
      )
    ).rows[0];
    if (prior) {
      if (prior.request_hash !== hash) throw new TopUpRejected('idempotency_conflict');
      return { created: false, topUp: this.view(prior, ip) };
    }

    // 3. Tài khoản đóng (active và in_shortfall đều được tạo — SD-2a). Admin đóng (T228) giữ ví
    // `active` nên còn phải đọc `users`: lớp xác thực kiểm trước transaction, không khoá; Admin đóng
    // giữ khoá ví tới lúc commit, nên đọc ở đây (sau khoá ví, không khoá `users`) thấy `closed` nếu
    // đóng thắng. Chỉ chặn `closed`: tài khoản mới bị khoá thì khoản nạp pending chặn đóng về sau.
    if (account.status === 'closed') throw new TopUpRejected('account_closed');
    const user = (
      await c.query<{ s: string }>('SELECT account_status::text AS s FROM users WHERE id = $1', [
        driverId,
      ])
    ).rows[0];
    if (user?.s === 'closed') throw new TopUpRejected('account_closed');

    // 4. Đang có top-up mở (chỉ `pending`, D2 ⊕).
    const open = (
      await c.query<TopUpRow>(
        `SELECT ${cols('t')} FROM top_ups t
         WHERE t.credit_account_id = $1 AND t.status = ANY($2::top_up_status[]) ORDER BY t.id LIMIT 1`,
        [account.id, TOP_UP_STATUSES.filter((s) => this.stm.isOpen(s))],
      )
    ).rows[0];
    if (open) {
      if (open.payable)
        throw new TopUpRejected('top_up_pending', {
          topUpId: Number(open.id),
          paymentUrl: this.paymentUrl(open, ip),
        });
      // Đã quá expires_at nhưng KHÔNG tự chuyển expired ở đây: theo T117 / D4 ⊕ ĐIỀU KIỆN chỉ
      // querydr trả lời dứt khoát "chưa trả" (Phần 8) mới được pending → expired. Tài xế có thể đã
      // trả mà IPN tới chậm; tự expire sẽ biến tiền thật thành khoản trễ Admin phải hoàn tay. Tài xế
      // chờ (thường ~2 phút sau expires_at, tối đa ~1 giờ) là hành vi cố ý của D2.
      throw new TopUpRejected('pending_top_up_confirming', { topUpId: Number(open.id) });
    }

    // 5. Hạn mức BR-P22 (ADR-0013). Ví được cộng đủ amount_vnd dù trả bớt bằng điểm.
    checkAmount(amountVnd);
    if (Number(account.balance_vnd) + amountVnd > BALANCE_MAX_VND)
      throw new TopUpRejected('balance_limit_exceeded');

    // 6. Điểm (BR-P35): không tự hạ số điểm, không trừ điểm ở đây.
    let discountVnd = 0;
    if (points > 0) {
      try {
        discountVnd = (
          await this.loyalty.quoteRedemption(c, driverId, amountVnd, { requestedPoints: points })
        ).discountVnd;
      } catch (error) {
        if (error instanceof RedemptionRejected && error.reason in REDEMPTION_CODE)
          throw new TopUpRejected(REDEMPTION_CODE[error.reason as keyof typeof REDEMPTION_CODE]);
        throw error;
      }
    }

    // 7. Ghi top-up pending (#1). Trùng gateway_reference → sinh lại trong SAVEPOINT.
    const row = await this.insert(c, {
      driverId,
      accountId: account.id,
      amountVnd,
      points,
      discountVnd,
      key,
      hash,
    });
    return { created: true, topUp: this.view(row, ip) };
  }

  private async insert(
    c: LedgerClient,
    v: {
      driverId: number;
      accountId: string;
      amountVnd: number;
      points: number;
      discountVnd: number;
      key: string;
      hash: string;
    },
  ): Promise<TopUpRow> {
    for (let attempt = 1; ; attempt++) {
      await c.query('SAVEPOINT top_up_insert');
      try {
        const row = (
          await c.query<TopUpRow>(
            `INSERT INTO top_ups AS t (gateway_reference, credit_account_id, amount_vnd,
               points_redeemed, points_discount_vnd, amount_paid_vnd, status, idempotency_key,
               request_hash, expires_at, next_attempt_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(secs => $10::float8),
               now() + make_interval(secs => $10::float8) + make_interval(secs => $11::float8))
             RETURNING ${cols('t')}`,
            [
              this.nextGatewayReference(),
              v.accountId,
              v.amountVnd,
              v.points,
              v.discountVnd,
              v.amountVnd - v.discountVnd,
              this.stm.initial(),
              v.key,
              v.hash,
              PENDING_TIMEOUT_MS / 1000,
              QUERYDR_FIRST_DELAY_MS / 1000,
            ],
          )
        ).rows[0]!;
        await c.query('RELEASE SAVEPOINT top_up_insert');
        await recordPaymentStatusEvent(c, {
          kind: 'top_up',
          refId: Number(row.id),
          from: null,
          to: row.status,
          source: 'create',
          actorUserId: v.driverId,
        });
        return row;
      } catch (error) {
        if (
          uniqueViolation(error) === 'top_ups_gateway_reference_key' &&
          attempt < GATEWAY_REFERENCE_ATTEMPTS
        ) {
          await c.query('ROLLBACK TO SAVEPOINT top_up_insert');
          continue;
        }
        throw error;
      }
    }
  }

  private paymentUrl(row: TopUpRow, ip: string): string {
    return this.vnpay.buildPaymentUrl(
      {
        gatewayReference: row.gateway_reference,
        amountPaidVnd: Number(row.amount_paid_vnd),
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      },
      ip,
    );
  }

  private view(row: TopUpRow, ip: string): TopUpView {
    return {
      topUpId: Number(row.id),
      status: row.status,
      amountVnd: Number(row.amount_vnd),
      pointsRedeemed: Number(row.points_redeemed),
      pointsDiscountVnd: Number(row.points_discount_vnd),
      amountPaidVnd: Number(row.amount_paid_vnd),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      // Dòng tạo khi chưa cấu hình VNPay không có (create chặn trước); GET khi thiếu cấu hình → null.
      paymentUrl: row.payable && this.vnpay.configured ? this.paymentUrl(row, ip) : null,
    };
  }

  private async transaction<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db.$client.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

function checkAmount(amountVnd: number): void {
  if (!Number.isSafeInteger(amountVnd) || amountVnd < TOP_UP_MIN_VND || amountVnd > TOP_UP_MAX_VND)
    throw new TopUpRejected('amount_out_of_range');
}
