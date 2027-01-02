/**
 * T257 — Pricing Lab qua HTTP thật (`ConsoleServer` → operator-api) trên Postgres thật.
 *
 * Phiên đã quyết toán chèn thẳng bằng SQL (helpers/pricing-lab-fixture.ts) để đặt được ba bộ biên
 * khác nhau ở ngày tuỳ ý. Đối chiếu với quyết toán thật (cp / cp_offset / csms, nháp = giá đang áp,
 * nháp khác giá, bằng chứng biên operator) ở `wf01-driver-charging.integration.test.ts`, khối T257.
 *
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
import { runPricingLab, tryAcquirePricingLab } from '../src/operator-api/admin-pricing-lab.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import type { ChargePolicy } from '../src/sessions/charge-start-policy.js';
import { DriverChargingService } from '../src/sessions/driver-charging.service.js';
import { hashChargePointPassword } from '../src/stations/charge-point-credential.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { insertSettled, seedLabBase, type LabBase } from './helpers/pricing-lab-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const PASSWORD = 'mat-khau-t257-1';
const DASH = { secret: new Uint8Array(randomBytes(32)), issuer: 't257', audience: 'dashboard' };
const POLICY: ChargePolicy = {
  minimumStartVnd: 50_000,
  cutoffReserveVnd: 10_000,
  pointsExpiryMonths: 12,
  commandTimeoutMs: 150,
  stationStaleAfterMs: 600_000,
};
const PATH = '/api/admin/v1/pricing-lab/simulations';
/** Thời điểm theo giờ Việt Nam. */
const vn = (iso: string) => `${iso}+07:00`;
const ALL = [1, 2, 3, 4, 5, 6, 7];
/** Nháp: thấp điểm 00–06, bình thường 06–18, cao điểm 18–21, bình thường 21–24, mọi ngày. */
const DRAFT = [
  { band: 'off_peak', time_start: '00:00', time_end: '06:00', price_per_kwh_vnd: 3000 },
  { band: 'normal', time_start: '06:00', time_end: '18:00', price_per_kwh_vnd: 5000 },
  { band: 'peak', time_start: '18:00', time_end: '21:00', price_per_kwh_vnd: 8000, days: ALL },
  { band: 'normal', time_start: '21:00', time_end: '24:00', price_per_kwh_vnd: 5000 },
];
const LOW_8_100 = { voltage: 'low', efficiency_percent: 100, vat_percent: 8 };

type Body = Record<string, any>;

