import { dispatchChangeAvailability } from '../src/ocpp-gateway/change-availability.js';
import { stationCommand } from '../src/operator-api/station-command.js';
import { runUserAction } from '../src/operator-api/admin-user-actions.js';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
// WP3/T31: real Postgres and OCPP transport; seeded inputs never replace business outputs.
import { Logger } from '@nestjs/common';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { RPCClient } from 'ocpp-rpc';
import { CsmsConfig } from '../src/config.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { createDb, Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { InboundSerializer } from '../src/ocpp-gateway/inbound-serializer.js';
import { OcppHandlers } from '../src/ocpp-gateway/ocpp-handlers.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { OcppServer } from '../src/ocpp-gateway/ocpp-server.js';
import { OfflineGraceService } from '../src/ocpp-gateway/offline-grace.service.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { ReplayDetector } from '../src/reconciliation/replay-detector.js';
import { runPricingSimulation } from '../src/operator-api/admin-pricing-simulator.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import {
  DriverChargingService,
  EnergyStartInput,
} from '../src/sessions/driver-charging.service.js';
import { freshConnectorStatus } from '../src/sessions/availability.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionReviewService } from '../src/sessions/session-review.service.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { ChargePointAuthService } from '../src/stations/charge-point-auth.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { MIGRATIONS_DIR, resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
const describeDb = url ? describe : describe.skip;
const policy: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};

async function freePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('observable effect not received');
}

