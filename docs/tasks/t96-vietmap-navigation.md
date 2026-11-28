# T96 — Proxy Vietmap Navigation Android foreground

## Phạm vi và hợp đồng

Backend cấp lease cho dẫn đường đến trạm tương thích đã chọn theo
[Driver API §19](../api/DRIVER-API-HOP-DONG.md#19-t96--navigation-sdk-android-foreground),
[OpenAPI 0.19.0](../api/driver-api.openapi.yaml) và
[ADR 0021](../adr/0021-vietmap-navigation-capability.md). BE-50 giữ nguyên §18.
Đây là phần backend; tích hợp mobile được review ở PR phụ thuộc riêng.

- Create/renew/cancel dùng Bearer owner; consent và xe/trạm được kiểm phía server.
- Capability ngẫu nhiên 256 bit, chỉ giữ hash trong RAM; TTL 180 giây, renew 60 giây,
  một lease/driver. SDK chỉ gửi header X-PowerMe-Navigation; Search key chỉ ở server.
- Proxy chỉ nhận Directions v5 đúng endpoint, hai tọa độ và đích trong 2 m của trạm;
  query allowlist, timeout 8 giây, giới hạn 1 MiB, kiểm polyline6/steps/voice/banner.
- Cancel/replacement/expiry và mất eligibility thu hồi lease; request đang chạy được abort.
  Budget riêng 12/phút/driver, 120/phút/global, concurrency 1/8; không generic proxy.
- Giữ preview Route v4, external maps, auth và ranking hiện có; arrival không tự sạc.
  Không migration, dependency backend hoặc biến môi trường mới.

## Nguồn và lựa chọn

Các nguồn đã khảo sát cho WIP, giữ pin và giấy phép để reviewer đối chiếu:

| Nguồn | Phù hợp và đánh đổi |
| --- | --- |
| [Vietmap Flutter Navigation, 87559333492670eeec441695ddc328361f9c9102](https://github.com/vietmap-company/vietmap-flutter-navigation/tree/87559333492670eeec441695ddc328361f9c9102), BSD-3-Clause | Plugin chính chủ hỗ trợ baseUrl/custom headers cho initial/reroute và Directions v5. Chọn giao thức proxy hẹp để key ở server; bản prerelease cần kiểm native riêng. |
| [Flutter Navigation example, 6f1d792dd48c97a3d7fabec8c44f384b48a088dd](https://github.com/vietmap-company/flutter-navigation-example/tree/6f1d792dd48c97a3d7fabec8c44f384b48a088dd), MIT | Đối chiếu lifecycle/view; Dart <3 và Bloc/example dependencies không phù hợp app hiện tại. Giữ kiến trúc PowerMe, không kéo scaffold. |

Backend tự viết theo hợp đồng, không sao chép source SDK/example. Retrofit nối
`directions/v5/...` vào base `/sdk/route/`; không dùng DTO preview v4 cho SDK.
Không thêm thư viện/service; mọi request đều kiểm ownership, đích và eligibility.

## Kiểm chứng backend — 28/11/2026

Dùng Node 24.22.1 và packages có sẵn; TMP/TEMP ngoài checkout. Từ apps/csms:

```sh
node scripts/run-jest.cjs --runInBand --no-cache src/driver/navigation-sessions.spec.ts src/driver/navigation.http.spec.ts src/driver/vietmap-navigation.spec.ts src/driver/driver-auth.spec.ts src/driver/provider-cache.spec.ts src/driver/vietmap.spec.ts
```

Từ repo root:

```sh
npm run typecheck -w @powerme/csms
npm run build -w @powerme/csms
npm run lint -w @powerme/csms --if-present
node node_modules/prettier/bin/prettier.cjs --check apps/csms/src/driver/driver.http.ts apps/csms/src/driver/road-discovery.ts apps/csms/src/driver/navigation-sessions.ts apps/csms/src/driver/navigation-sessions.spec.ts apps/csms/src/driver/navigation.http.ts apps/csms/src/driver/navigation.http.spec.ts apps/csms/src/driver/vietmap-navigation.ts apps/csms/src/driver/vietmap-navigation.spec.ts
git diff --check
```

Kết quả chạy lại: **6 suite / 110 test PASS**, typecheck và build PASS; Prettier
8 file TypeScript PASS, whitespace sạch. CSMS không có lint script: lệnh --if-present
thoát 0 nhưng không thực thi analyzer lint. Fixture JWT/DB đã cập nhật jti/ver,
token_version/revoked theo BE-49; giữ production auth và assertion refresh thật.
OpenAPI parse không duplicate key, **461 internal refs resolve**, **37 operationId duy nhất**;
chỉ bốn path Navigation mới, mọi path/component cũ của main giữ nguyên.
Các spec dùng fake DB/provider/clock và loopback HTTP: auth, TTL/renew >15 phút,
cross-owner, cancel/replacement races, eligibility, query/destination injection,
redirect/timeout/throttle/concurrency/store bounds và redaction/response validation.

## Giới hạn nghiệm thu

Lượt chuẩn bị PR này chỉ kiểm offline/fixture, không gọi provider trả phí hoặc DB staging.
Không dùng bằng chứng native/live cũ để khẳng định đã nghiệm thu lại trên nền main hiện tại.
Staging deploy, tài khoản thật, native GPS/full journey và audible voice chưa được kiểm lại.
Lease chỉ hỗ trợ single node và mất sau restart; license/quota provider cần xác nhận trước rollout.
iOS và background navigation ngoài scope; arrival không phát lệnh sạc.

## Tích hợp mobile — 28/11/2026

PR mobile phụ thuộc backend ở trên; mở rộng Stations/PKG-3, View 4 → FR-03/21,
UC-CHG-01/07, BR-P03/33/41, NFR-SEC-01/US-01.
[Architecture](../../apps/mobile/docs/architecture.md#t96--navigation-android-foreground-28112026)
và [screen acceptance](../../apps/mobile/docs/screens.md#t96--navigation-trong-ứng-dụng-android-28112026)
quy định domain/repository/controller/bridge và lifecycle guards.

Consent trước fresh GPS/lease/view; SDK không nhận Bearer/Search key. Lease renew qua
DriverApiSession/refresh hiện có; background/logout/đổi xe dừng native và cần consent mới.
End/Cancel/Back chờ cleanup rồi về chi tiết trạm, không quay lại consent. Giữ preview,
external maps, năm tab và VI/EN; arrival không tự bắt đầu sạc.

Ghim SDK 4.2.1-pre.8, BSD-3-Clause; giữ GL 4.1.1/interface 1.1.0-pre.1 và kiến trúc
Riverpod/go_router hiện có. Pub archive SHA-256
`5cd3cf174a797f93524362ebf665f9d6f17c3e492dbadf6067be5e32cda1a6cd`.
Nguồn SDK/example đã ghim ở trên; chỉ áp dụng public API/protocol, không copy source.
Không overrides, downgrade hoặc package bổ sung ngoài SDK đã được duyệt.

### Kiểm chứng chạy lại

Dùng Flutter 3.44.2/cache có sẵn. `flutter pub get --offline --enforce-lockfile`
khôi phục package map local, không đổi pubspec.lock. Chạy từ apps/mobile:

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/navigation_controller_test.dart test/navigation_api_test.dart test/navigation_bridge_test.dart test/navigation_widget_test.dart test/driver_api_session_test.dart test/driver_discovery_api_test.dart test/discovery_origin_regression_test.dart test/driver_discovery_widget_test.dart test/driver_language_test.dart test/driver_garage_navigation_test.dart
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib/app/composition/api_app.dart lib/app/router.dart lib/core/api/driver_api_session.dart lib/features/stations/application/navigation_controller.dart lib/features/stations/data/api_navigation_repository.dart lib/features/stations/data/vietmap_navigation_bridge.dart lib/features/stations/domain/station_navigation.dart lib/features/stations/presentation/api_station_detail_screen.dart lib/features/stations/presentation/native_navigation_surface.dart lib/features/stations/presentation/navigation_page.dart lib/features/stations/presentation/station_maps_button.dart test/navigation_api_test.dart test/navigation_bridge_test.dart test/navigation_controller_test.dart test/navigation_widget_test.dart
```

**92/92 focused tests PASS**, analyzer không có issue (76.3s); format **15 file/0 thay đổi**.
Gồm consent/lease/refresh/204, duplicate/late/renew/expiry/scope/lifecycle, native cleanup,
readiness, End/Cancel pending GPS/lease, external handoff và VI/EN/discovery/garage regressions.

GPS replay dùng Node built-in HTTP/2 với fixed loopback getGps/setGps, authenticated
runtime discovery theo serial/version, knots/bearing và bounded protobuf/frame; không
thêm package/service. Nguồn source/test/commit/license, unit/version guard và cách chạy:
[README GPS replay](../../apps/mobile/README.md#gps-replay-nvhsv--metro--tool-riêng-28112026).
Từ repo root:

```sh
node --test apps/mobile/tool/gps-replay.test.mjs
node apps/mobile/tool/replay-nvhsv-metro.mjs --dry-run
node node_modules/prettier/bin/prettier.cjs --check apps/mobile/tool/gps-replay-core.mjs apps/mobile/tool/gps-replay.test.mjs apps/mobile/tool/replay-nvhsv-metro.mjs
```

Node 24.22.1: **30/30 PASS**, dry-run PASS, Prettier cả ba .mjs PASS. Không credentials,
provider hoặc ADB trong các lượt kiểm này. Generated devtools_options.yaml chỉ có settings
rỗng, không cần cho feature nên không đưa vào PR.

### Giới hạn mobile

Đây là fixture/static verification, không phải full suite hoặc native/staging/full journey.
Không build/install APK, chạy receiver GPS, nghe voice hay gọi provider trả phí trong lượt này.
Readiness nonempty rendered feature là heuristic 20s; style rỗng có thể timeout. SDK private
EventChannel/static disposed guard và bounded mute/finish/onDispose không chứng minh
GC/resource-clean cho số chuyến không giới hạn. iOS/background ngoài scope. Không hứa traffic
colors khi thiếu congestion hoặc continuous faster-traffic alternatives. Cấu hình API/tunnel
hiện có giữ nguyên; backend Navigation cần deploy riêng trước staging acceptance.
