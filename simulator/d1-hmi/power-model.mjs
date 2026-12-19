// power-model.mjs — mô hình công suất sạc theo xe, độ chai pin, nhiệt độ và dòng súng (T251, ADR-0032).
//
// LÀM GÌ: hàm thuần tính công suất xe nhận được, chia công suất trụ cho các phiên, và mô phỏng một lần
//   sạc (cho test và kịch bản). Không trạng thái, không I/O ngoài nạp hai file JSON lúc import.
// CÔNG THỨC (ADR-0032, BR-P79):
//   P = min(công suất trụ cấp cho súng, dòng tối đa súng × áp pin(SoC), trần súng, profile,
//           đường cong xe(SoC hiệu dụng) × hệ số SoH × hệ số nhiệt)
// GIẢ ĐỊNH: mọi hệ số (áp pin theo SoC, SoH, nhiệt độ) là giả định của nhóm, ghi ở từng hàm và ADR.
//   Bỏ qua tổn hao trụ → pin (~5 %). station.mjs dùng các hàm này từ T251 PR B (ADR-0032, mục
//   "Nối vào trụ"), kèm nhiệt độ trụ (chargerDerate, nextStationTemp).

import { readFileSync } from 'node:fs';

const CONNECTOR_TYPES = ['ccs2', 'type2', 'gbt', 'chademo'];
const SOURCED_FIELDS = [
  'usableKwh',
  'voltageClass',
  'nominalV',
  'maxDcKw',
  'maxAcKw',
  'connectors',
  'curve',
];
/** Thứ tự ưu tiên của limitedBy khi hai giới hạn bằng nhau. */
export const LIMITS = ['charger', 'gun_current', 'gun_power', 'profile', 'vehicle'];
export const STRATEGIES = ['equal_active', 'static', 'first_come'];
/** [nhiệt độ pin °C, hệ số công suất] — GIẢ ĐỊNH của nhóm (hình dạng thường gặp, không phải số đo). */
export const TEMP_TABLE = [
  [-10, 0.2],
  [0, 0.4],
  [10, 0.65],
  [20, 0.9],
  [25, 1],
  [40, 1],
  [45, 0.8],
  [50, 0.5],
  [55, 0],
];

// ── Kiểm đầu vào ─────────────────────────────────────────────────────────────
function fail(msg) {
  throw new Error(msg);
}
function inRange(name, x, lo, hi) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi)
    fail(`${name} phải là số trong khoảng ${lo}–${hi} (nhận ${String(x)})`);
  return x;
}
const soc = (x, name = 'SoC') => inRange(name, x, 0, 100);
const soh = (x) => inRange('SoH', x, 50, 100);
const temp = (x) => inRange('nhiệt độ pin', x, -30, 70);
/** Giới hạn công suất (kW): ≥ 0 hoặc Infinity; 0 hợp lệ (Smart Charging cắt, first_come hết phần). */
function kwLimit(name, x) {
  if (x === undefined) return Infinity;
  if (typeof x !== 'number' || Number.isNaN(x) || x < 0)
    fail(`${name} phải là số ≥ 0 hoặc Infinity (nhận ${String(x)})`);
  return x;
}
function current(x) {
  if (x !== 'dc' && x !== 'ac') fail(`loại dòng phải là "dc" hoặc "ac" (nhận ${String(x)})`);
  return x;
}
function vehicleArg(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.curve)) fail('thiếu mẫu xe');
  return v;
}

// ── Nạp và kiểm hai file JSON ────────────────────────────────────────────────
const readJson = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));

