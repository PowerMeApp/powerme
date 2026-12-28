/**
 * ADR-0034: luật mật khẩu, cấu hình và nội dung email tài khoản, hình dạng mã dùng một lần.
 */
import { loadAccountEmailConfig } from './account-email.config.js';
import { accountEmailText } from './account-email.service.js';
import { hashToken, TOKEN_SHAPE, TOKEN_TTL_MS } from './account-tokens.js';
import { fold, passwordProblem } from './password-policy.js';
import { sealSecret, unsealSecret } from './sealed-secret.js';

const who = { email: 'nguyen.van.an@powerme.vn', fullName: 'Nguyễn Văn An' };

describe('passwordProblem', () => {
  it.each([
    ['Ngắn9!', 'password_too_short'],
    ['x'.repeat(129), 'password_too_long'],
    ['1234567890', 'password_too_common'],
    ['Password123', 'password_too_common'],
    ['MậtKhẩu123', 'password_too_common'],
    ['aaaaaaaaaaaa', 'password_too_common'],
    ['nguyen.van.an@powerme.vn', 'password_contains_identity'],
    ['xx-nguyen.van.an-2026', 'password_contains_identity'],
    ['NguyenVanAn2026!', 'password_contains_identity'],
    ['nguyễn văn an 99', 'password_contains_identity'],
  ])('%j → %s', (password, problem) => {
    expect(passwordProblem(password, who)).toBe(problem);
  });

  it.each(['trạm-sạc-Q7-đêm-mưa', 'correct horse battery', 'Zq8!vR2#pL0m'])(
    '%j passes',
    (password) => {
      expect(passwordProblem(password, who)).toBeNull();
    },
  );

  it('counts characters, not UTF-16 units, and short names do not block common words', () => {
    expect(passwordProblem('😀'.repeat(10), who)).toBeNull();
    expect(passwordProblem('anh-yeu-tram-sac', { email: 'an@x.vn', fullName: 'An' })).toBeNull();
    expect(fold('Đường Đỗ')).toBe('duong do');
  });
});

describe('loadAccountEmailConfig', () => {
  it('defaults to off, no link base, no link logging', () => {
    expect(loadAccountEmailConfig({})).toEqual({
      enabled: false,
      dashboardUrl: null,
      logLinks: false,
    });
  });

  it('accepts an https origin (trailing slash dropped) and http only for localhost', () => {
    expect(
      loadAccountEmailConfig({
        DASHBOARD_PUBLIC_URL: 'https://staging.powerme.vn/',
        ACCOUNT_EMAIL_ENABLED: 'true',
      }),
    ).toMatchObject({ enabled: true, dashboardUrl: 'https://staging.powerme.vn' });
    expect(
      loadAccountEmailConfig({ DASHBOARD_PUBLIC_URL: 'http://127.0.0.1:5173' }).dashboardUrl,
    ).toBe('http://127.0.0.1:5173');
  });

  it.each([
    'http://staging.powerme.vn',
    'https://staging.powerme.vn/dashboard',
    'https://staging.powerme.vn/?next=evil',
    'javascript:alert(1)',
    'not a url',
  ])('rejects %j (no open redirect, no plain http off localhost)', (url) => {
    expect(() => loadAccountEmailConfig({ DASHBOARD_PUBLIC_URL: url })).toThrow(
      /DASHBOARD_PUBLIC_URL/,
    );
  });

  it('rejects flags that are not true/false', () => {
    expect(() => loadAccountEmailConfig({ ACCOUNT_EMAIL_ENABLED: 'yes' })).toThrow(
      /ACCOUNT_EMAIL_ENABLED/,
    );
  });
});

describe('accountEmailText', () => {
  const link = 'https://staging.powerme.vn/reset-password#token=abc';

  it('puts the reset link only in the body, never in the subject', () => {
    const m = accountEmailText('password_reset', 'An', {}, link);
    expect(m.text).toContain(link);
    expect(m.subject).not.toContain('token');
    expect(m.subject).not.toContain('abc');
  });

  it('welcome email carries name, role, login email, initial password and login page', () => {
    const login = { email: 'an@powerme-qa.vn', password: 'Mat-khau-ban-dau-7' };
    const page = 'https://staging.powerme.vn/operator/login';
    const m = accountEmailText(
      'welcome',
      'Trần An',
      { role: 'operator_staff' },
      page,
      undefined,
      login,
    );
    expect(m.subject).toBe('Tài khoản PowerMe của bạn đã được tạo');
    expect(m.subject).not.toContain(login.password);
    for (const part of ['Trần An', 'Nhân viên vận hành', login.email, login.password, page])
      expect(m.text).toContain(part);
    expect(m.text).toMatch(/kích hoạt khi bạn đăng nhập thành công lần đầu/);
    const noLink = accountEmailText('welcome', 'An', { role: 'admin' }, null, undefined, login);
    expect(noLink.text).toContain('Quản trị viên');
    expect(noLink.text).not.toMatch(/Đăng nhập tại/);
  });

  it('security notices tell the owner what to do if it was not them', () => {
    for (const kind of ['password_changed', 'account_unlocked', 'role_changed'] as const) {
      expect(accountEmailText(kind, 'An', { role: 'operator_staff' }, null).text).toMatch(
        /Nếu không phải bạn/,
      );
    }
  });
});

describe('one-time tokens', () => {
  it('stores 32-byte SHA-256 hashes and accepts only 43-char base64url tokens', () => {
    expect(hashToken('a'.repeat(43))).toHaveLength(32);
    expect(TOKEN_SHAPE.test('A'.repeat(43))).toBe(true);
    expect(TOKEN_SHAPE.test('A'.repeat(42))).toBe(false);
    expect(TOKEN_SHAPE.test('A'.repeat(42) + '=')).toBe(false);
    expect(TOKEN_TTL_MS.password_reset).toBe(30 * 60_000);
  });
});

describe('sealed initial password', () => {
  it('round-trips, differs every time and rejects tampering or foreign values', () => {
    const a = sealSecret('Mat-khau-ban-dau-7');
    const b = sealSecret('Mat-khau-ban-dau-7');
    expect(a).not.toBe(b);
    expect(a).not.toContain('Mat-khau');
    expect(unsealSecret(a)).toBe('Mat-khau-ban-dau-7');
    const flipped = a.slice(0, -2) + (a.endsWith('A') ? 'B' : 'A') + a.slice(-1);
    expect(unsealSecret(flipped)).toBeNull();
    for (const bad of [undefined, 42, '', 'v1.', 'v2.' + a.slice(3), 'Mat-khau-ban-dau-7'])
      expect(unsealSecret(bad)).toBeNull();
  });
});
