/**
 * T228 — Customers list and customer page (tabs, lock, close) against a fake CSMS; T233b — ledger
 * filters on "Giao dịch credit".
 */
import { screen, waitFor, within } from '@testing-library/react';
import { Link } from 'react-router';
import type { UserAccount } from '@powerme/shared';
import { ADMIN, currentPath, currentUrl, fakeCsms, renderApp, session } from './render';

const AT = '2026-12-01T03:00:00.000Z';
const driver = (over: Partial<UserAccount> = {}): UserAccount => ({
  id: '42',
  email: 'lan@powerme.test',
  full_name: 'Nguyễn Thị Lan',
  phone_number: '+84901234567',
  role: 'driver',
  account_status: 'active',
  operator: null,
  staff_role: null,
  created_at: AT,
  ...over,
});
const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 10 });
const USER = 'GET /api/admin/v1/users/42';
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

describe('Khách hàng (T228)', () => {
  it('the list asks the CSMS for drivers only and opens a customer page from the name', async () => {
    const seen = fakeCsms({
      'GET /api/admin/v1/users': { status: 200, body: page([driver()]) },
      [USER]: { status: 200, body: driver() },
    });
    const { user: u } = renderApp('/admin/customers', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Khách hàng lan@powerme.test' }));
    expect(seen.find((r) => r.path === '/api/admin/v1/users')!.search).toBe(
      '?role=driver&page=1&page_size=10',
    );
    await u.type(screen.getByLabelText('Tìm khách hàng'), 'lan');
    await waitFor(() =>
      expect(seen.filter((r) => r.path === '/api/admin/v1/users').at(-1)!.search).toBe(
        '?role=driver&q=lan&page=1&page_size=10',
      ),
    );
    await u.click(row.getByRole('link', { name: 'Nguyễn Thị Lan' }));
    await waitFor(() => expect(currentPath()).toBe('/admin/customers/42'));
    expect(await screen.findByRole('heading', { name: 'Nguyễn Thị Lan' })).toBeInTheDocument();
  });

  it('the customer page has no profile edit; Khoá sends the required note', async () => {
    const seen = fakeCsms({
      [USER]: { status: 200, body: driver() },
      'POST /api/admin/v1/users/42/lock': {
        status: 200,
        body: driver({ account_status: 'suspended' }),
      },
    });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    await screen.findByRole('heading', { name: 'Nguyễn Thị Lan' });
    expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull();
    // Closing is only offered once the account is locked (the CSMS refuses active → closed).
    expect(screen.queryByRole('button', { name: 'Đóng tài khoản' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Khoá' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Khoá tài khoản lan@powerme.test' }));
    await u.click(dialog.getByRole('button', { name: 'Khoá' }));
    expect(errorUnder(dialog.getByLabelText('Ghi chú (bắt buộc)'))).toHaveTextContent(
      'Nhập ghi chú',
    );
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await u.type(dialog.getByLabelText('Ghi chú (bắt buộc)'), 'Tranh chấp thanh toán');
    await u.click(dialog.getByRole('button', { name: 'Khoá' }));
    expect(await screen.findByText('Đã khoá tài khoản lan@powerme.test')).toBeInTheDocument();
    expect(seen.filter((r) => r.method === 'POST').map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/users/42/lock', { note: 'Tranh chấp thanh toán' }],
    ]);
  });

  it('Đóng tài khoản refused with 409 lists the blockers; success says the balance goes to Billing Exceptions', async () => {
    const routes: Parameters<typeof fakeCsms>[0] = {
      [USER]: { status: 200, body: driver({ account_status: 'suspended' }) },
      'POST /api/admin/v1/users/42/close': {
        status: 409,
        body: {
          error: 'account_closure_blocked',
          detail: 'x',
          blockers: [
            { code: 'top_up_pending', top_up_id: '7' },
            { code: 'session_unsettled', session_id: '9' },
          ],
        },
      },
    };
    const seen = fakeCsms(routes);
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    await u.click(await screen.findByRole('button', { name: 'Đóng tài khoản' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Đóng tài khoản lan@powerme.test' }));
    await u.type(dialog.getByLabelText('Lý do (bắt buộc)'), 'Khách yêu cầu qua tổng đài');
    await u.click(dialog.getByRole('button', { name: 'Đóng tài khoản' }));
    const list = within(await dialog.findByRole('list', { name: 'Việc còn chặn đóng tài khoản' }));
    expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Lần nạp #7 đang chờ thanh toán',
      'Phiên sạc #9 chưa tất toán',
    ]);
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      note: 'Khách yêu cầu qua tổng đài',
    });

    routes['POST /api/admin/v1/users/42/close'] = {
      status: 200,
      body: {
        user: driver({ account_status: 'closed' }),
        balance_vnd: 120000,
        closure_review_id: '71',
        cards_blocked: 1,
      },
    };
    await u.click(dialog.getByRole('button', { name: 'Đóng tài khoản' }));
    expect(
      await screen.findByText(/Số dư 120\.000 ₫ được chuyển sang Billing Exceptions để CSKH xử lý/),
    ).toBeInTheDocument();
  });

  it('each tab calls its own route when opened', async () => {
    const seen = fakeCsms({
      [USER]: { status: 200, body: driver() },
      'GET /api/admin/v1/users/42/vehicles': { status: 200, body: page([]) },
      'GET /api/admin/v1/users/42/credit-transactions': { status: 200, body: page([]) },
      'GET /api/admin/v1/users/42/top-ups': { status: 200, body: page([]) },
      'GET /api/admin/v1/users/42/refunds': { status: 200, body: page([]) },
      'GET /api/admin/v1/users/42/loyalty': {
        status: 200,
        body: {
          ...page([]),
          summary: {
            status: 'active',
            points_available: 150,
            points_expiring_soon: 0,
            expiring_within_days: 30,
            expiring_soon: [],
            points_earned_total: 150,
            points_redeemed_total: 0,
            as_of: AT,
          },
        },
      },
      'GET /api/admin/v1/users/42/rfid-cards': { status: 200, body: page([]) },
      'GET /api/admin/v1/users/42/status-events': {
        status: 200,
        body: page([
          {
            id: '1',
            event: 'lock',
            from_status: 'active',
            to_status: 'suspended',
            reason: 'Tra soát',
            actor: { id: '1', email: 'admin@powerme.test', full_name: 'PowerMe Admin' },
            created_at: AT,
          },
        ]),
      },
    });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    await screen.findByRole('heading', { name: 'Nguyễn Thị Lan' });
    const tabs = within(screen.getByRole('group', { name: 'Thông tin khách hàng' }));
    const views: [string, string][] = [
      ['Xe', 'vehicles'],
      ['Giao dịch credit', 'credit-transactions'],
      ['Nạp tiền & hoá đơn', 'top-ups'],
      ['Hoàn tiền & điều chỉnh', 'refunds'],
      ['Điểm', 'loyalty'],
      ['Thẻ RFID', 'rfid-cards'],
      ['Lịch sử tài khoản', 'status-events'],
    ];
    // Nothing but the account itself is fetched before a tab is opened.
    expect(seen.filter((r) => r.path.startsWith('/api/admin/v1/users/42/'))).toEqual([]);
    for (const [label, view] of views) {
      await u.click(tabs.getByRole('button', { name: label }));
      await waitFor(() =>
        expect(seen.at(-1)).toMatchObject({
          path: `/api/admin/v1/users/42/${view}`,
          search: '?page=1&page_size=10',
        }),
      );
    }
    expect(await screen.findByText('Tra soát')).toBeInTheDocument();
    await u.click(tabs.getByRole('button', { name: 'Điểm' }));
    expect(await screen.findByText('150')).toBeInTheDocument();
  });

  it('shows an API error instead of an empty session history', async () => {
    const seen = fakeCsms({
      [USER]: { status: 200, body: driver() },
      'GET /api/admin/v1/sessions': {
        status: 400,
        body: { error: 'invalid_input', detail: 'invalid_input' },
      },
    });
    renderApp('/admin/customers/42?tab=sessions', session(ADMIN));
    expect(await screen.findByRole('alert')).toHaveTextContent('Máy chủ gặp lỗi');
    expect(screen.queryByText('Khách chưa có phiên sạc nào.')).toBeNull();
    expect(seen.find((r) => r.path === '/api/admin/v1/sessions')!.search).toBe(
      '?driver_id=42&page=1&page_size=10',
    );
  });

  it.each([false, true])(
    'renders the session result from a successful response (has rows = %s)',
    async (hasRows) => {
      const row = {
        id: '144',
        site_name: 'Trạm Quận 1',
        serial_number: 'PM-01',
        started_at: AT,
        energy_wh: 1000,
        debit_vnd: 2500,
        status: 'closed',
      };
      fakeCsms({
        [USER]: { body: driver() },
        'GET /api/admin/v1/sessions': { body: page(hasRows ? [row] : []) },
      });
      renderApp('/admin/customers/42?tab=sessions', session(ADMIN));
      if (hasRows) expect(await screen.findByRole('row', { name: 'Phiên 144' })).toBeVisible();
      else expect(await screen.findByText('Khách chưa có phiên sạc nào.')).toBeVisible();
    },
  );

  it('does not show the previous profile when a different customer request fails', async () => {
    fakeCsms({
      [USER]: { body: driver() },
      'GET /api/admin/v1/users/43': { status: 500, body: { error: 'internal_error' } },
    });
    const { user } = renderApp(
      '/admin/customers/42',
      session(ADMIN),
      <Link to="/admin/customers/43">Khách khác</Link>,
    );
    await screen.findByRole('heading', { name: 'Nguyễn Thị Lan' });
    await user.click(screen.getByRole('link', { name: 'Khách khác' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Nguyễn Thị Lan' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Khoá' })).toBeNull();
  });

  it('a staff account id is not a customer page', async () => {
    fakeCsms({ [USER]: { status: 200, body: driver({ role: 'operator_staff' }) } });
    renderApp('/admin/customers/42', session(ADMIN));
    expect(await screen.findByText('Không tìm thấy khách hàng này.')).toBeInTheDocument();
  });

  it('T233b Giao dịch credit: type and VN days go to the URL and to the CSMS; another tab drops them', async () => {
    const CREDIT = '/api/admin/v1/users/42/credit-transactions';
    const seen = fakeCsms({
      [USER]: { status: 200, body: driver() },
      [`GET ${CREDIT}`]: {
        status: 200,
        body: page([
          {
            transaction_id: '900',
            entry_no: 3,
            transaction_type: 'top_up',
            amount_vnd: 100_000,
            balance_after_vnd: 100_000,
            session_id: null,
            top_up_id: '31',
            reservation_id: null,
            adjustment_reason: null,
            created_at: AT,
          },
        ]),
      },
      'GET /api/admin/v1/users/42/vehicles': { status: 200, body: page([]) },
    });
    const { user: u } = renderApp(
      '/admin/customers/42?tab=credit&from=2026-11-01&to=2026-11-30',
      session(ADMIN),
    );
    const row = await screen.findByRole('row', { name: 'Giao dịch 3' });
    expect(within(row).getByRole('link', { name: 'Nạp #31' })).toHaveAttribute(
      'href',
      '/admin/payments/top-ups/31',
    );
    expect(seen.filter((r) => r.path === CREDIT).at(-1)?.search).toBe(
      '?page=1&page_size=10&from=2026-11-01&to=2026-11-30',
    );
    await u.selectOptions(screen.getByLabelText('Loại giao dịch'), 'top_up');
    await waitFor(() =>
      expect(seen.filter((r) => r.path === CREDIT).at(-1)?.search).toBe(
        '?page=1&page_size=10&transaction_type=top_up&from=2026-11-01&to=2026-11-30',
      ),
    );
    expect(currentUrl()).toContain('transaction_type=top_up');
    const tabs = within(screen.getByRole('group', { name: 'Thông tin khách hàng' }));
    await u.click(tabs.getByRole('button', { name: 'Xe' }));
    await waitFor(() => expect(currentUrl()).not.toContain('transaction_type'));
    expect(currentUrl()).not.toContain('from=');
  });
});
