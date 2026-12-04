# Nhật ký migration 0041 — một tài khoản Operator cho mỗi trạm (T209, BR-P58)

Ngày 02/12/2026. File `0041_operator-staff-site.sql`, sau 0040 (QA-29, giá theo trạm của Trí).

Thêm trên `operator_staff`:

- `site_id bigint NULL`, FK → `sites(id)` (FK thường, `NO ACTION`: trạm không bị xoá, chỉ đổi thông tin).
  NULL = tài khoản chưa được giao trạm.
- UNIQUE `operator_staff_site_id_key (site_id)`: một trạm tối đa một tài khoản Operator. Postgres cho
  nhiều NULL trong UNIQUE, nên nhiều tài khoản chưa giao trạm vẫn hợp lệ. Index của UNIQUE cũng phục vụ
  FK (không cần index riêng).

Backfill: **không** tự giao. Tài khoản có sẵn giữ `site_id` NULL; Admin giao trạm ở màn 28
(`PATCH /api/admin/v1/users/{id}` với `site_id`). Trước khi giao, tài khoản đó nhận 403
`site_not_assigned` trên mọi route `/api/operator/v1/*` trừ `/me`.

Chỉ thêm cột và ràng buộc, một transaction. Drizzle: `src/db/schema/users.ts` (`operatorStaff.siteId`,
`unique('operator_staff_site_id_key')`). Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md` (mục
`operator_staff`).

## Vì sao

Quyết định của Ân 01/12/2026 (T209, BR-P58): mỗi trạm có đúng một tài khoản Operator, tài khoản đó
chỉ thấy và chỉ thao tác trên trạm của mình. Trước bản này phạm vi là cả đơn vị (BR-P16): Operator thấy
mọi trạm của đơn vị.

Không thêm CHECK "trạm thuộc đơn vị của tài khoản" ở DB (cần FK kép `(site_id, operator_id)` và một
UNIQUE `(id, operator_id)` trên `sites`). Admin API giữ điều này: giao trạm thì `operator_id` của tài
khoản lấy theo đơn vị của trạm (`admin-user-actions.ts`, `claimSite`).

## Seed demo

- `demo/seed.sql`: `staff.demo@powerme.test` → trạm `HCM-DEMO-01` (trụ của simulator).
- `demo/seed-app.sql`: tài khoản mới `staff.onboard.demo@powerme.test` (manager, cùng đơn vị) → trạm trống
  `HCM-ONB-FPT-01`, để buổi diễn tập WF-05 (QA-15) vẫn kích hoạt được trụ ở trạm đó.
  `scripts/seed-demo.mjs` đặt cùng mật khẩu `DEMO_STAFF_PASSWORD` cho tài khoản này.
- Hai khối giao trạm bọc trong `DO … EXECUTE` vì hai file seed còn được nạp trên schema trước 0041
  (test của các migration cũ).

## Kiểm

- `test/migration-0041.integration.test.ts`: nâng cấp DB 0000…0040 có staff sẵn (site_id NULL), UNIQUE,
  FK.
- `test/t209-operator-per-site.integration.test.ts`: TC-BRP58-01 … 06 qua HTTP.
