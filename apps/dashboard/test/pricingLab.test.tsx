/**
 * T257 "Pricing Lab" (Admin, UI-46) against a fake CSMS: TC-F19-01 end to end (EVN bands, prices
 * 4.000 / 5.500 / 7.000, save, simulate, publish → the new price's page), when "Công bố" is off,
 * a draft changed by someone else (before the dialog and while it is open), the simulation scope
 * against the draft's, the lists a default draft's checks need (loading, failed, "Tải lại"), the
 * price in force of a newly chosen scope, the simulated sites across drafts, API errors, a late
 * response, an empty result, a loss, skipped sessions, questions before losing unsaved changes,
 * and the Operator kept out.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type {
  PricingLabBranch,
  PricingLabSimulation,
  TariffPlanDetail,
  TariffVersion,
} from '@powerme/shared';
import { vi } from 'vitest';
import { vnDate } from '../src/features/pricing/format';
import { COMPETITORS_0062 } from './competitorFixture';
import {
  ADMIN,
  currentPath,
  fakeCsms,
  renderApp,
  session,
  STAFF,
  type FakeResponse,
} from './render';

// Each case drives the whole screen (save, simulate, publish): about 1,5–3 s alone, more on a busy
// runner, so this file allows 15 s a case instead of vitest's 5 s.
vi.setConfig({ testTimeout: 15_000 });

const A = '/api/admin/v1/operators/1';
const TV = '/api/admin/v1/tariff-versions';
const SIM = 'POST /api/admin/v1/pricing-lab/simulations';
const PUBLISH = `POST ${TV}/41/publish`;
const admin = { id: '1', full_name: 'PowerMe Admin' };
const ALL = [1, 2, 3, 4, 5, 6, 7];

const site = (id: string, code: string, name: string) => ({
  site_id: id,
  site_code: code,
  site_name: name,
  operator_id: '1',
  operator_name: 'SaiGon EV',
  address: null,
  latitude: null,
  longitude: null,
  status: 'active',
  has_operator: true,
});
const SITES = [
  site('5', 'HCM-Q1', 'Trạm Q1'),
  site('6', 'HCM-Q3', 'Trạm Q3'),
  site('7', 'HCM-TD', 'Trạm Thủ Đức'),
];
const plan = (over: Partial<TariffPlanDetail> = {}): TariffPlanDetail => ({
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
  created_by: admin,
  created_at: '2026-12-01T01:00:00.000Z',
  replaced_at: null,
  replaced_by: null,
  periods: [{ band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 3858 }],
  idle_fee: { grace_min: 10, cap_vnd: 0, on_ac: false, steps: [] },
  ...over,
});
/** Site 5 has its own price in force. */
const OWN = plan({
  id: '9',
  scope: 'site',
  site_id: '5',
  site_code: 'HCM-Q1',
  site_name: 'Trạm Q1',
});

const branch = (
  revenue: number,
  margin: number,
  perKwh: number | null,
  avg: number | null,
): PricingLabBranch => ({
  revenue_vnd: revenue,
  revenue_ex_vat_vnd: Math.round(revenue / 1.08),
  energy_cost_vnd: 100_000,
  gross_margin_vnd: margin,
  gross_margin_per_kwh_vnd: perKwh,
  avg_price_per_kwh_vnd: avg,
});
const block = (wh: number, actual: PricingLabBranch, draft: PricingLabBranch) => ({
  energy_wh: wh,
  actual,
  draft,
  diff_revenue_vnd: draft.revenue_vnd - actual.revenue_vnd,
  diff_margin_vnd: draft.gross_margin_vnd - actual.gross_margin_vnd,
});
const RESULT: PricingLabSimulation = {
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
    total: 2,
    by_reason: { missing_timeline: 2, segments_inconsistent: 0, not_priceable: 0 },
  },
  totals: {
    ...block(100_000, branch(385_800, 120_000, 1200, 3858), branch(550_000, 260_000, 2600, 5500)),
    sessions: 18,
    credit_capped_vnd: 0,
    discounts_vnd: 0,
  },
  by_band: [
    {
      band: 'off_peak',
      ...block(40_000, branch(154_320, 60_000, 1500, 3858), branch(160_000, 70_000, 1750, 4000)),
    },
    {
      band: 'normal',
      ...block(50_000, branch(192_900, 50_000, 1000, 3858), branch(275_000, 120_000, 2400, 5500)),
    },
    {
      band: 'peak',
      ...block(10_000, branch(38_580, 10_000, 1000, 3858), branch(70_000, 30_000, 3000, 7000)),
    },
  ],
  by_site: [
    {
      site_id: '5',
      site_name: 'Trạm Q1',
      sessions: 10,
      credit_capped_vnd: 0,
      discounts_vnd: 0,
      ...block(60_000, branch(231_480, 70_000, 1166, 3858), branch(330_000, 150_000, 2500, 5500)),
    },
    {
      site_id: '6',
      site_name: 'Trạm Q3',
      sessions: 8,
      credit_capped_vnd: 0,
      discounts_vnd: 0,
      ...block(40_000, branch(154_320, 50_000, 1250, 3858), branch(220_000, 110_000, 2750, 5500)),
    },
  ],
  notes: ['Số phiên và giờ sạc giữ nguyên như thực tế.'],
};
const sim = (over: Partial<PricingLabSimulation> = {}): FakeResponse => ({
  status: 200,
  body: { ...RESULT, ...over },
});

interface Body {
  site_id?: string | null;
  effective_from: string;
  periods: TariffVersion['periods'];
}
/** What the CSMS stores: bands as sent, every day written out. */
const stored = (b: Body, over: Partial<TariffVersion> = {}): TariffVersion => ({
  id: '41',
  operator_id: '1',
  scope: b.site_id ? 'site' : 'default',
  site_id: b.site_id ?? null,
  site_name: b.site_id ? (SITES.find((s) => s.site_id === b.site_id)?.site_name ?? null) : null,
  site_code: b.site_id ? (SITES.find((s) => s.site_id === b.site_id)?.site_code ?? null) : null,
  status: 'draft',
  version_no: null,
  effective_from: b.effective_from,
  periods: b.periods.map((p) => ({ ...p, days: p.days ?? ALL })),
  created_by: admin,
  created_at: '2026-12-30T01:00:00.000Z',
  updated_at: '2026-12-30T01:00:00.000Z',
  published_at: null,
  published_by: null,
  ...over,
});

