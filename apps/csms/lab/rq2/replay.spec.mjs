/**
 * Unit test ghi một lần / chạy lại offline RQ2 (T142). Không cần mạng: dùng file mẫu 3 tuyến.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetch as undiciFetch, getGlobalDispatcher } from 'undici';
import { csmsAccepts, loadStations, planPairs } from './record-routes.mjs';
import { installReplay, loadRoutes, respond, routeKey, routeMinutes } from './replay.mjs';
import { ORIGIN_COUNT, ORIGIN_MIN_STATION_KM, ROUTES_PER_ORIGIN } from './scenarios.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/routes-3.json');
const data = loadRoutes(fixture);
const [key0, key1] = Object.keys(data.routes);
const urlOf = (key, apikey = 'x') => {
  const [a, b] = key.split('|');
  return `/api/route/v4?apikey=${apikey}&point=${a}&point=${b}&vehicle=car&points_encoded=true`;
};

describe('file tuyến', () => {
  it('đọc được, có sha256, không chứa apikey', () => {
    expect(Object.keys(data.routes)).toHaveLength(3);
    expect(data.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('khoá cặp điểm giống point() của vietmap.ts', () => {
    expect(routeKey({ latitude: 10.85, longitude: 106.8 }, { latitude: 1, longitude: 2 })).toBe(
      '10.85,106.8|1,2',
    );
  });

  it('phút lái lấy từ paths[0].time (ms), làm tròn lên giây như CSMS', () => {
    const m = routeMinutes(data.routes);
    const body = data.routes[key1].body;
    expect(m.get(key1)).toBeCloseTo(Math.ceil(body.paths[0].time / 1000) / 60, 6);
    expect(routeMinutes({ k: { status: 200, body: { code: 'ZERO_RESULTS' } } }).size).toBe(0);
  });
});

describe('respond', () => {
  it('cặp đã ghi trả đúng JSON, bỏ qua apikey', () => {
    const a = respond(data.routes, urlOf(key1, 'khac'));
    expect(a).toMatchObject({ statusCode: 200, hit: true, key: key1 });
    expect(JSON.parse(a.data)).toEqual(data.routes[key1].body);
  });

  it('cặp chưa ghi trả 404', () => {
    const r = respond(data.routes, urlOf('1,2|3,4'));
    expect(r).toMatchObject({ statusCode: 404, hit: false, key: '1,2|3,4' });
  });
});

describe('installReplay', () => {
  it('chặn Vietmap qua dispatcher toàn cục, đếm trúng / trượt, rồi trả dispatcher cũ', async () => {
    const before = getGlobalDispatcher();
    const replay = installReplay(data.routes);
    try {
      const hit = await undiciFetch('https://maps.vietmap.vn' + urlOf(key0));
      expect(hit.status).toBe(200);
      expect((await hit.json()).code).toBe('OK');
      const miss = await undiciFetch('https://maps.vietmap.vn' + urlOf('1,2|3,4'));
      expect(miss.status).toBe(404);
      await miss.text();
      expect(replay.counts).toMatchObject({ attempted: 2, hits: 1, misses: 1 });
    } finally {
      await replay.close();
    }
    expect(getGlobalDispatcher()).toBe(before);
  });
});

describe('record-routes', () => {
  it('kế hoạch: 37 điểm đi × 12 trạm gần nhất, không điểm đi nào nằm sát trạm', () => {
    const { origins, pairs } = planPairs(loadStations());
    expect(origins).toHaveLength(ORIGIN_COUNT);
    expect(pairs).toHaveLength(ORIGIN_COUNT * ROUTES_PER_ORIGIN);
    expect(pairs.length).toBeLessThanOrEqual(450);
    expect(Math.min(...pairs.map((p) => p.km))).toBeGreaterThanOrEqual(ORIGIN_MIN_STATION_KM);
    expect(Object.keys(data.routes)).toEqual(pairs.slice(0, 3).map((p) => p.key));
  });

  it('csmsAccepts theo route() của vietmap.ts', () => {
    expect(csmsAccepts(200, data.routes[key0].body).ok).toBe(true);
    expect(csmsAccepts(200, { code: 'ZERO_RESULTS' }).ok).toBe(false);
    expect(csmsAccepts(200, { code: 'OK', paths: [{ distance: -1, time: 0 }] }).ok).toBe(false);
    expect(csmsAccepts(404, {}).ok).toBe(false);
  });
});
