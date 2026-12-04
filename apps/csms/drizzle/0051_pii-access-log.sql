-- =============================================================================
-- PowerMe CSMS — migration 0051_pii-access-log (T236: nhật ký Admin xem đầy đủ thông tin cá nhân
-- của tài xế)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0050. Số 0047 (#366) do PR khác giữ chỗ,
-- chưa merge; migrate.mjs sắp theo tên file và chỉ bỏ qua file đã áp, nên hai số vào theo thứ tự
-- nào cũng áp được.
-- Schema Drizzle (apps/csms/src/db/schema/users.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0051.md.
--
-- 1. Bảng pii_access_log: mỗi lần Admin gọi POST /api/admin/v1/users/{id}/pii-reveal một dòng, ghi
--    cùng transaction với lúc đọc dữ liệu (operator-api/admin-pii.ts). Chỉ thêm: code không UPDATE /
--    DELETE (không có updated_at). Không lưu giá trị PII, chỉ tên trường đã xem.
-- 2. Index (mọi FK có index, A5) + COMMENT.
--
-- Không backfill (bảng mới). FK NO ACTION (C3). Cả file trong MỘT transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. Bảng.
CREATE TABLE pii_access_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id bigint NOT NULL REFERENCES users (id),
  driver_user_id bigint NOT NULL REFERENCES users (id),
  fields text[] NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pii_access_log_fields_check CHECK (
    cardinality(fields) > 0
    AND fields <@ ARRAY['full_name', 'email', 'phone_number', 'plate_numbers', 'rfid_uids']::text[]
  ),
  CONSTRAINT pii_access_log_reason_check CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500)
);

-- 2. Index + COMMENT.
CREATE INDEX pii_access_log_admin_user_id_idx ON pii_access_log (admin_user_id);
CREATE INDEX pii_access_log_driver_created_idx ON pii_access_log (driver_user_id, created_at DESC);

COMMENT ON TABLE pii_access_log IS
  'T236: mỗi lần Admin xem đầy đủ PII của một tài xế (pii-reveal) một dòng, ghi cùng transaction với lúc đọc. Chỉ thêm, không lưu giá trị PII.';
COMMENT ON COLUMN pii_access_log.fields IS
  'Tập con khác rỗng của full_name, email, phone_number, plate_numbers, rfid_uids; route từ chối trường lặp.';
COMMENT ON COLUMN pii_access_log.reason IS
  'Lý do Admin nhập, 10–500 ký tự sau khi bỏ khoảng trắng hai đầu.';

COMMIT;
