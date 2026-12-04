-- =============================================================================
-- PowerMe CSMS — migration 0041_operator-staff-site (T209, BR-P58: one Operator account per site)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0039. Schema Drizzle
-- (apps/csms/src/db/schema/users.ts) phải khớp cột và ràng buộc này.
--
-- Vì sao: quyết định của Ân 01/12/2026 — mỗi trạm (site) có đúng một tài khoản Operator, và tài khoản
-- Operator chỉ thấy, chỉ thao tác trên trạm của mình. Trước bản này Operator thấy mọi trạm của đơn vị.
--   - operator_staff.site_id  trạm Admin giao cho tài khoản; NULL = chưa giao (RolesGuard trả 403
--     site_not_assigned trên mọi route /api/operator/v1 trừ /me).
--   - UNIQUE (site_id)        một trạm tối đa một tài khoản Operator; nhiều NULL vẫn được.
-- Trạm thuộc đơn vị của tài khoản (sites.operator_id = operator_staff.operator_id) do Admin API
-- giữ: giao trạm thì operator_id của tài khoản theo đơn vị của trạm.
--
-- Backfill: KHÔNG tự giao. Tài khoản cũ để NULL, Admin giao trạm trên màn 28.
-- Chỉ THÊM cột + ràng buộc → một transaction.
-- Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper test/helpers/apply-migrations.ts).
-- =============================================================================

BEGIN;

ALTER TABLE operator_staff
  ADD COLUMN site_id bigint REFERENCES sites(id),
  ADD CONSTRAINT operator_staff_site_id_key UNIQUE (site_id);

COMMENT ON COLUMN operator_staff.site_id IS
  'T209 (BR-P58): trạm Admin giao cho tài khoản Operator; NULL = chưa giao (403 site_not_assigned).';

COMMIT;
