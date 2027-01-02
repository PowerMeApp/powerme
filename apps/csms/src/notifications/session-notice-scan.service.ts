/**
 * T271-B (BR-P68, ADR-0033) — vòng quét `session-notice-scan`: tự đưa 4 loại thông báo theo phiên vào
 * hàng đợi của phần A. Việc nền của `BackgroundWorkRunner`; KHÔNG gắn vào luồng bản tin OCPP hay
 * `ChargeRecoveryService.tick()`, nên lỗi ở đây không chạm dừng sạc, quyết toán hay phí chiếm chỗ.
 *
 * - Phiên cần xét: phiên **mới nhất của mỗi súng** có tài xế, chưa dừng (bắt đầu trong 48 giờ) hoặc đã
 *   dừng trong 24 giờ 31 phút (cửa sổ chiếm chỗ không mở quá 24 giờ, hạn gửi 30 phút). Phiên cũ hơn
 *   trên cùng súng không còn sinh thông báo (đã có phiên kế tiếp). Index: PK `connectors` +
 *   `sessions_connector_id_received_started_at_idx`; không quét lịch sử.
 * - Không bỏ đói: con trỏ theo `connectors.id` giữ trong RAM; mỗi `runDue` xét tối đa `limit` phiên,
 *   hết danh sách thì về đầu và trả `< limit`. Phiên có hẹn giờ (`kickAt` tới mốc kế tiếp) xét trước.
 * - Mỗi phiên: đọc (`loadIdleProgress`, không transaction) → `planSessionNotices` → đọc các
 *   `(kind, episode_at)` đã có → chỉ khi có mốc mới mới mở tx ngắn: `lock_timeout` 2 s, đọc lại,
 *   `enqueue` (thiết bị đăng ký không muộn hơn mốc), COMMIT, `kick()`.
 * - Máy đăng nhập muộn không nhận mốc cũ: đã có dòng nào của (phiên, loại, `episode_at`) thì không thêm,
 *   và chỉ thiết bị có `created_at` ≤ mốc. Hai tiến trình quét chồng nhau tính ra cùng tập thiết bị nên
 *   `ON CONFLICT DO NOTHING` của phần A gộp lại.
 * - INSERT có FK tới `sessions` (khoá `FOR KEY SHARE`, xung đột với `FOR UPDATE` của quyết toán): tx chỉ
 *   có SELECT + INSERT, `lock_timeout` 2 s; quyết toán giữ khoá thì lượt này bỏ, lượt sau làm lại.
 * - Lỗi một phiên không chặn phiên khác; log chỉ id phiên và mã lỗi.
 */
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BackgroundWork, BackgroundWorkRunner } from '../billing/background-work.js';
import { DB, Db } from '../db/db.module.js';
import { NotificationService, type NotificationItem } from './notification.service.js';
import { planSessionNotices, type PlannedNotice } from './session-notice-plan.js';
import {
  loadNoticeProgress,
  NOTICE_SESSION_COLUMNS,
  noticeSession,
  SESSION_NOTICE_CLOCK,
  type NoticeClock,
  type NoticeSessionRow,
} from './session-notice-source.js';

export const SESSION_NOTICE_SCAN_WORK = 'session-notice-scan';
const OPEN_MAX_AGE = '48 hours';
const STOPPED_MAX_AGE = '24 hours 31 minutes';

type Querier = Pick<PoolClient, 'query'>;

const CANDIDATES_SQL = `SELECT k.id::text AS cursor, ${NOTICE_SESSION_COLUMNS}
  FROM connectors k
  JOIN LATERAL (SELECT * FROM sessions x WHERE x.connector_id = k.id
                ORDER BY x.received_started_at DESC, x.id DESC LIMIT 1) s ON true
  JOIN charge_points cp ON cp.id = s.charge_point_id JOIN sites st ON st.id = cp.site_id
  LEFT JOIN session_ev_charging_needs n ON n.session_id = s.id
  WHERE s.driver_id IS NOT NULL AND (%WHERE%)
    AND ((s.received_stopped_at IS NULL AND s.received_started_at > $1::timestamptz - interval '${OPEN_MAX_AGE}')
      OR s.received_stopped_at > $1::timestamptz - interval '${STOPPED_MAX_AGE}')
  ORDER BY k.id LIMIT $3`;

type Candidate = NoticeSessionRow & { cursor: string };

