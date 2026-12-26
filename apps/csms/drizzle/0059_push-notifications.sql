-- =============================================================================
-- PowerMe CSMS — migration 0059_push-notifications (T271-A: thiết bị nhận push, hàng đợi thông báo)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0055. Số 0056, 0057 (T253-B, C) và 0058
-- (T270) do PR khác giữ chỗ, chưa merge; migrate.mjs sắp theo tên file và chỉ bỏ qua file đã áp, nên
-- các số vào theo thứ tự nào cũng áp được. File này chỉ tham chiếu drivers, sessions.
-- Schema Drizzle (apps/csms/src/db/schema/notifications.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0059.md. ADR-0033.
--
-- 1. Bảng driver_push_devices: mỗi phiên đăng nhập của tài xế tối đa một mã Firebase (FID hoặc
--    registration token). Thu hồi chứ không xoá dòng (lịch sử gửi còn trỏ tới); thu hồi thì xoá mã.
--    Mã tối đa 1024 ký tự: UNIQUE btree chỉ chứa được khoảng 2704 byte mỗi khoá.
-- 2. Bảng session_notifications: vừa là hàng đợi gửi (giữ chỗ có hạn, billing/due-rows.ts) vừa là
--    nhật ký kết quả từng lần gửi cho Admin tra cứu. UNIQUE NULLS NOT DISTINCT chống gửi trùng.
-- 3. Index (mọi FK có index, A5) + COMMENT.
--
-- Không backfill (bảng mới). FK NO ACTION (C3). Cả file trong MỘT transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. Thiết bị nhận push.
CREATE TABLE driver_push_devices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  driver_id bigint NOT NULL REFERENCES drivers (user_id),
  login_session_id uuid,
  token_version integer NOT NULL,
  registration_kind text NOT NULL,
  registration_id text,
  platform text NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_push_devices_registration_id_key UNIQUE (registration_id),
  CONSTRAINT driver_push_devices_registration_kind_check CHECK (registration_kind IN ('fid', 'token')),
  CONSTRAINT driver_push_devices_registration_id_check CHECK (registration_id IS NULL
    OR (registration_id ~ '^[A-Za-z0-9_:.-]+$' AND char_length(registration_id) BETWEEN 10 AND 1024)),
  CONSTRAINT driver_push_devices_platform_check CHECK (platform IN ('android')),
  CONSTRAINT driver_push_devices_token_version_check CHECK (token_version >= 0),
  CONSTRAINT driver_push_devices_revoked_reason_check CHECK (revoked_reason IS NULL
    OR revoked_reason IN ('logout', 'logout_all', 'replaced', 'unregistered', 'app_request')),
  CONSTRAINT driver_push_devices_revoked_check CHECK ((revoked_at IS NULL) = (registration_id IS NOT NULL)),
  CONSTRAINT driver_push_devices_revoked_reason_pair_check CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);

-- 2. Hàng đợi + nhật ký thông báo.
CREATE TABLE session_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id bigint NOT NULL REFERENCES sessions (id),
  driver_id bigint NOT NULL REFERENCES drivers (user_id),
  kind text NOT NULL,
  episode_at timestamptz NOT NULL,
  notice_at timestamptz NOT NULL,
  channel text NOT NULL,
  device_id bigint REFERENCES driver_push_devices (id),
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  status_reason text,
  expires_at timestamptz NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  unfinished_claims integer NOT NULL DEFAULT 0,
  sent_at timestamptz,
  provider_message_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_notifications_dedupe_key
    UNIQUE NULLS NOT DISTINCT (session_id, kind, episode_at, channel, device_id),
  CONSTRAINT session_notifications_kind_check CHECK (kind IN
    ('target_soc_reached', 'charging_ended', 'idle_grace_ending', 'idle_fee_started')),
  CONSTRAINT session_notifications_channel_check CHECK (channel IN ('push', 'email')),
  CONSTRAINT session_notifications_device_check CHECK ((device_id IS NOT NULL) = (channel = 'push')),
  CONSTRAINT session_notifications_status_check CHECK (status IN
    ('pending', 'sent', 'failed', 'cancelled', 'expired', 'skipped')),
  CONSTRAINT session_notifications_status_reason_check CHECK (status_reason IS NULL
    OR status_reason ~ '^[a-z0-9_]{1,40}$'),
  CONSTRAINT session_notifications_title_check CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT session_notifications_body_check CHECK (char_length(body) BETWEEN 1 AND 500),
  CONSTRAINT session_notifications_attempt_count_check CHECK (attempt_count >= 0),
  CONSTRAINT session_notifications_unfinished_claims_check CHECK (unfinished_claims >= 0),
  CONSTRAINT session_notifications_sent_check CHECK ((sent_at IS NOT NULL) = (status = 'sent')),
  CONSTRAINT session_notifications_provider_message_id_check CHECK (provider_message_id IS NULL
    OR char_length(provider_message_id) <= 300)
);

-- 3. Index + COMMENT.
CREATE INDEX driver_push_devices_driver_id_idx ON driver_push_devices (driver_id);
CREATE INDEX driver_push_devices_active_idx ON driver_push_devices (driver_id, last_seen_at)
  WHERE revoked_at IS NULL;
CREATE INDEX driver_push_devices_login_session_idx ON driver_push_devices (login_session_id)
  WHERE revoked_at IS NULL;
CREATE INDEX session_notifications_session_id_idx ON session_notifications (session_id);
CREATE INDEX session_notifications_driver_id_idx ON session_notifications (driver_id);
CREATE INDEX session_notifications_device_id_idx ON session_notifications (device_id);
CREATE INDEX session_notifications_pending_next_attempt_idx ON session_notifications (next_attempt_at)
  WHERE status = 'pending';

COMMENT ON TABLE driver_push_devices IS
  'T271: mã Firebase của từng phiên đăng nhập tài xế (PUT /me/push-device). Thu hồi chứ không xoá; thu hồi thì xoá mã.';
COMMENT ON COLUMN driver_push_devices.login_session_id IS
  'Claim sid của access token (= jti refresh token). NULL: token phát trước BE-49 hoặc đăng nhập dev.';
COMMENT ON COLUMN driver_push_devices.token_version IS
  'Claim ver của access token lúc đăng ký. Thiết bị chỉ còn hiệu lực khi bằng users.token_version.';
COMMENT ON COLUMN driver_push_devices.registration_kind IS
  'fid: Firebase Installation ID (message.fid); token: registration token cũ (message.token).';
COMMENT ON TABLE session_notifications IS
  'T271: hàng đợi gửi push / email cho phiên sạc kiêm nhật ký kết quả. Một dòng mỗi (phiên, loại, lần ngừng sạc, kênh, thiết bị).';
COMMENT ON COLUMN session_notifications.episode_at IS
  'Lần ngừng sạc mà thông báo thuộc về (lần Charging cuối trước lúc ngừng; target_soc_reached: lúc bắt đầu phiên).';
COMMENT ON COLUMN session_notifications.next_attempt_at IS
  'Đến hạn gửi; khi đang gửi là hạn lease (billing/due-rows.ts).';
COMMENT ON COLUMN session_notifications.title IS
  'Nội dung đã gửi, để tra khiếu nại. Không chứa số dư, email, số điện thoại, tên người.';

COMMIT;
