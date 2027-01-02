# Coding reference 1 — màn hình và chức năng WP3

## T250 — live idle progress and notices

Views 6/7 → FR-05/08, UC-CHG-03/04, BR-P08/19/32/39/45/67,
NFR-SEC-01/RES-02/US-01/02 → existing PKG-3 Charging/Shared UI, CD-1/SD-1a/b,
extended by Driver API §12c/#447. The live screen renders server idle state,
receipt-anchored countdown, amount/rates/cap, provisional and final distinctions,
plus latest-only REST notices sharing T254/FCM/#433 deduplication. Progress reads
continue after Stop while live idle remains, with a bounded closed-state budget.
Unknown/null/stale, late opening, no-fee correction, opt-out and narrow/large text
are fixture acceptance cases. Local implementation; real API/native/staging
acceptance pending. [Behavior, sources and checks](t250-live-idle.md).

Local verification: 170/170 focused cases, 14/14 capture cases (16 VI PNGs), full
analysis and changed-file format/diff checks passed. Review applied 12px between
notice and fee cards plus the “Số tiền” label. Backend/native acceptance remains pending.

## Driver web staging — 05/12/2026

Existing Views 1–15/PKG-3 keep their current behavior and acceptance. Hosting now builds the same
API app at `/driver/`, with HTTPS API/config and consent policy supplied at build time. No new UI,
fake login or financial outcome. Build/origin checks are packaging evidence; A–Z staging acceptance
remains separate. Commands and runtime limits: README, Driver App web trên staging.

## T237 — tài khoản có xe và chọn súng trên review-53

View 1/3/5 → UC-ACC-01, UC-CHG-01/02, FR-01/03/04 → PKG-3 Auth, Profile và Stations. Bộ đọc hồ sơ/danh mục nhận xe từ T220 khi phản hồi thiếu `is_vinfast`. API tìm trạm và định tuyến bỏ tham số VinFast đã bị hợp đồng mới loại bỏ. Kiểm tra bằng fixture đăng nhập có xe và các test request tìm trạm/định tuyến.

## Ordinary discovery card — 01/12/2026

Latest user override, View 3 → FR-03, UC-CHG-01, BR-P33/41, NFR-US-02 → PKG-3 Stations presentation (`ApiDiscoveryScreen._StationResult`), existing CD-1/SD-1a/b dependencies. Ordinary search/list cards retain station name/address, `AvailablePortsBadge` and route action; remove the specific connector row and `TimeLeftReadout`. This supersedes the ordinary-list display described in the older time-left slice only. Suggestions, station details and charging remain unchanged. Existing `time_left_api_test.dart` checks the compact card and retained detail disclosure without extra requests; `driver_discovery_widget_test.dart` covers discovery/navigation. Local verification pending; native/staging acceptance unverified.

## Station detail estimate preference — 01/12/2026

Latest user override, View 4 → FR-03, UC-CHG-01, BR-P33/41, NFR-US-02 → PKG-3 Stations presentation (`ApiStationDetailScreen`), CD-1/SD-1a/b. Per connector, show only valid `waitAtArrival.hasRange`; otherwise retain the existing non-available connector time-left readout and quality/status guards. Unknown, absent or malformed arrival cannot suppress time-left; a valid zero arrival remains valid. Ordinary cards keep the cleanup above; suggestions/charging/history and backend ranking are outside this slice. Existing `time_left_api_test.dart` covers compact cards, arrival preference/fallback and disclosure without extra requests. Local fixture verification: 8 estimate/API cases and 14 discovery widget cases passed (22 total); device/staging unverified. Commands/results: README, Narrow station-card/readout cleanup.

## Figr approved UI polish — 01/12/2026

Local fixture verification; native/staging acceptance pending. Views 3–10/13/15 → FR-01/02/03/04/05/07/08/17/21, UC-ACC-01/02/03, UC-CHG-01/02/03/04/07, UC-PAY-01/02/03/04, BR-P18/19/20/33/34/35/41/45/51, NFR-US-01/02 and SEC-01 → existing PKG-3 feature/shared UI, CD-1/SD-1a/b and Driver API §6/12/14/14a/16/17/20.

Suggestions retain consent, partial-route retry, optional target semantics and collapsed estimate details, with consolidated route actions and clearer metrics. Charging distinguishes metered/maximum-tariff estimates, zero credit, charger stop confirmation, final reading and settlement; actual debit leads the posted statement. **Forecasts are hidden only when `confirmsEnd` is true; the pending-stop usability guard remains.** Account/credit/rewards polish retains the canonical 500-point help, RFID total/blocking distinction, closure safeguards and exact server values; adds adjacent phone errors, read-only email styling and reference-copy feedback.

