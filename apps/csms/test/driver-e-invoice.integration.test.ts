/**
 * T32 Phần 14 — tài xế xem hoá đơn PDF qua HTTP thật (`createDriverListener`) + Postgres (D5).
 *
 * Vì sao tồn tại: route file không dùng JWT (trình duyệt mở link), nên lớp bảo vệ là token HMAC
 * ngắn hạn + kiểm lại chủ / trạng thái trong DB lúc mở. Hỏng âm thầm có thể là: lộ hoá đơn của tài
 * xế khác, link dùng mãi, phát link cho hoá đơn chưa phát hành, header làm trình duyệt cache / dò
 * kiểu nội dung, hoặc lỗi nhà cung cấp trả 200.
 *
 * Nhà cung cấp giả tiêm vào `EInvoiceService` (không gọi SePay). Cần DATABASE_URL (DB test riêng —
 * test DROP SCHEMA public); thiếu thì cả describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { invoiceLinkKey, signInvoiceLink } from '../src/billing/e-invoice-link.js';
import {
  EInvoicePdfResult,
  EInvoiceProviderAdapter,
  StubEInvoiceProvider,
} from '../src/billing/e-invoice-provider.js';
import { EInvoiceService } from '../src/billing/e-invoice.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { TopUpService } from '../src/billing/top-up.service.js';
import { VnpayAdapter } from '../src/billing/vnpay.adapter.js';
import { createDb, Db } from '../src/db/db.module.js';
import type { DriverApiConfig } from '../src/driver/driver-auth.js';
import { createDriverListener } from '../src/driver/driver.http.js';
import type { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const secret = randomBytes(32);
const API: DriverApiConfig = {
  secret,
  issuer: 'powerme-t32p14-test',
  audience: 'powerme-driver-test',
  devAuth: false,
};
const TOP_UPS = '/api/driver/v1/billing/top-ups';
const FILE = '/api/driver/v1/billing/e-invoices/file';
const PDF = Buffer.from('%PDF-1.7\nhoá đơn giả\n%%EOF');

describeDb('T32 Phần 14: tài xế xem hoá đơn PDF qua HTTP', () => {
  let db: Db;
  const servers: Server[] = [];
  let base: string;
  let stubBase: string;
  let proxyBase: string;
  let seq = 0;
  /** Kết quả tải của nhà cung cấp giả; mặc định trả PDF. */
  let download: () => Promise<EInvoicePdfResult> = async () => ({ kind: 'file', bytes: PDF });
  let downloads: string[] = [];
  const provider: EInvoiceProviderAdapter = {
    createInvoice: jest.fn(),
    adjustInvoice: jest.fn(),
    downloadPdf: (key) => {
      downloads.push(key);
      return download();
    },
  };

  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];

  async function newDriver(): Promise<string> {
    seq += 1;
    const id = String(
      (
        await q(
          "INSERT INTO users(email,full_name,role) VALUES($1,'Nguyễn Văn Thử','driver') RETURNING id",
          [`p14-${seq}@t32.test`],
        )
      )[0]!['id'],
    );
    await q(
      "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'test-v1',now())",
      [id],
    );
    return id;
  }

  /** Top-up `credited` của tài xế (tạo ví nếu chưa có) + hoá đơn ở `status` (null = chưa có hoá đơn). */
  async function topUp(
    driver: string,
    status: 'issued' | 'requested' | 'failed' | 'needs_review' | null,
  ): Promise<{ topUpId: string; invoiceId: string | null }> {
    seq += 1;
    await q('INSERT INTO credit_accounts(driver_id) VALUES($1) ON CONFLICT DO NOTHING', [driver]);
    const acc = (await q('SELECT id FROM credit_accounts WHERE driver_id=$1', [driver]))[0]!['id'];
    const topUpId = String(
      (
        await q(
          `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
             status, gateway_transaction_no, idempotency_key, expires_at, completed_at)
           VALUES ($1, $2, 100000, 100000, 'credited', $3, $4, now() + interval '10 minutes', now())
           RETURNING id`,
          [`P14REF${seq}`, acc, String(70_000_000 + seq), `p14-${seq}`],
        )
      )[0]!['id'],
    );
    if (status === null) return { topUpId, invoiceId: null };
    const issued = status === 'issued';
    const invoiceId = String(
      (
        await q(
          `INSERT INTO e_invoices (top_up_id, status, amount_vnd, vat_rate, vat_amount_vnd,
             invoice_no, issued_at, next_attempt_at)
           VALUES ($1, $2::e_invoice_status, 100000, 8, 7407, $3, $4, $5)
           RETURNING id`,
          [
            topUpId,
            status,
            issued ? `C26TSE-${900_000 + seq}` : null,
            issued ? new Date() : null,
            status === 'requested' || status === 'failed' ? new Date() : null,
          ],
        )
      )[0]!['id'],
    );
    return { topUpId, invoiceId };
  }

  async function jwt(sub: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ sub, iat: now, exp: now + 600, role: 'driver' })
      .setIssuer(API.issuer!)
      .setAudience(API.audience!)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(secret);
  }

  async function listen(
    eInvoices: EInvoiceService | undefined,
    config: DriverApiConfig = API,
  ): Promise<string> {
    const ledger = new CreditLedgerService(db);
    const topUps = new TopUpService(
      db,
      ledger,
      new LoyaltyService({ pointsExpiryMonths: 12 }),
      new VnpayAdapter({
        configured: true,
        tmnCode: 'TESTTMN1',
        hashSecret: 'TESTSECRETNOTREAL',
        payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
        returnUrl: 'http://localhost:3000/billing/vnpay/return',
      }),
    );
    const server = createServer(
      createDriverListener(db, {} as DriverChargingService, config, undefined, undefined, {
        topUps,
        eInvoices,
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const get = async (path: string, driver: string, at = base) =>
    fetch(`${at}${path}`, { headers: { authorization: `Bearer ${await jwt(driver)}` } });
  const link = async (topUpId: string, driver: string, at = base, headers = {}) =>
    fetch(`${at}${TOP_UPS}/${topUpId}/invoice-link`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await jwt(driver)}`, ...headers },
    });
  /** Đường dẫn + query của `url` trong response invoice-link (gọi lại đúng server test). */
  const pathOf = (url: string) => {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  };
  const errorCode = async (res: Response) => ((await res.json()) as { error: string }).error;

  beforeAll(async () => {
    db = createDb(DATABASE_URL as string);
    await resetAndMigrate(db.$client);
    base = await listen(new EInvoiceService(db, provider));
    stubBase = await listen(
      new EInvoiceService(db, new StubEInvoiceProvider({ mode: 'success', delayMs: 0 })),
    );
    proxyBase = await listen(new EInvoiceService(db, provider), { ...API, trustProxy: true });
  });
  beforeEach(() => {
    download = async () => ({ kind: 'file', bytes: PDF });
    downloads = [];
  });
  afterAll(async () => {
    for (const s of servers) await new Promise((r) => s.close(r));
    await db?.$client.end();
  });

  describe('GET /billing/top-ups/{id} — trường invoice', () => {
    it('chưa có hoá đơn → invoice: null', async () => {
      const d = await newDriver();
      const { topUpId } = await topUp(d, null);
      const res = await get(`${TOP_UPS}/${topUpId}`, d);
      expect(res.status).toBe(200);
      expect(((await res.json()) as Record<string, unknown>)['invoice']).toBeNull();
    });

    it('issued + provider tải được → file_available true; stub → false', async () => {
      const d = await newDriver();
      const { topUpId } = await topUp(d, 'issued');
      const body = (await (await get(`${TOP_UPS}/${topUpId}`, d)).json()) as {
        invoice: Record<string, unknown>;
      };
      expect(Object.keys(body.invoice).sort()).toEqual(
        ['file_available', 'invoice_no', 'issued_at', 'status'].sort(),
      );
      expect(body.invoice).toMatchObject({ status: 'issued', file_available: true });
      expect(String(body.invoice['invoice_no'])).toMatch(/^C26TSE-/);
      expect(Number.isNaN(Date.parse(String(body.invoice['issued_at'])))).toBe(false);
      const viaStub = (await (await get(`${TOP_UPS}/${topUpId}`, d, stubBase)).json()) as {
        invoice: Record<string, unknown>;
      };
      expect(viaStub.invoice).toMatchObject({ status: 'issued', file_available: false });
    });

    it('requested → status requested, invoice_no / issued_at null, file_available false', async () => {
      const d = await newDriver();
      const { topUpId } = await topUp(d, 'requested');
      const body = (await (await get(`${TOP_UPS}/${topUpId}`, d)).json()) as {
        invoice: Record<string, unknown>;
      };
      expect(body.invoice).toEqual({
        status: 'requested',
        invoice_no: null,
        issued_at: null,
        file_available: false,
      });
    });
  });

  describe('POST /billing/top-ups/{id}/invoice-link', () => {
    it('chủ + issued → 200 {url, expires_at}; url tuyệt đối tới route file, hạn ≈ 5 phút', async () => {
      const d = await newDriver();
      const { topUpId } = await topUp(d, 'issued');
      const before = Date.now();
      const res = await link(topUpId, d);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as { url: string; expires_at: string };
      expect(Object.keys(body).sort()).toEqual(['expires_at', 'url']);
      const u = new URL(body.url);
      expect(`${u.protocol}//${u.host}`).toBe(base);
      expect(u.pathname).toBe(FILE);
      expect([...u.searchParams.keys()]).toEqual(['t']);
      const expires = Date.parse(body.expires_at);
      expect(expires).toBeGreaterThanOrEqual(before + 299_000);
      expect(expires).toBeLessThanOrEqual(Date.now() + 301_000);
      expect(downloads).toEqual([]); // phát link không gọi nhà cung cấp
    });

    it('trust proxy + X-Forwarded-Proto: https → url https; không trust → bỏ qua header', async () => {
      const d = await newDriver();
      const { topUpId } = await topUp(d, 'issued');
      const viaProxy = (await (
        await link(topUpId, d, proxyBase, { 'x-forwarded-proto': 'https' })
      ).json()) as { url: string };
      expect(viaProxy.url.startsWith('https://127.0.0.1:')).toBe(true);
      const direct = (await (
        await link(topUpId, d, base, { 'x-forwarded-proto': 'https' })
      ).json()) as { url: string };
      expect(direct.url.startsWith('http://127.0.0.1:')).toBe(true);
    });

    it('tài xế khác → 404 not_found; top-up chưa có hoá đơn → 404 not_found', async () => {
      const owner = await newDriver();
      const other = await newDriver();
      const { topUpId } = await topUp(owner, 'issued');
      const res = await link(topUpId, other);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('not_found');
      const none = await topUp(owner, null);
      const res2 = await link(none.topUpId, owner);
      expect(res2.status).toBe(404);
      expect(await errorCode(res2)).toBe('not_found');
    });

    it.each(['requested', 'needs_review', 'failed'] as const)(
      '%s → 409 invoice_not_issued + status',
      async (status) => {
        const d = await newDriver();
        const { topUpId } = await topUp(d, status);
        const res = await link(topUpId, d);
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ error: 'invoice_not_issued', status });
      },
    );

    it('stub (không tải được file) → 404 invoice_file_unavailable', async () => {
      const d = await newDriver();
      const { topUpId } = await topUp(d, 'issued');
      const res = await link(topUpId, d, stubBase);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('invoice_file_unavailable');
    });

    it('GET → 405; không có JWT → 401', async () => {
      const d = await newDriver();
      const { topUpId } = await topUp(d, 'issued');
      const res = await get(`${TOP_UPS}/${topUpId}/invoice-link`, d);
      expect(res.status).toBe(405);
      const anon = await fetch(`${base}${TOP_UPS}/${topUpId}/invoice-link`, { method: 'POST' });
      expect(anon.status).toBe(401);
    });
  });

  describe('GET /billing/e-invoices/file?t=… (không JWT)', () => {
    async function fileLink(status: 'issued' = 'issued') {
      const d = await newDriver();
      const t = await topUp(d, status);
      const body = (await (await link(t.topUpId, d)).json()) as { url: string };
      return { driver: d, ...t, path: pathOf(body.url) };
    }
    const expectTextError = (res: Response, status: number) => {
      expect(res.status).toBe(status);
      expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('www-authenticate')).toBeNull();
    };

    it('token hợp lệ, không có Authorization → 200 PDF đủ header', async () => {
      const { path, invoiceId } = await fileLink();
      const res = await fetch(`${base}${path}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toMatch(
        /^inline; filename="hoa-don-C26TSE-\d+\.pdf"$/,
      );
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(Buffer.from(await res.arrayBuffer()).equals(PDF)).toBe(true);
      expect(downloads).toEqual([invoiceId]);
      // Dùng lại được trong hạn; mỗi lần mở đều tải lại (server không lưu PDF).
      expect((await fetch(`${base}${path}`)).status).toBe(200);
      expect(downloads).toEqual([invoiceId, invoiceId]);
    });

    it('hoá đơn đã đổi chủ sau khi phát link → 404', async () => {
      const { path, driver } = await fileLink();
      const newOwner = await newDriver(); // chưa có ví: credit_accounts.driver_id là UNIQUE
      await q('UPDATE credit_accounts SET driver_id=$1, updated_at=now() WHERE driver_id=$2', [
        newOwner,
        driver,
      ]);
      expectTextError(await fetch(`${base}${path}`), 404);
      expect(downloads).toEqual([]);
    });

    it('hoá đơn không còn issued → 404', async () => {
      const { path, invoiceId } = await fileLink();
      await q(`UPDATE e_invoices SET status='needs_review', updated_at=now() WHERE id=$1`, [
        invoiceId,
      ]);
      expectTextError(await fetch(`${base}${path}`), 404);
    });

    it('token hợp lệ nhưng server dùng stub → 404 invoice_file_unavailable', async () => {
      const { path } = await fileLink();
      const res = await fetch(`${stubBase}${path}`);
      expectTextError(res, 404);
      expect(await res.text()).toContain('invoice_file_unavailable');
    });

    it.each([
      ['transient', { kind: 'transient', message: 'sepay_network' }],
      ['data', { kind: 'data', message: 'sepay_pdf_not_found' }],
    ] as const)('nhà cung cấp lỗi %s → 502 provider_error', async (_k, result) => {
      download = async () => result;
      const { path } = await fileLink();
      const res = await fetch(`${base}${path}`);
      expectTextError(res, 502);
      expect(await res.text()).toContain('provider_error');
    });

    it('token hết hạn → 410 invoice_link_expired', async () => {
      const d = await newDriver();
      const { invoiceId } = await topUp(d, 'issued');
      const { token } = signInvoiceLink(
        invoiceLinkKey(secret),
        { inv: invoiceId!, drv: d },
        Date.now() - 301_000,
      );
      const res = await fetch(`${base}${FILE}?t=${token}`);
      expectTextError(res, 410);
      expect(await res.text()).toContain('invoice_link_expired');
      expect(downloads).toEqual([]);
    });

    it('token bị sửa / thiếu t / t lặp / query lạ → 401 invalid_invoice_link', async () => {
      const { path } = await fileLink();
      const t = new URL(`http://x${path}`).searchParams.get('t')!;
      const tampered = t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A');
      for (const p of [
        `${FILE}?t=${tampered}`,
        FILE,
        `${FILE}?t=${t}&t=${t}`,
        `${FILE}?t=${t}&x=1`,
      ]) {
        const res = await fetch(`${base}${p}`);
        expectTextError(res, 401);
        expect(await res.text()).toContain('invalid_invoice_link');
      }
      expect(downloads).toEqual([]);
    });

    it('token ký bằng khoá khác (server khác khoá JWT) → 401', async () => {
      const d = await newDriver();
      const { invoiceId } = await topUp(d, 'issued');
      const { token } = signInvoiceLink(
        invoiceLinkKey(randomBytes(32)),
        { inv: invoiceId!, drv: d },
        Date.now(),
      );
      expectTextError(await fetch(`${base}${FILE}?t=${token}`), 401);
    });

    it('POST → 405', async () => {
      const { path } = await fileLink();
      const res = await fetch(`${base}${path}`, { method: 'POST' });
      expectTextError(res, 405);
      expect(res.headers.get('allow')).toBe('GET');
    });
  });
});
