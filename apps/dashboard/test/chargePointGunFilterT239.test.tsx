/**
 * T239 — Súng tab of the charge point page: filter guns by connector type and operational status
 * (URL gun_type / gun_op), OCPP status shown apart, suspended gun still listed, QR of gun 3 opens
 * gun 3; same for Operator (own site) and Admin.
 */
import { screen, within } from '@testing-library/react';
import type { ConnectorLive, DashboardUser, OperatorChargePointDetail } from '@powerme/shared';
import { filterConnectors, typeOptions } from '../src/features/chargePointDetail/ConnectorList';
import { ADMIN, fakeCsms, renderApp, session, STAFF } from './render';

const recent = new Date(Date.now() - 20_000).toISOString();
const gun = (no: number, over: Partial<ConnectorLive> = {}): ConnectorLive => ({
  connector_id: String(10 + no),
  connector_no: no,
  connector_type: 'ccs2',
  max_power_kw: 60,
  status: 'Available',
  status_updated_at: recent,
  status_quality: 'fresh',
  error_code: null,
  active_session_id: null,
  ...over,
});
const GUNS = [
  gun(1),
  gun(2, { status: 'Faulted', error_code: 'GroundFailure' }),
  gun(3, { connector_type: 'chademo' }),
  gun(4, { connector_type: 'type2', operational_status: 'suspended', status: 'Faulted' }),
];
const DETAIL: OperatorChargePointDetail = {
  id: '5',
  serial_number: 'RH24D1-00001',
  display_code: 'PM-D1-HCM-0001',
  model: 'D1-120',
  lifecycle: 'in_service',
  connected: true,
  is_online: true,
  last_message_at: recent,
  site: {
    id: '1',
    site_code: 'HCM-DEMO-01',
    site_name: 'Trạm sạc demo Quận 1',
    latitude: null,
    longitude: null,
  },
  connectors: GUNS,
  firmware_version: '1.4.2',
  rated_power_kw: 120,
  reports_soc: true,
  supports_reservation: false,
  offline_card_risk: false,
  offline_card_risk_reason: null,
  offline_auth_check: null,
  open_faults: [],
  recent_commands: [],
};
const ok = (body: unknown) => ({ status: 200, body });
const cardNames = () =>
  screen
    .getAllByRole('button', { name: /^Súng [A-H] \(số \d\): xem chi tiết$/ })
    .map((b) => b.getAttribute('aria-label')?.slice(0, 6));

describe('T239 filterConnectors', () => {
  it('lọc theo loại, trạng thái vận hành, kết hợp; giữ thứ tự; loại null là "unknown"', () => {
    const all = [...GUNS, gun(5, { connector_type: null })];
    const nos = (f: Parameters<typeof filterConnectors>[1]) =>
      filterConnectors(all, f).map((c) => c.connector_no);
    expect(nos({ type: '', op: '' })).toEqual([1, 2, 3, 4, 5]);
    expect(nos({ type: 'ccs2', op: '' })).toEqual([1, 2]);
    expect(nos({ type: '', op: 'suspended' })).toEqual([4]);
    expect(nos({ type: '', op: 'operative' })).toEqual([1, 2, 3, 5]);
    expect(nos({ type: 'unknown', op: '' })).toEqual([5]);
    expect(nos({ type: 'ccs2', op: 'suspended' })).toEqual([]);
    expect(typeOptions(all)).toEqual([
      ['', 'Tất cả'],
      ['ccs2', 'CCS2'],
      ['chademo', 'CHAdeMO'],
      ['type2', 'Loại 2 (châu Âu)'],
      ['unknown', 'Chưa rõ'],
    ]);
  });
});

const MODES: [string, DashboardUser, string, string][] = [
  ['Operator', STAFF, '/operator/charge-points/5', 'GET /api/operator/v1/charge-points/5'],
  ['Admin', ADMIN, '/admin/charge-points/5', 'GET /api/admin/v1/charge-points/5/detail'],
];

