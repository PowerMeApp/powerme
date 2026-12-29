import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ChargeSettlementService } from './charge-settlement.service.js';
import { DriverChargingService } from './driver-charging.service.js';
import { IdleFeeService } from './idle-fee.service.js';
import { SessionTimersService } from './session-timers.service.js';

@Injectable()
export class ChargeRecoveryService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ChargeRecoveryService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly settlement: ChargeSettlementService,
    private readonly driverCharging: DriverChargingService,
    private readonly timers: SessionTimersService,
    private readonly idleFees: IdleFeeService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.tick();
    this.timer = setInterval(() => void this.tick(), 10000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // WP3/T72: the timer only wakes work; PostgreSQL retains pending jobs across restarts.
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.driverCharging.reservations.sweepExpired();
    } catch {
      this.logger.error('Reservation expiry recovery unavailable; durable bookings retained');
    }
    try {
      await this.driverCharging.sweepRfidStops();
    } catch {
      this.logger.error('WP3 RFID protection scan unavailable; durable jobs retained');
    }
    try {
      await this.driverCharging.sweepDueModes();
    } catch {
      this.logger.error('WP3 due-mode sweep unavailable; durable sessions will retry');
    }
    try {
      await this.settlement.retryPending();
    } catch {
      this.logger.error('WP3/T72 settlement recovery unavailable; retained jobs will retry');
    }
    try {
      // T253 phần C: chốt phí chiếm chỗ của phiên đã quyết toán (sau quyết toán cùng vòng).
      await this.idleFees.sweep();
    } catch {
      this.logger.error('T253 idle-fee sweep unavailable; pending snapshots will be retried');
    }
    try {
      // BE-17: RemoteStop timeout → gửi lại có giới hạn; trạng thái nằm trong DB nên restart không mất.
      await this.driverCharging.retryUnknownStops();
    } catch {
      this.logger.error('BE-17 stop retry sweep unavailable; unknown stops will be retried');
    }
    try {
      // BE-18: STM-1 #4 START_TIMEOUT (RemoteStart Accepted nhưng không có StartTransaction).
      await this.timers.expireStaleStarts();
    } catch {
      this.logger.error('BE-18 start-timeout sweep unavailable; stale starts will be retried');
    }
    try {
      // BE-18: STM-1 #16a HARD_CAP_EXCEEDED (orphaned quá SESSION_HARD_CAP_H → review).
      await this.timers.expireHardCapped();
    } catch {
      this.logger.error('BE-18 hard-cap sweep unavailable; capped sessions will be retried');
    } finally {
      this.running = false;
    }
  }
}
