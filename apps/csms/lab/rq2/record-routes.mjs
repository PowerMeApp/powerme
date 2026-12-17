/**
 * Ghi tuyến Vietmap thật MỘT lần cho RQ2 (T142, tracker 02/12 bước 1 và 12/12 mục A).
 *
 *   node lab/rq2/record-routes.mjs --plan                                   # in kế hoạch, 0 Route
 *   node lab/rq2/record-routes.mjs --window normal --trial --route-remaining <số trên Console>
 *   node lab/rq2/record-routes.mjs --window normal --resume --route-remaining <số trên Console>
 *
 * Điểm đi: 37 điểm rút trong vùng Thủ Đức theo ORIGIN_SEED, cách mọi trạm ≥ 300 m (`pickOrigins`).
 * Mỗi điểm ghi tuyến tới 12 trạm gần nhất theo đường thẳng (trong 50 trạm của
 * `../nfr-res-01/road-points.json`) → 444 Route.
 * URL giống hệt `route()` → `routePath(from, to, true)` của `src/driver/vietmap.ts` (đường xếp hạng
 * dùng `points_encoded=true`). Tối đa 10 Route/phút; dừng NGAY khi gặp
 * 401 / 403 / 423 / 429, không thử lại. File ghi sau từng Route nên dừng giữa chừng vẫn giữ được
 * phần đã ghi; `--resume` bỏ qua cặp đã có. Không bao giờ ghi apikey.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { pointOf, routeKey } from './replay.mjs';
import {
  ORIGIN_COUNT,
  ORIGIN_MIN_STATION_KM,
  ORIGIN_SEED,
  pickOrigins,
  ROUTES_PER_ORIGIN,
} from './scenarios.mjs';
import { haversineKm } from './score.mjs';

const labDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(labDir, '../../../..');
/** Q15: phần tối thiểu của Sơn (NFR-RES-01) trên cùng key Vietmap mỗi ngày. */
const RESERVED_FOR_OTHERS = 500;
const STOP_STATUSES = new Set([401, 403, 423, 429]);
const MAX_NETWORK_ERRORS = 3;
/** Giống `ROUTE_ANNOTATIONS` của `src/driver/vietmap.ts`. */
const ROUTE_ANNOTATIONS = 'congestion,congestion_distance';
export const PROVIDER_URL = 'https://maps.vietmap.vn/api/route/v4';

class LabError extends Error {}

export function loadStations(file = path.join(labDir, '../nfr-res-01/road-points.json')) {
  const { stations } = JSON.parse(readFileSync(file, 'utf8'));
  return stations.map(([osm_id, latitude, longitude], index) => ({
    index,
    osm_id,
    latitude,
    longitude,
  }));
}

/** Danh sách cặp cần ghi, theo thứ tự điểm đi rồi khoảng cách. */
export function planPairs(
  stations,
  { originSeed = ORIGIN_SEED, perOrigin = ROUTES_PER_ORIGIN } = {},
) {
  const origins = pickOrigins(originSeed, stations, ORIGIN_COUNT);
  const pairs = [];
  for (const from of origins) {
    const nearest = stations
      .map((to) => ({ to, km: haversineKm(from, to) }))
      .sort((a, b) => a.km - b.km || a.to.index - b.to.index)
      .slice(0, perOrigin);
    for (const { to, km } of nearest)
      pairs.push({ key: routeKey(from, to), from, to, km: Math.round(km * 1000) / 1000 });
  }
  return { origins, pairs };
}

/**
 * CSMS có nhận phản hồi này là một tuyến hợp lệ không (rút gọn từ `route()` / `routePath()` của
 * `src/driver/vietmap.ts`: HTTP 200, code OK, paths[0] có distance và time không âm). Dùng để kiểm
 * từng tuyến ở lượt `--trial`.
 */
export function csmsAccepts(status, body) {
  if (status !== 200) return { ok: false, why: `HTTP ${status}` };
  if (body?.code !== 'OK') return { ok: false, why: `code=${body?.code}` };
  const p = body.paths?.[0];
  if (!p || !(p.distance >= 0) || !(p.time >= 0)) return { ok: false, why: 'thiếu distance/time' };
  return { ok: true, why: `${p.distance} m, ${Math.ceil(p.time / 1000)} s` };
}

function options() {
  const { values } = parseArgs({
    options: {
      window: { type: 'string' },
      'route-remaining': { type: 'string' },
      'max-routes': { type: 'string', default: '450' },
      'per-minute': { type: 'string', default: '10' },
      out: { type: 'string' },
      trial: { type: 'boolean', default: false },
      resume: { type: 'boolean', default: false },
      plan: { type: 'boolean', default: false },
      'own-key': { type: 'boolean', default: false },
    },
  });
  const int = (name, min, max) => {
    const n = Number(values[name]);
    if (!/^\d+$/.test(values[name] ?? '') || n < min || n > max)
      throw new LabError(`--${name} không hợp lệ`);
    return n;
  };
  const o = {
    plan: values.plan,
    ownKey: values['own-key'],
    trial: values.trial,
    resume: values.resume,
    maxRoutes: int('max-routes', 1, 450),
    perMinute: int('per-minute', 1, 10),
  };
  if (o.plan) return o;
  if (!/^[a-z0-9-]+$/.test(values.window ?? ''))
    throw new LabError('Cần --window <tên khung giờ>, ví dụ normal hoặc peak');
  o.window = values.window;
  // --own-key: key riêng của người chạy, không dùng chung với Sơn → không cần chừa phần NFR-RES-01.
  if (values['route-remaining'] === undefined && !o.ownKey)
    throw new LabError(
      'Cần --route-remaining (số Route còn lại trên Vietmap Console hôm nay), hoặc --own-key nếu key riêng',
    );
  o.remaining = values['route-remaining'] === undefined ? null : int('route-remaining', 0, 1000000);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  o.out = path.resolve(
    values.out ??
      path.join(labDir, `routes-recorded-${day}-${o.window}${o.trial ? '-trial' : ''}.json`),
  );
  return o;
}

