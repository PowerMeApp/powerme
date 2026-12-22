# Nhật ký migration 0056 — bảng giá có phiên bản (T253 phần B)

File: `apps/csms/drizzle/0056_tariff-versions.sql` · Schema TS: `apps/csms/src/db/schema/tariffs.ts` ·
Route: `apps/csms/src/operator-api/tariff-plans.ts` · Chọn giá: `apps/csms/src/sessions/tariff-scope.ts` ·
Test: `test/migration-0056.integration.test.ts`, `test/t253b-tariff-versions.integration.test.ts` ·
Quyết định: [ADR-0029](adr/0029-bang-gia-co-phien-ban-va-phi-chiem-cho.md).

## Vì sao

Ba quy tắc của R3 và tracker chưa có trong repo:

- **BR-P65**: bản giá đã công bố thì không sửa được, đổi giá là tạo phiên bản mới có ngày hiệu lực.
  Mỗi phiên sạc lưu phiên bản giá đã áp.
- **BR-P66**: khung giờ theo thứ trong tuần (Chủ nhật không có cao điểm); Admin đặt thêm khung riêng
  được.
- **BR-P67**: phút miễn phí, bậc phí và trần phí chiếm chỗ đặt theo từng phiên bản giá.

Thêm phạm vi giá: giá riêng của trạm → giá của khu vực (`regions`, 0055) → giá chung.

`tariff_plans` (0052) đã là "mỗi lần tạo giá là một dòng, chỉ thêm", nên 0056 nâng cấp chính bảng đó
thành `tariff_versions` thay vì tạo một bảng lịch sử thứ hai. Đường dẫn API `/tariff-plans` giữ nguyên.

## Thay đổi

1. `tariff_plans` → **`tariff_versions`**. Đổi tên luôn pkey, 4 FK, 2 CHECK, 4 index và sequence
   identity (đổi tên bảng không tự đổi tên chúng). Thêm cột:
   - `region_id` (FK `regions`, index): giá của khu vực. CHECK không có cùng lúc `site_id` và
     `region_id`.
   - `version_no int NOT NULL`: số phiên bản trong phạm vi. UNIQUE NULLS NOT DISTINCT
     `(operator_id, region_id, site_id, version_no)`. API cấp số khi đang giữ khoá `operators FOR UPDATE`.
   - `status text NOT NULL DEFAULT 'draft'`: `draft` · `published` · `retired`. CHECK
     `(status = 'retired') = (replaced_at IS NOT NULL)`.
   - `session_fee_vnd` (mặc định 0, chưa dùng, không ra API), `idle_grace_min` (10), `idle_cap_vnd`
     (1 000 000; 0 = không thu phí chiếm chỗ), `idle_on_ac` (true). CHECK ≥ 0.
   - `published_at`, `published_by` (FK `users`, index).
2. **`idle_fee_steps`**: PK `(tariff_version_id, from_minute)`, FK → `tariff_versions` ON DELETE
   CASCADE, `to_minute` (NULL = không giới hạn), `vnd_per_minute`. CHECK ≥ 0, `to_minute ≥ from_minute`.
3. **`tariff_periods`**: `plan_id` → `tariff_version_id` (cả FK và index). Thêm `region_id` (FK, index)
   và `days smallint[] NOT NULL DEFAULT '{1,…,7}'` (ISO: 1 = thứ Hai … 7 = Chủ nhật). CHECK
   `cardinality(days) BETWEEN 1 AND 7 AND days <@ '{1,…,7}'` và CHECK phạm vi như trên.
   `tariff_periods_operator_band_range_key` giữ tên (`demo/seed.sql` dùng `ON CONFLICT ON CONSTRAINT`),
   thêm `region_id` và `days`.
4. **`session_tariff_snapshots`**: PK/FK `session_id` → `sessions` (RESTRICT, như
   `session_tariff_segments`), `tariff_version_id` NOT NULL (FK, index), `idle_minutes`,
   `idle_fee_vnd` (NULL = chưa tính; phần C điền; CHECK ≥ 0), `created_at`, `updated_at`.
   Phiên cũ không có dòng. Cột gói thành viên để T259.
