/**
 * T253 phần B (BR-P65, ADR-0029) — phiên bản giá áp cho một phiên sạc.
 *
 * `onStartTransaction` ghi một dòng `session_tariff_snapshots` ngay sau khi tạo phiên, cùng
 * transaction: phiên bản lấy bằng `tariffScope` (giá trạm → giá chung, theo thứ) cho ngày VN của
 * `at`. Không có giá, trạm chưa gán hoặc dòng giá chưa có phiên bản → không có dòng, không ném lỗi;
 * trụ không bao giờ bị từ chối vì chuyện này. Phần C (phí chiếm chỗ) đọc lại bằng
 * `loadSessionIdleSchedule` và ghi kết quả vào cùng dòng (`IdleFeeService`); phiên không có snapshot
 * thì không thu phí chiếm chỗ.
 */
import { type SQL, sql } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import { sessionPlan } from '../subscriptions/session-plan.js';
import type { IdleFeeSchedule } from './idle-fee.js';
import { tariffScope } from './tariff-scope.js';

type Querier = Pick<PoolClient, 'query'>;

/**
 * INSERT … SELECT một dòng snapshot cho phiên `sessionId` trên trụ `chargePointId`, ngày VN của `at`.
 * Chỉ đọc bảng giá, không khoá thêm gì (FK chỉ giữ khoá KEY SHARE trên phiên bản).
 */
export function tariffSnapshotSql(sessionId: number, chargePointId: number, at: Date): SQL {
  return sql`INSERT INTO session_tariff_snapshots(session_id,tariff_version_id)
    SELECT ${sessionId}, t.tariff_version_id
    FROM charge_points cp JOIN sites st ON st.id=cp.site_id
    JOIN tariff_periods t ON t.operator_id=st.operator_id
    CROSS JOIN (SELECT (${at.toISOString()}::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day) d
    WHERE cp.id=${chargePointId} AND t.tariff_version_id IS NOT NULL
      AND ${sql.raw(tariffScope('st.id', 'd.day'))}
    ORDER BY t.effective_from DESC, t.tariff_version_id DESC
    LIMIT 1
    ON CONFLICT (session_id) DO NOTHING`;
}

/** Biểu phí chiếm chỗ (BR-P67) lưu cùng một phiên bản giá, và có thu ở trụ AC không. */
export interface VersionIdleFee {
  schedule: IdleFeeSchedule;
  onAc: boolean;
}

/** Biểu phí của các phiên bản thoả `where` (cột `v`), tối đa một dòng. */
async function idleFeeWhere(
  c: Querier,
  from: string,
  where: string,
  id: number | string,
): Promise<VersionIdleFee | null> {
  const { rows } = await c.query<{
    grace: number;
    cap: string;
    on_ac: boolean;
    steps: { fromMinute: number; toMinute: number | null; vndPerMinute: string }[];
  }>(
    `SELECT v.idle_grace_min AS grace, v.idle_cap_vnd::text AS cap, v.idle_on_ac AS on_ac,
       coalesce((SELECT json_agg(json_build_object('fromMinute',s.from_minute,'toMinute',s.to_minute,
         'vndPerMinute',s.vnd_per_minute::text) ORDER BY s.from_minute)
         FROM idle_fee_steps s WHERE s.tariff_version_id=v.id),'[]') AS steps
     FROM ${from} WHERE ${where}`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    schedule: {
      graceMin: row.grace,
      capVnd: Number(row.cap),
      steps: row.steps.map((x) => ({ ...x, vndPerMinute: Number(x.vndPerMinute) })),
    },
    onAc: row.on_ac,
  };
}

/** Biểu phí lưu cùng phiên bản giá `versionId` (cột `idle_*` và `idle_fee_steps`). */
export async function loadVersionIdleFee(c: Querier, versionId: string): Promise<VersionIdleFee> {
  return (await idleFeeWhere(c, 'tariff_versions v', 'v.id=$1', versionId))!;
}

/**
 * Biểu phí chiếm chỗ của phiên (theo snapshot); null = phiên không có snapshot (không thu). Phiên có gói
 * thành viên được cộng phút miễn phí của gói (T259, BR-P74). Quyết toán phí, `progress` và thông báo đều
 * đi qua hàm này nên cùng một số phút.
 */
export async function loadSessionIdleSchedule(
  c: Querier,
  sessionId: number,
): Promise<VersionIdleFee | null> {
  const fee = await idleFeeWhere(
    c,
    'session_tariff_snapshots n JOIN tariff_versions v ON v.id=n.tariff_version_id',
    'n.session_id=$1',
    sessionId,
  );
  if (!fee) return null;
  const plan = await sessionPlan(c, sessionId);
  if (!plan) return fee;
  const graceMin = fee.schedule.graceMin + plan.benefits.extra_grace_min;
  return { ...fee, schedule: { ...fee.schedule, graceMin } };
}

/** Phí chiếm chỗ của phiên trên bảng kê tài xế (T253 phần C). */
export type IdleFeeStatement =
  | {
      state: 'pending';
      minutes: null;
      amount_vnd: null;
      delivery_ended_at: null;
      ended_at: null;
      end_reason: null;
    }
  | {
      state: 'final';
      minutes: number;
      amount_vnd: number;
      delivery_ended_at: Date;
      ended_at: Date;
      end_reason: string;
    };

/** null = phiên không có snapshot (không thu phí chiếm chỗ); `pending` = chưa chốt. */
export async function loadIdleFeeStatement(
  c: Querier,
  sessionId: number,
): Promise<IdleFeeStatement | null> {
  const row = (
    await c.query<{
      idle_minutes: number | null;
      idle_fee_vnd: string | null;
      delivery_ended_at: Date | null;
      idle_ended_at: Date | null;
      idle_end_reason: string | null;
    }>(
      `SELECT idle_minutes, idle_fee_vnd::text AS idle_fee_vnd, delivery_ended_at, idle_ended_at,
         idle_end_reason
       FROM session_tariff_snapshots WHERE session_id = $1`,
      [sessionId],
    )
  ).rows[0];
  if (!row) return null;
  if (row.idle_fee_vnd === null)
    return {
      state: 'pending',
      minutes: null,
      amount_vnd: null,
      delivery_ended_at: null,
      ended_at: null,
      end_reason: null,
    };
  return {
    state: 'final',
    minutes: row.idle_minutes!,
    amount_vnd: Number(row.idle_fee_vnd),
    delivery_ended_at: row.delivery_ended_at!,
    ended_at: row.idle_ended_at!,
    end_reason: row.idle_end_reason!,
  };
}
