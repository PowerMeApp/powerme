/**
 * Staff accounts (T228; was screen 28 Users & Roles, FE-19, UC-ADM-01/02) against a fake CSMS. The
 * cases moved from users.test.tsx; drivers are on the Customers screen (customers.test.tsx).
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminSite, PlatformOperatorPage, UserAccount } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/admin/v1/users';
const OPERATORS = 'GET /api/admin/v1/operators';
const SITES = 'GET /api/admin/v1/sites';
const CREATED = '2026-11-20T03:00:00.000Z';
const user = (id: string, over: Partial<UserAccount> = {}): UserAccount => ({
  id,
  email: `user${id}@powerme.test`,
  full_name: `Người dùng ${id}`,
  phone_number: null,
  role: 'operator_staff',
  account_status: 'active',
  operator: { id: '1', legal_name: 'An Phát EV' },
  created_at: CREATED,
  ...over,
});
const USERS = {
  items: [
    user('1', { email: 'admin@powerme.test', role: 'admin', operator: null }),
    user('5', {
      site_id: '7',
      site_code: 'HCM-Q1-01',
      sites: [{ site_id: '7', site_code: 'HCM-Q1-01', site_name: 'Trạm HCM-Q1-01' }],
    }),
    user('6', { account_status: 'suspended', site_id: null, site_code: null, sites: [] }),
    user('7', { role: 'admin', operator: null, phone_number: '+84901234567' }),
  ],
  total: 4,
  page: 1,
  page_size: 10,
};
const OPS: PlatformOperatorPage = {
  items: [{ id: '1', tax_code: '0400000181', legal_name: 'An Phát EV', status: 'active' }],
  total: 1,
  page: 1,
  page_size: 100,
};
// `status` / `has_operator` come with T224 (#366); `as` lets the fixture compile before and after it.
const site = (id: string, code: string) =>
  ({
    site_id: id,
    site_code: code,
    site_name: `Trạm ${code}`,
    operator_id: '1',
    operator_name: 'An Phát EV',
    address: null,
    latitude: null,
    longitude: null,
    charge_points: 0,
    in_service: 0,
    awaiting_connection: 0,
    models: [],
    created_at: CREATED,
    status: 'active',
    has_operator: id === '7',
  }) as AdminSite;
// Site 7 already has user 5; site 8 has no Operator account yet.
const SITE_LIST = { items: [site('7', 'HCM-Q1-01'), site('8', 'HCM-Q3-02')] };
/** ADR-0035: the signed-in Admin (ADMIN, id 1) is a master Admin unless a test says otherwise. */
const me = (is_master: boolean) => ({
  status: 200,
  body: {
    user_id: '1',
    email: 'admin@powerme.test',
    full_name: 'Quản trị',
    phone_number: null,
    role: 'admin',
    account_status: 'active',
    created_at: CREATED,
    is_master,
  },
});
const routes = (extra = {}) => ({
  'GET /api/auth/v1/me': me(true),
  [LIST]: { status: 200, body: USERS },
  [OPERATORS]: { status: 200, body: OPS },
  [SITES]: { status: 200, body: SITE_LIST },
  ...extra,
});
type User = ReturnType<typeof userEvent.setup>;
/** Opens a row's "…" menu (column "Thao tác") and picks one action. */
async function pick(u: User, email: string, action: string) {
  await u.click(screen.getByRole('button', { name: `Thao tác cho ${email}` }));
  await u.click(await screen.findByRole('menuitem', { name: action }));
}
/** The actions in a row's "…" menu; the menu is closed again afterwards. */
async function actions(email: string) {
  const u = userEvent.setup();
  await u.click(screen.getByRole('button', { name: `Thao tác cho ${email}` }));
  const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
  await u.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
  return items;
}
/** The red message linked to an input (aria-describedby), right beneath it. */
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

