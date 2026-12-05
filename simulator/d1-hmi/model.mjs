// model.mjs — hằng số và hàm thuần của trụ D1 (không có trạng thái, không I/O).
//
// LÀM GÌ: danh sách 9 trạng thái connector OCPP 1.6 (STM-2, docs/XAC-NHAN-STATE-MACHINE-T13.md),
//   errorCode cho phép "gây lỗi", thẻ mẫu GIẢ, thông số điện, đường công suất theo SoC và hàm
//   rút gọn payload cho nhật ký OCPP trên HMI.
// VÌ SAO TÁCH: station.mjs giữ trạng thái + mạng; file này đọc một lượt là hiểu số liệu.
// GIẢ ĐỊNH: pin 75 kWh; đường công suất giữ 100 % tới SoC 80 % rồi giảm tuyến tính còn 5 % ở
//   100 % (hình dạng thường gặp của sạc DC, KHÔNG phải số đo của Ruihua).

export const OCPP_STATUSES = [
  'Available',
  'Preparing',
  'Charging',
  'SuspendedEVSE',
  'SuspendedEV',
  'Finishing',
  'Reserved',
  'Unavailable',
  'Faulted',
];
export const ERROR_CODES = [
  'ConnectorLockFailure',
  'EVCommunicationError',
  'GroundFailure',
  'HighTemperature',
  'InternalError',
  'OverCurrentFailure',
  'OverVoltage',
  'PowerMeterFailure',
  'PowerSwitchFailure',
  'UnderVoltage',
];
/**
 * WF-04 1/E: lỗi tạm thời (phần mềm, giao tiếp, đồng hồ đo) hết sau một lần Reset, nên CSMS thấy súng
 * về Available (STM-6 t5). Lỗi phần cứng / lưới điện (chạm đất, quá nhiệt, khoá súng, quá dòng/áp…) vẫn
 * còn sau khởi động lại: trụ báo Faulted lại (t6). Mặc định theo mã, HMI ghi đè được từng lần gây lỗi.
 */
export const CLEARS_ON_RESET = new Set([
  'InternalError',
  'EVCommunicationError',
  'PowerMeterFailure',
]);
// Thẻ mẫu GIẢ. "valid"/"valid2" phải được seed ở CSMS thì mới Accepted; "unknown" thì không.
// "valid2" (thẻ online của tài xế mẫu 2) thay thẻ ví DEMO-WALLET-0001 đã bỏ ở T110.
export const CARDS = {
  valid: 'DEMO-CARD-0001',
  valid2: 'DEMO-CARD-0002',
  unknown: 'DEMO-UNKNOWN-999',
};
export const FREE_VEND_TAG = 'HMI-FREEVEND';
export const BATTERY_KWH = 75;

/**
 * QA-18 — thông số pin xe mà trụ DC CCS2 thật nhận qua DIN 70121 / ISO 15118-2 (DC_EVChargeParameter,
 * DC_EVStatus). OCPP 1.6J không có chỗ cho chúng (chỉ có measurand SoC), nên trụ gửi lên CSMS bằng
 * DataTransfer riêng của PowerMe, payload chép theo NotifyEVChargingNeeds / DCChargingParameters của
 * OCPP 2.0.1 (ADR-0022). Xe mô phỏng: pin 75 kWh (= BATTERY_KWH), kiến trúc ~400 V (điện áp pin của
 * simulator chạy 350–420 V theo SoC), nhận DC tối đa 450 V / 300 A / 150 kW.
 */
export const EV_INFO_VENDOR = 'vn.powerme.evinfo';
export const EV_INFO_MESSAGE = 'NotifyEVChargingNeeds';
export const DEFAULT_EV = {
  evMaxVoltage: 450,
  evMaxCurrent: 300,
  evMaxPower: 150_000,
  evEnergyCapacity: BATTERY_KWH * 1000,
  fullSoC: 100,
  bulkSoC: 80,
};

/** Chuỗi `data` của DataTransfer (OCPP 1.6: data là chuỗi tự do) — JSON, transactionId gắn lúc gửi. */
export function evChargingNeeds(connectorId, soc, timestamp, ev = DEFAULT_EV) {
  const s = Math.round(soc);
  return {
    connectorId,
    timestamp,
    chargingNeeds: {
      requestedEnergyTransfer: 'DC',
      dcChargingParameters: {
        ...ev,
        stateOfCharge: s,
        energyAmount: Math.max(0, Math.round(((ev.fullSoC - s) / 100) * ev.evEnergyCapacity)),
      },
    },
  };
}
export const STATION_KW = 120;

/**
 * QA-11 — cấu hình phần cứng của một trụ, khớp `charge_points` / `connectors` ở CSMS (seed-app.sql):
 *   "dc120:120/60" = trụ DC 120 kW, súng 1 tối đa 120 kW, súng 2 tối đa 60 kW
 *   "ac22:22"      = trụ AC 22 kW, một súng 22 kW
 * Trống → trụ D1 gốc: DC 120 kW, hai súng chia đều, không trần riêng (hành vi trước QA-11).
 * Trụ AC không biết SoC của xe nên KHÔNG gửi measurand SoC (charge_points.reports_soc = false).
 */
// Simulator input contract mirrors the backend connector policy (1–8 physical guns).
export const MAX_CONNECTORS_PER_CP = 8;

