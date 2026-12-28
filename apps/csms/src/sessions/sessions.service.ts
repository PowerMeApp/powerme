import { availableCreditSql, unresolvedRfidSql } from './credit-availability.js';
/**
 * SessionsService — cửa duy nhất ghi vào `sessions`, `meter_values`, `session_pauses`,
 * `connector_status_events`, `connectors.status` (WF-03 mục 4).
 *
 * Vì sao tồn tại: handler OCPP ở gateway không được chứa logic nghiệp vụ (ADR-0004 "ba điều thư
 * viện không làm" → việc của đồ án). Mọi quyết định "phiên này ở trạng thái nào" đi qua
 * SessionStateMachine (T13), mọi kết luận "số đo có khớp không" đi qua ReconciliationService.
 *
 * Bốn luồng chính, bám EXP-01 / WF-03:
 *   - StartTransaction: idempotent theo khoá tự nhiên ADR-0010 (INSERT … ON CONFLICT DO NOTHING,
 *     trùng thì trả transaction_no cũ, ghi `duplicate`); idTag lạ vẫn tạo phiên (ADR-0012) kèm
 *     `unknown_id_tag`; bản tin phát lại → delivered_offline = true kèm `replay`.
 *   - MeterValues: mỗi SampledValue một dòng, dedup theo (session, cp_timestamp, measurand) BẰNG
 *     QUERY trước khi INSERT vì bảng partition không có UNIQUE (T11); bản tin live cho phiên
 *     orphaned → #18 orphaned → active; mẫu muộn sau khi đã có meter_stop → đối soát lại.
 *   - StopTransaction: ghi meter_stop, đối soát, #9/#10/#11 → closed rồi #12/#12a, hoặc từ
 *     orphaned thẳng #16/#16a; StopTransaction cho phiên đã dừng → `orphan_stop`.
 *   - StatusNotification: phản chiếu (T13 2.1), gắn cờ unexpected_transition; SuspendedEV/EVSE
 *     ↔ Charging điều khiển #5/#6 và session_pauses.
 * Cộng onStationOffline (#13–#15) do gateway gọi khi socket đóng.
 *
 * Chưa làm ở Iteration 1 (ghi trong docs/ITERATION-1-WF03.md): pending/RemoteStart (#1, #3, #4),
 * stopping/RemoteStop (#7, #8, #9a), hard cap (#16a nhánh timer), operator resolve (#17).
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { CONFIG, CsmsConfig } from '../config.js';
import { DB, Db, DbExecutor, Tx } from '../db/db.module.js';
import {
  chargePoints,
  connectorStatusEvents,
  connectors,
  meterValues,
  rfidCards,
  sessionPauses,
  sessionStatusHistory,
  sessions,
} from '../db/schema/index.js';
import type { InboundContext } from '../ocpp-gateway/inbound-context.js';
import { CHARGE_POLICY } from './charge-settlement.service.js';
import { loadChargePolicy } from './charge-policy.config.js';
import {
  CardDenyReason,
  chargePointAcceptsCards,
  evaluateOnlineCard,
  isBillableWhenDenied,
} from './card-eligibility.js';
import type { ChargePolicy } from './charge-start-policy.js';
import type {
  MeterValue,
  StartTransactionRequest,
  StatusNotificationRequest,
  StopTransactionRequest,
  MeterValuesRequest,
} from '../ocpp-gateway/ocpp-types.js';
import {
  EnergySample,
  FrameRef,
  ReconciliationService,
} from '../reconciliation/reconciliation.service.js';
import {
  parseChargePointTime,
  readChargePointTime,
  TARIFF_CLOCK_UNTRUSTED,
} from '../reconciliation/tariff-clock.js';
import { isConnectorStatus, isExpectedTransition } from './connectors/valid-transitions.js';
import { SessionEvent, SessionStateMachine, SessionStatus } from './session-state-machine.js';
import { tariffSnapshotSql } from './session-tariff-snapshot.js';

export const ENERGY_MEASURAND = 'Energy.Active.Import.Register';
const METER_EVIDENCE_CONFLICT = 'METER_EVIDENCE_CONFLICT';

/** Trạng thái còn "mở" trên trụ — nhận được bản tin live, StopTransaction. */
const OPEN_STATUSES: readonly SessionStatus[] = ['active', 'paused', 'stopping', 'orphaned'];
/** Trạng thái bị kéo sang orphaned khi trụ offline (T13 #13–#15). */
const OFFLINE_AFFECTED: readonly SessionStatus[] = ['active', 'paused', 'stopping'];

/**
 * Event do FRAME của trụ gây ra → actor `station`; còn lại (đối soát, trụ offline, mẫu muộn) là
 * CSMS tự quyết → `system`. Ghi vào session_status_history.actor.
 */
const STATION_EVENTS: readonly SessionEvent[] = [
  'START_TRANSACTION',
  'STOP_TRANSACTION',
  'STATUS_SUSPENDED',
  'STATUS_CHARGING',
  'LIVE_MESSAGE',
];

type SessionRow = typeof sessions.$inferSelect;
type ConnectorRow = typeof connectors.$inferSelect;

interface FlatSample {
  cpTimestamp: Date;
  measurand: string;
  value: string;
  unit: string | null;
  context: string | null;
  phase: string | null;
}

export type AuthorizeStatus = 'Accepted' | 'Blocked' | 'Invalid';
export type RfidCardStatus = (typeof rfidCards.$inferSelect)['status'];

