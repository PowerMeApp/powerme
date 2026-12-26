/**
 * NotificationsModule (T271-A, ADR-0033): hàng đợi gửi push FCM / email cho phiên sạc.
 *
 * Nhập BillingModule để lấy `BackgroundWorkRunner` (việc nền `session-notification-send`). BillingModule
 * không nhập ngược module này, nên không có vòng phụ thuộc. Phần B (quét phiên) đặt trong module này
 * và gọi `NotificationService.enqueue`.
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
import { MAIL_SENDER, NotificationService, PUSH_SENDER } from './notification.service.js';

@Module({
  imports: [DbModule, BillingModule],
  providers: [
    NotificationService,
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
