/**
 * Unit test chấm điểm và tổng hợp RQ2 (T142). Chạy cùng `npm test -w @powerme/csms`.
 */
import { isUnavailable, stats, summarize, verdicts } from './analyze.mjs';
import {
  chargeMin,
  driveFrom,
  haversineKm,
  nearestUsable,
  outcome,
  scoreRequest,
  straightDriveMin,
  verdict,
} from './score.mjs';

// Ba trạm trên một đường kinh tuyến, cách nhau ~1,11 km.
const stations = [
  { latitude: 10.86, longitude: 106.78, power_kw: 120 },
  { latitude: 10.87, longitude: 106.78, power_kw: 60 },
  { latitude: 10.88, longitude: 106.78, power_kw: 120 },
];
const origin = { latitude: 10.86, longitude: 106.78 };
const free = { state: 'available', true_wait_min: 0 };

describe('công thức', () => {
  it('lái xe đường thẳng BR-P41: km × 1,3 ở 30 km/h', () => {
    const km = haversineKm(stations[0], stations[1]);
    expect(km).toBeCloseTo(1.112, 2);
    expect(straightDriveMin(stations[0], stations[1])).toBeCloseTo(km * 1.3 * 2, 6);
  });

  it('sạc tới 80 % bị giới hạn bởi công suất xe 100 kW', () => {
    expect(chargeMin(20, 60)).toBeCloseTo(((60 * 0.6) / 60) * 60, 6); // 36 phút
    expect(chargeMin(20, 120)).toBeCloseTo(((60 * 0.6) / 100) * 60, 6); // 21,6 phút
  });
});

describe('outcome', () => {
  it('trạm đang sạc: lái + chờ thật + sạc', () => {
    const load = [{ state: 'in_use', true_wait_min: 25 }, free, free];
    const r = outcome({ stations, load, index: 0, socPercent: 20, driveMin: 0 });
    expect(r).toMatchObject({ start_min: 25, detour: false, final_index: 0 });
    expect(r.target_min).toBeCloseTo(25 + 21.6, 2);
  });

  it('trạm cũ mà hỏng: đi vòng một lần sang trạm dùng được gần nhất, cộng chờ ở đó (Q12)', () => {
    const load = [
      { state: 'stale_broken', true_wait_min: null },
      { state: 'in_use', true_wait_min: 10 },
      free,
    ];
    const r = outcome({ stations, load, index: 0, socPercent: 20, driveMin: 3 });
    expect(r.detour).toBe(true);
    expect(r.final_index).toBe(1);
    expect(r.start_min).toBeCloseTo(3 + straightDriveMin(stations[0], stations[1]) + 10, 2);
    expect(r.target_min).toBeCloseTo(r.start_min + 36, 1); // trạm 1 chỉ 60 kW
  });

  it('nearestUsable bỏ qua trạm sự cố và chính trạm xuất phát', () => {
    const load = [free, { state: 'faulted', true_wait_min: null }, free];
    expect(nearestUsable(stations, load, 0)).toBe(2);
  });
});

describe('scoreRequest', () => {
  const keyOf = (a, b) => `${a.latitude},${a.longitude}|${b.latitude},${b.longitude}`;

  it('lái xe của cả hai bên theo tuyến đã ghi; delta = baseline − smart', () => {
    const load = [{ state: 'in_use', true_wait_min: 40 }, free, free];
    const routeMin = new Map([
      [keyOf(origin, stations[0]), 1],
      [keyOf(origin, stations[2]), 5],
    ]);
    const drive = driveFrom({ origin, stations, routeMin, keyOf });
    const r = scoreRequest({
      stations,
      load,
      socPercent: 20,
      smartIndex: 2,
      baselineIndex: 0,
      drive,
    });
    expect(r.baseline).toMatchObject({ start_min: 41, drive_min: 1, drive_source: 'road' });
    expect(r.smart).toMatchObject({ start_min: 5, drive_min: 5, drive_source: 'road' });
    expect(r.delta_start_min).toBeCloseTo(36, 2);
  });

  it('thiếu tuyến thì dùng đường thẳng BR-P41 và đánh dấu straight', () => {
    const load = [free, free, free];
    const drive = driveFrom({ origin, stations, routeMin: new Map(), keyOf });
    const r = scoreRequest({
      stations,
      load,
      socPercent: 20,
      smartIndex: 2,
      baselineIndex: 0,
      drive,
    });
    expect(r.smart.drive_source).toBe('straight');
    expect(r.smart.drive_min).toBeCloseTo(straightDriveMin(origin, stations[2]), 2);
  });

  it('smart unavailable (smartIndex null): chỉ chấm baseline, delta null', () => {
    const drive = driveFrom({ origin, stations, routeMin: new Map(), keyOf });
    const r = scoreRequest({
      stations,
      load: [free, free, free],
      socPercent: 20,
      smartIndex: null,
      baselineIndex: 0,
      drive,
    });
    expect(r.smart).toBeNull();
    expect(r.baseline.start_min).toBe(0);
    expect([r.delta_start_min, r.delta_target_min]).toEqual([null, null]);
  });

  it('thắng / hoà / thua theo ±1 phút (Q11)', () => {
    expect([verdict(1.5), verdict(1), verdict(-0.5), verdict(-2), verdict(null)]).toEqual([
      'win',
      'tie',
      'tie',
      'loss',
      null,
    ]);
  });
});

