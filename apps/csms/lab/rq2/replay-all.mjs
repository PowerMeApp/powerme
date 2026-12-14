/**
 * Chạy đủ ma trận RQ2 offline cho MỘT file tuyến (T142, tracker 12/12 mục B):
 * quiet / peak / faulty × các seed × N request, lần lượt (cùng cổng Postgres nhúng).
 *
 *   node lab/rq2/replay-all.mjs --routes lab/rq2/routes-recorded-2026-12-13-normal.json
 *   node lab/rq2/replay-all.mjs --routes <file> --requests 200 --seeds 20261120   # bản sơ bộ
 *
 * Ghi results/replay-<ngày>-<khung giờ>/:
 *   <kịch bản>/seed-<n>/{rows.jsonl, meta.json, summary.md, summary.csv}
 *   <kịch bản>/{summary.md, summary.csv}   gộp các seed + bảng từng seed
 *   summary.md, summary.csv                 mọi kịch bản
 *   <file tuyến>                            bản sao (đã kiểm không có apikey)
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { writeSummary } from './analyze.mjs';
import { loadRoutes } from './replay.mjs';
import { SCENARIOS } from './scenarios.mjs';

const labDir = path.dirname(fileURLToPath(import.meta.url));

const { values } = parseArgs({
  options: {
    routes: { type: 'string' },
    requests: { type: 'string', default: '500' },
    seeds: { type: 'string', default: '20261120,20261121,20261122' },
    scenarios: { type: 'string', default: Object.keys(SCENARIOS).join(',') },
    out: { type: 'string' },
  },
});
if (!values.routes) {
  console.error('Cần --routes <file tuyến đã ghi>');
  process.exit(2);
}
const routesFile = path.resolve(values.routes);
const routes = loadRoutes(routesFile); // kiểm định dạng và không có apikey
const seeds = values.seeds.split(',').map((x) => x.trim());
const scenarios = values.scenarios.split(',').map((x) => x.trim());
for (const s of scenarios) if (!SCENARIOS[s]) throw new Error(`Kịch bản lạ: ${s}`);
const day = (routes.recorded_at ?? new Date().toISOString()).slice(0, 10);
const out = path.resolve(
  values.out ?? path.join(labDir, 'results', `replay-${day}-${routes.window ?? 'unknown'}`),
);
mkdirSync(out, { recursive: true });
copyFileSync(routesFile, path.join(out, path.basename(routesFile)));

const allRows = [];
for (const scenario of scenarios) {
  const rows = [];
  for (const seed of seeds) {
    const dir = path.join(out, scenario, `seed-${seed}`);
    if (existsSync(path.join(dir, 'rows.jsonl')))
      throw new Error(`${dir} đã có kết quả; xoá hoặc dùng --out khác`);
    console.log(`== ${scenario} seed ${seed} → ${dir}`);
    execFileSync(
      process.execPath,
      [
        path.join(labDir, 'run.mjs'),
        '--scenario',
        scenario,
        '--seed',
        seed,
        '--requests',
        values.requests,
        '--replay',
        routesFile,
        '--interval-ms',
        '0',
        '--out',
        dir,
      ],
      { stdio: 'inherit' },
    );
    rows.push(path.join(dir, 'rows.jsonl'));
  }
  writeSummary(rows, path.join(out, scenario));
  allRows.push(...rows);
}
writeSummary(allRows, out);
console.log(`Xong: ${path.join(out, 'summary.md')}`);
