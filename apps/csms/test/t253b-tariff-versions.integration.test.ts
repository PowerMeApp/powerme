/**
 * T253 phần B (ADR-0029, migration 0056) trên Postgres thật:
 * - chọn giá theo thứ và khu vực (`tariffScope`): giá trạm → giá khu vực của trạm → giá chung;
 * - quyết toán thật theo khung EVN qua StartTransaction → MeterValues → StopTransaction → gán →
 *   quyết toán, theo giờ trụ (`priced_clock = 'cp'`);
 * - API biểu giá: `days`, `region_id`, `idle_fee`, phạm vi đọc của Operator, use-default khu vực.
 *
 * Ba operator riêng để các nhóm ca không đụng nhau: OP1 bảng chọn giá (ngày cố định), OP2 quyết toán
 * (ngày đã qua 19–20/12/2026), OP3 API (ngày tính từ hôm nay). Ca nào dùng "hôm nay" tính thứ hiện
 * tại rồi dựng dữ liệu theo, nên xanh vào mọi thứ trong tuần.
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { CreditLedgerService } from '../src/billing/credit-ledger.service.js';
import { LoyaltyService } from '../src/billing/loyalty.service.js';
import { loadConfig, type CsmsConfig } from '../src/config.js';
import { ConsoleCommands } from '../src/console/console.commands.js';
import { ConsoleQueries } from '../src/console/console.queries.js';
import { ConsoleServer } from '../src/console/console.server.js';
import { createDb, type Db } from '../src/db/db.module.js';
import { ConnectionRegistry } from '../src/ocpp-gateway/connection-registry.js';
import type { InboundContext } from '../src/ocpp-gateway/inbound-context.js';
import { OcppMessageLogger } from '../src/ocpp-gateway/ocpp-message-logger.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DEFAULT_IDLE_FEE, type IdleFeeSchedule } from '../src/sessions/idle-fee.js';
import { loadSessionIdleSchedule } from '../src/sessions/session-tariff-snapshot.js';
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { evnBands, type IsoWeekday } from '../src/sessions/tariff-bands.js';
import { driverTariffPreviews } from '../src/sessions/tariff-preview.js';
import { UnattributedSessionService } from '../src/sessions/unattributed-session.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t253b-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't253b', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};
const ALL: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
/** Khung EVN (BR-P66) với giá 4 000 / 5 500 / 7 000 đ/kWh. */
const EVN = evnBands({ off_peak: 4000, normal: 5500, peak: 7000 });

interface Band {
  band: 'off_peak' | 'normal' | 'peak';
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: number;
  days?: IsoWeekday[];
}
const flat = (price: number, days: IsoWeekday[] = ALL): Band => ({
  band: 'normal',
  time_start: '00:00',
  time_end: '24:00',
  price_per_kwh_vnd: price,
  days,
});
const evnApi = (): Band[] =>
  EVN.map((b) => ({
    band: b.band,
    time_start: b.timeStart,
    time_end: b.timeEnd,
    price_per_kwh_vnd: b.pricePerKwhVnd,
    days: [...b.days],
  }));

