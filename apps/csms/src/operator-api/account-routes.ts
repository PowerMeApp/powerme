/**
 * Tài khoản của chính người dùng dashboard và mật khẩu (ADR-0034), dưới `/api/auth/v1`:
 *
 *   GET   /me                hồ sơ của mình (Admin hoặc nhân sự): vai trò, Admin chính, đơn vị, trạm
 *   PATCH /me                {full_name?, phone_number?}; email không đổi ở đây
 *   PUT   /me/password       {current_password, new_password} → cặp token mới (mọi phiên khác đăng xuất)
 *   POST  /password/forgot   {email} → luôn 202, cùng câu, cùng thời gian tối thiểu (không lộ email)
 *   POST  /password/reset    {token, new_password} → đặt mật khẩu bằng mã trong email (đặt lại hoặc
 *                            lời mời); mã dùng một lần
 *
 * Bảo vệ: giới hạn tần suất ở `rate-limit.ts` (router gọi trước), luật mật khẩu
 * (`password-policy.ts`), đổi / đặt lại mật khẩu tăng `token_version` và huỷ mọi mã còn lại, nhật ký
 * `admin_audit_events`, email báo cho chủ tài khoản. Không log email, mã hay mật khẩu.
 */
import type { IncomingMessage } from 'node:http';
import { decodeJwt } from 'jose';
import type { Db } from '../db/db.module.js';
import type { DriverApiConfig } from '../driver/driver-auth.js';
import { normalizePhoneNumber } from '../driver/phone-number.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import {
  hashChargePointPassword,
  verifyChargePointPassword,
} from '../stations/charge-point-credential.js';
import { audit } from '../accounts/admin-audit.js';
import { enqueueAccountEmail } from '../accounts/account-email.service.js';
import { consumeToken, voidTokens } from '../accounts/account-tokens.js';
import { passwordProblem } from '../accounts/password-policy.js';
import { AuthError, type DashboardAuthConfig, type StaffAccounts } from '../users/auth.js';
import { rolesGuard, type Principal } from '../users/roles-guard.js';
import type { RatePolicy, RequestRateLimits } from './rate-limit.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Quên mật khẩu trả lời sau ít nhất ngần này, dù email có tồn tại hay không. */
const FORGOT_MIN_MS = 400;

export interface AccountRouteDeps {
  db: Db;
  config: DashboardAuthConfig;
  driverConfig?: DriverApiConfig;
  accounts: StaffAccounts;
  limits: RequestRateLimits;
  /** Chạy việc gửi email sau COMMIT. */
  kick?: () => void;
}

export type AccountRoute = 'me' | 'me_password' | 'forgot' | 'reset';

export function matchAccountRoute(rest: string): AccountRoute | null {
  if (rest === '/me') return 'me';
  if (rest === '/me/password') return 'me_password';
  if (rest === '/password/forgot') return 'forgot';
  if (rest === '/password/reset') return 'reset';
  return null;
}

export const ACCOUNT_ROUTE_METHODS: Record<AccountRoute, readonly string[]> = {
  me: ['GET', 'PATCH'],
  me_password: ['PUT'],
  forgot: ['POST'],
  reset: ['POST'],
};

function invalid(): never {
  throw new AuthError(400, 'invalid_input');
}

function onlyKeys(body: Record<string, unknown>, allowed: string[], atLeastOne = false) {
  const keys = Object.keys(body);
  if (keys.some((k) => !allowed.includes(k)) || (atLeastOne && !keys.length)) invalid();
}

/**
 * Người đăng nhập, Admin hoặc nhân sự: đọc `role` chưa kiểm chữ ký chỉ để chọn surface, rồi RolesGuard
 * kiểm đầy đủ (chữ ký, phiên bản token, khoá, vai trò trong DB) như mọi route khác.
 */
async function signedIn(req: IncomingMessage, d: AccountRouteDeps): Promise<Principal> {
  const header = req.headers.authorization ?? '';
  let role: unknown;
  try {
    role = decodeJwt(header.replace(/^Bearer /i, ''))['role'];
  } catch {
    role = undefined;
  }
  // Không phải token dashboard (thiếu, hỏng, hay token tài xế): RolesGuard trả 401 / 403 như mọi route.
  const surface = role === 'operator_staff' ? 'operator_staff' : 'admin';
  return rolesGuard(req, surface, d.db, d.config, d.driverConfig);
}

export async function runAccountRoute(
  route: AccountRoute,
  req: IncomingMessage,
  ip: string,
  policy: RatePolicy | null,
  readBody: () => Promise<Record<string, unknown>>,
  d: AccountRouteDeps,
): Promise<{ status: number; body: unknown }> {
  switch (route) {
    case 'me': {
      const principal = await signedIn(req, d);
      if (req.method === 'GET') return { status: 200, body: await profile(d.db, principal) };
      if (policy) {
        const wait = policy && d.limits.hit(policy, principal.userId, ip);
        if (wait) throw new AuthError(429, 'too_many_attempts', wait);
      }
      return { status: 200, body: await updateProfile(d.db, principal, await readBody(), ip) };
    }
    case 'me_password': {
      const principal = await signedIn(req, d);
      if (policy) d.limits.assertOpen(policy, principal.userId, ip);
      return {
        status: 200,
        body: await changePassword(d, principal, await readBody(), ip, policy),
      };
    }
    case 'forgot':
      return { status: 202, body: await forgotPassword(d, await readBody(), ip, policy) };
    case 'reset':
      return { status: 200, body: await resetPassword(d, await readBody(), ip) };
  }
}

