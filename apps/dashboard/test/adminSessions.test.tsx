/**
 * "Phiên sạc" (admin, T151 → T223): search on the list, then the session page's "Thanh toán" tab
 * with the session credit correction, against a fake CSMS.
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { AdminSessionDetail, AdminSessionItem, CreditCorrectionResult } from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session, type FakeResponse } from './render';

const LIST = 'GET /api/admin/v1/sessions';
const DETAIL = 'GET /api/admin/v1/sessions/41';
const POST = 'POST /api/admin/v1/sessions/41/credit-corrections';
const PAYMENT = '/admin/sessions/41?tab=payment';
const NOTE = 'Trụ báo sai kWh, trả lại theo biên bản';

const item = (over: Partial<AdminSessionItem> = {}): AdminSessionItem => ({
  id: '41',
  transaction_no: 1041,
  charge_point_id: '3',
  serial_number: 'RHDC120K-D1-00003',
  connector_no: 1,
  id_tag: 'TAG41',
  origin: 'rfid',
  payment_mode: 'csms_billed',
  status: 'reconciled',
  started_at: '2026-11-30T02:00:00.000Z',
  ended_at: '2026-11-30T03:00:00.000Z',
  meter_start_wh: 0,
  meter_stop_wh: 20_000,
  energy_wh: 20_000,
  stop_reason: null,
  delivered_offline: false,
  debit_vnd: 80_000,
  driver: { id: '7', email: 'tai.xe@powerme.test' },
  site_id: '2',
  site_name: 'Trạm Quận 1',
  corrected_vnd: 0,
  idle_fee_vnd: null,
  idle_minutes: null,
  ...over,
});

const detail = (over: Partial<AdminSessionDetail> = {}): AdminSessionDetail => ({
  ...item(),
  cp_started_at: '2026-11-30T02:00:00.000Z',
  cp_stopped_at: '2026-11-30T03:00:00.000Z',
  points_earned: 80,
  correctable_vnd: 50_000,
  correction_blocked_reason: null,
  corrections: [
    {
      id: '900',
      created_at: '2026-11-30T05:00:00.000Z',
      amount_vnd: 30_000,
      balance_after_vnd: 150_000,
      created_by: { id: '1', email: 'admin@powerme.test' },
      note: 'Lần sửa trước',
      points_reversed: 30,
      points_not_reversed: 0,
    },
  ],
  ...over,
  corrected_vnd: over.corrected_vnd ?? 30_000,
});

const result = (over: Partial<CreditCorrectionResult> = {}): CreditCorrectionResult => ({
  id: '901',
  session_id: '41',
  amount_vnd: 20_000,
  balance_after_vnd: 170_000,
  points_reversed: 5,
  points_not_reversed: 15,
  corrected_vnd: 50_000,
  correctable_vnd: 30_000,
  created_by: { id: '1', email: 'admin@powerme.test' },
  note: NOTE,
  created_at: '2026-12-01T05:00:00.000Z',
  ...over,
});

function setup(extra: Record<string, FakeResponse | 'network'> = {}, path = PAYMENT) {
  const routes: Record<string, FakeResponse | 'network'> = {
    [LIST]: { status: 200, body: { items: [item()], total: 1, page: 1, page_size: 50 } },
    [DETAIL]: { status: 200, body: detail() },
    ...extra,
  };
  const seen = fakeCsms(routes);
  return { routes, seen, ...renderApp(path, session(ADMIN)) };
}

async function openForm(user: ReturnType<typeof setup>['user']) {
  await user.click(await screen.findByRole('button', { name: 'Sửa số tiền phiên' }));
  return screen.getByRole('region', { name: 'Sửa số tiền phiên' });
}

describe('T151 Phiên sạc (admin)', () => {
  it('TC-F06-16 menu Admin có "Phiên sạc"; tìm theo email gửi q sau khi gõ', async () => {
    const { seen, user } = setup({}, '/admin/sessions');
    expect(await screen.findByRole('link', { name: 'Phiên sạc' })).toHaveAttribute(
      'href',
      '/admin/sessions',
    );
    expect(await screen.findByRole('row', { name: 'Phiên 41' })).toHaveTextContent(
      'tai.xe@powerme.test',
    );
    await user.type(screen.getByRole('searchbox', { name: 'Tìm phiên' }), 'Tai.Xe');
    await waitFor(() =>
      expect(seen.filter((r) => r.path === '/api/admin/v1/sessions').at(-1)?.search).toBe(
        '?q=Tai.Xe&page=1&page_size=20',
      ),
    );
  });

  it('TC-F06-16 chi tiết: số đã trừ / đã sửa / còn sửa được và các lần sửa', async () => {
    const { user } = setup({}, '/admin/sessions');
    // The row opens the session page; its "Thanh toán" tab holds the money.
    await user.click(
      within(await screen.findByRole('row', { name: 'Phiên 41' })).getByRole('link', {
        name: 'Xem',
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Phiên #41' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Thanh toán' }));
    const sheet = await screen.findByRole('tabpanel', { name: 'Thanh toán' });
    const correctable = await within(sheet).findByText('Còn sửa được');
    expect(correctable.nextSibling).toHaveTextContent('50.000 ₫');
    const rows = within(within(sheet).getByRole('table', { name: 'Các lần sửa' })).getAllByRole(
      'row',
    );
    expect(rows[1]).toHaveTextContent('Lần sửa trước');
    expect(rows[1]).toHaveTextContent('admin@powerme.test');
  });

  it('TC-F06-16 nút sửa khoá khi không còn sửa được, kèm lý do', async () => {
    setup({
      [DETAIL]: {
        status: 200,
        body: detail({ correctable_vnd: 0, correction_blocked_reason: 'account_closed' }),
      },
    });
    expect(await screen.findByRole('button', { name: 'Sửa số tiền phiên' })).toBeDisabled();
    expect(screen.getByText(/Ví tài xế đã đóng/)).toBeInTheDocument();
  });

  it('TC-F06-16 form chặn số tiền vượt số còn sửa được và ghi chú ngắn, không gửi gì', async () => {
    const { seen, user } = setup();
    const form = await openForm(user);
    await user.type(within(form).getByLabelText(/Số tiền trả lại/), '50001');
    await user.type(within(form).getByLabelText('Ghi chú (lý do sửa)'), 'ngắn');
    await user.click(within(form).getByRole('button', { name: 'Tiếp tục' }));
    expect(within(form).getByLabelText(/Số tiền trả lại/)).toHaveAttribute('aria-invalid', 'true');
    expect(within(form).getByText(/Tối đa 50\.000 ₫/)).toBeInTheDocument();
    expect(within(form).getByText(/Ghi chú 10–500 ký tự/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Xác nhận sửa số tiền phiên' })).toBeNull();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
  });

  it('TC-F06-09 xác nhận ghi rõ số tiền và tài xế; gửi kèm Idempotency-Key, thử lại sau lỗi mạng dùng lại key; hiện cảnh báo điểm', async () => {
    const { routes, seen, user } = setup({ [POST]: 'network' });
    const form = await openForm(user);
    await user.type(within(form).getByLabelText(/Số tiền trả lại/), '20.000');
    await user.type(within(form).getByLabelText('Ghi chú (lý do sửa)'), `  ${NOTE}  `);
    await user.click(within(form).getByRole('button', { name: 'Tiếp tục' }));
    const confirm = await screen.findByRole('dialog', { name: 'Xác nhận sửa số tiền phiên' });
    expect(confirm).toHaveTextContent('20.000 ₫');
    expect(confirm).toHaveTextContent('tai.xe@powerme.test');
    await user.click(within(confirm).getByRole('button', { name: 'Trả lại tiền' }));
    await waitFor(() => expect(seen.filter((r) => r.method === 'POST')).toHaveLength(1));

    routes[POST] = { status: 201, body: result() };
    routes[DETAIL] = {
      status: 200,
      body: detail({ corrected_vnd: 50_000, correctable_vnd: 30_000 }),
    };
    await user.click(within(form).getByRole('button', { name: 'Tiếp tục' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Xác nhận sửa số tiền phiên' })).getByRole(
        'button',
        { name: 'Trả lại tiền' },
      ),
    );

    expect(await screen.findByText(/15 điểm của phiên không trừ được/)).toBeInTheDocument();
    const posts = seen.filter((r) => r.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[0]!.idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{8,64}$/);
    expect(posts[1]!.idempotencyKey).toBe(posts[0]!.idempotencyKey);
    expect(posts[1]!.body).toEqual({ amount_vnd: 20_000, note: NOTE });
    await waitFor(() =>
      expect(screen.getByText('Còn sửa được').nextSibling).toHaveTextContent('30.000 ₫'),
    );
  });

  it('TC-F06-16 lỗi 409 hiện thông báo tiếng Việt theo mã', async () => {
    const { user } = setup({
      [POST]: { status: 409, body: { error: 'correction_exceeds_debit', detail: 'x' } },
    });
    const form = await openForm(user);
    await user.type(within(form).getByLabelText(/Số tiền trả lại/), '1000');
    await user.type(within(form).getByLabelText('Ghi chú (lý do sửa)'), NOTE);
    await user.click(within(form).getByRole('button', { name: 'Tiếp tục' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Xác nhận sửa số tiền phiên' })).getByRole(
        'button',
        { name: 'Trả lại tiền' },
      ),
    );
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      /Tổng số tiền sửa vượt số đã trừ/,
    );
  });
});
