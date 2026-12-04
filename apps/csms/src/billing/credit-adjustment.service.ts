/**
 * CreditAdjustmentService — Admin cộng / trừ credit thủ công cho tài xế, duyệt 4 mắt khi vượt ngưỡng
 * (T233).
 *
 * Vì sao tồn tại: CSKH cần bồi thường, khuyến mãi tay hoặc sửa sai số dư mà không đi qua top-up /
 * phiên. Một lần điều chỉnh = một dòng `credit_adjustments` (người tạo, lý do, ghi chú, khoá) và,
 * khi được áp dụng, đúng một dòng sổ cái `adjustment` lý do `manual` qua `CreditLedgerService.post`
 * (sổ cái append-only, chỉ `post` INSERT). Các cột người tạo / ghi chú / khoá KHÔNG nằm trên
 * `credit_transactions`: CHECK `credit_transactions_session_correction_check` (0038) cấm chúng trên
 * dòng không phải `session_correction`.
 *
 * Trạng thái qua `CreditAdjustmentStateMachine`: |amount| ≤ ngưỡng → `applied` ngay (201);
 * > ngưỡng → `pending_approval` (202), Admin KHÁC duyệt (`applied`, ghi sổ lúc duyệt) hoặc từ chối
 * (`rejected`; người tạo được tự từ chối = huỷ, Khang 04/12).
 *
 * Thứ tự khoá: `credit_adjustments` (INSERT / `FOR UPDATE`) → `credit_accounts` (trong `post`).
 * Không đường nào khoá ví trước rồi mới khoá `credit_adjustments`. Tài xế chưa có ví → tạo bằng
 * `ensureAccounts` như `TopUpService.create` (Khang 04/12); `ensureAccounts` không khoá dòng có sẵn.
 *
 * Idempotency-Key (mẫu T151): `credit_adjustments.idempotency_key` UNIQUE. `INSERT … ON CONFLICT DO
 * NOTHING`; trùng → `SELECT … FOR UPDATE` (chờ transaction kia commit), cùng (tài xế, số tiền, lý
 * do, ghi chú) → trả kết quả cũ với cùng mã HTTP, không ghi gì; khác → `idempotency_conflict`.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DB, Db } from '../db/db.module.js';
import { CreditAdjustmentRejected, LedgerPostRejected } from './billing-errors.js';
import {
  CreditAdjustmentStateMachine,
  requiresApproval,
  type CreditAdjustmentStatus,
} from './credit-adjustment-state-machine.js';
import {
  CREDIT_ADJUSTMENT_CONFIG,
  type CreditAdjustmentConfig,
} from './credit-adjustment.config.js';
import { CreditLedgerService } from './credit-ledger.service.js';

export const MANUAL_ADJUSTMENT_REASONS = [
  'compensation',
  'cs_promotion',
  'correction',
  'other',
] as const;
export type ManualAdjustmentReason = (typeof MANUAL_ADJUSTMENT_REASONS)[number];

export interface CreateCreditAdjustmentInput {
  driverId: number;
  /** Số nguyên ≠ 0 (route đã kiểm); âm = trừ ví. */
  amountVnd: number;
  reasonCode: ManualAdjustmentReason;
  /** Đã trim, 10–500 ký tự (route đã kiểm). */
  note: string;
  idempotencyKey: string;
  adminId: number;
}

export interface CreditAdjustmentView {
  id: number;
  userId: number;
  creditAccountId: number;
  amountVnd: number;
  reasonCode: ManualAdjustmentReason;
  note: string;
  status: CreditAdjustmentStatus;
  createdBy: { id: number; email: string };
  createdAt: Date;
  decidedBy: { id: number; email: string } | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  creditTransactionId: number | null;
  /** Số dư sau dòng sổ (khi `applied`). */
  balanceAfterVnd: number | null;
  driver: { id: number; fullName: string; email: string };
}

/** `httpStatus`: 201 = đã ghi sổ ngay, 202 = chờ duyệt; gửi lại cùng key trả lại đúng mã cũ. */
export interface CreateCreditAdjustmentOutcome {
  adjustment: CreditAdjustmentView;
  httpStatus: 201 | 202;
  replayed: boolean;
}

export interface CreditAdjustmentPage {
  items: CreditAdjustmentView[];
  total: number;
  page: number;
  pageSize: number;
}

