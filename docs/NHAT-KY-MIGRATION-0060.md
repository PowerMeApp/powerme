# Nhật ký migration 0060 — Admin chính, mã một lần, email tài khoản, nhật ký tài khoản (ADR-0034)

Ngày 28/12/2026. File `apps/csms/drizzle/0060_staff-accounts.sql`, sau 0059 (T271). Số 0056, 0057 (T253) và
0058 (T270) do PR khác giữ chỗ; `migrate.mjs` áp theo tên file và bỏ qua file đã áp nên thứ tự merge không
quan trọng. Nếu một PR khác lấy 0060 trước thì đổi số file này trước khi merge.

## Thay đổi

1. `admins.is_master boolean NOT NULL DEFAULT false`. Backfill: Admin `active` có id nhỏ nhất thành Admin
   chính (trên demo là `admin.demo@powerme.test`). Luật "luôn còn một Admin chính" kiểm ở API dưới khoá hàng.
2. `account_tokens`: `user_id` (FK users), `purpose` ∈ `password_reset|invite`, `token_hash bytea`
   UNIQUE, đúng 32 byte (SHA-256), `expires_at > created_at`, `used_at` / `voided_at` (không cùng có).
   Index `user_id`.
3. `account_emails`: hàng đợi + nhật ký email tài khoản. `kind` ∈ `invite, password_reset,
   password_changed, account_locked, account_unlocked, role_changed, master_changed`; `status` ∈ `pending,
   sent, failed, skipped, cancelled, expired`; `detail jsonb` object (không chứa mã / mật khẩu);
   `sent_at` có ⇔ `sent`. Index `user_id` và partial `(next_attempt_at) WHERE status = 'pending'`.
4. `admin_audit_events`: `actor_user_id`, `target_user_id` (FK users, có thể NULL), `action` (chữ thường,
   gạch dưới, 3–40 ký tự), `detail jsonb` object, `ip` ≤ 64 ký tự. Trigger
   `session_status_history_append_only()` chặn UPDATE / DELETE. Index actor, target, `(created_at DESC, id
   DESC)`.

Một transaction. Không đổi bảng có sẵn ngoài cột mới của `admins`.

Drizzle: `src/db/schema/accounts.ts` (ba bảng mới), `src/db/schema/users.ts` (`admins.isMaster`). Thiết kế
vật lý: `docs/THIET-KE-CSDL-VAT-LY.md` (mục ADR-0034).

## Vì sao

ADR-0034: chỉ Admin chính quản lý Admin khác; người dùng tự đặt / đặt lại / đổi mật khẩu bằng link email
dùng một lần; mọi thay đổi nhạy cảm có nhật ký và email báo chủ tài khoản.

## Kiểm

- `test/staff-accounts.integration.test.ts`: trigger chỉ thêm của `admin_audit_events`; DB chỉ giữ hash của
  mã trong email; luật Admin chính, lời mời, quên / đặt lại / đổi mật khẩu, email, nhật ký, giới hạn.
- `test/fe19-admin-user-actions.integration.test.ts`, `test/nfr05-role-matrix.integration.test.ts`: Admin
  của test là Admin chính.
