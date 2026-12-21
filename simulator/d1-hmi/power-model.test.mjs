// T251 / ADR-0032 — mô hình công suất: khớp nguồn, pin chai, nhiệt độ, dòng súng, chia công suất trụ.
// Số mong đợi do người giao việc tính bằng bản nháp (bước 1 s); sai số cho phép ±3 %. Lệch hơn thì báo
// lại, không chỉnh số mong đợi.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARGER_MODELS,
  VEHICLES,
  allocateOffered,
  chargePower,
  chargerDerate,
  chargerLimits,
  compatible,
  interpolate,
  nextStationTemp,
  simulateCharge,
  tempFactor,
  usableKwh,
  validateCharger,
  vehicleAcceptKw,
  vehicleById,
  vehicleByModel,
} from './power-model.mjs';

const near = (actual, expected, tol = 0.03, label = '') =>
  assert.ok(
    Math.abs(actual - expected) <= Math.abs(expected) * tol,
    `${label}: ${actual} lệch ${expected} quá ${tol * 100}%`,
  );
const vf8 = vehicleById('vf8');
const ioniq5 = vehicleById('ioniq5');
const run = (id, fromSoc, toSoc, extra = {}) =>
  simulateCharge({ vehicle: vehicleById(id), batteryTempC: 30, fromSoc, toSoc, ...extra });

test('JSON: 8 mẫu xe khớp seed, 8 model trụ khớp migration 0034 + 0053', () => {
  assert.deepEqual(
    VEHICLES.map((v) => v.id),
    ['vf3', 'vf5', 'vf8', 'atto3', 'ioniq5', 'vf6', 'ex2', 'm6'],
  );
  assert.equal(vehicleByModel('VinFast', 'VF 8 Plus'), vf8);
  assert.equal(vehicleByModel('Hyundai', 'Ioniq 5'), ioniq5);
  assert.equal(vehicleByModel('Nissan', 'Leaf'), null);
  assert.deepEqual(
    CHARGER_MODELS.map((m) => [m.code, m.ratedKw, m.gunMaxA, m.minV, m.maxV]),
    [
      ['RHDC60K-D1', 60, 200, 150, 1000],
      ['RHDC80K-D1', 80, 200, 150, 1000],
      ['RHDC120K-D1', 120, 250, 150, 1000],
      ['RHDC160K-D1', 160, 250, 150, 1000],
      ['RHDC60K-YJ-EU', 60, 200, 200, 1000],
      ['RHDC80K-YJ-EU', 80, 200, 200, 1000],
      ['RHDC120K-YJ-EU', 120, 200, 200, 1000],
      ['RHDC160K-YJ-EU', 160, 200, 200, 1000],
    ],
  );
});

test('5a khớp nguồn: SoH 100, 30 °C, trụ không giới hạn', () => {
  near(run('vf3', 10, 70).minutes, 35.0, 0.03, 'vf3');
  near(run('vf5', 10, 70).minutes, 32.4, 0.03, 'vf5');
  near(run('vf8', 10, 80).minutes, 41.6, 0.03, 'vf8');
  near(run('atto3', 10, 80).minutes, 34.4, 0.03, 'atto3');
  near(run('ioniq5', 10, 80).minutes, 15.7, 0.03, 'ioniq5');
  near(run('vf6', 10, 70).minutes, 25.2, 0.03, 'vf6 10–70');
  near(run('vf6', 10, 80).minutes, 33.3, 0.03, 'vf6 10–80');
  near(run('ex2', 10, 80).minutes, 28.1, 0.03, 'ex2 10–80');
  near(run('ex2', 30, 80).minutes, 20.9, 0.03, 'ex2 30–80');
  near(run('m6', 30, 80).minutes, 30.8, 0.03, 'm6 30–80');
});

test('5b pin chai: vf8 10–80 % lâu dần theo SoH 100/90/80/70', () => {
  const minutes = [100, 90, 80, 70].map((sohPct) => run('vf8', 10, 80, { sohPct }).minutes);
  [41.6, 45.3, 50.4, 58.0].forEach((e, i) => near(minutes[i], e, 0.03, `SoH ${100 - i * 10}`));
  for (let i = 1; i < minutes.length; i++) assert.ok(minutes[i] > minutes[i - 1]);
});

