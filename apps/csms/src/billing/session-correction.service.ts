/**
 * SessionCorrectionService — Admin sửa số tiền phiên đã quyết toán bằng bút toán bù (T151, BR-P54,
 * R3 v2 Table 13 #11 "amendments create compensating entries, never edits").
 *
 * Vì sao tồn tại: phiên `csms_billed` bị trừ sai (mất thẻ, tranh chấp, trụ báo sai kWh) không có
 * cách trả lại tiền. Một lần sửa = một dòng `adjustment` DƯƠNG lý do `session_correction` cho phiên
 * (qua `CreditLedgerService.post`), không bao giờ sửa dòng `session_debit`, kèm đảo điểm đã earn của
 * phiên theo tỉ lệ (BR-P37, `LoyaltyService.reverseForSessionCorrection`). Không tạo hoá đơn điều
 * chỉnh: hoá đơn điện tử xuất theo top-up, không theo phiên. Statement của phiên giữ nguyên.
 *
 * Một transaction, khoá theo thứ tự D9 của quyết toán: phiên (`FOR UPDATE`) → `credit_accounts` →
 * `loyalty_accounts`. Tổng đã sửa đọc **sau** khi khoá ví, nên hai request song song không vượt trần.
 * Điểm ghi trước dòng tiền để số điểm của lần sửa nằm trên chính dòng tiền (sổ cái append-only,
 * không UPDATE sau).
 *
 * Chống trùng bằng `credit_transactions.idempotency_key` (UNIQUE): cùng key + cùng (phiên, số tiền,
 * ghi chú) → kết quả cũ, không ghi gì; khác → `idempotency_conflict`. Hai request cùng key cho cùng
 * phiên xếp hàng ở khoá phiên. Cùng key cho hai phiên khác nhau chạy song song: bên sau vấp UNIQUE
 * (23505) → rollback cả transaction (bỏ luôn dòng điểm), đọc lại dòng đã có trong lời gọi mới.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DB, Db } from '../db/db.module.js';
import { SessionCorrectionRejected } from './billing-errors.js';
import { CreditLedgerService, LedgerClient } from './credit-ledger.service.js';
import { LoyaltyService } from './loyalty.service.js';

export interface SessionCorrectionInput {
  sessionId: number;
  adminUserId: number;
  /** Tiền trả lại cho tài xế, số nguyên > 0 (route đã kiểm). */
  amountVnd: number;
  /** Đã trim, 10–500 ký tự (route đã kiểm). */
  note: string;
  idempotencyKey: string;
}

export interface SessionCorrectionResult {
  id: number;
  sessionId: number;
  amountVnd: number;
  balanceAfterVnd: number;
  pointsReversed: number;
  pointsNotReversed: number;
  /** Tổng đã sửa của phiên tính tới chính lần này. */
  correctedVnd: number;
  /** = |debit| − `correctedVnd` tại lần này. */
  correctableVnd: number;
  createdBy: { id: number; email: string };
  note: string;
  createdAt: Date;
}

/** `replayed = true`: cùng Idempotency-Key + cùng nội dung, kết quả cũ, không ghi gì. */
export interface SessionCorrectionOutcome {
  result: SessionCorrectionResult;
  replayed: boolean;
}

const IDEMPOTENCY_CONSTRAINT = 'credit_transactions_idempotency_key_key';

interface CorrectionRow {
  id: string;
  session_id: string;
  amount_vnd: string;
  balance_after_vnd: string;
  points_reversed: number;
  points_not_reversed: number;
  created_by_user_id: string;
  email: string;
  note: string;
  created_at: Date;
  corrected_vnd: string;
  debit_vnd: string;
}

/**
 * Lần sửa có `idempotency_key`, kèm tổng đã sửa của phiên tới chính dòng đó và |debit|, để gửi lại
 * trả đúng các số cũ.
 */
const CORRECTION_BY_KEY_SQL = `
  SELECT t.id, t.session_id, t.amount_vnd, t.balance_after_vnd, t.points_reversed,
    t.points_not_reversed, t.created_by_user_id, u.email, t.note, t.created_at,
    (SELECT sum(p.amount_vnd) FROM credit_transactions p
     WHERE p.session_id = t.session_id AND p.adjustment_reason = 'session_correction'
       AND p.credit_account_id = t.credit_account_id AND p.entry_no <= t.entry_no) AS corrected_vnd,
    (SELECT -d.amount_vnd FROM credit_transactions d
     WHERE d.session_id = t.session_id AND d.transaction_type = 'session_debit') AS debit_vnd
  FROM credit_transactions t JOIN users u ON u.id = t.created_by_user_id
  WHERE t.idempotency_key = $1`;

function toResult(r: CorrectionRow): SessionCorrectionResult {
  const corrected = Number(r.corrected_vnd);
  return {
    id: Number(r.id),
    sessionId: Number(r.session_id),
    amountVnd: Number(r.amount_vnd),
    balanceAfterVnd: Number(r.balance_after_vnd),
    pointsReversed: r.points_reversed,
    pointsNotReversed: r.points_not_reversed,
    correctedVnd: corrected,
    correctableVnd: Math.max(Number(r.debit_vnd) - corrected, 0),
    createdBy: { id: Number(r.created_by_user_id), email: r.email },
    note: r.note,
    createdAt: r.created_at,
  };
}

const sameContent = (r: CorrectionRow, input: SessionCorrectionInput) =>
  Number(r.session_id) === input.sessionId &&
  Number(r.amount_vnd) === input.amountVnd &&
  r.note === input.note;

