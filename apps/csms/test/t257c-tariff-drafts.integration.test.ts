/**
 * T257 phần C (FR-24, BR-P65, BR-P69, ADR-0029) trên Postgres thật, qua HTTP thật:
 * Admin lưu giá nháp, sửa, xoá, công bố thành phiên bản; nháp không ảnh hưởng tính tiền; bản đã
 * công bố không sửa được; công bố đi cùng đường với POST /tariff-plans (`placeVersion`).
 *
 * Mỗi nhóm ca dựng đơn vị riêng (`newOp`) nên không đụng nhau. Ngày tính từ hôm nay (giờ VN).
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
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
import { SessionStateMachine } from '../src/sessions/session-state-machine.js';
import { SessionsService } from '../src/sessions/sessions.service.js';
import { evnBands, type IsoWeekday } from '../src/sessions/tariff-bands.js';
import { driverTariffPreviews } from '../src/sessions/tariff-preview.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t257c-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't257c', audience: 'dashboard' };
const DRIVER = { secret: new Uint8Array(randomBytes(32)), issuer: 'mb03', audience: 'app' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50000,
  cutoffReserveVnd: 10000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600000,
};
const ALL: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
const V = '/api/admin/v1/tariff-versions';

interface Band {
  band: 'off_peak' | 'normal' | 'peak';
  time_start: string;
  time_end: string;
  price_per_kwh_vnd: number;
  days?: IsoWeekday[];
}
const flat = (price: number): Band[] => [
  { band: 'normal', time_start: '00:00', time_end: '24:00', price_per_kwh_vnd: price, days: ALL },
];
/** Khung EVN (BR-P66) với giá 4 000 / 5 500 / 7 000 đ/kWh. */
const evnApi = (): Band[] =>
  evnBands({ off_peak: 4000, normal: 5500, peak: 7000 }).map((b) => ({
    band: b.band,
    time_start: b.timeStart,
    time_end: b.timeEnd,
    price_per_kwh_vnd: b.pricePerKwhVnd,
    days: [...b.days],
  }));
/** Thứ tự API lưu và trả khung: giờ bắt đầu, rồi thứ đầu tiên (`parsePeriods`). */
const stored = (ps: Band[]) =>
  [...ps].sort((a, b) => a.time_start.localeCompare(b.time_start) || a.days![0]! - b.days![0]!);
const IDLE_A = {
  grace_min: 5,
  cap_vnd: 50000,
  on_ac: false,
  steps: [{ from_minute: 6, to_minute: null, vnd_per_minute: 700 }],
};
const IDLE_B = {
  grace_min: 20,
  cap_vnd: 90000,
  on_ac: true,
  steps: [
    { from_minute: 21, to_minute: 40, vnd_per_minute: 900 },
    { from_minute: 41, to_minute: null, vnd_per_minute: 1800 },
  ],
};

