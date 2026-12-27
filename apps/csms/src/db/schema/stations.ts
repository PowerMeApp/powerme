/**
 * Module chủ: `stations`.
 * operators, sites, charge_point_models, charge_points, connectors, connector_status_events,
 * charge_point_connections.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  type AnyPgColumn,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  chargePointLifecycleEnum,
  connectorStatusEnum,
  connectorTypeEnum,
  operatorStatusEnum,
} from './enums.js';
import { operatorStaff, users } from './users.js';

/** Trạm Hoạt động / Tạm ngừng (T220 cột `sites.status`, T224 lịch sử). */
export const SITE_STATUSES = ['active', 'suspended'] as const;

export const operators = pgTable(
  'operators',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    taxCode: varchar('tax_code', { length: 14 }).notNull(),
    legalName: text('legal_name').notNull(),
    address: text('address'),
    status: operatorStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [unique('operators_tax_code_key').on(t.taxCode)],
);

export const regions = pgTable('regions', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  name: text('name').notNull(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const sites = pgTable(
  'sites',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    siteCode: varchar('site_code', { length: 20 }).notNull(),
    operatorId: bigint('operator_id', { mode: 'number' })
      .notNull()
      .references(() => operators.id),
    siteName: text('site_name').notNull(),
    operatorUserId: bigint('operator_user_id', { mode: 'number' }).references(
      (): AnyPgColumn => operatorStaff.userId,
    ),
    regionId: bigint('region_id', { mode: 'number' })
      .notNull()
      .default(0)
      .references(() => regions.id),
    /** T220 (0042); T224 (0047): lịch sử đổi trạng thái ở `site_status_events`. */
    status: text('status', { enum: SITE_STATUSES }).notNull().default('active'),
    address: text('address'),
    latitude: numeric('latitude', { precision: 9, scale: 6 }),
    longitude: numeric('longitude', { precision: 9, scale: 6 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('sites_site_code_key').on(t.siteCode),
    check('sites_status_check', sql`${t.status} IN ('active', 'suspended')`),
    index('sites_operator_id_idx').on(t.operatorId),
    index('sites_region_id_idx').on(t.regionId),
    index('sites_operator_user_id_idx').on(t.operatorUserId),
  ],
);

export const siteAssignmentEvents = pgTable(
  'site_assignment_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    siteId: bigint('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    operatorUserId: bigint('operator_user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    actorId: bigint('actor_id', { mode: 'number' }).references(() => users.id),
    action: text('action', { enum: ['assign', 'unassign'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('site_assignment_events_action_check', sql`${t.action} IN ('assign', 'unassign')`),
    index('site_assignment_events_site_id_idx').on(t.siteId, t.id),
    index('site_assignment_events_operator_user_id_idx').on(t.operatorUserId),
    index('site_assignment_events_actor_id_idx').on(t.actorId),
  ],
);

/**
 * Danh mục model trụ (QA-17, migration 0034) theo tài liệu nhà sản xuất. Admin chọn model khi đăng ký
 * trụ; onboard sinh súng theo `connector_count` / `connector_type` / `rated_power_kw`; `code` là chuỗi
 * trụ gửi trong BootNotification.chargePointModel; `series` quyết định hình simulator vẽ.
 */
/** One gun of a catalog model (T173, migration 0039). */
export interface CatalogConnector {
  no: number;
  type: 'ccs2' | 'chademo' | 'gbt' | 'type2';
  max_current_a: number;
}

export const chargePointModels = pgTable(
  'charge_point_models',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    code: varchar('code', { length: 20 }).notNull(),
    vendor: varchar('vendor', { length: 20 }).notNull(),
    series: varchar('series', { length: 10 }).notNull(),
    displayPrefix: varchar('display_prefix', { length: 6 }).notNull(),
    ratedPowerKw: numeric('rated_power_kw', { precision: 7, scale: 2 }).notNull(),
    connectorType: connectorTypeEnum('connector_type').notNull(),
    connectorCount: smallint('connector_count').notNull(),
    minVoltageV: integer('min_voltage_v').notNull(),
    maxVoltageV: integer('max_voltage_v').notNull(),
    maxCurrentA: integer('max_current_a').notNull(),
    /** T173 (0039): súng theo thứ tự; kích hoạt trụ sinh súng theo mảng này. */
    connectors: jsonb('connectors').$type<CatalogConnector[]>().notNull(),
    /** T173: thông số catalogue chỉ để hiển thị. */
    specs: jsonb('specs').$type<Record<string, string>>().notNull().default({}),
    /** T173: false = ẩn khỏi ô chọn model khi đăng ký trụ. */
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('charge_point_models_code_key').on(t.code),
    check(
      'charge_point_models_connectors_check',
      sql`jsonb_typeof(${t.connectors}) = 'array' AND jsonb_array_length(${t.connectors}) = ${t.connectorCount}`,
    ),
    check('charge_point_models_specs_check', sql`jsonb_typeof(${t.specs}) = 'object'`),
    check('charge_point_models_code_check', sql`${t.code} ~ '^[A-Za-z0-9._-]{2,20}$'`),
    check('charge_point_models_display_prefix_check', sql`${t.displayPrefix} ~ '^[A-Z0-9]{1,6}$'`),
    check('charge_point_models_rated_power_kw_check', sql`${t.ratedPowerKw} > 0`),
    check('charge_point_models_connector_count_check', sql`${t.connectorCount} >= 1`),
    check(
      'charge_point_models_voltage_check',
      sql`${t.minVoltageV} > 0 AND ${t.maxVoltageV} > ${t.minVoltageV}`,
    ),
    check('charge_point_models_max_current_a_check', sql`${t.maxCurrentA} > 0`),
  ],
);

/**
 * Trụ sạc (ChargePoint trong ERD). Định danh kỹ thuật = serial_number (ADR-0009),
 * xuất hiện ở cuối URL `/ocpp/{serialNumber}`. `display_code` là mã người vận hành đọc.
 */
export const chargePoints = pgTable(
  'charge_points',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    serialNumber: varchar('serial_number', { length: 25 }).notNull(),
    /** `PM-{model}-{tỉnh}-{số thứ tự}`, ví dụ PM-D1-HCM-0001 (ADR-0009). Null tới khi onboard xong. */
    displayCode: varchar('display_code', { length: 100 }),
    /** Null cho tới khi trụ được gắn vào site (onboarding). */
    siteId: bigint('site_id', { mode: 'number' }).references(() => sites.id),
    model: varchar('model', { length: 20 }),
    /** QA-17: model trong danh mục; null = model tự do (trước QA-17). Có thì `model` = code. */
    modelId: bigint('model_id', { mode: 'number' }).references(() => chargePointModels.id),
    firmwareVersion: varchar('firmware_version', { length: 50 }),
    ratedPowerKw: numeric('rated_power_kw', { precision: 7, scale: 2 }),
    warrantyUntil: date('warranty_until'),
    lifecycle: chargePointLifecycleEnum('lifecycle').notNull().default('registered'),
    /** idTag mà trụ gửi khi ở chế độ free vend (ADR-0012). Null = trụ không bật free vend. */
    freeVendTag: varchar('free_vend_tag', { length: 20 }),
    reportsSoc: boolean('reports_soc').notNull().default(false),
    supportsReservation: boolean('supports_reservation').notNull().default(false),
    /** Lần kết nối hiện tại; tăng 1 mỗi lần trụ nối lại. Khớp charge_point_connections.epoch. */
    currentEpoch: integer('current_epoch').notNull().default(0),
    /** Băm scrypt của mật khẩu Basic Auth, dạng `scrypt$N$r$p$salt$hash` (Security Profile 2, ADR-0011 sửa 25/10). Chỉ hiển thị một lần lúc onboarding. */
    basicAuthPasswordHash: text('basic_auth_password_hash'),
    /** Lần cuối nhận tin từ trụ (CSMS clock) — đóng vai `last_seen_at` của ADR-0016 D-C. */
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    /**
     * Kết nối OCPP đang mở hay không (ADR-0016 D-C, migration 0002). Do ocpp-gateway đặt khi mở/đóng
     * socket (và quét khởi động lại); KHÔNG phụ thuộc `lifecycle`: trụ `disabled` vẫn có thể online.
     */
    isOnline: boolean('is_online').notNull().default(false),
    /** Lần cuối `is_online` đổi giá trị. Null nếu chưa từng kết nối. */
    onlineChangedAt: timestamp('online_changed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('charge_points_serial_number_key').on(t.serialNumber),
    unique('charge_points_display_code_key').on(t.displayCode),
    index('charge_points_site_id_idx').on(t.siteId),
    index('charge_points_model_id_idx').on(t.modelId),
  ],
);

/**
 * Súng sạc. connector_no >= 1 — `0` là toàn trụ theo OCPP 1.6 và KHÔNG phải một súng,
 * nên không có dòng ở đây (xem connector_status_events.connector_no cho sự kiện toàn trụ).
 */
export const chargePointLifecycleEvents = pgTable(
  'charge_point_lifecycle_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    chargePointId: bigint('charge_point_id', { mode: 'number' })
      .notNull()
      .references(() => chargePoints.id),
    from: chargePointLifecycleEnum('from'),
    to: chargePointLifecycleEnum('to').notNull(),
    event: text('event', {
      enum: ['REGISTER', 'ACTIVATE', 'FIRST_CONNECT', 'DISABLE', 'ENABLE', 'DECOMMISSION'],
    }).notNull(),
    actorUserId: bigint('actor_user_id', { mode: 'number' }).references(() => users.id),
    reason: text('reason'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('charge_point_lifecycle_events_history_idx').on(t.chargePointId, t.id.desc()),
    index('charge_point_lifecycle_events_actor_idx').on(t.actorUserId),
    check(
      'charge_point_lifecycle_events_event_check',
      sql`${t.event} IN ('REGISTER','ACTIVATE','FIRST_CONNECT','DISABLE','ENABLE','DECOMMISSION')`,
    ),
    check(
      'charge_point_lifecycle_events_reason_check',
      sql`${t.event} NOT IN ('DISABLE','ENABLE','DECOMMISSION') OR
        (${t.reason} IS NOT NULL AND char_length(btrim(${t.reason})) BETWEEN 1 AND 500)`,
    ),
  ],
);

export const connectors = pgTable(
  'connectors',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    chargePointId: bigint('charge_point_id', { mode: 'number' })
      .notNull()
      .references(() => chargePoints.id, { onDelete: 'cascade' }),
    connectorNo: smallint('connector_no').notNull(),
    connectorType: connectorTypeEnum('connector_type').notNull().default('ccs2'),
    operationalStatus: text('operational_status', { enum: ['operative', 'suspended'] })
      .notNull()
      .default('operative'),
    maxPowerKw: numeric('max_power_kw', { precision: 7, scale: 2 }),
    status: connectorStatusEnum('status').notNull().default('Unavailable'),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check(
      'connectors_operational_status_check',
      sql`${t.operationalStatus} IN ('operative', 'suspended')`,
    ),
    unique('connectors_charge_point_id_connector_no_key').on(t.chargePointId, t.connectorNo),
    // Siêu khoá để sessions tham chiếu bộ ba (connector_id, charge_point_id, connector_no)
    // và đảm bảo ba cột ấy luôn nhất quán (khoá ADR-0010 dùng charge_point_id + connector_no).
    unique('connectors_id_charge_point_id_connector_no_key').on(
      t.id,
      t.chargePointId,
      t.connectorNo,
    ),
    check('connectors_connector_no_check', sql`${t.connectorNo} >= 1`),
  ],
);

/**
 * Nhật ký StatusNotification. CSMS phản chiếu, không từ chối: chuyển trạng thái bất thường
 * so với bảng OCPP được ghi và gắn cờ `unexpected_transition` (T13).
 * connector_no = 0 là sự kiện toàn trụ → connector_id NULL.
 */
export const connectorAdminEvents = pgTable(
  'connector_admin_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    connectorId: bigint('connector_id', { mode: 'number' })
      .notNull()
      .references(() => connectors.id),
    kind: text('kind', { enum: ['suspend', 'resume', 'specs_change'] }).notNull(),
    before: jsonb('before').notNull(),
    after: jsonb('after').notNull(),
    actorUserId: bigint('actor_user_id', { mode: 'number' })
      .notNull()
      .references(() => users.id),
    reason: text('reason').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('connector_admin_events_history_idx').on(t.connectorId, t.id.desc()),
    index('connector_admin_events_actor_idx').on(t.actorUserId),
    check(
      'connector_admin_events_kind_check',
      sql`${t.kind} IN ('suspend','resume','specs_change')`,
    ),
    check(
      'connector_admin_events_reason_check',
      sql`char_length(btrim(${t.reason})) BETWEEN 1 AND 500`,
    ),
  ],
);

export const connectorStatusEvents = pgTable(
  'connector_status_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    chargePointId: bigint('charge_point_id', { mode: 'number' })
      .notNull()
      .references(() => chargePoints.id, { onDelete: 'cascade' }),
    connectorNo: smallint('connector_no').notNull(),
    connectorId: bigint('connector_id', { mode: 'number' }).references(() => connectors.id),
    status: connectorStatusEnum('status').notNull(),
    errorCode: varchar('error_code', { length: 30 }).notNull().default('NoError'),
    vendorErrorCode: varchar('vendor_error_code', { length: 50 }),
    info: varchar('info', { length: 50 }),
    /** Đồng hồ trụ (`timestamp` trong payload) — KHÔNG tin cậy (ADR-0009). */
    cpTimestamp: timestamp('cp_timestamp', { withTimezone: true }),
    /** Đồng hồ CSMS — tin cậy (ADR-0009). */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    unexpectedTransition: boolean('unexpected_transition').notNull().default(false),
  },
  (t) => [
    unique('connector_status_events_cp_no_received_key').on(
      t.chargePointId,
      t.connectorNo,
      t.receivedAt,
    ),
    index('connector_status_events_connector_id_received_at_idx').on(t.connectorId, t.receivedAt),
    check('connector_status_events_connector_no_check', sql`${t.connectorNo} >= 0`),
    check(
      'connector_status_events_connector_id_check',
      sql`(${t.connectorNo} = 0) = (${t.connectorId} IS NULL)`,
    ),
  ],
);

/**
 * Mỗi lần trụ mở WebSocket = một epoch. Nền của phát hiện phát lại (EXP-01):
 * bản tin có cp_timestamp sớm hơn opened_at của epoch hiện tại là ứng viên replay.
 */
export const chargePointConnections = pgTable(
  'charge_point_connections',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    chargePointId: bigint('charge_point_id', { mode: 'number' })
      .notNull()
      .references(() => chargePoints.id),
    epoch: integer('epoch').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Mã đóng WebSocket hoặc lý do CSMS tự đóng (ví dụ `1012 superseded`). */
    closeReason: text('close_reason'),
    remoteAddress: varchar('remote_address', { length: 64 }),
  },
  (t) => [
    unique('charge_point_connections_charge_point_id_epoch_key').on(t.chargePointId, t.epoch),
    index('charge_point_connections_opened_at_idx').on(t.chargePointId, t.openedAt),
  ],
);

/**
 * T150 / BR-P52 (migration 0030): mỗi lần CSMS kiểm cấu hình authorize offline sau BootNotification
 * là một dòng (chỉ ghi thêm). Dòng mới nhất của trụ quyết định cờ `offline_card_risk`.
 */
export const chargePointOfflineAuthChecks = pgTable(
  'charge_point_offline_auth_checks',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    chargePointId: bigint('charge_point_id', { mode: 'number' })
      .notNull()
      .references(() => chargePoints.id),
    epoch: integer('epoch').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull(),
    /** `{key: {value, readonly} | null}`; null = key trong unknownKey hoặc trụ không trả. */
    configValues: jsonb('config_values'),
    /** `{key: Accepted | Rejected | RebootRequired | NotSupported | timeout | error | skipped}`. */
    changeResults: jsonb('change_results').notNull().default({}),
    supportedFeatureProfiles: text('supported_feature_profiles'),
    offlineCardRisk: boolean('offline_card_risk').notNull(),
    riskReason: varchar('risk_reason', { length: 40 }),
    /** Kết quả SetChargingProfile TxDefaultProfile; `unsupported` = không có SmartCharging; null = không gửi. */
    fallbackProfileStatus: varchar('fallback_profile_status', { length: 20 }),
  },
  (t) => [
    index('charge_point_offline_auth_checks_cp_idx').on(t.chargePointId, t.id.desc()),
    check(
      'charge_point_offline_auth_checks_reason_check',
      sql`(${t.offlineCardRisk} AND ${t.riskReason} IS NOT NULL) OR (NOT ${t.offlineCardRisk} AND ${t.riskReason} IS NULL)`,
    ),
    check('charge_point_offline_auth_checks_time_check', sql`${t.completedAt} >= ${t.startedAt}`),
  ],
);