const isKeyViolation = (err: unknown) =>
  (err as { code?: string; constraint?: string }).code === '23505' &&
  (err as { constraint?: string }).constraint === IDEMPOTENCY_CONSTRAINT;

@Injectable()
export class SessionCorrectionService {
  private readonly logger = new Logger(SessionCorrectionService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: CreditLedgerService,
    private readonly loyalty: LoyaltyService,
  ) {}

  /**
   * Ghi một lần sửa số tiền phiên (bút toán bù + đảo điểm) trong một transaction.
   *
   * @throws SessionCorrectionRejected `not_found` | `session_not_billed` |
   *   `correction_exceeds_debit` | `account_closed` | `idempotency_conflict`.
   */
  async correct(input: SessionCorrectionInput): Promise<SessionCorrectionOutcome> {
    let outcome: SessionCorrectionOutcome;
    try {
      outcome = await this.inTransaction((c) => this.correctLocked(c, input));
    } catch (err) {
      if (!isKeyViolation(err)) throw err;
      // Cùng key vừa được ghi cho phiên khác bởi transaction song song (đã rollback toàn bộ).
      const prior = (
        await this.db.$client.query<CorrectionRow>(CORRECTION_BY_KEY_SQL, [input.idempotencyKey])
      ).rows[0];
      if (!prior || !sameContent(prior, input)) {
        throw new SessionCorrectionRejected('idempotency_conflict');
      }
      return { result: toResult(prior), replayed: true };
    }
    if (!outcome.replayed) {
      // Không ghi ghi chú vào log (nội dung do Admin nhập).
      this.logger.log({
        msg: 'session_credit_correction',
        session_id: outcome.result.sessionId,
        admin_id: input.adminUserId,
        credit_transaction_id: outcome.result.id,
        amount_vnd: outcome.result.amountVnd,
        points_reversed: outcome.result.pointsReversed,
        points_not_reversed: outcome.result.pointsNotReversed,
      });
    }
    return outcome;
  }

  private async correctLocked(
    c: LedgerClient,
    input: SessionCorrectionInput,
  ): Promise<SessionCorrectionOutcome> {
    // 1. Khoá phiên (D9: phiên → ví → điểm).
    const session = (
      await c.query<{ payment_mode: string; driver_id: string | null }>(
        'SELECT payment_mode::text, driver_id FROM sessions WHERE id=$1 FOR UPDATE',
        [input.sessionId],
      )
    ).rows[0];
    if (!session) throw new SessionCorrectionRejected('not_found');

    // 2. Gửi lại cùng key (sau khoá phiên: cùng phiên thì request trước đã commit xong).
    const prior = (await c.query<CorrectionRow>(CORRECTION_BY_KEY_SQL, [input.idempotencyKey]))
      .rows[0];
    if (prior) {
      if (!sameContent(prior, input)) throw new SessionCorrectionRejected('idempotency_conflict');
      return { result: toResult(prior), replayed: true };
    }

    // 3. Chỉ phiên csms_billed đã có session_debit.
    const debit = (
      await c.query<{ amount_vnd: string }>(
        "SELECT amount_vnd FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'",
        [input.sessionId],
      )
    ).rows[0];
    if (session.payment_mode !== 'csms_billed' || session.driver_id === null || !debit) {
      throw new SessionCorrectionRejected('session_not_billed');
    }
    const driverId = Number(session.driver_id);
    const debitVnd = -Number(debit.amount_vnd);

    // 4. Khoá ví. Ví đóng → hoàn qua luồng đóng tài khoản (D6).
    const account = (
      await c.query<{ id: string; status: string }>(
        'SELECT id, status::text FROM credit_accounts WHERE driver_id=$1 FOR UPDATE',
        [driverId],
      )
    ).rows[0];
    if (!account) throw new SessionCorrectionRejected('session_not_billed');
    if (account.status === 'closed') throw new SessionCorrectionRejected('account_closed');

    // 5. Tổng đã sửa, dưới khoá ví.
    const done = (
      await c.query<{ corrected: string; handled: string }>(
        `SELECT coalesce(sum(amount_vnd), 0) AS corrected,
           coalesce(sum(points_reversed + points_not_reversed), 0) AS handled
         FROM credit_transactions
         WHERE session_id=$1 AND adjustment_reason='session_correction'`,
        [input.sessionId],
      )
    ).rows[0]!;
    const correctedAfter = Number(done.corrected) + input.amountVnd;
    if (correctedAfter > debitVnd) throw new SessionCorrectionRejected('correction_exceeds_debit');

    // 6. Đảo điểm (khoá loyalty_accounts sau ví).
    const points = await this.loyalty.reverseForSessionCorrection(c, driverId, input.sessionId, {
      debitVnd,
      correctedAfterVnd: correctedAfter,
      priorHandled: Number(done.handled),
    });

    // 7. Bút toán bù, mang người ghi / ghi chú / key / điểm của lần sửa.
    const entry = await this.ledger.post(c, Number(account.id), 'adjustment', input.amountVnd, {
      sessionId: input.sessionId,
      adjustmentReason: 'session_correction',
      correction: {
        createdByUserId: input.adminUserId,
        note: input.note,
        idempotencyKey: input.idempotencyKey,
        pointsReversed: points.reversed,
        pointsNotReversed: points.notReversed,
      },
    });
    const written = (await c.query<CorrectionRow>(CORRECTION_BY_KEY_SQL, [input.idempotencyKey]))
      .rows[0]!;
    if (Number(written.id) !== entry.id) throw new Error('session_correction_readback_mismatch');
    return { result: toResult(written), replayed: false };
  }

  private async inTransaction<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db.$client.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
