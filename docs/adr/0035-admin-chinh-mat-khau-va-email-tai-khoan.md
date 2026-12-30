# ADR-0035 — Admin chính, đổi / đặt lại mật khẩu và email tài khoản dashboard

| | |
|---|---|
| Trạng thái | Đề xuất |
| Ngày | 28/12/2026 |
| Người quyết định | WP4 |
| Liên quan | Task T272, ADR-0011 (băm mật khẩu), ADR-0018 (đăng nhập dashboard), ADR-0033 (hàng đợi email T271), migration 0060 |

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
   (`users.activated_at` NULL) tới lần đăng nhập thành công đầu tiên. Mật khẩu không hết hạn. Trong hàng đợi, mật khẩu chỉ ở dạng mã hoá AES-256-GCM (`accounts/sealed-secret.ts`, khoá
   HKDF từ `DASHBOARD_JWT_SECRET_BASE64` với nhãn riêng, không thêm biến), mở ra lúc gửi và bị xoá khỏi dòng
   ở mọi trạng thái kết thúc; không bao giờ vào log. Đã đăng nhập trước khi email đi → huỷ email.
5. **Lần đăng nhập đầu bắt buộc đổi mật khẩu, một lần duy nhất** (T272, review 29/12/2026):
   `users.password_change_required` = true khi Admin tạo tài khoản. Đăng nhập trả cờ này trong `user`.
   Khi cờ còn true, RolesGuard từ chối **mọi** route với 403 `password_change_required`, trừ `GET /me` (auth,
   operator, admin) và `PUT /auth/v1/me/password`; chặn ở server nên gọi thẳng API cũng không qua được. Đổi
   mật khẩu, hoặc đặt mật khẩu bằng link (mục 7), đặt cờ về false; không bao giờ bật lại. Tài khoản đã có
   trước migration (và seed) nhận false. Dashboard chỉ mở màn "Đổi mật khẩu lần đầu" khi cờ true.
6. **Mã dùng một lần** (link đặt lại do Admin cho gửi): 32 byte ngẫu nhiên, DB chỉ lưu SHA-256 (`account_tokens`), 30 phút;
   cấp mã mới hoặc đổi mật khẩu huỷ mọi mã cũ. Link `…/reset-password#token=…`: mã sau `#` nên
   không vào log máy chủ, log Caddy hay header Referer. Mã tạo **lúc gửi** trong worker, không nằm trong
   hàng đợi.
7. **Quên mật khẩu thì nhờ Admin** (T272, review 29/12/2026; thay trang tự đặt lại của bản trước): không có
   route công khai nào gửi link. Admin bấm "Gửi link đặt lại mật khẩu" (`POST
   /admin/v1/users/{id}/password-reset`), hệ thống gửi link (mục 6) tới email của chính chủ tài khoản.
   Nhân viên Operator: Admin bất kỳ. Admin: chỉ Admin chính (403 `master_admin_required`). Không gửi cho
   chính mình (409 `cannot_reset_self`, đổi ở "Hồ sơ của tôi"), cho tài xế (403
   `driver_password_self_only`, app có luồng riêng) hay tài khoản không hoạt động (409
   `account_not_active`). Admin không thấy mã hay mật khẩu; mật khẩu cũ vẫn dùng được tới khi chủ tài khoản
   đặt mật khẩu mới. Không cần hỏi lại mật khẩu: link chỉ đến hộp thư chính chủ.
8. **Luật mật khẩu** (`password-policy.ts`): 10–128 ký tự, không trong danh sách phổ biến, không chứa email
   hay họ tên (so không dấu); scrypt như cũ.
9. **Giới hạn tần suất dạng middleware** (`operator-api/rate-limit.ts`): một bảng luật cạnh route, chạy trước
   RolesGuard và trước khi đọc body (theo IP), rồi theo người làm. Link đặt lại: thêm 3 / 15 phút / tài
   khoản nhận, để một hộp thư không bị dội email. Trạng thái trong RAM như
   `ChargePointLoginLimiter` (một instance, ADR-0002). Đăng nhập giữ bộ đếm riêng đã có.
10. **Email tài khoản** qua hàng đợi `account_emails` + việc nền `account-email-send`, cùng cách và cùng hộp
   thư với T271, nhưng tự giữ chỗ trên bảng của mình (không sửa `billing/due-rows.ts`). Báo chủ tài khoản
   khi đổi / đặt lại mật khẩu, bị khoá / mở khoá, đổi vai trò.
