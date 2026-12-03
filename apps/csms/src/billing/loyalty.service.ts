/**
 * LoyaltyService — sổ cái điểm thưởng (T32 Phần 3: `earnForSession`; Phần 4: phần nạp tiền).
 *
 * `earnForSession` làm đúng những gì `charge-settlement.service.ts` của WP3 đang làm bằng SQL thô
 * (tạo loyalty account khi thiếu, `entry_no = max + 1`, `expires_at = now() + N tháng`, cập nhật
 * `points_balance`), để WP3 thay bằng lời gọi này (D9). Khác WP3: gọi lặp cùng phiên trả dòng cũ
 * thay vì để unique `loyalty_transactions_one_earn_per_session` ném 23505.
 *
 * Phần 4 (D3, D11; BR-P35–P37): `quoteRedemption`, `redeemForTopUp`, `restoreForTopUp`,
 * `expireDueForAccount`. T149: `summary`, `history` (chỉ đọc, cho route app `GET /loyalty*`). Điểm tính theo lô earn (`loyalty-lots.ts`): mỗi dòng redeem / restore /
 * expire ghi đúng một lô và mang `expires_at` của lô đó, **copy bằng SQL** từ dòng earn của lô (JS
 * `Date` mất phần µs). Bất biến `points_balance = Σ points ≥ 0` được kiểm dưới khoá trước khi ghi.
 *
 * Chạy trong transaction của bên gọi, không tự BEGIN. Khoá `loyalty_accounts` → gọi **sau**
 * `CreditLedgerService.post` (thứ tự khoá `top_ups` → `credit_accounts` → `loyalty_accounts`).
 * Lỗi nghiệp vụ ném trước mọi câu ghi.
 *
 * Phần 13 (D11): `expireDue` lặp qua các tài khoản, mỗi tài khoản một transaction riêng (ngoại lệ
 * duy nhất tự BEGIN, cần `DB`); việc nền `loyalty-expire` gọi nó mỗi vòng quét của
 * `BackgroundWorkRunner`.
 */
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DB, Db } from '../db/db.module.js';
import { BackgroundWork, BackgroundWorkRunner } from './background-work.js';
import {
  LedgerEntryExists,
  LedgerPostRejected,
  LoyaltyAccountNotFound,
  LoyaltyLedgerCorrupt,
} from './billing-errors.js';
import type { LedgerClient } from './credit-ledger.service.js';
import {
  computeQuote,
  EXPIRING_SOON_DAYS,
  LotPart,
  lotsExpiringBy,
  loyaltyTotals,
  LoyaltyRow,
  LoyaltyTransactionType,
  planExpiry,
  planRedeem,
  planRestore,
  planReversal,
  pointsExpiringBy,
  pointsToReverse,
  Quote,
  replayLots,
  validateQuoteInput,
} from './loyalty-lots.js';
import { LOYALTY_POLICY, LoyaltyPolicy } from './loyalty-policy.config.js';

export interface EarnResult {
  id: number;
  entryNo: number;
  /** false = phiên đã có dòng earn từ trước, không ghi gì thêm. */
  created: boolean;
}

/** Một dòng loyalty vừa ghi (hoặc dòng cũ khi gọi lặp). */
export interface LoyaltyEntry {
  id: number;
  entryNo: number;
  type: LoyaltyTransactionType;
  points: number;
  expiresAt: Date | null;
}

export interface RedeemResult {
  /** false = top-up không dùng điểm, hoặc đã trừ từ trước (`entries` là dòng cũ). */
  created: boolean;
  redeemedPoints: number;
  /** Điểm thiếu lúc cộng tiền (đã hết hạn / bị top-up khác tiêu), ghi bằng `adjust` 0 (D3 ⊕). */
  shortfallPoints: number;
  entries: LoyaltyEntry[];
}

export interface RestoreResult {
  /** false = không còn gì để trả (chưa redeem, hoặc đã trả). */
  created: boolean;
  restoredPoints: number;
  /** Điểm của lô đã hết hạn bị expire ngay sau khi trả (câu c, D11). */
  expiredPoints: number;
  entries: LoyaltyEntry[];
}

export interface ExpireResult {
  expiredPoints: number;
  entries: LoyaltyEntry[];
}

/** Tỉ lệ đảo điểm của một lần sửa số tiền phiên (T151, BR-P37). */
export interface SessionReversalShare {
  /** |session_debit| của phiên. */
  debitVnd: number;
  /** Tổng đã sửa của phiên sau lần này. */
  correctedAfterVnd: number;
  /** Σ (points_reversed + points_not_reversed) của các lần sửa trước. */
  priorHandled: number;
}

