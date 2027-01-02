/** Screens 16 / 26 and the role guard (SRS Table 6, D31) against a fake CSMS. */
import { screen, waitFor } from '@testing-library/react';
import type { LoginResponse } from '@powerme/shared';
import { api } from '../src/core/api/api';
import { SESSION_KEY } from '../src/core/auth/authSlice';
import { ADMIN, currentPath, DEFAULT_SITES, fakeCsms, renderApp, session, STAFF } from './render';

// BR-P69: no public price simulator, so the login pages carry no link to one.
it.each(['/operator/login', '/admin/login'])(
  'has no public price simulator link on %s',
  async (path) => {
    renderApp(path);
    expect(await screen.findByRole('button', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /giả lập giá/i })).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="/price-simulator"]')).toBeNull();
  },
);

const ok = (user: typeof STAFF): { status: number; body: LoginResponse } => ({
  status: 200,
  body: {
    access_token: `token-${user.user_id}`,
    token_type: 'Bearer',
    expires_in: 900,
    refresh_token: `refresh-${user.user_id}`,
    refresh_expires_in: 43200,
    user,
  },
});
const fail = (status: number, error: string, headers?: Record<string, string>) => ({
  status,
  body: { error, detail: error },
  ...(headers ? { headers } : {}),
});

async function submit(user: ReturnType<typeof renderApp>['user'], email: string) {
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Mật khẩu'), 'mat-khau-123');
  await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
}

