import { screen, waitFor, within } from '@testing-library/react';
import { ADMIN, fakeCsms, renderApp, session } from './render';

const site = (n: number) => ({
  site_id: String(n),
  site_code: `S-${n}`,
  site_name: `Trạm ${n}`,
  status: 'active',
  address: null,
  has_operator: false,
  charge_points: n,
  in_service: 0,
  awaiting_connection: 0,
  models: [],
});
const SITES = 'GET /api/admin/v1/sites';
const page = { body: { items: [site(1), site(2)], total: 25, page: 1, page_size: 10 } };
const last = (seen: { path: string; search: string }[], path: string) =>
  new URLSearchParams(seen.filter((r) => r.path === path).at(-1)!.search);

it('a header click sorts on the server, the next one reverses, the third restores the default', async () => {
  const seen = fakeCsms({ [SITES]: page });
  const { user } = renderApp('/admin/sites', session(ADMIN));
  const table = await screen.findByRole('table');
  const header = (name: RegExp) => within(table).getByRole('columnheader', { name });
  const name = header(/Tên trạm/);
  expect(name).toHaveAttribute('aria-sort', 'none');

  await user.click(screen.getByRole('button', { name: 'Sau ›' }));
  await waitFor(() => expect(last(seen, '/api/admin/v1/sites').get('page')).toBe('2'));

  await user.click(within(name).getByRole('button'));
  await waitFor(() => expect(last(seen, '/api/admin/v1/sites').get('sort')).toBe('site_name'));
  const q = last(seen, '/api/admin/v1/sites');
  expect([q.get('order'), q.get('page')]).toEqual(['asc', '1']);
  expect(header(/Tên trạm/)).toHaveAttribute('aria-sort', 'ascending');

  await user.click(within(header(/Tên trạm/)).getByRole('button'));
  await waitFor(() => expect(last(seen, '/api/admin/v1/sites').get('order')).toBe('desc'));
  await user.click(within(header(/Tên trạm/)).getByRole('button'));
  await waitFor(() => expect(header(/Tên trạm/)).toHaveAttribute('aria-sort', 'none'));

  // Amounts and dates start with the largest / newest.
  await user.click(within(header(/Số trụ/)).getByRole('button'));
  await waitFor(() => expect(last(seen, '/api/admin/v1/sites').get('order')).toBe('desc'));
});

it('reads the sort from the URL and ignores a column this list does not have', async () => {
  let seen = fakeCsms({ [SITES]: page });
  renderApp('/admin/sites?sort=status&order=desc', session(ADMIN));
  await waitFor(() => expect(last(seen, '/api/admin/v1/sites').get('sort')).toBe('status'));
  seen = fakeCsms({ [SITES]: page });
  renderApp('/admin/sites?sort=password', session(ADMIN));
  await waitFor(() => expect(seen.some((r) => r.path === '/api/admin/v1/sites')).toBe(true));
  expect(last(seen, '/api/admin/v1/sites').has('sort')).toBe(false);
});

it('customers cannot be sorted by masked name or email (T236)', async () => {
  fakeCsms({
    'GET /api/admin/v1/users': {
      body: {
        items: [
          {
            id: '1',
            full_name: 'N*** A***',
            email: 'a***@x.vn',
            phone_number: null,
            role: 'driver',
            account_status: 'active',
            created_at: '2026-12-01T00:00:00Z',
          },
        ],
        total: 1,
        page: 1,
        page_size: 10,
      },
    },
  });
  renderApp('/admin/customers', session(ADMIN));
  const table = await screen.findByRole('table');
  const sortable = within(table)
    .getAllByRole('columnheader')
    .filter((h) => within(h).queryByRole('button'))
    .map((h) => h.textContent);
  expect(sortable).toEqual(['Trạng thái', 'Ngày đăng ký']);
});
