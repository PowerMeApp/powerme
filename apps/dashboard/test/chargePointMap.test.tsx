/** Screen 18 map (FE-03c): list / map switch, pins per Charging Station, station panel. */
import { screen, within } from '@testing-library/react';
import type { OperatorChargePoint } from '@powerme/shared';
import { afterEach, vi } from 'vitest';
import { groupBySite } from '../src/features/chargePoints/mapModel';
import type { ChargePointMapProps } from '../src/features/chargePoints/ChargePointMap';
import { fakeCsms, renderApp, session, STAFF } from './render';

// jsdom has no WebGL: stand in for the Vietmap GL component with one button per pin.
vi.mock('../src/features/chargePoints/ChargePointMap', () => ({
  default: ({ sites, onSelect, onError }: ChargePointMapProps) => (
    <div data-testid="vietmap">
      {sites.map((s) => (
        <button
          key={s.id}
          type="button"
          className={`map-pin tone-${s.tone}`}
          onClick={() => onSelect(s.id)}
        >
          ghim {s.site_name}
        </button>
      ))}
      <button type="button" onClick={() => onError('load')}>
        lỗi tile
      </button>
      <button type="button" onClick={() => onError('webgl')}>
        không có webgl
      </button>
    </div>
  ),
}));

afterEach(() => vi.unstubAllEnvs());

const recent = new Date(Date.now() - 5_000).toISOString();
const SITE_Q1 = {
  id: '1',
  site_code: 'HCM-Q1',
  site_name: 'Trạm Quận 1',
  latitude: 10.7769,
  longitude: 106.7008,
};
const cp = (id: string, over: Partial<OperatorChargePoint> = {}): OperatorChargePoint => ({
  id,
  serial_number: `RH-${id}`,
  display_code: `PM-${id}`,
  model: 'D1-120',
  lifecycle: 'in_service',
  connected: true,
  is_online: true,
  last_message_at: recent,
  site: SITE_Q1,
  connectors: [
    {
      connector_id: `${id}1`,
      connector_no: 1,
      connector_type: 'ccs2',
      max_power_kw: 60,
      status: 'Available',
      status_updated_at: recent,
      status_quality: 'fresh',
      error_code: null,
      active_session_id: null,
    },
  ],
  offline_card_risk: false,
  offline_card_risk_reason: null,
  ...over,
});
const faulted = cp('2', {
  connectors: [{ ...cp('2').connectors[0]!, status: 'Faulted', error_code: 'GroundFailure' }],
});
const thuDuc = cp('3', {
  site: {
    id: '2',
    site_code: 'HCM-TD',
    site_name: 'Trạm Thủ Đức',
    latitude: 10.87,
    longitude: 106.8,
  },
  connectors: [{ ...cp('3').connectors[0]!, status: 'Charging' }],
});
const noCoords = cp('4', {
  site: {
    id: '3',
    site_code: 'HCM-X',
    site_name: 'Trạm chưa có toạ độ',
    latitude: null,
    longitude: null,
  },
});
const offline = cp('5', {
  site: {
    id: '2',
    site_code: 'HCM-TD',
    site_name: 'Trạm Thủ Đức',
    latitude: 10.87,
    longitude: 106.8,
  },
  is_online: false,
  connectors: [{ ...cp('5').connectors[0]!, status_quality: 'offline' }],
});
const LIST_URL = 'GET /api/operator/v1/charge-points';
const page = (items: OperatorChargePoint[], total = items.length) => ({
  status: 200,
  body: { items, total, page: 1, page_size: 100 },
});

describe('mapModel.groupBySite', () => {
  it('one pin per station with the worst tone; stations without coordinates are counted apart', () => {
    const { sites, unplaced } = groupBySite([cp('1'), faulted, thuDuc, noCoords]);
    expect(unplaced).toBe(1);
    expect(sites.map((s) => [s.site_name, s.tone, s.chargePoints.length])).toEqual([
      ['Trạm Quận 1', 'critical', 2],
      ['Trạm Thủ Đức', 'busy', 1],
    ]);
  });

  it('Offline overrides every status (D20)', () => {
    expect(groupBySite([thuDuc, offline]).sites[0]!.tone).toBe('offline');
    expect(groupBySite([cp('1')]).sites[0]!.tone).toBe('ok');
  });
});

describe('Trụ sạc (màn 18): no map view; row actions on the far right', () => {
  it('no "Bản đồ" switch, ?view=map shows the list; "Tạm ngừng" sits in "Thao tác"', async () => {
    fakeCsms({ [LIST_URL]: page([cp('1'), faulted]) });
    const { user } = renderApp('/operator/charge-points?view=map', session(STAFF));
    const row = within(await screen.findByRole('row', { name: 'Trụ sạc PM-1' }));
    expect(screen.queryByRole('button', { name: 'Bản đồ' })).toBeNull();
    expect(screen.queryByTestId('vietmap')).toBeNull();
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers.at(-1)).toBe('Thao tác');
    const cells = row.getAllByRole('cell');
    const pause = row.getByRole('button', { name: 'Tạm ngừng PM-1' });
    expect(cells.at(-1)).toContainElement(pause);
    await user.click(pause);
    expect(await screen.findByRole('dialog')).toBeVisible();
  });
});
