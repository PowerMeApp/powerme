// server.mjs — HTTP + SSE phục vụ các trụ giả lập D1 (một hoặc nhiều trụ trong MỘT tiến trình).
//
// LÀM GÌ
//   - GET  /                      → public/tong.html: trang tổng, danh sách mọi trụ
//   - GET  /tru/<cpId>            → public/tru.html: trang từng trụ (HMI bấm được + hành trình phiên)
//   - GET  /static/<tên>.css|js|png   → file tĩnh trong public/, tên đơn, chống ".."
//   - GET  /vendor/three/<file>   → đúng hai file build của three.js trong node_modules (hình 3D)
//   - GET  /vendor/qrcode.mjs     → qrcode-generator (QA-09, tem QR trên trang trụ); thiếu gói → 404
//   - GET  /tru3d/tru3d.js        → bundle hình 3D (React + r3f) đã build ở tru3d/dist/; chưa build → 404
//   - GET  /tong/events           → SSE trang tổng: "tong" (tóm tắt mọi trụ, tối đa ~2 lần/giây)
//   - GET  /events/<cpId>         → SSE của MỘT trụ: "hello" (snapshot + nhật ký + điểm biểu đồ),
//                                    rồi "state" (~7 lần/giây), "log", "point"
//   - GET  /api/tong              → tóm tắt mọi trụ (JSON)
//   - GET  /api/<cpId>/state      → snapshot JSON của một trụ
//   - POST /api/<cpId>/<hành động> body JSON → station.act(<hành động>, body) → { ok, message }
//   - POST /api/<cpId>/swipeReader → đầu đọc RFID USB (T146), route riêng có kiểm chặt (swipeReader())
//   - POST /api/stations          → QA-12: thêm trụ ĐÃ onboard ở dashboard (dán địa chỉ kết nối, tên
//                                    đăng nhập, mật khẩu, cấu hình) → trụ nối CSMS ngay
//                                    (trụ đang "chờ kích hoạt" → coi như kích hoạt bằng mật khẩu đó)
//   - POST /api/stations/pending  → QA-16: CSMS báo trụ VỪA onboard (không có mật khẩu) → trụ hiện ở
//                                    "Chờ kích hoạt", chưa nối CSMS
//   - POST /api/stations/<cpId>/activate {password} → QA-16: người demo nhập mật khẩu dashboard vừa
//                                    cấp → trụ nối CSMS; CSMS từ chối (401…) → quay lại chờ kích hoạt
//   - DELETE /api/stations/<cpId> → QA-12: gỡ trụ đã thêm (trụ từ env không gỡ được)
//   Đường cũ (trước QA-03) vẫn chạy và trỏ vào TRỤ ĐẦU TIÊN: GET /events, GET /api/state,
//   POST /api/<hành động>, POST /api/swipeReader (smoke, healthcheck Dockerfile, HMI cũ).
// VÌ SAO
//   http thuần của Node: không thêm dependency, demo chỉ cần `node server.mjs`.
// GIẢ ĐỊNH
//   Chỉ nghe 127.0.0.1 — màn hình demo, không có xác thực HTTP (mật khẩu HMI là mật khẩu giả của
//   trụ, không phải bảo mật của server này).
//
// Env: CSMS_URL (ws://localhost:9000/ocpp), HMI_PORT (8100), HMI_HOST (127.0.0.1)
//      Một trụ: CP_ID (RH24D1-00001), CP_PASSWORD.
//      Nhiều trụ: CP_IDS=ID1,ID2,... và CP_PASSWORDS=pw1,pw2,... (cùng thứ tự; bỏ trống một vị trí
//        = trụ đó không gửi Basic Auth). Có CP_IDS thì CP_ID/CP_PASSWORD bị bỏ qua.
//      Cho kiểm thử (áp cho mọi trụ): RETRY_MS, REPLAY_LOSS, METER_INTERVAL, PING_SEC, REBOOT_MS,
//      SPEED; STALE_METERSTOP=1: StopTransaction sau một lần rớt mạng mang meterStop cũ (EXP-01).
//      Cấu hình phần cứng (QA-11, khớp CSMS): CP_SPEC (một trụ) / CP_SPECS=dc120:120/60,ac22:22,...
//        (cùng thứ tự CP_IDS) — "<ac|dc><kW trụ>:<kW súng 1>[/<kW súng 2>]". Trống = D1 gốc DC 120 kW
//        hai súng. Trụ AC không gửi SoC. CP_GUNS (cũ) chỉ còn dùng khi không có spec.
//      SIM_STATIONS_FILE (QA-12): file JSON lưu trụ thêm từ trang tổng (kể cả mật khẩu, quyền 0600)
//        để khởi động lại thì tự nối lại; không đặt → trụ thêm chỉ sống tới khi tắt tiến trình.
//      OFFLINE_AUTH=normal|rejected|notsupported (T150): trụ cho CSMS tắt authorize offline, hay
//        "cứng đầu" (key readonly → Rejected, hoặc không có key → NotSupported) và nhận mọi thẻ offline.
//      POWER_SHARING=equal_active|static|first_come (T251): cách chia công suất trụ, áp cho mọi trụ.
//      AMBIENT_TEMP_C (T251): nhiệt độ môi trường °C (-30 đến 55, mặc định 30); trụ tự nóng theo tải.

