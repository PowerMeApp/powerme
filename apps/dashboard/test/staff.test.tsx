/**
 * Staff accounts (T228; was screen 28 Users & Roles, FE-19, UC-ADM-01/02) against a fake CSMS. The
 * cases moved from users.test.tsx; drivers are on the Customers screen (customers.test.tsx).
 */
import { screen, waitFor, within } from '@testing-library/react';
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
  staff_role: 'technician',
  created_at: CREATED,
  ...over,
});
const USERS = {
  items: [
    user('1', { email: 'admin@powerme.test', role: 'admin', operator: null, staff_role: null }),
    user('5', { site_id: '7', site_code: 'HCM-Q1-01' }),
    user('6', { account_status: 'suspended', site_id: null, site_code: null }),
    user('7', { role: 'admin', operator: null, staff_role: null, phone_number: '+84901234567' }),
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
/** ADR-0034: the signed-in Admin (ADMIN, id 1) is a master Admin unless a test says otherwise. */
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
const buttons = (email: string) =>
  within(screen.getByRole('row', { name: `Tài khoản ${email}` }))
    .queryAllByRole('button')
    .map((b) => b.textContent);
/** The red message linked to an input (aria-describedby), right beneath it. */
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

describe('Tài khoản nhân sự (T228, trước là màn 28)', () => {
  it('lists accounts with role and status; only valid actions; own row is protected', async () => {
    const seen = fakeCsms(routes());
    renderApp('/admin/staff', session(ADMIN)); // ADMIN.user_id = '1'
    const staff = within(await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' }));
    expect(staff.getByText('Nhân viên vận hành')).toBeInTheDocument();
    expect(staff.getByText('Kỹ thuật viên')).toBeInTheDocument();
    expect(staff.queryByText(/An Phát EV/)).toBeNull();
    expect(staff.getByText('Đang hoạt động')).toBeInTheDocument();
    expect(buttons('user5@powerme.test')).toEqual(['Sửa', 'Đổi vai trò', 'Bỏ gán trạm', 'Khoá']);
    expect(staff.getByRole('link', { name: 'HCM-Q1-01' })).toHaveAttribute(
      'href',
      '/admin/sites/7',
    );
    const unassigned = within(screen.getByRole('row', { name: 'Tài khoản user6@powerme.test' }));
    expect(unassigned.getByText('Chưa gán trạm')).toBeInTheDocument();
    expect(buttons('user6@powerme.test')).toEqual(['Sửa', 'Đổi vai trò', 'Mở khoá']);
    // Another admin: a master Admin may also grant the master flag (ADR-0034).
    expect(buttons('user7@powerme.test')).toEqual([
      'Sửa',
      'Cấp quyền chính',
      'Đổi vai trò',
      'Khoá',
    ]);
    expect(buttons('admin@powerme.test')).toEqual(['Sửa']); // yourself
    // T228: the CSMS filters staff + admins (`staff_all`); no driver ever reaches this screen.
    expect(seen.find((r) => r.path === '/api/admin/v1/users')!.search).toBe(
      '?role=staff_all&page=1&page_size=10',
    );
    expect(screen.getByRole('link', { name: 'Tài khoản nhân sự' })).toHaveAttribute(
      'href',
      '/admin/staff',
    );
  });

  it('ADR-0034: a plain Admin sees no actions on other Admins; invited accounts can be re-invited', async () => {
    const seen = fakeCsms(
      routes({
        'GET /api/auth/v1/me': me(false),
        [LIST]: {
          status: 200,
          body: {
            ...USERS,
            items: [
              ...USERS.items,
              user('8', { email: 'moi@powerme.test', password_set: false, site_id: null }),
            ],
            total: 5,
          },
        },
        'POST /api/admin/v1/users/8/invite': { status: 202, body: { status: 'queued' } },
      }),
    );
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    const other = within(await screen.findByRole('row', { name: 'Tài khoản user7@powerme.test' }));
    await waitFor(() => expect(other.getByText('Chỉ Quản trị viên chính')).toBeInTheDocument());
    expect(buttons('user7@powerme.test')).toEqual([]);
    expect(buttons('admin@powerme.test')).toEqual(['Sửa']); // own row stays editable
    const invited = within(screen.getByRole('row', { name: 'Tài khoản moi@powerme.test' }));
    expect(invited.getByText('Chưa đặt mật khẩu')).toBeInTheDocument();
    await u.click(invited.getByRole('button', { name: 'Gửi lại lời mời' }));
    const dialog = within(
      screen.getByRole('dialog', { name: 'Gửi lại lời mời cho moi@powerme.test' }),
    );
    // A staff account: no password asked.
    expect(dialog.queryByLabelText('Mật khẩu của bạn (xác nhận)')).toBeNull();
    await u.click(dialog.getByRole('button', { name: 'Gửi lại' }));
    expect(
      await screen.findByText('Đã gửi lại email mời đặt mật khẩu tới moi@powerme.test'),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.path === '/api/admin/v1/users/8/invite')!.body).toEqual({});
    // No audit log for a plain Admin.
    expect(screen.queryByRole('region', { name: 'Nhật ký thay đổi tài khoản' })).toBeNull();
  });

  it('ADR-0034: master flag asks for the password; the audit log is shown to a master Admin', async () => {
    const seen = fakeCsms(
      routes({
        'PUT /api/admin/v1/users/7/master': {
          status: 200,
          body: user('7', { role: 'admin', operator: null, staff_role: null, is_master: true }),
        },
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
    const { user: u } = renderApp('/admin/staff', session(ADMIN));
    const log = within(await screen.findByRole('table', { name: 'Nhật ký thay đổi tài khoản' }));
    expect(log.getByText('Đặt lại mật khẩu')).toBeInTheDocument();
    expect(log.getByText('10.0.0.5')).toBeInTheDocument();
    const row = within(screen.getByRole('row', { name: 'Tài khoản user7@powerme.test' }));
    await u.click(row.getByRole('button', { name: 'Cấp quyền chính' }));
    const dialog = within(
      screen.getByRole('dialog', {
        name: 'Cấp quyền Quản trị viên chính cho user7@powerme.test',
      }),
    );
    await u.click(dialog.getByRole('button', { name: 'Cấp quyền' }));
    expect(errorUnder(dialog.getByLabelText('Mật khẩu của bạn (xác nhận)'))).toHaveTextContent(
      'Nhập mật khẩu của bạn để xác nhận',
    );
    await u.type(dialog.getByLabelText('Mật khẩu của bạn (xác nhận)'), 'mat-khau-cua-toi');
    await u.click(dialog.getByRole('button', { name: 'Cấp quyền' }));
    expect(
      await screen.findByText('user7@powerme.test đã là Quản trị viên chính'),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.path === '/api/admin/v1/users/7/master')!.body).toEqual({
      is_master: true,
      current_password: 'mat-khau-cua-toi',
    });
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
    // ADR-0034: an invite is the default; choosing to set a password makes it required.
    expect(dialog.queryByLabelText('Mật khẩu ban đầu')).toBeNull();
    await u.click(dialog.getByLabelText(/Tự đặt mật khẩu ban đầu/));
    await u.type(dialog.getByLabelText('Mật khẩu ban đầu'), 'ngan');
    await u.click(dialog.getByRole('button', { name: 'Tạo' }));
    expect(errorUnder(dialog.getByLabelText('Mật khẩu ban đầu'))).toHaveTextContent(
      'Ít nhất 10 ký tự',
    );
    await u.clear(dialog.getByLabelText('Mật khẩu ban đầu'));
    expect(errorUnder(dialog.getByLabelText('Trạm phụ trách'))).toHaveTextContent('Chọn trạm');
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    // Only the site with no Operator account is offered.
    const siteOf = () => dialog.getByLabelText('Trạm phụ trách');
    await waitFor(() =>
      expect(
        within(siteOf())
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['— Chọn trạm (chỉ trạm chưa có tài khoản) —', 'HCM-Q3-02 · Trạm HCM-Q3-02']),
    );
    await u.selectOptions(siteOf(), '8');
    await u.selectOptions(dialog.getByLabelText('Chức vụ'), 'manager');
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
      staff_role: 'manager',
      site_id: '8',
    });
  });

  it('create staff: a site taken meanwhile (409 site_has_operator) shows under Trạm', async () => {
    fakeCsms(
      routes({
        'POST /api/admin/v1/users': {
          status: 409,
          body: { error: 'site_has_operator', detail: 'site_has_operator' },
        },
      }),
    );
    const { user: u } = renderApp('/admin/users', session(ADMIN));
    await u.click(await screen.findByRole('button', { name: 'Tạo tài khoản' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Tạo tài khoản' }));
    const siteOf = () => dialog.getByLabelText('Trạm phụ trách');
    await waitFor(() => expect(within(siteOf()).getAllByRole('option')).toHaveLength(2));
    await u.selectOptions(siteOf(), '8');
    await u.type(dialog.getByLabelText('Email'), 'new@powerme.test');
    await u.type(dialog.getByLabelText('Họ tên'), 'Nguyễn Văn B');
    await u.click(dialog.getByRole('button', { name: 'Tạo' }));
    await waitFor(() =>
      expect(errorUnder(dialog.getByLabelText('Trạm phụ trách'))).toHaveTextContent(
        'Trạm này đã có tài khoản Operator',
      ),
    );
  });

  it('edit staff: move to a free site; "Bỏ gán trạm" PATCHes site_id null', async () => {
    const seen = fakeCsms(
      routes({
        'PATCH /api/admin/v1/users/5': { status: 200, body: user('5') },
      }),
    );
    const { user: u } = renderApp('/admin/users', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' }));
    await u.click(row.getByRole('button', { name: 'Sửa' }));
    const edit = within(screen.getByRole('dialog', { name: 'Sửa tài khoản user5@powerme.test' }));
    const siteOf = () => edit.getByLabelText('Trạm phụ trách');
    // Own site 7 stays selectable next to the free site 8.
    await waitFor(() =>
      expect(
        within(siteOf())
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['Chưa gán trạm', 'HCM-Q1-01 · Trạm HCM-Q1-01', 'HCM-Q3-02 · Trạm HCM-Q3-02']),
    );
    expect(siteOf()).toHaveValue('7');
    await u.selectOptions(siteOf(), '8');
    await u.click(edit.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã cập nhật tài khoản user5@powerme.test')).toBeInTheDocument();
    await u.click(row.getByRole('button', { name: 'Bỏ gán trạm' }));
    const off = within(screen.getByRole('dialog', { name: 'Bỏ gán trạm của user5@powerme.test' }));
    await u.click(off.getByRole('button', { name: 'Bỏ gán trạm' }));
    expect(
      await screen.findByText('Đã bỏ gán trạm HCM-Q1-01 khỏi user5@powerme.test'),
    ).toBeInTheDocument();
    expect(seen.filter((r) => r.method === 'PATCH').map((r) => r.body)).toEqual([
      { full_name: 'Người dùng 5', phone_number: null, site_id: '8' },
      { site_id: null },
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
    // ADR-0034: creating an Admin asks for the master Admin's own password; an invite is emailed.
    await u.type(dialog.getByLabelText('Mật khẩu của bạn (xác nhận)'), 'mat-khau-cua-toi');
    await u.click(dialog.getByRole('button', { name: 'Tạo' }));
    expect(
      await screen.findByText('Đã tạo tài khoản admin2@powerme.test và gửi email mời đặt mật khẩu'),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      email: 'admin2@powerme.test',
      full_name: 'Admin Hai',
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
    const row = within(await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' }));
    await u.click(row.getByRole('button', { name: 'Khoá' }));
    const lock = within(screen.getByRole('dialog', { name: 'Khoá tài khoản user5@powerme.test' }));
    await u.click(lock.getByRole('button', { name: 'Khoá' }));
    const noteField = lock.getByLabelText('Ghi chú (bắt buộc)');
    expect(errorUnder(noteField)).toHaveTextContent('Nhập ghi chú');
    await u.type(noteField, 'Nghỉ việc');
    await u.click(lock.getByRole('button', { name: 'Khoá' }));
    expect(await screen.findByText('Đã khoá tài khoản user5@powerme.test')).toBeInTheDocument();
    await u.click(row.getByRole('button', { name: 'Đổi vai trò' }));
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
