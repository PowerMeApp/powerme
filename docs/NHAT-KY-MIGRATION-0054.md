# Migration 0054 · Khu vực của Operator

- Tạo `regions`, `operator_region_assignments`, `region_assignment_events` và FK bắt buộc `sites.region_id`.
- Mỗi trạm cũ nhận khu vực `SITE-<id>`. Tài khoản đã được gán trạm nhận quyền vào khu vực tương ứng trong cùng đơn vị. Trạm mới chưa chỉ định khu vực nhận một khu vực riêng khi INSERT.
- Bỏ UNIQUE của `operator_staff.site_id` và giữ index FK. Luồng gán trạm cũ cập nhật quyền phát sinh từ chính luồng đó. Quyền gán bằng API khu vực được lưu độc lập.
- Áp bằng `node apps/csms/scripts/migrate.mjs`. Migration chạy trong một transaction. Khi cần lùi cả bản đã sử dụng API khu vực, khôi phục từ snapshot trước nâng cấp.
