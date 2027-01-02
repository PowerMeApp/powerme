/**
 * SubscriptionsModule (T259) — gói thành viên. Phụ thuộc một chiều vào BillingModule (sổ cái, runner
 * việc nền); billing chỉ gọi các hàm thuần ở `subscription-closure.ts`.
 */
import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { DbModule } from '../db/db.module.js';
import { SubscriptionRenewalService } from './subscription-renewal.service.js';
import { SubscriptionService } from './subscription.service.js';

@Module({
  imports: [DbModule, BillingModule],
  providers: [SubscriptionService, SubscriptionRenewalService],
  exports: [SubscriptionService],
})
export class SubscriptionsModule {}
