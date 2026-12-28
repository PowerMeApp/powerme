/**
 * FE-19 — screen 28 Users & Roles (UC-ADM-01, UC-ADM-02, BR-P05, BR-P16, F-13) behind RolesGuard
 * `admin`, as the OpenAPI describes (contract §3.8, until now "planned · Trí"):
 *   POST /api/admin/v1/users                 → 201 UserAccount (operator_staff or admin only)
 *   GET  /api/admin/v1/users/{id}            → UserAccount
 *   PATCH /api/admin/v1/users/{id}           → full name / phone
 *   PUT  /api/admin/v1/users/{id}/role       → one role per user (BR-P16)
 *   POST /api/admin/v1/users/{id}/lock       → active → suspended (F-13)
 *   POST /api/admin/v1/users/{id}/unlock     → suspended → active
 *   POST /api/admin/v1/users/{id}/close      → suspended → closed, drivers only (T228,
 *                                              billing/admin-account-closure.ts)
 * Drivers sign up themselves (consent, BR-P05), so the Admin never creates one and cannot change a
 * driver's role. A lock or role change takes effect on the next request: RolesGuard, the dashboard
 * refresh and the Driver API all re-read the account from the DB.
 *
 * T228: every status change goes through `users/account-state-machine.ts`, which stores the note
 * (body key `note`, unchanged for the dashboard) with the acting Admin in `user_status_events`. A
 * driver's profile is the driver's own: PATCH on a driver is 403 `driver_profile_self_only`
 * (`assertEditableProfile`, checked by the router before the body is read).
 *
 * T209 (BR-P58, one Operator account per site): an operator_staff account is created FOR a site
 * (`site_id` required; `operator_id` optional and, if sent, must be the site's Operator). The
 * account belongs to the site's Operator. A site has at most one account (409 `site_has_operator`,
 * also from the UNIQUE constraint of 0041 under a race); unknown site → 404 `site_not_found`.
 * PATCH /users/{id} changes or clears (`null`) the site; PUT …/role to operator_staff takes an
 * optional `site_id` (none = not assigned yet, the account gets 403 `site_not_assigned`).
 */
import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { adminCloseDriver } from '../billing/admin-account-closure.js';
import { isDatabaseId } from '../db/database-id.js';
import type { Db } from '../db/db.module.js';
import { normalizePhoneNumber } from '../driver/phone-number.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { hashChargePointPassword } from '../stations/charge-point-credential.js';
import {
  AccountNotFound,
  AccountTransitionRejected,
  transitionAccount,
} from '../users/account-state-machine.js';
import { AuthError } from '../users/auth.js';
import { audit } from '../accounts/admin-audit.js';
import { enqueueAccountEmail } from '../accounts/account-email.service.js';
import { voidTokens } from '../accounts/account-tokens.js';
import {
  accountKind,
  assertMaster,
  assertMasterRemains,
  reauthenticate,
  type AccountActor,
} from '../accounts/master-admin.js';
import { passwordProblem } from '../accounts/password-policy.js';
import { presentUser, USER_COLUMNS, USER_FROM, type UserRow } from './admin-users.js';

export type { AccountActor } from '../accounts/master-admin.js';

const logger = new Logger('AdminUsers');
const ID_RE = /^[1-9][0-9]{0,18}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STAFF_ROLES = ['manager', 'technician'];

export type UserAction =
  | { kind: 'create'; methods: readonly string[] }
  | { kind: 'user'; id: string; methods: readonly string[] }
  | { kind: 'role'; id: string; methods: readonly string[] }
  | { kind: 'lock' | 'unlock' | 'close'; id: string; methods: readonly string[] }
  | { kind: 'master'; id: string; methods: readonly string[] }
  | { kind: 'invite'; id: string; methods: readonly string[] };

/**
 * `rest` = path after /api/admin/v1. `GET /users` is the list (admin-users.ts), so it is not
 * matched here; every other method on /users is the create route (405 unless POST).
 */
