/**
 * Module `ocpp-gateway` — tầng giao thức OCPP-J: socket, registry, log frame, tuần tự hoá, handler.
 *
 * Nhập SessionsModule (handler gọi nghiệp vụ) và ReconciliationModule (ReplayDetector). Không
 * module nào nhập ngược lại gateway (chỉ có import kiểu `InboundContext`).
 */
import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { DbModule } from '../db/db.module.js';
import { ReconciliationModule } from '../reconciliation/reconciliation.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { StationsModule } from '../stations/stations.module.js';
import { CHARGE_POLICY, ChargeSettlementService } from '../sessions/charge-settlement.service.js';
import { loadChargePolicy } from '../sessions/charge-policy.config.js';
import { ChargeRecoveryService } from '../sessions/charge-recovery.service.js';
import { DriverChargingService } from '../sessions/driver-charging.service.js';
import { IdleFeeService } from '../sessions/idle-fee.service.js';
import { SessionReviewService } from '../sessions/session-review.service.js';
import { SessionTimersService } from '../sessions/session-timers.service.js';
import { UnattributedSessionService } from '../sessions/unattributed-session.service.js';
import { ConnectionRegistry } from './connection-registry.js';
import { InboundSerializer } from './inbound-serializer.js';
import { OcppHandlers } from './ocpp-handlers.js';
import { OcppMessageLogger } from './ocpp-message-logger.js';
import { OcppServer } from './ocpp-server.js';
import { BootModelCheckService } from './boot-model-check.service.js';
import { EvChargingNeedsService } from '../sessions/ev-charging-needs.js';
import { OfflineAuthCheckService } from './offline-auth-check.service.js';
import { OfflineGraceService } from './offline-grace.service.js';

@Module({
  imports: [DbModule, BillingModule, SessionsModule, ReconciliationModule, StationsModule],
  providers: [
    { provide: CHARGE_POLICY, useFactory: () => loadChargePolicy() },
    ConnectionRegistry,
    InboundSerializer,
    OcppMessageLogger,
    ChargeSettlementService,
    ChargeRecoveryService,
    IdleFeeService,
    DriverChargingService,
    SessionTimersService,
    SessionReviewService,
    UnattributedSessionService,
    OfflineAuthCheckService,
    BootModelCheckService,
    EvChargingNeedsService,
    OcppHandlers,
    OfflineGraceService,
    OcppServer,
  ],
  exports: [
    OcppServer,
    ConnectionRegistry,
    OfflineGraceService,
    DriverChargingService,
    ChargeSettlementService,
    IdleFeeService,
    SessionReviewService,
    UnattributedSessionService,
  ],
})
export class OcppGatewayModule {}
