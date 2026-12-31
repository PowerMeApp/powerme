/**
 * T271-B — vòng quét `session-notice-scan` + kiểm lại trước khi gửi, trên Postgres thật, FCM và SMTP
 * giả, đồng hồ của vòng quét / guard điều khiển được.
 *
 * Phiên qua luồng OCPP thật (StartTransaction → StatusNotification → MeterValues → StopTransaction →
 * quyết toán), như `t253d-idle-live.integration.test.ts`. Mỗi ca một trụ, một mốc T0 riêng
 * (= giờ thật − 1 phút, gọi là "10:00"): hạn gửi so với giờ DB (`expires_at <= now()` của phần A) nên
 * mốc phải gần giờ thật; `next_attempt_at` đến hạn theo giờ DB, test dùng `due()` để "tua" tới lượt kế.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { BackgroundWorkRunner } from '../src/billing/background-work.js';
import type { BackgroundWorkConfig } from '../src/billing/background-work.config.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import type { MailMessage } from '../src/common/mailer.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { createDb, type Db } from '../src/db/db.module.js';
import type { PushMessage, PushResult, PushSender } from '../src/notifications/fcm-client.js';
import type { NotificationConfig } from '../src/notifications/notification.config.js';
import { NotificationService } from '../src/notifications/notification.service.js';
import { vnTime } from '../src/notifications/session-notice-content.js';
import { SessionNoticeGuard } from '../src/notifications/session-notice-guard.js';
import { SessionNoticeScanService } from '../src/notifications/session-notice-scan.service.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { DEFAULT_IDLE_FEE, type IdleFeeSchedule } from '../src/sessions/idle-fee.js';
import { IdleFeeService } from '../src/sessions/idle-fee.service.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const POLICY: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};
const WORK: BackgroundWorkConfig = {
  enabled: true,
  intervalMs: 30_000,
  batchSize: 20,
  leaseMs: 120_000,
};
const NOTIFY: NotificationConfig = { fcm: null, emailEnabled: true, refreshTtlS: 3600 };
const ALL = [1, 2, 3, 4, 5, 6, 7];
const EPOCH_OPENED = new Date(Date.now() - 7 * 86_400_000);

/** FCM giả: trả theo `script` (hết thì 200), ghi lại tin đã gửi. */
class FakePush implements PushSender {
  sent: PushMessage[] = [];
  script: PushResult[] = [];
  async send(m: PushMessage): Promise<PushResult> {
    this.sent.push(m);
    return (
      this.script.shift() ?? { kind: 'sent', messageId: `projects/p/messages/${this.sent.length}` }
    );
  }
}

interface Driver {
  id: string;
  account: number;
  card: string;
  email: string;
}
interface Charge {
  sid: number;
  cp: number;
  tx: number;
  stopReq?: object;
}

