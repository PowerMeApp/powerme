// QA-11 — trụ chạy đúng phần cứng trong DB: số súng, kW từng súng, AC không gửi SoC, không có giá.
import test from 'node:test';
import assert from 'node:assert/strict';
import ocpp from 'ocpp-rpc';
import { parseSpec, withModel } from './model.mjs';
import { createStation } from './station.mjs';

const { RPCServer } = ocpp;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('parseSpec: D1 mặc định, DC hai súng có trần riêng, AC một súng, chuỗi sai', () => {
  assert.deepEqual(parseSpec(''), {
    kind: 'dc',
    ratedKw: 120,
    model: 'D1-120',
    series: 'D1',
    reportsSoc: true,
    guns: [
      { id: 1, maxKw: Infinity },
      { id: 2, maxKw: Infinity },
    ],
  });
  assert.deepEqual(parseSpec('dc120:120/60').guns, [
    { id: 1, maxKw: 120 },
    { id: 2, maxKw: 60 },
  ]);
  assert.deepEqual(parseSpec('AC22:22'), {
    kind: 'ac',
    ratedKw: 22,
    model: 'AC-22',
    series: 'D1',
    reportsSoc: false,
    guns: [{ id: 1, maxKw: 22 }],
  });
  for (const bad of [
    'x',
    'dc120',
    'dc120:',
    'dc0:10',
    'dc10:0',
    'dc10:1/2/3/4/5/6/7/8/9',
    'hv10:10',
  ])
    assert.throws(() => parseSpec(bad), /cấu hình trụ|công suất/, bad);
});

test('QA-17 withModel: mã model Boot + dòng máy; thiếu → D1; sai dạng → lỗi', () => {
  const yj = withModel(parseSpec('dc120:120/120'), 'RHDC120K-YJ-EU', 'YJ-EU');
  assert.equal(yj.model, 'RHDC120K-YJ-EU');
  assert.equal(yj.series, 'YJ-EU');
  assert.equal(yj.ratedKw, 120);
  assert.equal(withModel(parseSpec(''), undefined, undefined).series, 'D1');
  assert.equal(withModel(parseSpec(''), null, null).model, 'D1-120');
  assert.throws(() => withModel(parseSpec(''), 'có dấu', 'D1'), /mã model/);
  assert.throws(() => withModel(parseSpec(''), 'RHDC60K-D1', 'ZZ'), /dòng máy/);
});

