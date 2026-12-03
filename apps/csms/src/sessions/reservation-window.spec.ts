import { bookingWindow, lateCancellation } from './driver-reservations.js';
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