export function matchUserAction(rest: string, method: string | undefined): UserAction | null {
  if (rest === '/users')
    return method === 'GET' ? null : { kind: 'create', methods: ['GET', 'POST'] };
  const m = /^\/users\/([^/]+)(?:\/(role|lock|unlock|close|master|invite))?$/.exec(rest);
  if (!m) return null;
  if (!isDatabaseId(m[1])) throw new AuthError(404, 'not_found');
  const id = m[1]!;
  if (!m[2]) return { kind: 'user', id, methods: ['GET', 'PATCH'] };
  if (m[2] === 'role') return { kind: 'role', id, methods: ['PUT'] };
  if (m[2] === 'master') return { kind: 'master', id, methods: ['PUT'] };
  if (m[2] === 'invite') return { kind: 'invite', id, methods: ['POST'] };
  return { kind: m[2] as 'lock' | 'unlock' | 'close', id, methods: ['POST'] };
}

function invalid(): never {
  throw new AuthError(400, 'invalid_input');
}

function onlyKeys(body: Record<string, unknown>, allowed: string[], atLeastOne = false) {
  const keys = Object.keys(body);
  if (keys.some((k) => !allowed.includes(k)) || (atLeastOne && !keys.length)) invalid();
}

function text(v: unknown, min: number, max: number): string {
  if (typeof v !== 'string') return invalid();
  const t = v.trim();
  return [...t].length < min || [...t].length > max ? invalid() : t;
}

/** null clears the phone; otherwise BE-30 normalisation (E.164). */
function phone(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v !== 'string') return invalid();
  return normalizePhoneNumber(v) ?? invalid();
}

/** A string id (contract) or a positive integer; `null` only where `nullable`. */
function siteIdField(v: unknown, nullable: boolean): string | null {
  if (v === null && nullable) return null;
  if (typeof v === 'string' && ID_RE.test(v)) return v;
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v);
  return invalid();
}

interface RoleFields {
  role: 'admin' | 'operator_staff';
  operatorId: string | null;
  staffRole: string | null;
  siteId: string | null;
}

/** Role fields of CreateStaffUserRequest / SetRoleRequest. `siteRequired`: create (T209). */
function roleFields(body: Record<string, unknown>, siteRequired: boolean): RoleFields {
  const role = body['role'];
  if (role === 'admin') {
    if (
      body['operator_id'] !== undefined ||
      body['staff_role'] !== undefined ||
      body['site_id'] !== undefined
    )
      invalid();
    return { role, operatorId: null, staffRole: null, siteId: null };
  }
  if (role !== 'operator_staff') return invalid();
  const operatorId = body['operator_id'];
  const staffRole = body['staff_role'];
  if (operatorId !== undefined && (typeof operatorId !== 'string' || !ID_RE.test(operatorId)))
    invalid();
  if (typeof staffRole !== 'string' || !STAFF_ROLES.includes(staffRole)) invalid();
  let siteId: string | null = null;
  if (body['site_id'] !== undefined) siteId = siteIdField(body['site_id'], !siteRequired);
  else if (siteRequired) invalid();
  // Without a site the Operator must be named (role change to a not-yet-assigned account).
  if (siteId === null && operatorId === undefined) invalid();
  return { role, operatorId: (operatorId as string | undefined) ?? null, staffRole, siteId };
}

/**
 * T209: the site exists (404 `site_not_found`) and has no other Operator account (409
 * `site_has_operator`); returns its Operator. Locks the site row so it cannot move meanwhile.
 */
async function claimSite(client: PoolClient, siteId: string, userId: string | null) {
  const site = (
    await client.query<{ operator_id: string }>(
      'SELECT operator_id::text AS operator_id FROM sites WHERE id=$1 FOR KEY SHARE',
      [siteId],
    )
  ).rows[0];
  if (!site) throw new AuthError(404, 'site_not_found');
  const taken = await client.query(
    'SELECT 1 FROM operator_staff WHERE site_id=$1 AND ($2::bigint IS NULL OR user_id<>$2)',
    [siteId, userId],
  );
  if (taken.rowCount) throw new AuthError(409, 'site_has_operator');
  return site.operator_id;
}

