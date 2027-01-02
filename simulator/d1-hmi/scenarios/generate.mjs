// generate.mjs — sinh cây kịch bản T251 (ADR-0032, mục "Cây kịch bản (PR D)").
//
// LÀM GÌ: đọc tree.json + danh mục xe/trụ của power-model.mjs → catalog.json (máy đọc, run.mjs chạy) và
//   docs/demo/KICH-BAN-SIMULATOR-T251.md (người đọc, cho T263). Pairwise tham lam (AETG) với PRNG
//   mulberry32 seed cố định: chạy lại cùng tree.json thì ra đúng cùng hai file.
//   --check: chỉ so với file đang có (bỏ qua khác biệt CRLF/LF), lệch thì thoát mã 1.
// GIẢ ĐỊNH: thời gian dự kiến tính bằng simulateCharge (power-model.mjs) và một vòng mô phỏng nhiệt độ trụ
//   cùng công thức với station.mjs (nextStationTemp, chargerDerate); không đo trên trụ thật.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  VEHICLES,
  chargePower,
  chargerDerate,
  chargerLimits,
  compatible,
  nextStationTemp,
  simulateCharge,
  usableKwh,
} from '../power-model.mjs';
import { CARDS, parseSpec } from '../model.mjs';
import { renderDoc } from './render-doc.mjs';
import { idleExpectation } from './idle-expect.mjs';

const HERE = new URL('./', import.meta.url);
export const PATHS = {
  tree: fileURLToPath(new URL('tree.json', HERE)),
  catalog: fileURLToPath(new URL('catalog.json', HERE)),
  doc: fileURLToPath(new URL('../../../docs/demo/KICH-BAN-SIMULATOR-T251.md', HERE)),
};
const lf = (s) => s.replace(/\r\n/g, '\n');
export const readTree = (path = PATHS.tree) => JSON.parse(lf(readFileSync(path, 'utf8')));

// ── PRNG ─────────────────────────────────────────────────────────────────────
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;

// ── Điểm rẽ và mức ──────────────────────────────────────────────────────────
/** factors[i].levels[j] đầy đủ; mức xe lấy từ VEHICLES theo thứ tự file. */
export function buildFactors(tree) {
  return tree.factors.map((f) =>
    f.fromVehicleProfiles
      ? {
          ...f,
          levels: VEHICLES.map((v) => ({ id: v.id, label: `${v.brand} ${v.modelName}` })),
        }
      : f,
  );
}

const CHARGER = new WeakMap();
/** Thông tin trụ cho một mức điểm rẽ 1 (nhớ theo mức). */
export function chargerInfo(level) {
  if (!CHARGER.has(level)) CHARGER.set(level, computeCharger(level));
  return CHARGER.get(level);
}
function computeCharger(level) {
  const spec = parseSpec(level.spec);
  const model = level.model ?? spec.model;
  const lim = chargerLimits(model);
  const gun = spec.guns[0];
  return {
    model,
    series: level.series,
    spec: level.spec,
    kind: spec.kind,
    ratedKw: spec.ratedKw,
    guns: spec.guns.length,
    gunType: gun.type ?? (spec.kind === 'ac' ? 'type2' : 'ccs2'),
    gunMaxA: lim.gunMaxA,
    gunMaxKw: spec.kind === 'dc' ? gun.maxKw : Math.min(gun.maxKw, spec.ratedKw),
    thermal: {
      derateStartC: lim.derateStartC,
      riseC: lim.fullLoadRiseC,
      tauMin: lim.thermalTauMin,
    },
  };
}

// ── Ràng buộc ────────────────────────────────────────────────────────────────
/**
 * Kiểm một tổ hợp (có thể thiếu điểm rẽ: chỉ áp ràng buộc có đủ điểm rẽ). Trả lý do vi phạm đầu tiên
 * hoặc null. `row` là { charger, vehicle, … } → id mức.
 */
export function makeChecker(tree, factors) {
  const lv = (fid, id) => factors.find((f) => f.id === fid).levels.find((l) => l.id === id);
  return function violation(row) {
    for (const c of tree.constraints) {
      if (c.rule === 'compatible') {
        if (row.charger === undefined || row.vehicle === undefined) continue;
        const ch = chargerInfo(lv('charger', row.charger));
        const v = VEHICLES.find((x) => x.id === row.vehicle);
        if (!compatible(v, { type: ch.gunType })) return c;
      } else if (c.rule === 'reconnectBeforeFull') {
        if (Object.keys(row).length < factors.length) continue;
        if (row.event !== 'drop-reconnect' || row.ending !== 'full-stop') continue;
        if (!(baseCase(tree, factors, row).fullMin >= tree.params.reconnectMinSimMin)) return c;
      } else {
        const keys = [...Object.keys(c.when), ...Object.keys(c.forbid)];
        if (keys.some((k) => row[k] === undefined)) continue;
        const hit = (obj) => Object.entries(obj).every(([k, ids]) => ids.includes(row[k]));
        if (hit(c.when) && hit(c.forbid)) return c;
      }
    }
    return null;
  };
}

