import { MAX_CONNECTORS_PER_CP, isConnectorNo } from '../stations/connector-policy.js';
/**
 * QA-23 — quản lý của đơn vị vận hành sửa thông số trụ của đơn vị mình:
 *   PUT /api/operator/v1/charge-points/{id}/specs   operator_staff, staff_role = manager
 *   body { reason, rated_power_kw?: number | null, connectors: [{ connector_no, connector_type, max_power_kw }] }
 *   → 200 { charge_point_id, rated_power_kw, model_code, connectors: [...] }
 *
 * VÌ SAO: thông số khai lúc onboard (loại đầu nối, kW từng súng, kW trụ) có thể sai hoặc đổi theo
 * thực tế (vd. chủ trạm hạ súng 2 từ 60 xuống 40 kW vì lưới điện yếu; súng 2 thật ra là CHAdeMO).
 * App tài xế lọc cổng hợp xe và ước tính thời gian/chi phí từ các số này, nên phải sửa được.
 *
 * CHỈ SỬA DB CỦA CSMS — không gửi lệnh nào xuống trụ (giới hạn công suất thật trên trụ là việc của
 * Smart Charging, ngoài phạm vi). Simulator giữ cấu hình lúc onboard cho tới khi được thêm lại.
 *
 * LUẬT
 *   - Chỉ `manager` (kỹ thuật viên 403 manager_only); trụ phải thuộc Operator của token (DB, ADR-0018),
 *     trụ của Operator khác trả 404 như không tồn tại. Không lấy operator/actor từ body.
 *   - Lifecycle awaiting_connection / in_service / disabled (409 invalid_lifecycle).
 *   - Trụ đang có phiên chưa kết thúc (pending/active/paused/stopping/orphaned) → 409
 *     session_in_progress: đổi kW giữa phiên làm lệch giữ tiền và ước tính của phiên đó.
 *   - `connectors` phải liệt kê ĐÚNG các súng hiện có (không thêm / bớt súng — đó là đổi phần cứng).
 *   - Trụ theo danh mục model (QA-17): kW trụ và loại đầu nối do model quyết định (gửi khác → 400
 *     model_mismatch); chỉ hạ được kW từng súng, tối đa bằng kW trụ của model.
 *   - Trụ ngoài danh mục: sửa được kW trụ, loại đầu nối và kW từng súng; kW súng ≤ kW trụ (nếu có).
 *   - Ghi lịch sử trước/sau và lý do vào connector_admin_events trong cùng transaction.
 */
import { Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import {
  chargePointModels,
  chargePoints,
  connectorAdminEvents,
  connectors,
  sites,
} from '../db/schema/stations.js';
import { sessions } from '../db/schema/sessions.js';
import { AuthError } from '../users/auth.js';
import type { Principal } from '../users/roles-guard.js';
import { connectorAdminReason } from './connector-operations.js';

const ROUTE = /^\/api\/operator\/v1\/charge-points\/([1-9][0-9]{0,18})\/specs$/;
const CONNECTOR_TYPES = ['ccs2', 'chademo', 'gbt', 'type2'] as const;
type ConnectorType = (typeof CONNECTOR_TYPES)[number];
const MAX_KW = 99_999.99;
const EDITABLE_LIFECYCLES = ['awaiting_connection', 'in_service', 'disabled'];
const OPEN_SESSION = ['pending', 'active', 'paused', 'stopping', 'orphaned'] as const;
const logger = new Logger('ChargePointSpecs');

export function matchSpecsRoute(pathname: string): { chargePointId: string } | null {
  const m = ROUTE.exec(pathname);
  return m ? { chargePointId: m[1]! } : null;
}

export interface SpecsInput {
  reason: string;
  /** undefined = giữ nguyên; null = xoá (không rõ kW trụ). */
  ratedPowerKw?: number | null;
  connectors: { connectorNo: number; connectorType: ConnectorType; maxPowerKw: number | null }[];
}

class SpecsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(detail);
  }
}

const bad = (detail: string) => new SpecsError(400, 'invalid_input', detail);

function kw(v: unknown, name: string, nullable: boolean): number | null {
  if (v === null && nullable) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > MAX_KW)
    throw bad(`${name} phải là số trong (0, ${MAX_KW}]`);
  // numeric(7,2): làm tròn 2 chữ số để giá trị trả về khớp giá trị lưu.
  return Math.round(v * 100) / 100;
}