/** Operator of a staff account = the site's; a different `operator_id` in the body is 409. */
async function staffOperator(
  client: PoolClient,
  f: RoleFields,
  userId: string | null,
): Promise<RoleFields> {
  if (f.role !== 'operator_staff' || f.siteId === null) return f;
  const operatorId = await claimSite(client, f.siteId, userId);
  if (f.operatorId !== null && f.operatorId !== operatorId)
    throw new AuthError(409, 'site_of_other_operator');
  return { ...f, operatorId };
}

async function readUser(client: Pick<PoolClient, 'query'>, id: string) {
  const row = (await client.query<UserRow>(`${USER_COLUMNS}${USER_FROM} WHERE u.id=$1`, [id]))
    .rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  return presentUser(row);
}

/** Unique violations → the documented 409 codes. */
function uniqueError(error: unknown): never {
  const c = (error as { code?: string; constraint?: string }) ?? {};
  if (c.code === '23505' && c.constraint === 'users_email_key')
    throw new AuthError(409, 'email_taken');
  if (c.code === '23505' && c.constraint === 'users_phone_number_key')
    throw new AuthError(409, 'phone_taken');
  if (c.code === '23505' && c.constraint === 'operator_staff_site_id_key')
    throw new AuthError(409, 'site_has_operator');
  throw error;
}

async function requireOperator(client: PoolClient, operatorId: string | null) {
  if (operatorId === null) return;
  const r = await client.query('SELECT 1 FROM operators WHERE id=$1 FOR KEY SHARE', [operatorId]);
  if (!r.rowCount) throw new AuthError(404, 'operator_not_found');
}

/** Puts the user's role rows in line with `role` (BR-P16: exactly one role). */
async function setRoleRows(client: PoolClient, userId: string, f: RoleFields) {
  await client.query('DELETE FROM admins WHERE user_id=$1', [userId]);
  await client.query('DELETE FROM operator_staff WHERE user_id=$1', [userId]);
  if (f.role === 'admin') await client.query('INSERT INTO admins(user_id) VALUES($1)', [userId]);
  else
    await client.query(
      'INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,$3,$4)',
      [userId, f.operatorId, f.staffRole, f.siteId],
    );
}

/**
 * ADR-0034: `actor` = Admin đang làm (cờ Admin chính đọc từ DB ở RolesGuard) và IP cho nhật ký.
 * `kick` chạy việc gửi email sau COMMIT (không có = email chờ lượt quét kế).
 */
export async function runUserAction(
  db: Db,
  actor: AccountActor,
  action: UserAction,
  method: string,
  body?: Record<string, unknown>,
  kick?: () => void,
): Promise<{ status: number; body: unknown }> {
  const adminId = actor.userId;
  const after = <T>(value: T) => {
    kick?.();
    return value;
  };
  switch (action.kind) {
    case 'create':
      return { status: 201, body: after(await createUser(db, actor, body!)) };
    case 'user':
      return {
        status: 200,
        body:
          method === 'GET'
            ? await readUser(db.$client, action.id)
            : await patchUser(db, actor, action.id, body!),
      };
    case 'role':
      return { status: 200, body: after(await setRole(db, actor, action.id, body!)) };
    case 'master':
      return { status: 200, body: after(await setMaster(db, actor, action.id, body!)) };
    case 'invite':
      return { status: 202, body: after(await resendInvite(db, actor, action.id, body!)) };
    case 'close':
      return closeUser(db, adminId, action.id, body!);
    default:
      return { status: 200, body: after(await setLock(db, actor, action.id, action.kind, body!)) };
  }
}

/** Mật khẩu không đạt luật → 400 với mã cụ thể (dashboard hiện đúng câu). */
function checkPassword(password: unknown, email: string, fullName: string): string {
  if (typeof password !== 'string') return invalid();
  const problem = passwordProblem(password, { email, fullName });
  if (problem) throw new AuthError(400, problem);
  return password;
}

