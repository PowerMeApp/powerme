/**
 * Screen 19 "Kích hoạt trụ" (T174), "Chờ kích hoạt" on the charge point list and "Cấp lại mật khẩu"
 * against a fake CSMS.
 */
import { vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import type { OnboardResult, RegistryChargePointPage, SitePage } from '@powerme/shared';

import { currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/operator/v1/charge-points';
const SITES = 'GET /api/operator/v1/sites';
const UNASSIGNED = 'GET /api/operator/v1/charge-points/unassigned';
const ONBOARD = 'POST /api/operator/v1/charge-points/42/activate';
const PAGE = '/operator/charge-points/onboard';
const emptyList = { status: 200, body: { items: [], total: 0, page: 1, page_size: 10 } };
const site = (id: string, code: string, name: string) => ({
  id,
  site_code: code,
  site_name: name,
  address: null,
  status: 'active' as const,
  latitude: null,
  longitude: null,
});
const SITE_PAGE: SitePage = {
  items: [site('5', 'HCM-DEMO-01', 'Trạm Demo Q1'), site('7', 'HCM-DEMO-02', 'Trạm Demo Q7')],
  total: 2,
  page: 1,
  page_size: 100,
};
const RESULT: OnboardResult = {
  charge_point_id: '42',
  display_code: 'PM-D1-HCM-0002',
  lifecycle: 'awaiting_connection',
  ocpp_url: 'ws://localhost:9000/ocpp/SIM-0005',
  identity: 'SIM-0005',
  password: 'pw-shown-once',
};
const registered = (id: string, serial: string) => ({
  id,
  serial_number: serial,
  display_code: null,
  model: 'D1-120',
  model_id: '1',
  firmware_version: null,
  rated_power_kw: 120,
  warranty_until: null,
  lifecycle: 'registered' as const,
  is_online: false,
  free_vend_tag: null,
  operator: { id: '1', legal_name: 'SaiGon EV' },
  site: { id: '5', site_code: 'HCM-DEMO-01', site_name: 'Trạm Demo Q1' },
  created_at: '2026-11-20T03:00:00.000Z',
});
const pending = (...items: ReturnType<typeof registered>[]) => ({
  status: 200,
  body: { ...emptyList.body, items, total: items.length },
});

/** Clicks "Kích hoạt" on the row, then confirms the installation question. */
async function activate(user: ReturnType<typeof renderApp>['user'], serial: string) {
  await user.click(await screen.findByRole('button', { name: `Kích hoạt ${serial}` }));
  const dialog = within(screen.getByRole('dialog', { name: 'Trụ đã lắp đặt xong tại trạm?' }));
  await user.click(dialog.getByRole('button', { name: 'Kích hoạt' }));
  return dialog;
}

describe('Kích hoạt trụ (màn 19)', () => {
  it('lists pending charge points with model and site; no site, serial or connector input', async () => {
    const seen = fakeCsms({ [UNASSIGNED]: pending(registered('42', 'SIM-0005')) });
    renderApp(PAGE, session(STAFF));
    expect(await screen.findByRole('heading', { name: 'Kích hoạt trụ' })).toBeInTheDocument();
    const row = within(await screen.findByRole('row', { name: 'Trụ chờ kích hoạt SIM-0005' }));
    expect(row.getByText('D1-120')).toBeInTheDocument();
    expect(row.getByText('120 kW')).toBeInTheDocument();
    expect(row.getByText('Trạm Demo Q1')).toBeInTheDocument();
    // The serial opens the charge point's page, like the charge point list.
    expect(row.getByRole('link', { name: 'SIM-0005' })).toHaveAttribute(
      'href',
      '/operator/charge-points/42',
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('textbox', { name: /seri/i })).toBeNull();
    expect(seen.find((r) => r.path.endsWith('/unassigned'))!.search).toBe('?page=1&page_size=10');
  });

  it('asks first, posts only the ID and shows the credential once', async () => {
    const seen = fakeCsms({
      [LIST]: emptyList,
      [UNASSIGNED]: pending(registered('42', 'SIM-0005')),
      [ONBOARD]: { status: 201, body: RESULT },
    });
    const { user } = renderApp(PAGE, session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Kích hoạt SIM-0005' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Trụ đã lắp đặt xong tại trạm?' }));
    expect(dialog.getByText(/Mật khẩu chỉ hiện một lần/)).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.click(dialog.getByRole('button', { name: 'Kích hoạt' }));
    expect(await screen.findByText(RESULT.password)).toBeInTheDocument();
    expect(seen.find((x) => x.method === 'POST')?.body).toEqual({});
    await user.click(screen.getByRole('button', { name: 'Đã lưu, về danh sách' }));
    expect(screen.queryByText(RESULT.password)).toBeNull();
  });

  it.each([4, 8])(
    'T235 activates a %i-gun catalog model and renders every returned gun',
    async (count) => {
      const cp = { ...registered('42', 'SIM-0005'), model: `T235-${count}` };
      const live = {
        ...cp,
        display_code: RESULT.display_code,
        lifecycle: 'awaiting_connection',
        last_message_at: null,
        offline_card_risk: false,
        offline_card_risk_reason: null,
        connectors: Array.from({ length: count }, (_, i) => ({
          connector_id: String(100 + i),
          connector_no: i + 1,
          connector_type: 'ccs2',
          max_power_kw: 60,
          status: 'Unavailable',
          status_updated_at: null,
          status_quality: 'offline',
          error_code: null,
          active_session_id: null,
        })),
      };
      const routes = {
        [UNASSIGNED]: pending(cp),
        [LIST]: { status: 200, body: { ...emptyList.body, items: [live], total: 1 } },
        [ONBOARD]: { status: 201, body: RESULT },
        [SITES]: { status: 200, body: SITE_PAGE },
      };
      const seen = fakeCsms(routes);
      const { user } = renderApp(PAGE, session(STAFF));
      const row = within(await screen.findByRole('row', { name: 'Trụ chờ kích hoạt SIM-0005' }));
      expect(row.getByText(`T235-${count}`)).toBeInTheDocument();
      // No site picker on the page (T246: the header's station picker is not part of it).
      expect(within(screen.getByRole('main')).queryByRole('combobox')).toBeNull();
      await user.click(row.getByRole('button', { name: 'Kích hoạt SIM-0005' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Trụ đã lắp đặt xong tại trạm?' }));
      expect(dialog.getByText(/Hệ thống tạo súng theo model/)).toBeInTheDocument();
      expect(seen.some((r) => r.method === 'POST')).toBe(false);
      await user.click(dialog.getByRole('button', { name: 'Kích hoạt' }));
      await screen.findByText(RESULT.password);
      expect(seen.find((r) => r.method === 'POST')).toMatchObject({
        path: '/api/operator/v1/charge-points/42/activate',
        body: {},
      });
      routes[UNASSIGNED] = pending();
      await user.click(screen.getByRole('button', { name: 'Đã lưu, về danh sách' }));
      const list = within(
        await screen.findByRole('row', { name: `Trụ sạc ${RESULT.display_code}` }),
      );
      for (let i = 0; i < count; i++)
        expect(list.getByText(`Súng ${String.fromCharCode(65 + i)}`)).toBeInTheDocument();
      expect(list.queryAllByText(/^Súng [A-H]$/)).toHaveLength(count);
      expect(screen.queryByText(RESULT.password)).toBeNull();
    },
  );

  it('shows a refusal in Vietnamese inside the dialog', async () => {
    fakeCsms({
      [UNASSIGNED]: pending(registered('42', 'SIM-0005')),
      [ONBOARD]: {
        status: 409,
        body: { error: 'already_onboarded', detail: 'SIM-0005 is awaiting_connection' },
      },
    });
    const { user } = renderApp(PAGE, session(STAFF));
    const dialog = await activate(user, 'SIM-0005');
    expect(
      await dialog.findByText('Trụ này đã được kích hoạt, danh sách đã được làm mới'),
    ).toBeInTheDocument();
  });

  it('T224: a suspended station refuses activation with its own message', async () => {
    fakeCsms({
      [UNASSIGNED]: pending(registered('42', 'SIM-0005')),
      [ONBOARD]: {
        status: 409,
        body: { error: 'site_suspended', detail: 'Trạm đang tạm ngừng' },
      },
    });
    const { user } = renderApp(PAGE, session(STAFF));
    const dialog = await activate(user, 'SIM-0005');
    expect(
      await dialog.findByText('Trạm đang tạm ngừng: mở lại trạm trước khi kích hoạt trụ'),
    ).toBeInTheDocument();
  });

  it('searches by serial or model; empty states', async () => {
    const seen = fakeCsms({ [UNASSIGNED]: emptyList });
    const { user } = renderApp(PAGE, session(STAFF));
    expect(await screen.findByText('Chưa có trụ chờ kích hoạt.')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Tìm trụ' }), 'SIM');
    await waitFor(() => expect(seen.at(-1)!.search).toBe('?q=SIM&page=1&page_size=10'));
    expect(
      await screen.findByText('Không có trụ chờ kích hoạt khớp ô tìm kiếm.'),
    ).toBeInTheDocument();
  });
});
it('downloads the one-time credential and directs the technician to the pending simulator', async () => {
  const create = vi.fn(() => 'blob:test');
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    fakeCsms({
      [UNASSIGNED]: pending(registered('42', 'SIM-0005')),
      [ONBOARD]: { status: 201, body: { ...RESULT, simulator_pending: true } },
    });
    const { user } = renderApp(PAGE, session(STAFF));
    await activate(user, 'SIM-0005');
    expect(await screen.findByText(/trên trình mô phỏng/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tải xuống' }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});
describe('Chờ kích hoạt và Cấp lại mật khẩu (danh sách trụ sạc)', () => {
  it('lists charge points not activated yet; each row opens screen 19 filtered to its serial', async () => {
    const page: RegistryChargePointPage = {
      items: [registered('9', 'SIM-0042')],
      total: 1,
      page: 1,
      page_size: 5,
    };
    const seen = fakeCsms({
      [LIST]: emptyList,
      [UNASSIGNED]: { status: 200, body: page },
      [SITES]: { status: 200, body: SITE_PAGE },
    });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    const section = within(await screen.findByRole('region', { name: 'Chờ kích hoạt' }));
    expect(section.getByText('Chờ kích hoạt (1)')).toBeInTheDocument();
    expect(section.getByText('Trạm Demo Q1')).toBeInTheDocument();
    expect(section.getByText('120 kW')).toBeInTheDocument();
    expect(seen.find((r) => r.path.endsWith('/unassigned'))!.search).toBe('?page=1&page_size=5');
    expect(section.getByRole('link', { name: 'SIM-0042' })).toHaveAttribute(
      'href',
      '/operator/charge-points/9',
    );
    await user.click(section.getByRole('link', { name: 'Kích hoạt SIM-0042' }));
    expect(currentPath()).toBe(PAGE);
    expect(await screen.findByRole('searchbox', { name: 'Tìm trụ' })).toHaveValue('SIM-0042');
  });

  it('no pending serial → no section', async () => {
    fakeCsms({
      [LIST]: emptyList,
      [UNASSIGNED]: emptyList,
      [SITES]: { status: 200, body: SITE_PAGE },
    });
    renderApp('/operator/charge-points', session(STAFF));
    await screen.findByRole('heading', { name: 'Trụ sạc' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Chờ kích hoạt' })).toBeNull());
  });

  it('"Cấp lại mật khẩu" on an awaiting charge point issues a new password after confirming', async () => {
    const awaiting = {
      id: '42',
      serial_number: 'SIM-0005',
      display_code: 'PM-D1-HCM-0002',
      model: null,
      lifecycle: 'awaiting_connection',
      is_online: false,
      last_message_at: null,
      offline_card_risk: false,
      offline_card_risk_reason: null,
      site: site('5', 'HCM-DEMO-01', 'Trạm Demo Q1'),
      connectors: [],
    };
    const REISSUE = 'POST /api/operator/v1/charge-points/42/credential';
    const seen = fakeCsms({
      [LIST]: { status: 200, body: { items: [awaiting], total: 1, page: 1, page_size: 10 } },
      [UNASSIGNED]: emptyList,
      [SITES]: { status: 200, body: SITE_PAGE },
      [REISSUE]: {
        status: 200,
        body: { ...RESULT, password: 'new-pw-once', simulator_available: true },
      },
    });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    await user.click(
      await screen.findByRole('button', { name: 'Cấp lại mật khẩu PM-D1-HCM-0002' }),
    );
    const confirm = within(
      screen.getByRole('dialog', { name: 'Cấp lại mật khẩu cho trụ PM-D1-HCM-0002' }),
    );
    expect(confirm.getByText(/Mật khẩu cũ sẽ không dùng được nữa/)).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.click(confirm.getByRole('button', { name: 'Cấp mật khẩu mới' }));
    const cred = within(
      await screen.findByRole('dialog', { name: 'Thông tin đăng nhập của trụ sạc' }),
    );
    expect(cred.getByText('new-pw-once')).toBeInTheDocument();
    expect(cred.getByRole('button', { name: 'Tải xuống' })).toBeInTheDocument();
    await user.click(cred.getByRole('button', { name: 'Đã lưu, đóng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('new-pw-once')).toBeNull();
  });
});
