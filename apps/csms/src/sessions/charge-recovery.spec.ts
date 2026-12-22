/** T253 phần C: `tick()` quét phí chiếm chỗ ngay sau quyết toán, lỗi của bước này không chặn bước khác. */
import { ChargeRecoveryService } from './charge-recovery.service.js';
import type { ChargeSettlementService } from './charge-settlement.service.js';
import type { DriverChargingService } from './driver-charging.service.js';
import type { IdleFeeService } from './idle-fee.service.js';
import type { SessionTimersService } from './session-timers.service.js';

function build(sweep: jest.Mock) {
  const calls: string[] = [];
  const step = (name: string) => jest.fn(async () => void calls.push(name));
  const recovery = new ChargeRecoveryService(
    { retryPending: step('settlement') } as unknown as ChargeSettlementService,
    {
      reservations: { sweepExpired: step('reservations') },
      sweepRfidStops: step('rfid'),
      sweepDueModes: step('modes'),
      retryUnknownStops: step('stops'),
    } as unknown as DriverChargingService,
    {
      expireStaleStarts: step('starts'),
      expireHardCapped: step('hardcap'),
    } as unknown as SessionTimersService,
    { sweep: jest.fn(async () => (calls.push('idle'), sweep())) } as unknown as IdleFeeService,
  );
  return { recovery, calls };
}

describe('ChargeRecoveryService.tick — phí chiếm chỗ', () => {
  it('gọi sweep ngay sau settlement.retryPending', async () => {
    const { recovery, calls } = build(jest.fn());
    await recovery.tick();
    expect(calls).toEqual([
      'reservations',
      'rfid',
      'modes',
      'settlement',
      'idle',
      'stops',
      'starts',
      'hardcap',
    ]);
  });

  it('sweep lỗi thì các bước sau vẫn chạy', async () => {
    const { recovery, calls } = build(
      jest.fn(() => {
        throw new Error('db down');
      }),
    );
    await recovery.tick();
    expect(calls.slice(-3)).toEqual(['stops', 'starts', 'hardcap']);
  });
});
