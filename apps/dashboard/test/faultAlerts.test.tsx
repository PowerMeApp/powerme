/** Screen 21 — Fault Alerts (FE-04b, D38–D42) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { OperatorFault, WaitingFaultReport } from '@powerme/shared';
import { kindLabel } from '../src/features/alerts/FaultRow';
import { WAITING_HINT } from '../src/features/alerts/WaitingReports';
import { ADMIN, fakeCsms, renderApp, session, STAFF } from './render';

const base: OperatorFault = {
  id: '7',
  event_no: 1007,
  kind: 'faulted',
  charge_point_id: '1',
  charge_point_serial: 'RH24D1-00001',
  station_name: 'Tram sac demo Quan 1',
  connector_no: 1,
  error_code: 'GroundFailure',
  severity: 'critical',
  hint: 'Lỗi chạm đất: KHÔNG Reset từ xa nhiều lần.',
  status: 'acknowledged',
  raised_at: '2026-11-13T02:00:00Z',
  acknowledged_at: '2026-11-13T02:01:00Z',
  resolved_at: null,
  reset: null,
  charge_point_online: true,
  report_count: 0,
  allowed_actions: ['reset', 'close'],
};
const offline: OperatorFault = {
  ...base,
  id: '8',
  event_no: 1008,
  kind: 'offline',
  connector_no: 0,
  error_code: 'Offline',
  severity: 'major',
  status: 'raised',
  charge_point_online: false,
  allowed_actions: ['acknowledge'],
};
const report: OperatorFault = {
  ...base,
  report_count: 2,
  id: '9',
  event_no: 1009,
  kind: 'driver_report',
  connector_no: 2,
  error_code: null,
  severity: 'minor',
  status: 'raised',
  allowed_actions: ['acknowledge'],
};
const LIST = 'GET /api/operator/v1/faults';
const DETAIL = 'GET /api/operator/v1/faults/7';
const detail = {
  ...base,
  source: 'ocpp',
  site_id: '3',
  connector_id: '12',
  session: {
    id: '501',
    started_at: '2026-11-13T01:30:00Z',
    stopped_at: '2026-11-13T02:00:01Z',
    stop_reason: 'Other',
  },
  acknowledged_by: 'Staff Demo',
  status_event: {
    status: 'Faulted',
    error_code: 'GroundFailure',
    vendor_error_code: 'E-104',
    info: 'Ro dien vo trụ',
    cp_timestamp: '2026-11-13T01:59:58Z',
    received_at: '2026-11-13T02:00:00Z',
  },
  reports: [
    {
      report_no: 31,
      driver_id: null,
      connector_no: 1,
      description: 'Cắm súng vào thì trụ kêu bíp và tắt màn hình.\nThử 2 lần vẫn vậy.',
      reported_at: '2026-11-13T02:03:00Z',
      cleared_at: null,
    },
    {
      report_no: 32,
      driver_id: null,
      connector_no: 1,
      description: 'Súng 1 không sạc được',
      reported_at: '2026-11-13T02:05:00Z',
      cleared_at: null,
    },
  ],
  resets: [
    {
      command_id: '55',
      type: 'Soft',
      status: 'accepted',
      requested_at: '2026-11-13T02:06:00Z',
      sent_at: '2026-11-13T02:06:00Z',
      responded_at: '2026-11-13T02:06:01Z',
      requested_by: 'Staff Demo',
      error: 'Trụ vẫn báo lỗi sau khởi động lại',
    },
  ],
  timeline: [
    { at: '2026-11-13T02:00:00Z', event: 'raised' },
    { at: '2026-11-13T02:01:00Z', event: 'acknowledged' },
    { at: '2026-11-13T02:06:00Z', event: 'reset' },
  ],
};
const WAITING = 'GET /api/operator/v1/fault-reports';
const waiting = (...items: WaitingFaultReport[]) => ({
  status: 200,
  body: { items, total: items.length, page: 1, page_size: 10 },
});
const pending: WaitingFaultReport = {
  connector_id: '12',
  charge_point_id: '1',
  charge_point_serial: 'RH24D1-00001',
  display_code: 'PM-D1-HCM-0001',
  station_name: 'Tram sac demo Quan 1',
  connector_no: 2,
  connector_status: 'Available',
  driver_count: 1,
  report_count: 1,
  first_reported_at: '2026-11-13T02:00:00Z',
  last_reported_at: '2026-11-13T02:00:00Z',
  expires_at: '2026-11-13T04:00:00Z',
  latest_description: 'Cắm súng vào xe không nhận',
  latest_report_id: '12',
};
const RESET = 'POST /api/operator/v1/faults/7/reset';
const list = (...faults: OperatorFault[]) => ({
  status: 200,
  body: { items: faults, total: faults.length, page: 1, page_size: 10 },
});
/** Fake list endpoint that answers whatever page was asked (`total` read on every call). */
function pagedCsms(items: OperatorFault[], total: () => number) {
  const seen = fakeCsms({});
  const record = globalThis.fetch as unknown as (r: Request) => Promise<Response>;
  globalThis.fetch = (async (r: Request) => {
    const response = await record(r);
    if (!new URL(r.url).pathname.endsWith('/operator/v1/faults')) return response;
    const page = Number(new URL(r.url).searchParams.get('page') ?? 1);
    return new Response(JSON.stringify({ items, total: total(), page, page_size: 10 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return seen;
}
const open = () => renderApp('/operator/faults', session(STAFF));
const alert = (no: number) => screen.findByRole('row', { name: `Sự cố #${no}` });

describe('Cảnh báo sự cố (màn 21)', () => {
  it('lists the three kinds with labels; buttons only from allowed_actions; nav link', async () => {
    const seen = fakeCsms({ [LIST]: list(base, offline, report) });
    open();
    expect(await screen.findByText('Trụ báo lỗi · GroundFailure · Súng A')).toBeInTheDocument();
    expect(screen.getByText('Mất kết nối · toàn trụ sạc')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(screen.getByText('Tài xế báo lỗi · Súng B')).toBeInTheDocument();
    expect(kindLabel({ ...report, error_code: 'GroundFailure' })).toBe(
      'Tài xế báo lỗi · GroundFailure · Súng B',
    );
    expect(screen.getByText('2 tài xế báo lỗi')).toBeInTheDocument();
    const a = within(await alert(1007));
    expect(a.getByRole('button', { name: 'Khởi động lại' })).toBeInTheDocument();
    expect(a.getByRole('button', { name: 'Đóng' })).toBeInTheDocument();
    expect(a.queryByRole('button', { name: 'Xác nhận' })).toBeNull();
    const o = within(await alert(1008));
    expect(o.getByRole('button', { name: 'Xác nhận' })).toBeInTheDocument();
    expect(o.getByText('Trụ sạc mất kết nối')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cảnh báo sự cố' })).toBeInTheDocument();
    // D41 (FE-05): the serial opens Charge Point Detail.
    expect(a.getByRole('link', { name: 'RH24D1-00001' })).toHaveAttribute(
      'href',
      '/operator/charge-points/1',
    );
    expect(seen.find((r) => r.path === '/api/operator/v1/faults')).toMatchObject({
      search: '?status=open&page=1&page_size=10',
      authorization: 'Bearer token-10',
    });
  });

  it('status filters refetch from page 1; empty states', async () => {
    const seen = fakeCsms({ [LIST]: list() });
    const { user } = open();
    expect(await screen.findByText(/Không có cảnh báo/)).toBeInTheDocument();
    for (const [label, status] of [
      ['Đang khởi động lại', 'resetting'],
      ['Đã xử lý', 'resolved'],
      ['Tất cả', 'all'],
    ] as const) {
      await user.selectOptions(screen.getByRole('combobox', { name: 'Trạng thái' }), label);
      await waitFor(() =>
        expect(seen.some((r) => r.search === `?status=${status}&page=1&page_size=10`)).toBe(true),
      );
    }
    expect(screen.getByRole('combobox', { name: 'Trạng thái' })).toHaveValue('all');
    const statusBox = within(screen.getByRole('combobox', { name: 'Trạng thái' }));
    expect(statusBox.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Đang mở',
      'Mới',
      'Đã xác nhận',
      'Đang khởi động lại',
      'Đã xử lý',
      'Tất cả',
    ]);
    expect(await screen.findByText('Không có sự cố ở trạng thái này.')).toBeInTheDocument();
  });

  it('the charge point filter sends charge_point_id from page 1', async () => {
    const seen = fakeCsms({
      [LIST]: list(),
      'GET /api/operator/v1/charge-points': {
        status: 200,
        body: {
          items: [{ id: '3', serial_number: 'RH-3', display_code: 'PM-D1-HCM-0003' }],
          total: 1,
          page: 1,
          page_size: 100,
        },
      },
    });
    const { user } = open();
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Trụ sạc' }),
      await screen.findByRole('option', { name: 'PM-D1-HCM-0003' }),
    );
    await waitFor(() =>
      expect(
        seen.some((r) => r.search === '?status=open&page=1&page_size=10&charge_point_id=3'),
      ).toBe(true),
    );
    expect(seen.find((r) => r.path === '/api/operator/v1/charge-points')!.search).toBe(
      '?page=1&page_size=100',
    );
  });

  it('table with pager: range, next page sends page=2, ends disabled', async () => {
    const seen = pagedCsms([base, offline], () => 12);
    const { user } = open();
    expect(await screen.findByRole('columnheader', { name: 'Trạng thái' })).toBeInTheDocument();
    expect(screen.getByText('Hiển thị 1–2 / 12')).toBeInTheDocument();
    expect(screen.getByText('Trang 1 / 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '‹ Trước' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() =>
      expect(seen.some((r) => r.search === '?status=open&page=2&page_size=10')).toBe(true),
    );
    expect(await screen.findByText('Trang 2 / 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sau ›' })).toBeDisabled();
    expect(await screen.findByText('Hiển thị 11–12 / 12')).toBeInTheDocument();
  });

  it('a page past the end (rows left the filter) falls back to the last page', async () => {
    let total = 12;
    const seen = pagedCsms([base], () => total);
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Sau ›' }));
    expect(await screen.findByText('Trang 2 / 2')).toBeInTheDocument();
    // Closing the last row of page 2 refetches; the list now fits on one page.
    total = 10;
    const before = seen.length;
    await user.click(within(await alert(1007)).getByRole('button', { name: 'Đóng' }));
    await user.click(screen.getByRole('button', { name: 'Đóng sự cố' }));
    expect(await screen.findByText('Trang 1 / 1')).toBeInTheDocument();
    // Page 1 is refetched after the close (it also feeds the open count on the view switch).
    expect(
      seen
        .slice(before)
        .some(
          (r) =>
            r.path === '/api/operator/v1/faults' && r.search === '?status=open&page=1&page_size=10',
        ),
    ).toBe(true);
  });

  it('Reset sends Soft by default', async () => {
    const seen = fakeCsms({
      [LIST]: list(base),
      [RESET]: {
        status: 200,
        body: {
          fault_id: '7',
          command_id: '3',
          reset_status: 'Accepted',
          fault_status: 'resetting',
          forced: false,
        },
      },
    });
    const { user } = open();
    await user.click(within(await alert(1007)).getByRole('button', { name: 'Khởi động lại' }));
    const dialog = screen.getByRole('dialog', { name: 'Khởi động lại RH24D1-00001?' });
    expect(within(dialog).getByRole('radio', { name: 'Khởi động lại phần mềm' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Gửi lệnh' }));
    expect(await screen.findByText('Trụ sạc nhận lệnh khởi động lại phần mềm')).toBeInTheDocument();
    expect(seen.find((r) => r.path.endsWith('/reset'))?.body).toEqual({ type: 'Soft' });
  });

  it('409 sessions_active → second confirmation listing the sessions → resend with force', async () => {
    let calls = 0;
    const seen = fakeCsms({ [LIST]: list(base) });
    const fetchFake = globalThis.fetch as unknown as (r: Request) => Promise<Response>;
    globalThis.fetch = (async (r: Request) => {
      if (r.method === 'POST' && r.url.endsWith('/reset') && calls++ === 0) {
        await fetchFake(r);
        return new Response(
          JSON.stringify({
            error: 'sessions_active',
            detail: 'x',
            sessions: [{ connector_no: 2, session_id: '55' }],
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (r.method === 'POST' && r.url.endsWith('/reset')) {
        await fetchFake(r);
        return new Response(
          JSON.stringify({
            fault_id: '7',
            command_id: '4',
            reset_status: 'Accepted',
            fault_status: 'resetting',
            forced: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return fetchFake(r);
    }) as typeof fetch;
    const { user } = open();
    await user.click(within(await alert(1007)).getByRole('button', { name: 'Khởi động lại' }));
    await user.click(screen.getByRole('radio', { name: /toàn trụ/ }));
    await user.click(screen.getByRole('button', { name: 'Gửi lệnh' }));
    const second = await screen.findByRole('dialog', { name: 'RH24D1-00001 đang có phiên sạc' });
    expect(within(second).getByText('Súng B — phiên 55')).toBeInTheDocument();
    await user.click(within(second).getByRole('button', { name: 'Vẫn gửi lệnh' }));
    expect(
      await screen.findByText('Trụ sạc nhận lệnh khởi động lại toàn trụ (đã cắt phiên đang sạc)'),
    ).toBeInTheDocument();
    expect(seen.filter((r) => r.path.endsWith('/reset')).map((r) => r.body)).toEqual([
      { type: 'Hard' },
      { type: 'Hard', force: true },
    ]);
  });

  it.each([
    [502, 'station_error', 'Trụ sạc không trả lời lệnh khởi động lại hợp lệ'],
    [409, 'station_offline', 'Trụ sạc đang mất kết nối, không gửi được lệnh khởi động lại'],
  ])('%s %s → Vietnamese message on the alert', async (status, error, text) => {
    fakeCsms({
      [LIST]: list(base),
      [WAITING]: waiting(),
      [RESET]: { status, body: { error, detail: error } },
    });
    const { user } = open();
    await user.click(within(await alert(1007)).getByRole('button', { name: 'Khởi động lại' }));
    await user.click(screen.getByRole('button', { name: 'Gửi lệnh' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a resetting fault shows the countdown and no action buttons', async () => {
    const deadline = new Date(Date.now() + 90_000).toISOString();
    fakeCsms({
      [LIST]: list({
        ...base,
        status: 'resetting',
        reset: { command_id: '3', status: 'accepted', deadline },
        allowed_actions: [],
      }),
    });
    open();
    const a = within(await alert(1007));
    expect(a.getByText(/Chờ súng hoạt động lại · còn (89|90) s/)).toBeInTheDocument();
    expect(a.queryByRole('button')).toBeNull();
  });

  it('one table area: switch Sự cố ↔ Báo cáo chờ xác minh, open count only on Sự cố', async () => {
    const seen = fakeCsms({
      [LIST]: list(base, offline),
      [WAITING]: waiting(pending),
      'POST /api/operator/v1/fault-reports/12/reject': { status: 200, body: { id: '12' } },
    });
    const { user } = open();
    const views = within(await screen.findByRole('group', { name: 'Danh sách' }));
    const faults = views.getByRole('button', { name: /Sự cố/ });
    const reports = views.getByRole('button', { name: /Báo cáo chờ xác minh/ });
    expect(faults).toHaveAttribute('aria-pressed', 'true');
    expect(await views.findByRole('status', { name: '2 sự cố đang mở' })).toBeInTheDocument();
    // No red count on the waiting view: there is nothing to act on there.
    expect(views.queryByRole('status', { name: /báo cáo chờ xác minh/ })).toBeNull();
    // Faults first; the waiting rows are not shown until switched.
    expect(await alert(1007)).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /PM-D1-HCM-0001/ })).toBeNull();

    await user.click(reports);
    expect(reports).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('row', { name: 'Sự cố #1007' })).toBeNull();
    expect(screen.getByText(new RegExp(WAITING_HINT))).toBeVisible();
    const row = await screen.findByRole('row', { name: /PM-D1-HCM-0001/ });
    expect(row).toHaveTextContent('Súng B');
    expect(row).toHaveTextContent('Cắm súng vào xe không nhận');
    expect(row).toHaveTextContent('1/2');
    expect(within(row).getByRole('link', { name: 'PM-D1-HCM-0001' })).toHaveAttribute(
      'href',
      '/operator/charge-points/1',
    );
    await user.click(within(row).getByRole('button', { name: 'Từ chối' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Từ chối báo cáo này?' }));
    expect(dialog.getByText('Cắm súng vào xe không nhận')).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Từ chối' }));
    await waitFor(() =>
      expect(seen).toContainEqual(
        expect.objectContaining({
          method: 'POST',
          path: '/api/operator/v1/fault-reports/12/reject',
        }),
      ),
    );
    expect(seen.find((r) => r.path === '/api/operator/v1/fault-reports')?.search).toBe(
      '?status=waiting&page=1&page_size=10',
    );

    await user.click(faults);
    expect(await alert(1007)).toBeInTheDocument();
  });

  it('Mức độ filter sends severity from page 1; empty state names the severity', async () => {
    const seen = fakeCsms({ [LIST]: list(), [WAITING]: waiting() });
    const { user } = open();
    await screen.findByText('Không có cảnh báo. Mọi súng đang hoạt động bình thường.');
    await user.selectOptions(screen.getByLabelText('Mức độ'), 'Nghiêm trọng');
    expect(await screen.findByText('Không có sự cố ở mức độ này.')).toBeInTheDocument();
    expect(seen.filter((r) => r.path === '/api/operator/v1/faults').at(-1)?.search).toBe(
      '?status=open&page=1&page_size=10&severity=critical',
    );
  });

  it('Báo cáo chờ xác minh: pager shown like the fault table', async () => {
    fakeCsms({ [LIST]: list(), [WAITING]: waiting(pending) });
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: /Báo cáo chờ xác minh/ }));
    const pager = await screen.findByRole('navigation', { name: 'Phân trang báo cáo chờ' });
    expect(pager).toHaveTextContent('Trang 1 / 1');
  });

  it('Báo cáo chờ xác minh: empty state, no count on the switch', async () => {
    fakeCsms({ [LIST]: list(), [WAITING]: waiting() });
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: /Báo cáo chờ xác minh/ }));
    expect(await screen.findByText('Không có báo cáo nào đang chờ.')).toBeVisible();
    expect(screen.queryByRole('status', { name: /báo cáo chờ xác minh/ })).toBeNull();
  });

  it('the event number is a link to the fault detail page', async () => {
    fakeCsms({ [LIST]: list(base) });
    open();
    const link = within(await alert(1007)).getByRole('link', { name: '#1007' });
    expect(link).toHaveAttribute('href', '/operator/faults/7');
  });

  it('detail page: tabs like the other detail pages, with counts; each tab shows its part and links', async () => {
    const seen = fakeCsms({ [DETAIL]: { status: 200, body: detail } });
    const { user } = renderApp('/operator/faults/7', session(STAFF));
    expect(await screen.findByRole('heading', { name: 'Sự cố #1007', level: 1 })).toBeVisible();
    const tabs = within(screen.getByRole('tablist', { name: 'Thông tin sự cố' }));
    expect(tabs.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Tổng quan',
      'Trụ sạc báo',
      'Phiên sạc bị ảnh hưởng',
      'Báo cáo của tài xế2',
      'Khởi động lại1',
      'Diễn biến',
    ]);
    const open = async (name: RegExp) => {
      await user.click(tabs.getByRole('tab', { name }));
      return within(screen.getByRole('tabpanel'));
    };
    const href = (name: string | RegExp) => screen.getByRole('link', { name }).getAttribute('href');

    // Tổng quan (default): where it is, as links; who acknowledged it.
    expect(screen.getByText('Trụ sạc tự báo')).toBeInTheDocument();
    expect(screen.getByText(/Staff Demo/, { selector: 'dd' })).toBeInTheDocument();
    expect(href('RH24D1-00001')).toBe('/operator/charge-points/1');
    expect(href('Súng A')).toBe('/operator/charge-points/1?gun=12');
    expect(href('Tram sac demo Quan 1')).toBe('/operator/stations/3');
    expect(href('Xem tab Sự cố của trụ sạc')).toBe('/operator/charge-points/1?tab=faults');
    expect(screen.queryByText('E-104')).toBeNull(); // other tabs are not mounted

    let panel = await open(/^Trụ sạc báo/);
    expect(panel.getByText('E-104')).toBeInTheDocument();
    expect(panel.getByText('Ro dien vo trụ')).toBeInTheDocument();

    panel = await open(/^Phiên sạc bị ảnh hưởng/);
    expect(panel.getByRole('link', { name: '#501' })).toHaveAttribute(
      'href',
      '/operator/sessions/501',
    );

    // Every driver report in full, multi-line text kept; no driver link for an Operator.
    panel = await open(/^Báo cáo của tài xế/);
    expect(panel.getByText(/Thử 2 lần vẫn vậy/)).toBeInTheDocument();
    expect(panel.getByText('Súng 1 không sạc được')).toBeInTheDocument();
    expect(panel.queryByRole('link', { name: 'Xem tài xế' })).toBeNull();

    // Reset result with the CSMS note.
    panel = await open(/^Khởi động lại/);
    expect(panel.getByText('Trụ đã nhận')).toBeInTheDocument();
    expect(panel.getByText('Trụ vẫn báo lỗi sau khởi động lại')).toBeInTheDocument();
    expect(panel.getByRole('link', { name: 'Mọi lệnh đã gửi tới trụ sạc' })).toHaveAttribute(
      'href',
      '/operator/charge-points/1?tab=commands',
    );

    panel = await open(/^Diễn biến/);
    expect(panel.getByText(/Gửi lệnh khởi động lại/)).toBeInTheDocument();

    expect(
      within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', {
        name: 'Cảnh báo sự cố',
      }),
    ).toHaveAttribute('href', '/operator/faults');
    // Operator actions from allowed_actions, in the header (stay on every tab).
    expect(screen.getByRole('button', { name: 'Khởi động lại' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Đóng' })).toBeVisible();
    expect(seen.some((r) => r.path === '/api/operator/v1/faults/7')).toBe(true);
  });

  it('detail page opens the tab named in ?tab= (a link or a reload keeps it)', async () => {
    fakeCsms({ [DETAIL]: { status: 200, body: detail } });
    renderApp('/operator/faults/7?tab=resets', session(STAFF));
    expect(await screen.findByText('Trụ vẫn báo lỗi sau khởi động lại')).toBeVisible();
    expect(screen.getByRole('tab', { name: /^Khởi động lại/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('detail page acknowledges from the header and shows the result under it', async () => {
    const seen = fakeCsms({
      [DETAIL]: {
        status: 200,
        body: {
          ...detail,
          status: 'raised',
          acknowledged_at: null,
          allowed_actions: ['acknowledge'],
        },
      },
      'POST /api/operator/v1/faults/7/acknowledge': {
        status: 200,
        body: { id: '7', status: 'acknowledged' },
      },
    });
    const { user } = renderApp('/operator/faults/7', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Xác nhận' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Xác nhận' }));
    expect(await screen.findByText('Đã xác nhận sự cố #1007')).toBeVisible();
    expect(seen.some((r) => r.method === 'POST' && r.path.endsWith('/faults/7/acknowledge'))).toBe(
      true,
    );
  });

  it('detail page of an offline fault says the charge point sent no error code', async () => {
    fakeCsms({
      'GET /api/operator/v1/faults/8': {
        status: 200,
        body: {
          ...offline,
          source: 'ocpp',
          site_id: '3',
          connector_id: null,
          session: null,
          acknowledged_by: null,
          status_event: null,
          reports: [],
          resets: [],
          timeline: [{ at: '2026-11-13T02:00:00Z', event: 'raised' }],
        },
      },
    });
    const { user } = renderApp('/operator/faults/8', session(STAFF));
    expect(await screen.findByText('Toàn trụ sạc')).toBeVisible();
    // No count badge on empty tabs.
    expect(screen.getByRole('tab', { name: 'Báo cáo của tài xế' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Khởi động lại' })).toBeInTheDocument();
    const show = async (tab: string, text: string | RegExp) => {
      await user.click(screen.getByRole('tab', { name: tab }));
      expect(within(screen.getByRole('tabpanel')).getByText(text)).toBeVisible();
    };
    await show('Trụ sạc báo', 'Trụ sạc mất kết nối nên không gửi mã lỗi.');
    await show('Phiên sạc bị ảnh hưởng', /Không có phiên sạc nào đang chạy/);
    await show('Báo cáo của tài xế', 'Không có báo cáo của tài xế.');
    await show('Khởi động lại', 'Chưa gửi lệnh khởi động lại.');
  });

  it('detail page of another site: not found in your stations', async () => {
    fakeCsms({ [DETAIL]: { status: 404, body: { code: 'fault_not_found' } } });
    renderApp('/operator/faults/7', session(STAFF));
    expect(
      await screen.findByText('Không tìm thấy sự cố này trong phạm vi trạm của bạn.'),
    ).toBeVisible();
  });

  it('Admin detail page is read-only, links stay in the Admin area, driver link shown', async () => {
    fakeCsms({
      'GET /api/admin/v1/faults/7': {
        status: 200,
        body: {
          ...detail,
          allowed_actions: [],
          reports: detail.reports.map((r) => ({ ...r, driver_id: '44' })),
        },
      },
    });
    const { user } = renderApp('/admin/faults/7', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'Sự cố #1007', level: 1 })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Khởi động lại|Đóng|Xác nhận/ })).toBeNull();
    const overview = within(screen.getByRole('tabpanel'));
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(overview.getByRole('link', { name: 'RH24D1-00001' })).toHaveAttribute(
      'href',
      '/admin/charge-points/1',
    );
    // The Admin has no fault list: the trail goes through the charge point's Sự cố tab.
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    expect(crumbs.getByRole('link', { name: 'Trụ sạc' })).toHaveAttribute(
      'href',
      '/admin/charge-points',
    );
    expect(crumbs.getByRole('link', { name: 'RH24D1-00001' })).toHaveAttribute(
      'href',
      '/admin/charge-points/1?tab=faults',
    );
    expect(href('Tram sac demo Quan 1')).toBe('/admin/sites/3');
    await user.click(screen.getByRole('tab', { name: /^Phiên sạc bị ảnh hưởng/ }));
    expect(href('#501')).toBe('/admin/sessions/501');
    await user.click(screen.getByRole('tab', { name: /^Báo cáo của tài xế/ }));
    expect(screen.getAllByRole('link', { name: 'Xem tài xế' })[0]).toHaveAttribute(
      'href',
      '/admin/customers/44',
    );
  });
});
