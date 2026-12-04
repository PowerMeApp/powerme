/** T233 — "Giao dịch thanh toán" (3 tabs, filters to the CSMS) and the top-up page. */
import { screen, waitFor, within } from '@testing-library/react';
import type {
  PaymentLedgerEntry,
  PaymentRefund,
  PaymentTopUp,
  PaymentTopUpDetail,
} from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const AT = '2026-12-04T03:00:00.000Z';
const driver = { driver_id: '42', full_name: 'Nguyễn Thị Lan', phone_number: null };
const page = <T,>(items: T[], total = items.length, p = 1) => ({
  items,
  total,
  page: p,
  page_size: 20,
});
const topUp: PaymentTopUp = {
  top_up_id: '31',
  status: 'credited',
  amount_vnd: 200_000,
  points_redeemed: 50,
  points_discount_vnd: 5_000,
  amount_paid_vnd: 195_000,
  gateway_reference: 'PM-31',
  created_at: AT,
  completed_at: AT,
  exception_kind: null,
  refund_status: null,
  invoice: { status: 'issued', invoice_no: 'HD-0001', issued_at: AT },
  gateway_transaction_no: '14000031',
  driver,
};
const refund: PaymentRefund = {
  refund_id: '5',
  kind: 'top_up',
  top_up_id: '31',
  amount_vnd: 195_000,
  status: 'done',
  requested_by: '1',
  created_at: AT,
  updated_at: AT,
  failure_reason: null,
  gateway_reference: 'PM-31',
  gateway_transaction_no: '14000031',
  paid_at: AT,
  driver,
  completed_at: AT,
  gateway_refund_no: 'RF-9',
};
const entry: PaymentLedgerEntry = {
  transaction_id: '900',
  entry_no: 3,
  transaction_type: 'adjustment',
  amount_vnd: -50_000,
  balance_after_vnd: 150_000,
  session_id: null,
  top_up_id: null,
  reservation_id: null,
  adjustment_reason: 'manual',
  credit_adjustment_id: '7',
  created_at: AT,
  driver,
};
const TOP_UPS = 'GET /api/admin/v1/billing/top-ups';
const REFUNDS = 'GET /api/admin/v1/billing/refunds/all';
const LEDGER = 'GET /api/admin/v1/billing/ledger';
const lastSearch = (seen: ReturnType<typeof fakeCsms>, path: string) =>
  seen.filter((r) => r.path === path).at(-1)?.search;

