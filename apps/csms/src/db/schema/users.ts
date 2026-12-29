/**
 * Module chủ: `users`.
 *
 * Quyết định T11: MỘT bảng `users` có cột `role`, cộng các bảng mở rộng theo subtype —
 * `drivers`, `operator_staff`. T11 ban đầu KHÔNG có `admins`; Ân duyệt 31/10/2026 ("ERD Alignment
 * Decisions", Physical ERD v1.0) thêm `admins` (migration 0011) cho đủ ba subtype.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  staffRoleEnum,
  userAccountStatusEnum,
  userRoleEnum,
  userStatusEventEnum,
} from './enums.js';
import { operators, regions, sites } from './stations.js';

export const users = pgTable(
  'users',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    email: varchar('email', { length: 254 }).notNull(),
    fullName: text('full_name').notNull(),
    /** E.164, chuẩn hoá bởi Driver API (BE-30, `driver/phone-number.ts`); UNIQUE từ 0017. */
    phoneNumber: varchar('phone_number', { length: 16 }),
    role: userRoleEnum('role').notNull(),
    accountStatus: userAccountStatusEnum('account_status').notNull().default('active'),
    /** Băm scrypt (`scrypt$N$r$p$salt$hash`, ADR-0011); null khi chưa đặt mật khẩu. */
    passwordHash: text('password_hash'),
    /** BE-49 (0033): tăng khi tài xế đăng xuất; token có claim `ver` khác số này bị từ chối. */
    tokenVersion: integer('token_version').notNull().default(0),
    /** ADR-0035 (0060): lần đăng nhập dashboard đầu tiên; NULL = nhân sự / Admin chờ kích hoạt. */
    activatedAt: timestamp('activated_at', { withTimezone: true }).defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // 0017: UNIQUE thường (NULL không đụng nhau) thay index thường users_phone_number_idx của 0000.
  (t) => [
    unique('users_email_key').on(t.email),
    unique('users_phone_number_key').on(t.phoneNumber),
    check('users_token_version_check', sql`${t.tokenVersion} >= 0`),
  ],
);

/** Bảng mở rộng của User với role = driver. PK = FK tới users. */
export const drivers = pgTable('drivers', {
  userId: bigint('user_id', { mode: 'number' })
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  consentVersion: varchar('consent_version', { length: 20 }).notNull(),
  consentGivenAt: timestamp('consent_given_at', { withTimezone: true }).notNull(),
});

/**
 * Bảng mở rộng của User với role = admin. PK = FK tới users (migration 0011, ERD alignment).
 * Không có thuộc tính riêng: bảng tồn tại để các FK "chỉ Admin" (vd policy_templates.created_by,
 * B1 — Nghĩa) có đích thật thay vì trỏ users và dựa vào role.
 */
export const admins = pgTable(
  'admins',
  {
    userId: bigint('user_id', { mode: 'number' })
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Migration 0060: Admin chính duy nhất, cố định; quản lý các Admin khác (ADR-0035). */
    isMaster: boolean('is_master').notNull().default(false),
  },
  (t) => [
    uniqueIndex('admins_single_master_key')
      .on(t.isMaster)
      .where(sql`${t.isMaster}`),
  ],
);

/** Bảng mở rộng của User với role = operator_staff. PK = FK tới users. */
export const operatorStaff = pgTable(
  'operator_staff',
  {
    userId: bigint('user_id', { mode: 'number' })
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    operatorId: bigint('operator_id', { mode: 'number' })
      .notNull()
      .references(() => operators.id),
    /** KHÔNG DÙNG từ ADR-0035 (0060): một vai trò Operator; cột còn lại với mặc định `manager`. */
    staffRole: staffRoleEnum('staff_role').notNull().default('manager'),
    /** Preferred site for legacy clients. Authorization comes from region assignments. */
    siteId: bigint('site_id', { mode: 'number' }).references(() => sites.id),
  },
  (t) => [
    index('operator_staff_operator_id_idx').on(t.operatorId),
    index('operator_staff_site_id_idx').on(t.siteId),
  ],
);

