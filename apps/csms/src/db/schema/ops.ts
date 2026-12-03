/**
 * Module chủ: `stations` (fault_events, fault_reports, maintenance_tickets, reservations)
 * và `users` (policy_templates) — gom một file vì cùng thuộc LERD-2 Operations & Administration.
 *
 * maintenance_tickets, policy_templates, reservations là «Should» trong ERD: vẫn tạo với
 * thuộc tính tối thiểu để ERD và DB khớp nhau.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  foreignKey,
  check,
  index,
  integer,
  uuid,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  faultEventStatusEnum,
  faultSourceEnum,
  maintenanceTicketStatusEnum,
  reservationHoldModeEnum,
  reservationStatusEnum,
} from './enums.js';
import { vehicles } from './sessions.js';
import { remoteCommands } from './ocpp-log.js';
import { SITE_STATUSES, chargePoints, connectors, sites } from './stations.js';
import { drivers, operatorStaff, users } from './users.js';

/** Sự cố trên trụ/súng: từ StatusNotification Faulted, từ báo cáo tài xế, hoặc do operator tạo. */
export const faultEvents = pgTable(
  'fault_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    eventNo: bigint('event_no', { mode: 'number' })
      .notNull()
      .default(sql`nextval('fault_events_event_no_seq')`),
    chargePointId: bigint('charge_point_id', { mode: 'number' })
      .notNull()
      .references(() => chargePoints.id),
    connectorId: bigint('connector_id', { mode: 'number' }).references(() => connectors.id),
    source: faultSourceEnum('source').notNull(),
    /** ChargePointErrorCode của OCPP 1.6 hoặc mã do nguồn khác cung cấp; giữ nguyên văn. */
    errorCode: varchar('error_code', { length: 50 }),
    status: faultEventStatusEnum('status').notNull().default('raised'),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
    acknowledgedBy: bigint('acknowledged_by', { mode: 'number' }).references(
      () => operatorStaff.userId,
    ),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** Lệnh Reset đang chờ khi `resetting` (STM-6 t4); giữ lại để truy vết. Migration 0008 (FE-04). */
    resetCommandId: bigint('reset_command_id', { mode: 'number' }).references(
      () => remoteCommands.id,
    ),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('fault_events_event_no_key').on(t.eventNo),
    index('fault_events_charge_point_id_raised_at_idx').on(t.chargePointId, t.raisedAt),
    // Migration 0011 (A5): mọi FK có index.
    index('fault_events_connector_id_idx').on(t.connectorId),
    index('fault_events_acknowledged_by_idx').on(t.acknowledgedBy),
    index('fault_events_reset_command_id_idx').on(t.resetCommandId),
    index('fault_events_open_idx')
      .on(t.status)
      .where(sql`${t.status} <> 'resolved'`),
    // Một sự cố mở cho mỗi connector; connector 0 (cả trụ) có connector_id null → COALESCE 0.
    uniqueIndex('fault_events_one_open_per_connector_key')
      .on(t.chargePointId, sql`COALESCE(${t.connectorId}, 0)`)
      .where(sql`${t.status} <> 'resolved'`),
  ],
);

/** Tài xế báo lỗi từ app; có thể được gắn vào một fault_event. */
export const faultReports = pgTable(
  'fault_reports',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    reportNo: bigint('report_no', { mode: 'number' })
      .notNull()
      .default(sql`nextval('fault_reports_report_no_seq')`),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    connectorId: bigint('connector_id', { mode: 'number' })
      .notNull()
      .references(() => connectors.id),
    description: text('description').notNull(),
    reportedAt: timestamp('reported_at', { withTimezone: true }).notNull().defaultNow(),
    faultEventId: bigint('fault_event_id', { mode: 'number' }).references(() => faultEvents.id),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    clearedBy: bigint('cleared_by', { mode: 'number' }).references(() => operatorStaff.userId),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('fault_reports_report_no_key').on(t.reportNo),
    index('fault_reports_connector_id_idx').on(t.connectorId),
    index('fault_reports_driver_id_idx').on(t.driverId),
    index('fault_reports_cleared_by_idx').on(t.clearedBy),
    index('fault_reports_fault_event_id_idx').on(t.faultEventId),
  ],
);

