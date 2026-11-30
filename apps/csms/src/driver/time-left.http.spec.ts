import { createServer, type Server } from 'node:http';
import { SignJWT } from 'jose';
import type { Db } from '../db/db.module.js';
import type { DriverChargingService } from '../sessions/driver-charging.service.js';
import { createDriverListener } from './driver.http.js';
import { ChargingError } from '../sessions/charging-error.js';
const secret = Buffer.alloc(32, 4);
const config = { devAuth: false, secret, issuer: 'time-left', audience: 'driver' };
let server: Server, base: string, token: string, calls: number;
beforeAll(async () => {
  const at = Math.floor(Date.now() / 1000);
  token = await new SignJWT({ role: 'driver', ver: 0 })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject('1')
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setIssuedAt(at)
    .setExpirationTime(at + 900)
    .sign(secret);
});
beforeEach(async () => {
  calls = 0;
  const db = {
    $client: {
      query: async () => ({
        rows: [
          {
            role: 'driver',
            token_version: 0,
            revoked: false,
            account_status: 'active',
            user_id: '1',
            is_driver: true,
          },
        ],
        rowCount: 1,
      }),
    },
  } as unknown as Db;
  const service = {
    connectorTimeLeft: async (driver: number, id: number) => {
      expect(driver).toBe(1);
      calls++;
      if (id === 9) throw new ChargingError('not_found');
      return { kind: 'unknown', reason: 'not_in_use', computed_at: new Date().toISOString() };
    },
  } as unknown as DriverChargingService;
  server = createServer(createDriverListener(db, service, config));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/driver/v1';
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
const get = (path = '/connectors/1/time-left', method = 'GET', auth = true) =>
  fetch(base + path, { method, headers: auth ? { Authorization: 'Bearer ' + token } : {} });
it('requires authentication before reading estimates', async () => {
  expect((await get(undefined, 'GET', false)).status).toBe(401);
  expect(calls).toBe(0);
});
it('returns a sanitized estimate', async () => {
  const r = await get();
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ kind: 'unknown', reason: 'not_in_use' });
  expect(calls).toBe(1);
});
it.each([
  ['/connectors/1/time-left', 'POST', 405],
  ['/connectors/x/time-left', 'GET', 400],
  ['/connectors/1/time-left?driver_id=2', 'GET', 400],
  ['/connectors/9/time-left', 'GET', 404],
])('validates %s %s', async (path, method, status) => {
  expect((await get(path, method)).status).toBe(status);
});
