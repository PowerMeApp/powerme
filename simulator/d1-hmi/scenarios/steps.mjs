// steps.mjs — chạy danh sách bước của một ca kịch bản (T251), dùng chung cho chế độ offline và --hmi.
//
// LÀM GÌ: các bước chạy lần lượt; bước sau chỉ xét khi bước trước đã xong. `at` của một bước:
//   'start'                            ngay khi tới lượt
//   { soc }                            SoC súng 1 ≥ soc (chỉ trụ DC gửi SoC)
//   { simMin }                         phút mô phỏng tính từ lúc phiên súng 1 bắt đầu
//   { status, simMin }                 phút mô phỏng tính từ lúc súng 1 vào trạng thái `status`
//   { …, net: 'online' | 'offline' }   kèm điều kiện mạng của trụ; 'online' = đã online ít nhất
//                                      ONLINE_SETTLE_MIN phút mô phỏng (để trụ phát bù xong trước)
//   Mọi điều kiện trong một `at` phải cùng đúng. Mỗi bước có timeoutSimMin (tính từ đầu phiên): hết hạn,
//   hoặc phiên súng 1 kết thúc trước khi bước chạy được, thì ca báo không đạt kèm lý do (không treo).
// Adapter (offline / HMI) cung cấp: state(), act(name, args), csms(name, args, ctx), sleep(ms),
//   pollMs, speed, ended(state) (tuỳ chọn: điều kiện bổ sung để coi là phiên đã xong hẳn).

const simMs = (s) => Date.parse(s.simTime);
/** Sau khi nối lại, chờ chừng này phút mô phỏng rồi mới coi là 'online' (phát bù chạy trước). */
export const ONLINE_SETTLE_MIN = 2;
const gun = (s, id) => s.connectors.find((c) => c.id === id);

/** Điều kiện `at` có đúng ở trạng thái `s` không. `t` = mốc thời gian của ca. */
export function atHolds(at, s, t) {
  if (at === 'start') return true;
  const c = gun(s, 1);
  const now = simMs(s);
  if (
    at.net === 'online' &&
    (s.net.state !== 'online' || (now - t.onlineSince) / 60000 < ONLINE_SETTLE_MIN)
  )
    return false;
  if (at.net === 'offline' && s.net.state === 'online') return false;
  if (at.soc !== undefined && !(c.soc !== null && c.soc >= at.soc)) return false;
  if (at.status !== undefined) {
    const since = t.statusSince[at.status];
    if (since === undefined) return false;
    if ((now - since) / 60000 < (at.simMin ?? 0)) return false;
  } else if (at.simMin !== undefined) {
    if (t.txStart === null || (now - t.txStart) / 60000 < at.simMin) return false;
  }
  return true;
}

const describeAt = (at) =>
  at === 'start'
    ? 'start'
    : Object.entries(at)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');

/**
 * Chạy một ca → { ok, failures[], log[], txId, journey, ended }. `hooks.onState(s, t)` được gọi mỗi lần
 * đọc trạng thái (offline dùng để ghi limitedBy đầu phiên).
 */
