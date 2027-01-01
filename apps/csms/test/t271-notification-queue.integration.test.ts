/**
 * T271-A — hàng đợi thông báo trên Postgres thật, FCM và SMTP giả: `enqueue` (chống trùng, rollback,
 * thiết bị còn hiệu lực), việc nền gửi (hai worker, khởi động lại, thử lại, hết hạn, UNREGISTERED,
 * email tắt / tên miền dành riêng, thiết bị thu hồi sau khi vào hàng đợi). Cuối cùng quét log: không
 * có mã Firebase, email, khoá.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import type { BackgroundWorkConfig } from '../src/billing/background-work.config.js';
import { MailUnavailableError, type MailMessage } from '../src/common/mailer.js';
import { createDb, type Db } from '../src/db/db.module.js';
import type { PushMessage, PushResult, PushSender } from '../src/notifications/fcm-client.js';
import type { NotificationConfig } from '../src/notifications/notification.config.js';
import {
  NOTIFICATION_MAX_ATTEMPTS,
  NotificationService,
  type NotificationItem,
} from '../src/notifications/notification.service.js';
import {
  registerDevice,
  revokeAllDevices,
  revokeSessionDevices,
} from '../src/notifications/push-devices.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { notificationFixture, type NotificationFixture } from './helpers/notification-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const WORK: BackgroundWorkConfig = {
  enabled: true,
  intervalMs: 30_000,
  batchSize: 20,
  leaseMs: 120_000,
};
const CONFIG: NotificationConfig = { fcm: null, emailEnabled: true, refreshTtlS: 3600 };

/** FCM giả: trả theo hàng `script` (hết thì 200), ghi lại tin đã gửi. */
class FakePush implements PushSender {
  sent: PushMessage[] = [];
  script: PushResult[] = [];
  delayMs = 0;
  async send(m: PushMessage): Promise<PushResult> {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    this.sent.push(m);
    return (
      this.script.shift() ?? { kind: 'sent', messageId: `projects/p/messages/${this.sent.length}` }
    );
  }
}

