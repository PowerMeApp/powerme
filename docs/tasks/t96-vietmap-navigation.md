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
