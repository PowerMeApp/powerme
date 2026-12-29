/** Screen 27 — Admin Dashboard (FE-14) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type {
  AdminSummary,
  FaultStats,
  HomeSummary,
  RevenueReport,
  RevenueRow,
} from '@powerme/shared';
import { defaultPeriod } from '../src/features/revenue/revenueModel';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const SUMMARY: AdminSummary = {
  operators: { total: 3, active: 2 },
  sites: 7,
  network: {
    in_service_online: 9,
    in_service_offline: 1,
    connectors: { available: 12, in_use: 5, freeing_soon: 0, unavailable: 1, offline: 2 },
    open_faults: { total: 4, critical: 1, major: 3, minor: 0, none: 0 },
  },
  users: { driver: 120, operator_staff: 6, admin: 2, suspended: 0 },
  charge_points: { by_lifecycle: { registered: 3, in_service: 10 }, online: 9 },
  rfid_cards: { active: 40, blocked: 1, unlinked: 0 },
  billing_exceptions: {
    late_payments: 2,
    invoices_needs_review: 1,
    failed_refunds: 0,
    closed_account_balances: 1,
  },
};
const op = (key: string, name: string, vnd: number): RevenueRow => ({
  key,
  operator_id: key,
  operator_name: name,
  site_id: null,
  site_name: null,
  charge_point_id: null,
  serial_number: null,
  day: null,
  csms_billed_session_count: 10,
  csms_billed_energy_wh: 100_000,
  csms_billed_revenue_vnd: vnd,
  unattributed_session_count: 0,
  unattributed_energy_wh: 0,
});
const REVENUE: RevenueReport = {
  ...defaultPeriod(),
  group_by: 'operator',
  operator_id: null,
  currency: 'VND',
  rows: [
    // The CSMS sends the top five, highest first.
    op('2', 'B Operator', 900_000),
    op('4', 'D Operator', 500_000),
    op('1', 'A Operator', 300_000),
    op('3', 'C Operator', 0),
  ],
  totals: {
    csms_billed_session_count: 40,
    csms_billed_energy_wh: 400_000,
    csms_billed_revenue_vnd: 1_700_000,
    unattributed_session_count: 2,
    unattributed_energy_wh: 9_000,
  },
  pending_reconciliation: { session_count: 0 },
  unsettled: { session_count: 0, by_reason: {} },
  generated_at: new Date().toISOString(),
};
const FAULT_STATS: FaultStats = {
  from: '2026-10-29',
  to: '2026-11-27',
  generated_at: new Date().toISOString(),
  totals: {
    raised: 5,
    resolved: 3,
    by_severity: { critical: 1, major: 3, minor: 1, none: 0 },
    by_kind: { faulted: 2, offline: 2, driver_report: 1 },
    mean_time_to_resolve_s: 5400,
  },
  days: [{ day: '2026-11-20', critical: 1, major: 3, minor: 1, none: 0, total: 5 }],
  top_charge_points: [
    { charge_point_id: '9', serial_number: 'CP-01', station_name: 'Trạm A', count: 3 },
  ],
};
const routes = (summary: AdminSummary) => ({
  'GET /api/admin/v1/me': { status: 200, body: ADMIN },
  'GET /api/admin/v1/summary': { status: 200, body: summary },
  'GET /api/admin/v1/revenue': { status: 200, body: REVENUE },
});

describe('Menu Admin', () => {
  it('has eight top-level entries; related screens sit in dropdown groups', async () => {
    fakeCsms(routes(SUMMARY));
    renderApp('/admin/billing', session(ADMIN));
    const nav = await screen.findByRole('navigation', { name: 'Quản trị nền tảng' });
    const top = [...nav.querySelectorAll(':scope > .nav-link')].map((el) => el.textContent);
    expect(top).toEqual([
      'Tổng quan',
      'Đặt chỗ',
      'Trạm & trụ',
      'Phiên sạc',
      'Khách hàng & thẻ',
      'Bảng giá & khuyến mãi',
      'Tài chính',
      'Tài khoản nhân sự',
    ]);
    // The group of the shown screen is open: its links are reachable.
    expect(within(nav).getByRole('link', { name: 'Ngoại lệ thanh toán' })).toHaveAttribute(
      'href',
      '/admin/billing',
    );
    expect(within(nav).getByRole('link', { name: 'Doanh thu & giao dịch' })).toHaveAttribute(
      'href',
      '/admin/revenue',
    );
  });

  it('a group can be folded while on one of its screens and stays highlighted', async () => {
    fakeCsms(routes(SUMMARY));
    const { user } = renderApp('/admin/billing', session(ADMIN));
    const nav = await screen.findByRole('navigation', { name: 'Quản trị nền tảng' });
    const finance = [...nav.querySelectorAll<HTMLElement>(':scope > .nav-group')].find(
      (el) => el.textContent === 'Tài chính',
    )!;
    // Open over its screen: the group is lightly highlighted, the screen's link fully.
    expect(finance).toHaveClass('nav-group-inside');
    expect(finance).not.toHaveAttribute('data-active');
    expect(within(nav).getByRole('link', { name: 'Ngoại lệ thanh toán' })).toHaveClass('active');
    await user.click(finance);
    await waitFor(() =>
      expect(within(nav).queryByRole('link', { name: 'Ngoại lệ thanh toán' })).toBeNull(),
    );
    // Folded: it stays folded (no reopening by itself) and carries the full highlight.
    expect(finance).toHaveAttribute('data-active');
    expect(finance.querySelector('.mantine-NavLink-chevron')).not.toBeNull();
    await user.click(finance);
    expect(
      await within(nav).findByRole('link', { name: 'Ngoại lệ thanh toán' }),
    ).toBeInTheDocument();
  });
});

describe('Tổng quan nền tảng (màn 27)', () => {
  it('shows accounts, charge points, RFID cards and billing work; zero groups stay hidden', async () => {
    fakeCsms(routes(SUMMARY));
    renderApp('/admin', session(ADMIN));
    const users = within(await screen.findByRole('region', { name: 'Tài khoản' }));
    expect(users.getByText('128')).toBeInTheDocument();
    expect(users.getByText('Tài xế')).toBeInTheDocument();
    expect(users.getByText('120')).toBeInTheDocument();
    expect(users.queryByText('Đang bị khoá')).toBeNull();
    const cps = within(screen.getByRole('region', { name: 'Trụ sạc đã đăng ký' }));
    expect(cps.getByText('13')).toBeInTheDocument();
    expect(cps.getByText('Đã đăng ký')).toBeInTheDocument();
    expect(cps.queryByText('Đã gỡ')).toBeNull();
    expect(cps.getByRole('link', { name: 'Xem chi tiết →' })).toHaveAttribute(
      'href',
      '/admin/charge-points',
    );
    const cards = within(screen.getByRole('region', { name: 'Thẻ RFID' }));
    expect(cards.getByText('Bị chặn')).toBeInTheDocument();
    expect(cards.queryByText('Chưa gắn tài xế')).toBeNull();
    // T161: the tile opens screen 30.
    expect(cards.getByRole('link', { name: 'Xem chi tiết →' })).toHaveAttribute(
      'href',
      '/admin/rfid-cards',
    );
    // FE-09: the billing tile shows when there is work; only groups with a count (D36).
    const billing = within(screen.getByRole('region', { name: 'Ngoại lệ thanh toán' }));
    // T228: the closed-account balances count is part of the total (2 + 1 + 0 + 1).
    expect(billing.getByText('4')).toBeInTheDocument();
    expect(billing.getByText('Trả muộn chờ hoàn')).toBeInTheDocument();
    expect(billing.getByText('Tài khoản đóng còn số dư')).toBeInTheDocument();
    expect(billing.queryByText('Hoàn tiền thất bại')).toBeNull();
    expect(billing.getByRole('link', { name: 'Xem chi tiết →' })).toHaveAttribute(
      'href',
      '/admin/billing',
    );
  });

  it('shows suspended accounts when there are some', async () => {
    fakeCsms(routes({ ...SUMMARY, users: { ...SUMMARY.users, suspended: 3 } }));
    renderApp('/admin', session(ADMIN));
    const users = within(await screen.findByRole('region', { name: 'Tài khoản' }));
    expect(users.getByText('Đang bị khoá')).toBeInTheDocument();
  });

  it('an empty platform says so instead of zero tiles', async () => {
    fakeCsms(
      routes({
        operators: { total: 0, active: 0 },
        sites: 0,
        network: {
          in_service_online: 0,
          in_service_offline: 0,
          connectors: { available: 0, in_use: 0, freeing_soon: 0, unavailable: 0, offline: 0 },
          open_faults: { total: 0, critical: 0, major: 0, minor: 0, none: 0 },
        },
        users: { driver: 0, operator_staff: 0, admin: 0, suspended: 0 },
        charge_points: { by_lifecycle: {}, online: 0 },
        rfid_cards: { active: 0, blocked: 0, unlinked: 0 },
        billing_exceptions: {
          late_payments: 0,
          invoices_needs_review: 0,
          failed_refunds: 0,
          closed_account_balances: 0,
        },
      }),
    );
    renderApp('/admin', session(ADMIN));
    expect(
      await screen.findByText('Nền tảng chưa có tài khoản, trụ sạc hay thẻ RFID nào.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('platform statistics: top Operators of the month, faults, network, Operators and stations', async () => {
    const seen = fakeCsms({
      ...routes(SUMMARY),
      'GET /api/admin/v1/faults/stats': { status: 200, body: FAULT_STATS },
    });
    renderApp('/admin', session(ADMIN));
    // Top 5 by revenue this month, Operators without revenue left out.
    const rev = within(
      await screen.findByRole('region', { name: 'Top đơn vị vận hành theo doanh thu' }),
    );
    const top = within(rev.getByRole('list', { name: 'Top đơn vị vận hành' }));
    expect(top.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'B Operator · 10 phiên900.000 ₫',
      'D Operator · 10 phiên500.000 ₫',
      'A Operator · 10 phiên300.000 ₫',
    ]);
    const { from, to } = defaultPeriod();
    await waitFor(() =>
      expect(
        seen.some(
          (r) =>
            r.path === '/api/admin/v1/revenue' &&
            r.search ===
              `?from=${from}&to=${to}&group_by=operator&page=1&page_size=5&sort=csms_billed_revenue_vnd&order=desc`,
        ),
      ).toBe(true),
    );
    expect(seen.some((r) => r.path === '/api/admin/v1/faults/stats')).toBe(true);
    const faults = within(screen.getByRole('region', { name: 'Sự cố theo ngày' }));
    expect(faults.getByText('5')).toBeInTheDocument();
    expect(faults.getByText('1 giờ 30 phút')).toBeInTheDocument();
    const kinds = within(screen.getByRole('region', { name: 'Nguồn sự cố' }));
    expect(kinds.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Trụ báo lỗi (OCPP)240%',
      'Mất kết nối240%',
      'Tài xế báo120%',
    ]);
    const worst = within(screen.getByRole('list', { name: 'Trụ sạc nhiều sự cố' }));
    expect(worst.getByText('CP-01')).toBeInTheDocument();
    // Admin has no charge point page: the serial is plain text.
    expect(worst.queryByRole('link')).toBeNull();
    const net = within(screen.getByRole('region', { name: 'Mạng lưới trụ sạc' }));
    expect(net.getByText(/\/ 10 trụ đang hoạt động, đang kết nối/)).toBeInTheDocument();
    expect(net.getByText('Sẵn sàng')).toBeInTheDocument();
    expect(net.queryByText('Sắp trống')).toBeNull();
    expect(net.getByLabelText('4 sự cố đang mở')).toHaveClass('count-badge');
    expect(net.getByText('1 nghiêm trọng')).toBeInTheDocument();
    // One operating company: the tile counts stations only and opens the station list.
    expect(screen.queryByRole('region', { name: 'Đơn vị vận hành và trạm sạc' })).toBeNull();
    const sites = within(screen.getByRole('region', { name: 'Trạm sạc' }));
    expect(sites.getByText('7')).toBeInTheDocument();
  });

  it('revenue cards and trends come from the server home summary, not from day rows', async () => {
    const bucket = (vnd: number, sessions: number) => ({
      csms_billed_session_count: sessions,
      csms_billed_energy_wh: sessions * 10_000,
      csms_billed_revenue_vnd: vnd,
      unattributed_session_count: 0,
      unattributed_energy_wh: 0,
    });
    const span = (from: string, to: string) => ({ from, to });
    const HOME: HomeSummary = {
      today: '2026-11-30',
      periods: [
        {
          key: 'today',
          ...span('2026-11-30', '2026-11-30'),
          ...bucket(150_000, 3),
          previous: { ...span('2026-11-29', '2026-11-29'), csms_billed_revenue_vnd: 100_000 },
          change_pct: 50,
        },
        {
          key: 'week',
          ...span('2026-11-24', '2026-11-30'),
          ...bucket(150_000, 3),
          previous: { ...span('2026-11-17', '2026-11-23'), csms_billed_revenue_vnd: 0 },
          change_pct: null,
        },
        {
          key: 'month',
          ...span('2026-11-01', '2026-11-30'),
          ...bucket(150_000, 3),
          previous: { ...span('2026-10-01', '2026-10-30'), csms_billed_revenue_vnd: 300_000 },
          change_pct: -50,
        },
        {
          key: 'last_month',
          ...span('2026-10-01', '2026-10-31'),
          ...bucket(300_000, 6),
          previous: null,
          change_pct: null,
        },
      ],
      days: Array.from({ length: 30 }, (_, i) => ({
        day: `2026-11-${String(i + 1).padStart(2, '0')}`,
        ...bucket(i === 29 ? 150_000 : 0, i === 29 ? 3 : 0),
      })),
      generated_at: '2026-11-30T05:00:00Z',
    };
    const seen = fakeCsms({
      ...routes(SUMMARY),
      'GET /api/admin/v1/home-summary': { status: 200, body: HOME },
    });
    renderApp('/admin', session(ADMIN));
    const today = within(await screen.findByRole('region', { name: 'Doanh thu hôm nay' }));
    expect(today.getByText('150.000 ₫')).toBeInTheDocument();
    expect(today.getByText(/\+50%/)).toBeInTheDocument();
    const week = within(screen.getByRole('region', { name: 'Doanh thu 7 ngày qua' }));
    expect(week.getByText(/Chưa có số liệu 7 ngày trước đó để so sánh/)).toBeInTheDocument();
    const month = within(screen.getByRole('region', { name: 'Doanh thu tháng này' }));
    expect(month.getByText(/-50%/)).toBeInTheDocument();
    const last = within(screen.getByRole('region', { name: 'Doanh thu tháng trước' }));
    expect(last.getByText('300.000 ₫')).toBeInTheDocument();
    expect(last.queryByText(/so với/)).toBeNull();
    // The sessions trend uses the server's days.
    const trend = within(screen.getByRole('region', { name: 'Phiên sạc theo ngày' }));
    expect(trend.getByText(/^3 phiên · /)).toBeInTheDocument();
    // The browser no longer asks revenue by day to add it up.
    expect(seen.filter((r) => r.path === '/api/admin/v1/home-summary')).toHaveLength(1);
    expect(seen.some((r) => r.search.includes('group_by=day'))).toBe(false);
  });
});

it('WP3 shows durable exhausted RFID protection independently of revenue and billing tiles', async () => {
  const { RFID_PROTECTION } = await import('./rfidProtectionFixture');
  fakeCsms(routes({ ...SUMMARY, rfid_credit_protection: RFID_PROTECTION } as AdminSummary));
  renderApp('/admin', session(ADMIN));
  const region = within(await screen.findByRole('region', { name: 'Bảo vệ credit RFID' }));
  expect(region.getByText('Đã hết lượt tự động dừng')).toBeInTheDocument();
  expect(region.getByText('PM-DC120-HCM-1101')).toBeInTheDocument();
  expect(region.getByText('Súng A')).toBeInTheDocument();
  expect(region.getByText('4 / 4')).toBeInTheDocument();
  expect(region.getByText('72')).toBeInTheDocument();
  expect(region.getByText('Tài khoản đã đóng, còn nghĩa vụ')).toBeInTheDocument();
});
