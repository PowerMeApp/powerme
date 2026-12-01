/**
 * WF-04 — screen 21 "Báo cáo chờ xác minh": GET /api/operator/v1/fault-reports?status=waiting on real
 * Postgres and real HTTP. BR-P42 itself is unchanged (wf04-driver-report covers it); this proves the
 * read side: a single driver report on a healthy connector shows here (and not in /faults), only to
 * the owning Operator, and leaves the list once a second driver turns it into a FaultEvent.
 *
 * Needs DATABASE_URL (own test DB — the schema is dropped); otherwise skipped.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { FaultService } from '../src/stations/faults/fault.service.js';
import { assignStaffSites } from './helpers/staff-sites.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-dashboard-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 'wf04w', audience: 'dashboard' };
const HOUR = 3600_000;

describeDb('WF-04 waiting driver reports (screen 21, BR-P42 read side)', () => {
  let db: Db;
  let faults: FaultService;
  let server: ConsoleServer;
  let base = '';
  const ids: Record<string, number> = {};
  const tokens: Record<string, string> = {};
  const drivers: number[] = [];
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;

  async function get(path: string, who?: string, method = 'GET') {
    const r = await fetch(`${base}/api/operator/v1${path}`, {
      method,
      headers: who ? { Authorization: `Bearer ${tokens[who]}` } : {},
    });
    return { status: r.status, body: (await r.json()) as any };
  }
  const waiting = async (who: string) => (await get('/fault-reports?status=waiting', who)).body;

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const hash = await hashChargePointPassword(PASSWORD);
    for (const op of ['A', 'B']) {
      ids[`op${op}`] = Number(
        (
          await q(`INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id`, [
            `03000000${op === 'A' ? '01' : '02'}`,
            `Operator ${op}`,
          ])
        )[0].id,
      );
      const [site] = await q(
        `INSERT INTO sites(site_code,operator_id,site_name,latitude,longitude)
         VALUES($1,$2,$3,10.7,106.7) RETURNING id`,
        [`WF04W-${op}`, ids[`op${op}`], `Trạm ${op}`],
      );
      ids[`cp${op}`] = Number(
        (
          await q(
            `INSERT INTO charge_points(serial_number,display_code,site_id,rated_power_kw,lifecycle,is_online,
              last_message_at,online_changed_at,current_epoch)
             VALUES($1,$1,$2,120,'in_service',true,now(),now(),1) RETURNING id`,
            [`WF04W-${op}-CP`, site.id],
          )
        )[0].id,
      );
      for (const no of [1, 2])
        ids[`conn${op}${no}`] = Number(
          (
            await q(
              `INSERT INTO connectors(charge_point_id,connector_no,max_power_kw,status,status_changed_at)
               VALUES($1,$2,120,'Available',now()) RETURNING id`,
              [ids[`cp${op}`], no],
            )
          )[0].id,
        );
      const [staff] = await q(
        `INSERT INTO users(email,full_name,role,password_hash)
         VALUES($1,$2,'operator_staff',$3) RETURNING id`,
        [`staff${op.toLowerCase()}@wf04w.test`, `Staff ${op}`, hash],
      );
      await q(
        "INSERT INTO operator_staff(user_id,operator_id,staff_role) VALUES($1,$2,'technician')",
        [staff.id, ids[`op${op}`]],
      );
    }
    for (const i of [1, 2, 3]) {
      const [u] = await q(
        "INSERT INTO users(email,full_name,role) VALUES($1,$2,'driver') RETURNING id",
        [`wf04w-${i}@example.invalid`, `Tài xế ${i}`],
      );
      await q(
        "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'v1',now())",
        [u.id],
      );
      drivers.push(Number(u.id));
    }

    // T209 (BR-P58): every Operator account needs its one site.
    await assignStaffSites(db.$client);
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
    };
    faults = new FaultService(db, config);
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry, faults),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const op of ['A', 'B']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `staff${op.toLowerCase()}@wf04w.test`, password: PASSWORD }),
      });
      tokens[`staff${op}`] = ((await r.json()) as any).access_token;
    }
  });

  afterAll(async () => {
    faults?.cancelAll();
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('401 without a token, 400 on an unknown status or parameter', async () => {
    expect((await get('/fault-reports')).status).toBe(401);
    expect((await get('/fault-reports?status=raised', 'staffA')).status).toBe(400);
    expect((await get('/fault-reports?operator_id=2', 'staffA')).status).toBe(400);
    expect((await get('/fault-reports?page_size=101', 'staffA')).status).toBe(400);
  });

  it('one report on a healthy connector: waiting for its Operator, not a FaultEvent', async () => {
    const r = await faults.reportFromDriver(drivers[0]!, ids['connA1']!, 'Súng không nhận xe');
    expect(r.reportedIssue).toBe(false);

    const a = await waiting('staffA');
    expect(a).toMatchObject({ total: 1, page: 1, page_size: 50 });
    expect(a.items).toEqual([
      expect.objectContaining({
        connector_id: String(ids['connA1']),
        charge_point_id: String(ids['cpA']),
        display_code: 'WF04W-A-CP',
        station_name: 'Trạm A',
        connector_no: 1,
        connector_status: 'Available',
        driver_count: 1,
        report_count: 1,
        latest_description: 'Súng không nhận xe',
      }),
    ]);
    const item = a.items[0];
    expect(Date.parse(item.expires_at) - Date.parse(item.last_reported_at)).toBe(2 * HOUR);
    expect((await get('/faults?status=open', 'staffA')).body.items).toEqual([]);
  });

  it('TC-F05-03 another Operator does not see it (BR-P16)', async () => {
    expect(await waiting('staffB')).toMatchObject({ items: [], total: 0 });
  });

  it('a report older than the 2 h window is not waiting', async () => {
    await faults.reportFromDriver(
      drivers[2]!,
      ids['connA2']!,
      'Màn hình trụ tắt',
      new Date(Date.now() - 3 * HOUR),
    );
    expect((await waiting('staffA')).items.map((i: any) => i.connector_no)).toEqual([1]);
  });

  it('a second driver raises a FaultEvent and the row leaves the list', async () => {
    const r = await faults.reportFromDriver(drivers[1]!, ids['connA1']!, 'Cắm vào không sạc');
    expect(r.reportedIssue).toBe(true);

    expect(await waiting('staffA')).toMatchObject({ items: [], total: 0 });
    const open = (await get('/faults?status=open', 'staffA')).body.items;
    expect(open).toEqual([
      expect.objectContaining({
        kind: 'driver_report',
        connector_no: 1,
        report_count: 2,
        report_descriptions: ['Cắm vào không sạc', 'Súng không nhận xe'],
      }),
    ]);
  });
  it('rejects only an owned waiting report and excludes it when counting distinct drivers', async () => {
    const first = await faults.reportFromDriver(drivers[0]!, ids['connA2']!, 'Báo cáo cần loại');
    const path = `/fault-reports/${first.reportId}/reject`;
    expect((await get(path, 'staffB', 'POST')).status).toBe(404);
    expect((await waiting('staffA')).items[0].latest_report_id).toBe(String(first.reportId));
    expect((await get(path, 'staffA', 'POST')).status).toBe(200);
    expect((await get(path, 'staffA', 'POST')).status).toBe(409);
    expect(await waiting('staffA')).toMatchObject({ items: [], total: 0 });
    const second = await faults.reportFromDriver(drivers[1]!, ids['connA2']!, 'Cần kiểm tra súng');
    expect(second.reportedIssue).toBe(false);
    expect((await waiting('staffA')).items[0].driver_count).toBe(1);
  });
});