interface AdjustmentRow {
  id: string;
  user_id: string;
  credit_account_id: string;
  amount_vnd: string;
  reason_code: ManualAdjustmentReason;
  note: string;
  status: CreditAdjustmentStatus;
  created_by: string;
  created_by_email: string;
  created_at: Date;
  decided_by: string | null;
  decided_by_email: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  credit_transaction_id: string | null;
  balance_after_vnd: string | null;
  driver_name: string;
  driver_email: string;
}

const VIEW_SELECT = `SELECT j.id::text, j.user_id::text, j.credit_account_id::text,
    j.amount_vnd::text, j.reason_code::text, j.note, j.status::text, j.created_by::text,
    cu.email AS created_by_email, j.created_at, j.decided_by::text, du.email AS decided_by_email,
    j.decided_at, j.decision_note, j.credit_transaction_id::text,
    ct.balance_after_vnd::text, d.full_name AS driver_name, d.email AS driver_email
  FROM credit_adjustments j
  JOIN users d ON d.id = j.user_id
  JOIN users cu ON cu.id = j.created_by
  LEFT JOIN users du ON du.id = j.decided_by
  LEFT JOIN credit_transactions ct ON ct.id = j.credit_transaction_id`;

const KEY_CONSTRAINT = 'credit_adjustments_idempotency_key_key';

function toView(r: AdjustmentRow): CreditAdjustmentView {
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    creditAccountId: Number(r.credit_account_id),
    amountVnd: Number(r.amount_vnd),
    reasonCode: r.reason_code,
    note: r.note,
    status: r.status,
    createdBy: { id: Number(r.created_by), email: r.created_by_email },
    createdAt: r.created_at,
    decidedBy:
      r.decided_by === null ? null : { id: Number(r.decided_by), email: r.decided_by_email! },
    decidedAt: r.decided_at,
    decisionNote: r.decision_note,
    creditTransactionId: r.credit_transaction_id === null ? null : Number(r.credit_transaction_id),
    balanceAfterVnd: r.balance_after_vnd === null ? null : Number(r.balance_after_vnd),
    driver: { id: Number(r.user_id), fullName: r.driver_name, email: r.driver_email },
  };
}

/** Mã HTTP của lần tạo: ghi ngay (applied, chưa qua duyệt) = 201; còn lại đã đi đường chờ duyệt. */
function createdStatus(r: { status: string; decided_by: string | null }): 201 | 202 {
  return r.status === 'applied' && r.decided_by === null ? 201 : 202;
}

function sameContent(
  r: { user_id: string; amount_vnd: string; reason_code: string; note: string },
  i: CreateCreditAdjustmentInput,
): boolean {
  return (
    Number(r.user_id) === i.driverId &&
    Number(r.amount_vnd) === i.amountVnd &&
    r.reason_code === i.reasonCode &&
    r.note === i.note
  );
}

function isKeyViolation(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === '23505' && e.constraint === KEY_CONSTRAINT;
}

@Injectable()
export class CreditAdjustmentService {
  private readonly stm = new CreditAdjustmentStateMachine();
  private readonly logger = new Logger(CreditAdjustmentService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: CreditLedgerService,
    @Inject(CREDIT_ADJUSTMENT_CONFIG) private readonly config: CreditAdjustmentConfig,
  ) {}

  /**
   * Tạo một điều chỉnh: ≤ ngưỡng ghi sổ ngay, > ngưỡng chờ duyệt.
   *
   * @throws CreditAdjustmentRejected `not_found` (không phải tài xế) | `idempotency_conflict` |
   *   `account_closed` | `closed_account_overdraw` — không ghi gì.
   */
  async create(input: CreateCreditAdjustmentInput): Promise<CreateCreditAdjustmentOutcome> {
    let outcome: CreateCreditAdjustmentOutcome;
    try {
      outcome = await this.inTransaction((c) => this.createIn(c, input));
    } catch (err) {
      if (!isKeyViolation(err)) throw err;
      // Đường hiếm: key bị ghi giữa ON CONFLICT và RETURNING bởi transaction khác (đã rollback).
      const prior = (
        await this.db.$client.query<AdjustmentRow>(`${VIEW_SELECT} WHERE j.idempotency_key = $1`, [
          input.idempotencyKey,
        ])
      ).rows[0];
      if (!prior || !sameContent(prior, input))
        throw new CreditAdjustmentRejected('idempotency_conflict');
      return { adjustment: toView(prior), httpStatus: createdStatus(prior), replayed: true };
    }
    if (!outcome.replayed) this.log('credit_adjustment_created', input.adminId, outcome.adjustment);
    return outcome;
  }

