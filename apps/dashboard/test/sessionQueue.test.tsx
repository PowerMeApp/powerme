/** Screen 23 (FE-12, UC-OPS-05): unattributed / review queues and the Operator's decisions. */
import { screen, waitFor, within } from '@testing-library/react';
import type { ReviewSession, UnattributedSession } from '@powerme/shared';
import { fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/operator/v1/sessions';
const stoppedAt = new Date(Date.now() - 5 * 60_000).toISOString();
const unattributed = (
  id: string,
  over: Partial<UnattributedSession> = {},
): UnattributedSession => ({
  session_id: id,
  transaction_no: Number(id) + 100,
  charge_point_serial: 'RH24D1-00001',
  charge_point_id: '1',
  site_id: '5',
  site_name: 'Trạm Q1',
  connector_no: 1,
  id_tag: `TAG-${id}`,
  origin: 'rfid',
  status: 'closed',
  energy_wh: 2500,
  delivered_offline: false,
  stopped_at: stoppedAt,
  not_assignable_reason: null,
  open_records: ['card_status=unknown'],
  ...over,
});
const review: ReviewSession = {
  session_id: '7',
  transaction_no: 107,
  charge_point_serial: 'RH24D1-00001',
  charge_point_id: '1',
  site_id: '5',
  site_name: 'Trạm Q1',
  connector_no: 2,
  id_tag: 'TAG-7',
  origin: 'rfid',
  payment_mode: 'csms_billed',
  energy_wh: 12000,
  stopped: true,
  open_records: ['conflict: meter_stop_minus_start=510 series_last=1360 diff=850'],
};
const unattributedPage = {
  status: 200,
  body: {
    queue: 'unattributed',
    items: [
      unattributed('1'),
      unattributed('2', { origin: 'free_vend', not_assignable_reason: 'free_vend_not_billable' }),
    ],
    total: 2,
    page: 1,
    page_size: 10,
  },
};
const reviewPage = {
  status: 200,
  body: { queue: 'review', items: [review], total: 1, page: 1, page_size: 10 },
};

describe('Phiên cần xử lý (màn 23)', () => {
  it('lists the unattributed queue; free vend can only be closed; nav link', async () => {
    const seen = fakeCsms({ [LIST]: unattributedPage });
    renderApp('/operator/session-queue', session(STAFF));
    const row = within(await screen.findByRole('row', { name: 'Phiên #1' }));
    expect(row.getByText('TAG-1')).toBeInTheDocument();
    expect(row.getByText('2,5 kWh')).toBeInTheDocument();
    // The charge point and its station open their own pages.
    expect(row.getByRole('link', { name: 'RH24D1-00001' })).toHaveAttribute(
      'href',
      '/operator/charge-points/1',
    );
    expect(row.getByRole('link', { name: 'Trạm Q1' })).toHaveAttribute(
      'href',
      '/operator/stations/5',
    );
    // Records read as plain words; the raw detail is in the tooltip.
    expect(row.getByText('Thẻ không xác định')).toHaveAttribute('title', 'card_status=unknown');
    expect(row.getByRole('button', { name: 'Gán tài xế' })).toBeEnabled();
    const free = within(screen.getByRole('row', { name: 'Phiên #2' }));
    expect(free.getByRole('button', { name: 'Gán tài xế' })).toBeDisabled();
    expect(free.getByText(/Sạc miễn phí — không bao giờ tính tiền/)).toBeInTheDocument();
    expect(free.getByRole('button', { name: 'Đóng' })).toBeEnabled();
    expect(seen.find((r) => r.path === '/api/operator/v1/sessions')).toMatchObject({
      search: '?queue=unattributed&page=1&page_size=10',
    });
    // Top-level page: no breadcrumb; Vietnamese names.
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Trụ sạc · trạm sạc' })).toBeInTheDocument();
    expect(row.getByText(/Súng 1/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Phiên cần xử lý' })).toHaveAttribute(
      'href',
      '/operator/session-queue',
    );
    // T223: the session number opens the session page.
    expect(row.getByRole('link', { name: '#1' })).toHaveAttribute('href', '/operator/sessions/1');
    // Same number as the session list (#id); the OCPP transaction number is shown as "Mã GD".
    expect(row.getByText('Mã GD 101')).toBeInTheDocument();
  });

  it('assign: shows the selected driver and price before submitting, shows the result and refreshes', async () => {
    const seen = fakeCsms({
      [LIST]: unattributedPage,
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
    const { user } = renderApp('/operator/session-queue', session(STAFF));
    const row = within(await screen.findByRole('row', { name: 'Phiên #1' }));
    await user.click(row.getByRole('button', { name: 'Gán tài xế' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Gán phiên #1 cho tài xế' }));
    expect(dialog.getByRole('button', { name: 'Gán và tính tiền' })).toBeDisabled();
    await user.type(dialog.getByLabelText('Tài xế'), 'demo@example.test');
    await user.click(await dialog.findByRole('button', { name: /Tài xế Demo.*demo@example.test/ }));
    expect(dialog.getByText('935 ₫')).toBeInTheDocument();
    expect(dialog.getByText(/demo@example.test/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Gán và tính tiền' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('Ghi chú bắt buộc');
    await user.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Tài xế gọi điện xác nhận');
    const lists = seen.filter((r) => r.method === 'GET').length;
    await user.click(dialog.getByRole('button', { name: 'Gán và tính tiền' }));
    expect(
      await screen.findByText('Đã gán phiên #1 cho tài xế Tài xế Demo · quyết toán: đã trừ tiền'),
    ).toHaveClass('queue-note', 'ok');
    expect(screen.queryByRole('dialog')).toBeNull();
    const post = seen.find((r) => r.path === '/api/operator/v1/sessions/1/assign')!;
    expect(post).toMatchObject({
      path: '/api/operator/v1/sessions/1/assign',
      body: { driver_id: '5', expected_amount_vnd: 935, note: 'Tài xế gọi điện xác nhận' },
    });
    expect(post.body).not.toHaveProperty('operator_user_id');
    await waitFor(() =>
      expect(seen.filter((r) => r.method === 'GET').length).toBeGreaterThan(lists),
    );
  });

  it('close posts the chosen reason; a server rule error stays in the dialog', async () => {
    const seen = fakeCsms({
      [LIST]: unattributedPage,
      'POST /api/operator/v1/sessions/2/close': {
        status: 409,
        body: { error: 'already_resolved', detail: 'x' },
      },
    });
    const { user } = renderApp('/operator/session-queue', session(STAFF));
    const row = within(await screen.findByRole('row', { name: 'Phiên #2' }));
    await user.click(row.getByRole('button', { name: 'Đóng' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Đóng phiên #2 không tính tiền' }));
    await user.selectOptions(dialog.getByLabelText('Lý do'), 'free_vend_ok');
    await user.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Khuyến mãi khai trương');
    await user.click(dialog.getByRole('button', { name: 'Đóng phiên' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Phiên đã có quyết định khác');
    expect(seen.find((r) => r.method === 'POST')).toMatchObject({
      body: { reason: 'free_vend_ok', note: 'Khuyến mãi khai trương' },
    });
  });

  it('review queue: "Cần xem lại" asks for queue=review; resolve posts the verdict', async () => {
    const seen = fakeCsms({
      [LIST]: reviewPage,
      'POST /api/operator/v1/sessions/7/resolve': {
        status: 200,
        body: { session_id: '7', status: 'reconciled', records_reviewed: 1, settlement: 'pending' },
      },
    });
    const { user } = renderApp('/operator/session-queue?queue=review', session(STAFF));
    expect(await screen.findByRole('button', { name: 'Cần xem lại' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const row = within(await screen.findByRole('row', { name: 'Phiên #7' }));
    expect(row.getByText('Số đo cuối không khớp chuỗi đo')).toHaveAttribute(
      'title',
      expect.stringContaining('meter_stop_minus_start=510'),
    );
    expect(row.getByText(/Tính tiền/)).toBeInTheDocument(); // not the raw csms_billed
    expect(row.queryByText(/csms_billed/)).toBeNull();
    expect(seen.find((r) => r.path === '/api/operator/v1/sessions')).toMatchObject({
      search: '?queue=review&page=1&page_size=10',
    });
    await user.click(row.getByRole('button', { name: 'Chốt đối soát' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Chốt đối soát phiên #7' }));
    await user.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Đã xem ảnh công tơ');
    await user.click(dialog.getByRole('button', { name: 'Chốt đối soát' }));
    expect(await screen.findByText('Phiên #7 đã chốt đối soát · quyết toán: đang chờ')).toHaveClass(
      'queue-note',
      'ok',
    );
    expect(seen.find((r) => r.method === 'POST')).toMatchObject({
      body: { resolution: 'meter_confirmed', note: 'Đã xem ảnh công tơ' },
    });
  });

  it('switching queue goes back to unattributed; empty queue message', async () => {
    const seen = fakeCsms({
      [LIST]: {
        status: 200,
        body: { queue: 'review', items: [], total: 0, page: 1, page_size: 10 },
      },
    });
    const { user } = renderApp('/operator/session-queue?queue=review', session(STAFF));
    expect(await screen.findByText('Không có phiên nào cần xem lại.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Chưa gắn tài xế' }));
    await waitFor(() =>
      expect(seen.some((r) => r.search === '?queue=unattributed&page=1&page_size=10')).toBe(true),
    );
  });

  it('red count badges: menu (sessions and faults) and both queue tabs, hidden at 0', async () => {
    fakeCsms({
      [LIST]: unattributedPage,
      'GET /api/operator/v1/summary': {
        status: 200,
        body: {
          charge_points: { total: 1, online: 1, offline: 0, by_lifecycle: {} },
          connectors: { available: 1, in_use: 0, freeing_soon: 0, unavailable: 0, offline: 0 },
          open_faults: { total: 2, critical: 1, major: 1, minor: 0, none: 0 },
          sessions_to_review: 0,
          unattributed_sessions: 3,
          uncertain_starts: 0,
        },
      },
    });
    renderApp('/operator/session-queue', session(STAFF));
    const menu = within(screen.getByRole('navigation', { name: 'Vận hành' }));
    expect(await menu.findByLabelText('3 phiên cần xử lý')).toHaveClass('count-badge');
    expect(menu.getByLabelText('2 sự cố đang mở')).toHaveTextContent('2');
    const tabs = within(screen.getByRole('group', { name: 'Hàng đợi' }));
    expect(tabs.getByRole('button', { name: /Chưa gắn tài xế/ })).toHaveTextContent('3');
    // 0 waiting for review → no badge on that tab.
    expect(
      within(tabs.getByRole('button', { name: /Cần xem lại/ })).queryByRole('status'),
    ).toBeNull();
  });
});
