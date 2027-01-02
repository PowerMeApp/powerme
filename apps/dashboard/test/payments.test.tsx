/**
 * T233 — "Giao dịch thanh toán" (3 tabs, filters to the CSMS) and the top-up page; T233b — the
 * refund page and the ledger driver filter.
 */
import { screen, waitFor, within } from '@testing-library/react';
import type {
  PaymentLedgerEntry,
  PaymentRefund,
  PaymentRefundDetail,
  PaymentTopUp,
  PaymentTopUpDetail,
} from '@powerme/shared';
import { ADMIN, currentPath, currentUrl, fakeCsms, renderApp, session, STAFF } from './render';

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
    // Old /admin/payments lands on the tabs of "Doanh thu & giao dịch" (nhóm "Tài chính").
    expect(currentPath()).toBe('/admin/revenue');
    expect(screen.getByRole('link', { name: 'Doanh thu & giao dịch' })).toHaveAttribute(
      'href',
      '/admin/revenue',
    );
  });

  it('T259 Sổ cái: phí gói thành viên có nhãn và lọc được', async () => {
    const fee = { ...entry, transaction_type: 'subscription_fee', adjustment_reason: null };
    const seen = fakeCsms({ [LEDGER]: { status: 200, body: page([fee]) } });
    const { user: u } = renderApp('/admin/payments?tab=ledger', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Bút toán #900' }));
    expect(row.getByText('Phí gói thành viên')).toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Loại bút toán'), 'Phí gói thành viên');
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/ledger')).toContain(
        'transaction_type=subscription_fee',
      ),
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

const refundDetail = (over: Partial<PaymentRefundDetail> = {}): PaymentRefundDetail => ({
  refund: { ...refund, driver: { ...driver, email: 'l**@powerme.test' } },
  requester: { id: '1', email: 'admin@powerme.test' },
  top_up: {
    top_up_id: '31',
    status: 'refunded',
    amount_vnd: 200_000,
    amount_paid_vnd: 195_000,
    gateway_reference: 'PM-31',
    gateway_transaction_no: '14000031',
    created_at: AT,
    completed_at: AT,
  },
  closure: null,
  status_events: [
    {
      from_status: null,
      to_status: 'requested',
      source: 'admin',
      actor: { id: '1', email: 'admin@powerme.test' },
      at: '2026-12-04T02:00:00.000Z',
    },
    {
      from_status: 'requested',
      to_status: 'done',
      source: 'admin',
      actor: { id: '1', email: 'admin@powerme.test' },
      at: AT,
    },
  ],
  invoice_adjustment: {
    id: '8',
    refund_id: '5',
    status: 'issued',
    adjustment_no: 1,
    amount_vnd: -195_000,
    created_at: AT,
    e_invoice_id: '4',
    invoice_no: 'HD-0001',
    issued_at: AT,
    provider_adjustment_no: 'DC-0001',
    last_error_kind: null,
    last_error_message: null,
  },
  ledger_scope: 'refund',
  ledger_note: null,
  ledger_entries: [
    { ...entry, transaction_type: 'refund', adjustment_reason: null, amount_vnd: -195_000 },
  ],
  actions: { confirm: false, fail: false, redo: false },
  ...over,
});

describe('Chi tiết hoàn tiền (T233b)', () => {
  const DETAIL = 'GET /api/admin/v1/billing/refunds/5';

  it('done top_up refund: one route, info links, history, adjustment, ledger; no record buttons', async () => {
    const seen = fakeCsms({ [DETAIL]: { status: 200, body: refundDetail() } });
    const { user: u } = renderApp('/admin/payments/refunds/5', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'Hoàn tiền #5' })).toBeInTheDocument();
    expect(
      seen.filter((r) => r.path.startsWith('/api/admin/v1/billing/')).map((r) => r.path),
    ).toEqual(['/api/admin/v1/billing/refunds/5']);
    expect(screen.getByRole('link', { name: 'Nguyễn Thị Lan' })).toHaveAttribute(
      'href',
      '/admin/customers/42',
    );
    expect(screen.getByRole('link', { name: '#31' })).toHaveAttribute(
      'href',
      '/admin/payments/top-ups/31',
    );
    expect(screen.getByText('admin@powerme.test')).toBeInTheDocument();
    expect(screen.getByText('RF-9')).toBeInTheDocument();
    for (const name of ['Xác nhận đã hoàn', 'Đánh dấu thất bại', 'Làm lại'])
      expect(screen.queryByRole('button', { name })).toBeNull();

    await u.click(screen.getByRole('tab', { name: 'Lịch sử trạng thái' }));
    const history = within(
      await screen.findByRole('table', { name: 'Lịch sử trạng thái hoàn tiền' }),
    );
    expect(history.getAllByRole('row')).toHaveLength(3);
    await u.click(screen.getByRole('tab', { name: 'Hoá đơn điều chỉnh' }));
    expect(await screen.findByText('DC-0001')).toBeInTheDocument();
    expect(screen.getByText('HD-0001')).toBeInTheDocument();
    await u.click(screen.getByRole('tab', { name: /Bút toán/ }));
    expect(await screen.findByRole('row', { name: 'Bút toán #900' })).toHaveTextContent(
      '-195.000 ₫',
    );
  });

  it('account_closure requested: closure block, ledger note, buttons from actions; confirm posts and reloads', async () => {
    const body = refundDetail({
      refund: {
        ...refundDetail().refund,
        kind: 'account_closure',
        status: 'requested',
        requested_by: null,
        completed_at: null,
        gateway_refund_no: null,
      },
      requester: null,
      closure: {
        closed_at: AT,
        closure_refunded_at: null,
        closure_ref: 'CL-42-20261204100000',
        refunds: [
          { refund_id: '5', top_up_id: '31', amount_vnd: 195_000, status: 'requested' },
          { refund_id: '6', top_up_id: '30', amount_vnd: 50_000, status: 'requested' },
        ],
      },
      invoice_adjustment: null,
      ledger_scope: 'closure',
      ledger_note: 'Bút toán chung của cả đợt đóng tài khoản',
      actions: { confirm: true, fail: true, redo: false },
    });
    const seen = fakeCsms({
      [DETAIL]: { status: 200, body },
      'POST /api/admin/v1/billing/refunds/5/confirm': {
        status: 200,
        body: {
          refund_id: '5',
          status: 'done',
          gateway_refund_no: 'RF-55',
          completed_at: AT,
          already_done: false,
        },
      },
    });
    const { user: u } = renderApp('/admin/payments/refunds/5', session(ADMIN));
    await screen.findByRole('heading', { name: 'Hoàn tiền #5' });
    expect(screen.getByText('Hệ thống (đóng tài khoản)')).toBeInTheDocument();
    expect(screen.getByText(/Đợt đóng tài khoản CL-42-20261204100000/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '#6' })).toHaveAttribute(
      'href',
      '/admin/payments/refunds/6',
    );
    expect(screen.getByRole('button', { name: 'Xác nhận đã hoàn' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đánh dấu thất bại' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Làm lại' })).toBeNull();

    await u.click(screen.getByRole('tab', { name: /Bút toán/ }));
    expect(await screen.findByText('Bút toán chung của cả đợt đóng tài khoản')).toBeInTheDocument();

    await u.click(screen.getByRole('button', { name: 'Xác nhận đã hoàn' }));
    await u.type(await screen.findByLabelText('Mã hoàn trên cổng'), 'RF-55');
    await u.click(screen.getByRole('button', { name: 'Đã hoàn' }));
    expect(await screen.findByText(/Đã ghi nhận hoàn 195.000 ₫/)).toBeInTheDocument();
    const posts = seen.filter((r) => r.method === 'POST');
    expect(posts.map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/billing/refunds/5/confirm', { gateway_refund_no: 'RF-55' }],
    ]);
    await waitFor(() =>
      expect(seen.filter((r) => r.path === '/api/admin/v1/billing/refunds/5')).toHaveLength(2),
    );
  });

  it('failed: only "Làm lại"; late payment: the note replaces an empty ledger table', async () => {
    fakeCsms({
      [DETAIL]: {
        status: 200,
        body: refundDetail({
          refund: {
            ...refundDetail().refund,
            kind: 'late_payment',
            status: 'failed',
            failure_reason: 'Sai số tài khoản nhận',
          },
          invoice_adjustment: null,
          ledger_scope: 'none',
          ledger_note: 'Khoản trả trễ không vào ví, không có bút toán',
          ledger_entries: [],
          actions: { confirm: false, fail: false, redo: true },
        }),
      },
    });
    const { user: u } = renderApp('/admin/payments/refunds/5', session(ADMIN));
    await screen.findByRole('heading', { name: 'Hoàn tiền #5' });
    expect(screen.getByRole('button', { name: 'Làm lại' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xác nhận đã hoàn' })).toBeNull();
    expect(screen.getByText('Sai số tài khoản nhận')).toBeInTheDocument();
    await u.click(screen.getByRole('tab', { name: /Bút toán/ }));
    expect(
      await screen.findByText('Khoản trả trễ không vào ví, không có bút toán'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Bút toán của yêu cầu hoàn' })).toBeNull();
    await u.click(screen.getByRole('tab', { name: 'Hoá đơn điều chỉnh' }));
    expect(await screen.findByText(/Chưa có hoá đơn điều chỉnh/)).toBeInTheDocument();
  });

  it('404 says the refund does not exist', async () => {
    fakeCsms({});
    renderApp('/admin/payments/refunds/999', session(ADMIN));
    expect(await screen.findByText('Không tìm thấy yêu cầu hoàn tiền này.')).toBeInTheDocument();
  });

  it('links: a row of the Hoàn tiền tab and of the top-up page open the refund page', async () => {
    fakeCsms({
      [REFUNDS]: { status: 200, body: page([refund]) },
      'GET /api/admin/v1/billing/top-ups/31': { status: 200, body: detail() },
      [DETAIL]: { status: 200, body: refundDetail() },
    });
    const { user: u } = renderApp('/admin/payments?tab=refunds', session(ADMIN));
    const row = await screen.findByRole('row', { name: 'Hoàn tiền #5' });
    expect(within(row).getByRole('link', { name: '#5' })).toHaveAttribute(
      'href',
      '/admin/payments/refunds/5',
    );
    await u.click(within(row).getByText('Đã hoàn'));
    await waitFor(() => expect(currentPath()).toBe('/admin/payments/refunds/5'));

    await u.click(await screen.findByRole('link', { name: '#31' }));
    await waitFor(() => expect(currentPath()).toBe('/admin/payments/top-ups/31'));
    await u.click(await screen.findByRole('tab', { name: /Hoàn tiền/ }));
    const topUpRow = await screen.findByRole('row', { name: 'Hoàn tiền #5' });
    expect(within(topUpRow).getByRole('link', { name: '#5' })).toHaveAttribute(
      'href',
      '/admin/payments/refunds/5',
    );
  });
});

describe('Sổ cái lọc theo tên tài xế', () => {
  const maskedDriver = {
    id: '42',
    full_name: 'N*** T*** L***',
    email: 'l***@test.vn',
    phone_number: '***123',
    account_status: 'closed',
  };
  it('selects a masked historical driver, sends the ID, and clears it without restoring stale text', async () => {
    const seen = fakeCsms({
      [LEDGER]: { body: page([entry]) },
      'GET /api/admin/v1/users': { body: { ...page([maskedDriver]), page_size: 10 } },
    });
    const { user: u } = renderApp('/admin/payments?tab=ledger', session(ADMIN));
    await screen.findByRole('row', { name: 'Bút toán #900' });
    await u.type(screen.getByRole('searchbox', { name: 'Tài xế' }), 'Lan');
    await u.click(await screen.findByRole('button', { name: /N\*\*\* T\*\*\* L\*\*\*.*#42/ }));
    await waitFor(() => expect(currentUrl()).toContain('driver_id=42'));
    expect(
      seen
        .filter((r) => r.path.endsWith('/users'))
        .every((r) => !r.search.includes('account_status')),
    ).toBe(true);
    await u.selectOptions(screen.getByLabelText('Loại bút toán'), 'refund');
    await waitFor(() =>
      expect(lastSearch(seen, '/api/admin/v1/billing/ledger')).toContain(
        'driver_id=42&transaction_type=refund',
      ),
    );
    await u.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    await waitFor(() => expect(currentUrl()).not.toContain('driver_id'));
    expect(screen.getByRole('searchbox', { name: 'Tài xế' })).toHaveValue('');
    expect(seen.some((r) => r.search.includes('driver_id=Lan'))).toBe(false);
  });
  it('hydrates a linked driver ID with the masked name and preserves the existing query', async () => {
    const seen = fakeCsms({
      [LEDGER]: { body: page([entry]) },
      'GET /api/admin/v1/users/42': { body: maskedDriver },
    });
    const { user: u } = renderApp('/admin/payments?tab=ledger&driver_id=42', session(ADMIN));
    await screen.findByText(maskedDriver.full_name);
    expect(lastSearch(seen, '/api/admin/v1/billing/ledger')).toBe(
      '?driver_id=42&page=1&page_size=20',
    );
    await u.click(screen.getByRole('button', { name: 'Đổi tài xế' }));
    await waitFor(() => expect(currentUrl()).not.toContain('driver_id'));
  });
  it('does not send a malformed linked ID', async () => {
    const seen = fakeCsms({ [LEDGER]: { body: page([entry]) } });
    renderApp('/admin/payments?tab=ledger&driver_id=9223372036854775808', session(ADMIN));
    await screen.findByRole('row', { name: 'Bút toán #900' });
    expect(lastSearch(seen, '/api/admin/v1/billing/ledger')).not.toContain('driver_id');
  });
});
