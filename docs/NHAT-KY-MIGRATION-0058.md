# Migration 0058 · Gỡ phân quyền theo khu vực

Chạy sau 0057 và sau khi PR #436 đã merge. Bỏ hai trigger và hàm đồng bộ khu vực, cột `sites.region_id` và ba bảng `regions`, `operator_region_assignments`, `region_assignment_events`. Migration không dùng `CASCADE` để dừng nếu DB còn phụ thuộc ngoài dự kiến.

Chạy `docs/tasks/t270-preflight.sql` và lưu bản sao DB trước khi áp 0057–0058. Quyền đã chuyển và lịch sử gán mới ở `sites` và `site_assignment_events`. Tra cứu lịch sử khu vực cũ trong bản sao lưu.
