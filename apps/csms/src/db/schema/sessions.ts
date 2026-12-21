/**
 * Module chủ: `sessions`.
 * sessions, session_pauses, meter_values, rfid_cards, vehicles, vehicle_models.
 *
 * `meter_values` là bảng PARTITION theo tháng trên `received_at` (ADR-0007). Drizzle không
 * biểu diễn được partition: định nghĩa ở đây chỉ mô tả cột; `PARTITION BY RANGE` và các
 * partition con nằm trong `drizzle/0000_init.sql`. Hệ quả: PK của bảng là (id, received_at).
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  billingModeEnum,
  connectorTypeEnum,
  pauseCauseEnum,
  paymentModeEnum,
  rfidCardKindEnum,
  rfidCardStatusEnum,
  sessionOriginEnum,
  sessionStatusEnum,
} from './enums.js';
import { reservations } from './ops.js';
import { connectors } from './stations.js';
import { promotions } from './tariffs.js';
import { drivers, users } from './users.js';

/** Sổ đăng ký thẻ (ADR-0012 gọi là `id_tags`; T11 chốt tên `rfid_cards`). */
export const rfidCards = pgTable(
  'rfid_cards',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** Giá trị idTag trên dây (OCPP 1.6: tối đa 20 ký tự). */
    cardIdentifier: varchar('card_identifier', { length: 20 }).notNull(),
    cardKind: rfidCardKindEnum('card_kind').notNull(),
    driverId: bigint('driver_id', { mode: 'number' }).references(() => drivers.userId),
    status: rfidCardStatusEnum('status').notNull().default('unlinked'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('rfid_cards_card_identifier_key').on(t.cardIdentifier),
    index('rfid_cards_driver_id_idx').on(t.driverId),
  ],
);

export const vehicleModels = pgTable(
  'vehicle_models',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    brand: text('brand').notNull(),
    modelName: text('model_name').notNull(),
    connectorType: connectorTypeEnum('connector_type').notNull().default('ccs2'),
    batteryCapacityKwh: numeric('battery_capacity_kwh', { precision: 6, scale: 2 }),
    ratedRangeKm: integer('rated_range_km'),
    maxDcKw: numeric('max_dc_kw', { precision: 6, scale: 2 }),
    maxAcKw: numeric('max_ac_kw', { precision: 6, scale: 2 }),
    // T251-C (migration 0053): lớp điện áp pin 400/800 V, NULL = chưa rõ.
    voltageClass: smallint('voltage_class'),
    imageUrl: text('image_url'),
    imageCredit: text('image_credit'),
    // QA-24 (migration 0037): nguồn thông số và trạng thái trong danh sách chọn xe.
    specSource: text('spec_source').notNull().default('unverified'),
    specSourceUrl: text('spec_source_url'),
    specSourceNote: text('spec_source_note'),
    specsUpdatedAt: timestamp('specs_updated_at', { withTimezone: true }),
    specsUpdatedBy: bigint('specs_updated_by', { mode: 'number' }).references(() => users.id),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('vehicle_models_max_ac_kw_check', sql`${t.maxAcKw} > 0`),
    check('vehicle_models_voltage_class_check', sql`${t.voltageClass} IN (400, 800)`),
    unique('vehicle_models_brand_model_name_key').on(t.brand, t.modelName),
    index('vehicle_models_specs_updated_by_idx').on(t.specsUpdatedBy),
    check(
      'vehicle_models_image_url_check',
      sql`${t.imageUrl} IS NULL OR (${t.imageUrl} ~ '^https://[^[:space:]]+$' AND char_length(${t.imageUrl}) <= 500)`,
    ),
    check(
      'vehicle_models_spec_source_check',
      sql`${t.specSource} IN ('manufacturer', 'third_party', 'estimate', 'unverified')`,
    ),
    check(
      'vehicle_models_spec_source_url_check',
      sql`${t.specSourceUrl} IS NULL OR (${t.specSourceUrl} ~ '^https://[^[:space:]]+$' AND char_length(${t.specSourceUrl}) <= 500)`,
    ),
    check(
      'vehicle_models_spec_source_url_required_check',
      sql`${t.specSource} NOT IN ('manufacturer', 'third_party') OR ${t.specSourceUrl} IS NOT NULL`,
    ),
    check(
      'vehicle_models_spec_source_note_check',
      sql`${t.specSourceNote} IS NULL OR char_length(${t.specSourceNote}) BETWEEN 1 AND 300`,
    ),
    check(
      'vehicle_models_image_credit_check',
      sql`${t.imageCredit} IS NULL OR (${t.imageUrl} IS NOT NULL AND char_length(${t.imageCredit}) BETWEEN 1 AND 200)`,
    ),
  ],
);

