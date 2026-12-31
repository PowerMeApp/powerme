/** Device registry (admin) against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { RegistryChargePoint, RegistryChargePointPage } from '@powerme/shared';
import { ADMIN, currentPath, currentUrl, fakeCsms, renderApp, session, STAFF } from './render';

const LIST = 'GET /api/admin/v1/charge-points';
const POST = 'POST /api/admin/v1/charge-points';
const CREATED = '2026-11-20T03:00:00.000Z';
const cp = (id: string, over: Partial<RegistryChargePoint> = {}): RegistryChargePoint => ({
  id,
  serial_number: `SIM-000${id}`,
  display_code: null,
  model: null,
  model_id: null,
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

/** The message linked to an input (aria-describedby, after any hint), i.e. the red text beneath it. */
const errorUnder = (input: HTMLElement) => {
  const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
  return document.getElementById(ids.find((id) => id.endsWith('-error')) ?? ids.at(-1) ?? '');
};

/** The search box of a searchable dropdown (its option list shares the label). */
const box = (dialog: ReturnType<typeof within>, label: string) =>
  dialog.getByRole('combobox', { name: label });

/** Types into a searchable dropdown and clicks the option whose text starts with `name`. */
async function pick(
  user: ReturnType<typeof renderApp>['user'],
  dialog: ReturnType<typeof within>,
  label: string,
  query: string,
  name: string,
) {
  await user.type(box(dialog, label), query);
  // The list opens in a portal, outside the dialog (the station filter's native <option>s share
  // the names, so skip those).
  const options = await screen.findAllByRole('option', { name: new RegExp(`^${name}`) });
  await user.click(options.find((o) => o.tagName !== 'OPTION')!);
}

