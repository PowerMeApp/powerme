/**
 * AccountClosureService — tài xế tự đóng tài khoản (T162; WF-02 D6 theo SD-2f + bổ sung 29/11;
 * SRS UC-ACC-02, BR-P21, BR-P36, MSG22 / MSG23, D-AF, D-AG).
 *
 * `requestClosure` là **một** transaction. Thứ tự khoá: `credit_accounts` → `loyalty_accounts` →
 * (INSERT `refunds`) → `rfid_cards` → `users`; T259: `driver_subscriptions` ngay sau ví. `top_ups`, `refunds`, phiên, intent, hold, stop job
 * chỉ đọc (xem `account-closure.ts`). Khoá ví **trước mọi kiểm tra**: `TopUpService.create`,
 * `DriverChargingService.start` và StartTransaction RFID cũng khoá dòng này nên tự xếp hàng.
 *
 * Bước (D6):
 *  a. khoá ví; b. đã `closed` → kết quả cũ dựng từ sổ; c. blockers → `ClosureNotAllowed`;
 *  d. chia số dư newest-first (`splitClosureRefund`); e. ghi sổ khi còn `active`: `refund` −phần hoàn
 *  + `adjustment closure_non_refundable` −phần dư, hoặc (waive) một `adjustment closure_waiver`
 *  −số dư; f. refund `account_closure` cho từng phần; g. huỷ điểm (`forfeitOnClosure`);
 *  D-AF thẻ `active` → `blocked`; h. `self_close` qua state machine (T228): `users.account_status =
 *  'closed'` + `token_version + 1` + dòng `user_status_events`;
 *  ví `closed`, `closed_at`; i. không có refund → `closure_refunded_at = closed_at`.
 *
 * Kết quả cũ (D6 b, sửa 29/11): refund theo `kind = account_closure`; số không hoàn được / số từ bỏ
 * theo `adjustment_reason` (`closure_non_refundable` / `closure_waiver`, **không bao giờ** `manual`);
 * điểm theo dòng `expire` có `expires_at IS NULL` (chỉ đóng tài khoản ghi dòng như vậy).
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DB, Db } from '../db/db.module.js';
import { SELF_CLOSE_REASON, transitionAccount } from '../users/account-state-machine.js';
import {
  blockActiveCards,
  ClosureBlocker,
  closureRef,
  computeBlockers,
  splitClosureRefund,
} from './account-closure.js';
import { AccountAlreadyClosed, ClosureNotAllowed } from './billing-errors.js';
import { CreditLedgerService, LedgerClient } from './credit-ledger.service.js';
import { LoyaltyService } from './loyalty.service.js';
import { RefundService } from './refund.service.js';
import {
  closureSubscription,
  endSubscriptionForClosure,
  type ClosureSubscription,
} from '../subscriptions/subscription-closure.js';

export interface ClosureResult {
  closed: true;
  closureRef: string;
  refundIds: string[];
  refundTotalVnd: number;
  nonRefundableVnd: number;
  waivedVnd: number;
  pointsForfeited: number;
}

export interface ClosurePreview {
  balanceVnd: number;
  /** Phương án hoàn (mặc định): số được hoàn về nguồn và phần dư không hoàn được. */
  refundableVnd: number;
  nonRefundableVnd: number;
  /** Phương án từ bỏ (`waive_balance`): toàn bộ số dư dương bị bỏ, không hoàn. */
  waivedVnd: number;
  /** = `points_balance` dưới cùng snapshot (đúng số POST sẽ huỷ). */
  pointsForfeited: number;
  blockers: ClosureBlocker[];
  /** T259: gói thành viên sẽ kết thúc ngay khi đóng, không hoàn phí; không chặn đóng. */
  subscription: ClosureSubscription | null;
}

/** `replayed = true`: tài khoản đã `closed` từ trước, kết quả dựng lại, không ghi gì. */
export interface RequestClosureOutcome {
  result: ClosureResult;
  replayed: boolean;
}

interface AccountRow {
  id: string;
  driver_id: string;
  status: string;
  balance_vnd: string;
  closed_at: Date | null;
}

@Injectable()
export class AccountClosureService {
  private readonly logger = new Logger(AccountClosureService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: CreditLedgerService,
    private readonly loyalty: LoyaltyService,
    private readonly refunds: RefundService,
  ) {}

