/**
 * Migration 0060 (ADR-0034): mã dùng một lần, hàng đợi email tài khoản, nhật ký thay đổi tài khoản.
 * File SQL `drizzle/0060_staff-accounts.sql` là nguồn; file này phải khớp từng cột.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/** Đặt lại mật khẩu (30 phút) và lời mời (72 giờ). Chỉ lưu SHA-256; dùng một lần. */
export const accountTokens = pgTable(
  'account_tokens',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    purpose: text('purpose', { enum: ['password_reset', 'invite'] }).notNull(),
    tokenHash: bytea('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('account_tokens_token_hash_key').on(t.tokenHash),
    check('account_tokens_purpose_check', sql`${t.purpose} IN ('password_reset', 'invite')`),
    check('account_tokens_hash_length_check', sql`octet_length(${t.tokenHash}) = 32`),
    check('account_tokens_expiry_check', sql`${t.expiresAt} > ${t.createdAt}`),
    check('account_tokens_single_end_check', sql`${t.usedAt} IS NULL OR ${t.voidedAt} IS NULL`),
    index('account_tokens_user_id_idx').on(t.userId),
  ],
);

export const ACCOUNT_EMAIL_KINDS = [
  'invite',
  'password_reset',
  'password_changed',
  'account_locked',
  'account_unlocked',
  'role_changed',
  'master_changed',
] as const;

/** Hàng đợi + nhật ký email tài khoản. `detail` không chứa mã hay mật khẩu. */
export const accountEmails = pgTable(
  'account_emails',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    kind: text('kind', { enum: ACCOUNT_EMAIL_KINDS }).notNull(),
    detail: jsonb('detail').notNull().default({}),
    status: text('status', {
      enum: ['pending', 'sent', 'failed', 'skipped', 'cancelled', 'expired'],
    })
      .notNull()
      .default('pending'),
    statusReason: text('status_reason'),
    attemptCount: integer('attempt_count').notNull().default(0),
    unfinishedClaims: integer('unfinished_claims').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      'account_emails_kind_check',
      sql`${t.kind} IN ('invite', 'password_reset', 'password_changed', 'account_locked', 'account_unlocked', 'role_changed', 'master_changed')`,
    ),
    check(
      'account_emails_status_check',
      sql`${t.status} IN ('pending', 'sent', 'failed', 'skipped', 'cancelled', 'expired')`,
    ),
    check('account_emails_detail_check', sql`jsonb_typeof(${t.detail}) = 'object'`),
    check('account_emails_attempt_count_check', sql`${t.attemptCount} >= 0`),
    check('account_emails_unfinished_claims_check', sql`${t.unfinishedClaims} >= 0`),
    check('account_emails_sent_check', sql`(${t.status} = 'sent') = (${t.sentAt} IS NOT NULL)`),
    index('account_emails_user_id_idx').on(t.userId),
    index('account_emails_pending_next_attempt_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/** Nhật ký chỉ thêm (trigger chặn UPDATE / DELETE). */
export const adminAuditEvents = pgTable(
  'admin_audit_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    actorUserId: bigint('actor_user_id', { mode: 'number' }).references(() => users.id),
    targetUserId: bigint('target_user_id', { mode: 'number' }).references(() => users.id),
    action: text('action').notNull(),
    detail: jsonb('detail').notNull().default({}),
    ip: text('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('admin_audit_events_action_check', sql`${t.action} ~ '^[a-z_]{3,40}$'`),
    check('admin_audit_events_detail_check', sql`jsonb_typeof(${t.detail}) = 'object'`),
    check('admin_audit_events_ip_check', sql`${t.ip} IS NULL OR char_length(${t.ip}) <= 64`),
    index('admin_audit_events_actor_user_id_idx').on(t.actorUserId),
    index('admin_audit_events_target_user_id_idx').on(t.targetUserId),
    index('admin_audit_events_created_at_idx').on(t.createdAt.desc(), t.id.desc()),
  ],
);
