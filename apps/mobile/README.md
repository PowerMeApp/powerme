# @powerme/mobile — App tài xế PowerMe (WP3)

## T250 — live idle progress and notices

The existing live Flutter screen now reads Driver API §12c `idle/notices`:
receipt-anchored countdown, server fee/rates/cap, provisional/final states and
latest-only in-app notices sharing T254 FCM/#433 deduplication. No-fee corrections
remove fee warnings; system notification opt-out retains REST banners. Active idle
states continue progress reads after Stop; closed gets a two-minute finalization
budget with manual refresh. Unknown/null/stale retain safe presentation. No new
dependency or staging action. [Contract/source/architecture/test record](docs/t250-live-idle.md).

Final local verification: **170/170 focused tests** across 16 files passed
(1m22s), **14/14 capture tests** passed (8s), producing **16 PNGs** after the
12px banner/card gap and “Số tiền” label review. Full `flutter analyze --no-pub`
reported no issues; changed Dart files passed format checking and `git diff --check`.
Logs: `.dart_tool/t250-focused-tests.log`, `.dart_tool/t250-captures.log`,
`.dart_tool/t250-analyze.log`. Initial stale package config was resolved with
`flutter pub get --offline --enforce-lockfile`; manifests/lockfile remain unchanged,
and only this invocation's generated desktop registrant changes were removed.
Representative normal/narrow grace, rate-details, stale and final/no-fee frames
were opened and inspected. No full-suite, native build or device run was performed.

PNG fixture evidence: `docs/evidence/t250/`.
The capture tool `tool/capture_t250_idle_test.dart` produces 16 Vietnamese PNGs
(waiting/grace/accruing/closed/final/no-fee/stale plus expanded rate details at
390px/100% and 320px/200%). SDK Roboto/MaterialIcons, real ApiApp/live widgets and
fixture HTTP/telemetry/notice storage; not device or staging evidence. Native
persistence/FCM background delivery and real charging/financial effects remain
unverified. Git publication is tracked by the PR; deployment remains outside this change.

## Driver App web trên staging

Giao diện web build từ cùng commit với CSMS tại `https://<DOMAIN>/driver/`, không cần Flutter trên
máy người demo. Workflow dùng Flutter 3.44.2, `--base-href /driver/`, CanvasKit nội bộ và image
`powerme-driver-web` chỉ chứa file build. `tool/configure_web.mjs` ghi hai asset công khai từ
`DRIVER_WEB_ORIGIN`, `DRIVER_WEB_CONSENT_VERSION` và Tile-only `VIETMAP_TILE_KEY`.
API dùng HTTPS cùng origin; trống consent thì Đăng ký bị ẩn theo logic hiện có. Không thay auth
flow, JWT hay chính sách tài chính. Không chứa DB/JWT/Search/Route secrets trong web.