// ── Mô phỏng dự kiến (không mạng, không trụ) ───────────────────────────────
const BASE = new WeakMap();
/** Tham số cố định của một ca: trụ, xe, pin, SoC (nhớ theo bốn điểm rẽ này cho mỗi tree). */
function baseCase(tree, factors, row) {
  if (!BASE.has(tree)) BASE.set(tree, new Map());
  const memo = BASE.get(tree);
  const key = `${row.charger}|${row.vehicle}|${row.battery}|${row.soc}`;
  if (!memo.has(key)) memo.set(key, computeBase(factors, row));
  return memo.get(key);
}
function computeBase(factors, row) {
  const lv = (fid) => factors.find((f) => f.id === fid).levels.find((l) => l.id === row[fid]);
  const ch = chargerInfo(lv('charger'));
  const vehicle = VEHICLES.find((v) => v.id === row.vehicle);
  const bat = lv('battery');
  const soc = lv('soc');
  const args = {
    vehicle,
    sohPct: bat.sohPct,
    batteryTempC: bat.batteryTempC,
    current: ch.kind,
    gunMaxA: ch.gunMaxA,
    gunMaxKw: ch.gunMaxKw,
  };
  // Bước 10 s: đủ cho ràng buộc "≥ 35 phút"; kỳ vọng ±3 % dùng exactMinutes (bước 1 s mặc định).
  const full = simulateCharge({
    ...args,
    offeredKw: ch.ratedKw,
    fromSoc: soc.from,
    toSoc: soc.target,
    stepSec: 10,
  });
  return { ch, vehicle, bat, soc, args, fullMin: full.minutes };
}

/**
 * Vết sạc theo bước 10 s mô phỏng: nhiệt độ trụ (bắt đầu = môi trường thường, đổi sang ambientC lúc
 * bắt đầu phiên), công suất trụ giảm theo nhiệt, profile từ phút profileAt. Dừng ở endSoc.
 * Trả mốc thời gian theo SoC và các cờ dùng cho kỳ vọng.
 */
export function trace(b, { ambientC, startTempC, endSoc, profile = null }) {
  const { ch, args } = b;
  const capKwh = usableKwh(b.vehicle, b.bat.sohPct);
  let soc = b.soc.from;
  let temp = startTempC;
  let sec = 0;
  let kwh = 0;
  const firstTemp = temp;
  let maxTemp = temp;
  let offered0 = null;
  let prevOffered = null;
  let powerDrops = false;
  let limitingCode = false;
  let nearlyFull = false;
  const at = []; // [soc, phút]
  const dt = 10;
  let first = null;
  for (let i = 0; soc < endSoc; i++) {
    if (i > 500_000) throw new Error('vết sạc không kết thúc');
    const derate = chargerDerate(temp, ch.thermal.derateStartC);
    const cap = profile && sec / 60 >= profile.atMin ? profile.kw : undefined;
    const p = chargePower({ ...args, soc, offeredKw: ch.ratedKw * derate, profileCapKw: cap });
    if (!first) first = p;
    if (offered0 === null) offered0 = p.powerOfferedKw;
    if (prevOffered !== null && p.powerOfferedKw < prevOffered - 1e-9) {
      if (!profile || sec / 60 < profile.atMin || prevOffered <= profile.kw) {
        powerDrops = powerDrops || p.powerOfferedKw < offered0 - 0.5;
        if (temp >= 55) limitingCode = true;
      }
    }
    prevOffered = p.powerOfferedKw;
    if (ch.kind === 'dc' && soc >= 80 && p.kw < 0.7 * p.powerOfferedKw) nearlyFull = true;
    if (!(p.kw > 0)) throw new Error('vết sạc: công suất 0');
    let step = dt;
    let dSoc = ((p.kw * step) / 3600 / capKwh) * 100;
    if (soc + dSoc >= endSoc) {
      step *= (endSoc - soc) / dSoc;
      dSoc = endSoc - soc;
    }
    kwh += (p.kw * step) / 3600;
    sec += step;
    soc = Math.min(endSoc, soc + dSoc);
    at.push([soc, sec / 60]);
    temp = nextStationTemp({
      tempC: temp,
      ambientC,
      loadKw: p.kw,
      ratedKw: ch.ratedKw,
      riseC: ch.thermal.riseC,
      tauMin: ch.thermal.tauMin,
      dtSec: step,
    });
    maxTemp = Math.max(maxTemp, temp);
  }
  const minAt = (x) => {
    if (x <= b.soc.from) return 0;
    const hit = at.find(([s]) => s >= x);
    return hit ? hit[1] : sec / 60;
  };
  return {
    minutes: sec / 60,
    kwh,
    first,
    firstTemp,
    maxTemp,
    powerDrops,
    limitingCode,
    nearlyFull,
    minAt,
  };
}

