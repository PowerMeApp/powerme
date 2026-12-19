// T251 PR B — mô hình công suất nối vào trụ: xe mẫu, dòng súng, chia công suất, nhiệt độ trụ, SoC mục
// tiêu, SuspendedEV, 8 measurand, MeterValuesSampledData, evinfo. CSMS giả strictMode như
// station-spec.test.mjs. Số mong đợi do người giao việc đo bằng bản nháp; lệch quá mức cho phép thì báo
// lại, không chỉnh số mong đợi. Mỗi ca kiểm meterStop − meterStart = Wh trên trụ và tickErrors = 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import ocpp from 'ocpp-rpc';
import { parseSpec, withModel } from './model.mjs';
import { createStation } from './station.mjs';
import { parsePlugArgs } from './hmi-actions.mjs';

const { RPCServer } = ocpp;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const YJ120 = withModel(parseSpec('dc120:120/120'), 'RHDC120K-YJ-EU', 'YJ-EU');
const D1_160 = withModel(parseSpec('dc160:160/160'), 'RHDC160K-D1', 'D1');

async function fakeCsms() {
  const rx = [];
  const server = new RPCServer({ protocols: ['ocpp1.6'], strictMode: true });
  let client = null;
  let txSeq = 100;
  server.on('client', (c) => {
    client = c;
    const rec = (action, reply) => (ctx) => (rx.push({ action, params: ctx.params }), reply());
    const now = () => new Date().toISOString();
    c.handle(
      'BootNotification',
      rec('BootNotification', () => ({ status: 'Accepted', currentTime: now(), interval: 60 })),
    );
    c.handle(
      'StatusNotification',
      rec('StatusNotification', () => ({})),
    );
    c.handle(
      'Heartbeat',
      rec('Heartbeat', () => ({ currentTime: now() })),
    );
    c.handle(
      'MeterValues',
      rec('MeterValues', () => ({})),
    );
    c.handle(
      'StartTransaction',
      rec('StartTransaction', () => ({
        transactionId: ++txSeq,
        idTagInfo: { status: 'Accepted' },
      })),
    );
    c.handle(
      'StopTransaction',
      rec('StopTransaction', () => ({})),
    );
    c.handle(
      'DataTransfer',
      rec('DataTransfer', () => ({ status: 'Accepted' })),
    );
  });
  const http = await server.listen(0, '127.0.0.1');
  return {
    rx,
    server,
    url: `ws://127.0.0.1:${http.address().port}`,
    get client() {
      return client;
    },
  };
}

/** CSMS giả + một trụ đã Boot. */
async function setup(t, cpId, options = {}) {
  const csms = await fakeCsms();
  const station = createStation({ csmsUrl: csms.url, cpId, meterInterval: 1, ...options });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await waitFor(() => statuses(csms, 0).length > 0, 3000, 'Boot');
  return { csms, station };
}

async function waitFor(cond, ms, label) {
  const until = Date.now() + ms;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > until) throw new Error(`hết giờ chờ: ${label}`);
    await sleep(25);
  }
}

const conn = (station, id) => station.snapshot().connectors.find((c) => c.id === id);
const statuses = (csms, id) =>
  csms.rx
    .filter((m) => m.action === 'StatusNotification' && m.params.connectorId === id)
    .map((m) => m.params.status);
const txIdOf = (station, id) => conn(station, id).txId;
/** MeterValues của súng → [{ measurand: { value, unit, location } }]. */
function meters(csms, id) {
  return csms.rx
    .filter((m) => m.action === 'MeterValues' && m.params.connectorId === id)
    .map((m) =>
      Object.fromEntries(m.params.meterValue[0].sampledValue.map((s) => [s.measurand, s])),
    );
}
const num = (m, k) => Number(m[k].value);
/** Chờ MeterValues mới (sau `after` bản tin) thoả cond. */
async function meterWhere(csms, id, cond, ms = 4000, after = 0, label = 'MeterValues') {
  return waitFor(() => meters(csms, id).slice(after).find(cond), ms, label);
}
const near = (actual, expected, tol, label) =>
  assert.ok(
    Math.abs(actual - expected) <= Math.abs(expected) * tol,
    `${label}: ${actual} lệch ${expected} quá ${tol * 100}%`,
  );

