// idle-expect.mjs — kỳ vọng phí chiếm chỗ của một ca, tính bằng chính code CSMS (T253, ADR-0029):
// resolveIdleWindow (sessions/idle-window.ts) và idleFee (sessions/idle-fee.ts). Không chép số ở đây.
//
// CSMS đếm phút theo GIỜ NHẬN bản tin, không theo giờ mô phỏng. Trong catalog, phiên chỉ dừng lúc rút
// súng, nên tiền phụ thuộc súng nằm bao lâu theo giờ thật sau SuspendedEV.
// GIẢ ĐỊNH: biểu phí mặc định, tính cả trụ AC (mặc định của tariff_versions, migration 0056).
import { registerHooks } from 'node:module';

const SRC = '/apps/csms/src/sessions/';
// Node 24 chạy thẳng file .ts, nhưng code CSMS import './x.js' (đuôi sau khi build).
const hooks = registerHooks({
  resolve: (spec, ctx, next) =>
    spec.includes(SRC) || ctx.parentURL?.includes(SRC)
      ? { ...next(spec.replace(/\.js$/, '.ts'), ctx), format: 'module-typescript' }
      : next(spec, ctx),
});
const load = (file) => import(new URL(`../../..${SRC}${file}`, import.meta.url).href);
const { resolveIdleWindow } = await load('idle-window.ts');
const { DEFAULT_IDLE_FEE, idleFee } = await load('idle-fee.ts');
hooks.deregister();

const SUSPENDED_AT = Date.UTC(2027, 0, 1, 3);
const at = (min) => new Date(SUSPENDED_AT + Math.round(min * 60_000));
/** Trụ báo trạng thái ngay sau StopTransaction. */
const JUST_AFTER = 1 / 60;

/**
 * Phút 0 = lúc CSMS nhận SuspendedEV (hoặc StopTransaction nếu `suspended` = false); `stopMin` = phút
 * giờ thật nhận StopTransaction. `soc` null = trụ không gửi SoC. `offline` = { from, to }: mất kết nối
 * qua lúc dừng, StopTransaction gửi bù ở `to`.
 */
export function idleExpectation({
  gunType,
  soc,
  stopMin,
  suspended = true,
  after = 'Available',
  stopReason,
  offline = null,
}) {
  const stoppedAt = offline ? offline.to : stopMin;
  const end = stoppedAt + JUST_AFTER;
  const status = (name, min) => ({ connectorNo: 1, status: name, receivedAt: at(min) });
  const open = (from) => ({ openedAt: at(from), closedAt: null, lastMessageAt: at(end) });
  const w = resolveIdleWindow({
    now: at(end + 1),
    receivedStoppedAt: at(stoppedAt),
    deliveredOffline: !!offline,
    stopReason,
    connectorType: gunType,
    connectorNo: 1,
    schedule: DEFAULT_IDLE_FEE,
    onAc: true,
    statuses: [
      status('Charging', -30),
      ...(suspended ? [status('SuspendedEV', 0)] : []),
      status(after, end),
    ],
    lastSoc: soc,
    connections: offline
      ? [{ openedAt: at(-60), closedAt: at(offline.from), lastMessageAt: null }, open(offline.to)]
      : [open(-60)],
    nextSessionStartedAt: null,
  });
  if (w.state !== 'closed') throw new Error(`cửa sổ chiếm chỗ chưa đóng: ${w.state}`);
  return { minutes: w.minutes, vnd: idleFee(w.minutes), reason: w.reason };
}
