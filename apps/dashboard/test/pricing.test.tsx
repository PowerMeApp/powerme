/** Screen 24 — Pricing & Promotions (FE-06, UC-OPS-06/07) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { Promotion, TariffScheduleView } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const TARIFFS = 'GET /api/operator/v1/tariffs';
const PUT = 'PUT /api/operator/v1/tariffs';
const PROMOS = 'GET /api/operator/v1/promotions';
const VIEW: TariffScheduleView = {
  current: {
    effective_from: '2026-01-01',
    effective_to: null,
    periods: [
      { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 2800 },
      { band: 'peak', time_start: '06:00', time_end: '20:00', price_per_kwh_vnd: 5500 },
      { band: 'normal', time_start: '20:00', time_end: '24:00', price_per_kwh_vnd: 3800 },
    ],
  },
  upcoming: [],
};
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
const promo = (id: string, over: Partial<Promotion> = {}): Promotion => ({
  id,
  promotion_code: `CODE${id}`,
  discount_type: 'percent',
  discount_value: 10,
  valid_from: day(-1),
  valid_to: day(10),
  active: true,
  ...over,
});
const PROMO_PAGE = {
  items: [
    promo('1'),
    promo('2', { valid_from: day(3), valid_to: day(5), active: false }),
    promo('3', { valid_from: day(-9), valid_to: day(-2), active: false }),
  ],
  total: 3,
  page: 1,
  page_size: 100,
};
/** The red message linked to an input (aria-describedby), right beneath it. */
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

describe('Giá & khuyến mãi (màn 24)', () => {
  it('shows the tariff in force with bands and prices; menu link', async () => {
    fakeCsms({ [TARIFFS]: { status: 200, body: VIEW } });
    renderApp('/operator/pricing', session(STAFF));
    const table = within(await screen.findByRole('region', { name: 'Đang áp dụng' }));
    const peak = within(table.getByRole('row', { name: 'Đang áp dụng 06:00' }));
    expect(peak.getByText('06:00 – 20:00')).toBeInTheDocument();
    expect(peak.getByText('Cao điểm')).toBeInTheDocument();
    expect(peak.getByText(/5\.500 ₫\/kWh/)).toBeInTheDocument();
    expect(table.getByText('20:00 – 24:00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Giá & khuyến mãi' })).toHaveAttribute(
      'href',
      '/operator/pricing',
    );
  });

  it('loads the assigned site tariff and labels a common tariff fallback', async () => {
    const seen = fakeCsms({ [TARIFFS]: { status: 200, body: { ...VIEW, source: 'operator' } } });
    renderApp('/operator/pricing', session(STAFF));
    expect(await screen.findByRole('region', { name: 'Đang dùng biểu giá chung' })).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Phạm vi biểu giá' })).toBeNull();
    expect(seen).toContainEqual(
      expect.objectContaining({
        path: '/api/operator/v1/tariffs',
        search: '?site_id=5',
      }),
    );
  });

  it('editor: a gap shows under the row that causes it; then confirm and PUT a sorted schedule', async () => {
    const seen = fakeCsms({
      [TARIFFS]: { status: 200, body: VIEW },
      [PUT]: { status: 200, body: VIEW },
    });
    const { user } = renderApp('/operator/pricing', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Lập biểu giá mới' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Lập biểu giá mới' }));
    // Pre-filled from the current schedule.
    expect(dialog.getByLabelText('Giá khung 2 (₫/kWh)')).toHaveValue('5500');
    const start2 = dialog.getByLabelText('Từ (khung 2)');
    await user.clear(start2);
    await user.type(start2, '07:00');
    await user.click(dialog.getByRole('button', { name: 'Tiếp tục' }));
    expect(errorUnder(start2)).toHaveTextContent('Hở giờ: khung trước kết thúc 06:00');
    expect(errorUnder(start2)).toHaveClass('form-error');
    expect(start2).toHaveAttribute('aria-invalid', 'true');
    expect(seen.some((r) => r.method === 'PUT')).toBe(false);
    // Fix it, change a price, and add nothing else.
    await user.clear(start2);
    await user.type(start2, '06:00');
    const price3 = dialog.getByLabelText('Giá khung 3 (₫/kWh)');
    await user.clear(price3);
    await user.type(price3, '4000');
    await user.click(dialog.getByRole('button', { name: 'Tiếp tục' }));
    expect(dialog.getByText(/Phiên đã quyết toán không đổi/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Áp dụng' }));
    expect(await screen.findByText(/Đã lập biểu giá mới, áp dụng từ/)).toHaveClass(
      'queue-note',
      'ok',
    );
    const request = seen.find((r) => r.method === 'PUT')!;
    expect(request.search).toBe('?site_id=5');
    const put = request.body as any;
    expect(put.effective_from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(put.periods).toEqual([
      { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 2800 },
      { band: 'peak', time_start: '06:00', time_end: '20:00', price_per_kwh_vnd: 5500 },
      { band: 'normal', time_start: '20:00', time_end: '24:00', price_per_kwh_vnd: 4000 },
    ]);
  });

  it('editor: the last period must end at 24:00, and a past date from the server shows under the date', async () => {
    fakeCsms({
      [TARIFFS]: { status: 200, body: VIEW },
      [PUT]: {
        status: 400,
        body: { error: 'effective_from_in_past', detail: 'effective_from_in_past' },
      },
    });
    const { user } = renderApp('/operator/pricing', session(STAFF));
    await user.click(await screen.findByRole('button', { name: 'Lập biểu giá mới' }));
    const dialog = within(await screen.findByRole('dialog'));
    const end3 = dialog.getByLabelText('Đến (khung 3)');
    await user.clear(end3);
    await user.type(end3, '23:00');
    await user.click(dialog.getByRole('button', { name: 'Tiếp tục' }));
    expect(errorUnder(end3)).toHaveTextContent('Khung cuối cùng phải kết thúc lúc 24:00');
    await user.clear(end3);
    await user.type(end3, '24:00');
    await user.click(dialog.getByRole('button', { name: 'Tiếp tục' }));
    await user.click(dialog.getByRole('button', { name: 'Áp dụng' }));
    const date = await dialog.findByLabelText('Áp dụng từ ngày');
    await waitFor(() =>
      expect(errorUnder(date)).toHaveTextContent('Ngày áp dụng không được ở quá khứ'),
    );
  });

  it('shows promotion statuses and explains who can manage promotions', async () => {
    fakeCsms({ [PROMOS]: { status: 200, body: PROMO_PAGE } });
    renderApp('/operator/pricing?tab=promotions', session(STAFF));
    const running = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE1' }));
    expect(running.getByText('Đang chạy')).toBeVisible();
    expect(running.getByText('10%')).toBeVisible();
    expect(screen.getByText('Sắp chạy')).toBeVisible();
    expect(screen.getByText('Đã kết thúc')).toBeVisible();
    expect(screen.getByText(/Quản trị viên quản lý khuyến mãi/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Tạo khuyến mãi|Sửa|Kết thúc|Ngừng/ })).toBeNull();
  });

  it('an Admin cannot open the screen', async () => {
    fakeCsms({});
    renderApp('/operator/pricing', session(ADMIN));
    await waitFor(() => expect(currentPath()).not.toBe('/operator/pricing'));
  });
});
