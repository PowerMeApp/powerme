/**
 * ADR-0035 — Admin chính, hồ sơ của mình, quên / đặt lại / đổi mật khẩu, email chào mừng và kích hoạt, email tài khoản,
 * nhật ký và giới hạn tần suất, qua HTTP thật (ConsoleServer) và Postgres. Email gửi bằng bộ gửi giả
 * (AccountEmailService chạy tay). Needs DATABASE_URL.
 *
 * Thứ tự các ca có ý nghĩa: giới hạn tần suất (theo IP 127.0.0.1) nằm cuối file.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { AccountEmailService } from '../src/accounts/account-email.service.js';
import { issueToken } from '../src/accounts/account-tokens.js';
import { MailUnavailableError, type MailMessage } from '../src/common/mailer.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { chargeTransaction } from '../src/sessions/charge-sql.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { assignStaffSites } from './helpers/staff-sites.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'acc', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
// Recipients use a non-reserved domain so the worker really "sends" (to the fake mailer).
const D = '@powerme-qa.vn';
// Fixture passwords for the Postgres test DB, kept in plain-named constants so the
// gitleaks generic-api-key rule does not read `password: '…'` as a leaked secret.
const BINH_RESET = 'Binh-doi-mat-khau-2026';
const BINH_NEXT = 'Mot-mat-khau-moi-99';
const BINH_WEAK = 'TranThiBinh-1';
const NOT_MINE = 'not-my-password';
const FIRST_PW = 'Tram-sac-dem-mua-7';
const OWN_PW = 'Tu-chon-mat-khau-88';

describeDb('ADR-0035 staff accounts: master admin, passwords, account emails', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  const ids: Record<string, string> = {};
  const sent: MailMessage[] = [];
  let failNext: MailUnavailableError | null = null;
  let emails: AccountEmailService;

  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  async function call(method: string, path: string, token?: string, body?: unknown) {
    const r = await fetch(`${base}/api${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: r.status,
      retryAfter: r.headers.get('retry-after'),
      body: (r.status === 204 ? null : await r.json()) as any,
    };
  }
  const login = (email: string, password = PASSWORD) =>
    call('POST', '/auth/v1/login', undefined, { email, password });
  const token = async (email: string, password = PASSWORD) =>
    (await login(email, password)).body.access_token as string;
  /** Runs the email worker once and returns the messages it sent. */
  async function deliver(): Promise<MailMessage[]> {
    const before = sent.length;
    await emails.runDue(50, new AbortController().signal);
    return sent.slice(before);
  }
  const linkToken = (m: MailMessage) => /#token=([A-Za-z0-9_-]{43})/.exec(m.text)?.[1] ?? '';
  const audits = async (action: string, target: string) =>
    Number(
      (
        await q(
          'SELECT count(*)::int AS n FROM admin_audit_events WHERE action=$1 AND target_user_id=$2',
          [action, target],
        )
      )[0].n,
    );

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const op = (
      await q(
        "INSERT INTO operators(tax_code,legal_name) VALUES('0400000340','ACC Operator') RETURNING id::text AS id",
      )
    )[0].id;
    ids['operator'] = op;
    const sites = await q(
      `INSERT INTO sites(site_code,operator_id,site_name) VALUES('ACC-1',$1,'Trạm A'),('ACC-2',$1,'Trạm B'),
         ('ACC-3',$1,'Trạm C'),('ACC-4',$1,'Trạm D')
       RETURNING id::text AS id`,
      [op],
    );
    ids['site1'] = sites[0].id;
    ids['site2'] = sites[1].id;
    ids['site3'] = sites[2].id;
    ids['site4'] = sites[3].id;
    const hash = await hashChargePointPassword(PASSWORD);
    for (const [key, email, role] of [
      ['master', `master${D}`, 'admin'],
      ['admin', `admin${D}`, 'admin'],
      ['staff', `staff${D}`, 'operator_staff'],
      ['driver', `driver${D}`, 'driver'],
    ] as const) {
      ids[key] = (
        await q(
          `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id::text AS id`,
          [email, key === 'staff' ? 'Trần Thị Bình' : `User ${key}`, role, hash],
        )
      )[0].id;
    }
    await q('INSERT INTO admins(user_id,is_master) VALUES($1,true),($2,false)', [
      ids['master'],
      ids['admin'],
    ]);
    await q('INSERT INTO operator_staff(user_id,operator_id,site_id) VALUES($1,$2,$3)', [
      ids['staff'],
      op,
      ids['site1'],
    ]);
    // T270: quyền theo trạm đọc từ sites.operator_user_id.
    await q('UPDATE sites SET operator_user_id=$1 WHERE id=$2', [ids['staff'], ids['site1']]);
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      ids['driver'],
    ]);
    await assignStaffSites(db.$client);

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
    };
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    emails = new AccountEmailService(
      db,
      { enabled: true, dashboardUrl: 'https://dash.powerme-qa.vn', logLinks: false },
      async (m) => {
        if (failNext) {
          const e = failNext;
          failNext = null;
          throw e;
        }
        sent.push(m);
      },
    );
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('migration 0060: is_master column, append-only audit table', async () => {
    await q(
      "INSERT INTO admin_audit_events(actor_user_id,target_user_id,action) VALUES($1,$1,'profile_updated')",
      [ids['master']],
    );
    await expect(q('DELETE FROM admin_audit_events')).rejects.toThrow();
    await expect(q("UPDATE admin_audit_events SET action='x_y_z'")).rejects.toThrow();
  });

  it('only a master Admin acts on Admins; sensitive actions ask for the current password', async () => {
    const plain = await token(`admin${D}`);
    const master = await token(`master${D}`);
    const newAdmin = {
      email: `new.admin${D}`,
      full_name: 'Admin Mới',
      role: 'admin',
      initial_password: FIRST_PW,
    };
    const r1 = await call('POST', '/admin/v1/users', plain, newAdmin);
    expect([r1.status, r1.body.error]).toEqual([403, 'master_admin_required']);
    const r2 = await call('POST', `/admin/v1/users/${ids['master']}/lock`, plain, { note: 'x' });
    expect([r2.status, r2.body.error]).toEqual([403, 'master_admin_required']);
    const r3 = await call('PATCH', `/admin/v1/users/${ids['master']}`, plain, { full_name: 'X' });
    expect([r3.status, r3.body.error]).toEqual([403, 'master_admin_required']);
    const r4 = await call('POST', '/admin/v1/users', master, newAdmin);
    expect([r4.status, r4.body.error]).toEqual([403, 'reauth_required']);
    const r5 = await call('POST', '/admin/v1/users', master, {
      ...newAdmin,
      current_password: 'wrong-password-1',
    });
    expect([r5.status, r5.body.error]).toEqual([403, 'invalid_current_password']);
    const r6 = await call('POST', '/admin/v1/users', master, {
      ...newAdmin,
      current_password: PASSWORD,
    });
    expect(r6.status).toBe(201);
    // The Admin sets the password; the account waits for its first login.
    expect(r6.body).toMatchObject({ role: 'admin', is_master: false, activated: false });
    ids['newAdmin'] = r6.body.id;
    expect(await audits('admin_created', ids['newAdmin']!)).toBe(1);
    // A plain Admin still manages Operator staff. The password is required and checked.
    const staffBody = {
      email: `new.staff${D}`,
      full_name: 'Nhân Viên Mới',
      role: 'operator_staff',
      operator_id: ids['operator'],
      site_id: ids['site2'],
    };
    const none = await call('POST', '/admin/v1/users', plain, staffBody);
    expect([none.status, none.body.error]).toEqual([400, 'invalid_input']);
    const weak = await call('POST', '/admin/v1/users', plain, {
      ...staffBody,
      initial_password: '1234567890',
    });
    expect([weak.status, weak.body.error]).toEqual([400, 'password_too_common']);
    const staff = await call('POST', '/admin/v1/users', plain, {
      ...staffBody,
      initial_password: FIRST_PW,
    });
    expect(staff.status).toBe(201);
    expect(staff.body.activated).toBe(false);
    ids['newStaff'] = staff.body.id;
    // The old invite route is gone.
    const invite = await call('POST', `/admin/v1/users/${ids['newStaff']}/invite`, plain, {});
    expect(invite.status).toBe(404);
  });

  it('welcome email: name, role, login and password; the queue never holds it in clear', async () => {
    const queued = await q(
      "SELECT detail FROM account_emails WHERE user_id=$1 AND kind='welcome' AND status='pending'",
      [ids['newStaff']],
    );
    expect(queued).toHaveLength(1);
    expect(JSON.stringify(queued[0].detail)).not.toContain(FIRST_PW);
    expect(queued[0].detail.sealed).toMatch(/^v1\./);
    const out = await deliver();
    const msg = out.find((m) => m.to === `new.staff${D}`)!;
    expect(msg.subject).toBe('Tài khoản PowerMe của bạn đã được tạo');
    expect(msg.subject).not.toContain(FIRST_PW);
    for (const part of ['Nhân Viên Mới', 'Nhân viên vận hành', `new.staff${D}`, FIRST_PW])
      expect(msg.text).toContain(part);
    expect(msg.text).toContain('https://dash.powerme-qa.vn/operator/login');
    const adminMsg = out.find((m) => m.to === `new.admin${D}`)!;
    expect(adminMsg.text).toContain('Quản trị viên');
    expect(adminMsg.text).toContain('https://dash.powerme-qa.vn/admin/login');
    // Sent rows no longer carry the sealed password.
    const after = await q(
      "SELECT status, detail ? 'sealed' AS has_sealed FROM account_emails WHERE kind='welcome'",
    );
    expect(after).toEqual([
      { status: 'sent', has_sealed: false },
      { status: 'sent', has_sealed: false },
    ]);
  });

  it('first successful login activates the account, once', async () => {
    const activated = async () =>
      (await q('SELECT activated_at IS NOT NULL AS a FROM users WHERE id=$1', [ids['newStaff']]))[0]
        .a;
    expect((await login(`new.staff${D}`, 'not-the-password-1')).status).toBe(401);
    expect(await activated()).toBe(false);
    expect((await login(`new.staff${D}`, FIRST_PW)).status).toBe(200);
    expect(await activated()).toBe(true);
    expect((await login(`new.staff${D}`, FIRST_PW)).status).toBe(200);
    expect(await audits('account_activated', ids['newStaff']!)).toBe(1);
    const shown = await call('GET', `/admin/v1/users/${ids['newStaff']}`, await token(`admin${D}`));
    expect(shown.body.activated).toBe(true);
  });

  it('T272: first login must change the Admin-set password, enforced by the API, once', async () => {
    const first = await login(`new.staff${D}`, FIRST_PW);
    expect(first.body.user.password_change_required).toBe(true);
    const t = first.body.access_token as string;
    // Everything but reading one's profile and changing the password is refused by the API.
    for (const [method, path, body] of [
      ['GET', '/operator/v1/sites', undefined],
      ['GET', '/operator/v1/charge-points', undefined],
      ['PATCH', '/auth/v1/me', { full_name: 'Bỏ qua màn hình' }],
    ] as const) {
      const r = await call(method, path, t, body);
      expect([path, r.status, r.body.error]).toEqual([path, 403, 'password_change_required']);
    }
    const me = await call('GET', '/auth/v1/me', t);
    expect([me.status, me.body.password_change_required]).toEqual([200, true]);
    const surfaceMe = await call('GET', '/operator/v1/me', t);
    expect([surfaceMe.status, surfaceMe.body.password_change_required]).toEqual([200, true]);
    // A refreshed token is still blocked: the flag lives in the DB, not in the token.
    const refreshed = await call('POST', '/auth/v1/refresh', undefined, {
      refresh_token: first.body.refresh_token,
    });
    expect((await call('GET', '/operator/v1/sites', refreshed.body.access_token)).body.error).toBe(
      'password_change_required',
    );
    // An Admin account created by the master is held the same way on the Admin API.
    const admin = await login(`new.admin${D}`, FIRST_PW);
    expect(admin.body.user.password_change_required).toBe(true);
    const adminList = await call('GET', '/admin/v1/users', admin.body.access_token);
    expect([adminList.status, adminList.body.error]).toEqual([403, 'password_change_required']);
    // The same password again is not a change.
    const same = await call('PUT', '/auth/v1/me/password', t, {
      current_password: FIRST_PW,
      new_password: FIRST_PW,
    });
    expect([same.status, same.body.error]).toEqual([400, 'password_unchanged']);
    const ok = await call('PUT', '/auth/v1/me/password', t, {
      current_password: FIRST_PW,
      new_password: OWN_PW,
    });
    expect(ok.status).toBe(200);
    expect((await call('GET', '/operator/v1/sites', ok.body.access_token)).status).toBe(200);
    // Once only: the next login is not asked again.
    const next = await login(`new.staff${D}`, OWN_PW);
    expect(next.body.user.password_change_required).toBe(false);
    expect(await audits('password_changed', ids['newStaff']!)).toBe(1);
    // Accounts that chose their own password (seed, older accounts) are never held.
    expect((await login(`staff${D}`)).body.user.password_change_required).toBe(false);
    // The owner is told, like any password change.
    expect((await deliver()).map((m) => [m.to, m.subject])).toEqual([
      [`new.staff${D}`, 'Mật khẩu PowerMe của bạn vừa được đổi'],
    ]);
  });

  it('a station of a suspended Operator cannot get an account (its staff could not log in)', async () => {
    const op = (
      await q(
        "INSERT INTO operators(tax_code,legal_name,status) VALUES('0400000341','ACC Ngừng','suspended') RETURNING id::text AS id",
      )
    )[0].id;
    const site = (
      await q(
        "INSERT INTO sites(site_code,operator_id,site_name) VALUES('ACC-S',$1,'Trạm ngừng') RETURNING id::text AS id",
        [op],
      )
    )[0].id;
    const plain = await token(`admin${D}`);
    const r = await call('POST', '/admin/v1/users', plain, {
      email: `off.staff${D}`,
      full_name: 'Nhân Viên Ngừng',
      role: 'operator_staff',
      site_id: site,
      initial_password: FIRST_PW,
    });
    expect([r.status, r.body.error]).toEqual([409, 'operator_inactive']);
    expect(await q('SELECT 1 FROM users WHERE email=$1', [`off.staff${D}`])).toEqual([]);
    // Moving an existing account onto that station is refused the same way.
    const move = await call('PATCH', `/admin/v1/users/${ids['newStaff']}`, plain, {
      site_id: site,
    });
    expect([move.status, move.body.error]).toEqual([409, 'operator_inactive']);
  });

  it('welcome email is cancelled if they logged in first, and fails if it cannot be unsealed', async () => {
    const plain = await token(`admin${D}`);
    const mk = async (email: string, siteKey: string) =>
      (
        await call('POST', '/admin/v1/users', plain, {
          email,
          full_name: 'Người Thử',
          role: 'operator_staff',
          operator_id: ids['operator'],
          site_id: ids[siteKey],
          initial_password: FIRST_PW,
        })
      ).body.id as string;
    const early = await mk(`early${D}`, 'site3');
    expect((await login(`early${D}`, FIRST_PW)).status).toBe(200);
    const broken = await mk(`broken${D}`, 'site4');
    await q(
      "UPDATE account_emails SET detail = jsonb_set(detail,'{sealed}','\"v1.AAAA\"'), updated_at=now() WHERE user_id=$1",
      [broken],
    );
    expect((await deliver()).map((m) => m.to)).toEqual([]);
    const rows = await q(
      "SELECT user_id::text AS id, status, status_reason, detail ? 'sealed' AS has_sealed FROM account_emails WHERE kind='welcome' AND user_id = ANY($1::bigint[]) ORDER BY id",
      [[early, broken]],
    );
    expect(rows).toEqual([
      { id: early, status: 'cancelled', status_reason: 'already_activated', has_sealed: false },
      {
        id: broken,
        status: 'failed',
        status_reason: 'sealed_secret_unreadable',
        has_sealed: false,
      },
    ]);
  });

  it('T272: no self-service forgot; an Admin sends the reset link, Admin accounts only by the master', async () => {
    const forgot = await call('POST', '/auth/v1/password/forgot', undefined, {
      email: `staff${D}`,
    });
    expect(forgot.status).toBe(404);
    const plain = await token(`admin${D}`);
    const master = await token(`master${D}`);
    const send = (id: string, t: string, body: unknown = {}) =>
      call('POST', `/admin/v1/users/${id}/password-reset`, t, body);
    const refused = [
      await send(ids['newAdmin']!, plain),
      await send(ids['admin']!, plain),
      await send(ids['driver']!, plain),
      await send('999999', plain),
      await send(ids['newStaff']!, plain, { email: `x${D}` }),
    ].map((r) => [r.status, r.body.error]);
    expect(refused).toEqual([
      [403, 'master_admin_required'],
      [409, 'cannot_reset_self'],
      [403, 'driver_password_self_only'],
      [404, 'not_found'],
      [400, 'invalid_input'],
    ]);
    const byPlain = await send(ids['staff']!, plain);
    expect([byPlain.status, byPlain.body]).toEqual([202, { status: 'accepted' }]);
    const byMaster = await send(ids['newAdmin']!, master);
    expect(byMaster.status).toBe(202);
    const rows = await q(
      "SELECT user_id::text AS u FROM account_emails WHERE kind='password_reset' ORDER BY id",
    );
    expect(rows.map((r: any) => r.u)).toEqual([ids['staff'], ids['newAdmin']]);
    const who = await q(
      "SELECT actor_user_id::text AS a FROM admin_audit_events WHERE action='password_reset_requested' ORDER BY id",
    );
    expect(who.map((r: any) => r.a)).toEqual([ids['admin'], ids['master']]);
    // The old password keeps working until the owner sets a new one.
    expect((await login(`staff${D}`)).status).toBe(200);
  });

  it('reset with the emailed link signs out every old session and refresh token', async () => {
    const before = await login(`staff${D}`);
    const out = await deliver();
    const msg = out.find((m) => m.to === `staff${D}`)!;
    expect(msg.subject).toBe('Đặt lại mật khẩu PowerMe');
    expect(msg.text).toContain('Quản trị viên PowerMe đã gửi cho bạn link đặt lại mật khẩu');
    const r = await call('POST', '/auth/v1/password/reset', undefined, {
      token: linkToken(msg),
      new_password: BINH_RESET,
    });
    expect(r.status).toBe(200);
    expect((await call('GET', '/operator/v1/me', before.body.access_token)).status).toBe(401);
    const refreshed = await call('POST', '/auth/v1/refresh', undefined, {
      refresh_token: before.body.refresh_token,
    });
    expect([refreshed.status, refreshed.body.error]).toEqual([401, 'invalid_refresh_token']);
    expect((await login(`staff${D}`)).status).toBe(401);
    expect((await login(`staff${D}`, BINH_RESET)).status).toBe(200);
    // The owner is told.
    const notice = (await deliver()).find((m) => m.to === `staff${D}`)!;
    expect(notice.subject).toBe('Mật khẩu PowerMe của bạn vừa được đổi');
    expect(await audits('password_reset', ids['staff']!)).toBe(1);
    // A new account that sets its password through the link is not asked to change it again.
    const adminMsg = out.find((m) => m.to === `new.admin${D}`)!;
    const viaLink = await call('POST', '/auth/v1/password/reset', undefined, {
      token: linkToken(adminMsg),
      new_password: OWN_PW,
    });
    expect(viaLink.status).toBe(200);
    expect((await login(`new.admin${D}`, OWN_PW)).body.user.password_change_required).toBe(false);
  });

  it('change own password: wrong current, weak or unchanged new are refused; success returns new tokens', async () => {
    const s = await login(`staff${D}`, BINH_RESET);
    const t = s.body.access_token;
    const wrong = await call('PUT', '/auth/v1/me/password', t, {
      current_password: NOT_MINE,
      new_password: BINH_NEXT,
    });
    expect([wrong.status, wrong.body.error]).toEqual([403, 'invalid_current_password']);
    expect(await audits('password_change_failed', ids['staff']!)).toBe(1);
    const weak = await call('PUT', '/auth/v1/me/password', t, {
      current_password: BINH_RESET,
      new_password: BINH_WEAK,
    });
    expect([weak.status, weak.body.error]).toEqual([400, 'password_contains_identity']);
    const same = await call('PUT', '/auth/v1/me/password', t, {
      current_password: BINH_RESET,
      new_password: BINH_RESET,
    });
    expect([same.status, same.body.error]).toEqual([400, 'password_unchanged']);
    const ok = await call('PUT', '/auth/v1/me/password', t, {
      current_password: BINH_RESET,
      new_password: BINH_NEXT,
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ token_type: 'Bearer', expires_in: 900 });
    expect((await call('GET', '/auth/v1/me', t)).status).toBe(401);
    expect((await call('GET', '/auth/v1/me', ok.body.access_token)).status).toBe(200);
    const refreshed = await call('POST', '/auth/v1/refresh', undefined, {
      refresh_token: ok.body.refresh_token,
    });
    expect(refreshed.status).toBe(200);
  });

  it('T272: đổi và đặt lại mật khẩu đồng thời chỉ ghi nhận một lần', async () => {
    const email = `staff.race${D}`;
    const hash = await hashChargePointPassword(PASSWORD);
    const [{ id }] = await q(
      `INSERT INTO users(email,full_name,role,password_hash)
       VALUES($1,'Tài khoản kiểm thử','operator_staff',$2) RETURNING id::text AS id`,
      [email, hash],
    );
    await q("INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'manager')", [
      id,
      ids['operator'],
    ]);
    const accessToken = await token(email);
    const reset = await chargeTransaction(db, (client) => issueToken(client, id, 'password_reset'));
    const [changed, resetResult] = await Promise.all([
      call('PUT', '/auth/v1/me/password', accessToken, {
        current_password: PASSWORD,
        new_password: BINH_NEXT,
      }),
      call('POST', '/auth/v1/password/reset', undefined, {
        token: reset.token,
        new_password: OWN_PW,
      }),
    ]);
    if (changed.status === 200) {
      expect([resetResult.status, resetResult.body.error]).toEqual([400, 'invalid_token']);
    } else {
      expect([401, 403]).toContain(changed.status);
      expect(resetResult.status).toBe(200);
    }
    expect((await q('SELECT token_version FROM users WHERE id=$1', [id]))[0].token_version).toBe(1);
    expect((await login(email, changed.status === 200 ? BINH_NEXT : OWN_PW)).status).toBe(200);
  });

  it('GET/PATCH /auth/v1/me: own profile, stations of an Operator, master flag of an Admin', async () => {
    const staff = await token(`staff${D}`, BINH_NEXT);
    const me = await call('GET', '/auth/v1/me', staff);
    expect(me.body).toMatchObject({
      user_id: ids['staff'],
      email: `staff${D}`,
      role: 'operator_staff',
      is_master: false,
      operator: { id: ids['operator'], legal_name: 'ACC Operator' },
    });
    expect(me.body.sites.map((x: any) => x.site_code)).toContain('ACC-1');
    const patched = await call('PATCH', '/auth/v1/me', staff, {
      full_name: '  Trần Bình  ',
      phone_number: '0903334444',
    });
    expect(patched.body).toMatchObject({ full_name: 'Trần Bình', phone_number: '+84903334444' });
    const bad = await call('PATCH', '/auth/v1/me', staff, { email: `x${D}` });
    expect(bad.status).toBe(400);
    const master = await call('GET', '/auth/v1/me', await token(`master${D}`));
    expect(master.body).toMatchObject({ role: 'admin', is_master: true });
    expect(master.body.sites).toBeUndefined();
    expect((await call('GET', '/auth/v1/me')).status).toBe(401);
  });

  it('one fixed master: a plain Admin sees no other Admin; only the master changes roles', async () => {
    const plain = await token(`admin${D}`);
    const master = await token(`master${D}`);
    const emails = async (t: string) =>
      (await call('GET', '/admin/v1/users?role=staff_all&page_size=100', t)).body.items.map(
        (u: any) => u.email,
      ) as string[];
    const seenByPlain = await emails(plain);
    expect(seenByPlain).toEqual(expect.arrayContaining([`admin${D}`, `staff${D}`]));
    expect(seenByPlain).not.toContain(`master${D}`);
    expect(seenByPlain).not.toContain(`new.admin${D}`);
    expect(await emails(master)).toEqual(
      expect.arrayContaining([`master${D}`, `admin${D}`, `new.admin${D}`, `staff${D}`]),
    );
    expect((await call('GET', `/admin/v1/users/${ids['master']}`, plain)).status).toBe(404);
    expect((await call('GET', `/admin/v1/users/${ids['admin']}`, plain)).status).toBe(200);
    // Only the master changes roles, even between Operator job titles.
    const roleBody = {
      role: 'operator_staff',
      site_id: ids['site1'],
    };
    const byPlain = await call('PUT', `/admin/v1/users/${ids['staff']}/role`, plain, roleBody);
    expect([byPlain.status, byPlain.body.error]).toEqual([403, 'master_admin_required']);
    const byMaster = await call('PUT', `/admin/v1/users/${ids['staff']}/role`, master, roleBody);
    expect(byMaster.status).toBe(200);
    // No route grants the master flag, and the database allows only one master.
    const grant = await call('PUT', `/admin/v1/users/${ids['admin']}/master`, master, {
      is_master: true,
      current_password: PASSWORD,
    });
    expect(grant.status).toBe(404);
    await expect(
      q('UPDATE admins SET is_master = true WHERE user_id = $1', [ids['admin']]),
    ).rejects.toThrow(/admins_single_master_key/);
  });

  it('lock and unlock of staff email the owner; audit log is master only', async () => {
    await deliver(); // emails queued by earlier tests
    const plain = await token(`admin${D}`);
    expect((await call('GET', '/admin/v1/audit-events', plain)).body.error).toBe(
      'master_admin_required',
    );
    await call('POST', `/admin/v1/users/${ids['staff']}/lock`, plain, { note: 'Kiểm tra' });
    await call('POST', `/admin/v1/users/${ids['staff']}/unlock`, plain, { note: 'Xong' });
    expect((await deliver()).filter((m) => m.to === `staff${D}`).map((m) => m.subject)).toEqual([
      'Tài khoản PowerMe của bạn đã bị khoá',
      'Tài khoản PowerMe của bạn đã được mở khoá',
    ]);
    const log = await call(
      'GET',
      `/admin/v1/audit-events?user_id=${ids['staff']}&page_size=50`,
      await token(`master${D}`),
    );
    expect(log.body.items.map((e: any) => e.action)).toEqual(
      expect.arrayContaining([
        'account_locked',
        'account_unlocked',
        'password_changed',
        'password_reset',
        'password_reset_requested',
      ]),
    );
    expect(JSON.stringify(log.body)).not.toMatch(/password_hash|token_hash|#token=/);
  });

  it('email worker: retryable failure retries later, demo domains and disabled mail are skipped', async () => {
    await q('DELETE FROM account_emails');
    await chargeTransaction(db, async (c) => {
      await c.query(
        "INSERT INTO account_emails(user_id,kind,expires_at) VALUES($1,'password_changed',now()+interval '1 day')",
        [ids['staff']],
      );
    });
    failNext = new MailUnavailableError(true, 'mail_unavailable');
    expect(await deliver()).toEqual([]);
    const row = (await q('SELECT status,status_reason,attempt_count FROM account_emails'))[0];
    expect(row).toEqual({ status: 'pending', status_reason: 'mail_unavailable', attempt_count: 1 });
    // A user on a reserved demo domain is skipped, never sent.
    const demo = (
      await q(
        "INSERT INTO users(email,full_name,role) VALUES('x@demo.test','X','operator_staff') RETURNING id::text AS id",
      )
    )[0].id;
    await q(
      "INSERT INTO account_emails(user_id,kind,expires_at) VALUES($1,'account_locked',now()+interval '1 day')",
      [demo],
    );
    await deliver();
    expect(
      (await q('SELECT status,status_reason FROM account_emails WHERE user_id=$1', [demo]))[0],
    ).toEqual({ status: 'skipped', status_reason: 'reserved_domain' });
  });

  it('rate limits: reset links per account; reset is 429 with Retry-After per IP', async () => {
    // 1 earlier link for staff in this file; 2 more pass, then 429 for that account only.
    const plain = await token(`admin${D}`);
    const links = [];
    for (let i = 0; i < 3; i++)
      links.push(
        (await call('POST', `/admin/v1/users/${ids['staff']}/password-reset`, plain, {})).status,
      );
    expect(links).toEqual([202, 202, 429]);
    expect(
      (await call('POST', `/admin/v1/users/${ids['newStaff']}/password-reset`, plain, {})).status,
    ).toBe(202);
    let last = { status: 0, retryAfter: null as string | null, body: null as any };
    for (let i = 0; i < 12; i++)
      last = await call('POST', '/auth/v1/password/reset', undefined, {
        token: 'A'.repeat(43),
        new_password: BINH_NEXT,
      });
    expect([last.status, last.body.error]).toEqual([429, 'too_many_attempts']);
    expect(Number(last.retryAfter)).toBeGreaterThan(0);
    // A stolen Admin token cannot guess the confirmation password: 5 wrong ones lock the Admin.
    const master = await token(`master${D}`);
    const codes = [];
    for (let i = 0; i < 6; i++)
      codes.push(
        (
          await call('POST', `/admin/v1/users/${ids['admin']}/lock`, master, {
            note: 'Thử',
            current_password: `guess-${i}-password`,
          })
        ).body.error,
      );
    expect(codes).toEqual([...Array(5).fill('invalid_current_password'), 'too_many_attempts']);
  });
});
