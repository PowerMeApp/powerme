/**
 * Test tích hợp migration 0056 (T253 phần B): `tariff_plans` → `tariff_versions` có số phiên bản và
 * trạng thái, `idle_fee_steps`, `tariff_periods.tariff_version_id / region_id / days`,
 * `session_tariff_snapshots`, trigger chống sửa bản đã công bố (BR-P65).
 * Nâng cấp từ DB có mọi migration trước 0056: giá chung đổi hai lần (kèm một bản bị thay trước khi
 * bắt đầu) và một giá riêng của trạm. Kiểm thêm: một phiên đã dừng tính trên bảng giá cũ ra đúng các
 * phần và tổng tiền như trước migration. Luồng nghiệp vụ ở `t253b-tariff-versions.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import type { PoolClient } from 'pg';
import { createDb, type Db } from '../src/db/db.module.js';
import {
  idleFeeSteps,
  promotions,
  sessionTariffSnapshots,
  tariffPeriods,
  tariffVersions,
} from '../src/db/schema/tariffs.js';
import { ChargeSettlementService } from '../src/sessions/charge-settlement.service.js';
import { DEFAULT_IDLE_FEE } from '../src/sessions/idle-fee.js';
import type { TariffSource } from '../src/sessions/pricing-core.js';
import {
  listMigrations,
  migrate,
  MIGRATIONS_DIR,
  resetAndMigrate,
} from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;

const M0056 = '0056_tariff-versions';
const BEFORE = listMigrations().filter((n) => n < M0056);
const AFTER = listMigrations().filter((n) => n > M0056);

describe('migration 0056 — tĩnh', () => {
  it('chỉ một file mang số 0056', () => {
    expect(listMigrations().filter((n) => n.startsWith('0056'))).toEqual([M0056]);
  });

  it('schema TS khai khớp: cột NOT NULL, CHECK, index', () => {
    const versions = getTableConfig(tariffVersions);
    expect(versions.columns.filter((c) => c.notNull).map((c) => c.name)).toEqual([
      'id',
      'operator_id',
      'version_no',
      'status',
      'periods',
      'effective_from',
      'session_fee_vnd',
      'idle_grace_min',
      'idle_cap_vnd',
      'idle_on_ac',
      'created_at',
      'updated_at',
    ]);
    expect(versions.checks.map((c) => c.name).sort()).toEqual([
      'tariff_versions_amounts_check',
      'tariff_versions_periods_check',
      'tariff_versions_replaced_check',
      'tariff_versions_scope_check',
      'tariff_versions_status_check',
    ]);
    expect(versions.indexes.map((i) => i.config.name).sort()).toEqual([
      'tariff_versions_created_by_idx',
      'tariff_versions_published_by_idx',
      'tariff_versions_region_id_idx',
      'tariff_versions_replaced_by_idx',
      'tariff_versions_scope_idx',
      'tariff_versions_site_id_idx',
    ]);
    expect(versions.uniqueConstraints.map((u) => u.name)).toEqual(['tariff_versions_version_key']);
    const periods = getTableConfig(tariffPeriods);
    expect(periods.indexes.map((i) => i.config.name)).toEqual(
      expect.arrayContaining([
        'tariff_periods_tariff_version_id_idx',
        'tariff_periods_region_id_idx',
      ]),
    );
    expect(periods.checks.map((c) => c.name)).toEqual(
      expect.arrayContaining(['tariff_periods_days_check', 'tariff_periods_scope_check']),
    );
    expect(getTableConfig(idleFeeSteps).checks.map((c) => c.name)).toEqual([
      'idle_fee_steps_values_check',
    ]);
    // 0057 (T253 phần C) thêm index quét idle_fee_vnd IS NULL.
    expect(getTableConfig(sessionTariffSnapshots).indexes.map((i) => i.config.name)).toEqual(
      expect.arrayContaining(['session_tariff_snapshots_tariff_version_id_idx']),
    );
    // Chuyển từ migration-0052: người tạo / sửa / kết thúc khuyến mãi.
    expect(getTableConfig(promotions).indexes.map((i) => i.config.name)).toEqual(
      expect.arrayContaining([
        'promotions_created_by_idx',
        'promotions_updated_by_idx',
        'promotions_ended_by_idx',
      ]),
    );
  });
});

/** Câu chọn giá TRƯỚC 0056 (tariff-scope.ts + tariffWindows/receipt), chép cố định để so tiền. */
const OLD_SCOPE = (site: string, day: string) => `t.effective_from<=${day}
  AND (t.effective_to IS NULL OR t.effective_to>=${day})
  AND (t.site_id=${site} OR (t.site_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM tariff_periods local_tariff
    WHERE local_tariff.operator_id=t.operator_id AND local_tariff.site_id=${site}
      AND local_tariff.effective_from<=${day}
      AND (local_tariff.effective_to IS NULL OR local_tariff.effective_to>=${day}))))`;

