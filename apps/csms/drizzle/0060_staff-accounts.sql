-- =============================================================================
-- PowerMe CSMS — migration 0060_staff-accounts (Admin chính, đặt lại / đổi mật khẩu, email tài khoản)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0059. Số 0056, 0057 (T253) và 0058 (T270) do
-- PR khác giữ chỗ; migrate.mjs áp theo tên file và bỏ qua file đã áp, nên thứ tự merge không quan
-- trọng. File này chỉ tham chiếu users, admins.
-- Schema Drizzle (apps/csms/src/db/schema/accounts.ts, users.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0060.md. ADR-0035.
--
-- 1. admins.is_master: đúng một Admin chính, cố định (không có route cấp / gỡ). Chỉ Admin chính tạo,
--    xem, sửa, khoá Admin khác và đổi vai trò. Backfill: Admin đang hoạt động có id nhỏ nhất. DB mới
--    (chưa có Admin lúc migrate): demo/seed.sql gán admin.demo. Index duy nhất bảo đảm không quá một.
-- 2. account_tokens: mã dùng một lần cho đặt lại mật khẩu (30 phút). Chỉ lưu SHA-256 của mã (32 byte);
--    mã thật chỉ nằm trong email.
-- 3. account_emails: hàng đợi email tài khoản (chào mừng kèm mật khẩu ban đầu, đặt lại mật khẩu, báo
--    đổi mật khẩu, khoá / mở khoá, đổi vai trò). Mã đặt lại tạo lúc gửi; mật
--    khẩu ban đầu chỉ nằm trong detail ở dạng mã hoá (AES-256-GCM) và bị xoá khi email kết thúc.
-- 5. users.activated_at: tài khoản nhân sự / Admin mới tạo là "chờ kích hoạt" (NULL) cho tới lần đăng
--    nhập thành công đầu tiên. Backfill: mọi tài khoản đã có = created_at (đã dùng được từ trước).
-- 6. operator_staff.staff_role: bỏ chức vụ (một vai trò Operator duy nhất). Ứng dụng không đọc / ghi cột
--    này nữa; giữ cột (DEFAULT 'manager', mọi dòng thành 'manager') để seed và test cũ vẫn chèn được.
--    Xoá cột + kiểu enum ở migration sau khi hết khoá merge.
-- 7. users.password_change_required (T272): tài khoản do Admin tạo phải đổi mật khẩu ở lần đăng nhập đầu,
--    một lần duy nhất; khi còn true, RolesGuard từ chối mọi API trừ xem hồ sơ và đổi mật khẩu. Đổi mật
--    khẩu hoặc đặt lại bằng link thì về false. Backfill: false (tài khoản đã có tự chọn mật khẩu rồi).
-- 4. admin_audit_events: nhật ký chỉ thêm của mọi thay đổi tài khoản nhạy cảm (ai, với ai, làm gì,
--    lúc nào, IP). Trigger chặn UPDATE / DELETE như các bảng lịch sử khác.
--
-- FK NO ACTION (C3: không thêm CASCADE ngoài danh sách đã duyệt). Cả file trong MỘT transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. Admin chính.
ALTER TABLE admins ADD COLUMN is_master boolean NOT NULL DEFAULT false;
UPDATE admins SET is_master = true
WHERE user_id = (
  SELECT a.user_id FROM admins a JOIN users u ON u.id = a.user_id
  WHERE u.account_status = 'active' ORDER BY u.id LIMIT 1
);
CREATE UNIQUE INDEX admins_single_master_key ON admins (is_master) WHERE is_master;
COMMENT ON COLUMN admins.is_master IS
  'Admin chính: duy nhất (index admins_single_master_key), cố định; tạo / quản lý Admin, đổi vai trò.';

-- 2. Mã dùng một lần.
CREATE TABLE account_tokens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id),
  purpose text NOT NULL,
  token_hash bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  voided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_tokens_token_hash_key UNIQUE (token_hash),
  CONSTRAINT account_tokens_purpose_check CHECK (purpose = 'password_reset'),
  CONSTRAINT account_tokens_hash_length_check CHECK (octet_length(token_hash) = 32),
  CONSTRAINT account_tokens_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT account_tokens_single_end_check CHECK (used_at IS NULL OR voided_at IS NULL)
);
CREATE INDEX account_tokens_user_id_idx ON account_tokens (user_id);
COMMENT ON TABLE account_tokens IS
  'Mã đặt lại mật khẩu: chỉ lưu SHA-256, dùng một lần; mã mới hoặc đổi mật khẩu huỷ mã cũ.';

