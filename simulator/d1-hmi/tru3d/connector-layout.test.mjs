import { drawScreen } from './src/screen.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { connectorSlots } from './src/connector-layout.mjs';
for (const n of [1, 2, 4, 8])
  test(`T235 ${n} layout keeps docks, LED segments and car lanes apart`, () => {
    const slots = connectorSlots(Array.from({ length: n }, (_, i) => i + 1));
    assert.equal(slots.length, n);
    for (const a of slots) {
      assert.equal(a.multi, n > 2);
      assert.equal(a.label, String.fromCharCode(64 + a.id));
      for (const b of slots.filter((b) => b.id > a.id && b.side === a.side)) {
        assert.ok(Math.abs(a.dockY - b.dockY) > 0.36, 'dock height is 0.36 m');
        assert.ok(Math.abs(a.carZ - b.carZ) > 1.52, 'car width including bevels is 1.52 m');
        assert.ok(Math.abs(a.dockY - b.dockY) > 0.32, 'multi-gun LED segments do not overlap');
      }
    }
  });
test('T235 sparse gun identities retain labels while using distinct existing sides', () => {
  assert.deepEqual(
    connectorSlots([1, 3]).map((s) => [s.id, s.label, s.side]),
    [
      [1, 'A', -1],
      [3, 'C', 1],
    ],
  );
});

for (const n of [1, 2, 4, 8])
  test(`T235 LCD paints all ${n} actual labels and caches unchanged content`, () => {
    const text = [];
    const ctx = new Proxy(
      {},
      {
        get(_, key) {
          if (key === 'fillText') return (value) => text.push(value);
          if (key === 'measureText') return (value) => ({ width: value.length * 10 });
          if (key === 'createLinearGradient') return () => ({ addColorStop() {} });
          return () => {};
        },
      },
    );
    const s = {
      net: { state: 'online' },
      simTime: new Date().toISOString(),
      speed: 1,
      connectors: Array.from({ length: n }, (_, i) => ({
        id: i + 1,
        label: String.fromCharCode(65 + i),
        status: 'Available',
        soc: null,
      })),
    };
    const key = drawScreen(ctx, s, { Available: '#00ff00' }, null);
    for (const c of s.connectors) assert.ok(text.includes(c.label));
    const before = text.length;
    assert.equal(drawScreen(ctx, s, { Available: '#00ff00' }, key), key);
    assert.equal(text.length, before);
  });
