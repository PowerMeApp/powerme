import { createServer, request, type Server } from 'node:http';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import type { Db } from '../db/db.module.js';
import type { DriverChargingService } from '../sessions/driver-charging.service.js';
import { createDriverListener } from './driver.http.js';
import { NavigationSessions } from './navigation-sessions.js';
import { VietmapNavigation } from './vietmap-navigation.js';

const secret = Buffer.alloc(32, 7);
const config = { devAuth: false, secret, issuer: 'nav-test', audience: 'driver-test' };
const input = {
  vehicle_id: '2',
  site_id: '3',
  location_consent: true,
  include_vinfast_only: false,
};
const result = {
  code: 'Ok',
  waypoints: [{ location: [106.8, 10.888] }, { location: [106.801, 10.889] }],
  routes: [
    {
      distance: 100,
      duration: 20,
      geometry: '????',
      legs: [
        {
          distance: 100,
          duration: 20,
          steps: [
            {
              distance: 100,
              duration: 20,
              geometry: '????',
              maneuver: { type: 'depart', location: [106.8, 10.888] },
            },
            {
              distance: 0,
              duration: 0,
              geometry: '??',
              maneuver: { type: 'arrive', location: [106.801, 10.889] },
            },
          ],
        },
      ],
    },
  ],
};
let server: Server, base: string, token: string, otherToken: string, expired: string;
let now: number, enabled: boolean, vehicle: boolean, site: boolean, calls: number;
let network: typeof fetch;
const jwt = (subject: string, old = false, refresh = false) => {
  const iat = Math.floor(Date.now() / 1000) - (old ? 1000 : 0);
  return new SignJWT(refresh ? { token_use: 'refresh', ver: 0 } : { role: 'driver', ver: 0 })
    .setProtectedHeader({ alg: 'HS256', typ: refresh ? 'refresh+jwt' : 'JWT' })
    .setJti(randomUUID())
    .setSubject(subject)
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(secret);
};
beforeAll(async () => {
  token = await jwt('1');
  otherToken = await jwt('9');
  expired = await jwt('1', true);
});
beforeEach(async () => {
  now = 1000000;
  enabled = vehicle = site = true;
  calls = 0;
  network = async () => Response.json(result);
  const db = {
    $client: {
      query: async (sql: string) => {
        if (sql.includes('FROM users u LEFT JOIN drivers'))
          return {
            rows: [
              {
                role: 'driver',
                token_version: 0,
                revoked: false,
                account_status: enabled ? 'active' : 'disabled',
                user_id: '1',
                is_driver: true,
              },
            ],
            rowCount: 1,
          };
        const ok = enabled && vehicle && (!sql.includes('FROM sites st') || site);
        return { rows: ok ? [{ latitude: 10.889, longitude: 106.801 }] : [], rowCount: ok ? 1 : 0 };
      },
    },
  } as unknown as Db;
  const navigation = new NavigationSessions(
    db,
    new VietmapNavigation('synthetic-server-key', async (url, options) => {
      calls++;
      return network(url, options);
    }),
    () => now,
  );
  server = createServer(
    createDriverListener(db, {} as DriverChargingService, config, undefined, undefined, {
      navigation,
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/driver/v1`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
async function create() {
  const response = await fetch(`${base}/navigation-sessions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as {
    id: string;
    token: string;
    destination: { latitude: number; longitude: number };
    proxy_base_url: string;
    expires_at: string;
    renew_after_seconds: number;
  };
}
const sdkPath = (id: string) =>
  `/navigation-sessions/${id}/sdk/route/directions/v5/mapbox/driving-traffic/106.8,10.888;106.801,10.889.json?geometries=polyline6&steps=true&apikey=powerme-navigation`;
async function raw(
  path: string,
  method: string,
  headers: string[] | Record<string, string>,
  body?: string,
) {
  return await new Promise<{ status: number; body: string; headers: Record<string, unknown> }>(
    (resolve, reject) => {
      const req = request(`${base}${path}`, { method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode!,
            body: Buffer.concat(chunks).toString(),
            headers: res.headers,
          }),
        );
      });
      req.on('error', reject);
      req.end(body);
    },
  );
}
it('creates a token-free relative SDK base and renews the same capability', async () => {
  const lease = await create();
  expect(lease).toMatchObject({
    destination: { latitude: 10.889, longitude: 106.801 },
    renew_after_seconds: 60,
    expires_at: new Date(now + 180000).toISOString(),
  });
  expect(lease.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(lease.proxy_base_url).toBe(`/api/driver/v1/navigation-sessions/${lease.id}/sdk/route/`);
  now += 60000;
  const renewed = await fetch(`${base}/navigation-sessions/${lease.id}/renew`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(renewed.status).toBe(200);
  expect(renewed.headers.get('cache-control')).toBe('no-store');
  expect(await renewed.json()).toEqual({
    ...lease,
    token: undefined,
    expires_at: new Date(now + 180000).toISOString(),
  });
  const route = await fetch(base + sdkPath(lease.id), {
    headers: { 'X-PowerMe-Navigation': lease.token, Authorization: `Bearer ${expired}` },
  });
  expect(route.status).toBe(200);
  expect(await route.json()).toEqual(result);
  expect(route.headers.get('cache-control')).toBe('no-store');
});
it('keeps ordinary Bearer 401 and refresh paths separate from navigation capability', async () => {
  const lease = await create();
  for (const headers of [
    { 'X-PowerMe-Navigation': lease.token },
    { Authorization: `Bearer ${expired}` },
    { Authorization: 'Bearer malformed' },
  ]) {
    const response = await fetch(`${base}/me`, { headers });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
  }
  const refreshed = await fetch(`${base}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PowerMe-Navigation': lease.token },
    body: JSON.stringify({ refresh_token: await jwt('1', false, true) }),
  });
  expect(refreshed.status).toBe(200);
  expect(await refreshed.json()).toMatchObject({ token_type: 'Bearer', expires_in: 900 });
  const bearerOnly = await fetch(base + sdkPath(lease.id), {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(bearerOnly.status).toBe(401);
});
it('rejects cross-driver renewal/cancel and cancels idempotently for owner', async () => {
  const lease = await create();
  for (const [suffix, method] of [
    ['/renew', 'POST'],
    ['', 'DELETE'],
  ]) {
    const response = await fetch(`${base}/navigation-sessions/${lease.id}${suffix}`, {
      method,
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    expect(response.status).toBe(404);
  }
  for (let i = 0; i < 2; i++)
    expect(
      (
        await fetch(`${base}/navigation-sessions/${lease.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        })
      ).status,
    ).toBe(204);
  expect(
    (await fetch(base + sdkPath(lease.id), { headers: { 'X-PowerMe-Navigation': lease.token } }))
      .status,
  ).toBe(401);
  expect(calls).toBe(0);
});
it.each(['account', 'vehicle', 'station'])(
  'invalidates the lease when %s eligibility is removed on renewal',
  async (kind) => {
    const lease = await create();
    if (kind === 'account') enabled = false;
    else if (kind === 'vehicle') vehicle = false;
    else site = false;
    const renewed = await fetch(`${base}/navigation-sessions/${lease.id}/renew`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(renewed.status).toBe(kind === 'account' ? 403 : 404);
    expect(
      (await fetch(base + sdkPath(lease.id), { headers: { 'X-PowerMe-Navigation': lease.token } }))
        .status,
    ).toBe(401);
    expect(calls).toBe(0);
  },
);
it('rejects duplicate capability headers and all SDK method/body/query bypasses', async () => {
  const lease = await create();
  const path = sdkPath(lease.id);
  const headers = { 'X-PowerMe-Navigation': lease.token };
  expect(
    (
      await raw(path, 'GET', [
        'Host',
        new URL(base).host,
        'X-PowerMe-Navigation',
        lease.token,
        'X-PowerMe-Navigation',
        lease.token,
      ])
    ).status,
  ).toBe(401);
  expect((await raw(path, 'POST', headers)).status).toBe(405);
  expect((await raw(path, 'GET', { ...headers, 'Content-Length': '2' }, '{}')).status).toBe(400);
  expect(
    (await raw(path, 'GET', { ...headers, 'Transfer-Encoding': 'chunked' }, '{}')).status,
  ).toBe(400);
  for (const suffix of [
    '&steps=true',
    '&url=https://evil.test',
    '&access_token=evil',
    '&apikey=evil',
  ])
    expect((await fetch(base + path + suffix, { headers })).status).toBe(400);
  expect((await fetch(base + path.replace('driving-traffic', 'walking'), { headers })).status).toBe(
    404,
  );
  expect((await fetch(base + path.replace('106.801,10.889', '107,11'), { headers })).status).toBe(
    400,
  );
  expect(calls).toBe(0);
});
it('requires create consent, exact fields, bounded JSON and ordinary Bearer', async () => {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  for (const body of [
    { ...input, location_consent: false },
    { ...input, destination: [1, 1] },
    { ...input, vehicle_id: '01' },
    { ...input, include_vinfast_only: 'true' },
  ])
    expect(
      (
        await fetch(`${base}/navigation-sessions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        })
      ).status,
    ).toBe(400);
  expect(
    (
      await fetch(`${base}/navigation-sessions`, {
        method: 'POST',
        headers,
        body: 'x'.repeat(16385),
      })
    ).status,
  ).toBe(413);
  expect(
    (
      await fetch(`${base}/navigation-sessions`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'text/plain' },
        body: '{}',
      })
    ).status,
  ).toBe(415);
  expect(
    (
      await fetch(`${base}/navigation-sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
    ).status,
  ).toBe(401);
});
it('expires at the lease boundary and sanitizes provider errors', async () => {
  const lease = await create();
  network = async () => {
    throw new Error('synthetic-server-key in https://private.test');
  };
  const failed = await fetch(base + sdkPath(lease.id), {
    headers: { 'X-PowerMe-Navigation': lease.token },
  });
  expect(failed.status).toBe(503);
  expect(await failed.text()).toBe('{"error":"provider_unavailable","detail":"network"}');
  now += 180000;
  expect(
    (await fetch(base + sdkPath(lease.id), { headers: { 'X-PowerMe-Navigation': lease.token } }))
      .status,
  ).toBe(401);
  expect(calls).toBe(1);
});
it('aborts provider work when the SDK HTTP caller closes', async () => {
  const lease = await create();
  let start!: () => void, aborted!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const stopped = new Promise<void>((resolve) => {
    aborted = resolve;
  });
  network = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init!.signal!.addEventListener(
        'abort',
        () => {
          aborted();
          reject(new Error('abort'));
        },
        { once: true },
      );
      start();
    });
  const req = request(base + sdkPath(lease.id), {
    headers: { 'X-PowerMe-Navigation': lease.token },
  });
  req.on('error', () => undefined);
  req.end();
  await started;
  req.destroy();
  await stopped;
  expect(calls).toBe(1);
});
it('returns navigation-specific throttling and supports preflight', async () => {
  const lease = await create();
  const headers = { 'X-PowerMe-Navigation': lease.token };
  for (let i = 0; i < 12; i++)
    expect((await fetch(base + sdkPath(lease.id), { headers })).status).toBe(200);
  const limited = await fetch(base + sdkPath(lease.id), { headers });
  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).toBe('60');
  expect(await limited.json()).toMatchObject({ error: 'navigation_rate_limited' });
  const preflight = await fetch(`${base}/navigation-sessions`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:3000' },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-methods')).toBe('POST, OPTIONS');
});

