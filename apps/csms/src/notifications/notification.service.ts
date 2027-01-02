/**
 * Hàng đợi gửi push / email cho phiên sạc (T271-A, migration 0059, ADR-0033).
 *
 * Vì sao tồn tại: thông báo chỉ để nhắc, gửi lỗi không được làm hỏng việc dừng sạc hay trừ tiền, và
 * không được gửi trùng kể cả khi CSMS khởi động lại. Nên:
 *
 * - `enqueue` chỉ INSERT trong transaction của người gọi (`ON CONFLICT DO NOTHING` trên khoá chống
 *   trùng); không gọi FCM / SMTP ở đó. Phần B (`session-notice-scan.service.ts`) gọi; phần A không tự tạo thông báo.
 * - Việc nền `session-notification-send` (`BackgroundWorkRunner`, giữ chỗ có hạn `billing/due-rows.ts`):
 *   tx ngắn kiểm lại trước khi gửi → gọi nhà cung cấp NGOÀI transaction → tx2 `lockLeased` ghi kết quả,
 *   chỉ khi dòng vẫn `pending`. Không gắn vào `ChargeRecoveryService.tick()`.
 * - 4 làn `runLeasedBatch` chạy song song: một dòng chậm (timeout 8 s) chỉ chặn làn của nó.
 * - Thử lại tối đa 4 lượt, chờ 30 s / 1 phút / 2 phút (429: ít nhất 60 s, tôn trọng `Retry-After`).
 *   Lượt kế rơi sau `expires_at` hoặc hết lượt → `failed` kèm mã lỗi cuối. `expired` = tới lượt gửi
 *   mà đã quá hạn (không gọi nhà cung cấp).
 *
 * Giới hạn: CSMS sập đúng lúc FCM / SMTP đã nhận mà chưa ghi DB thì dòng được gửi lại khi hết lease.
 * Push có `tag` theo phiên nên máy chỉ hiện một dòng; email có thể lặp.
 *
 * Log chỉ có id dòng, kênh, trạng thái, mã lỗi: không mã Firebase, email, khoá, nội dung lỗi thô.
 */
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BackgroundWork, BackgroundWorkRunner } from '../billing/background-work.js';
import { BACKGROUND_WORK_CONFIG, BackgroundWorkConfig } from '../billing/background-work.config.js';
import { LeasedRow, lockLeased, runLeasedBatch } from '../billing/due-rows.js';
import { MailUnavailableError, type MailSender } from '../common/mailer.js';
import { DB, Db } from '../db/db.module.js';
import type { PushResult, PushSender } from './fcm-client.js';
import { NOTIFICATION_CONFIG, NotificationConfig } from './notification.config.js';
import { activeDeviceSql, revokeDevice } from './push-devices.js';

export const NOTIFICATION_SEND_WORK = 'session-notification-send';
export const PUSH_SENDER = Symbol('PUSH_SENDER');
export const MAIL_SENDER = Symbol('MAIL_SENDER');
/** T271-B: kiểm lại phiên ngay trước mỗi lần gửi (`session-notice-guard.ts`). Không có → gửi như phần A. */
export const NOTIFICATION_GUARD = Symbol('NOTIFICATION_GUARD');

export const NOTIFICATION_MAX_ATTEMPTS = 4;
/** Chờ sau lượt 1, 2, 3 (lượt 4 là cuối). */
export const NOTIFICATION_RETRY_DELAYS_MS = [30_000, 60_000, 120_000] as const;
const RATE_LIMIT_MIN_MS = 60_000;
const LANES = 4;
const MIN_LEASE_MS = 60_000;

export type NotificationKind =
  'target_soc_reached' | 'charging_ended' | 'idle_grace_ending' | 'idle_fee_started';
const KINDS: readonly string[] = [
  'target_soc_reached',
  'charging_ended',
  'idle_grace_ending',
  'idle_fee_started',
];

export interface NotificationItem {
  sessionId: number;
  driverId: number;
  kind: NotificationKind;
  /** Lần ngừng sạc mà thông báo thuộc về (khoá chống trùng). */
  episodeAt: Date;
  /** Mốc thật của sự kiện; cũng là phần sau `@` của `notice_key`. */
  noticeAt: Date;
  title: string;
  body: string;
  expiresAt: Date;
  /** Thêm một dòng email (ngừng sạc, bắt đầu tính phí). */
  email: boolean;
  /**
   * T271-B: chỉ thiết bị đăng ký (`created_at`) không muộn hơn mốc này, để máy đăng nhập sau mốc không
   * nhận lại mốc cũ. Không truyền = mọi thiết bị còn hiệu lực (phần A).
   */
  devicesRegisteredBy?: Date;
}

