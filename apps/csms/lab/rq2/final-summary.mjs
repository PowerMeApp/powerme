/**
 * File tóm tắt cuối RQ2 (T142) theo yêu cầu của Ân 13/12: mỗi dòng = lần ghi × kịch bản.
 *
 *   node lab/rq2/final-summary.mjs lab/rq2/results/replay-<lần ghi 1> lab/rq2/results/replay-<lần ghi 2> \
 *        [--out lab/rq2/results]
 *
 * Cột: n, unavailable, rồi với start (chỉ số phụ, Time until charging starts) và finish (chỉ số chính,
 * Time until charged): mean / median / p90 của phút tiết kiệm (baseline − smart, dương = gợi ý sớm
 * hơn) và số request better / equal / worse (|delta| ≤ 1 phút là equal). Faulty thêm số lần đi vòng
 * của mỗi bên. Gộp mọi seed trong thư mục. Khoảng Wilson để Ân tự tính.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readRows, summarizeRows } from './analyze.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' } },
});
if (!positionals.length) {
  console.error(
    'Cách dùng: node lab/rq2/final-summary.mjs <thư mục replay-…>... [--out <thư mục>]',
  );
  process.exit(2);
}
const vn = (iso) =>
  iso
    ? new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(iso))
    : '';

const lines = [];
for (const dir of positionals.map((d) => path.resolve(d))) {
  for (const scenario of readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()) {
    const seeds = readdirSync(path.join(dir, scenario))
      .filter((d) => d.startsWith('seed-'))
      .map((d) => path.join(dir, scenario, d));
    const files = seeds
      .map((d) => [path.join(d, 'rows.jsonl'), path.join(d, 'rows.jsonl.gz')].find(existsSync))
      .filter(Boolean);
    if (!files.length) continue;
    const meta = JSON.parse(readFileSync(path.join(seeds[0], 'meta.json'), 'utf8'));
    const s = summarizeRows(readRows(files));
    const side = (metric) => {
      const d = s.all[metric].delta;
      const v = s.all[metric].verdicts;
      return [d.mean, d.median, d.p90, v.win, v.tie, v.loss];
    };
    lines.push({
      recording: meta.routes_file?.window ?? path.basename(dir),
      recorded_vn: `${vn(meta.routes_file?.recorded_at)} – ${vn(meta.routes_file?.finished_at).slice(-5)}`,
      routes_file: meta.routes_file?.file ?? '',
      scenario,
      seeds: s.seeds.join(' '),
      n: s.requests,
      unavailable: s.unavailable,
      start: side('start_min'),
      finish: side('target_min'),
      detours: scenario === 'faulty' ? [s.detours.smart, s.detours.baseline] : ['', ''],
      commit: meta.commit ?? '',
      raw: path.relative(process.cwd(), path.join(dir, scenario)),
    });
  }
}

const header = [
  'recording',
  'recorded_vn',
  'scenario',
  'seeds',
  'n',
  'unavailable',
  'start_mean',
  'start_median',
  'start_p90',
  'start_better',
  'start_equal',
  'start_worse',
  'finish_mean',
  'finish_median',
  'finish_p90',
  'finish_better',
  'finish_equal',
  'finish_worse',
  'detours_smart',
  'detours_nearest',
  'routes_file',
  'harness_commit',
  'raw_dir',
];
const rows = lines.map((l) => [
  l.recording,
  l.recorded_vn,
  l.scenario,
  l.seeds,
  l.n,
  l.unavailable,
  ...l.start,
  ...l.finish,
  ...l.detours,
  l.routes_file,
  l.commit,
  l.raw,
]);
const csvCell = (v) =>
  v === null || v === undefined
    ? ''
    : /[",\n]/.test(String(v))
      ? `"${String(v).replaceAll('"', '""')}"`
      : v;
const out = path.resolve(values.out ?? path.dirname(path.resolve(positionals[0])));
writeFileSync(
  path.join(out, 'final-summary.csv'),
  [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n',
);

const md = [
  '# RQ2 — tóm tắt cuối (mỗi dòng = lần ghi × kịch bản)',
  '',
  'Phút tiết kiệm = trạm gần nhất − gợi ý thông minh (dương = gợi ý sớm hơn), tính theo trạng thái thật của kịch bản. **finish** = Time until charged (chỉ số chính); **start** = Time until charging starts (chỉ số phụ). better / equal / worse: > +1 / trong ±1 / < −1 phút (cùng trạm luôn là equal). Thống kê trên n − unavailable request; request thiếu tuyến tính là unavailable. Đi vòng: số lần trạm được chọn hỏng thật, phải sang trạm khác.',
  '',
  '| Lần ghi | Giờ ghi | Kịch bản | n | unavailable | start TB | start trung vị | start p90 | start better / equal / worse | finish TB | finish trung vị | finish p90 | finish better / equal / worse | đi vòng gợi ý / gần nhất |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...lines.map(
    (l) =>
      `| ${l.recording} | ${l.recorded_vn} | ${l.scenario} | ${l.n} | ${l.unavailable} | ${l.start[0]} | ${l.start[1]} | ${l.start[2]} | ${l.start.slice(3).join(' / ')} | ${l.finish[0]} | ${l.finish[1]} | ${l.finish[2]} | ${l.finish.slice(3).join(' / ')} | ${l.scenario === 'faulty' ? l.detours.join(' / ') : '—'} |`,
  ),
  '',
  `Seed: ${[...new Set(lines.map((l) => l.seeds))].join('; ')}. Commit harness lúc chạy: ${[...new Set(lines.map((l) => l.commit.slice(0, 8)))].join(', ')}.`,
  '',
];
writeFileSync(path.join(out, 'final-summary.md'), md.join('\n'));
console.log(md.join('\n'));
