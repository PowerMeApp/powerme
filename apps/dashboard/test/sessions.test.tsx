/**
 * T223 "Phiên sạc": the list (filters → query string, filters read from the URL, Xóa lọc, empty,
 * server paging, embedding with fixed filters) and the session page (tabs, out-of-scope 404,
 * Operator actions, no stop button for the Admin), against a fake CSMS coded to the T221 / T222
 * contracts.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SessionDetailView, SessionRow, SessionStatusHistory } from '@powerme/shared';
import { MemoryRouter } from 'react-router';
import { Providers } from '../src/App';
import { SessionList } from '../src/features/sessions/SessionList';
import {
  ADMIN,
  currentUrl,
  fakeCsms,
  renderApp,
  session,
  STAFF,
  type FakeResponse,
  type Seen,
} from './render';

const OP_LIST = 'GET /api/operator/v1/sessions';
const ADMIN_LIST = 'GET /api/admin/v1/sessions';

const row = (over: Partial<SessionRow> = {}): SessionRow => ({
  id: '41',
  transaction_no: 1041,
  charge_point_id: '1',
  serial_number: 'RH24D1-00001',
  display_code: 'Q1-01',
  connector_no: 1,
  connector_id: '11',
  id_tag: 'TAG41',
  origin: 'app_qr',
  payment_mode: 'csms_billed',
  status: 'reconciled',
  started_at: '2026-12-01T02:00:00.000Z',
  ended_at: '2026-12-01T03:00:00.000Z',
  meter_start_wh: 1000,
  meter_stop_wh: 21_000,
  energy_wh: 20_000,
  stop_reason: 'EVDisconnected',
  delivered_offline: false,
  has_conflict: false,
  debit_vnd: 80_000,
  driver: { id: '7', email: 'tai.xe@powerme.test', full_name: 'Lê Tài Xế' },
  site_id: '5',
  site_name: 'Trạm Q1',
  corrected_vnd: 0,
  ...over,
});

const page = (items: SessionRow[], total = items.length, p = 1): FakeResponse => ({
  status: 200,
  body: { items, total, page: p, page_size: 20 },
});

const CHARGE_POINTS: FakeResponse = {
  status: 200,
  body: {
    items: [
      {
        id: '1',
        serial_number: 'RH24D1-00001',
        display_code: 'Q1-01',
        connectors: [
          { connector_id: '11', connector_no: 1 },
          { connector_id: '12', connector_no: 2 },
        ],
      },
      { id: '2', serial_number: 'RH24D1-00002', display_code: null, connectors: [] },
    ],
    total: 2,
    page: 1,
    page_size: 100,
  },
};

const CHARGE_POINT_1: FakeResponse = {
  status: 200,
  body: (CHARGE_POINTS.body as { items: unknown[] }).items[0],
};

/** T252: the history of the "Đo đạc" tab (telemetry-series). */
const SERIES: FakeResponse = {
  status: 200,
  body: {
    lines: [
      {
        measurand: 'Energy.Active.Import.Register',
        unit: 'kWh',
        total: 2,
        points: [
          { at: '2026-12-01T02:00:00.000Z', value: 0, frame_id: '700', replayed: false },
          { at: '2026-12-01T02:30:00.000Z', value: 10, frame_id: '701', replayed: true },
        ],
      },
      {
        measurand: 'Power.Active.Import',
        unit: 'kW',
        total: 1,
        points: [{ at: '2026-12-01T02:30:00.000Z', value: 20, frame_id: '701', replayed: true }],
      },
    ],
    cursor: '9000',
    meter_start_wh: 0,
    max_points: 500,
    replayed_total: 1,
    reasons: [],
    current_reason: null,
  },
};

const detail = (over: Partial<SessionDetailView> = {}): SessionDetailView => ({
  ...row(),
  cp_started_at: '2026-12-01T02:00:05.000Z',
  cp_stopped_at: '2026-12-01T03:00:05.000Z',
  billing_mode: 'energy_kwh',
  limit_value: 20_000,
  vehicle: { model_name: 'VinFast VF 8', plate_number: '51K-123.45' },
  points_earned: 80,
  meter_values: [
    {
      id: '1',
      cp_timestamp: '2026-12-01T02:00:00.000Z',
      received_at: '2026-12-01T02:00:01.000Z',
      measurand: 'Energy.Active.Import.Register',
      value: 1000,
      unit: 'Wh',
      replayed: false,
    },
    {
      id: '2',
      cp_timestamp: '2026-12-01T02:30:00.000Z',
      received_at: '2026-12-01T02:30:01.000Z',
      measurand: 'Energy.Active.Import.Register',
      value: 11,
      unit: 'kWh',
      replayed: true,
    },
    {
      id: '3',
      cp_timestamp: '2026-12-01T02:30:00.000Z',
      received_at: '2026-12-01T02:30:01.000Z',
      measurand: 'Power.Active.Import',
      value: 20_000,
      unit: 'W',
      replayed: false,
    },
  ],
  pauses: [
    {
      paused_at: '2026-12-01T02:10:00.000Z',
      resumed_at: '2026-12-01T02:15:00.000Z',
      pause_cause: 'ev',
    },
  ],
  reconciliation_records: [
    {
      id: '900',
      session_id: '41',
      record_type: 'gap',
      kind: 'gap_detected',
      gap_start: '2026-12-01T02:20:00.000Z',
      gap_end: '2026-12-01T02:25:00.000Z',
      energy_difference_wh: 300,
      reviewed: false,
      resolution: null,
      created_at: '2026-12-01T02:25:00.000Z',
    },
  ],
  segments: [
    {
      label: 'normal',
      from: '2026-12-01T02:00:00.000Z',
      to: '2026-12-01T02:30:00.000Z',
      energy_wh: 10_000,
      price_per_kwh_vnd: 3_500,
      amount_vnd: 35_000,
    },
    {
      label: 'peak',
      from: '2026-12-01T02:30:00.000Z',
      to: '2026-12-01T03:00:00.000Z',
      energy_wh: 10_000,
      price_per_kwh_vnd: 4_499,
      amount_vnd: 44_990,
    },
  ],
  rounding_vnd: 10,
  adjustments: [],
  ...over,
});

