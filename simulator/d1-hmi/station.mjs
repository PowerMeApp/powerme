// station.mjs — logic trụ sạc giả lập D1 (DC 120 kW, hai súng) + client OCPP 1.6J.
//
// LÀM GÌ
//   Một "trụ" trong bộ nhớ: hai súng (connectorId 1 = A, 2 = B; 0 = cả trụ), mô hình điện DC,
//   client OCPP (ocpp-rpc) tự quản lý kết nối lại và hàng đợi bản tin khi rớt mạng. server.mjs
//   gọi các hàm hành động ở đây (cắm súng, quẹt thẻ, rớt mạng...) và đẩy trạng thái ra HMI.
//
// VÌ SAO TỰ QUẢN LÝ RECONNECT
//   Phải kiểm soát chính xác lúc nào trụ biết mất mạng, buffer gì, thử lại khi nào, phát bù thế
//   nào — nên RPCClient chạy với reconnect:false và vòng thử lại nằm ở đây.
//
// MÔ HÌNH RỚT MẠNG — bám EXP-01 (apps/csms/lab/EXP-01-ngat-ket-noi-81s.md)
//   Đây là mô hình rút ra từ MỘT lần quan sát trên simulator SAP, KHÔNG phải firmware Ruihua.
//   - Thử nối lại cố định 30 s (tuyến tính), không backoff.
//   - Trong lúc offline: MeterValues, StartTransaction, StopTransaction, StatusNotification vào hàng
//     đợi, GIỮ NGUYÊN timestamp lúc phát sinh (đồng hồ trụ).
//   - Sau khi nối lại KHÔNG gửi BootNotification. Gửi trước các bản tin giao dịch/trạng thái theo
//     thứ tự, rồi phát lại MeterValues cũ SAU (nên đến sau StopTransaction — sai thứ tự như EXP-01).
//   - Phát lại mất mẫu im lặng: EXP-01 mất 2/8 → mặc định bỏ 25 % mẫu (replayLoss, chỉnh được).
//
// GIẢ ĐỊNH CHƯA XÁC NHẬN HÃNG (bảng đầy đủ trong README.md)
//   Wh là số nguyên; idTag free vend = "HMI-FREEVEND" và gửi thẳng StartTransaction không Authorize;
//   offline trụ chấp nhận hai thẻ hợp lệ theo danh sách cục bộ; pin đầy → reason "Other";
//   config key hỗ trợ là tập con tự chọn.
//
// MÔ HÌNH ĐIỆN (T251, ADR-0032 mục "Nối vào trụ")
//   Cắm súng kèm xe mẫu (plug {vehicle,…}) → công suất theo power-model.mjs: đường cong xe, SoH, nhiệt
//   độ pin, dòng tối đa súng (charger-profiles.json), Smart Charging, cách chia công suất trụ. Không
//   chọn xe → giữ mô hình cũ (pin 75 kWh, taper, áp 350 + SoC × 0,7). Nhiệt độ trụ tự tính theo môi
//   trường và tải; vượt mốc derateStartC thì trụ giảm công suất. Xe từ chối nhận điện (đạt SoC mục tiêu
//   với onFull = suspend, hoặc pin quá nóng/lạnh) → SuspendedEV, phiên vẫn mở.
//
// Đồng hồ mô phỏng: mọi timestamp OCPP dùng đồng hồ mô phỏng (tăng nhanh ×speed khi chọn ×10/×20).
// Thời gian MẠNG (rớt mạng, thử lại 30 s, ConnectionTimeOut) luôn là giây thật. Đồng hồ mô phỏng
// KHÔNG tự quay về giờ thật khi về ×1 — dùng hành động `syncclock` (QA-03, xem README).
//
// Hành trình phiên (QA-03): mỗi súng giữ tối đa 2 "hành trình" (phiên trước + phiên hiện tại) — các
// bước RemoteStart → StartTransaction → transactionId → Charging → RemoteStop → StopTransaction kèm
// giờ thật, và chuỗi điểm kWh/kW/SoC cho biểu đồ (event 'point'). Chỉ là sổ ghi cho trang từng trụ,
// không đổi bản tin OCPP nào.

import { EventEmitter } from 'node:events';
import ocpp from 'ocpp-rpc';
import {
  OCPP_STATUSES,
  ERROR_CODES,
  CLEARS_ON_RESET,
  CARDS,
  BATTERY_KWH,
  EV_INFO_MESSAGE,
  EV_INFO_VENDOR,
  evChargingNeeds,
  parseSpec,
  sleep,
  taper,
  summarize,
} from './model.mjs';
import { registerHandlers } from './ocpp-commands.mjs';
import {
  STRATEGIES,
  VEHICLES,
  allocateOffered,
  chargePower,
  chargerDerate,
  chargerLimits,
  compatible,
  nextStationTemp,
  packVoltage,
  usableKwh,
  vehicleAcceptKw,
} from './power-model.mjs';
import { ReservationBook } from './reservation-book.mjs';
import { makeHmiActions, fail, done } from './hmi-actions.mjs';
import { isReaderFrame, maskReaderText, READER_MASK } from './rfid-reader.mjs';

export { OCPP_STATUSES, ERROR_CODES, CARDS };

const { RPCClient } = ocpp;

/** 8 measurand trụ gửi mặc định (T249); MeterValuesSampledData chọn tập con. Thứ tự gửi cố định. */
export const MEASURANDS = Object.freeze([
  'Energy.Active.Import.Register',
  'Power.Active.Import',
  'Current.Import',
  'Voltage',
  'SoC',
  'Power.Offered',
  'Current.Offered',
  'Temperature',
]);
/** Danh sách xe mẫu cho HMI (không gửi đường cong); connectors = đầu súng xe cắm được thật. */
const VEHICLE_LIST = VEHICLES.map((v) => ({
  id: v.id,
  name: `${v.brand} ${v.modelName}`,
  connectors: v.connectors.filter((type) => compatible(v, { type })),
  maxDcKw: v.maxDcKw,
  usableKwh: v.usableKwh,
}));
const round1 = (x) => Math.round(x * 10) / 10;
const idleLast = () => ({ kw: 0, v: 0, a: 0, offeredKw: 0, offeredA: 0, limitedBy: null });
/** QA-18 từ mẫu xe: số nguyên vì CSMS từ chối số lẻ. */
function evParams({ vehicle: v, sohPct, targetSoc }) {
  return {
    evMaxVoltage: Math.round(v.nominalV * 1.06),
    evMaxCurrent: Math.ceil((v.maxDcKw * 1000) / (v.nominalV * 0.94)),
    evMaxPower: Math.round(v.maxDcKw * 1000),
    evEnergyCapacity: Math.round(v.usableKwh * sohPct * 10),
    fullSoC: targetSoc,
    bulkSoC: Math.min(80, targetSoc),
  };
}