async function plugAndStart(station, args) {
  const r = await station.act('plug', args);
  assert.equal(r.ok, true, r.message);
  const p = await station.act('password', { connector: args.connector, password: '123456' });
  assert.equal(p.ok, true, p.message);
}
/** StopTransaction của phiên trên súng → params. */
const stopOf = (csms, txId) =>
  csms.rx.find((m) => m.action === 'StopTransaction' && m.params.transactionId === txId)?.params;
const startOf = (csms, id) =>
  csms.rx.filter((m) => m.action === 'StartTransaction' && m.params.connectorId === id).at(-1)
    ?.params;

/** Dừng phiên (nếu còn), kiểm meterStop − meterStart = Wh trên trụ. */
async function finish(h, id) {
  const { csms, station } = h;
  const txId = txIdOf(station, id) ?? station.snapshot().connectors.find((c) => c.id === id).txId;
  if (conn(station, id).txActive) await station.act('stop', { connector: id });
  const start = startOf(csms, id);
  const stop = await waitFor(
    () => csms.rx.filter((m) => m.action === 'StopTransaction').at(-1)?.params,
    3000,
    'StopTransaction',
  );
  assert.ok(txId == null || stop.transactionId != null);
  assert.equal(stop.meterStop - start.meterStart, conn(station, id).wh, 'meterStop − meterStart');
  return { start, stop };
}
const noTickErrors = (station) => assert.equal(station.snapshot().tickErrors, 0, 'tickErrors');

test('parsePlugArgs: chỉ có soc là hợp lệ (xe cũ); thiếu vehicle mà có trường khác → lỗi', () => {
  const gun = { type: 'ccs2' };
  assert.deepEqual(parsePlugArgs({ connector: 1, soc: 50 }, gun), { soc: 50, ev: null });
  const old = parsePlugArgs({ connector: 1 }, gun, () => 0.5);
  assert.deepEqual(old, { soc: 40, ev: null });
  assert.match(parsePlugArgs({ connector: 1, sohPct: 90 }, gun).error, /Chọn xe mẫu/);
  const ev = parsePlugArgs({ vehicle: 'vf8', targetSoc: 15 }, gun, () => 0.999).ev;
  assert.deepEqual(
    { ...ev, vehicle: ev.vehicle.id },
    { vehicle: 'vf8', sohPct: 100, batteryTempC: 25, targetSoc: 15, onFull: 'stop' },
  );
  assert.ok(parsePlugArgs({ vehicle: 'vf8', targetSoc: 15 }, gun, () => 0.999).soc < 15);
});

test('a. RHDC120K-YJ-EU + vf8 SoC 50: 80,6 kW, 403 V, 200 A, chạm dòng súng', async (t) => {
  const h = await setup(t, 'T251-A', { spec: YJ120 });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  const m = await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  t.diagnostic(JSON.stringify(m));
  near(num(m, 'Power.Active.Import') / 1000, 80.6, 0.01, 'kW');
  near(num(m, 'Voltage'), 403, 0.01, 'V');
  near(num(m, 'Current.Import'), 200, 0.001, 'A');
  near(num(m, 'Power.Offered') / 1000, 80.6, 0.01, 'Offered kW');
  near(num(m, 'Current.Offered'), 200, 0.001, 'Offered A');
  assert.equal(conn(h.station, 1).limitedBy, 'gun_current');
  // 8 measurand, đúng thứ tự: 5 mẫu cũ rồi 3 mẫu mới; Temperature là nhiệt độ trụ, location Body.
  const last = h.csms.rx.filter((x) => x.action === 'MeterValues').at(-1).params;
  assert.deepEqual(
    last.meterValue[0].sampledValue.map((s) => [s.measurand, s.unit]),
    [
      ['Energy.Active.Import.Register', 'Wh'],
      ['SoC', 'Percent'],
      ['Power.Active.Import', 'W'],
      ['Voltage', 'V'],
      ['Current.Import', 'A'],
      ['Power.Offered', 'W'],
      ['Current.Offered', 'A'],
      ['Temperature', 'Celsius'],
    ],
  );
  assert.equal(m.Temperature.location, 'Body');
  assert.match(m.Temperature.value, /^\d+\.\d$/);
  assert.match(m['Power.Offered'].value, /^\d+$/);
  assert.match(m['Current.Offered'].value, /^\d+\.\d$/);
  await finish(h, 1);
  noTickErrors(h.station);
});

