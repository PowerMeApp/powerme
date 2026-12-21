#!/usr/bin/env node
/**
 * T251-C (BR-P79, ADR-0032): sinh khối SQL nạp `vehicle_charge_curves` và `vehicle_models.voltage_class`
 * vào apps/csms/demo/seed-app.sql, từ nguồn duy nhất simulator/d1-hmi/vehicle-profiles.json.
 *
 * Ảnh Docker của CSMS không có thư mục simulator/, nên SQL sinh ra nằm sẵn trong repo; CSMS không đọc
 * JSON lúc chạy. Script chỉ dùng khi dev và trong CI.
 *
 *   node apps/csms/scripts/gen-vehicle-curves.mjs           # ghi lại khối giữa hai dòng đánh dấu
 *   node apps/csms/scripts/gen-vehicle-curves.mjs --check   # chỉ so; lệch thì thoát mã 1 (CI)
 *
 * JSON được kiểm bởi simulator/d1-hmi/power-model.mjs lúc import (SoC tăng dần từ 0 tới 100,
 * 0 < kW ≤ maxDcKw, mỗi trường có nguồn hoặc ghi giả định); script kiểm thêm các ràng buộc của bảng.
 * Kết quả chỉ phụ thuộc nội dung JSON (thứ tự xe như trong file), xuống dòng LF.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BEGIN = '-- BEGIN GENERATED vehicle_charge_curves';
export const END = '-- END GENERATED vehicle_charge_curves';
export const SEED_PATH = 'apps/csms/demo/seed-app.sql';
const NOTE_MAX = 300; // vehicle_charge_curves_source_note_check
const URL_MAX = 500; // vehicle_charge_curves_source_url_check

const sqlText = (s) => (s == null ? 'NULL' : `'${String(s).replaceAll("'", "''")}'`);

/** Dòng dữ liệu của một xe, đã kiểm theo ràng buộc của bảng. Lỗi nêu rõ xe và trường. */
export function curveRow(v) {
  const fail = (msg) => {
    throw new Error(`mẫu xe ${v.id}: ${msg}`);
  };
  const source = v.sources.find((s) => s.field === 'curve') ?? null;
  const isAssumed = v.assumed.includes('curve');
  if (!isAssumed && !source) fail('curve không có nguồn và không nằm trong assumed');
  const url = source?.url ?? null;
  const note = source?.note ?? null;
  if (url != null && (!/^https:\/\/\S+$/.test(url) || url.length > URL_MAX))
    fail(`url của curve phải là https và ≤ ${URL_MAX} ký tự`);
  const noteLen = note == null ? 0 : [...note].length; // như char_length của Postgres
  if (note != null && (noteLen < 1 || noteLen > NOTE_MAX))
    fail(`ghi chú nguồn curve dài ${noteLen} ký tự, phải từ 1 tới ${NOTE_MAX} (không tự cắt)`);
  if (v.voltageClass !== 400 && v.voltageClass !== 800) fail('voltageClass phải là 400 hoặc 800');
  for (const [soc, kw] of v.curve) {
    if (!Number.isInteger(soc) || soc < 0 || soc > 100) fail(`SoC ${soc} phải là số nguyên 0–100`);
    if (!(kw > 0) || kw >= 10000 || Math.round(kw * 100) !== kw * 100)
      fail(`kW ${kw} ở SoC ${soc} không vừa numeric(6,2) hoặc không > 0`);
  }
  for (const s of [v.brand, v.modelName, url, note])
    if (s != null && /\$sql\$|\$gen_curves\$/.test(s)) fail('chuỗi chứa dấu $ của khối SQL');
  return { brand: v.brand, name: v.modelName, vc: v.voltageClass, isAssumed, url, note };
}

