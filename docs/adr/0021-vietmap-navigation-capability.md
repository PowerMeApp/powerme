# ADR 0021 — Proxy Vietmap Navigation theo capability có lease

Chấp thuận triển khai local T96, 28/11/2026; không bao hàm deploy hay nghiệm thu native SDK.

## Bối cảnh

Người dùng duyệt mở rộng Android foreground để dẫn đường trong app tới trạm đã chọn.
Route v4 hiện có trả DTO preview của PowerMe, không phải Mapbox Directions v5 mà Navigation
SDK cần. SDK giữ header cấu hình lúc tạo view; access JWT sống 900 giây không đủ cho chuyến đi.
Search key phải ở server. Giữ external maps và preview; không tự bắt đầu sạc khi đến nơi.

## Quyết định

CSMS phát capability ngẫu nhiên 256 bit qua create có Bearer, chỉ giữ SHA-256 trong RAM.
Một lease/driver, tối đa 512 lease, sống 180 giây và renew bằng Bearer thường mỗi 60 giây.
Token ổn định qua renew; thay phiên, DELETE, kiểm tra eligibility thất bại hoặc expiry thu hồi.
Create/renew/proxy dùng chung lookup xe sở hữu và trạm tương thích với RoadDiscovery, không
mua route để kiểm tra. SDK chỉ dùng X-PowerMe-Navigation trên đúng GET Directions v5.
Các API khác vẫn xác thực Bearer, gồm cơ chế refresh hiện có. Token không nằm trong URL.

Base tương đối kết thúc `/sdk/route/`; Retrofit nối `directions/v5/mapbox/driving-traffic/...`.
Chỉ host maps.vietmap.vn, đúng endpoint Navigation, hai tọa độ hữu hạn, đích khớp trạm trong
2 m; origin được di chuyển cho reroute. Chỉ query allowlist, không trùng tên; placeholder
`powerme-navigation` ở apikey/access_token bị bỏ, server tự chèn VIETMAP_SEARCH_API_KEY.
Không forward header SDK. Redirect bị cấm; timeout 8 giây, JSON tối đa 1 MiB, kiểm tra core
Mapbox v5/polyline6/steps/voice/banner và giữ nguyên các field hợp lệ cho SDK. Arrival step
một điểm được chấp nhận. Lỗi không chứa provider body, URL hoặc key; response no-store.

Budget riêng: 12 route/phút/driver, 120/phút toàn hệ thống; concurrency 1/driver, 8 toàn hệ
thống; map budget tối đa 1024 entry. Không tranh 30/120 budget hiện có với search/ranking.
Quota thực của tài khoản Vietmap vẫn dùng chung, cần xác nhận license/quota trước rollout.
Caller close, cancel và thay lease abort request; sau validation phải kiểm lease lại để không
forward sau cancel. Không lưu origin, token thô hay response xuống DB/log; chỉ giữ destination
đã resolve và scope driver/vehicle/site/filter trong RAM, không có route cache mới.

## Hệ quả

Không migration, dependency hay biến môi trường mới. Chỉ hỗ trợ một CSMS node; restart mất
lease, SDK nhận 401 và app phải tạo phiên mới sau consent. Không iOS/background navigation,
không thay auth/billing/OCPP/ranking. Renew muộn sau expiry không hồi sinh token. Bearer hỏng
không được phép thu hồi lease của owner khác; nếu owner đã mất eligibility, kiểm tra khi renew
bị auth từ chối vẫn thu hồi, và mỗi SDK request cũng kiểm eligibility trước khi forward.

## Phương án đã cân nhắc

- JWT access trực tiếp trong header SDK: hết hạn 15 phút; cần dựng lại view/route khi refresh.
- Navigation JWT stateless: khó cancel ngay, vẫn cần state hoặc denylist, không đem lợi ích ở single node.
- Proxy tổng quát hoặc client Search key: tăng bề mặt lạm dụng/quota và làm lộ credential.
- External maps: giữ làm lựa chọn hiện có, không thay thế scope in-app đã duyệt.

Nguồn SDK, phiên bản, license và giới hạn kiểm chứng: [task T96](../tasks/t96-vietmap-navigation.md).

Hợp đồng hiện tại: [Driver API §19](../api/DRIVER-API-HOP-DONG.md#19-t96--navigation-sdk-android-foreground), OpenAPI 0.19.0 sau đồng bộ BE-50 (0.18.0).
