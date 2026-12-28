/** "Trạm & trụ" (admin, QA-25) against a fake CSMS. */
import { act, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { UserEvent } from '@testing-library/user-event';
import type { AdminSite, ProvisionSiteResult, UserAccount } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session } from './render';

const LIST = 'GET /api/admin/v1/sites';
const POST = 'POST /api/admin/v1/sites';
const MODELS = 'GET /api/admin/v1/charge-point-models';
const OPERATORS = 'GET /api/admin/v1/operators';
const USERS = 'GET /api/admin/v1/users';
const POST_USER = 'POST /api/admin/v1/users';

/** T210: an operator_staff account; `site_id` null = not assigned to a site yet. */
const account = (over: Partial<UserAccount> = {}): UserAccount => ({
  id: '21',
  email: 'q1@powerme.vn',
  full_name: 'Nguyễn Văn Q',
  phone_number: null,
  role: 'operator_staff',
  account_status: 'active',
  operator: { id: '1', legal_name: 'SaiGon EV Partners' },
  staff_role: 'manager',
  site_id: '7',
  site_code: 'HCM-Q1-01',
  created_at: '2026-12-01T03:00:00.000Z',
  ...over,
});
const FREE = account({ id: '22', email: 'free@powerme.vn', site_id: null, site_code: null });
const users = (items: UserAccount[]) => ({
  status: 200,
  body: { items, total: items.length, page: 1, page_size: 100 },
});
const NEW_ACCOUNT = account({ id: '30', email: 'td3@pm.vn', site_id: '8' });