export interface SessionReversalResult {
  /** Điểm earn của phiên (0 khi không có dòng earn). */
  pointsEarned: number;
  reversed: number;
  /** Phần cần trừ mà tài khoản không còn điểm sống: bỏ qua, không để điểm âm. */
  notReversed: number;
  entries: LoyaltyEntry[];
}

/** Tên việc nền hết hạn điểm (Phần 13, D11). */
export const LOYALTY_EXPIRE_WORK = 'loyalty-expire';

/** Kết quả một lượt `expireDue`. */
export interface ExpireDueResult {
  /** Số tài khoản đã ghi ít nhất một dòng `expire`. */
  accounts: number;
  points: number;
  /** Số dòng `expire` đã ghi (mỗi lô một dòng). */
  lots: number;
  /** Đang bị khoá (lượt / luồng khác giữ) hoặc vừa `closed`: vòng quét sau bắt lại. */
  skipped: number;
  /** Lỗi (vd. `LoyaltyLedgerCorrupt`), đã rollback. */
  failed: number;
}

/** Không khoá `credit_accounts`: chỉ đọc (thứ tự khoá `credit_accounts` → `loyalty_accounts`). */
const NOT_CLOSED = `NOT EXISTS (SELECT 1 FROM credit_accounts c
  WHERE c.driver_id = a.driver_id AND c.status = 'closed')`;

/** Tóm tắt điểm cho màn Loyalty (T149, UC-PAY-04, SRS màn hình 15). */
export interface LoyaltySummary {
  /** `none` = tài xế chưa có `loyalty_accounts` (đọc không tạo). */
  status: 'none' | 'active';
  /** = `livePoints` (cùng số với `points_available` của quote top-up). */
  pointsAvailable: number;
  pointsExpiringSoon: number;
  expiringWithinDays: number;
  /** Lô còn sống hết hạn trong cửa sổ, sắp hạn tăng dần; `points` = phần còn lại của lô. */
  expiringSoon: { expiresAt: Date; points: number }[];
  pointsEarnedTotal: number;
  pointsRedeemedTotal: number;
  asOf: Date;
}

/** Một dòng `loyalty_transactions` thô cho lịch sử (T149); id dạng chuỗi như DB trả. */
export interface LoyaltyHistoryRow {
  id: string;
  entryNo: number;
  type: LoyaltyTransactionType;
  points: number;
  expiresAt: Date | null;
  sessionId: string | null;
  topUpId: string | null;
  createdAt: Date;
}

const DAY_MS = 86_400_000;

interface RawRow {
  entry_no: string;
  transaction_type: LoyaltyTransactionType;
  points: string;
  expires_at: Date | null;
  top_up_id: string | null;
  lot_id: string | null;
}

interface EntryRow {
  id: string;
  entry_no: string;
  transaction_type: LoyaltyTransactionType;
  points: string;
  expires_at: Date | null;
}

const nullableNumber = (v: string | null) => (v === null ? null : Number(v));

const toEntry = (r: EntryRow): LoyaltyEntry => ({
  id: Number(r.id),
  entryNo: Number(r.entry_no),
  type: r.transaction_type,
  points: Number(r.points),
  expiresAt: r.expires_at,
});

/** Trạng thái tài khoản đã khoá + sổ đã đọc trong cùng transaction. */
interface Locked {
  accountId: number;
  rows: LoyaltyRow[];
}

@Injectable()
export class LoyaltyService implements BackgroundWork, OnModuleInit {
  readonly name = LOYALTY_EXPIRE_WORK;
  private readonly logger = new Logger(LoyaltyService.name);

  constructor(
    @Inject(LOYALTY_POLICY) private readonly policy: LoyaltyPolicy,
    // Chỉ `expireDue` / việc nền cần; các hàm khác chạy trên client của bên gọi.
    @Optional() @Inject(DB) private readonly db?: Db,
    @Optional() private readonly runner?: BackgroundWorkRunner,
  ) {}

  /** Luôn đăng ký, kể cả khi `BILLING_WORKER_ENABLED=false` (billing/CLAUDE.md). */
  onModuleInit(): void {
    this.runner?.register(this);
  }

  /** Việc nền `loyalty-expire`: mỗi vòng quét (D11, Phần 13). Chỉ đếm tài khoản đã ghi expire. */
  async runDue(limit: number, signal: AbortSignal): Promise<number> {
    return (await this.expireDue(undefined, limit, signal)).accounts;
  }