async function fakeCsms() {
  const rx = [];
  const server = new RPCServer({ protocols: ['ocpp1.6'], strictMode: true });
  let client = null;
  server.on('client', (c) => {
    client = c;
    const rec = (action, reply) => (ctx) => (rx.push({ action, params: ctx.params }), reply());
    c.handle(
      'BootNotification',
      rec('BootNotification', () => ({
        status: 'Accepted',
        currentTime: new Date().toISOString(),
        interval: 60,
      })),
    );
    c.handle(
      'StatusNotification',
      rec('StatusNotification', () => ({})),
    );
    c.handle(
      'Heartbeat',
      rec('Heartbeat', () => ({ currentTime: new Date().toISOString() })),
    );
    c.handle(
      'MeterValues',
      rec('MeterValues', () => ({})),
    );
    c.handle(
      'StartTransaction',
      rec('StartTransaction', () => ({ transactionId: 7, idTagInfo: { status: 'Accepted' } })),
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

test('QA-17 trụ YJ-EU: Boot gửi đúng mã model trong danh mục, snapshot mang dòng máy', async (t) => {
  const csms = await fakeCsms();
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'QA17-YJ',
    spec: withModel(parseSpec('dc120:120/120'), 'RHDC120K-YJ-EU', 'YJ-EU'),
    meterInterval: 1,
    speed: 20,
  });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await sleep(300);
  const boot = csms.rx.find((m) => m.action === 'BootNotification');
  assert.equal(boot.params.chargePointVendor, 'Ruihua');
  assert.equal(boot.params.chargePointModel, 'RHDC120K-YJ-EU');
  assert.equal(station.snapshot().spec.series, 'YJ-EU');
});

test('trụ AC 22 kW một súng: Boot AC-22, chỉ súng 1, kW ≤ 22, không SoC, không giá', async (t) => {
  const csms = await fakeCsms();
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'QA11-AC',
    spec: 'ac22:22',
    meterInterval: 1,
    speed: 20,
  });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await sleep(300);

  const boot = csms.rx.find((m) => m.action === 'BootNotification');
  assert.equal(boot.params.chargePointModel, 'AC-22');
  const ids = new Set(
    csms.rx.filter((m) => m.action === 'StatusNotification').map((m) => m.params.connectorId),
  );
  assert.deepEqual([...ids].sort(), [0, 1]);
  const conf = await csms.client.call('GetConfiguration', { key: ['NumberOfConnectors'] });
  assert.equal(conf.configurationKey[0].value, '1');

  const snap = station.snapshot();
  assert.equal(snap.connectors.length, 1);
  assert.deepEqual(snap.spec, {
    kind: 'ac',
    ratedKw: 22,
    model: 'AC-22',
    series: 'D1',
    reportsSoc: false,
    guns: 1,
  });
  assert.equal('unitPrice' in snap, false);
  assert.equal('cost' in snap.connectors[0], false);
  assert.equal(snap.connectors[0].maxKw, 22);

  // Không có súng 2; chế độ "Theo số tiền" không còn (trụ không biết giá).
  assert.equal((await station.act('plug', { connector: 2 })).ok, false);
  assert.equal((await station.act('mode', { connector: 1, type: 'money', value: 1000 })).ok, false);

  assert.equal((await station.act('plug', { connector: 1 })).ok, true);
  await sleep(100);
  assert.equal(station.snapshot().connectors[0].soc, null);
  assert.equal((await station.act('password', { connector: 1, password: '123456' })).ok, true);
  await sleep(1500);
  const c = station.snapshot().connectors[0];
  assert.ok(c.kw > 0 && c.kw <= 22, `kW ${c.kw}`);
  assert.ok(c.voltage === 400, `V ${c.voltage}`);
  const meters = csms.rx.filter((m) => m.action === 'MeterValues');
  assert.ok(meters.length > 0, 'có MeterValues');
  for (const m of meters) {
    const measurands = m.params.meterValue[0].sampledValue.map((v) => v.measurand);
    assert.equal(measurands.includes('SoC'), false);
    const w = Number(
      m.params.meterValue[0].sampledValue.find((v) => v.measurand === 'Power.Active.Import').value,
    );
    assert.ok(w <= 22000, `W ${w}`);
  }
});

test('trụ DC 150 kW, súng 2 tối đa 75 kW: hai súng cùng sạc thì súng 2 không vượt 75 kW', async (t) => {
  const csms = await fakeCsms();
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'QA11-DC',
    spec: 'dc150:150/75',
    meterInterval: 1,
  });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await sleep(300);
  for (const connector of [1, 2]) {
    await station.act('plug', { connector });
    await station.act('password', { connector, password: '123456' });
  }
  await sleep(1300);
  const [a, b] = station.snapshot().connectors;
  assert.ok(a.kw > 0 && a.kw <= 75, `A ${a.kw}`); // 150 kW chia đôi
  assert.ok(b.kw > 0 && b.kw <= 75, `B ${b.kw}`);
  assert.ok(typeof a.soc === 'number', 'DC có SoC');
  await station.act('stop', { connector: 2 });
  await sleep(1300);
  const solo = station.snapshot().connectors[0];
  assert.ok(solo.kw > 75 && solo.kw <= 150, `A một mình ${solo.kw}`);
  const soc = csms.rx
    .filter((m) => m.action === 'MeterValues')
    .some((m) => m.params.meterValue[0].sampledValue.some((v) => v.measurand === 'SoC'));
  assert.equal(soc, true);
});

