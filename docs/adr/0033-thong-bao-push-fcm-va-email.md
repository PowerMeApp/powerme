# ADR-0033 — Thông báo push FCM và email qua hàng đợi trong Postgres

| | |
|---|---|
| Trạng thái | Đề xuất |
| Ngày | 26/12/2026 |
| Người quyết định | WP5 |
| Liên quan | Task T271 (A: nền gửi; B: quét phiên, sau T253-D), #433, migration 0059, ADR-0013 |

## Bối cảnh

App tài xế chỉ báo sạc xong khi đang chạy (#433). Khách đóng app thì không biết xe đã ngừng sạc hay
sắp bị tính phí chiếm chỗ. Ân chốt năm quy tắc cho T271:

1. Push tới mọi máy tài xế đang đăng nhập; ngừng sạc và bắt đầu tính phí gửi thêm email.
2. Không gửi trùng, kể cả khi CSMS khởi động lại.
3. Lưu kết quả từng lần gửi để Admin tra cứu.
4. Gửi lỗi không làm hỏng việc dừng sạc hay trừ tiền; có thử lại.
5. Thông báo chỉ để nhắc, không có nhánh miễn phí khi gửi lỗi.

Ràng buộc có sẵn: một tiến trình CSMS, hẹn giờ trong RAM, việc nền quét DB (`BackgroundWorkRunner`,
`billing/due-rows.ts`); không có Redis; app Android Flutter; email OTP đã dùng Resend hoặc Gmail.

## Quyết định

1. **Push bằng Firebase Cloud Messaging.** Android không có kênh nào khác tới được app đã đóng mà
   không cần dịch vụ chạy nền riêng. Mã thiết bị là Firebase Installation ID (`fid`) hoặc registration
   token cũ (`token`); máy chủ đặt `message.fid` / `message.token` theo `registration_kind`, vì Firebase
   đang bỏ registration token và app có thể chưa lên được `firebase_messaging` ≥ 17.
2. **Gọi HTTP v1 trực tiếp bằng `fetch`, không thêm thư viện.** `firebase-admin` kéo theo cả bộ Google
   Cloud SDK cho một lời gọi POST. JWT RS256 ký bằng `jose` (đã có), đổi access token ở địa chỉ cố định
   `https://oauth2.googleapis.com/token` (không lấy `token_uri` trong JSON khoá), giữ token tới trước khi
   hết hạn 60 s, nhiều lượt gửi dùng chung một lần xin. Khoá: `FCM_SERVICE_ACCOUNT_BASE64`; trống thì
   push tắt, sai thì log tên trường hỏng và push tắt, CSMS vẫn khởi động.
3. **Hàng đợi là bảng `session_notifications` trong Postgres**, vừa là hàng đợi vừa là nhật ký. Người
   gọi `enqueue` trong transaction của mình (chỉ INSERT); việc nền `session-notification-send` giữ chỗ có
   hạn như hoá đơn và top-up: tx ngắn kiểm lại (hết hạn, thiết bị bị thu hồi, tài khoản), gọi FCM / email
   **ngoài** transaction, tx2 ghi kết quả chỉ khi dòng vẫn `pending` và lease còn của mình. Bốn làn chạy
   song song để một dòng chậm (timeout 8 s) không giữ các dòng khác. Không gắn vào
   `ChargeRecoveryService.tick()`, nên dừng sạc và quyết toán không chờ, không thấy lỗi của bên gửi.
4. **Chống trùng bằng `UNIQUE NULLS NOT DISTINCT (session_id, kind, episode_at, channel, device_id)`.**
   `episode_at` là lần ngừng sạc mà thông báo thuộc về: xe có thể ngừng 30 phút, được báo, rồi sạc lại
   và ngừng thật; chặn theo phiên thì lần sau khách bị tính phí mà không được nhắc. `target_soc_reached`
   dùng lúc bắt đầu phiên nên chỉ gửi một lần. `data.notice_key` = `<kind>@<ISO notice_at>`, trùng khoá
   `key` của `progress` (T253-D), để app chống báo trùng theo `(session_id, notice_key)`.
   **Ân chốt 28/12/2026:** ngừng sạc (`charging_ended`), còn 2 phút miễn phí (`idle_grace_ending`) và
   bắt đầu tính phí (`idle_fee_started`): mỗi loại một lần cho mỗi lần ngừng sạc (`episode_at` = lần
   ngừng đó). Đạt mức pin đặt trước (`target_soc_reached`): một lần mỗi phiên (`episode_at` = lúc bắt
   đầu phiên). "Một lần" tính trên mỗi kênh và mỗi máy đang đăng nhập.
5. **Thiết bị theo phiên đăng nhập.** `driver_push_devices` giữ `login_session_id` (claim `sid`) và
   `token_version` (claim `ver`). Thiết bị còn hiệu lực khi chưa thu hồi, `token_version` bằng
   `users.token_version`, sid chưa bị thu hồi và đăng ký lại trong thời hạn refresh token. Đăng xuất /
   đăng xuất mọi thiết bị thu hồi cùng transaction; kiểm `token_version` bắt cả ca PUT đã xác thực
   trước khi "đăng xuất mọi thiết bị" commit nhưng ghi sau.
6. **Thử lại:** tối đa 4 lượt, chờ 30 s, 1 phút, 2 phút; 429 ít nhất 60 s; tôn trọng `Retry-After`.
   Lượt kế rơi sau `expires_at` hoặc hết lượt → `failed` + mã lỗi cuối. 404 `UNREGISTERED` và 400 nêu
   đúng trường mã → thu hồi thiết bị. 401 → xin token mới, gửi lại một lần ngay. 403 → cấu hình sai,
   log error, không thu hồi.
7. **Email** dùng lại cấu hình gửi của OTP (`common/mailer.ts`), bật bằng
   `NOTIFICATION_EMAIL_ENABLED` (mặc định `false`). Địa chỉ đọc từ `users` lúc gửi, không lưu vào hàng
   đợi. Tên miền dành riêng (`.test`, `.example`, `.invalid`, `.localhost`, `example.com/net/org`) bị bỏ
   qua để dữ liệu demo không làm khoá hộp thư gửi.

## Hệ quả

**Được:**

- Gửi lỗi, FCM sập hay khoá sai không đụng tới phiên và tiền (có test dựng `AppModule`, FCM và SMTP
  lỗi hoàn toàn, phiên OCPP vẫn dừng và trừ đúng một lần).
- Không cần hạ tầng mới; khởi động lại CSMS không mất hàng đợi và không gửi lại dòng đã `sent`.
- Admin tra cứu từng lần gửi: kênh, thiết bị, nội dung đã gửi, trạng thái, mã lỗi, số lượt.

**Mất:**

- **Có thể gửi lặp khi sập đúng lúc:** FCM / SMTP đã nhận mà CSMS chưa kịp ghi `sent` thì dòng được gửi
  lại sau khi hết lease. Push có `tag = session-<id>` nên khay chỉ hiện một dòng; email có thể đến hai
  lần.
- Chỉ một instance CSMS (như mọi việc nền khác); thông báo đúng giờ phụ thuộc hẹn giờ trong RAM, sau
  khởi động lại thì vòng quét bắt lại (trễ tối đa `BILLING_WORKER_INTERVAL_MS`).
- Tự giữ mã ký JWT và đổi token: Google đổi giao thức thì phải sửa tay.
- Không có iOS, web push, đa ngôn ngữ.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| `firebase-admin` | Nặng (Google Cloud SDK, gRPC) cho một lời gọi POST; thêm bề mặt cập nhật bảo mật |
| Redis / BullMQ | Thêm hạ tầng cho staging một VM; runner DB đã có lease, thử lại, dừng sạch |
| Gửi ngay trong transaction dừng sạc | Vi phạm quy tắc 4: FCM chậm hay lỗi làm chậm / rollback dừng sạc |
| Chống trùng theo `(session_id, kind)` | Lần ngừng sạc thứ hai trong cùng phiên không được nhắc mà vẫn bị tính phí |
| Lưu email vào hàng đợi | Thêm một nơi giữ dữ liệu cá nhân; đổi email thì gửi sai địa chỉ |