// ── Pairwise ────────────────────────────────────────────────────────────────
const pairKey = (fa, la, fb, lb) => `${fa}=${la}|${fb}=${lb}`;

/** Mọi cặp mức hợp lệ (theo ràng buộc chỉ cần hai điểm rẽ). */
export function validPairs(factors, violation) {
  const out = [];
  for (let i = 0; i < factors.length; i++)
    for (let j = i + 1; j < factors.length; j++)
      for (const a of factors[i].levels)
        for (const b of factors[j].levels) {
          const row = { [factors[i].id]: a.id, [factors[j].id]: b.id };
          if (!violation(row)) out.push(pairKey(factors[i].id, a.id, factors[j].id, b.id));
        }
  return out;
}

function rowPairs(factors, row) {
  const out = [];
  for (let i = 0; i < factors.length; i++)
    for (let j = i + 1; j < factors.length; j++)
      out.push(pairKey(factors[i].id, row[factors[i].id], factors[j].id, row[factors[j].id]));
  return out;
}

/**
 * Điền các điểm rẽ còn trống của `fixed` theo thứ tự ngẫu nhiên, mỗi điểm chọn mức tăng nhiều cặp mới
 * nhất (hoà thì bốc ngẫu nhiên). Trả null nếu không thành tổ hợp hợp lệ.
 */
function complete(factors, fixed, uncovered, violation, rnd, accept = () => true) {
  const row = { ...fixed };
  const free = factors.filter((f) => row[f.id] === undefined).map((f) => f.id);
  for (let i = free.length - 1; i > 0; i--) {
    const k = Math.floor(rnd() * (i + 1));
    [free[i], free[k]] = [free[k], free[i]];
  }
  for (const fid of free) {
    const f = factors.find((x) => x.id === fid);
    let best = [];
    let bestScore = -1;
    for (const l of f.levels) {
      const trial = { ...row, [fid]: l.id };
      if (violation(trial)) continue;
      let score = 0;
      for (const g of factors) {
        if (g.id === fid || trial[g.id] === undefined) continue;
        const [x, y] = factors.indexOf(g) < factors.indexOf(f) ? [g.id, fid] : [fid, g.id];
        if (uncovered.has(pairKey(x, trial[x], y, trial[y]))) score++;
      }
      if (score > bestScore) {
        bestScore = score;
        best = [l.id];
      } else if (score === bestScore) best.push(l.id);
    }
    if (!best.length) return null;
    row[fid] = best[Math.floor(rnd() * best.length)];
  }
  if (violation(row) || !accept(row)) return null;
  return row;
}

const gain = (factors, row, uncovered) =>
  rowPairs(factors, row).filter((p) => uncovered.has(p)).length;

/** Chọn tốt nhất trong `n` lần điền (cùng `fixed`). */
function bestOf(n, factors, fixed, uncovered, violation, rnd, accept) {
  let best = null;
  let bestGain = -1;
  for (let c = 0; c < n; c++) {
    const row = complete(factors, fixed, uncovered, violation, rnd, accept);
    if (!row) continue;
    const g = gain(factors, row, uncovered);
    if (g > bestGain) {
      bestGain = g;
      best = row;
    }
  }
  return best;
}

/** Sinh danh sách tổ hợp: gieo ca tiền, gieo ca trụ nóng, rồi pairwise tới khi phủ hết cặp. */
export function generateRows(tree, { candidates }) {
  const factors = buildFactors(tree);
  const violation = makeChecker(tree, factors);
  const rnd = mulberry32(tree.seed);
  const all = validPairs(factors, violation);
  const uncovered = new Set(all);
  const rows = [];
  const take = (row, seededBy) => {
    rows.push({ row, seededBy });
    for (const p of rowPairs(factors, row)) uncovered.delete(p);
  };
  const lv = (fid) => factors.find((f) => f.id === fid).levels;
  // 1. Rủi ro tiền: sự kiện [tiền] × kết thúc [tiền], rồi "không có" × kết thúc [tiền].
  const moneyEv = lv('event').filter((l) => l.moneyRisk);
  const moneyEnd = lv('ending').filter((l) => l.moneyRisk);
  const moneySeeds = [];
  for (const e of [...moneyEv, { id: 'none' }])
    for (const d of moneyEnd) {
      const fixed = { event: e.id, ending: d.id };
      if (violation(fixed)) continue;
      moneySeeds.push(fixed);
    }
  for (const fixed of moneySeeds) {
    const row = bestOf(candidates, factors, fixed, uncovered, violation, rnd);
    if (!row) throw new Error(`không dựng được ca tiền ${JSON.stringify(fixed)}`);
    take(row, 'money');
  }
  // 2. Trụ nóng tải cao: dự đoán trụ ≥ 55 °C và công suất giảm.
  for (const s of tree.seeds.hotStation) {
    const fixed = { ...s, event: 'hot-station' };
    const accept = (row) => expectHot(tree, factors, row).limitingCode;
    const row = bestOf(candidates, factors, fixed, uncovered, violation, rnd, accept);
    if (!row) throw new Error(`không dựng được ca trụ nóng ≥ 55 °C ${JSON.stringify(s)}`);
    take(row, 'hot');
  }
  // 3. Pairwise tham lam.
  while (uncovered.size) {
    const list = [...uncovered];
    let best = null;
    let bestGain = 0;
    for (let c = 0; c < candidates; c++) {
      const [a, b] = list[Math.floor(rnd() * list.length)].split('|').map((x) => x.split('='));
      const row = complete(factors, { [a[0]]: a[1], [b[0]]: b[1] }, uncovered, violation, rnd);
      if (!row) continue;
      const g = gain(factors, row, uncovered);
      if (g > bestGain) {
        bestGain = g;
        best = row;
      }
    }
    if (!best) throw new Error(`còn ${uncovered.size} cặp không phủ được: ${list.slice(0, 5)}`);
    take(best, 'pairwise');
  }
  return { factors, violation, rows, pairsTotal: all.length, pairs: all, moneySeeds };
}

