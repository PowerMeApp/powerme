import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import WebSocket from 'ws';
import type { CsmsConfig } from '../config.js';
import type { Db } from '../db/db.module.js';
import { attachTelemetry } from './telemetry.js';

it('streams persisted samples after the cursor and rejects an operator outside the session site', async () => {
  const secret = new TextEncoder().encode('telemetry-test-key-at-least-32-bytes');
  let site = '3';
  const query = jest.fn(
    async (sql: string, params: [string, string | null, string[]?, string?]) => {
      if (sql.includes('FROM users'))
        return {
          rows: [
            {
              role: 'operator_staff',
              account_status: 'active',
              operator_id: '2',
              operator_status: 'active',
              staff_role: 'manager',
              site_id: site,
              token_version: 0, // ADR-0034: compared with the token's `ver`
            },
          ],
        };
      if (sql.includes('FROM operator_region_assignments'))
        return {
          rows: [
            { region_id: '7', site_id: '8' },
            { region_id: '7', site_id: site },
          ],
        };
      if (sql.startsWith('SELECT 1')) return { rowCount: params[2]?.includes('3') ? 1 : 0 };
      expect(params).toEqual(['4', null, ['8', '3'], '10']);
      return { rows: [{ id: '11', message_log_id: '20', measurand: 'SoC', value: '42.000' }] };
    },
  );
  const db = { $client: { query } } as unknown as Db;
  const config = { dashboardAuth: { secret, issuer: 'csms', audience: 'dashboard' } } as CsmsConfig;
  const token = await new SignJWT({ role: 'operator_staff', operator_id: '2', ver: 0 })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject('1')
    .setIssuer('csms')
    .setAudience('dashboard')
    .setIssuedAt()
    .setExpirationTime('1m')
    .sign(secret);
  const server = createServer();
  const stop = attachTelemetry(server, db, config);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/operator/v1/sessions/4/telemetry`;
  try {
    const allowed = new WebSocket(url);
    allowed.once('open', () => allowed.send(JSON.stringify({ token, after: '10' })));
    const [raw] = await once(allowed, 'message', { signal: AbortSignal.timeout(5000) });
    expect(JSON.parse(raw.toString())).toMatchObject({
      type: 'telemetry',
      cursor: '11',
      samples: [{ id: '11', message_log_id: '20' }],
    });
    allowed.terminate();
    site = '5';
    const denied = new WebSocket(url);
    const samples = jest.fn();
    denied.on('message', samples);
    denied.once('open', () => denied.send(JSON.stringify({ token })));
    const [code, reason] = await once(denied, 'close', { signal: AbortSignal.timeout(5000) });
    expect([code, reason.toString()]).toEqual([1008, 'session_not_found']);
    expect(samples).not.toHaveBeenCalled();
  } finally {
    stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
