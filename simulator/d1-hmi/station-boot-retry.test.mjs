import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ocpp from 'ocpp-rpc';
import { createStation } from './station.mjs';

const TAG = '0000012345'; // Invented reader fixture.
const readerCode = await readFile(new URL('./public/rfid-reader.js', import.meta.url), 'utf8');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const deferred = () => {
  let resolve;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
};
async function until(check, message) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (check()) return;
    await pause(10);
  }
  assert.fail(message);
}
function readerDisabled(station, connector) {
  const input = { value: '', setAttribute() {}, addEventListener() {} };
  const window = {};
  vm.runInNewContext(readerCode, {
    window,
    fetch() {
      assert.fail('Unexpected browser POST');
    },
  });
  const update = window.bindRfidReader(input, {}, { classList: { toggle() {} } }, connector);
  const state = station.snapshot();
  update(
    state,
    state.connectors.find((c) => c.id === connector),
    true,
  );
  return input.disabled;
}
async function setup(t, { count = 4, failFirst = false, boot } = {}) {
  const rx = [];
  let cp,
    attempts = 0,
    boots = 0;
  const rpc = new ocpp.RPCServer({ protocols: ['ocpp1.6'], strictMode: true });
  rpc.auth((accept, reject, handshake) => {
    assert.equal(handshake.password?.toString(), 'local-test-password');
    attempts++;
    if (failFirst && attempts === 1) return reject(503);
    accept();
  });
  rpc.on('client', (c) => {
    cp = c;
    c.handle('BootNotification', async ({ params }) => {
      rx.push({ action: 'BootNotification', params });
      const status = boot ? await boot(++boots) : 'Accepted';
      return { status, currentTime: new Date().toISOString(), interval: 6 };
    });
    for (const action of ['StatusNotification', 'MeterValues', 'StopTransaction'])
      c.handle(action, ({ params }) => {
        rx.push({ action, params });
        return {};
      });
    c.handle('Heartbeat', () => ({ currentTime: new Date().toISOString() }));
    c.handle('Authorize', ({ params }) => {
      rx.push({ action: 'Authorize', params });
      return { idTagInfo: { status: params.idTag === TAG ? 'Accepted' : 'Invalid' } };
    });
    c.handle('StartTransaction', ({ params }) => {
      rx.push({ action: 'StartTransaction', params });
      return { transactionId: 1234, idTagInfo: { status: 'Accepted' } };
    });
  });
  const http = await rpc.listen(0, '127.0.0.1');
  const station = createStation({
    cpId: 'LOCAL-BOOT-RETRY',
    csmsUrl: `ws://127.0.0.1:${http.address().port}/ocpp`,
    authPassword: 'local-test-password',
    retryMs: 75,
    evInfo: false,
    spec: {
      kind: 'dc',
      ratedKw: 240,
      guns: Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        type: i === count - 1 ? 'type2' : 'ccs2',
        maxKw: 60,
      })),
    },
  });
  t.after(async () => {
    await station.close();
    await rpc.close({ force: true });
  });
  return {
    station,
    rx,
    cp: () => cp,
    attempts: () => attempts,
    count: (action) => rx.filter((m) => m.action === action).length,
  };
}

for (const entry of ['start', 'activate'])
  for (const count of [4, 8])
    test(`${entry}: initial handshake failure retries Boot before USB on ${count} mixed guns`, async (t) => {
      const reply = deferred();
      const h = await setup(t, { count, failFirst: true, boot: () => reply.promise });
      t.after(() => reply.resolve('Accepted'));
      await h.station.act('plug', { connector: count });
      const result = await h.station[entry]();
      if (entry === 'activate') {
        assert.equal(result.ok, false);
        assert.equal(result.rejected, false);
      }
      assert.equal(h.station.snapshot().net.booted, false);
      await until(() => h.station.snapshot().net.state === 'online', 'retry did not open socket');
      assert.equal(h.station.snapshot().net.epoch, 1);
      assert.equal(readerDisabled(h.station, count), true);
      assert.equal(
        (await h.station.act('swipeReader', { connector: count, idTag: TAG })).code,
        'network',
      );
      assert.equal(h.count('Authorize'), 0);
      await until(
        () => h.count('BootNotification') === 1,
        'first successful socket stayed online/unbooted without BootNotification',
      );
      assert.ok(h.attempts() >= 2);
      assert.equal(h.rx[0].action, 'BootNotification');
      reply.resolve('Accepted');
      await until(
        () => h.station.snapshot().net.booted && h.count('StatusNotification') >= count + 1,
        'accepted Boot did not publish all connector statuses',
      );
      assert.equal(h.station.snapshot().net.epoch, 1);
      assert.equal(h.count('BootNotification'), 1);
      assert.equal(readerDisabled(h.station, count), false);
      assert.equal(
        (await h.station.act('swipeReader', { connector: count, idTag: TAG })).code,
        'started',
      );
      assert.deepEqual(
        h.rx
          .filter((m) => ['Authorize', 'StartTransaction'].includes(m.action))
          .map((m) => m.action),
        ['Authorize', 'StartTransaction'],
      );
    });

for (const status of ['Pending', 'Rejected'])
  test(`${status} Boot: reconnect still needs Accepted before USB`, async (t) => {
    const reply = deferred();
    const h = await setup(t, { boot: (n) => (n === 1 ? status : reply.promise) });
    t.after(() => reply.resolve('Accepted'));
    await h.station.start();
    await h.station.act('plug', { connector: 4 });
    assert.equal(h.station.snapshot().net.booted, false);
    assert.equal(readerDisabled(h.station, 4), true);
    await h.cp().close({ force: true });
    await until(() => h.station.snapshot().net.epoch === 2, 'unbooted socket did not reconnect');
    await until(
      () => h.count('BootNotification') === 2,
      'unaccepted Boot was skipped on reconnect',
    );
    assert.equal(h.station.snapshot().net.booted, false);
    assert.equal(readerDisabled(h.station, 4), true);
    assert.equal(
      (await h.station.act('swipeReader', { connector: 4, idTag: TAG })).code,
      'network',
    );
    assert.equal(h.count('Authorize'), 0);
    reply.resolve('Accepted');
    await until(() => h.station.snapshot().net.booted, 'second Boot was not accepted');
    assert.equal(readerDisabled(h.station, 4), false);
  });

test('EXP-01: reconnect after Accepted Boot keeps USB ready without another Boot', async (t) => {
  const h = await setup(t);
  await h.station.start();
  await h.station.act('plug', { connector: 4 });
  assert.equal(h.station.snapshot().net.booted, true);
  await h.cp().close({ force: true });
  await until(
    () => h.station.snapshot().net.epoch === 2 && h.station.snapshot().net.state === 'online',
    'booted socket did not reconnect',
  );
  assert.equal(h.count('BootNotification'), 1);
  assert.equal(h.station.snapshot().net.booted, true);
  assert.equal(readerDisabled(h.station, 4), false);
  assert.equal((await h.station.act('swipeReader', { connector: 4, idTag: TAG })).code, 'started');
  assert.equal(h.count('Authorize'), 1);
  assert.equal(h.count('StartTransaction'), 1);
  assert.equal(h.count('BootNotification'), 1);
});
