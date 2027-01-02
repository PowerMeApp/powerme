// T251 PR D — generator cây kịch bản: tất định, phủ cặp, giữ nhánh rủi ro tiền, ràng buộc, --check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PATHS,
  buildCatalog,
  buildFactors,
  makeChecker,
  mismatches,
  outputs,
  readTree,
  validPairs,
} from './generate.mjs';

const GEN = fileURLToPath(new URL('generate.mjs', import.meta.url));
const tree = readTree();
const catalog = buildCatalog(tree);
const factors = buildFactors(tree);
const violation = makeChecker(tree, factors);
const tmp = () => mkdtempSync(join(tmpdir(), 't251-kb-'));

test('chạy hai lần ra đúng cùng catalog và tài liệu', async () => {
  const a = await outputs(tree);
  const b = await outputs(readTree());
  assert.equal(a.catalog, b.catalog);
  assert.equal(a.doc, b.doc);
  assert.ok(!a.catalog.includes('\r') && !a.doc.includes('\r'), 'chỉ LF');
});

test('file trong repo khớp tree.json (generate.mjs --check thoát 0)', () => {
  const r = spawnSync(process.execPath, [GEN, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('số ca trong 40–60, ID ổn định KB-01…', () => {
  const n = catalog.cases.length;
  assert.ok(n >= tree.caseRange[0] && n <= tree.caseRange[1], `${n} ca`);
  catalog.cases.forEach((c, i) => assert.equal(c.id, `KB-${String(i + 1).padStart(2, '0')}`));
  assert.equal(catalog.seed, 251);
});

test('mọi cặp mức hợp lệ đều được phủ', () => {
  const all = validPairs(factors, violation);
  const ids = factors.map((f) => f.id);
  const covered = new Set();
  for (const c of catalog.cases)
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        covered.add(`${ids[i]}=${c.levels[ids[i]]}|${ids[j]}=${c.levels[ids[j]]}`);
  const missing = all.filter((p) => !covered.has(p));
  assert.deepEqual(missing, []);
  assert.equal(catalog.stats.pairsCovered, all.length);
  assert.equal(catalog.stats.pairsTotal, all.length);
});

test('đủ tổ hợp rủi ro tiền: 2 × 4 − 1 (qua kết thúc × hết ngân sách) và không có sự kiện × 4', () => {
  const has = (event, ending) =>
    catalog.cases.some((c) => c.levels.event === event && c.levels.ending === ending);
  const moneyEnd = ['suspend-idle', 'unplug', 'fault', 'budget'];
  let n = 0;
  for (const ev of ['drop-reconnect', 'drop-through-end', 'none'])
    for (const end of moneyEnd) {
      if (ev === 'drop-through-end' && end === 'budget') {
        assert.ok(!has(ev, end), 'qua kết thúc × hết ngân sách bị loại');
        continue;
      }
      assert.ok(has(ev, end), `${ev} × ${end}`);
      n++;
    }
  assert.equal(n, 11);
  assert.equal(catalog.cases.filter((c) => c.seededBy === 'money').length, 11);
  assert.ok(has('drop-through-end', 'suspend-idle'), 'qua kết thúc × SuspendedEV giữ lại');
});

test('không ca nào vi phạm ràng buộc; xe cắm được súng; không AC × súng 2', () => {
  for (const c of catalog.cases) {
    assert.equal(violation(c.levels), null, `${c.id} vi phạm`);
    if (c.levels.charger === 'ac-22') {
      assert.notEqual(c.levels.vehicle, 'vf3', c.id);
      assert.notEqual(c.levels.event, 'gun2', c.id);
    }
    if (c.levels.event === 'drop-through-end')
      assert.ok(!['remote', 'budget'].includes(c.levels.ending), c.id);
  }
  assert.ok(catalog.stats.excluded.every((x) => x.count > 0 && x.reason));
});

test('ít nhất 2 ca trụ nóng dự đoán ≥ 55 °C (công suất giảm)', () => {
  const hot = catalog.cases.filter((c) => c.levels.event === 'hot-station');
  const reach = hot.filter((c) => c.expect.station.powerDrops);
  assert.ok(reach.length >= 2, `${reach.length}/${hot.length}`);
  for (const c of reach) {
    assert.ok(c.expect.station.predictedMaxTempC >= 55, c.id);
    assert.ok(
      c.expect.csms.some((l) => l.includes('station_limiting_power')),
      c.id,
    );
  }
  for (const c of hot.filter((x) => !x.expect.station.powerDrops))
    assert.ok(!c.expect.csms.some((l) => l.includes('station_limiting_power')), c.id);
});

test('bước chạy: tên hành động có thật, profile sau khi có phiên, tham số cụ thể', () => {
  const acts = new Set(['plug', 'swipe', 'stop', 'unplug', 'fault', 'ambient', 'drop']);
  const csms = new Set(['csms.remoteStop', 'csms.setChargingProfile', 'csms.budgetStop']);
  for (const c of catalog.cases) {
    for (const s of c.steps) {
      assert.ok(acts.has(s.action) || csms.has(s.action), `${c.id}: ${s.action}`);
      assert.ok(Number.isFinite(s.timeoutSimMin), `${c.id}: thiếu thời hạn`);
    }
    const plug = c.steps.find((s) => s.action === 'plug' && s.args.connector === 1).args;
    for (const k of ['vehicle', 'soc', 'sohPct', 'batteryTempC', 'targetSoc', 'onFull'])
      assert.ok(plug[k] !== undefined, `${c.id}: plug thiếu ${k}`);
    assert.equal(plug.onFull, c.levels.ending === 'full-stop' ? 'stop' : 'suspend');
    const prof = c.steps.find((s) => s.action === 'csms.setChargingProfile');
    if (prof) assert.notEqual(prof.at, 'start', `${c.id}: TxProfile cần transactionId`);
    if (c.charger.kind === 'ac')
      assert.ok(
        c.steps.every((s) => s.at === 'start' || s.at.soc === undefined),
        `${c.id}: AC không có SoC`,
      );
  }
});

test('TC chỉ ghi mã đã biết; không còn "chờ T253", "chờ #427"', () => {
  for (const c of catalog.cases) {
    const want = [
      ...(c.levels.event === 'gun2' ? ['TC-F21-02'] : []),
      ...(c.levels.ending === 'suspend-idle' ? ['TC-F20-03', 'TC-F20-04', 'TC-F20-05'] : []),
    ];
    assert.deepEqual(c.tc, want, c.id);
    if (c.levels.event === 'gun2')
      assert.ok(
        c.expect.csms.some((l) => l.includes('station_sharing_power')),
        c.id,
      );
  }
  assert.ok(!JSON.stringify(catalog).includes('#427'));
  assert.ok(!JSON.stringify(catalog).includes('T253'));
});

test('phí chiếm chỗ 8 ca suspend-idle theo giờ nhận: runner 0 đ; 75 phút giờ thật 80.000 / 60.000 đ', () => {
  const cases = catalog.cases.filter((c) => c.levels.ending === 'suspend-idle');
  const got = Object.fromEntries(
    cases.map((c) => [
      c.id,
      [c.expect.idleFee.runner.vnd, c.expect.idleFee.runner.reason, c.expect.idleFee.realTime?.vnd],
    ]),
  );
  assert.deepEqual(got, {
    'KB-01': [0, 'released', 60_000],
    'KB-05': [0, 'offline_stop', undefined],
    'KB-08': [0, 'released', 60_000],
    'KB-27': [0, 'released', 80_000],
    'KB-29': [0, 'offline_stop', undefined],
    'KB-37': [0, 'released', 80_000],
    'KB-40': [0, 'offline_stop', undefined],
    'KB-44': [0, 'released', 80_000],
  });
  for (const c of cases) {
    const fee = c.expect.csms.filter((l) => l.startsWith('Phí chiếm chỗ'));
    assert.equal(fee.length, c.expect.idleFee.realTime ? 2 : 1, c.id);
    assert.ok(fee[0].includes('runner ở ×20: 0 đ'), c.id);
    if (fee[1])
      assert.ok(
        fee[1].includes(c.drop || c.levels.soc.endsWith('-80') ? '60.000 đ' : '80.000 đ'),
        c.id,
      );
  }
  for (const c of catalog.cases.filter((x) => x.levels.ending === 'fault'))
    assert.equal(c.expect.idleFee.runner.vnd, 0, c.id);
});

test('--check thoát 1 khi catalog hoặc tài liệu bị sửa tay; CRLF vẫn khớp', async () => {
  const out = await outputs(tree);
  const dir = tmp();
  const paths = { catalog: join(dir, 'catalog.json'), doc: join(dir, 'doc.md') };
  writeFileSync(paths.catalog, out.catalog.replace(/\n/g, '\r\n'));
  writeFileSync(paths.doc, out.doc.replace(/\n/g, '\r\n'));
  assert.deepEqual(mismatches(out, paths), [], 'CRLF vẫn khớp');
  const run = () =>
    spawnSync(process.execPath, [GEN, '--check', '--catalog', paths.catalog, '--doc', paths.doc], {
      encoding: 'utf8',
    }).status;
  assert.equal(run(), 0);
  writeFileSync(paths.catalog, out.catalog.replace('"KB-01"', '"KB-99"'));
  assert.equal(run(), 1, 'catalog sửa tay');
  writeFileSync(paths.catalog, out.catalog);
  writeFileSync(paths.doc, out.doc + 'sửa tay\n');
  assert.equal(run(), 1, 'tài liệu sửa tay');
});

test('tree.json dạng CRLF ra cùng kết quả', async () => {
  const dir = tmp();
  const crlf = join(dir, 'tree.json');
  writeFileSync(crlf, readFileSync(PATHS.tree, 'utf8').replace(/\r?\n/g, '\r\n'));
  const a = await outputs(readTree(crlf));
  const b = await outputs(tree);
  assert.equal(a.catalog, b.catalog);
  assert.equal(a.doc, b.doc);
});
