# Nhật ký migration 0063 — gói thành viên (T259 phần A)

File: `apps/csms/drizzle/0063_subscriptions.sql` · Schema TS: `apps/csms/src/db/schema/enums.ts`,
`billing.ts`, `subscriptions.ts` · Nghiệp vụ: `apps/csms/src/subscriptions/` · Test:
`test/migration-0063.integration.test.ts`, `test/t259a-subscriptions.integration.test.ts`,
`test/t259a-subscription-plans.integration.test.ts` · Quyết định:
[ADR-0037](adr/0037-goi-thanh-vien-tru-vi.md).

## Vì sao

FR-27, BR-P72, BR-P73, STM-12: Admin bán gói tháng / năm, tài xế trả bằng ví. Người đang dùng giữ
giá và quyền lợi của phiên bản đã mua, nên gói có phiên bản và bản đã mở bán phải bất biến ở mức DB.

## Thay đổi

1. Enum `credit_transaction_type` thêm `subscription_fee` (transaction riêng, COMMIT trước, mẫu 0061).
2. CHECK `credit_transactions_subscription_fee_check`: số âm, không có `top_up_id`, `session_id`,
   `reservation_id`. Nối ngược qua `subscription_periods.credit_transaction_id`.
3. `subscription_plans`, `plan_benefits`: gói có phiên bản và quyền lợi. Trigger
   `subscription_plan_immutable`, `plan_benefits_immutable` (SQLSTATE 23514).
4. `driver_subscriptions`: gói của tài xế; unique một phần giữ tối đa một gói chưa hết hạn.
5. `subscription_periods`: mỗi lần thu phí một dòng (biên nhận, số liệu).

`created_at` của hai bảng cuối NOT NULL và **không có DEFAULT**: ứng dụng ghi mọi mốc của một thao tác
từ cùng một `now`, để biên nhận và số liệu theo ngày không lệch với kỳ.

FK đều NO ACTION, mỗi FK có index. Vì vậy xoá nháp phải xoá `plan_benefits` trước, cùng transaction.

## Backfill

Không có. Không seed gói nào.

## Cách kiểm

```bash
cd apps/csms
DATABASE_URL=postgresql://powerme:powerme@127.0.0.1:54330/powerme_test \
  node scripts/run-jest.cjs --runInBand test/migration-0063.integration.test.ts
```

## Lùi

Không có migration lùi. Giá trị enum không gỡ được bằng `ALTER TYPE`; muốn lùi phải khôi phục DB từ bản
sao lưu của `deploy.sh`.
