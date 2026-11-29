/**
 * Token của link xem hoá đơn PDF (T32 Phần 14, decisions D5).
 *
 * Vì sao tồn tại: tài xế mở hoá đơn bằng trình duyệt ngoài (như `payment_url`), không gửi được
 * JWT. App gọi `POST …/top-ups/{id}/invoice-link` (có JWT) để lấy một link sống 5 phút; route file
 * (`GET …/billing/e-invoices/file?t=…`) chỉ tin token này, rồi vẫn kiểm lại chủ / trạng thái trong
 * DB lúc mở.
 *
 * Dạng: `base64url(JSON {v:1, inv, drv, exp}) + "." + base64url(HMAC-SHA256(khoá, phần trước))`.
 * Khoá dẫn xuất từ khoá JWT tài xế (`DRIVER_API_JWT_SECRET_BASE64`) bằng HMAC với nhãn cố định:
 * không cần biến môi trường mới, và khoá khác khoá JWT nên token link không dùng được như JWT.
 * Token dùng lại được trong hạn (trình duyệt có thể gọi lại). Token nằm trên query string: không
 * ghi URL có token vào log.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Hạn của link: 5 phút. */
export const INVOICE_LINK_TTL_S = 300;
/** Độ dài tối đa của token nhận vào (token thật ~150 ký tự). */
export const INVOICE_LINK_MAX_LENGTH = 512;
const KEY_LABEL = 'powerme/e-invoice-link/v1';
const TOKEN_FORMAT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;
const ID = /^[1-9][0-9]{0,18}$/;
const PAYLOAD_KEYS = ['drv', 'exp', 'inv', 'v'];

export type InvoiceLinkCheck =
  { ok: true; inv: string; drv: string } | { ok: false; reason: 'invalid' | 'expired' };

/** Khoá ký link = HMAC-SHA256(khoá JWT tài xế, nhãn cố định). */
export function invoiceLinkKey(jwtSecret: Uint8Array): Buffer {
  return createHmac('sha256', jwtSecret).update(KEY_LABEL).digest();
}

function sign(key: Buffer, body: string): string {
  return createHmac('sha256', key).update(body).digest('base64url');
}

/** Ký link cho hoá đơn `inv` (`e_invoices.id`) của tài xế `drv` (`users.id`). */
export function signInvoiceLink(
  key: Buffer,
  p: { inv: string; drv: string },
  nowMs: number,
): { token: string; expiresAt: Date } {
  const exp = Math.floor(nowMs / 1000) + INVOICE_LINK_TTL_S;
  const body = Buffer.from(JSON.stringify({ v: 1, inv: p.inv, drv: p.drv, exp })).toString(
    'base64url',
  );
  return { token: `${body}.${sign(key, body)}`, expiresAt: new Date(exp * 1000) };
}

const isId = (v: unknown): v is string =>
  typeof v === 'string' && ID.test(v) && BigInt(v) <= 9223372036854775807n;

/**
 * Kiểm token: dạng → chữ ký (so chuỗi base64url bằng `timingSafeEqual`, để ký tự cuối có bit thừa
 * cũng bị bắt) → payload → hạn. Hạn chỉ xét sau khi chữ ký đúng: token giả không dò được hạn.
 */
export function verifyInvoiceLink(key: Buffer, token: string, nowMs: number): InvoiceLinkCheck {
  const invalid = { ok: false, reason: 'invalid' } as const;
  if (typeof token !== 'string' || token.length > INVOICE_LINK_MAX_LENGTH) return invalid;
  if (!TOKEN_FORMAT.test(token)) return invalid;
  const [body, mac] = token.split('.') as [string, string];
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(sign(key, body)))) return invalid;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return invalid;
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return invalid;
  const p = payload as Record<string, unknown>;
  if (Object.keys(p).sort().join(',') !== PAYLOAD_KEYS.join(',')) return invalid;
  if (p['v'] !== 1 || !isId(p['inv']) || !isId(p['drv'])) return invalid;
  const exp = p['exp'];
  if (typeof exp !== 'number' || !Number.isSafeInteger(exp)) return invalid;
  if (exp * 1000 <= nowMs) return { ok: false, reason: 'expired' };
  return { ok: true, inv: p['inv'], drv: p['drv'] };
}
