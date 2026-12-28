/**
 * Nhật ký thay đổi tài khoản (migration 0060 `admin_audit_events`, chỉ thêm; ADR-0034).
 * Ghi trong cùng transaction với thay đổi, nên thay đổi rollback thì dòng nhật ký cũng không còn.
 * `detail` không bao giờ chứa mật khẩu, mã hay email đầy đủ của người khác.
 */
import type { PoolClient } from 'pg';
import type { Db } from '../db/db.module.js';
import { AuthError } from '../users/auth.js';
import {
  DEFAULT_PAGE_SIZE,
  intParam,
  MAX_PAGE,
  MAX_PAGE_SIZE,
} from '../operator-api/operator-faults.js';

export type AuditAction =
  | 'admin_created'
  | 'staff_created'
  | 'profile_updated'
  | 'role_changed'
  | 'master_granted'
  | 'master_revoked'
  | 'account_locked'
  | 'account_unlocked'
  | 'invite_sent'
  | 'password_set_by_invite'
  | 'password_reset_requested'
  | 'password_reset'
  | 'password_changed'
  | 'password_change_failed'
  | 'rate_limited';

export interface AuditEntry {
  actorUserId: string | null;
  targetUserId: string | null;
  action: AuditAction;
  detail?: Record<string, string | number | boolean | null>;
  ip?: string | null;
}

export async function audit(client: Pick<PoolClient, 'query'>, e: AuditEntry): Promise<void> {
  await client.query(
    `INSERT INTO admin_audit_events (actor_user_id, target_user_id, action, detail, ip)
     VALUES ($1, $2, $3, $4, $5)`,
    [e.actorUserId, e.targetUserId, e.action, e.detail ?? {}, e.ip?.slice(0, 64) ?? null],
  );
}

const KEYS = ['action', 'user_id', 'page', 'page_size'];

/** GET /api/admin/v1/audit-events (Admin chính): mới nhất trước, lọc theo hành động / người. */
export function auditQuery(search: URLSearchParams) {
  const keys = [...search.keys()];
  const action = search.get('action');
  const userId = search.get('user_id');
  const page = intParam(search.get('page'), 1);
  const pageSize = intParam(search.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    keys.some((k) => !KEYS.includes(k)) ||
    new Set(keys).size !== keys.length ||
    (action !== null && !/^[a-z_]{3,40}$/.test(action)) ||
    (userId !== null && !/^[1-9][0-9]{0,18}$/.test(userId)) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  return { action, userId, page, pageSize };
}

export async function listAuditEvents(db: Db, q: ReturnType<typeof auditQuery>) {
  const where = `FROM admin_audit_events e
    LEFT JOIN users a ON a.id = e.actor_user_id LEFT JOIN users t ON t.id = e.target_user_id
    WHERE ($1::text IS NULL OR e.action = $1)
      AND ($2::bigint IS NULL OR e.actor_user_id = $2 OR e.target_user_id = $2)`;
  const params = [q.action, q.userId];
  const total = Number(
    (await db.$client.query<{ n: string }>(`SELECT count(*)::text AS n ${where}`, params)).rows[0]!
      .n,
  );
  const rows = (
    await db.$client.query<{
      id: string;
      action: string;
      detail: Record<string, unknown>;
      ip: string | null;
      created_at: Date;
      actor_id: string | null;
      actor_email: string | null;
      actor_role: string | null;
      target_id: string | null;
      target_email: string | null;
      target_role: string | null;
    }>(
      `SELECT e.id::text AS id, e.action, e.detail, e.ip, e.created_at,
         a.id::text AS actor_id, a.email AS actor_email, a.role::text AS actor_role,
         t.id::text AS target_id, t.email AS target_email, t.role::text AS target_role
       ${where} ORDER BY e.created_at DESC, e.id DESC LIMIT $3 OFFSET $4`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize],
    )
  ).rows;
  // Chỉ nhân sự / Admin hiện email; tài xế không bao giờ xuất hiện ở đây, nhưng che cho chắc (T236).
  const person = (id: string | null, email: string | null, role: string | null) =>
    id ? { id, email: role === 'driver' ? null : email, role } : null;
  return {
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      detail: r.detail,
      ip: r.ip,
      created_at: r.created_at.toISOString(),
      actor: person(r.actor_id, r.actor_email, r.actor_role),
      target: person(r.target_id, r.target_email, r.target_role),
    })),
    total,
    page: q.page,
    page_size: q.pageSize,
  };
}