describe('Tài khoản nhân sự (T228, trước là màn 28)', () => {
  it('lists accounts with role and status; only valid actions; own row is protected', async () => {
    const seen = fakeCsms(routes());
    renderApp('/admin/staff', session(ADMIN)); // ADMIN.user_id = '1'
    const staff = within(await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' }));
    expect(staff.getByText('Nhân viên vận hành')).toBeInTheDocument();
    expect(staff.queryByText(/An Phát EV/)).toBeNull();
    expect(staff.getByText('Đang hoạt động')).toBeInTheDocument();
    expect(await actions('user5@powerme.test')).toEqual([
      'Sửa',
      'Đổi vai trò',
      'Gán trạm',
      'Bỏ gán trạm',
      'Gửi link đặt lại mật khẩu',
      'Khoá',
    ]);
    // T246: the name opens the account's page.
    expect(staff.getByRole('link', { name: 'Người dùng 5' })).toHaveAttribute(
      'href',
      '/admin/staff/5',
    );
    expect(staff.getByRole('link', { name: 'HCM-Q1-01' })).toHaveAttribute(
      'href',
      '/admin/sites/7',
    );
    const unassigned = within(screen.getByRole('row', { name: 'Tài khoản user6@powerme.test' }));
    expect(unassigned.getByText('Chưa gán trạm')).toBeInTheDocument();
    expect(await actions('user6@powerme.test')).toEqual(['Sửa', 'Đổi vai trò', 'Mở khoá']);
    // Another admin: the master Admin manages it; there is no "grant master" (one fixed master).
    expect(await actions('user7@powerme.test')).toEqual([
      'Sửa',
      'Đổi vai trò',
      'Gửi link đặt lại mật khẩu',
      'Khoá',
    ]);
    expect(await actions('admin@powerme.test')).toEqual(['Sửa']); // yourself
    // Every action sits in one "…" menu, so the row holds a single button.
    expect(
      within(screen.getByRole('row', { name: 'Tài khoản user5@powerme.test' })).getAllByRole(
        'button',
      ),
    ).toHaveLength(1);
    // T228: the CSMS filters staff + admins (`staff_all`); no driver ever reaches this screen.
    expect(seen.find((r) => r.path === '/api/admin/v1/users')!.search).toBe(
      '?role=staff_all&page=1&page_size=10',
    );
    expect(screen.getByRole('link', { name: 'Tài khoản nhân sự' })).toHaveAttribute(
      'href',
      '/admin/staff',
    );
  });

  it('ADR-0035: a plain Admin manages Operator staff only: no role change, no Admin to create', async () => {
    fakeCsms(
      routes({
        'GET /api/auth/v1/me': me(false),
        // The CSMS leaves other Admins out of a plain Admin's list.
        [LIST]: {
          status: 200,
          body: {
            ...USERS,
            items: [
              ...USERS.items.filter((x) => x.email !== 'user7@powerme.test'),
              user('8', { email: 'moi@powerme.test', activated: false, site_id: null, sites: [] }),
            ],
            total: 4,
          },
        },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' });
    await waitFor(async () =>
      expect(await actions('user5@powerme.test')).toEqual([
        'Sửa',
        'Gán trạm',
        'Bỏ gán trạm',
        'Gửi link đặt lại mật khẩu',
        'Khoá',
      ]),
    );
    expect(await actions('admin@powerme.test')).toEqual(['Sửa']); // own row stays editable
    const fresh = within(screen.getByRole('row', { name: 'Tài khoản moi@powerme.test' }));
    expect(fresh.getByText('Chờ kích hoạt')).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: 'Tài khoản user5@powerme.test' })).queryByText(
        'Chờ kích hoạt',
      ),
    ).toBeNull();
    // No audit log for a plain Admin.
    expect(screen.queryByRole('region', { name: 'Nhật ký thay đổi tài khoản' })).toBeNull();
    // Creating: only Operator staff can be picked.
    await u.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Tạo tài khoản' }));
    expect(
      [...(dialog.getByLabelText('Vai trò') as HTMLSelectElement).options].map((o) => o.value),
    ).toEqual(['operator_staff']);
  });

  it('ADR-0035: the audit log is shown to the master Admin', async () => {
    fakeCsms(
      routes({
        'GET /api/admin/v1/audit-events': {
          status: 200,
          body: {
            items: [
              {
                id: '1',
                action: 'password_reset',
                detail: {},
                ip: '10.0.0.5',
                created_at: CREATED,
                actor: { id: '5', email: 'user5@powerme.test', role: 'operator_staff' },
                target: { id: '5', email: 'user5@powerme.test', role: 'operator_staff' },
              },
            ],
            total: 1,
            page: 1,
            page_size: 20,
          },
        },
      }),
    );
    renderApp('/admin/staff', session(ADMIN));
    const log = within(await screen.findByRole('table', { name: 'Nhật ký thay đổi tài khoản' }));
    expect(log.getByText('Đặt lại mật khẩu')).toBeInTheDocument();
    expect(log.getByText('10.0.0.5')).toBeInTheDocument();
  });

  it('filters by role, status and search (2+ characters); no Operator filter', async () => {
    const seen = fakeCsms(routes());
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' });
    // Only staff roles to pick: drivers are not on this screen.
    expect(
      [...(screen.getByLabelText('Vai trò') as HTMLSelectElement).options].map((o) => o.value),
    ).toEqual(['', 'operator_staff', 'admin']);
    await u.selectOptions(screen.getByLabelText('Vai trò'), 'operator_staff');
    await u.selectOptions(screen.getByLabelText('Trạng thái'), 'suspended');
    expect(screen.queryByRole('combobox', { name: 'Đơn vị vận hành' })).toBeNull();
    await u.type(screen.getByLabelText('Tìm tài khoản'), 'ng');
    await waitFor(() =>
      expect(
        seen
          .filter((r) => r.path === '/api/admin/v1/users' && r.search.endsWith('page_size=10'))
          .at(-1)!.search,
      ).toBe('?role=operator_staff&account_status=suspended&q=ng&page=1&page_size=10'),
    );
  });

  it('create staff: joins the operating company, errors under fields, 409 email under Email', async () => {
    const seen = fakeCsms(
      routes({
        'POST /api/admin/v1/users': {
          status: 409,
          body: { error: 'email_taken', detail: 'email_taken' },
        },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    await u.click(await screen.findByRole('button', { name: 'Tạo tài khoản' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Tạo tài khoản' }));
    expect(dialog.queryByLabelText('Đơn vị vận hành')).toBeNull();
    await u.click(dialog.getByRole('button', { name: 'Tạo' }));
    expect(errorUnder(dialog.getByLabelText('Email'))).toHaveTextContent('Email không hợp lệ');
    // ADR-0035: the Admin always sets the password; it is emailed to the person.
    expect(errorUnder(dialog.getByLabelText('Mật khẩu ban đầu'))).toHaveTextContent(
      'Ít nhất 10 ký tự',
    );
    await u.type(dialog.getByLabelText('Mật khẩu ban đầu'), 'ngan');
    await u.click(dialog.getByRole('button', { name: 'Tạo' }));
    expect(errorUnder(dialog.getByLabelText('Mật khẩu ban đầu'))).toHaveTextContent(
      'Ít nhất 10 ký tự',
    );
    await u.clear(dialog.getByLabelText('Mật khẩu ban đầu'));
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    // T246: no station here; stations are assigned on the Gán trạm screen.
    expect(dialog.queryByLabelText('Trạm phụ trách')).toBeNull();
    expect(
      dialog.getByText(/Gán trạm cho tài khoản ở màn Gán trạm sau khi tạo/),
    ).toBeInTheDocument();
    await u.type(dialog.getByLabelText('Email'), 'new@powerme.test');
    await u.type(dialog.getByLabelText('Họ tên'), 'Nguyễn Quản Lý');
    await u.type(dialog.getByLabelText('Mật khẩu ban đầu'), 'mat-khau-ban-dau-1');
    await u.click(dialog.getByRole('button', { name: 'Tạo' }));
    const email = dialog.getByLabelText('Email');
    await waitFor(() =>
      expect(errorUnder(email)).toHaveTextContent('Email đã được dùng cho tài khoản khác'),
    );
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      email: 'new@powerme.test',
      full_name: 'Nguyễn Quản Lý',
      initial_password: 'mat-khau-ban-dau-1',
      role: 'operator_staff',
      operator_id: '1',
    });
  });

  it('T246 create staff, then "Gán trạm ngay": TC-F17-01 two free stations of its company', async () => {
    const free = (id: string, code: string, operator_id = '1') => ({
      site_id: id,
      site_code: code,
      site_name: `Trạm ${code}`,
      operator_id,
      operator_name: operator_id === '1' ? 'An Phát EV' : 'Đơn vị khác',
    });
    const seen = fakeCsms(
      routes({
        'POST /api/admin/v1/users': { status: 201, body: user('9', { sites: [] }) },
        'GET /api/admin/v1/site-assignments': {
          status: 200,
          body: {
            operators: [
              {
                operator_user_id: '9',
                operator_id: '1',
                operator_name: 'An Phát EV',
                full_name: 'Nguyễn Văn B',
                email: 'new@powerme.test',
                account_status: 'active',
                operator_status: 'active',
                sites: [],
              },
            ],
            unassigned_sites: [free('8', 'HCM-Q3'), free('20', 'HCM-Q2'), free('30', 'DN-01', '2')],
          },
        },
        'PUT /api/admin/v1/sites/8/operator': {
          status: 200,
          body: { site_id: '8', operator_user_id: '9' },
        },
        'PUT /api/admin/v1/sites/20/operator': {
          status: 200,
          body: { site_id: '20', operator_user_id: '9' },
        },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    await u.click(await screen.findByRole('button', { name: 'Tạo tài khoản' }));
    const create = within(screen.getByRole('dialog', { name: 'Tạo tài khoản' }));
    await u.type(create.getByLabelText('Email'), 'new@powerme.test');
    await u.type(create.getByLabelText('Họ tên'), 'Nguyễn Văn B');
    await u.type(create.getByLabelText('Mật khẩu ban đầu'), 'mat-khau-ban-dau-2');
    await u.click(create.getByRole('button', { name: 'Tạo' }));
    await u.click(await screen.findByRole('button', { name: 'Gán trạm ngay' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Gán trạm cho Nguyễn Văn B' }));
    const input = (await dialog.findAllByLabelText('Trạm chưa có nhân viên phụ trách')).find(
      (e) => e.tagName === 'INPUT',
    )!;
    await u.click(input);
    // Only the free stations of the account's company, not DN-01 of another company.
    expect(screen.queryByRole('option', { name: /DN-01/ })).toBeNull();
    await u.type(input, 'q3');
    await u.click(await screen.findByRole('option', { name: 'HCM-Q3 · Trạm HCM-Q3' }));
    await u.click(await screen.findByRole('option', { name: 'HCM-Q2 · Trạm HCM-Q2' }));
    await u.click(dialog.getByRole('button', { name: 'Gán 2 trạm' }));
    expect(
      await screen.findByText('Đã gán HCM-Q3, HCM-Q2 cho new@powerme.test'),
    ).toBeInTheDocument();
    expect(seen.filter((r) => r.method === 'PUT').map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/sites/8/operator', { operator_user_id: '9' }],
      ['/api/admin/v1/sites/20/operator', { operator_user_id: '9' }],
    ]);
  });

  it('T246 the Trạm column lists every station (2, then +n); edit has no station field', async () => {
    const many = user('5', {
      site_id: '7',
      site_code: 'HCM-Q1-01',
      sites: ['HCM-Q1-01', 'HCM-Q3-02', 'HCM-Q7-03'].map((code, i) => ({
        site_id: String(7 + i),
        site_code: code,
        site_name: `Trạm ${code}`,
      })),
    });
    const seen = fakeCsms(
      routes({
        [LIST]: { status: 200, body: { ...USERS, items: [many], total: 1 } },
        'PATCH /api/admin/v1/users/5': { status: 200, body: many },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' }));
    expect(row.getByRole('link', { name: 'HCM-Q1-01' })).toHaveAttribute('href', '/admin/sites/7');
    expect(row.getByRole('link', { name: 'HCM-Q3-02' })).toHaveAttribute('href', '/admin/sites/8');
    expect(row.queryByRole('link', { name: 'HCM-Q7-03' })).toBeNull();
    expect(
      row.getByRole('link', { name: 'Xem cả 3 trạm của user5@powerme.test' }),
    ).toHaveTextContent('+1');
    await pick(u, 'user5@powerme.test', 'Sửa');
    const edit = within(screen.getByRole('dialog', { name: 'Sửa tài khoản user5@powerme.test' }));
    expect(edit.queryByLabelText('Trạm phụ trách')).toBeNull();
    await u.click(edit.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã cập nhật tài khoản user5@powerme.test')).toBeInTheDocument();
    expect(seen.filter((r) => r.method === 'PATCH').map((r) => r.body)).toEqual([
      { full_name: 'Người dùng 5', phone_number: null },
    ]);
  });

  it('T246 "Bỏ gán trạm" picks one of the stations and PUTs operator null', async () => {
    const two = user('5', {
      site_id: '7',
      site_code: 'HCM-Q1-01',
      sites: [
        { site_id: '7', site_code: 'HCM-Q1-01', site_name: 'Trạm HCM-Q1-01' },
        { site_id: '8', site_code: 'HCM-Q3-02', site_name: 'Trạm HCM-Q3-02' },
      ],
    });
    const seen = fakeCsms(
      routes({
        [LIST]: { status: 200, body: { ...USERS, items: [two], total: 1 } },
        'PUT /api/admin/v1/sites/8/operator': {
          status: 200,
          body: { site_id: '8', operator_user_id: null },
        },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' });
    await pick(u, 'user5@powerme.test', 'Bỏ gán trạm');
    const off = within(screen.getByRole('dialog', { name: 'Bỏ gán trạm của user5@powerme.test' }));
    await u.selectOptions(off.getByLabelText('Trạm'), '8');
    expect(off.getByText(/vẫn làm việc ở các trạm còn lại/)).toBeInTheDocument();
    await u.click(off.getByRole('button', { name: 'Bỏ gán trạm' }));
    expect(
      await screen.findByText('Đã bỏ gán trạm HCM-Q3-02 khỏi user5@powerme.test'),
    ).toBeInTheDocument();
    expect(seen.filter((r) => r.method === 'PUT').map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/sites/8/operator', { operator_user_id: null }],
    ]);
  });

  it('create admin: Operator fields disappear and are not sent', async () => {
    const seen = fakeCsms(
      routes({
        'POST /api/admin/v1/users': { status: 201, body: user('9', { role: 'admin' }) },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    await u.click(await screen.findByRole('button', { name: 'Tạo tài khoản' }));
    const dialog = within(screen.getByRole('dialog'));
    await u.selectOptions(dialog.getByLabelText('Vai trò'), 'admin');
    expect(dialog.queryByLabelText('Đơn vị vận hành')).toBeNull();
    await u.type(dialog.getByLabelText('Email'), 'admin2@powerme.test');
    await u.type(dialog.getByLabelText('Họ tên'), 'Admin Hai');
    // ADR-0035: creating an Admin asks for the master Admin's own password; the new password is emailed.
    await u.type(dialog.getByLabelText('Mật khẩu ban đầu'), 'mat-khau-admin-hai');
    await u.type(dialog.getByLabelText('Mật khẩu của bạn (xác nhận)'), 'mat-khau-cua-toi');
    await u.click(dialog.getByRole('button', { name: 'Tạo' }));
    expect(
      await screen.findByText(
        'Đã tạo tài khoản admin2@powerme.test và gửi email thông tin đăng nhập',
      ),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      email: 'admin2@powerme.test',
      full_name: 'Admin Hai',
      initial_password: 'mat-khau-admin-hai',
      role: 'admin',
      current_password: 'mat-khau-cua-toi',
    });
  });

  it('lock needs a note, then POSTs it; change role sends the role body', async () => {
    const seen = fakeCsms(
      routes({
        'POST /api/admin/v1/users/5/lock': {
          status: 200,
          body: user('5', { account_status: 'suspended' }),
        },
        'PUT /api/admin/v1/users/5/role': { status: 200, body: user('5', { role: 'admin' }) },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' });
    await pick(u, 'user5@powerme.test', 'Khoá');
    const lock = within(screen.getByRole('dialog', { name: 'Khoá tài khoản user5@powerme.test' }));
    await u.click(lock.getByRole('button', { name: 'Khoá' }));
    const noteField = lock.getByLabelText('Ghi chú (bắt buộc)');
    expect(errorUnder(noteField)).toHaveTextContent('Nhập ghi chú');
    await u.type(noteField, 'Nghỉ việc');
    await u.click(lock.getByRole('button', { name: 'Khoá' }));
    expect(await screen.findByText('Đã khoá tài khoản user5@powerme.test')).toBeInTheDocument();
    await pick(u, 'user5@powerme.test', 'Đổi vai trò');
    const role = within(screen.getByRole('dialog', { name: 'Đổi vai trò user5@powerme.test' }));
    await u.selectOptions(role.getByLabelText('Vai trò'), 'admin');
    await u.type(role.getByLabelText('Mật khẩu của bạn (xác nhận)'), 'mat-khau-cua-toi');
    await u.click(role.getByRole('button', { name: 'Đổi vai trò' }));
    expect(await screen.findByText('Đã đổi vai trò của user5@powerme.test')).toBeInTheDocument();
    expect(seen.filter((r) => r.method !== 'GET').map((r) => [r.path, r.body])).toEqual([
      ['/api/admin/v1/users/5/lock', { note: 'Nghỉ việc' }],
      ['/api/admin/v1/users/5/role', { role: 'admin', current_password: 'mat-khau-cua-toi' }],
    ]);
  });

  it('operator staff cannot open the screen', async () => {
    fakeCsms({});
    renderApp('/admin/staff', session(STAFF));
    await waitFor(() => expect(currentPath()).not.toBe('/admin/staff'));
  });

  it('T228 the old path /admin/users redirects to /admin/staff', async () => {
    fakeCsms(routes());
    renderApp('/admin/users', session(ADMIN));
    await waitFor(() => expect(currentPath()).toBe('/admin/staff'));
    expect(await screen.findByRole('heading', { name: 'Tài khoản nhân sự' })).toBeInTheDocument();
  });
});
