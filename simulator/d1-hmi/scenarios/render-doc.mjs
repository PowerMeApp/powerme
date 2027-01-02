// render-doc.mjs — dựng docs/demo/KICH-BAN-SIMULATOR-T251.md từ catalog (T251 PR D). Hàm thuần.

const LABEL = {};
const lab = (fid, id) => LABEL[fid]?.[id] ?? id;
const dong = (x) => `${String(x).replace(/\B(?=(\d{3})+$)/g, '.')} đ`;
const num = (x, d = 1) => x.toFixed(d).replace('.', ',');

function stationShort(c) {
  const e = c.expect.station;
  const out = [`Stop ${e.stopReason}`, `limitedBy ${e.limitedByStart}`];
  if (e.kwh !== undefined) out.push(`${num(e.kwh, 3)} kWh`);
  if (e.chargeMinutes !== undefined) out.push(`${num(e.chargeMinutes)} phút ±3 %`);
  if (e.statusChain.includes('SuspendedEV')) out.push('có SuspendedEV');
  if (e.offeredDropsAfterGun2) out.push('Offered súng 1 giảm');
  if (e.offeredMaxW !== undefined) out.push(`Offered ≤ ${num(e.offeredMaxW / 1000, 0)} kW`);
  if (e.temperatureRises)
    out.push(
      `Temperature tăng (dự kiến max ${num(e.predictedMaxTempC)} °C${e.powerDrops ? ', công suất giảm' : ', dưới 55 °C'})`,
    );
  if (e.replay)
    out.push(
      `phát lại: MeterValues thiếu ⌊n×0,25⌋${e.replay.stopWhileOffline ? ', Stop gửi lúc offline' : ''}`,
    );
  return out.join(' · ');
}

function csmsShort(c) {
  const out = [];
  if (!c.drop) out.push('reconciled');
  else
    out.push(
      c.drop.throughEnd ? 'orphaned → reconciled/review' : 'orphaned → active → reconciled/review',
      'replay',
    );
  out.push('1 session_debit');
  if (c.levels.ending === 'suspend-idle') {
    const { runner, realTime } = c.expect.idleFee;
    out.push(
      `phí chiếm chỗ: runner ${dong(runner.vnd)} (${runner.reason})${realTime ? `, 75 phút giờ thật ${dong(realTime.vnd)}` : ''}`,
    );
  }
  if (c.levels.ending === 'budget') out.push('rfid_stop_jobs credit_cutoff');
  if (c.levels.ending === 'remote') out.push('remote_commands RemoteStop');
  const codes = c.expect.csms
    .filter((l) => l.startsWith('power_limit_reason'))
    .flatMap((l) =>
      [...l.matchAll(/(station_sharing_power|station_limiting_power|battery_nearly_full)/g)].map(
        (m) => m[1],
      ),
    );
  if (codes.length) out.push(`mã: ${codes.join(', ')}`);
  return out.join(' · ');
}

const atText = (at) =>
  at === 'start'
    ? 'đầu ca'
    : Object.entries(at)
        .map(([k, v]) =>
          k === 'soc'
            ? `SoC ≥ ${v} %`
            : k === 'simMin'
              ? at.status
                ? `${v} phút`
                : `${v} phút từ đầu phiên`
              : k === 'status'
                ? `sau khi vào ${v}`
                : k === 'net'
                  ? `trụ ${v}`
                  : `${k}=${v}`,
        )
        .join(', ');

