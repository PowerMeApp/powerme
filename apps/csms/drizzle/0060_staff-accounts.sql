-- =============================================================================
-- PowerMe CSMS — migration 0060_staff-accounts (Admin chính, quên / đổi mật khẩu, email tài khoản)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0059. Số 0056, 0057 (T253) và 0058 (T270) do
-- PR khác giữ chỗ; migrate.mjs áp theo tên file và bỏ qua file đã áp, nên thứ tự merge không quan
-- trọng. File này chỉ tham chiếu users, admins.
-- Schema Drizzle (apps/csms/src/db/schema/accounts.ts, users.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0060.md. ADR-0034.
--
-- 1. admins.is_master: chỉ Admin chính được tạo, sửa, khoá Admin khác và đổi quyền Admin chính.
--    Backfill: Admin đang hoạt động có id nhỏ nhất (trên demo là admin.demo) thành Admin chính, để
--    luôn có ít nhất một người quản lý được các Admin.
-- 2. account_tokens: mã dùng một lần cho đặt lại mật khẩu (30 phút) và lời mời đặt mật khẩu (72 giờ).
--    Chỉ lưu SHA-256 của mã (32 byte); mã thật chỉ nằm trong email.
-- 3. account_emails: hàng đợi email tài khoản (lời mời, đặt lại mật khẩu, báo đổi mật khẩu, khoá /
--    mở khoá, đổi vai trò). Không lưu mã hay mật khẩu: mã được tạo lúc gửi.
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
COMMENT ON COLUMN admins.is_master IS
  'Admin chính: quản lý Admin khác và quyền Admin chính. Luôn còn ít nhất một (kiểm ở API, khoá hàng).';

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
  CONSTRAINT account_tokens_purpose_check CHECK (purpose IN ('password_reset', 'invite')),
  CONSTRAINT account_tokens_hash_length_check CHECK (octet_length(token_hash) = 32),
  CONSTRAINT account_tokens_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT account_tokens_single_end_check CHECK (used_at IS NULL OR voided_at IS NULL)
);
CREATE INDEX account_tokens_user_id_idx ON account_tokens (user_id);
COMMENT ON TABLE account_tokens IS
  'Mã đặt lại mật khẩu / lời mời: chỉ lưu SHA-256, dùng một lần; mã mới hoặc đổi mật khẩu huỷ mã cũ.';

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
    'invite', 'password_reset', 'password_changed', 'account_locked', 'account_unlocked',
    'role_changed', 'master_changed')),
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
  'Hàng đợi + nhật ký email tài khoản (ADR-0034). Không chứa mã hay mật khẩu: mã tạo lúc gửi.';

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
  'Nhật ký chỉ thêm: tạo / sửa / khoá Admin, đổi quyền Admin chính, lời mời, đặt lại và đổi mật khẩu.';

COMMIT;