import http from 'node:http';
import { lookup } from 'node:dns/promises';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createStation } from './station.mjs';
import { MAX_CONNECTORS_PER_CP, parseSpec, withModel } from './model.mjs';

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const env = process.env;
/** Biến môi trường đã đặt (bỏ khoảng trắng); rỗng / chỉ khoảng trắng → undefined. */
const envSet = (k) => env[k]?.trim() || undefined;

// ── Danh sách trụ ───────────────────────────────────────────────────────────
// Identity được nối vào URL (/tru/<id>, /api/<id>/...) nên chỉ cho chữ/số/._- (tối đa 48 ký tự).
const ID_RE = /^[A-Za-z0-9._-]{1,48}$/;
function stationList() {
  if (env.CP_IDS) {
    const ids = env.CP_IDS.split(',').map((s) => s.trim());
    const pws = (env.CP_PASSWORDS ?? '').split(',').map((s) => s.trim());
    // QA-08: tên hiển thị (vd. tên trạm) cùng thứ tự CP_IDS; trống → chỉ hiện identity.
    const names = (env.CP_NAMES ?? '').split(',').map((s) => s.trim());
    // Mã in trên trụ (display_code) — mã tài xế nhập/quét trên app, khác identity OCPP.
    const codes = (env.CP_CODES ?? '').split(',').map((s) => s.trim());
    // QA-09: địa chỉ trạm (ngăn bằng "|" vì địa chỉ có dấu phẩy) và số súng thật trong DB (1–8).
    const addrs = (env.CP_ADDRESSES ?? '').split('|').map((s) => s.trim());
    const guns = (env.CP_GUNS ?? '').split(',').map((s) => Number(s.trim()));
    const specs = (env.CP_SPECS ?? '').split(',').map((s) => s.trim());
    return ids.map((id, i) => ({
      id,
      password: pws[i] || undefined,
      name: names[i] || null,
      code: codes[i] || null,
      address: addrs[i] || null,
      ...withSpec(specs[i], guns[i] || 2),
    }));
  }
  return [
    {
      id: env.CP_ID ?? 'RH24D1-00001',
      password: env.CP_PASSWORD || undefined,
      name: env.CP_NAME?.trim() || null,
      code: env.CP_CODE?.trim() || null,
      address: env.CP_ADDRESS?.trim() || null,
      ...withSpec(env.CP_SPEC, Number(env.CP_GUNS?.trim()) || 2),
    },
  ];
}
/**
 * QA-11: spec → số súng thật. Không có spec mà CP_GUNS=1 (cách cũ) → D1 gốc nhưng một súng, để
 * trụ 1 súng không còn "giả 2 súng" như trước.
 */
