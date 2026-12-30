/**
 * T257: weekdays on the old price screens (a "Thứ" column only when a band is not every day, row
 * keys and names carry the weekdays, API order kept), "Đang áp dụng" by Vietnam weekday and time
 * whatever the machine's zone, and the read-only idle fee on a plan's page.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import type { IdleFee, TariffPeriod, TariffPlanDetail } from '@powerme/shared';
import { afterEach, vi } from 'vitest';
import { daysLabel, vnClock, vnDate } from '../src/features/pricing/format';
import { bandAt } from '../src/features/pricing/ScheduleTable';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const A = '/api/admin/v1/operators/1';
/** EVN-style bands as the plan routes return them: by start time, then weekdays. */
const WEEKLY: TariffPeriod[] = [
  {
    band: 'off_peak',
    time_start: '00:00',
    time_end: '06:00',
    price_per_kwh_vnd: 4000,
    days: [1, 2, 3, 4, 5, 6, 7],
  },
  {
    band: 'normal',
    time_start: '06:00',
    time_end: '17:30',
    price_per_kwh_vnd: 5500,
    days: [1, 2, 3, 4, 5, 6, 7],
  },
  {
    band: 'peak',
    time_start: '17:30',
    time_end: '22:30',
    price_per_kwh_vnd: 7000,
    days: [1, 2, 3, 4, 5, 6],
  },
  { band: 'normal', time_start: '17:30', time_end: '22:30', price_per_kwh_vnd: 5500, days: [7] },
  {
    band: 'normal',
    time_start: '22:30',
    time_end: '24:00',
    price_per_kwh_vnd: 5500,
    days: [1, 2, 3, 4, 5, 6, 7],
  },
];
const ALL_WEEK: TariffPeriod[] = [
  { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 2800 },
  { band: 'peak', time_start: '06:00', time_end: '20:00', price_per_kwh_vnd: 5500 },
  { band: 'normal', time_start: '20:00', time_end: '24:00', price_per_kwh_vnd: 3800 },
];
const FEE: IdleFee = {
  grace_min: 10,
  cap_vnd: 1_000_000,
  on_ac: false,
  steps: [
    { from_minute: 10, to_minute: 60, vnd_per_minute: 1000 },
    { from_minute: 60, to_minute: null, vnd_per_minute: 2000 },
  ],
};
const plan = (over: Partial<TariffPlanDetail> = {}): TariffPlanDetail => ({
  id: '7',
  version_no: 7,
  scope: 'default',
  site_id: null,
  site_name: null,
  site_code: null,
  state: 'in_use',
  effective_from: '2026-12-01',
  effective_to: null,
  band_count: 5,
  min_price_vnd: 4000,
  max_price_vnd: 7000,
  created_by: { id: '1', full_name: 'PowerMe Admin' },
  created_at: '2026-12-01T01:00:00.000Z',
  replaced_at: null,
  replaced_by: null,
  periods: WEEKLY,
  idle_fee: FEE,
  ...over,
});
const routes = (p: TariffPlanDetail) => ({
  'GET /api/admin/v1/operators': {
    status: 200,
    body: {
      items: [{ id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV', status: 'active' }],
      total: 1,
      page: 1,
      page_size: 100,
    },
  },
  [`GET ${A}/tariff-plans/7`]: { status: 200, body: p },
});

afterEach(() => {
  vi.useRealTimers();
});

describe('weekday helpers', () => {
  it('labels: every day, runs, single days', () => {
    expect(daysLabel(undefined)).toBe('Cả tuần');
    expect(daysLabel([1, 2, 3, 4, 5, 6, 7])).toBe('Cả tuần');
    expect(daysLabel([1, 2, 3, 4, 5, 6])).toBe('T2–T7');
    expect(daysLabel([7])).toBe('CN');
    expect(daysLabel([6, 7])).toBe('T7, CN');
    expect(daysLabel([1, 3, 5])).toBe('T2, T4, T6');
  });

  it('bandAt: 18:00 Monday is peak, 18:00 Sunday the Sunday band (Vietnam time)', () => {
    // 2026-12-28 is a Monday; 11:00 UTC = 18:00 in Vietnam.
    expect(bandAt(WEEKLY, new Date('2026-12-28T11:00:00Z'))).toBe(2);
    expect(bandAt(WEEKLY, new Date('2026-12-27T11:00:00Z'))).toBe(3);
  });

  it('bandAt does not use the machine zone: 17:30 UTC Sunday is 00:30 Monday in Vietnam', () => {
    const at = new Date('2026-12-27T17:30:00Z');
    expect(at.getUTCDay()).toBe(0);
    expect(vnClock(at)).toEqual({ weekday: 1, minutes: 30 });
    expect(bandAt(WEEKLY, at)).toBe(0);
    // Same instant written with another offset (as a machine in New York would hold it).
    expect(bandAt(WEEKLY, new Date('2026-12-27T12:30:00-05:00'))).toBe(0);
    expect(vnDate(0, at.getTime())).toBe('2026-12-28');
  });

  it('a band with no weekday match is not in force', () => {
    expect(bandAt([WEEKLY[2]!], new Date('2026-12-27T11:00:00Z'))).toBe(-1);
  });
});

describe('plan page with weekday bands', () => {
  it('a plan whose bands all apply every day shows as before (no "Thứ" column)', async () => {
    fakeCsms(routes(plan({ periods: ALL_WEEK, band_count: 3 })));
    renderApp('/admin/tariffs/7', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Khung giờ của biểu giá' }));
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Khung giờ',
      'Loại',
      'Giá',
    ]);
    expect(table.getByRole('row', { name: 'Khung giờ của biểu giá 06:00' })).toBeVisible();
  });

  it('EVN bands: a "Thứ" column, rows named with weekdays, API order kept', async () => {
    fakeCsms(routes(plan()));
    renderApp('/admin/tariffs/7', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Khung giờ của biểu giá' }));
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Khung giờ',
      'Thứ',
      'Loại',
      'Giá',
    ]);
    const rows = table.getAllByRole('row').slice(1);
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Khung giờ của biểu giá 00:00',
      'Khung giờ của biểu giá 06:00',
      'Khung giờ của biểu giá 17:30 T2–T7',
      'Khung giờ của biểu giá 17:30 CN',
      'Khung giờ của biểu giá 22:30',
    ]);
    const sunday = within(table.getByRole('row', { name: 'Khung giờ của biểu giá 17:30 CN' }));
    expect(sunday.getByText('CN')).toBeVisible();
    expect(sunday.getByText('Bình thường')).toBeVisible();
    expect(within(rows[0]!).getByText('Cả tuần')).toBeVisible();
  });

  it('"Đang áp dụng" at 18:00 Sunday sits on the Sunday row, at 18:00 Monday on peak', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-27T11:00:00Z'));
    fakeCsms(routes(plan()));
    const { unmount } = renderApp('/admin/tariffs/7', session(ADMIN));
    let table = within(await screen.findByRole('table', { name: 'Khung giờ của biểu giá' }));
    expect(
      within(table.getByRole('row', { name: 'Khung giờ của biểu giá 17:30 CN' })).getByText(
        'Đang áp dụng',
      ),
    ).toBeVisible();
    expect(table.getAllByText('Đang áp dụng')).toHaveLength(1);
    unmount();

    vi.setSystemTime(new Date('2026-12-28T11:00:00Z'));
    fakeCsms(routes(plan()));
    renderApp('/admin/tariffs/7', session(ADMIN));
    table = within(await screen.findByRole('table', { name: 'Khung giờ của biểu giá' }));
    expect(
      within(table.getByRole('row', { name: 'Khung giờ của biểu giá 17:30 T2–T7' })).getByText(
        'Đang áp dụng',
      ),
    ).toBeVisible();
  });

  it('"Xuất PDF" prints the weekdays too', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    fakeCsms(routes(plan()));
    const { user } = renderApp('/admin/tariffs/7', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Xuất PDF' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const sheet = within(screen.getByTestId('tariff-print-sheet'));
    expect(sheet.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Khung giờ',
      'Thứ',
      'Loại',
      'Giá (₫/kWh)',
    ]);
    expect(sheet.getByText('T2–T7')).toBeInTheDocument();
    expect(sheet.getByText('CN')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
  });
});