const site = (over: Partial<AdminSite> = {}): AdminSite => ({
  site_id: '7',
  site_code: 'HCM-Q1-01',
  site_name: 'Trạm Quận 1',
  operator_id: '1',
  operator_name: 'SaiGon EV Partners',
  address: '1 Lê Lợi, Quận 1',
  latitude: null,
  longitude: null,
  status: 'active',
  has_operator: true,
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

/** A server page of the site list (T224: filtered and paged by the CSMS). */
const page = (items: AdminSite[], total = items.length) => ({
  status: 200,
  body: { items, total, page: 1, page_size: 10 },
});

const BASE = {
  [LIST]: page([site()]),
  'GET /api/admin/v1/sites/7': { status: 200, body: site() },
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

/** WF-05 option A: registered only, no printed code and no password (the Operator activates). */
const provisioned = (n: number, code: string) => ({
  charge_point_id: String(100 + n),
  serial_number: `RH2611${String(n).padStart(4, '0')}`,
  model_code: code,
  lifecycle: 'registered' as const,
});

const CREATED: ProvisionSiteResult = {
  site: site({
    site_id: '8',
    site_code: 'HCM-TD-03',
    site_name: 'Trạm Thủ Đức 3',
    charge_points: 3,
    in_service: 0,
    awaiting_connection: 0,
  }),
  created: true,
  charge_points: [
    provisioned(1, 'RHDC120K-D1'),
    provisioned(2, 'RHDC120K-D1'),
    provisioned(3, 'RHDC60K-YJ-EU'),
  ],
};

type Scope = ReturnType<typeof within>;

async function fillNewAccount(user: UserEvent, dialog: Scope) {
  await user.type(dialog.getByLabelText('Email'), 'td3@pm.vn');
  await user.type(dialog.getByLabelText('Họ tên'), 'Tú');
  await user.type(dialog.getByLabelText('Mật khẩu ban đầu'), 'matkhau-tram-1');
}

async function fillSite(user: UserEvent, dialog: Scope) {
  await user.type(dialog.getByLabelText('Mã trạm'), 'HCM-TD-03');
  await user.type(dialog.getByLabelText('Tên trạm'), 'Trạm Thủ Đức 3');
  await user.click(dialog.getByRole('button', { name: 'Xoá dòng 1' }));
}

const writes = <T extends { method: string }>(seen: T[]) =>
  seen.filter((r) => r.method === 'POST' || r.method === 'PATCH');

/** "Tạo trạm" is its own page (/admin/sites/new); `dialog` = its form. */
async function openCreate() {
  const { user } = renderApp('/admin/sites/new', session(ADMIN));
  const dialog = within(await screen.findByRole('form', { name: 'Tạo trạm' }));
  return { user, dialog };
}

/** Types into a searchable dropdown and clicks the option whose text starts with `name`. */
async function pick(user: UserEvent, scope: Scope, label: string, query: string, name: string) {
  const input = scope.getByRole('combobox', { name: label });
  await user.clear(input);
  await user.type(input, query);
  const options = await screen.findAllByRole('option', { name: new RegExp(`^${name}`) });
  await user.click(options[0]!);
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

  it('T224: search, status, Operator filters and paging go to the CSMS; "Xóa lọc" clears them', async () => {
    const seen = fakeCsms({
      ...BASE,
      [LIST]: page(
        Array.from({ length: 10 }, (_, i) =>
          site({ site_id: String(i + 1), site_code: `HCM-S-${String(i + 1).padStart(2, '0')}` }),
        ),
        12,
      ),
    });
    const lastSearch = () => seen.filter((r) => r.path === '/api/admin/v1/sites').at(-1)!.search;
    const { user } = renderApp('/admin/sites', session(ADMIN));
    await screen.findByRole('row', { name: 'Trạm HCM-S-01' });
    expect(lastSearch()).toBe('?page=1&page_size=10');
    expect(screen.getByText('Hiển thị 1–10 / 12')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(lastSearch()).toBe('?page=2&page_size=10'));
    await user.type(screen.getByRole('searchbox', { name: 'Tìm trạm' }), 'thu duc');
    await waitFor(() => expect(lastSearch()).toBe('?q=thu+duc&page=1&page_size=10'));
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'suspended');
    await user.selectOptions(screen.getByLabelText('Tài khoản Operator'), 'false');
    await waitFor(() =>
      expect(lastSearch()).toBe(
        '?q=thu+duc&status=suspended&has_operator=false&page=1&page_size=10',
      ),
    );
    // "Xóa lọc": back to the unfiltered first page (served from the cache of the first request).
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    expect(screen.getByRole('searchbox', { name: 'Tìm trạm' })).toHaveValue('');
    expect(screen.getByLabelText('Trạng thái')).toHaveValue('');
    expect(screen.getByLabelText('Tài khoản Operator')).toHaveValue('');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled());
    expect(await screen.findByText('Hiển thị 1–10 / 12')).toBeInTheDocument();
  });

  it('T224: each row shows the station status; T231: no VinFast column', async () => {
    fakeCsms({
      ...BASE,
      [LIST]: page([site(), site({ site_id: '8', site_code: 'HCM-TD-03', status: 'suspended' })]),
    });
    renderApp('/admin/sites', session(ADMIN));
    const q1 = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    expect(q1.getByText('Hoạt động')).toBeInTheDocument();
    const td = within(screen.getByRole('row', { name: 'Trạm HCM-TD-03' }));
    expect(td.getByText('Tạm ngừng')).toBeInTheDocument();
    expect(screen.queryByText(/VinFast/)).toBeNull();
  });

  it('one operating company: no Operator filter, and the list asks for the first page', async () => {
    const seen = fakeCsms(BASE);
    renderApp('/admin/sites', session(ADMIN));
    await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' });
    expect(screen.queryByLabelText('Đơn vị vận hành')).toBeNull();
    expect(seen.find((r) => r.path === '/api/admin/v1/sites')!.search).toBe('?page=1&page_size=10');
  });

  it('"Tạo trạm" on the list opens its own page', async () => {
    fakeCsms(BASE);
    const { user } = renderApp('/admin/sites', session(ADMIN));
    await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' });
    await user.click(screen.getByRole('link', { name: 'Tạo trạm' }));
    expect(await screen.findByRole('form', { name: 'Tạo trạm' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tạo trạm' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hủy' }));
    expect(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' })).toBeInTheDocument();
  });

  it('the page shows the map at once; Enter drops the pin at the centre', async () => {
    vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key');
    try {
      fakeCsms(BASE);
      const { user, dialog } = await openCreate();
      expect(dialog.queryByRole('button', { name: 'Chọn trên bản đồ' })).toBeNull();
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

  it('creates a site with two models; the charge points wait for the Operator to activate them', async () => {
    const seen = fakeCsms({
      ...BASE,
      [POST]: { status: 201, body: CREATED },
      [POST_USER]: { status: 201, body: NEW_ACCOUNT },
    });
    const { user, dialog } = await openCreate();
    // One operating company: no picker; the site goes to the active Operator (1, not suspended 2).
    expect(dialog.queryByLabelText('Đơn vị vận hành')).toBeNull();
    await user.type(dialog.getByLabelText('Mã trạm'), 'HCM-TD-03');
    await user.type(dialog.getByLabelText('Tên trạm'), 'Trạm Thủ Đức 3');
    await pick(user, dialog, 'Model dòng 1', 'D1', 'RHDC120K-D1');
    expect(dialog.getAllByText('120 kW · 2 súng CCS2').length).toBeGreaterThan(0);
    await user.clear(dialog.getByLabelText('Số lượng dòng 1'));
    await user.type(dialog.getByLabelText('Số lượng dòng 1'), '2');
    await user.click(dialog.getByRole('button', { name: 'Thêm dòng' }));
    await pick(user, dialog, 'Model dòng 2', 'YJ', 'RHDC60K-YJ-EU');
    expect(dialog.getByText('Tổng: 3 trụ (tối đa 20)')).toBeInTheDocument();
    // T210: the site's Operator account, "Tạo tài khoản mới" by default (chức vụ Quản lý).
    expect(dialog.getByLabelText('Tạo tài khoản mới')).toBeChecked();
    await fillNewAccount(user, dialog);
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));

    const result = within(
      await screen.findByRole('dialog', { name: 'Đã đăng ký 3 trụ cho trạm HCM-TD-03' }),
    );
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      operator_id: 1,
      site_code: 'HCM-TD-03',
      site_name: 'Trạm Thủ Đức 3',
      charge_points: [
        { model_code: 'RHDC120K-D1', count: 2 },
        { model_code: 'RHDC60K-YJ-EU', count: 1 },
      ],
    });
    // Step 2 after the site: POST users for the new site (8), as operator_staff of its Operator.
    expect(writes(seen).map((r) => r.path)).toEqual(['/api/admin/v1/sites', '/api/admin/v1/users']);
    expect(writes(seen)[1]!.body).toEqual({
      role: 'operator_staff',
      operator_id: '1',
      staff_role: 'manager',
      site_id: '8',
      email: 'td3@pm.vn',
      full_name: 'Tú',
      initial_password: 'matkhau-tram-1',
    });
    expect(result.getByText('td3@pm.vn')).toBeInTheDocument();
    expect(result.getByText(/Giao mật khẩu ban đầu cho người dùng/)).toBeInTheDocument();
    expect(result.queryByText('matkhau-tram-1')).toBeNull();
    // WF-05 option A: only serials and models; no printed code, password or copy / download.
    const first = within(result.getByRole('row', { name: 'Trụ RH26110001' }));
    expect(first.getByText('RHDC120K-D1')).toBeInTheDocument();
    expect(first.getByText('Đã đăng ký')).toBeInTheDocument();
    expect(result.getByRole('row', { name: 'Trụ RH26110003' })).toBeInTheDocument();
    expect(result.getByText(/Đơn vị vận hành kích hoạt từng trụ/)).toBeInTheDocument();
    expect(result.queryByText(/Mật khẩu/)).toBeNull();
    expect(result.queryByRole('button', { name: 'Chép tất cả' })).toBeNull();
    expect(result.queryByRole('button', { name: 'Tải xuống' })).toBeNull();
    await user.click(result.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(currentPath()).toBe('/admin/sites/8');
  }, 15_000);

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
    await pick(user, dialog, 'Model dòng 1', 'D1', 'RHDC120K-D1');
    await fillNewAccount(user, dialog);
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const code = dialog.getByLabelText('Mã trạm');
    await waitFor(() => expect(code).toHaveAttribute('aria-invalid', 'true'));
    expect(document.getElementById(code.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Mã trạm đã tồn tại, hãy chọn mã khác',
    );
    expect(screen.queryByRole('dialog', { name: /Đã tạo/ })).toBeNull();
  });

  it('"Chưa gắn tài khoản": only the site is created, then the station page opens', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([FREE]),
      [POST]: { status: 201, body: { ...CREATED, charge_points: [] } },
      'GET /api/admin/v1/sites/8': { status: 200, body: CREATED.site },
    });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await user.click(dialog.getByLabelText('Chưa gắn tài khoản'));
    expect(dialog.queryByLabelText('Email')).toBeNull();
    expect(dialog.getByText(/Gắn tài khoản sau ở trang trạm/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const result = within(await screen.findByRole('dialog', { name: 'Đã tạo trạm HCM-TD-03' }));
    expect(result.queryByText(/Tài khoản Operator/)).toBeNull();
    expect(writes(seen).map((r) => r.path)).toEqual(['/api/admin/v1/sites']);
    await user.click(result.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(currentPath()).toBe('/admin/sites/8'));
  });

  it('address suggestions: picking one fills the address and both coordinates', async () => {
    const seen = fakeCsms({
      ...BASE,
      'GET /api/admin/v1/places/autocomplete': {
        status: 200,
        body: {
          items: [
            {
              ref_id: 'auto:vvn',
              display: '1 Võ Văn Ngân, Thủ Đức, TP HCM',
              name: '1 Võ Văn Ngân',
              address: 'Thủ Đức, TP HCM',
            },
          ],
        },
      },
      'GET /api/admin/v1/places/resolve': {
        status: 200,
        body: {
          ref_id: 'auto:vvn',
          display: '1 Võ Văn Ngân, Thủ Đức, TP HCM',
          name: '1 Võ Văn Ngân',
          address: 'Thủ Đức, TP HCM',
          latitude: 10.8505123456,
          longitude: 106.7718,
        },
      },
    });
    const { user, dialog } = await openCreate();
    await user.type(dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' }), 'vo van ngan');
    await user.click(await screen.findByRole('option', { name: /^1 Võ Văn Ngân/ }));
    await waitFor(() => expect(dialog.getByLabelText('Vĩ độ (tuỳ chọn)')).toHaveValue('10.850512'));
    expect(dialog.getByLabelText('Kinh độ (tuỳ chọn)')).toHaveValue('106.7718');
    expect(dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' })).toHaveValue(
      '1 Võ Văn Ngân, Thủ Đức, TP HCM',
    );
    const ask = seen.find((r) => r.path === '/api/admin/v1/places/autocomplete')!;
    expect(ask.search).toContain('q=vo+van+ngan');
    expect(seen.find((r) => r.path === '/api/admin/v1/places/resolve')!.search).toContain(
      'ref_id=auto%3Avvn',
    );
  });

  it.each(['address', 'coordinates'])(
    'late address resolution preserves newer %s input',
    async (changed) => {
      const place = {
        ref_id: 'auto:old',
        display: 'Old selected address',
        name: 'Old',
        address: 'Old',
        latitude: 10.85,
        longitude: 106.77,
      };
      fakeCsms({
        ...BASE,
        'GET /api/admin/v1/places/autocomplete': { status: 200, body: { items: [place] } },
        'GET /api/admin/v1/places/reverse': { status: 200, body: { items: [] } },
      });
      const baseFetch = globalThis.fetch;
      let finish!: (response: Response) => void;
      vi.stubGlobal(
        'fetch',
        vi.fn((request: Request) =>
          new URL(request.url).pathname === '/api/admin/v1/places/resolve'
            ? new Promise<Response>((resolve) => {
                finish = resolve;
              })
            : baseFetch(request),
        ),
      );
      const { user, dialog } = await openCreate();
      const address = dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' });
      await user.type(address, 'Old');
      await user.click(await screen.findByRole('option', { name: /^Old/ }));
      await waitFor(() => expect(typeof finish).toBe('function'));
      if (changed === 'address') {
        await user.clear(address);
        await user.type(address, 'New manual address');
      } else {
        await user.type(dialog.getByLabelText('Vĩ độ (tuỳ chọn)'), '10.9');
        await user.type(dialog.getByLabelText('Kinh độ (tuỳ chọn)'), '106.8');
      }
      await act(async () => {
        finish(
          new Response(JSON.stringify(place), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      if (changed === 'address') {
        expect(address).toHaveValue('New manual address');
        expect(dialog.getByLabelText('Vĩ độ (tuỳ chọn)')).toHaveValue('');
      } else {
        expect(dialog.getByLabelText('Vĩ độ (tuỳ chọn)')).toHaveValue('10.9');
        expect(dialog.getByLabelText('Kinh độ (tuỳ chọn)')).toHaveValue('106.8');
      }
    },
  );

  it('late reverse lookup does not replace a manually edited address', async () => {
    fakeCsms({
      ...BASE,
      'GET /api/admin/v1/places/autocomplete': { status: 200, body: { items: [] } },
    });
    const baseFetch = globalThis.fetch;
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn((request: Request) =>
        new URL(request.url).pathname === '/api/admin/v1/places/reverse'
          ? new Promise<Response>((resolve) => {
              finish = resolve;
            })
          : baseFetch(request),
      ),
    );
    const { user, dialog } = await openCreate();
    await user.type(dialog.getByLabelText('Vĩ độ (tuỳ chọn)'), '10.9');
    await user.type(dialog.getByLabelText('Kinh độ (tuỳ chọn)'), '106.8');
    await waitFor(() => expect(typeof finish).toBe('function'));
    const address = dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' });
    await user.type(address, 'My manual address');
    await act(async () => {
      finish(
        new Response(JSON.stringify({ items: [{ display: 'Old reverse address' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(address).toHaveValue('My manual address');
  });

  it('the address follows the pin: map click and typed coordinates ask reverse; suggestions rank near it', async () => {
    vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key');
    try {
      const seen = fakeCsms({
        ...BASE,
        'GET /api/admin/v1/places/reverse': {
          status: 200,
          body: {
            items: [
              {
                ref_id: 'vm:ADDRESS:X',
                display: '86 Lê Thánh Tôn Phường Bến Nghé,Quận 1,Thành Phố Hồ Chí Minh',
                name: '86 Lê Thánh Tôn',
                address: 'Phường Bến Nghé,Quận 1,Thành Phố Hồ Chí Minh',
              },
            ],
          },
        },
        'GET /api/admin/v1/places/autocomplete': { status: 200, body: { items: [] } },
      });
      const { user, dialog } = await openCreate();
      const address = dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' });
      const map = await dialog.findByRole('application', { name: /Bản đồ chọn vị trí trạm/ });
      map.focus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect((address as HTMLInputElement).value).toMatch(/^86 Lê Thánh Tôn/), {
        timeout: 3000,
      });
      expect(dialog.getByText(/Địa chỉ lấy theo vị trí ghim/)).toBeInTheDocument();
      expect(seen.find((r) => r.path === '/api/admin/v1/places/reverse')!.search).toBe(
        '?latitude=10.78&longitude=106.7',
      );
      // Typing a coordinate asks again for the new point.
      await user.clear(dialog.getByLabelText('Vĩ độ (tuỳ chọn)'));
      await user.type(dialog.getByLabelText('Vĩ độ (tuỳ chọn)'), '10.8');
      await waitFor(
        () => expect(seen.map((r) => r.search)).toContain('?latitude=10.8&longitude=106.7'),

        { timeout: 3000 },
      );
      // Address suggestions are ranked around the pin.
      await user.clear(address);
      await user.type(address, 'le loi');
      await waitFor(
        () =>
          expect(seen.some((r) => r.search === '?q=le+loi&latitude=10.8&longitude=106.7')).toBe(
            true,
          ),

        { timeout: 3000 },
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('address search unavailable (503): plain text with a note', async () => {
    fakeCsms({
      ...BASE,
      'GET /api/admin/v1/places/autocomplete': {
        status: 503,
        body: { error: 'places_unavailable', detail: 'unconfigured' },
      },
    });
    const { user, dialog } = await openCreate();
    const address = dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' });
    await user.type(address, '12 Lê Lợi');
    expect(await dialog.findByText(/Chưa gợi ý được địa chỉ/)).toBeInTheDocument();
    expect(address).toHaveValue('12 Lê Lợi');
  });

  // T210 (BR-P58): one Operator account per site, attached right after "Tạo trạm".
  it('create with an existing account: only accounts without a site, re-read, then PATCH site_id', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([account(), FREE]),
      'GET /api/admin/v1/users/22': { status: 200, body: FREE },
      [POST]: { status: 201, body: { ...CREATED, charge_points: [] } },
      'PATCH /api/admin/v1/users/22': { status: 200, body: { ...FREE, site_id: '8' } },
    });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await user.click(await dialog.findByLabelText('Chọn tài khoản có sẵn'));
    // Searchable: only accounts without a site (FREE), found by name too.
    await user.click(dialog.getByRole('combobox', { name: 'Tài khoản có sẵn' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([
      'free@powerme.vnNguyễn Văn Q · Quản lý',
    ]);
    await user.type(dialog.getByRole('combobox', { name: 'Tài khoản có sẵn' }), 'nguyen');
    await user.click(await screen.findByRole('option', { name: /^free@powerme.vn/ }));
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const result = within(await screen.findByRole('dialog', { name: 'Đã tạo trạm HCM-TD-03' }));
    expect(result.getByText('free@powerme.vn')).toBeInTheDocument();
    expect(writes(seen).map((r) => [r.method, r.path, r.body])).toEqual([
      ['POST', '/api/admin/v1/sites', expect.anything()],
      ['PATCH', '/api/admin/v1/users/22', { site_id: '8' }],
    ]);
    expect(seen.some((r) => r.method === 'GET' && r.path === '/api/admin/v1/users/22')).toBe(true);
  });

  it('an existing account given a site meanwhile is not moved: no PATCH, warning', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([FREE]),
      'GET /api/admin/v1/users/22': { status: 200, body: { ...FREE, site_id: '9' } },
      [POST]: { status: 201, body: { ...CREATED, charge_points: [] } },
    });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await user.click(await dialog.findByLabelText('Chọn tài khoản có sẵn'));
    await pick(user, dialog, 'Tài khoản có sẵn', 'free', 'free@powerme.vn');
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const result = within(await screen.findByRole('dialog', { name: 'Đã tạo trạm HCM-TD-03' }));
    expect(
      result.getByText(/chưa gắn được tài khoản Operator: Tài khoản này vừa được giao trạm khác/),
    ).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'PATCH')).toBe(false);
  });

  it('account fields are checked with the site before any call', async () => {
    const seen = fakeCsms({ ...BASE, [USERS]: users([FREE]) });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await user.type(dialog.getByLabelText('Email'), 'khong-phai-email');
    await user.type(dialog.getByLabelText('Mật khẩu ban đầu'), 'ngan');
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    expect(await dialog.findByText('Email không hợp lệ')).toBeInTheDocument();
    expect(dialog.getByText('Nhập họ tên')).toBeInTheDocument();
    expect(
      dialog.getByText('Ít nhất 10 ký tự, hoặc để trống để gửi email mời'),
    ).toBeInTheDocument();
    await user.click(dialog.getByLabelText('Chọn tài khoản có sẵn'));
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    expect(
      await dialog.findByText('Chọn tài khoản', { selector: '.form-error' }),
    ).toBeInTheDocument();
    expect(writes(seen)).toEqual([]);
  });

  it('step 2 refused (409 email_taken): the site and its charge points still show, with a warning', async () => {
    fakeCsms({
      ...BASE,
      [POST]: { status: 201, body: CREATED },
      [POST_USER]: { status: 409, body: { error: 'email_taken', detail: 'taken' } },
    });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await fillNewAccount(user, dialog);
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const result = within(
      await screen.findByRole('dialog', { name: 'Đã đăng ký 3 trụ cho trạm HCM-TD-03' }),
    );
    expect(result.getByRole('row', { name: 'Trụ RH26110001' })).toBeInTheDocument();
    expect(
      result.getByText(
        /Trạm đã tạo nhưng chưa gắn được tài khoản Operator: Email đã được dùng cho tài khoản khác\. Gắn lại ở trang trạm/,
      ),
    ).toBeInTheDocument();
  });

  it('the list shows the Operator account of each site, or "Chưa có"', async () => {
    fakeCsms({
      ...BASE,
      [LIST]: page([site(), site({ site_id: '8', site_code: 'HCM-TD-03' })]),
      [USERS]: users([account(), FREE]),
    });
    renderApp('/admin/sites', session(ADMIN));
    const q1 = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    expect(await q1.findByText('q1@powerme.vn')).toBeInTheDocument();
    const td = within(screen.getByRole('row', { name: 'Trạm HCM-TD-03' }));
    expect(td.getByText('Chưa có')).toBeInTheDocument();
  });

  it('station page without an account: "Gắn tài khoản Operator" creates one for the site', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([FREE]),
      [POST_USER]: { status: 201, body: account({ email: 'td3@pm.vn' }) },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(await info.findByText('Chưa có')).toBeInTheDocument();
    await user.click(info.getByRole('button', { name: 'Gắn tài khoản Operator' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Gắn tài khoản Operator cho HCM-Q1-01' }),
    );
    await fillNewAccount(user, dialog);
    await pick(user, dialog, 'Chức vụ', 'Kỹ', 'Kỹ thuật viên');
    await user.click(dialog.getByRole('button', { name: 'Gắn tài khoản' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen)).toEqual([
      expect.objectContaining({
        path: '/api/admin/v1/users',
        body: expect.objectContaining({ site_id: '7', staff_role: 'technician', operator_id: '1' }),
      }),
    ]);
  });

  it('station page: "Đổi tài khoản" clears the old account, then attaches the new one', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([account(), FREE]),
      'GET /api/admin/v1/users/22': { status: 200, body: FREE },
      'PATCH /api/admin/v1/users/21': { status: 200, body: account({ site_id: null }) },
      'PATCH /api/admin/v1/users/22': { status: 200, body: { ...FREE, site_id: '7' } },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(await info.findByText(/q1@powerme.vn · Nguyễn Văn Q · Quản lý/)).toBeInTheDocument();
    await user.click(info.getByRole('button', { name: 'Đổi tài khoản' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Đổi tài khoản Operator của HCM-Q1-01' }),
    );
    expect(
      dialog.getByText('Tài khoản cũ sẽ không dùng được tới khi được giao trạm khác.'),
    ).toBeInTheDocument();
    await pick(user, dialog, 'Tài khoản có sẵn', 'free', 'free@powerme.vn');
    await user.click(dialog.getByRole('button', { name: 'Đổi tài khoản' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen).map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/users/21', { site_id: null }],
      ['/api/admin/v1/users/22', { site_id: '7' }],
    ]);
  });

  it('station page: "Gỡ tài khoản" takes the account off the site', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([account()]),
      'PATCH /api/admin/v1/users/21': { status: 200, body: account({ site_id: null }) },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    await user.click(await info.findByRole('button', { name: 'Gỡ tài khoản' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Gỡ tài khoản Operator khỏi HCM-Q1-01?' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Gỡ tài khoản' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen).map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/users/21', { site_id: null }],
    ]);
  });

  it('adds charge points to a site', async () => {
    const seen = fakeCsms({
      ...BASE,
      'POST /api/admin/v1/sites/7/charge-points': {
        status: 201,
        body: { ...CREATED, created: false, site: site() },
      },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('button', { name: 'Thêm trụ' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Thêm trụ vào HCM-Q1-01' }));
    // An empty order is refused before calling the CSMS.
    await user.click(dialog.getByRole('button', { name: 'Thêm trụ' }));
    expect(await dialog.findByText('Chọn model cho từng dòng')).toBeInTheDocument();
    await pick(user, dialog, 'Model dòng 1', 'YJ', 'RHDC60K-YJ-EU');
    await user.click(dialog.getByRole('button', { name: 'Thêm trụ' }));
    await screen.findByRole('dialog', { name: 'Đã đăng ký 3 trụ cho trạm HCM-Q1-01' });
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
          page_size: 10,
          online: 1,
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
    expect(seen.some((r) => r.path === '/api/admin/v1/sites/7')).toBe(true);
    await user.click(screen.getByRole('tab', { name: /Trụ sạc/ }));
    const cpRow = await screen.findByRole('row', { name: 'Trụ sạc PM-D1-HCM-0031' });
    // T224: the row links to the admin charge point page.
    expect(within(cpRow).getByRole('link', { name: 'PM-D1-HCM-0031' })).toHaveAttribute(
      'href',
      '/admin/charge-points/31',
    );
    expect(seen.find((r) => r.path === '/api/admin/v1/network/charge-points')!.search).toBe(
      '?site_id=7&page=1&page_size=10',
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
    expect(dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' })).toHaveValue(
      '1 Lê Lợi, Quận 1',
    );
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
    await user.clear(dialog.getByLabelText('Tên trạm'));
    await user.type(dialog.getByLabelText('Tên trạm'), 'Trạm mới');
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(
      await dialog.findByText('Không tìm thấy trạm, danh sách đã được làm mới'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Sửa trạm HCM-Q1-01' })).toBeInTheDocument();
  });

  it('station page: same tiles as the Operator — the map in "Thông tin" and the price tile', async () => {
    vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key');
    try {
      fakeCsms({
        ...BASE,
        [LIST]: {
          status: 200,
          body: { items: [site({ latitude: 10.7769, longitude: 106.7009 })] },
        },
        'GET /api/admin/v1/sites/7': {
          status: 200,
          body: site({ latitude: 10.7769, longitude: 106.7009 }),
        },
        'GET /api/admin/v1/operators/1/tariff-plans/current': {
          status: 200,
          body: {
            site: { current: null, upcoming: [] },
            default: { current: null, upcoming: [] },
            source: null,
          },
        },
      });
      renderApp('/admin/sites/7', session(ADMIN));
      const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
      const map = await info.findByRole('application', {
        name: /^Vị trí trạm HCM-Q1-01 trên bản đồ/,
      });
      expect(map.querySelector('img')?.getAttribute('src')).toMatch(
        /^https:\/\/maps\.vietmap\.vn\/api\/dm\/16\/\d+\/\d+\.png\?apikey=test-key$/,
      );
      expect(map.querySelector('.site-picker-pin')).not.toBeNull();
      const price = within(screen.getByRole('region', { name: 'Giá và khuyến mãi của trạm' }));
      expect(await price.findByText(/chưa sạc được/)).toBeVisible();
      expect(price.getByRole('link', { name: 'Quản lý biểu giá' })).toHaveAttribute(
        'href',
        '/admin/tariffs?scope=site:7',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('station page without coordinates says so instead of a map', async () => {
    vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key');
    try {
      fakeCsms(BASE);
      renderApp('/admin/sites/7', session(ADMIN));
      const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
      expect(info.getByText('Trạm chưa có toạ độ nên chưa hiện trên bản đồ.')).toBeVisible();
      expect(info.queryByRole('application')).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('Admin đổi trạng thái ngay trong danh sách trạm', () => {
  it('shows an unconfirmed OCPP warning and closing it does not send the action again', async () => {
    const seen = fakeCsms({
      ...BASE,
      'POST /api/admin/v1/sites/7/suspend': {
        status: 200,
        body: {
          site_id: '7',
          status: 'suspended',
          warnings: ['change_availability_timeout'],
        },
      },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(await dialog.findByText(/Trụ không trả lời lệnh đổi trạng thái/)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.filter((r) => r.path.endsWith('/suspend'))).toHaveLength(1);
  });
  it('requires a reason and updates the selected row after suspending', async () => {
    const list = page([
      site(),
      site({ site_id: '8', site_code: 'HCM-Q2-01', site_name: 'Trạm Quận 2' }),
    ]);
    const seen = fakeCsms({
      ...BASE,
      [LIST]: list,
      'POST /api/admin/v1/sites/7/suspend': {
        status: 200,
        body: { site_id: '7', status: 'suspended' },
      },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Tạm ngừng trạm Trạm Quận 1' })).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(await dialog.findByText('Nhập lý do')).toBeInTheDocument();
    expect(seen.some((r) => r.path.endsWith('/suspend'))).toBe(false);
    await user.type(dialog.getByLabelText(/Lý do/), '  Bảo trì trạm  ');
    list.body.items[0] = site({ status: 'suspended' });
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.path.endsWith('/suspend'))).toMatchObject({
      path: '/api/admin/v1/sites/7/suspend',
      body: { reason: 'Bảo trì trạm' },
    });
    expect(await row.findByRole('button', { name: 'Hoạt động lại' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: 'Trạm HCM-Q2-01' })).getByRole('button', {
        name: 'Tạm ngừng',
      }),
    ).toBeInTheDocument();
  });

  it('resumes a suspended station from its row', async () => {
    const list = page([site({ status: 'suspended' })]);
    const seen = fakeCsms({
      ...BASE,
      [LIST]: list,
      'POST /api/admin/v1/sites/7/resume': {
        status: 200,
        body: { site_id: '7', status: 'active' },
      },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('button', { name: 'Hoạt động lại' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì hoàn tất');
    list.body.items[0] = site();
    await user.click(dialog.getByRole('button', { name: 'Hoạt động lại' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.path.endsWith('/resume'))?.body).toEqual({
      reason: 'Bảo trì hoàn tất',
    });
    expect(await row.findByRole('button', { name: 'Tạm ngừng' })).toBeInTheDocument();
  });

  it('shows the active-session refusal and keeps the row active', async () => {
    fakeCsms({
      ...BASE,
      'POST /api/admin/v1/sites/7/suspend': {
        status: 409,
        body: { error: 'site_has_running_session' },
      },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await user.click(row.getByRole('button', { name: 'Tạm ngừng' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì');
    await user.click(dialog.getByRole('button', { name: 'Tạm ngừng' }));
    expect(
      await dialog.findByText(/Trạm đang có phiên sạc hoặc lệnh bắt đầu sạc đang chờ/),
    ).toBeInTheDocument();
    expect(row.getByText('Hoạt động')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
