import { bookingWindow, lateCancellation, DriverReservations } from './driver-reservations.js';
import * as tariff from './tariff-preview.js';
import type { Db } from '../db/db.module.js';
import type { ConnectionRegistry } from '../ocpp-gateway/connection-registry.js';
describe('T238 giữ chỗ theo ETA đường bộ', () => {
  it.each([
    [60, 'normal', 5, true],
    [480, 'normal', 11, true],
    [480, 'peak', 13, true],
    [600, 'peak', 15, true],
    [601, 'peak', 16, false],
    [660, 'peak', 16, false],
    [720, 'off_peak', 15, true],
    [721, 'normal', 16, false],
  ] as const)('ETA %s, khung %s', (seconds, band, minutes, eligible) => {
    expect(bookingWindow(seconds, band)).toMatchObject({ hold_minutes: minutes, eligible });
  });
  it('hủy ở giây 59 miễn phí, giây 60 áp phí nếu còn tối đa 5 phút', () => {
    expect(lateCancellation(0, 300000, 59999)).toBe(false);
    expect(lateCancellation(0, 300000, 60000)).toBe(true);
    expect(lateCancellation(0, 900000, 60000)).toBe(false);
  });
});

it.each([
  ['normal', 480, 3, 11, true],
  ['peak', 480, 5, 13, true],
  ['peak', 601, 5, 16, false],
] as const)(
  'quote exposes the unchanged fee policy and ETA-only eligibility for %s/%s',
  async (band, eta, buffer, minutes, eligible) => {
    const previews = jest.spyOn(tariff, 'driverTariffPreviews').mockResolvedValue(
      new Map([
        [
          '1',
          tariff.buildPreview(
            [
              {
                effective_from: '2020-01-01',
                band,
                time_start: '00:00',
                time_end: '24:00',
                price: '3000',
              },
            ],
            '2026-12-04',
            '10:00:00',
          ),
        ],
      ]),
    );
    const query = jest.fn();
    const reservations = new DriverReservations(
      { $client: { query } } as unknown as Db,
      {} as ConnectionRegistry,
      600000,
    );
    try {
      expect(await reservations.quote('1', eta)).toEqual({
        eta_seconds: eta,
        buffer_minutes: buffer,
        hold_minutes: minutes,
        eligible,
        held_vnd: 20000,
        late_cancel_fee_vnd: 10000,
        no_show_fee_vnd: 20000,
        free_cancel_grace_seconds: 60,
        late_cancel_window_seconds: 300,
        policy_version: 'eta-tariff-v1',
      });
      expect(query).not.toHaveBeenCalled();
    } finally {
      previews.mockRestore();
    }
  },
);
it('late cancellation includes exactly the last 300 seconds after the 60-second grace', () => {
  expect(lateCancellation(0, 360000, 60000)).toBe(true);
  expect(lateCancellation(0, 360001, 60000)).toBe(false);
});