Web nạp JS/CSS Vietmap GL 6.0.1 với SRI theo ví dụ `example/web/index.html` của plugin
`vietmap_flutter_gl` 4.1.1 đang cài và [hướng dẫn chính chủ](https://maps.vietmap.vn/docs/sdk-web-gl/overview/).
Không nâng plugin Dart. Cần truy cập CDN và Tile API để xem bản đồ; không giả bản đồ đã tải.

Kiểm tra đóng gói từ gốc repo: `node --test scripts/driver-web.test.mjs`.
Build tại `apps/mobile`: đặt ba biến trên, chạy `node tool/configure_web.mjs`,
`flutter pub get --enforce-lockfile`, rồi
`flutter build web --release --no-pub --base-href /driver/ --no-web-resources-cdn --no-wasm-dry-run`.
Docker context riêng: `docker build -f apps/mobile/Dockerfile.web apps/mobile`.
Nghiệm thu staging và toàn bộ luồng A–Z phải ghi riêng; build thành công không chứng minh đã chạy
đăng nhập, thanh toán hoặc sạc.


## T237 — APK và luồng sạc trên review-53 — 03/12/2026

Đọc hồ sơ xe thiếu `is_vinfast` và gửi query điểm sạc theo Driver API sau T220. Dart analyze trên các file Dart sửa đạt, 60/60 test liên quan đạt và Gradle `:app:assembleDebug` tạo APK debug x86_64.

Android Emulator chạy APK với staging `review-53` (`bc5c27f`). Tài khoản thử có VinFast VF 8 Plus đăng nhập thành công. Dùng mã cổng thủ công để bắt đầu sạc, xem số đo và xác nhận dừng ngay trong app. Bảng kê phiên mô phỏng #160 hiển thị 0,68 kWh và 1.904 ₫ tín dụng thử. Log xác nhận 20 mẫu và trạng thái `reconciled`. [Log staging](https://github.com/PowerMeApp/powerme/actions/runs/47152843442)


## Narrow station-card/readout cleanup — 01/12/2026

Verified the existing ordinary-card connector/time-left removal. Detail now selects valid arrival `hasRange`, otherwise the existing guarded time-left; zero arrival stays valid, unknown/missing/malformed arrival falls back. Presentation only; [screen trace](docs/screens.md#station-detail-estimate-preference--01122026) and [architecture](docs/architecture.md#station-detail-estimate-preference--01122026). Existing WIP preserved; no backend, history, shared-widget or dependency changes.

Local fixtures: `flutter test --no-pub --concurrency=1 --reporter expanded test/time_left_api_test.dart test/driver_discovery_widget_test.dart` passed **22/22** (8 estimate/API + 14 discovery), including compact cards, exclusive readouts, zero/unknown/absent/malformed arrival and no disclosure requests. `flutter analyze --no-pub lib/features/stations/presentation/api_discovery_screen.dart lib/features/stations/presentation/api_station_detail_screen.dart test/time_left_api_test.dart` passed with no issues. Scoped format passed (3 files, 0 changes); `git diff --check` passed. All 42 existing modified paths remain; the 37 outside this follow-up are byte-identical to the starting baseline, including the prior discovery patch. Existing SDK/cache only; no full suite, native/device or staging checks.

## Figr approved UI polish — 01/12/2026

Polished suggestions/routes, charging progress/settlement, and account/credit/rewards presentation. Route preview and external maps are secondary to supported in-app navigation; charging preserves server-confirmed stop/settlement distinctions and prioritizes actual debit. Loyalty history now appends with retained-row retry and ID deduplication. Existing branding, five tabs, business rules, API/repository contracts and financial/authorization guards remain. [Screen trace](docs/screens.md#figr-approved-ui-polish--01122026) · [Architecture](docs/architecture.md#figr-approved-ui-polish--01122026).

Verified locally: **280 distinct focused cases passed with targeted reruns**, not a single-pass full-suite result; **39 capture cases passed**. Analyzer clean; format checked 274 files with no changes; diff check clean. Fixture captures cover VI 390px/100% and 320px/200%, including populated loyalty append/error/retry, with EN profiles where supplied. Representative frames were inspected for wrapping, hierarchy and accessible actions. Native/emulator, GPS/maps integration, device fonts, TalkBack, iOS, staging and live financial/charging effects remain unverified.

Run from `apps/mobile` with Flutter/Dart on PATH and dependencies already resolved:

```powershell
$focused = 'phase3_lifecycle driver_loyalty road_nearest arrival_energy phase3_widget ui_review_fixes driver_charge_modes charge_session_cost_readout phone_auth_widget account_closure_widget driver_top_up_fault top_up_invoice_flow phase2_profile_widget phase1_refund_rfid ui_polish_behavior t146_session_widget driver_charge_session_widget charging_capability_screen driver_discovery_widget' -split ' ' | ForEach-Object { "test/${_}_test.dart" }
flutter test --no-pub --concurrency=1 --reporter expanded $focused
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
git diff --check
```

Capture outputs belong outside the repository. Set `REVIEW_DIR` to that destination and `FLUTTER_ROOT` to the SDK directory. Example:

```powershell
$fonts = Join-Path $env:FLUTTER_ROOT 'bin/cache/artifacts/material_fonts'
flutter test --no-pub --concurrency=1 --reporter expanded "--dart-define=POWERME_PREVIEW_FONTS=$fonts" "--dart-define=POWERME_CHARGE_CAPTURE=$env:REVIEW_DIR/charging" tool/capture_charge_flow_test.dart
```

The verified capture set also uses `capture_ui_review_fixes_test.dart`, `capture_account_closure_test.dart`, `capture_loyalty_test.dart`, `capture_ui_consistency_test.dart` (discovery-only), `capture_phase1_test.dart` and `capture_top_up_invoice_test.dart`. Supply their existing `POWERME_*_CAPTURE` defines under `REVIEW_DIR`; use manifests where provided.


## T205 — charging capability, 30/11/2026

Mobile-only implementation from freshly fetched main `3728b6a` on `wp3/t205-thong-so-xe-tru`. Station and QR confirmation share optional charger model/voltage/current/effective capability; both progress layouts show current SoC, approximate receiving capability, server limiter and optional bulk-target timing. Capability is not measured power; a passed bulk milestone does not end charging. Missing fields keep old UI, malformed children degrade independently, schema integer fields reject fractions, zero is preserved and future limiters are neutral. Server est_minutes_to_full is retained in domain only. No §18c confidence/backend/dependency/guard/time-left authority changes.

Research/source comparison and architecture trace: docs/architecture.md T205; view/acceptance trace: docs/screens.md T205. Public config examples copied only to ignored local test assets; no secrets copied. Existing locked packages resolved with `flutter pub get --offline --enforce-lockfile`, PUB_CACHE `E:/MobileDev/PubCache`, SDK `E:/MobileDev/Flutter`, process-local TEMP/TMP `E:/Project/PowerMe/.review`. No staging/provider/live charging calls, commit, push or deployment. Tests use fixtures only.

Local verification: **14 new T205 tests** plus **104 focused regressions** passed across the focused batch and corrected screen-test rerun (118 distinct checks). Early test-only failures were an untyped empty-map fixture, nullable fixture response, offscreen lookup and incorrect test route `/charging`; fixed to typed JSON fixtures, existing reveal helper and `/scan`. No product regression fixes were needed. Final `flutter analyze --no-pub` clean; `dart format --output=none --set-exit-if-changed lib test tool` 265 files/0 changes; git diff --check clean. Full suite run once: **631 passed, 0 failed**, 4m24s. Product code was unchanged during the run; the final optional capture-helper test addition was verified separately (11/11), followed by clean analyzer/format checks.

Bounded offscreen render: reused existing `tool/capture_phase2_test.dart` capture helper from the new readout tests, no new harness/app launch. All 11 parser/readout tests passed in capture mode. **8 PNGs actually opened and inspected** (4 VI/EN profiles at 390px/100%, 320px/200%, top/bottom expanded readouts), SDK Roboto/MaterialIcons loaded. Narrow English wraps and scrolls to the milestone disclaimer; Vietnamese wraps voltage units normally. These are isolated themed readouts with the Flutter debug ribbon, not whole-screen/device/font/Start/Stop visual acceptance. 48dp disclosure checked in all eight VI/EN 320/390px × 100/200% widget profiles; existing start/stop regression tests retain their assertions. Frames: `.dart_tool/t205-frames/`; suite log: `.dart_tool/t205-full-test.log` (ignored). No native/emulator/iOS/staging/screen-reader or real charging evidence claimed.

Commands (mobile directory):

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/charging_capability_test.dart test/charging_capability_api_test.dart test/charging_capability_screen_test.dart test/time_left_test.dart test/time_left_api_test.dart test/driver_discovery_widget_test.dart test/driver_charge_start_widget_test.dart test/driver_charge_session_widget_test.dart test/charge_session_cost_readout_test.dart test/t146_owned_sessions_test.dart test/phase3_lifecycle_test.dart
flutter test --no-pub --concurrency=1 --reporter expanded
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
flutter test --no-pub --concurrency=1 --dart-define=POWERME_T205_CAPTURE=<output-directory> --dart-define=POWERME_PREVIEW_FONTS=<sdk-material-fonts-directory> test/charging_capability_test.dart
```


## Lọc giao dịch tín dụng — 29/11/2026

Tất cả / Nạp tiền / Trừ tiền chỉ lọc các dòng đã tải: Nạp tiền là loại top_up; Trừ tiền là mọi số tiền âm. Giữ thứ tự, trang đã tải, chọn lọc khi Back/resume/refresh và nút Tải thêm thủ công; đổi chủ tài khoản về Tất cả. Khi còn trang cũ, màn nói rõ phạm vi đã tải, kể cả chưa có dòng phù hợp. Lịch sử phiên và chi tiết/hóa đơn giữ nguyên.

Local: 11 ca mới + 69 regression riêng biệt = 80 ca, analyzer sạch; capture 4/4, 16 frame VI/EN 390px/100% và 320px/200% đã xem, SDK fonts/assets có sẵn, chip ≥48dp và selected semantics. Đây là fixture/offscreen, chưa native/staging/screen reader; không chạy full suite hoặc native build cho slice Dart này.

Kiểm focused: `flutter test --no-pub --concurrency=1 --reporter expanded test/credit_ledger_filter_test.dart test/driver_charging_credit_widget_test.dart`; `flutter analyze --no-pub`; `dart format --output=none --set-exit-if-changed lib test tool`. Capture: `tool/capture_credit_filter_test.dart`, defines `POWERME_FILTER_CAPTURE=<output-directory>` và `POWERME_PREVIEW_FONTS=<existing-sdk-material-fonts>`; trace/provenance ở architecture/screens.

## Chi tiết nạp tín dụng và hóa đơn PDF — 29/11/2026

Tín dụng → **Xem chi tiết nạp** trên dòng có `top_up_id` mở giao dịch sở hữu chỉ đọc. Back giữ các trang/scroll đã tải. Số tiền, điểm, giảm giá và thời gian lấy từ GET; thanh toán, hoàn tiền và hóa đơn có trạng thái riêng. Không có API danh sách top-up đang chờ/thất bại. Không tự tạo giao dịch hoặc mở VNPay từ lịch sử.

Chỉ `issued` + `file_available=true` có **Xem hóa đơn PDF**, kể cả số/ngày hóa đơn null. Mỗi lần bấm lấy link mới bằng POST không body rồi mở trình duyệt ngoài; không lưu link/JWT trong cầu nối. PDF có thể tải 20–25 giây; hết hạn/lỗi trong trình duyệt thì quay lại bấm lần nữa. Thiếu/null/sai dữ liệu hóa đơn không che biên nhận thanh toán hợp lệ. Hủy/đổi tài khoản/Back/background bỏ phản hồi muộn; resume chỉ đọc GET. Hoàn tiền `done` vẫn chỉ là Admin ghi nhận kết quả thủ công, chưa xác nhận tiền về ngân hàng.

Hợp đồng: Driver API §14 bước 7/OpenAPI 0.20.0, PR #280 trên main `73750a6012ff837caf84b38fe01d54836bb2cb9f`; backend được triển khai riêng. Trace, chữ ký lớp và nguồn nghiên cứu ở [architecture](docs/architecture.md#chi-tiết-nạp-và-hóa-đơn-pdf--29112026), acceptance ở [screens](docs/screens.md#chi-tiết-nạp-và-hóa-đơn-pdf--29112026).

Kiểm local: **56/56** ca mới (**33 API/parser + 23 flow/UI**), **123/123** regression hiện có, analyzer sạch. Capture **4/4**, **15 PNG** đã xem: VI/EN 390px/100%, 320px/200%, SDK fonts/assets đã tải, actions ≥48dp; nội dung dài cần cuộn, ID/VND có thể xuống dòng ở 200%. Màn chỉ đọc không cần kiểm bàn phím. Đây là fixture/offscreen, chưa chứng minh trình duyệt/PDF trên thiết bị, iOS, screen reader hoặc staging/financial effects. Không chạy full suite.

Android debug offline **BUILD SUCCESSFUL (1m 3s)**, gồm `:app:compileDebugKotlin` và `assembleDebug`; chưa cài/chạy trên thiết bị. Hai thư viện đã ghim `geolocator_android 5.2.1` và `vietmap_flutter_gl 4.1.1` bỏ qua namespace do `project.android.hasProperty('namespace')` dưới AGP 9. `android/build.gradle.kts` chỉ điền namespace gốc của đúng hai module khi còn trống, qua `pluginManager.withPlugin`/`LibraryExtension` trước variant creation. Không sửa package cache, SDK, phiên bản/dependency hoặc cấu hình môi trường; xem nguồn/giới hạn ở architecture.

Chạy từ thư mục mobile bằng SDK/cache hiện có, không resolve dependency:

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/top_up_invoice_api_test.dart test/top_up_invoice_flow_test.dart
flutter test --no-pub --concurrency=1 --reporter expanded test/driver_top_up_fault_test.dart test/driver_charging_credit_widget_test.dart test/driver_api_session_test.dart test/auth_profile_test.dart test/driver_tab_bar_test.dart test/ui_polish_pagination_test.dart test/load_more_controller_test.dart test/ui_polish_behavior_test.dart test/driver_garage_navigation_test.dart test/driver_loyalty_test.dart test/phase1_refund_rfid_test.dart
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
flutter test --no-pub --concurrency=1 --reporter expanded --dart-define=POWERME_INVOICE_CAPTURE=<output-directory> --dart-define=POWERME_PREVIEW_FONTS=<existing-sdk-material-fonts> tool/capture_top_up_invoice_test.dart
```

Build tại `android` bằng Java/SDK/cache hiện có: `./gradlew.bat --offline --no-daemon '-Pandroid.builder.sdkDownload=false' '-Ptarget=lib/main.dart' assembleDebug`. PowerShell cần giữ từng property có dấu chấm trong một literal argument. Không thay thế hướng dẫn API/tunnel hiện hành.

## UI polish — 29/11/2026

Biểu giá gập mặc định bằng chevron, giữ current/max hold/error/retry ngoài disclosure. Một Đăng xuất mở lựa chọn thiết bị này/mọi thiết bị rồi xác nhận. Lịch sử và giao dịch credit dùng Tải thêm, giữ rows/page/scroll qua append, bảng kê và app resume; retry đúng trang lỗi, refresh rõ ràng/owner mới/top-up posting đọc mới. Credit dùng transaction_id server. Năm tab giữ thứ tự/Sạc giữa; thiếu chỗ dùng icon ≥48dp, full semantics/tooltips và selected label phía trên. Phiên active/paused đặt readout/metrics trước metadata, Mode chỉ đọc/Target rõ; ở large text, giá trị nằm trước vòng tròn, Stop cố định. Discover dùng controls gọn/map 200dp; Rewards đưa CTA đổi điểm lên sớm. Lỗi GET hồ sơ là form-local loadFailed/invalidData; uncertain PATCH vẫn giữ authoritative-read guard/draft.

Local: **89/89 focused**, kiểm lại readout/T146 **20/20**, controller/lifecycle **6/6**; analyzer sạch, format **240 file/0 đổi**, diff check sạch. Capture **4/4**, **17 PNG**: VI/EN 390px/100% và 320px/200%, tariff gập/mở, active/target, simulated keyboard inset. Font SDK/brand assets đã precache; 320px/200% hiện số năng lượng trước vòng tròn và trên Stop. Năm tab không chồng ở các case đã kiểm, thay giới hạn tab cũ trong các mục lịch sử bên dưới.

Chạy tại `apps/mobile` với SDK/cache hiện có và TEMP/TMP process-local theo hướng dẫn dự án:

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/ui_polish_behavior_test.dart test/load_more_controller_test.dart test/ui_polish_pagination_test.dart
flutter test --no-pub --concurrency=1 --reporter expanded test/charge_session_cost_readout_test.dart test/t146_session_widget_test.dart
flutter test --no-pub --concurrency=1 --reporter expanded --dart-define=POWERME_POLISH_CAPTURE=<output-directory> --dart-define=POWERME_PREVIEW_FONTS=<existing-flutter-sdk-material-fonts> tool/capture_ui_polish_test.dart
dart format --output=none --set-exit-if-changed lib test tool
flutter analyze --no-pub
```

Evidence là fixture/offscreen; keyboard inset giả lập, map không native tiles. Discover first-result viewport chỉ kiểm tại 390px; nội dung dài cần cuộn. Native Android/iOS, screen reader và staging/live effects còn pending; full suite/web để CI.
## Road-nearest without battery level — 29/11/2026

Blank/≥80% battery now supports explicit consented road selection. Supplied SoC keeps intelligent ranking. “Nearby by road” requires server selection_mode and Vietmap provenance; a collapsed selection explanation describes the examined candidate group. No global closest guarantee or invented radius, road metric, battery estimate, auto-sharing or runtime fake. Legacy/provider-failure states remain distinct. Scope, changed files, pinned research and targeted evidence: [task report](../../docs/tasks/mb-road-nearest.md).

## Time-left — mobile extension, 29/11/2026

Discovery list (một cổng busy có nhãn), station detail (từng cổng), suggestions và hai active-progress layouts hiện typed range/source/as-of từ server. Giữ Main UI, auth/consent/selected-vehicle/cancellation/dispose guards, Stop eligibility và 5-second progress polling. Mặc định chỉ một summary ngắn + chevron ≥48dp; chạm mở chi tiết nguồn/as-of/occupancy, Semantics expanded state; 80% luôn ở summary. No per-card HTTP/timer. Detail dùng selected snapshot; tải lại search/reselect để cập nhật. Missing/invalid optional estimate không chặn status/billing. Old-server est_wait_min được ghi là estimated wait, source unknown; brief sources không nhận là history. Mốc 80% tách khỏi kết thúc sạc/cổng trống. Bounds round outward; domain vẫn là range khi UI hiện “Khoảng 0 phút”. Không runtime mock fallback/new dependencies, technical warning, local countdown/money/rank.

Local evidence: full Flutter **508 passed** trên final product UI; test-helper-only follow-up **21 T146/RFID passed** (visible vertical scroll, giữ nguyên assertions); focused time-left/discovery/UI **56 passed**. Captures **8 cases/64 PNG**, collapsed/expanded VI/EN 320/390px × 100/200%, representative frames đã xem. Analyzer sạch, format **241 files/0 changes**, kiểm lần cuối sau helper correction. OpenAPI 0.24.0 parse và resolve **491 local references**. Không chạy lại full chỉ vì helper-only follow-up.

[Task/report](../../docs/tasks/mb-time-left-phase3.md) ghi checks và evidence limits. Từ apps/mobile:

```sh
flutter pub get --offline --enforce-lockfile
flutter test --no-pub test/time_left_test.dart test/time_left_api_test.dart test/driver_discovery_widget_test.dart test/ui_consistency_test.dart
flutter test --no-pub --reporter expanded
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
flutter test --no-pub --concurrency=1 --dart-define=POWERME_TIME_LEFT_CAPTURE=<output-directory> --dart-define=POWERME_PREVIEW_FONTS=<existing-flutter-sdk-material-fonts> tool/capture_time_left_test.dart
```

Fixture capture chạy API composition qua in-memory HTTP transport, SDK fonts/brand assets; không chứng minh emulator/iOS/staging, real Vietmap, manufacturer accuracy hoặc NFR coverage/p95. Cần ignored local asset configs theo setup; không ghi server keys/URL vào code. Không chạy CSMS/staging/financial writes để chụp UI.

## Phase 3 — điểm thưởng và biểu giá, 29/11/2026

Loyalty nối GET `/loyalty` + `/loyalty/transactions` (§14a), hiển thị summary/30-day expiry/as-of và signed history phân trang. Số dư luôn từ summary, không từ quote probe hoặc cộng lịch sử; refresh đầu màn tải cả hai phần, history retry giữ summary. Minimum 500/help, quote/redemption nạp và guards giữ nguyên. Legacy snapshot chỉ ở test/support.

Biểu giá typed nullable từ cả station list/QR (§18) vào chi tiết trạm API và xác nhận đầu sạc: current/unknown, ngày ICT, đủ khung lặp, max hold và operator-listed price, chưa nói VAT. Null/thiếu tariff hoặc lookup busy/error chặn Start cả UI/controller. Boundary/reopen đọc lại bằng connector lookup; không tự chọn band hoặc gọi Search/Route có phí để refresh giá; mode/limit draft giữ theo connector ID. Không đổi dependency/backend/config/brand.

Local: 210 ca focused riêng biệt qua các lượt bounded; regression đầu 157 pass/2 fail do scroll helper cũ, đã sửa không bỏ assertion; confirmation cuối 25/25 gồm discovery 12/12 và Phase 3 13/13. Analyzer sạch; format 234 file/0 đổi. Capture offline 2/2, 8 PNG tại 390px VI/100% và 320px EN/200%, SDK fonts/brand assets đã tải và xem ảnh. Body wrap/Start ≥48dp được kiểm; nhãn năm tab EN/200% vẫn chồng như giới hạn cũ, header logo có thể bị cắt trong frame cuộn. Screenshot chỉ chụp viewport, không chứng minh mọi đoạn dài đều trong một ảnh. Không kiểm native/iOS/staging/live effects; full suite/web để CI, không nhận Done/FR/NFR từ fixture.

Từ `apps/mobile`, dùng SDK/cache hiện có và TEMP/TMP process-local theo hướng dẫn dự án:

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/phase3_loyalty_tariff_test.dart test/phase3_widget_test.dart test/phase3_lifecycle_test.dart test/driver_loyalty_test.dart test/driver_top_up_fault_test.dart
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
flutter test --no-pub --concurrency=1 --reporter expanded --dart-define=POWERME_PHASE3_CAPTURE=<output-directory> --dart-define=POWERME_PREVIEW_FONTS=<existing-flutter-sdk-material-fonts> tool/capture_phase3_test.dart
```

Các nhóm charging 4 modes/start/stop, credit, discovery/search/Route, auth/refresh, navigation và owned sessions cũng đã chạy focused. Log/lệnh thực và manifest diff ở report review ngoài Git; không chứa đường dẫn máy riêng trong tài liệu mới.

## Phase 2 — hồ sơ và đăng xuất BE-49, 29/11/2026

Tài khoản → Sửa hồ sơ dùng GET/PATCH `/me/profile`: email chỉ đọc, họ tên/số điện thoại theo §6b, blank gỡ số, chỉ gửi field đã đổi. Xung đột số không lưu một phần hoặc mất draft; chỉ phản hồi server cập nhật tên. Giữ xe, ngôn ngữ và năm tab. Đăng xuất thiết bị này gọi `/auth/logout` không Bearer rồi luôn local clear; Đăng xuất mọi thiết bị có xác nhận và `/me/logout-all` Bearer, chỉ 204 xác nhận thu hồi. Internal cleanup giữ thuần local, late response/scope/refresh guards còn nguyên.

Kiểm tra từ `apps/mobile` bằng SDK/cache hiện có; không resolve dependency:

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/phase2_profile_api_test.dart test/phase2_profile_widget_test.dart test/driver_api_session_test.dart test/profile_controller_test.dart test/auth_profile_test.dart test/auth_profile_widget_test.dart test/phone_auth_test.dart test/phone_auth_widget_test.dart test/driver_language_test.dart test/driver_vehicle_api_test.dart test/driver_vehicle_widget_test.dart
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
flutter test --no-pub --concurrency=1 --reporter expanded test/phase2_profile_api_test.dart test/phase2_profile_widget_test.dart test/phase1_refund_rfid_test.dart
```

Capture tùy chọn: `tool/capture_phase2_test.dart`, dart-defines `POWERME_PHASE2_CAPTURE` (output directory), `POWERME_PREVIEW_FONTS` (SDK fonts). Bounded 390px VI/100%, 320px EN/200% và simulated keyboard; offscreen API fixtures, không native keyboard/device/staging. Local: **117/117 focused** và **61/61 Phase 2 + Phase 1 confirmation** pass, gồm 28 ca mới; analyzer sạch, format 225 files/0 thay đổi. Capture **2/2 pass**, bốn frame đã xem. Single-line editable fields ở 200% cuộn ngang; email wrap, Save ≥48dp và hit-testable với keyboard inset. Chồng nhãn năm tab ở 200% là giới hạn cũ ngoài slice. Full suite/web build không chạy lại trong phạm vi này; CI/native/staging và live auth/backend/DB/financial/provider chưa nghiệm thu.

## Phase 1 — trạng thái hoàn tiền và credit RFID, 29/11/2026

Top-up đọc `refund_status` tùy chọn từ GET: chưa có/requested → đang hoàn, failed → cần hỗ trợ, done → Admin đã ghi nhận kết quả hoàn thủ công; chưa bảo đảm tiền về ngân hàng. Kiểm tra lại chỉ GET, không tự hoàn/mở checkout. Wording theo backend manual RefundService và SRS BR-P51, thay mô tả auto-VNPay cũ trong hợp đồng §14.

Credit đọc đủ hai count RFID theo §12. Blocking > 0 được giải thích dù số dư khả dụng dương; unresolved có hold không tự chặn. Server giữ quyền Start/refund. Không thêm Start read, tính phí/số dư, RFID Stop, dependency hoặc cấu hình; giữ theme/Stitch và lifecycle/auth/idempotency guards.

Local: 134/134 focused pass; 33/33 Phase 1 pass trên bản sửa cuối. Một lượt full suite: 434 pass, 1 lỗi khoảng cách giữa hai action hoàn tiền; đã sửa 8dp và kiểm lại 33/33 cùng một frame xác nhận, không chạy lại toàn bộ suite. Analyzer sạch, format 221 file/0 thay đổi. Web build thành công; Wasm dry-run còn cảnh báo tương thích dart:html/JS của Vietmap. Capture fixture 12/12 pass (VI 390px/100%, EN 320px/200%), dùng SDK fonts; frame done VI đã cập nhật sau sửa khoảng cách. Chưa nghiệm thu native/staging, ngân hàng hoặc hoàn tiền thật; chồng nhãn tab ở 200% là lỗi đã biết ngoài phạm vi.

Chạy từ `apps/mobile` với Flutter/Dart và package cache đã có:

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/phase1_refund_rfid_test.dart test/driver_charging_credit_widget_test.dart test/driver_top_up_fault_test.dart test/driver_loyalty_test.dart
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
flutter test --no-pub --concurrency=1 --reporter expanded
flutter build web --no-pub
```

Capture tùy chọn dùng `tool/capture_phase1_test.dart` với dart-defines `POWERME_PHASE1_CAPTURE` (thư mục ảnh) và `POWERME_PREVIEW_FONTS` (thư mục font SDK). Paths/logs thực của lượt kiểm nằm trong report ngoài Git.

## T96 — Navigation Android foreground, 28/11/2026

Dẫn đường GPS trong app tới trạm đã chọn trên Android/API theo
[Driver API §19](../../docs/api/DRIVER-API-HOP-DONG.md#19-t96--navigation-sdk-android-foreground),
OpenAPI 0.19.0; BE-50 giữ §18. [Architecture](docs/architecture.md#t96--navigation-android-foreground-28112026),
[screen acceptance](docs/screens.md#t96--navigation-trong-ứng-dụng-android-28112026),
[task và kiểm chứng](../../docs/tasks/t96-vietmap-navigation.md#tích-hợp-mobile--28112026).
Giữ preview/manual steps/external maps/năm tab/VI–EN/charging và brand.

Consent chia sẻ GPS với PowerMe/Vietmap phải có trước fresh device GPS, lease và native view;
không lấy GPS on mount hoặc dùng address/cache origin. Retry/external maps xử lý permission,
offline/provider-unavailable. End/Cancel/Back chờ bounded native cleanup rồi về chi tiết trạm,
không mở lại consent; duplicate/late/auth/vehicle guards giữ nguyên. Background/logout/đổi xe
dừng guidance; resume cần consent/GPS/lease mới. Arrival chỉ đề nghị QR, không auto charge.

Ghim `vietmap_flutter_navigation: 4.2.1-pre.8` (BSD-3-Clause), giữ GL 4.1.1/interface
1.1.0-pre.1; không overrides/downgrade. Native dùng tile-only style, placeholder
`powerme-navigation`, capability header; Search key/JWT không vào SDK options.
`simulateRoute=false`, không long-press đổi đích hoặc background navigation.
Nguồn/commit/license và kết quả chạy lại được ghi ở task; không copy vendor scaffold.

Giới hạn native: public rendered-feature readiness là heuristic, có thể timeout 20s trên
style rỗng; SDK private EventChannel không có public cancel ngoài arrival, Android factory
có static disposed guard. Bounded mute/finish/onDispose (mỗi call tối đa 2s) không chứng minh
GC/resource-clean qua số chuyến không giới hạn. Không hứa traffic colors thiếu congestion,
faster-traffic alternatives liên tục, audible playback hoặc mọi style race đã được loại bỏ.
Lượt chuẩn bị PR này không chạy native/provider/staging/full journey. API/tunnel giữ cấu hình
hiện có; backend Navigation cần triển khai riêng. GPS replay ở dưới là công cụ emulator riêng.

## Đổi Việt / Anh — 28/11/2026

Tài khoản → Ngôn ngữ gần Đăng xuất → English/Tiếng Việt; copy và nhãn tab đổi ngay.
Giữ lựa chọn qua navigation, refresh, thao tác xe và logout/login trong cùng ApiApp;
app mới về VI. Login/registration vẫn VI, English còn từng phần; không API/storage/dependency mới.
Local: 65/65 focused (gồm 6 ca ngôn ngữ), analyze sạch; chạy từ `apps/mobile` với SDK/cache có sẵn:

```sh
flutter analyze --no-pub
flutter test --no-pub --concurrency=1 --reporter expanded test/driver_language_test.dart test/profile_controller_test.dart test/driver_vehicle_api_test.dart test/driver_vehicle_widget_test.dart test/driver_api_widget_test.dart test/driver_api_session_test.dart test/auth_profile_test.dart test/auth_profile_widget_test.dart test/driver_garage_navigation_test.dart
```

Ảnh [VI](docs/assets/mb-01-language/390-1x-vi-selector.png)/[EN](docs/assets/mb-01-language/390-1x-en-selector.png): offscreen API fixtures, SDK fonts, 390px/100%; chưa native/staging/TalkBack/VoiceOver.
Evidence cũ có 320px/200%: nhãn tab chồng và account-top EN cắt header; không thay UX trong packaging.

## T163 — thông báo phiên đã kết thúc, 28/11/2026

Khi Stop trả HTTP 409 `session_not_stoppable`, app hiện MSG30 inline đúng VI/EN
và đọc lại progress ngay, hoặc gộp một lần sau GET đang chạy. Thông báo còn khi
closed/pending; Stop/retry bị khóa. Bảng kê chỉ đọc khi progress có bằng chứng
chốt meter, closed/reconciled, posted và capability phù hợp. 202 rejected và 409
khác giữ nghĩa riêng. Nguồn: yêu cầu trực tiếp user theo UC-CHG-03/MSG30 tại
[PR #260](https://github.com/PowerMeApp/powerme/pull/260) (chưa merge),
[Driver API §5/§12](../../docs/api/DRIVER-API-HOP-DONG.md).

Local đã kiểm: 77/77 ca của năm file dưới và 16/16 ca owned-session pass;
analyzer sạch, format 6 file/0 thay đổi. Capture 2/2 pass; hai ảnh offscreen
API fixture dùng SDK fonts:
[390px VI](docs/assets/t163/390-1x-vi-msg30.png),
[320px/200% EN](docs/assets/t163/320-2x-en-msg30.png).
Chưa nghiệm thu native/device/staging, sạc/thanh toán thật hoặc full suite.
Ảnh hẹp còn lỗi nhãn tab chồng nhau đã biết, ngoài phạm vi T163.
Không thay backend, dependencies, runtime hoặc cấu hình staging.

Chạy từ `apps/mobile`, dùng SDK và cache có sẵn:

```sh
flutter test --no-pub --concurrency=1 test/driver_charge_session_widget_test.dart test/t146_session_widget_test.dart test/t148_rfid_settlement_test.dart test/driver_charge_modes_test.dart test/charge_session_cost_readout_test.dart
flutter test --no-pub --concurrency=1 test/t146_owned_sessions_test.dart
flutter analyze --no-pub
```

## T96 — điểm đi Discover → gợi ý, 26/11/2026

Local bounded bugfix in the user-run checkout, branch `wp3/t96-diem-di-goi-y`,
from fetched `origin/main` **20fa134324804336232d4297a0b3d00ba15792d3**.
Discover/Suggestions retain the existing shared starting point (GPS/address)
through the compact selector. The VinFast override added in this historical slice
is removed by the current arrival-target contract. Missing-origin
submission opens the existing consent panel and sends no smart request. Selection
alone does not authorize Route ranking; the explicit suggestion button/disclosure
still controls that consent. Origin/filter changes clear submitted results. Panel
dismissal cancels late origin updates; clear, default-vehicle and auth guards remain.
GPS uses the existing device repository without Vietmap reverse lookup. Invalid-search
copy no longer assumes every rejected search has an invalid battery value.

Sources: current [requirements index](../../docs/requirements/README.md),
[SRS §3.3.1/BR-P03](../../docs/requirements/report3-srs.md),
[Driver API §16](../../docs/api/DRIVER-API-HOP-DONG.md), existing mobile controllers,
adapters and tests. Routine bugfix; no external implementation/research or new package.
Backend algorithm/provider cache, generic VietmapSurface, dependencies, assets,
native configuration and local API/env/keys are unchanged.

Actual local verification (existing SDK/cache; process-local TMP/TEMP under
`E:/Project/PowerMe/.review/t96-origin-20261126`, no dependency resolution):

| Check | Result / external log |
| --- | --- |
| RED before product patch | 2 expected failures: unwanted smart HTTP request; hidden override (`red.log`) |
| Final focused tests | **62/62 pass**, exit 0 (`focused-final.log`); command below |
| Touched Dart formatting | **9 files / 0 changes**, exit 0 (`format-check.log`) |
| `flutter analyze --no-pub` | **No issues**, exit 0, 10.0s (`analyze-final.log`); one new-test brace lint corrected |
| One capture batch | **3/3 pass / 12 PNGs**, exit 0 (`capture.log`); 390px/100% VI, 320px/200% VI/EN |
| Whitespace / staging | `git diff --check` clean; nothing staged |

```powershell
& E:/MobileDev/Flutter/bin/flutter.bat test --no-pub test/discovery_origin_regression_test.dart test/driver_discovery_widget_test.dart test/driver_discovery_api_test.dart test/vietmap_setup_test.dart test/driver_garage_navigation_test.dart test/ui_consistency_test.dart test/driver_api_widget_test.dart --timeout 60s --reporter expanded
& E:/MobileDev/Flutter/bin/flutter.bat analyze --no-pub
& E:/MobileDev/Flutter/bin/flutter.bat test --no-pub tool/capture_ui_consistency_test.dart --dart-define=POWERME_DISCOVERY_CAPTURE=true --dart-define=POWERME_CONSISTENCY_CAPTURE=E:/Project/PowerMe/.review/t96-origin-20261126/captures --dart-define=POWERME_PREVIEW_FONTS=E:/MobileDev/Flutter/bin/cache/artifacts/material_fonts --reporter expanded
```

Earlier affected-harness failures were corrected by scrolling in the actual control
order and settling focus/layout before taps; all existing assertions, including 48dp,
are retained. The first broad run was stopped while a new test awaited a provider
write without pumping; that test now uses the existing unawaited/pump pattern.
Blank/≥80% SoC fallback still has an accepted origin and no Route consent; 0/decimal
values preserve valid payloads. New cases cover GPS without places calls, every location
failure → manual address/name search, cancellation/late effects, clear → no stale
recommendations/no coordinate-free smart requests and scope reset. Override-toggle
coverage belongs to the historical slice; the current UI has no override control.

Captures and hashes are outside git: `captures/manifest.json`,
`captures/discover-review.png`, `captures/suggestions-review.png` under the review folder.
Both contact sheets were inspected; primary also opened four original PNGs and accepted
the bounded UI. Existing 320px/200% bottom-tab label overlap remains outside this slice;
some scrolled frames clip headings under existing chrome. These are offscreen API/GPS
fixtures with SDK fonts and unavailable-map UI, not device screenshots, live tiles,
actual GPS permissions, provider failures or staging proof. No keyboard/native launch,
live API/DB/financial action, commit, push or deployment was performed in this slice.
The protected garage test's SHA256 remains
`b0852da9421727fbafb1df50a2cd0b971a40a987fcb73b1f97e1db4435ad114f`.

Manual device acceptance, once the primary authorizes the separate local runtime:
choose a starting point on Discover after reading the disclosure; deny GPS and use
Choose address as an alternative. Open Suggestions, enter a valid battery level and
read the Route disclosure before submitting. Confirm GPS/address persists, clear it
and verify results disappear and submission prompts again. Change the default
vehicle/logout to verify scope reset; the current UI has no VinFast override toggle.


## T148 — đồng bộ main 25/11/2026

Nền cuối `2272b13ea109d3e05c7de6625d5952adc11056dd`; bộ 93 ca đã kiểm trên
`81b7433f`, mobile source giữ nguyên khi rebase; giữ #211 chặn
active/can_stop khi đã received stop và ẩn tạm tính RFID chưa hỗ trợ. Capability
`supportsCostEstimate` chỉ quyết định hiển thị tạm tính; “Chưa có tạm tính” /
“Estimate unavailable” không phủ nhận billing. Pending → posted vẫn đọc bảng kê
thật và hiển thị debit/điểm server, với budget 120 giây và lifecycle guards cũ.
Focused charging/RFID/session/four-mode/start-stop **93/93 pass**, exit 0 trên base 81b7433f; không phải full Flutter hoặc native/hardware/staging acceptance. Bằng chứng
publication và kiểm tra cuối: [T148](../../docs/tasks/t148-rfid-settlement.md).
Các số liệu 24/11 bên dưới là lịch sử, gồm bản migration T148 cũ số 0028; code hiện
là 0029 sau refund 0028, không chỉnh `_migrations` hay DB runtime cũ.


## T148 — RFID settlement observation, 24/11 (current local status)

Backend phase 1 and Flutter phase 2 are implemented locally and reviewed. Phase 3
subsequently upgraded the existing local API/HMI after a verified cold backup and
authorized historical RFID recovery (599 Wh → 2,276 VND, 2 points, exactly once).
This is not a physical reader/device/staging acceptance claim. Earlier T146 records below describe the
pre-settlement implementation.

Stopped closed/reconciled RFID with captured `csms_billed` and pending settlement
keeps read-only progress polling every five seconds for at most two minutes from
the first accepted pending reading in that controller. Hidden/background time
consumes this budget, while network reads remain foreground-only; manual Refresh
does not reset it. Refresh remains available afterward and on resume, including
a canceled in-flight read. Review remains manual, legacy/unknown metadata fails
closed, and stopped nonbillable origins do not start settlement polling. A posted
owned statement is loaded once through the existing reader; no RFID Stop/retry,
start context, vehicle substitution or client money calculation was added.

Focused checks: **75/75 passed**, exit 0 (10 new RFID cases plus existing owned
sessions, app session/Stop and four-mode regressions). A precise RED reproduced a
disabled Refresh after background cancellation and budget expiry; the existing
nonpolling resume branch now notifies listeners. Auth/generation/cancellation and
no-overlap guards remain. Analyzer/format final results and hashes are recorded in
`E:/Project/PowerMe/.review/t148-rfid-settlement-20261124/PHASE2-HANDOFF.md`.

One offscreen capture batch passed **2/2**, exit 0: pending/posted at 390px/100% VI
and 320px/200% EN, four PNGs using existing SDK fonts and fixture API routes.
Pending copy and Refresh are visible; no debit is announced before posted.
The 320px bottom-tab labels overlap as already documented for T146; the narrow
posted frame shows the top of scrollable content. This slice did not redesign
navigation or claim flawless/native/device accessibility. No full Flutter rerun or dependency/config/native/asset update. Phase 2 did not
mutate runtime/dist; phase 3 separately authorized the local BE upgrade and APK
build. Debug APK build --no-pub passed (exit 0) and was installed/started on the
existing Pixel_6; app process/foreground activity verified, with no automated
login/swipe/charge. This is not hardware/staging E2E. See the T148 final handoff. No commit
or push. The preexisting garage test bytes are preserved.

## T146 — owned-session discovery and RFID observation, 24/11

The approved “Bổ sung API rồi nối Flutter” phase connects Scan/Charge and History to Driver API **0.15.0** `GET /sessions`. A driver without a vehicle can observe an owned RFID session. A fresh unique active session opens progress; multiple sessions require a choice and support paging. Discovery sends no charging command. RFID/HMI/free-vend controls remain read-only with **Dừng phiên tại trụ**. Closed RFID with no statement retains final energy/status and honest unavailable billing; T148 was deferred in this T146 slice; current local status is recorded above.

History now reads all owned sessions, including stopped unbilled RFID, independently of credit debits. Compact cards preserve unknown/null actuals and genuine zero amounts; final statement actions also require closed/reconciled, a stop timestamp and posted settlement. Credit retains its existing ledger. The selected session carries the captured auth scope, never an invented start request, vehicle or limit. Switching cannot discard an unresolved app start/stop or its recovery key.

Verification on the existing Flutter 3.44.2/Dart 3.12.2 cache, all exits **0**:

- `flutter test --no-pub --concurrency=1` focused acceptance: **88/88**, 1:16 (`focused-confirmed.log`). One full suite: **318/318**, 4:04 (`full-tests.log`), **before** the final isolated external-legacy capability guard.
- After that guard, final focused checks: **26/26**, 29s (`legacy-guard-focused.log`) for RFID/legacy metadata/progress/stop recovery, plus **23/23**, 14s (`final-modes.log`) for all four QR modes/start/recovery/lifecycle. Per the primary's explicit instruction, the whole suite was not repeated for this narrow guard; no post-guard full-suite total is claimed. There are now **27 new cases** (16 domain/transport/selection plus 11 widget journeys) in the two T146 test files.
- Final `flutter analyze --no-pub`: **No issues found**, 8.6s (`analyze-final.log`). `dart format --output=none --set-exit-if-changed`: **31 Dart files, 0 changed**, 0.41s (`format-check-final.log`). `git diff --check`: exit 0 (`diff-check.log`).
- One `flutter build apk --debug --no-pub`: **passed**, Gradle 72.1s (`apk-build.log`). Output: `build/app/outputs/flutter-apk/app-debug.apk` (213,655,481 bytes). The existing `vietmap_flutter_gl` plugin emits a future Kotlin Gradle Plugin compatibility warning; no SDK/dependency/plugin update or device launch was performed.
- Protected SHA-256 audit: **91 files checked; 86 unchanged and exactly five authorized status notes changed; zero unexpected changes** (`protected-after.json`). The earlier pre-status audit had all 91 unchanged. Backend/HMI source, native/config/assets/pubspec/lock remain unchanged; separate source diff checks confirm the existing tab bar/theme/brand widget and credit financial logic. Branch/HEAD stay `wp3/t146-doc-the-rfid-usb` / `834fcb6`.

New synthetic tests live in `test/t146_owned_sessions_test.dart` and `test/t146_session_widget_test.dart`; existing assertions were retained with exact request filtering where discovery adds traffic. Earlier diagnostic failures/logs remain for audit and are superseded by the final results above. Evidence and full file/interface/check inventory: `E:/Project/PowerMe/.review/t146-flutter-20261124/final-handoff.json`.

Bounded offscreen review: `tool/capture_t146_sessions_test.dart` generated four fixture PNGs for RFID-active/History at 390px/100% Vietnamese and 320px/200% English, with existing SDK fonts. Body content, unknown vehicle and absent Stop were inspected. The 390px History app-bar glyphs render as blocks and the unchanged five-tab labels overlap at 320px/200%; these are observed capture defects/limitations, not a blanket visually-clean or native-accessibility claim. Their cause on a real device is unverified. The tab bar, theme and brand widget remain source-identical. No extra visual redesign/capture round was performed after the closed-session label was corrected to “Stopped”.

On 24/11 the user reported that a physical reader swipe in the local HMI and the app connection succeeded. This is limited user acceptance, not a recorded complete hardware end-to-end, physical Stop/Retry, or billing test. The isolated local DB used real driver JWT login; the explicitly authorized card association was made directly in that local DB and production read-only authorization returned Accepted. No Admin registration UI/API was implemented. API 0.15 is running locally, not deployed to staging; At T146 acceptance, RFID debit/points/statement was still pending; current T148 status is recorded above. No physical identifier or local credentials are published. Native permissions, dependencies, fonts and original assets are unchanged. Lists preserve bigint string IDs; the pre-existing progress/stop route safe-integer bound remains a reported backend limitation outside this slice.

## T96 — garage navigation runtime fix, 23/11

Local fix for Account → Garage/default-vehicle details → **Tìm trạm phù hợp**. Pushing `/discover` from a page outside the existing API shell added the same shell page key twice. The real `ApiApp` regression reproduced the reported `Navigator._debugCheckDuplicatedPageKeys` / `!keyReservation.contains(key)` assertion before the fix. The shared vehicle CTA now uses `go('/discover')`. Account **Explore stations** also uses destination navigation; its isolated pre-fix check showed retained route/back-stack semantics, not the duplicate-key crash.

`driver_garage_navigation_test.dart` adds five cases: repeated garage visits at 390px/100% and 320px/200%, default-vehicle details, account Explore, and nondefault-vehicle CTA visibility. Real routes/controllers/adapters use test-only `DriverApiFixture` transport. Checks retain selected vehicle `9`, `vehicle_id=9` searches, Discover tab selection, Back behavior and no vehicle/profile writes. The existing `canChange`/selected-vehicle condition is unchanged by source diff; no new runtime refresh-guard proof is claimed.

Final focused checks: **38/38 passed** across the new file and existing vehicle/discovery/API/tab widget tests, sequential `--no-pub --concurrency=1`. Analyzer: **no issues** (69.4s). Scoped formatter: **3 files / 1 formatted** (new test). Evidence: `E:/Project/PowerMe/.review/t96-garage-navigation/`, including `red.log`, `red-account.log`, `focused-final.log`, `format-final.log`, `analyze-final.log` and hash inventories. All **1,120 protected preexisting files** match baseline, including the earlier UI WIP and original assets.

An optional new delayed-refresh harness experiment failed/stalled; its diagnostic/interrupted logs are retained. Only that newly added experiment was simplified to the nondefault visibility case; no baseline test or production refresh/session logic changed. The initial red garage assertion also disrupted later cases in that run; those cascades are not separate reproductions. No full-suite rerun, captures/APK, dependency/config/backend change, device/emulator/staging/live API/charging verification, commit or push. Earlier 287/287 results below describe the preceding slice.

## T96 — five UX review fixes, 23/11

Continues the existing UI-polish WIP on `wp3/t96-chuan-hoa-giao-dien`, HEAD `cae66b6d62dfdb0ccfd9e14e355d9fdf347782a2`. Local verification and primary visual review accepted; device/integration acceptance remains pending. Earlier verification sections below are historical.

- Points use the shared Loyalty-domain BR-P35 minimum of 500: blank/0 means no redemption, 1–499 is invalid, 500 through the live quote maximum is valid. Specific `points_below_minimum` copy preserves the existing 422 clear-points/requote path. Server quote, GET amounts and idempotency remain authoritative.
- Stop/Retry stop uses the existing callback and guards in an optional fixed FlowPage footer above the five tabs. Both remain reachable without scrolling at 390px/100% and 320px/200% in VI/EN; settlement/review still removes the action.
- Station detail opens the existing camera `/scan` route with **Quét QR tại trạm / Scan QR at the station**. The CTA itself neither looks up a connector nor starts charging.
- Vehicle selection collapses the catalog, with Change model/Keep selected model actions; search/brand, plate and default drafts survive. Missing/removed models reopen selection. Existing photos, credit and fallback remain.
- Shared integer `vnd` formatting provides VI/EN grouping, currency, signs, zero and unknown across the affected runtime screens; omitted copy retains Vietnamese. Amounts and maximum-versus-actual distinctions are unchanged.

Final checks: **101/101 focused**, **287/287 full** (3m36s), sequential `--no-pub --concurrency=1`; analyzer **no issues**; formatter **191 files / 0 changed**. One bounded capture batch passed four profiles and produced **15 PNGs**, all directly inspected and accepted by the primary coordinator. No further product correction, capture round or native build. The QR test helper now restores the lazy camera after scrolling to manual entry; diagnostics showed it had been disposed before the emitted scan. First-viewport Stop assertions are retained.

Evidence: `E:/Project/PowerMe/.review/t96-ui-review-fixes/manifest.json`, `focused-final.log`, `full-final.log`, `analyze-final.log`, `format-final.log`, `capture-final.log`, `protected-hashes.json`, and `final/*.png`. The starting hash inventory covers 882 selected paths, including 864 marked protected, rather than every changed file. **863 protected hashes match**; the sole authorized exception is the one-line sanitized `points_below_minimum` allowlist in `driver_api_session.dart`. All four original logo PNG hashes match. The manifest lists the complete 29-file five-fix scope separately from the partial hash delta; earlier WIP remains.

Captures are offscreen Flutter API presentation routes with transport/profile/scanner fixtures, SDK Roboto/MaterialIcons and simulated 240px keyboard insets, not native keyboard pixels. `credit-ledger-390-vietnamese.png` has white-block app-bar glyphs; the selected-model 390px heading is partly scrolled/clipped at the top and does not prove a header-font defect. No claim that those headers painted correctly. No device/emulator/iOS, live API/staging/VNPay/charging effects or performance/NFR evidence; no commit/push.

## T96 — UI consistency polish, 23/11

Local presentation polish on `wp3/t96-chuan-hoa-giao-dien`, baseline `cae66b6d62dfdb0ccfd9e14e355d9fdf347782a2`; no commit/push. Skill: installed `appllama-powerme-flutter`. Audited current API router, suggestions/road estimates, start/session readout, top-up, profile/vehicle summaries and existing shared components. Existing profile summary pair already stretches correctly and is unchanged; unreachable reservation/invoice previews were not restyled.

- Estimate labels use whole-minute ceiling: `16.123456789 → 17 phút / 17 min`; zero stays zero, null/nonfinite/negative stays unknown. Road seconds use the same presentation formatter. No server ranking/input, tariffs, integer Wh/VND, timestamps or measured `HH:mm:ss` change; no extra approximation copy.
- Metric rows and quick actions share native content-sized rows; metric values align at the bottom, and a final singleton spans the row. All four selectable charging cards match across the normal 2×2 group. Charge-limit and top-up presets have equal widths/heights per row and retain existing actions/keys. Final charging presets use two columns at normal width so amount + unit fits one line; this was the single requested correction after the first visual batch. Narrow/large text stacks naturally, without a fixed clipping height or reduced text scale. Interactive cells keep at least 48dp. Session mode badges remain passive.
- Verification: final relevant checks **39/39**, including 11 new formatter/layout/actual-route tests; earlier affected discovery/charging/payment/vehicle/brand checks passed 83/83. One completed full suite on the final code **278/278 pass**, all with `--no-pub --concurrency=1`. An earlier full run was interrupted at +75 when the preset correction was requested; its partial log is retained, not counted as a pass. Analyzer clean; changed-file format **12 files / 0 changed**. Initial new tests exposed fixture `page_size=20` vs smart-search 3 and an overly strict assertion equating natural stacked heights; only test setup/assertions were corrected. Analyzer initially reported three brace-style infos in test/capture code; they were corrected before the clean analyzer/full run.

Evidence directory: `E:/Project/PowerMe/.review/t96-ui-consistency/`, with `manifest.json`, `baseline-mobile-sha256.json`, `protected-hashes.json`, `focused-final.log`, earlier `focused.log`/`focused-new-final.log`, `analyze.log`, `format.log`, `full.log`, `full-interrupted-before-correction.log`, `capture-after.log`. Seven final offscreen PNGs, from one confirmation batch after the correction: `after/suggestions-390-vietnamese.png`, `after/vehicle-390-vietnamese.png`, `after/charging-modes-390-vietnamese.png`, `after/active-metrics-390-vietnamese.png`, `after/top-up-presets-390-vietnamese.png`, `after/charging-modes-320-vietnamese.png`, `after/top-up-presets-320-english.png`. Each uses the real API presentation routes with transport/profile/scanner fixtures and SDK Roboto/MaterialIcons, not live API data. Assets were precached and the render tree repainted before final capture. Inspected final frames directly; no retouch or assembled header.

Baseline capture is partial: only two 320px frames succeeded. Its initial 390px case failed on a lazy finder, then an ambiguous scrollable; the additional missing metrics were explained by the fixture pagination mismatch. The helper now targets the page scrollable and returns the requested smart page size. Do not present the seven final frames as paired before/after evidence. In `vehicle-390-vietnamese.png`, the app-bar title rendered as white blocks; the changed metric body is readable, but that header is not visually verified. No logo/body image was substituted. Large-text mode screen is scrollable; its still does not show all four cards at once. No device/emulator/iOS, native camera/maps, staging, VNPay/charging effects or performance/NFR evidence was collected; no APK build was needed. Four original logo PNG hashes and all protected non-UI/config/dependency/asset hashes match baseline; exact inventory is in `protected-hashes.json`.

## Phone login — BE-30, 21/11

Phone + password is implemented in the existing login form alongside email. Registration keeps required email and adds an optional phone; blank phone is omitted. The app preserves raw nonblank phone/password values, checks BE-30's original 32-character phone limit and accepted local/international shapes, and leaves normalization to the backend. Duplicate phone, locked account and rate-limit errors have helpful messages. Existing session guards, shared refresh and profile bootstrap are retained. No Google/OTP, dependency/config/native/backend change or staging write.

Accounts without a stored phone still use email; this slice does not infer a phone association. See [API notes](docs/t96-driver-api.md#phone-login--be-30-2111), [trace](docs/screens.md#phone-login--be-30-2111) and [architecture/research](docs/architecture.md#phone-login--be-30-2111). Evidence directory: `E:/Project/PowerMe/.review/phone-auth`. The earlier 229-test/build claims below belong to T145, not this slice.

Verified on installed Flutter 3.44.2 / Dart 3.12.2, existing cache, no pub get/install:

- `dart format --output=none --set-exit-if-changed` over the auth directory, session and four touched test files: **12 files, 0 changed** (`format-final.log`). `flutter analyze --no-pub`: **No issues found**, 10.3s (`analyze-final.log`).
- Focused auth/profile/API/vehicle regression: **80/80 pass**, 33s (`focused-confirmed.log`), including **26 new transport/domain/controller tests + 8 new widget cases**. New coverage checks exclusive identifier payloads, optional-phone omission/raw values, 32-character boundary before trim, duplicate-phone 400/409, locked/429, no principal before valid `/me`, shared refresh, duplicate/keyboard submits, cancellation and A→logout→B. Existing email/profile/vehicle regressions remain.
- One full regression after focused checks: `flutter test --no-pub --concurrency=1 --reporter expanded`: **267/267 pass**, 03:09 (`full-tests.log`). No further suite/build repetition.
- Bounded visual check: first batch + one confirmation, **24 final PNGs** under `E:/Project/PowerMe/.review/phone-auth/captures-confirmed/{390-1x,320-2x}-{vietnamese,english}/`, six frames per combination. Final contact sheet `contact-sheet-confirmed.jpg`; final widget/capture assertions are part of the 80-test focused log. The first batch exposed a stale phone validation message; identifier/phone fields now revalidate on interaction, with a regression assertion. No third visual round.

Publication screenshots, copied byte-for-byte from the reviewed PNGs: [optional phone registration — Vietnamese, 390px/100%](docs/images/t96-phone-register.png) and [phone already in use — Vietnamese, 320px/200%](docs/images/t96-phone-error.png). Both are offscreen Flutter fixture renders with SDK fonts and a simulated 220px keyboard inset; they are not staging or native-device evidence.

Coordinator accepted the changed phone fields/errors and 320px/200% layouts. The 390px login-top master-lockup region was observed blank in a capture; decode/paint timing is suspected, not proven. This slice does not claim logo capture verification and did not alter branding or run a third visual round. These are offscreen Flutter renders with SDK fonts and a simulated 220px keyboard inset, not device screenshots or real keyboard/TalkBack/VoiceOver verification.

Earlier runs found test-harness accessor/merged-label/semantics-handle cleanup errors and analyzer lint/unused-import issues; corrected without removing accessibility coverage. Initial `focused-tests.log` (76 pass/4 harness-cleanup failures), `analyze.log` and first captures remain for audit. Final results above supersede those runs. Four original brand PNGs + BrandMark are byte-identical to HEAD (`brand-audit.json`); this is separate from image-paint verification.

Start from `E:/Project/PowerMe/powerme/apps/mobile` with the existing public API/Vietmap config files and the authorized backend/tunnel described in [the API guide](docs/t96-driver-api.md). Stop/Run the app to load this code; use a phone already associated with the account, or use email. No OAuth setup is required. Commands below are instructions, not live auth/staging checks performed by this slice:

```powershell
Set-Location E:/Project/PowerMe/powerme/apps/mobile
& E:/MobileDev/Flutter/bin/flutter.bat run --no-pub -t lib/main.dart
# After stopping the app, run the new auth tests:
& E:/MobileDev/Flutter/bin/flutter.bat test --no-pub --concurrency=1 --reporter expanded test/phone_auth_test.dart test/phone_auth_widget_test.dart
```

Successful API login/registration uses the existing **Discover** destination. Integration/live phone login/register, native autofill/IME/accessibility-service behavior and device/staging acceptance remain pending. Native builds were not run for this phone slice. Exact implementation-stage file hashes, log/capture paths and limitations: `E:/Project/PowerMe/.review/phone-auth/handoff.json`. Publication backup and PR description: `E:/Project/PowerMe/.review/phone-auth-publish`.



## T145 — bằng chứng giao diện cho PR, 20/11

Ảnh Flutter offscreen với fixture, sao chép nguyên PNG đã duyệt: [Tài khoản](docs/images/t145-profile.png), [nạp tín dụng có nút (?)](docs/images/t145-topup-points.png), [trợ giúp với minimum 500 điểm hiện tại](docs/images/t145-points-help.png). Không phải ảnh thiết bị hoặc staging. Hai ảnh nạp/trợ giúp lấy từ slice 500 mới nhất; mô tả ZIP6 bên dưới là lịch sử trước khi bổ sung hướng dẫn minimum. Một số frame state/cuộn cũ thiếu header; ba ảnh được chọn đã kiểm trực quan. Lịch sử/hết hạn chờ T149; chưa nghiệm thu đầy đủ FR-17 hoặc thanh toán thật.

## T145 — trợ giúp sử dụng điểm, 20/11

Thêm nút (?) teal cạnh **Sử dụng điểm PowerMe** ở Nạp tín dụng và Điểm, dùng chung hướng dẫn VI/EN có drag handle, cuộn, SafeArea và **Đã hiểu / Got it**. Đầu help nêu rõ BR-P35 hiện tại: cần ít nhất 500 điểm còn hạn và mỗi lần đổi tối thiểu 500 điểm; dưới 500 vẫn nạp không dùng điểm. Đây chỉ là thông tin; quote động/server vẫn quyết định validation. Không đổi controller/policy/route; đóng help giữ draft/quote, có thể refresh theo visibility guard hiện có. Trace/copy ở [screens](docs/screens.md#t145--trợ-giúp-sử-dụng-điểm-2011), native source pin ở [architecture](docs/architecture.md#t145--presentation-trợ-giúp-điểm-2011).

Correction copy 500 điểm: format 1 file/0 changed, analyze sạch, existing loyalty/top-up 35/35 và một batch capture 4/4 (11 PNG) tại `E:/Project/PowerMe/.review/t145-points-help-500`; đã xem sheet VI/EN 390px và toàn bộ scroll 320px/200%, không sửa UI sau capture. Chỉ offscreen fixtures/font SDK; chưa kiểm device/API/thanh toán thật, không full suite/APK hoặc thêm/sửa test.

Focused `flutter test --no-pub --concurrency=1 --reporter expanded test/driver_loyalty_test.dart test/driver_top_up_fault_test.dart`: **35/35 pass**; `flutter analyze --no-pub`: **No issues found**. Capture một batch `tool/capture_points_help_test.dart`: **4/4 pass, 10 PNG**, VI/EN tại 390px và 320px/200%, normal hai heading; contact sheets đã xem, không sửa UI sau capture. Widget tests giữ draft/quote, no financial POST/native launch, close/Back; capture kiểm barrier/swipe. Lần focused đầu 33 pass/2 lỗi finder do copy unexpired cùng có trên page và sheet; chỉ scope finder vào sheet, không sửa production để xử lý test. Analyzer đầu báo một lint braces trong capture helper, đã sửa.

Baseline affected files, lib/assets SHA-256, logs `format-final.log`, `analyze-final.log`, `focused-tests-final.log`, `capture.log`, PNG/contact sheets và `handoff.json` tại `E:/Project/PowerMe/.review/t145-points-help`. Chỉ Flutter offscreen fixture + font SDK, không device/emulator/iOS, staging hoặc thanh toán thật; English dùng localized profile fixture, không thêm runtime language switch. Parent/coordinator đã duyệt hai contact sheets, không cần correction/recapture. Không full suite/APK mới cho slice nhỏ; kết quả 229 test/build ZIP6 dưới đây là baseline lịch sử. Không dependency/install, backend/root docs/diagram/config/logo, commit/push/rebase/reset/stash. Giữ nguyên WIP T145/ZIP6 và unrelated T139.

## T145 — restyle Stitch ZIP (6), 20/11

Mục này cập nhật trạng thái giao diện/kiểm thử mới nhất cho ba màn `/profile`, `/loyalty`, `/credit/top-up`; phần T145 baseline bên dưới giữ làm lịch sử. Nguồn người dùng: `stitch_powerme_ev_app_ui_design (6).zip` (3 HTML/PNG và DESIGN), SHA-256 `992a01cda61d5cbf501dbf5f06e496bc505a5ae3373ae9af02cc7db3165f8355`; chỉ đọc nội dung, không chạy HTML/remote assets. Trace tại [screens](docs/screens.md#t145--stitch-zip-6-2011), ranh giới tại [architecture](docs/architecture.md#t145--stitch-zip-6-2011), sai khác tại [design-system](docs/design-system.md).

Tài khoản dùng identity thật, hai ô tín dụng/xe mặc định và nhóm menu; nhà xe có đơn vị `1 xe`/`1 vehicle` (số nhiều theo dữ liệu), badge trailing ở normal width, xếp cùng nội dung ở narrow/large text. Bỏ nhãn Xem dư ở dòng tín dụng. Đăng xuất dùng error color của theme, giữ xác nhận và guard scope. Điểm dùng hero vàng/CTA teal/info inset; 320px/200% tách refresh khỏi badge để giữ nguyên từ PowerMe và vùng chạm 48dp. Với điểm tùy chọn có payable chưa biết nhưng đủ điều kiện gửi, CTA là **Xem số tiền thanh toán / Review payment amount**; GET xác minh rồi mới hiển thị số tiền và nút tiếp tục VNPay như trước. Bốn sửa theo coordinator đã được xác nhận trong đúng một batch + một confirmation; không redesign thêm.

Khác nghiệp vụ ZIP: giữ 5 tab gồm QR giữa; màu/logo/font gốc; không VIP/NFC/Autocharge/tier/chứng nhận/lịch sử/hết hạn giả. Điểm khả dụng từ quote khác maximum đổi (fixture 6000/2500); CTA 0 điểm vẫn mở nạp. Top-up là tín dụng VND, giới hạn hiện có 50.000–2.000.000; không copy 20k, minimum 500 điểm, rate 10, cap 50% hoặc khóa 5 phút. Maximum dùng max discount server; arbitrary partial không suy tiền. 422 requote/clear, 409 resume, UUID/body qua timeout, route/auth/cancel, refresh credited/refunded và Return URL ≠ paid giữ nguyên. T149 chưa có trên main mới, không thêm API lịch sử/expiry/reserved.

Kiểm thực tế bằng Flutter 3.44.2 / Dart 3.12.2 / Python 3.10, cache hiện có, TMP/TEMP `E:/Project/PowerMe/.review/t145-stitch6/tmp`; không install/pub get/upgrade:

- `dart format --output=none --set-exit-if-changed lib test tool`: **180 file, 0 changed**; `flutter analyze --no-pub`: **No issues found**.
- Focused loyalty/top-up/vehicle/credit/navigation **50/50**; API widget suite sau sửa helper **5/5**. Full `flutter test --no-pub --concurrency=1 --reporter expanded`: **229/229 pass**. Lần full đầu **228 pass / 1 fail** vì `driver_api_widget_test` giả định add-vehicle ở viewport; helper nay cuộn lazy list + flush frame trước assertion/tap, giữ mọi auth/private-route/business assertion. Log đầu `full-tests-initial.log`, confirmation `full-tests-final.log`; không thêm production fix hoặc capture round cho lỗi test này.
- Capture confirmation **4/4 ca pass / 174 PNG**, 18 scenario mỗi tổ hợp 390×844/100% và 320×844/200%, Việt/Anh. Manifest ở `captures-confirmation/{390-1x,320-2x}-{vietnamese,english}/manifest.json` ghi offset/viewport/bounds và target; normal pages phủ toàn bộ outer AppPage ListView, biến thể có header + vùng thay đổi. Đây là Flutter offscreen render với font SDK và transport/localized-profile fixture; English chỉ kiểm copy/layout hiện có, ApiApp chưa hỗ trợ đổi ngôn ngữ runtime.
- Android: `android/gradlew.bat -p android --offline --no-daemon -Pkotlin.incremental=false :app:assembleDebug`: **BUILD SUCCESSFUL in 30s**; APK `build/app/outputs/apk/debug/app-debug.apk`, chưa cài. Cảnh báo Kotlin/KGP/Vietmap/Gradle hiện hữu giữ nguyên; không đổi dependencies/SDK.

**Giới hạn capture:** Một số ảnh state/cuộn vẫn thiếu chrome app bar: `390-1x-vietnamese/loyalty-zero-01.png` và `390-1x-vietnamese/top-up-partial-unknown-summary-02.png`; zero đã có body title, pending GET/normal frames có logo. Decoded asset và các assertion lấy mẫu pixel pass không chứng minh mọi header PNG đã paint. Coordinator xác nhận bốn sửa UI đã đạt; không thêm vòng UI/capture. Chưa kiểm device/emulator/iOS, API đăng nhập staging, thanh toán thật hoặc NFR.

Preview 3 màn normal 390px tiếng Việt: `E:/Project/PowerMe/.review/t145-stitch6/preview-3-screens-390-vi.png`, đã được coordinator duyệt, dùng đúng ba first-frame có logo gốc, không ghép header. Logs `format-final.log`, `analyze-final.log`, `focused-tests-final.log`, `focused-api-final.log`, `full-tests-final.log`, `capture-confirmation.log`, `android-debug-final.log`; audit `capture-confirmation-audit.json`, manifest/hashes/APK trong `finalhandoff.json`, cùng thư mục evidence. 9 lib controller/domain/adapter/composition files match baseline và 4 PNG match asset nguồn; không đổi backend/root docs/diagrams. `origin/main` đã được coordinator fresh-fetch và local xác minh `86285d0ce3cc5ec485b46c630bef501d8f45248d`: HEAD/main diff cho mobile và Driver API contract rỗng theo coordinator, mobile đã kiểm lại; không rebase/reset trên WIP, không commit/push/stage.

## T145 — Điểm PowerMe (20/11)

**Tài khoản → Điểm PowerMe** mở số điểm còn hiệu lực từ Driver API quote read-only. Không cần xe. Có số 0/loading/error/thử lại, refresh khi resume hoặc quay từ nạp tín dụng. CTA **Đổi điểm khi nạp** mở `/credit/top-up`; không có thao tác đổi điểm độc lập. Không giữ/trừ điểm trên app. Tỷ lệ/minimum/cap seeded không hardcode: live quote và 422 server quyết định. Với số điểm khác maximum, app hiển thị tiền phải trả từ GET trước khi cho tiếp tục VNPay; auto-open 0 điểm và maximum vẫn giữ đủ safety guards.

Lịch sử và điểm sắp hết hạn chờ API T149; đảo điểm khi sửa/hoàn phiên còn thiếu nghiệp vụ backend riêng. T149 chỉ bổ sung route riêng xem số dư, lịch sử và điểm sắp hết hạn; không hứa field lots/reserved. Quote chỉ đọc, không giữ điểm; mô hình reserved cũ chỉ dùng trong legacy test fixtures. Không hiển thị dữ liệu thay thế hoặc các trường thiếu thành 0. `earned_points` trên bảng kê giữ nguyên từ server. Full FR-17/UC-PAY-04 chưa được tuyên bố Done. Xem trace và pinned research/license ở [screens](docs/screens.md#t145--view-13-điểm-khả-dụng-2011) / [architecture](docs/architecture.md#t145--điểm-khả-dụng-qua-báo-giá-2011).

Đã kiểm với SDK/cache hiện có, không pub get/upgrade:

- `dart format --output=none --set-exit-if-changed` trên **21 file Dart thay đổi: 0 changed**; `flutter analyze --no-pub`: **No issues found** (4,3 s).
- Focused loyalty/top-up **30/30 pass** (10 s); vehicle regression **8/8 pass** (7 s); full `flutter test --no-pub --concurrency=1 --reporter expanded`: **228/228 pass** (1 phút 38 s), baseline 212 + 16 ca mới. Lần full đầu 227/228: menu thêm điểm đẩy nút thêm xe ngoài lazy viewport ở 320×640; helper test nay cuộn trước khi ensureVisible, không đổi nghiệp vụ xe hoặc bỏ assertions. Log đầu được giữ riêng.
- Capture: batch đầu + đúng một confirmation round; confirmation **4/4 pass, 32 PNG**, đủ available/zero/error/loading cho Việt/Anh ở 390×844 và 320px/200%. Sửa timing scroll/tap và thêm state assertions/fatal missed taps trong capture harness; không sửa UI sau review. Hai contact sheet hiện tại đã được review đạt: `E:/Project/PowerMe/.review/t145-loyalty/contact-states.jpg`, `contact-scroll.jpg`. Final manifests ở `captures-confirmed/{390-1x,320-2x}-{vietnamese,english}/manifest.json`; có offset của từng khung cuộn. Đây là Flutter render với font SDK và transport/localized-profile fixture, không là ảnh device/staging. ApiApp chưa hỗ trợ đổi ngôn ngữ; kiểm Anh chỉ kiểm copy/layout có sẵn.
- Android: `android/gradlew.bat --offline --no-daemon '-Pkotlin.incremental=false' :app:assembleDebug` **BUILD SUCCESSFUL in 1m 2s**, 125 task (23 executed/102 up-to-date). APK `build/app/outputs/apk/debug/app-debug.apk`; chưa cài. Cảnh báo Kotlin/KGP Vietmap và Gradle deprecation hiện hữu; không thay dependencies/SDK/cấu hình để xử lý.

Logs, changed-file list, APK SHA-256 và handoff ở `E:/Project/PowerMe/.review/t145-loyalty/handoff.json`. Không chạy thanh toán/ghi API thật, authenticated read trên staging, device/emulator/iOS hoặc nghiệm thu NFR. Chỉ có tunnel health 200, không là smoke T145. Guide T145 ngày 19/11 ghi VNPay staging chưa gọi được từ VM (T140); chưa xác minh lại hạn chế đó hoặc chạy thanh toán thật. Không commit/push/deploy.

## T96 — Stitch ZIP (5), bốn chế độ sạc, 19/11

Mobile nối `full`/`timed`/`energy_kwh`/`amount_vnd` theo Driver API 0.14 §17. Sau khi API xác nhận mã phiên và effect, M07 tự chuyển M08; accepted vẫn chờ. Cap dùng đúng phút/Wh/VND và cần đồng ý với key mới. Chỉnh sửa sau từ chối/cap giữ cổng, xe và draft; gửi lại kết quả chưa rõ giữ nguyên key/body. Back, background/resume, rời QR, đổi xe và logout giữ các guard của phiên. M08 hiển thị số đo/elapsed server và estimate T134, tách maximum tariff; không có timer tự dừng trên mobile. M09-A/4 pha/bảng kê giữ stop ACK, chỉ số chốt và quyết toán độc lập.

Staging hiện vẫn API 0.13 vì PR #193 chưa merge/deploy. Energy legacy thiếu các field mới vẫn đọc được; elapsed thiếu hiển thị “—”. Mode lạ/null không được suy thành kWh. Khi staging từ chối mode mới, UI báo chế độ chưa khả dụng và cho chỉnh sửa, không fallback fixture. Chưa xác minh bốn chế độ trên staging, camera/charger thật, iOS hoặc NFR latency.

Kiểm thực tế bằng Flutter 3.44.2 / Dart 3.12.2, dependency/cache hiện có, TMP/TEMP trong `apps/mobile/.cache/tmp`:

- `dart format lib test tool`: 172 file, kiểm cuối **0 changed** với `--output=none --set-exit-if-changed`; log `.cache/four-mode-format-verify.log`.
- `flutter analyze --no-pub`: **No issues found** (2,4 giây), `.cache/four-mode-analyze.log`.
- `flutter test --no-pub --reporter expanded`: **212/212 pass** (30 giây), gồm 189 baseline và 23 ca mới; `.cache/four-mode-full-tests.log`. Hai test start/session đã cập nhật bàn giao tự động và giữ các ca stable-key/lifecycle/settlement. Bộ mới kiểm bốn wire shape, full null, caps 0/sai kiểu/mode binding, đơn vị progress, money unknown/maximum, overshoot 10,23 kWh, draft/edit, mode defaults/presets, auto-nav/Back/background/late/logout và không tự POST stop.
- Capture batch đầu: **2/2 pass** (9 giây), **121 PNG / 17 scenario cho mỗi kích thước**, gồm M06 bốn mode, M07 pending/cap/zero, M08 bốn mode, M09-A, stopping/final-meter/posted. [390×844, 38 khung](build/previews/stitch-charging-zip5/390-1x/manifest.json) · [320px/200%, 83 khung](build/previews/stitch-charging-zip5/320-2x/manifest.json). Mỗi manifest có offset cuộn; `-01.png` là khung đầu, số cuối là đáy, các khung giữa có overlap. Đây là Flutter render với SDK fonts và transport/scanner fixture trong test, không phải screenshot emulator/device. Giao diện 390px và các form/xác nhận 320px/200% đã được review đạt, không cần chỉnh UI. Công cụ capture đã bổ sung unfocus trước khi chụp; bộ PNG đã review là batch đầu, chưa render lại chỉ để dọn caret. Log `.cache/four-mode-capture.log`.
- Android debug: `android/gradlew.bat --offline --no-daemon "-Pkotlin.incremental=false" :app:assembleDebug` **BUILD SUCCESSFUL in 47s**, 125 task (19 executed/106 up-to-date). APK `build/app/outputs/apk/debug/app-debug.apk`; log `.cache/four-mode-apk.log`. Gradle có cảnh báo deprecation hiện hữu. Chưa cài/chạy APK trên thiết bị.

Thay đổi chỉ ở `lib/features/charging`, adapter tối thiểu `lib/core/api/driver_api_session.dart`, test/support/tool và bốn tài liệu mobile. Logo, dependency, config, backend và diagrams giữ nguyên. Phạm vi phát hành: chỉ phần mobile; PR phụ thuộc API #193, chưa xác minh staging. Việc bàn giao source sang checkout Run dùng backup bytes, manifest SHA-256 và stash giữ lại. Branch `wp3/t96-mobile-bon-che-do-sac` từ `4ce6124`. Nguồn nghiên cứu, licenses và mapping kiến trúc ở [architecture](docs/architecture.md#t96--bốn-chế-độ-stitch-zip-5-1911); các sai khác nghiệp vụ với ZIP ở [design-system](docs/design-system.md#charging-theo-stitch-zip-5--1911).

| | |
|---|---|
| Chủ sở hữu | WP3 — Mobile Developer (Sơn) |
| Cột mốc | **M3 — 18/10/2026** (giao diện + mock local, PR #70) |
| Stack | Flutter 3.44.2 / Dart 3.12.2, flutter_riverpod 3.4.3, go_router 16.3.0, vietmap_flutter_gl 4.1.1, geolocator 14.0.2, mobile_scanner 7.4.2; ngoài npm workspaces (ADR-0001, phụ lục 10/2026) |
| Hợp đồng API | [Driver OpenAPI](../../docs/api/driver-api.openapi.yaml) · T96 hỗ trợ auth, hồ sơ và quản lý xe với Dio 5.9.2 |

**T96.** App lấy `API_BASE_URL` từ `config/api.local.json`. Để test trên Android Emulator với backend staging, mở [tunnel API](docs/api-tunnel.md) rồi bấm **Run** với `lib/main.dart` hoặc chạy `flutter run`. Các màn chưa nối API được kiểm tra bằng widget test và công cụ chụp ảnh ở mục bên dưới. Xem [cấu hình và kịch bản thêm, đặt mặc định, gỡ xe](docs/t96-driver-api.md#4-kiểm-thử-xe-qua-tunnel-api).

Người dùng đã xác nhận đăng nhập, đăng xuất và đăng ký trên staging. App dùng Driver API cho các luồng này. Fake đăng nhập và cấu hình ghép các màn chưa tích hợp nằm trong `test/support`. Sau khi dọn mock, 106 test Flutter và 2 test chụp ảnh pass. Analyzer sạch, format kiểm 104 file không cần sửa.

Slice xe đã kiểm local với Flutter 3.44.2. Toàn bộ 115 test pass, analyzer sạch, format kiểm 106 file. Android debug build offline thành công và APK dùng URL emulator từ cấu hình hiện có. Luồng xe qua API staging chờ người dùng kiểm thử.

Restyle đăng ký và thêm xe T96 đã kiểm local bằng Flutter 3.44.2. `dart format` kiểm 109 file, `flutter analyze --no-pub` sạch, `flutter test --no-pub` qua 118 test. Ảnh Flutter 390 × 844 dùng transport fixture. Chờ kiểm trên thiết bị và staging cho restyle này.

Review hồ sơ xe T96 đã kiểm local bằng Flutter 3.44.2. Format kiểm 7 file Dart đã sửa, analyzer sạch và toàn bộ 146 test pass, gồm 23 test API/widget hồ sơ xe. Lần này kiểm bằng transport fixture, chưa build APK hoặc smoke trên staging. [Kịch bản kiểm lại](docs/t96-driver-api.md#4-kiểm-thử-xe-qua-tunnel-api).

Slice tín dụng sạc và dừng thủ công T96 đã kiểm local bằng Flutter 3.44.2 / Dart 3.12.2. Format 147 file (0 thay đổi), `flutter analyze --no-pub` sạch, 23 ca kiểm tập trung và toàn bộ 155 ca fixture pass. App mở tín dụng từ **Tài khoản** và dừng từ **Theo dõi phiên** sau khi xác nhận. Smoke API trên thiết bị và staging còn chờ. [Hợp đồng và kịch bản kiểm](docs/t96-driver-api.md#9-tín-dụng-sạc-và-dừng-thủ-công).

Bản tích hợp T96 ghép lên mốc `3866840` kiểm local bằng Flutter 3.44.2 và Dart 3.12.2. Format kiểm 155 file, analyzer sạch, toàn bộ 175 ca fixture pass và công cụ chụp luồng sạc pass với font SDK. Chờ kiểm trên thiết bị và staging.

Driver API đã nối báo giá, tạo và kiểm tra giao dịch nạp VNPay (T32) cùng báo lỗi cổng từ chi tiết trạm và QR (FE-17). Trên Flutter 3.44.2, format 39 file Dart (0 thay đổi), `flutter analyze --no-pub` sạch, 22 ca tập trung và toàn bộ 182 ca fixture pass. Các fixture thanh toán và báo lỗi cũ nằm trong `test/support`. Smoke VNPay cần cấu hình merchant sandbox, URL IPN công khai và các phần T32 xử lý IPN/querydr trên staging. [Hợp đồng Driver API §14–15](../../docs/api/DRIVER-API-HOP-DONG.md#14-top-up-wf-02--nạp-charging-credit-qua-vnpay-t32-phần-5).

Sau cập nhật nút **Thanh toán qua VNPay**, format 6 file Dart đã sửa (0 thay đổi khi kiểm tra lại), analyzer sạch, 14 ca trong `driver_top_up_fault_test.dart` và toàn bộ 189 ca fixture đạt. Kiểm tra mở trình duyệt qua MethodChannel giả lập. Smoke VNPay trên thiết bị và staging vẫn đang chờ.

Android `:app:compileDebugKotlin` chạy offline thành công với Gradle 9.1.0, cache SDK sẵn có và incremental Kotlin tắt để tránh lỗi khác ổ đĩa. Kiểm thử thiết bị và build iOS còn chờ.

Bản đóng gói T96 ngày 19/11 kiểm lại: `dart format --output=none --set-exit-if-changed lib test tool` sạch (169 file), `flutter analyze --no-pub` sạch, `flutter test --no-pub test/driver_top_up_fault_test.dart` đạt 14 ca và `flutter test --no-pub` đạt toàn bộ 189 ca. Sáu ca chụp/review fixture đạt, gồm 390 × 844 và 320 px/200%; hai contact sheet đã kiểm font, logo và nhãn thanh toán hiện tại: [nạp VNPay và báo lỗi](docs/images/t96-topup-report-stitch.png), [năm màn tài xế](docs/images/t96-driver-screens-stitch.png). `gradlew.bat --offline --no-daemon "-Pkotlin.incremental=false" :app:compileDebugKotlin` thành công (47 giây). Chưa kiểm iOS, thiết bị hoặc thanh toán/staging thật.

Đọc [screen/function reference](docs/screens.md) và [architecture reference](docs/architecture.md) trước khi code. Đây là hai tài liệu chuẩn của mobile; [AGENTS.md](AGENTS.md) bắt buộc đọc chúng. SRS/registration và sơ đồ hiện hành dẫn từ đó thay thế các bản tóm tắt MB cũ.

## Phạm vi

- **MB-01** Khởi tạo app, hệ thống thiết kế, đa ngôn ngữ Việt và Anh
- **MB-02** Đăng ký và đăng nhập OTP, hồ sơ người dùng, quản lý xe
- **MB-03** Bản đồ tìm trụ, bộ lọc, trạng thái realtime tới từng súng
- **MB-04** Quét QR trên màn hình trụ để ghép phiên, remote start và stop
- **MB-05** Màn hình sạc realtime: SoC, kWh, điện áp, dòng, thời gian, chi phí
- **MB-06** Lịch sử phiên, xem hoá đơn, báo lỗi trụ

## Ràng buộc

- Driver API 0.14 định nghĩa bốn chế độ `full`, `timed`, `energy_kwh`, `amount_vnd` (§17). Mobile đã nối bốn shape trong slice ZIP (5). Staging hiện vẫn 0.13, chỉ hỗ trợ energy vì PR #193 chưa merge/deploy. Response energy cũ tiếp tục đọc được; chế độ chưa hỗ trợ báo lỗi nghiệp vụ và cho chỉnh sửa, không chuyển sang fixture.
- Có hai đường bắt đầu phiên **không đi qua app** (quẹt thẻ RFID, thao tác trên trụ). App phải xử lý được việc thấy một phiên mà nó không tạo ra; hợp đồng mô tả ở `DRIVER-API-HOP-DONG.md` §5.
- Ngưỡng M3: SoC và kWh cập nhật **trong vòng vài giây** kể từ khi simulator gửi `MeterValues`. Giai đoạn mock: polling 5 s theo hợp đồng; SSE dự kiến tuần 10.
- Các luồng chưa tích hợp dùng dữ liệu mock trong kiểm thử. Giao diện tài xế không hiển thị nhãn demo/mock.

## Chạy trên clone mới

```bash
cd apps/mobile
cp config/api.example.json config/api.local.json           # cấu hình API cho Android Emulator
cp config/vietmap.example.json config/vietmap.local.json   # có thể để trống tileApiKey
flutter pub get
dart format --output=none --set-exit-if-changed .
flutter analyze
flutter test
flutter run                  # chọn Android Emulator API 24+ khi được hỏi
```

Sửa `API_BASE_URL` theo môi trường, rồi Stop và Run lại khi đổi file. Chỉ `config/api.local.json` và `config/vietmap.local.json` được đóng gói. Hai file bắt buộc khi build và chỉ được chứa cấu hình công khai. Xem [cách cấp key chỉ dùng Tilemap](docs/vietmap-setup.md).

CI (`.github/workflows/ci.yml`, job `Flutter · Format · Analyze · Test`) chạy đúng bốn lệnh kiểm tra trên với Flutter 3.44.2 cho mọi PR chạm `apps/mobile`. Kết quả 01/11 trên mã PR #70: analyze sạch, **85/85 test**, format sạch sau commit `dart format`.

Ảnh render trong `build/previews/` được tạo bởi `tool/capture_preview_test.dart`; thư mục `build/` không commit, nên các link ảnh trong nhật ký dưới đây chỉ mở được trên máy đã chạy lệnh chụp.

---

## Nhật ký review UI và kiểm chứng local (28/10 → 30/10, mới nhất ở trên)

## Google Maps SDK removed — 30/10

Removed the recently added Google Maps dependency and unused transitive packages, native API-key metadata/channel, Gradle key loader and SDK-only minimum-Android override. Discover uses the existing local RoadMapCanvas again, including marker selection and route previews. Removed unused SDK-only geographic fixtures/providers; preserved the existing map UI, route controllers, logos and other WIP. No API key or Google SDK is required to run this version.

Validation: offline dependency resolution succeeded; format passed and analyzer reported no issues. The first full test run found an existing map-sheet interaction issue in a navigation test: the expanded sheet covered the filter control. The test now collapses the sheet before tapping filters; the affected three tests passed. Final full suite: **72/72 tests passed (11s)**. Android/device builds were not run. Historical GitHub research links in map-first-research.md remain source attribution, not an SDK integration or setup instruction. No backend changes, commit or push.

## Latest eight-point UI review — 30/10

Completed the interrupted review from the saved edits. Connector cards retain a single-line normal-width title without repeated charging logos, with the redundant gap removed; empty Charging stays in a centered card. Shared failures now have a gold information panel and live-region announcement; blank messages take no space. Report confirmation appears only after the repository's saved acknowledgment, with a teal check, title, receipt/time and safe back action.

Suggestions render supplied ranks/reasons only, omit null/blank optional metadata and mute supporting estimates/freshness. Profile email uses a labeled, full-width read-only `InputDecorator` with selectable text; it is not another editable field. Profile/vehicle back actions pop an existing page or fall back to `/profile`, including directly opened/missing-vehicle routes. Three-tab navigation has explicit graphite/teal/icon colors and a top divider. `ValueLine.showDivider` suppresses redundant final dividers in statement, checkout, ledger, loyalty and hold receipt cards. Business controllers, money/ranking logic, architecture signatures and mock-only composition are unchanged.

**Actual checks:** full local suite **66/66 passed (15s)**; after the final email layout/copy-selection adjustment, the affected UI/auth-profile suite **12/12 passed (6s)**. Final formatting **76 files / 0 changes** and analyzer **no issues (2.0s)**. Capture **1 test passed (6s)**; regenerated **40 PNGs and five contact sheets**, 390×844 at 2× pixels. All five sheets were inspected, followed by refreshed full-size profile, failure, saved-report and suggestion images. The email now fits one line at normal width; tests also cover 320px/200% text without overflow. All four brand PNG SHA-256 hashes still match their original source files.

Previews: [read-only email](build/previews/profile-edit-vi.png), [failure](build/previews/report-error-vi.png), [saved report](build/previews/report-saved-vi.png), [suggestions](build/previews/suggestions-vi.png), [station detail](build/previews/station-detail-vi.png), [empty Charging](build/previews/session-empty-vi.png), [statement](build/previews/statement-vi.png). Sheets: [1](build/previews/review-1.jpg), [2](build/previews/review-2.jpg), [3](build/previews/review-3.jpg), [4](build/previews/review-4.jpg), [5](build/previews/review-5.jpg); [40-image manifest](build/previews/manifest.json).

Changed areas: shared `flow_page.dart`/theme, shell router, station detail/suggestions/hold, charging statement, payment/history/loyalty final receipt rows, report and profile/vehicle presentation; `test/eight_point_ui_review_test.dart`, capture tooling and these mobile references. The last continuation additionally corrected the email wrapping found during visual inspection. No new dependencies, backend/shared docs, architecture getter/privacy refactor, commit or push. Fetch succeeded before continuation: HEAD/origin/main `50a2010dfb217c2f3f6b40e2879a1661dff48f85`, divergence 0/0; WIP and user diagrams preserved. This slice did not rerun web/device builds; earlier build results below belong to earlier slices. Real API/device/payment/accessibility-service behavior and NFR acceptance remain unverified.

## Earlier navigation/logo review — 30/10

Completed the interrupted bounded review after checking SRS Table 5, UC-CHG-01–04/06, BR-P18/24–31/39 and the mobile screen/architecture references. Discover `/`, Charging `/charging` and Account `/profile` share a guarded shell with persistent bottom navigation on those three screens. Selecting a tab only navigates: no start/stop, new unknown-command key, repeated restore or extra subscription. Tests cover active/unknown-start/unknown-stop tab round trips, one-time restoration and logout → another account without the old session/event stream.

Home places compact charging credit above search and offers connector code, suggestions, reservation and schematic. `/reserve` without a connector reads an existing owned hold or shows a choose-station empty state; it does not create a hold. Reservation remains Should with explicit fee/cutoff confirmation. Station name/address/operator/tariff/disclosure share one card.

Auth/header use the original master lockup or ribbon/wordmark; start, empty/pending charging and station/connector avatars use the original secondary icon. Runtime `BlendMode.screen` filters against an explicit solid rich-black/graphite surface, without a white tint or image-byte changes. All **four** SHA-256 hashes match the original source assets. Pixel tests verify both surfaces and retained gold/teal artwork. Already researched sources, tradeoffs and provenance: [architecture research](docs/architecture.md), [design system](docs/design-system.md), [brand provenance](assets/brand/README.md). No dependencies added.

**Actual final checks:** format **75 Dart files / 0 changes**; analyzer **no issues (2.7s)**; full local suite **58/58 passed (11s)**; capture **1 test passed (6s)**, producing **38 PNGs** (previous 36 plus empty charging and empty reservation) and **five regenerated contact sheets** at 390×844 / 2× pixels; **web build passed (45.7s), Wasm dry run succeeded**. All processes exited 0. Git whitespace check passed. These are render/unit/widget/build checks, not device/API/payment or measured NFR acceptance.

Review paths: [Home](build/previews/discovery-vi.png), [station detail](build/previews/station-detail-vi.png), [empty Charging](build/previews/session-empty-vi.png), [active Charging](build/previews/session-active-vi.png), [empty reservation](build/previews/reservation-empty-vi.png), [login](build/previews/login-vi.png). Full sheets: [1](build/previews/review-1.jpg), [2](build/previews/review-2.jpg), [3](build/previews/review-3.jpg), [4](build/previews/review-4.jpg), [5](build/previews/review-5.jpg); [38-image manifest](build/previews/manifest.json). Worker reviewed Home, station detail, login, active charging, both empty states and sheets 1/3; primary confirmed Home layout/logo.

Files in this slice: `lib/app/router.dart`, `lib/core/l10n/app_copy.dart`, `lib/core/widgets/brand_mark.dart`, `lib/core/widgets/flow_page.dart`; station discovery/detail/actions and charging presentation; unchanged-byte secondary asset; `test/three_tab_navigation_test.dart`, `test/brand_surface_test.dart`; capture tooling and mobile-only reference/provenance docs. Interrupted implementation preserved, final evidence completed. No domain/business-policy/backend changes, commit or push.

Git preflight on 30/10 fetched origin successfully: HEAD/origin/main `50a2010dfb217c2f3f6b40e2879a1661dff48f85`, 0/0 divergence, no unmerged files; local main remains `91d8ec0`. Existing WIP/user diagrams preserved. Data remain mock/in-memory. Real API/auth persistence/realtime/payment/camera/GPS, legal invoices, device tests and full English localization are pending. Home scroll/map toggle may reset between tabs; scoped query/filter/session state remains. Process restart persistence is not claimed.

## Earlier UI review fix — 30/10, verification superseded above

Preserved all WIP, 15 source views, mock adapters, WF01/PKG-3 boundaries and existing business guards. Only mobile presentation/shared UI, original brand crops, capture tooling and mobile documentation changed in this visual task. The old standalone app at `E:/Project/PowerMe/apps/mobile` was read as a visual reference (discovery/cards, charging and brand component); its obsolete payment/demo policies were not copied. This continuation completed the compact Home/profile refinements after the previous worker stopped.

The five-point review is reflected in hero surfaces versus quieter cards, a large SOC/progress header and adaptive metric grid, horizontal key-value rows, status pills, four uniform Home actions, profile menu/edit placement, map halos/interactive rows and left-aligned history actions. Home at 390×844 now shows the entire first station card. Credit amount stays left and top-up right at normal width; narrow/large-text layouts stack without shrinking tap targets. Reservations/history/points remain reachable from Account.

BrandMark uses the actual ribbon and wordmark raster crops on black backing, with original aspect ratios. All three brand asset hashes match the source copies; see [brand provenance](assets/brand/README.md). No logo redraw, new dependencies, domain/backend changes, commit or push. Launcher/splash remain platform scaffold; font is system/Roboto fallback.

**Actual checks on 30/10:** format **73 Dart files / 0 changes**; analyzer **no issues** (23.4s); full local suite **51/51 passed** (7s), including 320px/200% text layouts; capture **1 test passed** (4s), **36 PNGs** at 390×844 rendered at 2×, plus **5 regenerated contact sheets**; web build **passed in 36.5s**, Wasm dry run succeeded. Capture now waits for all three logo assets before taking the first onboarding frame. All processes exited 0; Git whitespace check passed. These are render/unit/widget/build checks, not device/API/payment integration or a measured accessibility/NFR certification.

Latest images: [Home](build/previews/discovery-vi.png), [Account](build/previews/account-vi.png), [Active session](build/previews/session-active-vi.png), [map](build/previews/home-map-vi.png). Current full-view sheets: [1](build/previews/review-1.jpg), [2](build/previews/review-2.jpg), [3](build/previews/review-3.jpg), [4](build/previews/review-4.jpg), [5](build/previews/review-5.jpg); inventory in [manifest](build/previews/manifest.json). All five sheets visually reviewed; the previously missing ribbon in the first onboarding capture is now present. Preserved pre-review sheets are under `build/previews-before-ui-review`: compare [Home/Account before](build/previews-before-ui-review/review-1.jpg) → [after](build/previews/review-1.jpg), and [charging before](build/previews-before-ui-review/review-3.jpg) → [after](build/previews/review-3.jpg). The archived sheets are earlier render evidence, not the old standalone app's screenshots.

Git preflight fetched origin successfully; HEAD/origin/main both `50a2010dfb217c2f3f6b40e2879a1661dff48f85`, divergence 0/0. Existing untracked mobile and user diagram work preserved. Real API/auth persistence/payment/camera/GPS/realtime, legal invoice provider, device tests and full English localization remain pending. No technical demo/mock banners were added to product screens.

## Functional baseline — 29/10, visual evidence superseded above

All 15 source views now have local implementations and connected routes: login, three-step onboarding, discovery/list/schematic, station detail, start, active session, statement, checkout, charging credit/top-up, profile/vehicles, history/invoices, fault report, loyalty, reservation and suggestions. Supporting screens include vehicle/profile edit, invoice detail and QR/manual connector resolution. This is screen coverage with mock adapters, **not completed backend integration or production acceptance**. The historical group-1/baseline sections below are superseded by this section.

The app uses the original supplied logo and gold/teal/black/graphite palette. Default vehicles are Hyundai IONIQ 5 and Nissan Leaf. This historical fixture included an explicit VinFast override; the current arrival-target UI removes that control and retains the server compatibility policy. The list icon beside the station heading scrolls to the list. Fault reporting displays the station name and connector number.

Charging supports four modes, credit checks/caps, accepted-before-start, stable-key unknown recovery, stop/limit/cutoff, stale/orphaned/review/failed states and once-only settlement. Pending/active sessions do not announce reconciliation; closed sessions can show settlement pending before a statement is posted. Repository reads do not advance simulation time. Composition runs separate local charging/payment engines with an injectable clock; these engines are fixtures, not Unity/OCPP or a real server.

Charging credit, top-up, points and history share an in-memory ledger. Querying/closing checkout does not credit it; a separate fixture engine delivers verified and posted outcomes. Late/duplicate results, point reservation/expiry/release/compensation, negative balance recovery and independent invoice failure have local tests. Invoice text/copy is a local artifact, not a legal e-invoice. Account closure only records an eligible request; no real closure/refund is executed.

**Final checks after the checkout-back fix:** formatting 72 Dart files, zero changes; analyzer no issues (1.5s); **51 tests pass** (7s); preview capture **1 test passes / 35 PNGs** (4s) at 390×844, rendered at 2×; **web build passes (31.7s), Wasm dry run succeeds**. All check processes exit 0. Git diff whitespace check also passes. Widget tests include the low-credit→top-up→start→stop→statement/history/points journey, a second start after settlement, safe back navigation from checkout opened directly, and remaining screens at 320px with 100%/200% text. These are local unit/widget checks, not backend/device E2E or NFR measurements.

Preview inventory: [manifest](build/previews/manifest.json); five current contact sheets `build/previews/review-1.jpg` through `review-5.jpg`. The obsolete `start-vi.png`, `profile-vi.png`, `profile-en.png` were removed only from this app's generated previews. Current names include `start-session-vi.png`, `account-vi.png`, `account-en.png`, `home-list-vi.png`, `report-vi.png`, `session-pending-vi.png`, `session-active-vi.png`, `statement-vi.png`, `credit-vi.png`, `history-vi.png`, `loyalty-vi.png`. All five contact sheets were visually inspected; pending/active captures have no premature reconciliation label.

To regenerate contact sheets after capture, run `python tool/create_preview_montages.py` using an existing Python/Pillow environment. This optional review tool adds no Flutter dependency. Raw captures come from Flutter render tests, not a physical device/browser screenshot.

Limits: no real API/auth persistence, GPS/routing/map tiles, camera QR scan, hosted VNPay/IPN, legal invoice provider, Socket.IO, physical charger or Unity integration. The map is a relative-position schematic; navigation copies the address. Suggestions use fixture vehicle/distance/power/tariff estimates, not a validated ranking service or 50-station research result. Reservation cutoffs/fees, credit thresholds and provider/tax policy remain fixture assumptions pending confirmation. Only discovery/account portions support custom English copy; newer flows are Vietnamese, with no complete framework localization. Font remains system/Roboto fallback. Android/iOS builds, hardware permissions, browser runtime, gateway sandbox, staging and latency/security NFRs have not been verified. No dependencies added, commit, push or deployment.

Git preflight: fetched origin; HEAD and origin/main both `50a2010dfb217c2f3f6b40e2879a1661dff48f85`, divergence 0/0, no unmerged files. Existing untracked mobile work and user diagrams were preserved.

Files touched in this final continuation (earlier Pascal feature work preserved):

- `lib/features/charging/presentation/charging_screens.dart`: show settlement only after close/reconciled/review; ongoing/failed statement copy.
- `lib/features/support/application/support_controller.dart`, `lib/features/support/presentation/report_screen.dart`: scoped human-readable station/connector label.
- `lib/features/stations/presentation/discovery_screen.dart`: jump directly to station list.
- `lib/features/payments/presentation/payment_screens.dart`: checkout-back fallback to credit when no navigation stack exists.
- `test/full_app_widget_test.dart`: assertions for lifecycle copy, report label, list reachability and direct checkout back navigation.
- `tool/capture_preview_test.dart`: current captures/manifest and explicit station-list capture; `tool/create_preview_montages.py`: reproducible contact sheets using existing Pillow.
- `docs/screens.md`, `docs/architecture.md`, `README.md`: current coverage, implemented local contracts, exact evidence and pending integration.
- Formatter-only changes in `lib/features/stations/data/mock_station_actions_repository.dart` and `lib/features/stations/presentation/station_actions_screens.dart`.
- Generated output: `build/web`, 35 current PNG captures, manifest and five contact sheets under `build/previews`; only three explicitly obsolete generated PNGs removed.

## Historical group 1 bounded slice

**Current update — group 1, 29/10:** `/login`, three-step `/register` (consent → account → vehicle), profile name edit, owned vehicle add/edit/remove/select, logout confirmation and guarded navigation are implemented locally. Default fixture: Minh Nguyễn / Hyundai IONIQ 5; second account: An Trần / Nissan Leaf. The 28/10 baseline paragraphs below are historical; their “no auth/vehicle CRUD” limitation is superseded by this update.

All authentication and data remain **mock**, selected in composition. Use `minh@powerme.local` or `an@powerme.local`, password `PowerMe123!`, or register a local account. These synthetic credentials have no external service access. Accounts/passwords/consent/vehicles are in memory only; restart resets data and returns to login. This is not secure production authentication/storage. No network auth, payment, OCPP, or backend integration.

Restore is an asynchronous route gate; the local adapter restores no session. Every login has a new generation. Logout revokes adapter access immediately and clears private provider state; late responses cannot restore the old account. Only a format-checked station path continues after login through a fresh lookup; private vehicle routes and URL query strings are not replayed. Vehicle writes use expected revisions and reject wrong ownership/concurrent duplicates. Registration records consent version `powerme-consent-local-v1` and UTC time atomically. Consent copy, eight-character local password rule, real persistence/authorization and closure/refund remain integration/policy work. Non-VinFast exclusion remains enabled; override is next group.

### Historical 28/10 baseline

Discovery `/`: compact brand, current vehicle, local accent-insensitive name/address search, all/available/120kW filters, empty/reset and loading/error/retry. Each compatible connector produces a `StationOption`; controller groups stations and counts only observed available compatible connectors. Mixed busy-first/free-second remains discoverable. Station detail `/station/:id` displays independent connector type/power/status/update/quality and compatibility; unknown IDs recover to discovery. Account `/profile` shows Minh Nguyễn, vehicle and Vietnamese/English selection. Only discovery/account bottom destinations are present.

**All data is mock, selected in composition with one shared local store. No auth/login, backend, payment, OCPP, map/location, realtime, vehicle CRUD, tariff, reservation or suggestion integration.** The profile fixture is not a login. Fixed local AuthScope supports testable response guards, not server ownership/security. Suggest remains explicitly unsupported; no suggestion control is shown. Non-VinFast default hiding is implemented; user override remains pending. Nullable estimates remain null. Fixture timestamps are fixed UTC, shown in ICT; quality is fixture metadata, not calculated live freshness. No fixture NFR claims.

Language changes custom app copy only, persists during this process, resets on restart. `MaterialApp.locale`/delegates and framework localization are not configured. Montserrat is not bundled; system/Roboto fallback is used without adding font dependencies. Exact supplied black-backed wordmark and palette retained. Visible demo/technical banners are intentionally absent per latest user instruction.

## Run and check (nested app only)

Existing SDK: Flutter 3.44.2 / Dart 3.12.2 at `E:/MobileDev/Flutter`. Approved direct dependencies: flutter_riverpod 3.4.3, go_router 16.3.0; versions locked. No dependency added for redesign.

```powershell
Set-Location E:/Project/PowerMe/powerme/apps/mobile
$env:TMP = 'E:/Project/PowerMe/.review'
$env:TEMP = $env:TMP
$env:PUB_CACHE = 'E:/MobileDev/PubCache'
& E:/MobileDev/Flutter/bin/dart.bat format --output=none --set-exit-if-changed lib test tool
& E:/MobileDev/Flutter/bin/flutter.bat analyze --no-pub
& E:/MobileDev/Flutter/bin/flutter.bat test --no-pub
& E:/MobileDev/Flutter/bin/flutter.bat build web --no-pub
& E:/MobileDev/Flutter/bin/flutter.bat test --no-pub tool/capture_preview_test.dart --dart-define=POWERME_PREVIEW_FONTS=E:/MobileDev/Flutter/bin/cache/artifacts/material_fonts
```

Preview capture loads existing Roboto regular/medium/bold and MaterialIcons and awaits wordmark decode. Outputs: `build/previews/discovery-vi.png`, `station-detail-vi.png`, `account-vi.png`, `account-en.png`. These are Flutter render captures, not browser/device screenshots. Build output: `build/web`.

## Verification

**29/10 group 1:** formatter processed 38 Dart files; analyzer **no issues**; full suite **18 tests passed** (7 new auth/profile logic tests, 4 new auth/profile widget tests, 7 existing regression tests). Preview capture **1 test passed**, producing nine images. **Web build passed (36.3s), Wasm dry run succeeded.** Tests cover enabled auth/profile actions, validation, registration/login round trip, account switching, same-account new generation, restore/logout/dispose races, revision/ownership rejection, compatibility refresh, empty-vehicle recovery and 320px/200% forms. Device/browser runtime, backend/gateway and NFR integration remain untested.

Additional captures in `build/previews`: `login-vi.png`, `onboarding-consent-vi.png`, `onboarding-account-vi.png`, `onboarding-vehicle-vi.png`, `vehicle-edit-vi.png`. Reviewed these and `account-vi.png`: no clipping, original logo/palette retained. Coordinator independently reviewed login and onboarding vehicle captures. The four baseline capture filenames remain available.

Checks used the existing SDK/cache with process-local TMP/TEMP under `E:/Project/PowerMe/.review`, `PUB_CACHE=E:/MobileDev/PubCache`, `FLUTTER_SUPPRESS_ANALYTICS=true`. Restricted SDK wrappers could not complete normally; approved SDK-cache access was used, without installing/upgrading dependencies or changing global settings. [Group 1 research/trace](docs/auth-profile-slice.md).

28/10: analysis clean; 7 tests pass (repository compatibility/vehicle rejection, mixed connector availability/stale, late query/same-principal new-generation/current-vehicle/clear/dispose guards, injected profile/store, navigation/search/filter/detail/missing-ID/language, no technical labels, 320px at 200% Vietnamese/English); preview capture passes; web build passes. Final rerun after fixture/navigation-color correction: formatter 26 files, analysis no issues, 7 tests passed, capture passed, web build succeeded (33.5s). Coordinator reviewed discovery preview: legible, brand-preserved, no visual blocker. Android/iOS/device/browser runtime, backend/auth/payment/network and NFR integration not tested. No commit/push/deploy.

Research, pinned URLs, licenses and adaptations: [research record](docs/mb-01-foundation.md), [third-party notices](THIRD_PARTY_NOTICES.md). User diagrams/scaffold/empty folders preserved.

## 30/10 — Vietmap map và định vị

Phần Vietmap dưới đây là ghi nhận lịch sử. Widget test và công cụ chụp ảnh dùng cấu hình riêng trong `test/support`. [Thiết lập và nghiên cứu Vietmap của slice trước](docs/vietmap-setup.md).

79/79 tests pass; analyzer sạch. Chưa có key để xác minh live style/tiles; chưa kiểm GPS/permission trên thiết bị. Android debug APK build thành công (147.1 s), file build/app/outputs/flutter-apk/app-debug.apk. Có warning KGP của Vietmap trên Flutter mới; chưa disable check hoặc đổi SDK. Preview missing-key riêng đã pass; live tiles/GPS vẫn cần key và thiết bị. Không commit/push.

## Hai trụ giả lập Đông Hòa — hoàn tất local 30/10

Đã lưu hai trụ PowerMe Đông Hòa 01/02, CCS2 120/60 kW, quanh Nhà Văn hóa Sinh viên ĐHQG TP.HCM. Camera mặc định 10.87534, 106.80003, zoom 16. Tọa độ/nguồn và giới hạn tại docs/vietmap-setup.md. Run lại app để tải fixture; tìm “Đông Hòa” hoặc chạm marker → xem thẻ, chi tiết hoặc mở màn start. Hai trụ là dữ liệu giả lập, chưa có route địa lý.

Actual verification: targeted suite 9/9 pass; full suite 82/82 pass (12s), analyzer no issues (2.8s). Đã sửa assertion connectorId bị escape nhầm trong test lượt trước. Formatter kiểm tra cuối ghi bên dưới. Fetch thành công, HEAD...origin/main 0/0, WIP giữ nguyên. Không đọc key local, không đổi dependency/native/backend, không build APK lại, không commit/push. Native marker rendering/taps, style reload, live tiles/GPS cần xác minh trên thiết bị với key; callback test không thay thế native integration.


## 30/10 — middle tab: Scan QR

Navigation is Discover / Scan QR / Account. Scan QR uses the real mobile_scanner 7.4.2 camera plugin (approved dependency); Android CAMERA and iOS camera usage description are configured. Camera is mounted only on the visible foreground `/scan` route and released when navigating away/backgrounding/disposal, including pending permission/start. Error/retry UI and manual charger-code entry remain available. Scans resolve through the existing StationActionsRepository before opening StartScreen confirmation; no automatic start, URL navigation, new key or extra session subscription. Camera error/denied state hides the scan frame so it cannot cross the instruction text. Current/pending/unknown commands retain a session shortcut and block another connection. Charging remains local/mock; camera integration does not connect the app to a real CSMS.

Verification: fresh origin fetch succeeded with network permission; HEAD...origin/main = 0/0, user WIP preserved. Analyzer clean; full suite **85/85 pass** (including duplicate scan, canonical/manual lookup and foreign-URL rejection, camera denied, foreground/background/tab lifecycle, active/unknown preservation and one session subscription). Capture test **1/1 pass**, new `build/previews/qr-connect-vi.png` shows denied-camera/manual fallback at 390×844; camera pixels are a test platform fake, not a live-device capture. Android debug APK built successfully. Existing Vietmap Kotlin Gradle Plugin warning remains. Native camera/QR decoding, Android device permissions, iOS build/device, backend and real charger remain unverified. No commit/push. Research and license notes: docs/architecture.md, THIRD_PARTY_NOTICES.md.

To try: Stop and Run Android again after plugin installation; open Scan QR and allow Camera. Supported QR content: `powerme:connector:station-powerme-center/1` (or enter `station-powerme-center/1`). Review charging mode/limit on the next screen before confirming.

Final visual correction: denied/error camera hides the teal scan-frame overlay. Regenerated and inspected qr-connect-vi.png; analyzer clean, 8/8 navigation/QR tests and 1/1 capture test passed after this presentation-only correction. Full 85/85 suite was run immediately before the overlay correction.

## T96 follow-up — external Maps destination, 26/11/2026

Android `MainActivity.openStationMap` now sends a Maps Directions HTTPS URL with
`api=1`, the validated station `destination` and `travelmode=driving`; installed
Google Maps is preferred, then the same unpackaged browsable URL on ActivityNotFound.
Finite/range/null checks and locale-independent coordinates remain; no origin,
`dir_action=navigate`, SDK/key/dependency or VNPay change. The earlier “native
configuration unchanged” statement describes the preceding origin slice only.

Already-run evidence: targeted external-map widget regression 1/1; fresh Android
debug APK build passed (33.4s); actual rebuilt Pixel_6 button → Maps activity carried
`destination=10.866%2C106.801`, and Directions displayed the station destination.
A reused Maps task initially exposed its old geo base intent; that failed artifact
was relabelled. One fresh task then passed the native intent assertion. User confirmed
it works. No automatic navigation or charging/payment; absent-Maps/browser fallback
and real GPS navigation were not exercised. Existing 62-test/analyzer/capture evidence
above remains the preceding slice's proof; no full-suite/staging claim or repeat run.
Official protocol: [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)
and [Android Maps intents](https://developer.android.com/guide/components/google-maps-intents).
No external code copied. Sanitized native evidence remains outside Git under
`E:/Project/PowerMe/.review/t96-external-destination-20261126`.

## GPS replay NVHSV → Metro — tool riêng, 28/11/2026

Node 24 tool riêng cho **Android emulator**, không spoof điện thoại thật; không build/install/deploy, đổi SDK/TTS/phone clock/API config, QR hoặc lệnh sạc. Điểm công khai từ `apps/csms/demo/seed-app.sql`: NVHSV `10.8752,106.8009` → Metro Làng Đại học `10.866,106.801`. Live chỉ lấy road geometry polyline6/maneuvers Vietmap trong RAM, không nối thẳng giả hoặc lưu raw route/key/URL/payload.

Chạy từ **repo root**, với Node 24 trên PATH:

```sh
node apps/mobile/tool/replay-nvhsv-metro.mjs --dry-run
node --test apps/mobile/tool/gps-replay.test.mjs
node --env-file=infra/.env apps/mobile/tool/replay-nvhsv-metro.mjs --speed 2
# Khi cần chọn rõ emulator:
node --env-file=infra/.env apps/mobile/tool/replay-nvhsv-metro.mjs --speed 2 --device emulator-5554
```

Dry-run là **tool test** với fixture synthetic inline, không phải app runtime; không cần credentials, ADB, runtime discovery, compiled adapter hoặc quota. Live cần `VIETMAP_SEARCH_API_KEY` trong env tiến trình và current `apps/csms/dist/driver/vietmap-navigation.js`/existing dependencies (`jose`, TypeScript cho so emitted bytes trong RAM). Thiếu/stale/import lỗi thì báo prerequisite, không tự build CSMS/cài dependencies.

ADB discovery dùng `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `apps/mobile/android/local.properties`, rồi PATH. Phải có đúng một emulator online hoặc `--device` chọn rõ emulator online; physical/offline/ambiguous bị chặn trước provider call. Sau đó **bắt buộc authenticated loopback gRPC preflight `getGps`** trước fetch: tìm `avd/running/pid_*.ini` trong process temp/XDG runtime/Windows local temp, chọn đúng `port.serial` của emulator đã qua ADB; reject missing/ambiguous/invalid discovery. Chỉ dùng `127.0.0.1`, port có giới hạn; `grpc.token` chỉ ở RAM/header riêng, không log hoặc copy vào repo. Chỉ hai fixed RPC paths `EmulatorController/getGps` và `setGps`, không JWT/new package/service. Frame không nén, payload ≤1024 bytes, command timeout 4 giây, không concurrent writes; đóng HTTP/2 session trong cleanup. Auth/network/framing lỗi không silent fallback về bearing 0°.

**Unit/version constraint:** tool giới hạn emulator **35.6.11.x** trước paid fetch, theo khảo sát WIP trên 35.6.11.0 / build 13610412. Proto comment ghi speed m/s nhưng server version này forward nguyên `request.speed` vào `gpsSendLoc`, nơi nhận **knots**. Tool gửi knots theo source server đã ghim; lượt chuẩn bị PR chỉ kiểm wire bằng fixture. `setGps` cập nhật host state để passive updater tiếp tục phát đúng position/speed/bearing, không raw NMEA/GnssRpcV1 injection dễ lệch host state. Passive updates phải đang bật; tool kiểm qua `getGps`, giữ nguyên setting, không tắt global flag hoặc thay emulator config. Schema gửi `passiveUpdate=true`; source server version này không đổi flag từ field đó.

Mỗi invocation live có **tối đa một helper Vietmap request**, fixed route/no retry, dùng adapter có timeout/size/schema/host/redirect validation hiện có. Initial Navigation/reroute requests **của app** là quota riêng, không được giới hạn bởi helper. Normal API vẫn **chưa deploy Navigation**; GPS injection không làm endpoint mới xuất hiện hoặc repoint APK. Backend Navigation cần được triển khai/cấu hình riêng trước khi kiểm app guidance; tool không mở CSMS/harness.

Sau fetch, tool giữ road origin bằng zero-speed fixes. Bắt đầu Navigation trong app rồi nhấn **Enter** ở terminal; Enter tiếp theo pause/resume, vẫn phát vị trí đứng yên fresh. Ctrl+C/EOF hủy, gửi stop zero-speed cuối chỉ khi đã thử ghi GPS, rồi đóng session. Hủy trước/trong preflight hoặc provider response không đặt emulator về origin. Đang chờ write thì hủy chờ command hiện tại và stop write, tối đa khoảng 8,5 giây; endpoint giữ zero-speed khoảng 3 giây, không auto QR/charge.

`--speed` 1–5, mặc định 2. Baseline distance/duration từng step, fallback bounded khi timing bằng 0; baseline 1–13,89 m/s, playback tối đa 22,22 m/s. Nội suy trên polyline mỗi 500 ms, **1x trong 80 m trước maneuver/arrival** kể cả requested speed cao hơn; không catch-up jump sau pause/ADB/gRPC chậm. `--speed 1` dùng baseline không tăng tốc để nghe hướng dẫn, không hứa perfect voice sync. SDK giữ local Android TextToSpeech/rate và queue hiện có; audible VI engine/volume vẫn cần người dùng nghe nghiệm thu. RMC nội bộ vẫn có UTC thực/knots/bearing/checksum, được chuyển thành fixed GpsState protobuf trong RAM; live transport không gửi RMC qua console hoặc đổi phone clock.

### Nguồn và lựa chọn

| Nguồn đã đọc / pin | Fit, tradeoff và phần áp dụng |
| --- | --- |
| [Android console](https://developer.android.com/studio/run/emulator-console#geo), installed `help geo fix`/`help geo nmea`; [AOSP protocol sample f284d49](https://android.googlesource.com/platform/frameworks/base/+/f284d49/docs/html/guide/topics/location/strategies.jd) | ADB portable, không dependency mới. Raw RMC ACK nhưng không cập nhật active receiver; geo fix position/knots hoạt động nhưng hardcode heading 0°, không đủ cho navigation arrow. Không dùng làm live fallback. Protocol only, không copy C/GPL source. |
| [Google gateway handle_gps](https://github.com/google/android-emulator-container-scripts/blob/0aa7b0dc0556a8fa1827bf5c8a2f2a04e5301fb6/gateway/src/videobridge_gateway/gateway_server.py) và [test_handle_gps_success](https://github.com/google/android-emulator-container-scripts/blob/0aa7b0dc0556a8fa1827bf5c8a2f2a04e5301fb6/gateway/tests/test_gateway_server.py), SHA `0aa7b0dc0556a8fa1827bf5c8a2f2a04e5301fb6`, Apache-2.0 | Actual code/test chỉ set physical POSITION `[lon,lat,alt]`, không speed/heading. Docker/gateway/gRPC library thêm dependencies/service/auth surface, quá mức; không cài/chạy/copy. Chọn Node built-in HTTP/2 + fixed schema hẹp. |
| [QEMU source/proto pin](https://android.googlesource.com/platform/external/qemu/+/ae9d18d2b6261179fbd57fffec720a04f7bfb053/), [EmulatorService.cpp](https://android.googlesource.com/platform/external/qemu/+/ae9d18d2b6261179fbd57fffec720a04f7bfb053/android/android-grpc/services/emulator-controller/server/src/android/emulation/control/EmulatorService.cpp), [gps.cpp](https://android.googlesource.com/platform/external/qemu/+/ae9d18d2b6261179fbd57fffec720a04f7bfb053/android/emu/gps/src/android/gps.cpp) | Source SHA `ae9d18d2b6261179fbd57fffec720a04f7bfb053`: GpsState fields passiveUpdate=1, latitude=2, longitude=3, speed=4, bearing=5, altitude=6, satellites=7; setGps/getGps host semantics và unit quirk. Dùng protocol schema/semantics, không copy C++; version guard giữ giới hạn tương thích; không suy unit từ comment speed m/s. |
| [AIDL FixLocationParser.cpp](https://android.googlesource.com/platform/hardware/interfaces/+/1a56e38edc2f2f6189ef405ee1edce554e15cbc0/gnss/common/utils/default/FixLocationParser.cpp), SHA `1a56e38edc2f2f6189ef405ee1edce554e15cbc0`; [Goldfish parser](https://android.googlesource.com/device/generic/goldfish/+/33a10687b382110682cf65c0cdb375df954e5227/gnss/gnss_hw_listener.cpp), Apache-2.0 | Đối chiếu structured GNSS versus legacy NMEA/whole-second UTC/variation. Chỉ protocol reference, không copy C++ hoặc thêm raw GnssRpcV1 fallback. |
| Installed Vietmap 4.2.1-pre.8 `lib/embedded/controller.dart:417`, BSD-3-Clause | Dart setSpeedMultiplier không có Android handler tương ứng; không dựa vào API đó, không đổi simulateRoute=false, TTS, SDK cache/vendor/app code. |

### Kiểm chứng chuẩn bị PR — 28/11/2026

Node **24.22.1**: **30/30 fixture tests PASS**; dry-run PASS, không API/credentials/ADB.
Repository Prettier kiểm cả ba file .mjs; không đổi dependencies hoặc SDK pin.
Tests bao phủ geometry/projection/knots/bearing/UTC, pacing trước turn, pause/cancel/arrival,
serialized writes/no catch-up, discovery serial/version/port/ambiguity, gRPC auth/framing/size,
timeout/concurrency/cleanup và preflight bắt buộc trước provider fetch.

Không gọi paid provider, inject GPS, mở native receiver hoặc kiểm nghe voice trong lượt này.
Fixture không chứng minh full native journey/arrival, audible TTS hay staging account E2E.
Live command ở trên cần quyền gọi provider và điều khiển emulator được cấp riêng.

Station suggestions: [ADR-0025](../../docs/adr/0025-arrival-soc-optional-energy.md) replaces default target80 with optional target SoC and actual-road arrival reserve. Local fixture evidence does not establish device/staging accuracy.

Client/server compatibility requires the matching target-SoC contract. Do not invent a default target or silently discard user intent. Active-session time-left bulk80 remains independent. Local disposable PostgreSQL evidence is not device/staging acceptance; runtime rebuild/install/restart remains with primary after review.

## PR299 review verification — 30/11/2026

Rebased only the mobile consumer commit onto updated PR298 after main #291. Kept compact DiscoveryOriginSelector, removed the superseded VinFast override class/control and stale architecture instructions, preserved both sides of documentation conflicts, and renamed the target adapter variable to targetSoc.

Using E:/MobileDev/Flutter and PUB_CACHE E:/MobileDev/PubCache after all code conflicts: flutter analyze --no-pub passed (no issues); dart format --output=none --set-exit-if-changed lib test tool passed (259 files, zero changes); full flutter test --no-pub --concurrency=1 passed 617/617 in 4m14s. Final follow-up edits are documentation only. No dependencies/SRS, native build, device/staging or real-provider checks. Independent Astra review reported no concrete code blockers; CI remains separate evidence.


### Partial Vietmap routes — local verification 30/11/2026

Driver API 0.26.1 adds optional route_coverage; old responses remain accepted. Successful
candidate routes survive individual provider failures/deadline/quota. Flutter shows partial
coverage with Retry routes; all-provider-failure differs from no candidates/unreachable.
Same-input refresh keeps the previous list with an updating label; edits discard it.

Local verification: 35/35 backend tests in road-discovery.spec.ts, provider-cache.spec.ts,
road-nearest.spec.ts and arrival-energy.spec.ts; TypeScript --noEmit passed. Flutter
36/36 cases across driver_discovery_api_test.dart, driver_discovery_widget_test.dart and
 discovery_origin_regression_test.dart; analyzer/format clean. OpenAPI parsed via installed
js-yaml. Coverage includes partial failure, deadline, out-of-order association, concurrency=2,
shared cancellation/cache reuse, 429, all-fail, no candidates, reach priority, unknown wait,
coverage parsing, retry retention and input/auth/vehicle/origin isolation.

Example structured log shape (illustrative, not a staging measurement):
`{"event":"station_routing","candidates":3,"succeeded":2,"unavailable":1,"attempted":3,"duration_ms":4001,"cancelled":false,"deadline_reached":true,"completed":[{"site_id":"1","duration_ms":100,"cached":false},{"site_id":"3","duration_ms":50,"cached":true}],"failures":[{"site_id":"2","reason":"timeout","duration_ms":4000}],"not_attempted_site_ids":[]}`

Deadline remains 4,000 ms; provider/cache budgets and shared-work lifetime are unchanged.
No native/staging verification, live Vietmap quota consumption or p95 measurement in this fix.
Requires a separately approved staging deployment to diagnose the original live timeout.
## T201 — đóng tài khoản, 30/11/2026

Isolated branch `wp3/t201-dong-tai-khoan`, fetched `origin/main` base `c7c96446fc5fdbba11b9f4d9f1c33b5651aeffab`. Production Account mở `/profile/close`; nối GET preview và POST `{waive_balance: bool}` theo API §6/OpenAPI 0.26.0. Refund mặc định, exact-amount waiver consent và final confirmation riêng; blockers fail closed, 409 cần refresh/consent mới. Không tự POST retry sau ambiguous outcome; chỉ retry một lần sau authentication `401 unauthorized` và refresh thành công. Success giữ actual receipt ngoài private route rồi clear auth; current API session chỉ lưu token trong memory, không có secure-storage persistence. Sources/signatures/tradeoffs: [architecture](docs/architecture.md#t201--đóng-tài-khoản-30112026); acceptance: [screens](docs/screens.md#t201--ui13-đóng-tài-khoản-30112026).

Local evidence trên final code: full mobile suite **659/659 passed (4m25s)**, gồm **42 test T201 mới (20 API + 22 widget/lifecycle)**; focused closure/auth/profile/garage **97/97 passed** trước thêm test 401-refresh→409 cuối (test đó đã pass trong full suite). Analyzer **No issues found**, format **266 files / 0 changed**, diff check sạch. **4/4 capture cases, 20 PNG** với SDK Roboto/Material fonts và brand assets: VI/EN 390px/100%, 320px/200%. Đã xem 5 frame đại diện preview/waiver consent/final dialog/receipt/top-bottom; không overflow ở frames đã xem, large-text cần cuộn. `account_closure_widget_test.dart` kiểm toàn bộ 8 tổ hợp VI/EN × 320/390 × 100/200 và final actions ≥48dp. Capture chỉ là fixture/offscreen, không chứng minh native Android/iOS, screen reader, staging hoặc tiền hoàn thực tế. Receipt mất khi rời về login hoặc app bị đóng; lost response chưa có API lấy lại receipt, chỉ unknown + CSKH.

Chạy tại `apps/mobile`, SDK `E:/MobileDev/Flutter`, `PUB_CACHE=E:/MobileDev/PubCache`, TMP/TEMP process-local `E:/Project/PowerMe/.review`; local config copy từ hai example, không dùng secret. Lệnh kiểm:

```sh
flutter test --no-pub --concurrency=1 --reporter expanded test/account_closure_api_test.dart test/account_closure_widget_test.dart test/driver_api_session_test.dart test/phase2_profile_api_test.dart test/phase2_profile_widget_test.dart test/auth_profile_test.dart test/driver_garage_navigation_test.dart
flutter test --no-pub --concurrency=1 --reporter expanded
flutter analyze --no-pub
dart format --output=none --set-exit-if-changed lib test tool
flutter test --no-pub --concurrency=1 --dart-define=POWERME_CLOSURE_CAPTURE=<output-directory> --dart-define=POWERME_PREVIEW_FONTS=<existing-sdk-material-fonts> tool/capture_account_closure_test.dart
```

Không live closure/refund, không backend/dependency changes, không commit/push; T205 worktree/runtime giữ nguyên. Logs/captures ở sibling `t201-focused.log`, `t201-full.log`, `t201-captures.log`, `t201-captures/` ngoài Git checkout.

## Approved UI review — 30/11/2026

Mobile presentation only: compact stop disclosure with vertical API-backed lifecycle/settlement details (no synthetic local command); neutral pending vehicle image keyed by URL, null/error illustration; catalog image credits accessible through an adjacent labelled dialog; compact default confirmation; 50/100/150/200k presets with selected semantics and custom input. Vehicle/charging headings use existing sans/offwhite, brand assets/reward gold retained. Suggestions origin separated by 16dp; root credit/history headers hidden while nested Back headers and root semantics remain. Account root uses semantic title without repeated visible label.

Trace: views 6–10/13 → FR-02/04/05/08, UC-CHG-02/04, NFR-US-01/02 → existing Profile/Charging/History/Payments/Stations presentation and shared FlowPage; contracts, repositories, financial guards unchanged. No dependencies, backend or live transactions. Focused fixture tests and render evidence are local verification, not staging/native/TalkBack acceptance. No eager catalog image downloads.

Local verification: **40 focused tests passed**: `ui_review_approved_test.dart` 9/9 (`ui-review-unit.log`), `driver_vehicle_widget_test.dart` 8/8 (`ui-review-vehicles.log`), and `driver_charge_modes_test.dart` 23/23 (`ui-review-modes.log`). Final bounded font-ready confirmation: `tool/capture_approved_ui_confirmation_test.dart` **2/2**, recorded in `ui-review-font-ready-confirmation.log`. Final analyzer/format/diff evidence is in `ui-review-final-checks.log`. Log paths are relative to `apps/mobile` in this checkout; logs are local evidence, not bundled app assets.

The final capture harness receives `POWERME_PREVIEW_FONTS` (SDK material_fonts directory) and `UI_CONFIRM_CAPTURE` (output directory), loads Roboto/Ahem and MaterialIcons explicitly, and exercises real widgets with fixture API responses. No font directory is required by normal tests. Final output root is the directory supplied through `UI_CONFIRM_CAPTURE`. Both `390-vi/` (100%) and `320-en-2x/` (200%) contain `catalog.png`, `catalog-plate-next.png`, `default-sheet.png`, `default-sheet-actions.png`, `money-presets.png`, `suggestion-gps-gap.png`, `account-root.png`, `credit-root.png`, and `history-root.png`. These paths are local evidence only; clone users generate their own output directory with the defines above.

Reviewer inspected the font-ready 390 VI catalog/default sheet, GPS gap and money presets, plus 320 EN/200% money presets: text/icons, spacing, presets and sheet were accepted. Other generated frames are available for review; generation alone is not visual acceptance. Earlier Ahem rectangles/missing-icon captures are invalid visual evidence. **Catalog thumbnails are blank in this font-ready fixture; these captures do not prove image pixels.** Photo functional tests separately cover pending/error/null/URL identity using fake HTTP; success checks frame delegation, not live Commons decoding/cache performance. No full device matrix, native TalkBack, iOS, staging or live transaction acceptance is claimed. No product dependencies or eager catalog image downloads were added.

## PR 329 CI finder repair - 01/12/2026

The four API suggestions/top-up consistency cases failed because reveal() required one MetricGrid while the polished result contains separate summary and expanded estimate grids. The test now asserts one grid within the estimate ExpansionTile and scrolls to that grid, preserving all content/layout assertions. No production or dependency changes. Reproduced all four failures; the full focused file passes 11/11 and analysis is clean. Full PR-only Flutter suite: 708/708 passed. Dart formatting and diff checks are clean.

## T238 — mobile booking and fullscreen map — 04/12/2026

Local implementation and bounded verification are ready for parent review;
real-backend mobile integration is **pending**, not end-to-end complete. No
commit, push, dependency change or staging mutation. Product/architecture trace
and actual Stitch IDs are in docs/screens.md and docs/architecture.md T238.

### Checks executed

- `flutter test --no-pub --concurrency=1 test/reservation_test.dart
  test/reservation_api_test.dart test/reservation_controller_test.dart
  test/reservation_widget_test.dart test/driver_discovery_api_test.dart
  test/driver_discovery_widget_test.dart test/driver_charge_modes_test.dart
  test/driver_charge_start_widget_test.dart`: **80 passed, exit 0** (62 seconds).
  Log: `.dart_tool/t238-verification.log`. Explicit process result
  `VERIFICATION_EXIT=0`; log-tail command success is not used as test evidence.
- After the final equivalent action-error/analyzer cleanup, controller regressions
  **7 passed, exit 0**, `.dart_tool/t238-final-controller.log`.
- Installed Dart analyzer over `lib` and all four new booking tests plus changed
  discovery widget tests: **No issues found, exit 0**.
  `.dart_tool/t238-analyze-final.log`. Scoped Dart formatting and mobile diff
  whitespace checks passed. No full-suite or CI claim.
- Android debug x86_64 APK: cached Gradle **9.1.0**, installed Java/Android SDK,
  `--offline --no-daemon :app:assembleDebug -Ptarget-platform=android-x64
  -Ptarget=lib/main.dart`: **BUILD SUCCESSFUL, exit 0**, first 2m38s,
  final incremental 58s. `.dart_tool/t238-android-build.log` and
  `.dart_tool/t238-android-final.log`. The checkout has no gradlew.bat, so the
  existing cached Gradle executable was used directly. Existing plugin/Gradle
  deprecation warnings remain; no package upgrades were made.

### UI capture evidence

Four VI/EN profiles at 390px/100% and 320px/200% passed. **36 PNG frames** in
`.dart_tool/t238-captures/`, rendered with installed SDK Roboto/MaterialIcons and
existing brand assets. The capture test exercises actual ApiApp private routes,
origin-picker consent, compatible-gun CTA, confirmation/fee terms, active
leading-zero PIN, cancel dialog/409 pending state, list/filter and timeline.
Logs: `.dart_tool/t238-capture-final.log` (4 passed). Selected VI390 and EN320
frames were opened and reviewed, including terms and separated active CTAs;
parent independently reviewed map/confirm/active frames. Map captures on Windows
show the unsupported/unconfigured map placeholder, **not Vietmap tiles/GPS proof**.
The actual Stitch map/cancellation image resources were inspected separately.

Existing Pixel_6 AVD booted, APK installed and launched successfully. Native
startup accessibility dump and screenshot:
`.dart_tool/t238-native-window.xml`, `.dart_tool/t238-native-login.png`.
The captured native login frame was opened and inspected. This proves Android
startup/brand/font rendering only; it does not prove booking, GPS, live tiles,
physical PIN/OCPP/charging, iOS, TalkBack or 200% native behavior. No login against
staging and no real financial/charging effects were attempted.

### Integration boundary

The backend worker's isolated harness `apps/csms/tmp/t238-be/check.mjs` owns an
embedded cluster at 127.0.0.1:55483 and `tmp/t238-be/pg`. Its existing WF01
listener setup exercises real DB/OCPP but uses dev-auth X-Driver-ID and an ETA
stub. There is no ready disposable cross-runtime server/JWT-login launcher for
DriverApiSession. A Dart adapter smoke would require constructing that launcher
and fixtures; it was not added under the final frozen scope. Therefore real
DriverApiSession + ApiReservationRepository HTTP/backend smoke remains pending.
No staging/current T229 database or other task's cluster was accessed.

The production booking routes compose ApiReservationRepository, never a runtime
mock. Legacy commented booking UI/controller and StationActionsRepository test
fixtures remain until the required real isolated mobile/backend smoke succeeds;
fixture success is not relabeled as that acceptance. No new Idempotency-Key,
window-update API, PIN-reissue API, local penalty/refund or SRS any-port RFID
fulfillment is claimed. Server receipt/financial states remain authoritative.

### Reproduction

Flutter/Dart: `E:/MobileDev/Flutter`, PUB_CACHE `E:/MobileDev/PubCache`, process
TEMP/TMP `E:/Project/PowerMe/.review`. The Windows Flutter batch wrapper stalled;
commands ran through installed `bin/cache/dart-sdk/bin/dart.exe
bin/cache/flutter_tools.snapshot` with FLUTTER_ROOT set. Public example config
files were copied only to ignored local config paths. Locked packages restored
with `pub get --offline --enforce-lockfile`; lockfile unchanged.

For captures use `test/reservation_widget_test.dart` and
`--dart-define=POWERME_T238_CAPTURE=<absolute-output-directory>` plus
`--dart-define=POWERME_PREVIEW_FONTS=E:/MobileDev/Flutter/bin/cache/artifacts/material_fonts`.


## T230 — owned history and statements — 04/12/2026

Views 4–9/vehicle detail → FR-02/03/04/05/07/08/17, UC-ACC-03, UC-CHG-01/02/03/04, UC-PAY-02, BR-P18/34/45, NFR-SEC-01/US-01/02 → existing PKG-3 Profile/Stations/Charging/History/Payments and CD-1/SD-1a/b.
Real statement details and measured sample chart extend the existing API path; exact debit stays authoritative. Owned history adds server month/site/vehicle filters with append and scoped detail entry points. Lists use ICT month headers and compact rows; details keep full timestamps. Credit type/month filters cover loaded rows only; server filtering remains pending. Suspended connectors, QR 1–8/A–H and separate AC metadata consume server truth. Obsolete VinFast-only policy removed; brand/model data retained; mock repositories and datasets are test-only.

Verification uses local fixtures and offscreen rendering; native and staging smoke tests remain pending. PR376 backend deployment remains unverified. Contracts, source research, approved Stitch/user screenshot adaptation, and limitations: [T230 architecture record](docs/architecture.md#t230--statements-owned-history-and-connector-compatibility--04122026).


### T230 verification — 04/12/2026

The complete ordinary mobile test suite passed **761/761** cases after
moving the ten mock/demo/dataset files into test support. The run used
`flutter test --no-pub --concurrency=1` without custom Dart defines, native
integration tests or live API access. The targeted cleanup confirmation passed
**96/96** cases. Earlier overlapping focused confirmations passed **66/66** and
**53/53** cases; these are not additional unique-case totals.

`dart analyze lib test integration_test` passed without issues. Full analysis
reported 21 existing issues in `tool/prototype/prototype_adapter.dart` (one
warning and 20 infos), with no new compile errors. Scoped formatting and
`git diff --check` passed.

Offscreen rendering produced 24 frames covering Vietnamese and English at
390px/100% and 320px/200%, including ledger receipts with a bottom inset. Visual
review accepted the month/year controls, row spacing, trailing amounts,
localized meter readings and receipt layout. Tariff structure is covered by
tests; visual review covered portions of the segments and totals, not the
complete expanded tariff section.

Run checks from `apps/mobile` with the existing resolved dependencies:

```sh
flutter test --no-pub --concurrency=1
dart analyze lib test integration_test
git diff --check
```

For optional font-backed render captures, set `POWERME_PREVIEW_FONTS` to the
Flutter SDK Material font directory and `T230_CAPTURE` to an external output
directory using `--dart-define`. Ordinary tests use the default test font and
do not require either define.

Manual `adjustment_reason=manual` maps to “Điều chỉnh từ CSKH” / “Customer support
adjustment” in the list and receipt. Unknown reasons remain generic. Real-adapter
VI/EN tests cover this distinction, negative-refund explanation and captured-owner
guards for stale callbacks and open receipts.

Driver credit server type/date filters, T235 PR376 deployment verification and
a real isolated backend smoke remain pending. Native/device, TalkBack and iOS
behavior have not been verified. Mock repositories and datasets are confined to test support and are not
production API fallbacks.

Legacy financial and discovery scenarios are test fixtures only.
Demo stores, mock repositories and station/route datasets are located
in `test/support/demo`, `test/support/repositories` and `test/support/fixtures`.
Production imports contain no dependency on these fixtures.


## Booking/history readability and discovery filters

Booking cancellation remains pending until server confirmation, with notices by
the PIN/action and matching list row. Fee terms precede confirmation; cancellation
detail honestly omits exact policy fees absent from its response. History and
statements use consistent debit labels/signs and preserve server amounts.

Discover defaults to Nearest, with native location permission separate from
PowerMe/Vietmap sharing consent. Search and filters use existing paginated APIs.
The filter page drafts mode/status changes; Back discards, Reset selects Nearest
and all statuses, and Apply commits only after required consent succeeds.

Local verification: **766/766 ordinary tests**, **78/78 affected-file regressions**
and **14/14 font-backed capture cases**; these overlap and are not summed.
`dart analyze lib test integration_test` is clean; 20 changed Dart files pass format
checks.
Captures cover 390px/100% and 320px/200% text. Native permission prompts, TalkBack,
iOS and staging integration remain unverified. No billing policy/API/controller
changes were made. [Screen trace](docs/screens.md#bookinghistory-readability-and-discovery-filters)
· [Architecture](docs/architecture.md#bookinghistory-readability-and-discovery-filters).

## Session and credit filter pages — 04/12/2026

Session history and credit transactions use a heading filter icon and a separate page with local drafts. Back discards; Reset changes the draft; Apply commits. Fixed session route scopes remain visible and locked. Credit filters project loaded rows only; pagination, receipts and the legacy settled-session projection retain their existing contracts.

Local checks: 35/35 focused tests passed (`history_filter_pages_test`, `credit_ledger_filter_test`, `t230_history_test`, `t230_ledger_owner_test`, `t230_render_test`). Thirteen new cases cover draft/reset/Back/Apply, exact session query bounds and fixed scopes, all six credit kinds, retained controllers/scroll, owner changes/stale callbacks, empty/error access, VI/EN 390px/100% and 320px/200%, keyboard insets and 48dp actions. SDK-font fixture captures include actual lists, filter pages and applied summaries. Final wrapping confirmation passed 13/13 new cases; scoped `flutter analyze --no-pub lib test integration_test` found no issues, format checked 280 files with zero changes, and git diff check passed. No full-suite rerun, native/emulator/staging/live API or financial effects are claimed; integration remains pending.

## T243 — battery input validation

The approved suggestion-form bug fix rejects invalid whole edits, preserves empty/decimal drafts and accepts dot/comma decimals, with current SoC 0..100 and optional target 0..80. Submit still independently requires current < target. Local targeted tests passed 18/18; analysis outcome and read-only numeric-field audit: [T243 evidence](docs/t243-input-audit.md). Native/device/staging and full-suite checks were not run.

## T250 — native session telemetry

Views 6/7, FR-05/08, UC-CHG-03/04, BR-P08/19/32/39/45, NFR-RES-02/SEC-01/US-01/02 → existing PKG-3 Charging/Shared UI, CD-1/SD-1a/b. Typed telemetry repository/decoder, conditional native transport and screen-owned controller add cursor recovery, lifecycle guards and collapsed charts; REST state/Stop/settlement remains authoritative. Valid REST SoC is retained when WS lacks it, without duplicate summaries. No new dependency. Local verification: 46/46 final confirmation plus 47/47 related regressions, analysis clean; device/staging pending. [Sources, tests and limits](docs/t250-session-telemetry.md). Prior WIP remains above.

## T254a — confirmed completion alerts

Views 6/7 and app shell → FR-05/08, UC-CHG-03/04, BR-P08/19/32/39/45, NFR-SEC-01/RES-02/US-01/02 → existing PKG-3 Charging and CD-1/SD-1a/b. Existing discovery/start/REST progress signals feed the account monitor; only tracked off-screen sessions poll. REST confirmsEnd remains authoritative. Native local notifications use contextual permission, account/session dedup and localized fallback. No new backend/push/fees/SoC work. Pin flutter_local_notifications21.0.0 with required native setup; no unrelated upgrades. Local63/63 tests, clean analysis and Android debug build; iOS/device/staging pending. [Evidence](docs/t254a-completion-notifications.md).

## T254 phase 1 — itemized idle fee and server total

Based on `origin/main` `9f47355c` (#444), Driver API §12b / OpenAPI 0.39.0.
Statements show energy debit separately from the idle fee and display `total_vnd`
exactly as returned by CSMS. No client sum, ledger write, point change or tariff
calculation. Legacy responses keep their previous display. Explicit null means
not charged; final zero remains zero; pending/invalid amounts remain unresolved.
Pending totals are labelled posted totals and may change. Refresh is available
from charging, owned-history and credit statement entry points; the charging
controller also refreshes pending on resume and retains the last read on error.
Minutes are decoded but not displayed (the API includes the grace period).

Local verification: 7 new `idle_fee_statement_test.dart` cases passed, plus 49
existing cases in `t230_statement_test.dart`, `statement_without_energy_chart_test.dart`,
`driver_charge_session_widget_test.dart` and `t146_owned_sessions_test.dart`.
New cases cover VI/EN at 390px/100% and 320px/200%, null/zero/positive/pending,
malformed/future fields, a server total deliberately different from a local sum,
refresh failure/resume, cancellation and late result rejection. Scoped Dart
analysis passed. Existing app parser/controller/Material patterns were extended;
no external code copied and no dependency added for phase 1. Device/staging/live
financial effects remain untested. Phase 2 FCM is recorded separately.

## T254 phase 2 — Android FCM and final local verification

The Android integration pins `firebase_messaging` 17.2.0 and uses its FID
registration callback with the protected Driver API. Four notice kinds use
owned-session reads, guarded foreground/cold/warm navigation and shared
local/push episode dedup. Profile controls and charging warnings retain the
business rule that fees still apply when alerts are disabled or undelivered.
Remote episode/notice aliases always reach native storage, even when memory
suppresses delivery; delivery requires both memory and native claims.
[Architecture, official source/license, behavior and limits](docs/t254-idle-fee-and-fcm.md).

Verification results:

- Earlier full regression: **954/954** passed (9m04s), before the final
  native-ledger test file was added. The final patch did not receive another
  full-suite run.
- Current patch: the five T254 test files below passed **40/40** (6s), including
  five native-ledger MethodChannel cases. Coverage includes local-first → same
  episode/alias → next episode, all memory/native claim combinations, and
  API/controller/widget/statement cases.
- `flutter analyze --no-pub`: no issues (14.4s).
- CI `dart format --output=none --set-exit-if-changed .`: 346 files, zero changes.
- Android `:app:assembleDebug`: no-config **passed** (38s), configured **passed**
  (13s), with invocation-only non-incremental/in-process Kotlin flags.
- No-config merged manifest: Firebase provider disabled. Configured debug:
  Firebase provider enabled, Crashlytics collection disabled, FID mode enabled,
  FCM auto-init disabled. Firebase JSON project/package and ignore status were
  checked; the configuration remains ignored. Mapping upload remains disabled.
- `git diff --check`: passed.

Current-patch targeted command from `apps/mobile`:

```sh
flutter test --no-pub test/native_session_notice_ledger_test.dart test/push_notifications_test.dart test/push_notifications_widget_test.dart test/push_device_api_test.dart test/idle_fee_statement_test.dart
```

For Android, configure `JAVA_HOME` to a compatible JDK/JBR and use writable
process-local `TMP`/`TEMP`. From `apps/mobile` in PowerShell:

```powershell
./android/gradlew.bat -p android '-Pkotlin.incremental=false' '-Pkotlin.compiler.execution.strategy=in-process' :app:assembleDebug
```

[`scripts/send-test-push.mjs`](../csms/scripts/send-test-push.mjs) in CSMS sends
`kind: test` with `session_id: 0`. It checks notification-tray transport only;
that payload does not exercise session routing.

Device permissions, process-restart persistence, background/terminated delivery,
real FID/backend integration, iOS and end-to-end charging/financial effects remain
unverified. No real authentication, CSMS or push flow was exercised.
