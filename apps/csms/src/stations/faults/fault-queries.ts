/**
 * Phía đọc của WF-04: danh sách cảnh báo (console, màn 21 / 20 / 17), đếm, một sự cố, báo cáo của
 * tài xế. Không khoá, không ghi.
 */
import { PgDialect } from 'drizzle-orm/pg-core';
import { and, desc, eq, inArray, ne, SQL, sql, SQLWrapper } from 'drizzle-orm';
import type { DbExecutor } from '../../db/db.module.js';
import {
  chargePoints,
  connectors,
  faultEvents,
  faultReports,
  remoteCommands,
  sites,
} from '../../db/schema/index.js';
import {
  CHARGE_POINT_ERROR_CODES,
  ERROR_CODE_GUIDE,
  guideFor,
  OFFLINE_ERROR_CODE,
  OFFLINE_GUIDE,
  severityRank,
  type FaultSeverity,
} from './error-code-guide.js';
import { FaultNotFoundError, type FaultListFilter, type FaultListItem } from './fault.types.js';

/**
 * `CASE error_code WHEN 'GroundFailure' THEN 0 … ELSE <hạng của OtherError> END` — hạng nặng nhẹ của
 * ErrorCodeGuide đưa vào ORDER BY để sắp trước LIMIT. Mã và số đều là hằng của bảng tĩnh (không
 * phải dữ liệu người dùng) nên ghép thẳng vào SQL.
 */
function severityRankSql(column: SQLWrapper): SQL {
  const whens = CHARGE_POINT_ERROR_CODES.map((code) =>
    sql.raw(`WHEN '${code}' THEN ${severityRank(ERROR_CODE_GUIDE[code].severity)}`),
  );
  whens.push(sql.raw(`WHEN '${OFFLINE_ERROR_CODE}' THEN ${severityRank(OFFLINE_GUIDE.severity)}`));
  return sql`CASE ${column} ${sql.join(whens, sql` `)} ELSE ${sql.raw(String(severityRank(guideFor(null).severity)))} END`;
}

/** Bộ lọc và thứ tự thêm của danh sách sự cố; đã kiểm ở route (operator-faults.ts). */
export interface FaultListExtra {
  /** ORDER BY từ FAULT_SORT; null = mở trước, nặng trước, mới trước. */
  sort?: string | null;
  /** Phát sinh trong [from, to), ISO 8601. */
  from?: string;
  to?: string;
  /** Admin lọc theo trạm (khác `siteId` phạm vi của Operator). */
  siteId?: number;
}

/** Cột sắp xếp được của danh sách sự cố; mức độ: `desc` = nặng trước. */
export const FAULT_SORT = {
  raised_at: '"fault_events"."raised_at"',
  severity: `-(${new PgDialect().sqlToQuery(severityRankSql(sql.raw('"fault_events"."error_code"'))).sql})`,
  status: '"fault_events"."status"',
  serial_number: '"charge_points"."serial_number"',
  site_name: '"sites"."site_name"',
};

/**
 * Danh sách cảnh báo: sự cố mở trước, nặng trước, mới trước — sắp XẾP TRONG SQL rồi mới LIMIT, để
 * 25 lỗi nhẹ mới hơn không đẩy một lỗi nghiêm trọng cũ ra khỏi trang (review #61).
 */
