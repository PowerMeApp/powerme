/**
 * T271-B (ADR-0033) — kiểm lại phiên ngay trước mỗi lần gửi, kể cả lần thử lại.
 *
 * Chạy trong tx ngắn đầu của `NotificationService.deliver`, sau khi dòng đã khoá theo lease, trước
 * khi gọi FCM / SMTP (ngoài transaction). Chỉ đọc (`loadIdleProgress`), không khoá `sessions`, nên
 * không chặn dừng sạc hay quyết toán. Cùng quy tắc với vòng quét (`evaluateNotice`):
 *
 * - súng đã rút / có phiên kế tiếp → `cancelled` / `connector_released` (ba loại về ngừng sạc và phí);
 * - `episode_at` thật sự khác (xe đã sạc lại) → `cancelled` / `charging_resumed`;
 * - cửa sổ chiếm chỗ đã đóng hoặc phiên thành không thu → hai loại về phí `idle_window_closed`;
 *   `charging_ended` thì soạn lại câu không nhắc phí;
 * - `target_soc_reached` mà phiên đã dừng → `session_stopped`;
 * - cùng lần ngừng mà mốc dời sang tương lai / tạm chưa có D / chưa đủ 60 s → **hoãn** (giữ `pending`):
 *   dòng đã huỷ vẫn giữ khoá chống trùng, huỷ thì lần ngừng đó không bao giờ được báo nữa;
 * - còn lại → gửi với nội dung soạn lại lúc này (giờ, mức phí đúng tại lúc gửi).
 *
 * Lỗi đọc DB → ném: tx ROLLBACK, dòng giữ lease và thử lại theo cơ chế của `due-rows.ts`.
 * Giới hạn: khách rút súng đúng trong lúc đang gọi FCM / SMTP thì thông báo vẫn có thể tới.
 */
import { Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { GuardDecision, GuardRow, NotificationGuard } from './notification.service.js';
import { evaluateNotice } from './session-notice-plan.js';
import {
  loadNoticeProgress,
  loadNoticeSessionRow,
  noticeSession,
  SESSION_NOTICE_CLOCK,
  type NoticeClock,
} from './session-notice-source.js';

@Injectable()
export class SessionNoticeGuard implements NotificationGuard {
  constructor(@Inject(SESSION_NOTICE_CLOCK) private readonly clock: NoticeClock) {}

  async check(c: Pick<PoolClient, 'query'>, row: GuardRow): Promise<GuardDecision> {
    const now = this.clock();
    const r = await loadNoticeSessionRow(c, row.sessionId);
    if (!r) return { action: 'stop', status: 'cancelled', reason: 'session_missing' };
    const s = noticeSession(r);
    const e = evaluateNotice(row.kind, row.episodeAt, s, await loadNoticeProgress(c, r, now), now);
    switch (e.state) {
      case 'absent':
        return { action: 'stop', status: 'cancelled', reason: e.reason };
      case 'expired':
        return { action: 'stop', status: 'expired', reason: null };
      case 'wait':
        return {
          action: 'defer',
          noticeAt: e.at ?? row.noticeAt,
          expiresAt: e.expiresAt ?? row.expiresAt,
          delayMs: e.wakeAt.getTime() - now.getTime(),
        };
      case 'due':
        return {
          action: 'rewrite',
          title: e.content.title,
          body: e.content.body,
          noticeAt: e.at,
          expiresAt: e.expiresAt,
        };
    }
  }
}