describeDb('T257 Pricing Lab (HTTP + Postgres thật)', () => {
  let db: Db;
  let server: ConsoleServer;
  let base = '';
  let lab: LabBase;
  const tokens: Record<string, string> = {};
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows as Record<string, any>[];

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Body };
  }
  const simulate = (body: unknown, token = tokens['admin']) => call('POST', PATH, token, body);
  const request = (over: Body = {}) => ({
    site_ids: null,
    from: '2026-12-21',
    to: '2026-12-21',
    periods: DRAFT,
    assumptions: LOW_8_100,
    ...over,
  });

  /** Xoá mọi phiên (giữ trạm, tài xế, khung giá). */
  async function clearSessions() {
    await q(`TRUNCATE charging_statements, session_tariff_segments, meter_values,
      charge_settlement_jobs, session_status_history, loyalty_transactions, credit_transactions,
      sessions RESTART IDENTITY CASCADE`);
  }

  /**
   * Phiên cắt qua ba bộ biên khác nhau (thứ Hai 21/12, giờ trụ): biên cũ 17:00 (giá cũ 4 000 / 6 000),
   * biên EVN 17:30, biên nháp 18:00. Mẫu đúng biên 17:30 (4 000 Wh) và 18:00 (5 800 Wh).
   */
  const threeBoundarySession = () =>
    insertSettled(db, lab, {
      site: 'S1',
      clock: 'cp',
      start: vn('2026-12-21T16:50:00'),
      end: vn('2026-12-21T18:10:00'),
      parts: [
        [vn('2026-12-21T17:00:00'), 1000, 4000],
        [vn('2026-12-21T18:10:00'), 4500, 6000],
      ],
      samples: [
        [vn('2026-12-21T16:55:00'), 1500],
        [vn('2026-12-21T17:30:00'), 4000],
        [vn('2026-12-21T18:00:00'), 5800],
      ],
    });

  beforeAll(async () => {
    const quiet = () => undefined;
    Logger.overrideLogger({ log: quiet, warn: quiet, error: quiet });
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
    lab = await seedLabBase(db, 't257b');
    const hash = await hashChargePointPassword(PASSWORD);
    for (const [key, role] of [
      ['admin', 'admin'],
      ['staff', 'operator_staff'],
    ] as const) {
      const id = Number(
        (
          await q(
            'INSERT INTO users(email,full_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING id',
            [`${key}@t257.test`, key, role, hash],
          )
        )[0]!.id,
      );
      if (key === 'admin') await q('INSERT INTO admins(user_id) VALUES($1)', [id]);
      else
        await q(
          `WITH staff AS (
             INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id)
             VALUES($1,$2,'manager',$3) RETURNING user_id,site_id
           )
           UPDATE sites SET operator_user_id=staff.user_id,updated_at=now()
           FROM staff WHERE sites.id=staff.site_id`,
          [id, lab.operator, lab.sites.S1],
        );
    }
    const config: CsmsConfig = {
      ...loadConfig({ DATABASE_URL }),
      consolePort: 0,
      dashboardAuth: DASH,
    };
    const registry = new ConnectionRegistry(db);
    const ledger = new CreditLedgerService(db);
    const settlement = new ChargeSettlementService(db, ledger, new LoyaltyService(POLICY), POLICY);
    server = new ConsoleServer(
      config,
      new ConsoleQueries(db, config, registry),
      new ConsoleCommands(db, registry),
      db,
      new DriverChargingService(db, registry, settlement, POLICY),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      settlement,
    );
    await server.start();
    base = `http://127.0.0.1:${server.port}`;
    for (const key of ['admin', 'staff']) {
      const r = await fetch(`${base}/api/auth/v1/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `${key}@t257.test`, password: PASSWORD }),
      });
      tokens[key] = ((await r.json()) as { access_token: string }).access_token;
    }
  });
  beforeEach(clearSessions);

  afterAll(async () => {
    await server?.stop();
    await db?.$client.end();
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
  });

  it('biên giá cũ, biên nháp và biên EVN khác nhau cả ba: tiền và điện từng khung đúng số tính tay', async () => {
    const { gross } = await threeBoundarySession();
    expect(gross).toBe(31_000n);
    const r = await simulate(request());
    expect(r.status).toBe(200);
    const b = r.body;
    expect(b.range).toEqual({
      from: '2026-12-21',
      to: '2026-12-21',
      starts_at: '2026-12-20T17:00:00.000Z',
      ends_at: '2026-12-21T17:00:00.000Z',
    });
    expect(b.assumptions).toMatchObject({
      voltage: 'low',
      efficiency_percent: 100,
      vat_percent: 8,
      evn: {
        effective_from: '2026-11-01',
        basis: 'QĐ 2892/QĐ-BCT',
        prices_ex_vat_per_kwh_vnd: { off_peak: 1620, normal: 2700, peak: 4212 },
      },
    });
    expect(b.sessions_priced).toBe(1);
    expect(b.skipped).toEqual({
      total: 0,
      by_reason: { missing_timeline: 0, segments_inconsistent: 0, not_priceable: 0 },
    });
    // Mảnh: 16:50–17:00 1000 Wh | 17:00–17:30 2000 | 17:30–18:00 1800 | 18:00–18:10 700.
    // Nháp: 5000 × 4800 + 8000 × 700 = 29 600. Thực tế chia phần cũ 4500 Wh × 6000 theo Wh:
    // 12 000 / 10 800 / 4 200 → bình thường 4 000 + 12 000 + 10 800 = 26 800, cao điểm 4 200.
    // Giá vốn EVN: 1000×2700 + 2000×2700 + 1800×4212 = 15 681,6; 700×4212 = 2 948,4.
    expect(b.totals).toEqual({
      energy_wh: 5500,
      sessions: 1,
      credit_capped_vnd: 0,
      discounts_vnd: 0,
      actual: {
        revenue_vnd: 31_000,
        revenue_ex_vat_vnd: 28_704,
        energy_cost_vnd: 18_630,
        gross_margin_vnd: 10_074,
        gross_margin_per_kwh_vnd: 1832,
        avg_price_per_kwh_vnd: 5636,
      },
      draft: {
        revenue_vnd: 29_600,
        revenue_ex_vat_vnd: 27_407,
        energy_cost_vnd: 18_630,
        gross_margin_vnd: 8777,
        gross_margin_per_kwh_vnd: 1596,
        avg_price_per_kwh_vnd: 5382,
      },
      diff_revenue_vnd: -1400,
      diff_margin_vnd: -1296,
    });
    expect(b.by_band.map((x: Body) => x.band)).toEqual(['off_peak', 'normal', 'peak']);
    const [off, normal, peak] = b.by_band;
    expect(off).toMatchObject({
      energy_wh: 0,
      actual: { revenue_vnd: 0, avg_price_per_kwh_vnd: null },
    });
    expect(normal).toMatchObject({
      energy_wh: 4800,
      actual: { revenue_vnd: 26_800, energy_cost_vnd: 15_682 },
      draft: { revenue_vnd: 24_000, energy_cost_vnd: 15_682 },
      diff_revenue_vnd: -2800,
    });
    expect(peak).toMatchObject({
      energy_wh: 700,
      actual: { revenue_vnd: 4200, energy_cost_vnd: 2948 },
      draft: { revenue_vnd: 5600, energy_cost_vnd: 2948 },
    });
    expect(b.by_site).toEqual([
      expect.objectContaining({ site_id: String(lab.sites.S1), site_name: 'Trạm S1', sessions: 1 }),
    ]);
    expect(b.notes).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/không mô phỏng việc khách đổi thói quen/),
        expect.stringMatching(/giá EVN hiện hành/),
        expect.stringMatching(/session_correction/),
        expect.stringMatching(/không nằm trong totals/),
      ]),
    );
  });

  it('energy_wh và revenue_vnd khớp tuyệt đối giữa totals, by_band, by_site; phiên bị kẹp số dư', async () => {
    await threeBoundarySession();
    // S2: giờ CSMS, thứ Hai 19:00 (cao điểm nháp, cao điểm EVN), bị kẹp: thu 1 000 / 7 001.
    await insertSettled(db, lab, {
      site: 'S2',
      clock: 'csms',
      start: vn('2026-12-21T19:00:00'),
      end: vn('2026-12-21T19:40:00'),
      parts: [[vn('2026-12-21T19:40:00'), 1167, 6000]],
      charged: 1000,
    });
    // S2: cp_offset +45 s, qua nửa đêm sang thứ Ba, phần cũ không có exact (dòng cũ).
    await insertSettled(db, lab, {
      site: 'S2',
      clock: 'cp_offset',
      offsetS: 45,
      start: vn('2026-12-21T23:10:07'),
      end: vn('2026-12-22T00:20:13'),
      parts: [[vn('2026-12-22T00:20:13'), 3333, 4321, 'legacy']],
      samples: [[vn('2026-12-21T23:47:01'), 1000 + 1700, 'kWh']],
    });
    // S1: giờ trụ, ba phần cũ, mẫu thưa.
    await insertSettled(db, lab, {
      site: 'S1',
      clock: 'cp',
      start: vn('2026-12-21T05:47:11'),
      end: vn('2026-12-21T18:33:59'),
      parts: [
        [vn('2026-12-21T08:00:00'), 7777, 3001],
        [vn('2026-12-21T16:00:00'), 21_113, 4999],
        [vn('2026-12-21T18:33:59'), 9001, 7003],
      ],
      samples: [
        [vn('2026-12-21T06:01:00'), 1000 + 911],
        [vn('2026-12-21T17:02:00'), 1000 + 7777 + 21_113 + 4000],
      ],
    });
    const r = await simulate(request({ to: '2026-12-22' }));
    expect(r.status).toBe(200);
    const b = r.body;
    expect(b.sessions_priced).toBe(4);
    const sum = (blocks: Body[], pick: (x: Body) => number) =>
      blocks.reduce((s, x) => s + pick(x), 0);
    for (const pick of [
      (x: Body) => x.energy_wh,
      (x: Body) => x.actual.revenue_vnd,
      (x: Body) => x.draft.revenue_vnd,
      (x: Body) => x.diff_revenue_vnd,
    ]) {
      expect(sum(b.by_band, pick)).toBe(pick(b.totals));
      expect(sum(b.by_site, pick)).toBe(pick(b.totals));
    }
    expect(b.totals.energy_wh).toBe(5500 + 1167 + 3333 + 7777 + 21_113 + 9001);
    // Thực tế = tiền lúc quyết toán trước khi kẹp: 31 000 + 7 002 + 14 402 + phiên S1 thứ hai.
    const settled = await q(
      `SELECT sum(coalesce(exact_amount_milli_vnd, amount_vnd*1000)) AS m, session_id
       FROM session_tariff_segments GROUP BY session_id`,
    );
    const actual = settled.reduce((s, r) => s + Math.round(Number(r.m) / 1000), 0);
    expect(b.totals.actual.revenue_vnd).toBe(actual);
    expect(b.totals.credit_capped_vnd).toBe(7002 - 1000);
    const s2 = b.by_site.find((x: Body) => x.site_id === String(lab.sites.S2));
    expect(s2).toMatchObject({ sessions: 2, credit_capped_vnd: 6002 });
    // Phiên giờ CSMS cả phiên một khung: nháp cao điểm 8 000 × 1 167 = 9 336.
    const peakDraft = b.by_band.find((x: Body) => x.band === 'peak').draft.revenue_vnd;
    expect(peakDraft).toBeGreaterThanOrEqual(9336);
  });

  it('phiên không dựng được trục giờ → skipped đúng lý do, các phiên khác vẫn tính', async () => {
    await threeBoundarySession();
    // Thiếu priced_clock, giờ trụ và giờ CSMS đều không khớp các phần cũ.
    const legacy = await insertSettled(db, lab, {
      site: 'S1',
      clock: null,
      start: vn('2026-12-21T10:00:00'),
      end: vn('2026-12-21T11:00:00'),
      parts: [[vn('2026-12-21T11:00:00'), 500, 4000]],
    });
    await q(
      "UPDATE sessions SET cp_started_at=cp_started_at-interval '1 minute',received_started_at=received_started_at-interval '2 minutes',updated_at=now() WHERE id=$1",
      [legacy.sessionId],
    );
    // Phần cũ hở giữa hai phần.
    const gap = await insertSettled(db, lab, {
      site: 'S1',
      clock: 'cp',
      start: vn('2026-12-21T12:00:00'),
      end: vn('2026-12-21T13:00:00'),
      parts: [
        [vn('2026-12-21T12:30:00'), 100, 4000],
        [vn('2026-12-21T13:00:00'), 100, 4000],
      ],
    });
    await q(
      "UPDATE session_tariff_segments SET segment_start=segment_start+interval '1 second' WHERE session_id=$1 AND segment_start=$2",
      [gap.sessionId, new Date(vn('2026-12-21T12:30:00'))],
    );
    // Phiên cũ thiếu priced_clock mà khớp giờ trụ: vẫn tính (điểm 2 của duyệt).
    await insertSettled(db, lab, {
      site: 'S2',
      clock: null,
      start: vn('2026-12-21T14:00:00'),
      end: vn('2026-12-21T14:30:00'),
      parts: [[vn('2026-12-21T14:30:00'), 700, 4000]],
    });
    const r = await simulate(request());
    expect(r.status).toBe(200);
    expect(r.body.sessions_priced).toBe(2);
    expect(r.body.skipped).toEqual({
      total: 2,
      by_reason: { missing_timeline: 1, segments_inconsistent: 1, not_priceable: 0 },
    });
    expect(r.body.totals.energy_wh).toBe(5500 + 700);
  });

  it('lọc trạm; lọc ngày theo giờ Việt Nam sát nửa đêm; free vend và phiên chưa quyết toán không được tính', async () => {
    const at = (iso: string, site: 'S1' | 'S2' = 'S1') =>
      insertSettled(db, lab, {
        site,
        clock: 'csms',
        start: vn(iso),
        end: new Date(new Date(vn(iso)).getTime() + 600_000).toISOString(),
        parts: [[new Date(new Date(vn(iso)).getTime() + 600_000).toISOString(), 100, 5000]],
      });
    await at('2026-12-20T23:59:59.999');
    await at('2026-12-21T00:00:00');
    await at('2026-12-21T23:59:59.999', 'S2');
    await at('2026-12-22T00:00:00');
    // Phiên chưa quyết toán và phiên free vend: không có charging_statements.
    for (const origin of ['rfid', 'free_vend']) {
      const { cp, connector } = lab.cps.S1;
      await q(
        `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,status,
           cp_started_at,received_started_at,meter_start_wh,received_stopped_at,cp_stopped_at,meter_stop_wh,energy_wh)
         VALUES($1,$2,1,$3,$4,$5,'reconciled',$6,$6,0,$7,$7,100,100)`,
        [
          connector,
          cp,
          `LAB-${origin}`,
          origin,
          origin === 'free_vend' ? 'unattributed' : 'csms_billed',
          new Date(vn('2026-12-21T12:00:00')),
          new Date(vn('2026-12-21T12:10:00')),
        ],
      );
    }
    const all = await simulate(request());
    expect(all.status).toBe(200);
    expect(all.body.sessions_priced).toBe(2);
    expect(all.body.totals.energy_wh).toBe(200);
    const s1 = await simulate(request({ site_ids: [lab.sites.S1] }));
    expect(s1.body.sessions_priced).toBe(1);
    expect(s1.body.by_site.map((x: Body) => x.site_id)).toEqual([String(lab.sites.S1)]);
    const two = await simulate(request({ from: '2026-12-20', to: '2026-12-22' }));
    expect(two.body.sessions_priced).toBe(4);
  });

  it('không có phiên nào → 200, số 0, các trường trung bình null; mặc định giả định áp đúng', async () => {
    const r = await simulate(request({ assumptions: undefined }));
    expect(r.status).toBe(200);
    expect(r.body.sessions_priced).toBe(0);
    expect(r.body.totals).toMatchObject({
      energy_wh: 0,
      sessions: 0,
      actual: {
        revenue_vnd: 0,
        gross_margin_vnd: 0,
        gross_margin_per_kwh_vnd: null,
        avg_price_per_kwh_vnd: null,
      },
      draft: { revenue_vnd: 0, avg_price_per_kwh_vnd: null },
    });
    expect(r.body.by_site).toEqual([]);
    // Mặc định: điện hạ áp, hiệu suất 95 %, VAT theo lúc gọi (8 % tới hết 31/12/2026, 10 % sau).
    expect(r.body.assumptions).toMatchObject({
      voltage: 'low',
      efficiency_percent: 95,
      vat_percent: Date.now() < Date.parse('2027-01-01T00:00:00+07:00') ? 8 : 10,
    });
    const medium = await simulate(
      request({ assumptions: { voltage: 'medium', vat_percent: 10, efficiency_percent: 90 } }),
    );
    expect(medium.body.assumptions).toMatchObject({
      voltage: 'medium',
      vat_percent: 10,
      efficiency_percent: 90,
      evn: { prices_ex_vat_per_kwh_vnd: { off_peak: 1534, normal: 2549, peak: 3758 } },
    });
  });

  it('400 / 401 / 403 / 404 / 405 / 409', async () => {
    const bad: Body[] = [
      {},
      { ...request(), extra: 1 },
      request({ from: '2026-02-30' }),
      request({ from: '2026-12-22', to: '2026-12-21' }),
      request({ from: '2026-10-01', to: '2026-12-30' }),
      request({ site_ids: [1, 1] }),
      request({ site_ids: [0] }),
      request({ site_ids: Array.from({ length: 201 }, (_, i) => i + 1) }),
      request({ periods: [] }),
      request({ periods: Array.from({ length: 25 }, () => DRAFT[0]) }),
      request({ periods: [{ ...DRAFT[0], note: 'x' }, ...DRAFT.slice(1)] }),
      request({ periods: [{ ...DRAFT[0], time_start: '24:00' }, ...DRAFT.slice(1)] }),
      request({ periods: [{ ...DRAFT[0], time_end: '25:00' }, ...DRAFT.slice(1)] }),
      request({ periods: [{ ...DRAFT[0], band: 'super' }, ...DRAFT.slice(1)] }),
      request({ periods: [{ ...DRAFT[0], price_per_kwh_vnd: 1.5 }, ...DRAFT.slice(1)] }),
      request({ periods: [{ ...DRAFT[0], days: [0] }, ...DRAFT.slice(1)] }),
      request({ periods: [{ ...DRAFT[0], days: [] }, ...DRAFT.slice(1)] }),
      request({
        periods: [{ ...DRAFT[0], time_start: '07:00', time_end: '06:00' }, ...DRAFT.slice(1)],
      }),
      request({ assumptions: { vat_percent: 7 } }),
      request({ assumptions: { efficiency_percent: 49 } }),
      request({ assumptions: { efficiency_percent: 95.5 } }),
      request({ assumptions: { voltage: 'high' } }),
      request({ assumptions: { other: 1 } }),
    ];
    for (const body of bad) {
      const r = await simulate(body);
      expect([r.status, r.body.error, JSON.stringify(body).slice(0, 80)]).toEqual([
        400,
        'invalid_input',
        JSON.stringify(body).slice(0, 80),
      ]);
    }
    // Khung hở (thiếu 21:00–24:00) và chồng (thêm một khung trùng).
    for (const periods of [DRAFT.slice(0, 3), [...DRAFT, { ...DRAFT[1], days: [3] }]]) {
      const r = await simulate(request({ periods }));
      expect([r.status, r.body.error]).toEqual([400, 'tariff_gap_or_overlap']);
    }
    // Chỉ thứ Hai có khung → các thứ khác hở.
    const monday = DRAFT.map((p) => ({ ...p, days: [1] }));
    expect((await simulate(request({ periods: monday }))).body.error).toBe('tariff_gap_or_overlap');
    expect((await call('POST', PATH, undefined, request())).status).toBe(401);
    expect((await simulate(request(), 'khong-phai-jwt')).status).toBe(401);
    expect((await simulate(request(), tokens['staff'])).status).toBe(403);
    expect(
      (await call('POST', '/api/operator/v1/pricing-lab/simulations', tokens['staff'], request()))
        .status,
    ).toBe(404);
    const missing = await simulate(request({ site_ids: [lab.sites.S1, 999_999] }));
    expect([missing.status, missing.body.error]).toEqual([404, 'site_not_found']);
    expect((await call('GET', PATH, tokens['admin'])).status).toBe(405);
    expect((await call('POST', `${PATH}?x=1`, tokens['admin'], request())).status).toBe(400);
    const release = tryAcquirePricingLab()!;
    try {
      const busy = await simulate(request());
      expect([busy.status, busy.body.error]).toEqual([409, 'simulation_busy']);
    } finally {
      release();
    }
    expect((await simulate(request())).status).toBe(200);
  });

  it('route không ghi gì: số dòng các bảng tiền giữ nguyên', async () => {
    await threeBoundarySession();
    const counts = async () =>
      q(`SELECT (SELECT count(*) FROM credit_transactions) AS credit,
           (SELECT count(*) FROM loyalty_transactions) AS loyalty,
           (SELECT count(*) FROM charging_statements) AS statements,
           (SELECT count(*) FROM session_tariff_segments) AS segments,
           (SELECT count(*) FROM charge_settlement_jobs) AS jobs,
           (SELECT count(*) FROM reconciliation_records) AS records,
           (SELECT coalesce(sum(balance_vnd),0) FROM credit_accounts) AS balance,
           (SELECT string_agg(id||':'||coalesce(total_cost_vnd::text,'-')||':'||updated_at::text, ',' ORDER BY id) FROM sessions) AS sessions`);
    const before = await counts();
    expect((await simulate(request())).status).toBe(200);
    expect(await counts()).toEqual(before);
  });

  it('số câu SQL không tăng theo số phiên: 20 và 400 phiên', async () => {
    const make = async (n: number) => {
      for (let i = 0; i < n; i++) {
        const day = 21 + (i % 3);
        const minute = (i * 7) % 50;
        const at = (h: number, m: number) =>
          vn(`2026-12-${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`);
        // 17:mm–18:mm: biên EVN 17:30 và biên nháp 18:00 nằm trong một phần cũ → cần mẫu.
        await insertSettled(db, lab, {
          site: i % 2 ? 'S1' : 'S2',
          clock: i % 4 === 3 ? 'cp_offset' : 'cp',
          offsetS: i % 4 === 3 ? 30 : 0,
          start: at(17, minute),
          end: at(18, minute + 5),
          parts: [[at(18, minute + 5), 1000 + i, 5000]],
          samples: [[at(17, 45), 1000 + 500]],
        });
      }
    };
    const count = async () => {
      let queries = 0;
      const fake = {
        $client: {
          connect: async () => {
            const c = await db.$client.connect();
            return new Proxy(c, {
              get(target, key, receiver) {
                if (key === 'query')
                  return (...args: unknown[]) => {
                    queries++;
                    return (target.query as (...a: unknown[]) => unknown).apply(target, args);
                  };
                const v = Reflect.get(target, key, receiver);
                return typeof v === 'function' ? v.bind(target) : v;
              },
            }) as PoolClient;
          },
        },
      } as unknown as Db;
      const reply = await runPricingLab(fake, request({ to: '2026-12-23' }));
      expect(reply.status).toBe(200);
      return { queries, priced: (reply.body as Body).sessions_priced as number };
    };
    await make(20);
    const small = await count();
    expect(small.priced).toBe(20);
    await make(380);
    const large = await count();
    expect(large.priced).toBe(400);
    expect(large.queries).toBe(small.queries);
    expect(small.queries).toBeLessThanOrEqual(9);
  });
});