/** Hồ sơ của chính mình. Nhân sự: đơn vị, chức vụ và các trạm được phép thao tác. */
export async function profile(db: Db, p: Principal) {
  const u = (
    await db.$client.query<{
      email: string;
      full_name: string;
      phone_number: string | null;
      role: string;
      account_status: string;
      created_at: Date;
      is_master: boolean | null;
      operator_name: string | null;
    }>(
      `SELECT u.email, u.full_name, u.phone_number, u.role::text AS role,
         u.account_status::text AS account_status, u.created_at, a.is_master,
         o.legal_name AS operator_name
       FROM users u LEFT JOIN admins a ON a.user_id = u.id
       LEFT JOIN operator_staff s ON s.user_id = u.id LEFT JOIN operators o ON o.id = s.operator_id
       WHERE u.id = $1`,
      [p.userId],
    )
  ).rows[0]!;
  const sites = p.siteIds?.length
    ? (
        await db.$client.query<{ id: string; site_code: string; site_name: string }>(
          `SELECT id::text AS id, site_code, site_name FROM sites WHERE id = ANY($1::bigint[])
           ORDER BY site_name, id`,
          [p.siteIds],
        )
      ).rows
    : [];
  return {
    user_id: p.userId,
    email: u.email,
    full_name: u.full_name,
    phone_number: u.phone_number,
    role: u.role,
    account_status: u.account_status,
    created_at: u.created_at.toISOString(),
    is_master: u.role === 'admin' && u.is_master === true,
    ...(p.operatorId
      ? {
          operator: { id: p.operatorId, legal_name: u.operator_name },
          staff_role: p.staffRole ?? null,
          sites,
          current_site_id: p.siteId ?? null,
        }
      : {}),
  };
}

async function updateProfile(db: Db, p: Principal, body: Record<string, unknown>, ip: string) {
  onlyKeys(body, ['full_name', 'phone_number'], true);
  const fullName =
    body['full_name'] === undefined
      ? undefined
      : typeof body['full_name'] === 'string' &&
          [...body['full_name'].trim()].length >= 1 &&
          [...body['full_name'].trim()].length <= 100
        ? body['full_name'].trim()
        : invalid();
  let phone: string | null | undefined;
  if (body['phone_number'] === null) phone = null;
  else if (body['phone_number'] !== undefined)
    phone =
      typeof body['phone_number'] === 'string'
        ? (normalizePhoneNumber(body['phone_number']) ?? invalid())
        : invalid();
  try {
    await chargeTransaction(db, async (client) => {
      await client.query(
        `UPDATE users SET full_name = coalesce($2, full_name),
           phone_number = CASE WHEN $3::boolean THEN $4 ELSE phone_number END, updated_at = now()
         WHERE id = $1`,
        [p.userId, fullName ?? null, phone !== undefined, phone ?? null],
      );
      await audit(client, {
        actorUserId: p.userId,
        targetUserId: p.userId,
        action: 'profile_updated',
        detail: {
          full_name: fullName !== undefined,
          phone_number: phone !== undefined,
          self: true,
        },
        ip,
      });
    });
  } catch (error) {
    const c = error as { code?: string; constraint?: string };
    if (c.code === '23505' && c.constraint === 'users_phone_number_key')
      throw new AuthError(409, 'phone_taken');
    throw error;
  }
  return profile(db, p);
}

/**
 * Đổi mật khẩu của mình: mật khẩu hiện tại đúng (sai → đếm vào giới hạn), mật khẩu mới đạt luật và
 * khác mật khẩu cũ. Tăng `token_version` (mọi phiên, kể cả phiên này, phải dùng token mới), huỷ mọi
 * mã còn lại, ghi nhật ký, email báo. Trả cặp token mới để phiên hiện tại tiếp tục.
 */
