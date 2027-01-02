/**
 * T257-E Pricing Lab for an Operator account against a fake CSMS: TC-F19-02 (EVN bands, simulate,
 * results, no way to publish, no Admin route called), when "Dùng giá này" is off, the whole way to
 * a created price (bands, weekdays, site, start date), the handed-over bands read once, for the
 * right site only, `?site=` kept when they are cleared, and the site kept when the working site changes while the form is open.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { DashboardUser, PricingLabSimulation } from '@powerme/shared';
import { useLocation, useNavigate, type Location } from 'react-router';
import { vi } from 'vitest';
import { api } from '../src/core/api/api';
import { vnDate } from '../src/features/pricing/format';
import { readHandoff } from '../src/features/pricing/labHandoff';
import { COMPETITORS_0062 } from './competitorFixture';
import {
  currentPath,
  currentUrl,
  fakeCsms,
  renderApp,
  session,
  STAFF,
  type FakeResponse,
} from './render';

vi.setConfig({ testTimeout: 15_000 });

const O = '/api/operator/v1';
const LAB = `${O}/pricing-lab`;
const SIM = `POST ${LAB}/simulations`;
const CREATE = `POST ${O}/tariff-plans`;
const Q1 = 'HCM-Q1 · Trạm Q1';
const Q3 = 'HCM-Q3 · Trạm Q3';

const siteRow = (id: string, site_code: string, site_name: string) => ({
  id,
  site_code,
  site_name,
  address: null,
  status: 'active',
  latitude: null,
  longitude: null,
});
const PRICE_IN_FORCE = {
  id: '1',
  version_no: 1,
  scope: 'default',
  site_id: null,
  site_name: null,
  site_code: null,
  state: 'in_use',
  effective_from: '2026-12-01',
  effective_to: null,
  band_count: 1,
  min_price_vnd: 3858,
  max_price_vnd: 3858,
  created_by: { id: '1', full_name: 'PowerMe Admin' },
  created_at: '2026-12-01T01:00:00.000Z',
  replaced_at: null,
  replaced_by: null,
  periods: [{ band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 3858 }],
  idle_fee: { grace_min: 10, cap_vnd: 0, on_ac: false, steps: [] },
};

const branch = (revenue: number, margin: number, avg: number) => ({
  revenue_vnd: revenue,
  revenue_ex_vat_vnd: Math.round(revenue / 1.08),
  energy_cost_vnd: 100_000,
  gross_margin_vnd: margin,
  gross_margin_per_kwh_vnd: margin / 100,
  avg_price_per_kwh_vnd: avg,
});
function result(margin = 260_000): PricingLabSimulation {
  const actual = branch(385_800, 120_000, 3858);
  const draft = branch(550_000, margin, 5500);
  const block = {
    energy_wh: 100_000,
    actual,
    draft,
    diff_revenue_vnd: 164_200,
    diff_margin_vnd: margin - 120_000,
  };
  return {
    range: {
      from: vnDate(-29),
      to: vnDate(0),
      starts_at: '2026-11-30T17:00:00.000Z',
      ends_at: '2026-12-30T17:00:00.000Z',
    },
    assumptions: {
      voltage: 'low',
      efficiency_percent: 95,
      vat_percent: 8,
      evn: {
        effective_from: '2025-05-10',
        basis: 'Biểu giá EVN cho trạm sạc xe điện',
        source_url: 'https://example.test/evn',
        checked_at: '2026-12-20T00:00:00.000Z',
        prices_ex_vat_per_kwh_vnd: { off_peak: 1800, normal: 3000, peak: 5000 },
      },
    },
    sessions_priced: 18,
    skipped: {
      total: 0,
      by_reason: { missing_timeline: 0, segments_inconsistent: 0, not_priceable: 0 },
    },
    totals: { ...block, sessions: 18, credit_capped_vnd: 12_000 },
    by_band: [{ band: 'normal', ...block }],
    by_site: [
      { site_id: '5', site_name: 'Trạm Q1', sessions: 18, credit_capped_vnd: 12_000, ...block },
    ],
    notes: ['Số phiên và giờ sạc giữ nguyên như thực tế.'],
  };
}
const LAB_PRICES = {
  siteId: '5',
  periods: [
    {
      band: 'normal',
      time_start: '00:00',
      time_end: '24:00',
      price_per_kwh_vnd: '5000',
      days: [1, 2, 3, 4, 5, 6, 7],
    },
  ],
};

type Routes = Record<string, FakeResponse | ((q: URLSearchParams) => FakeResponse)>;
/** The working site is `me()`, so a test can move the account to another site. */
function server(over: Routes = {}) {
  let me: DashboardUser = STAFF;
  const seen = fakeCsms({
    [`GET ${O}/me`]: () => ({ body: me }),
    [`GET ${O}/sites`]: {
      body: {
        items: [siteRow('5', 'HCM-Q1', 'Trạm Q1'), siteRow('6', 'HCM-Q3', 'Trạm Q3')],
        total: 2,
        page: 1,
        page_size: 100,
      },
    },
    [`GET ${O}/tariff-plans`]: { body: { items: [], total: 0, page: 1, page_size: 20 } },
    [`GET ${O}/tariff-plans/current`]: {
      body: {
        site: { current: null, upcoming: [] },
        default: { current: PRICE_IN_FORCE, upcoming: [] },
        source: 'default',
      },
    },
    [`GET ${LAB}/competitor-prices`]: {
      body: { as_of: '2026-12-30', items: COMPETITORS_0062 },
    },
    [`GET ${LAB}/vehicle-models`]: {
      body: {
        items: [
          {
            vehicle_model_id: '1',
            brand: 'VinFast',
            model_name: 'VF 8',
            battery_capacity_kwh: 60,
            rated_range_km: 400,
            spec_confidence: { level: 'high', reasons: [] },
          },
        ],
      },
    },
    [SIM]: { body: result() },
    [CREATE]: { status: 201, body: { ...PRICE_IN_FORCE, id: '7', effective_from: vnDate(1) } },
    ...over,
  });
  return {
    seen,
    moveTo: (id: string, site_code: string, site_name: string) => {
      me = { ...STAFF, site_id: id, site_code, site_name };
    },
    body: (route: string) => seen.findLast((r) => `${r.method} ${r.path}` === route)?.body,
  };
}

