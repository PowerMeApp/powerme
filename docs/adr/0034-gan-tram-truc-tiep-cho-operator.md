# ADR-0034 · Gán trạm trực tiếp cho Operator

**Trạng thái: Chấp nhận (T270), thay thế ADR-0028.**

Admin giao mỗi trạm cho tối đa một tài khoản Operator đang hoạt động. Một tài khoản có thể phụ trách nhiều trạm. Trạm chưa có người phụ trách do Admin quản lý. CSMS đọc quyền trực tiếp từ `sites.operator_user_id` và ghi lịch sử gán, bỏ gán trong cùng transaction. `X-Site-Id` chọn trạm đã được giao, còn `operator_staff.site_id` là lựa chọn ưu tiên cũ.

**Bổ sung 31/12/2026 (T246):** PowerMe chỉ có một công ty khách hàng (BR-P11, BR-P16, quyết định 29/11 và 01/12/2026), mọi trạm và tài khoản thuộc dòng duy nhất của `operators`. Vì vậy "cùng đơn vị" không phải quy tắc gán (BR-P61–P64 không có). CSMS vẫn từ chối gán khi `sites.operator_id` khác `operator_staff.operator_id` (404 `operator_staff_not_found`): đó là ràng buộc toàn vẹn, vì các truy vấn của Operator còn lọc theo `operator_id`. Dữ liệu có nhiều công ty (dữ liệu giả lập cục bộ) là dữ liệu sai, không phải trường hợp cần hỗ trợ.

Migration 0057 chuyển các lượt gán xác định được người phụ trách. Migration 0058 bỏ cấu trúc khu vực. Sao lưu DB trước khi nâng cấp để lưu lịch sử khu vực cũ.
