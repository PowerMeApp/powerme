/**
 * T228 — state machine tài khoản qua HTTP thật (ConsoleServer → operator-api) + Postgres:
 *   POST /api/admin/v1/users/{id}/lock | unlock | close   body {note}
 *   POST /api/admin/v1/billing/account-closures/{id}/resolve   body {note}
 *   PATCH /api/admin/v1/users/{id} (tài xế → 403 driver_profile_self_only)
 *   GET  /api/admin/v1/users?role=staff_all, GET /billing/exceptions, GET /summary
 * Mỗi chuyển hợp lệ ghi đúng một dòng `user_status_events` (from, to, actor, reason); mỗi chuyển cấm
 * trả 409 và không ghi gì. self_close (tài xế tự đóng, T162): `account-closure.integration.test.ts`.
 * Đồng thời (T228-20…22): một transaction "cổng" giữ khoá dòng (`credit_accounts` hoặc `users`) để hai
 * request chắc chắn chồng nhau, thứ tự vào hàng chờ khoá do test ép (`waitForLockWaiters`), không dựa
 * vào may rủi thời gian. T228-23 (Admin đóng ‖ quyết toán phiên cuối) không dựng: xem khối `đồng thời`.
 * Phiên đang chạy khi bị khoá: `wf01-driver-charging.integration.test.ts`. Cần DATABASE_URL.
 */
import { Logger } from '@nestjs/common';
import { AccountClosureService } from '../src/billing/account-closure.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { RefundService } from '../src/billing/refund.service.js';
import {
  AccountTransitionRejected,
  transitionAccount,
} from '../src/users/account-state-machine.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { chargeTransaction } from '../src/sessions/charge-sql.js';
import { startAdminConsole, type AdminConsole } from './helpers/admin-console.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const U = '/admin/v1/users';

