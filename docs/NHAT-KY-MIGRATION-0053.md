# Nhật ký migration 0053 — đường cong sạc theo mẫu xe, dòng tối đa RHDC120K-D1 (T251-C)

File: `apps/csms/drizzle/0053_vehicle-charge-curves.sql` · Schema TS: `apps/csms/src/db/schema/sessions.ts` ·
Dữ liệu: `simulator/d1-hmi/vehicle-profiles.json` → `apps/csms/scripts/gen-vehicle-curves.mjs` →
khối sinh trong `apps/csms/demo/seed-app.sql` · Test: `test/migration-0053.integration.test.ts`,
`test/t251-vehicle-charge-curves.integration.test.ts`, `scripts/gen-vehicle-curves.test.mjs`. ADR-0032.

## Vì sao

BR-P79: mỗi mẫu xe có dung lượng pin dùng được, lớp điện áp 400/800 V, kW AC và DC tối đa, loại đầu
nối và đường cong SoC → kW; mọi số có nguồn, thiếu nguồn thì ghi là giả định. T251-A/B đưa đường cong
vào simulator; bộ sinh dữ liệu 90 ngày (T248) và các task sau cần cùng đường cong đó trong CSMS.

Một nguồn duy nhất: `vehicle-profiles.json`. Ảnh Docker của CSMS không có thư mục `simulator/`, nên
CSMS không đọc JSON lúc chạy; script sinh SQL vào `seed-app.sql` và CI chạy `--check` để hai bên
không lệch nhau.

## Thay đổi

- `vehicle_models.voltage_class smallint` + CHECK `IN (400, 800)`. NULL = chưa rõ.
- Bảng `vehicle_charge_curves`: PK `(vehicle_model_id, soc_pct)`, `max_kw numeric(6,2) > 0`,
  `soc_pct` 0–100, `is_assumed`, `source_url` (https, ≤ 500; bắt buộc khi `is_assumed = false`),
  `source_note` (1–300), `created_at`, `updated_at`. FK NO ACTION; cột đầu của PK là FK nên có index.
- `charge_point_models` RHDC120K-D1: `max_current_a` và `max_current_a` của từng súng trong
  `connectors` 200 → 250, chỉ khi **mọi** giá trị còn đúng 200 (Admin đã sửa thì giữ nguyên).
- `audit_vehicle_model_specs()` (0048): `CREATE OR REPLACE`, chỉ thêm `voltage_class` vào danh sách
  cột ghi lịch sử. Trigger không đổi; 0034 và 0048 không sửa.

Migration không nạp dữ liệu đường cong và không đặt `voltage_class`: việc đó thuộc seed.

## Dòng tối đa RHDC120K-D1

Manual Ruihua D1 V1.1 mục 1.4 ghi "Maximum output current" 250 A cho model 120 kW; 0034 nhập 200 A.
Cùng bảng đó còn dòng "Output current range 5–200A" cho mọi model, mâu thuẫn với dòng trên; nhóm theo
dòng "Maximum output current". Dòng YJ-EU giữ 200 A theo catalogue Ruihua 2026 (manual YJ-EU ghi
250 A từ 80 kW). Không đổi model nào khác. Hệ quả trong simulator: VF 8 Plus ở SoC 50 % trên
RHDC120K-D1 nhận 96 kW, giới hạn là xe (trước là 80,6 kW, giới hạn dòng súng).

## Seed (`seed-app.sql`)

- VALUES: VF 3 DC 30 → 24, VF 8 Plus 150 → 110, Ioniq 5 220 → 221 (đỉnh đường cong evkx); thêm
  VF 6 Plus, Geely EX2, BYD M6. Khối `$t251dc$` sửa DB đã có seed cũ: chỉ khi còn đúng số cũ và
  `specs_updated_by IS NULL`; chạy lại sửa 0 dòng. Khối `$t251$` đặt AC và nguồn cho 3 xe mới (M6 là
  `estimate`). Trigger 0042/0048 tự kéo `vehicle_model_connector_types` và ghi lịch sử.
- Khối sinh giữa `-- BEGIN GENERATED vehicle_charge_curves` / `-- END GENERATED …`: đặt
  `voltage_class`, nạp đường cong 8 xe. Chạy lại không nhân đôi, điểm đổi thì cập nhật, điểm không còn
  trong JSON thì xoá (chỉ của các xe trong file), không đổi thì không đụng `updated_at`.
  `is_assumed` = `curve` nằm trong `assumed`; `source_url`, `source_note` lấy từ nguồn của trường
  `curve` (Atto 3 không có nguồn curve → cả hai NULL).
- **`voltage_class` chỉ đặt khi `specs_updated_by IS NULL`**, cùng điều kiện với các trường seed khác.
  Trigger lịch sử ghi `actor_id = NEW.specs_updated_by`, nên nếu seed sửa một mẫu Admin đã sửa, lịch sử
  sẽ ghi là Admin đổi `voltage_class`. Mẫu đó giữ `voltage_class` NULL cho tới khi có route sửa.
- Đường cong không phụ thuộc `specs_updated_by` (Admin chưa có route sửa đường cong).
- Xe có trong DB mà không có trong JSON (VF e34, Leaf, HongGuang MiniEV): không có đường cong,
  `voltage_class` NULL.
- Mọi khối mới bọc `DO` + `EXECUTE` và kiểm cột / bảng trước (`information_schema`, `to_regclass`):
  file seed còn được nạp trên schema cũ trong các test migration.

**Staging:** seed dùng `ON CONFLICT DO NOTHING` và không tự chạy khi deploy; sau deploy phải chạy seed
thì staging mới có 3 xe mới, DC đã sửa và đường cong.

## Kiểm

```sql
SELECT code, max_current_a, connectors FROM charge_point_models WHERE code LIKE 'RHDC120K%';
SELECT m.model_name, m.voltage_class, count(c.*) AS points, max(c.max_kw) AS peak, m.max_dc_kw
  FROM vehicle_models m LEFT JOIN vehicle_charge_curves c ON c.vehicle_model_id = m.id
 GROUP BY m.id ORDER BY m.model_name;
```

Seed mới trên DB trống: 11 mẫu xe, 8 có đường cong (điểm 0 và 100, mọi kW ≤ `max_dc_kw`).
`node apps/csms/scripts/gen-vehicle-curves.mjs --check` thoát 0.

## Lùi lại

```sql
BEGIN;
DROP TABLE vehicle_charge_curves;
ALTER TABLE vehicle_models DROP COLUMN voltage_class;
-- audit_vehicle_model_specs: chạy lại đúng định nghĩa trong 0048 (CREATE OR REPLACE, bỏ voltage_class).
UPDATE charge_point_models m
   SET max_current_a = 200,
       connectors = (SELECT jsonb_agg(e.c || '{"max_current_a":200}'::jsonb ORDER BY e.o)
                       FROM jsonb_array_elements(m.connectors) WITH ORDINALITY AS e(c, o)),
       updated_at = now()
 WHERE m.code = 'RHDC120K-D1' AND m.max_current_a = 250;
DELETE FROM _migrations WHERE name = '0053_vehicle-charge-curves';
COMMIT;
```

Mất đường cong và lớp điện áp (nạp lại bằng seed sau khi áp lại 0053). Các event `voltage_class` đã
ghi trong `vehicle_model_spec_events` vẫn còn (bảng chỉ thêm).
