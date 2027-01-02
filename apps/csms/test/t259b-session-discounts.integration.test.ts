/**
 * T259 phần K + B (BR-P74, ADR-0038) trên Postgres thật: ưu đãi gói thành viên và khuyến mãi lúc quyết
 * toán, phút miễn phí chiếm chỗ của gói, và mọi chỗ đọc (bảng kê tài xế, chi tiết phiên, danh sách mã,
 * Pricing Lab, giả lập giá, doanh thu, `GET /promotions`).
 *
 * Phiên thật qua StartTransaction → MeterValues → StopTransaction, ngày cố định 01/01/2027 (VAT 10 %).
 * Mỗi ca một công ty + trạm riêng nên khuyến mãi của ca này không lọt sang ca khác. Công thức từng đồng ở
 * `src/sessions/discounts.spec.ts`.
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { SignJWT } from 'jose';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { revenueReport } from '../src/operator-api/revenue-report.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { IdleFeeService } from '../src/sessions/idle-fee.service.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { loadSessionIdleSchedule } from '../src/sessions/session-tariff-snapshot.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { UnattributedSessionService } from '../src/sessions/unattributed-session.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { SubscriptionRenewalService } from '../src/subscriptions/subscription-renewal.service.js';
import { SubscriptionService } from '../src/subscriptions/subscription.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { sessionChargeFixture, type ChargeOptions } from './helpers/session-charge.js';
import { subscriptionFixture, type TestDriver } from './helpers/subscriptions.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t259b-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't259b', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};
const at = (t: string, day = '2027-01-01') => new Date(`${day}T${t}:00+07:00`);
/** 10 kWh giờ bình thường: 38.000đ trước ưu đãi. */
const TEN: ChargeOptions = { from: at('10:00'), to: at('11:00'), wh: 10_000 };
/** Qua ba khung: 57.511đ trước ưu đãi. */
const THREE: ChargeOptions = {
  from: at('05:00'),
  to: at('18:30'),
  wh: 15_001,
  samples: [
    [at('05:40'), 3_333],
    [at('06:20'), 4_444],
    [at('17:00'), 9_999],
    [at('18:00'), 13_001],
  ],
};
type Body = any;

