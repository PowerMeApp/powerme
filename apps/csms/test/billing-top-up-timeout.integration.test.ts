/**
 * Test tích hợp vòng quét top-up quá hạn và "Kiểm tra lại" (T32 Phần 8, SD-2d, decisions D4/D7)
 * trên Postgres thật: `TopUpService.runDue` / `onPendingTimeout` (querydr, lease) và `recheckTopUp`.
 *
 * Vì sao tồn tại: querydr là đường thứ hai (cùng IPN) cộng tiền thật vào ví, và là đường DUY NHẤT
 * chuyển `pending → expired`. Hỏng âm thầm có thể là: cộng hai lần khi đua với IPN hoặc hai runner;
 * expire top-up mà VNPay chưa trả lời dứt khoát (tiền thật thành khoản trễ); hỏi querydr dồn khi
 * đánh thức trễ; mất lịch hẹn lại; recheck đổi trạng thái / số dư hoặc ghi khoản trễ hai lần.
 * Phần 8b: querydr `paid` mà không cộng được (sai số tiền / tài khoản `closed`) phải chốt ngay
 * `failed` + khoản trễ, không lặp querydr mãi và không chờ hết lịch. Phần 7: querydr `credited` có
 * hoá đơn tạo cùng transaction; `expired` / `failed` / #8 / recheck (chỉ ghi khoản trễ) thì không;
 * thuế suất theo `completed_at` hai phía mốc 01/01/2027.
 *
 * querydr giả: `fetch` inject vào `VnpayAdapter`, response ký bằng đúng `querydrResponseSignData` /
 * `vnpSecureHash` với cấu hình test (secret giả) — không gọi mạng thật. Mã TC theo Report 5 bản nộp
 * (TC-STM4-01…08): gắn TC-STM4-04 (hết hạn) và TC-STM4-08 (bước querydr); ca khác đặt tên theo nội dung.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì cả describe bị skip.
 */
import { Logger } from '@nestjs/common';
import type { BackgroundWorkConfig } from '../src/billing/background-work.config.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { claimDue } from '../src/billing/due-rows.js';
import { EInvoiceService } from '../src/billing/e-invoice.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { TopUpService } from '../src/billing/top-up.service.js';
import {
  querydrResponseSignData,
  VnpayAdapter,
  vnpSecureHash,
  vnpSignData,
} from '../src/billing/vnpay.adapter.js';
import type { VnpayApiConfig, VnpayConfig } from '../src/billing/vnpay.config.js';
import { createDb, Db } from '../src/db/db.module.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const IP = '203.0.113.7';
const VNPAY: VnpayConfig = {
  configured: true,
  tmnCode: 'TESTTMN1',
  hashSecret: 'TESTSECRETNOTREAL',
  payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  returnUrl: 'http://localhost:3000/billing/vnpay/return',
};
const API: VnpayApiConfig = { apiUrl: 'https://vnpay.test/api/transaction', serverIp: '127.0.0.1' };
const WORK: BackgroundWorkConfig = {
  enabled: true,
  intervalMs: 30_000,
  batchSize: 20,
  leaseMs: 120_000,
};
const WAIT_MS = 5000;

type Params = Record<string, string>;
type Over = Record<string, string | undefined>;
type Handler = (req: Params) => Promise<Response>;