test('5c trụ là nút thắt: pin chai đầy NHANH hơn và nhận ít kWh hơn', () => {
  const fresh = run('vf8', 20, 60, { offeredKw: 30 });
  const worn = run('vf8', 20, 60, { offeredKw: 30, sohPct: 70 });
  near(fresh.minutes, 70.2, 0.03, 'SoH 100');
  near(worn.minutes, 49.1, 0.03, 'SoH 70');
  assert.ok(worn.minutes < fresh.minutes);
  assert.ok(worn.kwh < fresh.kwh);
});

test('5d nhiệt độ pin: vf8 10–80 % ở 5 / 30 / 47 °C', () => {
  near(run('vf8', 10, 80, { batteryTempC: 5 }).minutes, 79.2, 0.03, '5 °C');
  near(run('vf8', 10, 80, { batteryTempC: 30 }).minutes, 41.6, 0.03, '30 °C');
  near(run('vf8', 10, 80, { batteryTempC: 47 }).minutes, 61.1, 0.03, '47 °C');
});

test('5e giới hạn dòng súng ở SoC 50 (model trụ từ danh mục)', () => {
  const at = (vehicle, code) => {
    const m = chargerLimits(code);
    return chargePower({
      vehicle,
      soc: 50,
      current: 'dc',
      offeredKw: m.ratedKw,
      gunMaxA: m.gunMaxA,
    });
  };
  const a = at(vf8, 'RHDC120K-D1');
  near(a.kw, 96, 0.03, 'vf8 120K');
  assert.equal(a.limitedBy, 'vehicle');
  const b = at(vf8, 'RHDC160K-D1');
  near(b.kw, 96, 0.03, 'vf8 160K');
  assert.equal(b.limitedBy, 'vehicle');
  const yj = at(vf8, 'RHDC120K-YJ-EU');
  near(yj.kw, 80.6, 0.03, 'vf8 120K-YJ-EU');
  assert.equal(yj.limitedBy, 'gun_current');
  const c = at(ioniq5, 'RHDC120K-D1');
  assert.equal(c.kw, 120);
  assert.equal(c.limitedBy, 'charger');
  const d = at(ioniq5, 'RHDC160K-D1');
  assert.equal(d.kw, 160);
  assert.equal(d.limitedBy, 'charger');
  // a = kW / V, áp pin tăng theo SoC.
  near(a.a, (a.kw * 1000) / a.v, 1e-9, 'dòng');
  near(a.a, 238.2, 0.03, 'dòng vf8 trên RHDC120K-D1');
  // Súng 200 A là nút thắt: dòng chạm đúng trần súng.
  near(yj.a, 200, 1e-9, 'dòng súng YJ-EU');
});

test('5f chia công suất trụ 120 kW, hai súng', () => {
  const guns = [{ id: 1 }, { id: 2 }];
  const s1 = { gunId: 1, startedAt: 1 };
  const s2 = { gunId: 2, startedAt: 2 };
  const kw = (r) => r.map((x) => x.offeredKw);
  assert.deepEqual(kw(allocateOffered({ ratedKw: 120, guns, sessions: [s1] })), [120]);
  assert.deepEqual(kw(allocateOffered({ ratedKw: 120, guns, sessions: [s1, s2] })), [60, 60]);
  assert.deepEqual(
    kw(allocateOffered({ ratedKw: 120, guns, sessions: [s1], strategy: 'static' })),
    [60],
  );
  // Thứ tự mảng không phải thứ tự bắt đầu: phiên súng 2 bắt đầu trước.
  const fc = allocateOffered({
    ratedKw: 120,
    guns,
    sessions: [
      { gunId: 1, startedAt: 5, demandKw: 96 },
      { gunId: 2, startedAt: 3, demandKw: 80.6 },
    ],
    strategy: 'first_come',
  });
  assert.equal(fc[0].gunId, 1);
  near(fc[0].offeredKw, 39.4, 1e-9, 'phiên sau');
  near(fc[1].offeredKw, 80.6, 1e-9, 'phiên trước');
  assert.deepEqual(allocateOffered({ ratedKw: 120, guns, sessions: [] }), []);
  for (const strategy of ['equal_active', 'static', 'first_come']) {
    const total = allocateOffered({ ratedKw: 120, guns, sessions: [s1, s2], strategy }).reduce(
      (t, x) => t + x.offeredKw,
      0,
    );
    assert.ok(total <= 120, strategy);
  }
});

