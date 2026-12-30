/**
 * T257 Pricing Lab pure helpers: weekday coverage (same rule as the CSMS), draft form schema,
 * band keys, 100 km cost, the competitor filter and position, the simulation request.
 */
import type { CompetitorPrice } from '@powerme/shared';
import {
  aboveText,
  competitorLabel,
  competitorPosition,
  competitorRefs,
  cost100km,
  evnPreset,
  inputKey,
  kwhPer100km,
  median,
  periodsKey,
  petrolCost100km,
  positionText,
  simInputProblem,
  simRequest,
  toApiPeriods,
  weekdayIssues,
  type LabPeriodForm,
  type LabSimInput,
} from '../src/features/pricing-lab/model';
import { labDraftSchema } from '../src/features/pricing-lab/schema';
import { COMPETITORS_0062 } from './competitorFixture';

const priced = (rows: LabPeriodForm[], prices = ['4000', '5500', '7000', '5500', '5500']) =>
  rows.map((r, i) => ({ ...r, price_per_kwh_vnd: prices[i] ?? '5500' }));
const SIM: LabSimInput = {
  siteIds: [],
  from: '2026-12-01',
  to: '2026-12-30',
  voltage: 'low',
  efficiency: '95',
  vat: '',
};

describe('weekday coverage', () => {
  it('the EVN preset covers every day', () => {
    expect(weekdayIssues(evnPreset())).toEqual([]);
  });

  it('a gap on Sunday only is reported on the row after it, naming Sunday', () => {
    const rows = evnPreset().filter((r) => !(r.days.length === 1 && r.days[0] === 7));
    expect(weekdayIssues(rows)).toEqual([
      { index: 3, field: 'time_start', message: 'Chủ nhật: Hở giờ: khung trước kết thúc 17:30' },
    ]);
  });

  it('an overlap on Saturday only names Saturday', () => {
    const rows: LabPeriodForm[] = [
      ...evnPreset(),
      { band: 'peak', time_start: '17:00', time_end: '18:00', price_per_kwh_vnd: '', days: [6] },
    ];
    expect(weekdayIssues(rows)).toEqual([
      { index: 5, field: 'time_start', message: 'Thứ Bảy: Chồng lên khung trước (kết thúc 17:30)' },
    ]);
  });

  it('a day with no band at all', () => {
    const rows = evnPreset().map((r) => ({ ...r, days: r.days.filter((d) => d !== 7) }));
    const issues = weekdayIssues(rows.filter((r) => r.days.length));
    expect(issues).toEqual([
      { index: null, field: null, message: 'Chủ nhật: Chưa có khung giờ nào' },
    ]);
  });

  it('the same problem on every day carries no day name', () => {
    const rows: LabPeriodForm[] = [
      {
        band: 'normal',
        time_start: '00:00',
        time_end: '20:00',
        price_per_kwh_vnd: '1',
        days: [1, 2, 3, 4, 5, 6, 7],
      },
    ];
    expect(weekdayIssues(rows)).toEqual([
      { index: 0, field: 'time_end', message: 'Khung cuối cùng phải kết thúc lúc 24:00' },
    ]);
  });
});

describe('draft schema', () => {
  it('accepts the EVN preset with prices', () => {
    expect(
      labDraftSchema.safeParse({ effective_from: '2027-01-05', periods: priced(evnPreset()) })
        .success,
    ).toBe(true);
  });

  it('a band with no weekday, a price over 100.000, a coverage problem on its row', () => {
    const rows = priced(evnPreset());
    rows[0] = { ...rows[0]!, price_per_kwh_vnd: '100001' };
    rows[4] = { ...rows[4]!, days: [] };
    const r = labDraftSchema.safeParse({ effective_from: '2027-01-05', periods: rows });
    expect(r.success).toBe(false);
    const issues = r.error!.issues.map((i) => [i.path.join('.'), i.message]);
    expect(issues).toContainEqual([
      'periods.0.price_per_kwh_vnd',
      'Giá là số nguyên từ 0 đến 100.000 ₫',
    ]);
    expect(issues).toContainEqual(['periods.4.days', 'Chọn ít nhất một thứ']);
  });

  it('coverage problems go on the row, weekday named', () => {
    const rows = priced(evnPreset()).filter((r) => !(r.days.length === 1 && r.days[0] === 7));
    const r = labDraftSchema.safeParse({ effective_from: '2027-01-05', periods: rows });
    expect(r.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['periods.3.time_start', 'Chủ nhật: Hở giờ: khung trước kết thúc 17:30'],
    ]);
  });
});

describe('band keys and API bands', () => {
  it('every day is left out; rows sorted by start then weekdays', () => {
    const api = toApiPeriods(priced(evnPreset()).reverse());
    expect(api.map((p) => [p.time_start, p.days])).toEqual([
      ['00:00', undefined],
      ['06:00', undefined],
      ['17:30', [1, 2, 3, 4, 5, 6]],
      ['17:30', [7]],
      ['22:30', undefined],
    ]);
    expect(api[2]!.price_per_kwh_vnd).toBe(7000);
  });

  it('the key ignores row order and how "every day" is written', () => {
    const a = toApiPeriods(priced(evnPreset()));
    const b = a.map((p) => ({ ...p, days: p.days ?? [7, 6, 5, 4, 3, 2, 1] })).reverse();
    expect(periodsKey(b)).toBe(periodsKey(a));
    expect(periodsKey(a.map((p, i) => (i === 0 ? { ...p, price_per_kwh_vnd: 4001 } : p)))).not.toBe(
      periodsKey(a),
    );
  });
});

