/**
 * T210c "Bảng giá & khuyến mãi > Biểu giá" against a fake CSMS: the menu group and old links, the
 * full-width list of named plans (filters in the query, row → plan page), create / put in use /
 * delete, the Operator's board (company default, "Dùng giá chung cho trạm"), and the price tile on
 * the station page.
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { TariffBoard, TariffPlanDetail } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const A = '/api/admin/v1/operators/1';
const PLANS = `GET ${A}/tariff-plans`;
const BOARD = `GET ${A}/tariff-plans/current`;
const OP_PLANS = 'GET /api/operator/v1/tariff-plans';
const OP_BOARD = 'GET /api/operator/v1/tariff-plans/current';

const PERIODS = [
  { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 2800 },
  { band: 'peak', time_start: '06:00', time_end: '20:00', price_per_kwh_vnd: 5500 },
  { band: 'normal', time_start: '20:00', time_end: '24:00', price_per_kwh_vnd: 3800 },
] as const;
const admin = { id: '1', full_name: 'PowerMe Admin' };
const plan = (id: string, over: Partial<TariffPlanDetail> = {}): TariffPlanDetail => ({
  id,
  name: `Giá ${id}`,
  scope: 'default',
  site_id: null,
  site_name: null,
  site_code: null,
  state: 'in_use',
  effective_from: '2026-12-01',
  effective_to: null,
  band_count: 3,
  min_price_vnd: 2800,
  max_price_vnd: 5500,
  created_by: admin,
  updated_by: admin,
  created_at: '2026-12-01T01:00:00.000Z',
  updated_at: '2026-12-01T01:00:00.000Z',
  can_edit: true,
  locked: true,
  periods: PERIODS.map((p) => ({ ...p })),
  ranges: [{ effective_from: '2026-12-01', effective_to: null }],
  ...over,
});
const IN_USE = plan('1', { name: 'Giá điện chung 2026' });
const DRAFT = plan('2', {
  name: 'Giá điện chung 2027',
  state: 'draft',
  effective_from: null,
  locked: false,
  ranges: [],
  created_by: null,
});
const SITE_PLAN = plan('3', {
  name: 'Giá trạm Q1',
  scope: 'site',
  site_id: '5',
  site_code: 'HCM-Q1',
  site_name: 'Trạm Q1',
  min_price_vnd: 3000,
  max_price_vnd: 6000,
});
const page = (items: TariffPlanDetail[]) => ({
  status: 200,
  body: { items, total: items.length, page: 1, page_size: 20 },
});
const board = (over: Partial<TariffBoard> = {}): { status: number; body: TariffBoard } => ({
  status: 200,
  body: {
    site: null,
    default: { current: IN_USE, upcoming: [DRAFT] },
    source: null,
    ...over,
  },
});
const ADMIN_BASE = {
  'GET /api/admin/v1/operators': {
    status: 200,
    body: {
      items: [{ id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV', status: 'active' }],
      total: 1,
      page: 1,
      page_size: 100,
    },
  },
  'GET /api/admin/v1/sites': { status: 200, body: { items: [] } },
  [PLANS]: page([IN_USE, DRAFT]),
  [BOARD]: board(),
  [`GET ${A}/tariff-plans/1`]: { status: 200, body: IN_USE },
  [`GET ${A}/tariff-plans/2`]: { status: 200, body: DRAFT },
};
/** Query of the last plan list request on `route`. */
const lastQuery = (seen: ReturnType<typeof fakeCsms>, route = PLANS) =>
  Object.fromEntries(
    new URLSearchParams(seen.filter((r) => `${r.method} ${r.path}` === route).at(-1)?.search),
  );
