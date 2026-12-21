import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { CsmsConfig } from '../config.js';
import type { Db } from '../db/db.module.js';
import { authenticateDriver } from '../driver/driver-auth.js';
import { rolesGuard } from '../users/roles-guard.js';

const PATH = /^\/api\/(driver|operator|admin)\/v1\/sessions\/([1-9]\d{0,18})\/telemetry$/;
const bigintId = (value: string) => BigInt(value) <= 9223372036854775807n;

export function attachTelemetry(server: Server, db: Db, config: CsmsConfig): () => void {
  const bus = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  const alive = new WeakSet<WebSocket>();
  const heartbeat = setInterval(() => {
    for (const ws of bus.clients) {
      if (!alive.delete(ws)) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
  }, 30_000);
  heartbeat.unref();
  server.on('upgrade', (req, socket, head) => {
    const match = PATH.exec(req.url ?? '');
    if (!match || !bigintId(match[2]!) || bus.clients.size >= 64) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    const [, surface, session] = match;
    bus.handleUpgrade(req, socket, head, (ws) => {
      alive.add(ws);
      ws.on('pong', () => alive.add(ws));
      let timer: NodeJS.Timeout | undefined;
      const authDeadline = setTimeout(() => ws.terminate(), 5000);
      ws.on('error', () => ws.terminate());
      ws.once('close', () => {
        clearTimeout(authDeadline);
        clearTimeout(timer);
      });
      ws.once('message', (raw) => {
        clearTimeout(authDeadline);
        let cursor: string;
        try {
          const { token, after = '0' } = JSON.parse(raw.toString());
          if (
            typeof token !== 'string' ||
            !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ||
            typeof after !== 'string' ||
            !/^(0|[1-9]\d{0,18})$/.test(after) ||
            !bigintId(after)
          )
            throw new Error();
          cursor = after;
          req.headers.authorization = `Bearer ${token}`;
          req.rawHeaders = ['Authorization', req.headers.authorization];
        } catch {
          ws.close(1008, 'invalid_subscription');
          return;
        }
        const stream = async () => {
          if (ws.readyState !== WebSocket.OPEN) return;
          try {
            const driverConfig = { ...config.driverApi, devAuth: false };
            const driver =
              surface === 'driver' ? await authenticateDriver(req, db, driverConfig) : null;
            const principal =
              surface === 'driver'
                ? null
                : await rolesGuard(
                    req,
                    surface === 'admin' ? 'admin' : 'operator_staff',
                    db,
                    config.dashboardAuth ?? {},
                    driverConfig,
                  );
            const sites = principal?.role === 'operator_staff' ? (principal.siteIds ?? []) : null;
            const scope = [session, driver, sites];
            const visible = `FROM sessions s JOIN charge_points cp ON cp.id=s.charge_point_id
              WHERE s.id=$1 AND ($2::bigint IS NULL OR s.driver_id=$2)
              AND ($3::bigint[] IS NULL OR cp.site_id=ANY($3::bigint[]))`;
            if (!(await db.$client.query(`SELECT 1 ${visible}`, scope)).rowCount) {
              ws.close(1008, 'session_not_found');
              return;
            }
            const { rows } = await db.$client.query(
              `SELECT m.id::text, m.cp_timestamp, m.received_at, m.measurand, m.value,
                m.unit, m.context, m.phase, m.replayed, m.message_log_id::text,
                CASE WHEN NOT m.replayed AND m.measurand='Power.Active.Import'
                  AND m.unit IN ('W','kW') AND m.phase IS NULL THEN (
                  SELECT CASE WHEN max(f.value) FILTER (WHERE f.measurand='SoC') >= 80
                    AND m.value * CASE m.unit WHEN 'kW' THEN 1000 ELSE 1 END <
                      0.7 * max(f.value * CASE f.unit WHEN 'kW' THEN 1000 ELSE 1 END)
                        FILTER (WHERE f.measurand='Power.Offered' AND f.unit IN ('W','kW'))
                    THEN 'battery_nearly_full'
                    WHEN offered.watts < previous.watts THEN CASE
                      WHEN max(f.value) FILTER (WHERE f.measurand='Temperature'
                        AND f.unit='Celsius') >= 55 THEN 'station_limiting_power'
                      WHEN EXISTS (
                        SELECT 1 FROM sessions own JOIN sessions other
                          ON own.charge_point_id=other.charge_point_id AND own.id<>other.id
                        WHERE own.id=m.session_id AND other.received_started_at<=m.received_at
                          AND (other.received_stopped_at>m.received_at OR
                            (other.received_stopped_at IS NULL AND other.status='active'))
                      ) THEN 'station_sharing_power'
                    END END
                  FROM meter_values f WHERE f.session_id=m.session_id
                    AND f.received_at=m.received_at AND f.cp_timestamp=m.cp_timestamp
                    AND f.message_log_id=m.message_log_id AND f.phase IS NULL
                ) END AS power_limit_reason
              FROM meter_values m
              LEFT JOIN LATERAL (
                SELECT f.value * CASE f.unit WHEN 'kW' THEN 1000 ELSE 1 END AS watts
                FROM meter_values f WHERE f.session_id=m.session_id AND f.phase IS NULL
                  AND f.message_log_id=m.message_log_id AND f.cp_timestamp=m.cp_timestamp
                  AND f.measurand='Power.Offered' AND f.unit IN ('W','kW') LIMIT 1
              ) offered ON m.measurand='Power.Active.Import' AND NOT m.replayed
              LEFT JOIN LATERAL (
                SELECT f.value * CASE f.unit WHEN 'kW' THEN 1000 ELSE 1 END AS watts
                FROM meter_values f WHERE f.session_id=m.session_id AND f.phase IS NULL
                  AND f.id<m.id AND f.cp_timestamp<m.cp_timestamp AND f.epoch=m.epoch
                  AND NOT f.replayed AND f.measurand='Power.Offered' AND f.unit IN ('W','kW')
                ORDER BY f.id DESC LIMIT 1
              ) previous ON offered.watts IS NOT NULL
              WHERE m.session_id=$1 AND m.id>$4
                AND EXISTS (SELECT 1 ${visible}) ORDER BY m.id LIMIT 256`,
              [...scope, cursor],
            );
            if (ws.readyState !== WebSocket.OPEN) return;
            if (ws.bufferedAmount > 262144) {
              ws.terminate();
              return;
            }
            if (rows.length) {
              cursor = rows.at(-1)!.id;
              ws.send(JSON.stringify({ type: 'telemetry', cursor, samples: rows }));
            }
            // ponytail: bounded polling per viewer; share reads per session if viewer load grows.
            timer = setTimeout(() => void stream(), rows.length === 256 ? 0 : 2000);
          } catch (err) {
            const rejected =
              typeof err === 'object' &&
              err !== null &&
              'status' in err &&
              (err.status === 400 ||
                err.status === 401 ||
                err.status === 403 ||
                err.status === 404);
            ws.close(rejected ? 1008 : 1011, rejected ? 'access_denied' : 'telemetry_unavailable');
          }
        };
        void stream();
      });
    });
  });
  return () => {
    clearInterval(heartbeat);
    for (const ws of bus.clients) ws.terminate();
    bus.close();
  };
}
