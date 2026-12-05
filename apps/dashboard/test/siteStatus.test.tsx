/**
 * T224 — the station page shared by Admin and Operator against a fake CSMS: the tabs, "Tạm ngừng"
 * / "Hoạt động lại" with a required reason, the 409 refusals, the site's faults with filters in the
 * query string, the read-only tariff and the status history.
 */
import { screen, waitFor, within } from '@testing-library/react';
import dayjs from 'dayjs';
import type { AdminSite, SessionRow, SiteFault, SiteStatusEvent } from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session, STAFF } from './render';

const adminSite = (over: Partial<AdminSite> = {}): AdminSite => ({
  site_id: '7',
  site_code: 'HCM-Q1-01',
  site_name: 'Trạm Quận 1',
  operator_id: '1',
  operator_name: 'SaiGon EV Partners',
  address: '1 Lê Lợi, Quận 1',
  latitude: null,
  longitude: null,
  status: 'active',
  has_operator: false,
  charge_points: 0,
  in_service: 0,
  awaiting_connection: 0,
  models: [],
  created_at: '2026-11-20T03:00:00.000Z',
  ...over,
});
const empty = { status: 200, body: { items: [], total: 0, page: 1, page_size: 100 } };
const sessionRow = (id: string): SessionRow => ({
  id,
  transaction_no: 1000 + Number(id),
  charge_point_id: '1',
  serial_number: 'RH24D1-00001',
  display_code: 'Q1-01',
  connector_no: 1,
  connector_id: '11',
  id_tag: `TAG${id}`,
  origin: 'app_qr',
  payment_mode: 'csms_billed',
  status: 'reconciled',
  started_at: '2026-12-01T02:00:00.000Z',
  ended_at: '2026-12-01T03:00:00.000Z',
  meter_start_wh: 1000,
  meter_stop_wh: 21_000,
  energy_wh: 20_000,
  stop_reason: 'EVDisconnected',
  delivered_offline: false,
  has_conflict: false,
  debit_vnd: 80_000,
  driver: { id: '7', email: 'tai.xe@powerme.test', full_name: 'Lê Tài Xế' },
  site_id: '7',
  site_name: 'Trạm Quận 1',
  corrected_vnd: 0,
});
const sessionPage = (...items: SessionRow[]) => ({
  status: 200,
  body: { items, total: items.length, page: 1, page_size: 20 },
});
const ADMIN_BASE = {
  'GET /api/admin/v1/sites/7': { status: 200, body: adminSite() },
  'GET /api/admin/v1/network/charge-points': empty,
  'GET /api/admin/v1/users': empty,
};
const ownSite = (status: 'active' | 'suspended') => ({
  status: 200,
  body: {
    items: [
      {
        id: '5',
        site_code: 'HCM-Q1',
        site_name: 'Trạm Q1',
        address: null,
        status,
        latitude: null,
        longitude: null,
      },
    ],
    total: 1,
    page: 1,
    page_size: 100,
  },
});
const OPERATOR_BASE = {
  'GET /api/operator/v1/charge-points': empty,
  'GET /api/operator/v1/sites': ownSite('active'),
};
const event: SiteStatusEvent = {
  id: '1',
  from_status: 'active',
  to_status: 'suspended',
  actor_user_id: '1',
  actor_name: 'PowerMe Admin',
  actor_email: 'admin@powerme.test',
  reason: 'Bảo trì tủ điện',
  at: '2026-12-02T03:00:00Z',
};
const fault: SiteFault = {
  id: '91',
  event_no: 12,
  kind: 'faulted',
  charge_point_id: '31',
  charge_point_serial: 'RH-31',
  display_code: 'PM-D1-HCM-0031',
  connector_no: 1,
  error_code: 'GroundFailure',
  severity: 'critical',
  hint: 'x',
  status: 'resolved',
  raised_at: '2026-12-01T02:00:00Z',
  acknowledged_at: '2026-12-01T02:05:00Z',
  resolved_at: '2026-12-01T03:00:00Z',
  report_count: 0,
};

const posts = (seen: ReturnType<typeof fakeCsms>) => seen.filter((r) => r.method === 'POST');