describe('idle fee on the plan page', () => {
  it('shows grace minutes, each step, the cap and AC', async () => {
    fakeCsms(routes(plan()));
    renderApp('/admin/tariffs/7', session(ADMIN));
    const card = within(await screen.findByRole('region', { name: 'Phí chiếm chỗ' }));
    expect(card.getByText('10 phút đầu sau khi sạc xong')).toBeVisible();
    expect(card.getByText('Phút 10 – 60')).toBeVisible();
    expect(card.getByText('1.000 ₫/phút')).toBeVisible();
    expect(card.getByText('Từ phút 60')).toBeVisible();
    expect(card.getByText('2.000 ₫/phút')).toBeVisible();
    expect(card.getByText('1.000.000 ₫')).toBeVisible();
    expect(card.getByText('Không thu')).toBeVisible();
    expect(card.getByText(/giữ nguyên khi công bố giá mới từ Pricing Lab/)).toBeVisible();
  });

  it('a cap of 0 means no idle fee', async () => {
    fakeCsms(routes(plan({ idle_fee: { ...FEE, cap_vnd: 0 } })));
    renderApp('/admin/tariffs/7', session(ADMIN));
    const card = within(await screen.findByRole('region', { name: 'Phí chiếm chỗ' }));
    expect(card.getByText('Không thu phí chiếm chỗ.')).toBeVisible();
    expect(card.queryByText('Tối đa mỗi phiên')).toBeNull();
  });
});