test('b. RHDC120K-YJ-EU + ioniq5 SoC 50: 120 kW, 653 V, 183,8 A, trụ giới hạn', async (t) => {
  const h = await setup(t, 'T251-B', { spec: YJ120 });
  await plugAndStart(h.station, { connector: 1, vehicle: 'ioniq5', soc: 50 });
  const m = await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  t.diagnostic(JSON.stringify(m));
  near(num(m, 'Power.Active.Import') / 1000, 120, 0.001, 'kW');
  near(num(m, 'Voltage'), 653, 0.01, 'V');
  near(num(m, 'Current.Import'), 183.8, 0.01, 'A');
  assert.equal(conn(h.station, 1).limitedBy, 'charger');
  await finish(h, 1);
  noTickErrors(h.station);
});

test('c. RHDC160K-D1 + vf8 SoC 50: xe nhận 96 kW, trụ cho phép 100,75 kW / 250 A', async (t) => {
  const h = await setup(t, 'T251-C', { spec: D1_160 });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  const m = await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  t.diagnostic(JSON.stringify(m));
  near(num(m, 'Power.Active.Import') / 1000, 96, 0.01, 'kW');
  near(num(m, 'Power.Offered') / 1000, 100.75, 0.01, 'Offered kW');
  near(num(m, 'Current.Offered'), 250, 0.001, 'Offered A');
  assert.equal(conn(h.station, 1).limitedBy, 'vehicle');
  await finish(h, 1);
  noTickErrors(h.station);
});

/** d/e/f: vf8 súng 1 sạc, rồi ioniq5 súng 2. */
async function twoGuns(t, cpId, powerSharing) {
  const h = await setup(t, cpId, { spec: YJ120, powerSharing });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  const first = await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  const n1 = meters(h.csms, 1).length;
  await plugAndStart(h.station, { connector: 2, vehicle: 'ioniq5', soc: 50 });
  const g2 = await meterWhere(h.csms, 2, (x) => num(x, 'Power.Active.Import') > 0);
  // Mẫu súng 1 sau khi súng 2 đã có công suất.
  const n2 = meters(h.csms, 1).length;
  const g1 = await meterWhere(h.csms, 1, () => true, 3000, Math.max(n1, n2));
  t.diagnostic(JSON.stringify({ first, g1, g2 }));
  return { h, first, g1, g2 };
}

test('d. equal_active: súng 1 Offered 80,6 → 60 khi súng 2 cắm (TC-F21-02), súng 2 60', async (t) => {
  const { h, first, g1, g2 } = await twoGuns(t, 'T251-D', 'equal_active');
  near(num(first, 'Power.Offered') / 1000, 80.6, 0.01, 'súng 1 trước');
  near(num(g1, 'Power.Offered') / 1000, 60, 0.001, 'súng 1 sau');
  near(num(g2, 'Power.Offered') / 1000, 60, 0.001, 'súng 2');
  await finish(h, 1);
  await finish(h, 2);
  noTickErrors(h.station);
});

test('e. static: súng 1 là 60 ngay từ đầu', async (t) => {
  const { h, first, g1, g2 } = await twoGuns(t, 'T251-E', 'static');
  near(num(first, 'Power.Offered') / 1000, 60, 0.001, 'súng 1 trước');
  near(num(g1, 'Power.Offered') / 1000, 60, 0.001, 'súng 1 sau');
  near(num(g2, 'Power.Offered') / 1000, 60, 0.001, 'súng 2');
  await finish(h, 1);
  await finish(h, 2);
  noTickErrors(h.station);
});