function withSpec(raw, legacyGuns) {
  try {
    const spec = raw ? parseSpec(raw) : parseSpec('');
    if (!raw) {
      if (!Number.isInteger(legacyGuns) || legacyGuns < 1 || legacyGuns > MAX_CONNECTORS_PER_CP)
        throw new Error('số súng phải từ 1 đến 8');
      spec.guns = Array.from({ length: legacyGuns }, (_, i) => ({ id: i + 1, maxKw: Infinity }));
    }
    return { spec, guns: spec.guns.length };
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
const list = stationList();
for (const { id } of list) {
  if (!ID_RE.test(id)) {
    console.error(`CP_ID/CP_IDS không hợp lệ: "${id}" (chỉ chữ, số, . _ -; tối đa 48 ký tự)`);
    process.exit(2);
  }
}
if (new Set(list.map((s) => s.id)).size !== list.length) {
  console.error('CP_IDS có identity trùng nhau');
  process.exit(2);
}

const common = {
  csmsUrl: env.CSMS_URL ?? 'ws://localhost:9000/ocpp',
  retryMs: num(env.RETRY_MS, 30_000),
  replayLoss: num(env.REPLAY_LOSS, 0.25),
  meterInterval: num(env.METER_INTERVAL, 10),
  pingSec: num(env.PING_SEC, 30),
  rebootMs: num(env.REBOOT_MS, 3000),
  speed: num(env.SPEED, 1),
  staleMeterStop: env.STALE_METERSTOP === '1',
  offlineAuth: env.OFFLINE_AUTH || 'normal',
  // T251: chuỗi rỗng / khoảng trắng = không đặt (createStation dùng mặc định); sai → lỗi lúc khởi động.
  powerSharing: envSet('POWER_SHARING'),
  ambientC: envSet('AMBIENT_TEMP_C') === undefined ? undefined : Number(envSet('AMBIENT_TEMP_C')),
};

const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const tongClients = new Set();

// Mỗi trụ: station + tập client SSE riêng. Trang một trụ chỉ nhận dữ liệu của trụ đó.
// `added` = trụ thêm lúc chạy từ trang tổng (QA-12), gỡ được; trụ từ env thì không.
// `pending` (QA-16) = trụ CSMS vừa báo onboard: có thông tin, CHƯA có mật khẩu, chưa start().
const stations = new Map();
const makeStation = (id, spec, password) =>
  createStation({ ...common, cpId: id, spec, ...(password ? { authPassword: password } : {}) });
/**
 * Gắn station (mới) vào entry. Kích hoạt (QA-16) thay station không mật khẩu bằng station có mật
 * khẩu → đóng station cũ và cắt SSE của trang trụ; EventSource tự nối lại và nhận "hello" mới.
 */
function bindStation(entry, station) {
  const old = entry.station;
  entry.station = station;
  if (old) {
    old.close().catch(() => {});
    for (const r of entry.clients) r.end();
    entry.clients.clear();
  }
  const live = () => entry.station === station;
  // Đẩy snapshot khi có thay đổi nhưng không quá ~7 lần/giây.
  let queued = false;
  station.events.on('change', () => {
    if (!live()) return;
    scheduleTong();
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      if (!live() || !entry.clients.size) return;
      const snap = snapOf(entry);
      for (const r of entry.clients) send(r, 'state', snap);
    }, 150);
  });
  station.events.on('log', (e) => {
    if (live()) for (const r of entry.clients) send(r, 'log', e);
  });
  station.events.on('point', (p) => {
    if (live()) for (const r of entry.clients) send(r, 'point', p);
  });
}
function addEntry(
  { id, password, name, code, address, guns, spec },
  added = false,
  pending = false,
) {
  const entry = { id, name, code, address, guns, spec, added, pending, clients: new Set() };
  bindStation(entry, makeStation(id, spec, password));
  stations.set(id, entry);
  return entry;
}
for (const s of list) addEntry(s);
const first = stations.values().next().value;

// ── QA-12: thêm trụ đã onboard lúc đang chạy ────────────────────────────────
// Quy trình thật (UC-OPS-01): admin khai serial (màn 29) → operator onboard vào site (màn 19) →
// dashboard hiện địa chỉ kết nối + tên đăng nhập + mật khẩu MỘT lần → kỹ thuật viên nhập vào trụ.
// Ở đây "nhập vào trụ" = dán vào form trên trang tổng. Trụ nối tới CSMS_URL của simulator (trong
// container staging là ws://csms:9000/ocpp), địa chỉ dán vào chỉ dùng để kiểm tên đăng nhập.
// SIM_STATIONS_FILE (vd. /data/added-stations.json trên volume): lưu trụ đã thêm, kể cả mật khẩu,
// quyền 0600, để khởi động lại container thì trụ tự nối lại. Không đặt → chỉ giữ trong RAM.
const ADDED_FILE = env.SIM_STATIONS_FILE || null;
const PW_RE = /^[\x21-\x7e]{1,128}$/; // ASCII in được, không khoảng trắng (Basic Auth)
const validPassword = (v) => typeof v === 'string' && PW_RE.test(v);
const TEXT_MAX = 160;
const cleanText = (v) =>
  typeof v === 'string' && v.trim()
    ? v
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .trim()
        .slice(0, TEXT_MAX)
    : null;

/**
 * Kiểm thân yêu cầu "thêm trụ" → { cfg } hoặc { error }. Không bao giờ đưa mật khẩu vào lỗi.
 * `pending` (QA-16): thân từ CSMS, KHÔNG được có mật khẩu — CSMS không bao giờ gửi mật khẩu trụ.
 */
