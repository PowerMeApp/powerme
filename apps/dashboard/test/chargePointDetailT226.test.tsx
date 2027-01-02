/**
 * T226 — charge point page in Admin and Operator mode, lifecycle reasons and warnings (T225), the
 * connector drawer (T227) and the links from the registry, network monitor and admin station page.
 */
import { screen, waitFor, within } from '@testing-library/react';
import type {
  ConnectorLive,
  OperatorChargePointDetail,
  OperatorFault,
  RegistryChargePoint,
} from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session, STAFF, type Seen } from './render';
import { vi } from 'vitest';

const recent = new Date(Date.now() - 20_000).toISOString();
const gun = (no: number, over: Partial<ConnectorLive> = {}): ConnectorLive => ({
  connector_id: String(10 + no),
  connector_no: no,
  connector_type: 'ccs2',
  max_power_kw: 60,
  status: 'Available',
  status_updated_at: recent,
  status_quality: 'fresh',
  error_code: null,
  active_session_id: null,
  ...over,
});
const DETAIL: OperatorChargePointDetail = {
  id: '5',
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
    latitude: null,
    longitude: null,
  },
  connectors: [gun(1), gun(2)],
  firmware_version: '1.4.2',
  rated_power_kw: 120,
  reports_soc: true,
  supports_reservation: false,
  offline_card_risk: false,
  offline_card_risk_reason: null,
  offline_auth_check: null,
  open_faults: [],
  recent_commands: [],
};
const OP_DETAIL = 'GET /api/operator/v1/charge-points/5';
const ADMIN_DETAIL = 'GET /api/admin/v1/charge-points/5/detail';
const ok = (body: unknown) => ({ status: 200, body });
/** One session row of the T223 list (only what the table shows). */
const sessionRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  transaction_no: 1000 + Number(id),
  charge_point_id: '5',
  serial_number: 'RH24D1-00001',
  display_code: 'PM-D1-HCM-0001',
  connector_no: 2,
  connector_id: '12',
  id_tag: 'TAG',
  origin: 'rfid',
  payment_mode: 'csms_billed',
  status: 'reconciled',
  started_at: '2026-12-01T02:00:00.000Z',
  ended_at: '2026-12-01T03:00:00.000Z',
  energy_wh: 5000,
  delivered_offline: false,
  has_conflict: false,
  debit_vnd: 20000,
  site_id: '1',
  site_name: 'Trạm sạc demo Quận 1',
  ...over,
});
const sessionPage = (...items: unknown[]) =>
  ok({ items, total: items.length, page: 1, page_size: 20 });
/** T226: one page of a connector history route (10 rows a page in the drawer). */
const historyPage = (items: unknown[], over: Record<string, unknown> = {}) =>
  ok({ items, total: items.length, page: 1, page_size: 10, ...over });
type HistoryItem = Record<string, unknown>;
/**
 * T226: stand-in for one connector history route that filters and pages like the CSMS
 * (to_status / kind / cleared / from / to, then page / page_size; newest first). Other requests go
 * to the fakeCsms stub installed before; every history request is recorded in `seen`.
 */
function serveHistory(
  seen: Seen[],
  path: string,
  all: HistoryItem[],
  time: string,
  extra: Record<string, unknown> = {},
) {
  const base = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request) => {
      const url = new URL(input.url);
      if (url.pathname !== path) return base(input);
      seen.push({
        method: 'GET',
        path,
        search: url.search,
        authorization: null,
        idempotencyKey: null,
        body: null,
      });
      const q = url.searchParams;
      const at = (r: HistoryItem) => Date.parse(String(r[time]));
      const rows = all
        .filter((r) => !q.get('to_status') || r.status === q.get('to_status'))
        .filter((r) => !q.get('kind') || r.kind === q.get('kind'))
        .filter((r) => !q.get('cleared') || !!r.cleared_at === (q.get('cleared') === 'true'))
        .filter((r) => !q.get('from') || at(r) >= Date.parse(q.get('from')!))
        .filter((r) => !q.get('to') || at(r) < Date.parse(q.get('to')!))
        .sort((a, b) => at(b) - at(a));
      const page = Number(q.get('page') ?? 1);
      const size = Number(q.get('page_size') ?? 50);
      const body = {
        items: rows.slice((page - 1) * size, page * size),
        total: rows.length,
        page,
        page_size: size,
        ...extra,
      };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
}
const query = (seen: { path: string; search: string }[], path: string) =>
  Object.fromEntries(new URLSearchParams(seen.filter((r) => r.path === path).at(-1)?.search));