11. **Nhật ký chỉ thêm** `admin_audit_events` cho mọi việc trên (người làm, người bị đổi, IP), không chứa mật
    khẩu hay mã. Link đặt lại ghi `password_reset_requested` với Admin đã bấm.

## Hệ quả

**Được:**

- Một token Admin bị lộ không đủ để tạo Admin mới hay khoá Admin chính; đổi mật khẩu đăng xuất mọi nơi.
- Người dùng nhận tài khoản qua một email; mật khẩu Admin đặt hết giá trị ngay lần đăng nhập đầu (bắt buộc
  đổi, chặn ở API). Đổi được ở "Hồ sơ của tôi"; quên thì Admin gửi link trong một lần bấm.
- Admin biết và kiểm soát mọi lần cấp lại quyền vào tài khoản (nhật ký ghi ai đã gửi link).
- Chủ tài khoản được báo mọi thay đổi nhạy cảm; Admin chính tra được ai làm gì.

**Mất:**

- Admin tạo tài khoản biết mật khẩu ban đầu, và mật khẩu nằm trong hộp thư người nhận tới lần đăng nhập đầu.
  Chưa đăng nhập thì mật khẩu đó vẫn dùng được (không hết hạn).
- Quên mật khẩu phải chờ một Admin (không tự làm được); Admin chính quên thì sửa DB tay như khi đổi Admin
  chính.
- Token phát trước bản này không có `ver` → mọi người đăng nhập lại một lần sau khi deploy.
- Admin chính rời nhóm → đổi người phải sửa DB tay (`UPDATE admins SET is_master …` trong một transaction);
  chấp nhận vì nhóm muốn không ai tự tạo thêm Admin chính.
- Giới hạn tần suất mất khi CSMS khởi động lại (cùng giới hạn với đăng nhập hiện tại).
- Cần cấu hình email (`ACCOUNT_EMAIL_ENABLED`, `DASHBOARD_PUBLIC_URL`) thì email chào mừng / link đặt lại mới chạy;
  demo cục bộ dùng `ACCOUNT_EMAIL_LOG_LINKS=true`.
- Hai hàng đợi email (phiên sạc, tài khoản) cùng cách làm nhưng hai bản code; gộp khi `due-rows.ts` nhận bảng
  mới.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Vai trò thứ tư `super_admin` trong `user_role` | Đổi enum và mọi chỗ so `role = 'admin'`; cờ trên `admins` đủ và không chạm RolesGuard của Operator |
| Bảng thu hồi refresh token | Đã có `token_version`; một số so sánh mỗi request rẻ hơn và đăng xuất được cả access token |
| Lưu mã thật trong hàng đợi email | Ai đọc được DB là vào được tài khoản; tạo mã lúc gửi thì DB chỉ có hash |
| Tự đặt lại ở trang đăng nhập, `POST /auth/v1/password/forgot` (bản trước của ADR này) | Review T272: quên mật khẩu thì nhờ Admin, để việc cấp lại quyền vào đi qua người quản lý tài khoản; route và trang đã bỏ |
| Buộc đổi mật khẩu chỉ bằng màn hình (ẩn menu) | Gọi thẳng API vẫn dùng được; RolesGuard chặn ở server |
| Admin gõ mật khẩu mới cho người quên | Admin lại biết mật khẩu; link tới email chính chủ thì không, và giữ được mã dùng một lần đã có |
| Lời mời: link để người dùng tự đặt mật khẩu (bản đầu của ADR này) | Nhóm muốn Admin giao tài khoản dùng được ngay trong một email; bỏ lời mời và route gửi lại lời mời |
| Mật khẩu ban đầu dạng rõ trong `account_emails.detail` | Bản sao lưu DB sẽ chứa mật khẩu; mã hoá + xoá khi xong |
| Cấp / gỡ quyền Admin chính qua API (bản đầu của ADR này) | Nhóm muốn đúng một Admin chính, không ai tạo thêm |
| Thêm giá trị `pending` vào enum `user_account_status` | Chạm máy trạng thái tài khoản (T228) và mọi chỗ so `active`; cột `activated_at` đủ |
| Mã trong query string `?token=` | Vào log Caddy / CSMS và header Referer; `#token=` thì không |
| Thêm `account_emails` vào `billing/due-rows.ts` | File chung đang được #438 sửa; tách riêng để không xung đột, gộp sau |
| Redis cho giới hạn tần suất | Một instance CSMS (ADR-0002); RAM như bộ đếm đăng nhập hiện có |