/** STM-8 → idTagInfo.status của OCPP 1.6. Chỉ `active` là Accepted (BR-P06, BM02 F22). */
export function authorizeStatusFor(status: RfidCardStatus): AuthorizeStatus {
  if (status === 'active') return 'Accepted';
  return status === 'blocked' ? 'Blocked' : 'Invalid';
}

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly stateMachine: SessionStateMachine,
    private readonly reconciliation: ReconciliationService,
    @Inject(CONFIG) private readonly config: CsmsConfig,
    @Optional() @Inject(CHARGE_POLICY) policy?: ChargePolicy,
  ) {
    // BE-19: không có policy được tiêm (test dựng tay) thì dùng mặc định cấu hình — không bao giờ bỏ kiểm.
    this.policy = policy ?? loadChargePolicy();
  }

  private readonly policy: ChargePolicy;

  // ---------------------------------------------------------------------------
  // Authorize
  // ---------------------------------------------------------------------------

  /**
   * T13 mục 4 + STM-8 (BM02 F22): chỉ thẻ `active` được Accepted (BR-P06).
   *   - không có trong sổ → Invalid;
   *   - `blocked` → Blocked;
   *   - `unlinked` (đã đăng ký, chưa gắn/kích hoạt — STM-8, AD-6 "unlinked → refuse") → Invalid.
   *     OCPP 1.6 không có trạng thái riêng cho "chưa gắn"; Invalid = "không được phép dùng".
   * BE-19 (G8): thẻ `online` đang `active` còn phải gắn tài xế đang hoạt động có Charging Credit
   * còn hoạt động và số dư khả dụng ≥ mức tối thiểu (BR-P23, BR-P18) — xem card-eligibility.ts.
   * Thẻ `free_vend` không cần tài xế. Không còn thẻ ví (`wallet` bỏ ở migration 0016, T109):
   * thẻ ví cũ thành `online`, chưa gắn tài xế thì Invalid như mọi thẻ online (BR-P23).
   */
  async authorize(idTag: string, chargePointId?: number): Promise<AuthorizeStatus> {
    if (chargePointId !== undefined && !(await chargePointAcceptsCards(this.db, chargePointId)))
      return 'Invalid';
    const [card] = await this.db
      .select({
        status: rfidCards.status,
        cardKind: rfidCards.cardKind,
        driverId: rfidCards.driverId,
      })
      .from(rfidCards)
      .where(eq(rfidCards.cardIdentifier, idTag))
      .limit(1);
    if (!card) return 'Invalid';
    const byStatus = authorizeStatusFor(card.status);
    if (byStatus !== 'Accepted' || card.cardKind !== 'online') return byStatus;
    const eligibility = await evaluateOnlineCard(this.db, card.driverId, this.policy);
    return eligibility.eligible ? 'Accepted' : eligibility.status;
  }

  // ---------------------------------------------------------------------------
  // StartTransaction — ADR-0010, ADR-0012
  // ---------------------------------------------------------------------------

  async onStartTransaction(
    req: StartTransactionRequest,
    ctx: InboundContext,
  ): Promise<{ transactionId: number; duplicate: boolean }> {
    const connector = await this.findConnector(ctx.chargePointId, req.connectorId);
    if (!connector) {
      // Không có FK để lưu → trả CALLERROR; trường hợp này là cấu hình sai, không phải phiên thật.
      throw new Error(`connectorId ${req.connectorId} không tồn tại trên trụ ${ctx.identity}`);
    }
    const cpStartedAt = new Date(req.timestamp);
    const status = this.stateMachine.apply(null, 'START_TRANSACTION'); // T13 #2
    const frame = this.frameRef('StartTransaction', ctx);

    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM connectors WHERE id=${connector.id} FOR UPDATE`);
      const tag = await this.classifyIdTag(tx, ctx.chargePointId, req.idTag);
      // WP3/T31: correlate a durable app intent; only this frame supplies session meter/time.
      let app = (
        await tx.execute<{
          id: string;
          driver_id: string;
          vehicle_id: string;
          mode: 'full' | 'timed' | 'energy_kwh' | 'amount_vnd';
          energy_limit_wh: string | null;
          duration_minutes: string | null;
          amount_limit_vnd: string | null;
          session_id: string | null;
          reservation_id: string | null;
          state: string;
          connector_released_at: Date | null;
        }>(sql`SELECT i.* FROM driver_charge_intents i JOIN remote_commands r ON r.id=i.command_id
        WHERE i.id_tag=${req.idTag} AND i.connector_id=${connector.id}
        AND r.charge_point_id=${ctx.chargePointId} AND i.session_id IS NULL
        FOR UPDATE OF i`)
      ).rows[0];
      // WP3/T72: bound tags need no intent lock, avoiding session→intent / intent→session cycles.
      if (!app)
        app = (
          await tx.execute<typeof app & object>(sql`SELECT i.* FROM driver_charge_intents i
        JOIN remote_commands r ON r.id=i.command_id WHERE i.id_tag=${req.idTag}
        AND i.connector_id=${connector.id} AND r.charge_point_id=${ctx.chargePointId}`)
        ).rows[0];
      const appStart = app && app.session_id === null ? app : undefined;
      // WP3/T31: a bound app tag cannot authorize another physical session, even if it matches RFID.
      const reusedApp = app && app.session_id !== null ? app : undefined;
      const sessionTag = reusedApp
        ? {
            origin: 'app_qr' as const,
            paymentMode: 'unattributed' as const,
            driverId: null,
            rfidCardId: null,
          }
        : tag;
      const inserted = await tx
        .insert(sessions)
        .values({
          connectorId: connector.id,
          chargePointId: ctx.chargePointId,
          connectorNo: connector.connectorNo,
          idTag: req.idTag,
          driverId: sessionTag.driverId,
          rfidCardId: sessionTag.rfidCardId,
          origin: sessionTag.origin,
          paymentMode: sessionTag.paymentMode,
          status,
          cpStartedAt,
          receivedStartedAt: ctx.receivedAt,
          meterStartWh: req.meterStart,
          deliveredOffline: ctx.replay.replayed,
          updatedAt: ctx.receivedAt,
          ...(appStart
            ? {
                driverId: Number(appStart.driver_id),
                vehicleId: Number(appStart.vehicle_id),
                origin: 'app_qr' as const,
                paymentMode: 'csms_billed' as const,
                billingMode: appStart.mode,
                limitValue:
                  appStart.mode === 'full'
                    ? null
                    : Number(
                        appStart.mode === 'energy_kwh'
                          ? appStart.energy_limit_wh
                          : appStart.mode === 'timed'
                            ? appStart.duration_minutes
                            : appStart.amount_limit_vnd,
                      ),
              }
            : {}),
        })
        .onConflictDoNothing({
          target: [
            sessions.chargePointId,
            sessions.connectorNo,
            sessions.idTag,
            sessions.meterStartWh,
            sessions.cpStartedAt,
          ],
        })
        .returning({ id: sessions.id, transactionNo: sessions.transactionNo });

      const created = inserted[0];
      if (!created) {
        // ADR-0010: trả đúng transactionId cũ, trụ không bao giờ thấy lỗi.
        const [existing] = await tx
          .select({ id: sessions.id, transactionNo: sessions.transactionNo })
          .from(sessions)
          .where(
            and(
              eq(sessions.chargePointId, ctx.chargePointId),
              eq(sessions.connectorNo, connector.connectorNo),
              eq(sessions.idTag, req.idTag),
              eq(sessions.meterStartWh, req.meterStart),
              eq(sessions.cpStartedAt, cpStartedAt),
            ),
          )
          .limit(1);
        if (!existing)
          throw new Error('UNIQUE từ chối nhưng không tìm thấy phiên — không thể xảy ra');
        await tx.execute(sql`SELECT id FROM sessions WHERE id=${existing.id} FOR UPDATE`);
        await this.reconciliation.recordDuplicate(tx, existing.id, frame);
        this.logger.warn(
          `duplicate StartTransaction ${ctx.identity} c${req.connectorId} idTag=${req.idTag} → trả lại tx ${existing.transactionNo}`,
        );
        return { transactionId: existing.transactionNo, duplicate: true };
      }

      if (
        !appStart &&
        !reusedApp &&
        tag.origin === 'rfid' &&
        tag.paymentMode === 'csms_billed' &&
        tag.driverId !== null
      ) {
        const account = (
          await tx.execute<{
            id: string;
            balance_vnd: string;
          }>(sql`SELECT id,balance_vnd FROM credit_accounts
          WHERE driver_id=${tag.driverId} FOR UPDATE`)
        ).rows[0];
        const eligibility = await evaluateOnlineCard(tx, tag.driverId, this.policy, created.id);
        if (!eligibility.eligible && !isBillableWhenDenied(eligibility.reason)) {
          await tx.execute(
            sql`UPDATE sessions SET payment_mode='unattributed',driver_id=NULL,updated_at=now() WHERE id=${created.id}`,
          );
          tag.cardDenied = eligibility.reason;
        } else if (account) {
          const coverage = (
            await tx.execute<{ available: string; blocked: string }>(sql`SELECT
            ${sql.raw(availableCreditSql(String(tag.driverId), 'a.balance_vnd', String(created.id)))} AS available,
            ${sql.raw(unresolvedRfidSql(String(tag.driverId), String(created.id)))} AS blocked
            FROM credit_accounts a WHERE a.id=${account.id}`)
          ).rows[0]!;
          const live =
            (
              await tx.execute(sql`SELECT 1 FROM charge_points cp JOIN charge_point_connections e
            ON e.charge_point_id=cp.id AND e.epoch=cp.current_epoch WHERE cp.id=${ctx.chargePointId}
            AND cp.current_epoch=${ctx.epoch} AND cp.is_online AND e.closed_at IS NULL AND e.opened_at=${ctx.epochOpenedAt}
            AND ${ctx.receivedAt}::timestamptz>=e.opened_at
            AND NOT EXISTS(SELECT 1 FROM sessions other WHERE other.connector_id=${connector.id}
              AND other.id<>${created.id} AND other.received_stopped_at IS NULL
              AND other.status IN ('pending','active','paused','stopping','orphaned','review'))`)
            ).rows.length > 0 &&
            !ctx.replay.replayed &&
            Math.abs(ctx.receivedAt.getTime() - cpStartedAt.getTime()) <=
              this.config.replaySkewThresholdS * 1000;
          const funded =
            live &&
            eligibility.eligible &&
            Number(coverage.blocked) === 0 &&
            BigInt(coverage.available) >= BigInt(this.policy.minimumStartVnd);
          await tx.execute(sql`INSERT INTO rfid_credit_holds(session_id,credit_account_id,amount_vnd,reason)
            VALUES(${created.id},${account.id},${funded ? coverage.available : '0'},${!live ? 'offline_obligation' : funded ? 'live_start' : 'insufficient_credit'})`);
          if (live && !funded)
            await tx.execute(sql`INSERT INTO rfid_stop_jobs(session_id,reason,attempt_limit)
            VALUES(${created.id},'insufficient_credit',${1 + (this.policy.remoteStopRetryMax ?? 3)}) ON CONFLICT DO NOTHING`);
        }
      }
      if (appStart) {
        if (appStart.reservation_id) {
          // A duplicate claim must not discard a physical session. Only the first verified link wins.
          const claim = (
            await tx.execute(sql`SELECT id FROM reservations WHERE id=${appStart.reservation_id}
            AND driver_id=${appStart.driver_id} AND connector_id=${connector.id} AND vehicle_id=${appStart.vehicle_id}
            AND status='fulfilled' FOR UPDATE`)
          ).rows[0];
          if (claim)
            await tx.execute(sql`UPDATE sessions SET reservation_id=${appStart.reservation_id},updated_at=now()
            WHERE id=${created.id} AND NOT EXISTS(SELECT 1 FROM sessions WHERE reservation_id=${appStart.reservation_id})`);
        }
        // WP3: late restoration serializes with RFID holds and refunds; physical evidence always persists.
        await tx.execute(
          sql`SELECT id FROM credit_accounts WHERE driver_id=${appStart.driver_id} FOR UPDATE`,
        );
        const coverage = (
          await tx.execute<{ available: string; blocked: string; required: string }>(sql`SELECT
          ${sql.raw(availableCreditSql('i.driver_id', 'a.balance_vnd', 'i.session_id', 'i.id'))} AS available,
          ${sql.raw(unresolvedRfidSql('i.driver_id'))} AS blocked,
          greatest(i.reserved_vnd,coalesce(r.released_vnd,0)) AS required FROM driver_charge_intents i
          JOIN credit_accounts a ON a.driver_id=i.driver_id LEFT JOIN driver_start_recoveries r ON r.intent_id=i.id
          WHERE i.id=${appStart.id}`)
        ).rows[0];
        const late =
          appStart.connector_released_at !== null ||
          ['released', 'rejected'].includes(appStart.state);
        const underfunded =
          late &&
          (!coverage ||
            Number(coverage.blocked) > 0 ||
            BigInt(coverage.available) < BigInt(this.policy.minimumStartVnd) ||
            BigInt(coverage.required) === 0n ||
            BigInt(coverage.available) < BigInt(coverage.required));
        if (underfunded)
          await tx.execute(sql`INSERT INTO session_status_history(session_id,from_status,to_status,event,actor)
          VALUES(${created.id},'active','active','UNDERFUNDED_LATE_START','system')`);
        // WP3/T31: pending belongs to the command intent; STM-1 #2 records observed session start.
        await tx.execute(sql`UPDATE driver_charge_intents SET session_id=${created.id},state='effect',rejection_reason=NULL,
          billing_review_required=(connector_released_at IS NOT NULL OR state='rejected' OR ${underfunded}),
          reserved_vnd=greatest(reserved_vnd,coalesce((SELECT released_vnd FROM driver_start_recoveries WHERE intent_id=${appStart.id}),0)),version=version+1,updated_at=now()
          WHERE id=${appStart.id}`);
        await tx.execute(sql`INSERT INTO driver_charge_intent_events(intent_id,event)
          SELECT id,'late_start_after_release' FROM driver_charge_intents
          WHERE id=${appStart.id} AND billing_review_required`);
      }

      // T13 #2: INITIAL ● → active. Cùng transaction với INSERT sessions.
      await this.recordHistory(tx, created.id, null, status, 'START_TRANSACTION', ctx.receivedAt, {
        note: this.frameNote(ctx),
      });

      // T253 (BR-P65): phiên bản giá áp cho phiên, cho phí chiếm chỗ (phần C). Ngày VN lúc nhận; bản
      // tin phát lại: giờ trụ. Không có giá thì không có dòng, không bao giờ từ chối trụ.
      const tariffAt =
        ctx.replay.replayed && Number.isFinite(cpStartedAt.getTime())
          ? cpStartedAt
          : ctx.receivedAt;
      await tx.execute(tariffSnapshotSql(created.id, ctx.chargePointId, tariffAt));

      if (reusedApp) {
        await this.reconciliation.recordAppIntentReuse(
          tx,
          created.id,
          reusedApp.id,
          reusedApp.session_id!,
          frame,
        );
      } else if (tag.unknown && !appStart) {
        this.logger.warn(
          `idTag lạ "${req.idTag}" trên ${ctx.identity} c${req.connectorId} — payment_mode=unattributed (ADR-0012)`,
        );
        await this.reconciliation.recordUnknownIdTag(tx, created.id, req.idTag);
      } else if (tag.cardNotAccepted) {
        // BM02 F22: thẻ có trong sổ nhưng không `active` mà phiên vẫn đã diễn ra (trụ tự cho
        // sạc, thường là lúc offline). Ghi nhận, không bỏ (BR-P06), nhưng không thu tiền tài
        // xế: unattributed + một record cho operator xem.
        this.logger.warn(
          `thẻ "${req.idTag}" ở trạng thái ${tag.cardNotAccepted} vẫn mở phiên trên ${ctx.identity} c${req.connectorId} — payment_mode=unattributed (BR-P06)`,
        );
        await this.reconciliation.recordUnknownIdTag(
          tx,
          created.id,
          req.idTag,
          tag.cardNotAccepted,
        );
      } else if (tag.cardDenied) {
        this.logger.warn(
          `thẻ "${req.idTag}" active nhưng không đạt BR-P23/P18 (${tag.cardDenied}) vẫn mở phiên trên ${ctx.identity} c${req.connectorId}`,
        );
        await this.reconciliation.recordCardDenied(tx, created.id, req.idTag, tag.cardDenied);
      }
      if (ctx.replay.replayed) {
        await this.reconciliation.recordReplay(tx, created.id, frame, ctx.replay);
      }
      this.logger.log(
        `tx ${created.transactionNo} mở: ${ctx.identity} c${req.connectorId} meterStart=${req.meterStart}` +
          (ctx.replay.replayed ? ' (phát lại, delivered_offline)' : ''),
      );
      return { transactionId: created.transactionNo, duplicate: false };
    });
  }

  // ---------------------------------------------------------------------------
  // MeterValues
  // ---------------------------------------------------------------------------

  async onMeterValues(req: MeterValuesRequest, ctx: InboundContext): Promise<void> {
    const transactionNo = req.transactionId;
    if (transactionNo === undefined || transactionNo === null) {
      this.logger.debug(
        `MeterValues không có transactionId (${ctx.identity} c${req.connectorId}) — bỏ qua`,
      );
      return;
    }
    const frame = this.frameRef('MeterValues', ctx);
    await this.db.transaction(async (tx) => {
      const session = await this.lockTransaction(tx, transactionNo);
      if (!session) {
        this.logger.warn(
          `MeterValues cho transactionId ${req.transactionId} không tồn tại — bỏ qua`,
        );
        return;
      }
      if (session.chargePointId !== ctx.chargePointId)
        throw new Error('session_charge_point_mismatch');
      const { inserted, skipped, meterConflict, untrustedClock } = await this.ingestSamples(
        tx,
        session,
        req.meterValue,
        ctx,
      );
      if (inserted === 0 && skipped > 0 && !meterConflict && !untrustedClock) {
        await this.reconciliation.recordDuplicate(tx, session.id, frame);
      }
      if (ctx.replay.replayed) {
        await this.reconciliation.recordReplay(tx, session.id, frame, ctx.replay);
      }

      // T13 #18: bản tin live tới cho phiên orphaned → phiên vẫn đang sạc thật.
      if (session.status === 'orphaned' && !ctx.replay.replayed) {
        await this.transition(tx, session, 'LIVE_MESSAGE', ctx.receivedAt, this.frameNote(ctx));
        return;
      }

      // Mẫu muộn cho phiên đã có meter_stop → đối soát lại (WF-03 giai đoạn F, T13 #19).
      if (!meterConflict && inserted > 0 && session.meterStopWh !== null) {
        await this.reconcileLateSample(tx, session, ctx);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // StopTransaction
  // ---------------------------------------------------------------------------

  async onStopTransaction(req: StopTransactionRequest, ctx: InboundContext): Promise<void> {
    const frame = this.frameRef('StopTransaction', ctx);
    await this.db.transaction(async (tx) => {
      const session = await this.lockTransaction(tx, req.transactionId);
      if (!session) {
        this.logger.warn(
          `StopTransaction cho transactionId ${req.transactionId} không tồn tại (${ctx.identity}) — orphan stop, chỉ có log`,
        );
        return;
      }
      if (session.chargePointId !== ctx.chargePointId)
        throw new Error('session_charge_point_mismatch');
      const cpStoppedAt = parseChargePointTime(req.timestamp);
      const firstReviewStop = session.status === 'review' && !session.receivedStoppedAt;
      if (
        session.receivedStoppedAt ||
        (!firstReviewStop &&
          (session.meterStopWh !== null || !OPEN_STATUSES.includes(session.status)))
      ) {
        if (session.receivedStoppedAt) {
          const expectedMeter = req.meterStop >= session.meterStartWh ? req.meterStop : null;
          if (expectedMeter !== session.meterStopWh) {
            await this.recordMeterConflict(tx, session, ctx, 'conflicting_stop');
          }
          if (cpStoppedAt?.getTime() !== session.cpStoppedAt?.getTime() || !cpStoppedAt) {
            await this.recordClockIssue(tx, session, ctx, 'tariff_clock_conflicting_stop');
          } else if (expectedMeter === session.meterStopWh && req.transactionData?.length) {
            const { inserted, meterConflict } = await this.ingestSamples(
              tx,
              session,
              req.transactionData,
              ctx,
            );
            if (!meterConflict && inserted > 0 && session.meterStopWh !== null)
              await this.reconcileLateSample(tx, session, ctx);
          }
        }
        this.logger.warn(
          `StopTransaction lặp cho tx ${req.transactionId} (status=${session.status}) — orphan_stop`,
        );
        await this.reconciliation.recordOrphanStop(tx, session.id, frame);
        return;
      }

      if (req.transactionData && req.transactionData.length > 0) {
        await this.ingestSamples(tx, session, req.transactionData, ctx);
      }
      if (!cpStoppedAt)
        await this.recordClockIssue(tx, session, ctx, 'tariff_clock_invalid_timestamp');

      const meterStopWh = req.meterStop >= session.meterStartWh ? req.meterStop : null;
      if (meterStopWh === null) {
        this.logger.warn(
          `tx ${req.transactionId}: meterStop ${req.meterStop} < meterStart ${session.meterStartWh} — không lưu, đối soát conflict`,
        );
      }
      const replayed = ctx.replay.replayed;
      await tx
        .update(sessions)
        .set({
          meterStopWh,
          cpStoppedAt,
          receivedStoppedAt: ctx.receivedAt,
          stopReason: req.reason ?? null,
          deliveredOffline: session.deliveredOffline || replayed,
          energyWh: meterStopWh === null ? null : meterStopWh - session.meterStartWh,
          updatedAt: ctx.receivedAt,
        })
        .where(eq(sessions.id, session.id));
      if (replayed) await this.reconciliation.recordReplay(tx, session.id, frame, ctx.replay);

      // WP3: physical Stop is evidence; an existing financial review still requires operator resolution.
      if (firstReviewStop) {
        await this.recordHistory(
          tx,
          session.id,
          'review',
          'review',
          'STOP_TRANSACTION',
          ctx.receivedAt,
          { note: this.frameNote(ctx) },
        );
        if (this.reconciliation.enabled) {
          const verdict = await this.evaluateSession(tx, { ...session, meterStopWh, cpStoppedAt });
          await this.reconciliation.recordVerdict(tx, session.id, verdict, {
            kind: 'stop',
            replayed,
          });
        }
        return;
      }
      // T13 #9/#10/#11: active | paused | stopping → closed. orphaned giữ nguyên để đi #16/#16a.
      let status = session.status;
      if (status !== 'orphaned') {
        const beforeStop = status;
        status = this.stateMachine.apply(status, 'STOP_TRANSACTION');
        await this.recordHistory(
          tx,
          session.id,
          beforeStop,
          status,
          'STOP_TRANSACTION',
          ctx.receivedAt,
          {
            note: this.frameNote(ctx),
          },
        );
      }

      // Ablation (RECONCILIATION_ENABLED=false): tin meterStop của trụ, không đối chiếu chuỗi
      // MeterValues và không ghi reconciliation_records. meterStop không dùng được vẫn → review.
      let event: SessionEvent;
      let verdictNote: string;
      let verdictLabel: string;
      let diffLabel: string;
      const [meterConflict] = await tx
        .select({ id: sessionStatusHistory.id })
        .from(sessionStatusHistory)
        .where(
          and(
            eq(sessionStatusHistory.sessionId, session.id),
            eq(sessionStatusHistory.event, METER_EVIDENCE_CONFLICT),
          ),
        )
        .limit(1);
      if (this.reconciliation.enabled) {
        const verdict = await this.evaluateSession(tx, { ...session, meterStopWh, cpStoppedAt });
        await this.reconciliation.recordVerdict(tx, session.id, verdict, {
          kind: 'stop',
          replayed,
        });
        event =
          meterConflict || verdict.outcome === 'conflict' ? 'RECONCILE_CONFLICT' : 'RECONCILE_OK';
        verdictLabel = verdict.outcome;
        verdictNote = `đối soát=${verdict.outcome}`;
        diffLabel = String(verdict.energyDifferenceWh ?? 'null');
      } else {
        event = meterConflict || meterStopWh === null ? 'RECONCILE_CONFLICT' : 'RECONCILE_OK';
        verdictLabel = 'tắt';
        verdictNote = 'đối soát=tắt (ablation: tin meterStop của trụ)';
        diffLabel = '-';
      }
      const beforeReconcile = status;
      status = this.stateMachine.apply(status, event); // #12/#12a hoặc #16/#16a
      await tx
        .update(sessions)
        .set({ status, updatedAt: ctx.receivedAt })
        .where(eq(sessions.id, session.id));
      await this.recordHistory(tx, session.id, beforeReconcile, status, event, ctx.receivedAt, {
        note: verdictNote,
      });
      this.logger.log(
        `tx ${req.transactionId} dừng: meterStop=${req.meterStop} reason=${req.reason ?? '-'} ` +
          `đối soát=${verdictLabel} diff=${diffLabel} → ${status}` +
          (replayed ? ' (StopTransaction phát lại)' : ''),
      );
    });
  }

  // ---------------------------------------------------------------------------
  // StatusNotification — STM-2 phản chiếu, STM-1 #5/#6/#18
  // ---------------------------------------------------------------------------

  async onStatusNotification(req: StatusNotificationRequest, ctx: InboundContext): Promise<void> {
    if (!isConnectorStatus(req.status)) {
      this.logger.warn(`StatusNotification status lạ "${String(req.status)}" — bỏ qua`);
      return;
    }
    let connector: ConnectorRow | null = null;
    if (req.connectorId !== 0) {
      connector = await this.findConnector(ctx.chargePointId, req.connectorId);
      if (!connector) {
        this.logger.warn(
          `StatusNotification cho connector ${req.connectorId} không có trên ${ctx.identity} — bỏ qua`,
        );
        return;
      }
    }
    const previous = connector?.status ?? null;
    const unexpected = !isExpectedTransition(previous, req.status);
    if (unexpected) {
      this.logger.warn(
        `${ctx.identity} c${req.connectorId}: chuyển bất thường ${previous} → ${req.status} (gắn cờ, vẫn ghi)`,
      );
    }

    await this.db.transaction(async (tx) => {
      await tx.insert(connectorStatusEvents).values({
        chargePointId: ctx.chargePointId,
        connectorNo: req.connectorId,
        connectorId: connector?.id ?? null,
        status: req.status,
        errorCode: req.errorCode,
        vendorErrorCode: req.vendorErrorCode ?? null,
        info: req.info ?? null,
        cpTimestamp: req.timestamp ? new Date(req.timestamp) : null,
        receivedAt: ctx.receivedAt,
        unexpectedTransition: unexpected,
      });
      if (!connector) return;
      await tx
        .update(connectors)
        .set({ status: req.status, statusChangedAt: ctx.receivedAt })
        .where(eq(connectors.id, connector.id));

      const session = await this.findOpenSession(tx, connector.id);
      if (!session) return;
      let event: SessionEvent | null = null;
      if (req.status === 'SuspendedEV' || req.status === 'SuspendedEVSE') {
        event = 'STATUS_SUSPENDED';
      } else if (req.status === 'Charging') {
        event =
          session.status === 'orphaned' && !ctx.replay.replayed
            ? 'LIVE_MESSAGE'
            : 'STATUS_CHARGING';
      }
      if (!event || !this.stateMachine.canApply(session.status, event)) return;
      await this.transition(tx, session, event, ctx.receivedAt, this.frameNote(ctx));
      if (event === 'STATUS_SUSPENDED') {
        await tx.insert(sessionPauses).values({
          sessionId: session.id,
          pausedAt: ctx.receivedAt,
          pauseCause: req.status === 'SuspendedEV' ? 'ev' : 'evse',
        });
      } else if (event === 'STATUS_CHARGING') {
        const [open] = await tx
          .select({ id: sessionPauses.id })
          .from(sessionPauses)
          .where(and(eq(sessionPauses.sessionId, session.id), isNull(sessionPauses.resumedAt)))
          .orderBy(desc(sessionPauses.pausedAt))
          .limit(1);
        if (open) {
          await tx
            .update(sessionPauses)
            .set({ resumedAt: ctx.receivedAt })
            .where(eq(sessionPauses.id, open.id));
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Trụ offline — STM-3 #4 kéo theo STM-1 #13–#15
  // ---------------------------------------------------------------------------

  async onStationOffline(chargePointId: number, at: Date): Promise<number> {
    const open = await this.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.chargePointId, chargePointId),
          inArray(sessions.status, [...OFFLINE_AFFECTED]),
        ),
      );
    for (const s of open) {
      // UPDATE sessions.status + dòng lịch sử phải cùng transaction.
      await this.db.transaction((tx) =>
        this.transition(tx, s, 'STATION_OFFLINE', at, 'socket đóng / trụ mất kết nối'),
      );
    }
    if (open.length > 0)
      this.logger.warn(`trụ ${chargePointId} offline: ${open.length} phiên → orphaned`);
    return open.length;
  }

  // ---------------------------------------------------------------------------
  // Đọc
  // ---------------------------------------------------------------------------

  async findByTransactionNo(transactionNo: number): Promise<SessionRow | null> {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.transactionNo, transactionNo))
      .limit(1);
    return row ?? null;
  }

  private async lockTransaction(tx: Tx, transactionNo: number) {
    const [session] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.transactionNo, transactionNo))
      .for('update');
    return session;
  }

  /** Chuỗi Energy.Active.Import.Register của phiên theo cp_timestamp. */
  async getEnergySeries(ex: DbExecutor, sessionId: number): Promise<EnergySample[]> {
    const rows = await ex
      .select({
        cpTimestamp: meterValues.cpTimestamp,
        value: meterValues.value,
        unit: meterValues.unit,
        phase: meterValues.phase,
      })
      .from(meterValues)
      .where(and(eq(meterValues.sessionId, sessionId), eq(meterValues.measurand, ENERGY_MEASURAND)))
      .orderBy(meterValues.cpTimestamp);
    // WP3/T31: reconcile aggregate energy in Wh while preserving original OCPP samples.
    return rows
      .filter((r) => r.phase === null && [null, 'Wh', 'kWh'].includes(r.unit))
      .map((r) => ({
        cpTimestamp: r.cpTimestamp,
        wh: Number(r.value) * (r.unit === 'kWh' ? 1000 : 1),
      }));
  }

  // ---------------------------------------------------------------------------
  // Nội bộ
  // ---------------------------------------------------------------------------

  /**
   * Áp một event lên phiên: UPDATE sessions.status (+ orphaned_at lần đầu sang orphaned) và ghi
   * một dòng session_status_history. `ex` PHẢI là transaction để hai việc cùng thành công/thất bại.
   */
  private async transition(
    ex: DbExecutor,
    session: SessionRow,
    event: SessionEvent,
    at: Date,
    note?: string,
  ): Promise<SessionStatus> {
    const from = session.status;
    const to = this.stateMachine.apply(from, event);
    const patch: Partial<typeof sessions.$inferInsert> = { status: to, updatedAt: at };
    if (to === 'orphaned' && session.orphanedAt === null) {
      patch.orphanedAt = at;
      session.orphanedAt = at;
    }
    await ex.update(sessions).set(patch).where(eq(sessions.id, session.id));
    await this.recordHistory(ex, session.id, from, to, event, at, { note });
    this.logger.log(`tx ${session.transactionNo}: ${from} --${event}--> ${to}`);
    session.status = to;
    return to;
  }

  /** Một dòng session_status_history cho một chuyển state machine đã chấp nhận. */
  private async recordHistory(
    ex: DbExecutor,
    sessionId: number,
    from: SessionStatus | null,
    to: SessionStatus,
    event: SessionEvent,
    at: Date,
    extra: { note?: string | undefined } = {},
  ): Promise<void> {
    await ex.insert(sessionStatusHistory).values({
      sessionId,
      fromStatus: from,
      toStatus: to,
      event,
      actor: STATION_EVENTS.includes(event) ? 'station' : 'system',
      note: extra.note ?? null,
      occurredAt: at,
    });
  }

  /** Dấu vết frame gây ra chuyển trạng thái (để lần ngược về ocpp_message_log). */
  private frameNote(ctx: InboundContext): string {
    return `message_log_id=${ctx.messageLogId}${ctx.replay.replayed ? ' replayed' : ''}`;
  }

  private async reconcileLateSample(
    tx: Tx,
    session: SessionRow,
    ctx: InboundContext,
  ): Promise<void> {
    if (!this.reconciliation.enabled) return; // ablation: không đối soát lại mẫu muộn
    const verdict = await this.evaluateSession(tx, session);
    await this.reconciliation.recordVerdict(tx, session.id, verdict, {
      kind: 'late_sample',
      replayed: ctx.replay.replayed,
    });
    // T132: mẫu muộn lấp kín khe hở đã ghi lúc dừng → ghi thêm bản ghi đóng khe hở.
    await this.reconciliation.recordClosedGaps(tx, session.id, verdict);
    if (session.status === 'reconciled' && verdict.outcome === 'conflict') {
      if (await this.reconciliation.hasSessionDebit(tx, session.id)) {
        this.logger.warn(
          `tx ${session.transactionNo}: mẫu muộn đổi kết luận nhưng đã trừ tiền — giữ reconciled, chỉ ghi record (T13 #19)`,
        );
        return;
      }
      await this.transition(
        tx,
        session,
        'LATE_SAMPLE_CONFLICT',
        ctx.receivedAt,
        `mẫu muộn đổi kết luận đối soát; ${this.frameNote(ctx)}`,
      ); // #19
    }
  }

  private async evaluateSession(ex: DbExecutor, session: SessionRow) {
    const samples = await this.getEnergySeries(ex, session.id);
    return this.reconciliation.evaluate({
      meterStartWh: session.meterStartWh,
      meterStopWh: session.meterStopWh,
      cpStartedAt: session.cpStartedAt,
      cpStoppedAt: session.cpStoppedAt,
      samples,
    });
  }

  /** Mỗi SampledValue một dòng; dedup bằng query vì partition không cho UNIQUE (T11). */
  private async ingestSamples(
    tx: Tx,
    session: SessionRow,
    values: MeterValue[],
    ctx: InboundContext,
  ): Promise<{
    inserted: number;
    skipped: number;
    meterConflict: boolean;
    untrustedClock: boolean;
  }> {
    let inserted = 0;
    let skipped = 0;
    const invalidTimestamp = values.some(
      (value) =>
        !parseChargePointTime(value.timestamp) &&
        value.sampledValue.some(
          (sample) =>
            (sample.measurand ?? ENERGY_MEASURAND) === ENERGY_MEASURAND &&
            !sample.phase &&
            (!sample.unit || sample.unit === 'Wh' || sample.unit === 'kWh'),
        ),
    );
    let conflictingSample = false;
    for (const sample of this.flatten(values, ctx.receivedAt)) {
      const aggregateEnergy =
        sample.measurand === ENERGY_MEASURAND &&
        sample.phase === null &&
        [null, 'Wh', 'kWh'].includes(sample.unit);
      const [dup] = await tx
        .select({
          sameEnergy: aggregateEnergy
            ? sql<boolean>`(${meterValues.value} * CASE WHEN ${meterValues.unit}='kWh' THEN 1000 ELSE 1 END)
                = (${sample.value}::numeric(14,3) * ${sample.unit === 'kWh' ? 1000 : 1})`
            : sql<boolean>`true`,
        })
        .from(meterValues)
        .where(
          and(
            eq(meterValues.sessionId, session.id),
            eq(meterValues.cpTimestamp, sample.cpTimestamp),
            eq(meterValues.measurand, sample.measurand),
            sample.phase === null ? isNull(meterValues.phase) : eq(meterValues.phase, sample.phase),
            aggregateEnergy
              ? or(isNull(meterValues.unit), inArray(meterValues.unit, ['Wh', 'kWh']))
              : sample.unit === null
                ? isNull(meterValues.unit)
                : eq(meterValues.unit, sample.unit),
          ),
        )
        .limit(1);
      if (dup) {
        if (!dup.sameEnergy) conflictingSample = true;
        skipped++;
        continue;
      }
      await tx.insert(meterValues).values({
        sessionId: session.id,
        cpTimestamp: sample.cpTimestamp,
        receivedAt: ctx.receivedAt,
        measurand: sample.measurand,
        value: sample.value,
        unit: sample.unit,
        context: sample.context,
        phase: sample.phase,
        // Phán quyết ReplayDetector của CẢ frame áp cho mọi mẫu trong frame (BM02 F09).
        replayed: ctx.replay.replayed,
        epoch: ctx.epoch,
        messageLogId: ctx.messageLogId,
      });
      inserted++;
    }
    if (invalidTimestamp)
      await this.recordClockIssue(tx, session, ctx, 'tariff_clock_invalid_timestamp');
    if (conflictingSample) await this.recordMeterConflict(tx, session, ctx, 'conflicting_sample');
    return {
      inserted,
      skipped,
      meterConflict: conflictingSample,
      untrustedClock: invalidTimestamp,
    };
  }

  private async recordClockIssue(tx: Tx, session: SessionRow, ctx: InboundContext, reason: string) {
    await tx.insert(sessionStatusHistory).values({
      sessionId: session.id,
      fromStatus: session.status,
      toStatus: session.status,
      event: TARIFF_CLOCK_UNTRUSTED,
      note: `${reason} ${this.frameNote(ctx)}`,
      occurredAt: ctx.receivedAt,
    });
  }

  private async recordMeterConflict(
    tx: Tx,
    session: SessionRow,
    ctx: InboundContext,
    reason: string,
  ) {
    await tx.insert(sessionStatusHistory).values({
      sessionId: session.id,
      fromStatus: session.status,
      toStatus: session.status,
      event: METER_EVIDENCE_CONFLICT,
      note: `${reason} ${this.frameNote(ctx)}`,
      occurredAt: ctx.receivedAt,
    });
    await this.reconciliation.recordMeterEvidenceConflict(
      tx,
      session.id,
      this.frameRef('charging_telemetry', ctx),
      reason,
    );
    if (
      session.status === 'reconciled' &&
      !(await this.reconciliation.hasSessionDebit(tx, session.id))
    )
      await this.transition(tx, session, 'LATE_SAMPLE_CONFLICT', ctx.receivedAt, reason);
  }

  private flatten(values: MeterValue[], receivedAt: Date): FlatSample[] {
    const out: FlatSample[] = [];
    for (const [index, mv] of values.entries()) {
      // T134: GIỮ mẫu điện năng có timestamp không dùng được cho khung giá; đồng hồ của phiên đã bị
      // ingestSamples đánh dấu không tin được. Phần lẻ dài hơn mili giây: cắt tới mili giây. Thiếu
      // múi giờ: không biết trụ ghi giờ nào (đọc là UTC thì giờ địa phương lệch 7 giờ và đối soát
      // thấy khe hở giả), nên lưu mẫu tại giờ CSMS nhận; cộng thứ tự trong bản tin (ms) để các mẫu
      // của cùng một bản tin không trùng mốc. Chỉ ngày giờ không tồn tại mới không lưu được.
      const read = readChargePointTime(mv.timestamp);
      if (!read) continue;
      const cpTimestamp = read.zoned ? read.at : new Date(receivedAt.getTime() + index);
      for (const sv of mv.sampledValue) {
        if (!Number.isFinite(Number(sv.value))) {
          this.logger.warn(
            `SampledValue không phải số: "${sv.value}" (${sv.measurand ?? ENERGY_MEASURAND}) — bỏ qua`,
          );
          continue;
        }
        out.push({
          cpTimestamp,
          // OCPP 1.6: thiếu measurand nghĩa là Energy.Active.Import.Register.
          measurand: sv.measurand ?? ENERGY_MEASURAND,
          value: sv.value,
          unit: sv.unit ?? null,
          context: sv.context ?? null,
          phase: sv.phase ?? null,
        });
      }
    }
    return out;
  }

  private async findConnector(
    chargePointId: number,
    connectorNo: number,
  ): Promise<ConnectorRow | null> {
    const [row] = await this.db
      .select()
      .from(connectors)
      .where(
        and(eq(connectors.chargePointId, chargePointId), eq(connectors.connectorNo, connectorNo)),
      )
      .limit(1);
    return row ?? null;
  }

  /** Phiên còn mở gần nhất trên một súng (để StatusNotification biết phiên nào chịu ảnh hưởng). */
  private async findOpenSession(ex: DbExecutor, connectorId: number): Promise<SessionRow | null> {
    const [row] = await ex
      .select()
      .from(sessions)
      .where(
        and(eq(sessions.connectorId, connectorId), inArray(sessions.status, [...OPEN_STATUSES])),
      )
      .orderBy(desc(sessions.receivedStartedAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * ADR-0012 / T13 mục 4: card_kind quyết payment_mode. Thẻ lạ → vẫn mở phiên với
   * payment_mode = unattributed (chưa biết ai thu tiền; migration 0001), ghi unknown_id_tag.
   * Free vend (thẻ card_kind = free_vend, hoặc idTag trùng charge_points.free_vend_tag) cũng là
   * unattributed (ADR-0012 quyết định 3; giá trị `free` bỏ ở 0009) nhưng KHÔNG ghi unknown_id_tag:
   * operator phân biệt với thẻ lạ qua origin = free_vend.
   *
   * BM02 F22: thẻ có trong sổ nhưng `status` ≠ `active` (blocked / unlinked — STM-8) thì
   * StartTransaction đã diễn ra vẫn được ghi (BR-P06: không bỏ phiên), nhưng KHÔNG phân loại
   * theo card_kind: payment_mode = unattributed, driver_id = null (không gán tiền cho tài xế
   * khi thẻ không Accepted), rfid_card_id giữ lại để operator lần ra thẻ nào.
   */
  private async classifyIdTag(
    ex: Tx,
    chargePointId: number,
    idTag: string,
  ): Promise<{
    origin: (typeof sessions.$inferInsert)['origin'];
    paymentMode: (typeof sessions.$inferInsert)['paymentMode'];
    rfidCardId: number | null;
    driverId: number | null;
    unknown: boolean;
    /** Trạng thái thẻ khi thẻ có trong sổ nhưng không `active`; null nếu không phải trường hợp đó. */
    cardNotAccepted: Exclude<RfidCardStatus, 'active'> | null;
    /** BE-19: thẻ `online` active nhưng không đạt BR-P23/BR-P18 lúc phiên bắt đầu; null nếu đạt/không áp dụng. */
    cardDenied: CardDenyReason | null;
  }> {
    const [card] = await ex
      .select()
      .from(rfidCards)
      .where(eq(rfidCards.cardIdentifier, idTag))
      .limit(1)
      .for('share');
    if (card && card.status !== 'active') {
      return {
        origin: card.cardKind === 'free_vend' ? 'free_vend' : 'rfid',
        paymentMode: 'unattributed',
        rfidCardId: card.id,
        driverId: null,
        unknown: false,
        cardNotAccepted: card.status,
        cardDenied: null,
      };
    }
    if (card) {
      // BE-19 (G8): StartTransaction không bao giờ bị từ chối (phiên đã diễn ra, BR-P06) nhưng
      // không gán cho tài xế một khoản không thu được: thẻ online thiếu tài xế/ví hợp lệ thì
      // unattributed; riêng "dưới mức tối thiểu" vẫn csms_billed vì BR-P18..P23 cho số dư âm
      // sau phiên offline. Cả hai đều có record đối soát card_denied.
      let cardDenied: CardDenyReason | null = null;
      let billable = true;
      if (card.cardKind === 'online') {
        const e = await evaluateOnlineCard(ex, card.driverId, this.policy);
        if (!e.eligible) {
          cardDenied = e.reason;
          billable = isBillableWhenDenied(e.reason);
        }
      }
      // T110: chỉ còn thẻ online (thu qua CSMS) và free_vend (không thu) — hết station_wallet.
      const paymentMode = billable && card.cardKind === 'online' ? 'csms_billed' : 'unattributed';
      return {
        origin: card.cardKind === 'free_vend' ? 'free_vend' : 'rfid',
        paymentMode,
        rfidCardId: card.id,
        driverId: billable ? card.driverId : null,
        unknown: false,
        cardNotAccepted: null,
        cardDenied,
      };
    }
    const [cp] = await ex
      .select({ freeVendTag: chargePoints.freeVendTag })
      .from(chargePoints)
      .where(eq(chargePoints.id, chargePointId))
      .limit(1);
    if (cp?.freeVendTag && cp.freeVendTag === idTag) {
      return {
        origin: 'free_vend',
        paymentMode: 'unattributed',
        rfidCardId: null,
        driverId: null,
        unknown: false,
        cardNotAccepted: null,
        cardDenied: null,
      };
    }
    return {
      origin: 'rfid',
      paymentMode: 'unattributed',
      rfidCardId: null,
      driverId: null,
      unknown: true,
      cardNotAccepted: null,
      cardDenied: null,
    };
  }

  private frameRef(action: string, ctx: InboundContext): FrameRef {
    return {
      action,
      cpTimestamp: ctx.cpTimestamp,
      receivedAt: ctx.receivedAt,
      messageLogId: ctx.messageLogId,
    };
  }
}