export async function runSteps(kb, adapter, hooks = {}) {
  const t = {
    txStart: null,
    txId: null,
    statusSince: {},
    lastStatus: null,
    onlineSince: -Infinity,
    wasOnline: false,
    began: Date.now(),
  };
  const failures = [];
  const log = [];
  const read = async () => {
    const s = await adapter.state();
    const c = gun(s, 1);
    const online = s.net.state === 'online';
    if (online && !t.wasOnline) t.onlineSince = simMs(s);
    t.wasOnline = online;
    if (c.status !== t.lastStatus) {
      t.lastStatus = c.status;
      t.statusSince[c.status] ??= simMs(s);
    }
    if (c.txActive && t.txStart === null) t.txStart = simMs(s) - c.elapsed * 1000;
    if (c.txId != null) t.txId = c.txId;
    hooks.onState?.(s, t);
    return s;
  };
  const elapsedMin = (s) => (t.txStart === null ? 0 : (simMs(s) - t.txStart) / 60000);
  const realLimit = (min) => (min * 60_000) / adapter.speed + 15_000;

  let s = await read();
  for (const step of kb.steps) {
    for (;;) {
      if (atHolds(step.at, s, t)) break;
      const c = gun(s, 1);
      if (t.txStart !== null && !c.txActive && step.at !== 'start') {
        failures.push(
          `bước ${step.action} (${describeAt(step.at)}): phiên súng 1 đã kết thúc trước khi tới điều kiện`,
        );
        break;
      }
      if (
        elapsedMin(s) > step.timeoutSimMin ||
        Date.now() - t.began > realLimit(step.timeoutSimMin)
      ) {
        failures.push(
          `bước ${step.action} (${describeAt(step.at)}): quá ${step.timeoutSimMin} phút mô phỏng`,
        );
        break;
      }
      await adapter.sleep(adapter.pollMs);
      s = await read();
    }
    if (failures.length) break;
    const ctx = { txId: gun(s, step.args.connector ?? 1).txId, kb, step };
    const res = step.action.startsWith('csms.')
      ? await adapter.csms(step.action, step.args, ctx)
      : await adapter.act(step.action, step.args);
    log.push({
      action: step.action,
      args: step.args,
      simMin: Math.round(elapsedMin(s) * 10) / 10,
      ok: res.ok,
      message: res.message,
    });
    if (!res.ok) {
      failures.push(`bước ${step.action}: ${res.message}`);
      break;
    }
    await hooks.afterStep?.(step, res, s, t);
    // 'start' gồm cắm + quẹt: chờ phiên có transactionId trước khi xét bước sau.
    if (step.action === 'swipe' && step.args.connector === 1) {
      for (;;) {
        s = await read();
        if (t.txId != null) break;
        if (Date.now() - t.began > 20_000) {
          failures.push('súng 1 không có transactionId sau khi quẹt thẻ');
          break;
        }
        await adapter.sleep(adapter.pollMs);
      }
      if (failures.length) break;
    } else s = await read();
  }
  // Chờ phiên súng 1 xong hẳn (StopTransaction đã tới CSMS).
  let ended = false;
  if (!failures.length) {
    const limit = Math.max(...kb.steps.map((x) => x.timeoutSimMin), kb.predicted.minutes * 2 + 60);
    for (;;) {
      s = await read();
      const c = gun(s, 1);
      if (t.txStart !== null && !c.txActive && (adapter.ended ? adapter.ended(s, t) : true)) {
        ended = true;
        break;
      }
      if (elapsedMin(s) > limit || Date.now() - t.began > realLimit(limit)) {
        failures.push(`phiên súng 1 chưa kết thúc sau ${Math.round(limit)} phút mô phỏng`);
        break;
      }
      await adapter.sleep(adapter.pollMs);
    }
  }
  const journey = gun(s, 1).journeys.findLast((j) => j.summary) ?? null;
  const final = gun(s, 1);
  const out = { ok: !failures.length, failures, log, txId: t.txId, journey, ended, final, t };
  for (const step of kb.cleanup) {
    const r = await adapter
      .act(step.action, step.args)
      .catch((e) => ({ ok: false, message: e.message }));
    log.push({ action: step.action, args: step.args, cleanup: true, ok: r.ok, message: r.message });
  }
  return out;
}

/** Dòng minh chứng từ hành trình của súng 1: transactionId, giờ mô phỏng bắt đầu/kết thúc, kWh. */
export function evidence(kb, cpId, res) {
  const j = res.journey;
  const step = (kind) => j?.steps.find((x) => x.kind === kind)?.sim ?? null;
  return {
    kb: kb.id,
    cpId,
    connector: 1,
    txId: j?.summary?.txId ?? res.txId ?? null,
    startSim: step('startSent'),
    stopSim: step('stopSent'),
    kwh: j?.summary?.kwh ?? null,
    reason: j?.summary?.reason ?? null,
  };
}
