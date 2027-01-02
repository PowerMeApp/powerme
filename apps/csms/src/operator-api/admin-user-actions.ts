/**
 * FE-19 — screen 28 Users & Roles (UC-ADM-01, UC-ADM-02, BR-P05, BR-P16, F-13) behind RolesGuard
 * `admin`, as the OpenAPI describes (contract §3.8, until now "planned · Trí"):
 *   POST /api/admin/v1/users                 → 201 UserAccount (operator_staff or admin only)
 *   GET  /api/admin/v1/users/{id}            → UserAccount
 *   PATCH /api/admin/v1/users/{id}           → full name / phone
 *   PUT  /api/admin/v1/users/{id}/role       → one role per user (BR-P16); master Admin only
 *   POST /api/admin/v1/users/{id}/lock       → active → suspended (F-13)
 *   POST /api/admin/v1/users/{id}/unlock     → suspended → active
 *   POST /api/admin/v1/users/{id}/password-reset → 202; email the owner a one-time reset link (T272):
 *                                              Operator staff by any Admin, an Admin by the master only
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
 * even under concurrent assignment); unknown site → 404 `site_not_found`.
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
import { sealSecret } from '../accounts/sealed-secret.js';
import { assertMaster, reauthenticate, type AccountActor } from '../accounts/master-admin.js';
import { passwordProblem } from '../accounts/password-policy.js';
import { presentUser, USER_COLUMNS, USER_FROM, type UserRow } from './admin-users.js';

export type { AccountActor } from '../accounts/master-admin.js';

const logger = new Logger('AdminUsers');
const ID_RE = /^[1-9][0-9]{0,18}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type UserAction =
  | { kind: 'create'; methods: readonly string[] }
  | { kind: 'user'; id: string; methods: readonly string[] }
  | { kind: 'role'; id: string; methods: readonly string[] }
  | { kind: 'lock' | 'unlock' | 'close'; id: string; methods: readonly string[] }
  | { kind: 'password_reset'; id: string; methods: readonly string[] };

/**
 * `rest` = path after /api/admin/v1. `GET /users` is the list (admin-users.ts), so it is not
 * matched here; every other method on /users is the create route (405 unless POST).
 */
export function matchUserAction(rest: string, method: string | undefined): UserAction | null {
  if (rest === '/users')
    return method === 'GET' ? null : { kind: 'create', methods: ['GET', 'POST'] };
  const m = /^\/users\/([^/]+)(?:\/(role|lock|unlock|close|password-reset))?$/.exec(rest);
  if (!m) return null;
  if (!isDatabaseId(m[1])) throw new AuthError(404, 'not_found');
  const id = m[1]!;
  if (!m[2]) return { kind: 'user', id, methods: ['GET', 'PATCH'] };
  if (m[2] === 'role') return { kind: 'role', id, methods: ['PUT'] };
  if (m[2] === 'password-reset') return { kind: 'password_reset', id, methods: ['POST'] };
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
  siteId: string | null;
}

/** Role fields of CreateStaffUserRequest / SetRoleRequest. `siteRequired`: create (T209). */
function roleFields(body: Record<string, unknown>, siteRequired: boolean): RoleFields {
  const role = body['role'];
  if (role === 'admin') {
    if (body['operator_id'] !== undefined || body['site_id'] !== undefined) invalid();
    return { role, operatorId: null, siteId: null };
  }
  if (role !== 'operator_staff') return invalid();
  const operatorId = body['operator_id'];
  if (operatorId !== undefined && (typeof operatorId !== 'string' || !ID_RE.test(operatorId)))
    invalid();
  let siteId: string | null = null;
  if (body['site_id'] !== undefined) siteId = siteIdField(body['site_id'], !siteRequired);
  else if (siteRequired) invalid();
  // Without a site the Operator must be named (role change to a not-yet-assigned account).
  if (siteId === null && operatorId === undefined) invalid();
  return { role, operatorId: (operatorId as string | undefined) ?? null, siteId };
}

/**
 * T209: the site exists (404 `site_not_found`) and has no other Operator account (409
 * `site_has_operator`); returns its Operator. Locks the site row so it cannot move meanwhile.
 * ADR-0035: the site's Operator must be active (409 `operator_inactive`): staff of a suspended or
 * closed Operator cannot log in, so the welcome email would hand out credentials that do not work.
 */
