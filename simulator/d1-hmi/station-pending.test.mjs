// QA-16 — trụ "chờ kích hoạt": CSMS báo trụ vừa onboard (KHÔNG có mật khẩu) → simulator hiện trụ
// nhưng chưa nối; người demo nhập mật khẩu ở trang trụ → Kích hoạt → nối CSMS. Sai mật khẩu (401) →
// quay lại chờ kích hoạt. Khởi động lại vẫn giữ trạng thái chờ, file không bao giờ có mật khẩu khi chờ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ocpp from 'ocpp-rpc';

const { RPCServer } = ocpp;
const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'Qa16-pending_pw.Test42';
const ID = 'QA16-CP-01';

/** CSMS giả: chỉ nhận ID với đúng mật khẩu (và trụ env không mật khẩu); đếm lần bắt tay của ID. */
async function fakeCsms() {
  const boots = [];
  const attempts = [];
  const server = new RPCServer({ protocols: ['ocpp1.6'], strictMode: true });
  server.auth((accept, reject, handshake) => {
    if (handshake.identity === ID) attempts.push(handshake.password?.toString() ?? null);
    const ok =
      handshake.identity === 'RH24D1-00001' ||
      (handshake.identity === ID && handshake.password?.toString() === PW);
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
  return { boots, attempts, server, url: `ws://127.0.0.1:${http.address().port}` };
}

async function startHmi(csmsUrl, file) {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      CSMS_URL: csmsUrl,
      CP_ID: 'RH24D1-00001',
      HMI_PORT: '0',
      RETRY_MS: '300',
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
const post = (base, p, body) =>
  fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const station = async (base) =>
  (await (await fetch(base + '/api/tong')).json()).stations.find((s) => s.cpId === ID);
async function waitOnline(base) {
  for (let i = 0; i < 60; i++) {
    if ((await station(base))?.net.state === 'online') return;
    await sleep(100);
  }
  assert.fail(`${ID} không online`);
}

const PENDING = {
  username: ID,
  spec: 'dc120:120/60',
  code: 'PM-D1-HCM-0099',
  name: 'PowerMe Dai hoc FPT TP.HCM · DC 120 kW',
  address: 'Khu Cong nghe cao, TP Thu Duc',
};

test('chờ kích hoạt → sai mật khẩu quay lại chờ → đúng mật khẩu thì nối; restart giữ trạng thái', async (t) => {
  const csms = await fakeCsms();
  const dir = mkdtempSync(path.join(tmpdir(), 'qa16-'));
  const file = path.join(dir, 'added.json');
  let hmi = await startHmi(csms.url, file);
  t.after(async () => {
    await hmi.stop();
    await csms.server.close({ force: true });
  });

  // CSMS gửi kèm mật khẩu → 400 (route này không bao giờ nhận mật khẩu).
  assert.equal(
    (await post(hmi.base, '/api/stations/pending', { ...PENDING, password: PW })).status,
    400,
  );

  // Báo trụ chờ → 201; hiện trên trang tổng ở pending, KHÔNG có lần bắt tay nào tới CSMS.
  const r = await post(hmi.base, '/api/stations/pending', PENDING);
  assert.equal(r.status, 201, await r.clone().text());
  await sleep(800);
  let st = await station(hmi.base);
  assert.equal(st.pending, true);
  assert.equal(st.displayCode, 'PM-D1-HCM-0099');
  assert.equal(st.connectors.length, 2);
  assert.notEqual(st.net.state, 'online');
  assert.deepEqual(csms.attempts, []);
  assert.equal((await fetch(hmi.base + `/tru/${ID}`)).status, 200);
  // Hành động HMI bị chặn khi còn chờ (không nút nào làm trụ tự nối không mật khẩu).
  assert.equal((await post(hmi.base, `/api/${ID}/reboot`, {})).status, 409);
  // Báo lại (CSMS gọi lần hai) → 200, vẫn chờ.
  assert.equal((await post(hmi.base, '/api/stations/pending', PENDING)).status, 200);
  // File lưu trụ chờ KHÔNG có mật khẩu.
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [
    {
      id: ID,
      pending: true,
      spec: 'dc120:120/60',
      series: 'D1',
      name: PENDING.name,
      code: PENDING.code,
      address: PENDING.address,
    },
  ]);

  // Restart → vẫn chờ, vẫn không nối.
  await hmi.stop();
  hmi = await startHmi(csms.url, file);
  await sleep(800);
  assert.equal((await station(hmi.base)).pending, true);
  assert.deepEqual(csms.attempts, []);

  // Mật khẩu rỗng → 400; sai → 401 và quay lại chờ, không tự thử lại.
  assert.equal(
    (await post(hmi.base, `/api/stations/${ID}/activate`, { password: '' })).status,
    400,
  );
  const wrong = await post(hmi.base, `/api/stations/${ID}/activate`, { password: 'sai-mat-khau' });
  assert.equal(wrong.status, 401);
  st = await station(hmi.base);
  assert.equal(st.pending, true);
  await sleep(1000); // > RETRY_MS: nếu có vòng thử lại thì đã có thêm lần bắt tay
  assert.deepEqual(csms.attempts, ['sai-mat-khau']);
  assert.equal(readFileSync(file, 'utf8').includes('sai-mat-khau'), false);

  // Đúng mật khẩu → 200, nối, Boot đúng model theo spec; hết pending; trùng → 409.
  const ok = await post(hmi.base, `/api/stations/${ID}/activate`, { password: PW });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal((await ok.json()).connected, true);
  await waitOnline(hmi.base);
  assert.equal((await station(hmi.base)).pending, false);
  assert.ok(csms.boots.some((b) => b.id === ID && b.model === 'DC-120'));
  assert.equal(
    (await post(hmi.base, `/api/stations/${ID}/activate`, { password: PW })).status,
    409,
  );
  assert.equal((await post(hmi.base, '/api/stations/pending', PENDING)).status, 409);
  assert.equal(
    (await post(hmi.base, '/api/stations/pending', { ...PENDING, code: 'PM-D1-HCM-0100' })).status,
    409,
  );
  assert.equal((await (await fetch(hmi.base + '/api/tong')).text()).includes(PW), false);
  assert.equal(hmi.output().includes(PW), false);

  // Sau kích hoạt, file có mật khẩu (như QA-12) để restart tự nối lại.
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved[0].pending, undefined);
  await hmi.stop();
  hmi = await startHmi(csms.url, file);
  await waitOnline(hmi.base);
});

test('nút cũ "Nối bằng simulator" (POST /api/stations kèm mật khẩu) gặp trụ chờ → kích hoạt luôn', async (t) => {
  const csms = await fakeCsms();
  const dir = mkdtempSync(path.join(tmpdir(), 'qa16-'));
  const hmi = await startHmi(csms.url, path.join(dir, 'added.json'));
  t.after(async () => {
    await hmi.stop();
    await csms.server.close({ force: true });
  });
  assert.equal((await post(hmi.base, '/api/stations/pending', PENDING)).status, 201);
  const r = await post(hmi.base, '/api/stations', { ...PENDING, password: PW });
  assert.equal(r.status, 201, await r.clone().text());
  await waitOnline(hmi.base);
  assert.equal((await station(hmi.base)).pending, false);
});

test('serial cũ offline: thay cấu hình giả lập bằng trụ chờ mới, giữ trụ thứ hai cùng trạm', async (t) => {
  const csms = await fakeCsms();
  const dir = mkdtempSync(path.join(tmpdir(), 'qa16-stale-'));
  const file = path.join(dir, 'added.json');
  const hmi = await startHmi(csms.url, file);
  t.after(async () => {
    await hmi.stop();
    await csms.server.close({ force: true });
  });
  const oldPassword = 'old-demo-pw';
  assert.equal(
    (await post(hmi.base, '/api/stations', { ...PENDING, password: oldPassword })).status,
    201,
  );
  for (let i = 0; i < 60 && (await station(hmi.base)).net.state !== 'offline'; i++) await sleep(50);
  assert.equal((await station(hmi.base)).net.state, 'offline');
  assert.equal((await post(hmi.base, '/api/stations/pending', PENDING)).status, 409);
  const updated = {
    ...PENDING,
    code: 'PM-D1-HCM-1107',
    name: 'DEMO2 · DC 60 kW',
    spec: 'dc60:60/60',
  };
  const second = { ...updated, username: 'QA16-CP-02', code: 'PM-YJ-HCM-1108' };
  assert.equal((await post(hmi.base, '/api/stations/pending', updated)).status, 200);
  assert.equal((await post(hmi.base, '/api/stations/pending', second)).status, 201);
  const list = (await (await fetch(hmi.base + '/api/tong')).json()).stations;
  assert.deepEqual(
    list.filter((s) => s.name === updated.name).map((s) => [s.displayCode, s.pending]),
    [
      [updated.code, true],
      [second.code, true],
    ],
  );
  assert.equal(readFileSync(file, 'utf8').includes(oldPassword), false);
});

for (const n of [4, 8])
  test(`T235 ${n}-gun pending JSON restores before activation and retains AC override`, async (t) => {
    const csms = await fakeCsms();
    const file = path.join(mkdtempSync(path.join(tmpdir(), 't235-pending-')), 'added.json');
    let hmi = await startHmi(csms.url, file);
    t.after(async () => {
      await hmi.stop();
      await csms.server.close({ force: true });
    });
    const spec = {
      kind: 'dc',
      ratedKw: 240,
      guns: Array.from({ length: n }, (_, i) => ({
        id: i + 1,
        type: i === 3 ? 'type2' : 'ccs2',
        maxKw: i === 3 ? 22 : 60,
      })),
    };
    assert.equal((await post(hmi.base, '/api/stations/pending', { ...PENDING, spec })).status, 201);
    assert.equal(readFileSync(file, 'utf8').includes(PW), false);
    await hmi.stop();
    hmi = await startHmi(csms.url, file);
    const before = await (await fetch(hmi.base + `/api/${ID}/state`)).json();
    assert.equal(before.pending, true);
    assert.equal(before.connectors.length, n);
    assert.equal(before.connectors[3].reportsSoc, false);
    assert.equal(
      (await post(hmi.base, `/api/stations/${ID}/activate`, { password: PW })).status,
      200,
    );
    await waitOnline(hmi.base);
    const after = await (await fetch(hmi.base + `/api/${ID}/state`)).json();
    assert.equal(after.connectors.length, n);
    assert.equal(after.connectors[3].kind, 'ac');
  });
