/**
 * SubscriptionRenewalService (T259, STM-12, ADR-0037) — việc nền `subscription-renew`: gói tới cuối kỳ
 * thì gia hạn, hoãn hoặc cho hết hạn.
 *
 * Mỗi gói MỘT transaction: khoá ví → khoá gói → đọc lại điều kiện dưới khoá, nên hai vòng quét song
 * song, hay quét và huỷ cùng lúc, chỉ cho một kết quả trọn vẹn.
 *
 * - Gia hạn theo đúng phiên bản tài xế đã mua, kể cả khi bản đó đã ngưng bán.
 * - Số dư đủ mà đang bị giữ (phiên sạc, đặt chỗ, phiên RFID chưa xử lý) thì hoãn 5 phút một lần, tối đa
 *   24 giờ kể từ lần hoãn đầu.
 * - Kỳ mới nối liền kỳ cũ; trễ quá 48 giờ (CSMS tắt lâu) thì neo lại tại `now`. Mỗi lần chỉ thu một kỳ.
 * - Lỗi bất ngờ của một gói không chặn gói khác: rollback, rồi dời riêng gói đó 15 phút. Câu dời chỉ
 *   ghi khi gói còn đúng như lúc đọc, để không đè kết quả lượt khác vừa chốt.
 */
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { BackgroundWork, BackgroundWorkRunner } from '../billing/background-work.js';
import { CreditLedgerService } from '../billing/credit-ledger.service.js';
import { DB, Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { periodEnd } from './subscription-period.js';
import { endSubscription, lapseReason, lockOpenSubscription } from './subscription-rows.js';
import {
  applySubscriptionEvent,
  type SubscriptionEndReason,
} from './subscription-state-machine.js';
import { readFunds } from './subscription.service.js';

const MINUTE_MS = 60_000;
const DEFER_MS = 5 * MINUTE_MS;
const DEFER_LIMIT_MS = 24 * 60 * MINUTE_MS;
const FAILURE_RETRY_MS = 15 * MINUTE_MS;
const REANCHOR_AFTER_MS = 48 * 60 * MINUTE_MS;

interface DueRow {
  id: string;
  driver_id: string;
  current_period_end: Date;
}

export type RenewalOutcome = 'renewed' | 'deferred' | 'expired' | 'skipped';
export type RenewalSweep = Record<RenewalOutcome | 'failed', number>;

@Injectable()
export class SubscriptionRenewalService implements BackgroundWork, OnModuleInit {
  readonly name = 'subscription-renew';
  private readonly logger = new Logger(SubscriptionRenewalService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: CreditLedgerService,
    private readonly runner: BackgroundWorkRunner,
  ) {}

  onModuleInit(): void {
    this.runner.register(this);
  }

  async runDue(limit: number, signal: AbortSignal): Promise<number> {
    const r = await this.sweep(new Date(), limit, signal);
    return r.renewed + r.deferred + r.expired + r.skipped + r.failed;
  }

  /** Một lượt quét tối đa `limit` gói đến hạn tại `now`. */
  async sweep(now: Date, limit: number, signal?: AbortSignal): Promise<RenewalSweep> {
    const { rows } = await this.db.$client.query<DueRow>(
      `SELECT id::text AS id, driver_id::text AS driver_id, current_period_end
       FROM driver_subscriptions
       WHERE status <> 'expired' AND next_attempt_at <= $1 AND current_period_end <= $1
       ORDER BY next_attempt_at, id LIMIT $2`,
      [now, limit],
    );
    const result: RenewalSweep = { renewed: 0, deferred: 0, expired: 0, skipped: 0, failed: 0 };
    for (const row of rows) {
      if (signal?.aborted) break;
      try {
        result[await this.settle(row, now)]++;
      } catch (error) {
        result.failed++;
        this.logFailure('renewal', row.id, error);
        await this.postpone(row, now).catch((e: unknown) => this.logFailure('postpone', row.id, e));
      }
    }
    return result;
  }

  private async settle(row: DueRow, now: Date): Promise<RenewalOutcome> {
    return chargeTransaction(this.db, async (c) => {
      const wallet = (
        await c.query<{ id: string; status: string }>(
          `SELECT id::text AS id, status::text AS status FROM credit_accounts
           WHERE driver_id = $1 FOR UPDATE`,
          [row.driver_id],
        )
      ).rows[0];
      if (!wallet) throw new Error('credit_account_missing');
      const s = await lockOpenSubscription(c, row.driver_id);
      if (
        !s ||
        s.id !== row.id ||
        s.next_attempt_at!.getTime() > now.getTime() ||
        s.current_period_end.getTime() > now.getTime()
      )
        return 'skipped';
      const expire = async (reason: SubscriptionEndReason): Promise<RenewalOutcome> => {
        await endSubscription(c, s, reason, now);
        return 'expired';
      };

      const account = (
        await c.query<{ s: string }>('SELECT account_status::text AS s FROM users WHERE id = $1', [
          row.driver_id,
        ])
      ).rows[0]?.s;
      if (wallet.status === 'closed' || account === 'closed') return expire('account_closed');
      if (account !== 'active') return expire('account_suspended');
      const lapsed = lapseReason(s, now);
      if (lapsed) return expire(lapsed);

      const price = Number(s.price_vnd);
      const funds = await readFunds(c, wallet.id);
      if (funds.balanceVnd < price) return expire('insufficient_credit');
      if (funds.availableVnd < price || funds.unresolved > 0) {
        const since = s.renewal_deferred_since ?? now;
        if (now.getTime() - since.getTime() > DEFER_LIMIT_MS) return expire('insufficient_credit');
        await c.query(
          `UPDATE driver_subscriptions SET renewal_deferred_since = $2, next_attempt_at = $3,
             updated_at = now() WHERE id = $1`,
          [s.id, since, new Date(now.getTime() + DEFER_MS)],
        );
        return 'deferred';
      }

      const no = s.current_period_no + 1;
      const late = now.getTime() - s.current_period_end.getTime() > REANCHOR_AFTER_MS;
      const start = late ? now : s.current_period_end;
      const anchor = late ? now : s.anchor_at;
      const anchorNo = late ? no : s.anchor_period_no;
      const end = await periodEnd(c, anchor, no - anchorNo + 1, s.billing_period);
      const debit = await this.ledger.post(c, Number(wallet.id), 'subscription_fee', -price);
      await c.query(
        `UPDATE driver_subscriptions SET status = $2, anchor_at = $3, anchor_period_no = $4,
           current_period_no = $5, current_period_start = $6, current_period_end = $7,
           next_attempt_at = $7, renewal_deferred_since = NULL, updated_at = now() WHERE id = $1`,
        [s.id, applySubscriptionEvent(s.status, 'RENEW'), anchor, anchorNo, no, start, end],
      );
      await c.query(
        `INSERT INTO subscription_periods(subscription_id, period_no, kind, period_start, period_end,
           amount_vnd, credit_transaction_id, created_at)
         VALUES($1, $2, 'renewal', $3, $4, $5, $6, $7)`,
        [s.id, no, start, end, price, debit.id, now],
      );
      return 'renewed';
    });
  }

  private async postpone(row: DueRow, now: Date): Promise<void> {
    await this.db.$client.query(
      `UPDATE driver_subscriptions SET next_attempt_at = $2, updated_at = now()
       WHERE id = $1 AND status <> 'expired' AND current_period_end = $3`,
      [row.id, new Date(now.getTime() + FAILURE_RETRY_MS), row.current_period_end],
    );
  }

  /** Chỉ id và mã lỗi, không có nội dung lỗi. */
  private logFailure(step: string, id: string, error: unknown): void {
    const code =
      error && typeof error === 'object' && 'code' in error ? String(error.code) : 'error';
    this.logger.error(`T259 subscription ${step} failed: subscription=${id} code=${code}`);
  }
}
