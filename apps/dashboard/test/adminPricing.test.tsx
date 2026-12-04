/** Admin > Giá & khuyến mãi (T210 b, T209 / ADR-0026) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { AdminSite, Promotion, TariffScheduleView } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const OPERATORS = 'GET /api/admin/v1/operators';
const SITES = 'GET /api/admin/v1/sites';
const TARIFFS = 'GET /api/admin/v1/operators/1/tariffs';
const PUT = 'PUT /api/admin/v1/operators/1/tariffs';
const PROMOS = 'GET /api/admin/v1/operators/1/promotions';
const POST_PROMO = 'POST /api/admin/v1/operators/1/promotions';

const VIEW: TariffScheduleView = {
  current: {
    effective_from: '2026-01-01',
    effective_to: null,
    periods: [
      { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 2800 },
      { band: 'peak', time_start: '06:00', time_end: '20:00', price_per_kwh_vnd: 5500 },
      { band: 'normal', time_start: '20:00', time_end: '24:00', price_per_kwh_vnd: 3800 },
    ],
  },
  upcoming: [],
};
// `status` / `has_operator` come with T224 (#366); `as` lets the fixture compile before and after it.
const site = (id: string, code: string, name: string) =>
  ({
    site_id: id,
    site_code: code,
    site_name: name,
    operator_id: '1',
    operator_name: 'SaiGon EV Partners',
    address: null,
    latitude: null,
    longitude: null,
    charge_points: 1,
    in_service: 1,
    awaiting_connection: 0,
    models: [],
    created_at: '2026-11-20T03:00:00.000Z',
    status: 'active',
    has_operator: true,
  }) as AdminSite;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
const promo = (id: string, over: Partial<Promotion> = {}): Promotion => ({
  id,
  promotion_code: `CODE${id}`,
  discount_type: 'percent',
  discount_value: 10,
  valid_from: day(-1),
  valid_to: day(10),
  active: true,
  ...over,
});
const PROMO_PAGE = {
  items: [
    promo('1'),
    promo('2', { valid_from: day(30), valid_to: day(40), active: false }),
    promo('3', { valid_from: day(-90), valid_to: day(-60), active: false }),
  ],
  total: 3,
  page: 1,
  page_size: 100,
};
const BASE = {
  [OPERATORS]: {
    status: 200,
    body: {
      items: [
        { id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV Partners', status: 'active' },
      ],
      total: 1,
      page: 1,
      page_size: 100,
    },
  },
  [SITES]: {
    status: 200,
    body: {
      items: [site('7', 'HCM-Q1-01', 'Trạm Quận 1'), site('8', 'HCM-TD-01', 'Trạm Thủ Đức')],
    },
  },
  [TARIFFS]: { status: 200, body: VIEW },
  [PUT]: { status: 200, body: VIEW },
  [PROMOS]: { status: 200, body: PROMO_PAGE },
};
const rowNames = () =>
  screen
    .queryAllByRole('row')
    .map((r) => r.getAttribute('aria-label'))
    .filter((n) => n?.startsWith('Khuyến mãi '));

/** "Lập biểu giá mới" → change the last price → confirm; returns the PUT. */
async function applyNewTariff(user: ReturnType<typeof renderApp>['user'], title: string) {
  await user.click(await screen.findByRole('button', { name: 'Lập biểu giá mới' }));
  const dialog = within(await screen.findByRole('dialog', { name: title }));
  const price3 = dialog.getByLabelText('Giá khung 3 (₫/kWh)');
  await user.clear(price3);
  await user.type(price3, '4000');
  await user.click(dialog.getByRole('button', { name: 'Tiếp tục' }));
  await user.click(dialog.getByRole('button', { name: 'Áp dụng' }));
  return screen.findByText(/Đã lập biểu giá mới, áp dụng từ/);
}