/** Việc chạm tới một Admin (hoặc tạo / đưa lên Admin): Admin chính + hỏi lại mật khẩu. */
async function guardAdminTarget(
  client: PoolClient,
  actor: AccountActor,
  body: Record<string, unknown>,
): Promise<void> {
  assertMaster(actor);
  await reauthenticate(client, actor, body);
}

/** State machine errors → the documented HTTP codes (409 keeps the old lock / unlock codes). */
function transitionError(error: unknown): never {
  if (error instanceof AccountTransitionRejected) throw new AuthError(409, error.code);
  if (error instanceof AccountNotFound) throw new AuthError(404, 'not_found');
  throw error;
}

/**
 * T228 (A4): the Admin does not edit a driver's profile (the driver does, in the app). Called by the
 * router for PATCH /users/{id} before the body is read: 404 unknown id, 403 driver.
 */
export async function assertEditableProfile(db: Db, id: string): Promise<void> {
  const row = (
    await db.$client.query<{ role: string }>('SELECT role::text AS role FROM users WHERE id=$1', [
      id,
    ])
  ).rows[0];
  if (!row) throw new AuthError(404, 'not_found');
  if (row.role === 'driver') throw new AuthError(403, 'driver_profile_self_only');
}

/** T228 (A3): suspended driver → closed; blockers → 409 with the list (as the app's preview). */
async function closeUser(db: Db, adminId: string, id: string, body: Record<string, unknown>) {
  onlyKeys(body, ['note']);
  const note = text(body['note'], 1, 500);
  try {
    const r = await adminCloseDriver(db, { userId: id, adminId, note });
    if (r.kind === 'blocked') return { status: 409, body: r.body };
    return {
      status: 200,
      body: {
        user: await readUser(db.$client, id),
        balance_vnd: r.balanceVnd,
        closure_review_id: r.reviewId,
        cards_blocked: r.cardsBlocked,
      },
    };
  } catch (error) {
    return transitionError(error);
  }
}

/**
 * ADR-0034: không có `initial_password` → tài khoản chưa có mật khẩu, email lời mời (72 giờ) để người
 * đó tự đặt. Có → phải đạt luật mật khẩu. Tạo Admin: chỉ Admin chính, hỏi lại mật khẩu.
 */
async function createUser(db: Db, actor: AccountActor, body: Record<string, unknown>) {
  onlyKeys(body, [
    'email',
    'full_name',
    'phone_number',
    'role',
    'operator_id',
    'staff_role',
    'site_id',
    'initial_password',
    'current_password',
  ]);
  const email = text(body['email'], 3, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) invalid();
  const fullName = text(body['full_name'], 1, 100);
  const phoneNumber = body['phone_number'] === undefined ? null : phone(body['phone_number']);
  const fields = roleFields(body, true);
  const invite = body['initial_password'] === undefined;
  const hash = invite
    ? null
    : await hashChargePointPassword(checkPassword(body['initial_password'], email, fullName));
  try {
    return await chargeTransaction(db, async (client) => {
      if (fields.role === 'admin') await guardAdminTarget(client, actor, body);
      const f = await staffOperator(client, fields, null);
      await requireOperator(client, f.operatorId);
      const taken = await client.query('SELECT 1 FROM users WHERE lower(email)=$1 LIMIT 1', [
        email,
      ]);
      if (taken.rowCount) throw new AuthError(409, 'email_taken');
      const id = (
        await client.query<{ id: string }>(
          `INSERT INTO users(email,full_name,phone_number,role,password_hash)
           VALUES($1,$2,$3,$4,$5) RETURNING id::text AS id`,
          [email, fullName, phoneNumber, f.role, hash],
        )
      ).rows[0]!.id;
      await setRoleRows(client, id, f);
      await audit(client, {
        actorUserId: actor.userId,
        targetUserId: id,
        action: f.role === 'admin' ? 'admin_created' : 'staff_created',
        detail: { role: f.role, invite },
        ip: actor.ip,
      });
      if (invite) {
        await enqueueAccountEmail(client, id, 'invite', { role: f.role });
        await audit(client, {
          actorUserId: actor.userId,
          targetUserId: id,
          action: 'invite_sent',
          ip: actor.ip,
        });
      }
      return readUser(client, id);
    });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    return uniqueError(error);
  }
}

