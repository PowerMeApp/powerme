/**
 * T259 phần A (FR-27, BR-P72, STM-12, ADR-0037) — tài xế mua, đổi, huỷ gói; vòng quét gia hạn; đóng
 * tài khoản. Postgres thật; HTTP thật cho Driver API. Mọi ca lịch dùng `now` cố định truyền vào.
 *
 * Sau MỖI ca: số dư = tổng sổ cái, mỗi dòng `subscription_fee` khớp đúng một kỳ, không có điểm thưởng
 * hay hoá đơn nào phát sinh (`moneyProblems`).
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { Logger } from '@nestjs/common';
import { adminCloseDriver } from '../src/billing/admin-account-closure.js';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { createDb, type Db } from '../src/db/db.module.js';
import type { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { loadChargePolicy } from '../src/sessions/charge-policy.config.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { publishPlan, createDraft, retirePlan } from '../src/subscriptions/subscription-plans.js';
import { SubscriptionRenewalService } from '../src/subscriptions/subscription-renewal.service.js';
import { transitionAccount } from '../src/users/account-state-machine.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import {
  NO_MONEY_PROBLEMS,
  subscriptionFixture,
  type TestDriver,
} from './helpers/subscriptions.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const MONTHLY = 99_000;
const ANNUAL = 990_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (iso: string) => new Date(iso);
const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);
/** 04/01/2027 09:00 giờ VN; kỳ đầu kết thúc 04/02 09:00. */
const T0 = at('2027-01-04T02:00:00Z');
const END1 = at('2027-02-04T02:00:00Z');
const END2 = at('2027-03-04T02:00:00Z');
const NONE = { renewed: 0, deferred: 0, expired: 0, skipped: 0, failed: 0 };

