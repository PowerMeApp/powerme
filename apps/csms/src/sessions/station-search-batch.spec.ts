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
it.each(['name', 'distance', 'price'] as const)(
  'skips estimate I/O for ordinary %s while preserving nullable payload',
  async (sort) => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ model_id: '1' }] })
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

it.each([undefined, 25.5])(
  'defers paging until ranking and keeps the full matching count with SoC %s',
  async (socPercent) => {
    const ids = ['12', '2', '20', '5', '9', '11'];
    const items = ids.map((site_id) => ({
      site_id,
      connectors: [{ connector_id: site_id, max_power_kw: '120', vehicle_kw: '100' }],
    }));
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [{ model_id: '4', battery_capacity_kwh: 60, rated_range_km: 400 }],
      })
      .mockResolvedValueOnce({ rows: [{ items, total: 490, tariff_clock: {} }] });
    const c = { query } as unknown as PoolClient;
    const result = await searchStations(
      c,
      '1',
      '1',
      { sort: 'smart', latitude: 10, longitude: 106, page: 2, pageSize: 3, socPercent },
      600000,
      900000,
      undefined,
      true,
    );

    expect(query).toHaveBeenCalledTimes(2);
    const params = query.mock.calls[1]![1];
    expect(params.slice(8, 11)).toEqual(['distance', 6, 0]);
    expect(result).toMatchObject({ page: 2, pageSize: 3, total: 490 });
    expect(result.items.map((site) => site.site_id)).toEqual(ids);
    expect(driverTariffPreviews).toHaveBeenCalledWith(c, ids, {});
    if (socPercent === undefined) expect(readTimeLeftBatch).not.toHaveBeenCalled();
    else expect(readTimeLeftBatch).toHaveBeenCalledWith(c, ids, 600000);
  },
);
