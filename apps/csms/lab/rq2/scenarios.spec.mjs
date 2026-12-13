/**
 * Unit test kịch bản RQ2 (T142). Chạy cùng `npm test -w @powerme/csms` (jest.config.js).
 */
import {
  BBOX,
  drawLoad,
  drawOrigin,
  drawRequest,
  ORIGIN_COUNT,
  ORIGIN_MIN_STATION_KM,
  ORIGIN_SEED,
  pickOrigins,
  SCENARIOS,
  SOC_RANGE,
} from './scenarios.mjs';
import { haversineKm } from './score.mjs';

const N = 50;
const count = (load, state) => load.filter((x) => x.state === state).length;
// Lưới 50 "trạm" trong vùng.
const stations = Array.from({ length: N }, (_, i) => ({
  latitude: BBOX.latMin + ((i % 10) + 0.5) * ((BBOX.latMax - BBOX.latMin) / 10),
  longitude: BBOX.lngMin + (Math.floor(i / 10) + 0.5) * ((BBOX.lngMax - BBOX.lngMin) / 5),
}));
const origins = pickOrigins(ORIGIN_SEED, stations, ORIGIN_COUNT, 0.15);

describe('pickOrigins', () => {
  it('37 điểm trong vùng, không nằm sát trạm nào, chỉ phụ thuộc seed', () => {
    expect(origins).toHaveLength(ORIGIN_COUNT);
    for (const o of origins) {
      expect(o.latitude).toBeGreaterThanOrEqual(BBOX.latMin);
      expect(o.latitude).toBeLessThanOrEqual(BBOX.latMax);
      expect(o.longitude).toBeGreaterThanOrEqual(BBOX.lngMin);
      expect(o.longitude).toBeLessThanOrEqual(BBOX.lngMax);
      const nearest = Math.min(...stations.map((s) => haversineKm(o, s)));
      expect(nearest).toBeGreaterThanOrEqual(0.15);
      expect(o.nearest_station_km).toBeCloseTo(nearest, 2);
    }
    expect(origins.map((o) => o.index)).toEqual([...Array(ORIGIN_COUNT).keys()]);
    expect(pickOrigins(ORIGIN_SEED, stations, ORIGIN_COUNT, 0.15)).toEqual(origins);
    expect(pickOrigins(ORIGIN_SEED + 1, stations, ORIGIN_COUNT, 0.15)).not.toEqual(origins);
    expect(ORIGIN_MIN_STATION_KM).toBe(0.3);
  });
});

describe('drawOrigin', () => {
  it('lặp lại được theo seed, chỉ rút trong tập điểm đã ghi tuyến, SoC trong khoảng', () => {
    const allowed = new Set(origins.map((o) => o.index));
    for (let p = 0; p < 100; p++) {
      const o = drawOrigin(20261120, p, origins);
      expect(drawOrigin(20261120, p, origins)).toEqual(o);
      expect(allowed.has(o.origin_index)).toBe(true);
      expect(o.latitude).toBe(origins.find((x) => x.index === o.origin_index).latitude);
      expect(o.soc_percent).toBeGreaterThanOrEqual(SOC_RANGE[0]);
      expect(o.soc_percent).toBeLessThanOrEqual(SOC_RANGE[1]);
    }
    const a = Array.from({ length: 20 }, (_, p) => drawOrigin(20261120, p, origins));
    const b = Array.from({ length: 20 }, (_, p) => drawOrigin(20261121, p, origins));
    expect(b).not.toEqual(a);
  });

  it('thiếu danh sách điểm đi thì báo lỗi', () => {
    expect(() => drawOrigin(1, 0, [])).toThrow(/điểm đi/);
  });
});

describe('drawRequest', () => {
  it('hai request liền nhau dùng chung điểm đi nhưng tải khác (Q3, Q2)', () => {
    const a = drawRequest('peak', 1, 6, N, origins);
    const b = drawRequest('peak', 1, 7, N, origins);
    expect(a.pair).toBe(3);
    expect(b.pair).toBe(3);
    expect([b.origin_index, b.soc_percent]).toEqual([a.origin_index, a.soc_percent]);
    expect(b.load).not.toEqual(a.load);
  });

  it('ba kịch bản nhận cùng điểm đi và SoC, tải khác (Q17)', () => {
    const [q, p, f] = ['quiet', 'peak', 'faulty'].map((s) => drawRequest(s, 9, 41, N, origins));
    expect([p.origin_index, p.soc_percent]).toEqual([q.origin_index, q.soc_percent]);
    expect([f.longitude, f.soc_percent]).toEqual([q.longitude, q.soc_percent]);
    expect(p.load).not.toEqual(q.load);
  });

  it('cùng (seed, kịch bản, k) cho cùng tải', () => {
    expect(drawRequest('faulty', 5, 12, N, origins)).toEqual(
      drawRequest('faulty', 5, 12, N, origins),
    );
  });
});

describe('drawLoad', () => {
  it('quiet: không có trạm sự cố / cũ-hỏng, khoảng 80 % rảnh, chờ thật 5–40 phút', () => {
    let available = 0;
    for (let k = 0; k < 200; k++) {
      const load = drawLoad('quiet', 1, k, N);
      expect(
        count(load, 'faulted') + count(load, 'stale_broken') + count(load, 'freeing_soon'),
      ).toBe(0);
      available += count(load, 'available');
      for (const x of load) {
        if (x.state === 'available') expect(x.true_wait_min).toBe(0);
        else {
          expect(x.true_wait_min).toBeGreaterThanOrEqual(5);
          expect(x.true_wait_min).toBeLessThanOrEqual(40);
        }
      }
    }
    expect(available / (200 * N)).toBeCloseTo(SCENARIOS.quiet.share.available, 1);
  });

  it('peak: tỉ lệ rảnh / đang sạc / sắp xong xấp xỉ 25 / 55 / 20 %', () => {
    const totals = { available: 0, in_use: 0, freeing_soon: 0 };
    for (let k = 0; k < 200; k++) {
      const load = drawLoad('peak', 1, k, N);
      for (const s of Object.keys(totals)) totals[s] += count(load, s);
    }
    for (const [s, n] of Object.entries(totals))
      expect(n / (200 * N)).toBeCloseTo(SCENARIOS.peak.share[s], 1);
  });

  it('faulty: đúng 8 trạm có sự cố mở và 5 trạm báo rảnh nhưng hỏng mỗi request (Q5)', () => {
    for (let k = 0; k < 20; k++) {
      const load = drawLoad('faulty', 1, k, N);
      expect(count(load, 'faulted')).toBe(8);
      expect(count(load, 'stale_broken')).toBe(5);
    }
  });

  it('kịch bản lạ bị từ chối', () => {
    expect(() => drawLoad('busy', 1, 0, N)).toThrow(/quiet \| peak \| faulty/);
  });
});
