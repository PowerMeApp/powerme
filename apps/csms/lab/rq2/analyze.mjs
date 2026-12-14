/**
 * Tổng hợp kết quả RQ2 (T142) từ một hoặc nhiều rows.jsonl — không cần CSMS hay DB.
 *
 *   node lab/rq2/analyze.mjs <rows.jsonl>... [--out <thư mục>]
 *
 * Nhiều file được gộp theo (kịch bản, seed, k); trùng thì dòng đọc sau thắng. Có nhiều seed thì báo
 * thêm từng seed bên cạnh bảng gộp (tracker 12/12 mục B). Ghi summary.md + summary.csv.
 *
 * Theo ADR-0024/0025 smart không còn `brief`: tuyến thiếu → `unavailable`. Request thiếu tuyến
 * (kể cả thiếu một phần) được tính là unavailable, vẫn nằm trong n. Delta và thắng / hoà / thua chỉ
 * tính trên request còn lại; tỉ lệ unavailable báo riêng. Hoà = |delta| ≤ 1 phút (TIE_MIN).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { wilson } from '../rq1/metrics.mjs';
import { verdict } from './score.mjs';

export function readRows(files) {
  const byKey = new Map();
  for (const file of files) {
    const bytes = readFileSync(file);
    const text = (file.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.phase !== 'request') continue;
      byKey.set(`${row.scenario}|${row.seed}|${row.k}`, row);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => a.scenario.localeCompare(b.scenario) || a.seed - b.seed || a.k - b.k,
  );
}

export function stats(values) {
  const xs = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!xs.length) return { n: 0, mean: null, median: null, p90: null };
  const at = (q) => xs[Math.max(0, Math.ceil(xs.length * q) - 1)];
  const mid = xs.length / 2;
  return {
    n: xs.length,
    mean: round2(xs.reduce((s, x) => s + x, 0) / xs.length),
    median: round2(xs.length % 2 ? xs[Math.floor(mid)] : (xs[mid - 1] + xs[mid]) / 2),
    p90: round2(at(0.9)),
  };
}

export function verdicts(deltas) {
  const counts = { win: 0, tie: 0, loss: 0 };
  for (const d of deltas) {
    const v = verdict(d);
    if (v) counts[v]++;
  }
  const n = counts.win + counts.tie + counts.loss;
  const w = wilson(counts.win, n);
  return {
    n,
    ...counts,
    win_rate: w.p === null ? null : round3(w.p),
    win_lo: round3(w.lo),
    win_hi: round3(w.hi),
  };
}

function group(rows) {
  const pick = (side, field) => rows.map((r) => r[side]?.[field]);
  const out = {};
  for (const metric of ['start_min', 'target_min']) {
    out[metric] = {
      smart: stats(pick('smart', metric)),
      baseline: stats(pick('baseline', metric)),
      delta: stats(rows.map((r) => r[`delta_${metric}`])),
      verdicts: verdicts(rows.map((r) => r[`delta_${metric}`])),
    };
  }
  return out;
}

/**
 * Request tính là unavailable (vẫn nằm trong n, không bỏ): smart trả `unavailable`, HOẶC smart chỉ
 * có một phần tuyến / thiếu tuyến trong file ghi (Ân, 13/12). Delta chỉ tính trên phần còn lại.
 */
export const isUnavailable = (r) =>
  Boolean(r.unavailable || r.route_coverage?.partial || (r.replay_misses ?? 0) > 0);

export function summarizeRows(rs) {
  const unavailable = rs.filter(isUnavailable).length;
  const scored = rs.filter((r) => !isUnavailable(r));
  return {
    requests: rs.length,
    seeds: [...new Set(rs.map((r) => r.seed))].sort((a, b) => a - b),
    route_calls: rs.reduce((s, r) => s + (r.route_calls ?? 0), 0),
    unavailable,
    unavailable_rate: rs.length ? round3(unavailable / rs.length) : null,
    /** Số ca (bên × request) thiếu tuyến đã ghi phải chấm lái xe bằng đường thẳng. */
    straight_fallbacks: rs.reduce((s, r) => s + (r.straight_fallbacks ?? 0), 0),
    /** Request mà smart chỉ có một phần tuyến (route_coverage.partial). */
    partial_routes: rs.filter((r) => r.route_coverage?.partial).length,
    /** Request chạy lại có tuyến không nằm trong file ghi (thiếu do cách ghi, không do Vietmap). */
    replay_missing: rs.filter((r) => (r.replay_misses ?? 0) > 0).length,
    same_station: scored.filter((r) => r.smart.site_id === r.baseline.site_id).length,
    detours: {
      smart: scored.filter((r) => r.smart.detour).length,
      baseline: scored.filter((r) => r.baseline.detour).length,
    },
    all: group(scored),
  };
}