/** «Should» — phiếu bảo trì mở từ một fault_event. */
export const maintenanceTickets = pgTable(
  'maintenance_tickets',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    ticketNo: bigint('ticket_no', { mode: 'number' })
      .notNull()
      .default(sql`nextval('maintenance_tickets_ticket_no_seq')`),
    faultEventId: bigint('fault_event_id', { mode: 'number' })
      .notNull()
      .references(() => faultEvents.id),
    /** Null khi phiếu mở mà chưa giao cho ai. */
    assignedTo: bigint('assigned_to', { mode: 'number' }).references(() => operatorStaff.userId),
    status: maintenanceTicketStatusEnum('status').notNull().default('open'),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('maintenance_tickets_ticket_no_key').on(t.ticketNo),
    index('maintenance_tickets_fault_event_id_idx').on(t.faultEventId),
    index('maintenance_tickets_assigned_to_idx').on(t.assignedTo),
    check(
      'maintenance_tickets_closed_check',
      sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`,
    ),
  ],
);

/** «Should» — mẫu chính sách (điều khoản, thông báo) do admin soạn. */
export const policyTemplates = pgTable(
  'policy_templates',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    templateCode: varchar('template_code', { length: 30 }).notNull(),
    /** users.id với role = admin (không có bảng admins — T11). */
    createdBy: bigint('created_by', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    templateType: varchar('template_type', { length: 30 }).notNull(),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('policy_templates_template_code_key').on(t.templateCode),
    index('policy_templates_created_by_idx').on(t.createdBy),
  ],
);

/**
 * «Should» — đặt chỗ súng sạc. reservation_no là reservationId gửi xuống trụ (int32 OCPP).
 * EXP-02: tính duy nhất "một đặt chỗ active cho mỗi connector và mỗi driver" phải nằm ở DB
 * (partial UNIQUE WHERE status = 'active'), không ở thư viện.
 */
export const reservations = pgTable(
  'reservations',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    reservationNo: integer('reservation_no')
      .notNull()
      .default(sql`nextval('reservations_reservation_no_seq')`),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    connectorId: bigint('connector_id', { mode: 'number' })
      .notNull()
      .references(() => connectors.id),
    status: reservationStatusEnum('status').notNull().default('active'),
    deliveryState: text('delivery_state').notNull().default('accepted'),
    expiryReason: text('expiry_reason'),
    vehicleId: bigint('vehicle_id', { mode: 'number' }).references(() => vehicles.id),
    operationalNote: text('operational_note'),
    noteVersion: integer('note_version').notNull().default(0),
    noteUpdatedAt: timestamp('note_updated_at', { withTimezone: true }),
    historyComplete: boolean('history_complete').notNull().default(true),
    statusOccurredAt: timestamp('status_occurred_at', { withTimezone: true }),
    noShowFeeVnd: integer('no_show_fee_vnd').notNull().default(20000),
    lateCancelFeeVnd: integer('late_cancel_fee_vnd').notNull().default(10000),
    policyVersion: text('policy_version'),
    etaSeconds: doublePrecision('eta_seconds'),
    tariffBand: text('tariff_band'),
    bufferMinutes: integer('buffer_minutes'),
    holdMinutes: integer('hold_minutes'),
    /** reserve_now: gửi ReserveNow xuống trụ · csms_only: chỉ giữ chỗ phía CSMS (trụ không hỗ trợ). */
    holdMode: reservationHoldModeEnum('hold_mode').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('reservations_reservation_no_key').on(t.reservationNo),
    uniqueIndex('reservations_one_active_per_connector')
      .on(t.connectorId)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex('reservations_one_active_per_driver')
      .on(t.driverId)
      .where(sql`${t.status} = 'active'`),
    check('reservations_expires_check', sql`${t.expiresAt} > ${t.createdAt}`),
    index('reservations_delivery_recovery_idx')
      .on(t.expiresAt, t.id)
      .where(sql`${t.status} = 'active' AND ${t.deliveryState} IN ('pending_dispatch','unknown')`),
    check(
      'reservations_delivery_state_check',
      sql`${t.deliveryState} IN ('pending_dispatch','unknown','accepted','rejected','offline')`,
    ),
    index('reservations_vehicle_id_idx').on(t.vehicleId),
    index('reservations_created_at_idx').on(t.createdAt.desc(), t.id.desc()),
    check('reservations_tariff_band_check', sql`${t.tariffBand} IN ('normal','peak','off_peak')`),
    check('reservations_note_version_check', sql`${t.noteVersion} >= 0`),
    check('reservations_note_length', sql`length(${t.operationalNote}) <= 2000`),
    check('reservations_no_show_fee_vnd_check', sql`${t.noShowFeeVnd} = 20000`),
    check('reservations_late_cancel_fee_vnd_check', sql`${t.lateCancelFeeVnd} = 10000`),
  ],
);

export const reservationCancellations = pgTable(
  'reservation_cancellations',
  {
    id: uuid('id').primaryKey(),
    reservationId: bigint('reservation_id', { mode: 'number' })
      .notNull()
      .references(() => reservations.id),
    actorId: bigint('actor_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    cause: text('cause').notNull(),
    reason: text('reason'),
    requestKey: text('request_key'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    result: text('result').notNull().default('pending'),
  },
  (t) => [
    unique('reservation_cancellations_id_reservation_id_key').on(t.id, t.reservationId),
    index('reservation_cancellations_actor_idx').on(t.actorId),
    unique('reservation_cancellations_reservation_id_request_key_key').on(
      t.reservationId,
      t.requestKey,
    ),
    uniqueIndex('reservation_cancellations_one_pending')
      .on(t.reservationId)
      .where(sql`${t.result} IN ('pending','unknown','accepted')`),
    check('reservation_cancellations_cause_check', sql`${t.cause} IN ('driver','operator')`),
    check('reservation_cancellations_reason_check', sql`length(${t.reason}) BETWEEN 1 AND 2000`),
    check(
      'reservation_cancellations_result_check',
      sql`${t.result} IN ('pending','unknown','accepted','rejected','offline','cancelled','expired_unconfirmed','superseded')`,
    ),
    check(
      'reservation_cancellations_check',
      sql`${t.cause} <> 'operator' OR (${t.reason} IS NOT NULL AND ${t.requestKey} IS NOT NULL)`,
    ),
  ],
);

export const reservationActions = pgTable(
  'reservation_actions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    reservationId: bigint('reservation_id', { mode: 'number' })
      .notNull()
      .references(() => reservations.id),
    actorId: bigint('actor_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    note: text('note'),
    recordedAt: timestamp('recorded_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    unique('reservation_actions_id_reservation_id_key').on(t.id, t.reservationId),
    index('reservation_actions_reservation_idx').on(t.reservationId, t.id),
    index('reservation_actions_actor_idx').on(t.actorId),
    check('reservation_actions_note_check', sql`length(${t.note}) <= 2000`),
  ],
);
export const reservationEvents = pgTable(
  'reservation_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    reservationId: bigint('reservation_id', { mode: 'number' })
      .notNull()
      .references(() => reservations.id),
    actionId: bigint('action_id', { mode: 'number' }),
    cancellationId: uuid('cancellation_id'),
    event: text('event').notNull(),
    fromStatus: reservationStatusEnum('from_status'),
    toStatus: reservationStatusEnum('to_status'),
    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({
      columns: [t.cancellationId, t.reservationId],
      foreignColumns: [reservationCancellations.id, reservationCancellations.reservationId],
    }),
    index('reservation_events_reservation_idx').on(t.reservationId, t.id),
    index('reservation_events_action_idx').on(t.actionId, t.reservationId),
    index('reservation_events_cancellation_idx').on(t.cancellationId, t.reservationId),
    foreignKey({
      columns: [t.actionId, t.reservationId],
      foreignColumns: [reservationActions.id, reservationActions.reservationId],
    }),
  ],
);

/**
 * T224 (migration 0047): lịch sử Hoạt động / Tạm ngừng của trạm — chỉ thêm, một dòng mỗi lần đổi
 * (từ, sang, ai, lý do bắt buộc). Ghi bởi `operator-api/site-status.ts` (máy trạng thái duy nhất).
 */
export const siteStatusEvents = pgTable(
  'site_status_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    siteId: bigint('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    fromStatus: text('from_status', { enum: SITE_STATUSES }).notNull(),
    toStatus: text('to_status', { enum: SITE_STATUSES }).notNull(),
    actorUserId: bigint('actor_user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    reason: text('reason').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('site_status_events_site_at_idx').on(t.siteId, t.at.desc()),
    index('site_status_events_actor_user_id_idx').on(t.actorUserId),
    check('site_status_events_change_check', sql`${t.fromStatus} <> ${t.toStatus}`),
    check('site_status_events_from_status_check', sql`${t.fromStatus} IN ('active', 'suspended')`),
    check('site_status_events_to_status_check', sql`${t.toStatus} IN ('active', 'suspended')`),
    check(
      'site_status_events_reason_check',
      sql`char_length(btrim(${t.reason})) BETWEEN 1 AND 500`,
    ),
  ],
);
