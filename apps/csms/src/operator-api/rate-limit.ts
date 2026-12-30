/**
 * Giới hạn tần suất cho route tài khoản của dashboard (ADR-0035), dạng middleware của router
 * operator-api: MỘT bảng luật (`RATE_POLICIES`) cạnh route, để mọi route bị giới hạn nằm một chỗ.
 *
 * Hai bước:
 * 1. `before(method, path, ip)` chạy TRƯỚC RolesGuard và trước khi đọc body: luật theo IP. Bị khoá →
 *    429, không tốn truy vấn DB, băm mật khẩu hay parse JSON.
 * 2. `hit` / `fail` / `succeed` theo khoá (email đích hoặc người đăng nhập) sau khi biết khoá đó. Khoá
 *    theo khoá + IP và theo IP riêng (như giới hạn đăng nhập), nên người lạ ở IP khác không khoá được
 *    tài khoản thật.
 *
 * Hai cách đếm: `every` (mọi yêu cầu: đặt lại bằng mã, hành động Admin) và
 * `failures` (chỉ lần sai: mật khẩu hiện tại sai khi đổi mật khẩu). Đăng nhập giữ bộ giới hạn riêng
 * của `StaffAccounts` (cùng số: 5 / phút / email + IP, 20 / phút / IP, khoá 15 phút).
 *
 * Trả 429 `too_many_attempts` kèm `Retry-After`, cùng dạng với đăng nhập và Driver API. T272 bỏ route
 * quên mật khẩu tự phục vụ; Admin gửi link đặt lại thì bị giới hạn thêm theo tài khoản nhận
 * (`RESET_LINK_POLICY`) để không dội email vào hộp thư của một người.
 *
 * Trạng thái nằm trong RAM của một tiến trình CSMS (ADR-0002, như ChargePointLoginLimiter): khởi động
 * lại thì mất, đủ cho một instance. Dọn định kỳ để Map không lớn mãi.
 */
import { createHash } from 'node:crypto';
import { AuthError } from '../users/auth.js';

export interface RateRule {
  /** Số lần trong cửa sổ thì khoá. */
  max: number;
  windowMs: number;
  lockMs: number;
}

export type RateMode = 'every' | 'failures';

export interface RatePolicy {
  name: string;
  method: string;
  path: RegExp;
  mode: RateMode;
  /** Theo IP, kiểm ở bước 1 (trước body / RolesGuard). */
  ip: RateRule;
  /** Theo email đích hoặc người đăng nhập (+ IP), kiểm ở bước 2. */
  key?: RateRule;
}

const MIN = 60_000;

/** Bảng luật: mọi route tài khoản bị giới hạn nằm ở đây (test kiểm từng dòng). */
export const RATE_POLICIES: readonly RatePolicy[] = [
  {
    name: 'password_reset',
    method: 'POST',
    path: /^\/api\/auth\/v1\/password\/reset$/,
    mode: 'every',
    ip: { max: 10, windowMs: 15 * MIN, lockMs: 15 * MIN },
  },
  {
    name: 'password_change',
    method: 'PUT',
    path: /^\/api\/auth\/v1\/me\/password$/,
    mode: 'failures',
    ip: { max: 20, windowMs: 15 * MIN, lockMs: 15 * MIN },
    key: { max: 5, windowMs: 15 * MIN, lockMs: 15 * MIN },
  },
  {
    name: 'profile_update',
    method: 'PATCH',
    path: /^\/api\/auth\/v1\/me$/,
    mode: 'every',
    ip: { max: 60, windowMs: MIN, lockMs: MIN },
    key: { max: 20, windowMs: MIN, lockMs: MIN },
  },
  {
    name: 'admin_account_action',
    method: '*',
    path: /^\/api\/admin\/v1\/users(?:\/[1-9][0-9]{0,18}(?:\/(?:role|lock|unlock|password-reset))?)?$/,
    mode: 'every',
    ip: { max: 60, windowMs: MIN, lockMs: MIN },
    key: { max: 30, windowMs: MIN, lockMs: MIN },
  },
];

/**
 * Mật khẩu xác nhận (`current_password`) sai khi Admin chính làm việc trên tài khoản Admin: 5 lần sai /
 * 15 phút / Admin (+ IP) thì khoá, để token Admin bị lộ không đoán được mật khẩu. Không theo route:
 * router gọi `fail` / `succeed` trực tiếp quanh hành động tài khoản.
 */
export const REAUTH_POLICY: RatePolicy = {
  name: 'admin_reauth',
  method: 'NONE',
  path: /(?!)/,
  mode: 'failures',
  ip: { max: 20, windowMs: 15 * MIN, lockMs: 15 * MIN },
  key: { max: 5, windowMs: 15 * MIN, lockMs: 15 * MIN },
};

/**
 * T272: link đặt lại mật khẩu do Admin cho gửi, 3 lần / 15 phút / tài khoản nhận (+ IP), ngoài giới hạn
 * 30 / phút / Admin của `admin_account_action`. Router gọi `hit` với khoá `target:<id>`.
 */
