/** Charge point model and RFID card pages, model filters, adjustments tab, against a fake CSMS. */
import { screen, waitFor, within } from '@testing-library/react';
import type { AdminChargePointModel, RfidCard } from '@powerme/shared';
import { ADMIN, currentPath, fakeCsms, renderApp, session } from './render';

const AT = '2026-12-01T03:00:00.000Z';
const ok = (body: unknown) => ({ status: 200, body });
const model = (over: Partial<AdminChargePointModel> = {}): AdminChargePointModel => ({
  id: '1',
  code: 'RHDC120K-D1',
  vendor: 'Ruihua',
  series: 'D1',
  display_prefix: 'D1',
  rated_power_kw: 120,
  min_voltage_v: 150,
  max_voltage_v: 1000,
  connectors: [{ no: 1, type: 'ccs2', max_current_a: 200 }],
  connector_type: 'ccs2',
  connector_count: 1,
  max_current_a: 200,
  specs: { 'Cấp bảo vệ': 'IP55' },
  is_active: true,
  in_use: 1,
  updated_at: AT,
  ...over,
});
const card: RfidCard = {
  id: '9',
  card_identifier: '04A1••••',
  card_kind: 'online',
  status: 'active',
  driver: { id: '42', email: 'l***@powerme.test', full_name: 'N*** Lan' },
  issued_at: AT,
  updated_at: AT,
};
const MODELS = 'GET /api/admin/v1/charge-point-models';
const paged = (items: unknown[], over: object = {}) =>
  ok({ items, total: items.length, page: 1, page_size: 20, ...over });

describe('Model trụ: lọc và trang chi tiết', () => {
  it('search, connector, visibility and order go to the CSMS; export asks for every match', async () => {
    const seen = fakeCsms({ [MODELS]: paged([model()], { total: 45 }) });
    const last = () =>
      new URLSearchParams(seen.filter((r) => r.path.endsWith('-models')).at(-1)!.search);
    const { user } = renderApp('/admin/charge-point-models', session(ADMIN));
    await screen.findByRole('row', { name: 'Model RHDC120K-D1' });
    await user.click(screen.getByRole('button', { name: 'Sau ›' }));
    await waitFor(() => expect(last().get('page')).toBe('2'));
    await user.type(screen.getByRole('searchbox', { name: 'Tìm model' }), 'D1');
    await user.selectOptions(screen.getByLabelText('Loại súng'), 'ccs2');
    await user.selectOptions(screen.getByLabelText('Hiển thị'), 'true');
    await user.click(screen.getByRole('button', { name: /^Trụ đang dùng/ }));
    await waitFor(() =>
      expect(Object.fromEntries(last())).toMatchObject({
        q: 'D1',
        connector_type: 'ccs2',
        active: 'true',
        sort: 'in_use',
        order: 'desc',
        page: '1',
      }),
    );
    URL.createObjectURL = () => 'blob:models';
    URL.revokeObjectURL = () => undefined;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: /Xuất danh sách/ }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(last().get('q')).toBe('D1');
    expect(last().has('page')).toBe(false);
    click.mockRestore();
  });

  it('the code opens the model page: specs, and the charge points using it', async () => {
    const seen = fakeCsms({
      [MODELS]: paged([model()]),
      'GET /api/admin/v1/charge-point-models/1': ok(model()),
      'GET /api/admin/v1/charge-points': ok({
        items: [
          {
            id: '5',
            serial_number: 'SN-5',
            display_code: 'PM-5',
            model: 'RHDC120K-D1',
            model_id: '1',
            lifecycle: 'in_service',
            site: { id: '7', site_name: 'Trạm Q1' },
          },
        ],
        total: 1,
        page: 1,
        page_size: 10,
      }),
    });
    const { user } = renderApp('/admin/charge-point-models', session(ADMIN));
    await user.click(await screen.findByRole('link', { name: 'RHDC120K-D1' }));
    expect(currentPath()).toBe('/admin/charge-point-models/1');
    expect(await screen.findByRole('heading', { name: 'Model RHDC120K-D1' })).toBeInTheDocument();
    expect(screen.getByText('IP55')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /^Súng/ }));
    const guns = within(await screen.findByRole('table', { name: 'Súng của model' }));
    const gunA = within(guns.getByRole('row', { name: 'Súng A' }));
    expect(gunA.getByText('CCS2')).toBeInTheDocument();
    expect(gunA.getByText('200')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Trụ đang dùng/ }));
    const row = within(await screen.findByRole('row', { name: 'Trụ SN-5' }));
    expect(row.getByRole('link', { name: 'SN-5' })).toHaveAttribute(
      'href',
      '/admin/charge-points/5',
    );
    expect(row.getByRole('link', { name: 'Trạm Q1' })).toHaveAttribute('href', '/admin/sites/7');
    expect(seen.find((r) => r.path === '/api/admin/v1/charge-points')!.search).toMatch(
      /model_id=1/,
    );
  });

  it('an unknown model says so', async () => {
    fakeCsms({});
    renderApp('/admin/charge-point-models/404', session(ADMIN));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy model này.');
  });
});

describe('Trang thẻ RFID', () => {
  it('shows the driver, the valid actions and the sessions started with the card', async () => {
    const seen = fakeCsms({
      'GET /api/admin/v1/rfid-cards/9': ok(card),
      'GET /api/admin/v1/sessions': paged([]),
    });
    const { user } = renderApp('/admin/rfid-cards/9', session(ADMIN));
    expect(await screen.findByRole('heading', { name: 'Thẻ 04A1••••' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'N*** Lan' })).toHaveAttribute(
      'href',
      '/admin/customers/42',
    );
    expect(screen.getByRole('button', { name: 'Khoá' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Phiên sạc' }));
    await waitFor(() =>
      expect(seen.find((r) => r.path === '/api/admin/v1/sessions')?.search).toMatch(
        /rfid_card_id=9/,
      ),
    );
  });
});

it('"Điều chỉnh credit" lists every adjustment, filtered by status', async () => {
  const seen = fakeCsms({
    'GET /api/admin/v1/credit-adjustments': paged([
      {
        id: '3',
        driver: { id: '42', full_name: 'N*** Lan', email: 'l***@powerme.test' },
        amount_vnd: 50000,
        reason_code: 'goodwill',
        note: 'Xin lỗi',
        session_id: null,
        status: 'applied',
        created_by: { id: '1', email: 'a@powerme.test' },
        created_at: AT,
        decided_by: { id: '2', email: 'b@powerme.test' },
        decided_at: AT,
        decision_note: null,
        ledger_transaction_id: '8',
      },
    ]),
  });
  const { user } = renderApp('/admin/revenue?tab=adjustments', session(ADMIN));
  const row = within(await screen.findByRole('row', { name: 'Điều chỉnh #3' }));
  expect(row.getByText('b@powerme.test')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Trạng thái'), 'rejected');
  await waitFor(() =>
    expect(seen.filter((r) => r.path.endsWith('/credit-adjustments')).at(-1)!.search).toMatch(
      /status=rejected/,
    ),
  );
});