function parseAddRequest(body, { pending = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return { error: 'Thân yêu cầu phải là JSON object.' };
  const id = typeof body.username === 'string' ? body.username.trim() : '';
  if (!ID_RE.test(id))
    return { error: 'Tên đăng nhập của trụ không hợp lệ (chữ, số, . _ -; tối đa 48 ký tự).' };
  if (typeof body.url === 'string' && body.url.trim()) {
    let u;
    try {
      u = new URL(body.url.trim());
    } catch {
      return { error: 'Địa chỉ kết nối không phải URL.' };
    }
    if (!['ws:', 'wss:'].includes(u.protocol))
      return { error: 'Địa chỉ kết nối phải bắt đầu bằng ws:// hoặc wss://.' };
    let last = '';
    try {
      last = decodeURIComponent(u.pathname.split('/').filter(Boolean).at(-1) ?? '');
    } catch {
      /* để trống → báo lệch bên dưới */
    }
    if (last !== id)
      return { error: `Đuôi địa chỉ kết nối ("${last}") khác tên đăng nhập ("${id}").` };
  }
  if (pending) {
    if (body.password !== undefined)
      return { error: 'Trụ chờ kích hoạt không nhận mật khẩu (nhập ở trang trụ khi kích hoạt).' };
  } else if (!validPassword(body.password))
    return {
      error: 'Mật khẩu trụ trống hoặc có ký tự lạ (chép đúng ô "Mật khẩu" trên dashboard).',
    };
  let spec;
  try {
    // QA-17: CSMS gửi kèm mã model (Boot) và dòng máy (D1 / YJ-EU) để vẽ đúng hình.
    spec = withModel(parseSpec(body.spec), body.model, body.series);
  } catch (e) {
    return { error: e.message };
  }
  return {
    cfg: {
      id,
      password: pending ? undefined : body.password,
      name: cleanText(body.name),
      code: cleanText(body.code),
      address: cleanText(body.address),
      specText:
        typeof body.spec === 'string' ? body.spec.trim() : body.spec ? JSON.stringify(spec) : '',
      model: typeof body.model === 'string' ? body.model : null,
      series: spec.series,
      spec,
      guns: spec.guns.length,
    },
  };
}

function saveAdded() {
  if (!ADDED_FILE) return;
  const rows = [...stations.values()]
    .filter((e) => e.added)
    .map((e) => ({
      id: e.id,
      // QA-16: trụ chờ kích hoạt lưu KHÔNG có mật khẩu (chưa ai nhập).
      ...(e.pending ? { pending: true } : { password: e.password }),
      spec: e.specText,
      ...(e.model ? { model: e.model } : {}),
      series: e.spec.series,
      name: e.name,
      code: e.code,
      address: e.address,
    }));
  const tmp = `${ADDED_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(rows, null, 2), { mode: 0o600 });
  renameSync(tmp, ADDED_FILE);
}

function registerAdded(cfg, pending = false) {
  const entry = addEntry(cfg, true, pending);
  entry.password = cfg.password; // chỉ để ghi lại file; không bao giờ trả ra API
  entry.specText = cfg.specText;
  entry.model = cfg.model;
  return entry;
}
function persist() {
  try {
    saveAdded();
  } catch (e) {
    console.error(`Không ghi được ${ADDED_FILE}: ${e.message}`);
  }
}

if (ADDED_FILE) {
  let rows = [];
  try {
    rows = JSON.parse(readFileSync(ADDED_FILE, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`Không đọc được ${ADDED_FILE}: ${e.message}`);
  }
  for (const row of Array.isArray(rows) ? rows : []) {
    const pending = row?.pending === true;
    const { pending: _p, ...fields } = row ?? {};
    const { cfg, error } = parseAddRequest({ ...fields, username: row?.id, url: '' }, { pending });
    if (error) console.error(`Bỏ qua trụ đã lưu "${row?.id}": ${error}`);
    else if (stations.has(cfg.id)) console.error(`Bỏ qua trụ đã lưu "${cfg.id}": trùng trụ từ env`);
    else registerAdded(cfg, pending);
  }
}

// Route thêm/gỡ: HMI không có xác thực (chỉ tới được qua loopback / SSH tunnel), nên ít nhất chặn
// trang web lạ gọi hộ (CSRF): bắt buộc application/json (trình duyệt phải preflight, server không
// trả OPTIONS) + Origin/Sec-Fetch-Site cùng origin nếu có.
function sameOriginJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) return false;
  // QA-17: qua Caddy (/sim/, TLS) trình duyệt gửi Origin https://<domain>; Caddy giữ nguyên Host nên
  // vẫn so được với Host. Trang lạ không làm trình duyệt gửi Origin trùng Host → vẫn chặn CSRF.
  const host = req.headers.host;
  if (req.headers.origin && ![`http://${host}`, `https://${host}`].includes(req.headers.origin))
    return false;
  const site = req.headers['sec-fetch-site'];
  return !site || ['same-origin', 'none'].includes(site);
}
/** Đọc thân JSON (≤ 4 KB) → { body } hoặc đã trả lỗi (→ null). */
async function readJson(req, res) {
  if (!sameOriginJson(req)) {
    json(res, 403, { ok: false, message: 'Chỉ nhận từ trang tổng.' });
    return null;
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) {
      json(res, 413, { ok: false, message: 'Thân yêu cầu quá dài.' });
      return null;
    }
  }
  try {
    return { body: JSON.parse(body) };
  } catch {
    json(res, 400, { ok: false, message: 'JSON không hợp lệ.' });
    return null;
  }
}
async function addStationRoute(req, res) {
  const read = await readJson(req, res);
  if (!read) return;
  const { cfg, error } = parseAddRequest(read.body);
  if (error) return json(res, 400, { ok: false, message: error });
  const existing = stations.get(cfg.id);
  // QA-16: trụ đã chờ kích hoạt (CSMS báo lúc onboard) → dán / nút "Nối bằng simulator" cũ (QA-13)
  // chính là kích hoạt bằng mật khẩu đó, thay vì báo trùng.
  if (existing?.pending) {
    const r = await activateEntry(existing, cfg.password);
    return json(res, r.status === 200 ? 201 : r.status, r.body);
  }
  if (existing)
    return json(res, 409, { ok: false, message: `Trụ ${cfg.id} đã có trong simulator.` });
  const entry = registerAdded(cfg);
  persist();
  console.log(`[QA-12] thêm trụ ${cfg.id} (${cfg.specText || 'D1 mặc định'})`);
  entry.station.start();
  scheduleTong();
  return json(res, 201, {
    ok: true,
    cpId: cfg.id,
    csmsUrl: common.csmsUrl,
    persisted: !!ADDED_FILE,
    message: `Đã thêm trụ ${cfg.id}, đang nối ${common.csmsUrl}.`,
  });
}