export const vehicleModelConnectorTypes = pgTable(
  'vehicle_model_connector_types',
  {
    vehicleModelId: bigint('vehicle_model_id', { mode: 'number' })
      .notNull()
      .references(() => vehicleModels.id),
    connectorType: connectorTypeEnum('connector_type').notNull(),
    current: text('current', { enum: ['ac', 'dc'] }).notNull(),
    maxKw: numeric('max_kw', { precision: 6, scale: 2 }),
  },
  (t) => [
    primaryKey({
      columns: [t.vehicleModelId, t.connectorType, t.current],
      name: 'vehicle_model_connector_types_pkey',
    }),
    check('vehicle_model_connector_types_current_check', sql`${t.current} IN ('ac', 'dc')`),
    check('vehicle_model_connector_types_max_kw_check', sql`${t.maxKw} > 0`),
  ],
);

/**
 * T251-C (migration 0053, BR-P79): đường cong SoC → kW DC tối đa xe nhận, SoH 100 %, pin 25–40 °C.
 * Nguồn duy nhất: simulator/d1-hmi/vehicle-profiles.json; seed-app.sql nạp khối do
 * scripts/gen-vehicle-curves.mjs sinh ra.
 */
export const vehicleChargeCurves = pgTable(
  'vehicle_charge_curves',
  {
    vehicleModelId: bigint('vehicle_model_id', { mode: 'number' })
      .notNull()
      .references(() => vehicleModels.id),
    socPct: smallint('soc_pct').notNull(),
    maxKw: numeric('max_kw', { precision: 6, scale: 2 }).notNull(),
    isAssumed: boolean('is_assumed').notNull(),
    sourceUrl: text('source_url'),
    sourceNote: text('source_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.vehicleModelId, t.socPct], name: 'vehicle_charge_curves_pkey' }),
    check('vehicle_charge_curves_soc_pct_check', sql`${t.socPct} BETWEEN 0 AND 100`),
    check('vehicle_charge_curves_max_kw_check', sql`${t.maxKw} > 0`),
    check('vehicle_charge_curves_source_check', sql`${t.isAssumed} OR ${t.sourceUrl} IS NOT NULL`),
    check(
      'vehicle_charge_curves_source_url_check',
      sql`${t.sourceUrl} IS NULL OR (${t.sourceUrl} ~ '^https://[^[:space:]]+$' AND char_length(${t.sourceUrl}) <= 500)`,
    ),
    check(
      'vehicle_charge_curves_source_note_check',
      sql`${t.sourceNote} IS NULL OR char_length(${t.sourceNote}) BETWEEN 1 AND 300`,
    ),
  ],
);

export const vehicles = pgTable(
  'vehicles',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    plateNumber: varchar('plate_number', { length: 12 }).notNull(),
    driverId: bigint('driver_id', { mode: 'number' })
      .notNull()
      .references(() => drivers.userId),
    vehicleModelId: bigint('vehicle_model_id', { mode: 'number' })
      .notNull()
      .references(() => vehicleModels.id),
    isDefault: boolean('is_default').notNull().default(false),
    /** Xoá mềm (migration 0018, BE-34): NULL = đang dùng. Xe đã gỡ giữ dòng cho lịch sử phiên. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('vehicles_driver_id_idx').on(t.driverId),
    index('vehicles_vehicle_model_id_idx').on(t.vehicleModelId),
    // Mỗi tài xế chỉ một xe mặc định (xe đã gỡ không thể mặc định — CHECK dưới).
    uniqueIndex('vehicles_one_default_per_driver')
      .on(t.driverId)
      .where(sql`${t.isDefault}`),
    // 0018: biển số duy nhất trong xe đang dùng, so theo chữ + số in hoa (= PLATE_KEY_SQL).
    uniqueIndex('vehicles_plate_key_active')
      .on(sql`(upper(regexp_replace(${t.plateNumber}, '[^A-Za-z0-9]', '', 'g')))`)
      .where(sql`${t.removedAt} IS NULL`),
    check('vehicles_removed_not_default', sql`${t.removedAt} IS NULL OR NOT ${t.isDefault}`),
  ],
);

/**
 * Phiên sạc = một giao dịch OCPP. `transaction_no` là transactionId CSMS cấp cho trụ
 * (sequence riêng, kiểu integer vì OCPP 1.6 dùng int32).
 *
 * Khoá chống trùng StartTransaction (ADR-0010):
 * UNIQUE (charge_point_id, connector_no, id_tag, meter_start_wh, cp_started_at).
 * Bộ ba (connector_id, charge_point_id, connector_no) được FK tổng hợp giữ nhất quán.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    transactionNo: integer('transaction_no')
      .notNull()
      .default(sql`nextval('sessions_transaction_no_seq')`),
    connectorId: bigint('connector_id', { mode: 'number' }).notNull(),
    /**
     * KHÔNG khai .references() — FK trực tiếp tới charge_points bị bỏ ở migration 0011 (A6):
     * FK tổng hợp sessions_connector_fk (connector_id, charge_point_id, connector_no) → connectors
     * đã phủ charge_point_id, và connectors.charge_point_id lại là FK tới charge_points.
     */
    chargePointId: bigint('charge_point_id', { mode: 'number' }).notNull(),
    connectorNo: smallint('connector_no').notNull(),
    /** idTag nguyên văn trong StartTransaction — kể cả khi không tra được thẻ. */
    idTag: varchar('id_tag', { length: 20 }).notNull(),
    driverId: bigint('driver_id', { mode: 'number' }).references(() => drivers.userId),
    vehicleId: bigint('vehicle_id', { mode: 'number' }).references(() => vehicles.id),
    rfidCardId: bigint('rfid_card_id', { mode: 'number' }).references(() => rfidCards.id),
    promotionId: bigint('promotion_id', { mode: 'number' }).references(() => promotions.id),
    /**
     * Đặt chỗ mà phiên này hoàn tất (migration 0011, BR-P29: một reservation tối đa một phiên —
     * UNIQUE). Chỉ có cột + ràng buộc; code gán lúc bắt đầu phiên thuộc tính năng đặt chỗ (Should).
     */
    reservationId: bigint('reservation_id', { mode: 'number' }).references(() => reservations.id),
    origin: sessionOriginEnum('origin').notNull(),
    paymentMode: paymentModeEnum('payment_mode').notNull(),
    billingMode: billingModeEnum('billing_mode').notNull().default('full'),
    /** Ý nghĩa theo billing_mode: phút (timed) · Wh (energy_kwh) · VND (amount_vnd). Null khi full. */
    limitValue: bigint('limit_value', { mode: 'number' }),
    status: sessionStatusEnum('status').notNull().default('pending'),
    /** Đồng hồ trụ lúc StartTransaction — không tin cậy (ADR-0009). */
    cpStartedAt: timestamp('cp_started_at', { withTimezone: true }).notNull(),
    /** Đồng hồ CSMS lúc nhận StartTransaction — tin cậy. */
    receivedStartedAt: timestamp('received_started_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Lần ĐẦU phiên sang orphaned (đồng hồ CSMS); giữ nguyên khi orphaned → active. Null = chưa từng. */
    orphanedAt: timestamp('orphaned_at', { withTimezone: true }),
    cpStoppedAt: timestamp('cp_stopped_at', { withTimezone: true }),
    receivedStoppedAt: timestamp('received_stopped_at', { withTimezone: true }),
    meterStartWh: bigint('meter_start_wh', { mode: 'number' }).notNull(),
    meterStopWh: bigint('meter_stop_wh', { mode: 'number' }),
    /** Reason của StopTransaction, giữ nguyên văn (trụ báo gì cũng ghi được). */
    stopReason: varchar('stop_reason', { length: 20 }),
    /** Do engine đối soát gán — phiên được trụ gửi bù sau khi nối lại (ADR-0009). */
    deliveredOffline: boolean('delivered_offline').notNull().default(false),
    /** Dẫn xuất = meter_stop_wh - meter_start_wh; cập nhật cùng transaction với lúc đóng phiên. */
    energyWh: bigint('energy_wh', { mode: 'number' }),
    /** Dẫn xuất = SUM(session_tariff_segments.amount_vnd) trừ khuyến mãi; cập nhật cùng transaction với ledger. */
    totalCostVnd: bigint('total_cost_vnd', { mode: 'number' }),
    /** T134: `cp` giờ trụ · `cp_offset` giờ trụ + độ lệch đo được · `csms` giờ CSMS, một khung giá. */
    pricedClock: text('priced_clock', { enum: ['cp', 'cp_offset', 'csms'] }),
    pricedEndedAt: timestamp('priced_ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('sessions_transaction_no_key').on(t.transactionNo),
    unique('sessions_reservation_id_key').on(t.reservationId),
    // ADR-0010 — khoá tự nhiên chống StartTransaction phát lại.
    unique('sessions_start_tx_natural_key').on(
      t.chargePointId,
      t.connectorNo,
      t.idTag,
      t.meterStartWh,
      t.cpStartedAt,
    ),
    foreignKey({
      name: 'sessions_connector_fk',
      columns: [t.connectorId, t.chargePointId, t.connectorNo],
      foreignColumns: [connectors.id, connectors.chargePointId, connectors.connectorNo],
    }),
    index('sessions_connector_id_received_started_at_idx').on(t.connectorId, t.receivedStartedAt),
    index('sessions_driver_id_idx').on(t.driverId),
    index('sessions_unpaid_rfid_driver_idx')
      .on(t.driverId, t.id)
      .where(
        sql`${t.origin}='rfid' AND ${t.paymentMode}='csms_billed' AND ${t.driverId} IS NOT NULL`,
      ),
    index('sessions_vehicle_id_idx').on(t.vehicleId),
    index('sessions_promotion_id_idx').on(t.promotionId),
    index('sessions_rfid_card_id_idx').on(t.rfidCardId),
    index('sessions_status_idx').on(t.status),
    check(
      'sessions_meter_check',
      sql`${t.meterStopWh} IS NULL OR ${t.meterStopWh} >= ${t.meterStartWh}`,
    ),
    check('sessions_limit_value_check', sql`${t.limitValue} IS NULL OR ${t.limitValue} > 0`),
    check(
      'sessions_priced_clock_check',
      sql`(${t.pricedClock} IS NULL AND ${t.pricedEndedAt} IS NULL)
        OR (${t.pricedClock} IS NOT NULL AND ${t.pricedClock} IN ('cp', 'cp_offset', 'csms') AND ${t.pricedEndedAt} IS NOT NULL)`,
    ),
  ],
);

/** Khoảng tạm dừng trong phiên (SuspendedEV / SuspendedEVSE). Bảng thật, không JSON (T11). */
export const sessionPauses = pgTable(
  'session_pauses',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    sessionId: bigint('session_id', { mode: 'number' })
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    pausedAt: timestamp('paused_at', { withTimezone: true }).notNull(),
    resumedAt: timestamp('resumed_at', { withTimezone: true }),
    pauseCause: pauseCauseEnum('pause_cause').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('session_pauses_session_id_paused_at_key').on(t.sessionId, t.pausedAt),
    check(
      'session_pauses_resumed_check',
      sql`${t.resumedAt} IS NULL OR ${t.resumedAt} >= ${t.pausedAt}`,
    ),
  ],
);

/**
 * Lịch sử chuyển trạng thái phiên (BM02 F13, migration 0001): mỗi chuyển state machine chấp nhận
 * = một dòng, ghi cùng transaction với UPDATE sessions.status. Append-only (trigger chặn
 * UPDATE/DELETE); FK ON DELETE RESTRICT vì CASCADE sẽ đụng trigger chặn DELETE.
 * `fromStatus` null cho chuyển từ INITIAL (T13 #1, #2). `occurredAt` = đồng hồ CSMS.
 */
export const sessionStatusHistory = pgTable(
  'session_status_history',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    sessionId: bigint('session_id', { mode: 'number' })
      .notNull()
      .references(() => sessions.id, { onDelete: 'restrict' }),
    fromStatus: sessionStatusEnum('from_status'),
    toStatus: sessionStatusEnum('to_status').notNull(),
    /** Tên event của state machine: START_TRANSACTION, STATION_OFFLINE, RECONCILE_OK… */
    event: varchar('event', { length: 50 }).notNull(),
    /** station = frame của trụ · system = CSMS tự quyết · hoặc users.id (operator). */
    actor: varchar('actor', { length: 50 }).notNull().default('system'),
    note: text('note'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('session_status_history_session_id_occurred_at_idx').on(t.sessionId, t.occurredAt)],
);

/**
 * Một SampledValue của MeterValues = một dòng. PARTITION BY RANGE (received_at) — xem SQL.
 * Business key (session_id, cp_timestamp, measurand) của ERD KHÔNG thể là UNIQUE trên bảng
 * partition vì Postgres bắt UNIQUE phải chứa khoá partition; dedupe là việc của engine đối soát
 * (reconciliation_records.record_type = duplicate). Ở đây chỉ có index thường.
 */
export const meterValues = pgTable(
  'meter_values',
  {
    id: bigint('id', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(),
    sessionId: bigint('session_id', { mode: 'number' })
      .notNull()
      .references(() => sessions.id, { onDelete: 'restrict' }),
    /** Đồng hồ trụ (`timestamp` của MeterValue) — không tin cậy. */
    cpTimestamp: timestamp('cp_timestamp', { withTimezone: true }).notNull(),
    /** Đồng hồ CSMS — tin cậy; đồng thời là khoá partition. */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    /** Measurand OCPP nguyên văn: Energy.Active.Import.Register, Power.Active.Import, SoC, Voltage, Current.Import... */
    measurand: varchar('measurand', { length: 40 }).notNull(),
    value: numeric('value', { precision: 14, scale: 3 }).notNull(),
    unit: varchar('unit', { length: 20 }),
    context: varchar('context', { length: 20 }),
    phase: varchar('phase', { length: 10 }),
    /** ReplayDetector phán frame chứa mẫu này là phát lại. Dòng trước migration 0001 = false (chưa phân loại). */
    replayed: boolean('replayed').notNull().default(false),
    /** charge_point_connections.epoch lúc frame tới; null với dòng trước migration 0001. */
    epoch: integer('epoch'),
    messageLogId: bigint('message_log_id', { mode: 'number' }),
  },
  (t) => [
    primaryKey({ name: 'meter_values_pkey', columns: [t.id, t.receivedAt] }),
    index('meter_values_session_id_cp_timestamp_idx').on(t.sessionId, t.cpTimestamp, t.measurand),
    index('meter_values_session_id_id_idx').on(t.sessionId, t.id),
  ],
);

/**
 * QA-18 / ADR-0022 (migration 0035): thông số pin xe mà trụ DC báo qua DataTransfer
 * `vn.powerme.evinfo` / `NotifyEVChargingNeeds` (payload theo DCChargingParameters của OCPP 2.0.1).
 * Một dòng mỗi phiên, bản tin sau ghi đè; ngoài điện áp / dòng tối đa, mọi trường đều tuỳ chọn.
 */
export const sessionEvChargingNeeds = pgTable(
  'session_ev_charging_needs',
  {
    sessionId: bigint('session_id', { mode: 'number' })
      .primaryKey()
      .references(() => sessions.id),
    evMaxVoltageV: integer('ev_max_voltage_v').notNull(),
    evMaxCurrentA: integer('ev_max_current_a').notNull(),
    evMaxPowerW: integer('ev_max_power_w'),
    evEnergyCapacityWh: integer('ev_energy_capacity_wh'),
    energyAmountWh: integer('energy_amount_wh'),
    stateOfCharge: smallint('state_of_charge'),
    fullSoc: smallint('full_soc'),
    bulkSoc: smallint('bulk_soc'),
    cpTimestamp: timestamp('cp_timestamp', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'session_ev_charging_needs_max_check',
      sql`${t.evMaxVoltageV} BETWEEN 1 AND 1500 AND ${t.evMaxCurrentA} BETWEEN 1 AND 1000`,
    ),
    check(
      'session_ev_charging_needs_power_check',
      sql`${t.evMaxPowerW} IS NULL OR ${t.evMaxPowerW} BETWEEN 1 AND 1000000`,
    ),
    check(
      'session_ev_charging_needs_energy_check',
      sql`(${t.evEnergyCapacityWh} IS NULL OR ${t.evEnergyCapacityWh} BETWEEN 1 AND 500000) AND (${t.energyAmountWh} IS NULL OR ${t.energyAmountWh} BETWEEN 0 AND 500000)`,
    ),
    check(
      'session_ev_charging_needs_soc_check',
      sql`(${t.stateOfCharge} IS NULL OR ${t.stateOfCharge} BETWEEN 0 AND 100) AND (${t.fullSoc} IS NULL OR ${t.fullSoc} BETWEEN 0 AND 100) AND (${t.bulkSoc} IS NULL OR ${t.bulkSoc} BETWEEN 0 AND 100)`,
    ),
  ],
);

export const vehicleModelSpecEvents = pgTable(
  'vehicle_model_spec_events',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    vehicleModelId: bigint('vehicle_model_id', { mode: 'bigint' })
      .notNull()
      .references(() => vehicleModels.id),
    field: text('field').notNull(),
    beforeValue: jsonb('before_value'),
    afterValue: jsonb('after_value'),
    source: jsonb('source').notNull(),
    actorId: bigint('actor_id', { mode: 'bigint' }).references(() => users.id),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vehicle_model_spec_events_model_time').on(
      t.vehicleModelId,
      t.occurredAt.desc(),
      t.id.desc(),
    ),
    index('vehicle_model_spec_events_actor_idx').on(t.actorId),
  ],
);
