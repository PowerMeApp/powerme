/**
 * T234 "Giả lập giá": lời báo lỗi, file CSV và dữ liệu biểu đồ từ kết quả CSMS trả về. Không tính giá:
 * mọi số tiền là số của `POST /admin/v1/pricing/simulate` (cùng đường tính tiền của quyết toán).
 */
import type {
  SimulatePricingResponse,
  SimulatedSegment,
  SimulatedTariffResult,
  TariffBand,
} from '@powerme/shared';
import { errorMessage, type ApiError } from '../../core/api/api';
import { toCsv } from '../../core/import/table';
import { BAND } from '../pricing/format';

/**
 * Nhãn khung để hiển thị: bảng giá trạm trả mã `tariff_periods.band` (normal / peak / off_peak) →
 * chữ tiếng Việt như màn Biểu giá; nhãn của bảng giá mẫu giữ nguyên. Chỉ đổi chữ, không đổi số.
 */
export function segmentLabel(r: SimulatedTariffResult, s: SimulatedSegment): string {
  return r.tariff.kind === 'site' && s.label in BAND ? BAND[s.label as TariffBand][0] : s.label;
}

/** Tối đa 8 bảng giá trong một lần giả lập (kể cả bảng giá trạm) — giới hạn của API. */
export const MAX_TARIFFS = 8;

export function simulatorError(err: unknown): string {
  const e = err as Partial<ApiError> | undefined;
  switch (e?.code) {
    case 'session_not_settled':
      return 'Phiên này chưa được quyết toán nên chưa giả lập được';
    case 'session_not_found':
      return 'Không tìm thấy phiên này';
    case 'site_not_found':
      return 'Không tìm thấy trạm này';
    case 'tariff_not_priceable':
      return 'Bảng giá của trạm không phủ kín (hở hoặc chồng giờ) trong khoảng thời gian này';
    case 'invalid_input':
      return 'Tham số chưa hợp lệ: giờ kết thúc phải sau giờ bắt đầu (tối đa 366 ngày), điện năng lớn hơn 0';
    case 'simulator_unavailable':
      return 'Máy chủ chưa bật giả lập giá';
  }
  return errorMessage(err);
}

/** "2026-12-02T21:00" (ô nhập theo giờ Việt Nam) → ISO có múi giờ +07:00. */
export const vnInputToIso = (value: string) => `${value}:00+07:00`;

/** Giờ Việt Nam để hiển thị. */
export const vnTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export const kwh = (wh: number) =>
  `${(wh / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 })} kWh`;

/**
 * Biểu đồ cột chồng: mỗi cột một bảng giá, mỗi phần một khung (label). Các dòng cùng label của một
 * bảng giá (vd. "Peak" trước và sau khung đêm) xếp chung một màu — giá trị là `amount_vnd` CSMS trả.
 */
export function chartData(results: SimulatedTariffResult[]) {
  const labels: string[] = [];
  const data = results.map((r) => {
    const row: Record<string, string | number> = { tariff: r.tariff.name };
    for (const s of r.segments) {
      const label = segmentLabel(r, s);
      if (!labels.includes(label)) labels.push(label);
      row[label] = ((row[label] as number | undefined) ?? 0) + s.amount_vnd;
    }
    if (r.time_fee_vnd) row['Phí theo phút'] = r.time_fee_vnd;
    return row;
  });
  if (results.some((r) => r.time_fee_vnd)) labels.push('Phí theo phút');
  return { data, labels };
}

/** CSV: một dòng mỗi khung, rồi các dòng tổng của từng bảng giá (đúng số API trả). */
export function simulationCsv(result: SimulatePricingResponse): string {
  const rows: (string | number | null)[][] = [
    ['Bảng giá', 'Khung', 'Từ', 'Đến', 'Điện năng (Wh)', 'Giá (đ/kWh)', 'Thành tiền (đ)'],
  ];
  for (const r of result.results)
    for (const s of r.segments)
      rows.push([
        r.tariff.name,
        segmentLabel(r, s),
        s.from,
        s.to,
        s.energy_wh,
        s.price_per_kwh_vnd,
        s.amount_vnd,
      ]);
  rows.push([]);
  rows.push([
    'Bảng giá',
    'Tiền điện (đ)',
    'Làm tròn (đ)',
    'Phí theo phút (đ)',
    'Tổng (đ)',
    'Đã trừ (đ)',
    'Chênh lệch (đ)',
  ]);
  for (const r of result.results)
    rows.push([
      r.tariff.name,
      r.energy_total_vnd,
      r.rounding_vnd,
      r.time_fee_vnd,
      r.total_vnd,
      r.actual_billed_vnd ?? null,
      r.diff_vnd ?? null,
    ]);
  return toCsv(rows);
}
