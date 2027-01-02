/**
 * T271-B — quy tắc 5 của Ân: gửi lỗi không ảnh hưởng dừng sạc, trừ tiền, và không phải lý do miễn phí.
 *
 * Dựng `AppModule` thật (như `t271-settlement-unaffected.integration.test.ts`): push bật (khoá service
 * account sinh lúc chạy), email bật, mọi lời gọi tới Google / Resend lỗi mạng. Phiên RFID đi đường
 * OCPP thật, có biểu phí chiếm chỗ mặc định. Vòng quét đưa "ngừng sạc" vào hàng đợi, worker gửi lỗi;
 * rồi vòng quét cũng lỗi (mọi phiên ném). Phiên vẫn dừng, quyết toán đúng một `session_debit`, và phí
 * chiếm chỗ vẫn trừ đúng 5 phút × 1.000 đ.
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
import { createDb, DB, type Db } from '../src/db/db.module.js';
import { NotificationService } from '../src/notifications/notification.service.js';
import { SessionNoticeScanService } from '../src/notifications/session-notice-scan.service.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { DEFAULT_IDLE_FEE } from '../src/sessions/idle-fee.js';
import { IdleFeeService } from '../src/sessions/idle-fee.service.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;
const PRICE = 2000;
const ENERGY = 10_000;
const CP = 'T271B-RES-CP';

describeDb(
  'T271-B: FCM, SMTP và vòng quét lỗi, phiên vẫn dừng, quyết toán và trừ phí chiếm chỗ',
  () => {
    it('đúng một session_debit, đúng một idle_fee −5.000, thông báo chỉ ghi lỗi', async () => {
      if (!url || new URL(url).pathname !== '/powerme_test')
        throw new Error('requires powerme_test');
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
          project_id: 'powerme-t271b-test',
          private_key_id: 'kid-t271b',
          private_key: privateKey,
          client_email: 'sender@powerme-t271b-test.iam.example',
        }),
      ).toString('base64');
      const listener = createServer();
      await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
      const port = (listener.address() as { port: number }).port;
      await new Promise<void>((resolve) => listener.close(() => resolve()));
      const env: Record<string, string> = {
        OCPP_PORT: String(port),
        CONSOLE_ENABLED: 'false',
        // Việc nền chạy bằng runDue trong ca (tất định).
        BILLING_WORKER_ENABLED: 'false',
        FCM_SERVICE_ACCOUNT_BASE64: account,
        NOTIFICATION_EMAIL_ENABLED: 'true',
        REGISTRATION_EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'fixture-not-a-key',
        REGISTRATION_EMAIL_FROM: 'PowerMe <no-reply@powerme-t271b.vn>',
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
      const signal = new AbortController().signal;
      try {
        const db = app.get<Db>(DB);
        const q = async (sql: string, params: unknown[] = []) =>
          (await db.$client.query(sql, params)).rows as Record<string, unknown>[];
        const id = async (sql: string, params: unknown[] = []) =>
          Number((await q(sql, params))[0]!['id']);
        const ledger = app.get(CreditLedgerService);
        const notifications = app.get(NotificationService);
        const scan = app.get(SessionNoticeScanService);
        expect(notifications.pushEnabled).toBe(true);

        const op = await id(
          `INSERT INTO operators(tax_code,legal_name) VALUES('T271BR','T271b Op') RETURNING id`,
        );
        const site = await id(
          `INSERT INTO sites(site_code,operator_id,site_name) VALUES('T271BR',$1,'Trạm R') RETURNING id`,
          [op],
        );
        const cp = await id(
          `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle)
         VALUES($1,'PM-T271B-0001',$2,'in_service') RETURNING id`,
          [CP, site],
        );
        const epochAt = new Date(Date.now() - 3 * 3_600_000);
        await q(
          `INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,$2)`,
          [cp, epochAt],
        );
        await q(`INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)`, [cp]);
        // Phiên bản giá đã công bố, biểu phí chiếm chỗ mặc định (miễn phí 10 phút, 1.000 đ/phút).
        const version = await id(
          `INSERT INTO tariff_versions(operator_id,periods,effective_from,version_no,idle_grace_min,
           idle_cap_vnd)
         VALUES($1,$2::jsonb,'2026-01-01',1,$3,$4) RETURNING id`,
          [
            op,
            JSON.stringify([
              { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: PRICE },
            ]),
            DEFAULT_IDLE_FEE.graceMin,
            DEFAULT_IDLE_FEE.capVnd,
          ],
        );
        for (const s of DEFAULT_IDLE_FEE.steps)
          await q(
            `INSERT INTO idle_fee_steps(tariff_version_id,from_minute,to_minute,vnd_per_minute)
           VALUES($1,$2,$3,$4)`,
            [version, s.fromMinute, s.toMinute, s.vndPerMinute],
          );
        await q(
          "UPDATE tariff_versions SET status='published', published_at=now(), updated_at=now() WHERE id=$1",
          [version],
        );
        await q(
          `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,
           effective_from,days,tariff_version_id)
         VALUES($1,'normal','00:00','24:00',$2,'2026-01-01','{1,2,3,4,5,6,7}'::smallint[],$3)`,
          [op, PRICE, version],
        );
        const driver = await id(
          `INSERT INTO users(email,full_name,role) VALUES('tai-xe@powerme-t271b.vn','Tài Xế','driver') RETURNING id`,
        );
        await q(
          `INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t',now())`,
          [driver],
        );
        const { creditAccountId } = await ledger.ensureAccounts(driver);
        const topUp = await id(
          `INSERT INTO top_ups(gateway_reference,credit_account_id,amount_vnd,amount_paid_vnd,status,
           gateway_transaction_no,idempotency_key,expires_at,created_at,completed_at)
         VALUES('T271BREF1',$1,200000,200000,'credited','72710101','t271b-key-1',
           now()+interval '15 minutes',now()-interval '1 day',now()-interval '1 hour') RETURNING id`,
          [creditAccountId],
        );
        await ledger.post(db.$client, creditAccountId, 'top_up', 200_000, { topUpId: topUp });
        await q(
          `INSERT INTO rfid_cards(card_identifier,card_kind,status,driver_id) VALUES('T271BCARD','online','active',$1)`,
          [driver],
        );
        await q(
          `INSERT INTO driver_push_devices(driver_id,login_session_id,token_version,registration_kind,
           registration_id,platform,created_at) VALUES($1,$2,0,'fid',$3,'android',now()-interval '1 day')`,
          [driver, randomUUID(), `fid-${randomUUID()}`],
        );
        const balance = async () => ledger.getBalance(creditAccountId);

        let n = 0;
        const ctx = async (at: Date, action: string, params: object): Promise<InboundContext> => {
          const messageId = `t271b-r-${++n}`;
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
        const status = async (at: Date, value: string) => {
          const req = {
            connectorId: 1,
            status: value,
            errorCode: 'NoError',
            timestamp: at.toISOString(),
          };
          await sessions.onStatusNotification(
            req as never,
            await ctx(at, 'StatusNotification', req),
          );
        };
        const ago = (m: number) => new Date(Date.now() - m * 60_000);
        const startAt = ago(60);
        const start = {
          connectorId: 1,
          idTag: 'T271BCARD',
          meterStart: 0,
          timestamp: startAt.toISOString(),
        };
        const started = await sessions.onStartTransaction(
          start,
          await ctx(startAt, 'StartTransaction', start),
        );
        await status(ago(59.5), 'Charging');
        const sessionId = Number(
          (await q(`SELECT id FROM sessions WHERE transaction_no=$1`, [started.transactionId]))[0]![
            'id'
          ],
        );
        // Dừng 20 phút trước → D = lúc dừng, tính phí từ 10 phút trước.
        const stopAt = ago(20);
        const stop = {
          transactionId: started.transactionId,
          meterStop: ENERGY,
          timestamp: stopAt.toISOString(),
          reason: 'Local' as const,
        };
        await sessions.onStopTransaction(stop, await ctx(stopAt, 'StopTransaction', stop));
        await status(ago(19.9), 'Finishing');

        // Vòng quét chạy được một lần: "ngừng sạc" + "đang tính phí" vào hàng đợi; gửi lỗi.
        await scan.runDue(20, signal);
        await notifications.runDue(20, signal);
        expect(outbound).toEqual(
          expect.arrayContaining(['oauth2.googleapis.com', 'api.resend.com']),
        );
        // Rồi vòng quét hỏng hẳn (mọi phiên ném), xen giữa quyết toán và chốt phí chiếm chỗ.
        const broken = jest.spyOn(scan, 'scanOne').mockRejectedValue(new Error('scan_broken'));
        await scan.runDue(20, signal);

        const settlement = app.get(ChargeSettlementService);
        expect(['posted', 'already_posted']).toContain(await settlement.settle(sessionId));
        await scan.runDue(20, signal);
        await q(
          `UPDATE session_notifications SET next_attempt_at=now(), updated_at=now() WHERE status='pending'`,
        );
        await notifications.runDue(20, signal);

        // Rút súng 15 phút sau lúc dừng → 5 phút có thu × 1.000 đ.
        await status(ago(5), 'Available');
        await scan.runDue(20, signal);
        const idle = app.get(IdleFeeService);
        expect(await idle.settleOne(sessionId)).toBe('charged');
        expect(await idle.settleOne(sessionId)).toBe('skipped');
        expect(broken).toHaveBeenCalled();

        const debits = await q(
          `SELECT transaction_type, amount_vnd::int AS amount FROM credit_transactions
         WHERE session_id=$1 ORDER BY id`,
          [sessionId],
        );
        const cost = (ENERGY / 1000) * PRICE;
        expect(debits).toEqual([
          { transaction_type: 'session_debit', amount: -cost },
          { transaction_type: 'idle_fee', amount: -5_000 },
        ]);
        expect(
          (await q(`SELECT status FROM sessions WHERE id=$1`, [sessionId]))[0]!['status'],
        ).toBe('reconciled');
        expect(await balance()).toBe(200_000 - cost - 5_000);
        // Không dòng nào sent; lỗi ghi lại để Admin tra cứu.
        const queue = await q(
          `SELECT kind, channel, status FROM session_notifications WHERE session_id=$1 ORDER BY id`,
          [sessionId],
        );
        expect(queue.length).toBeGreaterThan(0);
        expect(queue.some((r) => r['status'] === 'sent')).toBe(false);
        expect(queue.map((r) => r['kind'])).toEqual(
          expect.arrayContaining(['charging_ended', 'idle_fee_started']),
        );
      } finally {
        await app.close();
        globalThis.fetch = realFetch;
        for (const [k, v] of Object.entries(saved))
          v === undefined ? delete process.env[k] : (process.env[k] = v);
        Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
      }
    }, 120_000);
  },
);