-- 3. Hàng đợi email tài khoản.
CREATE TABLE account_emails (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id),
  kind text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  status_reason text,
  attempt_count integer NOT NULL DEFAULT 0,
  unfinished_claims integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_emails_kind_check CHECK (kind IN (
    'welcome', 'password_reset', 'password_changed', 'account_locked', 'account_unlocked',
    'role_changed')),
  CONSTRAINT account_emails_status_check CHECK (status IN (
    'pending', 'sent', 'failed', 'skipped', 'cancelled', 'expired')),
  CONSTRAINT account_emails_detail_check CHECK (jsonb_typeof(detail) = 'object'),
  CONSTRAINT account_emails_attempt_count_check CHECK (attempt_count >= 0),
  CONSTRAINT account_emails_unfinished_claims_check CHECK (unfinished_claims >= 0),
  CONSTRAINT account_emails_sent_check CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);
CREATE INDEX account_emails_user_id_idx ON account_emails (user_id);
CREATE INDEX account_emails_pending_next_attempt_idx ON account_emails (next_attempt_at)
  WHERE status = 'pending';
COMMENT ON TABLE account_emails IS
  'Hàng đợi + nhật ký email tài khoản (ADR-0035). Không chứa mã; mật khẩu ban đầu chỉ ở dạng mã hoá, xoá khi xong.';

-- 4. Nhật ký thay đổi tài khoản (chỉ thêm).
CREATE TABLE admin_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id bigint REFERENCES users (id),
  target_user_id bigint REFERENCES users (id),
  action text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_audit_events_action_check CHECK (action ~ '^[a-z_]{3,40}$'),
  CONSTRAINT admin_audit_events_detail_check CHECK (jsonb_typeof(detail) = 'object'),
  CONSTRAINT admin_audit_events_ip_check CHECK (ip IS NULL OR char_length(ip) <= 64)
);
CREATE INDEX admin_audit_events_actor_user_id_idx ON admin_audit_events (actor_user_id);
CREATE INDEX admin_audit_events_target_user_id_idx ON admin_audit_events (target_user_id);
CREATE INDEX admin_audit_events_created_at_idx ON admin_audit_events (created_at DESC, id DESC);
CREATE TRIGGER admin_audit_events_append_only BEFORE UPDATE OR DELETE ON admin_audit_events
  FOR EACH ROW EXECUTE FUNCTION session_status_history_append_only();
COMMENT ON TABLE admin_audit_events IS
  'Nhật ký chỉ thêm: tạo / sửa / khoá Admin, đổi quyền kích hoạt, đặt lại và đổi mật khẩu.';

-- 5. Kích hoạt khi đăng nhập lần đầu.
ALTER TABLE users ADD COLUMN activated_at timestamptz DEFAULT now();
UPDATE users SET activated_at = created_at;
COMMENT ON COLUMN users.activated_at IS
  'Lần đăng nhập dashboard thành công đầu tiên; NULL = tài khoản nhân sự / Admin chờ kích hoạt.';

-- 6. Bỏ chức vụ: cột còn lại, không dùng.
ALTER TABLE operator_staff ALTER COLUMN staff_role SET DEFAULT 'manager';
UPDATE operator_staff SET staff_role = 'manager' WHERE staff_role <> 'manager';
COMMENT ON COLUMN operator_staff.staff_role IS
  'KHÔNG DÙNG từ ADR-0035 (một vai trò Operator). Luôn manager; xoá ở migration sau.';

-- 7. Đổi mật khẩu bắt buộc ở lần đăng nhập đầu (T272).
ALTER TABLE users ADD COLUMN password_change_required boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN users.password_change_required IS
  'T272: true = mật khẩu do Admin đặt, phải đổi trước khi dùng API khác. Về false khi đổi / đặt lại.';

COMMIT;
