# ADR-0035 — Admin chính, quên / đổi mật khẩu và email tài khoản dashboard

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

1. **Admin chính** = `admins.is_master`, **đúng một và cố định** (quyết định của nhóm 28/12/2026; index duy
   nhất, không có route cấp / gỡ). Admin chính tạo Admin và nhân viên Operator, thấy mọi tài khoản, là người
   duy nhất đổi vai trò, sửa / khoá / mở khoá Admin khác và xem nhật ký. Admin thường tạo và quản lý nhân
   viên Operator, không thấy Admin khác (danh sách lọc ở CSMS, xem theo id → 404). Cờ đọc từ DB mỗi request
   (RolesGuard); dashboard chỉ ẩn nút. Admin chính không bị khoá hay hạ quyền vì chỉ họ tác động được lên
   Admin và không ai tự khoá / tự đổi vai trò. Migration đặt Admin đang hoạt động có id nhỏ nhất; DB demo
   mới (chưa có Admin lúc migrate) do `demo/seed.sql` đặt `admin.demo`. 
   **Bỏ chức vụ** (`staff_role` manager / technician, quyết định 28/12/2026): một vai trò Operator duy
   nhất. Chỉ QA-23 (sửa thông số trụ) từng phân quyền theo chức vụ; nay mọi nhân viên của đơn vị sửa được.
   API, token, dashboard không còn `staff_role`. Cột DB giữ (DEFAULT `manager`, migration 0060 đặt mọi dòng
   `manager`) để seed / test cũ chèn được; xoá cột + enum ở migration sau.
2. **Hỏi lại mật khẩu** (`current_password`) cho việc nhạy cảm trên tài khoản Admin. Token bị lộ không đủ.
3. **Phiên bản token**: access và refresh token dashboard mang `ver` = `users.token_version` (cột có sẵn từ
   0033). Đổi / đặt lại mật khẩu tăng số này; RolesGuard và refresh so với DB, nên mọi token cũ hết hiệu lực
   ở request kế tiếp mà không cần bảng thu hồi.
4. **Admin đặt mật khẩu, hệ thống gửi email chào mừng** (quyết định của nhóm, 28/12/2026): mọi tài khoản
   nhân viên Operator và Admin tạo với `initial_password` bắt buộc (phải đạt luật). Email chào mừng gửi họ
   tên, vai trò, email đăng nhập, mật khẩu đó và link trang đăng nhập. Tài khoản "chờ kích hoạt"
   (`users.activated_at` NULL) tới lần đăng nhập thành công đầu tiên; không buộc đổi mật khẩu, mật khẩu
   không hết hạn. Trong hàng đợi, mật khẩu chỉ ở dạng mã hoá AES-256-GCM (`accounts/sealed-secret.ts`, khoá
   HKDF từ `DASHBOARD_JWT_SECRET_BASE64` với nhãn riêng, không thêm biến), mở ra lúc gửi và bị xoá khỏi dòng
   ở mọi trạng thái kết thúc; không bao giờ vào log. Đã đăng nhập trước khi email đi → huỷ email.
5. **Mã dùng một lần** (quên mật khẩu): 32 byte ngẫu nhiên, DB chỉ lưu SHA-256 (`account_tokens`), 30 phút;
   cấp mã mới hoặc đổi mật khẩu huỷ mọi mã cũ. Link `…/reset-password#token=…`: mã sau `#` nên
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
   khi đổi / đặt lại mật khẩu, bị khoá / mở khoá, đổi vai trò.
10. **Nhật ký chỉ thêm** `admin_audit_events` cho mọi việc trên (người làm, người bị đổi, IP), không chứa mật
    khẩu hay mã.

## Hệ quả

**Được:**

- Một token Admin bị lộ không đủ để tạo Admin mới hay khoá Admin chính; đổi mật khẩu đăng xuất mọi nơi.
- Người dùng nhận tài khoản dùng được ngay qua email, không phải bước đặt mật khẩu; tự đổi được ở "Hồ sơ của
  tôi" và tự đặt lại khi quên.
- Chủ tài khoản được báo mọi thay đổi nhạy cảm; Admin chính tra được ai làm gì.

**Mất:**

- Admin tạo tài khoản biết mật khẩu ban đầu, và mật khẩu nằm trong hộp thư người nhận (và nơi gửi) tới khi
  họ tự đổi. Đã cân nhắc buộc đổi lần đầu và cho mật khẩu ban đầu hết hạn; nhóm chọn không làm để luồng đơn
  giản. Bật được sau mà không đổi bảng (`activated_at` đã có).
- Token phát trước bản này không có `ver` → mọi người đăng nhập lại một lần sau khi deploy.
- Admin chính rời nhóm → đổi người phải sửa DB tay (`UPDATE admins SET is_master …` trong một transaction);
  chấp nhận vì nhóm muốn không ai tự tạo thêm Admin chính.
- Giới hạn tần suất mất khi CSMS khởi động lại (cùng giới hạn với đăng nhập hiện tại).
- Cần cấu hình email (`ACCOUNT_EMAIL_ENABLED`, `DASHBOARD_PUBLIC_URL`) thì email chào mừng / quên mật khẩu mới chạy;
  demo cục bộ dùng `ACCOUNT_EMAIL_LOG_LINKS=true`.
- Hai hàng đợi email (phiên sạc, tài khoản) cùng cách làm nhưng hai bản code; gộp khi `due-rows.ts` nhận bảng
  mới.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Vai trò thứ tư `super_admin` trong `user_role` | Đổi enum và mọi chỗ so `role = 'admin'`; cờ trên `admins` đủ và không chạm RolesGuard của Operator |
| Bảng thu hồi refresh token | Đã có `token_version`; một số so sánh mỗi request rẻ hơn và đăng xuất được cả access token |
| Lưu mã thật trong hàng đợi email | Ai đọc được DB là vào được tài khoản; tạo mã lúc gửi thì DB chỉ có hash |
| Lời mời: link để người dùng tự đặt mật khẩu (bản đầu của ADR này) | Nhóm muốn Admin giao tài khoản dùng được ngay trong một email; bỏ lời mời và route gửi lại lời mời |
| Mật khẩu ban đầu dạng rõ trong `account_emails.detail` | Bản sao lưu DB sẽ chứa mật khẩu; mã hoá + xoá khi xong |
| Cấp / gỡ quyền Admin chính qua API (bản đầu của ADR này) | Nhóm muốn đúng một Admin chính, không ai tạo thêm |
| Thêm giá trị `pending` vào enum `user_account_status` | Chạm máy trạng thái tài khoản (T228) và mọi chỗ so `active`; cột `activated_at` đủ |
| Mã trong query string `?token=` | Vào log Caddy / CSMS và header Referer; `#token=` thì không |
| Thêm `account_emails` vào `billing/due-rows.ts` | File chung đang được #438 sửa; tách riêng để không xung đột, gộp sau |
| Redis cho giới hạn tần suất | Một instance CSMS (ADR-0002); RAM như bộ đếm đăng nhập hiện có |