  /**
   * Ghi `expire` cho phần còn sống của các lô đã hết hạn tới `now` (mặc định `now()` của DB), tối đa
   * `limit` tài khoản, bỏ qua tài khoản có `credit_accounts.status = 'closed'` (D11, CD-2).
   *
   * Chọn: tài khoản có Σ points > 0 trên các dòng `expires_at <= now`. Mỗi dòng earn / redeem /
   * restore / expire theo hạn mang `expires_at` của đúng một lô, nên Σ theo lô = phần còn lại (≥ 0);
   * lô đã expire xong có Σ = 0, không bị chọn lại. Dòng `expire` lúc đóng tài khoản (`expires_at`
   * NULL, D6 g) làm Σ này sai, nhưng chỉ có ở tài khoản `closed`, đã bị loại.
   *
   * Mỗi tài khoản một transaction: `FOR UPDATE SKIP LOCKED` (đang bận → bỏ qua, vòng sau bắt lại)
   * rồi `expireDueForAccount` phát lại sổ **dưới khoá**, nên hai lượt / hai instance chạy chồng không
   * trừ hai lần. Lỗi một tài khoản → rollback, log, chạy tiếp.
   */
  async expireDue(now?: Date, limit = 100, signal?: AbortSignal): Promise<ExpireDueResult> {
    if (!this.db) throw new Error('loyalty_expire_missing_db');
    const pool = this.db.$client;
    const asOf = now ?? (await this.dbNow(pool));
    const ids = (
      await pool.query<{ id: string }>(
        `SELECT t.loyalty_account_id AS id
         FROM loyalty_transactions t JOIN loyalty_accounts a ON a.id = t.loyalty_account_id
         WHERE t.expires_at <= $1 AND ${NOT_CLOSED}
         GROUP BY t.loyalty_account_id HAVING sum(t.points) > 0
         ORDER BY t.loyalty_account_id LIMIT $2`,
        [asOf, limit],
      )
    ).rows.map((r) => Number(r.id));

    const res: ExpireDueResult = { accounts: 0, points: 0, lots: 0, skipped: 0, failed: 0 };
    for (const id of ids) {
      if (signal?.aborted) break;
      try {
        const r = await this.inTransaction(async (tx) => {
          const got = await tx.query(
            `SELECT a.id FROM loyalty_accounts a WHERE a.id = $1 AND ${NOT_CLOSED}
             FOR UPDATE SKIP LOCKED`,
            [id],
          );
          return got.rowCount ? this.expireDueForAccount(tx, id, asOf) : null;
        });
        if (!r) {
          res.skipped++;
        } else if (r.entries.length) {
          res.accounts++;
          res.points += r.expiredPoints;
          res.lots += r.entries.length;
          this.log('log', 'loyalty_expired', {
            loyalty_account_id: id,
            points: r.expiredPoints,
            lots: r.entries.length,
          });
        }
      } catch (err) {
        res.failed++;
        this.log('error', 'loyalty_expire_failed', { loyalty_account_id: id, error: String(err) });
      }
    }
    if (res.accounts > 0) this.log('log', 'loyalty_expire_run', { ...res });
    return res;
  }

  /**
   * Ghi điểm `earn` cho một phiên sạc (một lần cho mỗi phiên).
   *
   * @param points số nguyên ≥ 0 (0 vẫn ghi dòng, như WP3: `charging_statements.loyalty_entry_id`
   *   bắt buộc).
   * @throws LedgerPostRejected `invalid_amount` | `reference_mismatch` (phiên không thuộc tài xế) |
   *   `account_closed` (ví đã đóng, D6: tài khoản đóng không nhận điểm; settlement bắt lỗi này).
   * @throws LedgerEntryExists dòng earn của phiên nằm ở tài khoản khác (dữ liệu lệch).
   */
  async earnForSession(
    tx: LedgerClient,
    driverId: number,
    sessionId: number,
    points: number,
  ): Promise<EarnResult> {
    if (!Number.isSafeInteger(points) || points < 0) {
      throw new LedgerPostRejected('invalid_amount');
    }
    const owned = await tx.query('SELECT 1 FROM sessions WHERE id=$1 AND driver_id=$2', [
      sessionId,
      driverId,
    ]);
    if (!owned.rowCount) throw new LedgerPostRejected('reference_mismatch');
    // T162 (D6): chỉ đọc `credit_accounts` (bên gọi — settlement — đã khoá ví trước).
    const closed = await tx.query(
      "SELECT 1 FROM credit_accounts WHERE driver_id=$1 AND status='closed'",
      [driverId],
    );
    if (closed.rowCount) throw new LedgerPostRejected('account_closed');

    await tx.query(
      'INSERT INTO loyalty_accounts(driver_id) VALUES($1) ON CONFLICT (driver_id) DO NOTHING',
      [driverId],
    );
    const accountId = Number(
      (
        await tx.query<{ id: string }>(
          'SELECT id FROM loyalty_accounts WHERE driver_id=$1 FOR UPDATE',
          [driverId],
        )
      ).rows[0]!.id,
    );

    const existing = (
      await tx.query<{ id: string; entry_no: string; loyalty_account_id: string }>(
        `SELECT id,entry_no,loyalty_account_id FROM loyalty_transactions
         WHERE session_id=$1 AND transaction_type='earn'`,
        [sessionId],
      )
    ).rows[0];
    if (existing) {
      const found = { id: Number(existing.id), entryNo: Number(existing.entry_no) };
      if (Number(existing.loyalty_account_id) !== accountId) {
        throw new LedgerEntryExists(found, 'loyalty_transactions_one_earn_per_session');
      }
      return { ...found, created: false };
    }

    const row = (
      await tx.query<{ id: string; entry_no: string }>(
        `INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,expires_at,session_id)
         SELECT $1,coalesce(max(entry_no),0)+1,'earn',$2,now()+make_interval(months => $3),$4
         FROM loyalty_transactions WHERE loyalty_account_id=$1 RETURNING id,entry_no`,
        [accountId, points, this.policy.pointsExpiryMonths, sessionId],
      )
    ).rows[0]!;
    await tx.query(
      'UPDATE loyalty_accounts SET points_balance=points_balance+$2,updated_at=now() WHERE id=$1',
      [accountId, points],
    );
    return { id: Number(row.id), entryNo: Number(row.entry_no), created: true };
  }