/** A fake CSMS that keeps one draft (#41). */
function server(over: Record<string, FakeResponse | ((q: URLSearchParams) => FakeResponse)> = {}) {
  let draft: TariffVersion | null = null;
  const body = () => seen.at(-1)!.body as Body;
  const seen = fakeCsms({
    'GET /api/admin/v1/operators': {
      body: {
        items: [{ id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV', status: 'active' }],
        total: 1,
        page: 1,
        page_size: 100,
      },
    },
    'GET /api/admin/v1/sites': { body: { items: SITES, total: 3, page: 1, page_size: 500 } },
    [`GET ${A}/tariff-plans`]: (q) => ({
      body: {
        items: q.get('scope') === 'site' ? [OWN] : [],
        total: q.get('scope') === 'site' ? 1 : 0,
        page: 1,
        page_size: 100,
      },
    }),
    [`GET ${A}/tariff-plans/current`]: {
      body: { site: null, default: { current: plan(), upcoming: [] }, source: null },
    },
    'GET /api/admin/v1/competitor-prices': {
      body: { as_of: '2026-12-30', items: COMPETITORS_0062 },
    },
    'GET /api/admin/v1/vehicle-models': {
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
          {
            vehicle_model_id: '2',
            brand: 'Hãng X',
            model_name: 'Thiếu số',
            battery_capacity_kwh: 50,
            rated_range_km: null,
            spec_confidence: { level: 'low', reasons: ['missing_range'] },
          },
        ],
        total: 2,
        page: 1,
        page_size: 100,
      },
    },
    [`GET ${TV}`]: () => ({
      body: { items: draft ? [draft] : [], total: draft ? 1 : 0, page: 1, page_size: 20 },
    }),
    [`POST ${TV}`]: () => {
      draft = stored(body());
      return { status: 201, body: draft };
    },
    [`PUT ${TV}/41`]: () => {
      draft = stored({ ...body(), site_id: draft!.site_id });
      return { body: draft };
    },
    [`GET ${TV}/41`]: () =>
      draft ? { body: draft } : { status: 404, body: { error: 'not_found', detail: 'x' } },
    [`DELETE ${TV}/41`]: () => {
      draft = null;
      // The CSMS answers 204; the fake's Response cannot carry a body with 204.
      return { status: 200, body: {} };
    },
    // Like the CSMS: by_site lists only the sites sent that had a session (RESULT has 5 and 6).
    [SIM]: () => {
      const ids = (seen.at(-1)!.body as { site_ids?: number[] }).site_ids;
      return sim(
        ids ? { by_site: RESULT.by_site.filter((x) => ids.includes(Number(x.site_id))) } : {},
      );
    },
    [PUBLISH]: { body: plan({ id: '41', effective_from: vnDate(1) }) },
    [`GET ${A}/tariff-plans/41`]: { body: plan({ id: '41' }) },
    ...over,
  });
  return {
    seen,
    draft: () => draft,
    setDraft: (v: TariffVersion | null) => {
      draft = v;
    },
  };
}

const calls = (seen: ReturnType<typeof fakeCsms>) =>
  seen
    .filter(
      (r) =>
        (r.path.startsWith(TV) && !(r.method === 'GET' && r.path === TV)) ||
        r.path.endsWith('/pricing-lab/simulations'),
    )
    .map((r) => `${r.method} ${r.path}`);
const btn = (name: string | RegExp) => screen.getByRole('button', { name });
const publishBtn = () =>
  within(screen.getByRole('region', { name: 'Công bố' })).getByRole('button', { name: 'Công bố' });
const price = (n: number) => screen.getByRole('textbox', { name: `Giá khung ${n} (₫/kWh)` });
/** Types a whole value at once (fast; the form reads input events). */
const setPrice = (n: number, v: string) => fireEvent.change(price(n), { target: { value: v } });

/** Opens the screen, fills the EVN bands with 4.000 / 5.500 / 7.000 (Sunday evening 5.500). */
async function evnDraft() {
  const ctx = renderApp('/admin/pricing-lab', session(ADMIN));
  const { user } = ctx;
  await user.click(await screen.findByRole('button', { name: 'Khung giờ EVN' }));
  const prices = ['4000', '5500', '7000', '5500', '5500'];
  for (const [i, p] of prices.entries()) setPrice(i + 1, p);
  return ctx;
}
async function saveAndRun(user: Awaited<ReturnType<typeof evnDraft>>['user']) {
  await user.click(btn('Lưu nháp'));
  expect(await screen.findByText('Đã lưu nháp #41.')).toBeVisible();
  await user.click(btn('Chạy mô phỏng'));
  await screen.findByRole('table', { name: 'Kết quả theo khung giờ' });
}

/** Holds every request `match` picks until the returned function is called. */
function hold(match: (req: Request) => boolean) {
  const real = globalThis.fetch;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  vi.stubGlobal('fetch', async (req: Request) => {
    if (match(req)) await gate;
    return real(req);
  });
  return async () => {
    await act(async () => {
      release();
      await gate;
    });
  };
}
const FAIL: FakeResponse = { status: 500, body: { error: 'internal', detail: 'x' } };
const ownList = (q: URLSearchParams) => ({
  body: {
    items: q.get('scope') === 'site' ? [OWN] : [],
    total: q.get('scope') === 'site' ? 1 : 0,
    page: 1,
    page_size: 100,
  },
});

