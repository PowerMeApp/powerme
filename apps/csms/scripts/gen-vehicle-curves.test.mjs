// T251-C: script sinh khối vehicle_charge_curves. Chạy: node --test apps/csms/scripts/gen-vehicle-curves.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BEGIN,
  END,
  SEED_PATH,
  buildBlock,
  curveRow,
  main,
  replaceBlock,
} from './gen-vehicle-curves.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const car = (over = {}) => ({
  id: 'x1',
  brand: 'Hãng',
  modelName: "Xe 'một'",
  voltageClass: 400,
  curve: [
    [0, 10],
    [50, 20.5],
    [100, 2],
  ],
  sources: [{ field: 'curve', url: 'https://example.com/a', note: 'ghi chú' }],
  assumed: [],
  ...over,
});

/** Thư mục giả lập gốc repo, chỉ có seed-app.sql. */
function fakeRoot(seedText) {
  const root = mkdtempSync(path.join(tmpdir(), 'gen-curves-'));
  mkdirSync(path.join(root, path.dirname(SEED_PATH)), { recursive: true });
  writeFileSync(path.join(root, SEED_PATH), seedText);
  return root;
}
const quiet = async (fn) => {
  const [log, err] = [console.log, console.error];
  console.log = console.error = () => {};
  try {
    return await fn();
  } finally {
    [console.log, console.error] = [log, err];
  }
};

test('khối sinh ổn định giữa hai lần chạy, escape dấu nháy, chỉ có LF', () => {
  const a = buildBlock([car(), car({ id: 'x2', modelName: 'Xe hai', voltageClass: 800 })]);
  assert.equal(buildBlock([car(), car({ id: 'x2', modelName: 'Xe hai', voltageClass: 800 })]), a);
  assert.ok(!a.includes('\r'));
  assert.match(a, /'Xe ''một''', 400, false,/);
  assert.match(a, /'\[\[0,10\],\[50,20\.5\],\[100,2\]\]'/);
  const seed = `trước\n${BEGIN}\ncũ\n${END}\nsau\n`;
  const once = replaceBlock(seed, a);
  assert.equal(replaceBlock(once, a), once);
  assert.ok(once.startsWith(`trước\n${BEGIN}\n`) && once.endsWith(`${END}\nsau\n`));
});

test('ghi chú 301 ký tự, đường cong không nguồn, SoC lẻ: báo lỗi, không cắt âm thầm', () => {
  const src = (note) => [{ field: 'curve', url: 'https://example.com/a', note }];
  assert.doesNotThrow(() => curveRow(car({ sources: src('ạ'.repeat(300)) })));
  assert.throws(() => curveRow(car({ sources: src('ạ'.repeat(301)) })), /x1: .*301 ký tự/);
  assert.throws(() => curveRow(car({ sources: [] })), /x1: curve không có nguồn/);
  const assumed = curveRow(car({ sources: [], assumed: ['curve'] }));
  assert.deepEqual([assumed.isAssumed, assumed.url, assumed.note], [true, null, null]);
  const bad = [
    [0, 10],
    [50.5, 20],
    [100, 2],
  ];
  assert.throws(() => curveRow(car({ curve: bad })), /SoC 50\.5/);
});

test('--check: khớp trả 0, khối bị sửa tay trả 1; đầu vào CRLF vẫn khớp', async () => {
  const real = readFileSync(path.join(ROOT, SEED_PATH), 'utf8');
  assert.equal(await quiet(() => main(['--check'], fakeRoot(real))), 0);
  assert.equal(await quiet(() => main(['--check'], fakeRoot(real.replaceAll('\n', '\r\n')))), 0);
  const edited = real.replace("'[[0,14],", "'[[0,15],");
  assert.notEqual(edited, real);
  assert.equal(await quiet(() => main(['--check'], fakeRoot(edited))), 1);
  const root = fakeRoot(edited);
  assert.equal(await quiet(() => main([], root)), 0);
  assert.equal(readFileSync(path.join(root, SEED_PATH), 'utf8'), real.replaceAll('\r\n', '\n'));
});

test('thiếu hoặc lặp dòng đánh dấu thì báo lỗi', () => {
  assert.throws(() => replaceBlock('không có gì\n', 'x\n'), /dòng đánh dấu/);
  assert.throws(() => replaceBlock(`${BEGIN}\n${END}\n${BEGIN}\n${END}\n`, 'x\n'), /dòng đánh dấu/);
});
