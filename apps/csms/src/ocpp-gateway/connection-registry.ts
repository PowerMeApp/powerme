/**
 * ConnectionRegistry — sổ đăng ký kết nối: identity (serial_number) → client ocpp-rpc, epoch,
 * epoch_opened_at. Port từ `lab/csms-ctl.mjs` (stations Map) + `trace.mjs` (epoch), thêm DB.
 *
 * Vì sao tồn tại:
 *   - ADR-0004 #2: ocpp-rpc không xử lý trụ nối lại cùng identity khi socket cũ còn treo → ở
 *     đây đóng socket cũ (1012) trước khi nhận socket mới.
 *   - T13 mục 6: epoch PHẢI khởi tạo từ DB (`MAX(epoch) + 1` trong charge_point_connections),
 *     không đếm trong RAM — EXP-01 chính là ca CSMS chết, registry mất sạch.
 *   - ADR-0016 D-C (T61): kết nối tách khỏi `lifecycle`. Socket mở/đóng chỉ đặt `is_online` +
 *     `online_changed_at`; lifecycle (hành chính) chỉ chuyển `awaiting_connection → in_service`
 *     (STM-3 #3, không chờ BootNotification — EXP-01 trụ nối lại không gửi Boot) hoặc legacy
 *     `offline → in_service`. `disabled` / `in_service` / ... giữ nguyên: trụ disabled vẫn có thể
 *     online, trụ in_service có thể offline. `close()` KHÔNG đụng lifecycle.
 *
 * Mỗi lần mở = một dòng charge_point_connections (opened_at, remote_address); đóng = closed_at +
 * close_reason. `epoch_opened_at` giữ trong bộ nhớ để ReplayDetector phân loại không cần đọc DB.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DB, Db } from '../db/db.module.js';
import { chargePointConnections, chargePoints, remoteCommands } from '../db/schema/index.js';
import { ChargePointLifecyclePolicy } from '../stations/charge-point-lifecycle-policy.js';
import { recordChargePointLifecycle } from '../stations/charge-point-lifecycle-history.js';
import { dispatchChangeAvailability } from './change-availability.js';
import { loadChargePolicy } from '../sessions/charge-policy.config.js';
import { recoveryHoldsConnector } from '../sessions/availability.js';

/** Phần của RPCServerClient mà registry cần — tối thiểu để test thay bằng stub. */
export interface OcppClientLike {
  readonly identity: string | undefined;
  call(method: string, params?: unknown, options?: Record<string, unknown>): Promise<unknown>;
  close(options?: { code?: number; reason?: string }): Promise<unknown>;
}

export interface Connection {
  identity: string;
  chargePointId: number;
  epoch: number;
  epochOpenedAt: Date;
  client: OcppClientLike;
  remoteAddress: string | null;
}

/** Trạng thái kết nối của một trụ (ADR-0016 D-C) — độc lập với `charge_points.lifecycle`. */
export type ConnectionState = 'online' | 'offline';

/** Mã đóng dùng khi CSMS thay socket cũ bằng socket mới cùng identity. */
export const CLOSE_SUPERSEDED = { code: 1012, reason: 'Thay the boi ket noi moi' } as const;

@Injectable()
export class ConnectionRegistry {
  private readonly logger = new Logger(ConnectionRegistry.name);
  private readonly byIdentity = new Map<string, Connection>();
  private readonly policy = new ChargePointLifecyclePolicy();
  private readonly availabilityUpdates = new Map<string, Promise<string[]>>();

  constructor(@Inject(DB) private readonly db: Db) {}

  /** id trụ theo serial_number, null nếu chưa onboard (auth từ chối 404). */
  async findChargePointId(identity: string): Promise<number | null> {
    const [row] = await this.db
      .select({ id: chargePoints.id })
      .from(chargePoints)
      .where(eq(chargePoints.serialNumber, identity))
      .limit(1);
    return row?.id ?? null;
  }

  async connectorNumbers(chargePointId: number): Promise<number[]> {
    const result = await this.db.$client.query<{ connector_no: number }>(
      'SELECT connector_no FROM connectors WHERE charge_point_id=$1 ORDER BY connector_no',
      [chargePointId],
    );
    return result.rows.map((row) => row.connector_no);
  }

  get(identity: string): Connection | undefined {
    return this.byIdentity.get(identity);
  }

  get size(): number {
    return this.byIdentity.size;
  }