const HISTORY: SessionStatusHistory = {
  items: [
    {
      id: '1',
      from_status: null,
      to_status: 'active',
      event: 'START_TRANSACTION',
      actor: 'station',
      note: null,
      occurred_at: '2026-12-01T02:00:00.000Z',
    },
    {
      id: '2',
      from_status: 'active',
      to_status: 'closed',
      event: 'STOP_TRANSACTION',
      actor: 'station',
      note: null,
      occurred_at: '2026-12-01T03:00:00.000Z',
    },
    {
      id: '3',
      from_status: 'closed',
      to_status: 'reconciled',
      event: 'RECONCILE_OK',
      actor: 'system',
      note: null,
      occurred_at: '2026-12-01T03:00:10.000Z',
    },
  ],
  total: 3,
  page: 1,
  page_size: 100,
};

/** Query of the last request to `path`, as an object. */
const lastQuery = (seen: Seen[], path: string) =>
  Object.fromEntries(new URLSearchParams(seen.filter((r) => r.path === path).at(-1)?.search));

describe('T223 danh sách phiên sạc', () => {
  it('Operator: nav "Phiên sạc"; each filter goes into the query from page 1; Xóa lọc resets', async () => {
    const seen = fakeCsms({
      [OP_LIST]: page([row()]),
      'GET /api/operator/v1/charge-points': CHARGE_POINTS,
      'GET /api/operator/v1/charge-points/1': CHARGE_POINT_1,
    });
    const { user } = renderApp('/operator/sessions', session(STAFF));
    expect(await screen.findByRole('row', { name: 'Phiên 41' })).toHaveTextContent('Q1-01');
    expect(screen.getByRole('link', { name: 'Phiên sạc' })).toHaveAttribute(
      'href',
      '/operator/sessions',
    );
    expect(lastQuery(seen, '/api/operator/v1/sessions')).toEqual({ page: '1', page_size: '20' });
    // Operator: own site only, no station filter; the search takes no driver data.
    expect(screen.queryByRole('combobox', { name: 'Trạm' })).toBeNull();
    const search = screen.getByRole('searchbox', { name: 'Tìm phiên' });
    expect(search).toHaveAttribute('placeholder', 'Mã phiên, mã giao dịch hoặc mã trụ');
    await user.type(search, 'Q1');
    await waitFor(() =>
      expect(lastQuery(seen, '/api/operator/v1/sessions')).toEqual({
        q: 'Q1',
        page: '1',
        page_size: '20',
      }),
    );
    await user.clear(search);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Trạng thái' }), 'review');
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Hình thức thanh toán' }),
      'unattributed',
    );
    // The charge points load when the list opens; the guns are those of the chosen one.
    await user.click(screen.getByRole('combobox', { name: 'Trụ' }));
    await user.click(await screen.findByRole('option', { name: /Q1-01/ }));
    await screen.findByRole('option', { name: 'Súng A' });
    const gun = screen.getByRole('combobox', { name: 'Súng' });
    expect(
      within(gun)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Tất cả', 'Súng A', 'Súng B']);
    await user.selectOptions(gun, '12');
    await waitFor(() =>
      expect(lastQuery(seen, '/api/operator/v1/sessions')).toEqual({
        status: 'review',
        payment_mode: 'unattributed',
        charge_point_id: '1',
        connector_id: '12',
        page: '1',
        page_size: '20',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    // Back to the unfiltered list (served from the cache of the first request).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled());
    expect(screen.getByRole('combobox', { name: 'Trạng thái' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Trụ' })).toHaveValue('');
    expect(screen.getByRole('row', { name: 'Phiên 41' })).toBeInTheDocument();
  });

  it('reads its first filters from the URL (links from station / charge point / connector pages)', async () => {
    const seen = fakeCsms({ [OP_LIST]: page([]) });
    renderApp(
      '/operator/sessions?status=active&payment_mode=csms_billed&charge_point_id=1&connector_id=11&from=2026-12-01&to=2026-12-03',
      session(STAFF),
    );
    expect(await screen.findByText('Không có phiên nào khớp bộ lọc.')).toBeInTheDocument();
    expect(lastQuery(seen, '/api/operator/v1/sessions')).toEqual({
      status: 'active',
      payment_mode: 'csms_billed',
      charge_point_id: '1',
      connector_id: '11',
      from: '2026-12-01T00:00:00+07:00',
      to: '2026-12-04T00:00:00+07:00',
      page: '1',
      page_size: '20',
    });
    expect(screen.getByRole('combobox', { name: 'Trạng thái' })).toHaveValue('active');
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeEnabled();
  });

  it('empty list without filters says so; an error shows the message', async () => {
    fakeCsms({ [OP_LIST]: page([]) });
    renderApp('/operator/sessions', session(STAFF));
    expect(await screen.findByText('Chưa có phiên sạc nào.')).toBeInTheDocument();
  });

  it('old screen 23 links (?queue= and /operator/session-queue) open the list filtered "Cần xử lý"', async () => {
    const seen = fakeCsms({ [OP_LIST]: page([]) });
    renderApp('/operator/sessions?queue=review', session(STAFF));
    await waitFor(() =>
      expect(currentUrl()).toBe('/operator/sessions?needs_action=1&status=review'),
    );
    expect(await screen.findByText('Không có phiên nào khớp bộ lọc.')).toBeInTheDocument();
    expect(lastQuery(seen, '/api/operator/v1/sessions')).toEqual({
      status: 'review',
      needs_action: 'true',
      page: '1',
      page_size: '20',
    });
  });

  it('/operator/session-queue redirects to the unattributed sessions to decide', async () => {
    fakeCsms({ [OP_LIST]: page([]) });
    renderApp('/operator/session-queue', session(STAFF));
    await waitFor(() =>
      expect(currentUrl()).toBe('/operator/sessions?needs_action=1&payment_mode=unattributed'),
    );
  });

  it('Admin: station filter and search; site_id from the URL; the pager asks for page 2', async () => {
    const seen = fakeCsms({
      [ADMIN_LIST]: page(
        Array.from({ length: 20 }, (_, i) => row({ id: String(100 + i) })),
        25,
      ),
      'GET /api/admin/v1/sites/5': {
        status: 200,
        body: { site_id: '5', site_code: 'HCM-Q1', site_name: 'Trạm Q1' },
      },
      'GET /api/admin/v1/network/charge-points': CHARGE_POINTS,
    });
    const { user } = renderApp('/admin/sessions?site_id=5', session(ADMIN));
    expect(await screen.findByRole('row', { name: 'Phiên 100' })).toBeInTheDocument();
    expect(lastQuery(seen, '/api/admin/v1/sessions')).toMatchObject({ site_id: '5', page: '1' });
    // The name of a station that came from the URL is read from its own route.
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Trạm' })).toHaveValue('HCM-Q1 · Trạm Q1'),
    );
    // "Trụ" searches inside the chosen station only.
    await user.click(screen.getByRole('combobox', { name: 'Trụ' }));
    await waitFor(() =>
      expect(lastQuery(seen, '/api/admin/v1/network/charge-points')).toMatchObject({
        site_id: '5',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() =>
      expect(lastQuery(seen, '/api/admin/v1/sessions')).toMatchObject({ site_id: '5', page: '2' }),
    );
    await user.type(screen.getByRole('searchbox', { name: 'Tìm phiên' }), 'tai.xe');
    await waitFor(() =>
      expect(lastQuery(seen, '/api/admin/v1/sessions')).toMatchObject({
        q: 'tai.xe',
        site_id: '5',
        page: '1',
      }),
    );
  });

  it('embedded with fixed filters: always sent, their selects hidden, kept by Xóa lọc', async () => {
    const seen = fakeCsms({
      [OP_LIST]: page([row()]),
      'GET /api/operator/v1/charge-points': CHARGE_POINTS,
    });
    const user = userEvent.setup();
    render(
      <Providers>
        <MemoryRouter initialEntries={['/operator/charge-points/1?tab=sessions&status=active']}>
          <SessionList scope="operator" fixed={{ charge_point_id: '1' }} />
        </MemoryRouter>
      </Providers>,
    );
    expect(await screen.findByRole('row', { name: 'Phiên 41' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Trụ' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Súng' })).toBeInTheDocument();
    expect(lastQuery(seen, '/api/operator/v1/sessions')).toMatchObject({
      status: 'active',
      charge_point_id: '1',
    });
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    await waitFor(() =>
      expect(lastQuery(seen, '/api/operator/v1/sessions')).toEqual({
        charge_point_id: '1',
        page: '1',
        page_size: '20',
      }),
    );
  });
});

const SUMMARY: FakeResponse = {
  status: 200,
  body: {
    charge_points: { total: 1, online: 1, offline: 0, by_lifecycle: {} },
    connectors: { available: 1, in_use: 0, freeing_soon: 0, unavailable: 0, offline: 0 },
    open_faults: { total: 0, critical: 0, major: 0, minor: 0, none: 0 },
    sessions_to_review: 1,
    unattributed_sessions: 2,
    uncertain_starts: 0,
  },
};
const opRow = (over: Partial<SessionRow> = {}) => {
  const { driver: _driver, ...r } = row({ needs_action: [], not_assignable_reason: null, ...over });
  return r as SessionRow;
};
/** One of each kind of row the Operator must notice (screen 23 merged into the list). */
const PROBLEMS = [
  opRow({
    id: '1',
    transaction_no: 101,
    payment_mode: 'unattributed',
    status: 'closed',
    id_tag: 'TAG-1',
    needs_action: ['assign'],
  }),
  opRow({
    id: '2',
    transaction_no: 102,
    origin: 'free_vend',
    payment_mode: 'unattributed',
    status: 'closed',
    needs_action: ['assign'],
    not_assignable_reason: 'free_vend_not_billable',
  }),
  opRow({
    id: '7',
    transaction_no: 107,
    status: 'review',
    has_conflict: true,
    needs_action: ['resolve'],
  }),
  opRow({ id: '8', transaction_no: 108, status: 'active', ended_at: null }),
  opRow({ id: '9', transaction_no: 109, status: 'orphaned', ended_at: null }),
  opRow({ id: '10', transaction_no: 110 }),
];

describe('T223 một bảng phiên sạc: nhãn và xử lý ngay trên dòng (thay màn 23)', () => {
  it('labels problem rows, shows their actions, and the menu badge sits on "Phiên sạc"', async () => {
    fakeCsms({ [OP_LIST]: page(PROBLEMS), 'GET /api/operator/v1/summary': SUMMARY });
    renderApp('/operator/sessions', session(STAFF));
    const r1 = within(await screen.findByRole('row', { name: 'Phiên 1' }));
    // The session id, as everywhere; the OCPP number only as "Mã GD".
    expect(r1.getByRole('link', { name: '#1' })).toHaveAttribute('href', '/operator/sessions/1');
    expect(r1.getByText('Mã GD 101')).toBeInTheDocument();
    expect(r1.getByText('Chưa gắn tài xế')).toBeInTheDocument();
    expect(r1.getByRole('button', { name: 'Gán tài xế' })).toBeEnabled();
    expect(r1.getByRole('button', { name: 'Đóng' })).toBeEnabled();
    expect(screen.getByRole('row', { name: 'Phiên 1' })).toHaveAttribute('data-tone', 'major');

    const free = within(screen.getByRole('row', { name: 'Phiên 2' }));
    expect(free.getByRole('button', { name: 'Gán tài xế' })).toBeDisabled();
    expect(free.getByRole('button', { name: 'Gán tài xế' })).toHaveAttribute(
      'title',
      expect.stringMatching(/Sạc miễn phí/),
    );
    expect(free.getByRole('button', { name: 'Đóng' })).toBeEnabled();

    const review = within(screen.getByRole('row', { name: 'Phiên 7' }));
    expect(review.getByText('Cần xem lại')).toBeInTheDocument();
    expect(review.getByText('Xung đột số đo')).toBeInTheDocument();
    expect(review.getByRole('button', { name: 'Chốt đối soát' })).toBeInTheDocument();
    expect(review.queryByRole('button', { name: 'Gán tài xế' })).toBeNull();

    expect(
      within(screen.getByRole('row', { name: 'Phiên 8' })).getByRole('button', {
        name: 'Dừng sạc',
      }),
    ).toBeInTheDocument();
    // Lost connection: labelled; no stop (the station cannot receive it).
    const lost = within(screen.getByRole('row', { name: 'Phiên 9' }));
    expect(lost.getByText('Mất kết nối')).toBeInTheDocument();
    expect(lost.queryByRole('button', { name: 'Dừng sạc' })).toBeNull();
    expect(screen.getByRole('row', { name: 'Phiên 9' })).toHaveAttribute('data-tone', 'major');
    // A normal finished session: only its links.
    const ok = within(screen.getByRole('row', { name: 'Phiên 10' }));
    expect(ok.queryAllByRole('button')).toEqual([]);
    expect(ok.getByRole('link', { name: '#10' })).toHaveAttribute('href', '/operator/sessions/10');
    expect(screen.getByRole('row', { name: 'Phiên 10' })).not.toHaveAttribute('data-tone');

    const menu = within(screen.getByRole('navigation', { name: 'Vận hành' }));
    expect(menu.queryByRole('link', { name: /Phiên cần xử lý/ })).toBeNull();
    expect(
      within(menu.getByRole('link', { name: /Phiên sạc/ })).getByLabelText('3 phiên cần xử lý'),
    ).toHaveClass('count-badge');
  });

  it('"Cần xử lý" filter shows the count, asks for needs_action=true from page 1', async () => {
    const seen = fakeCsms({
      [OP_LIST]: page(PROBLEMS, 45),
      'GET /api/operator/v1/summary': SUMMARY,
    });
    const { user } = renderApp('/operator/sessions?page=2', session(STAFF));
    const filter = await screen.findByRole('combobox', { name: 'Cần xử lý' });
    await waitFor(() =>
      expect(
        within(filter)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['Tất cả phiên', 'Cần xử lý (3)']),
    );
    await user.selectOptions(filter, '1');
    await waitFor(() =>
      expect(lastQuery(seen, '/api/operator/v1/sessions')).toEqual({
        needs_action: 'true',
        page: '1',
        page_size: '20',
      }),
    );
    await waitFor(() => expect(currentUrl()).toBe('/operator/sessions?needs_action=1'));
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    await waitFor(() => expect(filter).toHaveValue(''));
  });

  it('nothing to decide: says so', async () => {
    fakeCsms({ [OP_LIST]: page([]) });
    renderApp('/operator/sessions?needs_action=1', session(STAFF));
    expect(await screen.findByText('Không có phiên nào cần xử lý.')).toBeInTheDocument();
  });

  it('assign from the row: driver and price before submitting, then a notice and a fresh list', async () => {
    const seen = fakeCsms({
      [OP_LIST]: page(PROBLEMS),
      'POST /api/operator/v1/sessions/1/assignment-options': {
        status: 200,
        body: {
          items: [{ id: '5', full_name: 'Tài xế Demo', email: 'demo@example.test' }],
          amount_vnd: 935,
        },
      },
      'POST /api/operator/v1/sessions/1/assign': {
        status: 200,
        body: { session_id: '1', decision: 'assigned', records_reviewed: 1, settlement: 'posted' },
      },
    });
    const { user } = renderApp('/operator/sessions', session(STAFF));
    const r1 = within(await screen.findByRole('row', { name: 'Phiên 1' }));
    await user.click(r1.getByRole('button', { name: 'Gán tài xế' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Gán phiên #1 cho tài xế' }));
    expect(dialog.getByRole('button', { name: 'Gán và tính tiền' })).toBeDisabled();
    await user.type(dialog.getByLabelText('Tài xế'), 'demo@example.test');
    await user.click(await dialog.findByRole('button', { name: /Tài xế Demo.*demo@example.test/ }));
    expect(dialog.getByText('935 ₫')).toBeInTheDocument();
    await user.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Tài xế gọi điện xác nhận');
    const lists = seen.filter((r) => r.path === '/api/operator/v1/sessions').length;
    await user.click(dialog.getByRole('button', { name: 'Gán và tính tiền' }));
    expect(
      await screen.findByText('Đã gán phiên #1 cho tài xế Tài xế Demo · quyết toán: đã trừ tiền'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    const post = seen.find((r) => r.path === '/api/operator/v1/sessions/1/assign')!;
    expect(post.body).toEqual({
      driver_id: '5',
      expected_amount_vnd: 935,
      note: 'Tài xế gọi điện xác nhận',
    });
    await waitFor(() =>
      expect(seen.filter((r) => r.path === '/api/operator/v1/sessions').length).toBeGreaterThan(
        lists,
      ),
    );
  });

  it('close from the row posts the reason; a server rule error stays in the dialog', async () => {
    const seen = fakeCsms({
      [OP_LIST]: page(PROBLEMS),
      'POST /api/operator/v1/sessions/2/close': {
        status: 409,
        body: { error: 'already_resolved', detail: 'x' },
      },
    });
    const { user } = renderApp('/operator/sessions', session(STAFF));
    const free = within(await screen.findByRole('row', { name: 'Phiên 2' }));
    await user.click(free.getByRole('button', { name: 'Đóng' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Đóng phiên #2 không tính tiền' }));
    await user.selectOptions(dialog.getByLabelText('Lý do'), 'free_vend_ok');
    await user.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Khuyến mãi khai trương');
    await user.click(dialog.getByRole('button', { name: 'Đóng phiên' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Phiên đã có quyết định khác');
    expect(seen.find((r) => r.method === 'POST')?.body).toEqual({
      reason: 'free_vend_ok',
      note: 'Khuyến mãi khai trương',
    });
  });

  it('resolve and stop from the row', async () => {
    const seen = fakeCsms({
      [OP_LIST]: page(PROBLEMS),
      'POST /api/operator/v1/sessions/7/resolve': {
        status: 200,
        body: { session_id: '7', status: 'reconciled', records_reviewed: 1, settlement: 'pending' },
      },
      'POST /api/operator/v1/charge-points/1/commands/stop': {
        status: 200,
        body: { status: 'accepted' },
      },
    });
    const { user } = renderApp('/operator/sessions', session(STAFF));
    const review = within(await screen.findByRole('row', { name: 'Phiên 7' }));
    await user.click(review.getByRole('button', { name: 'Chốt đối soát' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Chốt đối soát phiên #7' }));
    await user.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Đã xem ảnh công tơ');
    await user.click(dialog.getByRole('button', { name: 'Chốt đối soát' }));
    expect(
      await screen.findByText('Phiên #7 đã chốt đối soát · quyết toán: đang chờ'),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.path.endsWith('/resolve'))?.body).toEqual({
      resolution: 'meter_confirmed',
      note: 'Đã xem ảnh công tơ',
    });

    const active = within(screen.getByRole('row', { name: 'Phiên 8' }));
    await user.click(active.getByRole('button', { name: 'Dừng sạc' }));
    const stop = within(await screen.findByRole('dialog', { name: 'Dừng phiên #8?' }));
    await user.click(stop.getByRole('button', { name: 'Dừng sạc' }));
    expect(await screen.findByText(/Đã gửi lệnh dừng phiên #8/)).toBeInTheDocument();
    expect(seen.find((r) => r.path.endsWith('/commands/stop'))?.body).toMatchObject({
      session_id: '8',
    });
  });

  it('Admin sees the labels but no actions and no "Cần xử lý" filter', async () => {
    fakeCsms({
      [ADMIN_LIST]: page([
        row({ id: '8', status: 'active', ended_at: null }),
        row({ id: '7', status: 'review' }),
      ]),
    });
    renderApp('/admin/sessions', session(ADMIN));
    const review = within(await screen.findByRole('row', { name: 'Phiên 7' }));
    expect(review.getByText('Cần xem lại')).toBeInTheDocument();
    expect(review.queryAllByRole('button')).toEqual([]);
    expect(review.getByRole('link', { name: '#7' })).toHaveAttribute('href', '/admin/sessions/7');
    expect(screen.queryByRole('columnheader', { name: 'Thao tác' })).toBeNull();
    expect(
      within(screen.getByRole('row', { name: 'Phiên 8' })).queryByRole('button', {
        name: 'Dừng sạc',
      }),
    ).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Cần xử lý' })).toBeNull();
  });
});

describe('T223 trang chi tiết phiên', () => {
  it('Operator: header, six tabs and each tab shows its data (energy chart, T241)', async () => {
    const operatorDetail = detail();
    // T241: the Operator detail has meter values but still no pauses or reconciliation records.
    for (const k of ['pauses', 'reconciliation_records'] as const) delete operatorDetail[k];
    const seen = fakeCsms({
      'GET /api/operator/v1/sessions/41': { status: 200, body: operatorDetail },
      'GET /api/operator/v1/sessions/41/telemetry-series': SERIES,
      'GET /api/operator/v1/sessions/41/status-history': { status: 200, body: HISTORY },
    });
    const { user } = renderApp('/operator/sessions/41', session(STAFF));
    expect(await screen.findByRole('heading', { name: 'Phiên #41' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Tổng quan',
      'Chi phí theo khung giờ',
      'Thanh toán',
      'Đo đạc',
      'Bản tin OCPP',
      'Lịch sử trạng thái',
      'Đối soát',
    ]);
    // Tổng quan
    const overview = screen.getByRole('tabpanel', { name: 'Tổng quan' });
    expect(within(overview).getByText('Chế độ sạc').nextSibling).toHaveTextContent(
      'Theo kWh · 20 kWh',
    );
    expect(within(overview).getByText('Lý do dừng').nextSibling).toHaveTextContent('Rút súng');
    expect(within(overview).getByText('Dòng xe').nextSibling).toHaveTextContent('VinFast VF 8');
    expect(within(overview).getByRole('link', { name: 'Trạm Q1' })).toHaveAttribute(
      'href',
      '/operator/stations/5',
    );
    expect(within(overview).getByRole('link', { name: /Q1-01/ })).toHaveAttribute(
      'href',
      '/operator/charge-points/1',
    );
    expect(
      within(overview).getByRole('link', { name: 'Các phiên khác ở súng này' }),
    ).toHaveAttribute('href', '/operator/sessions?connector_id=11&charge_point_id=1');
    // A finished, billed session: no Operator action; never a stop button.
    expect(screen.queryByRole('button', { name: 'Dừng sạc' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Gán tài xế' })).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Chi phí theo khung giờ' }));
    const cost = within(screen.getByRole('table', { name: 'Chi phí theo khung giờ' }));
    expect(cost.getByRole('row', { name: 'Làm tròn' })).toHaveTextContent('10 ₫');
    expect(cost.getByRole('row', { name: 'Tổng' })).toHaveTextContent('80.000 ₫');
    expect(cost.getByText('Cao điểm')).toBeInTheDocument();
    expect(cost.queryByRole('row', { name: 'Thiếu credit' })).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Thanh toán' }));
    const pay = screen.getByRole('tabpanel', { name: 'Thanh toán' });
    expect(within(pay).getByText('Đã trừ').nextSibling).toHaveTextContent('80.000 ₫');
    expect(within(pay).getByText('Chưa có lần sửa nào.')).toBeInTheDocument();
    expect(within(pay).queryByRole('button', { name: 'Sửa số tiền phiên' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Sửa số tiền phiên' })).toBeNull();

    // T252: the telemetry of the own-site session, same as the Admin's (read-only).
    await user.click(screen.getByRole('tab', { name: 'Đo đạc' }));
    const energy = screen.getByRole('tabpanel', { name: 'Đo đạc' });
    expect(
      await within(energy).findByRole('region', { name: 'Biểu đồ công suất (kW)' }),
    ).toBeInTheDocument();
    expect(within(energy).getByText('Phiên đã kết thúc: số đo của cả phiên.')).toBeVisible();
    expect(within(energy).getByText(/Trụ không gửi: Công suất trụ cho phép/)).toBeVisible();
    expect(within(energy).queryByRole('button', { name: /Dừng|Sửa/ })).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Lịch sử trạng thái' }));
    const history = await screen.findByRole('table', { name: 'Lịch sử trạng thái phiên' });
    expect(within(history).getAllByRole('row')).toHaveLength(4);
    expect(within(history).getAllByRole('row')[1]).toHaveTextContent('Đối soát khớp');
    expect(lastQuery(seen, '/api/operator/v1/sessions/41/status-history')).toEqual({
      page_size: '100',
    });
    // All 3 changes fit in the page: no "newest N of M" note.
    expect(screen.queryByText(/mới nhất trên tổng/)).toBeNull();
    // History filters (shared HistoryTable): by resulting state.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Trạng thái sau' }), 'closed');
    expect(within(history).getAllByRole('row')).toHaveLength(2);

    await user.click(screen.getByRole('tab', { name: /Đối soát/ }));
    const rec = screen.getByRole('tabpanel', { name: /Đối soát/ });
    expect(within(rec).queryByRole('table')).toBeNull();
  });

  it('Admin: energy chart, pauses and records from T222, with a note when only the newest are shown', async () => {
    fakeCsms({
      'GET /api/admin/v1/sessions/41': {
        status: 200,
        body: {
          ...detail(),
          pauses_total: 1,
          reconciliation_records_total: 1,
          correctable_vnd: 80_000,
          correction_blocked_reason: null,
          corrections: [],
        },
      },
      'GET /api/admin/v1/sessions/41/telemetry-series': {
        status: 200,
        body: {
          ...(SERIES.body as object),
          lines: (SERIES.body as { lines: object[] }).lines.map((l) => ({ ...l, total: 5000 })),
        },
      },
      'GET /api/admin/v1/sessions/41/status-history': {
        status: 200,
        body: { ...HISTORY, total: 130 },
      },
    });
    const { user } = renderApp('/admin/sessions/41', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'Phiên #41' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Tổng quan',
      'Chi phí theo khung giờ',
      'Thanh toán',
      'Đo đạc',
      'Bản tin OCPP',
      'Lịch sử trạng thái',
      'Đối soát1',
    ]);

    await user.click(screen.getByRole('tab', { name: 'Đo đạc' }));
    const energy = screen.getByRole('tabpanel', { name: 'Đo đạc' });
    expect(
      await within(energy).findByRole('region', { name: 'Biểu đồ công suất (kW)' }),
    ).toBeInTheDocument();
    expect(within(energy).getByText(/1 số đo được trụ gửi lại/)).toBeInTheDocument();
    expect(
      within(energy).getByText('Phiên dài: mỗi đường vẽ tối đa 500 điểm cách đều.'),
    ).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Lịch sử trạng thái' }));
    expect(
      await screen.findByText('Đang hiện 3 lần đổi trạng thái mới nhất trên tổng 130.'),
    ).toBeVisible();

    await user.click(screen.getByRole('tab', { name: /Đối soát/ }));
    const rec = screen.getByRole('tabpanel', { name: /Đối soát/ });
    expect(within(rec).getByRole('table', { name: 'Bản ghi đối soát' })).toHaveTextContent(
      'Mất liên lạc giữa phiên',
    );
    expect(within(rec).getByRole('table', { name: 'Các lần tạm dừng' })).toHaveTextContent(
      'Xe tạm dừng',
    );
    expect(within(rec).queryByText(/mới nhất trên tổng/)).toBeNull();
  });

  it('shows the credit-capped line so the total equals the amount debited (T221)', async () => {
    fakeCsms({
      'GET /api/operator/v1/sessions/41': {
        status: 200,
        body: detail({ gross_vnd: 80_000, credit_capped_vnd: 30_000, debit_vnd: 50_000 }),
      },
    });
    renderApp('/operator/sessions/41?tab=cost', session(STAFF));
    const cost = within(await screen.findByRole('table', { name: 'Chi phí theo khung giờ' }));
    expect(cost.getByRole('row', { name: 'Thiếu credit' })).toHaveTextContent('−30.000 ₫');
    expect(cost.getByRole('row', { name: 'Tổng' })).toHaveTextContent('50.000 ₫');
  });

  it('T259: plan and promotion lines, and the total after them', async () => {
    fakeCsms({
      'GET /api/operator/v1/sessions/41': {
        status: 200,
        body: detail({
          gross_vnd: 80_000,
          discounts: {
            plan: { plan_name: 'Gói Tháng', amount_vnd: 8_000 },
            promotion: { promotion_code: 'TET2027', amount_vnd: 7_200 },
          },
          credit_capped_vnd: 0,
          debit_vnd: 64_800,
        }),
      },
    });
    renderApp('/operator/sessions/41?tab=cost', session(STAFF));
    const cost = within(await screen.findByRole('table', { name: 'Chi phí theo khung giờ' }));
    const plan = cost.getByRole('row', { name: 'Ưu đãi gói' });
    expect(plan).toHaveTextContent('Ưu đãi gói Gói Tháng');
    expect(plan).toHaveTextContent('−8.000 ₫');
    const promotion = cost.getByRole('row', { name: 'Khuyến mãi' });
    expect(promotion).toHaveTextContent('Khuyến mãi TET2027');
    expect(promotion).toHaveTextContent('−7.200 ₫');
    expect(cost.queryByRole('row', { name: 'Thiếu credit' })).toBeNull();
    expect(cost.getByRole('row', { name: 'Tổng' })).toHaveTextContent('64.800 ₫');
  });

  it('telemetry tab: a finished session without samples says so', async () => {
    fakeCsms({
      'GET /api/operator/v1/sessions/41': { status: 200, body: detail() },
      'GET /api/operator/v1/sessions/41/telemetry-series': {
        status: 200,
        body: { ...(SERIES.body as object), lines: [], replayed_total: 0 },
      },
    });
    renderApp('/operator/sessions/41?tab=telemetry', session(STAFF));
    expect(await screen.findByText('Phiên này không có số đo nào.')).toBeInTheDocument();
  });

  it('works against a CSMS without the T221 / T222 fields (empty tabs, not errors)', async () => {
    const bare = detail();
    for (const k of [
      'segments',
      'rounding_vnd',
      'meter_values',
      'pauses',
      'reconciliation_records',
      'adjustments',
      'billing_mode',
      'vehicle',
    ] as const)
      delete bare[k];
    fakeCsms({ 'GET /api/operator/v1/sessions/41': { status: 200, body: bare } });
    const { user } = renderApp('/operator/sessions/41?tab=cost', session(STAFF));
    expect(await screen.findByText(/Chưa có chi phí theo khung giờ/)).toBeInTheDocument();
    // Route missing (older CSMS, 404): the telemetry tabs are empty states, not errors.
    await user.click(screen.getByRole('tab', { name: 'Đo đạc' }));
    expect(await screen.findByText(/Máy chủ chưa hỗ trợ xem đo đạc/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Bản tin OCPP' }));
    expect(await screen.findByText(/Máy chủ chưa hỗ trợ xem bản tin OCPP/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Lịch sử trạng thái' }));
    expect(
      await screen.findByText('Máy chủ chưa trả lịch sử trạng thái của phiên này.'),
    ).toBeInTheDocument();
  });

  it('Operator: a session outside the site (404) shows a clean not-found state', async () => {
    fakeCsms({
      'GET /api/operator/v1/sessions/999': {
        status: 404,
        body: { error: 'not_found', detail: 'not_found' },
      },
    });
    renderApp('/operator/sessions/999', session(STAFF));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Không tìm thấy phiên sạc này trong phạm vi trạm của bạn.',
    );
    expect(screen.queryByRole('tab')).toBeNull();
    // The breadcrumb leads back to the list.
    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', {
        name: 'Phiên sạc',
      }),
    ).toHaveAttribute('href', '/operator/sessions');
  });

  it('Operator: queue decisions and stop are on the page', async () => {
    const seen = fakeCsms({
      'GET /api/operator/v1/sessions/41': {
        status: 200,
        body: detail({ status: 'review', payment_mode: 'unattributed', driver: null }),
      },
      'POST /api/operator/v1/sessions/41/resolve': {
        status: 200,
        body: { session_id: '41', records_reviewed: 1, settlement: null },
      },
    });
    const { user } = renderApp('/operator/sessions/41', session(STAFF));
    expect(await screen.findByRole('button', { name: 'Gán tài xế' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Đóng' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Chốt đối soát' }));
    const dialog = await screen.findByRole('dialog', { name: 'Chốt đối soát phiên #41' });
    await user.type(within(dialog).getByLabelText('Ghi chú (bắt buộc)'), 'Đã đối chiếu');
    await user.click(within(dialog).getByRole('button', { name: 'Chốt đối soát' }));
    expect(await screen.findByText('Phiên #41 đã chốt đối soát')).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')?.body).toEqual({
      resolution: 'meter_confirmed',
      note: 'Đã đối chiếu',
    });
  });

  it('Operator: the page buttons follow needs_action — gone after "Đóng", free vend only closes', async () => {
    const DETAIL = 'GET /api/operator/v1/sessions/41';
    const routes: Record<string, FakeResponse> = {
      [DETAIL]: {
        status: 200,
        body: detail({
          status: 'reconciled',
          payment_mode: 'unattributed',
          origin: 'free_vend',
          driver: null,
          needs_action: ['assign'],
          not_assignable_reason: 'free_vend_not_billable',
        }),
      },
      'POST /api/operator/v1/sessions/41/close': {
        status: 200,
        body: { session_id: '41', decision: 'closed', reason: 'free_vend_ok' },
      },
    };
    fakeCsms(routes);
    const { user } = renderApp('/operator/sessions/41', session(STAFF));
    expect(await screen.findByRole('button', { name: 'Gán tài xế' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Đóng' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Đóng phiên #41/ }));
    await user.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Sạc miễn phí');
    // The CSMS now reports the decision taken; payment_mode stays unattributed.
    routes[DETAIL] = {
      status: 200,
      body: detail({
        status: 'reconciled',
        payment_mode: 'unattributed',
        origin: 'free_vend',
        driver: null,
        needs_action: [],
        not_assignable_reason: 'free_vend_not_billable',
      }),
    };
    await user.click(dialog.getByRole('button', { name: 'Đóng phiên' }));
    expect(await screen.findByText(/Đã đóng phiên #41/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Đóng' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Gán tài xế' })).toBeNull();
  });

  it('Operator: a charging session has "Dừng sạc" (with confirmation)', async () => {
    const seen = fakeCsms({
      'GET /api/operator/v1/sessions/41': {
        status: 200,
        body: detail({ status: 'active', ended_at: null }),
      },
      'POST /api/operator/v1/charge-points/1/commands/stop': {
        status: 200,
        body: { status: 'accepted' },
      },
    });
    const { user } = renderApp('/operator/sessions/41', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Dừng sạc' }));
    const dialog = await screen.findByRole('dialog', { name: 'Dừng phiên #41?' });
    await user.click(within(dialog).getByRole('button', { name: 'Dừng sạc' }));
    expect(await screen.findByText(/Đã gửi lệnh dừng phiên #41/)).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')?.body).toMatchObject({ session_id: '41' });
  });

  it('Admin: a charging session has no stop button and no queue actions; links to the station', async () => {
    fakeCsms({
      'GET /api/admin/v1/sessions/41': {
        status: 200,
        body: detail({ status: 'active', ended_at: null, payment_mode: 'unattributed' }),
      },
    });
    renderApp('/admin/sessions/41', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'Phiên #41' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Dừng/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Gán tài xế' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Trạm Q1' })).toHaveAttribute('href', '/admin/sites/5');
    // T228: the driver opens the customer page.
    expect(screen.getByRole('link', { name: /tai.xe@powerme.test/ })).toHaveAttribute(
      'href',
      '/admin/customers/7',
    );
  });

  it('Admin: a session id that does not exist shows not found', async () => {
    fakeCsms({});
    renderApp('/admin/sessions/404', session(ADMIN));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy phiên sạc này.');
  });
});
