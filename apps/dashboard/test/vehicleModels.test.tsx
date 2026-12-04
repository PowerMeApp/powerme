/** Mẫu xe (QA-24, admin) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { AdminVehicleModel } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/admin/v1/vehicle-models';
const POST = 'POST /api/admin/v1/vehicle-models';
const PATCH = 'PATCH /api/admin/v1/vehicle-models/2';

const vm = (id: string, over: Partial<AdminVehicleModel> = {}): AdminVehicleModel => ({
  vehicle_model_id: id,
  brand: 'VinFast',
  model_name: `VF ${id}`,
  connector_type: 'ccs2',
  battery_capacity_kwh: 87.7,
  rated_range_km: 471,
  max_dc_kw: 150,
  max_ac_kw: 11,
  is_active: true,
  spec_source: 'manufacturer',
  spec_source_url: 'https://vinfastauto.com/vf8',
  spec_source_note: null,
  specs_updated_at: '2026-11-20T03:00:00.000Z',
  specs_updated_by_name: 'PowerMe Admin',
  vehicles_in_use: 3,
  spec_confidence: { level: 'high', reasons: [] },
  ...over,
});

const ROWS = {
  total: 2,
  page: 1,
  page_size: 20,
  items: [
    vm('8'),
    vm('2', {
      brand: 'BYD',
      model_name: 'Atto 3',

      is_active: false,
      battery_capacity_kwh: null,
      spec_source: 'third_party',
      spec_source_url: 'https://evdb.example/atto3',
      spec_confidence: { level: 'low', reasons: ['source_third_party', 'missing_battery'] },
      vehicles_in_use: 0,
    }),
  ],
};

/** The message linked to an input (aria-describedby), i.e. the red text right beneath it. */
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

