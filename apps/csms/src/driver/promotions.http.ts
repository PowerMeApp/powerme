/**
 * T259 — khuyến mãi đang chạy cho app tài xế (`docs/api/driver-api.openapi.yaml`, 0.43.0).
 *
 *   GET /promotions   mã đang trong thời hạn, mức giảm > 0, sắp hết hạn trước; không phân trang
 *
 * Chỉ để xem: CSMS tự áp một mã lợi nhất lúc quyết toán (ADR-0038), app không nhập mã.
 */
import type { Db } from '../db/db.module.js';

export const PROMOTIONS_PATH = '/api/driver/v1/promotions';

export async function runningPromotions(db: Db) {
  const { rows } = await db.$client.query<{
    id: string;
    promotion_code: string;
    discount_type: 'percent' | 'fixed_vnd';
    discount_value: string;
    valid_from: Date;
    valid_to: Date;
  }>(
    `SELECT id::text AS id, promotion_code, discount_type::text AS discount_type,
       discount_value::text AS discount_value, valid_from, valid_to
     FROM promotions
     WHERE valid_from <= now() AND now() < valid_to AND discount_value > 0
     ORDER BY valid_to, id`,
  );
  return {
    items: rows.map((r) => ({
      promotion_id: r.id,
      promotion_code: r.promotion_code,
      discount_type: r.discount_type,
      discount_value: Number(r.discount_value),
      valid_from: r.valid_from.toISOString(),
      valid_to: r.valid_to.toISOString(),
    })),
  };
}
