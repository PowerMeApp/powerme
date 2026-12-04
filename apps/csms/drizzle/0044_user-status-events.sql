-- =============================================================================
-- PowerMe CSMS — migration 0044_user-status-events (T228: state machine tài khoản, Admin đóng
-- tài khoản tài xế đang khoá)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0041. Schema Drizzle
-- (apps/csms/src/db/schema/enums.ts, users.ts, billing.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0044.md.
--
-- Vì sao: trước bản này lý do khoá / mở khoá chỉ nằm trong log, và không có đường nào cho Admin đóng
-- tài khoản tài xế đang bị khoá. Luật chung T220–T238: khoá / mở khoá / đóng tài khoản phải lưu lý
-- do, người làm và thời điểm vào bảng lịch sử.
--
-- 1. Enum user_status_event.
-- 2. Bảng user_status_events: mỗi chuyển trạng thái users.account_status một dòng (ghi bởi
--    users/account-state-machine.ts, cùng transaction với UPDATE users).
-- 3. Bảng account_closure_reviews: Admin đóng tài khoản còn số dư ≠ 0 → một việc cho CSKH, hiện ở
--    Billing Exceptions; "Đã xử lý" chỉ ghi nhận, không động vào tiền.
-- 4. Index (mọi FK có index, A5) + COMMENT.
--
-- Không backfill: lý do khoá cũ chỉ nằm trong log. Bảng mới, không có dữ liệu cũ. FK NO ACTION (C3).
-- Cả file trong MỘT transaction. Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. Enum.
CREATE TYPE user_status_event AS ENUM ('lock', 'unlock', 'self_close', 'admin_close');
COMMENT ON TYPE user_status_event IS
  'Sự kiện của state machine tài khoản (0044, T228): lock active→suspended, unlock suspended→active (Admin, mọi role); self_close active→closed (tài xế tự đóng, T162); admin_close suspended→closed (Admin, chỉ tài xế).';

-- 2. Lịch sử trạng thái tài khoản.
CREATE TABLE user_status_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        bigint NOT NULL REFERENCES users (id),
  from_status    user_account_status NOT NULL,
  to_status      user_account_status NOT NULL,
  event          user_status_event NOT NULL,
  actor_user_id  bigint NOT NULL REFERENCES users (id),
  reason         text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_status_events_reason_check CHECK (btrim(reason) <> ''),
  CONSTRAINT user_status_events_change_check CHECK (from_status <> to_status)
);

CREATE INDEX user_status_events_user_created_idx ON user_status_events (user_id, created_at);
CREATE INDEX user_status_events_actor_idx ON user_status_events (actor_user_id);

COMMENT ON TABLE user_status_events IS
  'T228: mỗi chuyển users.account_status một dòng, cùng transaction (users/account-state-machine.ts). Chỉ thêm, không sửa.';
COMMENT ON COLUMN user_status_events.actor_user_id IS
  'Người làm: Admin (lock / unlock / admin_close) hoặc chính tài xế (self_close).';
COMMENT ON COLUMN user_status_events.reason IS
  'Ghi chú Admin nhập (body `note`), hoặc lý do cố định do hệ thống ghi (driver_self_close).';

-- 3. Việc cho CSKH khi Admin đóng tài khoản còn số dư.
CREATE TABLE account_closure_reviews (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id            bigint NOT NULL REFERENCES users (id),
  credit_account_id  bigint NOT NULL REFERENCES credit_accounts (id),
  balance_vnd        bigint NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         bigint NOT NULL REFERENCES admins (user_id),
  resolved_at        timestamptz,
  resolved_by        bigint REFERENCES admins (user_id),
  resolution_note    text,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_closure_reviews_user_id_key UNIQUE (user_id),
  CONSTRAINT account_closure_reviews_balance_check CHECK (balance_vnd <> 0),
  CONSTRAINT account_closure_reviews_resolved_check CHECK (
    (resolved_at IS NULL AND resolved_by IS NULL AND resolution_note IS NULL)
    OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND btrim(coalesce(resolution_note, '')) <> '')
  )
);

CREATE INDEX account_closure_reviews_credit_account_idx ON account_closure_reviews (credit_account_id);
CREATE INDEX account_closure_reviews_created_by_idx ON account_closure_reviews (created_by);
CREATE INDEX account_closure_reviews_resolved_by_idx ON account_closure_reviews (resolved_by);
CREATE INDEX account_closure_reviews_open_idx ON account_closure_reviews (created_at)
  WHERE resolved_at IS NULL;

COMMENT ON TABLE account_closure_reviews IS
  'T228: Admin đóng tài khoản tài xế còn số dư ≠ 0 → một dòng cho CSKH (Billing Exceptions, mục closed_account_balances). Đóng tài khoản không ghi sổ, không tạo refund; tiền do CSKH / T233 xử lý.';
COMMENT ON COLUMN account_closure_reviews.user_id IS
  'Tài xế đã đóng. UNIQUE: closed là trạng thái cuối nên mỗi tài khoản tối đa một dòng.';
COMMENT ON COLUMN account_closure_reviews.balance_vnd IS
  'Số dư ví lúc đóng (âm được), để đối chiếu; số dư thật vẫn ở credit_accounts.';

COMMIT;