  /**
   * Đóng tài khoản của tài xế (D6). Gọi lại khi đã đóng → kết quả cũ (`replayed`).
   *
   * @throws ClosureNotAllowed còn lý do chặn (đủ danh sách), không ghi gì.
   */
  async requestClosure(
    driverId: number,
    opts: { waiveBalance: boolean },
  ): Promise<RequestClosureOutcome> {
    const outcome = await this.inTransaction(async (c) => {
      const { creditAccountId } = await this.ledger.ensureAccounts(driverId, c);
      // a. Khoá ví trước mọi kiểm tra.
      const acc = (
        await c.query<AccountRow>(
          `SELECT id, driver_id, status::text, balance_vnd, closed_at FROM credit_accounts
           WHERE id = $1 FOR UPDATE`,
          [creditAccountId],
        )
      ).rows[0]!;
      // b. Đã đóng → kết quả cũ.
      if (acc.status === 'closed') {
        return { result: await this.previousResult(c, acc), replayed: true, cards: 0 };
      }
      // c. Lý do chặn (chỉ đọc).
      const balance = Number(acc.balance_vnd);
      const blockers = await computeBlockers(c, driverId, {
        id: creditAccountId,
        status: acc.status,
        balanceVnd: balance,
      });
      if (blockers.length) throw new ClosureNotAllowed(blockers);

      // T259: gói thành viên kết thúc ngay, không hoàn phí (ví → gói).
      await endSubscriptionForClosure(c, driverId);

      // d–f. Chia, ghi sổ khi còn active, tạo refund.
      const refundIds: string[] = [];
      let refundTotalVnd = 0;
      let nonRefundableVnd = 0;
      let waivedVnd = 0;
      if (opts.waiveBalance) {
        if (balance > 0) {
          await this.ledger.post(c, creditAccountId, 'adjustment', -balance, {
            adjustmentReason: 'closure_waiver',
          });
          waivedVnd = balance;
        }
      } else {
        const credited = (
          await c.query<{ id: string; amount_paid_vnd: string }>(
            `SELECT id, amount_paid_vnd FROM top_ups
             WHERE credit_account_id = $1 AND status = 'credited'
             ORDER BY completed_at DESC NULLS LAST, id DESC`,
            [creditAccountId],
          )
        ).rows.map((r) => ({ topUpId: Number(r.id), amountPaidVnd: Number(r.amount_paid_vnd) }));
        const split = splitClosureRefund(balance, credited);
        if (split.refundableVnd > 0) {
          await this.ledger.post(c, creditAccountId, 'refund', -split.refundableVnd);
        }
        if (split.nonRefundableVnd > 0) {
          await this.ledger.post(c, creditAccountId, 'adjustment', -split.nonRefundableVnd, {
            adjustmentReason: 'closure_non_refundable',
          });
        }
        for (const share of split.shares) {
          const id = await this.refunds.create(c, {
            topUpId: share.topUpId,
            kind: 'account_closure',
            amountVnd: share.amountVnd,
            requestedBy: null,
          });
          refundIds.push(String(id));
        }
        refundTotalVnd = split.refundableVnd;
        nonRefundableVnd = split.nonRefundableVnd;
      }

      // g. Điểm (credit → loyalty).
      const pointsForfeited = await this.loyalty.forfeitOnClosure(c, driverId);
      // D-AF: thẻ đang dùng của tài xế bị khoá, giữ liên kết.
      const cards = await blockActiveCards(c, driverId);
      // h. Khoá đăng nhập: active → closed qua state machine (T228), token_version + 1, lịch sử.
      await transitionAccount(c, {
        userId: driverId,
        event: 'self_close',
        actorUserId: driverId,
        reason: SELF_CLOSE_REASON,
      });
      // h + i. Ví closed; không có refund → closure_refunded_at = closed_at (cùng now()).
      const closedAt = (
        await c.query<{ closed_at: Date }>(
          `UPDATE credit_accounts SET status = 'closed', closed_at = now(),
             closure_refunded_at = CASE WHEN $2 THEN now() END, updated_at = now()
           WHERE id = $1 RETURNING closed_at`,
          [creditAccountId, refundIds.length === 0],
        )
      ).rows[0]!.closed_at;

      const result: ClosureResult = {
        closed: true,
        closureRef: closureRef(driverId, closedAt),
        refundIds,
        refundTotalVnd,
        nonRefundableVnd,
        waivedVnd,
        pointsForfeited,
      };
      return { result, replayed: false, cards };
    });

    if (!outcome.replayed) {
      this.logger.log(
        JSON.stringify({
          event: 'account_closed',
          driver_id: driverId,
          closure_ref: outcome.result.closureRef,
          refund_ids: outcome.result.refundIds,
          refund_total_vnd: outcome.result.refundTotalVnd,
          non_refundable_vnd: outcome.result.nonRefundableVnd,
          waived_vnd: outcome.result.waivedVnd,
          points_forfeited: outcome.result.pointsForfeited,
          waive: opts.waiveBalance,
          cards_blocked: outcome.cards,
        }),
      );
    }
    return { result: outcome.result, replayed: outcome.replayed };
  }