  async syncAvailability(
    chargePointId: number | string,
    identity: string,
    lifecycle: 'disabled' | 'in_service' | 'boot',
    actorUserId: number | string | null,
    expectedEpoch?: number,
    target?: { connectorNo: number; status: 'operative' | 'suspended' },
  ): Promise<string[]> {
    const key = String(chargePointId);
    const prior = this.availabilityUpdates.get(key);
    const next = (prior ?? Promise.resolve([]))
      .catch(() => [])
      .then(async () => {
        const cp = await this.db.$client.query<{ lifecycle: string; site_status: string | null }>(
          `SELECT cp.lifecycle,st.status AS site_status FROM charge_points cp
           LEFT JOIN sites st ON st.id=cp.site_id WHERE cp.id=$1`,
          [chargePointId],
        );
        const current = cp.rows[0]?.lifecycle;
        const siteSuspended = cp.rows[0]?.site_status === 'suspended';
        if (target) {
          if (!current || ['disabled', 'decommissioned'].includes(current)) return [];
        } else if (lifecycle === 'boot') {
          if (current !== 'disabled' && current !== 'in_service') return [];
        } else if (current !== lifecycle) return [];
        const conn = this.get(identity);
        if (expectedEpoch !== undefined && conn?.epoch !== expectedEpoch) return [];
        const rows =
          current === 'in_service' || target
            ? (
                await this.db.$client.query<{
                  connector_no: number;
                  operational_status: 'operative' | 'suspended';
                  protected: boolean;
                  resume_pending: boolean;
                }>(
                  `SELECT c.connector_no,c.operational_status,
                     (c.operational_status='suspended' OR ${recoveryHoldsConnector()}) AS protected,
                     ($3 AND EXISTS (
                       SELECT 1 FROM (
                         SELECT at FROM connector_admin_events WHERE connector_id=c.id AND kind='resume'
                         UNION ALL
                         SELECT e.at FROM site_status_events e JOIN charge_points p ON p.site_id=e.site_id
                           WHERE p.id=c.charge_point_id AND e.to_status='active'
                         UNION ALL
                         SELECT at FROM charge_point_lifecycle_events
                           WHERE charge_point_id=c.charge_point_id AND event='ENABLE'
                       ) e WHERE NOT EXISTS (
                         SELECT 1 FROM remote_commands cmd WHERE cmd.charge_point_id=c.charge_point_id
                           AND cmd.connector_no IN (0,c.connector_no) AND cmd.action='ChangeAvailability'
                           AND cmd.payload->>'type'='Operative' AND cmd.sent_at >= e.at
                           AND cmd.status='accepted' AND cmd.error IS DISTINCT FROM 'scheduled'
                       )
                     )) AS resume_pending
                   FROM connectors c WHERE c.charge_point_id=$1
                     AND ($2::smallint IS NULL OR c.connector_no=$2) ORDER BY c.connector_no`,
                  [chargePointId, target?.connectorNo ?? null, lifecycle === 'boot'],
                )
              ).rows
            : [];
        // A station-wide Operative command would briefly reopen protected guns.
        if (target && rows[0]?.operational_status !== target.status) return [];
        const boot = lifecycle === 'boot' && current === 'in_service';
        const commands =
          boot || target || rows.some((row) => row.protected || siteSuspended)
            ? rows
                .filter((row) => !boot || siteSuspended || row.protected || row.resume_pending)
                .map((row) => ({
                  connectorId: row.connector_no,
                  type: row.protected || siteSuspended ? 'Inoperative' : 'Operative',
                }))
            : [{ connectorId: 0, type: current === 'disabled' ? 'Inoperative' : 'Operative' }];
        const warnings: string[] = [];
        if (target?.status === 'operative' && siteSuspended) warnings.push('site_suspended');
        if (target?.status === 'operative' && rows[0]?.protected)
          warnings.push('connector_held_for_recovery');
        for (const payload of commands) {
          const [entry] = await this.db
            .insert(remoteCommands)
            .values({
              chargePointId: sql`${chargePointId}::bigint`,
              connectorNo: payload.connectorId,
              action: 'ChangeAvailability',
              payload,
              status: 'sent',
              sentAt: sql`now()`,
              requestedBy: sql`${actorUserId}::bigint`,
            })
            .returning({ id: remoteCommands.id });
          const status = await dispatchChangeAvailability(
            this.db,
            entry!.id,
            conn && this.get(identity) === conn ? conn.client : undefined,
            loadChargePolicy().commandTimeoutMs,
          );
          if (status !== 'accepted') warnings.push(`change_availability_${status}`);
        }
        return [...new Set(warnings)];
      });
    this.availabilityUpdates.set(key, next);
    try {
      return await next;
    } finally {
      if (this.availabilityUpdates.get(key) === next) this.availabilityUpdates.delete(key);
    }
  }