/** Opens the row's "⋯" menu and returns its item names; Escape closes it again. */
async function menuItems(user: ReturnType<typeof renderApp>['user'], name: string) {
  await user.click(screen.getByRole('button', { name: `Thao tác cho ${name}` }));
  const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return items;
}
/** Opens the row's "⋯" menu and picks `item`. */
async function pick(user: ReturnType<typeof renderApp>['user'], name: string, item: string) {
  await user.click(screen.getByRole('button', { name: `Thao tác cho ${name}` }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

describe('Bảng giá & khuyến mãi > Biểu giá (Admin)', () => {
  it('menu group with two pages; old /pricing links go to the new pages', async () => {
    fakeCsms(ADMIN_BASE);
    const { user } = renderApp('/admin/pricing', session(ADMIN));
    await waitFor(() => expect(currentPath()).toBe('/admin/tariffs'));
    expect(await screen.findByRole('link', { name: 'Biểu giá' })).toHaveAttribute(
      'href',
      '/admin/tariffs',
    );
    await user.click(screen.getByRole('link', { name: 'Khuyến mãi' }));
    expect(currentPath()).toBe('/admin/promotions');
  });

  it('?tab=promotions of the old page opens Khuyến mãi', async () => {
    fakeCsms(ADMIN_BASE);
    renderApp('/admin/pricing?tab=promotions', session(ADMIN));
    await waitFor(() => expect(currentPath()).toBe('/admin/promotions'));
  });

  it('lists plans with general fields only; the default in use is summarised on top', async () => {
    const seen = fakeCsms(ADMIN_BASE);
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Danh sách biểu giá' }));
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Tên biểu giá',
      'Phạm vi',
      'Trạng thái',
      'Hiệu lực',
      'Khung giờ',
      'Giá',
      'Người tạo',
      'Cập nhật',
      'Thao tác',
    ]);
    const used = within(table.getByRole('row', { name: 'Biểu giá Giá điện chung 2026' }));
    expect(used.getByText('Đang dùng')).toBeVisible();
    expect(used.getByText('từ 01/12/2026')).toBeVisible();
    expect(used.getByText('2.800 – 5.500 ₫/kWh')).toBeVisible();
    expect(used.getByText('PowerMe Admin')).toBeVisible();
    // Actions sit in one "⋯" menu. In use and billed: edit (name only) and copy only.
    expect(used.queryByRole('button', { name: /^(Sửa|Xoá|Nhân bản)$/ })).toBeNull();
    expect(await menuItems(user, 'Giá điện chung 2026')).toEqual(['Sửa', 'Nhân bản']);
    const draft = within(table.getByRole('row', { name: 'Biểu giá Giá điện chung 2027' }));
    expect(draft.getByText('Nháp')).toBeVisible();
    expect(draft.getByText('Không rõ')).toBeVisible();
    expect(await menuItems(user, 'Giá điện chung 2027')).toEqual([
      'Sửa',
      'Đặt làm giá chung',
      'Nhân bản',
      'Xoá',
    ]);
    // No bands in the list.
    expect(table.queryByText('Cao điểm')).toBeNull();
    const summary = within(screen.getByRole('region', { name: 'Giá chung đang dùng' }));
    expect(summary.getByRole('link', { name: 'Giá điện chung 2026' })).toHaveAttribute(
      'href',
      '/admin/tariffs/1',
    );
    // The Admin's own plans (company default) are the default view.
    expect(lastQuery(seen)).toEqual({ scope: 'default', page: '1', page_size: '20' });
  });

  it('filters run on the server from the URL; "Xóa lọc" goes back to the default view', async () => {
    const seen = fakeCsms(ADMIN_BASE);
    const { user } = renderApp(
      '/admin/tariffs?scope=site:7&state=upcoming&from=2026-12-01&to=2026-12-31&q=Q1',
      session(ADMIN),
    );
    await screen.findByRole('table', { name: 'Danh sách biểu giá' });
    expect(lastQuery(seen)).toEqual({
      scope: 'site',
      site_id: '7',
      q: 'Q1',
      state: 'upcoming',
      from: '2026-12-01',
      to: '2026-12-31',
      page: '1',
      page_size: '20',
    });
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    await waitFor(() =>
      expect(lastQuery(seen)).toEqual({ scope: 'default', page: '1', page_size: '20' }),
    );
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'draft');
    await waitFor(() => expect(lastQuery(seen).state).toBe('draft'));
  });

  it('a row opens the plan page: information, bands, times applied, why it is locked', async () => {
    fakeCsms(ADMIN_BASE);
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    await user.click(await screen.findByRole('row', { name: 'Biểu giá Giá điện chung 2026' }));
    expect(currentPath()).toBe('/admin/tariffs/1');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Giá điện chung 2026' }),
    ).toBeVisible();
    const info = within(screen.getByRole('region', { name: 'Thông tin biểu giá' }));
    expect(info.getByText('Giá chung công ty')).toBeVisible();
    // Created and last changed by the same Admin.
    expect(info.getAllByText(/PowerMe Admin ·/, { selector: 'dd' })).toHaveLength(2);
    const bands = within(screen.getByRole('table', { name: 'Khung giờ của biểu giá' }));
    expect(bands.getByText('5.500 ₫/kWh')).toBeVisible();
    expect(screen.getByRole('table', { name: 'Các lần áp dụng' })).toHaveTextContent('nay');
    expect(screen.getByText(/chỉ đổi được tên/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Xoá' })).toBeNull();
  });

  it('creates a draft (company default) with a name and its bands', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      [`POST ${A}/tariff-plans`]: { status: 201, body: { ...DRAFT, name: 'Giá Tết' } },
    });
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạo biểu giá' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá' }));
    await user.click(dialog.getByRole('button', { name: 'Lưu nháp' }));
    expect(await dialog.findByText('Nhập tên biểu giá')).toBeVisible();
    await user.type(dialog.getByLabelText('Tên biểu giá'), 'Giá Tết');
    const price = dialog.getByLabelText('Giá khung 1 (₫/kWh)');
    await user.clear(price);
    await user.type(price, '3000');
    await user.click(dialog.getByRole('button', { name: 'Lưu nháp' }));
    expect(await screen.findByText('Đã tạo biểu giá nháp "Giá Tết"')).toBeVisible();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      name: 'Giá Tết',
      site_id: null,
      periods: [
        { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 3000 },
      ],
    });
  });

  it('a name already used shows under the name field', async () => {
    fakeCsms({
      ...ADMIN_BASE,
      [`POST ${A}/tariff-plans`]: {
        status: 409,
        body: { error: 'tariff_plan_name_taken', detail: 'tariff_plan_name_taken' },
      },
    });
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạo biểu giá' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá' }));
    await user.type(dialog.getByLabelText('Tên biểu giá'), 'Giá điện chung 2026');
    await user.click(dialog.getByRole('button', { name: 'Lưu nháp' }));
    expect(await dialog.findByText('Tên biểu giá đã được dùng trong phạm vi này')).toBeVisible();
  });

  it('"Đặt làm giá chung" asks for a start date (tomorrow by default), then applies', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      [`POST ${A}/tariff-plans/2/activate`]: {
        status: 200,
        body: { ...DRAFT, state: 'upcoming', effective_from: tomorrow() },
      },
    });
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    await screen.findByRole('row', { name: 'Biểu giá Giá điện chung 2027' });
    await pick(user, 'Giá điện chung 2027', 'Đặt làm giá chung');
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Đặt làm giá chung: Giá điện chung 2027' }),
    );
    expect(dialog.getByLabelText('Áp dụng từ ngày')).toHaveValue(tomorrow());
    await user.click(dialog.getByRole('button', { name: 'Áp dụng' }));
    expect(await screen.findByText(/áp dụng từ 00:00 ngày/)).toBeVisible();
    const post = seen.find((r) => r.method === 'POST')!;
    expect(post.path).toBe(`${A}/tariff-plans/2/activate`);
    expect(post.body).toEqual({ effective_from: tomorrow() });
  });

  it('deletes a draft only after confirmation', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      // The CSMS answers 204 with no body; the fake can only send a body, so 200 + null.
      [`DELETE ${A}/tariff-plans/2`]: { status: 200, body: null },
    });
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    await screen.findByRole('row', { name: 'Biểu giá Giá điện chung 2027' });
    await pick(user, 'Giá điện chung 2027', 'Xoá');
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Xoá biểu giá "Giá điện chung 2027"?' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Xoá biểu giá' }));
    expect(await screen.findByText('Đã xoá biểu giá "Giá điện chung 2027"')).toBeVisible();
    expect(seen.some((r) => r.method === 'DELETE' && r.path === `${A}/tariff-plans/2`)).toBe(true);
  });
});