async function changePassword(
  d: AccountRouteDeps,
  p: Principal,
  body: Record<string, unknown>,
  ip: string,
  policy: RatePolicy | null,
) {
  onlyKeys(body, ['current_password', 'new_password']);
  const current = body['current_password'];
  const next = body['new_password'];
  if (typeof current !== 'string' || typeof next !== 'string') invalid();
  if ([...current].length > 128) invalid();
  const user = (
    await d.db.$client.query<{ email: string; full_name: string; password_hash: string | null }>(
      'SELECT email, full_name, password_hash FROM users WHERE id = $1',
      [p.userId],
    )
  ).rows[0]!;
  if (!user.password_hash || !(await verifyChargePointPassword(current, user.password_hash))) {
    if (policy) d.limits.fail(policy, p.userId, ip);
    await audit(d.db.$client, {
      actorUserId: p.userId,
      targetUserId: p.userId,
      action: 'password_change_failed',
      ip,
    });
    throw new AuthError(403, 'invalid_current_password');
  }
  if (policy) d.limits.succeed(policy, p.userId, ip);
  const problem = passwordProblem(next, { email: user.email, fullName: user.full_name });
  if (problem) throw new AuthError(400, problem);
  if (await verifyChargePointPassword(next, user.password_hash))
    throw new AuthError(400, 'password_unchanged');
  const hash = await hashChargePointPassword(next);
  await chargeTransaction(d.db, async (client) => {
    await client.query(
      `UPDATE users SET password_hash = $2, token_version = token_version + 1, updated_at = now()
       WHERE id = $1`,
      [p.userId, hash],
    );
    await voidTokens(client, p.userId);
    await audit(client, {
      actorUserId: p.userId,
      targetUserId: p.userId,
      action: 'password_changed',
      ip,
    });
    await enqueueAccountEmail(client, p.userId, 'password_changed', { via: 'change' });
  });
  d.kick?.();
  return d.accounts.issueTokens(p.userId);
}

/**
 * Luôn 202 cùng một câu, sau ít nhất `FORGOT_MIN_MS`: email không tồn tại, là tài xế, bị khoá hay bị
 * giới hạn tần suất đều trả giống email hợp lệ. Chỉ tài khoản nhân sự / Admin đang hoạt động nhận email.
 */
async function forgotPassword(
  d: AccountRouteDeps,
  body: Record<string, unknown>,
  ip: string,
  policy: RatePolicy | null,
) {
  const started = Date.now();
  onlyKeys(body, ['email']);
  if (typeof body['email'] !== 'string') invalid();
  const email = body['email'].trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) invalid();
  const limited = policy ? d.limits.hit(policy, email, ip) !== null : false;
  if (!limited) {
    const queued = await chargeTransaction(d.db, async (client) => {
      const user = (
        await client.query<{ id: string }>(
          `SELECT u.id::text AS id FROM users u
           LEFT JOIN admins a ON a.user_id = u.id LEFT JOIN operator_staff s ON s.user_id = u.id
           WHERE lower(u.email) = $1 AND u.account_status = 'active'
             AND ((u.role = 'admin' AND a.user_id IS NOT NULL)
               OR (u.role = 'operator_staff' AND s.user_id IS NOT NULL))`,
          [email],
        )
      ).rows[0];
      if (!user) return false;
      await enqueueAccountEmail(client, user.id, 'password_reset');
      await audit(client, {
        actorUserId: null,
        targetUserId: user.id,
        action: 'password_reset_requested',
        ip,
      });
      return true;
    });
    if (queued) d.kick?.();
  }
  const wait = FORGOT_MIN_MS - (Date.now() - started);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  return { status: 'accepted' };
}

/**
 * Đặt mật khẩu bằng mã (đặt lại hoặc lời mời). Mọi lỗi của mã (sai, đã dùng, hết hạn, tài khoản không
 * còn hoạt động) là cùng 400 `invalid_token`. Mật khẩu không đạt luật → rollback, mã vẫn dùng được.
 */
async function resetPassword(d: AccountRouteDeps, body: Record<string, unknown>, ip: string) {
  onlyKeys(body, ['token', 'new_password']);
  const token = body['token'];
  const next = body['new_password'];
  if (typeof token !== 'string' || token.length > 100 || typeof next !== 'string') invalid();
  if ([...next].length > 128) throw new AuthError(400, 'password_too_long');
  const hash = await hashChargePointPassword(next);
  const result = await chargeTransaction(d.db, async (client) => {
    const used = await consumeToken(client, token);
    if (!used) throw new AuthError(400, 'invalid_token');
    const user = (
      await client.query<{
        email: string;
        full_name: string;
        role: string;
        account_status: string;
      }>(
        `SELECT email, full_name, role::text AS role, account_status::text AS account_status
         FROM users WHERE id = $1 FOR UPDATE`,
        [used.userId],
      )
    ).rows[0];
    if (!user || user.account_status !== 'active' || user.role === 'driver')
      throw new AuthError(400, 'invalid_token');
    const problem = passwordProblem(next, { email: user.email, fullName: user.full_name });
    if (problem) throw new AuthError(400, problem);
    await client.query(
      `UPDATE users SET password_hash = $2, token_version = token_version + 1, updated_at = now()
       WHERE id = $1`,
      [used.userId, hash],
    );
    await voidTokens(client, used.userId);
    const invite = used.purpose === 'invite';
    await audit(client, {
      actorUserId: used.userId,
      targetUserId: used.userId,
      action: invite ? 'password_set_by_invite' : 'password_reset',
      ip,
    });
    if (!invite)
      await enqueueAccountEmail(client, used.userId, 'password_changed', { via: 'reset' });
    return { email: user.email, invite };
  });
  d.kick?.();
  return { status: 'password_set', email: result.email, invite: result.invite };
}
