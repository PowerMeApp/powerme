import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { createServer, request, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { SignJWT, type JWTPayload } from 'jose';
import { createDb, type Db } from '../src/db/db.module.js';
import { createDriverListener } from '../src/driver/driver.http.js';
import type { DriverApiConfig } from '../src/driver/driver-auth.js';
import { RoadDiscovery } from '../src/driver/road-discovery.js';
import { VietmapAdapter } from '../src/driver/vietmap.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { loadChargePolicy } from '../src/sessions/charge-policy.config.js';
import { loadConfig } from '../src/config.js';
import { migrate } from './helpers/apply-migrations.js';
import { addRoadSite, seedRoadFixture } from './helpers/discovery-fixture.js';

const url = process.env['MB03_TEST_DATABASE_URL'];
const endpoints = ['me', 'stations', 'connector', 'autocomplete', 'place', 'route'] as const;
type Endpoint = (typeof endpoints)[number];

// Prediction clocks refresh independently of the cached road result.
function withoutEstimateClocks(value: unknown): any {
  return JSON.parse(
    JSON.stringify(value, (key, item) =>
      (key === 'time_left' || key === 'wait_at_arrival') && item
        ? (() => {
            expect(typeof item.computed_at).toBe('string');
            expect(Number.isFinite(Date.parse(item.computed_at))).toBe(true);
            expect(Date.parse(item.computed_at)).toBeGreaterThanOrEqual(Date.now() - 60000);
            return { ...item, computed_at: undefined };
          })()
        : item,
    ),
  );
}
(url ? describe : describe.skip)('MB03 brief smart search and per-endpoint risk matrix', () => {
  let db: Db, server: Server, base: string, token: string;
  let fixture: Awaited<ReturnType<typeof seedRoadFixture>>;
  let calls = 0;
  let fault = '';
  let routeSummary: typeof fetch | undefined;
  const secret = randomBytes(32);
  const q = async (sql: string, args: unknown[] = []) => (await db.$client.query(sql, args)).rows;
  const address = {
    ref_id: 'auto:test',
    display: 'Synthetic',
    name: 'Synthetic',
    address: 'Synthetic',
  };
  const paths = (kind: Endpoint) =>
    ({
      me: '/me',
      stations: `/stations?vehicle_id=${fixture.vehicle}`,
      connector: `/connectors/by-code/ROAD0/1?vehicle_id=${fixture.vehicle}`,
      autocomplete: `/places/autocomplete?vehicle_id=${fixture.vehicle}&location_consent=true&q=Synthetic`,
      place: `/places/resolve?vehicle_id=${fixture.vehicle}&location_consent=true&ref_id=auto:test`,
      route: `/stations/${fixture.sites[0]!.id}/route?vehicle_id=${fixture.vehicle}&location_consent=true&latitude=0&longitude=0`,
    })[kind];
  const search = (extra = '') =>
    `/stations?vehicle_id=${fixture.vehicle}&latitude=0&longitude=0${extra}`;
  async function jwt(overrides: JWTPayload = {}, alg = 'HS256', key = secret) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      sub: fixture.driver,
      role: 'driver',
      iss: 'smart-test',
      aud: 'driver-test',
      iat: now,
      exp: now + 600,
      ...overrides,
    })
      .setProtectedHeader({ alg, typ: 'JWT' })
      .sign(key);
  }
  async function get(path: string, auth: string | null = token, method = 'GET', extra = {}) {
    const r = await fetch(`${base}/api/driver/v1${path}`, {
      method,
      headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...extra },
    });
    return {
      status: r.status,
      headers: r.headers,
      body: r.status === 204 ? null : ((await r.json()) as any),
    };
  }
  async function distance(index: number, km: number) {
    await q('UPDATE sites SET latitude=0,longitude=$2 WHERE id=$1', [
      fixture.sites[index]!.id,
      ((km / 6371) * 180) / Math.PI,
    ]);
  }
  const network: typeof fetch = async (input, options) => {
    calls++;
    const u = new URL(String(input));
    expect(options?.redirect).toBe('error');
    if (routeSummary && u.searchParams.get('points_encoded') === 'true')
      return routeSummary(input, options);
    if (/^\d+$/.test(fault))
      return new Response('synthetic-private-key', { status: Number(fault) });
    if (fault === 'network') throw new Error('synthetic-private-key in URL');
    if (fault === 'timeout')
      return new Promise((_resolve, reject) =>
        options?.signal?.addEventListener('abort', () =>
          reject(new Error('synthetic-private-key')),
        ),
      );
    if (fault === 'json') return new Response('{broken');
    if (fault === 'oversize') return new Response('x'.repeat(524289));
    if (fault === 'schema') return Response.json({ unknown: true });
    if (u.pathname.endsWith('/autocomplete/v4')) return Response.json([address]);
    if (u.pathname.endsWith('/place/v4'))
      return Response.json({ ...address, lat: fault === 'nullcoords' ? null : 0, lng: 0 });
    if (fault === 'no_route') return Response.json({ code: 'ZERO_RESULTS' });
    return Response.json({
      code: 'OK',
      paths: [
        {
          distance: 1234,
          time: 49999,
          points_encoded: false,
          points: {
            type: 'LineString',
            coordinates:
              fault === 'geometry'
                ? [
                    [0, 91],
                    [1, 1],
                  ]
                : [
                    [0, 0],
                    [0.1, 0],
                  ],
          },
        },
      ],
    });
  };
  beforeAll(async () => {
    if (
      !url ||
      process.env['MB03_TEST_ALLOW_EMPTY_DATABASE'] !== 'true' ||
      !['127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
      !/^\/powerme_mb03_driver_test_\d+_[a-f0-9]{8}$/.test(new URL(url).pathname)
    )
      throw new Error('Dedicated new loopback database required');
    db = createDb(url);
    if ((await q("SELECT to_regclass('public.users') AS t"))[0]?.t)
      throw new Error('Never reset existing DB');
    await migrate(db.$client);
    fixture = await seedRoadFixture(db);
    const config = loadConfig({ DATABASE_URL: url });
    const policy = loadChargePolicy({});
    const service = new DriverChargingService(
      db,
      new ConnectionRegistry(db),
      new ChargeSettlementService(
        db,
        new CreditLedgerService(db),
        new LoyaltyService(policy),
        policy,
      ),
      policy,
      config,
    );
    token = await jwt();
    server = createServer((req, res) => listener(req, res));
    let listener = createDriverListener(
      db,
      service,
      { devAuth: false, secret, issuer: 'smart-test', audience: 'driver-test' },
      new RoadDiscovery(db, new VietmapAdapter('synthetic-private-key', network, 30)),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const bound = server.address();
    if (!bound || typeof bound === 'string') throw new Error('Missing bound port');
    base = `http://127.0.0.1:${bound.port}`;
    resetListener = (overrides = {}, timeoutMs = 30) => {
      listener = createDriverListener(
        db,
        service,
        { devAuth: false, secret, issuer: 'smart-test', audience: 'driver-test', ...overrides },
        new RoadDiscovery(db, new VietmapAdapter('synthetic-private-key', network, timeoutMs)),
      );
    };
  });
  let resetListener: (overrides?: Partial<DriverApiConfig>, timeoutMs?: number) => void;
  beforeEach(async () => {
    calls = 0;
    fault = '';
    routeSummary = undefined;
    resetListener();
    await q(
      "UPDATE vehicle_models SET connector_type='ccs2',battery_capacity_kwh=87,rated_range_km=300,max_dc_kw=120 WHERE id=$1",
      [fixture.model],
    );
    for (let i = 0; i < 3; i++) {
      const s = fixture.sites[i]!;
      await distance(i, [4, 9, 14][i]!);
      await q("UPDATE sites SET status='active' WHERE id=$1", [s.id]);
      await q(
        "UPDATE charge_points SET is_online=true,last_message_at=now(),online_changed_at=now()-interval '1 minute',rated_power_kw=120 WHERE id=$1",
        [s.cp],
      );
      await q(
        "UPDATE connectors SET connector_type='ccs2',status='Available',status_changed_at=now(),max_power_kw=$2 WHERE id=$1",
        [s.connector, [30, 120, 60][i]],
      );
      await q(
        "UPDATE tariff_periods SET price_per_kwh_vnd=5000,effective_from='2000-01-01',effective_to=NULL WHERE operator_id=$1",
        [s.operator],
      );
    }
  });
  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.$client.end();
  });

  const smartRoad = '&sort=smart&soc_percent=15';
  const consent = '&location_consent=true';
  const summary = (distance: number, time: number) =>
    Response.json({ code: 'OK', paths: [{ distance, time }] });

  it.each([true, false])(
    'breaks equal reach and ETA ties only with batch-wide traffic coverage (%s)',
    async (fullCoverage) => {
      for (const site of fixture.sites)
        await q('UPDATE connectors SET max_power_kw=60 WHERE id=$1', [site.connector]);
      routeSummary = async (input) => {
        const params = new URL(String(input)).searchParams;
        expect(params.get('annotations')).toBe('congestion,congestion_distance');
        const east = Number(params.getAll('point')[1]!.split(',')[1]);
        const [distance, congested] =
          east < 0.05 ? [4000, 900] : east < 0.1 ? [5000, 100] : [6000, 700];
        return Response.json({
          code: 'OK',
          paths: [
            {
              distance,
              time: 360000,
              points_encoded: true,
              points: '???A',
              annotations: {
                congestion: [
                  { first: 0, last: 1, value: !fullCoverage && east >= 0.1 ? 'unknown' : 'heavy' },
                ],
                congestion_distance: [{ first: 0, last: 1, value: congested }],
              },
            },
          ],
        });
      };
      const { status, body } = await get(search(smartRoad + consent));
      expect(status).toBe(200);
      expect(body.ranking_source).toBe('vietmap_route');
      expect(body.items.map((site: any) => site.site_id)).toEqual(
        (fullCoverage ? [1, 2, 0] : [0, 1, 2]).map((index) => fixture.sites[index]!.id),
      );
      for (const station of body.items) {
        expect(station.est_drive_min).toBe(6);
        expect(station.est_total_min).toBeCloseTo(
          6 + station.est_wait_min + station.est_charge_min,
        );
      }
      expect(body.items[fullCoverage ? 0 : 1].road_estimate.congested_distance_m).toBe(100);
      if (!fullCoverage)
        expect(body.items[2].road_estimate).not.toHaveProperty('congested_distance_m');
    },
  );

  // BM04 F-03 (Nghĩa): provisional regression mapping with injected Route responses.
  it('TC-F03-02 ranks by Route reach and total time, caching across pages', async () => {
    await q("UPDATE connectors SET status='Finishing' WHERE id=$1", [fixture.sites[2]!.connector]);
    const brief = await get(search(smartRoad));
    expect(brief.body.ranking_source).toBe('unavailable');
    expect(
      brief.body.items.every((s: any) => s.reach === 'unknown' && s.est_total_min === null),
    ).toBe(true);
    routeSummary = async (input) => {
      const east = Number(new URL(String(input)).searchParams.getAll('point')[1]!.split(',')[1]);
      if (east < 0.05) return summary(35000, 500);
      if (east < 0.1) return summary(12000, 4_800_000);
      return summary(22002.5, 480001);
    };
    let dbReleasedBeforeRoute = true;
    const originalSummary = routeSummary;
    routeSummary = (input, options) => {
      dbReleasedBeforeRoute &&= db.$client.idleCount === db.$client.totalCount;
      return originalSummary(input, options);
    };
    const response = await get(search(smartRoad + consent));
    expect(response.status).toBe(200);
    expect(dbReleasedBeforeRoute).toBe(true);
    expect(response.body.ranking_source).toBe('vietmap_route');
    expect(response.body.items.map((site: any) => site.site_id)).toEqual([
      fixture.sites[2]!.id,
      fixture.sites[1]!.id,
    ]);
    const [first, last] = response.body.items;
    expect(first).toMatchObject({
      reach: 'tight',
      est_wait_min: 5,
      road_estimate: { distance_m: 22002.5, duration_s: 481, computed_at: expect.any(String) },
    });
    expect(Number.isFinite(Date.parse(first.road_estimate.computed_at))).toBe(true);
    expect(Object.keys(first.road_estimate).sort()).toEqual([
      'computed_at',
      'distance_m',
      'duration_s',
    ]);
    expect(first.est_drive_min).toBeCloseTo(481 / 60);
    expect(first.est_total_min).toBeCloseTo(481 / 60 + first.est_wait_min);
    expect(last.reach).toBe('tight');
    const next = await get(search(smartRoad + consent + '&page_size=1&page=2'));
    expect(withoutEstimateClocks(next.body.items[0])).toEqual(
      withoutEstimateClocks(response.body.items[1]),
    );
    expect(calls).toBe(3);
  });

  it('requires consent, explicit smart, prerequisites and ownership before sending a request', async () => {
    for (const args of [smartRoad, smartRoad + '&location_consent=false']) {
      expect((await get(search(args))).body.ranking_source).toBe('unavailable');
    }
    expect((await get(search(smartRoad + consent), null)).status).toBe(401);
    expect(
      (await get(search(smartRoad + consent).replace(fixture.vehicle, fixture.otherVehicle)))
        .status,
    ).toBe(404);
    expect((await get(search(smartRoad + '&location_consent=yes'))).status).toBe(400);
    expect((await get(search(smartRoad + consent + consent))).status).toBe(400);
    expect(calls).toBe(0);
  });

  it.each(['name', 'distance'])(
    'keeps explicit %s ordering with valid SoC and consent',
    async (sort) => {
      const siteId = fixture.sites[0]!.id;
      const [{ site_name: originalName }] = await q('SELECT site_name FROM sites WHERE id=$1', [
        siteId,
      ]);
      await q("UPDATE sites SET site_name='Zulu' WHERE id=$1", [siteId]);
      try {
        const baseline = (await get(search(`&sort=${sort}`))).body;
        const result = await get(search(`&sort=${sort}&soc_percent=15` + consent));
        expect(result.status).toBe(200);
        expect(result.body.items.map((site: any) => site.site_id)).toEqual(
          baseline.items.map((site: any) => site.site_id),
        );
        expect(result.body.ranking_source).toBeUndefined();
        expect(result.body.items.every((site: any) => !('road_estimate' in site))).toBe(true);
        expect(calls).toBe(0);
      } finally {
        await q('UPDATE sites SET site_name=$2 WHERE id=$1', [siteId, originalName]);
      }
    },
  );

  it('skips Vietmap for an empty explicit radius or when all matching statuses are stale', async () => {
    const empty = await get(search(smartRoad + consent + '&radius_km=1'));
    expect(empty.body).toMatchObject({ ranking_source: 'unavailable', items: [], total: 0 });
    for (const site of fixture.sites)
      await q("UPDATE charge_points SET last_message_at=now()-interval '11 minutes' WHERE id=$1", [
        site.cp,
      ]);
    const stale = await get(search(smartRoad + consent));
    expect(stale.body).toMatchObject({ ranking_source: 'unavailable', total: 0 });
    expect(calls).toBe(0);
  });

  it('[routing regression] returns unavailable at the deadline while all shared Routes are pending', async () => {
    resetListener({}, 10000);
    const path = search(smartRoad);
    let finishRoute!: (value: Response) => void;
    const routeResponse = new Promise<Response>((resolve) => {
      finishRoute = resolve;
    });
    routeSummary = async () => (await routeResponse).clone();
    try {
      const result = await get(path + consent);
      expect(result).toMatchObject({
        status: 200,
        body: {
          ranking_source: 'unavailable',
          items: [],
          route_coverage: { candidates: 3, succeeded: 0, unavailable: 3, partial: false },
        },
      });
      expect(calls).toBe(2);
    } finally {
      finishRoute(summary(1000, 5000));
    }
  });

  it('[routing regression] retains the successful smart route when other candidates fail', async () => {
    routeSummary = async (input) => {
      const east = Number(new URL(String(input)).searchParams.getAll('point')[1]!.split(',')[1]);
      return east > 0.1 ? summary(1000, 120000) : Response.json({ code: 'ZERO_RESULTS' });
    };
    const result = await get(search(smartRoad + consent));
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      ranking_source: 'vietmap_route',
      total: 1,
      route_coverage: { candidates: 3, succeeded: 1, unavailable: 2, partial: true },
    });
    expect(result.body.items).toHaveLength(1);
    expect(result.body.items[0]).toMatchObject({
      site_id: fixture.sites[2]!.id,
      road_estimate: { distance_m: 1000, duration_s: 120, computed_at: expect.any(String) },
      est_drive_min: 2,
      est_wait_min: 0,
      est_total_min: 2,
    });
    expect(calls).toBe(3);
  });
  it.each(['no_route', 'network', '429'])(
    '[routing regression] exposes unavailable when all smart routes fail with %s',
    async (failure) => {
      fault = failure;
      const result = await get(search(smartRoad + consent));
      expect(result).toMatchObject({
        status: 200,
        body: {
          ranking_source: 'unavailable',
          items: [],
          total: 0,
          route_coverage: { candidates: 3, succeeded: 0, unavailable: 3, partial: false },
        },
      });
      expect(calls).toBe(3);
    },
  );

  it('[TC-F03-03 regression] bounds the Route shortlist and concurrency across pages', async () => {
    const extras = [];
    for (let index = 10; index <= 16; index++) extras.push(await addRoadSite(db, index));
    try {
      for (const site of extras) {
        await q('UPDATE sites SET latitude=0,longitude=0.2 WHERE id=$1', [site.id]);
        await q("UPDATE connectors SET connector_type='ccs2',max_power_kw=120 WHERE id=$1", [
          site.connector,
        ]);
      }
      let active = 0;
      let maxActive = 0;
      routeSummary = async () => {
        maxActive = Math.max(maxActive, ++active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;
        return summary(24000, 1200000);
      };
      const path = search(smartRoad + consent);
      const full = (await get(path)).body;
      expect(full.ranking_source).toBe('vietmap_route');
      expect(full.items.slice(0, 6).map((site: any) => site.site_id)).toEqual([
        ...fixture.sites.map((site) => site.id),
        ...extras.slice(0, 3).map((site) => site.id),
      ]);
      expect(full.items.filter((site: any) => 'road_estimate' in site)).toHaveLength(6);
      expect(full.total).toBe(6);
      expect(new Set(full.items.map((site: any) => site.site_id)).size).toBe(6);
      expect(withoutEstimateClocks((await get(path + '&page_size=3&page=3')).body.items)).toEqual(
        withoutEstimateClocks(full.items.slice(6, 9)),
      );
      expect(maxActive).toBe(2);
      expect(calls).toBe(6);
    } finally {
      for (const site of extras)
        await q("UPDATE charge_points SET lifecycle='disabled' WHERE id=$1", [site.cp]);
    }
  });

  it('falls back after cold ranking calls but still serves a user-requested route', async () => {
    routeSummary = async () => summary(4000, 360000);
    const path = search(smartRoad + consent);
    for (let i = 0; i < 8; i++) {
      const origin = path.replace('latitude=0', `latitude=0.00${i}`);
      expect((await get(origin)).body.ranking_source).toBe('vietmap_route');
    }
    expect(calls).toBe(24);
    expect((await get(path)).body.ranking_source).toBe('vietmap_route');
    expect((await get(path.replace('latitude=0', 'latitude=0.012'))).body.ranking_source).toBe(
      'unavailable',
    );
    expect(calls).toBe(24);
    expect(await get(paths('route'))).toMatchObject({
      status: 200,
      body: { distance_m: 1234 },
    });
    expect(calls).toBe(25);
  });

  it('road-nearest without SoC routes six before pagination and caches the same shortlist', async () => {
    const extras = [];
    for (let i = 20; i < 24; i++) extras.push(await addRoadSite(db, i));
    try {
      for (let i = 0; i < extras.length; i++) {
        await q('UPDATE sites SET latitude=0,longitude=$2 WHERE id=$1', [
          extras[i]!.id,
          0.15 + i * 0.01,
        ]);
        await q(
          "UPDATE connectors SET connector_type='ccs2',status='Available',status_changed_at=now() WHERE id=$1",
          [extras[i]!.connector],
        );
      }
      let active = 0,
        maxActive = 0;
      routeSummary = async (input) => {
        maxActive = Math.max(maxActive, ++active);
        const to = new URL(String(input)).searchParams.getAll('point')[1]!.split(',').map(Number);
        await new Promise((resolve) => setTimeout(resolve, 2));
        active--;
        return summary(100000 - to[1]! * 100000, 30000);
      };
      const path = search('&sort=smart&location_consent=true');
      const first = await get(path);
      expect(first.body.page_size).toBe(3);
      expect(first.body).toMatchObject({
        selection_mode: 'road_nearest',
        ranking_source: 'vietmap_route',
        candidate_policy: 'nearest_six_by_straight_line',
        total: 6,
        estimate: null,
      });
      const second = await get(path + '&page_size=3&page=2');
      const all = [...first.body.items, ...second.body.items];
      expect(first.body.items).toHaveLength(3);
      expect(second.body.items).toHaveLength(3);
      expect(new Set(all.map((x: any) => x.site_id)).size).toBe(6);
      expect(all.map((x: any) => x.road_estimate.distance_m)).toEqual(
        all.map((x: any) => x.road_estimate.distance_m).sort((a: number, b: number) => a - b),
      );
      expect(first.body.items[0].site_id).not.toBe(fixture.sites[0]!.id);
      expect(all.every((x: any) => x.est_total_min === null && x.reach === null)).toBe(true);
      expect(calls).toBe(6);
      expect(maxActive).toBe(2);
    } finally {
      for (const site of extras)
        await q("UPDATE charge_points SET lifecycle='disabled' WHERE id=$1", [site.cp]);
    }
  });
  it('keeps ordinary discovery without origin or route consent for old clients', async () => {
    const unlocated = await get(paths('stations') + '&sort=smart&location_consent=true');
    expect(unlocated.body.items.length).toBeGreaterThan(0);
    expect(unlocated.body.selection_mode).toBeUndefined();
    for (const consent of ['', '&location_consent=false']) {
      const legacy = await get(search('&sort=smart&target_soc_percent=80' + consent));
      const ordinary = await get(search('&sort=distance'));
      expect(legacy.status).toBe(200);
      expect(legacy.body).toEqual(ordinary.body);
      expect(legacy.body.items.length).toBeGreaterThan(0);
      expect(legacy.body.selection_mode).toBeUndefined();
      expect(legacy.body.ranking_source).toBeUndefined();
      expect(legacy.body.items.every((s: any) => s.road_estimate === undefined)).toBe(true);
    }
    expect(calls).toBe(0);
    const got = await get(search('&sort=smart&location_consent=true&page_size=3'));
    expect(got.body.items).toHaveLength(3);
    expect(got.body.ranking_source).toBe('vietmap_route');
    expect(calls).toBe(3);
    expect(got.body.items.map((x: any) => x.site_id)).toEqual(
      [...fixture.sites].map((x) => x.id).sort((a, b) => Number(a) - Number(b)),
    );
  });
  it('road-nearest without SoC retains a successful route when other candidates fail', async () => {
    routeSummary = async (input) => {
      const east = Number(new URL(String(input)).searchParams.getAll('point')[1]!.split(',')[1]);
      return east > 0.1 ? summary(1000, 120000) : Response.json({ code: 'ZERO_RESULTS' });
    };
    const got = await get(search('&sort=smart&location_consent=true'));
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({
      selection_mode: 'road_nearest',
      ranking_source: 'vietmap_route',
      total: 1,
      route_coverage: { candidates: 3, succeeded: 1, unavailable: 2, partial: true },
    });
    expect(got.body.nearest_unavailable_reason).toBeUndefined();
    expect(got.body.items).toHaveLength(1);
    expect(got.body.items[0]).toMatchObject({
      site_id: fixture.sites[2]!.id,
      road_estimate: { distance_m: 1000, duration_s: 120, computed_at: expect.any(String) },
      est_drive_min: null,
      est_total_min: null,
      reach: null,
    });
    expect(calls).toBe(3);
  });
  it.each(['timeout', '429', 'no_route'])(
    'road-nearest exposes unavailable on %s instead of a brief nearest list',
    async (failure) => {
      fault = failure;
      const got = await get(search('&sort=smart&location_consent=true'));
      expect(got.status).toBe(200);
      expect(got.body).toMatchObject({
        items: [],
        total: 0,
        ranking_source: 'unavailable',
        nearest_unavailable_reason: 'provider_unavailable',
        route_coverage: { candidates: 3, succeeded: 0, unavailable: 3, partial: false },
      });
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(3);
    },
  );
  it('road-nearest deadline returns explicit unavailable while shared route work may finish', async () => {
    resetListener({}, 10000);
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    routeSummary = async () => (await pending).clone();
    try {
      const got = await get(search('&sort=smart&location_consent=true'));
      expect(got.body).toMatchObject({
        items: [],
        ranking_source: 'unavailable',
        nearest_unavailable_reason: 'provider_unavailable',
      });
      expect(calls).toBe(2);
    } finally {
      finish(summary(1000, 30000));
    }
  });
  it('road-nearest preserves ranking budget and serves cached routes after exhaustion', async () => {
    const path = search('&sort=smart&location_consent=true');
    for (let i = 0; i < 8; i++)
      expect((await get(path.replace('latitude=0', `latitude=0.00${i}`))).body.ranking_source).toBe(
        'vietmap_route',
      );
    expect(calls).toBe(24);
    expect((await get(path.replace('latitude=0', 'latitude=0.012'))).body).toMatchObject({
      items: [],
      nearest_unavailable_reason: 'provider_unavailable',
    });
    expect((await get(path)).body.ranking_source).toBe('vietmap_route');
    expect(calls).toBe(24);
    expect((await get(paths('route'))).status).toBe(200);
    expect(calls).toBe(25);
  });

  it.each(['suspended', 'closed'])(
    'rejects a still-valid JWT for %s account on time-left',
    async (status) => {
      const path = `/connectors/${fixture.sites[0]!.connector}/time-left`;
      expect((await get(path)).status).toBe(200);
      await q('UPDATE users SET account_status=$1 WHERE id=$2', [status, fixture.driver]);
      try {
        expect((await get(path)).status).toBe(403);
        expect(calls).toBe(0);
      } finally {
        await q("UPDATE users SET account_status='active' WHERE id=$1", [fixture.driver]);
      }
    },
  );

  const arrivalSearch = (extra = '') =>
    search('&sort=smart&soc_percent=50&location_consent=true' + extra);
  it('no SoC ignores legacy target while current-SoC targets stay validated', async () => {
    const a = await get(search());
    expect(a.status).toBe(200);
    expect(a.body.estimate).toBeNull();
    expect((await get(search('&target_soc_percent=80'))).status).toBe(200);
    for (const target of ['49', '50', '100.01', 'NaN', 'Infinity', '']) {
      expect((await get(arrivalSearch('&target_soc_percent=' + target))).status).toBe(400);
    }
    expect((await get(arrivalSearch('&target_soc_percent=100'))).status).toBe(200);
    expect((await get(arrivalSearch('&desired_energy_kwh=6'))).status).toBe(400);
  });
  it('same current SoC and target 70 use actual route arrival for different energy and cost', async () => {
    routeSummary = async (input) => {
      const east = Number(new URL(String(input)).searchParams.getAll('point')[1]!.split(',')[1]);
      return summary(east < 0.05 ? 4500 : 45000, 60000);
    };
    const response = await get(arrivalSearch('&target_soc_percent=70'));
    expect(response.status).toBe(200);
    const near = response.body.items.find((x: any) => x.site_id === fixture.sites[0]!.id);
    const far = response.body.items.find((x: any) => x.site_id === fixture.sites[1]!.id);
    expect(near.arrival_forecast.arrival_soc_percent).toBeCloseTo(48);
    expect(far.arrival_forecast.arrival_soc_percent).toBeCloseTo(30);
    for (const [x, arrival] of [
      [near, 48],
      [far, 30],
    ] as const) {
      const battery = (87 * (70 - arrival)) / 100;
      expect(x.charge_forecast.end_soc_percent).toBe(70);
      expect(x.charge_forecast.battery_gain_kwh).toBeCloseTo(battery);
      expect(x.est_energy_kwh).toBeCloseTo(battery / 0.85);
      expect(x.est_cost_vnd_max).toBe(Math.ceil((battery / 0.85) * 5000));
    }
    expect(far.est_energy_kwh).toBeGreaterThan(near.est_energy_kwh);
    expect(far.est_cost_vnd_max).toBeGreaterThan(near.est_cost_vnd_max);
  });
  it('actual route classifies arrival thresholds and excludes unreachable', async () => {
    routeSummary = async (input) => {
      const east = Number(new URL(String(input)).searchParams.getAll('point')[1]!.split(',')[1]);
      return summary(east < 0.05 ? 90000 : east < 0.1 ? 101250 : 112500, 60000);
    };
    const a = await get(arrivalSearch());
    expect(a.body.items.map((x: any) => x.reach)).toEqual(['ok', 'tight']);
    expect(a.body.total).toBe(2);
  });
  it('no energy ranks drive plus wait with no invented charge or cost', async () => {
    await q("UPDATE connectors SET status='Charging' WHERE id=$1", [fixture.sites[0]!.connector]);
    const a = await get(arrivalSearch());
    expect(a.body.items[0].site_id).toBe(fixture.sites[1]!.id);
    for (const x of a.body.items) {
      expect(x.est_charge_min).toBeNull();
      expect(x.est_energy_kwh).toBeNull();
      expect(x.est_cost_vnd_max).toBeNull();
      expect(x.est_total_min).toBeCloseTo(x.est_drive_min + x.est_wait_min);
    }
  });
  it('missing model specs retains SoC/energy intent and real route but marks reach unknown', async () => {
    for (const field of ['battery_capacity_kwh', 'rated_range_km']) {
      await q('UPDATE vehicle_models SET battery_capacity_kwh=87,rated_range_km=300 WHERE id=$1', [
        fixture.model,
      ]);
      await q(`UPDATE vehicle_models SET ${field}=NULL WHERE id=$1`, [fixture.model]);
      const a = await get(arrivalSearch('&target_soc_percent=80'));
      expect(a.body.estimate.target_soc_percent).toBe(80);
      expect(
        a.body.items.every(
          (x: any) => x.reach === 'unknown' && x.est_total_min === null && x.road_estimate,
        ),
      ).toBe(true);
    }
  });
  it('zero SoC cannot produce feasible routed recommendations; explicit radius stays exact', async () => {
    const a = await get(search('&sort=smart&soc_percent=0&location_consent=true'));
    expect(a.body.items).toEqual([]);
    expect((await get(arrivalSearch('&radius_km=1'))).body.items).toEqual([]);
  });
  it.each(['-1', '101', 'NaN', 'Infinity', '1e3', ''])('rejects invalid SoC %s', async (soc) => {
    expect((await get(search(`&soc_percent=${soc}`))).status).toBe(400);
  });
  it('vehicle max DC caps power; metered energy duration does not apply efficiency twice', async () => {
    await q('UPDATE vehicle_models SET max_dc_kw=50 WHERE id=$1', [fixture.model]);
    const a = await get(arrivalSearch('&target_soc_percent=80'));
    const x = a.body.items.find((x: any) => x.site_id === fixture.sites[1]!.id);
    expect(x.est_charge_min).toBeCloseTo((x.est_energy_kwh / 50) * 60);
    expect(x.charge_forecast.battery_gain_kwh).toBeCloseTo(
      (87 * (80 - x.arrival_forecast.arrival_soc_percent)) / 100,
    );
  });
  it('missing max DC is unknown; connector power falls back only to catalog pillar power', async () => {
    const site = fixture.sites[1]!;
    await q('UPDATE connectors SET max_power_kw=NULL WHERE id=$1', [site.connector]);
    let a = await get(arrivalSearch('&target_soc_percent=80'));
    const x = a.body.items.find((x: any) => x.site_id === site.id);
    expect(x.est_charge_min).toBeCloseTo((x.est_energy_kwh / 120) * 60);
    await q('UPDATE vehicle_models SET max_dc_kw=NULL WHERE id=$1', [fixture.model]);
    a = await get(arrivalSearch('&target_soc_percent=80'));
    expect(
      a.body.items.every((x: any) => x.est_charge_min === null && x.est_total_min === null),
    ).toBe(true);
  });
  it('near-full targets remain explicitly unsupported, not auto-target80', async () => {
    for (const [target, reason] of [
      [95, 'taper_model_unavailable'],
      [100, 'taper_model_unavailable'],
    ]) {
      const a = await get(
        search(`&sort=smart&soc_percent=90&location_consent=true&target_soc_percent=${target}`),
      );
      expect(a.status).toBe(200);
      expect(
        a.body.items.every(
          (x: any) => x.est_charge_min === null && x.charge_forecast.reason === reason,
        ),
      ).toBe(true);
    }
  });
  it('selects the minimum known drive+wait+charge connector after road ETA', async () => {
    const site = fixture.sites[0]!;
    await q("UPDATE connectors SET status='Charging',max_power_kw=120 WHERE id=$1", [
      site.connector,
    ]);
    const second = (
      await q(
        "INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status,status_changed_at) VALUES($1,2,'ccs2',10,'Available',now()) RETURNING id",
        [site.cp],
      )
    )[0].id;
    try {
      const a = await get(arrivalSearch('&target_soc_percent=80'));
      expect(a.body.items.find((x: any) => x.site_id === site.id).best_connector_id).toBe(
        site.connector,
      );
    } finally {
      await q('DELETE FROM connectors WHERE id=$1', [second]);
    }
  });
  it('ranking precedes pagination with deterministic ties', async () => {
    const all = (await get(arrivalSearch())).body.items;
    const pages = [];
    for (let page = 1; page <= 3; page++)
      pages.push((await get(arrivalSearch(`&page_size=1&page=${page}`))).body.items[0].site_id);
    expect(pages).toEqual(all.map((x: any) => x.site_id));
    expect(new Set(pages).size).toBe(3);
  });
  it('operational fresh eligibility precedes routing; finishing retains explicit five-minute wait', async () => {
    await q('UPDATE connectors SET status_changed_at=NULL WHERE id=$1', [
      fixture.sites[0]!.connector,
    ]);
    await q('UPDATE charge_points SET is_online=false WHERE id=$1', [fixture.sites[2]!.cp]);
    await q("UPDATE connectors SET status='Finishing' WHERE id=$1", [fixture.sites[1]!.connector]);
    const a = await get(arrivalSearch());
    expect(a.body.items).toHaveLength(1);
    expect(a.body.items[0].est_wait_min).toBe(5);
    expect(calls).toBe(1);
  });
  it('cost preserves canonical ICT tariff maximum including zero/missing/unsafe', async () => {
    const op = fixture.sites[1]!.operator;
    const cost = async () =>
      (await get(arrivalSearch('&target_soc_percent=80'))).body.items.find(
        (x: any) => x.operator_id === op,
      ).est_cost_vnd_max;
    await q('UPDATE tariff_periods SET price_per_kwh_vnd=0 WHERE operator_id=$1', [op]);
    expect(await cost()).toBe(0);
    await q(
      "UPDATE tariff_periods SET effective_to=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-1 WHERE operator_id=$1",
      [op],
    );
    expect(await cost()).toBeNull();
    await q(
      "UPDATE tariff_periods SET effective_from=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,effective_to=NULL,price_per_kwh_vnd=6001 WHERE operator_id=$1",
      [op],
    );
    const x = (await get(arrivalSearch('&target_soc_percent=80'))).body.items.find(
      (x: any) => x.operator_id === op,
    );
    expect(await cost()).toBe(Math.ceil(x.est_energy_kwh * 6001));
    await q('UPDATE tariff_periods SET price_per_kwh_vnd=9007199254740993 WHERE operator_id=$1', [
      op,
    ]);
    expect(await cost()).toBeNull();
  });
  it('empty text matches and SQL metacharacters stay literal; invalid pagination and partial GPS fail', async () => {
    expect((await get(search('&q=%27%20OR%201%3D1--'))).body.total).toBe(0);
    expect((await get(search('&q=%25'))).body.total).toBe(0);
    for (const extra of [
      '&page=0',
      '&page=100001',
      '&page_size=101',
      '&radius_km=0',
      '&latitude=91',
      '&longitude=181',
    ])
      expect((await get(search(extra))).status).toBe(400);
    expect((await get(paths('stations') + '&latitude=0')).status).toBe(400);
    for (const point of ['latitude=-90&longitude=-180', 'latitude=90&longitude=180'])
      expect((await get(paths('stations') + '&' + point)).status).toBe(200);
  });
  it('retired advanced suggestions route returns 404', async () => {
    expect((await get('/stations/suggestions?vehicle_id=' + fixture.vehicle)).status).toBe(404);
  });

  it('missing JWT configuration fails unavailable and internal DB faults are sanitized', async () => {
    resetListener({ secret: undefined });
    expect(await get(paths('stations'))).toMatchObject({
      status: 503,
      body: { error: 'auth_unavailable' },
    });
    resetListener();
    const query = jest.spyOn(db.$client, 'query').mockImplementationOnce(() => {
      throw new Error('synthetic-private-db-credential');
    });
    try {
      const result = await get(paths('stations'));
      expect(result.status).toBe(500);
      expect(result.body.error).toBe('internal_error');
      expect(JSON.stringify(result.body)).not.toMatch(/synthetic-private|credential|stack/i);
      expect(calls).toBe(0);
    } finally {
      query.mockRestore();
    }
  });

  it('rejects an otherwise valid signed JWT exceeding the 8192-character header bound', async () => {
    const oversized = await jwt({ padding: 'x'.repeat(7000) });
    expect(`Bearer ${oversized}`.length).toBeGreaterThan(8192);
    const result = await get(paths('autocomplete'), oversized);
    expect(result.status).toBe(401);
    expect(result.headers.get('www-authenticate')).toBe('Bearer');
    expect(calls).toBe(0);
  });

  it.each(endpoints)('%s rejects the JWT failure matrix before route execution', async (kind) => {
    const now = Math.floor(Date.now() / 1000);
    const invalid: (string | null)[] = [
      null,
      'bad',
      await jwt({ exp: now - 1 }),
      await jwt({ iss: 'wrong' }),
      await jwt({ aud: 'wrong' }),
      await jwt({ nbf: now + 60 }),
      await jwt({ iat: now + 60 }),
      await jwt({}, 'HS384'),
      await jwt({}, 'HS256', randomBytes(32)),
      `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.`,
    ];
    for (const auth of invalid) expect((await get(paths(kind), auth)).status).toBe(401);
    expect(calls).toBe(0);
  });
  it.each(endpoints)(
    '%s enforces DB role active state methods CORS and duplicate authorization',
    async (kind) => {
      for (const change of ["role='admin'", "account_status='suspended'"]) {
        await q(`UPDATE users SET ${change} WHERE id=$1`, [fixture.driver]);
        try {
          expect((await get(paths(kind))).status).toBe(403);
        } finally {
          await q("UPDATE users SET role='driver',account_status='active' WHERE id=$1", [
            fixture.driver,
          ]);
        }
      }
      expect((await get(paths(kind), token, 'POST')).status).toBe(405);
      expect(
        (await get(paths(kind), token, 'GET', { Origin: 'https://untrusted.invalid' })).status,
      ).toBe(403);
      const preflight = await get(paths(kind), null, 'OPTIONS', {
        Origin: 'http://localhost:4200',
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:4200');
      const code = await new Promise<number>((resolve) => {
        const r = request(
          `${base}/api/driver/v1${paths(kind)}`,
          {
            headers: [
              'Host',
              new URL(base).host,
              'Authorization',
              `Bearer ${token}`,
              'Authorization',
              `Bearer ${token}`,
            ],
          },
          (res) => {
            res.resume();
            resolve(res.statusCode!);
          },
        );
        r.end();
      });
      expect(code).toBe(401);
      expect(calls).toBe(0);
    },
  );
  it.each(endpoints)('%s rejects unknown repeated or malformed query input', async (kind) => {
    const path = paths(kind),
      sep = path.includes('?') ? '&' : '?';
    expect((await get(path + sep + 'unexpected=1')).status).toBe(400);
    if (kind !== 'me') {
      expect((await get(path + '&vehicle_id=' + fixture.vehicle)).status).toBe(400);
      for (const id of ['0', '01', '-1', '1e3', '9223372036854775808'])
        expect(
          (await get(path.replace(`vehicle_id=${fixture.vehicle}`, `vehicle_id=${id}`))).status,
        ).toBe(400);
    }
  });
  it.each(endpoints.filter((e) => e !== 'me'))(
    '%s rejects other-owned and nonexistent vehicles before provider cache hits',
    async (kind) => {
      expect((await get(paths(kind))).status).toBe(200);
      const count = calls;
      for (const id of [fixture.otherVehicle, '9223372036854775807'])
        expect(
          (await get(paths(kind).replace(`vehicle_id=${fixture.vehicle}`, `vehicle_id=${id}`)))
            .status,
        ).toBe(404);
      expect(calls).toBe(count);
    },
  );
  it('me returns no private fields and an empty vehicle list for an owned vehicle-free driver', async () => {
    const a = await get('/me', await jwt({ sub: fixture.other }));
    expect(Object.keys(a.body).sort()).toEqual([
      'account_status',
      'full_name',
      'role',
      'user_id',
      'vehicles',
    ]);
    const empty = (
      await q(
        "INSERT INTO users(email,full_name,role) VALUES('empty@example.invalid','Empty','driver') RETURNING id",
      )
    )[0]!.id;
    await q(
      "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'synthetic',now())",
      [empty],
    );
    expect((await get('/me', await jwt({ sub: empty }))).body.vehicles).toEqual([]);
  });
  it('connector rejects bad reference encoding and incompatible vehicles', async () => {
    for (const code of ['bad%2Fcode', 'bad%5Ccode', 'bad%00code', 'bad%ZZ'])
      expect((await get(paths('connector').replace('ROAD0', code))).status).toBe(400);
    for (const no of ['0', '9', '01'])
      expect((await get(paths('connector').replace('/1?', `/${no}?`))).status).toBe(400);
    for (const no of ['3', '8'])
      expect((await get(paths('connector').replace('/1?', `/${no}?`))).status).toBe(404);
    await q("UPDATE vehicle_models SET connector_type='chademo' WHERE id=$1", [fixture.model]);
    expect((await get(paths('connector'))).status).toBe(404);
    expect((await get(paths('route'))).status).toBe(404);
    expect((await get(search('&soc_percent=15'))).body.items).toEqual([]);
    await q("UPDATE vehicle_models SET connector_type='ccs2' WHERE id=$1", [fixture.model]);
  });
  it('address endpoints validate consent text focus and reference format', async () => {
    for (const text of ['', 'x', '%00x', 'x'.repeat(121)])
      expect((await get(paths('autocomplete').replace('q=Synthetic', `q=${text}`))).status).toBe(
        400,
      );
    for (const kind of ['autocomplete', 'place', 'route'] as const)
      expect(
        (await get(paths(kind).replace('location_consent=true', 'location_consent=false'))).status,
      ).toBe(400);
    expect((await get(paths('autocomplete') + '&latitude=0')).status).toBe(400);
    expect((await get(paths('autocomplete') + '&latitude=0&longitude=0')).status).toBe(200);
    for (const ref of ['https://evil.invalid', 'auto:', 'auto:%00'])
      expect((await get(paths('place').replace('auto:test', ref))).status).toBe(400);
  });
  it.each(['autocomplete', 'place', 'route'] as const)(
    '%s sanitizes provider faults and never caches failed responses',
    async (kind) => {
      for (const failure of [
        '401',
        '403',
        '423',
        '429',
        '500',
        'network',
        'timeout',
        'json',
        'oversize',
        'schema',
        ...(kind === 'route' ? ['no_route', 'geometry'] : kind === 'place' ? ['nullcoords'] : []),
      ]) {
        fault = failure;
        const before = calls;
        const a = await get(paths(kind));
        expect(a.status).toBe(503);
        expect(JSON.stringify(a.body)).not.toMatch(/synthetic-private-key|https:|apikey/i);
        expect(calls).toBe(before + 1);
      }
      fault = '';
      expect((await get(paths(kind))).status).toBe(200);
    },
  );
  it('route uses canonical DB destination and real road units even when station is offline', async () => {
    await q('UPDATE charge_points SET is_online=false WHERE id=$1', [fixture.sites[0]!.cp]);
    const a = await get(paths('route'));
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({
      distance_m: 1234,
      duration_s: 50,
      quality: 'provider_estimate',
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [0.1, 0],
        ],
      },
    });
    expect((await get(paths('route') + '&destination=https://evil.invalid')).status).toBe(400);
    expect((await get(paths('route').replace('&latitude=0', ''))).status).toBe(400);
    await q('UPDATE sites SET latitude=NULL WHERE id=$1', [fixture.sites[0]!.id]);
    expect((await get(paths('route'))).body.error).toBe('station_location_unavailable');
  });
  it('cached provider responses recheck vehicle and station ownership compatibility and visibility', async () => {
    for (const kind of ['autocomplete', 'place', 'route'] as const) {
      expect((await get(paths(kind))).status).toBe(200);
      expect((await get(paths(kind))).body.cached).toBe(true);
    }
    await q('UPDATE vehicles SET driver_id=$2 WHERE id=$1', [fixture.vehicle, fixture.other]);
    try {
      for (const kind of ['autocomplete', 'place', 'route'] as const)
        expect((await get(paths(kind))).status).toBe(404);
    } finally {
      await q('UPDATE vehicles SET driver_id=$2 WHERE id=$1', [fixture.vehicle, fixture.driver]);
    }
    await q("UPDATE sites SET status='suspended' WHERE id=$1", [fixture.sites[0]!.id]);
    expect((await get(paths('route'))).status).toBe(404);
    expect((await get(paths('route') + '&include_vinfast_only=true')).status).toBe(400);
  });
  it('provider miss budget returns Retry-After while cache hits remain available', async () => {
    for (let i = 0; i < 30; i++) expect((await get(paths('autocomplete') + i)).status).toBe(200);
    const a = await get(paths('autocomplete') + 'overflow');
    expect(a.status).toBe(429);
    expect(a.headers.get('retry-after')).toBe('60');
    expect((await get(paths('autocomplete') + '0')).body.cached).toBe(true);
  });
  it('returns charging-end wait ranges and reselects the connector after Route ETA', async () => {
    const site = fixture.sites[0]!;
    await distance(0, 0);
    await q("UPDATE connectors SET status='Charging',max_power_kw=120 WHERE id=$1", [
      site.connector,
    ]);
    const second = (
      await q(
        "INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status,status_changed_at) VALUES($1,2,'ccs2',100,'Available',now()) RETURNING id",
        [site.cp],
      )
    )[0].id;
    const session = (
      await q(
        "INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,status,billing_mode,limit_value,cp_started_at,received_started_at,meter_start_wh) VALUES($1,$2,1,'WAIT','free_vend','unattributed','active','timed',20,now(),now(),0) RETURNING id",
        [site.connector, site.cp],
      )
    )[0].id;
    try {
      const withoutConsent = await get(search(smartRoad));
      expect(withoutConsent).toMatchObject({
        status: 200,
        body: { ranking_source: 'unavailable', items: [], total: 0 },
      });
      expect(calls).toBe(0);
      routeSummary = async () => summary(1000, 1800000);
      const actual = (await get(search(smartRoad + consent))).body.items.find(
        (s: any) => s.site_id === site.id,
      );
      expect(actual).toMatchObject({
        best_connector_id: site.connector,
        est_wait_min: 0,
        wait_at_arrival: { min_minutes: 0, max_minutes: 0, source: 'time_left_limit' },
        time_left: { kind: 'limit', target: 'charging_end' },
      });
      expect(
        actual.connectors.find((c: any) => c.connector_id === site.connector).available_now,
      ).toBe(false);
      expect(JSON.stringify(actual.time_left)).not.toMatch(/driver_id|session_id/);
    } finally {
      await q('DELETE FROM sessions WHERE id=$1', [session]);
      await q('DELETE FROM connectors WHERE id=$1', [second]);
    }
  });
  it('reuses roads across SoC and target changes and validates explicit retry', async () => {
    const query = '&sort=smart&location_consent=true';
    expect((await get(search(query + '&retry_routes=6000'))).status).toBe(400);
    expect((await get(search('&retry_routes=true'))).status).toBe(400);
    const first = await get(search(query));
    expect(first.status).toBe(200);
    const after = calls;
    expect(after).toBeGreaterThan(0);
    expect((await get(search(query + '&soc_percent=50'))).status).toBe(200);
    expect((await get(search(query + '&soc_percent=50&target_soc_percent=80'))).status).toBe(200);
    expect((await get(search(query + '&retry_routes=true'))).status).toBe(200);
    expect(calls).toBe(after);
  });
  it('arrival-energy contract keeps request intent, exact SoC, cost and unknown forecasts', async () => {
    for (const soc of [0, 80, 90, 100])
      expect((await get(search(`&sort=smart&soc_percent=${soc}`))).status).toBe(200);
    expect((await get(search('&sort=smart&target_soc_percent=1'))).status).toBe(200);
    expect((await get(search('&soc_percent=50&target_soc_percent=50.001'))).status).toBe(200);
    expect((await get(search('&soc_percent=50&target_soc_percent=50'))).status).toBe(400);
    const noRoad = (await get(search('&sort=smart&soc_percent=50&target_soc_percent=80'))).body;
    expect(noRoad.ranking_source).toBe('unavailable');
    expect(noRoad.items.every((x: any) => x.reach === 'unknown' && x.est_total_min === null)).toBe(
      true,
    );
    const route = (
      await get(search('&sort=smart&soc_percent=50&target_soc_percent=80&location_consent=true'))
    ).body;
    expect(route.ranking_source).toBe('vietmap_route');
    for (const x of route.items) {
      expect(x.arrival_forecast.arrival_soc_percent).toBeCloseTo(
        50 - (x.road_estimate.distance_m / 1000 / (300 * 0.75)) * 100,
      );
      expect(x.est_total_min).toBeCloseTo(x.est_drive_min + x.est_wait_min + x.est_charge_min);
      expect(x.est_cost_vnd_max).not.toBeNull();
    }
    await q('UPDATE vehicle_models SET battery_capacity_kwh=NULL WHERE id=$1', [fixture.model]);
    const missing = (
      await get(search('&sort=smart&soc_percent=50&target_soc_percent=80&location_consent=true'))
    ).body;
    expect(missing.estimate).toMatchObject({
      soc_percent: 50,
      target_soc_percent: 80,
      capacity_kwh: null,
    });
    expect(
      missing.items.every(
        (x: any) =>
          x.reach === 'unknown' &&
          x.est_charge_min === null &&
          x.est_total_min === null &&
          x.est_energy_kwh === null,
      ),
    ).toBe(true);
  });
});