function oldSource(operatorId: string, siteId: string): TariffSource {
  return {
    boundaryEvidence: true,
    windows: async (c, start, end) =>
      (
        await c.query(
          `SELECT t.id,t.price_per_kwh_vnd AS price,
             ((d.day::date+t.time_start) AT TIME ZONE 'Asia/Ho_Chi_Minh') AS starts,
             ((d.day::date+t.time_end) AT TIME ZONE 'Asia/Ho_Chi_Minh') AS ends
           FROM tariff_periods t CROSS JOIN generate_series(
             ($2::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::timestamp,
             ($3::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::timestamp,interval '1 day') d(day)
           WHERE t.operator_id=$1 AND ${OLD_SCOPE('$4::bigint', 'd.day::date')}
             AND ((d.day::date+t.time_start) AT TIME ZONE 'Asia/Ho_Chi_Minh') <= $3
             AND ((d.day::date+t.time_end) AT TIME ZONE 'Asia/Ho_Chi_Minh') > $2
           ORDER BY starts,t.id`,
          [operatorId, start, end, siteId],
        )
      ).rows,
    receipt: async (c, at) => {
      const { rows } = await c.query(
        `SELECT t.id,t.price_per_kwh_vnd AS price FROM tariff_periods t
         CROSS JOIN (SELECT ($2::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day) d
         WHERE t.operator_id=$1 AND ${OLD_SCOPE('$3::bigint', 'd.day')}
           AND ((d.day+t.time_start) AT TIME ZONE 'Asia/Ho_Chi_Minh') <= $2
           AND ((d.day+t.time_end) AT TIME ZONE 'Asia/Ho_Chi_Minh') > $2 LIMIT 2`,
        [operatorId, at, siteId],
      );
      return rows.length === 1 ? rows[0] : undefined;
    },
  };
}

