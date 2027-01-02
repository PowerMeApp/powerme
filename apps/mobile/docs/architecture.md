# Coding reference 2 — class, package và ranh giới WP3

## T250 — live idle progress and notices

`ChargeProgress` adds optional `IdleProgress` and `List<LiveChargeNotice>` retained
by `withStartContext`; `ApiChargeSessionRepository` decodes the additive Driver API
§12c fields through `idle_progress_json.dart`. Existing repository signatures stay.
`ChargeSessionController` anchors monotonic elapsed at receipt, rejects older idle
server timestamps and bounds closed-idle reads to two minutes without resume reset.
Waiting/grace/accruing retain the current five-second progress loop after Stop;
none/final/unknown add no exception. `LiveIdleNoticesController` uses existing
SessionNoticeLedger/Memory for episode/alias/#433 deduplication before completion
observation. The screen owns visibility/disposal and renders `LiveIdlePanel`;
widgets format server amounts/rates without tariff math. No PKG-3 dependency,
Stop/auth/statement signature, transport, native setup or business-rule changes.
Historical diagram fields are extended by §12c; local fixture evidence does not
establish backend/native integration. [Sources, tests and limits](t250-live-idle.md).

## Driver web staging — 05/12/2026

Packaging only: `tool/configure_web.mjs` supplies the existing `ApiConfig` and `VietmapConfig`
assets; Flutter builds with base href `/driver/`; an internal Caddy image serves files through
the staging TLS proxy. No Dart signature, provider, PKG-3 dependency or API payload changes.
Driver listener accepts exact configured HTTPS origins while retaining JWT and foreign-origin
rejection. No DB/backend runtime is started by the web image. Build/acceptance: mobile README.

## T237 — tương thích Driver API sau T220

`DriverVehicleModelResponse` đọc `is_vinfast` như dữ liệu tùy chọn. `ApiProfileRepository` chuyển giá trị sang `Vehicle` vốn đã có mặc định theo hãng. `ApiStationRepository` và `DriverApiSession` gửi query theo Driver API của review-53, không gửi `include_vinfast_only`. Các chữ ký domain, auth scope và điều kiện bắt đầu/dừng sạc giữ nguyên.

## Ordinary discovery card — 01/12/2026

Presentation-only removal of the busy-connector selection and connector/time-left subtree from `ApiDiscoveryScreen._StationResult`, plus unused imports. Existing station title/address, availability count and `InlineStationRoad` remain. No class/interface/signature, PKG-3 dependency, CD-1/SD-1a/b flow, controller, adapter or API change. Latest user override narrows the older compact-list time-left display rule; suggestion/detail/charging readouts retain their existing behavior. Verification trace: screens.md, Ordinary discovery card.

## Station detail estimate preference — 01/12/2026

Presentation-only exclusive branch in `ApiStationDetailScreen`: existing `ArrivalWaitEstimate.hasRange == true` selects `ArrivalWaitReadout`, otherwise the existing non-available/status-quality guarded `TimeLeftReadout`. Reuses current typed domain validation; unknown arrival is not valid. No shared-widget/domain/interface/API/dependency changes; PKG-3 and CD-1/SD-1a/b flows remain. Screen/test trace: screens.md, Station detail estimate preference. This supersedes the older detail display only; ordinary-card cleanup is recorded separately above.

## Figr approved UI polish — 01/12/2026

