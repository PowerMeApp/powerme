/**
 * T221 — phân rã tiền phiên theo khung giờ cho statement tài xế, chi tiết phiên admin và operator.
 *
 * Đọc dữ liệu đã chốt lúc quyết toán (`session_tariff_segments`, `charging_statements`), KHÔNG tính
 * lại giá. Định nghĩa (chốt T221):
 *   segments[].amount_vnd = round_half_up(exact_amount_milli_vnd / 1000)  — làm tròn riêng từng dòng
 *   gross_vnd             = grossOf(exact đã lưu)                          — làm tròn một lần (BR-P45)
 *   rounding_vnd          = gross_vnd − Σ segments[].amount_vnd            — có thể âm, |·| ≤ số dòng
 *   credit_capped_vnd     = gross_vnd − charging_statements.amount_vnd     — 0 khi đủ credit
 * Bất biến: Σ segments[].amount_vnd + rounding_vnd − credit_capped_vnd = số đã trừ.
 * `session_tariff_segments.amount_vnd` (đã phân bổ theo tổng luỹ kế) chỉ dùng cho dòng cũ chưa có
 * `exact_amount_milli_vnd`.
 */
import type { PoolClient } from 'pg';
import { grossOf } from './pricing-core.js';

type Queryable = Pick<PoolClient, 'query'>;

/** Số điểm tối đa của `meter_values` trong statement (chỉ để vẽ biểu đồ). */
export const STATEMENT_METER_POINTS_MAX = 200;

/** Câu cho tài xế khi cả phiên tính theo một khung giá vì đồng hồ trụ không tin được (T134). */
export const CSMS_CLOCK_PRICING_NOTE =
  'Đồng hồ của trụ sạc không chính xác nên cả phiên được tính theo một khung giá, lấy theo giờ hệ thống lúc bắt đầu sạc.';

export interface SessionTariffSegmentLine {
  label: string;
  from: Date;
  to: Date;
  energy_wh: number;
  price_per_kwh_vnd: number;
  amount_vnd: number;
}

export interface SessionBreakdown {
  segments: SessionTariffSegmentLine[];
  gross_vnd: number;
  rounding_vnd: number;
  credit_capped_vnd: number;
  /** charging_statements.amount_vnd — số đã trừ. */
  charged_vnd: number;
}

/** Bốn trường dùng chung cho admin / operator; phiên chưa quyết toán → `[]` và null. */
export function breakdownFields(b: SessionBreakdown | null) {
  return {
    segments: b?.segments ?? [],
    gross_vnd: b?.gross_vnd ?? null,
    rounding_vnd: b?.rounding_vnd ?? null,
    credit_capped_vnd: b?.credit_capped_vnd ?? null,
  };
}

/** null = phiên chưa có bảng kê (chưa quyết toán). */
export async function loadSessionBreakdown(
  c: Queryable,
  sessionId: number,
): Promise<SessionBreakdown | null> {
  const statement = (
    await c.query<{ amount_vnd: string }>(
      'SELECT amount_vnd FROM charging_statements WHERE session_id=$1',
      [sessionId],
    )
  ).rows[0];
  if (!statement) return null;
  const { rows } = await c.query<{
    band: string;
    segment_start: Date;
    segment_end: Date;
    energy_wh: string;
    price: string;
    amount_vnd: string;
    exact: string | null;
  }>(
    `SELECT tp.band::text AS band,sts.segment_start,sts.segment_end,sts.energy_wh,
       tp.price_per_kwh_vnd AS price,sts.amount_vnd,sts.exact_amount_milli_vnd::text AS exact
     FROM session_tariff_segments sts JOIN tariff_periods tp ON tp.id=sts.tariff_period_id
     WHERE sts.session_id=$1 ORDER BY sts.segment_start,sts.tariff_period_id`,
    [sessionId],
  );
  const milli = rows.map((r) =>
    r.exact === null ? BigInt(r.amount_vnd) * 1000n : BigInt(r.exact),
  );
  const segments = rows.map((r, i) => ({
    label: r.band,
    from: r.segment_start,
    to: r.segment_end,
    energy_wh: Number(r.energy_wh),
    price_per_kwh_vnd: Number(r.price),
    amount_vnd: Number((milli[i]! + 500n) / 1000n),
  }));
  const gross = grossOf(milli.map((numerator) => ({ numerator })));
  const lines = segments.reduce((sum, s) => sum + BigInt(s.amount_vnd), 0n);
  const charged = BigInt(statement.amount_vnd);
  return {
    segments,
    gross_vnd: Number(gross),
    rounding_vnd: Number(gross - lines),
    credit_capped_vnd: Number(gross - charged),
    charged_vnd: Number(charged),
  };
}