const btn = (name: string) => screen.getByRole('button', { name });
const useBtn = () => btn('Dùng giá này');
const setPrice = (n: number, v: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: `Giá khung ${n} (₫/kWh)` }), {
    target: { value: v },
  });
const open = () => renderApp('/operator/pricing-lab', session(STAFF));
type User = ReturnType<typeof open>['user'];

async function evnBands(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Khung giờ EVN' }));
  ['4000', '5500', '7000', '5500', '5500'].forEach((p, i) => setPrice(i + 1, p));
}
async function simulate(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Chạy mô phỏng' }));
  await screen.findByRole('table', { name: 'Kết quả theo khung giờ' });
}
const EVN_API = [
  { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 4000 },
  { band: 'normal', time_start: '06:00', time_end: '17:30', price_per_kwh_vnd: 5500 },
  {
    band: 'peak',
    time_start: '17:30',
    time_end: '22:30',
    price_per_kwh_vnd: 7000,
    days: [1, 2, 3, 4, 5, 6],
  },
  { band: 'normal', time_start: '17:30', time_end: '22:30', price_per_kwh_vnd: 5500, days: [7] },
  { band: 'normal', time_start: '22:30', time_end: '24:00', price_per_kwh_vnd: 5500 },
];

const formDialog = () => screen.findByRole('dialog', { name: 'Tạo biểu giá' });
async function submitForm(user: User) {
  const dialog = within(await formDialog());
  await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
  const confirm = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá mới?' }));
  await user.click(confirm.getByRole('button', { name: 'Tạo và áp dụng' }));
}
/** Opens /operator/tariffs with this history state. */
function openTariffs(state: unknown) {
  function Go() {
    const navigate = useNavigate();
    return (
      <>
        <button onClick={() => void navigate('/operator/tariffs', { state })}>đi</button>
        <button onClick={() => void navigate(-1)}>lùi</button>
        <button onClick={() => void navigate(1)}>tiến</button>
      </>
    );
  }
  return renderApp('/operator/promotions', session(STAFF), <Go />);
}

