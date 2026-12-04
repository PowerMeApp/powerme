import { Script } from 'node:vm';
import { JSDOM } from 'jsdom';
// QA-12 — thêm trụ ĐÃ onboard từ trang tổng: dán tên đăng nhập + mật khẩu → trụ nối CSMS bằng Basic
// Auth, lưu file (0600) để khởi động lại vẫn nối, gỡ được; chặn dữ liệu sai và yêu cầu khác origin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ocpp from 'ocpp-rpc';

const { RPCServer } = ocpp;
const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'Xk9-onboard_pw.Test42';

/** CSMS giả: chỉ nhận identity DEMO01 với đúng mật khẩu; ghi lại BootNotification. */
async function fakeCsms() {
  const boots = [];
  const server = new RPCServer({ protocols: ['ocpp1.6'], strictMode: true });
  server.auth((accept, reject, handshake) => {
    const ok =
      handshake.identity === 'RH24D1-00001' ||
      (handshake.identity === 'DEMO01' && handshake.password?.toString() === PW);
    return ok ? accept() : reject(401);
  });
  server.on('client', (c) => {
    c.handle('BootNotification', ({ params }) => {
      boots.push({ id: c.identity, model: params.chargePointModel });
      return { status: 'Accepted', currentTime: new Date().toISOString(), interval: 60 };
    });
    c.handle('StatusNotification', () => ({}));
    c.handle('Heartbeat', () => ({ currentTime: new Date().toISOString() }));
    c.handle('MeterValues', () => ({}));
  });
  const http = await server.listen(0, '127.0.0.1');
  return { boots, server, url: `ws://127.0.0.1:${http.address().port}` };
}

/** Chạy server.mjs thật (HMI cổng ngẫu nhiên) → { base, stop }. */
async function startHmi(csmsUrl, file) {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      CSMS_URL: csmsUrl,
      CP_ID: 'RH24D1-00001',
      HMI_PORT: '0',
      RETRY_MS: '500',
      SIM_STATIONS_FILE: file,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 100 && !/http:\/\/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
  const port = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out)?.[1];
  assert.ok(port, `HMI không khởi động: ${out}`);
  return {
    base: `http://127.0.0.1:${port}`,
    output: () => out,
    stop: () =>
      new Promise((r) => {
        child.once('exit', r);
        child.kill('SIGTERM');
      }),
  };
}
const post = (base, p, body, headers = {}) =>
  fetch(base + p, {
    method: p.startsWith('/api/stations/') ? 'DELETE' : 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
async function waitOnline(base, id) {
  for (let i = 0; i < 60; i++) {
    const tong = await (await fetch(base + '/api/tong')).json();
    const st = tong.stations.find((s) => s.cpId === id);
    if (st?.net.state === 'online') return st;
    await sleep(100);
  }
  assert.fail(`${id} không online`);
}

test('thêm trụ đã onboard: nối bằng Basic Auth, lưu 0600, khởi động lại tự nối, gỡ được', async (t) => {
  const csms = await fakeCsms();
  const dir = mkdtempSync(path.join(tmpdir(), 'qa12-'));
  const file = path.join(dir, 'added.json');
  t.after(() => csms.server.close({ force: true }));

  let hmi = await startHmi(csms.url, file);
  const body = {
    url: 'wss://powerme-staging.example/ocpp/DEMO01',
    username: 'DEMO01',
    password: PW,
    spec: 'dc220:220/220',
    code: 'PM-DEMO-HCM-1105',
    name: 'Trụ thử onboard',
  };

  // Dữ liệu sai → 400, không lộ mật khẩu trong thông báo.
  for (const bad of [
    { ...body, username: 'DEMO02' }, // đuôi URL khác tên đăng nhập
    { ...body, password: '' },
    { ...body, password: 'có khoảng trắng' },
    { ...body, spec: 'dc220' },
    { ...body, username: '../x' },
    { ...body, url: 'https://x/ocpp/DEMO01' },
  ]) {
    const r = await post(hmi.base, '/api/stations', bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal((await r.text()).includes(PW), false);
  }
  // Trang lạ gọi hộ (CSRF) hoặc không phải JSON → 403.
  assert.equal(
    (await post(hmi.base, '/api/stations', body, { origin: 'http://evil.example' })).status,
    403,
  );
  assert.equal(
    (
      await fetch(hmi.base + '/api/stations', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify(body),
      })
    ).status,
    403,
  );

  // Thêm đúng → 201, trụ nối, Boot đúng model theo spec.
  const r = await post(hmi.base, '/api/stations', body);
  assert.equal(r.status, 201, await r.clone().text());
  const st = await waitOnline(hmi.base, 'DEMO01');
  assert.equal(st.added, true);
  assert.equal(st.displayCode, 'PM-DEMO-HCM-1105');
  assert.equal(st.connectors.length, 2);
  assert.ok(csms.boots.some((b) => b.id === 'DEMO01' && b.model === 'DC-220'));
  assert.equal((await fetch(hmi.base + '/tru/DEMO01')).status, 200);
  // Trùng → 409; API tổng không bao giờ chứa mật khẩu; log không in mật khẩu.
  assert.equal((await post(hmi.base, '/api/stations', body)).status, 409);
  assert.equal((await (await fetch(hmi.base + '/api/tong')).text()).includes(PW), false);
  assert.equal(hmi.output().includes(PW), false);

  // File lưu (POSIX: quyền 0600).
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(
    saved.map((s) => [s.id, s.spec]),
    [['DEMO01', 'dc220:220/220']],
  );
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);

  // Khởi động lại → trụ tự nối lại từ file.
  await hmi.stop();
  hmi = await startHmi(csms.url, file);
  t.after(() => hmi.stop());
  await waitOnline(hmi.base, 'DEMO01');

  // Trụ từ env không gỡ được; trụ đã thêm gỡ được và biến khỏi file.
  assert.equal((await post(hmi.base, '/api/stations/RH24D1-00001', {})).status, 409);
  assert.equal((await post(hmi.base, '/api/stations/DEMO01', {})).status, 200);
  const tong = await (await fetch(hmi.base + '/api/tong')).json();
  assert.deepEqual(
    tong.stations.map((s) => s.cpId),
    ['RH24D1-00001'],
  );
  assert.equal((await fetch(hmi.base + '/tru/DEMO01')).status, 404);
  assert.ok(existsSync(file));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), []);
});

