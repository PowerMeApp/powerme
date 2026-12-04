# Nhật ký migration 0051 — biểu giá có tên, người tạo khuyến mãi (T210c)

Ngày 04/12/2026. File `0051_tariff-plans.sql`, sau 0050 (T233). Làm trên nhánh T210
(`wp4/t210c-bang-gia-khuyen-mai`, nối tiếp #365).

## Vì sao

Màn "Biểu giá" mới cho Admin (giá chung) và Operator (giá riêng của trạm) cần biểu giá **có tên**,
lưu nháp, đặt làm đang dùng, sửa, xoá, lọc. Trước 0051, một "biểu giá" chỉ là các dòng
`tariff_periods` cùng `effective_from`: không có tên, không có nháp, không biết ai tạo. Khuyến mãi
cũng không ghi ai tạo hay ai kết thúc sớm.

## Thêm

1. Bảng `tariff_plans`: một biểu giá có tên.
   - `operator_id` FK `operators` **CASCADE** (như `tariff_periods.operator_id`: bảng giá thuộc về
     operator). `site_id` FK `sites`, NULL = biểu giá chung (Admin), có = giá riêng của trạm.
   - `name varchar(80)`, CHECK đã trim và dài 1–80. UNIQUE INDEX `tariff_plans_name_key`
     `(operator_id, coalesce(site_id, 0), lower(name))`: không trùng tên trong một phạm vi, không phân
     biệt hoa thường; hai trạm khác nhau được trùng tên.
   - `periods jsonb`: các khung giờ như người dùng nhập, CHECK là mảng 1–24 phần tử. Phủ đủ
     00:00–24:00 kiểm ở API (`parsePeriods`, như PUT /tariffs).
   - `created_by`, `updated_by` FK `users` (thường), mỗi cột một index (A5).
2. `tariff_periods.plan_id` FK `tariff_plans` (thường) + index. Dòng giá sinh ra khi "đặt làm đang
   dùng" trỏ về biểu giá. Một biểu giá áp dụng nhiều lần thì có nhiều nhóm `effective_from`.
3. `promotions.created_by`, `updated_by`, `ended_by` FK `users` (thường) + index từng cột.

## Không lưu hai lần

Ngày hiệu lực và trạng thái của biểu giá **suy ra** từ các dòng `tariff_periods` của nó
(`operator-api/tariff-plans.ts`, `PLANS_SQL`):

- không có dòng nào → `draft` (nháp; tính tiền không thấy);
- nhóm bắt đầu sau hôm nay → `upcoming`;
- nhóm phủ hôm nay → `in_use`;
- chỉ còn nhóm đã hết → `ended`.

Cách tính tiền (`sessions/tariff-scope.ts`, quyết toán, giữ tiền RFID, tìm trạm, giả lập giá)
**không đổi**: vẫn đọc `tariff_periods` như trước.

## Backfill

Mỗi nhóm `(operator_id, site_id, effective_from)` có sẵn thành một biểu giá, tên
`Biểu giá chung từ dd/mm/yyyy` hoặc `Biểu giá <site_code> từ dd/mm/yyyy`, `periods` lấy từ các dòng
(24:00 giữ là `24:00`), `created_at` = dòng sớm nhất. Mọi dòng cũ được gán `plan_id`. Người tạo để
NULL ("không rõ"). Khuyến mãi cũ: ba cột người để NULL.

## Kiểm

- `test/migration-0051.integration.test.ts`: nâng cấp DB có hai lần đổi giá chung và một giá riêng
  của trạm → ba biểu giá đúng tên và khung giờ, không còn dòng `plan_id` NULL, giá và ngày không đổi;
  khuyến mãi cũ để trống người; UNIQUE tên (hoa thường), CHECK tên và `periods`.
- `test/t210c-tariff-plans.integration.test.ts`: luồng nghiệp vụ qua HTTP.
- `test/erd-alignment.integration.test.ts`: thêm `tariff_plans_operator_id_fkey` vào danh sách
  CASCADE.

## Lùi lại

```sql
BEGIN;
ALTER TABLE promotions DROP COLUMN ended_by, DROP COLUMN updated_by, DROP COLUMN created_by;
ALTER TABLE tariff_periods DROP COLUMN plan_id;
DROP TABLE tariff_plans;
DELETE FROM _migrations WHERE name = '0051_tariff-plans';
COMMIT;
```

Mất tên biểu giá, nháp và người tạo; giá đang tính không đổi.

## Dòng giá ghi ngoài API (bổ sung)

Dòng `tariff_periods` ghi sau migration mà không qua route biểu giá (`demo/seed.sql`, script lab, SQL tay) có `plan_id` NULL. Trước mỗi route `…/tariff-plans…`, `adoptLooseRows` (`operator-api/tariff-plans.ts`) gom các dòng đó theo (trạm, `effective_from`) thành biểu giá đặt tên như backfill ("Biểu giá chung từ dd/mm/yyyy", "Biểu giá <mã trạm> từ …", thêm " (n)" nếu trùng tên), nên trang Biểu giá luôn thấy đúng giá mà tính tiền đang dùng. Không có dòng nào thì chỉ tốn một truy vấn `EXISTS`. Cách tính tiền không đổi.
