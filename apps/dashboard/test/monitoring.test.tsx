/** Screens 17 and 18 (FE-03, UC-OPS-02) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { OperatorChargePoint, OperatorSummary } from '@powerme/shared';
import { ago } from '../src/features/chargePoints/format';
import { fakeCsms, renderApp, session, STAFF } from './render';

const SUMMARY: OperatorSummary = {
  charge_points: { total: 3, online: 2, offline: 1, by_lifecycle: { in_service: 3 } },
  connectors: { available: 2, in_use: 1, freeing_soon: 0, unavailable: 1, offline: 2 },
  open_faults: { total: 2, critical: 1, major: 1, minor: 0, none: 0 },
  sessions_to_review: 1,
  unattributed_sessions: 0,
  uncertain_starts: 0,
};
const recent = new Date(Date.now() - 12_000).toISOString();
const cp = (over: Partial<OperatorChargePoint> = {}): OperatorChargePoint => ({
  id: '1',
  serial_number: 'RH24D1-00001',
  display_code: 'PM-D1-HCM-0001',
  model: 'D1-120',
  lifecycle: 'in_service',
  connected: true,
  is_online: true,
  last_message_at: recent,
  site: {
    id: '1',
    site_code: 'HCM-DEMO-01',
    site_name: 'Trạm sạc demo Quận 1',
    latitude: 10.776889,
    longitude: 106.700806,
  },
  connectors: [
    {
      connector_id: '11',
      connector_no: 1,
      connector_type: 'ccs2',
      max_power_kw: 60,
      status: 'Charging',
      status_updated_at: recent,
      status_quality: 'fresh',
      error_code: null,
      active_session_id: '77',
    },
    {
      connector_id: '12',
      connector_no: 2,
      connector_type: 'ccs2',
      max_power_kw: 60,
      status: 'Faulted',
      status_updated_at: recent,
      status_quality: 'stale',
      error_code: 'GroundFailure',
      active_session_id: null,
    },
  ],
  offline_card_risk: false,
  offline_card_risk_reason: null,
  ...over,
});
const offline = cp({
  id: '2',
  serial_number: 'RH24D1-00002',
  display_code: null,
  is_online: false,
  connected: false,
  last_message_at: null,
  connectors: [
    {
      ...cp().connectors[0]!,
      connector_id: '21',
      status: 'Available',
      status_quality: 'offline',
      active_session_id: null,
    },
  ],
});
const SUMMARY_URL = 'GET /api/operator/v1/summary';
const LIST_URL = 'GET /api/operator/v1/charge-points';
const page = (items: OperatorChargePoint[], total = items.length, p = 1) => ({
  status: 200,
  body: { items, total, page: p, page_size: 10 },
});

describe('Tổng quan vận hành (màn 17)', () => {
  it('shows tiles from the summary, only groups that have data, with links', async () => {
    fakeCsms({
      'GET /api/operator/v1/me': { status: 200, body: STAFF },
      [SUMMARY_URL]: { status: 200, body: SUMMARY },
    });
    renderApp('/operator', session(STAFF));
    const cps = await screen.findByRole('region', { name: 'Trụ sạc' });
    expect(within(cps).getByText('2')).toBeInTheDocument();
    expect(within(cps).getByText('/ 3 đang kết nối')).toBeInTheDocument();
    expect(within(cps).getByText('1 mất kết nối')).toBeInTheDocument();
    const conns = screen.getByRole('region', { name: 'Súng sạc' });
    expect(within(conns).getByText('Sẵn sàng')).toBeInTheDocument();
    expect(within(conns).queryByText('Sắp trống')).toBeNull(); // 0 → hidden (D36)
    const faults = screen.getByRole('region', { name: 'Cảnh báo sự cố' });
    expect(within(faults).getByText('2 đang mở')).toBeInTheDocument();
    expect(within(faults).getByText('Nghiêm trọng')).toBeInTheDocument();
    expect(within(faults).getByRole('link', { name: 'Xem chi tiết →' })).toHaveAttribute(
      'href',
      '/operator/faults',
    );
    const queue = screen.getByRole('region', { name: 'Việc cần xử lý' });
    // Pending work comes first, highlighted, with a red count.
    expect(document.querySelector('.tiles')!.firstElementChild).toBe(queue);
    expect(queue).toHaveClass('tile-urgent');
    expect(within(queue).getByLabelText('1 phiên cần xem lại (đối soát)')).toHaveClass(
      'count-badge',
    );
    expect(within(queue).getByRole('link', { name: /phiên cần xem lại/ })).toHaveAttribute(
      'href',
      '/operator/sessions?needs_action=1&status=review',
    );
    expect(within(queue).queryByText(/chưa gắn tài xế/)).toBeNull();
  });

  it('an Operator without charge points sees that, and no connector tile', async () => {
    fakeCsms({
      'GET /api/operator/v1/me': { status: 200, body: STAFF },
      [SUMMARY_URL]: {
        status: 200,
        body: {
          ...SUMMARY,
          charge_points: { total: 0, online: 0, offline: 0, by_lifecycle: {} },
          open_faults: { total: 0, critical: 0, major: 0, minor: 0, none: 0 },
          sessions_to_review: 0,
        },
      },
    });
    renderApp('/operator', session(STAFF));
    expect(await screen.findByText('Đơn vị vận hành chưa có trụ sạc nào.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Súng sạc' })).toBeNull();
    expect(screen.getByText('Không có sự cố đang mở.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Việc cần xử lý' })).toBeNull();
  });
});

describe('Menu vận hành', () => {
  it('groups Trạm sạc, Trụ sạc and Cảnh báo sự cố; the folded group shows the open faults', async () => {
    fakeCsms({
      'GET /api/operator/v1/me': { status: 200, body: STAFF },
      [SUMMARY_URL]: { status: 200, body: SUMMARY },
    });
    const { user } = renderApp('/operator', session(STAFF));
    const nav = await screen.findByRole('navigation', { name: 'Vận hành' });
    await within(nav).findByLabelText('2 sự cố đang mở');
    const top = [...nav.querySelectorAll(':scope > .nav-link')].map((el) => el.textContent);
    expect(top).toEqual([
      'Tổng quan',
      'Đặt chỗ',
      'Trạm & trụ2',
      'Phiên sạc1',
      'Bảng giá & khuyến mãi',
      'Doanh thu',
    ]);
    const group = [...nav.querySelectorAll<HTMLElement>(':scope > .nav-group')].find((el) =>
      el.textContent?.startsWith('Trạm & trụ'),
    )!;
    expect(within(group).getByLabelText('2 sự cố đang mở')).toHaveClass('count-badge');
    // The badge sits by the label: the chevron still shows on the folded group.
    expect(group.querySelector('.mantine-NavLink-chevron')).not.toBeNull();
    await user.click(group);
    // Open: the count moves to Cảnh báo sự cố itself.
    await waitFor(() => expect(within(group).queryByLabelText('2 sự cố đang mở')).toBeNull());
    const faults = await within(nav).findByRole('link', { name: /Cảnh báo sự cố/ });
    expect(faults).toHaveAttribute('href', '/operator/faults');
    expect(within(faults).getByLabelText('2 sự cố đang mở')).toBeInTheDocument();
  });
});

describe('Danh sách trụ sạc (màn 18)', () => {
  it('lists raw connector statuses, error code, stale mark, session and Offline override; nav link', async () => {
    const seen = fakeCsms({ [LIST_URL]: page([cp(), offline]) });
    renderApp('/operator/charge-points', session(STAFF));
    const row = within(await screen.findByRole('row', { name: 'Trụ sạc PM-D1-HCM-0001' }));
    expect(row.getByText('Trạm sạc demo Quận 1')).toBeInTheDocument();
    expect(row.getByText('Đang kết nối')).toBeInTheDocument();
    expect(row.getByText('Đang sạc')).toBeInTheDocument();
    expect(row.getByText('Lỗi · GroundFailure')).toBeInTheDocument();
    expect(row.getByText(/có thể đã cũ/)).toBeInTheDocument();
    expect(row.getByText(/phiên 77/)).toBeInTheDocument();
    const off = within(screen.getByRole('row', { name: 'Trụ sạc RH24D1-00002' }));
    expect(off.getAllByText('Mất kết nối')).toHaveLength(2); // the charge point and its connector
    expect(off.queryByText('Available')).toBeNull();
    expect(off.getByText('chưa từng kết nối')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Trụ sạc' })).toHaveAttribute(
      'href',
      '/operator/charge-points',
    );
    // A top-level page has no breadcrumb (it would only repeat the title); the station name opens
    // the station page.
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(row.getByRole('link', { name: 'Trạm sạc demo Quận 1' })).toHaveAttribute(
      'href',
      '/operator/stations/1',
    );
    expect(seen.find((r) => r.path === '/api/operator/v1/charge-points')).toMatchObject({
      search: '?page=1&page_size=10',
    });
  });

  it('[TC-BRP52-05] T150: a charge point whose offline card authorisation is not confirmed off shows a warning badge', async () => {
    fakeCsms({
      [LIST_URL]: page([
        cp(),
        cp({
          id: '3',
          serial_number: 'RH24D1-00003',
          display_code: 'PM-D1-HCM-0003',
          offline_card_risk: true,
          offline_card_risk_reason: 'rejected',
        }),
      ]),
    });
    renderApp('/operator/charge-points', session(STAFF));
    const risky = within(await screen.findByRole('row', { name: 'Trụ sạc PM-D1-HCM-0003' }));
    const badge = risky.getByText('Rủi ro thẻ khi mất kết nối');
    expect(badge).toHaveClass('pill', 'major');
    expect(badge).toHaveAttribute('title', expect.stringContaining('từ chối tắt chấp nhận thẻ'));
    const safe = within(screen.getByRole('row', { name: 'Trụ sạc PM-D1-HCM-0001' }));
    expect(safe.queryByText('Rủi ro thẻ khi mất kết nối')).toBeNull();
  });

  it('shows charge points without a site selector or site search', async () => {
    const seen = fakeCsms({ [LIST_URL]: page([cp()]) });
    renderApp('/operator/charge-points', session(STAFF));
    await screen.findByRole('row', { name: 'Trụ sạc PM-D1-HCM-0001' });
    expect(screen.queryByRole('combobox', { name: 'Trạm sạc' })).toBeNull();
    expect(screen.queryByRole('searchbox', { name: 'Tìm trạm sạc' })).toBeNull();
    expect(seen.find((r) => r.path === '/api/operator/v1/charge-points')?.search).toBe(
      '?page=1&page_size=10',
    );
  });

  it('filters send online / lifecycle from page 1; the pager asks for page 2', async () => {
    const seen = fakeCsms({ [LIST_URL]: page([cp()], 25) });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    await screen.findByRole('row', { name: 'Trụ sạc PM-D1-HCM-0001' });
    expect(screen.getByText('Trang 1 / 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(seen.some((r) => r.search === '?page=2&page_size=10')).toBe(true));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Kết nối' }), 'Mất kết nối');
    await waitFor(() =>
      expect(seen.some((r) => r.search === '?online=false&page=1&page_size=10')).toBe(true),
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Vòng đời' }), 'Đã gỡ');
    await waitFor(() =>
      expect(
        seen.some((r) => r.search === '?lifecycle=decommissioned&online=false&page=1&page_size=10'),
      ).toBe(true),
    );
  });

  it('debounces charge point search and sends it from page 1', async () => {
    const seen = fakeCsms({ [LIST_URL]: page([]) });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    await user.type(await screen.findByRole('searchbox', { name: 'Tìm trụ sạc' }), '0001');
    await waitFor(() =>
      expect(seen.filter((r) => r.search.includes('charge_point_q='))).toEqual([
        expect.objectContaining({ search: '?charge_point_q=0001&page=1&page_size=10' }),
      ]),
    );
    expect(
      await screen.findByText('Không có trụ sạc nào khớp ô tìm kiếm và bộ lọc.'),
    ).toBeVisible();
  });

  it('empty result shows the empty state', async () => {
    fakeCsms({ [LIST_URL]: page([]) });
    renderApp('/operator/charge-points', session(STAFF));
    expect(await screen.findByText('Không có trụ sạc nào khớp bộ lọc.')).toBeInTheDocument();
  });

  it('"last seen" reads seconds, minutes, hours, days', () => {
    const now = Date.parse('2026-11-17T10:00:00Z');
    expect(ago('2026-11-17T09:59:48Z', now)).toBe('12 s trước');
    expect(ago('2026-11-17T09:55:00Z', now)).toBe('5 phút trước');
    expect(ago('2026-11-17T07:00:00Z', now)).toBe('3 giờ trước');
    expect(ago('2026-11-15T10:00:00Z', now)).toBe('2 ngày trước');
    expect(ago(null, now)).toBe('chưa từng kết nối');
  });
});

describe('Tạm ngừng trụ từ danh sách operator', () => {
  const disableUrl = 'POST /api/operator/v1/charge-points/1/disable';

  it('requires a reason, disables the selected charge point and refreshes its lifecycle', async () => {
    const list = page([cp()]);
    const seen = fakeCsms({
      [LIST_URL]: list,
      [disableUrl]: { status: 200, body: { charge_point_id: '1', lifecycle: 'disabled' } },
    });
    const { user } = renderApp(
      '/operator/charge-points',
      session({ ...STAFF, staff_role: 'technician' }),
    );
    await user.click(await screen.findByRole('button', { name: 'Tạm ngừng PM-D1-HCM-0001' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(await dialog.findByText('Nhập lý do')).toBeInTheDocument();
    expect(seen.some((r) => r.path.endsWith('/disable'))).toBe(false);
    await user.type(dialog.getByLabelText(/Lý do/), '  Bảo trì trụ  ');
    list.body.items[0] = cp({ lifecycle: 'disabled' });
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.path.endsWith('/disable'))?.body).toEqual({ reason: 'Bảo trì trụ' });
    expect(await screen.findByText('Đã tạm ngừng trụ PM-D1-HCM-0001.')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Hoạt động lại PM-D1-HCM-0001' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạm ngừng PM-D1-HCM-0001' })).toBeNull();
  });

  it('allows reactivation and shows an unconfirmed OCPP warning for an offline charge point', async () => {
    const seen = fakeCsms({
      [LIST_URL]: page([cp({ lifecycle: 'disabled', is_online: false })]),
      'POST /api/operator/v1/charge-points/1/enable': {
        status: 200,
        body: {
          charge_point_id: '1',
          lifecycle: 'in_service',
          warnings: ['change_availability_timeout'],
        },
      },
    });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Hoạt động lại PM-D1-HCM-0001' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Trụ đang mất kết nối/)).toBeInTheDocument();
    await user.type(dialog.getByLabelText(/Lý do/), 'Đã bảo trì xong');
    await user.click(dialog.getByRole('button', { name: 'Hoạt động lại' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.path.endsWith('/enable'))?.body).toEqual({
      reason: 'Đã bảo trì xong',
    });
    expect(await screen.findByText(/Trụ không trả lời lệnh đổi trạng thái/)).toBeInTheDocument();
  });

  it('keeps the dialog open when the server refuses a charge point with an active session', async () => {
    fakeCsms({
      [LIST_URL]: page([cp()]),
      [disableUrl]: { status: 409, body: { error: 'session_running' } },
    });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Tạm ngừng PM-D1-HCM-0001' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(
      await dialog.findByText(/Trụ đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ/),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('does not show lifecycle actions before first connection or after decommissioning', async () => {
    fakeCsms({
      [LIST_URL]: page([
        cp({ lifecycle: 'awaiting_connection' }),
        cp({ id: '2', display_code: 'CP-2', lifecycle: 'decommissioned' }),
      ]),
    });
    renderApp('/operator/charge-points', session(STAFF));
    await screen.findByRole('row', { name: 'Trụ sạc PM-D1-HCM-0001' });
    expect(screen.queryByRole('button', { name: /^Tạm ngừng / })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Hoạt động lại / })).toBeNull();
  });
});