/** Dòng đang được gửi, đưa cho `NotificationGuard`. */
export interface GuardRow {
  id: number;
  sessionId: number;
  kind: NotificationKind;
  channel: 'push' | 'email';
  episodeAt: Date;
  noticeAt: Date;
  expiresAt: Date;
}

export type GuardDecision =
  | { action: 'send' }
  /** Gửi với nội dung / mốc mới (soạn lại lúc gửi). */
  | { action: 'rewrite'; title: string; body: string; noticeAt: Date; expiresAt: Date }
  | { action: 'stop'; status: 'cancelled' | 'expired'; reason: string | null }
  /** Chưa tới lúc: giữ `pending`, dời mốc, không tính vào `attempt_count`. `delayMs` tính từ lúc này. */
  | { action: 'defer'; noticeAt: Date; expiresAt: Date; delayMs: number };

/**
 * T271-B: điểm nối kiểm lại trước khi gửi. Chạy trong tx ngắn đầu của `deliver`, sau khi dòng đã khoá
 * theo lease; chỉ được đọc. Ném lỗi → tx ROLLBACK, dòng giữ lease rồi thử lại như mọi lỗi khác.
 */
export interface NotificationGuard {
  check(c: Pick<PoolClient, 'query'>, row: GuardRow): Promise<GuardDecision>;
}

/** Khoá `data.notice_key`, trùng khoá `key` của `progress` (T253-D): `<kind>@<ISO notice_at>`. */
export function noticeKey(kind: string, noticeAt: Date): string {
  return `${kind}@${noticeAt.toISOString()}`;
}

const RESERVED_TLDS = ['test', 'example', 'invalid', 'localhost'];
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];