function validateVehicle(v) {
  const where = `mẫu xe ${v?.id ?? '?'}`;
  const bad = (m) => fail(`${where}: ${m}`);
  if (typeof v.id !== 'string' || !v.id) bad('thiếu id');
  if (typeof v.brand !== 'string' || typeof v.modelName !== 'string') bad('thiếu brand/modelName');
  if (!(Number.isFinite(v.usableKwh) && v.usableKwh > 0)) bad('usableKwh phải > 0');
  if (![400, 800].includes(v.voltageClass)) bad('voltageClass phải là 400 hoặc 800');
  if (!(Number.isFinite(v.nominalV) && v.nominalV > 0)) bad('nominalV phải > 0');
  if (!(Number.isFinite(v.maxDcKw) && v.maxDcKw > 0)) bad('maxDcKw phải > 0');
  if (v.maxAcKw !== null && !(Number.isFinite(v.maxAcKw) && v.maxAcKw > 0))
    bad('maxAcKw phải > 0 hoặc null');
  if (
    !Array.isArray(v.connectors) ||
    !v.connectors.length ||
    v.connectors.some((c) => !CONNECTOR_TYPES.includes(c))
  )
    bad(`connectors phải thuộc ${CONNECTOR_TYPES.join(', ')}`);
  const c = v.curve;
  if (!Array.isArray(c) || c.length < 2) bad('đường cong cần ít nhất 2 điểm');
  c.forEach((p, i) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))
      bad(`điểm ${i} của đường cong sai dạng`);
    if (i > 0 && !(p[0] > c[i - 1][0])) bad('SoC của đường cong phải tăng dần');
    if (!(p[1] > 0) || p[1] > v.maxDcKw) bad(`kW tại SoC ${p[0]} phải > 0 và ≤ maxDcKw`);
  });
  if (c[0][0] !== 0 || c.at(-1)[0] !== 100) bad('đường cong phải có điểm SoC 0 và 100');
  if (!Array.isArray(v.sources) || !Array.isArray(v.assumed)) bad('thiếu sources/assumed');
  for (const s of v.sources)
    if (typeof s?.field !== 'string' || typeof s.url !== 'string' || !s.url.startsWith('https://'))
      bad('mỗi nguồn cần field và url https');
  const covered = new Set([...v.sources.map((s) => s.field), ...v.assumed]);
  const missing = SOURCED_FIELDS.filter((f) => !covered.has(f));
  if (missing.length) bad(`trường không có nguồn và không ghi giả định: ${missing.join(', ')}`);
  return Object.freeze({ ...v, curve: Object.freeze(c.map((p) => Object.freeze([...p]))) });
}

export function validateCharger(m) {
  const bad = (msg) => fail(`model trụ ${m?.code ?? '?'}: ${msg}`);
  if (typeof m.code !== 'string' || !m.code) bad('thiếu code');
  if (m.aliases !== undefined && !(Array.isArray(m.aliases) && m.aliases.every((a) => a)))
    bad('aliases phải là mảng chuỗi');
  for (const f of ['ratedKw', 'gunMaxA', 'minV', 'maxV'])
    if (!(Number.isFinite(m[f]) && m[f] > 0)) bad(`${f} phải > 0`);
  if (!(m.maxV > m.minV)) bad('maxV phải > minV');
  if (!(Number.isInteger(m.gunCount) && m.gunCount >= 1)) bad('gunCount phải ≥ 1');
  if (!CONNECTOR_TYPES.includes(m.gunType)) bad('gunType không hợp lệ');
  if (typeof m.source !== 'string' || !m.source.trim()) bad('thiếu nguồn (source)');
  if (typeof m.cooling !== 'string' || !m.cooling.trim()) bad('thiếu cooling');
  if (!Number.isFinite(m.derateStartC)) bad('derateStartC phải là số');
  for (const f of ['fullLoadRiseC', 'thermalTauMin'])
    if (!(Number.isFinite(m[f]) && m[f] > 0)) bad(`${f} phải > 0`);
  if (!Array.isArray(m.assumed) || m.assumed.some((f) => typeof f !== 'string' || !(f in m)))
    bad('assumed phải là mảng tên trường có trong model');
  return Object.freeze({ ...m, assumed: Object.freeze([...m.assumed]) });
}

