import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter } from 'react-router';
import { Providers, AppRoutes } from '../src/App';
import { createStore } from '../src/core/store/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReservationDetail } from '@powerme/shared';
import { ADMIN, STAFF, fakeCsms, renderApp, session } from './render';
import { tokenRefreshed } from '../src/core/auth/authSlice';
import { reservationSearch } from '../src/features/reservations/api';

const detail: ReservationDetail = {
  id: '9',
  reservation_no: 42,
  status: 'active',
  delivery_state: 'accepted',
  expiry_reason: null,
  cancellation: null,
  created_at: '2026-12-04T01:00:00Z',
  expires_at: '2026-12-04T03:00:00Z',
  updated_at: '2026-12-04T01:00:00Z',
  driver_id: '20',
  site_id: '5',
  charge_point_id: '6',
  display_code: 'Q1-01',
  connector_no: 1,
  held_vnd: 25000,
  fee_vnd: 0,
  eta_seconds: null,
  tariff_band: null,
  buffer_minutes: null,
  hold_minutes: null,
  policy_version: null,
  hold_mode: null,
  no_show_fee_vnd: null,
  late_cancel_fee_vnd: null,
  operational_note: 'Ghi chú gốc',
  note_version: 0,
  note_updated_at: null,
  site: { id: '5', name: 'Trạm riêng', address: 'Địa chỉ riêng' },
  charge_point: { id: '6', display_code: 'Q1-01' },
  connector: { id: '7', number: 1, type: 'ccs2' },
  vehicle: null,
  history_complete: false,
};
const page = (items: unknown[], total = items.length) => ({ items, total, page: 1, page_size: 20 });
const path = '/api/operator/v1/reservations/42';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('booking API and roles', () => {
  it('uses exact scoped list and collection allowlists', () => {
    expect(
      reservationSearch(
        {
          status: 'active',
          driver_id: '20',
          site_id: '5',
          date_from: '2026-12-01',
          date_to: '2026-12-04',
          page: 2,
        },
        'operator',
      ),
    ).toBe(
      'status=active&driver_id=20&date_from=2026-12-01&date_to=2026-12-04&page=2&page_size=20',
    );
    expect(reservationSearch({ type: 'note', status: 'active', page: 3 }, 'admin', 'actions')).toBe(
      'type=note&page=3&page_size=20',
    );
  });
  it('hides the site filter for Operator and pages/filters on the server', async () => {
    const seen = fakeCsms({ 'GET /api/operator/v1/reservations': { body: page([detail], 45) } });
    const { user } = renderApp('/operator/reservations', session(STAFF));
    await screen.findByRole('link', { name: '#42' });
    expect(screen.queryByLabelText('ID trạm')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(seen.some((r) => r.search.includes('page=2'))).toBe(true));
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'fulfilled');
    await waitFor(() => expect(seen.at(-1)?.search).toContain('status=fulfilled&page=1'));
    expect(screen.getByText('Đã xác nhận tới trạm', { selector: 'option' })).toBeInTheDocument();
  });
  it('Operator searches historical driver names server-side and resets a pending search to page 1', async () => {
    const seen = fakeCsms({
      'GET /api/operator/v1/reservations': {
        body: page([{ ...detail, driver_name: 'N*** V*** A***' }], 45),
      },
    });
    const { user } = renderApp('/operator/reservations', session(STAFF));
    await screen.findByRole('link', { name: '#42' });
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Tên tài xế' }), {
      target: { value: 'Nguyễn' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Sau ›' }));
    await waitFor(() =>
      expect(seen.filter((r) => r.search.includes('driver_q=')).at(-1)?.search).toContain('page=1'),
    );
    expect(
      seen.filter((r) => r.search.includes('driver_q=')).every((r) => r.search.includes('page=1')),
    ).toBe(true);
    expect(seen.every((r) => !r.path.startsWith('/api/admin/'))).toBe(true);
    // The filtered page re-renders after the debounced search answers: wait for the row.
    expect(await screen.findByText('N*** V*** A*** · #20')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    expect(screen.getByRole('searchbox', { name: 'Tên tài xế' })).toHaveValue('');
    await waitFor(() =>
      expect(seen.filter((r) => r.path.endsWith('/reservations')).at(-1)?.search).not.toContain(
        'driver_q',
      ),
    );
  });
  it('Admin can read detail and notes without any cancel control or request', async () => {
    const seen = fakeCsms({ 'GET /api/admin/v1/reservations/42': { body: detail } });
    renderApp('/admin/reservations/42', session(ADMIN));
    await screen.findByRole('heading', { name: 'Đặt chỗ #42' });
    await screen.findByText('Trạm riêng');
    expect(screen.queryByRole('button', { name: 'Yêu cầu hủy' })).not.toBeInTheDocument();
    expect(seen.some((r) => r.path.endsWith('/cancel'))).toBe(false);
  });
  it('blocks an Operator from Admin routes', async () => {
    const seen = fakeCsms({});
    renderApp('/admin/reservations', session(STAFF));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/operator'));
    expect(seen.some((r) => r.path.startsWith('/api/admin/'))).toBe(false);
  });
  it('shows empty and read-error states without fabricated rows', async () => {
    const routes = { 'GET /api/operator/v1/reservations': { body: page([]), status: 200 } };
    fakeCsms(routes);
    const { user } = renderApp('/operator/reservations', session(STAFF));
    await screen.findByText('Không có đặt chỗ khớp bộ lọc.');
    routes['GET /api/operator/v1/reservations'] = {
      status: 500,
      body: { error: 'internal_error' } as never,
    };
    await user.click(screen.getByRole('button', { name: 'Tải lại' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('booking note concurrency and identity', () => {
  it('does not render a late response for a previously visited booking', async () => {
    fakeCsms({
      [`GET ${path}`]: { body: detail },
      'GET /api/operator/v1/reservations/43': {
        body: {
          ...detail,
          reservation_no: 43,
          site: { ...detail.site, name: 'Trạm mới', address: 'Địa chỉ mới' },
        },
      },
    });
    const fetcher = globalThis.fetch;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: Request) => {
      if (new URL(input.url).pathname === path) await gate;
      return fetcher(input);
    });
    const { user } = renderApp(
      '/operator/reservations/42',
      session(STAFF),
      <Link to="/operator/reservations/43">Đặt chỗ khác</Link>,
    );
    await user.click(screen.getByRole('link', { name: 'Đặt chỗ khác' }));
    await screen.findByText('Trạm mới');
    await act(async () => {
      release();
      await gate;
    });
    expect(screen.getByRole('heading', { name: 'Đặt chỗ #43' })).toBeInTheDocument();
    expect(screen.queryByText('Địa chỉ riêng')).not.toBeInTheDocument();
  });
  it('preserves draft on token refresh and 409, then explicitly rebases on a reloaded version', async () => {
    const routes = {
      [`GET ${path}`]: { body: detail },
      [`PATCH ${path}`]: { status: 409, body: { error: 'note_version_conflict' } },
    };
    const seen = fakeCsms(routes);
    const { user, store } = renderApp('/operator/reservations/42?tab=note', session(STAFF));
    const input = await screen.findByRole('textbox', { name: 'Ghi chú vận hành' });
    await user.clear(input);
    await user.type(input, 'Bản nháp riêng');
    act(() => {
      store.dispatch(
        tokenRefreshed({ access_token: 'refreshed', expires_in: 900 } as Parameters<
          typeof tokenRefreshed
        >[0]),
      );
    });
    expect(input).toHaveValue('Bản nháp riêng');
    await user.click(screen.getByRole('button', { name: 'Lưu ghi chú' }));
    await screen.findByText(/Bản nháp của bạn được giữ nguyên/);
    routes[`GET ${path}`] = {
      body: { ...detail, operational_note: 'Ghi chú người khác', note_version: 1 },
    };
    await user.click(screen.getByRole('button', { name: 'Tải ghi chú mới nhất' }));
    await screen.findByText(/Ghi chú máy chủ \(phiên bản 1\)/);
    expect(input).toHaveValue('Bản nháp riêng');
    await user.click(screen.getByRole('button', { name: 'Dùng phiên bản mới, giữ bản nháp' }));
    await user.click(screen.getByRole('button', { name: 'Lưu ghi chú' }));
    await waitFor(() =>
      expect(seen.filter((r) => r.method === 'PATCH').at(-1)?.body).toEqual({
        operational_note: 'Bản nháp riêng',
        note_version: 1,
      }),
    );
  });
  it('clears stale PII and mutation controls after a 404 refresh', async () => {
    const routes: Record<string, { body: unknown; status?: number }> = {
      [`GET ${path}`]: { body: detail },
    };
    fakeCsms(routes);
    const { user } = renderApp('/operator/reservations/42', session(STAFF));
    await screen.findByText('Trạm riêng');
    routes[`GET ${path}`] = { status: 404, body: { error: 'reservation_not_found' } };
    await user.click(screen.getByRole('button', { name: 'Tải lại' }));
    await screen.findByText('Không tìm thấy đặt chỗ trong phạm vi truy cập.');
    expect(screen.queryByText('Địa chỉ riêng')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yêu cầu hủy' })).not.toBeInTheDocument();
  });
});

describe('booking cancellation intent', () => {
  it.each([
    'cancellation_pending',
    'cancellation_payload_conflict',
    'idempotency_conflict',
    'reservation_terminal',
  ])('reconciles 409 %s without a new cancellation attempt', async (code) => {
    const seen = fakeCsms({
      [`GET ${path}`]: { body: detail },
      [`POST ${path}/cancel`]: { status: 409, body: { error: code } },
    });
    const { user } = renderApp('/operator/reservations/42', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Yêu cầu hủy' }));
    await user.type(screen.getByLabelText('Lý do hủy'), 'Bảo trì');
    await user.click(screen.getByRole('button', { name: 'Gửi yêu cầu hủy' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Yêu cầu hủy' })).toBeDisabled();
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(seen.filter((r) => r.path === path).length).toBeGreaterThan(1);
  });
  it('handles a cancellation response after StrictMode effect replay', async () => {
    fakeCsms({
      [`GET ${path}`]: { body: detail },
      [`POST ${path}/cancel`]: {
        status: 202,
        body: {
          reservation_no: 42,
          outcome: 'rejected',
          action: {
            id: 'a',
            cause: 'operator',
            result: 'rejected',
            reason: 'Bảo trì',
            requested_at: '2026-12-04T01:01:00Z',
          },
        },
      },
    });
    render(
      <StrictMode>
        <Providers store={createStore(session(STAFF))}>
          <MemoryRouter initialEntries={['/operator/reservations/42']}>
            <AppRoutes />
          </MemoryRouter>
        </Providers>
      </StrictMode>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Yêu cầu hủy' }));
    await user.type(screen.getByLabelText('Lý do hủy'), 'Bảo trì');
    await user.click(screen.getByRole('button', { name: 'Gửi yêu cầu hủy' }));
    await screen.findByText(/Trụ từ chối yêu cầu hủy/);
    expect(screen.getByRole('button', { name: 'Yêu cầu hủy' })).toBeEnabled();
  });
  it('keeps an uncertain key across a remount and never sends another POST', async () => {
    const seen = fakeCsms({
      [`GET ${path}`]: { body: detail },
      [`POST ${path}/cancel`]: 'network',
    });
    const first = renderApp('/operator/reservations/42', session(STAFF));
    await first.user.click(await screen.findByRole('button', { name: 'Yêu cầu hủy' }));
    await first.user.type(screen.getByLabelText('Lý do hủy'), '  Trụ bảo trì  ');
    await first.user.dblClick(screen.getByRole('button', { name: 'Gửi yêu cầu hủy' }));
    await screen.findByText(/Chưa xác định kết quả tại trụ/);
    const posts = seen.filter((r) => r.method === 'POST' && r.path.endsWith('/cancel'));
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ reason: 'Trụ bảo trì' });
    expect(posts[0]?.idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
    const saved = sessionStorage.getItem('powerme.booking.cancel:10:1:5:42');
    expect(saved).toContain(posts[0]!.idempotencyKey!);
    first.unmount();
    renderApp('/operator/reservations/42', session(STAFF));
    expect(await screen.findByRole('button', { name: 'Yêu cầu hủy' })).toBeDisabled();
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(1);
  });
  it('does not unlock an uncertain retry from the previous rejected receipt', async () => {
    const old = {
      ...detail,
      cancellation: {
        cause: 'operator',
        reason: 'Bảo trì',
        result: 'rejected',
        requested_at: '2026-12-04T01:01:00Z',
      },
    };
    const seen = fakeCsms({ [`GET ${path}`]: { body: old }, [`POST ${path}/cancel`]: 'network' });
    const { user } = renderApp('/operator/reservations/42', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Yêu cầu hủy' }));
    expect(screen.getByLabelText('Lý do hủy')).toHaveAttribute('readonly');
    await user.click(screen.getByRole('button', { name: 'Gửi yêu cầu hủy' }));
    await screen.findByText(/Chưa xác định kết quả tại trụ/);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Yêu cầu hủy' })).toBeDisabled());
    await user.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái' }));
    expect(screen.getByRole('button', { name: 'Yêu cầu hủy' })).toBeDisabled();
    expect(seen.filter((r) => r.method === 'POST')).toHaveLength(1);
  });
  it.each(['unknown', 'accepted', 'pending'])(
    '202 %s remains pending, with no completion or refund claim',
    async (outcome) => {
      fakeCsms({
        [`GET ${path}`]: { body: detail },
        [`POST ${path}/cancel`]: {
          status: 202,
          body: {
            reservation_no: 42,
            outcome,
            action: {
              id: 'action',
              cause: 'operator',
              reason: 'Bảo trì',
              result: outcome,
              requested_at: '2026-12-04T01:02:00Z',
            },
          },
        },
      });
      const { user } = renderApp('/operator/reservations/42', session(STAFF));
      await user.click(await screen.findByRole('button', { name: 'Yêu cầu hủy' }));
      await user.type(screen.getByLabelText('Lý do hủy'), 'Bảo trì');
      await user.click(screen.getByRole('button', { name: 'Gửi yêu cầu hủy' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Yêu cầu hủy' })).toBeDisabled();
      expect(screen.getByText('Đang giữ chỗ')).toBeInTheDocument();
      expect(screen.queryByText(/Đã hoàn tiền|Đã hủy thành công/)).not.toBeInTheDocument();
    },
  );
  it('permits a new key only after a definite rejection, preserving the reason', async () => {
    const seen = fakeCsms({
      [`GET ${path}`]: { body: detail },
      [`POST ${path}/cancel`]: {
        status: 202,
        body: {
          reservation_no: 42,
          outcome: 'rejected',
          action: {
            id: 'a',
            cause: 'operator',
            result: 'rejected',
            reason: 'Bảo trì',
            requested_at: '2026-12-04T01:01:00Z',
          },
        },
      },
    });
    const { user } = renderApp('/operator/reservations/42', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Yêu cầu hủy' }));
    await user.type(screen.getByLabelText('Lý do hủy'), 'Bảo trì');
    await user.click(screen.getByRole('button', { name: 'Gửi yêu cầu hủy' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Yêu cầu hủy' }));
    expect(screen.getByLabelText('Lý do hủy')).toHaveValue('Bảo trì');
    await user.click(screen.getByRole('button', { name: 'Gửi yêu cầu hủy' }));
    await waitFor(() => expect(seen.filter((r) => r.method === 'POST')).toHaveLength(2));
    const posts = seen.filter((r) => r.method === 'POST');
    expect(posts[0]?.idempotencyKey).not.toBe(posts[1]?.idempotencyKey);
    expect(posts[1]?.body).toEqual(posts[0]?.body);
  });
});

describe('booking child collections', () => {
  it('pauses polling while the document is hidden and resumes when visible', async () => {
    const seen = fakeCsms({ [`GET ${path}`]: { body: detail } });
    renderApp('/operator/reservations/42', session(STAFF));
    await screen.findByText('Trạm riêng');
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    act(() => {
      fireEvent(document, new Event('visibilitychange'));
    });
    const before = seen.filter((r) => r.path === path).length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(seen.filter((r) => r.path === path)).toHaveLength(before);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    act(() => {
      fireEvent(document, new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10100);
    });
    expect(seen.filter((r) => r.path === path).length).toBeGreaterThan(before);
  });
  it('pages actions from the server, resets page on filtering and uses recorded_at', async () => {
    const seen = fakeCsms({
      [`GET ${path}`]: { body: detail },
      [`GET ${path}/actions`]: {
        body: page(
          [{ id: '2', actor_id: '10', note: 'Lịch sử thực', recorded_at: '2026-12-04T02:00:00Z' }],
          50,
        ),
      },
    });
    const { user } = renderApp('/operator/reservations/42?tab=actions', session(STAFF));
    await screen.findByText('Lịch sử thực');
    expect(within(screen.getByRole('table')).getByText(/4\/12\/26/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(seen.at(-1)?.search).toContain('page=2'));
    await user.selectOptions(screen.getByLabelText('Loại'), 'note');
    await waitFor(() => expect(seen.at(-1)?.search).toBe('?type=note&page=1&page_size=20'));
    expect(screen.queryByLabelText('Trạng thái')).not.toBeInTheDocument();
  });
});

const bookingSite = {
  site_id: '5',
  site_code: 'Q1',
  site_name: 'Trạm riêng',
  address: 'Địa chỉ riêng',
};
describe('booking location navigation', () => {
  it('pages and searches sites on the server, then keeps site scope while filtering and paging bookings', async () => {
    const seen = fakeCsms({
      'GET /api/admin/v1/sites': { body: page([bookingSite], 45) },
      'GET /api/admin/v1/sites/5': { body: bookingSite },
      'GET /api/admin/v1/reservations': { body: page([detail], 45) },
    });
    const { user } = renderApp('/admin/reservations', session(ADMIN));
    await screen.findByRole('link', { name: 'Trạm riêng' });
    expect(seen.some((r) => r.path.includes('/reservations'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() =>
      expect(
        seen.some(
          (r) => r.path.endsWith('/sites') && new URLSearchParams(r.search).get('page') === '2',
        ),
      ).toBe(true),
    );
    fireEvent.change(screen.getByLabelText('Tìm trạm'), { target: { value: 'Q1' } });
    await waitFor(() =>
      expect(
        seen.some(
          (r) =>
            r.path.endsWith('/sites') &&
            new URLSearchParams(r.search).get('q') === 'Q1' &&
            new URLSearchParams(r.search).get('page') === '1',
        ),
      ).toBe(true),
    );
    await user.click(await screen.findByRole('link', { name: 'Trạm riêng' }));
    await screen.findByRole('link', { name: '#42' });
    expect(screen.queryByLabelText('ID trạm')).not.toBeInTheDocument();
    expect(screen.queryByText('ID trạm 5')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Q1-01' })).toHaveAttribute(
      'href',
      '/admin/charge-points/6',
    );
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() =>
      expect(
        seen.some(
          (r) =>
            r.path.endsWith('/reservations') &&
            new URLSearchParams(r.search).get('site_id') === '5' &&
            new URLSearchParams(r.search).get('page') === '2',
        ),
      ).toBe(true),
    );
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'fulfilled');
    await waitFor(() =>
      expect(
        seen.some(
          (r) =>
            r.path.endsWith('/reservations') &&
            new URLSearchParams(r.search).get('site_id') === '5' &&
            new URLSearchParams(r.search).get('status') === 'fulfilled' &&
            new URLSearchParams(r.search).get('page') === '1',
        ),
      ).toBe(true),
    );
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    await waitFor(() =>
      expect(
        new URLSearchParams(
          seen.filter((r) => r.path.endsWith('/reservations')).at(-1)?.search,
        ).get('site_id'),
      ).toBe('5'),
    );
    await user.click(screen.getByRole('link', { name: 'Đặt chỗ theo trạm' }));
    expect(await screen.findByLabelText('Tìm trạm')).toHaveValue('Q1');
  });
  it.each(['1.5', 'NaN', '-2'])(
    'normalizes invalid site page %s before requesting',
    async (raw) => {
      const seen = fakeCsms({ 'GET /api/admin/v1/sites': { body: page([]) } });
      renderApp('/admin/reservations?site_page=' + raw, session(ADMIN));
      await screen.findByText('Không có trạm khớp bộ lọc.');
      expect(
        new URLSearchParams(seen.find((r) => r.path.endsWith('/sites'))?.search).get('page'),
      ).toBe('1');
    },
  );
  it('links Operator codes directly using row identity without a CP lookup and preserves booking links', async () => {
    const seen = fakeCsms({
      'GET /api/operator/v1/reservations': {
        body: page([{ ...detail, charge_point_id: '987', display_code: 'Q1-99' }]),
      },
    });
    renderApp('/operator/reservations', session(STAFF));
    expect(await screen.findByRole('link', { name: 'Q1-99' })).toHaveAttribute(
      'href',
      '/operator/charge-points/987',
    );
    expect(screen.getByRole('link', { name: '#42' })).toHaveAttribute(
      'href',
      '/operator/reservations/42',
    );
    expect(seen.some((r) => r.path.includes('/charge-points'))).toBe(false);
    expect(seen.some((r) => r.path.endsWith('/reservations/42'))).toBe(false);
  });
  it('leaves older rows without CP identity as display-code text', async () => {
    fakeCsms({
      'GET /api/operator/v1/reservations': {
        body: page([{ ...detail, charge_point_id: undefined }]),
      },
    });
    renderApp('/operator/reservations', session(STAFF));
    await screen.findByRole('link', { name: '#42' });
    expect(screen.getByText(/Q1-01/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Q1-01' })).not.toBeInTheDocument();
  });
  it('uses nested CP identity and human site name in booking detail', async () => {
    fakeCsms({ ['GET ' + path]: { body: detail } });
    renderApp('/operator/reservations/42', session(STAFF));
    expect(await screen.findByRole('link', { name: 'Q1-01' })).toHaveAttribute(
      'href',
      '/operator/charge-points/6',
    );
    expect(screen.getByText('Trạm riêng')).toBeInTheDocument();
  });
});