Presentation/shared-format changes plus loyalty UI pagination; no domain, API, adapter, repository, dependency, composition or other controller changes. PKG-3 dependencies and CD-1/SD-1a/b remain. Driver API §17 (`3b2de95`, #318) owns full delivered energy and capped actual debit; overshoot copy refers to energy/time/estimates.

`LoyaltyController.loadMoreHistory(): void` replaces page navigation. It advances after a successful page with `hasNext`, retains the 100000-page bound and reuses the existing GET. Rows append/deduplicate by ID in an immutable page with current server pagination metadata. Failure retains rows/requested page for retry; refresh, route exit, owner change and disposal preserve cancellation/scope/request-identity guards. No widget cache or financial calculation.

`localeNumber` preserves integer precision and explicit decimal precision. `ict` displays UTC→ICT timestamps as DD/MM/YYYY; `calendarDate` rearranges the validated date-only tariff string without timezone conversion. Raw points submission remains integer text. Closure SDK Clipboard feedback does not change receipt persistence/auth behavior. [Screen trace](screens.md#figr-approved-ui-polish--01122026) · [Verification](../README.md#figr-approved-ui-polish--01122026).


## T205 — charger and vehicle capability, 30/11/2026

Driver API §18a/18b and OpenAPI on freshly fetched main `3728b6a63bc8b351e8e99801ab8cd8cb22ac30d7` govern this additive extension. PKG-3 Stations/Charging retain presentation → application → pure Dart domain ← data. `core/domain/charging_capability.dart` adds ChargerModel, VehicleFit, EvInfo, EvFit and CapabilityLimiter; optional decoders in `core/api/charging_capability_json.dart` follow the existing estimate parser. Missing/null/wrong object becomes absent; malformed children become null independently. Numbers are finite/nonnegative/safe; schema integer voltage/current/SoC/minutes require integral values; SoC is 0..100, zero preserved, inverted voltage ranges discarded, future limiter neutral. No local compatibility/power calculation.

StationConnector and ResolvedConnector carry chargerModel/vehicleFit from station and QR responses. Report-issue reconstruction retains them. ChargeProgress carries evInfo/evFit, preserved by withStartContext. EvFit retains nullable estMinutesToFull for typed contract fidelity but presentation never uses it. Shared ConnectorCapabilityReadout renders the same model/range/current/effective-kW/limiter in station detail and QR confirmation; EvCapabilityReadout is used by both progress layouts. socNow remains separate from older socAtReport; no report fallback overrides current telemetry. Active online progress shows current SoC and server bulk target timing, zero means passed, missing target has no default. Voltage false warning is visible outside disclosure. Capability is explicitly approximate and distinguished from measured power; bulk milestone is not charging completion or availability. Existing time-left, billing, polling, start/stop guards, commands and routes retain authority. §18c confidence, backend, dependencies and local business calculations are excluded. CD-1/SD-1a/b retain their class/package/intent direction; historical mock/planned diagram footers do not override the current Driver API.

Research inspected official Flutter commit `c9a6c484230f8b5e408ec57be1ef71dee1e77020`: [ExpansionTile source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/expansion_tile.dart), [initial-state/tap tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/expansion_tile_test.dart), [BSD-3-Clause license](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/LICENSE). GitHub source/test URLs were fetched read-only and the actual implementation/tests inspected. Compared built-in disclosure (maintained Material semantics, minTileHeight and expansion lifecycle, existing SDK dependency) with custom disclosure (more layout control but manual semantics/state/targets). Selected built-in with 48dp minimum and wrapping text. Compared existing `core/api/charging_estimate_json.dart` and `test/time_left_test.dart` with generated serialization: manual optional-field parsing fits the current adapters and independent degradation without code generation or dependencies; it requires explicit bounds/schema tests. No external code copied, packages added, network calls introduced or license attribution obligations from copied code. Only the disclosure pattern was adapted.

Verification and remaining integration limits: README T205 section.

Local evidence: 14 new T205 tests, 104 focused regressions and full suite 631/631 passed; analyzer clean, format 265 files/0 changes, diff check clean. Eight bounded isolated readout frames inspected with SDK fonts; native/staging integration remains pending. Final review corrections (integral schema fields, typed estMinutesToFull retention without UI) included.

## T201 — đóng tài khoản, 30/11/2026

SRS UI13 / mobile View 10 → FR-02, UC-ACC-02, BR-P21/36/51, D-AF/D-AG, NFR-SEC-01/US-02 → PKG-3 Profile/Auth/Shared UI. CD-1, SD-1a/b mô tả charging, không định nghĩa closure; footer mock/planned của PKG-3 đã cũ. Contract hiện hành: Driver API §6/OpenAPI **0.26.0**, `apps/csms/src/driver/account-closure.http.ts` trên base `c7c96446fc5fdbba11b9f4d9f1c33b5651aeffab` (closure API merged #293); không dùng proposed `balance_option` hay `waive_confirmed`.

- Domain thuần Dart `ClosurePreview`, `ClosureResult`, `ClosureBlocker`, `ClosureRead<T>`; interface `AccountClosureRepository.preview(scope)/close(scope, waiveBalance:)`. `ApiAccountClosureRepository` kiểm integer VND/points, `closed == true`, reference và refund IDs; không tính tiền hoặc tự hoàn tiền. Unknown blocker vẫn chặn; negative balance chặn cả khi thiếu blocker tương ứng.
- `DriverApiSession.readClosurePreview` dùng protected GET/cancel. `closeAccount` gửi đúng `{waive_balance: bool}`; chỉ `401 unauthorized` cho phép shared refresh rồi gửi lại **một lần**. Đã đọc `driver.http.ts`/`driver-auth.ts`: authentication chạy trước closure handler. Lost response/transport/5xx/invalid JSON không refresh/replay; token đã revoke làm refresh thất bại và kết thúc auth, không suy thành closure thành công.
- `AccountClosureController` giữ state theo auth generation, tuần tự hóa GET/POST. `leave(scope)` hủy preview khi route dispose; provider/scope dispose hủy I/O, captured generation/scope bỏ late response/finally. Pending/unknown giữ qua route reentry. 409 dùng toàn bộ blockers mới và bỏ consent; cần deliberate GET thành công trước xác nhận mới, không tự POST lại.
- `ApiApp` ghép adapter; production `ProfileScreen(apiMode:true)` mở private `/profile/close`. Refund mặc định; waiver có checkbox hiểu đúng số tiền không được hoàn và `AlertDialog(scrollable:true)` xác nhận cuối. `PopScope` và Back callback chặn thoát khi POST, controller chặn duplicate. Legacy payments closure không nằm trên production route này; không rewrite luồng legacy khác.
- `ClosureOutcomeController` giữ receipt/unknown ngoài private route tại `/account-closure-outcome`. Thành công lưu actual response rồi gọi `AuthController.signOut()` hiện có: access/refresh/account bị xóa, session I/O bị hủy và provider auth-scoped reset. App hiện không có persistent/secure token store để await. Receipt không chứa JWT; xóa khi về login hoặc trước scope mới. Unknown notice còn khi GET recovery gặp token đã revoke. Contract không có recovery receipt sau lost response; hướng CSKH, không giả success.

Research: đọc source/tests Flutter chính chủ qua GitHub master và SDK checkout **c9a6c484230f8b5e408ec57be1ef71dee1e77020**: [dialog.dart](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/dialog.dart), [dialog_test.dart](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/dialog_test.dart), [BSD-3-Clause](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/LICENSE). Đã kiểm scrollable title/content, OverflowBar actions và scroll/action/text-scale tests. Built-in dialog phù hợp logout pattern hiện có, semantics/theme được Flutter duy trì; custom sheet cần thêm sizing/focus/actions thủ công. Chọn built-in dialog + CheckboxListTile: không dependency/security surface mới, không copy source hoặc chạy mã ngoài. Đã đọc `match.dart`/`delegate.dart` của go_router 16.3 đang ghim: `RouteMatchList.uri` loại imperative pushes nên test Back kiểm active leaf `matchedLocation` và widget còn hiện, không dùng URL-provider làm bằng chứng pop.

Verification và giới hạn: [README T201](../README.md#t201--đóng-tài-khoản-30112026).

## Lọc ledger đã tải — 29/11/2026

Payments/History PKG-3, View 9 → FR-07/08, UC-PAY-02, BR-P18/20, NFR-SEC-01: domain `CreditLedgerFilter {all,topUps,debits}` và `CreditLedgerRows.forFilter` giữ reference/thứ tự/ID; topUps chỉ kind topUp, debits chỉ amountVnd < 0, không tính tổng. `CreditLedgerFilterController` autoDispose watch captured authScope, reset All khi owner/generation đổi; ledger controller độc lập nên Back/resume/append/refresh giữ selection. Presentation render projection bằng ChoiceChip/Wrap, không predicate dataset trong widget; historyOnly vẫn sessionDebits, API chỉ page/page_size và native/config/deps không đổi.

Nguồn official Flutter commit `c9a6c484230f8b5e408ec57be1ef71dee1e77020`: [choice_chip.dart](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/choice_chip.dart), [tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/choice_chip_test.dart), [BSD-3-Clause](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/LICENSE): RawChip forwarding selected/onSelected/showCheckmark và tap/selected-icon assertions. Dùng built-in theo ChoiceChip hiện có của app: theme/semantics/platform maintenance, Wrap chịu large text, không dependency; fixed-width segmented/custom buttons cần thêm sizing/semantics thủ công. Không copy source, nâng package hoặc thêm API/security surface.

Active filter còn hasNext hiện phạm vi loaded; empty có next hướng Tải thêm, không báo global empty hoặc tự quét trang. `credit_ledger_filter_test.dart` kiểm mixed kinds/sign/zero, no-request toggle, manual append/retry, Back/resume/scroll, owner reset, history isolation và VI/EN ≥48dp/selected semantics; 11 mới + 69 regression pass, analyzer sạch, 4 capture/16 frame reviewed. Giới hạn evidence ở README; không suy NFR/native/staging từ fixture.

## Chi tiết nạp và hóa đơn PDF — 29/11/2026

Views 8/9/11 → FR-07/08/17, UC-PAY-01/02/03, BR-P04/13/14/18/21/22/35/44/51, NFR-SEC-01 → PKG-3 Payments/History, CD-1 và SD-1a/b. Extension dùng hợp đồng Driver API §14 bước 7/OpenAPI 0.20.0 từ main `73750a6012ff837caf84b38fe01d54836bb2cb9f` (PR #280); các footer mock/planned cũ không thay hợp đồng này. Thanh toán, credit posting, refund và invoice độc lập; server giữ ownership và mọi hiệu ứng tiền/điểm.

- `LedgerEntry.topUpId: String?`: chỉ từ raw `top_up_id`; thiếu/null tương thích cũ, sai kiểu/ID làm lỗi ledger read; bigint giữ nguyên chuỗi, không suy từ `transactionId`.
- `decodeCreditTopUp(Map<String,dynamic>) → CreditTopUp` là decoder data dùng chung cho checkout/detail, không thay record hoặc tính lại tiền trong UI. `TopUpDetail(order,invoice)`, `TopUpInvoice(status,number?,issuedAt?,fileAvailable)` và `InvoiceLink(url,expiresAt)` là domain thuần Dart. Invoice absent/null/unknown khác nhau; child sai không loại biên nhận hợp lệ. `canOpen` yêu cầu issued + fileAvailable; number/date cho phép null.
- `TopUpDetailRepository.read(scope,id) → TopUpRead<TopUpDetail>` và `invoiceLink(scope,id) → TopUpRead<InvoiceLink>` có cancel. `ApiTopUpDetailRepository` kiểm ID trả về khớp request, ánh xạ owned 404 và lỗi invoice riêng. `DriverApiSession.createInvoiceLink(principalId,id,cancel)` gọi bodyless JWT POST `/billing/top-ups/{id}/invoice-link`, không idempotency key/query; dùng shared refresh/replay một lần và protected cancellation/logout.
- `TopUpDetailTarget = ({AuthScope scope,String id})`; application family thêm private screen-owner token qua `TopUpDetailOwner`, không cache theo ID chung giữa các route. `TopUpDetailController.setVisible`, `refresh`, `openInvoice` chặn duplicate qua request + native launch, captured generation/scope/id/foreground/current route/dispose. Hủy pending POST giải phóng attempt; late finally không xóa attempt mới. Native launch đang chờ vẫn giữ serialization. Dispose/đổi controller hủy im lặng, route changes sync sau frame; resume có thể GET, không mint/open PDF.
- `TopUpDetailScreen` chỉ render/intent; private `/credit/top-ups/:id` dùng ID allowlist, cấm query/fragment. Router có thể chuẩn hóa encoded digit thành ID hợp lệ nhưng GET vẫn kiểm chủ ở server. Encoded slash/traversal/overflow không vào detail. Ledger dùng push nên giữ `LoadMoreController`/rows/page/scroll; không instantiate checkout controller hoặc tự POST top-up/refund/payment launch.

`InvoiceLinkPolicy(ApiConfig,allowTunnelHttp)` kiểm timestamp UTC hợp lệ/chưa hết hạn, exact scheme/host/effective port theo config, path `/api/driver/v1/billing/e-invoices/file`, đúng một `t`, token base64url body + dấu chấm + HMAC 43 ký tự, tối đa 512. Không verify HMAC ở client. Reject userinfo/fragment/foreign origin/path/duplicates/control/backslash/encoding; giữ nguyên bytes URL. URL chỉ sống trong explicit click, không state/cache/storage/log/copy/routes. Release HTTPS; HTTP chỉ debug và đúng localhost/127.0.0.1/10.0.2.2 của config, không URL môi trường mặc định.

Composition nối repository và `openInvoicePdf` riêng qua `powerme/invoice_pdf`, không mở rộng VNPay allowlist. Cầu nối chỉ truyền raw URL, expected origin và expiry, không JWT/headers. Android kiểm lại syntax/origin/path/token/expiry/foreground, dùng ACTION_VIEW + BROWSABLE, HTTP theo `FLAG_DEBUGGABLE`; iOS kiểm tương đương và DEBUG rồi `UIApplication.open`. Missing plugin/platform/native launch failure có retry rõ ràng. Lỗi 404 not_found/file_unavailable, 409 invoice_not_issued, 503 invoice/auth_unavailable và link sai/hết hạn không đổi payment status. Lỗi provider/hết hạn sau khi trình duyệt mở thuộc trang PDF; user quay lại bấm lấy link mới. Không SDK PDF hoặc dependency mới.

**Nguồn và lựa chọn:** [Flutter platform channels](https://docs.flutter.dev/platform-integration/platform-channels) và `flutter/packages` commit `8783af41acdbd89dd3acb44f76988c6e45363de6`: [Android UrlLauncher.kt](https://github.com/flutter/packages/blob/8783af41acdbd89dd3acb44f76988c6e45363de6/packages/url_launcher/url_launcher_android/android/src/main/kotlin/io/flutter/plugins/urllauncher/UrlLauncher.kt), [Android tests](https://github.com/flutter/packages/blob/8783af41acdbd89dd3acb44f76988c6e45363de6/packages/url_launcher/url_launcher_android/android/src/test/kotlin/io/flutter/plugins/urllauncher/UrlLauncherTest.kt), [iOS URLLauncherPlugin.swift](https://github.com/flutter/packages/blob/8783af41acdbd89dd3acb44f76988c6e45363de6/packages/url_launcher/url_launcher_ios/ios/url_launcher_ios/Sources/url_launcher_ios/URLLauncherPlugin.swift), [BSD-3-Clause license](https://github.com/flutter/packages/blob/8783af41acdbd89dd3acb44f76988c6e45363de6/packages/url_launcher/url_launcher/LICENSE). Nguồn code/tests xác nhận external ACTION_VIEW/UIApplication.open, cần current Activity và trả false khi launch không được. Plugin chính chủ có maintenance rộng nhưng thêm dependency và vẫn cần business URL guard; cầu nối hiện có phù hợp feature-first/composition/no-deps và contract trình duyệt ngoài, đổi lại phải duy trì hai native handlers. Embedded PDF không cần theo hợp đồng. Chỉ áp dụng pattern/platform semantics; không copy mã nguồn bên ngoài.

**Android namespace compatibility:** nguồn `android/build.gradle` trong đúng bản [geolocator_android 5.2.1](https://pub.dev/packages/geolocator_android/versions/5.2.1) và [vietmap_flutter_gl 4.1.1](https://pub.dev/packages/vietmap_flutter_gl/versions/4.1.1) đã ghim khai báo `com.baseflow.geolocator` / `vn.vietmap.vietmapgl` bên trong `project.android.hasProperty('namespace')`, bị bỏ qua với AGP 9. Root Gradle chỉ dùng hai giá trị khai báo đó nếu LibraryExtension.namespace trống tại plugin application; không đoán group, afterEvaluate, sửa cache hoặc nâng version. Có thể bỏ fallback khi các bản plugin đã hỗ trợ build hiện hành.

Local verification: 33 parser/transport + 23 flow/UI = **56** ca mới, **123** regression và **4** capture cases/15 frame đã xem; analyzer sạch, Android debug offline gồm compileDebugKotlin/assembleDebug thành công. README ghi lệnh và ranh giới. Chưa kiểm iOS/device/browser/provider/staging/live effects, không nghiệm thu FR/NFR hoặc Done từ fixture.

## UI polish — 29/11/2026

Shared application thêm `LoadMoreController<T>` với `RowsPage<T>`/`RowsRead<T>`, read(page)/cancel và canonical identity. `refresh` đọc trang 1, chỉ thay rows sau success; `loadMore` append một trang, loại trùng theo ID; `retry` đọc đúng trang lỗi. Request generation/visibility/dispose loại late results. `setVisible(true)` chỉ tải lần đầu khi chưa loaded; đóng bảng kê/resume không tự refresh hoặc mất các trang đã append. `VisibleRows<T>` nối route/app lifecycle, đổi controller và disposal; provider autoDispose watch captured auth scope/repository, kiểm scope sau await. Owner mới dispose controller cũ. Mỗi thao tác chỉ tải một trang. Lifecycle callback rebuild widget sau cancel để spinner/Load more phản ánh trạng thái mới mà không notify trong build/dispose.

`sessionHistoryControllerProvider` dùng `OwnedSessionRepository.list(view: all,pageSize:20)` và session ID. `creditTransactionsControllerProvider` dùng repository transactions và required `LedgerEntry.transactionId` decode canonical server ID; identity luôn từ server. `CreditLedgerRows.sessionDebits` chia sẻ projection domain cho page cũ và presentation. Top-up đã credited/refunded invalidate balance, provider ledger cũ và controller mới. Giữ scoped cancellation/transport hiện có.

Presentation dùng `ExpansionTile` cho periods, current/max hold/error/retry ngoài disclosure. `DriverTabBar` đo TextPainter theo scaler và constraints; thiếu chỗ hiện five full-label semantics/tooltips + selected label loại duplicate semantics. Active/paused readout/metrics đứng trước secondary summary; energy-phase ở large text đặt label/value trước vòng tròn, normal-size/starting/stopping giữ thứ tự. Stop/capability/business warnings giữ. Profile GET thêm `loadFailed`/`invalidData`, form truyền `onFailure` sẵn có để không lưu lỗi đọc vào global `ProfileState`; uncertain PATCH giữ `needsRefresh` và authoritative read/draft.

Nguồn tham khảo: [Flutter ExpansionTile source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/expansion_tile.dart), [tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/expansion_tile_test.dart), BSD-3-Clause; [official accessibility guidance](https://docs.flutter.dev/ui/accessibility-and-internationalization/accessibility). Built-in disclosure hợp Material/semantics/lifecycle và dependency đã có; manual arrow cho control layout nhưng phải tự duy trì expanded semantics/interaction. Chọn built-in, không copy source hoặc thêm package. Cancellation dùng pattern Riverpod MIT tại commit ghim trong Phase 2; server/scope guards vẫn do app giữ. Local evidence và giới hạn ở README.
## Road-nearest — selection metadata — 29/11/2026

`StationSearchPage` thêm nullable StationSelectionMode/NearestUnavailable, StationRankingSource.unavailable và confirmedRoadNearest. Adapter chỉ xác nhận nearest khi mode road_nearest + source vietmap_route; yêu cầu candidate_policy đúng, total≤6 và mọi hit có road_estimate usable. Missing/future mode không suy nearest; old server vẫn là compatible list. Submit bỏ điều kiện SoC khỏi road consent, vẫn cần origin/explicit disclosure và captured origin/vehicle/filter/auth guards. Existing repositories/controllers/cancellation giữ nguyên; không business package, dependency hoặc API/poll mới. Default page ba, total là routed candidates; candidate shortlist không có SoC-derived radius. PKG-3/CD-1/SD-1a direction giữ nguyên. Research/acceptance: [task](../../../docs/tasks/mb-road-nearest.md).

## Time-left — shared typed payload, 29/11/2026

Extension được user duyệt theo [ADR-0023](../../../docs/adr/0023-time-left-arrival-wait.md), Driver API §3/20 và SRS §3.7. PKG-3 Stations/Charging tiếp tục data → pure Dart domain → existing application → presentation; không thêm business package, route, repository interface hoặc dependency. `core/domain/charging_estimate.dart` chứa `TimeLeftEstimate`, `ArrivalWaitEstimate` và typed kind/target/quality/source. `core/api/charging_estimate_json.dart` decode optional extensions độc lập: omitted/null/invalid → unknown ở UI, future kind/source không có numeric range; future target không được dùng. Không làm mất response status/progress/billing hợp lệ. Bounds finite, nonnegative, ordered; time-left cần bội 5, wait giữ số lẻ. Raw basis/reason/fallback metadata chỉ ở domain, không hiện codes trên UI.

`StationConnector` và `StationSearchHit` giữ timeLeft/waitAtArrival; `ChargeProgress` giữ timeLeft kể cả khi `withStartContext` reconstruct. ApiStationRepository và ApiChargeSessionRepository dùng decoder chung. Existing Riverpod/auth generation/cancellation, search consent/selection and 5-second progress polling giữ nguyên. Detail hiển thị snapshot đã chọn với as-of, không tạo request/timer từng card. Tải lại search hoặc chọn lại kết quả để nhận snapshot station mới; không coi mở detail là đã đọc time-left endpoint mới. Hai layout active progress đều render payload mới khi poll/refresh thành công.

`TimeLeftReadout`/`ArrivalWaitReadout` ở core/widgets mặc định thu gọn: một summary ngắn + chevron, full-row target ≥48dp và Semantics button/expanded/tap. Nguồn/as-of/occupancy chỉ có khi mở chi tiết, bulk 80% luôn có trên summary kể cả range unknown. Disclosure state thuộc widget, giữ khi payload poll thay đổi nhưng không thêm timer/API; bỏ compact variant riêng. Shared widgets chỉ nhận domain + AppCopy; generic ICT formatter ở core/l10n/update_time.dart, station_copy re-export để giữ callers. Không core → feature presentation dependency. Shared display formatter round wait ra ngoài bội 5; equal bounds hiện “Khoảng 0 phút” nhưng domain giữ cả hai đầu. Compact list chỉ hiện một busy connector có nhãn (best server nếu có, nếu không connector busy đầu trong payload), không re-rank. Detail giữ từng connector, suggestions giữ server ordering/range/source; old est_wait_min chỉ có nhãn estimated wait + nguồn unknown. Unknown/stale/offline không biến thành 0 hoặc Available. bulk_soc/80% là mốc pin, không phải hết sạc/rút súng; không countdown, billing/ranking/ETA subtraction trên máy. Calibration là giới hạn trong docs, không technical warning trong sản phẩm.

Research/provenance: estimator reuse [phase 1 pinned evcc/SAP source/test comparison](../../../docs/tasks/mb-time-left-phase1.md#source-research-before-feature-code); mobile áp dụng lại Riverpod cancellation pattern/code/tests BSD-3-Clause/MIT đã ghim trong phần Phase 2 bên dưới. Không copy upstream code, đổi dependency hoặc sửa SDK. Cách này phù hợp immutable payload + scoped read hiện có, giữ server authorization; tradeoff là detail snapshot không tự live-refresh. CD-1/SD-1a/b names và dependency direction không đổi; footer planned/mock cũ được supersede bởi contract extension này.

Local verification và giới hạn: [task phase 3](../../../docs/tasks/mb-time-left-phase3.md). Pending staging/native/CI/NFR acceptance.

## Phase 3 — loyalty summary/history và tariff preview, 29/11/2026

`LoyaltyBalanceRepository.read(scope)` gọi GET `/loyalty`; `transactions(scope,page)` gọi GET `/loyalty/transactions` với page_size 20. Domain bổ sung status/summary/lots/asOf và typed signed `LoyaltyTransactionPage`, không ledger arithmetic/quote probe/runtime fallback. Adapter kiểm required fields, safe integers, dấu theo loại, duplicate ID/entry và page bounds. `LoyaltyController` giữ request/cancellation độc lập cho summary/history, captured scope và identity guards, clear khi route/background/logout; full refresh về trang 1, history retry chỉ đọc lại trang lỗi và giữ summary. `LoyaltySnapshot`/repository cũ chuyển sang test/support, fixture còn dùng được. Payments vẫn dùng live quote cho redemption.

Stations thêm `StationTariff`/`TariffPeriod` thuần Dart và decoder dùng chung hai adapter §18; không thay WF01 classes hoặc thêm package nghiệp vụ. Current không được chọn lại theo giờ máy; `refreshAt` chỉ đổi effective_date/current.time_end ICT thành thời điểm yêu cầu GET mới. `TariffCard` hủy timer khi che màn/background/dispose, đọc lại khi reopen/boundary, tách null/loading/error. `stationTariffProvider` autoDispose đọc một connector từ selection qua repository hiện có, CancelToken khi scope/selection/dispose, tắt implicit Riverpod retry. QR refresh giữ connector ID và draft key ổn định; Start còn kiểm scope/identity/availability, thêm tariff non-null và lookup idle/success. Server tiếp tục quyết định tiền thực tế/hold/eligibility.

Research/provenance: áp dụng lại [so sánh Flutter Form và Riverpod code/tests của Phase 2](#phase-2--hồ-sơ-và-đăng-xuất-be-49-29112026), với cùng commit BSD-3-Clause/MIT đã ghim. Native Form phù hợp validation/draft hiện có; Riverpod cancellation phù hợp scoped reads nhưng không thay server authorization. Dùng Dio/Riverpod đã khóa, không thêm dependency hoặc copy upstream source; tradeoff là cần quản lý riêng timer/route và request identity. Không đổi backend/config/DB/provider hoặc gọi auth/charging/payment thật. Kết quả local/giới hạn nằm ở README.

## Phase 2 — hồ sơ và đăng xuất BE-49, 29/11/2026

Theo [Driver API §6b](../../../docs/api/DRIVER-API-HOP-DONG.md#6b-sửa-hồ-sơ-và-đăng-xuất-be-49-cho-sơn--màn-hình-13-và-nút-đăng-xuất), API router mở private `/profile/edit` từ menu Tài khoản; dùng lại `ProfileEditScreen`. `PersonalProfileRepository.loadPersonalProfile/updatePersonalProfile` là extension của Profile theo PKG-3, không phải class mới trong WF01. Controller tuần tự hóa read/write và giữ auth scope/request guard. GET/PATCH trả contact details riêng; session đối chiếu user_id rồi merge vào account hiện tại, giữ xe/mặc định và local language. `/me` refresh giữ email/phone đã tải; phiên mới không kế thừa contact cũ.

Tên trim 1–100 code point, không control; số theo BE-30/VN/E.164, blank → null. PATCH chỉ có field hỗ trợ đã đổi, không email. 409 phone_taken giữ cả snapshot và draft, lỗi recoverable ở form không lan sang garage/account. Mất phản hồi không được coi là lưu; khóa ghi tới authoritative reload, giữ draft. Nếu đã có mutation bất định, tải `/me` trước contact để không xóa guard của thao tác xe.

`UserLogoutRepository.logout/logoutAll` tách khỏi pure `signOut`: `_authenticate`, `_end`, dispose vẫn chỉ cleanup. Device logout POST refresh_token không Bearer; finally chỉ xóa token của captured session còn hiện hành, kể cả 401/lỗi mạng. Logout-all POST Bearer không body, xác nhận mọi thiết bị kể cả máy này; chỉ 204 mới xác nhận thu hồi, lỗi recoverable giữ scope/retry. 401 dùng shared single-flight refresh cũ; lỗi refresh vẫn kết thúc phiên theo auth guard. AuthController kiểm lại captured AuthScope trước clear; old response không cập nhật/xóa phiên đăng nhập mới. Không log credentials/draft, không dependency/fallback mới.

Research source/tests đã đối chiếu: [Flutter Form source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/examples/api/lib/widgets/form/form.0.dart), [test](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/examples/api/test/widgets/form/form.0_test.dart) (BSD-3-Clause) và [Riverpod cancel source](https://github.com/rrousselGit/riverpod/blob/a16873f97a1eefd07e14506cb96fcd350c9e62e8/website/docs/how_to/cancel/detail_screen_cancel/raw.dart), [listen test](https://github.com/rrousselGit/riverpod/blob/a16873f97a1eefd07e14506cb96fcd350c9e62e8/packages/flutter_riverpod/test/consumer_listen_test.dart) (MIT). Form validation/owned controllers phù hợp form sẵn có; Riverpod ownership/cancellation bổ sung lifecycle. Cả hai dùng kiến trúc/dependency đã có, maintained upstream tại commit ghim; riêng chúng không bảo vệ token hoặc atomic update, nên PowerMe giữ session/scope/server guards. Chỉ áp dụng ý tưởng, không copy code/thêm package; không phát sinh source notice mới. Native form giữ validation rõ ràng nhưng cần API checks; cancellation không đảo ngược PATCH đã gửi.

Local implementation; kết quả và giới hạn kiểm tra nằm ở README. Diagram footer planned/mock là lịch sử, không phủ định API path hiện tại. Không đổi backend/DB/provider hoặc auth staging.

## Phase 1 — refund status và RFID credit, 29/11/2026

Payments mở rộng `CreditTopUp.refundStatus: TopUpRefundStatus?` với requested/failed/done. Adapter GET đọc key tùy chọn, không có → null; present null/sai kiểu/giá trị lạ → malformed. Decoder dùng chung vẫn cho POST create thiếu key. Wording theo manual `RefundService`/BR-P51, thay mô tả auto-VNPay đã cũ ở §14; không sửa backend/contract ngoài mobile.

`ChargingCredit.unresolvedRfidSessions/blockingRfidSessions: int` là hai field required từ §12/OpenAPI, decode số nguyên không âm ≤ 9007199254740991; thiếu/sai không đổi thành 0. UI chỉ render số server và phân biệt blocking với unresolved có hold, không tính phí hoặc sửa số dư. Không thêm Start credit read/guard hay RFID Stop.

`CreditTopUpController._canReadStatus` cho manual GET của refunded; `_needsStatus` vẫn giới hạn auto-poll cho pending và giữ budget/foreground/cancellation/auth-generation/idempotency guards. GET có thể xóa kết quả refund cũ khi key vắng. Credit refresh/provider disposal tiếp tục loại dữ liệu scope cũ. Không dependency/composition/router/theme mới; fixture chỉ ở test/tool. Kết quả và giới hạn ở README.

## T96 — Navigation Android foreground, 28/11/2026

Mở rộng Stations theo [Driver API §19](../../../docs/api/DRIVER-API-HOP-DONG.md#19-t96--navigation-sdk-android-foreground), OpenAPI **0.19.0**; BE-50 vẫn ở §18. Không thêm package nghiệp vụ thứ chín. Nguồn, commit, BSD-3-Clause/MIT và lựa chọn SDK đã ghim trong [task T96](../../../docs/tasks/t96-vietmap-navigation.md).

| Thành phần | Contract và ranh giới |
| --- | --- |
| `NavigationTarget` / `NavigationLease` / `NavigationProgress` | Domain Dart thuần: captured AuthScope/vehicle/selected Station/override; lease ID/capability/server destination/proxy URI/UTC metadata; GPS/instruction/distance/ETA/maneuver quan sát từ SDK. Không dùng Route v4 DTO hoặc tính ranking/charging. |
| `NavigationRepository.create(target, {required locationConsent})` / `renew(target, lease)` / `cancel(target, lease)` | Operation có Future + cancel; consent false bị chặn ở controller, adapter và transport trước HTTP. Renew không body/query, giữ capability; DELETE dùng 204 không decode JSON. |
| `ApiNavigationRepository` / `DriverApiSession` | Adapter dùng `_ownedSession`/`_withProtectedSession`, cancellation và refresh một lần hiện có; exact UUID/path root-relative, không foreign host/query/token path. `DriverMapAvailability` giữ category unconfigured/credentials cho external fallback, không retry vô hạn hay raw SDK errors. |
| `NavigationController` | ChangeNotifier do page sở hữu; duplicate start, generation/scope/vehicle/selected-station guards, fresh device GPS, monotonic 180s budget và renew 60s. Build/renew watchdog; background/logout/selection invalidation; late create cleanup. `surfaceLease` giữ view đến khi bounded native cleanup xong; start/Back/End/external handoff chờ cleanup. Arrival chỉ mở CTA QR, không charge write. |
| `VietmapNavigationBridge` / `NativeNavigationSurface` | Platform boundary dùng SDK 4.2.1-pre.8. `onMapCreated` chỉ attach; `onMapReady` bắt đầu guard, public `queryRenderedFeatures` phải có feature trước buildRoute vì SDK mapReady xảy ra trước style load. Guard tối đa 20s, cancel/late-safe; không fallback fake. Đây là heuristic tại pixel giữa view: style hợp lệ nhưng không có queryable feature ở điểm đó có thể bị từ chối; SDK onMapRendered không có cờ style-loaded đáng tin cậy. onRouteBuilt gọi start một lần, SDK tự reroute. `mute(true) → finishNavigation → onDispose`, mỗi call tối đa 2s, idempotent. |
| Composition / router / page | API composition inject repository + Android native surface. `/navigation` ngoài ShellRoute, DriverPrivatePage; không query/missing/stale extra. Chỉ route navigation refresh theo discoverySession/selected station/override; không tạo lại shell/router trên đổi xe. Entry từ selected station; consent trước GPS/lease/view, không GPS on mount. HUD opaque, map dominant, giữ attribution, 48dp controls và VI/EN 320px/200%; ETA ceiling. |

SDK native map dùng tile-only `VietmapConfig.styleUrl` cho day/night; dummy routing key `powerme-navigation`, chỉ capability header, không JWT/Search key. `simulateRoute=false`, long-press đổi đích tắt. Không hứa faster-traffic alternatives liên tục hoặc tô congestion khi live payload thiếu annotations.

Giới hạn vendor: NavigationView không dispose subscription Dart riêng; public controller chỉ cancel subscription khi arrival. Factory Android có static disposed guard. Explicit bounded mute/finish/onDispose và callback guards không chứng minh GC/resource-clean cho số chuyến không giới hạn. Không fork/vendor/cache patch hoặc synthetic arrival. Bằng chứng native và giới hạn cập nhật ở README/task, không suy từ widget fixture.


## Local language trong ApiApp — 28/11/2026

`ProfileRepository.selectLanguage(AppLanguage) → DriverProfile` giữ đồng bộ; API adapter cache theo account identity,
map account mới với ngôn ngữ hiện tại; account null xóa identity/xe, giữ preference theo lifetime adapter.
Language-only giữ instance Vehicle; refresh/add/default/remove dùng cùng preference, controller giữ failure/busy guard.
Không đổi router/composition/HTTP/storage/deps; fresh ApiApp về VI, login/registration vẫn VI. Fixture: `driver_language_test.dart`, `driver_vehicle_api_test.dart`.

## T163 — outcome và refresh Stop, 28/11/2026

PKG-3 Charging/CD-1/SD-1a/b: `ChargeStopOutcome.alreadyEnded` chỉ map cặp
HTTP 409 + `session_not_stoppable`; `notStoppable` vẫn dành cho 202 rejected
với status không cho Stop. Outcome mới không là ACK hoặc bằng chứng chốt meter.
`ChargeSessionScreen._requestStop` refresh sau await khi còn mounted/visible và
đúng target/outcome. `ChargeSessionController.refreshProgress()` gộp yêu cầu khi
đang đọc thành một progress read sau idle, kể cả progress vừa ngừng polling;
ẩn/dispose xóa yêu cầu chờ, giữ cancellation/visibility generation guards.
MSG30 inline còn đến khi bảng kê thực đã tải; statement eligibility/capability,
auth/target/attempt identity và khóa gửi lặp giữ nguyên. Không đổi interface/deps.

## T96 — shared starting-point guard, 26/11/2026

`DiscoveryOriginSelector(compact: true)` renders the existing shared
`discoveryContextProvider` on Discover/Suggestions. The separate VinFast override
control is removed under the arrival-target contract. The selector opens the existing
`DiscoveryOriginPanel` in a scrollable keyboard-aware sheet; selection still passes
through `DiscoveryContext.locate/selectAddress` with explicit transmission consent.
The panel retains its notifier while busy and calls `cancelOriginUpdate()` on dispose,
invalidating pending GPS/address generations without clearing an accepted origin.

Suggestions watches search only with a selected origin and a submitted valid draft;
missing-origin submit opens the picker. Origin/filter changes discard the submitted
draft and Route consent. Selecting an origin never auto-submits a smart/Route request.
SoC 0–100 validation, blank/≥80 contract fallback and separate explicit Route disclosure
remain. `invalid_search` copy identifies inputs collectively, not always battery.
No repository/API/backend/ranking/cache/dependency changes. `DiscoveryMap` still passes
`fitResults: true` and the canonical origin; the generic camera-only surface is untouched.

Evidence: actual API composition with HTTP/GPS fixtures, 62 focused checks including
protected garage navigation, normal/narrow VI/EN presentation, and the existing
capture harness's opt-in discovery group. This does not verify live tiles/GPS/providers.

## T146 — guard dừng và tạm tính theo capability

Views 6/7/9 → FR-04/05/08/16/17, UC-CHG-03/04, UC-PAY-02, BR-P08/34/45,
NFR-SEC-01 → PKG-3 Charging/History, CD-1/SD-1b, Driver API §5.
Vòng cost dùng supportsCostEstimate như metrics/summary; RFID/HMI/free-vend
giữ estimate unavailable, bảng kê posted vẫn hiện tiền/điểm thật.
Server chặn Stop mới sau received stop hoặc meter cuối; key cũ vẫn đọc kết quả.
Không đổi domain/controller, selection hoặc lifecycle. Regression:
charge_session_cost_readout_test.dart, driver-sessions integration và
t148_rfid_settlement_test.dart. Giới hạn thiết bị/staging ở README.


## T148 — đồng bộ main 25/11/2026

Nền cuối `2272b13ea109d3e05c7de6625d5952adc11056dd`; bộ 93 ca đã kiểm trên
`81b7433f`, mobile source giữ nguyên khi rebase; giữ #211 chặn
active/can_stop khi đã received stop và ẩn tạm tính RFID chưa hỗ trợ. Capability
`supportsCostEstimate` chỉ quyết định hiển thị tạm tính; “Chưa có tạm tính” /
“Estimate unavailable” không phủ nhận billing. Pending → posted vẫn đọc bảng kê
thật và hiển thị debit/điểm server, với budget 120 giây và lifecycle guards cũ.
Focused charging/RFID/session/four-mode/start-stop **93/93 pass**, exit 0 trên base 81b7433f; không phải full Flutter hoặc native/hardware/staging acceptance. Bằng chứng
publication và kiểm tra cuối: [T148](../../../docs/tasks/t148-rfid-settlement.md).
Các số liệu 24/11 bên dưới là lịch sử, gồm bản migration T148 cũ số 0028; code hiện
là 0029 sau refund 0028, không chỉnh `_migrations` hay DB runtime cũ.


## T148 — bounded RFID settlement reads, 24/11 (current)

Extension of Charging's existing domain → application → presentation path in
PKG-3/CD-1/SD-1a/b. Current Driver API/T148 behavior overrides the diagrams'
historical app-only/planned footers. No new repository, adapter, provider, route,
configuration or dependency; backend financial effects remain server-owned.

- `ChargeProgress.awaitingRfidSettlement` requires explicit RFID + csmsBilled,
  closed/reconciled, final meter, pending settlement and no review. Only this
  stopped external case extends `keepPolling`; unknown/missing external metadata
  and stopped nonbillable cases retain fail-closed behavior.
- `ChargeSessionController` owns one two-minute timer from the first accepted
  pending reading. It bounds automatic reads, includes hidden/background time,
  and is not reset by manual Refresh. Existing visibility generation, cancellation,
  single-read gate and auth-scoped recordProgress remain authoritative. Disposal
  cancels the timer. When automatic reads are exhausted, Refresh still reads once;
  nonpolling resume notifies UI so a previously disabled button is enabled again.
- `ChargeSessionScreen` shows the existing Refresh action for that pending case.
  Posted uses existing statement eligibility/reader, once per controller; review
  stays manual. Stop/retry eligibility and app start context are unchanged.

Trace: views 6/7/9 → FR-05/08/16/17, UC-CHG-04/UC-PAY-02, BR-P08/34/45,
NFR-SEC-01/US-01. Reused T146 primary-supplied Riverpod cancellation source/tests
and their pinned provenance below; no new external code or dependency adapted.
Acceptance: 75 focused tests pass; exact checks/visual limits in README and the
external phase-two handoff. The separately approved local runtime upgrade is
recorded in [current T148](../../../docs/tasks/t148-rfid-settlement.md); it is not staging deployment.

## T146 — owned-session query and scoped selection, 24/11

Authorized extension of existing Charging/History (PKG-3), not a second runtime architecture. The current pure Dart WF01 start/command/progress separation remains; CD-1/SD-1a/b diagrams have historical planned/mock wording. Trace: views 5/6/7/9 → FR-04/05/08/16/17, UC-CHG-04/UC-PAY-02, BR-P08/15/17/34/45 and NFR-SEC-01/US-01. API §5/OpenAPI 0.15.0 takes precedence for owned-session discovery and read-only RFID capability; T146 did not implement T148/card management; the current T148 extension is recorded above.

| Actual interface/type | Contract and boundary |
|---|---|
| `SessionOrigin { appQr, rfid, hmiPassword, freeVend, unknown }` | Shared pure domain enum in charging.dart; no domain import cycle. Existing `PaymentMode` maps only supported API values in a shared data decoder. |
| `OwnedSessionSummary` / `OwnedSessionPage` | Pure typed immutable summaries include captured `AuthScope`, string IDs, origin/payment/capabilities, UTC dates, nullable actual Wh/VND/settlement/site/vehicle metadata. Page has items/total/page/pageSize/hasNext. Unknown future **strings** map to unknown; malformed types/capabilities/numbers/paging fail. No default vehicle substitution. |
| `OwnedSessionRepository.list(AuthScope scope, {required OwnedSessionView view, int page = 1, int pageSize = 20}) → ChargeSessionRead<OwnedSessionPage>` | Query-only interface reuses existing `(result, cancel)` read record; does not extend/break existing ChargeSessionRepository fakes. `OwnedSessionView { active, all }`. |
| `ApiOwnedSessionRepository(DriverApiSession)` | Data adapter, injected in ApiApp via ownedSessionRepositoryProvider. `DriverApiSession.readOwnedSessions(String principalId, {required String view, required int page, required int pageSize, required CancelToken cancel})` reads relative `sessions` using existing auth refresh/principal/session-read cancellation. No new Dio/config/URL/dependency or empty fallback on 404/503. |
| `ActiveSessionsController(repository, scope, {required contextToken})` | ChangeNotifier owned by Scan presentation; `setVisible(bool)`, `refresh()`, `changePage(int)`. One logical read, cancellable visibility generation, one-shot five-second-after-completion timer. Loaded context token plus current QR/start/selection/edit guards prevent late automatic navigation. No background service. |
| `SelectedChargeSessionController.select(summary, {required ChargeSessionTarget target, bool automatic = false}) → bool` | Auth-scoped explicit selection checks summary's captured scope and ID against target/current auth. Unresolved own start or other target's unresolved stop blocks manual and automatic switches. `clear()` suppresses same-ID auto-adoption for that auth session; logout/auth change clears it. |
| `confirmedChargeSessionProvider` / `matchingChargeStartProvider` | Explicit owned selection or existing own session target; only matching ID+scope exposes the app-start attempt. External sessions never fabricate a StartRequest/intent or inherit the last app vehicle/limit. Navigation cleanup stays in presentation helper charge_session_navigation.dart. |
| `ChargeProgress` metadata | Nullable legacy metadata: origin/paymentMode/serverCanStop/statementAvailable. `withStartContext` preserves metadata and applies fallback only for missing mode with a proven matching own intent; known external origins do not take app fallback. Adapter requires valid booleans/types when new metadata is present. Statement lifecycle guards remain closed/no review/final meter/posted plus availability. Legacy external metadata fails closed. |
| `ChargeStopAttempt(target, key, [outcome, finished])` / `currentChargeStopProvider` | Stop attempt survives target selection under its auth scope; UI reads only the matching target. Both initiation/retry reject external origin before issuing a request. Same-target responseUnknown recovers the same key even when status=stopping/can_stop=false. Another target's final reading cannot finish/rebind that key. Auth change clears it. |
| `ownedSessionPageProvider(int page)` / `OwnedSessionHistoryScreen` | autoDispose scoped `view=all` query, cancellation on dispose/auth change, page reset keyed by scope. Compact OwnedSessionCard renders typed values; it does not compute money or filter ledger data. Posted statement reads use existing ownership-checked provider/UI and lifecycle guards. `/credit` retains the original financial path. |

Source comparison supplied by the primary **before** implementation (worker did not repeat the external review):

- [Riverpod MIT, a16873f97a1eefd07e14506cb96fcd350c9e62e8 cancellation source](https://github.com/rrousselGit/riverpod/blob/a16873f97a1eefd07e14506cb96fcd350c9e62e8/website/docs/how_to/cancel/detail_screen_cancel/raw.dart) and [subscription tests](https://github.com/rrousselGit/riverpod/blob/a16873f97a1eefd07e14506cb96fcd350c9e62e8/packages/flutter_riverpod/test/consumer_listen_test.dart): dispose/provider-change lifecycle fits scoped reads; PowerMe adapts the concept with existing Dio CancelToken and generation/auth checks, rather than adding package:http or copying source.
- [Flutter/packages BSD-3-Clause, go_router-v16.3.0 / 9ec29b6d23e79e8cb83a29ad29311c903d7cd07d router source](https://github.com/flutter/packages/blob/9ec29b6d23e79e8cb83a29ad29311c903d7cd07d/packages/go_router/lib/src/router.dart) and [async redirect tests](https://github.com/flutter/packages/blob/9ec29b6d23e79e8cb83a29ad29311c903d7cd07d/packages/go_router/test/go_router_test.dart): existing go/redirect approach fits the five-tab shell. PowerMe adds guarded post-frame selection/navigation, without duplicate-shell push, router rewrite or dependency update.

Both maintained upstream concepts fit lifecycle/navigation; neither supplies PowerMe ownership, billing or capability policy. Existing project auth/adapters remain the security boundary and require no additional dependency/license obligation because no upstream code is copied. SteVe GPL-3 research belongs to the backend handoff; no GPL source is adapted into Flutter. Final checks/limits are recorded in README; list bigint IDs are retained exactly while the pre-existing progress/stop safe-integer backend bound remains outside scope.

## T96 — garage navigation runtime fix, 23/11

Presentation-only correction: `_FindStationsButton` and API account Explore switch the primary destination with `context.go('/discover')`, matching the current tab bar. Garage/detail routes remain outside the API `ShellRoute`. In cached go_router 16.3.0 `lib/src/match.dart`, `ShellRouteMatch.pageKey` derives from the shell route hash; pushing back into that existing shell from an outside route can duplicate the key. No router/composition/interface extension, custom keys or assertion suppression.

The vehicle CTA retains the exact `state.canChange && selectedVehicleId == vehicle.id` guard and sends no profile/default-vehicle mutation. Five new fixture navigation/visibility cases and existing affected tests pass **38/38**. The optional delayed-refresh test experiment was removed from the new test only after harness failures/stalls; busy-condition preservation is source-diff evidence, not a new runtime refresh proof. Current API routing outranks the historical planned/mock diagram footers. No external implementation code or dependency was adapted. See [README](../README.md#t96--garage-navigation-runtime-fix-2311) for logs, protected hashes and integration limits.

## T96 — five UX review fixes, 23/11

Bounded continuation of existing WIP; no repository interface, router, composition, auth/network behavior, dependency or backend extension. The single transport-file change adds `points_below_minimum` to the sanitized error allowlist; refresh, cancellation, request and token logic are untouched.

- Loyalty domain owns `minRedemptionPoints = 500` from current BR-P35 / Driver API §14. Payments' `validTopUpPoints(int?, int)` admits zero or 500 through the live maximum; Help shares the constant. `TopUpIssue.pointsBelowMinimum` adds specific copy while every 422 still clears points and requotes. Server quote/GET owns discount and payable amount; partial selection does not invent arithmetic or auto-launch checkout.
- `FlowPage.action: Widget?` and `ChargeFlowPage.action: Widget?` add a footer outside the page scroll, above the outer tab bar. Null keeps the previous AppPage body. ChargeSessionScreen moves the exact Stop/Retry button and existing callbacks there, preserving canStop/canRetry, keys, confirmation, ownership and lifecycle/settlement guards; no optimistic completion.
- Station detail only navigates to the existing `/scan` route after its current selection/vehicle guard. VehicleAdd's local catalog-editing state controls collapse/change/keep; draft controllers and existing catalog invalidation/unknown-model handling remain responsible for data.
- `vnd(int?, {AppCopy? copy, bool signed = false})` centralizes presentation-only integer grouping/currency/signs/unknown. Affected runtime charging, statement, preset, suggestion, profile and payment wrappers pass copy; omitted copy preserves VI. No amount conversion, rate math or maximum/actual merging.

Test-only `uiReviewCases` exercises actual API presentation routes with existing transport/profile/scanner fixtures. At 320px/200% English, scrolling to the manual QR field disposed the lazy camera (diagnostic: starts=1, stops=1, scanner=0), so an emitted scan had no receiver. The helper resets the page-scoped scroll for absent lazy targets and reveals the camera before emitting; production camera behavior and first-viewport Stop assertions are unchanged. The capture harness selects 15 useful frames, uses SDK fonts, precaches original brand images and repaints before capture.

Verification: **101 focused / 287 full passed**, clean analyze, format **191/0**, one **4-profile / 15-frame** batch accepted by primary. Current Driver API/SRS and this trace outrank historical diagram `planned/mock` footers; no diagram changed. [README](../README.md#t96--five-ux-review-fixes-2311) and external manifest record exact scope, the 863 unchanged protected hashes plus one authorized allowlist exception, and offscreen/header/native/integration limits. No new external code or package was adapted for these corrections.

## T96 — UI consistency polish, 23/11

No WF01 interface, domain, controller, repository, adapter, auth scope, route, cancellation/lifecycle or financial guard changed. `estimatedMinutes(num?, AppCopy)` in core formatting renders only finite nonnegative minute estimates using ceiling; null/invalid is localized unknown. Suggestions use it for wait/charge; road seconds delegate after unit conversion. No total is recomputed from independently rounded labels; backend values/order stay authoritative. Existing measured charging clock and ICT/money/energy formatting are unchanged.

`EqualHeightRows(columns, children, spacing, runSpacing, equalizeGroup)` is a small Shared UI widget for finite cell groups. Normal rows use native `IntrinsicHeight` + stretched `Row`/`Expanded`; the four mode cards also use intrinsic sizing around two flex rows to equalize the complete 2×2 group. One-column layouts keep natural heights. A final singleton intentionally fills the width. No measurement state, offstage replicas, timers, fixed box height or text-scale override. Keep this pattern limited to these small groups; no lazy list/infinite grid infrastructure was added. Profile's existing intrinsic summary pair is retained.

Routine bugfix source check used installed Flutter 3.44.2, `c9a6c484230f8b5e408ec57be1ef71dee1e77020` (BSD-3-Clause): actual [RenderFlex intrinsic sizing](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/rendering/flex.dart), [RenderIntrinsicHeight](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/rendering/proxy_box.dart) and installed intrinsic render tests were inspected. Native primitives fit existing dependencies and content sizing; tradeoff is an intrinsic layout pass for at most four small cells, without new dependency/security/license surface. No external source implementation was copied, downloaded or executed.

`ui_consistency_test.dart` exercises estimate boundaries, unchanged measured seconds, mixed-content equal geometry/odd row and ≥48dp taps, four-card group sizing and actual API suggestion/top-up screens in both languages/viewport profiles. Test-only `ui_consistency_fixture.dart` reuses existing transport/scanner fixtures and API adapters; pagination matches the smart request (3), and localization is injected in the profile fixture. `capture_ui_consistency_test.dart` precaches original brand images, targets the page scrollable and repaints before seven bounded final frames. These fixtures do not enter app composition or contact any service. Results and evidence limits are in README/screens; baseline hashes are outside the repo.

## Phone login — BE-30, 21/11

This is a bounded extension of Auth in PKG-3, not a WF01/diagram rewrite. `AuthRepository.signIn(String identifier, String password)` and controller/adapter/session keep the same positional call shape; controller trims only email (identified by `@`) for compatibility and preserves phone/password bytes. `DriverApiSession` constructs exactly one identifier field; no `identifier` JSON field or null alternate is sent. Existing authentication, cancellation/session identity, refresh and `/me` bootstrap code is reused. Transport's sanitized error allowlist now preserves `phone_taken` and `account_locked`; repository maps them to `AuthFailure.phoneInUse/accountLocked` before generic status handling. No response details or credentials are logged.

`Registration.phoneNumber: String?` is optional. Adapter omits null/blank values and forwards nonblank input unchanged. `domain/auth_input.dart:isPhoneNumberInput(String)` checks the BE-30 shape using the **original UTF-16 input length**, before separators; it validates without returning a normalized number. No formatter trims/truncates phone input, no Vietnam-only mobile-prefix restriction, no country library/dependency. CSMS remains authoritative. Login uses `isEmailInput` or this phone check; registration keeps required email and existing password/consent validation. Form widgets render/submit intent, with the existing theme/logo/scroll behavior. Optional `AppCopy` constructor arguments default to Vietnamese; tests inject English, without changing composition or adding a runtime language setting.

Research was proportionate: GitHub fetch for Flutter sources failed (cache miss), so actual matching source/tests in installed Flutter 3.44.2 were read, with `bin/cache/flutter.version.json` pin **c9a6c484230f8b5e408ec57be1ef71dee1e77020**, BSD-3-Clause. [TextFormField source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/text_form_field.dart) / [tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/text_form_field_test.dart) forward validation, submission, enabled state and autofill to TextField. [AutofillGroup source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/widgets/autofill.dart) / [tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/widgets/autofill_group_test.dart) show scope grouping and disposal behavior. Both are maintained framework primitives already in the dependency graph: Form handles validation/errors; AutofillGroup handles platform credential scope, and cannot replace validation. Using them together fits existing Material/Riverpod architecture and avoids manual text-field validation/credential grouping and a new package. The combined identifier uses a text keyboard rather than email-only or phone-only layout, retaining `username` autofill; registration phone uses `telephoneNumber` + phone keyboard. Tradeoff: password-manager behavior still needs native-device verification. No external implementation code was copied or executed; original Flutter notices remain.

BE input authority: [phone-number.ts](../../../apps/csms/src/driver/phone-number.ts), its spec/phone-cases, [Driver API §6/6a](../../../docs/api/DRIVER-API-HOP-DONG.md#6-xác-thực) and OpenAPI `LoginRequest/RegisterRequest/PhoneNumberInput`, inspected at checkout **4116fd02704738b92f9e8bbfce752b1ad299daaa** against fetched main **86285d0ce3cc5ec485b46c630bef501d8f45248d**. Existing T145 code stays on its branch; no merge/rebase/branch mutation. Test/capture evidence and integration limits are in README and [API guide](t96-driver-api.md#phone-login--be-30-2111). Final verification: format 12/0, analyze clean, focused 80/80 and full 267/267; 24 final auth captures. Coordinator accepted the changed phone fields/errors and 320px/200% layouts. The 390px login-top master-lockup region was observed blank in a capture; decode/paint timing is suspected, not proven. This slice does not claim logo capture verification and did not alter branding or run a third visual round. These are offscreen Flutter renders with SDK fonts and a simulated 220px keyboard inset, not device screenshots or real keyboard/TalkBack/VoiceOver verification.


## T145 — presentation trợ giúp điểm, 20/11

`PointsHelpHeading(copy: AppCopy, icon: IconData)` tại `features/loyalty/presentation/points_help.dart` ghép heading Expanded + nút help 48dp, giữ icon gốc từng màn. LoyaltyScreen và CreditTopUpScreen dùng chung sheet private/static; Payments → Loyalty theo PKG-3 hiện có. Không thêm domain/controller/repository/provider/route/dependency hoặc sửa các guard. Chỉ đọc `AppCopy`, theme và MediaQuery; unfocus bàn phím, bù viewInsets; SafeArea + Flexible/SingleChildScrollView và nút đóng nằm ngoài vùng cuộn. ShowModalBottomSheet native giữ barrier/Back/swipe, focus route và drag handle; không tính điểm/tiền, đọc balance hoặc tạo giao dịch. Copy đầu sheet nêu minimum hiện tại BR-P35: balance còn hạn và mỗi lần đổi đều ít nhất 500 điểm; dưới 500 vẫn nạp không dùng điểm. Maximum/mức giảm vẫn theo live quote, server quyết định validation; không sửa logic hoặc test dynamic policy.

Dùng lại cách gọi `charging_credit_screen.dart:_openStatement` (`isScrollControlled`, `useSafeArea`, `showDragHandle`); khác statement ở chỗ nội dung hoàn toàn tĩnh. Đã đọc actual SDK source và tests, không thực thi source ngoài hoặc chép implementation: Flutter 3.44.2 pin `c9a6c484230f8b5e408ec57be1ef71dee1e77020`, BSD-3-Clause, [bottom_sheet.dart](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/bottom_sheet.dart) và [bottom_sheet_test.dart](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/bottom_sheet_test.dart) (SafeArea, barrier, enableDrag). Native pattern phù hợp app/dependency hiện có, không thêm framework; nội dung dài cần cuộn, nút đóng giữ ngoài scroll. Local tests/capture tại [screens](screens.md#t145--trợ-giúp-sử-dụng-điểm-2011), không chứng minh device/staging.

## T145 — Stitch ZIP (6), 20/11

Slice chỉ restyle ba presentation `ProfileScreen`, `LoyaltyScreen`, `CreditTopUpScreen`, test navigation helpers/capture và tài liệu mobile. Giữ `Screen → Controller → domain Repository ← API adapters`, các signatures và 9 file lib protected của T145 trước restyle; hash từng file ở `E:/Project/PowerMe/.review/t145-stitch6/finalhandoff.json`. Không widget HTTP/DTO, không policy hoặc money/points arithmetic mới. Bản research Dio/Riverpod có pin/license bên dưới được giữ; correction này là UI/bug fix, không tính năng mới và không lấy thêm source/dependency bên ngoài.

- Profile chỉ trình bày profile/credit/vehicle hiện có; menu garage đếm xe snapshot với đơn vị, badge đổi vị trí theo width/text scale. Logout chỉ thay semantic error style, giữ dialog và identity của AuthScope trước signOut. Năm tab và central QR giữ nguyên; history subtitle là Phiên sạc và bảng kê.
- Loyalty header responsive tách refresh khi width nhỏ/text lớn, giữ key và 48dp. Available vẫn từ read-only quote probe bằng minTopUpVnd tại composition, không từ max_points. `/loyalty` vẫn private, không autoDispose; screen theo notifier hiện tại, route/foreground và auth/request generation/cancel guards không đổi. Không endpoint T149, reserved/history/expiry model mới.
- Top-up chọn label review chỉ khi form đủ điều kiện và payable hiện chưa biết, sau nhánh creating/retry hiện có. `_controller.create(shownPayableVnd: payable, isSourceVisible: ...)` và status/continue payment không đổi. Exact maximum dùng nguyên max discount; arbitrary partial vẫn chờ GET amount_paid. 422 requote+clear, 409 resume, UUID/body, visible route/auth generation, cancellation, verified credited/refunded refresh và Return URL không xác nhận paid đều giữ nguyên.
- Harness chỉ ở tool/test: precache asset, chọn outer AppPage ListView thay inner TextField scrollable, ổn định geometry bằng bounded frame pumps, reset zero, force repaint render tree qua `markNeedsPaint`/`pump`, lấy snapshot qua `RenderRepaintBoundary.toImage`. Đối chiếu SDK local Flutter 3.44.2 `packages/flutter/test/rendering/proxy_box_test.dart` (capture/composite) và rendering `object.dart` (markNeedsPaint/flushPaint), không copy source ngoài hoặc sửa production DriverTaskPage/BrandMark. Pixel sample/decoded assertions pass nhưng còn thiếu app-bar chrome trong một số PNG; không coi chúng là chứng minh painted-header toàn bộ.

Nguồn visual người dùng: `stitch_powerme_ev_app_ui_design (6).zip`, SHA-256 `992a01cda61d5cbf501dbf5f06e496bc505a5ae3373ae9af02cc7db3165f8355`; ba HTML/PNG + DESIGN chỉ đọc, không thực thi script/CDN. Adapt composition/hierarchy native Flutter, không import Tailwind, fonts, assets hay policy của ZIP. Protected 9 lib và 4 PNG byte-identical; no new dependencies/config/backend/root-doc/diagram writes. Coordinator fresh-fetch main `86285d0ce3cc5ec485b46c630bef501d8f45248d`, mobile HEAD/main diff đã xác minh rỗng; Driver API contract diff rỗng theo coordinator, T149 chưa có. Không rebase/reset WIP.

Verification: format 180/0, analyze sạch, focused 50 + API 5, full confirmation 229/229 sau một test-helper viewport fix (initial 228/229, giữ log), 4 capture cases/174 PNG, offline Android debug build **30s**. Coordinator confirmed đúng bốn sửa UI trong một correction/confirmation, không thêm visual loop. Một số ảnh state/cuộn vẫn thiếu chrome app bar: `390-1x-vietnamese/loyalty-zero-01.png` và `390-1x-vietnamese/top-up-partial-unknown-summary-02.png`; zero đã có body title, pending GET/normal frames có logo. Decoded asset và các assertion lấy mẫu pixel pass không chứng minh mọi header PNG đã paint. Coordinator xác nhận bốn sửa UI đã đạt; không thêm vòng UI/capture. Chưa kiểm device/emulator/iOS, API đăng nhập staging, thanh toán thật hoặc NFR. Xem README cho actual logs/preview và screens cho FR/UC/BR/NFR trace; không nghiệm thu NFR bằng fixture/build.

## T145 — điểm khả dụng qua báo giá (20/11)

View 13 → FR-17, UC-PAY-03/04, BR-P34–37, NFR-SEC-01 → PKG-3 Loyalty/Payments/Profile/composition. `LoyaltyBalanceRepository.read(AuthScope): LoyaltyRead` trả `LoyaltyBalance(scope, availablePoints)` và cancel, không giả version/lots/reserved/history. `ApiLoyaltyRepository` chỉ gọi `DriverApiSession.quoteTopUp(principal, probeAmountVnd, cancel)`; `ApiApp` truyền `minTopUpVnd` hiện có. Không cần xe. Widget không có URL, HTTP hoặc mức probe riêng. `driverTopUpQuote` kiểm đủ ba số nguyên không âm/an toàn, max không vượt available và discount nhất quán; không áp minimum/rate/cap seeded tại client.

`LoyaltyController` giữ sống theo container như controller nạp, theo dõi auth scope/generation và request identity. Màn chỉ bật đọc khi route hiện và foreground; rời route/background/dispose hủy transport, xóa số cũ, bỏ response muộn. Resume/Back từ top-up tải mới. Screen theo notifier hiện tại qua `watch`, đồng bộ visibility sau build nên invalidate không giữ notifier đã chết. Sau GET `credited` hoặc `refunded`, Payments chỉ gọi refresh nếu `ref.exists(loyaltyControllerProvider)`; không khởi tạo Loyalty hoặc làm GET tài chính lỗi khi chưa từng xem điểm. Không trừ/khôi phục điểm local và không tin Return URL.

`/loyalty` là private route ngoài shell, mở từ Tài khoản API; Back không stack về `/profile`; CTA tới `/credit/top-up`. DriverTaskPage/HeroCard/shared widgets, logo/fonts/palette và năm tab giữ nguyên. Runtime cũ được chuyển sang `test/support/preview_loyalty_*`; public snapshot/lot contracts cũ giữ cho shared fixture. Không runtime mock fallback. UI có số 0 thật/loading/error/retry và trợ giúp; không các trường chưa được API cung cấp.

Top-up chỉ kiểm điểm dạng số không âm trong live `quote.maxPoints`; `maxPoints == 0` ẩn input. Server 422 quyết định minimum/availability/cap, tải lại quote và xóa lựa chọn. Không suy tỷ lệ từ max_discount/max_points: selection bằng maximum dùng trực tiếp max_discount, selection khác chờ GET amount_paid trước nút tiếp tục. Auto-open vẫn chỉ new 201 + GET đã xác minh + cùng visible route/auth + đúng số tiền đã hiển thị + URL còn hạn; 0 điểm giữ luồng cũ. Stable UUID/body, 409 pending/recovery, hạn link và status polling giữ nguyên.

Đã đọc source/tests trước implementation; áp dụng khái niệm, không sao chép source, thêm dependency hoặc chạy code ngoài:

| Nguồn ghim / license | Fit, dependencies, maintainability | Áp dụng / tradeoff / security |
| --- | --- | --- |
| [Dio cancel_token.dart](https://github.com/cfug/dio/blob/f1bef462289b40992d625d4eb2a2f42321217573/dio/lib/src/cancel_token.dart), [cancel tests](https://github.com/cfug/dio/blob/f1bef462289b40992d625d4eb2a2f42321217573/dio/test/cancel_token_test.dart), MIT | Dio 5.9.2 đã khóa; cancel trước/interceptor/nhiều request, dùng lại DriverApiSession và shared refresh | Token riêng cho read, hủy I/O khi mất visibility/auth. Transport cancel không đủ bảo đảm state nếu response đã về; vẫn cần identity/scope guards. Không đưa Bearer vào widget hoặc client riêng. |
| [Riverpod ref.dart](https://github.com/rrousselGit/riverpod/blob/cca264d8d6eeacfd0e650f89c8c1c3017ae4c75c/packages/riverpod/lib/src/core/ref.dart), [ref tests](https://github.com/rrousselGit/riverpod/blob/cca264d8d6eeacfd0e650f89c8c1c3017ae4c75c/packages/riverpod/test/src/core/ref_test.dart), MIT | Riverpod 3.4.3 đã khóa; onDispose/mounted/exists có sẵn, không thêm cơ chế lifecycle ngoài | Scoped repo/controller thay coupling balance với Payments controller: không kéo UUID/payment state vào màn chỉ đọc; đổi lại thêm interface nhỏ. `mounted` không hủy transport; onDispose + captured scope/request, visibility và notifier hiện tại vẫn bắt buộc. Server tiếp tục kiểm ownership. |

Lịch sử và điểm sắp hết hạn chờ API T149; đảo điểm khi sửa/hoàn phiên còn thiếu nghiệp vụ backend riêng. T149 chỉ bổ sung route riêng xem số dư/lịch sử/điểm sắp hết hạn, không hứa fields lots/reserved. Quote không reserve điểm; mô hình reserved chỉ dùng trong legacy test fixtures; các diagram CD-2/SD-2b/SD-2e là nghiệp vụ backend, không được suy thành endpoint mới. Statement `earned_points` hiện có giữ nguyên authoritative; không tính earn hoặc rounding. Local verification: 21 file format sạch, analyze sạch, 30 focused + 8 vehicle regression và 228 full pass; capture confirmation 4/4 (32 PNG) review đạt; Android debug offline build thành công (1m 2s). Xem [screens](screens.md) và README cho paths/logs; fixture/build không chứng minh authenticated read staging/device/emulator/iOS/NFR. Các kiểm đó chưa thực hiện. Guide T145 ngày 19/11 nêu giới hạn VNPay staging/T140, chưa được xác minh lại.

## T96 — bốn chế độ, Stitch ZIP (5), 19/11

Extension giữ `Screen → Controller → Domain repository ← API adapter`, WF01 `StartRequest(scope, connectorId, vehicleId, mode, limitValue?, key)` và enum `autoFull/timed/energy/cost`. `ApiChargeStartRepository` chuyển đúng shape §17 sang `full/timed/energy_kwh/amount_vnd`; full bỏ trường limit. Integer dương trong miền JS an toàn, cap 0 hợp lệ nhưng không Apply; cap khác mode/số sai kiểu/mode trả về mâu thuẫn là uncertain. `maxLimitValue` có đơn vị của request. Energy 0.13 không có các field 0.14 vẫn được đọc; chỉ thiếu field mới được xem là legacy, null/lạ không được coi là mode hợp lệ.

`ChargeStartDraftController` giữ mode/input theo `DiscoverySession` và connector, reset khi auth/xe/cổng đổi. Attempt giữ draft đã gửi để `edit()` khôi phục sau kết quả từ chối/cap; chỉ cùng scope, xe, connector, không busy và chưa effect. `clear()` giữ hành vi quét lại. `acceptLimit` giữ mode và tạo key mới, `resend` dùng chính request bất biến. `pauseStatusReads()` hủy GET qua token và bỏ kết quả đã mất quyền hiển thị; POST đang chờ vẫn giữ key và kết quả cho recovery.

`QrConnectScreen` dùng `listenManual` để lập lịch điều hướng sau frame. Đích chỉ lấy từ attempt đã xác nhận; route/mounted/foreground/scope/vehicle/attempt được đối chiếu lần nữa ngay trước `go('/charge-session')`. Xác nhận ở background được giữ chờ resume khi vẫn ở QR; rời route xóa chuyển màn đang chờ. Listener không tự chạy lại với snapshot đã started khi QR được tạo lại sau Back. Lối mở lại chỉ phục vụ phiên đã biết. Không HTTP trong widget hoặc thay router global.

`ChargeProgress` bổ sung `billingMode?`, `limitValue?` (null/phút/Wh/VND), `elapsedSeconds?`, `costEstimateVnd?`, `ChargeCostQuality(exact,interpolated,unknown)` và `ChargeCostClock(cp,cpOffset,csms)?`; `estimatedCostVnd` vẫn là maximum riêng. Adapter kiểm integer/timestamp, bảo toàn unknown và không dùng maximum làm money progress. `withStartContext` chỉ bổ sung mode/target khi field billing_mode thiếu và controller đã có StartRequest của đích xác nhận. Mode trả về khác mode/limit request không ghi đè progress đã biết. Không dùng điện thoại làm đồng hồ cutoff hoặc tính tiền. GET statement vẫn chỉ sau chốt meter + closed/reconciled + posted, cùng principal/session.

Nguồn code/tests được ghim theo commit ở bảng dưới; API public đã đối chiếu với cache khóa Riverpod 3.4.3/go_router 16.3.0. Áp dụng khái niệm lifecycle/navigation vào code PowerMe, không sao chép source hoặc thêm dependency:

| Nguồn, giấy phép | Fit, dependencies, maintainability | Cách áp dụng và tradeoff/security |
| --- | --- | --- |
| [Riverpod widget_ref.dart](https://github.com/rrousselGit/riverpod/blob/cca264d8d6eeacfd0e650f89c8c1c3017ae4c75c/packages/flutter_riverpod/lib/src/core/widget_ref.dart), MIT | Có sẵn; listenManual dành cho initState, tự đóng subscription khi widget dispose | Listener cục bộ không cần provider/router toàn cục mới. Vẫn cần kiểm scope, route và response muộn; lifecycle thư viện không thay quyền sở hữu server. |
| [go_router router.dart](https://github.com/flutter/packages/blob/b16aef16bc4fe24dbcadf081cf139f6edfe6750d/packages/go_router/lib/src/router.dart), [router tests](https://github.com/flutter/packages/blob/b16aef16bc4fe24dbcadf081cf139f6edfe6750d/packages/go_router/test/go_router_test.dart), BSD-3-Clause | Có sẵn; API go/pushReplacement và stack được maintained trong Flutter packages | `go` dùng route shell hiện hành, Back fallback QR đã có. Tránh giữ pending screen như bước phải bấm tiếp. State attempt sống ngoài route; URL không cung cấp session tùy ý và không bypass auth guard. |

Stitch HTML/PNG chỉ làm visual reference read-only ở `.cache/stitch-charge-modes-5`; không chạy script/timer/random của HTML, không tải font/ảnh ngoài hoặc thêm WebView. Sai khác nghiệp vụ và evidence ở design-system/README; diagrams/root docs/backend giữ nguyên.

**Đọc bắt buộc trước coding**, cùng [screen/function requirements](screens.md). File này là canonical reference kiến trúc mobile. README là cách chạy; `mb-01-foundation.md` là record nghiên cứu/baseline cũ, không được ghi đè reference này.

## Authority và cách dùng

Đọc nguyên [PKG-3_mobile](../../../diagrams/report4/package/PKG-3/PKG-3.puml), [WF01-class](../../../diagrams/report4/class/CD-1/CD-1.puml) và [WF01-seq](../../../diagrams/report4/sequence/SD-1a/SD-1a.puml), sau đó matching [SRS](../../../docs/requirements/report3-srs.md) / [registration v1.3 candidate](../../../docs/requirements/registration-form-v1.3.md). Không sửa diagram theo code hoặc copy policy từ app cũ. Mỗi slice ghi view/FR/UC/BR/NFR, class/signature/package tác động, dependency/DEC, expected states/test trước implementation; cập nhật tiến độ trong screens.md sau kiểm.

PKG-3 là hướng phụ thuộc; WF01 là logical class design của Stations/Charging, không phải toàn bộ UML Profile/Payments. ProfileRepository/ProfileController là project-specific adapter/controller phục vụ slice account, không giả là class có trong WF01. Nếu cần mở rộng model để render detail, ghi field bổ sung rõ thay vì thay tên/signature class nguồn. Không tạo stub 8 feature hoặc fake generated DTO chỉ để đủ tầng.

## Package đúng PKG-3

| Package diagram | Folder / trách nhiệm | Phụ thuộc công khai |
| --- | --- | --- |
| App composition / router | `lib/app`, `app/composition`: ProviderScope, chọn adapter/store/scope, go_router, lifecycle | Wire features/API/realtime; không business policy |
| Auth | `features/auth/{domain,application,presentation,data}` khi cần; login/consent; `domain/auth_scope.dart` | Public AuthScope cho Stations/Charging; credential chỉ auth adapter |
| Profile | `features/profile`: own driver/vehicle, selected vehicle/compatibility | Stations/Charging đọc model/state public; không import Profile data |
| Stations | `features/stations`: discovery, detail, suggestions | Public Profile vehicle + AuthScope + StationRepository; Charging/Support nhận connector reference public |
| Charging | `features/charging`: command/session/progress | Profile vehicle, Stations connector, Payments credit; interface/realtime |
| Payments | `features/payments`: credit/top-up | Loyalty public contracts; cùng backend WP2/WP5, không API WP5 riêng |
| History | `features/history`: statement/invoice/ledger | Authorized business API, không tự suy financial truth |
| Loyalty | `features/loyalty`: points/redeem/expiry/reversal | Business API; không tính rate tại UI |
| Support | `features/support`: fault report | Stations connector public; saved acknowledgement |
| Shared UI | `lib/core/{theme,widgets,l10n}` | Theme/widgets/formatters; không repository/DTO/HTTP/OCPP |
| API adapter | `features/<feature>/data` khi tích hợp | Implements domain interface, map committed WP2 OpenAPI; client chỉ business API |
| Realtime adapter | Chưa triển khai; place khi slice session cần | SessionRealtimeAdapter.watch/close; không direct OCPP |

Nguồn backend PKG-3: WP2 CSMS, WP4 ranking, WP5 money/points. Theo **candidate v1.3 26/10 chưa duyệt**: WP2 status/time-left, WP4 suggestion/RQ2. Không gộp status/time-left vào WP4 theo guide cũ hoặc gọi candidate đã approved.

```text
lib/
  app/                    # root/router
    composition/          # adapter/store/scope selection
  core/theme/ widgets/ l10n/
  features/<feature>/
    domain/               # Dart thuần: entities/enums/interfaces
    application/          # Riverpod controllers/providers/intent/state
    data/                 # adapter implements interface, no widget import
    presentation/         # render + intent, no mock/DTO/HTTP/policy
  demo/                   # internal local fixture/store only
```

`Screen → Controller → Repository interface ← Adapter`. Composition injects adapter; controller không tạo mock, screen không inline filter dataset. Widget không tính tiền/credit/points/rank; display formatting đơn vị/ICT được phép. Giữ thư mục scaffold rỗng người dùng; không cần tạo class rỗng.

## Exact WF01 class contract

Tên/case Dart enum map ở bảng sau; `Future`/nullable/units phải giữ. Dòng ghi **pending** chưa phải runtime đã có.

| Class | Fields/signatures trong diagram | Status hiện tại |
| --- | --- | --- |
| `StationsController` | `repository: StationRepository`, `scope: AuthScope`; `find(vehicleId: String, query: String): Future<void>`; `suggest(vehicleId: String): Future<void>`; `clear(): void` | Đã kiểm async find/clear/filter, late query/scope generation/current vehicle/dispose guard; suggest chưa hỗ trợ, phải báo unsupported, không trả fake ranking |
| `StationRepository` | `find(vehicleId: String, query: String): Future<List<StationOption>>`; `suggest(vehicleId: String): Future<List<StationOption>>` | Interface có 2 signatures; mock find đọc injected store, vehicle ownership/compatibility; suggest unsupported. `getById(id): Station?` là extension read-only cho detail local, không endpoint WP2 giả |
| `StationOption` | `connectorId: String`, `status: StationStatus`, `updatedAt: DateTime`, `rank: int?`, `estimatedTariffVndPerKwh: int?`, `etaSeconds: int?`, `waitingSeconds: int?`, `suggestionReason: String?` | Có domain model; optional values giữ null. `station: Station` là field bổ sung grouping/detail; không thay connector identity |
| `AuthScope` | `principalId: String`, `generation: int` | Value object Dart; fixed local scope injected để test guard; **không phải auth/login** |
| `ChargingController` | `repository`, `scope`, `session: SessionSnapshot?`, `command: CommandOutcome?`; `start(request): Future<void>`, `stop(sessionId,key): Future<void>`, `resync(sessionId): Future<void>`, `recover(key): Future<void>`, `apply(snapshot): void`, private `isCurrent(snapshot): bool`, `dispose(): void` | Pending toàn bộ; không shell UI giả |
| `ChargingRepository` | `start(StartRequest): Future<CommandOutcome>`; `stop(sessionId:String,key:String): Future<CommandOutcome>`; `outcome(key:String): Future<CommandOutcome>`; `snapshot(sessionId:String): Future<SessionSnapshot>`; `watch(sessionId:String): Stream<SessionSnapshot>` | Pending |
| `ApiStationRepository` | `scope: AuthScope`; same `find` / `suggest` as StationRepository | Pending WP2 OpenAPI, không fallback API failure sang mock |
| `ApiChargingRepository` | `scope: AuthScope`, `realtime: SessionRealtimeAdapter`; same start/stop/outcome/snapshot/watch as ChargingRepository | Pending |
| `SessionRealtimeAdapter` | `watch(scope: AuthScope,sessionId:String): Stream<SessionSnapshot>`; `close(): Future<void>` | Pending, không claim local stream đã có |
| `StartRequest` | `scope:AuthScope`, `connectorId:String`, `vehicleId:String`, `mode:ChargingMode`, `limitValue:int?`, `key:String` | Pending; limit có unit theo mode; key principal-scoped/stable |
| `CommandOutcome` | `scope`, `commandId:String?`, `requestKey:String`, `status:CommandState`, `sessionId:String?`, `reasonCode:String?`, `version:int` | Pending; accepted là receipt, không effect |
| `SessionSnapshot` | `scope`, `sessionId:String`, `version:int`, `observedAt:DateTime`, `state:SessionState`, `settlement:SettlementState`, `energyWh:int?`, `estimatedCostVnd:int?`, `availableCreditVnd:int?`, `socPercent:int?`, `elapsedSeconds:int?`, `connectionState:ConnectionState`, `paymentMode:PaymentMode`, `quality:DataQuality`, `statement:Statement?` | Pending; không gom connection/quality/settlement vào lifecycle |
| `Statement` | `scope`, `sessionId:String`, `version:int`, `debitVnd:int`, `balanceVnd:int`, `earnedPoints:int` | Pending; session statement khác top-up invoice |

Station/StationConnector hiện là model hỗ trợ UI ngoài logical WF01: name/address/VinFast-only/connector type/powerW/quality; không nguồn policy mới. **Mỗi connector có own status + updatedAt/quality**; find trả option từng connector compatible; application StationListing nhóm station, đếm available observed từ các options, không suy từ connector đầu tiên. Mixed busy-first/free-second được test. Compatibility theo selected vehicle, không cùng CCS2 là đủ cho mọi provider restriction. BR-P03 override non-VinFast cần riêng slice nếu chưa làm; ghi pending, không âm thầm bypass.

## Exact enums / mapping

| UML | Dart / wire mapping |
| --- | --- |
| StationStatus: Available, In use, Freeing soon, Unavailable, Offline | `available`, `inUse`, `freeingSoon`, `unavailable`, `offline`; không status thứ sáu cho stale |
| SessionState | `pending, active, paused, stopping, closed, reconciled, orphaned, review, failed, unknown` |
| SettlementState | `pending, posted, review, notApplicable, unknown` |
| CommandState | `requested, accepted, rejected, unknown` |
| ChargingMode | `autoFull, timed, energy, cost` |
| ConnectionState | `online, offline, unknown` |
| PaymentMode | wire `csms_billed, station_wallet, free, unattributed, unknown`; Dart camelCase map ở data adapter khi triển khai |
| DataQuality | `observed, stale, unknown`; shared metadata type, không đồng nghĩa trụ offline |

Chỉ Stations/quality enums đã được thêm trong slice discovery; các enum Charging là contract pending, không claim file đã tồn tại. UTC lưu/ICT hiển thị; integer VND/Wh/W/seconds. Unknown nullable không render thành 0, không cumulative summing. Power UI kW chỉ formatting từ W, không financial calculation.

## Extension bản đồ UI — 30/10

Yêu cầu trực tiếp mới: Discover `/` mở bản đồ trước; chạm pin → thẻ trạm → preview đường đi, hoặc Gợi ý → nhập pin/target → kết quả → đường đi trong app. Chỉ local UI, không đổi backend/shared diagram hoặc tuyên bố thêm routing engine. Đây là extension Stations trong PKG-3; giữ nguyên chữ ký `StationRepository.find/suggest` và các controller WF01 hiện có.

- Domain thuần Dart `station_route.dart`: `MapPoint`, `MapRoad`, `RoadMapScene`, `RoadRoute`; enums `TrafficLevel(clear,slow,unknown)` và `RouteReachability(reachable,insufficient,unknown)`. Điểm là tọa độ tương đối trên sơ đồ, không latitude/longitude. Distance integer m, travel/delay integer seconds, pin nullable percent, timestamp UTC. `StationOption.roadRoute?` bổ sung metadata hiển thị; không thay station/connector/session enums.
- Optional capability `StationRouteRepository.mapScene` và `route(vehicleId, stationId, battery): Future<RoadRoute?>` do adapter Stations thực hiện. Adapter không hỗ trợ/route thiếu → null/unavailable; không đường nối thẳng tự sinh. `roadMapSceneProvider` chọn capability từ repository đã inject. Không tạo mock tại controller/widget hoặc thêm dependency.
- `StationRouteController` giữ station selection, loading/requested/error/route; request sequence + captured auth generation/current vehicle + mounted loại response muộn. Select/clear/auth/vehicle/repository change invalidate route cũ. `RoadMapCanvas` chỉ project tọa độ để paint và nhận select/pan/zoom; `RouteSummary` chỉ format/render. Không tính khoảng cách địa lý, traffic, pin, ranking hoặc tiền trong widget.
- MockStationRepository cung cấp scene/tuyến theo fixture của từng trạm, ETA có delay, traffic segments, battery-use fixture và kiểm scope/vehicle. Đây không là mô hình tiêu hao hoặc routing được kiểm chứng; adapter tương lai phải trả dữ liệu từ business service. Route không có battery/model thì giữ unknown; không đổi null thành 0. Battery phần trăm chỉ dùng cho request, không lưu history.
- `SuggestionMode.nearest` là **extension UI theo yêu cầu trực tiếp**, adapter fixture xếp theo khoảng cách đường bộ của các trạm phù hợp; `fastest` giữ tổng travel + wait + charge, `cheapest` giữ cost. UI không sort/rank. `SuggestionState.batteryPercent` giữ input của lượt search đã trả kết quả; nút đường đi dùng giá trị đó, không dùng nội dung field mới sửa sau search.
- Existing ShellRoute vẫn ba tab. Suggestions route đọc riêng `mode=nearest` enum allowlist; kết quả gọi controller rồi về `/`, không mở URL bên ngoài. State route scoped giữ khi chuyển tab, camera transform cục bộ có thể reset. Detail/start/hold/manual code/credit/profile/history vẫn đến được, không start/hold tự động khi xem map.
- SRS §3.7 cho phép fallback khoảng cách thẳng/30kmh và handoff Navigate sang map app. **Yêu cầu trực tiếp 30/10 ghi đè chỉ cho UI slice này**: preview nội bộ theo đường bộ, không fallback đường chim bay; thiếu road route thì unavailable. Shared SRS/contract/backend chưa thay đổi, provider còn chưa chọn; không coi UI là FR-21/NFR nghiệm thu.

Research/pinned sources, comparison/license/adaptation: [map UI research](map-first-research.md). Không key GPS/maps/provider, network hoặc SDK bản đồ thật; không turn-by-turn/live traffic. Bản đồ local không bảo đảm vị trí/đường thực ngoài đời.

## Composition / trạng thái hiện tại

### 30/10 — ba tab, không đổi lifecycle nghiệp vụ

`ShellRoute` hiện có chứa `/` (Discover), `/charging` (Charging), `/profile` (Account). Cùng một `_PrivatePage`/auth-generation guard bao quanh shell; form/detail/checkout vẫn là route riêng. Tap tab chỉ `go` sang route, tap tab đang chọn là no-op. Không gọi start/stop/restore/recover hoặc tạo ProviderScope trong shell. ChargingController là NotifierProvider giữ sống theo scope hiện có: stream tiếp tục khi sang tab khác, logout/switch scope vẫn cancel/clear; không thêm lifecycle/subscription trong ActiveSessionScreen. View Phiên sạc bỏ back và link “Về tìm trạm”, dùng bottom nav để chuyển.

Giữ ShellRoute thay StatefulShellRoute/indexed stack: đã đủ ba đích cấp cao và state nghiệp vụ nằm ngoài widget; tránh giữ thêm ba navigator/stack và thay cả router. Đánh đổi: scroll/map toggle cục bộ của Home có thể reset khi chuyển tab; query/filter và phiên/lệnh vẫn do scoped controller quản lý. Không cam kết khôi phục qua process restart hoặc backend trước khi có tích hợp.

Research trước sửa: đọc source [ShellRoute example](https://github.com/flutter/packages/blob/9ec29b6d23e79e8cb83a29ad29311c903d7cd07d/packages/go_router/example/lib/shell_route.dart), [test chuyển tab/detail/back](https://github.com/flutter/packages/blob/9ec29b6d23e79e8cb83a29ad29311c903d7cd07d/packages/go_router/example/test/shell_route_test.dart) và phần GoRoute/navigator-key trong [route.dart](https://github.com/flutter/packages/blob/9ec29b6d23e79e8cb83a29ad29311c903d7cd07d/packages/go_router/lib/src/route.dart). Commit `9ec29b6d23e79e8cb83a29ad29311c903d7cd07d`, go_router 16.3.0 đã lock; Flutter packages chính chủ, BSD-3-Clause ([license](https://github.com/flutter/packages/blob/9ec29b6d23e79e8cb83a29ad29311c903d7cd07d/packages/go_router/LICENSE), notice local giữ nguyên). Áp dụng mô hình shell chứa navigator + path-selected tab, viết code/test riêng theo PowerMe; không copy nguyên example, chạy code nguồn hay thêm dependency. Route guard không thay ownership/authorization server. Test upstream dùng `example/test/shell_route_test.dart`; đường dẫn `test/shell_route_test.dart` thử trước trả 404 nên không dùng làm bằng chứng.

### Historical snapshot — groups 2–4 local implementation, 29/10

- Exact WF01 ChargingController/ChargingRepository/StartRequest/CommandOutcome/SessionSnapshot/Statement and typed enums now exist. Controller owns prepare/start/stop/resync/recover/apply/dispose, scope/session/version guards and subscription lifecycle. `ChargingPreparation.preview/current`, StartPreview, connectorLabel, stopReason, pauseCause and tariff segments are local extensions. `statementProvider` resolves owned snapshots in the application layer; screens do not call adapters directly.
- StationsController.suggest calls StationRepository.suggest. The optional StationSuggestionPreferences interface supplies fixture battery/target/mode settings; SuggestionController orchestrates it. StationActionsRepository plus ReservationController handle canonical QR/manual resolution, quote/hold/cancel/expiry/void. SupportController handles stable-key saved acknowledgments; its label provider uses public station metadata to show a human connector label.
- PaymentsController → PaymentsRepository owns credit/order/checkout/query/closure request. HistoryRepository and LoyaltyRepository expose owned HistorySnapshot/TopUpOrder and LoyaltySnapshot/PointLot/PointMovement through scoped application providers. These are PKG-3 feature extensions, not classes falsely attributed to WF01 UML. Top-up, settlement and invoice states remain distinct.
- Composition selects mock adapters and shared in-memory stores, with separate clock-driven charging/payment engines under `lib/demo`. Widgets submit intent and render snapshots; repository queries do not run the engines. Local streams and timers are fixtures, **not SessionRealtimeAdapter/Socket.IO, APIs, Unity or OCPP integration**. ApiStationRepository, ApiChargingRepository and the real realtime adapter remain pending. No generated WP2 contract or endpoint was invented.
- Command acceptance does not set active; unknown keeps its original key. Local engines confirm active/closed/reconciled and separate verified/posted/invoice states. A stopped/failed intent releases its connector; authoritative settlement controls debit/statement/earn. UI shows pending settlement only for closed/reconciled/review states. Shared stores enforce once-only ledger and point references; real server transactions/authorization are still required.

Final evidence and limitations are in README; the earlier pending rows describe the original baseline only. No shared diagrams changed.

### Historical snapshot — group 1 extension, 29/10

- `AuthRepository.restore(): Future<String?>`, `signIn(email,password): Future<String>`, `register(Registration): Future<String>`, `signOut(): void`; `AuthController` owns restoring/busy/failure/scope and monotonically increasing generation. Repository does not create auth scope or navigate. Mock auth validates in-memory accounts, atomically stores registration/consent and revokes pending work on logout. No real restore/refresh/secure storage/API auth.
- `Vehicle(id,brand,model,connectors)`, derived `isVinFast`; `DriverProfile` holds owned vehicles, selected ID, email/name/language and revision. Empty selected vehicle is explicit. `ProfileState(profile,busy,failure)` wraps view state. `ProfileRepository` adds async `updateName(name,revision)`, `saveVehicle(draft,id?,revision)`, `removeVehicle(id,revision)`, `selectVehicle(id,revision)` returning `DriverProfile`; read/language remain synchronous local operations. This is project-specific PKG-3 work, not an invented WF01 class signature or WP2 endpoint.
- Composition binds store/adapters to `AuthScope`; `localScopeProvider` is an alias of public `authScopeProvider`. Private providers rebuild on scope change; adapters check principal/generation before reads/writes. Controllers guard pending responses with captured scope/request/dispose. Mutations enforce expected revision and owned IDs; local UI suppresses duplicate submit. Name/language changes do not reset station search; selected vehicle or connector changes refetch compatibility.
- Stable GoRouter refreshed from auth state; `/loading` precedes private views, login/register are public, only an allowlisted station path can resume after login. Private subtree keyed by principal/generation clears widget state. Routes add `/profile/edit`, `/vehicles/new`, `/vehicles/:id/edit`; query strings/external URLs never execute. Logout clears auth and adapter access immediately; real server authorization remains required.
- Consent receipt `powerme-consent-local-v1` + UTC time and eight-character password minimum are mock fixtures pending product/WP2 policy. No shared diagrams changed; existing enum extensions remain authoritative for app code. No dependencies added.

Evidence: 18 regression tests and one nine-image preview capture pass, analyzer clean; [research/trace](auth-profile-slice.md). No API/device/gateway/NFR certification.

Widget test và công cụ chụp ảnh dùng `DriverAppTestHarness → ProviderScope → PowerMeApp/GoRouter`. Harness và `FakeAuthRepository` nằm trong `test/support`. Một store dùng chung dữ liệu mock cho Profile, Stations, Charging và Payments trong các test tương ứng.

Profile language trong harness chỉ dùng custom app copy, chưa có MaterialApp.locale/delegates/persistence. Xem mục T96 bên dưới cho composition dùng Driver API.

## Guard / checks bắt buộc theo ranh giới

| Boundary | Guard | Evidence cần có |
| --- | --- | --- |
| Search | Request sequence + captured scope principal/generation + current vehicle; discard late responses; clear invalidate outstanding | Query A chậm sau B không overwrite; scope generation đổi giữa request bỏ response; vehicle switch refetch; dispose không write |
| Auth/private data (pending) | Mỗi login kể cả cùng principal generation mới; hủy requests/subscriptions, clear caches; route chờ restore | A→logout→B/cùng A đăng nhập lại, late refresh/event không phục hồi A; ownership API reject |
| Snapshot/events (pending) | principal/generation/session/version + authoritative resync gap/reconnect/foreground | Duplicate/out-of-order/gap; stale retained timestamp, unknown metrics; stream close |
| Commands/money (pending) | Stable keys, accepted≠effect, unknown≠failed; return≠paid; ledger server-owned | Retry same key; duplicate close/IPN; late verified payment; station_wallet/unattributed no auto-debit/earn |
| UI | Injected repo, loading/empty/error/retry, 5 statuses/update/quality, no unimplemented CTA | Search/filter/detail/account/language; no technical labels; focus/48px; 320px/200% Việt/Anh; preview correct fonts/image decoded |

Format/analyze/Flutter tests/web build chạy trực tiếp **nested `powerme/apps/mobile`**, TMP/TEMP ở E:/Project/PowerMe/.review. Không chạy outer checker trỏ standalone app cũ. Tests fixture không chứng minh device/backend/NFR. Sau mỗi slice cập nhật actual results README và status screens.md; docs không tự cho phép commit/push/deploy/real money.

## T96 discovery — 13/11

Review quyền vị trí: `DiscoveryContext` chỉ lưu điểm đi sau thao tác đồng ý, hủy cập nhật điểm đi cũ khi bỏ điểm, đổi xe hoặc tài khoản. `discoverySearchProvider` đối chiếu điểm đi với context và truyền quyền gửi PowerMe xuống repository. `StationDiscoveryRepository` yêu cầu `consentToVietmap` riêng cho tìm địa chỉ, lấy tọa độ từ địa chỉ và xem tuyến. Adapter chặn trước transport nếu chưa đồng ý. Quyền gửi Vietmap cho gợi ý vẫn gắn với điểm đi, bộ lọc và mức pin đã gửi. Client chỉ đóng gói hai config công khai, trong đó key Vietmap chỉ dùng cho Tilemap.

- Các màn Stitch của T96 dùng chung thành phần trình bày trong Stations. Bản đồ và danh sách đọc cùng một `DiscoverySearch`; chế độ hiển thị là state cục bộ. Xóa từ khóa giữ bộ lọc và về trang đầu. Bản đồ dùng tâm mặc định của app khi chưa có kết quả hoặc điểm đi. Tâm bản đồ chỉ dùng để hiển thị, không cấp tọa độ cho search, suggest hoặc route.

- `ApiApp` ghép `ApiStationRepository` vào `StationRepository`, thêm capability `StationDiscoveryRepository` cho trang kết quả, smart, địa chỉ và route. Chữ ký WF01 cho fixture vẫn giữ. `DriverApiSession.readForVehicle` dùng phiên Bearer hiện tại, kiểm xe thuộc snapshot `/me` và dùng lại refresh GET một lần cùng cancel khi phiên kết thúc. CSMS kiểm quyền sở hữu và tính tương thích. API mode mở Tài khoản/Thêm xe, Khám phá, gợi ý và chi tiết. Các provider fixture không được ghép vào ApiApp.
- `DiscoverySession` khóa provider request theo scope và ID xe mặc định. Khóa search còn có query, trang, bộ lọc, origin và SoC/target. Response cũ không thay kết quả hiện tại. Scope/xe đổi sẽ bỏ adapter/cache, lựa chọn và điểm đi. Chọn địa chỉ hoặc lấy vị trí có guard riêng cho lần yêu cầu. Detail snapshot đến từ kết quả người dùng chọn trong phiên hiện tại. Chưa có endpoint detail độc lập.
- `StationSearchPage` giữ các trạm theo thứ tự server. `StationSearchHit.bestConnector` trỏ bằng ID chuỗi opaque, phân biệt các trụ có cùng số cổng. Timestamp, công suất, địa chỉ và tọa độ có thể null. Chỉ trạng thái `available_now` từ backend được đếm là khả dụng. `DataQuality` và trạng thái unknown hiển thị riêng.
- `ApiSuggestionsScreen` hỏi pin hiện tại (không bắt buộc) và kiểm số hữu hạn từ 0% đến 100%, chấp nhận dấu phẩy thập phân. `SmartSearchInput.target` luôn dùng mốc nội bộ 80% trên màn này. Khi bỏ trống hoặc nhập từ 80% trở lên, adapter bỏ `soc_percent` để nhận danh sách trạm phù hợp và vẫn có thể gửi điểm đi cho CSMS. Lý do thiếu ước tính dựa trên lần gửi gần nhất. Khi pin từ 80% trở lên, màn giữ nguyên số đã nhập.
- Gợi ý hiện thông báo Vietmap khi có điểm đi và pin hợp lệ dưới 80%. App chỉ gửi `location_consent=true` sau khi tài xế bấm **Xem gợi ý** với hai điều kiện đó. Đổi điểm đi hoặc bộ lọc hủy xác nhận cũ. Thử lại dùng truy vấn đã gửi. Adapter đọc `ranking_source` và `road_estimate` nullable. Thẻ chỉ hiện km đường bộ và thời gian Vietmap khi nguồn là `vietmap_route` hoặc đã lấy tuyến riêng cho trạm đó. Brief tiếp tục dùng cho thứ tự dự phòng.
- `DiscoveryRoads` dùng chung tuyến đã lấy giữa thẻ trạm và chi tiết, theo tài khoản, xe, điểm đi, trạm và bộ lọc. Thẻ xin xác nhận trước mỗi yêu cầu tuyến mới. Đổi điểm đi hoặc phiên hủy yêu cầu và bỏ cache cũ.
- Shell dùng ba tab **Khám phá / Quét QR / Tài khoản** ở cả hai composition. API vào `/discover` sau đăng nhập hoặc đăng ký. Nút **Gợi ý** trong Khám phá mở `/suggestions`.
- `VietmapSurface` dùng pin từ tọa độ thật, điểm đi đã cấp phép/chọn và polyline địa lý từ `StationRoadRoute`. Viewport thế giới chỉ dùng để mở map khi chưa có điểm. Scene và `MapPoint` tương đối của fixture giữ trong harness. Nếu có Tile, map tự hiện ở Khám phá và cùng kết quả tuyến sau khi bấm xem đường. Camera fit vào dữ liệu hiện tại. Xem [giới hạn và quy trình smoke](t96-driver-api.md#5-kiểm-thử-tìm-trạm-và-gợi-ý-trên-emulator).
- T96 xem trước tuyến mở rộng `StationRoadRoute` với chỉ dẫn và giao thông tùy chọn. `ApiStationRepository` kiểm khoảng chỉ số theo `LineString`, chấp nhận một điểm cho chỉ dẫn và một điểm chung giữa hai đoạn nối tiếp. Bỏ mảng sai hình dạng hoặc chồng lấn mà vẫn giữ quãng đường và ETA. `RouteMapPreview` chọn chặng trong bộ nhớ, lấy điểm neo từ `startIndex` hợp lệ và chia sẻ biểu tượng hướng rẽ giữa banner với `VietmapSurface`. Trong hàng đợi theo controller/style, surface vẽ viền và dải màu đục bằng `addPolylines`, cập nhật symbol theo chặng và khôi phục khung toàn tuyến khi kết thúc. Chú giải ở trong khung và dùng xám cho đoạn thiếu dữ liệu. Khi bản đồ không khả dụng, nội dung và nút chặng vẫn hoạt động. App dùng ETA và thứ tự gợi ý do server trả.

## Vietmap UI extension — 30/10

Live map composition, foreground location repository/controller, config handling và giới hạn tọa độ được ghi tại [Vietmap setup/research](vietmap-setup.md). Không thay chữ ký StationRepository hoặc sơ đồ WF01; không project mapX/mapY lên bản đồ thật. Mục này ghi lại slice cũ. Widget test vẫn chọn surface Vietmap hoặc sơ đồ thông qua harness.

30/10 — Station.location: MapLocation? là extension thuần Dart cho hai trụ Đông Hòa được người dùng yêu cầu. MockStationRepository.observed giữ location khi map status. VietmapSurface chỉ render trạm có location từ StationsState.stations; canonical stationId qua onSelect gọi controller chọn trạm, dùng sheet/detail/start hiện có. Symbol queue + style epoch + tap listener cleanup quản lý lifecycle native; không thay interface find/suggest hoặc sơ đồ. Camera center không là vị trí GPS. Không vẽ roadRoute tương đối lên Vietmap. Kiểm chứng và giới hạn xem vietmap-setup.md/README.


### 30/10 — QR là tab giữa (yêu cầu trực tiếp)

ShellRoute bổ sung `/scan` cho Quét QR; `/charging` giữ nguyên màn phiên và vẫn chọn tab giữa. `/start` là route xác nhận riêng, không tự start. QR screen dùng QrConnectionController (extension Charging) → StationActionsRepository.resolve đã có → connectorId canonical → StartScreen. Không đổi WF01/class backend hoặc tạo API mới. Nhập tay và camera đi cùng resolver; chỉ chấp nhận mã đã hỗ trợ `station-id/number` hoặc `powerme:connector:station-id/number`, không mở URL tùy ý.

QrConnectionController loại response muộn khi auth/vehicle đổi, chặn duplicate/busy và pending/unknown/session chưa kết thúc. QR screen luôn có shortcut phiên nếu có command/session; không tạo key/start/recover khi vào tab. Camera chỉ mount trên top route `/scan` và foreground; dispose khi mở confirmation/session, đổi tab hoặc xuống nền. Serial release chờ pending permission/start trước stop/dispose. Permission error/retry và nhập tay có sẵn. Permission camera native chỉ sử dụng khi mở tab QR. Dữ liệu charging vẫn local; quét camera không đồng nghĩa tích hợp CSMS.

Dependency được người dùng duyệt: `mobile_scanner` pin 7.4.2 (Dart >=3.7, Flutter >=3.29, phù hợp SDK hiện tại). Research source thực từ archive pub: `lib/src/mobile_scanner.dart`, `mobile_scanner_controller.dart`, `test/mobile_scanner_widget/detect_barcode_test.dart`, `test/mobile_scanner_controller/dispose_test.dart`, pubspec/license. Nguồn: https://github.com/juliansteenbakker/mobile_scanner ; release https://pub.dev/packages/mobile_scanner/versions/7.4.2 . Source master/README chỉ để định hướng, implementation dựa archive 7.4.2; commit archive không cung cấp nên không tự ghi SHA. Chọn scanner thay tự ghép camera+decoder: ít glue native hơn, có QR-only/controller/permission/error; đổi lại thêm MLKit/CameraX và cần device validation. Không thêm gallery/upload/quyền ảnh, không lưu/log raw QR/frame. BSD-3-Clause của Julian Steenbakker, notice đầy đủ giữ THIRD_PARTY_NOTICES.md. Code PowerMe tự viết theo repository/lifecycle hiện có; test fake theo public platform interface để kiểm behavior, không khẳng định device pass.

### T96 — tra mã cổng trong API mode

`QrConnectScreen` dùng camera và form hiện có. API mode gọi `ConnectorLookupController` → `ConnectorLookupRepository.resolve(vehicleId, code)` → `DriverApiSession.readForVehicle`. Adapter trong `ApiApp` dùng Bearer của phiên và xe mặc định từ hồ sơ. Khi scope hoặc xe thay đổi, adapter hủy yêu cầu và controller bỏ phản hồi cũ. Tra mã chỉ đọc và trả tên trạm, mã trụ, số cổng, trạng thái và nhãn báo lỗi khi có. Harness giữ `QrConnectionController` và màn xác nhận riêng.

Dùng lại lifecycle QR của [mobile_scanner 7.4.2](https://github.com/juliansteenbakker/mobile_scanner/releases) (BSD-3-Clause) và GET có query/cancel của [Dio 5.9.2](https://github.com/cfug/dio/tree/main/dio) (MIT), đối chiếu controller/widget tests và `dio_mixin.dart`/`cancel_token_test.dart` từ hai gói khóa. Adapter dùng phiên Driver API sẵn có để tập trung kiểm quyền xe và refresh. Mở URL từ QR sẽ bỏ qua ranh giới này. Không sao chép mã thư viện.

### T96 — bắt đầu sạc từ kết quả QR

Theo PKG-3, panel QR gửi thao tác xác nhận đến `ChargeStartController`. Controller đối chiếu `ResolvedConnector` với kết quả tra cứu và xe mặc định của `AuthScope` hiện tại, sau đó tạo `StartRequest` (mode `ChargingMode.energy`, hạn mức Wh). `ApiApp` ghép `ChargeStartRepository.start(StartRequest)` và `read(StartRequest)` với `ApiChargeStartRepository`. Cả hai trả `ChargeStartSnapshot` từ Driver API.

`DriverApiSession` giữ Bearer và cancel theo phiên. POST dùng cùng body/key nếu 401 cần refresh một lần. Controller giữ một yêu cầu bất biến theo auth generation trong bộ nhớ, kể cả khi đổi tab hoặc xe mặc định. Xác nhận hạn mức mới chỉ áp dụng cho xe ban đầu. Đăng xuất xóa yêu cầu và loại phản hồi cũ. Khi QR đang hiện và app ở foreground, panel tự đọc trạng thái yêu cầu theo key mỗi 1,5 giây trong 135 giây đầu, sau đó mỗi 5 giây, với tối đa một lần đọc đang chờ. Khi có `session_id` và `effect_confirmed: true`, QR chuyển sang đọc progress mỗi 5 giây để theo dõi kết thúc phiên. Chỉ progress từ backend khớp phiên đã xác nhận và `AuthScope` hiện tại, có chỉ số chốt và trạng thái `closed`, `reconciled`, `review` hoặc `failed`, mới xác nhận kết thúc. Màn Theo dõi phiên giữ bảng kê đã tải cho đến khi tài xế rời màn. **Về Quét QR** hoặc Back từ màn phiên mở máy quét mới khi đã xác nhận kết thúc, còn phiên đang hoạt động hoặc chưa xác định vẫn giữ khóa yêu cầu. Snapshot sai intent, cũ hơn hoặc mâu thuẫn không thay thế trạng thái đã biết. Trạng thái phiên xác nhận có thể đổi cùng version của intent. Xem [hợp đồng, nghiên cứu và kiểm thử](t96-driver-api.md#7-bắt-đầu-sạc-từ-qr).

### T96 — theo dõi phiên và bảng kê

`/charge-session` lấy đích từ yêu cầu QR đã xác nhận thuộc `AuthScope` hiện tại. `ChargeSessionController` dùng `ChargeSessionRepository.progress(target)` và `statement(target)`. `ApiApp` ghép adapter qua `DriverApiSession` sẵn có. Adapter chỉ nhận ID phiên thập phân dương trong miền số nguyên an toàn BE-22 và đối chiếu ID trả về. Bảng kê còn phải khớp principal.

`ChargeProgress` và `PostedChargeStatement` đọc hợp đồng BE-22 và dùng lại `SessionState`, `SettlementState`, `ConnectionState` và `DataQuality`. Progress dùng `updated_at` thay cho version vì API không có version. Cùng timestamp vẫn có thể chứa số đo mới. Số dư, SoC và thời gian còn lại nằm ngoài dữ liệu hiển thị của BE-22. Controller dừng/hủy I/O khi rời màn, ra nền hoặc đổi scope. Chuyển từ poll sang đọc bảng kê khi progress vừa xác nhận chỉ số chốt, trạng thái đã dừng/đối soát và quyết toán `posted`. Màn QR vẫn dùng luồng kiểm tra yêu cầu bắt đầu khi cần mở lại thao tác quét. Xem [hợp đồng và kiểm thử](t96-driver-api.md#8-theo-dõi-phiên-và-bảng-kê).

## T96 slice 1 — API mode

`main.dart → ApiConfig.load(rootBundle) → ApiApp`. Composition đọc `API_BASE_URL` và `API_CONSENT_VERSION` tùy chọn từ `config/api.local.json`. Debug chỉ cho HTTP tới host tunnel được phép, profile/release yêu cầu HTTPS. Cấu hình thiếu hoặc không hợp lệ mở màn hình lỗi kết nối. `lib/main.dart` là entrypoint của app. Xem [lệnh chạy và điều kiện backend](t96-driver-api.md).

`ApiApp` injects `ApiAuthRepository` và `ApiProfileRepository` vào Riverpod. Hai adapter chia sẻ `DriverApiSession` với Dio và DTO `/me` ở `core/api`. `AuthRepository` giữ nguyên signatures; optional `AuthSessionEvents` báo hết phiên hoặc bị chặn để `AuthController` xóa scope. `ProfileRepository.read()` đọc snapshot đã bootstrap sau auth; optional `RefreshableProfileRepository.refresh()` đọc lại cùng phiên. `ProfileController` giữ guard scope/request khi nhận kết quả. Xem [hợp đồng, nghiên cứu và retest](t96-driver-api.md).

## T96 slice 2 — quản lý xe

- API router mở `/profile`, `/vehicles`, `/vehicles/new`, `/vehicles/:id` và `/vehicles/:id/manage` cho hồ sơ đã đăng nhập. Chi tiết và quản lý đọc xe thuộc snapshot `/me`. `VehicleManagementRepository.listModels/addVehicle` dùng ID chuỗi. `ApiProfileRepository` dùng `selectVehicle/removeVehicle` để đặt mặc định và gỡ theo BE-34.
- `vehicleModelsProvider` theo scope và tự giải phóng khi rời form. `DriverApiSession` dùng chung lần refresh đang chạy cho GET và thao tác xe. POST/PATCH/DELETE xe chỉ gửi lại một lần sau `401 unauthorized` từ bước xác thực trước handler. Đổi phiên hủy I/O và ngăn gửi lại. Sau 201/200/204, app tải `/me` cùng phiên. Lỗi kết nối, 5xx hoặc lỗi tải `/me` không dẫn tới gửi lại thao tác ghi.
- `ProfileController` tuần tự hóa tải hồ sơ và thao tác xe. Mất phản hồi, 404 hoặc lỗi tải `/me` sau khi ghi khóa thao tác tới khi tài xế tải lại thành công. UI hiển thị snapshot cuối và dùng thứ tự/cờ mặc định do server trả. Đối chiếu [BE-34 và hướng dẫn kiểm thử](t96-driver-api.md#4-kiểm-thử-xe-qua-tunnel-api).
- `VehicleCatalog` lọc danh mục đã tải theo hãng và từ khóa không phân biệt hoa thường, giữ thứ tự API. Form giữ ID đã chọn độc lập với bộ lọc và đối chiếu danh mục hiện hành trước khi lưu. `ApiProfileRepository` chuyển thông số nullable từ `DriverVehicleModelResponse` sang `VehicleModel`; form đọc trực tiếp model để hiển thị.
- BE-38 thêm `imageUrl` và `imageCredit` nullable vào `Vehicle` và `VehicleModel`. DTO kiểm kiểu, chấp nhận thiếu trường ở bản API cũ và chỉ chuyển URL HTTPS thuộc Wikimedia theo hợp đồng. `VehiclePhoto` tải trực tiếp qua `Image.network`, tách khỏi Dio có Bearer. Asset mặc định hiển thị khi thiếu URL, đang tải hoặc tải lỗi. Credit được hiển thị nguyên văn cạnh ảnh, gồm preview mẫu xe đã chọn.

## T96 — tín dụng đọc và dừng thủ công

- `ApiApp` ghép `ChargingCreditRepository.summary(scope)` và `transactions(scope, page)` vào Payments qua `ApiChargingCreditRepository`. Hai provider đọc riêng, tự hủy theo màn và theo auth generation. `DriverApiSession` gắn Bearer của đúng principal, dùng cùng cơ chế refresh GET của app. Route riêng `/credit` dùng guard scope và chỉ nhận dữ liệu từ adapter API.
- `ChargeSessionRepository.stop(target, key, recovering:)` trả `ChargeStopOutcome` có kiểu. `ChargeStopController` khóa ý định theo phiên QR đã xác nhận, giữ cùng key khi mất phản hồi và giữ nó khi đổi route. `ChargeSessionController` tiếp tục chạy progress và quyết toán theo hợp đồng đã có. Transport stop dùng token hủy của auth session. Điều kiện cho yêu cầu mới nằm ở trạng thái progress và kết quả lệnh. [Chi tiết contract và nghiên cứu](t96-driver-api.md#9-tín-dụng-sạc-và-dừng-thủ-công).
- Danh sách route preview và hai adapter charging/payments mock được chuyển vào `test/support`. Harness giữ các fixture dùng chung cho start/stop, top-up, loyalty và history. Các fixture vẫn chạy được từ test/capture. Route production và preview dùng chung guard auth.


### T96 — năm tab trong Driver API mode

`ShellRoute` giữ Khám phá / Lịch sử / Sạc / Tín dụng / Tài khoản. Sạc dùng `confirmedChargeSessionProvider` có cùng `AuthScope`: mở `/charge-session` khi có target hoặc `/scan` khi chưa có. Đổi tab không giải phóng target đã dừng. Nút về QR hoặc Back trong màn phiên dùng `releaseFinishedSession` hiện có. Scanner và poller vẫn theo route foreground; các route chi tiết khác vẫn giữ phạm vi trước đó.

Lịch sử dùng cùng ledger provider có phân trang với Tín dụng và chỉ chiếu các dòng `session_debit`. Adapter giữ `session_id` nullable theo BE-22. Bảng kê mở từ dòng sổ cái đã tải, qua `ChargeSessionRepository.statement` và cùng auth generation, tách khỏi active target, GET progress và POST stop. Không khai báo route deep link bảng kê mới. Tham khảo [Flutter NavigationBar tests](https://github.com/flutter/flutter/blob/master/packages/flutter/test/material/navigation_bar_test.dart) về semantics và [go_router ShellRoute](https://github.com/flutter/packages/blob/main/packages/go_router/example/lib/shell_route.dart) về shared shell. Thanh Sạc là widget Material của PowerMe, không chép mã nguồn ngoài hoặc thêm dependency.

### T32 và FE-17 trong Driver API mode

- `CreditTopUpRepository.quote/create/status` dùng `DriverApiSession` theo hợp đồng §14. `CreditTopUpController` giữ UUID/body và ID giao dịch theo auth generation, hủy báo giá cũ, kiểm tra trạng thái tuần tự tối đa 12 lượt mỗi lần kích hoạt ở foreground. Kết quả GET `credited` làm mới cả số dư và họ provider sổ cái. GET 404 `not_found` xác nhận có thể bỏ theo dõi ID đó. Người dùng có thể tiếp tục từ cùng phiên đăng nhập sau khi quay về tab Tín dụng.
- Nút **Thanh toán qua VNPay** gửi yêu cầu idempotent. Chỉ phản hồi tạo mới 201 có thể mở trình duyệt từ lần GET xác minh ngay sau đó. Controller đối chiếu ID, số tiền nạp, điểm, số tiền phải trả đã hiển thị, trạng thái pending và hạn dùng của URL. Quyền mở một lần gắn với phiên đăng nhập và màn đang hiển thị ở foreground. Giao dịch có sẵn, lựa chọn điểm không có số tiền chính xác trong báo giá, số tiền thay đổi hoặc lỗi mở trình duyệt đều dùng nút tiếp tục/mở lại với số tiền từ GET và URL còn hạn.
- Cầu nối riêng `powerme/vnpay_checkout` chuyển URL ký nguyên văn sang Android ACTION_VIEW hoặc iOS UIApplication.open. Allowlist hiện gồm gateway sandbox đã được PowerMe cấu hình và VNPay công bố. App đọc kết quả từ CSMS, gồm trạng thái hoàn tiền. [Tài liệu VNPay Pay/IPN](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html).
- `ConnectorFaultReportRepository.submit` dùng §15 và một JSON `description`. `ConnectorFaultReportController` kiểm scope, xe, connector đang chọn và route trước khi gửi hoặc dùng ACK. Nếu `reported_issue` là true, đánh dấu cổng hiện tại và tải lại tìm kiếm. Chi tiết trạm và QR giữ nguyên tham chiếu ID dạng chuỗi.
- `CreditTopUpScreen` đọc số dư qua `chargingCreditProvider` và đưa lựa chọn nhanh vào cùng luồng báo giá. Khi dùng điểm, màn trạng thái hiển thị số tiền VNPay từ giao dịch đã đọc. `ConnectorFaultReportScreen` dùng biên nhận §15 và hiển thị riêng lỗi trùng 409, cổng không khả dụng và lỗi có thể thử lại. Hai màn dùng chung `DriverTaskPage` trong lớp trình bày.
- Flutter url_launcher cung cấp mẫu giao tiếp với trình duyệt qua ACTION_VIEW và callback iOS, gồm trường hợp không có trình xử lý (BSD-3-Clause). Cầu nối PowerMe dùng MethodChannel sẵn có và chỉ nhận gateway đã xác minh. Không chép mã hoặc thêm SDK. [Android UrlLauncher.kt](https://github.com/flutter/packages/blob/main/packages/url_launcher/url_launcher_android/android/src/main/kotlin/io/flutter/plugins/urllauncher/UrlLauncher.kt), [iOS URLLauncherPlugin.swift](https://github.com/flutter/packages/blob/main/packages/url_launcher/url_launcher_ios/ios/url_launcher_ios/Sources/url_launcher_ios/URLLauncherPlugin.swift).
- Stripe Node giữ idempotency key nhất quán khi retry (MIT). PowerMe dùng UUID đã có và giữ cả body qua lần thử lại do tài xế chọn. Adapter hiện tại dùng Dio và hợp đồng WP2, không thêm SDK hoặc chép mã. [Stripe RequestSender](https://github.com/stripe/stripe-node/blob/master/src/RequestSender.ts), [Stripe RequestSender tests](https://github.com/stripe/stripe-node/blob/master/test/RequestSender.spec.ts).

### T96 follow-up — Android external-map intent, 26/11

`powerme/station_maps/openDestination` retains its Dart guards and validated station
lat/lng. MainActivity builds the fixed Maps Directions URL with Uri.Builder, prefers
`com.google.android.apps.maps`, then retries the same browsable URL without a package
on ActivityNotFound; absent receivers/security failures still return false. Existing
coordinate validation/BigDecimal formatting and VNPay channel are unchanged. No new
native helper, SDK, dependency, backend/provider request or in-app navigation engine.
Native functional evidence and limits are recorded in README.

## Arrival SoC and optional target SoC — accepted 30/11/2026

Supersedes the suggestion target80/brief-road/range-reserve policy only; active-session time-left bulk80 remains unchanged (ADR-0023).
`sort=smart` accepts optional finite `soc_percent` 0..100 inclusive. Optional finite `target_soc_percent` has no default, requires current SoC and must satisfy current SoC < target <= 100; missing SoC or target <= current is invalid_search. Current SoC 80..100 without target remains valid. The erroneous uncommitted desired_energy_kwh input is retired and rejected. SoC alone ranks drive + arrival wait; an explicit target adds supported charging duration. Neither input means road_nearest. Target 80 is only an explicit user choice.

Filter ownership, connector type, existing VinFast policy, operational/fresh state, faults and lifecycle first. For both suggestion modes select at most six coordinate-bearing candidates by straight-line distance/numeric ID before routing and pagination; retain explicit radius only, no SoC-derived radius or implicit expansion. Existing DB release, bounded concurrency/cache/quota/deadline/cancellation guards remain. On complete real Vietmap routes calculate arrival, wait and charging; incomplete routing is ranking_source=unavailable with unknown reach and durations, never aerial road claims. SoC-mode unknown candidates remain distinct; no-SoC unavailable behavior remains items=[] with reason. `total` counts the bounded post-feasibility candidates.

Catalog capacity is nominal, not verified usable. Low-confidence baseline: consumption = catalog capacity / (rated range × range_factor); default range_factor=.75 once. Road energy = actual road km × baseline consumption; arrival SoC = current SoC − road energy / nominal capacity ×100. Missing/invalid capacity, range or route means unknown, never a default battery/zero consumption. Provenance is catalog_nominal_proxy/catalog_capacity_range_conservative, quality=uncalibrated. No measured/manufacturer accuracy claim. No separate road_factor, reserve_km, traffic or accessory energy multiplier is applied. Legacy config keys remain accepted for compatibility but do not drive forecasts. Configurable SMART_SEARCH_ARRIVAL_OK_SOC=10 and SMART_SEARCH_ARRIVAL_TIGHT_SOC=5 define >=10 ok, >=5 tight, >0 risky, <=0 unreachable; classify unrounded. These are uncalibrated policy thresholds, not an optimal Vietnam policy. Unreachable is excluded. Order reach first, then known total before incomplete duration, total, congestion only with batch-wide coverage, distance, numeric ID. Unknown is its own class, never zero.

For each actual Vietmap route, battery need = nominal capacity * (target - arrival SoC) / 100; metered need = battery need / configured charge_efficiency (.85 policy assumption). est_energy_kwh is this computed metered need, never the target input. Duration = metered need / min(known vehicle max DC kW, connector kW or pillar fallback) * 60. Upper cost uses computed metered need and the canonical tariff maximum. Missing arrival/capacity means null energy/cost/duration; missing power means null duration. Target >80 is accepted, with null duration/total and taper_model_unavailable; no invented full curve. No target means null energy/cost/charge duration, with drive+wait ranking. Rank/classify unrounded. Voltage compatibility remains unknown.

Mobile shows a collapsed optional Muốn sạc tới (%) / Target battery (%) field, initially blank. Current SoC is optional 0..100. Target requires current SoC, must exceed it and be <=100; validation explains this. Display the requested target even when energy is unknown. Editing either field invalidates results; auth/vehicle/origin/request guards remain. No VinFast override control is shown. Target is forecast intent only: no provider/router/lookup/charging-form prefill, stop mode or automatic limit. All four charging modes remain independently selected and validated.

Trace: Views 3/4/15 → FR-03/21, UC-CHG-01/07, BR-P33/41 → existing PKG-3 Stations domain/data/application/presentation and Charging confirmation. No new business package, route, dependency or migration. Local verification details: [implementation record](../../../docs/tasks/mb-arrival-energy-progress.md). Native/staging/NFR acceptance pending.


Partial routing follow-up (local): Stations adapter reads optional route_coverage from Driver API 0.26.1; presentation reports missing routes and provider failure independently. Existing DiscoverySearch family keys scope retry results to the same session/vehicle/origin/inputs. No new package/dependency; targeted API/widget checks only, staging/native pending.


### Route cache and explicit retry — 30/11/2026 (API 0.26.2)

Views 3/15, FR-03/21, BR-P41: changing current/target SoC reuses the existing
principal-scoped two-minute route cache for the exact same origin and station destination.
Vehicle ownership, compatibility and fresh connector status are rechecked on every request;
only route geometry/duration is cached, not ranking, arrival energy, wait or charging estimates.
No coordinate rounding or cross-origin fallback. Cache expiry fetches again.
Normal submit uses the existing four-second batch deadline. Explicit Retry routes sends
`retry_routes=true` with `sort=smart` for a six-second batch deadline. Cached successes and
shared in-flight requests are reused; only cache misses spend the unchanged ranking budget.
The provider retains its five-second timeout, two workers and cancellation isolation.
The client cannot supply an arbitrary timeout. A retry may still return partial coverage.
No staging/power-data changes or new dependencies. Local verification only.
Research: Node v24.11.1 `lib/internal/abort_controller.js`
(https://github.com/nodejs/node/blob/v24.11.1/lib/internal/abort_controller.js), MIT;
reuse native timeout/any and existing ProviderCache, no copied implementation or new cache.


Suggestion visibility follow-up (30/11/2026): existing Stations presentation owns a one-shot result anchor, armed by submit/retry, cancelled by input/origin changes, guarded by mounted/generation and reduced-motion preference. A bounded eager column inside the existing AppPage keeps the result anchor mounted below the form; no new controller, data adapter or business policy. Uses existing route_coverage and items, with no client ranking.

Local checks: 7 RoadDiscovery unit tests (real 4/6-second deadlines), 82 HTTP integration
tests against a dedicated embedded Postgres lab, 31 Flutter tests and the final one-shot
retry regression passed. TypeScript and Flutter analyzer passed. Vietmap responses were
controlled fixtures; no live provider, staging DB mutation or deployment in this slice.

## Approved UI review — 30/11/2026

Mobile presentation only: compact stop disclosure with vertical API-backed lifecycle/settlement details (no synthetic local command); neutral pending vehicle image keyed by URL, null/error illustration; catalog image credits accessible through an adjacent labelled dialog; compact default confirmation; 50/100/150/200k presets with selected semantics and custom input. Vehicle/charging headings use existing sans/offwhite, brand assets/reward gold retained. Suggestions origin separated by 16dp; root credit/history headers hidden while nested Back headers and root semantics remain. Account root uses semantic title without repeated visible label.

Trace: views 6–10/13 → FR-02/04/05/08, UC-CHG-02/04, NFR-US-01/02 → existing Profile/Charging/History/Payments/Stations presentation and shared FlowPage; contracts, repositories, financial guards unchanged. No dependencies, backend or live transactions. Focused fixture tests and render evidence are local verification, not staging/native/TalkBack acceptance. No eager catalog image downloads.

Cold submit 01/12/2026: ApiSuggestionsScreen awaits explicit origin selection, then revalidates session, text inputs and filter before capturing the accepted origin and submitting through the existing discoverySearchProvider. No repository/cache/timeout changes. Native first-session failure remains under investigation; see screens.md.


## Suggestion update compatibility — 01/12/2026

Views 3/13, FR-03, Stations presentation/data: Update suggestions retains previous valid results for the same submitted session/vehicle/origin/inputs on transport failure or HTTP 200 provider-unavailable; loading disables duplicate updates. Changed inputs clear retained results. Partial coverage copy explains that other station routes are missing. Only an explicit retry rejected with HTTP 400 invalid_input is resent once without retry_routes, preserving all other parameters and cancellation guards. Older servers use their normal deadline; no promise of six seconds on those deployments. Other errors are propagated. Profile hides only the My vehicles shortcut; garage and detail routes remain. Local fixture checks; native verification/deployment pending.

## MB-03 PR 329 CI finder repair - 01/12/2026

Test-only finder scoping in ui_consistency_test.dart distinguishes the existing suggestion summary grid from the expanded estimate grid. No production class, signature, adapter, controller, dependency, PKG-3 contract or CD-1/SD-1a/b change. Existing assertion coverage is retained; screen/verification trace: screens.md and README, PR 329 CI finder repair.

## Charging specifications removal — 01/12/2026

Presentation-only user override of the earlier T205 display. Delete the specifications-only ConnectorCapabilityReadout and its station-detail/QR call sites; EvCapabilityReadout retains live socNow and voltageOk=false warning in both existing session layouts. No domain/parser/API/controller/signature/dependency changes; effective capability and bulk fields remain parsed without this disclosure. Existing time-left/arrival-wait authority and lifecycle/Start/Stop guards are unchanged (PKG-3, CD-1, SD-1a/b). Existing capability widget/screen regressions cover the removal. Local verification: 76 distinct targeted cases passed across the initial six-file batch and the corrected screen-test rerun: charging_capability_test, charging_capability_screen_test, charging_capability_api_test, time_left_test, time_left_api_test and driver_charge_session_widget_test (flutter test --no-pub --concurrency=1 --reporter expanded). The initial new kW absence assertion also matched an existing kWh form value; tightened the assertion, then both screen tests passed. flutter analyze --no-pub reported 21 existing issues (one warning, 20 infos), all in unchanged T194 WIP tool/prototype/prototype_adapter.dart; none in changed files. Five-file format verification and git diff --check passed. Existing WIP hashes and both original doc prefixes preserved. No full suite, capture, native build/device or staging checks.

## QR start-attempt Back — 01/12/2026

QrConnectScreen enables the existing ChargeFlowPage/FlowPage Back affordance for the shared attempt branch (pending, recoverable and matching start-result stages), with localized tooltip. Uses existing canPop/pop or go('/') behavior; no custom navigation/controller state, clear/reset/cancel or API change. Route visibility still pauses reads; the retained chargeStartProvider request/key resumes polling on /scan reentry. PKG-3/CD-1/SD-1a/b dependencies unchanged. Local verification: driver_charge_start_widget_test.dart passed 7/7, including fallback via / to /discover, prior-route pop and retained request/key with polling resumed and one POST after reentry. Changed-file flutter analyze --no-pub passed with no issues; scoped format and git diff --check passed. Initial fallback assertion was corrected for the existing /discover redirect. Existing WIP (including the specifications removal) and original doc contents preserved. No full suite/native build/staging checks.

## Optional suggestion target capped at 80% — 01/12/2026

ApiSuggestionsScreen adds an inline SDK TextInputFormatter.withFunction to the target field only, retaining prior text for parsed edits >80 or non-finite values; blank/intermediate decimal/comma edits remain supported. Existing form validity also requires nullable target ≤80 in addition to validSmartSearch. Shared domain still allows 100; no repository/API/backend/ranking/dependency changes. Existing field layout and current-SoC 0–100 validation remain. PKG-3/CD-1/SD-1a dependencies unchanged; Local checks: flutter test --no-pub --concurrency=1 --reporter expanded test/driver_discovery_widget_test.dart test/arrival_energy_test.dart passed 17/17 after the final correction. Regressions cover rejected 90/80.1/100/Infinity/NaN edits preserving old text, accepted 80/80.0/80,0 and blank, independent submit cap, target ordering and blank-target searches at current SoC 80/100. Changed-file flutter analyze --no-pub passed with no issues; scoped format and git diff --check passed. All prior WIP and original doc contents preserved; no build/full-suite/native/staging checks.

## Active time-left from current session after five minutes — 01/12/2026

ChargeSessionReadout/ChargeProgressCard use one private presentation predicate over backend elapsedSeconds ≥300, timeLeft.hasRange, limit/socCurve kind, active/online state and no meter-stop; the main layout also retains its waitingForStop guard. Shared TimeLeftReadout and domain/parser/API/repository/controller/ranking contracts are unchanged; CP telemetry remains backend input, with no frontend duration estimate or timer. Existing capability and progress-poll fixtures now supply elapsed_seconds/elapsedSeconds=300 where a readout is expected. PKG-3/CD-1/SD-1a/b dependencies unchanged. Local checks: 21/21 focused cases passed across charge_session_cost_readout_test.dart, charging_capability_screen_test.dart and time_left_api_test.dart using flutter test --no-pub --concurrency=1 --reporter expanded. Tests cover 299/300 seconds, history/unknown/null/missing elapsed/range, offline/stop, both layouts, limit and bulk-SoC labels, preserved SoC/voltage warning and station-detail/arrival behavior. Changed-file flutter analyze --no-pub passed with no issues; scoped format and git diff --check passed. Prior WIP preserved. No full suite/build/native/staging checks.

## History footer action spacing — 02/12/2026

OwnedSessionHistoryScreen adds only conditional SizedBox(height:12) spacing after load-more and retry footer buttons. Existing AppPage/Scaffold/DriverTabBar padding, controller/pager contracts, API and dependencies remain unchanged. Local checks: existing t146_session_widget_test.dart passed 11/11 (including history error/retry and narrow VI/EN cases); flutter analyze --no-pub on the changed screen found no issues. Scoped format and git diff --check passed. Existing WIP and original doc text preserved. No tests added/changed, capture, full suite or app build.


## T238 mobile booking and fullscreen Discover — 04/12/2026

Authorized mobile implementation on `wp3/t238-booking-mobile`, base `fbba6c7`.
View 4/booking confirmation/active/list/detail/cancel → FR-03/04, UC-CHG-01/02,
BR-P24..31 and the current ETA/PIN Driver API override → PKG-3 Stations,
Reservations, Charging and Profile. CD-1/SD-1a/b retain their existing charging
intent flow; the booking extension uses pure Dart domain/interface, API adapter,
Riverpod application state, and private go_router pages. Five actual tabs and
central Sạc QR remain unchanged. No dependencies, migrations or monetary policy
changes. Backend/API docs are owned and verified by the separate backend worker.

`ReservationRepository.preview/create/list/detail/cancel/collection` uses
DriverApiSession authentication and cancellable reads. POST retries only the
explicit 401 unauthorized response that proves authentication rejected before
the handler, once after shared refresh; timeout, malformed response and generic
5xx never replay. Create 201/202 preserve one-time leading-zero PIN in memory,
keyed by auth scope and booking number, independently of default vehicle.
Unknown writes reconcile GET; definitive route ETA failure can retry preview.
Terminal state/logout removes the PIN; reads cannot recover it. No PIN reissue
or insecure persistence. Target scope/current selected vehicle/consented origin
are checked before preview/create. Cancel 202 is an action summary, followed by
GET. Pending/unknown/accepted wait; definitive rejected/offline permits a fresh
request. A definitive pre-handler failure retains its error without locking the
cancel action. No frontend fee, release or penalty arithmetic.

Visibility uses ModalRoute.isCurrentOf plus foreground lifecycle; timers stop
when hidden/terminal. Resume restores GET. Detail/children are separate owned
providers and cannot replace the global active booking with historical detail.
List filters status/site/vehicle/ICT date range and appends server pages. Detail
sections query actual reservation collections with type/status/date/page filters;
driver actions are never queried. Session statement FK metadata is retained.
Server-confirmed hold/fee changes invalidate the existing credit read.

`fulfilled` is **arrival confirmed at HMI**, not charging started. QR remains the
existing four-mode flow, with explicit booked vehicle and connector checks for
the booking QR journey; mismatches render recovery instructions. That guard clears
on route exit and normal QR entry, preserving later ordinary charging. Server
same-owner/vehicle/connector and three-minute arrival linkage stays authoritative.
The SRS BR-P29 any-port/RFID fulfillment gap is not claimed implemented.

Discover map mode fills its content and has no vertical station list underneath.
The explicit list mode preserves existing form/error/route behavior. Nearest and
Price are exclusive server sorts; Ultra-fast is independent (`charging_speed=
ultra_fast`, omit for All). Price is current server VND/kWh, not trip cost or a
local sort. Map marker kW derives only from a known compatible physical gun cap,
bounded by a known CP cap; unknown gun power is not inferred from CP aggregate.
Selected-card distance is road data only. GPS marker/recenter reads the local
location adapter without changing the consented API search origin or routing on
every fix. Picked addresses are not drawn as the user's own GPS. Explicit filter
changes clear stale selected station; vehicle changes reset it by existing scope.
Nearest road consent is remembered for the exact accepted origin in this screen;
a changed origin needs the disclosure again.

Stitch PRIVATE project `17671382814061948817`, generation session
`8207415444412343961`: map `54e4e71462804c5eb12694fff16cecef`, confirmation
`2a1ec464445d40f9983c969fb8e251e2`, active `d71741a89e2e4a458660f2e4a9ac77f9`,
list `da518d3cbcab4c2091fbfb6b9cab5f01`, detail `560a52701a9744ce90128d74b8553739`,
cancel `a4a046ffcc064a898f1b8774f7e35455`. Actual downloaded map and cancel image
resources were inspected, not just generation text. No local Stitch export was
claimed. Appllama adaptation keeps real brand assets, SDK font fallback, exact
black/graphite/teal/gold palette, 20dp gutters, 12dp cards and 48dp actions.
Reference appointment/refund/keep-app-open copy was discarded for current terms.

Research: reuse previously documented T238 SteVe and MicroOcpp source/test
comparison (docs/tasks/t238-booking-management.md, pinned commits/licenses).
Official Flutter ExpansionTile source/tests were read from installed SDK at
`E:/MobileDev/Flutter/packages/flutter/{lib/src/material/expansion_tile.dart,
test/material/expansion_tile_test.dart}` after GitHub browsing returned access
errors. Source URL: https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/expansion_tile.dart
and corresponding `packages/flutter/test/material/expansion_tile_test.dart`;
BSD-3-Clause. Built-in disclosure offers maintained semantics/lifecycle/minimum
targets with no new dependency; custom disclosure requires manual focus/semantics
and was not adopted. No external source copied or executed.

Verification evidence and practical limits: see ../README.md T238. Runtime
legacy booking mocks/comments remain untouched pending a real isolated backend
mobile smoke; fixture success alone is insufficient to authorize claiming that
integration complete. The production routes use ApiReservationRepository only.


## T230 — statements, owned history and connector compatibility — 04/12/2026

Views 4–9/vehicle detail → FR-02/03/04/05/07/08/17, UC-ACC-03,
UC-CHG-01/02/03/04, UC-PAY-02, BR-P18/34/45, NFR-SEC-01/US-01/02 →
existing PKG-3 Profile/Stations/Charging/History/Payments and CD-1/SD-1a/b.
Current Driver API T220/T221/T222 supersedes historical diagram statement fields
and VinFast-only policy. No backend, environment, dependency, deploy or live writes.

The real `GET /sessions/{id}/statement` path remains authoritative. Optional
`StatementDetails` contains server tariff segments, gross, signed rounding, credit
cap, adjustments, metadata and meter samples. Missing/invalid extension groups
are omitted independently without hiding valid settled totals. Original debit is
never recomputed or changed by later adjustments. The sample chart plots actual
cumulative meter readings, explicitly labelled as meter readings in kWh, with
localized first/last readings, full ICT timestamps and accessible expandable text.
It invents neither intermediate readings nor measured power. All-zero/one-point
series are supported; malformed/unordered/decreasing/over-200 series are omitted.

`OwnedSessionRepository.list(scope, {view, filter, page, pageSize})` accepts an
immutable `OwnedSessionFilter(month,siteId,vehicleId)`. The existing append
controller is reused in an auth/filter family; generation/cancel/dispose and
`VisibleRows` lifecycle guards remain. API keys are exactly `from`, `to`,
`site_id`, `vehicle_id`, `view`, `page`, `page_size`. ICT month boundaries become
UTC `[from,to)`, including leap years and December/January. Root history and credit
rows group in API order under ICT month/year headers after filtering; page joins
cannot duplicate a header. Named site choices come from loaded owned rows and are
retained within the screen's auth scope; the UI explains this limited choice set.
Vehicle names survive same-owner profile refresh. No raw DB ID entry is required.
Private vehicle/site links use validated query IDs and independent screen state;
unknown/duplicate query keys and invalid IDs do not silently show global history.
Scoped history and statement details preserve exact ICT date/times.

Credit type/month filters project only already-loaded API rows. Manual Load more
and retained-row retry remain; positive refunds/adjustments are not top-ups.
The actual driver credit route accepts ONLY page/page_size; **server type/date
filtering is pending a backend extension**, not implemented by T233 in this route.
No unsupported query is sent. A generic ledger receipt shows only returned ID,
type, signed amount and timestamp, guarded by the captured auth scope and bottom
SafeArea. Real session/top-up FKs open the existing richer detail paths; there is
no fabricated transaction-detail endpoint or recomputed balance/status.

Connector `suspended` is independent of OCPP SuspendedEV/EVSE. Station/QR labels,
start eligibility and definitive `connector_suspended`/`site_suspended` errors
consume actual server fields; transport preserves both error codes. QR parser
accepts gun numbers 1–8, rejects 9, and visible gun labels use A–H. T235 PR376
backend deployment/integration is still pending; mobile acceptance does not prove
it deployed. Optional `max_ac_kw` survives account/catalog mapping separately from
DC power. Server-approved Type2 results and vehicle_fit are retained for CCS2
vehicles; the client adds no universal adapter rule or fit/power calculation.
Obsolete VinFast-only policy fields, restrictions and controls were removed from
runtime/demo and corresponding fixtures; VinFast vehicle brands/images remain.
Legacy JSON discriminators are harmless unknown fields, so parsing does not break.
Mock repositories, demo stores and station/route datasets are located only in
`test/support/demo`, `test/support/repositories` and `test/support/fixtures`.
Production code does not import these fixtures; `lib/main.dart` uses `ApiApp`.
The move preserves fixture behavior and financial test coverage without adding
a production fallback or replacement API.

Reference extraction: existing PowerMe components, user-provided MoMo screenshots
(month-grouped compact rows and prominent exact detail amounts), and the reviewed
private Stitch project `17671382814061948817`, session `2855308842093572706`,
history `164271c1bd2a46b6b0543096d1418b3d`, statement
`27072d0a73124e4cbc992be603570247`. Latest month/year requirement supersedes the
reference day-range controls. Five tabs, original assets, SDK fallback fonts and
PowerMe palette remain; reference marketing/sample financial data was discarded.

Research used installed official Flutter source and tests at verified SDK commit
`c9a6c484230f8b5e408ec57be1ef71dee1e77020`, BSD-3-Clause:
- https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/rendering/custom_paint.dart
- https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/widgets/custom_painter_test.dart
- https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/widgets/custom_paint_test.dart
- https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/dropdown.dart
- https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/dropdown_test.dart

Read actual painter save/clip/repaint contracts, default-no-semantics and paint-order
tests, and dropdown selected-value/tap tests. Native CustomPainter plus existing
ExpansionTile/DropdownButtonFormField fits the current architecture and simple
sample chart with no new dependency/network/license surface. Tradeoff: scale and
accessible text must be authored explicitly. An added chart library would require
new dependency/license/security review and provides unused interactive features;
no third-party chart source was claimed reviewed. Patterns only were adapted;
no Flutter source was copied or external code installed/executed.

Verification uses local fixtures and offscreen rendering. Native, staging,
TalkBack and iOS acceptance remain pending. Results and commands are summarized
below.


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


## Booking/history readability and discovery filters

Presentation/shared-widget changes reuse existing controllers, repositories and
contracts. `StationSearchFilterPage` owns a `StationFilterDraft` record containing
existing sort/speed/availability values. Back and Reset affect only that draft;
Apply commits atomically after required Nearest consent/location succeeds.
Origin stays outside the draft. Owner-scope/vehicle keys and captured-session
checks prevent an old draft crossing ownership boundaries.

Statement `gross_vnd` is already rounded before the cap. Display order preserves
server segments, signed rounding, gross, cap and posted amount; adjustments cannot
rewrite the original debit. History retains its existing statement amount source.
Contrast changes are local to the statement theme. Meter axes add no telemetry.
Reservation detail has no policy-fee fields: no extra API/cache/domain state was
introduced to supply them. Lifecycle, idempotency, uncertainty and financial
algorithms are unchanged.

The maintained Flutter SearchAnchor full-screen pattern was compared with reusing
this screen's Scaffold/PopScope state. Reuse preserves query/origin/pages without
a second search controller or dependency. Official SDK source/tests were inspected
at commit `c9a6c484230f8b5e408ec57be1ef71dee1e77020` (BSD-3-Clause):
[SearchAnchor source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/material/search_anchor.dart),
[tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/material/search_anchor_test.dart),
[PopScope source](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/lib/src/widgets/pop_scope.dart)
and [tests](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/packages/flutter/test/widgets/pop_scope_test.dart).
No external code was copied. Unsupported reference power-range/open-hours controls
were excluded. Verification and integration limits are recorded in README.

## Session and credit filter pages — 04/12/2026

Presentation only: `HistoryFilterPage` is a small FlowPage shell with Back/Reset/Apply callbacks, not a filter engine. Existing session parent state holds a local draft behind its AuthScope/route key; Apply updates the existing OwnedSessionFilter family in one setState. Credit keeps both autoDispose selection providers watched while the draft page is visible and checks the captured scope before committing both selections. Existing controller/data/domain/API signatures and PKG-3 dependencies remain unchanged. Fixed route scopes win over local selection. Main FlowPage PageStorageKey values include owner plus session filter or credit legacy-mode identity, preserving cancel offsets without changing AppPage.

Reused local StationSearchFilterPage, HistoryMonthSelector, FlowPage and loaded-option maps. Compared the framework's built-in PageStorage restoration with adding custom ScrollControllers: native storage meets this bounded lifecycle without new dependencies or disposal code. Read official Flutter [ScrollPosition source](https://github.com/flutter/flutter/blob/master/packages/flutter/lib/src/widgets/scroll_position.dart) (`saveScrollOffset`/`restoreScrollOffset`) and [PageStorage tests](https://github.com/flutter/flutter/blob/master/packages/flutter/test/widgets/page_storage_test.dart), including the installed SDK copies. Flutter is BSD-3-Clause; no upstream code was copied. Framework behavior was adapted through public PageStorageKey usage only. No additional financial queries, sums, unsupported options or external lookups. Screen acceptance and verification limits are in screens.md/README.

## Booking filter page and additional details — 05/12/2026

Presentation-only continuation of T238; no controller/domain/API signatures or dependencies change. ReservationsScreen reuses HistoryFilterPage and keeps reservationListProvider watched while editing drafts, preserving its autoDispose controller. Apply checks the captured AuthScope, validates date order and passes one ReservationFilter to the existing load method; owner changes discard drafts. Choice maps retain an absent selected ID rather than silently clearing it.

ReservationAdditionalDetails is keyed by auth owner and booking number. Its outer expansion mounts the four labelled ReservationCollectionSection widgets lazily. Each uses the existing auth-scoped reservationChildrenProvider with its independent page and null type/status/date bounds; retry invalidates only that collection query. This supersedes T238's individual collection filter controls; server collection-filter capability remains unchanged. Existing HistoryFilterPage/ExpansionTile and previously recorded T238 framework research are reused; no upstream code copied or new dependencies. Reproducible focused test/analyze commands and evidence limits are recorded in the matching screens.md trace; native/staging integration remains pending.

## Booking detail load more — 05/12/2026

Presentation-only continuation: ReservationCollectionSection retains subscriptions to explicitly requested pages of the existing auth-scoped reservationChildrenProvider, rendering their rows in page order with ID deduplication. Its independent requested-page index advances only on Load more; an immediate duplicate callback cannot advance twice. Loading/error leaves completed pages subscribed; Retry invalidates only the failed page. The existing owner+booking key on ReservationAdditionalDetails and provider cancellation/late-response guards provide isolation; no new controller/cache/dependency/API/backend contract. Server page/page_size/hasNext and null child filters remain unchanged. Reuses current T238 provider/public Riverpod usage and previously recorded framework research; no external code copied. Acceptance and fixture/native limits are in the matching screens.md trace.


## Idle-fee ledger rows — 22/12/2026 (T253)

LedgerKind adds idleFee (server `idle_fee`, "Phí chiếm chỗ" / "Idle fee", session_id set) and other. ApiChargingCreditRepository maps any transaction_type it does not know to other with a generic label instead of throwing, so one new server row type no longer breaks the whole credit ledger. The debits filter (amount < 0) already includes idle fees; no new chip. Test: test/credit_idle_fee_test.dart. Statement screen fields idle_fee / total_vnd are left for the statement slice (Sơn).

## Reservation-fee booking link — 05/12/2026

LedgerEntry adds nullable int reservationNumber. ApiChargingCreditRepository accepts only integer reservation_no in 1–2147483647; missing/null/malformed metadata becomes unknown. Internal reservation_id is never a navigation number. The shared driver/admin creditTransactions query projects reservations.reservation_no through LEFT JOIN on internal ID plus matching credit-account driver; nonmatching rows remain in the ledger with null public number. Driver/admin OpenAPI and Driver API §12 describe the additive field. No new route, migration, dependency, controller or reservation-screen change.

ChargingCreditScreen reuses its captured-owner guard and context.push for reservationFee only, with an independent number-range guard. The generic receipt and its top-up/session actions remain. Existing booking detail lifecycle still performs its single page-1 active-booking refresh; navigation does not resolve IDs through that list.

Research: read official go_router [extension implementation](https://github.com/flutter/packages/blob/main/packages/go_router/lib/src/misc/extensions.dart) and [imperative navigation tests](https://github.com/flutter/packages/blob/main/packages/go_router/test/imperative_api_test.dart) (main, unpinned; BSD-3-Clause). Compared existing go replacement with push/pop: push preserves the credit stack and existing PageStorage/provider state, adds no dependencies, and keeps authorization in current app/server guards. Reused the project top-up push/pop pattern with the installed go_router 16.3.0; no upstream source copied. Acceptance and verification limits: screens.md, Reservation fee opens booking detail.

Projection tests use an explicit loopback credit_booking_test_* database locally. Normal GitHub Actions runs accept DATABASE_URL only with GITHUB_ACTIONS=true and a loopback host with exactly /powerme_test; arbitrary inherited local URLs are ignored. Ten environment-guard checks passed without opening a database. No workflow edit or deployment. Staging needs the backend projection deployed to supply reservation_no; older responses retain the receipt fallback.

## AuthRepository và xác minh email

Trên form đăng ký, gửi hoặc gửi lại mã qua `POST /auth/registration-otp` với `email`. CSMS trả `expires_in: 300`, `resend_after: 60` (giây). Gọi `POST /auth/register` với trường `otp` gồm sáu chữ số cùng email. Mã dùng một lần, hết hạn hoặc sai trả `400 otp_invalid_or_expired`. `DriverApiSession` giữ mã lỗi này để `ApiAuthRepository` trả `AuthFailure.otpInvalid` cho form. Giới hạn 5 lần nhập, 5 lượt gửi/email/giờ và 30 lượt/IP/giờ. Quá giới hạn gửi trả 429. Gửi mail lỗi trả 503. CSMS một instance giữ thử thách trong RAM; sau khi CSMS khởi động lại, người dùng cần xin mã mới. Cấu hình `RESEND_API_KEY` và địa chỉ gửi đã xác minh `REGISTRATION_EMAIL_FROM` trên CSMS.

## T243 — suggestion input formatter repair

Existing Stations presentation/PKG-3 only: ApiSuggestionsScreen reuses a private TextInputFormatter.withFunction for current (100) and target (80). An ASCII digits/optional single decimal-separator grammar rejects whole invalid edits before finite/range checks; empty and separator-only drafts preserve existing edit behavior and remain subject to submit validation. Raw text is preserved; comma normalization is used for parsing only. Existing validSmartSearch and the UI submit cap keep current < target and finite bounds independent of keyboard formatting. No class/interface/dependency/API/provider changes or external source adaptation; routine bug fix. [Local verification and audit](t243-input-audit.md).

## T250 — native session telemetry

Views 6/7, FR-05/08, UC-CHG-03/04, BR-P08/19/32/39/45, NFR-RES-02/SEC-01/US-01/02 → existing PKG-3 Charging/Shared UI, CD-1/SD-1a/b. Typed telemetry repository/decoder, conditional native transport and screen-owned controller add cursor recovery, lifecycle guards and collapsed charts; REST state/Stop/settlement remains authoritative. Valid REST SoC is retained when WS lacks it, without duplicate summaries. No new dependency. Local verification: 46/46 final confirmation plus 47/47 related regressions, analysis clean; device/staging pending. [Sources, tests and limits](t250-session-telemetry.md). Prior WIP remains above.

## T254a — confirmed completion alerts

Views 6/7 and app shell → FR-05/08, UC-CHG-03/04, BR-P08/19/32/39/45, NFR-SEC-01/RES-02/US-01/02 → existing PKG-3 Charging and CD-1/SD-1a/b. Existing discovery/start/REST progress signals feed the account monitor; only tracked off-screen sessions poll. REST confirmsEnd remains authoritative. Native local notifications use contextual permission, account/session dedup and localized fallback. No new backend/push/fees/SoC work. Pin flutter_local_notifications21.0.0 with required native setup; no unrelated upgrades. Local63/63 tests, clean analysis and Android debug build; iOS/device/staging pending. [Evidence](t254a-completion-notifications.md).

## T244 Android Crashlytics

Android release initialization in main delegates to core/crash_reporting.dart. Firebase fails open for app startup and only receives filtered Dart frames. Native SDK limits, Android build gates and dependencies are recorded in [T244](t244-crashlytics.md).

## T254 phase 1 — statement idle fee extension

Existing PKG-3 Charging layers and `ChargeSessionRepository.statement(target)`
remain. Pure Dart `StatementIdleFee` holds pending/finalized/notCharged/unknown,
nullable safe integer amount/minutes; `StatementDetails` adds optional idleFee
and totalVnd. `decodeStatementDetails` distinguishes absent (old server), explicit
null (not charged), final zero, positive and invalid/future state. Optional
extensions never replace the authoritative energy debit/earned points. Pending
ignores any premature amount. Total is decoded independently and never computed.
Minutes include free time per §12b and are not presented as paid minutes.

`ChargeStatementCard` renders bilingual itemization; pending uses posted-total
copy, an explicit unresolved-fee explanation and refresh callback. History and
payments reuse their existing auth-scoped provider invalidation callbacks.
`ChargeSessionController.retryStatement()` now permits pending/unknown rereads;
resume includes a pending statement even after a previous refresh failed. Existing
visibility/generation/cancel/ownership guards remain; a final response ends these
rereads. Tariff breakdown still refers only to the original energy debit, and
adjustments remain separate. No sums, ledger work, points or backend changes.
Source: Driver API §12b/OpenAPI 0.39.0 at `9f47355c` (#444). Existing parser,
controller and Material widget patterns were reused without external copying or
new phase 1 dependencies. Checks/limits: README T254 phase 1.

## T254 phase 2 — Android push coordination

Existing PKG-3 Charging layers are extended by pure Dart `SessionNotice`,
`SessionNoticeKind`, `SessionNoticeLedger`, `PushMessaging` and
`PushDeviceRepository`. `ApiApp` composes the Android-only Firebase adapter,
protected device repository, shared memory and native ledger. The application
controller owns registration, lifecycle/auth generations, ownership reads and
notification routing; widgets render bilingual banners, settings and warnings.
`NoticeChargeSessionController` integrates notification selection with the
existing start/stop, automatic adoption, Back and auth guards. Server progress,
statement and money remain authoritative.

Native `claimNotice` persists account/session primary keys, notice aliases and
completion bridging in private preferences. The Dart ledger always calls native,
including memory-suppressed claims, then ANDs both results. This preserves the
next distinct stopping episode after local #433 completion. Android FID/channel,
Firebase provider and independent Crashlytics gates are detailed with source,
license, checks and limits in [T254](t254-idle-fee-and-fcm.md). Historical CD-1,
PKG-3 and SD-1a/b are extended by these bounded adapters; no backend change.