test('first_come: startedAt là số mili giây, sai kiểu thì ném lỗi; xếp theo giờ bắt đầu, không theo mảng', () => {
  const guns = [{ id: 1 }, { id: 2 }];
  const t0 = Date.UTC(2026, 11, 17, 8, 0, 0);
  const fc = (sessions) =>
    allocateOffered({ ratedKw: 120, guns, sessions, strategy: 'first_come' });
  const [later, earlier] = fc([
    { gunId: 1, startedAt: t0 + 60_000, demandKw: 100 },
    { gunId: 2, startedAt: t0, demandKw: 100 },
  ]);
  assert.deepEqual(earlier, { gunId: 2, offeredKw: 100, availableKw: 120 });
  assert.deepEqual(later, { gunId: 1, offeredKw: 20, availableKw: 20 });
  for (const startedAt of ['2026-12-17T08:00:00Z', NaN, undefined, Infinity])
    assert.throws(
      () =>
        fc([
          { gunId: 1, startedAt: t0 },
          { gunId: 2, startedAt },
        ]),
      /first_come cần startedAt là số mili giây/,
      String(startedAt),
    );
  // Hai cách chia còn lại không cần startedAt.
  for (const strategy of ['equal_active', 'static'])
    assert.equal(
      allocateOffered({ ratedKw: 120, guns, sessions: [{ gunId: 1 }], strategy })[0].gunId,
      1,
    );
});

test('công suất cấp = 0 hợp lệ: profile cắt về 0, first_come hết phần cho phiên sau', () => {
  const base = { vehicle: vf8, soc: 50, current: 'dc', offeredKw: 120, gunMaxA: 200 };
  const p = chargePower({ ...base, profileCapKw: 0 });
  assert.deepEqual([p.kw, p.a, p.limitedBy], [0, 0, 'profile']);
  const [, second] = allocateOffered({
    ratedKw: 120,
    guns: [{ id: 1 }, { id: 2 }],
    sessions: [
      { gunId: 1, startedAt: 1 },
      { gunId: 2, startedAt: 2, demandKw: 50 },
    ],
    strategy: 'first_come',
  });
  assert.equal(second.offeredKw, 0);
  const c = chargePower({ ...base, offeredKw: second.offeredKw });
  assert.deepEqual([c.kw, c.a, c.limitedBy], [0, 0, 'charger']);
  assert.equal(chargePower({ ...base, gunMaxKw: 0 }).limitedBy, 'gun_power');
  assert.throws(() => chargePower({ ...base, gunMaxA: 0 }), /gunMaxA/);
  assert.throws(() => chargePower({ ...base, offeredKw: -1 }), /offeredKw/);
  assert.throws(() => chargePower({ ...base, profileCapKw: NaN }), /profileCapKw/);
});

test('model trụ: alias D1-120 dùng giới hạn RHDC120K-D1, model lạ không giới hạn dòng', () => {
  const alias = chargerLimits('D1-120');
  assert.equal(alias.code, 'RHDC120K-D1');
  assert.equal(alias.gunMaxA, 250);
  assert.equal(alias.ratedKw, 120);
  assert.equal(chargerLimits('DC-120').gunMaxA, Infinity);
  assert.equal(chargerLimits(undefined).gunMaxA, Infinity);
  for (const m of CHARGER_MODELS)
    assert.match(
      m.source,
      m.series === 'D1' ? /manual Ruihua D1 V1\.1, mục 1\.4/i : /catalogue Ruihua 2026, trang 15/i,
    );
  assert.equal(alias.sourceNote, undefined);
  const codes = CHARGER_MODELS.flatMap((m) => [m.code, ...(m.aliases ?? [])]);
  assert.equal(new Set(codes).size, codes.length);
});

test('AC: điện áp theo trần súng, không theo phần đã chia; vf8 ở súng 22 kW nhận 11 kW', () => {
  const ac = { vehicle: vf8, soc: 50, current: 'ac' };
  const shared = chargePower({ ...ac, gunMaxKw: 11, offeredKw: 5.5 });
  assert.equal(shared.v, 400);
  assert.equal(shared.kw, 5.5);
  assert.equal(shared.limitedBy, 'charger');
  assert.equal(chargePower({ ...ac, gunMaxKw: 7, offeredKw: 7 }).v, 230);
  const full = chargePower({ ...ac, gunMaxKw: 22, offeredKw: 22, gunMaxA: 32 });
  assert.equal(full.kw, 11);
  assert.equal(full.limitedBy, 'vehicle');
  assert.equal(vehicleAcceptKw({ ...ac, vehicle: vehicleById('vf3') }), 0);
});

