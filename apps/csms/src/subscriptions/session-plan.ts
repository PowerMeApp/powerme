/**
 * T259 (BR-P74, ADR-0038) — gói thành viên áp cho một phiên sạc: gói đang dùng lúc CSMS nhận
 * StartTransaction. Dùng chung cho quyết toán và phút miễn phí chiếm chỗ. Hàm thuần nhận client, không
 * import Nest hay service nào, nên `sessions/` gọi được mà không tạo vòng.
 *
 * Không lưu gói vào phiên mà suy lại từ các mốc giờ của `driver_subscriptions`. Kết quả không đổi sau khi
 * phiên bắt đầu: gia hạn, huỷ, đổi sang năm, hết hạn, đóng tài khoản đều ghi mốc muộn hơn lúc bắt đầu.
 * - Gói tháng chưa huỷ: còn hiệu lực tới `ended_at`, kể cả khi đang hoãn gia hạn (ADR-0037).
 * - Gói năm, gói đã huỷ: hết ở cuối kỳ đã trả, dù vòng quét chưa chạy tới. Huỷ lúc đang hoãn gia hạn thì
 *   hết ở lúc huỷ.
 *
 * Phiên nhân viên gán cho tài xế (`UNATTRIBUTED_ASSIGNED`) không hưởng quyền lợi nào.
 */
import type { PoolClient } from 'pg';
import {
  PLAN_COLUMNS,
  planBody,
  type PlanBenefits,
  type PlanRow,
} from './subscription-plan-view.js';

export interface SessionPlan {
  subscriptionId: string;
  benefits: PlanBenefits;
}

/** null = phiên không có tài xế, không có gói lúc bắt đầu, hoặc là phiên gán tay. */
export async function sessionPlan(
  c: Pick<PoolClient, 'query'>,
  sessionId: number | string,
): Promise<SessionPlan | null> {
  const row = (
    await c.query<PlanRow & { subscription_id: string }>(
      `SELECT ds.id::text AS subscription_id, ${PLAN_COLUMNS}
       FROM sessions s
       JOIN driver_subscriptions ds ON ds.driver_id = s.driver_id
       JOIN subscription_plans p ON p.id = ds.plan_id
       WHERE s.id = $1
         AND ds.started_at <= s.received_started_at
         AND (ds.ended_at IS NULL OR ds.ended_at > s.received_started_at)
         AND ((p.billing_period = 'monthly' AND ds.cancelled_at IS NULL)
           OR s.received_started_at < greatest(ds.current_period_end, ds.cancelled_at))
         AND NOT EXISTS (SELECT 1 FROM session_status_history h
           WHERE h.session_id = s.id AND h.event = 'UNATTRIBUTED_ASSIGNED')
       ORDER BY ds.started_at DESC, ds.id DESC LIMIT 1`,
      [sessionId],
    )
  ).rows[0];
  return row ? { subscriptionId: row.subscription_id, benefits: planBody(row).benefits } : null;
}