test('sai mật khẩu: trụ vẫn được thêm nhưng ở OFFLINE (CSMS trả 401), không bị lưu sai lệch', async (t) => {
  const csms = await fakeCsms();
  const dir = mkdtempSync(path.join(tmpdir(), 'qa12-'));
  const hmi = await startHmi(csms.url, path.join(dir, 'added.json'));
  t.after(async () => {
    await hmi.stop();
    await csms.server.close({ force: true });
  });
  const r = await post(hmi.base, '/api/stations', {
    username: 'DEMO01',
    password: 'sai-mat-khau',
    spec: 'ac22:22',
  });
  assert.equal(r.status, 201);
  await sleep(1500);
  const st = (await (await fetch(hmi.base + '/api/tong')).json()).stations.find(
    (s) => s.cpId === 'DEMO01',
  );
  assert.notEqual(st.net.state, 'online');
  assert.equal(st.connectors.length, 1);
  assert.equal(
    csms.boots.some((b) => b.id === 'DEMO01'),
    false,
  );
});

for (const n of [4, 8])
  test(`T235 mixed ${n}-gun config survives API add/restart and renders every HMI control`, async (t) => {
    const csms = await fakeCsms();
    const dir = mkdtempSync(path.join(tmpdir(), 't235-add-'));
    const file = path.join(dir, 'added.json');
    let hmi = await startHmi(csms.url, file);
    t.after(async () => {
      await hmi.stop();
      await csms.server.close({ force: true });
    });
    const guns = Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      type: i === 3 ? 'type2' : i === 2 ? 'gbt' : 'ccs2',
      maxKw: i === 3 ? 22 : 60,
    }));
    const body = {
      username: 'DEMO01',
      password: PW,
      code: 'PM-T235-DEMO',
      spec: { kind: 'dc', ratedKw: 240, guns },
    };
    for (const bad of [[], [...guns, guns[0]], [{ id: 0, maxKw: 60 }], [{ id: 9, maxKw: 60 }]])
      assert.equal(
        (await post(hmi.base, '/api/stations', { ...body, spec: { ...body.spec, guns: bad } }))
          .status,
        400,
      );
    assert.equal((await post(hmi.base, '/api/stations', body)).status, 201);
    await waitOnline(hmi.base, 'DEMO01');
    await hmi.stop();
    hmi = await startHmi(csms.url, file);
    await waitOnline(hmi.base, 'DEMO01');
    const state = await (await fetch(hmi.base + '/api/DEMO01/state')).json();
    assert.equal(state.connectors.length, n);
    assert.equal(state.connectors[3].type, 'type2');
    assert.equal(state.connectors[3].reportsSoc, false);
    assert.equal(state.connectors[2].type, 'gbt');
    const html = await (await fetch(hmi.base + '/tru/DEMO01')).text();
    const dom = new JSDOM(html, {
      url: hmi.base + '/tru/DEMO01?3d=off',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    t.after(() => dom.window.close());
    const events = {};
    const errors = [];
    dom.window.console.error = (...args) => errors.push(args.join(' '));
    dom.window.EventSource = class {
      addEventListener(name, fn) {
        events[name] = fn;
      }
    };
    dom.window.matchMedia = () => ({ matches: false });
    dom.window.fetch = (url, options) => fetch(new URL(url, dom.window.location), options);
    for (const name of ['rfid-reader.js', 'tru-sac.js'])
      new Script(readFileSync(new URL('./public/' + name, import.meta.url), 'utf8')).runInContext(
        dom.getInternalVMContext(),
      );
    for (const script of dom.window.document.querySelectorAll('script:not([src])'))
      if (script.type !== 'importmap')
        new Script(script.textContent).runInContext(dom.getInternalVMContext());
    events.state({ data: JSON.stringify(state) });
    assert.equal(dom.window.document.querySelectorAll('main > section[id^="gun"]').length, n);
    assert.equal(dom.window.document.querySelectorAll('#phien .jr').length, n);
    assert.equal(dom.window.document.querySelectorAll('#trGuns .trg').length, n);
    assert.ok(
      dom.window.document
        .querySelector(`#gun${n}`)
        .textContent.includes(`Súng ${String.fromCharCode(64 + n)}`),
    );
    assert.ok(
      dom.window.document.querySelector(`#gun${n} input[data-f="reader"]`) ||
        dom.window.document.querySelector(`#gun${n} input`),
    );
    assert.deepEqual(errors, []);
  });
