/** Device registry (admin) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { RegistryChargePoint, RegistryChargePointPage } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/admin/v1/charge-points';
const POST = 'POST /api/admin/v1/charge-points';
const CREATED = '2026-11-20T03:00:00.000Z';
const cp = (id: string, over: Partial<RegistryChargePoint> = {}): RegistryChargePoint => ({
  id,
  serial_number: `SIM-000${id}`,
  display_code: null,
  model: null,
  firmware_version: null,
  rated_power_kw: null,
  warranty_until: null,
  lifecycle: 'registered',
  is_online: false,
  free_vend_tag: null,
  operator: null,
  site: null,
  created_at: CREATED,
  ...over,
});
const page = (items: RegistryChargePoint[]): RegistryChargePointPage => ({
  items,
  total: items.length,
  page: 1,
  page_size: 10,
});
const ROWS = page([
  cp('2'),
  cp('1', {
    display_code: 'HCM-0001',
    model: 'D1-120',
    firmware_version: '1.4.2',
    rated_power_kw: 120,
    warranty_until: '2028-03-31',
    lifecycle: 'in_service',
    is_online: true,
    operator: { id: '1', legal_name: 'SaiGon EV Partners' },
    site: { id: '7', site_code: 'HCM-Q1', site_name: 'Trạm Quận 1' },
  }),
]);

/** The message linked to an input (aria-describedby), i.e. the red text right beneath it. */
const errorUnder = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '');

