/**
 * Unit test token link xem hoá đơn (T32 Phần 14, D5): ký / kiểm HMAC-SHA256, hạn 5 phút, khoá dẫn
 * xuất từ khoá JWT tài xế. Hàm thuần, không DB, đồng hồ truyền vào.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';
import {
  INVOICE_LINK_TTL_S,
  invoiceLinkKey,
  signInvoiceLink,
  verifyInvoiceLink,
} from './e-invoice-link.js';

const JWT_SECRET = randomBytes(32);
const KEY = invoiceLinkKey(JWT_SECRET);
const NOW = Date.parse('2026-11-29T03:00:00Z');

/** Token có payload tuỳ ý, ký đúng bằng `key` (để kiểm phần kiểm payload sau chữ ký). */
function forge(payload: unknown, key: Buffer = KEY): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
}

/** Đổi ký tự ở vị trí `i` sang ký tự base64url khác. */
function flip(token: string, i: number): string {
  const c = token[i] === 'A' ? 'B' : 'A';
  return token.slice(0, i) + c + token.slice(i + 1);
}

describe('token link xem hoá đơn (T32 Phần 14)', () => {
  it('ký rồi kiểm → đúng inv / drv; hạn = now + 300 s', () => {
    const { token, expiresAt } = signInvoiceLink(KEY, { inv: '42', drv: '7' }, NOW);
    expect(INVOICE_LINK_TTL_S).toBe(300);
    expect(expiresAt.getTime()).toBe(NOW + 300_000);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(verifyInvoiceLink(KEY, token, NOW)).toEqual({ ok: true, inv: '42', drv: '7' });
    // Dùng lại được trong hạn.
    expect(verifyInvoiceLink(KEY, token, NOW + 299_000)).toMatchObject({ ok: true });
  });

  it('sửa 1 ký tự ở payload hoặc ở chữ ký (kể cả ký tự cuối) → invalid', () => {
    const { token } = signInvoiceLink(KEY, { inv: '42', drv: '7' }, NOW);
    const dot = token.indexOf('.');
    for (const i of [0, dot - 1, dot + 1, token.length - 1])
      expect(verifyInvoiceLink(KEY, flip(token, i), NOW)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('hết hạn → expired; hết hạn mà chữ ký sai → invalid (không lộ hạn cho token giả)', () => {
    const { token } = signInvoiceLink(KEY, { inv: '42', drv: '7' }, NOW);
    expect(verifyInvoiceLink(KEY, token, NOW + 300_000)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyInvoiceLink(KEY, flip(token, token.length - 1), NOW + 900_000)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it.each([
    ['v = 2', { v: 2, inv: '42', drv: '7', exp: NOW / 1000 + 60 }],
    ['thiếu inv', { v: 1, drv: '7', exp: NOW / 1000 + 60 }],
    ['thiếu exp', { v: 1, inv: '42', drv: '7' }],
    ['drv không phải id', { v: 1, inv: '42', drv: 'abc', exp: NOW / 1000 + 60 }],
    ['inv là số', { v: 1, inv: 42, drv: '7', exp: NOW / 1000 + 60 }],
    ['exp không nguyên', { v: 1, inv: '42', drv: '7', exp: 1.5 }],
    ['trường lạ', { v: 1, inv: '42', drv: '7', exp: NOW / 1000 + 60, admin: true }],
    ['không phải object', [1, '42', '7']],
  ])('ký đúng nhưng payload sai (%s) → invalid', (_name, payload) => {
    expect(verifyInvoiceLink(KEY, forge(payload), NOW)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('sai dạng / quá dài / rỗng → invalid', () => {
    for (const t of ['', 'abc', 'a.b', `${'a'.repeat(600)}.${'b'.repeat(43)}`, 'a b.c'])
      expect(verifyInvoiceLink(KEY, t, NOW)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('khoá dẫn xuất khác khoá JWT gốc: token ký bằng khoá gốc không qua; JWT không dùng làm link', async () => {
    expect(KEY.equals(JWT_SECRET)).toBe(false);
    expect(KEY).toHaveLength(32);
    // Cùng khoá JWT → cùng khoá dẫn xuất (xác định); khoá JWT khác → khoá khác.
    expect(invoiceLinkKey(JWT_SECRET).equals(KEY)).toBe(true);
    expect(invoiceLinkKey(randomBytes(32)).equals(KEY)).toBe(false);
    const raw = Buffer.from(JWT_SECRET);
    const signedWithRoot = forge({ v: 1, inv: '42', drv: '7', exp: NOW / 1000 + 60 }, raw);
    expect(verifyInvoiceLink(KEY, signedWithRoot, NOW)).toEqual({ ok: false, reason: 'invalid' });
    const jwt = await new SignJWT({ sub: '7', role: 'driver' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(KEY);
    expect(verifyInvoiceLink(KEY, jwt, NOW)).toEqual({ ok: false, reason: 'invalid' });
  });
});