describeDb('T228 state machine tài khoản, Admin đóng tài khoản', () => {
  let db: Db;
  let h: AdminConsole;
  let seq = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];
  const events = (userId: string) =>
    q(
      `SELECT event::text, from_status::text, to_status::text, actor_user_id::text AS actor, reason
       FROM user_status_events WHERE user_id=$1 ORDER BY id`,
      [userId],
    );
  const status = async (userId: string) =>
    (await q('SELECT account_status::text AS s FROM users WHERE id=$1', [userId]))[0].s as string;
  const lock = (id: string, note = 'Vi phạm điều khoản') =>
    h.call('POST', `${U}/${id}/lock`, h.adminToken, { note });
  const unlock = (id: string, note = 'Đã xác minh') =>
    h.call('POST', `${U}/${id}/unlock`, h.adminToken, { note });
  const close = (id: string, note = 'Khách yêu cầu đóng qua tổng đài') =>
    h.call('POST', `${U}/${id}/close`, h.adminToken, { note });

  /** Tài xế đăng ký qua app, có ví với `balance` (một top-up đã cộng nếu > 0). */
  async function driver(balance = 0) {
    const d = await h.registerDriver();
    const { creditAccountId } = await h.ledger.ensureAccounts(Number(d.id));
    if (balance > 0) {
      seq += 1;
      const topUp = (
        await q(
          `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
             status, gateway_transaction_no, idempotency_key, expires_at, completed_at)
           VALUES ($1, $2, $3, $3, 'credited', $4, $5, now() + interval '15 minutes', now())
           RETURNING id`,
          [`T228REF${seq}`, creditAccountId, balance, String(62_000_000 + seq), `t228-${seq}`],
        )
      )[0].id;
      await h.ledger.post(db.$client, creditAccountId, 'top_up', balance, {
        topUpId: Number(topUp),
      });
    }
    return { ...d, account: creditAccountId };
  }
  async function card(driverId: string) {
    seq += 1;
    return (
      await q(
        `INSERT INTO rfid_cards(card_identifier,card_kind,driver_id,status)
         VALUES($1,'online',$2,'active') RETURNING id::text AS id`,
        [`T228CARD${seq}`, driverId],
      )
    )[0].id as string;
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    h = await startAdminConsole(db, 't228s');
  });
  afterAll(async () => {
    await h?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  describe('định danh tài khoản bigint', () => {
    const nearby = '9007199254740992';
    const exact = '9007199254740993';
    const tooLarge = '9223372036854775808';

    beforeAll(async () => {
      await q(
        `INSERT INTO users(id,email,full_name,role,account_status) OVERRIDING SYSTEM VALUE
         VALUES($1,'nearby-t228@example.test','Nearby','driver','suspended'),
               ($2,'exact-t228@example.test','Exact','driver','suspended')`,
        [nearby, exact],
      );
      await q(
        `INSERT INTO drivers(user_id,consent_version,consent_given_at)
         VALUES($1,'v1',now()),($2,'v1',now())`,
        [nearby, exact],
      );
      await q(
        `INSERT INTO loyalty_accounts (id,driver_id,points_balance) OVERRIDING SYSTEM VALUE
         VALUES($1,$1,40),($2,$2,90)`,
        [nearby, exact],
      );
      await q(
        `INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,expires_at)
         VALUES($1,1,'earn',40,now()+interval '1 month'),($2,1,'earn',90,now()+interval '1 month')`,
        [nearby, exact],
      );
    });

    it('đọc đúng sổ điểm của ID ngoài miền số nguyên an toàn JavaScript', async () => {
      const result = await h.call('GET', `${U}/${exact}/loyalty`, h.adminToken);
      expect(result.status).toBe(200);
      expect(result.body.summary.points_available).toBe(90);
      expect(result.body.items).toMatchObject([{ points: 90 }]);
    });

    it('đóng đúng tài khoản và chỉ khóa thẻ của tài khoản đó', async () => {
      const nearbyCard = await card(nearby);
      const exactCard = await card(exact);
      expect((await close(exact)).status).toBe(200);
      expect(await status(exact)).toBe('closed');
      expect(await status(nearby)).toBe('suspended');
      expect(
        await q('SELECT status FROM rfid_cards WHERE id IN ($1,$2) ORDER BY id', [
          nearbyCard,
          exactCard,
        ]),
      ).toEqual([{ status: 'active' }, { status: 'blocked' }]);
    });

    it('trả 404 khi ID vượt miền bigint PostgreSQL', async () => {
      expect((await h.call('GET', `${U}/${tooLarge}`, h.adminToken)).status).toBe(404);
      expect((await h.call('GET', `${U}/${tooLarge}/loyalty`, h.adminToken)).status).toBe(404);
      expect((await close(tooLarge)).status).toBe(404);
    });
  });

  describe('chuyển hợp lệ: mỗi chuyển một dòng lịch sử', () => {
    it('T228-01 lock active → suspended: 200, lịch sử có from / to / actor / reason = note', async () => {
      const d = await driver();
      const r = await lock(d.id, '  Gian lận thanh toán ');
      expect([r.status, r.body.account_status]).toEqual([200, 'suspended']);
      expect(await events(d.id)).toEqual([
        {
          event: 'lock',
          from_status: 'active',
          to_status: 'suspended',
          actor: h.adminId,
          reason: 'Gian lận thanh toán',
        },
      ]);
    });

    it('T228-02 unlock suspended → active: 200, dòng thứ hai trong lịch sử', async () => {
      const d = await driver();
      await lock(d.id);
      const r = await unlock(d.id, 'Khách đã bổ sung giấy tờ');
      expect([r.status, r.body.account_status]).toEqual([200, 'active']);
      expect((await events(d.id))[1]).toEqual({
        event: 'unlock',
        from_status: 'suspended',
        to_status: 'active',
        actor: h.adminId,
        reason: 'Khách đã bổ sung giấy tờ',
      });
    });

    it('T228-03 admin_close suspended → closed: 200, lịch sử, token cũ 401, thẻ blocked, số dư 0 không có review', async () => {
      const d = await driver();
      const c = await card(d.id);
      await lock(d.id);
      expect((await h.driverCall('/me', d.access)).status).toBe(403);
      const r = await close(d.id);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        user: { id: d.id, account_status: 'closed' },
        balance_vnd: 0,
        closure_review_id: null,
        cards_blocked: 1,
      });
      expect((await events(d.id))[1]).toEqual({
        event: 'admin_close',
        from_status: 'suspended',
        to_status: 'closed',
        actor: h.adminId,
        reason: 'Khách yêu cầu đóng qua tổng đài',
      });
      // token_version tăng → token cũ 401 (trước khi xét account_status).
      expect((await h.driverCall('/me', d.access)).status).toBe(401);
      expect((await q('SELECT status::text AS s FROM rfid_cards WHERE id=$1', [c]))[0].s).toBe(
        'blocked',
      );
      expect(await q('SELECT 1 FROM account_closure_reviews WHERE user_id=$1', [d.id])).toEqual([]);
    });

    it('T228-04 lock / unlock tài khoản staff vẫn chạy (mọi role), lịch sử xem được qua status-events', async () => {
      expect((await lock(h.staffId, 'Nghỉ phép dài')).status).toBe(200);
      expect((await unlock(h.staffId, 'Đi làm lại')).status).toBe(200);
      const r = await h.call('GET', `${U}/${h.staffId}/status-events`, h.adminToken);
      expect(r.status).toBe(200);
      expect(r.body.items.map((e: any) => [e.event, e.reason, e.actor.id])).toEqual([
        ['unlock', 'Đi làm lại', h.adminId],
        ['lock', 'Nghỉ phép dài', h.adminId],
      ]);
    });
  });

  describe('chuyển cấm → 409, không ghi gì', () => {
    async function expectRefused(
      id: string,
      r: Promise<{ status: number; body: any }>,
      code: string,
    ) {
      const before = await events(id);
      const st = await status(id);
      const res = await r;
      expect([res.status, res.body.error]).toEqual([409, code]);
      expect(await events(id)).toEqual(before);
      expect(await status(id)).toBe(st);
    }

    it('T228-05 lock khi đã suspended → 409 invalid_transition', async () => {
      const d = await driver();
      await lock(d.id);
      await expectRefused(d.id, lock(d.id), 'invalid_transition');
    });

    it('T228-06 unlock khi active → 409 invalid_transition', async () => {
      const d = await driver();
      await expectRefused(d.id, unlock(d.id), 'invalid_transition');
    });

    it('T228-07 admin_close khi active → 409 invalid_transition (phải khoá trước)', async () => {
      const d = await driver();
      await expectRefused(d.id, close(d.id), 'invalid_transition');
    });

    it('T228-08 admin_close tài khoản staff (đang khoá) → 409 invalid_transition', async () => {
      await lock(h.staffId);
      await expectRefused(h.staffId, close(h.staffId), 'invalid_transition');
      await unlock(h.staffId);
    });

    it('T228-09 unlock khi closed → 409 invalid_transition (không mở lại tài khoản đóng)', async () => {
      const d = await driver();
      await lock(d.id);
      await close(d.id);
      await expectRefused(d.id, unlock(d.id), 'invalid_transition');
    });

    it('T228-10 admin_close khi closed → 409 invalid_transition', async () => {
      const d = await driver();
      await lock(d.id);
      await close(d.id);
      await expectRefused(d.id, close(d.id), 'invalid_transition');
    });

    it('T228-11 lock chính mình → 409 cannot_lock_self', async () => {
      await expectRefused(h.adminId, lock(h.adminId), 'cannot_lock_self');
    });

    it('T228-12 self_close khi suspended (gọi state machine) → AccountTransitionRejected, không ghi', async () => {
      const d = await driver();
      await lock(d.id);
      const err = await chargeTransaction(db, (c) =>
        transitionAccount(c, {
          userId: d.id,
          event: 'self_close',
          actorUserId: d.id,
          reason: 'driver_self_close',
        }),
      ).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AccountTransitionRejected);
      expect((err as AccountTransitionRejected).code).toBe('invalid_transition');
      expect(await status(d.id)).toBe('suspended');
      expect(await events(d.id)).toHaveLength(1);
    });
  });

  describe('Admin đóng tài khoản: blocker, số dư, Billing Exceptions, resolve', () => {
    it('T228-13 top-up pending → 409 account_closure_blocked kèm danh sách, không đổi gì', async () => {
      const d = await driver();
      seq += 1;
      const topUp = (
        await q(
          `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
             status, idempotency_key, expires_at)
           VALUES ($1, $2, 50000, 50000, 'pending', $3, now() + interval '15 minutes')
           RETURNING id::text AS id`,
          [`T228P${seq}`, d.account, `t228-p-${seq}`],
        )
      )[0].id;
      await lock(d.id);
      const r = await close(d.id);
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({
        error: 'account_closure_blocked',
        blockers: [{ code: 'top_up_pending', top_up_id: topUp }],
      });
      expect(await status(d.id)).toBe('suspended');
    });

    it('T228-14 số dư âm và refund đang mở KHÔNG chặn; số dư âm vẫn tạo review', async () => {
      const d = await driver(30_000);
      const topUp = (await q('SELECT id FROM top_ups WHERE credit_account_id=$1', [d.account]))[0]
        .id;
      await q(
        `INSERT INTO refunds(top_up_id,kind,amount_vnd,status,requested_by)
         VALUES($1,'top_up',30000,'requested',$2)`,
        [topUp, h.adminId],
      );
      // Số dư âm: phiên quyết toán vượt số dư (ghi sổ thật).
      await h.ledger.post(db.$client, d.account, 'adjustment', -50_000, {
        adjustmentReason: 'manual',
      });
      await lock(d.id);
      const r = await close(d.id);
      expect(r.status).toBe(200);
      expect(r.body.balance_vnd).toBe(-20_000);
      expect(r.body.closure_review_id).toEqual(expect.any(String));
    });

    it('T228-15 số dư > 0 → review mở ở Billing Exceptions và summary; sổ cái và ví không đổi; resolve → hết khỏi danh sách; gọi lại 409', async () => {
      const d = await driver(120_000);
      const ledgerBefore = await q(
        'SELECT id, amount_vnd FROM credit_transactions WHERE credit_account_id=$1 ORDER BY id',
        [d.account],
      );
      await lock(d.id);
      const r = await close(d.id);
      expect(r.status).toBe(200);
      expect(r.body.balance_vnd).toBe(120_000);
      const reviewId = '9223372036854775807';
      await q(
        `WITH original AS (
           DELETE FROM account_closure_reviews WHERE id=$1
           RETURNING user_id,credit_account_id,balance_vnd,created_by
         )
         INSERT INTO account_closure_reviews(id,user_id,credit_account_id,balance_vnd,created_by)
         OVERRIDING SYSTEM VALUE
         SELECT $2::bigint,user_id,credit_account_id,balance_vnd,created_by FROM original`,
        [r.body.closure_review_id, reviewId],
      );
      // Không ghi sổ, không refund, không huỷ điểm; ví giữ nguyên trạng thái.
      expect(
        await q(
          'SELECT id, amount_vnd FROM credit_transactions WHERE credit_account_id=$1 ORDER BY id',
          [d.account],
        ),
      ).toEqual(ledgerBefore);
      expect(
        await q(
          'SELECT status::text, balance_vnd::text, closed_at FROM credit_accounts WHERE id=$1',
          [d.account],
        ),
      ).toEqual([{ status: 'active', balance_vnd: '120000', closed_at: null }]);
      expect(
        await q(
          'SELECT 1 FROM refunds f JOIN top_ups t ON t.id=f.top_up_id WHERE t.credit_account_id=$1',
          [d.account],
        ),
      ).toEqual([]);

      const ex = await h.call('GET', '/admin/v1/billing/exceptions', h.adminToken);
      expect(ex.status).toBe(200);
      const item = ex.body.closed_account_balances.items.find((i: any) => i.review_id === reviewId);
      expect(item).toMatchObject({
        balance_vnd: 120_000,
        closed_by: { user_id: h.adminId, email: 'admin@t228s.test' },
        driver: { driver_id: d.id },
      });
      const summary = await h.call('GET', '/admin/v1/summary', h.adminToken);
      expect(summary.body.billing_exceptions.closed_account_balances).toBe(
        ex.body.closed_account_balances.total,
      );

      const path = `/admin/v1/billing/account-closures/${reviewId}/resolve`;
      expect((await h.call('POST', path, h.adminToken, { note: ' ' })).status).toBe(400);
      expect((await h.call('POST', path, undefined, { note: 'x' })).status).toBe(401);
      expect((await h.call('POST', path, h.staffToken, { note: 'x' })).status).toBe(403);
      expect(
        (
          await h.call(
            'POST',
            '/admin/v1/billing/account-closures/9223372036854775808/resolve',
            h.adminToken,
            { note: 'x' },
          )
        ).status,
      ).toBe(400);
      const ok = await h.call('POST', path, h.adminToken, { note: 'Đã hoàn qua chuyển khoản' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({
        review_id: reviewId,
        resolved_by: h.adminId,
        resolution_note: 'Đã hoàn qua chuyển khoản',
      });
      const again = await h.call('POST', path, h.adminToken, { note: 'lần hai' });
      expect([again.status, again.body.error]).toEqual([409, 'already_reviewed']);
      const after = await h.call('GET', '/admin/v1/billing/exceptions', h.adminToken);
      expect(
        after.body.closed_account_balances.items.some((i: any) => i.review_id === reviewId),
      ).toBe(false);
      expect(
        (await h.call('GET', '/admin/v1/summary', h.adminToken)).body.billing_exceptions
          .closed_account_balances,
      ).toBe(after.body.closed_account_balances.total);
      // Ví vẫn nguyên: resolve không động vào tiền.
      expect(
        (await q('SELECT balance_vnd::text AS b FROM credit_accounts WHERE id=$1', [d.account]))[0]
          .b,
      ).toBe('120000');
      const missing = await h.call(
        'POST',
        '/admin/v1/billing/account-closures/999999/resolve',
        h.adminToken,
        { note: 'x' },
      );
      expect(missing.status).toBe(404);
    });

    it('T228-16 close: 400 thiếu / sai note, 401 không token, 403 operator, 404 id không có', async () => {
      const d = await driver();
      await lock(d.id);
      expect((await h.call('POST', `${U}/${d.id}/close`, h.adminToken, {})).status).toBe(400);
      expect(
        (await h.call('POST', `${U}/${d.id}/close`, h.adminToken, { note: 'x'.repeat(501) }))
          .status,
      ).toBe(400);
      expect((await h.call('POST', `${U}/${d.id}/close`, undefined, { note: 'x' })).status).toBe(
        401,
      );
      expect((await h.call('POST', `${U}/${d.id}/close`, h.staffToken, { note: 'x' })).status).toBe(
        403,
      );
      expect((await h.call('POST', `${U}/999999/close`, h.adminToken, { note: 'x' })).status).toBe(
        404,
      );
      expect(await status(d.id)).toBe('suspended');
    });

    it('T228-17 CHECK account_closure_reviews: resolved_* cùng có hoặc cùng không; số dư khác 0; một dòng mỗi tài khoản', async () => {
      const d = await driver();
      const ins = (cols: string, vals: string) =>
        q(
          `INSERT INTO account_closure_reviews(user_id,credit_account_id,balance_vnd,created_by${cols})
           VALUES($1,$2,1000,$3${vals})`,
          [d.id, d.account, h.adminId],
        ).catch((e: { constraint?: string }) => e.constraint);
      expect(await ins(',resolved_at', ',now()')).toBe('account_closure_reviews_resolved_check');
      expect(await ins(',resolved_at,resolved_by,resolution_note', ",now(),$3,' '")).toBe(
        'account_closure_reviews_resolved_check',
      );
      expect(
        await q(
          `INSERT INTO account_closure_reviews(user_id,credit_account_id,balance_vnd,created_by)
           VALUES($1,$2,0,$3)`,
          [d.id, d.account, h.adminId],
        ).catch((e: { constraint?: string }) => e.constraint),
      ).toBe('account_closure_reviews_balance_check');
      await ins('', '');
      expect(await ins('', '')).toBe('account_closure_reviews_user_id_key');
    });
  });

  describe('hồ sơ tài xế, danh sách nhân sự', () => {
    it('T228-18 PATCH tài xế → 403 driver_profile_self_only (trước khi đọc body); PATCH staff vẫn 200', async () => {
      const d = await driver();
      const r = await h.call('PATCH', `${U}/${d.id}`, h.adminToken, { full_name: 'Đổi tên' });
      expect([r.status, r.body.error]).toEqual([403, 'driver_profile_self_only']);
      // Body sai vẫn 403: kiểm role trước khi đọc body.
      expect((await h.call('PATCH', `${U}/${d.id}`, h.adminToken, { x: 1 })).status).toBe(403);
      expect((await q('SELECT full_name FROM users WHERE id=$1', [d.id]))[0].full_name).not.toBe(
        'Đổi tên',
      );
      const staff = await h.call('PATCH', `${U}/${h.staffId}`, h.adminToken, {
        full_name: 'Nhân viên mới',
      });
      expect([staff.status, staff.body.full_name]).toEqual([200, 'Nhân viên mới']);
      expect((await h.call('PATCH', `${U}/999999`, h.adminToken, { full_name: 'x' })).status).toBe(
        404,
      );
    });

    it('T228-19 role=staff_all trả staff + admin, không có tài xế', async () => {
      await driver();
      const r = await h.call('GET', `${U}?role=staff_all&page_size=100`, h.adminToken);
      expect(r.status).toBe(200);
      const roles = new Set(r.body.items.map((u: any) => u.role));
      expect(roles).toEqual(new Set(['admin', 'operator_staff']));
      expect((await h.call('GET', `${U}?role=staff`, h.adminToken)).status).toBe(400);
    });
  });
  describe('đồng thời: Admin đóng / khoá / mở chồng lên nhau', () => {
    const LOCK_WAIT_TIMEOUT_MS = 5000;
    // T228-23 (Admin đóng ‖ quyết toán phiên cuối) không dựng ở đây: file này không có trụ / phiên,
    // helper phiên chỉ nằm trong account-closure.integration.test.ts, và quyết toán thật cần phiên
    // reconciled + biểu giá + charge_settlement_jobs; ghi tay bảng kê thì không kiểm được thứ tự khoá
    // thật của ChargeSettlementService (phiên → job → ví).

    /** Chờ tới khi có ít nhất `n` backend đứng chờ khoá (trong DB này). */
    async function waitForLockWaiters(n: number): Promise<void> {
      const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
      for (;;) {
        const waiting = Number(
          (
            await q(
              `SELECT count(*)::int AS n FROM pg_stat_activity
               WHERE datname = current_database() AND wait_event_type = 'Lock'`,
            )
          )[0].n,
        );
        if (waiting >= n) return;
        if (Date.now() > deadline) throw new Error(`chỉ ${waiting}/${n} backend chờ khoá`);
        await new Promise((res) => setTimeout(res, 20));
      }
    }

    /** Transaction "cổng" giữ khoá một dòng tới khi `release` (COMMIT). */
    async function gate(table: 'credit_accounts' | 'users', id: string | number) {
      const c = await db.$client.connect();
      await c.query('BEGIN');
      await c.query(`SELECT 1 FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
      return {
        release: async () => {
          await c.query('COMMIT');
          c.release();
        },
      };
    }

    /**
     * Chạy `first` rồi `second` sao cho cả hai cùng đứng chờ sau cổng (first vào hàng trước), mở
     * cổng, trả hai kết quả theo thứ tự gọi.
     */
    async function overlap<A, B>(
      g: { release: () => Promise<void> },
      first: () => Promise<A>,
      second: () => Promise<B>,
    ): Promise<[A, B]> {
      const a = first();
      await waitForLockWaiters(1);
      const b = second();
      await waitForLockWaiters(2);
      await g.release();
      return Promise.all([a, b]);
    }

    const swap = <A, B>([a, b]: [A, B]): [B, A] => [b, a];

    const closureService = () =>
      new AccountClosureService(
        db,
        h.ledger,
        new LoyaltyService({ pointsExpiryMonths: 12 }),
        new RefundService(db),
      );
    /** Tài xế tự đóng (T162); lỗi trả về thay vì ném. */
    const selfClose = (d: { id: string }) =>
      closureService()
        .requestClosure(Number(d.id), { waiveBalance: false })
        .then(
          (r) => ({ ok: true as const, r }),
          (e: unknown) => ({ ok: false as const, e }),
        );
    const cardStatus = async (id: string) =>
      (await q('SELECT status::text AS s FROM rfid_cards WHERE id=$1', [id]))[0].s as string;
    const reviews = (userId: string) =>
      q('SELECT balance_vnd::text AS b FROM account_closure_reviews WHERE user_id=$1', [userId]);
    const walletStatus = async (account: number) =>
      (await q('SELECT status::text AS s FROM credit_accounts WHERE id=$1', [account]))[0]
        .s as string;
    const ledgerRows = async (account: number) =>
      (
        await q(
          `SELECT transaction_type::text AS t, amount_vnd::text AS a FROM credit_transactions
           WHERE credit_account_id=$1 ORDER BY entry_no`,
          [account],
        )
      ).map((x: any) => [x.t, Number(x.a)]);

    it('T228-20 hai Admin cùng đóng một tài xế suspended có số dư > 0 → 200 + 409; một lịch sử, một review, thẻ blocked một lần', async () => {
      const d = await driver(70_000);
      const c = await card(d.id);
      await lock(d.id);
      const g = await gate('credit_accounts', d.account);
      const [r1, r2] = await overlap(
        g,
        () => close(d.id),
        () => close(d.id, 'Admin thứ hai cũng bấm đóng'),
      );
      expect([r1.status, r2.status]).toEqual([200, 409]);
      expect(r2.body.error).toBe('invalid_transition');
      expect(r1.body).toMatchObject({ balance_vnd: 70_000, cards_blocked: 1 });
      expect((await events(d.id)).map((e) => e.event)).toEqual(['lock', 'admin_close']);
      expect(await reviews(d.id)).toEqual([{ b: '70000' }]);
      expect(await cardStatus(c)).toBe('blocked');
      // Đóng không ghi sổ (T228): ví giữ nguyên.
      expect(await ledgerRows(d.account)).toEqual([['top_up', 70_000]]);
    });

    it.each([
      ['self_close vào hàng trước', true],
      ['lock vào hàng trước', false],
    ])(
      'T228-21 Admin lock ‖ tài xế self_close (%s): một bên thắng, không trạng thái lai',
      async (_label, selfFirst) => {
        const d = await driver(40_000);
        const c = await card(d.id);
        const g = await gate('users', d.id);
        const [closed, locked] = selfFirst
          ? await overlap(
              g,
              () => selfClose(d),
              () => lock(d.id),
            )
          : (swap(
              await overlap(
                g,
                () => lock(d.id),
                () => selfClose(d),
              ),
            ) as [Awaited<ReturnType<typeof selfClose>>, Awaited<ReturnType<typeof lock>>]);
        const history = await events(d.id);
        expect(history).toHaveLength(1);
        if (selfFirst) {
          expect(closed.ok).toBe(true);
          expect([locked.status, locked.body.error]).toEqual([409, 'invalid_transition']);
          expect(history[0].event).toBe('self_close');
          expect(await status(d.id)).toBe('closed');
          expect(await walletStatus(d.account)).toBe('closed');
          expect(await cardStatus(c)).toBe('blocked');
          expect(await ledgerRows(d.account)).toEqual([
            ['top_up', 40_000],
            ['refund', -40_000],
          ]);
          expect(
            await q(
              `SELECT 1 FROM refunds f JOIN top_ups t ON t.id=f.top_up_id
                     WHERE t.credit_account_id=$1 AND f.kind='account_closure'`,
              [d.account],
            ),
          ).toHaveLength(1);
        } else {
          expect(locked.status).toBe(200);
          expect(closed.ok).toBe(false);
          expect(!closed.ok && closed.e).toBeInstanceOf(AccountTransitionRejected);
          expect(history[0].event).toBe('lock');
          expect(await status(d.id)).toBe('suspended');
          // self_close rollback cả: ví, sổ, refund, thẻ như trước.
          expect(await walletStatus(d.account)).toBe('active');
          expect(await cardStatus(c)).toBe('active');
          expect(await ledgerRows(d.account)).toEqual([['top_up', 40_000]]);
          expect(
            await q(
              `SELECT 1 FROM refunds f JOIN top_ups t ON t.id=f.top_up_id
                     WHERE t.credit_account_id=$1`,
              [d.account],
            ),
          ).toEqual([]);
        }
      },
    );

    it.each([
      ['close vào hàng trước', true],
      ['unlock vào hàng trước', false],
    ])(
      'T228-22 Admin close ‖ Admin unlock trên tài khoản suspended (%s): bên thắng 200, bên kia 409',
      async (_label, closeFirst) => {
        const d = await driver(30_000);
        const c = await card(d.id);
        await lock(d.id);
        const g = await gate('users', d.id);
        const [closed, unlocked] = closeFirst
          ? await overlap(
              g,
              () => close(d.id),
              () => unlock(d.id),
            )
          : swap(
              await overlap(
                g,
                () => unlock(d.id),
                () => close(d.id),
              ),
            );
        const history = (await events(d.id)).map((e) => e.event);
        if (closeFirst) {
          expect([closed.status, unlocked.status]).toEqual([200, 409]);
          expect(unlocked.body.error).toBe('invalid_transition');
          expect(history).toEqual(['lock', 'admin_close']);
          expect(await status(d.id)).toBe('closed');
          expect(await cardStatus(c)).toBe('blocked');
          expect(await reviews(d.id)).toEqual([{ b: '30000' }]);
        } else {
          expect([unlocked.status, closed.status]).toEqual([200, 409]);
          expect(closed.body.error).toBe('invalid_transition');
          expect(history).toEqual(['lock', 'unlock']);
          expect(await status(d.id)).toBe('active');
          // Đóng bị từ chối dưới khoá users → thẻ đã khoá trong transaction đó cũng rollback.
          expect(await cardStatus(c)).toBe('active');
          expect(await reviews(d.id)).toEqual([]);
        }
        expect(await ledgerRows(d.account)).toEqual([['top_up', 30_000]]);
      },
    );
  });
});