/** Gửi lại lời mời cho tài khoản nhân sự / Admin chưa đặt mật khẩu (mã cũ bị huỷ). */
async function resendInvite(
  db: Db,
  actor: AccountActor,
  id: string,
  body: Record<string, unknown>,
) {
  onlyKeys(body, ['current_password']);
  return chargeTransaction(db, async (client) => {
    const target = await accountKind(client, id);
    if (!target) throw new AuthError(404, 'not_found');
    if (target.role === 'driver') throw new AuthError(409, 'role_change_not_allowed');
    if (target.role === 'admin') await guardAdminTarget(client, actor, body);
    if (target.status !== 'active') throw new AuthError(409, 'account_not_active');
    const set = (
      await client.query<{ set: boolean }>(
        'SELECT password_hash IS NOT NULL AS set FROM users WHERE id=$1',
        [id],
      )
    ).rows[0]!.set;
    if (set) throw new AuthError(409, 'password_already_set');
    await voidTokens(client, id);
    await enqueueAccountEmail(client, id, 'invite', { role: target.role });
    await audit(client, {
      actorUserId: actor.userId,
      targetUserId: id,
      action: 'invite_sent',
      ip: actor.ip,
    });
    return { status: 'queued' };
  });
}

/**
 * PUT /users/{id}/master {is_master, current_password}: chỉ Admin chính; không tự đổi quyền của
 * mình; gỡ quyền thì phải còn Admin chính khác đang hoạt động.
 */
async function setMaster(db: Db, actor: AccountActor, id: string, body: Record<string, unknown>) {
  onlyKeys(body, ['is_master', 'current_password']);
  const value = body['is_master'];
  if (typeof value !== 'boolean') invalid();
  return chargeTransaction(db, async (client) => {
    await guardAdminTarget(client, actor, body);
    if (id === actor.userId) throw new AuthError(409, 'cannot_change_own_master');
    const target = await accountKind(client, id);
    if (!target) throw new AuthError(404, 'not_found');
    if (target.role !== 'admin') throw new AuthError(409, 'not_an_admin');
    if (value && target.status !== 'active') throw new AuthError(409, 'account_not_active');
    if (target.isMaster !== value) {
      if (!value) await assertMasterRemains(client, id);
      await client.query('UPDATE admins SET is_master=$2 WHERE user_id=$1', [id, value]);
      await audit(client, {
        actorUserId: actor.userId,
        targetUserId: id,
        action: value ? 'master_granted' : 'master_revoked',
        ip: actor.ip,
      });
      await enqueueAccountEmail(client, id, 'master_changed', { granted: value as boolean });
    }
    return readUser(client, id);
  });
}

async function patchUser(db: Db, actor: AccountActor, id: string, body: Record<string, unknown>) {
  onlyKeys(body, ['full_name', 'phone_number', 'site_id', 'current_password'], true);
  // T209: change (an id) or clear (null) the site of an operator_staff account.
  const siteId = body['site_id'] === undefined ? undefined : siteIdField(body['site_id'], true);
  const fullName = body['full_name'] === undefined ? undefined : text(body['full_name'], 1, 100);
  const phoneNumber = body['phone_number'] === undefined ? undefined : phone(body['phone_number']);
  try {
    return await chargeTransaction(db, async (client) => {
      const current = await readUser(client, id);
      // ADR-0034: sửa hồ sơ của Admin khác chỉ Admin chính (tự sửa ở /auth/v1/me).
      if (current.role === 'admin' && id !== actor.userId) assertMaster(actor);
      if (siteId !== undefined) {
        if (current.role !== 'operator_staff') invalid();
        // The account follows the site's Operator (staff moved to another Operator log in again).
        const operatorId = siteId === null ? null : await claimSite(client, siteId, id);
        await client.query(
          'UPDATE operator_staff SET site_id=$2,operator_id=coalesce($3,operator_id) WHERE user_id=$1',
          [id, siteId, operatorId],
        );
      }
      await client.query(
        `UPDATE users SET full_name=coalesce($2,full_name),
           phone_number=CASE WHEN $3::boolean THEN $4 ELSE phone_number END, updated_at=now()
         WHERE id=$1`,
        [id, fullName ?? null, phoneNumber !== undefined, phoneNumber ?? null],
      );
      await audit(client, {
        actorUserId: actor.userId,
        targetUserId: id,
        action: 'profile_updated',
        detail: {
          full_name: fullName !== undefined,
          phone_number: phoneNumber !== undefined,
          site_id: siteId !== undefined,
        },
        ip: actor.ip,
      });
      return readUser(client, id);
    });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    return uniqueError(error);
  }
}