function save(file, data) {
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(data, null, 1) + '\n');
  renameSync(tmp, file);
}

async function run() {
  const o = options();
  const stations = loadStations();
  const { origins, pairs: allPairs } = planPairs(stations);
  const pairs = o.trial ? allPairs.slice(0, ROUTES_PER_ORIGIN) : allPairs;
  if (o.plan) {
    console.log(
      `${origins.length} điểm đi × ${ROUTES_PER_ORIGIN} trạm = ${allPairs.length} Route (origin seed ${ORIGIN_SEED})`,
    );
    for (const p of origins)
      console.log(
        `  #${p.index} ${p.latitude},${p.longitude} (trạm gần nhất ${p.nearest_station_km} km)`,
      );
    return;
  }

  let data = {
    task: 'T142',
    window: o.window,
    provider_url: PROVIDER_URL,
    params: { vehicle: 'car', points_encoded: 'true', annotations: ROUTE_ANNOTATIONS },
    origin_seed: ORIGIN_SEED,
    routes_per_origin: ROUTES_PER_ORIGIN,
    origin_min_station_km: ORIGIN_MIN_STATION_KM,
    origins,
    started_at: new Date().toISOString(),
    routes: {},
  };
  if (existsSync(o.out)) {
    if (!o.resume) throw new LabError(`${o.out} đã có; thêm --resume để ghi tiếp`);
    data = JSON.parse(readFileSync(o.out, 'utf8'));
  }
  data.key = o.ownKey ? 'own' : 'shared';
  const todo = pairs.filter((p) => !data.routes[p.key]);
  const planned = Math.min(todo.length, o.maxRoutes);
  const reserve = o.ownKey ? 0 : RESERVED_FOR_OTHERS;
  if (o.remaining !== null && planned > o.remaining - reserve)
    throw new LabError(
      `Cần ${planned} Route nhưng chỉ còn ${o.remaining} − ${reserve} (phần chừa lại). Chờ hôm sau hoặc giảm --max-routes`,
    );
  const key = parseEnv(
    readFileSync(path.join(repoRoot, 'infra/.env'), 'utf8'),
  ).VIETMAP_SEARCH_API_KEY;
  if (!key?.trim()) throw new LabError('Thiếu VIETMAP_SEARCH_API_KEY trong infra/.env');
  const redact = (text) => text.split(key).join('***');

  console.log(`Ghi ${planned} / ${todo.length} Route còn thiếu vào ${o.out}`);
  const gap = Math.ceil(60000 / o.perMinute);
  let used = 0;
  let networkErrors = 0;
  let stopped = 'completed';
  const interrupted = new AbortController();
  process.once('SIGINT', () => interrupted.abort());
  for (const p of todo.slice(0, planned)) {
    if (interrupted.signal.aborted) {
      stopped = 'interrupted';
      break;
    }
    const began = Date.now();
    const url = new URL(PROVIDER_URL);
    url.search = new URLSearchParams([
      ['apikey', key],
      ['point', pointOf(p.from)],
      ['point', pointOf(p.to)],
      ['vehicle', 'car'],
      ['points_encoded', 'true'],
      ['annotations', ROUTE_ANNOTATIONS],
    ]).toString();
    let status;
    let text;
    try {
      used++;
      const response = await fetch(url, {
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
      });
      status = response.status;
      text = redact(await response.text());
    } catch (error) {
      networkErrors++;
      console.error(`Lỗi mạng ${p.key}: ${redact(String(error?.message ?? error))}`);
      if (networkErrors >= MAX_NETWORK_ERRORS) {
        stopped = 'network_errors';
        break;
      }
      continue;
    }
    networkErrors = 0;
    if (STOP_STATUSES.has(status)) {
      console.error(`HTTP ${status} tại ${p.key}: DỪNG, không thử lại. Báo Ân / Sơn.`);
      stopped = `http_${status}`;
      break;
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    data.routes[p.key] = {
      status,
      at: new Date().toISOString(),
      origin_index: p.from.index,
      station_index: p.to.index,
      straight_km: p.km,
      body,
    };
    data.recorded_at ??= data.routes[p.key].at;
    data.finished_at = data.routes[p.key].at;
    save(o.out, data);
    const check = csmsAccepts(status, body);
    console.log(
      `${used}/${planned} ${p.key} HTTP ${status} ${check.ok ? 'OK' : 'CSMS từ chối'}: ${check.why}`,
    );
    const wait = gap - (Date.now() - began);
    if (wait > 0) await sleep(wait, undefined, { signal: interrupted.signal }).catch(() => {});
  }
  const recorded = Object.keys(data.routes).length;
  console.log(
    JSON.stringify({
      stopped,
      route_calls: used,
      recorded,
      planned_total: allPairs.length,
      out: o.out,
    }),
  );
  if (o.trial) {
    const rejected = pairs.filter((p) => {
      const e = data.routes[p.key];
      return !e || !csmsAccepts(e.status, e.body).ok;
    });
    console.log(
      rejected.length
        ? `Cảnh báo: ${rejected.length} / ${pairs.length} tuyến thử CSMS sẽ không nhận — dừng và báo trước khi ghi đủ.`
        : `Ghi thử: CSMS nhận cả ${pairs.length} tuyến.`,
    );
  }
  if (stopped !== 'completed') process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await run();
  } catch (error) {
    console.error(error instanceof LabError ? error.message : error);
    process.exitCode = 1;
  }
}
