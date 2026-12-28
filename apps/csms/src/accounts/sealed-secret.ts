/**
 * Mật khẩu ban đầu trong hàng đợi email chào mừng (ADR-0034): Admin đặt mật khẩu khi tạo tài khoản,
 * email gửi kèm mật khẩu đó, nhưng dòng `account_emails` không được giữ mật khẩu ở dạng rõ.
 *
 * AES-256-GCM, khoá dẫn xuất (HKDF-SHA256) từ `DASHBOARD_JWT_SECRET_BASE64` với nhãn riêng, nên không
 * cần biến môi trường mới và khoá này không dùng được để ký JWT. Không có biến đó (test dựng tay) →
 * khoá ngẫu nhiên theo tiến trình: email chưa gửi trước khi khởi động lại sẽ không mở được và bị
 * `failed` (`sealed_secret_unreadable`), Admin báo mật khẩu cho người dùng bằng cách khác.
 *
 * Bên gửi xoá bản mã khỏi dòng ngay khi email kết thúc (gửi xong, lỗi hẳn, huỷ, hết hạn).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const INFO = 'powerme account-email initial-password v1';
const PREFIX = 'v1.';
let cached: { source: string | undefined; key: Buffer } | null = null;

function key(): Buffer {
  const source = process.env['DASHBOARD_JWT_SECRET_BASE64'] || undefined;
  if (cached && cached.source === source) return cached.key;
  const k = source
    ? Buffer.from(hkdfSync('sha256', Buffer.from(source, 'base64'), Buffer.alloc(0), INFO, 32))
    : randomBytes(32);
  cached = { source, key: k };
  return k;
}

export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

/** null: không phải bản mã của tiến trình / khoá này (bị sửa, khoá đổi, khởi động lại không có khoá). */
export function unsealSecret(sealed: unknown): string | null {
  if (typeof sealed !== 'string' || !sealed.startsWith(PREFIX)) return null;
  const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64url');
  if (raw.length < 29) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
