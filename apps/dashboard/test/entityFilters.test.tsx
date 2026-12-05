import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { useState } from 'react';
import { Providers } from '../src/App';
import { createStore } from '../src/core/store/store';
import { AdminEntityFilter } from '../src/features/filters/AdminEntityFilter';
import { ADMIN, fakeCsms, renderApp, session } from './render';

function Filter({ kind }: { kind: 'driver' | 'site' | 'chargePoint' }) {
  const [id, setId] = useState('');
  return (
    <>
      <AdminEntityFilter kind={kind} value={id} onChange={setId} />
      <output data-testid="chosen">{id}</output>
    </>
  );
}
function setup(kind: 'driver' | 'site' | 'chargePoint') {
  render(
    <Providers store={createStore(session(ADMIN))}>
      <MemoryRouter>
        <Filter kind={kind} />
      </MemoryRouter>
    </Providers>,
  );
}
it('searches all-status drivers, pages beyond 10, distinguishes masked duplicates and chooses an ID', async () => {
  const drivers = Array.from({ length: 10 }, (_, i) => ({
    id: String(i + 40),
    full_name: 'N*** V*** A***',
    email: 'a***@test.vn',
    phone_number: '***123',
    account_status: 'closed',
  }));
  const routes = {
    'GET /api/admin/v1/users': { body: { items: drivers, total: 11, page: 1, page_size: 10 } },
  };
  const seen = fakeCsms(routes);
  setup('driver');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Tài xế' }), { target: { value: 'Ng' } });
  const results = await screen.findByRole('list', { name: 'Kết quả tìm tài xế' });
  expect(within(results).getAllByRole('button')).toHaveLength(10);
  routes['GET /api/admin/v1/users'] = {
    body: { items: [{ ...drivers[0]!, id: '50' }], total: 11, page: 2, page_size: 10 },
  };
  fireEvent.click(screen.getByRole('button', { name: 'Trang sau tài xế' }));
  await waitFor(() => expect(seen.at(-1)?.search).toBe('?role=driver&q=Ng&page=2&page_size=10'));
  expect(seen.every((r) => !r.search.includes('account_status'))).toBe(true);
  fireEvent.click(await screen.findByRole('button', { name: /N\*\*\* V\*\*\* A\*\*\*.*#50/ }));
  expect(screen.getByTestId('chosen')).toHaveTextContent('50');
  fireEvent.click(screen.getByRole('button', { name: 'Đổi tài xế' }));
  expect(screen.getByRole('searchbox', { name: 'Tài xế' })).toHaveValue('');
});
it.each(['site', 'chargePoint'] as const)(
  'searches %s by server query and selects the real ID',
  async (kind) => {
    const path = kind === 'site' ? '/api/admin/v1/sites' : '/api/admin/v1/network/charge-points';
    const item =
      kind === 'site'
        ? { site_id: '701', site_name: 'Thủ Đức', site_code: 'HCM-TD', address: 'Đường A' }
        : {
            id: '801',
            display_code: 'Trụ Đông',
            serial_number: 'SER-8',
            site: { site_name: 'Thủ Đức', site_code: 'HCM-TD' },
          };
    const seen = fakeCsms({
      [`GET ${path}`]: { body: { items: [item], total: 1, page: 1, page_size: 10 } },
    });
    setup(kind);
    const label = kind === 'site' ? 'Trạm' : 'Trụ';
    expect(seen).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox', { name: label }), { target: { value: 'thu' } });
    const list = await screen.findByRole('list');
    expect(seen.at(-1)?.search).toContain(kind === 'site' ? 'q=thu' : 'charge_point_q=thu');
    fireEvent.click(within(list).getByRole('button'));
    expect(screen.getByTestId('chosen')).toHaveTextContent(kind === 'site' ? '701' : '801');
  },
);
it('Admin reservation driver selection submits the chosen ID and clears back to page 1', async () => {
  const seen = fakeCsms({
    'GET /api/admin/v1/sites/5': { body: { site_id: '5', site_name: 'Trạm riêng' } },
    'GET /api/admin/v1/reservations': { body: { items: [], total: 0, page: 1, page_size: 20 } },
    'GET /api/admin/v1/users': {
      body: {
        items: [{ id: '72', full_name: 'N*** A***', email: 'a***@test.vn' }],
        total: 1,
        page: 1,
        page_size: 10,
      },
    },
  });
  const { user } = renderApp('/admin/reservations?site_id=5', session(ADMIN));
  fireEvent.change(await screen.findByRole('searchbox', { name: 'Tài xế' }), {
    target: { value: 'An' },
  });
  await user.click(await screen.findByRole('button', { name: /N\*\*\* A\*\*\*.*#72/ }));
  await waitFor(() =>
    expect(seen.filter((r) => r.path.endsWith('/reservations')).at(-1)?.search).toContain(
      'driver_id=72',
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Xóa lọc' }));
  await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Tài xế' })).toHaveValue(''));
  expect(seen.some((r) => r.search.includes('driver_id=An'))).toBe(false);
});