describe('analyze', () => {
  it('stats: trung bình, trung vị, p90 (nearest-rank)', () => {
    expect(stats([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null])).toEqual({
      n: 10,
      mean: 5.5,
      median: 5.5,
      p90: 9,
    });
    expect(stats([])).toEqual({ n: 0, mean: null, median: null, p90: null });
  });

  it('verdicts kèm Wilson 95 %', () => {
    const v = verdicts([5, 5, 0, -5]);
    expect(v).toMatchObject({ n: 4, win: 2, tie: 1, loss: 1, win_rate: 0.5 });
    expect(v.win_lo).toBeLessThan(0.5);
    expect(v.win_hi).toBeGreaterThan(0.5);
  });

  it('summarize: tách unavailable, đếm đường thẳng, gộp và tách theo seed', () => {
    const row = (seed, k, delta, unavailable = false) => ({
      phase: 'request',
      scenario: 'quiet',
      seed,
      k,
      ranking_source: unavailable ? 'unavailable' : 'vietmap_route',
      unavailable,
      route_calls: 0,
      straight_fallbacks: k === 0 ? 1 : 0,
      smart: unavailable ? null : { site_id: '1', start_min: 10, target_min: 30, detour: false },
      baseline: { site_id: '2', start_min: 10 + delta, target_min: 30 + delta, detour: false },
      delta_start_min: unavailable ? null : delta,
      delta_target_min: unavailable ? null : delta,
    });
    const s = summarize([row(1, 0, 5), row(1, 1, 0, true), row(2, 0, -3), row(2, 1, 0)]).quiet;
    expect(s).toMatchObject({
      requests: 4,
      seeds: [1, 2],
      unavailable: 1,
      unavailable_rate: 0.25,
      straight_fallbacks: 2,
    });
    expect(s.all.target_min.verdicts).toMatchObject({ n: 3, win: 1, tie: 1, loss: 1 });
    expect(s.by_seed[1]).toMatchObject({ requests: 2, unavailable: 1 });
    expect(s.by_seed[2].all.target_min.verdicts).toMatchObject({ n: 2, tie: 1, loss: 1 });
  });

  it('request thiếu tuyến (kể cả một phần) tính là unavailable, vẫn nằm trong n', () => {
    expect(isUnavailable({ unavailable: true })).toBe(true);
    expect(isUnavailable({ unavailable: false, route_coverage: { partial: true } })).toBe(true);
    expect(isUnavailable({ unavailable: false, replay_misses: 2 })).toBe(true);
    expect(
      isUnavailable({ unavailable: false, route_coverage: { partial: false }, replay_misses: 0 }),
    ).toBe(false);
    const row = (k, extra) => ({
      phase: 'request',
      scenario: 'faulty',
      seed: 1,
      k,
      unavailable: false,
      smart: { site_id: '1', start_min: 10, target_min: 30, detour: false },
      baseline: { site_id: '2', start_min: 15, target_min: 35, detour: true },
      delta_start_min: 5,
      delta_target_min: 5,
      ...extra,
    });
    const s = summarize([
      row(0),
      row(1, { route_coverage: { partial: true }, replay_misses: 1 }),
    ]).faulty;
    expect(s).toMatchObject({ requests: 2, unavailable: 1, detours: { smart: 0, baseline: 1 } });
    expect(s.all.start_min.verdicts.n).toBe(1);
  });
});