  /**
   * Báo giá dùng điểm cho top-up (BR-P35). Chỉ đọc, không khoá, không trừ: số thật trừ lúc cộng
   * tiền (`redeemForTopUp`), thiếu thì ghi `adjust` (D3 ⊕). Chỉ tính điểm còn sống lúc `asOf`.
   *
   * @param opts.requestedPoints bỏ trống = dùng tối đa (min(điểm sống, trần 50 %)).
   * @param opts.asOf mặc định `now()` của DB.
   * @throws RedemptionRejected
   */
  async quoteRedemption(
    exec: LedgerClient,
    driverId: number,
    amountVnd: number,
    opts: { requestedPoints?: number; asOf?: Date } = {},
  ): Promise<Quote> {
    validateQuoteInput(amountVnd, opts.requestedPoints);
    const live = await this.livePoints(exec, driverId, opts.asOf);
    return computeQuote(live, amountVnd, opts.requestedPoints);
  }

  /**
   * Điểm còn sống của tài xế lúc `asOf` (mặc định `now()` của DB), theo lô earn (D11). Chỉ đọc,
   * không khoá. Chưa có tài khoản loyalty → 0. Dùng cho hiển thị (quote top-up, T32 Phần 5).
   *
   * @throws LoyaltyLedgerCorrupt sổ điểm sai dạng.
   */
  async livePoints(exec: LedgerClient, driverId: number, asOf?: Date): Promise<number> {
    const at = asOf ?? (await this.dbNow(exec));
    const acc = (
      await exec.query<{ id: string }>('SELECT id FROM loyalty_accounts WHERE driver_id=$1', [
        driverId,
      ])
    ).rows[0];
    return acc ? replayLots(await this.loadRows(exec, Number(acc.id)), at).livePoints : 0;
  }

  /**
   * Tóm tắt điểm cho app (T149, UC-PAY-04): phát lại lô tại `asOf` (mặc định `now()` của DB), không
   * đọc `points_balance` (lô quá hạn còn trong đó tới khi job hết hạn chạy). Chỉ đọc, không khoá;
   * bên gọi lo snapshot (route dùng REPEATABLE READ READ ONLY). Cùng điều kiện lỗi với `livePoints`
   * (không kiểm `balance_mismatch`) để `pointsAvailable` luôn bằng số của quote.
   *
   * @throws LoyaltyLedgerCorrupt sổ điểm sai dạng.
   */
  async summary(
    exec: LedgerClient,
    driverId: number | string,
    opts: { asOf?: Date } = {},
  ): Promise<LoyaltySummary> {
    const asOf = opts.asOf ?? (await this.dbNow(exec));
    const base: LoyaltySummary = {
      status: 'none',
      pointsAvailable: 0,
      pointsExpiringSoon: 0,
      expiringWithinDays: EXPIRING_SOON_DAYS,
      expiringSoon: [],
      pointsEarnedTotal: 0,
      pointsRedeemedTotal: 0,
      asOf,
    };
    const acc = (
      await exec.query<{ id: string }>('SELECT id FROM loyalty_accounts WHERE driver_id=$1', [
        driverId,
      ])
    ).rows[0];
    if (!acc) return base;
    const rows = await this.loadRows(exec, acc.id);
    const state = replayLots(rows, asOf);
    const until = new Date(asOf.getTime() + EXPIRING_SOON_DAYS * DAY_MS);
    const totals = loyaltyTotals(rows);
    return {
      ...base,
      status: 'active',
      pointsAvailable: state.livePoints,
      pointsExpiringSoon: pointsExpiringBy(state.lots, asOf, until),
      expiringSoon: lotsExpiringBy(state.lots, asOf, until).map((l) => ({
        expiresAt: l.expiresAt,
        points: l.remaining,
      })),
      pointsEarnedTotal: totals.earned,
      pointsRedeemedTotal: totals.redeemed,
    };
  }

