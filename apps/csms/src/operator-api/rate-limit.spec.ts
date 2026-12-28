/**
 * ADR-0034: middleware giới hạn tần suất của route tài khoản (bảng luật, khoá theo IP / theo khoá,
 * hai cách đếm, Retry-After, dọn bộ nhớ).
 */
import { AuthError } from '../users/auth.js';
import { keyFingerprint, RATE_POLICIES, REAUTH_POLICY, RequestRateLimits } from './rate-limit.js';

function limiter() {
  let t = 1_000_000;
  const locks: string[] = [];
  const l = new RequestRateLimits(
    RATE_POLICIES,
    () => t,
    (p, scope, k) => locks.push(`${p}:${scope}:${k}`),
  );
  return { l, locks, advance: (ms: number) => (t += ms) };
}

function status(fn: () => unknown) {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof AuthError ? [e.status, e.code, e.retryAfterS] : e;
  }
}

describe('RATE_POLICIES', () => {
  it('maps every account route and leaves reads alone', () => {
    const { l } = limiter();
    const name = (m: string, p: string) => l.policyFor(m, p)?.name ?? null;
    expect(name('POST', '/api/auth/v1/password/forgot')).toBe('password_forgot');
    expect(name('POST', '/api/auth/v1/password/reset')).toBe('password_reset');
    expect(name('PUT', '/api/auth/v1/me/password')).toBe('password_change');
    expect(name('PATCH', '/api/auth/v1/me')).toBe('profile_update');
    expect(name('POST', '/api/admin/v1/users/7/invite')).toBe('invite_resend');
    expect(name('PUT', '/api/admin/v1/users/7/master')).toBe('admin_account_action');
    expect(name('POST', '/api/admin/v1/users')).toBe('admin_account_action');
    expect(name('GET', '/api/admin/v1/users')).toBeNull();
    expect(name('GET', '/api/auth/v1/me')).toBeNull();
    expect(name('POST', '/api/auth/v1/login')).toBeNull(); // login keeps its own limiter
    expect(name('POST', '/api/admin/v1/users/7/close')).toBeNull();
  });
});

describe('RequestRateLimits', () => {
  it('per IP, before the body: the 10th reset attempt passes, the 11th is 429 with Retry-After', () => {
    const { l, locks } = limiter();
    for (let i = 0; i < 10; i++)
      expect(status(() => l.before('POST', '/api/auth/v1/password/reset', '1.1.1.1'))).toBeNull();
    expect(status(() => l.before('POST', '/api/auth/v1/password/reset', '1.1.1.1'))).toEqual([
      429,
      'too_many_attempts',
      900,
    ]);
    // Another IP is not affected.
    expect(status(() => l.before('POST', '/api/auth/v1/password/reset', '2.2.2.2'))).toBeNull();
    expect(locks).toEqual([`password_reset:ip:${keyFingerprint('1.1.1.1')}`]);
  });

  it('the lock ends after lockMs', () => {
    const { l, advance } = limiter();
    for (let i = 0; i < 10; i++) l.before('POST', '/api/auth/v1/password/reset', '1.1.1.1');
    advance(15 * 60_000 + 1);
    expect(status(() => l.before('POST', '/api/auth/v1/password/reset', '1.1.1.1'))).toBeNull();
  });

  it('per email: 3 forgot requests pass, the 4th is limited, other emails still pass', () => {
    const { l } = limiter();
    const p = l.policyFor('POST', '/api/auth/v1/password/forgot')!;
    for (let i = 0; i < 3; i++) expect(l.hit(p, 'a@x.vn', '1.1.1.1')).toBeNull();
    expect(l.hit(p, 'A@X.VN', '1.1.1.1')).toBe(900);
    expect(l.hit(p, 'b@x.vn', '1.1.1.1')).toBeNull();
    // Key + IP: a stranger at another IP does not lock the owner out.
    expect(l.hit(p, 'a@x.vn', '9.9.9.9')).toBeNull();
  });

  it('failures mode: only wrong passwords count, and a success clears the key counter', () => {
    const { l } = limiter();
    const p = l.policyFor('PUT', '/api/auth/v1/me/password')!;
    for (let i = 0; i < 4; i++) l.fail(p, '42', '1.1.1.1');
    l.succeed(p, '42', '1.1.1.1');
    for (let i = 0; i < 4; i++) l.fail(p, '42', '1.1.1.1');
    expect(status(() => l.assertOpen(p, '42', '1.1.1.1'))).toBeNull();
    l.fail(p, '42', '1.1.1.1');
    expect(status(() => l.assertOpen(p, '42', '1.1.1.1'))).toEqual([429, 'too_many_attempts', 900]);
    // In failures mode a plain request (before) is not counted.
    for (let i = 0; i < 30; i++) l.before('PUT', '/api/auth/v1/me/password', '3.3.3.3');
    expect(status(() => l.before('PUT', '/api/auth/v1/me/password', '3.3.3.3'))).toBeNull();
  });

  it('wrong confirmation passwords of an Admin lock after 5 in 15 minutes', () => {
    const { l } = limiter();
    for (let i = 0; i < 5; i++) l.fail(REAUTH_POLICY, '1', '1.1.1.1');
    expect(status(() => l.assertOpen(REAUTH_POLICY, '1', '1.1.1.1'))).toEqual([
      429,
      'too_many_attempts',
      900,
    ]);
    expect(status(() => l.assertOpen(REAUTH_POLICY, '2', '1.1.1.1'))).toBeNull();
    // Never matched by a route.
    expect(l.policyFor('POST', '/api/admin/v1/users')?.name).toBe('admin_account_action');
  });

  it('never logs the raw key', () => {
    const { l, locks } = limiter();
    const p = l.policyFor('POST', '/api/auth/v1/password/forgot')!;
    for (let i = 0; i < 4; i++) l.hit(p, 'secret@x.vn', '1.1.1.1');
    expect(locks.join()).not.toContain('secret');
  });

  it('forgets idle keys once the map grows', () => {
    const { l, advance } = limiter();
    const p = l.policyFor('POST', '/api/auth/v1/password/forgot')!;
    for (let i = 0; i < 10_001; i++) l.hit(p, `u${i}@x.vn`, '1.1.1.1');
    advance(2 * 3600_000);
    l.hit(p, 'late@x.vn', '1.1.1.1');
    expect(l.size).toBeLessThan(10);
  });
});
