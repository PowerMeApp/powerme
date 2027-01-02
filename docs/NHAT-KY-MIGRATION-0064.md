# Nhật ký migration 0064 — ưu đãi phiên sạc (T259 phần K + B)

File: `apps/csms/drizzle/0064_session-discounts.sql` · Schema TS: `apps/csms/src/db/schema/tariffs.ts` (chỉ
`session_tariff_segments`; `charging_statements` chỉ có ở SQL 0004) · Nghiệp vụ:
`apps/csms/src/sessions/discounts.ts`, `session-discounts.ts`, `charge-settlement.service.ts` · Test:
`test/migration-0064.integration.test.ts`, `test/t259b-session-discounts.integration.test.ts` · Quyết định:
[ADR-0038](adr/0038-uu-dai-ap-luc-quyet-toan.md).

## Vì sao

BR-P74: quyết toán trừ ưu đãi gói thành viên rồi một khuyến mãi. Bảng kê, chi tiết phiên và báo cáo phải nói
được tiền giảm là bao nhiêu, theo gói hay theo mã nào, mà không tính lại từ giá trị hiện tại của mã.

## Thay đổi

1. `session_tariff_segments`: `plan_discount_milli_vnd`, `promo_discount_milli_vnd` `numeric(40,0) NOT NULL
   DEFAULT 0`, CHECK `session_tariff_segments_discount_check` (≥ 0). `exact_amount_milli_vnd` vẫn là tiền trước
   giảm.
2. `charging_statements`: `driver_subscription_id` (FK → `driver_subscriptions`, NO ACTION, có index),
   `plan_discount_vnd`, `promo_discount_vnd` `bigint NOT NULL DEFAULT 0`, CHECK
   `charging_statements_discount_check`: ≥ 0, và giảm theo gói thì phải có gói.

Mã khuyến mãi đã áp ghi ở cột có sẵn `sessions.promotion_id`. `driver_subscription_id` ghi khi phiên có gói, kể
cả khi giảm 0 đồng vì chạm giá sàn.

## Backfill

Không có. Phiên đã quyết toán giữ 0 / NULL và không được tính lại.

## Cách kiểm

```bash
cd apps/csms
DATABASE_URL=postgresql://powerme:powerme@127.0.0.1:54330/powerme_test \
  node scripts/run-jest.cjs --runInBand test/migration-0064.integration.test.ts
```

## Lùi

Lùi mã nguồn thì không cần lùi migration: cột mới có giá trị mặc định, mã cũ ghi được. Chỉ bỏ cột khi chưa có
phiên nào được giảm:

```sql
ALTER TABLE charging_statements DROP COLUMN driver_subscription_id, DROP COLUMN plan_discount_vnd,
  DROP COLUMN promo_discount_vnd;
ALTER TABLE session_tariff_segments DROP COLUMN plan_discount_milli_vnd, DROP COLUMN promo_discount_milli_vnd;
```