describeDb('billing: quét top-up quá hạn + querydr (T32 Phần 8, SD-2d)', () => {
  let db: Db;
  let ledger: CreditLedgerService;
  let loyalty: LoyaltyService;
  let service: TopUpService;
  let seq = 0;
  let txn = 80_000_000;
  /** Kịch bản querydr theo `vnp_TxnRef`; thiếu → lỗi mạng. */
  const script = new Map<string, Handler>();
  const amounts = new Map<string, number>();
  let calls: Params[] = [];

  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const one = async (sql: string, params: unknown[] = []) => (await q(sql, params))[0]!;
  const nextTxn = () => String(++txn);

  const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const req = JSON.parse(String(init!.body)) as Params;
    calls.push(req);
    const h = script.get(req['vnp_TxnRef']!);
    if (!h) throw new TypeError('fetch failed');
    return h(req);
  }) as typeof fetch;

  const makeService = (d: Db = db, configured = true) =>
    new TopUpService(
      d,
      new CreditLedgerService(d),
      loyalty,
      new VnpayAdapter(
        configured ? VNPAY : { ...VNPAY, configured: false, tmnCode: '', hashSecret: '' },
        API,
        fakeFetch,
      ),
      undefined,
      WORK,
      // Phần 7: hoá đơn tạo trong transaction cộng tiền (không runner: không kick).
      new EInvoiceService(d, { createInvoice: jest.fn(), adjustInvoice: jest.fn() }),
    );

  /** Response querydr đã ký (mặc định: RC 00, TS 00, giao dịch thanh toán, đúng số tiền). */
  function vnpBody(req: Params, over: Over = {}): Record<string, string> {
    const ref = req['vnp_TxnRef']!;
    const merged: Over = {
      vnp_ResponseId: `R${++seq}`,
      vnp_Command: 'querydr',
      vnp_ResponseCode: '00',
      vnp_Message: 'QueryDR Success',
      vnp_TmnCode: VNPAY.tmnCode,
      vnp_TxnRef: ref,
      vnp_Amount: String((amounts.get(ref) ?? 0) * 100),
      vnp_BankCode: 'NCB',
      vnp_PayDate: '20261113103500',
      vnp_TransactionNo: nextTxn(),
      vnp_TransactionType: '01',
      vnp_TransactionStatus: '00',
      vnp_OrderInfo: `Nap tien PowerMe ${ref}`,
      ...over,
    };
    const body: Record<string, string> = {};
    for (const [k, v] of Object.entries(merged)) if (v !== undefined) body[k] = v;
    // `over.vnp_SecureHash` (ca sai chữ ký) giữ nguyên, không ký lại.
    body['vnp_SecureHash'] =
      over['vnp_SecureHash'] ?? vnpSecureHash(querydrResponseSignData(body), VNPAY.hashSecret);
    return body;
  }
  const reply =
    (over: Over = {}): Handler =>
    async (req) =>
      new Response(JSON.stringify(vnpBody(req, over)), { status: 200 });
  const PAID = reply();
  const FAILED = reply({ vnp_TransactionStatus: '02' });
  const NOT_FOUND = reply({
    vnp_ResponseCode: '91',
    vnp_TransactionStatus: undefined,
    vnp_TransactionNo: undefined,
  });
  const TS = (ts: string) => reply({ vnp_TransactionStatus: ts });
  /** Kịch bản dừng giữa chừng: chờ `open()` rồi mới trả lời. */
  function gated(then: Handler) {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    const handler: Handler = async (req) => {
      entered();
      await gate;
      return then(req);
    };
    return { handler, open: () => open(), inside };
  }

  async function newDriver(): Promise<number> {
    seq += 1;
    const u = Number(
      (
        await one("INSERT INTO users(email,full_name,role) VALUES($1,'X','driver') RETURNING id", [
          `d${seq}@t32p8.test`,
        ])
      )['id'],
    );
    await q(
      "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'test-v1',now())",
      [u],
    );
    await ledger.ensureAccounts(u);
    return u;
  }

  async function earn(driverId: number, points: number) {
    const acc = Number(
      (await one('SELECT id FROM loyalty_accounts WHERE driver_id=$1', [driverId]))['id'],
    );
    await q(
      `INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,expires_at)
       SELECT $1,coalesce(max(entry_no),0)+1,'earn',$2,now()+interval '6 months'
       FROM loyalty_transactions WHERE loyalty_account_id=$1`,
      [acc, points],
    );
    await q('UPDATE loyalty_accounts SET points_balance=points_balance+$2 WHERE id=$1', [
      acc,
      points,
    ]);
  }

  interface Made {
    driverId: number;
    topUpId: number;
    ref: string;
    amountPaidVnd: number;
    amountVnd: number;
  }

  /**
   * Top-up pending thật qua `create`, rồi dời mốc: `expires_at = now() − pastMin` phút (created_at
   * lùi theo, CHECK `expires_at > created_at`) và `next_attempt_at` đã tới hạn.
   */
  async function dueTopUp(pastMin = 3, amountVnd = 100_000, points = 0, d?: number): Promise<Made> {
    const driverId = d ?? (await newDriver());
    const { topUp } = await service.create(
      driverId,
      `p8-key-${++seq}`,
      { amountVnd, pointsToRedeem: points },
      IP,
    );
    await q(
      `UPDATE top_ups SET created_at = now() - ($2::float8 + 15) * interval '1 minute',
         expires_at = now() - $2::float8 * interval '1 minute',
         next_attempt_at = now() - interval '1 second' WHERE id = $1`,
      [topUp.topUpId, pastMin],
    );
    const ref = String(
      (await one('SELECT gateway_reference FROM top_ups WHERE id=$1', [topUp.topUpId]))[
        'gateway_reference'
      ],
    );
    amounts.set(ref, topUp.amountPaidVnd);
    return {
      driverId,
      topUpId: topUp.topUpId,
      ref,
      amountPaidVnd: topUp.amountPaidVnd,
      amountVnd: topUp.amountVnd,
    };
  }

  /** IPN đã ký (mặc định thành công) — để đua với querydr / tạo khoản trễ. */
  function ipn(t: Made, over: Over = {}): Params {
    const merged: Over = {
      vnp_TmnCode: VNPAY.tmnCode,
      vnp_Amount: String(t.amountPaidVnd * 100),
      vnp_BankCode: 'NCB',
      vnp_OrderInfo: `Nap tien PowerMe ${t.ref}`,
      vnp_PayDate: '20261113103000',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: nextTxn(),
      vnp_TxnRef: t.ref,
      ...over,
    };
    const p: Params = {};
    for (const [k, v] of Object.entries(merged)) if (v !== undefined) p[k] = v;
    return { ...p, vnp_SecureHash: vnpSecureHash(vnpSignData(p), VNPAY.hashSecret) };
  }

  const topUpRow = (id: number) => one('SELECT * FROM top_ups WHERE id=$1', [id]);
  const balance = async (driverId: number) =>
    Number(
      (await one('SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1', [driverId]))[
        'balance_vnd'
      ],
    );
  const creditRows = async (topUpId: number) =>
    Number(
      (
        await one('SELECT count(*)::int AS n FROM credit_transactions WHERE top_up_id=$1', [
          topUpId,
        ])
      )['n'],
    );
  /** `next_attempt_at = expires_at + N phút` (so bằng SQL, đủ µs). */
  const nextAt = async (id: number) =>
    (await one(
      `SELECT round(extract(epoch FROM next_attempt_at - expires_at) / 60)::int AS m,
                next_attempt_at - expires_at = round(extract(epoch FROM next_attempt_at - expires_at) / 60) * interval '1 minute' AS exact
         FROM top_ups WHERE id=$1`,
      [id],
    )) as { m: number; exact: boolean };

  const run = (s: TopUpService = service) => s.runDue(20, new AbortController().signal);

  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  const logged = (spy: jest.SpyInstance, event: string) =>
    spy.mock.calls
      .map((c) => String(c[0]))
      .filter((m) => m.includes(`"event":"${event}"`))
      .map((m) => JSON.parse(m) as Record<string, unknown>);

  beforeAll(async () => {
    db = createDb(DATABASE_URL as string);
    await resetAndMigrate(db.$client);
    ledger = new CreditLedgerService(db);
    loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
    service = makeService();
  });
  beforeEach(async () => {
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    // Cô lập: dòng pending của ca trước không được tới hạn trong ca sau.
    await q(
      "UPDATE top_ups SET next_attempt_at = now() + interval '1 day' WHERE status = 'pending'",
    );
    script.clear();
    calls = [];
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  // ---------------------------------------------------------------------------------------------
  describe('kết quả querydr dứt khoát (bảng 3.1)', () => {
    it('TC-STM4-08 (bước querydr): pending quá expires_at, querydr đã trả → credited, số dư +amount, gateway_transaction_no = số querydr, completed_at, next_attempt_at NULL, afterPaymentCommitted', async () => {
      const t = await dueTopUp();
      script.set(t.ref, PAID);
      const after = jest.spyOn(
        service as unknown as { afterPaymentCommitted: (r: unknown) => Promise<void> },
        'afterPaymentCommitted',
      );
      expect(await run()).toBe(1);
      expect(calls).toHaveLength(1);
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({
        status: 'credited',
        gateway_transaction_no: String(txn),
        next_attempt_at: null,
        exception_kind: null,
      });
      expect(row['completed_at']).not.toBeNull();
      expect(await balance(t.driverId)).toBe(100_000);
      expect(await creditRows(t.topUpId)).toBe(1);
      expect(after).toHaveBeenCalledWith({ topUpId: t.topUpId, outcome: 'credited' });
    });

    it('TC-STM4-08 (bước querydr) có điểm → dòng redeem, cộng đủ amount_vnd', async () => {
      const d = await newDriver();
      await earn(d, 1000);
      const t = await dueTopUp(3, 100_000, 600, d);
      script.set(t.ref, PAID);
      await run();
      expect((await topUpRow(t.topUpId))['status']).toBe('credited');
      expect(await balance(d)).toBe(100_000);
      expect(
        await q(
          'SELECT transaction_type, points FROM loyalty_transactions WHERE top_up_id=$1 ORDER BY entry_no',
          [t.topUpId],
        ),
      ).toEqual([{ transaction_type: 'redeem', points: '-600' }]);
    });

    it('sổ điểm hỏng → vẫn cộng tiền, exception_kind = loyalty_error, log querydr_loyalty_ledger_corrupt', async () => {
      const d = await newDriver();
      await earn(d, 1000);
      const t = await dueTopUp(3, 100_000, 600, d);
      await q(
        'UPDATE loyalty_accounts SET points_balance = points_balance + 7 WHERE driver_id=$1',
        [d],
      );
      script.set(t.ref, PAID);
      await run();
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'credited',
        exception_kind: 'loyalty_error',
      });
      expect(await balance(d)).toBe(100_000);
      expect(logged(errorSpy, 'querydr_loyalty_ledger_corrupt')).toEqual([
        expect.objectContaining({ top_up_id: t.topUpId, reason: 'balance_mismatch' }),
      ]);
    });

    it('failed (RC 00 + TS 02) → failed, completed_at, next_attempt_at NULL, không cộng', async () => {
      const t = await dueTopUp();
      script.set(t.ref, FAILED);
      const after = jest.spyOn(
        service as unknown as { afterPaymentCommitted: (r: unknown) => Promise<void> },
        'afterPaymentCommitted',
      );
      await run();
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({ status: 'failed', next_attempt_at: null });
      expect(row['completed_at']).not.toBeNull();
      expect(await balance(t.driverId)).toBe(0);
      expect(after).toHaveBeenCalledWith({ topUpId: t.topUpId, outcome: 'failed' });
    });

    it('TC-STM4-04 not_found (RC 91) → expired (#4), completed_at, next_attempt_at NULL, không exception_kind', async () => {
      const t = await dueTopUp();
      script.set(t.ref, NOT_FOUND);
      const after = jest.spyOn(
        service as unknown as { afterPaymentCommitted: (r: unknown) => Promise<void> },
        'afterPaymentCommitted',
      );
      await run();
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({ status: 'expired', next_attempt_at: null, exception_kind: null });
      expect(row['completed_at']).not.toBeNull();
      expect(after).toHaveBeenCalledWith({ topUpId: t.topUpId, outcome: 'expired' });
    });

    it('afterPaymentCommitted ném → đã commit vẫn giữ, log top_up_timeout_after_commit_failed', async () => {
      const t = await dueTopUp();
      script.set(t.ref, PAID);
      jest
        .spyOn(
          service as unknown as { afterPaymentCommitted: () => Promise<void> },
          'afterPaymentCommitted',
        )
        .mockRejectedValueOnce(new Error('einvoice down'));
      await run();
      expect((await topUpRow(t.topUpId))['status']).toBe('credited');
      expect(logged(errorSpy, 'top_up_timeout_after_commit_failed')).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('chưa ngã ngũ: giữ pending, hẹn mốc kế tính từ expires_at (T117 / T127)', () => {
    // Lịch T32 Phần 8c: 2 / 15 / 30 / 45 / 60 (bỏ +5 vì RC 94 khi hỏi lại ≤ 4,5 phút).
    it.each([
      [2.5, 15],
      [16, 30],
      [31, 45],
      [46, 60],
    ])('lúc expires_at + %s phút → next_attempt_at = expires_at + %s phút', async (past, next) => {
      const t = await dueTopUp(past);
      script.set(t.ref, TS('01'));
      await run();
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({ status: 'pending', completed_at: null, exception_kind: null });
      expect(await nextAt(t.topUpId)).toEqual({ m: next, exact: true });
      expect(calls).toHaveLength(1);
    });

    it.each([
      ['lỗi mạng', undefined],
      ['TS 04', TS('04')],
      ['RC 94', reply({ vnp_ResponseCode: '94' })],
      ['sai chữ ký', reply({ vnp_SecureHash: 'ab'.repeat(64) })],
      ['paid vnp_Amount lẻ ×100 (sai dạng)', reply({ vnp_Amount: '1' })],
    ])('%s → vẫn pending, không cộng', async (_name, h) => {
      const t = await dueTopUp(3);
      if (h) script.set(t.ref, h);
      await run();
      expect((await topUpRow(t.topUpId))['status']).toBe('pending');
      expect(await nextAt(t.topUpId)).toEqual({ m: 15, exact: true });
      expect(await balance(t.driverId)).toBe(0);
    });

    it('dòng khớp token mà không còn pending (đường rời pending quên NULL next_attempt_at) → không ghi gì, log error querydr_row_not_pending', async () => {
      const t = await dueTopUp(3);
      const g = gated(TS('01'));
      script.set(t.ref, g.handler);
      const sweep = run();
      await g.inside;
      // Giả lập đường lỗi: rời pending nhưng giữ next_attempt_at (= token lease của runner).
      await q(
        `UPDATE top_ups SET status = 'credited', gateway_transaction_no = '99999999',
           completed_at = now() WHERE id = $1`,
        [t.topUpId],
      );
      const before = await topUpRow(t.topUpId);
      expect(before['next_attempt_at']).not.toBeNull();
      g.open();
      await sweep;
      // 8c: tx2 khoá được bằng lease và COMMIT → bộ đếm về 0; ngoài ra không ghi gì.
      expect(before['unfinished_claims']).toBe(1);
      expect(await topUpRow(t.topUpId)).toEqual({ ...before, unfinished_claims: 0 });
      expect(await creditRows(t.topUpId)).toBe(0);
      expect(logged(errorSpy, 'querydr_row_not_pending')).toEqual([
        {
          event: 'querydr_row_not_pending',
          top_up_id: t.topUpId,
          status: 'credited',
          kind: 'unresolved',
          reason: 'transaction_status',
        },
      ]);
      expect(logged(warnSpy, 'querydr_schedule_exhausted')).toHaveLength(0);
    });

    it('đánh thức trễ (đã qua vài mốc) → nhảy tới mốc kế còn lại, querydr chỉ gọi một lần', async () => {
      const t = await dueTopUp(33);
      script.set(t.ref, TS('07'));
      await run();
      expect(calls).toHaveLength(1);
      expect(await nextAt(t.topUpId)).toEqual({ m: 45, exact: true });
      // Chạy lại ngay: chưa tới hạn → không hỏi thêm.
      await run();
      expect(calls).toHaveLength(1);
    });

    it('hết lịch, lần cuối TS 04 → expired + unresolved_04, completed_at, next_attempt_at NULL', async () => {
      const t = await dueTopUp(61);
      script.set(t.ref, TS('04'));
      await run();
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({
        status: 'expired',
        exception_kind: 'unresolved_04',
        exception_reviewed_at: null,
        next_attempt_at: null,
      });
      expect(row['completed_at']).not.toBeNull();
      expect(logged(warnSpy, 'querydr_schedule_exhausted')).toEqual([
        expect.objectContaining({ top_up_id: t.topUpId, exception_kind: 'unresolved_04' }),
      ]);
    });

    it('hết lịch, lần cuối TS 07 → expired + unresolved_07', async () => {
      const t = await dueTopUp(61);
      script.set(t.ref, TS('07'));
      await run();
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'expired',
        exception_kind: 'unresolved_07',
      });
    });

    it.each([
      ['lỗi mạng', undefined],
      ['TS 01', TS('01')],
    ])('hết lịch, lần cuối %s → expired, exception_kind NULL, log warn', async (_n, h) => {
      const t = await dueTopUp(61);
      if (h) script.set(t.ref, h);
      await run();
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'expired',
        exception_kind: null,
        next_attempt_at: null,
      });
      expect(logged(warnSpy, 'querydr_schedule_exhausted')).toHaveLength(1);
    });

    it('sau khi hết lịch, IPN thành công tới → khoản trễ (Phần 6), không cộng', async () => {
      const t = await dueTopUp(61);
      script.set(t.ref, TS('04'));
      await run();
      const p = ipn(t);
      expect((await service.applyPaymentResult(p)).RspCode).toBe('00');
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'expired',
        late_gateway_ref: p['vnp_TransactionNo'],
        late_amount_vnd: String(t.amountPaidVnd),
      });
      expect(await balance(t.driverId)).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('mốc +75 khi lần hỏi ở +60 trả RC 94 (T32 Phần 8c, D4)', () => {
    /** RC 94 có chữ ký hợp lệ (RC ≠ 00 → unresolved/response_code, responseCode = '94'). */
    const SIGNED = (rc: string) => reply({ vnp_ResponseCode: rc });
    /** Response không chữ ký: unresolved/signature, RC chỉ có trong `unverified`. */
    const UNSIGNED =
      (rc: string): Handler =>
      async () =>
        new Response(
          JSON.stringify({ vnp_ResponseCode: rc, vnp_Message: 'Request is duplicated' }),
          {
            status: 200,
          },
        );

    it.each([
      ['94 có chữ ký', SIGNED('94')],
      ['94 không chữ ký', UNSIGNED('94')],
    ])('%s ở +60 → hẹn +75, vẫn pending, log rc94_extension', async (_n, h) => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const t = await dueTopUp(61);
      script.set(t.ref, h);
      await run();
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'pending',
        exception_kind: null,
        completed_at: null,
      });
      expect(await nextAt(t.topUpId)).toEqual({ m: 75, exact: true });
      expect(logged(logSpy, 'querydr_rescheduled')).toEqual([
        expect.objectContaining({ top_up_id: t.topUpId, rc94_extension: true }),
      ]);
      expect(logged(warnSpy, 'querydr_schedule_exhausted')).toHaveLength(0);
    });

    it.each([
      ['94 có chữ ký', SIGNED('94')],
      ['94 không chữ ký', UNSIGNED('94')],
    ])('%s ở +45 → vẫn hẹn +60 như thường', async (_n, h) => {
      const t = await dueTopUp(46);
      script.set(t.ref, h);
      await run();
      expect((await topUpRow(t.topUpId))['status']).toBe('pending');
      expect(await nextAt(t.topUpId)).toEqual({ m: 60, exact: true });
    });

    it.each([
      ['99 có chữ ký', SIGNED('99')],
      ['99 không chữ ký', UNSIGNED('99')],
    ])('%s ở +60 → expired, không exception_kind', async (_n, h) => {
      const t = await dueTopUp(61);
      script.set(t.ref, h);
      await run();
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'expired',
        exception_kind: null,
        next_attempt_at: null,
      });
    });

    it.each([
      ['94 không chữ ký', UNSIGNED('94'), null],
      ['94 có chữ ký (không có +90)', SIGNED('94'), null],
      ['TS 04', TS('04'), 'unresolved_04'],
      ['TS 07', TS('07'), 'unresolved_07'],
      ['TS 01', TS('01'), null],
    ])('ở +75 còn chưa ngã ngũ (%s) → expired, exception_kind %s', async (_n, h, kind) => {
      const t = await dueTopUp(76);
      script.set(t.ref, h);
      await run();
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'expired',
        exception_kind: kind,
        next_attempt_at: null,
      });
      expect(logged(warnSpy, 'querydr_schedule_exhausted')).toEqual([
        expect.objectContaining({ top_up_id: t.topUpId, exception_kind: kind }),
      ]);
    });

    it('trọn đường: +60 trả 94 → +75 trả TS 04 → expired + unresolved_04 (querydr hai lần)', async () => {
      const t = await dueTopUp(61);
      script.set(t.ref, UNSIGNED('94'));
      await run();
      expect(await nextAt(t.topUpId)).toEqual({ m: 75, exact: true });
      // Dời mốc: expires_at lùi thêm 15 phút, dòng đến hạn.
      await q(
        `UPDATE top_ups SET created_at = created_at - interval '15 minutes',
           expires_at = expires_at - interval '15 minutes',
           next_attempt_at = now() - interval '1 second' WHERE id = $1`,
        [t.topUpId],
      );
      script.set(t.ref, TS('04'));
      await run();
      expect(calls).toHaveLength(2);
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'expired',
        exception_kind: 'unresolved_04',
      });
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('hết lượt giữ chỗ: unfinished_claims (T32 Phần 8c, D7)', () => {
    const due = (id: number) =>
      q("UPDATE top_ups SET next_attempt_at = now() - interval '1 second' WHERE id = $1", [id]);
    const claimsOf = async (id: number) => Number((await topUpRow(id))['unfinished_claims']);

    /** tx2 ném mỗi lần (lỗi lặp sau querydr) cho tới khi vòng quét chuyển dòng sang expired. */
    async function exhaust(t: Made): Promise<void> {
      script.set(t.ref, TS('01'));
      const spy = jest
        .spyOn(service as unknown as { timeoutResult: () => Promise<unknown> }, 'timeoutResult')
        .mockRejectedValue(new Error('lỗi lặp ở tx2'));
      for (let i = 1; i <= 6; i++) {
        expect(await run()).toBe(1);
        if (i <= 5) {
          expect(await claimsOf(t.topUpId)).toBe(i);
          expect((await topUpRow(t.topUpId))['status']).toBe('pending');
          await due(t.topUpId);
        }
      }
      spy.mockRestore();
    }

    it('handle ném 6 lần liên tiếp → expired + retry_exhausted, next_attempt_at NULL, completed_at; querydr chỉ 5 lần; tài xế tạo được top-up mới', async () => {
      const t = await dueTopUp(3);
      await exhaust(t);
      expect(calls).toHaveLength(5);
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({
        status: 'expired',
        exception_kind: 'retry_exhausted',
        exception_reviewed_at: null,
        next_attempt_at: null,
        unfinished_claims: 6,
      });
      expect(row['completed_at']).not.toBeNull();
      expect(await balance(t.driverId)).toBe(0);
      expect(logged(warnSpy, 'top_up_retry_exhausted')).toEqual([
        expect.objectContaining({ top_up_id: t.topUpId, unfinished_claims: 6 }),
      ]);
      expect(logged(errorSpy, 'leased_row_exhausted')).toEqual([
        { event: 'leased_row_exhausted', table: 'top_ups', id: t.topUpId, unfinished_claims: 6 },
      ]);
      // Không còn pending → không chặn tài xế (pending_top_up_confirming).
      const { topUp } = await service.create(
        t.driverId,
        `p8c-new-${++seq}`,
        { amountVnd: 100_000 },
        IP,
      );
      expect(topUp.status).toBe('pending');
      // Không còn đến hạn: lượt quét sau không đụng.
      calls = [];
      expect(await run()).toBe(0);
      expect(calls).toHaveLength(0);
    });

    it('log querydr_applied của đường hết lượt có reason retry_exhausted (không phải kết quả querydr)', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const t = await dueTopUp(3);
      await exhaust(t);
      expect(logged(logSpy, 'querydr_applied')).toEqual([
        expect.objectContaining({
          top_up_id: t.topUpId,
          outcome: 'expired',
          reason: 'retry_exhausted',
          source: 'querydr',
        }),
      ]);
    });

    it('sau đó IPN thành công tới → khoản trễ, không cộng', async () => {
      const t = await dueTopUp(3);
      await exhaust(t);
      const p = ipn(t);
      expect((await service.applyPaymentResult(p)).RspCode).toBe('00');
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'expired',
        exception_kind: 'retry_exhausted',
        late_gateway_ref: p['vnp_TransactionNo'],
        late_amount_vnd: String(t.amountPaidVnd),
      });
      expect(await balance(t.driverId)).toBe(0);
    });

    it('TC-STM4-06 recheckTopUp nhận retry_exhausted: paid → late_payment_recorded, đánh dấu đã xem', async () => {
      const t = await dueTopUp(3);
      await exhaust(t);
      script.set(t.ref, PAID);
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'late_payment_recorded' });
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({ status: 'expired', exception_kind: 'retry_exhausted' });
      expect(row['late_gateway_ref']).not.toBeNull();
      expect(row['exception_reviewed_at']).not.toBeNull();
    });

    it('querydr không ra được VNPay (như staging) nhiều lần → tx2 ghi lịch, bộ đếm về 0 mỗi lần, không hết lượt', async () => {
      const t = await dueTopUp(3);
      // Không có kịch bản → fetch ném → unresolved/network, tx2 hẹn mốc kế bình thường.
      for (let i = 0; i < 7; i++) {
        expect(await run()).toBe(1);
        expect(await claimsOf(t.topUpId)).toBe(0);
        expect((await topUpRow(t.topUpId))['status']).toBe('pending');
        await due(t.topUpId);
      }
      expect(calls).toHaveLength(7);
      expect(logged(warnSpy, 'top_up_retry_exhausted')).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('chọn dòng đến hạn', () => {
    it('chưa tới hạn và dòng không pending → không đụng, không gọi querydr', async () => {
      const notDue = await dueTopUp(3);
      await q("UPDATE top_ups SET next_attempt_at = now() + interval '1 minute' WHERE id=$1", [
        notDue.topUpId,
      ]);
      const done = await dueTopUp(3);
      await q(
        "UPDATE top_ups SET status='failed', completed_at=now(), next_attempt_at=now() - interval '1 minute' WHERE id=$1",
        [done.topUpId],
      );
      const before = [await topUpRow(notDue.topUpId), await topUpRow(done.topUpId)];
      expect(await run()).toBe(0);
      expect(calls).toHaveLength(0);
      expect([await topUpRow(notDue.topUpId), await topUpRow(done.topUpId)]).toEqual(before);
    });

    it('câu giữ chỗ top_ups: chỉ lấy pending đã tới hạn, theo next_attempt_at rồi id', async () => {
      const late = await dueTopUp(3);
      const early = await dueTopUp(3);
      const future = await dueTopUp(3);
      await q("UPDATE top_ups SET next_attempt_at = now() - interval '10 minutes' WHERE id=$1", [
        early.topUpId,
      ]);
      await q("UPDATE top_ups SET next_attempt_at = now() + interval '1 hour' WHERE id=$1", [
        future.topUpId,
      ]);
      const c = await db.$client.connect();
      try {
        await c.query('BEGIN');
        const spec = { table: 'top_ups' as const, statuses: ['pending'], leaseMs: 60_000 };
        const [first] = await claimDue(c, { ...spec, limit: 1 });
        expect(first?.id).toBe(early.topUpId);
        const rest = await claimDue(c, { ...spec, limit: 10 });
        expect(rest.map((r) => r.id)).toEqual([late.topUpId]);
        await expect(claimDue(c, { ...spec, statuses: ['credited'], limit: 1 })).rejects.toThrow(
          'due_rows_fixed_status',
        );
      } finally {
        await c.query('ROLLBACK');
        c.release();
      }
    });

    it('VNPay chưa cấu hình → không giữ chỗ dòng nào, top-up giữ nguyên, không gọi HTTP', async () => {
      const t = await dueTopUp(3);
      const before = await topUpRow(t.topUpId);
      expect(await run(makeService(db, false))).toBe(0);
      expect(await topUpRow(t.topUpId)).toEqual(before);
      expect(calls).toHaveLength(0);
    });

    it('sập sau tx1 (không chạy tx2) → hết lease, dòng tới hạn lại và được xử lý', async () => {
      const t = await dueTopUp(3);
      const c = await db.$client.connect();
      try {
        await c.query('BEGIN');
        const [held] = await claimDue(c, {
          table: 'top_ups',
          statuses: ['pending'],
          leaseMs: 300,
          limit: 1,
        });
        expect(held?.id).toBe(t.topUpId);
        await c.query('COMMIT');
      } finally {
        c.release();
      }
      script.set(t.ref, PAID);
      expect(await run()).toBe(0); // còn trong lease
      await new Promise((r) => setTimeout(r, 400));
      expect(await run()).toBe(1);
      expect((await topUpRow(t.topUpId))['status']).toBe('credited');
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('đua với IPN và giữa hai runner (connection thật)', () => {
    it('IPN cộng trong lúc querydr đang chạy (sau tx1, trước tx2) → lockLeased null, không cộng lần hai', async () => {
      const t = await dueTopUp(3);
      const g = gated(PAID);
      script.set(t.ref, g.handler);
      const sweep = run();
      await g.inside;
      const p = ipn(t);
      expect((await service.applyPaymentResult(p)).RspCode).toBe('00');
      g.open();
      await sweep;
      // Kết quả querydr (số giao dịch khác) bị bỏ hẳn: không cộng lần hai, không thành khoản trễ.
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'credited',
        gateway_transaction_no: p['vnp_TransactionNo'],
        late_gateway_ref: null,
      });
      expect(await creditRows(t.topUpId)).toBe(1);
      expect(await balance(t.driverId)).toBe(100_000);
    });

    it('Phần 8b bổ sung: nguồn querydr không sinh dòng top_up_payment_conflicts — querydr trả paid txn khác sau khi IPN đã cộng → mất lease, bỏ kết quả, 0 dòng', async () => {
      // Vòng quét chỉ giữ chỗ pending; lockLeased khớp token ⇒ còn pending (mọi đường rời pending
      // đặt next_attempt_at = NULL); nhánh pending của STM-4 không trả conflicting_result. Ca duy
      // nhất querydr gặp top-up đã cộng là đua với IPN, và khi đó kết quả querydr bị bỏ.
      const t = await dueTopUp(3);
      const g = gated(PAID);
      script.set(t.ref, g.handler);
      const sweep = run();
      await g.inside;
      expect((await service.applyPaymentResult(ipn(t))).RspCode).toBe('00');
      g.open();
      await sweep;
      expect(
        await one('SELECT count(*)::int AS n FROM top_up_payment_conflicts WHERE top_up_id=$1', [
          t.topUpId,
        ]),
      ).toEqual({ n: 0 });
      expect(logged(errorSpy, 'querydr_conflicting_result')).toEqual([]);
    });

    it('querydr cộng trước, IPN cùng vnp_TransactionNo tới sau → 02, không ghi gì', async () => {
      const t = await dueTopUp(3);
      script.set(t.ref, PAID);
      await run();
      const no = String((await topUpRow(t.topUpId))['gateway_transaction_no']);
      const before = await topUpRow(t.topUpId);
      expect((await service.applyPaymentResult(ipn(t, { vnp_TransactionNo: no }))).RspCode).toBe(
        '02',
      );
      expect(await topUpRow(t.topUpId)).toEqual(before);
      expect(await creditRows(t.topUpId)).toBe(1);
    });

    it('IPN chưa ngã ngũ trong lúc lease → không làm mất lease, querydr vẫn ghi kết quả', async () => {
      const t = await dueTopUp(3);
      const g = gated(PAID);
      script.set(t.ref, g.handler);
      const sweep = run();
      await g.inside;
      expect(
        (await service.applyPaymentResult(ipn(t, { vnp_TransactionStatus: '01' }))).RspCode,
      ).toBe('00');
      g.open();
      await sweep;
      expect((await topUpRow(t.topUpId))['status']).toBe('credited');
      expect(await creditRows(t.topUpId)).toBe(1);
    });

    it('giữ chỗ chồng nhau: tx1 của A còn mở → runner B không chờ khoá, không lấy dòng A đang giữ', async () => {
      const t = await dueTopUp(3);
      script.set(t.ref, PAID);
      const a = await db.$client.connect();
      const db2 = createDb(DATABASE_URL!);
      try {
        await a.query('BEGIN');
        const [held] = await claimDue(a, {
          table: 'top_ups',
          statuses: ['pending'],
          leaseMs: 60_000,
          limit: 1,
        });
        expect(held?.id).toBe(t.topUpId);
        const b = await Promise.race([
          run(makeService(db2)),
          new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), WAIT_MS)),
        ]);
        expect(b).toBe(0);
        expect(calls).toHaveLength(0);
      } finally {
        await a.query('ROLLBACK');
        a.release();
        await db2.$client.end();
      }
      expect((await topUpRow(t.topUpId))['status']).toBe('pending');
    });

    it('hai runner song song trên hai pool, cùng top-up → querydr gọi một lần, cộng đúng một lần', async () => {
      const t = await dueTopUp(3);
      const g = gated(PAID);
      script.set(t.ref, g.handler);
      const db2 = createDb(DATABASE_URL!);
      try {
        const other = makeService(db2);
        const a = run();
        await g.inside;
        // B chạy trong lúc A đang giữ lease và chờ querydr.
        const b = await Promise.race([
          run(other),
          new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), WAIT_MS)),
        ]);
        expect(b).toBe(0);
        g.open();
        expect(await a).toBe(1);
      } finally {
        await db2.$client.end();
      }
      expect(calls).toHaveLength(1);
      expect(await creditRows(t.topUpId)).toBe(1);
      expect(await balance(t.driverId)).toBe(100_000);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('Phần 8b: querydr paid mà không cộng được → failed + khoản trễ (STM-4 #8)', () => {
    const logSpy = () => Logger.prototype.log as unknown as jest.SpyInstance;

    it('querydr paid + tài khoản closed → failed + khoản trễ; không giữ chỗ lại, querydr chỉ gọi một lần qua nhiều lượt quét', async () => {
      const t = await dueTopUp(3);
      await q("UPDATE credit_accounts SET status='closed', closed_at=now() WHERE driver_id=$1", [
        t.driverId,
      ]);
      script.set(t.ref, PAID);
      expect(await run()).toBe(1);
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({
        status: 'failed',
        next_attempt_at: null,
        late_gateway_ref: String(txn),
        late_amount_vnd: String(t.amountPaidVnd),
        gateway_transaction_no: null,
      });
      expect(row['completed_at']).not.toBeNull();
      expect(await balance(t.driverId)).toBe(0);
      expect(await creditRows(t.topUpId)).toBe(0);
      // Các lượt sau: dòng đã rời pending, next_attempt_at NULL → không ai giữ chỗ / gọi lại.
      expect(await run()).toBe(0);
      expect(await run()).toBe(0);
      expect(calls).toHaveLength(1);
      expect(logged(errorSpy, 'payment_not_creditable')).toEqual([
        {
          event: 'payment_not_creditable',
          top_up_id: t.topUpId,
          gateway_reference: t.ref,
          reason: 'account_closed',
          vnp_TransactionNo: String(txn),
          amount_paid_vnd: t.amountPaidVnd,
          late_amount_vnd: t.amountPaidVnd,
          source: 'querydr',
        },
      ]);
      expect(logged(logSpy(), 'querydr_applied')).toEqual([
        {
          event: 'querydr_applied',
          top_up_id: t.topUpId,
          gateway_reference: t.ref,
          outcome: 'not_creditable',
          vnp_TransactionNo: String(txn),
          reason: 'account_closed',
          amount_paid_vnd: t.amountPaidVnd,
          late_amount_vnd: t.amountPaidVnd,
          source: 'querydr',
        },
      ]);
    });

    it('querydr paid sai số tiền → failed ngay lần đầu (không hẹn lại), late_amount_vnd = số thực trừ; IPN cùng vnp_TransactionNo tới sau → 02', async () => {
      const t = await dueTopUp(3, 100_000);
      script.set(t.ref, reply({ vnp_Amount: String(80_000 * 100) }));
      expect(await run()).toBe(1);
      const no = String(txn);
      expect(await topUpRow(t.topUpId)).toMatchObject({
        status: 'failed',
        next_attempt_at: null,
        late_gateway_ref: no,
        late_amount_vnd: '80000',
      });
      expect(calls).toHaveLength(1);
      expect(logged(errorSpy, 'payment_not_creditable')).toEqual([
        expect.objectContaining({ reason: 'amount_mismatch', late_amount_vnd: 80_000 }),
      ]);
      const before = await topUpRow(t.topUpId);
      expect(
        (
          await service.applyPaymentResult(
            ipn(t, { vnp_TransactionNo: no, vnp_Amount: String(80_000 * 100) }),
          )
        ).RspCode,
      ).toBe('02');
      expect(await topUpRow(t.topUpId)).toEqual(before);
    });

    it('querydr paid → log querydr_applied (credited) sau commit; querydr_result paid có amount_vnd', async () => {
      const t = await dueTopUp(3);
      script.set(t.ref, PAID);
      await run();
      expect(logged(logSpy(), 'querydr_applied')).toEqual([
        {
          event: 'querydr_applied',
          top_up_id: t.topUpId,
          gateway_reference: t.ref,
          outcome: 'credited',
          vnp_TransactionNo: String(txn),
          amount_paid_vnd: t.amountPaidVnd,
          source: 'querydr',
        },
      ]);
      expect(logged(logSpy(), 'querydr_result')).toEqual([
        expect.objectContaining({ kind: 'paid', amount_vnd: t.amountPaidVnd }),
      ]);
    });

    it('response không chữ ký RC 94 ("Request is duplicated") → unresolved/signature, log có unverified_response_code, không có chữ ký', async () => {
      const t = await dueTopUp(3);
      script.set(
        t.ref,
        async () =>
          new Response(
            JSON.stringify({ vnp_ResponseCode: '94', vnp_Message: 'Request is duplicated' }),
            { status: 200 },
          ),
      );
      await run();
      expect((await topUpRow(t.topUpId))['status']).toBe('pending');
      const logs = logged(warnSpy, 'querydr_result');
      expect(logs).toEqual([
        expect.objectContaining({
          kind: 'unresolved',
          reason: 'signature',
          response_code: null,
          unverified_response_code: '94',
          unverified_message: 'Request is duplicated',
          has_secure_hash: false,
        }),
      ]);
      expect(JSON.stringify(logs)).not.toContain('SecureHash');
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('recheckTopUp — "Kiểm tra lại" của Admin (chốt Khang 14/11)', () => {
    /** Top-up đã hết lịch với exception_kind cho trước (qua vòng quét thật). */
    async function unresolved(kind: '04' | '07' = '04'): Promise<Made> {
      const t = await dueTopUp(61);
      script.set(t.ref, TS(kind));
      await run();
      expect((await topUpRow(t.topUpId))['exception_kind']).toBe(`unresolved_${kind}`);
      calls = [];
      return t;
    }
    const money = async (t: Made) => ({
      status: (await topUpRow(t.topUpId))['status'],
      balance: await balance(t.driverId),
      credit: await creditRows(t.topUpId),
    });

    it('paid → khoản trễ (late_*), exception_reviewed_at; không đổi status / số dư; gọi lặp → not_eligible', async () => {
      const t = await unresolved('07');
      const before = await money(t);
      script.set(t.ref, PAID);
      const after = jest.spyOn(
        service as unknown as { afterPaymentCommitted: (r: unknown) => Promise<void> },
        'afterPaymentCommitted',
      );
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'late_payment_recorded' });
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({
        status: 'expired',
        exception_kind: 'unresolved_07',
        late_gateway_ref: String(txn),
        late_amount_vnd: String(t.amountPaidVnd),
      });
      expect(row['exception_reviewed_at']).not.toBeNull();
      expect(row['late_paid_at']).toEqual(new Date('2026-11-13T03:35:00Z'));
      expect(await money(t)).toEqual(before);
      expect(after).toHaveBeenCalledWith({ topUpId: t.topUpId, outcome: 'late_payment' });
      expect(await service.recheckTopUp(t.topUpId)).toEqual({
        result: 'not_eligible',
        reason: 'already_reviewed',
      });
    });

    it('Phần 8b: paid sai số tiền → late_payment_recorded, khoản trễ = số thực trừ, exception_reviewed_at, vẫn expired; log querydr_applied (recheck)', async () => {
      const t = await unresolved();
      const before = await money(t);
      script.set(t.ref, reply({ vnp_Amount: String(30_000 * 100) }));
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'late_payment_recorded' });
      const row = await topUpRow(t.topUpId);
      expect(row).toMatchObject({
        status: 'expired',
        late_gateway_ref: String(txn),
        late_amount_vnd: '30000',
      });
      expect(row['exception_reviewed_at']).not.toBeNull();
      expect(await money(t)).toEqual(before);
      // unresolved() đã chạy vòng quét (querydr_applied expired); chỉ xét dòng của recheck.
      expect(
        logged(Logger.prototype.log as unknown as jest.SpyInstance, 'querydr_applied').filter(
          (l) => l['source'] === 'recheck',
        ),
      ).toEqual([
        expect.objectContaining({
          top_up_id: t.topUpId,
          outcome: 'late_payment',
          late_amount_vnd: 30_000,
          source: 'recheck',
        }),
      ]);
    });

    it('Phần 8b bổ sung: expired + unresolved_04, recheck paid mâu thuẫn → dòng source = recheck, exception_kind giữ, exception_reviewed_at vẫn NULL', async () => {
      const t = await unresolved('04');
      expect((await service.applyPaymentResult(ipn(t))).RspCode).toBe('00'); // khoản trễ
      const before = await topUpRow(t.topUpId);
      script.set(t.ref, reply({ vnp_Amount: String(40_000 * 100) }));
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'conflicting_result' });
      expect(await topUpRow(t.topUpId)).toEqual(before);
      expect(before).toMatchObject({
        exception_kind: 'unresolved_04',
        exception_reviewed_at: null,
      });
      expect(
        await q(
          `SELECT gateway_transaction_no, amount_vnd, source, reason
           FROM top_up_payment_conflicts WHERE top_up_id=$1`,
          [t.topUpId],
        ),
      ).toEqual([
        {
          gateway_transaction_no: String(txn),
          amount_vnd: '40000',
          source: 'recheck',
          reason: 'extra_payment',
        },
      ]);
      expect(logged(errorSpy, 'recheck_conflicting_result')).toEqual([
        expect.objectContaining({ inserted: true, reason: 'extra_payment' }),
      ]);
    });

    it('IPN đã ghi khoản trễ cùng số trước lúc recheck → already_recorded, không ghi lần hai, đánh dấu đã xem', async () => {
      const t = await unresolved();
      const p = ipn(t);
      expect((await service.applyPaymentResult(p)).RspCode).toBe('00');
      const late = await topUpRow(t.topUpId);
      script.set(t.ref, reply({ vnp_TransactionNo: p['vnp_TransactionNo'] }));
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'already_recorded' });
      const row = await topUpRow(t.topUpId);
      expect(row['late_gateway_ref']).toBe(late['late_gateway_ref']);
      expect(row['late_paid_at']).toEqual(late['late_paid_at']);
      expect(row['exception_reviewed_at']).not.toBeNull();
    });

    it('paid với số khác khoản trễ đã ghi → conflicting_result, không ghi gì, log error', async () => {
      const t = await unresolved();
      expect((await service.applyPaymentResult(ipn(t))).RspCode).toBe('00');
      const before = await topUpRow(t.topUpId);
      script.set(t.ref, PAID);
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'conflicting_result' });
      expect(await topUpRow(t.topUpId)).toEqual(before);
      expect(logged(errorSpy, 'recheck_conflicting_result')).toHaveLength(1);
    });

    it.each([
      ['failed', FAILED],
      ['not_found', NOT_FOUND],
    ])('%s → not_paid, exception_reviewed_at, không đổi gì khác', async (_n, h) => {
      const t = await unresolved();
      const before = await topUpRow(t.topUpId);
      script.set(t.ref, h);
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'not_paid' });
      const row = await topUpRow(t.topUpId);
      expect(row['exception_reviewed_at']).not.toBeNull();
      expect({ ...row, exception_reviewed_at: null, updated_at: null }).toEqual({
        ...before,
        updated_at: null,
      });
    });

    it('unresolved → still_unresolved kèm RC / TS / lý do, không ghi gì', async () => {
      const t = await unresolved();
      const before = await topUpRow(t.topUpId);
      script.set(t.ref, TS('04'));
      expect(await service.recheckTopUp(t.topUpId)).toEqual({
        result: 'still_unresolved',
        reason: 'transaction_status',
        responseCode: '00',
        transactionStatus: '04',
      });
      script.delete(t.ref);
      expect(await service.recheckTopUp(t.topUpId)).toEqual({
        result: 'still_unresolved',
        reason: 'network',
      });
      expect(await topUpRow(t.topUpId)).toEqual(before);
    });

    it('not_eligible (không gọi querydr): không có / pending / credited loyalty_error / expired không exception_kind', async () => {
      expect(await service.recheckTopUp(999_999)).toEqual({
        result: 'not_eligible',
        reason: 'not_found',
      });
      const pending = await dueTopUp(3);
      await q("UPDATE top_ups SET next_attempt_at = now() + interval '1 day' WHERE id=$1", [
        pending.topUpId,
      ]);
      expect(await service.recheckTopUp(pending.topUpId)).toEqual({
        result: 'not_eligible',
        reason: 'not_expired',
      });
      const d = await newDriver();
      await earn(d, 1000);
      const le = await dueTopUp(3, 100_000, 600, d);
      await q(
        'UPDATE loyalty_accounts SET points_balance = points_balance + 7 WHERE driver_id=$1',
        [d],
      );
      script.set(le.ref, PAID);
      await run();
      expect((await topUpRow(le.topUpId))['exception_kind']).toBe('loyalty_error');
      expect(await service.recheckTopUp(le.topUpId)).toEqual({
        result: 'not_eligible',
        reason: 'not_expired',
      });
      const plain = await dueTopUp(3);
      script.set(plain.ref, NOT_FOUND);
      await run();
      expect(await service.recheckTopUp(plain.topUpId)).toEqual({
        result: 'not_eligible',
        reason: 'no_unresolved_exception',
      });
      calls = [];
      await service.recheckTopUp(plain.topUpId);
      expect(calls).toHaveLength(0);
    });

    it('điều kiện đổi giữa lúc đọc và lúc khoá (Admin khác đã xem) → not_eligible, không ghi khoản trễ', async () => {
      const t = await unresolved();
      const g = gated(PAID);
      script.set(t.ref, g.handler);
      const pending = service.recheckTopUp(t.topUpId);
      await g.inside;
      await q('UPDATE top_ups SET exception_reviewed_at = now() WHERE id=$1', [t.topUpId]);
      g.open();
      expect(await pending).toEqual({ result: 'not_eligible', reason: 'already_reviewed' });
      expect((await topUpRow(t.topUpId))['late_gateway_ref']).toBeNull();
    });

    it('IPN ghi khoản trễ cùng số trong lúc recheck chờ querydr → already_recorded, một khoản trễ', async () => {
      const t = await unresolved();
      const p = ipn(t);
      const g = gated(reply({ vnp_TransactionNo: p['vnp_TransactionNo'] }));
      script.set(t.ref, g.handler);
      const pending = service.recheckTopUp(t.topUpId);
      await g.inside;
      expect((await service.applyPaymentResult(p)).RspCode).toBe('00');
      g.open();
      expect(await pending).toEqual({ result: 'already_recorded' });
      expect((await topUpRow(t.topUpId))['late_gateway_ref']).toBe(p['vnp_TransactionNo']);
    });

    it('VNPay chưa cấu hình → payment_unconfigured, không ghi gì', async () => {
      const t = await unresolved();
      const before = await topUpRow(t.topUpId);
      await expect(makeService(db, false).recheckTopUp(t.topUpId)).rejects.toMatchObject({
        code: 'payment_unconfigured',
      });
      expect(await topUpRow(t.topUpId)).toEqual(before);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe('Phần 7: hoá đơn theo kết quả querydr / recheck và thuế suất theo completed_at', () => {
    const invoices = (topUpId: number) =>
      q(
        `SELECT status::text, amount_vnd, vat_rate, vat_amount_vnd FROM e_invoices
         WHERE top_up_id=$1`,
        [topUpId],
      );

    it('querydr paid → credited, đúng một hoá đơn requested với số thực thu', async () => {
      const t = await dueTopUp(3, 100_000);
      script.set(t.ref, PAID);
      expect(await run()).toBe(1);
      expect((await topUpRow(t.topUpId))['status']).toBe('credited');
      expect(await invoices(t.topUpId)).toEqual([
        { status: 'requested', amount_vnd: '100000', vat_rate: 10, vat_amount_vnd: '9091' },
      ]);
    });

    it('querydr paid có dùng điểm → amount_vnd = amount_paid_vnd', async () => {
      const d = await newDriver();
      await earn(d, 1000);
      const t = await dueTopUp(3, 100_000, 600, d);
      script.set(t.ref, PAID);
      expect(await run()).toBe(1);
      expect(await invoices(t.topUpId)).toEqual([
        expect.objectContaining({ amount_vnd: '94000', vat_amount_vnd: '8545' }),
      ]);
    });

    it.each([
      ['not_found → expired', () => NOT_FOUND, 'expired'],
      ['failed → failed', () => FAILED, 'failed'],
      [
        'paid sai số tiền (#8) → failed + khoản trễ',
        () => reply({ vnp_Amount: '8000000' }),
        'failed',
      ],
    ] as const)('querydr %s: không hoá đơn', async (_label, handler, status) => {
      const t = await dueTopUp(3, 100_000);
      script.set(t.ref, handler());
      expect(await run()).toBe(1);
      expect((await topUpRow(t.topUpId))['status']).toBe(status);
      expect(await invoices(t.topUpId)).toEqual([]);
    });

    it('recheck paid → late_payment_recorded (top-up vẫn expired): không hoá đơn', async () => {
      const t = await dueTopUp(61);
      script.set(t.ref, TS('04'));
      await run();
      expect((await topUpRow(t.topUpId))['exception_kind']).toBe('unresolved_04');
      script.set(t.ref, PAID);
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'late_payment_recorded' });
      expect(await invoices(t.topUpId)).toEqual([]);
    });

    it.each([
      ['2026-12-31T23:59:59.999+07:00', 8, '7407'],
      ['2027-01-01T00:00:00+07:00', 10, '9091'],
    ])(
      'requestForTopUp: completed_at = %s → vat_rate %i (theo thời điểm thu tiền, không theo now())',
      async (completedAt, rate, vat) => {
        const t = await dueTopUp(3, 100_000);
        const c = await db.$client.connect();
        try {
          await c.query('BEGIN');
          await c.query(
            `UPDATE top_ups SET status='credited', completed_at=$2::timestamptz,
               gateway_transaction_no=$3, next_attempt_at=NULL, updated_at=now() WHERE id=$1`,
            [t.topUpId, completedAt, nextTxn()],
          );
          await new EInvoiceService(db, {
            createInvoice: jest.fn(),
            adjustInvoice: jest.fn(),
          }).requestForTopUp(c, t.topUpId);
          await c.query('COMMIT');
        } finally {
          c.release();
        }
        expect(await invoices(t.topUpId)).toEqual([
          { status: 'requested', amount_vnd: '100000', vat_rate: rate, vat_amount_vnd: vat },
        ]);
      },
    );
  });

  // T233 (migration 0050): nguồn của chuyển pending → … từ querydr: kết quả dứt khoát là `querydr`;
  // hết lịch (unresolved_04/07) và hết lượt giữ chỗ (retry_exhausted) là `expire`. Recheck không đổi
  // trạng thái nên không thêm dòng.
  describe('T233: payment_status_events của querydr / hết hạn / recheck', () => {
    const events = (topUpId: number) =>
      q(
        `SELECT from_status, to_status, source::text AS source, actor_user_id::int AS actor
         FROM payment_status_events WHERE kind = 'top_up' AND ref_id = $1 ORDER BY id`,
        [topUpId],
      );
    const after = (t: Made, to: string, source: string) => [
      { from_status: null, to_status: 'pending', source: 'create', actor: t.driverId },
      { from_status: 'pending', to_status: to, source, actor: null },
    ];

    it.each([
      ['paid → credited', () => PAID, 'credited'],
      ['failed → failed', () => FAILED, 'failed'],
      ['not_found (RC 91) → expired (#4)', () => NOT_FOUND, 'expired'],
    ])('T233-E10 querydr %s: nguồn querydr, actor NULL', async (_name, h, to) => {
      const t = await dueTopUp();
      script.set(t.ref, h());
      await run();
      expect(await events(t.topUpId)).toEqual(after(t, to, 'querydr'));
    });

    it('T233-E11 chưa ngã ngũ (TS 01) không thêm dòng; hết lịch TS 04 → expired, nguồn expire; recheck paid (khoản trễ) không thêm dòng', async () => {
      const waiting = await dueTopUp(3);
      script.set(waiting.ref, TS('01'));
      await run();
      expect(await events(waiting.topUpId)).toHaveLength(1);

      const t = await dueTopUp(61);
      script.set(t.ref, TS('04'));
      await run();
      expect(await events(t.topUpId)).toEqual(after(t, 'expired', 'expire'));
      script.set(t.ref, PAID);
      expect(await service.recheckTopUp(t.topUpId)).toEqual({ result: 'late_payment_recorded' });
      expect(await events(t.topUpId)).toEqual(after(t, 'expired', 'expire'));
    });

    it('T233-E12 hết lượt giữ chỗ (retry_exhausted) → expired, nguồn expire', async () => {
      const t = await dueTopUp(3);
      script.set(t.ref, TS('01'));
      const spy = jest
        .spyOn(service as unknown as { timeoutResult: () => Promise<unknown> }, 'timeoutResult')
        .mockRejectedValue(new Error('lỗi lặp ở tx2'));
      for (let i = 1; i <= 6; i++) {
        expect(await run()).toBe(1);
        if (i <= 5)
          await q(
            "UPDATE top_ups SET next_attempt_at = now() - interval '1 second' WHERE id = $1",
            [t.topUpId],
          );
      }
      spy.mockRestore();
      expect((await topUpRow(t.topUpId))['exception_kind']).toBe('retry_exhausted');
      expect(await events(t.topUpId)).toEqual(after(t, 'expired', 'expire'));
    });
  });
});
