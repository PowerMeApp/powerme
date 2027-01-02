/** "Trạm & trụ" (admin, QA-25) against a fake CSMS. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { UserEvent } from '@testing-library/user-event';
import type { AdminSite, ProvisionSiteResult, UserAccount } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session } from './render';

/** T246 follow-up: row actions sit in the "…" menu ("Thao tác"). */
async function rowAction(user: UserEvent, row: ReturnType<typeof within>, name: string) {
  await user.click(row.getByRole('button', { name: /^Thao tác cho trạm/ }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

const LIST = 'GET /api/admin/v1/sites';
const POST = 'POST /api/admin/v1/sites';
const MODELS = 'GET /api/admin/v1/charge-point-models';
const OPERATORS = 'GET /api/admin/v1/operators';
const USERS = 'GET /api/admin/v1/users';
const POST_USER = 'POST /api/admin/v1/users';

/** T246: an operator_staff account; `sites` = every station it runs (T270). */
const account = (over: Partial<UserAccount> = {}): UserAccount => ({
  id: '21',
  email: 'q1@powerme.vn',
  full_name: 'Nguyễn Văn Q',
  phone_number: null,
  role: 'operator_staff',
  account_status: 'active',
  operator: { id: '1', legal_name: 'SaiGon EV Partners' },
  site_id: '7',
  site_code: 'HCM-Q1-01',
  sites: [{ site_id: '7', site_code: 'HCM-Q1-01', site_name: 'Trạm Quận 1' }],
  created_at: '2026-12-01T03:00:00.000Z',
  ...over,
});
const FREE = account({
  id: '22',
  email: 'free@powerme.vn',
  site_id: null,
  site_code: null,
  sites: [],
});
/** T246: the station's account as the site list and station page get it. */
const RUNS = { operator_user: { id: '21', full_name: 'Nguyễn Văn Q', email: 'q1@powerme.vn' } };
const PUT_7 = 'PUT /api/admin/v1/sites/7/operator';
const PUT_8 = 'PUT /api/admin/v1/sites/8/operator';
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
  seen.filter((r) => r.method === 'POST' || r.method === 'PATCH' || r.method === 'PUT');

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
  it('lists sites with their number of charge points; no Model column', async () => {
    fakeCsms(BASE);
    renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    expect(row.getByText('Trạm Quận 1')).toBeInTheDocument();
    expect(row.queryByText('SaiGon EV Partners')).toBeNull();
    expect(row.getByText('1 Lê Lợi, Quận 1')).toBeInTheDocument();
    // "Số trụ" is the total only.
    expect(row.getByRole('cell', { name: '3' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^Số trụ/ })).toHaveTextContent(/^Số trụ$/);
    // T246: the models are on the station page only.
    expect(screen.queryByRole('columnheader', { name: 'Model' })).toBeNull();
    expect(row.queryByText('2× RHDC120K-D1, 1× RHDC60K-YJ-EU')).toBeNull();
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
    await user.selectOptions(screen.getByLabelText('Nhân viên phụ trách'), 'false');
    await waitFor(() =>
      expect(lastSearch()).toBe(
        '?q=thu+duc&status=suspended&has_operator=false&page=1&page_size=10',
      ),
    );
    // "Xóa lọc": back to the unfiltered first page (served from the cache of the first request).
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    expect(screen.getByRole('searchbox', { name: 'Tìm trạm' })).toHaveValue('');
    expect(screen.getByLabelText('Trạng thái')).toHaveValue('');
    expect(screen.getByLabelText('Nhân viên phụ trách')).toHaveValue('');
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

  describe('map picker: draggable pin, address suggestions, pasted coordinates', () => {
    const zoomOf = (map: HTMLElement) =>
      Number(/\/api\/dm\/(\d+)\//.exec(map.querySelector('img')!.getAttribute('src')!)![1]);
    const lat = (d: Scope) => d.getByLabelText('Vĩ độ (tuỳ chọn)');
    const lng = (d: Scope) => d.getByLabelText('Kinh độ (tuỳ chọn)');
    beforeEach(() => vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key'));
    afterEach(() => vi.unstubAllEnvs());

    it('the pin can be dragged and moved with Shift + arrows; the fields follow', async () => {
      fakeCsms(BASE);
      const { user, dialog } = await openCreate();
      const map = await dialog.findByRole('application', { name: /Bản đồ chọn vị trí trạm/ });
      map.focus();
      await user.keyboard('{Enter}');
      expect(lng(dialog)).toHaveValue('106.7');
      await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
      expect(Number((lng(dialog) as HTMLInputElement).value)).toBeGreaterThan(106.7);
      expect(lat(dialog)).toHaveValue('10.78');
      const before = Number((lng(dialog) as HTMLInputElement).value);
      const pin = map.querySelector('.site-picker-pin')!;
      fireEvent.pointerDown(pin, { clientX: 310, clientY: 160, pointerId: 1 });
      fireEvent.pointerMove(map, { clientX: 360, clientY: 120, pointerId: 1 });
      fireEvent.pointerUp(map, { clientX: 360, clientY: 120, pointerId: 1 });
      expect(Number((lng(dialog) as HTMLInputElement).value)).toBeGreaterThan(before);
      expect(Number((lat(dialog) as HTMLInputElement).value)).toBeGreaterThan(10.78);
    });

    it('a picked "Địa chỉ" suggestion (vm:ADDRESS id) fills the coordinates; the map zooms to the pin', async () => {
      const seen = fakeCsms({
        ...BASE,
        'GET /api/admin/v1/places/autocomplete': {
          status: 200,
          body: {
            items: [
              {
                ref_id: 'vm:ADDRESS:MM03541B',
                display: 'Chợ Bến Thành, Phường Bến Thành, Thành phố Hồ Chí Minh',
                name: 'Chợ Bến Thành',
                address: 'Phường Bến Thành, Thành phố Hồ Chí Minh',
              },
            ],
          },
        },
        'GET /api/admin/v1/places/resolve': {
          status: 200,
          body: {
            ref_id: 'vm:ADDRESS:MM03541B',
            display: 'Chợ Bến Thành, Phường Bến Thành, Thành phố Hồ Chí Minh',
            name: 'Chợ Bến Thành',
            address: 'Phường Bến Thành, Thành phố Hồ Chí Minh',
            latitude: 10.7725168,
            longitude: 106.6980208,
          },
        },
      });
      const { user, dialog } = await openCreate();
      const map = await dialog.findByRole('application', { name: /Bản đồ chọn vị trí trạm/ });
      expect(zoomOf(map)).toBe(12);
      expect(map.querySelector('.site-picker-pin')).toBeNull();
      await user.type(dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' }), 'ben thanh');
      await user.click(await screen.findByRole('option', { name: /^Chợ Bến Thành/ }));
      await waitFor(() => expect(lat(dialog)).toHaveValue('10.772517'));
      expect(lng(dialog)).toHaveValue('106.698021');
      expect(seen.find((r) => r.path === '/api/admin/v1/places/resolve')!.search).toBe(
        '?ref_id=vm%3AADDRESS%3AMM03541B',
      );
      // The view moves to the pin at street level: the pin is in the middle of the map.
      expect(zoomOf(map)).toBe(16);
      const pin = map.querySelector<HTMLElement>('.site-picker-pin')!;
      expect(parseFloat(pin.style.left)).toBeCloseTo(300, 0);
      expect(parseFloat(pin.style.top)).toBeCloseTo(160, 0);
      expect(dialog.queryByRole('combobox', { name: 'Tìm vị trí trên bản đồ' })).toBeNull();
    });

    it('pasted "lat, lng" fills both coordinates; extra decimals are rounded on leaving', async () => {
      fakeCsms(BASE);
      const { user, dialog } = await openCreate();
      const address = dialog.getByRole('combobox', { name: 'Địa chỉ (tuỳ chọn)' });
      await user.click(address);
      await user.paste('10.7768889, 106.7008061');
      expect(lat(dialog)).toHaveValue('10.776889');
      expect(lng(dialog)).toHaveValue('106.700806');
      expect(address).toHaveValue('');
      await user.clear(lat(dialog));
      await user.paste('21.028511 105.804817');
      expect(lat(dialog)).toHaveValue('21.028511');
      expect(lng(dialog)).toHaveValue('105.804817');
      await user.clear(lng(dialog));
      await user.type(lng(dialog), '108.20221234');
      await user.tab();
      expect(lng(dialog)).toHaveValue('108.202212');
    });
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
    // T210: the site's Operator account, "Tạo tài khoản mới" by default .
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
      site_id: '8',
      email: 'td3@pm.vn',
      full_name: 'Tú',
      initial_password: 'matkhau-tram-1',
    });
    expect(result.getByText('td3@pm.vn')).toBeInTheDocument();
    expect(
      result.getByText(/Đã gửi email kèm họ tên, vai trò và mật khẩu ban đầu/),
    ).toBeInTheDocument();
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

  it('"Chưa gán nhân viên": only the site is created, then the station page opens', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([FREE]),
      [POST]: { status: 201, body: { ...CREATED, charge_points: [] } },
      'GET /api/admin/v1/sites/8': { status: 200, body: CREATED.site },
    });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await user.click(dialog.getByLabelText('Chưa gán nhân viên'));
    expect(dialog.queryByLabelText('Email')).toBeNull();
    expect(dialog.getByText(/Gán sau ở trang trạm hoặc danh sách Trạm sạc/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const result = within(await screen.findByRole('dialog', { name: 'Đã tạo trạm HCM-TD-03' }));
    expect(result.queryByText(/Nhân viên phụ trách/)).toBeNull();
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
  it('T246 create with an existing account: any active account of the company, then PUT operator', async () => {
    const locked = account({ id: '23', email: 'locked@powerme.vn', account_status: 'suspended' });
    const other = account({
      id: '24',
      email: 'other@pm.vn',
      operator: { id: '2', legal_name: 'Đơn vị đã ngưng' },
    });
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([account(), FREE, locked, other]),
      [POST]: { status: 201, body: { ...CREATED, charge_points: [] } },
      [PUT_8]: { status: 200, body: { site_id: '8', operator_user_id: '21' } },
    });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await user.click(await dialog.findByLabelText('Chọn tài khoản có sẵn'));
    // Searchable: active accounts of the company, with or without stations (T270: many each).
    await user.click(dialog.getByRole('combobox', { name: 'Tài khoản có sẵn' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([
      'q1@powerme.vnNguyễn Văn Q · 1 trạm',
      'free@powerme.vnNguyễn Văn Q · 0 trạm',
    ]);
    await user.click(await screen.findByRole('option', { name: /^q1@powerme.vn/ }));
    expect(dialog.getByText('Tài khoản vẫn giữ các trạm đang phụ trách.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const result = within(await screen.findByRole('dialog', { name: 'Đã tạo trạm HCM-TD-03' }));
    expect(result.getByText('q1@powerme.vn')).toBeInTheDocument();
    expect(writes(seen).map((r) => [r.method, r.path, r.body])).toEqual([
      ['POST', '/api/admin/v1/sites', expect.anything()],
      ['PUT', '/api/admin/v1/sites/8/operator', { operator_user_id: '21' }],
    ]);
  });

  it('T246 a station taken meanwhile (409 site_has_operator): the site stays, with a warning', async () => {
    fakeCsms({
      ...BASE,
      [USERS]: users([FREE]),
      [POST]: { status: 201, body: { ...CREATED, charge_points: [] } },
      [PUT_8]: { status: 409, body: { error: 'site_has_operator', detail: 'taken' } },
    });
    const { user, dialog } = await openCreate();
    await fillSite(user, dialog);
    await user.click(await dialog.findByLabelText('Chọn tài khoản có sẵn'));
    await pick(user, dialog, 'Tài khoản có sẵn', 'free', 'free@powerme.vn');
    await user.click(dialog.getByRole('button', { name: 'Tạo trạm' }));
    const result = within(await screen.findByRole('dialog', { name: 'Đã tạo trạm HCM-TD-03' }));
    expect(
      result.getByText(/chưa gán được nhân viên vận hành: Trạm này đã có nhân viên phụ trách\./),
    ).toBeInTheDocument();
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
    expect(dialog.getByText('Ít nhất 10 ký tự')).toBeInTheDocument();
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
        /Trạm đã tạo nhưng chưa gán được nhân viên vận hành: Email đã được dùng cho tài khoản khác\. Gán lại ở trang trạm/,
      ),
    ).toBeInTheDocument();
  });

  it('the list shows the Operator account of each site, or "Chưa có"', async () => {
    fakeCsms({
      ...BASE,
      [LIST]: page([
        site(RUNS),
        site({ site_id: '8', site_code: 'HCM-TD-03', has_operator: false, operator_user: null }),
      ]),
    });
    renderApp('/admin/sites', session(ADMIN));
    const q1 = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    expect(q1.getByText('q1@powerme.vn')).toBeInTheDocument();
    expect(q1.getByRole('link', { name: 'Nguyễn Văn Q' })).toHaveAttribute(
      'href',
      '/admin/staff/21',
    );
    const td = within(screen.getByRole('row', { name: 'Trạm HCM-TD-03' }));
    expect(td.getByText('Chưa có')).toBeInTheDocument();
  });

  it('list "…" menu: every station action in one place ("Lịch sử gán" is on the station page)', async () => {
    fakeCsms({ ...BASE, [LIST]: page([site(RUNS)]) });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    expect(row.queryByRole('button', { name: 'Sửa' })).toBeNull();
    await user.click(row.getByRole('button', { name: 'Thao tác cho trạm HCM-Q1-01' }));
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
    expect(items).toEqual(['Sửa', 'Thêm trụ', 'Đổi nhân viên', 'Bỏ gán nhân viên', 'Tạm ngừng']);
    expect(screen.queryByRole('link', { name: 'Gán trạm' })).toBeNull();
  });

  it('list: "Gán nhân viên" finds the account by typing its name, then PUT operator', async () => {
    const seen = fakeCsms({
      ...BASE,
      [LIST]: page([site({ site_id: '8', site_code: 'HCM-TD-03', operator_user: null })]),
      [USERS]: users([
        account(),
        FREE,
        account({ id: '23', email: 'x@pm.vn', full_name: 'Khoá', account_status: 'suspended' }),
      ]),
      [PUT_8]: { status: 200, body: { site_id: '8', operator_user_id: '22' } },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-TD-03' }));
    await rowAction(user, row, 'Gán nhân viên');
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Gán nhân viên vận hành cho HCM-TD-03' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Gán nhân viên' }));
    expect(await dialog.findByText('Chọn tài khoản')).toBeInTheDocument();
    const input = dialog.getByRole('combobox', { name: 'Tài khoản nhân viên vận hành' });
    await user.type(input, 'khoa');
    expect(
      await screen.findByText(/Không có tài khoản nhân viên vận hành đang hoạt động nào khớp/),
    ).toBeInTheDocument();
    await pick(user, dialog, 'Tài khoản nhân viên vận hành', 'nguyen', 'Nguyễn Văn Q');
    await user.click(dialog.getByRole('button', { name: 'Gán nhân viên' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen).map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/sites/8/operator', { operator_user_id: '21' }],
    ]);
  });

  it('list: "Đổi nhân viên" unassigns, then assigns; a 409 shows the T246 text', async () => {
    let puts = 0;
    const seen = fakeCsms({
      ...BASE,
      [LIST]: page([site(RUNS)]),
      [USERS]: users([account(), FREE]),
      // First PUT (unassign) succeeds, the second (assign) loses a race: 409.
      [PUT_7]: () =>
        ++puts === 1
          ? { status: 200, body: { site_id: '7', operator_user_id: null } }
          : { status: 409, body: { error: 'site_has_operator', detail: 'taken' } },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await rowAction(user, row, 'Đổi nhân viên');
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Đổi nhân viên phụ trách HCM-Q1-01' }),
    );
    await pick(user, dialog, 'Tài khoản nhân viên vận hành', 'free', 'Nguyễn Văn Q');
    await user.click(dialog.getByRole('button', { name: 'Đổi nhân viên' }));
    // Two PUTs in a row: allow more than the default second under a loaded full run.
    expect(
      await dialog.findByText(/Trạm này đã có nhân viên phụ trách/, undefined, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(writes(seen).map((r) => r.body)).toEqual([
      { operator_user_id: null },
      { operator_user_id: '22' },
    ]);
  });

  it('station page header: every action of the list "…" menu', async () => {
    fakeCsms({ ...BASE, 'GET /api/admin/v1/sites/7': { status: 200, body: site(RUNS) } });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    await screen.findByRole('heading', { level: 1, name: 'Trạm Quận 1' });
    for (const name of ['Sửa', 'Đổi nhân viên', 'Bỏ gán nhân viên', 'Tạm ngừng', 'Thêm trụ'])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Lịch sử gán|Thao tác khác/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sửa' }));
    expect(await screen.findByRole('dialog', { name: 'Sửa trạm HCM-Q1-01' })).toBeInTheDocument();
  });

  it('list: "Bỏ gán nhân viên" asks, then PUT null', async () => {
    const seen = fakeCsms({
      ...BASE,
      [LIST]: page([site(RUNS)]),
      [PUT_7]: { status: 200, body: { site_id: '7', operator_user_id: null } },
    });
    const { user } = renderApp('/admin/sites', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Trạm HCM-Q1-01' }));
    await rowAction(user, row, 'Bỏ gán nhân viên');
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Bỏ gán nhân viên khỏi HCM-Q1-01?' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Bỏ gán' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen).map((r) => r.body)).toEqual([{ operator_user_id: null }]);
  });

  it('station page without an account: "Gán nhân viên" creates one for the site', async () => {
    const seen = fakeCsms({
      ...BASE,
      [USERS]: users([FREE]),
      [POST_USER]: { status: 201, body: account({ email: 'td3@pm.vn' }) },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(await info.findByText('Chưa có')).toBeInTheDocument();
    // T246: the actions are in the header, not in "Thông tin".
    expect(info.queryByRole('button')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Gán nhân viên' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Gán nhân viên vận hành cho HCM-Q1-01' }),
    );
    await fillNewAccount(user, dialog);
    await user.click(dialog.getByRole('button', { name: 'Gán nhân viên' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen)).toEqual([
      expect.objectContaining({
        path: '/api/admin/v1/users',
        body: expect.objectContaining({ site_id: '7', operator_id: '1' }),
      }),
    ]);
  });

  it('station page: "Đổi nhân viên" unassigns the old account, then assigns the new one', async () => {
    const seen = fakeCsms({
      ...BASE,
      'GET /api/admin/v1/sites/7': { status: 200, body: site(RUNS) },
      [USERS]: users([account(), FREE]),
      [PUT_7]: { status: 200, body: { site_id: '7', operator_user_id: null } },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(await info.findByText(/1 trạm/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Đổi nhân viên' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Đổi nhân viên phụ trách HCM-Q1-01' }),
    );
    expect(
      dialog.getByText(/Tài khoản cũ thôi phụ trách trạm này, vẫn giữ các trạm khác/),
    ).toBeInTheDocument();
    await pick(user, dialog, 'Tài khoản có sẵn', 'free', 'free@powerme.vn');
    await user.click(dialog.getByRole('button', { name: 'Đổi nhân viên' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen).map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/sites/7/operator', { operator_user_id: null }],
      ['/api/admin/v1/sites/7/operator', { operator_user_id: '22' }],
    ]);
  });

  it('station page: the "Lịch sử gán" tab lists the events; "Bỏ gán nhân viên" takes the account off', async () => {
    const seen = fakeCsms({
      ...BASE,
      'GET /api/admin/v1/sites/7': { status: 200, body: site(RUNS) },
      [USERS]: users([account()]),
      [PUT_7]: { status: 200, body: { site_id: '7', operator_user_id: null } },
      'GET /api/admin/v1/sites/7/assignment-events': {
        status: 200,
        body: {
          items: [
            {
              id: '2',
              site_id: '7',
              operator_user_id: '21',
              operator_name: 'Nguyễn Văn Q',
              operator_email: 'q1@powerme.vn',
              actor_id: '1',
              actor_name: 'Admin Demo',
              action: 'assign',
              created_at: '2026-12-20T03:00:00.000Z',
            },
          ],
        },
      },
    });
    const { user } = renderApp('/admin/sites/7', session(ADMIN));
    await screen.findByRole('heading', { level: 1, name: 'Trạm Quận 1' });
    await user.click(screen.getByRole('tab', { name: 'Lịch sử gán' }));
    const panel = within(await screen.findByRole('tabpanel'));
    const table = within(await panel.findByRole('table', { name: 'Lịch sử gán trạm' }));
    const row = within(table.getByRole('row', { name: /Admin Demo/ }));
    expect(row.getByText('Gán')).toBeInTheDocument();
    expect(row.getByRole('link', { name: 'Nguyễn Văn Q' })).toHaveAttribute(
      'href',
      '/admin/staff/21',
    );
    await user.click(screen.getByRole('button', { name: 'Bỏ gán nhân viên' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Bỏ gán nhân viên khỏi HCM-Q1-01?' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Bỏ gán' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(seen).map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/sites/7/operator', { operator_user_id: null }],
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
    await rowAction(user, row, 'Thêm trụ');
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
    await rowAction(user, row, 'Sửa');
    const dialog = within(await screen.findByRole('dialog', { name: 'Sửa trạm HCM-Q1-01' }));
    return { user, dialog };
  }

  it('edit: the map shows at once (no "Chọn trên bản đồ" button), with the station\'s pin', async () => {
    vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key');
    try {
      fakeCsms({
        ...BASE,
        [LIST]: page([site({ latitude: 10.7725, longitude: 106.698 })]),
      });
      const { dialog } = await openEdit();
      expect(dialog.queryByRole('button', { name: 'Chọn trên bản đồ' })).toBeNull();
      const map = await dialog.findByRole('application', { name: /Bản đồ chọn vị trí trạm/ });
      expect(map.querySelector('.site-picker-pin')).not.toBeNull();
      expect(map.querySelector('img')?.getAttribute('src')).toMatch(/\/api\/dm\/16\//);
    } finally {
      vi.unstubAllEnvs();
    }
  });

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
    await rowAction(user, row, 'Tạm ngừng');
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
    await rowAction(user, row, 'Tạm ngừng');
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
    expect(await row.findByText('Tạm ngừng')).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: 'Trạm HCM-Q2-01' })).getByText('Hoạt động'),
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
    await rowAction(user, row, 'Hoạt động lại');
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText(/Lý do/), 'Bảo trì hoàn tất');
    list.body.items[0] = site();
    await user.click(dialog.getByRole('button', { name: 'Hoạt động lại' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seen.find((r) => r.path.endsWith('/resume'))?.body).toEqual({
      reason: 'Bảo trì hoàn tất',
    });
    expect(await row.findByText('Hoạt động')).toBeInTheDocument();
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
    await rowAction(user, row, 'Tạm ngừng');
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
