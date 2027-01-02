/**
 * Kỳ của gói thành viên (T259, ADR-0037): chỗ DUY NHẤT tính ngày cuối kỳ.
 *
 * Kỳ tính theo lịch giờ Việt Nam từ mốc neo, không cộng dồn từ kỳ trước: neo 31/01 → 28/02 → 31/03.
 * Postgres tự kẹp về ngày cuối tháng. Khoảng thời gian là `[start, end)`.
 */
import type { PoolClient } from 'pg';

export type BillingPeriod = 'monthly' | 'annual';

/** Cuối của kỳ thứ `periods` tính từ `anchor` (1 = kỳ bắt đầu đúng tại mốc neo). */
export async function periodEnd(
  c: Pick<PoolClient, 'query'>,
  anchor: Date,
  periods: number,
  billingPeriod: BillingPeriod,
): Promise<Date> {
  const months = periods * (billingPeriod === 'annual' ? 12 : 1);
  const row = (
    await c.query<{ at: Date }>(
      `SELECT (($1::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh') + make_interval(months => $2::int))
         AT TIME ZONE 'Asia/Ho_Chi_Minh' AS at`,
      [anchor, months],
    )
  ).rows[0]!;
  return row.at;
}