// ── QA-16: trụ "chờ kích hoạt" ─────────────────────────────────────────────
// CSMS onboard xong (màn 19) thì báo trụ sang đây KHÔNG kèm mật khẩu. Trụ hiện trên trang tổng ở
// "Chờ kích hoạt" và chưa nối CSMS. Người demo vào trang trụ, nhập mật khẩu dashboard vừa cấp (vai kỹ
// thuật viên nhập vào trụ thật) → bấm Kích hoạt → trụ nối. Mật khẩu chỉ đi từ người → trụ.
async function pendingStationRoute(req, res) {
  const read = await readJson(req, res);
  if (!read) return;
  const { cfg, error } = parseAddRequest(read.body, { pending: true });
  if (error) return json(res, 400, { ok: false, message: error });
  const existing = stations.get(cfg.id);
  if (existing?.activating || existing?.replacing)
    return json(res, 409, { ok: false, message: `Trụ ${cfg.id} đang được cập nhật.` });
  if (existing && !existing.pending) {
    const previous = existing.station.snapshot();
    // Sau khi cấp lại serial, mã trụ mới nhận diện bản ghi CSMS mới.
    const stale =
      existing.added &&
      existing.code &&
      cfg.code &&
      existing.code !== cfg.code &&
      previous.net.state === 'offline' &&
      previous.queue.total === 0 &&
      !previous.connectors.some((connector) => connector.txActive);
    if (!stale)
      return json(res, 409, { ok: false, message: `Trụ ${cfg.id} đã chạy trong simulator.` });
    existing.replacing = true;
    try {
      await existing.station.close();
      existing.pending = true;
      delete existing.password;
    } finally {
      existing.replacing = false;
    }
  }
  if (existing) {
    // CSMS báo lại (vd. onboard lại) → cập nhật thông tin, vẫn chờ kích hoạt.
    Object.assign(existing, {
      name: cfg.name,
      code: cfg.code,
      address: cfg.address,
      guns: cfg.guns,
      spec: cfg.spec,
      specText: cfg.specText,
      model: cfg.model,
    });
    bindStation(existing, makeStation(cfg.id, cfg.spec));
  } else registerAdded(cfg, true);
  persist();
  console.log(`[QA-16] trụ ${cfg.id} chờ kích hoạt (${cfg.specText || 'D1 mặc định'})`);
  scheduleTong();
  return json(res, existing ? 200 : 201, {
    ok: true,
    cpId: cfg.id,
    pending: true,
    message: `Trụ ${cfg.id} đang chờ kích hoạt.`,
  });
}

