/** Home page statistics — periods and day series (features/insights); sums are on the server. */
import type { RevenueRow } from '@powerme/shared';
import {
  addDays,
  compactVnd,
  faultSeries,
  formatDuration,
  insightPeriods,
  revenueSeries,
} from '../src/features/insights/insightsModel';
import { EMPTY_BUCKET } from '../src/features/revenue/revenueModel';

const row = (day: string, vnd: number, sessions = 1): RevenueRow => ({
  key: day,
  operator_id: null,
  operator_name: null,
  site_id: null,
  site_name: null,
  charge_point_id: null,
  serial_number: null,
  day,
  ...EMPTY_BUCKET,
  csms_billed_revenue_vnd: vnd,
  csms_billed_session_count: sessions,
  csms_billed_energy_wh: 10_000,
});

describe('insightPeriods', () => {
  it('uses the Vietnam day: 27/11 01:00 in Vietnam is still 26/11 in UTC', () => {
    const p = insightPeriods(Date.parse('2026-11-26T18:00:00Z'));
    expect(p.month).toEqual({ from: '2026-11-01', to: '2026-11-27' });
    expect(p.trend).toEqual({ from: '2026-10-29', to: '2026-11-27' });
  });

  it('crosses the year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    const p = insightPeriods(Date.parse('2027-01-05T05:00:00Z'));
    expect(p.trend.from).toBe('2026-12-07');
  });
});

describe('day series', () => {
  it('has one point per day, zero on days without sessions', () => {
    const s = revenueSeries([row('2026-11-02', 200, 3)], { from: '2026-11-01', to: '2026-11-03' });
    expect(s.map((d) => [d.label, d.revenue, d.sessions, d.kwh])).toEqual([
      ['01/11', 0, 0, 0],
      ['02/11', 200, 3, 10],
      ['03/11', 0, 0, 0],
    ]);
  });
  it('fills the fault days the API leaves out', () => {
    const s = faultSeries(
      [{ day: '2026-11-02', critical: 1, major: 0, minor: 2, none: 0, total: 3 }],
      { from: '2026-11-01', to: '2026-11-02' },
    );
    expect(s).toEqual([
      { day: '2026-11-01', label: '01/11', critical: 0, major: 0, minor: 0, none: 0 },
      { day: '2026-11-02', label: '02/11', critical: 1, major: 0, minor: 2, none: 0 },
    ]);
  });
});

describe('formats', () => {
  it('durations', () => {
    expect(formatDuration(30)).toBe('< 1 phút');
    expect(formatDuration(5400)).toBe('1 giờ 30 phút');
    expect(formatDuration(7200)).toBe('2 giờ');
    expect(formatDuration(90_000)).toBe('1 ngày 1 giờ');
  });
  it('compact amounts for axes', () => {
    expect(compactVnd(1_250_000)).toBe('1,3 tr');
    expect(compactVnd(2_000_000_000)).toBe('2 tỷ');
    expect(compactVnd(45_000)).toBe('45 k');
  });
});
