/**
 * Dữ liệu dùng chung cho test gói thành viên (T259): tài xế có ví, gói mở bán, tiền giữ, và bất biến
 * tiền kiểm sau MỌI ca (`expectMoneyInvariants`).
 */
import type { Db } from '../../src/db/db.module.js';
import type { CreditLedgerService } from '../../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../../src/billing/loyalty.service.js';
import { createDraft, publishPlan } from '../../src/subscriptions/subscription-plans.js';

const LOCK_WAIT_TIMEOUT_MS = 5000;

export interface TestDriver {
  id: number;
  account: number;
}

export function subscriptionFixture(db: Db, ledger: CreditLedgerService, adminId: () => string) {
  const loyalty = new LoyaltyService({ pointsExpiryMonths: 12 });
  let seq = 0;
  let site: string | undefined;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as any[];

  /** Top-up đã cộng, rồi `post` vào sổ như đường thật. */
  async function credit(d: TestDriver, amount: number) {
    seq += 1;
    const topUp = (
      await q(
        `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, amount_paid_vnd,
           status, gateway_transaction_no, idempotency_key, expires_at, completed_at)
         VALUES ($1, $2, $3, $3, 'credited', $4, $5, now() + interval '15 minutes', now())
         RETURNING id`,
        [`T259-${seq}`, d.account, amount, String(25_900_000 + seq), `t259-key-${seq}`],
      )
    )[0].id;
    await ledger.post(db.$client, d.account, 'top_up', amount, { topUpId: Number(topUp) });
  }

  async function driver(balance = 0): Promise<TestDriver> {
    seq += 1;
    const id = Number(
      (
        await q(
          `INSERT INTO users (email, full_name, role, phone_number)
           VALUES ($1, 'Tài Xế', 'driver', $2) RETURNING id`,
          [`sub-${seq}@t259.invalid`, `+8498${String(1_000_000 + seq).slice(-7)}`],
        )
      )[0].id,
    );
    await q(
      `INSERT INTO drivers (user_id, consent_version, consent_given_at) VALUES ($1, 'v1', now())`,
      [id],
    );
    const d = { id, account: (await ledger.ensureAccounts(id)).creditAccountId };
    if (balance) await credit(d, balance);
    return d;
  }

  /** Tạo nháp và mở bán; trả id phiên bản. */
  async function plan(code: string, period: 'monthly' | 'annual', price: number): Promise<number> {
    const draft = await createDraft(db, adminId(), {
      plan_code: code,
      name: `Gói ${code}`,
      description: null,
      billing_period: period,
      price_vnd: price,
      energy_discount_pct: { off_peak: 15, normal: 10, peak: 0 },
      extra_grace_min: 10,
    });
    await publishPlan(db, adminId(), draft.plan_id);
    return Number(draft.plan_id);
  }

  async function connector() {
    seq += 1;
    site ??= String(
      (
        await q(
          `WITH o AS (INSERT INTO operators(tax_code,legal_name) VALUES('0400002590','T259 Op') RETURNING id)
           INSERT INTO sites(site_code,operator_id,site_name) SELECT 'T259',id,'T259' FROM o RETURNING id`,
        )
      )[0].id,
    );
    const cp = (
      await q(
        `INSERT INTO charge_points(serial_number,display_code,site_id) VALUES($1,$2,$3) RETURNING id`,
        [`T259-CP-${seq}`, `PM-T259-${String(seq).padStart(4, '0')}`, site],
      )
    )[0].id;
    const id = (
      await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id', [
        cp,
      ])
    )[0].id;
    return { cp, id };
  }

  /** Đặt chỗ đang mở: giữ 20.000đ trong số dư khả dụng. Trả hàm thả. */
  async function holdByReservation(d: TestDriver) {
    const c = await connector();
    const id = (
      await q(
        `INSERT INTO reservations(driver_id,connector_id,hold_mode,expires_at)
         VALUES($1,$2,'csms_only',now()+interval '1 day') RETURNING id`,
        [d.id, c.id],
      )
    )[0].id;
    return () =>
      q(
        `UPDATE reservations SET status='voided',updated_at=now(),status_occurred_at=now() WHERE id=$1`,
        [id],
      );
  }

  /** Phiên thẻ RFID chưa quyết toán. Trả hàm quyết toán (0đ, có bảng kê và dòng session_debit). */
  async function unresolvedRfid(d: TestDriver) {
    const c = await connector();
    const session = Number(
      (
        await q(
          `INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, origin,
             payment_mode, status, cp_started_at, received_started_at, meter_start_wh, driver_id)
           VALUES ($1,$2,1,$3,'rfid','csms_billed','active',now(),now(),0,$4) RETURNING id`,
          [c.id, c.cp, `T259TAG${seq}`, d.id],
        )
      )[0].id,
    );
    return async () => {
      const debit = await ledger.post(db.$client, d.account, 'session_debit', 0, {
        sessionId: session,
      });
      const earned = await loyalty.earnForSession(db.$client, d.id, session, 0);
      await q(
        `INSERT INTO charging_statements (session_id, driver_id, energy_wh, amount_vnd, earned_points,
           debit_id, loyalty_entry_id) VALUES ($1, $2, 0, 0, 0, $3, $4)`,
        [session, d.id, debit.id, earned.id],
      );
    };
  }

  /** Xe và súng sẵn sàng (trụ online, `Available` ở epoch 1, giá 3.500đ/kWh) cho một lượt sạc 10 kWh. */
  async function chargeInput(d: TestDriver) {
    const c = await connector();
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
       SELECT operator_id,'normal','00:00','24:00',3500,'2026-01-01' FROM sites WHERE id=$1
         AND NOT EXISTS (SELECT 1 FROM tariff_periods t WHERE t.operator_id=sites.operator_id)`,
      [site],
    );
    await q(
      `UPDATE charge_points SET rated_power_kw=22,lifecycle='in_service',is_online=true,current_epoch=1,
         online_changed_at=now()-interval '2 minutes',last_message_at=now(),updated_at=now() WHERE id=$1`,
      [c.cp],
    );
    const at = (await q(`SELECT now()-interval '1 minute' AS at`))[0].at as Date;
    await q(
      `UPDATE connectors SET connector_type='type2',status='Available',status_changed_at=$2,
         updated_at=now() WHERE id=$1`,
      [c.id, at],
    );
    await q(
      `INSERT INTO ocpp_message_log(charge_point_id,epoch,direction,message_type,unique_id,action,
         received_at,raw) VALUES($1,1,'in',2,$2,'StatusNotification',$3,$4::jsonb)`,
      [
        c.cp,
        `sn-${seq}`,
        at,
        JSON.stringify([
          2,
          `sn-${seq}`,
          'StatusNotification',
          { connectorId: 1, status: 'Available', errorCode: 'NoError' },
        ]),
      ],
    );
    await q(
      `INSERT INTO connector_status_events(charge_point_id,connector_no,connector_id,status,received_at)
       VALUES($1,1,$2,'Available',$3)`,
      [c.cp, c.id, at],
    );
    const model = (
      await q(`INSERT INTO vehicle_models(brand,model_name) VALUES('B',$1) RETURNING id`, [
        `T259M${seq}`,
      ])
    )[0].id;
    await q(
      `INSERT INTO vehicle_model_connector_types(vehicle_model_id,connector_type,current,max_kw)
       VALUES($1,'type2','ac',11) ON CONFLICT DO NOTHING`,
      [model],
    );
    const vehicle = (
      await q(
        `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number) VALUES($1,$2,$3) RETURNING id`,
        [d.id, model, `51T-${String(seq).padStart(5, '0')}`],
      )
    )[0].id;
    return {
      connectorId: Number(c.id),
      vehicleId: Number(vehicle),
      mode: 'energy_kwh' as const,
      energyLimitWh: 10_000,
    };
  }

  const balance = async (d: TestDriver) =>
    Number(
      (await q('SELECT balance_vnd FROM credit_accounts WHERE id=$1', [d.account]))[0].balance_vnd,
    );
  const fees = async (d: TestDriver) =>
    (
      await q(
        `SELECT amount_vnd::int AS a FROM credit_transactions
         WHERE credit_account_id=$1 AND transaction_type='subscription_fee' ORDER BY entry_no`,
        [d.account],
      )
    ).map((r) => r.a as number);
  /** Mọi gói của tài xế, cũ trước. */
  const subs = (d: TestDriver) =>
    q(
      `SELECT id::text AS id, plan_id::int AS plan, origin, status, end_reason, current_period_no AS no,
         current_period_start AS start, current_period_end AS "end", next_attempt_at AS next,
         renewal_deferred_since AS deferred, ended_at, cancelled_at
       FROM driver_subscriptions WHERE driver_id=$1 ORDER BY id`,
      [d.id],
    );

  /** Số dư = tổng sổ cái; mỗi dòng phí ↔ đúng một kỳ cùng số tiền, cùng tài xế; không chạm điểm, hoá đơn. */
  async function moneyProblems() {
    return {
      balance: await q(
        `SELECT a.id FROM credit_accounts a WHERE a.balance_vnd <> (SELECT coalesce(sum(t.amount_vnd),0)
           FROM credit_transactions t WHERE t.credit_account_id=a.id)`,
      ),
      fee_without_period: await q(
        `SELECT t.id FROM credit_transactions t WHERE t.transaction_type='subscription_fee'
           AND (SELECT count(*) FROM subscription_periods r JOIN driver_subscriptions s ON s.id=r.subscription_id
             JOIN credit_accounts a ON a.driver_id=s.driver_id
             WHERE r.credit_transaction_id=t.id AND r.amount_vnd=-t.amount_vnd AND a.id=t.credit_account_id) <> 1`,
      ),
      period_without_fee: await q(
        `SELECT r.id FROM subscription_periods r LEFT JOIN credit_transactions t
           ON t.id=r.credit_transaction_id AND t.transaction_type='subscription_fee' WHERE t.id IS NULL`,
      ),
      points: await q('SELECT id FROM loyalty_transactions WHERE points<>0'),
      invoices: await q('SELECT id FROM e_invoices'),
    };
  }

  /** Chốt mọi gói còn mở để vòng quét của ca sau không gặp gói của ca trước. */
  const closeLeftovers = () =>
    q(
      `UPDATE driver_subscriptions SET status='expired', ended_at='2026-01-01', end_reason='cancelled',
         next_attempt_at=NULL, updated_at=now() WHERE status<>'expired'`,
    );

  async function waitForLockWaiters(n: number): Promise<void> {
    const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
    for (;;) {
      const waiting = (
        await q(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        )
      )[0].n as number;
      if (waiting >= n) return;
      if (Date.now() > deadline) throw new Error(`chỉ ${waiting}/${n} backend chờ khoá`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  const openGates = new Set<() => Promise<void>>();
  /** Giữ khoá ví, xếp `work` vào hàng chờ theo đúng thứ tự, rồi thả và trả kết quả từng việc. */
  async function inOrder(d: TestDriver, work: (() => Promise<unknown>)[]) {
    const c = await db.$client.connect();
    await c.query('BEGIN');
    await c.query('SELECT 1 FROM credit_accounts WHERE id=$1 FOR UPDATE', [d.account]);
    const release = async () => {
      if (!openGates.delete(release)) return;
      await c.query('COMMIT');
      c.release();
    };
    openGates.add(release);
    const running: Promise<PromiseSettledResult<unknown>>[] = [];
    for (const w of work) {
      running.push(Promise.allSettled([w()]).then((r) => r[0]!));
      await waitForLockWaiters(running.length);
    }
    await release();
    return Promise.all(running);
  }
  const releaseGates = async () => {
    for (const r of [...openGates]) await r();
  };

  return {
    q,
    credit,
    driver,
    plan,
    holdByReservation,
    unresolvedRfid,
    chargeInput,
    balance,
    fees,
    subs,
    moneyProblems,
    closeLeftovers,
    inOrder,
    releaseGates,
  };
}

/** Kết quả mong đợi của `moneyProblems`. */
export const NO_MONEY_PROBLEMS = {
  balance: [],
  fee_without_period: [],
  period_without_fee: [],
  points: [],
  invoices: [],
};