describe('Admin > Giá & khuyến mãi', () => {
  it('menu link; edits the company default tariff through the Admin route', async () => {
    const seen = fakeCsms(BASE);
    const { user } = renderApp('/admin/pricing', session(ADMIN));
    expect(await screen.findByRole('link', { name: 'Giá & khuyến mãi' })).toHaveAttribute(
      'href',
      '/admin/pricing',
    );
    expect(await screen.findByRole('region', { name: 'Đang áp dụng' })).toBeVisible();
    expect(seen).toContainEqual(
      expect.objectContaining({
        method: 'GET',
        path: '/api/admin/v1/operators/1/tariffs',
        search: '',
      }),
    );
    expect(await applyNewTariff(user, 'Lập biểu giá mới · Mặc định công ty')).toHaveTextContent(
      'Mặc định công ty: Đã lập biểu giá mới',
    );
    const put = seen.find((r) => r.method === 'PUT')!;
    expect(put.path).toBe('/api/admin/v1/operators/1/tariffs');
    expect(put.search).toBe('');
    expect((put.body as any).periods.at(-1)).toEqual({
      band: 'normal',
      time_start: '20:00',
      time_end: '24:00',
      price_per_kwh_vnd: 4000,
    });
    expect(seen.some((r) => r.path.startsWith('/api/operator/'))).toBe(false);
  });

  it('picks a site in the searchable select and writes that site tariff', async () => {
    const seen = fakeCsms({
      ...BASE,
      [TARIFFS]: { status: 200, body: { ...VIEW, source: 'operator' } },
    });
    const { user } = renderApp('/admin/pricing', session(ADMIN));
    const scope = await screen.findByRole('combobox', { name: 'Phạm vi biểu giá' });
    expect(scope).toHaveValue('Mặc định công ty');
    await user.click(scope);
    await user.clear(scope);
    await user.type(scope, 'thu duc');
    await user.click(await screen.findByRole('option', { name: /HCM-TD-01 · Trạm Thủ Đức/ }));
    expect(await screen.findByRole('region', { name: 'Đang dùng biểu giá chung' })).toBeVisible();
    expect(screen.getByText(/Trạm chưa có biểu giá riêng/)).toBeVisible();
    expect(seen).toContainEqual(
      expect.objectContaining({ path: '/api/admin/v1/operators/1/tariffs', search: '?site_id=8' }),
    );
    await applyNewTariff(user, 'Lập biểu giá mới · HCM-TD-01 · Trạm Thủ Đức');
    const put = seen.find((r) => r.method === 'PUT')!;
    expect(put.path).toBe('/api/admin/v1/operators/1/tariffs');
    expect(put.search).toBe('?site_id=8');
  });

  it('creates a promotion', async () => {
    const seen = fakeCsms({ ...BASE, [POST_PROMO]: { status: 201, body: promo('9') } });
    const { user } = renderApp('/admin/pricing?tab=promotions', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạo khuyến mãi' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo khuyến mãi' }));
    await user.type(dialog.getByLabelText('Mã khuyến mãi'), 'tet2027');
    await user.selectOptions(dialog.getByLabelText('Loại giảm giá'), 'fixed_vnd');
    await user.type(dialog.getByLabelText('Giá trị (₫)'), '20000');
    await user.type(dialog.getByLabelText('Bắt đầu'), '2027-01-20T00:00');
    await user.type(dialog.getByLabelText('Kết thúc'), '2027-02-10T00:00');
    await user.click(dialog.getByRole('button', { name: 'Tạo' }));
    expect(await screen.findByText('Đã tạo khuyến mãi TET2027')).toBeVisible();
    const post = seen.find((r) => r.method === 'POST')!;
    expect(post.path).toBe('/api/admin/v1/operators/1/promotions');
    expect(post.body).toEqual({
      promotion_code: 'TET2027',
      discount_type: 'fixed_vnd',
      discount_value: 20000,
      valid_from: new Date('2027-01-20T00:00').toISOString(),
      valid_to: new Date('2027-02-10T00:00').toISOString(),
    });
  });

  it('edits a promotion (code locked); an ended one has no write buttons', async () => {
    const seen = fakeCsms({
      ...BASE,
      'PATCH /api/admin/v1/operators/1/promotions/1': {
        status: 200,
        body: promo('1', { discount_value: 15 }),
      },
    });
    const { user } = renderApp('/admin/pricing?tab=promotions', session(ADMIN));
    const ended = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE3' }));
    expect(ended.queryByRole('button', { name: /Sửa|Ngừng/ })).toBeNull();
    const row = within(screen.getByRole('row', { name: 'Khuyến mãi CODE1' }));
    await user.click(row.getByRole('button', { name: 'Sửa' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Sửa khuyến mãi CODE1' }));
    expect(dialog.getByLabelText('Mã khuyến mãi')).toBeDisabled();
    const value = dialog.getByLabelText('Giá trị (%)');
    await user.clear(value);
    await user.type(value, '15');
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã cập nhật khuyến mãi CODE1')).toBeVisible();
    const patch = seen.find((r) => r.method === 'PATCH')!;
    expect(patch.path).toBe('/api/admin/v1/operators/1/promotions/1');
    expect(patch.body).toEqual(
      expect.objectContaining({ discount_type: 'percent', discount_value: 15 }),
    );
  });

  it('deactivates a promotion only after confirmation', async () => {
    const seen = fakeCsms({
      ...BASE,
      'POST /api/admin/v1/operators/1/promotions/1/deactivate': {
        status: 200,
        body: promo('1', { valid_to: day(0), active: false }),
      },
    });
    const { user } = renderApp('/admin/pricing?tab=promotions', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE1' }));
    await user.click(row.getByRole('button', { name: 'Ngừng' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Ngừng khuyến mãi CODE1?' }));
    await user.click(confirm.getByRole('button', { name: 'Huỷ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.click(row.getByRole('button', { name: 'Ngừng' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ngừng khuyến mãi' }),
    );
    expect(await screen.findByText('Đã ngừng khuyến mãi CODE1')).toBeVisible();
    const post = seen.find((r) => r.method === 'POST')!;
    expect(post.path).toBe('/api/admin/v1/operators/1/promotions/1/deactivate');
  });

  /** Query sent with the last promotion list request. */
  const lastPromoQuery = (seen: ReturnType<typeof fakeCsms>) =>
    new URLSearchParams(
      seen.filter((r) => `${r.method} ${r.path}` === PROMOS).at(-1)?.search ?? '',
    );

  it('sends code, status and validity days to the server (in the URL), then clears', async () => {
    const seen = fakeCsms(BASE);
    const { user } = renderApp('/admin/pricing?tab=promotions', session(ADMIN));
    await screen.findByRole('row', { name: 'Khuyến mãi CODE1' });
    expect(rowNames()).toEqual(['Khuyến mãi CODE1', 'Khuyến mãi CODE2', 'Khuyến mãi CODE3']);
    expect(Object.fromEntries(lastPromoQuery(seen))).toEqual({ page: '1', page_size: '10' });
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled();
    await user.type(screen.getByRole('searchbox', { name: 'Tìm mã' }), 'code2');
    await waitFor(() => expect(lastPromoQuery(seen).get('q')).toBe('code2'));
    await user.clear(screen.getByRole('searchbox', { name: 'Tìm mã' }));
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'ended');
    await waitFor(() => expect(lastPromoQuery(seen).get('state')).toBe('ended'));
    expect(lastPromoQuery(seen).has('q')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    // Back to the first query (served from cache): no filter left, all rows again.
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled();
    expect(screen.getByLabelText('Trạng thái')).toHaveValue('');
    expect(rowNames()).toHaveLength(3);
  });

  it('a day range is sent as Vietnam-time instants covering both days', async () => {
    const seen = fakeCsms(BASE);
    renderApp('/admin/pricing?tab=promotions&from=2026-12-01&to=2026-12-03', session(ADMIN));
    await screen.findByRole('row', { name: 'Khuyến mãi CODE1' });
    expect(lastPromoQuery(seen).get('from')).toBe('2026-12-01T00:00:00+07:00');
    expect(lastPromoQuery(seen).get('to')).toBe('2026-12-04T00:00:00+07:00');
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeEnabled();
  });

  it('pages on the server: page 2 of 101 promotions is reachable and filtering goes back to page 1', async () => {
    const seen = fakeCsms({
      ...BASE,
      [PROMOS]: { status: 200, body: { ...PROMO_PAGE, total: 101, page_size: 10 } },
    });
    const { user } = renderApp('/admin/pricing?tab=promotions', session(ADMIN));
    await screen.findByRole('row', { name: 'Khuyến mãi CODE1' });
    const pager = within(screen.getByRole('navigation', { name: 'Phân trang khuyến mãi' }));
    expect(pager.getByText('Trang 1 / 11')).toBeVisible();
    await user.click(pager.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(lastPromoQuery(seen).get('page')).toBe('2'));
    await user.type(screen.getByRole('searchbox', { name: 'Tìm mã' }), 'p-101');
    await waitFor(() => expect(lastPromoQuery(seen).get('q')).toBe('p-101'));
    expect(lastPromoQuery(seen).get('page')).toBe('1');
  });

  it('shows a promotion detail and says there is no application history yet', async () => {
    fakeCsms(BASE);
    const { user } = renderApp('/admin/pricing?tab=promotions', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE1' }));
    await user.click(row.getByRole('button', { name: 'Chi tiết' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Khuyến mãi CODE1' }));
    expect(sheet.getByText('Toàn công ty (mọi trạm)')).toBeVisible();
    expect(sheet.getByText(/Chưa có lịch sử áp dụng/)).toBeVisible();
  });

  it('an Operator account cannot open the Admin screen', async () => {
    fakeCsms({});
    renderApp('/admin/pricing', session(STAFF));
    await waitFor(() => expect(currentPath()).not.toBe('/admin/pricing'));
  });
});
