/** T233 — "Điều chỉnh credit" dialog on the customer page, against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { UserAccount } from '@powerme/shared';
import { adjustment } from './fixtures/creditAdjustment';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const AT = '2026-12-04T03:00:00.000Z';
const driver = (over: Partial<UserAccount> = {}): UserAccount => ({
  id: '42',
  email: 'lan@powerme.test',
  full_name: 'Nguyễn Thị Lan',
  phone_number: null,
  role: 'driver',
  account_status: 'active',
  operator: null,
  staff_role: null,
  created_at: AT,
  ...over,
});
const USER = 'GET /api/admin/v1/users/42';
const CREATE = 'POST /api/admin/v1/users/42/credit-adjustments';
const DIALOG = 'Điều chỉnh credit · Nguyễn Thị Lan';
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

async function openDialog(u: ReturnType<typeof renderApp>['user']) {
  await screen.findByRole('heading', { name: 'Nguyễn Thị Lan' });
  await u.click(screen.getByRole('button', { name: 'Điều chỉnh credit' }));
  return within(screen.getByRole('dialog', { name: DIALOG }));
}

async function fill(
  dialog: ReturnType<typeof within>,
  u: ReturnType<typeof renderApp>['user'],
  amount: string,
  note: string,
) {
  await u.clear(dialog.getByLabelText('Số tiền (đồng)'));
  await u.type(dialog.getByLabelText('Số tiền (đồng)'), amount);
  await u.selectOptions(dialog.getByLabelText('Lý do'), 'correction');
  if (note) await u.type(dialog.getByLabelText('Ghi chú (bắt buộc, 10–500 ký tự)'), note);
}

const posts = (seen: ReturnType<typeof fakeCsms>) =>
  seen.filter((r) => r.method === 'POST' && r.path.endsWith('/credit-adjustments'));

describe('Điều chỉnh credit (T233)', () => {
  it('a missing or too short note, or a zero amount, sends nothing', async () => {
    const seen = fakeCsms({ [USER]: { status: 200, body: driver() } });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    const dialog = await openDialog(u);
    await fill(dialog, u, '0', '');
    await u.click(dialog.getByRole('button', { name: 'Gửi điều chỉnh' }));
    expect(errorUnder(dialog.getByLabelText('Số tiền (đồng)'))).toHaveTextContent(
      'Số tiền phải khác 0',
    );
    expect(errorUnder(dialog.getByLabelText('Ghi chú (bắt buộc, 10–500 ký tự)'))).toHaveTextContent(
      'Ghi chú ít nhất 10 ký tự',
    );
    await fill(dialog, u, '50000', 'ngắn');
    await u.click(dialog.getByRole('button', { name: 'Gửi điều chỉnh' }));
    expect(errorUnder(dialog.getByLabelText('Ghi chú (bắt buộc, 10–500 ký tự)'))).toHaveTextContent(
      'Ghi chú ít nhất 10 ký tự',
    );
    expect(posts(seen)).toHaveLength(0);
  });

  it('sends the Idempotency-Key; a retry after a network error reuses it, 201 says "Đã ghi sổ"', async () => {
    const routes: Parameters<typeof fakeCsms>[0] = {
      [USER]: { status: 200, body: driver() },
      [CREATE]: 'network',
    };
    const seen = fakeCsms(routes);
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    const dialog = await openDialog(u);
    await fill(dialog, u, '-50000', 'Trừ lại khoản cộng nhầm hôm qua');
    await u.click(dialog.getByRole('button', { name: 'Gửi điều chỉnh' }));
    expect(await dialog.findByText('Không kết nối được máy chủ')).toBeInTheDocument();

    routes[CREATE] = { status: 201, body: adjustment() };
    await u.click(dialog.getByRole('button', { name: 'Gửi điều chỉnh' }));
    expect(
      await screen.findByText(
        'Đã ghi sổ -50.000 ₫ cho lan@powerme.test, số dư sau điều chỉnh 150.000 ₫.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull();

    const sent = posts(seen);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1]!.idempotencyKey).toBe(sent[0]!.idempotencyKey);
    expect(sent[1]!.body).toEqual({
      amount_vnd: -50_000,
      reason_code: 'correction',
      note: 'Trừ lại khoản cộng nhầm hôm qua',
    });

    // A new dialog is a new request: a new key.
    const again = await openDialog(u);
    await fill(again, u, '10000', 'Bồi thường phiên lỗi trụ');
    await u.click(again.getByRole('button', { name: 'Gửi điều chỉnh' }));
    await waitFor(() => expect(posts(seen)).toHaveLength(3));
    expect(posts(seen)[2]!.idempotencyKey).not.toBe(sent[0]!.idempotencyKey);
  });

  it('202 says the adjustment waits for another Admin', async () => {
    fakeCsms({
      [USER]: { status: 200, body: driver() },
      [CREATE]: {
        status: 202,
        body: adjustment({
          amount_vnd: 600_000,
          status: 'pending_approval',
          credit_transaction_id: null,
          balance_after_vnd: null,
        }),
      },
    });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    const dialog = await openDialog(u);
    await fill(dialog, u, '600000', 'Bồi thường sự cố trụ kéo dài');
    await u.click(dialog.getByRole('button', { name: 'Gửi điều chỉnh' }));
    expect(
      await screen.findByText(/^Vượt ngưỡng, chờ Admin khác duyệt: \+600\.000 ₫/),
    ).toHaveTextContent('yêu cầu #7');
  });

  it('a closed account still offers the button; 409 shows the CSMS refusal in the dialog', async () => {
    fakeCsms({
      [USER]: { status: 200, body: driver({ account_status: 'closed' }) },
      [CREATE]: { status: 409, body: { error: 'account_closed', detail: 'x' } },
    });
    const { user: u } = renderApp('/admin/customers/42', session(ADMIN));
    const dialog = await openDialog(u);
    expect(screen.queryByRole('button', { name: 'Khoá' })).toBeNull();
    await fill(dialog, u, '10000', 'Cộng thử vào ví đã đóng');
    await u.click(dialog.getByRole('button', { name: 'Gửi điều chỉnh' }));
    expect(
      await dialog.findByText(
        'Tài khoản của tài xế đã đóng: chỉ được trừ credit, không được cộng.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: DIALOG })).toBeInTheDocument();
  });
});
