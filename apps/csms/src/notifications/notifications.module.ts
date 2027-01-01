/**
 * NotificationsModule (T271-A, ADR-0033): hàng đợi gửi push FCM / email cho phiên sạc. T271-B thêm
 * vòng quét `session-notice-scan` (tự đưa 4 loại thông báo vào hàng đợi) và `SessionNoticeGuard`
 * (kiểm lại phiên trước mỗi lần gửi).
 *
 * Nhập BillingModule để lấy `BackgroundWorkRunner` (việc nền `session-notification-send`). BillingModule
 * không nhập ngược module này, nên không có vòng phụ thuộc.
 *
 * Route thiết bị (`driver/push-device.http.ts`) và đăng xuất chỉ dùng hàm thuần của
 * `push-devices.ts`, không cần DI.
 */
import { Module } from '@nestjs/common';
import {
  BACKGROUND_WORK_CONFIG,
  loadBackgroundWorkConfig,
} from '../billing/background-work.config.js';
import { BillingModule } from '../billing/billing.module.js';
import { sendMail } from '../common/mailer.js';
import { CONFIG, type CsmsConfig } from '../config.js';
import { DbModule } from '../db/db.module.js';
import { FcmClient } from './fcm-client.js';
import {
  loadNotificationConfig,
  NOTIFICATION_CONFIG,
  type NotificationConfig,
} from './notification.config.js';
import {
  MAIL_SENDER,
  NOTIFICATION_GUARD,
  NotificationService,
  PUSH_SENDER,
} from './notification.service.js';
import { SessionNoticeGuard } from './session-notice-guard.js';
import { SessionNoticeScanService } from './session-notice-scan.service.js';
import { SESSION_NOTICE_CLOCK, systemClock } from './session-notice-source.js';

@Module({
  imports: [DbModule, BillingModule],
  providers: [
    NotificationService,
    // T271-B: vòng quét đưa thông báo theo phiên vào hàng đợi + kiểm lại trước khi gửi.
    SessionNoticeScanService,
    SessionNoticeGuard,
    { provide: NOTIFICATION_GUARD, useExisting: SessionNoticeGuard },
    { provide: SESSION_NOTICE_CLOCK, useValue: systemClock },
    {
      provide: NOTIFICATION_CONFIG,
      useFactory: (c: CsmsConfig) => loadNotificationConfig(process.env, c.driverApi?.refreshTtlS),
      inject: [CONFIG],
    },
    {
      provide: PUSH_SENDER,
      useFactory: (c: NotificationConfig) => (c.fcm ? new FcmClient(c.fcm) : null),
      inject: [NOTIFICATION_CONFIG],
    },
    { provide: MAIL_SENDER, useValue: sendMail },
    // Cùng biến BILLING_WORKER_* với BillingModule (BillingModule không export token này).
    { provide: BACKGROUND_WORK_CONFIG, useFactory: () => loadBackgroundWorkConfig() },
  ],
  exports: [NotificationService],
})
export class NotificationsModule {}
