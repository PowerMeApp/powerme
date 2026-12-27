# Migration 0057 · Gán trạm trực tiếp

Thêm `sites.operator_user_id` và bảng lịch sử chỉ thêm `site_assignment_events`. Mỗi trạm có
tối đa một tài khoản Operator phụ trách. Migration này chuẩn bị schema cho T270. Phần chuyển quyền
và gỡ khu vực sẽ chạy sau khi #436 đã merge và đã đối chiếu lại ứng viên theo từng trạm.
