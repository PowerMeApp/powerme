/**
 * Test tích hợp T251-C (BR-P79): seed đường cong sạc theo mẫu xe, 3 xe mới, sửa DC của VF 3 / VF 8 Plus /
 * Ioniq 5. Khối `vehicle_charge_curves` trong seed-app.sql sinh từ simulator/d1-hmi/vehicle-profiles.json
 * (scripts/gen-vehicle-curves.mjs; CI chạy --check). Migration ở `migration-0053.integration.test.ts`.
 *
 * "Seed cũ" = seed-app.sql trước T251-C, dựng lại bằng cách đảo đúng các chỗ PR này sửa (mỗi chỗ phải
 * khớp đúng một lần, seed đổi thì test báo để sửa theo).
 *
 * Cần DATABASE_URL (DB test riêng — test DROP SCHEMA public); thiếu thì describe bị skip.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createDb, Db } from '../src/db/db.module.js';
import { resetAndMigrate } from './helpers/apply-migrations.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const describeDb = DATABASE_URL ? describe : describe.skip;
const DEMO = path.join(__dirname, '..', 'demo');
const SEED_SQL = readFileSync(path.join(DEMO, 'seed.sql'), 'utf8');
const SEED_APP_SQL = readFileSync(path.join(DEMO, 'seed-app.sql'), 'utf8').replaceAll('\r\n', '\n');
const PROFILES = JSON.parse(
  readFileSync(
    path.join(__dirname, '..', '..', '..', 'simulator', 'd1-hmi', 'vehicle-profiles.json'),
    'utf8',
  ),
) as {
  vehicles: Array<{
    brand: string;
    modelName: string;
    usableKwh: number;
    voltageClass: number;
    maxDcKw: number;
    maxAcKw: number | null;
    curve: Array<[number, number]>;
  }>;
};

function replaceOnce(text: string, from: string | RegExp, to: string): string {
  const n =
    typeof from === 'string' ? text.split(from).length - 1 : (text.match(from) ?? []).length;
  if (n !== 1) throw new Error(`seed cũ: "${String(from)}" xuất hiện ${n} lần, cần đúng 1`);
  return text.replace(from, to);
}
const OLD_SEED_APP_SQL = [
  (s: string) => replaceOnce(s, '210,  24::numeric', '210,  30::numeric'),
  (s: string) => replaceOnce(s, '457, 110::numeric', '457, 150::numeric'),
  (s: string) => replaceOnce(s, '451, 221::numeric', '451, 220::numeric'),
  (s: string) =>
    replaceOnce(s, /NULL::numeric\),\n(?: {2}\('[^\n]*\n){3}\) AS v/, 'NULL::numeric)\n) AS v'),
  (s: string) => replaceOnce(s, /-- T251-C: DC theo[\s\S]*?END \$t251\$;\n/, ''),
  (s: string) =>
    replaceOnce(
      s,
      /-- BEGIN GENERATED vehicle_charge_curves\n[\s\S]*-- END GENERATED vehicle_charge_curves\n/,
      '',
    ),
].reduce((s, f) => f(s), SEED_APP_SQL);

const MODELS = `SELECT brand, model_name, connector_type::text, battery_capacity_kwh::float8 AS kwh,
    rated_range_km, max_dc_kw::float8 AS dc, max_ac_kw::float8 AS ac, voltage_class, spec_source,
    spec_source_url, spec_source_note, specs_updated_by,
    (SELECT json_agg(json_build_object('t', connector_type, 'c', current, 'kw', max_kw::float8)
                     ORDER BY connector_type, current)
       FROM vehicle_model_connector_types x WHERE x.vehicle_model_id = m.id) AS mapping
  FROM vehicle_models m ORDER BY brand, model_name`;
const CURVES = `SELECT m.brand, m.model_name, c.soc_pct, c.max_kw::float8 AS kw, c.is_assumed,
    c.source_url, c.source_note
  FROM vehicle_charge_curves c JOIN vehicle_models m ON m.id = c.vehicle_model_id
  ORDER BY m.brand, m.model_name, c.soc_pct`;
const STAMPS = `SELECT
  (SELECT json_agg(updated_at ORDER BY id) FROM vehicle_models) AS models,
  (SELECT json_agg(updated_at ORDER BY vehicle_model_id, soc_pct) FROM vehicle_charge_curves) AS curves,
  (SELECT count(*)::int FROM vehicle_model_spec_events) AS events`;

describeDb('T251-C — seed đường cong sạc theo mẫu xe', () => {
  let db: Db;
  let fresh: { models: unknown[]; curves: unknown[] };
  const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) =>
    (await db.$client.query(sql, args)).rows as T[];
  const snapshot = async () => ({ models: await q(MODELS), curves: await q(CURVES) });
  /** DB ở schema mới nhất, nạp seed.sql rồi seed-app (`old` = seed trước T251-C). */
  const reset = async (appSql: string) => {
    await resetAndMigrate(db.$client);
    await db.$client.query(SEED_SQL);
    await db.$client.query(appSql);
  };
  const events = (field: string) =>
    q(
      `SELECT m.model_name, e.before_value, e.after_value, e.actor_id
         FROM vehicle_model_spec_events e JOIN vehicle_models m ON m.id = e.vehicle_model_id
        WHERE e.field = $1 AND e.before_value IS NOT NULL ORDER BY e.id`,
      [field],
    );

  beforeAll(async () => {
    db = createDb(DATABASE_URL!);
    await reset(SEED_APP_SQL);
    fresh = await snapshot();
  });
  afterAll(async () => {
    await db?.$client.end();
  });

  it('DB trống: 11 mẫu xe, 8 có đường cong; điểm 0 và 100, mọi kW ≤ max_dc_kw', async () => {
    expect(fresh.models).toHaveLength(11);
    const rows = await q<{ model_name: string; n: number; lo: number; hi: number; over: number }>(
      `SELECT m.model_name, count(c.soc_pct)::int AS n, min(c.soc_pct) AS lo, max(c.soc_pct) AS hi,
              count(*) FILTER (WHERE c.max_kw > m.max_dc_kw)::int AS over
         FROM vehicle_models m LEFT JOIN vehicle_charge_curves c ON c.vehicle_model_id = m.id
        GROUP BY m.model_name ORDER BY m.model_name`,
    );
    const without = rows.filter((r) => r.n === 0).map((r) => r.model_name);
    expect(without).toEqual(['HongGuang MiniEV', 'Leaf', 'VF e34']);
    for (const r of rows.filter((x) => x.n > 0))
      expect([r.model_name, r.lo, r.hi, r.over]).toEqual([r.model_name, 0, 100, 0]);
    expect(
      await q(
        `SELECT model_name FROM vehicle_models WHERE voltage_class IS NULL ORDER BY model_name`,
      ),
    ).toEqual([
      { model_name: 'HongGuang MiniEV' },
      { model_name: 'Leaf' },
      { model_name: 'VF e34' },
    ]);
  });

  it('khớp vehicle-profiles.json: dung lượng, DC, AC (khi DB có số), lớp điện áp, điểm đường cong', async () => {
    type M = { brand: string; model_name: string; kwh: number; dc: number; ac: number | null };
    const models = fresh.models as Array<M & { voltage_class: number }>;
    const curves = fresh.curves as Array<{
      brand: string;
      model_name: string;
      soc_pct: number;
      kw: number;
    }>;
    for (const v of PROFILES.vehicles) {
      const m = models.find((x) => x.brand === v.brand && x.model_name === v.modelName);
      expect(m).toBeDefined();
      expect([v.modelName, m!.kwh, m!.dc, m!.voltage_class]).toEqual([
        v.modelName,
        v.usableKwh,
        v.maxDcKw,
        v.voltageClass,
      ]);
      if (m!.ac != null) expect([v.modelName, m!.ac]).toEqual([v.modelName, v.maxAcKw]);
      const pts = curves
        .filter((c) => c.brand === v.brand && c.model_name === v.modelName)
        .map((c) => [c.soc_pct, c.kw]);
      expect(pts).toEqual(v.curve);
    }
  });

  it('3 xe mới: AC, nguồn, mapping súng; không điền ảnh', async () => {
    expect(
      await q(
        `SELECT model_name, max_ac_kw::float8 AS ac, spec_source, image_url,
                (SELECT array_agg(connector_type::text || '/' || current ORDER BY connector_type)
                   FROM vehicle_model_connector_types x WHERE x.vehicle_model_id = m.id) AS guns
           FROM vehicle_models m WHERE model_name IN ('VF 6 Plus','EX2','M6') ORDER BY model_name`,
      ),
    ).toEqual([
      {
        model_name: 'EX2',
        ac: 6.6,
        spec_source: 'third_party',
        image_url: null,
        guns: ['ccs2/dc', 'type2/ac'],
      },
      {
        model_name: 'M6',
        ac: 7,
        spec_source: 'estimate',
        image_url: null,
        guns: ['ccs2/dc', 'type2/ac'],
      },
      {
        model_name: 'VF 6 Plus',
        ac: 11,
        spec_source: 'third_party',
        image_url: null,
        guns: ['ccs2/dc', 'type2/ac'],
      },
    ]);
    const atto = (fresh.curves as Array<Record<string, unknown>>).filter(
      (c) => c['model_name'] === 'Atto 3',
    );
    expect(
      new Set(
        atto.map((c) => JSON.stringify([c['is_assumed'], c['source_url'], c['source_note']])),
      ),
    ).toEqual(new Set([JSON.stringify([true, null, null])]));
  });

  it('chạy seed lần hai: không đổi dữ liệu, không đụng updated_at, không thêm lịch sử', async () => {
    const before = await q(STAMPS);
    await db.$client.query(SEED_APP_SQL);
    expect(await q(STAMPS)).toEqual(before);
    expect(await snapshot()).toEqual(fresh);
  });

  it('DB có seed cũ: seed mới cho cùng kết quả, lịch sử có 30 → 24, 150 → 110, 220 → 221', async () => {
    await reset(OLD_SEED_APP_SQL);
    expect(await q(`SELECT count(*)::int AS n FROM vehicle_models`)).toEqual([{ n: 8 }]);
    await db.$client.query(SEED_APP_SQL);
    expect(await snapshot()).toEqual(fresh);
    expect(await events('max_dc_kw')).toEqual([
      { model_name: 'VF 3', before_value: 30, after_value: 24, actor_id: null },
      { model_name: 'VF 8 Plus', before_value: 150, after_value: 110, actor_id: null },
      { model_name: 'Ioniq 5', before_value: 220, after_value: 221, actor_id: null },
    ]);
    const before = await q(STAMPS);
    await db.$client.query(SEED_APP_SQL);
    expect(await q(STAMPS)).toEqual(before);
  });

  it('mẫu Admin đã sửa: DC giữ 30, voltage_class vẫn NULL, không có event voltage_class', async () => {
    await reset(OLD_SEED_APP_SQL);
    const admin = (
      await q<{ id: string }>(
        `INSERT INTO users(email,full_name,role) VALUES('t251-admin@powerme.test','A','admin')
         RETURNING id::text AS id`,
      )
    )[0]!.id;
    await q(
      `UPDATE vehicle_models SET specs_updated_by=$1, specs_updated_at=now(), updated_at=now()
        WHERE model_name='VF 3'`,
      [admin],
    );
    const last = (
      await q<{ last: string }>(
        `SELECT coalesce(max(id), 0)::text AS last FROM vehicle_model_spec_events`,
      )
    )[0]!.last;
    await db.$client.query(SEED_APP_SQL);
    expect(
      await q(
        `SELECT max_dc_kw::float8 AS dc, voltage_class FROM vehicle_models WHERE model_name='VF 3'`,
      ),
    ).toEqual([{ dc: 30, voltage_class: null }]);
    expect(
      await q(
        `SELECT count(*)::int AS n FROM vehicle_model_spec_events e
           JOIN vehicle_models m ON m.id = e.vehicle_model_id
          WHERE m.model_name='VF 3' AND e.field IN ('voltage_class','max_dc_kw') AND e.id > $1`,
        [last],
      ),
    ).toEqual([{ n: 0 }]);
  });

  it('điểm bị sửa, bị xoá hoặc thừa trong DB: seed lại đưa về đúng JSON', async () => {
    await reset(SEED_APP_SQL);
    await q(
      `UPDATE vehicle_charge_curves c SET max_kw=1, updated_at=now() FROM vehicle_models m
        WHERE m.id=c.vehicle_model_id AND m.model_name='VF 8 Plus' AND c.soc_pct=50`,
    );
    await q(
      `DELETE FROM vehicle_charge_curves c USING vehicle_models m
        WHERE m.id=c.vehicle_model_id AND m.model_name='EX2' AND c.soc_pct=72`,
    );
    await q(
      `INSERT INTO vehicle_charge_curves(vehicle_model_id,soc_pct,max_kw,is_assumed)
       SELECT id, 99, 5, true FROM vehicle_models WHERE model_name='M6'`,
    );
    await db.$client.query(SEED_APP_SQL);
    expect(await snapshot()).toEqual(fresh);
  });
});
