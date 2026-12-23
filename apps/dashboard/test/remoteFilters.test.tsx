import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Providers } from '../src/App';
import { createStore } from '../src/core/store/store';
import { ChargePointFilter, SiteFilter } from '../src/features/filters/RemoteFilters';
import { ADMIN, fakeCsms, session, STAFF } from './render';

function Harness({ kind, initial = '' }: { kind: 'site' | 'cp'; initial?: string }) {
  const [id, setId] = useState(initial);
  return (
    <>
      {kind === 'site' ? (
        <SiteFilter value={id} onChange={setId} />
      ) : (
        <ChargePointFilter scope="operator" value={id} onChange={setId} />
      )}
      <output data-testid="chosen">{id}</output>
      <button onClick={() => setId('')}>reset</button>
    </>
  );
}
const open = (kind: 'site' | 'cp', initial?: string) => {
  render(
    <Providers store={createStore(session(kind === 'site' ? ADMIN : STAFF))}>
      <Harness kind={kind} {...(initial ? { initial } : {})} />
    </Providers>,
  );
  return userEvent.setup();
};
const site = (n: number) => ({
  site_id: String(n),
  site_code: `S-${n}`,
  site_name: `Trạm ${n}`,
  address: null,
});

it('finds a station past the first page by asking the server, and says how many are not shown', async () => {
  const routes = {
    'GET /api/admin/v1/sites': {
      body: { items: Array.from({ length: 20 }, (_, i) => site(i + 1)), total: 75 },
    },
  };
  const seen = fakeCsms(routes);
  const user = open('site');
  // Nothing is loaded before the list opens.
  expect(seen).toHaveLength(0);
  const box = screen.getByRole('combobox', { name: 'Trạm' });
  await user.click(box);
  expect(await screen.findByText('Còn 55 kết quả, gõ thêm để tìm')).toBeInTheDocument();
  expect(seen[0]!.search).toBe('?page=1&page_size=20');

  routes['GET /api/admin/v1/sites'] = { body: { items: [site(70)], total: 1 } };
  await user.type(box, 'S-70');
  await user.click(await screen.findByRole('option', { name: 'S-70 · Trạm 70' }));
  expect(seen.at(-1)!.search).toContain('q=S-70');
  expect(screen.getByTestId('chosen')).toHaveTextContent('70');
  expect(box).toHaveValue('S-70 · Trạm 70');
  // The label shown after a pick is not sent as a search.
  await new Promise((r) => setTimeout(r, 400));
  expect(seen.some((r) => decodeURIComponent(r.search).includes('Trạm'))).toBe(false);

  await user.click(screen.getByRole('button', { name: 'reset' }));
  await waitFor(() => expect(box).toHaveValue(''));
});

it('names a charge point that comes from the URL, and falls back to its number', async () => {
  fakeCsms({
    'GET /api/operator/v1/charge-points/3': {
      body: { id: '3', serial_number: 'RH-3', display_code: 'PM-3', connectors: [] },
    },
  });
  open('cp', '3');
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Trụ' })).toHaveValue('PM-3'));
});

it('no match and server errors are shown, not an empty list', async () => {
  const routes: Parameters<typeof fakeCsms>[0] = {
    'GET /api/operator/v1/charge-points': { body: { items: [], total: 0 } },
  };
  fakeCsms(routes);
  const user = open('cp', '9');
  const box = screen.getByRole('combobox', { name: 'Trụ' });
  expect(box).toHaveValue('Trụ #9');
  await user.clear(box);
  await user.type(box, 'zzz');
  expect(await screen.findByText('Không có kết quả khớp.')).toBeInTheDocument();
  routes['GET /api/operator/v1/charge-points'] = { status: 500, body: { error: 'internal_error' } };
  await user.type(box, 'z');
  await waitFor(() => expect(box).toHaveAttribute('aria-invalid', 'true'));
});