async function claimSite(client: PoolClient, siteId: string, userId: string | null) {
  const site = (
    await client.query<{
      operator_id: string;
      operator_status: string;
      operator_user_id: string | null;
    }>(
      `SELECT s.operator_id::text AS operator_id, o.status::text AS operator_status,
              s.operator_user_id::text AS operator_user_id
       FROM sites s JOIN operators o ON o.id = s.operator_id WHERE s.id=$1
       FOR UPDATE OF s FOR KEY SHARE OF o`,
      [siteId],
    )
  ).rows[0];
  if (!site) throw new AuthError(404, 'site_not_found');
  if (site.operator_status !== 'active') throw new AuthError(409, 'operator_inactive');
  if (site.operator_user_id !== null && site.operator_user_id !== userId)
    throw new AuthError(409, 'site_has_operator');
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

/** ADR-0035: a plain Admin does not see another Admin's account (404, as if it did not exist). */
async function readVisibleUser(db: Db, actor: AccountActor, id: string) {
  const user = await readUser(db.$client, id);
  if (user.role === 'admin' && !actor.isMaster && id !== actor.userId)
    throw new AuthError(404, 'not_found');
  return user;
}

/** Unique violations → the documented 409 codes. */
function uniqueError(error: unknown): never {
  const c = (error as { code?: string; constraint?: string }) ?? {};
  if (c.code === '23505' && c.constraint === 'users_email_key')
    throw new AuthError(409, 'email_taken');
  if (c.code === '23505' && c.constraint === 'users_phone_number_key')
    throw new AuthError(409, 'phone_taken');
  throw error;
}

async function requireOperator(client: PoolClient, operatorId: string | null, active = false) {
  if (operatorId === null) return;
  const r = await client.query<{ status: string }>(
    'SELECT status::text AS status FROM operators WHERE id=$1 FOR KEY SHARE',
    [operatorId],
  );
  if (!r.rowCount) throw new AuthError(404, 'operator_not_found');
  // T246: tạo nhân sự chưa có trạm — email chào mừng chỉ gửi khi đơn vị còn hoạt động (như claimSite).
  if (active && r.rows[0]!.status !== 'active') throw new AuthError(409, 'operator_inactive');
}

/** Applies a legacy preferred-site change without removing the account’s other sites. */
async function changeStaffSites(
  client: PoolClient,
  userId: string,
  adminId: string,
  nextSiteId: string | null,
  revoke: { all: boolean; previousSiteId: string | null },
) {
  await client.query(
    `WITH changed AS (
       UPDATE sites SET operator_user_id=NULL,updated_at=now()
       WHERE operator_user_id=$1 AND ($3::boolean OR id=$4)
         AND id IS DISTINCT FROM $5::bigint
       RETURNING id
     )
     INSERT INTO site_assignment_events(site_id,operator_user_id,actor_id,action)
     SELECT id,$1,$2,'unassign' FROM changed`,
    [userId, adminId, revoke.all, revoke.previousSiteId, nextSiteId],
  );
}

async function assignPreferredSite(
  client: PoolClient,
  userId: string,
  adminId: string,
  siteId: string | null,
) {
  if (siteId === null) return;
  await client.query(
    `WITH changed AS (
       UPDATE sites SET operator_user_id=$1,updated_at=now()
       WHERE id=$3 AND operator_user_id IS NULL RETURNING id
     )
     INSERT INTO site_assignment_events(site_id,operator_user_id,actor_id,action)
     SELECT id,$1,$2,'assign' FROM changed`,
    [userId, adminId, siteId],
  );
}

/** Puts the user's role rows in line with `role` (BR-P16: exactly one role). */
async function setRoleRows(client: PoolClient, userId: string, f: RoleFields) {
  await client.query('DELETE FROM admins WHERE user_id=$1', [userId]);
  if (f.role === 'admin') {
    await client.query('DELETE FROM operator_staff WHERE user_id=$1', [userId]);
    await client.query('INSERT INTO admins(user_id) VALUES($1)', [userId]);
  } else
    await client.query(
      // ADR-0035: one Operator role; `staff_role` keeps its column default (unused).
      `INSERT INTO operator_staff(user_id,operator_id,site_id) VALUES($1,$2,$3)
       ON CONFLICT(user_id) DO UPDATE SET operator_id=excluded.operator_id,site_id=excluded.site_id`,
      [userId, f.operatorId, f.siteId],
    );
}

/**
 * ADR-0035: `actor` = Admin đang làm (cờ Admin chính đọc từ DB ở RolesGuard) và IP cho nhật ký.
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
            ? await readVisibleUser(db, actor, action.id)
            : await patchUser(db, actor, action.id, body!),
      };
    case 'role':
      return { status: 200, body: after(await setRole(db, actor, action.id, body!)) };
    case 'close':
      return closeUser(db, adminId, action.id, body!);
    case 'password_reset':
      return { status: 202, body: after(await sendResetLink(db, actor, action.id, body!)) };
    default:
      return { status: 200, body: after(await setLock(db, actor, action.id, action.kind, body!)) };
  }
}

/**
 * T272: quên mật khẩu thì nhờ Admin. Admin bấm nút, hệ thống gửi link đặt lại (mã dùng một lần, 30 phút,
 * tạo lúc gửi) tới email của chính chủ tài khoản; Admin không thấy mã hay mật khẩu. Nhân viên Operator:
 * Admin bất kỳ; Admin: chỉ Admin chính (403 `master_admin_required`). Không gửi cho chính mình (đổi mật
 * khẩu ở hồ sơ), cho tài xế (app có quên mật khẩu riêng) hay tài khoản không hoạt động. Mật khẩu cũ vẫn
 * dùng được tới khi chủ tài khoản đặt mật khẩu mới.
 */
async function sendResetLink(
  db: Db,
  actor: AccountActor,
  id: string,
  body: Record<string, unknown>,
): Promise<{ status: 'accepted' }> {
  onlyKeys(body, []);
  if (id === actor.userId) throw new AuthError(409, 'cannot_reset_self');
  return chargeTransaction(db, async (client) => {
    const target = (
      await client.query<{ role: string; account_status: string; extension: boolean }>(
        `SELECT u.role::text AS role, u.account_status::text AS account_status,
           (a.user_id IS NOT NULL OR s.user_id IS NOT NULL) AS extension
         FROM users u LEFT JOIN admins a ON a.user_id = u.id
         LEFT JOIN operator_staff s ON s.user_id = u.id
         WHERE u.id = $1 FOR UPDATE OF u`,
        [id],
      )
    ).rows[0];
    if (!target) throw new AuthError(404, 'not_found');
    if (target.role === 'driver') throw new AuthError(403, 'driver_password_self_only');
    if (target.role === 'admin') assertMaster(actor);
    if (target.account_status !== 'active' || !target.extension)
      throw new AuthError(409, 'account_not_active');
    await enqueueAccountEmail(client, id, 'password_reset');
    await audit(client, {
      actorUserId: actor.userId,
      targetUserId: id,
      action: 'password_reset_requested',
      ip: actor.ip,
    });
    return { status: 'accepted' as const };
  });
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
 * ADR-0035: Admin đặt `initial_password` (bắt buộc, đạt luật mật khẩu); hệ thống gửi email chào mừng
 * kèm họ tên, vai trò, email đăng nhập và mật khẩu đó (mật khẩu chỉ nằm trong hàng đợi ở dạng mã hoá).
 * Tài khoản "chờ kích hoạt" (`activated_at` NULL) tới lần đăng nhập thành công đầu tiên.
 * Tạo Admin: chỉ Admin chính, hỏi lại mật khẩu.
 */
async function createUser(db: Db, actor: AccountActor, body: Record<string, unknown>) {
  onlyKeys(body, [
    'email',
    'full_name',
    'phone_number',
    'role',
    'operator_id',
    'site_id',
    'initial_password',
    'current_password',
  ]);
  const email = text(body['email'], 3, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) invalid();
  const fullName = text(body['full_name'], 1, 100);
  const phoneNumber = body['phone_number'] === undefined ? null : phone(body['phone_number']);
  // T246: trạm không bắt buộc; không có trạm thì phải có operator_id, gán trạm sau ở màn Gán trạm.
  const fields = roleFields(body, false);
  const password = checkPassword(body['initial_password'], email, fullName);
  const hash = await hashChargePointPassword(password);
  try {
    return await chargeTransaction(db, async (client) => {
      if (fields.role === 'admin') await guardAdminTarget(client, actor, body);
      const f = await staffOperator(client, fields, null);
      await requireOperator(client, f.operatorId, true);
      const taken = await client.query('SELECT 1 FROM users WHERE lower(email)=$1 LIMIT 1', [
        email,
      ]);
      if (taken.rowCount) throw new AuthError(409, 'email_taken');
      const id = (
        await client.query<{ id: string }>(
          // T272: the Admin chose this password → the owner must change it at first login.
          `INSERT INTO users(email,full_name,phone_number,role,password_hash,activated_at,
             password_change_required)
           VALUES($1,$2,$3,$4,$5,NULL,true) RETURNING id::text AS id`,
          [email, fullName, phoneNumber, f.role, hash],
        )
      ).rows[0]!.id;
      await setRoleRows(client, id, f);
      await audit(client, {
        actorUserId: actor.userId,
        targetUserId: id,
        action: f.role === 'admin' ? 'admin_created' : 'staff_created',
        detail: { role: f.role },
        ip: actor.ip,
      });
      await enqueueAccountEmail(client, id, 'welcome', {
        role: f.role,
        sealed: sealSecret(password),
      });
      await assignPreferredSite(client, id, actor.userId, f.siteId);
      return readUser(client, id);
    });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    return uniqueError(error);
  }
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
      // ADR-0035: sửa hồ sơ của Admin khác chỉ Admin chính (tự sửa ở /auth/v1/me).
      if (current.role === 'admin' && id !== actor.userId) assertMaster(actor);
      if (siteId !== undefined) {
        if (current.role !== 'operator_staff') invalid();
        // The account follows the site's Operator (staff moved to another Operator log in again).
        const operatorId = siteId === null ? null : await claimSite(client, siteId, id);
        await changeStaffSites(client, id, actor.userId, siteId, {
          all: operatorId !== null && operatorId !== current.operator?.id,
          previousSiteId: current.site_id,
        });
        await client.query(
          'UPDATE operator_staff SET site_id=$2,operator_id=coalesce($3,operator_id) WHERE user_id=$1',
          [id, siteId, operatorId],
        );
        await assignPreferredSite(client, id, actor.userId, siteId);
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
  onlyKeys(body, ['role', 'operator_id', 'site_id', 'current_password']);
  const { current_password: _reauth, ...roleBody } = body;
  const fields = roleFields(roleBody, false);
  return chargeTransaction(db, async (client) => {
    const current = await readUser(client, id);
    // ADR-0035: chỉ Admin chính đổi vai trò; từ hoặc sang Admin thì hỏi lại mật khẩu.
    assertMaster(actor);
    if (current.role === 'driver') throw new AuthError(409, 'role_change_not_allowed');
    if (id === adminId) throw new AuthError(409, 'cannot_change_own_role');
    if (current.role === 'admin' || fields.role === 'admin')
      await reauthenticate(client, actor, body);
    const f = await staffOperator(client, fields, id);
    await requireOperator(client, f.operatorId);
    if (current.role === 'operator_staff') {
      await changeStaffSites(client, id, adminId, f.siteId, {
        all: f.role !== 'operator_staff' || f.operatorId !== current.operator?.id,
        previousSiteId: current.site_id,
      });
    }
    await client.query('UPDATE users SET role=$2, updated_at=now() WHERE id=$1', [id, f.role]);
    await setRoleRows(client, id, f);
    await assignPreferredSite(client, id, adminId, f.siteId);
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
      await client.query<{ role: string }>(
        `SELECT u.role::text AS role FROM users u WHERE u.id=$1`,
        [id],
      )
    ).rows[0];
    // ADR-0035: khoá / mở khoá Admin khác → Admin chính + hỏi lại mật khẩu. Admin chính không bị
    // khoá: chỉ chính họ tác động được lên Admin, và không ai tự khoá mình (`cannot_lock_self`).
    if (target?.role === 'admin' && id !== actor.userId)
      await guardAdminTarget(client, actor, body);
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