function expectHot(tree, factors, row) {
  const b = baseCase(tree, factors, row);
  const endSoc = midEnding(row.ending) ? endTrigger(b.soc) : b.soc.target;
  return trace(b, {
    ambientC: tree.params.hotAmbientC,
    startTempC: tree.params.normalAmbientC,
    endSoc,
  });
}

// ── Bước chạy và kỳ vọng ────────────────────────────────────────────────────
const midEnding = (id) => ['local', 'remote', 'unplug', 'fault', 'budget'].includes(id);
const endTrigger = (soc) => Math.round(soc.from + ((soc.target - soc.from) * 2) / 3);
const thirdTrigger = (soc) => Math.round(soc.from + (soc.target - soc.from) / 3);

const REF = {
  stm: 'apps/csms/src/sessions/session-state-machine.ts',
  offline: 'apps/csms/src/sessions/sessions.service.ts:751',
  replay: 'apps/csms/src/reconciliation/reconciliation.service.ts:326',
  settle: 'apps/csms/src/sessions/charge-settlement.service.ts:245-254',
  debit: 'apps/csms/src/billing/credit-ledger.service.ts:213-216',
  appStop: 'apps/csms/src/sessions/driver-charging.service.ts:790',
  cutoff: 'apps/csms/src/sessions/rfid-credit-protection.ts:135',
  stopJob: 'apps/csms/src/sessions/rfid-credit-protection.ts:182-184',
  noFunds: 'apps/csms/src/sessions/sessions.service.ts:339-342',
  nearlyFull: 'apps/csms/src/console/telemetry.ts:92',
  limiting: 'apps/csms/src/console/telemetry.ts:95',
  sharing: 'apps/csms/src/console/telemetry.ts:102',
  idle: 'apps/csms/src/sessions/idle-window.ts',
};

const vn = (x) => String(r1(x)).replace('.', ',');
const dong = (x) => `${String(x).replace(/\B(?=(\d{3})+$)/g, '.')} đ`;

/**
 * Kỳ vọng phí chiếm chỗ: `runner` = chạy bằng runner ở ×hmiSpeed; `realTime` = để súng cắm idleMin phút
 * giờ thật. Ca mất mạng qua lúc kết thúc không có `realTime`: chờ giờ thật thì trụ đã nối lại trước khi rút.
 */
function idleFeeExpect(P, row, { ch, end, lastSoc, drop }) {
  const common = { gunType: ch.gunType, soc: lastSoc, stopReason: end.reason };
  const real = (simMin) => simMin / P.hmiSpeed;
  const through = !!drop?.throughEnd;
  const offline = (from) =>
    through ? { from, to: from + (drop.seconds + P.retrySec) / 60 } : null;
  if (row.ending === 'suspend-idle')
    return {
      runner: idleExpectation({
        ...common,
        stopMin: real(P.idleMin),
        offline: offline(real(P.drop.throughIdleAfterMin)),
      }),
      ...(through ? {} : { realTime: idleExpectation({ ...common, stopMin: P.idleMin }) }),
    };
  if (row.ending === 'fault')
    return {
      runner: idleExpectation({
        ...common,
        stopMin: 0,
        suspended: false,
        after: 'Faulted',
        offline: offline(-1),
      }),
    };
  return null;
}

/** Thời gian sạc tới mục tiêu theo simulateCharge (bước mặc định 1 s), không sự kiện. */
const exactMinutes = (b) =>
  simulateCharge({ ...b.args, offeredKw: b.ch.ratedKw, fromSoc: b.soc.from, toSoc: b.soc.target })
    .minutes;