export const VEHICLES = Object.freeze(
  readJson('./vehicle-profiles.json').vehicles.map(validateVehicle),
);
export const CHARGER_MODELS = Object.freeze(
  readJson('./charger-profiles.json').models.map(validateCharger),
);
{
  const ids = new Set();
  for (const v of VEHICLES) {
    if (ids.has(v.id)) fail(`mẫu xe trùng id: ${v.id}`);
    ids.add(v.id);
  }
}
const CHARGER_BY_CODE = new Map();
for (const m of CHARGER_MODELS)
  for (const code of [m.code, ...(m.aliases ?? [])]) {
    if (CHARGER_BY_CODE.has(code)) fail(`mã model trụ trùng: ${code}`);
    CHARGER_BY_CODE.set(code, m);
  }

/** Mẫu xe theo id; không có → null. */
export const vehicleById = (id) => VEHICLES.find((v) => v.id === id) ?? null;
/** Mẫu xe theo vehicle_models (brand, model_name); không có → null (BR-P79: chỉ dùng công suất súng). */
export const vehicleByModel = (brand, modelName) =>
  VEHICLES.find((v) => v.brand === brand && v.modelName === modelName) ?? null;
/** Nhiệt độ trụ của model lạ (không có trong danh mục): cùng giá trị giả định với 8 model. */
export const DEFAULT_THERMAL = Object.freeze({
  derateStartC: 55,
  fullLoadRiseC: 20,
  thermalTauMin: 10,
});
/**
 * Giới hạn của một model trụ (code hoặc alias, vd. "D1-120" → RHDC120K-D1). Model lạ: không có giới hạn
 * dòng (gunMaxA = Infinity), nhiệt theo DEFAULT_THERMAL, không ném lỗi.
 */
export function chargerLimits(code) {
  const m = CHARGER_BY_CODE.get(code);
  return m
    ? { ...m }
    : { code: code ?? null, ratedKw: null, gunMaxA: Infinity, ...DEFAULT_THERMAL };
}

// ── Hàm thuần ────────────────────────────────────────────────────────────────
/** Nội suy tuyến tính trên [[x, y], …] (x tăng dần); ngoài biên thì kẹp về điểm đầu / cuối. */
export function interpolate(points, x) {
  if (!Number.isFinite(x)) fail(`giá trị nội suy phải là số hữu hạn (nhận ${String(x)})`);
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return points.at(-1)[1];
}

/** Áp pin (V) tăng theo SoC: nominalV × (0,94 + 0,12 × SoC/100) — GIẢ ĐỊNH (±6 % quanh danh định). */
export const packVoltage = (vehicle, s) =>
  vehicleArg(vehicle).nominalV * (0.94 + 0.12 * (soc(s) / 100));

/** Hệ số công suất theo SoH: h × (1 − 0,5 × (1 − h)), h = SoH/100 — GIẢ ĐỊNH. */
export function sohFactor(sohPct) {
  const h = soh(sohPct) / 100;
  return h * (1 - 0.5 * (1 - h));
}

/**
 * SoC dùng để tra đường cong: pin chai giảm công suất sớm hơn —
 * min(100, SoC + (100 − SoH) × 0,5 × SoC/100) — GIẢ ĐỊNH.
 */
export const effectiveSoc = (s, sohPct) =>
  Math.min(100, soc(s) + (100 - soh(sohPct)) * 0.5 * (s / 100));

/** Hệ số công suất theo nhiệt độ pin, nội suy TEMP_TABLE — GIẢ ĐỊNH. */
export const tempFactor = (batteryTempC) => interpolate(TEMP_TABLE, temp(batteryTempC));

/** Dung lượng khả dụng (kWh) khi pin chai: usableKwh × SoH/100. */
export const usableKwh = (vehicle, sohPct) => (vehicleArg(vehicle).usableKwh * soh(sohPct)) / 100;