describe('Mẫu xe', () => {
  it('lists models with source link, confidence and hidden badge', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    renderApp('/admin/vehicle-models', session(ADMIN));
    const vf = within(await screen.findByRole('row', { name: 'Mẫu xe VinFast VF 8' }));
    expect(vf.getByText('CCS2')).toBeInTheDocument();
    expect(vf.getByText('87,7')).toBeInTheDocument();
    expect(vf.getByText('471')).toBeInTheDocument();
    const link = vf.getByRole('link', { name: 'Hãng công bố' });
    expect(link).toHaveAttribute('href', 'https://vinfastauto.com/vf8');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(vf.getByText('Cao')).toBeInTheDocument();
    expect(vf.getByText('20/11/2026')).toBeInTheDocument();
    expect(vf.getByText('PowerMe Admin')).toBeInTheDocument();
    expect(vf.queryByText('Đã ẩn')).toBeNull();

    const byd = within(screen.getByRole('row', { name: 'Mẫu xe BYD Atto 3' }));
    expect(byd.getByText('Đã ẩn')).toBeInTheDocument();
    expect(byd.getByRole('link', { name: 'Bên thứ ba' })).toBeInTheDocument();
    expect(byd.getByText('Thấp')).toHaveAttribute(
      'title',
      'Nguồn bên thứ ba, Thiếu dung lượng pin',
    );
    expect(screen.getByText(/Tài xế chọn một mẫu xe trong danh sách/)).toBeInTheDocument();
    expect(seen[0]).toMatchObject({
      path: '/api/admin/v1/vehicle-models',
      search: '?page=1&page_size=20',
    });
    expect(screen.getByRole('link', { name: 'Mẫu xe' })).toHaveAttribute(
      'href',
      '/admin/vehicle-models',
    );
  });

  it('creates a model: empty numbers are sent as null', async () => {
    const seen = fakeCsms({
      [LIST]: { status: 200, body: ROWS },
      [POST]: { status: 201, body: vm('9', { brand: 'Wuling', model_name: 'Mini EV' }) },
    });
    const { user } = renderApp('/admin/vehicle-models', session(ADMIN));
    await screen.findByRole('row', { name: 'Mẫu xe VinFast VF 8' });
    await user.click(screen.getByRole('button', { name: 'Thêm mẫu xe' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Thêm mẫu xe' }));
    await user.type(dialog.getByLabelText('Hãng xe'), ' Wuling ');
    await user.type(dialog.getByLabelText('Tên mẫu xe'), 'Mini EV');
    await user.selectOptions(dialog.getByLabelText('Đầu nối'), 'type2');
    await user.type(dialog.getByLabelText('Dung lượng pin (kWh)'), '13.4');
    await user.selectOptions(dialog.getByLabelText('Nguồn thông số'), 'estimate');
    await user.click(dialog.getByRole('button', { name: 'Thêm' }));
    expect(await screen.findByText('Đã thêm mẫu xe Wuling Mini EV')).toHaveClass(
      'queue-note',
      'ok',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      brand: 'Wuling',
      model_name: 'Mini EV',
      connector_type: 'type2',
      battery_capacity_kwh: 13.4,
      rated_range_km: null,
      max_dc_kw: null,
      max_ac_kw: null,
      spec_source: 'estimate',
      spec_source_url: null,
      spec_source_note: null,
      is_active: true,
    });
  });

  it('a manufacturer source needs a link; nothing is sent', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    const { user } = renderApp('/admin/vehicle-models', session(ADMIN));
    await screen.findByRole('row', { name: 'Mẫu xe VinFast VF 8' });
    await user.click(screen.getByRole('button', { name: 'Thêm mẫu xe' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Thêm mẫu xe' }));
    await user.type(dialog.getByLabelText('Hãng xe'), 'VinFast');
    await user.type(dialog.getByLabelText('Tên mẫu xe'), 'VF 3');
    await user.click(dialog.getByRole('button', { name: 'Thêm' }));
    const url = dialog.getByLabelText('Link nguồn');
    await waitFor(() =>
      expect(errorUnder(url)).toHaveTextContent(
        'Nguồn hãng công bố hoặc bên thứ ba cần link nguồn (https)',
      ),
    );
    expect(url).toHaveAttribute('aria-invalid', 'true');
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
  });

  it('shows a duplicate brand + name under the name, never the raw code', async () => {
    fakeCsms({
      [LIST]: { status: 200, body: ROWS },
      [POST]: { status: 409, body: { error: 'vehicle_model_exists', detail: 'exists' } },
    });
    const { user } = renderApp('/admin/vehicle-models', session(ADMIN));
    await screen.findByRole('row', { name: 'Mẫu xe VinFast VF 8' });
    await user.click(screen.getByRole('button', { name: 'Thêm mẫu xe' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Thêm mẫu xe' }));
    await user.type(dialog.getByLabelText('Hãng xe'), 'VinFast');
    const name = dialog.getByLabelText('Tên mẫu xe');
    await user.type(name, 'VF 8');
    await user.type(dialog.getByLabelText('Link nguồn'), 'https://vinfastauto.com/vf8');
    await user.click(dialog.getByRole('button', { name: 'Thêm' }));
    await waitFor(() =>
      expect(errorUnder(name)).toHaveTextContent('Đã có mẫu xe cùng hãng và tên'),
    );
    expect(screen.queryByText('vehicle_model_exists')).toBeNull();
  });

  it('edit sends only the changed fields; no change just closes', async () => {
    const seen = fakeCsms({
      [LIST]: { status: 200, body: ROWS },
      [PATCH]: { status: 200, body: { ...ROWS.items[1], is_active: true } },
    });
    const { user } = renderApp('/admin/vehicle-models', session(ADMIN));
    await screen.findByRole('row', { name: 'Mẫu xe BYD Atto 3' });
    const row = () => within(screen.getByRole('row', { name: 'Mẫu xe BYD Atto 3' }));

    await user.click(row().getByRole('button', { name: 'Sửa' }));
    let dialog = within(screen.getByRole('dialog', { name: 'Sửa mẫu xe BYD Atto 3' }));
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen.some((r) => r.method === 'PATCH')).toBe(false);

    await user.click(row().getByRole('button', { name: 'Sửa' }));
    dialog = within(screen.getByRole('dialog', { name: 'Sửa mẫu xe BYD Atto 3' }));
    const active = dialog.getByLabelText('Hiện trong danh sách chọn xe');
    expect(active).not.toBeChecked();
    await user.click(active);
    await user.type(dialog.getByLabelText('Dung lượng pin (kWh)'), '60.48');
    await user.click(dialog.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã cập nhật mẫu xe BYD Atto 3')).toBeInTheDocument();
    const patch = seen.find((r) => r.method === 'PATCH')!;
    expect(patch.path).toBe('/api/admin/v1/vehicle-models/2');
    expect(patch.body).toEqual({ battery_capacity_kwh: 60.48, is_active: true });
  });

  it('operator staff cannot open the screen', async () => {
    fakeCsms({});
    renderApp('/admin/vehicle-models', session(STAFF));
    await waitFor(() => expect(currentPath()).not.toBe('/admin/vehicle-models'));
    expect(screen.queryByRole('link', { name: 'Mẫu xe' })).toBeNull();
  });
});
