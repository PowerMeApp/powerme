/**
 * T221 — lõi tính giá phiên, hàm thuần (không đọc DB): cắt phiên theo các cửa sổ khung giá, làm tròn
 * tiền một lần cho cả phiên (BR-P45) và phân bổ số tiền đã trừ về từng phần. Tách khỏi
 * `ChargeSettlementService` (T134/T72) để quyết toán, statement và Simulator (T234) dùng chung một
 * phép tính. Người gọi nạp dữ liệu (cửa sổ giá, bằng chứng operator, chuỗi số đo) trước.
 *
 * Đơn vị: điện năng Wh (bigint); `numerator` = Wh × giá VND/kWh = milli-VND.
 */
import type { PoolClient } from 'pg';
import { meterAt, type MeterPoint } from '../reconciliation/tariff-clock.js';
import type { TariffWindow } from './charge-mode-policy.js';

export interface PricedSegment {
  tariffId: string;
  start: Date;
  end: Date;
  energy: bigint;
  numerator: bigint;
}

/** Các phần giá của phiên, kèm số biên khung giá phải nội suy số đo (0 = không biên nào). */
export interface PricedSession {
  segments: PricedSegment[];
  interpolated: number;
  maxGapMs: number;
}

/**
 * T234 — nguồn bảng giá cho một lần tính: bảng giá thật của trạm (`ChargeSettlementService.
 * stationTariffSource`, mặc định của quyết toán) hoặc bảng giá mẫu (`templateTariffSource`).
 */
export interface TariffSource {
  /** Cửa sổ giá phủ `[start, end]`, sắp theo thời gian (đồng hồ `cp` / `cp_offset`). */
  windows(c: PoolClient, start: Date, end: Date): Promise<TariffWindow[]>;
  /** Giờ CSMS (T134): khung giá DUY NHẤT có hiệu lực tại `at`; không có hoặc hai khung → undefined. */
  receipt(c: PoolClient, at: Date): Promise<{ id: string; price: string } | undefined>;
  /** Có dùng bằng chứng operator tại biên (`charge_tariff_boundary_evidence`) không. */
  boundaryEvidence: boolean;
}

export interface SplitInput {
  /** Trục giờ tính giá (đã cộng độ lệch đồng hồ nếu có). */
  start: Date;
  end: Date;
  meterStartWh: bigint;
  meterStopWh: bigint;
  /** sessions.energy_wh: tổng Wh các phần phải đúng bằng số này. */
  energyWh: bigint;
  /** Cửa sổ giá sắp theo thời gian (ChargeSettlementService.tariffWindows). */
  windows: readonly TariffWindow[];
  /** Bằng chứng operator tại biên: mốc biên (ms) → Wh. */
  boundaryEvidence: ReadonlyMap<number, bigint>;
  /** Chuỗi số đo tích luỹ trên trục giờ tính giá: bắt đầu, các mẫu công tơ, dừng. */
  meterPoints: MeterPoint[];
}

/**
 * Cắt `[start, end)` theo các cửa sổ giá. undefined khi cửa sổ hở / chồng lệch, khi không đọc được
 * số đo tại một biên, hoặc khi tổng Wh các phần khác `energyWh`.
 */
export function splitByWindows(input: SplitInput): PricedSession | undefined {
  const start = input.start.getTime();
  const end = input.end.getTime();
  const stop = input.meterStopWh;
  let cursor = start;
  let previous = input.meterStartWh;
  const result: PricedSegment[] = [];
  let interpolated = 0;
  let maxGapMs = 0;
  for (const tariff of input.windows) {
    const left = Math.max(start, tariff.starts.getTime());
    const right = Math.min(end, tariff.ends.getTime());
    if (right < left || (right === left && start !== end)) continue;
    if (left !== cursor) return undefined;
    let meter: bigint;
    if (right === end) meter = stop;
    else {
      // Số đo tại biên, theo thứ tự ưu tiên: bằng chứng của operator → mẫu công tơ đúng biên →
      // nội suy tuyến tính giữa hai số đo kề biên (quyết định 17/11: không giữ phiên vì thiếu mẫu).
      const evidence = input.boundaryEvidence.get(right);
      if (evidence !== undefined) meter = evidence;
      else {
        const reading = meterAt(input.meterPoints, right);
        if (!reading || !Number.isFinite(reading.wh)) return undefined;
        meter = BigInt(Math.round(reading.wh));
        if (reading.gapMs) {
          interpolated++;
          maxGapMs = Math.max(maxGapMs, reading.gapMs);
        }
      }
      // Làm tròn Wh tại biên và chuỗi đo không đơn điệu không được làm một phần âm hay vượt
      // meterStop: tổng các phần luôn đúng bằng điện năng của phiên (BR-P45 làm tròn tiền một lần).
      if (meter < previous) meter = previous;
      if (meter > stop) meter = stop;
    }
    const energy = meter - previous;
    result.push({
      tariffId: tariff.id,
      start: new Date(left),
      end: new Date(right),
      energy,
      numerator: energy * BigInt(tariff.price),
    });
    previous = meter;
    cursor = right;
  }
  if (
    !result.length ||
    cursor !== end ||
    result.reduce((sum, portion) => sum + portion.energy, 0n) !== input.energyWh
  )
    return undefined;
  return { segments: result, interpolated, maxGapMs };
}

/** Tiền của cả phiên (VND), làm tròn nửa lên MỘT lần trên tổng milli-VND (BR-P45). */
export function grossOf(segments: readonly { numerator: bigint }[]): bigint {
  return (segments.reduce((sum, segment) => sum + segment.numerator, 0n) + 500n) / 1000n;
}

/**
 * Phân bổ `amount` (số đã trừ, ≤ gross) về từng phần theo tổng luỹ kế: phần i nhận
 * min(round(Σ₀..ᵢ), amount) − đã phân bổ. Tổng các phần luôn bằng `amount` khi amount ≤ gross.
 */
export function allocateAmounts(
  segments: readonly { numerator: bigint }[],
  amount: bigint,
): bigint[] {
  let cumulative = 0n;
  let allocated = 0n;
  return segments.map((segment) => {
    cumulative += segment.numerator;
    const grossRounded = (cumulative + 500n) / 1000n;
    const rounded = grossRounded > amount ? amount : grossRounded;
    const part = rounded - allocated;
    allocated = rounded;
    return part;
  });
}