/** Một ca đầy đủ từ tổ hợp. */
export function buildCase(tree, factors, { row, seededBy }, index) {
  const P = tree.params;
  const lv = (fid) => factors.find((f) => f.id === fid).levels.find((l) => l.id === row[fid]);
  const b = baseCase(tree, factors, row);
  const { ch, soc } = b;
  const ev = lv('event');
  const end = lv('ending');
  const dc = ch.kind === 'dc';
  const hot = row.event === 'hot-station';
  const ambientC = hot ? P.hotAmbientC : P.normalAmbientC;
  // Profile: 50 % công suất đầu phiên dự kiến, làm tròn 1 kW.
  const profileKw =
    row.event === 'profile'
      ? Math.max(
          1,
          Math.round(chargePower({ ...b.args, soc: soc.from, offeredKw: ch.ratedKw }).kw * 0.5),
        )
      : null;
  const mid = midEnding(row.ending);
  const endSoc = mid ? endTrigger(soc) : soc.target;
  // Vết không nhiệt (môi trường thường) để đổi SoC → phút (trụ AC không gửi SoC).
  const base0 = { ambientC: P.normalAmbientC, startTempC: P.normalAmbientC, endSoc: soc.target };
  const noProfile = trace(b, base0);
  // Profile gửi ở SoC from + 1 (TxProfile cần transactionId), áp từ phút đó.
  const profile = profileKw ? { atMin: noProfile.minAt(soc.from + 1), kw: profileKw } : null;
  const plain = profile ? trace(b, { ...base0, profile }) : noProfile;
  const at = (x) => (dc ? { soc: x } : { simMin: r1(plain.minAt(x)) });
  const deadline = (min) => Math.ceil(min * 2 + 60);
  const steps = [];
  const add = (when, action, args, waitMin) =>
    steps.push({ at: when, action, args, timeoutSimMin: deadline(waitMin) });
  if (hot) add('start', 'ambient', { value: P.hotAmbientC }, 0);
  add(
    'start',
    'plug',
    {
      connector: 1,
      vehicle: row.vehicle,
      soc: soc.from,
      sohPct: b.bat.sohPct,
      batteryTempC: b.bat.batteryTempC,
      targetSoc: soc.target,
      onFull: row.ending === 'full-stop' ? 'stop' : 'suspend',
    },
    0,
  );
  add('start', 'swipe', { connector: 1, card: P.card }, 0);
  if (row.event === 'profile')
    add(
      at(soc.from + 1),
      'csms.setChargingProfile',
      { connector: 1, limitW: profileKw * 1000 },
      noProfile.minAt(soc.from + 1),
    );
  if (row.event === 'gun2') {
    const x = thirdTrigger(soc);
    const g = P.secondGun;
    add(
      { soc: x },
      'plug',
      { connector: 2, vehicle: g.vehicle, soc: g.soc, targetSoc: g.targetSoc, onFull: 'stop' },
      plain.minAt(x),
    );
    add({ soc: x }, 'swipe', { connector: 2, card: g.card }, plain.minAt(x));
  }
  const dropArgs = (seconds) => ({ seconds });
  const offlineSimMin = (seconds) => [
    r1((seconds * P.hmiSpeed) / 60),
    r1(((seconds + P.retrySec) * P.hmiSpeed) / 60),
  ];
  let drop = null;
  if (row.event === 'drop-reconnect') {
    const when = row.ending === 'full-stop' ? { simMin: 2 } : at(thirdTrigger(soc));
    const wMin = row.ending === 'full-stop' ? 2 : plain.minAt(thirdTrigger(soc));
    add(when, 'drop', dropArgs(P.drop.seconds), wMin);
    drop = {
      seconds: P.drop.seconds,
      simMinAtX20: offlineSimMin(P.drop.seconds),
      throughEnd: false,
    };
  }
  const endAt = (base) => (row.event === 'drop-reconnect' ? { ...base, net: 'online' } : base);
  const idleAt = { status: 'SuspendedEV', simMin: P.idleMin };
  const endWait = mid ? plain.minAt(endSoc) + 35 : plain.minutes + P.idleMin + 35;
  if (row.event === 'drop-through-end') {
    if (row.ending === 'suspend-idle') {
      add(
        { status: 'SuspendedEV', simMin: P.drop.throughIdleAfterMin },
        'drop',
        dropArgs(P.drop.throughIdleSeconds),
        plain.minutes + P.drop.throughIdleAfterMin,
      );
      add({ ...idleAt, net: 'offline' }, 'unplug', { connector: 1 }, endWait);
      drop = {
        seconds: P.drop.throughIdleSeconds,
        simMinAtX20: offlineSimMin(P.drop.throughIdleSeconds),
        throughEnd: true,
      };
    } else if (row.ending === 'full-stop') {
      // Đuôi đường cong chậm: rớt mạng ở SoC mục tiêu − 1 (DC) hoặc 8 phút trước khi đầy (AC).
      const tail = plain.minutes - plain.minAt(soc.target - 1);
      const lead = Math.min(P.drop.throughFullBeforeMin, plain.minutes - 1);
      const when = dc && tail < 18 ? { soc: soc.target - 1 } : { simMin: r1(plain.minutes - lead) };
      add(when, 'drop', dropArgs(P.drop.seconds), plain.minutes);
      drop = {
        seconds: P.drop.seconds,
        simMinAtX20: offlineSimMin(P.drop.seconds),
        throughEnd: true,
      };
    } else {
      add(at(endSoc), 'drop', dropArgs(P.drop.seconds), plain.minAt(endSoc));
      drop = {
        seconds: P.drop.seconds,
        simMinAtX20: offlineSimMin(P.drop.seconds),
        throughEnd: true,
      };
    }
  }
  const endWhen = row.event === 'drop-through-end' ? { net: 'offline' } : endAt(at(endSoc));
  const endStep = {
    local: ['stop', { connector: 1 }],
    remote: ['csms.remoteStop', { connector: 1 }],
    unplug: ['unplug', { connector: 1 }],
    fault: ['fault', { connector: 1, errorCode: P.faultCode }],
    budget: ['csms.budgetStop', { connector: 1 }],
  }[row.ending];
  if (endStep) add(endWhen, endStep[0], endStep[1], plain.minAt(endSoc) + (drop ? 35 : 0));
  if (row.ending === 'suspend-idle' && row.event !== 'drop-through-end')
    add(endAt(idleAt), 'unplug', { connector: 1 }, endWait);
  const cleanup = [];
  if (row.event === 'gun2')
    cleanup.push(
      { action: 'stop', args: { connector: 2 } },
      { action: 'unplug', args: { connector: 2 } },
    );
  if (row.ending === 'fault') cleanup.push({ action: 'clearfault', args: { connector: 1 } });
  cleanup.push({ action: 'unplug', args: { connector: 1 } });
  if (hot) cleanup.push({ action: 'ambient', args: { value: P.normalAmbientC } });

  // Kỳ vọng phía trụ.
  const ht = hot ? trace(b, { ambientC, startTempC: P.normalAmbientC, endSoc }) : null;
  const full = row.ending === 'full-stop' || row.ending === 'suspend-idle';
  const chain = ['Preparing', 'Charging'];
  if (row.ending === 'suspend-idle') chain.push('SuspendedEV');
  chain.push('Finishing');
  if (row.ending === 'fault') chain.push('Faulted');
  if (row.ending === 'unplug' || row.ending === 'suspend-idle') chain.push('Available');
  const station = {
    stopReason: end.reason,
    statusChain: chain,
    limitedByStart: noProfile.first.limitedBy,
    ...(full
      ? { kwh: r3((usableKwh(b.vehicle, b.bat.sohPct) * (soc.target - soc.from)) / 100) }
      : {}),
    ...(row.event === 'none' && row.ending === 'full-stop'
      ? { chargeMinutes: r1(exactMinutes(b)), tolerance: 0.03 }
      : {}),
    ...(row.event === 'gun2' ? { offeredDropsAfterGun2: true } : {}),
    ...(profileKw ? { offeredMaxW: profileKw * 1000 } : {}),
    ...(hot
      ? { temperatureRises: true, predictedMaxTempC: r1(ht.maxTemp), powerDrops: ht.powerDrops }
      : {}),
    ...(drop
      ? {
          replay: {
            meterLoss: 'floor(n × 0.25)',
            stopWhileOffline: drop.throughEnd,
          },
        }
      : {}),
  };
  // Kỳ vọng phía CSMS / tiền: chữ, mỗi dòng có nguồn.
  const csms = [];
  const s5 = row.ending === 'suspend-idle' ? ' (qua paused #5 khi SuspendedEV)' : '';
  if (!drop)
    csms.push(
      `Phiên: active${s5} → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — ${REF.stm}:75-96`,
    );
  else if (!drop.throughEnd)
    csms.push(
      `Phiên: active → orphaned khi socket đóng (#13, ${REF.offline}) → active khi có bản tin live (#18) → closed → reconciled/review — ${REF.stm}:88-95`,
    );
  else
    csms.push(
      `Phiên: active/paused → orphaned (#13/#14, ${REF.offline}); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — ${REF.stm}:88-93`,
    );
  if (drop) {
    csms.push(
      `reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — ${REF.replay}`,
    );
    csms.push(
      'MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263',
    );
  }
  csms.push(
    `Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — ${REF.settle}; đúng một session_debit — ${REF.debit}`,
  );
  const idleFee = idleFeeExpect(P, row, { ch, end, lastSoc: dc ? endSoc : null, drop });
  if (row.ending === 'suspend-idle') {
    const { runner, realTime } = idleFee;
    const why = drop?.throughEnd
      ? 'StopTransaction gửi bù sau khi nối lại'
      : `${P.idleMin} phút mô phỏng chỉ là ${vn(P.idleMin / P.hmiSpeed)} phút giờ thật; CSMS đếm theo giờ nhận bản tin, không theo giờ mô phỏng`;
    csms.push(
      `Phí chiếm chỗ, chạy bằng runner ở ×${P.hmiSpeed}: ${dong(runner.vnd)}, lý do ${runner.reason} (${why}) — ${REF.idle}`,
    );
    if (realTime)
      csms.push(
        `Phí chiếm chỗ, để súng cắm ${P.idleMin} phút giờ thật sau SuspendedEV rồi mới rút: ${dong(realTime.vnd)} (tính ${realTime.minutes} phút, đếm từ ${realTime.minutes === P.idleMin ? 'lúc nhận SuspendedEV vì SoC cuối ≥ 99' : 'SuspendedEV + 10 phút vì SoC cuối < 99 hoặc trụ không gửi SoC'}), dòng sổ cái idle_fee riêng — ${REF.idle}`,
      );
  }
  if (row.ending === 'fault')
    csms.push(
      `Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ ${dong(idleFee.runner.vnd)}, lý do ${idleFee.runner.reason} — ${REF.idle}`,
    );
  if (row.ending === 'remote')
    csms.push(
      `Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — ${REF.appStop}; trụ trả Stop reason Remote`,
    );
  if (row.ending === 'budget')
    csms.push(
      `Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — ${REF.cutoff}, ${REF.stopJob} (hoặc insufficient_credit lúc bắt đầu — ${REF.noFunds}); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote`,
    );
  const codes = [];
  if (row.event === 'gun2') codes.push(`station_sharing_power (${REF.sharing})`);
  if (hot && ht.limitingCode) codes.push(`station_limiting_power (${REF.limiting})`);
  const nf = trace(b, { ambientC, startTempC: P.normalAmbientC, endSoc, profile }).nearlyFull;
  if (nf)
    codes.push(
      `battery_nearly_full (${REF.nearlyFull}; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)`,
    );
  if (codes.length) csms.push(`power_limit_reason dự kiến: ${codes.join(', ')}`);
  const tcs = [
    ...(tree.knownTc[`event:${row.event}`] ?? []),
    ...(tree.knownTc[`ending:${row.ending}`] ?? []),
  ];
  return {
    id: `KB-${String(index + 1).padStart(2, '0')}`,
    seededBy,
    moneyRisk: !!(ev.moneyRisk || end.moneyRisk),
    levels: Object.fromEntries(factors.map((f) => [f.id, row[f.id]])),
    charger: {
      model: ch.model,
      series: ch.series,
      spec: ch.spec,
      kind: ch.kind,
      ratedKw: ch.ratedKw,
      guns: ch.guns,
    },
    idTag: CARDS[P.card],
    ...(drop ? { drop } : {}),
    predicted: {
      minutes: r1(mid ? plain.minAt(endSoc) : plain.minutes),
      offeredStartKw: r1(noProfile.first.powerOfferedKw),
      kwStart: r1(noProfile.first.kw),
    },
    steps,
    cleanup,
    expect: { station, csms, ...(idleFee ? { idleFee } : {}) },
    tc: tcs,
  };
}

