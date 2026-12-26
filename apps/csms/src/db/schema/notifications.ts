/**
 * T271-A (migration 0059): thiết bị nhận push và hàng đợi thông báo phiên sạc. File SQL
 * `drizzle/0059_push-notifications.sql` là nguồn; file này phải khớp từng cột. ADR-0033.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { sessions } from './sessions.js';
import { drivers } from './users.js';

/**
 * Mỗi phiên đăng nhập (`login_session_id` = claim `sid`) tối đa một mã Firebase còn hiệu lực. Thu hồi
 * chứ không xoá dòng; thu hồi thì `registration_id` = NULL. Còn hiệu lực khi chưa thu hồi,
 * `token_version` = `users.token_version`, sid chưa bị thu hồi và `last_seen_at` trong TTL refresh.
 */
export const driverPushDevices = pgTable(
  'driver_push_devices',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    loginSessionId: uuid('login_session_id'),
    tokenVersion: integer('token_version').notNull(),
    registrationKind: text('registration_kind', { enum: ['fid', 'token'] }).notNull(),
    registrationId: text('registration_id'),
    platform: text('platform', { enum: ['android'] }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason', {
      enum: ['logout', 'logout_all', 'replaced', 'unregistered', 'app_request'],
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('driver_push_devices_registration_id_key').on(t.registrationId),
    index('driver_push_devices_driver_id_idx').on(t.driverId),
    index('driver_push_devices_active_idx')
      .on(t.driverId, t.lastSeenAt)
      .where(sql`${t.revokedAt} IS NULL`),
    index('driver_push_devices_login_session_idx')
      .on(t.loginSessionId)
      .where(sql`${t.revokedAt} IS NULL`),
    check(
      'driver_push_devices_registration_kind_check',
      sql`${t.registrationKind} IN ('fid', 'token')`,
    ),
    check(
      'driver_push_devices_registration_id_check',
      sql`${t.registrationId} IS NULL OR (${t.registrationId} ~ '^[A-Za-z0-9_:.-]+$' AND char_length(${t.registrationId}) BETWEEN 10 AND 1024)`,
    ),
    check('driver_push_devices_platform_check', sql`${t.platform} IN ('android')`),
    check('driver_push_devices_token_version_check', sql`${t.tokenVersion} >= 0`),
    check(
      'driver_push_devices_revoked_reason_check',
      sql`${t.revokedReason} IS NULL OR ${t.revokedReason} IN ('logout', 'logout_all', 'replaced', 'unregistered', 'app_request')`,
    ),
    check(
      'driver_push_devices_revoked_check',
      sql`(${t.revokedAt} IS NULL) = (${t.registrationId} IS NOT NULL)`,
    ),
    check(
      'driver_push_devices_revoked_reason_pair_check',
      sql`(${t.revokedAt} IS NULL) = (${t.revokedReason} IS NULL)`,
    ),
  ],
);

/**
 * Hàng đợi gửi (giữ chỗ có hạn qua `billing/due-rows.ts`, `next_attempt_at` = hạn lease khi đang gửi)
 * kiêm nhật ký kết quả. UNIQUE NULLS NOT DISTINCT `(session_id, kind, episode_at, channel, device_id)`
 * chống gửi trùng, kể cả sau khi CSMS khởi động lại.
 */
export const sessionNotifications = pgTable(
  'session_notifications',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    sessionId: bigint('session_id', { mode: 'number' })
      .notNull()
      .references(() => sessions.id),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    kind: text('kind', {
      enum: ['target_soc_reached', 'charging_ended', 'idle_grace_ending', 'idle_fee_started'],
    }).notNull(),
    episodeAt: timestamp('episode_at', { withTimezone: true }).notNull(),
    noticeAt: timestamp('notice_at', { withTimezone: true }).notNull(),
    channel: text('channel', { enum: ['push', 'email'] }).notNull(),
    deviceId: bigint('device_id', { mode: 'number' }).references(() => driverPushDevices.id),
    title: text('title').notNull(),
    body: text('body').notNull(),
    status: text('status', {
      enum: ['pending', 'sent', 'failed', 'cancelled', 'expired', 'skipped'],
    })
      .notNull()
      .default('pending'),
    statusReason: text('status_reason'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attemptCount: integer('attempt_count').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    unfinishedClaims: integer('unfinished_claims').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    providerMessageId: text('provider_message_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('session_notifications_dedupe_key')
      .on(t.sessionId, t.kind, t.episodeAt, t.channel, t.deviceId)
      .nullsNotDistinct(),
    index('session_notifications_session_id_idx').on(t.sessionId),
    index('session_notifications_driver_id_idx').on(t.driverId),
    index('session_notifications_device_id_idx').on(t.deviceId),
    index('session_notifications_pending_next_attempt_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    check(
      'session_notifications_kind_check',
      sql`${t.kind} IN ('target_soc_reached', 'charging_ended', 'idle_grace_ending', 'idle_fee_started')`,
    ),
    check('session_notifications_channel_check', sql`${t.channel} IN ('push', 'email')`),
    check(
      'session_notifications_device_check',
      sql`(${t.deviceId} IS NOT NULL) = (${t.channel} = 'push')`,
    ),
    check(
      'session_notifications_status_check',
      sql`${t.status} IN ('pending', 'sent', 'failed', 'cancelled', 'expired', 'skipped')`,
    ),
    check(
      'session_notifications_status_reason_check',
      sql`${t.statusReason} IS NULL OR ${t.statusReason} ~ '^[a-z0-9_]{1,40}$'`,
    ),
    check('session_notifications_title_check', sql`char_length(${t.title}) BETWEEN 1 AND 120`),
    check('session_notifications_body_check', sql`char_length(${t.body}) BETWEEN 1 AND 500`),
    check('session_notifications_attempt_count_check', sql`${t.attemptCount} >= 0`),
    check('session_notifications_unfinished_claims_check', sql`${t.unfinishedClaims} >= 0`),
    check(
      'session_notifications_sent_check',
      sql`(${t.sentAt} IS NOT NULL) = (${t.status} = 'sent')`,
    ),
    check(
      'session_notifications_provider_message_id_check',
      sql`${t.providerMessageId} IS NULL OR char_length(${t.providerMessageId}) <= 300`,
    ),
  ],
);