describeDb('T253b — bảng giá có phiên bản, khung giờ theo thứ, giá theo khu vực', () => {
  let db: Db;
  let server: ConsoleServer;
  let settlement: ChargeSettlementService;
  let sessionsService: SessionsService;
  let unattributed: UnattributedSessionService;
  let base = '';
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const day: Record<string, string> = {};
  let isoToday = 1;
  let logId = 0;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const one = async (sql: string, params: unknown[] = []) => String((await q(sql, params))[0].id);

  async function call(method: string, path: string, token: string, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
  }

  /**
   * Một phiên bản đã công bố ghi bằng SQL (ngày cố định, API không nhận ngày quá khứ), cùng thứ tự
   * như API: draft → bậc phí → published, rồi các dòng giá.
   */
  async function version(
    op: string,
    scope: { site?: string; region?: string },
    from: string,
    bands: Band[],
    idle: IdleFeeSchedule = DEFAULT_IDLE_FEE,
  ) {
    const site = scope.site ?? null;
    const region = scope.region ?? null;
    const id = await one(
      `INSERT INTO tariff_versions(operator_id,site_id,region_id,periods,effective_from,version_no,
         idle_grace_min,idle_cap_vnd)
       VALUES($1,$2,$3,$4::jsonb,$5::date,
         (SELECT coalesce(max(version_no),0)+1 FROM tariff_versions WHERE operator_id=$1
            AND site_id IS NOT DISTINCT FROM $2::bigint AND region_id IS NOT DISTINCT FROM $3::bigint),
         $6,$7)
       RETURNING id`,
      [op, site, region, JSON.stringify(bands), from, idle.graceMin, idle.capVnd],
    );
    for (const s of idle.steps)
      await q(
        `INSERT INTO idle_fee_steps(tariff_version_id,from_minute,to_minute,vnd_per_minute)
         VALUES($1,$2,$3,$4)`,
        [id, s.fromMinute, s.toMinute, s.vndPerMinute],
      );
    await q(
      "UPDATE tariff_versions SET status='published', published_at=now(), updated_at=now() WHERE id=$1",
      [id],
    );
    for (const b of bands)
      await q(
        `INSERT INTO tariff_periods(operator_id,site_id,region_id,band,time_start,time_end,
           price_per_kwh_vnd,effective_from,days,tariff_version_id)
         VALUES($1,$2,$3,$4,$5::time,$6::time,$7,$8::date,$9::smallint[],$10)`,
        [
          op,
          site,
          region,
          b.band,
          b.time_start,
          b.time_end,
          b.price_per_kwh_vnd,
          from,
          b.days ?? ALL,
          id,
        ],
      );
    return id;
  }

  /**
   * Khung OCPP chiều vào đã ghi `ocpp_message_log` (ADR-0005). Mặc định nhận đúng lúc trụ ghi
   * (`receivedAt = at`); `receivedAt` khác + `replayed` = bản tin phát lại sau khi trụ nối lại.
   */
  async function ocppFrame(
    cpId: number,
    at: Date,
    action: string,
    params: object,
    receivedAt: Date = at,
    replayed = false,
  ): Promise<InboundContext> {
    const messageId = `t253b-${++logId}`;
    const messageLogId = await new OcppMessageLogger(db).log({
      chargePointId: cpId,
      epoch: 1,
      direction: 'in',
      messageType: 2,
      uniqueId: messageId,
      action,
      cpTimestamp: at,
      receivedAt,
      raw: [2, messageId, action, params],
      replayed,
    });
    return {
      identity: `T253B-CP-${cpId}`,
      chargePointId: cpId,
      epoch: 1,
      epochOpenedAt: new Date('2026-12-01T00:00:00+07:00'),
      receivedAt,
      cpTimestamp: at,
      messageId,
      messageLogId,
      replay: replayed
        ? { replayed: true, reason: 'skew' as const, skewS: 0 }
        : { replayed: false, reason: null, skewS: 0 },
    };
  }

  async function snapshotOf(sid: number): Promise<string | null> {
    const rows = await q(
      'SELECT tariff_version_id::text AS v FROM session_tariff_snapshots WHERE session_id=$1',
      [sid],
    );
    return rows[0]?.v ?? null;
  }

  async function withClient<T>(fn: (c: PoolClient) => Promise<T>) {
    const c = await db.$client.connect();
    try {
      return await fn(c);
    } finally {
      c.release();
    }
  }
  /** Giá các cửa sổ mà quyết toán thấy cho trạm `site` (null = trạm chưa gán) trong một ngày VN. */
  async function pricesOn(op: string, site: string | null, d: string) {
    const w = await withClient((c) =>
      settlement.tariffWindows(
        c,
        op,
        new Date(`${d}T00:00:00+07:00`),
        new Date(`${d}T23:59:00+07:00`),
        site,
      ),
    );
    return [...new Set(w.map((x) => Number(x.price)))];
  }

  async function staff(key: string, op: string, site: string | null) {
    const hash = await hashChargePointPassword(PASSWORD);
    ids[key] = await one(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,'operator_staff',$3)
       RETURNING id`,
      [`${key}@t253b.test`, key, hash],
    );
    await q(
      "INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,'manager',$3)",
      [ids[key], op, site],
    );
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const dates = (
      await q(
        `SELECT extract(isodow FROM d)::int AS iso,
           to_char(d,'YYYY-MM-DD') AS today, to_char(d+1,'YYYY-MM-DD') AS d1,
           to_char(d+2,'YYYY-MM-DD') AS d2, to_char(d+3,'YYYY-MM-DD') AS d3,
           to_char(d+4,'YYYY-MM-DD') AS d4, to_char(d+5,'YYYY-MM-DD') AS d5
         FROM (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d) x`,
      )
    )[0];
    isoToday = dates.iso;
    for (const k of ['today', 'd1', 'd2', 'd3', 'd4', 'd5']) day[k] = dates[k];

    for (const op of ['OP1', 'OP2', 'OP3'])
      ids[op] = await one(`INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id`, [
        `04002530${op.slice(2)}`,
        `T253b ${op}`,
      ]);
    for (const r of ['R1', 'R2', 'R3', 'R_OLD'])
      ids[r] = await one(`INSERT INTO regions(code,name) VALUES($1,$2) RETURNING id`, [
        `T253B-${r}`,
        `Khu ${r}`,
      ]);
    // OP1: S1 và S4 ở R1, S2 ở R2, S3 khu vực riêng không có giá.
    for (const [s, op, r] of [
      ['S1', 'OP1', 'R1'],
      ['S2', 'OP1', 'R2'],
      ['S3', 'OP1', null],
      ['S4', 'OP1', 'R1'],
      ['E1', 'OP2', null],
      ['A1', 'OP3', 'R1'],
      ['A2', 'OP3', 'R2'],
    ] as const)
      ids[s] = await one(
        `INSERT INTO sites(site_code,operator_id,site_name,region_id) VALUES($1,$2,$3,$4) RETURNING id`,
        [`T253B-${s}`, ids[op], `Trạm ${s}`, r ? ids[r] : null],
      );
    await q('UPDATE regions SET archived_at=now(), updated_at=now() WHERE id=$1', [ids['R_OLD']]);

    // Bảng chọn giá (OP1).
    await version(ids['OP1']!, {}, '2026-01-01', [flat(1000)]);
    await version(ids['OP1']!, { region: ids['R1'] }, '2026-01-01', [flat(2222)]);
    await version(ids['OP1']!, { site: ids['S1'] }, '2026-01-01', [flat(3000)]);
    await version(ids['OP1']!, { region: ids['R2'] }, '2026-01-01', [
      flat(2500, [1, 2, 3, 4, 5, 6]),
      flat(2000, [7]),
    ]);
    // Quyết toán (OP2): giá chung khung EVN.
    ids['V_OP2'] = await version(ids['OP2']!, {}, '2026-01-01', evnApi());

    const hash = await hashChargePointPassword(PASSWORD);
    ids['admin'] = await one(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES('admin@t253b.test','A','admin',$1)
       RETURNING id`,
      [hash],
    );
    await q('INSERT INTO admins(user_id) VALUES($1)', [ids['admin']]);
    await staff('a1', ids['OP3']!, ids['A1']!);
    await staff('e1', ids['OP2']!, ids['E1']!);

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
      // Một mẫu mỗi giờ là đủ: không có "khe hở" chuỗi số đo trong phiên 1 giờ.
      meterValueSampleIntervalS: 3600,
    };
    settlement = new ChargeSettlementService(
      db,
      new CreditLedgerService(db),
      new LoyaltyService(POLICY),
      POLICY,
    );
    sessionsService = new SessionsService(
      db,
      new SessionStateMachine(),
      new ReconciliationService(db, config),
      config,
    );
    unattributed = new UnattributedSessionService(db, settlement);
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['a1', 'admin']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@t253b.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as any).access_token;
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  describe('chọn giá: trạm → khu vực → chung, theo thứ (26/12/2026 thứ Bảy, 27/12 Chủ nhật)', () => {
    it.each([
      ['S1', 3000, 3000],
      ['S2', 2500, 2000],
      ['S3', 1000, 1000],
      ['S4', 2222, 2222],
    ])('%s: thứ Bảy %d, Chủ nhật %d', async (site, sat, sun) => {
      expect(await pricesOn(ids['OP1']!, ids[site]!, '2026-12-26')).toEqual([sat]);
      expect(await pricesOn(ids['OP1']!, ids[site]!, '2026-12-27')).toEqual([sun]);
    });

    it('trạm chưa gán (site null) vẫn ra giá chung', async () => {
      expect(await pricesOn(ids['OP1']!, null, '2026-12-26')).toEqual([1000]);
      expect(await pricesOn(ids['OP1']!, null, '2026-12-27')).toEqual([1000]);
    });

    it('xem trước của tài xế (= giữ tiền) chỉ lấy dòng của thứ hôm nay', async () => {
      const previews = await driverTariffPreviews(db.$client, [ids['S2']!, ids['S4']!]);
      const s2 = previews.get(ids['S2']!)!;
      const expected = isoToday === 7 ? 2000 : 2500;
      expect(s2.max_price_per_kwh_vnd).toBe(expected);
      expect(s2.periods).toEqual([
        { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: expected },
      ]);
      expect(previews.get(ids['S4']!)?.max_price_per_kwh_vnd).toBe(2222);
    });

    it('GET /tariffs của trạm không có giá riêng lấy giá khu vực (source region)', async () => {
      const r = await call(
        'GET',
        `/api/admin/v1/operators/${ids['OP1']}/tariffs?site_id=${ids['S4']}`,
        tokens['admin']!,
      );
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        source: 'region',
        current: {
          periods: [
            { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: 2222 },
          ],
        },
      });
      const s2 = await call(
        'GET',
        `/api/admin/v1/operators/${ids['OP1']}/tariffs?site_id=${ids['S2']}`,
        tokens['admin']!,
      );
      // Khung không đủ 7 thứ thì hiện `days`.
      expect(s2.body.current.periods).toEqual([
        {
          band: 'normal',
          time_start: '00:00',
          time_end: '24:00',
          price_per_kwh_vnd: 2500,
          days: [1, 2, 3, 4, 5, 6],
        },
        {
          band: 'normal',
          time_start: '00:00',
          time_end: '24:00',
          price_per_kwh_vnd: 2000,
          days: [7],
        },
      ]);
      const board = await call(
        'GET',
        `/api/admin/v1/operators/${ids['OP1']}/tariff-plans/current?site_id=${ids['S4']}`,
        tokens['admin']!,
      );
      expect(board.body).toMatchObject({
        source: 'region',
        site: { current: null },
        region: { current: { scope: 'region', region_id: ids['R1'], region_name: 'Khu R1' } },
        default: { current: { scope: 'default' } },
      });
    });
  });

  describe('quyết toán thật theo khung EVN, giờ trụ', () => {
    let cp = 0;
    let meter = 0;
    let n = 0;

    const frame = (at: Date, action: string, params: object) => ocppFrame(cp, at, action, params);

    /** Phiên thật: thẻ lạ, số đo ở các mốc `samples` (Wh cộng dồn), dừng, gán cho tài xế → quyết toán. */
    async function charge(start: string, stop: string, samples: [string, number][], total: number) {
      meter += 100000;
      const idTag = `T253B-UNKNOWN-${++n}`;
      const startAt = new Date(start);
      const req = { connectorId: 1, idTag, meterStart: meter, timestamp: startAt.toISOString() };
      const r = await sessionsService.onStartTransaction(
        req,
        await frame(startAt, 'StartTransaction', req),
      );
      for (const [at, wh] of samples) {
        const sample = {
          connectorId: 1,
          transactionId: r.transactionId,
          meterValue: [
            {
              timestamp: new Date(at).toISOString(),
              sampledValue: [
                {
                  value: String(meter + wh),
                  measurand: 'Energy.Active.Import.Register' as const,
                  unit: 'Wh' as const,
                  context: 'Sample.Periodic' as const,
                },
              ],
            },
          ],
        };
        await sessionsService.onMeterValues(
          sample,
          await frame(new Date(at), 'MeterValues', sample),
        );
      }
      const stopAt = new Date(stop);
      const end = {
        transactionId: r.transactionId,
        meterStop: meter + total,
        timestamp: stopAt.toISOString(),
        reason: 'Local' as const,
      };
      await sessionsService.onStopTransaction(end, await frame(stopAt, 'StopTransaction', end));
      const sid = Number(
        (await q('SELECT id FROM sessions WHERE transaction_no=$1', [r.transactionId]))[0].id,
      );
      const assigned = await unattributed.assign(
        sid,
        Number(ids['e1']),
        Number(ids['driver']),
        'T253b',
      );
      expect(assigned.settlement).toBe('posted');
      return sid;
    }
    async function result(sid: number) {
      const [s] = await q(
        'SELECT total_cost_vnd::int AS total, priced_clock FROM sessions WHERE id=$1',
        [sid],
      );
      const segments = await q(
        `SELECT tp.band::text AS band, tp.price_per_kwh_vnd::int AS price, sts.energy_wh::int AS wh,
           sts.amount_vnd::int AS vnd
         FROM session_tariff_segments sts JOIN tariff_periods tp ON tp.id=sts.tariff_period_id
         WHERE sts.session_id=$1 ORDER BY sts.segment_start`,
        [sid],
      );
      return { ...s, segments };
    }

    beforeAll(async () => {
      cp = Number(
        await one(
          `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle)
           VALUES('T253B-CP','PM-D1-HCM-0253',$1,'in_service') RETURNING id`,
          [ids['E1']],
        ),
      );
      await q(
        "INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,'2026-12-01T00:00:00+07:00')",
        [cp],
      );
      await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)', [cp]);
      ids['driver'] = await one(
        "INSERT INTO users(email,full_name,role) VALUES('driver@t253b.test','D','driver') RETURNING id",
      );
      await q(
        "INSERT INTO drivers(user_id,consent_version,consent_given_at) VALUES($1,'t',now())",
        [ids['driver']],
      );
      await q(
        "INSERT INTO credit_accounts(driver_id,status,balance_vnd) VALUES($1,'active',1000000)",
        [ids['driver']],
      );
    });

    it('thứ Bảy 19/12/2026 17:00–18:00: 6 kWh bình thường + 4 kWh cao điểm = 61 000 đ', async () => {
      const sid = await charge(
        '2026-12-19T17:00:00+07:00',
        '2026-12-19T18:00:00+07:00',
        [
          ['2026-12-19T17:15:00+07:00', 3000],
          ['2026-12-19T17:30:00+07:00', 6000],
          ['2026-12-19T17:45:00+07:00', 8000],
        ],
        10000,
      );
      expect(await snapshotOf(sid)).toBe(ids['V_OP2']);
      expect(await result(sid)).toEqual({
        total: 61000,
        priced_clock: 'cp',
        segments: [
          { band: 'normal', price: 5500, wh: 6000, vnd: 33000 },
          { band: 'peak', price: 7000, wh: 4000, vnd: 28000 },
        ],
      });
    });

    it('Chủ nhật 20/12/2026 18:00–19:00: không có cao điểm, 10 kWh × 5 500 = 55 000 đ', async () => {
      const sid = await charge(
        '2026-12-20T18:00:00+07:00',
        '2026-12-20T19:00:00+07:00',
        [['2026-12-20T18:30:00+07:00', 5000]],
        10000,
      );
      expect(await snapshotOf(sid)).toBe(ids['V_OP2']);
      expect(await result(sid)).toEqual({
        total: 55000,
        priced_clock: 'cp',
        segments: [{ band: 'normal', price: 5500, wh: 10000, vnd: 55000 }],
      });
    });
  });

  describe('lưu phiên bản giá vào phiên (session_tariff_snapshots)', () => {
    const CUSTOM: IdleFeeSchedule = {
      graceMin: 15,
      capVnd: 300000,
      steps: [
        { fromMinute: 16, toMinute: 45, vndPerMinute: 1500 },
        { fromMinute: 46, toMinute: null, vndPerMinute: 3000 },
      ],
    };
    const cps: Record<string, number> = {};
    let n = 0;

    /** StartTransaction bằng thẻ lạ (phiên unattributed); trả id phiên và cờ trùng. */
    async function start(
      cpKey: string,
      at: Date,
      opts: { receivedAt?: Date; replayed?: boolean; idTag?: string } = {},
    ) {
      const req = {
        connectorId: 1,
        idTag: opts.idTag ?? `T253B-SNAP-${++n}`,
        meterStart: 0,
        timestamp: at.toISOString(),
      };
      const r = await sessionsService.onStartTransaction(
        req,
        await ocppFrame(cps[cpKey]!, at, 'StartTransaction', req, opts.receivedAt, opts.replayed),
      );
      const [row] = await q('SELECT id, payment_mode FROM sessions WHERE transaction_no=$1', [
        r.transactionId,
      ]);
      return { sid: Number(row.id), paymentMode: row.payment_mode, req, duplicate: r.duplicate };
    }

    beforeAll(async () => {
      // OP4: trạm Z1 có giá chung kèm biểu phí riêng; OP5: trạm Z2 không có giá nào.
      for (const op of ['OP4', 'OP5'])
        ids[op] = await one(
          `INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id`,
          [`04002530${op.slice(2)}`, `T253b ${op}`],
        );
      for (const [s, op, code] of [
        ['Z1', 'OP4', '0254'],
        ['Z2', 'OP5', '0255'],
      ] as const) {
        ids[s] = await one(
          `INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id`,
          [`T253B-${s}`, ids[op], `Trạm ${s}`],
        );
        cps[s] = Number(
          await one(
            `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle)
             VALUES($1,$2,$3,'in_service') RETURNING id`,
            [`T253B-CP-${s}`, `PM-D1-HCM-${code}`, ids[s]],
          ),
        );
        await q(
          "INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,'2026-12-01T00:00:00+07:00')",
          [cps[s]],
        );
        await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)', [cps[s]]);
      }
      ids['V_OP4_1'] = await version(ids['OP4']!, {}, '2026-01-01', [flat(1000)], CUSTOM);
    });

    it('StartTransaction ghi đúng một dòng (phiên unattributed); bản tin trùng không ghi thêm', async () => {
      const at = new Date();
      const first = await start('Z1', at, { idTag: 'T253B-SNAP-DUP' });
      expect(first.paymentMode).toBe('unattributed');
      expect(await snapshotOf(first.sid)).toBe(ids['V_OP4_1']);
      const again = await start('Z1', at, { idTag: 'T253B-SNAP-DUP' });
      expect(again.duplicate).toBe(true);
      expect(again.sid).toBe(first.sid);
      expect(
        await q('SELECT count(*)::int AS n FROM session_tariff_snapshots WHERE session_id=$1', [
          first.sid,
        ]),
      ).toEqual([{ n: 1 }]);
    });

    it('đổi giá chung trong ngày sau khi phiên bắt đầu: phiên giữ bản cũ, phiên sau lấy bản mới', async () => {
      const before = await start('Z1', new Date());
      ids['V_OP4_2'] = await version(ids['OP4']!, {}, day['today']!, [flat(2000)]);
      expect(await snapshotOf(before.sid)).toBe(ids['V_OP4_1']);
      const after = await start('Z1', new Date());
      expect(await snapshotOf(after.sid)).toBe(ids['V_OP4_2']);
    });

    it('bản tin phát lại lấy ngày của giờ trụ (cpStartedAt), không phải lúc CSMS nhận', async () => {
      const replay = await start('Z1', new Date('2026-12-05T10:00:00+07:00'), {
        receivedAt: new Date(),
        replayed: true,
      });
      expect(await snapshotOf(replay.sid)).toBe(ids['V_OP4_1']);
    });

    it('trạm không có giá vẫn bắt đầu được và không có dòng snapshot', async () => {
      const s = await start('Z2', new Date());
      expect(s.sid).toBeGreaterThan(0);
      expect(await snapshotOf(s.sid)).toBeNull();
      expect(await withClient((c) => loadSessionIdleSchedule(c, s.sid))).toBeNull();
    });

    it('loadSessionIdleSchedule trả đúng biểu phí của phiên bản đã lưu', async () => {
      const s = await start('Z1', new Date('2026-12-05T10:00:00+07:00'), {
        receivedAt: new Date(),
        replayed: true,
      });
      expect(await withClient((c) => loadSessionIdleSchedule(c, s.sid))).toEqual({
        schedule: CUSTOM,
        onAc: true,
      });
    });
  });

  describe('API biểu giá', () => {
    const admin = (path: string) => `/api/admin/v1/operators/${ids['OP3']}/tariff-plans${path}`;
    const mine = (path: string) => `/api/operator/v1/tariff-plans${path}`;
    const create = (body: object) => call('POST', admin(''), tokens['admin']!, body);
    const CUSTOM = {
      grace_min: 5,
      cap_vnd: 50000,
      on_ac: false,
      steps: [
        { from_minute: 6, to_minute: 30, vnd_per_minute: 500 },
        { from_minute: 31, to_minute: null, vnd_per_minute: 1500 },
      ],
    };
    const DEFAULT_FEE = {
      grace_min: 10,
      cap_vnd: 1000000,
      on_ac: true,
      steps: [
        { from_minute: 11, to_minute: 60, vnd_per_minute: 1000 },
        { from_minute: 61, to_minute: 120, vnd_per_minute: 2000 },
        { from_minute: 121, to_minute: null, vnd_per_minute: 4000 },
      ],
    };

    it('khung theo thứ: mỗi thứ phủ đủ → 201, lưu days tăng dần; hở riêng Chủ nhật → 400', async () => {
      const periods = evnApi().map((p) => ({ ...p, days: [...p.days!].reverse() }));
      const r = await create({ effective_from: day['d1'], periods });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({
        scope: 'default',
        version_no: 1,
        region_id: null,
        region_name: null,
        idle_fee: DEFAULT_FEE,
      });
      // Sắp theo giờ bắt đầu rồi thứ đầu tiên.
      expect(
        r.body.periods.map((p: Band) => `${p.band} ${p.time_start} ${p.days!.join('')}`),
      ).toEqual([
        'off_peak 00:00 1234567',
        'normal 06:00 123456',
        'normal 06:00 7',
        'peak 17:30 123456',
        'normal 22:30 123456',
      ]);
      expect(
        await q(
          'SELECT DISTINCT days FROM tariff_periods WHERE tariff_version_id=$1 ORDER BY days',
          [r.body.id],
        ),
      ).toEqual([{ days: [1, 2, 3, 4, 5, 6] }, { days: [1, 2, 3, 4, 5, 6, 7] }, { days: [7] }]);
      const noSunday = evnApi().filter((p) => p.days!.join() !== '7');
      expect((await create({ effective_from: day['d2'], periods: noSunday })).body.error).toBe(
        'tariff_gap_or_overlap',
      );
    });

    it.each([
      ['trùng thứ', [1, 1, 2, 3, 4, 5, 6, 7]],
      ['thứ 8', [8]],
      ['rỗng', []],
      ['không phải số', ['T2']],
    ])('days sai (%s) → 400 invalid_input', async (_n, days) => {
      const r = await create({ effective_from: day['d2'], periods: [{ ...flat(1), days }] });
      expect([r.status, r.body.error]).toEqual([400, 'invalid_input']);
    });

    it('region_id và idle_fee chỉ Admin: Operator gửi → 403; cả site lẫn region → 400; khu vực không có / lưu trữ → 404', async () => {
      const body = { effective_from: day['d2'], periods: [flat(5000)] };
      for (const extra of [{ region_id: ids['R1'] }, { idle_fee: CUSTOM }, { region_id: null }]) {
        const r = await call('POST', mine(''), tokens['a1']!, { ...body, ...extra });
        expect([r.status, r.body.error]).toEqual([403, 'forbidden']);
      }
      expect(
        (
          await call('POST', mine('/use-default'), tokens['a1']!, {
            region_id: ids['R1'],
            effective_from: day['d2'],
          })
        ).status,
      ).toBe(403);
      expect((await create({ ...body, site_id: ids['A1'], region_id: ids['R1'] })).body.error).toBe(
        'invalid_input',
      );
      for (const region of [ids['R_OLD'], '999999']) {
        const r = await create({ ...body, region_id: region });
        expect([r.status, r.body.error]).toEqual([404, 'region_not_found']);
      }
      expect(
        (await create({ ...body, region_id: ids['R1'], effective_from: day['today'] })).body.error,
      ).toBe('effective_from_in_past');
      for (const idle_fee of [
        { ...CUSTOM, grace_min: -1 },
        { ...CUSTOM, steps: [] },
        { ...CUSTOM, steps: [{ from_minute: 6, to_minute: 30, vnd_per_minute: 1 }] },
        { ...CUSTOM, extra: 1 },
        'mien phi',
        // Quá 100 000 phút: hợp lệ với checkIdleFeeSchedule nhưng vượt cột integer → 400, không 500.
        {
          ...CUSTOM,
          grace_min: 3_000_000_000,
          steps: [{ from_minute: 1, to_minute: null, vnd_per_minute: 500 }],
        },
        {
          ...CUSTOM,
          steps: [
            { from_minute: 6, to_minute: 100_000, vnd_per_minute: 500 },
            { from_minute: 100_001, to_minute: null, vnd_per_minute: 1500 },
          ],
        },
        {
          ...CUSTOM,
          steps: [
            { from_minute: 6, to_minute: 3_000_000_000, vnd_per_minute: 500 },
            { from_minute: 3_000_000_001, to_minute: null, vnd_per_minute: 1500 },
          ],
        },
      ])
        expect((await create({ ...body, idle_fee })).body.error).toBe('invalid_idle_fee');
      expect(
        await q('SELECT count(*)::int AS n FROM tariff_versions WHERE operator_id=$1', [
          ids['OP3'],
        ]),
      ).toEqual([{ n: 1 }]);
    });

    it('giá khu vực không đóng hay thay giá chung cùng ngày, và ngược lại', async () => {
      const def = await create({ effective_from: day['d3'], periods: [flat(3333)] });
      const reg = await create({
        effective_from: day['d3'],
        region_id: ids['R1'],
        periods: [flat(4444)],
        idle_fee: CUSTOM,
      });
      expect([def.status, reg.status]).toEqual([201, 201]);
      expect(reg.body).toMatchObject({
        scope: 'region',
        version_no: 1,
        region_id: ids['R1'],
        region_name: 'Khu R1',
        site_id: null,
        idle_fee: CUSTOM,
      });
      const def2 = await create({ effective_from: day['d3'], periods: [flat(3334)] });
      const get = async (id: string) => (await call('GET', admin(`/${id}`), tokens['admin']!)).body;
      expect(await get(def.body.id)).toMatchObject({
        state: 'replaced',
        replaced_by: def2.body.id,
      });
      expect(await get(reg.body.id)).toMatchObject({ state: 'upcoming', replaced_at: null });
      const reg2 = await create({
        effective_from: day['d4'],
        region_id: ids['R1'],
        periods: [flat(4445)],
      });
      expect(await get(def2.body.id)).toMatchObject({ state: 'upcoming', effective_to: null });
      expect(await get(reg.body.id)).toMatchObject({ effective_to: day['d3'] });
      // Bỏ trống idle_fee: chép từ bản khu vực đang áp ngày bắt đầu, không phải từ giá chung.
      expect(reg2.body).toMatchObject({ version_no: 2, idle_fee: CUSTOM });
      // Tạo giá chung không chép từ khu vực.
      const def3 = await create({ effective_from: day['d4'], periods: [flat(3335)] });
      expect(def3.body.idle_fee).toEqual(DEFAULT_FEE);
      const list = await call('GET', admin('?scope=region'), tokens['admin']!);
      expect(list.body.items.map((p: { id: string }) => p.id)).toEqual([reg2.body.id, reg.body.id]);
      ids['regR1'] = reg2.body.id;
    });

    it('bản sắp áp có biểu phí riêng bị thay cùng ngày, idle_fee bỏ trống → giữ biểu phí của bản bị thay', async () => {
      const first = await create({
        effective_from: day['d5'],
        site_id: ids['A1'],
        periods: [flat(6000)],
        idle_fee: CUSTOM,
      });
      const again = await create({
        effective_from: day['d5'],
        site_id: ids['A1'],
        periods: [flat(6100)],
      });
      expect(again.status).toBe(201);
      expect(again.body).toMatchObject({ scope: 'site', version_no: 2, idle_fee: CUSTOM });
      expect((await call('GET', admin(`/${first.body.id}`), tokens['admin']!)).body).toMatchObject({
        state: 'replaced',
        replaced_by: again.body.id,
      });
      // A2 chưa có giá riêng, khu vực R2 chưa có giá → chép từ giá chung đang áp ngày d4.
      const site2 = await create({
        effective_from: day['d4'],
        site_id: ids['A2'],
        periods: [flat(6200)],
      });
      expect(site2.body.idle_fee).toEqual(DEFAULT_FEE);
    });

    it('Operator thấy giá trạm mình, khu vực của trạm mình và giá chung; khu vực khác → 404', async () => {
      const r2 = await create({
        effective_from: day['d2'],
        region_id: ids['R2'],
        periods: [flat(7000)],
      });
      expect(r2.status).toBe(201);
      expect((await call('GET', mine(`/${r2.body.id}`), tokens['a1']!)).status).toBe(404);
      expect((await call('GET', mine(`/${ids['regR1']}`), tokens['a1']!)).status).toBe(200);
      const list = (await call('GET', mine('?page_size=100'), tokens['a1']!)).body.items as {
        id: string;
        scope: string;
        region_id: string | null;
        site_id: string | null;
      }[];
      expect(list.some((p) => p.id === r2.body.id)).toBe(false);
      expect([...new Set(list.map((p) => p.scope))].sort()).toEqual(['default', 'region', 'site']);
      expect(list.every((p) => p.site_id === null || p.site_id === ids['A1'])).toBe(true);
      expect(list.every((p) => p.region_id === null || p.region_id === ids['R1'])).toBe(true);
      const board = (await call('GET', mine('/current'), tokens['a1']!)).body;
      expect(board.region).toMatchObject({ current: null });
      expect(board.region.upcoming.map((p: { id: string }) => p.id)).toContain(ids['regR1']);
    });

    it('use-default với region_id: khu vực bỏ giá riêng từ ngày đó; trả bảng của khu vực, site null', async () => {
      // R1 có bản từ d3 (đã kết thúc d3) và bản từ d4 (regR1). Bỏ giá riêng từ d4: bản d4 bị thay.
      const r = await call('POST', admin('/use-default'), tokens['admin']!, {
        region_id: ids['R1'],
        effective_from: day['d4'],
      });
      expect(r.status).toBe(200);
      expect(r.body.site).toBeNull();
      expect(r.body.region.current).toBeNull();
      expect(r.body.region.upcoming).toHaveLength(1);
      expect(r.body.region.upcoming[0]).toMatchObject({
        scope: 'region',
        region_id: ids['R1'],
        effective_from: day['d3'],
        effective_to: day['d3'],
      });
      expect(r.body.default.upcoming.length).toBeGreaterThan(0);
      expect((await call('GET', admin(`/${ids['regR1']}`), tokens['admin']!)).body).toMatchObject({
        state: 'replaced',
        replaced_by: null,
      });
      expect(
        (
          await call('POST', admin('/use-default'), tokens['admin']!, {
            region_id: ids['R1'],
            site_id: ids['A1'],
            effective_from: day['d4'],
          })
        ).status,
      ).toBe(400);
    });
  });
});
