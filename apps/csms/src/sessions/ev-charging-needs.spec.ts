import { evFit, parseEvChargingNeeds } from './ev-charging-needs.js';

const data = (over: Record<string, unknown> = {}, top: Record<string, unknown> = {}) =>
  JSON.stringify({
    connectorId: 2,
    transactionId: 41,
    chargingNeeds: {
      requestedEnergyTransfer: 'DC',
      dcChargingParameters: { evMaxVoltage: 820, evMaxCurrent: 250, ...over },
    },
    ...top,
  });

describe('QA-18 parseEvChargingNeeds', () => {
  it('chỉ có hai trường bắt buộc → các trường tuỳ chọn null', () => {
    expect(parseEvChargingNeeds(data())).toEqual({
      connectorId: 2,
      transactionId: 41,
      cpTimestamp: null,
      evMaxVoltageV: 820,
      evMaxCurrentA: 250,
      evMaxPowerW: null,
      evEnergyCapacityWh: null,
      energyAmountWh: null,
      stateOfCharge: null,
      fullSoc: null,
      bulkSoc: null,
    });
  });
  it('sai dạng → null', () => {
    for (const bad of [
      undefined,
      42,
      '{',
      'x'.repeat(3000),
      data({}, { connectorId: 0 }),
      data({}, { transactionId: '41' }),
      data({}, { timestamp: 'hôm qua' }),
      data({}, { chargingNeeds: { requestedEnergyTransfer: 'AC_three_phase' } }),
      data({ evMaxVoltage: 2000 }),
      data({ evMaxCurrent: -1 }),
      data({ stateOfCharge: 101 }),
      data({ bulkSoC: 'tám mươi' }),
    ])
      expect(parseEvChargingNeeds(bad)).toBeNull();
  });
});

describe('QA-18 evFit', () => {
  const ev = {
    evMaxVoltageV: 450,
    evMaxCurrentA: 300,
    evMaxPowerW: 150000,
    evEnergyCapacityWh: 75000,
    fullSoc: 100,
    bulkSoc: 80,
  };
  const yj120 = { gunKw: 120, minVoltageV: 200, maxVoltageV: 1000, maxCurrentA: 200 };

  it('YJ-EU 120 kW, dòng 200 A: 450 V × 200 A = 90 kW → trụ giới hạn', () => {
    expect(evFit(ev, yj120, 30)).toEqual({
      voltage_ok: true,
      effective_kw: 90,
      limited_by: 'charger',
      est_minutes_to_bulk: 25, // 50 % × 75 kWh / 90 kW = 25 phút
      est_minutes_to_full: 35,
    });
  });
  it('xe nhỏ 50 kW ở trụ 120 kW → xe giới hạn', () => {
    const fit = evFit({ ...ev, evMaxPowerW: 50000 }, yj120, 79);
    expect(fit.effective_kw).toBe(50);
    expect(fit.limited_by).toBe('vehicle');
    expect(fit.est_minutes_to_bulk).toBe(1); // 1 % × 75 kWh / 50 kW = 0,9 phút → 1
  });
  it('xe điện áp tối đa dưới dải của trụ → không sạc được', () => {
    expect(evFit({ ...ev, evMaxVoltageV: 180 }, yj120, 30)).toMatchObject({
      voltage_ok: false,
      effective_kw: 0,
      limited_by: 'charger',
      est_minutes_to_bulk: null,
    });
  });
  it('trụ ngoài danh mục (không biết dải điện áp / dòng) → chỉ so công suất súng', () => {
    const fit = evFit(
      ev,
      { gunKw: 60, minVoltageV: null, maxVoltageV: null, maxCurrentA: null },
      null,
    );
    expect(fit).toEqual({
      voltage_ok: null,
      effective_kw: 60,
      limited_by: 'charger',
      est_minutes_to_bulk: null,
      est_minutes_to_full: null,
    });
  });
  it('đã quá mốc → 0 phút; thiếu dung lượng → null', () => {
    expect(evFit(ev, yj120, 85).est_minutes_to_bulk).toBe(0);
    expect(evFit({ ...ev, evEnergyCapacityWh: null }, yj120, 30).est_minutes_to_full).toBeNull();
  });
});
