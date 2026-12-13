/**
 * Kịch bản tải của harness RQ2 (T142) — hàm thuần, có seed, không đụng DB hay mạng.
 *
 * Mỗi request k nhận:
 *   - điểm đi + SoC: rút theo CẶP (k = 2p, 2p+1 dùng chung), KHÔNG phụ thuộc kịch bản (Q3, Q17)
 *     → quiet / peak / faulty nhận cùng tình huống, chỉ tải khác. Điểm đi rút TỪ tập điểm đã ghi
 *     tuyến (`pickOrigins`, tracker T142 02/12 bước 2) để mọi tuyến cần dùng đều có trong file;
 *   - trạng thái từng trạm + "sự thật nền" (thời gian chờ thật, trạm cũ có hỏng thật không):
 *     rút lại cho từng request (Q2), độc lập với hằng 30 / 5 phút mà CSMS dùng để ước lượng (Q4).
 *
 * Tham số trong SCENARIOS đã được Ân đồng ý 02/12/2026; được ghi vào meta.json mỗi lượt chạy.
 */
import { createRandom, hash32 } from '../rq1/prng.mjs';
import { haversineKm } from './score.mjs';

/** Vùng của `../nfr-res-01/road-points.json` (Thủ Đức, Q20). */
export const BBOX = Object.freeze({
  latMin: 10.855,
  latMax: 10.887,
  lngMin: 106.767,
  lngMax: 106.81,
});
/** Điểm đi cách MỌI trạm ít nhất chừng này, để không trùng hay sát một trạm. */
export const ORIGIN_MIN_STATION_KM = 0.3;

export const SOC_RANGE = Object.freeze([15, 45]);
export const TARGET_SOC = 80;

/**
 * Seed CỐ ĐỊNH của tập điểm đi đã ghi tuyến — không đổi theo seed của lượt chạy, để seed 20261121 /
 * 20261122 vẫn rút điểm đi trong cùng tập điểm có tuyến.
 */
export const ORIGIN_SEED = 20261120;
/** 37 điểm × 12 trạm gần nhất = 444 Route mỗi lần ghi (≤ 450). */
export const ORIGIN_COUNT = 37;
export const ROUTES_PER_ORIGIN = 12;

/**
 * share.* là tỉ lệ trên các trạm còn lại sau khi đã tách trạm sự cố / trạm cũ-hỏng.
 * wait.* là khoảng thời gian chờ thật [min, max] phút, rút đều.
 */
export const SCENARIOS = Object.freeze({
  quiet: Object.freeze({
    share: { available: 0.8, in_use: 0.2, freeing_soon: 0 },
    wait: { in_use: [5, 40], freeing_soon: [0, 10] },
    faulted: 0,
    stale_broken: 0,
  }),
  peak: Object.freeze({
    share: { available: 0.25, in_use: 0.55, freeing_soon: 0.2 },
    wait: { in_use: [10, 60], freeing_soon: [0, 10] },
    faulted: 0,
    stale_broken: 0,
  }),
  faulty: Object.freeze({
    share: { available: 0.8, in_use: 0.2, freeing_soon: 0 },
    wait: { in_use: [5, 40], freeing_soon: [0, 10] },
    /** Tỉ lệ trạm có sự cố mở (CSMS ẩn khỏi cả hai cách xếp). */
    faulted: 0.15,
    /** Tỉ lệ trạm báo Available nhưng Status Quality = stale và thực tế hỏng. */
    stale_broken: 0.1,
  }),
});

export function scenarioOf(name) {
  const s = SCENARIOS[name];
  if (!s) throw new Error(`Kịch bản không hợp lệ: ${name} (quiet | peak | faulty)`);
  return s;
}

/**
 * `count` điểm đi rút đều trong BBOX theo seed, bỏ điểm cách trạm gần nhất dưới `minKm` (điểm đi
 * KHÔNG nằm trên trạm). Trả `{ index, latitude, longitude, nearest_station_km }`; chỉ phụ thuộc seed
 * và danh sách trạm. Vietmap tự bắt điểm vào đường gần nhất khi định tuyến.
 */
export function pickOrigins(seed, stations, count = ORIGIN_COUNT, minKm = ORIGIN_MIN_STATION_KM) {
  const r = createRandom(hash32(`${seed}|rq2-origins`));
  const out = [];
  for (let tries = 0; out.length < count; tries++) {
    if (tries > 100000) throw new Error('Không rút đủ điểm đi xa trạm; giảm minKm');
    const p = {
      latitude: round6(r.float(BBOX.latMin, BBOX.latMax)),
      longitude: round6(r.float(BBOX.lngMin, BBOX.lngMax)),
    };
    const nearest = Math.min(...stations.map((s) => haversineKm(p, s)));
    if (nearest < minKm) continue;
    out.push({ index: out.length, ...p, nearest_station_km: Math.round(nearest * 1000) / 1000 });
  }
  return out;
}

/**
 * Điểm đi + SoC của cặp p — chỉ phụ thuộc seed gốc và p.
 * `origins`: mảng điểm đã ghi tuyến `{ index, latitude, longitude }`.
 */
export function drawOrigin(seed, pair, origins) {
  if (!origins?.length) throw new Error('Cần danh sách điểm đi đã ghi tuyến');
  const r = createRandom(hash32(`${seed}|rq2-origin|${pair}`));
  const o = origins[Math.floor(r.next() * origins.length)];
  return {
    origin_index: o.index,
    latitude: o.latitude,
    longitude: o.longitude,
    soc_percent: r.int(SOC_RANGE[0], SOC_RANGE[1]),
  };
}

/**
 * Trạng thái và sự thật nền của `stationCount` trạm cho request k.
 * Trả mảng theo chỉ số trạm: { state, true_wait_min }.
 *   state ∈ available | in_use | freeing_soon | faulted | stale_broken
 */
export function drawLoad(scenario, seed, k, stationCount) {
  const s = scenarioOf(scenario);
  const r = createRandom(hash32(`${seed}|rq2-load|${scenario}|${k}`));
  const order = shuffle(
    Array.from({ length: stationCount }, (_, i) => i),
    r,
  );
  const nFaulted = Math.round(s.faulted * stationCount);
  const nStale = Math.round(s.stale_broken * stationCount);
  const load = new Array(stationCount);
  order.forEach((index, pos) => {
    if (pos < nFaulted) load[index] = { state: 'faulted', true_wait_min: null };
    else if (pos < nFaulted + nStale) load[index] = { state: 'stale_broken', true_wait_min: null };
  });
  for (let i = 0; i < stationCount; i++) {
    if (load[i]) continue;
    const x = r.next();
    const state =
      x < s.share.available
        ? 'available'
        : x < s.share.available + s.share.in_use
          ? 'in_use'
          : 'freeing_soon';
    const range = s.wait[state];
    load[i] = {
      state,
      true_wait_min: state === 'available' ? 0 : round1(r.float(range[0], range[1])),
    };
  }
  return load;
}

/** Một request đầy đủ: cặp, điểm đi, SoC, tải. */
export function drawRequest(scenario, seed, k, stationCount, origins) {
  const pair = Math.floor(k / 2);
  return {
    k,
    pair,
    ...drawOrigin(seed, pair, origins),
    load: drawLoad(scenario, seed, k, stationCount),
  };
}

function shuffle(items, r) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(r.next() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
const round1 = (x) => Math.round(x * 10) / 10;
const round6 = (x) => Math.round(x * 1e6) / 1e6;
