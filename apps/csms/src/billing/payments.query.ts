/**
 * T233 (A3) — truy vấn chỉ đọc cho màn "Giao dịch thanh toán" của Admin và trang khách hàng T228:
 * danh sách top-up (lọc), refund mọi trạng thái, sổ cái toàn hệ thống, chi tiết một top-up.
 *
 * Không phải provider Nest: operator-api gọi thẳng với `Db` (như `BillingExceptionsQuery`). Phân
 * trang server, mới nhất trước. Ngày nghiệp vụ `from` / `to` là ngày giờ Việt Nam
 * (`AT TIME ZONE 'Asia/Ho_Chi_Minh'`), không dùng `current_date`.
 */
import type { Db } from '../db/db.module.js';
import {
  driverMatchParams,
  driverMatchSql,
  maskEmail,
  maskName,
  maskPhone,
} from '../users/pii-mask.js';
import {
  REFUND_ROW_COLS,
  REFUND_ROW_FROM,
  refundRowJson,
  type ExceptionDriver,
  type RefundQueueItem,
} from './billing-exceptions.query.js';

export interface PageQuery {
  page: number;
  pageSize: number;
}

/** Khoảng ngày VN, mỗi đầu tuỳ chọn (route đã kiểm `YYYY-MM-DD`, from ≤ to). */
export interface DayRange {
  from?: string;
  to?: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export type InvoiceFilter = 'requested' | 'issued' | 'failed' | 'needs_review' | 'none';

export interface TopUpListFilter extends PageQuery, DayRange {
  /** Trang khách hàng T228: một tài xế. */
  driverId?: string;
  status?: string;
  usedPoints?: boolean;
  invoiceStatus?: InvoiceFilter;
  /**
   * Khớp đúng `gateway_reference` / `gateway_transaction_no`, hoặc tài xế theo `driverMatchSql` (T236:
   * email / SĐT / biển số / UID chính xác, họ tên chứa chuỗi).
   */
  q?: string;
}

export interface TopUpListItem {
  top_up_id: string;
  status: string;
  amount_vnd: number;
  points_redeemed: number;
  points_discount_vnd: number;
  amount_paid_vnd: number;
  gateway_reference: string;
  created_at: string | null;
  completed_at: string | null;
  exception_kind: string | null;
  refund_status: string | null;
  invoice: { status: string; invoice_no: string | null; issued_at: string | null } | null;
}

/** Danh sách toàn hệ thống: thêm mã giao dịch VNPay và tài xế. */
export interface PaymentTopUpItem extends TopUpListItem {
  gateway_transaction_no: string | null;
  driver: ExceptionDriver;
}

export interface RefundListFilter extends PageQuery, DayRange {
  status?: string;
  kind?: string;
}

export interface PaymentRefundItem extends RefundQueueItem {
  completed_at: string | null;
  gateway_refund_no: string | null;
}

export interface LedgerFilter extends PageQuery, DayRange {
  transactionType?: string;
  adjustmentReason?: string;
}

export interface PaymentLedgerItem {
  transaction_id: string;
  entry_no: number;
  transaction_type: string;
  amount_vnd: number;
  balance_after_vnd: number;
  session_id: string | null;
  top_up_id: string | null;
  reservation_id: string | null;
  adjustment_reason: string | null;
  /** Dòng `manual` do T233 ghi: id của `credit_adjustments`. */
  credit_adjustment_id: string | null;
  created_at: string | null;
  driver: ExceptionDriver;
}

type Row = Record<string, unknown>;

const iso = (v: unknown) => (v === null || v === undefined ? null : (v as Date).toISOString());
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
/** T236: các route này chỉ Admin dùng → tài xế luôn ở bản che (pii-mask.ts). */
const driverOf = (r: Row): ExceptionDriver => ({
  driver_id: r['driver_id'] as string,
  full_name: maskName(r['full_name'] as string)!,
  phone_number: maskPhone(r['phone_number'] as string | null),
});

/** `[from 00:00, to + 1 ngày 00:00)` giờ VN trên cột `col`; thêm tham số vào `params`. */
function dayRangeSql(col: string, range: DayRange, params: unknown[]): string[] {
  const out: string[] = [];
  if (range.from) {
    params.push(range.from);
    out.push(`${col} >= ($${params.length}::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`);
  }
  if (range.to) {
    params.push(range.to);
    out.push(`${col} < (($${params.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`);
  }
  return out;
}

const where = (parts: string[]) => (parts.length ? `WHERE ${parts.join(' AND ')}` : '');

/** Trang + tổng (count trên cùng điều kiện, kể cả khi trang vượt cuối). */
async function paged(
  db: Db,
  select: string,
  from: string,
  order: string,
  params: unknown[],
  q: PageQuery,
): Promise<{ rows: Row[]; total: number }> {
  const n = params.length;
  const rows = (
    await db.$client.query<Row>(
      `${select} ${from} ORDER BY ${order} LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize],
    )
  ).rows;
  const total = Number(
    (await db.$client.query<{ n: string }>(`SELECT count(*)::text AS n ${from}`, params)).rows[0]!
      .n,
  );
  return { rows, total };
}

const TOP_UP_COLS = `t.id::text AS id, t.status::text AS status, t.amount_vnd::text AS amount_vnd,
  t.points_redeemed, t.points_discount_vnd::text AS points_discount_vnd,
  t.amount_paid_vnd::text AS amount_paid_vnd, t.gateway_reference, t.gateway_transaction_no,
  t.created_at, t.completed_at, t.exception_kind::text AS exception_kind,
  (SELECT f.status::text FROM refunds f WHERE f.top_up_id = t.id AND f.kind = 'top_up')
    AS refund_status,
  e.status::text AS invoice_status, e.invoice_no, e.issued_at,
  a.driver_id::text AS driver_id, u.full_name, u.phone_number`;

const TOP_UP_FROM = `FROM top_ups t JOIN credit_accounts a ON a.id = t.credit_account_id
  JOIN users u ON u.id = a.driver_id
  LEFT JOIN e_invoices e ON e.top_up_id = t.id`;

function topUpItem(x: Row): TopUpListItem {
  return {
    top_up_id: x['id'] as string,
    status: x['status'] as string,
    amount_vnd: Number(x['amount_vnd']),
    points_redeemed: Number(x['points_redeemed']),
    points_discount_vnd: Number(x['points_discount_vnd']),
    amount_paid_vnd: Number(x['amount_paid_vnd']),
    gateway_reference: x['gateway_reference'] as string,
    created_at: iso(x['created_at']),
    completed_at: iso(x['completed_at']),
    exception_kind: (x['exception_kind'] as string | null) ?? null,
    refund_status: (x['refund_status'] as string | null) ?? null,
    invoice:
      x['invoice_status'] === null
        ? null
        : {
            status: x['invoice_status'] as string,
            invoice_no: (x['invoice_no'] as string | null) ?? null,
            issued_at: iso(x['issued_at']),
          },
  };
}

/**
 * Top-up kèm trạng thái refund `top_up` và hoá đơn (một hoá đơn mỗi top-up). Có `driverId` → trang
 * khách hàng T228 (giữ đúng JSON cũ); không có → màn Giao dịch thanh toán (thêm mã VNPay, tài xế).
 */
export async function listTopUps(
  db: Db,
  f: TopUpListFilter,
): Promise<Page<TopUpListItem | PaymentTopUpItem>> {
  const params: unknown[] = [];
  const cond: string[] = [];
  if (f.driverId !== undefined) {
    params.push(f.driverId);
    cond.push(`a.driver_id = $${params.length}`);
  }
  if (f.status !== undefined) {
    params.push(f.status);
    cond.push(`t.status = $${params.length}::top_up_status`);
  }
  if (f.usedPoints !== undefined)
    cond.push(f.usedPoints ? 't.points_redeemed > 0' : 't.points_redeemed = 0');
  if (f.invoiceStatus === 'none') cond.push('e.id IS NULL');
  else if (f.invoiceStatus !== undefined) {
    params.push(f.invoiceStatus);
    cond.push(`e.status = $${params.length}::e_invoice_status`);
  }
  if (f.q !== undefined) {
    params.push(f.q);
    const p = `$${params.length}`;
    params.push(...driverMatchParams(f.q));
    cond.push(
      `(t.gateway_reference = ${p} OR t.gateway_transaction_no = ${p} OR ${driverMatchSql('u', params.length - 4)})`,
    );
  }
  cond.push(...dayRangeSql('t.created_at', f, params));
  const { rows, total } = await paged(
    db,
    `SELECT ${TOP_UP_COLS}`,
    `${TOP_UP_FROM} ${where(cond)}`,
    't.created_at DESC, t.id DESC',
    params,
    f,
  );
  const items = rows.map((x) =>
    f.driverId !== undefined
      ? topUpItem(x)
      : {
          ...topUpItem(x),
          gateway_transaction_no: (x['gateway_transaction_no'] as string | null) ?? null,
          driver: driverOf(x),
        },
  );
  return { items, total, page: f.page, page_size: f.pageSize };
}

/** Refund mọi trạng thái (màn Giao dịch thanh toán), cùng cột với hàng chờ CSKH `listRefunds`. */
export async function listAllRefunds(
  db: Db,
  f: RefundListFilter,
): Promise<Page<PaymentRefundItem>> {
  const params: unknown[] = [];
  const cond: string[] = [];
  if (f.status !== undefined) {
    params.push(f.status);
    cond.push(`f.status = $${params.length}::refund_status`);
  }
  if (f.kind !== undefined) {
    params.push(f.kind);
    cond.push(`f.kind = $${params.length}::refund_kind`);
  }
  cond.push(...dayRangeSql('f.created_at', f, params));
  const { rows, total } = await paged(
    db,
    `SELECT ${REFUND_ROW_COLS}, f.completed_at, f.gateway_refund_no`,
    `${REFUND_ROW_FROM} ${where(cond)}`,
    'f.created_at DESC, f.id DESC',
    params,
    f,
  );
  return {
    items: rows.map((r) => ({
      ...refundRowJson(r),
      completed_at: iso(r['completed_at']),
      gateway_refund_no: (r['gateway_refund_no'] as string | null) ?? null,
    })),
    total,
    page: f.page,
    page_size: f.pageSize,
  };
}

const LEDGER_COLS = `c.id::text AS id, c.entry_no::text AS entry_no,
  c.transaction_type::text AS transaction_type, c.amount_vnd::text AS amount_vnd,
  c.balance_after_vnd::text AS balance_after_vnd, c.session_id::text AS session_id,
  c.top_up_id::text AS top_up_id, c.reservation_id::text AS reservation_id,
  c.adjustment_reason::text AS adjustment_reason, j.id::text AS credit_adjustment_id, c.created_at,
  a.driver_id::text AS driver_id, u.full_name, u.phone_number`;

const LEDGER_FROM = `FROM credit_transactions c
  JOIN credit_accounts a ON a.id = c.credit_account_id
  JOIN users u ON u.id = a.driver_id
  LEFT JOIN credit_adjustments j ON j.credit_transaction_id = c.id`;

function ledgerItem(r: Row): PaymentLedgerItem {
  return {
    transaction_id: r['id'] as string,
    entry_no: Number(r['entry_no']),
    transaction_type: r['transaction_type'] as string,
    amount_vnd: Number(r['amount_vnd']),
    balance_after_vnd: Number(r['balance_after_vnd']),
    session_id: str(r['session_id']),
    top_up_id: str(r['top_up_id']),
    reservation_id: str(r['reservation_id']),
    adjustment_reason: str(r['adjustment_reason']),
    credit_adjustment_id: str(r['credit_adjustment_id']),
    created_at: iso(r['created_at']),
    driver: driverOf(r),
  };
}

/** Sổ cái toàn hệ thống, mới nhất trước. */
export async function listLedger(db: Db, f: LedgerFilter): Promise<Page<PaymentLedgerItem>> {
  const params: unknown[] = [];
  const cond: string[] = [];
  if (f.transactionType !== undefined) {
    params.push(f.transactionType);
    cond.push(`c.transaction_type = $${params.length}::credit_transaction_type`);
  }
  if (f.adjustmentReason !== undefined) {
    params.push(f.adjustmentReason);
    cond.push(`c.adjustment_reason = $${params.length}::credit_adjustment_reason`);
  }
  cond.push(...dayRangeSql('c.created_at', f, params));
  const { rows, total } = await paged(
    db,
    `SELECT ${LEDGER_COLS}`,
    `${LEDGER_FROM} ${where(cond)}`,
    'c.created_at DESC, c.id DESC',
    params,
    f,
  );
  return { items: rows.map(ledgerItem), total, page: f.page, page_size: f.pageSize };
}

/** Điều kiện "Kiểm tra lại" của `TopUpService.recheckTopUp`, tính ở BE để FE chỉ hiển thị. */
const RECHECK_ELIGIBLE_SQL = `(t.status = 'expired'
  AND t.exception_kind IN ('unresolved_04', 'unresolved_07', 'retry_exhausted')
  AND t.exception_reviewed_at IS NULL)`;

/**
 * Chi tiết một top-up cho trang `/admin/payments/top-ups/:id`: thông tin, lịch sử trạng thái,
 * cổng thanh toán (khoản trễ, lần trả mâu thuẫn), hoá đơn + điều chỉnh, refund, bút toán. null =
 * không có. Đọc trong một snapshot REPEATABLE READ.
 */
export async function topUpDetail(db: Db, topUpId: string) {
  const client = await db.$client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const q = async (sql: string) => (await client.query<Row>(sql, [topUpId])).rows;
    const head = (
      await q(
        `SELECT ${TOP_UP_COLS}, t.expires_at, t.refunded_at, t.late_gateway_ref, t.late_paid_at,
           t.late_amount_vnd::text AS late_amount_vnd, t.late_refunded_at,
           t.exception_reviewed_at, u.email, ${RECHECK_ELIGIBLE_SQL} AS recheck_eligible
         ${TOP_UP_FROM} WHERE t.id = $1`,
      )
    )[0];
    if (!head) {
      await client.query('COMMIT');
      return null;
    }
    const events = await q(
      `SELECT ev.id::text AS id, ev.from_status, ev.to_status, ev.source::text AS source,
         ev.actor_user_id::text AS actor_user_id, au.email AS actor_email, ev.at
       FROM payment_status_events ev LEFT JOIN users au ON au.id = ev.actor_user_id
       WHERE ev.kind = 'top_up' AND ev.ref_id = $1 ORDER BY ev.at, ev.id`,
    );
    const conflicts = await q(
      `SELECT p.id::text AS id, p.gateway_transaction_no, p.amount_vnd::text AS amount_vnd,
         p.paid_at, p.source::text AS source, p.reason::text AS reason, p.created_at,
         p.reviewed_at, p.review_note
       FROM top_up_payment_conflicts p WHERE p.top_up_id = $1 ORDER BY p.created_at, p.id`,
    );
    const invoice = (
      await q(
        `SELECT e.id::text AS id, e.status::text AS status, e.invoice_no,
           e.amount_vnd::text AS amount_vnd, e.vat_amount_vnd::text AS vat_amount_vnd, e.vat_rate,
           e.issued_at, e.last_error_kind::text AS last_error_kind, e.last_error_message, e.created_at
         FROM e_invoices e WHERE e.top_up_id = $1`,
      )
    )[0];
    const adjustments = invoice
      ? await q(
          `SELECT ia.id::text AS id, ia.refund_id::text AS refund_id, ia.status::text AS status,
             ia.adjustment_no, ia.amount_vnd::text AS amount_vnd, ia.created_at
           FROM invoice_adjustments ia JOIN e_invoices e ON e.id = ia.e_invoice_id
           WHERE e.top_up_id = $1 ORDER BY ia.id`,
        )
      : [];
    const refunds = await q(
      `SELECT ${REFUND_ROW_COLS}, f.completed_at, f.gateway_refund_no
       ${REFUND_ROW_FROM} WHERE f.top_up_id = $1 ORDER BY f.created_at, f.id`,
    );
    const refundEvents = await q(
      `SELECT ev.ref_id::text AS refund_id, ev.from_status, ev.to_status, ev.source::text AS source,
         ev.actor_user_id::text AS actor_user_id, au.email AS actor_email, ev.at
       FROM payment_status_events ev LEFT JOIN users au ON au.id = ev.actor_user_id
       WHERE ev.kind = 'refund' AND ev.ref_id IN (SELECT id FROM refunds WHERE top_up_id = $1)
       ORDER BY ev.at, ev.id`,
    );
    const ledger = await q(`SELECT ${LEDGER_COLS} ${LEDGER_FROM} WHERE c.top_up_id = $1
      ORDER BY c.created_at, c.id`);
    await client.query('COMMIT');
    const event = (e: Row) => ({
      from_status: (e['from_status'] as string | null) ?? null,
      to_status: e['to_status'] as string,
      source: e['source'] as string,
      actor: e['actor_user_id']
        ? { id: e['actor_user_id'] as string, email: e['actor_email'] as string }
        : null,
      at: iso(e['at']),
    });
    return {
      top_up: {
        ...topUpItem(head),
        gateway_transaction_no: (head['gateway_transaction_no'] as string | null) ?? null,
        driver: { ...driverOf(head), email: maskEmail(head['email'] as string)! },
        expires_at: iso(head['expires_at']),
        refunded_at: iso(head['refunded_at']),
        exception_reviewed_at: iso(head['exception_reviewed_at']),
        late_payment:
          head['late_gateway_ref'] === null
            ? null
            : {
                gateway_transaction_no: head['late_gateway_ref'] as string,
                amount_vnd: Number(head['late_amount_vnd']),
                paid_at: iso(head['late_paid_at']),
                refunded_at: iso(head['late_refunded_at']),
              },
      },
      recheck_eligible: head['recheck_eligible'] === true,
      status_events: events.map(event),
      payment_conflicts: conflicts.map((p) => ({
        id: p['id'] as string,
        gateway_transaction_no: p['gateway_transaction_no'] as string,
        amount_vnd: Number(p['amount_vnd']),
        paid_at: iso(p['paid_at']),
        source: p['source'] as string,
        reason: p['reason'] as string,
        created_at: iso(p['created_at']),
        reviewed_at: iso(p['reviewed_at']),
        review_note: (p['review_note'] as string | null) ?? null,
      })),
      invoice: invoice
        ? {
            id: invoice['id'] as string,
            status: invoice['status'] as string,
            invoice_no: (invoice['invoice_no'] as string | null) ?? null,
            amount_vnd: Number(invoice['amount_vnd']),
            vat_amount_vnd: Number(invoice['vat_amount_vnd']),
            vat_rate: Number(invoice['vat_rate']),
            issued_at: iso(invoice['issued_at']),
            last_error_kind: (invoice['last_error_kind'] as string | null) ?? null,
            last_error_message: (invoice['last_error_message'] as string | null) ?? null,
            created_at: iso(invoice['created_at']),
            adjustments: adjustments.map((a) => ({
              id: a['id'] as string,
              refund_id: a['refund_id'] as string,
              status: a['status'] as string,
              adjustment_no: a['adjustment_no'] === null ? null : Number(a['adjustment_no']),
              amount_vnd: Number(a['amount_vnd']),
              created_at: iso(a['created_at']),
            })),
          }
        : null,
      refunds: refunds.map((r) => ({
        ...refundRowJson(r),
        completed_at: iso(r['completed_at']),
        gateway_refund_no: (r['gateway_refund_no'] as string | null) ?? null,
        status_events: refundEvents.filter((e) => e['refund_id'] === r['refund_id']).map(event),
      })),
      ledger_entries: ledger.map(ledgerItem),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
