import type { Db } from '../db/db.module.js';
import { requireSite, type Principal } from '../users/roles-guard.js';
import { AuthError } from '../users/auth.js';

/**
 * Chuỗi điểm cho biểu đồ điện năng / công suất của MỘT phiên, cho Dashboard (Admin và Operator).
 *
 * Vì sao không dùng `meter_values` nhúng trong chi tiết phiên: mảng đó tối đa 100 dòng mới nhất, tính
 * chung mọi measurand, nên phiên dài (hoặc trụ gửi 8 measurand mỗi 10 s) chỉ còn vài phút cuối. Ở đây
 * đọc trọn phiên, đổi về kWh / kW, rồi lấy mẫu thưa cách đều nếu quá nhiều điểm (`*_total` là số thật).
 */
const ENERGY = 'Energy.Active.Import.Register';
const POWER = 'Power.Active.Import';
/** Điểm tối đa mỗi đường: đủ mịn cho biểu đồ rộng hết trang. */
export const MAX_POINTS = 500;

type Scope = { principal: Principal } | { admin: true };

export interface MeterRow {
  cp_timestamp: Date;
  measurand: string;
  value: string | number;
  unit: string | null;
  replayed: boolean;
}

/** Tối đa `max` phần tử cách đều nhau, luôn giữ phần tử đầu và cuối. */
export function thin<T>(rows: readonly T[], max = MAX_POINTS): T[] {
  if (rows.length <= max) return [...rows];
  const step = (rows.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => rows[Math.round(i * step)]!);
}

const isKilo = (unit: string | null) => unit === 'kWh' || unit === 'kW';
/** OCPP: thiếu `unit` là Wh / W. */
const toBase = (r: MeterRow) => Number(r.value) * (isKilo(r.unit) ? 1000 : 1);

/** `rows` theo thứ tự đồng hồ trụ; `startWh` = công tơ lúc bắt đầu phiên. */
export function buildEnergySeries(rows: readonly MeterRow[], startWh: number) {
  const energy = rows.filter((r) => r.measurand === ENERGY);
  const power = rows.filter((r) => r.measurand === POWER);
  return {
    energy: thin(energy).map((r) => ({
      at: r.cp_timestamp,
      kwh: Math.max(0, toBase(r) - startWh) / 1000,
    })),
    energy_total: energy.length,
    power: thin(power).map((r) => ({ at: r.cp_timestamp, kw: toBase(r) / 1000 })),
    power_total: power.length,
    replayed_total: rows.filter((r) => r.replayed).length,
  };
}

/** Phiên ngoài trạm đang chọn (`X-Site-Id`, T245) hoặc không có → 404, không phân biệt. */
export async function sessionEnergySeries(db: Db, id: string, scope: Scope) {
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n)
    throw new AuthError(400, 'invalid_input');
  const params: unknown[] = [id];
  let owner = 'TRUE';
  if ('principal' in scope) {
    // T245: chưa được gán khu vực → 403 `no_region_assigned` (BR-P63), không phải 404.
    params.push(scope.principal.operatorId, requireSite(scope.principal));
    owner = 'st.operator_id=$2 AND st.id=$3';
  }
  const session = await db.$client.query<{ meter_start_wh: string | number }>(
    `SELECT s.meter_start_wh FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
     LEFT JOIN sites st ON st.id=cp.site_id WHERE s.id=$1 AND ${owner}`,
    params,
  );
  if (!session.rows[0]) throw new AuthError(404, 'not_found');
  // Mẫu theo pha (L1/L2/L3) không phải tổng của trụ nên bỏ.
  const { rows } = await db.$client.query<MeterRow>(
    `SELECT cp_timestamp,measurand,value,unit,replayed FROM meter_values
     WHERE session_id=$1 AND measurand = ANY($2::text[]) AND coalesce(phase,'')=''
     ORDER BY cp_timestamp,id`,
    [id, [ENERGY, POWER]],
  );
  return buildEnergySeries(rows, Number(session.rows[0].meter_start_wh));
}
