/**
 * Email tài khoản dashboard (migration 0060 `account_emails`, ADR-0034): lời mời đặt mật khẩu, đặt lại
 * mật khẩu, báo đổi mật khẩu, khoá / mở khoá, đổi vai trò, đổi quyền Admin chính.
 *
 * Cùng cách với hàng đợi T271 (`notifications/notification.service.ts`), nhưng tự giữ chỗ trên bảng
 * của mình để không sửa `billing/due-rows.ts` (file chung, #438 đang sửa):
 *
 * - `enqueueAccountEmail` chỉ INSERT trong transaction của bên gọi; bên gọi `kick()` sau COMMIT.
 * - Việc nền `account-email-send`: tx1 giữ chỗ có hạn (`next_attempt_at = now() + lease`, tăng
 *   `unfinished_claims`) → tx kiểm lại và, với lời mời / đặt lại, CẤP MÃ lúc đó (mã không nằm trong
 *   hàng đợi) → gửi NGOÀI transaction → tx2 ghi kết quả nếu lease còn của mình.
 * - Thử lại tối đa 4 lượt (30 s, 1 phút, 2 phút); quá hạn → `expired`; giữ chỗ quá 5 lần không ra
 *   kết quả → `failed` (`lease_exhausted`).
 * - Link đặt mật khẩu: `<DASHBOARD_PUBLIC_URL>/reset-password#token=…` (mã nằm sau `#` nên không đi
 *   vào log máy chủ hay header Referer). Tiêu đề email không bao giờ chứa mã.
 *
 * Log chỉ có id dòng, loại, trạng thái, mã lỗi: không email, không mã (trừ `ACCOUNT_EMAIL_LOG_LINKS`
 * cho demo cục bộ, xem account-email.config.ts).
 */
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BackgroundWork, BackgroundWorkRunner } from '../billing/background-work.js';
import { BACKGROUND_WORK_CONFIG, BackgroundWorkConfig } from '../billing/background-work.config.js';
import { MailUnavailableError, type MailSender } from '../common/mailer.js';
import { DB, Db } from '../db/db.module.js';
import { isReservedEmailDomain } from '../notifications/notification.service.js';
import { ACCOUNT_EMAIL_CONFIG, type AccountEmailConfig } from './account-email.config.js';
import { issueToken, TOKEN_TTL_MS } from './account-tokens.js';

export const ACCOUNT_EMAIL_WORK = 'account-email-send';
export const ACCOUNT_MAIL_SENDER = Symbol('ACCOUNT_MAIL_SENDER');
export const ACCOUNT_EMAIL_MAX_ATTEMPTS = 4;
export const ACCOUNT_EMAIL_RETRY_DELAYS_MS = [30_000, 60_000, 120_000] as const;
const UNFINISHED_CLAIM_LIMIT = 5;
const MIN_LEASE_MS = 60_000;

export type AccountEmailKind =
  | 'invite'
  | 'password_reset'
  | 'password_changed'
  | 'account_locked'
  | 'account_unlocked'
  | 'role_changed'
  | 'master_changed';

/** Chỉ giá trị hiển thị (vai trò mới, cách đổi…); không bao giờ là mã hay mật khẩu. */
export type AccountEmailDetail = Record<string, string | boolean>;

const LIFETIME_MS: Record<AccountEmailKind, number> = {
  invite: TOKEN_TTL_MS.invite,
  password_reset: TOKEN_TTL_MS.password_reset,
  password_changed: 24 * 3600_000,
  account_locked: 24 * 3600_000,
  account_unlocked: 24 * 3600_000,
  role_changed: 24 * 3600_000,
  master_changed: 24 * 3600_000,
};

const LINK_KINDS: readonly AccountEmailKind[] = ['invite', 'password_reset'];

type Client = Pick<PoolClient, 'query'>;

/** Đưa một email vào hàng đợi trong transaction của bên gọi. Bên gọi `kick()` sau COMMIT. */
export async function enqueueAccountEmail(
  client: Client,
  userId: string | number,
  kind: AccountEmailKind,
  detail: AccountEmailDetail = {},
): Promise<void> {
  if (kind === 'invite' || kind === 'password_reset') {
    // Một yêu cầu mới thay yêu cầu cũ còn chờ (chỉ link mới nhất có giá trị).
    await client.query(
      `UPDATE account_emails SET status = 'cancelled', status_reason = 'superseded', updated_at = now()
       WHERE user_id = $1 AND kind = $2 AND status = 'pending'`,
      [userId, kind],
    );
  }
  await client.query(
    `INSERT INTO account_emails (user_id, kind, detail, expires_at)
     VALUES ($1, $2, $3, now() + $4 * interval '1 millisecond')`,
    [userId, kind, detail, LIFETIME_MS[kind]],
  );
}