export function createStation(options = {}) {
  const opt = {
    csmsUrl: 'ws://localhost:9000/ocpp',
    cpId: 'RH24D1-00001',
    // QA-11: trụ KHÔNG biết giá (OCPP 1.6 không gửi giá xuống trụ) — tiền do CSMS tính khi quyết toán,
    // tài xế xem giá trên app (BE-50). Vì vậy HMI không có chế độ "Theo số tiền" và không có đơn giá.
    // spec: cấu hình phần cứng (parseSpec trong model.mjs) — số súng, kW, AC/DC, có gửi SoC không.
    spec: undefined,
    password: '123456', // mật khẩu HMI mẫu (giả) — KHÁC credential OCPP bên dưới
    authPassword: undefined, // CP_PASSWORD: mật khẩu Basic Auth gửi CSMS khi nối (OCPP Security Profile 2); bỏ trống = không gửi
    retryMs: 30_000, // EXP-01: thử lại cố định 30 s
    replayLoss: 0.25, // EXP-01: phát lại 6/8
    rebootMs: 3000,
    speed: 1,
    staleMeterStop: false, // STALE_METERSTOP=1: StopTransaction sau rớt mạng mang meterStop cũ (EXP-01 hiện tượng 3)
    // T150 / BR-P52 — OFFLINE_AUTH: 'normal' (key ghi được, CSMS tắt được authorize offline),
    // 'rejected' (key readonly = true → ChangeConfiguration Rejected), 'notsupported' (trụ không có
    // key → unknownKey + NotSupported). Hai chế độ "cứng đầu" nhận MỌI thẻ khi offline.
    offlineAuth: 'normal',
    // QA-18: gửi thông số pin xe (DataTransfer vn.powerme.evinfo) sau StartTransaction của trụ DC.
    evInfo: true,
    ev: undefined, // thông số xe; bỏ trống = DEFAULT_EV
    // T251: cách chia công suất (POWER_SHARING), nhiệt độ môi trường °C (AMBIENT_TEMP_C) và nhiệt độ trụ
    // lúc khởi động (chỉ cho test; mặc định = môi trường).
    powerSharing: undefined,
    ambientC: undefined,
    stationTempC: undefined,
    ...options,
  };
  opt.powerSharing ??= 'equal_active';
  opt.ambientC ??= 30;
  if (!STRATEGIES.includes(opt.powerSharing))
    throw new Error(
      `POWER_SHARING không hợp lệ: "${opt.powerSharing}" (${STRATEGIES.join(' | ')})`,
    );
  if (!(Number.isFinite(opt.ambientC) && opt.ambientC >= -30 && opt.ambientC <= 55))
    throw new Error(`AMBIENT_TEMP_C không hợp lệ: "${opt.ambientC}" (số từ -30 đến 55)`);
  const thermal = { tempC: opt.stationTempC ?? opt.ambientC };
  if (!(Number.isFinite(thermal.tempC) && thermal.tempC >= -30 && thermal.tempC <= 100))
    throw new Error(`nhiệt độ trụ lúc khởi động không hợp lệ: "${thermal.tempC}" (-30 đến 100)`);
  if (!['normal', 'rejected', 'notsupported'].includes(opt.offlineAuth))
    throw new Error(
      `OFFLINE_AUTH không hợp lệ: "${opt.offlineAuth}" (normal | rejected | notsupported)`,
    );
  const spec = parseSpec(opt.spec);
  /** Giới hạn model trụ (dòng súng, nhiệt) — lấy một lần; model lạ: không giới hạn dòng, nhiệt mặc định. */
  const limits = chargerLimits(spec.model);
  /** SoC chỉ trụ DC biết (giao tiếp với BMS xe); trụ AC hiện/gửi null. */
  const socOut = (c) =>
    !c.reportsSoc || c.vehicleSoc == null ? null : Math.round(c.vehicleSoc * 10) / 10;
  const events = new EventEmitter();
  const log = [];
  const timeline = [];
  let seq = 0;

  // ── Đồng hồ mô phỏng ──────────────────────────────────────────────────────
  const sim = { ms: Date.now() };
  const simIso = (ms = sim.ms) => new Date(ms).toISOString();

  // ── Cấu hình trụ (GetConfiguration / ChangeConfiguration) ─────────────────
  const CONFIG = new Map([
    ['HeartbeatInterval', { value: '60', readonly: false, numeric: true }],
    [
      'MeterValueSampleInterval',
      { value: String(options.meterInterval ?? 10), readonly: false, numeric: true },
    ],
    // T251 / T249: danh sách measurand phân tách bằng dấu phẩy (csl), tập con của MEASURANDS.
    ['MeterValuesSampledData', { value: MEASURANDS.join(','), readonly: false, csl: MEASURANDS }],
    ['AuthorizeRemoteTxRequests', { value: 'false', readonly: false }],
    [
      'WebSocketPingInterval',
      { value: String(options.pingSec ?? 30), readonly: false, numeric: true },
    ],
    ['ConnectionTimeOut', { value: '120', readonly: false, numeric: true }],
    ['NumberOfConnectors', { value: String(spec.guns.length), readonly: true }],
    ['SupportedFeatureProfiles', { value: 'Core,RemoteTrigger,SmartCharging', readonly: true }],
    [
      'ConnectorPhaseRotation',
      { value: ['0.RST', ...spec.guns.map((g) => `${g.id}.RST`)].join(','), readonly: true },
    ],
    ['AuthorizationCacheEnabled', { value: 'true', readonly: false, bool: true }],
    ['LocalAuthListEnabled', { value: 'true', readonly: false, bool: true }],
  ]);
  // T150: ba key authorize offline. Mặc định 'normal' giữ hành vi cũ (thẻ trong danh sách cục bộ được
  // nhận khi offline, thẻ lạ bị từ chối) cho tới khi CSMS đổi chúng.
  if (opt.offlineAuth !== 'notsupported') {
    const ro = opt.offlineAuth === 'rejected';
    CONFIG.set('LocalAuthorizeOffline', { value: 'true', readonly: ro, bool: true });
    CONFIG.set('LocalPreAuthorize', { value: ro ? 'true' : 'false', readonly: ro, bool: true });
    CONFIG.set('AllowOfflineTxForUnknownId', {
      value: ro ? 'true' : 'false',
      readonly: ro,
      bool: true,
    });
  }
  /** Key bool của trụ; key không có → `fallback` (hành vi firmware ẩn). */
  const cfgBool = (k, fallback) => {
    const v = CONFIG.get(k);
    return v ? v.value.trim().toLowerCase() === 'true' : fallback;
  };
  /**
   * T150: trụ offline có tự nhận thẻ không. `listed` = thẻ có trong danh sách cục bộ. Trụ không có key
   * (notsupported) mô phỏng firmware nhận mọi thẻ khi offline.
   */
  const offlineAccepts = (listed) => {
    const hidden = opt.offlineAuth === 'notsupported';
    return (
      (listed && cfgBool('LocalAuthorizeOffline', hidden)) ||
      cfgBool('AllowOfflineTxForUnknownId', hidden)
    );
  };

  // ── Smart Charging (T150): TxDefaultProfile / TxProfile, chargingRateUnit W hoặc A ─────────────
  const profiles = { txDefault: new Map(), tx: new Map() }; // connectorId (0 = cả trụ) → profile
  /**
   * Giới hạn kW lúc này của phiên trên súng c; Infinity = không giới hạn. `voltage`: điện áp đổi profile
   * đơn vị A sang kW — xe mẫu truyền áp tính từ mô hình (xe 800 V đúng ngay nhịp đầu); xe cũ giữ
   * c.last.v || 400.
   */
  function profileCapKw(c, voltage) {
    const tx = c.tx;
    if (!tx) return Infinity;
    const own = profiles.tx.get(c.id);
    const p =
      (tx.id != null && own?.transactionId === tx.id ? own : null) ??
      profiles.txDefault.get(c.id) ??
      profiles.txDefault.get(0);
    if (!p) return Infinity;
    const sch = p.chargingSchedule;
    const elapsed = (sim.ms - tx.startSim) / 1000;
    let limit = null;
    for (const per of sch.chargingSchedulePeriod) if (per.startPeriod <= elapsed) limit = per.limit;
    if (limit === null) return Infinity;
    const v = voltage ?? (c.last.v || 400);
    const kw = sch.chargingRateUnit === 'A' ? (limit * v) / 1000 : limit / 1000;
    if (kw <= 0 && !tx.cutByProfile) {
      tx.cutByProfile = true;
      tl(
        'warn',
        `Súng ${c.id}: ${p.chargingProfilePurpose} đưa công suất về 0 (giới hạn dự phòng)`,
      );
    }
    return Math.max(0, kw);
  }
  const cfgNum = (k) => Number(CONFIG.get(k).value);

  // ── Trạng thái súng ───────────────────────────────────────────────────────
  const mkConn = (id) => ({
    id,
    status: 'Available',
    errorCode: 'NoError',
    plugged: false,
    readerGeneration: 0,
    readerPending: false,
    fault: null,
    /** WF-04 1/E: lỗi hiện tại hết sau lệnh Reset từ CSMS (xem CLEARS_ON_RESET). */
    faultClearsOnReset: false,
    inoperative: false,
    pendingAvail: null, // 'Inoperative' | 'Operative' chờ hết phiên
    vehicleSoc: null,
    register: 120_000 + id * 3_000, // chỉ số công tơ tích luỹ, Wh nguyên
    mode: { type: 'full', value: null },
    remoteWait: null, // { idTag, until } — RemoteStart đang chờ cắm súng
    tx: null,
    journeys: [], // tối đa 2: [phiên trước, phiên hiện tại]
    // T251: xe mẫu đang cắm { vehicle, sohPct, batteryTempC, targetSoc, onFull }; null = xe cũ 75 kWh.
    ev: null,
    last: idleLast(),
  });
  const conns = new Map(
    spec.guns.map((g) => [
      g.id,
      {
        ...mkConn(g.id),
        maxKw: g.maxKw,
        type: g.type ?? (spec.kind === 'ac' ? 'type2' : 'ccs2'),
        kind: g.kind ?? spec.kind,
        reportsSoc: (g.kind ?? spec.kind) === 'dc' && (g.reportsSoc ?? spec.reportsSoc),
      },
    ]),
  );

  // ── Mạng ──────────────────────────────────────────────────────────────────
  const net = {
    cause: null, // lý do ngắt do người dùng chủ động (nút Rớt mạng)
    state: 'offline', // offline | connecting | online
    epoch: 0, // tăng mỗi lần mở socket thành công
    downUntil: 0, // mốc thật: trước đó mọi lần nối đều thất bại
    halfOpen: false,
    nextRetryAt: 0,
    offlineSince: 0,
    booted: false,
  };
  let client = null;
  let retryTimer = null;
  let hbTimer = null;
  let flushing = false;
  let rebooting = false;
  // Lần Boot ngay sau Reset từ CSMS: súng báo Unavailable trước trạng thái thật (WF-04 1/E).
  let resetBoot = false;
  let stopped = false;
  const queue = []; // { action, payload, tx }
  const callNames = new Map();

  // ── Nhật ký OCPP + dòng thời gian ─────────────────────────────────────────
  function pushLog(entry) {
    entry.text = maskReaderText(entry.text);
    entry.n = ++seq;
    entry.t = Date.now();
    log.push(entry);
    if (log.length > 300) log.shift();
    events.emit('log', entry);
  }
  function tl(kind, text) {
    timeline.push({ t: Date.now(), kind, text: maskReaderText(text) });
    if (timeline.length > 40) timeline.shift();
    changed();
  }
  const changed = () => events.emit('change');

  // ── Hành trình phiên (chỉ để hiển thị, QA-03) ─────────────────────────────
  // Một hành trình "đóng" khi phiên đã dừng (đã sinh StopTransaction) hoặc kết thúc mà không có
  // phiên (RemoteStart bị từ chối/hết hạn, thẻ bị từ chối). Bước đến muộn (kết quả StopTransaction
  // sau phát bù) vẫn được gắn vào đúng hành trình qua tham chiếu tx.journey.
  let jSeq = 0;
  function openJourney(c) {
    const last = c.journeys.at(-1);
    if (last && !last.closed) return last;
    const j = { id: ++jSeq, openedAt: Date.now(), closed: false, steps: [], series: [], lastPt: 0 };
    c.journeys.push(j);
    if (c.journeys.length > 2) c.journeys.shift();
    return j;
  }
  function jAdd(j, kind, info = {}) {
    if (!j) return;
    // Mã đầu đọc (10 chữ số) không bao giờ rời server: hành trình đi qua SSE/snapshot.
    if (isReaderFrame(info.idTag)) info = { ...info, idTag: READER_MASK };
    j.steps.push({ t: Date.now(), sim: simIso(), kind, ...info });
    if (j.steps.length > 30) j.steps.splice(1, 1); // giữ bước đầu tiên
    changed();
  }
  function jStep(c, kind, info, { close = false } = {}) {
    const j = openJourney(c);
    jAdd(j, kind, info);
    if (close) j.closed = true;
    return j;
  }
  // Điểm biểu đồ: s = giây mô phỏng từ lúc bắt đầu phiên, r = giây thật.
  function pushPoint(c, force = false) {
    const tx = c.tx;
    const j = tx?.journey;
    if (!j) return;
    const now = Date.now();
    if (!force && now - j.lastPt < 1000) return;
    j.lastPt = now;
    const p = {
      s: Math.round((sim.ms - tx.startSim) / 1000),
      r: Math.round((now - tx.startReal) / 1000),
      kwh: Math.round(tx.wh / 10) / 100,
      kw: Math.round(c.last.kw * 10) / 10,
      soc: socOut(c),
    };
    j.series.push(p);
    if (j.series.length > 400) j.series = j.series.filter((_, i) => i % 2 === 0 || i === 400);
    events.emit('point', { connector: c.id, jid: j.id, p });
  }

  function attachLogging(c) {
    c.on('message', ({ message, outbound }) => {
      let m;
      try {
        m = JSON.parse(message);
      } catch {
        return;
      }
      if (!Array.isArray(m) || ![2, 3, 4].includes(m[0])) return;
      // Reader failures may echo the scanned identifier in free-form error fields.
      if (m[0] === 4 && callNames.get(m[1])?.reader)
        m = [m[0], m[1], m[2], 'Reader request failed', {}];
      const frame = JSON.parse(
        maskReaderText(
          JSON.stringify(m, (key, value) => {
            if (/^(password|authorizationKey)$/i.test(key)) return '[redacted]';
            if (value?.key === 'AuthorizationKey') return { ...value, value: '[redacted]' };
            return value;
          }),
        ),
      );
      const [type, id, a, b] = frame;
      if (type === 2) {
        callNames.set(id, { action: a, reader: isReaderFrame(m[3]?.idTag) });
        pushLog({
          dir: outbound ? 'out' : 'in',
          kind: 'CALL',
          action: a,
          text: summarize(a, b),
          frame,
        });
      } else {
        const call = callNames.get(id);
        const action = call?.action ?? '?';
        const body = type === 3 ? a : { code: a, desc: call?.reader ? 'Reader request failed' : b };
        pushLog({
          dir: outbound ? 'out' : 'in',
          kind: type === 3 ? 'RESULT' : 'ERROR',
          action,
          text: JSON.stringify(body).slice(0, 150),
          frame,
        });
        if (callNames.size > 200) callNames.delete(callNames.keys().next().value);
      }
    });
  }

  // ── Gửi bản tin: trực tiếp nếu online, vào hàng đợi nếu offline ──────────
  // buffer=false (Authorize, Boot, Heartbeat): offline thì ném lỗi.
  async function emit(action, payload, { tx = null, buffer = true } = {}) {
    const blocked =
      net.state !== 'online' || (tx && tx.id == null && action !== 'StartTransaction');
    if (blocked) {
      if (!buffer) throw new Error('offline');
      queue.push({ action, payload, tx });
      changed();
      return null;
    }
    // QA-18: DataTransfer (schema 1.6 strict, không có transactionId) → gắn transactionId VÀO data.
    if (tx && action === 'DataTransfer')
      payload.data = JSON.stringify({ ...JSON.parse(payload.data), transactionId: tx.id });
    else if (tx && action !== 'StartTransaction') payload.transactionId = tx.id;
    try {
      return await client.call(action, payload);
    } catch (e) {
      if (e.rpcErrorCode) {
        tl(
          'warn',
          `CSMS từ chối ${action}: ${isReaderFrame(payload.idTag) ? 'lỗi yêu cầu đầu đọc' : e.message}`,
        );
        throw e;
      }
      if (!buffer) throw e;
      queue.push({ action, payload, tx }); // lỗi đường truyền (timeout, socket chết) → giữ lại
      changed();
      return null;
    }
  }

  const setStatus = (c, status, errorCode = 'NoError') => {
    c.readerGeneration++;
    c.status = status;
    c.errorCode = errorCode;
    changed();
    return emit('StatusNotification', {
      connectorId: c.id,
      status,
      errorCode,
      timestamp: simIso(),
    }).catch(() => {});
  };
  const idleStatus = (c) =>
    c.fault
      ? 'Faulted'
      : c.inoperative
        ? 'Unavailable'
        : book.active(c.id)
          ? 'Reserved'
          : c.plugged
            ? 'Preparing'
            : 'Available';

  // Phát bù hàng đợi sau khi nối lại (hoặc khi tx vừa có transactionId).
  async function flushQueue() {
    if (stopped || flushing || net.state !== 'online') return;
    flushing = true;
    try {
      const ordered = queue.filter((q) => q.action !== 'MeterValues');
      const meters = queue.filter((q) => q.action === 'MeterValues');
      const total = queue.length;
      queue.length = 0;
      if (total) tl('net', `phát bù ${total} bản tin buffer (giữ timestamp gốc)`);
      let dropped = 0;
      const send = async (q) => {
        if (q.tx && q.tx.id == null && q.action !== 'StartTransaction') return queue.push(q);
        try {
          const res = await emit(q.action, q.payload, { tx: q.tx });
          if (q.action === 'StartTransaction') onStartResult(q.tx, res, true);
          if (q.action === 'StopTransaction' && res)
            jAdd(q.tx?.journey, 'stopResult', {
              status: res.idTagInfo?.status ?? null,
              replay: true,
            });
        } catch {}
      };
      for (const q of ordered) await send(q);
      meters.forEach((q, i) => {
        // bỏ mẫu theo tỉ lệ replayLoss, rải đều (EXP-01: 8 buffer, 6 phát lại)
        if (Math.floor((i + 1) * opt.replayLoss) > Math.floor(i * opt.replayLoss)) {
          dropped++;
          meters[i] = null;
        }
      });
      for (const q of meters) if (q) await send(q);
      if (dropped)
        tl(
          'warn',
          `mất ${dropped}/${meters.length} MeterValues khi phát lại (im lặng, như EXP-01)`,
        );
    } finally {
      flushing = false;
    }
    if (queue.length && !queue.every((q) => q.tx && q.tx.id == null)) setImmediate(flushQueue);
    changed();
  }

  // ── Kết nối / ngắt / thử lại ──────────────────────────────────────────────
  function buildClient() {
    const c = new RPCClient({
      endpoint: opt.csmsUrl,
      identity: opt.cpId,
      ...(opt.authPassword ? { password: opt.authPassword } : {}),
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
      pingIntervalMs: cfgNum('WebSocketPingInterval') * 1000,
      callTimeoutMs: 15_000,
    });
    attachLogging(c);
    registerHandlers(c, ctx);
    c.on('close', () => {
      if (c !== client || stopped) return;
      if (rebooting) return;
      goOffline('CSMS/ping đóng socket');
    });
    return c;
  }

  async function connectOnce({ boot }) {
    if (Date.now() < net.downUntil) throw new Error('mạng còn đứt');
    net.state = 'connecting';
    changed();
    const c = buildClient();
    client = c;
    try {
      await c.connect();
    } catch (e) {
      client = null;
      net.state = 'offline';
      throw e;
    }
    net.epoch++;
    net.state = 'online';
    net.halfOpen = false;
    tl(
      'net',
      `đã nối lại — epoch ${net.epoch}${boot ? ' (sẽ gửi BootNotification)' : ' (KHÔNG gửi Boot, như EXP-01)'}`,
    );
    if (boot) await bootSequence();
    else {
      scheduleHeartbeat();
      await flushQueue();
    }
    changed();
  }

  async function bootSequence() {
    const res = await emit(
      'BootNotification',
      {
        chargePointVendor: 'Ruihua',
        chargePointModel: spec.model,
        chargePointSerialNumber: opt.cpId,
        firmwareVersion: 'sim-hmi-0.1',
      },
      { buffer: false },
    );
    if (res.status !== 'Accepted') {
      tl('warn', `Boot ${res.status} — thử lại sau ${res.interval}s`);
      setTimeout(
        () => !stopped && bootSequence().catch(() => {}),
        Math.max(1, res.interval) * 1000,
      );
      return;
    }
    net.booted = true;
    CONFIG.get('HeartbeatInterval').value = String(res.interval || 60);
    await emit('StatusNotification', {
      connectorId: 0,
      status: 'Available',
      errorCode: 'NoError',
      timestamp: simIso(),
    });
    if (resetBoot) {
      resetBoot = false;
      for (const c of conns.values()) await setStatus(c, 'Unavailable', 'NoError');
    }
    for (const c of conns.values())
      await setStatus(
        c,
        c.tx ? (c.status === 'SuspendedEV' ? 'SuspendedEV' : 'Charging') : idleStatus(c),
        c.fault ?? 'NoError',
      );
    scheduleHeartbeat();
    await flushQueue();
  }

  function scheduleHeartbeat() {
    clearInterval(hbTimer);
    // close() trong lúc Boot còn chạy dở: không đặt lại hẹn giờ (giữ tiến trình sống mãi).
    if (stopped) return;
    hbTimer = setInterval(
      () => {
        if (net.state === 'online') emit('Heartbeat', {}, { buffer: false }).catch(() => {});
      },
      cfgNum('HeartbeatInterval') * 1000,
    );
  }

  function goOffline(why) {
    if (net.state === 'offline' && retryTimer) return;
    net.state = 'offline';
    net.offlineSince = Date.now();
    const reason = net.cause ?? why;
    net.cause = null;
    if (client) client = null;
    clearInterval(hbTimer);
    // Tuỳ chọn staleMeterStop (STALE_METERSTOP=1): ghi nhớ chỉ số lúc rớt để StopTransaction sau đó
    // mang meterStop CŨ — tái hiện hiện tượng 3 của EXP-01 (xem README).
    for (const c of conns.values())
      if (c.tx && c.tx.staleStop === undefined) c.tx.staleStop = c.tx.meterStart + c.tx.wh;
    tl('net', `mất kết nối (${reason}) — thử lại mỗi ${opt.retryMs / 1000}s`);
    scheduleRetry();
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    net.nextRetryAt = Date.now() + opt.retryMs;
    retryTimer = setTimeout(async () => {
      if (stopped) return;
      try {
        // Skip Boot on reconnect only after CSMS has accepted this station's boot.
        await connectOnce({ boot: !net.booted });
        retryTimer = null;
        net.nextRetryAt = 0;
      } catch (e) {
        tl('net', `thử nối lại thất bại (${e.message})`);
        scheduleRetry();
      }
      changed();
    }, opt.retryMs);
    changed();
  }

  // ── Điện: tick mô phỏng ───────────────────────────────────────────────────
  let lastTick = Date.now();
  const book = new ReservationBook(
    process.env.SIM_STATIONS_FILE &&
      process.env.SIM_STATIONS_FILE + '.' + encodeURIComponent(opt.cpId) + '.reservations',
  );
  // If the HMI process was down the driver may have been unable to enter a PIN.
  for (const row of book.rows) {
    if (!row.outcome) book.finish(row, 'fault', Date.now());
  }
  let reporting = false;
  async function pollBookings() {
    if (reporting) return;
    reporting = true;
    try {
      for (const row of [...book.rows]) {
        const gun = conns.get(row.gun);
        if (!row.outcome && (gun.fault || gun.inoperative || Date.now() >= row.expires)) {
          book.finish(row, gun.fault || gun.inoperative ? 'fault' : 'absent', Date.now());
          await setStatus(gun, idleStatus(gun));
        }
        if (row.outcome && net.state === 'online') {
          const { number, gun, outcome, at, cancelActionId } = row;
          const reply = await client.call('DataTransfer', {
            vendorId: 'vn.powerme.reservation',
            messageId: 'Outcome',
            data: JSON.stringify({
              number,
              gun,
              outcome,
              at,
              ...(cancelActionId ? { cancelActionId } : {}),
            }),
          });
          if (reply.status === 'Accepted') book.acknowledge(number);
        }
      }
    } finally {
      reporting = false;
    }
  }
  // ── Mô hình điện mỗi nhịp (T251) ──────────────────────────────────────────
  let tickErrors = 0;
  /** Tham số chargePower của súng c có xe mẫu (chưa có offeredKw, profileCapKw). */
  function modelArgs(c) {
    const { vehicle, sohPct, batteryTempC } = c.ev;
    const dc = c.kind === 'dc';
    return {
      vehicle,
      soc: c.vehicleSoc,
      sohPct,
      batteryTempC,
      current: c.kind,
      gunMaxA: limits.gunMaxA,
      gunMaxKw: dc ? c.maxKw : Math.min(c.maxKw, spec.ratedKw),
    };
  }
  const modelVoltage = (c, args) =>
    c.kind === 'dc' ? packVoltage(c.ev.vehicle, c.vehicleSoc) : args.gunMaxKw > 7.4 ? 400 : 230;
  /** Xe mẫu từ chối nhận điện: 'full' (đạt SoC mục tiêu), 'refuse' (xe nhận 0 kW, vd. pin 55 °C). */
  function refusal(c) {
    if (c.vehicleSoc >= c.ev.targetSoc) return 'full';
    const { vehicle, sohPct, batteryTempC } = c.ev;
    const kw = vehicleAcceptKw({
      vehicle,
      soc: c.vehicleSoc,
      sohPct,
      batteryTempC,
      current: c.kind,
    });
    return kw > 0 ? null : 'refuse';
  }
  const derateNow = () => chargerDerate(thermal.tempC, limits.derateStartC);

  function powerTick(dtSim) {
    // 1. SuspendedEV / Charging theo việc xe có nhận điện không. Chỉ khi súng đang Charging hoặc
    //    SuspendedEV (startTx gán c.tx trước khi gửi Charging — bỏ điều kiện này sẽ đảo thứ tự).
    for (const c of conns.values()) {
      if (!c.ev || !c.tx || c.tx.stopping || !['Charging', 'SuspendedEV'].includes(c.status))
        continue;
      const why = refusal(c);
      if (why === 'full' && c.ev.onFull === 'stop') {
        stopTx(c, 'Other').catch(() => {});
      } else if (why && c.status === 'Charging') {
        tl(
          'info',
          `Súng ${c.id}: xe ngừng nhận điện (${why === 'full' ? 'đạt SoC mục tiêu' : 'pin ngoài nhiệt độ cho phép'}), phiên vẫn mở`,
        );
        setStatus(c, 'SuspendedEV');
      } else if (!why && c.status === 'SuspendedEV') {
        tl('info', `Súng ${c.id}: xe nhận điện lại`);
        setStatus(c, 'Charging');
      }
    }
    // 2–3. Công suất trụ lúc này (giảm khi nóng), chia một lần cho phiên không ở SuspendedEV.
    const ratedNow = spec.ratedKw * derateNow();
    const charging = [...conns.values()].filter((c) => c.tx && c.status !== 'SuspendedEV');
    const inputs = new Map();
    for (const c of charging) {
      if (c.ev) {
        const args = modelArgs(c);
        args.profileCapKw = profileCapKw(c, modelVoltage(c, args));
        inputs.set(c, { args, demandKw: chargePower(args).kw });
      } else {
        // Xe cũ: AC nhận công suất cố định (không taper).
        const cap = profileCapKw(c);
        const taperF = c.kind === 'dc' ? taper(c.vehicleSoc) : 1;
        inputs.set(c, { cap, taperF, demandKw: Math.min(ratedNow * taperF, c.maxKw, cap) });
      }
    }
    const shares = new Map(
      allocateOffered({
        ratedKw: ratedNow,
        guns: spec.guns,
        sessions: charging.map((c) => ({
          gunId: c.id,
          startedAt: c.tx.startSim,
          demandKw: inputs.get(c).demandKw,
        })),
        strategy: opt.powerSharing,
      }).map((x) => [x.gunId, x]),
    );
    // 4–5. Công suất, năng lượng, SoC từng súng.
    let loadKw = 0;
    for (const c of conns.values()) {
      if (!c.tx) {
        c.last = idleLast();
        continue;
      }
      const tx = c.tx;
      const share = shares.get(c.id);
      let kw = 0;
      let v;
      let offeredKw = 0;
      let limitedBy = null;
      if (c.ev) {
        if (share) {
          const r = chargePower({ ...inputs.get(c).args, offeredKw: share.availableKw });
          ({ kw, v, limitedBy } = r);
          offeredKw = r.powerOfferedKw;
        } else {
          v = modelVoltage(c, modelArgs(c)); // SuspendedEV: 0 kW, trụ không cấp
          limitedBy = 'vehicle';
        }
      } else {
        v =
          c.kind === 'dc'
            ? 350 + c.vehicleSoc * 0.7
            : Math.min(c.maxKw, spec.ratedKw) > 7.4
              ? 400
              : 230;
        if (share) {
          const { cap, taperF, demandKw } = inputs.get(c);
          kw =
            opt.powerSharing === 'first_come'
              ? Math.min(share.availableKw, demandKw)
              : Math.min(share.availableKw * taperF, c.maxKw, cap);
          offeredKw = Math.min(share.availableKw, c.maxKw, cap);
        }
      }
      let dWh = (kw * 1000 * dtSim) / 3600;
      if (c.ev) {
        // Cắt nhịp cuối đúng tại SoC mục tiêu để kWh không vượt khi chạy ×10/×20.
        const capWh = usableKwh(c.ev.vehicle, c.ev.sohPct) * 1000;
        const roomWh = Math.max(0, ((c.ev.targetSoc - c.vehicleSoc) / 100) * capWh);
        if (dWh > 0 && dWh >= roomWh) {
          dWh = roomWh;
          c.vehicleSoc = c.ev.targetSoc;
        } else c.vehicleSoc += (dWh / capWh) * 100;
      } else c.vehicleSoc = Math.min(100, c.vehicleSoc + (dWh / (BATTERY_KWH * 1000)) * 100);
      tx.whF += dWh;
      c.last = {
        kw,
        v,
        a: (kw * 1000) / v,
        offeredKw,
        offeredA: (offeredKw * 1000) / v,
        limitedBy,
      };
      loadKw += kw;
      tx.wh = Math.floor(tx.whF);
      pushPoint(c);
      if (sim.ms - tx.lastSample >= cfgNum('MeterValueSampleInterval') * 1000) {
        tx.lastSample = sim.ms;
        sendMeter(c).catch(() => {});
      }
      if (tx.stopping) continue;
      if (c.ev) {
        if (c.vehicleSoc >= c.ev.targetSoc && c.ev.onFull === 'stop')
          stopTx(c, 'Other').catch(() => {});
      } else if (c.vehicleSoc >= 100) {
        c.vehicleSoc = 100;
        stopTx(c, 'Other').catch(() => {}); // pin đầy: reason "Other" (EVDisconnected dành cho rút súng)
      }
    }
    // 6. Nhiệt độ trụ theo môi trường và tải (chạy cả khi không có phiên để trụ nguội dần); áp nhịp sau.
    thermal.tempC = nextStationTemp({
      tempC: thermal.tempC,
      ambientC: opt.ambientC,
      loadKw,
      ratedKw: spec.ratedKw,
      riseC: limits.fullLoadRiseC,
      tauMin: limits.thermalTauMin,
      dtSec: Math.max(0, dtSim),
    });
  }

  const ticker = setInterval(() => {
    void pollBookings().catch(() => {});
    const nowReal = Date.now();
    const dtSim = ((nowReal - lastTick) / 1000) * opt.speed;
    lastTick = nowReal;
    sim.ms += dtSim * 1000;
    for (const c of conns.values()) {
      if (c.remoteWait && nowReal > c.remoteWait.until) {
        c.remoteWait = null;
        tl('info', `RemoteStart súng ${c.id} hết hạn 120 s — chưa cắm súng`);
        jStep(c, 'remoteExpired', { sec: cfgNum('ConnectionTimeOut') }, { close: true });
      }
    }
    // Nhịp 250 ms không bao giờ được ném lỗi: lỗi mô hình → nhịp này 0 kW, đếm vào tickErrors.
    try {
      powerTick(dtSim);
    } catch (e) {
      if (++tickErrors === 1) tl('warn', `lỗi mô hình công suất (${e.message}) — nhịp này 0 kW`);
      for (const c of conns.values())
        if (c.tx) c.last = { ...c.last, kw: 0, a: 0, offeredKw: 0, offeredA: 0 };
    }
    changed();
  }, 250);

  function sendMeter(c) {
    const tx = c.tx;
    const reg = tx.meterStart + tx.wh;
    const L = c.last;
    const enabled = new Set(CONFIG.get('MeterValuesSampledData').value.split(','));
    const energy = { value: String(reg), measurand: 'Energy.Active.Import.Register', unit: 'Wh' };
    const samples = [
      energy,
      // Trụ AC không biết SoC của xe (reports_soc = false ở CSMS).
      ...(c.reportsSoc
        ? [{ value: String(Math.round(c.vehicleSoc)), measurand: 'SoC', unit: 'Percent' }]
        : []),
      { value: String(Math.round(L.kw * 1000)), measurand: 'Power.Active.Import', unit: 'W' },
      { value: L.v.toFixed(1), measurand: 'Voltage', unit: 'V' },
      { value: L.a.toFixed(1), measurand: 'Current.Import', unit: 'A' },
      // T251 / BR-P76: công suất trụ cho phép (không tính xe) và nhiệt độ TRỤ (một mẫu mỗi bản tin).
      { value: String(Math.round(L.offeredKw * 1000)), measurand: 'Power.Offered', unit: 'W' },
      { value: L.offeredA.toFixed(1), measurand: 'Current.Offered', unit: 'A' },
      {
        value: thermal.tempC.toFixed(1),
        measurand: 'Temperature',
        unit: 'Celsius',
        location: 'Body',
      },
    ].filter((x) => enabled.has(x.measurand));
    // AC không có SoC. Giữ chỉ số công tơ khi cấu hình không còn mẫu nào súng này hỗ trợ.
    if (!samples.length) samples.push(energy);
    return emit(
      'MeterValues',
      { connectorId: c.id, meterValue: [{ timestamp: simIso(), sampledValue: samples }] },
      { tx },
    ).catch(() => {});
  }

  // ── Phiên sạc ─────────────────────────────────────────────────────────────
  function onStartResult(tx, res, replay = false) {
    if (!res) return;
    tx.id = res.transactionId;
    jAdd(tx.journey, 'startResult', {
      txId: res.transactionId,
      status: res.idTagInfo?.status ?? null,
      replay,
    });
    if (res.idTagInfo?.status !== 'Accepted') {
      tl(
        'warn',
        `CSMS trả StartTransaction ${res.idTagInfo?.status} — trụ dừng phiên (DeAuthorized)`,
      );
      const c = [...conns.values()].find((x) => x.tx === tx);
      if (c) stopTx(c, 'DeAuthorized').catch(() => {});
    }
  }

  /**
   * QA-18: trụ DC báo thông số pin xe (DIN 70121 / ISO 15118-2 ở trụ thật) cho CSMS ngay sau khi phiên
   * bắt đầu. Offline / chưa có transactionId → nằm trong hàng đợi như MeterValues. CSMS từ chối hay
   * không hỗ trợ (CSMS khác) → bỏ qua, không ảnh hưởng phiên.
   */
  function sendEvInfo(c, tx) {
    if (!opt.evInfo || c.kind !== 'dc' || !c.reportsSoc || c.vehicleSoc == null) return;
    // T251: xe mẫu → thông số tính từ mẫu (vehicle-profiles.json); xe cũ → opt.ev / DEFAULT_EV.
    const data = evChargingNeeds(c.id, c.vehicleSoc, simIso(), c.ev ? evParams(c.ev) : opt.ev);
    emit(
      'DataTransfer',
      { vendorId: EV_INFO_VENDOR, messageId: EV_INFO_MESSAGE, data: JSON.stringify(data) },
      { tx },
    )
      .then((res) => {
        if (res) tl('info', `thông số pin xe → CSMS: ${res.status}`);
      })
      .catch(() => {});
  }

  async function startTx(c, idTag, source) {
    // RemoteStart may have been scheduled before another caller claimed this connector.
    if (c.tx || book.active(c.id) || (Date.now() < c.claimUntil && source !== 'remote'))
      return false;
    c.readerGeneration++;
    const tx = {
      id: null,
      idTag,
      source,
      meterStart: c.register,
      whF: 0,
      wh: 0,
      startSim: sim.ms,
      startReal: Date.now(),
      lastSample: sim.ms,
      stopping: false,
      limitHit: false,
    };
    c.tx = tx;
    c.remoteWait = null;
    tx.journey = openJourney(c);
    const online = net.state === 'online';
    jAdd(tx.journey, 'startSent', {
      idTag,
      source,
      reader: source === 'rfid' && isReaderFrame(idTag), // phiên từ đầu đọc RFID USB (T146)
      meterStart: tx.meterStart,
      queued: !online,
    });
    pushPoint(c, true);
    changed();
    const res = await emit(
      'StartTransaction',
      { connectorId: c.id, idTag, meterStart: tx.meterStart, timestamp: simIso() },
      { tx },
    );
    if (!res && online) jAdd(tx.journey, 'queued', { action: 'StartTransaction' });
    onStartResult(tx, res);
    sendEvInfo(c, tx);
    await setStatus(c, 'Charging');
    jAdd(tx.journey, 'charging');
    if (res) flushQueue();
    return c.tx === tx && res?.idTagInfo?.status === 'Accepted' && tx.id != null;
  }

  async function stopTx(c, reason) {
    const tx = c.tx;
    if (!tx || tx.stopping) return;
    tx.stopping = true;
    const actualStop = tx.meterStart + tx.wh;
    const meterStop = opt.staleMeterStop && tx.staleStop !== undefined ? tx.staleStop : actualStop;
    if (meterStop !== actualStop)
      tl(
        'warn',
        `STALE_METERSTOP: gửi meterStop cũ ${meterStop} Wh (chỉ số thật ${actualStop} Wh)`,
      );
    const ts = simIso();
    pushPoint(c, true);
    c.register = actualStop;
    c.tx = null;
    profiles.tx.delete(c.id); // TxProfile hết hiệu lực khi phiên kết thúc (OCPP 1.6 §3.13.2)
    c.last = idleLast();
    // QA-09: giữ cả thời lượng phiên vừa xong (trước đây HMI về 00:00 trong khi kWh còn).
    tx.final = {
      wh: tx.wh,
      elapsed: Math.floor((sim.ms - tx.startSim) / 1000),
    };
    c.lastSession = { ...tx.final, reason, idTag: tx.idTag };
    const j = tx.journey;
    if (j) {
      j.summary = {
        txId: tx.id,
        idTag: isReaderFrame(tx.idTag) ? READER_MASK : tx.idTag,
        meterStart: tx.meterStart,
        meterStop,
        wh: tx.wh,
        kwh: Math.round(tx.wh / 10) / 100,
        reason,
        simSec: Math.round((sim.ms - tx.startSim) / 1000),
        realSec: Math.round((Date.now() - tx.startReal) / 1000),
      };
      const online = net.state === 'online' && tx.id != null;
      jAdd(j, 'stopSent', { reason, meterStart: tx.meterStart, meterStop, queued: !online });
      j.closed = true;
    }
    changed();
    await setStatus(c, 'Finishing');
    const res = await emit(
      'StopTransaction',
      { idTag: tx.idTag, meterStop, timestamp: ts, reason },
      { tx },
    ).catch(() => null);
    if (res) jAdd(j, 'stopResult', { status: res.idTagInfo?.status ?? null });
    if (c.pendingAvail) applyAvailability(c, c.pendingAvail);
  }

  function applyAvailability(c, type) {
    c.pendingAvail = null;
    c.inoperative = type === 'Inoperative';
    if (!c.tx && c.status !== 'Finishing') setStatus(c, idleStatus(c), c.fault ?? 'NoError');
    else if (c.status === 'Finishing' && c.inoperative) setStatus(c, 'Unavailable');
  }

  const netActions = {
    async checkIn(a) {
      const gun = conns.get(Number(a.connector));
      if (!gun || !book.checkIn(gun.id, String(a.pin), Date.now()))
        return fail('Mã không hợp lệ hoặc đã hết hạn');
      gun.claimUntil = Date.now() + 180000;
      await setStatus(gun, idleStatus(gun));
      void pollBookings().catch(() => {});
      return done('Đã nhận chỗ');
    },
    async drop(a) {
      const sec = Number(a.seconds);
      if (!(sec >= 1 && sec <= 180)) return fail('Số giây phải trong 1–180');
      if (net.state !== 'online') return fail('Trụ đang offline');
      net.downUntil = Date.now() + sec * 1000;
      net.cause = `đã cắt mạng ${sec} s`;
      client.close({ force: true }).catch(() => {}); // 'close' → goOffline
      return done(`Rớt mạng ${sec} s`);
    },
    // Half-open: ngừng đọc/ghi socket nhưng KHÔNG đóng. Trụ chỉ phát hiện nhờ ping timeout.
    async halfopen(a) {
      const sec = Number(a.seconds);
      if (!(sec >= 1 && sec <= 180)) return fail('Số giây phải trong 1–180');
      if (net.state !== 'online') return fail('Trụ đang offline');
      const sock = client._ws._socket;
      sock.pause();
      sock.write = () => true;
      net.halfOpen = true;
      net.downUntil = Date.now() + sec * 1000;
      tl('net', 'half-open: socket im lặng, trụ CHƯA biết — chờ ping timeout');
      return done('Half-open');
    },
    async reboot(a = {}) {
      if (rebooting) return fail('Đang khởi động lại');
      rebooting = true;
      tl('info', 'Khởi động lại trụ');
      for (const c of conns.values()) if (c.tx) await stopTx(c, a.reason ?? 'Reboot');
      net.booted = false;
      clearInterval(hbTimer);
      clearTimeout(retryTimer);
      retryTimer = null;
      const old = client;
      client = null;
      net.state = 'offline';
      changed();
      if (old) await old.close({ force: true }).catch(() => {});
      await sleep(opt.rebootMs);
      // WF-04 1/E: Reset từ CSMS chữa được lỗi tạm thời; lỗi phần cứng còn nguyên sau khởi động lại.
      const byCsms = a.reason === 'HardReset' || a.reason === 'SoftReset';
      if (byCsms)
        for (const c of conns.values())
          if (c.fault && c.faultClearsOnReset) {
            tl(
              'info',
              `Súng ${String.fromCharCode(64 + c.id)}: lỗi ${c.fault} hết sau khởi động lại`,
            );
            c.fault = null;
            c.faultClearsOnReset = false;
          }
      resetBoot = byCsms;
      rebooting = false;
      net.downUntil = 0;
      await connectOnce({ boot: true }).catch((e) => {
        tl('net', `nối lại sau reboot thất bại (${e.message})`);
        goOffline('reboot');
      });
      return done('Đã khởi động lại');
    },
  };

  const ctx = {
    book,
    conns,
    opt,
    net,
    CONFIG,
    cfgNum,
    offlineAccepts,
    profiles,
    emit,
    setStatus,
    idleStatus,
    startTx,
    stopTx,
    tl,
    changed,
    sendMeter,
    bootSequence,
    applyAvailability,
    scheduleHeartbeat,
    jStep,
    reboot: (a) => netActions.reboot(a),
    syncClock() {
      sim.ms = Date.now();
      changed();
    },
  };
  const actions = { ...makeHmiActions(ctx), ...netActions };

  // ── Snapshot cho HMI ──────────────────────────────────────────────────────
  function connSnap(c) {
    const tx = c.tx;
    const wh = tx ? tx.wh : (c.lastSession?.wh ?? 0);
    const elapsed = tx ? Math.floor((sim.ms - tx.startSim) / 1000) : (c.lastSession?.elapsed ?? 0);
    let limitHit = false;
    if (tx) {
      const { type, value } = c.mode;
      limitHit =
        (type === 'time' && elapsed >= value * 60) || (type === 'kwh' && tx.wh >= value * 1000);
    }
    return {
      type: c.type,
      kind: c.kind,
      reportsSoc: c.reportsSoc,
      id: c.id,
      label: String.fromCharCode(64 + c.id),
      status: c.status,
      errorCode: c.errorCode,
      faultClearsOnReset: !!c.fault && c.faultClearsOnReset,
      plugged: c.plugged,
      soc: socOut(c),
      voltage: Math.round(c.last.v),
      current: Math.round(c.last.a * 10) / 10,
      kw: Math.round(c.last.kw * 10) / 10,
      // T251: công suất trụ cho phép (Power.Offered) và giới hạn đang chặn (null với xe cũ).
      offeredKw: round1(c.last.offeredKw),
      limitedBy: c.last.limitedBy,
      vehicle: c.ev
        ? {
            id: c.ev.vehicle.id,
            name: `${c.ev.vehicle.brand} ${c.ev.vehicle.modelName}`,
            sohPct: c.ev.sohPct,
            batteryTempC: c.ev.batteryTempC,
            targetSoc: c.ev.targetSoc,
            onFull: c.ev.onFull,
          }
        : null,
      wh,
      kwh: Math.round(wh / 10) / 100,
      maxKw: Number.isFinite(c.maxKw) ? c.maxKw : null,
      elapsed,
      mode: c.mode,
      limitHit,
      txId: tx?.id ?? null,
      txActive: !!tx,
      idTag: isReaderFrame(tx?.idTag) ? READER_MASK : (tx?.idTag ?? null),
      readerPending: c.readerPending,
      source: tx?.source ?? null,
      remoteWaitSec: c.remoteWait
        ? Math.max(0, Math.round((c.remoteWait.until - Date.now()) / 1000))
        : null,
      pendingAvail: c.pendingAvail,
      inoperative: c.inoperative,
      lastReason: c.lastSession?.reason ?? null,
      realElapsed: tx ? Math.floor((Date.now() - tx.startReal) / 1000) : 0,
      journeys: c.journeys.map((j) => ({
        id: j.id,
        openedAt: j.openedAt,
        closed: j.closed,
        steps: j.steps,
        summary: j.summary ?? null,
      })),
    };
  }
  function snapshot() {
    const counts = {};
    for (const q of queue) counts[q.action] = (counts[q.action] ?? 0) + 1;
    return {
      cpId: opt.cpId,
      csmsUrl: opt.csmsUrl,
      spec: {
        kind: spec.kind,
        ratedKw: spec.ratedKw,
        model: spec.model,
        series: spec.series ?? 'D1', // QA-17: hình trụ vẽ theo dòng máy
        reportsSoc: spec.reportsSoc,
        guns: spec.guns.length,
      },
      speed: opt.speed,
      // T251: cách chia công suất, nhiệt độ môi trường / trụ, mốc giảm công suất và mức trụ còn cấp được.
      powerSharing: opt.powerSharing,
      ambientC: opt.ambientC,
      stationTempC: round1(thermal.tempC),
      derateStartC: limits.derateStartC,
      deratedKw: round1(spec.ratedKw * derateNow()),
      tickErrors,
      vehicles: VEHICLE_LIST,
      simTime: simIso(),
      // Đồng hồ trụ (mô phỏng) đi trước giờ thật bao nhiêu giây — tăng dần khi chạy ×10/×20.
      clockAheadSec: Math.round((sim.ms - Date.now()) / 1000),
      net: {
        state: net.state,
        epoch: net.epoch,
        halfOpen: net.halfOpen,
        booted: net.booted,
        downRemainingSec: Math.max(0, Math.ceil((net.downUntil - Date.now()) / 1000)),
        nextRetrySec: net.nextRetryAt
          ? Math.max(0, Math.ceil((net.nextRetryAt - Date.now()) / 1000))
          : null,
        retrySec: opt.retryMs / 1000,
        offlineSec:
          net.state === 'offline' ? Math.floor((Date.now() - net.offlineSince) / 1000) : 0,
      },
      queue: { total: queue.length, byAction: counts },
      connectors: [...conns.values()].map(connSnap),
      timeline: timeline.slice(-14),
      statuses: OCPP_STATUSES,
      errorCodes: ERROR_CODES,
      clearsOnReset: [...CLEARS_ON_RESET],
      cards: CARDS,
    };
  }

  return {
    events,
    snapshot,
    logHistory: () => log.slice(),
    // Chuỗi điểm biểu đồ của mọi hành trình còn giữ: { <jid>: [{ s, r, kwh, kw, soc }] }
    series() {
      const out = {};
      for (const c of conns.values()) for (const j of c.journeys) out[j.id] = j.series;
      return out;
    },
    async act(name, args) {
      const fn = actions[name];
      if (!fn) return fail(`Hành động không có: ${name}`);
      try {
        return await fn(args ?? {});
      } catch (e) {
        return fail(e.message);
      }
    },
    async start() {
      net.offlineSince = Date.now();
      try {
        await connectOnce({ boot: true });
      } catch (e) {
        tl('net', `chưa nối được CSMS (${e.message})`);
        goOffline('khởi động');
      }
    },
    /**
     * QA-16: lần nối ĐẦU của trụ "chờ kích hoạt" — như start() nhưng trả kết quả cho người bấm.
     * CSMS từ chối lúc bắt tay (HTTP 4xx, vd. 401 sai mật khẩu) → { ok:false, rejected:true, status }
     * và KHÔNG tự thử lại (người gọi đưa trụ về chờ kích hoạt). Lỗi mạng (CSMS không tới được) →
     * vào vòng thử lại như start() và trả { ok:false, rejected:false }.
     */
    async activate() {
      net.offlineSince = Date.now();
      try {
        await connectOnce({ boot: true });
        return { ok: true };
      } catch (e) {
        // Đã nối rồi mới lỗi (vd. Boot) → vẫn là đã kích hoạt; phần còn lại do vòng thường lo.
        if (net.state === 'online') return { ok: true };
        const status = typeof e?.code === 'number' ? e.code : null;
        if (status !== null && status >= 400 && status < 500) {
          tl('net', `CSMS từ chối kết nối (HTTP ${status})`);
          changed();
          return { ok: false, rejected: true, status };
        }
        tl('net', `chưa nối được CSMS (${e.message})`);
        goOffline('kích hoạt');
        return { ok: false, rejected: false, message: e.message };
      }
    },
    async close() {
      stopped = true;
      clearInterval(ticker);
      clearInterval(hbTimer);
      clearTimeout(retryTimer);
      if (client) await client.close({ force: true }).catch(() => {});
    },
  };
}