describe('Sổ đăng ký trụ', () => {
  it('lists registered charge points with model, warranty, lifecycle and operator', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    renderApp('/admin/charge-points', session(ADMIN));
    const full = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
    // Beneath the serial: the printed code and the model (link), then the firmware.
    expect(full.getByText('HCM-0001 · D1-120', { selector: 'div' })).toBeInTheDocument();
    expect(full.getByText('Phần mềm 1.4.2')).toBeInTheDocument();
    expect(full.getByText('120')).toBeInTheDocument();
    expect(full.getByText('31/03/2028')).toBeInTheDocument();
    expect(full.getByText('Đang hoạt động')).toBeInTheDocument();
    // One operating company: the column shows the station only.
    expect(full.queryByText('SaiGon EV Partners')).toBeNull();
    expect(full.getByText('Trạm Quận 1')).toBeInTheDocument();
    expect(full.getByText('HCM-Q1')).toBeInTheDocument();
    expect(full.getByText('20/11/2026')).toBeInTheDocument();
    const bare = within(screen.getByRole('row', { name: 'Trụ SIM-0002' }));
    expect(bare.getByText('Đã đăng ký')).toBeInTheDocument();
    expect(bare.getByText(/^Mã cấp khi kích hoạt/)).toBeInTheDocument();
    expect(bare.getAllByText('—')).toHaveLength(4);
    expect(seen.find((r) => r.path === '/api/admin/v1/charge-points')).toMatchObject({
      search: '?page=1&page_size=10',
    });
    expect(screen.getByRole('link', { name: 'Trụ sạc' })).toHaveAttribute(
      'href',
      '/admin/charge-points',
    );
  });

  it('Trụ sạc: "Sổ đăng ký" and "Giám sát" tabs in ?view=; "Đăng ký trụ" only on the registry', async () => {
    fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    expect(screen.getByRole('heading', { name: 'Trụ sạc' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Sổ đăng ký' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Đăng ký trụ' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Giám sát' }));
    await waitFor(() => expect(currentUrl()).toBe('/admin/charge-points?view=monitor'));
    expect(screen.queryByRole('button', { name: 'Đăng ký trụ' })).toBeNull();
    expect(screen.queryByRole('row', { name: 'Trụ SIM-0001' })).toBeNull();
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

  it('"Chờ kích hoạt" shows only charge points not activated, with their count', async () => {
    const seen = fakeCsms({ [LIST]: { status: 200, body: ROWS } });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    const pending = screen.getByRole('button', { name: /Chờ kích hoạt/ });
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
        body: {
          items: [
            { site_id: '1', site_code: 'HCM-01', site_name: 'Trạm A', operator_name: 'SaiGon EV' },
          ],
        },
      },
      'GET /api/admin/v1/charge-point-models': {
        status: 200,
        body: {
          items: [
            {
              code: 'RHDC60K-D1',
              vendor: 'Ruihua',
              series: 'D1',
              rated_power_kw: 60,
              connector_type: 'ccs2',
              connector_count: 1,
              min_voltage_v: 200,
              max_voltage_v: 1000,
              max_current_a: 150,
            },
          ],
        },
      },
      [POST]: {
        status: 201,
        body: cp('9', {
          serial_number: 'SIM-0099',
          model: 'RHDC60K-D1',
          site: { id: '1', site_code: 'HCM-01', site_name: 'Trạm A' },
        }),
      },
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
    await pick(user, dialog, 'Model Ruihua', 'rhdc60', 'RHDC60K-D1');
    // The chosen model's specs show under its label.
    expect(
      dialog.getByText('60 kW · 1 súng CCS2', { selector: '[class*="description"]' }),
    ).toBeInTheDocument();
    await pick(user, dialog, 'Trạm được giao', 'tram a', 'HCM-01');
    const lists = seen.filter((r) => r.path === '/api/admin/v1/charge-points').length;
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    expect(
      await screen.findByText(
        'Đã đăng ký trụ SIM-0099 (RHDC60K-D1) về trạm HCM-01 · Trạm A. Nhân viên vận hành kích hoạt trụ ở màn "Kích hoạt trụ" để nhận mật khẩu và mã in trên trụ.',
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
    const model = box(dialog, 'Model Ruihua');
    const kw = box(dialog, 'Trạm được giao');
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    for (const [input, text] of [
      [serial, 'Số seri 3–25 ký tự'],
      [model, 'Chọn model Ruihua'],
      [kw, 'Chọn trạm được giao'],
    ] as const) {
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(errorUnder(input)).toHaveTextContent(text);
      expect(errorUnder(input)).toHaveClass('form-error');
      // Right beneath its own field (a search picker's message sits in the picker).
      expect(input.closest('.search-picker') ?? input.parentElement).toContainElement(
        errorUnder(input),
      );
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
        body: {
          items: [
            { site_id: '1', site_code: 'HCM-01', site_name: 'Trạm A', operator_name: 'SaiGon EV' },
          ],
        },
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
    await pick(user, dialog, 'Model Ruihua', 'rhdc60', 'RHDC60K-D1');
    await pick(user, dialog, 'Trạm được giao', 'tram a', 'HCM-01');
    await user.type(serial, 'SIM-0001');
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    // The 409 goes under the Serial field, in red.
    await waitFor(() =>
      expect(errorUnder(serial)).toHaveTextContent('Số seri đã có trong sổ đăng ký'),
    );
    expect(errorUnder(serial)).toHaveClass('form-error');
  });

  it('shows unknown_model under the model picker', async () => {
    fakeCsms({
      [LIST]: { status: 200, body: ROWS },
      'GET /api/admin/v1/sites': {
        status: 200,
        body: {
          items: [
            { site_id: '1', site_code: 'HCM-01', site_name: 'Trạm A', operator_name: 'SaiGon EV' },
          ],
        },
      },
      'GET /api/admin/v1/charge-point-models': {
        status: 200,
        body: { items: [{ code: 'RHDC60K-D1' }] },
      },
      [POST]: { status: 422, body: { error: 'unknown_model', detail: 'not in the catalog' } },
    });
    const { user } = renderApp('/admin/charge-points', session(ADMIN));
    await screen.findByRole('row', { name: 'Trụ SIM-0001' });
    await user.click(screen.getByRole('button', { name: 'Đăng ký trụ' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Số seri'), 'SIM-0123');
    await pick(user, dialog, 'Model Ruihua', 'RHDC', 'RHDC60K-D1');
    await pick(user, dialog, 'Trạm được giao', 'tram a', 'HCM-01');
    await user.click(dialog.getByRole('button', { name: 'Đăng ký' }));
    // The refusal shows in red under the model field.
    const model = box(dialog, 'Model Ruihua');
    await waitFor(() =>
      expect(errorUnder(model)).toHaveTextContent('Model không có trong danh mục, hãy chọn lại'),
    );
    expect(errorUnder(model)).toHaveClass('form-error');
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
    // The tag is set on the Admin charge point page; the list only says whether it is on.
    const TAG = 'PUT /api/admin/v1/charge-points/1/free-vend-tag';
    const DETAIL = 'GET /api/admin/v1/charge-points/1/detail';
    const detail = (free_vend_tag: string | null) => ({
      status: 200,
      body: {
        ...ROWS.items[1],
        connected: true,
        is_online: true,
        last_message_at: new Date().toISOString(),
        site: { ...ROWS.items[1]!.site, latitude: null, longitude: null },
        connectors: [],
        reports_soc: false,
        supports_reservation: false,
        offline_card_risk: false,
        offline_card_risk_reason: null,
        offline_auth_check: null,
        open_faults: [],
        recent_commands: [],
        free_vend_tag,
      },
    });
    const open = async (seenRoutes: Parameters<typeof fakeCsms>[0]) => {
      const seen = fakeCsms({
        'GET /api/admin/v1/sessions': {
          status: 200,
          body: { items: [], total: 0, page: 1, page_size: 20 },
        },
        ...seenRoutes,
      });
      const r = renderApp('/admin/charge-points/1', session(ADMIN));
      return { seen, ...r };
    };

    it('the list says "Đang bật" / "Tắt" with no button and never the code', async () => {
      const tagged = page(
        ROWS.items.map((r) =>
          r.serial_number === 'SIM-0001' ? { ...r, free_vend_tag: 'HMI-FREEVEND' } : r,
        ),
      );
      fakeCsms({ [LIST]: { status: 200, body: tagged } });
      renderApp('/admin/charge-points', session(ADMIN));
      const live = within(await screen.findByRole('row', { name: 'Trụ SIM-0001' }));
      expect(live.getByText('Đang bật')).toBeInTheDocument();
      expect(live.queryByText('HMI-FREEVEND')).toBeNull();
      expect(screen.queryByRole('button', { name: /Đặt mã|Sửa mã|Sạc miễn phí/ })).toBeNull();
      // Like the Operator list: the serial with the printed code and the model beneath, then
      // "Trạm"; row actions in "Thao tác" at the far right.
      const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
      expect(headers.slice(0, 2)).toEqual(['Trụ sạc', 'Trạm']);
      expect(headers).not.toContain('Mã hiển thị');
      expect(headers).not.toContain('Dòng máy / phần mềm');
      expect(headers.at(-1)).toBe('Thao tác');
    });

    it('detail page: "Đặt mã" checks the format first, then PUTs the trimmed value', async () => {
      const { seen, user } = await open({
        [DETAIL]: detail(null),
        [TAG]: { status: 200, body: { ...ROWS.items[1], free_vend_tag: 'HMI-FREEVEND' } },
      });
      await user.click(await screen.findByRole('button', { name: 'Đặt mã sạc miễn phí' }));
      const dialog = within(screen.getByRole('dialog', { name: /Sạc miễn phí · / }));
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

    it('detail page: "Sửa mã" shows the code in the dialog; empty turns it off', async () => {
      const { seen, user } = await open({
        [DETAIL]: detail('HMI-FREEVEND'),
        [TAG]: { status: 200, body: { ...ROWS.items[1], free_vend_tag: null } },
      });
      await user.click(await screen.findByRole('button', { name: 'Sửa mã sạc miễn phí' }));
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByLabelText('Mã sạc miễn phí')).toHaveValue('HMI-FREEVEND');
      await user.clear(dialog.getByLabelText('Mã sạc miễn phí'));
      await user.click(dialog.getByRole('button', { name: 'Lưu' }));
      expect(await screen.findByText(/Đã tắt sạc miễn phí trên trụ/)).toBeInTheDocument();
      expect(seen.find((r) => r.method === 'PUT')!.body).toEqual({ free_vend_tag: null });
    });

    it('detail page: 409 tag_conflicts_with_card is a plain sentence under the field', async () => {
      const { user } = await open({
        [DETAIL]: detail(null),
        [TAG]: {
          status: 409,
          body: { error: 'tag_conflicts_with_card', detail: 'tag_conflicts_with_card' },
        },
      });
      await user.click(await screen.findByRole('button', { name: 'Đặt mã sạc miễn phí' }));
      const dialog = within(screen.getByRole('dialog'));
      const field = dialog.getByLabelText('Mã sạc miễn phí');
      await user.type(field, 'CARD-1');
      await user.click(dialog.getByRole('button', { name: 'Lưu' }));
      await waitFor(() =>
        expect(errorUnder(field)).toHaveTextContent('trùng mã một thẻ RFID đã đăng ký'),
      );
    });

    it('a registered charge point has no free-vend button on its page', async () => {
      fakeCsms({
        'GET /api/admin/v1/sessions': {
          status: 200,
          body: { items: [], total: 0, page: 1, page_size: 20 },
        },
        [DETAIL]: { status: 200, body: { ...detail(null).body, lifecycle: 'registered' } },
      });
      renderApp('/admin/charge-points/1', session(ADMIN));
      expect(await screen.findByRole('button', { name: 'Hủy đăng ký' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /mã sạc miễn phí/ })).toBeNull();
    });
  });
});
