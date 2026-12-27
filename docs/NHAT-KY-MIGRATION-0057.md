# Migration 0057 · Gán trạm trực tiếp

Thêm `sites.operator_user_id` và bảng lịch sử chỉ thêm `site_assignment_events`. Mỗi trạm có
tối đa một tài khoản Operator phụ trách.

Chuyển dữ liệu T245 một lần từ các tài khoản đang hoạt động, cùng đơn vị và được gán khu vực đang
hoạt động. Nếu chỉ có một ứng viên thì gán thẳng. Nếu có nhiều ứng viên thì chỉ gán khi đúng một
người chọn trạm này làm trạm ưu tiên trước đây. Các trường hợp còn lại để Admin xử lý. Bản ghi
lịch sử do migration tạo có `actor_id = NULL`.

Chạy `docs/tasks/t270-preflight.sql` để đối chiếu ứng viên trước khi áp trên staging. Việc gỡ
`regions` thuộc migration riêng sau khi #436 merge.