  /**
   * Lịch sử điểm của tài xế (T149): dòng thô, `entry_no` giảm dần, phân trang như
   * `/credit/transactions` (trang vượt cuối vẫn trả `total` đúng). Không phát lại sổ.
   */
  async history(
    exec: LedgerClient,
    driverId: number | string,
    page: number,
    pageSize: number,
  ): Promise<{ items: LoyaltyHistoryRow[]; total: number }> {
    const rows = (
      await exec.query<{
        id: string;
        entry_no: string;
        transaction_type: LoyaltyTransactionType;
        points: string;
        expires_at: Date | null;
        session_id: string | null;
        top_up_id: string | null;
        created_at: Date;
        total: string;
      }>(
        `SELECT t.id,t.entry_no,t.transaction_type,t.points,t.expires_at,t.session_id,t.top_up_id,
          t.created_at,count(*) OVER () AS total
         FROM loyalty_transactions t JOIN loyalty_accounts a ON a.id=t.loyalty_account_id
         WHERE a.driver_id=$1 ORDER BY t.entry_no DESC LIMIT $2 OFFSET $3`,
        [driverId, pageSize, (page - 1) * pageSize],
      )
    ).rows;
    let total = rows.length ? Number(rows[0]!.total) : 0;
    if (!rows.length && page > 1)
      total = Number(
        (
          await exec.query<{ total: string }>(
            `SELECT count(*) AS total FROM loyalty_transactions t
             JOIN loyalty_accounts a ON a.id=t.loyalty_account_id WHERE a.driver_id=$1`,
            [driverId],
          )
        ).rows[0]!.total,
      );
    return {
      items: rows.map((r) => ({
        id: r.id,
        entryNo: Number(r.entry_no),
        type: r.transaction_type,
        points: Number(r.points),
        expiresAt: r.expires_at,
        sessionId: r.session_id,
        topUpId: r.top_up_id,
        createdAt: r.created_at,
      })),
      total,
    };
  }

  /**
   * Trừ điểm đã dùng cho top-up, lúc cộng tiền (SD-2b, D3; gọi sau `CreditLedgerService.post`,
   * bên gọi đã khoá `top_ups`). FIFO theo lô còn sống; thiếu (đã hết hạn / bị top-up khác tiêu) →
   * redeem phần có + một dòng `adjust` `points = 0` cho top-up. Không ném vì thiếu điểm.
   * Gọi lặp cùng top-up → không ghi thêm.
   *
   * @throws LedgerPostRejected `reference_mismatch` (top-up không có / không thuộc tài xế).
   * @throws LoyaltyLedgerCorrupt sổ điểm sai dạng hoặc lệch snapshot.
   */
  async redeemForTopUp(
    tx: LedgerClient,
    driverId: number,
    topUpId: number,
    asOf?: Date,
  ): Promise<RedeemResult> {
    const pointsRedeemed = await this.ownedTopUpPoints(tx, driverId, topUpId);
    if (pointsRedeemed === 0) {
      return { created: false, redeemedPoints: 0, shortfallPoints: 0, entries: [] };
    }
    const locked = await this.lockOrCreate(tx, driverId);

    // Kiểm trùng dưới khoá (không có unique trong DB cho redeem/adjust theo top-up).
    const existing = await this.entriesOf(tx, locked.accountId, topUpId, ['redeem', 'adjust']);
    if (existing.length) {
      const redeemed = -existing.reduce((s, e) => s + (e.type === 'redeem' ? e.points : 0), 0);
      return {
        created: false,
        redeemedPoints: redeemed,
        shortfallPoints: pointsRedeemed - redeemed,
        entries: existing,
      };
    }

    const at = asOf ?? (await this.dbNow(tx));
    const state = this.replayChecked(locked, at);
    const { parts, shortfall } = planRedeem(state.lots, at, pointsRedeemed);
    const writes: Write[] = parts.map((p) => ({
      type: 'redeem',
      points: -p.points,
      lotId: p.lotId,
      topUpId,
    }));
    if (shortfall > 0) writes.push({ type: 'adjust', points: 0, lotId: null, topUpId });
    const entries = await this.write(tx, locked, writes);
    return {
      created: true,
      redeemedPoints: pointsRedeemed - shortfall,
      shortfallPoints: shortfall,
      entries,
    };
  }

