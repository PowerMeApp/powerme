/**
 * T259 (BR-P74, ADR-0038) — nạp dữ liệu ưu đãi của một phiên lúc quyết toán rồi gọi `applyDiscounts`.
 *
 * Khuyến mãi được xét: cùng công ty với trạm, còn hạn lúc CSMS nhận StartTransaction, mức giảm > 0; mức
 * giảm đọc lúc quyết toán. Phiên nhân viên gán cho tài xế (`UNATTRIBUTED_ASSIGNED`) không có ưu đãi nào.
 * Chỉ đọc gói và khuyến mãi, không khoá; người gọi đã khoá phiên và ví.
 */
import type { PoolClient } from 'pg';
import { vatRateAt } from '../billing/e-invoice.js';
import { sessionPlan } from '../subscriptions/session-plan.js';
import { applyDiscounts, type DiscountResult } from './discounts.js';
import type { PricedSegment } from './pricing-core.js';
import type { TariffBand } from './tariff-preview.js';

export async function loadSessionDiscounts(
  c: Pick<PoolClient, 'query'>,
  session: { id: string; operator_id: string; received_stopped_at: Date },
  segments: readonly PricedSegment[],
): Promise<{ subscriptionId: string | null; discounts: DiscountResult }> {
  const bands = new Map(
    (
      await c.query<{ id: string; band: TariffBand }>(
        'SELECT id::text AS id, band::text AS band FROM tariff_periods WHERE id = ANY($1::bigint[])',
        [segments.map((s) => s.tariffId)],
      )
    ).rows.map((r) => [r.id, r.band]),
  );
  const plan = await sessionPlan(c, session.id);
  const promotions = (
    await c.query<{ id: string; type: 'percent' | 'fixed_vnd'; value: string }>(
      `SELECT p.id::text AS id, p.discount_type::text AS type, p.discount_value::text AS value
       FROM sessions s JOIN promotions p ON p.operator_id = $2
       WHERE s.id = $1 AND p.discount_value > 0
         AND p.valid_from <= s.received_started_at AND s.received_started_at < p.valid_to
         AND NOT EXISTS (SELECT 1 FROM session_status_history h
           WHERE h.session_id = s.id AND h.event = 'UNATTRIBUTED_ASSIGNED')
       ORDER BY p.id`,
      [session.id, session.operator_id],
    )
  ).rows.map((r) => ({ id: BigInt(r.id), type: r.type, value: BigInt(r.value) }));
  return {
    subscriptionId: plan?.subscriptionId ?? null,
    discounts: applyDiscounts({
      parts: segments.map((s) => ({
        numerator: s.numerator,
        energyWh: s.energy,
        band: bands.get(String(s.tariffId))!,
      })),
      planPercent: plan?.benefits.energy_discount_pct ?? null,
      promotions,
      vatPercent: vatRateAt(session.received_stopped_at),
    }),
  };
}