/** Kích hoạt trụ chờ: station mới có mật khẩu, nối một lần. Trả { status, body } (không có mật khẩu). */
async function activateEntry(entry, password) {
  if (!entry.pending || entry.replacing)
    return { status: 409, body: { ok: false, message: `Trụ ${entry.id} đã được kích hoạt.` } };
  if (entry.activating)
    return { status: 409, body: { ok: false, message: 'Đang kích hoạt, chờ một chút.' } };
  entry.activating = true;
  try {
    const station = makeStation(entry.id, entry.spec, password);
    bindStation(entry, station);
    entry.pending = false; // trang tổng thấy "Đang nối..." trong lúc bắt tay
    scheduleTong();
    const r = await station.activate();
    if (r.rejected) {
      // Sai mật khẩu (401) / bị chặn: bỏ mật khẩu, về lại chờ kích hoạt với station sạch.
      entry.pending = true;
      bindStation(entry, makeStation(entry.id, entry.spec));
      scheduleTong();
      console.log(`[QA-16] kích hoạt ${entry.id} bị CSMS từ chối (HTTP ${r.status})`);
      const wrong = r.status === 401 || r.status === 403;
      return {
        status: wrong ? 401 : 409,
        body: {
          ok: false,
          message: wrong
            ? 'CSMS từ chối mật khẩu. Chép lại đúng ô "Mật khẩu" trên dashboard rồi thử lại.'
            : `CSMS từ chối kết nối (HTTP ${r.status}). Thử lại sau.`,
        },
      };
    }
    entry.password = password;
    persist();
    console.log(`[QA-16] kích hoạt ${entry.id}${r.ok ? '' : ' (CSMS chưa tới được, tự thử lại)'}`);
    return {
      status: 200,
      body: {
        ok: true,
        cpId: entry.id,
        connected: r.ok,
        message: r.ok
          ? `Đã kích hoạt, trụ ${entry.id} đã nối CSMS.`
          : `Đã lưu mật khẩu nhưng chưa tới được CSMS (${r.message}); trụ tự thử lại.`,
      },
    };
  } finally {
    entry.activating = false;
  }
}
async function activateRoute(req, res, id) {
  const entry = stations.get(id);
  if (!entry) return notFound(res);
  const read = await readJson(req, res);
  if (!read) return;
  const body = read.body;
  if (!body || typeof body !== 'object' || !validPassword(body.password))
    return json(res, 400, {
      ok: false,
      message: 'Mật khẩu trống hoặc có ký tự lạ (chép đúng ô "Mật khẩu" trên dashboard).',
    });
  const r = await activateEntry(entry, body.password);
  return json(res, r.status, r.body);
}
async function removeStationRoute(req, res, id) {
  if (!sameOriginJson(req))
    return json(res, 403, { ok: false, message: 'Chỉ nhận từ trang tổng.' });
  const entry = stations.get(id);
  if (!entry) return notFound(res);
  if (entry.replacing || entry.activating)
    return json(res, 409, { ok: false, message: `Trụ ${id} đang được cập nhật.` });
  if (!entry.added)
    return json(res, 409, { ok: false, message: 'Trụ cấu hình bằng env, không gỡ ở đây được.' });
  stations.delete(id);
  for (const r of entry.clients) r.end();
  await entry.station.close();
  persist();
  console.log(`[QA-12] gỡ trụ ${id}`);
  scheduleTong();
  return json(res, 200, { ok: true, message: `Đã gỡ trụ ${id} khỏi simulator.` });
}

// ── Trang tổng: tóm tắt nhỏ, không có nhật ký/hành trình ───────────────────
/** Snapshot của một trụ kèm tên hiển thị (QA-08). */
function snapOf(entry) {
  return {
    ...entry.station.snapshot(),
    name: entry.name,
    displayCode: entry.code,
    address: entry.address,
    guns: entry.guns,
    pending: !!entry.pending, // QA-16: chờ kích hoạt
  };
}

function summary(entry) {
  const s = snapOf(entry);
  return {
    cpId: s.cpId,
    added: entry.added,
    pending: s.pending,
    model: s.spec.model,
    series: s.spec.series,
    name: s.name,
    displayCode: s.displayCode,
    address: s.address,
    net: { state: s.net.state, halfOpen: s.net.halfOpen, nextRetrySec: s.net.nextRetrySec },
    speed: s.speed,
    clockAheadSec: s.clockAheadSec,
    queue: s.queue.total,
    connectors: s.connectors.map((c) => ({
      id: c.id,
      label: c.label,
      status: c.status,
      errorCode: c.errorCode,
      plugged: c.plugged,
      kw: c.kw,
      kwh: c.kwh,
      soc: c.soc,
      txId: c.txId,
      txActive: c.txActive,
      idTag: c.idTag,
      remoteWaitSec: c.remoteWaitSec,
    })),
  };
}
const tong = () => ({
  csmsUrl: common.csmsUrl,
  stations: [...stations.values()].map((e) => summary(e)),
});
let tongPending = false;
function scheduleTong() {
  if (tongPending || !tongClients.size) return;
  tongPending = true;
  setTimeout(() => {
    tongPending = false;
    const data = tong();
    for (const r of tongClients) send(r, 'tong', data);
  }, 500);
}

// ── File tĩnh ──────────────────────────────────────────────────────────────
const PUBLIC = (name) => new URL(`./public/${name}`, import.meta.url);
const STATIC_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
};
// three.js: chỉ phục vụ ĐÚNG các file trong danh sách này, lấy từ node_modules (devDependency ở gốc
// repo). three.module.js import './three.core.js' nên hai file nằm cùng thư mục ảo /vendor/three/.
// Không có gói (vd. image Docker cài --omit=dev) → 404 → trang tự về hình 2D.
const VENDOR = new Map();
try {
  const dir = path.dirname(createRequire(import.meta.url).resolve('three'));
  for (const f of ['three.module.js', 'three.core.js']) VENDOR.set(f, path.join(dir, f));
} catch {
  /* không có three → không có route vendor */
}
// QA-09: thư viện tạo tem QR (MIT, một file ESM, không phụ thuộc). Thiếu → trang chỉ hiện mã chữ.
let QRCODE_FILE = null;
try {
  const p = createRequire(import.meta.url).resolve('qrcode-generator');
  QRCODE_FILE = path.join(path.dirname(p), 'qrcode.mjs');
} catch {
  /* không có qrcode-generator */
}

