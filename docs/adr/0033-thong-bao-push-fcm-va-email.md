# ADR-0033 — Thông báo push FCM và email qua hàng đợi trong Postgres

| | |
|---|---|
| Trạng thái | Chấp nhận (phần A 26/12/2026, phần B 28/12/2026) |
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
   `episode_at` là lần ngừng sạc mà thông báo thuộc về: xe có thể ngừng 10 phút, được báo, rồi sạc lại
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

## Phần B — tự đưa thông báo vào hàng đợi, huỷ khi rút súng (T271-B, 28/12/2026)

Phần A có hàng đợi nhưng chưa có gì tự đưa thông báo vào. Phần B dùng lại cách tính D (lúc bắt đầu đếm
chiếm chỗ) và cửa sổ phí của T253-D (`sessions/idle-window.ts`, `idle-live.ts`, `idle-evidence.ts`), không
chép quy tắc. Không có migration.

8. **Vòng quét `session-notice-scan`** là một việc nền (`BackgroundWorkRunner`), không gắn vào OCPP hay
   `ChargeRecoveryService.tick()`. Mỗi lượt chỉ xét **phiên mới nhất của mỗi súng** có tài xế, còn mở
   (< 48 giờ) hoặc đã dừng < 24 giờ 31 phút: phiên cũ hơn đã có phiên kế tiếp nên không còn thông báo nào
   đúng. Câu chọn dùng `LATERAL … LIMIT 1` trên index `(connector_id, received_started_at)`, không quét lịch
   sử phiên. Con trỏ `connectors.id` giữ trong RAM để nhiều súng không bỏ đói nhau; mốc kế tiếp của từng
   phiên (D dự kiến, D + 60 s, giờ báo trước 2 phút, giờ bắt đầu tính phí) đặt bằng `kickAt`.
9. **Quy tắc từng loại** (`notifications/session-notice-plan.ts`, hàm thuần):
   - `target_soc_reached`: phiên chưa dừng, xe đạt mức pin đặt trước. `episode_at` = lúc bắt đầu phiên.
   - Ba loại còn lại: `episode_at` = lần `Charging` cuối trước lúc ngừng. Mốc này giữ nguyên khi D đổi quy
     tắc (đầy pin 99 %, 10 phút `SuspendedEV`, dừng phiên) và chỉ đổi khi xe sạc lại.
   - Phiên chưa dừng chỉ báo khi xe đã ngừng ít nhất **60 giây** (tính từ lúc bắt đầu ngừng); quy tắc 10
     phút `SuspendedEV` (ADR-0029 phần D; Ân chốt 31/12/2026, trước là 30 phút) đã đủ 60 giây
     nên không chờ thêm. Xe đổi trạng thái liên tục không sinh nhiều lần báo.
   - **Súng đã rút** (`connectorReleased`, dùng chung cho vòng quét và kiểm lại): có trạng thái
     `Available` / `Reserved` của chính súng sau lần `Charging` cuối, hoặc đã có phiên kế tiếp. Không chỉ
     dựa vào `end_reason`, vì cửa sổ đóng ngay tại D (`not_charged`, `fault`, `disconnected`) giữ lý do đó
     dù khách đã rút. Nhờ vậy phiên không có bảng giá cũng gửi `charging_ended` (mẫu không nhắc phí).
   - Phiên dừng khi trụ mất mạng (`offline_stop`, bản tin phát lại) không báo: lúc đó đã muộn.
   - `idle_grace_ending` báo trước giờ tính phí 2 phút, hết hạn đúng lúc bắt đầu tính phí; miễn phí ít hơn
     2 phút thì không có. `idle_fee_started` lấy mức phí **lúc gửi** (`idle.rate_vnd_per_minute`), vì gửi
     muộn có thể đã sang bậc khác.
   - Hạn gửi 30 phút sau mốc. Quá hạn thì không đưa vào hàng đợi: lần deploy đầu, hay CSMS tắt 2 giờ rồi
     bật lại, không gửi một loạt thông báo cũ.
10. **Chặn máy đăng nhập muộn.** Đã có dòng nào của `(phiên, loại, episode_at)` thì không thêm nữa; và
    `enqueue` chỉ lấy thiết bị đăng ký trước mốc (`devicesRegisteredBy`). Máy đăng nhập sau khi đã báo không
    nhận lại thông báo cũ; hai lượt quét chồng nhau tính ra cùng tập thiết bị nên `ON CONFLICT` gộp lại.
