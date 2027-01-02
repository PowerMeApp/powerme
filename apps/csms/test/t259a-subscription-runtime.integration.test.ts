/**
 * T259 phần A: trong `AppModule` THẬT, việc nền `subscription-renew` có đăng ký với runner và tự gia hạn
 * gói tới hạn. File riêng vì dựng `AppModule` cần DB vừa migrate (như `t253c-idle-fee-runtime`).
 * Cần DATABASE_URL trỏ vào `powerme_test`; thiếu thì describe bị skip.
 */
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createServer } from 'node:net';
import { AppModule } from '../src/app.module.js';
import { BackgroundWorkRunner } from '../src/billing/background-work.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { createDb } from '../src/db/db.module.js';
import { SubscriptionService } from '../src/subscriptions/subscription.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { NO_MONEY_PROBLEMS, subscriptionFixture } from './helpers/subscriptions.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;

describeDb('T259a — subscription-renew trong AppModule thật', () => {
  it('T259-60 kick việc nền → gói tới hạn được gia hạn đúng một kỳ', async () => {
    if (!url || new URL(url).pathname !== '/powerme_test') throw new Error('requires powerme_test');
    const db = createDb(url);
    await resetAndMigrate(db.$client);
    const ledger = new CreditLedgerService(db);
    const admin = (
      await db.$client.query<{ id: string }>(
        `INSERT INTO users(email,full_name,role) VALUES('a@t259r.invalid','A','admin') RETURNING id::text AS id`,
      )
    ).rows[0]!.id;
    const f = subscriptionFixture(db, ledger, () => admin);
    const plan = await f.plan('CHAY-THAT', 'monthly', 99_000);

    const listener = createServer();
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) =>
      listener.close((error) => (error ? reject(error) : resolve())),
    );
    const names = ['OCPP_PORT', 'CONSOLE_ENABLED'];
    const saved = names.map((name) => process.env[name]);
    process.env['OCPP_PORT'] = String(port);
    process.env['CONSOLE_ENABLED'] = 'false';
    Logger.overrideLogger(['error']);
    try {
      const app = await NestFactory.createApplicationContext(AppModule, {
        logger: ['error'],
        abortOnError: false,
      });
      try {
        const runner = app.get(BackgroundWorkRunner, { strict: false });
        expect(() =>
          runner.register({ name: 'subscription-renew', runDue: async () => 0 }),
        ).toThrow('background_work_duplicate');
        // Mua 40 ngày trước: kỳ 1 đã qua, chưa ai gia hạn.
        const d = await f.driver(500_000);
        await app
          .get(SubscriptionService, { strict: false })
          .purchase(d.id, 'runtime-1', plan, new Date(Date.now() - 40 * 24 * 3600_000));
        runner.kick('subscription-renew');
        const deadline = Date.now() + 10_000;
        while ((await f.fees(d)).length < 2 && Date.now() < deadline)
          await new Promise((r) => setTimeout(r, 50));
        await runner.idle();
        expect(await f.subs(d)).toMatchObject([{ status: 'active', no: 2 }]);
        expect(await f.balance(d)).toBe(302_000);
        expect(await f.moneyProblems()).toEqual(NO_MONEY_PROBLEMS);
      } finally {
        await app.close();
      }
    } finally {
      names.forEach((name, index) =>
        saved[index] === undefined ? delete process.env[name] : (process.env[name] = saved[index]),
      );
      await db.$client.end();
      Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
    }
  });
});