describe.each(MODES)('T239 lọc súng trong trang trụ — %s', (_name, user, path, route) => {
  it('mặc định 4 súng (có súng tạm ngừng); lọc loại, lọc vận hành, kết hợp rỗng, xóa lọc', async () => {
    fakeCsms({ [route]: ok(DETAIL) });
    const { user: u } = renderApp(`${path}?tab=connectors`, session(user));
    expect(await screen.findByText('Hiển thị 4 / 4 súng')).toBeInTheDocument();
    expect(cardNames()).toEqual(['Súng A', 'Súng B', 'Súng C', 'Súng D']);
    const d = within(screen.getByRole('button', { name: 'Súng D (số 4): xem chi tiết' }));
    expect(d.getByText('Tạm ngừng súng')).toBeInTheDocument();
    // Only types present on this charge point are offered.
    expect(
      within(screen.getByLabelText('Loại đầu nối'))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Tất cả', 'CCS2', 'CHAdeMO', 'Loại 2 (châu Âu)']);
    expect(screen.getByRole('button', { name: 'Xóa lọc' })).toBeDisabled();

    await u.selectOptions(screen.getByLabelText('Loại đầu nối'), 'ccs2');
    expect(cardNames()).toEqual(['Súng A', 'Súng B']);
    expect(screen.getByText('Hiển thị 2 / 4 súng')).toBeInTheDocument();
    // OCPP status stays its own badge (B is Faulted while operative).
    expect(
      within(screen.getByRole('button', { name: 'Súng B (số 2): xem chi tiết' })).getByText(
        /GroundFailure/,
      ),
    ).toBeInTheDocument();

    await u.selectOptions(screen.getByLabelText('Loại đầu nối'), '');
    await u.selectOptions(screen.getByLabelText('Trạng thái vận hành'), 'suspended');
    expect(cardNames()).toEqual(['Súng D']);
    const only = within(screen.getByRole('button', { name: 'Súng D (số 4): xem chi tiết' }));
    expect(only.getByText('Tạm ngừng súng')).toBeInTheDocument();
    expect(only.getByTitle('Faulted')).toBeInTheDocument();

    await u.selectOptions(screen.getByLabelText('Loại đầu nối'), 'ccs2');
    expect(screen.getByText(/Không có súng khớp bộ lọc/)).toBeInTheDocument();
    expect(screen.getByText('Hiển thị 0 / 4 súng')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Bỏ lọc' }));
    expect(cardNames()).toHaveLength(4);

    await u.selectOptions(screen.getByLabelText('Trạng thái vận hành'), 'operative');
    expect(cardNames()).toEqual(['Súng A', 'Súng B', 'Súng C']);
    await u.click(screen.getByRole('button', { name: 'Xóa lọc' }));
    expect(cardNames()).toHaveLength(4);
  });

  it('URL gun_type=chademo nạp sẵn bộ lọc; bấm súng C mở drawer với QR đúng súng 3', async () => {
    fakeCsms({ [route]: ok(DETAIL) });
    const { user: u } = renderApp(`${path}?tab=connectors&gun_type=chademo`, session(user));
    expect(await screen.findByText('Hiển thị 1 / 4 súng')).toBeInTheDocument();
    expect(screen.getByLabelText('Loại đầu nối')).toHaveValue('chademo');
    // Filtering never relabels: gun 3 stays "Súng C".
    expect(cardNames()).toEqual(['Súng C']);
    await u.click(screen.getByRole('button', { name: 'Súng C (số 3): xem chi tiết' }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(
      drawer.getByRole('img', { name: 'Mã QR powerme:connector:PM-D1-HCM-0001/3' }),
    ).toBeInTheDocument();
    expect(drawer.getByText('powerme:connector:PM-D1-HCM-0001/3')).toBeInTheDocument();
  });
});

describe('T239 trụ một súng', () => {
  it('không hiện thanh lọc', async () => {
    fakeCsms({ 'GET /api/operator/v1/charge-points/5': ok({ ...DETAIL, connectors: [gun(1)] }) });
    renderApp('/operator/charge-points/5?tab=connectors', session(STAFF));
    expect(
      await screen.findByRole('button', { name: 'Súng A (số 1): xem chi tiết' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Loại đầu nối')).toBeNull();
  });
});