export const RESET_LINK_POLICY: RatePolicy = {
  name: 'admin_reset_link',
  method: 'NONE',
  path: /(?!)/,
  mode: 'every',
  ip: { max: 60, windowMs: 15 * MIN, lockMs: 15 * MIN },
  key: { max: 3, windowMs: 15 * MIN, lockMs: 15 * MIN },
};

interface Bucket {
  hits: number[];
  lockedUntil: number;
}

const SWEEP_AT = 10_000;

/** Khoá hiển thị trong log: không bao giờ là email thật. */
export function keyFingerprint(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

export class RequestRateLimits {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly policies: readonly RatePolicy[] = RATE_POLICIES,
    private readonly now: () => number = Date.now,
    private readonly onLock?: (policy: string, scope: 'ip' | 'key', fingerprint: string) => void,
  ) {}

  /** Luật của route (GET không bao giờ bị giới hạn ở đây). */
  policyFor(method: string, pathname: string): RatePolicy | null {
    if (method === 'GET' || method === 'OPTIONS') return null;
    return (
      this.policies.find(
        (p) => (p.method === '*' || p.method === method) && p.path.test(pathname),
      ) ?? null
    );
  }

  /** Bước 1, trước RolesGuard / body. Ném 429 khi IP đang bị khoá; mode `every` thì đếm luôn. */
  before(method: string, pathname: string, ip: string): RatePolicy | null {
    const policy = this.policyFor(method, pathname);
    if (!policy) return null;
    const k = `${policy.name}|ip|${ip}`;
    this.throwIfLocked(k);
    if (policy.mode === 'every') this.bump(k, policy.ip, policy.name, 'ip', ip);
    return policy;
  }

  /** Còn bị khoá theo khoá này không (không đếm). */
  lockedFor(policy: RatePolicy, key: string, ip: string): number | null {
    if (!policy.key) return null;
    const t = this.now();
    const until = this.buckets.get(this.keyOf(policy, key, ip))?.lockedUntil ?? 0;
    return until > t ? Math.ceil((until - t) / 1000) : null;
  }

  /**
   * Bước 2, mode `every`: đếm một lần theo khoá. Trả số giây phải chờ nếu khoá đang bị khoá (bên gọi
   * ném 429), `null` nếu được đi tiếp.
   */
  hit(policy: RatePolicy, key: string, ip: string): number | null {
    if (!policy.key) return null;
    const k = this.keyOf(policy, key, ip);
    const locked = this.retryAfter(k);
    if (locked !== null) return locked;
    // Lần chạm giới hạn vẫn được đi; khoá áp từ lần sau (như bước 1).
    this.bump(k, policy.key, policy.name, 'key', key);
    return null;
  }

  /** Bước 2, mode `failures`: một lần sai theo khoá và theo IP. */
  fail(policy: RatePolicy, key: string, ip: string): void {
    if (policy.key) this.bump(this.keyOf(policy, key, ip), policy.key, policy.name, 'key', key);
    this.bump(`${policy.name}|ip|${ip}`, policy.ip, policy.name, 'ip', ip);
  }

  /** Đúng thì xoá bộ đếm theo khoá (không xoá theo IP), như đăng nhập. */
  succeed(policy: RatePolicy, key: string, ip: string): void {
    this.buckets.delete(this.keyOf(policy, key, ip));
  }

  /** Ném 429 khi khoá đang bị khoá (bước 2, trước khi làm việc tốn kém). */
  assertOpen(policy: RatePolicy, key: string, ip: string): void {
    const wait = this.lockedFor(policy, key, ip);
    if (wait !== null) throw new AuthError(429, 'too_many_attempts', wait);
  }

  private keyOf(policy: RatePolicy, key: string, ip: string): string {
    return `${policy.name}|key|${key.toLowerCase()}|${ip}`;
  }

  private retryAfter(k: string): number | null {
    const t = this.now();
    const until = this.buckets.get(k)?.lockedUntil ?? 0;
    return until > t ? Math.ceil((until - t) / 1000) : null;
  }

  private throwIfLocked(k: string): void {
    const wait = this.retryAfter(k);
    if (wait !== null) throw new AuthError(429, 'too_many_attempts', wait);
  }

  private bump(k: string, rule: RateRule, policy: string, scope: 'ip' | 'key', raw: string): void {
    const t = this.now();
    if (this.buckets.size > SWEEP_AT) this.sweep(t);
    const b = this.buckets.get(k) ?? { hits: [], lockedUntil: 0 };
    b.hits = b.hits.filter((at) => at > t - rule.windowMs);
    b.hits.push(t);
    if (b.hits.length >= rule.max && b.lockedUntil <= t) {
      b.lockedUntil = t + rule.lockMs;
      b.hits = [];
      this.onLock?.(policy, scope, keyFingerprint(raw));
    }
    this.buckets.set(k, b);
  }

  private sweep(t: number): void {
    const longest = Math.max(
      ...[...this.policies, REAUTH_POLICY, RESET_LINK_POLICY].flatMap((p) => [
        p.ip.windowMs,
        p.key?.windowMs ?? 0,
      ]),
    );
    for (const [k, b] of this.buckets)
      if (b.lockedUntil <= t && b.hits.every((at) => at <= t - longest)) this.buckets.delete(k);
  }

  /** Số khoá đang theo dõi (test). */
  get size(): number {
    return this.buckets.size;
  }
}
