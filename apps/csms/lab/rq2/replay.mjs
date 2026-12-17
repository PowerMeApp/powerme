/**
 * Ghi một lần, chạy lại offline (T142, tracker 02/12 bước 3).
 *
 * File tuyến (`record-routes.mjs` ghi ra) có dạng:
 *   { recorded_at, window, origin_seed, origins: [...], routes: { "<from>|<to>": { status, at, body } } }
 * với `<from>` / `<to>` = "lat,lng" đúng như `point()` của `src/driver/vietmap.ts` ghép vào URL.
 *
 * `installReplay` chặn https://maps.vietmap.vn/api/route/v4 bằng undici MockAgent (dispatcher toàn
 * cục, nên `fetch` mặc định của VietmapProvider đi qua nó) và trả đúng JSON đã ghi theo cặp điểm.
 * Cặp không có trong file trả 404: CSMS coi là thiếu tuyến, giống hệt khi Vietmap lỗi thật.
 * Không bao giờ cần apikey; tham số `apikey` trong URL bị bỏ qua khi tra.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { getGlobalDispatcher, MockAgent, setGlobalDispatcher } from 'undici';

export const VIETMAP_ORIGIN = 'https://maps.vietmap.vn';
export const ROUTE_PATH = '/api/route/v4';

/** Giống `point()` của `src/driver/vietmap.ts`. */
export const pointOf = (c) => `${c.latitude},${c.longitude}`;
export const routeKey = (from, to) => `${pointOf(from)}|${pointOf(to)}`;

export function loadRoutes(file) {
  // Bản trong repo nén .gz (gói nghiên cứu, Report 1); đọc được cả hai.
  const bytes = readFileSync(file);
  const raw = (file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
  const data = JSON.parse(raw);
  if (!data || typeof data.routes !== 'object')
    throw new Error(`${file}: không phải file tuyến RQ2 (thiếu "routes")`);
  if (/apikey=/i.test(raw)) throw new Error(`${file}: có chứa apikey, không dùng`);
  return { ...data, sha256: createHash('sha256').update(raw).digest('hex') };
}

/** Tra phản hồi đã ghi cho một path `/api/route/v4?...`. Trả { statusCode, data, key, hit }. */
export function respond(routes, requestPath) {
  const url = new URL(requestPath, VIETMAP_ORIGIN);
  const points = url.searchParams.getAll('point');
  const key = points.length === 2 ? points.join('|') : null;
  const entry = key ? routes[key] : undefined;
  if (!entry || entry.body === undefined)
    return { statusCode: 404, data: JSON.stringify({ code: 'NOT_RECORDED' }), key, hit: false };
  return {
    statusCode: entry.status ?? 200,
    data: typeof entry.body === 'string' ? entry.body : JSON.stringify(entry.body),
    key,
    hit: true,
  };
}

/**
 * Phút lái đã ghi (Vietmap `paths[0].time` tính bằng ms) theo cặp điểm; chỉ cặp code OK.
 * `scoreRequest` dùng bảng này cho CẢ HAI bên (tracker 02/12 bước 5).
 */
export function routeMinutes(routes) {
  const out = new Map();
  for (const [key, entry] of Object.entries(routes)) {
    const body = typeof entry.body === 'string' ? safeJson(entry.body) : entry.body;
    const time = body?.code === 'OK' ? body.paths?.[0]?.time : undefined;
    if ((entry.status ?? 200) === 200 && Number.isFinite(time) && time >= 0)
      out.set(key, Math.ceil(time / 1000) / 60);
  }
  return out;
}

/** Cài MockAgent toàn cục. Gọi `close()` để trả dispatcher cũ. */
export function installReplay(routes) {
  const counts = { attempted: 0, hits: 0, misses: 0, missed_keys: {} };
  const previous = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  // Driver API chạy trong tiến trình ở 127.0.0.1; chỉ Vietmap bị chặn.
  agent.enableNetConnect(/^(127\.0\.0\.1|localhost)(:\d+)?$/);
  agent
    .get(VIETMAP_ORIGIN)
    .intercept({ path: (p) => p.startsWith(ROUTE_PATH + '?'), method: 'GET' })
    .reply((options) => {
      counts.attempted++;
      const r = respond(routes, options.path);
      if (r.hit) counts.hits++;
      else {
        counts.misses++;
        counts.missed_keys[r.key] = (counts.missed_keys[r.key] ?? 0) + 1;
      }
      return { statusCode: r.statusCode, data: r.data, responseOptions: jsonHeaders };
    })
    .persist();
  setGlobalDispatcher(agent);
  return {
    counts,
    close: async () => {
      setGlobalDispatcher(previous);
      await agent.close();
    },
  };
}

const jsonHeaders = { headers: { 'content-type': 'application/json' } };

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