@Injectable()
export class SessionNoticeScanService implements BackgroundWork, OnModuleInit {
  readonly name = SESSION_NOTICE_SCAN_WORK;
  private readonly logger = new Logger(SessionNoticeScanService.name);
  private cursor = '0';
  /** Phiên → lúc nên xét lại (mốc kế tiếp). */
  private readonly wakeups = new Map<number, Date>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly notifications: NotificationService,
    @Inject(SESSION_NOTICE_CLOCK) private readonly clock: NoticeClock,
    @Optional() private readonly runner?: BackgroundWorkRunner,
  ) {}

  onModuleInit(): void {
    this.runner?.register(this);
  }

  async runDue(limit: number, signal: AbortSignal): Promise<number> {
    const now = this.clock();
    const pool = this.db.$client;
    // 1. Phiên có hẹn giờ đã tới.
    const woken = [...this.wakeups]
      .filter(([, at]) => at.getTime() <= now.getTime())
      .map(([id]) => id)
      .slice(0, limit);
    for (const id of woken) this.wakeups.delete(id);
    const rows: Candidate[] = woken.length
      ? (
          await pool.query<Candidate>(
            CANDIDATES_SQL.replace('%WHERE%', 's.id = ANY($2::bigint[])'),
            [now, woken, limit],
          )
        ).rows
      : [];
    // 2. Tiếp theo con trỏ.
    let wrapped = false;
    const room = limit - rows.length;
    if (room > 0) {
      const next = (
        await pool.query<Candidate>(CANDIDATES_SQL.replace('%WHERE%', 'k.id > $2::bigint'), [
          now,
          this.cursor,
          room,
        ])
      ).rows;
      if (next.length < room) {
        this.cursor = '0';
        wrapped = true;
      } else this.cursor = next.at(-1)!.cursor;
      const seen = new Set(rows.map((r) => r.id));
      rows.push(...next.filter((r) => !seen.has(r.id)));
    }
    for (const r of rows) {
      if (signal.aborted) break;
      try {
        await this.scanOne(r, now);
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : 'error';
        this.logger.warn(
          JSON.stringify({ event: 'session_notice_scan_failed', session_id: Number(r.id), code }),
        );
      }
    }
    // Hết danh sách: trả < limit để runner dừng lượt này (lượt sau bắt đầu lại từ đầu).
    return wrapped ? Math.min(rows.length, limit - 1) : limit;
  }

  /** Xét một phiên. Trả số dòng mới trong hàng đợi. */
  async scanOne(r: NoticeSessionRow, now: Date = this.clock()): Promise<number> {
    const pool = this.db.$client;
    const sessionId = Number(r.id);
    const s = noticeSession(r);
    const progress = await loadNoticeProgress(pool, r, now);
    const { due, wakeAt } = planSessionNotices(s, progress, now);
    if (wakeAt) this.wakeAt(sessionId, wakeAt, now);
    if (due.length === 0) return 0;
    const fresh = await this.missing(pool, sessionId, due);
    if (fresh.length === 0) return 0;

    const c = await pool.connect();
    let inserted = 0;
    try {
      await c.query('BEGIN');
      await c.query(`SET LOCAL lock_timeout = '2s'`);
      const items = (await this.missing(c, sessionId, fresh)).map((n): NotificationItem => ({
        sessionId,
        driverId: Number(r.driver_id),
        kind: n.kind,
        episodeAt: n.episodeAt,
        noticeAt: n.at,
        title: n.content.title,
        body: n.content.body,
        expiresAt: n.expiresAt,
        email: n.email,
        devicesRegisteredBy: n.at,
      }));
      if (items.length) inserted = await this.notifications.enqueue(c, items);
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    if (inserted > 0) this.notifications.kick();
    return inserted;
  }

  /** Các mốc chưa có dòng nào của (phiên, loại, `episode_at`). */
  private async missing(c: Querier, sessionId: number, due: PlannedNotice[]) {
    const have = new Set(
      (
        await c.query<{ k: string }>(
          `SELECT DISTINCT kind || '@' || (extract(epoch FROM episode_at) * 1000)::bigint AS k
           FROM session_notifications WHERE session_id = $1`,
          [sessionId],
        )
      ).rows.map((x) => x.k),
    );
    return due.filter((n) => !have.has(`${n.kind}@${n.episodeAt.getTime()}`));
  }

  private wakeAt(sessionId: number, at: Date, now: Date): void {
    const prev = this.wakeups.get(sessionId);
    if (prev && prev.getTime() <= at.getTime()) return;
    this.wakeups.set(sessionId, at);
    // Runner dùng đồng hồ JS: chuyển "sau bao lâu" theo đồng hồ của vòng quét.
    this.runner?.kickAt(
      this.name,
      new Date(Date.now() + Math.max(0, at.getTime() - now.getTime())),
    );
  }
}