describeDb('WP3/T31 WF-01 service journey with real OCPP + Postgres', () => {
  let db: Db;
  let server: OcppServer;
  let sessionsService: SessionsService;
  let registry: ConnectionRegistry;
  let chargePointPassword: string;
  let availabilityResponse: 'Accepted' | 'Rejected' | 'Scheduled' | 'silence';
  let grace: OfflineGraceService;
  let client: RPCClient;
  let service: DriverChargingService;
  let settlement: ChargeSettlementService;
  let config: CsmsConfig;
  let driver: number;
  let other: number;
  let admin: number;
  let vehicle: number;
  let connector: number;
  let input: EnergyStartInput;
  let startCount: number;
  let stopCount: number;
  let tag: string;
  let transaction: number;
  let startTimestamp: string;
  let meterStop: number;
  let startResponse: 'Accepted' | 'Rejected' | 'silence';
  let stopResponse: 'Accepted' | 'Rejected' | 'silence' | 'accepted_no_effect';
  let stopEffectBeforeReply: boolean;
  let triggerCount: number;
  let startBeforeReply: boolean;
  let authorizeRemoteStart: boolean;
  let remoteAuthorizeStatus: string | undefined;
  let extraClients: RPCClient[];
  const q = async (sql: string, args: unknown[] = []) => (await db.$client.query(sql, args)).rows;

  beforeAll(async () => {
    if (!url || new URL(url).pathname !== '/powerme_test')
      throw new Error('T31 requires powerme_test');
    Logger.overrideLogger(['error']);
    db = createDb(url);
  });
  beforeEach(async () => {
    extraClients = [];
    await resetAndMigrate(db.$client);
    const op = (
      await q("INSERT INTO operators(tax_code,legal_name) VALUES('T31','T31 Test') RETURNING id")
    )[0]!.id;
    const site = (
      await q(
        "INSERT INTO sites(site_code,operator_id,site_name) VALUES('T31',$1,'T31 Site') RETURNING id",
        [op],
      )
    )[0]!.id;
    const password = (chargePointPassword = randomBytes(18).toString('base64url'));
    const hash = await hashChargePointPassword(password);
    const cp = (
      await q(
        `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle,basic_auth_password_hash)
      VALUES('T31-CP','PM-D1-HCM-0031',$1,'awaiting_connection',$2) RETURNING id`,
        [site, hash],
      )
    )[0]!.id;
    connector = Number(
      (
        await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id', [
          cp,
        ])
      )[0]!.id,
    );
    for (const name of ['driver', 'other', 'admin']) {
      const id = Number(
        (
          await q('INSERT INTO users(email,full_name,role) VALUES($1,$2,$3) RETURNING id', [
            `${name}@t31.test`,
            name,
            name === 'admin' ? 'admin' : 'driver',
          ])
        )[0]!.id,
      );
      if (name === 'admin') {
        admin = id;
        await q('INSERT INTO admins(user_id) VALUES($1)', [id]);
        continue;
      }
      await q(
        "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'test-v1',now())",
        [id],
      );
      const account = (
        await q(
          'INSERT INTO credit_accounts(driver_id,balance_vnd) VALUES($1,200000) RETURNING id',
          [id],
        )
      )[0]!.id;
      await q(
        `INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,balance_after_vnd,adjustment_reason)
        VALUES($1,1,'adjustment',200000,200000,'manual')`,
        [account],
      );
      if (name === 'driver') driver = id;
      else other = id;
    }
    const model = (
      await q("INSERT INTO vehicle_models(brand,model_name) VALUES('Test','EV') RETURNING id")
    )[0]!.id;
    vehicle = Number(
      (
        await q(
          "INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number) VALUES($1,$2,'T31') RETURNING id",
          [driver, model],
        )
      )[0]!.id,
    );
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
      VALUES($1,'normal','00:00','24:00',5000,current_date-1)`,
      [op],
    );
    config = {
      databaseUrl: url!,
      ocppPort: await freePort(),
      heartbeatIntervalS: 300,
      sessionStartTimeoutS: 120,
      sessionHardCapH: 24,
      replaySkewThresholdS: 5,
      meterValueSampleIntervalS: 10,
      reconcileGapFactor: 3,
      reconcileEnergyToleranceWh: 1,
      consoleEnabled: false,
      consoleHost: '127.0.0.1',
      consolePort: 0,
      offlineGraceS: 60,
    };
    registry = new ConnectionRegistry(db);
    const sessions = (sessionsService = new SessionsService(
      db,
      new SessionStateMachine(),
      new ReconciliationService(db, config),
      config,
    ));
    settlement = new ChargeSettlementService(
      db,
      new CreditLedgerService(db),
      new LoyaltyService(policy),
      policy,
      config,
    );
    service = new DriverChargingService(db, registry, settlement, policy);
    grace = new OfflineGraceService(db, config, sessions, registry);
    server = new OcppServer(
      config,
      registry,
      new OcppMessageLogger(db),
      new InboundSerializer(),
      new ReplayDetector(5),
      new OcppHandlers(sessions, config, service),
      sessions,
      new ChargePointAuthService(db, config),
      grace,
    );
    await server.start();
    client = new RPCClient({
      endpoint: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      identity: 'T31-CP',
      password,
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
    } as unknown as ConstructorParameters<typeof RPCClient>[0]);
    availabilityResponse = 'Accepted';
    client.handle('ChangeAvailability', async () => {
      if (availabilityResponse === 'silence')
        await new Promise((resolve) => setTimeout(resolve, 300));
      return { status: availabilityResponse === 'silence' ? 'Accepted' : availabilityResponse };
    });
    startCount = 0;
    stopCount = 0;
    tag = '';
    transaction = 0;
    meterStop = 11000;
    startResponse = 'Accepted';
    stopResponse = 'Accepted';
    stopEffectBeforeReply = false;
    startBeforeReply = false;
    authorizeRemoteStart = false;
    remoteAuthorizeStatus = undefined;
    triggerCount = 0;
    client.handle('TriggerMessage', async () => {
      triggerCount++;
      return { status: 'Accepted' };
    });
    client.handle('RemoteStartTransaction', async ({ params }) => {
      startCount++;
      tag = (params as { idTag: string }).idTag;
      if (authorizeRemoteStart) {
        await client.call('StatusNotification', {
          connectorId: 1,
          errorCode: 'NoError',
          status: 'Preparing',
        });
        remoteAuthorizeStatus = (
          (await client.call('Authorize', { idTag: tag })) as { idTagInfo: { status: string } }
        ).idTagInfo.status;
        if (remoteAuthorizeStatus !== 'Accepted') return { status: 'Rejected' };
      }
      if (startBeforeReply) {
        startTimestamp = new Date().toISOString();
        transaction = (
          (await client.call('StartTransaction', {
            connectorId: 1,
            idTag: tag,
            meterStart: 1000,
            timestamp: startTimestamp,
          })) as { transactionId: number }
        ).transactionId;
      }
      if (startResponse === 'silence') await new Promise((resolve) => setTimeout(resolve, 300));
      return { status: startResponse === 'Rejected' ? 'Rejected' : 'Accepted' };
    });
    client.handle('RemoteStopTransaction', async () => {
      stopCount++;
      const response = stopResponse;
      if (stopEffectBeforeReply) await sendStop();
      if (response === 'silence') await new Promise((resolve) => setTimeout(resolve, 600));
      if (response === 'Accepted')
        setImmediate(() => {
          void sendStop().catch(() => undefined);
        });
      return { status: response === 'Rejected' ? 'Rejected' : 'Accepted' };
    });
    await client.connect();
    await client.call('BootNotification', { chargePointVendor: 'Test', chargePointModel: 'D1' });
    await client.call('StatusNotification', {
      connectorId: 1,
      errorCode: 'NoError',
      status: 'Available',
    });
    await until(async () => triggerCount === 2);
    input = {
      connectorId: connector,
      vehicleId: vehicle,
      energyLimitWh: 10000,
      mode: 'energy_kwh',
    };
  });
  afterEach(async () => {
    for (const extra of extraClients) await extra.close({ force: true });
    await client?.close({ force: true });
    await server?.stop();
    await until(
      async () =>
        (await q("SELECT 1 FROM charge_points WHERE serial_number='T31-CP' AND NOT is_online"))
          .length === 1,
    );
    await until(
      async () => db.$client.waitingCount === 0 && db.$client.idleCount === db.$client.totalCount,
    );
    grace?.cancelAll();
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  /**
   * After `createStation().start()`: wait until the gun is bookable on the NEW connection (the rule
   * of DriverReservations, current epoch) and the connection has gone quiet. `connectors.status` is
   * already 'Available' from the earlier client, so it proves nothing. After connecting, CSMS also
   * sends TriggerMessage for connector 0, then 1; a StatusNotification answer received after the
   * booking transaction began has last_message_at > now() there and gives `connector_unavailable`.
   * The simulator has two guns: boot reports 0, 1, 2; trigger 0 reports 1, 2; trigger 1 reports 1.
   */
  async function simulatorSettled() {
    const statusFrames = 6;
    await until(async () => {
      const epoch = registry.get('T31-CP')?.epoch;
      if (epoch === undefined) return false;
      return (
        (
          await q(
            `SELECT 1 FROM connectors c JOIN charge_points cp ON cp.id=c.charge_point_id
             WHERE c.id=$1 AND c.status='Available' AND cp.is_online AND cp.current_epoch=$2
               AND ${freshConnectorStatus('$3')}
               AND (SELECT count(*) FROM ocpp_message_log m WHERE m.charge_point_id=cp.id
                 AND m.epoch=$2 AND m.direction='in' AND m.action='StatusNotification')>=$4`,
            [connector, epoch, policy.stationStaleAfterMs, statusFrames],
          )
        ).length === 1
      );
    });
  }

  it('reservation offline PIN before expiry releases 20000 after reconnect without a fee', async () => {
    const { DriverReservations } = await import('../src/sessions/driver-reservations.js');
    const simModule = '../../../simulator/d1-hmi/station.mjs';
    const { createStation } = await import(simModule);
    await client.close({ force: true });
    await until(async () => !registry.get('T31-CP'));
    const station = createStation({
      cpId: 'T31-CP',
      authPassword: chargePointPassword,
      csmsUrl: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      retryMs: 100,
    });
    const bookings = new DriverReservations(db, registry, policy.stationStaleAfterMs, 2);
    try {
      await station.start();
      await simulatorSettled();
      const booking = await bookings.create(
        String(driver),
        String(connector),
        String(vehicle),
        String((await q('SELECT site_id FROM charge_points LIMIT 1'))[0].site_id),
        480,
      );
      expect(booking.held_vnd).toBe(20000);
      expect((await station.act('drop', { seconds: 3 })).ok).toBe(true);
      await until(async () => !registry.get('T31-CP'));
      expect((await station.act('checkIn', { connector: 1, pin: booking.pin })).ok).toBe(true);
      expect(
        (await bookings.read(String(driver), String(booking.reservation_no), null)).held_vnd,
      ).toBe(20000);
      await until(
        async () =>
          (await bookings.read(String(driver), String(booking.reservation_no), null)).status ===
          'fulfilled',
      );
      expect(Date.now()).toBeGreaterThan(booking.expires_at.getTime());
      expect(
        (await bookings.read(String(driver), String(booking.reservation_no), null)).held_vnd,
      ).toBe(0);
      expect(
        await q("SELECT id FROM credit_transactions WHERE transaction_type='reservation_fee'"),
      ).toHaveLength(0);
      expect(
        +(await q('SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1', [driver]))[0]
          .balance_vnd,
      ).toBe(200000);
    } finally {
      await station.close();
    }
  }, 20000);
  it('T220 reservation on Type 2 accepts a CCS2 model; no-show replay posts exactly one fee', async () => {
    await q("UPDATE connectors SET connector_type='type2' WHERE id=$1", [connector]);
    client.handle('ReserveNow', async () => ({ status: 'Accepted' }));
    const booking = await service.reservations.create(
      String(driver),
      String(connector),
      String(vehicle),
      String((await q('SELECT site_id FROM charge_points LIMIT 1'))[0].site_id),
      480,
    );
    await q(
      "UPDATE reservations SET created_at=now()-interval '16 minutes', expires_at=now()-interval '1 minute' WHERE reservation_no=$1",
      [booking.reservation_no],
    );
    const outcome = {
      vendorId: 'vn.powerme.reservation',
      messageId: 'Outcome',
      data: JSON.stringify({
        number: booking.reservation_no,
        gun: 1,
        outcome: 'absent',
        at: Date.now(),
      }),
    };
    for (let n = 0; n < 2; n++)
      expect(await client.call('DataTransfer', outcome)).toEqual({ status: 'Accepted' });
    expect(
      await q(
        "SELECT amount_vnd FROM credit_transactions WHERE transaction_type='reservation_fee'",
      ),
    ).toEqual([{ amount_vnd: '-20000' }]);
    expect(
      +(await q('SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1', [driver]))[0]
        .balance_vnd,
    ).toBe(180000);
  });
  it('reservation HTTP create, owner detail, filtered list and cancellation', async () => {
    const { createDriverListener } = await import('../src/driver/driver.http.js');
    const { createServer } = await import('node:http');
    const { RoadDiscovery } = await import('../src/driver/road-discovery.js');
    const { VietmapAdapter } = await import('../src/driver/vietmap.js');
    const road = new RoadDiscovery(db, new VietmapAdapter());
    let seconds = 721;
    road.route = async () => ({
      site_id: '1',
      distance_m: 100,
      duration_s: seconds,
      geometry: { type: 'LineString', coordinates: [] },
      traffic_quality: 'unknown',
      computed_at: new Date().toISOString(),
      cached: false,
      quality: 'provider_estimate',
    });
    const http = createServer(createDriverListener(db, service, { devAuth: true }, road));
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const base =
      'http://127.0.0.1:' +
      (http.address() as { port: number }).port +
      '/api/driver/v1/reservations';
    const headers = { 'X-Driver-Id': String(driver), 'Content-Type': 'application/json' };
    client.handle('ReserveNow', async () => ({ status: 'Accepted' }));
    client.handle('CancelReservation', async () => ({ status: 'Accepted' }));
    try {
      const body = JSON.stringify({
        connector_id: String(connector),
        vehicle_id: String(vehicle),
        latitude: 10.77,
        longitude: 106.7,
        location_consent: true,
      });
      const sendBooking = (path: string) => fetch(base + path, { method: 'POST', headers, body });
      expect((await sendBooking('')).status).toBe(409);
      expect(await q('SELECT id FROM reservations')).toHaveLength(0);
      seconds = 480;
      expect(await (await sendBooking('/preview')).json()).toMatchObject({
        eta_seconds: 480,
        buffer_minutes: 3,
        hold_minutes: 11,
        eligible: true,
        held_vnd: 20000,
        late_cancel_fee_vnd: 10000,
        no_show_fee_vnd: 20000,
        free_cancel_grace_seconds: 60,
        late_cancel_window_seconds: 300,
        policy_version: 'eta-tariff-v1',
      });
      const result = await fetch(base, {
        method: 'POST',
        headers,
        body,
      });
      expect(result.status).toBe(201);
      const { reservation_no, pin } = (await result.json()) as {
        reservation_no: number;
        pin: string;
      };
      expect(pin).toMatch(/^\d{6}$/);
      const detail = base + '/' + reservation_no;
      expect((await fetch(detail, { headers: { 'X-Driver-Id': String(other) } })).status).toBe(404);
      const list = (await (await fetch(base + '?status=active', { headers })).json()) as {
        items: unknown[];
      };
      expect(list.items).toHaveLength(1);
      expect((await fetch(detail + '/cancel', { method: 'POST', headers })).status).toBe(202);
      await client.call('DataTransfer', {
        vendorId: 'vn.powerme.reservation',
        messageId: 'Outcome',
        data: JSON.stringify({
          gun: 1,
          number: reservation_no,
          outcome: 'cancelled',
          at: Date.now(),
        }),
      });
      expect(await (await fetch(detail, { headers })).json()).toMatchObject({
        status: 'cancelled_free',
        held_vnd: 0,
      });
    } finally {
      await new Promise<void>((r) => http.close(() => r()));
    }
  });
  async function observedStart(
    key = 'start',
    staff?: { userId: string; operatorId: string; siteId: string; chargePointId: string },
  ) {
    await service.start(driver, key, input, staff);
    startTimestamp = new Date().toISOString();
    const result = (await client.call('StartTransaction', {
      connectorId: 1,
      idTag: tag,
      meterStart: 1000,
      timestamp: startTimestamp,
    })) as { transactionId: number };
    transaction = result.transactionId;
    return (await service.getStart(driver, key)).sessionId!;
  }
  async function meter(value: string, unit = 'Wh') {
    await client.call('MeterValues', {
      connectorId: 1,
      transactionId: transaction,
      meterValue: [
        {
          timestamp: new Date().toISOString(),
          sampledValue: [{ value, unit, measurand: 'Energy.Active.Import.Register' }],
        },
      ],
    });
  }
  it('T249 / TC-F21-03 TC-F21-06 streams OCPP samples and power limit codes, resumes, and enforces ownership', async () => {
    const { createServer } = await import('node:http');
    const { SignJWT } = await import('jose');
    const { default: WebSocket } = await import('ws');
    const { attachTelemetry } = await import('../src/console/telemetry.js');
    const secret = new TextEncoder().encode('t249-integration-secret-only-for-local-postgres');
    const driverApi = { secret, issuer: 't249', audience: 'driver', devAuth: false };
    const tokenFor = (id: number) =>
      new SignJWT({ role: 'driver' })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setIssuer(driverApi.issuer)
        .setAudience(driverApi.audience)
        .setSubject(String(id))
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(secret);
    const session = await observedStart();
    const http = createServer();
    const closeTelemetry = attachTelemetry(http, db, { ...config, driverApi });
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('missing test listener');
    const subscribe = (token: string, after = '0') => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${address.port}/api/driver/v1/sessions/${session}/telemetry`,
      );
      ws.once('open', () => ws.send(JSON.stringify({ token, after })));
      return ws;
    };
    try {
      const token = await tokenFor(driver);
      const live = subscribe(token);
      const liveBatch = once(live, 'message');
      await meter('1050');
      const first = JSON.parse((await liveBatch)[0].toString());
      expect(first.samples).toEqual([expect.objectContaining({ value: '1050.000' })]);
      const frames = await q(
        `SELECT l.id::text FROM meter_values m JOIN ocpp_message_log l
          ON l.id=m.message_log_id AND l.received_at=m.received_at
          WHERE m.id=$1 AND l.action='MeterValues'`,
        [first.cursor],
      );
      expect(frames).toEqual([{ id: first.samples[0].message_log_id }]);
      live.terminate();
      await meter('1100');
      const resumed = subscribe(token, first.cursor);
      const next = JSON.parse((await once(resumed, 'message'))[0].toString());
      expect(next.samples).toEqual([expect.objectContaining({ value: '1100.000' })]);
      expect(BigInt(next.cursor)).toBeGreaterThan(BigInt(first.cursor));
      await q(
        `WITH second_gun AS (
        INSERT INTO connectors(charge_point_id,connector_no)
        SELECT charge_point_id,2 FROM sessions WHERE id=$1 RETURNING id,charge_point_id
      )
      INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,
        status,cp_started_at,received_started_at,meter_start_wh)
      SELECT id,charge_point_id,2,'SHARING','free_vend','unattributed','active',now(),now(),0
      FROM second_gun`,
        [session],
      );
      const samples = [
        { soc: 50, actual: 60, offered: 60, temperature: 30, reason: null },
        { soc: 80, actual: 40, offered: 60, temperature: 30, reason: 'battery_nearly_full' },
        { soc: 50, actual: 50, offered: 50, temperature: 55, reason: 'station_limiting_power' },
        { soc: 50, actual: 40, offered: 40, temperature: 30, reason: 'station_sharing_power' },
      ];
      for (const sample of samples) {
        const message = once(resumed, 'message');
        await client.call('MeterValues', {
          connectorId: 1,
          transactionId: transaction,
          meterValue: [
            {
              timestamp: new Date().toISOString(),
              sampledValue: [
                { measurand: 'SoC', value: String(sample.soc), unit: 'Percent' },
                { measurand: 'Power.Active.Import', value: String(sample.actual), unit: 'kW' },
                { measurand: 'Power.Offered', value: String(sample.offered), unit: 'kW' },
                { measurand: 'Temperature', value: String(sample.temperature), unit: 'Celsius' },
              ],
            },
          ],
        });
        expect(JSON.parse((await message)[0].toString()).samples).toContainEqual(
          expect.objectContaining({
            measurand: 'Power.Active.Import',
            power_limit_reason: sample.reason,
          }),
        );
      }
      resumed.terminate();
      const denied = subscribe(await tokenFor(other));
      const onSample = jest.fn();
      denied.on('message', onSample);
      const [code, reason] = await once(denied, 'close');
      expect([code, reason.toString()]).toEqual([1008, 'session_not_found']);
      expect(onSample).not.toHaveBeenCalled();
    } finally {
      closeTelemetry();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    }
  });
  async function sendStop() {
    return client.call('StopTransaction', {
      transactionId: transaction,
      meterStop,
      timestamp: new Date().toISOString(),
      reason: 'Remote',
    });
  }

  async function secondChargePoint() {
    const cp = (
      await q(`INSERT INTO charge_points(serial_number,site_id,lifecycle,basic_auth_password_hash)
      SELECT 'T72-SECOND',site_id,'awaiting_connection',basic_auth_password_hash FROM charge_points
      WHERE serial_number='T31-CP' RETURNING id`)
    )[0]!.id;
    await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)', [cp]);
    const second = new RPCClient({
      endpoint: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      identity: 'T72-SECOND',
      password: chargePointPassword,
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
    } as unknown as ConstructorParameters<typeof RPCClient>[0]);
    extraClients.push(second);
    second.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    await second.connect();
    await second.call('BootNotification', { chargePointVendor: 'Test', chargePointModel: 'D1' });
    return second;
  }

  async function authorize(idTag = tag, caller = client) {
    return caller.call('Authorize', { idTag });
  }

  it('T72 AuthorizeRemoteTxRequests accepts a reserved P3 intent before RemoteStart replies and starts once', async () => {
    await q('UPDATE credit_accounts SET balance_vnd=50000 WHERE driver_id=$1', [driver]);
    // Three nested OCPP calls run before the RemoteStart reply; this is not a timeout case, so the
    // 150 ms limit for silent stations does not apply.
    service = new DriverChargingService(db, registry, settlement, {
      ...policy,
      commandTimeoutMs: 5000,
    });
    authorizeRemoteStart = true;
    startBeforeReply = true;
    const result = await service.start(driver, 'authorize-before-reply', input);
    expect(remoteAuthorizeStatus).toBe('Accepted');
    expect(result).toMatchObject({ outcome: 'active', effectConfirmed: true });
    expect(startCount).toBe(1);
    expect(
      await q("SELECT 1 FROM sessions WHERE driver_id=$1 AND payment_mode='csms_billed'", [driver]),
    ).toHaveLength(1);
    expect(await authorize()).toEqual({ idTagInfo: { status: 'Invalid' } });
  });

  it('T72 Authorize accepts a pending intent repeatedly without creating sessions or double-reserving credit', async () => {
    await service.start(driver, 'auth-pending', input);
    const before = await q('SELECT * FROM driver_charge_intents');
    for (let i = 0; i < 2; i++)
      expect(await authorize()).toEqual({ idTagInfo: { status: 'Accepted' } });
    expect(await q('SELECT * FROM driver_charge_intents')).toEqual(before);
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);
  });

  it('T72 Authorize keeps a timed-out pending start recoverable within its original connection', async () => {
    startResponse = 'silence';
    expect((await service.start(driver, 'auth-unknown', input)).outcome).toBe('unknown');
    expect(await authorize()).toEqual({ idTagInfo: { status: 'Accepted' } });
    expect((await service.getStart(driver, 'auth-unknown')).outcome).toBe('unknown');
    expect(startCount).toBe(1);
  });

  it('T72 Authorize refuses forged P3 tags and a valid intent sent by another authenticated charge point', async () => {
    await service.start(driver, 'auth-binding', input);
    expect(await authorize('P3000000000000000000')).toEqual({ idTagInfo: { status: 'Invalid' } });
    expect(await authorize(tag, await secondChargePoint())).toEqual({
      idTagInfo: { status: 'Invalid' },
    });
    expect(await authorize()).toEqual({ idTagInfo: { status: 'Accepted' } });
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);
  });

  it.each([
    ['rejected', "UPDATE driver_charge_intents SET state='rejected',reserved_vnd=0"],
    [
      'released',
      "UPDATE driver_charge_intents SET state='released',reserved_vnd=0,connector_released_at=now()",
    ],
    ['settled', "UPDATE driver_charge_intents SET state='settled'"],
    ['effect', "UPDATE driver_charge_intents SET state='effect'"],
    ['suspended driver', "UPDATE users SET account_status='suspended' WHERE role='driver'"],
    ['closed credit', "UPDATE credit_accounts SET status='closed',closed_at=now()"],
    ['insufficient credit', 'UPDATE credit_accounts SET balance_vnd=30000'],
    ['released reserve', 'UPDATE driver_charge_intents SET reserved_vnd=0'],
    ['disabled charge point', "UPDATE charge_points SET lifecycle='disabled'"],
    ['inactive operator', "UPDATE operators SET status='suspended'"],
    ['unowned vehicle', 'UPDATE vehicles SET driver_id=(SELECT max(user_id) FROM drivers)'],
    [
      'command mismatch',
      "UPDATE remote_commands SET payload=jsonb_set(payload,'{idTag}','\"forged\"')",
    ],
  ])('T72 Authorize refuses a pending app tag after %s', async (_reason, mutation) => {
    await service.start(driver, 'auth-deny', input);
    await q(mutation);
    const before = await q('SELECT * FROM driver_charge_intents');
    expect(await authorize()).toEqual({ idTagInfo: { status: 'Invalid' } });
    expect(await q('SELECT * FROM driver_charge_intents')).toEqual(before);
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);
  });

  it('T72 Authorize refuses a previous-epoch intent after a real reconnect', async () => {
    await service.start(driver, 'auth-old-epoch', input);
    await client.close({ force: true });
    await until(async () => !registry.get('T31-CP'));
    client = new RPCClient({
      endpoint: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      identity: 'T31-CP',
      password: chargePointPassword,
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
    } as unknown as ConstructorParameters<typeof RPCClient>[0]);
    client.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    await client.connect();
    expect(await authorize()).toEqual({ idTagInfo: { status: 'Invalid' } });
    expect((await service.getStart(driver, 'auth-old-epoch')).outcome).toBe('accepted');
  });

  it.each(['MeterValues', 'StopTransaction'] as const)(
    'T72 session_charge_point_mismatch rejects %s over authenticated OCPP without business mutation',
    async (action) => {
      const sid = await observedStart();
      const second = await secondChargePoint();
      const snapshot = async () =>
        Promise.all([
          q('SELECT * FROM sessions ORDER BY id'),
          q('SELECT * FROM meter_values ORDER BY id'),
          q('SELECT * FROM reconciliation_records ORDER BY id'),
          q('SELECT * FROM session_status_history ORDER BY id'),
          q('SELECT * FROM driver_charge_intents ORDER BY id'),
          q('SELECT * FROM charge_settlement_jobs ORDER BY session_id'),
          q('SELECT * FROM credit_transactions ORDER BY id'),
          q('SELECT * FROM loyalty_transactions ORDER BY id'),
        ]);
      const before = await snapshot();
      const sample = [
        { timestamp: new Date().toISOString(), sampledValue: [{ value: '11000', unit: 'Wh' }] },
      ];
      const params =
        action === 'MeterValues'
          ? { connectorId: 1, transactionId: transaction, meterValue: sample }
          : {
              transactionId: transaction,
              meterStop: 11000,
              timestamp: new Date().toISOString(),
              transactionData: sample,
            };
      await expect(second.call(action, params)).rejects.toMatchObject({
        rpcErrorCode: 'GenericError',
        message: 'session_charge_point_mismatch',
      });
      expect(await snapshot()).toEqual(before);
      expect(
        await q(
          `SELECT 1 FROM ocpp_message_log l JOIN charge_points cp ON cp.id=l.charge_point_id
        WHERE cp.serial_number='T72-SECOND' AND l.action=$1 AND l.direction='in' AND l.message_type=2`,
          [action],
        ),
      ).toHaveLength(1);
      if (action === 'MeterValues') {
        expect(await client.call(action, params)).toEqual({});
        expect(await q('SELECT 1 FROM meter_values WHERE session_id=$1', [sid])).toHaveLength(1);
      } else {
        expect(await client.call(action, params)).toEqual({ idTagInfo: { status: 'Accepted' } });
        expect((await service.progress(driver, sid)).status).toBe('reconciled');
        expect(
          await q('SELECT 1 FROM charge_settlement_jobs WHERE session_id=$1', [sid]),
        ).toHaveLength(1);
      }
    },
  );

  it('operator reset and stop are audited, scoped and idempotent over OCPP', async () => {
    const row = (
      await q(
        "SELECT cp.id,s.operator_id,s.id::text AS site_id FROM charge_points cp JOIN sites s ON s.id=cp.site_id WHERE cp.serial_number='T31-CP'",
      )
    )[0]!;
    const actor = {
      userId: String(admin),
      role: 'operator_staff' as const,
      operatorId: row.operator_id,
      // T209: the charge point's site.
      siteId: row.site_id,
    };
    const request_id = 'be4de186-adb1-4a57-9ca2-cd43074579a3';
    let resets = 0;
    client.handle('Reset', async () => {
      resets++;
      return { status: 'Accepted' };
    });
    const reset = () => stationCommand(db, registry, actor, row.id, 'reset', { request_id });
    expect(await reset()).toMatchObject({ status: 'accepted' });
    expect(await reset()).toMatchObject({ status: 'accepted' });
    expect(resets).toBe(1);
    const sid = await observedStart();
    await expect(
      stationCommand(db, registry, actor, row.id, 'reset', {
        request_id: 'fbb77ef1-f402-4951-a69d-72e3501c228e',
      }),
    ).rejects.toThrow();
    const stop = () =>
      stationCommand(db, registry, actor, row.id, 'stop', { session_id: String(sid), request_id });
    expect(await stop()).toMatchObject({ status: 'accepted' });
    expect(await stop()).toMatchObject({ status: 'accepted' });
    expect(stopCount).toBe(1);
  });
  it.each([false, true])(
    'DS01 full journey (staff assisted %s), debit and earn once',
    async (assisted) => {
      expect((await service.findStations(driver, vehicle)).items).toHaveLength(1);
      expect(
        (await service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1)).connector_id,
      ).toBe(String(connector));
      const key = assisted ? 'staff:acceptance' : 'start';
      const row = (
        await q(
          'SELECT cp.id,s.operator_id,s.id::text AS site_id FROM charge_points cp JOIN sites s ON s.id=cp.site_id WHERE cp.serial_number=$1',
          ['T31-CP'],
        )
      )[0]!;
      const staffUser = assisted
        ? (
            await q(
              "INSERT INTO users(email,full_name,role) VALUES('operator@t31.test','operator','operator_staff') RETURNING id",
            )
          )[0]!.id
        : null;
      if (staffUser) {
        await q(
          "INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'manager')",
          [staffUser, row.operator_id],
        );
        await q('UPDATE sites SET operator_user_id=$1,updated_at=now() WHERE id=$2', [
          staffUser,
          row.site_id,
        ]);
      }
      const staff = assisted
        ? {
            userId: staffUser,
            operatorId: row.operator_id,
            siteId: row.site_id,
            chargePointId: row.id,
          }
        : undefined;
      const sid = await observedStart(key, staff);
      if (staff)
        expect(
          (
            await q(
              "SELECT requested_by FROM remote_commands WHERE action='RemoteStartTransaction'",
            )
          )[0]!.requested_by,
        ).toBe(staffUser);
      expect((await service.getStart(driver, key)).outcome).toBe('active');
      await meter('6000');
      expect((await service.progress(driver, sid)).consumed_wh).toBe('5000');
      await meter('11000');
      await until(
        async () =>
          (await q('SELECT 1 FROM charging_statements WHERE session_id=$1', [sid])).length === 1,
      );
      expect((await service.getStart(driver, key)).outcome).toBe('reconciled');
      expect(await service.statement(driver, sid)).toMatchObject({
        energy_wh: '10000',
        amount_vnd: '50000',
        earned_points: '50',
      });
      expect(
        (await q('SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1', [driver]))[0]!
          .balance_vnd,
      ).toBe('150000');
      expect(
        (await q('SELECT points_balance FROM loyalty_accounts WHERE driver_id=$1', [driver]))[0]!
          .points_balance,
      ).toBe('50');
      expect(startCount).toBe(1);
      expect(stopCount).toBe(1);
      await sendStop();
      expect(await settlement.settle(sid)).toBe('already_posted');
      expect(
        await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
      ).toHaveLength(1);
      expect(
        await q("SELECT 1 FROM loyalty_transactions WHERE transaction_type='earn'"),
      ).toHaveLength(1);
    },
  );
  it('T72 persists retry work and ACKs stop despite a real ledger write failure', async () => {
    const sid = await observedStart();
    await q(`CREATE FUNCTION test_billing_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic transient billing fault' USING ERRCODE='40001'; END $$;
      CREATE TRIGGER test_billing_failure BEFORE INSERT ON credit_transactions
      FOR EACH ROW EXECUTE FUNCTION test_billing_failure()`);
    expect(await sendStop()).toEqual({ idTagInfo: { status: 'Accepted' } });
    expect(
      (await q('SELECT * FROM charge_settlement_jobs WHERE session_id=$1', [sid]))[0],
    ).toMatchObject({ state: 'pending', reason: 'transient_error', last_error_code: '40001' });
    expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
    expect(
      (await q('SELECT connector_released_at,reserved_vnd FROM driver_charge_intents'))[0],
    ).toMatchObject({ connector_released_at: expect.any(Date), reserved_vnd: '50000' });
    await q(
      'DROP TRIGGER test_billing_failure ON credit_transactions; DROP FUNCTION test_billing_failure()',
    );
    await q('UPDATE charge_settlement_jobs SET next_attempt_at=now()');
    const restarted = new ChargeSettlementService(
      db,
      new CreditLedgerService(db),
      new LoyaltyService(policy),
      policy,
    );
    await Promise.all([restarted.retryPending(), settlement.retryPending()]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('50000');
    expect(
      await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
    ).toHaveLength(1);
    expect(
      await q("SELECT 1 FROM loyalty_transactions WHERE transaction_type='earn'"),
    ).toHaveLength(1);
  });

  it('T72 review exposes pending reason and resumes after reconciliation', async () => {
    const sid = await observedStart();
    meterStop = 6000;
    await meter('6010');
    expect(await sendStop()).toEqual({ idTagInfo: { status: 'Accepted' } });
    expect(
      (await q('SELECT * FROM charge_settlement_jobs WHERE session_id=$1', [sid]))[0],
    ).toMatchObject({ state: 'pending', reason: 'awaiting_reconciliation' });
    const review = new SessionReviewService(db, settlement);
    expect(
      await review.resolveReview(sid, await operator(), 'meter_confirmed', 'Verified final meter'),
    ).toMatchObject({ status: 'reconciled', settlement: 'posted' });
    expect((await service.statement(driver, sid)).amount_vnd).toBe('25000');
  });

  it.each([
    [1499, 1],
    [1500, 2],
    [1999, 2],
  ])('T72 BR-P45 %s milli-VND rounds once to %s VND', async (energy, amount) => {
    await q('UPDATE tariff_periods SET price_per_kwh_vnd=1');
    const sid = await observedStart();
    meterStop = 1000 + energy;
    await sendStop();
    expect((await service.statement(driver, sid)).amount_vnd).toBe(String(amount));
  });

  it('T228 a driver locked between StartTransaction and StopTransaction still charges to the end and settles', async () => {
    const sid = await observedStart();
    // Admin locks through the real route function (state machine, same transaction as the HTTP route).
    await runUserAction(
      db,
      { userId: String(admin), isMaster: false, ip: '127.0.0.1' },
      { kind: 'lock', id: String(driver), methods: ['POST'] },
      'POST',
      { note: 'Khoá giữa phiên sạc' },
    );
    expect(
      (await q('SELECT account_status::text AS s FROM users WHERE id=$1', [driver]))[0]!.s,
    ).toBe('suspended');
    meterStop = 3000;
    await meter('2000');
    await sendStop();
    expect((await q('SELECT status::text AS s FROM sessions WHERE id=$1', [sid]))[0]!.s).toBe(
      'reconciled',
    );
    expect(
      (
        await q('SELECT state::text AS s FROM charge_settlement_jobs WHERE session_id=$1', [sid])
      )[0]!.s,
    ).toBe('posted');
    // 2 kWh × 5.000 VND: one session_debit and a statement, as for an active account. (Read from the
    // DB: `service.statement` is the driver's own API, which a suspended account cannot call.)
    expect(
      await q(
        `SELECT amount_vnd::text AS amount FROM charging_statements WHERE session_id=$1 AND driver_id=$2`,
        [sid, driver],
      ),
    ).toEqual([{ amount: '10000' }]);
    expect(
      await q(
        `SELECT amount_vnd::text AS amount FROM credit_transactions
         WHERE session_id=$1 AND transaction_type='session_debit'`,
        [sid],
      ),
    ).toEqual([{ amount: '-10000' }]);
  });

  it('T72 pending billing frees the stopped connector but preserves its credit liability', async () => {
    const sid = await observedStart();
    meterStop = 500;
    await sendStop();
    expect((await service.getStart(driver, 'start')).outcome).toBe('review');
    await client.call('StatusNotification', {
      connectorId: 1,
      errorCode: 'NoError',
      status: 'Available',
    });
    const ownVehicle = (
      await q(
        `INSERT INTO vehicles(driver_id,vehicle_model_id,plate_number)
      SELECT $1,vehicle_model_id,'other' FROM vehicles WHERE id=$2 RETURNING id`,
        [other, vehicle],
      )
    )[0]!.id;
    expect(
      (await service.start(other, 'next', { ...input, vehicleId: Number(ownVehicle) })).outcome,
    ).toBe('accepted');
    expect(
      (await q('SELECT reserved_vnd FROM driver_charge_intents WHERE session_id=$1', [sid]))[0]!
        .reserved_vnd,
    ).toBe('50000');
  });

  async function operator() {
    const id = Number(
      (
        await q(
          `INSERT INTO users(email,full_name,role) VALUES('op@t72.test','Operator','operator_staff') RETURNING id`,
        )
      )[0]!.id,
    );
    await q(
      `INSERT INTO operator_staff(user_id,operator_id,staff_role) SELECT $1,operator_id,'manager' FROM sites LIMIT 1`,
      [id],
    );
    await q(
      'UPDATE sites SET operator_user_id=$1,updated_at=now() WHERE id=(SELECT id FROM sites LIMIT 1)',
      [id],
    );
    return id;
  }
  async function status(value: string) {
    await client.call('StatusNotification', {
      connectorId: 1,
      errorCode: 'NoError',
      status: value,
    });
  }
  async function lateFrame(savedTag: string, stamp = new Date().toISOString()) {
    startTimestamp = stamp;
    transaction = (
      (await client.call('StartTransaction', {
        connectorId: 1,
        idTag: savedTag,
        meterStart: 1000,
        timestamp: stamp,
      })) as { transactionId: number }
    ).transactionId;
    return transaction;
  }

  it('T72 uncertain start needs accepted fencing and observed unavailable before release/restore', async () => {
    const op = await operator();
    startResponse = 'silence';
    const intent = await service.start(driver, 'uncertain', input);
    expect(intent.outcome).toBe('unknown');
    await expect(
      service.beginStartRecovery(admin, intent.intentId, 'verify'),
    ).rejects.toMatchObject({ code: 'not_found' });
    await service.beginStartRecovery(op, intent.intentId, 'Checked site, disable before releasing');
    await expect(service.completeStartRecovery(op, intent.intentId)).rejects.toMatchObject({
      code: 'recovery_evidence_incomplete',
    });
    await status('Unavailable');
    await service.completeStartRecovery(op, intent.intentId);
    expect((await service.getStart(driver, 'uncertain')).outcome).toBe('released');
    expect(
      (await q('SELECT reserved_vnd FROM driver_charge_intents WHERE id=$1', [intent.intentId]))[0]!
        .reserved_vnd,
    ).toBe('0');
    const [point] = await q('SELECT charge_point_id FROM connectors WHERE id=$1', [connector]);
    expect(
      await registry.syncAvailability(Number(point.charge_point_id), 'T31-CP', 'in_service', null),
    ).toEqual([]);
    expect(
      await q(
        `SELECT payload FROM remote_commands WHERE charge_point_id=$1
        AND action='ChangeAvailability' ORDER BY id DESC LIMIT 1`,
        [point.charge_point_id],
      ),
    ).toEqual([{ payload: { connectorId: 1, type: 'Inoperative' } }]);
    expect(
      await registry.syncAvailability(
        Number(point.charge_point_id),
        'T31-CP',
        'in_service',
        op,
        undefined,
        { connectorNo: 1, status: 'operative' },
      ),
    ).toEqual(['connector_held_for_recovery']);
    expect(
      await q(
        `SELECT payload FROM remote_commands WHERE charge_point_id=$1
        AND action='ChangeAvailability' ORDER BY id DESC LIMIT 1`,
        [point.charge_point_id],
      ),
    ).toEqual([{ payload: { connectorId: 1, type: 'Inoperative' } }]);
    const bootFence = new Promise<unknown>((resolve) => {
      client.handle('ChangeAvailability', async ({ params }) => {
        resolve(params);
        return { status: 'Accepted' };
      });
    });
    await client.call('BootNotification', { chargePointVendor: 'Test', chargePointModel: 'D1' });
    expect(await bootFence).toEqual({ connectorId: 1, type: 'Inoperative' });
    // An Operative prepared before this hold must still be checked at dispatch.
    const [stale] = await q(
      `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,sent_at)
       VALUES($1,0,'ChangeAvailability','{"connectorId":0,"type":"Operative"}','sent',now()) RETURNING id`,
      [point.charge_point_id],
    );
    expect(
      await dispatchChangeAvailability(db, Number(stale.id), registry.get('T31-CP')!.client, 150),
    ).toBe('rejected');
    await service.restoreRecoveredConnector(op, intent.intentId);
    await expect(service.start(driver, 'fresh', input)).rejects.toMatchObject({
      code: 'connector_unavailable',
    });
    await status('Available');
    startResponse = 'Accepted';
    expect((await service.start(driver, 'fresh', input)).outcome).toBe('accepted');
    expect(startCount).toBe(2);
  });

  it.each(['Rejected', 'silence', 'Scheduled'] as const)(
    'T72 retries unsuccessful fence %s and restore without resending start',
    async (response) => {
      const op = await operator();
      startResponse = 'silence';
      const intent = await service.start(driver, 'unknown', input);
      availabilityResponse = response;
      const initial = await service.beginStartRecovery(op, intent.intentId, 'site checked');
      expect(initial.fence_status).toBe(
        response === 'Rejected' ? 'rejected' : response === 'Scheduled' ? 'scheduled' : 'timeout',
      );
      await expect(service.completeStartRecovery(op, intent.intentId)).rejects.toMatchObject({
        code: 'recovery_evidence_incomplete',
      });
      availabilityResponse = 'Accepted';
      await service.retryStartRecovery(
        op,
        intent.intentId,
        'fence',
        'repeat idempotent fence after unknown/rejection',
      );
      await status('Unavailable');
      await service.completeStartRecovery(op, intent.intentId);
      availabilityResponse = 'Rejected';
      expect((await service.restoreRecoveredConnector(op, intent.intentId)).restore_status).toBe(
        'rejected',
      );
      availabilityResponse = 'Accepted';
      expect(
        (await service.retryStartRecovery(op, intent.intentId, 'restore', 'restore retry'))
          .restore_status,
      ).toBe('accepted');
      expect(startCount).toBe(1);
      expect(
        await q(
          "SELECT 1 FROM driver_charge_intent_events WHERE event IN ('retry_fence','retry_restore')",
        ),
      ).toHaveLength(2);
    },
  );

  it('T72 Scheduled fence completes only after observed status arrives', async () => {
    const op = await operator();
    await service.start(driver, 'accepted', input);
    const intent = await service.getStart(driver, 'accepted');
    availabilityResponse = 'Scheduled';
    await service.beginStartRecovery(op, intent.intentId, 'waiting for unplug');
    await status('Unavailable');
    expect((await service.completeStartRecovery(op, intent.intentId)).released_at).toBeInstanceOf(
      Date,
    );
  });

  it('T72 reconnect requires fencing in the new epoch and supports service reconstruction', async () => {
    const op = await operator();
    const intent = await service.start(driver, 'accepted', input);
    await service.beginStartRecovery(op, intent.intentId, 'before disconnect');
    await client.close({ force: true });
    await until(async () => !registry.get('T31-CP'));
    client = new RPCClient({
      endpoint: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      identity: 'T31-CP',
      password: chargePointPassword,
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
    } as unknown as ConstructorParameters<typeof RPCClient>[0]);
    client.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    client.handle('ChangeAvailability', async () => ({ status: 'Accepted' }));
    await client.connect();
    await status('Unavailable');
    service = new DriverChargingService(db, registry, settlement, policy);
    await expect(service.completeStartRecovery(op, intent.intentId)).rejects.toMatchObject({
      code: 'recovery_evidence_incomplete',
    });
    await service.retryStartRecovery(op, intent.intentId, 'fence', 'new epoch verified');
    await status('Unavailable');
    expect((await service.completeStartRecovery(op, intent.intentId)).released_at).toBeInstanceOf(
      Date,
    );
  });

  it.each(['released', 'rejected'] as const)(
    'T72 late %s start retains attribution and requires audited billing approval',
    async (kind) => {
      const op = await operator();
      startResponse = kind === 'rejected' ? 'Rejected' : 'silence';
      const intent = await service.start(driver, 'old', input);
      const saved = tag;
      if (kind === 'released') {
        await service.beginStartRecovery(op, intent.intentId, 'site verified');
        await status('Unavailable');
        await service.completeStartRecovery(op, intent.intentId);
        await service.restoreRecoveredConnector(op, intent.intentId);
      }
      await status('Available');
      startResponse = 'Accepted';
      await service.start(driver, 'new', input);
      await lateFrame(saved);
      const sid = (await service.getStart(driver, 'old')).sessionId!;
      expect(sid).toBeGreaterThan(0);
      await sendStop();
      expect((await service.progress(driver, sid)).settlement_reason).toBe(
        'late_start_operator_review',
      );
      expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
      await service.approveLateStart(
        op,
        intent.intentId,
        'Confirmed original driver and meter evidence',
      );
      await settlement.retryPending();
      // Recovery restores the recorded reservation. A rejected start has no remaining hold.
      expect((await service.statement(driver, sid)).amount_vnd).toBe(
        kind === 'released' ? '50000' : '0',
      );
      expect(
        await q(
          "SELECT 1 FROM driver_charge_intent_events WHERE event='late_start_billing_approved'",
        ),
      ).toHaveLength(1);
      await lateFrame(saved, startTimestamp);
      expect((await service.getStart(driver, 'old')).sessionId).toBe(sid);
      expect(await q('SELECT 1 FROM sessions')).toHaveLength(1);
    },
  );

  it('T72 independent energy series keeps aggregate Wh/kWh/default units and excludes phase/other measurands', async () => {
    const sid = await observedStart();
    for (const [index, value, unit, phase, measurand] of [
      [0, '1000', 'Wh', null, 'Energy.Active.Import.Register'],
      [1, '1.5', 'kWh', null, 'Energy.Active.Import.Register'],
      [2, '2000', null, null, 'Energy.Active.Import.Register'],
      [3, '99999', 'Wh', 'L1', 'Energy.Active.Import.Register'],
      [4, '99999', 'W', null, 'Energy.Active.Import.Register'],
      [5, '80', 'Percent', null, 'SoC'],
    ] as const)
      await q(
        `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,phase)
      VALUES($1,now()+make_interval(secs=>$2),now(),$3,$4,$5,$6)`,
        [sid, index, measurand, value, unit, phase],
      );
    expect((await sessionsService.getEnergySeries(db, sid)).map((s) => s.wh)).toEqual([
      1000, 1500, 2000,
    ]);
  });

  it('onMeter ignores an RFID-started session that has a driver but no app intent', async () => {
    // Demo 27/10: thẻ RFID gắn tài xế → onMeter gọi stopCommand() → JOIN driver_charge_intents rỗng
    // → ERROR not_found mỗi MeterValues. Phiên thẻ phải được bỏ qua êm (cắt credit cho thẻ: gap G5/G8).
    await q(
      "INSERT INTO rfid_cards(card_identifier,card_kind,driver_id,status) VALUES('T31-RFID','online',$1,'active')",
      [driver],
    );
    const rfid = (await client.call('StartTransaction', {
      connectorId: 1,
      idTag: 'T31-RFID',
      meterStart: 1000,
      timestamp: new Date().toISOString(),
    })) as { transactionId: number };
    expect(
      (
        await q('SELECT origin,driver_id FROM sessions WHERE transaction_no=$1', [
          rfid.transactionId,
        ])
      )[0],
    ).toMatchObject({ origin: 'rfid', driver_id: String(driver) });
    await expect(service.onMeter(rfid.transactionId)).resolves.toBeUndefined();
    expect(
      await q("SELECT 1 FROM remote_commands WHERE action='RemoteStopTransaction'"),
    ).toHaveLength(0);
    expect(await q('SELECT 1 FROM driver_charge_intents')).toHaveLength(0);
  });

  it('T72 wrong charge point meter and stop cannot mutate another charge point session', async () => {
    const sid = await observedStart();
    const ctx = {
      identity: 'other-cp',
      chargePointId: 999,
      epoch: 1,
      epochOpenedAt: new Date(),
      receivedAt: new Date(),
      cpTimestamp: null,
      messageId: 'test',
      messageLogId: 1,
      replay: { replayed: false, skewS: 0, reason: null },
    };
    await expect(
      sessionsService.onMeterValues(
        { connectorId: 1, transactionId: transaction, meterValue: [] },
        ctx,
      ),
    ).rejects.toThrow('session_charge_point_mismatch');
    await expect(
      sessionsService.onStopTransaction(
        { transactionId: transaction, meterStop: 11000, timestamp: new Date().toISOString() },
        ctx,
      ),
    ).rejects.toThrow('session_charge_point_mismatch');
    expect((await service.progress(driver, sid)).status).toBe('active');
    expect(await q('SELECT 1 FROM charge_settlement_jobs')).toHaveLength(0);
  });

  it.each([0, 1])(
    'T72 zero energy/zero-price posts one zero debit and zero points (%s)',
    async (freePrice) => {
      if (freePrice) await q('UPDATE tariff_periods SET price_per_kwh_vnd=0');
      const sid = await observedStart();
      if (!freePrice) meterStop = 1000;
      await sendStop();
      expect((await service.statement(driver, sid)).amount_vnd).toBe('0');
      expect((await service.statement(driver, sid)).earned_points).toBe('0');
    },
  );

  async function pricingFixture(
    from: Date,
    to: Date,
    energyWh: number,
    options: {
      receivedStart?: Date;
      receivedStop?: Date;
      offline?: boolean;
      boundary?: Date;
      startRaw?: string;
    } = {},
  ) {
    await service.start(driver, 'start', input);
    const conn = registry.get('T31-CP')!;
    const receivedStart = options.receivedStart ?? from;
    const opened = new Date(Math.min(receivedStart.getTime(), from.getTime()) - 1000);
    const startConn = { ...conn, epochOpenedAt: opened };
    await q(
      'UPDATE charge_point_connections SET opened_at=$2 WHERE charge_point_id=$1 AND epoch=$3',
      [conn.chargePointId, opened, conn.epoch],
    );
    const result = await server.processCall(
      startConn,
      {
        action: 'StartTransaction',
        messageId: 'pricing-start',
        params: {
          connectorId: 1,
          idTag: tag,
          meterStart: 1000,
          timestamp: options.startRaw ?? from.toISOString(),
        },
      },
      receivedStart,
    );
    transaction = Number(result.transactionId);
    const sid = (await service.getStart(driver, 'start')).sessionId!;
    await q('UPDATE driver_charge_intents SET billing_review_required=true WHERE session_id=$1', [
      sid,
    ]);
    let stopConn = startConn;
    if (options.offline && options.receivedStop) {
      const closed = new Date(receivedStart.getTime() + 1000);
      await q(
        'UPDATE charge_point_connections SET closed_at=$2 WHERE charge_point_id=$1 AND epoch=$3',
        [conn.chargePointId, closed, conn.epoch],
      );
      await q(
        'INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,$2,$3)',
        [conn.chargePointId, conn.epoch + 1, options.receivedStop],
      );
      stopConn = { ...conn, epoch: conn.epoch + 1, epochOpenedAt: options.receivedStop };
    }
    await server.processCall(
      stopConn,
      {
        action: 'StopTransaction',
        messageId: 'pricing-stop',
        params: {
          transactionId: transaction,
          meterStop: 1000 + energyWh,
          timestamp: to.toISOString(),
          ...(options.boundary
            ? {
                transactionData: [
                  {
                    timestamp: options.boundary.toISOString(),
                    sampledValue: [{ value: '1400', unit: 'Wh' }],
                  },
                ],
              }
            : {}),
        },
      },
      options.receivedStop ?? to,
    );
    await q('UPDATE driver_charge_intents SET billing_review_required=false WHERE session_id=$1', [
      sid,
    ]);
    return sid;
  }
  function utcTime(hour: number, minute: number) {
    const date = new Date();
    date.setUTCHours(hour, minute, 0, 0);
    return date;
  }
  async function twoBands(overlap = false, gap = false) {
    await q('DELETE FROM tariff_periods');
    await q(
      `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
      SELECT operator_id,'normal','00:00',$1::time,1,current_date-2 FROM sites LIMIT 1`,
      [overlap ? '12:01' : gap ? '11:59' : '12:00'],
    );
    await q(`INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
      SELECT operator_id,'peak','12:00','24:00',1,current_date-2 FROM sites LIMIT 1`);
  }
  it('TC-F11-02 T72 two 0.4 VND portions sum to 1 VND, not two independently rounded zeroes', async () => {
    await twoBands();
    const sid = await pricingFixture(utcTime(4, 59), utcTime(5, 1), 800);
    const op = await operator();
    await expect(
      settlement.recordTariffBoundary(admin, sid, utcTime(5, 0), 1400, 'wrong role'),
    ).rejects.toThrow('not_found');
    await settlement.recordTariffBoundary(
      op,
      sid,
      utcTime(5, 0),
      1400,
      'Synthetic verified boundary meter',
    );
    await expect(
      settlement.recordTariffBoundary(op, sid, utcTime(5, 0), 1500, 'conflict'),
    ).rejects.toThrow('boundary_evidence_conflict');
    expect(await settlement.retryPending()).toBe(1);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('1');
    expect(
      (
        await q(
          'SELECT sum(exact_amount_milli_vnd) AS exact,sum(amount_vnd) AS rounded FROM session_tariff_segments',
        )
      )[0],
    ).toEqual({ exact: '800', rounded: '1' });
  });
  it('TC-F11-01 T72 same daily tariff survives midnight as two distinct segments', async () => {
    await q('UPDATE tariff_periods SET price_per_kwh_vnd=1');
    const sid = await pricingFixture(utcTime(16, 59), utcTime(17, 1), 800, {
      boundary: utcTime(17, 0),
    });
    expect(await settlement.settle(sid)).toBe('posted');
    expect(
      await q('SELECT 1 FROM session_tariff_segments WHERE session_id=$1', [sid]),
    ).toHaveLength(2);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('1');
  });
  it('settles at the site tariff even when the operator schedule has a different rate', async () => {
    await q('UPDATE tariff_periods SET price_per_kwh_vnd=9000');
    await q(`INSERT INTO tariff_periods(operator_id,site_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
      SELECT s.operator_id,s.id,'normal','00:00','24:00',4500,DATE '2026-01-01'
      FROM sites s JOIN charge_points cp ON cp.site_id=s.id WHERE cp.serial_number='T31-CP'`);
    const connectorView = await service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1);
    expect(connectorView.tariff?.max_price_per_kwh_vnd).toBe(4500);
    const sid = await pricingFixture(utcTime(4, 0), utcTime(4, 30), 2000);
    expect(
      await q('SELECT reserved_vnd FROM driver_charge_intents WHERE session_id=$1', [sid]),
    ).toEqual([{ reserved_vnd: '45000' }]);
    expect(await settlement.settle(sid)).toBe('posted');
    expect((await service.statement(driver, sid)).amount_vnd).toBe('9000');
  });

  it('caps a replayed offline stop at the confirmed hold and leaves the wallet nonnegative', async () => {
    await q('UPDATE tariff_periods SET price_per_kwh_vnd=5000');
    await q('UPDATE credit_accounts SET balance_vnd=50000 WHERE driver_id=$1', [driver]);
    const sid = await pricingFixture(utcTime(4, 0), utcTime(4, 30), 11000, {
      receivedStop: utcTime(6, 0),
      offline: true,
    });
    expect(await settlement.settle(sid)).toBe('posted');
    expect(await settlement.settle(sid)).toBe('already_posted');
    expect(
      await q(
        'SELECT energy_wh,amount_vnd,earned_points FROM charging_statements WHERE session_id=$1',
        [sid],
      ),
    ).toEqual([{ energy_wh: '11000', amount_vnd: '50000', earned_points: '50' }]);
    expect(
      await q(
        'SELECT sum(exact_amount_milli_vnd)/1000 - sum(amount_vnd) = 5000 AS operator_loss FROM session_tariff_segments WHERE session_id=$1',
        [sid],
      ),
    ).toEqual([{ operator_loss: true }]);
    expect(
      await q('SELECT balance_vnd,status FROM credit_accounts WHERE driver_id=$1', [driver]),
    ).toEqual([{ balance_vnd: '0', status: 'active' }]);
    expect(
      await q('SELECT reserved_vnd,state FROM driver_charge_intents WHERE session_id=$1', [sid]),
    ).toEqual([{ reserved_vnd: '0', state: 'settled' }]);
  });
  it('T72 offline-delivered session settles on the charge point clock, not the reconnect time (BR-P20)', async () => {
    // Trụ mất mạng: sạc 11:00–11:30 (giờ VN, khung 1 VND/kWh), StopTransaction tới lúc nối lại
    // 13:00 (khung 1000 VND/kWh). Phải trừ tiền một lần theo khung lúc điện thật sự được giao.
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE time_start='12:00'");
    const sid = await pricingFixture(utcTime(4, 0), utcTime(4, 30), 800, {
      receivedStop: utcTime(6, 0),
      offline: true,
    });
    expect(
      await q(`SELECT l.epoch,l.replayed,l.cp_timestamp,l.received_at
      FROM ocpp_message_log l WHERE l.unique_id='pricing-stop'`),
    ).toEqual([
      {
        epoch: 2,
        replayed: true,
        cp_timestamp: utcTime(4, 30),
        received_at: utcTime(6, 0),
      },
    ]);
    expect(await settlement.settle(sid)).toBe('posted');
    expect((await service.statement(driver, sid)).amount_vnd).toBe('1');
    expect(await q('SELECT priced_clock,priced_ended_at FROM sessions WHERE id=$1', [sid])).toEqual(
      [{ priced_clock: 'cp', priced_ended_at: utcTime(4, 30) }],
    );
    expect(
      await q('SELECT 1 FROM session_tariff_segments WHERE session_id=$1', [sid]),
    ).toHaveLength(1);
  });
  it('T101 splits at an exact observed ICT boundary and settles once', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3 WHERE band='peak'");
    const boundary = utcTime(5, 0);
    const sid = await pricingFixture(utcTime(4, 59), utcTime(5, 1), 800, { boundary });
    expect(await Promise.all([settlement.settle(sid), settlement.settle(sid)])).toEqual(
      expect.arrayContaining(['posted', 'already_posted']),
    );
    expect(
      await q(`SELECT t.band,s.segment_start,s.segment_end,s.energy_wh,s.exact_amount_milli_vnd
      FROM session_tariff_segments s JOIN tariff_periods t ON t.id=s.tariff_period_id
      ORDER BY s.segment_start`),
    ).toEqual([
      {
        band: 'normal',
        segment_start: utcTime(4, 59),
        segment_end: boundary,
        energy_wh: '400',
        exact_amount_milli_vnd: '400',
      },
      {
        band: 'peak',
        segment_start: boundary,
        segment_end: utcTime(5, 1),
        energy_wh: '400',
        exact_amount_milli_vnd: '1200',
      },
    ]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('2');
    expect(
      await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
    ).toHaveLength(1);
    expect(
      await q("SELECT 1 FROM loyalty_transactions WHERE transaction_type='earn'"),
    ).toHaveLength(1);
  });

  it('T134 interpolates the boundary reading when the nearest sample is one millisecond off the tariff boundary', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3 WHERE band='peak'");
    const near = new Date(utcTime(5, 0).getTime() - 1);
    const sid = await pricingFixture(utcTime(4, 59), utcTime(5, 1), 800, { boundary: near });
    expect(await settlement.settle(sid)).toBe('posted');
    await expectChargePointClock(sid, utcTime(5, 1));
    // Mẫu 1400 Wh lúc 11:59:59,999; stop 1800 Wh lúc 12:01 → tại 12:00 là 1400,007 → 1400 Wh.
    expect(await segments(sid)).toEqual([
      {
        band: 'normal',
        segment_start: utcTime(4, 59),
        segment_end: utcTime(5, 0),
        energy_wh: '400',
      },
      { band: 'peak', segment_start: utcTime(5, 0), segment_end: utcTime(5, 1), energy_wh: '400' },
    ]);
    expect(await boundaryRecords(sid)).toEqual([
      { resolution: 'tariff_boundary=interpolated boundaries=1 max_gap_s=60' },
    ]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('2');
  });

  it('T134 prices a session whose boundary meter has no inbound frame at the receipt-start band, without holding it', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
    const sid = await pricingFixture(utcTime(4, 59), utcTime(5, 1), 800);
    await q(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,epoch,measurand,value,unit)
       VALUES($1,$2,$2,1,'Energy.Active.Import.Register',1400,'Wh')`,
      [sid, utcTime(5, 0)],
    );
    // Giờ CSMS không có biên nào cần số đo: operator không nhập được bằng chứng biên cho phiên này.
    await q('UPDATE driver_charge_intents SET billing_review_required=true WHERE session_id=$1', [
      sid,
    ]);
    await expect(
      settlement.recordTariffBoundary(await operator(), sid, utcTime(5, 0), 1400, 'not needed'),
    ).rejects.toThrow('boundary_not_applicable');
    await q('UPDATE driver_charge_intents SET billing_review_required=false WHERE session_id=$1', [
      sid,
    ]);
    expect(await settlement.settle(sid)).toBe('posted');
    await expectFallback(sid, 'tariff_clock_sample_frame_unverified', utcTime(5, 1));
    // Phiên vắt qua 12:00 ICT trên giờ CSMS nhưng chỉ có MỘT phần, theo khung lúc nhận start.
    expect(await segments(sid)).toEqual([
      {
        band: 'normal',
        segment_start: utcTime(4, 59),
        segment_end: utcTime(5, 1),
        energy_wh: '800',
      },
    ]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('800');
    expect(await settlement.retryPending()).toBe(0);
  });

  it('T101 validates the raw start clock even when JS normalizes an invalid date', async () => {
    const at = new Date('2026-03-02T04:00:00Z');
    await q("UPDATE tariff_periods SET effective_from='2026-01-01'");
    const sid = await pricingFixture(at, new Date(at.getTime() + 30000), 800, {
      startRaw: '2026-02-30T04:00:00Z',
    });
    expect(await settlement.settle(sid)).toBe('posted');
    await expectFallback(sid, 'tariff_clock_invalid_timestamp', new Date(at.getTime() + 30000));
  });

  async function expectSettlementPending(sid: number, reason: string) {
    expect(await settlement.settle(sid)).toBe('pending');
    expect(await service.progress(driver, sid)).toMatchObject({ settlement_reason: reason });
    expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
    expect(
      await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
    ).toHaveLength(0);
  }

  async function segments(sid: number) {
    return q(
      `SELECT t.band,s.segment_start,s.segment_end,s.energy_wh FROM session_tariff_segments s
       JOIN tariff_periods t ON t.id=s.tariff_period_id WHERE s.session_id=$1 ORDER BY s.segment_start`,
      [sid],
    );
  }

  async function boundaryRecords(sid: number) {
    return q(
      `SELECT resolution FROM reconciliation_records
       WHERE session_id=$1 AND record_type='tariff_boundary_interpolated' ORDER BY record_no`,
      [sid],
    );
  }

  async function clockRecords(sid: number) {
    return q(
      `SELECT record_type,resolution FROM reconciliation_records
       WHERE session_id=$1 AND record_type::text LIKE 'tariff_clock%' ORDER BY record_no`,
      [sid],
    );
  }

  async function expectOffset(sid: number, offsetS: number, end: Date, liveFrames: number) {
    expect(await settlement.settle(sid)).toBe('already_posted');
    expect(
      await q('SELECT status,priced_clock,priced_ended_at FROM sessions WHERE id=$1', [sid]),
    ).toEqual([{ status: 'reconciled', priced_clock: 'cp_offset', priced_ended_at: end }]);
    expect(await clockRecords(sid)).toEqual([
      {
        record_type: 'tariff_clock_offset',
        resolution: `tariff_clock=cp_offset offset_s=${offsetS} epoch=1 live_frames=${liveFrames}`,
      },
    ]);
  }

  async function expectChargePointClock(sid: number, end: Date) {
    expect(await settlement.settle(sid)).toBe('already_posted');
    expect(
      await q('SELECT status,priced_clock,priced_ended_at FROM sessions WHERE id=$1', [sid]),
    ).toEqual([{ status: 'reconciled', priced_clock: 'cp', priced_ended_at: end }]);
    expect(await clockRecords(sid)).toEqual([]);
  }

  async function expectFallback(sid: number, reason: string, end: Date) {
    expect(await settlement.settle(sid)).toBe('already_posted');
    expect(
      await q('SELECT status,priced_clock,priced_ended_at FROM sessions WHERE id=$1', [sid]),
    ).toEqual([{ status: 'reconciled', priced_clock: 'csms', priced_ended_at: end }]);
    expect(
      await q(
        "SELECT resolution FROM reconciliation_records WHERE session_id=$1 AND record_type='tariff_clock_fallback'",
        [sid],
      ),
    ).toEqual([{ resolution: 'tariff_clock=csms_fallback reason=' + reason }]);
  }

  it('T134 shifts a 10-minute-slow clock measured on live start and stop, and caps the single debit at the original reservation', async () => {
    await twoBands();
    const receivedStart = utcTime(5, 2);
    const receivedStop = utcTime(5, 4);
    const sid = await pricingFixture(utcTime(4, 52), utcTime(4, 54), 800, {
      receivedStart,
      receivedStop,
    });
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=300000 WHERE band='peak'");
    await q('UPDATE charge_settlement_jobs SET next_attempt_at=now() WHERE session_id=$1', [sid]);
    await Promise.all([settlement.retryPending(), settlement.settle(sid)]);
    await expectOffset(sid, 600, receivedStop, 2);
    expect(await service.statement(driver, sid)).toMatchObject({ amount_vnd: '10' });
    expect(
      await q(
        "SELECT amount_vnd,balance_after_vnd FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'",
        [sid],
      ),
    ).toEqual([{ amount_vnd: '-10', balance_after_vnd: '199990' }]);
    expect(
      await q('SELECT balance_vnd,status FROM credit_accounts WHERE driver_id=$1', [driver]),
    ).toEqual([{ balance_vnd: '199990', status: 'active' }]);
    expect(await settlement.retryPending()).toBe(0);
    const consoleQueries = new ConsoleQueries(db, config, registry);
    expect(await consoleQueries.reconciliation(20)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          record_type: 'tariff_clock_offset',
          kind: 'tariff_clock_offset',
          resolution: 'tariff_clock=cp_offset offset_s=600 epoch=1 live_frames=2',
        }),
      ]),
    );
    expect(await consoleQueries.summary()).toMatchObject({
      reconciliation_by_type: { tariff_clock_offset: 1, tariff_clock_fallback: 0, conflict: 0 },
      reconciliation_conflicts: 0,
    });
  });

  it('T134 bills each band of an offset-corrected session once the operator supplies the boundary meter on the corrected axis', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=2000 WHERE band='peak'");
    const boundary = utcTime(5, 0);
    const receivedStop = utcTime(5, 1);
    const sid = await pricingFixture(utcTime(4, 49), utcTime(4, 51), 800, {
      receivedStart: utcTime(4, 59),
      receivedStop,
    });
    const op = await operator();
    await q(
      `INSERT INTO charge_tariff_boundary_evidence(session_id,boundary_at,meter_wh,recorded_by,evidence_note)
       VALUES($1,$2,1500,$3,'Prior CP clock evidence')`,
      [sid, boundary, op],
    );
    await expect(
      settlement.recordTariffBoundary(op, sid, utcTime(4, 50), 1200, 'CP interval only'),
    ).rejects.toThrow('boundary_outside_session');
    await settlement.recordTariffBoundary(
      op,
      sid,
      boundary,
      1200,
      'Verified receipt-clock boundary',
    );
    expect(await settlement.retryPending()).toBe(1);
    await expectOffset(sid, 600, receivedStop, 2);
    expect(
      await q('SELECT boundary_at,meter_wh,pricing_clock FROM charge_tariff_boundary_evidence'),
    ).toEqual(
      expect.arrayContaining([
        { boundary_at: boundary, meter_wh: '1200', pricing_clock: 'cp_offset' },
      ]),
    );
    expect(await boundaryRecords(sid)).toEqual([]);
    expect(await service.statement(driver, sid)).toMatchObject({ amount_vnd: '1400' });
    expect(
      await q(
        `SELECT t.band,s.energy_wh FROM session_tariff_segments s
       JOIN tariff_periods t ON t.id=s.tariff_period_id WHERE s.session_id=$1 ORDER BY s.segment_start`,
        [sid],
      ),
    ).toEqual([
      { band: 'normal', energy_wh: '200' },
      { band: 'peak', energy_wh: '600' },
    ]);
  });

  it.each(['cp', 'csms'] as const)(
    'T101 groups K3 revenue by the %s pricing end in ICT',
    async (clock) => {
      const midnight = utcTime(17, 0);
      const nextDay = utcTime(17, 2);
      // csms: StopTransaction ghi 17:20 nhưng tới lúc 17:02 → giờ trụ ở tương lai, không đo được độ lệch.
      const sid = await pricingFixture(
        utcTime(16, 48),
        clock === 'csms' ? utcTime(17, 20) : utcTime(16, 50),
        800,
        { receivedStop: nextDay, offline: clock === 'cp' },
      );
      expect(await settlement.settle(sid)).toBe('posted');
      const group = await q(
        `SELECT priced_clock,(priced_ended_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS revenue_day,
         sum(total_cost_vnd) AS revenue_vnd
       FROM sessions WHERE id=$1 GROUP BY 1,2`,
        [sid],
      );
      const priorDay = midnight.toISOString().slice(0, 10);
      const followingDay = new Date(midnight.getTime() + 86400000).toISOString().slice(0, 10);
      expect(group).toEqual([
        {
          priced_clock: clock,
          revenue_day: clock === 'cp' ? priorDay : followingDay,
          revenue_vnd: '4000',
        },
      ]);
    },
  );

  it('T134 keeps the charge point clock for a stop delivered late in the same epoch', async () => {
    const sid = await pricingFixture(utcTime(4, 0), utcTime(4, 1), 800, {
      receivedStop: utcTime(4, 7),
    });
    expect(await settlement.settle(sid)).toBe('posted');
    await expectChargePointClock(sid, utcTime(4, 1));
  });

  it.each([
    [utcTime(4, 8), utcTime(4, 2), 'tariff_clock_future_timestamp'],
    [new Date(utcTime(4, 0).getTime() - 1), utcTime(4, 0), 'tariff_clock_reversed_session'],
  ])(
    'T101 uses receipt time for an untrusted stop clock (%s, %s)',
    async (stop, receivedStop, reason) => {
      const sid = await pricingFixture(utcTime(4, 0), stop, 800, { receivedStop });
      expect(await settlement.settle(sid)).toBe('posted');
      await expectFallback(sid, reason, receivedStop);
    },
  );

  async function clockMeter(
    timestamp: string,
    value: string,
    received: Date,
    unit = 'Wh',
    conn = registry.get('T31-CP')!,
    additional: { timestamp: string; value: string }[] = [],
  ) {
    await server.processCall(
      conn,
      {
        action: 'MeterValues',
        messageId: `clock-meter-${received.getTime()}-${value}`,
        params: {
          connectorId: 1,
          transactionId: transaction,
          meterValue: [{ timestamp, value }, ...additional].map((sample) => ({
            timestamp: sample.timestamp,
            sampledValue: [{ value: sample.value, unit }],
          })),
        },
      },
      received,
    );
  }

  async function stopAt(at: Date, conn = registry.get('T31-CP')!) {
    await server.processCall(
      conn,
      {
        action: 'StopTransaction',
        messageId: 'clock-stop',
        params: { transactionId: transaction, meterStop: 1800, timestamp: at.toISOString() },
      },
      at,
    );
  }

  it.each([20, 301])(
    'T134 keeps the charge point clock for a queued sample generated after reconnect and delivered %ss late',
    async (delay) => {
      const sid = await observedStart();
      const first = registry.get('T31-CP')!;
      const opened = new Date(new Date(startTimestamp).getTime() + 2000);
      await q(
        'UPDATE charge_point_connections SET closed_at=$2 WHERE charge_point_id=$1 AND epoch=$3',
        [first.chargePointId, new Date(opened.getTime() - 1000), first.epoch],
      );
      await q(
        'INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,$2,$3)',
        [first.chargePointId, first.epoch + 1, opened],
      );
      const conn = { ...first, epoch: first.epoch + 1, epochOpenedAt: opened };
      const generated = new Date(opened.getTime() + 1000);
      const receipt = new Date(generated.getTime() + delay * 1000);
      await clockMeter(generated.toISOString(), '1400', receipt, 'Wh', conn);
      const end = new Date(receipt.getTime() + 1000);
      await stopAt(end, conn);
      expect(
        await q(
          'SELECT cp_timestamp,received_at,epoch,replayed FROM meter_values WHERE session_id=$1',
          [sid],
        ),
      ).toEqual([
        { cp_timestamp: generated, received_at: receipt, epoch: conn.epoch, replayed: true },
      ]);
      await expectChargePointClock(sid, end);
      expect((await service.statement(driver, sid)).energy_wh).toBe('800');
    },
  );

  /**
   * Một phiên đi qua gateway thật, mỗi bản tin có giờ trụ (`cp`) và giờ CSMS nhận (`received`) riêng.
   * `reconnect`: trụ nối lại ngay trước bản tin này (epoch cũ đóng, epoch mới mở).
   */
  async function clockSession(
    frames: {
      action: 'start' | 'meter' | 'stop';
      cp: Date;
      received: Date;
      wh?: string;
      reconnect?: boolean;
    }[],
  ) {
    await service.start(driver, 'start', input);
    let conn = registry.get('T31-CP')!;
    const opened = new Date(
      Math.min(...frames.flatMap((f) => [f.cp.getTime(), f.received.getTime()])) - 3600000,
    );
    await q(
      'UPDATE charge_point_connections SET opened_at=$2 WHERE charge_point_id=$1 AND epoch=$3',
      [conn.chargePointId, opened, conn.epoch],
    );
    conn = { ...conn, epochOpenedAt: opened };
    for (const [i, frame] of frames.entries()) {
      if (frame.reconnect) {
        const reopened = new Date(frame.received.getTime() - 500);
        await q(
          'UPDATE charge_point_connections SET closed_at=$2 WHERE charge_point_id=$1 AND epoch=$3',
          [conn.chargePointId, new Date(reopened.getTime() - 500), conn.epoch],
        );
        await q(
          'INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,$2,$3)',
          [conn.chargePointId, conn.epoch + 1, reopened],
        );
        conn = { ...conn, epoch: conn.epoch + 1, epochOpenedAt: reopened };
      }
      const timestamp = frame.cp.toISOString();
      const result = await server.processCall(
        conn,
        {
          action: { start: 'StartTransaction', meter: 'MeterValues', stop: 'StopTransaction' }[
            frame.action
          ],
          messageId: `clock-session-${i}`,
          params:
            frame.action === 'start'
              ? { connectorId: 1, idTag: tag, meterStart: 1000, timestamp }
              : frame.action === 'stop'
                ? { transactionId: transaction, meterStop: 1800, timestamp }
                : {
                    connectorId: 1,
                    transactionId: transaction,
                    meterValue: [{ timestamp, sampledValue: [{ value: frame.wh, unit: 'Wh' }] }],
                  },
        },
        frame.received,
      );
      if (frame.action === 'start') transaction = Number(result.transactionId);
    }
    return (await service.getStart(driver, 'start')).sessionId!;
  }

  it.each([
    [600, 'slow', undefined],
    [-600, 'fast', undefined],
    // Mọi bản tin tới trễ đúng 0,4 s: số đo 600,4 s, cộng 600 s (làm tròn tới giây).
    [600, 'slow, measured 600.4 s', 400],
  ])(
    'T134 (a) adds a constant %s s offset (%s clock) to start, stop and every sample, then splits at the band boundary',
    async (offsetS, _name, constantLagMs) => {
      await twoBands();
      await q("UPDATE tariff_periods SET price_per_kwh_vnd=3 WHERE band='peak'");
      // Giờ thật 11:55–12:05 ICT; trụ ghi lệch đúng 10 phút; CSMS nhận live (trễ mạng dưới 1 s).
      const boundary = utcTime(5, 0);
      const sent = (at: Date, wh?: string, lagMs = 0) => ({
        cp: new Date(at.getTime() - offsetS * 1000),
        received: new Date(at.getTime() + (constantLagMs ?? lagMs)),
        wh,
      });
      const sid = await clockSession([
        { action: 'start', ...sent(utcTime(4, 55), undefined, 300) },
        { action: 'meter', ...sent(utcTime(4, 57), '1200', 100) },
        { action: 'meter', ...sent(boundary, '1400', 200) },
        { action: 'meter', ...sent(utcTime(5, 2), '1500', 400) },
        { action: 'stop', ...sent(utcTime(5, 5)) },
      ]);
      await expectOffset(sid, offsetS, utcTime(5, 5), 5);
      expect(await boundaryRecords(sid)).toEqual([]);
      // Không chỉnh thì cả phiên rơi vào một khung (11:45–11:55 hoặc 12:05–12:15 ICT).
      expect(await segments(sid)).toEqual([
        {
          band: 'normal',
          segment_start: utcTime(4, 55),
          segment_end: boundary,
          energy_wh: '400',
        },
        { band: 'peak', segment_start: boundary, segment_end: utcTime(5, 5), energy_wh: '400' },
      ]);
      expect((await service.statement(driver, sid)).amount_vnd).toBe('2');
      // Giờ trụ gốc của phiên và của từng mẫu không bị sửa.
      expect(
        await q('SELECT cp_started_at,cp_stopped_at FROM sessions WHERE id=$1', [sid]),
      ).toEqual([
        { cp_started_at: sent(utcTime(4, 55)).cp, cp_stopped_at: sent(utcTime(5, 5)).cp },
      ]);
      expect(
        await q(
          "SELECT 1 FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'",
          [sid],
        ),
      ).toHaveLength(1);
    },
  );

  it('T134 (b) prices a session that ran entirely offline on a wrong clock at the band in force when the CSMS received the start', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
    // Trụ sạc lúc mất mạng với đồng hồ nhanh 3 giờ, nối lại lúc 11:59:58 ICT và phát bù cả phiên;
    // loạt phát bù vắt qua 12:00 ICT. Không có bản tin live nào để đo độ lệch.
    const noon = utcTime(5, 0).getTime();
    const receivedStart = new Date(noon - 2000);
    const receivedStop = new Date(noon + 1000);
    const sid = await clockSession([
      { action: 'start', cp: utcTime(7, 0), received: receivedStart, reconnect: true },
      { action: 'meter', cp: utcTime(7, 10), received: new Date(noon - 1000), wh: '1400' },
      { action: 'stop', cp: utcTime(7, 30), received: receivedStop },
    ]);
    await expectFallback(sid, 'tariff_clock_future_timestamp', receivedStop);
    expect(await segments(sid)).toEqual([
      {
        band: 'normal',
        segment_start: receivedStart,
        segment_end: receivedStop,
        energy_wh: '800',
      },
    ]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('800');
    // Không còn job chờ thử lại mỗi 30 giây.
    expect(
      await q('SELECT state,reason FROM charge_settlement_jobs WHERE session_id=$1', [sid]),
    ).toEqual([{ state: 'posted', reason: 'posted' }]);
    expect(await settlement.retryPending()).toBe(0);
  });

  it('T134 (c) does not measure the clock on backfilled samples that arrive more than 300 s late', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3 WHERE band='peak'");
    const at = (hour: number, minute: number, second = 0) =>
      new Date(utcTime(hour, minute).getTime() + second * 1000);
    // Đồng hồ trụ đúng. Mất mạng 11:58–12:06 ICT; ba mẫu phát bù tới trễ 420 / 361 / 302 s, một mẫu
    // tạo sau khi nối lại nằm chờ 330 s. Nếu tính các mẫu này thì "độ lệch" đo được sẽ vượt dung sai.
    const sid = await clockSession([
      { action: 'start', cp: at(4, 55), received: at(4, 55) },
      { action: 'meter', cp: at(4, 56), received: at(4, 56), wh: '1100' },
      { action: 'meter', cp: at(4, 57), received: at(4, 57), wh: '1200' },
      { action: 'meter', cp: at(4, 59), received: at(5, 6), wh: '1300', reconnect: true },
      { action: 'meter', cp: at(5, 0), received: at(5, 6, 1), wh: '1400' },
      { action: 'meter', cp: at(5, 1), received: at(5, 6, 2), wh: '1500' },
      { action: 'meter', cp: at(5, 6, 30), received: at(5, 12), wh: '1700' },
      { action: 'stop', cp: at(5, 12, 30), received: at(5, 12, 30) },
    ]);
    expect(
      await q(
        `SELECT count(*)::int AS late FROM meter_values
         WHERE session_id=$1 AND received_at-cp_timestamp > interval '300 seconds'`,
        [sid],
      ),
    ).toEqual([{ late: 4 }]);
    await expectChargePointClock(sid, at(5, 12, 30));
    expect(await segments(sid)).toEqual([
      { band: 'normal', segment_start: at(4, 55), segment_end: at(5, 0), energy_wh: '400' },
      { band: 'peak', segment_start: at(5, 0), segment_end: at(5, 12, 30), energy_wh: '400' },
    ]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('2');
  });

  it('T134 falls back when the clock offset changes between two connection epochs of one session', async () => {
    const at = (hour: number, minute: number) => utcTime(hour, minute);
    const slow = (time: Date) => new Date(time.getTime() - 600000);
    // Epoch 1: trụ chậm 10 phút. Sau khi nối lại đồng hồ đã được chỉnh đúng: không có một độ lệch chung.
    const sid = await clockSession([
      { action: 'start', cp: slow(at(4, 0)), received: at(4, 0) },
      { action: 'meter', cp: slow(at(4, 1)), received: at(4, 1), wh: '1200' },
      { action: 'meter', cp: at(4, 3), received: at(4, 3), wh: '1400', reconnect: true },
      { action: 'stop', cp: at(4, 4), received: at(4, 4) },
    ]);
    await expectFallback(sid, 'tariff_clock_offset_unstable', at(4, 4));
    expect(await segments(sid)).toHaveLength(1);
  });

  it('T134 keeps an energy sample whose timestamp has no zone or a sub-millisecond fraction (real strict gateway) and only distrusts the clock', async () => {
    const sid = await observedStart();
    // ocpp-rpc strictMode của client từ chối gửi; gửi thô để chứng minh phía CSMS nhận và xử lý.
    const sendRaw = async (id: string, timestamp: string, value: string) => {
      (client as unknown as { sendRaw(message: string): void }).sendRaw(
        JSON.stringify([
          2,
          id,
          'MeterValues',
          {
            connectorId: 1,
            transactionId: transaction,
            meterValue: [{ timestamp, sampledValue: [{ value, unit: 'Wh' }] }],
          },
        ]),
      );
      await until(
        async () =>
          (
            await q(
              "SELECT 1 FROM ocpp_message_log WHERE unique_id=$1 AND direction='out' AND message_type=3",
              [id],
            )
          ).length === 1,
      );
    };
    // Giờ địa phương không ghi múi giờ: đọc là UTC thì lệch 7 giờ so với lúc lấy mẫu.
    const local = new Date(Date.now() + 7 * 3600000).toISOString().replace('Z', '');
    const fraction = new Date();
    await sendRaw('raw-long-fraction', fraction.toISOString().replace('Z', '4567Z'), '1200');
    await sendRaw('raw-no-zone', local, '1400');
    meterStop = 1800;
    await sendStop();
    expect(
      await q(
        "SELECT validation_error FROM ocpp_message_log WHERE unique_id LIKE 'raw-%' AND direction='in'",
      ),
    ).toEqual([{ validation_error: null }, { validation_error: null }]);
    // Mẫu thiếu múi giờ được lưu với giờ CSMS nhận; mẫu có phần lẻ dài được cắt tới mili giây.
    const stored = await q(
      'SELECT value::int AS wh,cp_timestamp,received_at FROM meter_values WHERE session_id=$1 ORDER BY value',
      [sid],
    );
    expect(stored.map((row) => row.wh)).toEqual([1200, 1400]);
    expect(stored[0]!.cp_timestamp).toEqual(fraction);
    expect(stored[1]!.cp_timestamp).toEqual(stored[1]!.received_at);
    // Không sinh khe hở giả: chuỗi đo của một phiên dài chưa tới một giây không có chỗ đứt.
    expect(
      await q(
        "SELECT record_type FROM reconciliation_records WHERE session_id=$1 AND record_type IN ('meter_gap','late_sample','conflict')",
        [sid],
      ),
    ).toEqual([]);
    expect(
      await q(
        "SELECT split_part(note,' ',1) AS reason FROM session_status_history WHERE session_id=$1 AND event='TARIFF_CLOCK_UNTRUSTED'",
        [sid],
      ),
    ).toEqual([
      { reason: 'tariff_clock_invalid_timestamp' },
      { reason: 'tariff_clock_invalid_timestamp' },
    ]);
    const stopped = (await q('SELECT received_stopped_at FROM sessions WHERE id=$1', [sid]))[0]!
      .received_stopped_at as Date;
    await expectFallback(sid, 'tariff_clock_invalid_timestamp', stopped);
    expect((await service.statement(driver, sid)).energy_wh).toBe('800');
  });

  it('T134 (H1) falls back when the clock is corrected in the middle of one connection epoch', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
    // Trụ chậm 10 phút, phiên thật 11:50–12:21 ICT. Heartbeat.conf lúc 12:14:30 đồng bộ giờ: bản tin
    // tới 12:14 lệch 600 s, từ 12:15 lệch 0. Không có một độ lệch nào đúng cho cả phiên.
    const slow = (at: Date, wh?: string) => ({
      cp: new Date(at.getTime() - 600000),
      received: at,
      wh,
    });
    const synced = (at: Date, wh?: string) => ({ cp: at, received: at, wh });
    const sid = await clockSession([
      { action: 'start', ...slow(utcTime(4, 50)) },
      { action: 'meter', ...slow(utcTime(4, 52), '1050') },
      { action: 'meter', ...slow(utcTime(4, 58), '1150') },
      { action: 'meter', ...slow(utcTime(5, 4), '1250') },
      { action: 'meter', ...slow(utcTime(5, 10), '1350') },
      { action: 'meter', ...slow(utcTime(5, 14), '1450') },
      { action: 'meter', ...synced(utcTime(5, 15), '1500') },
      { action: 'meter', ...synced(utcTime(5, 17), '1600') },
      { action: 'meter', ...synced(utcTime(5, 19), '1700') },
      { action: 'stop', ...synced(utcTime(5, 21)) },
    ]);
    await expectFallback(sid, 'tariff_clock_offset_unstable', utcTime(5, 21));
    expect(await segments(sid)).toEqual([
      {
        band: 'normal',
        segment_start: utcTime(4, 50),
        segment_end: utcTime(5, 21),
        energy_wh: '800',
      },
    ]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('800');
  });

  it('T134 (H2) does not read two backfilled frames 5.5 s apart as a clock offset', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
    // Đồng hồ đúng, phiên offline 11:40–11:50 ICT, nối lại 12:30. Mẫu cuối (11:49:55,0) và stop
    // (11:50:00,5) tới cách nhau 0,6 s: độ lệch hai bản tin chỉ khác nhau 4,9 s (~2403 s).
    const at = (hour: number, minute: number, ms = 0) =>
      new Date(utcTime(hour, minute).getTime() + ms);
    const stopped = at(4, 50, 500);
    const sid = await clockSession([
      { action: 'start', cp: at(4, 40), received: at(5, 30), reconnect: true },
      { action: 'meter', cp: at(4, 49, 55000), received: at(5, 30, 200), wh: '1700' },
      { action: 'stop', cp: stopped, received: at(5, 30, 800) },
    ]);
    await expectChargePointClock(sid, stopped);
    expect(await segments(sid)).toEqual([
      { band: 'normal', segment_start: at(4, 40), segment_end: stopped, energy_wh: '800' },
    ]);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('800');
  });

  it('T134 (H3) falls back when a later epoch of an off-clock session cannot be measured', async () => {
    await twoBands();
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
    await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
    // Trụ nhanh 10 phút, bắt đầu thật 11:40 ICT, mẫu live tới 11:55, rớt mạng, nối lại có
    // BootNotification chỉnh giờ, stop thật 12:05 với đồng hồ đã đúng. Epoch 2 chỉ có một bản tin.
    const fast = (at: Date, wh?: string) => ({
      cp: new Date(at.getTime() + 600000),
      received: at,
      wh,
    });
    const sid = await clockSession([
      { action: 'start', ...fast(utcTime(4, 40)) },
      { action: 'meter', ...fast(utcTime(4, 45), '1200') },
      { action: 'meter', ...fast(utcTime(4, 50), '1400') },
      { action: 'meter', ...fast(utcTime(4, 55), '1600') },
      { action: 'stop', cp: utcTime(5, 5), received: utcTime(5, 5), reconnect: true },
    ]);
    await expectFallback(sid, 'tariff_clock_offset_unstable', utcTime(5, 5));
    expect(await segments(sid)).toEqual([
      {
        band: 'normal',
        segment_start: utcTime(4, 40),
        segment_end: utcTime(5, 5),
        energy_wh: '800',
      },
    ]);
  });

  it.each([
    [0, 'cp'],
    [600, 'cp_offset'],
  ])(
    'T134 interpolates the meter at a band boundary that has no sample (offset %s s, %s) and posts once',
    async (offsetS, clock) => {
      await twoBands();
      await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
      await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
      // Phiên thật 11:55–12:05 ICT, mẫu lúc 11:58 (1300 Wh) và 12:02 (1500 Wh): tại 12:00 nội suy
      // ra 1400 Wh. Normal 400 Wh × 1000 = 400 VND, Peak 400 Wh × 3000 = 1200 VND.
      const boundary = utcTime(5, 0);
      const sent = (at: Date, wh?: string) => ({
        cp: new Date(at.getTime() - offsetS * 1000),
        received: at,
        wh,
      });
      const sid = await clockSession([
        { action: 'start', ...sent(utcTime(4, 55)) },
        { action: 'meter', ...sent(utcTime(4, 58), '1300') },
        { action: 'meter', ...sent(utcTime(5, 2), '1500') },
        { action: 'stop', ...sent(utcTime(5, 5)) },
      ]);
      expect(await settlement.settle(sid)).toBe('already_posted');
      expect(
        await q('SELECT status,priced_clock,priced_ended_at FROM sessions WHERE id=$1', [sid]),
      ).toEqual([{ status: 'reconciled', priced_clock: clock, priced_ended_at: utcTime(5, 5) }]);
      expect(
        await q(
          `SELECT t.band,s.segment_start,s.segment_end,s.energy_wh,s.amount_vnd,s.exact_amount_milli_vnd
           FROM session_tariff_segments s JOIN tariff_periods t ON t.id=s.tariff_period_id
           WHERE s.session_id=$1 ORDER BY s.segment_start`,
          [sid],
        ),
      ).toEqual([
        {
          band: 'normal',
          segment_start: utcTime(4, 55),
          segment_end: boundary,
          energy_wh: '400',
          amount_vnd: '400',
          exact_amount_milli_vnd: '400000',
        },
        {
          band: 'peak',
          segment_start: boundary,
          segment_end: utcTime(5, 5),
          energy_wh: '400',
          amount_vnd: '1200',
          exact_amount_milli_vnd: '1200000',
        },
      ]);
      expect(await boundaryRecords(sid)).toEqual([
        { resolution: 'tariff_boundary=interpolated boundaries=1 max_gap_s=240' },
      ]);
      expect(await clockRecords(sid)).toHaveLength(offsetS ? 1 : 0);
      expect((await service.statement(driver, sid)).amount_vnd).toBe('1600');
      expect(
        await q(
          "SELECT amount_vnd FROM credit_transactions WHERE session_id=$1 AND transaction_type='session_debit'",
          [sid],
        ),
      ).toEqual([{ amount_vnd: '-1600' }]);
      expect(
        await q('SELECT state,reason FROM charge_settlement_jobs WHERE session_id=$1', [sid]),
      ).toEqual([{ state: 'posted', reason: 'posted' }]);
      expect(await settlement.retryPending()).toBe(0);
      const consoleQueries = new ConsoleQueries(db, config, registry);
      expect(await consoleQueries.reconciliation(20)).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: 'tariff_boundary_interpolated' })]),
      );
      expect(await consoleQueries.summary()).toMatchObject({
        reconciliation_by_type: { tariff_boundary_interpolated: 1 },
      });
    },
  );

  /** T234: giả lập giá một phiên đã quyết toán qua đúng đường tính giá của quyết toán. */
  async function simulateSession(sid: number, tariffs: unknown[]) {
    const site = (await q("SELECT site_id FROM charge_points WHERE serial_number='T31-CP'"))[0]!;
    const reply = await runPricingSimulation(db, settlement, {
      source: { session_id: sid },
      tariffs: tariffs.map((t) => (t === 'site' ? { site: Number(site.site_id) } : t)),
    });
    expect(reply.status).toBe(200);
    return reply.body as any;
  }
  /** Dòng đã chốt lúc quyết toán, theo định nghĩa T221: amount = round(exact / 1000). */
  async function settledLines(sid: number) {
    return (
      await q(
        `SELECT t.band,s.segment_start,s.segment_end,s.energy_wh,s.exact_amount_milli_vnd
         FROM session_tariff_segments s JOIN tariff_periods t ON t.id=s.tariff_period_id
         WHERE s.session_id=$1 ORDER BY s.segment_start`,
        [sid],
      )
    ).map((r) => ({
      label: r.band,
      from: r.segment_start.toISOString(),
      to: r.segment_end.toISOString(),
      energy_wh: Number(r.energy_wh),
      amount_vnd: Math.round(Number(r.exact_amount_milli_vnd) / 1000),
    }));
  }

  it.each([
    [0, 'cp'],
    [600, 'cp_offset'],
  ])(
    'TC-SIM-01 giả lập phiên thật hai khung (offset %s s, %s) với bảng giá trạm = đúng số đã trừ, từng dòng trùng session_tariff_segments',
    async (offsetS, clock) => {
      await twoBands();
      await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
      await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
      const sent = (at: Date, wh?: string) => ({
        cp: new Date(at.getTime() - offsetS * 1000),
        received: at,
        wh,
      });
      const sid = await clockSession([
        { action: 'start', ...sent(utcTime(4, 55)) },
        { action: 'meter', ...sent(utcTime(4, 58), '1300') },
        { action: 'meter', ...sent(utcTime(5, 2), '1500') },
        { action: 'stop', ...sent(utcTime(5, 5)) },
      ]);
      expect(await settlement.settle(sid)).toBe('already_posted');
      const lines = await settledLines(sid);
      expect(lines).toHaveLength(2);
      const writes = async () =>
        q(
          `SELECT (SELECT count(*) FROM session_tariff_segments) AS segments,
             (SELECT count(*) FROM credit_transactions) AS credit,
             (SELECT count(*) FROM reconciliation_records) AS records`,
        );
      const before = await writes();

      const body = await simulateSession(sid, ['site', 'vn-dong-gia', 'cn-2-khung']);
      expect(body.source).toMatchObject({
        kind: 'session',
        session_id: sid,
        energy_wh: 800,
        pricing_clock: clock,
        start: utcTime(4, 55).toISOString(),
        end: utcTime(5, 5).toISOString(),
      });
      const [station, flat, cn] = body.results;
      expect(station).toMatchObject({
        tariff: { kind: 'site', name: 'T31 Site' },
        energy_total_vnd: 1600,
        rounding_vnd: 0,
        time_fee_vnd: 0,
        total_vnd: 1600,
        actual_billed_vnd: 1600,
        diff_vnd: 0,
        credit_capped_vnd: 0,
      });
      expect(station.segments.map(({ price_per_kwh_vnd: _p, ...line }: any) => line)).toEqual(
        lines,
      );
      // Mẫu đồng giá: 800 Wh × 3 858 = 3 086,4 → 3 086; chênh so với số đã trừ.
      expect(flat).toMatchObject({ energy_total_vnd: 3086, total_vnd: 3086, diff_vnd: 1486 });
      // Mẫu TQ: cả phiên 11:55–12:05 giờ VN nằm trong khung Peak 06:00–22:00 → một dòng.
      expect(cn.segments).toEqual([
        expect.objectContaining({ label: 'Peak', energy_wh: 800, price_per_kwh_vnd: 5455 }),
      ]);
      // Chỉ đọc: không thêm dòng nào.
      expect(await writes()).toEqual(before);
    },
  );

  it('TC-SIM-01 phiên giờ CSMS: bảng giá trạm một khung lúc bắt đầu = số đã trừ; mẫu cũng một band lúc bắt đầu', async () => {
    const at = new Date('2026-03-02T04:00:00Z');
    await q("UPDATE tariff_periods SET effective_from='2026-01-01'");
    const sid = await pricingFixture(at, new Date(at.getTime() + 30000), 800, {
      startRaw: '2026-02-30T04:00:00Z',
    });
    expect(await settlement.settle(sid)).toBe('posted');
    await expectFallback(sid, 'tariff_clock_invalid_timestamp', new Date(at.getTime() + 30000));
    const body = await simulateSession(sid, ['site', 'vn-3-khung']);
    expect(body.source.pricing_clock).toBe('csms');
    const [station, vn] = body.results;
    expect(station).toMatchObject({ diff_vnd: 0, total_vnd: station.actual_billed_vnd });
    expect(station.segments.map(({ price_per_kwh_vnd: _p, ...line }: any) => line)).toEqual(
      await settledLines(sid),
    );
    // 2026-03-02 (thứ Hai) 11:00 giờ VN: khung "Cao điểm" 09:30–11:30, cả phiên một dòng.
    expect(vn.segments).toEqual([
      expect.objectContaining({ label: 'Cao điểm', energy_wh: 800, price_per_kwh_vnd: 4298 }),
    ]);
    expect(vn.energy_total_vnd).toBe(3438);
  });

  it('T101 verifies all samples in one MeterValues frame regardless of array order', async () => {
    const sid = await observedStart();
    const from = new Date(startTimestamp).getTime();
    const at = (offset: number) => new Date(from + offset);
    await clockMeter(at(2000).toISOString(), '1200', at(2000));
    await clockMeter(at(4000).toISOString(), '1600', at(5000), 'Wh', registry.get('T31-CP')!, [
      { timestamp: at(3000).toISOString(), value: '1400' },
    ]);
    await clockMeter(at(4500).toISOString(), '1700', at(5500));
    await stopAt(at(6000));
    expect(
      await q('SELECT count(*)::int AS n FROM meter_values WHERE session_id=$1', [sid]),
    ).toEqual([{ n: 4 }]);
    expect(await q('SELECT priced_clock,priced_ended_at FROM sessions WHERE id=$1', [sid])).toEqual(
      [{ priced_clock: 'cp', priced_ended_at: at(6000) }],
    );
    expect((await service.statement(driver, sid)).energy_wh).toBe('800');
  });

  it.each(['invalid', 'future', 'outside', 'rollback'] as const)(
    'T101 falls back for a %s aggregate sample clock',
    async (kind) => {
      const sid = await observedStart();
      const from = new Date(startTimestamp).getTime();
      if (kind === 'invalid')
        await clockMeter('2026-02-30T04:00:00Z', '1400', new Date(from + 2000));
      if (kind === 'future')
        await clockMeter(new Date(from + 302000).toISOString(), '1400', new Date(from + 1000));
      if (kind === 'outside')
        await clockMeter(new Date(from + 4000).toISOString(), '1400', new Date(from + 1000));
      if (kind === 'rollback') {
        await clockMeter(new Date(from + 2000).toISOString(), '1400', new Date(from + 2000));
        await clockMeter(new Date(from + 1000).toISOString(), '1300', new Date(from + 3000));
      }
      const end = new Date(from + (kind === 'future' ? 303000 : 3500));
      await stopAt(end);
      await expectFallback(
        sid,
        {
          invalid: 'tariff_clock_invalid_timestamp',
          future: 'tariff_clock_future_timestamp',
          outside: 'tariff_clock_sample_outside_session',
          rollback: 'tariff_clock_sample_out_of_order',
        }[kind],
        end,
      );
    },
  );

  it('T101 ignores an exact sample repeat and settles a meter conflict after OPERATOR_RESOLVED', async () => {
    const sid = await observedStart();
    const from = new Date(startTimestamp).getTime();
    const at = new Date(from + 1000);
    await clockMeter(at.toISOString(), '1005', at);
    await clockMeter(at.toISOString(), '1.005', new Date(from + 2000), 'kWh');
    expect(await q('SELECT 1 FROM meter_values')).toHaveLength(1);
    expect(
      await q("SELECT 1 FROM reconciliation_records WHERE record_type='duplicate'"),
    ).toHaveLength(1);
    await clockMeter(at.toISOString(), '1500', new Date(from + 3000));
    await stopAt(new Date(from + 4000));
    expect(await q('SELECT status FROM sessions WHERE id=$1', [sid])).toEqual([
      { status: 'review' },
    ]);
    // T134: bản ghi meter_evidence_conflict có record_type = conflict nhưng không vào bộ đếm conflict.
    const consoleQueries = new ConsoleQueries(db, config, registry);
    expect(
      await q("SELECT resolution FROM reconciliation_records WHERE record_type='conflict'"),
    ).toEqual([{ resolution: expect.stringMatching(/^meter_evidence_conflict reason=/) }]);
    expect(await consoleQueries.summary()).toMatchObject({
      reconciliation_conflicts: 0,
      reconciliation_by_type: { conflict: 0 },
    });
    expect(await consoleQueries.sessions(5)).toEqual([
      expect.objectContaining({ id: sid, has_conflict: false }),
    ]);
    expect(await consoleQueries.reconciliation(20)).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'meter_evidence_conflict' })]),
    );
    await expectSettlementPending(sid, 'awaiting_reconciliation');
    const review = new SessionReviewService(db, settlement);
    expect(
      await review.resolveReview(sid, await operator(), 'acknowledged', 'Duplicate reviewed'),
    ).toMatchObject({ settlement: 'posted', recordsReviewed: 1 });
    expect((await service.statement(driver, sid)).energy_wh).toBe('800');
    expect(await settlement.settle(sid)).toBe('already_posted');
  });

  it.each([false, true])('T101 audits a conflicting repeated stop (posted=%s)', async (posted) => {
    const sid = await observedStart();
    const at = new Date(new Date(startTimestamp).getTime() + 4000);
    if (!posted)
      await q('UPDATE driver_charge_intents SET billing_review_required=true WHERE session_id=$1', [
        sid,
      ]);
    await stopAt(at);
    const conn = registry.get('T31-CP')!;
    const repeat = async (wh: number, lag: number) =>
      server.processCall(
        conn,
        {
          action: 'StopTransaction',
          messageId: `clock-stop-repeat-${lag}`,
          params: { transactionId: transaction, meterStop: wh, timestamp: at.toISOString() },
        },
        new Date(at.getTime() + lag),
      );
    await repeat(1800, 1);
    expect(
      await q(
        "SELECT 1 FROM session_status_history WHERE event IN ('METER_EVIDENCE_CONFLICT','TARIFF_CLOCK_UNTRUSTED')",
      ),
    ).toHaveLength(0);
    await repeat(1900, 2);
    expect(await q('SELECT status,meter_stop_wh FROM sessions WHERE id=$1', [sid])).toEqual([
      { status: posted ? 'reconciled' : 'review', meter_stop_wh: '1800' },
    ]);
    if (posted) {
      expect(await settlement.settle(sid)).toBe('already_posted');
      expect((await service.statement(driver, sid)).energy_wh).toBe('800');
      expect(
        await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
      ).toHaveLength(1);
    } else {
      await expectSettlementPending(sid, 'awaiting_reconciliation');
    }
  });
  it.each(['suspended', 'closed'] as const)(
    'T72 inactive operator %s cannot submit tariff boundary evidence',
    async (state) => {
      await twoBands();
      const sid = await pricingFixture(utcTime(4, 59), utcTime(5, 1), 800);
      const op = await operator();
      await q('UPDATE operators SET status=$1', [state]);
      await expect(
        settlement.recordTariffBoundary(op, sid, utcTime(5, 0), 1400, 'blocked operator'),
      ).rejects.toThrow('not_found');
      expect(await q('SELECT 1 FROM charge_tariff_boundary_evidence')).toHaveLength(0);
      expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
      expect(
        (await q('SELECT state FROM charge_settlement_jobs WHERE session_id=$1', [sid]))[0]!.state,
      ).toBe('pending');
      await q("UPDATE operators SET status='active'");
      await settlement.recordTariffBoundary(
        op,
        sid,
        utcTime(5, 0),
        1400,
        'verified after activation',
      );
      await settlement.retryPending();
      expect((await service.statement(driver, sid)).amount_vnd).toBe('1');
    },
  );
  it.each(['gap', 'overlap'] as const)(
    'T72 tariff %s stays observable pending without a guessed charge',
    async (kind) => {
      await twoBands(kind === 'overlap', kind === 'gap');
      const sid = await pricingFixture(utcTime(4, 58), utcTime(5, 2), 800);
      expect(await settlement.settle(sid)).toBe('pending');
      expect((await service.progress(driver, sid)).settlement_reason).toBe(
        'tariff_coverage_or_boundary_meter_required',
      );
      expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
      // WP3/T72: correcting the synthetic tariff configuration permits the original durable job to resume.
      await q("UPDATE tariff_periods SET time_end='12:00' WHERE time_start='00:00'");
      const op = await operator();
      await settlement.recordTariffBoundary(
        op,
        sid,
        utcTime(5, 0),
        1400,
        'Verified boundary after tariff correction',
      );
      await settlement.retryPending();
      expect((await service.statement(driver, sid)).amount_vnd).toBe('1');
    },
  );

  async function extraSite(
    code: string,
    name: string,
    lat: number | null = null,
    lon: number | null = null,
  ) {
    const st = (
      await q(
        `INSERT INTO sites(site_code,site_name,operator_id,address,latitude,longitude)
      SELECT $1,$2,operator_id,'Đường Nguyễn Văn Linh',$3,$4 FROM sites ORDER BY id LIMIT 1 RETURNING id`,
        [code, name, lat, lon],
      )
    )[0]!.id;
    const cp = (
      await q(
        `INSERT INTO charge_points(site_id,serial_number,display_code,lifecycle,is_online,last_message_at)
      VALUES($1,$2,$2,'in_service',true,now()) RETURNING id`,
        [st, code],
      )
    )[0]!.id;
    await q(
      `INSERT INTO connectors(charge_point_id,connector_no,status,status_changed_at) VALUES($1,1,'Available',now())`,
      [cp],
    );
    return String(st);
  }
  it('T72 search groups two compatible guns in one station with status metadata', async () => {
    await q(
      `INSERT INTO connectors(charge_point_id,connector_no,status,status_changed_at)
      SELECT charge_point_id,2,'Charging',now() FROM connectors WHERE id=$1`,
      [connector],
    );
    const result = await service.findStations(driver, vehicle);
    expect(result.total).toBe(1);
    expect(result.items[0]!.connectors).toHaveLength(2);
    expect(result.items[0]!.connectors[0]).toMatchObject({
      status: 'Available',
      driver_status: 'available',
      available_now: true,
      status_quality: 'fresh',
    });
    expect(result.items[0]!.connectors[1]).toMatchObject({
      driver_status: 'in_use',
      available_now: false,
    });
    expect(result.items[0]!.distance_m).toBeNull();
  });
  it.each([
    'Đà Nẵng',
    'da nang',
    'ĐÀ NẴNG',
    'da nang'.normalize('NFD'),
    'nguyen van linh',
    'pm-d1-hcm-0031',
    'T31',
  ])('T72 search Vietnamese station/code/address literal %s', async (query) => {
    await q("UPDATE sites SET site_name='Trạm Đà Nẵng',address='Đường Nguyễn Văn Linh'");
    expect((await service.findStations(driver, vehicle, { query })).total).toBe(1);
  });
  it('T72 search treats SQL and wildcard characters as literal input', async () => {
    for (const query of ['%', "' OR 1=1 --", '_'])
      expect((await service.findStations(driver, vehicle, { query })).total).toBe(0);
  });
  it('T72 search protects vehicle ownership and Driver role', async () => {
    await expect(service.findStations(other, vehicle)).rejects.toMatchObject({ code: 'not_found' });
    await expect(service.findStations(admin, vehicle)).rejects.toMatchObject({ code: 'forbidden' });
    await q("UPDATE vehicle_models SET connector_type='chademo'");
    expect((await service.findStations(driver, vehicle)).total).toBe(0);
  });
  it('T72 search keeps stale/offline/unknown distinct and never promises stale Available', async () => {
    await q("UPDATE charge_points SET last_message_at=now()-interval '11 minutes'");
    let result = await service.findStations(driver, vehicle);
    expect(result.items[0]!.connectors[0]).toMatchObject({
      status: 'Available',
      driver_status: 'unknown',
      status_quality: 'stale',
      is_online: true,
      available_now: false,
    });
    expect((await service.findStations(driver, vehicle, { availability: 'available' })).total).toBe(
      0,
    );
    await q("UPDATE charge_points SET last_message_at=now()-interval '16 minutes'");
    expect((await service.findStations(driver, vehicle, { availability: 'offline' })).total).toBe(
      1,
    );
    await q(
      'UPDATE charge_points SET last_message_at=now(); UPDATE connectors SET status_changed_at=NULL',
    );
    result = await service.findStations(driver, vehicle);
    expect(result.items[0]!.connectors[0]).toMatchObject({
      status_quality: 'unknown',
      available_now: false,
    });
  });
  it.each([
    ['Charging', 'in_use'],
    ['Finishing', 'freeing_soon'],
    ['Faulted', 'unavailable'],
    ['Reserved', 'unavailable'],
  ] as const)('T72 search availability maps %s to %s', async (raw, mapped) => {
    await status(raw);
    expect((await service.findStations(driver, vehicle, { availability: mapped })).total).toBe(1);
    expect((await service.findStations(driver, vehicle, { availability: 'available' })).total).toBe(
      0,
    );
  });
  // WF-04 / AD-7 (FE-16): an open FaultEvent hides its connector from search; resolving shows it again.
  async function openFault(
    connectorId: number | null,
    source = 'ocpp',
    errorCode: string | null = 'GroundFailure',
  ) {
    const [{ charge_point_id: cp }] = (await q(
      'SELECT charge_point_id FROM connectors WHERE id=$1',
      [connector],
    )) as [{ charge_point_id: string }];
    return (
      await q(
        `INSERT INTO fault_events(charge_point_id,connector_id,source,error_code)
        VALUES($1,$2,$3,$4) RETURNING id`,
        [cp, connectorId, source, errorCode],
      )
    )[0]!.id as string;
  }
  const listedGuns = async () =>
    (await service.findStations(driver, vehicle)).items.flatMap((s) =>
      s.connectors.map((c) => c.connector_no),
    );
  it('WF-04 search hides a connector while its FaultEvent is open and shows it again when resolved', async () => {
    await q(
      `INSERT INTO connectors(charge_point_id,connector_no,status,status_changed_at)
      SELECT charge_point_id,2,'Available',now() FROM connectors WHERE id=$1`,
      [connector],
    );
    const fault = await openFault(connector);
    for (const open of ['raised', 'acknowledged', 'resetting']) {
      await q('UPDATE fault_events SET status=$2 WHERE id=$1', [fault, open]);
      expect(await listedGuns()).toEqual([2]);
    }
    await q("UPDATE fault_events SET status='resolved',resolved_at=now() WHERE id=$1", [fault]);
    expect(await listedGuns()).toEqual([1, 2]);
  });
  it('WF-04 search hides every connector of a charge point with an open whole-charge-point FaultEvent', async () => {
    const other = await extraSite('T16-OTHER', 'Trạm khác');
    await openFault(null, 'ocpp', 'Offline');
    const result = await service.findStations(driver, vehicle);
    expect(result.total).toBe(1);
    expect(result.items.map((s) => s.site_id)).toEqual([other]);
  });
  it('WF-04 search hides a connector with an open driver-report FaultEvent too (STM-6, AD-7)', async () => {
    await q(
      `INSERT INTO connectors(charge_point_id,connector_no,status,status_changed_at)
      SELECT charge_point_id,2,'Available',now() FROM connectors WHERE id=$1`,
      [connector],
    );
    await openFault(connector, 'driver_report', null);
    expect(await listedGuns()).toEqual([2]);
  });
  it('T72 search excludes administrative disable and inactive operators independently of connectivity', async () => {
    await q("UPDATE operators SET status='suspended'");
    expect((await service.findStations(driver, vehicle)).total).toBe(0);
    await expect(
      service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1),
    ).rejects.toMatchObject({ code: 'not_found' });
    await q("UPDATE operators SET status='active'; UPDATE charge_points SET lifecycle='disabled'");
    expect((await service.findStations(driver, vehicle)).total).toBe(0);
  });
  it('T220 hides suspended sites and rejects charging and RFID at those sites', async () => {
    await q("UPDATE sites SET status='suspended'");
    expect((await service.findStations(driver, vehicle)).total).toBe(0);
    await expect(
      service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(service.start(driver, 'suspended-site', input)).rejects.toMatchObject({
      code: 'site_suspended',
    });
    const [point] = await q('SELECT charge_point_id FROM connectors WHERE id=$1', [connector]);
    await q(
      "INSERT INTO rfid_cards(card_identifier,card_kind,status) VALUES('FREE220','free_vend','active')",
    );
    expect(await sessionsService.authorize('FREE220', Number(point.charge_point_id))).toBe(
      'Invalid',
    );
  });

  it('T220 lists suspended connectors without permitting start or RFID', async () => {
    await q("UPDATE connectors SET operational_status='suspended' WHERE id=$1", [connector]);
    expect((await service.findStations(driver, vehicle)).items[0]!.connectors[0]).toMatchObject({
      suspended: true,
      driver_status: 'unavailable',
      available_now: false,
    });
    expect(await service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1)).toMatchObject({
      suspended: true,
    });
    await expect(service.start(driver, 'suspended-connector', input)).rejects.toMatchObject({
      code: 'connector_suspended',
    });
    const [point] = await q('SELECT charge_point_id FROM connectors WHERE id=$1', [connector]);
    await q(
      "INSERT INTO rfid_cards(card_identifier,card_kind,status) VALUES('FREE220','free_vend','active')",
    );
    expect(await sessionsService.authorize('FREE220', Number(point.charge_point_id))).toBe(
      'Invalid',
    );
  });

  it('T220 CCS2 can find and start on Type 2 AC at the mapped AC limit', async () => {
    await q('UPDATE vehicle_models SET max_ac_kw=11,max_dc_kw=150');
    await q("UPDATE connectors SET connector_type='type2',max_power_kw=22 WHERE id=$1", [
      connector,
    ]);
    expect((await service.findStations(driver, vehicle)).items[0]!.connectors[0]).toMatchObject({
      connector_type: 'type2',
      vehicle_fit: { effective_kw: 11, limited_by: 'vehicle' },
    });
    expect(await service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1)).toMatchObject({
      vehicle_fit: { effective_kw: 11, limited_by: 'vehicle' },
    });
    expect((await service.start(driver, 't220-ac', input)).outcome).toBe('accepted');
  });
  it('T72 search calculates optional straight-line distance and radius, with unknown coordinates last', async () => {
    const near = await extraSite('NEAR', 'Near', 10, 106);
    await extraSite('FAR', 'Far', 11, 107);
    const result = await service.findStations(driver, vehicle, {
      latitude: 10,
      longitude: 106,
      sort: 'distance',
    });
    expect(result.items[0]).toMatchObject({ site_id: near, distance_m: 0 });
    expect(result.items[1]!.distance_m).toBeGreaterThan(100000);
    expect(result.items[2]!.distance_m).toBeNull();
    expect(
      (await service.findStations(driver, vehicle, { latitude: 10, longitude: 106, radiusKm: 1 }))
        .total,
    ).toBe(1);
  });
  it('T72 search stable pages retain total and QR lookup does not depend on page membership', async () => {
    await q("UPDATE sites SET site_name='Same'");
    await extraSite('TIE1', 'Same');
    await extraSite('TIE2', 'Same');
    const pages = [];
    for (let page = 1; page <= 3; page++) {
      const r = await service.findStations(driver, vehicle, { page, pageSize: 1 });
      expect(r.total).toBe(3);
      pages.push(r.items[0]!.site_id);
    }
    expect(new Set(pages).size).toBe(3);
    expect(pages).toEqual([...pages].sort((a, b) => Number(a) - Number(b)));
    expect(await service.findStations(driver, vehicle, { page: 4, pageSize: 1 })).toMatchObject({
      items: [],
      total: 3,
    });
    expect(
      (await service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1)).connector_id,
    ).toBe(String(connector));
  });
  it('T72 search start intent blocks available filter; stopped billing still needs a new status observation', async () => {
    const sid = await observedStart();
    expect((await service.findStations(driver, vehicle, { availability: 'available' })).total).toBe(
      0,
    );
    meterStop = 500;
    await sendStop();
    expect((await service.findStations(driver, vehicle, { availability: 'available' })).total).toBe(
      0,
    );
    await expect(service.start(driver, 'premature', input)).rejects.toMatchObject({
      code: 'connector_busy_or_unknown',
    });
    await status('Available');
    expect((await service.findStations(driver, vehicle, { availability: 'available' })).total).toBe(
      1,
    );
    expect((await service.progress(driver, sid)).settlement_state).toBe('pending');
  });
  it.each([
    { page: 0 },
    { pageSize: 101 },
    { latitude: 91, longitude: 1 },
    { latitude: 1 },
    { sort: 'distance' },
    { radiusKm: 1 },
    { query: 'x'.repeat(121) },
    { availability: 'invented' },
  ])('T72 search rejects malformed input %j', async (input) => {
    await expect(service.findStations(driver, vehicle, input as never)).rejects.toMatchObject({
      code: 'invalid_search',
    });
  });

  it.each(['last_message_at', 'status_changed_at'] as const)(
    'T72 search never treats future %s as fresh',
    async (field) => {
      if (field === 'last_message_at')
        await q("UPDATE charge_points SET last_message_at=now()+interval '1 hour'");
      else await q("UPDATE connectors SET status_changed_at=now()+interval '1 hour'");
      const result = await service.findStations(driver, vehicle);
      expect(result.items[0]!.connectors[0]).toMatchObject({
        driver_status: 'unknown',
        status_quality: 'stale',
        available_now: false,
      });
    },
  );
  it('T72 independent natural replay can race settlement without rebinding or double charging', async () => {
    const sid = await observedStart();
    await sendStop();
    const conn = registry.get('T31-CP')!;
    const message = (
      await q(
        "SELECT id FROM ocpp_message_log WHERE action='StartTransaction' ORDER BY id DESC LIMIT 1",
      )
    )[0]!;
    const ctx = {
      identity: conn.identity,
      chargePointId: conn.chargePointId,
      epoch: conn.epoch,
      epochOpenedAt: conn.epochOpenedAt,
      receivedAt: new Date(),
      cpTimestamp: new Date(startTimestamp),
      messageId: 'replay-test',
      messageLogId: Number(message.id),
      replay: { replayed: false, skewS: 0, reason: null },
    };
    const req = { connectorId: 1, idTag: tag, meterStart: 1000, timestamp: startTimestamp };
    const [replay] = await Promise.all([
      sessionsService.onStartTransaction(req, ctx),
      settlement.settle(sid),
    ]);
    expect(replay).toEqual({ transactionId: transaction, duplicate: true });
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(1);
    expect(
      await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
    ).toHaveLength(1);
  });

  it('DS02 insufficient credit creates no session, command or debit and requests topup', async () => {
    await q('UPDATE credit_accounts SET balance_vnd=30000 WHERE driver_id=$1', [driver]);
    const result = await service.start(driver, 'poor', input);
    expect(result).toMatchObject({
      outcome: 'topuprequired',
      sessionId: null,
      commandId: null,
      effectConfirmed: false,
    });
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);
    expect(await q('SELECT 1 FROM remote_commands')).toHaveLength(0);
    expect(
      await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
    ).toHaveLength(0);
    expect(startCount).toBe(0);
  });
  it('Accepted is not evidence of an active session', async () => {
    expect(await service.start(driver, 'accepted', input)).toMatchObject({
      outcome: 'accepted',
      sessionId: null,
      effectConfirmed: false,
    });
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);
  });
  it('concurrent retries with the same principal/key dispatch exactly once', async () => {
    const results = await Promise.all([
      service.start(driver, 'same', input),
      service.start(driver, 'same', input),
    ]);
    expect(results[0]!.intentId).toBe(results[1]!.intentId);
    expect(startCount).toBe(1);
  });
  it('same key with a different payload is rejected', async () => {
    await service.start(driver, 'key', input);
    await expect(service.start(driver, 'key', { ...input, energyLimitWh: 5000 })).rejects.toThrow(
      'idempotency_conflict',
    );
    expect(startCount).toBe(1);
  });
  it('another start key cannot bypass an unresolved connector intent', async () => {
    await service.start(driver, 'first', input);
    await expect(service.start(driver, 'second', input)).rejects.toThrow(
      'connector_busy_or_unknown',
    );
    expect(startCount).toBe(1);
  });
  it('transport timeout stays unknown; restart recovers the same durable intent', async () => {
    startResponse = 'silence';
    expect((await service.start(driver, 'unknown', input)).outcome).toBe('unknown');
    const snapshot = await service.getStart(driver, 'unknown');
    const restarted = new DriverChargingService(db, new ConnectionRegistry(db), settlement, policy);
    expect((await restarted.start(driver, 'unknown', input)).intentId).toBe(snapshot.intentId);
    expect(startCount).toBe(1);
  });
  it('a rejected start has no session, debit or retained credit reservation', async () => {
    startResponse = 'Rejected';
    expect((await service.start(driver, 'reject', input)).outcome).toBe('rejected');
    expect((await q('SELECT reserved_vnd FROM driver_charge_intents'))[0]!.reserved_vnd).toBe('0');
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);
  });
  it('TC-F13-02 admin and other-driver vehicle cannot start', async () => {
    await expect(service.start(admin, 'admin', input)).rejects.toThrow('forbidden');
    await expect(service.start(other, 'other', input)).rejects.toThrow(
      'vehicle_not_owned_or_incompatible',
    );
    expect(startCount).toBe(0);
  });
  it('TC-F07-03 another driver cannot read progress/intent/statement or stop a session', async () => {
    const sid = await observedStart();
    await expect(service.progress(other, sid)).rejects.toThrow('not_found');
    await expect(service.getStart(other, 'start')).rejects.toThrow('not_found');
    await expect(service.statement(other, sid)).rejects.toThrow('not_found');
    await expect(service.stop(other, 'steal', sid)).rejects.toThrow('not_found');
    expect(stopCount).toBe(0);
  });
  it('T72 review start rejects pre-reconnect Available until fresh current-epoch status', async () => {
    await client.close({ force: true });
    await until(async () => !registry.get('T31-CP'));
    client = new RPCClient({
      endpoint: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      identity: 'T31-CP',
      password: chargePointPassword,
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
    } as unknown as ConstructorParameters<typeof RPCClient>[0]);
    client.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    client.handle('RemoteStartTransaction', async () => {
      startCount++;
      return { status: 'Accepted' };
    });
    await client.connect();
    await client.call('Heartbeat', {});
    await expect(service.start(driver, 'old-available', input)).rejects.toThrow(
      'connector_unavailable',
    );
    expect(await q('SELECT 1 FROM driver_charge_intents')).toHaveLength(0);
    await status('Available');
    expect(await service.start(driver, 'fresh-available', input)).toMatchObject({
      outcome: 'accepted',
      effectConfirmed: false,
    });
    expect(startCount).toBe(1);
  });
  it.each([
    'unknown_status',
    'future_status',
    'future_last_seen',
    'replayed_status',
    'future_cp_timestamp',
  ] as const)('T72 review start rejects %s without command or held credit', async (kind) => {
    if (kind === 'unknown_status') await q('UPDATE connectors SET status_changed_at=NULL');
    if (kind === 'future_status')
      await q("UPDATE connectors SET status_changed_at=now()+interval '1 hour'");
    if (kind === 'future_last_seen')
      await q("UPDATE charge_points SET last_message_at=now()+interval '1 hour'");
    if (kind === 'replayed_status' || kind === 'future_cp_timestamp')
      await client.call('StatusNotification', {
        connectorId: 1,
        errorCode: 'NoError',
        status: 'Available',
        timestamp: new Date(
          Date.now() + (kind === 'replayed_status' ? -60000 : 60000),
        ).toISOString(),
      });
    await expect(service.start(driver, 'invalid-status', input)).rejects.toThrow(
      'connector_unavailable',
    );
    expect(startCount).toBe(0);
    expect(await q('SELECT 1 FROM driver_charge_intents')).toHaveLength(0);
    expect(
      await q("SELECT 1 FROM remote_commands WHERE action='RemoteStartTransaction'"),
    ).toHaveLength(0);
  });
  it('stale and faulted connectors reject start', async () => {
    await q("UPDATE charge_points SET last_message_at=now()-interval '1 hour'");
    await expect(service.start(driver, 'stale', input)).rejects.toThrow('connector_unavailable');
    await q('UPDATE charge_points SET last_message_at=now()');
    await q("UPDATE connectors SET status='Faulted'");
    await expect(service.start(driver, 'fault', input)).rejects.toThrow('connector_unavailable');
    expect(startCount).toBe(0);
  });
  it('WP3/T31 lists an offline in-service charge point but rejects start without creating an intent', async () => {
    await client.close({ force: true });
    await until(
      async () => (await q('SELECT 1 FROM charge_points WHERE NOT is_online')).length === 1,
    );
    expect((await service.findStations(driver, vehicle)).items[0]!.connectors).toEqual([
      expect.objectContaining({
        lifecycle: 'in_service',
        is_online: false,
        driver_status: 'offline',
      }),
    ]);
    await expect(service.start(driver, 'offline', input)).rejects.toThrow('connector_unavailable');
    expect(await q('SELECT 1 FROM driver_charge_intents')).toHaveLength(0);
    expect(await q('SELECT 1 FROM remote_commands')).toHaveLength(0);
    expect(startCount).toBe(0);
  });
  it('WP3/T31 hides a disabled charge point even with an online socket and rejects start', async () => {
    await q("UPDATE charge_points SET lifecycle='disabled'");
    expect((await q('SELECT is_online FROM charge_points'))[0]!.is_online).toBe(true);
    expect((await service.findStations(driver, vehicle)).items).toHaveLength(0);
    await expect(service.resolveConnector(driver, vehicle, 'PM-D1-HCM-0031', 1)).rejects.toThrow(
      'not_found',
    );
    await expect(service.start(driver, 'disabled', input)).rejects.toThrow('connector_unavailable');
    expect(await q('SELECT 1 FROM driver_charge_intents')).toHaveLength(0);
    expect(startCount).toBe(0);
  });
  it('WP3/T31 progress separates socket loss from the active session during offline grace', async () => {
    const sid = await observedStart();
    await meter('6000');
    await client.close({ force: true });
    await until(
      async () => (await q('SELECT 1 FROM charge_points WHERE NOT is_online')).length === 1,
    );
    expect(await service.progress(driver, sid)).toMatchObject({
      status: 'active',
      lifecycle: 'in_service',
      is_online: false,
      online_changed_at: expect.any(Date),
      consumed_wh: '5000',
    });
    expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
    expect(
      await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
    ).toHaveLength(0);
  });
  it('manual Stop is idempotent and bills actual energy, not the requested limit', async () => {
    const sid = await observedStart();
    meterStop = 5000;
    await meter('5000');
    await service.stop(driver, 'manual', sid);
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    await service.stop(driver, 'manual', sid);
    expect(await service.statement(driver, sid)).toMatchObject({
      energy_wh: '4000',
      amount_vnd: '20000',
      earned_points: '20',
    });
    expect(stopCount).toBe(1);
  });
  it('normalizes kWh meter evidence for limit and reconciliation', async () => {
    const sid = await observedStart();
    await meter('11', 'kWh');
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect((await service.statement(driver, sid)).energy_wh).toBe('10000');
    expect(stopCount).toBe(1);
  });
  it('credit cutoff triggers a real stop before an oversized remaining limit', async () => {
    input = { ...input, energyLimitWh: 30000 };
    const sid = await observedStart();
    await q('UPDATE credit_accounts SET balance_vnd=40000 WHERE driver_id=$1', [driver]);
    meterStop = 7000;
    await meter('7000');
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect(stopCount).toBe(1);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('30000');
  });
  it('rejected Stop follows STM-1 and permits a later explicit retry', async () => {
    const sid = await observedStart();
    stopResponse = 'Rejected';
    expect(await service.stop(driver, 'stop', sid)).toMatchObject({
      command_status: 'rejected',
      session_status: 'active',
    });
    expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
    stopResponse = 'Accepted';
    meterStop = 5000;
    await meter('5000');
    await service.stop(driver, 'retry', sid);
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect(await service.statement(driver, sid)).toMatchObject({
      energy_wh: '4000',
      amount_vnd: '20000',
      earned_points: '20',
    });
    expect(stopCount).toBe(2);
  });
  it('T72 review auto-stop retries confirmed rejection with persisted backoff and one parallel attempt', async () => {
    const sid = await observedStart();
    stopResponse = 'Rejected';
    await meter('11000');
    await until(
      async () =>
        (await q("SELECT 1 FROM driver_stop_intents WHERE state='rejected'")).length === 1,
    );
    await Promise.all([service.onMeter(transaction), service.onMeter(transaction)]);
    expect(stopCount).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    stopResponse = 'Accepted';
    await meter('11000');
    await Promise.all([service.onMeter(transaction), service.onMeter(transaction)]);
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect(stopCount).toBe(2);
    expect(await q('SELECT 1 FROM driver_stop_intents')).toHaveLength(1);
    expect(
      (await q('SELECT kind FROM driver_stop_attempts ORDER BY attempt_no')).map((r) => r.kind),
    ).toEqual(['initial', 'auto_retry']);
    expect((await service.statement(driver, sid)).amount_vnd).toBe('50000');
  });
  it('unknown Stop blocks fresh-key retries and never claims a completed effect', async () => {
    const sid = await observedStart();
    stopResponse = 'silence';
    expect(await service.stop(driver, 'stop', sid)).toMatchObject({
      command_status: 'timeout',
      session_status: 'stopping',
      effect_confirmed: false,
    });
    await expect(service.stop(driver, 'again', sid)).rejects.toThrow('session_not_stoppable');
    expect(stopCount).toBe(1);
    expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
  });
  // BE-17: RemoteStop timeout → gửi lại có giới hạn qua quét DB.
  describe('BE-17 RemoteStop timeout retry', () => {
    const retrier = () =>
      new DriverChargingService(db, registry, settlement, {
        ...policy,
        remoteStopRetryMax: 2,
        remoteStopRetryIntervalMs: 60000,
      });
    const age = () =>
      q(
        "UPDATE remote_commands SET updated_at=now()-interval '1 hour' WHERE action='RemoteStopTransaction' AND status='timeout'",
      );
    const stopState = async () =>
      (
        await q(
          `SELECT i.state,s.status AS session_status,
            (SELECT count(*)::int FROM driver_stop_attempts WHERE intent_id=i.id) AS attempts
           FROM driver_stop_intents i JOIN sessions s ON s.id=i.session_id`,
        )
      )[0]!;
    async function timedOutStop() {
      const sid = await observedStart();
      stopResponse = 'silence';
      await service.stop(driver, 'stop', sid);
      expect(await stopState()).toMatchObject({ state: 'unknown', session_status: 'stopping' });
      return sid;
    }

    it('keeps retrying at the configured interval up to the limit, then leaves an operator trace', async () => {
      const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const sid = await timedOutStop();
      const sweeper = retrier();
      expect(await sweeper.retryUnknownStops()).toBe(0); // chưa đến khoảng cách
      expect(stopCount).toBe(1);
      for (const expected of [2, 3]) {
        await age();
        expect(await sweeper.retryUnknownStops()).toBe(1);
        expect(stopCount).toBe(expected);
        expect(await sweeper.retryUnknownStops()).toBe(0); // chưa đến khoảng cách tiếp theo
      }
      await age();
      expect(await sweeper.retryUnknownStops()).toBe(0); // hết lượt: không gửi nữa
      expect(await sweeper.retryUnknownStops()).toBe(0);
      expect(stopCount).toBe(3);
      expect(await stopState()).toMatchObject({
        state: 'unknown',
        session_status: 'stopping',
        attempts: 3,
      });
      expect(
        await q('SELECT attempt_no,kind FROM driver_stop_attempts ORDER BY attempt_no'),
      ).toEqual([
        { attempt_no: 1, kind: 'initial' },
        { attempt_no: 2, kind: 'auto_retry' },
        { attempt_no: 3, kind: 'auto_retry' },
      ]);
      const commands = await q(
        "SELECT status,error FROM remote_commands WHERE action='RemoteStopTransaction' ORDER BY id",
      );
      expect(commands.map((c) => c.error)).toEqual([
        'outcome_unknown',
        'outcome_unknown',
        'stop_retry_exhausted',
      ]);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(String(errors.mock.calls[0]![0])).toContain(
        `"event":"remote_stop_retry_exhausted","sessionId":${sid}`,
      );
      errors.mockRestore();
    });

    it('stops retrying once a retry is Accepted and the station stops the transaction', async () => {
      await timedOutStop();
      stopResponse = 'Accepted';
      await age();
      expect(await retrier().retryUnknownStops()).toBe(1);
      await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
      expect(await stopState()).toMatchObject({ state: 'effect', session_status: 'reconciled' });
      await age();
      expect(await retrier().retryUnknownStops()).toBe(0);
      expect(stopCount).toBe(2);
    });

    it('does not resend when StopTransaction arrives before the next retry', async () => {
      await timedOutStop();
      await sendStop();
      await until(async () => (await stopState()).session_status === 'reconciled');
      await age();
      expect(await retrier().retryUnknownStops()).toBe(0);
      expect(stopCount).toBe(1);
    });

    it('follows STM-1 when a retry is Rejected and stops retrying', async () => {
      await timedOutStop();
      stopResponse = 'Rejected';
      await age();
      expect(await retrier().retryUnknownStops()).toBe(1);
      expect(await stopState()).toMatchObject({ state: 'rejected', session_status: 'active' });
      await age();
      expect(await retrier().retryUnknownStops()).toBe(0);
      expect(stopCount).toBe(2);
    });

    it('does not send to an offline station', async () => {
      await timedOutStop();
      await client.close({ force: true });
      await until(
        async () =>
          (await q("SELECT 1 FROM charge_points WHERE serial_number='T31-CP' AND NOT is_online"))
            .length === 1,
      );
      await age();
      expect(await retrier().retryUnknownStops()).toBe(0);
      expect(stopCount).toBe(1);
      expect((await stopState()).session_status).toBe('stopping');
    });

    it('two concurrent sweeps (two service instances) send exactly one retry', async () => {
      await timedOutStop();
      await age();
      const sent = await Promise.all([
        retrier().retryUnknownStops(),
        retrier().retryUnknownStops(),
      ]);
      expect(sent.reduce((a, b) => a + b, 0)).toBe(1);
      expect(stopCount).toBe(2);
      expect((await stopState()).attempts).toBe(2);
    });

    it('ignores sessions that are not stopping', async () => {
      await observedStart();
      await q("UPDATE remote_commands SET updated_at=now()-interval '1 hour'");
      expect(await retrier().retryUnknownStops()).toBe(0);
      expect(stopCount).toBe(0);
      expect(await q('SELECT 1 FROM driver_stop_intents')).toHaveLength(0);
    });
  });
  // BE-18: STM-1 #1 REMOTE_START_ACCEPTED + #4 START_TIMEOUT. `pending` sống ở intent.
  describe('BE-18 RemoteStart pending / START_TIMEOUT', () => {
    const sweeper = () => service.expireStaleStarts(120);
    const ageAccept = (seconds: number) =>
      q(
        `UPDATE remote_commands SET requested_at=now()-($1::int*interval '1 second')-interval '1 second',
           sent_at=now()-($1::int*interval '1 second')-interval '1 second',
           responded_at=now()-($1::int*interval '1 second') WHERE action='RemoteStartTransaction'`,
        [seconds],
      );
    const intentRow = async () =>
      (
        await q(
          `SELECT state,reserved_vnd::int AS reserved,rejection_reason,connector_released_at IS NOT NULL AS released,
             billing_review_required FROM driver_charge_intents`,
        )
      )[0]!;
    const events = async () =>
      (await q('SELECT event FROM driver_charge_intent_events ORDER BY id')).map((r) => r.event);

    it('Accepted RemoteStart enters pending (#1) and is not expired before the timeout', async () => {
      await service.start(driver, 'k', input);
      expect(await intentRow()).toMatchObject({ state: 'accepted', released: false });
      expect(await events()).toEqual(['REMOTE_START_ACCEPTED']);
      expect((await q('SELECT note FROM driver_charge_intent_events'))[0]!.note).toBe(
        'stm1 #1 ●→pending',
      );
      await ageAccept(119);
      expect(await sweeper()).toBe(0);
      expect(await intentRow()).toMatchObject({ state: 'accepted' });
      expect((await intentRow()).reserved).toBeGreaterThan(0);
    });

    it('releases connector and hold after the timeout, exactly once, and the driver can retry', async () => {
      await service.start(driver, 'k', input);
      await ageAccept(121);
      expect(await sweeper()).toBe(1);
      expect(await sweeper()).toBe(0);
      expect(await intentRow()).toMatchObject({
        state: 'released',
        reserved: 0,
        rejection_reason: 'start_timeout',
        released: true,
      });
      expect(await events()).toEqual(['REMOTE_START_ACCEPTED', 'START_TIMEOUT']);
      expect((await service.getStart(driver, 'k')).outcome).toBe('start_timeout');
      expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);
      // Connector đã nhả: app mở được lệnh mới.
      const again = await service.start(driver, 'k2', input);
      expect(again.outcome).toBe('accepted');
    });

    it('two concurrent sweeps release once', async () => {
      await service.start(driver, 'k', input);
      await ageAccept(500);
      const results = await Promise.all([sweeper(), sweeper()]);
      expect(results.reduce((a, b) => a + b, 0)).toBe(1);
      expect(await events()).toEqual(['REMOTE_START_ACCEPTED', 'START_TIMEOUT']);
    });

    it('does not touch an intent whose StartTransaction already arrived', async () => {
      await observedStart();
      await ageAccept(500);
      expect(await sweeper()).toBe(0);
      expect(await intentRow()).toMatchObject({ state: 'effect', released: false });
      expect(await events()).toEqual(['REMOTE_START_ACCEPTED']);
    });

    it('does not release an uncertain (unknown) start; that needs operator fencing', async () => {
      startResponse = 'silence';
      await service.start(driver, 'k', input);
      expect((await intentRow()).state).toBe('unknown');
      await q(
        "UPDATE remote_commands SET requested_at=now()-interval '1 hour',sent_at=now()-interval '1 hour'",
      );
      expect(await sweeper()).toBe(0);
      expect(await intentRow()).toMatchObject({ state: 'unknown', released: false });
      expect(await events()).toEqual([]);
    });

    it('a StartTransaction arriving after the timeout is kept and flagged for billing review', async () => {
      await service.start(driver, 'k', input);
      const saved = tag;
      await ageAccept(300);
      expect(await sweeper()).toBe(1);
      await lateFrame(saved);
      expect(await intentRow()).toMatchObject({ state: 'effect', billing_review_required: true });
      expect((await service.getStart(driver, 'k')).sessionId).toBeGreaterThan(0);
      expect(await events()).toEqual([
        'REMOTE_START_ACCEPTED',
        'START_TIMEOUT',
        'late_start_after_release',
      ]);
    });

    it('survives a restart: a new service instance expires the same stale start', async () => {
      await service.start(driver, 'k', input);
      await ageAccept(200);
      const fresh = new DriverChargingService(db, registry, settlement, policy);
      expect(await fresh.expireStaleStarts(120)).toBe(1);
    });

    it('rejects an invalid timeout instead of expiring everything', async () => {
      await service.start(driver, 'k', input);
      await expect(service.expireStaleStarts(0)).rejects.toThrow('invalid_start_timeout');
      await expect(service.expireStaleStarts(Number.NaN)).rejects.toThrow('invalid_start_timeout');
      expect((await intentRow()).state).toBe('accepted');
    });
  });
  it.each(['energy', 'credit'] as const)(
    'T72 review suspended driver still receives system %s cutoff but cannot call public actions',
    async (kind) => {
      const sid = await observedStart();
      await q("UPDATE users SET account_status='suspended' WHERE id=$1", [driver]);
      await expect(service.stop(driver, 'forged-system', sid)).rejects.toThrow('forbidden');
      await expect(service.start(driver, 'suspended-start', input)).rejects.toThrow('forbidden');
      await expect(service.progress(driver, sid)).rejects.toThrow('forbidden');
      if (kind === 'credit') {
        await q('UPDATE credit_accounts SET balance_vnd=40000 WHERE driver_id=$1', [driver]);
        meterStop = 7000;
      }
      await meter(String(meterStop));
      await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
      expect(stopCount).toBe(1);
      expect(
        (
          await q("SELECT requested_by FROM remote_commands WHERE action='RemoteStopTransaction'")
        )[0]!.requested_by,
      ).toBeNull();
      expect(
        (await q("SELECT actor FROM session_status_history WHERE event='STOP_REQUESTED'"))[0]!
          .actor,
      ).toBe('system');
    },
  );
  // T110: station_wallet bỏ ở migration 0016 — unattributed là phiên không thu qua CSMS duy nhất.
  it.each(['unattributed'] as const)(
    'T72 review system cutoff refuses %s attribution',
    async (mode) => {
      await observedStart();
      await q('UPDATE sessions SET payment_mode=$1', [mode]);
      await meter('11000');
      await service.onMeter(transaction);
      expect(stopCount).toBe(0);
      expect(await q('SELECT 1 FROM driver_stop_intents')).toHaveLength(0);
    },
  );
  it('T72 review auto-stop joins a newer manual intent and cannot compete with pending or rejected backoff', async () => {
    const sid = await observedStart();
    stopResponse = 'Rejected';
    await meter('11000');
    await until(
      async () =>
        (await q("SELECT 1 FROM driver_stop_intents WHERE state='rejected'")).length === 1,
    );
    stopResponse = 'accepted_no_effect';
    const manual = await service.stop(driver, 'manual-after-limit', sid);
    await meter('11000');
    await Promise.all([service.onMeter(transaction), service.onMeter(transaction)]);
    expect(stopCount).toBe(2);
    expect(
      (await q("SELECT command_id FROM driver_stop_intents WHERE state='accepted'"))[0]!.command_id,
    ).toBe(manual.command_id);
    meterStop = 11000;
    await sendStop();
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect(stopCount).toBe(2);
  });
  it('T72 review auto cutoff retries the latest confirmed rejected manual intent after its own backoff', async () => {
    const sid = await observedStart();
    stopResponse = 'Rejected';
    await service.stop(driver, 'manual', sid);
    await meter('11000');
    await service.onMeter(transaction);
    expect(stopCount).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    stopResponse = 'Accepted';
    await meter('11000');
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect(stopCount).toBe(2);
    expect(await q('SELECT 1 FROM driver_stop_intents')).toHaveLength(1);
    expect((await q('SELECT idempotency_key FROM driver_stop_intents'))[0]!.idempotency_key).toBe(
      'manual',
    );
  });
  async function recoveryEvidence() {
    await status('Charging');
    await new Promise((resolve) => setTimeout(resolve, 180));
    await meter('5000');
  }
  it.each(['silence', 'accepted_no_effect'] as const)(
    'T72 review recovers %s stop with live evidence, durable intent and duplicate audit',
    async (response) => {
      const sid = await observedStart();
      const op = await operator();
      stopResponse = response;
      const initial = await service.stop(driver, 'stop', sid);
      await expect(
        service.recoverStop(op, sid, Number(initial.command_id), 'inspect'),
      ).rejects.toThrow('recovery_evidence_incomplete');
      await recoveryEvidence();
      service = new DriverChargingService(db, registry, settlement, policy);
      stopResponse = 'Accepted';
      meterStop = 5000;
      const results = await Promise.all([
        service.recoverStop(op, sid, Number(initial.command_id), 'live confirmation'),
        service.recoverStop(op, sid, Number(initial.command_id), 'duplicate request'),
      ]);
      expect(results[0]!.command_id).toBe(results[1]!.command_id);
      await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
      expect(stopCount).toBe(2);
      expect(await q('SELECT 1 FROM driver_stop_intents')).toHaveLength(1);
      // Hai recoverStop chạy song song: request nào thắng khoá là ngẫu nhiên, nên chỉ chốt có đúng
      // MỘT lần phục hồi được ghi (bản kia là duplicate), không chốt ghi chú của bên nào.
      const recoveries = await q(
        "SELECT note FROM driver_stop_attempts WHERE kind='operator_recovery' AND operator_user_id=$1",
        [op],
      );
      expect(recoveries).toHaveLength(1);
      expect(['live confirmation', 'duplicate request']).toContain(recoveries[0]!.note);
      expect(
        await q("SELECT 1 FROM session_status_history WHERE event='REMOTE_STOP_REJECTED'"),
      ).toHaveLength(0);
      expect((await service.statement(driver, sid)).amount_vnd).toBe('20000');
    },
  );
  it('T72 review historical recovery replay and late old response do not overwrite the newer attempt', async () => {
    const sid = await observedStart();
    const op = await operator();
    stopResponse = 'silence';
    const initial = await service.stop(driver, 'stop', sid);
    await recoveryEvidence();
    const second = await service.recoverStop(op, sid, Number(initial.command_id), 'second');
    await recoveryEvidence();
    stopResponse = 'accepted_no_effect';
    const third = await service.recoverStop(op, sid, Number(second.command_id), 'third');
    expect(
      (await service.recoverStop(op, sid, Number(initial.command_id), 'old replay')).command_id,
    ).toBe(second.command_id);
    await new Promise((resolve) => setTimeout(resolve, 650));
    expect((await q('SELECT command_id,state FROM driver_stop_intents'))[0]).toMatchObject({
      command_id: third.command_id,
      state: 'accepted',
    });
    expect(stopCount).toBe(3);
    expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(0);
    expect((await q('SELECT reserved_vnd FROM driver_charge_intents'))[0]!.reserved_vnd).toBe(
      '50000',
    );
    meterStop = 5000;
    await sendStop();
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect(
      (await service.recoverStop(op, sid, Number(second.command_id), 'replay after effect'))
        .effect_confirmed,
    ).toBe(true);
  });
  it('T72 review delayed old Rejected persistence cannot revert a newer recovery attempt', async () => {
    const sid = await observedStart();
    const op = await operator();
    stopResponse = 'Rejected';
    const internals = service as unknown as {
      recordDispatch(
        id: number,
        action: string,
        status: 'accepted' | 'rejected' | 'timeout',
        response: unknown,
      ): Promise<void>;
    };
    const persist = internals.recordDispatch.bind(service);
    let release!: () => void;
    let reached!: () => void;
    const arrived = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = jest.spyOn(internals, 'recordDispatch').mockImplementationOnce(async (...args) => {
      reached();
      await gate;
      return persist(...args);
    });
    const original = service.stop(driver, 'stop', sid);
    try {
      await arrived;
      const old = (await q('SELECT command_id FROM driver_stop_intents'))[0]!.command_id;
      await recoveryEvidence();
      stopResponse = 'accepted_no_effect';
      const next = await service.recoverStop(
        op,
        sid,
        Number(old),
        'live during delayed persistence',
      );
      release();
      await original;
      expect((await q('SELECT command_id,state FROM driver_stop_intents'))[0]).toMatchObject({
        command_id: next.command_id,
        state: 'accepted',
      });
      expect((await q('SELECT status FROM sessions'))[0]!.status).toBe('stopping');
      expect(
        await q("SELECT 1 FROM session_status_history WHERE event='REMOTE_STOP_REJECTED'"),
      ).toHaveLength(0);
      expect((await q('SELECT status FROM remote_commands WHERE id=$1', [old]))[0]!.status).toBe(
        'rejected',
      );
    } finally {
      release();
      spy.mockRestore();
      await original;
    }
  });
  it('T72 review reconnect requires new epoch status and meter before stop recovery', async () => {
    const sid = await observedStart();
    const op = await operator();
    stopResponse = 'silence';
    const initial = await service.stop(driver, 'stop', sid);
    await recoveryEvidence();
    await client.close({ force: true });
    await until(async () => !registry.get('T31-CP'));
    client = new RPCClient({
      endpoint: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      identity: 'T31-CP',
      password: chargePointPassword,
      protocols: ['ocpp1.6'],
      strictMode: true,
      reconnect: false,
    } as unknown as ConstructorParameters<typeof RPCClient>[0]);
    client.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
    client.handle('RemoteStopTransaction', async () => {
      stopCount++;
      return { status: 'Accepted' };
    });
    await client.connect();
    await client.call('Heartbeat', {});
    await until(async () => Boolean(registry.get('T31-CP')));
    service = new DriverChargingService(db, registry, settlement, policy);
    await expect(
      service.recoverStop(op, sid, Number(initial.command_id), 'old epoch'),
    ).rejects.toThrow('recovery_evidence_incomplete');
    await recoveryEvidence();
    const result = await service.recoverStop(
      op,
      sid,
      Number(initial.command_id),
      'new epoch observed',
    );
    expect(result).toMatchObject({ command_status: 'accepted', effect_confirmed: false });
    expect(
      (
        await q("SELECT connection_epoch FROM driver_stop_attempts WHERE kind='operator_recovery'")
      )[0]!.connection_epoch,
    ).toBe(registry.get('T31-CP')!.epoch);
    expect(stopCount).toBe(2);
  });
  it('T72 review received StopTransaction before the lost reply confirms effect without a recovery command', async () => {
    const sid = await observedStart();
    const op = await operator();
    await meter('5000');
    meterStop = 5000;
    stopResponse = 'silence';
    stopEffectBeforeReply = true;
    const result = await service.stop(driver, 'stop', sid);
    expect(result).toMatchObject({ command_status: 'timeout', effect_confirmed: true });
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    await expect(
      service.recoverStop(op, sid, Number(result.command_id), 'already observed'),
    ).rejects.toThrow('stop_effect_observed_or_not_recoverable');
    expect(stopCount).toBe(1);
  });
  it('T72 review public caller cannot occupy the automatic cutoff key namespace', async () => {
    const sid = await observedStart();
    await expect(service.stop(driver, `limit:${sid}`, sid)).rejects.toThrow(
      'reserved_idempotency_key',
    );
    await meter('11000');
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    expect(stopCount).toBe(1);
  });
  it('T72 review migration backfills a legacy unknown stop and keeps attempt evidence immutable', async () => {
    const sid = await observedStart();
    await q('DROP TABLE driver_stop_attempts');
    const command = (
      await q(
        `INSERT INTO remote_commands(charge_point_id,connector_no,action,payload,status,sent_at)
      SELECT charge_point_id,connector_no,'RemoteStopTransaction',jsonb_build_object('transactionId',transaction_no),
        'timeout',now() FROM sessions WHERE id=$1 RETURNING id`,
        [sid],
      )
    )[0]!.id;
    await q(
      `INSERT INTO driver_stop_intents(driver_id,session_id,idempotency_key,command_id,state)
      VALUES($1,$2,'legacy-stop',$3,'unknown')`,
      [driver, sid, command],
    );
    await db.$client.query(
      readFileSync(path.join(MIGRATIONS_DIR, '0007_wp3_stop_attempts.sql'), 'utf8'),
    );
    expect((await q('SELECT command_id,attempt_no,kind FROM driver_stop_attempts'))[0]).toEqual({
      command_id: command,
      attempt_no: 1,
      kind: 'initial',
    });
    await expect(q("UPDATE driver_stop_attempts SET note='rewrite'")).rejects.toThrow(
      'append-only',
    );
    await recoveryEvidence();
    stopResponse = 'accepted_no_effect';
    const result = await service.recoverStop(
      await operator(),
      sid,
      Number(command),
      'migrated unknown',
    );
    expect(result).toMatchObject({ command_status: 'accepted', effect_confirmed: false });
    expect(await q('SELECT 1 FROM driver_stop_intents')).toHaveLength(1);
  });
  it('T72 review a delivered unknown stop settles on late effect without redispatch', async () => {
    const sid = await observedStart();
    const op = await operator();
    stopResponse = 'silence';
    const initial = await service.stop(driver, 'stop', sid);
    await meter('5000');
    meterStop = 5000;
    await sendStop();
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
    await expect(
      service.recoverStop(op, sid, Number(initial.command_id), 'already stopped'),
    ).rejects.toThrow('stop_effect_observed_or_not_recoverable');
    expect(stopCount).toBe(1);
    expect((await q('SELECT state FROM driver_stop_intents'))[0]!.state).toBe('effect');
  });
  it('T72 review recovery Rejected preserves unknown and stopping until real stop evidence', async () => {
    const sid = await observedStart();
    const op = await operator();
    stopResponse = 'silence';
    const initial = await service.stop(driver, 'stop', sid);
    await recoveryEvidence();
    stopResponse = 'Rejected';
    const retry = await service.recoverStop(
      op,
      sid,
      Number(initial.command_id),
      'live but rejected',
    );
    expect(retry).toMatchObject({
      command_status: 'rejected',
      session_status: 'stopping',
      effect_confirmed: false,
    });
    expect((await q('SELECT state FROM driver_stop_intents'))[0]!.state).toBe('unknown');
    expect(
      await q("SELECT 1 FROM session_status_history WHERE event='REMOTE_STOP_REJECTED'"),
    ).toHaveLength(0);
    await recoveryEvidence();
    stopResponse = 'Accepted';
    meterStop = 5000;
    await service.recoverStop(op, sid, Number(retry.command_id), 'new live evidence');
    await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
  });
  it('T72 review wrong operator, admin and driver cannot recover an unknown stop', async () => {
    const sid = await observedStart();
    const op = await operator();
    stopResponse = 'silence';
    const initial = await service.stop(driver, 'stop', sid);
    await recoveryEvidence();
    for (const actor of [driver, other, admin])
      await expect(
        service.recoverStop(actor, sid, Number(initial.command_id), 'forged'),
      ).rejects.toThrow('forbidden');
    await q("INSERT INTO operators(tax_code,legal_name) VALUES('OTHER','Other')");
    await q(
      "UPDATE operator_staff SET operator_id=(SELECT id FROM operators WHERE tax_code='OTHER') WHERE user_id=$1",
      [op],
    );
    await expect(
      service.recoverStop(op, sid, Number(initial.command_id), 'wrong site'),
    ).rejects.toThrow('forbidden');
    expect(stopCount).toBe(1);
    expect(
      await q("SELECT 1 FROM driver_stop_attempts WHERE kind='operator_recovery'"),
    ).toHaveLength(0);
  });
  it.each(['replayed', 'old_epoch', 'stale', 'future'] as const)(
    'T72 review recovery refuses %s telemetry',
    async (invalid) => {
      const sid = await observedStart();
      const op = await operator();
      stopResponse = 'silence';
      const initial = await service.stop(driver, 'stop', sid);
      await recoveryEvidence();
      const mutation = {
        replayed: 'replayed=true',
        old_epoch: 'epoch=0',
        stale: "received_at=now()-interval '2 hours'",
        future: "cp_timestamp=now()+interval '1 hour'",
      }[invalid];
      await q(`UPDATE meter_values SET ${mutation}`);
      await expect(
        service.recoverStop(op, sid, Number(initial.command_id), 'invalid evidence'),
      ).rejects.toThrow('recovery_evidence_incomplete');
      expect(stopCount).toBe(1);
    },
  );
  it('StartTransaction before RemoteStart reply binds once and survives a replay', async () => {
    // This case waits for the nested OCPP call and database commit before the RPC reply.
    // The 150 ms timeout belongs to tests that deliberately simulate a silent station.
    service = new DriverChargingService(db, registry, settlement, {
      ...policy,
      commandTimeoutMs: 5000,
    });
    startBeforeReply = true;
    const started = await service.start(driver, 'early', input);
    expect(started).toMatchObject({ outcome: 'active', effectConfirmed: true });
    expect(started.sessionId).not.toBeNull();
    expect(
      (
        (await client.call('StartTransaction', {
          connectorId: 1,
          idTag: tag,
          meterStart: 1000,
          timestamp: startTimestamp,
        })) as { transactionId: number }
      ).transactionId,
    ).toBe(transaction);
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(1);
    expect(
      await q("SELECT 1 FROM reconciliation_records WHERE record_type='unknown_id_tag'"),
    ).toHaveLength(0);
  });

  it.each([
    { change: 'meter', cardKind: null },
    { change: 'time', cardKind: 'online' },
    // T110: thẻ wallet bỏ ở migration 0016; ca 'both' giữ bằng thẻ online.
    { change: 'both', cardKind: 'online' },
    { change: 'both', cardKind: 'free_vend' },
  ])(
    'preserves a separate unattributed start after $change changes with RFID $cardKind',
    async ({ change, cardKind }) => {
      const originalId = await observedStart();
      const originalTransaction = transaction;
      const originalTimestamp = startTimestamp;
      const originalTag = tag;
      meterStop = 5000;
      await meter('5000');
      await service.stop(driver, 'finish-original', originalId);
      await until(async () => (await q('SELECT 1 FROM charging_statements')).length === 1);
      const originalIntent = (await q('SELECT * FROM driver_charge_intents'))[0]!;
      expect(originalIntent.state).toBe('settled');
      if (cardKind) {
        await q('INSERT INTO rfid_cards(card_identifier,card_kind,driver_id) VALUES($1,$2,$3)', [
          originalTag,
          cardKind,
          other,
        ]);
      }

      const unexpectedStart = {
        connectorId: 1,
        idTag: originalTag,
        meterStart: change === 'time' ? 1000 : 6000,
        timestamp: change === 'meter' ? originalTimestamp : new Date().toISOString(),
      };
      const unexpected = (await client.call('StartTransaction', unexpectedStart)) as {
        transactionId: number;
        idTagInfo: { status: string };
      };
      expect(unexpected.idTagInfo.status).toBe('Accepted');
      expect(unexpected.transactionId).not.toBe(originalTransaction);
      const separate = (
        await q('SELECT * FROM sessions WHERE transaction_no=$1', [unexpected.transactionId])
      )[0]!;
      expect(separate).toMatchObject({
        origin: 'app_qr',
        payment_mode: 'unattributed',
        driver_id: null,
        vehicle_id: null,
        rfid_card_id: null,
        status: 'active',
      });
      const evidence = await q(
        "SELECT * FROM reconciliation_records WHERE session_id=$1 AND record_type='conflict'",
        [separate.id],
      );
      expect(evidence).toHaveLength(1);
      expect(evidence[0]!.resolution).toContain(
        `app_intent_reused: intent_id=${originalIntent.id} bound_session_id=${originalId}`,
      );

      // WP3/T31: replay identity stays the natural key, regardless of the app tag's current classification.
      for (const [request, expectedTransaction] of [
        [
          { ...unexpectedStart, meterStart: 1000, timestamp: originalTimestamp },
          originalTransaction,
        ],
        [unexpectedStart, unexpected.transactionId],
      ] as const) {
        expect(
          ((await client.call('StartTransaction', request)) as { transactionId: number })
            .transactionId,
        ).toBe(expectedTransaction);
      }
      expect(await q('SELECT 1 FROM sessions')).toHaveLength(2);
      expect((await q('SELECT * FROM driver_charge_intents'))[0]).toEqual(originalIntent);

      transaction = unexpected.transactionId;
      meterStop = unexpectedStart.meterStart + 1000;
      await meter(String(meterStop));
      await sendStop();
      expect((await q('SELECT status FROM sessions WHERE id=$1', [separate.id]))[0]!.status).toBe(
        'reconciled',
      );
      expect(await settlement.settle(Number(separate.id))).toBe('ineligible');
      expect(await q('SELECT 1 FROM charging_statements')).toHaveLength(1);
      expect(
        await q("SELECT 1 FROM credit_transactions WHERE transaction_type='session_debit'"),
      ).toHaveLength(1);
      expect(
        await q("SELECT 1 FROM loyalty_transactions WHERE transaction_type='earn'"),
      ).toHaveLength(1);
      expect(
        (await q('SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1', [driver]))[0]!
          .balance_vnd,
      ).toBe('180000');
      expect(
        (await q('SELECT balance_vnd FROM credit_accounts WHERE driver_id=$1', [other]))[0]!
          .balance_vnd,
      ).toBe('200000');
      expect(
        (await q('SELECT points_balance FROM loyalty_accounts WHERE driver_id=$1', [driver]))[0]!
          .points_balance,
      ).toBe('20');
      expect(await q('SELECT 1 FROM loyalty_accounts WHERE driver_id=$1', [other])).toHaveLength(0);
      expect(
        await q('SELECT 1 FROM charging_statements WHERE session_id=$1', [separate.id]),
      ).toHaveLength(0);
    },
  );
  async function managementBooking(ageSeconds = 0) {
    return (
      await q(
        `INSERT INTO reservations(driver_id,connector_id,vehicle_id,hold_mode,created_at,expires_at)
      VALUES($1,$2,$3,'reserve_now',now()-$4*interval '1 second',now()+interval '4 minutes') RETURNING *`,
        [driver, connector, vehicle, ageSeconds],
      )
    )[0];
  }
  async function managementHttp() {
    const { createServer } = await import('node:http');
    const { SignJWT } = await import('jose');
    const { createOperatorApiListener } = await import('../src/operator-api/operator-api.http.js');
    const DEFAULT_THRESHOLDS = { staleAfterMs: 600000, offlineAfterMs: 900000 };
    const secret = randomBytes(32),
      issuer = 'booking-test',
      audience = 'booking-test';
    const userId = await operator();
    const assignment = (
      await q(
        `WITH staff AS (
           UPDATE operator_staff SET site_id=(SELECT id FROM sites LIMIT 1)
           WHERE user_id=$1 RETURNING user_id,operator_id,site_id
         ), assigned AS (
           UPDATE sites SET operator_user_id=staff.user_id,updated_at=now()
           FROM staff WHERE sites.id=staff.site_id
         ) SELECT operator_id::text,site_id::text FROM staff`,
        [userId],
      )
    )[0];
    const op = {
      userId: String(userId),
      operatorId: assignment.operator_id,
      siteId: assignment.site_id,
    };
    const tokens = async (id: number, role: string, operatorId?: string) =>
      // ADR-0035: dashboard tokens carry `ver` = users.token_version (0 for these accounts).
      new SignJWT({ role, ver: 0, ...(operatorId ? { operator_id: operatorId } : {}) })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(String(id))
        .setIssuedAt()
        .setExpirationTime('10m')
        .setIssuer(issuer)
        .setAudience(audience)
        .sign(secret);
    const http = createServer(
      createOperatorApiListener(db, { secret, issuer, audience }, undefined, undefined, undefined, {
        registry,
        thresholds: DEFAULT_THRESHOLDS,
      }),
    );
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + (http.address() as { port: number }).port + '/api/';
    return {
      op,
      adminToken: await tokens(admin, 'admin'),
      opToken: await tokens(Number(op.userId), 'operator_staff', op.operatorId),
      get: (path: string, token?: string, init: RequestInit = {}) =>
        fetch(base + path, {
          ...init,
          headers: {
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
            'Content-Type': 'application/json',
            ...init.headers,
          },
        }),
      close: () => new Promise<void>((resolve) => http.close(() => resolve())),
    };
  }
  it('booking management HTTP authentication, exact scope, strict filters and note isolation', async () => {
    const booking = await managementBooking();
    const h = await managementHttp();
    const path = 'operator/v1/reservations/' + booking.reservation_no;
    try {
      expect((await h.get(path + '?invalid=1')).status).toBe(401);
      expect((await h.get(path, h.adminToken)).status).toBe(403);
      expect((await h.get('admin/v1/reservations/2147483648', h.adminToken)).status).toBe(400);
      for (const query of [
        'status=active&status=active',
        'date_from=2026-02-30',
        'page_size=101',
        'driver_id=abc',
      ])
        expect((await h.get('operator/v1/reservations?' + query, h.opToken)).status).toBe(400);
      expect((await h.get(path, h.opToken)).status).toBe(200);
      const snapshot = async () => ({
        booking: await q(
          'SELECT status,updated_at,expires_at,status_occurred_at FROM reservations WHERE id=$1',
          [booking.id],
        ),
        accounts: await q('SELECT * FROM credit_accounts ORDER BY id'),
        fees: await q('SELECT * FROM credit_transactions ORDER BY id'),
      });
      const before = await snapshot();
      const patch = {
        method: 'PATCH',
        body: JSON.stringify({ operational_note: 'staff-private-note', note_version: 0 }),
      };
      expect((await h.get(path, h.opToken, patch)).status).toBe(200);
      expect((await h.get(path, h.opToken, patch)).status).toBe(409);
      expect(await snapshot()).toEqual(before);
      expect(
        await q('SELECT actor_id,note FROM reservation_actions WHERE reservation_id=$1', [
          booking.id,
        ]),
      ).toEqual([{ actor_id: h.op.userId, note: 'staff-private-note' }]);
      expect(
        (
          await h.get(path, h.opToken, {
            method: 'PATCH',
            body: JSON.stringify({
              operational_note: 'forbidden',
              note_version: 1,
              status: 'voided',
            }),
          })
        ).status,
      ).toBe(400);
      expect(await snapshot()).toEqual(before);
      const detail = await service.reservations.read(
        String(driver),
        String(booking.reservation_no),
        null,
      );
      expect(detail.vehicle).toMatchObject({ id: String(vehicle) });
      expect(detail.sessions).toEqual([]);
      expect(detail.fee_transactions).toEqual([]);
      const serialized = JSON.stringify(detail);
      for (const value of [
        'staff-private-note',
        'operational_note',
        'management_actions',
        'id_tag',
        'password',
        'latitude',
        'longitude',
        'pin',
      ])
        expect(serialized).not.toContain(value);
      const cleared = await h.get(path, h.opToken, {
        method: 'PATCH',
        body: JSON.stringify({ operational_note: '   ', note_version: 1 }),
      });
      expect(cleared.status).toBe(200);
      expect(await cleared.json()).toMatchObject({ operational_note: null, note_version: 2 });
      expect(await snapshot()).toEqual(before);
      expect(
        await q('SELECT note FROM reservation_actions WHERE reservation_id=$1 ORDER BY id', [
          booking.id,
        ]),
      ).toEqual([{ note: 'staff-private-note' }, { note: null }]);
      await q("UPDATE users SET account_status='suspended' WHERE id=$1", [h.op.userId]);
      expect((await h.get(path, h.opToken)).status).toBe(403);
      await q("UPDATE users SET account_status='active' WHERE id=$1", [h.op.userId]);
      const foreign = (
        await q(
          "INSERT INTO sites(site_code,site_name,operator_id) SELECT 'OTHER','Other',operator_id FROM sites LIMIT 1 RETURNING id",
        )
      )[0];
      await q(
        `WITH staff AS (UPDATE operator_staff SET site_id=$1 WHERE user_id=$2 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
        [foreign.id, h.op.userId],
      );
      expect((await h.get(path, h.opToken)).status).toBe(404);
      expect((await h.get(path, h.adminToken)).status).toBe(403);
      expect(
        (await h.get('admin/v1/reservations/' + booking.reservation_no, h.adminToken)).status,
      ).toBe(200);
    } finally {
      await h.close();
    }
  });
  it('booking management ICT date filters cross UTC 17:00 and legacy detail stays honest', async () => {
    const b = await managementBooking();
    const h = await managementHttp();
    try {
      await q(
        "UPDATE reservations SET created_at='2026-11-01T16:59:59Z',expires_at='2026-11-01T17:20:00Z',vehicle_id=NULL,history_complete=false WHERE id=$1",
        [b.id],
      );
      const list = async () =>
        (await (
          await h.get('admin/v1/reservations?date_from=2026-11-02&date_to=2026-11-02', h.adminToken)
        ).json()) as { total: number };
      expect((await list()).total).toBe(0);
      await q("UPDATE reservations SET created_at='2026-11-01T17:00:00Z' WHERE id=$1", [b.id]);
      expect((await list()).total).toBe(1);
      expect(
        await service.reservations.read(String(driver), String(b.reservation_no), null),
      ).toMatchObject({ vehicle: null, history_complete: false });
    } finally {
      await h.close();
    }
  });
  async function operatorCancel(
    h: Awaited<ReturnType<typeof managementHttp>>,
    number: number,
    key = 'operator-cancel',
    reason = 'Charger maintenance',
  ) {
    return h.get('operator/v1/reservations/' + number + '/cancel', h.opToken, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ reason }),
    });
  }
  function correlatedCancel() {
    let calls = 0;
    client.handle('DataTransfer', async ({ params }) => {
      calls++;
      const data = JSON.parse(params!.data);
      return {
        status: 'Accepted',
        data: JSON.stringify({ ...data, outcome: 'cancelled', at: Date.now() }),
      };
    });
    return () => calls;
  }
  it.each([30, 120])(
    'booking management operator cancellation at %s seconds is free, durable and idempotent; admin stays 405',
    async (age) => {
      const b = await managementBooking(age),
        h = await managementHttp(),
        calls = correlatedCancel();
      try {
        const path = 'admin/v1/reservations/' + b.reservation_no + '/cancel';
        expect((await h.get(path, h.adminToken, { method: 'POST', body: '{}' })).status).toBe(405);
        const response = await operatorCancel(h, b.reservation_no);
        expect(response.status).toBe(202);
        const first = (await response.json()) as { outcome: string; action: { id: string } };
        expect(first).toMatchObject({
          outcome: 'cancelled',
          action: { cause: 'operator', reason: 'Charger maintenance', result: 'cancelled' },
        });
        expect(await (await operatorCancel(h, b.reservation_no)).json()).toEqual(first);
        expect(calls()).toBe(1);
        expect(
          (await operatorCancel(h, b.reservation_no, 'operator-cancel', 'different')).status,
        ).toBe(409);
        expect((await operatorCancel(h, b.reservation_no, 'another-key', 'different')).status).toBe(
          409,
        );
        expect((await operatorCancel(h, b.reservation_no, 'another-key')).status).toBe(409);
        const detail = await service.reservations.read(
          String(driver),
          String(b.reservation_no),
          null,
        );
        expect(detail).toMatchObject({
          status: 'voided',
          held_vnd: 0,
          fee_vnd: '0',
          cancellation: { cause: 'operator', result: 'cancelled' },
        });
        expect(JSON.stringify(detail)).not.toContain(h.op.userId + '"actor_id');
        expect(detail.timeline).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              event: 'cancellation_requested',
              cancellation: expect.objectContaining({
                cause: 'operator',
                message_code: 'operator_cancellation_cancelled',
              }),
            }),
          ]),
        );
        expect(
          await q('SELECT * FROM credit_transactions WHERE reservation_id=$1', [b.id]),
        ).toEqual([]);
        expect(await q('SELECT * FROM reservation_actions')).toEqual([]);
        const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
        const event = JSON.stringify({
          gun: 1,
          number: b.reservation_no,
          outcome: 'cancelled',
          cancelActionId: first.action.id,
          at: Date.now(),
        });
        await service.reservations.receipt(cp, event);
        await service.reservations.receipt(cp, event);
        expect(
          (await service.reservations.read(String(driver), String(b.reservation_no), null)).fee_vnd,
        ).toBe('0');
      } finally {
        await h.close();
      }
    },
  );
  it('booking management operator cancel guard precedes body/key validation and respects current site', async () => {
    const b = await managementBooking(),
      h = await managementHttp(),
      calls = correlatedCancel();
    const path = 'operator/v1/reservations/' + b.reservation_no + '/cancel';
    try {
      expect((await h.get(path, undefined, { method: 'POST', body: 'bad' })).status).toBe(401);
      expect((await h.get(path, h.adminToken, { method: 'POST', body: 'bad' })).status).toBe(403);
      for (const body of [
        '{}',
        '{"reason":" "}',
        '{"reason":1}',
        '{"reason":"x","status":"voided"}',
        'bad',
      ])
        expect(
          (
            await h.get(path, h.opToken, {
              method: 'POST',
              headers: { 'Idempotency-Key': 'valid' },
              body,
            })
          ).status,
        ).toBe(400);
      for (const key of [undefined, 'bad key', 'x'.repeat(129)])
        expect(
          (
            await h.get(path, h.opToken, {
              method: 'POST',
              headers: key ? { 'Idempotency-Key': key } : {},
              body: '{"reason":"x"}',
            })
          ).status,
        ).toBe(400);
      expect((await operatorCancel(h, 2147483648)).status).toBe(400);
      expect((await operatorCancel(h, 2147483647)).status).toBe(404);
      const site = (
        await q(
          "INSERT INTO sites(site_code,site_name,operator_id) SELECT 'CANCEL-OTHER','Other',operator_id FROM sites LIMIT 1 RETURNING id",
        )
      )[0];
      await q(
        `WITH staff AS (UPDATE operator_staff SET site_id=$1 WHERE user_id=$2 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
        [site.id, h.op.userId],
      );
      expect(
        (await h.get(path + '?bad=1', h.opToken, { method: 'POST', body: 'bad' })).status,
      ).toBe(404);
      expect(calls()).toBe(0);
    } finally {
      await h.close();
    }
  });
  it.each(['bare', 'malformed', 'wrong-id', 'timeout'])(
    'booking management operator %s response stays unknown; delayed generic driver receipt cannot claim operator origin',
    async (mode) => {
      const b = await managementBooking(120),
        h = await managementHttp();
      let calls = 0;
      client.handle('DataTransfer', async ({ params }) => {
        calls++;
        const data = JSON.parse(params!.data);
        if (mode === 'timeout') throw new Error('transport uncertain');
        if (mode === 'malformed') return { status: 'Accepted', data: 'bad' };
        if (mode === 'wrong-id')
          return {
            status: 'Accepted',
            data: JSON.stringify({
              ...data,
              actionId: 'wrong',
              outcome: 'cancelled',
              at: Date.now(),
            }),
          };
        return { status: 'Accepted' };
      });
      try {
        const result = (await (await operatorCancel(h, b.reservation_no)).json()) as {
          outcome: string;
          action: { id: string };
        };
        expect(result.outcome).toBe('unknown');
        expect((await operatorCancel(h, b.reservation_no, 'second')).status).toBe(409);
        expect(await (await operatorCancel(h, b.reservation_no)).json()).toEqual(result);
        expect(calls).toBe(1);
        await expect(
          service.reservations.cancel(String(driver), String(b.reservation_no)),
        ).rejects.toMatchObject({ status: 409 });
        const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
        expect(
          await service.reservations.receipt(
            cp,
            JSON.stringify({
              gun: 1,
              number: b.reservation_no,
              outcome: 'cancelled',
              at: Date.now(),
            }),
          ),
        ).toBe(false);
        expect(
          (await service.reservations.read(String(driver), String(b.reservation_no), null))
            .held_vnd,
        ).toBe(20000);
        await q(
          "UPDATE reservations SET created_at=now()-interval '16 minutes',expires_at=now()-interval '1 minute' WHERE id=$1",
          [b.id],
        );
        expect(await service.reservations.sweepExpired()).toBe(1);
        expect(await service.reservations.sweepExpired()).toBe(0);
        expect(
          await service.reservations.read(String(driver), String(b.reservation_no), null),
        ).toMatchObject({
          status: 'voided',
          fee_vnd: '0',
          expiry_reason: 'operator_cancel_unconfirmed_expiry',
          cancellation: { result: 'expired_unconfirmed' },
        });
        expect(calls).toBe(1);
      } finally {
        await h.close();
      }
    },
  );
  it.each(['Rejected', 'UnknownVendorId', 'UnknownMessageId', 'offline'])(
    'booking management operator %s can retry only with a new key; rejection never waives normal no-show',
    async (mode) => {
      const b = await managementBooking(120),
        h = await managementHttp();
      let calls = 0;
      client.handle('DataTransfer', async () => {
        calls++;
        return { status: mode };
      });
      try {
        if (mode === 'offline') {
          await client.close({ force: true });
          await until(async () => !registry.get('T31-CP'));
        }
        const result = (await (await operatorCancel(h, b.reservation_no)).json()) as {
          outcome: string;
          action: { id: string };
        };
        expect(result.outcome).toBe(mode === 'offline' ? 'offline' : 'rejected');
        expect(await (await operatorCancel(h, b.reservation_no)).json()).toEqual(result);
        expect(calls).toBe(mode === 'offline' ? 0 : 1);
        expect((await operatorCancel(h, b.reservation_no, 'retry')).status).toBe(202);
        expect(calls).toBe(mode === 'offline' ? 0 : 2);
        await q(
          "UPDATE reservations SET created_at=now()-interval '16 minutes',expires_at=now()-interval '1 minute' WHERE id=$1",
          [b.id],
        );
        expect(await service.reservations.sweepExpired()).toBe(0);
        const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
        await service.reservations.receipt(
          cp,
          JSON.stringify({ gun: 1, number: b.reservation_no, outcome: 'absent', at: Date.now() }),
        );
        expect(
          (await service.reservations.read(String(driver), String(b.reservation_no), null)).fee_vnd,
        ).toBe('20000');
        expect((await operatorCancel(h, b.reservation_no, 'terminal')).status).toBe(409);
      } finally {
        await h.close();
      }
    },
  );
  it.each([30, 120])(
    'booking management driver cancellation at %s seconds preserves fees with a slow charge point clock',
    async (age) => {
      const b = await managementBooking(age),
        h = await managementHttp(),
        calls = correlatedCancel();
      let driverCalls = 0;
      client.handle('CancelReservation', async () => {
        driverCalls++;
        return { status: 'Accepted' };
      });
      try {
        expect(
          await service.reservations.cancel(String(driver), String(b.reservation_no)),
        ).toMatchObject({ outcome: 'cancel_accepted' });
        await service.reservations.cancel(String(driver), String(b.reservation_no));
        expect(driverCalls).toBe(1);
        expect((await operatorCancel(h, b.reservation_no)).status).toBe(409);
        expect(calls()).toBe(0);
        const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
        const [{ requested_at }] = await q(
          'SELECT requested_at FROM reservation_cancellations WHERE reservation_id=$1',
          [b.id],
        );
        const receipt = JSON.stringify({
          gun: 1,
          number: b.reservation_no,
          outcome: 'cancelled',
          at: requested_at.getTime() - 500,
        });
        expect(await service.reservations.receipt(cp, receipt)).toBe(true);
        await service.reservations.receipt(cp, receipt);
        await q("UPDATE reservations SET expires_at=now()-interval '1 second' WHERE id=$1", [b.id]);
        expect(await service.reservations.sweepExpired()).toBe(0);
        expect(
          (await service.reservations.read(String(driver), String(b.reservation_no), null)).fee_vnd,
        ).toBe(age === 30 ? '0' : '10000');
        expect((await operatorCancel(h, b.reservation_no)).status).toBe(409);
      } finally {
        await h.close();
      }
    },
  );
  it.each(['sweep', 'absent'])(
    'booking management confirmed driver cancellation without a receipt voids without a fee via %s',
    async (expiry) => {
      const b = await managementBooking(120);
      client.handle('CancelReservation', async () => ({ status: 'Accepted' }));
      expect(
        await service.reservations.cancel(String(driver), String(b.reservation_no)),
      ).toMatchObject({ outcome: 'cancel_accepted' });
      await q("UPDATE reservations SET expires_at=now()-interval '1 second' WHERE id=$1", [b.id]);
      if (expiry === 'sweep') {
        expect(await service.reservations.sweepExpired()).toBe(1);
      } else {
        const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
        expect(
          await service.reservations.receipt(
            cp,
            JSON.stringify({ gun: 1, number: b.reservation_no, outcome: 'absent', at: Date.now() }),
          ),
        ).toBe(true);
      }
      expect(await service.reservations.sweepExpired()).toBe(0);
      expect(
        await service.reservations.read(String(driver), String(b.reservation_no), null),
      ).toMatchObject({
        status: 'voided',
        expiry_reason: 'driver_cancel_receipt_missing',
        held_vnd: 0,
        fee_vnd: '0',
      });
    },
  );
  it('booking management correlated receipt before RPC response wins; later RPC and duplicate evidence cannot regress arrival', async () => {
    const b = await managementBooking(120),
      h = await managementHttp();
    const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
    client.handle('DataTransfer', async ({ params }) => {
      const data = JSON.parse(params!.data);
      await service.reservations.receipt(
        cp,
        JSON.stringify({ gun: 1, number: b.reservation_no, outcome: 'arrived', at: Date.now() }),
      );
      return {
        status: 'Accepted',
        data: JSON.stringify({ ...data, outcome: 'cancelled', at: Date.now() }),
      };
    });
    try {
      const reply = (await (await operatorCancel(h, b.reservation_no)).json()) as {
        outcome: string;
        action: { id: string };
      };
      expect(reply.outcome).toBe('superseded');
      expect(
        await service.reservations.read(String(driver), String(b.reservation_no), null),
      ).toMatchObject({ status: 'fulfilled', fee_vnd: '0' });
    } finally {
      await h.close();
    }
  });
  it('booking management operator matching receipt can settle unknown once; wrong gun/id and pre-request evidence cannot', async () => {
    const b = await managementBooking(120),
      h = await managementHttp();
    client.handle('DataTransfer', async () => ({ status: 'Accepted' }));
    try {
      const reply = (await (await operatorCancel(h, b.reservation_no)).json()) as {
        outcome: string;
        action: { id: string };
      };
      const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
      const event = {
        gun: 1,
        number: b.reservation_no,
        outcome: 'cancelled',
        cancelActionId: reply.action.id,
        at: Date.now(),
      };
      expect(await service.reservations.receipt(cp, JSON.stringify({ ...event, gun: 2 }))).toBe(
        false,
      );
      expect(
        await service.reservations.receipt(
          cp,
          JSON.stringify({ ...event, cancelActionId: 'wrong' }),
        ),
      ).toBe(false);
      expect(
        await service.reservations.receipt(
          cp,
          JSON.stringify({ ...event, at: b.created_at.getTime() }),
        ),
      ).toBe(false);
      expect(await service.reservations.receipt(cp, JSON.stringify(event))).toBe(true);
      expect(await service.reservations.receipt(cp, JSON.stringify(event))).toBe(true);
      expect(
        await service.reservations.read(String(driver), String(b.reservation_no), null),
      ).toMatchObject({ status: 'voided', fee_vnd: '0', cancellation: { result: 'cancelled' } });
    } finally {
      await h.close();
    }
  });
  it.each(['timeout', 'malformed', 'rejected', 'offline', 'early-arrival'])(
    'reservation ReserveNow %s delivery is durable and never releases an uncertain hold',
    async (mode) => {
      const { DriverReservations } = await import('../src/sessions/driver-reservations.js');
      const connection = registry.get('T31-CP')!;
      let calls = 0,
        gets = 0;
      client.handle('ReserveNow', async () => ({ status: 'Accepted' }));
      const bookings = new DriverReservations(
        db,
        {
          get: () => {
            gets++;
            if (mode === 'offline' && gets > 1) return undefined;
            return {
              ...connection,
              client: {
                ...connection.client,
                call: async (method: string, params: unknown) => {
                  calls++;
                  const persisted = (await q('SELECT delivery_state FROM reservations'))[0];
                  expect(persisted.delivery_state).toBe('pending_dispatch');
                  await connection.client.call(method, params);
                  if (mode === 'timeout') throw new Error('accepted device; response lost');
                  if (mode === 'malformed') return {};
                  if (mode === 'rejected') return { status: 'Rejected' };
                  if (mode === 'early-arrival') {
                    const number = (params as { reservationId: number }).reservationId;
                    await service.reservations.receipt(
                      connection.chargePointId,
                      JSON.stringify({ gun: 1, number, outcome: 'arrived', at: Date.now() }),
                    );
                    return { status: 'Rejected' };
                  }
                  return { status: 'Accepted' };
                },
              },
            };
          },
        } as unknown as ConnectionRegistry,
        policy.stationStaleAfterMs,
      );
      const site = String((await q('SELECT site_id FROM charge_points LIMIT 1'))[0].site_id);
      const create = () =>
        bookings.create(String(driver), String(connector), String(vehicle), site, 480);
      if (['rejected', 'offline'].includes(mode)) {
        await expect(create()).rejects.toMatchObject({ status: 409 });
        expect((await q('SELECT status FROM reservations'))[0].status).toBe('voided');
      } else {
        const result = await create();
        expect(result.held_vnd).toBe(mode === 'early-arrival' ? 0 : 20000);
        if (mode !== 'early-arrival') {
          expect(result.outcome).toBe('delivery_unknown');
          await expect(create()).rejects.toMatchObject({ status: 409 });
          expect(await service.reservations.sweepExpired()).toBe(0);
          const detail = await service.reservations.read(
            String(driver),
            String(result.reservation_no),
            null,
          );
          expect(detail).toMatchObject({
            status: 'active',
            delivery_state: 'unknown',
            held_vnd: 20000,
          });
          expect(JSON.stringify(detail)).not.toContain(result.pin);
          await q(
            "UPDATE reservations SET created_at=now()-interval '16 minutes',expires_at=now()-interval '1 minute' WHERE reservation_no=$1",
            [result.reservation_no],
          );
          expect(
            await new DriverReservations(db, registry, policy.stationStaleAfterMs).sweepExpired(),
          ).toBe(1);
          expect(
            await service.reservations.read(String(driver), String(result.reservation_no), null),
          ).toMatchObject({
            status: 'voided',
            fee_vnd: '0',
            expiry_reason: 'reserve_unconfirmed_expiry',
          });
        } else expect((await q('SELECT status FROM reservations'))[0].status).toBe('fulfilled');
      }
      expect(calls).toBe(mode === 'offline' ? 0 : 1);
    },
  );
  it('reservation pending dispatch crash expires without no-show fee and duplicate receipt cannot charge', async () => {
    const b = await managementBooking(120);
    await q(
      "UPDATE reservations SET delivery_state='pending_dispatch',created_at=now()-interval '16 minutes',expires_at=now()-interval '1 minute' WHERE id=$1",
      [b.id],
    );
    const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
    const receipt = JSON.stringify({
      gun: 1,
      number: b.reservation_no,
      outcome: 'absent',
      at: Date.now(),
    });
    await service.reservations.receipt(cp, receipt);
    await service.reservations.receipt(cp, receipt);
    expect(
      await service.reservations.read(String(driver), String(b.reservation_no), null),
    ).toMatchObject({
      status: 'voided',
      fee_vnd: '0',
      expiry_reason: 'reserve_unconfirmed_expiry',
    });
  });
  it.each(['Accepted', 'timeout'])(
    'reservation sweep during delayed ReserveNow %s returns actual terminal outcome',
    async (reply) => {
      const { DriverReservations } = await import('../src/sessions/driver-reservations.js');
      const connection = registry.get('T31-CP')!;
      const bookings = new DriverReservations(
        db,
        {
          get: () => ({
            ...connection,
            client: {
              ...connection.client,
              call: async () => {
                await q(
                  "UPDATE reservations SET created_at=now()-interval '16 minutes',expires_at=now()-interval '1 minute'",
                );
                expect(await service.reservations.sweepExpired()).toBe(1);
                if (reply === 'timeout') throw new Error('lost response');
                return { status: 'Accepted' };
              },
            },
          }),
        } as unknown as ConnectionRegistry,
        policy.stationStaleAfterMs,
      );
      const site = String((await q('SELECT site_id FROM charge_points LIMIT 1'))[0].site_id);
      const result = await bookings.create(
        String(driver),
        String(connector),
        String(vehicle),
        site,
        480,
      );
      expect(result).toMatchObject({ status: 'voided', outcome: 'voided', held_vnd: 0 });
      expect(
        (await service.reservations.read(String(driver), String(result.reservation_no), null))
          .status,
      ).toBe('voided');
    },
  );
  it('booking management driver detail list events and cancel response never leak freeform staff reason or actor', async () => {
    const b = await managementBooking(120),
      h = await managementHttp();
    const reason = 'Private staff contact STAFF-SECRET-PII';
    correlatedCancel();
    try {
      expect((await operatorCancel(h, b.reservation_no, 'privacy', reason)).status).toBe(202);
      const detail = await service.reservations.read(
        String(driver),
        String(b.reservation_no),
        null,
      );
      const list = await service.reservations.list(String(driver), new URLSearchParams());
      const events = await service.reservations.collection(
        String(driver),
        String(b.reservation_no),
        'events',
        new URLSearchParams(),
      );
      for (const projection of [detail, list, events]) {
        expect(JSON.stringify(projection)).not.toContain(reason);
        expect(JSON.stringify(projection)).not.toContain('actor_id');
        expect(JSON.stringify(projection)).not.toContain('"reason"');
      }
      expect(detail.cancellation).toMatchObject({
        cause: 'operator',
        result: 'cancelled',
        message_code: 'operator_cancellation_cancelled',
      });
      const staff = await (
        await h.get('operator/v1/reservations/' + b.reservation_no, h.opToken)
      ).json();
      expect(staff).toMatchObject({ cancellation: { reason } });
    } finally {
      await h.close();
    }
  });
  it('booking management mutation rechecks current operator assignment and locked account inside transaction', async () => {
    const { requestCancellation } = await import('../src/sessions/reservation-cancellation.js');
    const b = await managementBooking(),
      h = await managementHttp(),
      calls = correlatedCancel();
    const input = {
      cause: 'operator' as const,
      actor: h.op.userId,
      number: String(b.reservation_no),
      reason: 'maintenance',
      key: 'current',
      operatorId: h.op.operatorId,
      siteId: h.op.siteId,
    };
    try {
      await q("UPDATE users SET account_status='suspended' WHERE id=$1", [h.op.userId]);
      await expect(requestCancellation(db, registry, input)).rejects.toMatchObject({ status: 403 });
      await q("UPDATE users SET account_status='active' WHERE id=$1", [h.op.userId]);
      // Revoking the direct assignment invalidates the in-flight principal, even if the
      // preference and the existing token still name this site.
      await q('UPDATE sites SET operator_user_id=NULL,updated_at=now() WHERE id=$1', [h.op.siteId]);
      await expect(requestCancellation(db, registry, input)).rejects.toMatchObject({ status: 404 });
      expect(await q('SELECT * FROM reservation_cancellations')).toEqual([]);
      expect(calls()).toBe(0);
    } finally {
      await h.close();
    }
  });
  it('booking management concurrent driver request persists intent before RPC and operator loses without an extra dispatch', async () => {
    const b = await managementBooking(120),
      h = await managementHttp(),
      calls = correlatedCancel();
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      entered = resolve;
    });
    client.handle('CancelReservation', async () => {
      entered();
      await gate;
      return { status: 'Accepted' };
    });
    try {
      const driverRequest = service.reservations.cancel(String(driver), String(b.reservation_no));
      await pending;
      expect((await operatorCancel(h, b.reservation_no)).status).toBe(409);
      expect(calls()).toBe(0);
      release();
      await driverRequest;
      expect(await q('SELECT cause FROM reservation_cancellations')).toEqual([{ cause: 'driver' }]);
    } finally {
      release();
      await h.close();
    }
  });
  it('reservation restart recovery processes at most 100 pending rows per tick without RPC', async () => {
    await q(
      "INSERT INTO users(email,full_name,role) SELECT 'sweep-'||i||'@test.local','Sweep','driver' FROM generate_series(1,101) i",
    );
    await q(
      "INSERT INTO drivers(user_id,consent_version,consent_given_at) SELECT id,'test',now() FROM users WHERE email LIKE 'sweep-%'",
    );
    await q(
      "INSERT INTO credit_accounts(driver_id,balance_vnd) SELECT id,20000 FROM users WHERE email LIKE 'sweep-%'",
    );
    await q(
      "INSERT INTO charge_points(serial_number,display_code,site_id) SELECT 'SWEEP-'||i,'SWEEP-'||i,st.id FROM sites st CROSS JOIN generate_series(1,101) i",
    );
    await q(
      "INSERT INTO connectors(charge_point_id,connector_no) SELECT id,1 FROM charge_points WHERE serial_number LIKE 'SWEEP-%'",
    );
    await q(`INSERT INTO reservations(driver_id,connector_id,hold_mode,created_at,expires_at,delivery_state)
      SELECT u.id,x.id,'reserve_now',now()-interval '16 minutes',now()-interval '1 minute','pending_dispatch'
      FROM (SELECT id,row_number() OVER(ORDER BY id) n FROM users WHERE email LIKE 'sweep-%') u
      JOIN (SELECT x.id,row_number() OVER(ORDER BY x.id) n FROM connectors x JOIN charge_points cp ON cp.id=x.charge_point_id WHERE cp.serial_number LIKE 'SWEEP-%') x USING(n)`);
    expect(await service.reservations.sweepExpired()).toBe(100);
    expect((await q("SELECT count(*) AS n FROM reservations WHERE status='active'"))[0].n).toBe(
      '1',
    );
    expect(await service.reservations.sweepExpired()).toBe(1);
    expect(await service.reservations.sweepExpired()).toBe(0);
    expect(
      await q("SELECT * FROM credit_transactions WHERE transaction_type='reservation_fee'"),
    ).toEqual([]);
  });
  it('reservation HTTP uncertain create is 202 with lookup and one-time PIN; retry cannot duplicate', async () => {
    const { createDriverListener } = await import('../src/driver/driver.http.js');
    const { createServer } = await import('node:http');
    const { RoadDiscovery } = await import('../src/driver/road-discovery.js');
    const { VietmapAdapter } = await import('../src/driver/vietmap.js');
    const road = new RoadDiscovery(db, new VietmapAdapter());
    road.route = async () => ({
      site_id: '1',
      distance_m: 100,
      duration_s: 480,
      geometry: { type: 'LineString', coordinates: [] },
      traffic_quality: 'unknown',
      computed_at: new Date().toISOString(),
      cached: false,
      quality: 'provider_estimate',
    });
    const http = createServer(createDriverListener(db, service, { devAuth: true }, road));
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const base =
      'http://127.0.0.1:' +
      (http.address() as { port: number }).port +
      '/api/driver/v1/reservations';
    const headers = { 'X-Driver-Id': String(driver), 'Content-Type': 'application/json' };
    let calls = 0;
    client.handle('ReserveNow', async () => {
      calls++;
      throw new Error('delivered; reply unavailable');
    });
    try {
      const body = JSON.stringify({
        connector_id: String(connector),
        vehicle_id: String(vehicle),
        latitude: 10.77,
        longitude: 106.7,
        location_consent: true,
      });
      const response = await fetch(base, { method: 'POST', headers, body });
      expect(response.status).toBe(202);
      const result = (await response.json()) as { reservation_no: number; pin: string };
      expect(result).toMatchObject({
        outcome: 'delivery_unknown',
        delivery_state: 'unknown',
        held_vnd: 20000,
        reservation_no: expect.any(Number),
        expires_at: expect.any(String),
      });
      expect(result.pin).toMatch(/^\d{6}$/);
      expect((await fetch(base, { method: 'POST', headers, body })).status).toBe(409);
      expect(calls).toBe(1);
      const detail = await (await fetch(base + '/' + result.reservation_no, { headers })).json();
      expect(detail).toMatchObject({ status: 'active', held_vnd: 20000 });
      for (const content of [
        detail,
        await q('SELECT to_jsonb(r) AS row FROM reservations r'),
        await q('SELECT raw FROM ocpp_message_log'),
      ])
        expect(JSON.stringify(content)).not.toContain('"' + result.pin + '"');
    } finally {
      await new Promise<void>((resolve) => http.close(() => resolve()));
    }
  });
  it('booking management simulator confirms correlated operator cancellation over real OCPP without a fee', async () => {
    const simModule = '../../../simulator/d1-hmi/station.mjs';
    const { createStation } = await import(simModule);
    await client.close({ force: true });
    await until(async () => !registry.get('T31-CP'));
    const station = createStation({
      cpId: 'T31-CP',
      authPassword: chargePointPassword,
      csmsUrl: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
      retryMs: 100,
    });
    const h = await managementHttp();
    try {
      await station.start();
      await simulatorSettled();
      const site = String((await q('SELECT site_id FROM charge_points LIMIT 1'))[0].site_id);
      const booking = await service.reservations.create(
        String(driver),
        String(connector),
        String(vehicle),
        site,
        480,
      );
      await q('UPDATE operator_staff SET site_id=NULL WHERE user_id=$1', [h.op.userId]);
      const response = await operatorCancel(h, booking.reservation_no);
      expect(response.status).toBe(202);
      expect(await response.json()).toMatchObject({
        outcome: 'cancelled',
        action: { result: 'cancelled', cause: 'operator' },
      });
      expect(
        await service.reservations.read(String(driver), String(booking.reservation_no), null),
      ).toMatchObject({ status: 'voided', fee_vnd: '0', held_vnd: 0 });
    } finally {
      await h.close();
      await station.close();
    }
  }, 20000);
  it('booking management verified QR claim links once; duplicate and new physical sessions persist', async () => {
    const b = await managementBooking();
    const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
    await service.reservations.receipt(
      cp,
      JSON.stringify({ gun: 1, number: b.reservation_no, outcome: 'arrived', at: Date.now() }),
    );
    await observedStart('booking-qr');
    expect(await q('SELECT reservation_id FROM driver_charge_intents')).toEqual([
      { reservation_id: b.id },
    ]);
    expect(await q('SELECT reservation_id FROM sessions')).toEqual([{ reservation_id: b.id }]);
    const request = { connectorId: 1, idTag: tag, meterStart: 1000, timestamp: startTimestamp };
    const duplicate = (await client.call('StartTransaction', request)) as { transactionId: number };
    expect(duplicate.transactionId).toBe(transaction);
    await client.call('StartTransaction', {
      ...request,
      meterStart: 1001,
      timestamp: new Date(Date.now() + 1000).toISOString(),
    });
    expect(await q('SELECT reservation_id FROM sessions ORDER BY id')).toEqual([
      { reservation_id: b.id },
      { reservation_id: null },
    ]);
    expect(
      (await service.reservations.read(String(driver), String(b.reservation_no), null)).sessions,
    ).toHaveLength(1);
  });

  it('booking management delayed arrival receipt and staff note do not reopen an expired PIN window', async () => {
    const { updateReservationNote } = await import('../src/operator-api/reservations.js');
    const b = await managementBooking(300);
    const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
    expect(
      await service.reservations.receipt(
        cp,
        JSON.stringify({
          gun: 1,
          number: b.reservation_no,
          outcome: 'arrived',
          at: Date.now() - 240000,
        }),
      ),
    ).toBe(true);
    const before = (await q('SELECT updated_at FROM reservations WHERE id=$1', [b.id]))[0]
      .updated_at;
    await updateReservationNote(
      db,
      { userId: String(admin), role: 'admin' },
      String(b.reservation_no),
      { operational_note: 'checked', note_version: 0 },
    );
    expect(
      (await q('SELECT updated_at FROM reservations WHERE id=$1', [b.id]))[0].updated_at,
    ).toEqual(before);
    await observedStart('past-booking-window');
    expect(await q('SELECT reservation_id FROM driver_charge_intents')).toEqual([
      { reservation_id: null },
    ]);
    expect(await q('SELECT reservation_id FROM sessions')).toEqual([{ reservation_id: null }]);
    await q(
      "UPDATE reservations SET status='cancelled_free',updated_at=now()-interval '31 minutes' WHERE id=$1",
      [b.id],
    );
    const cancelled = (await q('SELECT updated_at FROM reservations WHERE id=$1', [b.id]))[0]
      .updated_at;
    await updateReservationNote(
      db,
      { userId: String(admin), role: 'admin' },
      String(b.reservation_no),
      { operational_note: 'reviewed', note_version: 1 },
    );
    expect(
      (await q('SELECT updated_at FROM reservations WHERE id=$1', [b.id]))[0].updated_at,
    ).toEqual(cancelled);
  });
  it('booking management wrong vehicle cannot inherit a fulfilled booking FK', async () => {
    const b = await managementBooking();
    await q(
      "UPDATE reservations SET status='fulfilled',status_occurred_at=now(),vehicle_id=NULL WHERE id=$1",
      [b.id],
    );
    await observedStart('legacy-no-vehicle-claim');
    expect(await q('SELECT reservation_id FROM driver_charge_intents')).toEqual([
      { reservation_id: null },
    ]);
    expect(await q('SELECT reservation_id FROM sessions')).toEqual([{ reservation_id: null }]);
  });
  async function bookingDriverHttp() {
    const { createDriverListener } = await import('../src/driver/driver.http.js');
    const { createServer } = await import('node:http');
    const http = createServer(createDriverListener(db, service, { devAuth: true }));
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const base =
      'http://127.0.0.1:' +
      (http.address() as { port: number }).port +
      '/api/driver/v1/reservations';
    return {
      get: (path: string, owner = driver) =>
        fetch(base + path, { headers: { 'X-Driver-Id': String(owner) } }),
      close: () => new Promise<void>((resolve) => http.close(() => resolve())),
    };
  }
  it('booking management driver and staff lists filter and page totals without breaking legacy items', async () => {
    for (let i = 0; i < 5; i++)
      await q(
        `INSERT INTO reservations(driver_id,connector_id,vehicle_id,hold_mode,status,created_at,expires_at)
      VALUES($1,$2,$3,'reserve_now',$4,to_timestamp($5),to_timestamp($5)+interval '10 minutes')`,
        [
          driver,
          connector,
          vehicle,
          i % 2 ? 'cancelled_late' : 'cancelled_free',
          Date.parse('2026-11-01T17:00:00Z') / 1000 + i,
        ],
      );
    await q(
      "INSERT INTO reservations(driver_id,connector_id,hold_mode,status,expires_at) VALUES($1,$2,'reserve_now','voided',now()+interval '10 minutes')",
      [other, connector],
    );
    const d = await bookingDriverHttp(),
      h = await managementHttp();
    try {
      const first = (await (await d.get('?page=1&page_size=2')).json()) as {
        items: { reservation_no: number; fee_vnd: string }[];
        total: number;
        page: number;
        page_size: number;
      };
      const second = (await (await d.get('?page=2&page_size=2')).json()) as typeof first;
      expect(first).toMatchObject({ total: 5, page: 1, page_size: 2 });
      expect(second).toMatchObject({ total: 5, page: 2, page_size: 2 });
      expect(first.items).toHaveLength(2);
      expect(second.items).toHaveLength(2);
      expect(
        new Set([...first.items, ...second.items].map((item) => item.reservation_no)).size,
      ).toBe(4);
      expect(first.items.every((item) => typeof item.fee_vnd === 'string')).toBe(true);
      const filtered = (await (
        await d.get(
          '?status=cancelled_free&vehicle_id=' +
            vehicle +
            '&date_from=2026-11-02&date_to=2026-11-02&page_size=2&page=2',
        )
      ).json()) as typeof first;
      expect(filtered).toMatchObject({ total: 3, page: 2, page_size: 2 });
      expect(filtered.items).toHaveLength(1);
      const staff = (await (
        await h.get(
          'admin/v1/reservations?driver_id=' + driver + '&status=cancelled_free&page_size=2&page=2',
          h.adminToken,
        )
      ).json()) as typeof first;
      expect(staff.total).toBe(3);
      expect(staff.items).toHaveLength(1);
      for (const query of [
        'page=0',
        'page_size=101',
        'page=1&page=2',
        'status=bogus',
        'date_from=2026-02-30',
        'date_from=0000-01-01',
        'vehicle_id=abc',
        'page=10000&page_size=100',
      ])
        expect((await d.get('?' + query)).status).toBe(400);
      expect(((await (await d.get('?page=100&page_size=2')).json()) as typeof first).items).toEqual(
        [],
      );
    } finally {
      await d.close();
      await h.close();
    }
  });
  it('booking management bounded detail previews and collection paging filter totals preserve privacy and scope', async () => {
    const { updateReservationNote } = await import('../src/operator-api/reservations.js');
    const b = await managementBooking();
    const h = await managementHttp(),
      d = await bookingDriverHttp();
    try {
      for (let i = 0; i < 12; i++)
        await updateReservationNote(
          db,
          { userId: String(admin), role: 'admin' },
          String(b.reservation_no),
          { operational_note: 'Private note ' + i, note_version: i },
        );
      await q("UPDATE reservations SET status='fulfilled' WHERE id=$1", [b.id]);
      await q(
        "INSERT INTO connectors(charge_point_id,connector_no,status) SELECT charge_point_id,2,'Available' FROM connectors WHERE connector_no=1",
      );
      const detail = (await (
        await h.get('admin/v1/reservations/' + b.reservation_no, h.adminToken)
      ).json()) as {
        timeline: unknown[];
        management_actions: unknown[];
        guns: unknown[];
        collection_pages: Record<string, { total: number }>;
      };
      expect(detail.timeline).toHaveLength(10);
      expect(detail.management_actions).toHaveLength(10);
      expect(detail.guns).toHaveLength(2);
      expect(detail.collection_pages.timeline?.total).toBe(14);
      expect(detail.collection_pages.management_actions?.total).toBe(12);
      expect(detail.collection_pages.guns?.total).toBe(2);
      const path = 'admin/v1/reservations/' + b.reservation_no;
      const page = (await (
        await h.get(path + '/actions?type=note&page=3&page_size=5', h.adminToken)
      ).json()) as { items: unknown[]; total: number; page: number };
      expect(page).toMatchObject({ total: 12, page: 3 });
      expect(page.items).toHaveLength(2);
      expect(page.items[0]).toMatchObject({
        actor_id: String(admin),
        note: 'Private note 1',
        recorded_at: expect.any(String),
      });
      for (const query of ['type=cancel', 'status=recorded', 'status=accepted'])
        expect((await h.get(path + '/actions?' + query, h.adminToken)).status).toBe(400);
      expect((await h.get(path + '/events?type=cancel_accepted', h.adminToken)).status).toBe(400);
      const events = (await (
        await h.get(path + '/events?type=note_updated&page=2&page_size=5', h.adminToken)
      ).json()) as typeof page;
      expect(events.total).toBe(12);
      expect(events.items).toHaveLength(5);
      const fulfilled = (await (
        await h.get(path + '/events?status=fulfilled', h.adminToken)
      ).json()) as typeof page;
      expect(fulfilled.total).toBe(1);
      const own = '/' + b.reservation_no;
      const visible = (await (await d.get(own)).json()) as typeof detail;
      expect(visible.timeline).toHaveLength(2);
      expect(visible.collection_pages.timeline?.total).toBe(2);
      expect(visible.management_actions).toBeUndefined();
      const driverEvents = (await (
        await d.get(own + '/events?page_size=1&page=2')
      ).json()) as typeof page;
      expect(driverEvents.total).toBe(2);
      expect(driverEvents.items).toHaveLength(1);
      const guns = (await (
        await d.get(own + '/connectors?status=Available&page=2&page_size=1')
      ).json()) as typeof page;
      expect(guns.total).toBe(2);
      expect(guns.items).toHaveLength(1);
      expect((await d.get(own + '/actions?page_size=0')).status).toBe(404);
      for (const collection of ['events', 'actions', 'transactions', 'sessions', 'connectors']) {
        expect((await h.get(path + '/' + collection + '?page_size=0')).status).toBe(401);
        expect((await h.get(path + '/' + collection + '?page_size=0', h.adminToken)).status).toBe(
          400,
        );
        expect((await d.get(own + '/' + collection + '?page_size=0', other)).status).toBe(404);
      }
      for (const collection of ['events', 'transactions', 'sessions', 'connectors']) {
        expect((await d.get(own + '/' + collection + '?page=1&page=2')).status).toBe(400);
        expect((await d.get(own + '/' + collection + '?type=bad')).status).toBe(400);
        expect((await d.get(own + '/' + collection + '?date_from=2026-02-30')).status).toBe(400);
      }
      expect((await d.get(own + '/transactions?status=active')).status).toBe(400);
      const foreign = (
        await q(
          "INSERT INTO sites(site_code,site_name,operator_id) SELECT 'PAGE-OTHER','Other',operator_id FROM sites LIMIT 1 RETURNING id",
        )
      )[0];
      await q(
        `WITH staff AS (UPDATE operator_staff SET site_id=$1 WHERE user_id=$2 RETURNING user_id,site_id)
       UPDATE sites SET operator_user_id=CASE WHEN sites.id=staff.site_id THEN staff.user_id ELSE NULL END,
         updated_at=now() FROM staff WHERE sites.id=staff.site_id OR sites.operator_user_id=staff.user_id`,
        [foreign.id, h.op.userId],
      );
      for (const collection of ['events', 'actions', 'transactions', 'sessions', 'connectors'])
        expect(
          (
            await h.get(
              'operator/v1/reservations/' + b.reservation_no + '/' + collection + '?page_size=0',
              h.opToken,
            )
          ).status,
        ).toBe(404);
    } finally {
      await d.close();
      await h.close();
    }
  });
  it('booking management transaction and session collections filter real FK rows with bounded cardinality', async () => {
    const b = await managementBooking(120);
    const cp = Number((await q('SELECT id FROM charge_points LIMIT 1'))[0].id);
    await service.reservations.receipt(
      cp,
      JSON.stringify({ gun: 1, number: b.reservation_no, outcome: 'cancelled', at: Date.now() }),
    );
    const snapshot = async () => ({
      booking: await q(
        'SELECT status,updated_at,expires_at,status_occurred_at FROM reservations WHERE id=$1',
        [b.id],
      ),
      fees: await q('SELECT * FROM credit_transactions WHERE reservation_id=$1', [b.id]),
      account: await q('SELECT * FROM credit_accounts WHERE driver_id=$1', [driver]),
    });
    const before = await snapshot();
    const { updateReservationNote } = await import('../src/operator-api/reservations.js');
    await updateReservationNote(
      db,
      { userId: String(admin), role: 'admin' },
      String(b.reservation_no),
      {
        operational_note: 'Internal annotation after charged driver cancellation',
        note_version: 0,
      },
    );
    expect(await snapshot()).toEqual(before);
    expect(
      await service.reservations.read(String(driver), String(b.reservation_no), null),
    ).toMatchObject({ status: 'cancelled_late', fee_vnd: '10000' });
    const d = await bookingDriverHttp();
    try {
      const prefix = '/' + b.reservation_no;
      const fees = (await (
        await d.get(prefix + '/transactions?type=reservation_fee&page_size=1')
      ).json()) as { items: unknown[]; total: number };
      expect(fees.total).toBe(1);
      expect(fees.items).toHaveLength(1);
      expect(
        ((await (await d.get(prefix + '/transactions?type=refund')).json()) as typeof fees).total,
      ).toBe(0);
      expect(
        ((await (await d.get(prefix + '/transactions?page=2&page_size=1')).json()) as typeof fees)
          .items,
      ).toEqual([]);
      const next = await managementBooking();
      await service.reservations.receipt(
        cp,
        JSON.stringify({ gun: 1, number: next.reservation_no, outcome: 'arrived', at: Date.now() }),
      );
      await observedStart('paged-session-claim');
      const sessions = (await (
        await d.get('/' + next.reservation_no + '/sessions?type=app_qr&status=active&page_size=1')
      ).json()) as typeof fees;
      expect(sessions.total).toBe(1);
      expect(sessions.items).toHaveLength(1);
      expect(
        (
          (await (
            await d.get('/' + next.reservation_no + '/sessions?type=rfid')
          ).json()) as typeof fees
        ).total,
      ).toBe(0);
      expect(
        (
          (await (
            await d.get('/' + next.reservation_no + '/sessions?page=2&page_size=1')
          ).json()) as typeof fees
        ).items,
      ).toEqual([]);
    } finally {
      await d.close();
    }
  });

  // ---------------------------------------------------------------------------------------------
  // T257 — Pricing Lab: chạy lại phiên đã quyết toán (pricing-replay.ts) đối chiếu với quyết toán và
  // với `priceStoppedSession`, trên phiên đi qua gateway OCPP thật. Khối này chỉ dùng fixture sẵn có
  // (`clockSession`, `pricingFixture`, `twoBands`, `operator`, `utcTime`), không sửa chúng.
  // ---------------------------------------------------------------------------------------------
  describe('T257 Pricing Lab đối chiếu quyết toán', () => {
    type Lab = typeof import('../src/sessions/pricing-replay.js');
    type Core = typeof import('../src/sessions/pricing-core.js');
    let lab: Lab;
    let core: Core;
    beforeAll(async () => {
      lab = await import('../src/sessions/pricing-replay.js');
      core = await import('../src/sessions/pricing-core.js');
    });
    const ALL = [1, 2, 3, 4, 5, 6, 7] as const;
    /** Khung theo thứ, đủ 7 ngày: [giờ bắt đầu, giờ kết thúc, giá, loại khung]. */
    const bands = (rows: [string, string, number, 'off_peak' | 'normal' | 'peak'][]) =>
      rows.map(([timeStart, timeEnd, pricePerKwhVnd, band], i) => ({
        id: `d${i}`,
        band,
        timeStart,
        timeEnd,
        days: [...ALL],
        pricePerKwhVnd,
      }));
    /** Giờ UTC hôm nay có giây (utcTime chỉ có giờ, phút). */
    const at = (h: number, m: number, s = 0) => new Date(utcTime(h, m).getTime() + s * 1000);
    /** Ngày Việt Nam của các phiên trong khối (11:55–12:05 giờ VN). */
    const day = () => utcTime(5, 0).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

    /**
     * Như `clockSession` nhưng MeterValues mang `sampledValue` tuỳ ý (đơn vị kWh, measurand khác).
     * Phiên 1000 → `stopWh` Wh.
     */
    async function labSession(
      frames: {
        action: 'start' | 'meter' | 'stop';
        cp: Date;
        received: Date;
        sampled?: { value: string; unit?: string; measurand?: string }[];
      }[],
      stopWh = 1800,
    ) {
      await service.start(driver, 'start', input);
      let conn = registry.get('T31-CP')!;
      const opened = new Date(
        Math.min(...frames.flatMap((f) => [f.cp.getTime(), f.received.getTime()])) - 3600000,
      );
      await q(
        'UPDATE charge_point_connections SET opened_at=$2 WHERE charge_point_id=$1 AND epoch=$3',
        [conn.chargePointId, opened, conn.epoch],
      );
      conn = { ...conn, epochOpenedAt: opened };
      for (const [i, frame] of frames.entries()) {
        const timestamp = frame.cp.toISOString();
        const result = await server.processCall(
          conn,
          {
            action: { start: 'StartTransaction', meter: 'MeterValues', stop: 'StopTransaction' }[
              frame.action
            ],
            messageId: `lab-session-${i}`,
            params:
              frame.action === 'start'
                ? { connectorId: 1, idTag: tag, meterStart: 1000, timestamp }
                : frame.action === 'stop'
                  ? { transactionId: transaction, meterStop: stopWh, timestamp }
                  : {
                      connectorId: 1,
                      transactionId: transaction,
                      meterValue: [{ timestamp, sampledValue: frame.sampled }],
                    },
          },
          frame.received,
        );
        if (frame.action === 'start') transaction = Number(result.transactionId);
      }
      return (await service.getStart(driver, 'start')).sessionId!;
    }

    async function withClient<T>(fn: (c: import('pg').PoolClient) => Promise<T>) {
      const c = await db.$client.connect();
      try {
        await c.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        return await fn(c);
      } finally {
        await c.query('ROLLBACK').catch(() => undefined);
        c.release();
      }
    }
    /** Chạy lại cả ngày, trả kết quả của đúng phiên `sid` (không phiên nào bị bỏ qua). */
    async function replayOne(
      c: import('pg').PoolClient,
      sid: number,
      draft: ReturnType<typeof bands>,
    ) {
      const run = await lab.replaySessions(
        c,
        { siteIds: null, from: day(), to: day() },
        draft,
        'low',
      );
      expect(run.skipped).toEqual({
        missing_timeline: 0,
        segments_inconsistent: 0,
        not_priceable: 0,
      });
      return { run, mine: run.sessions.find((s) => s.sessionId === String(sid))! };
    }
    /** Dòng đã chốt: gross = round(Σ exact / 1000) (T221). */
    async function settledGross(sid: number) {
      const [row] = await q(
        `SELECT coalesce(sum(exact_amount_milli_vnd),0)::text AS milli FROM session_tariff_segments
         WHERE session_id=$1`,
        [sid],
      );
      return (BigInt(row!.milli) + 500n) / 1000n;
    }

    /**
     * Nháp KHÁC giá đang áp (một phần đã quyết toán 5 000 đ/kWh cả ngày): từng phần nháp phải trùng
     * `priceStoppedSession` với nguồn dựng từ chính bộ khung nháp (không bằng chứng biên).
     */
    async function expectSameAsSettlementPath(
      sid: number,
      draft: ReturnType<typeof bands>,
      clock: string,
      boundaries: number,
    ) {
      return withClient(async (c) => {
        const ref = (await settlement.priceStoppedSession(c, sid, lab.bandsTariffSource(draft)))!;
        expect(ref.timeline.clock).toBe(clock);
        const { run, mine } = await replayOne(c, sid, draft);
        expect(run.boundariesRead).toBe(boundaries);
        const segments = ref.priced!.segments;
        expect(segments).toHaveLength(boundaries + 1);
        expect(
          mine.pieces.map((p) => ({
            start: p.start,
            end: p.end,
            wh: p.energyWh,
            milli: p.draftMilli,
          })),
        ).toEqual(
          segments.map((s) => ({
            start: s.start.getTime(),
            end: s.end.getTime(),
            wh: s.energy,
            milli: s.numerator,
          })),
        );
        expect(mine.draftGrossVnd).toBe(core.grossOf(segments));
        // Phần thực tế: đúng số đã chốt, chia theo Wh của mảnh.
        expect(mine.actualGrossVnd).toBe(await settledGross(sid));
        return mine;
      });
    }

    /** Mẫu không đều trên giờ thật 11:55–12:05 VN; trụ lệch `offsetS` giây (giờ trụ = thật − lệch). */
    function irregularFrames(offsetS: number) {
      const sent = (
        real: Date,
        sampled?: { value: string; unit?: string; measurand?: string }[],
      ) => ({
        cp: new Date(real.getTime() - offsetS * 1000),
        received: new Date(real.getTime() + 200),
        sampled,
      });
      return [
        { action: 'start' as const, ...sent(at(4, 55)) },
        { action: 'meter' as const, ...sent(at(4, 56, 20), [{ value: '1100', unit: 'Wh' }]) },
        // 11:58:00 đúng biên nháp; đơn vị kWh; công suất xen trong cùng bản tin.
        {
          action: 'meter' as const,
          ...sent(at(4, 58), [
            { value: '7400', unit: 'W', measurand: 'Power.Active.Import' },
            { value: '1.25', unit: 'kWh' },
          ]),
        },
        {
          action: 'meter' as const,
          ...sent(at(4, 59, 10), [
            { value: '1330', unit: 'Wh' },
            { value: '55', unit: 'Percent', measurand: 'SoC' },
          ]),
        },
        // 12:01:00 đúng biên nháp.
        { action: 'meter' as const, ...sent(at(5, 1), [{ value: '1500', unit: 'Wh' }]) },
        {
          action: 'meter' as const,
          ...sent(at(5, 2, 30), [{ value: '9000', unit: 'W', measurand: 'Power.Active.Import' }]),
        },
        { action: 'meter' as const, ...sent(at(5, 4, 40), [{ value: '1.75', unit: 'kWh' }]) },
        { action: 'stop' as const, ...sent(at(5, 5)) },
      ];
    }
    /** Một biên giữa phiên (12:00 VN). */
    const ONE = bands([
      ['00:00', '12:00', 4000, 'normal'],
      ['12:00', '24:00', 9000, 'peak'],
    ]);
    /** Hai biên trùng đúng mẫu (11:58, 12:01). */
    const TWO_ON_SAMPLES = bands([
      ['00:00', '11:58', 4000, 'normal'],
      ['11:58', '12:01', 9000, 'peak'],
      ['12:01', '24:00', 4500, 'normal'],
    ]);
    /** Hai biên giữa hai mẫu (11:57, 12:03). */
    const TWO_BETWEEN = bands([
      ['00:00', '11:57', 4000, 'normal'],
      ['11:57', '12:03', 9000, 'peak'],
      ['12:03', '24:00', 4500, 'normal'],
    ]);

    it.each([
      [0, 'cp'],
      [600, 'cp_offset'],
    ])(
      'T257 nháp khác giá đang áp, mẫu không đều, kWh, measurand xen (offset %s s, %s) = priceStoppedSession',
      async (offsetS, clock) => {
        const sid = await labSession(irregularFrames(offsetS));
        expect(await settlement.settle(sid)).toBe('already_posted');
        expect(await q('SELECT priced_clock FROM sessions WHERE id=$1', [sid])).toEqual([
          { priced_clock: clock },
        ]);
        const one = await expectSameAsSettlementPath(sid, ONE, clock, 1);
        // 12:00 nội suy giữa 11:59:10 (1330) và 12:01 (1500): 1330 + 170 × 50/110 = 1407,27 → 1407.
        expect(one.pieces.map((p) => p.energyWh)).toEqual([407n, 393n]);
        const two = await expectSameAsSettlementPath(sid, TWO_ON_SAMPLES, clock, 2);
        // Mẫu đúng biên: 1250 (kWh) và 1500.
        expect(two.pieces.map((p) => p.energyWh)).toEqual([250n, 250n, 300n]);
        await expectSameAsSettlementPath(sid, TWO_BETWEEN, clock, 2);
      },
    );

    it.each([
      [0, 'cp'],
      [600, 'cp_offset'],
    ])(
      'T257 không có mẫu nào giữa phiên (offset %s s, %s): nội suy giữa hai đầu = priceStoppedSession',
      async (offsetS, clock) => {
        const frames = irregularFrames(offsetS);
        const sid = await labSession([frames[0]!, frames.at(-1)!]);
        expect(await settlement.settle(sid)).toBe('already_posted');
        const one = await expectSameAsSettlementPath(sid, ONE, clock, 1);
        // 800 Wh đều trên 10 phút: 12:00 → 400 Wh.
        expect(one.pieces.map((p) => p.energyWh)).toEqual([400n, 400n]);
        await expectSameAsSettlementPath(sid, TWO_BETWEEN, clock, 2);
      },
    );

    /**
     * Cùng phép tính của `priceStoppedSession` với nguồn nháp, nhưng trên trục giờ đã chốt: đọc đủ
     * chuỗi số đo bằng đúng câu của `ChargeSettlementService.meterPoints` rồi `splitByWindows`.
     */
    async function expectSameAsFullSeries(
      sid: number,
      draft: ReturnType<typeof bands>,
      boundaries: number,
    ) {
      return withClient(async (c) => {
        const [s] = (
          await c.query(
            `SELECT cp_started_at,cp_stopped_at,priced_ended_at,meter_start_wh,meter_stop_wh,energy_wh
             FROM sessions WHERE id=$1`,
            [sid],
          )
        ).rows;
        const offset = s.priced_ended_at.getTime() - s.cp_stopped_at.getTime();
        const start = new Date(s.cp_started_at.getTime() + offset);
        const end = s.priced_ended_at as Date;
        const rows = (
          await c.query(
            `SELECT cp_timestamp AS at,CASE WHEN unit='kWh' THEN value*1000 ELSE value END AS wh
             FROM meter_values WHERE session_id=$1 AND measurand='Energy.Active.Import.Register'
               AND phase IS NULL AND (unit IN ('Wh','kWh') OR unit IS NULL)
             ORDER BY cp_timestamp,received_at`,
            [sid],
          )
        ).rows;
        const tariffs = await import('../src/sessions/tariff-bands.js');
        const expected = core.splitByWindows({
          start,
          end,
          meterStartWh: BigInt(s.meter_start_wh),
          meterStopWh: BigInt(s.meter_stop_wh),
          energyWh: BigInt(s.energy_wh),
          windows: tariffs.windowsFromBands(draft, start, end),
          boundaryEvidence: new Map(),
          meterPoints: [
            { at: start.getTime(), wh: Number(s.meter_start_wh) },
            ...rows
              .map((r) => ({ at: r.at.getTime() + offset, wh: Number(r.wh) }))
              .filter((p) => p.at > start.getTime() && p.at < end.getTime()),
            { at: end.getTime(), wh: Number(s.meter_stop_wh) },
          ],
        })!;
        const { run, mine } = await replayOne(c, sid, draft);
        expect(run.boundariesRead).toBe(boundaries);
        expect(mine.pieces.map((p) => [p.start, p.end, p.energyWh, p.draftMilli])).toEqual(
          expected.segments.map((e) => [e.start.getTime(), e.end.getTime(), e.energy, e.numerator]),
        );
        expect(mine.draftGrossVnd).toBe(core.grossOf(expected.segments));
        return mine;
      });
    }

    it('T257 hai mẫu cùng cp_timestamp khác received_at: cùng thứ tự với meterPoints', async () => {
      const sid = await labSession(irregularFrames(0));
      expect(await settlement.settle(sid)).toBe('already_posted');
      // Gateway dedup theo (phiên, cp_timestamp, measurand) nên không bao giờ lưu hai mẫu trùng giờ
      // trụ; chèn thẳng mẫu thứ hai lúc 12:01, nhận sau 0,5 s, sau khi đã quyết toán. Dòng này không có
      // bản tin trong ocpp_message_log nên `priceStoppedSession` sẽ dựng lại trục giờ thành `csms`:
      // so với cùng phép tính trên trục giờ đã chốt (`expectSameAsFullSeries`).
      await q(
        `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,replayed,epoch)
         SELECT session_id,cp_timestamp,received_at+interval '500 milliseconds',measurand,1520,unit,replayed,epoch
         FROM meter_values WHERE session_id=$1 AND cp_timestamp=$2
           AND measurand='Energy.Active.Import.Register'`,
        [sid, at(5, 1)],
      );
      // 12:01 trùng mốc → mẫu nhận trước (1500).
      const two = await expectSameAsFullSeries(sid, TWO_ON_SAMPLES, 2);
      expect(two.pieces.map((p) => p.energyWh)).toEqual([250n, 250n, 300n]);
      // 12:03: mẫu ngay trước là mẫu 12:01 nhận SAU (1520); nội suy tới (12:04:40, 1750):
      // 1520 + 230 × 120/220 = 1645,45 → 1645.
      const between = await expectSameAsFullSeries(sid, TWO_BETWEEN, 2);
      expect(between.pieces.at(-1)!.energyWh).toBe(1800n - 1645n);
    });

    /** Giá đang áp có 0 / 1 / 2 biên trong 11:55–12:05 VN; nháp = đúng giá đó. */
    async function currentTariff(cuts: 0 | 1 | 2) {
      const rows: [string, string, number, 'off_peak' | 'normal' | 'peak'][] =
        cuts === 0
          ? [['00:00', '24:00', 5000, 'normal']]
          : cuts === 1
            ? [
                ['00:00', '12:00', 1000, 'normal'],
                ['12:00', '24:00', 3000, 'peak'],
              ]
            : [
                ['00:00', '11:58', 1000, 'normal'],
                ['11:58', '12:02', 3000, 'peak'],
                ['12:02', '24:00', 2000, 'off_peak'],
              ];
      await q('DELETE FROM tariff_periods');
      for (const [start, end, price, band] of rows)
        await q(
          `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
           SELECT operator_id,$1,$2::time,$3::time,$4,current_date-2 FROM sites LIMIT 1`,
          [band, start, end, price],
        );
      return bands(rows);
    }
    /** Nháp = giá đang áp → tiền từng phiên = priceStoppedSession = số đã quyết toán. */
    async function expectDraftEqualsSettled(
      sid: number,
      draft: ReturnType<typeof bands>,
      clock: string,
    ) {
      await withClient(async (c) => {
        const ref = (await settlement.priceStoppedSession(c, sid))!;
        expect(ref.timeline.clock).toBe(clock);
        const { mine } = await replayOne(c, sid, draft);
        const settled = await settledGross(sid);
        expect(core.grossOf(ref.priced!.segments)).toBe(settled);
        expect(mine.actualGrossVnd).toBe(settled);
        expect(mine.draftGrossVnd).toBe(settled);
        expect(mine.pieces.map((p) => p.draftMilli)).toEqual(mine.pieces.map((p) => p.actualMilli));
        // Điện từng phần cũ không đổi.
        const lines = await q(
          'SELECT segment_start,energy_wh FROM session_tariff_segments WHERE session_id=$1 ORDER BY segment_start',
          [sid],
        );
        expect(lines.map((l) => BigInt(l.energy_wh))).toEqual(
          lines.map((l, i) => {
            const from = l.segment_start.getTime();
            const to = lines[i + 1]?.segment_start.getTime() ?? Infinity;
            return mine.pieces
              .filter((p) => p.start >= from && p.start < to)
              .reduce((s, p) => s + p.energyWh, 0n);
          }),
        );
      });
    }

    it.each([
      [0, 'cp', 0],
      [0, 'cp', 1],
      [0, 'cp', 2],
      [600, 'cp_offset', 0],
      [600, 'cp_offset', 1],
      [600, 'cp_offset', 2],
    ] as const)(
      'T257 nháp = giá đang áp (offset %s s, %s, %s biên): mỗi phiên = priceStoppedSession = số đã quyết toán',
      async (offsetS, clock, cuts) => {
        const draft = await currentTariff(cuts);
        const sid = await labSession(irregularFrames(offsetS));
        expect(await settlement.settle(sid)).toBe('already_posted');
        expect(
          (
            await q('SELECT count(*)::int AS n FROM session_tariff_segments WHERE session_id=$1', [
              sid,
            ])
          )[0]!.n,
        ).toBe(cuts + 1);
        await expectDraftEqualsSettled(sid, draft, clock);
      },
    );

    it.each([0, 1, 2] as const)(
      'T257 nháp = giá đang áp, giờ CSMS (%s biên trong giờ thật): một khung lúc bắt đầu = số đã quyết toán',
      async (cuts) => {
        const draft = await currentTariff(cuts);
        await q("UPDATE tariff_periods SET effective_from='2026-01-01'");
        const sid = await pricingFixture(at(4, 55), at(5, 5), 800, {
          startRaw: '2026-02-30T04:00:00Z',
        });
        expect(await settlement.settle(sid)).toBe('posted');
        await expectDraftEqualsSettled(sid, draft, 'csms');
      },
    );

    it('T257 phiên có bằng chứng biên của operator: actual = số đã chốt; nháp = giá đang áp → draft cũng vậy', async () => {
      await twoBands();
      await q("UPDATE tariff_periods SET price_per_kwh_vnd=1000 WHERE band='normal'");
      await q("UPDATE tariff_periods SET price_per_kwh_vnd=3000 WHERE band='peak'");
      const sid = await pricingFixture(utcTime(4, 59), utcTime(5, 1), 800);
      await settlement.recordTariffBoundary(
        await operator(),
        sid,
        utcTime(5, 0),
        1400,
        'Synthetic verified boundary meter',
      );
      expect(await settlement.retryPending()).toBe(1);
      const draft = bands([
        ['00:00', '12:00', 1000, 'normal'],
        ['12:00', '24:00', 3000, 'peak'],
      ]);
      await expectDraftEqualsSettled(sid, draft, 'cp');
      await withClient(async (c) => {
        const { mine } = await replayOne(c, sid, draft);
        // 400 Wh × 1000 + 400 Wh × 3000 = 1600 (Wh tại biên lấy từ bằng chứng 1400, không nội suy).
        expect(mine.pieces.map((p) => p.energyWh)).toEqual([400n, 400n]);
        expect(mine.actualGrossVnd).toBe(1600n);
        // Nháp đổi giá: Wh ở biên cũ vẫn là 1400 của operator.
        const other = bands([['00:00', '24:00', 2000, 'normal']]);
        const { mine: flat } = await replayOne(c, sid, other);
        expect(flat.draftGrossVnd).toBe(1600n);
        expect(flat.pieces.map((p) => p.energyWh)).toEqual([400n, 400n]);
      });
    });
  });
});
