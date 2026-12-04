# Nhật ký migration 0051 — lịch sử biểu giá, người tạo khuyến mãi (T210c)

File: `apps/csms/drizzle/0051_tariff-plans.sql` · Schema TS: `apps/csms/src/db/schema/tariffs.ts` ·
Route: `apps/csms/src/operator-api/tariff-plans.ts` · Test: `test/migration-0051.integration.test.ts`,
`test/t210c-tariff-plans.integration.test.ts`.

## Vì sao

Màn "Biểu giá" mới cho Admin (giá chung) và Operator (giá riêng của trạm) là **lịch sử**: mỗi lần
tạo giá mới từ một ngày là một mục, xem chi tiết được, không sửa, không xoá, không dùng lại (quyết
định của Nghĩa 04/12/2026). Trước 0051, một "biểu giá" chỉ là các dòng `tariff_periods` cùng
`effective_from`: không có mã để mở chi tiết, không biết ai tạo, và lịch sắp áp dụng bị thay thì mất
dấu. Khuyến mãi cũng không ghi ai tạo / ai kết thúc.

## Thay đổi

1. Bảng `tariff_plans`: mỗi lần tạo giá mới là một dòng, chỉ thêm.
   - `operator_id` (FK `operators`, ON DELETE CASCADE như các bảng con khác của đơn vị),
     `site_id` (FK `sites`, NULL = biểu giá chung của Admin; có = giá riêng của trạm).
   - `periods jsonb`: khung giờ như người dùng nhập; CHECK là mảng 1–24 phần tử (phủ kín ngày kiểm ở
     API, `tariff_gap_or_overlap`).
   - `effective_from date NOT NULL`: ngày bắt đầu (00:00 giờ VN).
   - `replaced_at`, `replaced_by` (FK `tariff_plans`): bị thay **trước khi bắt đầu** — bởi một biểu
     giá mới cùng phạm vi và **cùng ngày bắt đầu** (`replaced_by` = biểu giá đó), hoặc khi trạm chuyển
     về giá chung từ đúng ngày đó (`replaced_by` NULL). CHECK `replaced_by` cần `replaced_at`.
   - `created_by` (FK `users`, NULL với dòng backfill), `created_at`, `updated_at`.
   - Index `(operator_id, site_id, effective_from)`, `site_id`, `replaced_by`, `created_by`.
2. `tariff_periods.plan_id` (FK `tariff_plans`, index): biểu giá sinh ra dòng giá.
3. `promotions.created_by`, `updated_by`, `ended_by` (FK `users`, index): người tạo, sửa lần cuối,
   bấm "Ngừng"; dòng cũ NULL = "Không rõ".

Trạng thái suy ra, không lưu: `replaced` (có `replaced_at`) · `upcoming` (`effective_from` > hôm
nay) · `in_use` (dòng giá phủ hôm nay) · `ended`. Ngày kết thúc lấy từ `effective_to` của các dòng
giá. Cách tính tiền (`tariffScope`, quyết toán, giữ tiền RFID) **không đổi**: vẫn chỉ đọc
`tariff_periods`.

## Quy tắc khi tạo giá mới (API, không phải migration)

Tạo giá mới cho một phạm vi từ ngày D (`createSchedule`, khoá dòng `operators`):
không ngày quá khứ; giá trạm không bắt đầu hôm nay; giá cùng phạm vi bắt đầu **đúng ngày D** bị thay
(xoá dòng giá, giữ biểu giá với `replaced_at`; đã có phiên dùng → 409 `schedule_in_use`); giá đang
mở qua ngày D kết thúc D − 1; giá mới kết thúc trước ngày bắt đầu kế tiếp (giá sắp áp dụng **khác
ngày** được giữ). "Dùng giá chung cho trạm" từ D làm hai bước đầu cho giá riêng của trạm.

## Backfill

Mỗi nhóm `(operator_id, site_id, effective_from)` có sẵn thành một biểu giá (khung giờ gom từ các
dòng, `created_by` NULL), dòng cũ trỏ về nó. Giá và ngày không đổi.

## Kiểm

- `test/migration-0051.integration.test.ts`: nâng cấp DB có hai lần đổi giá chung và một giá riêng
  của trạm → ba biểu giá đúng ngày và khung giờ, không còn dòng `plan_id` NULL, giá và ngày không đổi;
  khuyến mãi cũ để trống người; CHECK `periods` và `replaced_by`.
- `test/erd-alignment.integration.test.ts`: `tariff_plans_operator_id_fkey` nằm trong danh sách FK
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

Mất lịch sử biểu giá (kể cả biểu giá đã bị thay) và người tạo; giá đang tính không đổi.

## Dòng giá ghi ngoài API

Dòng `tariff_periods` ghi sau migration mà không qua route biểu giá (`demo/seed.sql`, script lab, SQL
tay) có `plan_id` NULL. Trước mỗi route `…/tariff-plans…` và trong mỗi lần tạo giá,
`adoptLooseRows` / `adoptIn` (`operator-api/tariff-plans.ts`) gom các dòng đó theo (trạm,
`effective_from`) thành biểu giá, nên trang Biểu giá luôn thấy đúng giá mà tính tiền đang dùng.
Không có dòng nào thì chỉ tốn một truy vấn. Cách tính tiền không đổi.