test('5g biên, tương thích và lỗi đầu vào', () => {
  const pts = [
    [0, 10],
    [50, 20],
    [100, 0],
  ];
  assert.equal(interpolate(pts, 0), 10);
  assert.equal(interpolate(pts, 50), 20);
  assert.equal(interpolate(pts, 25), 15);
  assert.equal(interpolate(pts, 100), 0);
  assert.equal(interpolate(pts, -5), 10);
  assert.equal(interpolate(pts, 120), 0);
  assert.equal(tempFactor(55), 0);
  assert.equal(tempFactor(-30), 0.2);
  assert.equal(vehicleAcceptKw({ vehicle: vf8, soc: 50, batteryTempC: 55, current: 'dc' }), 0);

  assert.equal(compatible(vehicleById('vf3'), { type: 'type2' }), false);
  assert.equal(compatible(vehicleById('vf3'), { kind: 'dc' }), true);
  assert.equal(compatible(ioniq5, { type: 'gbt' }), false);
  assert.equal(compatible(ioniq5, { kind: 'ac' }), true);

  const dc = { vehicle: vf8, current: 'dc' };
  assert.throws(() => vehicleAcceptKw({ ...dc, soc: 101 }), /SoC/);
  assert.throws(() => vehicleAcceptKw({ ...dc, soc: 50, sohPct: 40 }), /SoH/);
  assert.throws(() => vehicleAcceptKw({ ...dc, soc: NaN }), /SoC/);
  assert.throws(() => vehicleAcceptKw({ ...dc, soc: 50, batteryTempC: 80 }), /nhiệt độ/);
  assert.throws(() => vehicleAcceptKw({ ...dc, soc: 50, current: 'x' }), /loại dòng/);
  assert.throws(
    () => allocateOffered({ ratedKw: 120, guns: [{ id: 1 }], sessions: [], strategy: 'x' }),
    /cách chia/,
  );
  assert.throws(() => run('vf8', 80, 10), /fromSoc/);

  // Công suất 0 (pin 55 °C): dừng ngay, không lặp vô hạn.
  const stalled = run('vf8', 10, 80, { batteryTempC: 55 });
  assert.equal(stalled.stalled, true);
  assert.equal(stalled.minutes, Infinity);
  assert.equal(stalled.reachedSoc, 10);
});

test('5h bảo toàn năng lượng: kWh = dung lượng × SoH × ΔSoC (≤ 0,1 %)', () => {
  const cases = VEHICLES.map((v) => [v.id, 100, 10, 80]).concat([
    ['vf8', 80, 10, 80],
    ['vf8', 70, 20, 60],
  ]);
  for (const [id, sohPct, fromSoc, toSoc] of cases) {
    const r = run(id, fromSoc, toSoc, { sohPct });
    assert.equal(r.reachedSoc, toSoc);
    near(r.kwh, (usableKwh(vehicleById(id), sohPct) * (toSoc - fromSoc)) / 100, 0.001, id);
  }
});

test('allocateOffered chặn phiên trùng súng và súng lạ ở cả 3 cách chia', () => {
  const guns = [{ id: 1 }, { id: 2 }];
  const at = (gunId, i) => ({ gunId, startedAt: 1_000 + i });
  const many = (ids) => ids.map(at);
  for (const strategy of ['equal_active', 'static', 'first_come']) {
    const call = (sessions) => allocateOffered({ ratedKw: 60, guns, sessions, strategy });
    assert.throws(() => call(many([1, 2, 2])), /nhiều hơn một phiên/, strategy);
    for (const bad of [many([1, 2, 9]), [at('1', 0)], [{ startedAt: 1_000 }], [null]])
      assert.throws(
        () => call(bad),
        /súng không có trên trụ/,
        `${strategy} ${JSON.stringify(bad)}`,
      );
    const total = call(many([1, 2])).reduce((sum, a) => sum + a.offeredKw, 0);
    assert.ok(total <= 60, `${strategy}: tổng ${total}`);
  }
});

