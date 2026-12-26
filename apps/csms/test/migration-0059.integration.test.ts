/**
 * Test tích hợp migration 0059 (T271-A): `driver_push_devices`, `session_notifications`.
 * Kiểm CHECK cặp thu hồi / mã, CHECK kênh – thiết bị, UNIQUE NULLS NOT DISTINCT chống gửi trùng,
 * schema TS khớp tên ràng buộc. Hàng đợi và route ở `t271-*.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, type Db } from '../src/db/db.module.js';
import { driverPushDevices, sessionNotifications } from '../src/db/schema/notifications.js';
import { listMigrations, resetAndMigrate } from './helpers/apply-migrations.js';
import { notificationFixture } from './helpers/notification-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

describe('migration 0059 — tĩnh', () => {
  it('chỉ một file mang số 0059', () => {
    expect(listMigrations().filter((n) => n.startsWith('0059'))).toEqual([
      '0059_push-notifications',
    ]);
  });

  it('schema TS khai đủ CHECK và UNIQUE', () => {
    const d = getTableConfig(driverPushDevices);
    expect(d.checks.map((c) => c.name).sort()).toEqual([
      'driver_push_devices_platform_check',
      'driver_push_devices_registration_id_check',
      'driver_push_devices_registration_kind_check',
      'driver_push_devices_revoked_check',
      'driver_push_devices_revoked_reason_check',
      'driver_push_devices_revoked_reason_pair_check',
      'driver_push_devices_token_version_check',
    ]);
    expect(d.uniqueConstraints.map((u) => u.getName())).toEqual([
      'driver_push_devices_registration_id_key',
    ]);
    const n = getTableConfig(sessionNotifications);
    expect(n.checks).toHaveLength(11);
    expect(n.uniqueConstraints.map((u) => [u.getName(), u.nullsNotDistinct])).toEqual([
      ['session_notifications_dedupe_key', true],
    ]);
  });
});

describeDb('migration 0059 — ràng buộc trên Postgres', () => {
  let db: Db;
  let f: ReturnType<typeof notificationFixture>;
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { constraint?: string; code?: string }) => e.constraint ?? e.code,
    );
  const q = (sql: string, params: unknown[] = []) => db.$client.query(sql, params);

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    f = notificationFixture(db.$client, 'M0059');
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('thiết bị: thu hồi phải xoá mã và có lý do; mã sai dạng bị từ chối; mã trùng bị chặn', async () => {
    const driver = await f.driver();
    const id = await f.device(driver, { code: 'abcdefghij-1' });
    expect(
      await code(
        q(`UPDATE driver_push_devices SET revoked_at=now(), updated_at=now() WHERE id=$1`, [id]),
      ),
    ).toBe('driver_push_devices_revoked_check');
    expect(
      await code(
        q(
          `UPDATE driver_push_devices SET revoked_at=now(), registration_id=NULL, updated_at=now()
           WHERE id=$1`,
          [id],
        ),
      ),
    ).toBe('driver_push_devices_revoked_reason_pair_check');
    expect(
      await code(
        q(
          `UPDATE driver_push_devices SET revoked_at=now(), registration_id=NULL,
             revoked_reason='logout', updated_at=now() WHERE id=$1`,
          [id],
        ),
      ),
    ).toBe('ok');
    expect(await code(f.device(driver, { code: 'short' }))).toBe(
      'driver_push_devices_registration_id_check',
    );
    expect(await code(f.device(driver, { code: 'has space 123' }))).toBe(
      'driver_push_devices_registration_id_check',
    );
    await f.device(driver, { code: 'same-code-123' });
    expect(await code(f.device(driver, { code: 'same-code-123' }))).toBe(
      'driver_push_devices_registration_id_key',
    );
    // Mã đã thu hồi (NULL) không đụng UNIQUE: nhiều dòng thu hồi cùng lúc được.
    expect(await code(f.device(driver, { code: 'abcdefghij-1' }))).toBe('ok');
  });

  it('thông báo: push phải có thiết bị, email không; khoá chống trùng coi NULL là bằng nhau', async () => {
    const driver = await f.driver();
    const session = await f.session(driver);
    const device = await f.device(driver);
    const insert = (channel: string, deviceId: number | null, episode = '2026-12-10T02:00:00Z') =>
      code(
        q(
          `INSERT INTO session_notifications(session_id,driver_id,kind,episode_at,notice_at,channel,
             device_id,title,body,expires_at)
           VALUES($1,$2,'charging_ended',$3,now(),$4,$5,'Sạc đã ngừng','Rút súng',now()+interval '1 hour')`,
          [session, driver, episode, channel, deviceId],
        ),
      );
    expect(await insert('push', null)).toBe('session_notifications_device_check');
    expect(await insert('email', device)).toBe('session_notifications_device_check');
    expect(await insert('push', device)).toBe('ok');
    expect(await insert('push', device)).toBe('session_notifications_dedupe_key');
    expect(await insert('email', null)).toBe('ok');
    expect(await insert('email', null)).toBe('session_notifications_dedupe_key');
    expect(await insert('email', null, '2026-12-10T03:00:00Z')).toBe('ok');
    expect(
      await code(
        q(`UPDATE session_notifications SET status='sent', updated_at=now() WHERE session_id=$1`, [
          session,
        ]),
      ),
    ).toBe('session_notifications_sent_check');
    expect(
      await code(
        q(
          `UPDATE session_notifications SET status_reason='Bad Reason', updated_at=now()
           WHERE session_id=$1`,
          [session],
        ),
      ),
    ).toBe('session_notifications_status_reason_check');
  });

  it('partial index hàng đợi có predicate status = pending', async () => {
    const { rows } = await q(
      `SELECT indexdef FROM pg_indexes WHERE indexname='session_notifications_pending_next_attempt_idx'`,
    );
    expect(String(rows[0]!['indexdef'])).toMatch(/WHERE \(status = 'pending'::text\)/);
  });
});
