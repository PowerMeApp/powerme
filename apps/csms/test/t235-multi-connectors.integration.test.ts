import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { RPCClient } from 'ocpp-rpc';
import { loadConfig } from '../src/config.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry, type Connection } from '../src/ocpp-gateway/connection-registry.js';
import { InboundSerializer } from '../src/ocpp-gateway/inbound-serializer.js';
import { OcppHandlers } from '../src/ocpp-gateway/ocpp-handlers.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { OcppServer } from '../src/ocpp-gateway/ocpp-server.js';
import { ReplayDetector } from '../src/reconciliation/replay-detector.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import type { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { createDriverListener } from '../src/driver/driver.http.js';
import { ChargePointAuthService } from '../src/stations/charge-point-auth.service.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const url = process.env['DATABASE_URL'];
(url ? describe : describe.skip)(
  'T235 actual connector persistence, commands, QR and isolation',
  () => {
    let db: Db, registry: ConnectionRegistry, gateway: OcppServer, conn: Connection, http: Server;
    let service: DriverChargingService, driver: string, vehicle: string, base: string;
    let seq = 0;
    const q = async (sql: string, args: unknown[] = []) => (await db.$client.query(sql, args)).rows;
    const config = loadConfig({ DATABASE_URL: url, OCPP_PORT: '0' });
    const call = (action: string, params: Record<string, unknown>) =>
      gateway.processCall(
        conn,
        { action, params, messageId: `t235-${++seq}` },
        new Date(Date.now() + seq),
      );
    beforeAll(async () => {
      Logger.overrideLogger(false);
      db = createDb(url!);
      await resetAndMigrate(db.$client);
      for (const name of ['seed.sql', 'seed-app.sql'])
        await q(readFileSync(path.join(__dirname, '../demo', name), 'utf8'));
      registry = new ConnectionRegistry(db);
      const sessions = new SessionsService(
        db,
        new SessionStateMachine(),
        new ReconciliationService(db, config),
        config,
      );
      service = new DriverChargingService(db, registry, {} as ChargeSettlementService);
      gateway = new OcppServer(
        config,
        registry,
        new OcppMessageLogger(db),
        new InboundSerializer(),
        new ReplayDetector(5),
        new OcppHandlers(sessions, config),
        sessions,
        new ChargePointAuthService(db, config),
      );
      conn = await registry.open('PM-DEMO-MIXED-4', {
        identity: 'PM-DEMO-MIXED-4',
        call: async () => ({ status: 'Accepted' }),
        close: async () => {},
      });
      driver = (await q("SELECT id::text FROM users WHERE email='app.ds01@powerme.test'"))[0].id;
      vehicle = (
        await q('SELECT id::text FROM vehicles WHERE driver_id=$1 ORDER BY id LIMIT 1', [driver])
      )[0].id;
      await q(
        "INSERT INTO vehicle_model_connector_types(vehicle_model_id,connector_type,current,max_kw) SELECT vehicle_model_id,'gbt','dc',60 FROM vehicles WHERE id=$1 ON CONFLICT DO NOTHING",
        [vehicle],
      );
      http = createServer(createDriverListener(db, service, { devAuth: true }));
      await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
      base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
    });
    afterAll(async () => {
      if (http) await new Promise<void>((resolve) => http.close(() => resolve()));
      await gateway?.stop();
      await db?.$client.end();
      Logger.overrideLogger(['error', 'warn', 'log']);
    });
    it('persists StatusNotification guns 3/4 and CP0 with raw OCPP audit', async () => {
      for (const id of [0, 3, 4])
        await call('StatusNotification', {
          connectorId: id,
          status: 'Available',
          errorCode: 'NoError',
        });
      expect(
        (
          await q(
            'SELECT connector_no FROM connector_status_events WHERE charge_point_id=$1 ORDER BY connector_no',
            [conn.chargePointId],
          )
        ).map((x) => x.connector_no),
      ).toEqual([0, 3, 4]);
      expect(
        (
          await q(
            "SELECT (raw->3->>'connectorId')::int AS no FROM ocpp_message_log WHERE action='StatusNotification' ORDER BY no",
          )
        ).map((x) => x.no),
      ).toEqual([0, 3, 4]);
      const evidenceFile = process.env['T235_OCPP_EVIDENCE_FILE'];
      if (evidenceFile) {
        const frames = await q(
          "SELECT raw FROM ocpp_message_log WHERE action='StatusNotification' AND (raw->3->>'connectorId')::int IN (0,3,4) ORDER BY id",
        );
        writeFileSync(
          evidenceFile,
          JSON.stringify(
            frames.map((row) => row.raw),
            null,
            2,
          ),
        );
      }
      await call('StatusNotification', {
        connectorId: 8,
        status: 'Faulted',
        errorCode: 'OtherError',
      });
      expect(await q('SELECT id FROM connector_status_events WHERE connector_no=8')).toEqual([]);
      await expect(
        call('StartTransaction', {
          connectorId: 8,
          meterStart: 0,
          idTag: 'T235-missing',
          timestamp: new Date().toISOString(),
        }),
      ).rejects.toThrow();
    });
    it('resolves QR gun 3 to its actual connector; API rejects 0 and 9', async () => {
      const prefix = `${base}/api/driver/v1/connectors/by-code/PM-DEMO-HCM-0235/`;
      const res = await fetch(`${prefix}3?vehicle_id=${vehicle}`, {
        headers: { 'X-Driver-Id': driver },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { connector_no: number; connector_id: string };
      expect(body.connector_no).toBe(3);
      expect(body.connector_id).toBe(
        String(
          (
            await q('SELECT id FROM connectors WHERE charge_point_id=$1 AND connector_no=3', [
              conn.chargePointId,
            ])
          )[0].id,
        ),
      );
      for (const no of [0, 9])
        expect(
          (
            await fetch(`${prefix}${no}?vehicle_id=${vehicle}`, {
              headers: { 'X-Driver-Id': driver },
            })
          ).status,
        ).toBe(400);
    });
    it('keeps simultaneous sessions 1 and 3 and their meters/status independent', async () => {
      const stamp = new Date().toISOString();
      const tx1 = await call('StartTransaction', {
        connectorId: 1,
        idTag: 'T235-one',
        meterStart: 1000,
        timestamp: stamp,
      });
      const tx3 = await call('StartTransaction', {
        connectorId: 3,
        idTag: 'T235-three',
        meterStart: 9000,
        timestamp: stamp,
      });
      expect(tx1.transactionId).not.toBe(tx3.transactionId);
      await call('StatusNotification', {
        connectorId: 3,
        status: 'SuspendedEV',
        errorCode: 'NoError',
      });
      const rows = await q(
        'SELECT connector_no,status,meter_start_wh::int AS wh FROM sessions WHERE charge_point_id=$1 ORDER BY connector_no',
        [conn.chargePointId],
      );
      expect(rows).toEqual([
        { connector_no: 1, status: 'active', wh: 1000 },
        { connector_no: 3, status: 'paused', wh: 9000 },
      ]);
      await call('MeterValues', {
        connectorId: 3,
        transactionId: tx3.transactionId,
        meterValue: [
          {
            timestamp: stamp,
            sampledValue: [
              { value: '9123', measurand: 'Energy.Active.Import.Register', unit: 'Wh' },
            ],
          },
        ],
      });
      expect(
        (
          await q(
            'SELECT s.connector_no FROM meter_values m JOIN sessions s ON s.id=m.session_id WHERE s.charge_point_id=$1',
            [conn.chargePointId],
          )
        ).map((x) => x.connector_no),
      ).toEqual([3]);
      await call('StopTransaction', {
        transactionId: tx1.transactionId,
        meterStop: 1010,
        timestamp: new Date().toISOString(),
      });
      expect(
        (
          await q('SELECT status,meter_stop_wh FROM sessions WHERE transaction_no=$1', [
            tx3.transactionId,
          ])
        )[0],
      ).toMatchObject({ status: 'paused', meter_stop_wh: null });
    });
    it('retains DB lower bounds, uniqueness and JSON count matching without an SQL upper cap', async () => {
      for (const no of [0, -1])
        await expect(
          q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,$2)', [
            conn.chargePointId,
            no,
          ]),
        ).rejects.toThrow();
      await expect(
        q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)', [
          conn.chargePointId,
        ]),
      ).rejects.toThrow();
      await expect(
        q("UPDATE charge_point_models SET connector_count=3 WHERE code='DEMO-MIXED-4'"),
      ).rejects.toThrow();
      await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,9)', [
        conn.chargePointId,
      ]);
      for (const no of [0, 4])
        await q(
          "INSERT INTO remote_commands(charge_point_id,connector_no,action) VALUES($1,$2,'TriggerMessage')",
          [conn.chargePointId, no],
        );
      await expect(
        q(
          "INSERT INTO remote_commands(charge_point_id,connector_no,action) VALUES($1,-1,'TriggerMessage')",
          [conn.chargePointId],
        ),
      ).rejects.toThrow();
      await q('DELETE FROM connectors WHERE charge_point_id=$1 AND connector_no=9', [
        conn.chargePointId,
      ]);
    });
    it('seed credential mechanism enables authenticated demo Boot without legacy bypass', async () => {
      const password = randomBytes(24).toString('base64url');
      execFileSync(process.execPath, [path.join(__dirname, 'helpers/seed-t235.mjs')], {
        env: { ...process.env, DATABASE_URL: url, T235_TEST_CP_PASSWORD: password },
        stdio: 'pipe',
      });
      const auth = new ChargePointAuthService(db, config);
      expect(await auth.verify('PM-DEMO-MIXED-4', password, '127.0.0.1')).toMatchObject({
        ok: true,
      });
      const listener = createServer();
      await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
      config.ocppPort = (listener.address() as { port: number }).port;
      await new Promise<void>((resolve) => listener.close(() => resolve()));
      await gateway.start();
      const client = new RPCClient({
        endpoint: `ws://127.0.0.1:${config.ocppPort}/ocpp`,
        identity: 'PM-DEMO-MIXED-4',
        password,
        protocols: ['ocpp1.6'],
        reconnect: false,
      } as unknown as ConstructorParameters<typeof RPCClient>[0]);
      client.handle('TriggerMessage', async () => ({ status: 'Accepted' }));
      client.handle('ChangeAvailability', async () => ({ status: 'Accepted' }));
      try {
        await client.connect();
        expect(
          await client.call('BootNotification', {
            chargePointVendor: 'PowerMe demo',
            chargePointModel: 'DEMO-MIXED-4',
          }),
        ).toMatchObject({ status: 'Accepted' });
      } finally {
        await client.close();
      }
    });
  },
);
