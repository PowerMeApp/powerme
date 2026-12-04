/**
 * Cấu hình điều chỉnh credit thủ công (T233).
 *
 * - `approvalThresholdVnd`: |amount_vnd| > ngưỡng thì yêu cầu phải chờ một Admin khác duyệt; ≤ ngưỡng
 *   ghi sổ ngay. Biến `CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND`, rỗng → 500.000; số nguyên trong
 *   [1, 1.000.000.000.000]. Sai → ném lúc dựng BillingModule (dừng tiến trình), như các config khác.
 */
export const CREDIT_ADJUSTMENT_CONFIG = Symbol('BILLING_CREDIT_ADJUSTMENT_CONFIG');

export const DEFAULT_APPROVAL_THRESHOLD_VND = 500_000;
const MAX_THRESHOLD_VND = 1_000_000_000_000;

export interface CreditAdjustmentConfig {
  approvalThresholdVnd: number;
}

export function loadCreditAdjustmentConfig(
  env: NodeJS.ProcessEnv = process.env,
): CreditAdjustmentConfig {
  const name = 'CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND';
  const raw = env[name];
  if (raw === undefined || raw === '')
    return { approvalThresholdVnd: DEFAULT_APPROVAL_THRESHOLD_VND };
  const n = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_THRESHOLD_VND)
    throw new Error(
      `invalid_credit_adjustment_config: ${name} phải là số nguyên trong [1, ${MAX_THRESHOLD_VND}]`,
    );
  return { approvalThresholdVnd: n };
}