describe('simulation request', () => {
  it('VAT left out when empty, site ids as numbers, key changes with any input', () => {
    const req = simRequest(priced(evnPreset()), { ...SIM, siteIds: ['12', '3'] });
    expect(req.site_ids).toEqual([3, 12]);
    expect(req.assumptions).toEqual({ voltage: 'low', efficiency_percent: 95 });
    expect(simRequest(priced(evnPreset()), { ...SIM, vat: '8' }).assumptions?.vat_percent).toBe(8);
    expect('site_ids' in simRequest(priced(evnPreset()), SIM)).toBe(false);
    expect(inputKey(req)).not.toBe(inputKey(simRequest(priced(evnPreset()), SIM)));
  });

  it('input problems: range, 90 days, efficiency', () => {
    expect(simInputProblem(SIM)).toBeNull();
    expect(simInputProblem({ ...SIM, from: '2026-10-01', to: '2026-12-30' })).toBe(
      'Tối đa 90 ngày mỗi lần',
    );
    expect(simInputProblem({ ...SIM, from: '2026-10-02', to: '2026-12-30' })).toBeNull();
    expect(simInputProblem({ ...SIM, from: '2026-12-31' })).toBe(
      'Ngày kết thúc phải từ ngày bắt đầu trở đi',
    );
    expect(simInputProblem({ ...SIM, efficiency: '40' })).toBe(
      'Hiệu suất là số nguyên từ 50 đến 100',
    );
  });
});

describe('100 km', () => {
  it('battery ÷ range × 100; missing specs give null', () => {
    expect(kwhPer100km({ battery_capacity_kwh: 60, rated_range_km: 400 })).toBe(15);
    expect(kwhPer100km({ battery_capacity_kwh: null, rated_range_km: 400 })).toBeNull();
    expect(kwhPer100km({ battery_capacity_kwh: 60, rated_range_km: null })).toBeNull();
    expect(cost100km(15, 5000)).toBe(75_000);
    expect(cost100km(15, null)).toBeNull();
    expect(cost100km(null, 5000)).toBeNull();
    expect(petrolCost100km(20_000, 7)).toBe(140_000);
    expect(petrolCost100km(null, 7)).toBeNull();
  });
});

describe('competitors', () => {
  it('the filter keeps the 4 lines of migration 0062; median 7.150', () => {
    const refs = competitorRefs(COMPETITORS_0062);
    expect(refs.map((r) => [r.operator, r.price_vnd])).toEqual([
      ['V-Green', 3858],
      ['Charge+', 8000],
      ['Charge+', 6400],
      ['EBOOST', 7900],
    ]);
    expect(median(refs.map((r) => r.price_vnd))).toBe(7150);
  });

  it('position: % from the median, how many it is above, VAT unknown', () => {
    const refs = competitorRefs(COMPETITORS_0062);
    const p = competitorPosition(7000, refs)!;
    expect(p).toEqual({ median: 7150, diffPercent: -2.1, above: 2, total: 4, vatUnknown: true });
    expect(positionText(p)).toBe('Thấp hơn 2,1% so với trung vị');
    expect(positionText(competitorPosition(7150, refs)!)).toBe('Bằng trung vị');
    expect(competitorPosition(null, refs)).toBeNull();
  });

  it('one line, an even count, no line', () => {
    const one = competitorRefs(COMPETITORS_0062).slice(0, 1);
    expect(competitorPosition(5000, one)).toMatchObject({ median: 3858, above: 1, total: 1 });
    const two = competitorRefs(COMPETITORS_0062).slice(0, 2);
    expect(competitorPosition(5000, two)).toMatchObject({ median: 5929, above: 1, total: 2 });
    expect(competitorPosition(5000, [])).toBeNull();
  });

  it('stale, low-confidence, packages, other units and countries are left out', () => {
    const base = competitorRefs(COMPETITORS_0062)[0]!;
    const variants: CompetitorPrice[] = [
      { ...base, id: 90, stale: true },
      { ...base, id: 91, usable_as_default: false },
      { ...base, id: 92, tier: 'package 100 kWh' },
      { ...base, id: 93, unit: 'per_minute' },
      { ...base, id: 94, country: 'DE' },
      { ...base, id: 95, item: 'idle' },
    ];
    expect(competitorRefs(variants)).toEqual([]);
  });
});

describe('competitor words', () => {
  it('fixed English words and minute bands in Vietnamese; anything else as stored', () => {
    expect(competitorLabel('all day')).toBe('Cả ngày');
    expect(competitorLabel('not stated')).toBe('Không rõ');
    expect(competitorLabel('standard')).toBe('Tiêu chuẩn');
    expect(competitorLabel('off-peak')).toBe('Thấp điểm');
    expect(competitorLabel('minute 11-60')).toBe('Phút 11–60');
    expect(competitorLabel('minute 121+')).toBe('Từ phút 121');
    expect(competitorLabel('22:00-09:00')).toBe('22:00-09:00');
    expect(competitorLabel('package 100 kWh')).toBe('package 100 kWh');
    expect(competitorLabel('Motion plan')).toBe('Motion plan');
  });

  it('"cao hơn x trong n giá tham chiếu"', () => {
    const p = competitorPosition(5500, competitorRefs(COMPETITORS_0062))!;
    expect(aboveText(p)).toBe('cao hơn 1 trong 4 giá tham chiếu');
  });
});
