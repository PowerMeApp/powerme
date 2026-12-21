import { buildEnergySeries, MAX_POINTS, thin, type MeterRow } from './session-energy-series.js';

const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 2, 0, s));
const row = (s: number, over: Partial<MeterRow> = {}): MeterRow => ({
  cp_timestamp: at(s),
  measurand: 'Energy.Active.Import.Register',
  value: 1000,
  unit: 'Wh',
  replayed: false,
  ...over,
});

describe('buildEnergySeries', () => {
  it('đổi Wh / kWh / thiếu unit về kWh so với công tơ đầu phiên, W về kW', () => {
    const r = buildEnergySeries(
      [
        row(0),
        row(10, { value: '3.5', unit: 'kWh', replayed: true }),
        row(20, { value: 4000, unit: null }),
        row(20, { measurand: 'Power.Active.Import', value: 20_000, unit: 'W' }),
        row(30, { measurand: 'Power.Active.Import', value: 7.2, unit: 'kW' }),
      ],
      1000,
    );
    expect(r.energy.map((p) => p.kwh)).toEqual([0, 2.5, 3]);
    expect(r.power.map((p) => p.kw)).toEqual([20, 7.2]);
    expect(r).toMatchObject({ energy_total: 3, power_total: 2, replayed_total: 1 });
  });

  it('công tơ nhỏ hơn lúc bắt đầu → 0, không âm', () => {
    expect(buildEnergySeries([row(0, { value: 10 })], 1000).energy[0]!.kwh).toBe(0);
  });

  it('phiên dài: lấy mẫu thưa nhưng giữ điểm đầu, điểm cuối và tổng thật', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => row(i * 10, { value: 1000 + i }));
    const r = buildEnergySeries(rows, 1000);
    expect(r.energy).toHaveLength(MAX_POINTS);
    expect(r.energy_total).toBe(5000);
    expect(r.energy[0]!.at).toEqual(rows[0]!.cp_timestamp);
    expect(r.energy.at(-1)!.at).toEqual(rows.at(-1)!.cp_timestamp);
    expect(new Set(r.energy.map((p) => p.at.getTime())).size).toBe(MAX_POINTS);
  });
});

it('thin giữ nguyên khi không vượt giới hạn', () => {
  expect(thin([1, 2, 3], 3)).toEqual([1, 2, 3]);
  expect(thin([1, 2, 3, 4, 5], 3)).toEqual([1, 3, 5]);
});
