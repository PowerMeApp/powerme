/**
 * T253 phần C (BR-P67, ADR-0029) — chốt phí chiếm chỗ và trừ vào ví.
 *
 * `sweep` chạy trong `ChargeRecoveryService.tick()` (mỗi 10 s, sau `settlement.retryPending()`), không
 * gắn vào luồng bản tin OCPP: mốc giờ lấy từ dữ liệu đã lưu (giờ CSMS nhận), nên phiên quyết toán muộn
 * vẫn tính đúng.
 *
 * - Ứng viên: snapshot `idle_fee_vnd IS NULL` của phiên ĐÃ có `charging_statements` (phiên chưa quyết
 *   toán, phiên lạ, phiên miễn phí thì chưa xét).
 * - Mỗi phiên một transaction: `sessions FOR UPDATE` → `session_tariff_snapshots FOR UPDATE` → đọc lại
 *   → `resolveIdleWindow` → nếu `closed` thì ghi. Phí > 0: `CreditLedgerService.post('idle_fee')` (khoá
 *   `credit_accounts`). Thứ tự phiên → snapshot → ví, cùng chiều quyết toán (phiên → job → ví). Đóng tài
 *   khoản chỉ đọc snapshot. Không tích điểm, không hoá đơn; ví thiếu thì số dư âm (`in_shortfall`).
 * - Ví đã đóng (không nên xảy ra: `connector_not_released` chặn đóng) → chốt 0 đồng `account_closed`.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { LedgerPostRejected } from '../billing/billing-errors.js';
import { CreditLedgerService } from '../billing/credit-ledger.service.js';
import { DB, Db } from '../db/db.module.js';
import { chargeTransaction } from './charge-sql.js';
import { idleFee } from './idle-fee.js';
import { IDLE_TIMEOUT_MIN, resolveIdleWindow, type IdleWindow } from './idle-window.js';
import { loadSessionIdleSchedule } from './session-tariff-snapshot.js';

export type IdleSweepOutcome = 'charged' | 'zero' | 'open' | 'skipped';

export interface IdleSweepResult {
  charged: number;
  zero: number;
  open: number;
  skipped: number;
  failed: number;
}

interface SessionRow {
  driver_id: string | null;
  connector_id: string;
  charge_point_id: string;
  connector_no: number;
  received_started_at: Date;
  received_stopped_at: Date | null;
  delivered_offline: boolean;
  stop_reason: string | null;
  connector_type: string;
}

@Injectable()
export class IdleFeeService {
  private readonly logger = new Logger(IdleFeeService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: CreditLedgerService,
  ) {}

  /** Một vòng quét. Lỗi một phiên không chặn phiên khác. */
  async sweep(now: Date = new Date(), limit = 500): Promise<IdleSweepResult> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('invalid_sweep_limit');
    const { rows } = await this.db.$client.query<{ session_id: string }>(
      `SELECT n.session_id::text AS session_id FROM session_tariff_snapshots n
       WHERE n.idle_fee_vnd IS NULL
         AND EXISTS (SELECT 1 FROM charging_statements cs WHERE cs.session_id = n.session_id)
       ORDER BY n.session_id LIMIT $1`,
      [limit],
    );
    if (rows.length === limit)
      this.logger.warn(
        `T253 idle-fee sweep reached limit=${limit}; remaining sessions wait for the next tick`,
      );
    const result: IdleSweepResult = { charged: 0, zero: 0, open: 0, skipped: 0, failed: 0 };
    for (const row of rows) {
      try {
        result[await this.settleOne(Number(row.session_id), now)]++;
      } catch (error) {
        result.failed++;
        const code =
          error && typeof error === 'object' && 'code' in error ? String(error.code) : 'error';
        this.logger.error(`T253 idle-fee failed: session=${row.session_id} code=${code}`);
      }
    }
    return result;
  }

  /** Chốt phí chiếm chỗ của một phiên nếu cửa sổ đã đóng. */
  async settleOne(sessionId: number, now: Date = new Date()): Promise<IdleSweepOutcome> {
    return chargeTransaction(this.db, async (c) => {
      const s = (
        await c.query<SessionRow>(
          `SELECT s.driver_id::text AS driver_id, s.connector_id::text AS connector_id,
             s.charge_point_id::text AS charge_point_id, s.connector_no, s.received_started_at,
             s.received_stopped_at, s.delivered_offline, s.stop_reason,
             k.connector_type::text AS connector_type
           FROM sessions s JOIN connectors k ON k.id = s.connector_id
           WHERE s.id = $1 FOR UPDATE OF s`,
          [sessionId],
        )
      ).rows[0];
      if (!s) return 'skipped';
      const snap = (
        await c.query<{ pending: boolean }>(
          `SELECT idle_fee_vnd IS NULL AS pending FROM session_tariff_snapshots
           WHERE session_id = $1 FOR UPDATE`,
          [sessionId],
        )
      ).rows[0];
      if (!snap?.pending) return 'skipped';
      const statement = (
        await c.query<{ driver_id: string }>(
          'SELECT driver_id::text AS driver_id FROM charging_statements WHERE session_id = $1',
          [sessionId],
        )
      ).rows[0];
      if (!statement || !s.received_stopped_at) return 'skipped';
      const fee = await loadSessionIdleSchedule(c, sessionId);
      if (!fee) return 'skipped';

      const window = resolveIdleWindow({
        now,
        receivedStoppedAt: s.received_stopped_at,
        deliveredOffline: s.delivered_offline,
        stopReason: s.stop_reason,
        connectorType: s.connector_type,
        connectorNo: s.connector_no,
        schedule: fee.schedule,
        onAc: fee.onAc,
        ...(await this.evidence(c, sessionId, s)),
      });
      if (window.state === 'open') return 'open';

      const amount = idleFee(window.minutes, fee.schedule);
      if (amount === 0) {
        await this.close(c, sessionId, window, 0, null, window.reason);
        return 'zero';
      }
      const account = (
        await c.query<{ id: string }>('SELECT id FROM credit_accounts WHERE driver_id = $1', [
          statement.driver_id,
        ])
      ).rows[0];
      if (!account) throw new Error('credit_account_missing');
      try {
        const debit = await this.ledger.post(c, Number(account.id), 'idle_fee', -amount, {
          sessionId,
        });
        await this.close(c, sessionId, window, amount, debit.id, window.reason);
        return 'charged';
      } catch (error) {
        if (!(error instanceof LedgerPostRejected) || error.reason !== 'account_closed')
          throw error;
        // `post` từ chối trước câu SQL nào, transaction vẫn dùng được.
        this.logger.warn(`T253 idle-fee waived: session=${sessionId} reason=account_closed`);
        await this.close(c, sessionId, window, 0, null, 'account_closed');
        return 'zero';
      }
    });
  }

  /** Dữ liệu OCPP đã lưu, giới hạn trong khoảng có thể ảnh hưởng tới cửa sổ (≤ 24 giờ sau dừng). */
  private async evidence(c: PoolClient, sessionId: number, s: SessionRow) {
    const horizon = new Date(s.received_stopped_at!.getTime() + (IDLE_TIMEOUT_MIN + 1) * 60_000);
    const statuses = (
      await c.query<{ connector_no: number; status: string; received_at: Date }>(
        `SELECT connector_no, status::text AS status, received_at FROM connector_status_events
         WHERE charge_point_id = $1 AND connector_no IN ($2, 0)
           AND received_at >= $3 AND received_at <= $4
         ORDER BY received_at, id`,
        [s.charge_point_id, s.connector_no, s.received_started_at, horizon],
      )
    ).rows.map((r) => ({
      connectorNo: r.connector_no,
      status: r.status,
      receivedAt: r.received_at,
    }));
    const soc = (
      await c.query<{ value: string }>(
        `SELECT value::text AS value FROM meter_values
         WHERE session_id = $1 AND measurand = 'SoC'
         ORDER BY received_at DESC, id DESC LIMIT 1`,
        [sessionId],
      )
    ).rows[0];
    // Epoch chưa ghi closed_at (CSMS tắt đột ngột): lúc nhận bản tin cuối của epoch, kể từ lúc phiên
    // bắt đầu, không chặn trên bằng horizon (`resolveIdleWindow` cần biết trụ còn sống tới đâu). Lấy
    // thêm epoch đầu tiên mở sau horizon: nó cho biết epoch trước đã bị thay.
    const connections = (
      await c.query<{ opened_at: Date; closed_at: Date | null; last_message_at: Date | null }>(
        `SELECT k.opened_at, k.closed_at,
           CASE WHEN k.closed_at IS NULL THEN (
             SELECT m.received_at FROM ocpp_message_log m
             WHERE m.charge_point_id = k.charge_point_id AND m.epoch = k.epoch
               AND m.direction = 'in' AND m.received_at >= $2
             ORDER BY m.received_at DESC LIMIT 1)
           END AS last_message_at
         FROM charge_point_connections k
         WHERE k.charge_point_id = $1 AND (k.closed_at IS NULL OR k.closed_at >= $2)
           AND (k.opened_at <= $3 OR k.epoch = (
             SELECT min(n.epoch) FROM charge_point_connections n
             WHERE n.charge_point_id = $1 AND n.opened_at > $3))
         ORDER BY k.opened_at, k.epoch`,
        [s.charge_point_id, s.received_started_at, horizon],
      )
    ).rows.map((r) => ({
      openedAt: r.opened_at,
      closedAt: r.closed_at,
      lastMessageAt: r.last_message_at,
    }));
    const next = (
      await c.query<{ at: Date }>(
        `SELECT received_started_at AS at FROM sessions
         WHERE connector_id = $1 AND id <> $2 AND received_started_at > $3
         ORDER BY received_started_at LIMIT 1`,
        [s.connector_id, sessionId, s.received_started_at],
      )
    ).rows[0];
    return {
      statuses,
      lastSoc: soc ? Number(soc.value) : null,
      connections,
      nextSessionStartedAt: next?.at ?? null,
    };
  }

  private async close(
    c: PoolClient,
    sessionId: number,
    window: Extract<IdleWindow, { state: 'closed' }>,
    amount: number,
    debitId: number | null,
    reason: string,
  ): Promise<void> {
    await c.query(
      `UPDATE session_tariff_snapshots SET idle_minutes = $2, idle_fee_vnd = $3,
         idle_end_reason = $4, delivery_ended_at = $5, idle_ended_at = $6, idle_debit_id = $7,
         updated_at = now()
       WHERE session_id = $1`,
      [sessionId, window.minutes, amount, reason, window.deliveryEndedAt, window.endedAt, debitId],
    );
  }
}
