/** "Trạm & trụ" (admin, QA-25) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { AdminSite, ProvisionSiteResult } from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const LIST = 'GET /api/admin/v1/sites';
const POST = 'POST /api/admin/v1/sites';
const MODELS = 'GET /api/admin/v1/charge-point-models';
const OPERATORS = 'GET /api/admin/v1/operators';

const site = (over: Partial<AdminSite> = {}): AdminSite => ({
  site_id: '7',
  site_code: 'HCM-Q1-01',
  site_name: 'Trạm Quận 1',
  operator_id: '1',
  operator_name: 'SaiGon EV Partners',
  address: '1 Lê Lợi, Quận 1',
  latitude: null,
  longitude: null,
  vinfast_only: false,
  charge_points: 3,
  in_service: 1,
  awaiting_connection: 2,
  models: [
    { model_code: 'RHDC120K-D1', count: 2 },
    { model_code: 'RHDC60K-YJ-EU', count: 1 },
  ],
  created_at: '2026-11-20T03:00:00.000Z',
  ...over,
});

const model = (code: string, kw: number) => ({
  code,
  vendor: 'Ruihua',
  series: 'RHDC',
  rated_power_kw: kw,
  connector_type: 'CCS2',
  connector_count: 2,
  min_voltage_v: 200,
  max_voltage_v: 1000,
  max_current_a: 250,
});

const BASE = {
  [LIST]: { status: 200, body: { items: [site()] } },
  [MODELS]: {
    status: 200,
    body: { items: [model('RHDC120K-D1', 120), model('RHDC60K-YJ-EU', 60)] },
  },
  [OPERATORS]: {
    status: 200,
    body: {
      items: [
        { id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV Partners', status: 'active' },
        { id: '2', tax_code: '0398765432', legal_name: 'Đơn vị đã ngưng', status: 'suspended' },
      ],
      total: 2,
      page: 1,
      page_size: 100,
    },
  },
};

const provisioned = (n: number, code: string) => ({
  charge_point_id: String(100 + n),
  serial_number: `RH2611${String(n).padStart(4, '0')}`,
  model_code: code,
  display_code: `HCM-${String(n).padStart(4, '0')}`,
  lifecycle: 'awaiting_connection' as const,
  ocpp_url: 'wss://staging.example/ocpp',
  identity: `RH2611${String(n).padStart(4, '0')}`,
  password: `pw-secret-${n}`,
});

const CREATED: ProvisionSiteResult = {
  site: site({
    site_id: '8',
    site_code: 'HCM-TD-03',
    site_name: 'Trạm Thủ Đức 3',
    charge_points: 3,
    in_service: 0,
    awaiting_connection: 3,
  }),
  created: true,
  simulator_available: true,
  charge_points: [
    { ...provisioned(1, 'RHDC120K-D1'), simulator_pending: false },
    { ...provisioned(2, 'RHDC120K-D1'), simulator_pending: true },
    { ...provisioned(3, 'RHDC60K-YJ-EU'), simulator_pending: true },
  ],
};

async function openCreate() {
  const { user } = renderApp('/admin/sites', session(ADMIN));
  await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' });
  await user.click(screen.getByRole('button', { name: 'Tạo trạm' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Tạo trạm' }));
  await dialog.findByRole('option', { name: 'RHDC120K-D1' });
  return { user, dialog };
}

describe('Trạm & trụ', () => {
  it('lists sites with counts and a models summary; no Operator column', async () => {
    fakeCsms(BASE);
    renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    expect(row.getByText('Trạm Quận 1')).toBeInTheDocument();
    expect(row.queryByText('SaiGon EV Partners')).toBeNull();
    expect(row.getByText('1 Lê Lợi, Quận 1')).toBeInTheDocument();
    expect(row.getByText('1 / 2 / 3')).toBeInTheDocument();
    expect(row.getByText('2× RHDC120K-D1, 1× RHDC60K-YJ-EU')).toBeInTheDocument();
    // T173: the navigation groups Trạm sạc, Sổ đăng ký trụ and Model trụ under "Trạm & trụ".
    expect(screen.getByRole('link', { name: 'Trạm sạc' })).toHaveAttribute('href', '/admin/sites');
    expect(screen.getByRole('link', { name: 'Model trụ' })).toHaveAttribute(
      'href',
      '/admin/charge-point-models',
    );
  });

  it('searches without marks and pages in the browser', async () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      site({
        site_id: String(i + 1),
        site_code: `HCM-S-${String(i + 1).padStart(2, '0')}`,
        site_name: i === 11 ? 'Trạm Thủ Đức' : `Trạm số ${i + 1}`,
      }),
    );
    const seen = fakeCsms({ ...BASE, [LIST]: { status: 200, body: { items: many } } });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    await screen.findByRole('row', { name: 'Trạm HCM-S-01' });
    expect(screen.queryByRole('row', { name: 'Trạm HCM-S-11' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    expect(await screen.findByRole('row', { name: 'Trạm HCM-S-11' })).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Tìm trạm' }), 'thu duc');
    expect(await screen.findByRole('row', { name: 'Trạm HCM-S-12' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('row', { name: 'Trạm HCM-S-11' })).toBeNull());
    expect(seen.filter((r) => r.path === '/api/admin/v1/sites')).toHaveLength(1);
  });

  it('one operating company: no Operator filter, and the list asks for every site', async () => {
    const seen = fakeCsms(BASE);
    renderApp('/admin/sites', session(ADMIN));
    await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' });
    expect(screen.queryByLabelText('Đơn vị vận hành')).toBeNull();
    expect(seen.find((r) => r.path === '/api/admin/v1/sites')!.search).toBe('');
  });

  it('"Chọn trên bản đồ" fills the coordinates (Enter drops the pin at the centre)', async () => {
    vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key');
    try {
      fakeCsms(BASE);
      const { user, dialog } = await openCreate();
      await user.click(dialog.getByRole('button', { name: 'Chọn trên bản đồ' }));
      const map = await dialog.findByRole('application', { name: /Bản đồ chọn vị trí trạm/ });
      expect(map.querySelector('img')?.getAttribute('src')).toMatch(
        /^https:\/\/maps\.vietmap\.vn\/api\/dm\/12\/\d+\/\d+\.png\?apikey=test-key$/,
      );
      map.focus();
      await user.keyboard('{Enter}');
      expect(dialog.getByLabelText('Vĩ độ (tuỳ chọn)')).toHaveValue('10.78');
      expect(dialog.getByLabelText('Kinh độ (tuỳ chọn)')).toHaveValue('106.7');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('creates a site with two models and shows the passwords once', async () => {
    const seen = fakeCsms({ ...BASE, [POST]: { status: 201, body: CREATED } });
    const { user, dialog } = await openCreate();
    // One operating company: no picker; the site goes to the active Operator (1, not suspended 2).
    expect(dialog.queryByLabelText('Đơn vị vận hành')).toBeNull();
    await user.type(dialog.getByLabelText('Mã trạm'), 'HCM-TD-03');
    await user.type(dialog.getByLabelText('Tên trạm'), 'Trạm Thủ Đức 3');
    await user.selectOptions(dialog.getByLabelText('Model dòng 1'), 'RHDC120K-D1');
    expect(dialog.getByText('120 kW · 2 súng CCS2')).toBeInTheDocument();
    await user.clear(dialog.getByLabelText('Số lượng dòng 1'));
    await user.type(dialog.getByLabelText('Số lượng dòng 1'), '2');
    await user.click(dialog.getByRole('button', { name: 'Thêm dòng' }));
    await user.selectOptions(dialog.getByLabelText('Model dòng 2'), 'RHDC60K-YJ-EU');
    expect(dialog.getByText('Tổng: 3 trụ (tối đa 20)')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));

    const result = within(
      await screen.findByRole('dialog', { name: 'Đã tạo 3 trụ — mật khẩu chỉ hiện một lần' }),
    );
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      operator_id: 1,
      site_code: 'HCM-TD-03',
      site_name: 'Trạm Thủ Đức 3',
      vinfast_only: false,
      charge_points: [
        { model_code: 'RHDC120K-D1', count: 2 },
        { model_code: 'RHDC60K-YJ-EU', count: 1 },
      ],
    });
    const first = within(result.getByRole('row', { name: 'Trụ HCM-0001' }));
    expect(first.getByText('pw-secret-1')).toBeInTheDocument();
    expect(first.getByText('RH26110001')).toBeInTheDocument();
    expect(result.getByText('pw-secret-3')).toBeInTheDocument();
    expect(result.getByText(/Chờ kết nối trên simulator: HCM-0002, HCM-0003/)).toBeInTheDocument();
    expect(result.getByText(/Simulator chưa xác nhận: HCM-0001/)).toBeInTheDocument();
    await user.click(result.getByRole('button', { name: 'Chép mật khẩu HCM-0002' }));
    expect(await navigator.clipboard.readText()).toBe('pw-secret-2');
    await user.click(result.getByRole('button', { name: 'Chép tất cả' }));
    const all = await navigator.clipboard.readText();
    expect(all).toContain('HCM-0003\tRH26110003\tRHDC60K-YJ-EU\twss://staging.example/ocpp');
    expect(all).toContain('pw-secret-1');
    // "Tải xuống": one .txt with a "label: value" block per charge point, like after activation.
    const blobs: Blob[] = [];
    const create = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:test';
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await user.click(result.getByRole('button', { name: 'Tải xuống' }));
      expect(click).toHaveBeenCalledTimes(1);
      expect(click.mock.instances[0]).toHaveAttribute('download', 'HCM-TD-03-dang-nhap-tru.txt');
      const text = await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.readAsText(blobs[0]!);
      });
      expect(text).toContain('Trạm: HCM-TD-03 · Trạm Thủ Đức 3');
      expect(text).toContain(
        'Trụ sạc: HCM-0001\nĐịa chỉ kết nối (OCPP URL): wss://staging.example/ocpp',
      );
      expect(text).toContain('Tên đăng nhập của trụ: RH26110003\nMật khẩu: pw-secret-3');
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
    await user.click(result.getByRole('button', { name: 'Đã lưu mật khẩu, đóng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('rejects a lowercase site code without calling the CSMS', async () => {
    const seen = fakeCsms(BASE);
    const { user, dialog } = await openCreate();
    await user.type(dialog.getByLabelText('Mã trạm'), 'hcm-td-03');
    await user.type(dialog.getByLabelText('Tên trạm'), 'Trạm Thủ Đức 3');
    await user.click(dialog.getByRole('button', { name: 'Xoá dòng 1' }));
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const code = dialog.getByLabelText('Mã trạm');
    await waitFor(() => expect(code).toHaveAttribute('aria-invalid', 'true'));
    expect(document.getElementById(code.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Mã trạm viết HOA',
    );
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
  });

  it('shows 409 site_code_exists under the site code', async () => {
    fakeCsms({
      ...BASE,
      [POST]: { status: 409, body: { error: 'site_code_exists', detail: 'HCM-Q1-01 exists' } },
    });
    const { user, dialog } = await openCreate();
    await user.type(dialog.getByLabelText('Mã trạm'), 'HCM-Q1-01');
    await user.type(dialog.getByLabelText('Tên trạm'), 'Trạm trùng mã');
    await user.selectOptions(dialog.getByLabelText('Model dòng 1'), 'RHDC120K-D1');
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const code = dialog.getByLabelText('Mã trạm');
    await waitFor(() => expect(code).toHaveAttribute('aria-invalid', 'true'));
    expect(document.getElementById(code.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Mã trạm đã tồn tại, hãy chọn mã khác',
    );
    expect(screen.queryByRole('dialog', { name: /Đã tạo/ })).toBeNull();
  });

  it('adds charge points to a site', async () => {
    const seen = fakeCsms({
      ...BASE,
      'POST /api/admin/v1/sites/7/charge-points': {
        status: 201,
        body: { ...CREATED, created: false, simulator_available: false, site: site() },
      },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('button', { name: 'Thêm trụ' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Thêm trụ vào HCM-Q1-01' }));
    // An empty order is refused before calling the CSMS.
    await user.click(dialog.getByRole('button', { name: 'Thêm trụ' }));
    expect(await dialog.findByText('Chọn model cho từng dòng')).toBeInTheDocument();
    await user.selectOptions(await dialog.findByLabelText('Model dòng 1'), 'RHDC60K-YJ-EU');
    await user.click(dialog.getByRole('button', { name: 'Thêm trụ' }));
    await screen.findByRole('dialog', { name: 'Đã tạo 3 trụ — mật khẩu chỉ hiện một lần' });
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      charge_points: [{ model_code: 'RHDC60K-YJ-EU', count: 1 }],
    });
    expect(screen.queryByText(/simulator \/sim\//)).toBeNull();
  });

  it('a station page: details, counts by model and its charge points, live', async () => {
    const seen = fakeCsms({
      ...BASE,
      'GET /api/admin/v1/network/charge-points': {
        status: 200,
        body: {
          items: [
            {
              id: '31',
              serial_number: 'RH-31',
              display_code: 'PM-D1-HCM-0031',
              model: 'RHDC120K-D1',
              lifecycle: 'in_service',
              is_online: true,
              last_message_at: new Date().toISOString(),
              offline_card_risk: false,
              offline_card_risk_reason: null,
              site: {
                id: '7',
                site_code: 'HCM-Q1-01',
                site_name: 'Trạm Quận 1',
                latitude: null,
                longitude: null,
              },
              connectors: [],
              operator: { id: '1', legal_name: 'SaiGon EV Partners' },
              open_faults: { total: 0, top_severity: null },
            },
          ],
          total: 1,
          page: 1,
          page_size: 100,
        },
      },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('link', { name: 'HCM-Q1-01' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Trạm Quận 1' }),
    ).toBeInTheDocument();
    const info = within(screen.getByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(info.getByText('1 Lê Lợi, Quận 1')).toBeInTheDocument();
    expect(info.getByText('2× RHDC120K-D1, 1× RHDC60K-YJ-EU')).toBeInTheDocument();
    const list = within(screen.getByRole('region', { name: 'Trụ sạc của trạm' }));
    expect(await list.findByRole('row', { name: 'Trụ sạc PM-D1-HCM-0031' })).toBeInTheDocument();
    expect(seen.find((r) => r.path === '/api/admin/v1/network/charge-points')!.search).toBe(
      '?site_id=7&page=1&page_size=100',
    );
    expect(screen.getByRole('button', { name: 'Thêm trụ' })).toBeInTheDocument();
  });

  // T207 — "Sửa" a site: PATCH /api/admin/v1/sites/{id}, the site code stays (BR-P53).
  const PATCH = 'PATCH /api/admin/v1/sites/7';
  async function openEdit() {
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('button', { name: 'Sửa' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Sửa trạm HCM-Q1-01' }));
    return { user, dialog };
  }

  it('TC-F14-09 edit: prefilled, site code read-only, sends only the changed fields, reloads the list', async () => {
    const seen = fakeCsms({
      ...BASE,
      [PATCH]: {
        status: 200,
        body: site({ site_name: 'Trạm Quận 1 mới', latitude: 10.7769, longitude: 106.7009 }),
      },
    });
    const { user, dialog } = await openEdit();
    const code = dialog.getByLabelText('Mã trạm (không đổi được)');
    expect(code).toHaveValue('HCM-Q1-01');
    expect(code).toBeDisabled();
    expect(dialog.getByLabelText('Địa chỉ (tuỳ chọn)')).toHaveValue('1 Lê Lợi, Quận 1');
    const name = dialog.getByLabelText('Tên trạm');
    await user.clear(name);
    await user.type(name, 'Trạm Quận 1 mới');
    await user.type(dialog.getByLabelText('Vĩ độ (tuỳ chọn)'), '10.7769');
    await user.type(dialog.getByLabelText('Kinh độ (tuỳ chọn)'), '106.7009');
    const lists = seen.filter((r) => r.method === 'GET' && r.path === '/api/admin/v1/sites').length;
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Sửa trạm/ })).toBeNull());
    expect(seen.filter((r) => r.method === 'PATCH')).toEqual([
      expect.objectContaining({
        path: '/api/admin/v1/sites/7',
        body: { site_name: 'Trạm Quận 1 mới', latitude: 10.7769, longitude: 106.7009 },
      }),
    ]);
    await waitFor(() =>
      expect(
        seen.filter((r) => r.method === 'GET' && r.path === '/api/admin/v1/sites').length,
      ).toBeGreaterThan(lists),
    );
  });

  it('TC-F14-09 edit: only one coordinate is refused before sending; no change just closes', async () => {
    const seen = fakeCsms({ ...BASE, [PATCH]: { status: 200, body: site() } });
    const { user, dialog } = await openEdit();
    await user.type(dialog.getByLabelText('Vĩ độ (tuỳ chọn)'), '10.7');
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(
      await dialog.findByText('Nhập cả vĩ độ và kinh độ, hoặc bỏ trống cả hai'),
    ).toBeInTheDocument();
    await user.clear(dialog.getByLabelText('Vĩ độ (tuỳ chọn)'));
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Sửa trạm/ })).toBeNull());
    expect(seen.some((r) => r.method === 'PATCH')).toBe(false);
  });

  it('TC-F14-09 edit: shows the API error text and keeps the dialog open', async () => {
    fakeCsms({
      ...BASE,
      [PATCH]: { status: 404, body: { error: 'site_not_found', detail: 'site 7 does not exist' } },
    });
    const { user, dialog } = await openEdit();
    await user.click(dialog.getByLabelText('Chỉ phục vụ xe VinFast'));
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(
      await dialog.findByText('Không tìm thấy trạm, danh sách đã được làm mới'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Sửa trạm HCM-Q1-01' })).toBeInTheDocument();
  });
});
