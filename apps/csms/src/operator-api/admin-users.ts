/**
 * T161 — `GET /api/admin/v1/users` (contract §3.8, OpenAPI `listUsers`, UC-ADM-01 / UC-ADM-04)
 * behind RolesGuard `admin`: user accounts as `UserAccountPage`. Built now for the driver picker of
 * screen 30 (RFID Cards: `?role=driver&account_status=active&q=…`); the other routes of §3.8
 * (create, update, role, lock / unlock) stay planned (Trí).
 * Filters (all optional, each at most once, others → 400): `role` (T228: also `staff_all`),
 * `account_status`,
 * `operator_id` (staff of that Operator), `q` (2–100 characters: email or name contains it,
 * case-insensitive, `%` `_` `\` literal — or, added for T161, the phone number equals it after
 * BE-30 normalisation), `page`, `page_size` (1–100, default 50). Newest account first.
 * T236: a DRIVER row is masked (`presentUser`) and matches `q` only by exact email / phone / plate /
 * RFID UID or part of the name (`driverMatchSql`); staff / admin rows keep the rule above.
 */
import { orderBy, takeSort } from './list-sort.js';
import type { Db } from '../db/db.module.js';
import { normalizePhoneNumber } from '../driver/phone-number.js';
import { chargeTransaction } from '../sessions/charge-sql.js';
import { AuthError } from '../users/auth.js';
import {
  driverMatchParams,
  driverMatchSql,
  escapeLike,
  maskEmail,
  maskName,
  maskPhone,
} from '../users/pii-mask.js';
import { DEFAULT_PAGE_SIZE, intParam, MAX_PAGE, MAX_PAGE_SIZE } from './operator-faults.js';

const KEYS = ['role', 'account_status', 'operator_id', 'q', 'page', 'page_size'];
/** T228: `staff_all` = operator_staff or admin (the staff screen, no drivers). */
const ROLES = ['driver', 'operator_staff', 'admin', 'staff_all'];
const STATUSES = ['active', 'suspended', 'closed'];

export interface UserSearch {
  sort: string | null;
  role: string | null;
  accountStatus: string | null;
  operatorId: string | null;
  q: string | null;
  page: number;
  pageSize: number;
}

export interface UserRow {
  id: string;
  email: string;
  full_name: string;
  phone_number: string | null;
  role: string;
  account_status: string;
  operator_id: string | null;
  legal_name: string | null;
  /** T209 → T270: trạm ưu tiên (mặc định khi chưa chọn `X-Site-Id`); null = chưa có / không phải nhân sự. Danh sách đầy đủ ở `sites`. */
  site_id: string | null;
  site_code: string | null;
  /** T246: mọi trạm tài khoản đang phụ trách (`sites.operator_user_id`), theo mã trạm. */
  sites: { site_id: string; site_code: string; site_name: string }[];
  created_at: Date;
  /** ADR-0035: Admin chính (null khi không phải Admin). */
  is_master: boolean | null;
  /** ADR-0035: đã đăng nhập thành công lần đầu (false = chờ kích hoạt). */
  activated: boolean;
}

/** Matches `rest` (path after /api/admin/v1) and checks the query; null if it is another route. */
const USER_SORT = {
  created_at: 'u.created_at',
  account_status: 'u.account_status',
  role: 'u.role',
  site_code: 'st.site_code',
};
/** Tài khoản nhân sự không che nên sắp theo tên / email được; danh sách có tài xế thì không (T236). */
const STAFF_SORT = { ...USER_SORT, full_name: 'u.full_name', email: 'u.email' };
const STAFF_ROLES = ['staff_all', 'operator_staff', 'admin'];

export function matchUsersRoute(rest: string, search: URLSearchParams): UserSearch | null {
  if (rest !== '/users') return null;
  const { rest: query, sort } = takeSort(
    search,
    STAFF_ROLES.includes(search.get('role') ?? '') ? STAFF_SORT : USER_SORT,
  );
  const keys = [...query.keys()];
  const role = query.get('role');
  const accountStatus = query.get('account_status');
  const operatorId = query.get('operator_id');
  const q = query.has('q') ? query.get('q')!.trim() : null;
  const page = intParam(query.get('page'), 1);
  const pageSize = intParam(query.get('page_size'), DEFAULT_PAGE_SIZE);
  if (
    keys.some((k) => !KEYS.includes(k)) ||
    new Set(keys).size !== keys.length ||
    (role !== null && !ROLES.includes(role)) ||
    (accountStatus !== null && !STATUSES.includes(accountStatus)) ||
    (operatorId !== null && !/^[1-9][0-9]{0,18}$/.test(operatorId)) ||
    (q !== null && ([...q].length < 2 || [...q].length > 100)) ||
    !(page >= 1 && page <= MAX_PAGE) ||
    !(pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)
  )
    throw new AuthError(400, 'invalid_input');
  return { role, accountStatus, operatorId, q, page, pageSize, sort };
}