test('QA-18 trụ DC gửi thông số pin xe bằng DataTransfer (transactionId trong data); trụ AC thì không', async (t) => {
  const csms = await fakeCsms();
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'QA18-DC',
    spec: 'dc120:120/120',
    meterInterval: 1,
  });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await sleep(300);
  await station.act('plug', { connector: 1 });
  await station.act('password', { connector: 1, password: '123456' });
  await sleep(600);
  const dt = csms.rx.filter((m) => m.action === 'DataTransfer');
  assert.equal(dt.length, 1);
  assert.equal(dt[0].params.vendorId, 'vn.powerme.evinfo');
  assert.equal(dt[0].params.messageId, 'NotifyEVChargingNeeds');
  assert.deepEqual(Object.keys(dt[0].params).sort(), ['data', 'messageId', 'vendorId']);
  const data = JSON.parse(dt[0].params.data);
  assert.equal(data.connectorId, 1);
  assert.equal(data.transactionId, 7); // transactionId fakeCsms cấp
  const p = data.chargingNeeds.dcChargingParameters;
  assert.equal(data.chargingNeeds.requestedEnergyTransfer, 'DC');
  assert.equal(p.evMaxVoltage, 450);
  assert.equal(p.evMaxCurrent, 300);
  assert.equal(p.evEnergyCapacity, 75000);
  assert.ok(p.stateOfCharge >= 20 && p.stateOfCharge <= 60, `SoC ${p.stateOfCharge}`);
  assert.equal(p.energyAmount, Math.round(((100 - p.stateOfCharge) / 100) * 75000));
});

test('QA-18 trụ AC không gửi thông số pin xe', async (t) => {
  const csms = await fakeCsms();
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'QA18-AC',
    spec: 'ac22:22',
    meterInterval: 1,
  });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await sleep(300);
  await station.act('plug', { connector: 1 });
  await station.act('password', { connector: 1, password: '123456' });
  await sleep(600);
  assert.equal(csms.rx.filter((m) => m.action === 'DataTransfer').length, 0);
});

test('QA-14 kéo pin xe khi demo: chỉ khi đã cắm súng, 0–99 %, không cộng kWh, MeterValues gửi SoC mới', async (t) => {
  const csms = await fakeCsms();
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'QA14-DC',
    spec: 'dc60:60/60',
    meterInterval: 1,
  });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await sleep(300);
  assert.equal((await station.act('soc', { connector: 1, value: 90 })).ok, false); // chưa cắm
  await station.act('plug', { connector: 1 });
  for (const value of [-1, 100, 'x'])
    assert.equal((await station.act('soc', { connector: 1, value })).ok, false, String(value));
  const before = station.snapshot().connectors[0].kwh;
  assert.equal((await station.act('soc', { connector: 1, value: 95 })).ok, true);
  const c = station.snapshot().connectors[0];
  assert.equal(c.soc, 95);
  assert.equal(c.kwh, before);
  await station.act('password', { connector: 1, password: '123456' });
  await sleep(1300);
  const socs = csms.rx
    .filter((m) => m.action === 'MeterValues')
    .flatMap((m) => m.params.meterValue[0].sampledValue)
    .filter((v) => v.measurand === 'SoC')
    .map((v) => Number(v.value));
  assert.ok(socs.length > 0 && socs.every((v) => v >= 95), `SoC ${socs}`);
  // Trên 80 % công suất DC giảm theo SoC (taper): dưới 60 kW định mức.
  assert.ok(station.snapshot().connectors[0].kw < 60);
});

for (const count of [4, 8])
  test(`T235 ${count} guns: actual configuration, CP0 and per-gun commands`, async (t) => {
    const csms = await fakeCsms();
    const station = createStation({
      csmsUrl: csms.url,
      cpId: `T235-${count}`,
      spec: `dc240:${Array(count).fill('60').join('/')}`,
      meterInterval: 1,
    });
    t.after(async () => {
      await station.close();
      await csms.server.close({ force: true });
    });
    await station.start();
    await sleep(200);
    assert.deepEqual(
      station.snapshot().connectors.map((c) => c.label),
      Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i)),
    );
    const config = await csms.client.call('GetConfiguration', { key: ['NumberOfConnectors'] });
    assert.equal(config.configurationKey[0].value, String(count));
    const ids = csms.rx
      .filter((x) => x.action === 'StatusNotification')
      .map((x) => x.params.connectorId);
    for (const no of Array.from({ length: count + 1 }, (_, i) => i)) assert.ok(ids.includes(no));
    assert.equal(
      (await csms.client.call('ChangeAvailability', { connectorId: count, type: 'Inoperative' }))
        .status,
      'Accepted',
    );
    assert.equal(station.snapshot().connectors.at(-1).status, 'Unavailable');
    assert.equal((await station.act('plug', { connector: count })).ok, false);
    assert.equal(
      (await station.act('password', { connector: count, password: '123456' })).ok,
      false,
    );
    assert.equal(station.snapshot().connectors[0].status, 'Available');
    assert.equal(
      (await csms.client.call('ChangeAvailability', { connectorId: 0, type: 'Inoperative' }))
        .status,
      'Accepted',
    );
    assert.ok(station.snapshot().connectors.every((c) => c.status === 'Unavailable'));
    for (let connector = 1; connector <= count; connector++)
      assert.equal((await station.act('plug', { connector })).ok, false);
  });

