/**
 * T236 — Admin xem đầy đủ thông tin cá nhân của một tài xế, có lý do và ghi nhật ký (phương án b).
 * RolesGuard `admin` (router chặn Operator / tài xế trước khi tới đây), dưới /api/admin/v1:
 *   POST /users/{userId}/pii-reveal       { fields: [...], reason } → đúng các trường được xin
 *   GET  /users/{userId}/pii-access-log   ?page&page_size → nhật ký xem, mới nhất trước
 *
 * Mọi route Operator / Admin khác chỉ trả bản che (users/pii-mask.ts); đây là đường duy nhất ra bản
 * đầy đủ. Dòng `pii_access_log` ghi CÙNG transaction với lúc đọc: không có lần xem nào không để lại
 * dấu vết. Router gửi mọi JSON với `Cache-Control: no-store`. Không ghi giá trị PII vào log ứng dụng.
 */
import { isDatabaseId } from '../db/database-id.js';
import type { Db } from '../db/db.module.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

export const PII_FIELDS = [
  'full_name',
  'email',
  'phone_number',
  'plate_numbers',
  'rfid_uids',
] as const;
type PiiField = (typeof PII_FIELDS)[number];
const REASON_MIN = 10;
const REASON_MAX = 500;

export type PiiRoute =
  | { kind: 'reveal'; userId: string }
  | { kind: 'log'; userId: string; page: number; pageSize: number };

const PATH = /^\/users\/([1-9][0-9]{0,18})\/(pii-reveal|pii-access-log)$/;

/** `rest` = path after /api/admin/v1; null if it is another route. Checks the query (400). */
export function matchPiiRoute(rest: string, query: URLSearchParams): PiiRoute | null {
  const m = PATH.exec(rest);
  if (!m) return null;
  const keys = [...query.keys()];
  if (m[2] === 'pii-reveal') {
    if (keys.length) throw new AuthError(400, 'invalid_input');
    if (!isDatabaseId(m[1])) throw new AuthError(404, 'not_found');
    return { kind: 'reveal', userId: m[1]! };
  }
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    keys.some((k) => k !== 'page' && k !== 'page_size') ||
    new Set(keys).size !== keys.length ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  if (!isDatabaseId(m[1])) throw new AuthError(404, 'not_found');
  return { kind: 'log', userId: m[1]!, page, pageSize };
}

export const piiRouteMethod = (r: PiiRoute) => (r.kind === 'reveal' ? 'POST' : 'GET');

function invalid(): never {
  throw new AuthError(400, 'invalid_input');
}

/** `{ fields, reason }`, không khoá lạ; `fields` khác rỗng, không lặp; `reason` 10–500 sau trim. */
export function parseReveal(body: Record<string, unknown>): { fields: PiiField[]; reason: string } {
  if (Object.keys(body).some((k) => k !== 'fields' && k !== 'reason')) invalid();
  const fields = body['fields'];
  const reason = body['reason'];
  if (
    !Array.isArray(fields) ||
    !fields.length ||
    fields.some((f) => !(PII_FIELDS as readonly unknown[]).includes(f)) ||
    new Set(fields).size !== fields.length ||
    typeof reason !== 'string'
  )
    invalid();
  const trimmed = reason.trim();
  // Đếm code point như CHECK char_length của 0051.
  const n = [...trimmed].length;
  if (n < REASON_MIN || n > REASON_MAX) invalid();
  return { fields: fields as PiiField[], reason: trimmed };
}

export async function runPiiRoute(
  db: Db,
  route: PiiRoute,
  adminUserId: string,
  body?: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  if (route.kind === 'reveal') {
    const req = parseReveal(body ?? {});
    return { status: 200, body: await reveal(db, route.userId, adminUserId, req) };
  }
  return { status: 200, body: await accessLog(db, route) };
}

async function reveal(
  db: Db,
  userId: string,
  adminUserId: string,
  req: { fields: PiiField[]; reason: string },
) {
  return chargeTransaction(db, async (c) => {
    const user = (
      await c.query<{ full_name: string; email: string; phone_number: string | null }>(
        `SELECT full_name, email, phone_number FROM users WHERE id = $1 AND role = 'driver'`,
        [userId],
      )
    ).rows[0];
    if (!user) throw new AuthError(404, 'not_found');
    const log = (
      await c.query<{ id: string; created_at: Date }>(
        `INSERT INTO pii_access_log (admin_user_id, driver_user_id, fields, reason)
         VALUES ($1, $2, $3::text[], $4) RETURNING id::text AS id, created_at`,
        [adminUserId, userId, req.fields, req.reason],
      )
    ).rows[0]!;
    const out: Record<string, unknown> = { driver_id: userId };
    for (const f of req.fields) {
      if (f === 'plate_numbers')
        out[f] = (
          await c.query<{ vehicle_id: string; plate_number: string; removed_at: Date | null }>(
            `SELECT id::text AS vehicle_id, plate_number, removed_at FROM vehicles
             WHERE driver_id = $1 ORDER BY id DESC`,
            [userId],
          )
        ).rows.map((v) => ({ ...v, removed_at: v.removed_at?.toISOString() ?? null }));
      else if (f === 'rfid_uids')
        out[f] = (
          await c.query<{ card_id: string; card_identifier: string }>(
            `SELECT id::text AS card_id, card_identifier FROM rfid_cards
             WHERE driver_id = $1 ORDER BY id DESC`,
            [userId],
          )
        ).rows;
      else out[f] = user[f];
    }
    out['access_log'] = { id: log.id, created_at: log.created_at.toISOString() };
    return out;
  });
}

async function accessLog(db: Db, r: Extract<PiiRoute, { kind: 'log' }>) {
  return chargeTransaction(db, async (c) => {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const user = await c.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'driver'`, [r.userId]);
    if (!user.rowCount) throw new AuthError(404, 'not_found');
    const total = Number(
      (
        await c.query<{ n: string }>(
          'SELECT count(*)::text AS n FROM pii_access_log WHERE driver_user_id = $1',
          [r.userId],
        )
      ).rows[0]!.n,
    );
    const rows = (
      await c.query<{
        id: string;
        admin_id: string;
        admin_email: string;
        fields: string[];
        reason: string;
        created_at: Date;
      }>(
        `SELECT l.id::text AS id, a.id::text AS admin_id, a.email AS admin_email, l.fields, l.reason,
           l.created_at
         FROM pii_access_log l JOIN users a ON a.id = l.admin_user_id
         WHERE l.driver_user_id = $1 ORDER BY l.created_at DESC, l.id DESC LIMIT $2 OFFSET $3`,
        [r.userId, r.pageSize, (r.page - 1) * r.pageSize],
      )
    ).rows;
    return {
      items: rows.map((x) => ({
        id: x.id,
        admin: { id: x.admin_id, email: x.admin_email },
        fields: x.fields,
        reason: x.reason,
        created_at: x.created_at.toISOString(),
      })),
      total,
      page: r.page,
      page_size: r.pageSize,
    };
  });
}
