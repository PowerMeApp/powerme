# Architecture Decision Records

Mỗi quyết định làm thay đổi kiến trúc, đổi thư viện lõi, hoặc lệch khỏi spec OCPP đều ghi lại thành một ADR ở đây.

**Quy tắc đánh số:** `NNNN-ten-quyet-dinh.md`, số tăng dần, không dùng lại số cũ.
**Quy tắc sửa:** ADR đã `Chấp nhận` thì không sửa nội dung. Đổi ý thì viết ADR mới và đánh dấu ADR cũ là `Thay thế bởi ADR-NNNN`.

Lý do tồn tại: hội đồng bảo vệ sẽ hỏi "vì sao chọn cách này". Ghi lúc quyết định mất 15 phút, dựng lại sau ba tháng mất cả buổi.

Dùng [_template.md](_template.md) làm khuôn.

| # | Quyết định | Trạng thái | Ngày | Tóm tắt |
|---|---|---|---|---|
| [0001](0001-monorepo-npm-workspaces.md) | Monorepo với npm workspaces | Chấp nhận | 03/09/2026 · phụ lục 23/10/2026 | Một kho mã, `packages/shared` cho backend + dashboard; app Flutter nằm trong monorepo nhưng ngoài npm workspaces |
| [0002](0002-modular-monolith.md) | Modular monolith, không làm microservices | Chấp nhận | 11/09/2026 · chấp nhận 23/10/2026 | `apps/csms` là một tiến trình NestJS chia module; `ocpp-gateway` có ranh giới để tách sau |
| [0003](0003-node-24-typescript-strict.md) | Node.js 24 LTS + TypeScript `strict` | Chấp nhận | 11/09/2026 · chấp nhận 23/10/2026 | Chính thức hoá `.nvmrc` 24.18.1, CI Node 24, NestJS (ghim 12.2.0, TS 5.9.3 — phụ lục 23/10) |
| [0004](0004-ocpp-rpc-tang-van-chuyen.md) | Dùng `ocpp-rpc` cho tầng vận chuyển OCPP-J | Chấp nhận | 11/09/2026 · chấp nhận 23/10/2026 | Ghim cứng `ocpp-rpc@2.2.1`, vendor bản copy; schema OCA là CC BY-ND 4.0, không sửa |
| [0005](0005-nhat-ky-ban-tin-ocpp-append-only.md) | Nhật ký bản tin OCPP ghi trước, chỉ thêm không sửa | Đề xuất | 11/09/2026 | Mọi frame vào `ocpp_message_log` trước khi xử lý nghiệp vụ; chỉ INSERT |
| [0006](0006-khong-redis-pubsub-tren-duong-giao-dich.md) | Không dùng Redis pub/sub trên đường đi của giao dịch | Đề xuất | 11/09/2026 | Pub/sub chỉ cho fanout tới giao diện; giao dịch đi trong tiến trình, job nền qua BullMQ |
| [0007](0007-postgresql-partition-goc.md) | PostgreSQL 16.4 với partition gốc, không dùng TimescaleDB | Đề xuất | 11/09/2026 | Partition theo tháng cho `meter_values` và `ocpp_message_log`; job tạo partition trước |
| [0008](0008-drizzle-orm-migration-sql.md) | Drizzle ORM + migration SQL thuần | Chấp nhận | 11/09/2026 · chấp nhận 23/10/2026 | ORM không cản viết SQL tay cho partition / unique / append-only; chốt cùng WP5 |
| [0009](0009-quy-uoc-du-lieu.md) | Quy ước dữ liệu | Đề xuất | 11/09/2026 | UTC `timestamptz`, hai thời điểm mỗi bản tin, Wh và VND `bigint`, connector 0/1/2, SN và `display_code`, `origin` / `payment_mode` |
| [0010](0010-idempotency-starttransaction.md) | Idempotency của `StartTransaction` | Đề xuất | 11/09/2026 | Unique trên khoá tự nhiên; gửi lại thì trả đúng `transactionId` cũ |
| [0011](0011-ocpp-security-profile-2.md) | Bảo mật OCPP: Security Profile 2 | Đề xuất | 11/09/2026 | TLS tại Caddy + Basic Auth riêng từng trụ, mật khẩu hiện một lần, băm scrypt (sửa 25/10) |
| [0012](0012-phien-the-vi-va-free-vend.md) | Phiên sạc bằng thẻ ví và free vend | Đề xuất | 11/09/2026 | Tách `origin` và `payment_mode`; sổ đăng ký thẻ; phiên thẻ ví không thu qua VNPay |
| [0013](0013-prepaid-charging-credit.md) | Prepaid Charging Credit instead of pay-after-charging | Accepted | 30/09/2026 · recorded 26/10/2026 | Top up via VNPay, sessions debited from the credit; start minimum, cutoff reserve, shortfall; not an e-wallet; e-invoice at top-up |
| [0014](0014-scope-expansion-after-review-1.md) | Scope expansion after Review 1 | Accepted (reservation part superseded by 0015) | 01/10/2026 · recorded 26/10/2026 | Suggestion, time left and loyalty to Must (BR-P32–P37) |
| [0015](0015-reservation-to-should-deepen-status-suggestion.md) | Reservation back to Should; status, time left and suggestion deepened | Accepted | 09/10/2026 · recorded 26/10/2026 | Driver status mapping, freshness, time-left ladder, suggestion v2 measured against nearest station (RQ2) |
| [0016](0016-offline-grace-and-charge-point-connectivity.md) | Offline grace period, review on conflict, connectivity split from lifecycle | Accepted | 24/10/2026 · recorded 26/10/2026 | Orphan only after `OFFLINE_GRACE_S` (120 s); `closed → review`; `is_online` separate from lifecycle; module placement (PR #44) |
| [0018](0018-dang-nhap-dashboard-jwt.md) | Đăng nhập dashboard (Operator, Admin) bằng JWT, mật khẩu scrypt | Chấp nhận | 11/11/2026 · sửa mục 3, chấp nhận 16/11/2026 | Một `POST /api/auth/v1/login`; access JWT HS256 900 s + refresh 12 h (`/api/auth/v1/refresh`, T125) khoá riêng; RolesGuard kiểm DB mỗi request; sai role → 403 (F-13) |
| [0019](0019-bao-loi-cua-tai-xe.md) | Tài xế báo lỗi súng: nhãn, ẩn súng và t8 `SESSION_COMPLETED` | Đề xuất | 11/11/2026 | BR-P42 tạo sự cố `driver_report` ẩn súng; đóng bằng Available, Operator, hoặc phiên hoàn tất bình thường (t8); nhãn ở tra mã QR |

| [0020](0020-rfid-credit-protection.md) | RFID session holds and durable credit cutoff | Accepted for local implementation | 27/11/2026 | Shared QR/RFID coverage, bounded internal stop jobs and settlement-only release |
| [0022](0022-thong-so-pin-xe-qua-datatransfer.md) | Thông số pin xe qua DataTransfer `vn.powerme.evinfo` trong OCPP 1.6J | Đề xuất | 29/11/2026 | Trụ DC gửi DCChargingParameters (tên trường OCPP 2.0.1) sau StartTransaction; CSMS lưu theo phiên (0035), Driver API trả `ev_info` / `ev_fit`; lệch chuẩn có chủ ý |

| [0023](0023-time-left-arrival-wait.md) | Structured time-left and arrival wait | Accepted for local implementation | 29/11/2026 | Shared estimator, four-query station batch, explicit brief fallback and connector reselection after ETA |

| [0024](0024-road-nearest-without-soc.md) | Bounded road-nearest suggestions without SoC | Accepted for local implementation | 29/11/2026 | Six straight-line candidates, actual Route distance order, explicit unavailable state and consent |

| [0025](0025-arrival-soc-optional-energy.md) | Arrival SoC and optional target SoC | Accepted for local implementation | 30/11/2026 | Actual-route arrival forecasts, optional target and legacy-client compatibility |
| [0026](0026-site-tariff-overrides-operator.md) | Site price schedule overrides the Operator default | Accepted | 02/12/2026 | Site schedule in force that day, else Operator default; site account writes its own site, Admin the default |
| [0032](0032-mo-hinh-cong-suat-simulator.md) | Mô hình công suất sạc của simulator theo xe, độ chai pin và dòng súng | Chấp nhận | 17/12/2026 | P = min(trụ cấp, dòng súng × áp pin, trần súng, profile, đường cong xe × SoH × nhiệt); 5 xe, 8 model trụ trong JSON có nguồn; hệ số là giả định (T251 PR A) |

| [0028](0028-phan-quyen-operator-theo-khu-vuc.md) | Phân quyền Operator theo khu vực | Đã thay thế bởi ADR-0034 | T245 | Phạm vi khu vực, chuyển đổi gán trạm cũ và lịch sử phân quyền |
| [0029](0029-bang-gia-co-phien-ban-va-phi-chiem-cho.md) | Bảng giá có phiên bản, khung giờ theo thứ, phí chiếm chỗ theo phiên bản | Chấp nhận | 22/12/2026 | Nâng `tariff_plans` thành `tariff_versions` (0056); giá chỉ có hai phạm vi, trạm → chung; tiền điện theo khung, phí chiếm chỗ theo phiên bản lúc bắt đầu sạc; không snapshot thì không thu; ngày lễ như ngày thường (T253) |
| [0033](0033-thong-bao-push-fcm-va-email.md) | Thông báo push FCM và email qua hàng đợi trong Postgres | Đề xuất | 26/12/2026 | FCM HTTP v1 gọi thẳng bằng fetch + jose; bảng session_notifications vừa là hàng đợi vừa là nhật ký; chống trùng theo episode_at; thiết bị theo sid và token_version (T271) |
| [0034](0034-gan-tram-truc-tiep-cho-operator.md) | Gán trạm trực tiếp cho Operator | Chấp nhận | T270 | Quyền theo trạm và lịch sử gán |
| [0035](0035-admin-chinh-mat-khau-va-email-tai-khoan.md) | Admin chính, đổi / đặt lại mật khẩu và email tài khoản dashboard | Đề xuất | 28/12/2026 | admins.is_master + hỏi lại mật khẩu; token mang ver = token_version; T272: đổi mật khẩu bắt buộc lần đăng nhập đầu (RolesGuard chặn), quên mật khẩu thì Admin gửi link mã một lần (chỉ lưu SHA-256, #token=); giới hạn tần suất dạng middleware; hàng đợi account_emails; nhật ký chỉ thêm |
| [0037](0037-goi-thanh-vien-tru-vi.md) | Gói thành viên trừ thẳng vào ví, giữ giá bản đã mua | Đề xuất | 02/01/2027 | Mua và gia hạn trừ ví ngay nên không có pending_payment; không hoá đơn VAT; bản đã mở bán bất biến; kỳ tính từ mốc neo; hoãn khi tiền bị giữ; không thu bù; đóng tài khoản thì gói kết thúc, không hoàn phí (T259) |
| [0038](0038-uu-dai-ap-luc-quyet-toan.md) | Ưu đãi gói và khuyến mãi áp một lần lúc quyết toán, không dưới giá vốn điện | Đề xuất | 02/01/2027 | Gói trước, rồi một khuyến mãi lợi nhất; giá sàn theo EVN hạ áp, VAT và hiệu suất 95 %; gói và mã xét lúc bắt đầu sạc; phiên gán tay không có ưu đãi; phiên đã quyết toán không tính lại (T259) |
