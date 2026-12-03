-- =============================================================================
-- PowerMe CSMS — migration 0047_site-status-events (T224: trạm Hoạt động / Tạm ngừng)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có mọi migration trước 0047 (0045 T227; 0044 T228, 0046 T238 nếu đã gộp). Schema Drizzle
-- (apps/csms/src/db/schema/stations.ts, enums.ts) phải khớp cột và ràng buộc này.
--
-- Vì sao: một trạm có hai trạng thái, đổi qua lại được, không xoá (giữ lịch sử phiên, doanh thu).
-- Admin (mọi trạm) và Operator (trạm của mình) tạm ngừng / cho hoạt động lại, kèm lý do bắt buộc.
-- Tạm ngừng trạm KHÔNG đổi vòng đời trụ; trụ chỉ dùng được khi trạm đang hoạt động.
--   - Cột sites.status (text, CHECK active | suspended, mặc định active) đã có từ 0042 (T220);
--     migration này chỉ thêm bảng lịch sử, cùng tập giá trị.
--   - site_status_events  mỗi lần đổi trạng thái một dòng (từ, sang, ai, lý do, lúc nào); chỉ thêm.
--
-- Backfill: trạm có sẵn nhận `active` (DEFAULT). Không tạo dòng sự kiện cho trạng thái ban đầu.
-- Chỉ THÊM bảng → một transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper test/helpers/apply-migrations.ts).
-- =============================================================================

BEGIN;

CREATE TABLE site_status_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  site_id bigint NOT NULL REFERENCES sites(id),
  from_status text NOT NULL CHECK (from_status IN ('active', 'suspended')),
  to_status text NOT NULL CHECK (to_status IN ('active', 'suspended')),
  actor_user_id bigint NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_status_events_change_check CHECK (from_status <> to_status),
  CONSTRAINT site_status_events_reason_check CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500)
);
CREATE INDEX site_status_events_site_at_idx ON site_status_events(site_id, at DESC);
CREATE INDEX site_status_events_actor_user_id_idx ON site_status_events(actor_user_id);

COMMENT ON TABLE site_status_events IS
  'T224: lịch sử Hoạt động / Tạm ngừng của trạm; chỉ thêm, một dòng mỗi lần đổi.';

COMMIT;