test('T235 mixed guns: Type2 has no SoC/DC EV info; its AC voltage uses its own 7 kW rating', async (t) => {
  const csms = await fakeCsms();
  const spec = {
    kind: 'dc',
    ratedKw: 240,
    guns: [
      { id: 1, type: 'ccs2', maxKw: 60 },
      { id: 2, type: 'ccs2', maxKw: 60 },
      { id: 3, type: 'gbt', maxKw: 60 },
      { id: 4, type: 'type2', maxKw: 7 },
    ],
  };
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'T235-MIXED',
    spec,
    meterInterval: 1,
    evInfo: true,
  });
  t.after(async () => {
    await station.close();
    await csms.server.close({ force: true });
  });
  await station.start();
  await sleep(200);
  for (const connector of [1, 4]) {
    await station.act('plug', { connector });
    await station.act('password', { connector, password: '123456' });
  }
  await sleep(1500);
  const ac = station.snapshot().connectors.find((c) => c.id === 4);
  assert.equal(ac.soc, null);
  assert.equal(ac.voltage, 230);
  assert.equal(ac.type, 'type2');
  assert.ok(ac.kw <= 7 && ac.kw > 0);
  const meters = csms.rx.filter((x) => x.action === 'MeterValues');
  assert.ok(meters.some((x) => x.params.connectorId === 4));
  for (const frame of meters.filter((x) => x.params.connectorId === 4))
    assert.equal(
      frame.params.meterValue[0].sampledValue.some((x) => x.measurand === 'SoC'),
      false,
    );
  assert.ok(
    meters.some(
      (x) =>
        x.params.connectorId === 1 &&
        x.params.meterValue[0].sampledValue.some((v) => v.measurand === 'SoC'),
    ),
  );
  const info = csms.rx.filter((x) => x.action === 'DataTransfer');
  assert.ok(info.some((x) => JSON.parse(x.params.data).connectorId === 1));
  assert.equal(
    info.some((x) => JSON.parse(x.params.data).connectorId === 4),
    false,
  );
});

test('T235 JSON sanitization validates 1/4/8; rejects 0/9, duplicates and inconsistent AC/DC', () => {
  for (const n of [1, 4, 8]) {
    const guns = Array.from({ length: n }, (_, i) => ({ id: i + 1, type: 'ccs2', maxKw: 60 }));
    assert.equal(parseSpec(JSON.stringify({ kind: 'dc', ratedKw: 240, guns })).guns.length, n);
  }
  for (const guns of [
    [],
    Array.from({ length: 9 }, (_, i) => ({ id: i + 1, maxKw: 60 })),
    [{ id: 0, maxKw: 60 }],
    [{ id: 9, maxKw: 60 }],
    [
      { id: 1, maxKw: 60 },
      { id: 1, maxKw: 60 },
    ],
    [{ id: 1, type: 'type2', kind: 'dc', maxKw: 22 }],
    [{ id: 1, maxKw: null }],
  ])
    assert.throws(() => parseSpec({ kind: 'dc', ratedKw: 240, guns }));
  assert.equal(
    parseSpec({
      kind: 'dc',
      ratedKw: 240,
      guns: [{ id: 4, type: 'type2', reportsSoc: true, maxKw: 22 }],
    }).guns[0].reportsSoc,
    false,
  );
});
