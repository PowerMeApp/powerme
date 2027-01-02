/**
 * SubscriptionService (T259 phần A; FR-27, BR-P72, STM-12, ADR-0037) — tài xế mua, đổi, huỷ, xem gói.
 *
 * - Mua và đổi là MỘT transaction: khoá ví → gói → phiên bản gói (FOR SHARE) → `post` −giá → ghi gói và
 *   kỳ 1. Không có bước chờ thanh toán. Không gọi `LoyaltyService` (không tích điểm), không tạo hoá đơn.
 * - Tiền: số dư KHẢ DỤNG (đã trừ tiền giữ cho phiên và đặt chỗ) phải đủ, và không còn phiên thẻ RFID
 *   chưa xử lý — cùng công thức với `card-eligibility.ts`, đọc dưới khoá ví.
 * - Mọi mốc giờ của một thao tác ghi từ cùng một `now`, lấy SAU khi có khoá ví; không dùng `now()` của DB.
 */
import { Inject, Injectable } from '@nestjs/common';
import { CreditLedgerService } from '../billing/credit-ledger.service.js';
import { DB, Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { availableCreditSql, unresolvedRfidSql } from '../sessions/credit-availability.js';
import { SubscriptionRejected } from './subscription-errors.js';
import { periodEnd } from './subscription-period.js';
import { PLAN_COLUMNS, planBody, type PlanBody, type PlanRow } from './subscription-plan-view.js';
import {
  endSubscription,
  lapseReason,
  lockOpenSubscription,
  type SubscriptionClient,
} from './subscription-rows.js';
import { applySubscriptionEvent } from './subscription-state-machine.js';

/** Còn từ 3 ngày trở xuống thì app nhắc gia hạn (MSG51). */
const REMINDER_MS = 3 * 24 * 3600_000;

export interface CurrentSubscription {
  subscription_id: string;
  status: 'active' | 'cancel_scheduled';
  plan: PlanBody;
  started_at: string;
  current_period_start: string;
  current_period_end: string;
  auto_renew: boolean;
  renewal: { at: string; price_vnd: number; reminder_due: boolean; missing_vnd: number } | null;
  can_switch_to_annual: boolean;
}

export interface CurrentBody {
  subscription: CurrentSubscription | null;
}

export interface ReceiptPage {
  items: {
    receipt_id: string;
    kind: 'purchase' | 'renewal' | 'switch';
    plan_name: string;
    billing_period: 'monthly' | 'annual';
    period_start: string;
    period_end: string;
    amount_vnd: number;
    paid_at: string;
    transaction_id: string;
  }[];
  total: number;
  page: number;
  page_size: number;
}

/** Tiền khả dụng và số phiên RFID chưa xử lý của một ví (đọc dưới khoá ví khi sắp trừ tiền). */
export async function readFunds(
  c: SubscriptionClient,
  accountId: number | string,
): Promise<{ balanceVnd: number; availableVnd: number; unresolved: number }> {
  const r = (
    await c.query<{ balance: string; available: string; unresolved: string }>(
      `SELECT a.balance_vnd::text AS balance,
         ${availableCreditSql('a.driver_id', 'a.balance_vnd')}::text AS available,
         ${unresolvedRfidSql('a.driver_id')}::text AS unresolved
       FROM credit_accounts a WHERE a.id = $1`,
      [accountId],
    )
  ).rows[0]!;
  return {
    balanceVnd: Number(r.balance),
    availableVnd: Number(r.available),
    unresolved: Number(r.unresolved),
  };
}

@Injectable()
export class SubscriptionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: CreditLedgerService,
  ) {}

  /** Gói đang bán, giá thấp trước. */
  async plans(): Promise<{ items: PlanBody[] }> {
    const { rows } = await this.db.$client.query<PlanRow>(
      `SELECT ${PLAN_COLUMNS} FROM subscription_plans p WHERE p.status = 'published'
       ORDER BY p.price_vnd, p.id`,
    );
    return { items: rows.map(planBody) };
  }

  async current(driverId: number, now: Date = new Date()): Promise<CurrentBody> {
    return this.view(this.db.$client, driverId, now);
  }

  /** Mua. `created = false`: gửi lại cùng key, không ghi gì. @throws SubscriptionRejected */
  purchase(driverId: number, key: string, planId: number, now?: Date) {
    return this.buy('purchase', driverId, key, planId, now);
  }

  /** Đổi gói tháng (kể cả đã hẹn huỷ) sang gói năm, trừ đủ giá gói năm. @throws SubscriptionRejected */
  switchToAnnual(driverId: number, key: string, planId: number, now?: Date) {
    return this.buy('switch', driverId, key, planId, now);
  }

  /** Huỷ, hiệu lực cuối kỳ, không hoàn tiền. Gọi lại không đổi gì. @throws SubscriptionRejected */
  async cancel(driverId: number, now?: Date): Promise<CurrentBody> {
    return chargeTransaction(this.db, async (c) => {
      // Ví trước, như mọi đường khác: xếp hàng với vòng quét gia hạn.
      await c.query('SELECT 1 FROM credit_accounts WHERE driver_id = $1 FOR UPDATE', [driverId]);
      const at = now ?? new Date();
      const s = await lockOpenSubscription(c, driverId);
      if (!s || lapseReason(s, at)) throw new SubscriptionRejected('subscription_not_found');
      if (s.status === 'active')
        await c.query(
          `UPDATE driver_subscriptions SET status = $2, cancelled_at = $3,
             next_attempt_at = current_period_end, renewal_deferred_since = NULL, updated_at = now()
           WHERE id = $1`,
          [s.id, applySubscriptionEvent(s.status, 'CANCEL'), at],
        );
      // Gói tháng đang chờ gia hạn mà huỷ thì kỳ đã qua: vẫn trả chính gói vừa huỷ.
      return this.view(c, driverId, at, true);
    });
  }

  /** Biên nhận (mỗi lần thu phí một dòng), mới nhất trước. */
  async receipts(driverId: number, page: number, pageSize: number): Promise<ReceiptPage> {
    const from = `FROM subscription_periods r JOIN driver_subscriptions s ON s.id = r.subscription_id
      JOIN subscription_plans p ON p.id = s.plan_id WHERE s.driver_id = $1`;
    const [count, rows] = await Promise.all([
      this.db.$client.query<{ n: string }>(`SELECT count(*)::text AS n ${from}`, [driverId]),
      this.db.$client.query<{
        id: string;
        kind: ReceiptPage['items'][number]['kind'];
        name: string;
        billing_period: 'monthly' | 'annual';
        period_start: Date;
        period_end: Date;
        amount_vnd: string;
        created_at: Date;
        transaction_id: string;
      }>(
        `SELECT r.id::text AS id, r.kind, p.name, p.billing_period, r.period_start, r.period_end,
           r.amount_vnd::text AS amount_vnd, r.created_at,
           r.credit_transaction_id::text AS transaction_id
         ${from} ORDER BY r.created_at DESC, r.id DESC LIMIT $2 OFFSET $3`,
        [driverId, pageSize, (page - 1) * pageSize],
      ),
    ]);
    return {
      items: rows.rows.map((r) => ({
        receipt_id: r.id,
        kind: r.kind,
        plan_name: r.name,
        billing_period: r.billing_period,
        period_start: r.period_start.toISOString(),
        period_end: r.period_end.toISOString(),
        amount_vnd: Number(r.amount_vnd),
        paid_at: r.created_at.toISOString(),
        transaction_id: r.transaction_id,
      })),
      total: Number(count.rows[0]!.n),
      page,
      page_size: pageSize,
    };
  }

  private async buy(
    origin: 'purchase' | 'switch',
    driverId: number,
    key: string,
    planId: number,
    now?: Date,
  ): Promise<{ created: boolean; body: CurrentBody }> {
    return chargeTransaction(this.db, async (c) => {
      // 1. Khoá ví trước mọi kiểm tra.
      const { creditAccountId } = await this.ledger.ensureAccounts(driverId, c);
      const wallet = (
        await c.query<{ status: string }>(
          'SELECT status::text AS status FROM credit_accounts WHERE id = $1 FOR UPDATE',
          [creditAccountId],
        )
      ).rows[0]!;
      const at = now ?? new Date();

      // 2. Gửi lại cùng key: trả gói hiện tại, kể cả khi gói đã ngưng bán.
      const prior = (
        await c.query<{ plan_id: string; origin: string }>(
          `SELECT plan_id::text AS plan_id, origin FROM driver_subscriptions
           WHERE driver_id = $1 AND idempotency_key = $2`,
          [driverId, key],
        )
      ).rows[0];
      if (prior) {
        if (prior.plan_id !== String(planId) || prior.origin !== origin)
          throw new SubscriptionRejected('idempotency_conflict');
        return { created: false, body: await this.view(c, driverId, at) };
      }

      // 3. Đọc lại tài khoản sau khi khoá ví: Admin đóng (T228) giữ ví `active`.
      const account = (
        await c.query<{ s: string }>('SELECT account_status::text AS s FROM users WHERE id = $1', [
          driverId,
        ])
      ).rows[0]?.s;
      if (wallet.status === 'closed' || account === 'closed')
        throw new SubscriptionRejected('account_closed');
      if (account !== 'active') throw new SubscriptionRejected('account_locked');

      // 4. Gói đang có. Kỳ đã qua mà vòng quét chưa tới thì cho hết hạn ngay tại đây.
      let open = await lockOpenSubscription(c, driverId);
      const lapsed = open && lapseReason(open, at);
      if (open && lapsed) {
        await endSubscription(c, open, lapsed, at);
        open = null;
      }
      if (origin === 'purchase') {
        if (open) throw new SubscriptionRejected('subscription_exists');
      } else {
        if (!open) throw new SubscriptionRejected('subscription_not_found');
        if (open.billing_period === 'annual') throw new SubscriptionRejected('annual_term_active');
      }

      // 5. Gói muốn mua: FOR SHARE để không bị ngưng bán giữa chừng.
      const plan = (
        await c.query<{ billing_period: 'monthly' | 'annual'; price_vnd: string }>(
          `SELECT billing_period, price_vnd::text AS price_vnd FROM subscription_plans
           WHERE id = $1 AND status = 'published' FOR SHARE`,
          [planId],
        )
      ).rows[0];
      if (!plan) throw new SubscriptionRejected('plan_not_available');
      if (origin === 'switch' && plan.billing_period !== 'annual')
        throw new SubscriptionRejected('switch_not_allowed');

      // 6. Tiền.
      const price = Number(plan.price_vnd);
      const funds = await readFunds(c, creditAccountId);
      if (funds.availableVnd < price || funds.unresolved > 0)
        throw new SubscriptionRejected('insufficient_credit', {
          missingVnd: Math.max(0, price - funds.availableVnd),
          rfidUnresolved: funds.unresolved > 0,
        });

      // 7. Trừ ví, kết thúc gói cũ (khi đổi), ghi gói mới và kỳ 1.
      const debit = await this.ledger.post(c, creditAccountId, 'subscription_fee', -price);
      if (open) await endSubscription(c, open, 'switched', at);
      const end = await periodEnd(c, at, 1, plan.billing_period);
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO driver_subscriptions(driver_id, plan_id, origin, started_at, anchor_at,
             current_period_start, current_period_end, next_attempt_at, idempotency_key, created_at)
           VALUES($1, $2, $3, $4, $4, $4, $5, $5, $6, $4) RETURNING id::text AS id`,
          [driverId, planId, origin, at, end, key],
        )
      ).rows[0]!.id;
      await c.query(
        `INSERT INTO subscription_periods(subscription_id, period_no, kind, period_start, period_end,
           amount_vnd, credit_transaction_id, created_at) VALUES($1, 1, $2, $3, $4, $5, $6, $3)`,
        [id, origin, at, end, price, debit.id],
      );
      return { created: true, body: await this.view(c, driverId, at) };
    });
  }

  /** Body của `GET /subscriptions/current`. `keepLapsed`: vẫn trả gói dù kỳ đã qua. */
  private async view(
    c: SubscriptionClient,
    driverId: number,
    now: Date,
    keepLapsed = false,
  ): Promise<CurrentBody> {
    const r = (
      await c.query<
        PlanRow & {
          id: string;
          status: 'active' | 'cancel_scheduled';
          started_at: Date;
          current_period_start: Date;
          current_period_end: Date;
          annual_on_sale: boolean;
          account_id: string;
        }
      >(
        `SELECT s.id::text AS id, s.status, s.started_at, s.current_period_start,
           s.current_period_end, ${PLAN_COLUMNS}, a.id::text AS account_id,
           EXISTS (SELECT 1 FROM subscription_plans y
             WHERE y.status = 'published' AND y.billing_period = 'annual') AS annual_on_sale
         FROM driver_subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
         JOIN credit_accounts a ON a.driver_id = s.driver_id
         WHERE s.driver_id = $1 AND s.status <> 'expired'`,
        [driverId],
      )
    ).rows[0];
    if (!r || (!keepLapsed && lapseReason(r, now))) return { subscription: null };
    const plan = planBody(r);
    const monthly = r.billing_period === 'monthly';
    const autoRenew = monthly && r.status === 'active';
    const end = r.current_period_end;
    return {
      subscription: {
        subscription_id: r.id,
        status: r.status,
        plan,
        started_at: r.started_at.toISOString(),
        current_period_start: r.current_period_start.toISOString(),
        current_period_end: end.toISOString(),
        auto_renew: autoRenew,
        renewal: autoRenew
          ? {
              at: end.toISOString(),
              price_vnd: plan.price_vnd,
              reminder_due: end.getTime() - now.getTime() <= REMINDER_MS,
              missing_vnd: Math.max(
                0,
                plan.price_vnd - (await readFunds(c, r.account_id)).availableVnd,
              ),
            }
          : null,
        // Đúng cả khi gói tháng đã hẹn huỷ: gói đó vẫn đổi sang năm được.
        can_switch_to_annual: monthly && r.annual_on_sale,
      },
    };
  }
}
