/**
 * Test tích hợp migration 0053 (T251-C, BR-P79): `vehicle_models.voltage_class`, bảng
 * `vehicle_charge_curves`, RHDC120K-D1 200 → 250 A, `audit_vehicle_model_specs` ghi thêm voltage_class.
 * Nâng cấp từ DB có mọi migration trước 0053 và đã nạp seed.sql + seed-app.sql. Dữ liệu đường cong và
 * seed chạy lại ở `t251-vehicle-charge-curves.integration.test.ts`.
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe DB bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { createDb, type Db } from '../src/db/db.module.js';
import { vehicleChargeCurves, vehicleModels } from '../src/db/schema/sessions.js';
import { listMigrations, migrate, MIGRATIONS_DIR } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const DEMO = path.join(__dirname, '..', 'demo');
const SEED_SQL = readFileSync(path.join(DEMO, 'seed.sql'), 'utf8');
const SEED_APP_SQL = readFileSync(path.join(DEMO, 'seed-app.sql'), 'utf8');

const M0053 = '0053_vehicle-charge-curves';
const BEFORE = listMigrations().filter((n) => n < M0053);
const AFTER = listMigrations().filter((n) => n > M0053);
const MODELS = `SELECT code, max_current_a AS a, connectors FROM charge_point_models ORDER BY code`;

describe('migration 0053 — tĩnh', () => {
  it('chỉ một file mang số 0053', () => {
    expect(listMigrations().filter((n) => n.startsWith('0053'))).toEqual([M0053]);
  });

  it('schema TS khai khớp: cột NOT NULL, CHECK, PK', () => {
    const t = getTableConfig(vehicleChargeCurves);
    expect(t.columns.filter((c) => c.notNull).map((c) => c.name)).toEqual([
      'vehicle_model_id',
      'soc_pct',
      'max_kw',
      'is_assumed',
      'created_at',
      'updated_at',
    ]);
    expect(t.checks.map((c) => c.name).sort()).toEqual([
      'vehicle_charge_curves_max_kw_check',
      'vehicle_charge_curves_soc_pct_check',
      'vehicle_charge_curves_source_check',
      'vehicle_charge_curves_source_note_check',
      'vehicle_charge_curves_source_url_check',
    ]);
    expect(t.primaryKeys.map((k) => k.getName())).toEqual(['vehicle_charge_curves_pkey']);
    expect(getTableConfig(vehicleModels).checks.map((c) => c.name)).toContain(
      'vehicle_models_voltage_class_check',
    );
  });
});

describeDb('migration 0053 — nâng cấp DB có dữ liệu', () => {
  let db: Db;
  const q = async (sql: string, params: unknown[] = []) =>
    (await db.$client.query(sql, params)).rows;
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { constraint?: string; code?: string }) => e.constraint ?? e.code,
    );
  /** Dựng DB ở 0052 có seed; `tweak` chạy trước khi migrate (giả lập Admin đã sửa). */
  const upgrade = async (tweak?: string) => {
    await db.$client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const name of BEFORE)
      await db.$client.query(readFileSync(path.join(MIGRATIONS_DIR, `${name}.sql`), 'utf8'));
    await db.$client.query(
      `CREATE TABLE _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
       INSERT INTO _migrations (name) VALUES ${BEFORE.map((n) => `('${n}')`).join(', ')};`,
    );
    await db.$client.query(SEED_SQL);
    await db.$client.query(SEED_APP_SQL);
    if (tweak) await db.$client.query(tweak);
    const before = await q(MODELS);
    expect(await migrate(db.$client)).toEqual([M0053, ...AFTER]);
    return before;
  };

  beforeAll(() => {
    db = createDb(DATABASE_URL!);
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('RHDC120K-D1 lên 250 A ở cột tóm tắt và cả 2 súng; model khác giữ nguyên', async () => {
    const before = await upgrade();
    const after = await q(MODELS);
    const d1 = (rows: typeof after) => rows.find((r) => r['code'] === 'RHDC120K-D1');
    expect(d1(before)).toMatchObject({ a: 200 });
    expect(d1(after)).toEqual({
      code: 'RHDC120K-D1',
      a: 250,
      connectors: [
        { no: 1, type: 'ccs2', max_current_a: 250 },
        { no: 2, type: 'ccs2', max_current_a: 250 },
      ],
    });
    const others = (rows: typeof after) => rows.filter((r) => r['code'] !== 'RHDC120K-D1');
    expect(others(after)).toEqual(others(before));
    expect(others(after).find((r) => r['code'] === 'RHDC120K-YJ-EU')).toMatchObject({ a: 200 });
  });

  it.each([
    ['cột tóm tắt 220 A', `UPDATE charge_point_models SET max_current_a=220, updated_at=now()`],
    [
      'một súng 180 A',
      `UPDATE charge_point_models SET connectors=jsonb_set(connectors,'{1,max_current_a}','180'),
         updated_at=now()`,
    ],
  ])('Admin đã sửa RHDC120K-D1 (%s): migration giữ nguyên', async (_label, sql) => {
    const before = await upgrade(`${sql} WHERE code='RHDC120K-D1'`);
    expect(await q(MODELS)).toEqual(before);
  });

  it('ràng buộc: SoC 101, kW 0, không giả định mà thiếu nguồn, lớp điện áp 600 → bị từ chối', async () => {
    const id = (await q(`SELECT id FROM vehicle_models WHERE model_name='VF 3'`))[0]!['id'];
    const point = (soc: number, kw: number, assumed: boolean, url: string | null) =>
      code(
        q(
          `INSERT INTO vehicle_charge_curves(vehicle_model_id,soc_pct,max_kw,is_assumed,source_url)
           VALUES($1,$2,$3,$4,$5)`,
          [id, soc, kw, assumed, url],
        ),
      );
    expect(await point(101, 10, true, null)).toBe('vehicle_charge_curves_soc_pct_check');
    expect(await point(50, 0, true, null)).toBe('vehicle_charge_curves_max_kw_check');
    expect(await point(50, 10, false, null)).toBe('vehicle_charge_curves_source_check');
    expect(await point(50, 10, false, 'http://x.vn')).toBe(
      'vehicle_charge_curves_source_url_check',
    );
    expect(await point(50, 10, false, 'https://x.vn/a')).toBe('ok');
    expect(
      await code(
        q(`UPDATE vehicle_models SET voltage_class=600, updated_at=now() WHERE id=$1`, [id]),
      ),
    ).toBe('vehicle_models_voltage_class_check');
  });

  it('lịch sử thông số ghi voltage_class', async () => {
    const id = (await q(`SELECT id FROM vehicle_models WHERE model_name='VF e34'`))[0]!['id'];
    await q(`UPDATE vehicle_models SET voltage_class=400, updated_at=now() WHERE id=$1`, [id]);
    expect(
      await q(
        `SELECT before_value, after_value FROM vehicle_model_spec_events
          WHERE vehicle_model_id=$1 AND field='voltage_class'`,
        [id],
      ),
    ).toEqual([{ before_value: null, after_value: 400 }]);
  });
});