test('f. first_come: súng 1 giữ 80,6 (gun_current), súng 2 nhận 39,4 (charger)', async (t) => {
  const { h, g1, g2 } = await twoGuns(t, 'T251-F', 'first_come');
  near(num(g1, 'Power.Offered') / 1000, 80.6, 0.01, 'súng 1');
  near(num(g2, 'Power.Active.Import') / 1000, 39.4, 0.01, 'súng 2');
  assert.equal(conn(h.station, 1).limitedBy, 'gun_current');
  assert.equal(conn(h.station, 2).limitedBy, 'charger');
  await finish(h, 1);
  await finish(h, 2);
  noTickErrors(h.station);
});

/** Sạc 20 → 80 % ở ×120 tới khi trụ tự dừng → { minutes, kwh, maxTemp, last }. */
async function chargeRun(t, cpId, plug, options = {}) {
  const h = await setup(t, cpId, { spec: YJ120, speed: 120, meterInterval: 10, ...options });
  await plugAndStart(h.station, {
    connector: 1,
    soc: 20,
    targetSoc: 80,
    onFull: 'stop',
    ...plug,
  });
  const txId = await waitFor(() => txIdOf(h.station, 1), 3000, 'txId');
  const stop = await waitFor(() => stopOf(h.csms, txId), 60_000, `StopTransaction ${cpId}`);
  const start = startOf(h.csms, 1);
  assert.equal(stop.reason, 'Other');
  assert.equal(stop.meterStop - start.meterStart, conn(h.station, 1).wh, 'meterStop − meterStart');
  const ms = meters(h.csms, 1);
  const out = {
    h,
    minutes: (Date.parse(stop.timestamp) - Date.parse(start.timestamp)) / 60_000,
    kwh: (stop.meterStop - start.meterStart) / 1000,
    maxTemp: Math.max(...ms.map((m) => num(m, 'Temperature'))),
    lastTemp: num(ms.at(-1), 'Temperature'),
    offered: ms.map((m) => num(m, 'Power.Offered') / 1000),
  };
  t.diagnostic(
    `${cpId}: ${out.minutes.toFixed(2)} phút, ${out.kwh.toFixed(3)} kWh, trụ max ${out.maxTemp} °C, cuối ${out.lastTemp} °C, Offered cuối ${out.offered.at(-1)} kW`,
  );
  noTickErrors(h.station);
  return out;
}

test('g. 20 → 80 % trên RHDC120K-YJ-EU ×120: vf8 SoH 100 / SoH 70, ioniq5', async (t) => {
  const [a, b, c] = await Promise.all([
    chargeRun(t, 'T251-G1', { vehicle: 'vf8' }),
    chargeRun(t, 'T251-G2', { vehicle: 'vf8', sohPct: 70 }),
    chargeRun(t, 'T251-G3', { vehicle: 'ioniq5' }),
  ]);
  near(a.minutes, 40.3, 0.03, 'vf8 phút');
  near(a.kwh, 52.62, 0.001, 'vf8 kWh');
  near(b.minutes, 51.6, 0.03, 'vf8 SoH 70 phút');
  near(b.kwh, 36.83, 0.001, 'vf8 SoH 70 kWh');
  near(c.minutes, 21.8, 0.03, 'ioniq5 phút');
  near(c.kwh, 43.56, 0.001, 'ioniq5 kWh');
});