  /**
   * Trả điểm của top-up bị hoàn (BR-P37, D3 ⊕): −Σ `redeem` của top-up (không theo
   * `points_redeemed`), mỗi phần về đúng lô / hạn cũ. Lô đã hết hạn tới `asOf` thì expire ngay trong
   * cùng transaction (cùng hàm của `expireDueForAccount`), nên ngay sau khi hoàn `points_balance` =
   * điểm còn sống. Không còn gì để trả → không ghi gì (kể cả expire).
   *
   * @throws LedgerPostRejected `reference_mismatch`.
   * @throws LoyaltyLedgerCorrupt
   */
  async restoreForTopUp(
    tx: LedgerClient,
    driverId: number,
    topUpId: number,
    asOf?: Date,
  ): Promise<RestoreResult> {
    await this.ownedTopUpPoints(tx, driverId, topUpId);
    const none: RestoreResult = {
      created: false,
      restoredPoints: 0,
      expiredPoints: 0,
      entries: [],
    };
    const acc = (
      await tx.query<{ id: string }>('SELECT id FROM loyalty_accounts WHERE driver_id=$1', [
        driverId,
      ])
    ).rows[0];
    if (!acc) return none;
    const locked = await this.lock(tx, 'id', Number(acc.id));

    const at = asOf ?? (await this.dbNow(tx));
    this.replayChecked(locked, at);
    const parts = planRestore(locked.rows, topUpId);
    if (!parts.length) return none;

    const restored = await this.write(
      tx,
      locked,
      parts.map((p) => ({ type: 'restore', points: p.points, lotId: p.lotId, topUpId })),
    );
    const expired = await this.writeExpiry(tx, locked, at);
    return {
      created: true,
      restoredPoints: sum(parts),
      expiredPoints: expired.expiredPoints,
      entries: [...restored, ...expired.entries],
    };
  }

  /**
   * Ghi `expire` cho phần còn sống của các lô đã hết hạn tới `asOf` của MỘT tài khoản (D11), mỗi lô
   * một dòng mang `expires_at` của lô. Chạy lại không trừ hai lần. Lặp qua mọi tài khoản (chống chạy
   * chồng, bỏ qua tài khoản `closed`): `expireDue` (Phần 13).
   *
   * @throws LoyaltyAccountNotFound
   * @throws LoyaltyLedgerCorrupt
   */
  async expireDueForAccount(
    tx: LedgerClient,
    loyaltyAccountId: number,
    asOf?: Date,
  ): Promise<ExpireResult> {
    const locked = await this.lock(tx, 'id', loyaltyAccountId);
    const at = asOf ?? (await this.dbNow(tx));
    this.replayChecked(locked, at);
    return this.writeExpiry(tx, locked, at);
  }

  /**
   * Huỷ toàn bộ điểm khi đóng tài khoản (D6 g, D11; BR-P36): một dòng `expire` = −`points_balance`,
   * `expires_at` NULL (dòng duy nhất loại `expire` để NULL — `replayLots` trừ FIFO mọi lô), snapshot
   * về 0. Đọc `points_balance` **dưới khoá**, không phát lại lô: sổ điểm hỏng không chặn đóng tài
   * khoản. Bên gọi đã khoá `credit_accounts` (thứ tự `credit_accounts` → `loyalty_accounts`).
   *
   * @returns số điểm đã huỷ (0 = không ghi dòng nào).
   */
  async forfeitOnClosure(tx: LedgerClient, driverId: number): Promise<number> {
    const locked = await this.lockOrCreate(tx, driverId);
    if (locked.balance <= 0) return 0;
    await this.write(tx, locked, [
      { type: 'expire', points: -locked.balance, lotId: null, topUpId: null },
    ]);
    return locked.balance;
  }

