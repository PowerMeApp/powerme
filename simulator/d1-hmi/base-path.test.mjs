// QA-17 — HMI chạy được dưới đường dẫn con (Caddy `handle_path /sim/*`, có mật khẩu) mà vẫn chạy ở
// gốc (tunnel 8100): mọi URL trong trang là TƯƠNG ĐỐI; POST qua HTTPS (Origin https://<Host>) được nhận,
// Origin lạ vẫn bị chặn. Proxy giả dưới đây làm đúng việc của Caddy: bỏ tiền tố /sim, giữ nguyên Host.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startHmi() {
  const dir = mkdtempSync(path.join(tmpdir(), 'qa17-'));
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      CSMS_URL: 'ws://127.0.0.1:9/ocpp', // không có CSMS — trang vẫn phải phục vụ được
      CP_ID: 'QA17-0001',
      HMI_PORT: '0',
      RETRY_MS: '60000',
      SIM_STATIONS_FILE: path.join(dir, 'added.json'),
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
    port: Number(port),
    stop: () =>
      new Promise((r) => {
        child.once('exit', r);
        child.kill('SIGTERM');
      }),
  };
}

/** Proxy kiểu Caddy handle_path: /sim/x → /x, giữ Host của client, stream cả SSE. */
async function startProxy(hmiPort) {
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith('/sim/')) {
      res.writeHead(404).end();
      return;
    }
    const up = http.request(
      {
        host: '127.0.0.1',
        port: hmiPort,
        method: req.method,
        path: req.url.slice(4),
        headers: req.headers,
      },
      (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      },
    );
    up.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const sockets = new Set();
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      for (const s of sockets) s.destroy();
      return new Promise((r) => server.close(r));
    },
  };
}

// Đường dẫn tuyệt đối tới tài nguyên của HMI → sẽ trượt khỏi /sim/.
const ABSOLUTE = /(?:href|src)="\/(?!\/)|['"`]\/(?:static|api|tong|events|vendor|tru3d|tru)\b/;

async function getOk(url, accept) {
  const ac = new AbortController();
  const r = await fetch(url, { headers: accept ? { accept } : {}, signal: ac.signal });
  ac.abort(); // SSE không tự đóng
  return r;
}

test('QA-17: trang tổng và trang trụ chạy dưới /sim/ (URL tương đối, tài nguyên tới được)', async (t) => {
  const hmi = await startHmi();
  const proxy = await startProxy(hmi.port);
  t.after(async () => {
    await proxy.close();
    await hmi.stop();
  });

  const tongUrl = `${proxy.base}/sim/`;
  const tong = await (await fetch(tongUrl)).text();
  assert.match(tong, /<html/i);
  assert.doesNotMatch(tong, ABSOLUTE, 'trang tổng còn đường dẫn tuyệt đối');
  for (const rel of ['static/bevel-tokens.css', 'api/tong'])
    assert.equal((await getOk(new URL(rel, tongUrl))).status, 200, rel);
  const sse = await getOk(new URL('tong/events', tongUrl));
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get('content-type') ?? '', /text\/event-stream/);

  const truUrl = `${proxy.base}/sim/tru/QA17-0001`;
  const tru = await (await fetch(truUrl)).text();
  assert.doesNotMatch(tru, ABSOLUTE, 'trang trụ còn đường dẫn tuyệt đối');
  for (const rel of [
    '../static/tru-sac.css',
    '../static/tru-sac.js',
    '../static/tru-3d.js',
    '../static/rfid-reader.js',
    '../vendor/qrcode.mjs',
    '../',
  ])
    assert.equal((await getOk(new URL(rel, truUrl))).status, 200, rel);
  for (const [page, html] of [
    [tongUrl, tong],
    [truUrl, tru],
  ]) {
    const logo = html.match(/src="([^"]*powerme-master-icon\.png)"/)?.[1];
    assert.ok(logo);
    const response = await fetch(new URL(logo, page));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
  const ev = await getOk(new URL('../events/QA17-0001', truUrl));
  assert.equal(ev.status, 200);
  assert.match(ev.headers.get('content-type') ?? '', /text\/event-stream/);
  // tru-3d.js nạp bundle bằng URL tương đối với chính nó.
  const js3d = await (await fetch(new URL('../static/tru-3d.js', truUrl))).text();
  assert.match(js3d, /import\('\.\.\/tru3d\/tru3d\.js'\)/);
});

test('QA-17: POST qua HTTPS (Origin https://<Host>) được nhận, Origin lạ vẫn 403', async (t) => {
  const hmi = await startHmi();
  const proxy = await startProxy(hmi.port);
  t.after(async () => {
    await proxy.close();
    await hmi.stop();
  });
  const host = new URL(proxy.base).host;
  const send = (origin) =>
    fetch(`${proxy.base}/sim/api/stations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({}), // thiếu trường → 400 nếu qua được lớp chặn CSRF
    });
  assert.equal((await send(`https://${host}`)).status, 400);
  assert.equal((await send(`http://${host}`)).status, 400);
  assert.equal((await send('https://evil.example')).status, 403);
  assert.equal((await send(`https://${host}.evil.example`)).status, 403);
});