test('j2/j3. trụ tự nóng: môi trường 30 °C không giảm công suất; 45 °C lên ~60 °C, Offered ~92 kW; rút súng thì nguội về môi trường', async (t) => {
  const [cool, hot] = await Promise.all([
    chargeRun(t, 'T251-J2A', { vehicle: 'ioniq5' }, { ambientC: 30 }),
    chargeRun(t, 'T251-J2B', { vehicle: 'ioniq5' }, { ambientC: 45 }),
  ]);
  near(cool.minutes, 21.8, 0.03, '30 °C phút');
  assert.ok(cool.maxTemp <= 50, `30 °C: trụ ${cool.maxTemp} °C`);
  assert.ok(
    cool.offered.every((kw) => kw === 120),
    `30 °C: Offered ${cool.offered}`,
  );
  near(hot.minutes, 25.2, 0.03, '45 °C phút');
  assert.ok(Math.abs(hot.lastTemp - 60) <= 1, `45 °C: trụ ${hot.lastTemp} °C`);
  near(hot.offered.at(-1), 92, 0.05, '45 °C Offered cuối');
  // j3: rút súng, trụ nguội dần, không xuống dưới môi trường.
  const { station } = hot.h;
  await station.act('unplug', { connector: 1 });
  const temps = [station.snapshot().stationTempC];
  for (let i = 0; i < 12; i++) {
    await sleep(250);
    temps.push(station.snapshot().stationTempC);
  }
  t.diagnostic(`j3 nhiệt độ trụ: ${temps.join(' → ')}`);
  assert.ok(temps.at(-1) < temps[0] - 5, `nguội: ${temps}`);
  for (let i = 1; i < temps.length; i++)
    assert.ok(temps[i] <= temps[i - 1] && temps[i] >= 45, `j3: ${temps}`);
  noTickErrors(station);
});

test('h. onFull suspend 75 → 80 %: SuspendedEV, kéo SoC 70 → Charging, dừng, rút', async (t) => {
  const h = await setup(t, 'T251-H', { spec: YJ120, speed: 120 });
  await plugAndStart(h.station, {
    connector: 1,
    vehicle: 'vf8',
    soc: 75,
    targetSoc: 80,
    onFull: 'suspend',
  });
  await waitFor(() => conn(h.station, 1).status === 'SuspendedEV', 10_000, 'SuspendedEV');
  const n = meters(h.csms, 1).length;
  const m = await meterWhere(h.csms, 1, () => true, 3000, n);
  assert.equal(num(m, 'Power.Active.Import'), 0);
  assert.equal(num(m, 'Power.Offered'), 0);
  assert.equal(num(m, 'Current.Offered'), 0);
  assert.equal(conn(h.station, 1).soc, 80);
  assert.equal(h.csms.rx.filter((x) => x.action === 'StopTransaction').length, 0);
  assert.equal((await h.station.act('soc', { connector: 1, value: 70 })).ok, true);
  await waitFor(() => conn(h.station, 1).status === 'Charging', 3000, 'Charging lại');
  await finish(h, 1);
  await h.station.act('unplug', { connector: 1 });
  await waitFor(() => statuses(h.csms, 1).at(-1) === 'Available', 3000, 'Available');
  assert.deepEqual(statuses(h.csms, 1).slice(1), [
    'Preparing',
    'Charging',
    'SuspendedEV',
    'Charging',
    'Finishing',
    'Available',
  ]);
  noTickErrors(h.station);
});

test('i. pin 55 °C: Charging rồi SuspendedEV 0 kW; chỉnh pin 30 °C thì sạc lại', async (t) => {
  const h = await setup(t, 'T251-I', { spec: YJ120 });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50, batteryTempC: 55 });
  await waitFor(() => statuses(h.csms, 1).includes('SuspendedEV'), 3000, 'SuspendedEV');
  assert.deepEqual(statuses(h.csms, 1).slice(1, 4), ['Preparing', 'Charging', 'SuspendedEV']);
  assert.equal(conn(h.station, 1).kw, 0);
  assert.equal((await h.station.act('battery', { connector: 1, batteryTempC: 30 })).ok, true);
  await waitFor(() => conn(h.station, 1).status === 'Charging', 3000, 'Charging');
  await waitFor(() => conn(h.station, 1).kw > 0, 3000, 'kW > 0');
  await finish(h, 1);
  noTickErrors(h.station);
});

test('j. khởi động trụ 65 °C, môi trường 45 °C, vf8: Offered ~60 kW, Temperature ~65', async (t) => {
  const h = await setup(t, 'T251-J', { spec: YJ120, ambientC: 45, stationTempC: 65 });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  const m = await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  t.diagnostic(JSON.stringify(m));
  near(num(m, 'Power.Offered') / 1000, 60, 0.03, 'Offered');
  assert.ok(Math.abs(num(m, 'Temperature') - 65) <= 1, `Temperature ${m.Temperature.value}`);
  assert.ok(h.station.snapshot().deratedKw < 120);
  await finish(h, 1);
  noTickErrors(h.station);
});