export async function listFaults(
  db: DbExecutor,

  filter: FaultListFilter,
  limit: number,
  /** Only this Operator's charge points (BR-P16); omitted = all (dev console). */
  operatorId?: number,
  offset = 0,
  /** FE-05: only this charge point (screen 20 fault history). */
  chargePointId?: number,
  /** Screen 21 "Mức độ" filter: the same severity the row shows (ErrorCodeGuide). */
  severity?: FaultSeverity,
  /** T246: only these stations' charge points (the Operator request's scope). */
  siteIds?: number[],
  /** Fault detail: only this FaultEvent (same row shape as the list). */
  faultId?: number,
  extra: FaultListExtra = {},
): Promise<FaultListItem[]> {
  const rows = await db
    .select({
      id: faultEvents.id,
      eventNo: faultEvents.eventNo,
      chargePointId: faultEvents.chargePointId,
      serial: chargePoints.serialNumber,
      connectorNo: connectors.connectorNo,
      source: faultEvents.source,
      errorCode: faultEvents.errorCode,
      status: faultEvents.status,
      raisedAt: faultEvents.raisedAt,
      acknowledgedAt: faultEvents.acknowledgedAt,
      resolvedAt: faultEvents.resolvedAt,
      resetCommandId: faultEvents.resetCommandId,
      resetCommandStatus: remoteCommands.status,
      resetRequestedAt: remoteCommands.requestedAt,
      isOnline: chargePoints.isOnline,
      reportCount: sql<number>`(SELECT count(*)::int FROM fault_reports r WHERE r.fault_event_id = ${faultEvents.id})`,
      reportDescriptions: sql<string[]>`ARRAY(SELECT r.description FROM fault_reports r
        WHERE r.fault_event_id = ${faultEvents.id} ORDER BY r.reported_at DESC, r.id DESC LIMIT 10)`,
      siteName: sites.siteName,
      siteId: chargePoints.siteId,
      connectorId: faultEvents.connectorId,
    })
    .from(faultEvents)
    .innerJoin(chargePoints, eq(chargePoints.id, faultEvents.chargePointId))
    .leftJoin(sites, eq(sites.id, chargePoints.siteId))
    .leftJoin(connectors, eq(connectors.id, faultEvents.connectorId))
    .leftJoin(remoteCommands, eq(remoteCommands.id, faultEvents.resetCommandId))
    .where(listWhere(filter, operatorId, chargePointId, severity, siteIds, faultId, extra))
    .orderBy(
      ...(extra.sort ? [sql.raw(extra.sort)] : []),
      sql`(${faultEvents.status} = 'resolved')`,
      severityRankSql(faultEvents.errorCode),
      desc(faultEvents.raisedAt),
      desc(faultEvents.id),
    )
    .limit(limit)
    .offset(offset);
  return rows.map((r) => {
    const g = guideFor(r.errorCode);
    return {
      ...r,
      connectorNo: r.connectorNo ?? (r.source === 'ocpp' ? 0 : null),
      severity: g.severity,
      hint: g.hint,
    };
  });
}

/** Rows `list` would page through (same filter and Operator scope), for the pager's total. */
export async function countFaults(
  db: DbExecutor,

  filter: FaultListFilter,
  operatorId?: number,
  chargePointId?: number,
  severity?: FaultSeverity,
  siteIds?: number[],
  extra: FaultListExtra = {},
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(faultEvents)
    .innerJoin(chargePoints, eq(chargePoints.id, faultEvents.chargePointId))
    .leftJoin(sites, eq(sites.id, chargePoints.siteId))
    .where(listWhere(filter, operatorId, chargePointId, severity, siteIds, undefined, extra));
  return row?.n ?? 0;
}

export function listWhere(
  filter: FaultListFilter,
  operatorId?: number,
  chargePointId?: number,
  severity?: FaultSeverity,
  siteIds?: number[],
  faultId?: number,
  extra: FaultListExtra = {},
) {
  return and(
    extra.siteId === undefined ? undefined : eq(sites.id, extra.siteId),
    extra.from === undefined
      ? undefined
      : sql`${faultEvents.raisedAt} >= ${extra.from}::timestamptz`,
    extra.to === undefined ? undefined : sql`${faultEvents.raisedAt} < ${extra.to}::timestamptz`,
    faultId === undefined ? undefined : eq(faultEvents.id, faultId),
    filter === 'open'
      ? ne(faultEvents.status, 'resolved')
      : filter === 'all'
        ? undefined
        : eq(faultEvents.status, filter),
    operatorId === undefined ? undefined : eq(sites.operatorId, operatorId),
    siteIds === undefined ? undefined : inArray(sites.id, siteIds),
    chargePointId === undefined ? undefined : eq(faultEvents.chargePointId, chargePointId),
    severity === undefined
      ? undefined
      : sql`${severityRankSql(faultEvents.errorCode)} = ${sql.raw(String(severityRank(severity)))}`,
  );
}

/**
 * Một sự cố (không khoá) — để người gọi kiểm trước khi gửi lệnh. With `operatorId`, a FaultEvent of
 * another Operator's charge point is "not found" (404, never 403: no hint that it exists).
 */
export async function getFault(
  db: DbExecutor,
  faultId: number,
  operatorId?: number,
  /** T246: and only these stations (another station's fault is 404 as well). */
  siteIds?: number[],
) {
  const [row] = await db
    .select({
      id: faultEvents.id,
      status: faultEvents.status,
      chargePointId: faultEvents.chargePointId,
      serial: chargePoints.serialNumber,
    })
    .from(faultEvents)
    .innerJoin(chargePoints, eq(chargePoints.id, faultEvents.chargePointId))
    .leftJoin(sites, eq(sites.id, chargePoints.siteId))
    .where(
      and(
        eq(faultEvents.id, faultId),
        operatorId === undefined ? undefined : eq(sites.operatorId, operatorId),
        siteIds === undefined ? undefined : inArray(sites.id, siteIds),
      ),
    );
  if (!row) throw new FaultNotFoundError(faultId);
  return row;
}

