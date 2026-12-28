/**
 * ADR-0034 — Admin chính, hồ sơ của mình, quên / đặt lại / đổi mật khẩu, lời mời, email tài khoản,
 * nhật ký và giới hạn tần suất, qua HTTP thật (ConsoleServer) và Postgres. Email gửi bằng bộ gửi giả
 * (AccountEmailService chạy tay). Needs DATABASE_URL.
 *
 * Thứ tự các ca có ý nghĩa: giới hạn tần suất (theo IP 127.0.0.1) nằm cuối file.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { AccountEmailService } from '../src/accounts/account-email.service.js';
import { hashToken } from '../src/accounts/account-tokens.js';
import { assertMasterRemains } from '../src/accounts/master-admin.js';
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

describeDb('ADR-0034 staff accounts: master admin, passwords, account emails', () => {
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
      `INSERT INTO sites(site_code,operator_id,site_name) VALUES('ACC-1',$1,'Trạm A'),('ACC-2',$1,'Trạm B')
       RETURNING id::text AS id`,
      [op],
    );
    ids['site1'] = sites[0].id;
    ids['site2'] = sites[1].id;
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
    await q(
      "INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,'manager',$3)",
      [ids['staff'], op, ids['site1']],
    );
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
    const newAdmin = { email: `new.admin${D}`, full_name: 'Admin Mới', role: 'admin' };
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
    // No initial_password → invite: no password yet, an invite email is queued.
    expect(r6.body).toMatchObject({ role: 'admin', is_master: false, password_set: false });
    ids['newAdmin'] = r6.body.id;
    expect(await audits('admin_created', ids['newAdmin']!)).toBe(1);
    expect(await audits('invite_sent', ids['newAdmin']!)).toBe(1);
    // A plain Admin still manages Operator staff.
    const staff = await call('POST', '/admin/v1/users', plain, {
      email: `invited.staff${D}`,
      full_name: 'Nhân Viên Mời',
      role: 'operator_staff',
      operator_id: ids['operator'],
      site_id: ids['site2'],
      staff_role: 'technician',
    });
    expect(staff.status).toBe(201);
    expect(staff.body.password_set).toBe(false);
    ids['invited'] = staff.body.id;
  });

  it('invite email → set password with the link → log in; the link works once', async () => {
    const out = await deliver();
    const msg = out.find((m) => m.to === `invited.staff${D}`)!;
    expect(msg.subject).toBe('Mời bạn đặt mật khẩu tài khoản PowerMe');
    expect(msg.subject).not.toMatch(/token/);
    expect(msg.text).toMatch(/^https:\/\/dash\.powerme-qa\.vn\/reset-password#token=/m);
    const t = linkToken(msg);
    // The DB holds only the SHA-256 of the emailed token.
    expect(
      (
        await q('SELECT count(*)::int AS n FROM account_tokens WHERE token_hash=$1', [hashToken(t)])
      )[0].n,
    ).toBe(1);
    // A weak password is refused and the token stays usable (the transaction rolled back).
    const weak = await call('POST', '/auth/v1/password/reset', undefined, {
      token: t,
      new_password: '1234567890',
    });
    expect([weak.status, weak.body.error]).toEqual([400, 'password_too_common']);
    const ok = await call('POST', '/auth/v1/password/reset', undefined, {
      token: t,
      new_password: 'tram-sac-dem-mua-7',
    });
    expect(ok.body).toEqual({ status: 'password_set', email: `invited.staff${D}`, invite: true });
    expect((await login(`invited.staff${D}`, 'tram-sac-dem-mua-7')).status).toBe(200);
    const again = await call('POST', '/auth/v1/password/reset', undefined, {
      token: t,
      new_password: 'tram-sac-dem-mua-8',
    });
    expect([again.status, again.body.error]).toEqual([400, 'invalid_token']);
    expect(await audits('password_set_by_invite', ids['invited']!)).toBe(1);
    // Resending an invite to an account that has a password is refused.
    const resend = await call(
      'POST',
      `/admin/v1/users/${ids['invited']}/invite`,
      await token(`admin${D}`),
      {},
    );
    expect([resend.status, resend.body.error]).toEqual([409, 'password_already_set']);
  });

  it('forgot password answers the same for unknown, driver and real accounts', async () => {
    const answers = [];
    for (const email of [`nobody${D}`, `driver${D}`, `staff${D}`]) {
      const started = Date.now();
      const r = await call('POST', '/auth/v1/password/forgot', undefined, { email });
      answers.push([r.status, r.body, Date.now() - started >= 380]);
    }
    expect(answers).toEqual([
      [202, { status: 'accepted' }, true],
      [202, { status: 'accepted' }, true],
      [202, { status: 'accepted' }, true],
    ]);
    const rows = await q(
      "SELECT user_id::text AS u FROM account_emails WHERE kind='password_reset'",
    );
    expect(rows.map((r: any) => r.u)).toEqual([ids['staff']]);
  });

  it('reset with the emailed link signs out every old session and refresh token', async () => {
    const before = await login(`staff${D}`);
    const msg = (await deliver()).find((m) => m.to === `staff${D}`)!;
    expect(msg.subject).toBe('Đặt lại mật khẩu PowerMe');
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

  it('GET/PATCH /auth/v1/me: own profile, stations of an Operator, master flag of an Admin', async () => {
    const staff = await token(`staff${D}`, BINH_NEXT);
    const me = await call('GET', '/auth/v1/me', staff);
    expect(me.body).toMatchObject({
      user_id: ids['staff'],
      email: `staff${D}`,
      role: 'operator_staff',
      is_master: false,
      operator: { id: ids['operator'], legal_name: 'ACC Operator' },
      staff_role: 'manager',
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

  it('master flag: grant, refuse own change, emails the owner; last master cannot go', async () => {
    const master = await token(`master${D}`);
    const own = await call('PUT', `/admin/v1/users/${ids['master']}/master`, master, {
      is_master: false,
      current_password: PASSWORD,
    });
    expect([own.status, own.body.error]).toEqual([409, 'cannot_change_own_master']);
    const grant = await call('PUT', `/admin/v1/users/${ids['admin']}/master`, master, {
      is_master: true,
      current_password: PASSWORD,
    });
    expect(grant.body).toMatchObject({ id: ids['admin'], is_master: true });
    // Takes effect on the next request: the former plain Admin can now see the audit log.
    expect((await call('GET', '/admin/v1/audit-events', await token(`admin${D}`))).status).toBe(
      200,
    );
    const notStaff = await call('PUT', `/admin/v1/users/${ids['staff']}/master`, master, {
      is_master: true,
      current_password: PASSWORD,
    });
    expect([notStaff.status, notStaff.body.error]).toEqual([409, 'not_an_admin']);
    const revoke = await call('PUT', `/admin/v1/users/${ids['admin']}/master`, master, {
      is_master: false,
      current_password: PASSWORD,
    });
    expect(revoke.body.is_master).toBe(false);
    const out = await deliver();
    expect(out.filter((m) => m.to === `admin${D}`).map((m) => m.subject)).toEqual([
      'Bạn đã được cấp quyền Quản trị viên chính PowerMe',
      'Quyền Quản trị viên chính PowerMe của bạn đã bị gỡ',
    ]);
    await expect(
      chargeTransaction(db, (c) => assertMasterRemains(c, ids['master']!)),
    ).rejects.toMatchObject({ status: 409, code: 'last_master_admin' });
  });

  it('lock and unlock of staff email the owner; audit log is master only', async () => {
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

  it('rate limits: forgot is silent per email; reset is 429 with Retry-After per IP', async () => {
    await q("DELETE FROM account_emails WHERE kind='password_reset'");
    // 1 earlier forgot for staff in this file; 2 more pass, the next ones are silently dropped.
    for (let i = 0; i < 4; i++) {
      const r = await call('POST', '/auth/v1/password/forgot', undefined, { email: `staff${D}` });
      expect(r.status).toBe(202);
    }
    expect(
      Number(
        (await q("SELECT count(*)::int AS n FROM account_emails WHERE kind='password_reset'"))[0].n,
      ),
    ).toBe(2);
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
          await call('PUT', `/admin/v1/users/${ids['admin']}/master`, master, {
            is_master: true,
            current_password: `guess-${i}-password`,
          })
        ).body.error,
      );
    expect(codes).toEqual([...Array(5).fill('invalid_current_password'), 'too_many_attempts']);
  });
});