test('k. không chọn xe, SoC 50: 120 kW, 385 V như cũ; đầy thì StopTransaction Other', async (t) => {
  const h = await setup(t, 'T251-K', { speed: 120, meterInterval: 10 });
  await plugAndStart(h.station, { connector: 1, soc: 50 });
  const m = await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  t.diagnostic(JSON.stringify(m));
  assert.equal(num(m, 'Power.Active.Import'), 120000);
  assert.ok(Math.abs(num(m, 'Voltage') - 385) <= 1, `V ${m.Voltage.value}`);
  assert.equal(num(m, 'Power.Offered'), 120000);
  assert.equal(conn(h.station, 1).limitedBy, null);
  assert.equal(conn(h.station, 1).vehicle, null);
  const txId = await waitFor(() => txIdOf(h.station, 1), 3000, 'txId');
  const stop = await waitFor(() => stopOf(h.csms, txId), 60_000, 'đầy');
  assert.equal(stop.reason, 'Other');
  assert.equal(stop.meterStop - startOf(h.csms, 1).meterStart, conn(h.station, 1).wh);
  noTickErrors(h.station);
});

test('l. AC 22 kW + vf8: nhận 11 kW, Offered 22 kW, 400 V, không SoC', async (t) => {
  const h = await setup(t, 'T251-L', { spec: 'ac22:22' });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  const m = await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  t.diagnostic(JSON.stringify(m));
  assert.equal(num(m, 'Power.Active.Import'), 11000);
  assert.equal(num(m, 'Power.Offered'), 22000);
  assert.equal(num(m, 'Voltage'), 400);
  assert.equal('SoC' in m, false);
  await finish(h, 1);
  noTickErrors(h.station);
});

test('m. AC + vf3: plug bị từ chối, súng vẫn Available, không gửi StatusNotification', async (t) => {
  const h = await setup(t, 'T251-M', { spec: 'ac22:22' });
  const before = h.csms.rx.length;
  const r = await h.station.act('plug', { connector: 1, vehicle: 'vf3' });
  assert.equal(r.ok, false);
  assert.match(r.message, /VF 3 không cắm được súng type2/);
  await sleep(300);
  assert.equal(conn(h.station, 1).status, 'Available');
  assert.equal(conn(h.station, 1).plugged, false);
  assert.equal(h.csms.rx.slice(before).filter((x) => x.action === 'StatusNotification').length, 0);
  noTickErrors(h.station);
});

test('AC chỉ cấu hình SoC vẫn gửi chỉ số công tơ khi đến kỳ và khi được yêu cầu', async (t) => {
  const h = await setup(t, 'T251-AC-SOC', { spec: 'ac22:22' });
  assert.deepEqual(
    await h.csms.client.call('ChangeConfiguration', {
      key: 'MeterValuesSampledData',
      value: 'SoC',
    }),
    { status: 'Accepted' },
  );
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  const energyKey = 'Energy.Active.Import.Register';
  const periodic = await meterWhere(h.csms, 1, () => true);
  assert.deepEqual(Object.keys(periodic), [energyKey]);
  assert.equal(periodic[energyKey].unit, 'Wh');
  assert.deepEqual(
    await h.csms.client.call('ChangeConfiguration', {
      key: 'MeterValueSampleInterval',
      value: '60',
    }),
    { status: 'Accepted' },
  );
  const before = meters(h.csms, 1).length;
  assert.deepEqual(
    await h.csms.client.call('TriggerMessage', { requestedMessage: 'MeterValues', connectorId: 1 }),
    { status: 'Accepted' },
  );
  const triggered = await meterWhere(h.csms, 1, () => true, 3000, before);
  assert.deepEqual(Object.keys(triggered), [energyKey]);
  await finish(h, 1);
  noTickErrors(h.station);
});