  /**
   * Đảo điểm của phiên bị Admin sửa số tiền (T151, BR-P37), trong transaction của bên gọi — bên gọi
   * đã khoá phiên → `credit_accounts` (D9), hàm này khoá `loyalty_accounts` sau cùng.
   *
   * Cần trừ = `pointsToReverse` (cộng dồn theo tổng đã sửa). Trừ lô earn của phiên trước, thiếu thì
   * các lô còn sống khác (FIFO); mỗi lô một dòng `adjust` âm mang `expires_at` của lô (copy bằng SQL)
   * và `session_id`. Không đủ điểm sống → phần thiếu vào `notReversed`, không ghi gì cho phần đó.
   * Phiên không có dòng earn (hoặc earn 0), hay tài xế chưa có tài khoản → không ghi dòng nào.
   *
   * @throws LoyaltyLedgerCorrupt sổ điểm sai dạng hoặc lệch snapshot.
   */
  async reverseForSessionCorrection(
    tx: LedgerClient,
    driverId: number,
    sessionId: number,
    share: SessionReversalShare,
    asOf?: Date,
  ): Promise<SessionReversalResult> {
    const none = (pointsEarned: number): SessionReversalResult => ({
      pointsEarned,
      reversed: 0,
      notReversed: 0,
      entries: [],
    });
    let locked: Locked & { balance: number };
    try {
      locked = await this.lock(tx, 'driver_id', driverId);
    } catch (err) {
      if (err instanceof LoyaltyAccountNotFound) return none(0);
      throw err;
    }
    const earn = (
      await tx.query<{ points: string; lot_id: string | null }>(
        `SELECT e.points,
           (SELECT min(l.id) FROM loyalty_transactions l
            WHERE l.loyalty_account_id=e.loyalty_account_id AND l.transaction_type='earn'
              AND l.expires_at=e.expires_at) AS lot_id
         FROM loyalty_transactions e
         WHERE e.loyalty_account_id=$1 AND e.session_id=$2 AND e.transaction_type='earn'`,
        [locked.accountId, sessionId],
      )
    ).rows[0];
    const earned = earn ? Number(earn.points) : 0;
    if (earned === 0) return none(earned);

    const target = pointsToReverse(
      earned,
      share.debitVnd,
      share.correctedAfterVnd,
      share.priorHandled,
    );
    if (target === 0) return none(earned);
    const at = asOf ?? (await this.dbNow(tx));
    const state = this.replayChecked(locked, at);
    const { parts, shortfall } = planReversal(state.lots, at, nullableNumber(earn!.lot_id), target);
    const entries = await this.write(
      tx,
      locked,
      parts.map((p) => ({
        type: 'adjust',
        points: -p.points,
        lotId: p.lotId,
        topUpId: null,
        sessionId,
      })),
    );
    return { pointsEarned: earned, reversed: sum(parts), notReversed: shortfall, entries };
  }

  // ---------------------------------------------------------------------------------------------

  /** `points_redeemed` của top-up nếu top-up thuộc ví của tài xế; sai → `reference_mismatch`. */
  private async ownedTopUpPoints(
    tx: LedgerClient,
    driverId: number,
    topUpId: number,
  ): Promise<number> {
    const row = (
      await tx.query<{ points_redeemed: number; driver_id: string }>(
        `SELECT t.points_redeemed, c.driver_id FROM top_ups t
         JOIN credit_accounts c ON c.id = t.credit_account_id WHERE t.id=$1`,
        [topUpId],
      )
    ).rows[0];
    if (!row || Number(row.driver_id) !== driverId) {
      throw new LedgerPostRejected('reference_mismatch');
    }
    return Number(row.points_redeemed);
  }

  /**
   * Khoá tài khoản của tài xế; chưa có thì tạo rồi khoá. Khoá **trước**, chỉ INSERT khi thiếu: nếu
   * INSERT … ON CONFLICT chạy trước thì chính nó đứng chờ transaction đang giữ dòng, che mất việc
   * thiếu `FOR UPDATE` (test đột biến không bắt được).
   */
  private async lockOrCreate(tx: LedgerClient, driverId: number) {
    try {
      return await this.lock(tx, 'driver_id', driverId);
    } catch (err) {
      if (!(err instanceof LoyaltyAccountNotFound)) throw err;
    }
    await tx.query(
      'INSERT INTO loyalty_accounts(driver_id) VALUES($1) ON CONFLICT (driver_id) DO NOTHING',
      [driverId],
    );
    return this.lock(tx, 'driver_id', driverId);
  }

  /** Khoá `loyalty_accounts` rồi đọc toàn bộ sổ của tài khoản (sau khoá → thấy dòng đã commit). */
  private async lock(
    tx: LedgerClient,
    by: 'id' | 'driver_id',
    value: number,
  ): Promise<Locked & { balance: number }> {
    const acc = (
      await tx.query<{ id: string; points_balance: string }>(
        `SELECT id, points_balance FROM loyalty_accounts WHERE ${by}=$1 FOR UPDATE`,
        [value],
      )
    ).rows[0];
    if (!acc) throw new LoyaltyAccountNotFound(value);
    const accountId = Number(acc.id);
    return {
      accountId,
      balance: Number(acc.points_balance),
      rows: await this.loadRows(tx, accountId),
    };
  }

  /** Phát lại + kiểm `points_balance = Σ points`; lỗi ném trước mọi câu ghi. */
  private replayChecked(locked: Locked & { balance: number }, asOf: Date) {
    const state = replayLots(locked.rows, asOf);
    if (state.total !== locked.balance) throw new LoyaltyLedgerCorrupt('balance_mismatch');
    return state;
  }