/**
 * ADR-0035: who is looking. A plain Admin sees Operator staff, drivers and their own account, never
 * another Admin; the master Admin sees everyone.
 */
export interface UserViewer {
  userId: string;
  isMaster: boolean;
}

export async function searchUsers(db: Db, s: UserSearch, viewer: UserViewer) {
  const params = [
    s.role,
    s.accountStatus,
    s.operatorId,
    s.q === null ? null : '%' + escapeLike(s.q) + '%',
    s.q === null ? null : normalizePhoneNumber(s.q),
    ...(s.q === null ? [null, null, null, null, null] : driverMatchParams(s.q)),
    viewer.isMaster,
    viewer.userId,
  ];
  const where = `${USER_FROM}
    WHERE ($1::text IS NULL OR u.role::text=$1
           OR ($1='staff_all' AND u.role IN ('operator_staff','admin')))
      AND ($2::text IS NULL OR u.account_status::text=$2)
      AND ($3::bigint IS NULL OR os.operator_id=$3)
      AND ($4::text IS NULL
           OR (u.role<>'driver' AND (u.full_name ILIKE $4 ESCAPE E'\\\\' OR u.email ILIKE $4 ESCAPE E'\\\\'
               OR ($5::text IS NOT NULL AND u.phone_number=$5)))
           OR (u.role='driver' AND ${driverMatchSql('u', 6)}))
      AND ($11::boolean OR u.role<>'admin' OR u.id=$12::bigint)`;
  return chargeTransaction(db, async (client) => {
    // total and items from one snapshot, like the RFID list.
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const total = Number(
      (await client.query<{ n: string }>('SELECT count(*)::text AS n' + where, params)).rows[0]!.n,
    );
    const rows = (
      await client.query<UserRow>(
        USER_COLUMNS + where + ` ORDER BY ${orderBy(s.sort, 'u.id DESC')} LIMIT $13 OFFSET $14`,
        [...params, s.pageSize, (s.page - 1) * s.pageSize],
      )
    ).rows;
    return {
      items: rows.map(presentUser),
      total,
      page: s.page,
      page_size: s.pageSize,
    };
  });
}

/** Columns and joins of one `UserAccount` (OpenAPI), shared with the account actions (FE-19). */
export const USER_COLUMNS = `SELECT u.id::text AS id,u.email,u.full_name,u.phone_number,u.role::text AS role,
  u.account_status::text AS account_status,o.id::text AS operator_id,o.legal_name,
  os.site_id::text AS site_id,st.site_code,u.created_at,
  coalesce((SELECT json_agg(json_build_object('site_id',a.id::text,'site_code',a.site_code,
    'site_name',a.site_name) ORDER BY a.site_code) FROM sites a WHERE a.operator_user_id=u.id),
    '[]'::json) AS sites,
  adm.is_master,(u.activated_at IS NOT NULL) AS activated`;
export const USER_FROM = ` FROM users u
  LEFT JOIN operator_staff os ON os.user_id=u.id LEFT JOIN operators o ON o.id=os.operator_id
  LEFT JOIN sites st ON st.id=os.site_id LEFT JOIN admins adm ON adm.user_id=u.id`;

/** T236: a driver account is masked (name, email, phone); staff / admin accounts are not. */
export function presentUser(r: UserRow) {
  const driver = r.role === 'driver';
  return {
    id: r.id,
    email: driver ? maskEmail(r.email)! : r.email,
    full_name: driver ? maskName(r.full_name)! : r.full_name,
    phone_number: driver ? maskPhone(r.phone_number) : r.phone_number,
    role: r.role,
    account_status: r.account_status,
    operator: r.operator_id ? { id: r.operator_id, legal_name: r.legal_name } : null,
    site_id: r.site_id,
    site_code: r.site_code,
    sites: driver ? [] : r.sites,
    created_at: r.created_at.toISOString(),
    // ADR-0035: chỉ tài khoản nhân sự / Admin có hai trường này ý nghĩa; tài xế luôn false.
    is_master: r.role === 'admin' && r.is_master === true,
    activated: driver ? true : r.activated,
  };
}