Loyalty append retains rows on failure, retries the same page, deduplicates IDs and preserves request/page/auth/visibility guards. Focused coverage includes these guards, zero cap, forecast authority, phone correction, Clipboard feedback and localized formatting. Existing theme/fonts/brand/five tabs remain. [Verified results and portable checks](../README.md#figr-approved-ui-polish--01122026); native/iOS/staging/TalkBack and live effects remain unverified.


## T205 — thông số xe/trụ, 30/11/2026

Local implementation, pending integration. Station detail/QR/progress (Views 4/5/6/7; API Screen 5/8/9) → FR-03/04/05, UC-CHG-01/02/03/04, BR-P18/19/45, NFR-US-01/SEC-01 → PKG-3 Stations/Charging, CD-1/SD-1a/b and Driver API §18a/18b. Shared collapsible specifications show catalog voltage/current and server-only effective capability/limiter; both active progress layouts show valid current battery level, approximate capability and optional server bulk milestone. Voltage mismatch stays visible; missing/AC/real-charger payload keeps existing UI. Never assumes 80%, uses estMinutesToFull, declares completion/free connector or modifies Stop/start/time-left policy. Branding/theme and 48dp controls retained.

Acceptance: charging_capability_test covers absent/null/partial/malformed, fractional integer fields, future enums, finite/bounds, zero, target missing and voltage false, VI/EN 320/390px × 100/200% wrapping and 48dp disclosure. charging_capability_api_test checks station/QR/progress independent degradation and withStartContext identity, status/tariff/stop/energy retention. charging_capability_screen_test checks connected station/QR parity without a charging command and both progress layouts/current SoC vs report/milestone nonterminal semantics. Research in architecture; actual checks/limits in README. No new harness, dependencies or backend calls.

Local evidence: 14 new T205 tests, 104 focused regressions and full suite 631/631 passed; analyzer clean, format 265 files/0 changes, diff check clean. Eight bounded isolated readout frames inspected with SDK fonts; native/staging integration remains pending. Final review corrections (integral schema fields, typed estMinutesToFull retention without UI) included.

## T201 — UI13 đóng tài khoản, 30/11/2026

View 10 / SRS UI13 → Must FR-02, UC-ACC-02, BR-P21/36/51, D-AF/D-AG, NFR-SEC-01/US-02 → PKG-3 Profile/Auth/Shared UI. **Đã implement, local fixture đã kiểm; pending integration**, không đánh Done hay xác nhận live financial effects. Contract §6/OpenAPI 0.26.0 thay proposed DAG server fields; trace/signatures/research ở [architecture](architecture.md#t201--đóng-tài-khoản-30112026).

Production Account → Đóng tài khoản (`/profile/close`) tải preview đúng API: số dư, refundable/non-refundable, waived amount và points forfeited. Loading/error/retry không tự POST. Refund mặc định; checkbox waive + explicit checkbox hiểu exact amount không được hoàn sau closure, rồi destructive confirmation riêng. Tất cả năm blocker và unknown blocker hiện hướng dẫn VI/EN (MSG23 không hiện mã kỹ thuật); negative balance fail closed. 409 thay blockers, reset consent và yêu cầu refresh. Busy ngăn double-submit/Back. Timeout/5xx/malformed không giả thành công, không tự retry; unknown giữ khi rời/quay lại hoặc recovery bị revoke token. Success chỉ từ validated `closed:true`, giữ actual receipt/reference/refund IDs trên signed-out route (MSG22), clear auth và reset scope, không rò sang driver sau.

Acceptance fixtures: zero/positive/negative, blockers/unknown, fresh 409 và 401-refresh race, actual JSON body, invalid JSON/closed:false, duplicate, cancel, in-flight logout/new identity, disposal, lost response + revoked tokens, receipt clearing; VI/EN 320/390 × 100/200%, controls ≥48dp và không overflow. Evidence counts/commands/limits thực tế ở [README](../README.md#t201--đóng-tài-khoản-30112026); không chạy closure thật, backend/dependency/T205 không đổi.

## Bộ lọc giao dịch tín dụng — 29/11/2026

View 9 → FR-07/08, UC-PAY-02, BR-P18/20, NFR-SEC-01 → Payments/History PKG-3, CD-1/SD-1a/b → domain CreditLedgerFilter/forFilter, auth-scoped filter notifier và ChargingCreditScreen; dùng Driver API credit/transactions hiện có, không query mới.

Tất cả / Nạp tiền / Trừ tiền (All / Top-ups / Debits) là single choice, selected checkmark + semantics, chip ≥48dp và Wrap. Nạp chỉ kind top_up; Trừ là mọi amount âm, không gom positive refund/adjustment vào Nạp. Chỉ lọc rows đã tải, giữ order/IDs/pages/scroll trong giới hạn extent; append reproject, retry/refresh/Back/resume giữ filter, đổi owner về All. Có hasNext phải nói rõ phạm vi loaded/empty và giữ manual Tải thêm; không auto-fetch, sum hoặc infer payment. historyOnly và invoice/detail CTA giữ nguyên.

Local đã kiểm: 11 mới + 69 regression riêng biệt pass, analyzer sạch; 4/4 capture, 16 frame VI/EN 390px/100% và 320px/200% SDK-font/asset-ready đã xem, không overlap; nội dung dài cuộn. Fixture/offscreen không là nghiệm thu Done/FR/NFR, native accessibility hay staging. Commands/limits ở README, pinned source/license/comparison ở architecture.

## Chi tiết nạp và hóa đơn PDF — 29/11/2026

Views 8/9/11 → FR-07/08/17, UC-PAY-01/02/03, BR-P04/13/14/18/21/22/35/44/51, NFR-SEC-01 → Payments/History PKG-3, CD-1/SD-1a/b → typed `TopUpDetailRepository`/controller/screen, shared DriverApiSession và native PDF opener tại composition. Hợp đồng §14 bước 7/OpenAPI 0.20.0 (main `73750a6012ff837caf84b38fe01d54836bb2cb9f`, PR #280); signatures, dependency choice và provenance ở architecture.

Ledger có canonical `top_up_id` mới hiện Xem chi tiết nạp; không suy ID từ transaction_id, không hứa danh sách pending/failed chưa có API. Detail sở hữu GET-only hiển thị số tiền/điểm/giảm/thanh toán/timestamps server và payment/refund/invoice riêng; labels trung tính cho pending. Back giữ các trang/scroll đã tải. Không tạo top-up/refund hoặc tự mở payment_url; refund done chỉ là Admin đã ghi nhận thủ công.

Invoice thiếu/null/unknown/sai kiểu có copy trung thực mà giữ receipt hợp lệ. Requested/issued/failed/needs_review độc lập payment; chỉ issued + file_available true có PDF, number/date null vẫn hợp lệ. Mỗi click lấy link mới bằng POST bodyless rồi mở ngoài, serialized qua request/launch; giữ raw bytes, config origin/path/token/expiry validation ở Dart/native, không JWT trong browser. 404/409/503/link/native failure có hướng thử lại; copy nêu tải PDF 20–25 giây và quay lại khi link hết hạn. Manual refresh/resume chỉ GET. Auth generation/route owner/background/Back/dispose loại late response; hai route cùng ID không chia sẻ controller.

Local đã kiểm: **56/56 mới = 33 API/parser + 23 flow/UI**, **123/123 regression**, analyzer sạch; **4/4 capture**, 15 frame asset-ready/SDK fonts đã xem ở VI/EN 390px/100% và 320px/200%, actions ≥48dp. Bao gồm receipt hợp lệ/invoice xấu, nullable issued number/date, exact POST + 401/cancel, unsafe URLs, duplicate/later click, background→resume trước old reply, logout, hai same-ID pages/Back và giữ ledger rows/page/scroll. Android debug offline compileDebugKotlin/assembleDebug pass sau targeted namespace compatibility fix ở README. Nội dung dài/ID/VND wrap tại 200%; chỉ đọc nên keyboard không áp dụng. Chưa native journey/iOS/browser/provider/staging/live effects, full suite không chạy; không đánh Done/FR/NFR.

## UI polish — 29/11/2026

| View/function → trace | Implementation và local acceptance |
| --- | --- |
| 5/6 tariff → FR-03/04, UC-CHG-01/02, BR-P02/P18/P19/P34, NFR-US-01 | `TariffCard` gập periods mặc định bằng `ExpansionTile`, giữ thứ tự/band lặp; current/max hold/loading/error/retry ngoài disclosure. Mở/gập không network; Start/draft/refresh guards giữ. |
| 10 Account/profile → FR-02, UC-ACC-02/03/05, BR-P03/16/17, NFR-SEC-01/US-02 | Một logout entry, chọn device/all rồi xác nhận; cancel/duplicate/captured scope/network semantics giữ. GET loadFailed/invalidData dùng callback form-local; Back không global failure/khóa xe. Uncertain PATCH vẫn cần authoritative read và giữ draft. |
| 8/9 History/credit → FR-08, UC-PAY-02, BR-P18/P20, NFR-SEC-01 | `LoadMoreController`/`VisibleRows`: manual append một trang/tap; canonical session/transaction ID; failure giữ rows/retry cùng trang; overlay return giữ rows/page/scroll. Explicit refresh/new owner/top-up posting đọc mới; cancellation/dispose/late-auth guards. Projection session debit ở domain. |
| Shared navigation → NFR-US-01/02 | Đo nhãn theo width/text scale; thiếu chỗ dùng năm icon ≥48dp đúng thứ tự, Sạc giữa, tooltip/full semantics và selected label phía trên. Không cắt từ hoặc clamp scale. |
| 7 active session → FR-04/05, UC-CHG-03/04, BR-P08/P34/P45 | Mode chỉ đọc/Target rõ; readout và metrics trước metadata trong active/paused, giữ các field và thứ tự warning, Stop cố định/capability; bốn mode Start không đổi. |
| 3/4 Discover → FR-03/21, UC-CHG-01/07, BR-P03/P33/P41 | Controls gọn, map 200dp; origin/VinFast/consent hiện hữu. Không thêm GPS/network/ranking; first result heading vào viewport 390px. |
| 15 Rewards → FR-17, UC-PAY-03/04, BR-P34–37 | Giảm heading lặp/hero, CTA đổi khi nạp sớm; giữ 500-point help, summary/history/quote API. |

PKG-3 Profile/Auth/Stations/Charging/History/Payments/Loyalty và Shared UI, CD-1/SD-1a/SD-1b; extension signatures/provenance ở architecture. Large-text energy readout đứng trước vòng tròn; app lifecycle rebuild sau cancel append, giữ rows/page và bỏ late response. Local implementation: focused 89/89, readout/T146 20/20, controller/lifecycle 6/6; analyzer sạch, format 240/0, capture 4/4/17 PNG. Tests: `ui_polish_behavior_test.dart`, `load_more_controller_test.dart`, `ui_polish_pagination_test.dart` và profile/credit/session regressions. README ghi lệnh và giới hạn fixture/native/staging; nghiệm thu FR/NFR còn pending.
## Road-nearest khi không nhập pin — 29/11/2026

View 15 → FR-03/21, UC-CHG-01/07, BR-P03/33/38–41, NFR-SEC-01/US-01 → PKG-3 Stations/CD-1/SD-1a. Blank/≥80% pin dùng consented road-nearest; có SoC giữ smart. Header ngắn “Gần theo đường đi”, “Cách chọn trạm” mặc định thu gọn; không hứa gần nhất toàn mạng. Chỉ mode+Vietmap provenance mới có nhãn này; old server là compatible list/thứ tự đường bộ chưa xác nhận. Thiếu điểm đi mở picker trước request; lỗi provider có retry riêng. Không đổi time-left UI, rank/money trên widget hoặc tự gửi tọa độ. Local checks/limits và research ở [task](../../../docs/tasks/mb-road-nearest.md); pending staging/NFR.

## Time-left — discovery/detail/suggestions/progress, 29/11/2026

Views 3/4/6/15 → FR-03/05/21, UC-CHG-01/04/07, BR-P32/P38–41, NFR-RES-02/03, NFR-SEC-01/US-01 → PKG-3 Stations/Charging/Shared UI; CD-1/SD-1a/b giữ direction, [architecture extension](architecture.md#time-left--shared-typed-payload-29112026), Driver API §3/20 và ADR-0023.

Local implementation: typed nullable range/source/as-of từ station payload và existing progress poll. List compact, tối đa một labelled busy connector; detail mỗi connector độc lập, stale/offline không hứa thời gian trống. Suggestions giữ order/upper-bound ranking server và phân biệt brief status assumption với measured-limit/history/SoC source. Active ring và detailed readout đều giữ trạng thái/Stop/money guards cũ. 80% bulk milestone không phải đầy pin, hết sạc hay Available. Không per-card request/poll, countdown, tính tiền/rank/ETA trên widget hoặc raw fallback codes. Detail là selected snapshot với timestamp; refresh search/reselect để cập nhật.

Acceptance: finite/nonnegative/ordered time-left bounds bội 5; fractional arrival bounds round outward chỉ khi format. Equal bounds hiển thị một giá trị “Khoảng”; missing/null/future/invalid optional estimate giữ status/API response hợp lệ và hiển thị unknown. Old-server scalar wait có nhãn nguồn unknown riêng, không giả history. Theo UX user duyệt, mọi readout mặc định một summary ngắn + mũi tên ≥48dp, chạm mở/thu gọn provenance/as-of/occupancy với Semantics expanded state. 80% luôn visible, unknown vẫn ngắn; source/timestamp accessible qua mở chi tiết, VI/EN và 320/390px × 100/200% text. `withStartContext` giữ estimate; poll/hidden/dispose guards dùng lại. Calibration/coverage chỉ ghi docs, không technical banner sản phẩm. Kết quả thực: [task phase 3](../../../docs/tasks/mb-time-left-phase3.md); pending integration/NFR, không đánh Done từ fixture.

## Phase 3 — điểm thưởng T149 và biểu giá BE-50, 29/11/2026

Views 5/8/15 → FR-03/04/17, UC-CHG-01/02, UC-PAY-03/04, BR-P02/P18/P19/P34–37, NFR-SEC-01/US-01 → PKG-3 Stations/Charging/Loyalty, [Driver API §14a/18](../../../docs/api/DRIVER-API-HOP-DONG.md). Loyalty đọc GET `/loyalty` và lịch sử phân trang riêng: số khả dụng, status none = 0, tổng tích/đổi ròng, lô hết hạn trong 30 ngày và as-of đều từ server. Không cộng lịch sử suy số dư hoặc dùng quote dò số dư. Hiện đủ earn/redeem/restore/expire/adjust 0 có dấu; refresh đầu màn tải lại cả hai phần, retry lịch sử giữ balance. Giữ trợ giúp minimum 500, quote nạp/đổi điểm và refresh sau top-up.

Station list và QR lookup decode cùng nullable tariff typed; màn chi tiết API và xác nhận đầu sạc hiện current/unknown, ngày ICT, mọi khoảng giờ kể cả band lặp, giá giữ tạm tối đa và giá operator niêm yết, không khẳng định VAT. Null/thiếu tariff, lookup đang tải hoặc lỗi chặn Start ở UI/controller. Đến boundary server hoặc mở lại màn yêu cầu đọc mới; chi tiết chỉ lookup connector, không lặp Search/Route có phí. Refresh giá giữ mode/limit draft theo connector ID; auth/selection/cancel/late-response guards còn nguyên. Loading/error không nhận là operator chưa cấu hình; lỗi chỉ retry khi người dùng yêu cầu.

Local acceptance: các nhóm focused đã chọn đều xanh sau sửa hai scroll helper của discovery cho card cao hơn; 210 ca riêng biệt qua các lượt bounded, 25/25 confirmation cuối. Analyzer sạch, format 234/0; 2 capture cases/8 PNG (VI 390/100%, EN 320/200%) đã xem. Đây là fixture/offscreen, pending staging/native/CI và nghiệm thu FR/NFR; full local suite/web không chạy lại. README ghi lệnh và giới hạn; diagram footer planned/mock là lịch sử, không thay contract hiện tại.

## Phase 2 — hồ sơ và đăng xuất BE-49, 29/11/2026

View 10 mobile / SRS view 13 → FR-02, UC-ACC-02/03/05, BR-P03/16/17, NFR-SEC-01/US-02 → Profile/Auth/Shared UI theo PKG-3; extension signature/provenance ở [architecture](architecture.md#phase-2--hồ-sơ-và-đăng-xuất-be-49-29112026). Giữ năm tab, brand và VI/EN; dùng form/route sẵn có, không app/fallback mới.

Acceptance: account mở GET contact riêng; email selectable/chỉ đọc; tên trim 1–100/control, phone VN/E.164/blank removal; PATCH chỉ field đổi. 409 không partial update, draft còn, Back không mang lỗi form sang account/garage. Chỉ server response cập nhật tên, xe/language giữ. Loading/error/retry và keyboard submit có guard duplicate/scope. Logout thiết bị này luôn local clear sau request, không đổi internal cleanup thành network. Logout-all xác nhận rõ mọi thiết bị kể cả máy này, cancel không request, failure không báo thu hồi thành công, 204 clear scope. Late profile/logout không tác động login mới; giữ 401 refresh/cancel/generation.

Local đã triển khai; `phase2_profile_api_test.dart`, `phase2_profile_widget_test.dart` và bounded capture kiểm contract/form/scopes. [README](../README.md#phase-2--hồ-sơ-và-đăng-xuất-be-49-29112026) ghi actual checks/evidence limits; staging/native vẫn pending.

## Phase 1 — hoàn tiền và nghĩa vụ RFID, 29/11/2026

Views 8/9 → FR-07/08/17, UC-PAY-01/02/03, BR-P13/18/20/22/51, NFR-SEC-01 → PKG-3 Payments; Driver API §12/§14 và SRS BR-P51. PKG-3/CD-1/SD-1a/b giữ ranh giới adapter/domain/presentation và server sở hữu tiền; footer planned/mock cũ không thay hợp đồng hiện tại.

GET top-up phân biệt thiếu kết quả/requested, failed và done bằng VI/EN. Done chỉ ghi nhận Admin đã nhập kết quả hoàn thủ công, chưa xác nhận tiền về ngân hàng. Có nút kiểm tra lại; không mở VNPay hoặc tự tạo hiệu ứng hoàn từ trạng thái này. Credit hiển thị số phiên RFID chưa quyết toán; chỉ blocking > 0 giải thích chặn bắt đầu sạc/hoàn dù số dư khả dụng dương. Unresolved có hold không tự chặn. Start không đọc credit locally; server tiếp tục quyết định.

Local fixture đã kiểm trạng thái, payload sai, số đếm 0/không âm/an toàn, cập nhật về 0 và logout/late response; VI 390px/100%, EN 320px/200%, giữ brand và action ≥48dp. `phase1_refund_rfid_test.dart` và regression credit/charging/RFID hiện có; bằng chứng/checks thực ở README. Chưa nghiệm thu native/staging hoặc hoàn tiền thật.

## T96 — Navigation trong ứng dụng Android, 28/11/2026

View 4 → FR-03/21, UC-CHG-01/07, BR-P03/33/41, NFR-SEC-01/US-01 → PKG-3 Stations; extension được user duyệt, [Driver API §19](../../../docs/api/DRIVER-API-HOP-DONG.md#19-t96--navigation-sdk-android-foreground), OpenAPI 0.19.0, ADR 0021. Giữ nguyên preview/manual steps/external maps/search/suggest/năm tab/charging và VI/EN.

Selected station có nút **Dẫn đường trong ứng dụng** trên Android đã cấu hình map. Màn riêng ngoài shell hiển thị consent chia sẻ GPS với PowerMe/Vietmap; chưa consent không GPS, lease, native view hay request route. Bắt đầu lấy GPS mới, không dùng địa chỉ hoặc origin cache. GPS off/denied/provider unavailable có hướng dẫn và external maps. Map chiếm vùng chính, HUD bước rẽ/distance, ETA và nút recenter/mute/End ≥48dp; 320px/200% dùng End full width, không giảm text scale. Idle không có End CTA. Arrival giữ trạng thái và chỉ đề nghị quét QR, không tự sạc.

Acceptance local: consent xuyên adapter/transport; malformed/foreign lease, refresh và 204; duplicate/late/scope/vehicle guards; renew >15 phút/expiry/hung renewal; cleanup race, background/resume, route guard, off-route/arrival; VI/EN normal/narrow, 60.1s → 2 phút và external handoff chờ native cleanup. Focused tests và capture fixture đã kiểm, không gọi đó là GPS/native integration. Cần phân biệt SDK build, emulator và staging/physical driving; trạng thái/evidence cuối ghi ở README và task T96.


T96 End/Cancel follow-up (28/11): cùng trace View 4/FR-03/21/UC-CHG-01/07 →
PKG-3 Stations, `NavigationPage._exit` và `NavigationController.stop`. End/Cancel
chia sẻ handler Back: chờ native cleanup rồi về `/station/:id` của target; giữ
chống bấm lặp, mounted/scope và consent/GPS guards. Widget regression kiểm VI/EN,
cleanup trì hoãn, End/Back lặp và Cancel khi GPS/lease còn chờ; evidence ở README.


## Đổi ngôn ngữ API Account — 28/11/2026

View 10 → FR-02, UC-ACC-02/03, BR-P05/16/17, NFR-SEC-01 → PKG-3 Profile.
Selector VI/EN dùng chung API/legacy, giữ keys/semantics/≥48dp, route/auth/xe và needsRefresh; busy khóa đổi.
Navigation/refresh/thao tác xe/logout-login giữ lựa chọn; app mới về VI. Sáu ca ngôn ngữ trong 65 focused pass;
[README](../README.md) ghi lệnh/evidence/giới hạn; chưa nghiệm thu native/staging, English còn từng phần.

## T163 — Stop sau khi trụ kết thúc, 28/11/2026

Views 6/7 → FR-05/08, UC-CHG-03/04, MSG30, BR-P01/34/45,
NFR-SEC-01 → PKG-3 Charging, CD-1/SD-1a/b và Driver API §5/§12.
HTTP 409 `session_not_stoppable` hiện MSG30 inline đúng VI/EN và đọc lại progress
ngay; GET đang chạy gộp một refresh sau idle. Giữ thông báo qua closed/pending,
khóa Stop/retry; không suy stop proof, posted hoặc số tiền từ lỗi này.
202 rejected và các 409 khác giữ nghĩa riêng. Nguồn MSG30 là UC-CHG-03/§5.3 tại
`origin/wp1/r3-10-srs-sync-27-11` (PR #260 chưa merge), theo yêu cầu trực tiếp user;
main contract/diagrams không bị sửa. Local fixture đã kiểm; pending staging/device.

## T96 — điểm đi Discover → gợi ý, 26/11/2026

Views 3/4/15 → FR-03/21, UC-CHG-01/07, SRS §3.3.1/BR-P03, BR-P33/41,
NFR-SEC-01/US-01 → PKG-3 Stations, existing DiscoveryContext and API search/route.
Discover and Suggestions expose a compact starting-point selector (GPS or selected
address) using DiscoveryOriginPanel's explicit PowerMe/Vietmap disclosures. No GPS
permission or coordinate transmission starts on login; map center is not an origin.
Missing-origin suggestion submission opens the picker without requesting or rendering
the backend's name-only top three. Removing/changing origin or the override clears
submitted recommendations and Route consent; a fresh explicit submission is required.
Non-VinFast vehicles expose “Hiện thêm trạm VinFast” without a fold, default off;
the same shared flag reaches map/list/suggestions/route. VinFast vehicle behavior is
unchanged. Closing an origin panel cancels its pending update; existing clear,
vehicle/auth scope and generation guards remain. GPS does not require address resolve.

Local fixture regressions: RED reproduced the unwanted smart request and hidden
switch; final focused API/widget/location/navigation/presentation checks **62/62 pass**.
Blank/≥80%/zero/decimal SoC behavior, separate Route consent, typed provider errors,
unknown road metrics, GPS failure → address/name search, late GPS/address guards and
scope/override reset are covered. Verification/capture details and limitations are in
README. This is local fixture evidence; actual GPS/provider/staging acceptance is pending.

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


## T148 — stopped RFID pending → statement, 24/11 (current local slice)

Views 6/7/9 → FR-05/08/16/17, UC-CHG-04/UC-PAY-02, BR-P08/34/45,
NFR-SEC-01/US-01 → PKG-3 Charging, existing ChargeProgress/controller/session
screen and owned statement reader (CD-1/SD-1a/b separation; current Driver API).
Confirmed stopped billable RFID pending keeps bounded read-only polling, honest
pending copy and manual Refresh; posted loads its actual statement once. Review,
unknown/legacy and nonbillable states preserve their guards. No RFID Stop/retry,
fake app start/vehicle or client debit/points math.

Two-minute UI budget starts at the first accepted pending reading, includes hidden
and background time, and does not restart on manual refresh. Background performs
no reads. Refresh remains usable after expiry/resume; canceled/late responses do
not create a statement or overlap requests. Budget is not a server cutoff.

Local evidence: 10 new RFID cases and related existing regressions **75/75**, exit 0;
2 capture tests / 4 images cover pending/posted at 390px/100% VI and 320px/200% EN.
Refresh is at least 48dp. Known narrow bottom-tab text overlap remains outside
scope; 320px posted image shows the top of scrollable content. Final analyzer,
format, hashes and limits are linked from README. At phase-two acceptance runtime still awaited upgrade. Phase 3 subsequently
upgraded local after verified backup; see [current T148](../../../docs/tasks/t148-rfid-settlement.md).
T146 notes below are historical and superseded for T148 settlement.

## T146 — all-origin owned sessions, 24/11 (local implementation)

This section supersedes the historical ledger-only History and app-start-only progress descriptions below. Views 5/6/7/9 → FR-04/05/08/16/17, UC-CHG-04/UC-PAY-02, BR-P08/15/17/34/45, NFR-SEC-01/US-01 → PKG-3 Charging/History, current CD-1/SD-1a/b intent/progress separation and the canonical Driver API §5/OpenAPI 0.15.0. The read-only discovery/selection extensions are documented in architecture.md; the diagrams' older planned/mock footers do not override today's API composition.

- Scan/Charge entry and resume read owned active sessions under the actual auth scope, without a vehicle prerequisite. Polls run sequentially five seconds after completion, only on the foreground/current Scan route; leaving/logout/dispose cancels reads and rejects late generations. Exactly one fresh session may be adopted only when no known selection, own app intent, QR lookup or manual editing intervenes. Several sessions display an explicit picker with paging; returning from an external session suppresses immediate re-adoption.
- Progress uses the existing readout/statement UI. Only matching ID **and** scope can reuse an app-start attempt/vehicle/mode. Server origin/capabilities gate Stop; a genuine app stop response loss retains same-key recovery even while `stopping` disallows a new stop. RFID/HMI/free-vend hide both Stop and Retry. Unknown external capabilities fail closed. App start intent survives viewing a different known owned session. Unresolved start/stop blocks switching, with a concise reason.
- Physical stop retains status/final Wh; an ineligible/unbilled RFID session does not poll forever or invent a zero debit/points. Future actual posted statements use the existing owned statement reader. Lifecycle guards still require closed/reconciled, final stop and no review before showing a final statement.
- History reads `view=all`, including unsettled RFID. Compact cards use source/status/date and actual energy/statement amount, with session details retaining unknown vehicle. Null is unavailable; actual zero remains zero. Final statement buttons require lifecycle eligibility as well as `statement_available`. Loading/empty/error/retry and previous/next pages are connected. Credit's ledger/money logic is unchanged.

Acceptance evidence: the 27 new synthetic cases cover typed decoding, bigint strings/nulls/future enums/wrong JSON types, auth A→logout→B, explicit/automatic selection guards, target-scoped stop keys, 0/1/multiple/page discovery, cancellation/resume/5s/no-overlap, late QR/edit protection, no-vehicle RFID navigation with no charge/stop POST, physical stop bounds, future settled RFID and statement ownership failure. Existing QR/four-mode/stop/camera/navigation tests remain. VI/EN are tested at 390px/100% and 320px/200%, including 48dp actions. Final check results are in README; staging/Android device/accessibility certification/physical reader and T148 were pending at T146 acceptance; see the current T148 slice above.

## T96 — garage navigation runtime fix, 23/11

Views 10/3 (garage/default vehicle → Discover) → FR-02/03, UC-ACC-03/UC-CHG-01, BR-P03/17, NFR-SEC-01 → PKG-3 Profile `_FindStationsButton` / Stations discovery through the existing API shell. Replace the vehicle CTA's push with destination `go('/discover')`; account Explore follows the same primary-tab semantics. No route/controller/repository or ownership/selected-vehicle guard change.

Local acceptance: exact duplicate-page-key assertion reproduced from the garage before patch; five new real-`ApiApp` fixture cases plus existing affected checks **38/38 pass**, covering repeated visits, default/nondefault details, Discover selection, vehicle query, no writes, tab and platform-Back handling at normal/narrow-large-text profiles. Account pre-fix evidence is a destination/back-stack mismatch, not a duplicate-key crash. Optional new refresh-harness failures are retained in external logs and do not establish a runtime guard defect or new refresh proof. [README](../README.md#t96--garage-navigation-runtime-fix-2311) records scope/evidence and pending device/integration acceptance.

## T96 — five UX review fixes, 23/11

Local verified; primary accepted all 15 final fixture frames. Native/integration acceptance is pending. This current trace supersedes older client-minimum and formatting descriptions below; earlier implementation/check records are retained as history.

| View/function → requirements | Class/package/dependencies | Acceptance/evidence |
| --- | --- | --- |
| 9/13 redemption → FR-07/17, UC-PAY-01/03, BR-P35 | Payments domain/controller → Loyalty `minRedemptionPoints`; existing API quote/create/status | Blank/0 none; 1/499 blocked without writes; 500/max valid; max+1 invalid. Specific minimum 422 and other point 422 errors clear points/requote without checkout or financial effect. |
| 6/7 manual Stop → FR-04/05/08, UC-CHG-03/04, BR-P01/19/45 | Charging `ChargeSessionScreen` → Shared UI `ChargeFlowPage/FlowPage.action`; existing stop controller | Same confirmation/retry/ownership/lifecycle behavior; ≥48dp Stop hit-testable in the first viewport above tabs at both profiles/languages; action disappears after settlement/review. |
| 4/5 station to QR → FR-03/04, UC-CHG-01/02, BR-P03/18/19 | Stations detail → existing guarded `/scan`, Charging lookup/start | Clear station QR CTA; no lookup or start from the CTA itself; selected-station/vehicle guard retained. |
| 10 add vehicle → FR-02, UC-ACC-02/03, BR-P03/17 | Profile `VehicleAddScreen`; existing catalog/profile controller | Catalog collapses after selection; change/cancel preserves search/brand/plate/default; unknown/removed model clears selection and reopens. Keyboard-inset save remains reachable. |
| 5–10 amount labels → FR-04/05/07/08, UC-CHG-02/03/04, UC-PAY-01/02, BR-P18/19/22/45 | Core `vnd` + Charging/Payments/Profile/Stations presentation | VI/EN integer currency, positive/negative/zero/null and legacy VI default; actual amount and upper cap remain distinct. |

NFR-SEC-01 scope/auth/idempotency guards remain unchanged. `ui_review_fixes_test.dart`, existing top-up/session/modes/vehicle/loyalty tests and `ui_consistency_test.dart`: **101/101 focused**, **287/287 full**, clean analyzer, format **191/0**. One capture batch: **4 profiles / 15 PNGs**, primary accepted without a correction round. The QR helper restores the camera after checking the lazy manual-entry field; Stop's first-viewport proof is unchanged. [README](../README.md#t96--five-ux-review-fixes-2311) records exact logs, full file inventory, partial hash scope and offscreen/header/keyboard limits. Fixtures do not establish full FR/NFR or staging/device completion.

## T96 — UI consistency polish, 23/11

Authorized presentation-only slice; local verified, pending device/integration. Current source SRS/requirements index/API outrank historical diagram mock/planned footers and old Route-ranking restrictions; no requirement or business-policy revision.

| View/function → requirements | Class/package/dependencies | Acceptance/evidence |
| --- | --- | --- |
| 3/4/15 road/suggestion estimates → FR-03/21, UC-CHG-01/07, BR-P03/33/39/41 | PKG-3 Stations presentation + core `estimatedMinutes`; existing search/repository untouched | Ceiling display in VI/EN, zero/unknown preserved; fractional fixture rendered as 6/17 whole minutes, no raw decimals; no ranking or consent changes. |
| 5/6 start modes/presets/session metrics → FR-04/05, UC-CHG-02/03/04, BR-P18/19/39 | Charging presentation + Shared UI `EqualHeightRows`; existing start/session/stop interfaces untouched | Four 2×2 mode cards same size, row metrics aligned, targets/actions/selected semantics retained; measured seconds/overshoot remain real. |
| 9/10 top-up presets/vehicle metrics → FR-02/07, UC-ACC-02/03, UC-PAY-01, BR-P03/13/18–23 | Payments/Profile presentation + shared grid; existing quote/profile repositories untouched | Same-row preset size ≥48dp, taps update original draft, default-vehicle metric grid consistent; existing account summary sizing preserved. |

Cross-cutting visual acceptance: 390px/100% and 320px/200%, VI/EN; long labels/values, natural stacking, singleton rows and reachable taps. Final relevant tests 39/39, including 11 new checks; earlier affected tests 83/83; analyzer clean and full suite on final code 278/278. One visual correction changes normal charging presets to two columns so amount + unit fits one line; tests inspect actual paragraph line boxes and original draft callback. Seven bounded final fixture frames and partial-baseline/header limitations are recorded in README/manifest. No domain/application/data/API/router/composition/config/dependency/brand changes; no claim of staging, native-device or NFR acceptance.

## Phone login — BE-30, 21/11

Views 1/2 → Must FR-01, UC-ACC-01/04/05, BR-P05/16, NFR-US-02/SEC-01 → PKG-3 Auth/domain/application/data/presentation + shared API transport. Existing login accepts **Email hoặc số điện thoại** + password; registration keeps required email/consent and adds an optional phone, without a third API onboarding step. `auth-email` remains the compatibility key. No OTP, Google button, backend or native dependency change.

Acceptance: exactly one `email`/`phone_number` key; blank optional phone omitted; nonblank phone and password preserved verbatim; original phone length ≤32 before separator handling; VN local/84/+84/+840 and international formats follow BE-30. Server owns canonicalization/uniqueness. A generic invalid-credentials message covers email, phone and password without identifying which failed; duplicate phone offers sign-in/another number; locked/rate-limit/connection/profile-bootstrap errors retain distinct handling. AuthScope/generation, transport cancellation, shared 401 refresh and `/me` bootstrap stay in place. Successful API login/registration opens Discover. Submit/keyboard duplicate guards and form values survive failures. Visible labels feed input semantics once; username/telephone/new-password autofill and keyboard actions are covered.

Status: local verification passed: format 12/0, analyze clean, focused 80/80, one full suite 267/267; 24 final offscreen captures in README. Integration is pending. `phone_auth_test.dart` covers wire shape/normalization boundaries/failures/refresh/A→logout→B; `phone_auth_widget_test.dart` checks VI/EN at 390px/100% and 320px/200% with a 220px keyboard inset, duplicate submits, malformed phone, preserved fields and reachable registration submit. English is injected copy for tests/captures; no runtime language switch is added. Integration/device/TalkBack/VoiceOver acceptance is pending. Accounts without a stored phone still require email login; no association is inferred. Coordinator accepted the changed phone fields/errors and 320px/200% layouts. The 390px login-top master-lockup region was observed blank in a capture; decode/paint timing is suspected, not proven. This slice does not claim logo capture verification and did not alter branding or run a third visual round. These are offscreen Flutter renders with SDK fonts and a simulated 220px keyboard inset, not device screenshots or real keyboard/TalkBack/VoiceOver verification.


Publication evidence: [optional phone registration — VI, 390px/100%](images/t96-phone-register.png) and [phone already in use — VI, 320px/200%](images/t96-phone-error.png), copied byte-for-byte from the reviewed offscreen Flutter fixture captures. Both use SDK fonts and a simulated 220px keyboard inset; staging/native acceptance and the login-logo capture limitation above remain pending.

## T145 — trợ giúp sử dụng điểm, 20/11

View 9/13 → FR-07/17, UC-PAY-01/03/04, BR-P34–37 và visual accessibility → PKG-3 Payments → Loyalty presentation. Hai tiêu đề **Sử dụng điểm PowerMe / Use PowerMe points** có nút `help_outline_rounded`, vùng chạm ≥48dp, tooltip theo ngôn ngữ, cùng mở một sheet hướng dẫn. Copy VI/EN: điểm tích sau quyết toán; chọn tiền nạp → nhập điểm/Dùng tối đa hoặc không dùng điểm → kiểm tra trước VNPay; số điểm/mức giảm theo báo giá hiện tại, vẫn nạp được nếu chưa dùng được điểm; cộng đủ tín dụng yêu cầu, trừ điểm khi xác nhận thanh toán thành công; chỉ điểm chưa hết hạn, không chuyển nhượng/tiền mặt. Theo BR-P35 và `loyalty-lots.ts:computeQuote`, đầu hướng dẫn nêu rõ cần ít nhất 500 điểm còn hạn và mỗi lần đổi tối thiểu 500 điểm; dưới 500 vẫn nạp tín dụng không dùng điểm. Đây chỉ là copy: maximum/mức giảm/tỷ lệ/cap theo báo giá động và server xác thực, không thêm validation client hoặc thời hạn seeded.

Sheet có drag handle, SafeArea, nội dung cuộn và nút **Đã hiểu / Got it** luôn chạm được; Back/barrier/swipe đóng theo native. Không CTA điều hướng, đọc dữ liệu hoặc controller trong help. Existing visibility guards được giữ: modal có thể hủy/đọc lại theo lifecycle; draft amount/points và loaded quote không bị xóa, không financial POST/native launch.

Local đã kiểm: focused loyalty/top-up **35/35 pass** (4 ca mới: VI/EN 320px/200%, draft/quote normal và narrow + keyboard inset), analyze sạch. Capture một batch **4/4 pass, 10 PNG**: hai heading 390px VI, sheet VI/EN tại 390px/100% và toàn bộ nội dung cuộn 320px/200%; đã xem hai contact sheets, không correction UI. Kiểm close/Back trong widget suites và barrier/swipe trong capture. Format và evidence tại `E:/Project/PowerMe/.review/t145-points-help`; README ghi giới hạn. Parent/coordinator đã duyệt hai contact sheets, không cần correction/recapture. Không chạy lại full suite/APK; không nghiệm thu FR-17 đầy đủ hoặc staging/device/NFR.

## T145 — Stitch ZIP (6), 20/11

Đây là cập nhật visual/acceptance mới nhất của T145, không thêm feature hoặc thay contract. Baseline điểm khả dụng bên dưới còn giá trị nghiệp vụ; kết quả 228 test/32 capture trước ZIP6 là lịch sử. Coordinator đã xác nhận bốn sửa cụ thể sau một correction batch và một confirmation; không tuyên bố toàn bộ surface hoàn hảo hoặc FR-17/UC-PAY-04 Done.

| View/function → yêu cầu | PKG-3/class và dependency | Acceptance/kiểm thực tế |
| --- | --- | --- |
| 10 Tài khoản/xe → FR-02, UC-ACC-02/03, BR-P03/05/16/17/21, NFR-SEC-01 | ProfileScreen → ProfileController/ProfileRepository; đọc ChargingCredit provider; route Auth hiện có | Identity/tín dụng/xe thật, garage/add/default/credit/points/history/logout giữ hoạt động; count có đơn vị và responsive, logout giữ dialog/scope. Vehicle/credit/navigation/API regression pass. |
| 13 Điểm → FR-17, UC-PAY-03/04, BR-P34–37, NFR-SEC-01 | LoyaltyScreen → LoyaltyController → LoyaltyBalanceRepository ← ApiLoyaltyRepository; minTopUpVnd tại composition | Available 6000 độc lập max 2500; zero/loading/error/retry, zero CTA enabled, private route/current notifier/foreground guards. Badge không tách từ PowerMe ở 320px/200%, refresh ≥48dp; cả VI/EN đã kiểm. |
| 9 Nạp tín dụng → FR-07/17, UC-PAY-01/03, BR-P13/18–23/35/37, NFR-SEC-01 | CreditTopUpScreen → CreditTopUpController/domain repository ← API adapter, không sửa policy/adapter | VND 50.000–2.000.000, quote động; maximum lấy max discount, partial unknown ghi rõ Review payment amount rồi GET authoritative trước VNPay. Giữ 422/409/stable UUID/body/auth/route/cancel/credited/refunded. |

Local checks: format **180 file/0 changed**, analyze sạch; focused **50/50** + API **5/5**, full confirmation **229/229**. Full đầu 228 pass/1 lỗi viewport test; chỉ sửa helper để cuộn tới add/reload và pump frame, giữ assertions. Android debug offline **BUILD SUCCESSFUL in 30s**, chưa cài. Capture confirmation 4/4, 174 PNG/18 scenario mỗi tổ hợp, gồm profile ready/empty-credit-error; loyalty available/zero/loading/error; top-up zero/max/custom partial/unknown/action, invalid amount/points, quote error/loading và pending sau GET. Manifest/preview/log ở README và `E:/Project/PowerMe/.review/t145-stitch6/finalhandoff.json`.

**Giới hạn:** Một số ảnh state/cuộn vẫn thiếu chrome app bar: `390-1x-vietnamese/loyalty-zero-01.png` và `390-1x-vietnamese/top-up-partial-unknown-summary-02.png`; zero đã có body title, pending GET/normal frames có logo. Decoded asset và các assertion lấy mẫu pixel pass không chứng minh mọi header PNG đã paint. Coordinator xác nhận bốn sửa UI đã đạt; không thêm vòng UI/capture. Chưa kiểm device/emulator/iOS, API đăng nhập staging, thanh toán thật hoặc NFR. Lịch sử/điểm sắp hết hạn chờ API T149; quote không reserve điểm, không tạo history/expiry/reserved placeholder hay fake policy. Không mở rộng lớp/method/source diagram. Nguồn ZIP6, sai khác chính sách và main `86285d0` được ghi ở README/design-system; không rebase/reset WIP vì mobile HEAD/main không khác.

## T145 — View 13, điểm khả dụng (20/11)

View 13 và điểm vào View 10 → Must FR-17, UC-PAY-03/04, BR-P34–37, NFR-SEC-01 → PKG-3 Loyalty (`LoyaltyBalanceRepository`, `ApiLoyaltyRepository`, `LoyaltyController`, `LoyaltyScreen`), Payments/top-up và composition. Đã triển khai mobile trên baseline T96 `24239ee`, main đã fetch `c958996`; local đã kiểm: format 21 file sạch, analyze sạch, focused 30/30, vehicle 8/8, full 228/228; 4 ca capture confirmation/32 PNG đã review, Android debug offline thành công (1m 2s). Chưa thực hiện authenticated read staging hoặc kiểm device/emulator/iOS. Guide T145 ngày 19/11 nêu hạn chế VNPay staging/T140; chưa xác minh lại hoặc chạy thanh toán thật.

- Tài khoản API mở private `/loyalty`, không cần xe; Back fallback `/profile`, CTA `/credit/top-up`. Đọc `points_available` từ quote bằng minTopUpVnd do composition truyền, không lấy max_points làm balance. Hiển thị 0 thật, loading/error/retry, refresh foreground/Back; hủy/ignore late theo route/auth generation/dispose và sau invalidate.
- View 9/13 → UC-PAY-03, BR-P35/37: redeem chỉ qua quote/create/status hiện có. Điểm client chỉ bị giới hạn bởi live quote; minimum do 422 server. Maximum discount dùng nguyên giá trị báo giá, selection khác chờ số tiền từ GET trước native checkout. Không tính rate, deduct/earn/reversal local; statement tiếp tục hiển thị `earned_points` server. GET credited/refunded refresh có điều kiện, không instantiate Loyalty khi chưa xem.
- Lịch sử và điểm sắp hết hạn chờ API T149; đảo điểm khi sửa/hoàn phiên còn thiếu nghiệp vụ backend riêng. UC-PAY-04 đầy đủ chưa được nghiệm thu; T149 chỉ là route riêng cho số dư/lịch sử/điểm sắp hết hạn, không cam kết lots/reserved. Quote không giữ điểm; reserved chỉ là mô hình legacy test fixtures. UI ẩn các field đó, không giả 0, version, endpoint hoặc banner kỹ thuật. Legacy fixtures/UI/provider ở test/support được giữ cho shared tests. BR-P36/37 backend, rounding và e-invoice discount chưa được mobile nghiệm thu.

Acceptance/checks: `driver_loyalty_test.dart` kiểm quote zero/below-min/dynamic policy/malformed/null/missing/unsafe, shared 401 refresh, transport cancel, auth A→B và scope/route/dispose guards, private route/CTA/read-only, invalidate + credited/refunded round-trip, non-instantiating status hook và 320px/200% Việt/Anh. `driver_top_up_fault_test.dart` giữ stable key/body, 422/requote/selection reset, 409/replay/expiry/lifecycle và thêm partial-point GET disclosure. `capture_loyalty_test.dart` chụp một batch 390×844 và 320px/200%, Việt/Anh, bằng font SDK và transport fixture; kết quả thực tế ở README.

## T96 — Stitch ZIP (5), bốn chế độ (19/11)

Trạng thái: local fixture đã kiểm; format/analyze sạch, toàn bộ 212 test pass. Batch capture đầu pass 2 ca, 121 PNG ở 390×844 và 320px/200%; visual review đạt trên các ảnh 390px và form/xác nhận 320px/200%, không cần chỉnh UI. Chưa nghiệm thu thiết bị/staging. Mục này thay mô tả energy-only và nút Theo dõi trong các slice T96 cũ bên dưới.

- M06/M07 → View 5, FR-04, UC-CHG-02, BR-P18/19, NFR-SEC-01 → PKG-3 Charging/Stations/Profile, `StartRequest`, `ChargeStartController`, `ChargeStartRepository` và Driver API §17/OpenAPI 0.14. Bốn lựa chọn, preset và nhập riêng Wh/phút/VND; full không có hạn mức. Tóm tắt chỉ có context đã chọn; không suy giá hoặc công suất từ ảnh Stitch. Cap phải đúng mode, kể cả 0; Apply chỉ cho cap dương và tạo key mới. Gửi lại giữ nguyên key/body. Chỉnh sửa sau từ chối/cap giữ cổng, xe, mode và draft đã gửi; Quét lại mới xóa cổng. Pending/active không được chỉnh mode.
- M07 → M08 tự chuyển chỉ sau mã phiên và `effect_confirmed`. Listener cục bộ QR kiểm mounted, foreground, route, attempt, scope và xe; background giữ chuyển màn chờ khi resume. Rời QR/đăng xuất/hủy generation không kéo người dùng trở lại; Back từ M08 giữ lối mở lại rõ ràng, không tự chuyển vòng lặp. Poll status bị hủy khi rời route hoặc ra nền. Accepted vẫn ở M07.
- M08 → View 6, FR-05, UC-CHG-03/04, BR-P01/19/39, NFR-SEC-01 → `ChargeProgress`/`ChargeSessionController`/API adapter. Ring theo mode; full chỉ điện năng quan sát, timed dùng elapsed server, energy dùng Wh, money dùng estimate T134. Các nhãn mode trong phiên chỉ đọc. Hiển thị số thật vượt mục tiêu (10,23/10 kWh), chỉ clamp nét vòng; không tạo timer tự dừng, công suất, SoC, điện áp, dòng hoặc đồ thị giả. Chi phí tối đa theo giá cao nhất được tách khỏi estimate T134 và khoản trừ cuối.
- M09-A/M09/bảng kê → Views 6/7, FR-05/08/17, UC-CHG-03/04, BR-P19/34/45 → `ChargeStopController`, progress và statement BE-22. Tiếp tục chỉ đóng sheet; xác nhận gửi stop theo stable key. Bốn mốc: yêu cầu, phản hồi trụ, chỉ số chốt, quyết toán ghi sổ. ACK không xác nhận dừng hay trả tiền. Phiên kết thúc từ trụ/hệ thống không bị giả thành yêu cầu từ app. Bảng kê giữ debit/points/energy do server trả và bổ sung mode/target khi có context cùng phiên.
- Tương thích 0.13: response start energy thiếu mode/cap mới vẫn hợp lệ. Progress thiếu mode chỉ nhận context từ chính StartRequest đã xác nhận; mode null/lạ rõ ràng không suy ra kWh. Elapsed thiếu là “—”. `unsupported_mode`/thiếu công suất có hướng chỉnh sửa; không fallback dữ liệu runtime.

Acceptance: `driver_charge_modes_test.dart`, `driver_charge_start_widget_test.dart`, `driver_charge_session_widget_test.dart`; Kết quả format/analyze/full regression và capture ghi ở README. Fixture và công cụ chụp ở test/tool; không chứng minh NFR latency, camera native hoặc triển khai API 0.14.

**Đọc bắt buộc trước mỗi slice**, cùng [kiến trúc](architecture.md). Đây là canonical checklist màn hình/chức năng trong mobile; README chỉ hướng dẫn chạy/trạng thái, design-system là visual guide, mock-scenarios là kế hoạch test. Không tạo thêm danh mục requirement cạnh tranh.

## Nguồn và thứ tự áp dụng

- [SRS hiện có](../../../docs/requirements/report3-srs.md): Table 4 UC, Table 5/Figure 9 (15 driver views), §3.2–3.8, §4 NFR, §5.1 BR-P01–45; revision trong repo đến 26/10. [Phiếu v1.3](../../../docs/requirements/registration-form-v1.3.md) 26/10 vẫn candidate chờ Review 2; không tự tuyên bố policy/candidate đã duyệt.
- [Package](../../../diagrams/report4/package/PKG-3/PKG-3.puml), [class](../../../diagrams/report4/class/CD-1/CD-1.puml) và [sequence](../../../diagrams/report4/sequence/SD-1a/SD-1a.puml) là thiết kế triển khai. FR IDs đối chiếu [registration v1.3 trong repo](../../../docs/requirements/registration-form-v1.3.md); UC/BR chi tiết đối chiếu SRS trong repo. Guide ngoài repo chỉ tham khảo tùy chọn, không dependency khi clone. Tên view/trace không tự đổi theo UI cũ.
- Yêu cầu trực tiếp 28/10 mới nhất: **không hiển thị Demo/mock/mẫu/mô phỏng/cảnh báo kỹ thuật trên UI**; dữ liệu vẫn local, chỉ ghi ranh giới trong README. Quyết định này thay badge trong guide cũ. Vẫn giữ cảnh báo nghiệp vụ thật: dữ liệu cũ, trạng thái chưa rõ, không tìm thấy/lỗi tải.
- Không đổi provider/tax/retention/credit/booking policy. WP3 sở hữu Flutter; auth/OCPP/OpenAPI/IPN WP2; credit/invoice/loyalty WP5 chung backend; Theo candidate v1.3 26/10 chưa duyệt: WP2 status/time-left, WP4 suggestion/RQ2 trong backend WP2; không coi phân công candidate đã được duyệt. Nghiên cứu/NFR cần evidence tích hợp riêng.

## Cách dùng và trạng thái trung thực

Trước coding ghi `view → FR/UC/BR/NFR → class/package → dependency/DEC → acceptance` vào phần tiến độ cuối file. Sau coding cập nhật trạng thái và bằng chứng test. “Local” không là hoàn thành Must hoặc đạt NFR. Mỗi row dưới có chức năng, trạng thái cần giữ và phép kiểm để người code không đoán từ screenshot.

**Historical snapshot 28/10 (superseded by 29/10 local coverage below):** discovery `/`, read-only station detail `/station/:id`, account `/profile` đã triển khai local. Search/filter, per-connector status/time/quality, account language và narrow-layout đã kiểm bằng Flutter tests. Đây chưa phải hoàn thành FR-02/03 hoặc tích hợp thật; xem actual commands/evidence trong README.

## 15 view nguồn

| # / view / owner | Trace và mức | Chức năng / trạng thái phải có | Acceptance để nghiệm thu slice | Code hiện tại / phần thiếu |
| --- | --- | --- | --- | --- |
| 1 Login / Auth WP3+WP2 | Must FR-01; UC-ACC-04/05; BR-P05/16; NFR-SEC-01 | Sign-in, validation, invalid/expired, restore trước private route, đăng ký; loading/error không lộ account | Invalid/expired không vào private data; logout/A→B bỏ response cũ; restore/deep-link kiểm ownership | Email hoặc số điện thoại + mật khẩu, logout và refresh qua Driver API. Email đã được người dùng kiểm trên staging; phone mới kiểm local, chờ integration. Token chỉ lưu trong bộ nhớ. |
| 2 Registration & Onboarding / Auth+Profile | Must FR-01/02, UC-ACC-01/03; BR-P05/16; NFR-US-02, SEC-01 | Consent version/time, personal/vehicle info; ≤3 màn; validation/denial/pending/error | Không lưu session/payment data trước consent; hoàn thành ≤3 màn; duplicate submit không tạo đôi; camera/location có fallback khi cho phép | Đăng ký qua Driver API gồm consent và thông tin tài khoản, đã được người dùng kiểm trên staging. Có nhập lại mật khẩu và SĐT tùy chọn (phone mới kiểm local). Bước tạo xe đang chờ tích hợp. |
| 3 Home — Map & List / Stations | Must FR-03, UC-CHG-01; BR-P03/32/38/39/40; NFR-RES-02, SEC-01 | Current vehicle/compatibility; đa operator; tên/địa chỉ/search; năm status + updatedAt/quality; non-VinFast ẩn VinFast-only + override; credit, map/suggestion entry theo nguồn | Search tiếng Việt/không dấu, empty/reset/error/retry; query cũ không overwrite; vehicle đúng; stale riêng offline; null estimate là unknown; 320px/200% | Local name/address search, filters, vehicle compatibility, VinFast override, credit and entry links; map-first selection, road-shaped fixture preview and expandable list. No GPS/live map/status API. |
| 4 Station Detail / Stations | Must FR-03/06, UC-CHG-01/05; reservation UC-CHG-06 Should; BR-P03/32/38–42; NFR-RES-02/SEC-01 | Canonical station/connector, connector type/power/status/update/quality, tariff/report flag, start/report entry; reserve nếu triển khai | Missing ID recovery; mỗi connector status/time độc lập; busy không hứa ETA; nullable tariff không 0; start chỉ sau scope/eligibility | Local connector metadata/tariff/report/start/hold links, independent status/time/quality and missing-ID recovery. No vendor/live service. |
| 5 Start Session sheet / Charging | Must FR-04, UC-CHG-02; BR-P01/06/08/12/17–20/23/29; NFR-US-01/SEC-01 | QR/manual connector, selected vehicle, 4 modes autoFull/timed/energy/cost + unit; credit/minimum/cap; thiếu credit→top-up; pending/accepted/rejected/unknown | Key ổn định theo intent/principal; accepted chưa active; timeout query cùng key; wrong owner/connector bị từ chối; camera deny có manual | Local manual/QR-content resolution, four modes/caps/credit, accepted/pending/rejected/unknown recovery. Camera scanning and backend pending. |
| 6 Active Session / Charging | Must FR-05, UC-CHG-03/04; BR-P01/08/19/20/32/39; NFR-OCPP-02, RES-02, SEC-01 | SOC/Wh/elapsed/cost/credit nullable, pause cause, stop; session/connection/quality/settlement riêng; stale/offline/unknown/review/orphaned | Stop accepted chưa closed; unknown retry cùng key; old/duplicate event bỏ; reconnect resync; handset offline không tự orphaned; không fake tăng meter | Local clock-driven progress/stop, scope/version guards, stale >120s orphaned fixtures, pause/review/failed. No real realtime/OCPP; active/pending do not show reconciliation. |
| 7 Charging Statement sheet / Charging+History | Must FR-05/08/17, UC-CHG-03, UC-PAY-02/04; BR-P02/08/34/37/45; SEC-01 | Closed/pending settlement vs posted; segments/stop reason/final debit/balance/points; statement không invoice | Chỉ csms_billed debit/earn một lần sau authoritative close; station_wallet/unattributed không auto-debit; correction versioned; widget không tính tiền | Local closed-pending vs reconciled-posted statement, aggregate half-up debit, segments/balance/points/stop reason. Station-wallet/unattributed do not auto-debit/earn; no legal invoice here. |
| 8 VNPay Payment / Payments | Must FR-07, UC-PAY-01; BR-P04/05/13/21/22/35/44; SEC-01 | Hosted checkout; kết quả từ CSMS sau IPN/querydr; hóa đơn độc lập | Nút Thanh toán qua VNPay mở một lần sau GET xác minh giao dịch mới và đúng số tiền đã hiển thị. Chọn tiếp tục cho giao dịch có sẵn hoặc khi cần xác nhận số tiền. Resume đọc trạng thái. | Driver API và cầu nối trình duyệt đã nối. Fixture trong `driver_top_up_fault_test.dart`. Chờ smoke VNPay sandbox trên thiết bị. |
| 9 Charging Credit & Top Up / Payments+Loyalty | Must FR-07/17, UC-PAY-01/03; BR-P13/18–23/35/37; SEC-01 | Số dư/sổ cái thật, báo giá điểm, nạp từ tab Tín dụng hoặc kết quả thiếu tín dụng | Lỗi chưa rõ dùng lại cùng UUID/body; 422 tải báo giá và chọn lại điểm; GET credited tải lại số dư/sổ cái | Đã nối credit/ledger/quote/create/status qua Payments; dòng có top_up_id mở detail sở hữu và invoice PDF. Không có API danh sách pending/failed. Local fixture đã kiểm, chờ staging. |
| 10 Profile & Vehicles / Profile | Must FR-02, UC-ACC-02/03; BR-P03/05/16/17/21; NFR-SEC-01 | Own profile, add/update/remove/select xe, brand/connector/model; closure chỉ khi non-negative + no open top-up/session; refund nguồn gốc; language | Ownership server; vehicle switch refresh compatibility; late old scope bỏ; CRUD validation/concurrency; language qua navigation/text scaling | Local owned profile/name/language and vehicle CRUD/select/revision checks, logout and eligible closure request. No real closure/refund/auth persistence; English copy partial. |
| 11 History & e-Invoices / History | Must FR-08, UC-PAY-02; BR-P04/08/14/21/44/45; SEC-01 | Session/statement tách top-up/invoice/credit ledger; invoice pending/issued/failed; owned detail/download | Wrong owner reject; invoice fail không rollback credit; issued immutable adjustment; empty/paging/retry/stale snapshot | API owned sessions/statement và credit ledger có Tải thêm; top_up_id mở owned GET detail, invoice requested/issued/failed/needs_review riêng payment và PDF ngoài qua link ngắn hạn. Local fixture/build đã kiểm; browser/provider/iOS/staging còn pending. |
| 12 Report Fault sheet / Support | Must FR-06, UC-CHG-05; BR-P42; SEC-01 | POST mô tả 5–500 ký tự cho ID cổng từ chi tiết trạm hoặc QR; pending/saved/error/retry | Chỉ báo đã gửi sau 201; báo trùng 409; chỉ đánh dấu cổng theo `reported_issue` | Đã nối FE-17 qua Support theo PKG-3. Ngưỡng BR-P42 do CSMS xử lý. Chờ kiểm staging. |
| 13 Loyalty Points / Loyalty | Must FR-17, UC-PAY-03/04; BR-P34–37; SEC-01 | Balance/lots/expiry30 days, earn/redeem/expiry/reversal; redeem chỉ top-up; không tier Must | Race/expiry/refund/reversal consistent; server rate/version; no earn fees/unattributed; empty/error | API-backed available points via read-only top-up quote; redeem via existing top-up flow. Lịch sử và điểm sắp hết hạn chờ API T149; đảo điểm khi sửa/hoàn phiên còn thiếu nghiệp vụ backend riêng. Quote không giữ điểm; mô hình reserved/ledger cũ chỉ dùng trong test fixtures. |
| 14 Reserve Connector sheet / Stations | **Should** FR-20, UC-CHG-06; BR-P24–31; SEC-01 | One active hold/driver+connector; compatible/online/credit; fee/free-cancel cutoff trước confirm; countdown/cancel/fulfill/expire/void | Boundary cutoff owner chốt; duplicate/race no double fee; offline/fault/taken/operator cancel→void no fee; state thiết bị không thành status thứ sáu | Local quote/fee/cutoff disclosure, single hold, cancel/fulfill/expire/no-fee void and countdown. Should; fixture policy and real Reservation-profile support pending. |
| 15 Suggested for You / Stations | Must FR-21, UC-CHG-07; BR-P03/32/33/39–43; NFR-RES-01/03/04 | ApiApp hỏi pin hiện tại (không bắt buộc), dùng mốc 80% để ước tính và hiển thị tối đa 3 trạm tương thích theo thứ tự server | Số hữu hạn từ 0% đến 100%; bỏ trống hoặc pin từ 80% trở lên hiển thị trạm phù hợp và lý do thiếu ước tính; 50-station evaluation cần thực nghiệm | T96 ApiApp dùng hợp đồng smart search hiện có. Form pin/mục tiêu và Fastest/Cheapest trong harness là kịch bản fixture lịch sử. |

Availability alert UC-CHG-08 là **Could**, không lẫn 15 view/Must. Hỗ trợ phụ: QR/manual entry, vehicle edit, statement/invoice/top-up detail, logout confirm. Không thêm fake screens để đủ số.

## NFR / invariant áp dụng xuyên màn

- NFR-US-01: QR→bằng chứng Started ≤10s p95 staging; NFR-US-02: onboarding ≤3 màn. Widget test không chứng minh hai NFR này.
- NFR-OCPP-02: CSMS→UI ≤3s p95; NFR-RES-02: status→app ≤5s p95. Freshness >2 heartbeat theo BR-P39; chưa có heartbeat/runtime đo thì không tự suy threshold từ screenshot.
- NFR-RES-01 suggestion ≤2s p95/50 stations; RES-03 range coverage; RES-04 comparison experiment theo SRS §4, protocol còn cần thống nhất candidate. Không claim fixture là research evidence.
- NFR-SEC-01: own-driver/role trên 100% API, backend enforced. AuthScope local/test không phải đăng nhập hoặc security certification.
- Integer VND/Wh/W/seconds; UTC stored/ICT shown; null không zero; widgets không tính money/rank; accepted không completed, return không paid. Pending/unknown/rejected/failed tách rõ.
- Visual acceptance mỗi slice: brand đúng, 20px gutter/8px scale/12px card/48px targets, Việt đọc được, 320px/200% text không overflow, focus/semantics; không dead button hoặc developer warning. Montserrat chưa được bundle/license bàn giao.

## Tiến độ slice hiện tại

**T96 review Vietmap và quyền vị trí**. Views 3/4/15 → FR-03/21, UC-CHG-01/07, BR-P33/41 → Stations, composition và API adapter. Chọn GPS/địa chỉ có thông báo gửi tọa độ cho PowerMe. Có thể bỏ điểm đi ngay dưới ô tìm trạm. Việc gửi từ khóa, mã địa chỉ hoặc tọa độ sang Vietmap cần thao tác xác nhận theo từng luồng. Lỗi cấu hình Vietmap hướng về tìm theo tên, lỗi dữ liệu hướng về sửa đầu vào/điểm đi, lỗi tạm thời cho thử lại. Kiểm bằng fixture và asset manifest trong các test discovery/Vietmap. Kiểm thiết bị và phân quyền key thật còn chờ.

**T96 Phần 2 — pin hiện tại trên ApiApp, chờ smoke trên thiết bị**. View 15 → FR-21, UC-CHG-07, BR-P33/41 → Stations PKG-3, `ApiSuggestionsScreen` và `ApiStationRepository`. Người lái có thể để trống pin. Pin dưới 80% dùng để ước tính đến mốc 80%. Pin từ 80% trở lên vẫn giữ số đã nhập và hiện các trạm phù hợp kèm lý do thiếu ước tính. Widget fixture kiểm nhập liệu, truy vấn và xác nhận dùng điểm đi trong `driver_discovery_widget_test.dart`. [Kiến trúc](architecture.md#t96-discovery--1311) · [Kịch bản kiểm thử](t96-driver-api.md#5-kiểm-thử-tìm-trạm-và-gợi-ý-trên-emulator).

13/11 **T96 discovery — API mode, kiểm local bằng fixture, chờ smoke đăng nhập**. Views 3/4/15 → FR-03/21, UC-CHG-01/07, BR-P03/33/38/39/41 → Stations/Profile/Shared UI PKG-3. Từ Tài khoản mở Khám phá, map dưới thanh tìm trạm với bộ lọc và điểm đi thu gọn. Kết quả phân trang 20, xe mặc định, VinFast override và tình trạng theo backend. Chi tiết đọc snapshot trạm vừa chọn và hiển thị từng cổng theo ID backend. Gợi ý lấy 3 trạm theo thứ tự backend, hiện tầm pin, lý do reach, cổng được chọn và các giá trị nullable. Có luồng riêng tìm và xác nhận địa chỉ, vị trí foreground theo thao tác người dùng, đường Vietmap chỉ sau khi chọn trạm và yêu cầu. Nếu thiếu Tile vẫn có danh sách và tóm tắt tuyến. Các CTA sạc, QR, thanh toán, đặt chỗ và hỗ trợ chưa mở trong API mode. [Kiến trúc](architecture.md#t96-discovery--1311) · [Hợp đồng và kiểm thử](t96-driver-api.md).

14/11 **T96 discovery theo Stitch**. Khám phá đặt hai nút Gợi ý và đổi chế độ trên cùng hàng ở 390 px, xếp dọc khi hẹp hoặc chữ lớn. Bản đồ và Danh sách dùng chung thẻ với từ khóa, bộ lọc và trang hiện tại. Gợi ý hiển thị điểm đi đã chọn, xe mặc định, pin nhập tay và kết quả đầu có ước tính nổi bật theo thứ tự backend. Chi tiết phân biệt trạng thái báo về với khả dụng theo `available_now`. Xem trước tuyến đặt bản đồ và polyline lên trước tóm tắt đường bộ. Trên máy không hỗ trợ bản đồ, cảnh báo gọn giữ danh sách và tóm tắt tuyến dễ thấy. Kiểm thử fixture trong `driver_discovery_widget_test.dart`. Kiểm Tile và polyline native khi chạy Android.

**T96 Phần 3 — xem trước tuyến trong chi tiết trạm**. Views 3/4 → FR-03/21, UC-CHG-01/07, BR-P33/41 → Stations/Shared UI. Khung bản đồ có dải tuyến ô tô viền đậm và chú giải các màu giao thông trên tuyến. Khi có chỉ dẫn, **Bắt đầu xem trước** mở một chặng với biểu tượng hướng rẽ, nội dung từ API và khoảng cách đến chỉ dẫn tiếp theo. Các nút **Chặng trước**, **Chặng tiếp**, **Kết thúc** điều khiển bản xem trước thủ công. Đổi điểm đi hoặc tuyến sẽ đóng chặng đang xem. Khi thiếu Tile, vẫn đọc được quãng đường, ETA và chỉ dẫn nếu API có trả. [Kiến trúc](architecture.md#t96-discovery--1311) · [Kịch bản thiết bị](t96-driver-api.md#xem-trước-chỉ-dẫn-và-giao-thông-từng-đoạn). Kiểm thử fixture bao gồm đoạn thiếu dữ liệu và thao tác ở 320 px, cỡ chữ 200%. Hiển thị native chờ smoke trên thiết bị.

30/10 **map-first Discover — đang kiểm local / pending integration**: views 3/4/15 → FR-03/21, UC-CHG-01/07, BR-P03/32/33/38–43, NFR-RES-01/02/03/04 + visual acceptance → PKG-3 Stations/Profile/Shared UI/composition, optional route capability bên cạnh WF01 StationRepository. Discover là map chính có pin tên/công suất/cổng trống, search/filter/xe/credit, pan/zoom/reset, thẻ kéo trạm/list. Hai lối chọn: tap pin hoặc Gợi ý với pin/target và nearest-road/fastest/cheapest → road preview ETA/traffic/pin. Thiếu route/unknown pin hiện riêng; không đường chim bay fallback. Ba tab và detail/start/hold/credit còn nguyên. Đây là yêu cầu trực tiếp override UI Navigate/fallback nguồn; không thay SRS/backend hoặc thuật toán thực. Xem extension architecture và map-first research; kết quả kiểm thực tế ở README.


30/10 **review 8 điểm — local đã kiểm / pending integration**: views 4/6/10/12/15, lỗi và receipt ở 5/7/8/9/11/13/14 → FR-02/03/05/06/21, UC-ACC-02/03, UC-CHG-01/03/05/07, BR-P39/41/42 và visual acceptance → PKG-3 Shared UI/presentation/router; giữ WF01 controllers/interfaces/scopes. Điểm 1–2 giữ layout đã sửa, gộp khoảng trống cổng còn thừa. Đã kiểm error live-region/blank không chiếm chỗ, receipt chỉ sau saved ACK, rank/reason từ model/không metadata rỗng, email full-width có nhãn/chỉ đọc/chọn-copy được, back push/pop hoặc fallback /profile, 3-tab lifecycle, ValueLine cuối receipt không divider đôi và 320px/200%. Full suite 66/66 pass; sau chỉnh cuối email, 12/12 test liên quan pass; format 76 files/0 changes; analyzer clean; capture 1 pass/40 PNGs/5 sheets. Đã xem cả 5 sheets và ảnh full-size được tạo lại, email hết gãy ký tự ở 390px. Bốn logo giữ nguyên SHA-256. Không thêm dependency/business logic hay đổi getter/controller. Chi tiết file, ảnh và giới hạn trong README; chưa kiểm device/API hoặc chạy lại build web ở slice này.

30/10 **review 3-tab/brand — local đã kiểm / pending integration**: views 1/2/3/4/5/6/14 → FR-03/04/05/20, UC-CHG-02/04/06, BR-P18/24–31/39, NFR-SEC-01/visual acceptance → PKG-3 composition/router + Shared UI + presentation; giữ nguyên WF01 controller/repository/models. Ba tab chỉ đổi route; không tạo start/stop/hold, không reset key hoặc subscription đang sống. `/reserve` không có connector chỉ xem hold hiện có hoặc hướng dẫn chọn trạm; Should, phí/cutoff vẫn phải xác nhận riêng. Tín dụng trước search; thông tin trạm/tariff/disclosure cùng card. Main logo cho auth/header, secondary gốc cho dịch vụ sạc; asset SHA giữ nguyên, nền đen xử lý runtime trên đúng màu surface. Acceptance: giữ active/unknown qua tab, restore/auth logout, reserve-empty không tạo hold, 320px/200%, pixel background rich black/graphite và visual capture. No API/dependency/policy changes. Final evidence: 75 Dart files / 0 format changes, analyzer clean, 58 tests pass, capture 1 pass / 38 PNGs / 5 sheets, web build pass 45.7s. Exact checks and limits in README.

30/10 **visual review fix — local, pending integration**: views 1–15 giữ nguyên routes/functions; trọng tâm 3/4/6/7/9/10/11 theo FR-03/05/07/08 và NFR-US/visual acceptance. Chỉ presentation/Shared UI theo PKG-3; không đổi WF01 domain/controller/repository hoặc financial policy. Đã đọc tham khảo discovery/charging/brand của app standalone cũ, so nguồn crop với brand board, chỉnh surface hierarchy, SOC/grid/key-value, badge, quick actions/profile menu và schematic/history. Home 390×844 đã xem ảnh mới: thấy trọn trạm đầu, giữ 48px targets; narrow/200% dùng layout adaptive/cuộn. Kết quả kiểm mới, bộ 36 ảnh và giới hạn được ghi đầu README; bằng chứng 29/10 dưới đây là lịch sử.

29/10 group 1 **local đã kiểm / pending integration**: views 1/2/10 + selected-vehicle discovery; FR-01/02/03, UC-ACC-01/02/03, BR-P03/05/16/17, NFR-US-02/SEC-01. AuthRepository/AuthController + ProfileRepository/ProfileController/Vehicle theo PKG-3, extension ghi architecture.md; WP2 auth/OpenAPI và policy còn pending. Login có validation/rejection, onboarding 3 bước consent/account/vehicle, profile sửa tên + CRUD/select xe, logout confirm và route gate. Default Hyundai IONIQ 5; giữ VinFast-only exclusion. Không hoàn thành account closure/refund hoặc real authorization.

Evidence: full suite **18 pass**, analyze clean, format 38 files, capture **1 pass / 9 images**. Bao phủ consent/duplicate/race/late login/restore/dispose, account switch/new generation, vehicle ownership/revision/CRUD/empty recovery, navigation/deep link allowlist và 320px/200%. Các row 1/2/10 “chưa làm auth/CRUD” phía trên là baseline 28/10 và được supersede bởi tiến độ này; các phần khác vẫn pending. [Chi tiết và research](auth-profile-slice.md), [actual commands/limits](../README.md).

28/10 redesign `/`, account, detail: trace rows 3/4/10; package Stations/Profile/Auth-value-object/Shared UI/Composition; controller/repository theo [architecture](architecture.md). Read-only connector details/search không gọi command/tiền. Baseline HEAD bằng `refs/powerme-sync/heads/main` tại `91d8ec0`, không divergence. **Implementation local đã xong; tests guard/query/vehicle/clear/dispose, routes/search/filter và 320px/200% đã pass. Coordinator đã review discovery preview: rõ chữ, giữ brand, không blocker.** Kết quả cuối và limitation sẽ ghi README; không tự đổi toàn bộ rows thành Done.


## Groups 2–4 implementation trace — 29/10

Group 2 local logic checked: views 3/4/12/14/15 → FR-03/06/20/21, UC-CHG-01/05/06/07, BR-P03/24–33/38–43, NFR-RES-02/SEC-01 → Stations/Support PKG-3, StationOption and injected action repositories. Five new boundary tests plus all 18 existing tests pass (23 total). Authoritative quote validation, minimum credit, same-key concurrency, inclusive expiry-minus-five-minute cutoff, no-show/late fee once, cross-owner expiry, no-fee void, report acknowledgment, QR identity validation and battery/target/range/cost consistency checked. UI connected: schematic/list, explicit VinFast override, suggestion form/results/address copy, tariffs/report/hold disclosure/cancel. Final interaction/scaling/captures pending. Reservation defaults and maps/estimate parameters remain local fixtures; no API or research success claimed.

Next group 3: views 5/6/7 → FR-04/05/08/17, UC-CHG-02/03/04, BR-P01/08/12/17–20/23/29/34/37/39 → exact WF01 ChargingController/ChargingRepository/StartRequest/CommandOutcome/SessionSnapshot/Statement and typed enum amendments above. Acceptance: 4 modes/credit caps, accepted before effect, original-key unknown recovery, version/scope/session guards, 120-second stale and adapter orphaned states, limit/cutoff stop, settlement/statement once. WP2 APIs/realtime and WP5 ledger remain pending integration.

Then group 4: views 8/9/11/13 → FR-07/08/17, UC-PAY-01–04, BR-P04/13/14/18–23/34–37/44/45 → Payments/History/Loyalty PKG-3. Acceptance: one open top-up, return/close/unknown only query, late verified result, points reserve/commit/release, atomic duplicate money, owned history/invoice separation and full private navigation. Provider/tax/policy choices are fixture-only and not approved.

## Final bounded verification — 29/10

All 15 source views and supporting subflows have local routes and functional mock adapters; the final column above is current local coverage, not completion of backend Must/NFR acceptance. Groups 3/4 described as “next” earlier are now implemented locally and superseded by this status. No shared docs/diagrams/backend changes.

Trace: views 5/6/7 → FR-04/05/08/17, UC-CHG-02/03/04, BR-P01/08/12/17–20/23/29/34/37/39/45 → WF01 ChargingController/interfaces/models, injected mock charging engine. Views 8/9/11/13 → FR-07/08/17, UC-PAY-01–04, BR-P04/13/14/18–23/34–37/44/45 → Payments/History/Loyalty public repositories and scoped controllers/providers. Runtime extensions and pending API/realtime contracts are recorded in architecture.md. UI never computes final money/rank or calls OCPP.

Current suite: 51 local tests; analyzer clean; 72 Dart files formatted; one capture test produces 35 current images plus five regenerated contact sheets. See README for final build timing and exact rerun results. Assertions cover no reconciliation label during pending/active, closed settlement-pending, original intent recovery, same-key/cross-owner concurrency, 4 mode/cap/cutoff, aggregate half-up/once-only statement, late/duplicate payment, independent invoice failure, point expiry/release/compensation, owned history, report ACK and reservation boundaries. Full-app widget journeys cover low credit → top-up → start/stop → statement/history/points, starting a second session, safe checkout back navigation, human report labels and Home jump-to-list. Narrow 320px/200% text checks cover the remaining flows; this is not device accessibility certification.

All five current contact sheets visually inspected: supplied logo/palette retained, Vietnamese readable, no technical mock banners, report label human-readable and active/pending reconciliation corrected. Three obsolete generated start/profile previews removed only under mobile/build/previews. Real map/camera/payment/auth persistence/backend/realtime/device integration, full English localization, legal invoices, final policies and research/NFR measurements remain pending as detailed in README. Optional availability alerts remain unimplemented (Could).

30/10 **Google Maps SDK rollback — user request**: FR-03/21, views 3/4/15 keep local map/route presentation. Removed Google-specific dependency, native configuration, providers and unused geographic fixtures. RoadMapCanvas and existing repository/controller boundaries retained; real maps/routing remain pending. Verification and limits in README.

30/10 **Vietmap UI/location**: view 3 → FR-03/UC-CHG-01, NFR quyền vị trí/khả dụng → Stations + composition/Shared UI. Yêu cầu trực tiếp cho phép map-provider network và hai dependency, thay giới hạn no-network của local slice chỉ cho bản đồ. Live street dark map, foreground locate opt-in, service-off/denied/deniedForever/timeout, missing config/style timeout/retry. Station lat/lng, routing/traffic/ranking/BE chưa tích hợp; không fake schematic lên map địa lý. Xem [setup/research/checks](vietmap-setup.md).

30/10 — hai trụ Đông Hòa theo yêu cầu trực tiếp: views 3/4/5 → FR-03/04, UC-CHG-01/02, compatibility BR-P03 và quyền vị trí → Stations/Charging composition hiện có. Local đã kiểm: hai fixture CCS2 geolocated, search/filter chung pin/list, chọn marker → sheet/detail/start; camera không giả GPS. 82/82 tests pass, analyzer sạch. Chưa xác minh native map với key/thiết bị; không routing/ranking mới. Chi tiết tọa độ/nguồn/giới hạn: vietmap-setup.md.


30/10 **QR tab — yêu cầu trực tiếp, local/pending device**: view 5/6 → FR-04/05, UC-CHG-02/03, BR-P18/39, NFR-US-01/SEC-01 → PKG-3 Charging/Stations/router. Ba tab Khám phá/Quét QR/Tài khoản; camera QR thật + nhập mã, resolve canonical rồi confirmation; không auto start. Phiên/lệnh unknown giữ shortcut theo dõi và khóa nhận cổng mới. Acceptance: duplicate scan, URL lạ, camera denied/manual, foreground/background/route dispose, existing active/unknown/session subscription/auth logout; evidence README. Quyền camera và mobile_scanner đã được user duyệt; không BE mới, không thay policy.

## T96 slice 1 — đăng nhập và hồ sơ qua Driver API

Views 1/2/10 → FR-01/02, UC-ACC-01/02/03, BR-P05/16, NFR-SEC-01 → PKG-3 Auth/Profile/composition. Người dùng đã xác nhận login/logout/register trên staging. Account đọc hồ sơ và xe từ `/me`. Đăng ký staging dùng phiên bản consent từ cấu hình local, gồm đồng ý rõ ràng và thông tin tài khoản. Kiểm thử fixture bao phủ dữ liệu sai, gửi lặp, lỗi API và kết quả chưa xác nhận. Vehicle step và CRUD chưa được tích hợp trong slice, vì vậy NFR-US-02 gồm xe chưa được nghiệm thu. [Kịch bản và giới hạn kiểm thử](t96-driver-api.md).

Review T96 hồ sơ xe (màn 2/10, FR-01/02, UC-ACC-01/03, NFR-SEC-01): Auth/Profile dùng hợp đồng BE-34 và phiên Driver API hiện có. Ca hồi quy kiểm ghi sau khi hết hạn token, phân biệt 404 theo thao tác, lỗi biển số giới hạn trong form và bảo toàn form khi tải lại sau kết quả chưa rõ. [Kịch bản kiểm thử xe](t96-driver-api.md#4-kiểm-thử-xe-qua-tunnel-api).

Run `lib/main.dart` đọc `config/api.local.json` rồi mở màn hình đăng nhập Driver API. Thiếu hoặc sai cấu hình thì hiển thị lỗi kết nối. `DriverAppTestHarness` trong `test/support` giữ kiểm thử các màn chưa tích hợp. Fixture API kiểm tra startup và luồng account. [Hướng dẫn T96](t96-driver-api.md).

## T96 slice 2 — Xe của tôi qua BE-34

View 10 (RP3 màn hình 13) → FR-02, UC-ACC-03, BR-P03/17, NFR-SEC-01 → PKG-3 Profile/Auth/composition. **Tài khoản → Xe của tôi** hiển thị biển số, mẫu, chuẩn cổng và xe mặc định từ `/me`. Tài xế thêm xe từ danh mục, đặt xe mặc định hoặc xác nhận gỡ. BE-34 chỉ hỗ trợ đặt mặc định cho xe đã lưu. Phần sửa biển số hoặc mẫu xe trong UC-ACC-03 chờ API. Liên kết xe với lịch sử phiên thuộc backend (BR-P17).

Fixture HTTP/widget kiểm tra hồ sơ trống, danh mục tải/lỗi/rỗng/thử lại, kiểm tra trường bắt buộc, thêm/đặt mặc định/gỡ xe, mặc định do server chỉ định lại, 409/404 và tải lại hồ sơ khi kết quả chưa rõ. Chờ người dùng kiểm thử API thật theo [kịch bản T96](t96-driver-api.md#4-kiểm-thử-xe-qua-tunnel-api).

View 2 (FR-01, UC-ACC-01, PKG-3 Auth) kiểm tra ô **Nhập lại mật khẩu** khi gửi bước tài khoản, được bao phủ bằng test API và harness. Giá trị phải khớp từng ký tự, kể cả khoảng trắng. API chỉ nhận mật khẩu gốc. Dùng `Form.validate()` và validator của `TextFormField` theo [mẫu Flutter trong SDK](https://github.com/flutter/flutter/blob/c9a6c484230f8b5e408ec57be1ef71dee1e77020/examples/api/lib/widgets/form/form.0.dart), giấy phép BSD.

## T96 — giao diện đăng nhập theo Stitch

View 1 (RP3 Table 5, UC-ACC-04/01, FR-01, BR-P05/16, NFR-SEC-01) → PKG-3 Auth presentation. `AuthScreen` dùng lockup PowerMe gốc, form email/mật khẩu trên nền tối và liên kết đăng ký theo cấu hình hiện có. Kiểm thử local bao phủ bàn phím ở 320 px/200%, ẩn/hiện mật khẩu, trạng thái đang gửi, gửi lặp và lỗi API 401/429/kết nối. Flutter analyze sạch, 116 test pass và ảnh Flutter 390 × 844 đã kiểm tra bằng mắt.

## T96 — giao diện đăng ký và thêm xe theo Stitch

- View 2 → FR-01, UC-ACC-01, BR-P05, NFR-US-02 → PKG-3 Auth presentation và Shared UI. Đăng ký API giữ hai bước đồng ý và thông tin tài khoản, dùng logo gốc, nhãn trường riêng và xác nhận mật khẩu. Bước xe thứ ba chỉ thuộc harness kiểm thử cũ.
- View 10 → FR-02, UC-ACC-03, NFR-SEC-01 → PKG-3 Profile. **Thêm xe** tìm theo hãng hoặc tên mẫu và chọn trong danh mục BE-34. Thông số của mẫu đã chọn lấy từ API, biển số vẫn bắt buộc, nút lưu ở cuối form. Kiểm thử local bao phủ lọc, giữ lựa chọn, mẫu bị gỡ, thông số nullable, payload lưu và cuộn ở 320 px/200% khi có bàn phím. Kiểm thử trên thiết bị và staging cho giao diện này còn chờ.

## T96 — nhà xe Stitch và ảnh BE-38

View 10 → FR-02, UC-ACC-03, BR-P03/17, NFR-US-02/SEC-01 → PKG-3 Profile và Shared UI. **Xe của tôi** làm nổi bật xe mặc định. **Nhà xe** liệt kê xe đã lưu và mở **Chi tiết** hoặc **Quản lý xe**. Chuyển xe mặc định và gỡ xe đều có xác nhận. Thông tin xe đã lưu chỉ đọc theo hợp đồng PATCH hiện tại. Dashboard, nhà xe, chi tiết, quản lý và preview mẫu xe dùng ảnh Wikimedia hoặc ảnh mặc định theo BE-38. Xe phụ và danh mục có ảnh thu nhỏ. Ghi công của xe phụ xem ở Chi tiết, ghi công danh mục nằm ở dòng mẫu hoặc ở preview khi đã chọn. Fixture kiểm tra xác nhận/hủy, ảnh tải lỗi, ảnh thiếu và tách header khỏi Driver API. Smoke Android với staging còn chờ.

## T96 — tinh chỉnh giao diện và chỉ số đường bộ

- View 1, 2, 10 → Auth, Profile, Shared UI. Dùng lại logo PowerMe và thang chữ theo vai trò cho tiêu đề, nhãn trường, thông số xe. Giữ luồng API và nội dung đăng nhập, đăng ký, quản lý xe.
- View 3, 4, 15 → FR-03/21, BR-P33/41 → Stations và ShellRoute. Gợi ý mở từ nút trong Khám phá, đọc kết quả Vietmap khi có, và thẻ trạm chỉ lấy tuyến riêng sau khi xác nhận điểm đi được gửi cho Vietmap. Kiểm thử widget ở 320 px/200% bao phủ nút điều hướng, xác nhận/hủy và km/thời gian. Smoke Android với API thật còn chờ.

**T96 — điều hướng và tra mã QR**. View 1/2/3/5/10 → UC-ACC-01/04, FR-04, UC-CHG-02 (bước chọn cổng), BR-P10 và NFR-SEC-01 → ShellRoute, Charging và Stations (PKG-3). Đăng nhập hoặc đăng ký vào **Khám phá**. Ba tab theo thứ tự **Khám phá / Quét QR / Tài khoản**. Với xe mặc định, camera hoặc nhập mã tra được trạm và trạng thái cổng qua API. Từ chối quyền camera vẫn nhập được mã. Thiếu xe, sai mã và lỗi tra cứu có hướng dẫn tiếp theo. Kiểm local bằng transport fixture và scanner fake trong `driver_api_widget_test.dart`, cùng smoke navigation harness trong `three_tab_navigation_test.dart`. Camera native và API staging còn chờ smoke.

**T96 — bắt đầu sạc từ QR**. View 5 → FR-04, UC-CHG-02, BR-P18/19 và NFR-SEC-01 → PKG-3 Charging/Stations, `StartRequest` (WF01) và Driver API BE-22. Kết quả tra mã hiển thị trạm, mã trụ, số cổng và xe mặc định. Tài xế nhập kWh ngay trên màn xác nhận đầu sạc rồi bấm **Bắt đầu sạc** để gửi yêu cầu. App hiển thị tín dụng dưới mức tối thiểu, hạn mức server đề xuất, từ chối và trạng thái đang chờ. Khi hết thời gian chờ mạng, có thể kiểm tra hoặc gửi lại cùng yêu cầu. Khi server xác nhận hiệu lực và trả mã phiên, app hiển thị mã phiên và nút **Theo dõi phiên**. Kiểm bằng fixture trong `driver_charge_start_widget_test.dart`. Thiết bị và tích hợp staging còn chờ.

**T96 — tiến độ và bảng kê sau khi trụ tự dừng**. View 6 và bảng kê View 7 → FR-05/08/17, UC-CHG-04, BR-P18/19/34/45 và NFR-SEC-01 → PKG-3 Charging, `ChargeSessionController` và BE-22. Màn API đọc trạng thái phiên, kết nối trụ, kWh và chi phí tạm tính. Khi CSMS xác nhận đã dừng và quyết toán, app hiển thị điện năng, tín dụng đã trừ và điểm do CSMS ghi nhận. Fixture `driver_charge_session_widget_test.dart` kiểm bàn giao QR, 5 giây, 320 px/200%, kết quả quá hạn, đối soát và thử lại. Lịch sử các phiên và smoke Android/staging còn chờ. Dừng thủ công được ghi ở mục kế tiếp. [Kịch bản T96](t96-driver-api.md#8-theo-dõi-phiên-và-bảng-kê).

**T96 — tín dụng đọc và dừng thủ công (local fixture, pending integration).** View 6/7 → FR-05/08, UC-CHG-03/04, BR-P01/19/45 → PKG-3 Charging và lệnh dừng WF01 qua BE-22; xác nhận, retry cùng key và bảng kê chỉ sau progress chốt/quyết toán. View 9/13 → FR-07/17, UC-PAY-02, BR-P18, NFR-SEC-01 → PKG-3 Payments/Profile; route từ Tài khoản, số dư/đang giữ/khả dụng/trạng thái từ server, sổ cái phân trang và lỗi/thử lại theo từng phần. Ca kiểm trong `driver_charge_session_widget_test.dart` và `driver_charging_credit_widget_test.dart`. [Contract và kịch bản](t96-driver-api.md#9-tín-dụng-sạc-và-dừng-thủ-công).

## T96 — giao diện phiên sạc Stitch

- M06/M07 → View 5, FR-04, UC-CHG-02, BR-P18/19 → Charging/Stations (PKG-3), `QrConnectScreen` và `ChargeStartAttemptPanel` trên BE-22. Tra mã hiển thị trạm, cổng, trạng thái, báo lỗi và chuẩn sạc của xe được chọn. Chờ bắt đầu hiển thị lần gửi, phản hồi đã nhận và xác nhận bắt đầu theo kết quả API.
  M07 hiển thị **Đã chấp nhận** khi trụ nhận lệnh và còn chờ phiên, **Đã xác nhận** khi có mã phiên và `effect_confirmed`. M07 tự cập nhật khi QR đang hiện và app ở foreground. **Gửi lại yêu cầu này** dùng cùng key/body khi chưa nhận được kết quả hoặc GET chưa tìm thấy yêu cầu. `driver_charge_start_widget_test.dart` kiểm chuyển `accepted` → `active` tự động, vòng đời và phản hồi trễ.
- M08/M09-A/M09 → View 6, FR-05, UC-CHG-03/04, BR-P01/19, NFR-SEC-01 → Charging (PKG-3), `ChargeSessionScreen` và progress/stop BE-22. Vòng điện năng dùng số đo quan sát và hạn mức Wh xác nhận. Xác nhận dừng dùng Material bottom sheet đọc tiến độ cùng phiên. Vòng chờ và các mốc dừng dựa vào trạng thái yêu cầu và tiến độ, bảng kê vẫn mở theo điều kiện quyết toán của View 7. Khi progress xác nhận đã kết thúc, **Về Quét QR** hoặc Back mở máy quét mới. Nếu tài xế đang ở QR, có thể xem phiên vừa kết thúc hoặc chọn **Quét mã khác**. `driver_charge_session_widget_test.dart` kiểm bảng kê, Back và quét lại trên fixture.
- Kiểm thử local dùng fixture API và scanner giả trong `driver_charge_start_widget_test.dart` và `driver_charge_session_widget_test.dart`, gồm phục hồi cùng key, chờ xác nhận hiệu lực, cuộn ở 320 px/200% và Back để hủy sheet. `tool/capture_charge_flow_test.dart` render năm trạng thái từ `ApiApp` ở 390 × 844 với SDK fonts qua `POWERME_PREVIEW_FONTS`. Kết quả ghi vào `build/previews/stitch-charging/` trong mobile snapshot. Smoke thiết bị và staging còn chờ.


**T96 — điều hướng năm tab (Driver API)**. Views 5/6/7/9/11 → FR-04/05/07/08, UC-CHG-02/03/04, UC-PAY-02, NFR-SEC-01 → PKG-3 router, Charging/Payments/History. Login về Khám phá. Tab Sạc nổi bật, mở QR/nhập mã hoặc phiên đang biết theo scope; chuyển tab giữ phiên, Về Quét QR/Back áp dụng hành vi kết thúc hiện tại. Tín dụng giữ số dư và toàn bộ giao dịch. Lịch sử hiển thị phiên đã quyết toán từ dòng trừ cho phiên sạc, vẫn phân trang khi trang hiện tại không khớp. Chỉ dòng có mã phiên mở bảng kê. API chưa cung cấp danh sách đầy đủ các phiên, hóa đơn điện tử hoặc lịch sử chưa quyết toán trong tab này.

**Stitch — nạp tín dụng và báo lỗi cổng**. Views 8/9 → FR-07/17, UC-PAY-01/03, BR-P22/35 → PKG-3 Payments, `CreditTopUpScreen`, T32. Lựa chọn nhanh điền số tiền và tải báo giá. Các trạng thái giao dịch và số tiền hiển thị theo Driver API. View 12 → FR-06, UC-CHG-05, BR-P42 → PKG-3 Support, `ConnectorFaultReportScreen`, FE-17. Kết quả hiện mã biên nhận và thời gian tiếp nhận thực, hoặc hướng xử lý theo 409/404. Kiểm local bằng `driver_top_up_fault_test.dart` và ảnh Flutter 390 px, 320 px/200%. Chờ smoke VNPay và báo lỗi trên thiết bị/staging.

## T96 — năm màn chính theo Stitch ZIP (4)

- **Quét QR** · View 5 → FR-04, UC-CHG-02, BR-P18/19 → Charging/Stations, `QrConnectScreen`. Khung teal và nhãn camera hoạt động theo trạng thái máy quét. Nhập mã thủ công và thử lại vẫn dùng được khi quyền camera bị từ chối hoặc tra cứu lỗi. Kiểm tra mã, xe mặc định và các bước xác nhận M06/M07 theo BE-22.
- **Tín dụng và lịch sử** · Views 7/9 → FR-07/08, UC-PAY-02, BR-P18/45, NFR-SEC-01 → Payments, `ChargingCreditScreen`. Tín dụng hiển thị số khả dụng, số dư và tiền đang giữ từ API. Sổ cái hiển thị loại giao dịch, VND có dấu, ngày giờ ICT và mã phiên khi có. Lịch sử dùng thẻ riêng cho dòng trừ của phiên đã quyết toán, theo thứ tự mới trước của API. Vẫn sang trang được khi trang hiện tại không có phiên; dòng có mã phiên mở bảng kê.
- **Bảng kê** · View 7 → FR-08/17, BR-P34/45, NFR-SEC-01 → Charging, `ChargeStatementCard`, BE-22. Bảng kê đã quyết toán hiển thị mã phiên từ yêu cầu đang xem, điện năng, tiền đã trừ, điểm và ngày lập. Nút đóng thuộc sheet trong Lịch sử. Bảng kê trong màn theo dõi phiên vẫn hiển thị theo tiến độ quyết toán.
- **Tài khoản** · View 10 → FR-02, UC-ACC-03, BR-P03/17, NFR-SEC-01 → Profile/Payments, `ProfileScreen` và `VehicleDashboard`. Hồ sơ, tín dụng khả dụng, lịch sử, nhà xe, khám phá và đăng xuất dùng dữ liệu và route hiện có. Email hiện khi có trong hồ sơ; `GET /me` hiện chỉ trả tên trong nhóm thông tin liên hệ dùng cho giao diện.

Kiểm local bằng transport fixture và scanner fake trên Flutter 3.44.2. Format 169 file sạch, analyzer sạch, 43 ca tập trung và 182 ca toàn bộ pass. Hai ca review widget pass, gồm render 390 × 844 vào `build/stitch-core-ui-review/` và kiểm cuộn, focus, vùng chạm ở 320 px/200%. Thiết bị và staging còn chờ smoke.

### T96 follow-up — external destination, 26/11

View 4 → FR-03/21, UC-CHG-01/07, SRS §3.7 external handoff → Android MainActivity.
The existing external-map button now pre-fills the canonical station destination
in Maps Directions, with browser URL fallback; no app-origin requirement or automatic
navigation. Fresh APK, 1 targeted widget case and actual Pixel_6 Maps intent/UI passed;
user confirmed. Browser-without-Maps/staging/real navigation remain unverified.

## Arrival SoC and optional target SoC — accepted 30/11/2026

Supersedes the suggestion target80/brief-road/range-reserve policy only; active-session time-left bulk80 remains unchanged (ADR-0023).
`sort=smart` accepts optional finite `soc_percent` 0..100 inclusive. Optional finite `target_soc_percent` has no default, requires current SoC and must satisfy current SoC < target <= 100; missing SoC or target <= current is invalid_search. Current SoC 80..100 without target remains valid. The erroneous uncommitted desired_energy_kwh input is retired and rejected. SoC alone ranks drive + arrival wait; an explicit target adds supported charging duration. Neither input means road_nearest. Target 80 is only an explicit user choice.

Filter ownership, connector type, existing VinFast policy, operational/fresh state, faults and lifecycle first. For both suggestion modes select at most six coordinate-bearing candidates by straight-line distance/numeric ID before routing and pagination; retain explicit radius only, no SoC-derived radius or implicit expansion. Existing DB release, bounded concurrency/cache/quota/deadline/cancellation guards remain. Each successful real Vietmap route independently calculates arrival, wait and charging. Missing routes are excluded, never replaced with aerial distance or zero wait. route_coverage reports candidates/succeeded/unavailable/partial before reach filtering and pagination. Any valid route sets ranking_source=vietmap_route; all routes unavailable returns items=[] and provider_unavailable. Valid routes that are all unreachable return an empty list without a provider error. `total` counts the bounded post-feasibility candidates.

Catalog capacity is nominal, not verified usable. Low-confidence baseline: consumption = catalog capacity / (rated range × range_factor); default range_factor=.75 once. Road energy = actual road km × baseline consumption; arrival SoC = current SoC − road energy / nominal capacity ×100. Missing/invalid capacity, range or route means unknown, never a default battery/zero consumption. Provenance is catalog_nominal_proxy/catalog_capacity_range_conservative, quality=uncalibrated. No measured/manufacturer accuracy claim. No separate road_factor, reserve_km, traffic or accessory energy multiplier is applied. Legacy config keys remain accepted for compatibility but do not drive forecasts. Configurable SMART_SEARCH_ARRIVAL_OK_SOC=10 and SMART_SEARCH_ARRIVAL_TIGHT_SOC=5 define >=10 ok, >=5 tight, >0 risky, <=0 unreachable; classify unrounded. These are uncalibrated policy thresholds, not an optimal Vietnam policy. Unreachable is excluded. Order reach first, then known total before incomplete duration, total, congestion only with batch-wide coverage, distance, numeric ID. Unknown is its own class, never zero.

For each actual Vietmap route, battery need = nominal capacity * (target - arrival SoC) / 100; metered need = battery need / configured charge_efficiency (.85 policy assumption). est_energy_kwh is this computed metered need, never the target input. Duration = metered need / min(known vehicle max DC kW, connector kW or pillar fallback) * 60. Upper cost uses computed metered need and the canonical tariff maximum. Missing arrival/capacity means null energy/cost/duration; missing power means null duration. Target >80 is accepted, with null duration/total and taper_model_unavailable; no invented full curve. No target means null energy/cost/charge duration, with drive+wait ranking. Rank/classify unrounded. Voltage compatibility remains unknown.

Mobile shows a collapsed optional Muốn sạc tới (%) / Target battery (%) field, initially blank. Current SoC is optional 0..100. Target requires current SoC, must exceed it and be <=100; validation explains this. Display the requested target even when energy is unknown. Editing either field invalidates results; auth/vehicle/origin/request guards remain. No VinFast override control is shown. Target is forecast intent only: no provider/router/lookup/charging-form prefill, stop mode or automatic limit. All four charging modes remain independently selected and validated.

Trace: Views 3/4/15 → FR-03/21, UC-CHG-01/07, BR-P33/41 → existing PKG-3 Stations domain/data/application/presentation and Charging confirmation. No new business package, route, dependency or migration. Local verification details: [implementation record](../../../docs/tasks/mb-arrival-energy-progress.md). Native/staging/NFR acceptance pending.

## PR299 review reconciliation — 30/11/2026

Views 3/4/15 → FR-03/21, UC-CHG-01/07 → PKG-3 Stations: rebase the mobile estimate consumer onto PR298 after main #291, preserve compact DiscoveryOriginSelector and both documentation histories, remove the superseded VinFast override class, and rename the adapter target variable. Request/auth/origin/vehicle guards and independent charging intent remain. Analyzer and full format verification passed; full Flutter regression evidence is recorded in README after completion. No new dependency, SRS update, device/staging acceptance or runtime rebuild.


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


## Suggestions result visibility — 30/11/2026

Views 3/15 → FR-03/21, UC-CHG-01/07, NFR-US-01/02: explicit submit/retry reveals the result region once after completion (including error/empty). Localized count reflects returned stations, never pads to three; partial routing shows unavailable route count and existing retry. Loading/count use live-region semantics. Editing inputs or origin cancels pending scrolling; rebuild/language changes do not arm it. Backend ranking, consent and request scope unchanged. Launcher/display names are PowerMe on Android/iOS/web; application/package/bundle identifiers unchanged. Focused fixture verification only, native/staging pending.

Local checks: 7 RoadDiscovery unit tests (real 4/6-second deadlines), 82 HTTP integration
tests against a dedicated embedded Postgres lab, 31 Flutter tests and the final one-shot
retry regression passed. TypeScript and Flutter analyzer passed. Vietmap responses were
controlled fixtures; no live provider, staging DB mutation or deployment in this slice.

## Approved UI review — 30/11/2026

Mobile presentation only: compact stop disclosure with vertical API-backed lifecycle/settlement details (no synthetic local command); neutral pending vehicle image keyed by URL, null/error illustration; catalog image credits accessible through an adjacent labelled dialog; compact default confirmation; 50/100/150/200k presets with selected semantics and custom input. Vehicle/charging headings use existing sans/offwhite, brand assets/reward gold retained. Suggestions origin separated by 16dp; root credit/history headers hidden while nested Back headers and root semantics remain. Account root uses semantic title without repeated visible label.

Trace: views 6–10/13 → FR-02/04/05/08, UC-CHG-02/04, NFR-US-01/02 → existing Profile/Charging/History/Payments/Stations presentation and shared FlowPage; contracts, repositories, financial guards unchanged. No dependencies, backend or live transactions. Focused fixture tests and render evidence are local verification, not staging/native/TalkBack acceptance. No eager catalog image downloads.
## Cold suggestion submit — 01/12/2026

Views 1/3 → FR-03, PKG-3 Stations: an explicit suggestion submit without an accepted origin resumes after successful origin selection. Cancel, changed session/inputs/filter or missing origin prevents continuation. Route sharing disclosure is visible before submit. Existing origin identity, validation and response guards remain in use.

Local regression: cold submit without origin previously produced zero smart requests after GPS selection; now produces one. Cold submits with existing origin pass for immediate and delayed responses, and picker cancellation issues no smart request. This confirms the picker continuation defect only; the reported first-session failure across all input modes and cold provider timing remain unconfirmed on native/staging.


## Suggestion update compatibility — 01/12/2026

Views 3/13, FR-03, Stations presentation/data: Update suggestions retains previous valid results for the same submitted session/vehicle/origin/inputs on transport failure or HTTP 200 provider-unavailable; loading disables duplicate updates. Changed inputs clear retained results. Partial coverage copy explains that other station routes are missing. Only an explicit retry rejected with HTTP 400 invalid_input is resent once without retry_routes, preserving all other parameters and cancellation guards. Older servers use their normal deadline; no promise of six seconds on those deployments. Other errors are propagated. Profile hides only the My vehicles shortcut; garage and detail routes remain. Local fixture checks; native verification/deployment pending.

## MB-03 PR 329 CI finder repair - 01/12/2026

Suggestions (View 3 -> FR-03, NFR-US-02) reuse the existing PKG-3 summary and estimate-detail MetricGrid widgets. The UI consistency matrix now locates the detail grid within its ExpansionTile and explicitly requires one scoped match; all content, wrapping and target-size assertions remain. Test-only repair, no production behavior change. Validation: README, PR 329 CI finder repair.

## Charging specifications removal — 01/12/2026

Latest explicit user override supersedes T205 specifications display only. Views 4/5/6/7 → FR-03/04/05, UC-CHG-01/02/03/04, BR-P18/19/45, NFR-US-01/SEC-01 → existing PKG-3 Stations/Charging/Shared UI, CD-1/SD-1a/b. Remove the specifications disclosure and its model/power/limiter/bulk explanation from station detail, QR confirmation and both active progress layouts. Preserve existing nominal connector labels, live SoC, shared EV voltage warning, status/freshness, arrival wait/time-left and Start/Stop behavior. Existing capability widget/screen tests assert absence with populated payloads and retained telemetry/warning/time-left; API/parser and session regressions remain unchanged. Local verification: 76 distinct targeted cases passed across the initial six-file batch and the corrected screen-test rerun: charging_capability_test, charging_capability_screen_test, charging_capability_api_test, time_left_test, time_left_api_test and driver_charge_session_widget_test (flutter test --no-pub --concurrency=1 --reporter expanded). The initial new kW absence assertion also matched an existing kWh form value; tightened the assertion, then both screen tests passed. flutter analyze --no-pub reported 21 existing issues (one warning, 20 infos), all in unchanged T194 WIP tool/prototype/prototype_adapter.dart; none in changed files. Five-file format verification and git diff --check passed. Existing WIP hashes and both original doc prefixes preserved. No full suite, capture, native build/device or staging checks.

## QR start-attempt Back — 01/12/2026

Views 5/6 → FR-04/05, UC-CHG-02/03, BR-P18/19, NFR-US-01 → PKG-3 Charging presentation, CD-1/SD-1a/b. The start-attempt header uses the existing FlowPage Back action: pop a prior route, otherwise open Discover. Leaving keeps the original attempt/key; reopening /scan resumes status polling and blocks a new start. Existing start modes, commands and credit API are unchanged. Local verification: driver_charge_start_widget_test.dart passed 7/7, including fallback via / to /discover, prior-route pop and retained request/key with polling resumed and one POST after reentry. Changed-file flutter analyze --no-pub passed with no issues; scoped format and git diff --check passed. Initial fallback assertion was corrected for the existing /discover redirect. Existing WIP (including the specifications removal) and original doc contents preserved. No full suite/native build/staging checks.

## Optional suggestion target capped at 80% — 01/12/2026

User UI override, View 15 → FR-03/21, UC-CHG-07, BR-P41, NFR-US-01 → PKG-3 Stations presentation, CD-1/SD-1a. Optional target stays blank by default, must exceed current SoC and be ≤80%. Typing/pasting a value above 80 or a parsed non-finite value rejects the whole edit without clamping; submission independently enforces the cap. Current SoC remains 0–100%; at ≥80% leave target blank to search. VI/EN label/helper explains the cap using the existing field layout. Domain/API/ranking contracts remain unchanged. Local checks: flutter test --no-pub --concurrency=1 --reporter expanded test/driver_discovery_widget_test.dart test/arrival_energy_test.dart passed 17/17 after the final correction. Regressions cover rejected 90/80.1/100/Infinity/NaN edits preserving old text, accepted 80/80.0/80,0 and blank, independent submit cap, target ordering and blank-target searches at current SoC 80/100. Changed-file flutter analyze --no-pub passed with no issues; scoped format and git diff --check passed. All prior WIP and original doc contents preserved; no build/full-suite/native/staging checks.

## Active time-left from current session after five minutes — 01/12/2026

User UI override, Views 6/7 → FR-04/05, UC-CHG-03/04, BR-P18/19/45, NFR-US-01 → PKG-3 Charging presentation, CD-1/SD-1a/b. Both active layouts show backend time-left only at elapsedSeconds ≥300 with a valid range and kind limit or socCurve, retaining the server bulk-SoC label. Missing elapsed/range, history/unknown source, offline/stopped/non-active state hide the whole readout; pending-stop main layout also hides it. No placeholder, frontend estimate/timer or history fallback. Station detail/arrival-wait/ranking behavior is unchanged. Local checks: 21/21 focused cases passed across charge_session_cost_readout_test.dart, charging_capability_screen_test.dart and time_left_api_test.dart using flutter test --no-pub --concurrency=1 --reporter expanded. Tests cover 299/300 seconds, history/unknown/null/missing elapsed/range, offline/stop, both layouts, limit and bulk-SoC labels, preserved SoC/voltage warning and station-detail/arrival behavior. Changed-file flutter analyze --no-pub passed with no issues; scoped format and git diff --check passed. Prior WIP preserved. No full suite/build/native/staging checks.

## History footer action spacing — 02/12/2026

View 8 → FR-08, UC-PAY-02, NFR-US-01 → PKG-3 History presentation, existing CD-1/SD-1a/b dependencies. Add 12dp after conditional Load more and error-state Retry so their outlines do not touch the following action. Existing button targets, AppPage bottom padding, nav SafeArea, paging/API/navigation behavior remain unchanged. Local checks: existing t146_session_widget_test.dart passed 11/11 (including history error/retry and narrow VI/EN cases); flutter analyze --no-pub on the changed screen found no issues. Scoped format and git diff --check passed. Existing WIP and original doc text preserved. No tests added/changed, capture, full suite or app build.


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


## T230 — owned history and statements — 04/12/2026

Views 4–9/vehicle detail → FR-02/03/04/05/07/08/17, UC-ACC-03, UC-CHG-01/02/03/04, UC-PAY-02, BR-P18/34/45, NFR-SEC-01/US-01/02 → existing PKG-3 Profile/Stations/Charging/History/Payments and CD-1/SD-1a/b.
Real statement details and measured sample chart extend the existing API path; exact debit stays authoritative. Owned history adds server month/site/vehicle filters with append and scoped detail entry points. Lists use ICT month headers and compact rows; details keep full timestamps. Credit type/month filters cover loaded rows only; server filtering remains pending. Suspended connectors, QR 1–8/A–H and separate AC metadata consume server truth. Obsolete VinFast-only policy removed; brand/model data retained; mock repositories and datasets are test-only.

Verification uses local fixtures and offscreen rendering; native and staging smoke tests remain pending. PR376 backend deployment remains unverified. Contracts, source research, approved Stitch/user screenshot adaptation, and limitations: [T230 architecture record](architecture.md#t230--statements-owned-history-and-connector-compatibility--04122026).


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

Views 4/booking confirmation/detail/list and Views 5–9/history/statement/receipt
→ FR-03/04/05/07/08, UC-CHG-01/02/03/04, UC-PAY-02, BR-P24..31/45,
NFR-US-01/02 → existing PKG-3 Stations/Reservations/Charging/History/Payments.

- Booking: pending notices are scoped to the active matching number; PIN lifetime
  stays server-authoritative. Navigation precedes cancellation. Countdown labels
  expiry honestly. Confirmation follows readable server fee terms; cancellation
  dialog scrolls and does not invent unavailable exact fees.
- Large text/history: receipt currency stays with its amount; month labels fit.
  Statement order is segments, signed rounding, rounded gross before cap, cap
  reduction and posted debit. Adjustments stay separate. Chart labels/axes show
  actual meter samples without interpolation. Empty collection filters remain;
  an empty appended booking collection page retains earlier rows.
- Discover: Nearest waits for accepted origin/sharing consent before querying.
  Map utilities are search/location; bottom modes are exclusive. Search retains
  origin, keyword, paging and Suggestions. Its separate filter page edits only
  supported mode/status drafts. Back discards; Reset is Nearest/all statuses;
  Apply resets page 1. Refused consent leaves the draft with visible recovery.

Local widget/fixture and large-text verification is complete; native/device and
staging integration remain pending. Five tabs, prominent Sạc, brand assets, palette,
font/text scaling and existing request guards remain. Results: [README](../README.md#bookinghistory-readability-and-discovery-filters).

## Session and credit filter pages — 04/12/2026

Views 8/9 → FR-08, UC-PAY-02, BR-P18/P20, NFR-SEC-01/US-01 → PKG-3 History/Payments/Shared UI, CD-1/SD-1a/b. Local implementation, pending integration. The heading filter icon remains reachable in loaded, empty, loading and error states. The separate page keeps a local month/site/vehicle or credit-kind/month draft; Reset is local, Back discards, Apply commits. Fixed route site/vehicle scopes are disclosed and immutable. Applied summaries stay on the lists; loaded-site and loaded-credit disclosures remain. Owner changes discard drafts and cached session choices; captured-owner callbacks reject late Apply.

Acceptance: `history_filter_pages_test.dart` adds thirteen cases; existing credit/T230 tests retain loaded-only projection, pagination/retry/dedupe, ICT boundaries and legacy historyOnly behavior. Scoped PageStorage keys retain list offsets on cancel and distinguish new session filters and owners. VI/EN 390/100 and 320/200 cover scrolling, keyboard insets and ≥48dp actions. Verification and evidence limits: README, Session and credit filter pages.

## Booking filter page and additional details — 05/12/2026

View 14/list/detail → FR-20, UC-CHG-06, BR-P24–31, NFR-SEC-01/US-01/02 → existing PKG-3 Reservations/Shared UI and T238 extension of CD-1/SD-1a/b. Local implementation; pending native/backend integration. One list filter icon opens the existing HistoryFilterPage with status/site/vehicle/date drafts. Reset changes only the draft; Back discards; Apply validates date order and commits one server query at page 1 for the captured auth owner. Selected site/vehicle IDs remain available even when absent from loaded choices.

Detail supersedes the earlier individual collection-filter UI: one lazy Additional details expansion contains labelled status timeline, fee transactions, linked sessions and sibling connectors. Each retains its own server page, empty/error/retry states; there are no child filter controls or inherited list filters. Account isolation, recorded money, PIN lifetime and active booking actions retain existing contracts. Acceptance: reservation_filter_page_test.dart and reservation_widget_test.dart, with domain/API/controller regression checks; VI/EN at 390px/100% and 320px/200%. Reproduce from `apps/mobile`: `flutter test --no-pub --concurrency=1 test/reservation_test.dart test/reservation_api_test.dart test/reservation_controller_test.dart test/reservation_widget_test.dart test/reservation_filter_page_test.dart`; `flutter analyze --no-pub lib test integration_test`. Native/device and staging checks remain pending.

## Booking detail load more — 05/12/2026

View 14/detail → FR-20, UC-CHG-06, BR-P24–31, NFR-SEC-01/US-01/02 → existing PKG-3 Reservations/Shared UI and T238 CD-1/SD-1a/b extension. Supersedes visible collection paging: status timeline, fee transactions, linked sessions and sibling connectors share manual Tải thêm / Load more only while the latest server page hasNext. Each group retains earlier rows during loading/error; Retry requests the same failed page, with no automatic bulk fetch. Empty final pages retain history; overlapping IDs render once. Existing lazy Additional details and list filter WIP remain.

Acceptance: reservation_collection_test.dart covers all four groups in VI 320px/200% and EN 390px/100%, retained-row append/loading/error/retry, duplicate taps, final-page control removal, independent siblings and late-response isolation after booking/auth changes. Existing pagination tests in reservation_widget_test.dart and reservation_filter_page_test.dart now assert retained rows and absent Previous/Next/counters. Local fixture verification only; native/device and staging integration remain pending. Evidence and exact commands: booking-detail-load-more in the authorized external evidence directory.

Verified locally: 23/23 widget cases (including 10 new append/isolation cases) and 24/24 existing booking domain/API/controller cases passed; analyze --no-pub lib test integration_test reported no issues; scoped format checked four Dart files with zero changes; git diff --check passed. No full-suite, APK, runtime restart, native/device or staging checks.


## Reservation fee opens booking detail — 05/12/2026

View 9 credit ledger → View 14 booking detail → FR-08/20, UC-PAY-02/UC-CHG-06, BR-P24–31, NFR-SEC-01/US-01 → existing PKG-3 Payments/Reservations and T238 CD-1/SD-1a/b extension. A reservation_fee row with a valid public reservation_no pushes the existing booking detail route after the captured AuthScope guard. Back retains loaded credit pages, type/month selections and scroll. Missing/invalid numbers keep the existing ledger receipt; top-up/session/other rows retain their behavior. No lookup scan or financial writes.

Local fixture checks: seven new decoder/navigation cases and 38 existing credit/filter/owner/top-up cases passed; scoped analyze found no issues. Three shared-query projection cases passed on a fresh disposable Postgres cluster, including different internal/public IDs, foreign-owner null projection, filtered paging and beyond-end totals. Eight existing ledger-filter unit cases and backend typecheck passed. Native/device and staging integration remain unverified. Separate button verification was reported by the primary reviewer; it was not rerun here.

## Xác minh email đăng ký · FR-01

T267 kiểm bước 2 trên Driver Web staging. Với mã sai hoặc hết hạn, form giữ dữ liệu đã nhập và nhắc tài xế thử lại hoặc gửi mã mới. Ca widget qua `ApiApp` kiểm phản hồi lỗi từ transport và đăng ký lại bằng mã đúng.

Trên form đăng ký, gửi hoặc gửi lại mã qua `POST /auth/registration-otp` với `email`. CSMS trả `expires_in: 300`, `resend_after: 60` (giây). Gọi `POST /auth/register` với trường `otp` gồm sáu chữ số cùng email. Mã dùng một lần, hết hạn hoặc sai trả `400 otp_invalid_or_expired`. Giới hạn 5 lần nhập, 5 lượt gửi/email/giờ và 30 lượt/IP/giờ. Quá giới hạn gửi trả 429. Gửi mail lỗi trả 503. CSMS một instance giữ thử thách trong RAM; sau khi CSMS khởi động lại, người dùng cần xin mã mới. Cấu hình `RESEND_API_KEY` và địa chỉ gửi đã xác minh `REGISTRATION_EMAIL_FROM` trên CSMS.

## T243 — suggestion battery input validation

View 15 → FR-03/21, UC-CHG-07, BR-P41, NFR-US-01 → existing PKG-3 Stations presentation, CD-1/SD-1a. The current and optional target fields reject a whole invalid edit, retaining old text/selection; dot/comma decimal drafts and clearing remain usable. Finite numeric bounds are 0..100 and 0..80 respectively; existing submit validation independently requires current < target. No API/ranking/domain changes. Local targeted fixtures passed 18/18, including invalid paste, clearing, limits and submit guards; native/staging pending. [Commands and numeric-field audit](t243-input-audit.md). Prior screen-document WIP is preserved above.

## T250 — native session telemetry

Views 6/7, FR-05/08, UC-CHG-03/04, BR-P08/19/32/39/45, NFR-RES-02/SEC-01/US-01/02 → existing PKG-3 Charging/Shared UI, CD-1/SD-1a/b. Typed telemetry repository/decoder, conditional native transport and screen-owned controller add cursor recovery, lifecycle guards and collapsed charts; REST state/Stop/settlement remains authoritative. Valid REST SoC is retained when WS lacks it, without duplicate summaries. No new dependency. Local verification: 46/46 final confirmation plus 47/47 related regressions, analysis clean; device/staging pending. [Sources, tests and limits](t250-session-telemetry.md). Prior WIP remains above.

## T254a — confirmed completion alerts

Views 6/7 and app shell → FR-05/08, UC-CHG-03/04, BR-P08/19/32/39/45, NFR-SEC-01/RES-02/US-01/02 → existing PKG-3 Charging and CD-1/SD-1a/b. Existing discovery/start/REST progress signals feed the account monitor; only tracked off-screen sessions poll. REST confirmsEnd remains authoritative. Native local notifications use contextual permission, account/session dedup and localized fallback. No new backend/push/fees/SoC work. Pin flutter_local_notifications21.0.0 with required native setup; no unrelated upgrades. Local63/63 tests, clean analysis and Android debug build; iOS/device/staging pending. [Evidence](t254a-completion-notifications.md).

## T244 Android Crashlytics

WF-01 spans discovery, QR start, charging progress and settlement. No screen or API change. See [T244](t244-crashlytics.md) for the privacy tests and pending three-device checklist.

## T254 phase 1 — itemized idle occupancy statement

Views 7–9 → FR-08 / UC-PAY-02, BR-P34/P45/P67, NFR-SEC-01/US-01/02 → existing
PKG-3 Charging/History/Payments, CD-1 and SD-1a/b. Driver API §12b (#444) extends
the historical diagram statement fields. Energy/points stay unchanged; optional
idle state and server total are separate. Pending is not final or free; zero,
positive, null and unavailable remain distinct. Charging/history/credit share
`ChargeStatementCard` refresh intent; pending charging statements refresh on
resume. No fee-minute UI or local money calculation. Local 7 new + 49 existing
cases passed across bounded runs; scoped analysis clean. VI/EN narrow/large text
covered by widgets; device/staging integration and FR/NFR acceptance pending.
See README T254 phase 1 and the architecture extension.

## T254 phase 2 — Android session notices

Views 6/7, history entry and View 10/profile plus app shell → FR-05/08,
UC-CHG-03/04 and UC-PAY-02, BR-P08/19/32/39/45/67, NFR-SEC-01/RES-02/US-01/02
→ existing PKG-3 Charging/Profile/Shared UI, CD-1/SD-1a/b with the Driver API T271
extension. Four server notice kinds use owned-session reads, bilingual foreground
banners and guarded cold/warm session opening. Profile adds contextual notification
controls; charging explains fees still apply when alerts are disabled/blocked.
Local #433 and push dedup persist episode/notice aliases even after memory
suppression, allowing a later distinct episode. Start/stop, account and Back
guards retain authority. No notification establishes settlement or a fee amount.

Local implementation with API/controller/widget and MethodChannel regression
coverage, including VI/EN at 390px/100% and 320px/200%. Both Android debug build
variants pass; native/device/backend delivery acceptance remains pending.
[Source, license, behavior and limits](t254-idle-fee-and-fcm.md); final check
results and evidence paths are in README.
