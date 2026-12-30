/**
 * T257 "Giá đối thủ" (Admin, UI-47) against a fake CSMS: the 24 rows of migration 0062, columns,
 * VAT "Không rõ", source links in a new tab, "Cũ" over 90 days, foreign prices for reference,
 * filters by country and kind; the menu; the Operator kept out.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';
import { COMPETITORS_0062 } from './competitorFixture';

const ROUTES = {
  'GET /api/admin/v1/operators': {
    body: {
      items: [{ id: '1', tax_code: '0312345678', legal_name: 'SaiGon EV', status: 'active' }],
      total: 1,
      page: 1,
      page_size: 100,
    },
  },
  'GET /api/admin/v1/competitor-prices': {
    body: {
      as_of: '2026-12-30',
      items: COMPETITORS_0062.map((c) => (c.id === 2 ? { ...c, stale: true } : c)),
    },
  },
};

describe('Giá đối thủ (Admin)', () => {
  it('lists the 24 prices with every column', async () => {
    fakeCsms(ROUTES);
    renderApp('/admin/competitor-prices', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Giá đối thủ' }));
    expect(table.getAllByRole('row')).toHaveLength(25);
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Đơn vị',
      'Nước',
      'Loại',
      'Giá gốc',
      'Quy đổi',
      'VAT',
      'Nguồn',
      'Ngày kiểm',
      'Độ tin cậy',
      'Ghi chú',
    ]);
    const eboost = within(table.getByRole('row', { name: 'EBOOST Tiêu chuẩn Cả ngày' }));
    expect(eboost.getByText('Không rõ')).toBeVisible();
    expect(eboost.getByText('7.900 ₫/kWh')).toBeVisible();
    expect(eboost.getByText('Trung bình')).toBeVisible();
    const link = eboost.getByRole('link', { name: 'eboost.vn' });
    expect(link).toHaveAttribute('href', 'https://eboost.vn/vi/goi-sac-va-uu-dai/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    const ionity = within(table.getByRole('row', { name: 'IONITY Motion plan Cả ngày' }));
    expect(ionity.getByText('0,51 EUR/kWh')).toBeVisible();
    expect(ionity.getByText('14.634 ₫/kWh')).toBeVisible();
    expect(ionity.getByText('Chỉ để tham khảo')).toBeVisible();
    expect(ionity.getByText('Đã gồm')).toBeVisible();
    const idle = within(table.getByRole('row', { name: 'V-Green Tiêu chuẩn Phút 1–10' }));
    expect(idle.getByText('0 ₫/phút')).toBeVisible();
    expect(idle.getByText(/Phí chiếm chỗ · Tiêu chuẩn/)).toBeVisible();
    // Stale (row 2 in this fixture) carries "Cũ".
    expect(
      within(table.getByRole('row', { name: 'V-Green Tiêu chuẩn Phút 1–10' })).getByText('Cũ'),
    ).toBeVisible();
    expect(table.getAllByText('Cũ')).toHaveLength(1);
  });

  it('fixed English words show in Vietnamese; the note is shown as stored', async () => {
    fakeCsms(ROUTES);
    renderApp('/admin/competitor-prices', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Giá đối thủ' }));
    const offPeak = within(table.getByRole('row', { name: 'Charge+ Thấp điểm 22:00-09:00' }));
    expect(offPeak.getByText('Giá điện · Thấp điểm')).toBeVisible();
    const eboost = within(table.getByRole('row', { name: 'EBOOST Tiêu chuẩn Cả ngày' }));
    expect(eboost.getByText('Không rõ · Cả ngày')).toBeVisible();
    expect(table.getByRole('row', { name: 'V-Green Tiêu chuẩn Từ phút 121' })).toBeVisible();
    // Values with no fixed word stay as stored.
    expect(table.getByRole('row', { name: 'IONITY Motion plan Cả ngày' })).toBeVisible();
    expect(table.queryByText(/all day|not stated/)).toBeNull();
    expect(table.getByText(/^Same 16 stations/)).toBeVisible();
  });

  it("an operator's idle-fee rows go by minute: 61–120 before 121+", async () => {
    fakeCsms(ROUTES);
    renderApp('/admin/competitor-prices', session(ADMIN));
    const table = within(await screen.findByRole('table', { name: 'Giá đối thủ' }));
    const vgreenIdle = table
      .getAllByRole('row')
      .map((r) => r.getAttribute('aria-label') ?? '')
      .filter((n) => n.startsWith('V-Green') && n.includes('hút'));
    expect(vgreenIdle).toEqual([
      'V-Green Tiêu chuẩn Phút 1–10',
      'V-Green Tiêu chuẩn Phút 11–60',
      'V-Green Tiêu chuẩn Phút 61–120',
      'V-Green Tiêu chuẩn Từ phút 121',
    ]);
  });

  it('filters by country and kind', async () => {
    fakeCsms(ROUTES);
    const { user } = renderApp('/admin/competitor-prices', session(ADMIN));
    await screen.findByRole('table', { name: 'Giá đối thủ' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Nước' }), 'VN');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Loại giá' }), 'energy');
    const table = within(screen.getByRole('table', { name: 'Giá đối thủ' }));
    expect(table.getAllByRole('row')).toHaveLength(11);
    expect(screen.getByText(/^10 \/ 24 giá/)).toBeVisible();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Nước' }), 'US');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Loại giá' }), 'idle');
    expect(
      within(screen.getByRole('table', { name: 'Giá đối thủ' })).getAllByRole('row'),
    ).toHaveLength(3);
  });

  it('is in the menu for the Admin; the Operator is sent home', async () => {
    fakeCsms(ROUTES);
    const { unmount } = renderApp('/admin/competitor-prices', session(ADMIN));
    expect(await screen.findByRole('link', { name: 'Giá đối thủ' })).toHaveAttribute(
      'href',
      '/admin/competitor-prices',
    );
    unmount();
    fakeCsms({});
    renderApp('/admin/competitor-prices', session(STAFF));
    await waitFor(() => expect(currentPath()).toBe('/operator'));
    expect(screen.queryByRole('link', { name: 'Giá đối thủ' })).toBeNull();
  });
});
