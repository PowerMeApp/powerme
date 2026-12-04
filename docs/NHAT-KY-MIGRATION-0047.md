# Nhật ký migration 0047 — lịch sử trạm Hoạt động / Tạm ngừng (T224)

Ngày 03/12/2026. File `0047_site-status-events.sql`, sau 0045 (T227, lịch sử vận hành súng). Số 0044 dành cho T228 (#356), 0046 cho T238; hai
migration đó không đụng bảng của T224 nên thứ tự áp không ảnh hưởng.

Cột `sites.status` (`text NOT NULL DEFAULT 'active'`, CHECK `active | suspended`) đã có từ 0042 của T220;
0047 **không** thêm kiểu hay cột, chỉ thêm:

- bảng `site_status_events` (`id`, `site_id` FK `sites`, `from_status`, `to_status`, `actor_user_id` FK
  `users`, `reason text NOT NULL`, `at timestamptz DEFAULT now()`), chỉ thêm, một dòng mỗi lần đổi.
  `from_status`, `to_status` là `text` với CHECK cùng tập giá trị của `sites.status`
  (`site_status_events_from_status_check`, `site_status_events_to_status_check`),
  CHECK `site_status_events_change_check (from_status <> to_status)`,
  CHECK `site_status_events_reason_check (char_length(btrim(reason)) BETWEEN 1 AND 500)`.
  Index `site_status_events_site_at_idx (site_id, at DESC)` cho trang trạm,
  `site_status_events_actor_user_id_idx (actor_user_id)` cho FK.

Backfill: không có. Không tạo dòng sự kiện cho trạng thái hiện tại (lịch sử bắt đầu từ lần đổi đầu
tiên). Chỉ thêm bảng → một transaction.

Drizzle: `src/db/schema/stations.ts` (`SITE_STATUSES`, `sites.status`), `ops.ts` (`siteStatusEvents`).
Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md` (mục `sites`, `site_status_events`).

## Vì sao

T224: trạm có hai trạng thái, đổi qua lại, không xoá (giữ lịch sử phiên và doanh thu). Admin (mọi trạm)
và Operator (trạm của mình) tạm ngừng / cho hoạt động lại, lý do bắt buộc; mọi lần đổi phải truy được
ai, lúc nào, vì sao (tab "Lịch sử trạng thái" của trang trạm). Tạm ngừng trạm không đổi
`charge_points.lifecycle`: trụ chỉ dùng được khi trạm đang hoạt động, nên mở lại trạm không phải khôi
phục từng trụ.

Dùng `text` + CHECK (không tạo enum riêng) để khớp cột `sites.status` của T220.

Không dùng trigger để ghi lịch sử: chuyển trạng thái chỉ đi qua một hàm (`siteTransition` trong
`operator-api/site-status.ts`), cùng transaction với `UPDATE sites` (khoá dòng `FOR UPDATE`).

## Kiểm

- `test/migration-0047.integration.test.ts`: nâng cấp DB có mọi migration trước 0047 và có trạm đang tạm ngừng (giữ nguyên),
  bốn CHECK của bảng sự kiện.
- `test/t224-site-status.integration.test.ts`: route suspend / resume / status-events / faults qua HTTP.