// Bundle hình 3D (QA-04): ĐÚNG một file tên cố định do `npm run sim:tru3d:build` sinh ra trong
// tru3d/dist/ (không commit). Đọc lúc có yêu cầu nên build xong không cần khởi động lại server;
// chưa build → 404 → tru-3d.js tự về hình 2D.
const TRU3D = new Map([['tru3d.js', new URL('./tru3d/dist/tru3d.js', import.meta.url)]]);

const sseHead = {
  'content-type': 'text/event-stream',
  'cache-control': 'no-cache',
  connection: 'keep-alive',
};
function openStationSse(entry, req, res) {
  res.writeHead(200, sseHead);
  const st = entry.station;
  send(res, 'hello', { state: snapOf(entry), log: st.logHistory(), series: st.series() });
  entry.clients.add(res);
  req.on('close', () => entry.clients.delete(res));
}
const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const notFound = (res) => res.writeHead(404).end('not found');
async function act(entry, action, req, res) {
  if (action === 'checkIn' && !sameOriginJson(req))
    return json(res, 403, { ok: false, message: 'Yêu cầu không hợp lệ' });
  if (entry.pending)
    return json(res, 409, { ok: false, message: 'Trụ chờ kích hoạt: nhập mật khẩu trước.' });
  let body = '';
  for await (const chunk of req) body += chunk;
  const args = body ? JSON.parse(body) : {};
  const result = await entry.station.act(action, args);
  return json(res, result.ok ? 200 : 400, result);
}

// Chỉ tin peer TCP của Caddy trong mạng Compose. DNS theo tên service để
// vẫn đúng khi container được tạo lại và đổi IP.
async function isReaderProxyRequest(req) {
  const { HMI_READER_PROXY_ORIGIN: origin, HMI_READER_PROXY_HOST: proxy } = env;
  if (!proxy || !origin?.startsWith('https://') || origin !== req.headers.origin) return false;
  if (origin !== `https://${req.headers.host}`) return false;
  const addresses = await lookup(proxy, { all: true }).catch(() => []);
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  return addresses.some(({ address }) => address === peer);
}