async function setRole(db: Db, actor: AccountActor, id: string, body: Record<string, unknown>) {
  const adminId = actor.userId;
  onlyKeys(body, ['role', 'operator_id', 'staff_role', 'site_id', 'current_password']);
  const { current_password: _reauth, ...roleBody } = body;
  const fields = roleFields(roleBody, false);
  return chargeTransaction(db, async (client) => {
    const current = await readUser(client, id);
    if (current.role === 'driver') throw new AuthError(409, 'role_change_not_allowed');
    if (id === adminId) throw new AuthError(409, 'cannot_change_own_role');
    // ADR-0034: từ hoặc sang Admin → Admin chính + hỏi lại mật khẩu; gỡ Admin chính cuối → 409.
    if (current.role === 'admin' || fields.role === 'admin') {
      await guardAdminTarget(client, actor, body);
      if (current.role === 'admin' && fields.role !== 'admin' && current.is_master)
        await assertMasterRemains(client, id);
    }
    const f = await staffOperator(client, fields, id);
    await requireOperator(client, f.operatorId);
    await client.query('UPDATE users SET role=$2, updated_at=now() WHERE id=$1', [id, f.role]);
    await setRoleRows(client, id, f);
    logger.log(`role: user ${id} → ${f.role} by admin ${adminId}`);
    await audit(client, {
      actorUserId: adminId,
      targetUserId: id,
      action: 'role_changed',
      detail: { from: current.role, to: f.role },
      ip: actor.ip,
    });
    if (current.role !== f.role)
      await enqueueAccountEmail(client, id, 'role_changed', { role: f.role });
    return readUser(client, id);
  });
}

async function setLock(
  db: Db,
  actor: AccountActor,
  id: string,
  kind: 'lock' | 'unlock',
  body: Record<string, unknown>,
) {
  onlyKeys(body, ['note', 'current_password']);
  const note = text(body['note'], 1, 500);
  return chargeTransaction(db, async (client) => {
    const target = (
      await client.query<{ role: string; is_master: boolean | null }>(
        `SELECT u.role::text AS role, a.is_master FROM users u LEFT JOIN admins a ON a.user_id=u.id
         WHERE u.id=$1`,
        [id],
      )
    ).rows[0];
    // ADR-0034: khoá / mở khoá Admin khác → Admin chính + hỏi lại mật khẩu; không khoá Admin chính cuối.
    if (target?.role === 'admin' && id !== actor.userId) {
      await guardAdminTarget(client, actor, body);
      if (kind === 'lock' && target.is_master) await assertMasterRemains(client, id);
    }
    // Only `users` is locked (FOR UPDATE in the state machine), as before T228.
    await transitionAccount(client, {
      userId: id,
      event: kind,
      actorUserId: actor.userId,
      reason: note,
    });
    if (target && target.role !== 'driver') {
      await audit(client, {
        actorUserId: actor.userId,
        targetUserId: id,
        action: kind === 'lock' ? 'account_locked' : 'account_unlocked',
        ip: actor.ip,
      });
      await enqueueAccountEmail(
        client,
        id,
        kind === 'lock' ? 'account_locked' : 'account_unlocked',
      );
    }
    return readUser(client, id);
  }).catch(transitionError);
}
