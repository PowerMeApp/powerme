// run.mjs — chạy cây kịch bản T251 (catalog.json) theo hai chế độ (ADR-0032, mục "Cây kịch bản (PR D)").
//
//   node simulator/d1-hmi/scenarios/run.mjs [KB-07 KB-12 …] [--quick] [--speed N] [--concurrency N] [--json out.json]
//     Offline (mặc định, CI): mỗi ca tự dựng một trụ (createStation) và một CSMS giả trong cùng tiến trình;
//     bước csms.* do CSMS giả gửi. Kiểm tự động các kỳ vọng phía trụ. Thoát 1 nếu có ca không đạt.
//   node simulator/d1-hmi/scenarios/run.mjs --hmi http://127.0.0.1:8100 --cp <cpId> KB-07 [--json out.json]
//   node simulator/d1-hmi/scenarios/run.mjs --hmi <url> --cp <cpId> --list
//     Gọi HMI qua HTTP ở ×20 (người thao tác bước CSMS), in bảng minh chứng cho T263. Không đọc DB.
//     URL dạng https://<user>:<mật-khẩu>@<domain>/sim → gửi Basic Auth (không ghi mật khẩu thật vào repo).
//
// GIẢ ĐỊNH: thời gian mạng (rớt mạng, thử nối lại) là giây thật. Offline chạy ở ×speed nên co theo hệ số
//   20/speed để khoảng offline tính theo đồng hồ mô phỏng bằng khi chạy HMI ×20.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { createStation } from '../station.mjs';
import { parseSpec, withModel } from '../model.mjs';
import { startFakeCsms } from './fake-csms.mjs';
import { runSteps, evidence } from './steps.mjs';

export const CATALOG_PATH = fileURLToPath(new URL('catalog.json', import.meta.url));
/**
 * Tốc độ mặc định của runner offline (T251-D): mức cao nhất mà thời gian sạc còn lệch ≤ 3 % so với
 * simulateCharge khi chạy song song DEFAULT_CONCURRENCY ca trên 2 lõi (đo: ×240 lệch 1,04 %, ×480 lệch
 * 2,33 %). Lệch tăng theo bước mô phỏng của mỗi nhịp 250 ms.
 */
export const DEFAULT_SPEED = 480;
export const DEFAULT_CONCURRENCY = 6;
const HMI_SPEED = 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const loadCatalog = (path = CATALOG_PATH) => JSON.parse(readFileSync(path, 'utf8'));

// ── Offline ──────────────────────────────────────────────────────────────────
const specOf = (ch) =>
  ch.kind === 'ac' ? parseSpec(ch.spec) : withModel(parseSpec(ch.spec), ch.model, ch.series);
const tsOf = (m) =>
  Date.parse(m.action === 'MeterValues' ? m.params.meterValue[0].timestamp : m.params.timestamp);
const sv = (m, k) => m.params.meterValue[0].sampledValue.find((x) => x.measurand === k);
const numOf = (m, k) => (sv(m, k) ? Number(sv(m, k).value) : null);

