# Operator/Admin console API — Charge Point onboarding (interim)

> Bản local dùng console loopback. Trên staging, dashboard gọi các route v1 với JWT theo [hợp đồng Operator/Admin](OPERATOR-ADMIN-API-HOP-DONG.md).

| Bước | Route console local | JSON | Kết quả |
| --- | --- | --- | --- |
| Admin đăng ký | `POST /api/admin/charge-points` | `{"serial_number":"SIM-0005","site_id":1,"model_code":"RHDC120K-D1"}` | 201, ID và trạng thái registered |
| Nhân viên kích hoạt | `POST /api/operator/charge-points/{id}/activate` | `{}` | 201, địa chỉ OCPP, identity và mật khẩu một lần |

Console dùng `CONSOLE_ACTOR_ADMIN_ID` và `CONSOLE_ACTOR_STAFF_ID`. Thiếu actor trả 503. Trụ chưa được giao cho đơn vị của nhân viên trả 404. Kích hoạt lần hai trả 409. Trạm đang tạm ngừng trả 409 `site_suspended` (T224), cả khi đăng ký trụ có site. Sau khi xác thực và gửi BootNotification, trụ chuyển từ awaiting_connection sang in_service.