/** Thân PUT → SpecsInput, hoặc ném SpecsError 400 (không bao giờ đọc operator/actor từ body). */
export function parseSpecsBody(body: unknown): SpecsInput {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw bad('body phải là JSON object');
  const b = body as Record<string, unknown>;
  const extra = Object.keys(b).find((k) => !['rated_power_kw', 'connectors', 'reason'].includes(k));
  if (extra) throw bad(`trường lạ ${extra}`);
  const reason = connectorAdminReason(b.reason);
  const list = b['connectors'];
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_CONNECTORS_PER_CP)
    throw bad(`connectors phải có từ 1 đến ${MAX_CONNECTORS_PER_CP} súng`);
  const out: SpecsInput['connectors'] = [];
  for (const c of list) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw bad('mỗi súng phải là JSON object');
    const o = c as Record<string, unknown>;
    const extraC = Object.keys(o).find(
      (k) => !['connector_no', 'connector_type', 'max_power_kw'].includes(k),
    );
    if (extraC) throw bad(`trường lạ của súng ${extraC}`);
    const no = o['connector_no'];
    if (!isConnectorNo(no)) throw bad(`connector_no phải từ 1 đến ${MAX_CONNECTORS_PER_CP}`);
    const type = o['connector_type'];
    if (typeof type !== 'string' || !CONNECTOR_TYPES.includes(type as ConnectorType))
      throw bad(`connector_type phải là một trong ${CONNECTOR_TYPES.join(', ')}`);
    if (!('max_power_kw' in o)) throw bad('thiếu max_power_kw (null nếu không rõ)');
    out.push({
      connectorNo: no,
      connectorType: type as ConnectorType,
      maxPowerKw: kw(o['max_power_kw'], 'max_power_kw', true),
    });
  }
  if (new Set(out.map((c) => c.connectorNo)).size !== out.length)
    throw bad('connector_no bị trùng');
  const input: SpecsInput = {
    reason,
    connectors: out.sort((a, b2) => a.connectorNo - b2.connectorNo),
  };
  if ('rated_power_kw' in b) input.ratedPowerKw = kw(b['rated_power_kw'], 'rated_power_kw', true);
  return input;
}

export interface SpecsRouteResult {
  status: number;
  body: unknown;
}

/** Chạy sau RolesGuard('operator_staff'). */
export async function runSpecsRoute(
  chargePointId: string,
  principal: Principal,
  db: Db,
  body: unknown,
): Promise<SpecsRouteResult> {
  if (principal.staffRole !== 'manager')
    return {
      status: 403,
      body: { error: 'manager_only', detail: 'Chỉ quản lý của đơn vị được sửa thông số trụ' },
    };
  if (!principal.operatorId) throw new AuthError(403, 'forbidden');
  try {
    const input = parseSpecsBody(body);
    const result = await updateSpecs(
      db,
      Number(chargePointId),
      Number(principal.operatorId),
      input,
      Number(principal.siteId),
      principal.userId,
    );
    logger.log(
      `specs updated: charge point ${chargePointId} by staff ${principal.userId}: ${result.changes.join('; ') || 'không đổi'}`,
    );
    return { status: 200, body: result.body };
  } catch (error) {
    if (error instanceof SpecsError)
      return { status: error.status, body: { error: error.code, detail: error.message } };
    throw error;
  }
}

