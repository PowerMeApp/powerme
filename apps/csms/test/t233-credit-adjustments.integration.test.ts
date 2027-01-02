/**
 * T233 (A1) — Admin điều chỉnh credit thủ công, duyệt 4 mắt khi vượt ngưỡng, qua HTTP thật
 * (ConsoleServer → operator-api → CreditAdjustmentService) + Postgres.
 * Ngưỡng, duyệt / từ chối (kể cả song song), Idempotency-Key, quy tắc tiền (ví âm, ví closed, chưa
 * có ví), mã lỗi route (400 / 401 / 403 / 404 / 409), app tài xế chỉ thấy `adjustment_reason`.
 * Sau mỗi ca: bất biến `balance_vnd = Σ amount_vnd` của mọi ví.
 * Cần DATABASE_URL.
 */
import { Logger } from '@nestjs/common';
import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const NOTE = 'Bồi thường phiên lỗi trụ ngày 03/12';

describeDb('T233 điều chỉnh credit thủ công: /admin/v1/…credit-adjustments', () => {
  let db: Db;
  let h: AdminConsole;
  let seq = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];
  const key = () => `t233-key-${++seq}-${Date.now()}`;
  const create = (
    driverId: string,
    body: Record<string, unknown>,
    k: string | null = key(),
    token = h.adminToken,
  ) =>
    h.call(
      'POST',
      `/admin/v1/users/${driverId}/credit-adjustments`,
      token,
      body,
      k === null ? {} : { 'Idempotency-Key': k },
    );
  const approve = (id: string, token = h.admin2Token) =>
    h.call('POST', `/admin/v1/credit-adjustments/${id}/approve`, token);
  const reject = (id: string, body: unknown, token = h.admin2Token) =>
    h.call('POST', `/admin/v1/credit-adjustments/${id}/reject`, token, body);
  const ledgerRows = async (driverId: string) =>
    q(
      `SELECT c.amount_vnd::int AS amount, c.adjustment_reason::text AS reason,
         c.created_by_user_id, c.note, c.idempotency_key
       FROM credit_transactions c JOIN credit_accounts a ON a.id = c.credit_account_id
       WHERE a.driver_id = $1 ORDER BY c.entry_no`,
      [driverId],
    );
  const account = async (driverId: string) =>
    (
      await q(
        'SELECT id, balance_vnd::int AS balance, status::text AS status FROM credit_accounts WHERE driver_id = $1',
        [driverId],
      )
    )[0] as { id: string; balance: number; status: string } | undefined;
  /** Tài xế có ví với số dư `balance` (dòng `adjustment` manual, như dữ liệu cũ). */
  const driverWith = async (balance: number) => {
    const d = await h.registerDriver();
    const { creditAccountId } = await h.ledger.ensureAccounts(Number(d.id));
    if (balance !== 0)
      await h.ledger.post(db.$client, creditAccountId, 'adjustment', balance, {
        adjustmentReason: 'manual',
      });
    return d;
  };
  const closeWallet = (driverId: string) =>
    q(
      `UPDATE credit_accounts SET status = 'closed', closed_at = now(), updated_at = now()
       WHERE driver_id = $1`,
      [driverId],
    );

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't233a', { creditAdjustmentThresholdVnd: 500_000 });
  });
  afterEach(async () => {
    // Bất biến sổ cái sau mỗi ca.
    expect(
      await q(
        `SELECT a.id FROM credit_accounts a
         WHERE a.balance_vnd <> COALESCE((SELECT sum(amount_vnd) FROM credit_transactions c
                                          WHERE c.credit_account_id = a.id), 0)`,
      ),
    ).toEqual([]);
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
  });

  it('TC-F23-02 T233-01 đúng ngưỡng 500.000 → 201 ghi ngay: một dòng adjustment manual, số dư đổi', async () => {
    const d = await driverWith(100_000);
    const r = await create(d.id, { amount_vnd: 500_000, reason_code: 'compensation', note: NOTE });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      driver: { id: d.id },
      amount_vnd: 500_000,
      reason_code: 'compensation',
      note: NOTE,
      status: 'applied',
      created_by: { id: h.adminId },
      decided_by: null,
      balance_after_vnd: 600_000,
    });
    expect(r.body.credit_transaction_id).toEqual(expect.any(String));
    const rows = await ledgerRows(d.id);
    expect(rows.slice(1)).toEqual([
      {
        amount: 500_000,
        reason: 'manual',
        created_by_user_id: null,
        note: null,
        idempotency_key: null,
      },
    ]);
    expect((await account(d.id))!.balance).toBe(600_000);
  });

  it('TC-F23-02 T233-02 500.001 và -500.001 → 202 chờ duyệt, sổ không đổi', async () => {
    const d = await driverWith(1_000_000);
    for (const amount of [500_001, -500_001]) {
      const r = await create(d.id, { amount_vnd: amount, reason_code: 'correction', note: NOTE });
      expect(r.status).toBe(202);
      expect(r.body).toMatchObject({
        status: 'pending_approval',
        credit_transaction_id: null,
        balance_after_vnd: null,
      });
    }
    expect(await ledgerRows(d.id)).toHaveLength(1);
    expect((await account(d.id))!.balance).toBe(1_000_000);
  });

  it('T233-03 Admin khác duyệt → applied, một dòng sổ, decided_by = người duyệt', async () => {
    const d = await driverWith(0);
    const c = await create(d.id, { amount_vnd: 700_000, reason_code: 'cs_promotion', note: NOTE });
    expect(c.status).toBe(202);
    const r = await approve(c.body.id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      status: 'applied',
      decided_by: { id: h.admin2Id },
      balance_after_vnd: 700_000,
    });
    expect((await ledgerRows(d.id)).map((x) => [x.amount, x.reason])).toEqual([
      [700_000, 'manual'],
    ]);
  });

  it('TC-F23-03 T233-04 người tạo tự duyệt → 409 self_approval_forbidden, không ghi', async () => {
    const d = await driverWith(0);
    const c = await create(d.id, { amount_vnd: 600_000, reason_code: 'other', note: NOTE });
    const r = await approve(c.body.id, h.adminToken);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('self_approval_forbidden');
    expect(await ledgerRows(d.id)).toEqual([]);
    expect(
      (await q('SELECT status::text AS s FROM credit_adjustments WHERE id=$1', [c.body.id]))[0].s,
    ).toBe('pending_approval');
  });

  it('T233-05 duyệt lại yêu cầu đã applied → 409 invalid_transition, không thêm dòng', async () => {
    const d = await driverWith(0);
    const c = await create(d.id, { amount_vnd: 600_000, reason_code: 'other', note: NOTE });
    expect((await approve(c.body.id)).status).toBe(200);
    const again = await approve(c.body.id, h.admin3Token);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'invalid_transition', from: 'applied' });
    expect(await ledgerRows(d.id)).toHaveLength(1);
  });

  it('T233-06 từ chối thiếu ghi chú → 400; từ chối rồi duyệt → 409; từ chối lại → 409', async () => {
    const d = await driverWith(0);
    const c = await create(d.id, { amount_vnd: 900_000, reason_code: 'other', note: NOTE });
    for (const body of [{}, { note: '   ' }, { note: 5 }, { note: 'ok', extra: 1 }])
      expect((await reject(c.body.id, body)).status).toBe(400);
    const r = await reject(c.body.id, { note: 'Không đủ căn cứ' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      status: 'rejected',
      decided_by: { id: h.admin2Id },
      decision_note: 'Không đủ căn cứ',
      credit_transaction_id: null,
    });
    const a = await approve(c.body.id, h.admin3Token);
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ error: 'invalid_transition', from: 'rejected' });
    expect((await reject(c.body.id, { note: 'lần hai' })).status).toBe(409);
    expect(await ledgerRows(d.id)).toEqual([]);
  });

  it('T233-07 người tạo tự từ chối (= huỷ) → rejected, decided_by = created_by, CHECK cho qua', async () => {
    const d = await driverWith(0);
    const c = await create(d.id, { amount_vnd: -800_000, reason_code: 'correction', note: NOTE });
    const r = await reject(c.body.id, { note: 'Nhập nhầm số tiền' }, h.adminToken);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'rejected', decided_by: { id: h.adminId } });
    expect(
      await q(
        'SELECT decided_by::text AS d, created_by::text AS c FROM credit_adjustments WHERE id=$1',
        [c.body.id],
      ),
    ).toEqual([{ d: h.adminId, c: h.adminId }]);
  });

  it('T233-08 hai Admin duyệt song song cùng một yêu cầu → đúng một dòng sổ, request kia 409', async () => {
    const d = await driverWith(0);
    const c = await create(d.id, { amount_vnd: 650_000, reason_code: 'compensation', note: NOTE });
    const [a, b] = await Promise.all([
      approve(c.body.id, h.admin2Token),
      approve(c.body.id, h.admin3Token),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((x) => x.status === 409)!.body).toMatchObject({
      error: 'invalid_transition',
      from: 'applied',
    });
    expect(await ledgerRows(d.id)).toHaveLength(1);
    expect((await account(d.id))!.balance).toBe(650_000);
  });

  it('T233-09 cùng key + cùng body → kết quả cũ cùng mã (201 / 202), không thêm dòng', async () => {
    const d = await driverWith(0);
    const k1 = key();
    const body1 = { amount_vnd: 100_000, reason_code: 'compensation', note: NOTE };
    const first = await create(d.id, body1, k1);
    const again = await create(d.id, body1, k1);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body).toEqual(first.body);
    const k2 = key();
    const body2 = { amount_vnd: 900_000, reason_code: 'compensation', note: NOTE };
    const p1 = await create(d.id, body2, k2);
    // Đã duyệt sau đó: gửi lại vẫn 202 (đường tạo cũ), trả trạng thái hiện tại.
    expect((await approve(p1.body.id)).status).toBe(200);
    const p2 = await create(d.id, body2, k2);
    expect([p1.status, p2.status]).toEqual([202, 202]);
    expect(p2.body).toMatchObject({ id: p1.body.id, status: 'applied' });
    expect(await ledgerRows(d.id)).toHaveLength(2);
    expect(
      await q('SELECT count(*)::int AS n FROM credit_adjustments WHERE user_id=$1', [d.id]),
    ).toEqual([{ n: 2 }]);
  });

  it('T233-10 cùng key khác body (số tiền / lý do / ghi chú / tài xế) → 409 idempotency_conflict', async () => {
    const d = await driverWith(0);
    const other = await driverWith(0);
    const k = key();
    const body = { amount_vnd: 50_000, reason_code: 'other', note: NOTE };
    expect((await create(d.id, body, k)).status).toBe(201);
    for (const [who, b] of [
      [d.id, { ...body, amount_vnd: 50_001 }],
      [d.id, { ...body, reason_code: 'correction' }],
      [d.id, { ...body, note: `${NOTE} (sửa)` }],
      [other.id, body],
    ] as const) {
      const r = await create(who, b, k);
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('idempotency_conflict');
    }
    expect(await ledgerRows(d.id)).toHaveLength(1);
    expect(await ledgerRows(other.id)).toEqual([]);
  });

  it('T233-11 hai request song song cùng key → một dòng, hai phản hồi giống nhau', async () => {
    const d = await driverWith(0);
    const k = key();
    const body = { amount_vnd: 30_000, reason_code: 'compensation', note: NOTE };
    const [a, b] = await Promise.all([create(d.id, body, k), create(d.id, body, k)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await ledgerRows(d.id)).toHaveLength(1);
  });

  it('T233-12 trừ làm âm ví active → in_shortfall', async () => {
    const d = await driverWith(100_000);
    const r = await create(d.id, { amount_vnd: -300_000, reason_code: 'correction', note: NOTE });
    expect(r.status).toBe(201);
    expect(r.body.balance_after_vnd).toBe(-200_000);
    expect(await account(d.id)).toMatchObject({ balance: -200_000, status: 'in_shortfall' });
  });

  it('T233-13 ví closed: cộng → 409 account_closed, trừ quá số dư → 409, kiểm lại lúc duyệt', async () => {
    const d = await driverWith(700_000);
    await closeWallet(d.id);
    const plus = await create(d.id, { amount_vnd: 10_000, reason_code: 'other', note: NOTE });
    expect(plus).toMatchObject({ status: 409, body: { error: 'account_closed' } });
    const plusBig = await create(d.id, { amount_vnd: 600_000, reason_code: 'other', note: NOTE });
    expect(plusBig).toMatchObject({ status: 409, body: { error: 'account_closed' } });
    const over = await create(d.id, { amount_vnd: -800_000, reason_code: 'other', note: NOTE });
    expect(over).toMatchObject({ status: 409, body: { error: 'closed_account_overdraw' } });
    // Chờ duyệt khi số dư còn đủ; số dư giảm trước lúc duyệt → 409 lúc duyệt, giữ pending.
    const pending = await create(d.id, { amount_vnd: -600_000, reason_code: 'other', note: NOTE });
    expect(pending.status).toBe(202);
    expect(
      (await create(d.id, { amount_vnd: -200_000, reason_code: 'other', note: NOTE })).status,
    ).toBe(201);
    const late = await approve(pending.body.id);
    expect(late).toMatchObject({ status: 409, body: { error: 'closed_account_overdraw' } });
    expect(
      (
        await q('SELECT status::text AS s FROM credit_adjustments WHERE id=$1', [pending.body.id])
      )[0].s,
    ).toBe('pending_approval');
    expect(await account(d.id)).toMatchObject({ balance: 500_000, status: 'closed' });
    expect(
      await q('SELECT count(*)::int AS n FROM credit_adjustments WHERE user_id=$1', [d.id]),
    ).toEqual([{ n: 2 }]);
  });

  it('T233-14 tài xế chưa có ví → tạo ví rồi ghi sổ', async () => {
    const d = await h.registerDriver();
    expect(await account(d.id)).toBeUndefined();
    const r = await create(d.id, { amount_vnd: 20_000, reason_code: 'cs_promotion', note: NOTE });
    expect(r.status).toBe(201);
    expect(await account(d.id)).toMatchObject({ balance: 20_000, status: 'active' });
  });

  it('T233-15 {id} không có / là staff / là admin → 404, không tạo gì', async () => {
    for (const id of ['987654321', h.staffId, h.adminId]) {
      const r = await create(id, { amount_vnd: 10_000, reason_code: 'other', note: NOTE });
      expect(r).toMatchObject({ status: 404, body: { error: 'not_found' } });
    }
    expect((await approve('987654321')).status).toBe(404);
    expect((await reject('987654321', { note: 'x' })).status).toBe(404);
    expect((await create('abc', { amount_vnd: 1, reason_code: 'other', note: NOTE })).status).toBe(
      404,
    );
  });

  it('T233-16 POST tạo: 400 body / Idempotency-Key sai; 401; 403 staff', async () => {
    const d = await driverWith(0);
    const ok = { amount_vnd: 10_000, reason_code: 'other', note: NOTE };
    for (const body of [
      { ...ok, amount_vnd: 0 },
      { ...ok, amount_vnd: 1.5 },
      { ...ok, amount_vnd: '10000' },
      { ...ok, amount_vnd: 1_000_000_001 },
      { ...ok, reason_code: 'manual' },
      { ...ok, note: 'ngắn' },
      { ...ok, note: 'x'.repeat(501) },
      { amount_vnd: 10_000, reason_code: 'other' },
      { ...ok, extra: true },
    ]) {
      const r = await create(d.id, body);
      expect([r.status, r.body.error]).toEqual([400, 'invalid_input']);
    }
    for (const k of [null, 'short', 'has spaces 123', 'x'.repeat(65)]) {
      const r = await create(d.id, ok, k);
      expect([r.status, r.body.error]).toEqual([400, 'invalid_idempotency_key']);
    }
    expect((await create(d.id, ok, key(), '')).status).toBe(401);
    expect((await create(d.id, ok, key(), h.staffToken)).status).toBe(403);
    expect((await approve('1', '')).status).toBe(401);
    expect((await approve('1', h.staffToken)).status).toBe(403);
    expect((await reject('1', { note: 'x' }, h.staffToken)).status).toBe(403);
    expect(await ledgerRows(d.id)).toEqual([]);
  });

  it('T233-17 GET danh sách: lọc status, phân trang, mới nhất trước; 400 / 401 / 403', async () => {
    const d = await driverWith(0);
    const ids: string[] = [];
    for (const amount of [510_000, 520_000, 530_000])
      ids.push(
        (await create(d.id, { amount_vnd: amount, reason_code: 'other', note: NOTE })).body.id,
      );
    const page = await h.call(
      'GET',
      '/admin/v1/credit-adjustments?status=pending_approval&page_size=2',
      h.adminToken,
    );
    expect(page.status).toBe(200);
    expect(page.body.page_size).toBe(2);
    expect(page.body.total).toBeGreaterThanOrEqual(3);
    expect(page.body.items.map((x: any) => x.status)).toEqual([
      'pending_approval',
      'pending_approval',
    ]);
    expect(page.body.items[0].id).toBe(ids[2]);
    expect(page.body.items[0]).toMatchObject({
      driver: { id: d.id, full_name: expect.any(String), email: expect.any(String) },
      created_by: { id: h.adminId, email: expect.any(String) },
    });
    const all = await h.call('GET', '/admin/v1/credit-adjustments', h.adminToken);
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThan(page.body.total);
    for (const qs of [
      'status=done',
      'page=0',
      'page_size=101',
      'x=1',
      'status=applied&status=rejected',
    ])
      expect((await h.call('GET', `/admin/v1/credit-adjustments?${qs}`, h.adminToken)).status).toBe(
        400,
      );
    expect((await h.call('GET', '/admin/v1/credit-adjustments')).status).toBe(401);
    expect((await h.call('GET', '/admin/v1/credit-adjustments', h.staffToken)).status).toBe(403);
  });

  it('T233-18 app tài xế: dòng điều chỉnh có adjustment_reason = manual, không có lý do / ghi chú nội bộ', async () => {
    const d = await h.registerDriver();
    expect(
      (await create(d.id, { amount_vnd: 15_000, reason_code: 'compensation', note: NOTE })).status,
    ).toBe(201);
    const r = await h.driverCall('/credit/transactions', d.access);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({
      transaction_type: 'adjustment',
      adjustment_reason: 'manual',
    });
    expect(JSON.stringify(r.body)).not.toMatch(/compensation|reason_code|Bồi thường/);
  });

  it('T233-19 trang khách hàng T228: dòng điều chỉnh manual hiện ghi chú và người tạo', async () => {
    const d = await driverWith(0);
    await create(d.id, { amount_vnd: 25_000, reason_code: 'compensation', note: NOTE });
    const r = await h.call('GET', `/admin/v1/users/${d.id}/refunds`, h.adminToken);
    expect(r.status).toBe(200);
    expect(r.body.items.find((x: any) => x.amount_vnd === 25_000)).toMatchObject({
      type: 'adjustment',
      reason: 'manual',
      note: NOTE,
      created_by: h.adminId,
    });
  });
});
