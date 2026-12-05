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
  it('Admin can read detail and notes without any cancel control or request', async () => {
    const seen = fakeCsms({ 'GET /api/admin/v1/reservations/42': { body: detail } });
    renderApp('/admin/reservations/42', session(ADMIN));
    await screen.findByRole('heading', { name: 'Đặt chỗ #42' });
    await screen.findByText('Trạm riêng · ID 5');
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
    await screen.findByText('Trạm mới · ID 5');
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
    await screen.findByText('Trạm riêng · ID 5');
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
    await screen.findByText('Trạm riêng · ID 5');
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