describe('Sổ đăng ký trụ', () => {
  it('lists registered charge points with model, warranty, lifecycle and operator', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    renderApp('/admin/charge-points', session(ADMIN));
    const full = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
    expect(full.getByText('HCM-0001')).toBeInTheDocument();
    expect(full.getByText('D1-120')).toBeInTheDocument();
    expect(full.getByText('Phần mềm 1.4.2')).toBeInTheDocument();
    expect(full.getByText('120')).toBeInTheDocument();
    expect(full.getByText('31/03/2028')).toBeInTheDocument();
    expect(full.getByText('Đang hoạt động')).toBeInTheDocument();
    expect(full.getByText('SaiGon EV Partners')).toBeInTheDocument();
    expect(full.getByText('HCM-Q1 · Trạm Quận 1')).toBeInTheDocument();
    expect(full.getByText('20/11/2026')).toBeInTheDocument();
    const bare = within(screen.getByRole('row', { name: 'Trụ SIM-0002' }));
    expect(bare.getByText('Đã đăng ký')).toBeInTheDocument();
    expect(bare.getAllByText('—')).toHaveLength(6);
    expect(seen[0]).toMatchObject({ search: '?page=1&page_size=10' });
    expect(screen.getByRole('link', { name: 'Sổ đăng ký trụ' })).toHaveAttribute(
      'href',
      '/admin/charge-points',
    );
  });

  it('filters by lifecycle', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    await user.selectOptions(screen.getByLabelText('Vòng đời'), 'registered');
    await waitFor(() =>
      expect(seen.at(-1)!.search).toBe('?lifecycle=registered&page=1&page_size=10'),
    );
  });

  it('"Chờ đưa vào vận hành" shows only serials not onboarded, with their count', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    const pending = screen.getByRole('button', { name: /Chờ đưa vào vận hành/ });
    expect(pending).toHaveAttribute('aria-pressed', 'false');
    await user.click(pending);
    expect(pending).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText('Vòng đời')).toBeNull();
    await waitFor(() =>
      expect(seen.at(-1)!.search).toBe('?lifecycle=registered&page=1&page_size=10'),
    );
  });

  it('searches by serial, code or model (debounced) from page 1', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    await user.type(screen.getByRole('searchbox', { name: 'Tìm trụ' }), 'sim-00');
    await waitFor(() => expect(seen.at(-1)!.search).toBe('?q=sim-00&page=1&page_size=10'));
  });

  it('checks the serial before sending, then registers and reloads the list', async () => {
    const seen = fakeCsms({
      [LIST]: { status: 200, body: ROWS },
      'GET /api/admin/v1/sites': {
        status: 200,
        body: { items: [{ site_id: '1', site_code: 'HCM-01', site_name: 'Trạm A' }] },
      },
      'GET /api/admin/v1/charge-point-models': {
        status: 200,
        body: { items: [{ code: 'RHDC60K-D1' }] },
      },
      [POST]: { status: 201, body: cp('9', { serial_number: 'SIM-0099', model: 'D1-60' }) },
    });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    await user.click(screen.getByRole('button', { name: 'Đăng ký trụ' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Đăng ký trụ sạc' }));
    await user.type(dialog.getByLabelText('Số seri'), 'a b');
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    expect(await dialog.findByText(/Số seri 3–25 ký tự/)).toBeInTheDocument();
    expect(seen.some((r) => r.method === 'POST')).toBe(false);
    await user.clear(dialog.getByLabelText('Số seri'));
    await user.type(dialog.getByLabelText('Số seri'), ' SIM-0099 ');
    await user.selectOptions(
      dialog.getByLabelText('Model Ruihua'),
      await dialog.findByRole('option', { name: 'RHDC60K-D1' }),
    );
    await user.selectOptions(
      dialog.getByLabelText('Trạm được giao'),
      await dialog.findByRole('option', { name: /HCM-01/ }),
    );
    const lists = seen.filter((r) => r.path === '/api/admin/v1/charge-points').length;
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    expect(
      await screen.findByText(
        'Đã đăng ký trụ SIM-0099, đơn vị vận hành có thể đưa trụ này vào vận hành',
      ),
    ).toHaveClass('queue-note', 'ok');
    expect(seen.find((r) => r.method === 'POST')!.body).toEqual({
      serial_number: 'SIM-0099',
      model_code: 'RHDC60K-D1',
      site_id: 1,
    });
    await waitFor(() =>
      expect(
        seen.filter((r) => r.method === 'GET' && r.path === '/api/admin/v1/charge-points').length,
      ).toBeGreaterThan(lists),
    );
  });

  it('D43: each invalid field shows its message in red right beneath it', async () => {
    fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    await user.click(screen.getByRole('button', { name: 'Đăng ký trụ' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Đăng ký trụ sạc' }));
    const serial = dialog.getByLabelText('Số seri');
    const model = dialog.getByLabelText('Model Ruihua');
    const kw = dialog.getByLabelText('Trạm được giao');
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    for (const [input, text] of [
      [serial, 'Số seri 3–25 ký tự'],
      [model, 'Chọn model Ruihua'],
      [kw, 'Chọn trạm được giao'],
    ] as const) {
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(errorUnder(input)).toHaveTextContent(text);
      expect(errorUnder(input)).toHaveClass('form-error');
      expect(input.parentElement).toContainElement(errorUnder(input));
    }
    // Leaving the serial field after a valid value clears only its message.
    await user.type(serial, 'SIM-0042');
    await waitFor(() => expect(serial).toHaveAttribute('aria-invalid', 'false'));
    expect(model).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows the text of a duplicate serial in the dialog', async () => {
    fakeCsms({
      [LIST]: { status: 200, body: ROWS },
      'GET /api/admin/v1/sites': {
        status: 200,
        body: { items: [{ site_id: '1', site_code: 'HCM-01', site_name: 'Trạm A' }] },
      },
      'GET /api/admin/v1/charge-point-models': {
        status: 200,
        body: { items: [{ code: 'RHDC60K-D1' }] },
      },
      [POST]: {
        status: 409,
        body: { error: 'serial_already_registered', detail: 'SIM-0001 is already registered' },
      },
    });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    await user.click(screen.getByRole('button', { name: 'Đăng ký trụ' }));
    const dialog = within(screen.getByRole('dialog'));
    const serial = dialog.getByLabelText('Số seri');
    await user.selectOptions(
      dialog.getByLabelText('Model Ruihua'),
      await dialog.findByRole('option', { name: 'RHDC60K-D1' }),
    );
    await user.selectOptions(
      dialog.getByLabelText('Trạm được giao'),
      await dialog.findByRole('option', { name: /HCM-01/ }),
    );
    await user.type(serial, 'SIM-0001');
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    // The 409 goes under the Serial field, in red.
    await waitFor(() =>
      expect(errorUnder(serial)).toHaveTextContent('Số seri đã có trong sổ đăng ký'),
    );
    expect(errorUnder(serial)).toHaveClass('form-error');
  });

  it('shows an empty state when nothing is registered', async () => {
    fakeCsms({ [LIST]: { status: 200, body: page([]) } });
    renderApp('/admin/charge-points', session(ADMIN));
    expect(await screen.findByText('Chưa có trụ nào được đăng ký.')).toBeInTheDocument();
  });

  it('operator staff cannot open the screen', async () => {
    fakeCsms({});
    renderApp('/admin/charge-points', session(STAFF));
    await waitFor(() => expect(currentPath()).not.toBe('/admin/charge-points'));
  });

  describe('sạc miễn phí (T196, UC-ADM-05)', () => {
    const TAG = 'PUT /api/admin/v1/charge-points/1/free-vend-tag';

    it('one button only: "Đặt mã" when unset; a registered charge point has none', async () => {
      fakeCsms({ [LIST]: { status: 200, body: ROWS } });
      renderApp('/admin/charge-points', session(ADMIN));
      const live = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
      expect(live.queryByText('Tắt')).not.toBeInTheDocument();
      expect(live.getByRole('button', { name: 'Sạc miễn phí trụ SIM-0001' })).toHaveTextContent(
        'Đặt mã',
      );
      const registered = within(screen.getByRole('row', { name: 'Trụ SIM-0002' }));
      expect(registered.queryByRole('button', { name: /Sạc miễn phí/ })).not.toBeInTheDocument();
    });

    it('sets a tag: checks the format first, then PUTs the trimmed value', async () => {
      const seen = fakeCsms({
        [LIST]: { status: 200, body: ROWS },
        [TAG]: { status: 200, body: { ...ROWS.items[1], free_vend_tag: 'HMI-FREEVEND' } },
      });
      const { user } = renderApp('/admin/charge-points', session(ADMIN));
      const row = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
      await user.click(row.getByRole('button', { name: 'Sạc miễn phí trụ SIM-0001' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Sạc miễn phí · SIM-0001' }));
      const field = dialog.getByLabelText('Mã sạc miễn phí');
      await user.type(field, 'mã có dấu');
      await user.click(dialog.getByRole('button', { name: 'Lưu' }));
      expect(errorUnder(field)).toHaveTextContent(/không dấu/);
      expect(seen.some((r) => r.method === 'PUT')).toBe(false);
      await user.clear(field);
      await user.type(field, ' HMI-FREEVEND ');
      await user.click(dialog.getByRole('button', { name: 'Lưu' }));
      expect(await screen.findByText(/phiên bắt đầu bằng mã HMI-FREEVEND/)).toBeInTheDocument();
      expect(seen.find((r) => r.method === 'PUT')!.body).toEqual({
        free_vend_tag: 'HMI-FREEVEND',
      });
    });

    it('"Sửa mã" hides the code in the table, shows it in the dialog; empty turns it off', async () => {
      const tagged = page([cp('1', { ...ROWS.items[1], free_vend_tag: 'HMI-FREEVEND' })]);
      const seen = fakeCsms({
        [LIST]: { status: 200, body: tagged },
        [TAG]: { status: 200, body: { ...tagged.items[0], free_vend_tag: null } },
      });
      const { user } = renderApp('/admin/charge-points', session(ADMIN));
      const row = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
      expect(row.queryByText('HMI-FREEVEND')).not.toBeInTheDocument();
      const button = row.getByRole('button', { name: 'Sạc miễn phí trụ SIM-0001' });
      expect(button).toHaveTextContent('Sửa mã');
      await user.click(button);
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByLabelText('Mã sạc miễn phí')).toHaveValue('HMI-FREEVEND');
      await user.clear(dialog.getByLabelText('Mã sạc miễn phí'));
      await user.click(dialog.getByRole('button', { name: 'Lưu' }));
      expect(await screen.findByText(/Đã tắt sạc miễn phí trên trụ SIM-0001/)).toBeInTheDocument();
      expect(seen.find((r) => r.method === 'PUT')!.body).toEqual({ free_vend_tag: null });
    });

    it('409 tag_conflicts_with_card is a plain sentence under the field', async () => {
      fakeCsms({
        [LIST]: { status: 200, body: ROWS },
        [TAG]: {
          status: 409,
          body: { error: 'tag_conflicts_with_card', detail: 'tag_conflicts_with_card' },
        },
      });
      const { user } = renderApp('/admin/charge-points', session(ADMIN));
      const row = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
      await user.click(row.getByRole('button', { name: 'Sạc miễn phí trụ SIM-0001' }));
      const dialog = within(screen.getByRole('dialog'));
      const field = dialog.getByLabelText('Mã sạc miễn phí');
      await user.type(field, 'CARD-1');
      await user.click(dialog.getByRole('button', { name: 'Lưu' }));
      await waitFor(() =>
        expect(errorUnder(field)).toHaveTextContent('trùng mã một thẻ RFID đã đăng ký'),
      );
    });
  });
});