test('n. MeterValuesSampledData: chỉ Energy, SoC → 2 mẫu; giá trị lạ hoặc rỗng → Rejected', async (t) => {
  const h = await setup(t, 'T251-N', { spec: YJ120 });
  const cfg = await h.csms.client.call('GetConfiguration', { key: ['MeterValuesSampledData'] });
  assert.equal(
    cfg.configurationKey[0].value,
    'Energy.Active.Import.Register,Power.Active.Import,Current.Import,Voltage,SoC,Power.Offered,Current.Offered,Temperature',
  );
  assert.equal(cfg.configurationKey[0].readonly, false);
  for (const value of ['Energy.Active.Import.Register,Foo', '', ' , ', 'Frequency'])
    assert.deepEqual(
      await h.csms.client.call('ChangeConfiguration', { key: 'MeterValuesSampledData', value }),
      { status: 'Rejected' },
      value,
    );
  assert.deepEqual(
    await h.csms.client.call('ChangeConfiguration', {
      key: 'MeterValuesSampledData',
      value: ' Energy.Active.Import.Register , SoC ',
    }),
    { status: 'Accepted' },
  );
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  const m = await meterWhere(h.csms, 1, () => true);
  assert.deepEqual(Object.keys(m), ['Energy.Active.Import.Register', 'SoC']);
  // TriggerMessage cũng chỉ gửi measurand trong danh sách.
  const n = meters(h.csms, 1).length;
  await h.csms.client.call('TriggerMessage', { requestedMessage: 'MeterValues', connectorId: 1 });
  const trig = await meterWhere(h.csms, 1, () => true, 3000, n);
  assert.deepEqual(Object.keys(trig), ['Energy.Active.Import.Register', 'SoC']);
  await finish(h, 1);
  noTickErrors(h.station);
});

test('o. evinfo vf8 SoH 80: 427 V, 291 A, 110000 W, 70160 Wh', async (t) => {
  const h = await setup(t, 'T251-O', { spec: YJ120 });
  await plugAndStart(h.station, {
    connector: 1,
    vehicle: 'vf8',
    soc: 50,
    sohPct: 80,
    targetSoc: 90,
  });
  const dt = await waitFor(
    () =>
      h.csms.rx.find(
        (x) => x.action === 'DataTransfer' && x.params.vendorId === 'vn.powerme.evinfo',
      ),
    3000,
    'evinfo',
  );
  const p = JSON.parse(dt.params.data).chargingNeeds.dcChargingParameters;
  t.diagnostic(JSON.stringify(p));
  assert.deepEqual(
    [p.evMaxVoltage, p.evMaxCurrent, p.evMaxPower, p.evEnergyCapacity, p.fullSoC, p.bulkSoC],
    [427, 291, 110000, 70160, 90, 80],
  );
  await finish(h, 1);
  noTickErrors(h.station);
});

const profile = (limit, chargingRateUnit) => ({
  connectorId: 0,
  csChargingProfiles: {
    chargingProfileId: 25100,
    stackLevel: 0,
    chargingProfilePurpose: 'TxDefaultProfile',
    chargingProfileKind: 'Relative',
    chargingSchedule: { chargingRateUnit, chargingSchedulePeriod: [{ startPeriod: 0, limit }] },
  },
});

test('p. SetChargingProfile về 0: 0 kW, Offered 0, profile, trạng thái vẫn Charging', async (t) => {
  const h = await setup(t, 'T251-P', { spec: YJ120 });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50 });
  await meterWhere(h.csms, 1, (x) => num(x, 'Power.Active.Import') > 0);
  const r = await h.csms.client.call('SetChargingProfile', profile(0, 'W'));
  assert.equal(r.status, 'Accepted');
  const n = meters(h.csms, 1).length;
  const m = await meterWhere(h.csms, 1, () => true, 3000, n + 1);
  assert.equal(num(m, 'Power.Active.Import'), 0);
  assert.equal(num(m, 'Power.Offered'), 0);
  assert.equal(conn(h.station, 1).limitedBy, 'profile');
  assert.equal(conn(h.station, 1).status, 'Charging');
  await finish(h, 1);
  noTickErrors(h.station);
});