describe('Đăng nhập (màn 16 / 26) và phân quyền', () => {
  it.each([
    ['/operator', '/operator/login', 'Đăng nhập Trang đơn vị vận hành'],
    ['/admin/anything', '/admin/login', 'Đăng nhập Trang quản trị'],
  ])('chưa đăng nhập: %s → %s', async (from, to, heading) => {
    fakeCsms({});
    renderApp(from);
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(currentPath()).toBe(to);
  });

  it('operator đăng nhập ở màn 16 → Operator Dashboard, token lưu và gửi Bearer cho /me', async () => {
    const seen = fakeCsms({
      'POST /api/auth/v1/login': ok(STAFF),
      'GET /api/operator/v1/me': { status: 200, body: STAFF },
    });
    const { user } = renderApp('/operator/login');
    await submit(user, 'staff@powerme.test');
    expect(await screen.findByRole('heading', { name: 'Tổng quan vận hành' })).toBeInTheDocument();
    expect(currentPath()).toBe('/operator');
    expect(await screen.findByText(/Xin chào Trần Trọng Nghĩa/)).toBeInTheDocument();
    expect(screen.getByText('Nhân viên vận hành · SaiGon EV Partners')).toBeInTheDocument();
    expect(seen[0]).toMatchObject({
      method: 'POST',
      path: '/api/auth/v1/login',
      authorization: null,
      body: { email: 'staff@powerme.test', password: 'mat-khau-123' },
    });
    expect(seen.find((r) => r.path === '/api/operator/v1/me')?.authorization).toBe(
      'Bearer token-10',
    );
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!).token).toBe('token-10');
  });

  it.each([
    ['/operator/login', ADMIN, 'Đây là tài khoản Quản trị viên', '/admin/login'],
    ['/admin/login', STAFF, 'Đây là tài khoản Đơn vị vận hành', '/operator/login'],
  ])(
    'màn %s từ chối tài khoản của vai trò kia và không lưu token',
    async (path, who, text, link) => {
      fakeCsms({ 'POST /api/auth/v1/login': ok(who) });
      const { user } = renderApp(path);
      await submit(user, who.email);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(text);
      expect(alert.querySelector('a')).toHaveAttribute('href', link);
      expect(currentPath()).toBe(path);
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    },
  );

  it.each([
    [fail(401, 'invalid_credentials'), 'Email hoặc mật khẩu không đúng'],
    [fail(403, 'account_locked'), 'Tài khoản đã bị khoá'],
    [fail(403, 'operator_inactive'), 'Đơn vị vận hành đã ngừng hoạt động'],
    [fail(429, 'too_many_attempts', { 'Retry-After': '840' }), 'thử lại sau 14 phút'],
    [fail(503, 'auth_unavailable'), 'Máy chủ chưa bật đăng nhập'],
    ['network' as const, 'Không kết nối được máy chủ'],
  ])('lỗi đăng nhập %# hiện đúng thông báo và vẫn ở màn đăng nhập', async (response, text) => {
    fakeCsms({ 'POST /api/auth/v1/login': response });
    const { user } = renderApp('/operator/login');
    await submit(user, 'staff@powerme.test');
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(currentPath()).toBe('/operator/login');
  });

  it('operator mở /admin về /operator; admin mở /operator về /admin', async () => {
    fakeCsms({
      'GET /api/operator/v1/me': { status: 200, body: STAFF },
      'GET /api/admin/v1/me': { status: 200, body: ADMIN },
    });
    const op = renderApp('/admin', session(STAFF));
    await screen.findByRole('heading', { name: 'Tổng quan vận hành' });
    expect(currentPath()).toBe('/operator');
    op.unmount();
    renderApp('/operator', session(ADMIN));
    await screen.findByRole('heading', { name: 'Tổng quan nền tảng' });
    expect(currentPath()).toBe('/admin');
  });

  it('đăng xuất xoá token và về màn đăng nhập của khu vực', async () => {
    fakeCsms({ 'GET /api/admin/v1/me': { status: 200, body: ADMIN } });
    sessionStorage.setItem(SESSION_KEY, '{}');
    const { user } = renderApp('/admin', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Đăng xuất' }));
    expect(currentPath()).toBe('/admin/login');
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it.each([[fail(401, 'unauthorized')], [fail(403, 'account_locked')]])(
    'phiên khôi phục bị CSMS từ chối ở /me → đăng xuất',
    async (response) => {
      fakeCsms({ 'GET /api/operator/v1/me': response });
      renderApp('/operator', session(STAFF));
      await waitFor(() => expect(currentPath()).toBe('/operator/login'));
    },
  );

  it('token hết hạn khi đang mở → tự đăng xuất', async () => {
    fakeCsms({ 'GET /api/operator/v1/me': { status: 200, body: STAFF } });
    renderApp('/operator', session(STAFF, 150));
    await screen.findByRole('heading', { name: 'Tổng quan vận hành' });
    await waitFor(() => expect(currentPath()).toBe('/operator/login'), { timeout: 2000 });
  });

  it('blocks a direct link until Admin assigns a site, then retries in place', async () => {
    // T246: no station assigned → GET /sites is 403 site_not_assigned.
    const sites: { status: number; body: unknown } = fail(403, 'site_not_assigned');
    const seen = fakeCsms({
      'GET /api/operator/v1/me': { body: { ...STAFF, site_id: null } },
      'GET /api/operator/v1/sites': sites,
      'GET /api/operator/v1/promotions': { body: { items: [], total: 0 } },
    });
    const { user } = renderApp('/operator/promotions', session(STAFF));
    expect(await screen.findByRole('heading', { name: 'Chưa được giao trạm sạc' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Liên hệ quản trị viên');
    expect(screen.getByRole('button', { name: 'Đăng xuất' })).toBeVisible();
    expect(seen.map((r) => r.path).sort()).toEqual([
      '/api/operator/v1/me',
      '/api/operator/v1/sites',
    ]);
    Object.assign(sites, { status: 200, body: DEFAULT_SITES });
    await user.click(screen.getByRole('button', { name: 'Kiểm tra lại' }));
    expect(await screen.findByText('Chưa có khuyến mãi nào.')).toBeVisible();
    expect(currentPath()).toBe('/operator/promotions');
  });

  it('retries a cached site_not_assigned summary, then the pages open again', async () => {
    const profile = { body: { ...STAFF } };
    const summary = fail(403, 'site_not_assigned');
    const seen = fakeCsms({
      'GET /api/operator/v1/me': profile,
      'GET /api/operator/v1/summary': summary,
    });
    const { user } = renderApp('/operator/charge-points', session(STAFF));
    expect(await screen.findByRole('heading', { name: 'Chưa được giao trạm sạc' })).toBeVisible();
    profile.body.site_id = '8';
    // Any other summary error should leave the Operator pages accessible.
    summary.body = fail(503, 'unavailable').body;
    summary.status = 503;
    await user.click(screen.getByRole('button', { name: 'Kiểm tra lại' }));
    await user.click(await screen.findByRole('link', { name: 'Trạm sạc' }));
    // "Trạm sạc" is the table of assigned stations, even with one station.
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm được giao' })).toBeVisible();
    expect(currentPath()).toBe('/operator/stations');
    expect(seen.filter((r) => r.path === '/api/operator/v1/summary')).toHaveLength(2);
  });

  describe('T125: access token 900 s được làm mới bằng refresh token', () => {
    const withRefresh = () => ({
      ...session(STAFF),
      refreshToken: 'refresh-10',
      refreshExpiresAt: Date.now() + 3_600_000,
    });
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    it('401 → một lần refresh dùng chung cho các request song song → gửi lại bằng token mới', async () => {
      const seen = fakeCsms({});
      const record = globalThis.fetch as unknown as (r: Request) => Promise<Response>;
      globalThis.fetch = (async (r: Request) => {
        await record(r.clone());
        const path = new URL(r.url).pathname;
        if (path === '/api/auth/v1/refresh') {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return json(200, { access_token: 'token-new', token_type: 'Bearer', expires_in: 900 });
        }
        if (r.headers.get('Authorization') !== 'Bearer token-new')
          return json(401, { error: 'unauthorized', detail: 'unauthorized' });
        if (path === '/api/operator/v1/me') return json(200, STAFF);
        if (path === '/api/operator/v1/sites') return json(200, DEFAULT_SITES);
        // Màn tổng quan (FE-03) cũng gọi /summary; test này không quan tâm số liệu của nó.
        if (path === '/api/operator/v1/summary')
          return json(404, { error: 'not_found', detail: 'not_found' });
        return json(200, { items: [], total: 0, page: 1, page_size: 10 });
      }) as typeof fetch;
      const { store } = renderApp('/operator', withRefresh());
      void store.dispatch(api.endpoints.operatorFaults.initiate({ status: 'open', page: 1 }));
      expect(await screen.findByText(/Xin chào Trần Trọng Nghĩa/)).toBeInTheDocument();
      await waitFor(() =>
        expect(
          seen.filter((r) => r.path === '/api/operator/v1/faults').map((r) => r.authorization),
        ).toContain('Bearer token-new'),
      );
      const refreshes = seen.filter((r) => r.path === '/api/auth/v1/refresh');
      expect(refreshes).toHaveLength(1);
      expect(refreshes[0]).toMatchObject({ body: { refresh_token: 'refresh-10' } });
      expect(store.getState().auth).toMatchObject({
        token: 'token-new',
        refreshToken: 'refresh-10',
      });
      expect(currentPath()).toBe('/operator');
    });

    it.each([[fail(403, 'account_locked')], [fail(401, 'invalid_refresh_token')]])(
      'refresh bị từ chối (%#) → đăng xuất về màn đăng nhập',
      async (response) => {
        fakeCsms({
          'GET /api/operator/v1/me': fail(401, 'unauthorized'),
          'POST /api/auth/v1/refresh': response,
        });
        renderApp('/operator', withRefresh());
        await waitFor(() => expect(currentPath()).toBe('/operator/login'));
      },
    );

    it('mất mạng khi refresh → giữ phiên, báo lỗi kết nối', async () => {
      fakeCsms({
        'GET /api/operator/v1/me': fail(401, 'unauthorized'),
        'POST /api/auth/v1/refresh': 'network',
      });
      renderApp('/operator', withRefresh());
      expect(await screen.findByText('Không kết nối được máy chủ')).toBeInTheDocument();
      expect(currentPath()).toBe('/operator');
    });
  });
});