describe('Giao dịch thanh toán (T233)', () => {
  it('Nạp tiền: sends date, status, points and invoice filters; back to page 1 on a filter change', async () => {
    const seen = fakeCsms({ [TOP_UPS]: { status: 200, body: page([topUp], 45) } });
    const { user: u } = renderApp('/admin/payments?from=2026-12-01&to=2026-12-03', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Lần nạp #31' }));
    expect(lastSearch(seen, '/api/admin/v1/billing/top-ups')).toBe(
      '?from=2026-12-01&to=2026-12-03&page=1&page_size=20',
    );
    expect(row.getByText('50 điểm')).toBeInTheDocument();
    expect(row.getByText('HD-0001')).toBeInTheDocument();
    expect(row.getByRole('link', { name: 'Nguyễn Thị Lan' })).toHaveAttribute(
      'href',
      '/admin/customers/42',
    );

    await u.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/top-ups')).toContain('page=2'),
    );
    await u.selectOptions(screen.getByLabelText('Trạng thái'), 'credited');
    await u.selectOptions(screen.getByLabelText('Dùng điểm'), 'true');
    await u.selectOptions(screen.getByLabelText('Hoá đơn'), 'none');
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/top-ups')).toBe(
        '?status=credited&used_points=true&invoice_status=none&from=2026-12-01&to=2026-12-03&page=1&page_size=20',
      ),
    );
    await u.type(screen.getByLabelText('Tìm'), 'lan@');
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/top-ups')).toContain('q=lan%40'),
    );
  });

  it('Nạp tiền: a row opens the top-up page', async () => {
    fakeCsms({ [TOP_UPS]: { status: 200, body: page([topUp]) } });
    const { user: u } = renderApp('/admin/payments', session(ADMIN));
    const row = await screen.findByRole('row', { name: 'Lần nạp #31' });
    await u.click(within(row).getByText('PM-31'));
    await waitFor(() => expect(currentPath()).toBe('/admin/payments/top-ups/31'));
  });

  it('Hoàn tiền: every status, status and kind filters go to /billing/refunds/all', async () => {
    const seen = fakeCsms({ [REFUNDS]: { status: 200, body: page([refund]) } });
    const { user: u } = renderApp('/admin/payments?tab=refunds&from=2026-12-01', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Hoàn tiền #5' }));
    expect(lastSearch(seen, '/api/admin/v1/billing/refunds/all')).toBe(
      '?from=2026-12-01&page=1&page_size=20',
    );
    expect(row.getByText('RF-9')).toBeInTheDocument();
    expect(row.getByText('Đã hoàn')).toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Trạng thái'), 'failed');
    await u.selectOptions(screen.getByLabelText('Loại'), 'late_payment');
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/refunds/all')).toBe(
        '?status=failed&kind=late_payment&from=2026-12-01&page=1&page_size=20',
      ),
    );
  });

  it('Sổ cái: type and reason filters go to /billing/ledger; switching tab drops the filters', async () => {
    const seen = fakeCsms({
      [LEDGER]: { status: 200, body: page([entry]) },
      [TOP_UPS]: { status: 200, body: page([]) },
    });
    const { user: u } = renderApp('/admin/payments?tab=ledger&to=2026-12-03', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Bút toán #900' }));
    expect(row.getByText('Điều chỉnh thủ công')).toBeInTheDocument();
    expect(row.getByText('-50.000 ₫')).toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Loại bút toán'), 'adjustment');
    await u.selectOptions(screen.getByLabelText('Lý do điều chỉnh'), 'manual');
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/ledger')).toBe(
        '?transaction_type=adjustment&adjustment_reason=manual&to=2026-12-03&page=1&page_size=20',
      ),
    );
    await u.click(screen.getByRole('button', { name: 'Nạp tiền' }));
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/top-ups')).toBe('?page=1&page_size=20'),
    );
    expect(screen.getByRole('link', { name: 'Giao dịch thanh toán' })).toHaveAttribute(
      'href',
      '/admin/payments',
    );
  });

  it('operator staff cannot open the screen', async () => {
    fakeCsms({});
    renderApp('/admin/payments', session(STAFF));
    await waitFor(() => expect(currentPath()).not.toBe('/admin/payments'));
  });
});

const detail = (over: Partial<PaymentTopUpDetail> = {}): PaymentTopUpDetail => ({
  top_up: {
    ...topUp,
    status: 'pending',
    driver: { ...driver, email: 'lan@powerme.test' },
    expires_at: AT,
    refunded_at: null,
    exception_reviewed_at: null,
    exception_kind: 'unresolved_04',
    late_payment: null,
  },
  recheck_eligible: true,
  status_events: [
    {
      from_status: null,
      to_status: 'pending',
      source: 'create',
      actor: { id: '42', email: 'lan@powerme.test' },
      at: '2026-12-04T02:00:00.000Z',
    },
    { from_status: 'pending', to_status: 'credited', source: 'querydr', actor: null, at: AT },
  ],
  payment_conflicts: [
    {
      id: '3',
      gateway_transaction_no: '14000099',
      amount_vnd: 10_000,
      paid_at: AT,
      source: 'ipn',
      reason: 'amount_differs',
      created_at: AT,
      reviewed_at: null,
      review_note: null,
    },
  ],
  invoice: null,
  refunds: [
    {
      ...refund,
      status_events: [
        {
          from_status: null,
          to_status: 'requested',
          source: 'admin',
          actor: { id: '1', email: 'admin@powerme.test' },
          at: AT,
        },
      ],
    },
  ],
  ledger_entries: [{ ...entry, transaction_type: 'top_up', adjustment_reason: null }],
  ...over,
});

