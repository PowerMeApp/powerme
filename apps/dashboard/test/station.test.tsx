/** Station page (FE-07): its charge points with live status, links to screen 20, its revenue. */
import { screen, waitFor, within } from '@testing-library/react';
import type { OperatorChargePoint, RevenueReport } from '@powerme/shared';
import { currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const CPS = 'GET /api/operator/v1/charge-points';
const REV = 'GET /api/operator/v1/revenue';
const SITES = 'GET /api/operator/v1/sites';
const SITE_LIST = {
  status: 200,
  body: {
    items: [
      {
        id: '5',
        site_code: 'HCM-Q1',
        site_name: 'Trạm Q1',
        address: '1 Lê Lợi, Quận 1',
        status: 'active',
        latitude: 10.7,
        longitude: 106.7,
      },
      {
        id: '6',
        site_code: 'HCM-Q7',
        site_name: 'Trạm Q7',
        address: null,
        status: 'suspended',
        latitude: null,
        longitude: null,
      },
    ],
    total: 2,
    page: 1,
    page_size: 100,
  },
};
const recent = new Date(Date.now() - 20_000).toISOString();
const site = {
  id: '5',
  site_code: 'HCM-Q1',
  site_name: 'Trạm Q1',
  latitude: 10.7,
  longitude: 106.7,
};
const cp = (id: string, over: Partial<OperatorChargePoint> = {}): OperatorChargePoint => ({
  id,
  serial_number: `RH-${id}`,
  display_code: `PM-${id}`,
  model: 'D1-120',
  lifecycle: 'in_service',
  connected: true,
  is_online: true,
  last_message_at: recent,
  site,
  connectors: [
    {
      connector_id: `${id}1`,
      connector_no: 1,
      connector_type: 'ccs2',
      max_power_kw: 60,
      status: 'Charging',
      status_updated_at: recent,
      status_quality: 'fresh',
      error_code: null,
      active_session_id: '77',
    },
    {
      connector_id: `${id}2`,
      connector_no: 2,
      connector_type: 'ccs2',
      max_power_kw: 60,
      status: 'Faulted',
      status_updated_at: recent,
      status_quality: 'fresh',
      error_code: 'GroundFailure',
      active_session_id: null,
    },
  ],
  offline_card_risk: false,
  offline_card_risk_reason: null,
  ...over,
});
const page = (items: OperatorChargePoint[]) => ({
  status: 200,
  body: {
    items,
    total: items.length,
    page: 1,
    page_size: 10,
    online: items.filter((i) => i.is_online).length,
  },
});
const revenue: RevenueReport = {
  from: '2026-11-01',
  to: '2026-11-05',
  group_by: 'charge_point',
  operator_id: '1',
  currency: 'VND',
  rows: [],
  totals: {
    csms_billed_session_count: 2,
    csms_billed_energy_wh: 20_000,
    csms_billed_revenue_vnd: 90_000,
    unattributed_session_count: 0,
    unattributed_energy_wh: 0,
  },
  pending_reconciliation: { session_count: 0 },
  unsettled: { session_count: 0, by_reason: {} },
  generated_at: '2026-11-20T02:15:00Z',
};

describe('Trang trạm sạc', () => {
  it('lists the station’s charge points with status, links to screen 20, breadcrumb and revenue', async () => {
    const seen = fakeCsms({
      [CPS]: page([
        cp('11'),
        cp('12', {
          is_online: false,
          last_message_at: null,
          connectors: [
            { ...cp('12').connectors[0]!, status_quality: 'offline', active_session_id: null },
          ],
        }),
      ]),
      [REV]: { status: 200, body: revenue },
      [SITES]: SITE_LIST,
    });
    const { user } = renderApp(
      '/operator/stations/5?from=2026-11-01&to=2026-11-05',
      session(STAFF),
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm Q1' })).toBeInTheDocument();
    expect(screen.getByText(/1\/2 trụ sạc đang kết nối/)).toBeInTheDocument();
    // T173: the station's details come from the station list (T224: tab "Thông tin", the first).
    const info = within(screen.getByRole('region', { name: 'Thông tin trạm sạc' }));
    expect(info.getByText('1 Lê Lợi, Quận 1')).toBeInTheDocument();
    expect(info.getByText('1 đang kết nối · 2 tổng')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Trụ sạc/ }));
    const list = within(await screen.findByRole('tabpanel'));
    const first = within(list.getByRole('row', { name: 'Trụ sạc PM-11' }));
    expect(first.getByRole('link', { name: 'PM-11' })).toHaveAttribute(
      'href',
      '/operator/charge-points/11',
    );
    expect(first.getByText('Đang sạc')).toBeInTheDocument();
    expect(first.getByText('Lỗi · GroundFailure')).toBeInTheDocument();
    expect(first.getByText(/phiên 77/)).toBeInTheDocument();
    expect(first.getByText('Súng A')).toBeInTheDocument();
    expect(first.getByText('Súng B')).toBeInTheDocument();
    const second = within(list.getByRole('row', { name: 'Trụ sạc PM-12' }));
    expect(second.getAllByText('Mất kết nối').length).toBeGreaterThan(0);
    expect(second.getByText('chưa từng kết nối')).toBeInTheDocument();
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    expect(crumbs.getByText('Trạm Q1')).toHaveAttribute('aria-current', 'page');
    expect(seen.find((r) => r.path === '/api/operator/v1/charge-points')).toMatchObject({
      search: '?site_id=5&page=1&page_size=10',
    });
    await user.click(screen.getByRole('tab', { name: 'Doanh thu' }));
    await waitFor(() =>
      expect(seen.find((r) => r.path === '/api/operator/v1/revenue')).toMatchObject({
        search:
          '?from=2026-11-01&to=2026-11-05&group_by=charge_point&site_id=5&page=1&page_size=20',
      }),
    );
    const rev = within(screen.getByRole('tabpanel'));
    expect(await rev.findByText('90.000 ₫', { selector: '.tile-number' })).toBeInTheDocument();
    // The station report cannot be grouped by station.
    expect(
      within(rev.getByRole('combobox', { name: 'Nhóm theo' }))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Trụ sạc', 'Ngày']);
  });

  it('no search above the charge point list; the revenue filters have only the charge point box', async () => {
    fakeCsms({
      [CPS]: page([cp('11')]),
      [REV]: { status: 200, body: revenue },
      [SITES]: SITE_LIST,
    });
    const { user } = renderApp('/operator/stations/5?tab=charge-points', session(STAFF));
    const list = within(await screen.findByRole('tabpanel'));
    await list.findByRole('row', { name: 'Trụ sạc PM-11' });
    expect(list.queryByRole('searchbox')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Doanh thu' }));
    const rev = within(await screen.findByRole('tabpanel'));
    const filters = within(rev.getByRole('region', { name: 'Bộ lọc' }));
    expect(filters.getByRole('searchbox', { name: 'Tìm trụ sạc' })).toBeInTheDocument();
    expect(filters.queryByRole('searchbox', { name: 'Tìm trạm sạc' })).toBeNull();
  });

  it('"Thông tin" shows the station on the Vietmap map (view only: a click drops no pin)', async () => {
    vi.stubEnv('VITE_VIETMAP_TILE_KEY', 'test-key');
    try {
      fakeCsms({
        [CPS]: page([cp('11')]),
        [REV]: { status: 200, body: revenue },
        [SITES]: SITE_LIST,
      });
      const { user } = renderApp('/operator/stations/5', session(STAFF));
      const info = within(await screen.findByRole('region', { name: 'Thông tin trạm sạc' }));
      const map = await info.findByRole('application', { name: /^Vị trí trạm HCM-Q1 trên bản đồ/ });
      const pin = () => map.querySelector<HTMLElement>('.site-picker-pin')!;
      const before = pin().style.cssText;
      await user.click(map);
      map.focus();
      await user.keyboard('{Enter}');
      expect(pin().style.cssText).toBe(before);
      expect(
        screen.getByRole('region', { name: 'Giá và khuyến mãi của trạm' }),
      ).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects a link to a different site without requesting site data', async () => {
    const seen = fakeCsms({ [CPS]: page([]), [SITES]: SITE_LIST });
    renderApp('/operator/stations/99', session(STAFF));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Không tìm thấy trạm sạc này trong phạm vi tài khoản của bạn',
    );
    // T246: only the account's station list is read to know the station is not assigned.
    expect(
      seen.some(
        (r) =>
          r.path !== '/api/operator/v1/me' &&
          r.path !== '/api/operator/v1/summary' &&
          r.path !== '/api/operator/v1/sites',
      ),
    ).toBe(false);
    expect(screen.getByRole('link', { name: 'Về trạm được giao' })).toHaveAttribute(
      'href',
      '/operator/stations',
    );
  });

  it('a station without charge points yet still opens, with its details', async () => {
    fakeCsms({
      [CPS]: page([]),
      [SITES]: SITE_LIST,
      [REV]: { status: 200, body: revenue },
      'GET /api/operator/v1/me': { body: { ...STAFF, site_id: '6' } },
    });
    renderApp('/operator/stations/6?tab=charge-points', session(STAFF));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm Q7' })).toBeInTheDocument();
    // T224: the station's status in the header.
    expect(screen.getByText('Tạm ngừng')).toBeInTheDocument();
    expect(screen.getByText(/Trạm chưa có trụ sạc nào/)).toBeInTheDocument();
  });
});

describe('Trạm được giao', () => {
  it('one station still shows the table (no jump to the station page)', async () => {
    const one = {
      ...SITE_LIST,
      body: { ...SITE_LIST.body, items: [SITE_LIST.body.items[0]!], total: 1 },
    };
    fakeCsms({ [CPS]: page([]), [SITES]: one });
    renderApp('/operator/stations', session(STAFF));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm được giao' })).toBeVisible();
    const table = screen.getByRole('table', { name: 'Trạm được giao' });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByRole('link', { name: 'HCM-Q1' })).toHaveAttribute(
      'href',
      '/operator/stations/5',
    );
    expect(currentPath()).toBe('/operator/stations');
    // "Trạm & trụ" groups Trạm sạc and Trụ sạc in the navigation.
    expect(screen.getByRole('link', { name: 'Trụ sạc' })).toHaveAttribute(
      'href',
      '/operator/charge-points',
    );
  });
});

describe('T246: nhiều trạm được giao', () => {
  const me = { body: STAFF };

  it('"Trạm sạc" lists every assigned station in the shared table', async () => {
    fakeCsms({ [SITES]: SITE_LIST, 'GET /api/operator/v1/me': me });
    renderApp('/operator/stations', session(STAFF));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm được giao' })).toBeVisible();
    const table = screen.getByRole('table', { name: 'Trạm được giao' });
    expect(within(table).getByRole('row', { name: /HCM-Q1/ })).toBeVisible();
    expect(screen.queryByText('Đang làm việc')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'HCM-Q7' })).toHaveAttribute(
      'href',
      '/operator/stations/6',
    );
  });

  it('"Trạm sạc" searches (marks ignored), filters by status and pages 10 rows', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      ...SITE_LIST.body.items[0]!,
      id: String(10 + i),
      site_code: `HCM-${String(i + 1).padStart(2, '0')}`,
      site_name: i === 11 ? 'Trạm Thủ Đức' : `Trạm ${i + 1}`,
      status: i % 4 === 0 ? 'suspended' : 'active',
    }));
    fakeCsms({
      [SITES]: { status: 200, body: { items: many, total: 12, page: 1, page_size: 100 } },
      'GET /api/operator/v1/me': me,
    });
    const { user } = renderApp('/operator/stations', session(STAFF));
    const table = await screen.findByRole('table', { name: 'Trạm được giao' });
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(screen.getByText('Hiển thị 1–10 / 12')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    expect(screen.getByRole('link', { name: 'HCM-12' })).toBeVisible();
    await user.type(screen.getByRole('searchbox', { name: 'Tìm trạm' }), 'thu duc');
    expect(screen.getByText('Hiển thị 1–1 / 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'HCM-12' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Trạng thái' }), 'suspended');
    expect(screen.getByText('Hiển thị 1–3 / 3')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Tìm trạm' }), 'khong co');
    expect(screen.getByText('Không có trạm nào khớp ô tìm kiếm và bộ lọc.')).toBeInTheDocument();
  });

  it('no station picker in the header; no request sends X-Site-Id', async () => {
    const seen = fakeCsms({
      [CPS]: page([]),
      [SITES]: SITE_LIST,
      [REV]: { body: revenue },
      'GET /api/operator/v1/me': me,
    });
    renderApp('/operator/stations/5', session(STAFF));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm Q1' })).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Trạm đang làm việc' })).toBeNull();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((r) => r.siteId)).toBe(false);
  });

  it('any assigned station opens directly: its lists ask for site_id', async () => {
    const seen = fakeCsms({
      [CPS]: page([]),
      [SITES]: SITE_LIST,
      [REV]: { body: revenue },
      'GET /api/operator/v1/me': me,
    });
    renderApp('/operator/stations/6?tab=charge-points', session(STAFF));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm Q7' })).toBeVisible();
    await waitFor(() =>
      expect(
        seen.some(
          (r) => r.path === '/api/operator/v1/charge-points' && r.search.includes('site_id=6'),
        ),
      ).toBe(true),
    );
  });

  it('"Trụ sạc" lists every assigned station; the "Trạm" box (autocomplete) narrows to one', async () => {
    const seen = fakeCsms({ [CPS]: page([]), [SITES]: SITE_LIST });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    const box = await screen.findByRole('combobox', { name: 'Trạm' });
    await waitFor(() =>
      expect(seen.some((r) => r.path === '/api/operator/v1/charge-points')).toBe(true),
    );
    expect(
      seen
        .filter((r) => r.path === '/api/operator/v1/charge-points')
        .every((r) => !r.search.includes('site_id')),
    ).toBe(true);
    await user.click(box);
    await user.type(box, 'q7');
    expect(screen.queryByRole('option', { name: /HCM-Q1/ })).toBeNull();
    await user.click(await screen.findByRole('option', { name: /HCM-Q7 · Trạm Q7/ }));
    await waitFor(() =>
      expect(
        seen.some(
          (r) => r.path === '/api/operator/v1/charge-points' && r.search.includes('site_id=6'),
        ),
      ).toBe(true),
    );
  });

  it('home page: the "Trạm" box sends site_id to the summary; one station → no box', async () => {
    const seen = fakeCsms({ [SITES]: SITE_LIST });
    const { user } = renderApp('/operator', session(STAFF));
    expect(await screen.findByText(/cả 2 trạm được giao/)).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Trạm' }));
    await user.click(await screen.findByRole('option', { name: /HCM-Q1 · Trạm Q1/ }));
    await waitFor(() =>
      expect(
        seen.some((r) => r.path === '/api/operator/v1/summary' && r.search === '?site_id=5'),
      ).toBe(true),
    );
    expect(await screen.findByText(/dữ liệu của trạm/)).toHaveTextContent('Trạm Q1');
  });

  it('an account with one station gets no "Trạm" box', async () => {
    fakeCsms({ [CPS]: page([]) });
    renderApp('/operator/charge-points', session(STAFF));
    expect(await screen.findByRole('searchbox', { name: 'Tìm trụ sạc' })).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Trạm' })).toBeNull();
  });
});
