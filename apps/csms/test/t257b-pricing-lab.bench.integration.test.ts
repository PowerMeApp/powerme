/**
 * T257 — đo tốc độ Pricing Lab (NFR-09: 90 ngày, ~20.800 phiên, ~1,15 triệu dòng meter_values, ≤ 5 s).
 * KHÔNG chạy trong CI: chỉ chạy khi có `PRICING_LAB_BENCH=1` và DATABASE_URL (DB test riêng, bị
 * DROP SCHEMA). Ví dụ (DB nhúng):
 *
 *   PRICING_LAB_BENCH=1 DATABASE_URL=postgresql://powerme:powerme@127.0.0.1:54330/powerme_test \
 *     node scripts/run-jest.cjs --runInBand test/t257b-pricing-lab.bench.integration.test.ts
 *
 * Dữ liệu chèn thẳng bằng SQL theo lô (sessions, session_tariff_segments, charging_statements, dòng sổ
 * cái và điểm), không gọi quyết toán. Mỗi phiên 140 phút, mẫu 5 phút, mỗi mốc hai dòng (điện năng và
 * công suất). Giá cũ chia ở 08:00 / 16:00 / 24:00; nháp chia ở 05:00 / 18:30 / 21:30; EVN ở 06:00 /
 * 17:30 / 22:30 → phần lớn phiên có biên mới nằm trong một phần cũ và câu LATERAL thật sự chạy.
 */
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { createDb, type Db } from '../src/db/db.module.js';
import { runPricingLab } from '../src/operator-api/admin-pricing-lab.js';
import { BOUNDARY_SAMPLES_SQL } from '../src/sessions/pricing-replay.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';
import { seedLabBase } from './helpers/pricing-lab-fixture.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const run = DATABASE_URL && process.env['PRICING_LAB_BENCH'] === '1' ? describe : describe.skip;

const DAYS = 90;
const PER_DAY = 231;
const DURATION_MIN = 140;
const STEP_MIN = 5;
const FIRST_DAY = Date.parse('2026-10-01T00:00:00+07:00');
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;
/** Biên giá cũ trong ngày (phút): 08:00, 16:00 (và nửa đêm). */
const OLD_CUTS = [8 * 60, 16 * 60];
const OLD_PRICE = [3000, 4500, 6500];

