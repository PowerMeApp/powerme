import { ChargeRecoveryService } from './charge-recovery.service.js';
import type { IdleFeeService } from './idle-fee.service.js';
import type { ChargeSettlementService } from './charge-settlement.service.js';
import type { DriverChargingService } from './driver-charging.service.js';
import type { SessionTimersService } from './session-timers.service.js';

it('reservation recovery is wired on bootstrap, survives a failed sweep, and stops its scheduler', async () => {
  const sweepExpired = jest
    .fn()
    .mockRejectedValueOnce(new Error('database unavailable'))
    .mockResolvedValue(0);
  const settlement = { retryPending: jest.fn() };
  const driver = {
    reservations: { sweepExpired },
    sweepRfidStops: jest.fn(),
    sweepDueModes: jest.fn(),
    retryUnknownStops: jest.fn(),
  };
  const timers = { expireStaleStarts: jest.fn(), expireHardCapped: jest.fn() };
  const recovery = new ChargeRecoveryService(
    settlement as unknown as ChargeSettlementService,
    driver as unknown as DriverChargingService,
    timers as unknown as SessionTimersService,
    { sweep: jest.fn() } as unknown as IdleFeeService,
  );
  const interval = jest.spyOn(global, 'setInterval');
  const clear = jest.spyOn(global, 'clearInterval');
  try {
    await recovery.onApplicationBootstrap();
    expect(sweepExpired).toHaveBeenCalledTimes(1);
    expect(driver.sweepRfidStops).toHaveBeenCalledTimes(1);
    expect(interval).toHaveBeenCalledWith(expect.any(Function), 10000);
    await recovery.tick();
    expect(sweepExpired).toHaveBeenCalledTimes(2);
  } finally {
    recovery.onApplicationShutdown();
    expect(clear).toHaveBeenCalled();
    interval.mockRestore();
    clear.mockRestore();
  }
});