  /**
   * Sổ của tài khoản theo `entry_no`, kèm `lot_id` = min(id) của các dòng **earn** cùng
   * `expires_at` (so chính xác trong SQL). Dòng có hạn không khớp lô earn nào → `lot_id` NULL.
   */
  private async loadRows(exec: LedgerClient, accountId: number | string): Promise<LoyaltyRow[]> {
    const raw = (
      await exec.query<RawRow>(
        `SELECT t.entry_no, t.transaction_type, t.points, t.expires_at, t.top_up_id, l.lot_id
         FROM loyalty_transactions t
         LEFT JOIN (
           SELECT expires_at, min(id) AS lot_id FROM loyalty_transactions
           WHERE loyalty_account_id=$1 AND transaction_type='earn' AND expires_at IS NOT NULL
           GROUP BY expires_at
         ) l ON l.expires_at = t.expires_at
         WHERE t.loyalty_account_id=$1 ORDER BY t.entry_no`,
        [accountId],
      )
    ).rows;
    return raw.map((r) => ({
      entryNo: Number(r.entry_no),
      type: r.transaction_type,
      points: Number(r.points),
      lotId: nullableNumber(r.lot_id),
      expiresAt: r.expires_at,
      topUpId: nullableNumber(r.top_up_id),
    }));
  }

  private async entriesOf(
    tx: LedgerClient,
    accountId: number,
    topUpId: number,
    types: LoyaltyTransactionType[],
  ): Promise<LoyaltyEntry[]> {
    return (
      await tx.query<EntryRow>(
        `SELECT id,entry_no,transaction_type,points,expires_at FROM loyalty_transactions
         WHERE loyalty_account_id=$1 AND top_up_id=$2 AND transaction_type = ANY($3::loyalty_transaction_type[])
         ORDER BY entry_no`,
        [accountId, topUpId, types],
      )
    ).rows.map(toEntry);
  }

  /** Phần expire của lô đã hết hạn tới `asOf`, dùng chung cho `expireDueForAccount` và restore. */
  private async writeExpiry(tx: LedgerClient, locked: Locked, asOf: Date): Promise<ExpireResult> {
    const parts = planExpiry(replayLots(locked.rows, asOf).lots, asOf);
    const entries = await this.write(
      tx,
      locked,
      parts.map((p) => ({ type: 'expire', points: -p.points, lotId: p.lotId, topUpId: null })),
    );
    return { expiredPoints: sum(parts), entries };
  }

  /**
   * Ghi các dòng (entry_no nối tiếp dòng cuối đã đọc dưới khoá), `expires_at` copy bằng SQL từ dòng
   * earn `lotId` (NULL khi không có lô), rồi cập nhật `points_balance`. Thêm dòng vừa ghi vào
   * `locked.rows` để lần phát lại sau trong cùng lời gọi thấy chúng.
   */
  private async write(tx: LedgerClient, locked: Locked, writes: Write[]): Promise<LoyaltyEntry[]> {
    if (!writes.length) return [];
    let entryNo = locked.rows.at(-1)?.entryNo ?? 0;
    const entries: LoyaltyEntry[] = [];
    for (const w of writes) {
      entryNo++;
      const row = (
        await tx.query<EntryRow>(
          `INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,expires_at,top_up_id,session_id)
           VALUES($1,$2,$3,$4,(SELECT expires_at FROM loyalty_transactions WHERE id=$5),$6,$7)
           RETURNING id,entry_no,transaction_type,points,expires_at`,
          [locked.accountId, entryNo, w.type, w.points, w.lotId, w.topUpId, w.sessionId ?? null],
        )
      ).rows[0]!;
      const entry = toEntry(row);
      entries.push(entry);
      locked.rows.push({
        entryNo,
        type: w.type,
        points: w.points,
        lotId: w.lotId,
        expiresAt: entry.expiresAt,
        topUpId: w.topUpId,
      });
    }
    const delta = writes.reduce((s, w) => s + w.points, 0);
    if (delta !== 0) {
      await tx.query(
        'UPDATE loyalty_accounts SET points_balance=points_balance+$2,updated_at=now() WHERE id=$1',
        [locked.accountId, delta],
      );
    }
    return entries;
  }

  private async dbNow(exec: LedgerClient): Promise<Date> {
    return (await exec.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
  }

  private async inTransaction<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.db!.$client.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private log(level: 'log' | 'error', event: string, fields: Record<string, unknown>) {
    this.logger[level](JSON.stringify({ event, ...fields }));
  }
}

interface Write {
  type: LoyaltyTransactionType;
  points: number;
  lotId: number | null;
  topUpId: number | null;
  /** Chỉ dòng `adjust` đảo điểm của phiên bị sửa (T151). */
  sessionId?: number | null;
}

const sum = (parts: LotPart[]) => parts.reduce((s, p) => s + p.points, 0);
