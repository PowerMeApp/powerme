/**
 * T253a — phí chiếm chỗ (idle-fee.ts, BR-P67), hàm thuần. Phút đếm từ lúc ngừng cấp điện, tính cả
 * 10 phút miễn phí: idleFee(10) = 0, idleFee(11) = 1.000, idleFee(75) = 80.000.
 */
import {
  DEFAULT_IDLE_FEE,
  checkIdleFeeSchedule,
  idleFee,
  idleFeeLines,
  idleMinutes,
  minutesToCap,
  type IdleFeeSchedule,
} from './idle-fee.js';

const withSteps = (steps: IdleFeeSchedule['steps'], over: Partial<IdleFeeSchedule> = {}) => ({
  ...DEFAULT_IDLE_FEE,
  steps,
  ...over,
});
const grace20: IdleFeeSchedule = { ...DEFAULT_IDLE_FEE, graceMin: 20 };

describe('T253a idle-fee', () => {
  it.each`
    minutes | vnd          | note
    ${0}    | ${0}         | ${''}
    ${8}    | ${0}         | ${''}
    ${10}   | ${0}         | ${'TC-F20-04'}
    ${11}   | ${1_000}     | ${'TC-F20-04'}
    ${25}   | ${15_000}    | ${''}
    ${40}   | ${30_000}    | ${''}
    ${60}   | ${50_000}    | ${''}
    ${61}   | ${52_000}    | ${''}
    ${75}   | ${80_000}    | ${'TC-F20-03'}
    ${120}  | ${170_000}   | ${''}
    ${121}  | ${174_000}   | ${''}
    ${327}  | ${998_000}   | ${''}
    ${328}  | ${1_000_000} | ${''}
    ${600}  | ${1_000_000} | ${'TC-F20-05'}
  `('$note idleFee($minutes) = $vnd đ (bậc mặc định)', ({ minutes, vnd }) => {
    expect(idleFee(minutes)).toBe(vnd);
  });

  it('minutesToCap: 328 với bậc mặc định; 330 khi miễn phí 20 phút', () => {
    expect(minutesToCap()).toBe(328);
    expect(minutesToCap(grace20)).toBe(330);
    expect(idleFee(329, grace20)).toBe(996_000);
    expect(idleFee(330, grace20)).toBe(1_000_000);
  });

  it('minutesToCap: bậc cuối giá 0 và trần không chạm tới → null', () => {
    const s = withSteps([
      { fromMinute: 11, toMinute: 60, vndPerMinute: 1_000 },
      { fromMinute: 61, toMinute: null, vndPerMinute: 0 },
    ]);
    expect(minutesToCap(s)).toBeNull();
    expect(idleFee(10_000, s)).toBe(50_000);
  });

  it('idleFeeLines(75): 50 phút × 1.000 + 15 phút × 2.000; idleFeeLines(10) rỗng', () => {
    expect(idleFeeLines(75)).toEqual([
      { fromMinute: 11, toMinute: 60, minutes: 50, vndPerMinute: 1_000, amountVnd: 50_000 },
      { fromMinute: 61, toMinute: 75, minutes: 15, vndPerMinute: 2_000, amountVnd: 30_000 },
    ]);
    expect(idleFeeLines(10)).toEqual([]);
  });

  it('graceMin 20, bậc giữ nguyên: phút 20 → 0; 25 → 5.000; 75 → 70.000', () => {
    expect(idleFee(20, grace20)).toBe(0);
    expect(idleFee(25, grace20)).toBe(5_000);
    expect(idleFee(75, grace20)).toBe(70_000);
    expect(idleFeeLines(25, grace20)).toEqual([
      { fromMinute: 21, toMinute: 25, minutes: 5, vndPerMinute: 1_000, amountVnd: 5_000 },
    ]);
  });

  it('idleMinutes: làm tròn xuống, until sớm hơn → 0', () => {
    const ended = new Date('2026-12-26T18:00:00+07:00');
    expect(idleMinutes(ended, new Date('2026-12-26T18:10:59+07:00'))).toBe(10);
    expect(idleMinutes(ended, new Date('2026-12-26T18:11:00+07:00'))).toBe(11);
    expect(idleMinutes(ended, ended)).toBe(0);
    expect(idleMinutes(ended, new Date('2026-12-26T17:59:00+07:00'))).toBe(0);
    expect(() => idleMinutes(ended, new Date('không phải ngày'))).toThrow(/không hợp lệ/);
  });

  it.each([
    [
      'bậc hở',
      withSteps([
        { fromMinute: 11, toMinute: 60, vndPerMinute: 1_000 },
        { fromMinute: 62, toMinute: null, vndPerMinute: 2_000 },
      ]),
      /hở sau phút 60/,
    ],
    [
      'bậc chồng',
      withSteps([
        { fromMinute: 11, toMinute: 60, vndPerMinute: 1_000 },
        { fromMinute: 60, toMinute: null, vndPerMinute: 2_000 },
      ]),
      /chồng/,
    ],
    [
      'bậc cuối có toMinute',
      withSteps([{ fromMinute: 11, toMinute: 60, vndPerMinute: 1_000 }]),
      /bậc cuối phải có toMinute null/,
    ],
    [
      'bậc đầu bắt đầu ở 12 khi miễn phí 10',
      withSteps([{ fromMinute: 12, toMinute: null, vndPerMinute: 1_000 }]),
      /bắt đầu/,
    ],
    ['giá âm', withSteps([{ fromMinute: 11, toMinute: null, vndPerMinute: -1 }]), /vndPerMinute/],
    [
      'giá số lẻ',
      withSteps([{ fromMinute: 11, toMinute: null, vndPerMinute: 1_000.5 }]),
      /vndPerMinute/,
    ],
    ['trần NaN', { ...DEFAULT_IDLE_FEE, capVnd: Number.NaN }, /capVnd/],
    ['không có bậc', withSteps([]), /ít nhất một bậc/],
  ])('từ chối biểu phí: %s', (_name, s, message) => {
    expect(() => checkIdleFeeSchedule(s)).toThrow(message);
    expect(() => idleFee(75, s)).toThrow(message);
    expect(() => minutesToCap(s)).toThrow(message);
  });

  it('từ chối số phút −1, số lẻ, NaN', () => {
    for (const bad of [-1, 10.5, Number.NaN])
      expect(() => idleFee(bad)).toThrow(/số phút phải là số nguyên/);
  });

  it('phí không giảm khi số phút tăng (0 → 600)', () => {
    let previous = 0;
    for (let minute = 0; minute <= 600; minute++) {
      const fee = idleFee(minute);
      expect(fee).toBeGreaterThanOrEqual(previous);
      previous = fee;
    }
  });
});