run('T257 Pricing Lab — đo tốc độ 90 ngày', () => {
  let db: Db;

  beforeAll(async () => {
    Logger.overrideLogger(['error']);
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
  }, 120_000);
  afterAll(async () => {
    await db?.$client.end();
  });

  /** Thời điểm → (số phút trong ngày VN, mốc nửa đêm VN). */
  const vnMinute = (t: number) => {
    const midnight = Math.floor((t + 7 * 3_600_000) / DAY_MS) * DAY_MS - 7 * 3_600_000;
    return { minute: (t - midnight) / MIN_MS, midnight };
  };

  it('sinh dữ liệu, gọi route 90 ngày, in thời gian và event loop', async () => {
    const base = await seedLabBase(db, 'bench');
    const c = db.$client;
    const t0 = performance.now();
    let rows = 0;
    let sessions = 0;
    let entry = 0;
    for (let day = 0; day < DAYS; day++) {
      // Một ngày một lô.
      const s = {
        connector: [] as number[],
        cp: [] as number[],
        tag: [] as string[],
        cpStart: [] as string[],
        start: [] as string[],
        stop: [] as string[],
        cpStop: [] as string[],
        meterStop: [] as number[],
        energy: [] as number[],
        clock: [] as string[],
        ended: [] as string[],
      };
      const plans: {
        tag: string;
        samples: { at: number; wh: number }[];
        segs: { start: number; end: number; wh: number; period: number }[];
        offset: number;
      }[] = [];
      for (let k = 0; k < PER_DAY; k++) {
        const i = day * PER_DAY + k;
        const start = FIRST_DAY + day * DAY_MS + k * 6 * MIN_MS + (i % 7) * 1000;
        const end = start + DURATION_MIN * MIN_MS;
        const kind = i % 10 === 0 ? 'csms' : i % 10 === 1 ? 'cp_offset' : 'cp';
        const offset = kind === 'cp_offset' ? 37_000 : 0;
        // Điện năng tích luỹ đều-không-đều: mỗi 5 phút 300–700 Wh.
        const samples: { at: number; wh: number }[] = [];
        let wh = 1000;
        for (let m = STEP_MIN; m < DURATION_MIN; m += STEP_MIN) {
          wh += 300 + ((i * 13 + m * 7) % 400);
          samples.push({ at: start + m * MIN_MS, wh });
        }
        const stopWh = wh + 500;
        const whAt = (t: number) => {
          const pts = [{ at: start, wh: 1000 }, ...samples, { at: end, wh: stopWh }];
          for (let j = 1; j < pts.length; j++)
            if (pts[j]!.at >= t) {
              const a = pts[j - 1]!;
              const b = pts[j]!;
              return Math.round(a.wh + ((b.wh - a.wh) * (t - a.at)) / (b.at - a.at));
            }
          return stopWh;
        };
        const segs: { start: number; end: number; wh: number; period: number }[] = [];
        const periodAt = (t: number) => {
          const m = vnMinute(t).minute;
          return m < OLD_CUTS[0]! ? 0 : m < OLD_CUTS[1]! ? 1 : 2;
        };
        if (kind === 'csms') segs.push({ start, end, wh: stopWh - 1000, period: periodAt(start) });
        else {
          const cuts: number[] = [];
          for (const d of [0, 1]) {
            const midnight = vnMinute(start).midnight + d * DAY_MS;
            for (const m of [0, ...OLD_CUTS]) {
              const t = midnight + m * MIN_MS;
              if (t > start && t < end) cuts.push(t);
            }
          }
          let from = start;
          let fromWh = 1000;
          for (const t of [...cuts.sort((a, b) => a - b), end]) {
            const toWh = t === end ? stopWh : whAt(t);
            segs.push({ start: from, end: t, wh: toWh - fromWh, period: periodAt(from) });
            from = t;
            fromWh = toWh;
          }
        }
        const tag = `B${i}`;
        const iso = (t: number) => new Date(t).toISOString();
        s.connector.push(base.cps[i % 2 ? 'S1' : 'S2'].connector);
        s.cp.push(base.cps[i % 2 ? 'S1' : 'S2'].cp);
        s.tag.push(tag);
        s.cpStart.push(iso(kind === 'csms' ? start - 3 * 3_600_000 : start - offset));
        s.start.push(iso(start));
        s.stop.push(iso(end));
        s.cpStop.push(iso(kind === 'csms' ? end - 3 * 3_600_000 : end - offset));
        s.meterStop.push(stopWh);
        s.energy.push(stopWh - 1000);
        s.clock.push(kind);
        s.ended.push(iso(end));
        plans.push({ tag, samples, segs, offset });
      }
      const ids = new Map(
        (
          await c.query<{ id: string; id_tag: string }>(
            `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,
               status,cp_started_at,received_started_at,meter_start_wh,driver_id,received_stopped_at,
               cp_stopped_at,meter_stop_wh,energy_wh,stop_reason,priced_clock,priced_ended_at)
             SELECT x.connector,x.cp,1,x.tag,'rfid','csms_billed','reconciled',x.cp_start,x.start,1000,$12,
               x.stop,x.cp_stop,x.meter_stop,x.energy,'EVDisconnected',x.clock,x.ended
             FROM unnest($1::bigint[],$2::bigint[],$3::text[],$4::timestamptz[],$5::timestamptz[],
               $6::timestamptz[],$7::timestamptz[],$8::bigint[],$9::bigint[],$10::text[],$11::timestamptz[])
               AS x(connector,cp,tag,cp_start,start,stop,cp_stop,meter_stop,energy,clock,ended)
             RETURNING id::text,id_tag`,
            [
              s.connector,
              s.cp,
              s.tag,
              s.cpStart,
              s.start,
              s.stop,
              s.cpStop,
              s.meterStop,
              s.energy,
              s.clock,
              s.ended,
              base.driver,
            ],
          )
        ).rows.map((r) => [r.id_tag, r.id]),
      );
      const seg = {
        sid: [] as string[],
        period: [] as number[],
        from: [] as string[],
        to: [] as string[],
        wh: [] as number[],
        amount: [] as string[],
        exact: [] as string[],
      };
      const st = {
        sid: [] as string[],
        energy: [] as number[],
        amount: [] as string[],
        entry: [] as number[],
      };
      const mv = {
        sid: [] as string[],
        at: [] as string[],
        rec: [] as string[],
        measurand: [] as string[],
        value: [] as number[],
        unit: [] as string[],
      };
      for (const p of plans) {
        const sid = ids.get(p.tag)!;
        let milli = 0n;
        for (const g of p.segs) {
          const exact = BigInt(g.wh) * BigInt(OLD_PRICE[g.period]!);
          milli += exact;
          seg.sid.push(sid);
          seg.period.push(base.periods[g.period]!);
          seg.from.push(new Date(g.start).toISOString());
          seg.to.push(new Date(g.end).toISOString());
          seg.wh.push(g.wh);
          seg.amount.push(((exact + 500n) / 1000n).toString());
          seg.exact.push(exact.toString());
        }
        entry++;
        st.sid.push(sid);
        st.energy.push(p.segs.reduce((x, g) => x + g.wh, 0));
        st.amount.push(((milli + 500n) / 1000n).toString());
        st.entry.push(entry);
        for (const sample of p.samples) {
          for (const [measurand, value, unit] of [
            ['Energy.Active.Import.Register', sample.wh, 'Wh'],
            ['Power.Active.Import', 6000 + (sample.wh % 900), 'W'],
          ] as const) {
            mv.sid.push(sid);
            mv.at.push(new Date(sample.at - p.offset).toISOString());
            mv.rec.push(new Date(sample.at).toISOString());
            mv.measurand.push(measurand);
            mv.value.push(value);
            mv.unit.push(unit);
          }
        }
      }
      await c.query(
        `INSERT INTO session_tariff_segments(session_id,tariff_period_id,segment_start,segment_end,
           energy_wh,amount_vnd,exact_amount_milli_vnd)
         SELECT * FROM unnest($1::bigint[],$2::bigint[],$3::timestamptz[],$4::timestamptz[],$5::bigint[],
           $6::bigint[],$7::numeric[])`,
        [seg.sid, seg.period, seg.from, seg.to, seg.wh, seg.amount, seg.exact],
      );
      await c.query(
        `WITH x AS (SELECT * FROM unnest($1::bigint[],$2::bigint[],$3::bigint[],$4::int[]) AS x(sid,energy,amount,entry)),
         d AS (INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,balance_after_vnd,session_id)
           SELECT $5,entry,'session_debit',-amount,0,sid FROM x RETURNING id,session_id),
         l AS (INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,session_id)
           SELECT $6,entry,'earn',amount/1000,sid FROM x RETURNING id,session_id)
         INSERT INTO charging_statements(session_id,driver_id,energy_wh,amount_vnd,earned_points,debit_id,loyalty_entry_id)
         SELECT x.sid,$7,x.energy,x.amount,x.amount/1000,d.id,l.id FROM x
         JOIN d ON d.session_id=x.sid JOIN l ON l.session_id=x.sid`,
        [
          st.sid,
          st.energy,
          st.amount,
          st.entry,
          base.creditAccount,
          base.loyaltyAccount,
          base.driver,
        ],
      );
      await c.query(
        `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,epoch)
         SELECT sid,at,rec,measurand,value,unit,1 FROM unnest($1::bigint[],$2::timestamptz[],
           $3::timestamptz[],$4::text[],$5::numeric[],$6::text[]) AS x(sid,at,rec,measurand,value,unit)`,
        [mv.sid, mv.at, mv.rec, mv.measurand, mv.value, mv.unit],
      );
      rows += mv.sid.length;
      sessions += plans.length;
    }
    await c.query('ANALYZE');
    const seeded = performance.now() - t0;
    const from = '2026-10-01';
    const to = new Date(FIRST_DAY + (DAYS - 1) * DAY_MS + 12 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const body = {
      from,
      to,
      periods: [
        { band: 'off_peak', time_start: '00:00', time_end: '05:00', price_per_kwh_vnd: 3200 },
        { band: 'normal', time_start: '05:00', time_end: '18:30', price_per_kwh_vnd: 5100 },
        { band: 'peak', time_start: '18:30', time_end: '21:30', price_per_kwh_vnd: 7900 },
        { band: 'normal', time_start: '21:30', time_end: '24:00', price_per_kwh_vnd: 5100 },
      ],
    };

    // Bọc client để lấy tham số câu LATERAL (số biên mới, EXPLAIN) mà không đổi route.
    let lateralParams: unknown[] | undefined;
    let queries = 0;
    const timings: Record<string, number> = {};
    const db2 = {
      $client: {
        connect: async () => {
          const conn = await db.$client.connect();
          return new Proxy(conn, {
            get(target, key, receiver) {
              if (key === 'query')
                return (text: unknown, params?: unknown[]) => {
                  queries++;
                  if (text === BOUNDARY_SAMPLES_SQL) lateralParams = params;
                  const started = performance.now();
                  const done = (result: unknown) => {
                    const key = String(text).replace(/\s+/g, ' ').slice(0, 48);
                    timings[key] = Math.round((timings[key] ?? 0) + performance.now() - started);
                    return result;
                  };
                  return target.query(text as string, params).then(done);
                };
              const v = Reflect.get(target, key, receiver);
              return typeof v === 'function' ? v.bind(target) : v;
            },
          }) as PoolClient;
        },
      },
    } as unknown as Db;

    const results: { ms: number; maxBlockMs: number }[] = [];
    let last: Record<string, any> | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const h = monitorEventLoopDelay({ resolution: 5 });
      h.enable();
      const t = performance.now();
      const reply = await runPricingLab(db2, { kind: 'all' }, body);
      const ms = performance.now() - t;
      h.disable();
      expect(reply.status).toBe(200);
      last = reply.body as Record<string, any>;
      results.push({ ms: Math.round(ms), maxBlockMs: Math.round(h.max / 1e6) });
    }
    const explain = (
      await c.query(`EXPLAIN (ANALYZE, BUFFERS) ${BOUNDARY_SAMPLES_SQL}`, lateralParams)
    ).rows.map((r) => r['QUERY PLAN'] as string);
    const counts = (
      await c.query(
        `SELECT (SELECT count(*) FROM sessions)::int AS sessions,
           (SELECT count(*) FROM meter_values)::int AS meter_values,
           (SELECT count(*) FROM session_tariff_segments)::int AS segments`,
      )
    ).rows[0];
    console.log(
      JSON.stringify(
        {
          seeded_ms: Math.round(seeded),
          counts,
          inserted: { sessions, meter_rows: rows },
          range: { from, to },
          runs: results,
          queries_per_run: queries / results.length,
          sql_ms_total_3_runs: timings,
          sessions_priced: last!['sessions_priced'],
          skipped: last!['skipped'],
          boundaries_read: (lateralParams?.[0] as unknown[] | undefined)?.length ?? 0,
          totals: last!['totals'],
        },
        null,
        2,
      ),
    );
    console.log(explain.join('\n'));
    expect(last!['sessions_priced']).toBe(DAYS * PER_DAY);
    expect(Math.min(...results.map((r) => r.ms))).toBeLessThan(5000);
  }, 1_800_000);
});
