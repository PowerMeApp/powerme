// T251 PR D — runner --hmi: dựng đúng URL/body từng bước, gặp bước csms.* thì in hướng dẫn và chờ
// người bấm Enter (stdin giả). HTTP server giả chạy một trụ thật trong tiến trình (×240) + CSMS giả.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { createStation } from '../station.mjs';
import { parseSpec, withModel } from '../model.mjs';
import { startFakeCsms } from './fake-csms.mjs';
import { caseFits, csmsInstruction, hmiTarget, loadCatalog, runHmi } from './run.mjs';

const catalog = loadCatalog();

test('hmiTarget: user:mật khẩu trong URL → Basic Auth, bỏ khỏi URL', () => {
  const a = hmiTarget('https://sim:b%40d@staging.example/sim/');
  assert.equal(a.base, 'https://staging.example/sim');
  assert.equal(a.headers.authorization, `Basic ${Buffer.from('sim:b@d').toString('base64')}`);
  const b = hmiTarget('http://127.0.0.1:8100');
  assert.equal(b.base, 'http://127.0.0.1:8100');
  assert.equal(b.headers.authorization, undefined);
});

test('caseFits / --list: chỉ ca khớp model trụ; trụ 1 súng không chạy ca súng 2', () => {
  const snap = (spec) => ({ spec });
  const yj = snap({ model: 'RHDC120K-YJ-EU', kind: 'dc', ratedKw: 120, guns: 2 });
  const fit = catalog.cases.filter((c) => caseFits(c, yj));
  assert.ok(fit.length > 0);
  assert.ok(fit.every((c) => c.charger.model === 'RHDC120K-YJ-EU'));
  const ac = snap({ model: 'AC-22', kind: 'ac', ratedKw: 22, guns: 1 });
  assert.ok(catalog.cases.filter((c) => caseFits(c, ac)).every((c) => c.charger.kind === 'ac'));
  const oneGun = snap({ model: 'RHDC120K-YJ-EU', kind: 'dc', ratedKw: 120, guns: 1 });
  assert.ok(!catalog.cases.some((c) => c.levels.event === 'gun2' && caseFits(c, oneGun)));
});

test('hướng dẫn bước CSMS: hết ngân sách nói rõ cần tài xế số dư thấp hoặc "cần kiểm ở T263"', () => {
  const kb = catalog.cases.find((c) => c.levels.ending === 'budget');
  const text = csmsInstruction('csms.budgetStop', {}, { txId: 9, kb });
  assert.match(text, /số dư thấp/);
  assert.match(text, /cần kiểm ở T263/);
  assert.match(csmsInstruction('csms.remoteStop', {}, { txId: 9, kb }), /app/);
});

test('--hmi chạy một ca dừng từ app: URL/body đúng từng bước, chờ Enter ở bước csms, in minh chứng', async (t) => {
  const kb = catalog.cases
    .filter((c) => c.levels.ending === 'remote' && c.levels.event === 'none')
    .sort((a, b) => a.predicted.minutes - b.predicted.minutes)[0];
  assert.ok(kb, 'cần một ca không sự kiện + dừng từ app');
  const csms = await startFakeCsms();
  const ch = kb.charger;
  const spec =
    ch.kind === 'ac' ? parseSpec(ch.spec) : withModel(parseSpec(ch.spec), ch.model, ch.series);
  const station = createStation({
    csmsUrl: csms.url,
    cpId: 'HMI-T',
    spec,
    speed: 240,
    meterInterval: 10,
  });
  await station.start();
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({
      method: req.method,
      url: req.url,
      body: body ? JSON.parse(body) : null,
      auth: req.headers.authorization,
    });
    const m = /^\/api\/([^/]+)\/([^/]+)$/.exec(req.url);
    res.setHeader('content-type', 'application/json');
    if (!m || m[1] !== 'HMI-T')
      return res.end(JSON.stringify({ ok: false, message: 'không có trụ' }));
    if (req.method === 'GET' && m[2] === 'state')
      return res.end(JSON.stringify(station.snapshot()));
    // Trụ giả giữ ×240 để test nhanh; vẫn trả ok cho lệnh đổi tốc độ ×20.
    if (m[2] === 'speed') return res.end(JSON.stringify({ ok: true, message: 'Tốc độ ×20' }));
    res.end(JSON.stringify(await station.act(m[2], JSON.parse(body))));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await station.close();
    await csms.close();
    server.close();
  });
  const url = `http://demo:pw@127.0.0.1:${server.address().port}`;
  // stdin giả: người thao tác đọc hướng dẫn, bấm Dừng trên "app" (CSMS gửi RemoteStop), rồi Enter.
  const input = new PassThrough();
  const output = new PassThrough();
  const rl = readline.createInterface({ input, output, terminal: false });
  const prompts = [];
  const ask = (text) =>
    new Promise((resolve) => {
      prompts.push(text);
      rl.once('line', () => resolve());
      const tx = station.snapshot().connectors[0].txId;
      csms.remoteStop(tx).then(() => input.write('\n'));
    });
  const lines = [];
  const rows = await runHmi([kb], {
    url,
    cpId: 'HMI-T',
    ask,
    out: (x) => lines.push(x),
    pollMs: 20,
  });
  rl.close();
  t.diagnostic(lines.join('\n'));
  assert.equal(rows[0].ok, true, rows[0].failures?.join('; '));
  // Thứ tự lệnh: tốc độ ×20 trước, rồi đúng các bước của catalog (URL + body).
  const posts = calls.filter((c) => c.method === 'POST');
  assert.deepEqual(posts[0], {
    method: 'POST',
    url: '/api/HMI-T/speed',
    body: { value: 20 },
    auth: posts[0].auth,
  });
  const want = kb.steps.filter((s) => !s.action.startsWith('csms.'));
  const got = posts.slice(1, 1 + want.length).map((c) => [c.url, c.body]);
  assert.deepEqual(
    got,
    want.map((s) => [`/api/HMI-T/${s.action}`, s.args]),
  );
  assert.ok(calls.every((c) => c.auth === `Basic ${Buffer.from('demo:pw').toString('base64')}`));
  assert.ok(calls.some((c) => c.method === 'GET' && c.url === '/api/HMI-T/state'));
  // Bước csms.remoteStop: in hướng dẫn và chờ Enter đúng một lần.
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], new RegExp(`\\[${kb.id}\\].*app`));
  // Bảng minh chứng có transactionId và kWh.
  assert.equal(rows[0].reason, 'Remote');
  assert.ok(rows[0].txId != null && rows[0].kwh > 0 && rows[0].startSim && rows[0].stopSim);
  assert.ok(lines.some((l) => l.startsWith(`| ${kb.id} | HMI-T | 1 | ${rows[0].txId} |`)));
});
