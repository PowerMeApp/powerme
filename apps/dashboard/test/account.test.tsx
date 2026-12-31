/**
 * ADR-0035 / T272 against a fake CSMS: no self-service "Quên mật khẩu" (an Admin sends the link),
 * the forced first-password change, "Đặt mật khẩu" from the emailed link (token in the URL fragment), and "Hồ sơ của tôi" (stations of an Operator, edit
 * name / phone, change password → new tokens in the store).
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { MyProfile } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const TOKEN = 'A'.repeat(43);
const CREATED = '2026-11-20T03:00:00.000Z';
const staffMe: MyProfile = {
  user_id: '10',
  email: 'staff@powerme.test',
  full_name: 'Trần Trọng Nghĩa',
  phone_number: null,
  role: 'operator_staff',
  account_status: 'active',
  created_at: CREATED,
  is_master: false,
  password_change_required: false,
  operator: { id: '1', legal_name: 'SaiGon EV Partners' },
  sites: [
    { id: '5', site_code: 'HCM-Q1', site_name: 'Trạm Q1' },
    { id: '6', site_code: 'HCM-Q3', site_name: 'Trạm Q3' },
  ],
  current_site_id: '5',
};
const TOKENS = {
  access_token: 'access-new',
  token_type: 'Bearer',
  expires_in: 900,
  refresh_token: 'refresh-new',
  refresh_expires_in: 43200,
};

describe('Quên mật khẩu → nhờ Admin (T272)', () => {
  it('login has no self-service reset, only who to ask', async () => {
    fakeCsms({});
    renderApp('/admin/login');
    expect(
      await screen.findByText(
        'Quên mật khẩu? Liên hệ quản trị viên để nhận link đặt lại qua email.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Quên mật khẩu?' })).toBeNull();
  });

  it('an Admin sends the owner a reset link from the Staff page', async () => {
    const staffRow = {
      id: '5',
      email: 'user5@powerme.test',
      full_name: 'Nhân Viên',
      phone_number: null,
      role: 'operator_staff',
      account_status: 'active',
      created_at: CREATED,
      is_master: false,
      activated: true,
      operator_id: '1',
      operator_name: 'SaiGon EV Partners',
      site_id: null,
      site_code: null,
    };
    const seen = fakeCsms({
      'GET /api/auth/v1/me': {
        status: 200,
        body: { ...staffMe, user_id: '1', role: 'admin', operator: undefined, sites: undefined },
      },
      'GET /api/admin/v1/users': {
        status: 200,
        body: { items: [staffRow], total: 1, page: 1, page_size: 10 },
      },
      'GET /api/admin/v1/operators': { status: 200, body: { items: [], total: 0 } },
      'POST /api/admin/v1/users/5/password-reset': { status: 202, body: { status: 'accepted' } },
    });
    const { user } = renderApp('/admin/staff', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Tài khoản user5@powerme.test' }));
    await user.click(row.getByRole('button', { name: 'Thao tác cho user5@powerme.test' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Gửi link đặt lại mật khẩu' }));
    const dialog = within(
      screen.getByRole('dialog', { name: 'Gửi link đặt lại mật khẩu cho user5@powerme.test' }),
    );
    expect(dialog.getByText(/Bạn\s+không thấy link hay mật khẩu/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Gửi link' }));
    expect(
      await screen.findByText('Đã gửi link đặt lại mật khẩu tới user5@powerme.test'),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.path === '/api/admin/v1/users/5/password-reset')!.body).toEqual({});
  });
});

describe('Đổi mật khẩu lần đầu (T272)', () => {
  it('only this screen opens until the Admin-set password is changed, then the area opens', async () => {
    const seen = fakeCsms({ 'PUT /api/auth/v1/me/password': { status: 200, body: TOKENS } });
    const { user, store } = renderApp(
      '/operator/charge-points',
      session({ ...STAFF, password_change_required: true }),
    );
    const form = within(await screen.findByRole('form', { name: 'Đổi mật khẩu lần đầu' }));
    expect(currentPath()).toBe('/operator/first-password');
    // No menu, no other page: the guard holds every route of the area.
    expect(screen.queryByRole('navigation')).toBeNull();
    await user.type(form.getByLabelText(/Mật khẩu hiện tại/), 'mat-khau-admin-dat');
    await user.type(form.getByLabelText('Mật khẩu mới'), 'mat-khau-cua-toi-1');
    await user.type(form.getByLabelText('Nhập lại mật khẩu mới'), 'mat-khau-cua-toi-1');
    await user.click(form.getByRole('button', { name: 'Đổi mật khẩu và tiếp tục' }));
    await waitFor(() => expect(currentPath()).toBe('/operator'));
    expect(store.getState().auth.user?.password_change_required).toBe(false);
    expect(store.getState().auth.token).toBe('access-new');
    expect(seen.find((r) => r.method === 'PUT')!.body).toEqual({
      current_password: 'mat-khau-admin-dat',
      new_password: 'mat-khau-cua-toi-1',
    });
  });

  it('a 403 password_change_required from any API call sends the user to that screen', async () => {
    fakeCsms({
      'GET /api/auth/v1/me': {
        status: 403,
        body: { error: 'password_change_required', detail: 'password_change_required' },
      },
      'GET /api/admin/v1/users': {
        status: 403,
        body: { error: 'password_change_required', detail: 'password_change_required' },
      },
    });
    const { store } = renderApp('/admin/staff', session(ADMIN));
    await waitFor(() => expect(currentPath()).toBe('/admin/first-password'));
    expect(store.getState().auth.user?.password_change_required).toBe(true);
    expect(await screen.findByRole('form', { name: 'Đổi mật khẩu lần đầu' })).toBeInTheDocument();
  });
});

describe('Đặt mật khẩu từ link (ADR-0035)', () => {
  it('reads the token from the fragment, checks the two passwords, shows the server rule', async () => {
    let answer: { status: number; body: unknown } = {
      status: 400,
      body: { error: 'password_too_common', detail: 'password_too_common' },
    };
    const seen = fakeCsms({ 'POST /api/auth/v1/password/reset': () => answer });
    const { user } = renderApp(`/reset-password#token=${TOKEN}`);
    const form = within(await screen.findByRole('form', { name: 'Đặt mật khẩu mới' }));
    await user.type(form.getByLabelText('Mật khẩu mới'), 'mot-mat-khau-dai');
    await user.type(form.getByLabelText('Nhập lại mật khẩu mới'), 'mot-mat-khau-khac');
    await user.click(form.getByRole('button', { name: 'Đặt mật khẩu' }));
    expect(form.getByText('Hai lần nhập mật khẩu không khớp')).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.clear(form.getByLabelText('Nhập lại mật khẩu mới'));
    await user.type(form.getByLabelText('Nhập lại mật khẩu mới'), 'mot-mat-khau-dai');
    await user.click(form.getByRole('button', { name: 'Đặt mật khẩu' }));
    expect(
      await form.findByText('Mật khẩu quá dễ đoán, hãy chọn mật khẩu khác'),
    ).toBeInTheDocument();
    answer = {
      status: 200,
      body: { status: 'password_set', email: 'moi@powerme.test' },
    };
    await user.click(form.getByRole('button', { name: 'Đặt mật khẩu' }));
    expect(
      await screen.findByText(
        'Mật khẩu của moi@powerme.test đã được đặt lại. Mọi phiên đăng nhập cũ đã bị đăng xuất.',
      ),
    ).toBeInTheDocument();
    expect(seen.filter((r) => r.method === 'POST').at(-1)!.body).toEqual({
      token: TOKEN,
      new_password: 'mot-mat-khau-dai',
    });
    expect(screen.getByRole('link', { name: 'Trang quản trị' })).toHaveAttribute(
      'href',
      '/admin/login',
    );
  });

  it('a used or expired link says so; a link without a token too', async () => {
    fakeCsms({
      'POST /api/auth/v1/password/reset': {
        status: 400,
        body: { error: 'invalid_token', detail: 'invalid_token' },
      },
    });
    const { user, unmount } = renderApp(`/reset-password#token=${TOKEN}`);
    const form = within(await screen.findByRole('form', { name: 'Đặt mật khẩu mới' }));
    await user.type(form.getByLabelText('Mật khẩu mới'), 'mot-mat-khau-dai');
    await user.type(form.getByLabelText('Nhập lại mật khẩu mới'), 'mot-mat-khau-dai');
    await user.click(form.getByRole('button', { name: 'Đặt mật khẩu' }));
    expect(await form.findByText(/Link không còn dùng được/)).toBeInTheDocument();
    unmount();
    renderApp('/reset-password');
    expect(await screen.findByText('Link không hợp lệ')).toBeInTheDocument();
  });
});

describe('Hồ sơ của tôi (ADR-0035)', () => {
  it('Operator: account, stations as links, edit name and phone', async () => {
    const seen = fakeCsms({
      'GET /api/auth/v1/me': { status: 200, body: staffMe },
      'PATCH /api/auth/v1/me': {
        status: 200,
        body: { ...staffMe, full_name: 'Trần Nghĩa', phone_number: '+84903334444' },
      },
    });
    const { user } = renderApp('/operator/profile', session(STAFF));
    expect(await screen.findByRole('heading', { name: 'Hồ sơ của tôi' })).toBeInTheDocument();
    expect(await screen.findByText('SaiGon EV Partners')).toBeInTheDocument();
    const stations = within(screen.getByRole('list', { name: 'Trạm được phân công' }));
    expect(stations.getByRole('link', { name: 'Trạm Q3' })).toHaveAttribute(
      'href',
      '/operator/stations/6',
    );
    expect(stations.getByText('Đang thao tác')).toBeInTheDocument();
    const form = within(screen.getByRole('form', { name: 'Thông tin cá nhân' }));
    await user.clear(form.getByLabelText('Họ tên'));
    await user.type(form.getByLabelText('Họ tên'), 'Trần Nghĩa');
    await user.type(form.getByLabelText('Số điện thoại (để trống để xoá)'), '0903334444');
    await user.click(form.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã lưu thông tin cá nhân.')).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'PATCH')!.body).toEqual({
      full_name: 'Trần Nghĩa',
      phone_number: '0903334444',
    });
    expect(screen.getByRole('link', { name: 'Hồ sơ của tôi' })).toHaveAttribute(
      'href',
      '/operator/profile',
    );
  });

  it('change password: wrong current is shown; success stores the new tokens', async () => {
    let answer: { status: number; body: unknown } = {
      status: 403,
      body: { error: 'invalid_current_password', detail: 'invalid_current_password' },
    };
    const seen = fakeCsms({
      'GET /api/auth/v1/me': {
        status: 200,
        body: { ...staffMe, role: 'admin', is_master: true, operator: undefined, sites: undefined },
      },
      'PUT /api/auth/v1/me/password': () => answer,
    });
    const { user, store } = renderApp('/admin/profile', session(ADMIN));
    expect(await screen.findByText('Quản trị viên chính')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Trạm được phân công' })).toBeNull();
    const form = within(screen.getByRole('form', { name: 'Đổi mật khẩu' }));
    await user.type(form.getByLabelText('Mật khẩu hiện tại'), 'cu-mat-khau-1');
    await user.type(form.getByLabelText('Mật khẩu mới'), 'moi-mat-khau-12');
    await user.type(form.getByLabelText('Nhập lại mật khẩu mới'), 'moi-mat-khau-12');
    await user.click(form.getByRole('button', { name: 'Đổi mật khẩu' }));
    expect(await form.findByText('Mật khẩu hiện tại không đúng')).toBeInTheDocument();
    answer = { status: 200, body: TOKENS };
    await user.click(form.getByRole('button', { name: 'Đổi mật khẩu' }));
    expect(
      await screen.findByText(/Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất/),
    ).toBeInTheDocument();
    await waitFor(() => expect(store.getState().auth.token).toBe('access-new'));
    expect(store.getState().auth.refreshToken).toBe('refresh-new');
    expect(store.getState().auth.user?.user_id).toBe('1');
    expect(seen.filter((r) => r.method === 'PUT').at(-1)!.body).toEqual({
      current_password: 'cu-mat-khau-1',
      new_password: 'moi-mat-khau-12',
    });
  });

  it('an Operator with no station can still open their profile', async () => {
    fakeCsms({
      'GET /api/operator/v1/me': {
        status: 200,
        body: { ...STAFF, site_id: null, site_code: null, site_name: null },
      },
      'GET /api/auth/v1/me': {
        status: 200,
        body: { ...staffMe, sites: [], current_site_id: null },
      },
    });
    renderApp('/operator/profile', session(STAFF));
    expect(
      await screen.findByText(
        'Bạn chưa được gán trạm nào. Liên hệ quản trị viên để được gán trạm.',
      ),
    ).toBeInTheDocument();
  });
});
