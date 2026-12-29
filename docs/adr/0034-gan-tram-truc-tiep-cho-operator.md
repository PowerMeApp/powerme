# ADR-0034 · Gán trạm trực tiếp cho Operator

**Trạng thái: Chấp nhận (T270), thay thế ADR-0028.**

Admin giao mỗi trạm cho tối đa một tài khoản Operator cùng đơn vị. Một tài khoản có thể phụ trách nhiều trạm. Trạm chưa có người phụ trách do Admin quản lý. CSMS đọc quyền trực tiếp từ `sites.operator_user_id` và ghi lịch sử gán, bỏ gán trong cùng transaction. `X-Site-Id` chọn trạm đã được giao, còn `operator_staff.site_id` là lựa chọn ưu tiên cũ.

Migration 0057 chuyển các lượt gán xác định được người phụ trách. Migration 0058 bỏ cấu trúc khu vực. Sao lưu DB trước khi nâng cấp để lưu lịch sử khu vực cũ.
