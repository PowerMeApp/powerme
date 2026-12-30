/**
 * Cấu hình email tài khoản (ADR-0035). Dùng chung hộp thư gửi của OTP / T271 (`common/mailer.ts`,
 * biến `REGISTRATION_*`, `RESEND_API_KEY`); file này chỉ thêm:
 *
 * - `ACCOUNT_EMAIL_ENABLED` (mặc định false): bật gửi thật. Tắt → dòng hàng đợi `skipped`.
 * - `DASHBOARD_PUBLIC_URL`: gốc của link trong email (vd. https://staging.powerme.vn). Bắt buộc https,
 *   trừ localhost / 127.0.0.1 khi chạy cục bộ. Thiếu → email đặt lại mật khẩu bị `skipped`;
 *   email chào mừng vẫn gửi nhưng không có link trang đăng nhập.
 * - `ACCOUNT_EMAIL_LOG_LINKS` (mặc định false, CHỈ dùng cho demo cục bộ): ghi link vào log CSMS khi
 *   không gửi được (tắt, chưa cấu hình, tên miền demo) để thử link đặt lại mật khẩu không cần hộp thư thật.
 *   Không bao giờ bật trên staging: link trong log là chìa khoá vào tài khoản.
 */
export const ACCOUNT_EMAIL_CONFIG = Symbol('ACCOUNT_EMAIL_CONFIG');

export interface AccountEmailConfig {
  enabled: boolean;
  dashboardUrl: string | null;
  logLinks: boolean;
}

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function flag(raw: string | undefined, name: string): boolean {
  if (raw === undefined || raw === '') return false;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

export function loadAccountEmailConfig(env: NodeJS.ProcessEnv): AccountEmailConfig {
  const raw = env['DASHBOARD_PUBLIC_URL']?.trim();
  let dashboardUrl: string | null = null;
  if (raw) {
    let origin: string | null = null;
    try {
      const u = new URL(raw);
      origin = u.pathname === '/' && !u.search && !u.hash ? u.origin : null;
    } catch {
      /* lỗi bên dưới */
    }
    const value = raw.replace(/\/$/, '');
    if (!origin || origin !== value || !(value.startsWith('https://') || LOCAL.test(value)))
      throw new Error(
        'DASHBOARD_PUBLIC_URL must be an https origin without a path (http only for localhost)',
      );
    dashboardUrl = value;
  }
  return {
    enabled: flag(env['ACCOUNT_EMAIL_ENABLED'], 'ACCOUNT_EMAIL_ENABLED'),
    dashboardUrl,
    logLinks: flag(env['ACCOUNT_EMAIL_LOG_LINKS'], 'ACCOUNT_EMAIL_LOG_LINKS'),
  };
}
