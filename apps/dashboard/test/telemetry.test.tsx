/**
 * T252 — Session Telemetry Inspector (UI-51, UC-OPS-14, FR-26, BR-P75/P76) against a fake CSMS and
 * a fake WebSocket: the "Đo đạc" tab (history, live samples, reconnect with the cursor, power-limit
 * reason, frame panel) and the "Bản tin OCPP" tab; plus the model that merges live samples.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import type { SessionRow, SessionTelemetrySeries } from '@powerme/shared';
import { mergeLive, liveValue } from '../src/features/telemetry/model';
import { telemetryUrl } from '../src/features/telemetry/useLiveTelemetry';
import { ADMIN, fakeCsms, renderApp, session, STAFF } from './render';

/** Stands in for the browser WebSocket; tests open, feed and drop it. */
class FakeSocket {
  static all: FakeSocket[] = [];
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  open() {
    act(() => this.onopen?.());
  }
  push(cursor: string, samples: object[]) {
    act(() => this.onmessage?.({ data: JSON.stringify({ type: 'telemetry', cursor, samples }) }));
  }
  drop(code = 1006) {
    act(() => this.onclose?.({ code }));
  }
}
const last = () => FakeSocket.all.at(-1)!;

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
});

const detail = (over: Partial<SessionRow> = {}) => ({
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
  status: 'active',
  started_at: '2026-12-24T02:00:00.000Z',
  ended_at: null,
  meter_start_wh: 1000,
  meter_stop_wh: null,
  energy_wh: null,
  stop_reason: null,
  delivered_offline: false,
  has_conflict: false,
  debit_vnd: null,
  driver: null,
  site_id: '5',
  site_name: 'Trạm Q1',
  corrected_vnd: 0,
  ...over,
});

const point = (at: string, value: number, frame: string) => ({
  at,
  value,
  frame_id: frame,
  replayed: false,
});
const SERIES: SessionTelemetrySeries = {
  lines: [
    {
      measurand: 'Power.Active.Import',
      unit: 'kW',
      total: 2,
      points: [
        point('2026-12-24T02:00:10.000Z', 50, '700'),
        point('2026-12-24T02:00:20.000Z', 48, '701'),
      ],
    },
    {
      measurand: 'Power.Offered',
      unit: 'kW',
      total: 2,
      points: [
        point('2026-12-24T02:00:10.000Z', 60, '700'),
        point('2026-12-24T02:00:20.000Z', 60, '701'),
      ],
    },
    {
      measurand: 'SoC',
      unit: '%',
      total: 2,
      points: [
        point('2026-12-24T02:00:10.000Z', 40, '700'),
        point('2026-12-24T02:00:20.000Z', 41, '701'),
      ],
    },
  ],
  cursor: '9000',
  meter_start_wh: 1000,
  max_points: 500,
  replayed_total: 0,
  reasons: [],
  current_reason: null,
};
const live = (
  id: string,
  at: string,
  measurand: string,
  value: number,
  unit: string,
  extra = {},
) => ({
  id,
  cp_timestamp: at,
  received_at: at,
  measurand,
  value: String(value),
  unit,
  phase: null,
  replayed: false,
  message_log_id: '702',
  power_limit_reason: null,
  ...extra,
});
const FRAME = {
  id: '700',
  direction: 'in',
  message_type: 2,
  unique_id: 'u-700',
  action: 'MeterValues',
  cp_timestamp: '2026-12-24T02:00:10.000Z',
  received_at: '2026-12-24T02:00:10.500Z',
  replayed: false,
  validation_error: null,
};
const routes = (scope: 'operator' | 'admin', status = 'active', extra = {}) => ({
  [`GET /api/${scope}/v1/sessions/41`]: { body: detail({ status }) },
  [`GET /api/${scope}/v1/sessions/41/telemetry-series`]: { body: SERIES },
  [`GET /api/${scope}/v1/sessions/41/ocpp-frames/700`]: {
    body: {
      frame: {
        ...FRAME,
        raw: [2, 'u-700', 'MeterValues', { connectorId: 1, transactionId: 1041, meterValue: [] }],
      },
      pair: { ...FRAME, id: '7001', direction: 'out', message_type: 3, raw: [3, 'u-700', {}] },
    },
  },
  ...extra,
});

