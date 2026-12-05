import { createServer, type Server } from 'node:http';
import type { Db } from '../db/db.module.js';
import type { DriverChargingService } from '../sessions/driver-charging.service.js';
import { createDriverListener } from './driver.http.js';

const origin = 'https://driver.example';
let server: Server;
let base: string;
beforeEach(async () => {
  server = createServer(
    createDriverListener({} as Db, {} as DriverChargingService, {
      devAuth: false,
      allowedOrigins: [origin],
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/driver/v1`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
it.each([origin, 'http://localhost:8095'])('allows login preflight from %s', async (value) => {
  const response = await fetch(base + '/auth/login', {
    method: 'OPTIONS',
    headers: { Origin: value },
  });
  expect(response.status).toBe(204);
  expect(response.headers.get('access-control-allow-origin')).toBe(value);
});
it.each([
  'https://driver.example.evil.test',
  'https://sub.driver.example',
  'http://driver.example',
  'null',
])('rejects unapproved origin %s before auth', async (value) => {
  const response = await fetch(base + '/auth/login', {
    method: 'OPTIONS',
    headers: { Origin: value },
  });
  expect(response.status).toBe(403);
  expect(response.headers.get('access-control-allow-origin')).toBeNull();
  expect(await response.json()).toMatchObject({ error: 'forbidden_origin' });
});
it('still requires authentication from the permitted web origin', async () => {
  const response = await fetch(base + '/me', { headers: { Origin: origin } });
  expect(response.status).toBe(401);
  expect(response.headers.get('access-control-allow-origin')).toBe(origin);
});
