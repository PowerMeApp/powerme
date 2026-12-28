/**
 * ADR-0034 against a fake CSMS: "Quên mật khẩu" (always the same answer), "Đặt mật khẩu" from the
 * emailed link (token in the URL fragment), and "Hồ sơ của tôi" (stations of an Operator, edit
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

describe('Quên mật khẩu (ADR-0034)', () => {
  it('login links to it; the answer never says whether the email exists', async () => {
    const seen = fakeCsms({
      'POST /api/auth/v1/password/forgot': { status: 202, body: { status: 'accepted' } },
    });
    const { user } = renderApp('/admin/login');
    await user.click(await screen.findByRole('link', { name: 'Quên mật khẩu?' }));
    expect(currentPath()).toBe('/admin/forgot-password');
    const form = within(screen.getByRole('form', { name: 'Quên mật khẩu' }));
    await user.type(form.getByLabelText('Email'), ' who@powerme.test ');
    await user.click(form.getByRole('button', { name: 'Gửi link đặt lại mật khẩu' }));
    expect(
      await screen.findByText(/Nếu who@powerme.test là tài khoản PowerMe đang hoạt động/),
    ).toBeInTheDocument();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({ email: 'who@powerme.test' });
    expect(screen.getByRole('link', { name: 'Quay lại đăng nhập' })).toHaveAttribute(
      'href',
      '/admin/login',
    );
  });
});

describe('Đặt mật khẩu từ link (ADR-0034)', () => {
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

describe('Hồ sơ của tôi (ADR-0034)', () => {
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