/** Chạy một ca offline → kết quả kèm từng kỳ vọng phía trụ. */
export async function runOffline(kb, { speed = DEFAULT_SPEED } = {}) {
  const real0 = Date.now();
  const csms = await startFakeCsms();
  const scale = HMI_SPEED / speed;
  const station = createStation({
    csmsUrl: csms.url,
    cpId: `T251-${kb.id}`,
    spec: specOf(kb.charger),
    speed,
    meterInterval: 10,
    retryMs: Math.round(30_000 * scale),
  });
  // Pha mạng: armed (vừa gọi drop) → offline (trụ thấy mất kết nối) → back (nối lại, ghi mốc).
  const obs = {
    firstLimitedBy: null,
    profileSim: null,
    queueMax: {},
    net: null,
    reconnectSim: null,
    tickErrors: 0,
  };
  const onChange = () => {
    if (obs.net !== 'armed' && obs.net !== 'offline') return;
    const s = station.snapshot();
    if (s.net.state !== 'online') {
      obs.net = 'offline';
      for (const [k, v] of Object.entries(s.queue.byAction))
        obs.queueMax[k] = Math.max(obs.queueMax[k] ?? 0, v);
    } else if (obs.net === 'offline') {
      obs.net = 'back';
      obs.reconnectSim = Date.parse(s.simTime);
    }
  };
  station.events.on('change', onChange);
  let res;
  try {
    await station.start();
    const until = Date.now() + 5000;
    while (!csms.rx.some((m) => m.action === 'BootNotification')) {
      if (Date.now() > until) throw new Error('trụ không Boot được với CSMS giả');
      await sleep(20);
    }
    const adapter = {
      speed,
      pollMs: 25,
      state: async () => station.snapshot(),
      sleep,
      act: async (name, args) => {
        if (name === 'drop') {
          obs.net = 'armed';
          return station.act('drop', { seconds: Math.max(1, Math.round(args.seconds * scale)) });
        }
        return station.act(name, args);
      },
      csms: async (name, args, ctx) => {
        try {
          if (name === 'csms.remoteStop' || name === 'csms.budgetStop') {
            const r = await csms.remoteStop(ctx.txId);
            return { ok: r.status === 'Accepted', message: `RemoteStop ${r.status}` };
          }
          if (name === 'csms.setChargingProfile') {
            const r = await csms.txProfile({
              connectorId: args.connector,
              transactionId: ctx.txId,
              limitW: args.limitW,
            });
            obs.profileSim = Date.parse(station.snapshot().simTime);
            return { ok: r.status === 'Accepted', message: `SetChargingProfile ${r.status}` };
          }
        } catch (e) {
          return { ok: false, message: e.message };
        }
        return { ok: false, message: `bước CSMS lạ: ${name}` };
      },
      // Xong hẳn: hàng đợi rỗng, CSMS đã nhận Stop, và súng 1 im 400 ms (phát bù MeterValues chạy sau Stop).
      ended: (s, t) => {
        if (s.queue.total !== 0) return false;
        if (
          !csms.rx.some((m) => m.action === 'StopTransaction' && m.params.transactionId === t.txId)
        )
          return false;
        const last = csms.rx.findLast(
          (m) => m.params?.transactionId === t.txId || m.params?.connectorId === 1,
        );
        return Date.now() - last.at >= 400;
      },
    };
    res = await runSteps(kb, adapter, {
      onState: (s) => {
        const c = s.connectors[0];
        if (obs.firstLimitedBy === null && c.txActive && c.kw > 0) obs.firstLimitedBy = c.limitedBy;
      },
    });
    obs.tickErrors = station.snapshot().tickErrors;
  } catch (e) {
    res = { ok: false, failures: [e.message], log: [], txId: null, journey: null, final: null };
  } finally {
    station.events.off('change', onChange);
    await station.close();
    await csms.close();
  }
  const checks = res.failures.length ? [] : checkStation(kb, res, obs, csms.rx, speed);
  const failed = [
    ...res.failures,
    ...checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`),
  ];
  return {
    id: kb.id,
    ok: !failed.length,
    failures: failed,
    checks,
    txId: res.txId,
    realSec: Math.round((Date.now() - real0) / 100) / 10,
    evidence: evidence(kb, `T251-${kb.id}`, res),
    log: res.log,
  };
}

/** Kỳ vọng phía trụ (catalog `expect.station`) so với bản tin CSMS giả nhận được. */
export function checkStation(kb, res, obs, rx, speed) {
  const e = kb.expect.station;
  const out = [];
  const check = (name, ok, detail) => out.push({ name, ok: !!ok, detail });
  const tx = res.txId;
  const start = rx.find((m) => m.action === 'StartTransaction' && m.params.connectorId === 1);
  const stop = rx.find((m) => m.action === 'StopTransaction' && m.params.transactionId === tx);
  if (!start || !stop) {
    check('Start/Stop', false, 'thiếu StartTransaction hoặc StopTransaction của súng 1');
    return out;
  }
  const wh = stop.params.meterStop - start.params.meterStart;
  const meters = rx.filter(
    (m) =>
      m.action === 'MeterValues' && m.params.connectorId === 1 && m.params.transactionId === tx,
  );
  const reg = meters.map((m) => numOf(m, 'Energy.Active.Import.Register'));
  check('tickErrors', obs.tickErrors === 0, `tickErrors = ${obs.tickErrors}`);
  check(
    'Stop reason',
    stop.params.reason === e.stopReason,
    `${stop.params.reason} (mong ${e.stopReason})`,
  );
  check('meterStop − meterStart = Wh trên trụ', wh === res.final.wh, `${wh} / ${res.final.wh}`);
  if (kb.drop)
    check(
      'chỉ số MeterValues ≤ meterStop',
      reg.every((r) => r <= stop.params.meterStop),
      `max ${Math.max(...reg)} / ${stop.params.meterStop}`,
    );
  else
    check(
      'chỉ số cuối MeterValues = meterStop',
      Math.max(...reg) === stop.params.meterStop,
      `max ${Math.max(...reg)} / ${stop.params.meterStop}`,
    );
  const statuses = rx
    .filter((m) => m.action === 'StatusNotification' && m.params.connectorId === 1)
    .map((m) => m.params.status);
  let i = 0;
  for (const st of statuses) if (st === e.statusChain[i]) i++;
  check(
    'chuỗi trạng thái',
    i === e.statusChain.length,
    `${statuses.join(' → ')} (cần ${e.statusChain.join(' → ')})`,
  );
  check(
    'limitedBy đầu phiên',
    obs.firstLimitedBy === e.limitedByStart,
    `${obs.firstLimitedBy} (mong ${e.limitedByStart})`,
  );
  if (e.kwh !== undefined)
    check(
      'kWh tới SoC mục tiêu',
      Math.abs(wh / 1000 - e.kwh) <= 0.002,
      `${wh / 1000} (mong ${e.kwh})`,
    );
  if (e.chargeMinutes !== undefined) {
    const min = (tsOf(stop) - tsOf(start)) / 60000;
    const dev = Math.abs(min - e.chargeMinutes) / e.chargeMinutes;
    check(
      'thời gian sạc ≈ simulateCharge',
      dev <= e.tolerance,
      `${min.toFixed(2)} phút / ${e.chargeMinutes} (lệch ${(dev * 100).toFixed(2)} %)`,
    );
  }
  const offered = meters.map((m) => [tsOf(m), numOf(m, 'Power.Offered')]);
  if (e.offeredDropsAfterGun2) {
    const s2 = rx.find((m) => m.action === 'StartTransaction' && m.params.connectorId === 2);
    const before = offered.filter(([t]) => s2 && t < tsOf(s2)).map(([, w]) => w);
    const after = offered.filter(([t]) => s2 && t >= tsOf(s2)).map(([, w]) => w);
    check(
      'Power.Offered súng 1 giảm sau khi súng 2 bắt đầu',
      before.length && after.length && Math.min(...after) < before.at(-1),
      `trước ${before.at(-1)} W, sau min ${Math.min(...after)} W`,
    );
  }
  if (e.offeredMaxW !== undefined) {
    const from = obs.profileSim + speed * 500;
    const after = offered.filter(([t]) => t >= from).map(([, w]) => w);
    check(
      'Power.Offered ≤ profile',
      after.length > 0 && after.every((w) => w <= e.offeredMaxW),
      `max ${Math.max(...after)} W / ${e.offeredMaxW} W (${after.length} mẫu)`,
    );
  }
  if (e.temperatureRises) {
    const temps = meters.map((m) => numOf(m, 'Temperature'));
    check(
      'Temperature tăng',
      Math.max(...temps) > temps[0] + 1,
      `${temps[0]} → max ${Math.max(...temps)} °C (dự kiến ${e.predictedMaxTempC})`,
    );
    if (e.powerDrops) {
      const w = offered.map(([, x]) => x);
      check(
        'công suất trụ giảm khi ≥ 55 °C',
        Math.min(...w) < w[0] - 500,
        `Offered ${w[0]} → min ${Math.min(...w)} W`,
      );
    }
  }
  if (e.replay) {
    const back = obs.reconnectSim;
    // Nhịp cuối lúc offline có thể cùng mốc đồng hồ với lúc nối lại (đồng hồ chỉ tăng theo nhịp) → ≤.
    const replayed = (m) => m.conn >= 2 && back !== null && tsOf(m) <= back;
    const n = obs.queueMax.MeterValues ?? 0;
    const mvBack = rx.filter((m) => m.action === 'MeterValues' && replayed(m)).length;
    check(
      'MeterValues phát lại thiếu đúng floor(n × 0.25)',
      mvBack === n - Math.floor(n * 0.25),
      `${mvBack} / n = ${n}`,
    );
    const stBack = rx.filter((m) => m.action === 'StatusNotification' && replayed(m)).length;
    check(
      'StatusNotification phát lại đủ',
      stBack === (obs.queueMax.StatusNotification ?? 0),
      `${stBack} / ${obs.queueMax.StatusNotification ?? 0}`,
    );
    check(
      'bản tin phát lại cùng transactionId',
      rx
        .filter((m) => replayed(m) && m.params.transactionId !== undefined)
        .every((m) => m.params.transactionId === tx),
      `tx ${tx}`,
    );
    check(
      e.replay.stopWhileOffline
        ? 'StopTransaction gửi lúc offline, phát lại giữ timestamp cũ'
        : 'StopTransaction gửi sau khi nối lại',
      e.replay.stopWhileOffline ? replayed(stop) : !replayed(stop) && stop.conn >= 2,
      `Stop ${stop.params.timestamp}, nối lại ${back === null ? '—' : new Date(back).toISOString()}, kết nối ${stop.conn}`,
    );
  }
  return out;
}

/** Chạy nhiều ca song song (mỗi ca trụ + CSMS riêng, cổng tự chọn). Giữ thứ tự kết quả theo đầu vào. */
export async function runAll(
  cases,
  { speed = DEFAULT_SPEED, concurrency = DEFAULT_CONCURRENCY, onResult } = {},
) {
  const out = new Array(cases.length);
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      out[i] = await runOffline(cases[i], { speed });
      onResult?.(out[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, cases.length) }, worker));
  return out;
}

// ── HMI (HTTP) ───────────────────────────────────────────────────────────────
/** Đổi URL HMI (có thể kèm user:mật-khẩu) → { base, headers }. */
export function hmiTarget(url) {
  const u = new URL(url);
  const headers = { 'content-type': 'application/json' };
  if (u.username || u.password) {
    const auth = `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`;
    headers.authorization = `Basic ${Buffer.from(auth).toString('base64')}`;
    u.username = '';
    u.password = '';
  }
  return { base: u.toString().replace(/\/+$/, ''), headers };
}

/** Ca chạy được trên trụ HMI có snapshot `s` (khớp model trụ; trụ 1 súng không chạy được ca súng 2). */
export function caseFits(kb, s) {
  const ch = kb.charger;
  if (kb.levels.event === 'gun2' && s.spec.guns < 2) return false;
  if (ch.kind === 'ac') return s.spec.kind === 'ac' && s.spec.ratedKw === ch.ratedKw;
  return s.spec.model === ch.model;
}

/** Hướng dẫn cho người thao tác ở bước CSMS (chế độ --hmi). */
export function csmsInstruction(name, args, ctx) {
  const tx = ctx.txId ?? '(xem HMI)';
  if (name === 'csms.remoteStop')
    return `Mở app tài xế, bấm Dừng sạc cho phiên đang chạy (transactionId ${tx}). Phiên phải bắt đầu bằng thẻ của chính tài xế đó.`;
  if (name === 'csms.budgetStop')
    return `Cần CSMS tự dừng vì hết ngân sách/ví (ADR-0020). Seed không có thẻ số dư thấp (hai thẻ demo đều 500.000 đ): chuẩn bị trước một tài xế số dư thấp gắn thẻ ${ctx.kb.idTag}, hoặc ghi "cần kiểm ở T263" cho ca này. Rồi chờ phiên dừng (transactionId ${tx}).`;
  if (name === 'csms.setChargingProfile')
    return `Cần gửi TxProfile ${args.limitW} W cho súng ${args.connector}, transactionId ${tx}. CSMS chưa có lệnh gửi profile theo yêu cầu: nếu không có công cụ gửi, ghi "cần kiểm ở T263" cho kỳ vọng profile.`;
  return `Bước ${name}`;
}

/** Adapter HTTP cho runSteps. `ask(text)` in hướng dẫn rồi chờ người bấm Enter. */
export function hmiAdapter({ url, cpId, fetchImpl = fetch, ask, pollMs = 500, sleepImpl = sleep }) {
  const { base, headers } = hmiTarget(url);
  const path = (p) => `${base}/api/${encodeURIComponent(cpId)}/${p}`;
  const post = async (action, body) => {
    const r = await fetchImpl(path(action), {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
    });
    return r.json();
  };
  return {
    speed: HMI_SPEED,
    pollMs,
    sleep: sleepImpl,
    state: async () => {
      const r = await fetchImpl(path('state'), { headers });
      if (!r.ok) throw new Error(`GET state ${r.status}`);
      return r.json();
    },
    act: post,
    csms: async (name, args, ctx) => {
      await ask(`[${ctx.kb.id}] ${csmsInstruction(name, args, ctx)}\nXong thì bấm Enter.`);
      return { ok: true, message: 'người thao tác xác nhận' };
    },
    ended: (s) => s.queue.total === 0 && s.net.state === 'online',
  };
}

export async function runHmi(
  cases,
  { url, cpId, ask, out = console.log, fetchImpl, pollMs, sleepImpl },
) {
  const a = hmiAdapter({ url, cpId, ask, fetchImpl, pollMs, sleepImpl });
  const rows = [];
  const s0 = await a.state();
  const r = await a.act('speed', { value: HMI_SPEED });
  if (!r.ok) throw new Error(`không đặt được tốc độ ×${HMI_SPEED}: ${r.message}`);
  for (const kb of cases) {
    if (!caseFits(kb, s0)) {
      out(
        `${kb.id}: bỏ qua — trụ ${cpId} là ${s0.spec.model} (${s0.spec.guns} súng), ca cần ${kb.charger.model}`,
      );
      rows.push({ kb: kb.id, cpId, skipped: true });
      continue;
    }
    out(`${kb.id}: chạy (${Object.values(kb.levels).join(' · ')})`);
    const res = await runSteps(kb, a);
    const ev = evidence(kb, cpId, res);
    rows.push({ ...ev, ok: res.ok, failures: res.failures });
    if (!res.ok) out(`${kb.id}: KHÔNG ĐẠT — ${res.failures.join('; ')}`);
  }
  out('\nBảng minh chứng (ghi vào Report 5):');
  out(
    '| KB | cpId | Súng | transactionId | Bắt đầu (mô phỏng) | Kết thúc (mô phỏng) | kWh | Lý do dừng |',
  );
  out('|---|---|---|---|---|---|---|---|');
  for (const x of rows.filter((x) => !x.skipped))
    out(
      `| ${x.kb} | ${x.cpId} | ${x.connector} | ${x.txId ?? ''} | ${x.startSim ?? ''} | ${x.stopSim ?? ''} | ${x.kwh ?? ''} | ${x.reason ?? ''} |`,
    );
  return rows;
}

// ── CLI ──────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const o = { ids: [], quick: false, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--quick') o.quick = true;
    else if (a === '--list') o.list = true;
    else if (['--speed', '--concurrency', '--json', '--hmi', '--cp'].includes(a))
      o[a.slice(2)] = argv[++i];
    else o.ids.push(a);
  }
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const catalog = loadCatalog();
  let cases = o.quick ? catalog.cases.filter((c) => catalog.quick.includes(c.id)) : catalog.cases;
  if (o.ids.length) {
    const bad = o.ids.filter((id) => !catalog.cases.some((c) => c.id === id));
    if (bad.length) throw new Error(`không có ca: ${bad.join(', ')}`);
    cases = catalog.cases.filter((c) => o.ids.includes(c.id));
  }
  if (o.hmi) {
    if (!o.cp) throw new Error('--hmi cần --cp <cpId>');
    if (o.list) {
      const s = await hmiAdapter({ url: o.hmi, cpId: o.cp, ask: async () => {} }).state();
      const fit = catalog.cases.filter((c) => caseFits(c, s));
      console.log(
        `Trụ ${o.cp}: ${s.spec.model}, ${s.spec.guns} súng → ${fit.length} ca chạy được:`,
      );
      for (const c of fit) console.log(`  ${c.id}  ${Object.values(c.levels).join(' · ')}`);
      return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (text) => new Promise((r) => rl.question(`${text} `, () => r()));
    try {
      const rows = await runHmi(cases, { url: o.hmi, cpId: o.cp, ask });
      if (o.json) writeFileSync(o.json, JSON.stringify(rows, null, 2) + '\n');
      if (rows.some((r) => r.ok === false)) process.exitCode = 1;
    } finally {
      rl.close();
    }
    return;
  }
  const speed = Number(o.speed ?? DEFAULT_SPEED);
  const concurrency = Number(o.concurrency ?? DEFAULT_CONCURRENCY);
  const t0 = Date.now();
  console.log(`${cases.length} ca, ×${speed}, song song ${concurrency}`);
  const results = await runAll(cases, {
    speed,
    concurrency,
    onResult: (r) =>
      console.log(
        `${r.ok ? 'ĐẠT     ' : 'KHÔNG ĐẠT'} ${r.id} tx=${r.txId} ${r.realSec}s${r.ok ? '' : ' — ' + r.failures.join('; ')}`,
      ),
  });
  const timing = results.flatMap((r) =>
    r.checks
      .filter((c) => c.name === 'thời gian sạc ≈ simulateCharge')
      .map((c) => `${r.id}: ${c.detail}`),
  );
  if (timing.length) console.log(`Lệch thời gian:\n  ${timing.join('\n  ')}`);
  const passed = results.filter((r) => r.ok).length;
  const sec = Math.round((Date.now() - t0) / 100) / 10;
  console.log(`${passed}/${results.length} đạt, ${sec} s`);
  if (o.json)
    writeFileSync(
      o.json,
      JSON.stringify({ speed, concurrency, seconds: sec, results }, null, 2) + '\n',
    );
  if (passed !== results.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main().catch((e) => {
    console.error(e.message);
    process.exit(2);
  });