describeDb('T259a — gói thành viên của tài xế', () => {
  let db: Db;
  let h: AdminConsole;
  let f: ReturnType<typeof subscriptionFixture>;
  let renewal: SubscriptionRenewalService;
  let monthly: number;
  let annual: number;
  let seq = 0;

  const key = () => `t259-buy-${++seq}`;
  const buy = (d: TestDriver, now: Date, plan = monthly, k = key()) =>
    h.subscriptions.purchase(d.id, k, plan, now);
  const sweep = (now: Date, limit = 20) => renewal.sweep(now, limit);
  const rejected = (code: string) => ({ name: 'SubscriptionRejected', code });

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't259a');
    f = subscriptionFixture(db, h.ledger, () => h.adminId);
    const runner = { register: jest.fn(), kick: jest.fn() } as unknown as BackgroundWorkRunner;
    renewal = new SubscriptionRenewalService(db, h.ledger, runner);
    monthly = await f.plan('POWER-THANG', 'monthly', MONTHLY);
    annual = await f.plan('POWER-NAM', 'annual', ANNUAL);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await f.releaseGates();
    expect(await f.moneyProblems()).toEqual(NO_MONEY_PROBLEMS);
    await f.closeLeftovers();
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  describe('mua', () => {
    it('TC-F22-01 ví 500.000 mua gói 99.000 → còn 401.000, một phí, một kỳ, một biên nhận', async () => {
      const d = await f.driver(500_000);
      const { created, body } = await buy(d, T0);
      expect(created).toBe(true);
      expect(body).toEqual({
        subscription: {
          subscription_id: expect.stringMatching(/^\d+$/),
          status: 'active',
          plan: {
            plan_id: String(monthly),
            plan_code: 'POWER-THANG',
            version_no: 1,
            name: 'Gói POWER-THANG',
            description: null,
            billing_period: 'monthly',
            price_vnd: MONTHLY,
            benefits: {
              energy_discount_pct: { off_peak: 15, normal: 10, peak: 0 },
              extra_grace_min: 10,
            },
          },
          started_at: T0.toISOString(),
          current_period_start: T0.toISOString(),
          current_period_end: END1.toISOString(),
          auto_renew: true,
          renewal: {
            at: END1.toISOString(),
            price_vnd: MONTHLY,
            reminder_due: false,
            missing_vnd: 0,
          },
          can_switch_to_annual: true,
        },
      });
      expect(await f.balance(d)).toBe(401_000);
      expect(await f.fees(d)).toEqual([-MONTHLY]);
      const receipts = await h.subscriptions.receipts(d.id, 1, 20);
      const fee = (
        await f.q(
          `SELECT id::text AS id FROM credit_transactions
           WHERE credit_account_id=$1 AND transaction_type='subscription_fee'`,
          [d.account],
        )
      )[0].id;
      expect(receipts).toEqual({
        items: [
          {
            receipt_id: expect.stringMatching(/^\d+$/),
            kind: 'purchase',
            plan_name: 'Gói POWER-THANG',
            billing_period: 'monthly',
            period_start: T0.toISOString(),
            period_end: END1.toISOString(),
            amount_vnd: MONTHLY,
            // Cùng `now` với mốc gói, không phải giờ của DB.
            paid_at: T0.toISOString(),
            transaction_id: fee,
          },
        ],
        total: 1,
        page: 1,
        page_size: 20,
      });
    });

    it('TC-F22-04 ví đúng bằng giá → mua được, còn 0', async () => {
      const d = await f.driver(MONTHLY);
      const { body } = await buy(d, T0);
      expect(body.subscription?.renewal?.missing_vnd).toBe(MONTHLY);
      expect(await f.balance(d)).toBe(0);
    });

    it('TC-F22-06 ví 50.000 → insufficient_credit thiếu 49.000, không ghi gì', async () => {
      const d = await f.driver(50_000);
      await expect(buy(d, T0)).rejects.toMatchObject({
        ...rejected('insufficient_credit'),
        funds: { missingVnd: 49_000, rfidUnresolved: false },
      });
      expect(await f.balance(d)).toBe(50_000);
      expect(await f.subs(d)).toEqual([]);
      expect(await f.fees(d)).toEqual([]);
    });

    it('T259-01 tiền đang giữ cho đặt chỗ không dùng mua gói được', async () => {
      const d = await f.driver(110_000);
      const release = await f.holdByReservation(d);
      await expect(buy(d, T0)).rejects.toMatchObject({ funds: { missingVnd: 9_000 } });
      await release();
      await buy(d, T0);
      expect(await f.balance(d)).toBe(11_000);
    });

    it('T259-02 còn phiên RFID chưa quyết toán → từ chối, missing 0; quyết toán xong thì mua được', async () => {
      const d = await f.driver(500_000);
      const settle = await f.unresolvedRfid(d);
      await expect(buy(d, T0)).rejects.toMatchObject({
        ...rejected('insufficient_credit'),
        funds: { missingVnd: 0, rfidUnresolved: true },
      });
      await settle();
      expect((await buy(d, T0)).created).toBe(true);
    });

    it('T259-03 đang có gói (kể cả đã hẹn huỷ) → subscription_exists; gói hẹn huỷ hết kỳ thì mua lại được', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      await expect(buy(d, plus(T0, DAY))).rejects.toMatchObject(rejected('subscription_exists'));
      await h.subscriptions.cancel(d.id, plus(T0, DAY));
      await expect(buy(d, plus(T0, 2 * DAY))).rejects.toMatchObject(
        rejected('subscription_exists'),
      );
      // Vòng quét chưa chạy tới: lượt mua tự chốt gói cũ.
      await buy(d, plus(END1, MIN));
      expect(await f.subs(d)).toMatchObject([
        { status: 'expired', end_reason: 'cancelled' },
        { status: 'active', start: plus(END1, MIN) },
      ]);
    });

    it('T259-04 gói tháng tới hạn đang chờ gia hạn vẫn chặn mua, không thu hai lần', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      await expect(buy(d, plus(END1, MIN))).rejects.toMatchObject(rejected('subscription_exists'));
      expect(await f.fees(d)).toHaveLength(1);
    });

    it('T259-05 tài khoản bị khoá / đã đóng → account_locked / account_closed', async () => {
      const d = await f.driver(500_000);
      await f.q(`UPDATE users SET account_status='suspended', updated_at=now() WHERE id=$1`, [
        d.id,
      ]);
      await expect(buy(d, T0)).rejects.toMatchObject(rejected('account_locked'));
      await f.q(`UPDATE users SET account_status='closed', updated_at=now() WHERE id=$1`, [d.id]);
      await expect(buy(d, T0)).rejects.toMatchObject(rejected('account_closed'));
      expect(await f.balance(d)).toBe(500_000);
    });

    it('T259-06 gói nháp, đã ngưng bán, không có → plan_not_available', async () => {
      const d = await f.driver(500_000);
      const draft = await createDraft(db, h.adminId, {
        plan_code: 'CHI-NHAP',
        name: 'Nháp',
        description: null,
        billing_period: 'monthly',
        price_vnd: 1000,
        energy_discount_pct: { off_peak: 1, normal: 0, peak: 0 },
        extra_grace_min: 0,
      });
      const retired = await f.plan('NGUNG-BAN', 'monthly', 1000);
      await retirePlan(db, String(retired));
      for (const id of [Number(draft.plan_id), retired, 999_999])
        await expect(buy(d, T0, id)).rejects.toMatchObject(rejected('plan_not_available'));
    });
  });

  describe('gửi lại Idempotency-Key', () => {
    it('T259-07 cùng key cùng gói → trả gói hiện tại, không trừ lần hai, kể cả khi gói đã ngưng bán', async () => {
      const d = await f.driver(500_000);
      const plan = await f.plan('GUI-LAI', 'monthly', 50_000);
      const k = key();
      const first = await buy(d, T0, plan, k);
      await retirePlan(db, String(plan));
      const again = await buy(d, plus(T0, MIN), plan, k);
      expect(again).toEqual({ created: false, body: first.body });
      expect(await f.fees(d)).toEqual([-50_000]);
    });

    it('T259-08 cùng key khác gói, hoặc khác route → idempotency_conflict', async () => {
      const d = await f.driver(2_000_000);
      const k = key();
      await buy(d, T0, monthly, k);
      await expect(buy(d, T0, annual, k)).rejects.toMatchObject(rejected('idempotency_conflict'));
      await expect(h.subscriptions.switchToAnnual(d.id, k, monthly, T0)).rejects.toMatchObject(
        rejected('idempotency_conflict'),
      );
    });
  });

  describe('đồng thời', () => {
    it('T259-09 hai lượt mua cùng key → một 201, một 200, một phí', async () => {
      const d = await f.driver(500_000);
      const k = key();
      const r = await f.inOrder(d, [() => buy(d, T0, monthly, k), () => buy(d, T0, monthly, k)]);
      expect(r).toMatchObject([
        { status: 'fulfilled', value: { created: true } },
        { status: 'fulfilled', value: { created: false } },
      ]);
      expect(await f.fees(d)).toEqual([-MONTHLY]);
    });

    it('T259-10 hai lượt mua khác key → một được, một subscription_exists, một phí', async () => {
      const d = await f.driver(500_000);
      const r = await f.inOrder(d, [() => buy(d, T0), () => buy(d, T0)]);
      expect(r).toMatchObject([
        { status: 'fulfilled' },
        { status: 'rejected', reason: rejected('subscription_exists') },
      ]);
      expect(await f.fees(d)).toEqual([-MONTHLY]);
    });

    it('T259-11 hai vòng quét cùng lúc → gia hạn đúng một lần', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const r = await f.inOrder(d, [() => sweep(END1), () => sweep(END1)]);
      expect(r).toMatchObject([
        { value: { ...NONE, renewed: 1 } },
        { value: { ...NONE, skipped: 1 } },
      ]);
      expect(await f.fees(d)).toEqual([-MONTHLY, -MONTHLY]);
    });

    it('T259-12 gia hạn trước, huỷ sau → thu kỳ 2, hẹn huỷ cuối kỳ 2', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      await f.inOrder(d, [() => sweep(END1), () => h.subscriptions.cancel(d.id, END1)]);
      expect(await f.subs(d)).toMatchObject([
        { status: 'cancel_scheduled', no: 2, end: END2, next: END2 },
      ]);
      expect(await f.fees(d)).toHaveLength(2);
    });

    it('T259-13 huỷ trước, gia hạn sau → hết hạn cancelled, không thu kỳ 2', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const r = await f.inOrder(d, [() => h.subscriptions.cancel(d.id, END1), () => sweep(END1)]);
      // Lúc bấm huỷ kỳ vừa qua: vẫn trả chính gói đó.
      expect(r[0]).toMatchObject({ value: { subscription: { status: 'cancel_scheduled' } } });
      expect(await f.subs(d)).toMatchObject([
        { status: 'expired', end_reason: 'cancelled', no: 1 },
      ]);
      expect(await f.fees(d)).toHaveLength(1);
    });

    describe('mua ‖ bắt đầu sạc qua app', () => {
      let charging: DriverChargingService;
      beforeAll(() => {
        const registry = {
          get: () => ({ epoch: 1, client: { call: async () => ({ status: 'Accepted' }) } }),
        } as unknown as ConnectionRegistry;
        const policy = loadChargePolicy({});
        charging = new DriverChargingService(
          db,
          registry,
          new ChargeSettlementService(
            db,
            h.ledger,
            new LoyaltyService({ pointsExpiryMonths: 12 }),
            policy,
          ),
          policy,
        );
      });

      const available = async (d: TestDriver) =>
        Number(
          (
            await f.q(
              `SELECT a.balance_vnd - coalesce((SELECT sum(reserved_vnd) FROM driver_charge_intents i
                 WHERE i.driver_id=a.driver_id AND i.state NOT IN ('rejected','settled','released')),0) AS v
               FROM credit_accounts a WHERE a.id=$1`,
              [d.account],
            )
          )[0].v,
        );

      // 10 kWh × 3.500đ = giữ 35.000đ; ví 120.000đ: không đủ cho cả sạc (tối thiểu 50.000) và gói.
      it.each([
        ['mua trước', true],
        ['sạc trước', false],
      ])('T259-14 %s → chỉ một bên lấy được tiền, khả dụng không âm', async (_n, buyFirst) => {
        const d = await f.driver(120_000);
        const input = await f.chargeInput(d);
        const start = () => charging.start(d.id, key(), input);
        const purchase = () => buy(d, T0);
        const r = await f.inOrder(d, buyFirst ? [purchase, start] : [start, purchase]);
        const intent = (
          await f.q(
            'SELECT state, reserved_vnd::int AS r FROM driver_charge_intents WHERE driver_id=$1',
            [d.id],
          )
        )[0];
        if (buyFirst) {
          expect(r[0]).toMatchObject({ status: 'fulfilled' });
          expect(intent).toEqual({ state: 'rejected', r: 0 });
        } else {
          expect(r[0]).toMatchObject({ status: 'fulfilled' });
          expect(intent.r).toBe(35_000);
          expect(r[1]).toMatchObject({
            status: 'rejected',
            reason: { code: 'insufficient_credit', funds: { missingVnd: 14_000 } },
          });
        }
        expect(await available(d)).toBeGreaterThanOrEqual(0);
      });
    });
  });

  describe('huỷ', () => {
    it('TC-F22-02 huỷ → dùng tới cuối kỳ rồi hết hạn, không trừ thêm, không hoàn', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const cancelledAt = plus(T0, 3 * DAY);
      const first = await h.subscriptions.cancel(d.id, cancelledAt);
      expect(first.subscription).toMatchObject({
        status: 'cancel_scheduled',
        auto_renew: false,
        renewal: null,
        current_period_end: END1.toISOString(),
        // Gói tháng đã hẹn huỷ vẫn đổi sang năm được.
        can_switch_to_annual: true,
      });
      // Gọi lại: không đổi gì.
      expect(await h.subscriptions.cancel(d.id, plus(cancelledAt, DAY))).toEqual(first);
      expect((await f.subs(d))[0].cancelled_at).toEqual(cancelledAt);

      expect(await sweep(plus(END1, -1))).toEqual(NONE);
      expect((await h.subscriptions.current(d.id, plus(END1, -1))).subscription).not.toBeNull();
      expect((await h.subscriptions.current(d.id, END1)).subscription).toBeNull();
      expect(await sweep(END1)).toEqual({ ...NONE, expired: 1 });
      expect(await f.subs(d)).toMatchObject([
        { status: 'expired', end_reason: 'cancelled', ended_at: END1, next: null },
      ]);
      expect(await f.balance(d)).toBe(401_000);
      await expect(h.subscriptions.cancel(d.id, END1)).rejects.toMatchObject(
        rejected('subscription_not_found'),
      );
    });

    it('T259-15 huỷ gói năm → vẫn dùng hết năm', async () => {
      const d = await f.driver(ANNUAL);
      await buy(d, T0, annual);
      const r = await h.subscriptions.cancel(d.id, plus(T0, DAY));
      expect(r.subscription).toMatchObject({
        status: 'cancel_scheduled',
        current_period_end: '2028-01-04T02:00:00.000Z',
        can_switch_to_annual: false,
      });
    });
  });

  describe('đổi sang năm', () => {
    it('T259-16 đủ tiền → trừ đủ giá năm, gói tháng switched, kỳ mới bắt đầu ngay', async () => {
      const d = await f.driver(2_000_000);
      await buy(d, T0);
      const now = plus(T0, 10 * DAY);
      const { body } = await h.subscriptions.switchToAnnual(d.id, key(), annual, now);
      expect(body.subscription).toMatchObject({
        status: 'active',
        started_at: now.toISOString(),
        current_period_end: '2028-01-14T02:00:00.000Z',
        auto_renew: false,
        renewal: null,
        can_switch_to_annual: false,
      });
      expect(await f.subs(d)).toMatchObject([
        { status: 'expired', end_reason: 'switched', ended_at: now },
        { status: 'active', origin: 'switch' },
      ]);
      expect(await f.fees(d)).toEqual([-MONTHLY, -ANNUAL]);
      expect((await h.subscriptions.receipts(d.id, 1, 20)).items.map((i) => i.kind)).toEqual([
        'switch',
        'purchase',
      ]);
    });

    it('T259-17 thiếu tiền → gói tháng giữ nguyên, không trừ', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const before = await f.subs(d);
      await expect(
        h.subscriptions.switchToAnnual(d.id, key(), annual, plus(T0, DAY)),
      ).rejects.toMatchObject({ funds: { missingVnd: ANNUAL - 401_000 } });
      expect(await f.subs(d)).toEqual(before);
      expect(await f.balance(d)).toBe(401_000);
    });

    it('T259-18 từ gói tháng đã hẹn huỷ → đổi được', async () => {
      const d = await f.driver(2_000_000);
      await buy(d, T0);
      await h.subscriptions.cancel(d.id, plus(T0, DAY));
      await h.subscriptions.switchToAnnual(d.id, key(), annual, plus(T0, 2 * DAY));
      expect(await f.subs(d)).toMatchObject([
        { status: 'expired', end_reason: 'switched' },
        { status: 'active', plan: annual },
      ]);
    });

    it('TC-F22-07 đang dùng gói năm → annual_term_active; sang gói tháng → switch_not_allowed; không có gói → subscription_not_found', async () => {
      const d = await f.driver(3_000_000);
      const to = (plan: number, now = T0) => h.subscriptions.switchToAnnual(d.id, key(), plan, now);
      await expect(to(annual)).rejects.toMatchObject(rejected('subscription_not_found'));
      await buy(d, T0);
      await expect(to(monthly)).rejects.toMatchObject(rejected('switch_not_allowed'));
      await to(annual);
      await expect(to(monthly)).rejects.toMatchObject(rejected('annual_term_active'));
      await expect(to(annual)).rejects.toMatchObject(rejected('annual_term_active'));
      expect(await f.fees(d)).toHaveLength(2);
    });
  });

  describe('gia hạn', () => {
    it('T259-19 đủ tiền → thu một kỳ nối liền, nhắc từ 3 ngày trước', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const reminder = async (now: Date) =>
        (await h.subscriptions.current(d.id, now)).subscription?.renewal?.reminder_due;
      expect(await reminder(plus(END1, -3 * DAY - 1))).toBe(false);
      expect(await reminder(plus(END1, -3 * DAY))).toBe(true);
      expect(await sweep(END1)).toEqual({ ...NONE, renewed: 1 });
      expect(await f.subs(d)).toMatchObject([
        { status: 'active', no: 2, start: END1, end: END2, next: END2 },
      ]);
      expect((await h.subscriptions.receipts(d.id, 1, 1)).items[0]).toMatchObject({
        kind: 'renewal',
        paid_at: END1.toISOString(),
        period_start: END1.toISOString(),
      });
      expect(await sweep(END1)).toEqual(NONE);
    });

    it('TC-F22-05 tới hạn còn 10.000 → hết hạn insufficient_credit, không trừ', async () => {
      const d = await f.driver(109_000);
      await buy(d, T0);
      expect(await sweep(END1)).toEqual({ ...NONE, expired: 1 });
      expect(await f.subs(d)).toMatchObject([
        { status: 'expired', end_reason: 'insufficient_credit' },
      ]);
      expect(await f.balance(d)).toBe(10_000);
      expect((await h.subscriptions.current(d.id, END1)).subscription).toBeNull();
    });

    it('T259-20 gói năm hết kỳ → term_ended, không tự gia hạn dù đủ tiền', async () => {
      const d = await f.driver(3_000_000);
      await buy(d, T0, annual);
      expect(await sweep(at('2028-01-04T02:00:00Z'))).toEqual({ ...NONE, expired: 1 });
      expect(await f.subs(d)).toMatchObject([{ end_reason: 'term_ended' }]);
      expect(await f.fees(d)).toEqual([-ANNUAL]);
    });

    it('T259-21 tiền đang giữ → hoãn 5 phút; thả ra thì gia hạn, kỳ vẫn nối liền', async () => {
      const d = await f.driver(209_000);
      await buy(d, T0);
      const release = await f.holdByReservation(d);
      expect(await sweep(END1)).toEqual({ ...NONE, deferred: 1 });
      expect(await f.subs(d)).toMatchObject([
        { status: 'active', no: 1, deferred: END1, next: plus(END1, 5 * MIN) },
      ]);
      // Đang chờ gia hạn: tài xế vẫn thấy gói.
      expect((await h.subscriptions.current(d.id, plus(END1, MIN))).subscription).toMatchObject({
        status: 'active',
        renewal: { missing_vnd: 9_000 },
      });
      expect(await sweep(plus(END1, 4 * MIN))).toEqual(NONE);
      await release();
      expect(await sweep(plus(END1, 5 * MIN))).toEqual({ ...NONE, renewed: 1 });
      expect(await f.subs(d)).toMatchObject([{ no: 2, start: END1, end: END2, deferred: null }]);
    });

    it('T259-22 giữ quá 24 giờ kể từ lần hoãn đầu → hết hạn', async () => {
      const d = await f.driver(209_000);
      await buy(d, T0);
      await f.holdByReservation(d);
      await sweep(END1);
      expect(await sweep(plus(END1, DAY))).toEqual({ ...NONE, deferred: 1 });
      expect((await f.subs(d))[0].deferred).toEqual(END1);
      expect(await sweep(plus(END1, DAY + 5 * MIN))).toEqual({ ...NONE, expired: 1 });
      expect(await f.subs(d)).toMatchObject([{ end_reason: 'insufficient_credit' }]);
      expect(await f.balance(d)).toBe(110_000);
    });

    it('T259-23 phiên RFID chưa quyết toán → hoãn; quyết toán xong → gia hạn', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const settle = await f.unresolvedRfid(d);
      expect(await sweep(END1)).toEqual({ ...NONE, deferred: 1 });
      await settle();
      expect(await sweep(plus(END1, 5 * MIN))).toEqual({ ...NONE, renewed: 1 });
    });

    it('T259-24 CSMS tắt 5 giờ → thu một kỳ, kỳ nối liền; tắt 70 ngày → thu một kỳ, neo lại từ lúc chạy', async () => {
      const a = await f.driver(900_000);
      await buy(a, T0);
      await sweep(plus(END1, 5 * HOUR));
      expect(await f.subs(a)).toMatchObject([{ no: 2, start: END1, end: END2 }]);
      await f.closeLeftovers();

      const b = await f.driver(900_000);
      await buy(b, T0);
      const late = plus(END1, 70 * DAY);
      expect(await sweep(late)).toEqual({ ...NONE, renewed: 1 });
      expect(await sweep(late)).toEqual(NONE);
      const end = at('2027-05-15T02:00:00Z');
      expect(await f.subs(b)).toMatchObject([{ no: 2, start: late, end }]);
      expect(await f.fees(b)).toHaveLength(2);
      // Kỳ sau tính từ mốc neo mới.
      await sweep(end);
      expect(await f.subs(b)).toMatchObject([{ no: 3, end: at('2027-06-15T02:00:00Z') }]);
    });

    it('T259-25 tài khoản bị khoá lúc tới hạn → hết hạn account_suspended, không trừ', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      await f.q(`UPDATE users SET account_status='suspended', updated_at=now() WHERE id=$1`, [
        d.id,
      ]);
      expect(await sweep(END1)).toEqual({ ...NONE, expired: 1 });
      expect(await f.subs(d)).toMatchObject([{ end_reason: 'account_suspended' }]);
      expect(await f.balance(d)).toBe(401_000);
    });

    it('T259-26 bản 2 mở bán → bản 1 ngưng; người dùng bản 1 gia hạn đúng giá bản 1', async () => {
      const d = await f.driver(900_000);
      const v1 = await f.plan('DOI-GIA', 'monthly', 50_000);
      await buy(d, T0, v1);
      const v2 = await f.plan('DOI-GIA', 'monthly', 80_000);
      expect(
        await f.q(
          `SELECT id::int AS id, status FROM subscription_plans WHERE plan_code='DOI-GIA' ORDER BY id`,
        ),
      ).toEqual([
        { id: v1, status: 'retired' },
        { id: v2, status: 'published' },
      ]);
      await sweep(END1);
      expect(await f.fees(d)).toEqual([-50_000, -50_000]);
      expect((await h.subscriptions.current(d.id, END1)).subscription?.plan).toMatchObject({
        version_no: 1,
        price_vnd: 50_000,
      });
    });
  });

  describe('lịch giờ Việt Nam', () => {
    it('T259-27 neo 31/01 → 28/02 → 31/03 → 30/04, không trôi ngày', async () => {
      const d = await f.driver(900_000);
      await buy(d, at('2027-01-31T03:00:00Z'));
      const ends = [(await f.subs(d))[0].end as Date];
      for (let i = 0; i < 2; i++) {
        await sweep(ends.at(-1)!);
        ends.push((await f.subs(d))[0].end);
      }
      expect(ends.map((e) => e.toISOString())).toEqual([
        '2027-02-28T03:00:00.000Z',
        '2027-03-31T03:00:00.000Z',
        '2027-04-30T03:00:00.000Z',
      ]);
    });

    it.each([
      [
        'gói năm neo 29/02/2028 → 28/02/2029',
        'annual',
        '2028-02-29T03:00:00Z',
        '2029-02-28T03:00:00.000Z',
      ],
      [
        'mua 23:30 ngày 31/03 VN → 23:30 ngày 30/04 VN',
        'monthly',
        '2027-03-31T16:30:00Z',
        '2027-04-30T16:30:00.000Z',
      ],
      // Còn là 28/02 theo UTC: tính theo UTC sẽ ra 28/03 17:30Z (sai 3 ngày).
      [
        'mua 00:30 ngày 01/03 VN → 00:30 ngày 01/04 VN',
        'monthly',
        '2027-02-28T17:30:00Z',
        '2027-03-31T17:30:00.000Z',
      ],
    ])('T259-28 %s', async (_n, period, from, to) => {
      const d = await f.driver(ANNUAL);
      await buy(d, at(from), period === 'annual' ? annual : monthly);
      expect((await f.subs(d))[0].end.toISOString()).toBe(to);
    });
  });

  describe('gói lỗi bất ngờ trong vòng quét', () => {
    /** `post` ném lỗi với đúng một ví. */
    function breakWallet(d: TestDriver) {
      const post = h.ledger.post.bind(h.ledger);
      return jest
        .spyOn(h.ledger, 'post')
        .mockImplementation((...args: Parameters<typeof post>) =>
          args[1] === d.account ? Promise.reject(new Error('boom')) : post(...args),
        );
    }
    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });

    it('T259-29 limit = 1: gói lỗi dời 15 phút, gói sau vẫn được gia hạn; log chỉ có id và mã', async () => {
      const bad = await f.driver(500_000);
      const good = await f.driver(500_000);
      await buy(bad, T0);
      await buy(good, plus(T0, 1000));
      const now = plus(END1, MIN);
      breakWallet(bad);
      expect(await sweep(now, 1)).toEqual({ ...NONE, failed: 1 });
      expect(await f.subs(bad)).toMatchObject([
        { status: 'active', no: 1, next: plus(now, 15 * MIN) },
      ]);
      expect(await sweep(now, 1)).toEqual({ ...NONE, renewed: 1 });
      expect(await f.subs(good)).toMatchObject([{ no: 2 }]);
      const id = (await f.subs(bad))[0].id;
      expect(jest.mocked(Logger.prototype.error).mock.calls).toEqual([
        [`T259 subscription renewal failed: subscription=${id} code=error`],
      ]);
      // Hết lỗi: thu bù đúng một kỳ.
      jest.mocked(h.ledger.post).mockRestore();
      expect(await sweep(plus(now, 15 * MIN))).toEqual({ ...NONE, renewed: 1 });
      expect(await f.fees(bad)).toHaveLength(2);
    });

    /** Chen `between` vào giữa lúc lượt lỗi đã rollback và lúc nó dời `next_attempt_at`. */
    function beforePostpone(between: () => Promise<unknown>) {
      const target = renewal as unknown as { postpone(...a: unknown[]): Promise<void> };
      const original = target.postpone.bind(renewal);
      jest.spyOn(target, 'postpone').mockImplementationOnce(async (...a) => {
        await between();
        return original(...a);
      });
    }

    it('T259-30 lượt khác vừa gia hạn xong → câu dời 15 phút không đè', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const broken = breakWallet(d);
      beforePostpone(async () => {
        broken.mockRestore();
        expect(await sweep(END1)).toEqual({ ...NONE, renewed: 1 });
      });
      expect(await sweep(END1)).toEqual({ ...NONE, failed: 1 });
      expect(await f.subs(d)).toMatchObject([{ no: 2, end: END2, next: END2 }]);
    });

    it('T259-31 lượt khác vừa cho hết hạn → câu dời không chạm gói đã hết hạn', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      breakWallet(d);
      beforePostpone(() => f.closeLeftovers());
      expect(await sweep(END1)).toEqual({ ...NONE, failed: 1 });
      expect(await f.subs(d)).toMatchObject([{ status: 'expired', next: null }]);
      // Không có lỗi thứ hai từ câu dời (CHECK `expired` ⇔ next_attempt_at NULL).
      expect(jest.mocked(Logger.prototype.error)).toHaveBeenCalledTimes(1);
    });

    it('T259-32 runDue đếm cả gói lỗi, để runner đi tiếp', async () => {
      const d = await f.driver(500_000);
      await buy(d, at('2026-11-01T02:00:00Z'));
      breakWallet(d);
      expect(await renewal.runDue(1, new AbortController().signal)).toBe(1);
    });
  });

  describe('đóng tài khoản', () => {
    it('T259-33 tài xế tự đóng: preview báo gói, đóng xong gói hết hạn, vòng quét không trừ', async () => {
      const r = await h.registerDriver();
      const d = { id: Number(r.id), account: 0 };
      d.account = (await h.ledger.ensureAccounts(d.id)).creditAccountId;
      await f.credit(d, 500_000);
      const preview = async () =>
        (await h.driverCall('/me/account/close-preview', r.access)).body.subscription;
      expect(await preview()).toBeNull();
      const { body } = await h.subscriptions.purchase(d.id, key(), monthly);
      const end = body.subscription!.current_period_end;
      expect(await preview()).toEqual({ plan_name: 'Gói POWER-THANG', current_period_end: end });
      const closed = await h.call('POST', '/driver/v1/me/account/close', r.access, {
        waive_balance: true,
      });
      expect(closed.status).toBe(200);
      expect(await f.subs(d)).toMatchObject([{ status: 'expired', end_reason: 'account_closed' }]);
      const fees = await f.fees(d);
      expect(fees).toEqual([-MONTHLY]);
      expect(await sweep(plus(new Date(end), DAY))).toEqual(NONE);
      expect(await f.fees(d)).toEqual(fees);
    });

    it('T259-34 Admin đóng (ví vẫn active): gói hết hạn, không hoàn, vòng quét không trừ', async () => {
      const d = await f.driver(500_000);
      await buy(d, T0);
      const c = await db.$client.connect();
      try {
        await transitionAccount(c, {
          userId: String(d.id),
          event: 'lock',
          actorUserId: h.adminId,
          reason: 'Khoá trước khi đóng',
        });
      } finally {
        c.release();
      }
      const r = await adminCloseDriver(db, {
        userId: String(d.id),
        adminId: h.adminId,
        note: 'Khách yêu cầu',
      });
      expect(r).toMatchObject({ kind: 'closed', balanceVnd: 401_000 });
      expect(await f.subs(d)).toMatchObject([{ status: 'expired', end_reason: 'account_closed' }]);
      expect(await sweep(END1)).toEqual(NONE);
      expect(await f.balance(d)).toBe(401_000);
    });
  });

  describe('Driver API', () => {
    const post = (path: string, token: string | undefined, body?: unknown, k?: string) =>
      h.call('POST', `/driver/v1${path}`, token, body, k ? { 'Idempotency-Key': k } : {});
    async function account(amount: number) {
      const r = await h.registerDriver();
      const id = Number(r.id);
      const d = { id, account: (await h.ledger.ensureAccounts(id)).creditAccountId };
      if (amount) await f.credit(d, amount);
      return { ...d, access: r.access };
    }

    it('T259-35 xem gói, mua 201, gửi lại 200, huỷ không body 200, biên nhận, sổ ví', async () => {
      const a = await account(500_000);
      const plans = await h.driverCall('/subscription-plans', a.access);
      expect(plans.status).toBe(200);
      const prices = plans.body.items.map((p: any) => p.price_vnd);
      expect(prices).toEqual([...prices].sort((x: number, y: number) => x - y));
      expect(Object.keys(plans.body.items[0]).sort()).toEqual(
        'benefits billing_period description name plan_code plan_id price_vnd version_no'.split(
          ' ',
        ),
      );
      expect((await h.driverCall('/subscriptions/current', a.access)).body).toEqual({
        subscription: null,
      });
      const k = key();
      const body = { plan_id: String(monthly) };
      const bought = await post('/subscriptions', a.access, body, k);
      expect(bought.status).toBe(201);
      expect(await post('/subscriptions', a.access, body, k)).toEqual({ ...bought, status: 200 });
      const cancelled = await post('/subscriptions/current/cancel', a.access);
      expect(cancelled).toMatchObject({
        status: 200,
        body: { subscription: { status: 'cancel_scheduled' } },
      });
      const receipts = await h.driverCall('/subscriptions/receipts?page=1&page_size=5', a.access);
      expect(receipts.body).toMatchObject({ total: 1, page: 1, page_size: 5 });
      const ledger = await h.driverCall(
        '/credit/transactions?transaction_type=subscription_fee',
        a.access,
      );
      expect(ledger.status).toBe(200);
      expect(JSON.stringify(ledger.body)).toContain('"subscription_fee"');
      // Tài xế khác không thấy gói, biên nhận của người này.
      const b = await account(0);
      expect((await h.driverCall('/subscriptions/current', b.access)).body.subscription).toBeNull();
      expect((await h.driverCall('/subscriptions/receipts', b.access)).body.total).toBe(0);
    });

    it('T259-36 mã lỗi HTTP đúng hợp đồng, có detail tiếng Việt', async () => {
      const a = await account(50_000);
      const body = { plan_id: String(monthly) };
      expect(await post('/subscriptions', a.access, body, key())).toEqual({
        status: 422,
        body: {
          error: 'insufficient_credit',
          detail: 'Số dư khả dụng không đủ để trả phí gói',
          missing_vnd: 49_000,
        },
      });
      const cases: [string, unknown, string | undefined, number, string][] = [
        ['/subscriptions', body, undefined, 400, 'invalid_idempotency_key'],
        ['/subscriptions', body, 'ngan', 400, 'invalid_idempotency_key'],
        ['/subscriptions', body, 'k'.repeat(65), 400, 'invalid_idempotency_key'],
        ['/subscriptions', { plan_id: monthly }, key(), 400, 'invalid_input'],
        ['/subscriptions', { ...body, price_vnd: 1 }, key(), 400, 'invalid_input'],
        ['/subscriptions', { plan_id: '999999' }, key(), 404, 'plan_not_available'],
        ['/subscriptions/current/switch', body, key(), 404, 'subscription_not_found'],
        ['/subscriptions/current/cancel', undefined, undefined, 404, 'subscription_not_found'],
        ['/subscriptions/current/cancel', { now: true }, undefined, 400, 'invalid_input'],
      ];
      for (const [path, b, k, status, error] of cases) {
        const r = await post(path, a.access, b, k);
        expect([path, r.status, r.body.error]).toEqual([path, status, error]);
      }
      await f.credit(a, 500_000);
      await post('/subscriptions', a.access, body, key());
      expect(await post('/subscriptions', a.access, body, key())).toMatchObject({
        status: 409,
        body: { error: 'subscription_exists', detail: expect.any(String) },
      });
      expect(await post('/subscriptions/current/switch', a.access, body, key())).toMatchObject({
        status: 409,
        body: { error: 'switch_not_allowed' },
      });
    });

    it('T259-37 không token 401, token Admin 401/403, sai method 405, preflight CORS cho POST', async () => {
      for (const path of [
        '/subscription-plans',
        '/subscriptions/current',
        '/subscriptions/receipts',
      ])
        expect((await h.call('GET', `/driver/v1${path}`)).status).toBe(401);
      expect((await post('/subscriptions', undefined, {}, key())).status).toBe(401);
      expect([401, 403]).toContain(
        (await h.driverCall('/subscriptions/current', h.adminToken)).status,
      );
      const a = await account(0);
      expect((await h.driverCall('/subscriptions', a.access)).status).toBe(405);
      for (const path of [
        '/subscriptions',
        '/subscriptions/current/switch',
        '/subscriptions/current/cancel',
      ]) {
        const r = await fetch(`http://127.0.0.1:${h.server.port}/api/driver/v1${path}`, {
          method: 'OPTIONS',
          headers: { Origin: 'http://localhost:5173' },
        });
        expect(r.status).toBe(204);
        expect(r.headers.get('access-control-allow-methods')).toContain('POST');
        expect(r.headers.get('access-control-allow-headers')).toContain('Idempotency-Key');
      }
    });
  });

  it('T259-38 Admin ra bản 2 giữa lúc tài xế mua bản 1 → mỗi bên một kết quả trọn vẹn', async () => {
    const d = await f.driver(500_000);
    const v1 = await f.plan('VUA-MUA', 'monthly', 50_000);
    const draft = await createDraft(db, h.adminId, {
      plan_code: 'VUA-MUA',
      name: 'Bản 2',
      description: null,
      billing_period: 'monthly',
      price_vnd: 60_000,
      energy_discount_pct: { off_peak: 1, normal: 0, peak: 0 },
      extra_grace_min: 0,
    });
    const [bought, published] = await Promise.allSettled([
      buy(d, T0, v1),
      publishPlan(db, h.adminId, draft.plan_id),
    ]);
    expect(published.status).toBe('fulfilled');
    if (bought.status === 'fulfilled') expect(await f.fees(d)).toEqual([-50_000]);
    else {
      expect(bought.reason).toMatchObject(rejected('plan_not_available'));
      expect(await f.fees(d)).toEqual([]);
    }
  });
});
