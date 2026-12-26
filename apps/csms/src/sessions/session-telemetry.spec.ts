import {
  buildTelemetrySeries,
  frameQuery,
  maskFrame,
  powerLimitReason,
  toLineUnit,
  type SeriesRow,
} from './session-telemetry.js';

const at = (s: number) => new Date(Date.UTC(2026, 11, 24, 3, 0, s));
const row = (
  s: number,
  measurand: string,
  value: number,
  unit: string | null,
  frame = String(s),
): SeriesRow => ({
  cp_timestamp: at(s),
  received_at: at(s),
  measurand,
  value,
  unit,
  replayed: false,
  message_log_id: frame,
});

describe('T252 toLineUnit', () => {
  it.each([
    ['Energy.Active.Import.Register', 3000, 'Wh', 2],
    ['Energy.Active.Import.Register', 3, 'kWh', 2],
    ['Energy.Active.Import.Register', 500, null, 0], // below the meter start: 0, not negative
    ['Power.Active.Import', 45000, 'W', 45],
    ['Power.Offered', 60, 'kW', 60],
    ['Current.Import', 100, 'A', 100],
    ['Voltage', 400, 'V', 400],
    ['SoC', 81, 'Percent', 81],
    ['Temperature', 212, 'Fahrenheit', 100],
    ['Temperature', 300.15, 'K', 27],
  ])('%s %s %s → %s', (measurand, value, unit, expected) => {
    expect(toLineUnit(row(0, measurand, value, unit), 1000)).toBeCloseTo(expected);
  });

  it('leaves out a unit the line cannot show and unknown measurands', () => {
    expect(toLineUnit(row(0, 'Power.Active.Import', 5, 'kvar'), 0)).toBeNull();
    expect(toLineUnit(row(0, 'Frequency', 50, null), 0)).toBeNull();
  });
});

describe('T252 powerLimitReason (BR-P76, same order as the socket)', () => {
  const snap = (o: object) => ({ at: at(0), received_at: at(0), frame_id: '1', ...o });
  const never = () => false;
  it('battery nearly full: SoC ≥ 80 % and power < 70 % of offered', () => {
    expect(powerLimitReason(snap({ kw: 20, offered_kw: 60, soc: 80 }), undefined, never)).toBe(
      'battery_nearly_full',
    );
    expect(powerLimitReason(snap({ kw: 50, offered_kw: 60, soc: 90 }), undefined, never)).toBe(
      null,
    );
  });
  it('offered dropped: hot station limits, otherwise another session shares', () => {
    const before = snap({ kw: 50, offered_kw: 60 });
    expect(powerLimitReason(snap({ kw: 30, offered_kw: 30, temp: 55 }), before, never)).toBe(
      'station_limiting_power',
    );
    expect(powerLimitReason(snap({ kw: 30, offered_kw: 30, temp: 40 }), before, () => true)).toBe(
      'station_sharing_power',
    );
    expect(powerLimitReason(snap({ kw: 30, offered_kw: 30 }), before, never)).toBeNull();
    // No drop, no reason; no power sample, no reason.
    expect(powerLimitReason(snap({ kw: 30, offered_kw: 60, temp: 70 }), before, never)).toBeNull();
    expect(powerLimitReason(snap({ offered_kw: 10, temp: 70 }), before, never)).toBeNull();
  });
});

describe('T252 buildTelemetrySeries', () => {
  it('one line per measurand sent; reasons only where they change; another session shares', () => {
    const rows = [
      row(0, 'Power.Active.Import', 50, 'kW'),
      row(0, 'Power.Offered', 60, 'kW'),
      row(10, 'Power.Active.Import', 30, 'kW'),
      row(10, 'Power.Offered', 30, 'kW'),
      row(20, 'Power.Active.Import', 20, 'kW'),
      row(20, 'Power.Offered', 20, 'kW'),
      row(30, 'Power.Active.Import', 20, 'kW'),
      row(30, 'Power.Offered', 20, 'kW'),
      { ...row(40, 'Power.Active.Import', 1, 'kW'), replayed: true },
    ];
    const out = buildTelemetrySeries(rows, 0, [{ from: at(5), to: at(25) }]);
    expect(out.lines.map((l) => [l.measurand, l.total])).toEqual([
      ['Power.Active.Import', 5],
      ['Power.Offered', 4],
    ]);
    expect(out.replayed_total).toBe(1);
    expect(out.reasons.map((r) => [r.frame_id, r.reason])).toEqual([
      ['10', 'station_sharing_power'],
      ['30', null],
    ]);
    expect(out.current_reason).toBeNull();
  });
});

describe('T252 maskFrame and frameQuery', () => {
  it('masks every idTag and parentIdTag, at any depth, without changing the rest', () => {
    const raw = [
      2,
      'u',
      'SendLocalList',
      {
        listVersion: 3,
        localAuthorizationList: [{ idTag: 'ABCDEF123', idTagInfo: { parentIdTag: 'PARENT99' } }],
      },
    ];
    expect(maskFrame(raw)).toEqual([
      2,
      'u',
      'SendLocalList',
      {
        listVersion: 3,
        localAuthorizationList: [{ idTag: '***F123', idTagInfo: { parentIdTag: '***NT99' } }],
      },
    ]);
  });
  it('reads action and paging; anything else → 400', () => {
    expect(frameQuery(new URLSearchParams('action=MeterValues&page=2'))).toEqual({
      action: 'MeterValues',
      page: 2,
      page_size: 50,
    });
    for (const bad of ['page=0', 'page_size=201', 'action=', 'sort=id', 'page=1&page=2'])
      expect(() => frameQuery(new URLSearchParams(bad))).toThrow();
  });
});