describeDb('T271-B: thông báo theo phiên sạc', () => {
  let db: Db;
  let ledger: CreditLedgerService;
  let settlement: ChargeSettlementService;
  let sessionsService: SessionsService;
  let charging: DriverChargingService;
  let idle: IdleFeeService;
  let push: FakePush;
  let mails: MailMessage[];
  let notify: NotificationService;
  let scan: SessionNoticeScanService;
  let logId = 0;
  let seq = 0;
  let site = '';
  let zeroSite = '';
  let siteName = '';
  /** "10:00" của ca đang chạy. */
  let T0 = new Date();
  let nowAt = new Date();
  const clock = () => nowAt;
  const secrets: string[] = [];
  const logs: string[] = [];
  const signal = new AbortController().signal;
  const runner = {
    register: jest.fn(),
    kick: jest.fn(),
    kickAt: jest.fn(),
  } as unknown as BackgroundWorkRunner;
  /** Phút (có thể lẻ) tính từ T0. */
  const t = (m: number) => new Date(T0.getTime() + m * 60_000);
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, any>[];
  const one = async (sql: string, params: unknown[] = []) => String((await q(sql, params))[0]!.id);

  function build() {
    notify = new NotificationService(
      db,
      NOTIFY,
      async (m) => {
        mails.push(m);
      },
      push,
      runner,
      WORK,
      new SessionNoticeGuard(clock),
    );
    scan = new SessionNoticeScanService(db, notify, clock, runner);
  }

  /** Một lượt: vòng quét lúc `m` rồi việc nền gửi. */
  async function tick(m: number) {
    nowAt = t(m);
    await scan.runDue(20, signal);
    await notify.runDue(20, signal);
  }
  /** Giả lượt thử lại tới: mọi dòng pending đến hạn (giờ DB). */
  const due = () =>
    q(
      `UPDATE session_notifications SET next_attempt_at = now(), updated_at = now()
       WHERE status = 'pending'`,
    );
  const rows = (sid: number) =>
    q(
      `SELECT kind, channel, device_id::int AS device, status, status_reason AS reason, title, body,
         episode_at, notice_at, attempt_count::int AS attempts
       FROM session_notifications WHERE session_id = $1 ORDER BY id`,
      [sid],
    );
  const summary = async (sid: number) =>
    (await rows(sid)).map((r) => `${r.kind}/${r.channel}/${r.status}`);
  const sentTo = (sid: number) => push.sent.filter((m) => m.data['session_id'] === String(sid));

  async function version(op: string, idleFee: IdleFeeSchedule = DEFAULT_IDLE_FEE) {
    const id = await one(
      `INSERT INTO tariff_versions(operator_id,periods,effective_from,version_no,idle_grace_min,
         idle_cap_vnd)
       VALUES($1,$2::jsonb,'2026-01-01',
         (SELECT coalesce(max(version_no),0)+1 FROM tariff_versions
          WHERE operator_id=$1 AND site_id IS NULL),$3,$4)
       RETURNING id`,
      [
        op,
        JSON.stringify([
          { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 2000 },
        ]),
        idleFee.graceMin,
        idleFee.capVnd,
      ],
    );
    for (const s of idleFee.steps)
      await q(
        `INSERT INTO idle_fee_steps(tariff_version_id,from_minute,to_minute,vnd_per_minute)
         VALUES($1,$2,$3,$4)`,
        [id, s.fromMinute, s.toMinute, s.vndPerMinute],
      );
    await q(
      "UPDATE tariff_versions SET status='published', published_at=now(), updated_at=now() WHERE id=$1",
      [id],
    );
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,
         effective_from,days,tariff_version_id)
       VALUES($1,'normal','00:00','24:00',2000,'2026-01-01',$2::smallint[],$3)`,
      [op, ALL, id],
    );
  }

  async function frame(cp: number, ts: Date, action: string, params: object, replayed = false) {
    const messageId = `t271b-${++logId}`;
    const messageLogId = await new OcppMessageLogger(db).log({
      chargePointId: cp,
      epoch: 1,
      direction: 'in',
      messageType: 2,
      uniqueId: messageId,
      action,
      cpTimestamp: ts,
      receivedAt: ts,
      raw: [2, messageId, action, params],
      replayed,
    });
    const ctx: InboundContext = {
      identity: `T271B-CP-${cp}`,
      chargePointId: cp,
      epoch: 1,
      epochOpenedAt: EPOCH_OPENED,
      receivedAt: ts,
      cpTimestamp: ts,
      messageId,
      messageLogId,
      replay: replayed
        ? { replayed: true, reason: 'before_epoch', skewS: 600 }
        : { replayed: false, reason: null, skewS: 0 },
    };
    return ctx;
  }

  async function newDriver(o: { devices?: number; fund?: number } = {}): Promise<Driver> {
    seq += 1;
    const email = `t271b-${seq}@mail.powerme-test-domain.vn`;
    secrets.push(email);
    const id = await one(
      "INSERT INTO users(email,full_name,role) VALUES($1,'Tài Xế','driver') RETURNING id",
      [email],
    );
    await q("INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())", [
      id,
    ]);
    const { creditAccountId } = await ledger.ensureAccounts(Number(id));
    const card = `T271B-CARD-${seq}`;
    await q(
      "INSERT INTO rfid_cards(card_identifier,card_kind,status,driver_id) VALUES($1,'online','active',$2)",
      [card, id],
    );
    const d = { id, account: creditAccountId, card, email };
    await topUp(d, o.fund ?? 300_000);
    for (let i = 0; i < (o.devices ?? 2); i++) await device(d, new Date(Date.now() - 86_400_000));
    return d;
  }

  /** Thiết bị đăng ký lúc `createdAt` (máy đăng nhập muộn: sau mốc). */
  async function device(d: Driver, createdAt: Date) {
    const code = `fid-${randomUUID()}`;
    secrets.push(code);
    return Number(
      await one(
        `INSERT INTO driver_push_devices(driver_id,login_session_id,token_version,registration_kind,
           registration_id,platform,created_at)
         VALUES($1,$2,0,'fid',$3,'android',$4) RETURNING id`,
        [d.id, randomUUID(), code, createdAt],
      ),
    );
  }

  async function topUp(d: Driver, amount: number) {
    seq += 1;
    const topUpId = await one(
      `INSERT INTO top_ups (gateway_reference, credit_account_id, amount_vnd, points_redeemed,
         points_discount_vnd, amount_paid_vnd, status, gateway_transaction_no, idempotency_key,
         expires_at, created_at, completed_at)
       VALUES ($1, $2, $3, 0, 0, $3, 'credited', $4, $5, now() + interval '15 minutes',
         now() - interval '1 day', now() - interval '2 hours')
       RETURNING id`,
      [`T271BREF${seq}`, d.account, amount, String(71_000_000 + seq), `t271b-key-${seq}`],
    );
    await ledger.post(db.$client, d.account, 'top_up', amount, { topUpId: Number(topUpId) });
  }

  async function station(siteId = site) {
    seq += 1;
    const cp = Number(
      await one(
        `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle,is_online,
           current_epoch,last_message_at)
         VALUES($1,$2,$3,'in_service',true,1,now()) RETURNING id`,
        [`T271B-CP-${seq}`, `PM-D1-HCM-${String(7100 + seq)}`, siteId],
      ),
    );
    await q(
      'INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,$2)',
      [cp, EPOCH_OPENED],
    );
    await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)', [cp]);
    return cp;
  }

  async function status(cp: number, ts: Date, value: string) {
    const req = {
      connectorId: 1,
      status: value,
      errorCode: 'NoError',
      timestamp: ts.toISOString(),
    };
    await sessionsService.onStatusNotification(
      req as never,
      await frame(cp, ts, 'StatusNotification', req),
    );
  }
  const heartbeat = (cp: number, ts: Date) => frame(cp, ts, 'Heartbeat', {});

  async function soc(c: Charge, ts: Date, value: number) {
    const sample = {
      connectorId: 1,
      transactionId: c.tx,
      meterValue: [
        {
          timestamp: ts.toISOString(),
          sampledValue: [
            {
              value: '10000',
              measurand: 'Energy.Active.Import.Register' as const,
              unit: 'Wh' as const,
              context: 'Sample.Periodic' as const,
            },
            { value: String(value), measurand: 'SoC' as const, unit: 'Percent' as const },
          ],
        },
      ],
    };
    await sessionsService.onMeterValues(
      sample as never,
      await frame(c.cp, ts, 'MeterValues', sample),
    );
  }

  /** Phiên đang chạy: Preparing −121, Start −120, Charging −119.5, SoC 80 lúc −90 (phút từ T0). */
  async function begin(d: Driver, siteId = site): Promise<Charge> {
    const cp = await station(siteId);
    await status(cp, t(-121), 'Preparing');
    const req = { connectorId: 1, idTag: d.card, meterStart: 0, timestamp: t(-120).toISOString() };
    const r = await sessionsService.onStartTransaction(
      req,
      await frame(cp, t(-120), 'StartTransaction', req),
    );
    await status(cp, t(-119.5), 'Charging');
    const sid = Number(
      (await q('SELECT id FROM sessions WHERE transaction_no=$1', [r.transactionId]))[0]!.id,
    );
    const c = { sid, cp, tx: r.transactionId };
    await soc(c, t(-90), 80);
    return c;
  }

  /** StopTransaction lúc `m`, Finishing ngay sau; quyết toán. */
  async function stop(c: Charge, m: number, o: { reason?: string; replayed?: boolean } = {}) {
    const req = {
      transactionId: c.tx,
      meterStop: 10_000,
      timestamp: t(m).toISOString(),
      reason: o.reason ?? 'Local',
    };
    c.stopReq = req;
    await sessionsService.onStopTransaction(
      req as never,
      await frame(c.cp, t(m), 'StopTransaction', req, o.replayed ?? false),
    );
    await status(c.cp, t(m + 1 / 60), 'Finishing');
    expect(await settlement.settle(c.sid)).toBe('posted');
  }

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const op = await one(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400271271','T271b Op') RETURNING id",
    );
    siteName = 'Trạm Bến Thành';
    site = await one(
      "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T271B',$1,$2) RETURNING id",
      [op, siteName],
    );
    await version(op);
    const zeroOp = await one(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400271272','T271b Zero') RETURNING id",
    );
    zeroSite = await one(
      "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T271B-0',$1,$2) RETURNING id",
      [zeroOp, siteName],
    );
    await version(zeroOp, { ...DEFAULT_IDLE_FEE, capVnd: 0 });
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      driverApi: {
        secret: new Uint8Array(randomBytes(32)),
        issuer: 'mb03',
        audience: 'app',
        devAuth: false,
      },
      meterValueSampleIntervalS: 3600,
    };
    ledger = new CreditLedgerService(db);
    settlement = new ChargeSettlementService(db, ledger, new LoyaltyService(POLICY), POLICY);
    sessionsService = new SessionsService(
      db,
      new SessionStateMachine(),
      new ReconciliationService(db, config),
      config,
      POLICY,
    );
    idle = new IdleFeeService(db, ledger);
    charging = new DriverChargingService(db, new ConnectionRegistry(db), settlement, POLICY);
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      });
  });
  beforeEach(async () => {
    // Mỗi ca chỉ thấy phiên của nó: phiên của ca trước lùi 3 ngày (ra ngoài cửa sổ quét), dòng còn
    // chờ bị huỷ.
    await q(
      `UPDATE sessions SET received_started_at = received_started_at - interval '3 days',
         received_stopped_at = received_stopped_at - interval '3 days', updated_at = now()`,
    );
    await q(
      `UPDATE session_notifications SET status = 'cancelled', status_reason = 'test_reset',
         updated_at = now() WHERE status = 'pending'`,
    );
    T0 = new Date(Math.floor((Date.now() - 60_000) / 1000) * 1000);
    nowAt = T0;
    push = new FakePush();
    mails = [];
    build();
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await db?.$client.end();
  });

  it('dừng 10:00, biểu phí mặc định: 10:00 ngừng sạc (push + email), 10:08 còn 2 phút, 10:10 tính phí (push + email); đúng một lần dù quét 20 lượt; giờ và mức khớp progress và số trừ', async () => {
    const d = await newDriver();
    const c = await begin(d);
    await stop(c, 0);
    const times = [
      0, 0.5, 1, 3, 5, 7, 7.9, 8, 8.2, 8.5, 9, 9.5, 9.99, 10, 10.1, 10.5, 11, 12, 13, 14,
    ];
    expect(times).toHaveLength(20);
    for (const m of times) await tick(m);

    const r = await rows(c.sid);
    expect(r.map((x) => `${x.kind}/${x.channel}/${x.status}`)).toEqual([
      'charging_ended/push/sent',
      'charging_ended/push/sent',
      'charging_ended/email/sent',
      'idle_grace_ending/push/sent',
      'idle_grace_ending/push/sent',
      'idle_fee_started/push/sent',
      'idle_fee_started/push/sent',
      'idle_fee_started/email/sent',
    ]);
    expect(sentTo(c.sid)).toHaveLength(6);
    expect(mails.map((m) => [m.to, m.subject])).toEqual([
      [d.email, 'Xe đã ngừng sạc'],
      [d.email, 'Đang tính phí chiếm chỗ'],
    ]);
    // Mốc: D = lúc dừng; báo trước 10:08; tính phí 10:10; episode = Charging cuối.
    expect(r.map((x) => [x.kind, x.notice_at.getTime(), x.episode_at.getTime()])).toEqual(
      r.map((x) => [
        x.kind,
        { charging_ended: t(0), idle_grace_ending: t(8), idle_fee_started: t(10) }[
          x.kind as string
        ]!.getTime(),
        t(-119.5).getTime(),
      ]),
    );

    // Khớp progress của app.
    const p = (await charging.progress(Number(d.id), c.sid, t(14))) as Record<string, any>;
    expect(p.idle).toMatchObject({ state: 'accruing', fee_starts_at: t(10).toISOString() });
    const feeAt = vnTime(new Date(p.idle.fee_starts_at), t(0));
    expect(r[0]!.body).toBe(
      `${siteName}, súng 1. Vui lòng rút súng trước ${feeAt} để không bị tính phí chiếm chỗ. ` +
        'Từ ' +
        feeAt +
        ': 1.000 đ/phút.',
    );
    expect(p.idle.rate_vnd_per_minute).toBe(1_000);
    expect(r[5]!.body).toContain(`Phí tính từ ${feeAt}, hiện 1.000 đ/phút, tối đa 1.000.000 đ`);
    for (const n of p.notices.filter((x: any) => x.kind !== 'vehicle_paused')) {
      const row = r.find((x) => x.kind === n.kind)!;
      expect(row.notice_at.toISOString()).toBe(n.at);
      expect(row.episode_at.toISOString()).toBe(n.episode_at);
      expect(sentTo(c.sid).find((m) => m.data['kind'] === n.kind)!.data).toMatchObject({
        notice_key: n.key,
        episode_at: n.episode_at,
      });
    }

    // Rút súng 10:15 → phí thật sự trừ = 5 phút × 1.000 đ, đúng mức thông báo, đúng progress.
    await status(c.cp, t(15), 'Available');
    const atRelease = (await charging.progress(Number(d.id), c.sid, t(15.5))) as Record<
      string,
      any
    >;
    expect(await idle.settleOne(c.sid, t(15.5))).toBe('charged');
    const debit = await q(
      "SELECT amount_vnd::int AS amount FROM credit_transactions WHERE session_id=$1 AND transaction_type='idle_fee'",
      [c.sid],
    );
    expect(debit).toEqual([{ amount: -5_000 }]);
    expect(atRelease.idle).toMatchObject({ amount_vnd: 5_000 });

    // Thêm 5 lượt sau khi rút súng: không thêm dòng, không gửi lại.
    for (const m of [15.5, 16, 20, 25, 30]) await tick(m);
    expect(await rows(c.sid)).toHaveLength(8);
    expect(sentTo(c.sid)).toHaveLength(6);
  });

  it('rút súng 10:05 → không có thông báo nào về tính phí', async () => {
    const d = await newDriver();
    const c = await begin(d);
    await stop(c, 0);
    await tick(0.5);
    await status(c.cp, t(5), 'Available');
    for (const m of [5.5, 7, 8, 8.5, 9.5, 10, 10.5, 12, 20]) await tick(m);
    expect(await summary(c.sid)).toEqual([
      'charging_ended/push/sent',
      'charging_ended/push/sent',
      'charging_ended/email/sent',
    ]);
    expect(sentTo(c.sid).map((m) => m.data['kind'])).toEqual(['charging_ended', 'charging_ended']);
  });

  it('thông báo đang chờ thử lại (FCM 503), khách rút súng → huỷ, không gửi', async () => {
    const d = await newDriver({ devices: 1 });
    const c = await begin(d);
    await stop(c, 0);
    push.script = [{ kind: 'retry', code: 'fcm_unavailable' }];
    await tick(0.5);
    expect((await rows(c.sid)).map((x) => [x.channel, x.status, x.reason])).toEqual([
      ['push', 'pending', 'fcm_unavailable'],
      ['email', 'sent', null],
    ]);
    await status(c.cp, t(1), 'Available');
    await due();
    await tick(1.5);
    expect((await rows(c.sid)).map((x) => [x.channel, x.status, x.reason])).toEqual([
      ['push', 'cancelled', 'connector_released'],
      ['email', 'sent', null],
    ]);
    expect(sentTo(c.sid)).toHaveLength(1);
  });

  it('ngừng 10 phút, được báo, sạc lại, rồi ngừng thật → hai bộ thông báo', async () => {
    const d = await newDriver({ devices: 1 });
    const c = await begin(d);
    // Lần 1: SuspendedEV −15, nghe trụ −4 → D = −5 (quy tắc 10 phút).
    await status(c.cp, t(-15), 'SuspendedEV');
    await heartbeat(c.cp, t(-4.5));
    await tick(-4);
    expect(await summary(c.sid)).toEqual(['charging_ended/push/sent', 'charging_ended/email/sent']);
    // Sạc lại −3: lần ngừng 1 không còn, mốc phí của nó (+3) không được báo.
    await status(c.cp, t(-3), 'Charging');
    for (const m of [-2.5, -1]) await tick(m);
    // Ngừng thật lúc 0.
    await stop(c, 0);
    for (const m of [0.5, 3.5, 8.5, 10.5]) await tick(m);
    const r = await rows(c.sid);
    const byEpisode = (e: Date) =>
      r.filter((x) => x.episode_at.getTime() === e.getTime()).map((x) => `${x.kind}/${x.channel}`);
    expect(byEpisode(t(-119.5))).toEqual(['charging_ended/push', 'charging_ended/email']);
    expect(byEpisode(t(-3))).toEqual([
      'charging_ended/push',
      'charging_ended/email',
      'idle_grace_ending/push',
      'idle_fee_started/push',
      'idle_fee_started/email',
    ]);
    expect(r.every((x) => x.status === 'sent')).toBe(true);
  });

  it('bản tin trùng (StopTransaction, StatusNotification) không thêm; dựng lại service giữa chừng không gửi lại', async () => {
    const d = await newDriver();
    const c = await begin(d);
    await stop(c, 0);
    await tick(0.5);
    const before = await rows(c.sid);
    await sessionsService.onStopTransaction(
      c.stopReq as never,
      await frame(c.cp, t(0.6), 'StopTransaction', c.stopReq!),
    );
    await status(c.cp, t(0.7), 'Finishing');
    await status(c.cp, t(0.75), 'Finishing');
    await tick(1);
    build(); // CSMS khởi động lại: con trỏ, hẹn giờ trong RAM mất.
    await tick(1.5);
    await tick(2);
    expect(await rows(c.sid)).toEqual(before);
    expect(sentTo(c.sid)).toHaveLength(2);
    expect(mails).toHaveLength(1);
    build();
    for (const m of [8.5, 10.5]) await tick(m);
    expect(await summary(c.sid)).toHaveLength(3 + 2 + 3);
    expect(sentTo(c.sid)).toHaveLength(6);
  });

  it('máy đăng nhập sau mốc không nhận mốc cũ, vẫn nhận mốc sau', async () => {
    const d = await newDriver({ devices: 1 });
    const c = await begin(d);
    await stop(c, 0);
    await tick(0.5);
    const late = await device(d, t(1));
    for (const m of [1.5, 2, 5]) await tick(m);
    for (const m of [8.5, 10.5]) await tick(m);
    const r = await rows(c.sid);
    expect(r.filter((x) => x.device === late).map((x) => x.kind)).toEqual([
      'idle_grace_ending',
      'idle_fee_started',
    ]);
    expect(r.filter((x) => x.kind === 'charging_ended').map((x) => x.channel)).toEqual([
      'push',
      'email',
    ]);
  });

  it('phiên RFID, không có máy nào → vẫn có email (ngừng sạc, tính phí)', async () => {
    const d = await newDriver({ devices: 0 });
    const c = await begin(d);
    await stop(c, 0);
    for (const m of [0.5, 8.5, 10.5]) await tick(m);
    expect(await summary(c.sid)).toEqual([
      'charging_ended/email/sent',
      'idle_fee_started/email/sent',
    ]);
    expect(mails.map((m) => m.to)).toEqual([d.email, d.email]);
  });

  it('dừng do lỗi trụ → báo ngừng sạc, không nhắc phí; phiên phát lại sau mất mạng → không báo', async () => {
    const d = await newDriver({ devices: 1 });
    const fault = await begin(d);
    await stop(fault, 0, { reason: 'EmergencyStop' });
    for (const m of [0.5, 8.5, 10.5]) await tick(m);
    const r = await rows(fault.sid);
    expect(r.map((x) => `${x.kind}/${x.channel}`)).toEqual([
      'charging_ended/push',
      'charging_ended/email',
    ]);
    expect(r[0]!.body).toBe(`${siteName}, súng 1. Vui lòng rút súng khi thuận tiện.`);

    const replay = await begin(d);
    await stop(replay, 0, { replayed: true });
    expect(
      (await q('SELECT delivered_offline FROM sessions WHERE id=$1', [replay.sid]))[0],
    ).toEqual({ delivered_offline: true });
    for (const m of [0.5, 8.5, 10.5]) await tick(m);
    expect(await rows(replay.sid)).toEqual([]);
  });

  it('không thu phí (not_charged) rồi rút súng → không còn "vui lòng rút súng"; đang chờ thì huỷ', async () => {
    const d = await newDriver({ devices: 1 });
    const c = await begin(d, zeroSite);
    await stop(c, 0);
    push.script = [{ kind: 'retry', code: 'fcm_unavailable' }];
    await tick(0.5);
    const r = await rows(c.sid);
    expect(r.map((x) => x.body)).toEqual([
      `${siteName}, súng 1. Vui lòng rút súng khi thuận tiện.`,
      `${siteName}, súng 1. Vui lòng rút súng khi thuận tiện.`,
    ]);
    await status(c.cp, t(1), 'Available');
    await due();
    await tick(1.5);
    expect((await rows(c.sid)).map((x) => [x.channel, x.status, x.reason])).toEqual([
      ['push', 'cancelled', 'connector_released'],
      ['email', 'sent', null],
    ]);
  });

  it('CSMS tắt 2 giờ rồi chạy lại; lần quét đầu trên DB có phiên cũ → không gửi thông báo quá hạn', async () => {
    const d = await newDriver();
    const old = await begin(d);
    await stop(old, -100);
    // Phiên rất cũ (3 ngày trước) trên trụ khác: không nằm trong cửa sổ quét.
    const ancient = await begin(d);
    await stop(ancient, -60);
    await q(
      `UPDATE sessions SET received_started_at = received_started_at - interval '3 days',
         received_stopped_at = received_stopped_at - interval '3 days', updated_at = now()
       WHERE id = $1`,
      [ancient.sid],
    );
    await tick(20);
    expect(await rows(old.sid)).toEqual([]);
    expect(await rows(ancient.sid)).toEqual([]);
    expect(push.sent).toEqual([]);
    expect(mails).toEqual([]);
  });

  it('xe đầy pin đổi trạng thái liên tục trong 60 giây → không báo nhiều lần', async () => {
    const d = await newDriver({ devices: 1 });
    const c = await begin(d);
    await soc(c, t(-1), 99);
    const s = (sec: number) => t(sec / 60);
    // 0 s SuspendedEV, 10 s Charging, 20 s SuspendedEV, 30 s Charging, 40 s SuspendedEV …
    for (let sec = 0; sec <= 60; sec += 10) {
      await status(c.cp, s(sec), sec % 20 === 0 ? 'SuspendedEV' : 'Charging');
      await tick(sec / 60 + 5 / 3600);
    }
    expect(await rows(c.sid)).toEqual([]);
    // Ổn định từ 60 s: báo một lần sau 120 s.
    for (const sec of [90, 119, 121, 150, 200]) await tick(sec / 60);
    const r = await rows(c.sid);
    expect(r.map((x) => `${x.kind}/${x.channel}`)).toEqual([
      'charging_ended/push',
      'charging_ended/email',
    ]);
    expect(r[0]!.episode_at.getTime()).toBe(s(50).getTime());
  });

  it('cùng lần ngừng, mốc chưa tới lúc gửi → hoãn (pending), không tính lượt; tới mốc thì gửi đúng một lần', async () => {
    const d = await newDriver({ devices: 1 });
    const c = await begin(d);
    await stop(c, 0);
    await tick(0.5);
    // Giả một dòng `idle_fee_started` đã vào hàng đợi sớm (vd. D dời sau khi đưa vào): guard hoãn.
    await q(
      `INSERT INTO session_notifications(session_id,driver_id,kind,episode_at,notice_at,channel,
         device_id,title,body,expires_at)
       SELECT session_id, driver_id, 'idle_fee_started', episode_at, $2, 'push', device_id, 'x', 'y',
         $3 FROM session_notifications WHERE session_id = $1 AND channel = 'push'`,
      [c.sid, t(5), t(35)],
    );
    await tick(1);
    const [fee] = (await rows(c.sid)).filter((x) => x.kind === 'idle_fee_started');
    expect(fee).toMatchObject({ status: 'pending', reason: 'notice_deferred', attempts: 0 });
    expect(fee!.notice_at.getTime()).toBe(t(10).getTime());
    for (const m of [2, 5, 9]) {
      await due();
      await tick(m);
    }
    expect(sentTo(c.sid).filter((m) => m.data['kind'] === 'idle_fee_started')).toEqual([]);
    for (const m of [10.5, 11, 12]) {
      await due();
      await tick(m);
    }
    const sent = sentTo(c.sid).filter((m) => m.data['kind'] === 'idle_fee_started');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain('Phí tính từ');
    const [after] = (await rows(c.sid)).filter((x) => x.kind === 'idle_fee_started');
    expect(after).toMatchObject({ status: 'sent', attempts: 1, title: 'Đang tính phí chiếm chỗ' });
  });

  it('đo: 200 phiên đang mở — số câu SQL mỗi phiên và thời gian một lượt', async () => {
    const d = await newDriver({ devices: 1 });
    const open: Charge[] = [];
    for (let i = 0; i < 200; i++) {
      const c = await begin(d);
      // Nửa số phiên đang chiếm chỗ (SuspendedEV, đường đọc dài hơn), nửa đang sạc bình thường.
      if (i % 2 === 0) await status(c.cp, t(-3), 'SuspendedEV');
      open.push(c);
    }
    let count = 0;
    const pool = db.$client;
    const counted = {
      query: (...a: unknown[]) => {
        count++;
        return (pool.query as (...x: unknown[]) => unknown)(...a);
      },
      connect: async () => {
        const c = await pool.connect();
        const real = c.query.bind(c);
        return Object.assign(c, {
          query: (...a: unknown[]) => {
            count++;
            return (real as (...x: unknown[]) => unknown)(...a);
          },
        });
      },
    };
    const measured = new SessionNoticeScanService(
      { $client: counted } as unknown as Db,
      notify,
      clock,
      runner,
    );
    nowAt = t(0);
    // Một lượt của runner: tối đa 10 lô × 20 phiên.
    const started = performance.now();
    let handled = 0;
    for (let i = 0; i < 10; i++) {
      const n = await measured.runDue(20, signal);
      handled += Math.min(n, 20);
      if (n < 20) break;
    }
    const ms = performance.now() - started;
    const perSession = count / 200;
    // Ghi số đo vào log của test (báo cáo T271-B).
    process.stdout.write(
      `T271B_MEASURE sessions=200 queries=${count} per_session=${perSession.toFixed(2)} ms=${ms.toFixed(0)}\n`,
    );
    expect(handled).toBeGreaterThanOrEqual(199);
    expect(perSession).toBeLessThan(10);
    expect(ms).toBeLessThan(30_000);
    for (const c of open) expect(await rows(c.sid)).toEqual([]);
  }, 600_000);

  it('log và nội dung không có email, mã Firebase', async () => {
    const text = logs.join('\n');
    const bodies = (await q('SELECT title, body FROM session_notifications'))
      .map((r) => `${r.title} ${r.body}`)
      .join('\n');
    for (const s of secrets) {
      expect(text).not.toContain(s);
      expect(bodies).not.toContain(s);
    }
    expect(logs.some((l) => l.includes('session_notice_scan_failed'))).toBe(false);
  });
});
