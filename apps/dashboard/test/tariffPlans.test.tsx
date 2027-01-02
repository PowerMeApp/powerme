/**
 * T210c "Bảng giá & khuyến mãi > Biểu giá" against a fake CSMS: the menu group and old links, the
 * full-width price history (#id link → detail page, filters in the query, no edit / delete / copy),
 * creating a price from a date (confirm; the same-day upcoming one is named as replaced), the
 * Operator's board (company default, "Dùng giá chung cho trạm"), "Xuất PDF" on the board and the
 * detail page, and the price tile on the station page.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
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
/** YYYY-MM-DD `offset` days from today (browser calendar). */
const day = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dmy = (ymd: string) => ymd.split('-').reverse().join('/');
const plan = (id: string, over: Partial<TariffPlanDetail> = {}): TariffPlanDetail => ({
  id,
  version_no: Number(id),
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
  created_at: '2026-12-01T01:00:00.000Z',
  replaced_at: null,
  replaced_by: null,
  periods: PERIODS.map((p) => ({ ...p })),
  idle_fee: { grace_min: 10, cap_vnd: 1_000_000, on_ac: true, steps: [] },
  ...over,
});
const IN_USE = plan('1');
const UPCOMING = plan('2', { state: 'upcoming', effective_from: day(1), created_by: null });
const REPLACED = plan('3', {
  state: 'replaced',
  effective_from: day(1),
  replaced_at: '2026-12-04T03:00:00.000Z',
  replaced_by: '2',
});
const SITE_PLAN = plan('4', {
  scope: 'site',
  site_id: '5',
  site_code: 'HCM-Q1',
  site_name: 'Trạm Q1',
  min_price_vnd: 3000,
  max_price_vnd: 6000,
});
/** A list / board item: no bands. */
const summary = ({ periods: _periods, ...rest }: TariffPlanDetail) => rest;
const page = (items: TariffPlanDetail[]) => ({
  status: 200,
  body: { items, total: items.length, page: 1, page_size: 20 },
});
const board = (over: Partial<TariffBoard> = {}): { status: number; body: TariffBoard } => ({
  status: 200,
  body: {
    site: null,
    default: { current: IN_USE, upcoming: [UPCOMING] },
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
  [PLANS]: page([UPCOMING, REPLACED, IN_USE]),
  [BOARD]: board(),
  [`GET ${A}/tariff-plans/1`]: { status: 200, body: IN_USE },
  [`GET ${A}/tariff-plans/3`]: { status: 200, body: REPLACED },
};
/** Query of the last plan list request on `route`. */
const lastQuery = (seen: ReturnType<typeof fakeCsms>, route = PLANS) =>
  Object.fromEntries(
    new URLSearchParams(seen.filter((r) => `${r.method} ${r.path}` === route).at(-1)?.search),
  );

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

  it('the history: #id links, general fields, no actions; the default in use on top', async () => {
    const seen = fakeCsms(ADMIN_BASE);
    renderApp('/admin/tariffs', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Danh sách biểu giá' }));
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Mã',
      'Phạm vi',
      'Trạng thái',
      'Hiệu lực',
      'Khung giờ',
      'Giá',
      'Người tạo',
      'Tạo lúc',
    ]);
    const used = within(table.getByRole('row', { name: 'Biểu giá #1' }));
    expect(used.getByRole('link', { name: '#1' })).toHaveAttribute('href', '/admin/tariffs/1');
    expect(used.getByText('Đang dùng')).toBeVisible();
    expect(used.getByText('từ 01/12/2026')).toBeVisible();
    expect(used.getByText('2.800 – 5.500 ₫/kWh')).toBeVisible();
    expect(used.getByText('PowerMe Admin')).toBeVisible();
    const replaced = within(table.getByRole('row', { name: 'Biểu giá #3' }));
    expect(replaced.getByText('Đã bị thay thế')).toBeVisible();
    expect(replaced.getByText(`từ ${dmy(day(1))} (không áp dụng)`)).toBeVisible();
    expect(
      within(table.getByRole('row', { name: 'Biểu giá #2' })).getByText('Không rõ'),
    ).toBeVisible();
    // A log: nothing to edit, delete, copy or re-apply.
    expect(table.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    const summary = within(screen.getByRole('region', { name: 'Giá chung đang dùng' }));
    expect(summary.getByRole('link', { name: '#1' })).toHaveAttribute('href', '/admin/tariffs/1');
    expect(lastQuery(seen)).toEqual({ scope: 'default', page: '1', page_size: '20' });
  });

  it('filters run on the server from the URL; "Xóa lọc" goes back to the default view', async () => {
    const seen = fakeCsms(ADMIN_BASE);
    const { user } = renderApp(
      '/admin/tariffs?scope=site:7&state=upcoming&from=2026-12-01&to=2026-12-31',
      session(ADMIN),
    );
    await screen.findByRole('table', { name: 'Danh sách biểu giá' });
    expect(lastQuery(seen)).toEqual({
      scope: 'site',
      site_id: '7',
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
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'replaced');
    await waitFor(() => expect(lastQuery(seen).state).toBe('replaced'));
  });

  it('the #id opens the detail page: information and bands, read-only', async () => {
    fakeCsms(ADMIN_BASE);
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Biểu giá #1' }));
    await user.click(row.getByRole('link', { name: '#1' }));
    expect(currentPath()).toBe('/admin/tariffs/1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Biểu giá #1' })).toBeVisible();
    const info = within(screen.getByRole('region', { name: 'Thông tin biểu giá' }));
    expect(info.getByText('Giá chung công ty')).toBeVisible();
    expect(info.getByText(/PowerMe Admin ·/)).toBeVisible();
    expect(info.getByText('từ 01/12/2026 · từ 00:00 giờ Việt Nam')).toBeVisible();
    const bands = within(screen.getByRole('table', { name: 'Khung giờ của biểu giá' }));
    expect(bands.getByText('5.500 ₫/kWh')).toBeVisible();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).not.toEqual(
      expect.arrayContaining(['Sửa', 'Xoá', 'Nhân bản']),
    );
  });

  it('a replaced price links to the one that replaced it', async () => {
    fakeCsms(ADMIN_BASE);
    renderApp('/admin/tariffs/3', session(ADMIN));
    expect(await screen.findByText(/bị thay trước ngày bắt đầu/)).toBeVisible();
    expect(screen.getByRole('link', { name: '#2' })).toHaveAttribute('href', '/admin/tariffs/2');
  });

  it('"Xuất PDF" on the detail page prints that price on its own sheet', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    fakeCsms(ADMIN_BASE);
    const { user } = renderApp('/admin/tariffs/1', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Xuất PDF' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const sheet = within(screen.getByTestId('tariff-print-sheet'));
    expect(sheet.getByRole('heading', { level: 1 })).toHaveTextContent('PowerMe — Biểu giá #1');
    expect(sheet.getByText('Cao điểm')).toBeInTheDocument();
    expect(sheet.getByText('5.500 ₫')).toBeInTheDocument();
    expect(document.title).toBe('bieu-gia-1_2026-12-01');
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(screen.queryByTestId('tariff-print-sheet')).toBeNull();
    expect(document.title).not.toBe('bieu-gia-1_2026-12-01');
    vi.unstubAllGlobals();
  });

  it('creates a company default price from a date after confirming', async () => {
    const seen = fakeCsms({
      ...ADMIN_BASE,
      [`POST ${A}/tariff-plans`]: {
        status: 201,
        body: plan('9', { state: 'upcoming', effective_from: day(2) }),
      },
    });
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạo biểu giá' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá' }));
    expect(dialog.queryByLabelText(/Tên/)).toBeNull();
    expect(dialog.getByLabelText('Áp dụng từ ngày')).toHaveValue(day(1));
    // The upcoming default #2 starts tomorrow: choosing that day says it will be replaced.
    expect(dialog.getByText(/#2 cũng bắt đầu ngày/)).toBeVisible();
    const date = dialog.getByLabelText('Áp dụng từ ngày');
    await user.clear(date);
    await user.type(date, day(2));
    expect(dialog.queryByText(/#2 cũng bắt đầu ngày/)).toBeNull();
    const price = dialog.getByLabelText('Giá khung 1 (₫/kWh)');
    await user.clear(price);
    await user.type(price, '3000');
    await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá mới?' }));
    expect(confirm.getByText(/không sửa hay xoá được/)).toBeVisible();
    await user.click(confirm.getByRole('button', { name: 'Tạo và áp dụng' }));
    expect(
      await screen.findByText(`Đã tạo #9, áp dụng từ 00:00 ngày ${dmy(day(2))}`),
    ).toBeVisible();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      effective_from: day(2),
      site_id: null,
      periods: [
        { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 3000 },
      ],
    });
  });

  it('a past date shows under the date field and sends nothing', async () => {
    const seen = fakeCsms(ADMIN_BASE);
    const { user } = renderApp('/admin/tariffs', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạo biểu giá' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá' }));
    const date = dialog.getByLabelText('Áp dụng từ ngày');
    await user.clear(date);
    await user.type(date, day(-1));
    await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
    expect(await dialog.findByText(/Chọn từ hôm nay/)).toBeVisible();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
  });
});

