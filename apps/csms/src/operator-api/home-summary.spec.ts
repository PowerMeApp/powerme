import { AuthError } from '../users/auth.js';
import type { RevenueRow } from './revenue-report.js';
import { changePct, homePeriods, matchHomeSummaryRoute, sumSpan } from './home-summary.js';

const row = (day: string, vnd: number, sessions = 1): RevenueRow => ({
  key: day,
  operator_id: null,
  operator_name: null,
  site_id: null,
  site_name: null,
  charge_point_id: null,
  serial_number: null,
  day,
  csms_billed_session_count: sessions,
  csms_billed_energy_wh: 10_000,
  csms_billed_revenue_vnd: vnd,
  unattributed_session_count: 0,
  unattributed_energy_wh: 0,
});

const card = (p: ReturnType<typeof homePeriods>, key: string) => p.cards.find((c) => c[0] === key)!;

describe('homePeriods', () => {
  it('ngày Việt Nam: 27/11 01:00 giờ VN vẫn là 26/11 theo UTC', () => {
    const p = homePeriods(Date.parse('2026-11-26T18:00:00Z'));
    expect(p.today).toBe('2026-11-27');
    expect(card(p, 'today').slice(1)).toEqual([
      { from: '2026-11-27', to: '2026-11-27' },
      { from: '2026-11-26', to: '2026-11-26' },
    ]);
    expect(card(p, 'week').slice(1)).toEqual([
      { from: '2026-11-21', to: '2026-11-27' },
      { from: '2026-11-14', to: '2026-11-20' },
    ]);
    expect(card(p, 'month').slice(1)).toEqual([
      { from: '2026-11-01', to: '2026-11-27' },
      { from: '2026-10-01', to: '2026-10-27' },
    ]);
    expect(card(p, 'last_month').slice(1)).toEqual([
      { from: '2026-10-01', to: '2026-10-31' },
      null,
    ]);
    expect(p.trend).toEqual({ from: '2026-10-29', to: '2026-11-27' });
    expect(p.query).toEqual({ from: '2026-10-01', to: '2026-11-27' });
  });

  it('cùng kỳ tháng trước bị cắt ở cuối tháng (31/03 → 01–28/02)', () => {
    const p = homePeriods(Date.parse('2027-03-31T05:00:00Z'));
    expect(card(p, 'month')[2]).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    // Đầu tháng: 30 ngày xu hướng lùi xa hơn tháng trước.
    const early = homePeriods(Date.parse('2026-12-02T05:00:00Z'));
    expect(early.query.from).toBe('2026-11-01');
    expect(early.trend.from).toBe('2026-11-03');
  });

  it('qua năm', () => {
    const p = homePeriods(Date.parse('2027-01-05T05:00:00Z'));
    expect(card(p, 'last_month')[1]).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('sumSpan / changePct', () => {
  const rows = [row('2026-11-01', 100), row('2026-11-02', 200), row('2026-11-05', 50)];
  it('chỉ cộng các ngày trong khoảng', () => {
    const s = sumSpan(rows, { from: '2026-11-02', to: '2026-11-05' });
    expect(s.csms_billed_revenue_vnd).toBe(250);
    expect(s.csms_billed_session_count).toBe(2);
    expect(sumSpan(rows, { from: '2026-12-01', to: '2026-12-31' }).csms_billed_revenue_vnd).toBe(0);
  });
  it('phần trăm thay đổi, null khi kỳ trước bằng 0', () => {
    expect(changePct(150, 100)).toBe(50);
    expect(changePct(50, 100)).toBe(-50);
    expect(changePct(10, 0)).toBeNull();
  });
});

describe('matchHomeSummaryRoute', () => {
  it('chỉ đúng đường dẫn, không nhận tham số', () => {
    expect(matchHomeSummaryRoute('/home-summary', new URLSearchParams())).toBe(true);
    expect(matchHomeSummaryRoute('/revenue', new URLSearchParams())).toBe(false);
    expect(() => matchHomeSummaryRoute('/home-summary', new URLSearchParams('from=x'))).toThrow(
      AuthError,
    );
  });
});