/**
 * Công suất xe nhận (kW). DC: min(maxDcKw, đường cong(SoC hiệu dụng) × hệ số SoH × hệ số nhiệt).
 * AC: thêm trần maxAcKw; maxAcKw null → xe không sạc AC được (0 kW).
 */
export function vehicleAcceptKw({
  vehicle,
  soc: s,
  sohPct = 100,
  batteryTempC = 25,
  current: cur,
}) {
  vehicleArg(vehicle);
  current(cur);
  const kw = Math.min(
    vehicle.maxDcKw,
    interpolate(vehicle.curve, effectiveSoc(s, sohPct)) *
      sohFactor(sohPct) *
      tempFactor(batteryTempC),
  );
  if (cur === 'dc') return kw;
  return vehicle.maxAcKw === null ? 0 : Math.min(kw, vehicle.maxAcKw);
}

/**
 * Xe cắm được súng không. Súng thiếu `type` thì suy từ `kind` (dc → ccs2, ac → type2), như model.mjs.
 * type2 còn cần xe có maxAcKw.
 */
export function compatible(vehicle, gun) {
  vehicleArg(vehicle);
  const type = gun?.type ?? (gun?.kind === 'ac' ? 'type2' : 'ccs2');
  if (!vehicle.connectors.includes(type)) return false;
  return type !== 'type2' || vehicle.maxAcKw !== null;
}

/**
 * Chia công suất trụ (ratedKw) cho các phiên đang sạc. sessions = [{gunId, startedAt?, demandKw?}];
 * startedAt = thời điểm bắt đầu phiên, số mili giây (vd. Date.now()); chỉ first_come cần và bắt buộc
 * là số hữu hạn (chuỗi ISO, NaN hay thiếu → ném lỗi, không âm thầm xếp theo thứ tự mảng);
 * mỗi phiên phải trỏ tới một súng có trong guns (so đúng kiểu, "1" khác 1) và mỗi súng chỉ có một
 * phiên, sai thì ném lỗi ở cả 3 cách chia (không tự gộp hay bỏ qua phiên sai);
 * trả [{gunId, offeredKw, availableKw}] cùng thứ tự sessions; tổng offeredKw không bao giờ vượt ratedKw.
 * availableKw = công suất sẵn có cho phiên đó (equal_active, static: = offeredKw; first_come: phần còn
 * lại trước khi phiên đó lấy). Trụ truyền availableKw vào chargePower: với first_come, offeredKw chính
 * là nhu cầu của phiên nên truyền nó sẽ cho limitedBy = charger thay vì nguyên nhân thật.
 *   equal_active (mặc định, như station.mjs): ratedKw / số phiên.
 *   static: ratedKw / số súng, kể cả súng trống.
 *   first_come: phiên bắt đầu trước lấy đủ demandKw (thiếu = không giới hạn), phiên sau lấy phần còn lại.
 */
export function allocateOffered({ ratedKw, guns, sessions, strategy = 'equal_active' }) {
  if (!(Number.isFinite(ratedKw) && ratedKw > 0)) fail('ratedKw phải là số > 0');
  if (!Array.isArray(guns) || !guns.length) fail('trụ phải có ít nhất một súng');
  if (!Array.isArray(sessions)) fail('sessions phải là mảng');
  if (!STRATEGIES.includes(strategy))
    fail(`cách chia phải là một trong ${STRATEGIES.join(', ')} (nhận ${String(strategy)})`);
  if (!sessions.length) return [];
  const gunIds = new Set(guns.map((g) => g?.id));
  const seen = new Set();
  for (const s of sessions) {
    const id = s?.gunId;
    if (id === undefined || !gunIds.has(id))
      fail(`phiên trỏ tới súng không có trên trụ (nhận ${JSON.stringify(id)})`);
    if (seen.has(id)) fail(`súng ${id} có nhiều hơn một phiên`);
    seen.add(id);
  }
  const even = (kw) => sessions.map((s) => ({ gunId: s.gunId, offeredKw: kw, availableKw: kw }));
  if (strategy === 'equal_active') return even(ratedKw / sessions.length);
  if (strategy === 'static') return even(ratedKw / guns.length);
  for (const s of sessions)
    if (typeof s?.startedAt !== 'number' || !Number.isFinite(s.startedAt))
      fail(
        `first_come cần startedAt là số mili giây hữu hạn (súng ${s?.gunId}, nhận ${String(s?.startedAt)})`,
      );
  const order = sessions
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.startedAt - b.s.startedAt || a.i - b.i);
  const out = new Array(sessions.length);
  let left = ratedKw;
  for (const { s, i } of order) {
    const take = Math.min(left, kwLimit('demandKw', s.demandKw));
    out[i] = { gunId: s.gunId, offeredKw: take, availableKw: left };
    left -= take;
  }
  return out;
}

