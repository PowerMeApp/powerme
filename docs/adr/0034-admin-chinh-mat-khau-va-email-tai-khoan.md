# ADR-0034 — Admin chính, quên / đổi mật khẩu và email tài khoản dashboard

| | |
|---|---|
| Trạng thái | Đề xuất |
| Ngày | 28/12/2026 |
| Người quyết định | WP4 |
| Liên quan | ADR-0011 (băm mật khẩu), ADR-0018 (đăng nhập dashboard), ADR-0033 (hàng đợi email T271), migration 0060 |

## Bối cảnh

Dashboard có hai vai trò (Admin, nhân viên Operator) và một màn quản lý tài khoản (FE-19), nhưng:

- Mọi Admin ngang quyền: Admin nào cũng tạo, khoá, đổi vai trò Admin khác. Một token Admin bị lộ là chiếm
  được mọi tài khoản Admin.
- Admin gõ mật khẩu ban đầu cho người khác rồi gửi bằng kênh ngoài; không có quên mật khẩu, không có đổi
  mật khẩu, không có trang hồ sơ.
- Token dashboard không mang phiên bản: đổi mật khẩu không đăng xuất được phiên đang mở.
- CSMS đã gửi email (OTP đăng ký BE-21, thông báo phiên T271 / ADR-0033) qua `common/mailer.ts`.

Ràng buộc có sẵn: một tiến trình CSMS, việc nền quét DB (`BackgroundWorkRunner`), không Redis, scrypt cho
mật khẩu (ADR-0011), không có bảng refresh token (T125).

## Quyết định

1. **Admin chính** = `admins.is_master`. Chỉ Admin chính được tạo Admin, sửa / khoá / mở khoá Admin khác,
   đổi vai trò từ hoặc sang Admin, cấp / gỡ quyền Admin chính và xem nhật ký. Cờ đọc từ DB mỗi request
   (RolesGuard); dashboard chỉ ẩn nút. Luôn còn ít nhất một Admin chính đang hoạt động, kiểm dưới khoá hàng
   `admins`. Migration đặt Admin đang hoạt động có id nhỏ nhất làm Admin chính.
2. **Hỏi lại mật khẩu** (`current_password`) cho việc nhạy cảm trên tài khoản Admin. Token bị lộ không đủ.
3. **Phiên bản token**: access và refresh token dashboard mang `ver` = `users.token_version` (cột có sẵn từ
   0033). Đổi / đặt lại mật khẩu tăng số này; RolesGuard và refresh so với DB, nên mọi token cũ hết hiệu lực
   ở request kế tiếp mà không cần bảng thu hồi.
4. **Lời mời thay mật khẩu do Admin gõ** (mặc định): tạo tài khoản không có `initial_password` → chưa có
   mật khẩu, email link đặt mật khẩu 72 giờ. Vẫn nhận `initial_password` (phải đạt luật) cho kịch bản demo.
5. **Mã dùng một lần**: 32 byte ngẫu nhiên, DB chỉ lưu SHA-256 (`account_tokens`); đặt lại 30 phút, lời mời
   72 giờ; cấp mã mới hoặc đổi mật khẩu huỷ mọi mã cũ. Link `…/reset-password#token=…`: mã sau `#` nên
   không vào log máy chủ, log Caddy hay header Referer. Mã tạo **lúc gửi** trong worker, không nằm trong
   hàng đợi.
6. **Quên mật khẩu không lộ email**: luôn 202 cùng câu, sau ít nhất 400 ms; chỉ tài khoản Admin / nhân viên
   đang hoạt động nhận email.
7. **Luật mật khẩu** (`password-policy.ts`): 10–128 ký tự, không trong danh sách phổ biến, không chứa email
   hay họ tên (so không dấu); scrypt như cũ.
8. **Giới hạn tần suất dạng middleware** (`operator-api/rate-limit.ts`): một bảng luật cạnh route, chạy trước
   RolesGuard và trước khi đọc body (theo IP), rồi theo email / người làm. Trạng thái trong RAM như
   `ChargePointLoginLimiter` (một instance, ADR-0002). Đăng nhập giữ bộ đếm riêng đã có.
9. **Email tài khoản** qua hàng đợi `account_emails` + việc nền `account-email-send`, cùng cách và cùng hộp
   thư với T271, nhưng tự giữ chỗ trên bảng của mình (không sửa `billing/due-rows.ts`). Báo chủ tài khoản
   khi đổi / đặt lại mật khẩu, bị khoá / mở khoá, đổi vai trò, đổi quyền Admin chính.
10. **Nhật ký chỉ thêm** `admin_audit_events` cho mọi việc trên (người làm, người bị đổi, IP), không chứa mật
    khẩu hay mã.

## Hệ quả

**Được:**

- Một token Admin bị lộ không đủ để tạo Admin mới hay khoá Admin chính; đổi mật khẩu đăng xuất mọi nơi.
- Người dùng tự đặt và tự đổi mật khẩu; Admin không còn biết mật khẩu của người khác.
- Chủ tài khoản được báo mọi thay đổi nhạy cảm; Admin chính tra được ai làm gì.

**Mất:**

- Token phát trước bản này không có `ver` → mọi người đăng nhập lại một lần sau khi deploy.
- Giới hạn tần suất mất khi CSMS khởi động lại (cùng giới hạn với đăng nhập hiện tại).
- Cần cấu hình email (`ACCOUNT_EMAIL_ENABLED`, `DASHBOARD_PUBLIC_URL`) thì lời mời / quên mật khẩu mới chạy;
  demo cục bộ dùng `ACCOUNT_EMAIL_LOG_LINKS=true`.
- Hai hàng đợi email (phiên sạc, tài khoản) cùng cách làm nhưng hai bản code; gộp khi `due-rows.ts` nhận bảng
  mới.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Vai trò thứ tư `super_admin` trong `user_role` | Đổi enum và mọi chỗ so `role = 'admin'`; cờ trên `admins` đủ và không chạm RolesGuard của Operator |
| Bảng thu hồi refresh token | Đã có `token_version`; một số so sánh mỗi request rẻ hơn và đăng xuất được cả access token |
| Lưu mã thật trong hàng đợi email | Ai đọc được DB là vào được tài khoản; tạo mã lúc gửi thì DB chỉ có hash |
| Mã trong query string `?token=` | Vào log Caddy / CSMS và header Referer; `#token=` thì không |
| Thêm `account_emails` vào `billing/due-rows.ts` | File chung đang được #438 sửa; tách riêng để không xung đột, gộp sau |
| Redis cho giới hạn tần suất | Một instance CSMS (ADR-0002); RAM như bộ đếm đăng nhập hiện có |