  /**
   * Mở epoch mới cho trụ. Đóng socket cũ cùng identity nếu còn. `openedAt` chỉ để test tích hợp
   * phát lại trace với mốc thời gian thật; app dùng mặc định `new Date()`.
   */
  async open(
    identity: string,
    client: OcppClientLike,
    opts: { remoteAddress?: string | null; openedAt?: Date } = {},
  ): Promise<Connection> {
    const chargePointId = await this.findChargePointId(identity);
    if (chargePointId === null)
      throw new Error(`Trụ "${identity}" chưa đăng ký trong charge_points`);
    const openedAt = opts.openedAt ?? new Date();

    const old = this.byIdentity.get(identity);
    if (old && old.client !== client) {
      this.logger.warn(
        `${identity} nối lại khi kết nối cũ (epoch ${old.epoch}) còn treo — đóng kết nối cũ`,
      );
      this.byIdentity.delete(identity);
      await this.markClosed(old, openedAt, `${CLOSE_SUPERSEDED.code} superseded`);
      await old.client.close(CLOSE_SUPERSEDED).catch(() => undefined);
    }

    const epoch = await this.db.transaction(async (tx) => {
      const [point] = await tx
        .select({ lifecycle: chargePoints.lifecycle })
        .from(chargePoints)
        .where(eq(chargePoints.id, chargePointId))
        .for('update');
      if (!point || point.lifecycle === 'decommissioned') throw new Error('Charge point retired');
      const lifecycle = this.policy.canApply(point.lifecycle, 'FIRST_CONNECT')
        ? this.policy.transition(point.lifecycle, 'FIRST_CONNECT')
        : point.lifecycle === 'offline'
          ? 'in_service'
          : point.lifecycle;
      const [agg] = await tx
        .select({ max: sql<number>`coalesce(max(${chargePointConnections.epoch}), 0)` })
        .from(chargePointConnections)
        .where(eq(chargePointConnections.chargePointId, chargePointId));
      const next = Number(agg?.max ?? 0) + 1;
      await tx.insert(chargePointConnections).values({
        chargePointId,
        epoch: next,
        openedAt,
        remoteAddress: opts.remoteAddress ?? null,
      });
      await tx
        .update(chargePoints)
        .set({
          currentEpoch: next,
          // STM-3 #3 (FIRST_CONNECT) + legacy offline → in_service; các lifecycle khác giữ nguyên.
          lifecycle,
          isOnline: true,
          onlineChangedAt: openedAt,
          lastMessageAt: openedAt,
          updatedAt: openedAt,
        })
        .where(eq(chargePoints.id, chargePointId));
      if (lifecycle !== point.lifecycle) {
        await recordChargePointLifecycle(tx, {
          chargePointId,
          from: point.lifecycle,
          to: lifecycle,
          event: 'FIRST_CONNECT',
          at: openedAt,
        });
      }
      return next;
    });

    const conn: Connection = {
      identity,
      chargePointId,
      epoch,
      epochOpenedAt: openedAt,
      client,
      remoteAddress: opts.remoteAddress ?? null,
    };
    this.byIdentity.set(identity, conn);
    this.logger.log(`▶ ${identity} kết nối (epoch ${epoch}, ${opts.remoteAddress ?? 'địa chỉ ?'})`);
    return conn;
  }

  /**
   * Socket đóng. Trả về Connection vừa đóng nếu đó là kết nối hiện hành (để gateway kéo phiên
   * sang orphaned); null nếu là socket cũ đã bị thay thế (đã xử lý lúc open).
   */
  async close(
    client: OcppClientLike,
    opts: { code?: number; reason?: string; closedAt?: Date } = {},
  ): Promise<Connection | null> {
    const identity = client.identity;
    if (!identity) return null;
    const conn = this.byIdentity.get(identity);
    if (!conn || conn.client !== client) return null;
    this.byIdentity.delete(identity);
    const closedAt = opts.closedAt ?? new Date();
    await this.markClosed(conn, closedAt, `${opts.code ?? '?'} ${opts.reason ?? ''}`.trim());
    await this.db
      .update(chargePoints)
      .set({ isOnline: false, onlineChangedAt: closedAt, updatedAt: closedAt })
      .where(eq(chargePoints.id, conn.chargePointId));
    this.logger.warn(
      `■ ${identity} ngắt (epoch ${conn.epoch}, ${opts.code ?? '?'} ${opts.reason ?? ''})`,
    );
    return conn;
  }

  /** Cập nhật last_message_at — mỗi CALL chiều vào (STM-3 mục 3.4). */
  async touch(conn: Connection, at: Date): Promise<void> {
    await this.db
      .update(chargePoints)
      .set({ lastMessageAt: at })
      .where(eq(chargePoints.id, conn.chargePointId));
  }

  private async markClosed(conn: Connection, closedAt: Date, closeReason: string): Promise<void> {
    await this.db
      .update(chargePointConnections)
      .set({ closedAt, closeReason })
      .where(
        and(
          eq(chargePointConnections.chargePointId, conn.chargePointId),
          eq(chargePointConnections.epoch, conn.epoch),
          isNull(chargePointConnections.closedAt),
        ),
      );
  }

  /** Epoch gần nhất đã ghi trong DB (để kiểm tra / quan sát). */
  async latestEpoch(chargePointId: number): Promise<number> {
    const [row] = await this.db
      .select({ epoch: chargePointConnections.epoch })
      .from(chargePointConnections)
      .where(eq(chargePointConnections.chargePointId, chargePointId))
      .orderBy(desc(chargePointConnections.epoch))
      .limit(1);
    return row?.epoch ?? 0;
  }
}