  /**
   * Admin khác người tạo duyệt yêu cầu `pending_approval` → ghi sổ, `applied`.
   *
   * @throws CreditAdjustmentRejected `not_found` | `self_approval_forbidden` | `account_closed` |
   *   `closed_account_overdraw`
   * @throws InvalidTransition('CA', from, 'APPROVE') — đã xử lý
   */
  async approve(id: number, adminId: number): Promise<CreditAdjustmentView> {
    const view = await this.inTransaction(async (c) => {
      const locked = await this.lock(c, id);
      if (locked.status === 'pending_approval' && Number(locked.created_by) === adminId)
        throw new CreditAdjustmentRejected('self_approval_forbidden');
      const step = this.stm.apply(locked.status, 'APPROVE');
      const txId = await this.post(c, locked);
      await c.query(
        `UPDATE credit_adjustments SET status = $2::credit_adjustment_status, decided_by = $3,
           decided_at = now(), credit_transaction_id = $4, updated_at = now() WHERE id = $1`,
        [id, step.to, adminId, txId],
      );
      return this.read(c, id);
    });
    this.log('credit_adjustment_approved', adminId, view);
    return view;
  }

  /**
   * Từ chối yêu cầu `pending_approval` (người tạo tự từ chối = huỷ). Không ghi sổ.
   *
   * @throws CreditAdjustmentRejected `not_found`
   * @throws InvalidTransition('CA', from, 'REJECT') — đã xử lý
   */
  async reject(id: number, adminId: number, note: string): Promise<CreditAdjustmentView> {
    const view = await this.inTransaction(async (c) => {
      const locked = await this.lock(c, id);
      const step = this.stm.apply(locked.status, 'REJECT');
      await c.query(
        `UPDATE credit_adjustments SET status = $2::credit_adjustment_status, decided_by = $3,
           decided_at = now(), decision_note = $4, updated_at = now() WHERE id = $1`,
        [id, step.to, adminId, note],
      );
      return this.read(c, id);
    });
    this.log('credit_adjustment_rejected', adminId, view);
    return view;
  }