/** Tập --quick: ít ca nhất phủ mọi mức điểm 5 và 6, có ít nhất một ca "không có" + "đầy → Stop". */
export function quickSet(cases) {
  const need = new Set(['ev:none+end:full-stop']);
  for (const c of cases) need.add(`ev:${c.levels.event}`).add(`end:${c.levels.ending}`);
  const tags = (c) => [
    `ev:${c.levels.event}`,
    `end:${c.levels.ending}`,
    ...(c.levels.event === 'none' && c.levels.ending === 'full-stop'
      ? ['ev:none+end:full-stop']
      : []),
  ];
  const cost = (c) => c.predicted.minutes + (c.levels.ending === 'suspend-idle' ? 75 : 0);
  const out = [];
  while (need.size) {
    let best = null;
    for (const c of cases) {
      if (out.includes(c.id)) continue;
      const g = tags(c).filter((t) => need.has(t)).length;
      if (!g) continue;
      if (!best || g > best.g || (g === best.g && cost(c) < best.cost))
        best = { c, g, cost: cost(c) };
    }
    out.push(best.c.id);
    for (const t of tags(best.c)) need.delete(t);
  }
  return out.sort();
}

/** Toàn bộ catalog (thử 50 rồi 200 ứng viên mỗi vòng nếu vượt trần). */
export function buildCatalog(tree) {
  const tries = [];
  let gen = null;
  for (const n of tree.candidates) {
    gen = generateRows(tree, { candidates: n });
    tries.push({ candidates: n, cases: gen.rows.length });
    if (gen.rows.length <= tree.caseRange[1]) break;
  }
  const { factors, rows, pairsTotal, violation } = gen;
  if (rows.length > tree.caseRange[1])
    throw new Error(
      `vượt ${tree.caseRange[1]} ca: ${JSON.stringify(tries)} — dừng lại, hỏi người giao việc`,
    );
  const cases = rows.map((r, i) => buildCase(tree, factors, r, i));
  // Tổ hợp bị loại (đếm trên tích Đề-các đầy đủ) theo lý do.
  const excluded = {};
  const ids = factors.map((f) => f.levels.map((l) => l.id));
  const walk = (i, row) => {
    if (i === factors.length) {
      const v = violation(row);
      if (v) excluded[v.id] = (excluded[v.id] ?? 0) + 1;
      return;
    }
    for (const id of ids[i]) walk(i + 1, { ...row, [factors[i].id]: id });
  };
  walk(0, {});
  const order = tree.constraints.map((c) => c.id);
  const total = ids.reduce((n, l) => n * l.length, 1);
  const covered = new Set(cases.flatMap((c) => rowPairs(factors, c.levels)));
  const hot = cases.filter((c) => c.levels.event === 'hot-station');
  return {
    note: 'Sinh tự động bởi simulator/d1-hmi/scenarios/generate.mjs từ tree.json. Không sửa tay.',
    seed: tree.seed,
    candidates: tries.at(-1).candidates,
    tries,
    stats: {
      cases: cases.length,
      bySeed: {
        money: cases.filter((c) => c.seededBy === 'money').length,
        hot: cases.filter((c) => c.seededBy === 'hot').length,
        pairwise: cases.filter((c) => c.seededBy === 'pairwise').length,
      },
      moneyRisk: cases.filter((c) => c.moneyRisk).length,
      pairsCovered: covered.size,
      pairsTotal,
      combinations: total,
      excluded: Object.entries(excluded)
        .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
        .map(([id, count]) => ({
          id,
          count,
          reason: tree.constraints.find((c) => c.id === id).reason,
        })),
      hotStation: {
        cases: hot.length,
        reach55: hot.filter((c) => c.expect.station.powerDrops).length,
      },
    },
    factors: factors.map((f) => ({
      id: f.id,
      label: f.label,
      levels: f.levels.map((l) => ({
        id: l.id,
        label: l.label,
        ...(l.moneyRisk ? { moneyRisk: true } : {}),
      })),
    })),
    quick: quickSet(cases),
    cases,
  };
}