const ROLE_LABEL: Record<string, string> = {
  admin: 'Quản trị viên',
  operator_staff: 'Nhân viên vận hành',
};

const TIME = (d: Date) =>
  d.toLocaleString('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  });

/** Nội dung văn bản thuần, tiếng Việt. `link` chỉ có với lời mời / đặt lại. */
export function accountEmailText(
  kind: AccountEmailKind,
  name: string,
  detail: AccountEmailDetail,
  link: string | null,
  now = new Date(),
): { subject: string; text: string } {
  const hi = `Xin chào ${name},\n\n`;
  const notYou =
    '\n\nNếu không phải bạn thực hiện, hãy đổi mật khẩu ngay và báo cho quản trị viên PowerMe.';
  const sign = '\n\nPowerMe\n(Email tự động, vui lòng không trả lời.)';
  switch (kind) {
    case 'invite':
      return {
        subject: 'Mời bạn đặt mật khẩu tài khoản PowerMe',
        text:
          hi +
          `Quản trị viên vừa tạo tài khoản ${ROLE_LABEL[String(detail['role'])] ?? ''} PowerMe cho bạn.\n` +
          `Đặt mật khẩu tại link dưới đây (dùng được một lần, hết hạn sau 72 giờ):\n\n${link}\n\n` +
          'Sau đó đăng nhập dashboard bằng email này và mật khẩu vừa đặt.' +
          sign,
      };
    case 'password_reset':
      return {
        subject: 'Đặt lại mật khẩu PowerMe',
        text:
          hi +
          'Có yêu cầu đặt lại mật khẩu cho tài khoản PowerMe của bạn.\n' +
          `Đặt mật khẩu mới tại link dưới đây (dùng được một lần, hết hạn sau 30 phút):\n\n${link}\n\n` +
          'Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại vẫn giữ nguyên.' +
          sign,
      };
    case 'password_changed':
      return {
        subject: 'Mật khẩu PowerMe của bạn vừa được đổi',
        text:
          hi +
          `Mật khẩu tài khoản PowerMe của bạn đã được ${detail['via'] === 'reset' ? 'đặt lại' : 'đổi'} lúc ${TIME(now)}.\n` +
          'Mọi phiên đăng nhập khác đã bị đăng xuất.' +
          notYou +
          sign,
      };
    case 'account_locked':
      return {
        subject: 'Tài khoản PowerMe của bạn đã bị khoá',
        text:
          hi +
          `Quản trị viên đã khoá tài khoản PowerMe của bạn lúc ${TIME(now)}. Bạn không đăng nhập được cho tới khi được mở khoá.\n` +
          'Liên hệ quản trị viên nếu cần biết thêm.' +
          sign,
      };
    case 'account_unlocked':
      return {
        subject: 'Tài khoản PowerMe của bạn đã được mở khoá',
        text: hi + `Tài khoản PowerMe của bạn đã được mở khoá lúc ${TIME(now)}.` + notYou + sign,
      };
    case 'role_changed':
      return {
        subject: 'Vai trò tài khoản PowerMe của bạn đã đổi',
        text:
          hi +
          `Vai trò tài khoản PowerMe của bạn vừa đổi thành: ${ROLE_LABEL[String(detail['role'])] ?? String(detail['role'])}.\n` +
          'Hãy đăng nhập lại để dùng quyền mới.' +
          notYou +
          sign,
      };
    case 'master_changed':
      return {
        subject: detail['granted']
          ? 'Bạn đã được cấp quyền Quản trị viên chính PowerMe'
          : 'Quyền Quản trị viên chính PowerMe của bạn đã bị gỡ',
        text:
          hi +
          (detail['granted']
            ? 'Bạn vừa được cấp quyền Quản trị viên chính: tạo, sửa, khoá các quản trị viên khác.'
            : 'Quyền Quản trị viên chính của bạn vừa bị gỡ. Bạn vẫn là quản trị viên.') +
          notYou +
          sign,
      };
  }
}

interface Claimed {
  id: string;
  lease: string;
  unfinished: number;
}

interface Checked {
  id: string;
  user_id: string;
  kind: AccountEmailKind;
  detail: AccountEmailDetail;
  expired: boolean;
  account_status: string;
  password_set: boolean;
  email: string;
  full_name: string;
}

type Outcome =
  { kind: 'sent' } | { kind: 'retry'; code: string } | { kind: 'failed'; code: string };

@Injectable()
export class AccountEmailService implements BackgroundWork, OnModuleInit {
  readonly name = ACCOUNT_EMAIL_WORK;
  private readonly logger = new Logger(AccountEmailService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ACCOUNT_EMAIL_CONFIG) private readonly config: AccountEmailConfig,
    @Inject(ACCOUNT_MAIL_SENDER) private readonly mail: MailSender,
    @Optional() private readonly runner?: BackgroundWorkRunner,
    @Optional() @Inject(BACKGROUND_WORK_CONFIG) private readonly workConfig?: BackgroundWorkConfig,
  ) {}

  onModuleInit(): void {
    this.runner?.register(this);
  }

  /** Chạy sớm việc gửi (gọi SAU commit). Không có runner (test dựng tay) → bỏ qua. */
  kick(): void {
    this.runner?.kick(this.name);
  }

  async runDue(limit: number, signal: AbortSignal): Promise<number> {
    const leaseMs = Math.max(this.workConfig?.leaseMs ?? MIN_LEASE_MS, MIN_LEASE_MS);
    const claimed = await this.claim(Math.min(Math.max(limit, 1), 100), leaseMs);
    for (const row of claimed) {
      if (signal.aborted) break;
      try {
        if (row.unfinished > UNFINISHED_CLAIM_LIMIT) await this.exhaust(row);
        else await this.deliver(row);
      } catch (err) {
        this.logger.error(
          JSON.stringify({
            event: 'account_email_error',
            id: Number(row.id),
            error: (err as Error).name,
          }),
        );
      }
    }
    return claimed.length;
  }

  private async claim(limit: number, leaseMs: number): Promise<Claimed[]> {
    const { rows } = await this.db.$client.query<{ id: string; lease: string; unfinished: number }>(
      `WITH due AS (
         SELECT id FROM account_emails WHERE status = 'pending' AND next_attempt_at <= now()
         ORDER BY next_attempt_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       UPDATE account_emails r SET next_attempt_at = now() + $2 * interval '1 millisecond',
         unfinished_claims = r.unfinished_claims + 1, updated_at = now()
       FROM due WHERE r.id = due.id
       RETURNING r.id::text AS id, r.next_attempt_at::text AS lease, r.unfinished_claims AS unfinished`,
      [limit, leaseMs],
    );
    return rows.map((r) => ({ ...r, unfinished: Number(r.unfinished) }));
  }

  private async exhaust(row: Claimed): Promise<void> {
    await this.db.$client.query(
      `UPDATE account_emails SET status = 'failed', status_reason = 'lease_exhausted', updated_at = now()
       WHERE id = $1 AND next_attempt_at = $2::timestamptz AND status = 'pending'`,
      [row.id, row.lease],
    );
    this.logResult(row.id, null, 'failed', 'lease_exhausted');
  }

  /** Một dòng đã giữ chỗ: kiểm lại (cấp mã nếu cần) → gửi ngoài transaction → ghi kết quả. */
  async deliver(row: Claimed): Promise<void> {
    const ready = await this.prepare(row);
    if (!ready) return;
    const outcome = await this.send(ready.to, ready.subject, ready.text);
    await this.record(row, ready.kind, outcome);
  }

  private async prepare(
    row: Claimed,
  ): Promise<{ to: string; subject: string; text: string; kind: AccountEmailKind } | null> {
    const c = await this.db.$client.connect();
    try {
      await c.query('BEGIN');
      const r = (
        await c.query<Checked>(
          `SELECT e.id::text AS id, e.user_id::text AS user_id, e.kind, e.detail,
             e.expires_at <= now() AS expired, u.account_status::text AS account_status,
             (u.password_hash IS NOT NULL) AS password_set, u.email, u.full_name
           FROM account_emails e JOIN users u ON u.id = e.user_id
           WHERE e.id = $1 AND e.next_attempt_at = $2::timestamptz AND e.status = 'pending'
           FOR UPDATE OF e`,
          [row.id, row.lease],
        )
      ).rows[0];
      if (!r) {
        await c.query('ROLLBACK');
        return null;
      }
      const stop = this.stopReason(r);
      const link = LINK_KINDS.includes(r.kind);
      // Lời mời / đặt lại: mã cấp ở đây, trong transaction; gửi lỗi thì lượt sau cấp mã mới.
      const token =
        link && (!stop || (stop.status === 'skipped' && this.config.logLinks))
          ? (await issueToken(c, r.user_id, r.kind === 'invite' ? 'invite' : 'password_reset'))
              .token
          : null;
      const url = token
        ? `${this.config.dashboardUrl ?? 'http://localhost:5173'}/reset-password#token=${token}`
        : null;
      if (stop) {
        await c.query(
          `UPDATE account_emails SET status = $2, status_reason = $3, unfinished_claims = 0,
             updated_at = now() WHERE id = $1`,
          [row.id, stop.status, stop.reason],
        );
        await c.query('COMMIT');
        this.logResult(r.id, r.kind, stop.status, stop.reason);
        if (url && this.config.logLinks)
          this.logger.warn(
            JSON.stringify({ event: 'account_email_link', id: Number(r.id), kind: r.kind, url }),
          );
        return null;
      }
      await c.query('COMMIT');
      return { to: r.email, kind: r.kind, ...accountEmailText(r.kind, r.full_name, r.detail, url) };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  private stopReason(r: Checked): { status: string; reason: string | null } | null {
    if (r.expired) return { status: 'expired', reason: null };
    if (r.account_status === 'closed') return { status: 'cancelled', reason: 'account_closed' };
    if (r.kind === 'invite' && r.password_set)
      return { status: 'cancelled', reason: 'password_already_set' };
    if (LINK_KINDS.includes(r.kind) && r.account_status !== 'active')
      return { status: 'cancelled', reason: 'account_inactive' };
    if (!this.config.enabled) return { status: 'skipped', reason: 'email_disabled' };
    if (LINK_KINDS.includes(r.kind) && !this.config.dashboardUrl)
      return { status: 'skipped', reason: 'dashboard_url_missing' };
    if (isReservedEmailDomain(r.email)) return { status: 'skipped', reason: 'reserved_domain' };
    return null;
  }

  private async send(to: string, subject: string, text: string): Promise<Outcome> {
    try {
      await this.mail({ to, subject, text });
      return { kind: 'sent' };
    } catch (err) {
      if (err instanceof MailUnavailableError)
        return err.retryable
          ? { kind: 'retry', code: err.code }
          : { kind: 'failed', code: err.code };
      return { kind: 'retry', code: 'mail_unavailable' };
    }
  }

  private async record(row: Claimed, kind: AccountEmailKind, outcome: Outcome): Promise<void> {
    const c = await this.db.$client.connect();
    let status = 'sent';
    let reason: string | null = null;
    let wakeAt: Date | null = null;
    try {
      await c.query('BEGIN');
      const locked = (
        await c.query<{ attempt_count: number }>(
          `SELECT attempt_count FROM account_emails
           WHERE id = $1 AND next_attempt_at = $2::timestamptz AND status = 'pending' FOR UPDATE`,
          [row.id, row.lease],
        )
      ).rows[0];
      if (!locked) {
        await c.query('ROLLBACK');
        this.logger.warn(
          JSON.stringify({ event: 'account_email_result_dropped', id: Number(row.id) }),
        );
        return;
      }
      const attempt = Number(locked.attempt_count) + 1;
      if (outcome.kind === 'sent') {
        await c.query(
          `UPDATE account_emails SET status = 'sent', status_reason = NULL, sent_at = now(),
             attempt_count = $2, unfinished_claims = 0, updated_at = now() WHERE id = $1`,
          [row.id, attempt],
        );
      } else if (outcome.kind === 'failed' || attempt >= ACCOUNT_EMAIL_MAX_ATTEMPTS) {
        status = 'failed';
        reason = outcome.code;
        await c.query(
          `UPDATE account_emails SET status = 'failed', status_reason = $2, attempt_count = $3,
             unfinished_claims = 0, updated_at = now() WHERE id = $1`,
          [row.id, outcome.code, attempt],
        );
      } else {
        reason = outcome.code;
        const next = (
          await c.query<{ status: string; next_attempt_at: Date }>(
            `UPDATE account_emails
             SET status = CASE WHEN now() + $3 * interval '1 millisecond' > expires_at
                               THEN 'expired' ELSE 'pending' END,
                 next_attempt_at = now() + $3 * interval '1 millisecond',
                 status_reason = $2, attempt_count = $4, unfinished_claims = 0, updated_at = now()
             WHERE id = $1 RETURNING status, next_attempt_at`,
            [row.id, outcome.code, ACCOUNT_EMAIL_RETRY_DELAYS_MS[attempt - 1]!, attempt],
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
    this.logResult(row.id, kind, status, reason);
    if (wakeAt) this.runner?.kickAt(this.name, wakeAt);
  }

  private logResult(id: string, kind: string | null, status: string, code: string | null): void {
    if (status === 'sent') return;
    const line = JSON.stringify({
      event: 'account_email_result',
      id: Number(id),
      ...(kind ? { kind } : {}),
      status,
      ...(code ? { code } : {}),
    });
    if (status === 'failed') this.logger.warn(line);
    else this.logger.log(line);
  }
}