describeDb('T259b — ưu đãi phiên sạc', () => {
  let db: Db;
  let settlement: ChargeSettlementService;
  let sessionsService: SessionsService;
  let charging: DriverChargingService;
  let unattributed: UnattributedSessionService;
  let renewal: SubscriptionRenewalService;
  let subscriptions: SubscriptionService;
  let idle: IdleFeeService;
  let server: ConsoleServer;
  let base = '';
  let adminToken = '';
  let adminId = '0';
  let monthly = 0;
  let annual = 0;
  let seq = 0;
  let f: ReturnType<typeof sessionChargeFixture>;
  let s: ReturnType<typeof subscriptionFixture>;

  const newSite = () => {
    seq += 1;
    return f.site(`T259B-${seq}`, String(400_260_000 + seq).padStart(10, '0'));
  };
  /** Khuyến mãi của công ty `op`, mặc định chạy suốt ngày 01/01/2027. */
  const promo = (
    op: number,
    type: 'percent' | 'fixed_vnd',
    value: number,
    from = at('00:00'),
    to = at('00:00', '2027-01-02'),
  ) => {
    seq += 1;
    return f.one(
      `INSERT INTO promotions(promotion_code,operator_id,discount_type,discount_value,valid_from,valid_to)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [`KM-${seq}`, op, type, value, from, to],
    );
  };
  interface Sub {
    plan?: number;
    status?: 'active' | 'cancel_scheduled' | 'expired';
    started?: Date;
    end?: Date;
    cancelled?: Date;
    ended?: Date;
    reason?: string;
  }
  /** Ghi thẳng một gói với các mốc cho trước (mặc định gói tháng đang chạy từ 15/12). */
  const subscribe = (d: TestDriver, o: Sub = {}) => {
    seq += 1;
    const started = o.started ?? at('00:00', '2026-12-15');
    const end = o.end ?? at('00:00', '2027-01-15');
    const status = o.status ?? 'active';
    return f.one(
      `INSERT INTO driver_subscriptions(driver_id,plan_id,origin,status,started_at,anchor_at,
         current_period_start,current_period_end,next_attempt_at,cancelled_at,ended_at,end_reason,
         idempotency_key,created_at)
       VALUES($1,$2,'purchase',$3,$4,$4,$4,$5,$6,$7,$8,$9,$10,$4) RETURNING id`,
      [
        d.id,
        o.plan ?? monthly,
        status,
        started,
        end,
        status === 'expired' ? null : end,
        o.cancelled ?? null,
        o.ended ?? null,
        o.reason ?? null,
        `t259b-key-${seq}`,
      ],
    );
  };
  async function settle(sid: number) {
    expect(await settlement.settle(sid)).toBe('posted');
    return f.money(sid) as Promise<Record<string, any>>;
  }
  const rfid = async (d: TestDriver, siteId: number, o: ChargeOptions = TEN) =>
    f.charge(await f.card(d.id), siteId, o);
  /** Các cột ưu đãi đã ghi. */
  const saved = async (sid: number) =>
    (
      await f.q(
        `SELECT cs.driver_subscription_id::text AS sub, cs.plan_discount_vnd::int AS plan,
           cs.promo_discount_vnd::int AS promo, s.promotion_id::text AS promotion
         FROM charging_statements cs JOIN sessions s ON s.id=cs.session_id WHERE cs.session_id=$1`,
        [sid],
      )
    )[0]!;

  async function http(method: string, path: string, token: string | null, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Body };
  }
  async function driverToken(id: number) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ role: 'driver' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(String(id))
      .setIssuer(DRIVER.issuer)
      .setAudience(DRIVER.audience)
      .setIssuedAt(now)
      .setExpirationTime(now + 600)
      .sign(DRIVER.secret);
  }
  const statement = async (d: TestDriver, sid: number) => {
    const r = await http(
      'GET',
      `/api/driver/v1/sessions/${sid}/statement`,
      await driverToken(d.id),
    );
    expect(r.status).toBe(200);
    return r.body;
  };
  /** Σ dòng + làm tròn − gói − mã − thiếu credit = số đã trừ. */
  const expectStatementAddsUp = (b: Body) =>
    expect(
      b.segments.reduce((n: number, x: Body) => n + x.amount_vnd, 0) +
        b.rounding_vnd -
        (b.discounts.plan?.amount_vnd ?? 0) -
        (b.discounts.promotion?.amount_vnd ?? 0) -
        b.credit_capped_vnd,
    ).toBe(b.amount_vnd);

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const ledger = new CreditLedgerService(db);
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      meterValueSampleIntervalS: 3600,
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    settlement = new ChargeSettlementService(db, ledger, new LoyaltyService(POLICY), POLICY);
    sessionsService = new SessionsService(
      db,
      new SessionStateMachine(),
      new ReconciliationService(db, config),
      config,
      POLICY,
    );
    idle = new IdleFeeService(db, ledger);
    unattributed = new UnattributedSessionService(db, settlement);
    renewal = new SubscriptionRenewalService(db, ledger, {
      register: jest.fn(),
      kick: jest.fn(),
    } as unknown as BackgroundWorkRunner);
    subscriptions = new SubscriptionService(db, ledger);
    f = sessionChargeFixture(db, () => sessionsService);
    adminId = await f.one(
      "INSERT INTO users(email,full_name,role,password_hash) VALUES('admin@t259b.test','Admin','admin',$1) RETURNING id",
      [await hashChargePointPassword(PASSWORD)],
    );
    await f.q('INSERT INTO admins(user_id) VALUES($1)', [adminId]);
    s = subscriptionFixture(db, ledger, () => adminId);
    monthly = await s.plan('T259B-THANG', 'monthly', 99_000);
    annual = await s.plan('T259B-NAM', 'annual', 990_000);
    const registry = new ConnectionRegistry(db);
    charging = new DriverChargingService(db, registry, settlement, POLICY);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      charging,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      settlement,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    adminToken = (
      await http('POST', '/api/auth/v1/login', null, {
        email: 'admin@t259b.test',
        password: PASSWORD,
      })
    ).body.access_token;
  }, 120_000);
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });
  afterEach(async () => {
    const problems = await s.moneyProblems();
    expect(problems.balance).toEqual([]);
  });

  describe('không có ưu đãi: y nguyên từng đồng (số lấy từ bản trước khi có ưu đãi)', () => {
    it.each([
      ['một khung', 200_000, TEN, 38_000, 38, [38_000], 162_000],
      ['ba khung', 200_000, THREE, 57_511, 57, [9_334, 28_921, 19_256], 142_489],
      ['0 Wh', 200_000, { ...TEN, wh: 0 }, 0, 0, [0], 200_000],
      ['ví thiếu → âm', 20_000, THREE, 57_511, 57, [9_334, 28_921, 19_256], -37_511],
    ] as const)('RFID %s', async (_name, fund, o, amount, points, segments, left) => {
      const site = await newSite();
      const d = await s.driver(fund);
      const c = await rfid(d, site.id, o as ChargeOptions);
      expect(await settle(c.sid)).toMatchObject({
        amount,
        debit: 0 - amount,
        total_cost: amount,
        earned: points,
        points,
        segments,
      });
      expect(await s.balance(d)).toBe(left);
      expect(await saved(c.sid)).toEqual({ sub: null, plan: 0, promo: 0, promotion: null });
      const b = await statement(d, c.sid);
      expect(b).toMatchObject({
        gross_vnd: amount,
        credit_capped_vnd: 0,
        discounts: { plan: null, promotion: null },
      });
      expectStatementAddsUp(b);
    });

    it.each([
      [60_000, 57_511, 57, [9_334, 28_921, 19_256], 142_489],
      [40_000, 40_000, 40, [9_334, 28_921, 1_745], 160_000],
    ])('app giữ %i đồng', async (reserved, amount, points, segments, left) => {
      const site = await newSite();
      const d = await s.driver(200_000);
      const { st, tag } = await f.appIntent(d.id, site.id, reserved);
      const c = await f.begin(tag, st, THREE.from);
      await c.stop(THREE.to, THREE.wh, THREE.samples);
      expect(await settle(c.sid)).toMatchObject({ amount, debit: 0 - amount, points, segments });
      expect(await s.balance(d)).toBe(left);
      expect((await statement(d, c.sid)).credit_capped_vnd).toBe(57_511 - amount);
    });
  });

  describe('gói và khuyến mãi', () => {
    it('TC-F22-03 gói 10 % rồi mã 10 %, chạm giá sàn: 38.000 → 34.200 → 31.263; tiền, điểm, mọi chỗ đọc khớp', async () => {
      const site = await newSite();
      const d = await s.driver(200_000);
      const sub = await subscribe(d);
      const code = await promo(site.op, 'percent', 10);
      const c = await rfid(d, site.id);
      expect(await settle(c.sid)).toMatchObject({
        amount: 31_263,
        debit: -31_263,
        total_cost: 31_263,
        earned: 31,
        points: 31,
        segments: [31_263],
      });
      expect(await s.balance(d)).toBe(200_000 - 31_263);
      expect(await saved(c.sid)).toEqual({ sub, plan: 3_800, promo: 2_937, promotion: code });
      const discounts = {
        plan: { plan_name: 'Gói T259B-THANG', amount_vnd: 3_800 },
        promotion: { promotion_code: expect.stringMatching(/^KM-/), amount_vnd: 2_937 },
      };
      const b = await statement(d, c.sid);
      expect(b).toMatchObject({
        amount_vnd: 31_263,
        gross_vnd: 38_000,
        rounding_vnd: 0,
        credit_capped_vnd: 0,
        discounts,
        segments: [{ amount_vnd: 38_000 }],
      });
      expectStatementAddsUp(b);
      const detail = await http('GET', `/api/admin/v1/sessions/${c.sid}`, adminToken);
      expect(detail.body).toMatchObject({ gross_vnd: 38_000, credit_capped_vnd: 0, discounts });
    });

    it('chi tiết phiên chưa quyết toán: discounts null', async () => {
      const c = await rfid(await s.driver(200_000), (await newSite()).id);
      const r = await http('GET', `/api/admin/v1/sessions/${c.sid}`, adminToken);
      expect(r.body).toMatchObject({ segments: [], gross_vnd: null, discounts: null });
    });

    it('chỉ gói (thẻ RFID), ba khung 15 / 10 / 0 %: chia tiền theo phần sau giảm', async () => {
      const site = await newSite();
      const d = await s.driver(200_000);
      await subscribe(d);
      const c = await rfid(d, site.id, THREE);
      expect(await settle(c.sid)).toMatchObject({
        amount: 53_219,
        points: 53,
        segments: [7_934, 26_029, 19_256],
      });
      expect(await saved(c.sid)).toMatchObject({ plan: 4_292, promo: 0, promotion: null });
      expect(
        await f.q(
          `SELECT exact_amount_milli_vnd::int AS exact, plan_discount_milli_vnd::int AS plan,
             promo_discount_milli_vnd::int AS promo FROM session_tariff_segments
           WHERE session_id=$1 ORDER BY segment_start`,
          [c.sid],
        ),
      ).toEqual([
        { exact: 9_333_600, plan: 1_400_040, promo: 0 },
        { exact: 28_921_800, plan: 2_892_180, promo: 0 },
        { exact: 19_255_500, plan: 0, promo: 0 },
      ]);
      const b = await statement(d, c.sid);
      expect(b.discounts).toMatchObject({ plan: { amount_vnd: 4_292 }, promotion: null });
      expectStatementAddsUp(b);
    });

    it('chỉ mã; hai mã cùng chạy → một mã lợi nhất, không cộng dồn', async () => {
      const site = await newSite();
      await promo(site.op, 'percent', 10);
      const best = await promo(site.op, 'fixed_vnd', 5_000);
      await promo(site.op, 'percent', 0);
      const c = await rfid(await s.driver(200_000), site.id);
      expect(await settle(c.sid)).toMatchObject({ amount: 33_000, points: 33 });
      expect(await saved(c.sid)).toEqual({ sub: null, plan: 0, promo: 5_000, promotion: best });
    });

    it('mã hết hạn trước, bắt đầu sau khi cắm, hết hạn đúng lúc cắm, của công ty khác: không áp', async () => {
      const site = await newSite();
      const other = await newSite();
      await promo(site.op, 'percent', 10, at('00:00', '2026-12-01'), at('09:59'));
      await promo(site.op, 'percent', 10, at('00:00', '2026-12-01'), TEN.from);
      await promo(site.op, 'percent', 10, at('10:01'));
      await promo(other.op, 'percent', 10);
      const c = await rfid(await s.driver(200_000), site.id);
      expect(await settle(c.sid)).toMatchObject({ amount: 38_000 });
      expect((await saved(c.sid)).promotion).toBeNull();
    });

    it('mã kết thúc sớm giữa phiên vẫn áp cho phiên đã bắt đầu; mức giảm đọc lúc quyết toán', async () => {
      const site = await newSite();
      const code = await promo(site.op, 'percent', 10);
      const c = await rfid(await s.driver(200_000), site.id);
      await f.q('UPDATE promotions SET valid_to=$2,discount_value=5,updated_at=now() WHERE id=$1', [
        code,
        at('10:30'),
      ]);
      expect(await settle(c.sid)).toMatchObject({ amount: 36_100 });
      expect(await saved(c.sid)).toMatchObject({ promo: 1_900, promotion: code });
    });

    it('phiên từng bị treo promotion_unsupported được tính ở lượt thử lại; mã cũ bị ghi đè', async () => {
      const site = await newSite();
      const stale = await promo(site.op, 'percent', 50, at('00:00', '2026-12-01'), at('09:00'));
      const c = await rfid(await s.driver(200_000), site.id);
      await f.q('UPDATE sessions SET promotion_id=$2,updated_at=now() WHERE id=$1', [c.sid, stale]);
      await f.q(
        `UPDATE charge_settlement_jobs SET state='pending',reason='promotion_unsupported',
           next_attempt_at=now()-interval '1 minute',updated_at=now() WHERE session_id=$1`,
        [c.sid],
      );
      await settlement.retryPending(100);
      expect(await f.money(c.sid)).toMatchObject({ amount: 38_000 });
      expect((await saved(c.sid)).promotion).toBeNull();
    });

    it('ví app thiếu: trần tính trên số SAU giảm, credit_capped chỉ là phần thiếu', async () => {
      const site = await newSite();
      const d = await s.driver(200_000);
      await subscribe(d);
      const run = async (reserved: number) => {
        const { st, tag } = await f.appIntent(d.id, site.id, reserved);
        const c = await f.begin(tag, st, TEN.from);
        await c.stop(TEN.to, TEN.wh);
        await settle(c.sid);
        const b = await statement(d, c.sid);
        expectStatementAddsUp(b);
        return [b.amount_vnd, b.credit_capped_vnd, b.discounts.plan.amount_vnd];
      };
      // 36.000 đủ trả 34.200 dù không đủ 38.000.
      expect(await run(36_000)).toEqual([34_200, 0, 3_800]);
      expect(await run(30_000)).toEqual([30_000, 4_200, 3_800]);
    });

    it('quyết toán hai lần và song song → một dòng trừ, một bảng kê', async () => {
      const site = await newSite();
      const d = await s.driver(200_000);
      await subscribe(d);
      await promo(site.op, 'percent', 10);
      const c = await rfid(d, site.id);
      const results = await Promise.all([1, 2, 3].map(() => settlement.settle(c.sid)));
      expect(results.sort()).toEqual(['already_posted', 'already_posted', 'posted']);
      expect(await settlement.settle(c.sid)).toBe('already_posted');
      expect(
        await f.q(
          "SELECT amount_vnd::int AS a FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'",
          [c.sid],
        ),
      ).toEqual([{ a: -31_263 }]);
    });
  });

  describe('gói theo thời điểm cắm súng (10:00)', () => {
    const mid = at('10:30');
    const before = at('09:00');
    it.each<[string, number, () => Sub[]]>([
      ['mua sau khi cắm', 38_000, () => [{ started: mid }]],
      ['mua đúng lúc cắm', 34_200, () => [{ started: TEN.from }]],
      [
        'hết hạn giữa phiên',
        34_200,
        () => [{ status: 'expired', end: mid, ended: mid, reason: 'insufficient_credit' }],
      ],
      [
        'hết hạn trước khi cắm',
        38_000,
        () => [{ status: 'expired', end: before, ended: before, reason: 'insufficient_credit' }],
      ],
      ['huỷ giữa phiên', 34_200, () => [{ status: 'cancel_scheduled', cancelled: mid }]],
      [
        'đang hoãn gia hạn rồi huỷ giữa phiên',
        34_200,
        () => [{ status: 'cancel_scheduled', end: before, cancelled: mid }],
      ],
      ['đang hoãn gia hạn', 34_200, () => [{ end: before }]],
      [
        'đã huỷ, hết kỳ trước khi cắm, chưa quét',
        38_000,
        () => [{ status: 'cancel_scheduled', end: before, cancelled: at('00:00', '2026-12-20') }],
      ],
      ['gói năm quá hạn chưa quét', 38_000, () => [{ plan: annual, end: before }]],
      [
        'đổi sang gói năm giữa phiên',
        34_200,
        () => [
          { status: 'expired', ended: mid, reason: 'switched' },
          { plan: annual, started: mid, end: at('00:00', '2028-01-01') },
        ],
      ],
    ])('%s → %i đồng', async (_name, amount, rows) => {
      const site = await newSite();
      const d = await s.driver(200_000);
      const subs: string[] = [];
      for (const r of rows()) subs.push(await subscribe(d, r));
      const c = await rfid(d, site.id);
      expect(await settle(c.sid)).toMatchObject({ amount });
      expect((await saved(c.sid)).sub).toBe(amount === 34_200 ? subs[0] : null);
    });

    it('gia hạn, rồi huỷ thật giữa phiên: kết quả như trước khi có hai việc đó', async () => {
      await s.closeLeftovers();
      const site = await newSite();
      const d = await s.driver(300_000);
      const sub = await subscribe(d, { started: at('10:10', '2026-12-01'), end: at('10:10') });
      // Phiên từ app: phiên thẻ chưa quyết toán sẽ làm việc gia hạn bị hoãn (ADR-0037).
      const { st, tag } = await f.appIntent(d.id, site.id, 60_000);
      const c = await f.begin(tag, st, TEN.from);
      const grace = async () =>
        (await loadSessionIdleSchedule(db.$client, c.sid))!.schedule.graceMin;
      expect(await grace()).toBe(20);
      expect(await renewal.sweep(at('10:20'), 10)).toMatchObject({ renewed: 1 });
      expect(await grace()).toBe(20);
      await subscriptions.cancel(d.id, at('10:40'));
      expect(await grace()).toBe(20);
      await c.stop(TEN.to, TEN.wh);
      expect(await settle(c.sid)).toMatchObject({ amount: 34_200 });
      expect((await saved(c.sid)).sub).toBe(sub);
    });
  });

  it('phiên nhân viên gán cho tài xế: trừ đúng số đã xác nhận, không giảm, không cộng phút miễn phí', async () => {
    const site = await newSite();
    await promo(site.op, 'percent', 10);
    const staff = Number(
      await f.one(
        "INSERT INTO users(email,full_name,role) VALUES($1,'Nhân viên','operator_staff') RETURNING id",
        [`staff-${seq}@t259b.test`],
      ),
    );
    await f.q(
      "INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,'manager',$3)",
      [staff, site.op, site.id],
    );
    await f.q('UPDATE sites SET operator_user_id=$2,updated_at=now() WHERE id=$1', [
      site.id,
      staff,
    ]);
    const d = await s.driver(200_000);
    await subscribe(d);
    const c = await f.charge(`LA-${seq}`, site.id, TEN);
    const preview = await settlement.previewUnattributedAmount(db.$client as never, c.sid);
    expect(preview).toBe(38_000);
    expect(await unattributed.assign(c.sid, staff, d.id, 'khách nhận', preview!)).toMatchObject({
      settlement: 'posted',
    });
    expect(await f.money(c.sid)).toMatchObject({ amount: 38_000, debit: -38_000 });
    expect(await saved(c.sid)).toEqual({ sub: null, plan: 0, promo: 0, promotion: null });
    expect((await loadSessionIdleSchedule(db.$client, c.sid))!.schedule.graceMin).toBe(10);
  });

  it('chiếm chỗ: gói +10 phút, rút sau 25 phút → 5.000đ (không gói 15.000đ); app báo đúng số sẽ trừ', async () => {
    const site = await newSite();
    const run = async (withPlan: boolean) => {
      const d = await s.driver(200_000);
      if (withPlan) await subscribe(d);
      const c = await rfid(d, site.id);
      await settle(c.sid);
      await f.q('UPDATE charge_points SET last_message_at=$2,updated_at=now() WHERE id=$1', [
        c.cp,
        at('11:25'),
      ]);
      const live: Body = await charging.progress(d.id, c.sid, at('11:25'));
      await f.status(c.cp, at('11:25'), 'Available');
      await idle.sweep(at('12:00'));
      const [fee] = await f.q(
        `SELECT amount_vnd::int AS a FROM credit_transactions
         WHERE session_id=$1 AND transaction_type='idle_fee'`,
        [c.sid],
      );
      const started = live.notices.find((n: Body) => n.kind === 'idle_fee_started');
      return {
        starts: live.idle.fee_starts_at,
        shown: live.idle.amount_vnd,
        notice: started?.at,
        fee: fee?.['a'],
      };
    };
    expect(await run(false)).toEqual({
      starts: at('11:10').toISOString(),
      shown: 15_000,
      notice: at('11:10').toISOString(),
      fee: -15_000,
    });
    expect(await run(true)).toEqual({
      starts: at('11:20').toISOString(),
      shown: 5_000,
      notice: at('11:20').toISOString(),
      fee: -5_000,
    });
  });

  it('Pricing Lab, giả lập giá, doanh thu: ưu đãi tách khỏi phần thiếu ví, doanh thu = tiền đã trừ', async () => {
    const site = await newSite();
    await promo(site.op, 'percent', 10);
    const plain = await s.driver(200_000);
    const member = await s.driver(200_000);
    await subscribe(member);
    const a = await rfid(plain, site.id); // 34.200, giảm 3.800
    await settle(a.sid);
    const b = await rfid(member, site.id); // 31.263, giảm 6.737
    await settle(b.sid);
    const { st, tag } = await f.appIntent(plain.id, site.id, 30_000);
    const c = await f.begin(tag, st, TEN.from); // 34.200, chỉ giữ 30.000 → thiếu 4.200
    await c.stop(TEN.to, TEN.wh);
    await settle(c.sid);

    const lab = await http('POST', '/api/admin/v1/pricing-lab/simulations', adminToken, {
      site_ids: [site.id],
      from: '2027-01-01',
      to: '2027-01-01',
      periods: [
        { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 4000 },
      ],
    });
    expect(lab.status).toBe(200);
    const discounts_vnd = 3_800 + 6_737 + 3_800;
    expect(lab.body.totals).toMatchObject({
      sessions: 3,
      credit_capped_vnd: 4_200,
      discounts_vnd,
      actual: { revenue_vnd: 114_000 },
      draft: { revenue_vnd: 120_000 },
    });
    expect(lab.body.by_site).toEqual([
      expect.objectContaining({ credit_capped_vnd: 4_200, discounts_vnd }),
    ]);
    expect(lab.body.notes.join(' ')).toMatch(/chưa trừ ưu đãi gói thành viên và khuyến mãi/);

    const sim = (sid: number) =>
      http('POST', '/api/admin/v1/pricing/simulate', adminToken, {
        source: { session_id: sid },
        tariffs: [{ site: site.id }],
      });
    expect((await sim(b.sid)).body.results[0]).toMatchObject({
      total_vnd: 38_000,
      actual_billed_vnd: 31_263,
      credit_capped_vnd: 0,
      discounts_vnd: 6_737,
    });
    expect((await sim(c.sid)).body.results[0]).toMatchObject({
      credit_capped_vnd: 4_200,
      discounts_vnd: 3_800,
    });

    const revenue = await revenueReport(db, {
      from: '2026-12-01',
      to: '2027-12-31',
      groupBy: 'site',
      siteId: String(site.id),
      operatorId: null,
    });
    expect(revenue.totals).toMatchObject({
      csms_billed_session_count: 3,
      csms_billed_revenue_vnd: 34_200 + 31_263 + 30_000,
    });
  });

  it('danh sách mã: applied_sessions và tổng giảm chỉ tính phiên thật sự được giảm', async () => {
    const site = await newSite();
    const used = await promo(site.op, 'percent', 10);
    const idleCode = await promo(site.op, 'percent', 1);
    const d = await s.driver(200_000);
    for (let i = 0; i < 2; i++) await settle((await rfid(d, site.id)).sid);
    // Dữ liệu cũ: phiên đã quyết toán có promotion_id nhưng chưa từng ghi số giảm.
    const old = await rfid(d, site.id);
    await settle(old.sid);
    await f.q('UPDATE charging_statements SET promo_discount_vnd=0 WHERE session_id=$1', [old.sid]);
    await f.q('UPDATE sessions SET promotion_id=$2,updated_at=now() WHERE id=$1', [
      old.sid,
      idleCode,
    ]);
    const r = await http('GET', `/api/admin/v1/operators/${site.op}/promotions`, adminToken);
    const byId = new Map(r.body.items.map((p: Body) => [p.id, p]));
    expect(byId.get(used)).toMatchObject({ applied_sessions: 2, discount_total_vnd: 7_600 });
    expect(byId.get(idleCode)).toMatchObject({ applied_sessions: 0, discount_total_vnd: 0 });
  });

  it('GET /promotions: chỉ mã đang chạy, sắp hết hạn trước, đúng sáu trường; không token → 401', async () => {
    await f.q(
      `UPDATE promotions SET valid_from='2026-01-01',valid_to='2026-01-02',updated_at=now()`,
    );
    const site = await newSite();
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    const later = await promo(site.op, 'percent', 10, day(-1), day(9));
    const sooner = await promo(site.op, 'fixed_vnd', 5_000, day(-1), day(3));
    await promo(site.op, 'percent', 10, day(1), day(9));
    await promo(site.op, 'percent', 10, day(-9), day(-1));
    await promo(site.op, 'percent', 0, day(-1), day(9));
    const path = '/api/driver/v1/promotions';
    const token = await driverToken((await s.driver()).id);
    const r = await http('GET', path, token);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(['items']);
    expect(r.body.items.map((p: Body) => p.promotion_id)).toEqual([sooner, later]);
    expect(r.body.items[0]).toEqual({
      promotion_id: sooner,
      promotion_code: expect.stringMatching(/^KM-/),
      discount_type: 'fixed_vnd',
      discount_value: 5_000,
      valid_from: expect.stringMatching(/Z$/),
      valid_to: expect.stringMatching(/Z$/),
    });
    expect((await http('GET', path, null)).status).toBe(401);
    expect((await http('POST', path, token, {})).status).toBe(405);
    expect((await http('GET', `${path}?page=1`, token)).status).toBe(400);
  });
});