test('q. profile 100 A + ioniq5: nhịp đầu tính theo áp 800 V (~65,3 kW), không theo 400 V', async (t) => {
  const h = await setup(t, 'T251-Q', { spec: YJ120 });
  await h.csms.client.call('SetChargingProfile', profile(100, 'A'));
  await plugAndStart(h.station, { connector: 1, vehicle: 'ioniq5', soc: 50 });
  const m = await meterWhere(h.csms, 1, () => true);
  t.diagnostic(JSON.stringify(m));
  near(num(m, 'Power.Active.Import') / 1000, 65.3, 0.01, 'nhịp đầu kW');
  assert.equal(conn(h.station, 1).limitedBy, 'profile');
  await finish(h, 1);
  noTickErrors(h.station);
});

test('r. plug sai (SoH 40, soc ≥ targetSoc, số dạng chuỗi, xe lạ): ok false, không gửi bản tin', async (t) => {
  const h = await setup(t, 'T251-R', { spec: YJ120 });
  await sleep(200);
  const before = h.csms.rx.length;
  for (const bad of [
    { vehicle: 'vf8', sohPct: 40 },
    { vehicle: 'vf8', soc: 80, targetSoc: 80 },
    { vehicle: 'vf8', soc: '50' },
    { soc: '50' },
    { vehicle: 'xe-la' },
    { vehicle: 'vf8', onFull: 'pause' },
    { vehicle: 'vf8', targetSoc: 80.5 },
    { batteryTempC: 30 },
  ]) {
    const r = await h.station.act('plug', { connector: 1, ...bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  await sleep(300);
  assert.equal(h.csms.rx.length, before);
  assert.equal(conn(h.station, 1).status, 'Available');
  noTickErrors(h.station);
});

test('s. đang SuspendedEV, TriggerMessage BootNotification: súng báo SuspendedEV', async (t) => {
  const h = await setup(t, 'T251-S', { spec: YJ120 });
  await plugAndStart(h.station, { connector: 1, vehicle: 'vf8', soc: 50, batteryTempC: 55 });
  await waitFor(() => statuses(h.csms, 1).at(-1) === 'SuspendedEV', 3000, 'SuspendedEV');
  const n = statuses(h.csms, 1).length;
  await h.csms.client.call('TriggerMessage', { requestedMessage: 'BootNotification' });
  await waitFor(() => statuses(h.csms, 1).length > n, 3000, 'Status sau Boot');
  assert.equal(statuses(h.csms, 1)[n], 'SuspendedEV');
  await finish(h, 1);
  noTickErrors(h.station);
});

test('hành động mới: battery, ambient, sharing kiểm miền; env sai thì createStation ném lỗi', async (t) => {
  const h = await setup(t, 'T251-ACT', { spec: YJ120 });
  assert.equal((await h.station.act('battery', { connector: 1, batteryTempC: 30 })).ok, false);
  for (const value of [-31, 56, '40'])
    assert.equal((await h.station.act('ambient', { value })).ok, false, String(value));
  assert.equal((await h.station.act('ambient', { value: 40 })).ok, true);
  assert.equal(h.station.snapshot().ambientC, 40);
  assert.equal((await h.station.act('sharing', { value: 'xx' })).ok, false);
  assert.equal((await h.station.act('sharing', { value: 'static' })).ok, true);
  const snap = h.station.snapshot();
  assert.equal(snap.powerSharing, 'static');
  assert.equal(snap.derateStartC, 55);
  assert.deepEqual(
    snap.vehicles.find((v) => v.id === 'vf3'),
    { id: 'vf3', name: 'VinFast VF 3', connectors: ['ccs2'], maxDcKw: 24, usableKwh: 18.64 },
  );
  for (const bad of [
    { powerSharing: 'x' },
    { ambientC: NaN },
    { ambientC: 60 },
    { ambientC: '30' },
  ])
    assert.throws(() => createStation({ cpId: 'X', ...bad }), /không hợp lệ/, JSON.stringify(bad));
  noTickErrors(h.station);
});