/** { <kịch bản>: { ...gộp mọi seed, by_seed: { <seed>: {...} } } } */
export function summarize(rows) {
  const scenarios = {};
  for (const name of [...new Set(rows.map((r) => r.scenario))]) {
    const rs = rows.filter((r) => r.scenario === name);
    const pooled = summarizeRows(rs);
    pooled.by_seed =
      pooled.seeds.length > 1
        ? Object.fromEntries(
            pooled.seeds.map((seed) => [seed, summarizeRows(rs.filter((r) => r.seed === seed))]),
          )
        : {};
    scenarios[name] = pooled;
  }
  return scenarios;
}

const fmt = (x) => (x === null || x === undefined ? '—' : String(x));
const pct = (x) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(1)} %`);
const METRICS = [
  ['start_min', 'Time until charging starts'],
  ['target_min', 'Time until charged'],
];

function block(lines, s) {
  lines.push(
    `Request: **${s.requests}** · seed: ${s.seeds.join(', ')} · \`unavailable\`: ${s.unavailable} (${pct(s.unavailable_rate)}) · lái xe theo đường thẳng (thiếu tuyến): ${s.straight_fallbacks} · smart thiếu một phần tuyến: ${s.partial_routes} (do file ghi: ${s.replay_missing}) · cùng trạm: ${s.same_station} · đi vòng: smart ${s.detours.smart}, baseline ${s.detours.baseline}`,
    '',
    '| Chỉ số | Bên | n | TB | Trung vị | p90 |',
    '|---|---|---|---|---|---|',
  );
  for (const [metric, title] of METRICS)
    for (const side of ['smart', 'baseline', 'delta']) {
      const x = s.all[metric][side];
      lines.push(
        `| ${title} | ${side} | ${x.n} | ${fmt(x.mean)} | ${fmt(x.median)} | ${fmt(x.p90)} |`,
      );
    }
  lines.push(
    '',
    '| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |',
    '|---|---|---|---|---|---|',
  );
  for (const [metric, title] of METRICS) {
    const v = s.all[metric].verdicts;
    lines.push(
      `| ${title} | ${v.n} | ${v.win} | ${v.tie} | ${v.loss} | ${pct(v.win_rate)} [${pct(v.win_lo)}, ${pct(v.win_hi)}] |`,
    );
  }
  lines.push('');
}

export function toMarkdown(summary, sources = []) {
  const lines = ['# RQ2 — Station Suggestion so với nearest compatible station', ''];
  if (sources.length) lines.push(`Nguồn: ${sources.map((s) => `\`${s}\``).join(', ')}`, '');
  lines.push(
    'Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.',
    '',
  );
  for (const [name, s] of Object.entries(summary)) {
    lines.push(`## ${name}${s.seeds.length > 1 ? ' — gộp các seed' : ''}`, '');
    block(lines, s);
    for (const [seed, x] of Object.entries(s.by_seed)) {
      lines.push(`### ${name} — seed ${seed}`, '');
      block(lines, x);
    }
  }
  return lines.join('\n');
}

export function toCsv(summary) {
  const rows = [
    [
      'scenario',
      'seed',
      'requests',
      'unavailable',
      'unavailable_rate',
      'straight_fallbacks',
      'partial_routes',
      'replay_missing',
      'metric',
      'side',
      'n',
      'mean',
      'median',
      'p90',
      'win',
      'tie',
      'loss',
      'win_rate',
      'win_lo',
      'win_hi',
    ],
  ];
  for (const [name, pooled] of Object.entries(summary))
    for (const [seed, s] of [['all', pooled], ...Object.entries(pooled.by_seed)])
      for (const [metric] of METRICS)
        for (const side of ['smart', 'baseline', 'delta']) {
          const x = s.all[metric][side];
          const v = side === 'delta' ? s.all[metric].verdicts : {};
          rows.push([
            name,
            seed,
            s.requests,
            s.unavailable,
            s.unavailable_rate,
            s.straight_fallbacks,
            s.partial_routes,
            s.replay_missing,
            metric,
            side,
            x.n,
            x.mean,
            x.median,
            x.p90,
            v.win,
            v.tie,
            v.loss,
            v.win_rate,
            v.win_lo,
            v.win_hi,
          ]);
        }
  return (
    rows.map((r) => r.map((v) => (v === null || v === undefined ? '' : v)).join(',')).join('\n') +
    '\n'
  );
}

export function writeSummary(files, outDir) {
  const summary = summarize(readRows(files));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    path.join(outDir, 'summary.md'),
    toMarkdown(
      summary,
      files.map((f) => path.relative(outDir, f)),
    ) + '\n',
  );
  writeFileSync(path.join(outDir, 'summary.csv'), toCsv(summary));
  return summary;
}

const round2 = (x) => (x === null ? null : Math.round(x * 100) / 100);
const round3 = (x) => (x === null ? null : Math.round(x * 1000) / 1000);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' } },
  });
  if (!positionals.length) {
    console.error('Cách dùng: node lab/rq2/analyze.mjs <rows.jsonl>... [--out <thư mục>]');
    process.exit(2);
  }
  const out = values.out ?? path.dirname(positionals[0]);
  const summary = writeSummary(positionals, out);
  console.log(JSON.stringify(summary, null, 2));
  console.log(`Đã ghi ${path.join(out, 'summary.md')}`);
}