it.each(['expired', 'malformed', 'absent'])(
  'does not revoke an eligible owner lease on %s Bearer renewal',
  async (kind) => {
    const lease = await create();
    const headers =
      kind === 'absent'
        ? {}
        : { Authorization: 'Bearer ' + (kind === 'expired' ? expired : 'malformed') };
    const renewed = await fetch(base + '/navigation-sessions/' + lease.id + '/renew', {
      method: 'POST',
      headers,
    });
    expect(renewed.status).toBe(401);
    expect(
      (await fetch(base + sdkPath(lease.id), { headers: { 'X-PowerMe-Navigation': lease.token } }))
        .status,
    ).toBe(200);
    expect(calls).toBe(1);
  },
);
it('rejects body/query on renew and cancel without revoking the lease', async () => {
  const lease = await create();
  const headers = { Authorization: 'Bearer ' + token };
  for (const [suffix, method] of [
    ['/renew', 'POST'],
    ['', 'DELETE'],
  ]) {
    const path = '/navigation-sessions/' + lease.id + suffix;
    expect((await raw(path, method!, { ...headers, 'Content-Length': '2' }, '{}')).status).toBe(
      400,
    );
    expect(
      (await raw(path, method!, { ...headers, 'Transfer-Encoding': 'chunked' }, '{}')).status,
    ).toBe(400);
    expect((await raw(path + '?unexpected=1', method!, headers)).status).toBe(400);
  }
  expect(
    (await fetch(base + sdkPath(lease.id), { headers: { 'X-PowerMe-Navigation': lease.token } }))
      .status,
  ).toBe(200);
  expect(calls).toBe(1);
});