describe('Chi tiết nạp tiền (T233)', () => {
  const DETAIL = 'GET /api/admin/v1/billing/top-ups/31';

  it('calls the detail route; Thông tin links to the customer page by driver id', async () => {
    const seen = fakeCsms({ [DETAIL]: { status: 200, body: detail() } });
    renderApp('/admin/payments/top-ups/31', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'Lần nạp #31' })).toBeInTheDocument();
    expect(seen.some((r) => r.path === '/api/admin/v1/billing/top-ups/31')).toBe(true);
    expect(screen.getByRole('link', { name: 'Nguyễn Thị Lan' })).toHaveAttribute(
      'href',
      '/admin/customers/42',
    );
    expect(screen.getByText('50 điểm (giảm 5.000 ₫)')).toBeInTheDocument();
    expect(screen.getByText('14000031')).toBeInTheDocument();
  });

  it('Cổng thanh toán: "Kiểm tra lại" uses the recheck route and shows its result', async () => {
    const routes: Parameters<typeof fakeCsms>[0] = {
      [DETAIL]: { status: 200, body: detail() },
      'POST /api/admin/v1/billing/top-ups/31/recheck': {
        status: 200,
        body: { result: 'not_paid' },
      },
    };
    const seen = fakeCsms(routes);
    const { user: u } = renderApp('/admin/payments/top-ups/31?tab=gateway', session(ADMIN));
    expect(await screen.findByRole('row', { name: /14000099/ })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Kiểm tra lại với VNPay' }));
    expect(await screen.findByText('VNPay xác nhận chưa thanh toán')).toBeInTheDocument();
    expect(seen.filter((r) => r.method === 'POST').map((r) => r.path)).toEqual([
      '/api/admin/v1/billing/top-ups/31/recheck',
    ]);
  });

  it('no recheck button when the CSMS says not eligible; tabs show history, refunds, ledger', async () => {
    fakeCsms({ [DETAIL]: { status: 200, body: detail({ recheck_eligible: false }) } });
    const { user: u } = renderApp('/admin/payments/top-ups/31?tab=gateway', session(ADMIN));
    await screen.findByRole('heading', { name: 'Lần nạp #31' });
    expect(screen.queryByRole('button', { name: 'Kiểm tra lại với VNPay' })).toBeNull();
    await u.click(screen.getByRole('tab', { name: 'Lịch sử trạng thái' }));
    const history = within(
      await screen.findByRole('table', { name: 'Lịch sử trạng thái lần nạp' }),
    );
    expect(history.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Thời điểm',
      'Thay đổi',
      'Người thực hiện',
      'Nguồn',
    ]);
    // Newest first: querydr has no person ("—"), creation is the driver's.
    const [, querydr, created] = history.getAllByRole('row');
    expect(
      within(querydr!)
        .getAllByRole('cell')
        .map((c) => c.textContent)
        .slice(2),
    ).toEqual(['—', 'Tra cứu VNPay']);
    expect(
      within(created!)
        .getAllByRole('cell')
        .map((c) => c.textContent)
        .slice(2),
    ).toEqual(['lan@powerme.test', 'Tạo mới']);
    await u.click(screen.getByRole('tab', { name: /Hoàn tiền/ }));
    const refundRow = await screen.findByRole('row', { name: 'Hoàn tiền #5' });
    expect(refundRow).toHaveTextContent('RF-9');
    expect(refundRow).toHaveTextContent('Chờ CSKH hoàn (Admin · admin@powerme.test)');
    await u.click(screen.getByRole('tab', { name: 'Hoá đơn VAT' }));
    expect(await screen.findByText('Lần nạp này chưa có hoá đơn VAT.')).toBeInTheDocument();
    await u.click(screen.getByRole('tab', { name: 'Bút toán' }));
    expect(await screen.findByRole('row', { name: 'Bút toán #900' })).toHaveTextContent('Nạp tiền');
  });

  it('404 says the top-up does not exist', async () => {
    fakeCsms({});
    renderApp('/admin/payments/top-ups/999', session(ADMIN));
    expect(await screen.findByText('Không tìm thấy lần nạp này.')).toBeInTheDocument();
  });
});