describeDb('T271-A: hàng đợi thông báo', () => {
  let db: Db;
  let f: NotificationFixture;
  let push: FakePush;
  let mails: MailMessage[];
  let mailError: Error | null;
  const secrets: string[] = [];
  const logs: string[] = [];
  const runner = {
    register: jest.fn(),
    kick: jest.fn(),
    kickAt: jest.fn(),
  } as unknown as BackgroundWorkRunner;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
  const service = (config: Partial<NotificationConfig> = {}, sender: PushSender | null = push) =>
    new NotificationService(
      db,
      { ...CONFIG, ...config },
      async (m) => {
        if (mailError) throw mailError;
        mails.push(m);
      },
      sender,
      runner,
      WORK,
    );
  const run = (s: NotificationService) => s.runDue(20, new AbortController().signal);
  /** Giả đồng hồ chạy tới lượt kế: đưa mọi dòng pending về đến hạn. */
  const due = () =>
    q(
      `UPDATE session_notifications SET next_attempt_at = now(), updated_at = now()
       WHERE status = 'pending'`,
    );
  const rows = (session: number) =>
    q(
      `SELECT id::int, channel, device_id::int, status, status_reason, attempt_count, sent_at,
         provider_message_id FROM session_notifications WHERE session_id = $1 ORDER BY id`,
      [session],
    );

  async function setup(o: { devices?: number; email?: string } = {}) {
    const driver = await f.driver();
    const session = await f.session(driver);
    const devices: number[] = [];
    for (let i = 0; i < (o.devices ?? 1); i++) {
      const code = `fid-${randomUUID()}`;
      secrets.push(code);
      devices.push(await f.device(driver, { sid: randomUUID(), code }));
    }
    const email = o.email ?? `driver-${driver}@mail.powerme-test-domain.vn`;
    secrets.push(email);
    await q(`UPDATE users SET email = $2, updated_at = now() WHERE id = $1`, [driver, email]);
    return { driver, session, devices, email };
  }
  const item = (
    s: { driver: number; session: number },
    o: Partial<NotificationItem> = {},
  ): NotificationItem => ({
    sessionId: s.session,
    driverId: s.driver,
    kind: 'charging_ended',
    episodeAt: new Date('2026-12-10T02:00:00Z'),
    noticeAt: new Date('2026-12-10T02:30:00Z'),
    title: 'Sạc đã ngừng',
    body: 'Xe đã ngừng nhận điện. Vui lòng rút súng.',
    expiresAt: new Date(Date.now() + 3_600_000),
    email: false,
    ...o,
  });
  const enqueue = (s: NotificationService, items: NotificationItem[]) =>
    s.enqueue(db.$client, items);

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    f = notificationFixture(db.$client, 'T271Q');
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      });
  });
  beforeEach(async () => {
    // Mỗi ca chỉ thấy dòng của nó: dòng còn chờ của ca trước bị huỷ.
    await q(
      `UPDATE session_notifications SET status = 'cancelled', status_reason = 'test_reset',
         updated_at = now() WHERE status = 'pending'`,
    );
    push = new FakePush();
    mails = [];
    mailError = null;
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await db?.$client.end();
  });

  it('đăng ký việc nền session-notification-send trong onModuleInit', () => {
    const svc = service();
    svc.onModuleInit();
    expect(runner.register).toHaveBeenCalledWith(svc);
    expect(svc.name).toBe('session-notification-send');
  });

  describe('enqueue', () => {
    it('một dòng mỗi thiết bị còn hiệu lực + email; gọi lại cùng khoá không thêm; khác episode_at thêm', async () => {
      const s = await setup({ devices: 2 });
      const svc = service({}, push);
      expect(await enqueue(svc, [item(s, { email: true })])).toBe(3);
      expect(await enqueue(svc, [item(s, { email: true })])).toBe(0);
      expect(
        await enqueue(svc, [item(s, { email: true, episodeAt: new Date('2026-12-10T03:00:00Z') })]),
      ).toBe(3);
      const r = await rows(s.session);
      expect(r).toHaveLength(6);
      expect(r.filter((x) => x['channel'] === 'push').map((x) => x['device_id'])).toEqual([
        ...s.devices,
        ...s.devices,
      ]);
      expect(r.every((x) => x['status'] === 'pending')).toBe(true);
    });

    it('transaction của người gọi rollback → không còn dòng nào', async () => {
      const s = await setup();
      const c = await db.$client.connect();
      try {
        await c.query('BEGIN');
        expect(await service().enqueue(c, [item(s, { email: true })])).toBe(2);
        await c.query('ROLLBACK');
      } finally {
        c.release();
      }
      expect(await rows(s.session)).toEqual([]);
    });

    it('bỏ thiết bị đã thu hồi, quá TTL, sid bị thu hồi, token_version cũ; không thiết bị → không dòng push', async () => {
      const s = await setup({ devices: 4 });
      const [revoked, stale, loggedOut, oldVer] = s.devices as [number, number, number, number];
      await q(
        `UPDATE driver_push_devices SET revoked_at = now(), revoked_reason = 'app_request',
           registration_id = NULL, updated_at = now() WHERE id = $1`,
        [revoked],
      );
      await q(
        `UPDATE driver_push_devices SET last_seen_at = now() - interval '2 hours', updated_at = now()
         WHERE id = $1`,
        [stale],
      );
      const sid = (
        await q(`SELECT login_session_id FROM driver_push_devices WHERE id=$1`, [loggedOut])
      )[0]!['login_session_id'];
      await q(
        `INSERT INTO driver_refresh_revocations(jti, user_id, expires_at) VALUES($1, $2, now() + interval '1 day')`,
        [sid, s.driver],
      );
      await q(
        `UPDATE driver_push_devices SET token_version = 7, updated_at = now() WHERE id = $1`,
        [oldVer],
      );
      expect(await enqueue(service(), [item(s)])).toBe(0);
      const lonely = await setup({ devices: 0 });
      expect(await enqueue(service(), [item(lonely, { email: true })])).toBe(1);
      expect((await rows(lonely.session)).map((r) => r['channel'])).toEqual(['email']);
    });

    it('PUT đã xác thực, logoutAll chạy, rồi PUT mới ghi → thiết bị đó không nhận push', async () => {
      const s = await setup({ devices: 0 });
      const sid = randomUUID();
      const code = `fid-${randomUUID()}`;
      secrets.push(code);
      // PUT đã qua authenticateDriverSession với ver 0 …
      const principal = { driverId: String(s.driver), sessionId: sid, tokenVersion: 0 };
      // … thì logoutAll commit (ver → 1, thu hồi thiết bị) …
      const c = await db.$client.connect();
      try {
        await c.query('BEGIN');
        await c.query(
          'UPDATE users SET token_version = token_version + 1, updated_at = now() WHERE id = $1',
          [s.driver],
        );
        await revokeAllDevices(c, String(s.driver), 'logout_all');
        await c.query('COMMIT');
      } finally {
        c.release();
      }
      // … rồi PUT mới ghi dòng thiết bị.
      await registerDevice(db.$client, {
        ...principal,
        kind: 'fid',
        registrationId: code,
        platform: 'android',
      });
      expect(
        await q(`SELECT token_version FROM driver_push_devices WHERE registration_id=$1`, [code]),
      ).toEqual([{ token_version: 0 }]);
      expect(await enqueue(service(), [item(s)])).toBe(0);
    });

    it('push tắt → dòng skipped / push_not_configured; email tắt → skipped / email_disabled', async () => {
      const s = await setup();
      expect(
        await enqueue(service({ emailEnabled: false }, null), [item(s, { email: true })]),
      ).toBe(2);
      expect(
        (await rows(s.session)).map((r) => [r['channel'], r['status'], r['status_reason']]),
      ).toEqual([
        ['push', 'skipped', 'push_not_configured'],
        ['email', 'skipped', 'email_disabled'],
      ]);
    });

    it('item sai → ném trước khi chạy SQL', async () => {
      const s = await setup();
      await expect(enqueue(service(), [item(s, { title: '' })])).rejects.toThrow(
        'notification_invalid_item',
      );
      await expect(enqueue(service(), [item(s, { body: 'x'.repeat(501) })])).rejects.toThrow(
        'notification_invalid_item',
      );
    });
  });

  describe('gửi', () => {
    it('push: đúng mã, đúng trường, data notice_key = kind@ISO, tag theo phiên; email: lấy địa chỉ lúc gửi', async () => {
      const s = await setup();
      const svc = service();
      await enqueue(svc, [item(s, { email: true })]);
      const code = (
        await q(`SELECT registration_id FROM driver_push_devices WHERE id=$1`, [s.devices[0]])
      )[0]!['registration_id'];
      const newEmail = `moi-${s.driver}@mail.powerme-test-domain.vn`;
      secrets.push(newEmail);
      await q(`UPDATE users SET email = $2, updated_at = now() WHERE id = $1`, [
        s.driver,
        newEmail,
      ]);
      await run(svc);
      expect(push.sent).toEqual([
        expect.objectContaining({
          registrationKind: 'fid',
          registrationId: code,
          title: 'Sạc đã ngừng',
          data: {
            kind: 'charging_ended',
            session_id: String(s.session),
            notice_key: 'charging_ended@2026-12-10T02:30:00.000Z',
            episode_at: '2026-12-10T02:00:00.000Z',
          },
          tag: `session-${s.session}`,
        }),
      ]);
      expect(push.sent[0]!.ttlSeconds).toBeGreaterThan(3500);
      expect(mails).toEqual([{ to: newEmail, subject: 'Sạc đã ngừng', text: item(s).body }]);
      expect(await rows(s.session)).toMatchObject([
        { status: 'sent', attempt_count: 1, provider_message_id: 'projects/p/messages/1' },
        { status: 'sent', attempt_count: 1 },
      ]);
    });

    it('hai worker cùng chạy → mỗi dòng gửi đúng một lần', async () => {
      const s = await setup({ devices: 6 });
      await enqueue(service(), [item(s)]);
      push.delayMs = 30;
      await Promise.all([run(service()), run(service()), run(service())]);
      expect(push.sent).toHaveLength(6);
      expect(new Set(push.sent.map((m) => m.registrationId)).size).toBe(6);
      expect((await rows(s.session)).every((r) => r['status'] === 'sent')).toBe(true);
    });

    it('dựng lại service giữa chừng: dòng sent không gửi lại, dòng pending được gửi tiếp', async () => {
      const s = await setup({ devices: 2 });
      await enqueue(service(), [item(s)]);
      push.script = [
        { kind: 'sent', messageId: 'm/1' },
        { kind: 'retry', code: 'fcm_unavailable' },
      ];
      await run(service());
      expect(push.sent).toHaveLength(2);
      // "Khởi động lại": service mới, FCM giả mới.
      push = new FakePush();
      await due();
      await run(service());
      expect(push.sent).toHaveLength(1);
      // Làn song song: dòng nào nhận kết quả nào không cố định; chỉ cần một dòng mỗi kiểu.
      expect((await rows(s.session)).map((r) => [r['status'], r['attempt_count']]).sort()).toEqual([
        ['sent', 1],
        ['sent', 2],
      ]);
    });

    it('503 rồi 200 → sent, attempt_count 2, đánh thức đúng lúc thử lại', async () => {
      const s = await setup();
      const svc = service();
      await enqueue(svc, [item(s)]);
      push.script = [{ kind: 'retry', code: 'fcm_unavailable' }];
      (runner.kickAt as jest.Mock).mockClear();
      await run(svc);
      const [pending] = await q(
        `SELECT status, status_reason, extract(epoch FROM next_attempt_at - now())::int AS wait
         FROM session_notifications WHERE session_id = $1`,
        [s.session],
      );
      expect(pending).toMatchObject({ status: 'pending', status_reason: 'fcm_unavailable' });
      expect(Number(pending!['wait'])).toBeGreaterThanOrEqual(28);
      expect(Number(pending!['wait'])).toBeLessThanOrEqual(30);
      expect(runner.kickAt).toHaveBeenCalledWith('session-notification-send', expect.any(Date));
      await due();
      await run(svc);
      expect(await rows(s.session)).toMatchObject([
        { status: 'sent', attempt_count: 2, status_reason: null },
      ]);
    });

    it(`lỗi mãi → failed sau ${NOTIFICATION_MAX_ATTEMPTS} lượt; 429 chờ ít nhất 60 s`, async () => {
      const s = await setup();
      const svc = service();
      await enqueue(svc, [item(s)]);
      push.script = Array.from({ length: 10 }, () => ({ kind: 'retry', code: 'fcm_rate_limited' }));
      await run(svc);
      const [first] = await q(
        `SELECT extract(epoch FROM next_attempt_at - now())::int AS wait FROM session_notifications
         WHERE session_id = $1`,
        [s.session],
      );
      expect(Number(first!['wait'])).toBeGreaterThanOrEqual(58);
      for (let i = 1; i < NOTIFICATION_MAX_ATTEMPTS + 2; i++) {
        await due();
        await run(svc);
      }
      expect(push.sent).toHaveLength(NOTIFICATION_MAX_ATTEMPTS);
      expect(await rows(s.session)).toMatchObject([
        { status: 'failed', status_reason: 'fcm_rate_limited', attempt_count: 4 },
      ]);
    });

    it('lượt kế rơi sau expires_at → failed với mã lỗi cuối', async () => {
      const s = await setup();
      await enqueue(service(), [item(s, { expiresAt: new Date(Date.now() + 10_000) })]);
      push.script = [{ kind: 'retry', code: 'fcm_network' }];
      await run(service());
      expect(await rows(s.session)).toMatchObject([
        { status: 'failed', status_reason: 'fcm_network', attempt_count: 1 },
      ]);
    });

    it('quá hạn → expired, không gọi FCM', async () => {
      const s = await setup();
      await enqueue(service(), [item(s, { expiresAt: new Date(Date.now() + 50), email: true })]);
      await new Promise((r) => setTimeout(r, 100));
      await run(service());
      expect(push.sent).toEqual([]);
      expect(mails).toEqual([]);
      expect((await rows(s.session)).map((r) => r['status'])).toEqual(['expired', 'expired']);
    });

    it('404 UNREGISTERED → failed, thiết bị bị thu hồi, registration_id NULL', async () => {
      const s = await setup();
      await enqueue(service(), [item(s)]);
      push.script = [{ kind: 'failed', code: 'fcm_unregistered', revokeDevice: true }];
      await run(service());
      expect(await rows(s.session)).toMatchObject([
        { status: 'failed', status_reason: 'fcm_unregistered', attempt_count: 1 },
      ]);
      expect(
        await q(`SELECT registration_id, revoked_reason FROM driver_push_devices WHERE id=$1`, [
          s.devices[0],
        ]),
      ).toEqual([{ registration_id: null, revoked_reason: 'unregistered' }]);
    });

    it('lỗi vĩnh viễn khác không thu hồi thiết bị', async () => {
      const s = await setup();
      await enqueue(service(), [item(s)]);
      push.script = [{ kind: 'failed', code: 'fcm_sender_id_mismatch', revokeDevice: false }];
      await run(service());
      expect(await rows(s.session)).toMatchObject([{ status: 'failed' }]);
      expect(
        (await q(`SELECT revoked_at FROM driver_push_devices WHERE id=$1`, [s.devices[0]]))[0]![
          'revoked_at'
        ],
      ).toBeNull();
    });

    it('email tới tên miền dành riêng và khi tắt cấu hình → không gọi SMTP', async () => {
      const reserved = await setup({ devices: 0, email: 'x@demo.example.com' });
      const off = await setup({ devices: 0 });
      await enqueue(service(), [item(reserved, { email: true }), item(off, { email: true })]);
      await run(service({ emailEnabled: false }));
      expect(mails).toEqual([]);
      expect(await rows(reserved.session)).toMatchObject([{ status: 'skipped' }]);
      expect(await rows(off.session)).toMatchObject([
        { status: 'skipped', status_reason: 'email_disabled' },
      ]);
      const reserved2 = await setup({ devices: 0, email: 'y@tram.test' });
      await enqueue(service(), [item(reserved2, { email: true })]);
      await run(service());
      expect(mails).toEqual([]);
      expect(await rows(reserved2.session)).toMatchObject([
        { status: 'skipped', status_reason: 'reserved_domain' },
      ]);
    });

    it('SMTP lỗi tạm → thử lại; thiếu cấu hình → failed / email_not_configured', async () => {
      const s = await setup({ devices: 0 });
      await enqueue(service(), [item(s, { email: true })]);
      mailError = new MailUnavailableError(true, 'mail_unavailable');
      await run(service());
      expect(await rows(s.session)).toMatchObject([
        { status: 'pending', status_reason: 'mail_unavailable', attempt_count: 1 },
      ]);
      mailError = new MailUnavailableError(false, 'mail_not_configured');
      await due();
      await run(service());
      expect(await rows(s.session)).toMatchObject([
        { status: 'failed', status_reason: 'email_not_configured', attempt_count: 2 },
      ]);
    });

    it('logout chỉ máy đó: dòng đang chờ của máy đó thành cancelled / device_revoked', async () => {
      const s = await setup({ devices: 2 });
      await enqueue(service(), [item(s)]);
      const sid = (
        await q(`SELECT login_session_id FROM driver_push_devices WHERE id=$1`, [s.devices[0]])
      )[0]!['login_session_id'] as string;
      await revokeSessionDevices(db.$client, String(s.driver), sid, 'logout');
      await run(service());
      expect(
        (await rows(s.session)).map((r) => [r['device_id'], r['status'], r['status_reason']]),
      ).toEqual([
        [s.devices[0], 'cancelled', 'device_revoked'],
        [s.devices[1], 'sent', null],
      ]);
    });

    it('logoutAll sau khi vào hàng đợi (token_version đổi) → cancelled', async () => {
      const s = await setup();
      await enqueue(service(), [item(s)]);
      await q(
        'UPDATE users SET token_version = token_version + 1, updated_at = now() WHERE id = $1',
        [s.driver],
      );
      await run(service());
      expect(push.sent).toEqual([]);
      expect(await rows(s.session)).toMatchObject([
        { status: 'cancelled', status_reason: 'device_revoked' },
      ]);
    });

    it('tài khoản bị khoá: push cancelled, email vẫn gửi; tài khoản đóng: email cancelled', async () => {
      const locked = await setup();
      const closed = await setup({ devices: 0 });
      await enqueue(service(), [item(locked, { email: true }), item(closed, { email: true })]);
      await q(`UPDATE users SET account_status = 'suspended', updated_at = now() WHERE id = $1`, [
        locked.driver,
      ]);
      await q(`UPDATE users SET account_status = 'closed', updated_at = now() WHERE id = $1`, [
        closed.driver,
      ]);
      await run(service());
      expect(push.sent).toEqual([]);
      expect(mails.map((m) => m.to)).toEqual([locked.email]);
      expect((await rows(locked.session)).map((r) => [r['status'], r['status_reason']])).toEqual([
        ['cancelled', 'account_inactive'],
        ['sent', null],
      ]);
      expect(await rows(closed.session)).toMatchObject([
        { status: 'cancelled', status_reason: 'account_closed' },
      ]);
    });

    it('một làn lỗi khi giữ chỗ, làn khác đang gửi → runDue chỉ kết thúc sau khi làn kia ghi xong', async () => {
      const s = await setup();
      await enqueue(service(), [item(s)]);
      // Lần connect thứ hai (= làn thứ hai giữ chỗ) lỗi; các lần khác đi pool thật.
      let calls = 0;
      const pool = {
        connect: () =>
          ++calls === 2 ? Promise.reject(new Error('claim_boom')) : db.$client.connect(),
      };
      const svc = new NotificationService(
        { $client: pool } as unknown as Db,
        CONFIG,
        async () => undefined,
        push,
        runner,
        WORK,
      );
      push.delayMs = 300;
      await expect(svc.runDue(4, new AbortController().signal)).rejects.toThrow('claim_boom');
      // Ngay lúc runDue kết thúc, làn đang gửi đã ghi xong kết quả.
      expect(push.sent).toHaveLength(1);
      expect(await rows(s.session)).toMatchObject([{ status: 'sent', attempt_count: 1 }]);
    });

    it('kết quả về muộn khi dòng đã không còn pending → không ghi đè', async () => {
      const s = await setup();
      const svc = service();
      await enqueue(svc, [item(s)]);
      push.send = async () => {
        await q(
          `UPDATE session_notifications SET status = 'cancelled', status_reason = 'test',
             updated_at = now() WHERE session_id = $1`,
          [s.session],
        );
        return { kind: 'sent', messageId: 'late' };
      };
      await run(svc);
      expect(await rows(s.session)).toMatchObject([{ status: 'cancelled', attempt_count: 0 }]);
    });
  });

  it('log của các ca trên không có mã Firebase, email, khoá', () => {
    expect(logs.length).toBeGreaterThan(0);
    const all = logs.join('\n');
    for (const secret of secrets) expect(all).not.toContain(secret);
    expect(all).not.toMatch(/@|PRIVATE KEY|Bearer/);
  });
});
