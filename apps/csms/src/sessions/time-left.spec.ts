import { estimateTimeLeft, recentPower, type EstimateInput } from './time-left.js';
const now = new Date('2026-11-29T08:00:00Z');
const base: EstimateInput = {
  now,
  online: true,
  fresh: true,
  connectorStatus: 'Charging',
  status: 'active',
  startedAt: new Date(now.getTime() - 600000),
  stopped: false,
  mode: 'timed',
  limit: 30,
  consumedWh: null,
  powerW: null,
  historyMinutes: [],
};
describe('charging-end estimate', () => {
  it('uses CSMS elapsed time and rounds outward', () => {
    expect(estimateTimeLeft({ ...base, limit: 32 })).toMatchObject({
      kind: 'limit',
      min_minutes: 20,
      max_minutes: 25,
      quality: 'uncalibrated',
      sample_count: 0,
    });
  });
  it.each([
    ['online', false, 'charge_point_offline'],
    ['fresh', false, 'stale_status'],
    ['status', 'paused', 'paused'],
    ['connectorStatus', 'Finishing', 'finishing'],
    ['stopped', true, 'session_ended'],
  ])('suppresses unsafe state %s', (key, value, reason) => {
    expect(estimateTimeLeft({ ...base, [key as string]: value })).toMatchObject({
      kind: 'unknown',
      reason,
      min_minutes: null,
      max_minutes: null,
    });
  });
  it('uses remaining Wh and power', () => {
    expect(
      estimateTimeLeft({
        ...base,
        mode: 'energy_kwh',
        limit: 22000,
        consumedWh: 2000,
        powerW: 60000,
      }),
    ).toMatchObject({ kind: 'limit', min_minutes: 20, max_minutes: 20 });
  });
  it('does not hide zero power with history', () => {
    expect(
      estimateTimeLeft({ ...base, mode: 'energy_kwh', powerW: 0, historyMinutes: [30, 40, 50] }),
    ).toMatchObject({ kind: 'unknown', reason: 'zero_power' });
  });
  it('uses median residuals of survivors', () => {
    expect(
      estimateTimeLeft({ ...base, mode: 'full', historyMinutes: [5, 20, 30, 40] }),
    ).toMatchObject({
      kind: 'history',
      min_minutes: 10,
      max_minutes: 30,
      sample_count: 3,
      estimate_minutes: 20,
    });
  });
  it('reports missing curves/history', () => {
    expect(estimateTimeLeft({ ...base, mode: 'full', historyMinutes: [20, 30] })).toMatchObject({
      kind: 'unknown',
      reason: 'insufficient_history',
      fallback_reasons: ['soc_evidence_unavailable'],
    });
  });
  it('does not promise availability', () => {
    expect(estimateTimeLeft({ ...base, limit: 5 })).toMatchObject({
      kind: 'limit',
      min_minutes: 0,
      max_minutes: 0,
      target: 'charging_end',
      connector_available: false,
    });
  });
});
describe('recent power', () => {
  const sample = (
    minutes: number,
    value: number,
    unit = 'W',
    measurand = 'Power.Active.Import',
  ) => ({
    receivedAt: new Date(now.getTime() - minutes * 60000),
    cpAt: new Date(now.getTime() - minutes * 60000),
    value,
    unit,
    measurand,
  });
  it('weights irregular samples and converts kW', () => {
    expect(
      recentPower(
        [sample(5, 60, 'kW'), sample(3, 60, 'kW'), sample(1, 30, 'kW'), sample(0, 30, 'kW')],
        now,
      ),
    ).toBe(54000);
  });
  it('rejects stale sparse invalid and inverted samples', () => {
    expect(recentPower([sample(5, 60000), sample(3, 60000)], now)).toBeNull();
    expect(recentPower([sample(0, 60000)], now)).toBeNull();
    expect(recentPower([sample(5, 60, 'A'), sample(0, 60, 'A')], now)).toBeNull();
    expect(recentPower([sample(0, 60000), sample(5, 60000)], now)).toBeNull();
  });
  it('derives cumulative power but rejects resets', () => {
    const e = (m: number, v: number) => sample(m, v, 'Wh', 'Energy.Active.Import.Register');
    expect(recentPower([e(5, 10000), e(3, 12000), e(1, 14000), e(0, 15000)], now)).toBe(60000);
    expect(recentPower([e(5, 10000), e(2, 5000), e(0, 15000)], now)).toBeNull();
  });
});

it('keeps timed deadline estimates at zero power', () => {
  expect(estimateTimeLeft({ ...base, powerW: 0 })).toMatchObject({
    kind: 'limit',
    min_minutes: 20,
    max_minutes: 20,
  });
});
it('supports a live multi-sample frame with one receipt timestamp', () => {
  const samples = [5, 3, 1, 0].map((m) => ({
    receivedAt: now,
    cpAt: new Date(now.getTime() - m * 60000),
    value: 60,
    unit: 'kW',
    measurand: 'Power.Active.Import',
  }));
  expect(recentPower(samples, now)).toBe(60000);
});
it('rejects unsupported five-minute gaps between samples', () => {
  expect(
    recentPower(
      [5, 0].map((m) => ({
        receivedAt: new Date(now.getTime() - m * 60000),
        cpAt: new Date(now.getTime() - m * 60000),
        value: 60,
        unit: 'kW',
        measurand: 'Power.Active.Import',
      })),
      now,
    ),
  ).toBeNull();
});

import { budgetMinutes } from './time-left.js';
it('integrates canonical tariff boundaries instead of a flat rate', () => {
  const windows = [
    { id: '1', price: '3000', starts: now, ends: new Date(now.getTime() + 600000) },
    {
      id: '2',
      price: '6000',
      starts: new Date(now.getTime() + 600000),
      ends: new Date(now.getTime() + 3600000),
    },
  ];
  expect(budgetMinutes(60000, 60000, now, windows)).toBe(15);
  expect(budgetMinutes(60000, 60000, now, [windows[1]!])).toBeNull();
  expect(budgetMinutes(60000, 0, now, windows)).toBeNull();
});

it('uses an explicitly uncalibrated generic DC milestone with observed SoC', () => {
  expect(
    estimateTimeLeft({
      ...base,
      mode: 'full',
      soc: 40,
      capacityWh: 60000,
      powerW: 60000,
      socFresh: true,
      capabilityW: 60000,
    }),
  ).toMatchObject({
    kind: 'soc_curve',
    target: 'bulk_soc',
    target_soc: 80,
    min_minutes: 20,
    max_minutes: 25,
    quality: 'uncalibrated',
  });
  expect(
    estimateTimeLeft({
      ...base,
      mode: 'full',
      soc: 40,
      capacityWh: 60000,
      powerW: 60000,
      socFresh: false,
      capabilityW: 60000,
    }),
  ).toMatchObject({ kind: 'unknown' });
});

it('does not project through overlapping tariffs', () => {
  const end = new Date(now.getTime() + 3600000);
  expect(
    budgetMinutes(1000, 60000, now, [
      { id: '1', price: '3000', starts: now, ends: end },
      { id: '2', price: '6000', starts: now, ends: end },
    ]),
  ).toBeNull();
});