describe('Bảng giá & khuyến mãi > Biểu giá (Operator)', () => {
  const OP_BASE = {
    [OP_PLANS]: page([SITE_PLAN, { ...IN_USE, can_edit: false }]),
    [OP_BOARD]: board({
      site: { current: SITE_PLAN, upcoming: [] },
      source: 'site',
    }),
  };

  it('same table; the company default is read-only but can be copied', async () => {
    const seen = fakeCsms(OP_BASE);
    const { user } = renderApp('/operator/tariffs', session(STAFF));
    const table = within(await screen.findByRole('table', { name: 'Danh sách biểu giá' }));
    const own = within(table.getByRole('row', { name: 'Biểu giá Giá trạm Q1' }));
    expect(own.getByText('HCM-Q1 · Trạm Q1')).toBeVisible();
    expect(await menuItems(user, 'Giá trạm Q1')).toEqual(['Sửa', 'Nhân bản']);
    const def = within(table.getByRole('row', { name: 'Biểu giá Giá điện chung 2026' }));
    expect(def.getByText('Giá chung công ty')).toBeVisible();
    expect(await menuItems(user, 'Giá điện chung 2026')).toEqual(['Nhân bản']);
    expect(lastQuery(seen, OP_PLANS)).toEqual({ page: '1', page_size: '20' });
  });

  it('board: the site price, the company default with its bands, and going back to it', async () => {
    const seen = fakeCsms({
      ...OP_BASE,
      'POST /api/operator/v1/tariff-plans/use-default': { status: 200, body: board().body },
    });
    const { user } = renderApp('/operator/tariffs', session(STAFF));
    const site = within(await screen.findByRole('region', { name: 'Giá đang áp dụng tại trạm' }));
    expect(site.getByRole('link', { name: 'Giá trạm Q1' })).toHaveAttribute(
      'href',
      '/operator/tariffs/3',
    );
    const def = within(screen.getByRole('region', { name: 'Giá chung của công ty' }));
    expect(def.getByRole('link', { name: 'Giá điện chung 2026' })).toBeVisible();
    expect(def.getByRole('table', { name: 'Khung giờ giá chung' })).toHaveTextContent('Cao điểm');
    await user.click(site.getByRole('button', { name: 'Dùng giá chung cho trạm' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Dùng giá chung cho HCM-Q1 · Trạm Q1?' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Dùng giá chung' }));
    expect(await screen.findByText(/dùng giá chung từ 00:00 ngày/)).toBeVisible();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      effective_from: tomorrow(),
      site_id: '5',
    });
  });

  it('a site still on the default says so and has nothing to go back from', async () => {
    fakeCsms({
      ...OP_BASE,
      [OP_BOARD]: board({ site: { current: null, upcoming: [] }, source: 'operator' }),
    });
    renderApp('/operator/tariffs', session(STAFF));
    const site = within(await screen.findByRole('region', { name: 'Giá đang áp dụng tại trạm' }));
    expect(site.getByText(/đang dùng giá chung/)).toBeVisible();
    expect(site.queryByRole('button', { name: 'Dùng giá chung cho trạm' })).toBeNull();
  });

  it('creates its site plan without a scope choice (the server uses its own site)', async () => {
    const seen = fakeCsms({
      ...OP_BASE,
      'POST /api/operator/v1/tariff-plans': { status: 201, body: SITE_PLAN },
    });
    const { user } = renderApp('/operator/tariffs', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Tạo biểu giá' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá' }));
    expect(dialog.queryByLabelText('Phạm vi')).toBeNull();
    expect(dialog.getByText('Giá riêng · HCM-Q1 · Trạm Q1')).toBeVisible();
    await user.type(dialog.getByLabelText('Tên biểu giá'), 'Giá trạm Q1');
    await user.click(dialog.getByRole('button', { name: 'Lưu nháp' }));
    await screen.findByText(/Đã tạo biểu giá nháp/);
    expect(seen.find((r) => r.method === 'POST')!.body).not.toHaveProperty('site_id');
  });

  it('the station page shows the price in force and the running promotions', async () => {
    fakeCsms({
      [OP_BOARD]: board({ site: { current: null, upcoming: [] }, source: 'operator' }),
      'GET /api/operator/v1/promotions': {
        status: 200,
        body: {
          items: [
            {
              id: '9',
              promotion_code: 'TET2027',
              discount_type: 'percent',
              discount_value: 10,
              valid_from: new Date(Date.now() - 86_400_000).toISOString(),
              valid_to: new Date(Date.now() + 86_400_000).toISOString(),
              active: true,
            },
          ],
          total: 1,
          page: 1,
          page_size: 5,
        },
      },
      'GET /api/operator/v1/sites': {
        status: 200,
        body: {
          items: [
            {
              id: '5',
              site_code: 'HCM-Q1',
              site_name: 'Trạm Q1',
              address: null,
              latitude: null,
              longitude: null,
            },
          ],
          total: 1,
          page: 1,
          page_size: 100,
        },
      },
      'GET /api/operator/v1/charge-points': {
        status: 200,
        body: { items: [], total: 0, page: 1, page_size: 100 },
      },
    });
    renderApp('/operator/stations/5', session(STAFF));
    const tile = within(await screen.findByRole('region', { name: 'Giá và khuyến mãi của trạm' }));
    expect(await tile.findByRole('link', { name: 'Giá điện chung 2026' })).toHaveAttribute(
      'href',
      '/operator/tariffs/1',
    );
    expect(tile.getByText('Giá chung công ty')).toBeVisible();
    expect(tile.getByRole('table', { name: 'Khung giờ giá của trạm' })).toBeVisible();
    expect(await tile.findByRole('link', { name: 'TET2027' })).toHaveAttribute(
      'href',
      '/operator/promotions?q=TET2027&promo=9',
    );
    expect(tile.getByRole('link', { name: 'Xem tất cả khuyến mãi' })).toHaveAttribute(
      'href',
      '/operator/promotions',
    );
  });
});