// POST /api/<cpId>/swipeReader (và route cũ trỏ vào trụ đầu tiên).
async function swipeReader(entry, req, res) {
  const reject = (status, message) => json(res, status, { ok: false, message });
  const localHost = new Set(['127.0.0.1', 'localhost', '[::1]']);
  let host;
  try {
    host = new URL('http://' + req.headers.host);
  } catch {
    return reject(403, 'Đầu đọc chỉ nhận yêu cầu cùng origin từ HMI.');
  }
  const loopback =
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
    localHost.has(host.hostname) &&
    host.port === String(server.address().port) &&
    (!req.headers.origin || req.headers.origin === host.origin);
  const site = req.headers['sec-fetch-site'];
  if (
    (site && !['same-origin', 'none'].includes(site)) ||
    (!loopback && !(await isReaderProxyRequest(req)))
  )
    return reject(403, 'Đầu đọc chỉ nhận yêu cầu cùng origin từ HMI.');
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
    return reject(415, 'Đầu đọc yêu cầu application/json.');
  let body = '',
    size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 512) return reject(413, 'Khung đầu đọc quá dài.');
    body += chunk;
  }
  let args;
  try {
    args = JSON.parse(body);
  } catch {
    return reject(400, 'Khung đầu đọc JSON không hợp lệ.');
  }
  const result = await entry.station.act('swipeReader', args);
  return json(res, result.ok ? 200 : 400, result);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  // Tách path thành các đoạn ĐÃ giải mã; đoạn rỗng, "." hay ".." hoặc chứa gạch chéo → 404.
  let parts;
  try {
    parts = url.pathname.split('/').slice(1).map(decodeURIComponent);
  } catch {
    return notFound(res);
  }
  if (parts.some((p) => p === '.' || p === '..' || /[\\/]/.test(p))) return notFound(res);
  const get = req.method === 'GET';
  try {
    if (get && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await readFile(PUBLIC('tong.html')));
    }
    if (get && parts[0] === 'tru' && parts.length === 2) {
      if (!stations.has(parts[1])) return notFound(res);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await readFile(PUBLIC('tru.html')));
    }
    // File tĩnh của trang: CHỈ tên file đơn (chữ/số/gạch) trong public/, đuôi .css/.js/.png.
    if (get && parts[0] === 'static' && parts.length === 2) {
      const name = parts[1];
      const type = STATIC_TYPES[name.slice(name.lastIndexOf('.'))];
      if (!/^[\w-]+\.(css|js|png)$/.test(name) || !type) return notFound(res);
      try {
        const body = await readFile(PUBLIC(name));
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
        return res.end(body);
      } catch {
        return notFound(res);
      }
    }
    if (get && parts[0] === 'vendor' && parts[1] === 'qrcode.mjs' && parts.length === 2) {
      if (!QRCODE_FILE) return notFound(res);
      let body;
      try {
        body = await readFile(QRCODE_FILE);
      } catch {
        return notFound(res);
      }
      res.writeHead(200, { 'content-type': STATIC_TYPES['.js'], 'cache-control': 'max-age=86400' });
      return res.end(body);
    }
    if (get && parts[0] === 'vendor' && parts[1] === 'three' && parts.length === 3) {
      const file = VENDOR.get(parts[2]);
      if (!file) return notFound(res);
      res.writeHead(200, {
        'content-type': STATIC_TYPES['.js'],
        'cache-control': 'max-age=86400',
      });
      return res.end(await readFile(file));
    }
    if (get && parts[0] === 'tru3d' && parts.length === 2) {
      const file = TRU3D.get(parts[1]);
      if (!file) return notFound(res);
      let body;
      try {
        body = await readFile(file);
      } catch {
        return notFound(res);
      }
      res.writeHead(200, { 'content-type': STATIC_TYPES['.js'], 'cache-control': 'no-cache' });
      return res.end(body);
    }
    if (get && url.pathname === '/tong/events') {
      res.writeHead(200, sseHead);
      send(res, 'tong', tong());
      tongClients.add(res);
      req.on('close', () => tongClients.delete(res));
      return;
    }
    if (get && url.pathname === '/api/tong') return json(res, 200, tong());
    // QA-12: thêm / gỡ trụ đã onboard (đặt TRƯỚC route hành động /api/<cpId>/<hành động>).
    if (parts[0] === 'api' && parts[1] === 'stations') {
      if (req.method === 'POST' && parts.length === 2) return addStationRoute(req, res);
      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'pending')
        return pendingStationRoute(req, res);
      if (req.method === 'POST' && parts.length === 4 && parts[3] === 'activate')
        return activateRoute(req, res, parts[2]);
      if (req.method === 'DELETE' && parts.length === 3)
        return removeStationRoute(req, res, parts[2]);
      return notFound(res);
    }
    // Đường cũ → trụ đầu tiên
    if (get && url.pathname === '/events') return openStationSse(first, req, res);
    if (get && parts[0] === 'events' && parts.length === 2) {
      const entry = stations.get(parts[1]);
      return entry ? openStationSse(entry, req, res) : notFound(res);
    }
    // Đầu đọc RFID USB (T146): route riêng có kiểm chặt, theo trụ. Đặt TRƯỚC route hành động chung
    // để "swipeReader" không bao giờ đi qua đường không kiểm tra.
    if (req.method === 'POST' && parts[0] === 'api' && parts.at(-1) === 'swipeReader') {
      if (parts.length === 2) return swipeReader(first, req, res);
      if (parts.length === 3) {
        const entry = stations.get(parts[1]);
        return entry ? swipeReader(entry, req, res) : notFound(res);
      }
      return notFound(res);
    }
    if (parts[0] === 'api' && parts.length === 2) {
      if (get && parts[1] === 'state') return json(res, 200, snapOf(first));
      if (req.method === 'POST') return act(first, parts[1], req, res);
    }
    if (parts[0] === 'api' && parts.length === 3) {
      const entry = stations.get(parts[1]);
      if (!entry) return notFound(res);
      if (get && parts[2] === 'state') return json(res, 200, snapOf(entry));
      if (req.method === 'POST') return act(entry, parts[2], req, res);
    }
    notFound(res);
  } catch (e) {
    json(res, 500, { ok: false, message: e.message });
  }
});

// HMI không có xác thực: mặc định chỉ loopback. HMI_HOST=0.0.0.0 CHỈ dùng trong container, khi
// cổng được publish riêng cho loopback của máy chủ (infra/staging/docker-compose.yml).
const HOST = env.HMI_HOST || '127.0.0.1';
const PORT = num(env.HMI_PORT, 8100);
server.listen(PORT, HOST, () => {
  const ids = [...stations.keys()];
  console.log(
    `HMI trụ D1 tại http://${HOST}:${server.address().port}  (${ids.length} trụ: ${ids.join(', ')}; CSMS ${common.csmsUrl})`,
  );
  for (const e of stations.values()) if (!e.pending) e.station.start();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () =>
    Promise.all([...stations.values()].map((e) => e.station.close())).finally(() =>
      process.exit(0),
    ),
  );
}
