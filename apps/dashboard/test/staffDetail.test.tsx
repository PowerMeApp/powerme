/**
 * T246 — the staff account page (/admin/staff/:id): every station the Operator account runs, each
 * with its assignment history, and "Gán trạm" (free stations of its company) in a dialog.
 * TC-F17-02 (Admin side).
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { UserAccount } from '@powerme/shared';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const account: UserAccount = {
  id: '10',
  email: 'op10@powerme.test',
  full_name: 'Operator A',
  phone_number: null,
  role: 'operator_staff',
  account_status: 'active',
  operator: { id: '1', legal_name: 'An Phát EV' },
  site_id: '7',
  site_code: 'HCM-Q1',
  sites: [
    { site_id: '7', site_code: 'HCM-Q1', site_name: 'Trạm HCM-Q1' },
    { site_id: '8', site_code: 'HCM-Q3', site_name: 'Trạm HCM-Q3' },
  ],
  created_at: '2026-12-01T03:00:00.000Z',
  activated: true,
};

const assignments = (over: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    operators: [
      {
        operator_user_id: '10',
        operator_id: '1',
        operator_name: 'An Phát EV',
        full_name: 'Operator A',
        email: 'op10@powerme.test',
        account_status: 'active',
        operator_status: 'active',
        sites: account.sites!.map((s) => ({ ...s, operator_id: '1', operator_name: 'An Phát EV' })),
        ...over,
      },
    ],
    unassigned_sites: [],
  },
});

describe('Trang tài khoản nhân sự (T246)', () => {
  it('TC-F17-02 (Admin side): shows every assigned station; "Lịch sử" opens the history', async () => {
    fakeCsms({
      'GET /api/admin/v1/users/10': { status: 200, body: account },
      'GET /api/admin/v1/sites/8/assignment-events': { status: 200, body: { items: [] } },
    });
    const { user } = renderApp('/admin/staff/10', session(ADMIN));
    expect(await screen.findByRole('heading', { level: 1, name: 'Operator A' })).toBeVisible();
    const region = within(screen.getByRole('region', { name: 'Trạm được giao' }));
    expect(region.getByRole('link', { name: 'HCM-Q1 · Trạm HCM-Q1' })).toHaveAttribute(
      'href',
      '/admin/sites/7',
    );
    const q3 = within(region.getByRole('row', { name: /HCM-Q3/ }));
    await user.click(q3.getByRole('button', { name: 'Lịch sử' }));
    const sheet = within(
      await screen.findByRole('dialog', { name: /Lịch sử gán trạm HCM-Q3 · Trạm HCM-Q3/ }),
    );
    expect(await sheet.findByText('Trạm chưa có lần gán nào.')).toBeInTheDocument();
    // The side sheet closes on a click outside it.
    const overlay = document.querySelector('.mantine-Drawer-overlay');
    expect(overlay).not.toBeNull();
    await user.click(overlay!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('"Gán trạm" opens the dialog; with no free station left it says so', async () => {
    fakeCsms({
      'GET /api/admin/v1/users/10': { status: 200, body: account },
      'GET /api/admin/v1/site-assignments': assignments(),
    });
    const { user } = renderApp('/admin/staff/10', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Gán trạm' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Gán trạm cho Operator A' }));
    expect(await dialog.findByText(/Mọi trạm đều đã có nhân viên phụ trách/)).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Trạm sạc' })).toHaveAttribute('href', '/admin/sites');
  });

  it('a locked account gets no new stations', async () => {
    fakeCsms({
      'GET /api/admin/v1/users/10': { status: 200, body: account },
      'GET /api/admin/v1/site-assignments': assignments({ account_status: 'suspended' }),
    });
    const { user } = renderApp('/admin/staff/10', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Gán trạm' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Gán trạm cho Operator A' }));
    expect(
      await dialog.findByText('Tài khoản đang bị khoá, không gán thêm trạm được.'),
    ).toBeInTheDocument();
  });

  it('the header has every action of the list "…" menu', async () => {
    fakeCsms({ 'GET /api/admin/v1/users/10': { status: 200, body: account } });
    const { user } = renderApp('/admin/staff/10', session(ADMIN));
    await screen.findByRole('heading', { level: 1, name: 'Operator A' });
    for (const name of ['Sửa', 'Gán trạm', 'Khoá'])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Thao tác khác cho op10@powerme.test' }));
    // A plain Admin: no "Đổi vai trò" (master only).
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual([
      'Bỏ gán trạm',
      'Gửi link đặt lại mật khẩu',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Bỏ gán trạm' }));
    expect(
      await screen.findByRole('dialog', { name: 'Bỏ gán trạm của op10@powerme.test' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Huỷ' }));
    await user.click(screen.getByRole('button', { name: 'Khoá' }));
    expect(
      await screen.findByRole('dialog', { name: 'Khoá tài khoản op10@powerme.test' }),
    ).toBeInTheDocument();
  });

  it('an account hidden from this Admin (404) says not found', async () => {
    fakeCsms({});
    renderApp('/admin/staff/99', session(ADMIN));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Không tìm thấy tài khoản nhân sự này.',
    );
  });

  it('the old Gán trạm address opens "Trạm sạc"', async () => {
    fakeCsms({});
    renderApp('/admin/site-assignments', session(ADMIN));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm sạc' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Gán trạm' })).toBeNull();
  });
});
