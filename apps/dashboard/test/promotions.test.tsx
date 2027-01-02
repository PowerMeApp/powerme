/**
 * T210c "Bảng giá & khuyến mãi > Khuyến mãi" (own page; was a tab of T210's "Giá & khuyến mãi")
 * against a fake CSMS. Admin: create, edit, end early, filters and paging on the server, who
 * created / ended a promotion. Operator: the same table and filters, read-only (T209).
 */
import { screen, waitFor, within } from '@testing-library/react';
import type { Promotion } from '@powerme/shared';
import { ADMIN, currentPath, currentUrl, fakeCsms, renderApp, session, STAFF } from './render';

const PROMOS = 'GET /api/admin/v1/operators/1/promotions';
const OP_PROMOS = 'GET /api/operator/v1/promotions';
const POST_PROMO = 'POST /api/admin/v1/operators/1/promotions';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
const admin = { id: '1', full_name: 'PowerMe Admin' };
const promo = (id: string, over: Partial<Promotion> = {}): Promotion => ({
  id,
  promotion_code: `CODE${id}`,
  discount_type: 'percent',
  discount_value: 10,
  valid_from: day(-1),
  valid_to: day(10),
  active: true,
  created_by: admin,
  updated_by: admin,
  ended_by: null,
  applied_sessions: 0,
  discount_total_vnd: 0,
  ...over,
});
const PROMO_PAGE = {
  items: [
    promo('1'),
    promo('2', { valid_from: day(30), valid_to: day(40), active: false, created_by: null }),
    promo('3', { valid_from: day(-90), valid_to: day(-60), active: false, ended_by: admin }),
  ],
  total: 3,
  page: 1,
  page_size: 20,
};
const BASE = {
  'GET /api/admin/v1/operators': {
    status: 200,
    body: {
      items: [{ id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV', status: 'active' }],
      total: 1,
      page: 1,
      page_size: 100,
    },
  },
  [PROMOS]: { status: 200, body: PROMO_PAGE },
  [OP_PROMOS]: { status: 200, body: PROMO_PAGE },
};
const rowNames = () =>
  screen
    .queryAllByRole('row')
    .map((r) => r.getAttribute('aria-label'))
    .filter((n) => n?.startsWith('Khuyến mãi '));
/** Query sent with the last promotion list request on `route`. */
const lastQuery = (seen: ReturnType<typeof fakeCsms>, route = PROMOS) =>
  new URLSearchParams(seen.filter((r) => `${r.method} ${r.path}` === route).at(-1)?.search ?? '');

describe('Bảng giá & khuyến mãi > Khuyến mãi (Admin)', () => {
  it('lists who created and who ended each promotion ("Không rõ" before it was recorded)', async () => {
    fakeCsms(BASE);
    renderApp('/admin/promotions', session(ADMIN));
    const first = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE1' }));
    expect(first.getByText('PowerMe Admin')).toBeVisible();
    const old = within(screen.getByRole('row', { name: 'Khuyến mãi CODE2' }));
    expect(old.getByText('Không rõ')).toBeVisible();
    const ended = within(screen.getByRole('row', { name: 'Khuyến mãi CODE3' }));
    expect(ended.getAllByText('PowerMe Admin')).toHaveLength(2);
  });

  it('creates a promotion', async () => {
    const seen = fakeCsms({ ...BASE, [POST_PROMO]: { status: 201, body: promo('9') } });
    const { user } = renderApp('/admin/promotions', session(ADMIN));
    await user.click(await screen.findByRole('button', { name: 'Tạo khuyến mãi' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Tạo khuyến mãi' }));
    expect(dialog.getByText(/không đưa giá xuống dưới giá vốn điện/)).toBeVisible();
    await user.type(dialog.getByLabelText('Mã khuyến mãi'), 'tet2027');
    await user.selectOptions(dialog.getByLabelText('Loại giảm giá'), 'fixed_vnd');
    await user.type(dialog.getByLabelText('Giá trị (₫)'), '20000');
    await user.type(dialog.getByLabelText('Bắt đầu'), '2027-01-20T00:00');
    await user.type(dialog.getByLabelText('Kết thúc'), '2027-02-10T00:00');
    await user.click(dialog.getByRole('button', { name: 'Tạo' }));
    expect(await screen.findByText('Đã tạo khuyến mãi TET2027')).toBeVisible();
    const post = seen.find((r) => r.method === 'POST')!;
    expect(post.path).toBe('/api/admin/v1/operators/1/promotions');
    expect(post.body).toEqual({
      promotion_code: 'TET2027',
      discount_type: 'fixed_vnd',
      discount_value: 20000,
      valid_from: new Date('2027-01-20T00:00').toISOString(),
      valid_to: new Date('2027-02-10T00:00').toISOString(),
    });
  });

  it('edits a promotion (code locked); an ended one has no write buttons', async () => {
    const seen = fakeCsms({
      ...BASE,
      'PATCH /api/admin/v1/operators/1/promotions/1': {
        status: 200,
        body: promo('1', { discount_value: 15 }),
      },
    });
    const { user } = renderApp('/admin/promotions', session(ADMIN));
    const ended = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE3' }));
    expect(ended.queryByRole('button', { name: 'Thao tác cho CODE3' })).toBeNull();
    const row = within(screen.getByRole('row', { name: 'Khuyến mãi CODE1' }));
    await user.click(row.getByRole('button', { name: 'Thao tác cho CODE1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sửa' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Sửa khuyến mãi CODE1' }));
    expect(dialog.getByLabelText('Mã khuyến mãi')).toBeDisabled();
    const value = dialog.getByLabelText('Giá trị (%)');
    await user.clear(value);
    await user.type(value, '15');
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã cập nhật khuyến mãi CODE1')).toBeVisible();
    const patch = seen.find((r) => r.method === 'PATCH')!;
    expect(patch.path).toBe('/api/admin/v1/operators/1/promotions/1');
    expect(patch.body).toEqual(
      expect.objectContaining({ discount_type: 'percent', discount_value: 15 }),
    );
  });

  it('ends a promotion only after confirmation', async () => {
    const seen = fakeCsms({
      ...BASE,
      'POST /api/admin/v1/operators/1/promotions/1/deactivate': {
        status: 200,
        body: promo('1', { valid_to: day(0), active: false, ended_by: admin }),
      },
    });
    const { user } = renderApp('/admin/promotions', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE1' }));
    await user.click(row.getByRole('button', { name: 'Thao tác cho CODE1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Ngừng' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Ngừng khuyến mãi CODE1?' }));
    await user.click(confirm.getByRole('button', { name: 'Huỷ' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.click(row.getByRole('button', { name: 'Thao tác cho CODE1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Ngừng' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ngừng khuyến mãi' }),
    );
    expect(await screen.findByText('Đã ngừng khuyến mãi CODE1')).toBeVisible();
    expect(seen.find((r) => r.method === 'POST')!.path).toBe(
      '/api/admin/v1/operators/1/promotions/1/deactivate',
    );
  });

  it('sends code, status and validity days to the server (in the URL), then clears', async () => {
    const seen = fakeCsms(BASE);
    const { user } = renderApp('/admin/promotions', session(ADMIN));
    await screen.findByRole('row', { name: 'Khuyến mãi CODE1' });
    expect(rowNames()).toEqual(['Khuyến mãi CODE1', 'Khuyến mãi CODE2', 'Khuyến mãi CODE3']);
    expect(Object.fromEntries(lastQuery(seen))).toEqual({ page: '1', page_size: '20' });
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled();
    await user.type(screen.getByRole('searchbox', { name: 'Tìm mã' }), 'code2');
    await waitFor(() => expect(lastQuery(seen).get('q')).toBe('code2'));
    await user.clear(screen.getByRole('searchbox', { name: 'Tìm mã' }));
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'ended');
    await waitFor(() => expect(lastQuery(seen).get('state')).toBe('ended'));
    expect(lastQuery(seen).has('q')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled();
    expect(screen.getByLabelText('Trạng thái')).toHaveValue('');
    expect(rowNames()).toHaveLength(3);
  });

  it('a day range is sent as Vietnam-time instants covering both days', async () => {
    const seen = fakeCsms(BASE);
    renderApp('/admin/promotions?from=2026-12-01&to=2026-12-03', session(ADMIN));
    await screen.findByRole('row', { name: 'Khuyến mãi CODE1' });
    expect(lastQuery(seen).get('from')).toBe('2026-12-01T00:00:00+07:00');
    expect(lastQuery(seen).get('to')).toBe('2026-12-04T00:00:00+07:00');
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeEnabled();
  });

  it('pages on the server; the page is in the URL and a new filter goes back to page 1', async () => {
    const seen = fakeCsms({
      ...BASE,
      [PROMOS]: { status: 200, body: { ...PROMO_PAGE, total: 101 } },
    });
    const { user } = renderApp('/admin/promotions', session(ADMIN));
    await screen.findByRole('row', { name: 'Khuyến mãi CODE1' });
    const pager = within(screen.getByRole('navigation', { name: 'Phân trang khuyến mãi' }));
    expect(pager.getByText('Trang 1 / 6')).toBeVisible();
    await user.click(pager.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(lastQuery(seen).get('page')).toBe('2'));
    await user.type(screen.getByRole('searchbox', { name: 'Tìm mã' }), 'p-101');
    await waitFor(() => expect(lastQuery(seen).get('q')).toBe('p-101'));
    expect(lastQuery(seen).get('page')).toBe('1');
  });

  it('the detail sheet names the creator and who ended it', async () => {
    fakeCsms(BASE);
    const { user } = renderApp('/admin/promotions', session(ADMIN));
    const row = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE3' }));
    expect(row.queryByRole('button', { name: 'Chi tiết' })).toBeNull();
    await user.click(row.getByRole('link', { name: 'CODE3' }));
    expect(currentUrl()).toBe('/admin/promotions?promo=3');
    const sheet = within(await screen.findByRole('dialog', { name: 'Khuyến mãi CODE3' }));
    expect(sheet.getByText('Toàn công ty (mọi trạm)')).toBeVisible();
    expect(sheet.getByText('Người kết thúc sớm')).toBeVisible();
    expect(sheet.getByText('Chưa có phiên nào được giảm theo mã này.')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(currentUrl()).toBe('/admin/promotions');
  });

  it('T259: shows how many sessions a code applied to and how much it took off', async () => {
    const used = promo('1', { applied_sessions: 1204, discount_total_vnd: 4_567_000 });
    fakeCsms({ ...BASE, [PROMOS]: { status: 200, body: { ...PROMO_PAGE, items: [used] } } });
    renderApp('/admin/promotions?promo=1', session(ADMIN));
    const sheet = within(await screen.findByRole('dialog', { name: 'Khuyến mãi CODE1' }));
    expect(sheet.getByText('1.204')).toBeVisible();
    expect(sheet.getByText('4.567.000 ₫')).toBeVisible();
    const row = screen.getByRole('row', { name: 'Khuyến mãi CODE1', hidden: true });
    expect(row).toHaveTextContent('1.204 phiên · 4.567.000 ₫');
    expect(screen.queryByText(/chưa áp/i)).toBeNull();
  });

  it('a shared link with ?promo= opens that promotion', async () => {
    fakeCsms(BASE);
    renderApp('/admin/promotions?promo=1', session(ADMIN));
    expect(await screen.findByRole('dialog', { name: 'Khuyến mãi CODE1' })).toBeVisible();
  });

  it('an Operator account cannot open the Admin page', async () => {
    fakeCsms({});
    renderApp('/admin/promotions', session(STAFF));
    await waitFor(() => expect(currentPath()).not.toBe('/admin/promotions'));
  });
});

describe('Bảng giá & khuyến mãi > Khuyến mãi (Operator)', () => {
  it('same table and filters on its own route, read-only', async () => {
    const seen = fakeCsms(BASE);
    const { user } = renderApp('/operator/promotions', session(STAFF));
    const row = within(await screen.findByRole('row', { name: 'Khuyến mãi CODE1' }));
    expect(row.getByText('PowerMe Admin')).toBeVisible();
    expect(row.getByRole('link', { name: 'CODE1' })).toHaveAttribute(
      'href',
      '/operator/promotions?promo=1',
    );
    expect(row.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Thao tác' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tạo khuyến mãi' })).toBeNull();
    expect(screen.getByText(/Quản trị viên tạo, sửa và ngừng khuyến mãi/)).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'running');
    await waitFor(() => expect(lastQuery(seen, OP_PROMOS).get('state')).toBe('running'));
    await user.type(screen.getByRole('searchbox', { name: 'Tìm mã' }), 'code1');
    await waitFor(() => expect(lastQuery(seen, OP_PROMOS).get('q')).toBe('code1'));
    expect(seen.some((r) => r.path.startsWith('/api/admin/'))).toBe(false);
  });

  it('menu group on the Operator side; the old link opens the page', async () => {
    fakeCsms(BASE);
    renderApp('/operator/pricing?tab=promotions', session(STAFF));
    await waitFor(() => expect(currentPath()).toBe('/operator/promotions'));
    expect(await screen.findByRole('link', { name: 'Khuyến mãi' })).toHaveAttribute(
      'href',
      '/operator/promotions',
    );
    expect(screen.getByRole('link', { name: 'Biểu giá' })).toHaveAttribute(
      'href',
      '/operator/tariffs',
    );
  });
});