5. Trigger, lỗi `tariff_version_immutable` SQLSTATE 23514:
   - `tariff_versions` BEFORE UPDATE: bản không còn `draft` chỉ được đổi `status`, `replaced_at`,
     `replaced_by`, `updated_at`, và không quay lại `draft`.
   - `idle_fee_steps` BEFORE INSERT/UPDATE/DELETE: chặn khi phiên bản cha còn tồn tại và không phải
     `draft`. Xoá dây chuyền từ `operators` đi qua được vì dòng cha đã mất.
   - `tariff_periods` không có trigger: tạo giá mới vẫn phải đóng `effective_to` của giá cũ.

Vì trigger, mọi chỗ ghi theo thứ tự: tạo bản `draft` → ghi bậc phí → chuyển `published`, trong cùng
transaction (`publishVersions` ở `tariff-plans.ts`, khối `DO` ở `demo/seed.sql`).

## Backfill

- `version_no` = `row_number()` theo `(operator_id, site_id)`, sắp theo `created_at, id`.
- `status` = `retired` nếu có `replaced_at`, còn lại `published`; `published_at/by` = `created_at/by`.
- Mỗi phiên bản cũ nhận biểu phí mặc định, bằng `DEFAULT_IDLE_FEE` (`src/sessions/idle-fee.ts`):
  miễn phí 10 phút, phút 11–60: 1 000 đ, 61–120: 2 000 đ, từ 121: 4 000 đ, trần 1 000 000 đ. Test
  migration so hai bên để SQL và TypeScript không lệch.
- Dòng giá cũ: `days` đủ 7 thứ, `region_id` NULL → chọn giá và tiền không đổi.
- Bậc phí ghi trước, trigger tạo sau.

## Kiểm

- `test/migration-0056.integration.test.ts`:
  - DB ở 0055 có giá chung đổi hai lần (kèm một bản bị thay) và giá riêng của trạm → đúng
    `version_no`, `status`, 3 bậc, `days` đủ 7.
  - Một phiên đã dừng tính trên bảng giá cũ ra cùng các phần và cùng tổng trước và sau migration;
    cửa sổ giá trạm và giá chung trên 34 ngày qua các lần đổi giá giống hệt câu chọn giá cũ.
  - CHECK, UNIQUE, tên constraint/index/sequence mới.
  - Sửa bản đã công bố và bậc phí của nó bị từ chối; bản `draft` sửa được; xoá operator không vướng
    trigger.
  - Chạy trên DB trống.
- `test/erd-alignment.integration.test.ts`: `tariff_versions_operator_id_fkey` và
  `idle_fee_steps_tariff_version_id_fkey` CASCADE, `session_tariff_snapshots_session_id_fkey` RESTRICT.
- `test/migration-0052.integration.test.ts`: đọc theo tên mới vì `migrate()` áp tiếp tới 0056.

## Lùi lại

Không có migration xuống. Muốn lùi sau khi deploy thì **khôi phục DB từ bản sao lưu** của
`deploy.sh` (chụp ngay trước khi migrate); `deploy.sh` không tự lùi ảnh khi đã có migration mới.
Lùi bằng tay (mất phiên bản giá khu vực, khung theo thứ, biểu phí và snapshot đã ghi):

```sql
BEGIN;
DROP TABLE session_tariff_snapshots;
DROP TABLE idle_fee_steps;
DROP FUNCTION idle_fee_steps_immutable();
DROP TRIGGER tariff_version_immutable ON tariff_versions;
DROP FUNCTION tariff_version_immutable();
DELETE FROM tariff_periods WHERE region_id IS NOT NULL OR cardinality(days) < 7;
ALTER TABLE tariff_periods DROP CONSTRAINT tariff_periods_operator_band_range_key;
ALTER TABLE tariff_periods DROP COLUMN days, DROP COLUMN region_id;
ALTER TABLE tariff_periods ADD CONSTRAINT tariff_periods_operator_band_range_key
  UNIQUE NULLS NOT DISTINCT (operator_id, site_id, band, time_start, time_end, effective_from);
ALTER TABLE tariff_periods RENAME COLUMN tariff_version_id TO plan_id;
-- … đổi ngược tên constraint/index/sequence, bỏ các cột mới của tariff_versions, rồi:
ALTER TABLE tariff_versions RENAME TO tariff_plans;
DELETE FROM _migrations WHERE name = '0056_tariff-versions';
COMMIT;
```
