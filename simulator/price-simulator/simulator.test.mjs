import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { profileInput } from './model.mjs';
import { createPriceSimulatorServer } from './server.mjs';

const values = {
  start: '2026-12-02T23:00',
  end: '2026-12-03T01:00',
  amount: '7.5',
  mode: 'power',
  tariffs: ['vn-dong-gia'],
};
test('power crossing midnight becomes an integer Wh profile in UTC+7', () => {
  assert.deepEqual(profileInput(values), {
    source: {
      profile: {
        start: values.start + ':00+07:00',
        end: values.end + ':00+07:00',
        energy_wh: 15000,
      },
    },
    tariffs: values.tariffs,
  });
  assert.equal(
    profileInput({ ...values, mode: 'energy', amount: '0.001' }).source.profile.energy_wh,
    1,
  );
});
test('invalid dates, spans, quantities and tariff selections cannot be submitted', () => {
  for (const change of [
    { start: '2026-02-30T23:00' },
    { end: values.start },
    { end: '2026-12-10T01:00' },
    { amount: '0' },
    { amount: 'NaN' },
    { amount: '5001' },
    { mode: 'other' },
    { tariffs: [] },
    { tariffs: ['a', 'a'] },
  ])
    assert.throws(() => profileInput({ ...values, ...change }));
});
const listen = async (server) => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
};
const close = async (server) => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
};
test('standalone UI serves only public assets with security headers and no auth', async () => {
  const server = createPriceSimulatorServer();
  const base = await listen(server);
  try {
    const redirect = await fetch(base + '/price-simulator', { redirect: 'manual' });
    assert.equal(redirect.status, 308);
    for (const name of ['', 'app.js', 'model.mjs', 'styles.css']) {
      const response = await fetch(base + '/price-simulator/' + name);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.equal(response.headers.get('set-cookie'), null);
      assert.ok((await response.text()).length > 100);
    }
    const image = await fetch(base + '/price-simulator/ev-illustration.webp');
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/webp');
    assert.equal(Buffer.from(await image.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
    for (const path of [
      '/price-simulator/server.mjs',
      '/price-simulator/../server.mjs',
      '/api/admin/v1/pricing/templates',
      '/api/public/v1/pricing/templates',
    ])
      assert.equal((await fetch(base + path)).status, 404);
    assert.equal((await fetch(base + '/price-simulator/', { method: 'POST' })).status, 405);
    assert.deepEqual(await (await fetch(base + '/health')).json(), { ok: true });
  } finally {
    await close(server);
  }
});
test('local proxy forwards only public requests, strips credentials and preserves rate errors', async () => {
  let calls = 0;
  const upstream = createServer((req, res) => {
    calls++;
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '12' });
    res.end('{"error":"rate_limited"}');
  });
  const csmsUrl = await listen(upstream);
  const server = createPriceSimulatorServer({ csmsUrl });
  const base = await listen(server);
  try {
    const response = await fetch(base + '/api/public/v1/pricing/templates', {
      headers: { Authorization: 'Bearer private', Cookie: 'private=1' },
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '12');
    assert.deepEqual(await response.json(), { error: 'rate_limited' });
    assert.equal((await fetch(base + '/api/admin/v1/pricing/templates')).status, 404);
    assert.equal((await fetch(base + '/api/public/v1/pricing/templates?x=1')).status, 404);
    assert.equal(calls, 1);
  } finally {
    await close(server);
    await close(upstream);
  }
});
