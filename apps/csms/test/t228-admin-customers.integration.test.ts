/**
 * T228 (A5) — route trang khách hàng của Admin qua HTTP thật (ConsoleServer → operator-api) +
 * Postgres. Mỗi route: 200 (đúng dữ liệu, phân trang, mới nhất trước), 400 query sai, 401 không token,
 * 403 token operator_staff, 404 id không có và id là staff (trừ status-events: mọi role).
 * `loyalty` đi qua đúng đường production: `LoyaltyService` → ConsoleServer → AdminBillingDeps.
 * Cần DATABASE_URL.
 */
import { Logger } from '@nestjs/common';
import { createDb, type Db } from '../src/db/db.module.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const VIEWS = [
  'credit-transactions',
  'top-ups',
  'refunds',
  'loyalty',
  'rfid-cards',
  'vehicles',
  'status-events',
] as const;

describeDb('T228 trang khách hàng: GET /admin/v1/users/{id}/…', () => {
  let db: Db;
  let h: AdminConsole;
  let driver: { id: string; access: string; account: number };
  const topUps: string[] = [];
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];
  const get = (path: string, token?: string) => h.call('GET', path, token ?? h.adminToken);
  const path = (view: string, id = driver.id) => `/admin/v1/users/${id}/${view}`;

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't228c');
    const d = await h.registerDriver();
    const { creditAccountId, loyaltyAccountId } = await h.ledger.ensureAccounts(Number(d.id));
    driver = { ...d, account: creditAccountId };
    // Ba top-up đã cộng (cách nhau một phút), cái giữa có hoá đơn và một refund.
    for (let i = 1; i <= 3; i++) {
      const id = (
        await q(
          `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
             status, gateway_transaction_no, idempotency_key, expires_at, created_at, completed_at)
           VALUES ($1, $2, $3, $3, 'credited', $4, $5, now() + interval '15 minutes',
             now() - make_interval(mins => $6), now() - make_interval(mins => $6))
           RETURNING id::text AS id`,
          [`T228C${i}`, creditAccountId, i * 100_000, String(63_000_000 + i), `t228c-${i}`, 10 - i],
        )
      )[0].id as string;
      topUps.push(id);
      await h.ledger.post(db.$client, creditAccountId, 'top_up', i * 100_000, {
        topUpId: Number(id),
      });
    }
    await q(
      `INSERT INTO e_invoices(top_up_id,amount_vnd,vat_rate,vat_amount_vnd,status,invoice_no,issued_at)
       VALUES($1,200000,8,14815,'issued','HD-0001',now())`,
      [topUps[1]],
    );
    await q(
      `INSERT INTO refunds(top_up_id,kind,amount_vnd,status,requested_by,created_at)
       VALUES($1,'top_up',200000,'requested',$2,now() - interval '30 seconds')`,
      [topUps[1], h.adminId],
    );
    // Một điều chỉnh credit (manual) mới nhất.
    await h.ledger.post(db.$client, creditAccountId, 'adjustment', -1_000, {
      adjustmentReason: 'manual',
    });
    // Điểm: một lô earn.
    await q(
      `INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,expires_at)
       VALUES($1,1,'earn',150,now() + interval '6 months')`,
      [loyaltyAccountId],
    );
    await q('UPDATE loyalty_accounts SET points_balance=150 WHERE id=$1', [loyaltyAccountId]);
    await q(
      `INSERT INTO rfid_cards(card_identifier,card_kind,driver_id,status)
       VALUES('T228C-A','online',$1,'active'),('T228C-B','online',$1,'blocked')`,
      [driver.id],
    );
    const model = (
      await q("INSERT INTO vehicle_models(brand,model_name) VALUES('VF','e34') RETURNING id")
    )[0].id;
    await q(
      `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number,removed_at)
       VALUES($1,$2,'51A11111',now()),($1,$2,'51A22222',NULL)`,
      [driver.id, model],
    );
    await h.call('POST', `/admin/v1/users/${driver.id}/lock`, h.adminToken, { note: 'Tra soát' });
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('T228-20 credit-transactions: sổ cái của tài xế, mới nhất trước, phân trang', async () => {
    const r = await get(`${path('credit-transactions')}?page_size=2`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 4, page: 1, page_size: 2 });
    expect(r.body.items.map((i: any) => [i.transaction_type, i.amount_vnd])).toEqual([
      ['adjustment', -1000],
      ['top_up', 300000],
    ]);
    const p2 = await get(`${path('credit-transactions')}?page=2&page_size=2`);
    expect(p2.body.items.map((i: any) => i.amount_vnd)).toEqual([200000, 100000]);
  });

  it('T228-21 top-ups: trạng thái, refund, hoá đơn; mới nhất trước', async () => {
    const r = await get(path('top-ups'));
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(3);
    expect(r.body.items.map((i: any) => i.top_up_id)).toEqual([...topUps].reverse());
    expect(r.body.items[1]).toMatchObject({
      top_up_id: topUps[1],
      status: 'credited',
      amount_vnd: 200000,
      refund_status: 'requested',
      invoice: { status: 'issued', invoice_no: 'HD-0001' },
    });
    expect(r.body.items[0].invoice).toBeNull();
    const p2 = await get(`${path('top-ups')}?page=2&page_size=2`);
    expect([p2.body.total, p2.body.items.length]).toEqual([3, 1]);
  });

  it('T228-22 refunds: refund và điều chỉnh credit trong một danh sách (UNION ALL), có type', async () => {
    const r = await get(path('refunds'));
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    expect(r.body.items.map((i: any) => [i.type, i.reason, i.amount_vnd, i.status])).toEqual([
      ['adjustment', 'manual', -1000, null],
      ['refund', 'top_up', 200000, 'requested'],
    ]);
    const p2 = await get(`${path('refunds')}?page=2&page_size=1`);
    expect([p2.body.total, p2.body.items[0].type]).toEqual([2, 'refund']);
  });

  it('T228-23 loyalty: tóm tắt điểm + lịch sử (LoyaltyService truyền qua ConsoleServer)', async () => {
    const r = await get(path('loyalty'));
    expect(r.status).toBe(200);
    expect(r.body.summary).toMatchObject({ status: 'active', points_available: 150 });
    expect(r.body).toMatchObject({ total: 1, page: 1, page_size: 50 });
    expect(r.body.items[0]).toMatchObject({ transaction_type: 'earn', points: 150 });
  });

  it('T228-24 rfid-cards: thẻ của tài xế (mọi trạng thái)', async () => {
    const r = await get(path('rfid-cards'));
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    // T236: thẻ đã gán tài xế chỉ còn 4 ký tự cuối.
    expect(r.body.items.map((c: any) => [c.card_identifier, c.status])).toEqual([
      ['***8C-B', 'blocked'],
      ['***8C-A', 'active'],
    ]);
  });

  it('T228-25 vehicles: gồm cả xe đã gỡ, có cờ và thời điểm gỡ', async () => {
    const r = await get(path('vehicles'));
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    // T236: biển số che, còn 3 ký tự cuối.
    expect(r.body.items.map((v: any) => [v.plate_number, v.removed])).toEqual([
      ['***222', false],
      ['***111', true],
    ]);
    expect(r.body.items[1].removed_at).toEqual(expect.any(String));
    expect(r.body.items[0].removed_at).toBeNull();
  });

  it('T228-26 status-events: lịch sử khoá của tài xế; của staff cũng xem được (mọi role)', async () => {
    const r = await get(path('status-events'));
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([
      expect.objectContaining({
        event: 'lock',
        from_status: 'active',
        to_status: 'suspended',
        reason: 'Tra soát',
        actor: { id: h.adminId, email: 'admin@t228c.test', full_name: 'Admin T228' },
      }),
    ]);
    const staff = await get(path('status-events', h.staffId));
    expect([staff.status, staff.body.total]).toEqual([200, 0]);
  });

  it.each(VIEWS)('T228-27 %s: 400 query sai, 401, 403 operator_staff', async (view) => {
    for (const bad of ['?x=1', '?page=0', '?page_size=101', '?page=1&page=2', '?page=a'])
      expect((await get(path(view) + bad)).status).toBe(400);
    expect((await h.call('GET', path(view))).status).toBe(401);
    expect((await get(path(view), h.staffToken)).status).toBe(403);
    expect((await h.call('POST', path(view), h.adminToken, {})).status).toBe(405);
  });

  it.each(VIEWS)(
    'T228-28 %s: 404 id không có; id là staff → 404 (trừ status-events)',
    async (view) => {
      expect((await get(path(view, '999999'))).status).toBe(404);
      expect((await get(path(view, h.staffId))).status).toBe(view === 'status-events' ? 200 : 404);
    },
  );
});
