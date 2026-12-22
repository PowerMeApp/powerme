/**
 * T253 phần B (BR-P65, ADR-0029) — phiên bản giá áp cho một phiên sạc.
 *
 * `onStartTransaction` ghi một dòng `session_tariff_snapshots` ngay sau khi tạo phiên, cùng
 * transaction: phiên bản lấy bằng `tariffScope` (giá trạm → khu vực → chung, theo thứ) cho ngày VN của
 * `at`. Không có giá, trạm chưa gán hoặc dòng giá chưa có phiên bản → không có dòng, không ném lỗi;
 * trụ không bao giờ bị từ chối vì chuyện này. Phần C (phí chiếm chỗ) đọc lại bằng
 * `loadSessionIdleSchedule`; phiên không có snapshot thì không thu phí chiếm chỗ.
 */
import { type SQL, sql } from 'drizzle-orm';
import type { PoolClient } from 'pg';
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

/** Biểu phí chiếm chỗ của phiên (theo snapshot); null = phiên không có snapshot (không thu). */
export async function loadSessionIdleSchedule(
  c: Querier,
  sessionId: number,
): Promise<VersionIdleFee | null> {
  return idleFeeWhere(
    c,
    'session_tariff_snapshots n JOIN tariff_versions v ON v.id=n.tariff_version_id',
    'n.session_id=$1',
    sessionId,
  );
}
