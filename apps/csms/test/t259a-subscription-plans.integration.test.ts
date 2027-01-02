/**
 * T259 phần A (FR-27, BR-P72, ADR-0037) — gói thành viên phía Admin qua HTTP thật: nháp, mở bán, ngưng
 * bán, phiên bản, quyền, số liệu theo ngày Việt Nam; phí gói không lẫn vào doanh thu sạc.
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { Logger } from '@nestjs/common';
import { adminCloseDriver } from '../src/billing/admin-account-closure.js';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { revenueReport } from '../src/operator-api/revenue-report.js';
import { SubscriptionRenewalService } from '../src/subscriptions/subscription-renewal.service.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import {
  NO_MONEY_PROBLEMS,
  subscriptionFixture,
  type TestDriver,
} from './helpers/subscriptions.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const P = '/admin/v1/subscription-plans';
const S = '/admin/v1/subscription-stats';

const edit = {
  name: 'Gói Power tháng',
  description: null as string | null,
  price_vnd: 99_000,
  energy_discount_pct: { off_peak: 15, normal: 10, peak: 0 },
  extra_grace_min: 10,
};
const draft = (plan_code: string, over: object = {}) => ({
  plan_code,
  billing_period: 'monthly',
  ...edit,
  ...over,
});

describeDb('T259a — gói thành viên phía Admin', () => {
  let db: Db;
  let h: AdminConsole;
  let f: ReturnType<typeof subscriptionFixture>;
  let renewal: SubscriptionRenewalService;
  let seq = 0;
  const api = (method: string, path: string, body?: unknown, token = h.adminToken) =>
    h.call(method, path, token, body);
  const create = async (code: string, over: object = {}) => {
    const r = await api('POST', P, draft(code, over));
    expect(r.status).toBe(201);
    return r.body;
  };
  const publish = (id: string) => api('POST', `${P}/${id}/publish`);
  const error = (status: number, code: string) => ({
    status,
    body: { error: code, detail: expect.any(String) },
  });
  const buy = (d: TestDriver, plan: number, now: string) =>
    h.subscriptions.purchase(d.id, `t259-plan-${++seq}`, plan, new Date(now));

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't259p');
    f = subscriptionFixture(db, h.ledger, () => h.adminId);
    renewal = new SubscriptionRenewalService(db, h.ledger, {
      register: () => undefined,
    } as unknown as BackgroundWorkRunner);
  });
  afterEach(async () => {
    expect(await f.moneyProblems()).toEqual(NO_MONEY_PROBLEMS);
    await f.closeLeftovers();
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  describe('vòng đời', () => {
    it('T259-50 tạo nháp → sửa → mở bán → ngưng bán, đủ trường và người thao tác', async () => {
      const made = await create('VONG-DOI', { description: 'Mô tả' });
      const by = { id: h.adminId, full_name: 'Admin T228' };
      expect(made).toEqual({
        plan_id: expect.stringMatching(/^\d+$/),
        plan_code: 'VONG-DOI',
        version_no: 1,
        name: 'Gói Power tháng',
        description: 'Mô tả',
        billing_period: 'monthly',
        price_vnd: 99_000,
        benefits: {
          energy_discount_pct: { off_peak: 15, normal: 10, peak: 0 },
          extra_grace_min: 10,
        },
        status: 'draft',
        active_subscribers: 0,
        created_at: expect.any(String),
        updated_at: expect.any(String),
        published_at: null,
        published_by: null,
        created_by: by,
        retired_at: null,
      });
      const id = made.plan_id;
      const changed = {
        ...edit,
        name: 'Tên mới',
        price_vnd: 120_000,
        energy_discount_pct: { off_peak: 0, normal: 0, peak: 5 },
        extra_grace_min: 0,
      };
      const put = await api('PUT', `${P}/${id}`, changed);
      expect(put).toMatchObject({
        status: 200,
        body: {
          name: 'Tên mới',
          description: null,
          price_vnd: 120_000,
          benefits: {
            energy_discount_pct: { off_peak: 0, normal: 0, peak: 5 },
            extra_grace_min: 0,
          },
        },
      });
      const published = await publish(id);
      expect(published).toMatchObject({
        status: 200,
        body: { status: 'published', published_at: expect.any(String), published_by: by },
      });
      expect(await api('GET', `${P}/${id}`)).toEqual(published);
      const retired = await api('POST', `${P}/${id}/retire`);
      expect(retired).toMatchObject({
        status: 200,
        body: { status: 'retired', retired_at: expect.any(String) },
      });
      expect(await api('POST', `${P}/${id}/retire`)).toEqual(error(409, 'plan_not_published'));
    });

    it('T259-51 xoá nháp có quyền lợi → 204, không còn dòng nào', async () => {
      const { plan_id: id } = await create('XOA-NHAP');
      const benefits = () => f.q('SELECT 1 FROM plan_benefits WHERE plan_id=$1', [id]);
      expect(await benefits()).toHaveLength(3);
      expect(await api('DELETE', `${P}/${id}`)).toEqual({ status: 204, body: null });
      expect(await benefits()).toHaveLength(0);
      expect(await api('GET', `${P}/${id}`)).toEqual(error(404, 'not_found'));
      expect(await api('DELETE', `${P}/${id}`)).toEqual(error(404, 'not_found'));
    });

    it('T259-52 bản đã mở bán: sửa, xoá, mở bán lại → 409; sửa thẳng SQL → trigger chặn', async () => {
      const { plan_id: id } = await create('BAT-BIEN');
      await publish(id);
      const immutable = error(409, 'subscription_plan_immutable');
      expect(await api('PUT', `${P}/${id}`, edit)).toEqual(immutable);
      expect(await api('DELETE', `${P}/${id}`)).toEqual(immutable);
      expect(await publish(id)).toEqual(immutable);
      for (const sql of [
        'UPDATE subscription_plans SET price_vnd=1000, updated_at=now() WHERE id=$1',
        'DELETE FROM subscription_plans WHERE id=$1',
        'UPDATE plan_benefits SET value=50 WHERE plan_id=$1',
        'DELETE FROM plan_benefits WHERE plan_id=$1',
      ])
        await expect(f.q(sql, [id])).rejects.toMatchObject({ code: '23514' });
    });

    it('T259-53 mở bản 2 → bản 1 tự ngưng, người dùng bản 1 còn nguyên; khác kỳ và nháp thứ hai → 409', async () => {
      const v1 = await create('PHIEN-BAN');
      await publish(v1.plan_id);
      const d = await f.driver(500_000);
      await buy(d, Number(v1.plan_id), '2027-01-04T02:00:00Z');
      expect(await api('POST', P, draft('PHIEN-BAN', { billing_period: 'annual' }))).toEqual(
        error(409, 'plan_period_mismatch'),
      );
      const v2 = await create('PHIEN-BAN', { price_vnd: 150_000 });
      expect(v2.version_no).toBe(2);
      expect(await api('POST', P, draft('PHIEN-BAN'))).toEqual(error(409, 'plan_draft_exists'));
      await publish(v2.plan_id);
      const list = await api('GET', `${P}?plan_code=PHIEN-BAN`);
      expect(list.body).toMatchObject({ total: 2, page: 1 });
      const byVersion = Object.fromEntries(
        list.body.items.map((i: any) => [i.version_no, [i.status, i.active_subscribers]]),
      );
      expect(byVersion).toEqual({ 1: ['retired', 1], 2: ['published', 0] });
      expect((await api('GET', `${P}?plan_code=PHIEN-BAN&status=retired`)).body.total).toBe(1);
      expect((await f.subs(d))[0]).toMatchObject({ status: 'active', plan: Number(v1.plan_id) });
    });

    it('T259-54 hai Admin cùng tạo một mã → một nháp, bên kia 409 plan_draft_exists', async () => {
      const r = await Promise.all([
        api('POST', P, draft('CUNG-LUC')),
        api('POST', P, draft('CUNG-LUC'), h.admin2Token),
      ]);
      expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
      expect(r.find((x) => x.status === 409)).toEqual(error(409, 'plan_draft_exists'));
    });

    it('T259-55 active_subscribers gồm cả gói đã hẹn huỷ, không gồm gói hết hạn', async () => {
      const plan = await f.plan('DEM-NGUOI', 'monthly', 50_000);
      const [a, b] = [await f.driver(100_000), await f.driver(100_000)];
      await buy(a, plan, '2027-01-04T02:00:00Z');
      await buy(b, plan, '2027-01-04T02:00:00Z');
      await h.subscriptions.cancel(b.id, new Date('2027-01-05T02:00:00Z'));
      const n = async () => (await api('GET', `${P}/${plan}`)).body.active_subscribers;
      expect(await n()).toBe(2);
      await f.closeLeftovers();
      expect(await n()).toBe(0);
    });
  });

  it('T259-56 input sai → 400 invalid_input', async () => {
    const { energy_discount_pct: pct } = edit;
    const bodies: [string, unknown][] = [
      ['mã chữ thường', draft('abc')],
      ['mã quá ngắn', draft('AB')],
      ['tên trống', draft('SAI-1', { name: '   ' })],
      ['tên 81 ký tự', draft('SAI-1', { name: 'x'.repeat(81) })],
      ['mô tả 301 ký tự', draft('SAI-1', { description: 'x'.repeat(301) })],
      ['giá dưới 1.000', draft('SAI-1', { price_vnd: 999 })],
      ['giá trên 5 triệu', draft('SAI-1', { price_vnd: 5_000_001 })],
      ['giá lẻ', draft('SAI-1', { price_vnd: 1000.5 })],
      ['giảm 51%', draft('SAI-1', { energy_discount_pct: { ...pct, peak: 51 } })],
      ['thiếu khung', draft('SAI-1', { energy_discount_pct: { off_peak: 1, normal: 1 } })],
      ['thêm 121 phút', draft('SAI-1', { extra_grace_min: 121 })],
      [
        'không quyền lợi nào',
        draft('SAI-1', {
          energy_discount_pct: { off_peak: 0, normal: 0, peak: 0 },
          extra_grace_min: 0,
        }),
      ],
      ['kỳ lạ', draft('SAI-1', { billing_period: 'weekly' })],
      ['trường lạ', draft('SAI-1', { free_kwh: 10 })],
      ['thiếu trường', { plan_code: 'SAI-1' }],
    ];
    for (const [name, body] of bodies)
      expect([name, await api('POST', P, body)]).toMatchObject([
        name,
        { status: 400, body: { error: 'invalid_input' } },
      ]);
    const { plan_id: id } = await create('SUA-SAI');
    for (const [method, path, body] of [
      // Không đổi được mã và kỳ sau khi tạo.
      ['PUT', `${P}/${id}`, draft('SUA-SAI')],
      ['GET', `${P}?status=open`],
      ['GET', `${P}?page=0`],
      ['GET', `${P}?sort=name`],
      ['GET', S],
      ['GET', `${S}?from=2027-01-01`],
      ['GET', `${S}?from=2027-02-30&to=2027-03-01`],
      ['GET', `${S}?from=2027-02-02&to=2027-02-01`],
      ['GET', `${S}?from=2027-01-01&to=2028-01-02`],
    ] as [string, string, unknown?][])
      expect([method, path, await api(method, path, body)]).toMatchObject([
        method,
        path,
        { status: 400, body: { error: 'invalid_input' } },
      ]);
    expect((await api('GET', `${P}/999999`)).status).toBe(404);
  });

  it('T259-57 không token → 401, Operator và tài xế → 403, trên cả 8 route', async () => {
    const { plan_id: id } = await create('QUYEN');
    const driver = await h.registerDriver();
    for (const [method, path] of [
      ['GET', P],
      ['POST', P],
      ['GET', `${P}/${id}`],
      ['PUT', `${P}/${id}`],
      ['DELETE', `${P}/${id}`],
      ['POST', `${P}/${id}/publish`],
      ['POST', `${P}/${id}/retire`],
      ['GET', `${S}?from=2027-01-01&to=2027-01-31`],
    ] as const) {
      expect([method, path, (await h.call(method, path)).status]).toEqual([method, path, 401]);
      expect([method, path, (await h.call(method, path, h.staffToken)).status]).toEqual([
        method,
        path,
        403,
      ]);
      expect([401, 403]).toContain((await h.call(method, path, driver.access)).status);
    }
    expect((await api('GET', `${P}/${id}`)).body.status).toBe('draft');
  });

  describe('số liệu', () => {
    it('T259-58 mua, gia hạn, đổi, hết hạn theo lý do, doanh thu; đúng ranh giới ngày VN', async () => {
      const m = await f.plan('SL-THANG', 'monthly', 100_000);
      const y = await f.plan('SL-NAM', 'annual', 1_000_000);
      const sweep = (now: string) => renewal.sweep(new Date(now), 50);
      const [renews, cancels, broke, switches, suspended, closed, before, after] = [
        await f.driver(300_000),
        await f.driver(300_000),
        await f.driver(100_000),
        await f.driver(1_100_000),
        await f.driver(300_000),
        await f.driver(300_000),
        await f.driver(100_000),
        await f.driver(100_000),
      ];
      // Mua 10/05/2028 giờ VN, hết kỳ 10/06.
      for (const d of [renews, cancels, broke, suspended, closed])
        await buy(d, m, '2028-05-10T03:00:00Z');
      await buy(switches, m, '2028-05-10T03:00:00Z');
      // 23:59:59 ngày 31/05 VN và 00:00 ngày 01/06 VN.
      await buy(before, m, '2028-05-31T16:59:59Z');
      await buy(after, m, '2028-05-31T17:00:00Z');
      await h.subscriptions.cancel(cancels.id, new Date('2028-05-11T03:00:00Z'));
      await h.subscriptions.switchToAnnual(
        switches.id,
        'sl-doi-nam',
        y,
        new Date('2028-06-05T03:00:00Z'),
      );
      await f.q(`UPDATE users SET account_status='suspended', updated_at=now() WHERE id=ANY($1)`, [
        [suspended.id, closed.id],
      ]);
      expect(await sweep('2028-06-10T03:00:00Z')).toMatchObject({ renewed: 1, expired: 4 });

      const may = (await api('GET', `${S}?from=2028-05-01&to=2028-05-31`)).body;
      expect(may).toMatchObject({
        from: '2028-05-01',
        to: '2028-05-31',
        period: { purchases: 7, renewals: 0, switches: 0, revenue_vnd: 700_000 },
      });
      const june = (await api('GET', `${S}?from=2028-06-01&to=2028-06-30`)).body;
      expect(june).toEqual({
        from: '2028-06-01',
        to: '2028-06-30',
        // Còn mở: renews (tháng), before, after (tháng), switches (năm).
        now: { active: 4, cancel_scheduled: 0 },
        period: {
          purchases: 1,
          renewals: 1,
          switches: 1,
          // `switched` không tính là hết hạn.
          expired: {
            cancelled: 1,
            term_ended: 0,
            insufficient_credit: 1,
            account_suspended: 2,
            account_closed: 0,
          },
          revenue_vnd: 1_200_000,
        },
        plans: [
          {
            plan_id: String(y),
            plan_code: 'SL-NAM',
            version_no: 1,
            name: 'Gói SL-NAM',
            active: 1,
            revenue_vnd: 1_000_000,
          },
          {
            plan_id: String(m),
            plan_code: 'SL-THANG',
            version_no: 1,
            name: 'Gói SL-THANG',
            active: 3,
            revenue_vnd: 200_000,
          },
        ],
      });
    });

    it('T259-59 đóng tài khoản đếm vào account_closed (ngày đóng thật); phí gói không vào doanh thu sạc', async () => {
      const report = async () => {
        const { generated_at: _, ...r } = await revenueReport(db, {
          from: '2026-01-01',
          to: '2026-12-31',
          groupBy: 'day',
          operatorId: null,
          siteId: null,
        });
        return r;
      };
      const before = await report();
      const d = await f.driver(300_000);
      const plan = await f.plan('DOANH-THU', 'monthly', 100_000);
      await buy(d, plan, '2026-12-20T03:00:00Z');
      expect(await report()).toEqual(before);

      const today = (
        await f.q(`SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS d`)
      )[0].d;
      const closedToday = async () =>
        (await api('GET', `${S}?from=${today}&to=${today}`)).body.period.expired.account_closed;
      const n = await closedToday();
      await f.q(`UPDATE users SET account_status='suspended', updated_at=now() WHERE id=$1`, [
        d.id,
      ]);
      await adminCloseDriver(db, { userId: String(d.id), adminId: h.adminId, note: 'Đóng' });
      expect(await closedToday()).toBe(n + 1);
    });
  });
});