/** Lấy mẫu đều tối đa `max` phần tử, giữ phần tử đầu và cuối. */
export function sampleEvenly<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  return Array.from(
    { length: max },
    (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]!,
  );
}

/**
 * Phần thêm của statement tài xế: thông tin phiên, các lần sửa tiền, chuỗi số đo, ghi chú giá.
 * Người gọi đã kiểm phiên thuộc tài xế (có bảng kê).
 */
export async function loadStatementDetail(c: Queryable, sessionId: number) {
  const s = (
    await c.query<{
      started_at: Date;
      stopped_at: Date | null;
      stop_reason: string | null;
      connector_no: number;
      priced_clock: string | null;
      priced_ended_at: Date | null;
      cp_stopped_at: Date | null;
      display_code: string | null;
      site_id: string | null;
      site_name: string | null;
      vehicle_id: string | null;
      plate_number: string | null;
    }>(
      `SELECT s.received_started_at AS started_at,s.received_stopped_at AS stopped_at,s.stop_reason,
         s.connector_no,s.priced_clock,s.priced_ended_at,s.cp_stopped_at,cp.display_code,
         site.id::text AS site_id,site.site_name,v.id::text AS vehicle_id,v.plate_number
       FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
       LEFT JOIN sites site ON site.id=cp.site_id
       LEFT JOIN vehicles v ON v.id=s.vehicle_id AND v.driver_id=s.driver_id
       WHERE s.id=$1`,
      [sessionId],
    )
  ).rows[0]!;
  // Không trả ghi chú: đó là ghi chú nội bộ của Admin (chỉ chi tiết phiên Admin có), lịch sử credit
  // của app (driver-credit.ts) cũng không trả.
  const adjustments = (
    await c.query<{ id: string; amount_vnd: string; created_at: Date }>(
      `SELECT id::text AS id,amount_vnd,created_at FROM credit_transactions
       WHERE session_id=$1 AND adjustment_reason='session_correction' ORDER BY entry_no`,
      [sessionId],
    )
  ).rows.map((r) => ({
    id: r.id,
    amount_vnd: Number(r.amount_vnd),
    created_at: r.created_at,
  }));
  // Giờ theo đồng hồ đã dùng để tính giá. cp_offset: độ lệch = priced_ended_at − cp_stopped_at (cùng
  // độ lệch lúc quyết toán); thiếu một trong hai thì dùng nguyên cp_timestamp — biểu đồ chỉ để hiển
  // thị, không ảnh hưởng tiền.
  const csms = s.priced_clock === 'csms';
  const offsetMs =
    s.priced_clock === 'cp_offset' && s.priced_ended_at && s.cp_stopped_at
      ? s.priced_ended_at.getTime() - s.cp_stopped_at.getTime()
      : 0;
  const samples = (
    await c.query<{ at: Date; wh: string }>(
      `SELECT ${csms ? 'received_at' : 'cp_timestamp'} AS at,
         CASE WHEN unit='kWh' THEN value*1000 ELSE value END AS wh
       FROM meter_values WHERE session_id=$1 AND measurand='Energy.Active.Import.Register'
         AND phase IS NULL AND (unit IN ('Wh','kWh') OR unit IS NULL)
       ORDER BY ${csms ? 'received_at,cp_timestamp' : 'cp_timestamp,received_at'},id`,
      [sessionId],
    )
  ).rows.map((r) => ({ at: new Date(r.at.getTime() + offsetMs), wh: Math.round(Number(r.wh)) }));
  return {
    started_at: s.started_at,
    stopped_at: s.stopped_at,
    stop_reason: s.stop_reason,
    site: s.site_id === null ? null : { id: s.site_id, name: s.site_name ?? '' },
    charge_point_display_code: s.display_code,
    connector_no: Number(s.connector_no),
    vehicle: s.vehicle_id === null ? null : { id: s.vehicle_id, label: s.plate_number ?? '' },
    adjustments,
    pricing_note: csms ? CSMS_CLOCK_PRICING_NOTE : null,
    meter_values: sampleEvenly(samples, STATEMENT_METER_POINTS_MAX),
  };
}