11. **Kiểm lại ngay trước mỗi lần gửi** (`SessionNoticeGuard`, nối vào `NotificationService` qua token
    `NOTIFICATION_GUARD`, trong tx1 sau khi xác nhận lease, trước lời gọi FCM / SMTP). Dùng cùng hàm của
    vòng quét:
    - súng đã rút → `cancelled/connector_released`; xe sạc lại (`episode_at` khác) →
      `cancelled/charging_resumed`; hết cửa sổ phí → `cancelled/idle_window_closed`; phiên đã dừng với
      `target_soc_reached` → `cancelled/session_stopped`;
    - **cùng `episode_at` mà mốc dời sang sau, hoặc tạm chưa có D → hoãn, không huỷ**: giữ `pending`, cập
      nhật `notice_at`, `expires_at`, `next_attempt_at` theo mốc mới, `status_reason = notice_deferred`,
      không tính vào số lượt. Dòng đã huỷ vẫn giữ khoá chống trùng, nên huỷ ở đây là lần ngừng đó không bao
      giờ được báo mà khách vẫn bị tính phí;
    - còn lại: **soạn lại nội dung** (giờ, mức phí, câu "đã tính phí từ …" khi gửi muộn) rồi gửi; cột
      `title` / `body` là nội dung thật sự đã gửi.
    Kiểm lại lỗi (DB) thì tx1 rollback, dòng giữ lại theo lease rồi thử lại; quá 5 lần giữ chỗ thì
    `failed/lease_exhausted`. Không gửi khi chưa kiểm được.
12. **Không chặn quyết toán.** Transaction của vòng quét chỉ gồm SELECT và INSERT, `lock_timeout 2s`. INSERT
    có khoá ngoại tới `sessions` nên lấy `FOR KEY SHARE`, xung đột ngắn với `FOR UPDATE` của quyết toán và
    phí chiếm chỗ; quá 2 giây thì vòng quét bỏ phiên đó, lượt sau làm lại. Không deadlock: quyết toán
    không chờ `session_notifications`. Lỗi của vòng quét chỉ ghi log `{session_id, code}`.
13. **Push `data` thêm `episode_at`**; `progress.notices` của Driver API cũng có (0.41.0). App chống báo
    trùng bốn loại do máy chủ gửi theo `(session_id, kind, episode_at)`; `vehicle_paused` (chỉ có ở
    `progress`, có thể lặp trong cùng `episode_at`) chống trùng theo `key`.
14. **Admin tra cứu** `GET /api/admin/v1/sessions/{id}/notifications` (Operator/Admin API 0.52.0), không
    trả email, mã Firebase hay `provider_message_id`.

**Giới hạn của phần B:**

- Khách rút súng đúng lúc đang gọi FCM / SMTP (sau kiểm lại) thì thông báo vẫn tới. Không tránh được mà
  không giữ transaction qua lời gọi mạng.
- Kiểm hạn của phần A chạy trước kiểm lại: mốc dời sang sau tới mức `expires_at` cũ đã qua thì dòng thành
  `expired` thay vì hoãn. Thường gặp chỉ khi CSMS tắt lâu; vòng quét không thêm dòng mới cho cùng
  `episode_at`, nên lần ngừng đó không được báo nữa.
- Mỗi phiên tốn khoảng 3 câu SQL đọc mỗi lượt (đo: 200 phiên mở, một nửa đang ngừng, 610 câu, 242 ms);
  nhiều hơn vài nghìn súng thì cần index hoặc chia lượt khác.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| `firebase-admin` | Nặng (Google Cloud SDK, gRPC) cho một lời gọi POST; thêm bề mặt cập nhật bảo mật |
| Redis / BullMQ | Thêm hạ tầng cho staging một VM; runner DB đã có lease, thử lại, dừng sạch |
| Gửi ngay trong transaction dừng sạc | Vi phạm quy tắc 4: FCM chậm hay lỗi làm chậm / rollback dừng sạc |
| Chống trùng theo `(session_id, kind)` | Lần ngừng sạc thứ hai trong cùng phiên không được nhắc mà vẫn bị tính phí |
| Lưu email vào hàng đợi | Thêm một nơi giữ dữ liệu cá nhân; đổi email thì gửi sai địa chỉ |
| B: đưa thông báo vào hàng đợi ngay trong bản tin OCPP | Mốc phụ thuộc thời gian (10 phút ngừng, giờ tính phí) không có bản tin nào đi kèm; thêm việc vào đường OCPP tuần tự theo trụ |
| B: huỷ khi mốc dời sang sau | Dòng huỷ giữ khoá chống trùng, lần ngừng đó không bao giờ được báo mà vẫn bị tính phí |
| B: "đã rút súng" chỉ theo `end_reason` | Cửa sổ đóng tại D vì `not_charged` / `fault` giữ lý do đó dù khách đã rút, vẫn gửi "vui lòng rút súng" |
