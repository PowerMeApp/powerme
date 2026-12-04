import { MantineProvider } from '@mantine/core';
import { Provider } from 'react-redux';
import { MemoryRouter, Routes, Route } from 'react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { createStore } from '../src/core/store/store';
import { VehicleModelDetailPage } from '../src/pages/admin/VehicleModelDetailPage';
import { theme } from '../src/ui/theme';
const model = {
  vehicle_model_id: '1',
  brand: 'BYD',
  model_name: 'Atto 3',
  connector_type: 'ccs2',
  battery_capacity_kwh: 60.48,
  rated_range_km: 410,
  max_dc_kw: 88,
  max_ac_kw: 7,
  is_active: true,
  spec_source: 'estimate',
  spec_source_url: null,
  spec_source_note: null,
  specs_updated_at: null,
  specs_updated_by_name: null,
  vehicles_in_use: 2,
  spec_confidence: { level: 'low', reasons: [] },
};
function setup(failDelete = false) {
  const seen: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request) => {
      const u = new URL(input.url);
      const body = await input.text();
      seen.push({
        method: input.method,
        url: u.pathname + u.search,
        body: body ? JSON.parse(body) : null,
      });
      const isDelete = input.method === 'DELETE';
      const data = isDelete
        ? { error: 'mapping_not_found' }
        : u.pathname.endsWith('/connector-types')
          ? {
              items: [{ connector_type: 'ccs2', current: 'dc', max_kw: 88 }],
              total: 1,
              page: 1,
              page_size: 20,
            }
          : u.pathname.endsWith('/vehicles')
            ? { items: [], total: 0, page: 1, page_size: 20 }
            : model;
      return new Response(JSON.stringify(data), {
        status: isDelete && failDelete ? 404 : 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  const store = createStore({
    token: 'test',
    expiresAt: Date.now() + 3600000,
    user: { user_id: '1', email: 'admin@test.test', full_name: 'Admin', role: 'admin' },
  });
  render(
    <MantineProvider theme={theme} env="test">
      <Provider store={store}>
        <MemoryRouter initialEntries={['/admin/vehicle-models/1']}>
          <Routes>
            <Route path="/admin/vehicle-models/:id" element={<VehicleModelDetailPage />} />
          </Routes>
        </MemoryRouter>
      </Provider>
    </MantineProvider>,
  );
  return { seen, user: userEvent.setup() };
}
it('renders six keyboard-addressable tabs and model source', async () => {
  setup();
  expect(await screen.findByRole('heading', { name: 'BYD Atto 3' })).toBeInTheDocument();
  expect(screen.getAllByRole('tab')).toHaveLength(6);
  expect(screen.getByRole('link', { name: 'Mẫu xe' })).toHaveAttribute(
    'href',
    '/admin/vehicle-models',
  );
});
it('mapping edit sends only power and holds errors inside delete confirmation', async () => {
  const { seen, user } = setup(true);
  await user.click(await screen.findByRole('tab', { name: 'Loại súng' }));
  await user.click(await screen.findByRole('button', { name: 'Sửa' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByLabelText('Loại súng', { selector: 'input' })).toBeDisabled();
  await user.click(dialog.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() =>
    expect(
      seen.some((r) => r.method === 'PATCH' && JSON.stringify(r.body) === '{"max_kw":88}'),
    ).toBe(true),
  );
  await user.click(await screen.findByRole('button', { name: 'Xóa' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa ánh xạ' }));
  await waitFor(() =>
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toBeInTheDocument(),
  );
  expect(seen.find((r) => r.method === 'DELETE')?.body).toBeNull();
});
it('changing vehicle filters resets paging and sends only the active collection', async () => {
  const { seen, user } = setup();
  await user.click(await screen.findByRole('tab', { name: 'Xe đang dùng' }));
  await user.type(await screen.findByLabelText('Biển số'), '51A');
  await waitFor(() =>
    expect(
      seen.some(
        (r) => r.url.includes('/vehicles?') && r.url.includes('q=51A') && r.url.includes('page=1'),
      ),
    ).toBe(true),
  );
  expect(seen.some((r) => r.url.includes('/stats'))).toBe(false);
});
