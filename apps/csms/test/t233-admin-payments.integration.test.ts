/**
 * T233 (A3) — route đọc của màn "Giao dịch thanh toán" qua HTTP thật (ConsoleServer → operator-api →
 * billing/payments.query.ts) + Postgres: GET /admin/v1/billing/top-ups, /billing/refunds/all,
 * /billing/ledger, /billing/top-ups/{id}, /billing/refunds/{id} (T233b). Mỗi route: 200 (lọc từng
 * tham số, ngày giờ VN, phân trang, mới nhất trước), 400 query sai, 401, 403 token staff, 404 (chi
 * tiết). Hàng chờ CSKH `GET /billing/refunds` không đổi.
 * Cần DATABASE_URL.
 */
import { Logger } from '@nestjs/common';
import { AccountClosureService } from '../src/billing/account-closure.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { RefundService } from '../src/billing/refund.service.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

describeDb('T233 màn Giao dịch thanh toán: GET /admin/v1/billing/…', () => {
  let db: Db;
  let h: AdminConsole;
  let a: { id: string; account: number };
  let b: { id: string; account: number };
  const t: Record<string, string> = {};
  const r: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];
  const get = (path: string, token: string | undefined = h.adminToken) =>
    h.call('GET', `/admin/v1${path}`, token);
  const ids = (body: any, field = 'top_up_id') => body.items.map((x: any) => x[field]);

  /** created_at UTC; `2026-11-09 17:30Z` là 00:30 ngày 10/11 giờ VN. */
  const topUp = async (
    name: string,
    account: number,
    v: {
      at: string;
      status: string;
      amount: number;
      points?: number;
      txn?: string;
      exception?: string;
    },
  ) => {
    const discount = v.points ? 10_000 : 0;
    t[name] = (
      await q(
        `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, points_redeemed,
           points_discount_vnd, amount_paid_vnd, status, gateway_transaction_no, idempotency_key,
           created_at, expires_at, completed_at, refunded_at, exception_kind)
         VALUES ($1, $2, $3::bigint, $4, $5::bigint, $3::bigint - $5::bigint, $6::top_up_status,
           $7, $1, $8::timestamptz, $8::timestamptz + interval '15 minutes',
           CASE WHEN $6::top_up_status <> 'pending' THEN $8::timestamptz + interval '1 minute' END,
           CASE WHEN $6::top_up_status = 'refunded' THEN $8::timestamptz + interval '1 day' END,
           $9::top_up_exception_kind)
         RETURNING id::text AS id`,
        [
          `T233P-${name}`,
          account,
          v.amount,
          v.points ?? 0,
          discount,
          v.status,
          v.txn ?? null,
          v.at,
          v.exception ?? null,
        ],
      )
    )[0].id;
    return t[name]!;
  };

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't233p', { creditAdjustmentThresholdVnd: 500_000 });
    for (const key of ['a', 'b'] as const) {
      const d = await h.registerDriver();
      const { creditAccountId } = await h.ledger.ensureAccounts(Number(d.id));
      if (key === 'a') a = { id: d.id, account: creditAccountId };
      else b = { id: d.id, account: creditAccountId };
    }
    // a: T1 credited + hoá đơn issued (10/11 VN), T2 refunded có dùng điểm (12/11), T3 expired
    // unresolved_04 (15/11); b: T4 pending (20/11).
    await topUp('T1', a.account, {
      at: '2026-11-09T17:30:00Z',
      status: 'credited',
      amount: 200_000,
      txn: '7001',
    });
    await topUp('T2', a.account, {
      at: '2026-11-12T03:00:00Z',
      status: 'refunded',
      amount: 300_000,
      points: 100,
      txn: '7002',
    });
    await topUp('T3', a.account, {
      at: '2026-11-15T03:00:00Z',
      status: 'expired',
      amount: 100_000,
      exception: 'unresolved_04',
    });
    await topUp('T4', b.account, {
      at: '2026-11-20T03:00:00Z',
      status: 'pending',
      amount: 150_000,
    });
    await h.ledger.post(db.$client, a.account, 'top_up', 200_000, { topUpId: Number(t['T1']) });
    await h.ledger.post(db.$client, a.account, 'top_up', 300_000, { topUpId: Number(t['T2']) });
    await h.ledger.post(db.$client, a.account, 'refund', -300_000, { topUpId: Number(t['T2']) });
    await q(
      `INSERT INTO e_invoices (top_up_id, status, invoice_no, amount_vnd, vat_amount_vnd, vat_rate,
         issued_at) VALUES ($1, 'issued', 'HD-T233-1', 200000, 14815, 8, now())`,
      [t['T1']],
    );
    await q(
      `INSERT INTO top_up_payment_conflicts (top_up_id, gateway_transaction_no, amount_vnd, paid_at,
         source, reason) VALUES ($1, '7999', 200000, now(), 'ipn', 'extra_payment')`,
      [t['T1']],
    );
    r['R1'] = (
      await q(
        `INSERT INTO refunds (top_up_id, kind, amount_vnd, status, requested_by, created_at)
         VALUES ($1, 'top_up', 290000, 'requested', $2, '2026-11-13T03:00:00Z') RETURNING id::text AS id`,
        [t['T2'], h.adminId],
      )
    )[0].id;
    r['R2'] = (
      await q(
        `INSERT INTO refunds (top_up_id, kind, amount_vnd, status, requested_by, gateway_refund_no,
           completed_at, created_at)
         VALUES ($1, 'late_payment', 5000, 'done', $2, 'RF-T233', now(), '2026-11-11T03:00:00Z')
         RETURNING id::text AS id`,
        [t['T1'], h.adminId],
      )
    )[0].id;
    await q(
      `INSERT INTO payment_status_events (kind, ref_id, from_status, to_status, source, actor_user_id, at)
       VALUES ('top_up', $1, NULL, 'pending', 'create', $2, '2026-11-12T03:00:00Z'),
              ('top_up', $1, 'pending', 'credited', 'ipn', NULL, '2026-11-12T03:01:00Z'),
              ('top_up', $1, 'credited', 'refunded', 'admin', $3, '2026-11-13T03:00:00Z'),
              ('refund', $4, NULL, 'requested', 'admin', $3, '2026-11-13T03:00:00Z')`,
      [t['T2'], a.id, h.adminId, r['R1']],
    );
    const adj = await h.call(
      'POST',
      `/admin/v1/users/${b.id}/credit-adjustments`,
      h.adminToken,
      { amount_vnd: 40_000, reason_code: 'compensation', note: 'Bồi thường T233 test' },
      { 'Idempotency-Key': 't233-payments-adj-1' },
    );
    expect(adj.status).toBe(201);
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
  });

  it('T233-30 GET /billing/top-ups: mọi top-up, mới nhất trước, kèm tài xế + mã VNPay + hoá đơn', async () => {
    const res = await get('/billing/top-ups');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 4, page: 1, page_size: 50 });
    expect(ids(res.body)).toEqual([t['T4'], t['T3'], t['T2'], t['T1']]);
    expect(res.body.items[3]).toMatchObject({
      top_up_id: t['T1'],
      status: 'credited',
      amount_vnd: 200_000,
      points_redeemed: 0,
      gateway_transaction_no: '7001',
      refund_status: null,
      invoice: { status: 'issued', invoice_no: 'HD-T233-1' },
      driver: { driver_id: a.id, full_name: expect.any(String) },
    });
    expect(res.body.items[2]).toMatchObject({
      points_redeemed: 100,
      refund_status: 'requested',
      invoice: null,
    });
  });

  it('T233-31 GET /billing/top-ups lọc status / used_points / invoice_status / q / ngày VN / trang', async () => {
    const f = async (qs: string) => ids((await get(`/billing/top-ups?${qs}`)).body);
    expect(await f('status=expired')).toEqual([t['T3']]);
    expect(await f('used_points=true')).toEqual([t['T2']]);
    expect(await f('used_points=false')).toEqual([t['T4'], t['T3'], t['T1']]);
    expect(await f('invoice_status=issued')).toEqual([t['T1']]);
    expect(await f('invoice_status=none')).toEqual([t['T4'], t['T3'], t['T2']]);
    expect(await f('q=T233P-T2')).toEqual([t['T2']]);
    expect(await f('q=7001')).toEqual([t['T1']]);
    const emailB = (await q('SELECT email FROM users WHERE id=$1', [b.id]))[0].email as string;
    // T236: email đầy đủ (hoa thường bất kỳ) ra; một phần email không ra.
    expect(await f(`q=${encodeURIComponent(emailB.toUpperCase())}`)).toEqual([t['T4']]);
    expect(await f(`q=${encodeURIComponent(emailB.slice(0, 10).toUpperCase())}`)).toEqual([]);
    expect(await f('q=%25')).toEqual([]);
    // 17:30Z 09/11 = 00:30 10/11 giờ VN: thuộc ngày 10/11, không thuộc 09/11.
    expect(await f('from=2026-11-10&to=2026-11-10')).toEqual([t['T1']]);
    expect(await f('to=2026-11-09')).toEqual([]);
    expect(await f('from=2026-11-15')).toEqual([t['T4'], t['T3']]);
    const p2 = await get('/billing/top-ups?page=2&page_size=3');
    expect(p2.body).toMatchObject({ total: 4, page: 2, page_size: 3 });
    expect(ids(p2.body)).toEqual([t['T1']]);
  });

  it('T233-32 GET /billing/top-ups: 400 query sai, 401, 403', async () => {
    for (const qs of [
      'status=paid',
      'used_points=yes',
      'invoice_status=x',
      'q=',
      `q=${'x'.repeat(101)}`,
      'from=2026-02-30',
      'from=10-11-2026',
      'page=0',
      'page_size=101',
      'status=pending&status=failed',
      'driver_id=1',
    ]) {
      const res = await get(`/billing/top-ups?${qs}`);
      expect([qs, res.status, res.body.error]).toEqual([qs, 400, 'invalid_input']);
    }
    const period = await get('/billing/top-ups?from=2026-11-12&to=2026-11-10');
    expect([period.status, period.body.error]).toEqual([400, 'invalid_period']);
    expect((await get('/billing/top-ups?from=2025-01-01&to=2026-11-10')).status).toBe(400);
    expect((await get('/billing/top-ups', '')).status).toBe(401);
    expect((await get('/billing/top-ups', h.staffToken)).status).toBe(403);
  });

  it('T233-33 GET /billing/refunds/all: mọi trạng thái, mới nhất trước, lọc status / kind / ngày', async () => {
    const res = await get('/billing/refunds/all');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, page: 1, page_size: 50 });
    expect(ids(res.body, 'refund_id')).toEqual([r['R1'], r['R2']]);
    expect(res.body.items[1]).toMatchObject({
      refund_id: r['R2'],
      kind: 'late_payment',
      status: 'done',
      gateway_refund_no: 'RF-T233',
      completed_at: expect.any(String),
      driver: { driver_id: a.id },
    });
    expect(ids((await get('/billing/refunds/all?status=done')).body, 'refund_id')).toEqual([
      r['R2'],
    ]);
    expect(ids((await get('/billing/refunds/all?kind=top_up')).body, 'refund_id')).toEqual([
      r['R1'],
    ]);
    expect(ids((await get('/billing/refunds/all?from=2026-11-12')).body, 'refund_id')).toEqual([
      r['R1'],
    ]);
    for (const qs of ['status=cancelled', 'kind=x', 'q=1', 'from=2026-13-01'])
      expect((await get(`/billing/refunds/all?${qs}`)).status).toBe(400);
    expect((await get('/billing/refunds/all', '')).status).toBe(401);
    expect((await get('/billing/refunds/all', h.staffToken)).status).toBe(403);
    // Hàng chờ CSKH của Billing Exceptions không đổi: chỉ requested / failed, không phân trang.
    const queue = await get('/billing/refunds?status=requested');
    expect(queue.status).toBe(200);
    expect(ids(queue.body, 'refund_id')).toEqual([r['R1']]);
    expect(queue.body.limit).toEqual(expect.any(Number));
  });

  it('T233-34 GET /billing/ledger: toàn hệ thống, lọc transaction_type / adjustment_reason / ngày', async () => {
    const res = await get('/billing/ledger');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.items[0]).toMatchObject({
      transaction_type: 'adjustment',
      adjustment_reason: 'manual',
      amount_vnd: 40_000,
      credit_adjustment_id: expect.any(String),
      driver: { driver_id: b.id },
    });
    const refunds = await get('/billing/ledger?transaction_type=refund');
    expect(refunds.body.items.map((x: any) => [x.amount_vnd, x.top_up_id])).toEqual([
      [-300_000, t['T2']],
    ]);
    expect((await get('/billing/ledger?adjustment_reason=manual')).body.total).toBe(1);
    expect((await get('/billing/ledger?adjustment_reason=session_correction')).body.total).toBe(0);
    expect((await get('/billing/ledger?to=2020-01-01')).body.total).toBe(0);
    for (const qs of ['transaction_type=x', 'adjustment_reason=x', 'page_size=0', 'status=1'])
      expect((await get(`/billing/ledger?${qs}`)).status).toBe(400);
    expect((await get('/billing/ledger', '')).status).toBe(401);
    expect((await get('/billing/ledger', h.staffToken)).status).toBe(403);
  });

  it('T233-35 GET /billing/top-ups/{id}: thông tin, lịch sử, cổng, hoá đơn, refund, bút toán', async () => {
    const res = await get(`/billing/top-ups/${t['T2']}`);
    expect(res.status).toBe(200);
    expect(res.body.top_up).toMatchObject({
      top_up_id: t['T2'],
      status: 'refunded',
      points_redeemed: 100,
      gateway_transaction_no: '7002',
      refunded_at: expect.any(String),
      late_payment: null,
      driver: { driver_id: a.id, email: expect.any(String) },
    });
    expect(res.body.recheck_eligible).toBe(false);
    expect(
      res.body.status_events.map((e: any) => [
        e.from_status,
        e.to_status,
        e.source,
        e.actor?.id ?? null,
      ]),
    ).toEqual([
      [null, 'pending', 'create', a.id],
      ['pending', 'credited', 'ipn', null],
      ['credited', 'refunded', 'admin', h.adminId],
    ]);
    expect(res.body.refunds).toHaveLength(1);
    expect(res.body.refunds[0]).toMatchObject({ refund_id: r['R1'], status: 'requested' });
    expect(res.body.refunds[0].status_events.map((e: any) => e.to_status)).toEqual(['requested']);
    expect(res.body.ledger_entries.map((e: any) => e.amount_vnd)).toEqual([300_000, -300_000]);
    expect(res.body.invoice).toBeNull();

    const t1 = (await get(`/billing/top-ups/${t['T1']}`)).body;
    expect(t1.invoice).toMatchObject({
      status: 'issued',
      invoice_no: 'HD-T233-1',
      vat_rate: 8,
      adjustments: [],
    });
    expect(t1.payment_conflicts).toEqual([
      expect.objectContaining({
        gateway_transaction_no: '7999',
        reason: 'extra_payment',
        source: 'ipn',
      }),
    ]);
    expect((await get(`/billing/top-ups/${t['T3']}`)).body.recheck_eligible).toBe(true);
  });

  it('T233-36 GET /billing/top-ups/{id}: 404 không có / id sai, 400 có query, 401, 403', async () => {
    expect((await get('/billing/top-ups/987654321')).status).toBe(404);
    expect((await get('/billing/top-ups/abc')).status).toBe(404);
    expect((await get(`/billing/top-ups/${t['T1']}?x=1`)).status).toBe(400);
    expect((await get(`/billing/top-ups/${t['T1']}`, '')).status).toBe(401);
    expect((await get(`/billing/top-ups/${t['T1']}`, h.staffToken)).status).toBe(403);
  });

  describe('chi tiết hoàn tiền GET /billing/refunds/{id} (T233b)', () => {
    let seq = 0;
    const post = (path: string, body?: unknown) =>
      h.call('POST', `/admin/v1${path}`, h.adminToken, body);
    /** Tài xế mới có ví, kèm top-up credited đã ghi sổ (và hoá đơn issued nếu `invoice`). */
    async function credited(amount: number, invoice = false) {
      const d = await h.registerDriver();
      const { creditAccountId } = await h.ledger.ensureAccounts(Number(d.id));
      seq += 1;
      const id = await topUp(`D${seq}`, creditAccountId, {
        at: new Date(Date.now() - 3_600_000).toISOString(),
        status: 'credited',
        amount,
        txn: String(7_100 + seq),
      });
      await h.ledger.post(db.$client, creditAccountId, 'top_up', amount, { topUpId: Number(id) });
      if (invoice)
        await q(
          `INSERT INTO e_invoices (top_up_id, status, invoice_no, amount_vnd, vat_amount_vnd, vat_rate,
             issued_at) VALUES ($1, 'issued', $2, $3, 0, 8, now())`,
          [id, `HD-T233B-${seq}`, amount],
        );
      return { driver: d.id, account: creditAccountId, topUp: id };
    }
    const actions = async (id: string) => (await get(`/billing/refunds/${id}`)).body.actions;

    it('T233-40 refund top_up đã done: thông tin, người yêu cầu, top-up gốc, lịch sử, hoá đơn điều chỉnh, bút toán', async () => {
      const c = await credited(120_000, true);
      const created = await post(`/billing/top-ups/${c.topUp}/refund`);
      expect(created.status).toBe(202);
      const id = created.body.refund_id as string;
      expect(
        (await post(`/billing/refunds/${id}/confirm`, { gateway_refund_no: 'RF-T233B-40' })).status,
      ).toBe(200);

      const res = await get(`/billing/refunds/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.refund).toMatchObject({
        refund_id: id,
        kind: 'top_up',
        top_up_id: c.topUp,
        amount_vnd: 120_000,
        status: 'done',
        requested_by: h.adminId,
        gateway_refund_no: 'RF-T233B-40',
        completed_at: expect.any(String),
        failure_reason: null,
        driver: { driver_id: c.driver, email: expect.any(String) },
      });
      // T236: tài xế ở bản che.
      expect(res.body.refund.driver.email).toContain('*');
      expect(res.body.requester).toEqual({ id: h.adminId, email: expect.any(String) });
      expect(res.body.top_up).toMatchObject({
        top_up_id: c.topUp,
        status: 'refunded',
        amount_vnd: 120_000,
        gateway_transaction_no: expect.any(String),
      });
      expect(res.body.closure).toBeNull();
      expect(
        res.body.status_events.map((e: any) => [e.from_status, e.to_status, e.actor?.id ?? null]),
      ).toEqual([
        [null, 'requested', h.adminId],
        ['requested', 'done', h.adminId],
      ]);
      expect(res.body.invoice_adjustment).toMatchObject({
        refund_id: id,
        amount_vnd: -120_000,
        invoice_no: expect.stringMatching(/^HD-T233B-/),
      });
      expect(res.body.ledger_scope).toBe('refund');
      expect(res.body.ledger_note).toBeNull();
      expect(
        res.body.ledger_entries.map((e: any) => [e.transaction_type, e.amount_vnd, e.top_up_id]),
      ).toEqual([['refund', -120_000, c.topUp]]);
      expect(res.body.actions).toEqual({ confirm: false, fail: false, redo: false });
    });

    it('T233-41 refund account_closure (tài xế tự đóng): requester null, đợt đóng, bút toán chung của đợt', async () => {
      const c = await credited(80_000);
      seq += 1;
      const second = await topUp(`D${seq}`, c.account, {
        at: new Date(Date.now() - 1_800_000).toISOString(),
        status: 'credited',
        amount: 50_000,
        txn: String(7_100 + seq),
      });
      await h.ledger.post(db.$client, c.account, 'top_up', 50_000, { topUpId: Number(second) });
      const closure = new AccountClosureService(
        db,
        h.ledger,
        new LoyaltyService({ pointsExpiryMonths: 12 }),
        new RefundService(db),
      );
      const out = (await closure.requestClosure(Number(c.driver), { waiveBalance: false })).result;
      expect(out.refundIds.length).toBe(2);
      const id = out.refundIds[0]!;

      const res = await get(`/billing/refunds/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.refund).toMatchObject({
        refund_id: id,
        kind: 'account_closure',
        status: 'requested',
        requested_by: null,
      });
      expect(res.body.requester).toBeNull();
      const closedAt = (
        await q('SELECT closed_at FROM credit_accounts WHERE id = $1', [c.account])
      )[0].closed_at as Date;
      expect(res.body.closure).toEqual({
        closed_at: closedAt.toISOString(),
        closure_refunded_at: null,
        closure_ref: out.closureRef,
        refunds: out.refundIds.map((rid) => expect.objectContaining({ refund_id: rid })),
      });
      expect(res.body.ledger_scope).toBe('closure');
      expect(res.body.ledger_note).toEqual(expect.stringContaining('chung của cả đợt'));
      // Một dòng `refund` tổng cho cả hai refund, ghi trong transaction đóng (created_at = closed_at).
      expect(res.body.ledger_entries).toHaveLength(1);
      expect(res.body.ledger_entries[0]).toMatchObject({
        transaction_type: 'refund',
        amount_vnd: -130_000,
        top_up_id: null,
        created_at: closedAt.toISOString(),
      });
      expect(res.body.actions).toEqual({ confirm: true, fail: true, redo: false });
      // Refund kia của cùng đợt thấy cùng đợt và cùng bút toán.
      const other = (await get(`/billing/refunds/${out.refundIds[1]}`)).body;
      expect(other.closure.closure_ref).toBe(out.closureRef);
      expect(other.ledger_entries.map((e: any) => e.transaction_id)).toEqual(
        res.body.ledger_entries.map((e: any) => e.transaction_id),
      );
    });

    it('T233-42 failed → làm lại → done: chuỗi lịch sử, actions từng bước, ghi chú bút toán; late_payment không có bút toán', async () => {
      const c = await credited(60_000);
      const id = (await post(`/billing/top-ups/${c.topUp}/refund`)).body.refund_id as string;
      expect(await actions(id)).toEqual({ confirm: true, fail: true, redo: false });

      expect((await post(`/billing/refunds/${id}/fail`, { reason: 'Cổng từ chối' })).status).toBe(
        200,
      );
      const failed = (await get(`/billing/refunds/${id}`)).body;
      expect(failed.actions).toEqual({ confirm: false, fail: false, redo: true });
      expect(failed.refund.failure_reason).toBe('Cổng từ chối');
      // Bút toán ghi lúc quyết định hoàn vẫn còn: refund thất bại không đảo bút toán.
      expect(failed.ledger_entries.map((e: any) => e.amount_vnd)).toEqual([-60_000]);
      expect(failed.ledger_note).toBe(
        'Bút toán ghi lúc quyết định hoàn; refund thất bại không đảo bút toán, Admin cần làm lại hoặc xử lý tay.',
      );

      expect((await post(`/billing/refunds/${id}/redo`)).status).toBe(200);
      expect(await actions(id)).toEqual({ confirm: true, fail: true, redo: false });
      expect(
        (await post(`/billing/refunds/${id}/confirm`, { gateway_refund_no: 'RF-T233B-42' })).status,
      ).toBe(200);
      const done = (await get(`/billing/refunds/${id}`)).body;
      expect(done.actions).toEqual({ confirm: false, fail: false, redo: false });
      expect(done.ledger_note).toBeNull();
      expect(done.status_events.map((e: any) => [e.from_status, e.to_status])).toEqual([
        [null, 'requested'],
        ['requested', 'failed'],
        ['failed', 'requested'],
        ['requested', 'done'],
      ]);
      // Không có hoá đơn gốc → không có hoá đơn điều chỉnh.
      expect(done.invoice_adjustment).toBeNull();

      // R2 (fixture): late_payment done — tiền chưa vào ví.
      const late = (await get(`/billing/refunds/${r['R2']}`)).body;
      expect(late.refund.kind).toBe('late_payment');
      expect(late.ledger_scope).toBe('none');
      expect(late.ledger_entries).toEqual([]);
      expect(late.ledger_note).toBe('Khoản trả trễ không vào ví, không có bút toán');
    });

    it('T233-43 404 không có / id sai dạng, 400 có query, 401, 403', async () => {
      expect((await get('/billing/refunds/987654321')).status).toBe(404);
      expect((await get('/billing/refunds/abc')).status).toBe(404);
      expect((await get('/billing/refunds/0')).status).toBe(404);
      expect((await get(`/billing/refunds/${r['R1']}?x=1`)).status).toBe(400);
      expect((await get(`/billing/refunds/${r['R1']}`, '')).status).toBe(401);
      expect((await get(`/billing/refunds/${r['R1']}`, h.staffToken)).status).toBe(403);
      // Route hành động cũ vẫn đi đúng chỗ.
      expect(
        (await h.call('POST', `/admin/v1/billing/refunds/${r['R1']}/redo`, h.adminToken)).status,
      ).toBe(409);
    });
  });

  describe('lọc sổ cái tài xế (T233b)', () => {
    let d: { id: string; access: string; account: number };
    let e: { id: string; access: string; account: number };
    /** Một dòng sổ qua `CreditLedgerService.post`, rồi đặt `created_at` (fixture) để thử biên ngày VN. */
    async function entry(
      who: { account: number },
      at: string,
      type: 'top_up' | 'adjustment',
      amount: number,
    ) {
      let ref: Record<string, unknown> = { adjustmentReason: 'manual' };
      if (type === 'top_up') {
        const id = await topUp(`L${Object.keys(t).length}`, who.account, {
          at,
          status: 'credited',
          amount,
          txn: String(7_500 + Object.keys(t).length),
        });
        ref = { topUpId: Number(id) };
      }
      const row = await h.ledger.post(db.$client, who.account, type, amount, ref as never);
      await q('UPDATE credit_transactions SET created_at = $2 WHERE id = $1', [row.id, at]);
    }
    const amounts = (body: any) => body.items.map((x: any) => x.amount_vnd);

    beforeAll(async () => {
      for (const key of ['d', 'e'] as const) {
        const x = await h.registerDriver();
        const { creditAccountId } = await h.ledger.ensureAccounts(Number(x.id));
        if (key === 'd') d = { ...x, account: creditAccountId };
        else e = { ...x, account: creditAccountId };
      }
      // d: 23:59 ngày 09/10 VN, 00:00 ngày 10/10 VN, chiều 10/10 VN; e: một dòng ngày 10/10.
      await entry(d, '2026-10-09T16:59:00Z', 'top_up', 100_000);
      await entry(d, '2026-10-09T17:00:00Z', 'top_up', 50_000);
      await entry(d, '2026-10-10T08:00:00Z', 'adjustment', -20_000);
      await entry(e, '2026-10-10T03:00:00Z', 'top_up', 70_000);
    });

    /** Cùng bộ ca cho hai route dùng chung `creditTransactions`. */
    const cases = (call: (qs: string) => Promise<{ status: number; body: any }>) => async () => {
      expect(amounts((await call('')).body)).toEqual([-20_000, 50_000, 100_000]);
      expect(amounts((await call('?from=2026-10-10&to=2026-10-10')).body)).toEqual([
        -20_000, 50_000,
      ]);
      expect(amounts((await call('?to=2026-10-09')).body)).toEqual([100_000]);
      expect(amounts((await call('?transaction_type=top_up&from=2026-10-10')).body)).toEqual([
        50_000,
      ]);
      expect((await call('?transaction_type=refund')).body).toMatchObject({ items: [], total: 0 });
      // Nhánh đếm khi trang rỗng cũng áp bộ lọc.
      const page2 = (await call('?from=2026-10-10&page=2&page_size=1')).body;
      expect(page2).toMatchObject({ total: 2, page: 2, page_size: 1 });
      expect(amounts(page2)).toEqual([50_000]);
      expect((await call('?from=2026-10-10&page=9&page_size=1')).body).toMatchObject({
        items: [],
        total: 2,
      });
      for (const [qs, code] of [
        ['?transaction_type=manual', 'invalid_input'],
        ['?transaction_type=top_up&transaction_type=refund', 'invalid_input'],
        ['?from=2026-13-01', 'invalid_input'],
        ['?to=10-10-2026', 'invalid_input'],
        ['?from=2026-10-11&to=2026-10-10', 'invalid_period'],
        ['?from=2025-10-01&to=2026-10-10', 'invalid_period'],
        ['?driver_id=1', 'invalid_input'],
      ] as const) {
        const res = await call(qs);
        expect([qs, res.status, res.body.error]).toEqual([qs, 400, code]);
      }
    };

    it(
      'T233-44 Driver API GET /credit/transactions: lọc loại / ngày VN (biên 00:00), không lẫn tài xế khác, 400',
      cases((qs) => h.driverCall(`/credit/transactions${qs}`, d.access)),
    );

    it(
      'T233-45 Admin GET /users/{id}/credit-transactions: lọc giống hệt Driver API',
      cases((qs) => get(`/users/${d.id}/credit-transactions${qs}`)),
    );

    it('T233-45b không truyền bộ lọc → như cũ; view khác vẫn không nhận khoá lọc', async () => {
      expect(amounts((await h.driverCall('/credit/transactions', e.access)).body)).toEqual([
        70_000,
      ]);
      expect((await get(`/users/${d.id}/top-ups?transaction_type=top_up`)).status).toBe(400);
      expect((await get(`/users/${d.id}/refunds?from=2026-10-10`)).status).toBe(400);
    });

    it('T233-46 GET /billing/ledger?driver_id=: chỉ dòng của tài xế đó, kết hợp loại / ngày; id sai 400, không có → rỗng', async () => {
      const all = (await get(`/billing/ledger?driver_id=${d.id}`)).body;
      expect(amounts(all)).toEqual([-20_000, 50_000, 100_000]);
      expect(all.items.every((x: any) => x.driver.driver_id === d.id)).toBe(true);
      expect(
        amounts(
          (await get(`/billing/ledger?driver_id=${d.id}&transaction_type=top_up&from=2026-10-10`))
            .body,
        ),
      ).toEqual([50_000]);
      expect(amounts((await get(`/billing/ledger?driver_id=${e.id}&to=2026-10-10`)).body)).toEqual([
        70_000,
      ]);
      expect((await get('/billing/ledger?driver_id=987654321')).body).toMatchObject({
        items: [],
        total: 0,
      });
      for (const qs of ['driver_id=abc', 'driver_id=0', `driver_id=${d.id}&driver_id=${e.id}`])
        expect((await get(`/billing/ledger?${qs}`)).status).toBe(400);
    });
  });
});