describe('Pricing Lab (Operator)', () => {
  it('TC-F19-02: EVN bands, simulate, results; no way to publish, no Admin route', async () => {
    const { seen, body } = server();
    const { user, container } = open();
    await evnBands(user);
    expect(screen.getByText(/chưa được lưu và không ảnh hưởng giá đang thu/)).toBeVisible();
    expect(await screen.findByRole('checkbox', { name: Q1 })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: Q3 })).not.toBeChecked();
    await simulate(user);
    expect(body(SIM)).toEqual({
      site_ids: [5],
      from: vnDate(-29),
      to: vnDate(0),
      periods: EVN_API,
      assumptions: { voltage: 'low', efficiency_percent: 95 },
    });
    expect(
      screen.getByText(/không thu được do vượt số tiền đã giữ cho phiên hoặc tài xế thiếu số dư\./),
    ).toBeVisible();
    expect(screen.getByText(/giá tham chiếu\./)).toBeVisible();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Mẫu xe' }), '1');
    // 15 kWh/100 km × 5.500 ₫.
    expect(screen.getAllByText(/82\.500\s₫\/100 km/)[0]).toBeVisible();

    expect(container.textContent).not.toMatch(/công bố/i);
    expect(screen.queryByRole('link', { name: /đối thủ/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Giả lập giá' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Pricing Lab' })).toHaveAttribute(
      'href',
      '/operator/pricing-lab',
    );
    expect(seen.filter((r) => r.path.includes('/admin/'))).toEqual([]);
  });

  it('"Dùng giá này" is off until the current bands were simulated on the working site alone', async () => {
    server();
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Khung giờ EVN' }));
    expect(useBtn()).toBeDisabled();
    expect(screen.getByText('Nhập đủ giá và khung giờ hợp lệ trước.')).toBeVisible();
    ['4000', '5500', '7000', '5500', '5500'].forEach((p, i) => setPrice(i + 1, p));
    expect(screen.getByText('Chạy mô phỏng với bộ giá đang nhập trước.')).toBeVisible();
    await simulate(user);
    expect(useBtn()).toBeEnabled();

    setPrice(1, '4100');
    expect(useBtn()).toBeDisabled();
    expect(screen.queryByRole('table', { name: 'Kết quả theo khung giờ' })).toBeNull();
    setPrice(1, '4000');
    expect(useBtn()).toBeEnabled();

    const wrongSites = `Chỉ chọn trạm ${Q1} rồi mô phỏng lại.`;
    // Two sites, then the other site alone, then none ticked (= every assigned site).
    await user.click(screen.getByRole('checkbox', { name: Q3 }));
    await simulate(user);
    expect(useBtn()).toBeDisabled();
    expect(screen.getByText(wrongSites)).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: Q1 }));
    await simulate(user);
    expect(screen.getByText(wrongSites)).toBeVisible();
    await user.click(btn('Mọi trạm được gán'));
    expect(
      screen.getByText(
        'Mọi trạm được gán (2 trạm) — không tích trạm nào là tính mọi trạm được gán',
      ),
    ).toBeVisible();
    await simulate(user);
    expect(useBtn()).toBeDisabled();
    expect(screen.getByText(wrongSites)).toBeVisible();
  });

  it('simulate → "Dùng giá này" → "Tạo biểu giá" with the bands → created for that site', async () => {
    const { seen, body } = server();
    const { user } = open();
    await evnBands(user);
    await simulate(user);
    await user.click(useBtn());
    expect(currentUrl()).toBe('/operator/tariffs?site=5');
    const dialog = within(await formDialog());
    expect(dialog.getByText('Lấy từ Pricing Lab, kiểm lại trước khi tạo.')).toBeVisible();
    expect(dialog.getByText(`Giá riêng · ${Q1}`)).toBeVisible();
    expect(dialog.getByLabelText('Áp dụng từ ngày')).toHaveValue(vnDate(1));
    expect(dialog.getAllByRole('textbox', { name: /^Giá khung/ })).toHaveLength(5);
    expect(dialog.getByLabelText('Thứ áp dụng (khung 3)')).toHaveValue('mon_sat');
    expect(dialog.getByLabelText('Thứ áp dụng (khung 4)')).toHaveValue('sun');
    expect(seen.some((r) => `${r.method} ${r.path}` === CREATE)).toBe(false);
    await submitForm(user);
    expect(await screen.findByText(/Đã tạo #7/)).toBeVisible();
    expect(body(CREATE)).toEqual({
      site_id: '5',
      effective_from: vnDate(1),
      periods: EVN_API,
    });
    // The next form is an ordinary one.
    await user.click(btn('Tạo biểu giá'));
    const next = within(await formDialog());
    expect(next.queryByText(/Lấy từ Pricing Lab/)).toBeNull();
    expect(next.getAllByRole('textbox', { name: /^Giá khung/ })).toHaveLength(1);
  });

  it('"Từ giá đang áp" fills the price in force; typed bands are only replaced after asking', async () => {
    server();
    const { user } = open();
    await waitFor(() => expect(btn('Từ giá đang áp')).toBeEnabled());
    await user.click(btn('Từ giá đang áp'));
    const price = () => screen.getByRole('textbox', { name: 'Giá khung 1 (₫/kWh)' });
    expect(price()).toHaveValue('3858');
    setPrice(1, '4200');
    await user.click(btn('Khung giờ EVN'));
    const ask = within(await screen.findByRole('dialog', { name: 'Thay bằng khung giờ EVN?' }));
    await user.click(ask.getByRole('button', { name: 'Huỷ' }));
    expect(price()).toHaveValue('4200');
    await user.click(btn('Khung giờ EVN'));
    await user.click(await screen.findByRole('button', { name: 'Thay khung giờ' }));
    expect(screen.getAllByRole('textbox', { name: /^Giá khung/ })).toHaveLength(5);
  });

  it('closing the tab asks only when bands were typed', async () => {
    server();
    open();
    await screen.findByRole('button', { name: 'Khung giờ EVN' });
    const leave = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(leave()).toBe(false);
    setPrice(1, '5000');
    expect(leave()).toBe(true);
  });

  it('a draft that loses money asks before it is used', async () => {
    server({ [SIM]: { body: result(-50_000) } });
    const { user } = open();
    await evnBands(user);
    await simulate(user);
    await user.click(useBtn());
    const ask = within(await screen.findByRole('dialog', { name: 'Dùng bộ giá đang lỗ?' }));
    expect(ask.getByText(/50\.000/)).toBeVisible();
    await user.click(ask.getByRole('button', { name: 'Huỷ' }));
    expect(currentPath()).toBe('/operator/pricing-lab');
    await waitFor(() => expect(useBtn()).toHaveFocus());
    await user.click(useBtn());
    await user.click(await screen.findByRole('button', { name: 'Vẫn dùng giá này' }));
    expect(await formDialog()).toBeVisible();
  });

  it('a late result for changed bands is not shown', async () => {
    server();
    const real = globalThis.fetch;
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal('fetch', async (req: Request) => {
      if (req.url.endsWith('/simulations')) await gate;
      return real(req);
    });
    const { user } = open();
    await evnBands(user);
    await user.click(await screen.findByRole('button', { name: 'Chạy mô phỏng' }));
    setPrice(1, '4100');
    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => expect(btn('Chạy mô phỏng')).toBeEnabled());
    expect(screen.queryByRole('table', { name: 'Kết quả theo khung giờ' })).toBeNull();
    setPrice(1, '4000');
    expect(screen.queryByRole('table', { name: 'Kết quả theo khung giờ' })).toBeNull();
    expect(useBtn()).toBeDisabled();
  });

  it('errors: a busy simulation; a failed site list keeps the working site and can be reloaded', async () => {
    let up = false;
    server({
      [SIM]: { status: 429, body: { error: 'simulation_busy', detail: 'x' } },
      [`GET ${O}/sites`]: () =>
        up
          ? {
              body: {
                items: [siteRow('5', 'HCM-Q1', 'Trạm Q1'), siteRow('6', 'HCM-Q3', 'Trạm Q3')],
                total: 2,
                page: 1,
                page_size: 100,
              },
            }
          : { status: 500, body: { error: 'internal', detail: 'x' } },
    });
    const { user } = open();
    expect(await screen.findByText(/Không tải được danh sách trạm/)).toBeVisible();
    expect(screen.getByRole('checkbox', { name: Q1 })).toBeChecked();
    up = true;
    await user.click(btn('Tải lại'));
    expect(await screen.findByRole('checkbox', { name: Q3 })).toBeVisible();
    await evnBands(user);
    await user.click(btn('Chạy mô phỏng'));
    expect(await screen.findByText(/Có người đang chạy mô phỏng/)).toBeVisible();
  });

  it('an account with no site is told so', async () => {
    server({ [`GET ${O}/me`]: { body: { ...STAFF, site_id: null } } });
    open();
    expect(await screen.findByText('Chưa được giao trạm sạc')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Chạy mô phỏng' })).toBeNull();
  });
});