/** Hai file sinh ra. catalog.json định dạng bằng prettier (cấu hình repo) để CI format:check khớp. */
export async function outputs(tree = readTree()) {
  const catalog = buildCatalog(tree);
  const prettier = await import('prettier');
  const options = (await prettier.resolveConfig(PATHS.catalog)) ?? {};
  return {
    catalog: await prettier.format(JSON.stringify(catalog), { ...options, parser: 'json' }),
    doc: renderDoc(catalog),
  };
}

/** Tên các file lệch với đầu ra (bỏ qua khác biệt CRLF/LF); rỗng = khớp. */
export function mismatches(out, paths = PATHS) {
  const same = (path, text) => {
    try {
      return lf(readFileSync(path, 'utf8')) === text;
    } catch {
      return false;
    }
  };
  return [
    ['catalog.json', paths.catalog, out.catalog],
    ['KICH-BAN-SIMULATOR-T251.md', paths.doc, out.doc],
  ]
    .filter(([, p, t]) => !same(p, t))
    .map(([name]) => name);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
  // --tree / --catalog / --doc: đường dẫn khác (cho test); mặc định là file trong repo.
  const paths = {
    catalog: opt('--catalog') ?? PATHS.catalog,
    doc: opt('--doc') ?? PATHS.doc,
  };
  const out = await outputs(readTree(opt('--tree') ?? PATHS.tree));
  if (argv.includes('--check')) {
    const bad = mismatches(out, paths);
    if (bad.length) {
      console.error(`Lệch với tree.json: ${bad.join(', ')} — chạy generate.mjs rồi commit.`);
      process.exit(1);
    }
    console.log('catalog.json và tài liệu khớp tree.json');
  } else {
    writeFileSync(paths.catalog, out.catalog);
    writeFileSync(paths.doc, out.doc);
    const s = JSON.parse(out.catalog).stats;
    console.log(
      `${s.cases} ca (tiền ${s.bySeed.money}, nóng ${s.bySeed.hot}, pairwise ${s.bySeed.pairwise}); cặp ${s.pairsCovered}/${s.pairsTotal}`,
    );
  }
}