/** Khối SQL (không kể hai dòng đánh dấu), mỗi dòng kết thúc bằng LF. */
export function buildBlock(vehicles) {
  const rows = vehicles.map((v) => {
    const r = curveRow(v);
    const curve = JSON.stringify(v.curve.map(([soc, kw]) => [soc, kw]));
    return (
      `  (${sqlText(r.brand)}, ${sqlText(r.name)}, ${r.vc}, ${r.isAssumed},\n` +
      `   ${sqlText(r.url)},\n` +
      `   ${sqlText(r.note)},\n` +
      `   '${curve}')`
    );
  });
  return `-- Sinh bởi apps/csms/scripts/gen-vehicle-curves.mjs từ simulator/d1-hmi/vehicle-profiles.json.
-- KHÔNG sửa tay: sửa JSON rồi chạy lại script (CI chạy --check). Mỗi dòng: hãng, mẫu, lớp điện áp,
-- đường cong là giả định?, url + ghi chú nguồn của curve, các điểm [SoC %, kW].
-- Chạy lại không nhân đôi: điểm đổi thì cập nhật, điểm không còn trong JSON thì xoá (chỉ của các xe
-- trong file), dữ liệu không đổi thì không đụng updated_at. voltage_class chỉ đặt khi Admin chưa sửa
-- mẫu (specs_updated_by IS NULL): trigger lịch sử ghi actor = specs_updated_by. Xe không có trong
-- JSON thì không có đường cong và voltage_class giữ NULL.
-- DO + EXECUTE: file này còn được nạp trên schema trước 0053, khi đó khối tự bỏ qua.
DO $gen_curves$
BEGIN
  IF to_regclass(format('%I.vehicle_charge_curves', current_schema())) IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'vehicle_models'
                   AND column_name = 'voltage_class') THEN
    EXECUTE $sql$
WITH src(brand, name, vc, assumed, url, note, curve) AS (VALUES
${rows.join(',\n')}
), vc AS (
  UPDATE vehicle_models m SET voltage_class = s.vc, updated_at = now()
    FROM src s
   WHERE m.brand = s.brand AND m.model_name = s.name AND m.specs_updated_by IS NULL
     AND m.voltage_class IS DISTINCT FROM s.vc
), pts AS (
  SELECT m.id, (p.e->>0)::smallint AS soc, (p.e->>1)::numeric AS kw, s.assumed, s.url, s.note
    FROM src s
    JOIN vehicle_models m ON m.brand = s.brand AND m.model_name = s.name
    CROSS JOIN LATERAL jsonb_array_elements(s.curve::jsonb) AS p(e)
), del AS (
  DELETE FROM vehicle_charge_curves c
   USING vehicle_models m, src s
   WHERE c.vehicle_model_id = m.id AND m.brand = s.brand AND m.model_name = s.name
     AND NOT EXISTS (SELECT 1 FROM pts WHERE pts.id = c.vehicle_model_id AND pts.soc = c.soc_pct)
)
INSERT INTO vehicle_charge_curves (vehicle_model_id, soc_pct, max_kw, is_assumed, source_url, source_note)
SELECT id, soc, kw, assumed, url, note FROM pts
ON CONFLICT (vehicle_model_id, soc_pct) DO UPDATE
   SET max_kw = EXCLUDED.max_kw, is_assumed = EXCLUDED.is_assumed,
       source_url = EXCLUDED.source_url, source_note = EXCLUDED.source_note, updated_at = now()
 WHERE (vehicle_charge_curves.max_kw, vehicle_charge_curves.is_assumed,
        vehicle_charge_curves.source_url, vehicle_charge_curves.source_note)
       IS DISTINCT FROM (EXCLUDED.max_kw, EXCLUDED.is_assumed, EXCLUDED.source_url, EXCLUDED.source_note)
    $sql$;
  END IF;
END
$gen_curves$;
`;
}

/** Thay đoạn giữa hai dòng đánh dấu. Văn bản vào được chuẩn hoá CRLF → LF. */
export function replaceBlock(text, block) {
  const lf = text.replaceAll('\r\n', '\n');
  const b = lf.indexOf(`${BEGIN}\n`);
  const e = lf.indexOf(`${END}\n`);
  if (b < 0 || e < 0 || e < b || lf.indexOf(`${BEGIN}\n`, b + 1) >= 0)
    throw new Error(`không thấy đúng một cặp dòng đánh dấu "${BEGIN}" … "${END}"`);
  return lf.slice(0, b + BEGIN.length + 1) + block + lf.slice(e);
}

export async function main(argv = process.argv.slice(2), root = defaultRoot()) {
  const check = argv.includes('--check');
  const { VEHICLES } = await import(
    new URL('../../../simulator/d1-hmi/power-model.mjs', import.meta.url).href
  );
  const seedFile = path.join(root, SEED_PATH);
  const current = readFileSync(seedFile, 'utf8');
  const next = replaceBlock(current, buildBlock(VEHICLES));
  if (check) {
    if (next !== current.replaceAll('\r\n', '\n')) {
      console.error(
        `${SEED_PATH}: khối vehicle_charge_curves lệch simulator/d1-hmi/vehicle-profiles.json.\n` +
          'Chạy: node apps/csms/scripts/gen-vehicle-curves.mjs rồi commit seed-app.sql.',
      );
      return 1;
    }
    console.log(`${SEED_PATH}: khớp vehicle-profiles.json (${VEHICLES.length} xe).`);
    return 0;
  }
  if (next !== current) writeFileSync(seedFile, next);
  console.log(`${SEED_PATH}: đã ghi khối vehicle_charge_curves (${VEHICLES.length} xe).`);
  return 0;
}

function defaultRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => (process.exitCode = code),
    (err) => {
      console.error(err.message);
      process.exitCode = 1;
    },
  );
}