describe('Đo đạc (UI-51)', () => {
  it('a running session: history first, then live samples from the cursor; reconnect resumes', async () => {
    fakeCsms(routes('operator'));
    renderApp('/operator/sessions/41?tab=telemetry', session(STAFF));
    const tab = within(await screen.findByRole('tabpanel', { name: 'Đo đạc' }));
    expect(await tab.findByRole('region', { name: 'Biểu đồ công suất (kW)' })).toBeInTheDocument();
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    expect(last().url).toBe(telemetryUrl('operator', '41'));
    last().open();
    // The token and the cursor of the history go in the first message.
    expect(last().sent).toEqual([{ token: 'token-10', after: '9000' }]);
    expect(tab.queryByText('Trực tiếp')).toBeNull();
    last().push('9999', []);
    last().push('9999', [
      live('9001', '2026-12-24T02:00:30.000Z', 'Power.Active.Import', 30000, 'W'),
    ]);
    expect(tab.queryByText('Trực tiếp')).toBeNull();
    const table = () => within(tab.getByRole('table', { name: 'Số đo của biểu đồ' }));
    expect(table().getAllByRole('row')).toHaveLength(3); // header + 2 samples
    last().push('9002', [
      live('9001', '2026-12-24T02:00:30.000Z', 'Power.Active.Import', 30000, 'W', {
        power_limit_reason: 'station_sharing_power',
      }),
      live('9002', '2026-12-24T02:00:30.000Z', 'Power.Offered', 30, 'kW'),
    ]);
    await waitFor(() => expect(table().getAllByRole('row')).toHaveLength(4));
    expect(tab.getByText('Trực tiếp')).toBeInTheDocument();
    // Newest first, in kW whatever unit the charger used.
    expect(table().getAllByRole('row')[1]).toHaveTextContent('30');
    expect(tab.getByLabelText('Lý do giảm công suất')).toHaveTextContent(
      'Trụ đang chia công suất cho phiên khác',
    );
    expect(tab.getByRole('table', { name: 'Lý do giảm công suất theo thời gian' })).toBeVisible();
    // The network drops: it says so and reconnects after a second with the newest cursor.
    last().drop(1006);
    expect(tab.getByText('Mất kết nối, đang nối lại…')).toBeInTheDocument();
    await waitFor(() => expect(FakeSocket.all).toHaveLength(2), { timeout: 2500 });
    last().open();
    expect(last().sent).toEqual([{ token: 'token-10', after: '9002' }]);
    expect(tab.queryByText('Trực tiếp')).toBeNull();
  });

  it('preserves reconnect backoff when a socket opens and drops before any sample', async () => {
    fakeCsms(routes('operator'));
    renderApp('/operator/sessions/41?tab=telemetry', session(STAFF));
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    last().open();
    last().drop();
    await waitFor(() => expect(FakeSocket.all).toHaveLength(2), { timeout: 2500 });
    const timer = vi.spyOn(globalThis, 'setTimeout');
    try {
      last().open();
      last().drop();
      expect(timer).toHaveBeenCalledWith(expect.any(Function), 2000);
      expect(screen.queryByText('Trực tiếp')).toBeNull();
    } finally {
      timer.mockRestore();
    }
  });

  it('an expired login: renews the token, then reconnects with the new one', async () => {
    fakeCsms(
      routes('admin', 'active', {
        'POST /api/auth/v1/refresh': {
          body: {
            access_token: 'token-renewed',
            token_type: 'Bearer',
            expires_in: 900,
            refresh_token: 'refresh-2',
            refresh_expires_in: 86400,
          },
        },
      }),
    );
    // The access token is about to expire; a refresh token is there.
    renderApp('/admin/sessions/41?tab=telemetry', {
      ...session(ADMIN, 10_000),
      refreshToken: 'refresh-1',
      refreshExpiresAt: Date.now() + 86_400_000,
    });
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    last().open();
    expect(last().sent).toEqual([{ token: 'token-renewed', after: '9000' }]);
  });

  it('a refusal (1008) with a valid login says live data is not available', async () => {
    fakeCsms(routes('operator'));
    renderApp('/operator/sessions/41?tab=telemetry', session(STAFF));
    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    last().open();
    last().drop(1008);
    expect(await screen.findByText('Không nhận được dữ liệu trực tiếp')).toBeInTheDocument();
    expect(screen.getByText(/Không mở được kết nối trực tiếp/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 1200));
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('a finished session: no socket; groups to pick; a row opens its frame with the reply', async () => {
    // Even if the series still carries the last reason (cached before the session ended).
    fakeCsms(
      routes('admin', 'reconciled', {
        'GET /api/admin/v1/sessions/41/telemetry-series': {
          body: { ...SERIES, current_reason: 'battery_nearly_full' },
        },
      }),
    );
    const { user } = renderApp('/admin/sessions/41?tab=telemetry', session(ADMIN));
    const tab = within(await screen.findByRole('tabpanel', { name: 'Đo đạc' }));
    expect(await tab.findByText('Phiên đã kết thúc: số đo của cả phiên.')).toBeVisible();
    expect(FakeSocket.all).toHaveLength(0);
    // The gun is out: no "current" power limit badge, even if the last sample had one.
    expect(tab.queryByLabelText('Lý do giảm công suất')).toBeNull();
    expect(tab.getByText(/Trụ không gửi: Điện năng đã sạc, Dòng điện nhận/)).toBeVisible();
    // Power and SoC were sent: two charts to pick from.
    await user.click(tab.getByRole('radio', { name: 'Mức pin' }));
    expect(tab.getByRole('region', { name: 'Biểu đồ mức pin (%)' })).toBeInTheDocument();
    const rows = within(tab.getByRole('table', { name: 'Số đo của biểu đồ' })).getAllByRole('row');
    await user.click(within(rows[2]!).getByRole('button', { name: 'Xem bản tin' }));
    const panel = within(await screen.findByRole('dialog', { name: 'MeterValues · Yêu cầu' }));
    expect(await panel.findByLabelText('Nội dung bản tin OCPP')).toHaveTextContent(
      '"transactionId": 1041',
    );
    expect(panel.getByText('Trụ → CSMS')).toBeInTheDocument();
    expect(panel.getByRole('region', { name: 'Trả lời tương ứng' })).toBeInTheDocument();
    expect(panel.getByText('Mã thẻ (idTag) được che, chỉ còn 4 ký tự cuối.')).toBeInTheDocument();
  });
});

describe('Bản tin OCPP (UI-51)', () => {
  it('lists the frames of the session, filters by action on the server, opens one', async () => {
    const FRAMES = 'GET /api/operator/v1/sessions/41/ocpp-frames';
    const pageOf = (items: object[]) => ({
      body: {
        items,
        total: items.length,
        page: 1,
        page_size: 50,
        actions: ['MeterValues', 'StartTransaction'],
      },
    });
    const all = pageOf([
      FRAME,
      { ...FRAME, id: '7001', direction: 'out', message_type: 3, replayed: true },
    ]);
    const table: Record<string, unknown> = routes('operator', 'reconciled', { [FRAMES]: all });
    const seen = fakeCsms(table as Parameters<typeof fakeCsms>[0]);
    const { user } = renderApp('/operator/sessions/41?tab=ocpp', session(STAFF));
    const tab = within(await screen.findByRole('tabpanel', { name: 'Bản tin OCPP' }));
    const reply = within(await tab.findByRole('row', { name: 'Bản tin 7001' }));
    expect(reply.getByText('CSMS → Trụ')).toBeInTheDocument();
    expect(reply.getByText('Trả lời')).toBeInTheDocument();
    expect(reply.getByText('Gửi lại sau khi nối lại')).toBeInTheDocument();
    // The filter asks the CSMS (fakeCsms reads the table on each request).
    table[FRAMES] = pageOf([
      { ...FRAME, id: '690', action: 'StartTransaction', unique_id: 'u-690' },
    ]);
    await user.selectOptions(tab.getByLabelText('Loại bản tin'), 'StartTransaction');
    expect(await tab.findByRole('row', { name: 'Bản tin 690' })).toBeInTheDocument();
    expect(seen.filter((r) => r.path === FRAMES.slice(4)).at(-1)!.search).toBe(
      '?page=1&page_size=50&action=StartTransaction',
    );
    table[FRAMES] = all;
    await user.selectOptions(tab.getByLabelText('Loại bản tin'), '');
    await user.click(
      within(await tab.findByRole('row', { name: 'Bản tin 700' })).getByRole('button', {
        name: 'MeterValues',
      }),
    );
    expect(await screen.findByRole('dialog', { name: 'MeterValues · Yêu cầu' })).toBeVisible();
  });
});

describe('T252 model', () => {
  it('converts live samples like the CSMS and keeps the reason of the newest power sample', () => {
    const s = (m: string, v: number, unit: string | null, extra = {}) =>
      live('1', '2026-12-24T02:01:00.000Z', m, v, unit as string, { unit, ...extra });
    expect(liveValue(s('Energy.Active.Import.Register', 3, 'kWh'), 1000)).toBe(2);
    expect(liveValue(s('Power.Active.Import', 45000, null), 0)).toBe(45);
    expect(liveValue(s('Temperature', 212, 'Fahrenheit'), 0)).toBe(100);
    expect(liveValue(s('Voltage', 5, 'kV'), 0)).toBeNull();
    const merged = mergeLive(SERIES, [
      s('Voltage', 400, 'V'),
      s('Current.Import', 100, 'A', { phase: 'L1' }), // a phase is not the charger's total
      s('Power.Active.Import', 20, 'kW', { power_limit_reason: 'battery_nearly_full' }),
    ]);
    expect(merged.lines.map((l) => [l.measurand, l.total])).toEqual([
      ['Power.Active.Import', 3],
      ['Power.Offered', 2],
      ['Voltage', 1],
      ['SoC', 2],
    ]);
    expect(merged.current_reason).toBe('battery_nearly_full');
    expect(merged.reasons).toHaveLength(1);
    expect(mergeLive(SERIES, [])).toBe(SERIES);
  });
});