describeDb('migration 0056 — nâng cấp DB có dữ liệu', () => {
  let db: Db;
  let settlement: ChargeSettlementService;
  const ids: Record<string, string> = {};
  let before: unknown;
  const beforeWindows: unknown[] = [];
  const SPAN = [
    new Date('2026-05-30T00:00:00+07:00'),
    new Date('2026-07-02T23:59:00+07:00'),
  ] as const;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const one = async (sql: string, params: unknown[] = []) => String((await q(sql, params))[0].id);
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { constraint?: string; code?: string }) => e.constraint ?? e.code,
    );
  /** Biểu giá kiểu 0052: một dòng tariff_plans và hai dòng giá trỏ về nó. */
  async function plan(
    siteId: string | null,
    from: string,
    price: number,
    createdAt: string,
    to: string | null = null,
  ) {
    const id = await one(
      `INSERT INTO tariff_plans(operator_id,site_id,periods,effective_from,created_at,updated_at)
       VALUES($1,$2,'[{"band":"off_peak"},{"band":"normal"}]',$3::date,$4::timestamptz,$4::timestamptz)
       RETURNING id`,
      [ids['op'], siteId, from, createdAt],
    );
    await q(
      `INSERT INTO tariff_periods(operator_id,site_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,effective_to,plan_id)
       VALUES($1,$2,'off_peak','00:00','06:00',$3,$4::date,$5::date,$6),
             ($1,$2,'normal','06:00','24:00',$3+1000,$4::date,$5::date,$6)`,
      [ids['op'], siteId, price, from, to, id],
    );
    return id;
  }
  async function withClient<T>(fn: (c: PoolClient) => Promise<T>) {
    const c = await db.$client.connect();
    try {
      return await fn(c);
    } finally {
      c.release();
    }
  }

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    settlement = new ChargeSettlementService(db, undefined as never, undefined as never);
    await db.$client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const name of BEFORE)
      await db.$client.query(readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8'));
    await db.$client.query(
      `CREATE TABLE _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
       INSERT INTO _migrations (name) VALUES ${BEFORE.map((n) => `('${n}')`).join(', ')};`,
    );
    ids['op'] = await one(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400005601','M56') RETURNING id",
    );
    ids['user'] = await one(
      "INSERT INTO users(email,full_name,role) VALUES('admin@m56.test','A','admin') RETURNING id",
    );
    ids['site'] = await one(
      `INSERT INTO sites(site_code,operator_id,site_name) VALUES('M56-Q1',$1,'Trạm Q1') RETURNING id`,
      [ids['op']],
    );
    ids['p1'] = await plan(null, '2026-01-01', 2000, '2025-12-01', '2026-05-31');
    // Bản sắp áp từ 01/06 bị thay bởi p2 cùng ngày, trước khi bắt đầu: không còn dòng giá.
    ids['p3'] = await one(
      `INSERT INTO tariff_plans(operator_id,periods,effective_from,created_at,updated_at)
       VALUES($1,'[{"band":"normal"}]','2026-06-01','2026-05-01','2026-05-01') RETURNING id`,
      [ids['op']],
    );
    ids['p2'] = await plan(null, '2026-06-01', 2500, '2026-05-02');
    await q(
      `UPDATE tariff_plans SET replaced_at='2026-05-02', replaced_by=$2, created_by=$3, updated_at=now()
       WHERE id=$1`,
      [ids['p3'], ids['p2'], ids['user']],
    );
    ids['s1'] = await plan(ids['site'], '2026-07-01', 3000, '2026-06-15');

    // Một phiên đã dừng qua biên 06:00 ngày 10/03/2026 (giá chung p1: 2 000 rồi 3 000 đ/kWh).
    const cp = await one(
      `INSERT INTO charge_points(serial_number,site_id) VALUES('M56-CP',$1) RETURNING id`,
      [ids['site']],
    );
    const conn = await one(
      'INSERT INTO connectors(charge_point_id,connector_no) VALUES($1,1) RETURNING id',
      [cp],
    );
    ids['session'] = await one(
      `INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,origin,payment_mode,status,
         cp_started_at,received_started_at,cp_stopped_at,received_stopped_at,meter_start_wh,meter_stop_wh,
         energy_wh,stop_reason)
       VALUES($1,$2,1,'M56TAG','free_vend','unattributed','closed',
         '2026-03-10T05:30:00+07:00','2026-03-10T05:30:00+07:00','2026-03-10T06:30:00+07:00',
         '2026-03-10T06:30:00+07:00',100000,106000,6000,'Local') RETURNING id`,
      [conn, cp],
    );
    await q(
      `INSERT INTO meter_values(session_id,cp_timestamp,received_at,measurand,value,unit,context)
       SELECT $1, t, t, 'Energy.Active.Import.Register', v, 'Wh', 'Sample.Periodic'
       FROM (VALUES ('2026-03-10T05:45:00+07:00'::timestamptz, 101500),
                    ('2026-03-10T06:00:00+07:00'::timestamptz, 103000),
                    ('2026-03-10T06:15:00+07:00'::timestamptz, 104500)) AS m(t, v)`,
      [ids['session']],
    );
    before = await withClient((c) =>
      settlement.priceStoppedSession(
        c,
        Number(ids['session']),
        oldSource(ids['op']!, ids['site']!),
      ),
    );

    for (const site of [ids['site']!, null])
      beforeWindows.push(
        await withClient((c) => oldSource(ids['op']!, site as string).windows(c, SPAN[0], SPAN[1])),
      );
    expect(await migrate(db.$client)).toEqual([M0056, ...AFTER]);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('không đổi tiền: phiên trên bảng giá cũ ra cùng các phần và cùng tổng sau migration', async () => {
    const after = await withClient((c) =>
      settlement.priceStoppedSession(c, Number(ids['session'])),
    );
    expect(after).toEqual(before);
    // Không có khung OCPP gốc nên phiên tính theo giờ CSMS: cả phiên một khung, khung lúc nhận
    // StartTransaction (05:30, 2 000 đ/kWh) → 6 kWh × 2 000 = 12 000 đ. Giờ trụ (nhiều phần) được
    // kiểm ở t253b qua luồng OCPP thật.
    expect(
      (
        before as { priced: { segments: { energy: bigint; numerator: bigint }[] } }
      ).priced.segments.map((s) => [s.energy, s.numerator]),
    ).toEqual([[6000n, 6000n * 2000n]]);
  });

  it('không đổi tiền: cửa sổ giá trạm và giá chung như trước, qua các lần đổi giá', async () => {
    for (const [i, site] of [ids['site']!, null].entries()) {
      const now = await withClient((c) =>
        settlement.tariffWindows(c, ids['op']!, SPAN[0], SPAN[1], site),
      );
      expect(now).toEqual(beforeWindows[i]);
      expect(now.length).toBeGreaterThan(60);
    }
  });

  it('số phiên bản theo (operator, trạm) theo thứ tự tạo; bản bị thay là retired', async () => {
    expect(
      await q(
        `SELECT id::text AS id, version_no, status, published_at = created_at AS at_created,
           published_by::text AS by, region_id
         FROM tariff_versions ORDER BY id`,
      ),
    ).toEqual([
      {
        id: ids['p1'],
        version_no: 1,
        status: 'published',
        at_created: true,
        by: null,
        region_id: null,
      },
      {
        id: ids['p3'],
        version_no: 2,
        status: 'retired',
        at_created: true,
        by: ids['user'],
        region_id: null,
      },
      {
        id: ids['p2'],
        version_no: 3,
        status: 'published',
        at_created: true,
        by: null,
        region_id: null,
      },
      {
        id: ids['s1'],
        version_no: 1,
        status: 'published',
        at_created: true,
        by: null,
        region_id: null,
      },
    ]);
  });

  it('mỗi phiên bản cũ có biểu phí mặc định, đúng bằng DEFAULT_IDLE_FEE của TypeScript', async () => {
    const versions = await q(
      `SELECT v.id::text AS id, v.idle_grace_min AS grace, v.idle_cap_vnd::int AS cap, v.idle_on_ac AS ac,
         v.session_fee_vnd::int AS fee,
         json_agg(json_build_object('fromMinute',s.from_minute,'toMinute',s.to_minute,
           'vndPerMinute',s.vnd_per_minute) ORDER BY s.from_minute) AS steps
       FROM tariff_versions v JOIN idle_fee_steps s ON s.tariff_version_id=v.id
       GROUP BY v.id ORDER BY v.id`,
    );
    expect(versions).toHaveLength(4);
    for (const v of versions)
      expect(v).toEqual({
        id: expect.any(String),
        grace: DEFAULT_IDLE_FEE.graceMin,
        cap: DEFAULT_IDLE_FEE.capVnd,
        ac: true,
        fee: 0,
        steps: DEFAULT_IDLE_FEE.steps,
      });
  });

  it('dòng giá cũ: trỏ về phiên bản của mình, áp đủ 7 thứ, không có khu vực', async () => {
    expect(
      await q(
        `SELECT tariff_version_id::text AS v, days, region_id FROM tariff_periods
         WHERE band='off_peak' ORDER BY effective_from`,
      ),
    ).toEqual(
      [ids['p1'], ids['p2'], ids['s1']].map((v) => ({
        v,
        days: [1, 2, 3, 4, 5, 6, 7],
        region_id: null,
      })),
    );
  });

  it('tên constraint, index, sequence đã theo tên bảng mới', async () => {
    const names = (
      await q(
        `SELECT conname AS n FROM pg_constraint WHERE conrelid='tariff_versions'::regclass
         UNION ALL SELECT indexname FROM pg_indexes WHERE tablename='tariff_versions'
         UNION ALL SELECT relname FROM pg_class WHERE relname LIKE 'tariff_%'`,
      )
    ).map((r) => String(r.n));
    expect(names.filter((n) => n.includes('tariff_plans'))).toEqual([]);
    expect(names).toEqual(
      expect.arrayContaining([
        'tariff_versions_pkey',
        'tariff_versions_operator_id_fkey',
        'tariff_versions_periods_check',
        'tariff_versions_scope_idx',
        'tariff_versions_id_seq',
        'tariff_versions_version_key',
      ]),
    );
    expect(
      await q(
        `SELECT conname FROM pg_constraint WHERE conrelid='tariff_periods'::regclass
           AND conname IN ('tariff_periods_tariff_version_id_fkey','tariff_periods_operator_band_range_key')
         ORDER BY 1`,
      ),
    ).toEqual([
      { conname: 'tariff_periods_operator_band_range_key' },
      { conname: 'tariff_periods_tariff_version_id_fkey' },
    ]);
  });

  it('CHECK: phạm vi, trạng thái, số tiền, thứ, bậc phí; UNIQUE số phiên bản theo phạm vi', async () => {
    const region = await one("INSERT INTO regions(code,name) VALUES('M56-R','R') RETURNING id");
    const add = (cols: string, vals: string, params: unknown[] = []) =>
      code(
        q(
          `INSERT INTO tariff_versions(operator_id,periods,effective_from,${cols})
           VALUES($1,'[{"band":"normal"}]','2027-01-01',${vals})`,
          [ids['op'], ...params],
        ),
      );
    expect(await add('version_no,region_id', '1,$2', [region])).toBe('ok');
    expect(await add('version_no,region_id', '1,$2', [region])).toBe('tariff_versions_version_key');
    expect(await add('version_no', '3')).toBe('tariff_versions_version_key');
    expect(await add('version_no,site_id,region_id', '9,$2,$3', [ids['site'], region])).toBe(
      'tariff_versions_scope_check',
    );
    expect(await add('version_no,status', "9,'retired'")).toBe('tariff_versions_status_check');
    expect(await add('version_no,status', "9,'live'")).toBe('tariff_versions_status_check');
    expect(await add('version_no,idle_cap_vnd', '9,-1')).toBe('tariff_versions_amounts_check');
    const band = (days: string) =>
      code(
        q(
          `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,days)
           VALUES($1,'normal','00:00','24:00',1,'2027-02-01',$2::smallint[])`,
          [ids['op'], days],
        ),
      );
    expect(await band('{}')).toBe('tariff_periods_days_check');
    expect(await band('{8}')).toBe('tariff_periods_days_check');
    expect(await band('{6,7}')).toBe('ok');
    expect(await band('{1,2,3,4,5}')).toBe('ok');
    expect(await band('{6,7}')).toBe('tariff_periods_operator_band_range_key');
    expect(
      await code(
        q(
          `INSERT INTO tariff_periods(operator_id,band,time_start,time_end,price_per_kwh_vnd,effective_from,site_id,region_id)
           VALUES($1,'normal','00:00','24:00',1,'2027-02-01',$2,$3)`,
          [ids['op'], ids['site'], region],
        ),
      ),
    ).toBe('tariff_periods_scope_check');
  });

  it('bản đã công bố không sửa được (cả bậc phí); chỉ đổi trạng thái thay thế; bản draft sửa được', async () => {
    const err = (p: Promise<unknown>) =>
      p.then(
        () => 'ok',
        (e: { code?: string; message?: string }) =>
          `${e.code} ${e.message?.startsWith('tariff_version_immutable') ? 'immutable' : e.message}`,
      );
    const v = ids['p2'];
    const update = (set: string) =>
      err(q(`UPDATE tariff_versions SET ${set}, updated_at=now() WHERE id=$1`, [v]));
    expect(await update(`periods=periods || '[{"band":"peak"}]'::jsonb`)).toBe('23514 immutable');
    expect(await update('idle_cap_vnd=0')).toBe('23514 immutable');
    expect(await update("effective_from='2026-06-02'")).toBe('23514 immutable');
    expect(await update("status='draft'")).toBe('23514 immutable');
    expect(
      await err(q('UPDATE idle_fee_steps SET vnd_per_minute=1 WHERE tariff_version_id=$1', [v])),
    ).toBe('23514 immutable');
    expect(
      await err(q('DELETE FROM idle_fee_steps WHERE tariff_version_id=$1 AND from_minute=11', [v])),
    ).toBe('23514 immutable');
    expect(
      await err(
        q(
          'INSERT INTO idle_fee_steps(tariff_version_id,from_minute,vnd_per_minute) VALUES($1,500,1)',
          [v],
        ),
      ),
    ).toBe('23514 immutable');
    // Đánh dấu bị thay: được.
    expect(
      await err(
        q(
          `UPDATE tariff_versions SET status='retired', replaced_at=now(), updated_at=now()
           WHERE id=$1`,
          [ids['s1']],
        ),
      ),
    ).toBe('ok');
    // Bản nháp: sửa thoải mái, kể cả bậc phí, rồi công bố.
    const draft = await one(
      `INSERT INTO tariff_versions(operator_id,periods,effective_from,version_no)
       VALUES($1,'[{"band":"normal"}]','2027-03-01',50) RETURNING id`,
      [ids['op']],
    );
    expect(
      await err(
        q(
          'INSERT INTO idle_fee_steps(tariff_version_id,from_minute,vnd_per_minute) VALUES($1,1,5)',
          [draft],
        ),
      ),
    ).toBe('ok');
    expect(
      await err(
        q('UPDATE tariff_versions SET idle_grace_min=0, updated_at=now() WHERE id=$1', [draft]),
      ),
    ).toBe('ok');
    expect(
      await err(
        q(
          "UPDATE tariff_versions SET status='published', published_at=now(), updated_at=now() WHERE id=$1",
          [draft],
        ),
      ),
    ).toBe('ok');
    expect(await err(q('DELETE FROM idle_fee_steps WHERE tariff_version_id=$1', [draft]))).toBe(
      '23514 immutable',
    );
  });

  it('xoá operator xoá dây chuyền phiên bản và bậc phí, không vướng trigger', async () => {
    const op = await one(
      "INSERT INTO operators(tax_code,legal_name) VALUES('0400005602','M56 xoá') RETURNING id",
    );
    const v = await one(
      `INSERT INTO tariff_versions(operator_id,periods,effective_from,version_no)
       VALUES($1,'[{"band":"normal"}]','2027-01-01',1) RETURNING id`,
      [op],
    );
    await q(
      'INSERT INTO idle_fee_steps(tariff_version_id,from_minute,vnd_per_minute) VALUES($1,1,1)',
      [v],
    );
    await q("UPDATE tariff_versions SET status='published', updated_at=now() WHERE id=$1", [v]);
    await q('DELETE FROM operators WHERE id=$1', [op]);
    expect(
      await q('SELECT count(*)::int AS n FROM idle_fee_steps WHERE tariff_version_id=$1', [v]),
    ).toEqual([{ n: 0 }]);
  });
});

describeDb('migration 0056 — DB trống', () => {
  let db: Db;
  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await resetAndMigrate(db.$client);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('áp đủ mọi migration, các bảng mới rỗng, trigger có mặt', async () => {
    const { rows } = await db.$client.query(
      `SELECT (SELECT count(*)::int FROM tariff_versions) AS v,
              (SELECT count(*)::int FROM idle_fee_steps) AS s,
              (SELECT count(*)::int FROM session_tariff_snapshots) AS n,
              (SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger
               WHERE tgname IN ('tariff_version_immutable','idle_fee_steps_immutable')) AS t`,
    );
    expect(rows).toEqual([
      { v: 0, s: 0, n: 0, t: ['idle_fee_steps_immutable', 'tariff_version_immutable'] },
    ]);
  });
});
