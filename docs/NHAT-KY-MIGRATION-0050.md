# Nhật ký migration 0050 — điều chỉnh credit có duyệt, lịch sử trạng thái thanh toán (T233)

Ngày 04/12/2026. File `0050_credit-adjustments-payment-events.sql`, sau 0048 (T229). Ban đầu đánh
số 0048, đổi sang 0050 khi gộp main vì T229 (#374) đã dùng 0048; 0047 (#366) và 0049 (#376) do PR
khác giữ chỗ, chưa merge. `scripts/migrate.mjs` sắp theo tên file và chỉ bỏ qua file đã có trong
`_migrations`, nên 0050 áp trước 0047 / 0049 vẫn được, và hai số đó áp sau cũng được.

## Thêm

1. Enum:
   - `credit_adjustment_status`: `pending_approval`, `applied`, `rejected`
     (`billing/credit-adjustment-state-machine.ts`);
   - `manual_adjustment_reason`: `compensation`, `cs_promotion`, `correction`, `other`. Đây là lý do
     nội bộ, không trả cho app tài xế. Khác `credit_adjustment_reason` (0036), là lý do của dòng sổ cái;
   - `payment_status_event_kind`: `top_up`, `refund`;
   - `payment_status_event_source`: `create`, `ipn`, `querydr`, `expire`, `admin`, `recheck`,
     `return`, `system`.
2. Bảng `credit_adjustments`: mỗi lần Admin điều chỉnh credit thủ công là một dòng.
   - `user_id` FK `users`, `credit_account_id` FK `credit_accounts`.
   - `created_by`, `decided_by` FK `admins(user_id)`.
   - `credit_transaction_id` FK `credit_transactions`, UNIQUE: mỗi điều chỉnh tối đa một dòng sổ.
   - `amount_vnd bigint`, CHECK `<> 0`. Âm = trừ ví.
   - `note`: trim, 10–500 ký tự, cùng quy tắc `credit_transactions_note_check`.
   - `decision_note`: chỉ khi `rejected`, trim, 1–500 ký tự.
   - `idempotency_key`: UNIQUE, 8–64 ký tự.
   - CHECK `applied_check`: `applied` ⇔ có `credit_transaction_id`.
   - CHECK `decided_check`:
     - `decided_by` và `decided_at` cùng NULL hoặc cùng có giá trị;
     - `pending_approval` chưa có người quyết;
     - `rejected` có người quyết và ghi chú.
   - CHECK `four_eyes_check`: dòng `applied` có người duyệt thì người duyệt khác người tạo. Dưới ngưỡng
     là `applied` với `decided_*` NULL. Người tạo được tự từ chối (= huỷ, Khang chốt 04/12), nên
     `rejected` cho phép `decided_by = created_by`.
   - Index: mỗi FK (A5); `(status, created_at)` cho hàng chờ duyệt.
3. Bảng `payment_status_events`: mỗi chuyển `top_ups.status` (STM-4) và `refunds.status` (STM-10) là
   một dòng, ghi cùng transaction bởi `billing/payment-status-events.ts` (không dùng trigger). Bảng chỉ
   thêm, không sửa, nên không có `updated_at`.
   - `ref_id bigint`: `top_ups.id` hoặc `refunds.id` theo `kind`. Đa hình nên không có FK; hai bảng đó
     không xoá dòng.
   - `from_status` (NULL khi tạo), `to_status`: `text` + CHECK theo `kind`, vì `top_up_status` và
     `refund_status` là hai enum khác nhau. CHECK `from_status <> to_status`.
   - CHECK `create_check`: `from_status` NULL chỉ với nguồn `create` (tài xế tạo top-up), `admin`
     (Admin hoàn / hoàn khoản trễ tạo refund) hoặc `system` (refund do đóng tài khoản).
   - CHECK `actor_check`: `create` / `admin` có `actor_user_id`, các nguồn khác thì không.
   - Index `(kind, ref_id, at)` cho trang chi tiết; `(actor_user_id)` theo A5.

## Vì sao không sửa `credit_transactions`

Dòng sổ của điều chỉnh tay vẫn là `adjustment` + `adjustment_reason = 'manual'`, mọi cột T151 để NULL,
nên qua được cả `credit_transactions_adjustment_reason_check` và
`credit_transactions_session_correction_check`. Người tạo, lý do, ghi chú, khoá không đặt được lên dòng
sổ, vì CHECK của 0038 cấm `created_by_user_id` / `note` / `idempotency_key` trên mọi dòng không phải
`session_correction`. Một yêu cầu chờ duyệt cũng chưa có dòng sổ nào. Vì vậy chúng nằm ở bảng riêng, nối
bằng `credit_transaction_id`.

## Nguồn `recheck` và `return`

Hai giá trị này có trong enum nhưng không có đường ghi:

- `return`: Return URL không bao giờ ghi DB (nguyên tắc 1 của billing).
- `recheck`: `TopUpService.recheckTopUp` chỉ nhận top-up `expired` (trạng thái cuối của STM-4) nên
  không đổi `status`; kết quả chỉ là khoản trễ, đã ghi, hoặc mâu thuẫn (Khang chốt 04/12).

## Không backfill

Lịch sử trạng thái trước 0050 chỉ có trong log, không có nguồn để dựng lại. Hai bảng bắt đầu rỗng.
Top-up và refund cũ chỉ có dòng event cho các chuyển xảy ra sau khi áp 0050.

## Code và tài liệu đi kèm

- Drizzle: `src/db/schema/enums.ts`, `billing.ts` (`creditAdjustments`, `paymentStatusEvents`).
- Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md`.
- Code: `billing/credit-adjustment.service.ts`, `billing/payment-status-events.ts`.

## Kiểm

- `test/migration-0050.integration.test.ts`:
  - nâng cấp DB có mọi migration trước 0050 (đến 0048) và một top-up sẵn, không backfill;
  - enum;
  - từng CHECK / UNIQUE / FK, gồm người tạo tự từ chối hợp lệ;
  - index của FK, FK để NO ACTION;
  - schema TS khớp.
- `test/t233-credit-adjustments.integration.test.ts`: luồng điều chỉnh qua HTTP.
- Các test billing có sẵn: thêm assertion số dòng event cho từng chuyển (xem mô tả PR T233).