/** Báo cáo của tài xế gắn vào một sự cố (F-05: Operator thấy nội dung). */
export async function reportsOf(db: DbExecutor, faultId: number) {
  return db
    .select({
      reportNo: faultReports.reportNo,
      connectorId: faultReports.connectorId,
      description: faultReports.description,
      reportedAt: faultReports.reportedAt,
      clearedAt: faultReports.clearedAt,
    })
    .from(faultReports)
    .where(eq(faultReports.faultEventId, faultId))
    .orderBy(faultReports.reportedAt);
}

/** Một súng có báo cáo tài xế còn chờ (chưa đủ BR-P42 để thành sự cố). */
export interface WaitingReportGroup {
  connectorId: number;
  chargePointId: number;
  serial: string;
  displayCode: string | null;
  siteName: string | null;
  connectorNo: number;
  connectorStatus: string | null;
  driverCount: number;
  reportCount: number;
  firstReportedAt: Date;
  lastReportedAt: Date;
  latestDescription: string;
  latestReportId: string;
}

/**
 * WF-04, màn 21 "Báo cáo chờ xác minh": báo cáo của tài xế chưa gắn sự cố (`fault_event_id IS NULL`),
 * chưa bị xoá nhãn, còn trong cửa sổ 2 giờ của BR-P42 — gộp theo súng. Không đổi BR-P42: chỉ đọc
 * đúng các dòng mà `reportFromDriver` sẽ đếm khi có báo cáo tiếp theo. Chỉ trụ của `operatorId`.
 */
export async function listWaitingReports(
  db: DbExecutor,
  operatorId: number,
  limit: number,
  offset: number,
  windowMs: number,
  at: Date = new Date(),
  /** T246: only these stations' charge points; undefined = every station of the Operator. */
  siteIds?: number[],
): Promise<{ items: WaitingReportGroup[]; total: number }> {
  const scope = sql`FROM fault_reports r
    JOIN connectors c ON c.id = r.connector_id
    JOIN charge_points cp ON cp.id = c.charge_point_id
    JOIN sites st ON st.id = cp.site_id
    WHERE r.fault_event_id IS NULL AND r.cleared_at IS NULL
      AND r.reported_at > ${at}::timestamptz - (${windowMs}::bigint * interval '1 millisecond')
      AND st.operator_id = ${operatorId}
      AND (${pgIds(siteIds)}::bigint[] IS NULL OR st.id = ANY(${pgIds(siteIds)}::bigint[]))`;
  const [rows, count] = await Promise.all([
    db.execute<{
      connector_id: string;
      charge_point_id: string;
      serial: string;
      display_code: string | null;
      site_name: string | null;
      connector_no: number;
      connector_status: string | null;
      driver_count: number;
      report_count: number;
      first_reported_at: Date | string;
      last_reported_at: Date | string;
      latest_description: string;
      latest_report_id: string;
    }>(sql`SELECT c.id::text AS connector_id, cp.id::text AS charge_point_id,
        cp.serial_number AS serial, cp.display_code, st.site_name, c.connector_no,
        c.status AS connector_status,
        count(DISTINCT r.driver_id)::int AS driver_count, count(*)::int AS report_count,
        min(r.reported_at) AS first_reported_at, max(r.reported_at) AS last_reported_at,
        (array_agg(r.description ORDER BY r.reported_at DESC, r.id DESC))[1] AS latest_description,
        (array_agg(r.id ORDER BY r.reported_at DESC, r.id DESC))[1]::text AS latest_report_id
      ${scope}
      GROUP BY c.id, cp.id, st.site_name
      ORDER BY max(r.reported_at) DESC, c.id DESC
      LIMIT ${limit} OFFSET ${offset}`),
    db.execute<{ n: number }>(sql`SELECT count(DISTINCT r.connector_id)::int AS n ${scope}`),
  ]);
  return {
    total: count.rows[0]?.n ?? 0,
    items: rows.rows.map((r) => ({
      connectorId: Number(r.connector_id),
      chargePointId: Number(r.charge_point_id),
      serial: r.serial,
      displayCode: r.display_code,
      siteName: r.site_name,
      connectorNo: r.connector_no,
      connectorStatus: r.connector_status,
      driverCount: r.driver_count,
      reportCount: r.report_count,
      firstReportedAt: new Date(r.first_reported_at),
      lastReportedAt: new Date(r.last_reported_at),
      latestDescription: r.latest_description,
      latestReportId: r.latest_report_id,
    })),
  };
}

/** A Postgres array literal for numeric ids (drizzle would expand a JS array into a list). */
function pgIds(ids: number[] | undefined): string | null {
  return ids === undefined ? null : `{${ids.map((id) => String(Math.trunc(id))).join(',')}}`;
}
