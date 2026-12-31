import { isConnectorNo } from '../stations/connector-policy.js';
import { dispatchChangeAvailability } from '../ocpp-gateway/change-availability.js';
import { DriverReservations } from './driver-reservations.js';
import {
  availableConnector,
  effectivePowerKw,
  freshConnectorStatus,
  matchingVehicleConnector,
  operativeConnector,
  visibleChargePoint,
} from './availability.js';
import { RfidCreditProtection } from './rfid-credit-protection.js';
import { heldCreditSql, availableCreditSql, unresolvedRfidSql } from './credit-availability.js';
import { SESSION_CAPABILITIES_SQL } from './session-capabilities.js';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DB, Db } from '../db/db.module.js';
import { CONFIG, CsmsConfig } from '../config.js';
import { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
import type { InboundContext } from '../ocpp-gateway/inbound-context.js';
import { CHARGE_POLICY, ChargeSettlementService } from './charge-settlement.service.js';
import { ChargePolicy, validateChargePolicy } from './charge-start-policy.js';
import {
  chargeLimit,
  modeCreditPolicy,
  scaledInteger,
  validateChargeStart,
  type ChargeStartInput,
  type ChargeMode,
} from './charge-mode-policy.js';
export type { ChargeStartInput, EnergyStartInput } from './charge-mode-policy.js';
import { readTimeLeft } from './time-left-query.js';
import { chargeTransaction } from './charge-sql.js';
import { loadSessionBreakdown, loadStatementDetail } from './session-breakdown.js';
import { loadIdleProgress } from './idle-evidence.js';
import { loadIdleFeeStatement } from './session-tariff-snapshot.js';
import { SessionStateMachine, SessionStatus } from './session-state-machine.js';

import { ChargingError } from './charging-error.js';
import { driverTariffPreviews } from './tariff-preview.js';
import { tariffScope } from './tariff-scope.js';
import { CHARGER_MODEL_COLUMNS, vehicleFit } from './vehicle-fit.js';
import { evFit } from './ev-charging-needs.js';
import {
  type EstimateStationRoads,
  rankStationResults,
  searchStations,
  type StationSearchInput,
} from './station-search.js';
export { ChargingError } from './charging-error.js';

export interface ChargeSnapshot {
  intentId: number;
  commandId: number | null;
  sessionId: number | null;
  outcome: string;
  effectConfirmed: boolean;
  version: number;
  maxEnergyWh: number | null;
  mode: ChargeMode;
  maxDurationMinutes: number | null;
  maxAmountVnd: number | null;
}
interface Intent {
  id: string;
  reservation_id: string | null;
  command_id: string | null;
  session_id: string | null;
  state: string;
  version: number;
  request_hash: string;
  rejection_reason: string | null;
  max_energy_wh: string | null;
  mode: ChargeMode;
  energy_limit_wh: string | null;
  duration_minutes: string | null;
  amount_limit_vnd: string | null;
  max_duration_minutes: string | null;
  max_amount_vnd: string | null;
  session_status?: string | null;
}

@Injectable()
export class DriverChargingService {
  get reservations() {
    return new DriverReservations(this.db, this.registry, this.requirePolicy().stationStaleAfterMs);
  }
  private readonly logger = new Logger(DriverChargingService.name);
  private readonly rfidProtection?: RfidCreditProtection;
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly registry: ConnectionRegistry,
    private readonly settlement: ChargeSettlementService,
    @Optional() @Inject(CHARGE_POLICY) private readonly policy?: ChargePolicy,
    @Optional() @Inject(CONFIG) private readonly config?: CsmsConfig,
  ) {
    if (policy) {
      validateChargePolicy(policy);
      this.rfidProtection = new RfidCreditProtection(db, registry, settlement, policy);
    }
  }

  // WP3/T72: app tags authorize only their reserved pending intent on the original live connection.
  async authorizeAppTag(
    idTag: string,
    ctx: InboundContext,
  ): Promise<'Accepted' | 'Invalid' | null> {
    const app = await this.db.$client.query(
      'SELECT id FROM driver_charge_intents WHERE id_tag=$1',
      [idTag],
    );
    if (!app.rowCount) return null;
    const connection = this.registry.get(ctx.identity);
    if (
      !connection ||
      connection.chargePointId !== ctx.chargePointId ||
      connection.epoch !== ctx.epoch ||
      connection.epochOpenedAt.getTime() !== ctx.epochOpenedAt.getTime()
    )
      return 'Invalid';
    const pending = (
      await this.db.$client.query<{
        available_vnd: string;
        connector_id: string;
        vehicle_id: string;
        mode: ChargeMode;
        energy_limit_wh: string | null;
        duration_minutes: string | null;
        amount_limit_vnd: string | null;
        power_w: string | null;
        reserved_vnd: string;
        price: string | null;
      }>(
        `SELECT i.connector_id,i.vehicle_id,i.mode,i.energy_limit_wh,i.duration_minutes,i.amount_limit_vnd,i.reserved_vnd,
        ${effectivePowerKw} * 1000 AS power_w,
        ${availableCreditSql('i.driver_id', 'a.balance_vnd', 'i.session_id', 'i.id')} AS available_vnd,
        (SELECT max(t.price_per_kwh_vnd) FROM tariff_periods t WHERE t.operator_id=st.operator_id
          AND ${tariffScope('st.id')}) AS price
      FROM driver_charge_intents i JOIN remote_commands r ON r.id=i.command_id
      JOIN connectors c ON c.id=i.connector_id JOIN charge_points cp ON cp.id=c.charge_point_id
      JOIN charge_point_connections conn ON conn.charge_point_id=cp.id AND conn.epoch=cp.current_epoch
      JOIN sites st ON st.id=cp.site_id JOIN operators o ON o.id=st.operator_id
      JOIN users u ON u.id=i.driver_id JOIN drivers d ON d.user_id=u.id
      JOIN credit_accounts a ON a.driver_id=i.driver_id
      JOIN vehicles v ON v.id=i.vehicle_id AND v.driver_id=i.driver_id AND v.removed_at IS NULL
      JOIN vehicle_model_connector_types vmct ON ${matchingVehicleConnector('v.vehicle_model_id')}
      WHERE i.id_tag=$1 AND i.session_id IS NULL AND i.state IN ('sent','accepted','unknown')
        AND i.connector_released_at IS NULL AND NOT i.billing_review_required
        AND i.created_at<=$5 AND r.action='RemoteStartTransaction' AND r.status IN ('sent','accepted','timeout')
        AND r.charge_point_id=cp.id AND r.connector_no=c.connector_no
        AND r.payload->>'idTag'=i.id_tag AND r.payload->>'connectorId'=c.connector_no::text
        AND r.sent_at>=conn.opened_at AND r.sent_at<=$5
        AND cp.id=$2 AND cp.serial_number=$3 AND cp.current_epoch=$4 AND cp.is_online
        AND conn.opened_at=$6 AND conn.closed_at IS NULL
        AND ${availableConnector} AND o.status='active' AND c.status IN ('Available','Preparing')
        AND u.role='driver' AND u.account_status='active' AND a.status='active'
        AND ${unresolvedRfidSql('i.driver_id', 'i.session_id')}=0
        AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.connector_id=c.id
          AND s.received_stopped_at IS NULL AND s.status IN ('pending','active','paused','stopping','orphaned'))`,
        [idTag, ctx.chargePointId, ctx.identity, ctx.epoch, ctx.receivedAt, ctx.epochOpenedAt],
      )
    ).rows[0];
    if (!pending || pending.price === null) return 'Invalid';
    // WP3/T72: keep this intent's own hold available; subtracting it again would reject valid credit.
    const decision = modeCreditPolicy(
      Number(pending.available_vnd),
      intentInput(pending),
      Number(pending.price),
      watts(pending.power_w),
      this.requirePolicy(),
    );
    return decision.outcome === 'eligible' &&
      (pending.mode === 'full'
        ? Number(pending.reserved_vnd) <= Number(pending.available_vnd)
        : Number(pending.reserved_vnd) >= decision.reserveVnd)
      ? 'Accepted'
      : 'Invalid';
  }

  // WP3: mode-specific caps require explicit consent through a new key and payload.
  async start(
    driverId: number,
    key: string,
    input: ChargeStartInput,
    /** Dashboard remote start on the selected, directly assigned site. */
    staff?: { userId: string; operatorId: string; siteIds: string[]; chargePointId: string },
  ): Promise<ChargeSnapshot> {
    this.validateKey(key);
    if (!staff && key.startsWith('staff:')) throw new ChargingError('reserved_idempotency_key');
    validateChargeStart(input);
    this.validateIds(driverId);
    const policy = this.requirePolicy();
    const hash = createHash('sha256')
      .update(JSON.stringify([input.connectorId, input.vehicleId, input.mode, chargeLimit(input)]))
      .digest('hex');
    const prepared = await chargeTransaction(this.db, async (c) => {
      if (staff) {
        const owned = await c.query(
          `SELECT 1 FROM connectors co JOIN charge_points cp ON cp.id=co.charge_point_id JOIN sites st ON st.id=cp.site_id WHERE co.id=$1 AND cp.id=$2 AND st.operator_id=$3 AND st.id=ANY($4::bigint[]) AND st.operator_user_id=$5 FOR SHARE OF cp,st`,
          [input.connectorId, staff.chargePointId, staff.operatorId, staff.siteIds, staff.userId],
        );
        if (!owned.rowCount) throw new ChargingError('not_found');
      }
      await this.driver(c, driverId);
      const prior = (
        await c.query<Intent>(
          'SELECT * FROM driver_charge_intents WHERE driver_id=$1 AND idempotency_key=$2',
          [driverId, key],
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== hash) throw new ChargingError('idempotency_conflict');
        return { snapshot: await this.readStart(c, driverId, key), dispatch: null };
      }
      const connector = (
        await c.query<{
          id: string;
          charge_point_id: string;
          connector_no: number;
          serial_number: string;
          operator_id: string;
          site_id: string;
          operator_status: string;
          site_status: string;
          operational_status: string;
        }>(
          // T224: FOR SHARE OF st holds the site row until this intent commits. A site suspend
          // (FOR UPDATE of the same row, then counts open intents) either waits for this start and
          // sees its intent (409 site_has_running_session), or commits first and this read waits,
          // then sees `suspended` (site_suspended). Never both.
          `SELECT c.*,cp.serial_number,st.status AS site_status,st.operator_id,st.id AS site_id,o.status AS operator_status FROM connectors c
        JOIN charge_points cp ON cp.id=c.charge_point_id JOIN sites st ON st.id=cp.site_id JOIN operators o ON o.id=st.operator_id
        WHERE c.id=$1 FOR UPDATE OF c FOR SHARE OF st`,
          [input.connectorId],
        )
      ).rows[0];
      if (!connector) throw new ChargingError('connector_unavailable');
      const reserved = await c.query(
        `SELECT 1 FROM reservations WHERE connector_id=$1
        AND (status='active' OR (status='fulfilled' AND driver_id<>$2 AND status_occurred_at>now()-interval '3 minutes'))`,
        [input.connectorId, driverId],
      );
      if (reserved.rowCount) throw new ChargingError('connector_unavailable');
      // Capture the verified PIN claim now; StartTransaction consumes this FK, never a time-range guess.
      const booking = !staff
        ? (
            await c.query<{ id: string }>(
              `SELECT r.id FROM reservations r
        WHERE r.connector_id=$1 AND r.driver_id=$2 AND r.vehicle_id=$3 AND r.status='fulfilled'
        AND r.status_occurred_at>now()-interval '3 minutes'
        AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.reservation_id=r.id)
        ORDER BY r.id DESC LIMIT 1 FOR UPDATE OF r`,
              [input.connectorId, driverId, input.vehicleId],
            )
          ).rows[0]
        : undefined;
      // WP3/T72: connector-before-account avoids a cycle with status→session→settlement locks.
      const account = (
        await c.query<{ id: string; balance_vnd: string; status: string }>(
          'SELECT * FROM credit_accounts WHERE driver_id=$1 FOR UPDATE',
          [driverId],
        )
      ).rows[0];
      if (!account) throw new ChargingError('credit_unavailable');
      const raced = (
        await c.query<Intent>(
          'SELECT * FROM driver_charge_intents WHERE driver_id=$1 AND idempotency_key=$2',
          [driverId, key],
        )
      ).rows[0];
      if (raced) {
        if (raced.request_hash !== hash) throw new ChargingError('idempotency_conflict');
        return { snapshot: await this.readStart(c, driverId, key), dispatch: null };
      }
      if (account.status !== 'active') throw new ChargingError('credit_unavailable');
      // T228: the first driver() check ran before any lock. Admin close keeps the wallet `active` but
      // holds this wallet lock until it commits `users = closed`, so re-read users (no users lock:
      // wallet → users, as in closure) now that the wallet is ours. Self-close also closes the
      // wallet, so it still answers credit_unavailable above.
      await this.driver(c, driverId);

      const vehicle = (
        await c.query(
          // BE-34: xe đã gỡ (removed_at) không dùng được; FOR SHARE để route gỡ xe (khoá FOR UPDATE)
          // chờ intent này commit rồi mới đếm yêu cầu sạc đang mở → 409 vehicle_in_use.
          `SELECT ${effectivePowerKw} * 1000 AS power_w FROM vehicles v
        JOIN connectors c ON c.id=$3
        JOIN charge_points cp ON cp.id=c.charge_point_id
        JOIN vehicle_model_connector_types vmct ON ${matchingVehicleConnector('v.vehicle_model_id')}
        WHERE v.id=$1 AND v.driver_id=$2 AND v.removed_at IS NULL AND c.id=$3 FOR SHARE OF v`,
          [input.vehicleId, driverId, input.connectorId],
        )
      ).rows[0];
      if (connector.site_status === 'suspended') throw new ChargingError('site_suspended');
      if (connector.operational_status === 'suspended')
        throw new ChargingError('connector_suspended');
      if (!vehicle) throw new ChargingError('vehicle_not_owned_or_incompatible');
      const connection = this.registry.get(connector.serial_number);
      if (
        connector.operator_status !== 'active' ||
        !connection ||
        !(await this.availableInConnection(c, input.connectorId, connection.epoch))
      )
        throw new ChargingError('connector_unavailable');
      if (
        (
          await c.query(
            `SELECT 1 FROM driver_charge_intents WHERE connector_id=$1 AND connector_released_at IS NULL AND state NOT IN ('rejected','settled','released')
        UNION ALL SELECT 1 FROM sessions WHERE connector_id=$1 AND status IN ('pending','active','paused','stopping','orphaned') AND received_stopped_at IS NULL
        UNION ALL SELECT 1 FROM sessions s WHERE s.connector_id=$1 AND s.received_stopped_at IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM connector_status_events e WHERE e.connector_id=$1
            AND e.status='Available' AND e.received_at>=s.received_stopped_at)`,
            [input.connectorId],
          )
        ).rowCount
      )
        throw new ChargingError('connector_busy_or_unknown');
      const held = (
        await c.query<{ held: string; unresolved: string }>(
          `SELECT ${heldCreditSql('$1')} AS held, ${unresolvedRfidSql('$1')} AS unresolved`,
          [driverId],
        )
      ).rows[0]!;
      if (Number(held.unresolved) > 0) throw new ChargingError('credit_unavailable');
      const price = (
        await c.query<{ price: string | null }>(
          // BE-50: cùng điều kiện với max_price_per_kwh_vnd của preview → giá hiện = giá giữ tiền.
          `SELECT max(t.price_per_kwh_vnd) AS price FROM tariff_periods t
        WHERE t.operator_id=$1 AND ${tariffScope('$2::bigint')}`,
          [connector.operator_id, connector.site_id],
        )
      ).rows[0]?.price;
      if (price === null || price === undefined) throw new ChargingError('tariff_unavailable');
      const decision = modeCreditPolicy(
        Number(account.balance_vnd) - Number(held.held),
        input,
        Number(price),
        watts(vehicle.power_w),
        policy,
      );
      const tag = 'P3' + randomBytes(9).toString('hex');
      let commandId: string | null = null;
      if (decision.outcome === 'eligible') {
        commandId = (
          await c.query<{ id: string }>(
            `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,requested_by,idempotency_key,sent_at)
          VALUES($1,$2,'RemoteStartTransaction',$3,'sent',$4,$5,now()) RETURNING id`,
            [
              connector.charge_point_id,
              connector.connector_no,
              JSON.stringify({ connectorId: connector.connector_no, idTag: tag }),
              staff?.userId ?? driverId,
              staff
                ? createHash('sha256').update(`staff-start:${driverId}:${key}`).digest('hex')
                : `wp3:start:${driverId}:${key}`,
            ],
          )
        ).rows[0]!.id;
      }
      const intent = (
        await c.query<Intent>(
          `INSERT INTO driver_charge_intents(driver_id,connector_id,vehicle_id,idempotency_key,request_hash,id_tag,
        energy_limit_wh,reserved_vnd,command_id,state,rejection_reason,max_energy_wh,mode,duration_minutes,amount_limit_vnd,max_duration_minutes,max_amount_vnd,reservation_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
          [
            driverId,
            input.connectorId,
            input.vehicleId,
            key,
            hash,
            tag,
            input.mode === 'energy_kwh' ? input.energyLimitWh : null,
            decision.outcome === 'eligible' ? decision.reserveVnd : 0,
            commandId,
            decision.outcome === 'eligible' ? 'sent' : 'rejected',
            decision.outcome === 'eligible' ? null : decision.outcome,
            decision.outcome === 'requiresconfirmation' ? (decision.maxEnergyWh ?? null) : null,
            input.mode,
            input.mode === 'timed' ? input.durationMinutes : null,
            input.mode === 'amount_vnd' ? input.amountLimitVnd : null,
            decision.outcome === 'requiresconfirmation'
              ? (decision.maxDurationMinutes ?? null)
              : null,
            decision.outcome === 'requiresconfirmation' ? (decision.maxAmountVnd ?? null) : null,
            decision.outcome === 'eligible' ? (booking?.id ?? null) : null,
          ],
        )
      ).rows[0]!;
      return {
        snapshot: this.snapshot(intent),
        dispatch: commandId
          ? {
              commandId: Number(commandId),
              identity: connector.serial_number,
              epoch: connection.epoch,
              payload: { connectorId: connector.connector_no, idTag: tag },
            }
          : null,
      };
    });
    if (!prepared.dispatch) return prepared.snapshot;
    await this.dispatch(
      prepared.dispatch.commandId,
      prepared.dispatch.identity,
      'RemoteStartTransaction',
      prepared.dispatch.payload,
      prepared.dispatch.epoch,
    );
    return this.getStart(driverId, key);
  }

  async getStart(driverId: number, key: string): Promise<ChargeSnapshot> {
    this.validateIds(driverId);
    this.validateKey(key);
    return chargeTransaction(this.db, async (c) => {
      await this.driver(c, driverId);
      return this.readStart(c, driverId, key);
    });
  }

  // WP3/T72: only owning operators can fence an uncertain start; elapsed time alone proves nothing.
  async beginStartRecovery(operatorId: number, intentId: number, note: string) {
    if (typeof note !== 'string' || !note.trim() || note.length > 500)
      throw new ChargingError('recovery_evidence_required');
    this.validateIds(operatorId, intentId);
    const prepared = await chargeTransaction(this.db, async (c) => {
      const intent = await this.recoveryIntent(c, operatorId, intentId);
      const old = (
        await c.query('SELECT * FROM driver_start_recoveries WHERE intent_id=$1', [intentId])
      ).rows[0];
      if (old) return { row: old, identity: intent.serial_number, dispatch: false };
      if (intent.session_id || !['sent', 'accepted', 'unknown'].includes(intent.state))
        throw new ChargingError('start_not_recoverable');
      const conn = this.registry.get(intent.serial_number);
      if (!conn) throw new ChargingError('recovery_waiting_for_connection');
      const command = (
        await c.query(
          `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,
        status,requested_by,idempotency_key,sent_at) VALUES($1,$2,'ChangeAvailability',$3,'sent',$4,$5,now()) RETURNING id`,
          [
            intent.charge_point_id,
            intent.connector_no,
            JSON.stringify({ connectorId: intent.connector_no, type: 'Inoperative' }),
            operatorId,
            `wp3:recover:${intentId}`,
          ],
        )
      ).rows[0]!;
      const row = (
        await c.query(
          `INSERT INTO driver_start_recoveries(intent_id,operator_user_id,connection_epoch,
        fence_command_id,evidence_note,released_vnd) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
          [intentId, operatorId, conn.epoch, command.id, note.trim(), intent.reserved_vnd],
        )
      ).rows[0]!;
      return { row, identity: intent.serial_number, dispatch: true };
    });
    if (prepared.dispatch)
      await this.availabilityCommand(Number(prepared.row.fence_command_id), prepared.identity);
    return this.startRecovery(operatorId, intentId);
  }

  async startRecovery(operatorId: number, intentId: number) {
    return chargeTransaction(this.db, async (c) => {
      await this.recoveryIntent(c, operatorId, intentId);
      const row = (
        await c.query(
          `SELECT x.*,CASE WHEN r.error='scheduled' THEN 'scheduled' ELSE r.status::text END AS fence_status,a.status AS restore_status
        FROM driver_start_recoveries x JOIN remote_commands r ON r.id=x.fence_command_id
        LEFT JOIN remote_commands a ON a.id=x.restore_command_id WHERE x.intent_id=$1`,
          [intentId],
        )
      ).rows[0];
      if (!row) throw new ChargingError('not_found');
      return row;
    });
  }

  async completeStartRecovery(operatorId: number, intentId: number) {
    await chargeTransaction(this.db, async (c) => {
      const intent = await this.recoveryIntent(c, operatorId, intentId);
      const recovery = (
        await c.query(
          `SELECT x.*,CASE WHEN r.error='scheduled' THEN 'scheduled' ELSE r.status::text END AS fence_status,r.sent_at
        FROM driver_start_recoveries x JOIN remote_commands r ON r.id=x.fence_command_id
        WHERE x.intent_id=$1 FOR UPDATE OF x`,
          [intentId],
        )
      ).rows[0];
      if (!recovery) throw new ChargingError('not_found');
      if (recovery.released_at) return;
      if (intent.session_id) throw new ChargingError('start_effect_observed');
      const conn = this.registry.get(intent.serial_number);
      const evidence = (
        await c.query(
          `SELECT 1 FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
        WHERE c.id=$1 AND c.status='Unavailable' AND cp.is_online AND cp.current_epoch=$2
        AND EXISTS(SELECT 1 FROM connector_status_events e WHERE e.connector_id=c.id
          AND e.status='Unavailable' AND e.received_at >= $3)
        AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.connector_id=c.id AND s.received_stopped_at IS NULL
          AND s.status IN ('pending','active','paused','stopping','orphaned'))`,
          [intent.connector_id, recovery.connection_epoch, recovery.sent_at],
        )
      ).rowCount;
      if (
        !['accepted', 'scheduled'].includes(recovery.fence_status) ||
        !conn ||
        conn.epoch !== recovery.connection_epoch ||
        !evidence
      )
        throw new ChargingError('recovery_evidence_incomplete');
      await c.query(
        `UPDATE driver_charge_intents SET state='released',reserved_vnd=0,
        connector_released_at=now(),version=version+1,updated_at=now() WHERE id=$1`,
        [intentId],
      );
      await c.query('UPDATE driver_start_recoveries SET released_at=now() WHERE intent_id=$1', [
        intentId,
      ]);
      await c.query(
        `INSERT INTO driver_charge_intent_events(intent_id,actor_id,event,note)
        VALUES($1,$2,'start_released_after_fence',$3)`,
        [intentId, operatorId, recovery.evidence_note],
      );
    });
    return this.startRecovery(operatorId, intentId);
  }

  async restoreRecoveredConnector(operatorId: number, intentId: number) {
    const prepared = await chargeTransaction(this.db, async (c) => {
      const intent = await this.recoveryIntent(c, operatorId, intentId);
      const recovery = (
        await c.query('SELECT * FROM driver_start_recoveries WHERE intent_id=$1 FOR UPDATE', [
          intentId,
        ])
      ).rows[0];
      if (!recovery?.released_at) throw new ChargingError('recovery_not_completed');
      if (recovery.restore_command_id)
        return {
          commandId: Number(recovery.restore_command_id),
          identity: intent.serial_number,
          dispatch: false,
        };
      if (intent.session_id) throw new ChargingError('start_effect_observed');
      const command = (
        await c.query(
          `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,
        requested_by,idempotency_key,sent_at) VALUES($1,$2,'ChangeAvailability',$3,'sent',$4,$5,now()) RETURNING id`,
          [
            intent.charge_point_id,
            intent.connector_no,
            JSON.stringify({ connectorId: intent.connector_no, type: 'Operative' }),
            operatorId,
            `wp3:restore:${intentId}`,
          ],
        )
      ).rows[0]!;
      await c.query(
        'UPDATE driver_start_recoveries SET restore_command_id=$2,restore_attempt=1 WHERE intent_id=$1',
        [intentId, command.id],
      );
      return { commandId: Number(command.id), identity: intent.serial_number, dispatch: true };
    });
    if (prepared.dispatch) await this.availabilityCommand(prepared.commandId, prepared.identity);
    return this.startRecovery(operatorId, intentId);
  }

  // WP3/T72: only ChangeAvailability may get a fresh retry; RemoteStart is never resent here.
  async retryStartRecovery(
    operatorId: number,
    intentId: number,
    kind: 'fence' | 'restore',
    note: string,
  ) {
    if (
      !['fence', 'restore'].includes(kind) ||
      typeof note !== 'string' ||
      !note.trim() ||
      note.length > 500
    )
      throw new ChargingError('invalid_recovery_retry');
    const prepared = await chargeTransaction(this.db, async (c) => {
      const intent = await this.recoveryIntent(c, operatorId, intentId);
      const r = (
        await c.query('SELECT * FROM driver_start_recoveries WHERE intent_id=$1 FOR UPDATE', [
          intentId,
        ])
      ).rows[0];
      if (
        !r ||
        intent.session_id ||
        (kind === 'fence' && r.released_at) ||
        (kind === 'restore' && !r.released_at)
      )
        throw new ChargingError('start_not_recoverable');
      const conn = this.registry.get(intent.serial_number);
      if (!conn) throw new ChargingError('recovery_waiting_for_connection');
      const attempt = Number(kind === 'fence' ? r.fence_attempt : r.restore_attempt) + 1;
      const command = (
        await c.query(
          `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,
        requested_by,idempotency_key,sent_at) VALUES($1,$2,'ChangeAvailability',$3,'sent',$4,$5,now()) RETURNING id`,
          [
            intent.charge_point_id,
            intent.connector_no,
            JSON.stringify({
              connectorId: intent.connector_no,
              type: kind === 'fence' ? 'Inoperative' : 'Operative',
            }),
            operatorId,
            `wp3:recovery:${intentId}:${kind}:${attempt}`,
          ],
        )
      ).rows[0]!;
      if (kind === 'fence')
        await c.query(
          `UPDATE driver_start_recoveries SET fence_command_id=$2,fence_attempt=$3,
        connection_epoch=$4,evidence_note=$5 WHERE intent_id=$1`,
          [intentId, command.id, attempt, conn.epoch, note],
        );
      else
        await c.query(
          'UPDATE driver_start_recoveries SET restore_command_id=$2,restore_attempt=$3 WHERE intent_id=$1',
          [intentId, command.id, attempt],
        );
      await c.query(
        `INSERT INTO driver_charge_intent_events(intent_id,actor_id,event,note)
        VALUES($1,$2,$3,$4)`,
        [intentId, operatorId, `retry_${kind}`, note],
      );
      return { commandId: Number(command.id), identity: intent.serial_number };
    });
    await this.availabilityCommand(prepared.commandId, prepared.identity);
    return this.startRecovery(operatorId, intentId);
  }

  async approveLateStart(operatorId: number, intentId: number, note: string) {
    if (typeof note !== 'string' || !note.trim() || note.length > 500)
      throw new ChargingError('recovery_evidence_required');
    this.validateIds(operatorId, intentId);
    await chargeTransaction(this.db, async (c) => {
      // WP3/T72: match settlement's session-before-intent order when approving a late effect.
      await c.query(
        `SELECT s.id FROM sessions s JOIN driver_charge_intents i ON i.session_id=s.id
        WHERE i.id=$1 FOR UPDATE OF s`,
        [intentId],
      );
      const i = await this.recoveryIntent(c, operatorId, intentId);
      if (!i.billing_review_required) return;
      await c.query(
        'UPDATE driver_charge_intents SET billing_review_required=false,version=version+1,updated_at=now() WHERE id=$1',
        [intentId],
      );
      await c.query(
        `INSERT INTO driver_charge_intent_events(intent_id,actor_id,event,note)
        VALUES($1,$2,'late_start_billing_approved',$3)`,
        [intentId, operatorId, note.trim()],
      );
      await c.query(
        "UPDATE charge_settlement_jobs SET next_attempt_at=now(),updated_at=now() WHERE session_id=$1 AND state='pending'",
        [i.session_id],
      );
    });
  }

  private validateIds(...ids: number[]) {
    if (!ids.every((id) => Number.isSafeInteger(id) && id > 0))
      throw new ChargingError('invalid_input');
  }

  private async recoveryIntent(c: PoolClient, operatorId: number, intentId: number) {
    this.validateIds(operatorId, intentId);
    const row = (
      await c.query(
        `SELECT i.*,cp.serial_number,cp.id AS charge_point_id,c.connector_no
      FROM driver_charge_intents i JOIN connectors c ON c.id=i.connector_id
      JOIN charge_points cp ON cp.id=c.charge_point_id JOIN sites st ON st.id=cp.site_id
      JOIN operator_staff staff ON staff.operator_id=st.operator_id AND staff.user_id=st.operator_user_id
      JOIN users u ON u.id=staff.user_id AND u.role='operator_staff' AND u.account_status='active'
      JOIN operators o ON o.id=st.operator_id AND o.status='active'
      WHERE i.id=$1 AND u.id=$2 FOR UPDATE OF i FOR SHARE OF st`,
        [intentId, operatorId],
      )
    ).rows[0];
    if (!row) throw new ChargingError('not_found');
    return row;
  }

  private async availabilityCommand(commandId: number, identity: string) {
    await dispatchChangeAvailability(
      this.db,
      commandId,
      this.registry.get(identity)?.client,
      this.requirePolicy().commandTimeoutMs,
    );
  }

  async stop(driverId: number, key: string, sessionId: number) {
    if (typeof key === 'string' && key.startsWith('limit:'))
      throw new ChargingError('reserved_idempotency_key');
    return this.stopCommand(driverId, key, sessionId, false);
  }

  private async stopCommand(driverId: number, key: string, sessionId: number, automatic: boolean) {
    this.validateIds(driverId, sessionId);
    this.validateKey(key);
    this.requirePolicy();
    const prepared = await chargeTransaction(this.db, async (c) => {
      if (!automatic) await this.driver(c, driverId);
      const session = (
        await c.query<{
          id: string;
          status: string;
          transaction_no: number;
          origin: string;
          received_stopped_at: Date | null;
          meter_stop_wh: string | null;
          serial_number: string;
          charge_point_id: string;
          connector_no: number;
          current_epoch: number;
          is_online: boolean;
        }>(
          `
        SELECT s.*,cp.serial_number,cp.current_epoch,cp.is_online FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
        JOIN driver_charge_intents i ON i.session_id=s.id AND i.driver_id=s.driver_id
        WHERE s.id=$1 AND s.driver_id=$2 FOR UPDATE OF s`,
          [sessionId, driverId],
        )
      ).rows[0];
      if (!session) throw new ChargingError('not_found');
      const connection = this.registry.get(session.serial_number);
      if (automatic && !(await this.cutoffReached(c, sessionId)))
        throw new ChargingError('session_not_stoppable');
      const prior = (
        await c.query<{ id: string; command_id: string; session_id: string; state: string }>(
          `
        SELECT * FROM driver_stop_intents WHERE driver_id=$1 AND
          (($3::boolean AND session_id=$4) OR (NOT $3::boolean AND idempotency_key=$2))
          ORDER BY id DESC LIMIT 1`,
          [driverId, key, automatic, sessionId],
        )
      ).rows[0];
      if (prior) {
        if (Number(prior.session_id) !== sessionId) throw new ChargingError('idempotency_conflict');
        if (!automatic || prior.state !== 'rejected')
          return { commandId: Number(prior.command_id), dispatch: false, session };
        const eligible = (
          await c.query(
            `SELECT 1 FROM remote_commands r
          JOIN driver_stop_attempts a ON a.command_id=r.id
          JOIN sessions s ON s.id=$2 JOIN charge_points cp ON cp.id=s.charge_point_id
          WHERE r.id=$1 AND r.status='rejected' AND cp.is_online
          AND (s.billing_mode='timed' AND now()>=r.responded_at+least(30,power(2,least(a.attempt_no-1,5))) * interval '1 second'
          OR EXISTS(SELECT 1 FROM meter_values m WHERE m.session_id=s.id AND NOT m.replayed
            AND m.epoch=cp.current_epoch AND m.received_at>=cp.online_changed_at
            AND m.cp_timestamp>=cp.online_changed_at AND m.cp_timestamp<=now()
            AND m.measurand='Energy.Active.Import.Register' AND m.phase IS NULL
            AND (m.unit IN ('Wh','kWh') OR m.unit IS NULL)
            AND m.received_at>r.responded_at+least(30,power(2,least(a.attempt_no-1,5))) * interval '1 second'
            AND m.received_at<=now() AND m.received_at>=now()-($3::bigint*interval '1 millisecond')))`,
            [prior.command_id, sessionId, this.requirePolicy().stationStaleAfterMs],
          )
        ).rowCount;
        if (!eligible) return { commandId: Number(prior.command_id), dispatch: false, session };
      }
      if (
        session.origin !== 'app_qr' ||
        session.received_stopped_at !== null ||
        session.meter_stop_wh !== null ||
        !['active', 'paused', 'orphaned'].includes(session.status)
      )
        throw new ChargingError('session_not_stoppable');
      if (
        automatic &&
        (!session.is_online || !connection || connection.epoch !== session.current_epoch)
      )
        throw new ChargingError('session_not_stoppable');
      if (
        (
          await c.query(
            "SELECT 1 FROM driver_stop_intents WHERE session_id=$1 AND state<>'rejected'",
            [sessionId],
          )
        ).rowCount
      )
        throw new ChargingError('stop_pending_or_unknown');
      const command = (
        await c.query<{ id: string }>(
          `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,requested_by,idempotency_key,sent_at)
        VALUES($1,$2,'RemoteStopTransaction',$3,'sent',$4,$5,now()) RETURNING id`,
          [
            session.charge_point_id,
            session.connector_no,
            JSON.stringify({ transactionId: session.transaction_no }),
            automatic ? null : driverId,
            prior
              ? `wp3:stop-attempt:${prior.id}:${prior.command_id}`
              : `wp3:stop:${driverId}:${key}`,
          ],
        )
      ).rows[0]!;
      const intent =
        prior ??
        (
          await c.query<{ id: string }>(
            `INSERT INTO driver_stop_intents(driver_id,session_id,idempotency_key,command_id,state)
         VALUES($1,$2,$3,$4,'sent') RETURNING id`,
            [driverId, sessionId, key, command.id],
          )
        ).rows[0]!;
      if (prior)
        await c.query(
          "UPDATE driver_stop_intents SET command_id=$2,state='sent',updated_at=now() WHERE id=$1",
          [prior.id, command.id],
        );
      await c.query(
        `INSERT INTO driver_stop_attempts(command_id,intent_id,attempt_no,kind,previous_command_id,connection_epoch)
        SELECT $1,$2,coalesce(max(attempt_no),0)+1,$3,$4,$5 FROM driver_stop_attempts WHERE intent_id=$2`,
        [
          command.id,
          intent.id,
          prior ? 'auto_retry' : 'initial',
          prior?.command_id ?? null,
          connection?.epoch ?? null,
        ],
      );
      if (session.status !== 'orphaned') {
        const next = new SessionStateMachine().apply(
          session.status as SessionStatus,
          'STOP_REQUESTED',
        );
        await c.query('UPDATE sessions SET status=$2,updated_at=now() WHERE id=$1', [
          sessionId,
          next,
        ]);
        await c.query(
          `INSERT INTO session_status_history(session_id,from_status,to_status,event,actor)
          VALUES($1,$2,'stopping','STOP_REQUESTED',$3)`,
          [sessionId, session.status, automatic ? 'system' : String(driverId)],
        );
      }
      return { commandId: Number(command.id), dispatch: true, session };
    });
    if (prepared.dispatch)
      await this.dispatch(
        prepared.commandId,
        prepared.session.serial_number,
        'RemoteStopTransaction',
        { transactionId: prepared.session.transaction_no },
        prepared.session.current_epoch,
      );
    return this.commandSnapshot(driverId, prepared.commandId);
  }

  // BE-17: RemoteStop timeout để intent 'unknown' + phiên 'stopping'. Quét theo DB (sống qua restart):
  // gửi lại có giới hạn bằng attempt kind 'auto_retry' trên cùng intent; hết lượt thì đánh dấu
  // remote_commands.error='stop_retry_exhausted' + log để vận hành dùng operator_recovery. Không đổi STM-1.
  // RemoteStopTransaction lên giao dịch đã dừng thì trụ trả Rejected (không tác dụng phụ) nên gửi lại an toàn.
  async retryUnknownStops(): Promise<number> {
    const policy = this.requirePolicy();
    const max = policy.remoteStopRetryMax ?? 3;
    const intervalMs = policy.remoteStopRetryIntervalMs ?? 30000;
    // Một điều kiện dùng cho cả lúc chọn ứng viên lẫn lúc kiểm lại dưới khoá phiên.
    const due = `i.state='unknown' AND r.status='timeout' AND r.error='outcome_unknown'
      AND s.status='stopping' AND s.received_stopped_at IS NULL`;
    const retriesSql = `(SELECT count(*) FROM driver_stop_attempts a2 JOIN remote_commands p
      ON p.id=a2.previous_command_id WHERE a2.intent_id=i.id AND a2.kind='auto_retry' AND p.status='timeout')`;
    const candidates = (
      await this.db.$client.query<{ intent_id: string; command_id: string }>(
        `SELECT i.id AS intent_id,i.command_id FROM driver_stop_intents i
         JOIN remote_commands r ON r.id=i.command_id JOIN sessions s ON s.id=i.session_id
         WHERE ${due} AND (${retriesSql}>=$1 OR r.updated_at<=now()-($2::bigint*interval '1 millisecond'))
         ORDER BY r.updated_at LIMIT 20`,
        [max, intervalMs],
      )
    ).rows;
    let sent = 0;
    for (const candidate of candidates) {
      const prepared = await chargeTransaction(this.db, async (c) => {
        await c.query(
          `SELECT s.id FROM sessions s JOIN driver_stop_intents i ON i.session_id=s.id
           WHERE i.id=$1 FOR UPDATE OF s`,
          [candidate.intent_id],
        );
        const row = (
          await c.query<{
            session_id: string;
            serial_number: string;
            transaction_no: number;
            charge_point_id: string;
            connector_no: number;
            current_epoch: number;
            is_online: boolean;
            retries: string;
            fresh: boolean;
          }>(
            `SELECT i.session_id,cp.serial_number,s.transaction_no,s.charge_point_id,s.connector_no,
               cp.current_epoch,cp.is_online,${retriesSql} AS retries,
               r.updated_at>now()-($3::bigint*interval '1 millisecond') AS fresh
             FROM driver_stop_intents i JOIN remote_commands r ON r.id=i.command_id
             JOIN sessions s ON s.id=i.session_id JOIN charge_points cp ON cp.id=s.charge_point_id
             WHERE i.id=$1 AND i.command_id=$2 AND ${due}`,
            [candidate.intent_id, candidate.command_id, intervalMs],
          )
        ).rows[0];
        if (!row) return null; // đã bị lượt quét khác, operator hoặc StopTransaction xử lý
        if (Number(row.retries) >= max) {
          await c.query(
            "UPDATE remote_commands SET error='stop_retry_exhausted',updated_at=now() WHERE id=$1 AND error='outcome_unknown'",
            [candidate.command_id],
          );
          this.logger.error(
            JSON.stringify({
              event: 'remote_stop_retry_exhausted',
              sessionId: Number(row.session_id),
              intentId: Number(candidate.intent_id),
              commandId: Number(candidate.command_id),
              retries: Number(row.retries),
            }),
          );
          return null;
        }
        if (row.fresh) return null;
        const conn = this.registry.get(row.serial_number);
        if (!row.is_online || !conn || conn.epoch !== row.current_epoch) return null;
        const command = (
          await c.query<{ id: string }>(
            `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,requested_by,idempotency_key,sent_at)
             VALUES($1,$2,'RemoteStopTransaction',$3,'sent',NULL,$4,now()) RETURNING id`,
            [
              row.charge_point_id,
              row.connector_no,
              JSON.stringify({ transactionId: row.transaction_no }),
              `wp3:stop-attempt:${candidate.intent_id}:${candidate.command_id}`,
            ],
          )
        ).rows[0]!;
        await c.query(
          `INSERT INTO driver_stop_attempts(command_id,intent_id,attempt_no,kind,previous_command_id,connection_epoch)
           SELECT $1,$2,coalesce(max(attempt_no),0)+1,'auto_retry',$3,$4 FROM driver_stop_attempts WHERE intent_id=$2`,
          [command.id, candidate.intent_id, candidate.command_id, conn.epoch],
        );
        await c.query(
          "UPDATE driver_stop_intents SET command_id=$2,state='sent',updated_at=now() WHERE id=$1",
          [candidate.intent_id, command.id],
        );
        return {
          commandId: Number(command.id),
          identity: row.serial_number,
          transactionNo: row.transaction_no,
          epoch: conn.epoch,
        };
      });
      if (!prepared) continue;
      sent++;
      await this.dispatch(
        prepared.commandId,
        prepared.identity,
        'RemoteStopTransaction',
        { transactionId: prepared.transactionNo },
        prepared.epoch,
      );
    }
    return sent;
  }

  /**
   * BE-18 / STM-1 #4 START_TIMEOUT. `pending` = intent `accepted` chưa có session (xem recordDispatch):
   * quá `timeoutS` giây kể từ lúc trụ trả Accepted (`remote_commands.responded_at`) mà chưa có
   * StartTransaction thì `pending --START_TIMEOUT--> failed`: nhả connector + hoàn giữ chỗ
   * `reserved_vnd` giống nhánh `rejected` của recordDispatch, state `released` (không phải
   * `rejected` vì trụ không từ chối), `rejection_reason='start_timeout'` để app thấy kết quả.
   * Chỉ `accepted`: intent `sent`/`unknown` chưa chứng minh được trụ không chạy nên KHÔNG tự nhả
   * (cần operator fence — beginStartRecovery). StartTransaction đến muộn vẫn được nhận và gắn cờ
   * billing_review_required nhờ connector_released_at (nhánh late_start trong onStartTransaction).
   * Quét theo DB nên sống qua restart; khoá intent + kiểm lại điều kiện nên không nhả hai lần
   * và không tranh với StartTransaction đang tới.
   */
  async expireStaleStarts(timeoutS: number, limit = 50): Promise<number> {
    if (!Number.isFinite(timeoutS) || timeoutS <= 0) throw new Error('invalid_start_timeout');
    const due = `i.state='accepted' AND i.session_id IS NULL AND i.connector_released_at IS NULL
      AND r.action='RemoteStartTransaction' AND r.status='accepted' AND r.responded_at IS NOT NULL
      AND r.responded_at<=now()-($1::float8*interval '1 second')`;
    const candidates = (
      await this.db.$client.query<{ id: string }>(
        `SELECT i.id FROM driver_charge_intents i JOIN remote_commands r ON r.id=i.command_id
         WHERE ${due} ORDER BY r.responded_at,i.id LIMIT $2`,
        [timeoutS, limit],
      )
    ).rows;
    let expired = 0;
    for (const candidate of candidates) {
      const done = await chargeTransaction(this.db, async (c) => {
        const row = (
          await c.query<{ id: string }>(
            `SELECT i.id FROM driver_charge_intents i JOIN remote_commands r ON r.id=i.command_id
             WHERE i.id=$2 AND ${due} FOR UPDATE OF i`,
            [timeoutS, candidate.id],
          )
        ).rows[0];
        if (!row) return false; // StartTransaction, operator hoặc lượt quét khác đã xử lý
        const stm = new SessionStateMachine();
        const failed = stm.apply(stm.apply(null, 'REMOTE_START_ACCEPTED'), 'START_TIMEOUT');
        await c.query(
          `UPDATE driver_charge_intents SET state='released',reserved_vnd=0,rejection_reason='start_timeout',
           connector_released_at=coalesce(connector_released_at,now()),version=version+1,updated_at=now()
           WHERE id=$1`,
          [candidate.id],
        );
        await c.query(
          `INSERT INTO driver_charge_intent_events(intent_id,event,note) VALUES($1,'START_TIMEOUT',$2)`,
          [candidate.id, `stm1 #4 pending→${failed}; no StartTransaction within ${timeoutS}s`],
        );
        return true;
      });
      if (done) {
        expired++;
        this.logger.warn(
          JSON.stringify({
            event: 'remote_start_timeout',
            intentId: Number(candidate.id),
            timeoutS,
          }),
        );
      }
    }
    return expired;
  }

  // WP3/T72: recovery adds an audited attempt to the same stop intent, never a fresh business key.
  async recoverStop(
    operatorId: number,
    sessionId: number,
    previousCommandId: number,
    note: string,
  ) {
    this.validateIds(operatorId, sessionId, previousCommandId);
    if (typeof note !== 'string' || !note.trim() || note.length > 500)
      throw new ChargingError('recovery_evidence_required');
    const policy = this.requirePolicy();
    const prepared = await chargeTransaction(this.db, async (c) => {
      const session = (
        await c.query(
          `SELECT s.*,cp.serial_number,cp.current_epoch FROM sessions s
        JOIN charge_points cp ON cp.id=s.charge_point_id WHERE s.id=$1 FOR UPDATE OF s`,
          [sessionId],
        )
      ).rows[0];
      if (
        !session ||
        !(
          await c.query(
            `SELECT 1 FROM operator_staff st
        JOIN users u ON u.id=st.user_id AND u.role='operator_staff' AND u.account_status='active'
        JOIN operators o ON o.id=st.operator_id AND o.status='active'
        JOIN sites site ON site.operator_id=o.id JOIN charge_points cp ON cp.site_id=site.id
        WHERE st.user_id=$1 AND cp.id=$2`,
            [operatorId, session.charge_point_id],
          )
        ).rowCount
      )
        throw new ChargingError('forbidden');
      const original = (
        await c.query(
          `SELECT i.*,a.command_id AS original_command_id FROM driver_stop_attempts a
        JOIN driver_stop_intents i ON i.id=a.intent_id WHERE a.command_id=$1 AND i.session_id=$2`,
          [previousCommandId, sessionId],
        )
      ).rows[0];
      if (!original) throw new ChargingError('not_found');
      const duplicate = (
        await c.query(
          `SELECT command_id FROM driver_stop_attempts
        WHERE intent_id=$1 AND previous_command_id=$2`,
          [original.id, previousCommandId],
        )
      ).rows[0];
      if (duplicate)
        return {
          commandId: Number(duplicate.command_id),
          driverId: Number(original.driver_id),
          identity: session.serial_number,
          transactionNo: session.transaction_no,
          epoch: session.current_epoch,
          dispatch: false,
        };
      if (
        session.received_stopped_at ||
        !['active', 'paused', 'stopping', 'orphaned'].includes(session.status)
      )
        throw new ChargingError('stop_effect_observed_or_not_recoverable');
      if (
        Number(original.command_id) !== previousCommandId ||
        !['sent', 'unknown', 'accepted'].includes(original.state)
      )
        throw new ChargingError('stop_attempt_not_current');
      const conn = this.registry.get(session.serial_number);
      if (!conn || conn.epoch !== session.current_epoch)
        throw new ChargingError('recovery_waiting_for_connection');
      const evidence = (
        await c.query(
          `SELECT m.id,m.received_at FROM remote_commands r
        JOIN sessions s ON s.id=$2 JOIN charge_points cp ON cp.id=s.charge_point_id
        JOIN sites st ON st.id=cp.site_id
        JOIN connectors cn ON cn.id=s.connector_id JOIN meter_values m ON m.session_id=s.id
        WHERE r.id=$1 AND (r.status IN ('sent','timeout','accepted') OR
          (r.status='rejected' AND EXISTS(SELECT 1 FROM driver_stop_attempts a
            WHERE a.command_id=r.id AND a.kind='operator_recovery')))
        AND cp.is_online AND cp.current_epoch=$3 AND ${visibleChargePoint}
        AND cp.last_message_at BETWEEN now()-($4::bigint*interval '1 millisecond') AND now()
        AND cn.status IN ('Charging','SuspendedEV','SuspendedEVSE')
        AND cn.status_changed_at BETWEEN cp.online_changed_at AND now()
        AND cn.status_changed_at>=now()-($4::bigint*interval '1 millisecond')
        AND m.epoch=$3 AND NOT m.replayed AND m.phase IS NULL
        AND m.measurand='Energy.Active.Import.Register' AND (m.unit IN ('Wh','kWh') OR m.unit IS NULL)
        AND (CASE WHEN m.unit='kWh' THEN m.value*1000 ELSE m.value END)>=s.meter_start_wh
        AND m.received_at>greatest(r.sent_at+($5::bigint*interval '1 millisecond'),r.responded_at)
        AND m.received_at BETWEEN cp.online_changed_at AND now()
        AND m.received_at>=now()-($4::bigint*interval '1 millisecond')
        AND m.cp_timestamp BETWEEN cp.online_changed_at AND now() AND m.cp_timestamp>r.sent_at
        AND NOT EXISTS(SELECT 1 FROM sessions other WHERE other.connector_id=s.connector_id
          AND other.id<>s.id AND other.received_stopped_at IS NULL
          AND other.status IN ('pending','active','paused','stopping','orphaned'))
        ORDER BY m.received_at DESC,m.id DESC LIMIT 1`,
          [
            previousCommandId,
            sessionId,
            conn.epoch,
            policy.stationStaleAfterMs,
            policy.commandTimeoutMs,
          ],
        )
      ).rows[0];
      if (!evidence) throw new ChargingError('recovery_evidence_incomplete');
      const command = (
        await c.query(
          `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,
        status,requested_by,idempotency_key,sent_at) VALUES($1,$2,'RemoteStopTransaction',$3,'sent',$4,$5,now()) RETURNING id`,
          [
            session.charge_point_id,
            session.connector_no,
            JSON.stringify({ transactionId: session.transaction_no }),
            operatorId,
            `wp3:stop-recovery:${original.id}:${previousCommandId}`,
          ],
        )
      ).rows[0]!;
      await c.query(
        `INSERT INTO driver_stop_attempts(command_id,intent_id,attempt_no,kind,previous_command_id,
        connection_epoch,evidence_meter_id,evidence_received_at,operator_user_id,note)
        SELECT $1,$2,max(attempt_no)+1,'operator_recovery',$3,$4,$5,$6,$7,$8
        FROM driver_stop_attempts WHERE intent_id=$2`,
        [
          command.id,
          original.id,
          previousCommandId,
          conn.epoch,
          evidence.id,
          evidence.received_at,
          operatorId,
          note.trim(),
        ],
      );
      await c.query(
        "UPDATE driver_stop_intents SET command_id=$2,state='sent',updated_at=now() WHERE id=$1",
        [original.id, command.id],
      );
      if (['active', 'paused'].includes(session.status)) {
        const next = new SessionStateMachine().apply(
          session.status as SessionStatus,
          'STOP_REQUESTED',
        );
        await c.query('UPDATE sessions SET status=$2,updated_at=now() WHERE id=$1', [
          sessionId,
          next,
        ]);
        await c.query(
          `INSERT INTO session_status_history(session_id,from_status,to_status,event,actor)
          VALUES($1,$2,$3,'STOP_REQUESTED',$4)`,
          [sessionId, session.status, next, String(operatorId)],
        );
      }
      return {
        commandId: Number(command.id),
        driverId: Number(original.driver_id),
        identity: session.serial_number,
        transactionNo: session.transaction_no,
        epoch: conn.epoch,
        dispatch: true,
      };
    });
    if (prepared.dispatch)
      await this.dispatch(
        prepared.commandId,
        prepared.identity,
        'RemoteStopTransaction',
        { transactionId: prepared.transactionNo },
        prepared.epoch,
      );
    return this.commandSnapshot(prepared.driverId, prepared.commandId);
  }

  // WP3/T72: only this trusted ingress hook can request an account-independent system cutoff.
  async onMeter(transactionNo: number): Promise<void> {
    if (!this.policy || !Number.isSafeInteger(transactionNo) || transactionNo < 1) return;
    await this.rfidProtection?.onSession(transactionNo);
    const row = (
      await this.db.$client.query<{ id: string; driver_id: string }>(
        `SELECT s.id,s.driver_id FROM sessions s WHERE s.transaction_no=$1 AND s.driver_id IS NOT NULL
       AND s.status IN ('active','paused')
       AND EXISTS(SELECT 1 FROM driver_charge_intents i WHERE i.session_id=s.id AND i.driver_id=s.driver_id)`,
        [transactionNo],
      )
    ).rows[0];
    if (!row) return;
    await this.automaticStop(Number(row.driver_id), Number(row.id));
  }

  async sweepRfidStops(): Promise<number> {
    return this.rfidProtection?.sweep() ?? 0;
  }

  // WP3/T72: a heartbeat cannot promote an Available snapshot from an older connection.
  private async availableInConnection(
    c: PoolClient,
    connectorId: number,
    epoch: number,
  ): Promise<boolean> {
    return Boolean(
      (
        await c.query(
          `SELECT 1 FROM connectors c
      JOIN charge_points cp ON cp.id=c.charge_point_id
      JOIN sites st ON st.id=cp.site_id
      WHERE c.id=$1 AND cp.current_epoch=$2 AND cp.is_online AND ${availableConnector}
        AND cp.online_changed_at IS NOT NULL AND cp.online_changed_at<=now()
        AND ${freshConnectorStatus('$3')} AND c.status='Available'
        AND EXISTS(SELECT 1 FROM connector_status_events e JOIN ocpp_message_log l
          ON l.charge_point_id=e.charge_point_id AND l.received_at=e.received_at
          WHERE e.connector_id=c.id AND e.status='Available' AND e.received_at=c.status_changed_at
            AND (e.cp_timestamp IS NULL OR e.cp_timestamp BETWEEN cp.online_changed_at AND e.received_at)
            AND l.epoch=$2 AND l.direction='in' AND l.message_type=2 AND l.action='StatusNotification'
            AND l.replayed IS NOT TRUE AND l.raw->3->>'connectorId'=c.connector_no::text
            AND l.raw->3->>'status'='Available')`,
          [connectorId, epoch, this.requirePolicy().stationStaleAfterMs],
        )
      ).rowCount,
    );
  }

  private async cutoffReached(c: PoolClient, sessionId: number): Promise<boolean> {
    const row = (
      await c.query<{
        billing_mode: ChargeMode;
        limit_value: string | null;
        elapsed_ms: string;
        available: string;
        price: string | null;
        serial_number: string;
        current_epoch: number;
      }>(
        `SELECT s.billing_mode,s.limit_value,
        floor(extract(epoch FROM (now()-s.received_started_at))*1000)::text AS elapsed_ms,
        cp.serial_number,cp.current_epoch,
        ${availableCreditSql('s.driver_id', 'a.balance_vnd', 's.id', 'i.id')} AS available,
        (SELECT max(price_per_kwh_vnd) FROM tariff_periods t WHERE t.operator_id=st.operator_id
          AND ${tariffScope('st.id')}) AS price
       FROM sessions s JOIN driver_charge_intents i ON i.session_id=s.id AND i.driver_id=s.driver_id
       JOIN credit_accounts a ON a.driver_id=s.driver_id JOIN charge_points cp ON cp.id=s.charge_point_id
       JOIN sites st ON st.id=cp.site_id
       WHERE s.id=$1 AND s.status IN ('active','paused') AND s.received_stopped_at IS NULL
         AND s.origin='app_qr' AND s.payment_mode='csms_billed' AND s.billing_mode=i.mode
         AND cp.is_online AND cp.last_message_at<=now()
         AND extract(epoch FROM (now()-cp.last_message_at))*1000<=$2::numeric`,
        [sessionId, this.requirePolicy().stationStaleAfterMs],
      )
    ).rows[0];
    if (!row || this.registry.get(row.serial_number)?.epoch !== row.current_epoch) return false;
    if (
      (
        await c.query(
          "SELECT 1 FROM session_status_history WHERE session_id=$1 AND event='UNDERFUNDED_LATE_START'",
          [sessionId],
        )
      ).rowCount
    )
      return true;
    // WP3: the balance itself can prove credit exhaustion without inventing missing energy.
    if (BigInt(row.available) <= BigInt(this.requirePolicy().cutoffReserveVnd)) return true;
    // WP3: elapsed CSMS time includes pauses; BigInt avoids duration and interval overflow.
    if (
      row.billing_mode === 'timed' &&
      row.limit_value !== null &&
      BigInt(row.elapsed_ms) >= BigInt(row.limit_value) * 60000n
    )
      return true;
    const meter = await this.settlement.meteredProgress(
      c,
      sessionId,
      this.requirePolicy().stationStaleAfterMs,
    );
    if (!meter) return false;
    if (
      row.billing_mode === 'energy_kwh' &&
      row.limit_value !== null &&
      meter.consumedMilliWh >= BigInt(row.limit_value) * 1000n
    )
      return true;
    if (
      row.billing_mode === 'amount_vnd' &&
      row.limit_value !== null &&
      meter.estimateVnd !== null &&
      BigInt(meter.estimateVnd) >= BigInt(row.limit_value)
    )
      return true;
    // WP3: only credit protection uses the conservative maximum-tariff estimate (BR-P19).
    return (
      row.price !== null &&
      BigInt(row.available) * 1000000n - meter.consumedMilliWh * BigInt(row.price) <=
        BigInt(this.requirePolicy().cutoffReserveVnd) * 1000000n
    );
  }

  // WP3: persisted sessions drive this sweep after restart and without new meter frames.
  async sweepDueModes(): Promise<number> {
    const rows = (
      await this.db.$client.query<{ id: string; driver_id: string }>(
        `SELECT s.id,s.driver_id FROM sessions s JOIN driver_charge_intents i ON i.session_id=s.id
       JOIN charge_points cp ON cp.id=s.charge_point_id
       WHERE s.status IN ('active','paused') AND s.received_stopped_at IS NULL
         AND s.billing_mode='timed' AND s.driver_id=i.driver_id
         AND cp.is_online AND cp.last_message_at<=now()
         AND extract(epoch FROM (now()-cp.last_message_at))*1000<=$1::numeric
         AND extract(epoch FROM (now()-s.received_started_at))*1000>=s.limit_value::numeric*60000
       ORDER BY s.received_started_at,s.id LIMIT 50`,
        [this.requirePolicy().stationStaleAfterMs],
      )
    ).rows;
    for (const row of rows) await this.automaticStop(Number(row.driver_id), Number(row.id));
    return rows.length;
  }

  private async automaticStop(driverId: number, sessionId: number): Promise<void> {
    try {
      await this.stopCommand(driverId, `limit:${sessionId}`, sessionId, true);
    } catch (error) {
      if (!(
        error instanceof ChargingError &&
        ['stop_pending_or_unknown', 'session_not_stoppable'].includes(error.code)
      ))
        throw error;
    }
  }

  async onStopped(transactionNo: number): Promise<void> {
    await chargeTransaction(this.db, async (c) => {
      const row = (
        await c.query<{ id: string }>(
          'SELECT id FROM sessions WHERE transaction_no=$1 AND received_stopped_at IS NOT NULL FOR UPDATE',
          [transactionNo],
        )
      ).rows[0];
      if (!row) return;
      await c.query(
        "UPDATE rfid_stop_jobs SET state='completed',updated_at=now() WHERE session_id=$1 AND state<>'completed'",
        [row.id],
      );
      await c.query(
        "UPDATE driver_stop_intents SET state='effect',updated_at=now() WHERE session_id=$1 AND state NOT IN ('effect','rejected')",
        [row.id],
      );
    });
    const row = (
      await this.db.$client.query<{ id: string }>(
        'SELECT id FROM sessions WHERE transaction_no=$1 AND received_stopped_at IS NOT NULL',
        [transactionNo],
      )
    ).rows[0];
    if (row) await this.settlement.settle(Number(row.id));
  }

  async statement(driverId: number, sessionId: number) {
    this.validateIds(driverId, sessionId);
    return chargeTransaction(this.db, async (c) => {
      await this.driver(c, driverId);
      const row = (
        await c.query(
          `SELECT st.* FROM charging_statements st WHERE session_id=$1 AND driver_id=$2`,
          [sessionId, driverId],
        )
      ).rows[0];
      if (!row) throw new ChargingError('not_found');
      // T221: phân rã khung giờ đọc từ dữ liệu đã chốt lúc quyết toán, cùng transaction.
      return {
        ...row,
        ...(await loadStatementDetail(c, sessionId)),
        breakdown: await loadSessionBreakdown(c, sessionId),
        // T253 phần C: phí chiếm chỗ, cùng transaction (cùng ảnh chụp với tiền điện).
        idle_fee: await loadIdleFeeStatement(c, sessionId),
      };
    });
  }

  async findStations(
    driverId: number | string,
    vehicleId: number | string,
    input: StationSearchInput = {},
    estimateRoads?: EstimateStationRoads,
  ) {
    this.validateDiscoveryIds(driverId, vehicleId);
    const policy = this.requirePolicy();
    const result = await chargeTransaction(this.db, async (c) => {
      // Keep ranked prices and displayed schedules on one snapshot during tariff edits.
      if (input?.sort === 'price')
        await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await this.driver(c, driverId);
      return searchStations(
        c,
        driverId,
        vehicleId,
        input,
        policy.stationStaleAfterMs,
        policy.stationOfflineAfterMs ?? 900000,
        this.config?.smartSearch,
        Boolean(estimateRoads),
      );
    });
    return estimateRoads ? rankStationResults(result, estimateRoads) : result;
  }

  // WP3/T72: QR resolves an exact canonical connector independently of search pagination.
  async resolveConnector(
    driverId: number | string,
    vehicleId: number | string,
    displayCode: string,
    connectorNo: number,
  ) {
    this.validateDiscoveryIds(driverId, vehicleId);
    if (
      typeof displayCode !== 'string' ||
      !displayCode ||
      displayCode.length > 100 ||
      !isConnectorNo(connectorNo)
    )
      throw new ChargingError('invalid_connector_reference');
    return chargeTransaction(this.db, async (c) => {
      await this.driver(c, driverId);
      const row = (
        await c.query(
          `SELECT c.id AS connector_id,c.connector_no,c.status,cp.display_code,
        c.max_power_kw::float8 AS charger_kw,cp.rated_power_kw::float8 AS rated_kw,vmct.max_kw::float8 AS vehicle_kw,
        (NOT (${operativeConnector})) AS suspended,
        ${CHARGER_MODEL_COLUMNS},
        cp.serial_number,cp.lifecycle,cp.is_online,cp.online_changed_at,cp.last_message_at,st.site_name,
        st.id::text AS tariff_site_id,
        EXISTS(SELECT 1 FROM fault_reports r JOIN fault_events f ON f.id=r.fault_event_id
          WHERE r.connector_id=c.id AND r.cleared_at IS NULL AND f.status<>'resolved') AS reported_issue
        FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
        JOIN sites st ON st.id=cp.site_id JOIN operators o ON o.id=st.operator_id AND o.status='active'
        JOIN vehicles v ON v.id=$1 AND v.driver_id=$2 AND v.removed_at IS NULL
        JOIN vehicle_model_connector_types vmct ON ${matchingVehicleConnector('v.vehicle_model_id')}
        LEFT JOIN charge_point_models pm ON pm.id=cp.model_id
        WHERE ${visibleChargePoint} AND cp.display_code=$3 AND c.connector_no=$4`,
          [vehicleId, driverId, displayCode, connectorNo],
        )
      ).rows[0];
      if (!row) throw new ChargingError('not_found');
      const {
        tariff_site_id: siteId,
        charger_kw: chargerKw,
        rated_kw: ratedKw,
        vehicle_kw: vehicleKw,
        model_code: modelCode,
        model_vendor: modelVendor,
        model_series: modelSeries,
        model_min_voltage_v: minV,
        model_max_voltage_v: maxV,
        model_max_current_a: maxA,
        ...connector
      } = row;
      // BE-50: biểu giá hôm nay của Operator sở hữu trụ, để sheet Start hiện giá trước khi bấm.
      const tariff = (await driverTariffPreviews(c, [String(siteId)])).get(String(siteId));
      // QA-17: thông số trụ + công suất thực tế với xe đang chọn.
      const chargerModel =
        modelCode === null
          ? null
          : {
              code: modelCode,
              vendor: modelVendor,
              series: modelSeries,
              min_voltage_v: minV,
              max_voltage_v: maxV,
              max_current_a: maxA,
            };
      return {
        ...connector,
        tariff: tariff ?? null,
        charger_model: chargerModel,
        vehicle_fit: vehicleFit(chargerKw ?? ratedKw, vehicleKw),
      };
    });
  }

  async connectorTimeLeft(driverId: number, connectorId: number) {
    this.validateIds(driverId, connectorId);
    return chargeTransaction(this.db, async (c) => {
      await this.driver(c, driverId);
      return readTimeLeft(
        c,
        String(connectorId),
        this.settlement,
        this.requirePolicy().stationStaleAfterMs,
      );
    });
  }

  // BE-22: mọi origin của tài xế; phiên ngoài app có reserved_vnd null.
  // Giá cao nhất hiện hành của operator giữ cận trên BR-P18 (hợp đồng §5).
  // T253 phần D: `now` chỉ cho `idle` / `notices` (test truyền giờ cố định); HTTP dùng giờ hiện tại.
  async progress(driverId: number, sessionId: number, now: Date = new Date()) {
    this.validateIds(driverId, sessionId);
    return chargeTransaction(this.db, async (c) => {
      await this.driver(c, driverId);
      const row = (
        await c.query(
          `SELECT s.id,s.connector_id,s.status,s.origin,s.payment_mode,${SESSION_CAPABILITIES_SQL},s.updated_at,s.energy_wh,s.meter_start_wh,s.meter_stop_wh,
        s.billing_mode,s.limit_value,greatest(0,floor(extract(epoch FROM (coalesce(s.received_stopped_at,now())-s.received_started_at))))::bigint AS elapsed_seconds,coalesce(i.billing_review_required,false) AS billing_review_required,j.state AS settlement_state,j.reason AS settlement_reason,j.next_attempt_at AS settlement_retry_at,i.reserved_vnd,cp.lifecycle,cp.is_online,cp.online_changed_at,cp.last_message_at,
        (SELECT max(t.price_per_kwh_vnd) FROM tariff_periods t WHERE t.operator_id=st.operator_id
          AND ${tariffScope('st.id')}) AS price_per_kwh_vnd,
        s.charge_point_id::text AS idle_cp_id,s.connector_no AS idle_connector_no,s.received_started_at AS idle_started_at,
        s.received_stopped_at AS idle_stopped_at,s.delivered_offline AS idle_delivered_offline,s.stop_reason AS idle_stop_reason,
        k.connector_type::text AS idle_connector_type
        FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
        JOIN sites st ON st.id=cp.site_id JOIN connectors k ON k.id=s.connector_id
        LEFT JOIN driver_charge_intents i ON i.session_id=s.id AND i.driver_id=s.driver_id
        LEFT JOIN charge_settlement_jobs j ON j.session_id=s.id
        WHERE s.id=$1 AND s.driver_id=$2`,
          [sessionId, driverId],
        )
      ).rows[0];
      if (!row) throw new ChargingError('not_found');
      const {
        idle_cp_id: idleCpId,
        idle_connector_no: idleConnectorNo,
        idle_started_at: idleStartedAt,
        idle_stopped_at: idleStoppedAt,
        idle_delivered_offline: idleDeliveredOffline,
        idle_stop_reason: idleStopReason,
        idle_connector_type: idleConnectorType,
        ...rest
      } = row;
      const meter = await this.settlement.meteredProgress(
        c,
        sessionId,
        this.requirePolicy().stationStaleAfterMs,
        row.is_online === false,
      );
      const displayedWh = meter ? meter.consumedMilliWh / 1000n : null;
      const consumed =
        row.energy_wh ??
        (displayedWh !== null && displayedWh <= BigInt(Number.MAX_SAFE_INTEGER)
          ? String(displayedWh)
          : null);
      const exactConsumed =
        row.energy_wh !== null ? BigInt(row.energy_wh) * 1000n : (meter?.consumedMilliWh ?? null);
      const upper =
        exactConsumed !== null && row.price_per_kwh_vnd !== null
          ? (exactConsumed * BigInt(row.price_per_kwh_vnd) + 999999n) / 1000000n
          : null;
      // QA-18 / ADR-0022: thông số pin xe trụ DC báo qua DataTransfer + mức phù hợp với súng này.
      const ev = await this.evProgress(c, sessionId);
      // T253 phần D: trạng thái chiếm chỗ + mốc thông báo, cùng đường đọc với vòng quét. Chỉ đọc.
      const idle = await loadIdleProgress(
        c,
        {
          sessionId,
          chargePointId: idleCpId,
          connectorId: String(row.connector_id),
          connectorNo: idleConnectorNo,
          receivedStartedAt: idleStartedAt,
          receivedStoppedAt: idleStoppedAt,
          deliveredOffline: idleDeliveredOffline,
          stopReason: idleStopReason,
          connectorType: idleConnectorType,
        },
        now,
        ev.ev_info?.full_soc ?? null,
      );
      return {
        ...rest,
        ...ev,
        idle: idle.idle,
        notices: idle.notices,
        time_left: await readTimeLeft(
          c,
          String(row.connector_id),
          this.settlement,
          this.requirePolicy().stationStaleAfterMs,
          sessionId,
          meter,
        ),
        consumed_wh: consumed,
        estimated_cost_vnd:
          upper !== null && upper <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(upper) : null,
        telemetry_quality: row.energy_wh !== null ? 'observed' : meter ? 'observed' : 'unknown',
        metered_cost_vnd_min: meter?.bounds?.minVnd ?? null,
        metered_cost_vnd_max: meter?.bounds?.maxVnd ?? null,
        metered_cost_quality: meter?.costQuality ?? 'unknown',
        metered_cost_vnd_estimate: meter?.estimateVnd ?? null,
        metered_cost_clock: meter?.pricingClock ?? null,
      };
    });
  }

  /** QA-18: `ev_info` / `ev_fit` của phiên; null khi trụ chưa (hoặc không) báo thông số pin. */
  private async evProgress(c: PoolClient, sessionId: number) {
    const r = (
      await c.query<{
        ev_max_voltage_v: number;
        ev_max_current_a: number;
        ev_max_power_w: number | null;
        ev_energy_capacity_wh: number | null;
        energy_amount_wh: number | null;
        state_of_charge: number | null;
        full_soc: number | null;
        bulk_soc: number | null;
        received_at: Date;
        gun_kw: number | null;
        min_voltage_v: number | null;
        max_voltage_v: number | null;
        max_current_a: number | null;
        soc_now: number | null;
      }>(
        `SELECT n.ev_max_voltage_v,n.ev_max_current_a,n.ev_max_power_w,n.ev_energy_capacity_wh,n.energy_amount_wh,
           n.state_of_charge,n.full_soc,n.bulk_soc,n.received_at,
           coalesce(c.max_power_kw,cp.rated_power_kw)::float8 AS gun_kw,
           pm.min_voltage_v,pm.max_voltage_v,pm.max_current_a,
           (SELECT mv.value::float8 FROM meter_values mv WHERE mv.session_id=s.id AND mv.measurand='SoC'
             ORDER BY mv.cp_timestamp DESC NULLS LAST,mv.received_at DESC LIMIT 1) AS soc_now
         FROM sessions s JOIN session_ev_charging_needs n ON n.session_id=s.id
         JOIN connectors c ON c.id=s.connector_id JOIN charge_points cp ON cp.id=s.charge_point_id
         LEFT JOIN charge_point_models pm ON pm.id=cp.model_id
         WHERE s.id=$1`,
        [sessionId],
      )
    ).rows[0];
    if (!r) return { ev_info: null, ev_fit: null };
    const needs = {
      evMaxVoltageV: r.ev_max_voltage_v,
      evMaxCurrentA: r.ev_max_current_a,
      evMaxPowerW: r.ev_max_power_w,
      evEnergyCapacityWh: r.ev_energy_capacity_wh,
      fullSoc: r.full_soc,
      bulkSoc: r.bulk_soc,
    };
    const socNow = r.soc_now ?? r.state_of_charge;
    return {
      ev_info: {
        max_voltage_v: r.ev_max_voltage_v,
        max_current_a: r.ev_max_current_a,
        max_power_kw: r.ev_max_power_w === null ? null : r.ev_max_power_w / 1000,
        battery_capacity_kwh:
          r.ev_energy_capacity_wh === null ? null : r.ev_energy_capacity_wh / 1000,
        energy_needed_kwh: r.energy_amount_wh === null ? null : r.energy_amount_wh / 1000,
        soc_at_report: r.state_of_charge,
        soc_now: socNow === null ? null : Math.round(socNow),
        full_soc: r.full_soc,
        bulk_soc: r.bulk_soc,
        reported_at: r.received_at.toISOString(),
      },
      ev_fit: evFit(
        needs,
        {
          gunKw: r.gun_kw,
          minVoltageV: r.min_voltage_v,
          maxVoltageV: r.max_voltage_v,
          maxCurrentA: r.max_current_a,
        },
        socNow === null ? null : Math.round(socNow),
      ),
    };
  }

  private async dispatch(
    commandId: number,
    identity: string,
    action: string,
    payload: unknown,
    expectedEpoch?: number,
  ) {
    let status: 'accepted' | 'rejected' | 'timeout' = 'timeout';
    let response: unknown = null;
    try {
      if (
        action === 'RemoteStopTransaction' &&
        !(
          await this.db.$client.query(
            `SELECT 1 FROM driver_stop_intents i JOIN sessions s ON s.id=i.session_id
         WHERE i.command_id=$1 AND i.state='sent' AND s.received_stopped_at IS NULL`,
            [commandId],
          )
        ).rowCount
      )
        return;
      const conn = this.registry.get(identity);
      if (!conn || (expectedEpoch !== undefined && conn.epoch !== expectedEpoch))
        throw new Error('offline_or_epoch_changed');
      response = await conn.client.call(action, payload, {
        callTimeoutMs: this.requirePolicy().commandTimeoutMs,
      });
      const result = response as { status?: string };
      if (result?.status === 'Accepted') status = 'accepted';
      else if (result?.status === 'Rejected') status = 'rejected';
    } catch {
      /* WP3/T31: transport failure cannot prove that the charger did nothing. */
    }
    await this.recordDispatch(commandId, action, status, response);
  }

  private async recordDispatch(
    commandId: number,
    action: string,
    status: 'accepted' | 'rejected' | 'timeout',
    response: unknown,
  ) {
    await chargeTransaction(this.db, async (c) => {
      if (action === 'RemoteStopTransaction') {
        const stop = (
          await c.query<{ session_id: string; kind: string }>(
            `SELECT i.session_id,a.kind FROM driver_stop_attempts a
             JOIN driver_stop_intents i ON i.id=a.intent_id WHERE a.command_id=$1`,
            [commandId],
          )
        ).rows[0]!;
        const session = (
          await c.query<{ status: string }>('SELECT status FROM sessions WHERE id=$1 FOR UPDATE', [
            stop.session_id,
          ])
        ).rows[0]!;
        const current = (
          await c.query(
            `SELECT i.state FROM driver_stop_intents i
          JOIN remote_commands r ON r.id=i.command_id WHERE i.command_id=$1 AND r.status='sent'`,
            [commandId],
          )
        ).rows[0];
        if (
          status === 'rejected' &&
          session.status === 'stopping' &&
          current?.state === 'sent' &&
          stop.kind !== 'operator_recovery'
        ) {
          const from = new SessionStateMachine().apply('stopping', 'REMOTE_STOP_REJECTED');
          await c.query('UPDATE sessions SET status=$2,updated_at=now() WHERE id=$1', [
            stop.session_id,
            from,
          ]);
          await c.query(
            `INSERT INTO session_status_history(session_id,from_status,to_status,event)
            VALUES($1,'stopping',$2,'REMOTE_STOP_REJECTED')`,
            [stop.session_id, from],
          );
        }
        await c.query(
          `UPDATE driver_stop_intents SET state=$2,updated_at=now() WHERE command_id=$1 AND state='sent'`,
          [
            commandId,
            status === 'timeout' || (status === 'rejected' && stop.kind === 'operator_recovery')
              ? 'unknown'
              : status,
          ],
        );
      } else {
        const moved = await c.query(
          `UPDATE driver_charge_intents SET state=$2,reserved_vnd=CASE WHEN $2::varchar='rejected' THEN 0 ELSE reserved_vnd END,
          connector_released_at=CASE WHEN $2::varchar='rejected' THEN coalesce(connector_released_at,now()) ELSE connector_released_at END,
          version=version+1,updated_at=now() WHERE command_id=$1 AND state='sent' AND session_id IS NULL`,
          [commandId, status === 'timeout' ? 'unknown' : status],
        );
        // BE-18 / STM-1 #1: RemoteStart Accepted = phiên vào `pending`. `pending` sống ở intent
        // (chưa có dòng `sessions` vì chưa có meter_start/cp_started_at), nên dấu vết nằm ở
        // driver_charge_intent_events; đích của chuyển lấy từ bảng STM-1, không viết cứng.
        if (status === 'accepted' && moved.rowCount) {
          await c.query(
            `INSERT INTO driver_charge_intent_events(intent_id,event,note)
            SELECT id,'REMOTE_START_ACCEPTED',$2 FROM driver_charge_intents WHERE command_id=$1`,
            [
              commandId,
              `stm1 #1 ●→${new SessionStateMachine().apply(null, 'REMOTE_START_ACCEPTED')}`,
            ],
          );
        }
      }
      await c.query(
        `UPDATE remote_commands SET status=$2::text::remote_command_status,response=$3,responded_at=CASE WHEN $2::text='timeout' THEN NULL ELSE now() END,
        error=CASE WHEN $2='timeout' THEN 'outcome_unknown' ELSE NULL END,updated_at=now() WHERE id=$1 AND status='sent'`,
        [commandId, status, JSON.stringify(response)],
      );
    });
  }

  private async commandSnapshot(driverId: number, commandId: number) {
    const row = (
      await this.db.$client.query(
        `SELECT r.id AS command_id,r.status AS command_status,s.status AS session_status,
      (s.meter_stop_wh IS NOT NULL) AS effect_confirmed FROM driver_stop_attempts a JOIN remote_commands r ON r.id=a.command_id
      JOIN driver_stop_intents i ON i.id=a.intent_id JOIN sessions s ON s.id=i.session_id WHERE a.command_id=$1 AND i.driver_id=$2`,
        [commandId, driverId],
      )
    ).rows[0];
    if (!row) throw new ChargingError('not_found');
    return row;
  }
  private snapshot(i: Intent): ChargeSnapshot {
    return {
      intentId: Number(i.id),
      commandId: i.command_id === null ? null : Number(i.command_id),
      sessionId: i.session_id === null ? null : Number(i.session_id),
      outcome: i.rejection_reason ?? i.session_status ?? i.state,
      effectConfirmed: i.session_id !== null,
      version: i.version,
      maxEnergyWh: i.max_energy_wh == null ? null : Number(i.max_energy_wh),
      mode: i.mode,
      maxDurationMinutes: i.max_duration_minutes == null ? null : Number(i.max_duration_minutes),
      maxAmountVnd: i.max_amount_vnd == null ? null : Number(i.max_amount_vnd),
    };
  }
  private async readStart(c: PoolClient, driverId: number, key: string) {
    const intent = (
      await c.query<Intent>(
        `SELECT i.*,s.status AS session_status FROM driver_charge_intents i
      LEFT JOIN sessions s ON s.id=i.session_id WHERE i.driver_id=$1 AND i.idempotency_key=$2`,
        [driverId, key],
      )
    ).rows[0];
    if (!intent) throw new ChargingError('not_found');
    return this.snapshot(intent);
  }
  private validateDiscoveryIds(...ids: (number | string)[]) {
    for (const id of ids) {
      const value = String(id);
      if (
        (typeof id === 'number' && !Number.isSafeInteger(id)) ||
        !/^[1-9][0-9]{0,18}$/.test(value) ||
        BigInt(value) > 9223372036854775807n
      )
        throw new ChargingError('invalid_input');
    }
  }
  private async driver(c: PoolClient, driverId: number | string) {
    if (
      !(
        await c.query(
          "SELECT 1 FROM users u JOIN drivers d ON d.user_id=u.id WHERE u.id=$1 AND role='driver' AND account_status='active'",
          [driverId],
        )
      ).rowCount
    )
      throw new ChargingError('forbidden');
  }
  private requirePolicy() {
    if (!this.policy) throw new ChargingError('policy_unconfigured');
    return this.policy;
  }
  private validateKey(key: string) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9:._-]{1,100}$/.test(key))
      throw new ChargingError('invalid_idempotency_key');
  }
}

// WP3: legacy intents default to energy mode in migration 0026; no unit conversion occurs.
function intentInput(row: {
  connector_id: string;
  vehicle_id: string;
  mode: ChargeMode;
  energy_limit_wh: string | null;
  duration_minutes: string | null;
  amount_limit_vnd: string | null;
}): ChargeStartInput {
  const identity = { connectorId: Number(row.connector_id), vehicleId: Number(row.vehicle_id) };
  switch (row.mode) {
    case 'full':
      return { ...identity, mode: 'full' };
    case 'timed':
      return { ...identity, mode: 'timed', durationMinutes: Number(row.duration_minutes) };
    case 'amount_vnd':
      return { ...identity, mode: 'amount_vnd', amountLimitVnd: Number(row.amount_limit_vnd) };
    case 'energy_kwh':
      return { ...identity, mode: 'energy_kwh', energyLimitWh: Number(row.energy_limit_wh) };
  }
}
function watts(raw: string | null): number | null {
  const value = raw === null ? null : scaledInteger(raw, 0);
  return value === null || value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)
    ? null
    : Number(value);
}
