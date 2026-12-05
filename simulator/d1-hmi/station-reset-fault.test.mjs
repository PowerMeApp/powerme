// WF-04 1/E và 2/G: Reset từ CSMS chữa được lỗi tạm thời (súng về Available, sự cố → t5) nhưng không
// chữa lỗi phần cứng (súng Faulted lại, sự cố → t6). Sau Reset, súng báo Unavailable trước trạng thái thật.
import test from 'node:test';
import assert from 'node:assert/strict';
import ocpp from 'ocpp-rpc';
import { createStation } from './station.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, message) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (check()) return;
    await pause(10);
  }
  assert.fail(message);
}

async function setup(t) {
  const rx = [];
  let cp = null;
  const rpc = new ocpp.RPCServer({ protocols: ['ocpp1.6'], strictMode: true });
  rpc.auth((accept) => accept());
  rpc.on('client', (c) => {
    cp = c;
    c.handle('BootNotification', ({ params }) => {
      rx.push({ action: 'BootNotification', params });
      return { status: 'Accepted', currentTime: new Date().toISOString(), interval: 60 };
    });
    for (const action of ['StatusNotification', 'MeterValues', 'StopTransaction'])
      c.handle(action, ({ params }) => {
        rx.push({ action, params });
        return {};
      });
    c.handle('Heartbeat', () => ({ currentTime: new Date().toISOString() }));
  });
  const http = await rpc.listen(0, '127.0.0.1');
  const station = createStation({
    cpId: 'LOCAL-RESET-FAULT',
    csmsUrl: `ws://127.0.0.1:${http.address().port}/ocpp`,
    authPassword: 'local-test-password',
    retryMs: 75,
    rebootMs: 50,
    evInfo: false,
    spec: {
      kind: 'dc',
      ratedKw: 120,
      guns: [
        { id: 1, type: 'ccs2', maxKw: 60 },
        { id: 2, type: 'ccs2', maxKw: 60 },
      ],
    },
  });
  t.after(async () => {
    await station.close();
    await rpc.close({ force: true });
  });
  await station.start();
  await until(() => rx.some((m) => m.action === 'BootNotification'), 'no first boot');
  await until(() => cp && station.snapshot().net.booted, 'not booted');
  const boots = () => rx.filter((m) => m.action === 'BootNotification').length;
  /** StatusNotification of a connector sent after the n-th Boot, in order. */
  const statusesAfterBoot = (n, connectorId) => {
    let seen = 0;
    const out = [];
    for (const m of rx) {
      if (m.action === 'BootNotification') seen++;
      else if (
        seen >= n &&
        m.action === 'StatusNotification' &&
        m.params.connectorId === connectorId
      )
        out.push(`${m.params.status}/${m.params.errorCode}`);
    }
    return out;
  };
  /** Send Reset like the CSMS and wait for the next boot's final status of connector 1. */
  const reset = async (type) => {
    const before = boots();
    const res = await cp.call('Reset', { type });
    assert.deepEqual(res, { status: 'Accepted' });
    await until(() => boots() === before + 1, 'no boot after Reset');
    // The whole boot: both connectors' final status (closing mid-boot would race the station).
    for (const no of [1, 2])
      await until(
        () => statusesAfterBoot(before + 1, no).some((s) => !s.startsWith('Unavailable')),
        `no final status of connector ${no} after Reset`,
      );
    await until(() => station.snapshot().net.booted, 'not booted again');
    return statusesAfterBoot(before + 1, 1);
  };
  return { station, reset, statusesAfterBoot, boots };
}

test('transient fault (InternalError): Reset clears it, Unavailable then Available', async (t) => {
  const h = await setup(t);
  await h.station.act('fault', { connector: 1, errorCode: 'InternalError' });
  assert.equal(h.station.snapshot().connectors[0].faultClearsOnReset, true);
  assert.deepEqual(await h.reset('Soft'), ['Unavailable/NoError', 'Available/NoError']);
  assert.equal(h.station.snapshot().connectors[0].errorCode, 'NoError');
});

test('hardware fault (GroundFailure): still Faulted after Reset, via Unavailable', async (t) => {
  const h = await setup(t);
  await h.station.act('fault', { connector: 1, errorCode: 'GroundFailure' });
  assert.equal(h.station.snapshot().connectors[0].faultClearsOnReset, false);
  assert.deepEqual(await h.reset('Hard'), ['Unavailable/NoError', 'Faulted/GroundFailure']);
});

test('HMI override: a hardware code marked "clears on Reset" clears; a transient one kept stays', async (t) => {
  const h = await setup(t);
  await h.station.act('fault', { connector: 1, errorCode: 'GroundFailure', clearsOnReset: true });
  assert.deepEqual(await h.reset('Soft'), ['Unavailable/NoError', 'Available/NoError']);
  await h.station.act('fault', { connector: 1, errorCode: 'InternalError', clearsOnReset: false });
  assert.deepEqual(await h.reset('Soft'), ['Unavailable/NoError', 'Faulted/InternalError']);
  const bad = await h.station.act('fault', {
    connector: 1,
    errorCode: 'InternalError',
    clearsOnReset: 'yes',
  });
  assert.equal(bad.ok, false);
});

test('a boot that is not a Reset (HMI reboot) keeps the fault and sends no Unavailable', async (t) => {
  const h = await setup(t);
  await h.station.act('fault', { connector: 1, errorCode: 'InternalError' });
  const before = h.boots();
  await h.station.act('reboot', {});
  await until(() => h.boots() === before + 1, 'no boot after HMI reboot');
  await until(() => h.statusesAfterBoot(before + 1, 1).length > 0, 'no status after reboot');
  assert.deepEqual(h.statusesAfterBoot(before + 1, 1), ['Faulted/InternalError']);
});
