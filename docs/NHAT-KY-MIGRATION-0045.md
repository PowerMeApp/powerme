# Nhật ký migration 0045 — Lịch sử vận hành súng sạc (T227)

File `0045_connector_admin_events.sql` tạo bảng `connector_admin_events`. Mỗi dòng ghi một lần tạm ngừng, hoạt động lại hoặc sửa thông số của một súng, gồm giá trị trước/sau, tài khoản thực hiện, lý do và thời điểm. Không cập nhật dữ liệu cũ.

Chỉ mục `(connector_id, id DESC)` phục vụ xem lịch sử theo súng. Chỉ mục `actor_user_id` phục vụ tra theo người thực hiện. Số 0044 dành cho lịch sử trạng thái tài khoản T228.

Nếu DB local từng chạy bản nháp 0044 của T227, dùng DB test mới để kiểm tra đường nâng cấp. Trên staging áp qua trình migrate chuẩn.