/** Tên miền dành riêng (RFC 2606 / 6761): không gửi, để dữ liệu demo không làm khoá hộp thư gửi. */
export function isReservedEmailDomain(email: string): boolean {
  const domain = email
    .slice(email.lastIndexOf('@') + 1)
    .toLowerCase()
    .replace(/\.$/, '');
  if (RESERVED_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return true;
  return RESERVED_TLDS.includes(domain.split('.').pop() ?? '');
}

interface CheckedRow {
  id: string;
  session_id: string;
  kind: string;
  channel: 'push' | 'email';
  device_id: string | null;
  title: string;
  body: string;
  notice_at: Date;
  episode_at: Date;
  expires_at: Date;
  expired: boolean;
  ttl_s: number;
  account_status: string;
  email: string;
  registration_kind: 'fid' | 'token' | null;
  registration_id: string | null;
  device_ok: boolean | null;
}

type Stop = { status: 'expired' | 'cancelled' | 'skipped'; reason: string | null };
type Outcome = PushResult;

@Injectable()
export class NotificationService implements BackgroundWork, OnModuleInit {
  readonly name = NOTIFICATION_SEND_WORK;
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(NOTIFICATION_CONFIG) private readonly config: NotificationConfig,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Optional() @Inject(PUSH_SENDER) private readonly push?: PushSender | null,
    @Optional() private readonly runner?: BackgroundWorkRunner,
    @Optional() @Inject(BACKGROUND_WORK_CONFIG) private readonly workConfig?: BackgroundWorkConfig,
    @Optional() @Inject(NOTIFICATION_GUARD) private readonly guard?: NotificationGuard | null,
  ) {}

  /** Luôn đăng ký, kể cả khi `BILLING_WORKER_ENABLED=false` (billing/CLAUDE.md). */
  onModuleInit(): void {
    this.runner?.register(this);
  }

  get pushEnabled(): boolean {
    return Boolean(this.push);
  }

  /**
   * Đưa thông báo vào hàng đợi trong transaction của người gọi (không tự BEGIN/COMMIT). Một dòng push
   * cho mỗi thiết bị còn hiệu lực, thêm một dòng email nếu `item.email`. Gọi lại cùng khoá → không
   * thêm dòng. Trả số dòng mới. Người gọi `kick()` sau khi COMMIT.
   */
  async enqueue(client: Pick<PoolClient, 'query'>, items: readonly NotificationItem[]) {
    for (const item of items) checkItem(item);
    let inserted = 0;
    for (const item of items) {
      const { rowCount } = await client.query(
        `WITH rows(channel, device_id) AS (
           SELECT 'push'::text, d.id FROM driver_push_devices d JOIN users u ON u.id = d.driver_id
           WHERE d.driver_id = $2 AND ${activeDeviceSql('$11::int')}
             AND ($13::timestamptz IS NULL OR d.created_at <= $13::timestamptz)
           UNION ALL SELECT 'email'::text, NULL::bigint WHERE $12::boolean
         )
         INSERT INTO session_notifications
           (session_id, driver_id, kind, episode_at, notice_at, channel, device_id, title, body,
            expires_at, status, status_reason)
         SELECT $1, $2, $3, $4, $5, r.channel, r.device_id, $6, $7, $8,
           CASE WHEN r.channel = 'push' AND NOT $9::boolean THEN 'skipped'
                WHEN r.channel = 'email' AND NOT $10::boolean THEN 'skipped'
                ELSE 'pending' END,
           CASE WHEN r.channel = 'push' AND NOT $9::boolean THEN 'push_not_configured'
                WHEN r.channel = 'email' AND NOT $10::boolean THEN 'email_disabled' END
         FROM rows r
         ON CONFLICT ON CONSTRAINT session_notifications_dedupe_key DO NOTHING`,
        [
          item.sessionId,
          item.driverId,
          item.kind,
          item.episodeAt,
          item.noticeAt,
          item.title,
          item.body,
          item.expiresAt,
          this.pushEnabled,
          this.config.emailEnabled,
          this.config.refreshTtlS,
          item.email,
          item.devicesRegisteredBy ?? null,
        ],
      );
      inserted += rowCount ?? 0;
    }
    return inserted;
  }

  /** Chạy sớm việc gửi (gọi SAU commit). Không có runner (test dựng tay) → bỏ qua. */
  kick(): void {
    this.runner?.kick(this.name);
  }

  async runDue(limit: number, signal: AbortSignal): Promise<number> {
    if (!this.workConfig) throw new Error('notification_send_missing_config');
    const lanes = Math.min(LANES, limit);
    const per = Math.ceil(limit / lanes);
    const spec = {
      table: 'session_notifications' as const,
      statuses: ['pending'],
      leaseMs: Math.max(this.workConfig.leaseMs, MIN_LEASE_MS),
      limit: per,
      onExhausted: async (locked: Record<string, unknown>, c: PoolClient) => {
        await c.query(
          `UPDATE session_notifications SET status = 'failed', status_reason = 'lease_exhausted',
             updated_at = now() WHERE id = $1 AND status = 'pending'`,
          [locked['id']],
        );
      },
    };
    // allSettled: một làn lỗi vẫn chờ các làn khác ghi xong kết quả, để runner (và shutdown đóng
    // pool) không tưởng lượt chạy đã xong khi còn làn đang gửi.
    const results = await Promise.allSettled(
      Array.from({ length: lanes }, () =>
        runLeasedBatch(this.db.$client, spec, (row) => this.deliver(row), signal, this.logger),
      ),
    );
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
    const counts = results.map((r) => (r as PromiseFulfilledResult<number>).value);
    return Math.min(
      limit,
      counts.reduce((a, b) => a + b, 0),
    );
  }

  /** Một dòng đã giữ chỗ: kiểm lại → gửi ngoài transaction → ghi kết quả. */
  async deliver(row: LeasedRow): Promise<void> {
    const checked = await this.precheck(row);
    if (!checked) return;
    const outcome = await this.send(checked);
    await this.record(row, checked, outcome);
  }

  /**
   * tx ngắn: khoá dòng theo lease (không đổi `next_attempt_at` nên lease token giữ nguyên cho tx2) và
   * kiểm còn gửi được không. Dừng → ghi trạng thái cuối, đặt `unfinished_claims = 0`, trả null.
   */
  private async precheck(row: LeasedRow): Promise<CheckedRow | null> {
    const c = await this.db.$client.connect();
    try {
      await c.query('BEGIN');
      const r = (
        await c.query<CheckedRow>(
          `SELECT n.id, n.session_id, n.kind, n.channel, n.device_id, n.title, n.body, n.notice_at,
             n.episode_at, n.expires_at, n.expires_at <= now() AS expired,
             floor(extract(epoch FROM n.expires_at - now()))::int AS ttl_s,
             u.account_status::text AS account_status, u.email,
             d.registration_kind, d.registration_id,
             CASE WHEN d.id IS NULL THEN NULL ELSE (${activeDeviceSql('$3::int')}) END AS device_ok
           FROM session_notifications n
           JOIN users u ON u.id = n.driver_id
           LEFT JOIN driver_push_devices d ON d.id = n.device_id
           WHERE n.id = $1 AND n.next_attempt_at = $2::timestamptz AND n.status = 'pending'
           FOR UPDATE OF n`,
          [row.id, row.leaseToken, this.config.refreshTtlS],
        )
      ).rows[0];
      if (!r) {
        await c.query('ROLLBACK');
        return null;
      }
      const decision: GuardDecision | Stop | null =
        this.stopReason(r) ?? (await this.guard?.check(c, guardRow(r))) ?? null;
      const stop = decision && 'status' in decision ? decision : null;
      if (stop) {
        await c.query(
          `UPDATE session_notifications SET status = $2, status_reason = $3, unfinished_claims = 0,
             updated_at = now() WHERE id = $1`,
          [row.id, stop.status, stop.reason],
        );
        await c.query('COMMIT');
        this.logResult(r, stop.status, stop.reason);
        return null;
      }
      if (decision && 'action' in decision && decision.action === 'defer') {
        // Giữ chỗ trả lại: dòng đến hạn lại đúng mốc mới (giờ DB), bộ đếm giữ chỗ về 0.
        await c.query(
          `UPDATE session_notifications SET notice_at = $2, expires_at = $3,
             next_attempt_at = now() + $4 * interval '1 millisecond', status_reason = 'notice_deferred',
             unfinished_claims = 0, updated_at = now() WHERE id = $1`,
          [row.id, decision.noticeAt, decision.expiresAt, Math.max(0, decision.delayMs)],
        );
        await c.query('COMMIT');
        this.logResult(r, 'deferred', null);
        this.runner?.kickAt(this.name, new Date(Date.now() + Math.max(0, decision.delayMs)));
        return null;
      }
      if (decision && 'action' in decision && decision.action === 'rewrite') {
        const ttl = (
          await c.query<{ ttl_s: number }>(
            `UPDATE session_notifications SET title = $2, body = $3, notice_at = $4, expires_at = $5,
               updated_at = now() WHERE id = $1
             RETURNING floor(extract(epoch FROM expires_at - now()))::int AS ttl_s`,
            [row.id, decision.title, decision.body, decision.noticeAt, decision.expiresAt],
          )
        ).rows[0]!.ttl_s;
        Object.assign(r, {
          title: decision.title,
          body: decision.body,
          notice_at: decision.noticeAt,
          expires_at: decision.expiresAt,
          ttl_s: ttl,
        });
      }
      await c.query('COMMIT');
      return r;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  private stopReason(r: CheckedRow): Stop | null {
    if (r.expired) return { status: 'expired', reason: null };
    if (r.channel === 'push') {
      if (!this.push) return { status: 'skipped', reason: 'push_not_configured' };
      if (!r.device_ok) return { status: 'cancelled', reason: 'device_revoked' };
      if (r.account_status !== 'active') return { status: 'cancelled', reason: 'account_inactive' };
      return null;
    }
    if (r.account_status === 'closed') return { status: 'cancelled', reason: 'account_closed' };
    if (!this.config.emailEnabled) return { status: 'skipped', reason: 'email_disabled' };
    if (isReservedEmailDomain(r.email)) return { status: 'skipped', reason: 'reserved_domain' };
    return null;
  }

  private async send(r: CheckedRow): Promise<Outcome> {
    try {
      if (r.channel === 'push') {
        return await this.push!.send({
          registrationKind: r.registration_kind!,
          registrationId: r.registration_id!,
          title: r.title,
          body: r.body,
          data: {
            kind: r.kind,
            session_id: String(r.session_id),
            notice_key: noticeKey(r.kind, r.notice_at),
            episode_at: new Date(r.episode_at).toISOString(),
          },
          ttlSeconds: r.ttl_s,
          tag: `session-${r.session_id}`,
        });
      }
      await this.mail({ to: r.email, subject: r.title, text: r.body });
      return { kind: 'sent', messageId: 'email' };
    } catch (err) {
      if (err instanceof MailUnavailableError) {
        const code = err.code === 'mail_not_configured' ? 'email_not_configured' : err.code;
        return err.retryable
          ? { kind: 'retry', code }
          : { kind: 'failed', code, revokeDevice: false };
      }
      return {
        kind: 'retry',
        code: r.channel === 'push' ? 'push_internal_error' : 'mail_unavailable',
      };
    }
  }

  /** tx2: ghi kết quả chỉ khi lease còn của mình và dòng vẫn `pending`. */
  private async record(row: LeasedRow, r: CheckedRow, outcome: Outcome): Promise<void> {
    let wakeAt: Date | null = null;
    let status: string;
    let reason: string | null = null;
    const c = await this.db.$client.connect();
    try {
      await c.query('BEGIN');
      const locked = await lockLeased<{ status: string; attempt_count: number }>(
        c,
        'session_notifications',
        row,
      );
      if (!locked || locked.status !== 'pending') {
        await c.query('ROLLBACK');
        this.logger.warn(
          JSON.stringify({ event: 'notification_result_dropped', id: row.id, channel: r.channel }),
        );
        return;
      }
      const attempt = Number(locked.attempt_count) + 1;
      if (outcome.kind === 'sent') {
        status = 'sent';
        await c.query(
          `UPDATE session_notifications SET status = 'sent', status_reason = NULL, sent_at = now(),
             provider_message_id = $2, attempt_count = $3, updated_at = now() WHERE id = $1`,
          [row.id, outcome.messageId.slice(0, 300), attempt],
        );
      } else if (outcome.kind === 'failed' || attempt >= NOTIFICATION_MAX_ATTEMPTS) {
        status = 'failed';
        reason = outcome.code;
        await c.query(
          `UPDATE session_notifications SET status = 'failed', status_reason = $2,
             attempt_count = $3, updated_at = now() WHERE id = $1`,
          [row.id, outcome.code, attempt],
        );
        if (outcome.kind === 'failed' && outcome.revokeDevice && r.device_id !== null)
          await revokeDevice(c, Number(r.device_id), 'unregistered');
      } else {
        reason = outcome.code;
        const delay = Math.max(
          NOTIFICATION_RETRY_DELAYS_MS[attempt - 1]!,
          outcome.retryAfterMs ?? 0,
          outcome.code === 'fcm_rate_limited' ? RATE_LIMIT_MIN_MS : 0,
        );
        const next = (
          await c.query<{ status: string; next_attempt_at: Date }>(
            `UPDATE session_notifications
             SET status = CASE WHEN now() + $3 * interval '1 millisecond' > expires_at
                               THEN 'failed' ELSE 'pending' END,
                 next_attempt_at = CASE WHEN now() + $3 * interval '1 millisecond' > expires_at
                                        THEN next_attempt_at
                                        ELSE now() + $3 * interval '1 millisecond' END,
                 status_reason = $2, attempt_count = $4, updated_at = now()
             WHERE id = $1 RETURNING status, next_attempt_at`,
            [row.id, outcome.code, delay, attempt],
          )
        ).rows[0]!;
        status = next.status;
        if (status === 'pending') wakeAt = next.next_attempt_at;
      }
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    this.logResult(r, status, reason);
    if (wakeAt) this.runner?.kickAt(this.name, wakeAt);
  }

  private logResult(r: CheckedRow, status: string, code: string | null): void {
    if (status === 'sent') return;
    const line = JSON.stringify({
      event: 'notification_result',
      id: Number(r.id),
      channel: r.channel,
      status,
      ...(code ? { code } : {}),
    });
    if (status === 'failed') this.logger.warn(line);
    else this.logger.log(line);
  }
}

function guardRow(r: CheckedRow): GuardRow {
  return {
    id: Number(r.id),
    sessionId: Number(r.session_id),
    kind: r.kind as NotificationKind,
    channel: r.channel,
    episodeAt: r.episode_at,
    noticeAt: r.notice_at,
    expiresAt: r.expires_at,
  };
}

function checkItem(item: NotificationItem): void {
  const ok =
    Number.isSafeInteger(item.sessionId) &&
    Number.isSafeInteger(item.driverId) &&
    KINDS.includes(item.kind) &&
    [
      item.episodeAt,
      item.noticeAt,
      item.expiresAt,
      ...(item.devicesRegisteredBy === undefined ? [] : [item.devicesRegisteredBy]),
    ].every((d) => d instanceof Date && !Number.isNaN(d.getTime())) &&
    typeof item.title === 'string' &&
    item.title.length >= 1 &&
    item.title.length <= 120 &&
    typeof item.body === 'string' &&
    item.body.length >= 1 &&
    item.body.length <= 500;
  // Lỗi lập trình của bên gọi: ném trước mọi câu SQL, không để CHECK của DB làm hỏng transaction.
  if (!ok) throw new Error('notification_invalid_item');
}
