import type { PoolClient } from 'pg';
import { searchStations } from './station-search.js';
import { readTimeLeftBatch } from './time-left-batch.js';
import { driverTariffPreviews } from './tariff-preview.js';
jest.mock('./time-left-batch.js');
jest.mock('./tariff-preview.js');

beforeEach(() => {
  jest.mocked(readTimeLeftBatch).mockReset().mockResolvedValue(new Map());
  jest.mocked(driverTariffPreviews).mockReset().mockResolvedValue(new Map());
});
it.each(['name', 'distance'] as const)(
  'skips estimate I/O for ordinary %s while preserving nullable payload',
  async (sort) => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ connector_type: 'ccs2', is_vinfast: false }] })
      .mockResolvedValueOnce({
        rows: [{ items: [{ operator_id: '1', connectors: [{ connector_id: '2' }] }], total: 1 }],
      });
    const result = await searchStations(
      { query } as unknown as PoolClient,
      '1',
      '1',
      { sort, latitude: 0, longitude: 0 },
      600000,
      900000,
    );
    expect(readTimeLeftBatch).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(2);
    expect(result.items[0]!.connectors[0]).toMatchObject({
      time_left: null,
      wait_at_arrival: null,
      est_charge_min: null,
    });
  },
);
it.each([
  { sort: 'smart' as const, socPercent: 50 },
  { sort: 'name' as const, availability: 'freeing_soon' as const },
])('retains batch reads when estimates are requested by %o', async (input) => {
  const query = jest
    .fn()
    .mockResolvedValueOnce({
      rows: [{ connector_type: 'ccs2', battery_capacity_kwh: 60, rated_range_km: 300 }],
    })
    .mockResolvedValueOnce({
      rows: [{ items: [{ operator_id: '1', connectors: [{ connector_id: '2' }] }], total: 1 }],
    });
  const c = { query } as unknown as PoolClient;
  await searchStations(
    c,
    '1',
    '1',
    { ...input, latitude: 0, longitude: 0 },
    600000,
    900000,
    undefined,
    true,
  );
  expect(readTimeLeftBatch).toHaveBeenCalledWith(c, ['2'], 600000);
});
