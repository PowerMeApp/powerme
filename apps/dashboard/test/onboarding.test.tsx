/**
 * Đưa trụ vào vận hành: the onboarding page, "Chờ đưa vào vận hành" on the charge point list and
 * "Cấp lại mật khẩu" against a fake CSMS.
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { OnboardResult, RegistryChargePointPage, SitePage } from '@powerme/shared';
import { vi } from 'vitest';
import { credentialText } from '../src/features/chargePoints/Credential';
import { currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/operator/v1/charge-points';
const SITES = 'GET /api/operator/v1/sites';
const UNASSIGNED = 'GET /api/operator/v1/charge-points/unassigned';
const ONBOARD = 'POST /api/operator/v1/charge-points/onboard';
const PAGE = '/operator/charge-points/onboard';
const emptyList = { status: 200, body: { items: [], total: 0, page: 1, page_size: 10 } };
const site = (id: string, code: string, name: string) => ({
  id,
  site_code: code,
  site_name: name,
  address: null,
  vinfast_only: false,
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
  firmware_version: null,
  rated_power_kw: 120,
  warranty_until: null,
  lifecycle: 'registered' as const,
  is_online: false,
  free_vend_tag: null,
  operator: null,
  site: null,
  created_at: '2026-11-20T03:00:00.000Z',
});

/** The serial field (its suggestion list carries the same label). */
const serialBox = () => screen.getByRole('textbox', { name: 'Số seri' });

/** The message linked to an input (aria-describedby), i.e. the red text right beneath it. */
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

async function openPage(routes: Parameters<typeof fakeCsms>[0], path = PAGE) {
  const seen = fakeCsms({
    [LIST]: emptyList,
    [UNASSIGNED]: emptyList,
    [SITES]: { status: 200, body: SITE_PAGE },
    ...routes,
  });
  const r = renderApp(path, session(STAFF));
  await screen.findByRole('option', { name: 'HCM-DEMO-01 · Trạm Demo Q1' });
  return { ...r, seen };
}