describe('T224 trang trạm: trạng thái và các tab', () => {
  it('shows the seven tabs, "Thông tin" first with the status and the action', async () => {
    fakeCsms(ADMIN_BASE);
    renderApp('/admin/sites/7', session(ADMIN));
    await screen.findByRole('heading', { level: 1, name: 'Trạm Quận 1' });
    expect(
      within(screen.getByRole('tablist', { name: 'Trang trạm sạc' }))
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual([
      'Thông tin',
      'Trụ sạc',
      'Phiên sạc',
      'Sự cố',
      'Bảng giá',
      'Doanh thu',
      'Lịch sử trạng thái',
    ]);
    const info = within(screen.getByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(info.getByText('Hoạt động')).toBeInTheDocument();
    expect(info.getByRole('button', { name: 'Tạm ngừng' })).toBeInTheDocument();
  });

  it('Admin suspends with a required reason: empty is refused before calling the CSMS', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      'POST /api/admin/v1/sites/7/suspend': {
        status: 200,
        body: { site_id: '7', status: 'suspended', event },
      },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    await user.click(info.getByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Tạm ngừng trạm Trạm Quận 1' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(await dialog.findByText('Nhập lý do')).toBeInTheDocument();
    expect(posts(seen)).toEqual([]);
    await user.type(dialog.getByLabelText(/Lý do/), '  Bảo trì tủ điện ');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(seen)).toEqual([
      expect.objectContaining({
        path: '/api/admin/v1/sites/7/suspend',
        body: { reason: 'Bảo trì tủ điện' },
      }),
    ]);
    // The site is read again after the change.
    await waitFor(() =>
      expect(seen.filter((r) => r.path === '/api/admin/v1/sites/7').length).toBeGreaterThan(1),
    );
  });

  it('409 site_has_running_session: the message shows and the dialog stays open', async () => {
    fakeCsms({
      ...ADMIN_BASE,
      'POST /api/admin/v1/sites/7/suspend': {
        status: 409,
        body: { error: 'site_has_running_session', detail: 'x', running_sessions: 1 },
      },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    await user.click(info.getByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(
      await dialog.findByText(/Trạm đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ/),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('409 site_already_suspended has its own message', async () => {
    fakeCsms({
      ...ADMIN_BASE,
      'POST /api/admin/v1/sites/7/suspend': {
        status: 409,
        body: { error: 'site_already_suspended', detail: 'x' },
      },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    await user.click(info.getByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'x');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(await dialog.findByText(/Trạm đã ở trạng thái Tạm ngừng/)).toBeInTheDocument();
  });

  it('Operator resumes its own suspended station through the operator route', async () => {
    const seen = fakeCsms({
      ...OPERATOR_BASE,
      'GET /api/operator/v1/sites': ownSite('suspended'),
      'POST /api/operator/v1/sites/5/resume': {
        status: 200,
        body: {
          site_id: '5',
          status: 'active',
          event: { ...event, from_status: 'suspended', to_status: 'active' },
        },
      },
    });
    const { user } = renderApp('/operator/stations/5', session(STAFF));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(info.getByText('Tạm ngừng')).toBeInTheDocument();
    expect(info.getByText(`${STAFF.email} · ${STAFF.full_name}`)).toBeInTheDocument();
    await user.click(info.getByRole('button', { name: 'Hoạt động lại' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Cho trạm Trạm Q1 hoạt động lại' }),
    );
    await user.type(dialog.getByLabelText(/Lý do/), 'Đã sửa xong');
    await user.click(dialog.getByRole('button', { name: 'Hoạt động lại' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(seen).map((r) => [r.path, r.body])).toEqual([
      ['/api/operator/v1/sites/5/resume', { reason: 'Đã sửa xong' }],
    ]);
  });

  it('"Phiên sạc" (Admin): the session table pinned to the station, no "Trạm" filter', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      'GET /api/admin/v1/sessions': sessionPage(sessionRow('41')),
      'GET /api/admin/v1/sites': empty,
    });
    renderApp('/admin/sites/7?tab=sessions', session(ADMIN));
    expect(await screen.findByRole('row', { name: 'Phiên 41' })).toHaveTextContent('Q1-01');
    const search = seen.filter((r) => r.path === '/api/admin/v1/sessions').at(-1)!.search;
    expect(new URLSearchParams(search).get('site_id')).toBe('7');
    expect(screen.queryByLabelText('Trạm')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Xem các phiên sạc của trạm' })).toBeNull();
  });

  it('"Phiên sạc" (Operator): the session table of its own station (the CSMS scopes it)', async () => {
    const seen = fakeCsms({
      ...OPERATOR_BASE,
      'GET /api/operator/v1/sessions': sessionPage(sessionRow('42')),
    });
    renderApp('/operator/stations/5?tab=sessions', session(STAFF));
    expect(await screen.findByRole('row', { name: 'Phiên 42' })).toBeInTheDocument();
    const search = seen.filter((r) => r.path === '/api/operator/v1/sessions').at(-1)!.search;
    expect(new URLSearchParams(search).has('site_id')).toBe(false);
  });

  it('"Sự cố": the site faults, status filter in the query string, "Xóa lọc"', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      'GET /api/admin/v1/sites/7/faults': {
        status: 200,
        body: { items: [fault], total: 1, page: 1, page_size: 10 },
      },
    });
    const { user } = renderApp('/admin/sites/7?tab=faults', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Sự cố 12' }));
    expect(row.getByRole('link', { name: 'PM-D1-HCM-0031' })).toHaveAttribute(
      'href',
      '/admin/charge-points/31',
    );
    expect(row.getByText('Trụ báo lỗi · GroundFailure · Súng A')).toBeInTheDocument();
    // The fault number opens the fault detail page, in the area of this page.
    expect(row.getByRole('link', { name: '#12' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/admin\/faults\/\d+$/),
    );
    expect(row.getByText('Đã xử lý')).toBeInTheDocument();
    const faultSearch = () =>
      seen.filter((r) => r.path === '/api/admin/v1/sites/7/faults').at(-1)!.search;
    expect(faultSearch()).toBe('?page=1&page_size=10');
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'open');
    await waitFor(() => expect(faultSearch()).toBe('?status=open&page=1&page_size=10'));
    // Day range: the picked Vietnam days go as from / to (YYYY-MM-DD).
    await user.click(screen.getByLabelText('Khoảng ngày'));
    // The calendar opens on the current month; days 1 and 3 of it (not the greyed outside days).
    const day = (n: string) =>
      screen
        .getAllByRole('button')
        .find(
          (b) =>
            b.textContent === n && b.hasAttribute('aria-label') && !b.hasAttribute('data-outside'),
        )!;
    await user.click(day('1'));
    await user.click(day('3'));
    const month = dayjs().format('YYYY-MM');
    await waitFor(() =>
      expect(faultSearch()).toBe(
        `?status=open&from=${month}-01&to=${month}-03&page=1&page_size=10`,
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled());
    expect(screen.getByLabelText('Trạng thái')).toHaveValue('all');
  });

  it('"Bảng giá": only the tariff in force and the upcoming one, with a link to Pricing', async () => {
    const periods = [
      { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 3000 },
      { band: 'normal', time_start: '06:00', time_end: '24:00', price_per_kwh_vnd: 4000 },
    ];
    const seen = fakeCsms({
      ...OPERATOR_BASE,
      'GET /api/operator/v1/tariffs': {
        status: 200,
        body: {
          source: 'operator',
          current: { effective_from: '2026-11-01', effective_to: null, periods },
          upcoming: [{ effective_from: '2027-01-01', effective_to: null, periods }],
        },
      },
    });
    renderApp('/operator/stations/5?tab=pricing', session(STAFF));
    expect(
      await screen.findByRole('table', { name: 'Đang dùng biểu giá chung' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Sắp áp dụng' })).toBeInTheDocument();
    expect(screen.getAllByText('3.000 ₫/kWh')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Lập biểu giá mới' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Mở màn Giá & khuyến mãi để sửa biểu giá' }),
    ).toHaveAttribute('href', '/operator/pricing');
    expect(seen.find((r) => r.path === '/api/operator/v1/tariffs')!.search).toBe('?site_id=5');
  });

  it('"Bảng giá" for the Admin reads the tariff of the site under its Operator', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      'GET /api/admin/v1/operators/1/tariffs': {
        status: 200,
        body: { source: 'site', current: null, upcoming: [] },
      },
    });
    renderApp('/admin/sites/7?tab=pricing', session(ADMIN));
    expect(await screen.findByText(/Trạm chưa có biểu giá/)).toBeInTheDocument();
    expect(seen.find((r) => r.path === '/api/admin/v1/operators/1/tariffs')!.search).toBe(
      '?site_id=7',
    );
  });

  it('"Lịch sử trạng thái": who changed the status, when and why', async () => {
    fakeCsms({
      ...ADMIN_BASE,
      'GET /api/admin/v1/sites/7/status-events': { status: 200, body: { items: [event] } },
    });
    renderApp('/admin/sites/7?tab=history', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Lịch sử trạng thái trạm' }));
    expect(table.getByText('Bảo trì tủ điện')).toBeInTheDocument();
    expect(table.getByText('PowerMe Admin (admin@powerme.test)')).toBeInTheDocument();
    expect(table.getByText('Tạm ngừng')).toBeInTheDocument();
  });
});
