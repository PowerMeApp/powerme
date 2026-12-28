/**
 * Mật khẩu tài khoản dashboard (ADR-0034): đặt qua lời mời, đặt lại, tự đổi, hoặc Admin nhập khi tạo.
 * Băm bằng scrypt của ADR-0011 (`hashChargePointPassword`), như đăng nhập đang dùng.
 *
 * Luật: 10–128 ký tự; không trùng email, phần trước @ hay họ tên (không phân biệt hoa thường, dấu);
 * không nằm trong danh sách mật khẩu phổ biến; không chỉ một ký tự lặp lại. Mã lỗi trả về để
 * dashboard hiện đúng câu, không bao giờ kèm mật khẩu.
 */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export type PasswordProblem =
  'password_too_short' | 'password_too_long' | 'password_too_common' | 'password_contains_identity';

/** Các mật khẩu bị đoán đầu tiên (danh sách rò rỉ phổ biến), so sau khi bỏ dấu và viết thường. */
const COMMON = new Set([
  '1234567890',
  '0123456789',
  '12345678910',
  '1234567890a',
  'qwertyuiop',
  'qwerty1234',
  'qwerty12345',
  'password12',
  'password123',
  'password1234',
  'passw0rd123',
  'iloveyou12',
  'abc1234567',
  'abcd123456',
  'aa12345678',
  'admin12345',
  'admin123456',
  'administrator',
  'welcome123',
  'letmein123',
  'matkhau123',
  'matkhau1234',
  'powerme123',
  'powerme1234',
  'changeme123',
  'football123',
  '1q2w3e4r5t',
  '1qaz2wsx3edc',
  'zaq12wsxcde',
  'asdfghjkl1',
]);

/** Bỏ dấu tiếng Việt, đ → d, viết thường: so khớp không phụ thuộc cách gõ. */
export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

/** `null` = đạt. `identity`: email và họ tên của chính tài khoản. */
export function passwordProblem(
  password: string,
  identity: { email: string; fullName?: string | null },
): PasswordProblem | null {
  const length = [...password].length;
  if (length < PASSWORD_MIN) return 'password_too_short';
  if (length > PASSWORD_MAX) return 'password_too_long';
  const p = fold(password);
  if (COMMON.has(p) || /^(.)\1+$/.test(p)) return 'password_too_common';
  const email = fold(identity.email.trim());
  const local = email.slice(0, email.indexOf('@') > 0 ? email.indexOf('@') : undefined);
  const name = fold(identity.fullName ?? '').replace(/\s+/g, '');
  const compact = p.replace(/\s+/g, '');
  if (compact === email || (local.length >= 4 && compact.includes(local))) {
    return 'password_contains_identity';
  }
  if (name.length >= 4 && compact.includes(name)) return 'password_contains_identity';
  return null;
}