describe('T226 trang chi tiết trụ — Admin', () => {
  it('Admin: đọc route admin, chỉ có Tạm ngừng; không có thao tác của Operator', async () => {
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok(DETAIL),
      'GET /api/admin/v1/sessions': sessionPage(sessionRow('77')),
    });
    const { user } = renderApp('/admin/charge-points/5', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'PM-D1-HCM-0001' })).toBeInTheDocument();
    expect(seen.some((r) => r.path === '/api/operator/v1/charge-points/5')).toBe(false);
    expect(screen.getByRole('button', { name: 'Tạm ngừng' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sửa thông số' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Gỡ trụ' })).toBeNull();
    // Breadcrumb back to the registry; the station links to the admin station page.
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    expect(crumbs.getByRole('link', { name: 'Trụ sạc' })).toHaveAttribute(
      'href',
      '/admin/charge-points',
    );
    expect(crumbs.getByRole('link', { name: 'Trạm sạc demo Quận 1' })).toHaveAttribute(
      'href',
      '/admin/sites/1',
    );
    // Every tab of the task, in order.
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/\d+$/, ''))).toEqual([
      'Thông tin',
      'Súng',
      'Phiên sạc',
      'Sự cố',
      'Lệnh',
      'Kết nối',
      'Lịch sử trạng thái',
      'Hiệu suất',
    ]);
    // No remote controls for Admin.
    await user.click(screen.getByRole('tab', { name: 'Lệnh' }));
    expect(screen.queryByText('Điều khiển từ xa')).toBeNull();
    expect(screen.getByText('Chưa có lệnh nào.')).toBeInTheDocument();
    // Sessions tab: the T223 table pinned to this charge point (no station / charge point filter).
    await user.click(screen.getByRole('tab', { name: 'Phiên sạc' }));
    expect(await screen.findByRole('row', { name: 'Phiên 77' })).toBeInTheDocument();
    expect(query(seen, '/api/admin/v1/sessions')).toMatchObject({
      charge_point_id: '5',
      page: '1',
    });
    expect(screen.queryByRole('combobox', { name: 'Trụ' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Trạm' })).toBeNull();
  });

  it('Admin, tab Sự cố: cả sự cố đã đóng (route admin), chỉ xem, không có cột Thao tác', async () => {
    const fault = (over: Partial<OperatorFault>): OperatorFault => ({
      id: '7',
      event_no: 3,
      kind: 'faulted',
      charge_point_id: '5',
      charge_point_serial: 'RH24D1-00001',
      station_name: 'Trạm sạc demo Quận 1',
      connector_no: 1,
      error_code: 'GroundFailure',
      severity: 'critical',
      hint: 'Lỗi chạm đất',
      status: 'resolved',
      raised_at: '2026-12-01T13:49:50Z',
      acknowledged_at: '2026-12-01T13:49:55Z',
      resolved_at: '2026-12-01T13:50:14Z',
      reset: null,
      charge_point_online: true,
      report_count: 0,
      // What the Operator could do; the Admin table never shows it.
      allowed_actions: ['close'],
      ...over,
    });
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok(DETAIL),
      'GET /api/admin/v1/faults': ok({
        items: [
          fault({ id: '8', event_no: 4, status: 'acknowledged', resolved_at: null }),
          fault({}),
        ],
        total: 2,
        page: 1,
        page_size: 10,
      }),
    });
    const { user } = renderApp('/admin/charge-points/5?tab=faults', session(ADMIN));
    const closed = await screen.findByRole('row', { name: 'Sự cố #3' });
    expect(within(closed).getByText('Đã xử lý')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Sự cố #4' })).toBeInTheDocument();
    expect(query(seen, '/api/admin/v1/faults')).toMatchObject({
      status: 'all',
      charge_point_id: '5',
    });
    expect(seen.some((r) => r.path === '/api/operator/v1/faults')).toBe(false);
    expect(screen.queryByRole('columnheader', { name: 'Thao tác' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Đóng|Xác nhận|Khởi động lại/ })).toBeNull();
    expect(within(closed).getByRole('link', { name: 'RH24D1-00001' })).toHaveAttribute(
      'href',
      '/admin/charge-points/5',
    );
    // Filter by state on the server, as on screen 21.
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'resolved');
    await waitFor(() => expect(query(seen, '/api/admin/v1/faults').status).toBe('resolved'));
  });

  it('Phiên sạc: ô Súng chỉ có súng của trụ này (không gọi danh sách mạng lưới)', async () => {
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok(DETAIL),
      'GET /api/admin/v1/sessions': sessionPage(),
    });
    renderApp('/admin/charge-points/5?tab=sessions', session(ADMIN));
    const select = await screen.findByRole('combobox', { name: 'Súng' });
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Tất cả', 'Súng A', 'Súng B']);
    expect(seen.some((r) => r.path === '/api/admin/v1/network/charge-points')).toBe(false);
  });

  it('Phiên sạc của trụ chưa có súng: ô Súng chỉ có "Tất cả"', async () => {
    fakeCsms({
      [ADMIN_DETAIL]: ok({ ...DETAIL, lifecycle: 'registered', site: null, connectors: [] }),
      'GET /api/admin/v1/sessions': sessionPage(),
    });
    renderApp('/admin/charge-points/5?tab=sessions', session(ADMIN));
    const select = await screen.findByRole('combobox', { name: 'Súng' });
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Tất cả']);
  });

  it('Admin tạm ngừng qua route admin kèm lý do; trụ từ chối ChangeAvailability → cảnh báo', async () => {
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok(DETAIL),
      'POST /api/admin/v1/charge-points/5/disable': ok({
        charge_point_id: '5',
        lifecycle: 'disabled',
        warnings: ['change_availability_rejected'],
      }),
    });
    const { user } = renderApp('/admin/charge-points/5', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Mất an toàn điện');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    const warn = await screen.findByText(/Trụ từ chối lệnh đổi trạng thái/);
    expect(warn).toHaveClass('queue-note', 'warn');
    expect(warn).toHaveTextContent(/Hệ thống vẫn đã ghi nhận thay đổi/);
    expect(seen.find((r) => r.path.endsWith('/disable'))).toMatchObject({
      path: '/api/admin/v1/charge-points/5/disable',
      body: { reason: 'Mất an toàn điện' },
    });
  });

  it('trụ mất kết nối: hộp thoại báo trước là trụ sẽ không nhận lệnh', async () => {
    fakeCsms({ [ADMIN_DETAIL]: ok({ ...DETAIL, is_online: false }) });
    const { user } = renderApp('/admin/charge-points/5', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạm ngừng' }));
    expect(
      within(screen.getByRole('dialog')).getByText(/sẽ không nhận lệnh đổi trạng thái/),
    ).toBeInTheDocument();
  });

  it('Admin, trụ tạm ngừng: Hoạt động lại và Gỡ trụ; gỡ cần lý do', async () => {
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok({ ...DETAIL, lifecycle: 'disabled' }),
      'POST /api/admin/v1/charge-points/5/decommission': ok({
        charge_point_id: '5',
        lifecycle: 'decommissioned',
      }),
    });
    const { user } = renderApp('/admin/charge-points/5', session(ADMIN));
    expect(await screen.findByRole('button', { name: 'Hoạt động lại' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Gỡ trụ' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Gỡ trụ' }));
    expect(await dialog.findByText('Nhập lý do')).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.type(dialog.getByLabelText(/Lý do/), 'Hết bảo hành');
    await user.click(dialog.getByRole('button', { name: 'Gỡ trụ' }));
    expect(await screen.findByText('Đã gỡ trụ PM-D1-HCM-0001.')).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')?.body).toEqual({ reason: 'Hết bảo hành' });
  });

  it('Admin, trụ chưa kích hoạt: nút Hủy đăng ký', async () => {
    fakeCsms({ [ADMIN_DETAIL]: ok({ ...DETAIL, lifecycle: 'registered' }) });
    renderApp('/admin/charge-points/5', session(ADMIN));
    expect(await screen.findByRole('button', { name: 'Hủy đăng ký' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạm ngừng' })).toBeNull();
  });

  it('Admin, trụ chưa kích hoạt: "Đổi trạm" như trong danh sách, PATCH trạm mới', async () => {
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok({ ...DETAIL, lifecycle: 'registered' }),
      'GET /api/admin/v1/sites': ok({
        items: [
          { site_id: '1', site_code: 'HCM-Q1', site_name: 'Trạm sạc demo Quận 1', address: null },
          { site_id: '9', site_code: 'HCM-TD', site_name: 'Trạm Thủ Đức', address: null },
        ],
        total: 2,
        page: 1,
        page_size: 100,
      }),
      'PATCH /api/admin/v1/charge-points/5': ok({}),
    });
    const { user } = renderApp('/admin/charge-points/5', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Đổi trạm' }));
    const dialog = within(screen.getByRole('dialog', { name: /Đổi trạm · / }));
    const input = dialog.getByRole('combobox', { name: 'Trạm được giao' });
    await user.clear(input);
    await user.type(input, 'thu duc');
    await user.click((await screen.findAllByRole('option', { name: /^HCM-TD/ }))[0]!);
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã cập nhật trạm được giao.')).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'PATCH')?.body).toEqual({ site_id: 9 });
  });

  it('Admin, trụ đã kích hoạt: không có "Đổi trạm"', async () => {
    fakeCsms({ [ADMIN_DETAIL]: ok(DETAIL) });
    renderApp('/admin/charge-points/5', session(ADMIN));
    expect(await screen.findByRole('button', { name: 'Tạm ngừng' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đổi trạm' })).toBeNull();
  });

  it('Admin, trụ chưa gán trạm (site null): mở được, "Chưa gán trạm", có Hủy đăng ký', async () => {
    fakeCsms({
      [ADMIN_DETAIL]: ok({ ...DETAIL, lifecycle: 'registered', site: null, connectors: [] }),
    });
    renderApp('/admin/charge-points/5', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'PM-D1-HCM-0001' })).toBeInTheDocument();
    expect(screen.getByText(/Chưa gán trạm/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hủy đăng ký' })).toBeInTheDocument();
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    expect(crumbs.getByRole('link', { name: 'Trụ sạc' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Trạm sạc demo Quận 1' })).toBeNull();
  });

  it('id không có: trạng thái không tìm thấy, quay về sổ đăng ký', async () => {
    fakeCsms({});
    renderApp('/admin/charge-points/404', session(ADMIN));
    expect(await screen.findByText('Không tìm thấy trụ sạc')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Trụ sạc' })).toHaveAttribute(
      'href',
      '/admin/charge-points',
    );
  });
});

describe('T226 trang chi tiết trụ — Operator', () => {
  it('trụ ngoài phạm vi (403) cũng là không tìm thấy', async () => {
    fakeCsms({
      'GET /api/operator/v1/charge-points/77': {
        status: 403,
        body: { error: 'site_out_of_scope', detail: 'x' },
      },
    });
    renderApp('/operator/charge-points/77', session(STAFF));
    expect(await screen.findByText('Không tìm thấy trụ sạc')).toBeInTheDocument();
  });

  it('Lịch sử trạng thái: sự kiện vòng đời có người làm, lý do; lọc theo trạng thái', async () => {
    const seen = fakeCsms({
      [OP_DETAIL]: ok(DETAIL),
      'GET /api/operator/v1/charge-points/5/lifecycle-events': ok({
        items: [
          {
            id: '1',
            from: null,
            to: 'registered',
            event: 'REGISTER',
            actor_user_id: '1',
            reason: null,
            at: '2026-11-01T02:00:00Z',
          },
          {
            id: '2',
            from: 'in_service',
            to: 'disabled',
            event: 'DISABLE',
            actor_user_id: '10',
            reason: 'Thay cáp',
            at: '2026-11-20T02:00:00Z',
          },
        ],
        total: 12,
        page: 1,
        page_size: 10,
      }),
    });
    const { user } = renderApp('/operator/charge-points/5?tab=history', session(STAFF));
    const table = within(await screen.findByRole('table', { name: 'Lịch sử trạng thái trụ' }));
    expect(table.getByText('Tạm ngừng · Thay cáp')).toBeInTheDocument();
    // T225 sends the actor's id only.
    expect(table.getByText('Người dùng #10')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Trạng thái sau'), 'registered');
    const last = () => seen.filter((r) => r.path.endsWith('/lifecycle-events')).at(-1)!.search;
    await waitFor(() => expect(last()).toMatch(/state=registered/));
    expect(last()).toMatch(/page=1&/);
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(last()).toMatch(/page=2&/));
  });

  it('Operator: không có tab Kết nối (T225 chỉ mở route cho Admin)', async () => {
    fakeCsms({ [OP_DETAIL]: ok(DETAIL) });
    renderApp('/operator/charge-points/5', session(STAFF));
    await screen.findByRole('tab', { name: 'Thông tin' });
    expect(screen.queryByRole('tab', { name: 'Kết nối' })).toBeNull();
  });

  it('Kết nối (Admin): mỗi lần nối là một dòng, có lúc ngắt và lý do; CSMS lọc', async () => {
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok(DETAIL),
      'GET /api/admin/v1/charge-points/5/connections': ok({
        items: [
          {
            epoch: 3,
            opened_at: '2026-11-20T02:00:00Z',
            closed_at: '2026-11-20T03:00:00Z',
            remote_address: '10.0.0.5',
            close_reason: 'heartbeat_timeout',
          },
        ],
        total: 1,
        page: 1,
        page_size: 10,
      }),
    });
    const { user } = renderApp('/admin/charge-points/5?tab=connections', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Lịch sử kết nối' }));
    expect(table.getAllByRole('row')).toHaveLength(2);
    expect(table.getByText('Lần nối #3 · heartbeat_timeout')).toBeInTheDocument();
    expect(table.getByText('10.0.0.5')).toBeInTheDocument();
    expect(table.getByText(/^Ngắt lúc/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Trạng thái sau'), 'open');
    await waitFor(() =>
      expect(seen.filter((r) => r.path.endsWith('/connections')).at(-1)!.search).toMatch(
        /state=open/,
      ),
    );
  });

  it('card súng xuống dòng: trụ 6 súng có 6 card A–F', async () => {
    fakeCsms({
      [OP_DETAIL]: ok({ ...DETAIL, connectors: [1, 2, 3, 4, 5, 6].map((n) => gun(n)) }),
    });
    renderApp('/operator/charge-points/5?tab=connectors', session(STAFF));
    expect(
      await screen.findByRole('button', { name: 'Súng F (số 6): xem chi tiết' }),
    ).toBeVisible();
    expect(screen.getAllByRole('button', { name: /^Súng [A-F] \(số \d\)/ })).toHaveLength(6);
    expect(document.querySelector('.connector-cards')).toBeInTheDocument();
  });
});

describe('T226 drawer súng', () => {
  it('bấm card mở drawer: thông tin, QR, lịch sử trạng thái có lọc, phiên sạc theo súng', async () => {
    const seen = fakeCsms({
      'GET /api/operator/v1/sessions': sessionPage(sessionRow('78')),
      [OP_DETAIL]: ok({
        ...DETAIL,
        connectors: [gun(1), gun(2, { status: 'Faulted', error_code: 'GroundFailure' })],
      }),
    });
    serveHistory(
      seen,
      '/api/operator/v1/connectors/12/status-history',
      [
        {
          id: '2',
          connector_no: 2,
          status: 'Faulted',
          error_code: 'GroundFailure',
          cp_timestamp: '2026-11-21T01:59:58Z',
          received_at: '2026-11-21T02:00:00Z',
          previous_status: 'Available',
        },
        {
          id: '1',
          connector_no: 2,
          status: 'Available',
          error_code: null,
          cp_timestamp: null,
          received_at: '2026-11-20T02:00:00Z',
          previous_status: null,
        },
      ],
      'received_at',
      { unexpected_total: 0 },
    );
    const { user } = renderApp('/operator/charge-points/5?tab=connectors', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Súng B (số 2): xem chi tiết' }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Thông tin',
      'Lịch sử trạng thái',
      'Phiên sạc',
      'Báo lỗi',
      'Lịch sử vận hành',
    ]);
    expect(drawer.getByText('B')).toBeInTheDocument();
    expect(drawer.getByText('Lỗi · GroundFailure')).toBeInTheDocument();
    expect(drawer.getByText('Đang vận hành')).toBeInTheDocument();
    expect(
      drawer.getByRole('img', { name: 'Mã QR powerme:connector:PM-D1-HCM-0001/2' }),
    ).toBeInTheDocument();

    await user.click(drawer.getByRole('tab', { name: 'Lịch sử trạng thái' }));
    const table = within(await drawer.findByRole('table', { name: 'Lịch sử trạng thái súng' }));
    expect(table.getAllByRole('row')).toHaveLength(3);
    expect(table.getByText('GroundFailure')).toBeInTheDocument();
    // T226: everything fits on one page: no pager; the request asks for page 1 of 10 rows.
    expect(drawer.queryByRole('navigation', { name: 'Trang lịch sử' })).toBeNull();
    expect(table.getByText('Tạo mới')).toBeInTheDocument();
    const path = '/api/operator/v1/connectors/12/status-history';
    expect(query(seen, path)).toEqual({ page: '1', page_size: '10' });
    // The filter is a query parameter: the CSMS filters, the table shows what comes back.
    await user.selectOptions(drawer.getByLabelText('Trạng thái sau'), 'Available');
    await waitFor(() =>
      expect(query(seen, path)).toEqual({ page: '1', page_size: '10', to_status: 'Available' }),
    );
    await waitFor(() =>
      expect(within(drawer.getByRole('table')).getAllByRole('row')).toHaveLength(2),
    );
    await user.click(drawer.getByRole('button', { name: 'Xóa lọc' }));
    // Back to the unfiltered request (served from the RTK Query cache, so no new call).
    expect(drawer.getByLabelText('Trạng thái sau')).toHaveValue('');
    await waitFor(() =>
      expect(within(drawer.getByRole('table')).getAllByRole('row')).toHaveLength(3),
    );

    await user.click(drawer.getByRole('tab', { name: 'Phiên sạc' }));
    expect(await drawer.findByRole('row', { name: 'Phiên 78' })).toBeInTheDocument();
    expect(query(seen, '/api/operator/v1/sessions')).toMatchObject({
      charge_point_id: '5',
      connector_id: '12',
    });
    expect(drawer.queryByRole('combobox', { name: 'Súng' })).toBeNull();
  });

  it.each([
    ['Operator', 'operator', OP_DETAIL, STAFF],
    ['Admin', 'admin', ADMIN_DETAIL, ADMIN],
  ] as const)(
    '%s: lịch sử trạng thái có cờ OCPP bất thường (đếm cả lịch sử), mã hãng và info',
    async (_role, area, detail, user0) => {
      const seen = fakeCsms({
        [detail]: ok(DETAIL),
        [`GET /api/${area}/v1/connectors/12/status-history`]: historyPage(
          [
            {
              id: '3',
              connector_no: 2,
              status: 'Charging',
              error_code: 'NoError',
              cp_timestamp: '2026-11-21T03:00:00Z',
              received_at: '2026-11-21T03:00:01Z',
              unexpected_transition: true,
              previous_status: 'Faulted',
            },
            {
              id: '2',
              connector_no: 2,
              status: 'Faulted',
              error_code: 'OtherError',
              vendor_error_code: 'E-142',
              info: 'Relay stuck',
              cp_timestamp: '2026-11-21T02:00:00Z',
              received_at: '2026-11-21T02:00:01Z',
              unexpected_transition: false,
              previous_status: 'Available',
            },
            {
              id: '1',
              connector_no: 2,
              status: 'Available',
              error_code: null,
              cp_timestamp: null,
              received_at: '2026-11-20T02:00:00Z',
              // Older events sit on page 2: "from" comes from the CSMS, not the row below.
              previous_status: 'Preparing',
            },
          ],
          // Flagged rows on older pages count too (the CSMS counts the whole history).
          { unexpected_total: 4 },
        ),
      });
      const { user } = renderApp(`/${area}/charge-points/5?gun=12`, session(user0));
      const drawer = within(await screen.findByRole('dialog'));
      await user.click(drawer.getByRole('tab', { name: 'Lịch sử trạng thái' }));
      const table = within(await drawer.findByRole('table', { name: 'Lịch sử trạng thái súng' }));
      expect(drawer.getByText(/4 lần chuyển trạng thái bất thường/)).toBeInTheDocument();
      // Faulted → Charging skips the OCPP table: only that row carries the badge.
      const flags = table.getAllByText('Bất thường');
      expect(flags).toHaveLength(1);
      expect(flags[0]!.closest('tr')).toHaveTextContent(/Lỗi.*Đang sạc/);
      expect(table.getByText('Đang chuẩn bị').closest('tr')).toHaveTextContent('Sẵn sàng');
      expect(table.queryByText('Tạo mới')).toBeNull();
      expect(table.getByText('OtherError')).toBeInTheDocument();
      expect(table.getByText('Mã hãng: E-142')).toBeInTheDocument();
      expect(table.getByText('Relay stuck')).toBeInTheDocument();
      expect(table.getByRole('columnheader', { name: 'Chi tiết OCPP' })).toBeInTheDocument();
      expect(query(seen, `/api/${area}/v1/connectors/12/status-history`)).toEqual({
        page: '1',
        page_size: '10',
      });
    },
  );

  it('lịch sử 130 dòng: một pager 10 dòng/trang ở server; lọc ở server, về trang 1', async () => {
    const seen = fakeCsms({ [ADMIN_DETAIL]: ok(DETAIL) });
    const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
    const event = (n: number) => ({
      id: String(n),
      connector_no: 2,
      status: n % 2 ? 'Charging' : 'Available',
      error_code: null,
      cp_timestamp: null,
      received_at: at(n),
      unexpected_transition: n === 7,
      previous_status: n === 1 ? null : n % 2 ? 'Available' : 'Charging',
    });
    const path = '/api/admin/v1/connectors/12/status-history';
    serveHistory(
      seen,
      path,
      Array.from({ length: 130 }, (_, i) => event(i + 1)),
      'received_at',
      // Counted by the CSMS over the whole history: the same whatever the filter or page.
      { unexpected_total: 1 },
    );
    const { user } = renderApp('/admin/charge-points/5?gun=12', session(ADMIN));
    const drawer = within(await screen.findByRole('dialog'));
    await user.click(drawer.getByRole('tab', { name: 'Lịch sử trạng thái' }));
    const table = within(await drawer.findByRole('table', { name: 'Lịch sử trạng thái súng' }));
    expect(table.getAllByRole('row')).toHaveLength(11);
    const pager = () => within(drawer.getByRole('navigation', { name: 'Trang lịch sử' }));
    expect(pager().getByText(/Hiển thị 1–10 \/ 130 sự kiện/)).toBeInTheDocument();
    expect(pager().getByText('Trang 1 / 13')).toBeInTheDocument();
    // One pager only: no second, browser-side pager inside the table.
    expect(drawer.queryByRole('navigation', { name: 'Phân trang' })).toBeNull();
    expect(drawer.getByText(/1 lần chuyển trạng thái bất thường/)).toBeInTheDocument();

    await user.click(pager().getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(query(seen, path)).toEqual({ page: '2', page_size: '10' }));
    expect(await pager().findByText('Trang 2 / 13')).toBeInTheDocument();
    expect(pager().getByText(/Hiển thị 11–20 \/ 130 sự kiện/)).toBeInTheDocument();

    // A filter goes to the CSMS and starts again at page 1; the total is the filtered one.
    await user.selectOptions(drawer.getByLabelText('Trạng thái sau'), 'Charging');
    await waitFor(() =>
      expect(query(seen, path)).toEqual({ page: '1', page_size: '10', to_status: 'Charging' }),
    );
    expect(await pager().findByText(/Hiển thị 1–10 \/ 65 sự kiện/)).toBeInTheDocument();
    expect(pager().getByText('Trang 1 / 7')).toBeInTheDocument();
    expect(drawer.getByText(/1 lần chuyển trạng thái bất thường/)).toBeInTheDocument();
    // The flagged event #7 is on the last filtered page (65 rows, newest first).
    for (let i = 0; i < 6; i++) await user.click(pager().getByRole('button', { name: 'Sau ›' }));
    expect(await pager().findByText('Trang 7 / 7')).toBeInTheDocument();
    expect(table.getByText('Bất thường')).toBeInTheDocument();
    expect(table.getByText('Tạo mới')).toBeInTheDocument();
  });

  it('Operator tạm ngừng súng kèm lý do; trụ không nhận lệnh → cảnh báo', async () => {
    const seen = fakeCsms({
      [OP_DETAIL]: ok(DETAIL),
      'POST /api/operator/v1/connectors/11/suspend': ok({
        connector_id: '11',
        operational_status: 'suspended',
        warnings: ['change_availability_timeout'],
      }),
    });
    const { user } = renderApp('/operator/charge-points/5?gun=11', session(STAFF));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByRole('button', { name: 'Sửa thông số súng' })).toBeInTheDocument();
    await user.click(drawer.getByRole('button', { name: 'Tạm ngừng súng' }));
    const dialogs = screen.getAllByRole('dialog');
    const confirm = within(dialogs[dialogs.length - 1]!);
    await user.click(confirm.getByRole('button', { name: 'Tạm ngừng súng' }));
    expect(await confirm.findByText('Nhập lý do')).toBeInTheDocument();
    await user.type(confirm.getByLabelText(/Lý do/), 'Đầu súng nứt');
    await user.click(confirm.getByRole('button', { name: 'Tạm ngừng súng' }));
    expect(await screen.findByText(/Trụ không trả lời lệnh đổi trạng thái/)).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')?.body).toEqual({ reason: 'Đầu súng nứt' });
  });

  it('Admin: drawer chỉ xem, không có Tạm ngừng súng / Sửa thông số; đọc route admin', async () => {
    const seen = fakeCsms({
      [ADMIN_DETAIL]: ok(DETAIL),
      'GET /api/admin/v1/connectors/11/admin-events': historyPage([
        {
          id: '1',
          kind: 'specs_change',
          before: { connector_type: 'ccs2', max_power_kw: 60, rated_power_kw: 120 },
          after: { connector_type: 'chademo', max_power_kw: 40, rated_power_kw: 120 },
          actor_user_id: '10',
          reason: 'Đổi đầu nối',
          at: '2026-11-20T02:00:00Z',
        },
        {
          id: '2',
          kind: 'suspend',
          before: { operational_status: 'operative' },
          after: { operational_status: 'suspended' },
          actor_user_id: '10',
          reason: 'Đầu súng nứt',
          at: '2026-11-21T02:00:00Z',
        },
      ]),
    });
    const { user } = renderApp('/admin/charge-points/5?gun=11', session(ADMIN));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.queryByRole('button', { name: 'Tạm ngừng súng' })).toBeNull();
    expect(drawer.queryByRole('button', { name: /Sửa thông số/ })).toBeNull();
    await user.click(drawer.getByRole('tab', { name: 'Lịch sử vận hành' }));
    const table = within(await drawer.findByRole('table', { name: 'Lịch sử vận hành súng' }));
    expect(table.getByText('Sửa thông số: CCS2 · 60 kW → CHAdeMO · 40 kW')).toBeInTheDocument();
    expect(table.getByText('Đầu súng nứt')).toBeInTheDocument();
    expect(seen.some((r) => r.path === '/api/admin/v1/connectors/11/admin-events')).toBe(true);
  });

  it('báo lỗi của súng (T227): mã báo lỗi, Đang mở / Đã xử lý theo cleared_at, lọc trạng thái', async () => {
    const seen = fakeCsms({ [OP_DETAIL]: ok(DETAIL) });
    const path = '/api/operator/v1/connectors/11/fault-reports';
    serveHistory(
      seen,
      path,
      [
        {
          id: '2',
          report_no: '102',
          description: 'Màn hình không sáng',
          reported_at: '2026-11-21T02:00:00Z',
          fault_event_id: null,
          cleared_at: null,
        },
        {
          id: '1',
          report_no: '101',
          description: 'Súng không nhả',
          reported_at: '2026-11-20T02:00:00Z',
          fault_event_id: '7',
          cleared_at: '2026-11-20T05:00:00Z',
        },
      ],
      'reported_at',
    );
    const { user } = renderApp('/operator/charge-points/5?gun=11', session(STAFF));
    const drawer = within(await screen.findByRole('dialog'));
    await user.click(drawer.getByRole('tab', { name: 'Báo lỗi' }));
    const table = within(await drawer.findByRole('table', { name: 'Báo lỗi của súng' }));
    expect(table.getByRole('row', { name: /#102/ })).toHaveTextContent('Đang mở');
    expect(table.getByRole('row', { name: /#101/ })).toHaveTextContent('Đã xử lý');
    expect(table.queryByRole('columnheader', { name: 'Tài xế' })).toBeNull();
    await user.selectOptions(drawer.getByLabelText('Trạng thái báo lỗi'), 'Đang mở');
    await waitFor(() =>
      expect(query(seen, path)).toEqual({ page: '1', page_size: '10', cleared: 'false' }),
    );
    const filtered = within(await drawer.findByRole('table', { name: 'Báo lỗi của súng' }));
    await waitFor(() => expect(filtered.queryByRole('row', { name: /#101/ })).toBeNull());
    expect(filtered.getByRole('row', { name: /#102/ })).toBeInTheDocument();
    await user.selectOptions(drawer.getByLabelText('Trạng thái báo lỗi'), 'Đã xử lý');
    await waitFor(() => expect(query(seen, path)).toMatchObject({ cleared: 'true' }));
  });

  it('ADR-0035: mọi nhân viên vận hành tạm ngừng và sửa thông số súng (không còn chức vụ)', async () => {
    fakeCsms({ [OP_DETAIL]: ok(DETAIL) });
    renderApp('/operator/charge-points/5?gun=11', session(STAFF));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByRole('button', { name: 'Tạm ngừng súng' })).toBeInTheDocument();
    expect(drawer.getByRole('button', { name: 'Sửa thông số súng' })).toBeInTheDocument();
  });
});

describe('T226 liên kết và sổ đăng ký', () => {
  const reg = (id: string, over: Partial<RegistryChargePoint> = {}): RegistryChargePoint => ({
    id,
    serial_number: `SIM-000${id}`,
    display_code: null,
    model: null,
    model_id: null,
    firmware_version: null,
    rated_power_kw: null,
    warranty_until: null,
    lifecycle: 'registered',
    is_online: false,
    free_vend_tag: null,
    operator: null,
    site: null,
    created_at: '2026-11-20T03:00:00.000Z',
    ...over,
  });
  const LIST = {
    items: [reg('2'), reg('1', { lifecycle: 'in_service', display_code: 'HCM-0001' })],
    total: 2,
    page: 1,
    page_size: 10,
  };
  const SITES = {
    items: [
      {
        site_id: '7',
        site_code: 'HCM-Q1',
        site_name: 'Trạm Quận 1',
      },
    ],
  };

  it('Hủy đăng ký chỉ ở trụ chưa kích hoạt; gửi decommission kèm lý do; serial là link', async () => {
    const seen = fakeCsms({
      'GET /api/admin/v1/charge-points': ok(LIST),
      'GET /api/admin/v1/sites': ok(SITES),
      'POST /api/admin/v1/charge-points/2/decommission': ok({
        charge_point_id: '2',
        lifecycle: 'decommissioned',
      }),
    });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    const active = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
    expect(active.getByRole('link', { name: 'SIM-0001' })).toHaveAttribute(
      'href',
      '/admin/charge-points/1',
    );
    // Đổi trạm / Hủy đăng ký only before activation; a running charge point has "Tạm ngừng".
    await user.click(active.getByRole('button', { name: 'Thao tác cho trụ SIM-0001' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual([
      'Tạm ngừng',
    ]);
    await user.keyboard('{Escape}');
    const pending = within(screen.getByRole('row', { name: 'Trụ SIM-0002' }));
    await user.click(pending.getByRole('button', { name: 'Thao tác cho trụ SIM-0002' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Hủy đăng ký' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Đăng ký nhầm serial');
    await user.click(dialog.getByRole('button', { name: 'Hủy đăng ký' }));
    expect(await screen.findByText('Đã hủy đăng ký trụ SIM-0002.')).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')?.body).toEqual({
      reason: 'Đăng ký nhầm serial',
    });
  });

  it('"…" → Tạm ngừng trên danh sách: cần lý do, gửi disable của Admin', async () => {
    const seen = fakeCsms({
      'GET /api/admin/v1/charge-points': ok(LIST),
      'GET /api/admin/v1/sites': ok(SITES),
      'POST /api/admin/v1/charge-points/1/disable': ok({
        charge_point_id: '1',
        lifecycle: 'disabled',
      }),
    });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
    await user.click(row.getByRole('button', { name: 'Thao tác cho trụ SIM-0001' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Tạm ngừng' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(await dialog.findByText('Nhập lý do')).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen.find((r) => r.method === 'POST')).toMatchObject({
      path: '/api/admin/v1/charge-points/1/disable',
      body: { reason: 'Bảo trì' },
    });
  });

  it('"…" của trụ tạm ngừng có "Hoạt động lại"', async () => {
    fakeCsms({
      'GET /api/admin/v1/charge-points': ok({
        ...LIST,
        items: [reg('1', { lifecycle: 'disabled', display_code: 'HCM-0001' })],
        total: 1,
      }),
      'GET /api/admin/v1/sites': ok(SITES),
    });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
    await user.click(row.getByRole('button', { name: 'Thao tác cho trụ SIM-0001' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual([
      'Hoạt động lại',
    ]);
  });

  it('lọc theo trạm gửi site_id; Xóa lọc bỏ hết', async () => {
    const seen = fakeCsms({
      'GET /api/admin/v1/charge-points': ok(LIST),
      'GET /api/admin/v1/sites': ok(SITES),
    });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    await user.click(screen.getByRole('combobox', { name: 'Trạm' }));
    await user.click(await screen.findByRole('option', { name: /HCM-Q1 · Trạm Quận 1/ }));
    await waitFor(() => expect(seen.some((r) => r.search.includes('site_id=7'))).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    expect(screen.getByRole('combobox', { name: 'Trạm' })).toHaveValue('');
  });
});

describe('T226 tab Lệnh: nút → form popup → xác nhận chồng lên', () => {
  const DRIVER = 'POST /api/operator/v1/charge-points/5/commands/driver';
  const LAN = {
    driver_id: '9',
    full_name: 'Nguyễn Thị Lan',
    email: 'lan@powerme.test',
    vehicles: [
      { vehicle_id: '31', plate_number: '51F-00002', model_name: 'VF 8', is_default: true },
      { vehicle_id: '30', plate_number: '51F-00001', model_name: 'VF e34', is_default: false },
    ],
  };

  it('offline: every command button is off and says why', async () => {
    fakeCsms({ [OP_DETAIL]: ok({ ...DETAIL, is_online: false, connected: false }) });
    renderApp('/operator/charge-points/5?tab=commands', session(STAFF));
    for (const name of ['Bắt đầu sạc hộ', 'Dừng sạc', 'Khởi động lại trụ'])
      expect(await screen.findByRole('button', { name })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Khởi động lại trụ' })).toHaveAttribute(
      'title',
      'Trụ đang mất kết nối',
    );
    // The form is not on the page until a button opens it.
    expect(screen.queryByLabelText('Tài xế')).toBeNull();
  });

  it('start: driver autosuggest (no search button), vehicle, confirmation above the form', async () => {
    const seen = fakeCsms({
      [OP_DETAIL]: ok(DETAIL),
      [DRIVER]: ok({ items: [LAN] }),
      'POST /api/operator/v1/charge-points/5/commands/start': ok({ status: 'accepted' }),
    });
    const { user } = renderApp('/operator/charge-points/5?tab=commands', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Bắt đầu sạc hộ' }));
    const form = within(await screen.findByRole('dialog', { name: 'Bắt đầu sạc hộ' }));
    expect(form.queryByRole('button', { name: /Tìm/ })).toBeNull();
    expect(form.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
    await user.type(form.getByLabelText('Tài xế'), 'lan');
    await user.click(await form.findByRole('button', { name: /Nguyễn Thị Lan.*lan@powerme.test/ }));
    expect(seen.find((r) => r.path.endsWith('/commands/driver'))?.body).toEqual({ query: 'lan' });
    // Two vehicles: "Xe" with the default one picked; no separate "Tài xế và xe".
    expect(form.getByRole('combobox', { name: 'Xe' })).toHaveValue('VF 8 · 51F-00002 (mặc định)');
    expect(form.queryByLabelText('Tài xế và xe')).toBeNull();
    await user.click(form.getByRole('combobox', { name: 'Súng' }));
    await user.click(await screen.findByRole('option', { name: 'Súng B' }));
    await user.click(form.getByRole('button', { name: 'Tiếp tục' }));

    // The confirmation is a second dialog; the form stays open behind it.
    const confirm = within(await screen.findByRole('dialog', { name: 'Bắt đầu sạc hộ?' }));
    expect(screen.getByRole('dialog', { name: 'Bắt đầu sạc hộ' })).toBeInTheDocument();
    expect(confirm.getByText(/Nguyễn Thị Lan · 51F-00002/)).toBeInTheDocument();
    await user.click(confirm.getByRole('button', { name: 'Huỷ' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Bắt đầu sạc hộ?' })).toBeNull(),
    );
    expect(form.getByRole('combobox', { name: 'Súng' })).toHaveValue('Súng B');

    await user.click(form.getByRole('button', { name: 'Tiếp tục' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Bắt đầu sạc hộ?' })).getByRole('button', {
        name: 'Bắt đầu sạc',
      }),
    );
    expect(await screen.findByText('Trụ đã nhận lệnh')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen.find((r) => r.path.endsWith('/commands/start'))?.body).toMatchObject({
      driver_id: 9,
      vehicle_id: 31,
      connector_id: 12,
      energy_limit_wh: 10000,
      request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it('reset: only a confirmation, over the page; stop is off when nothing charges', async () => {
    const seen = fakeCsms({
      [OP_DETAIL]: ok(DETAIL),
      'POST /api/operator/v1/charge-points/5/commands/reset': ok({ status: 'accepted' }),
    });
    const { user } = renderApp('/operator/charge-points/5?tab=commands', session(STAFF));
    expect(await screen.findByRole('button', { name: 'Dừng sạc' })).toHaveAttribute(
      'title',
      'Không có súng nào đang sạc',
    );
    await user.click(screen.getByRole('button', { name: 'Khởi động lại trụ' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Khởi động lại trụ?' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    // The buttons stay on the page under the dialog.
    expect(
      screen.getByRole('button', { name: 'Bắt đầu sạc hộ', hidden: true }),
    ).toBeInTheDocument();
    await user.click(confirm.getByRole('button', { name: 'Khởi động lại' }));
    expect(await screen.findByText('Trụ đã nhận lệnh')).toBeInTheDocument();
    expect(seen.find((r) => r.path.endsWith('/commands/reset'))?.body).toEqual({
      request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it('stop: the charging connector is preset; sends the session id', async () => {
    const seen = fakeCsms({
      [OP_DETAIL]: ok({
        ...DETAIL,
        connectors: [gun(1, { status: 'Charging', active_session_id: '501' }), gun(2)],
      }),
      'POST /api/operator/v1/charge-points/5/commands/stop': ok({ status: 'accepted' }),
    });
    const { user } = renderApp('/operator/charge-points/5?tab=commands', session(STAFF));
    expect(await screen.findByRole('button', { name: 'Khởi động lại trụ' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Dừng sạc' }));
    const form = within(await screen.findByRole('dialog', { name: 'Dừng sạc' }));
    expect(form.getByRole('combobox', { name: 'Súng đang sạc' })).toHaveValue(
      'Súng A · phiên #501',
    );
    await user.click(form.getByRole('button', { name: 'Tiếp tục' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Dừng phiên #501?' })).getByRole('button', {
        name: 'Dừng sạc',
      }),
    );
    expect(await screen.findByText('Trụ đã nhận lệnh')).toBeInTheDocument();
    expect(seen.find((r) => r.path.endsWith('/commands/stop'))?.body).toMatchObject({
      session_id: '501',
    });
  });
});