async function updateSpecs(
  db: Db,
  id: number,
  operatorId: number,
  input: SpecsInput,
  /** T209 (BR-P58): the manager's one site. */
  siteId: number,
  actorUserId: string,
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM connectors WHERE charge_point_id=${id} ORDER BY id FOR UPDATE`,
    );
    const [cp] = await tx
      .select({
        id: chargePoints.id,
        lifecycle: chargePoints.lifecycle,
        modelId: chargePoints.modelId,
        ratedPowerKw: chargePoints.ratedPowerKw,
        operatorId: sites.operatorId,
        siteId: sites.id,
      })
      .from(chargePoints)
      .innerJoin(sites, eq(sites.id, chargePoints.siteId))
      .where(eq(chargePoints.id, id))
      .for('update', { of: chargePoints })
      .limit(1);
    // Trụ của Operator khác (T209: hay trạm khác) trông như trụ không tồn tại.
    if (!cp || cp.operatorId !== operatorId || cp.siteId !== siteId)
      throw new SpecsError(404, 'charge_point_not_found', `Không có trụ ${id}`);
    if (!EDITABLE_LIFECYCLES.includes(cp.lifecycle))
      throw new SpecsError(409, 'invalid_lifecycle', `Trụ đang ở trạng thái ${cp.lifecycle}`);

    const current = await tx
      .select({
        id: connectors.id,
        connectorNo: connectors.connectorNo,
        connectorType: connectors.connectorType,
        maxPowerKw: connectors.maxPowerKw,
      })
      .from(connectors)
      .where(eq(connectors.chargePointId, cp.id))
      .orderBy(connectors.connectorNo);
    const nos = current.map((c) => c.connectorNo).join(',');
    if (input.connectors.map((c) => c.connectorNo).join(',') !== nos)
      throw bad(`Trụ có súng ${nos}: phải gửi đúng các súng này (không thêm / bớt súng)`);

    const [open] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.chargePointId, cp.id), inArray(sessions.status, [...OPEN_SESSION])))
      .limit(1);
    if (open)
      throw new SpecsError(
        409,
        'session_in_progress',
        'Trụ đang có phiên sạc chưa kết thúc. Chờ phiên xong rồi sửa.',
      );
    const pending = await tx.execute(sql`SELECT 1 FROM driver_charge_intents i
      JOIN connectors c ON c.id=i.connector_id WHERE c.charge_point_id=${cp.id}
      AND i.session_id IS NULL AND i.connector_released_at IS NULL
      AND i.state NOT IN ('rejected','settled','released') LIMIT 1`);
    if (pending.rows.length)
      throw new SpecsError(
        409,
        'session_in_progress',
        'Trụ đang có lệnh bắt đầu sạc. Chờ kết quả rồi sửa.',
      );

    const [model] =
      cp.modelId === null
        ? []
        : await tx
            .select({
              code: chargePointModels.code,
              ratedPowerKw: chargePointModels.ratedPowerKw,
              connectors: chargePointModels.connectors,
            })
            .from(chargePointModels)
            .where(eq(chargePointModels.id, cp.modelId))
            .limit(1);

    const previousRated = cp.ratedPowerKw === null ? null : Number(cp.ratedPowerKw);
    let rated = previousRated;
    if (model) {
      const modelKw = Number(model.ratedPowerKw);
      if (input.ratedPowerKw !== undefined && input.ratedPowerKw !== modelKw)
        throw new SpecsError(
          400,
          'model_mismatch',
          `Trụ model ${model.code}: công suất trụ cố định ${modelKw} kW`,
        );
      if (
        input.connectors.some(
          (c) => c.connectorType !== model.connectors.find((g) => g.no === c.connectorNo)?.type,
        )
      )
        throw new SpecsError(
          400,
          'model_mismatch',
          `Trụ model ${model.code}: đầu nối từng súng phải khớp danh mục`,
        );
      rated = modelKw;
    } else if (input.ratedPowerKw !== undefined) rated = input.ratedPowerKw;

    const over = input.connectors.find(
      (c) => rated !== null && c.maxPowerKw !== null && c.maxPowerKw > rated,
    );
    if (over)
      throw bad(`Súng ${over.connectorNo}: ${over.maxPowerKw} kW vượt công suất trụ ${rated} kW`);

    const changes: string[] = [];
    const now = new Date();
    if (!model && input.ratedPowerKw !== undefined) {
      const before = cp.ratedPowerKw === null ? null : Number(cp.ratedPowerKw);
      if (before !== input.ratedPowerKw) {
        await tx
          .update(chargePoints)
          .set({
            ratedPowerKw: input.ratedPowerKw === null ? null : String(input.ratedPowerKw),
            updatedAt: now,
          })
          .where(eq(chargePoints.id, cp.id));
        changes.push(`kW trụ ${before ?? '—'} → ${input.ratedPowerKw ?? '—'}`);
      }
    }
    for (const next of input.connectors) {
      const prev = current.find((c) => c.connectorNo === next.connectorNo)!;
      const prevKw = prev.maxPowerKw === null ? null : Number(prev.maxPowerKw);
      if (
        prev.connectorType !== next.connectorType ||
        prevKw !== next.maxPowerKw ||
        previousRated !== rated
      ) {
        await tx.insert(connectorAdminEvents).values({
          connectorId: prev.id,
          kind: 'specs_change',
          actorUserId: sql`${actorUserId}::bigint`,
          reason: input.reason,
          before: {
            connector_type: prev.connectorType,
            max_power_kw: prevKw,
            rated_power_kw: previousRated,
          },
          after: {
            connector_type: next.connectorType,
            max_power_kw: next.maxPowerKw,
            rated_power_kw: rated,
          },
          at: now,
        });
      }
      if (prev.connectorType === next.connectorType && prevKw === next.maxPowerKw) continue;
      await tx
        .update(connectors)
        .set({
          connectorType: next.connectorType,
          maxPowerKw: next.maxPowerKw === null ? null : String(next.maxPowerKw),
          updatedAt: now,
        })
        .where(eq(connectors.id, prev.id));
      changes.push(
        `súng ${next.connectorNo}: ${prev.connectorType} ${prevKw ?? '—'} kW → ${next.connectorType} ${next.maxPowerKw ?? '—'} kW`,
      );
    }

    return {
      changes,
      body: {
        charge_point_id: String(cp.id),
        rated_power_kw: rated,
        model_code: model?.code ?? null,
        connectors: input.connectors.map((c) => ({
          connector_no: c.connectorNo,
          connector_type: c.connectorType,
          max_power_kw: c.maxPowerKw,
        })),
      },
    };
  });
}
