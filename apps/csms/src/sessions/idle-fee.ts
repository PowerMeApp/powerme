/**
 * T253a — phí chiếm chỗ sau khi sạc xong (BR-P67), hàm thuần (không đọc DB, không đọc giờ hệ thống).
 *
 * Phút đếm từ lúc trụ ngừng cấp điện, TÍNH CẢ phút miễn phí: phút ≤ `graceMin` luôn miễn phí, kể cả
 * khi bậc có phủ phút đó. Số phút trong bậc là số tuyệt đối (không trừ miễn phí), nên gói thành viên
 * thêm phút miễn phí (T259) chỉ cần tăng `graceMin`. Mặc định: miễn phí 10 phút; phút 11–60:
 * 1.000 đ/phút; 61–120: 2.000 đ/phút; từ 121: 4.000 đ/phút; trần 1.000.000 đ/phiên.
 * Ví dụ: idleFee(10) = 0, idleFee(11) = 1.000, idleFee(75) = 80.000.
 *
 * Khi nào được miễn phí (lỗi trụ, mất kết nối, trụ AC) và khi nào dừng đếm là việc của quyết toán
 * (T253 phần C); file này chỉ tính tiền theo số phút. Chưa nối vào quyết toán.
 */

export interface IdleFeeStep {
  /** Phút bắt đầu bậc, tính cả phút này (đếm từ lúc ngừng cấp điện). */
  fromMinute: number;
  /** Phút cuối bậc, tính cả phút này; null = không giới hạn (chỉ bậc cuối). */
  toMinute: number | null;
  vndPerMinute: number;
}

export interface IdleFeeSchedule {
  graceMin: number;
  capVnd: number;
  steps: readonly IdleFeeStep[];
}

/** Một dòng tiền của một bậc: khoảng phút thực tính, trước khi áp trần. */
export interface IdleFeeLine {
  fromMinute: number;
  toMinute: number;
  minutes: number;
  vndPerMinute: number;
  amountVnd: number;
}

export const DEFAULT_IDLE_FEE: IdleFeeSchedule = Object.freeze({
  graceMin: 10,
  capVnd: 1_000_000,
  steps: Object.freeze([
    Object.freeze({ fromMinute: 11, toMinute: 60, vndPerMinute: 1_000 }),
    Object.freeze({ fromMinute: 61, toMinute: 120, vndPerMinute: 2_000 }),
    Object.freeze({ fromMinute: 121, toMinute: null, vndPerMinute: 4_000 }),
  ]),
});

function fail(why: string): never {
  throw new Error(`idle-fee: ${why}`);
}

const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Ném lỗi khi biểu phí sai: số nguyên ≥ 0, bậc liền nhau, chỉ bậc cuối không giới hạn. */
export function checkIdleFeeSchedule(s: IdleFeeSchedule): void {
  if (!isCount(s.graceMin)) fail('graceMin phải là số nguyên ≥ 0');
  if (!isCount(s.capVnd)) fail('capVnd phải là số nguyên ≥ 0');
  if (!Array.isArray(s.steps) || s.steps.length === 0) fail('cần ít nhất một bậc');
  s.steps.forEach((step, i) => {
    const at = `bậc ${i + 1}`;
    const last = i === s.steps.length - 1;
    if (!isCount(step.vndPerMinute)) fail(`${at}: vndPerMinute phải là số nguyên ≥ 0`);
    if (!isCount(step.fromMinute)) fail(`${at}: fromMinute phải là số nguyên ≥ 0`);
    if (i === 0 && (step.fromMinute < 1 || step.fromMinute > s.graceMin + 1))
      fail(`${at}: phải bắt đầu trong khoảng phút 1 đến ${s.graceMin + 1}`);
    if (last) {
      if (step.toMinute !== null) fail(`${at}: bậc cuối phải có toMinute null`);
    } else {
      if (step.toMinute === null) fail(`${at}: chỉ bậc cuối được không giới hạn`);
      if (!isCount(step.toMinute) || step.toMinute < step.fromMinute)
        fail(`${at}: toMinute phải là số nguyên ≥ fromMinute`);
      const next = s.steps[i + 1]!;
      if (next.fromMinute > step.toMinute + 1) fail(`bậc ${i + 2}: hở sau phút ${step.toMinute}`);
      if (next.fromMinute <= step.toMinute)
        fail(`bậc ${i + 2}: chồng lên bậc ${i + 1} ở phút ${next.fromMinute}`);
    }
  });
}

function checkMinutes(totalMinutes: number): void {
  if (!isCount(totalMinutes)) fail(`số phút phải là số nguyên ≥ 0, nhận ${totalMinutes}`);
}

/** Số phút đủ từ lúc ngừng cấp điện đến `until`, làm tròn xuống; `until` không muộn hơn → 0. */
export function idleMinutes(deliveryEndedAt: Date, until: Date): number {
  const from = deliveryEndedAt.getTime();
  const to = until.getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to)) fail('thời điểm không hợp lệ');
  return to <= from ? 0 : Math.floor((to - from) / 60_000);
}

/** Các dòng tiền theo bậc cho `totalMinutes` phút (trước trần); phút ≤ graceMin không tính. */
export function idleFeeLines(
  totalMinutes: number,
  s: IdleFeeSchedule = DEFAULT_IDLE_FEE,
): IdleFeeLine[] {
  checkIdleFeeSchedule(s);
  checkMinutes(totalMinutes);
  const lines: IdleFeeLine[] = [];
  for (const step of s.steps) {
    const from = Math.max(step.fromMinute, s.graceMin + 1);
    const to = Math.min(step.toMinute ?? Number.POSITIVE_INFINITY, totalMinutes);
    if (to < from) continue;
    const minutes = to - from + 1;
    lines.push({
      fromMinute: from,
      toMinute: to,
      minutes,
      vndPerMinute: step.vndPerMinute,
      amountVnd: minutes * step.vndPerMinute,
    });
  }
  return lines;
}

/** Phí chiếm chỗ (VND, số nguyên) = min(tổng các dòng, capVnd). */
export function idleFee(totalMinutes: number, s: IdleFeeSchedule = DEFAULT_IDLE_FEE): number {
  const total = idleFeeLines(totalMinutes, s).reduce((sum, line) => sum + line.amountVnd, 0);
  return Math.min(total, s.capVnd);
}

/**
 * Phút nhỏ nhất mà phí bằng trần (quyết toán dùng để dừng đếm); null nếu không bao giờ chạm (bậc cuối
 * giá 0). Tính thẳng theo bậc, không lặp từng phút.
 */
export function minutesToCap(s: IdleFeeSchedule = DEFAULT_IDLE_FEE): number | null {
  checkIdleFeeSchedule(s);
  if (s.capVnd === 0) return 0;
  let charged = 0;
  for (const step of s.steps) {
    const from = Math.max(step.fromMinute, s.graceMin + 1);
    const to = step.toMinute ?? Number.POSITIVE_INFINITY;
    if (to < from || step.vndPerMinute === 0) continue;
    const need = Math.ceil((s.capVnd - charged) / step.vndPerMinute);
    if (from + need - 1 <= to) return from + need - 1;
    charged += (to - from + 1) * step.vndPerMinute;
  }
  return null;
}
