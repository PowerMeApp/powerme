/**
 * T257: weekdays in the "Tạo biểu giá" form (Admin and Operator). Bands that apply every day are
 * sent as before (sorted by start time, no `days`); EVN-style bands carry `days`; a gap on one
 * weekday names it; the form keeps its own price rule (no 100.000 cap).
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { ADMIN, fakeCsms, renderApp, session, STAFF } from './render';

vi.setConfig({ testTimeout: 15_000 });

const A = '/api/admin/v1/operators/1';
const EMPTY_PAGE = { body: { items: [], total: 0, page: 1, page_size: 20 } };
const BOARD = {
  body: { site: null, default: { current: null, upcoming: [] }, source: null },
};
const CREATED = { status: 201, body: { id: '7', effective_from: '2027-01-02' } };

function open(role: 'admin' | 'operator') {
  const base = role === 'admin' ? A : '/api/operator/v1';
  const seen = fakeCsms({
    'GET /api/admin/v1/operators': {
      body: {
        items: [{ id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV', status: 'active' }],
        total: 1,
        page: 1,
        page_size: 100,
      },
    },
    'GET /api/admin/v1/sites': { body: { items: [] } },
    [`GET ${base}/tariff-plans`]: EMPTY_PAGE,
    [`GET ${base}/tariff-plans/current`]: BOARD,
    [`POST ${base}/tariff-plans`]: CREATED,
  });
  const ctx = renderApp(`/${role}/tariffs`, session(role === 'admin' ? ADMIN : STAFF));
  return { ...ctx, seen, posted: () => seen.find((r) => r.method === 'POST') };
}
type User = ReturnType<typeof open>['user'];

/** Opens the form and fills rows of [band, from, to, price, days preset]. */
async function fill(user: User, rows: [string, string, string, string, string?][]) {
  await user.click(await screen.findByRole('button', { name: 'Tạo biểu giá' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá' }));
  for (let i = 1; i < rows.length; i++)
    await user.click(dialog.getByRole('button', { name: 'Thêm khung' }));
  const set = (label: string, value: string) =>
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  rows.forEach(([band, from, to, price, days = 'all'], i) => {
    const n = i + 1;
    set(`Loại khung ${n}`, band);
    set(`Từ (khung ${n})`, from);
    set(`Đến (khung ${n})`, to);
    set(`Giá khung ${n} (₫/kWh)`, price);
    set(`Thứ áp dụng (khung ${n})`, days);
  });
  return dialog;
}
async function create(user: User, dialog: Awaited<ReturnType<typeof fill>>) {
  await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
  const confirm = within(await screen.findByRole('dialog', { name: 'Tạo biểu giá mới?' }));
  await user.click(confirm.getByRole('button', { name: 'Tạo và áp dụng' }));
  await screen.findByText(/Đã tạo #7/);
}
const band = (b: string, from: string, to: string, price: number, days?: number[]) => ({
  band: b,
  time_start: from,
  time_end: to,
  price_per_kwh_vnd: price,
  ...(days ? { days } : {}),
});

describe('"Tạo biểu giá" with weekdays', () => {
  it.each(['admin', 'operator'] as const)(
    '%s: every-day bands typed out of order are sent sorted by start time, without days',
    async (role) => {
      const { user, posted } = open(role);
      const dialog = await fill(user, [
        ['normal', '20:00', '24:00', '3800'],
        ['off_peak', '00:00', '06:00', '2800'],
        ['peak', '06:00', '20:00', '5500'],
      ]);
      await create(user, dialog);
      expect((posted()!.body as { periods: unknown }).periods).toEqual([
        band('off_peak', '00:00', '06:00', 2800),
        band('peak', '06:00', '20:00', 5500),
        band('normal', '20:00', '24:00', 3800),
      ]);
      const keys = ['effective_from', 'periods', ...(role === 'admin' ? ['site_id'] : [])];
      expect(Object.keys(posted()!.body as object).sort()).toEqual(keys);
    },
  );

  it.each(['admin', 'operator'] as const)('%s: T2–T7 and Sunday bands carry days', async (role) => {
    const { user, posted } = open(role);
    const dialog = await fill(user, [
      ['normal', '00:00', '17:30', '5500'],
      ['peak', '17:30', '24:00', '7000', 'mon_sat'],
      // Above the Pricing Lab cap: this form keeps its own rule.
      ['normal', '17:30', '24:00', '150000', 'sun'],
    ]);
    await create(user, dialog);
    expect((posted()!.body as { periods: unknown }).periods).toEqual([
      band('normal', '00:00', '17:30', 5500),
      band('peak', '17:30', '24:00', 7000, [1, 2, 3, 4, 5, 6]),
      band('normal', '17:30', '24:00', 150_000, [7]),
    ]);
  });

  it('a gap on Sunday only names Sunday and sends nothing', async () => {
    const { user, posted } = open('operator');
    const dialog = await fill(user, [
      ['normal', '00:00', '17:30', '5500'],
      ['peak', '17:30', '24:00', '7000', 'mon_sat'],
    ]);
    await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
    expect(
      await dialog.findByText('Chủ nhật: Khung cuối cùng phải kết thúc lúc 24:00'),
    ).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Tạo biểu giá mới?' })).toBeNull();
    expect(posted()).toBeUndefined();
  });

  it('Escape on the confirmation keeps the form, its bands and the focus inside it', async () => {
    const { user } = open('operator');
    const dialog = await fill(user, [['normal', '00:00', '24:00', '5500']]);
    await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
    await screen.findByRole('dialog', { name: 'Tạo biểu giá mới?' });
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Tạo biểu giá mới?' })).toBeNull(),
    );
    expect(dialog.getByLabelText('Giá khung 1 (₫/kWh)')).toHaveValue('5500');
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Tạo biểu giá' })).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Tạo biểu giá' })).toBeVisible();
  });

  it('a gap on every day reads as before, with no weekday', async () => {
    const { user } = open('operator');
    const dialog = await fill(user, [
      ['normal', '00:00', '06:00', '5500'],
      ['peak', '07:00', '24:00', '7000'],
    ]);
    await user.click(dialog.getByRole('button', { name: 'Tạo biểu giá' }));
    expect(await dialog.findByText('Hở giờ: khung trước kết thúc 06:00')).toBeVisible();
  });
});