// ── T251 PR B: phần trụ dùng khi nối mô hình vào station.mjs ────────────────
test('availableKw: equal_active/static = offeredKw; first_come = phần còn lại trước khi phiên lấy', () => {
  const guns = [{ id: 1 }, { id: 2 }];
  const sessions = [
    { gunId: 1, startedAt: 1, demandKw: 80.6 },
    { gunId: 2, startedAt: 2, demandKw: 120 },
  ];
  for (const strategy of ['equal_active', 'static'])
    for (const a of allocateOffered({ ratedKw: 120, guns, sessions, strategy }))
      assert.equal(a.availableKw, a.offeredKw, strategy);
  const [first, second] = allocateOffered({ ratedKw: 120, guns, sessions, strategy: 'first_come' });
  assert.equal(first.availableKw, 120);
  near(second.availableKw, 39.4, 0.001, 'phần còn lại');
});

test('powerOfferedKw = min 4 giới hạn phía trụ, không tính xe', () => {
  const base = { vehicle: vf8, soc: 50, current: 'dc', offeredKw: 160, gunMaxA: 250 };
  const p = chargePower(base);
  assert.equal(p.limitedBy, 'vehicle');
  near(p.kw, 96, 0.001, 'xe nhận');
  near(p.powerOfferedKw, 100.75, 0.001, 'trụ cho phép');
  assert.equal(chargePower({ ...base, profileCapKw: 0 }).powerOfferedKw, 0);
  assert.equal(chargePower({ ...base, offeredKw: 60 }).powerOfferedKw, 60);
});

test('chargerDerate: 1 tới mốc, 0,5 ở mốc + 10, 0,2 ở mốc + 20, kẹp hai đầu', () => {
  assert.equal(chargerDerate(30), 1);
  assert.equal(chargerDerate(55), 1);
  near(chargerDerate(60), 0.75, 1e-9, '60 °C');
  assert.equal(chargerDerate(65), 0.5);
  assert.equal(chargerDerate(75), 0.2);
  assert.equal(chargerDerate(200), 0.2);
  assert.equal(chargerDerate(60, 50), 0.5);
  assert.throws(() => chargerDerate(NaN), /nội suy/);
});

test('nextStationTemp: tiến về môi trường + tải, không vượt mục tiêu, nguội không thấp hơn môi trường', () => {
  const args = { ambientC: 30, ratedKw: 120, riseC: 20, tauMin: 10 };
  let t = 30;
  for (let i = 0; i < 1000; i++) t = nextStationTemp({ ...args, tempC: t, loadKw: 120, dtSec: 30 });
  near(t, 50, 0.001, 'cân bằng đầy tải');
  // Bước rất lớn (×20) vẫn không vượt mục tiêu.
  assert.ok(nextStationTemp({ ...args, tempC: 30, loadKw: 120, dtSec: 1e6 }) <= 50);
  let cool = 60;
  for (let i = 0; i < 1000; i++) {
    const next = nextStationTemp({ ...args, tempC: cool, loadKw: 0, dtSec: 30 });
    assert.ok(next <= cool && next >= 30, `${next}`);
    cool = next;
  }
  assert.throws(() => nextStationTemp({ ...args, tempC: 30, loadKw: 0, dtSec: NaN }), /dtSec/);
});

test('model trụ: trường nhiệt có đủ, ghi giả định; model lạ dùng 55 / 20 / 10', () => {
  for (const m of CHARGER_MODELS) {
    assert.equal(m.cooling, 'forced_air');
    assert.deepEqual([m.derateStartC, m.fullLoadRiseC, m.thermalTauMin], [55, 20, 10]);
    assert.ok(m.assumed.includes('fullLoadRiseC') && m.assumed.includes('thermalTauMin'));
    assert.equal(m.assumed.includes('derateStartC'), m.series === 'YJ-EU', m.code);
  }
  const unknown = chargerLimits('AC-22');
  assert.deepEqual(
    [unknown.derateStartC, unknown.fullLoadRiseC, unknown.thermalTauMin],
    [55, 20, 10],
  );
  const good = CHARGER_MODELS[0];
  for (const [patch, re] of [
    [{ cooling: '' }, /cooling/],
    [{ derateStartC: 'x' }, /derateStartC/],
    [{ fullLoadRiseC: 0 }, /fullLoadRiseC/],
    [{ thermalTauMin: -1 }, /thermalTauMin/],
    [{ assumed: ['khongCo'] }, /assumed/],
    [{ assumed: undefined }, /assumed/],
  ])
    assert.throws(() => validateCharger({ ...good, ...patch }), re, JSON.stringify(patch));
});
