/**
 * T271-A — quy tắc 4 của Ân: gửi thông báo lỗi không được làm hỏng việc dừng sạc hay trừ tiền.
 *
 * Dựng `AppModule` thật (như `charging-runtime.integration.test.ts`) với push bật (khoá service account
 * sinh lúc chạy) và email bật, nhưng mọi lời gọi tới Google / Resend đều lỗi mạng. Có sẵn dòng thông báo
 * đang chờ cho tài xế; worker gửi chạy và lỗi. Một phiên RFID đi đường OCPP thật (Start/Stop) vẫn dừng,
 * đối soát và quyết toán đúng một `session_debit`, số dư giảm đúng tiền điện.
 *
 * Cần DATABASE_URL trỏ `powerme_test` (DB riêng — test DROP SCHEMA public); thiếu thì bị skip.
 */
import 'reflect-metadata';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { DB, type Db } from '../src/db/db.module.js';
import { NotificationService } from '../src/notifications/notification.service.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { createDb } from '../src/db/db.module.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;
const PRICE = 4000;
const ENERGY = 2500;
const CP = 'T271-SETTLE-CP';

describeDb('T271-A: FCM và SMTP lỗi hoàn toàn, phiên vẫn dừng và quyết toán', () => {
  it('phiên OCPP thật dừng, đối soát, trừ đúng một lần; hàng đợi chỉ ghi lỗi', async () => {
    if (!url || new URL(url).pathname !== '/powerme_test') throw new Error('requires powerme_test');
    const setupDb = createDb(url);
    await resetAndMigrate(setupDb.$client);
    await setupDb.$client.end();

    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const account = Buffer.from(
      JSON.stringify({
        type: 'service_account',
        project_id: 'powerme-t271-test',
        private_key_id: 'kid-t271',
        private_key: privateKey,
        client_email: 'sender@powerme-t271-test.iam.example',
      }),
    ).toString('base64');
    const listener = createServer();
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    const env: Record<string, string> = {
      OCPP_PORT: String(port),
      CONSOLE_ENABLED: 'false',
      // Worker gửi chạy bằng runDue trong ca (tất định); vòng quét nền tắt.
      BILLING_WORKER_ENABLED: 'false',
      FCM_SERVICE_ACCOUNT_BASE64: account,
      NOTIFICATION_EMAIL_ENABLED: 'true',
      REGISTRATION_EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'fixture-not-a-key',
      REGISTRATION_EMAIL_FROM: 'PowerMe <no-reply@powerme-t271.vn>',
    };
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    const realFetch = globalThis.fetch;
    const outbound: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = String(input instanceof Request ? input.url : input);
      if (/googleapis\.com|api\.resend\.com/.test(target)) {
        outbound.push(new URL(target).host);
        throw new TypeError('fetch failed');
      }
      return realFetch(input, init);
    }) as typeof fetch;
    Logger.overrideLogger(['error']);
    const app = await NestFactory.createApplicationContext(AppModule, {
      logger: ['error'],
      abortOnError: false,
    });
    try {
      const db = app.get<Db>(DB);
      const q = async (sql: string, params: unknown[] = []) =>
        (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
      const id = async (sql: string, params: unknown[] = []) =>
        Number((await q(sql, params))[0]!['id']);
      const ledger = app.get(CreditLedgerService);
      const notifications = app.get(NotificationService);
      expect(notifications.pushEnabled).toBe(true);

      // Trạm, giá, tài xế có ví 200 000 và thẻ RFID online, một thiết bị nhận push.
      const op = await id(
        `INSERT INTO operators(tax_code,legal_name) VALUES('T271S','T271 Op') RETURNING id`,
      );
      const site = await id(
        `INSERT INTO sites(site_code,operator_id,site_name) VALUES('T271S',$1,'T271') RETURNING id`,
        [op],
      );
      const cp = await id(
        `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle)
         VALUES($1,'PM-T271-0001',$2,'in_service') RETURNING id`,
        [CP, site],
      );
      const epochAt = new Date(Date.now() - 3_600_000);
      await q(
        `INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,$2)`,
        [cp, epochAt],
      );
      await q(`INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)`, [cp]);
      await q(
        `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
         VALUES($1,'normal','00:00','24:00',$2,'2026-01-01')`,
        [op, PRICE],
      );
      const driver = await id(
        `INSERT INTO users(email,full_name,role) VALUES('tai-xe@powerme-t271.vn','Tài Xế','driver') RETURNING id`,
      );
      await q(
        `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t',now())`,
        [driver],
      );
      const { creditAccountId } = await ledger.ensureAccounts(driver);
      const topUp = await id(
        `INSERT INTO top_ups(gateway_reference,credit_account_id,amount_vnd,amount_paid_vnd,status,
           gateway_transaction_no,idempotency_key,expires_at,created_at,completed_at)
         VALUES('T271REF1',$1,200000,200000,'credited','72710001','t271-key-1',
           now()+interval '15 minutes',now()-interval '1 day',now()-interval '1 hour') RETURNING id`,
        [creditAccountId],
      );
      await ledger.post(db.$client, creditAccountId, 'top_up', 200_000, { topUpId: topUp });
      await q(
        `INSERT INTO rfid_cards(card_identifier,card_kind,status,driver_id) VALUES('T271CARD','online','active',$1)`,
        [driver],
      );
      await q(
        `INSERT INTO driver_push_devices(driver_id,login_session_id,token_version,registration_kind,
           registration_id,platform) VALUES($1,$2,0,'fid',$3,'android')`,
        [driver, randomUUID(), `fid-${randomUUID()}`],
      );
      const balance = async () => ledger.getBalance(creditAccountId);
      expect(await balance()).toBe(200_000);

      // OCPP thật: StartTransaction → (thông báo đang chờ, worker gửi lỗi) → StopTransaction.
      let n = 0;
      const ctx = async (at: Date, action: string, params: object): Promise<InboundContext> => {
        const messageId = `t271-${++n}`;
        const messageLogId = await new OcppMessageLogger(db).log({
          chargePointId: cp,
          epoch: 1,
          direction: 'in',
          messageType: 2,
          uniqueId: messageId,
          action,
          cpTimestamp: at,
          receivedAt: at,
          raw: [2, messageId, action, params],
          replayed: false,
        });
        return {
          identity: CP,
          chargePointId: cp,
          epoch: 1,
          epochOpenedAt: epochAt,
          receivedAt: at,
          cpTimestamp: at,
          messageId,
          messageLogId,
          replay: { replayed: false, reason: null, skewS: 0 },
        };
      };
      const sessions = app.get(SessionsService);
      // T271-B: thông báo được kiểm lại trước khi gửi, nên dòng phải ứng với một lần ngừng sạc có
      // thật: Charging ngay sau khi bắt đầu, SuspendedEV liên tục từ 45 phút trước → D = 15 phút trước.
      const startAt = new Date(Date.now() - 50 * 60_000);
      const start = {
        connectorId: 1,
        idTag: 'T271CARD',
        meterStart: 1000,
        timestamp: startAt.toISOString(),
      };
      const started = await sessions.onStartTransaction(
        start,
        await ctx(startAt, 'StartTransaction', start),
      );
      const sessionId = Number(
        (await q(`SELECT id FROM sessions WHERE transaction_no=$1`, [started.transactionId]))[0]![
          'id'
        ],
      );

      const status = async (at: Date, value: string) => {
        const req = {
          connectorId: 1,
          status: value,
          errorCode: 'NoError',
          timestamp: at.toISOString(),
        };
        await sessions.onStatusNotification(req as never, await ctx(at, 'StatusNotification', req));
      };
      const chargingAt = new Date(startAt.getTime() + 30_000);
      await status(chargingAt, 'Charging');
      await status(new Date(Date.now() - 45 * 60_000), 'SuspendedEV');
      await ctx(new Date(Date.now() - 2 * 60_000), 'Heartbeat', {});

      const c = await db.$client.connect();
      try {
        await c.query('BEGIN');
        await notifications.enqueue(c, [
          {
            sessionId,
            driverId: driver,
            kind: 'charging_ended',
            episodeAt: chargingAt,
            noticeAt: new Date(),
            title: 'Sạc đã ngừng',
            body: 'Xe đã ngừng nhận điện. Vui lòng rút súng.',
            expiresAt: new Date(Date.now() + 3_600_000),
            email: true,
          },
        ]);
        await c.query('COMMIT');
      } finally {
        c.release();
      }
      await notifications.runDue(20, new AbortController().signal);
      expect(outbound).toEqual(expect.arrayContaining(['oauth2.googleapis.com', 'api.resend.com']));

      const stopAt = new Date(Date.now() - 60_000);
      const stop = {
        transactionId: started.transactionId,
        meterStop: 1000 + ENERGY,
        timestamp: stopAt.toISOString(),
        reason: 'Local' as const,
      };
      await sessions.onStopTransaction(stop, await ctx(stopAt, 'StopTransaction', stop));
      // Worker gửi chạy lại (vẫn lỗi) xen giữa dừng và quyết toán.
      await q(
        `UPDATE session_notifications SET next_attempt_at=now(), updated_at=now() WHERE status='pending'`,
      );
      await notifications.runDue(20, new AbortController().signal);

      const settlement = app.get(ChargeSettlementService);
      const result = await settlement.settle(sessionId);
      expect(['posted', 'already_posted']).toContain(result);
      expect(await settlement.settle(sessionId)).toBe('already_posted');
      const debits = await q(
        `SELECT amount_vnd FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'`,
        [sessionId],
      );
      const cost = (ENERGY / 1000) * PRICE;
      expect(debits.map((d) => Math.abs(Number(d['amount_vnd'])))).toEqual([cost]);
      expect((await q(`SELECT status FROM sessions WHERE id=$1`, [sessionId]))[0]!['status']).toBe(
        'reconciled',
      );
      expect(await balance()).toBe(200_000 - cost);
      // Hàng đợi: không dòng nào sent; lỗi ghi lại để Admin tra cứu.
      const queue = await q(
        `SELECT channel, status, status_reason, attempt_count FROM session_notifications
         WHERE session_id=$1 ORDER BY channel`,
        [sessionId],
      );
      expect(queue).toEqual([
        {
          channel: 'email',
          status: 'pending',
          status_reason: 'mail_unavailable',
          attempt_count: 2,
        },
        { channel: 'push', status: 'pending', status_reason: 'fcm_auth_network', attempt_count: 2 },
      ]);
    } finally {
      await app.close();
      globalThis.fetch = realFetch;
      for (const [k, v] of Object.entries(saved))
        v === undefined ? delete process.env[k] : (process.env[k] = v);
    }
  });
});