describe('Đưa trụ vào vận hành (trang riêng)', () => {
  it('opens from the charge point list as its own page; a bad serial is caught first', async () => {
    fakeCsms({
      [LIST]: emptyList,
      [UNASSIGNED]: emptyList,
      [SITES]: { status: 200, body: SITE_PAGE },
    });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    await user.click(await screen.findByRole('link', { name: 'Đưa trụ vào vận hành' }));
    expect(currentPath()).toBe(PAGE);
    expect(
      await screen.findByRole('heading', { name: 'Đưa trụ vào vận hành' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      await screen.findByRole('option', { name: 'HCM-DEMO-02 · Trạm Demo Q7' }),
    ).toBeInTheDocument();
    await user.type(serialBox(), 'ab');
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    expect(errorUnder(serialBox())).toHaveTextContent('Số seri 3–25 ký tự');
  });

  it('connectors start at 60 kW; posts serial, site_id as a number and connectors; credential once', async () => {
    const { user, seen } = await openPage({ [ONBOARD]: { status: 201, body: RESULT } });
    expect(screen.getByLabelText('Công suất súng 1 (kW)')).toHaveValue('60');
    expect(screen.getByLabelText('Công suất súng 2 (kW)')).toHaveValue('60');
    await user.type(serialBox(), ' SIM-0005 ');
    await user.selectOptions(screen.getByLabelText('Trạm sạc'), '7');
    await user.selectOptions(screen.getByLabelText('Loại súng 2'), 'chademo');
    await user.clear(screen.getByLabelText('Công suất súng 1 (kW)'));
    await user.type(screen.getByLabelText('Công suất súng 1 (kW)'), '120');
    await user.clear(screen.getByLabelText('Công suất súng 2 (kW)'));
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));

    expect(
      await screen.findByRole('heading', { name: 'Thông tin đăng nhập của trụ sạc' }),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      serial_number: 'SIM-0005',
      site_id: 7,
      connectors: [
        { connector_no: 1, connector_type: 'ccs2', max_power_kw: 120 },
        { connector_no: 2, connector_type: 'chademo' },
      ],
    });
    expect(screen.getByText('PM-D1-HCM-0002')).toBeInTheDocument();
    expect(screen.getByText('Chờ kết nối')).toBeInTheDocument();
    expect(screen.getByText(RESULT.password)).toBeInTheDocument();
    expect(screen.getByText(RESULT.ocpp_url)).toBeInTheDocument();
    expect(screen.getByText(/chỉ hiện một lần/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Xem trụ sạc' })).toHaveAttribute(
      'href',
      '/operator/charge-points/42',
    );
    // "Đã lưu" goes back to the list and the password leaves the page.
    await user.click(screen.getByRole('button', { name: 'Đã lưu, về danh sách' }));
    expect(currentPath()).toBe('/operator/charge-points');
    expect(screen.queryByText(RESULT.password)).toBeNull();
  });

  it('"Tải xuống" saves the credential as a text file', async () => {
    const created = vi.fn(() => 'blob:x');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { user } = await openPage({ [ONBOARD]: { status: 201, body: RESULT } });
    await user.type(serialBox(), 'SIM-0005');
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    await user.click(await screen.findByRole('button', { name: 'Tải xuống' }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
    const text = credentialText(RESULT);
    expect(text).toContain('Mật khẩu: pw-shown-once');
    expect(text).toContain('Tên đăng nhập của trụ: SIM-0005');
    click.mockRestore();
  });

  it('one connector only when "Bỏ súng 2" is used', async () => {
    const { user, seen } = await openPage({ [ONBOARD]: { status: 201, body: RESULT } });
    await user.type(serialBox(), 'SIM-0005');
    await user.click(screen.getByRole('button', { name: 'Bỏ súng 2' }));
    expect(screen.queryByLabelText('Loại súng 2')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    await screen.findByRole('heading', { name: 'Thông tin đăng nhập của trụ sạc' });
    expect((seen.find((r) => r.method === 'POST')!.body as any).connectors).toEqual([
      { connector_no: 1, connector_type: 'ccs2', max_power_kw: 60 },
    ]);
  });

  it('each invalid field shows its message in red right beneath it', async () => {
    const { user, seen } = await openPage({});
    const serial = serialBox();
    const kw1 = screen.getByLabelText('Công suất súng 1 (kW)');
    await user.clear(kw1);
    await user.type(kw1, '-5');
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    expect(serial).toHaveAttribute('aria-invalid', 'true');
    expect(errorUnder(serial)).toHaveTextContent('Số seri 3–25 ký tự');
    expect(errorUnder(serial)).toHaveClass('form-error');
    expect(kw1).toHaveAttribute('aria-invalid', 'true');
    expect(errorUnder(kw1)).toHaveTextContent('Công suất phải lớn hơn 0 kW');
    expect(screen.getByLabelText('Công suất súng 2 (kW)')).toHaveAttribute('aria-invalid', 'false');
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.type(serial, 'SIM-0005');
    await waitFor(() => expect(serial).toHaveAttribute('aria-invalid', 'false'));
  });

  it('refuses with a reason: 409 serial_not_registered under the serial', async () => {
    const { user } = await openPage({
      [ONBOARD]: {
        status: 409,
        body: { error: 'serial_not_registered', detail: 'SIM-9999 is not in the registry' },
      },
    });
    const serial = serialBox();
    await user.type(serial, 'SIM-9999');
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    await waitFor(() =>
      expect(errorUnder(serial)).toHaveTextContent('Số seri chưa được quản trị viên đăng ký'),
    );
    expect(screen.getByRole('heading', { name: 'Đưa trụ vào vận hành' })).toBeInTheDocument();
  });

  it('typing the serial suggests registered serials not onboarded yet; picking one fills it', async () => {
    const suggestions: RegistryChargePointPage = {
      items: [registered('9', 'SIM-0042'), registered('10', 'SIM-0043')],
      total: 2,
      page: 1,
      page_size: 10,
    };
    const { user, seen } = await openPage({ [UNASSIGNED]: { status: 200, body: suggestions } });
    const serial = serialBox();
    await user.type(serial, 'sim-004');
    await waitFor(() =>
      expect(
        seen.some(
          (r) => r.path.endsWith('/unassigned') && r.search === '?q=sim-004&page=1&page_size=10',
        ),
      ).toBe(true),
    );
    // Model and rated power beside each serial.
    expect(await screen.findByRole('option', { name: /SIM-0043/ })).toHaveTextContent(
      'D1-120 · 120 kW',
    );
    await user.click(screen.getByRole('option', { name: /SIM-0042/ }));
    expect(serial).toHaveValue('SIM-0042');
  });

  it('?serial= fills the serial (from "Chờ đưa vào vận hành")', async () => {
    await openPage({}, `${PAGE}?serial=SIM-0042`);
    expect(serialBox()).toHaveValue('SIM-0042');
  });

  it('no simulator shortcut on the dashboard: the technician enters the credential', async () => {
    const { user, seen } = await openPage({
      [ONBOARD]: { status: 201, body: { ...RESULT, simulator_available: true } },
    });
    await user.type(serialBox(), 'SIM-0005');
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    await screen.findByRole('heading', { name: 'Thông tin đăng nhập của trụ sạc' });
    expect(screen.queryByRole('button', { name: /Kích hoạt|simulator/ })).toBeNull();
    expect(screen.getByText(/Kỹ thuật viên nhập ba thông tin này vào trụ sạc/)).toBeInTheDocument();
    expect(seen.some((r) => r.path.endsWith('/simulator'))).toBe(false);
  });

  it('simulator_pending: says the charge point waits for its password on the simulator', async () => {
    const { user } = await openPage({
      [ONBOARD]: {
        status: 201,
        body: { ...RESULT, simulator_available: true, simulator_pending: true },
      },
    });
    await user.type(serialBox(), 'SIM-0005');
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    expect(
      await screen.findByText(/Trụ đã hiện "Chờ kích hoạt" trên trình mô phỏng/),
    ).toBeInTheDocument();
  });

  it('simulator_pending false or absent: no such line', async () => {
    const { user } = await openPage({
      [ONBOARD]: {
        status: 201,
        body: { ...RESULT, simulator_available: true, simulator_pending: false },
      },
    });
    await user.type(serialBox(), 'SIM-0005');
    await user.click(screen.getByRole('button', { name: 'Đưa vào vận hành' }));
    await screen.findByRole('heading', { name: 'Thông tin đăng nhập của trụ sạc' });
    expect(screen.queryByText(/Chờ kích hoạt/)).toBeNull();
  });

  it('no station → cannot onboard', async () => {
    fakeCsms({
      [LIST]: emptyList,
      [UNASSIGNED]: emptyList,
      [SITES]: { status: 200, body: { items: [], total: 0, page: 1, page_size: 100 } },
    });
    renderApp(PAGE, session(STAFF));
    expect(await screen.findByText('Chưa có trạm sạc nào.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đưa vào vận hành' })).toBeDisabled();
  });
});

describe('Chờ đưa vào vận hành và Cấp lại mật khẩu (danh sách trụ sạc)', () => {
  it('lists registered serials not onboarded yet; each row opens the page with its serial', async () => {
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
    const section = within(await screen.findByRole('region', { name: 'Chờ đưa vào vận hành' }));
    expect(section.getByText('Chờ đưa vào vận hành (1)')).toBeInTheDocument();
    expect(section.getByText('120 kW')).toBeInTheDocument();
    expect(seen.find((r) => r.path.endsWith('/unassigned'))!.search).toBe('?page=1&page_size=5');
    await user.click(section.getByRole('link', { name: 'Đưa SIM-0042 vào vận hành' }));
    expect(currentPath()).toBe(PAGE);
    expect(await screen.findByRole('textbox', { name: 'Số seri' })).toHaveValue('SIM-0042');
  });

  it('no pending serial → no section', async () => {
    fakeCsms({
      [LIST]: emptyList,
      [UNASSIGNED]: emptyList,
      [SITES]: { status: 200, body: SITE_PAGE },
    });
    renderApp('/operator/charge-points', session(STAFF));
    await screen.findByRole('heading', { name: 'Trụ sạc' });
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Chờ đưa vào vận hành' })).toBeNull(),
    );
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