describeDb('T257c — giá nháp, công bố thành phiên bản', () => {
  let db: Db;
  let server: ConsoleServer;
  let settlement: ChargeSettlementService;
  let sessionsService: SessionsService;
  let base = '';
  let admin = '';
  let adminId = '';
  let staffToken = '';
  const day: Record<string, string> = {};
  let opNo = 0;
  let logId = 0;
  let idTagNo = 0;

  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const one = async (sql: string, params: unknown[] = []) => String((await q(sql, params))[0].id);

  async function call(method: string, path: string, token: string | null, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
  }

  /** Một đơn vị mới với `siteCount` trạm (tên trạm giống nhau giữa các đơn vị để so song sinh). */
  async function newOp(siteCount = 1) {
    const n = ++opNo;
    const op = await one(`INSERT INTO operators(tax_code,legal_name) VALUES($1,$2) RETURNING id`, [
      `04257${String(n).padStart(5, '0')}`,
      `T257c OP${n}`,
    ]);
    const sites: string[] = [];
    for (let i = 1; i <= siteCount; i++)
      sites.push(
        await one(
          `INSERT INTO sites(site_code,operator_id,site_name) VALUES($1,$2,$3) RETURNING id`,
          [`T257C-${n}-${i}`, op, `Trạm ${i}`],
        ),
      );
    return { op, sites };
  }

  /** Một trụ ở trạm `site`, đã nối (epoch 1), một súng. */
  async function chargePoint(site: string) {
    const n = ++opNo;
    const cp = Number(
      await one(
        `INSERT INTO charge_points(serial_number,display_code,site_id,lifecycle)
         VALUES($1,$2,$3,'in_service') RETURNING id`,
        [`T257C-CP-${n}`, `PM-D1-HCM-${7000 + n}`, site],
      ),
    );
    await q(
      "INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at) VALUES($1,1,'2026-12-01T00:00:00+07:00')",
      [cp],
    );
    await q('INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1)', [cp]);
    return cp;
  }

  async function ocppFrame(cpId: number, at: Date, action: string, params: object) {
    const messageId = `t257c-${++logId}`;
    const messageLogId = await new OcppMessageLogger(db).log({
      chargePointId: cpId,
      epoch: 1,
      direction: 'in',
      messageType: 2,
      uniqueId: messageId,
      action,
      cpTimestamp: at,
      receivedAt: at,
      raw: [2, messageId, action, params],
      replayed: false,
    });
    const ctx: InboundContext = {
      identity: `T257C-CP-${cpId}`,
      chargePointId: cpId,
      epoch: 1,
      epochOpenedAt: new Date('2026-12-01T00:00:00+07:00'),
      receivedAt: at,
      cpTimestamp: at,
      messageId,
      messageLogId,
      replay: { replayed: false, reason: null, skewS: 0 },
    };
    return ctx;
  }

  /** StartTransaction bằng thẻ lạ (phiên unattributed); trả id phiên và phiên bản đã lưu. */
  async function startSession(cp: number) {
    const at = new Date();
    const req = { connectorId: 1, idTag: `T257C-TAG-${++idTagNo}`, meterStart: 0 };
    const r = await sessionsService.onStartTransaction(
      { ...req, timestamp: at.toISOString() },
      await ocppFrame(cp, at, 'StartTransaction', { ...req, timestamp: at.toISOString() }),
    );
    const [row] = await q('SELECT id FROM sessions WHERE transaction_no=$1', [r.transactionId]);
    const snap = await q(
      'SELECT tariff_version_id::text AS v FROM session_tariff_snapshots WHERE session_id=$1',
      [row.id],
    );
    return { sid: Number(row.id), version: (snap[0]?.v ?? null) as string | null };
  }

  const plans = (op: string) => `/api/admin/v1/operators/${op}/tariff-plans`;

  async function plan(op: string, site: string | null, from: string, periods: Band[], extra = {}) {
    const r = await call('POST', plans(op), admin, {
      ...(site ? { site_id: site } : {}),
      effective_from: from,
      periods,
      ...extra,
    });
    expect(r.status).toBe(201);
    return r.body;
  }

  async function draft(op: string, site: string | null, from: string, periods: Band[]) {
    const r = await call('POST', V, admin, {
      operator_id: op,
      ...(site ? { site_id: site } : {}),
      effective_from: from,
      periods,
    });
    expect(r.status).toBe(201);
    return r.body;
  }

  const publish = (id: string, body: object = {}) =>
    call('POST', `${V}/${id}/publish`, admin, body);

  /** Mọi dòng giá của đơn vị (không id, không giờ ghi), kèm số phiên bản sinh ra nó. */
  async function periodsOf(op: string) {
    return q(
      `SELECT (SELECT s.site_name FROM sites s WHERE s.id=tp.site_id) AS site, tp.band::text AS band,
         to_char(tp.time_start,'HH24:MI') AS ts, to_char(tp.time_end,'HH24:MI') AS te,
         tp.price_per_kwh_vnd::int AS price, to_char(tp.effective_from,'YYYY-MM-DD') AS ef,
         to_char(tp.effective_to,'YYYY-MM-DD') AS et, tp.days,
         (SELECT v.version_no FROM tariff_versions v WHERE v.id=tp.tariff_version_id) AS vno
       FROM tariff_periods tp WHERE tp.operator_id=$1
       ORDER BY site NULLS FIRST, tp.effective_from, tp.time_start, tp.days[1]`,
      [op],
    );
  }

  /** Các phiên bản đã công bố / bị thay của đơn vị, so được giữa hai đơn vị song sinh. */
  async function versionsOf(op: string) {
    return q(
      `SELECT (SELECT s.site_name FROM sites s WHERE s.id=v.site_id) AS site, v.version_no, v.status,
         to_char(v.effective_from,'YYYY-MM-DD') AS ef, v.periods,
         (SELECT r.version_no FROM tariff_versions r WHERE r.id=v.replaced_by) AS replaced_by_no
       FROM tariff_versions v WHERE v.operator_id=$1 AND v.status<>'draft'
       ORDER BY site NULLS FIRST, v.version_no`,
      [op],
    );
  }

  async function rawVersion(id: string) {
    return (
      await q(
        `SELECT version_no, status, periods, to_char(effective_from,'YYYY-MM-DD') AS ef, updated_at,
           published_at, published_by FROM tariff_versions WHERE id=$1`,
        [id],
      )
    )[0];
  }

  /** Giá các cửa sổ mà quyết toán thấy cho trạm `site` (null = trạm chưa gán) hôm nay. */
  async function pricesToday(op: string, site: string | null) {
    const c = await db.$client.connect();
    try {
      const w = await settlement.tariffWindows(
        c,
        op,
        new Date(`${day['today']}T00:00:00+07:00`),
        new Date(`${day['today']}T23:59:00+07:00`),
        site,
      );
      return w.map((x: any) => [x.id, String(x.starts), String(x.ends), Number(x.price)]);
    } finally {
      c.release();
    }
  }

  /** Mọi thứ tính tiền và hiện giá đọc được của đơn vị. */
  async function billingView(op: string, sites: string[]) {
    const boards = [];
    for (const s of [null, ...sites])
      boards.push(
        (await call('GET', `${plans(op)}/current${s ? `?site_id=${s}` : ''}`, admin)).body,
      );
    const windows = [];
    for (const s of [null, ...sites]) windows.push(await pricesToday(op, s));
    return {
      periods: await periodsOf(op),
      versions: await versionsOf(op),
      windows,
      previews: [...(await driverTariffPreviews(db.$client, sites)).entries()],
      list: (await call('GET', plans(op), admin)).body,
      boards,
    };
  }

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    const dates = (
      await q(
        `SELECT to_char(d-1,'YYYY-MM-DD') AS yesterday, to_char(d,'YYYY-MM-DD') AS today,
           to_char(d+1,'YYYY-MM-DD') AS d1, to_char(d+2,'YYYY-MM-DD') AS d2,
           to_char(d+3,'YYYY-MM-DD') AS d3, to_char(d+4,'YYYY-MM-DD') AS d4,
           to_char(d+5,'YYYY-MM-DD') AS d5
         FROM (SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d) x`,
      )
    )[0];
    Object.assign(day, dates);

    const hash = await hashChargePointPassword(PASSWORD);
    adminId = await one(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES('admin@t257c.test','A','admin',$1)
       RETURNING id`,
      [hash],
    );
    await q('INSERT INTO admins(user_id) VALUES($1)', [adminId]);
    // Tài khoản Operator (quản lý trạm của một đơn vị riêng).
    const staffOp = await newOp();
    const staffId = await one(
      `INSERT INTO users(email,full_name,role,password_hash) VALUES('o1@t257c.test','O','operator_staff',$1)
       RETURNING id`,
      [hash],
    );
    await q(
      "INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,'manager',$3)",
      [staffId, staffOp.op, staffOp.sites[0]],
    );

    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
      driverApi: { ...DRIVER, devAuth: false },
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
    const registry = new ConnectionRegistry(db);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const [email, set] of [
      ['admin@t257c.test', (t: string) => (admin = t)],
      ['o1@t257c.test', (t: string) => (staffToken = t)],
    ] as const) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      set(((await r.json()) as any).access_token);
    }
  });
  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('TC-F19-01 (công bố): nháp khung EVN 4 000 / 5 500 / 7 000 → phiên bản mới, đúng số, người công bố, dòng giá, hiện ở lịch sử và bảng đang áp', async () => {
    const { op } = await newOp();
    await plan(op, null, day['today']!, flat(3000));
    const d = await draft(op, null, day['d1']!, evnApi());
    expect(d).toMatchObject({ status: 'draft', version_no: null, scope: 'default', site_id: null });
    expect(d.periods).toEqual(stored(evnApi()));

    const r = await publish(d.id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      id: d.id,
      version_no: 2,
      scope: 'default',
      state: 'upcoming',
      effective_from: day['d1'],
    });
    expect(r.body.periods).toEqual(stored(evnApi()));
    expect(r.body.idle_fee).toBeDefined();
    const raw = await rawVersion(d.id);
    expect(raw).toMatchObject({ version_no: 2, status: 'published' });
    expect(String(raw.published_by)).toBe(adminId);
    expect(raw.published_at).not.toBeNull();

    const rows = (await periodsOf(op)).filter((p) => p.vno === 2);
    const key = (x: unknown[]) => JSON.stringify(x);
    expect(rows.map((p) => key([p.band, p.ts, p.te, p.price, p.days, p.ef, p.et])).sort()).toEqual(
      evnApi()
        .map((b) =>
          key([b.band, b.time_start, b.time_end, b.price_per_kwh_vnd, b.days, day['d1'], null]),
        )
        .sort(),
    );
    // Bản cũ kết thúc hôm nay.
    expect((await periodsOf(op)).filter((p) => p.vno === 1).map((p) => p.et)).toEqual([
      day['today'],
    ]);

    const list = await call('GET', plans(op), admin);
    expect(list.body.items.map((x: any) => [x.id, x.version_no, x.state])).toContainEqual([
      d.id,
      2,
      'upcoming',
    ]);
    const board = await call('GET', `${plans(op)}/current`, admin);
    expect(board.body.default.upcoming.map((x: any) => x.id)).toEqual([d.id]);
    // GET chi tiết sau khi công bố: có số, có người công bố; không còn trong danh sách nháp.
    const got = await call('GET', `${V}/${d.id}`, admin);
    expect(got.body).toMatchObject({ status: 'published', version_no: 2 });
    expect(got.body.published_by).toEqual({ id: adminId, full_name: 'A' });
    expect((await call('GET', `${V}?operator_id=${op}`, admin)).body.total).toBe(0);

    // Công bố có hiệu lực hôm nay → hiện ngay ở bảng đang áp.
    const today = await draft(op, null, day['today']!, flat(3300));
    expect((await publish(today.id)).status).toBe(200);
    const now = await call('GET', `${plans(op)}/current`, admin);
    expect(now.body.default.current).toMatchObject({ id: today.id, version_no: 3 });
  });

  it('TC-F19-06: nháp D1, Operator gọi publish và mọi route giá nháp → 403; nháp vẫn là nháp, tiền không đổi', async () => {
    const { op, sites } = await newOp();
    const cp = await chargePoint(sites[0]!);
    await plan(op, null, day['today']!, flat(2000));
    const d1 = await draft(op, null, day['today']!, flat(9000));
    const before = await billingView(op, sites);
    const raw = await rawVersion(d1.id);

    for (const [method, path, body] of [
      ['POST', `${V}/${d1.id}/publish`, {}],
      ['GET', V, undefined],
      ['POST', V, { operator_id: op, effective_from: day['d1'], periods: flat(1) }],
      ['GET', `${V}/${d1.id}`, undefined],
      ['PUT', `${V}/${d1.id}`, { effective_from: day['d1'], periods: flat(1) }],
      ['DELETE', `${V}/${d1.id}`, undefined],
    ] as const) {
      const r = await call(method, path, staffToken, body);
      expect([method, path, r.status]).toEqual([method, path, 403]);
    }
    expect(await rawVersion(d1.id)).toEqual(raw);
    expect(await billingView(op, sites)).toEqual(before);
    const s = await startSession(cp);
    expect(s.version).toBe(before.boards[0].default.current.id);
  });

  it('TC-F19-07: V3 đã công bố → PUT, DELETE, publish lần hai đều 409 tariff_version_immutable, nội dung không đổi; bản retired cũng vậy', async () => {
    const { op } = await newOp();
    await plan(op, null, day['d1']!, flat(1000));
    await plan(op, null, day['d2']!, flat(2000));
    const d = await draft(op, null, day['d3']!, flat(3000));
    expect((await publish(d.id)).body.version_no).toBe(3);
    const v3 = d.id;
    const v4 = (await plan(op, null, day['d4']!, flat(4000))).id;
    // V4 bị thay cùng ngày → retired.
    await plan(op, null, day['d4']!, flat(4500));
    expect((await rawVersion(v4)).status).toBe('retired');

    for (const id of [v3, v4]) {
      const raw = await rawVersion(id);
      const periods = await periodsOf(op);
      for (const [method, path, body] of [
        ['PUT', `${V}/${id}`, { effective_from: day['d5'], periods: flat(1) }],
        ['PUT', `${V}/${id}`, { khong_hop_le: true }],
        ['DELETE', `${V}/${id}`, undefined],
        ['POST', `${V}/${id}/publish`, {}],
        ['POST', `${V}/${id}/publish`, { effective_from: 'sai' }],
      ] as const) {
        const r = await call(method, path, admin, body);
        expect([method, r.status, r.body]).toEqual([
          method,
          409,
          expect.objectContaining({ error: 'tariff_version_immutable' }),
        ]);
      }
      expect(await rawVersion(id)).toEqual(raw);
      expect(await periodsOf(op)).toEqual(periods);
    }
  });

  it('nháp không ảnh hưởng tính tiền: tạo, sửa, xoá nháp (giá chung và giá trạm, ngày dự kiến hôm nay) → dòng giá, giá tài xế, quyết toán, snapshot, lịch sử, bảng đang áp giữ nguyên', async () => {
    const { op, sites } = await newOp(2);
    const cp = await chargePoint(sites[0]!);
    await plan(op, null, day['today']!, evnApi());
    await plan(op, sites[1]!, day['d1']!, flat(3000));
    const before = await billingView(op, sites);
    const priced = await startSession(cp);

    const a = await draft(op, null, day['today']!, flat(100));
    const b = await draft(op, sites[0]!, day['today']!, flat(200));
    const c = await draft(op, sites[1]!, day['today']!, flat(300));
    expect(await billingView(op, sites)).toEqual(before);
    for (const id of [a.id, b.id, c.id]) {
      const r = await call('PUT', `${V}/${id}`, admin, {
        effective_from: day['today'],
        periods: flat(50_000),
      });
      expect(r.status).toBe(200);
    }
    expect(await billingView(op, sites)).toEqual(before);
    expect((await call('DELETE', `${V}/${b.id}`, admin)).status).toBe(204);
    expect(await billingView(op, sites)).toEqual(before);
    const after = await startSession(cp);
    expect(after.version).toBe(priced.version);
    expect(after.version).toBe(before.boards[0].default.current.id);
    // Nháp không có dòng giá nào.
    expect(
      await q(
        'SELECT count(*)::int AS n FROM tariff_periods WHERE tariff_version_id = ANY($1::bigint[])',
        [[a.id, c.id]],
      ),
    ).toEqual([{ n: 0 }]);
  });

  it('có nháp cùng phạm vi, cùng ngày: tạo giá trực tiếp vẫn đúng, nháp không bị đụng; công bố nháp sau đó thay bản trực tiếp', async () => {
    const { op, sites } = await newOp();
    const dd = await draft(op, null, day['d2']!, flat(1111));
    const ds = await draft(op, sites[0]!, day['d2']!, flat(2222));
    const rawD = await rawVersion(dd.id);
    const rawS = await rawVersion(ds.id);
    const direct = await plan(op, null, day['d2']!, flat(1500));
    const directSite = await plan(op, sites[0]!, day['d2']!, flat(2500));
    expect([direct.version_no, directSite.version_no]).toEqual([1, 1]);
    expect(await rawVersion(dd.id)).toEqual(rawD);
    expect(await rawVersion(ds.id)).toEqual(rawS);
    expect(rawD.version_no).toBeLessThan(0);

    const r = await publish(dd.id);
    expect(r.status).toBe(200);
    expect(r.body.version_no).toBe(2);
    const rows = await versionsOf(op);
    expect(rows.filter((x) => x.site === null).map((x) => [x.version_no, x.status])).toEqual([
      [1, 'retired'],
      [2, 'published'],
    ]);
    expect((await rawVersion(direct.id)).status).toBe('retired');
    expect((await periodsOf(op)).filter((p) => p.site === null).map((p) => p.price)).toEqual([
      1111,
    ]);
  });

  describe('số phiên bản: nháp giữ số âm, số công bố liền nhau', () => {
    it('phạm vi trống có 1 rồi 2 nháp: tạo trực tiếp ra V1, V2; công bố nháp ra số liền sau; xoá nháp không nhảy số', async () => {
      const { op } = await newOp();
      const a = await draft(op, null, day['d3']!, flat(1000));
      expect((await rawVersion(a.id)).version_no).toBe(-1);
      expect((await plan(op, null, day['d1']!, flat(1100))).version_no).toBe(1);
      const b = await draft(op, null, day['d4']!, flat(1200));
      expect((await rawVersion(b.id)).version_no).toBe(-2);
      expect((await plan(op, null, day['d2']!, flat(1300))).version_no).toBe(2);
      expect((await publish(a.id)).body.version_no).toBe(3);
      expect((await call('DELETE', `${V}/${b.id}`, admin)).status).toBe(204);
      expect((await plan(op, null, day['d5']!, flat(1400))).version_no).toBe(4);
      // Nháp mới sau khi xoá không trùng số âm còn lại.
      const c = await draft(op, null, day['d5']!, flat(1500));
      expect((await rawVersion(c.id)).version_no).toBeLessThan(0);
      expect(c.version_no).toBeNull();
      expect((await versionsOf(op)).map((x) => x.version_no)).toEqual([1, 2, 3, 4]);
    });

    it('hai nháp A, B, tạo trực tiếp, công bố B rồi A → số tăng theo thứ tự công bố, không trùng', async () => {
      const { op } = await newOp();
      const a = await draft(op, null, day['d2']!, flat(1000));
      const b = await draft(op, null, day['d3']!, flat(2000));
      expect((await plan(op, null, day['d1']!, flat(500))).version_no).toBe(1);
      expect((await publish(b.id)).body.version_no).toBe(2);
      expect((await publish(a.id)).body.version_no).toBe(3);
      expect((await versionsOf(op)).map((x) => [x.version_no, x.ef])).toEqual([
        [1, day['d1']],
        [2, day['d3']],
        [3, day['d2']],
      ]);
    });

    it('adoptIn gom dòng giá ghi tay khi đang có nháp: ra số dương đúng (phạm vi chỉ có nháp → V1, không phải 0)', async () => {
      const { op, sites } = await newOp();
      await plan(op, null, day['d1']!, flat(1000));
      await draft(op, null, day['d2']!, flat(1100));
      const ds = await draft(op, sites[0]!, day['d2']!, flat(1200));
      for (const site of [null, sites[0]])
        await q(
          `INSERT INTO tariff_periods(operator_id,site_id,band,time_start,time_end,price_per_kwh_vnd,effective_from)
           VALUES($1,$2,'normal','00:00','24:00',777,$3::date)`,
          [op, site, day['d4']],
        );
      expect((await call('GET', plans(op), admin)).status).toBe(200);
      expect((await versionsOf(op)).map((x) => [x.site, x.version_no, x.ef])).toEqual([
        [null, 1, day['d1']],
        [null, 2, day['d4']],
        ['Trạm 1', 1, day['d4']],
      ]);
      expect((await publish(ds.id)).body.version_no).toBe(2);
    });
  });

  it('từ chối công bố phiên bản nháp cũ sau khi ngày hoặc giá bị sửa', async () => {
    const { op } = await newOp();
    const snapshot = (v: { effective_from: string; periods: Band[] }) => ({
      effective_from: v.effective_from,
      periods: v.periods,
    });
    const d = await draft(op, null, day['d2']!, flat(1000));
    const changed = await call('PUT', `${V}/${d.id}`, admin, {
      effective_from: day['d3']!,
      periods: flat(1700),
    });
    expect(changed.status).toBe(200);
    for (const expected of [
      { ...snapshot(d), effective_from: changed.body.effective_from },
      { ...snapshot(d), periods: changed.body.periods },
    ]) {
      const r = await publish(d.id, { expected_draft: expected, effective_from: day['d4'] });
      expect([r.status, r.body.error]).toEqual([409, 'tariff_draft_changed']);
    }
    expect((await rawVersion(d.id)).status).toBe('draft');
    expect(await periodsOf(op)).toEqual([]);
    const published = await publish(d.id, {
      expected_draft: snapshot(changed.body),
      effective_from: day['d4'],
    });
    expect(published.status).toBe(200);
    expect(await periodsOf(op)).toEqual([expect.objectContaining({ ef: day['d4'], price: 1700 })]);
  });

  describe('ngày hiệu lực lúc công bố', () => {
    it('nháp có ngày đã qua: lưu được, công bố → 400 effective_from_in_past, vẫn là nháp; gửi ngày mới → được', async () => {
      const { op } = await newOp();
      const d = await draft(op, null, day['yesterday']!, flat(1000));
      expect(d.effective_from).toBe(day['yesterday']);
      const raw = await rawVersion(d.id);
      const r = await publish(d.id);
      expect([r.status, r.body.error]).toEqual([400, 'effective_from_in_past']);
      expect(await rawVersion(d.id)).toEqual(raw);
      const ok = await publish(d.id, { effective_from: day['d1'] });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ effective_from: day['d1'], version_no: 1 });
    });

    it('giá trạm từ hôm nay → 400; giá chung từ hôm nay → được', async () => {
      const { op, sites } = await newOp();
      const s = await draft(op, sites[0]!, day['today']!, flat(1000));
      const r = await publish(s.id);
      expect([r.status, r.body.error]).toEqual([400, 'effective_from_in_past']);
      expect((await rawVersion(s.id)).status).toBe('draft');
      expect((await publish(s.id, { effective_from: day['d1'] })).status).toBe(200);
      const g = await draft(op, null, day['today']!, flat(1000));
      expect((await publish(g.id)).status).toBe(200);
    });
  });

  it('công bố nháp cho kết quả giống hệt POST /tariff-plans cùng dữ liệu: thay cùng ngày, đóng bản đang mở, chèn trước bản sắp áp', async () => {
    const a = await newOp();
    const b = await newOp();
    const steps: [number, string, Band[]][] = [
      [-1, day['today']!, flat(1000)],
      [-1, day['d3']!, flat(3000)],
      [-1, day['d3']!, flat(3500)], // thay cùng ngày
      [-1, day['d1']!, flat(2000)], // đóng bản hôm nay, chèn trước bản d3
      [0, day['d2']!, evnApi()], // giá trạm
      [0, day['d2']!, flat(2600)], // giá trạm thay cùng ngày
      [-1, day['today']!, flat(1200)], // giá chung thay cùng ngày hôm nay (chưa có phiên)
    ];
    for (const [siteIdx, from, periods] of steps) {
      await plan(a.op, siteIdx < 0 ? null : a.sites[siteIdx]!, from, periods);
      const d = await draft(b.op, siteIdx < 0 ? null : b.sites[siteIdx]!, from, periods);
      expect((await publish(d.id)).status).toBe(200);
      expect(await periodsOf(b.op)).toEqual(await periodsOf(a.op));
      expect(await versionsOf(b.op)).toEqual(await versionsOf(a.op));
    }
  });

  it('phí chiếm chỗ: đổi biểu phí của bản đang áp sau khi lưu nháp → bản công bố nhận biểu phí mới nhất', async () => {
    const { op } = await newOp();
    await plan(op, null, day['today']!, flat(1000), { idle_fee: IDLE_A });
    const d = await draft(op, null, day['d2']!, flat(2000));
    await plan(op, null, day['today']!, flat(1000), { idle_fee: IDLE_B });
    const r = await publish(d.id);
    expect(r.status).toBe(200);
    expect(r.body.idle_fee).toEqual(IDLE_B);
  });

  describe('đồng thời', () => {
    it('hai lần publish cùng một nháp → một 200, một 409; chỉ một bộ dòng giá', async () => {
      const { op } = await newOp();
      const d = await draft(op, null, day['d1']!, evnApi());
      const rs = await Promise.all([publish(d.id), publish(d.id)]);
      expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(rs.find((r) => r.status === 409)!.body.error).toBe('tariff_version_immutable');
      expect(
        await q('SELECT count(*)::int AS n FROM tariff_periods WHERE tariff_version_id=$1', [d.id]),
      ).toEqual([{ n: evnApi().length }]);
      expect(
        await q('SELECT count(*)::int AS n FROM idle_fee_steps WHERE tariff_version_id=$1', [d.id]),
      ).toEqual([{ n: 3 }]);
    });

    it('publish và PUT cùng lúc → nội dung công bố là một trong hai bản trọn vẹn (5 lượt)', async () => {
      for (let i = 0; i < 5; i++) {
        const { op } = await newOp();
        const d = await draft(op, null, day['d1']!, flat(1500));
        const [pub, put] = await Promise.all([
          publish(d.id),
          call('PUT', `${V}/${d.id}`, admin, { effective_from: day['d2'], periods: flat(2500) }),
        ]);
        expect(pub.status).toBe(200);
        const expected =
          put.status === 200 ? { ef: day['d2'], price: 2500 } : { ef: day['d1'], price: 1500 };
        if (put.status !== 200) expect(put.body.error).toBe('tariff_version_immutable');
        expect([pub.body.effective_from, pub.body.periods[0].price_per_kwh_vnd]).toEqual([
          expected.ef,
          expected.price,
        ]);
        expect((await periodsOf(op)).map((p) => [p.ef, p.price])).toEqual([
          [expected.ef, expected.price],
        ]);
      }
    });

    it('publish nháp cùng lúc với POST /tariff-plans cùng phạm vi, cùng ngày → không deadlock, số liền nhau, một bản áp, một retired, một bộ dòng giá (12 lượt)', async () => {
      const orders = new Set<string>();
      for (let i = 0; i < 12; i++) {
        const { op, sites } = await newOp();
        const site = i % 2 ? sites[0]! : null;
        await plan(op, site, day['d1']!, flat(900));
        const d = await draft(op, site, day['d3']!, flat(1100));
        const doPublish = () => publish(d.id);
        const doDirect = () =>
          call('POST', plans(op), admin, {
            ...(site ? { site_id: site } : {}),
            effective_from: day['d3'],
            periods: flat(2200),
          });
        // Đổi lượt nào gửi trước để cả hai thứ tự đều có cơ hội xảy ra.
        const [pub, direct] =
          i % 4 < 2
            ? await Promise.all([doPublish(), doDirect()])
            : await Promise.all([doDirect(), doPublish()]).then(([x, y]) => [y, x] as const);
        expect([pub.status, direct.status]).toEqual([200, 201]);
        const nos = [pub.body.version_no, direct.body.version_no].sort();
        expect(nos).toEqual([2, 3]);
        const later = pub.body.version_no > direct.body.version_no ? pub.body : direct.body;
        orders.add(later === pub.body ? 'publish sau' : 'tạo trực tiếp sau');
        const vs = await q(
          `SELECT id::text AS id, status, replaced_by::text AS by FROM tariff_versions
           WHERE id = ANY($1::bigint[])`,
          [[pub.body.id, direct.body.id]],
        );
        const live = vs.filter((v) => v.status === 'published');
        expect(live.map((v) => v.id)).toEqual([later.id]);
        expect(vs.filter((v) => v.status === 'retired').map((v) => v.by)).toEqual([later.id]);
        const rows = (await periodsOf(op)).filter((p) => p.ef === day['d3']);
        expect(rows.map((p) => [p.vno, p.price])).toEqual([
          [later.version_no, later.periods[0].price_per_kwh_vnd],
        ]);
      }
      // Thứ tự nào xảy ra thì ghi ra để đọc log; không ép (không điều khiển được lịch của Postgres).
      console.info(`T257c publish ‖ POST /tariff-plans: ${[...orders].join(', ')}`);
    });
  });

  it('lỗi giữa chừng: bản cùng ngày đã có phiên dùng → 409 schedule_in_use; nháp nguyên, không dòng giá nào bị ghi hay xoá', async () => {
    const { op, sites } = await newOp();
    const cp = await chargePoint(sites[0]!);
    const live = await plan(op, null, day['today']!, flat(1000));
    const s = await startSession(cp);
    expect(s.version).toBe(live.id);
    const [period] = await q('SELECT id FROM tariff_periods WHERE tariff_version_id=$1', [live.id]);
    await q(
      `INSERT INTO session_tariff_segments(session_id,tariff_period_id,segment_start,segment_end,energy_wh,amount_vnd)
       VALUES($1,$2,now(),now(),100,100)`,
      [s.sid, period.id],
    );
    const d = await draft(op, null, day['today']!, flat(5000));
    const raw = await rawVersion(d.id);
    const before = { periods: await periodsOf(op), versions: await versionsOf(op) };
    const r = await publish(d.id);
    expect([r.status, r.body.error]).toEqual([409, 'schedule_in_use']);
    expect(await rawVersion(d.id)).toEqual(raw);
    expect({ periods: await periodsOf(op), versions: await versionsOf(op) }).toEqual(before);
    expect(
      await q('SELECT count(*)::int AS n FROM idle_fee_steps WHERE tariff_version_id=$1', [d.id]),
    ).toEqual([{ n: 0 }]);
  });

  describe('mã lỗi và phân trang', () => {
    let op = '';
    let otherSite = '';
    let draftId = '';
    beforeAll(async () => {
      const a = await newOp();
      const b = await newOp();
      op = a.op;
      otherSite = b.sites[0]!;
      draftId = (await draft(op, null, day['d1']!, flat(1000))).id;
    });

    it('401 khi không có token, mọi route', async () => {
      for (const [method, path] of [
        ['GET', V],
        ['POST', V],
        ['GET', `${V}/${draftId}`],
        ['PUT', `${V}/${draftId}`],
        ['DELETE', `${V}/${draftId}`],
        ['POST', `${V}/${draftId}/publish`],
      ] as const)
        expect([
          method,
          path,
          (await call(method, path, null, method === 'POST' || method === 'PUT' ? {} : undefined))
            .status,
        ]).toEqual([method, path, 401]);
    });

    it('400 invalid_input / tariff_gap_or_overlap', async () => {
      const bad = async (method: string, path: string, body: unknown, error = 'invalid_input') => {
        const r = await call(method, path, admin, body);
        expect([path, body, r.status, r.body?.error]).toEqual([path, body, 400, error]);
      };
      const ok = { operator_id: op, effective_from: day['d1'], periods: flat(1000) };
      await bad('POST', V, { ...ok, khac: 1 });
      await bad('POST', V, { operator_id: op, effective_from: day['d1'] });
      await bad('POST', V, { ...ok, operator_id: 12 });
      await bad('POST', V, { ...ok, site_id: 5 });
      await bad('POST', V, { ...ok, effective_from: '2026-02-30' });
      await bad('POST', V, { ...ok, idle_fee: IDLE_A });
      await bad('POST', V, { ...ok, periods: flat(100_001) });
      await bad(
        'POST',
        V,
        { ...ok, periods: [{ ...flat(1)[0], time_end: '23:00' }] },
        'tariff_gap_or_overlap',
      );
      expect((await call('POST', V, admin, { ...ok, periods: flat(100_000) })).status).toBe(201);
      await bad('PUT', `${V}/${draftId}`, { periods: flat(1) });
      await bad('PUT', `${V}/${draftId}`, { effective_from: day['d1'], periods: flat(1), x: 1 });
      await bad('PUT', `${V}/${draftId}`, { effective_from: day['d1'], periods: flat(100_001) });
      await bad('POST', `${V}/${draftId}/publish`, { khac: 1 });
      await bad('POST', `${V}/${draftId}/publish`, { effective_from: 'ngay mai' });
      for (const query of [
        '?khac=1',
        '?operator_id=abc',
        '?site_id=0',
        '?page=0',
        '?page_size=101',
      ])
        expect((await call('GET', `${V}${query}`, admin)).status).toBe(400);
      expect((await call('GET', `${V}/${draftId}?x=1`, admin)).status).toBe(400);
      expect((await call('POST', `${V}/${draftId}/publish?x=1`, admin, {})).status).toBe(400);
      // Body không phải JSON object → 400; không có body (Content-Type) → 415.
      expect((await call('POST', `${V}/${draftId}/publish`, admin, [])).status).toBe(400);
      expect((await call('POST', `${V}/${draftId}/publish`, admin)).status).toBe(415);
      expect((await rawVersion(draftId)).status).toBe('draft');
    });

    it('404: đơn vị không có, trạm của đơn vị khác, id không có hoặc sai dạng', async () => {
      const nf = async (method: string, path: string, body?: unknown) =>
        expect([path, (await call(method, path, admin, body)).status]).toEqual([path, 404]);
      await nf('POST', V, {
        operator_id: '999999999',
        effective_from: day['d1'],
        periods: flat(1),
      });
      await nf('POST', V, {
        operator_id: op,
        site_id: otherSite,
        effective_from: day['d1'],
        periods: flat(1),
      });
      await nf('GET', `${V}/999999999`);
      await nf('GET', `${V}/abc`);
      await nf('PUT', `${V}/999999999`, { effective_from: day['d1'], periods: flat(1) });
      await nf('DELETE', `${V}/999999999`);
      await nf('POST', `${V}/999999999/publish`, {});
      await nf('POST', `${V}/0/publish`, {});
      // Nháp không hiện ở chi tiết /tariff-plans.
      await nf('GET', `${plans(op)}/${draftId}`);
    });

    it('405 kèm Allow', async () => {
      for (const [method, path, allow] of [
        ['DELETE', V, 'GET, POST, OPTIONS'],
        ['PATCH', `${V}/${draftId}`, 'GET, PUT, DELETE, OPTIONS'],
        ['GET', `${V}/${draftId}/publish`, 'POST, OPTIONS'],
      ] as const) {
        const r = await fetch(`${base}${path}`, {
          method,
          headers: { Authorization: `Bearer ${admin}` },
        });
        expect([method, r.status, r.headers.get('allow')]).toEqual([method, 405, allow]);
      }
    });

    it('danh sách: chỉ nháp, mới sửa trước, lọc đơn vị / trạm, phân trang', async () => {
      const { op: lop, sites } = await newOp();
      const x = await draft(lop, null, day['d1']!, flat(1));
      const y = await draft(lop, sites[0]!, day['d1']!, flat(2));
      const z = await draft(lop, null, day['d2']!, flat(3));
      await plan(lop, null, day['d3']!, flat(4));
      const pub = await draft(lop, null, day['d4']!, flat(5));
      await publish(pub.id);
      // Sửa x → x lên đầu.
      await call('PUT', `${V}/${x.id}`, admin, { effective_from: day['d1'], periods: flat(11) });
      const p1 = await call('GET', `${V}?operator_id=${lop}&page_size=2`, admin);
      expect(p1.body).toMatchObject({ total: 3, page: 1, page_size: 2 });
      expect(p1.body.items.map((i: any) => i.id)).toEqual([x.id, z.id]);
      const p2 = await call('GET', `${V}?operator_id=${lop}&page_size=2&page=2`, admin);
      expect(p2.body.items.map((i: any) => i.id)).toEqual([y.id]);
      expect(p2.body.items[0]).toMatchObject({
        scope: 'site',
        site_id: sites[0],
        site_name: 'Trạm 1',
        status: 'draft',
        version_no: null,
        operator_id: lop,
        created_by: { id: adminId, full_name: 'A' },
        published_by: null,
        published_at: null,
      });
      const bySite = await call('GET', `${V}?site_id=${sites[0]}`, admin);
      expect(bySite.body.items.map((i: any) => i.id)).toEqual([y.id]);
      const all = await call('GET', V, admin);
      expect(all.body.items.every((i: any) => i.status === 'draft')).toBe(true);
      expect(all.body.total).toBeGreaterThanOrEqual(3);
      // Phạm vi không đổi được: PUT chỉ nhận ngày và khung.
      const put = await call('PUT', `${V}/${y.id}`, admin, {
        effective_from: day['d2'],
        periods: flat(22),
        site_id: null,
      });
      expect(put.status).toBe(400);
      expect((await call('GET', `${V}/${y.id}`, admin)).body.site_id).toBe(sites[0]);
    });
  });
});
