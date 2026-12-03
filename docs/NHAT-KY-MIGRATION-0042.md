# Nhật ký migration 0042 — lịch sử trạng thái tài khoản, Admin đóng tài khoản (T228)

Ngày 03/12/2026. File `0042_user-status-events.sql`, sau 0041 (T209).

## Thêm

1. Enum `user_status_event`: `lock`, `unlock`, `self_close`, `admin_close`. Đây là các sự kiện của state
   machine tài khoản (`apps/csms/src/users/account-state-machine.ts`).
2. Bảng `user_status_events`: mỗi chuyển `users.account_status` một dòng, ghi cùng transaction với
   `UPDATE users`. Bảng chỉ thêm, không sửa.
   - `user_id`, `actor_user_id`: FK → `users` (NO ACTION). Người làm có thể là Admin hoặc chính tài
     xế (`self_close`), nên FK trỏ `users` chứ không phải `admins`.
   - `from_status`, `to_status`: `user_account_status`. CHECK `from_status <> to_status`.
   - `reason text NOT NULL`, CHECK `btrim(reason) <> ''`. Đây là ghi chú Admin nhập (body `note` của
     lock / unlock / close) hoặc lý do cố định của hệ thống (`driver_self_close`).
   - Index `(user_id, created_at)` cho `GET /admin/v1/users/{id}/status-events`; index
     `(actor_user_id)` theo luật mọi FK có index (A5).
3. Bảng `account_closure_reviews`: Admin đóng tài khoản tài xế mà ví còn số dư ≠ 0 thì tạo một việc cho
   CSKH, hiện ở Billing Exceptions (`closed_account_balances`).
   - `user_id` FK `users`, UNIQUE (`closed` là trạng thái cuối nên mỗi tài khoản tối đa một dòng);
     `credit_account_id` FK `credit_accounts`.
   - `balance_vnd bigint`: số dư lúc đóng, CHECK `<> 0` (âm được).
   - `created_by`, `resolved_by`: FK `admins(user_id)`, như `top_up_payment_conflicts.reviewed_by`.
   - CHECK `account_closure_reviews_resolved_check`: `resolved_at`, `resolved_by`, `resolution_note`
     cùng NULL, hoặc cùng có giá trị (ghi chú không rỗng).
   - Index cho từng FK + partial index `(created_at) WHERE resolved_at IS NULL` cho danh sách mở.

## Không backfill

Lý do khoá / mở khoá trước T228 chỉ nằm trong log (`AdminUsers`), không có nguồn để dựng lại. Hai bảng
bắt đầu rỗng; tài khoản cũ giữ nguyên trạng thái.

## Vì sao không dùng bảng có sẵn

- `top_up_payment_conflicts` có cùng kiểu "review" nhưng gắn với một top-up; đóng tài khoản không gắn
  với top-up nào.
- Cột trên `credit_accounts` (vd. `closed_at`) không dùng được: Admin đóng tài khoản **giữ nguyên ví**
  (để CSKH còn ghi sổ được, xem `billing/admin-account-closure.ts`), và cần lưu người làm, lúc xử lý,
  ghi chú.

## Code và tài liệu đi kèm

- Drizzle: `src/db/schema/enums.ts` (`userStatusEventEnum`), `users.ts` (`userStatusEvents`),
  `billing.ts` (`accountClosureReviews`).
- Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md` (mục `user_status_events`, `account_closure_reviews`).

## Kiểm

- `test/migration-0042.integration.test.ts`: nâng cấp DB 0000…0041 có tài khoản sẵn (không backfill),
  enum, CHECK / FK của `user_status_events`, schema TS khớp.
- `test/t228-account-state.integration.test.ts`: lịch sử của từng chuyển qua HTTP, CHECK / UNIQUE của
  `account_closure_reviews`.