/**
 * Công suất thực tế của một súng → { kw, v, a, limitedBy, powerOfferedKw }.
 *   powerOfferedKw = min của 4 giới hạn phía trụ (charger, gun_current, gun_power, profile), không tính xe
 *   — số trụ gửi trong measurand Power.Offered.
 *   offeredKw: phần trụ cấp cho súng (allocateOffered); gunMaxA: dòng tối đa súng (chargerLimits);
 *   gunMaxKw: trần súng (connectors.max_power_kw); profileCapKw: Smart Charging. Thiếu = không giới hạn;
 *   = 0 hợp lệ (→ kw 0, limitedBy đúng nguyên nhân).
 * DC: giới hạn dòng = gunMaxA × áp pin / 1000. AC: không áp giới hạn dòng; điện áp 400 V nếu
 *   gunMaxKw > 7,4 kW, ngược lại 230 V. Với súng AC, bên gọi truyền gunMaxKw = min(c.maxKw, spec.ratedKw),
 *   đúng như station.mjs (không dùng offeredKw vì đó là số đã chia theo phiên).
 * Hai giới hạn bằng nhau → limitedBy theo thứ tự LIMITS.
 */
export function chargePower({
  vehicle,
  soc: s,
  sohPct = 100,
  batteryTempC = 25,
  current: cur,
  offeredKw,
  gunMaxA,
  gunMaxKw,
  profileCapKw,
}) {
  current(cur);
  const maxA = gunMaxA === undefined ? Infinity : gunMaxA;
  if (typeof maxA !== 'number' || !(maxA > 0)) fail(`gunMaxA phải > 0 (nhận ${String(gunMaxA)})`);
  const gunKw = kwLimit('gunMaxKw', gunMaxKw);
  const v = cur === 'dc' ? packVoltage(vehicle, s) : gunKw > 7.4 ? 400 : 230;
  const candidates = {
    charger: kwLimit('offeredKw', offeredKw),
    gun_current: cur === 'dc' ? (maxA * v) / 1000 : Infinity,
    gun_power: gunKw,
    profile: kwLimit('profileCapKw', profileCapKw),
    vehicle: vehicleAcceptKw({ vehicle, soc: s, sohPct, batteryTempC, current: cur }),
  };
  let limitedBy = LIMITS[0];
  for (const k of LIMITS) if (candidates[k] < candidates[limitedBy]) limitedBy = k;
  const kw = candidates[limitedBy];
  const powerOfferedKw = Math.min(
    candidates.charger,
    candidates.gun_current,
    candidates.gun_power,
    candidates.profile,
  );
  return { kw, v, a: (kw * 1000) / v, limitedBy, powerOfferedKw };
}

// ── Nhiệt độ trụ (T251 PR B) ─────────────────────────────────────────────────
/**
 * Hệ số công suất trụ theo nhiệt độ trụ: nội suy [[start, 1], [start + 10, 0,5], [start + 20, 0,2]],
 * kẹp hai đầu nên không bao giờ về 0. Mốc start theo từng model (D1: manual V1.1 mục 1.4 "Derating
 * above 55 °C"); độ dốc sau mốc là GIẢ ĐỊNH.
 */