  /** Danh sách mới nhất trước, lọc theo trạng thái (hàng chờ duyệt = `pending_approval`). */
  async list(q: {
    status?: CreditAdjustmentStatus;
    page: number;
    pageSize: number;
  }): Promise<CreditAdjustmentPage> {
    const where = q.status ? 'WHERE j.status = $1::credit_adjustment_status' : '';
    const params: unknown[] = q.status ? [q.status] : [];
    const rows = (
      await this.db.$client.query<AdjustmentRow>(
        `${VIEW_SELECT} ${where} ORDER BY j.created_at DESC, j.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, q.pageSize, (q.page - 1) * q.pageSize],
      )
    ).rows;
    const total = Number(
      (
        await this.db.$client.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM credit_adjustments j ${where}`,
          params,
        )
      ).rows[0]!.n,
    );
    return { items: rows.map(toView), total, page: q.page, pageSize: q.pageSize };
  }

  private async createIn(
    c: PoolClient,
    input: CreateCreditAdjustmentInput,
  ): Promise<CreateCreditAdjustmentOutcome> {
    const user = (
      await c.query<{ role: string }>('SELECT role::text AS role FROM users WHERE id = $1', [
        input.driverId,
      ])
    ).rows[0];
    if (!user || user.role !== 'driver') throw new CreditAdjustmentRejected('not_found');
    const { creditAccountId } = await this.ledger.ensureAccounts(input.driverId, c);
    const initial = this.stm.initial(
      requiresApproval(input.amountVnd, this.config.approvalThresholdVnd),
    );
    // Chờ duyệt: chưa có dòng sổ, nên ghi `pending_approval` ngay. Ghi ngay: tạm `pending_approval`
    // rồi chuyển `applied` cùng transaction sau khi `post` (CHECK applied ⇔ có credit_transaction_id).
    const inserted = (
      await c.query<{ id: string }>(
        `INSERT INTO credit_adjustments (user_id, credit_account_id, amount_vnd, reason_code, note,
           status, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4::manual_adjustment_reason, $5, 'pending_approval', $6, $7)
         ON CONFLICT (idempotency_key) DO NOTHING RETURNING id::text`,
        [
          input.driverId,
          creditAccountId,
          input.amountVnd,
          input.reasonCode,
          input.note,
          input.idempotencyKey,
          input.adminId,
        ],
      )
    ).rows[0];
    if (!inserted) {
      const prior = (
        await c.query<AdjustmentRow & { idempotency_key: string }>(
          `SELECT id::text, user_id::text, amount_vnd::text, reason_code::text, note, status::text,
             decided_by::text
           FROM credit_adjustments WHERE idempotency_key = $1 FOR UPDATE`,
          [input.idempotencyKey],
        )
      ).rows[0]!;
      if (!sameContent(prior, input)) throw new CreditAdjustmentRejected('idempotency_conflict');
      return {
        adjustment: await this.read(c, Number(prior.id)),
        httpStatus: createdStatus(prior),
        replayed: true,
      };
    }
    const id = Number(inserted.id);
    if (initial.to === 'applied') {
      const txId = await this.post(c, {
        credit_account_id: String(creditAccountId),
        amount_vnd: String(input.amountVnd),
      });
      await c.query(
        `UPDATE credit_adjustments SET status = $2::credit_adjustment_status,
           credit_transaction_id = $3, updated_at = now() WHERE id = $1`,
        [id, initial.to, txId],
      );
      return { adjustment: await this.read(c, id), httpStatus: 201, replayed: false };
    }
    // Chờ duyệt: báo sớm ca chắc chắn bị ledger từ chối (đọc không khoá; kiểm thật lúc duyệt).
    const acct = (
      await c.query<{ status: string; balance_vnd: string }>(
        'SELECT status::text, balance_vnd::text FROM credit_accounts WHERE id = $1',
        [creditAccountId],
      )
    ).rows[0]!;
    if (acct.status === 'closed') {
      if (input.amountVnd > 0) throw new CreditAdjustmentRejected('account_closed');
      if (Number(acct.balance_vnd) + input.amountVnd < 0)
        throw new CreditAdjustmentRejected('closed_account_overdraw');
    }
    return { adjustment: await this.read(c, id), httpStatus: 202, replayed: false };
  }

  /** Ghi dòng sổ `adjustment` / `manual`; lỗi ledger trên ví closed → mã 409 của T233. */
  private async post(
    c: PoolClient,
    r: { credit_account_id: string; amount_vnd: string },
  ): Promise<number> {
    try {
      const entry = await this.ledger.post(
        c,
        Number(r.credit_account_id),
        'adjustment',
        Number(r.amount_vnd),
        { adjustmentReason: 'manual' },
      );
      return entry.id;
    } catch (err) {
      if (!(err instanceof LedgerPostRejected)) throw err;
      // Ví closed: cộng → `invalid_amount` (CLOSED_ALLOWED chỉ nhận số âm); trừ quá số dư →
      // `closed_account_overdraw`. Số tiền ≠ 0 đã kiểm ở route, nên `invalid_amount` chỉ còn ca này.
      if (err.reason === 'closed_account_overdraw')
        throw new CreditAdjustmentRejected('closed_account_overdraw');
      if (err.reason === 'account_closed' || err.reason === 'invalid_amount')
        throw new CreditAdjustmentRejected('account_closed');
      throw err;
    }
  }

  private async lock(c: PoolClient, id: number) {
    const row = (
      await c.query<{
        status: CreditAdjustmentStatus;
        created_by: string;
        credit_account_id: string;
        amount_vnd: string;
      }>(
        `SELECT status::text, created_by::text, credit_account_id::text, amount_vnd::text
         FROM credit_adjustments WHERE id = $1 FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (!row) throw new CreditAdjustmentRejected('not_found');
    return row;
  }

  private async read(c: PoolClient, id: number): Promise<CreditAdjustmentView> {
    return toView((await c.query<AdjustmentRow>(`${VIEW_SELECT} WHERE j.id = $1`, [id])).rows[0]!);
  }

  /** Không ghi ghi chú vào log (nội dung do Admin nhập). */
  private log(event: string, adminId: number, v: CreditAdjustmentView): void {
    this.logger.log(
      JSON.stringify({
        event,
        admin_id: adminId,
        adjustment_id: v.id,
        driver_id: v.userId,
        amount_vnd: v.amountVnd,
        reason_code: v.reasonCode,
        status: v.status,
        credit_transaction_id: v.creditTransactionId,
      }),
    );
  }

  private async inTransaction<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db.$client.connect();
    try {
      await client.query('BEGIN');
      const out = await work(client);
      await client.query('COMMIT');
      return out;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
