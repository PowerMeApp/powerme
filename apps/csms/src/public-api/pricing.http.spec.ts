import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createPublicPricingListener,
  simulatePublicPricing,
  PRICING_METHODOLOGY,
} from './pricing.http.js';
import { PRICING_TEMPLATES } from '../sessions/pricing-templates.js';

const BASE = '/api/public/v1/pricing';
const profile = (
  start = '2026-12-02T21:00:00+07:00',
  end = '2026-12-03T07:00:00+07:00',
  energy_wh = 10000,
) => ({ profile: { start, end, energy_wh } });
const valid = () => ({ source: profile(), tariffs: ['cn-2-khung'] });

describe('public pricing HTTP without a DB or auth', () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    server = createServer(createPublicPricingListener());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const post = (body: unknown) =>
    fetch(base + '/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('publishes research sources, FX snapshot and methodology without a token', async () => {
    const response = await fetch(base + '/templates');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const data = (await response.json()) as typeof PRICING_TEMPLATES & {
      methodology: typeof PRICING_METHODOLOGY;
    };
    expect(data.templates).toHaveLength(7);
    expect(data.fx.as_of).toBe('2026-12-03');
    expect(data.methodology.formulas).toHaveLength(4);
    expect(data.methodology.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ url: expect.stringContaining('pricing-core.ts') }),
      ]),
    );
  });

  it('prices a midnight crossing with the existing interpolation engine', async () => {
    const response = await post(valid());
    expect(response.status).toBe(200);
    const data = (await response.json()) as ReturnType<typeof simulatePublicPricing>;
    expect(data.results[0]).toMatchObject({
      energy_total_vnd: 45006,
      rounding_vnd: 0,
      time_fee_vnd: 0,
      total_vnd: 45006,
    });
    expect(
      data.results[0]!.segments.reduce(
        (sum: number, segment: { energy_wh: number }) => sum + segment.energy_wh,
        0,
      ),
    ).toBe(10000);
    expect(data.source).not.toHaveProperty('session_id');
  });

  it('uses shared half-up rounding and the optional per-minute fee', async () => {
    const response = await post({
      source: profile('2026-12-02T10:00:00+07:00', '2026-12-02T10:30:20+07:00', 20000),
      tariffs: ['eu-flat-per-minute'],
    });
    expect(response.status).toBe(200);
    const result = ((await response.json()) as ReturnType<typeof simulatePublicPricing>)
      .results[0]!;
    expect(result.time_fee_vnd).toBe(87967);
    expect(result.total_vnd).toBe(result.energy_total_vnd + 87967);
  });

  it.each([
    { source: { session_id: 1 }, tariffs: ['vn-dong-gia'] },
    { source: profile(), tariffs: [{ site: 1 }] },
    { ...valid(), secret: true },
    { source: profile('2026-12-01T00:00:00Z', '2026-12-08T00:00:01Z'), tariffs: ['vn-dong-gia'] },
    { source: profile('2026-02-30T00:00:00Z', '2026-03-01T00:00:00Z'), tariffs: ['vn-dong-gia'] },
    { source: profile(undefined, undefined, 10000001), tariffs: ['vn-dong-gia'] },
    { source: profile(), tariffs: ['vn-dong-gia', 'vn-dong-gia'] },
    { source: profile(), tariffs: ['unknown'] },
  ])('rejects private references and invalid input %#', async (body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_input' });
  });

  it('bounds JSON payloads and rejects media types and malformed JSON', async () => {
    for (const [body, type, status] of [
      ['{', 'application/json', 400],
      ['[]', 'application/json', 400],
      ['{}', 'text/plain', 415],
      [' '.repeat(16385), 'application/json', 413],
    ] as const) {
      const response = await fetch(base + '/simulate', {
        method: 'POST',
        headers: { 'Content-Type': type },
        body,
      });
      expect(response.status).toBe(status);
      await response.text();
    }
  });

  it('does not expose extra routes, methods or query inputs', async () => {
    for (const [path, method, status] of [
      ['/templates?session_id=1', 'GET', 400],
      ['/simulate', 'GET', 405],
      ['/templates', 'POST', 405],
      ['/sessions', 'GET', 404],
    ] as const) {
      const response = await fetch(base + path, { method });
      expect(response.status).toBe(status);
      await response.text();
    }
  });

  it('bounds chunked bodies and returns a readable timeout for a stalled upload', async () => {
    const streamRequest = (chunk: string, finish: boolean) =>
      new Promise<number>((resolve) => {
        const req = request(
          base + '/simulate',
          { method: 'POST', headers: { 'Content-Type': 'application/json' } },
          (response) => {
            response.resume();
            response.on('end', () => {
              resolve(response.statusCode!);
              req.destroy();
            });
          },
        );
        req.on('error', () => undefined);
        req.write(chunk);
        if (finish) req.end();
      });
    expect(await streamRequest(' '.repeat(16385), true)).toBe(413);
    expect(await streamRequest('{', false)).toBe(408);
  });

  it('rate limits untrusted forwarded addresses as the socket peer', async () => {
    for (let i = 0; i < 30; i++) {
      const response = await fetch(base + '/templates', {
        headers: { 'X-Forwarded-For': `192.0.2.${i}` },
      });
      expect(response.status).toBe(200);
      await response.text();
    }
    const response = await fetch(base + '/templates');
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
    await response.text();
  });

  it('accepts the inclusive seven-day limit and preserves one Wh at a boundary', () => {
    const result = simulatePublicPricing({
      source: profile('2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z', 1),
      tariffs: ['vn-dong-gia'],
    }).results[0]!;
    expect(result.total_vnd).toBe(4);
    expect(result.segments.reduce((sum, segment) => sum + segment.energy_wh, 0)).toBe(1);
  });
});
