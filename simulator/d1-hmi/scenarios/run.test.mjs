// T251 PR D — runner offline: điều kiện `at`, kiểm kỳ vọng phía trụ, chạy thật vài ca ngắn.
// Toàn bộ catalog chạy bằng `node simulator/d1-hmi/scenarios/run.mjs` (CI chạy --quick).
import test from 'node:test';
import assert from 'node:assert/strict';
import { atHolds, ONLINE_SETTLE_MIN } from './steps.mjs';
import { checkStation, loadCatalog, runAll } from './run.mjs';

const catalog = loadCatalog();
const T0 = Date.parse('2026-12-21T00:00:00Z');
const state = ({ min = 0, soc = 20, status = 'Charging', net = 'online' } = {}) => ({
  simTime: new Date(T0 + min * 60_000).toISOString(),
  net: { state: net },
  connectors: [{ id: 1, soc, status, txActive: true, elapsed: min * 60 }],
});
const timer = (extra = {}) => ({ txStart: T0, statusSince: {}, onlineSince: T0, ...extra });

test('atHolds: start, soc, simMin, trạng thái + phút, mạng', () => {
  assert.equal(atHolds('start', state(), timer()), true);
  assert.equal(atHolds({ soc: 30 }, state({ soc: 29.9 }), timer()), false);
  assert.equal(atHolds({ soc: 30 }, state({ soc: 30 }), timer()), true);
  assert.equal(
    atHolds({ soc: 30 }, { ...state(), connectors: [{ id: 1, soc: null }] }, timer()),
    false,
  );
  assert.equal(atHolds({ simMin: 10 }, state({ min: 9.9 }), timer()), false);
  assert.equal(atHolds({ simMin: 10 }, state({ min: 10 }), timer()), true);
  const t = timer({ statusSince: { SuspendedEV: T0 + 30 * 60_000 } });
  assert.equal(atHolds({ status: 'SuspendedEV', simMin: 75 }, state({ min: 104 }), t), false);
  assert.equal(atHolds({ status: 'SuspendedEV', simMin: 75 }, state({ min: 105 }), t), true);
  assert.equal(atHolds({ status: 'SuspendedEV', simMin: 75 }, state({ min: 200 }), timer()), false);
  assert.equal(atHolds({ net: 'offline' }, state({ net: 'connecting' }), timer()), true);
  assert.equal(atHolds({ net: 'offline' }, state(), timer()), false);
  // 'online' chỉ đúng khi đã online lại đủ ONLINE_SETTLE_MIN phút (phát bù xong trước).
  const back = timer({ onlineSince: T0 + 50 * 60_000 });
  assert.equal(atHolds({ net: 'online' }, state({ min: 51 }), back), false);
  assert.equal(atHolds({ net: 'online' }, state({ min: 50 + ONLINE_SETTLE_MIN }), back), true);
  assert.equal(atHolds({ soc: 40, net: 'online' }, state({ min: 60, soc: 39 }), back), false);
});

test('checkStation: lý do dừng hoặc Wh sai thì báo không đạt', () => {
  const kb = catalog.cases.find((c) => c.levels.event === 'none' && c.levels.ending === 'local');
  const mv = (wh, ts) => ({
    action: 'MeterValues',
    conn: 1,
    params: {
      connectorId: 1,
      transactionId: 7,
      meterValue: [
        {
          timestamp: ts,
          sampledValue: [
            { measurand: 'Energy.Active.Import.Register', value: String(wh) },
            { measurand: 'Power.Offered', value: '1000' },
          ],
        },
      ],
    },
  });
  const status = (s) => ({
    action: 'StatusNotification',
    conn: 1,
    params: { connectorId: 1, status: s },
  });
  const rx = [
    status('Preparing'),
    {
      action: 'StartTransaction',
      conn: 1,
      params: { connectorId: 1, meterStart: 1000, timestamp: '2026-12-21T00:00:00Z' },
    },
    status('Charging'),
    mv(1500, '2026-12-21T00:01:00Z'),
    status('Finishing'),
    {
      action: 'StopTransaction',
      conn: 1,
      params: {
        transactionId: 7,
        meterStop: 1500,
        reason: 'Local',
        timestamp: '2026-12-21T00:02:00Z',
      },
    },
  ];
  const obs = { firstLimitedBy: kb.expect.station.limitedByStart, tickErrors: 0, queueMax: {} };
  const res = { txId: 7, final: { wh: 500 } };
  const ok = checkStation(kb, res, obs, rx, 120);
  assert.deepEqual(
    ok.filter((c) => !c.ok),
    [],
  );
  const bad = checkStation(
    kb,
    res,
    obs,
    rx.map((m) =>
      m.action === 'StopTransaction' ? { ...m, params: { ...m.params, reason: 'Remote' } } : m,
    ),
    120,
  );
  assert.ok(bad.some((c) => !c.ok && c.name === 'Stop reason'));
  const wh = checkStation(kb, { ...res, final: { wh: 499 } }, obs, rx, 120);
  assert.ok(wh.some((c) => !c.ok && c.name.startsWith('meterStop')));
});

test('chạy offline: ca ngắn nhất có mất mạng rồi nối lại, có súng 2, có profile — mọi kỳ vọng phía trụ đạt', async (t) => {
  const shortest = (pred) =>
    catalog.cases.filter(pred).sort((a, b) => a.predicted.minutes - b.predicted.minutes)[0];
  const picks = [
    shortest((c) => c.levels.event === 'drop-reconnect' && c.levels.ending !== 'suspend-idle'),
    shortest((c) => c.levels.event === 'gun2'),
    shortest((c) => c.levels.event === 'profile' && c.levels.ending !== 'suspend-idle'),
  ];
  const results = await runAll(picks);
  for (const r of results) {
    t.diagnostic(`${r.id}: ${r.ok ? 'đạt' : r.failures.join('; ')} (${r.realSec} s, tx ${r.txId})`);
    assert.equal(r.ok, true, `${r.id}: ${r.failures.join('; ')}`);
    assert.ok(r.checks.length >= 6, `${r.id}: ${r.checks.length} kiểm`);
    assert.ok(r.txId != null);
  }
});
