# Nhật ký migration 0060 — Admin chính, mã một lần, email tài khoản, nhật ký tài khoản (ADR-0035)

Ngày 28/12/2026. File `apps/csms/drizzle/0060_staff-accounts.sql`, sau 0059 (T271). Số 0056, 0057 (T253) và
0058 (T270) do PR khác giữ chỗ; `migrate.mjs` áp theo tên file và bỏ qua file đã áp nên thứ tự merge không
quan trọng. Nếu một PR khác lấy 0060 trước thì đổi số file này trước khi merge.

## Thay đổi

1. `admins.is_master boolean NOT NULL DEFAULT false`. Backfill: Admin `active` có id nhỏ nhất thành Admin
   chính. Partial unique index `admins_single_master_key ON admins (is_master) WHERE is_master`: không quá
   một Admin chính. DB mới (chưa có Admin lúc migrate): `demo/seed.sql` đặt `admin.demo@powerme.test`.
2. `account_tokens`: `user_id` (FK users), `purpose` = `password_reset`, `token_hash bytea`
   UNIQUE, đúng 32 byte (SHA-256), `expires_at > created_at`, `used_at` / `voided_at` (không cùng có).
   Index `user_id`.
3. `account_emails`: hàng đợi + nhật ký email tài khoản. `kind` ∈ `welcome, password_reset,
   password_changed, account_locked, account_unlocked, role_changed`; `status` ∈ `pending,
   sent, failed, skipped, cancelled, expired`; `detail jsonb` object (không chứa mã; email chào mừng giữ mật khẩu ban đầu
   ở dạng mã hoá trong `detail.sealed`, xoá khi email kết thúc);
   `sent_at` có ⇔ `sent`. Index `user_id` và partial `(next_attempt_at) WHERE status = 'pending'`.
4. `admin_audit_events`: `actor_user_id`, `target_user_id` (FK users, có thể NULL), `action` (chữ thường,
   gạch dưới, 3–40 ký tự), `detail jsonb` object, `ip` ≤ 64 ký tự. Trigger
   `session_status_history_append_only()` chặn UPDATE / DELETE. Index actor, target, `(created_at DESC, id
   DESC)`.
5. `users.activated_at timestamptz DEFAULT now()`: lần đăng nhập dashboard thành công đầu tiên. Tài khoản
   nhân viên / Admin do Admin tạo chèn NULL ("chờ kích hoạt"); đăng nhập lần đầu đặt `now()` (một câu lệnh,
   kèm nhật ký `account_activated`). Backfill: mọi tài khoản đã có = `created_at`; tài xế mới nhận mặc định.
6. `operator_staff.staff_role`: bỏ chức vụ (ADR-0035, một vai trò Operator). Cột giữ lại, `DEFAULT 'manager'`,
   mọi dòng `technician` thành `manager`, có COMMENT "không dùng". Ứng dụng không đọc / ghi nữa; xoá cột và
   enum `staff_role` ở migration sau.
7. `users.password_change_required boolean NOT NULL DEFAULT false` (T272): true khi Admin tạo tài khoản (mật
   khẩu do Admin đặt). RolesGuard trả 403 `password_change_required` cho mọi route trừ xem hồ sơ (`GET …/me`) và
   đổi mật khẩu; đổi mật khẩu hoặc đặt lại bằng link đặt về false, không bật lại. Backfill: false (tài khoản
   đã có đã tự chọn mật khẩu; seed demo không bị chặn).

Một transaction. Bảng có sẵn chỉ đổi: cột mới của `admins` và `users`, mặc định + dữ liệu `operator_staff.staff_role`.

Drizzle: `src/db/schema/accounts.ts` (ba bảng mới), `src/db/schema/users.ts` (`admins.isMaster`, `users.activatedAt`, `users.passwordChangeRequired`, `operatorStaff.staffRole` có mặc định). Thiết kế
vật lý: `docs/THIET-KE-CSDL-VAT-LY.md` (mục ADR-0035).

## Vì sao

ADR-0035: chỉ Admin chính quản lý Admin khác; Admin đặt mật khẩu ban đầu, email chào mừng gửi kèm, tài khoản
kích hoạt ở lần đăng nhập đầu và phải đổi mật khẩu ở lần đó (T272); quên mật khẩu thì Admin gửi link email
dùng một lần (T272, không có trang tự đặt lại); người dùng đổi mật khẩu ở hồ sơ; mọi thay đổi nhạy cảm có nhật ký và email báo chủ tài khoản.

## Kiểm

- `test/staff-accounts.integration.test.ts`: trigger chỉ thêm của `admin_audit_events`; DB chỉ giữ hash của
  mã trong email; luật Admin chính, email chào mừng, kích hoạt, quên / đặt lại / đổi mật khẩu, email, nhật ký, giới hạn.
- `test/fe19-admin-user-actions.integration.test.ts`, `test/nfr05-role-matrix.integration.test.ts`: Admin
  của test là Admin chính.