export function chargerDerate(stationTempC, derateStartC = DEFAULT_THERMAL.derateStartC) {
  if (!Number.isFinite(derateStartC))
    fail(`derateStartC phải là số (nhận ${String(derateStartC)})`);
  const s = derateStartC;
  return interpolate(
    [
      [s, 1],
      [s + 10, 0.5],
      [s + 20, 0.2],
    ],
    stationTempC,
  );
}

/**
 * Nhiệt độ trụ sau dtSec giây: tiến về ambientC + riseC × loadKw/ratedKw theo hàm mũ với hằng số thời
 * gian tauMin phút (dùng exp nên ổn định cả khi bước lớn lúc chạy ×20). riseC, tauMin là GIẢ ĐỊNH.
 */
export function nextStationTemp({ tempC, ambientC, loadKw, ratedKw, riseC, tauMin, dtSec }) {
  for (const [k, x] of Object.entries({ tempC, ambientC, loadKw, dtSec }))
    if (!Number.isFinite(x)) fail(`${k} phải là số hữu hạn (nhận ${String(x)})`);
  for (const [k, x] of Object.entries({ ratedKw, riseC, tauMin }))
    if (!(Number.isFinite(x) && x > 0)) fail(`${k} phải > 0 (nhận ${String(x)})`);
  if (loadKw < 0 || dtSec < 0) fail('loadKw và dtSec phải ≥ 0');
  const target = ambientC + (riseC * loadKw) / ratedKw;
  return tempC + (target - tempC) * (1 - Math.exp(-dtSec / (tauMin * 60)));
}

const MAX_STEPS = 10_000_000;

/**
 * Mô phỏng sạc từ fromSoc tới toSoc, nhiệt độ pin cố định (chưa mô hình pin nóng lên). Chỉ dùng cho
 * test và kịch bản. Bước cuối cắt đúng tại toSoc. Công suất về 0 → dừng ngay:
 * { minutes: Infinity, stalled: true, reachedSoc }. Bình thường → { minutes, kwh, reachedSoc, stalled: false }.
 */
export function simulateCharge({
  vehicle,
  sohPct = 100,
  batteryTempC = 25,
  current: cur = 'dc',
  offeredKw,
  gunMaxA,
  gunMaxKw,
  profileCapKw,
  fromSoc,
  toSoc,
  stepSec = 1,
}) {
  soc(fromSoc, 'fromSoc');
  soc(toSoc, 'toSoc');
  if (!(fromSoc < toSoc)) fail('fromSoc phải nhỏ hơn toSoc');
  if (!(Number.isFinite(stepSec) && stepSec > 0)) fail('stepSec phải > 0');
  const capKwh = usableKwh(vehicle, sohPct);
  let s = fromSoc;
  let sec = 0;
  let kwh = 0;
  for (let i = 0; s < toSoc; i++) {
    if (i >= MAX_STEPS) return { minutes: Infinity, kwh, reachedSoc: s, stalled: true };
    const { kw } = chargePower({
      vehicle,
      soc: s,
      sohPct,
      batteryTempC,
      current: cur,
      offeredKw,
      gunMaxA,
      gunMaxKw,
      profileCapKw,
    });
    if (!(kw > 0)) return { minutes: Infinity, kwh, reachedSoc: s, stalled: true };
    let dt = stepSec;
    let dSoc = ((kw * dt) / 3600 / capKwh) * 100;
    if (s + dSoc >= toSoc) {
      dt *= (toSoc - s) / dSoc;
      dSoc = toSoc - s;
    }
    kwh += (kw * dt) / 3600;
    sec += dt;
    s = s + dSoc >= toSoc ? toSoc : s + dSoc;
  }
  return { minutes: sec / 60, kwh, reachedSoc: toSoc, stalled: false };
}
