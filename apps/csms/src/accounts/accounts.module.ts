/**
 * AccountsModule (ADR-0035): email tài khoản dashboard (chào mừng, đặt lại mật khẩu, thông báo bảo mật).
 *
 * Nhập BillingModule để lấy `BackgroundWorkRunner` (việc nền `account-email-send`), như
 * NotificationsModule (T271). Gửi bằng `common/mailer.ts` (cùng hộp thư với OTP và T271).
 * ConsoleModule nhập module này để route operator-api đưa email vào hàng đợi và `kick()` sau commit.
 */
import { Module } from '@nestjs/common';
import {
  BACKGROUND_WORK_CONFIG,
  loadBackgroundWorkConfig,
} from '../billing/background-work.config.js';
import { BillingModule } from '../billing/billing.module.js';
import { sendMail } from '../common/mailer.js';
import { DbModule } from '../db/db.module.js';
import { ACCOUNT_EMAIL_CONFIG, loadAccountEmailConfig } from './account-email.config.js';
import { ACCOUNT_MAIL_SENDER, AccountEmailService } from './account-email.service.js';

@Module({
  imports: [DbModule, BillingModule],
  providers: [
    AccountEmailService,
    { provide: ACCOUNT_EMAIL_CONFIG, useFactory: () => loadAccountEmailConfig(process.env) },
    { provide: ACCOUNT_MAIL_SENDER, useValue: sendMail },
    // Cùng biến BILLING_WORKER_* với BillingModule (BillingModule không export token này).
    { provide: BACKGROUND_WORK_CONFIG, useFactory: () => loadBackgroundWorkConfig() },
  ],
  exports: [AccountEmailService],
})
export class AccountsModule {}