function objectSpec(raw) {
  const fail = () => {
    throw new Error('cấu hình trụ không hợp lệ');
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  if (
    !['ac', 'dc'].includes(raw.kind) ||
    !Number.isFinite(raw.ratedKw) ||
    raw.ratedKw <= 0 ||
    raw.ratedKw > 9999 ||
    !Array.isArray(raw.guns) ||
    raw.guns.length < 1 ||
    raw.guns.length > MAX_CONNECTORS_PER_CP
  )
    return fail();
  const seen = new Set();
  const guns = raw.guns.map((g) => {
    if (
      !g ||
      typeof g !== 'object' ||
      Array.isArray(g) ||
      !Number.isInteger(g.id) ||
      g.id < 1 ||
      g.id > MAX_CONNECTORS_PER_CP ||
      seen.has(g.id) ||
      !(g.maxKw > 0) ||
      (g.maxKw !== Infinity && (!Number.isFinite(g.maxKw) || g.maxKw > 9999))
    )
      return fail();
    seen.add(g.id);
    if (g.type !== undefined && !['ccs2', 'gbt', 'chademo', 'type2'].includes(g.type))
      return fail();
    const kind = g.type ? (g.type === 'type2' ? 'ac' : 'dc') : (g.kind ?? raw.kind);
    if (
      !['ac', 'dc'].includes(kind) ||
      (g.kind !== undefined && g.kind !== kind) ||
      (g.reportsSoc !== undefined && typeof g.reportsSoc !== 'boolean')
    )
      return fail();
    return {
      id: g.id,
      maxKw: g.maxKw,
      ...(g.type ? { type: g.type } : {}),
      kind,
      reportsSoc: kind === 'dc' && g.reportsSoc !== false,
    };
  });
  return {
    kind: raw.kind,
    ratedKw: raw.ratedKw,
    model: `${raw.kind.toUpperCase()}-${raw.ratedKw}`,
    series: 'D1',
    reportsSoc: guns.some((g) => g.reportsSoc),
    guns,
  };
}

export function parseSpec(raw) {
  if (raw && typeof raw === 'object') {
    const spec = objectSpec(raw);
    return withModel(spec, raw.model, raw.series);
  }
  if (typeof raw === 'string' && raw.trim().startsWith('{')) return parseSpec(JSON.parse(raw));
  const text = String(raw ?? '').trim();
  if (!text)
    return {
      kind: 'dc',
      ratedKw: STATION_KW,
      model: 'D1-120',
      series: 'D1',
      reportsSoc: true,
      guns: [
        { id: 1, maxKw: Infinity },
        { id: 2, maxKw: Infinity },
      ],
    };
  const m =
    /^(ac|dc)(\d{1,4}(?:\.\d{1,2})?):(\d{1,4}(?:\.\d{1,2})?(?:\/\d{1,4}(?:\.\d{1,2})?){0,7})$/i.exec(
      text,
    );
  if (!m) throw new Error(`cấu hình trụ không hợp lệ: "${text}" (vd. dc120:120/60, ac22:22)`);
  const kind = m[1].toLowerCase();
  const ratedKw = Number(m[2]);
  const guns = m[3].split('/').map((v, i) => ({ id: i + 1, maxKw: Number(v) }));
  if (!(ratedKw > 0) || guns.some((g) => !(g.maxKw > 0)))
    throw new Error(`công suất phải > 0: "${text}"`);
  return {
    kind,
    ratedKw,
    model: `${kind.toUpperCase()}-${m[2]}`,
    series: 'D1',
    reportsSoc: kind === 'dc',
    guns,
  };
}

/**
 * QA-17 — hai dòng máy Ruihua trong danh mục CSMS (`charge_point_models.series`). Simulator vẽ hình
 * theo dòng máy; trụ không thuộc danh mục (model tự do, AC) vẽ như D1.
 */
export const SERIES = ['D1', 'YJ-EU'];
const MODEL_RE = /^[A-Za-z0-9._-]{2,20}$/;

/**
 * Gắn model (chuỗi gửi trong BootNotification.chargePointModel, vd. RHDC120K-YJ-EU) và dòng máy vào
 * spec. Thiếu → giữ model tính từ spec và dòng D1. Sai dạng → ném lỗi (thông điệp tiếng Việt).
 */
export function withModel(spec, model, series) {
  if (model !== undefined && model !== null && !(typeof model === 'string' && MODEL_RE.test(model)))
    throw new Error('mã model không hợp lệ (2–20 ký tự chữ, số, . _ -)');
  if (series !== undefined && series !== null && !SERIES.includes(series))
    throw new Error(`dòng máy phải là một trong ${SERIES.join(', ')}`);
  return { ...spec, ...(model ? { model } : {}), series: series ?? 'D1' };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const taper = (soc) => (soc <= 80 ? 1 : Math.max(0.05, 1 - ((soc - 80) / 20) * 0.95));

export function summarize(action, p) {
  if (!p) return '';
  if (action === 'MeterValues') {
    const sv = Object.fromEntries(
      (p.meterValue?.[0]?.sampledValue ?? []).map((s) => [s.measurand, s.value]),
    );
    return `c${p.connectorId} tx=${p.transactionId} E=${sv['Energy.Active.Import.Register']}Wh SoC=${sv.SoC}% P=${sv['Power.Active.Import']}W`;
  }
  const s = JSON.stringify(p);
  return s.length > 150 ? s.slice(0, 147) + '...' : s;
}
