/** Screen 20 — Charge Point Detail (FE-05) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { OperatorChargePointDetail, OperatorFault } from '@powerme/shared';
import { fakeCsms, renderApp, session, STAFF } from './render';

const recent = new Date(Date.now() - 20_000).toISOString();
const fault: OperatorFault = {
  id: '7',
  event_no: 1007,
  kind: 'faulted',
  charge_point_id: '5',
  charge_point_serial: 'RH24D1-00001',
  station_name: 'Trạm sạc demo Quận 1',
  connector_no: 1,
  error_code: 'GroundFailure',
  severity: 'critical',
  hint: 'Lỗi chạm đất',
  status: 'raised',
  raised_at: recent,
  acknowledged_at: null,
  resolved_at: null,
  reset: null,
  charge_point_online: true,
  report_count: 0,
  allowed_actions: ['acknowledge'],
};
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
    latitude: 10.776889,
    longitude: 106.700806,
  },
  connectors: [
    {
      connector_id: '11',
      connector_no: 1,
      connector_type: 'ccs2',
      max_power_kw: 60,
      status: 'Faulted',
      status_updated_at: recent,
      status_quality: 'fresh',
      error_code: 'GroundFailure',
      active_session_id: null,
    },
    {
      connector_id: '12',
      connector_no: 2,
      connector_type: 'ccs2',
      max_power_kw: 60,
      status: 'Charging',
      status_updated_at: recent,
      status_quality: 'fresh',
      error_code: null,
      active_session_id: '88',
    },
  ],
  firmware_version: '1.4.2',
  rated_power_kw: 120,
  reports_soc: true,
  supports_reservation: false,
  offline_card_risk: false,
  offline_card_risk_reason: null,
  offline_auth_check: {
    checked_at: recent,
    epoch: 3,
    config_values: {},
    change_results: { LocalAuthorizeOffline: 'Accepted' },
    supported_feature_profiles: 'Core',
    fallback_profile_status: null,
  },
  open_faults: [fault],
  recent_commands: [
    {
      id: '3',
      charge_point_id: '5',
      action: 'Reset',
      connector_no: null,
      status: 'rejected',
      requested_at: recent,
      sent_at: recent,
      responded_at: recent,
      error: 'Rejected',
    },
  ],
};
const DETAIL_URL = 'GET /api/operator/v1/charge-points/5';
const FAULTS_URL = 'GET /api/operator/v1/faults';
const faults = { status: 200, body: { items: [fault], total: 1, page: 1, page_size: 10 } };

describe('Chi tiết trụ sạc (màn 20)', () => {
  it('shows header, capabilities, connectors, its fault history and recent commands', async () => {
    const seen = fakeCsms({ [DETAIL_URL]: { status: 200, body: DETAIL }, [FAULTS_URL]: faults });
    const { user } = renderApp('/operator/charge-points/5', session(STAFF));
    expect(await screen.findByRole('heading', { name: 'PM-D1-HCM-0001' })).toBeInTheDocument();
    // FE-07: the station is a link to its own page; breadcrumb Tổng quan › Trụ sạc › trạm › trụ.
    const head = within(document.querySelector('.page-head') as HTMLElement);
    expect(head.getByRole('link', { name: 'Trạm sạc demo Quận 1' })).toHaveAttribute(
      'href',
      '/operator/stations/1',
    );
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    expect(crumbs.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/operator',
      '/operator/charge-points',
      '/operator/stations/1',
    ]);
    expect(crumbs.getByText('PM-D1-HCM-0001')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Đang hoạt động')).toBeInTheDocument();
    const info = within(screen.getByRole('region', { name: 'Thông tin trụ sạc' }));
    expect(info.getByText('1.4.2')).toBeInTheDocument();
    expect(info.getByText('120 kW')).toBeInTheDocument();
    // T226: guns, faults and commands are tabs.
    await user.click(screen.getByRole('tab', { name: /Súng/ }));
    const c1 = within(screen.getByRole('button', { name: 'Súng A (số 1): xem chi tiết' }));
    expect(c1.getByText('Lỗi · GroundFailure')).toBeInTheDocument();
    const c2 = within(screen.getByRole('button', { name: 'Súng B (số 2): xem chi tiết' }));
    expect(c2.getByText('Đang sạc')).toBeInTheDocument();
    expect(c2.getByText(/Đang có phiên 88/)).toBeInTheDocument();
    // Fault history: the screen 21 table filtered to this charge point, all statuses.
    await user.click(screen.getByRole('tab', { name: /Sự cố/ }));
    expect(await screen.findByRole('row', { name: 'Sự cố #1007' })).toBeInTheDocument();
    expect(seen.find((r) => r.path === '/api/operator/v1/faults')?.search).toBe(
      '?status=all&page=1&page_size=10&charge_point_id=5',
    );
    await user.click(screen.getByRole('tab', { name: 'Lệnh' }));
    const cmds = within(screen.getByRole('table', { name: 'Lệnh gần đây' }));
    expect(cmds.getByText('Khởi động lại')).toHaveAttribute('title', 'Reset');
    expect(document.body.textContent).not.toMatch(/BR-P\d/);
    expect(cmds.getByText('Cả trụ')).toBeInTheDocument();
    expect(cmds.getByText('Trụ từ chối')).toBeInTheDocument();
  });

  it('[TC-BRP52-05] T150: explains the offline card risk, or says it was switched off', async () => {
    fakeCsms({
      [DETAIL_URL]: {
        status: 200,
        body: {
          ...DETAIL,
          offline_card_risk: true,
          offline_card_risk_reason: 'not_supported',
          offline_auth_check: {
            ...DETAIL.offline_auth_check!,
            change_results: { AllowOfflineTxForUnknownId: 'NotSupported' },
          },
        },
      },
      [FAULTS_URL]: faults,
    });
    renderApp('/operator/charge-points/5', session(STAFF));
    const note = await screen.findByRole('note', { name: 'Rủi ro thẻ khi mất kết nối' });
    expect(note).toHaveTextContent(/không cho đổi cấu hình thẻ khi mất kết nối/);
    expect(note).toHaveTextContent(/thẻ lạ hoặc thẻ đã khoá/);
    expect(note).toHaveTextContent(/Lần kiểm cuối/);
  });

  it('T150: a confirmed check shows one muted line and no warning', async () => {
    fakeCsms({ [DETAIL_URL]: { status: 200, body: DETAIL }, [FAULTS_URL]: faults });
    renderApp('/operator/charge-points/5', session(STAFF));
    expect(
      await screen.findByText(/Đã tắt chấp nhận thẻ khi mất kết nối trên trụ/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Rủi ro thẻ khi mất kết nối' })).toBeNull();
  });

  it('acknowledges a fault from the detail page', async () => {
    const seen = fakeCsms({
      [DETAIL_URL]: { status: 200, body: DETAIL },
      [FAULTS_URL]: faults,
      'POST /api/operator/v1/faults/7/acknowledge': {
        status: 200,
        body: { id: '7', status: 'acknowledged' },
      },
    });
    const { user } = renderApp('/operator/charge-points/5?tab=faults', session(STAFF));
    const row = within(await screen.findByRole('row', { name: 'Sự cố #1007' }));
    await user.click(row.getByRole('button', { name: 'Xác nhận' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xác nhận' }));
    await waitFor(() =>
      expect(seen.some((r) => r.path === '/api/operator/v1/faults/7/acknowledge')).toBe(true),
    );
  });

  it('an unknown or other Operator’s charge point shows not found with a way back', async () => {
    fakeCsms({
      'GET /api/operator/v1/charge-points/99': {
        status: 404,
        body: { error: 'not_found', detail: 'not_found' },
      },
    });
    renderApp('/operator/charge-points/99', session(STAFF));
    expect(await screen.findByText('Không tìm thấy trụ sạc')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Danh sách trụ sạc' })).toHaveAttribute(
      'href',
      '/operator/charge-points',
    );
  });

  it('screen 18 links each charge point to its detail', async () => {
    fakeCsms({
      'GET /api/operator/v1/charge-points': {
        status: 200,
        body: { items: [DETAIL], total: 1, page: 1, page_size: 10 },
      },
    });
    renderApp('/operator/charge-points', session(STAFF));
    expect(await screen.findByRole('link', { name: 'PM-D1-HCM-0001' })).toHaveAttribute(
      'href',
      '/operator/charge-points/5',
    );
  });
});

it('WP3 shows persistent RFID stop reason and held amount beyond recent commands', async () => {
  const { RFID_PROTECTION } = await import('./rfidProtectionFixture');
  fakeCsms({
    [DETAIL_URL]: {
      status: 200,
      body: { ...DETAIL, recent_commands: [], rfid_credit_protection: RFID_PROTECTION },
    },
    [FAULTS_URL]: faults,
  });
  renderApp('/operator/charge-points/5', session(STAFF));
  const region = within(await screen.findByRole('region', { name: 'Bảo vệ credit RFID' }));
  expect(region.getByText('Đã hết lượt tự động dừng')).toBeInTheDocument();
  expect(region.getByText('Chạm ngưỡng credit')).toBeInTheDocument();
  expect(region.getByText('200.000 ₫')).toBeInTheDocument();
  expect(region.getByText('#881')).toBeInTheDocument();
});

describe('QA-23 sửa thông số trụ (chỉ quản lý)', () => {
  const IDLE: OperatorChargePointDetail = {
    ...DETAIL,
    connectors: DETAIL.connectors.map((c) => ({ ...c, active_session_id: null })),
  };
  const PUT_URL = 'PUT /api/operator/v1/charge-points/5/specs';

  it('quản lý đổi súng 2 sang CHAdeMO 40 kW: gửi đúng thân PUT rồi đóng hộp thoại', async () => {
    const seen = fakeCsms({
      [DETAIL_URL]: { status: 200, body: IDLE },
      [FAULTS_URL]: faults,
      [PUT_URL]: {
        status: 200,
        body: { charge_point_id: '5', rated_power_kw: 120, model_code: null, connectors: [] },
      },
    });
    const { user } = renderApp('/operator/charge-points/5', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Sửa thông số' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText('Loại súng B'), 'chademo');
    const kw = dialog.getByLabelText('Công suất súng B (kW)');
    await user.clear(kw);
    await user.type(kw, '40');
    // T227: the reason is required.
    await user.click(dialog.getByRole('button', { name: 'Lưu thông số' }));
    expect(await dialog.findByText('Nhập lý do thay đổi')).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'PUT')).toBe(false);
    await user.type(dialog.getByLabelText(/Lý do thay đổi/), 'Thay súng 2');
    await user.click(dialog.getByRole('button', { name: 'Lưu thông số' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.method === 'PUT')?.body).toEqual({
      reason: 'Thay súng 2',
      rated_power_kw: 120,
      connectors: [
        { connector_no: 1, connector_type: 'ccs2', max_power_kw: 60 },
        { connector_no: 2, connector_type: 'chademo', max_power_kw: 40 },
      ],
    });
  });

  it('kW súng vượt kW trụ: báo lỗi ngay, không gửi', async () => {
    const seen = fakeCsms({ [DETAIL_URL]: { status: 200, body: IDLE }, [FAULTS_URL]: faults });
    const { user } = renderApp('/operator/charge-points/5', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Sửa thông số' }));
    const dialog = within(screen.getByRole('dialog'));
    const kw = dialog.getByLabelText('Công suất súng A (kW)');
    await user.clear(kw);
    await user.type(kw, '150');
    await user.type(dialog.getByLabelText(/Lý do thay đổi/), 'Cập nhật công suất');
    await user.click(dialog.getByRole('button', { name: 'Lưu thông số' }));
    expect(await dialog.findByText('Không vượt công suất trụ (120 kW)')).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'PUT')).toBe(false);
  });

  it.each([
    ['Nhập lý do thay đổi', '   '],
    ['Lý do tối đa 500 ký tự', 'a'.repeat(501)],
  ])('chặn lưu thông số và báo lỗi “%s”', async (message, reason) => {
    const seen = fakeCsms({ [DETAIL_URL]: { status: 200, body: IDLE }, [FAULTS_URL]: faults });
    const { user } = renderApp('/operator/charge-points/5', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Sửa thông số' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByLabelText(/Lý do thay đổi/));
    await user.paste(reason);
    await user.click(dialog.getByRole('button', { name: 'Lưu thông số' }));
    expect(await dialog.findByText(message)).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'PUT')).toBe(false);
  });

  it('kỹ thuật viên không thấy nút; trụ theo model khoá loại đầu nối; đang sạc thì không lưu được', async () => {
    fakeCsms({ [DETAIL_URL]: { status: 200, body: IDLE }, [FAULTS_URL]: faults });
    const tech = renderApp(
      '/operator/charge-points/5',
      session({ ...STAFF, staff_role: 'technician' }),
    );
    expect(await screen.findByRole('heading', { name: 'PM-D1-HCM-0001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sửa thông số' })).not.toBeInTheDocument();
    tech.unmount();

    fakeCsms({
      [DETAIL_URL]: {
        status: 200,
        body: { ...DETAIL, catalog_model_code: 'RHDC120K-D1' },
      },
      [FAULTS_URL]: faults,
    });
    const { user } = renderApp('/operator/charge-points/5', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Sửa thông số' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Trụ theo model RHDC120K-D1/)).toBeInTheDocument();
    expect(dialog.getByLabelText('Loại súng A')).toBeDisabled();
    expect(dialog.getByLabelText('Công suất trụ (kW)')).toBeDisabled();
    expect(dialog.getByLabelText('Công suất súng A (kW)')).toBeEnabled();
    // DETAIL có phiên 88 ở súng 2.
    expect(dialog.getByText(/Trụ đang có phiên sạc/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Lưu thông số' })).toBeDisabled();
  });
});

describe('T177 tạm ngừng / hoạt động lại (STM-3 #4 / #5)', () => {
  const DISABLE_URL = 'POST /api/operator/v1/charge-points/5/disable';
  const ENABLE_URL = 'POST /api/operator/v1/charge-points/5/enable';

  it('[TC-STM3-04] trụ đang hoạt động: xác nhận rồi gửi disable kèm lý do, hộp thoại đóng', async () => {
    const seen = fakeCsms({
      [DETAIL_URL]: { status: 200, body: DETAIL },
      [FAULTS_URL]: faults,
      [DISABLE_URL]: { status: 200, body: { charge_point_id: '5', lifecycle: 'disabled' } },
    });
    const { user } = renderApp(
      '/operator/charge-points/5',
      session({ ...STAFF, staff_role: 'technician' }),
    );
    expect(screen.queryByRole('button', { name: 'Hoạt động lại' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/không bắt đầu sạc được/)).toBeInTheDocument();
    // T225: the reason is required.
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(await dialog.findByText('Nhập lý do')).toBeInTheDocument();
    expect(seen.some((r) => r.path.endsWith('/disable'))).toBe(false);
    await user.type(dialog.getByLabelText(/Lý do/), '  Thay cáp súng 1 ');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.path.endsWith('/disable'))).toMatchObject({
      method: 'POST',
      body: { reason: 'Thay cáp súng 1' },
    });
    expect(await screen.findByText('Đã tạm ngừng trụ PM-D1-HCM-0001.')).toBeInTheDocument();
  });

  it('[TC-STM3-05] trụ tạm ngừng: badge "Tạm ngừng", nút Hoạt động lại gửi enable kèm lý do', async () => {
    const seen = fakeCsms({
      [DETAIL_URL]: { status: 200, body: { ...DETAIL, lifecycle: 'disabled' } },
      [FAULTS_URL]: faults,
      [ENABLE_URL]: { status: 200, body: { charge_point_id: '5', lifecycle: 'in_service' } },
    });
    const { user } = renderApp('/operator/charge-points/5', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Hoạt động lại' }));
    expect(screen.queryByRole('button', { name: 'Tạm ngừng' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Tạm ngừng').length).toBeGreaterThan(0);
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Đã thay cáp');
    await user.click(dialog.getByRole('button', { name: 'Hoạt động lại' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.path.endsWith('/enable'))?.body).toEqual({ reason: 'Đã thay cáp' });
  });

  it('CSMS từ chối vì đang có phiên: hiện câu theo mã session_running, hộp thoại giữ nguyên', async () => {
    fakeCsms({
      [DETAIL_URL]: { status: 200, body: DETAIL },
      [FAULTS_URL]: faults,
      [DISABLE_URL]: {
        status: 409,
        body: { error: 'session_running', detail: 'charge point 5 has a running session' },
      },
    });
    const { user } = renderApp('/operator/charge-points/5', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(
      await dialog.findByText(
        'Trụ đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ, chưa tạm ngừng được',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('trụ chưa đưa vào hoạt động không có nút tạm ngừng', async () => {
    fakeCsms({
      [DETAIL_URL]: { status: 200, body: { ...DETAIL, lifecycle: 'awaiting_connection' } },
      [FAULTS_URL]: faults,
    });
    renderApp('/operator/charge-points/5', session(STAFF));
    expect(await screen.findByRole('button', { name: 'Cấp lại mật khẩu' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạm ngừng' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hoạt động lại' })).not.toBeInTheDocument();
  });
});

describe('Trụ chưa kích hoạt (WF-05 phương án A)', () => {
  const REGISTERED: OperatorChargePointDetail = {
    ...DETAIL,
    id: '42',
    serial_number: 'RHDC120K-D1-00001',
    display_code: null,
    lifecycle: 'registered',
    connected: false,
    is_online: false,
    last_message_at: null,
    connectors: [],
    firmware_version: null,
    open_faults: [],
    recent_commands: [],
  };
  const URL = 'GET /api/operator/v1/charge-points/42';
  const ACTIVATE = 'POST /api/operator/v1/charge-points/42/activate';

  it('opens like any charge point; "Kích hoạt trụ" shows the password once; no edit or commands', async () => {
    const seen = fakeCsms({
      [URL]: { status: 200, body: REGISTERED },
      [FAULTS_URL]: { status: 200, body: { items: [], total: 0, page: 1, page_size: 10 } },
      [ACTIVATE]: {
        status: 201,
        body: {
          charge_point_id: '42',
          display_code: 'PM-D1-HCM-0001',
          lifecycle: 'awaiting_connection',
          ocpp_url: 'ws://localhost:9000/ocpp/RHDC120K-D1-00001',
          identity: 'RHDC120K-D1-00001',
          password: 'pw-once',
        },
      },
    });
    const { user } = renderApp('/operator/charge-points/42', session(STAFF));
    expect(await screen.findByRole('heading', { name: 'RHDC120K-D1-00001' })).toBeInTheDocument();
    expect(screen.getByText('Đã đăng ký')).toBeInTheDocument();
    // Never meant to be online yet: no "Mất kết nối" badge, a note instead.
    expect(screen.queryByText('Mất kết nối')).toBeNull();
    expect(screen.getByText(/Trụ chưa được kích hoạt/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sửa thông số' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: /Lệnh/ }));
    expect(screen.queryByRole('region', { name: 'Điều khiển từ xa' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Kích hoạt trụ' }));
    const ask = within(screen.getByRole('dialog', { name: 'Trụ đã lắp đặt xong tại trạm?' }));
    expect(ask.getByText('RHDC120K-D1-00001')).toBeInTheDocument();
    await user.click(ask.getByRole('button', { name: 'Kích hoạt' }));
    const shown = within(
      await screen.findByRole('dialog', { name: 'Thông tin đăng nhập của trụ sạc' }),
    );
    expect(shown.getByText('pw-once')).toBeInTheDocument();
    expect(shown.queryByRole('link', { name: 'Xem trụ sạc' })).toBeNull();
    expect(seen.filter((r) => r.method === 'POST').map((r) => r.path)).toEqual([
      '/api/operator/v1/charge-points/42/activate',
    ]);
    await user.click(shown.getByRole('button', { name: 'Đã lưu, đóng' }));
    await waitFor(() => expect(screen.queryByText('pw-once')).toBeNull());
  });
});