describe('Bảng giá & khuyến mãi > Biểu giá (Operator)', () => {
  const OP_BASE = {
    [OP_PLANS]: page([SITE_PLAN, IN_USE]),
    [OP_BOARD]: board({
      site: { current: SITE_PLAN, upcoming: [] },
      source: 'site',
    }),
  };

  it('same history table; the company default rows are listed too', async () => {
    const seen = fakeCsms(OP_BASE);
    renderApp('/operator/tariffs', session(STAFF));
    const table = within(await screen.findByRole('table', { name: 'Danh sách biểu giá' }));
    const own = within(table.getByRole('row', { name: 'Biểu giá #4' }));
    expect(own.getByText('HCM-Q1 · Trạm Q1')).toBeVisible();
    expect(own.getByRole('link', { name: '#4' })).toHaveAttribute('href', '/operator/tariffs/4');
    const def = within(table.getByRole('row', { name: 'Biểu giá #1' }));
    expect(def.getByText('Giá chung công ty')).toBeVisible();
    expect(table.queryByRole('button')).toBeNull();
    expect(lastQuery(seen, OP_PLANS)).toEqual({ page: '1', page_size: '20' });
  });

  it('board: the site price, the company default with its bands, and going back to it', async () => {
    const seen = fakeCsms({
      ...OP_BASE,
      'POST /api/operator/v1/tariff-plans/use-default': { status: 200, body: board().body },
    });
    const { user } = renderApp('/operator/tariffs', session(STAFF));
    const site = within(await screen.findByRole('region', { name: 'Giá đang áp dụng tại trạm' }));
    expect(site.getByRole('link', { name: '#4' })).toHaveAttribute('href', '/operator/tariffs/4');
    const def = within(screen.getByRole('region', { name: 'Giá chung của công ty' }));
    expect(def.getByRole('link', { name: '#1' })).toBeVisible();
    expect(def.getByRole('table', { name: 'Khung giờ giá chung' })).toHaveTextContent('Cao điểm');
    await user.click(site.getByRole('button', { name: 'Dùng giá chung cho trạm' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Dùng giá chung cho HCM-Q1 · Trạm Q1?' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Dùng giá chung' }));
    expect(await screen.findByText(/dùng giá chung từ 00:00 ngày/)).toBeVisible();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      effective_from: day(1),
      site_id: '5',
    });
  });

  it('"Xuất PDF giá hiện tại" prints the price in force at the station and the queued ones', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    fakeCsms({
      ...OP_BASE,
      [OP_BOARD]: board({
        site: {
          current: null,
          upcoming: [summary({ ...SITE_PLAN, id: '6', state: 'upcoming', effective_from: day(3) })],
        },
        default: { current: IN_USE, upcoming: [summary(UPCOMING)] },
        source: 'operator',
      }),
    });
    const { user } = renderApp('/operator/tariffs', session(STAFF));
    const site = within(await screen.findByRole('region', { name: 'Giá đang áp dụng tại trạm' }));
    await user.click(site.getByRole('button', { name: 'Xuất PDF giá hiện tại' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const sheet = within(screen.getByTestId('tariff-print-sheet'));
    expect(
      sheet.getByRole('heading', {
        name: 'Giá đang áp dụng tại HCM-Q1 · Trạm Q1 (giá chung công ty)',
      }),
    ).toBeInTheDocument();
    expect(
      sheet.getByRole('heading', { name: 'Giá riêng của trạm sắp áp dụng' }),
    ).toBeInTheDocument();
    expect(sheet.getByText('#6')).toBeInTheDocument();
    expect(sheet.getByRole('heading', { name: 'Giá chung sắp áp dụng' })).toBeInTheDocument();
    // Only the price in force prints its bands; queued ones print as one line.
    expect(sheet.getAllByRole('table')).toHaveLength(1);
    expect(document.title).toBe(`bang-gia-hien-tai_HCM-Q1_${day(0)}`);
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    vi.unstubAllGlobals();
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
    // An empty list's length must not show as text.
    expect(site.queryByText('0')).toBeNull();
  });

  it('creates its site price from a date without a scope choice', async () => {
    const seen = fakeCsms({
      ...OP_BASE,
      'POST /api/operator/v1/tariff-plans': {
        status: 201,
        body: { ...SITE_PLAN, id: '7', state: 'upcoming', effective_from: day(1) },
      },
    });
    const { user } = renderApp('/operator/tariffs', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Tạo biểu giá' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá' }));
    expect(dialog.queryByLabelText('Phạm vi')).toBeNull();
    expect(dialog.getByText('Giá riêng · HCM-Q1 · Trạm Q1')).toBeVisible();
    // A site price never starts today.
    const date = dialog.getByLabelText('Áp dụng từ ngày');
    await user.clear(date);
    await user.type(date, day(0));
    await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
    expect(await dialog.findByText(/sớm nhất từ ngày mai/)).toBeVisible();
    await user.clear(date);
    await user.type(date, day(1));
    await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Tạo biểu giá mới?' })).getByRole('button', {
        name: 'Tạo và áp dụng',
      }),
    );
    await screen.findByText(/Đã tạo #7/);
    const body = seen.find((r) => r.method === 'POST')!.body;
    expect(body).not.toHaveProperty('site_id');
    expect(body).toMatchObject({ effective_from: day(1) });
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
    expect(await tile.findByRole('link', { name: '#1' })).toHaveAttribute(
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