describe('Pricing Lab (Admin)', () => {
  it('TC-F19-01: EVN bands, save, simulate, publish → the new price page', async () => {
    const { seen } = server();
    const { user } = await evnDraft();
    expect(publishBtn()).toBeDisabled();
    expect(screen.getByText('Lưu nháp trước khi công bố.')).toBeVisible();
    await user.click(btn('Lưu nháp'));
    expect(await screen.findByText('Đã lưu nháp #41.')).toBeVisible();
    expect(publishBtn()).toBeDisabled();
    expect(
      screen.getByText('Chạy mô phỏng với bộ khung đang lưu trước khi công bố.'),
    ).toBeVisible();
    await user.click(btn('Chạy mô phỏng'));
    await screen.findByRole('table', { name: 'Kết quả theo khung giờ' });
    await waitFor(() => expect(publishBtn()).toBeEnabled());
    await user.click(publishBtn());
    const dialog = within(await screen.findByRole('dialog', { name: 'Công bố giá mới?' }));
    expect(dialog.getByText('Giá chung công ty')).toBeVisible();
    expect(dialog.getByText(/không sửa hay xoá được/)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Công bố' }));
    await waitFor(() => expect(currentPath()).toBe('/admin/tariffs/41'));

    expect(calls(seen)).toEqual([`POST ${TV}`, SIM, `GET ${TV}/41`, `GET ${TV}/41`, PUBLISH]);
    const periods = [
      { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 4000 },
      { band: 'normal', time_start: '06:00', time_end: '17:30', price_per_kwh_vnd: 5500 },
      {
        band: 'peak',
        time_start: '17:30',
        time_end: '22:30',
        price_per_kwh_vnd: 7000,
        days: [1, 2, 3, 4, 5, 6],
      },
      {
        band: 'normal',
        time_start: '17:30',
        time_end: '22:30',
        price_per_kwh_vnd: 5500,
        days: [7],
      },
      { band: 'normal', time_start: '22:30', time_end: '24:00', price_per_kwh_vnd: 5500 },
    ];
    const body = (route: string) => seen.find((r) => `${r.method} ${r.path}` === route)!.body;
    expect(body(`POST ${TV}`)).toEqual({
      operator_id: '1',
      site_id: null,
      effective_from: vnDate(1),
      periods,
    });
    expect(body(SIM)).toEqual({
      from: vnDate(-29),
      to: vnDate(0),
      periods,
      assumptions: { voltage: 'low', efficiency_percent: 95 },
    });
    expect(body(PUBLISH)).toEqual({
      effective_from: vnDate(1),
      expected_draft: {
        effective_from: vnDate(1),
        periods: periods.map((p) => ({ ...p, days: p.days ?? [1, 2, 3, 4, 5, 6, 7] })),
      },
    });
  });

  it('results: totals, both tables, "—" for null, the basis, 100 km, competitor position', async () => {
    server({
      [SIM]: sim({
        by_site: [
          {
            ...RESULT.by_site[0]!,
            energy_wh: 0,
            actual: branch(0, 0, null, null),
            draft: branch(0, 0, null, null),
          },
        ],
      }),
    });
    const { user } = await evnDraft();
    await user.click(btn('Chạy mô phỏng'));
    const revenue = within(await screen.findByRole('region', { name: 'Doanh thu' }));
    expect(revenue.getByText('385.800 ₫')).toBeVisible();
    expect(revenue.getByText('550.000 ₫')).toBeVisible();
    expect(revenue.getByText('+164.200 ₫')).toBeVisible();
    const bands = within(screen.getByRole('table', { name: 'Kết quả theo khung giờ' }));
    const peak = within(bands.getByRole('row', { name: 'Cao điểm' }));
    expect(peak.getByText('10 kWh')).toBeVisible();
    expect(peak.getByText('3.000 ₫/kWh')).toBeVisible();
    // Peak 7.000 against the 0062 references (median 7.150): 3 of 4 lower.
    expect(
      peak.getByText('Thấp hơn 2,1% so với trung vị · cao hơn 2 trong 4 giá tham chiếu'),
    ).toBeVisible();
    const q1 = within(
      within(screen.getByRole('table', { name: 'Kết quả theo trạm' })).getByRole('row', {
        name: 'Trạm Q1',
      }),
    );
    expect(q1.getAllByText('—').length).toBeGreaterThanOrEqual(3);
    expect(q1.getByText('Có giá riêng')).toBeVisible();
    expect(screen.getByText(/Đã tính 18 phiên đã quyết toán/)).toBeVisible();
    expect(screen.getByText(/không đoán khách tăng hay giảm/)).toBeVisible();
    expect(
      screen.getByText(/Bỏ qua 2 phiên: Thiếu dữ liệu điện năng theo thời gian \(2\)/),
    ).toBeVisible();
    expect(screen.getByText('Số phiên và giờ sạc giữ nguyên như thực tế.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Nguồn' })).toHaveAttribute(
      'href',
      'https://example.test/evn',
    );

    // 100 km: VF 8 = 60 kWh / 400 km → 15 kWh/100 km × 5.500 = 82.500 ₫; a model without range
    // cannot be picked; petrol only once typed.
    const km = within(screen.getByRole('region', { name: 'Chi phí 100 km so với xăng' }));
    expect(
      km.getByRole('option', { name: /Thiếu số \(thiếu pin hoặc quãng đường\)/ }),
    ).toBeDisabled();
    await user.selectOptions(km.getByRole('combobox', { name: 'Mẫu xe' }), '1');
    expect(km.getByText('82.500 ₫/100 km')).toBeVisible();
    expect(km.queryByText('Xe xăng')).toBeNull();
    fireEvent.change(km.getByRole('textbox', { name: 'Giá xăng (₫/lít)' }), {
      target: { value: '20000' },
    });
    fireEvent.change(km.getByRole('textbox', { name: 'Xe xăng tiêu hao (lít/100 km)' }), {
      target: { value: '7' },
    });
    expect(km.getByText(/140\.000 ₫\/100 km · xe điện rẻ hơn 57\.500 ₫/)).toBeVisible();
    expect(
      within(bands.getByRole('row', { name: 'Cao điểm' })).getByText('105.000 ₫'),
    ).toBeVisible();

    const pos = within(screen.getByRole('region', { name: 'So với đối thủ' }));
    expect(pos.getByText('Thấp hơn 23,1% so với trung vị')).toBeVisible();
    expect(pos.getByText(/không ghi rõ đã gồm VAT/)).toBeVisible();
    expect(pos.getByRole('link', { name: 'Xem bảng giá đối thủ' })).toHaveAttribute(
      'href',
      '/admin/competitor-prices',
    );
  });

  it('T259: says how much was taken off, only when there were discounts', async () => {
    server({ [SIM]: sim({ totals: { ...RESULT.totals, discounts_vnd: 12_500 } }) });
    const { user } = await evnDraft();
    await saveAndRun(user);
    expect(screen.getByText(/đã được trừ 12\.500 ₫ ưu đãi gói và khuyến mãi/)).toBeVisible();
  });

  it('T259: no discount → no discount note', async () => {
    server();
    const { user } = await evnDraft();
    await saveAndRun(user);
    expect(screen.queryByText(/ưu đãi gói và khuyến mãi/)).toBeNull();
  });

  it('a negative margin says "lỗ"; the publish dialog warns and still publishes', async () => {
    const loss = branch(70_000, -5_000, -500, 7000);
    const { seen } = server({
      [SIM]: sim({
        totals: { ...RESULT.totals, draft: loss },
        by_band: [{ ...RESULT.by_band[2]!, draft: loss }],
      }),
    });
    const { user } = await evnDraft();
    await saveAndRun(user);
    const row = within(
      within(screen.getByRole('table', { name: 'Kết quả theo khung giờ' })).getByRole('row', {
        name: 'Cao điểm',
      }),
    );
    expect(row.getByText('lỗ')).toBeVisible();
    await user.click(publishBtn());
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/giá này lỗ so với tiền điện EVN/)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Công bố' }));
    await waitFor(() => expect(currentPath()).toBe('/admin/tariffs/41'));
    expect(calls(seen)).toContain(PUBLISH);
  });

  it('no session in the range: says so, no table of zeros', async () => {
    server({
      [SIM]: sim({
        sessions_priced: 0,
        skipped: {
          total: 0,
          by_reason: { missing_timeline: 0, segments_inconsistent: 0, not_priceable: 0 },
        },
        by_band: [],
        by_site: [],
      }),
    });
    const { user } = await evnDraft();
    await user.click(btn('Chạy mô phỏng'));
    expect(await screen.findByText(/Không có phiên sạc nào tính được/)).toBeVisible();
    expect(screen.queryByRole('table', { name: 'Kết quả theo khung giờ' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Doanh thu' })).toBeNull();
  });

  it('"Công bố" is off after a price change and back on once it is changed back', async () => {
    server();
    const { user } = await evnDraft();
    await saveAndRun(user);
    await waitFor(() => expect(publishBtn()).toBeEnabled());
    setPrice(1, '4100');
    expect(publishBtn()).toBeDisabled();
    expect(screen.getByText('Lưu các thay đổi trước khi công bố.')).toBeVisible();
    // The result belongs to the old bands: hidden, not dropped.
    expect(screen.queryByRole('table', { name: 'Kết quả theo khung giờ' })).toBeNull();
    setPrice(1, '4000');
    expect(publishBtn()).toBeEnabled();
    expect(screen.getByRole('table', { name: 'Kết quả theo khung giờ' })).toBeVisible();
  });

  it('a saved change needs a new simulation', async () => {
    server();
    const { user } = await evnDraft();
    await saveAndRun(user);
    setPrice(3, '7500');
    await user.click(btn('Lưu thay đổi'));
    expect(await screen.findByText('Đã lưu nháp #41.')).toBeVisible();
    expect(publishBtn()).toBeDisabled();
    expect(
      screen.getByText('Chạy mô phỏng với bộ khung đang lưu trước khi công bố.'),
    ).toBeVisible();
  });

  it('someone else changed the bands: no dialog, no publish, the new draft is loaded', async () => {
    const s = server();
    const { user } = await evnDraft();
    await saveAndRun(user);
    const d = s.draft()!;
    s.setDraft({
      ...d,
      periods: d.periods.map((p, i) => (i === 0 ? { ...p, price_per_kwh_vnd: 3900 } : p)),
    });
    await user.click(publishBtn());
    expect(await screen.findByText(/vừa được người khác sửa nên chưa công bố/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(price(1)).toHaveValue('3900');
    expect(publishBtn()).toBeDisabled();
    expect(calls(s.seen)).not.toContain(PUBLISH);
  });

  it('"x trong n giá tham chiếu", not "x/n"; the energy on its own line in the per kWh card', async () => {
    server();
    const { user } = await evnDraft();
    await user.click(btn('Chạy mô phỏng'));
    await screen.findByRole('table', { name: 'Kết quả theo khung giờ' });
    // Draft average 5.500 against 3.858 / 6.400 / 7.900 / 8.000: above one of them.
    const position = within(screen.getByRole('region', { name: 'So với đối thủ' }));
    expect(
      position.getByText(/Giá nháp trung bình cao hơn 1 trong 4 giá tham chiếu\./),
    ).toBeVisible();
    expect(position.getByText(/EBOOST 7\.900 \(Cả ngày\)/)).toBeVisible();
    expect(screen.queryByText(/\d\/4 giá/)).toBeNull();
    const perKwh = within(screen.getByRole('region', { name: 'Lãi gộp/kWh' }));
    expect(perKwh.getByText('Điện năng')).toBeVisible();
    expect(perKwh.getByText('100 kWh')).toBeVisible();
    expect(perKwh.queryByText('Chênh lệch')).toBeNull();
    expect(perKwh.queryByText(/Điện năng 100 kWh/)).toBeNull();
  });

  describe('focus around the publish dialog', () => {
    it('Escape puts focus back on "Công bố"', async () => {
      server();
      const { user } = await evnDraft();
      await saveAndRun(user);
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      await user.click(publishBtn());
      await screen.findByRole('dialog');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(publishBtn()).toHaveFocus());
    });

    it('"Huỷ" puts focus back on "Công bố"', async () => {
      server();
      const { user } = await evnDraft();
      await saveAndRun(user);
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      await user.click(publishBtn());
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Huỷ' }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(publishBtn()).toHaveFocus());
    });

    it('closed because the draft changed: focus on the notice that says so', async () => {
      const s = server();
      const { user } = await evnDraft();
      await saveAndRun(user);
      await user.click(publishBtn());
      const dialog = within(await screen.findByRole('dialog'));
      s.setDraft({ ...s.draft()!, effective_from: vnDate(5) });
      await user.click(dialog.getByRole('button', { name: 'Công bố' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() =>
        expect(document.activeElement).toHaveTextContent(/vừa được người khác sửa/),
      );
      expect(document.activeElement).not.toBe(document.body);
    });

    it('a second click while the draft is read again opens one dialog only', async () => {
      const s = server();
      const { user } = await evnDraft();
      await saveAndRun(user);
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      const before = calls(s.seen).filter((c) => c === `GET ${TV}/41`).length;
      fireEvent.click(publishBtn());
      fireEvent.click(publishBtn());
      await screen.findByRole('dialog');
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      expect(calls(s.seen).filter((c) => c === `GET ${TV}/41`).length - before).toBe(1);
    });
  });

  it('someone else moved the date while the dialog was open: closes, no publish', async () => {
    const s = server();
    const { user } = await evnDraft();
    await saveAndRun(user);
    await user.click(publishBtn());
    const dialog = within(await screen.findByRole('dialog'));
    s.setDraft({ ...s.draft()!, effective_from: vnDate(5) });
    await user.click(dialog.getByRole('button', { name: 'Công bố' }));
    expect(await screen.findByText(/vừa được người khác sửa nên chưa công bố/)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls(s.seen).filter((c) => c === `GET ${TV}/41`)).toHaveLength(2);
    expect(calls(s.seen)).not.toContain(PUBLISH);
    expect(screen.getByLabelText('Ngày dự kiến áp dụng')).toHaveValue(vnDate(5));
  });

  it('the draft was deleted meanwhile (404 on re-read)', async () => {
    const s = server();
    const { user } = await evnDraft();
    await saveAndRun(user);
    s.setDraft(null);
    await user.click(publishBtn());
    expect(await screen.findByText('Nháp #41 đã bị xoá, không công bố được.')).toBeVisible();
    expect(calls(s.seen)).not.toContain(PUBLISH);
  });

  it.each([
    ['simulation_busy', 409, 'Có người đang chạy mô phỏng, thử lại sau vài giây.'],
    [
      'simulation_timeout',
      503,
      'Mô phỏng chạy quá lâu. Hãy thu hẹp khoảng ngày hoặc bớt số trạm rồi thử lại.',
    ],
  ])('simulation error %s', async (error, status, text) => {
    server({ [SIM]: { status, body: { error, detail: 'x' } } });
    const { user } = await evnDraft();
    await user.click(btn('Chạy mô phỏng'));
    expect(await screen.findByText(text)).toBeVisible();
    // Bound to its input: another efficiency hides it.
    fireEvent.change(screen.getByRole('textbox', { name: /Hiệu suất sạc/ }), {
      target: { value: '90' },
    });
    expect(screen.queryByText(text)).toBeNull();
  });

  it.each([
    ['effective_from_in_past', 'Ngày áp dụng không được ở quá khứ'],
    ['schedule_in_use', /đã có phiên sạc dùng nên không thay được/],
  ])('publish error %s shows on the date field', async (error, text) => {
    server({ [PUBLISH]: { status: 409, body: { error, detail: 'x' } } });
    const { user } = await evnDraft();
    await saveAndRun(user);
    await user.click(publishBtn());
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Công bố' }));
    expect(await dialog.findByText(text)).toBeVisible();
    expect(dialog.getByLabelText('Áp dụng từ ngày')).toHaveAttribute('aria-invalid', 'true');
    expect(currentPath()).toBe('/admin/pricing-lab');
  });

  it('publish conflict after the last read closes the dialog and requires another simulation', async () => {
    server({ [PUBLISH]: { status: 409, body: { error: 'tariff_draft_changed', detail: 'x' } } });
    const { user } = await evnDraft();
    await saveAndRun(user);
    await user.click(publishBtn());
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Công bố' }),
    );
    expect(await screen.findByText(/Hãy mô phỏng lại trước khi công bố/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(publishBtn()).toBeDisabled();
    expect(currentPath()).toBe('/admin/pricing-lab');
  });

  it('publish: already published by someone else, or deleted (404)', async () => {
    server({
      [PUBLISH]: { status: 409, body: { error: 'tariff_version_immutable', detail: 'x' } },
    });
    const { user } = await evnDraft();
    await saveAndRun(user);
    await user.click(publishBtn());
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Công bố' }),
    );
    expect(await screen.findByText(/đã được người khác công bố/)).toBeVisible();
    expect(screen.getByText('Nháp mới (chưa lưu)')).toBeVisible();
  });

  it('publish 404: the draft was deleted', async () => {
    server({ [PUBLISH]: { status: 404, body: { error: 'not_found', detail: 'x' } } });
    const { user } = await evnDraft();
    await saveAndRun(user);
    await user.click(publishBtn());
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Công bố' }),
    );
    expect(await screen.findByText('Nháp #41 đã bị xoá, không công bố được.')).toBeVisible();
  });

  it('a late response for an older input is ignored and does not replace the kept result', async () => {
    const s = server();
    const { user } = await evnDraft();
    await user.click(btn('Chạy mô phỏng'));
    await screen.findByRole('table', { name: 'Kết quả theo khung giờ' });
    // Hold the next simulation until released.
    const real = globalThis.fetch;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal('fetch', async (req: Request) => {
      if (req.url.endsWith('/pricing-lab/simulations')) await gate;
      return real(req);
    });
    const eff = screen.getByRole('textbox', { name: /Hiệu suất sạc/ });
    fireEvent.change(eff, { target: { value: '90' } });
    expect(screen.queryByRole('table', { name: 'Kết quả theo khung giờ' })).toBeNull();
    await user.click(btn('Chạy mô phỏng'));
    expect(screen.getByText(/Đang tính lại các phiên/)).toBeVisible();
    // Back to 95: the kept result shows again.
    fireEvent.change(eff, { target: { value: '95' } });
    expect(screen.getByRole('table', { name: 'Kết quả theo khung giờ' })).toBeVisible();
    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => expect(screen.queryByText(/Đang tính lại các phiên/)).toBeNull());
    expect(screen.getByRole('table', { name: 'Kết quả theo khung giờ' })).toBeVisible();
    fireEvent.change(eff, { target: { value: '90' } });
    // The 90 % answer came for an input no longer shown: not kept.
    expect(screen.queryByRole('table', { name: 'Kết quả theo khung giờ' })).toBeNull();
    expect(s.seen.filter((r) => r.path.endsWith('/simulations'))).toHaveLength(2);
  });

  describe('scope of the simulation against the draft', () => {
    it("a site's draft: only that one site may be simulated before publishing", async () => {
      const { seen } = server();
      const { user } = renderApp('/admin/pricing-lab', session(ADMIN));
      // The options come with the sites: wait for them before choosing.
      await screen.findByRole('option', { name: 'Giá riêng · HCM-Q3 · Trạm Q3' });
      await user.selectOptions(screen.getByRole('combobox', { name: 'Phạm vi' }), '6');
      await user.click(btn('Khung giờ EVN'));
      for (const [i, p] of ['4000', '5500', '7000', '5500', '5500'].entries()) setPrice(i + 1, p);
      await user.click(btn('Lưu nháp'));
      await screen.findByText('Đã lưu nháp #41.');
      expect(screen.getByRole('combobox', { name: 'Phạm vi' })).toBeDisabled();
      expect(screen.getByRole('checkbox', { name: 'HCM-Q3 · Trạm Q3' })).toBeChecked();
      await user.click(screen.getByRole('checkbox', { name: 'HCM-TD · Trạm Thủ Đức' }));
      await user.click(btn('Chạy mô phỏng'));
      await screen.findByRole('table', { name: 'Kết quả theo khung giờ' });
      expect(publishBtn()).toBeDisabled();
      expect(
        screen.getByText(/Đây là giá riêng của HCM-Q3 · Trạm Q3: chỉ chọn đúng trạm này/),
      ).toBeVisible();
      await user.click(screen.getByRole('checkbox', { name: 'HCM-TD · Trạm Thủ Đức' }));
      await user.click(btn('Chạy mô phỏng'));
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      const sims = seen.filter((r) => `${r.method} ${r.path}` === SIM);
      expect((sims[0]!.body as { site_ids: number[] }).site_ids).toEqual([6, 7]);
      expect((sims[1]!.body as { site_ids: number[] }).site_ids).toEqual([6]);
    });

    it('a default draft over every site: warns that a site with its own price is included', async () => {
      server();
      const { user } = await evnDraft();
      await saveAndRun(user);
      await user.click(publishBtn());
      const margin = within(
        within(await screen.findByRole('dialog')).getByLabelText('Lãi gộp dự kiến'),
      );
      expect(
        margin.getByText(/Kết quả gồm 1 trạm đang có giá riêng \(HCM-Q1 · Trạm Q1\)/),
      ).toBeVisible();
      expect(margin.queryByText(/Kết quả thiếu/)).toBeNull();
    });

    it('"Chỉ trạm dùng giá chung": no warning; dropping one warns it is missing', async () => {
      const { seen } = server();
      const { user } = await evnDraft();
      await user.click(btn('Lưu nháp'));
      await screen.findByText('Đã lưu nháp #41.');
      await user.click(btn('Chỉ trạm dùng giá chung'));
      expect(screen.getByRole('checkbox', { name: /HCM-Q1 · Trạm Q1/ })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'HCM-Q3 · Trạm Q3' })).toBeChecked();
      await user.click(btn('Chạy mô phỏng'));
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      expect(
        (seen.filter((r) => `${r.method} ${r.path}` === SIM)[0]!.body as { site_ids: number[] })
          .site_ids,
      ).toEqual([6, 7]);
      await user.click(publishBtn());
      let margin = within(
        within(await screen.findByRole('dialog')).getByLabelText('Lãi gộp dự kiến'),
      );
      expect(margin.queryByText(/Kết quả gồm|Kết quả thiếu/)).toBeNull();
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }));

      await user.click(screen.getByRole('checkbox', { name: 'HCM-TD · Trạm Thủ Đức' }));
      await user.click(btn('Chạy mô phỏng'));
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      await user.click(publishBtn());
      margin = within(within(await screen.findByRole('dialog')).getByLabelText('Lãi gộp dự kiến'));
      expect(
        margin.getByText(/Kết quả thiếu 1 trạm đang dùng giá chung \(HCM-TD · Trạm Thủ Đức\)/),
      ).toBeVisible();
    });
  });

  describe('publish dialog: sites sent, sites with sessions', () => {
    /** Saves the EVN default draft, ticks `ticks`, runs, opens the dialog; its margin block. */
    async function dialogFor(ticks: string[]) {
      const { user } = await evnDraft();
      await user.click(btn('Lưu nháp'));
      await screen.findByText('Đã lưu nháp #41.');
      for (const name of ticks) await user.click(screen.getByRole('checkbox', { name }));
      await user.click(btn('Chạy mô phỏng'));
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      await user.click(publishBtn());
      return within(within(await screen.findByRole('dialog')).getByLabelText('Lãi gộp dự kiến'));
    }

    it('every site (none ticked): never "thiếu"; a site with no session is only noted', async () => {
      server();
      const margin = await dialogFor([]);
      expect(margin.queryByText(/Kết quả thiếu/)).toBeNull();
      expect(margin.getByText('1 trạm không có phiên trong khoảng này.')).toBeVisible();
    });

    it('a ticked site with no session in the range is a note, not "thiếu"', async () => {
      server();
      const margin = await dialogFor(['HCM-Q3 · Trạm Q3', 'HCM-TD · Trạm Thủ Đức']);
      expect(margin.queryByText(/Kết quả thiếu/)).toBeNull();
      expect(margin.getByText('1 trạm không có phiên trong khoảng này.')).toBeVisible();
      expect(margin.queryByText(/Kết quả gồm/)).toBeNull();
    });

    it('part of the default-price sites ticked: warns which are missing', async () => {
      server();
      const margin = await dialogFor(['HCM-Q3 · Trạm Q3']);
      expect(
        margin.getByText(/Kết quả thiếu 1 trạm đang dùng giá chung \(HCM-TD · Trạm Thủ Đức\)/),
      ).toBeVisible();
      expect(margin.queryByText(/không có phiên/)).toBeNull();
    });

    it('"giá riêng" counts only sites in the result: sent without a session, no warning', async () => {
      server({
        [SIM]: sim({ by_site: [RESULT.by_site[1]!] }),
      });
      const margin = await dialogFor([]);
      expect(margin.queryByText(/Kết quả gồm/)).toBeNull();
      expect(margin.getByText('2 trạm không có phiên trong khoảng này.')).toBeVisible();
    });
  });

  describe('lists the default-price checks need', () => {
    const OWN_LOADING =
      'Đang tải danh sách trạm và các trạm đang áp giá riêng, chưa kiểm được phạm vi kết quả.';

    it('own prices still loading: "Chỉ trạm dùng giá chung" and "Công bố" wait, then open', async () => {
      server();
      const release = hold((r) => r.url.includes('/tariff-plans?') && r.url.includes('scope=site'));
      const { user } = await evnDraft();
      await saveAndRun(user);
      expect(btn('Chỉ trạm dùng giá chung')).toBeDisabled();
      expect(publishBtn()).toBeDisabled();
      expect(screen.getByText(OWN_LOADING)).toBeVisible();
      await release();
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      expect(btn('Chỉ trạm dùng giá chung')).toBeEnabled();
      expect(screen.queryByText(OWN_LOADING)).toBeNull();
    });

    it('own prices failed: a notice with "Tải lại"; publishing waits until they load', async () => {
      let fail = true;
      server({
        [`GET ${A}/tariff-plans`]: (q) => (fail && q.get('scope') === 'site' ? FAIL : ownList(q)),
      });
      const { user } = await evnDraft();
      await saveAndRun(user);
      const alert = await screen.findByRole('alert', { name: 'Lỗi trạm đang áp giá riêng' });
      expect(publishBtn()).toBeDisabled();
      expect(screen.getByText(/bấm "Tải lại" ở phần Mô phỏng/)).toBeVisible();
      expect(btn('Chỉ trạm dùng giá chung')).toBeDisabled();
      fail = false;
      await user.click(within(alert).getByRole('button', { name: 'Tải lại' }));
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      expect(screen.queryByRole('alert', { name: 'Lỗi trạm đang áp giá riêng' })).toBeNull();
    });

    it('sites failed: a notice with "Tải lại"; publishing a default draft waits', async () => {
      let fail = true;
      server({
        'GET /api/admin/v1/sites': () =>
          fail ? FAIL : { body: { items: SITES, total: 3, page: 1, page_size: 500 } },
      });
      const { user } = await evnDraft();
      await saveAndRun(user);
      const alert = await screen.findByRole('alert', { name: 'Lỗi danh sách trạm' });
      expect(publishBtn()).toBeDisabled();
      fail = false;
      await user.click(within(alert).getByRole('button', { name: 'Tải lại' }));
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      expect(screen.getByRole('checkbox', { name: 'HCM-Q3 · Trạm Q3' })).toBeVisible();
    });

    it("a site's draft does not depend on the own prices", async () => {
      server({ [`GET ${A}/tariff-plans`]: (q) => (q.get('scope') === 'site' ? FAIL : ownList(q)) });
      const { user } = renderApp('/admin/pricing-lab', session(ADMIN));
      await screen.findByRole('option', { name: 'Giá riêng · HCM-Q3 · Trạm Q3' });
      await user.selectOptions(screen.getByRole('combobox', { name: 'Phạm vi' }), '6');
      await user.click(btn('Khung giờ EVN'));
      for (const [i, p] of ['4000', '5500', '7000', '5500', '5500'].entries()) setPrice(i + 1, p);
      await saveAndRun(user);
      await waitFor(() => expect(publishBtn()).toBeEnabled());
      expect(screen.queryByRole('alert', { name: 'Lỗi trạm đang áp giá riêng' })).toBeNull();
    });
  });

  it('"Từ giá đang áp" waits for the new scope\'s board, then fills that scope\'s price', async () => {
    server({
      [`GET ${A}/tariff-plans/current`]: (q) =>
        q.get('site_id') === '6'
          ? {
              body: {
                site: {
                  current: {
                    ...OWN,
                    id: '12',
                    site_id: '6',
                    periods: [{ ...plan().periods[0]!, price_per_kwh_vnd: 6100 }],
                  },
                  upcoming: [],
                },
                default: { current: plan(), upcoming: [] },
                source: 'site',
              },
            }
          : { body: { site: null, default: { current: plan(), upcoming: [] }, source: null } },
    });
    const { user } = renderApp('/admin/pricing-lab', session(ADMIN));
    await waitFor(() => expect(btn('Từ giá đang áp')).toBeEnabled());
    await screen.findByRole('option', { name: 'Giá riêng · HCM-Q3 · Trạm Q3' });
    const release = hold(
      (r) => r.url.includes('/tariff-plans/current') && r.url.includes('site_id=6'),
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Phạm vi' }), '6');
    // The default board is still in `data`: it must not be offered for site 6.
    expect(btn('Từ giá đang áp')).toBeDisabled();
    expect(btn('Từ giá đang áp')).toHaveAttribute('title', 'Đang tải giá đang áp của phạm vi này');
    await release();
    await waitFor(() => expect(btn('Từ giá đang áp')).toBeEnabled());
    await user.click(btn('Từ giá đang áp'));
    expect(price(1)).toHaveValue('6100');
  });

  describe('sites of the simulation across drafts', () => {
    it("leaving a site's draft for a new one drops that site", async () => {
      server();
      const { user } = renderApp('/admin/pricing-lab', session(ADMIN));
      await screen.findByRole('option', { name: 'Giá riêng · HCM-Q3 · Trạm Q3' });
      await user.selectOptions(screen.getByRole('combobox', { name: 'Phạm vi' }), '6');
      await user.click(btn('Khung giờ EVN'));
      for (const [i, p] of ['4000', '5500', '7000', '5500', '5500'].entries()) setPrice(i + 1, p);
      await user.click(btn('Lưu nháp'));
      await screen.findByText('Đã lưu nháp #41.');
      expect(screen.getByText('Đang chọn 1 trạm')).toBeVisible();
      await user.click(btn('Tạo nháp mới'));
      expect(screen.getByText(/^Mọi trạm \(3 trạm\)/)).toBeVisible();
      expect(screen.getByRole('checkbox', { name: 'HCM-Q3 · Trạm Q3' })).not.toBeChecked();
    });

    it('saving a default draft keeps the sites ticked', async () => {
      server();
      const { user } = await evnDraft();
      await user.click(await screen.findByRole('checkbox', { name: 'HCM-Q3 · Trạm Q3' }));
      await user.click(btn('Lưu nháp'));
      await screen.findByText('Đã lưu nháp #41.');
      expect(screen.getByRole('checkbox', { name: 'HCM-Q3 · Trạm Q3' })).toBeChecked();
      expect(screen.getByText('Đang chọn 1 trạm')).toBeVisible();
    });
  });

  it('re-read finds the draft published or changed: the draft list is loaded again', async () => {
    const s = server();
    const { user } = await evnDraft();
    await saveAndRun(user);
    const lists = () => s.seen.filter((r) => r.method === 'GET' && r.path === TV).length;
    const d = s.draft()!;
    s.setDraft({
      ...d,
      periods: d.periods.map((p, i) => (i === 0 ? { ...p, price_per_kwh_vnd: 3900 } : p)),
    });
    let before = lists();
    await user.click(publishBtn());
    await screen.findByText(/vừa được người khác sửa nên chưa công bố/);
    await waitFor(() => expect(lists()).toBeGreaterThan(before));
    // Published meanwhile.
    await user.click(btn('Chạy mô phỏng'));
    await waitFor(() => expect(publishBtn()).toBeEnabled());
    s.setDraft({ ...s.draft()!, status: 'published' });
    before = lists();
    await user.click(publishBtn());
    await screen.findByText('Nháp #41 đã được người khác công bố.');
    await waitFor(() => expect(lists()).toBeGreaterThan(before));
  });

  it('no session priced: the dialog says there is no margin to estimate, and still publishes', async () => {
    server({
      [SIM]: sim({
        sessions_priced: 0,
        skipped: {
          total: 0,
          by_reason: { missing_timeline: 0, segments_inconsistent: 0, not_priceable: 0 },
        },
        by_band: [],
        by_site: [],
        totals: { ...RESULT.totals, sessions: 0 },
      }),
    });
    const { user } = await evnDraft();
    await user.click(btn('Lưu nháp'));
    await screen.findByText('Đã lưu nháp #41.');
    await user.click(btn('Chạy mô phỏng'));
    await waitFor(() => expect(publishBtn()).toBeEnabled());
    await user.click(publishBtn());
    const dialog = within(await screen.findByRole('dialog'));
    expect(
      dialog.getByText('Chưa có phiên nào để ước tính lãi gộp trong khoảng này.'),
    ).toBeVisible();
    expect(dialog.queryByText(/Lãi gộp dự kiến:/)).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Công bố' }));
    await waitFor(() => expect(currentPath()).toBe('/admin/tariffs/41'));
  });

  describe('unsaved changes in the page', () => {
    it('"Khung giờ EVN" over typed prices asks first; cancel keeps them', async () => {
      server();
      const { user } = await evnDraft();
      await user.click(btn('Khung giờ EVN'));
      const ask = within(await screen.findByRole('dialog', { name: 'Thay bằng khung giờ EVN?' }));
      await user.click(ask.getByRole('button', { name: 'Huỷ' }));
      expect(price(1)).toHaveValue('4000');
      await user.click(btn('Khung giờ EVN'));
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Thay khung giờ' }),
      );
      expect(price(1)).toHaveValue('');
    });

    it('"Tạo nháp mới" and "Mở" another draft ask while changes are unsaved', async () => {
      server();
      const { user } = await evnDraft();
      await user.click(btn('Lưu nháp'));
      await screen.findByText('Đã lưu nháp #41.');
      // Saved: no question.
      await user.click(btn('Tạo nháp mới'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('Nháp mới (chưa lưu)')).toBeVisible();
      setPrice(1, '1');
      await user.click(await screen.findByRole('button', { name: 'Mở nháp #41' }));
      const ask = within(await screen.findByRole('dialog', { name: 'Mở nháp #41?' }));
      expect(ask.getByText(/thay đổi chưa lưu/)).toBeVisible();
      await user.click(ask.getByRole('button', { name: 'Mở nháp' }));
      expect(screen.getByText('Nháp #41')).toBeVisible();
      expect(price(1)).toHaveValue('4000');
    });

    it('deleting the open draft with unsaved changes says they are lost', async () => {
      const s = server();
      const { user } = await evnDraft();
      await user.click(btn('Lưu nháp'));
      await screen.findByText('Đã lưu nháp #41.');
      setPrice(1, '9');
      await user.click(await screen.findByRole('button', { name: 'Xoá nháp #41' }));
      const ask = within(await screen.findByRole('dialog', { name: 'Xoá nháp #41?' }));
      expect(ask.getByText(/các thay đổi đó cũng mất/)).toBeVisible();
      await user.click(ask.getByRole('button', { name: 'Xoá nháp' }));
      expect(await screen.findByText('Đã xoá nháp #41.')).toBeVisible();
      expect(s.draft()).toBeNull();
      expect(screen.getByText('Nháp mới (chưa lưu)')).toBeVisible();
    });

    it('a per-day coverage problem shows on its row and blocks saving', async () => {
      const s = server();
      const { user } = await evnDraft();
      await user.selectOptions(
        screen.getByRole('combobox', { name: 'Thứ áp dụng (khung 4)' }),
        'mon_sat',
      );
      await user.click(btn('Lưu nháp'));
      expect(await screen.findAllByText(/Chồng lên khung trước|Chủ nhật/)).not.toHaveLength(0);
      expect(screen.getByText('Chủ nhật: Hở giờ: khung trước kết thúc 17:30')).toBeVisible();
      expect(calls(s.seen)).not.toContain(`POST ${TV}`);
    });
  });

  it('the menu has Pricing Lab for the Admin; the Operator neither sees nor opens it', async () => {
    server();
    const { unmount } = renderApp('/admin/pricing-lab', session(ADMIN));
    expect(await screen.findByRole('link', { name: 'Pricing Lab' })).toHaveAttribute(
      'href',
      '/admin/pricing-lab',
    );
    unmount();
    fakeCsms({});
    renderApp('/admin/pricing-lab', session(STAFF));
    await waitFor(() => expect(currentPath()).toBe('/operator'));
    expect(screen.queryByRole('link', { name: 'Pricing Lab' })).toBeNull();
  });
});