  /**
   * Xem trước (D6 ⊕): chỉ đọc, một snapshot REPEATABLE READ READ ONLY, không khoá, không tạo tài
   * khoản. Cùng `computeBlockers` + `splitClosureRefund` với `requestClosure`.
   *
   * @throws AccountAlreadyClosed
   */
  async previewClosure(driverId: number): Promise<ClosurePreview> {
    return this.inTransaction(async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const acc = (
        await c.query<AccountRow>(
          `SELECT id, driver_id, status::text, balance_vnd, closed_at FROM credit_accounts
           WHERE driver_id = $1`,
          [driverId],
        )
      ).rows[0];
      if (acc?.status === 'closed') throw new AccountAlreadyClosed(driverId);
      const points = Number(
        (
          await c.query<{ p: string }>(
            'SELECT coalesce(max(points_balance), 0) AS p FROM loyalty_accounts WHERE driver_id = $1',
            [driverId],
          )
        ).rows[0]!.p,
      );
      if (!acc) {
        // Chưa có ví: số dư 0; blockers vẫn tính (intent / phiên không cần ví để tồn tại).
        const blockers = await computeBlockers(c, driverId, {
          id: 0,
          status: 'active',
          balanceVnd: 0,
        });
        return {
          balanceVnd: 0,
          refundableVnd: 0,
          nonRefundableVnd: 0,
          waivedVnd: 0,
          pointsForfeited: Math.max(points, 0),
          blockers,
          subscription: null,
        };
      }
      const balance = Number(acc.balance_vnd);
      const blockers = await computeBlockers(c, driverId, {
        id: Number(acc.id),
        status: acc.status,
        balanceVnd: balance,
      });
      const credited = (
        await c.query<{ id: string; amount_paid_vnd: string }>(
          `SELECT id, amount_paid_vnd FROM top_ups
           WHERE credit_account_id = $1 AND status = 'credited'
           ORDER BY completed_at DESC NULLS LAST, id DESC`,
          [acc.id],
        )
      ).rows.map((r) => ({ topUpId: Number(r.id), amountPaidVnd: Number(r.amount_paid_vnd) }));
      const split = splitClosureRefund(balance, credited);
      return {
        balanceVnd: balance,
        refundableVnd: split.refundableVnd,
        nonRefundableVnd: split.nonRefundableVnd,
        waivedVnd: Math.max(balance, 0),
        pointsForfeited: Math.max(points, 0),
        blockers,
        subscription: await closureSubscription(c, driverId),
      };
    });
  }

  /** D6 (b): dựng lại kết quả đóng từ dữ liệu đã ghi. */
  private async previousResult(c: LedgerClient, acc: AccountRow): Promise<ClosureResult> {
    const refunds = (
      await c.query<{ id: string; amount_vnd: string }>(
        `SELECT f.id::text AS id, f.amount_vnd FROM refunds f JOIN top_ups t ON t.id = f.top_up_id
         WHERE t.credit_account_id = $1 AND f.kind = 'account_closure' ORDER BY f.id`,
        [acc.id],
      )
    ).rows;
    const adj = (
      await c.query<{ non_refundable: string; waived: string }>(
        `SELECT
           coalesce(-sum(amount_vnd) FILTER (WHERE adjustment_reason = 'closure_non_refundable'), 0)
             AS non_refundable,
           coalesce(-sum(amount_vnd) FILTER (WHERE adjustment_reason = 'closure_waiver'), 0) AS waived
         FROM credit_transactions WHERE credit_account_id = $1 AND transaction_type = 'adjustment'`,
        [acc.id],
      )
    ).rows[0]!;
    const points = (
      await c.query<{ p: string }>(
        `SELECT coalesce(-sum(t.points), 0) AS p FROM loyalty_transactions t
         JOIN loyalty_accounts a ON a.id = t.loyalty_account_id
         WHERE a.driver_id = $1 AND t.transaction_type = 'expire' AND t.expires_at IS NULL`,
        [acc.driver_id],
      )
    ).rows[0]!;
    return {
      closed: true,
      closureRef: closureRef(Number(acc.driver_id), acc.closed_at!),
      refundIds: refunds.map((r) => r.id),
      refundTotalVnd: refunds.reduce((s, r) => s + Number(r.amount_vnd), 0),
      nonRefundableVnd: Number(adj.non_refundable),
      waivedVnd: Number(adj.waived),
      pointsForfeited: Number(points.p),
    };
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
