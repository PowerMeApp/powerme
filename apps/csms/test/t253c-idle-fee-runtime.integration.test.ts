/**
 * T253 phần C: `IdleFeeService` có trong cây module thật và vòng `ChargeRecoveryService.tick()` gọi
 * `sweep` sau `settlement.retryPending()`. File riêng (không gộp vào `t253c-idle-fee`) vì dựng
 * `AppModule` cần DB vừa migrate, mà `resetAndMigrate` xoá dữ liệu của file kia.
 * Cần DATABASE_URL trỏ vào `powerme_test`; thiếu thì describe bị skip.
 */
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createServer } from 'node:net';
import { AppModule } from '../src/app.module.js';
import { createDb } from '../src/db/db.module.js';
import { ChargeRecoveryService } from '../src/sessions/charge-recovery.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { IdleFeeService } from '../src/sessions/idle-fee.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;

describeDb('T253c — IdleFeeService trong AppModule thật', () => {
  it('được inject, và tick() gọi sweep sau retryPending', async () => {
    if (!url || new URL(url).pathname !== '/powerme_test') throw new Error('requires powerme_test');
    const db = createDb(url);
    await resetAndMigrate(db.$client);
    await db.$client.end();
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
        const idle = app.get(IdleFeeService);
        expect(idle).toBeInstanceOf(IdleFeeService);
        const order: string[] = [];
        const retry = jest
          .spyOn(app.get(ChargeSettlementService), 'retryPending')
          .mockImplementation(async () => {
            order.push('retryPending');
            return 0;
          });
        const sweep = jest.spyOn(idle, 'sweep').mockImplementation(async () => {
          order.push('sweep');
          return { charged: 0, zero: 0, open: 0, skipped: 0, failed: 0 };
        });
        await app.get(ChargeRecoveryService).tick();
        expect(sweep).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['retryPending', 'sweep']);
        retry.mockRestore();
        sweep.mockRestore();
      } finally {
        await app.close();
      }
    } finally {
      names.forEach((name, index) =>
        saved[index] === undefined ? delete process.env[name] : (process.env[name] = saved[index]),
      );
      Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
    }
  });
});
