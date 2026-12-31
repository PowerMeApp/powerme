/**
 * RolesGuard (Report 4 component 03 `users`; F-13, NFR-SEC-01, BR-P16; ADR-0018). Bad, missing or
 * expired token → 401; valid token of another role (a driver token too) → 403; then the DB is read
 * on every request, so locking a user or Operator, or moving staff, stops a live token at once.
 * The Operator a request is scoped to comes from the DB, never from the request.
 * T270: direct site assignments are read from the DB on each operator request.
 * ADR-0035: the token's `ver` must equal `users.token_version` (a password change or reset bumps it),
 * and the Admin's master flag is read here too, so a demotion applies on the next request.
 * T272: while `users.password_change_required` is set (first login with the password an Admin chose),
 * every route is refused with 403 `password_change_required` except reading one's own profile and
 * changing the password (`PASSWORD_CHANGE_ALLOWED`), so skipping the dashboard screen does not help.
 */
import { operatorSiteScope } from './site-scope.js';
import type { IncomingMessage } from 'node:http';
import { jwtVerify, type JWTPayload } from 'jose';
import type { Db } from '../db/db.module.js';
import type { DriverApiConfig } from '../driver/driver-auth.js';
import {
  assertConfigured,
  AuthError,
  DASHBOARD_TOKEN_TTL_S,
  type DashboardAuthConfig,
  type DashboardRole,
} from './auth.js';

export interface Principal {
  userId: string;
  role: DashboardRole;
  operatorId?: string;
  /** Site selected within the authorized sites, or null. */
  siteId?: string | null;
  siteIds?: string[];
  /** ADR-0035: Admin chính (đọc từ DB mỗi request); chỉ có với Admin. */
  isMaster?: boolean;
}

/** Requires an accessible site; a requested site must first pass the DB site scope. */
export function requireSite(p: Principal): string {
  if (p.siteIds?.length === 0) throw new AuthError(403, 'site_not_assigned');
  if (!p.siteId)
    throw p.siteIds ? new AuthError(404, 'not_found') : new AuthError(403, 'site_not_assigned');
  return p.siteId;
}

/** T272: what an account that still has to change its first password may call. */
const PASSWORD_CHANGE_ALLOWED: readonly { method: string; path: RegExp }[] = [
  { method: 'GET', path: /^\/api\/(?:auth|operator|admin)\/v1\/me$/ },
  { method: 'PUT', path: /^\/api\/auth\/v1\/me\/password$/ },
];

function allowedBeforePasswordChange(req: IncomingMessage): boolean {
  const path = new URL(req.url ?? '', 'http://operator-api.local').pathname;
  return PASSWORD_CHANGE_ALLOWED.some((r) => r.method === req.method && r.path.test(path));
}

const BEARER = /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i;
const ID = /^[1-9][0-9]{0,18}$/;

async function verify(token: string, key: Uint8Array, iss: string, aud: string, maxAge: number) {
  return (
    await jwtVerify(token, key, {
      algorithms: ['HS256'],
      typ: 'JWT',
      issuer: iss,
      audience: aud,
      requiredClaims: ['sub', 'exp', 'iat', 'role'],
      maxTokenAge: maxAge,
      clockTolerance: 0,
    })
  ).payload;
}

export async function rolesGuard(
  req: IncomingMessage,
  surface: DashboardRole,
  db: Db,
  config: DashboardAuthConfig,
  driver?: DriverApiConfig,
): Promise<Principal> {
  const { secret, issuer, audience } = assertConfigured(config);
  const count = req.rawHeaders.filter(
    (h, i) => i % 2 === 0 && h.toLowerCase() === 'authorization',
  ).length;
  const header = req.headers.authorization;
  if (count !== 1 || !header || header.length > 8192 || !BEARER.test(header))
    throw new AuthError(401, 'unauthorized');
  const token = header.slice(7);

  let claims: JWTPayload;
  try {
    claims = await verify(token, secret, issuer, audience, DASHBOARD_TOKEN_TTL_S);
  } catch {
    // F-13: a token the Driver API would accept is a valid token of the wrong role → 403.
    const isDriver =
      driver?.secret && driver.issuer && driver.audience
        ? await verify(token, driver.secret, driver.issuer, driver.audience, 900).then(
            (p) => p['role'] === 'driver',
            () => false,
          )
        : false;
    throw new AuthError(isDriver ? 403 : 401, isDriver ? 'forbidden' : 'unauthorized');
  }
  const operatorClaim = claims['operator_id'];
  if (typeof claims.sub !== 'string' || !ID.test(claims.sub))
    throw new AuthError(401, 'unauthorized');
  if (claims['role'] !== surface) throw new AuthError(403, 'forbidden');

  const row = (
    await db.$client.query<{
      role: string;
      account_status: string;
      is_admin: boolean;
      operator_id: string | null;
      operator_status: string | null;
      site_id: string | null;
      token_version: number;
      is_master: boolean | null;
      password_change_required: boolean;
    }>(
      `SELECT u.role,u.account_status,(a.user_id IS NOT NULL) AS is_admin,u.token_version,a.is_master,
         u.password_change_required,
         s.operator_id::text AS operator_id,o.status AS operator_status,
         s.site_id::text AS site_id
       FROM users u LEFT JOIN admins a ON a.user_id=u.id
       LEFT JOIN operator_staff s ON s.user_id=u.id LEFT JOIN operators o ON o.id=s.operator_id
       WHERE u.id=$1`,
      [claims.sub],
    )
  ).rows[0];
  if (!row) throw new AuthError(401, 'unauthorized');
  if (row.role !== surface) throw new AuthError(403, 'forbidden');
  // ADR-0035: mật khẩu đã đổi / đặt lại sau khi cấp token → token cũ hết hiệu lực ngay.
  if (claims['ver'] !== Number(row.token_version)) throw new AuthError(401, 'unauthorized');
  if (row.account_status !== 'active') throw new AuthError(403, 'account_locked');
  if (row.password_change_required && !allowedBeforePasswordChange(req))
    throw new AuthError(403, 'password_change_required');
  if (surface === 'admin') {
    if (!row.is_admin) throw new AuthError(403, 'forbidden');
    return { userId: claims.sub, role: 'admin', isMaster: row.is_master === true };
  }
  // Staff moved to another Operator since login → log in again.
  if (row.operator_id === null || row.operator_id !== operatorClaim)
    throw new AuthError(401, 'unauthorized');
  if (row.operator_status !== 'active') throw new AuthError(403, 'operator_inactive');
  const headerSite = req.headers['x-site-id'];
  if (Array.isArray(headerSite)) throw new AuthError(400, 'invalid_input');
  const url = new URL(req.url ?? '', 'http://operator-api.local');
  const pathSite = /^\/api\/operator\/v1\/sites\/([1-9][0-9]{0,17})(?:\/|$)/.exec(
    url.pathname,
  )?.[1];
  const scope = await operatorSiteScope(
    db,
    claims.sub,
    row.operator_id,
    row.site_id,
    headerSite ?? pathSite,
  ).catch((error: unknown) => {
    if (pathSite && !headerSite && error instanceof AuthError && error.status === 404)
      throw new AuthError(404, 'site_not_found');
    throw error;
  });
  return {
    userId: claims.sub,
    role: 'operator_staff',
    operatorId: row.operator_id,
    ...scope,
  };
}