export const operatorRegionAssignments = pgTable(
  'operator_region_assignments',
  {
    operatorUserId: bigint('operator_user_id', { mode: 'number' })
      .notNull()
      .references(() => operatorStaff.userId, { onDelete: 'cascade' }),
    regionId: bigint('region_id', { mode: 'number' })
      .notNull()
      .references(() => regions.id),
    assignedBy: bigint('assigned_by', { mode: 'number' }).references(() => users.id),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.operatorUserId, t.regionId] }),
    index('operator_region_assignments_region_id_idx').on(t.regionId),
    index('operator_region_assignments_assigned_by_idx').on(t.assignedBy),
  ],
);

export const regionAssignmentEvents = pgTable(
  'region_assignment_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    operatorUserId: bigint('operator_user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    regionId: bigint('region_id', { mode: 'number' })
      .notNull()
      .references(() => regions.id),
    actorId: bigint('actor_id', { mode: 'number' }).references(() => users.id),
    action: text('action', { enum: ['assign', 'unassign'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('region_assignment_events_action_check', sql`${t.action} IN ('assign', 'unassign')`),
    index('region_assignment_events_operator_user_id_idx').on(t.operatorUserId),
    index('region_assignment_events_region_id_idx').on(t.regionId),
    index('region_assignment_events_actor_id_idx').on(t.actorId),
  ],
);

/**
 * BE-49 (migration 0033): refresh token đã bị thu hồi khi tài xế "đăng xuất thiết bị này". `jti` là
 * mã phiên thiết bị (jti của refresh token = claim `sid` của access token). Chỉ ghi thêm; dòng quá
 * `expires_at` vô hại (token đã hết hạn) và có thể dọn sau.
 */
export const driverRefreshRevocations = pgTable(
  'driver_refresh_revocations',
  {
    jti: uuid('jti').primaryKey(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('driver_refresh_revocations_user_id_idx').on(t.userId)],
);

/**
 * T228 (migration 0044): mỗi chuyển `users.account_status` một dòng, ghi trong cùng transaction bởi
 * `users/account-state-machine.ts`. Chỉ thêm. `reason` = ghi chú của Admin hoặc lý do cố định do hệ
 * thống ghi (`driver_self_close`).
 */
export const userStatusEvents = pgTable(
  'user_status_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    fromStatus: userAccountStatusEnum('from_status').notNull(),
    toStatus: userAccountStatusEnum('to_status').notNull(),
    event: userStatusEventEnum('event').notNull(),
    /** Admin (lock / unlock / admin_close) hoặc chính tài xế (self_close). */
    actorUserId: bigint('actor_user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('user_status_events_user_created_idx').on(t.userId, t.createdAt),
    index('user_status_events_actor_idx').on(t.actorUserId),
    check('user_status_events_reason_check', sql`btrim(${t.reason}) <> ''`),
    check('user_status_events_change_check', sql`${t.fromStatus} <> ${t.toStatus}`),
  ],
);

/**
 * T236 (migration 0051): mỗi lần Admin xem đầy đủ PII của một tài xế (`POST /admin/v1/users/{id}/
 * pii-reveal`) một dòng, ghi cùng transaction với lúc đọc (operator-api/admin-pii.ts). Chỉ thêm; chỉ
 * lưu tên trường đã xem, không lưu giá trị.
 */
export const piiAccessLog = pgTable(
  'pii_access_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    adminUserId: bigint('admin_user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    driverUserId: bigint('driver_user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    fields: text('fields').array().notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('pii_access_log_admin_user_id_idx').on(t.adminUserId),
    index('pii_access_log_driver_created_idx').on(t.driverUserId, t.createdAt.desc()),
    check(
      'pii_access_log_fields_check',
      sql`cardinality(${t.fields}) > 0
        AND ${t.fields} <@ ARRAY['full_name', 'email', 'phone_number', 'plate_numbers', 'rfid_uids']::text[]`,
    ),
    check('pii_access_log_reason_check', sql`char_length(btrim(${t.reason})) BETWEEN 10 AND 500`),
  ],
);