export function renderDoc(cat) {
  for (const f of cat.factors)
    LABEL[f.id] = Object.fromEntries(f.levels.map((l) => [l.id, l.label]));
  const s = cat.stats;
  const L = [];
  const p = (...x) => L.push(...x);
  p(
    '<!-- Sinh tự động bởi simulator/d1-hmi/scenarios/generate.mjs từ tree.json. -->',
    '',
    '# Cây kịch bản simulator T251 (cho T263)',
    '',
    '> **Không sửa tay, chạy generate.mjs.** Sửa `simulator/d1-hmi/scenarios/tree.json`, chạy `node simulator/d1-hmi/scenarios/generate.mjs`, commit `catalog.json` và file này. CI chạy `generate.mjs --check`.',
    '',
    `${s.cases} kịch bản sinh từ 6 điểm rẽ (ADR-0032, mục "Cây kịch bản (PR D)"), seed ${cat.seed}, pairwise tham lam ${cat.candidates} ứng viên mỗi vòng. T263 ghi kết quả và minh chứng (ID phiên, ảnh, log) vào hai cột cuối của bảng chính, rồi chép sang Report 5.`,
    '',
    '## Cách chạy',
    '',
    '**Offline (máy cá nhân, CI)**: trụ và CSMS giả chạy cùng tiến trình, mặc định ×480, kiểm tự động kỳ vọng phía trụ. Không cần DB. CI chạy toàn bộ ở ×240 (`--speed 240`) cho có biên.',
    '',
    '```bash',
    'node simulator/d1-hmi/scenarios/run.mjs                 # toàn bộ',
    'node simulator/d1-hmi/scenarios/run.mjs --quick         # tập nhỏ: ' + cat.quick.join(', '),
    'node simulator/d1-hmi/scenarios/run.mjs KB-05 KB-12 --json kq.json',
    '```',
    '',
    '**HMI (local demo hoặc staging, cho T263)**: runner gọi HMI qua HTTP ở ×20, đọc trạng thái bằng `GET /api/<cpId>/state`, không đọc DB. Bước CSMS (dừng từ app, hết ngân sách, gửi profile) do người thao tác: runner in hướng dẫn rồi chờ Enter. Hết ca, runner in bảng minh chứng (KB, cpId, súng, transactionId, giờ mô phỏng bắt đầu/kết thúc, kWh).',
    '',
    '```bash',
    'node simulator/d1-hmi/scenarios/run.mjs --hmi http://127.0.0.1:8100 --cp <cpId> --list      # ca chạy được với model trụ này',
    'node simulator/d1-hmi/scenarios/run.mjs --hmi http://127.0.0.1:8100 --cp <cpId> KB-05 KB-12 --json minh-chung.json',
    '```',
    '',
    'Chuẩn bị:',
    '',
    '- **Local demo**: `node apps/csms/demo/run-demo.mjs` (HMI ở `127.0.0.1:8100`).',
    '- **Staging**: HMI chỉ publish ra `127.0.0.1:8100` của VM (xem `infra/staging/DEV-ACCESS.md`). User `devtunnel` chưa forward cổng này: nhờ Trí mở thêm `permitopen`, rồi `ssh -L 8100:127.0.0.1:8100 …`. Cách khác: đi qua `/sim/` của Caddy có Basic Auth, truyền dạng `--hmi https://<user>:<mật-khẩu>@<domain>/sim`.',
    '- Trụ phải khớp model của ca (`--list` lọc sẵn): trụ thêm từ dashboard mang model RHDC…; trụ AC dùng spec `ac22:22`. Ca "súng 2" cần trụ 2 súng.',
    '- Thẻ: `DEMO-CARD-0001` (súng 1), `DEMO-CARD-0002` (súng 2) phải có trong seed CSMS.',
    '- Ca "hết ngân sách": seed không có thẻ số dư thấp (hai thẻ demo đều 500.000 đ). Cần chuẩn bị trước tài xế số dư thấp gắn thẻ `DEMO-CARD-0001`; không chuẩn bị được thì ghi "cần kiểm ở T263".',
    '- Ca "profile": CSMS chưa có lệnh gửi SetChargingProfile theo yêu cầu; không có công cụ gửi thì ghi "cần kiểm ở T263" cho kỳ vọng profile.',
    '- Mất mạng: `drop` tính bằng **giây thật**, trụ thử nối lại mỗi 30 s thật. Ở ×20, rớt 60 s ≈ 20–30 phút mô phỏng offline; rớt 180 s ≈ 60–70 phút. Staging để `REPLAY_LOSS` mặc định 0,25: khi phát lại, trụ bỏ đúng ⌊n×0,25⌋ MeterValues (tất định, rải đều).',
    '- Ca "SuspendedEV, rút súng sau 75 phút": CSMS đếm phí chiếm chỗ theo giờ nhận bản tin, không theo giờ mô phỏng. Chạy bằng runner ở ×20 thì 75 phút mô phỏng chưa tới 4 phút giờ thật → 0 đ. Muốn thấy phí thì tự cắm súng trên HMI và để đúng 75 phút giờ thật sau SuspendedEV.',
    '- Ca "trụ nóng" đổi nhiệt độ môi trường lên 45 °C và trả về 30 °C khi xong. Nhiệt độ trụ còn lại từ ca trước làm số đo khác dự kiến: chờ trụ nguội trước khi chạy.',
    '',
    '## Thống kê',
    '',
    '| Chỉ số | Giá trị |',
    '|---|---|',
    `| Số ca | ${s.cases} (gieo rủi ro tiền ${s.bySeed.money}, gieo trụ nóng ${s.bySeed.hot}, pairwise ${s.bySeed.pairwise}) |`,
    `| Cặp mức đã phủ / tổng cặp hợp lệ | ${s.pairsCovered} / ${s.pairsTotal} |`,
    `| Ca có mức [tiền] | ${s.moneyRisk} |`,
    `| Ca trụ nóng dự đoán ≥ 55 °C | ${s.hotStation.reach55} / ${s.hotStation.cases} |`,
    `| Tổ hợp đầy đủ | ${s.combinations} |`,
    '',
    'Tổ hợp bị loại (đếm trên tích đầy đủ; một tổ hợp tính theo ràng buộc đầu tiên nó vi phạm):',
    '',
    '| Ràng buộc | Số tổ hợp | Lý do |',
    '|---|---|---|',
    ...s.excluded.map((x) => `| ${x.id} | ${x.count} | ${x.reason} |`),
    '',
    '## Các mức',
    '',
    ...cat.factors.map(
      (f) =>
        `- **${f.label}**: ${f.levels.map((l) => (l.moneyRisk ? `[tiền] ${l.label}` : l.label)).join(' · ')}`,
    ),
    '',
    '## Bảng chính',
    '',
    '| KB | Trụ | Xe | Pin | SoC | Sự kiện | Kết thúc | [tiền] | Kỳ vọng phía trụ | Kỳ vọng CSMS/tiền | TC | Kết quả T263 | Minh chứng |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  );
  for (const c of cat.cases) {
    const v = c.levels;
    p(
      `| ${c.id} | ${lab('charger', v.charger)} | ${lab('vehicle', v.vehicle)} | ${lab('battery', v.battery)} | ${lab('soc', v.soc)} | ${lab('event', v.event)} | ${lab('ending', v.ending)} | ${c.moneyRisk ? 'có' : ''} | ${stationShort(c)} | ${csmsShort(c)} | ${c.tc.join(', ')} |  |  |`,
    );
  }
  p('', '## Chi tiết từng ca', '');
  for (const c of cat.cases) {
    const v = c.levels;
    p(
      `### ${c.id}`,
      '',
      `${lab('charger', v.charger)} · ${lab('vehicle', v.vehicle)} · ${lab('battery', v.battery)} · SoC ${lab('soc', v.soc)} · ${lab('event', v.event)} · ${lab('ending', v.ending)}${c.moneyRisk ? ' · **[tiền]**' : ''}. Thẻ \`${c.idTag}\`. Dự kiến ${num(c.predicted.minutes)} phút mô phỏng tới ${['local', 'remote', 'unplug', 'fault', 'budget'].includes(v.ending) ? 'bước kết thúc' : 'SoC mục tiêu'}, công suất đầu phiên ${num(c.predicted.kwStart)} kW (trụ cho phép ${num(c.predicted.offeredStartKw)} kW).`,
      '',
    );
    if (c.drop)
      p(
        `Mất mạng: ${c.drop.seconds} s thật ≈ ${num(c.drop.simMinAtX20[0])}–${num(c.drop.simMinAtX20[1])} phút mô phỏng ở ×20${c.drop.throughEnd ? ', kéo qua lúc kết thúc' : ', nối lại trước khi kết thúc'}.`,
        '',
      );
    p('Bước:', '');
    c.steps.forEach((st, i) =>
      p(`${i + 1}. ${atText(st.at)}: \`${st.action}\` \`${JSON.stringify(st.args)}\``),
    );
    p(`${c.steps.length + 1}. dọn: ${c.cleanup.map((x) => `\`${x.action}\``).join(', ')}`, '');
    p('Kỳ vọng phía CSMS/tiền:', '', ...c.expect.csms.map((l) => `- ${l}`), '');
  }
  return L.join('\n') + '\n';
}