describe('Bands handed over to "Tạo biểu giá"', () => {
  it('are read once: Cancel, Back and Forward do not open the form again', async () => {
    const { seen } = server();
    const { user } = openTariffs({ labPrices: LAB_PRICES });
    await user.click(screen.getByText('đi'));
    const dialog = within(await formDialog());
    await user.click(dialog.getByRole('button', { name: 'Huỷ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByText('lùi'));
    await waitFor(() => expect(currentPath()).toBe('/operator/promotions'));
    await user.click(screen.getByText('tiến'));
    await waitFor(() => expect(currentPath()).toBe('/operator/tariffs'));
    expect(await screen.findByRole('button', { name: 'Tạo biểu giá' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
  });

  it('are cleared with ?site= kept, and a reload does not open the form again', async () => {
    server();
    const visited: Location[] = [];
    function Spy() {
      visited.push(useLocation());
      return null;
    }
    const first = renderApp(
      { pathname: '/operator/tariffs', search: '?site=5', state: { labPrices: LAB_PRICES } },
      session(STAFF),
      <Spy />,
    );
    await formDialog();
    await waitFor(() => expect(visited.at(-1)?.state).toBeNull());
    expect(visited[0]?.state).toEqual({ labPrices: LAB_PRICES });
    expect(currentUrl()).toBe('/operator/tariffs?site=5');
    // Reload: a new app on the history entry the browser kept.
    first.unmount();
    renderApp(visited.at(-1)!, session(STAFF));
    expect(await screen.findByRole('button', { name: 'Tạo biểu giá' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(currentUrl()).toBe('/operator/tariffs?site=5');
  });

  it('for another site: no form, and the screen says why', async () => {
    server();
    const { user } = openTariffs({ labPrices: { ...LAB_PRICES, siteId: '6' } });
    await user.click(screen.getByText('đi'));
    expect(await screen.findByText(/Bộ giá này được mô phỏng cho trạm khác/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keep the simulated site when the working site changes while the form is open', async () => {
    const s = server({ [CREATE]: { status: 404, body: { error: 'not_found', detail: 'x' } } });
    const { user, store } = openTariffs({ labPrices: LAB_PRICES });
    await user.click(screen.getByText('đi'));
    await formDialog();
    s.moveTo('6', 'HCM-Q3', 'Trạm Q3');
    const before = s.seen.filter((r) => r.path === `${O}/me`).length;
    act(() => {
      void store.dispatch(
        api.endpoints.operatorMe.initiate(undefined, { forceRefetch: true, subscribe: false }),
      );
    });
    await waitFor(() =>
      expect(s.seen.filter((r) => r.path === `${O}/me`).length).toBeGreaterThan(before),
    );
    // The page behind the form is on the new site; the form is not.
    await waitFor(() => expect(document.body.textContent).toContain('HCM-Q3'));
    expect(within(await formDialog()).getByText(`Giá riêng · ${Q1}`)).toBeVisible();
    await submitForm(user);
    await waitFor(() => expect(s.body(CREATE)).toMatchObject({ site_id: '5' }));
    expect(
      await screen.findByText(new RegExp(`Trạm đang làm việc không còn là ${Q1}`)),
    ).toBeVisible();
    expect(screen.queryByText('Không tìm thấy mục này')).toBeNull();
  });

  it('are ignored when the history state has another shape', async () => {
    expect(readHandoff({ labPrices: LAB_PRICES })).toEqual(LAB_PRICES);
    const [row] = LAB_PRICES.periods;
    for (const bad of [
      null,
      'x',
      { labPrices: null },
      { labPrices: { siteId: 5, periods: LAB_PRICES.periods } },
      { labPrices: { siteId: '5', periods: [] } },
      { labPrices: { siteId: '5', periods: [{ ...row, days: [8] }] } },
      { labPrices: { siteId: '5', periods: [{ ...row, time_end: '20:00' }] } },
      { labPrices: { siteId: '5', periods: [{ ...row, price_per_kwh_vnd: 'abc' }] } },
    ])
      expect(readHandoff(bad)).toBeNull();
    cleanup();
    server();
    const { user } = openTariffs({ labPrices: { siteId: '5' } });
    await user.click(screen.getByText('đi'));
    expect(await screen.findByRole('button', { name: 'Tạo biểu giá' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
