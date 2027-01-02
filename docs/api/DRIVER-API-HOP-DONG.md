# Hợp đồng REST cho app tài xế (T77) — trạng thái súng, thời gian còn lại, bắt đầu / dừng / theo dõi phiên

**Ngày:** 30/10/2026
**Task:** T77 — hợp đồng REST trạng thái và ETA, chuyển từ WP4 sang WP2 ở phiếu v1.3 §3.2g; gap G1 trong Design Brief WP2
**Người chịu trách nhiệm:** Ngô Văn Minh Trí (WP2) — hợp đồng; Lý Hoàng Sơn (WP3) — route HTTP (Tuần 9) và client Dart
**File hợp đồng:** [`driver-api.openapi.yaml`](driver-api.openapi.yaml) (OpenAPI 3.1, `redocly lint` sạch lỗi 30/10)
**Trạng thái local 09/11/2026 trên nhánh MB03:** có route JWT `GET /stations`, connector resolution,
`GET /me`, `/places/autocomplete`, `/places/resolve`, `/stations/{site_id}/route`.
[Brief 07/11](../requirements/smart-station-search-brief-20261107.md) được người dùng ưu tiên cho search/gợi ý:
`/stations` thêm SoC/target/smart, tính reach và tổng phút trước phân trang; `/stations/suggestions`
thử nghiệm cũ đã bỏ (404). OpenAPI 0.4 có consent/ownership, GeoJSON lon/lat, nullable estimates và lỗi provider.
Charge/session/credit HTTP có từ BE-22 (dưới); time-left phase 1 đã triển khai local (29/11/2026), chưa nghiệm thu staging.
**T96 (OpenAPI 0.13.0):** gợi ý dùng Vietmap khi tài xế đồng ý chia sẻ điểm đi. Bổ sung bước chỉ đường và giao thông từng đoạn. Xem §16.
Xem [hướng dẫn MB03](MB03-BACKEND-DISCOVERY.md) cho trạng thái, token local, checks và giới hạn;
không suy ra OTP/login đã hoàn thành. Thay đổi chưa merge/commit/push khi bàn giao review.
**BE-21 (09/11/2026, OpenAPI 0.5.0):** thêm `POST /auth/register`, `/auth/login`, `/auth/refresh`
(email + mật khẩu, không cần bearer) — xem §6. OTP/Google/Firebase vẫn chưa làm.
**BE-22 (10/11/2026, OpenAPI 0.6.0, T95):** nối HTTP cho `POST /charges`, `GET /charges/{key}`,
`GET /sessions/{id}/progress`, `POST /sessions/{id}/stop`, `GET /sessions/{id}/statement` và thêm
`GET /credit`, `GET /credit/transactions` — xem §2, §7 và §12 (cách app gọi). Time-left phase 1 dùng chung service cho endpoint súng và progress.
**BE-30 (12/11/2026, OpenAPI 0.7.0):** đăng nhập bằng email **hoặc** số điện thoại + mật khẩu;
`phone_number` khi đăng ký được chuẩn hoá về E.164 và duy nhất (409 `phone_taken`, migration 0017)
— xem §6 và §6a. OTP/SMS và Google/Firebase vẫn ngoài phạm vi.
**BE-34 (12/11/2026, OpenAPI 0.8.0):** quản lý xe (F-01, UC-ACC-03): `GET /vehicle-models`,
`POST /vehicles`, `PATCH /vehicles/{id}` (đặt mặc định), `DELETE /vehicles/{id}` (xoá mềm,
migration 0018) — xem §13.
**T32 Phần 5 (12/11/2026, OpenAPI 0.9.0, WP5 — Khang):** thêm `GET /billing/top-ups/quote`,
`POST /billing/top-ups`, `GET /billing/top-ups/{id}` (nạp Charging Credit qua VNPay, WF-02 SD-2a)
— xem §2, §7 và §14. **Dùng được cho app từ T32 Phần 8** (14/11: IPN, trang return, quét top-up
quá hạn + querydr); chưa có e-invoice (Phần 7), chưa thử sandbox VNPay thật.
**T32 Phần 10a (25/11/2026, WP5 — Khang):** `GET /billing/top-ups/{id}` có thêm trường tuỳ chọn
`refund_status` (`requested` / `done` / `failed`). **Chỉ ở GET {id}**, không có trong response
`POST /billing/top-ups`; **không có key = chưa có refund kind top_up** — xem §14 bước 6.
**T32 Phần 14 (29/11/2026, OpenAPI 0.20.0, WP5 — Khang):** tài xế xem hoá đơn điện tử PDF.
`GET /billing/top-ups/{id}` có thêm `invoice` (`null` hoặc `{status, invoice_no, issued_at,
file_available}`, chỉ ở GET {id}); thêm `POST /billing/top-ups/{id}/invoice-link` (link 5 phút) và
`GET /billing/e-invoices/file?t=…` (trình duyệt mở, không JWT) — xem §2, §7 và §14 bước 7.
**T162 (29/11/2026, OpenAPI 0.23.0, WP5 — Khang):** đóng tài khoản (UC-ACC-02, WF-02 D6):
`GET /me/account/close-preview`, `POST /me/account/close {waive_balance?}` — xem §6 (cuối) và §7.
**T221 (03/12/2026, OpenAPI 0.29.0, WP5 — Khang):** `GET /sessions/{id}/statement` trả thêm phân rã
khung giờ (`segments[]`), `gross_vnd`, `rounding_vnd`, `credit_capped_vnd`, các lần sửa tiền, chuỗi số đo
và thông tin phiên; trường cũ giữ nguyên — xem §12a.
**T253 phần C (22/12/2026, OpenAPI 0.39.0, WP5 — Khang):** phí chiếm chỗ sau khi rút súng (BR-P67,
ADR-0029): bảng kê thêm `idle_fee`, `total_vnd`; sổ ví có loại dòng `idle_fee`; đóng tài khoản có lý do
chặn `connector_not_released` — xem §6 (cuối), §12 và §12b. **App bản cũ ném lỗi khi gặp loại dòng lạ
trong sổ ví, phải cài bản mới trước khi deploy.**
**T253 phần D (26/12/2026, OpenAPI 0.40.0, WP5 — Khang):** `GET /sessions/{id}/progress` thêm `idle`
(trạng thái chiếm chỗ, đếm ngược) và `notices` (mốc thông báo); xe ngừng nhận điện liên tục 10 phút
(Ân chốt 31/12/2026, trước là 30 phút) thì coi như sạc xong — xem §12c. Trường cũ giữ nguyên, app bản
cũ bỏ qua hai trường mới.
**T271-B (28/12/2026, OpenAPI 0.41.0, WP5 — Khang):** máy chủ tự gửi push / email cho bốn mốc của
`progress`; mỗi phần tử `notices` và push `data` thêm `episode_at` — xem §12c và mục T271 cuối file.
App bản cũ bỏ qua trường mới.
**T259 phần A (02/01/2027, OpenAPI 0.42.0, WP5 — Khang):** gói thành viên (FR-27, ADR-0037): sáu route
`/subscription-plans`, `/subscriptions…`; sổ ví có loại dòng `subscription_fee`; `close-preview` thêm
`subscription` — xem mục T259 cuối file.
**T259 phần K + B (02/01/2027, OpenAPI 0.43.0, WP5 — Khang):** ưu đãi gói và khuyến mãi áp thật vào tiền phiên
lúc quyết toán (BR-P74, ADR-0038); bảng kê thêm `discounts`; route mới `GET /promotions`. App bản cũ bỏ qua
trường mới, số đã trừ vẫn đúng.

**T148 sync main (25/11/2026, chuẩn bị PR; chưa staging):** quyết toán RFID online có chủ và
`csms_billed` dùng chung ledger/loyalty sau đối soát; không cần intent/xe mặc định.
Owner lấy từ session lúc start, không đổi theo registry sau đó. `/credit`, lịch sử
credit/phiên và statement hiện có phản ánh kết quả sau commit; RFID vẫn
`can_stop=false`, app Stop 404. Khi chưa posted, progress giữ settlement state/reason
và statement chưa có (404). Flutter đã có read-only poll tối đa hai phút cho RFID
csms_billed stopped/pending; budget tính cả background, manual Refresh không reset
và vẫn dùng được sau hết hạn. Posted dùng bảng kê sở hữu hiện có. Migration 0029
đứng sau 0028 refund của main, chỉ kiểm bằng DB loopback mới trong lượt sync.
Lần recovery local ngày 24/11 dùng bản T148 cũ số 0028, không phải 0029; không sửa
lịch sử DB cũ hay chạy lại khoản đã posted. Không xác nhận API/HMI đang chạy,
staging hoặc physical hardware E2E trong lượt đồng bộ này.
Xem [T148 và giới hạn BR-P19](../tasks/t148-rfid-settlement.md).

---

## 1. Vì sao cần hợp đồng này ngay

Hội đồng Review 2 (29/10) hỏi: *"nhóm cần một simulation bắn tín hiệu OCPP để app điện thoại lấy được tín hiệu hiển thị thông tin sạc"*. Trả lời đúng là: OCPP **không** đi vào điện thoại. Trụ nói OCPP với CSMS; app lấy trạng thái từ CSMS qua REST. Simulator và CSMS đã có; mắt xích thiếu là **đường REST** này. Hợp đồng chốt trước để WP3 dựng màn hình và sinh client Dart song song với WP2 viết route.

Tình huống chuỗi phải chạy được ở Review 3: HMI trụ đổi súng A sang `Charging` → CSMS ghi StatusNotification và MeterValues → trong **5 giây** app tài xế hiện "đang sạc · 1,2 kWh · còn khoảng 18–26 phút".

## 2. Đường dẫn và hàm đã có

| Đường dẫn | Hàm trong `DriverChargingService` | UC / BR | Trạng thái route |
|---|---|---|---|
| `GET /stations` | `findStations` → `searchStations` | UC-CHG-01; BR-P03, P38, P39 | có (MB03) |
| `GET /connectors/by-code/{code}/{no}` | `resolveConnector` | UC-CHG-02 bước quét QR; BR-P10 | có (MB03) |
| `GET /connectors/{id}/time-left` | `connectorTimeLeft` | FR-03; BR-P32, P40 | có local, phase 1 |
| `POST /charges` | `start` | UC-CHG-02; D4; BR-P18, P19 | có (BE-22) |
| `GET /charges/{key}` | `getStart` | UC-CHG-02 (mất mạng giữa chừng) | có (BE-22) |
| `GET /sessions` | — (`driver/driver-sessions.ts`) | UC-CHG-04; UC-PAY-02 | có (T146), xem §5; không phụ thuộc ledger |
| `GET /sessions/{id}/progress` | `progress` | UC-CHG-04 | có (BE-22); `estimated_cost_vnd` cận trên, `time_left` dùng cùng service với endpoint súng |
| `POST /sessions/{id}/stop` | `stop` → `commandSnapshot` | UC-CHG-03; BR-P01 | có (BE-22) |
| `GET /sessions/{id}/statement` | `statement` | BR-P45, P34 | có (BE-22) |
| `GET /credit` | — (đọc `credit_accounts`, `driver/driver-credit.ts`) | UC-PAY-02; BR-P18 | có (BE-22) |
| `GET /credit/transactions` | — (đọc `credit_transactions`) | UC-PAY-02 | có (BE-22) |
| `GET /vehicle-models`, `POST /vehicles`, `PATCH`/`DELETE /vehicles/{id}` | — (`driver/vehicles.http.ts`) | UC-ACC-03; BR-P03, BR-P17 | có (BE-34), §13 |
| `GET /billing/top-ups/quote` | `TopUpService.quote` (billing) | UC-PAY-01; BR-P35 | có (T32 Phần 5), dùng được cho app từ T32 Phần 8 (§14) |
| `POST /billing/top-ups` | `TopUpService.create` (billing) | UC-PAY-01; BR-P22, P35; WF-02 D2 | có (T32 Phần 5), dùng được cho app từ T32 Phần 8 (§14) |
| `GET /billing/top-ups/{id}` | `TopUpService.get` (billing) | UC-PAY-01 | có (T32 Phần 5), dùng được cho app từ T32 Phần 8 (§14); `refund_status` tuỳ chọn từ T32 Phần 10a, `invoice` từ T32 Phần 14, chỉ ở route này |
| `POST /billing/top-ups/{id}/invoice-link` | `EInvoiceService.invoiceForDriverTopUp` (billing) | UC-PAY-02; WF-02 D5 | có (T32 Phần 14), §14 bước 7 |
| `GET /billing/e-invoices/file?t=…` | `EInvoiceService.downloadForDriver` (billing; `driver/e-invoice-file.http.ts`) | UC-PAY-02; WF-02 D5 | có (T32 Phần 14), **không JWT** (token trong link), §14 bước 7 |
| `GET /subscription-plans`, `GET /subscriptions/current`, `GET /subscriptions/receipts` | `SubscriptionService` (`plans`, `current`, `receipts`) | FR-27; BR-P72 | có (T259), mục T259 cuối file |
| `POST /subscriptions`, `POST /subscriptions/current/switch`, `POST /subscriptions/current/cancel` | `SubscriptionService` (`purchase`, `switchToAnnual`, `cancel`) | FR-27; BR-P72; STM-12 | có (T259), mục T259 cuối file |
| `GET /promotions` | `runningPromotions` (`driver/promotions.http.ts`) | BR-P74 | có (T259 K + B), mục T259 cuối file |
| `POST /connectors/{id}/fault-reports` | `FaultService.reportFromDriver` | UC-CHG-05; BR-P42 | có (FE-17) — xem §15 |

Route tài xế nằm **cùng tiến trình/cổng HTTP** với console `/api/admin/*` (mặc định 3000),
qua handler riêng `driver/driver.http.ts` (route sạc/credit ở `driver/charges.http.ts`, top-up ở
`driver/top-ups.http.ts`) do
`ConsoleServer` chọn trước handler admin. Không mở cổng mới hoặc Nest controller. Admin chưa có
auth nên shared listener bắt buộc loopback.

## 3. Trạng thái súng và thời gian còn lại: luật nghiệp vụ thành trường JSON

**Trạng thái** (BR-P38): CSMS giữ 9 giá trị OCPP nguyên văn trong `connectors.status`; API trả cả `status` (OCPP) lẫn `driver_status` (5 nhóm + `unknown`). App chỉ vẽ theo `driver_status`.

**Độ tươi** (BR-P39): `status_quality = stale` khi không có bản tin quá 2 chu kỳ heartbeat (mặc định 2 × 300 s, biến `CHARGE_STATION_STALE_MS`); `driver_status = offline` khi quá `OCPP_OFFLINE_THRESHOLD_SECONDS` (900 s). App hiện "có thể đã cũ" và thời điểm `status_updated_at`.

**Súng đang lỗi bị ẩn** (WF-04, AD-7): `GET /stations` không trả súng có sự cố mở (`fault_events.status` khác `resolved`); sự cố cả trụ (`connector_id` null, vd. `Offline` sau 900 s) ẩn mọi súng của trụ. Trạm hết súng thì biến khỏi kết quả và `total`. Sự cố `resolved` → súng hiện lại, không cần app làm gì. Sự cố do tài xế báo (`driver_report`, khi đủ điều kiện BR-P42) cũng ẩn súng như vậy (STM-6, AD-7); nhãn "reported issue" hiện ở tra mã QR (`reported_issue: true`, §15). Tra mã QR (`/connectors/by-code`) không ẩn súng; bắt đầu sạc vẫn bị chặn khi súng lỗi không `Available`.

**Thời gian còn lại — extension được user duyệt 29/11/2026, backend và Flutter đã triển khai local.**
GET /connectors/{id}/time-left cần Driver JWT hợp lệ; không cần sở hữu phiên đang chiếm súng.
Response không có session/driver/vehicle ID hoặc hạn mức riêng. ID sai → 400, không tồn tại → 404,
method khác GET → 405, query lạ/trùng → 400. Progress vẫn chỉ đọc phiên của chính tài xế, dùng
cùng service và cùng transaction client (không mở pool connection lồng nhau).

Thứ tự: limit → soc_curve → history → unknown. Mỗi response có kind, target, min_minutes,
max_minutes, computed_at (CSMS UTC), quality, sample_count, fallback_reasons, reason, basis và
connector_available=false. Range làm tròn ra ngoài bội 5 phút; unknown có hai đầu null.
quality=uncalibrated cho mọi dự báo có số: chưa đo coverage NFR-RES-03, không phải khoảng tin cậy.
estimate_minutes là giá trị trung tâm để kiểm chứng, UI chỉ dùng range và nhãn “khoảng”. Không
nới ±20% hoặc gán coverage giả. Timed/energy/cost/SoC chỉ làm tròn điểm; history dùng min/max
residual quan sát được và trung vị làm điểm giữa.

| kind | Dữ liệu và giới hạn phase 1 |
|---|---|
| limit / timed | limit_value phút trừ elapsed từ received_started_at; không dùng đồng hồ trụ. Công suất 0 không làm mất deadline. |
| limit / energy | Wh còn lại từ meteredProgress đáng tin, chia công suất trung bình 5 phút. |
| limit / amount | Budget còn lại trừ canonical metered cost exact; tích phân công suất quan sát qua tariffWindows thật. Không chia tiền cho giá phẳng. Canonical clock=csms dùng đúng một giá lúc nhận start theo chính sách T134; cp/cp_offset dùng các cửa sổ giờ VN tương lai. Thiếu/overlap/không đủ biểu giá, cost không exact hoặc >24 h → history/unknown với cost_projection_unavailable. Không ghi tiền. |
| soc_curve | Full mode, SoC live <80%, capability qua QA-18 evFit (voltage hợp lệ), công suất quan sát, pin EV report → vehicle profile → default 60 kWh theo SRS. capacity_source ghi rõ nguồn. Generic DC model uncalibrated; nhánh công suất gần hằng tới 80% trả target=bulk_soc,target_soc=80. Không giả đường cong hãng; không dự báo nhánh taper tới 100% khi thiếu hình dạng đáng tin. Các mode có hạn mức nhưng thiếu target SoC an toàn tiếp tục history/unknown với soc_limit_target_unavailable. |
| history | 30 phiên hoàn tất gần nhất trên cùng charge point; closed/reconciled, received_stopped_at hợp lệ, meterStop>=meterStart, energy>0. Chỉ duration>=elapsed hiện tại được giữ: median(duration-elapsed), sample_count là số survivors, tối thiểu 3. Đây là phân phối có điều kiện còn tồn tại ở elapsed, có thiên lệch do loại phiên ngắn; không gồm unfinished/orphaned/review. Không dự báo thời gian rút súng. |
| unknown | not_in_use, charge_point_offline, stale_status, paused, finishing, session_ended, ambiguous_session, invalid_session_clock, zero_power, insufficient_history; fallback_reasons giải thích tier thiếu dữ liệu. |

Power dùng phase NULL, W/kW (hoặc delta tích luỹ Wh/kWh nếu không có stream power), epoch hiện tại,
connection còn mở, non-replayed, receipt sau start/online/epoch. Latest receipt và độ lệch CP–receipt
phải ≤60 s. Window đủ 5 phút, cadence tối đa 120 s; đầu window có thể dư tối đa 120 s để cắt biên.
Time-weighted hold power; cumulative deltas loại reset, timestamp inversion. Multi-sample cùng receipt
được tính bằng span CP neo vào receipt live cuối. Khoảng nhận liên tiếp phải tương thích span CP;
không ngoại suy stream partial/đơn mẫu. Thiếu power vẫn có thể dùng history; zero power live không
bị history che (trừ timed). Station freshness dùng nguyên stationStaleAfterMs hiện có.
SoC chỉ từ live MeterValues current epoch hoặc QA-18 report có timestamp/receipt live; SoC cũ
trong frame vừa nhận không thành SoC mới. Capability report cũng phải fresh 60 s; capacity có thể giữ
vì là thuộc tính pin, nhưng không làm SoC stale thành live.

**Charging end khác connector available.** target=charging_end chỉ là kết thúc sạc dự báo; 0 phút
không đổi OCPP status, không hứa rút súng. target=bulk_soc chỉ là mốc 80% và **không được dùng giảm
wait** khi phase 2 nối suggestion; giữ brief wait/source. Finishing không có bằng chứng unplug →
unknown; phase 2 giữ brief 5 phút, source rõ ràng. Phase 2 nối station ranking theo ADR-0023 và SRS §3.7 extension 29/11.

Bằng chứng/source research và gap: [task time-left phase 1](../tasks/mb-time-left-phase1.md).

## 4. Bắt đầu và dừng: vì sao là 202 và vì sao có Idempotency-Key

Bắt đầu từ app là **D4**: ghi start intent bền trước, gửi RemoteStartTransaction sau, phiên chỉ tồn tại khi trụ gửi StartTransaction. Nên `POST /charges` trả **202** với `outcome` thay vì 201 với phiên. App poll `GET /charges/{key}` cho đến khi `session_id` khác null rồi chuyển sang `progress`.

Tình huống: tài xế bấm "Bắt đầu", app mất 4G ngay sau khi gửi. App gửi lại cùng `Idempotency-Key` → CSMS trả snapshot cũ, không tạo intent thứ hai, không gửi RemoteStart lần hai. Cùng key nhưng đổi `connector_id` → 409 `idempotency_conflict`.

Dừng tương tự: `POST /sessions/{id}/stop` trả 202 với `command_status`; phiên chỉ `closed` khi trụ gửi StopTransaction (BR-P01). `timeout` không phải thất bại: operator có đường khôi phục T72.

## 5. Phiên không do app tạo — T146, OpenAPI 0.15.0 (24/11/2026)

Tài xế đọc mọi phiên có driver_id khớp principal, bất kể origin và có/không có intent hoặc ledger. Phiên không gắn tài xế không xuất hiện. Card management thuộc Admin. Nội dung cũ về thẻ ví/station_wallet tại mục này đã được thay thế: PowerMe đã bỏ thẻ ví theo BR-P08/T110; T146 không thêm lại. T148 phase 1–3 đã triển khai backend/Flutter và nâng runtime local sau backup; xem trạng thái T148 ở đầu tài liệu.

GET /api/driver/v1/sessions?view=active|all&page=1&page_size=20 trả {items,total,page,page_size}. Mặc định all/1/20; page 1–100000, page_size 1–100. Chỉ ba key này, mỗi key một lần; key lạ/trùng (kể cả driver_id/id_tag), enum sai, khoảng trắng/control, số âm/0/phân số/quá giới hạn/SQL-shaped đều 400 invalid_input. Bearer và active-driver DB check chạy trước validation/method; method khác trả 405 với Allow: GET, OPTIONS. OPTIONS theo preflight CORS hiện có (204, không cần bearer).

view=active: meter_stop_wh IS NULL và received_stopped_at IS NULL, status thuộc pending, active, paused, stopping, orphaned, review. failed/closed/reconciled và mọi phiên đã nhận StopTransaction bị loại, kể cả meterStop < meterStart khiến meter_stop_wh còn null. view=all gồm cả RFID đã dừng nhưng chưa có ledger/bảng kê. Sắp received_started_at DESC, id DESC; total và items từ cùng SQL snapshot, trang vượt cuối items=[] nhưng total vẫn đúng.

Mỗi item luôn có: session_id, status, origin, payment_mode, can_stop, statement_available, started_at, stopped_at, updated_at, energy_wh, amount_vnd, settlement_state, connector_id, connector_no, charge_point_display_code, site_id, site_name, vehicle_id, vehicle_label. ID là chuỗi bigint, thời gian ISO UTC. started_at/stopped_at dùng received_started_at/received_stopped_at. energy_wh là Wh chốt đã lưu, có thể null; tiến trình thực dùng GET progress. Wh/VND phải là số nguyên JS an toàn hoặc null, không làm tròn số vượt giới hạn. amount_vnd chỉ lấy charging_statements.amount_vnd đúng session/chủ và payment_mode=csms_billed; không có bảng kê thì null, không dùng estimate hay sessions.total_cost_vnd.

site_id/site_name/vehicle_id/vehicle_label giữ null khi chưa biết. charge_point_display_code cũng giữ null nếu DB chưa gán mã. vehicle_label là plate_number của xe gắn phiên và cùng chủ; không điền xe mặc định cho RFID và không lộ xe của chủ khác. Không trả id_tag, UID, card ID, serial/credential riêng của trụ.

Progress thêm origin, payment_mode, can_stop, statement_available; giữ các field cũ. can_stop chỉ true khi app_qr + intent cùng driver + meter_stop_wh null + received_stopped_at null + status active/paused/orphaned. RFID/HMI/free-vend false; POST stop vẫn 404 cho phiên không có intent. Khi có intent, server kiểm lại origin, hai bằng chứng dừng và status trước lệnh mới; không đủ điều kiện trả 409 session_not_stoppable. Key cũ cùng chủ/phiên vẫn đọc kết quả lệnh cũ, kể cả sau StopTransaction; không phát thêm lệnh. statement_available chỉ true khi payment_mode=csms_billed và có charging_statements đúng session/driver; GET không tạo bảng kê hay gửi lệnh sạc.

Flutter đã nối API cho phát hiện phiên, theo dõi RFID và Lịch sử mọi nguồn qua adapter thật và kiểm thử transport/widget. T148 đã bổ sung quyết toán RFID csms_billed; bảng kê posted là nguồn khoản trừ/điểm thực tế, độc lập khả năng tạm tính. Kiểm thử local không chứng minh phiên bản staging hoặc đầu đọc/điện thoại thật. Xem [plan, research và bằng chứng kiểm thử](../tasks/t146-driver-session-discovery.md) và [kiểm chứng Flutter/giới hạn](../../apps/mobile/README.md#t146--owned-session-discovery-and-rfid-observation-2411).

## 6. Xác thực

MB03 xác minh HS256 JWT bằng jose 6.2.15: typ JWT, issuer/audience cấu hình, sub bigint chuỗi,
role driver, iat/exp, tối đa 900 giây; DB xác nhận active Driver/subtype mỗi request. Xe phải thuộc
Driver từ token. `X-Driver-Id` chỉ khi flag bật và môi trường được
khai báo local/development hoặc test/test; bearer sai không fallback. Console admin vẫn chưa có
auth nên server dùng chung bắt buộc loopback. Chi tiết và script token local ở hướng dẫn MB03.

**Đăng ký / đăng nhập / làm mới (BE-21, Trí hỗ trợ F-01 của Sơn).** Ba route `POST`, không cần
bearer, chỉ nhận `application/json` ≤ 16 KiB, trường lạ → 400:

| Route | Body | Thành công | Lỗi chính |
|---|---|---|---|
| `/auth/register` | `otp` (6 chữ số từ `/auth/registration-otp`), `email`, `password` (8–128), `full_name`, `phone_number?` (chuẩn hoá E.164, §6a), `consent_version`, `consent: true` | 201 + token như login | 400 `consent_required` (không ghi gì, BR-P05), `invalid_email`, `invalid_password`, `invalid_input`; 409 `email_taken`, `phone_taken` |
| `/auth/login` | `email` **hoặc** `phone_number` (đúng một), `password` | 200 `{access_token, token_type: Bearer, expires_in: 900, refresh_token, refresh_expires_in}` | 400 `invalid_input` (cả hai / không có định danh); 401 `invalid_credentials` (sai định danh = sai mật khẩu); 403 `account_locked`; 429 `too_many_attempts` |
| `/auth/refresh` | `refresh_token` | 200 `{access_token, token_type, expires_in}` | 401 `invalid_refresh_token`; 403 `account_locked` / `forbidden` |
| `/auth/logout` (BE-49, thiết bị này) | `refresh_token` | 204, không có body | 400 `invalid_input` (khoá lạ); 401 `invalid_refresh_token` (sai chữ ký / hết hạn / thiếu jti / là access token) |

- Access token đúng chuẩn verify ở trên (HS256, `typ: JWT`, `role: driver`, 900 s), nên dùng ngay với
  `/me`, `/stations`. Refresh token cùng khoá nhưng `typ: refresh+jwt`, `token_use: refresh`, không có
  `role`: không dùng làm access token và ngược lại. Sống `DRIVER_API_REFRESH_TTL_S` (mặc định 30 ngày,
  1 giờ–90 ngày), không xoay vòng: hết hạn thì đăng nhập lại.
- **Đăng xuất, hai mức (BE-49, UC-ACC-05, migration 0033):**
  - *Thiết bị này* — `POST /auth/logout {refresh_token}`. Mỗi lần đăng nhập là một phiên thiết bị (jti
    của refresh token = claim `sid` của access token). CSMS thu hồi đúng phiên đó: refresh token và
    access token của máy này bị từ chối ngay; máy khác vẫn dùng bình thường.
  - *Mọi thiết bị* — `POST /me/logout-all` (Bearer, Cài đặt → Bảo mật). CSMS tăng
    `users.token_version`; mọi token mang claim `ver` cũ, kể cả máy đang gọi, bị từ chối ngay.
  - Token phát trước BE-49 (không có `ver`, `sid`) coi là `ver = 0`, nên deploy không đăng xuất ai.
    Khoá tài khoản (`account_status` ≠ `active`) cũng có hiệu lực ngay vì refresh và mọi request đều
    kiểm DB.
- Tài khoản khoá: 403 `account_locked` (F-13 "tài khoản khoá không đăng nhập được"), chỉ trả khi mật
  khẩu đúng — để app hiện "tài khoản bị khoá, liên hệ hỗ trợ" mà người dò mật khẩu không biết được.
- Giới hạn thử sai: 5 lần / 60 s theo định danh đã chuẩn hoá (email lowercase, hoặc số E.164) + IP,
  20 lần / 60 s theo IP → khoá 15 phút (Retry-After). Email và số của cùng tài khoản đếm riêng (trần
  theo IP vẫn chung). Trong bộ nhớ một tiến trình: restart là mất, nhiều instance thì mỗi cái đếm riêng.
- Đăng ký tạo `users` (role driver, active, mật khẩu băm scrypt) + `drivers` (consent) trong một
  transaction; **không** tạo ví credit/loyalty (SRS không yêu cầu; `ensureAccounts` tạo khi cần).
- Chưa cấu hình JWT → 503 `auth_unavailable`. Không log mật khẩu, hash, token; response không có hash.

**Môi trường staging (BE-27).** Driver API chạy trên staging nhưng **không ra internet** (cùng
listener với console vận hành chưa xác thực; Caddy chỉ proxy `/ocpp/*` và `/health`). App dev gọi
qua SSH tunnel: `ssh -N -L 5433:127.0.0.1:5432 -L 3000:127.0.0.1:3000 devtunnel@<FQDN>`, base URL
`http://127.0.0.1:3000/api/driver/v1` (Android Emulator: `http://10.0.2.2:3000/api/driver/v1`).
JWT: issuer `powerme-staging`, audience `powerme-driver-app`, refresh 30 ngày; `X-Driver-Id` tắt.
Tài xế mẫu `app.ds01/ds02/ds03@powerme.test` (DS-01 200.000 VND, DS-02 30.000 VND, DS-03 600 điểm),
SĐT giả `+84900000101` / `+84900000102` / `+84900000103` (BE-30, đăng nhập bằng SĐT được), mật khẩu
nhận riêng. Chỉ trụ demo `PM-D1-HCM-0001` bắt đầu sạc được; trạm `HCM-APP-*` luôn
`offline`. Hướng dẫn, cảnh báo: [infra/staging/DEV-ACCESS.md](../../infra/staging/DEV-ACCESS.md);
dữ liệu mẫu: [infra/staging/README.md](../../infra/staging/README.md#dữ-liệu-mẫu-cho-app-tài-xế-be-27).

### 6a. Đăng nhập bằng số điện thoại (BE-30)

```http
POST /api/driver/v1/auth/login
Content-Type: application/json

{"phone_number": "0901234567", "password": "<mật khẩu>"}
```

- Body có **đúng một** định danh: `{email, password}` (như BE-21, app đang gọi kiểu này vẫn chạy y
  nguyên) hoặc `{phone_number, password}`. Gửi cả hai khoá (kể cả `null`) hoặc không khoá nào → 400
  `invalid_input`. Không có trường `identifier` chung: app biết người dùng gõ email hay số.
- Mọi đảm bảo của BE-21 giữ cho cả hai đường: cùng 401 `invalid_credentials` khi sai định danh hoặc
  sai mật khẩu (số không chuẩn hoá được cũng là 401, vẫn băm giả để thời gian như nhau), 403
  `account_locked` chỉ sau mật khẩu đúng, giới hạn thử sai theo định danh đã chuẩn hoá + IP (gõ
  `0901…` rồi `+84901…` vẫn là một bộ đếm).
- **Quy tắc chuẩn hoá** (`apps/csms/src/driver/phone-number.ts`; dùng cho cả register, login và dữ
  liệu cũ trong migration 0017):
  1. Bỏ khoảng trắng, `.`, `-`, `(`, `)`. Chuỗi gốc > 32 ký tự → không nhận.
  2. Còn lại: `+` tuỳ chọn ở đầu rồi toàn chữ số ASCII.
  3. Việt Nam — NSN 9–10 chữ số không bắt đầu bằng 0: `0`+NSN, `84`+NSN, `+84`+NSN, `+840`+NSN → `+84`+NSN.
     Ví dụ `0901234567`, `090.123.4567`, `84901234567`, `+84 901 234 567` → `+84901234567`.
  4. Nước khác: `+` + 7–15 chữ số, chữ số đầu khác 0 → giữ E.164 (vd `+14155550123`), không kiểm
     độ dài theo từng nước.
  5. Còn lại (vd `901234567` — thiếu 0/84 nên không biết nước nào) → register 400 `invalid_input`.
- Một số chỉ thuộc một tài khoản (UNIQUE `users_phone_number_key`, mọi role). Register với số đã có
  (bất kể định dạng) → 409 `phone_taken`; email trùng được báo trước (`email_taken`).
- **Ngoài phạm vi:** OTP/SMS (không có nhà cung cấp SMS, không xác minh số là của người đăng ký) và
  Google/Firebase — để sau Defense 1.1 (ADR-0017). Số điện thoại hiện chỉ là định danh đăng nhập
  thay email, không chứng minh sở hữu số. Chưa có route đổi số / đổi mật khẩu.

### 6b. Sửa hồ sơ và đăng xuất (BE-49, cho Sơn — màn hình 13 và nút Đăng xuất)

**`GET /api/driver/v1/me/profile`** (Bearer) → 200 `{user_id, full_name, email, phone_number}`
(`phone_number` E.164 hoặc `null`). Tách khỏi `GET /me` vì `/me` là bootstrap app gọi thường xuyên và
cố ý không có trường riêng tư.

**`PATCH /api/driver/v1/me/profile`** (Bearer, `Content-Type: application/json`) — UC-ACC-02.

| Khoá | Luật |
|---|---|
| `full_name` | trim, 1–100 ký tự, không ký tự điều khiển |
| `phone_number` | chuẩn hoá E.164 như đăng ký (§6a: `0912 345 678` → `+84912345678`); `null` = gỡ số |

- Ít nhất một khoá; khoá khác (kể cả `email`) → 400 `invalid_input`. Email là định danh đăng nhập và
  chưa có luồng xác minh nên không đổi được.
- 200 trả hồ sơ sau khi sửa (cùng hình dạng `GET /me/profile`). `full_name` mới cũng hiện ở `GET /me`.
- 409 `phone_taken`: số thuộc tài khoản khác; không trường nào bị đổi (gửi kèm `full_name` cũng không).
  Gửi lại đúng số của chính mình → 200.
- Sau khi gỡ số, đăng nhập bằng số đó không còn được; email vẫn được.

**Đăng xuất (nút ở menu chính) — `POST /api/driver/v1/auth/logout`**, UC-ACC-05. Body
`{"refresh_token": "…"}`, không cần header `Authorization`. 204 = đã thu hồi **thiết bị này**; máy khác
của tài xế vẫn đăng nhập.

1. Gọi `logout` với refresh token đang lưu (bỏ qua kết quả: 204, 401 hay lỗi mạng đều đi tiếp).
2. **Luôn** xoá access + refresh token cục bộ, về màn đăng nhập.

**Đăng xuất mọi thiết bị (Cài đặt → Bảo mật) — `POST /api/driver/v1/me/logout-all`**, Bearer, không
body. Dùng khi mất điện thoại hoặc nghi lộ mật khẩu: đăng nhập trên máy khác rồi bấm.

1. Hỏi xác nhận ("Bạn sẽ bị đăng xuất khỏi mọi thiết bị, kể cả máy này").
2. Gọi `logout-all`; 204 → xoá token cục bộ, về màn đăng nhập.
3. Máy khác nhận 401 ở request kế tiếp; refresh cũng 401 → về màn đăng nhập như khi refresh hết hạn
   (app đã xử lý ca này).

**Đóng tài khoản (UC-ACC-02, màn 13; T162, WF-02 D6)** — Bearer như các route `/me/*`, JSON snake_case,
id dạng chuỗi.

1. **Xem trước — `GET /api/driver/v1/me/account/close-preview`** (không query). Gọi lúc mở màn xác nhận.
   200 `{balance_vnd, refundable_vnd, non_refundable_vnd, waived_vnd, points_forfeited, blockers[]}`:
   - phương án hoàn (mặc định): `refundable_vnd` hoàn về nguồn thanh toán của các top-up gần nhất;
     `non_refundable_vnd` là phần dư không hoàn được (vd. phần giảm giá bằng điểm, BR-P21);
   - phương án từ bỏ (`waive_balance: true`): `waived_vnd` = toàn bộ số dư, không hoàn;
   - `points_forfeited`: điểm bị huỷ (BR-P36);
   - `subscription` (0.42.0, T259): `null` hoặc `{plan_name, current_period_end}`. Không chặn đóng; app báo
     trước: đóng tài khoản thì gói kết thúc ngay, không hoàn phí;
   - `blockers` rỗng = đóng được. Không rỗng → hiện MSG23 và liệt kê từng mục (bảng dưới), tắt nút
     xác nhận.
2. **Đóng — `POST /api/driver/v1/me/account/close`**, body tuỳ chọn `{"waive_balance": false}` (không body
   = `{}` = hoàn tiền; có body thì phải `Content-Type: application/json`, trường lạ → 400). 200
   `{closed: true, closure_ref, refund_ids[], refund_total_vnd, non_refundable_vnd, waived_vnd,
   points_forfeited}`. Hiện MSG22 với `refund_total_vnd` và `closure_ref` (mã để tài xế báo CSKH khi
   không vào app được nữa), rồi xoá token cục bộ và về màn đăng nhập.
3. **Còn lý do chặn** → 409 `{error: "account_closure_blocked", detail, blockers[]}`, cùng shape với
   preview. Trạng thái có thể đổi giữa preview và POST nên luôn đọc `blockers` của 409.
4. **Sau khi đóng:** access token cũ → 401 `unauthorized` (tài khoản tăng `token_version` như đăng xuất mọi
   thiết bị); refresh → 401 `invalid_refresh_token`; đăng nhập lại bằng email hoặc SĐT → 403
   `account_locked`. Gọi `close` lần nữa bằng token cũ cũng 401. Chỉ request đã qua xác thực trước lúc
   lệnh đóng đầu commit mới nhận 200 kết quả cũ (cùng `closure_ref`, `refund_ids`).

| `blockers[].code` | Nghĩa (MSG23) | Trường thêm |
|---|---|---|
| `negative_balance` | số dư âm; nạp bù (top-up vẫn nhận khi âm) rồi đóng | `balance_vnd` |
| `top_up_pending` | có lần nạp đang chờ thanh toán | `top_up_id` |
| `session_unsettled` | phiên sạc đang chạy hoặc chưa tất toán (app hoặc thẻ RFID), hoặc lệnh sạc chưa kết thúc | `session_id` hoặc `intent_id` |
| `connector_not_released` | phiên đã tất toán nhưng phí chiếm chỗ chưa chốt (súng chưa rút khỏi xe); rút súng, chờ vài phút rồi đóng (OpenAPI 0.39.0, T253) | `session_id` |
| `refund_open` | yêu cầu hoàn tiền chưa xong (`requested` / `failed`) | `refund_id`, `kind` |
| `rfid_hold` | thẻ RFID đang giữ tiền cho một phiên, hoặc đang gửi lệnh dừng | `session_id` |
| `reservation_active` | đặt chỗ đang giữ tiền (20.000 đ); huỷ hoặc chờ đặt chỗ kết thúc rồi đóng (OpenAPI 0.34.0, T228b) | `reservation_no` |

Khi đóng, thẻ RFID đang dùng của tài xế bị khoá (D-AF), điểm bị huỷ, số dư về 0.

## 7. Lỗi: từ `ChargingError.code` sang HTTP

| HTTP | Mã `error` |
|---|---|
| 202 (không phải lỗi) | `POST /charges` với tín dụng không đủ: `outcome = topuprequired` / `requiresconfirmation` trong body (BE-22, xem §12) |
| 400 | `invalid_input`, `invalid_search`, `invalid_connector_reference`, `invalid_idempotency_key` (thiếu / trùng / sai header `Idempotency-Key`, 8–100 ký tự `[A-Za-z0-9._:-]`), `reserved_idempotency_key`, `unsupported_mode`, `vehicle_not_owned_or_incompatible` |
| 401 / 403 | `unauthorized`, `forbidden`; `/auth/*`: `invalid_credentials`, `invalid_refresh_token`, `account_locked` |
| 400 / 409 / 413 / 415 / 429 (`/auth/*`) | `consent_required`, `invalid_email`, `invalid_password`; `email_taken`; `payload_too_large`; `unsupported_media_type`; `too_many_attempts` |
| 404 | `not_found` (không phân biệt "không có" và "không của bạn") |
| 405 / 413 / 415 (charges) | `method_not_allowed` (+ `Allow`); `payload_too_large` (> 16 KiB); `unsupported_media_type` (`POST /charges` không phải `application/json`) |
| 409 | `idempotency_conflict`, `credit_unavailable` (chưa có ví hoặc ví không `active`), `connector_unavailable`, `connector_busy_or_unknown`, `tariff_unavailable`, `session_not_stoppable`, `stop_pending_or_unknown` |
| 400 / 409 (xe, BE-34) | `invalid_plate_number`, `unknown_vehicle_model`; `plate_taken`, `vehicle_in_use` — §13 |
| 503 | `policy_unconfigured` |
| 409 (top-up, §14) | `idempotency_conflict`, `account_closed`, `top_up_pending` (+ `top_up_id`, `payment_url`), `pending_top_up_confirming` (+ `top_up_id`) — trường thêm đặt cùng cấp với `error`, `detail` |
| 422 (top-up, §14) | **lỗi luật nghiệp vụ**: BR-P22 `amount_out_of_range`, `balance_limit_exceeded`; BR-P35 `points_below_minimum`, `points_unavailable`, `points_exceed_cap` |
| 503 (top-up, §14) | `payment_unconfigured` (CSMS chưa có mã VNPay, không ghi dòng nào; hoặc server không kèm billing) |
| 404 / 409 / 503 (`invoice-link`, §14 bước 7) | `not_found` (top-up không có / không của bạn / chưa có hoá đơn), `invoice_file_unavailable` (nhà cung cấp không cho tải file); `invoice_not_issued` (+ `status`); `invoice_unavailable`, `auth_unavailable` |
| 401 / 404 / 405 / 410 / 502 / 503 (route file, §14 bước 7) | **`text/plain`, không phải JSON** (trình duyệt hiển thị): `invalid_invoice_link`; `not_found`, `invoice_file_unavailable`; `method_not_allowed`; `invoice_link_expired`; `provider_error`; `invoice_unavailable` — mã ở dòng hai của nội dung |
| 500 / 503 (điểm thưởng, §14a) | `internal_error` (sổ điểm sai dạng, CSMS log error, không trả số đoán); `loyalty_unavailable` (server không kèm billing) |
| 400 / 403 / 404 / 409 / 422 / 503 (gói thành viên, mục T259) | `invalid_idempotency_key` (8–64 ký tự), `invalid_input`; `account_locked`; `plan_not_available`, `subscription_not_found`; `subscription_exists`, `annual_term_active`, `switch_not_allowed`, `idempotency_conflict`, `account_closed`; `insufficient_credit` (+ `missing_vnd`); `subscriptions_unavailable` |
| 409 (đóng tài khoản, §6) | `account_closure_blocked` + `blockers[]` cùng cấp với `error`, `detail` |
| 400 / 405 / 413 / 415 / 503 (đóng tài khoản, §6) | `invalid_input` (query, trường lạ, `waive_balance` không phải boolean); `method_not_allowed` (+ `Allow`); `payload_too_large`; `unsupported_media_type` (body không phải JSON, hoặc có body mà không `Content-Type`); `account_closure_unavailable` (server không kèm billing) |

Các mã `recovery_*`, `start_not_recoverable`, `stop_attempt_not_current` thuộc đường operator (T72), không có trong API tài xế; nếu lọt ra thì route trả 500 `internal_error` đã làm sạch. Ánh xạ nằm ở `chargingErrorStatus` (`driver/charges.http.ts`).

## 8. JSON: snake_case, id là chuỗi

Hàng `pg` trả snake_case và bigint dạng chuỗi; `ChargeSnapshot` trong service là camelCase. Hợp đồng chọn **snake_case và id chuỗi** cho toàn bộ API, tầng route đổi tên trường của `ChargeSnapshot` (`intentId → intent_id`...). Lý do: một quy ước cho cả `/api/admin` và `/api/driver`, và Dart client sinh từ OpenAPI không phải đoán kiểu số 64 bit.

## 9. Realtime

Không có trong phiên bản 0.1.0. App poll `progress` mỗi 5 s (đủ ngưỡng M3 "trong vài giây"). Tuần 10: `GET /sessions/{id}/events` dạng SSE, cùng hình dạng `SessionProgress`, được phép mất sự kiện vì app vẫn poll (ADR-0006: realtime không nằm trên đường nghiệp vụ).

## 10. Cách WP3 dùng ngay

```bash
# xem hợp đồng dạng web
npx -y @redocly/cli@1.34.3 preview-docs docs/api/driver-api.openapi.yaml
# sinh client Dart (openapi-generator cần Java)
npx -y @openapitools/openapi-generator-cli generate -i docs/api/driver-api.openapi.yaml -g dart-dio -o apps/mobile/lib/api
```

MB03 có [runner HTTP/Postgres riêng](../../apps/csms/scripts/test-driver-discovery.mjs) và
[hướng dẫn tái lập](MB03-BACKEND-DISCOVERY.md). Local response đã kiểm schema; chưa chạy Redocly
hoặc generated Dart client trong slice này. Không tự tải thêm công cụ khi dependency chưa được duyệt.

## 11. Chưa chốt, ai chốt

| # | Câu hỏi | Đề xuất | Ai |
|---|---|---|---|
| 1 | Đường cong sạc DC theo mẫu xe lấy từ đâu cho `soc_curve` | bảng `vehicle_models` thêm 3 điểm (kW tại 20/50/80 % SoC), Admin nhập | Trí + Khang |
| 2 | `estimated_cost_vnd` khi đang sạc tính theo biểu giá lúc nào | Giá cao nhất hiện hành × Wh quan sát chính xác, ceil một lần; T134 estimate ở `metered_cost_vnd_estimate`, §17 | Trí + Khang |
| 3 | Bốn chế độ sạc | Đã có backend: CSMS gửi RemoteStopTransaction theo mode, sweep timed bền qua restart; hợp đồng §17 | Sơn |
| 4 | Login/OTP/refresh cho tài xế | BE-21 có đăng ký/đăng nhập email + mật khẩu và refresh không bảng (§6); BE-30 thêm đăng nhập số điện thoại + mật khẩu (§6a). OTP/SMS/Google/Firebase ngoài phạm vi, để sau Defense 1.1; hướng dự kiến: đổi token Firebase → JWT CSMS qua một route mới | Sơn + Trí |

## 12. BE-22 — cách app gọi route sạc và credit (cho Sơn, T96)

Mọi route cần `Authorization: Bearer <access_token>` từ `/auth/login` (§6); 401 → gọi `/auth/refresh`
rồi thử lại một lần. Id luôn là **chuỗi**; tiền (VND) và điện năng (Wh) là số nguyên.

**Bắt đầu (UC-CHG-02).** App sinh một UUID v4 cho mỗi lần tài xế bấm "Bắt đầu", lưu lại cùng màn
hình, rồi:

```
POST /charges   Idempotency-Key: <uuid>   Content-Type: application/json
{"connector_id":"12","vehicle_id":"3","mode":"energy_kwh","energy_limit_wh":20000}
→ 202 {intent_id, command_id, session_id, outcome, effect_confirmed, version, mode, max_energy_wh, max_duration_minutes, max_amount_vnd}
```

- Mất mạng / timeout: gửi lại **đúng key, đúng body** (không tạo intent thứ hai, không gửi lệnh lần
  hai) hoặc `GET /charges/<uuid>`. Đổi body với key cũ → 409 `idempotency_conflict`.
- Poll `GET /charges/<uuid>` mỗi 1–2 s cho tới khi `session_id` khác null → sang màn theo dõi.
- Dừng poll và báo lỗi theo `outcome`: `topuprequired` → "số dư dưới mức tối thiểu, nạp thêm";
  `requiresconfirmation` → hỏi theo cap của mode (`max_energy_wh`, `max_duration_minutes`,
  `max_amount_vnd`), đồng ý thì gửi **key mới**
  với hạn mức đó; `rejected` → trụ từ chối; `start_timeout` / `released` → trụ không bắt đầu, thử
  lại. `sent`, `accepted`, `unknown` → tiếp tục poll (tài xế cắm súng).
- 409 `connector_unavailable` / `connector_busy_or_unknown` → súng không sẵn sàng, chọn súng khác.

**Theo dõi (UC-CHG-04).** `GET /sessions/{id}/progress` mỗi 5 s: `status`, `consumed_wh` (hiện
kWh = /1000), `estimated_cost_vnd` (ghi "tạm tính, tối đa"), `charge_point.is_online`.
`telemetry_quality = unknown` → "chưa có số đo". Phiên tài xế bắt đầu bằng thẻ RFID cũng xem được.

**Dừng (UC-CHG-03).** `POST /sessions/{id}/stop` với `Idempotency-Key` mới (UUID), không body → 202
`{command_id, command_status, session_status, effect_confirmed}`. Gửi lại cùng key an toàn.
`command_status = accepted` chưa là đã dừng: poll progress tới khi `meter_stop_wh` khác null, rồi
tới khi `settlement_state = posted` thì gọi `GET /sessions/{id}/statement` (trước đó 404). `timeout`
→ CSMS tự gửi lại (BE-17); app tiếp tục poll. 409 `session_not_stoppable` → phiên đã dừng.
Phiên RFID/HMI dừng tại trụ (route trả 404).

**Credit (UC-PAY-02).** `GET /credit` → `{balance_vnd, held_vnd, available_vnd, status, updated_at}`;
available_vnd = balance_vnd − held_vnd; held_vnd gồm QR intent và RFID hold còn mở.
Bổ sung unresolved_rfid_sessions (mọi phiên RFID chưa có cặp statement/debit) và
blocking_rfid_sessions (nghĩa vụ không có hold dương); blocking >0 chặn start/refund dù tiền
available dương. Không biến chi phí chưa biết thành tiền giữ. [RFID protection](../tasks/rfid-credit-protection.md).
`status = none` → tài xế chưa có ví (chưa tạo top-up nào; từ T32 Phần 5, tạo top-up là có ví dù chưa trả). `GET /credit/transactions?page=1&page_size=20`
→ sổ cái mới nhất trước; dòng `session_debit` có `session_id` để mở bảng kê.
⊕ T151 (01/12, OpenAPI 0.27.0): mỗi dòng thêm `adjustment_reason`, chỉ thêm trường, không đổi trường cũ.
- Dòng không phải `adjustment` → `null`.
- Dòng `adjustment` mang một trong bốn giá trị:
  - `session_correction`: Admin trả lại tiền của phiên `session_id` bị trừ sai, số dương;
  - `manual`: ghi tay;
  - `closure_non_refundable`, `closure_waiver`: ghi lúc đóng tài khoản.
- App hiện vẫn ghi "Điều chỉnh" cho mọi dòng `adjustment`. Nhãn "Điều chỉnh phiên sạc" làm sau (known
  limit T151).
⊕ T233 (04/12, không đổi hợp đồng): Admin điều chỉnh credit thủ công (`POST /admin/v1/users/{id}/credit-adjustments`)
ghi đúng một dòng `adjustment` với `adjustment_reason = manual` (khi được duyệt nếu vượt ngưỡng). App hiển thị
dòng `manual` là **"Điều chỉnh từ CSKH"** (cho Sơn, T230). Lý do nội bộ (`reason_code`) và ghi chú của Admin
không trả cho app.
⊕ T233b (04/12, OpenAPI 0.33.0): `GET /credit/transactions` nhận thêm ba tham số **tuỳ chọn**, mỗi tham số tối
đa một lần:
- `transaction_type` = `top_up` | `session_debit` | `refund` | `adjustment` | `reservation_fee` | `idle_fee`
  (0.39.0, T253: phí chiếm chỗ, âm, có `session_id`) | `subscription_fee` (0.42.0, T259: phí gói thành viên, âm,
  không có tham chiếu; nhãn **"Phí gói thành viên"**);
- `from`, `to` = ngày giờ Việt Nam `YYYY-MM-DD` (from từ 00:00, to hết ngày), from ≤ to, tối đa 366 ngày —
  cùng luật với `GET /admin/v1/billing/ledger`;
- giá trị sai / lặp → 400 `invalid_input`; from > to hoặc quá 366 ngày → 400 `invalid_period`;
- `total` đếm theo bộ lọc (kể cả trang vượt cuối). Không truyền → y như cũ: app hiện tại **chưa cần đổi**
  (cho Sơn, T230).
Mỗi dòng giữ tham chiếu để mở chi tiết: `session_id` (phiên, bảng kê), `top_up_id` (lần nạp),
`reservation_id` (phí giữ chỗ). Admin xem cùng dữ liệu, cùng bộ lọc ở
`GET /admin/v1/users/{id}/credit-transactions`.

Bổ sung 05/12: `reservation_no: integer | null` (1–2147483647) là số đặt chỗ công khai,
chiếu từ reservation cùng tài xế; không có liên kết cùng chủ → `null`. `reservation_id` vẫn là
khóa nội bộ và có thể khác `reservation_no`; tuyệt đối không dùng nó cho `/reservations/{number}`.
App mở thẳng `/bookings/{reservation_no}` khi chạm dòng `reservation_fee` có số hợp lệ.
Phản hồi cũ thiếu số (hoặc số không hợp lệ) vẫn mở chi tiết sổ cái, không đoán ID hay quét danh sách.

Id của tài xế khác, key của tài xế khác và id không tồn tại đều trả 404 `not_found` như nhau.

### 12a. T221 — bảng kê có phân rã khung giờ (OpenAPI 0.29.0)

`GET /sessions/{id}/statement` giữ mọi trường cũ và điều kiện cũ (chưa quyết toán hoặc phiên của tài
xế khác → 404). Mọi số đọc từ dữ liệu đã chốt lúc quyết toán (`session_tariff_segments`,
`charging_statements`), **không tính lại giá**: sửa biểu giá sau đó không đổi bảng kê.

| Trường | Ý nghĩa / nguồn |
|---|---|
| `started_at`, `stopped_at` | giờ CSMS nhận start / stop (như `GET /sessions`) |
| `stop_reason` | lý do dừng trụ báo (OCPP), có thể `null` |
| `site {id, name}`, `charge_point_display_code`, `connector_no` | trạm, mã in trên trụ, số súng |
| `vehicle {id, label}` | xe của phiên; `label` = biển số (cùng nguồn `vehicle_label` của `GET /sessions`); phiên không gắn xe (RFID) → `null` |
| `segments[] {label, from, to, energy_wh, price_per_kwh_vnd, amount_vnd}` | một dòng mỗi phần phiên nằm trong một khung giá, sắp theo `from`; `label` = `off_peak` / `normal` / `peak` (app tự dịch); phiên qua nửa đêm có hai dòng cùng `label` |
| `gross_vnd` | tiền cả phiên làm tròn **một lần** trên tổng (BR-P45), **trước ưu đãi** và trước khi giới hạn theo credit |
| `rounding_vnd` | `gross_vnd − Σ segments[].amount_vnd`; có thể âm, độ lớn không quá số dòng |
| `discounts {plan, promotion}` | (0.43.0, T259) tiền đã giảm: `plan {plan_name, amount_vnd}`, `promotion {promotion_code, amount_vnd}`; phần không giảm đồng nào là `null`, `amount_vnd` luôn dương |
| `credit_capped_vnd` | `gross_vnd − ưu đãi − amount_vnd`: phần không trừ vì khoản giữ / số dư khả dụng không đủ lúc quyết toán; phiên thường = 0 |
| `adjustments[] {id, amount_vnd, created_at}` | các lần Admin sửa tiền phiên (T151, `session_correction`, số dương = trả lại); không đổi các số ở trên. Không có ghi chú của Admin (nội bộ, Admin xem ở chi tiết phiên; lịch sử credit cũng không trả) |
| `pricing_note` | một câu cho tài xế khi cả phiên tính theo một khung vì đồng hồ trụ không tin được; còn lại `null` |
| `meter_values[] {at, wh}` | số công tơ tích luỹ của phiên (Wh, số nguyên) theo giờ đã dùng để tính giá, tối đa 200 điểm lấy mẫu đều, giữ điểm đầu và cuối; chỉ để vẽ biểu đồ |

`segments[].amount_vnd` = điện × giá của chính dòng, **làm tròn riêng từng dòng**
(`round_half_up(exact_amount_milli_vnd / 1000)`). Dòng quyết toán trước khi có cột
`exact_amount_milli_vnd` dùng `amount_vnd` đã lưu của dòng.

Bất biến: `Σ segments[].amount_vnd + rounding_vnd − discounts.plan.amount_vnd −
discounts.promotion.amount_vnd − credit_capped_vnd = amount_vnd` (số đã trừ; phần `null` tính là 0).
`segments[].amount_vnd` là tiền **trước ưu đãi**.

```json
{
  "session_id": "812", "driver_id": "41", "energy_wh": 2000, "amount_vnd": 8400,
  "earned_points": 8, "debit_id": "5120", "loyalty_entry_id": "733",
  "created_at": "2026-12-03T05:31:02.114Z",
  "started_at": "2026-12-03T04:30:00.000Z", "stopped_at": "2026-12-03T05:30:00.000Z",
  "stop_reason": "Remote",
  "site": { "id": "3", "name": "Trạm Quận 7" },
  "charge_point_display_code": "Q7-01", "connector_no": 1,
  "vehicle": { "id": "17", "label": "51K-123.45" },
  "segments": [
    { "label": "normal", "from": "2026-12-03T04:30:00.000Z", "to": "2026-12-03T05:00:00.000Z",
      "energy_wh": 800, "price_per_kwh_vnd": 3000, "amount_vnd": 2400 },
    { "label": "peak", "from": "2026-12-03T05:00:00.000Z", "to": "2026-12-03T05:30:00.000Z",
      "energy_wh": 1200, "price_per_kwh_vnd": 5000, "amount_vnd": 6000 }
  ],
  "gross_vnd": 8400, "rounding_vnd": 0,
  "discounts": { "plan": null, "promotion": null }, "credit_capped_vnd": 0,
  "adjustments": [],
  "pricing_note": null,
  "meter_values": [
    { "at": "2026-12-03T04:30:00.000Z", "wh": 1000 },
    { "at": "2026-12-03T05:00:00.000Z", "wh": 1800 },
    { "at": "2026-12-03T05:30:00.000Z", "wh": 3000 }
  ]
}
```

### 12b. T253 phần C — phí chiếm chỗ trên bảng kê và sổ ví (OpenAPI 0.39.0)

Sau khi trụ ngừng cấp điện mà súng chưa rút khỏi xe, CSMS thu phí chiếm chỗ theo biểu phí của phiên
bản giá lúc bắt đầu sạc (BR-P67, ADR-0029 phần C). Phí là **một dòng sổ ví riêng** `idle_fee` (âm, có
`session_id`), tối đa một dòng mỗi phiên; 0 đồng thì không có dòng. Không tích điểm, không hoá đơn.
Ví thiếu vẫn trừ đủ: số dư có thể âm (`status: in_shortfall`), khi đó không bắt đầu phiên mới được
(app 409 `credit_unavailable`, thẻ RFID `Blocked`) tới khi nạp bù.

`GET /sessions/{id}/statement` giữ mọi trường cũ; `amount_vnd` vẫn chỉ là tiền điện. Thêm:

| Trường | Ý nghĩa |
|---|---|
| `idle_fee` | `null` = phiên không có phiên bản giá (không thu). `{state: "pending", …}` = súng chưa rút hoặc chưa chốt, các trường khác `null`. `{state: "final", minutes, amount_vnd, delivery_ended_at, ended_at, end_reason}` = đã chốt |
| `idle_fee.minutes` | số phút tính phí, **gồm** phút miễn phí, không vượt số phút chạm trần |
| `idle_fee.delivery_ended_at` / `ended_at` | lúc trụ ngừng cấp điện / lúc dừng đếm (giờ CSMS nhận) |
| `idle_fee.end_reason` | `released` (rút súng), `fault`, `disconnected`, `next_session`, `cap`, `timeout`; không thu: `not_charged`, `offline_stop`, `before_rollout`, `account_closed` |
| `total_vnd` | `amount_vnd + idle_fee.amount_vnd` (0 khi `null` / `pending`) |

```json
"idle_fee": {
  "state": "final", "minutes": 25, "amount_vnd": 15000,
  "delivery_ended_at": "2026-12-03T05:30:00.000Z", "ended_at": "2026-12-03T05:55:00.000Z",
  "end_reason": "released"
},
"total_vnd": 23400
```

Phí được chốt bằng vòng quét nền (khoảng 10 giây) sau khi quyết toán và sau khi súng trống, nên bảng
kê có thể còn `pending` vài giây sau lúc rút súng. App hiển thị dòng `idle_fee` là "Phí chiếm chỗ"; loại
dòng chưa biết về sau hiển thị "Giao dịch khác" thay vì báo lỗi.

### 12c. T253 phần D — chiếm chỗ và mốc thông báo trong `progress` (OpenAPI 0.40.0, `episode_at` 0.41.0)

Phần C đếm phí chiếm chỗ từ lúc dừng sạc (hoặc từ lúc xe báo đầy pin ≥ 99 %). Phần D thêm quy tắc: xe
báo `SuspendedEV` (tự ngừng nhận điện, ví dụ đã tới giới hạn 80 % đặt trên xe) **liên tục 10 phút** thì
coi như sạc xong; mốc bắt đầu đếm (D) = lúc ngừng + 10 phút, rồi mới tới phút miễn phí của biểu phí
(ADR-0029 phần D; Ân chốt 31/12/2026, trước là 30 phút). Với biểu phí mặc định, phí bắt đầu ở phút thứ 20
kể từ lúc xe ngừng. Xe sạc lại trong 10 phút thì không có gì xảy ra.

`progress` thêm hai trường, **chỉ đọc**, tính lại mỗi lần gọi từ dữ liệu OCPP đã lưu; app hỏi
`progress` 5 giây một lần như hiện nay. Từ T271-B máy chủ cũng tự gửi push / email cho bốn mốc
`target_soc_reached`, `charging_ended`, `idle_grace_ending`, `idle_fee_started` (cùng hàm tính, xem mục
T271 cuối file); `vehicle_paused` chỉ có ở `progress`.

**`idle`** — `null` khi phiên không có phiên bản giá (không thu). Còn lại:

| Trường | Ý nghĩa |
|---|---|
| `state` | `none` (đang sạc / chưa có gì để đếm), `waiting` (đang `SuspendedEV`, chưa đủ 10 phút), `grace` (đã qua D, còn miễn phí), `accruing` (đang tính phí), `closed` (đã dừng đếm, chưa ghi sổ), `final` (đã chốt, số đọc từ bảng kê) |
| `server_time` | giờ CSMS lúc trả lời — đếm ngược theo độ lệch so với giờ này, không theo đồng hồ máy |
| `provisional` | `true` khi phiên chưa dừng: xe sạc lại thì số này bị huỷ |
| `suspended_at` | đầu đoạn `SuspendedEV` hiện tại, hoặc `null` |
| `counts_from` | D; ở `waiting` là D dự kiến |
| `fee_starts_at` | lúc hết miễn phí (mặc định D + 10 phút); `null` = không bao giờ thu |
| `minutes`, `amount_vnd` | số phút (gồm miễn phí, làm tròn xuống, không vượt mốc trần) và phí tới lúc này. Phút đầu của `accruing` vẫn có thể 0 đồng |
| `rate_vnd_per_minute` | giá phút đang chạy; 0 khi còn miễn phí hoặc đã chạm trần |
| `next_rate_at`, `next_rate_vnd_per_minute` | lần đổi giá kế tiếp, `null` nếu không còn |
| `cap_vnd`, `cap_at` | trần phí và lúc chạm trần (`null` nếu không chạm / không thu) |
| `ended_at`, `end_reason` | có giá trị ở `closed` / `final`; lý do như `idle_fee.end_reason` của bảng kê |

**`notices`** — luôn có (có thể rỗng, kể cả khi `idle` null), xếp theo thời gian. Mỗi phần tử
`{key, kind, at, episode_at}`. `episode_at` (0.41.0) là lần ngừng sạc mà mốc thuộc về:
`target_soc_reached` = lúc bắt đầu phiên; loại khác = lần `Charging` cuối trước lúc ngừng. `at` có thể dời
(xe báo đầy pin, đủ 10 phút `SuspendedEV`, phiên dừng) nhưng `episode_at` giữ nguyên; xe sạc lại thì có
`episode_at` mới.

| `kind` | `at` | Thêm | Câu gợi ý |
|---|---|---|---|
| `target_soc_reached` | mẫu SoC đầu tiên ≥ `full_soc` xe báo | | Pin đã đạt mức đặt trước |
| `vehicle_paused` | đầu đoạn `SuspendedEV` (SoC < 99 hoặc không rõ) | `idle_fee_applies` | Xe đã ngừng nhận điện. Nếu không sạc lại trong 10 phút, thời gian chiếm chỗ bắt đầu được tính |
| `charging_ended` | D | `idle_fee_applies` | MSG45: Đã ngừng sạc. Rút súng trong {n} phút để tránh phí |
| `idle_grace_ending` | `fee_starts_at` − 2 phút (bỏ nếu không muộn hơn D) | | MSG46: Còn 2 phút miễn phí |
| `idle_fee_started` | `fee_starts_at` | `rate_vnd_per_minute` | MSG47: Đang tính phí {rate} đ/phút |

Chỉ có mốc đã tới (`at ≤ server_time`) và không muộn hơn lúc dừng đếm (rút súng ở phút 5 thì không có
hai mốc phí). Xe sạc lại thì các mốc của lần ngừng cũ biến mất; ngừng lần nữa thì có khoá mới.

```json
"idle": {
  "state": "accruing", "server_time": "2026-12-10T02:50:00.000Z", "provisional": true,
  "suspended_at": "2026-12-10T02:20:00.000Z", "counts_from": "2026-12-10T02:30:00.000Z",
  "fee_starts_at": "2026-12-10T02:40:00.000Z", "minutes": 20, "amount_vnd": 10000,
  "rate_vnd_per_minute": 1000, "next_rate_at": "2026-12-10T03:30:00.000Z",
  "next_rate_vnd_per_minute": 2000, "cap_vnd": 1000000, "cap_at": "2026-12-10T07:58:00.000Z",
  "ended_at": null, "end_reason": null
},
"notices": [
  { "key": "vehicle_paused@2026-12-10T02:20:00.000Z", "kind": "vehicle_paused",
    "at": "2026-12-10T02:20:00.000Z", "episode_at": "2026-12-10T01:10:00.000Z",
    "idle_fee_applies": true },
  { "key": "charging_ended@2026-12-10T02:30:00.000Z", "kind": "charging_ended",
    "at": "2026-12-10T02:30:00.000Z", "episode_at": "2026-12-10T01:10:00.000Z",
    "idle_fee_applies": true },
  { "key": "idle_grace_ending@2026-12-10T02:38:00.000Z", "kind": "idle_grace_ending",
    "at": "2026-12-10T02:38:00.000Z", "episode_at": "2026-12-10T01:10:00.000Z" },
  { "key": "idle_fee_started@2026-12-10T02:40:00.000Z", "kind": "idle_fee_started",
    "at": "2026-12-10T02:40:00.000Z", "episode_at": "2026-12-10T01:10:00.000Z",
    "rate_vnd_per_minute": 1000 }
]
```

**Cho Sơn (T250 màn đếm ngược, T254 thông báo):**

- Đếm ngược: thời gian còn lại = `fee_starts_at − server_time` (hoặc `counts_from − server_time` ở
  `waiting`), trừ đi thời gian đã trôi trên máy kể từ lúc nhận phản hồi. Không dùng đồng hồ máy làm mốc. `{n}` của MSG45 =
  `fee_starts_at − counts_from` (phút).
- Chống báo trùng (0.41.0): bốn loại máy chủ cũng gửi push theo `(session_id, kind, episode_at)`, chung
  cho push, `notices` và thông báo cục bộ; `vehicle_paused` (có thể lặp trong cùng `episode_at`) theo
  `key`. Phản hồi cũ không có `episode_at` thì dùng `key`. Gọi lại nhiều lần ra cùng khoá.
- App mở muộn có thể nhận nhiều mốc cũ cùng lúc. Chỉ báo mốc mới nhất chưa báo; các mốc cũ hơn đánh
  dấu đã xử lý theo `key`, không hiện. Không hiện `idle_grace_ending` khi `server_time` đã qua
  `fee_starts_at`.
- Mốc `charging_ended` có thể trùng với thông báo "Phiên sạc đã kết thúc" đã có (#433). Mỗi phiên chỉ
  báo một trong hai.
- `idle_fee_applies = false` (phiên không có giá, trần 0, trụ AC không thu, lỗi trụ, mất kết nối…)
  thì **không** được nói sẽ tính phí; chỉ báo đã ngừng sạc. Trường này có thể đổi từ `true` sang
  `false` với cùng khoá (ví dụ sau đó phiên dừng vì lỗi trụ): luôn đọc bản mới nhất.
- Được đặt trước thông báo trên máy theo `fee_starts_at` (và `fee_starts_at − 2 phút`), nhưng phải huỷ
  khi `state` về `none`, `closed` hoặc `final`.
- Người dùng tắt thông báo hệ thống thì vẫn hiện banner trong app.
- App tắt hoặc chạy nền vẫn nhận bốn mốc qua push (T271-B), nếu máy đã đăng ký `/me/push-device`;
  `vehicle_paused` thì không. Phí vẫn tính theo quy tắc dù thông báo không tới.
- Heartbeat mặc định của trụ là 300 giây. Trụ không gửi MeterValues lúc xe tạm ngừng thì `waiting` có
  thể chuyển sang `grace` muộn tới khoảng 5 phút sau mốc 10 phút; `counts_from` vẫn là giờ đúng.
- `GET /sessions/{id}/statement` không đổi; số cuối cùng vẫn đọc ở `idle_fee` của bảng kê.

## 13. BE-34 — quản lý xe (cho Sơn, màn hình 13 Profile & Vehicles)

Bốn route, cùng đảm bảo chung như các route khác: `Authorization: Bearer`, id là **chuỗi**, lỗi
`{error, detail}`, body `application/json` ≤ 16 KiB (415 / 413), method sai → 405 + `Allow`, query
lạ → 400 `invalid_input`. Phần tử xe trả về **cùng hình dạng** phần tử `vehicles[]` của `/me`.

| Route | Body | Thành công | Lỗi |
|---|---|---|---|
| `GET /vehicle-models` | — | 200 `{items: [{vehicle_model_id, brand, model_name, connector_type, max_ac_kw, battery_capacity_kwh, rated_range_km, max_dc_kw, image_url, image_credit}]}` sắp theo hãng, tên mẫu | — |
| `POST /vehicles` | `{plate_number, vehicle_model_id, is_default?}` | 201 + xe vừa thêm | 400 `invalid_input`, `invalid_plate_number`, `unknown_vehicle_model`; 409 `plate_taken` |
| `PATCH /vehicles/{id}` | đúng `{"is_default": true}` | 200 + xe | 400 `invalid_input`; 404 `not_found` |
| `DELETE /vehicles/{id}` | — | 204 (không body) | 404 `not_found`; 409 `vehicle_in_use` |

```http
POST /api/driver/v1/vehicles
Authorization: Bearer <access_token>
Content-Type: application/json

{"plate_number": "51k-901.01", "vehicle_model_id": "4", "is_default": true}
→ 201 {"vehicle_id":"6","plate_number":"51K-901.01","is_default":true,"vehicle_model_id":"4",
       "brand":"VinFast","model_name":"VF 8 Plus","connector_type":"ccs2","max_ac_kw":null,
       "battery_capacity_kwh":87.7,"rated_range_km":457,"max_dc_kw":150,
       "image_url":"https://commons.wikimedia.org/wiki/Special:FilePath/VinFast_VF_8_DSC_8474.jpg?width=640",
       "image_credit":"Alexander Migl / Wikimedia Commons, CC BY-SA 4.0"}
```

**Ảnh mẫu xe (BE-38, OpenAPI 0.11.0).** `GET /vehicle-models`, mỗi phần tử `vehicles[]` của `GET /me` và kết quả `POST` / `PATCH /vehicles` có thêm `image_url` và `image_credit` (cả hai có thể `null`).

- `image_url` là ảnh ở máy chủ ngoài (Wikimedia Commons), **không** đi qua Driver API: app tải thẳng bằng `Image.network`, không gửi `Authorization`. URL trả 302 tới ảnh JPEG rộng khoảng 640–960 px; đổi `width=` trong URL để lấy cỡ khác.
- `null` hoặc tải lỗi (mất mạng, ảnh bị gỡ) → hiện ảnh mặc định của app, không để ô trống.
- `image_credit` khác `null` → hiện dòng này cạnh ảnh hoặc ở màn chi tiết xe. Ảnh dùng giấy phép CC BY-SA 4.0, điều kiện là ghi tên tác giả và giấy phép.
- 8 mẫu xe trong seed đều có ảnh. Mẫu xe thêm sau chưa có ảnh thì trả `null`.

- **Biển số.** NFKC, in hoa, bỏ mọi khoảng trắng; `-` và `.` giữ nguyên để hiển thị. Chỉ A–Z, 0–9,
  `-`/`.` nằm giữa (không đầu/cuối, không hai dấu liền nhau), dạng lưu ≤ 12 ký tự, phần chữ + số
  5–10 ký tự; sai → 400 `invalid_plate_number`. Không kiểm mẫu biển VN theo tỉnh (biển quân đội,
  ngoại giao khác mẫu). **So trùng bỏ dấu**: `51K-901.01`, `51k 901.01`, `51K90101` là một biển.
- **Biển đã có** trên một xe chưa gỡ của bất kỳ ai (kể cả chính mình) → 409 `plate_taken`, không
  nói xe của ai. App hiện "Biển số này đã được đăng ký"; nếu là người mua xe cũ thì người bán phải gỡ
  xe trước (hoặc liên hệ hỗ trợ).
- **Không có `Idempotency-Key`**: biển số là khoá tự nhiên. Mất phản hồi rồi gửi lại → 409
  `plate_taken`, không tạo xe thứ hai; app tải lại `/me` để thấy xe.
- **Xe mặc định.** Xe đầu tiên (tài xế chưa có xe mặc định) luôn thành mặc định, bất kể
  `is_default`. `is_default: true` ở POST, hoặc `PATCH {"is_default": true}`, chuyển cờ trong một
  transaction — luôn đúng một xe mặc định. Không có cách "bỏ mặc định" (PATCH `false` → 400).
- **Gỡ xe = xoá mềm** (migration 0018, `vehicles.removed_at`): lịch sử phiên và yêu cầu sạc giữ
  nguyên (BR-P17), xe biến khỏi `/me`, biển được giải phóng (đăng ký lại được). `vehicle_id` đã gỡ ở
  `/stations`, `/connectors/by-code`, `/places/*`, `/stations/{id}/route`, `PATCH`/`DELETE` → 404
  `not_found`; ở `POST /charges` → 400 `vehicle_not_owned_or_incompatible`.
- **409 `vehicle_in_use`**: xe có yêu cầu sạc chưa xong (chưa `rejected`/`settled`/`released` —
  gồm phiên đã dừng nhưng chưa quyết toán) hoặc phiên chưa kết thúc. App hiện "Xe đang sạc / đang
  quyết toán, thử lại sau".
- **Gỡ xe mặc định**: còn xe khác → xe còn lại **thêm sớm nhất** thành mặc định; gỡ xe cuối cùng →
  `vehicles[]` rỗng. App: sau 204 luôn tải lại `/me`; nếu đang dùng `vehicle_id` vừa gỡ cho tìm trạm
  thì chuyển sang xe mặc định mới, không còn xe thì đưa về màn hình thêm xe.
- Xe của tài xế khác, xe không tồn tại và xe đã gỡ đều 404 `not_found` như nhau.
- Chưa có: sửa biển / đổi mẫu xe (gỡ rồi thêm lại), khôi phục xe đã gỡ, giới hạn số xe mỗi tài xế.

## 14. Top-up (WF-02) — nạp Charging Credit qua VNPay (T32 Phần 5)

> **Dùng được cho app từ T32 Phần 8 (14/11).** IPN `/billing/vnpay/ipn` và trang return
> `/billing/vnpay/return` có từ Phần 6 (13/11); return chỉ báo "đang xác nhận", app poll
> `GET /billing/top-ups/{id}`. Top-up `pending` quá `expires_at` được hỏi VNPay (querydr) theo lịch
> T32 Phần 8c (#194, 19/11): `expires_at` + 2 / 15 / 30 / 45 / 60 phút, thêm +75 chỉ khi lần +60
> trả RC 94; hết lịch → `expired`. Trong lúc chờ, tạo top-up mới bị chặn
> `pending_top_up_confirming`. Hoá đơn điện tử có từ Phần 7 (17/11), hiện dùng stub
> (`StubEInvoiceProvider`); chưa có route xem hoá đơn cho app. Sandbox VNPay: querydr đã thử từ máy
> dev ở Việt Nam (16/11); staging VM không gọi ra được `sandbox.vnpayment.vn` (xem
> `infra/staging/README.md`, mục VNPay sandbox).

Route ở `driver/top-ups.http.ts`, luật ở `billing/top-up.service.ts`; ánh xạ lỗi ở `topUpErrorJson`.
Luật: WF-02 decisions D2, BR-P22 theo ADR-0013, BR-P35.

1. **Báo giá (BR-P35).** `GET /billing/top-ups/quote?amount_vnd=200000` →
   `{points_available, max_points, max_discount_vnd}`. App hiện "dùng tối đa N điểm, giảm X ₫".
   Dưới 500 điểm → `max_points = 0` (không phải lỗi). Chỉ để hiển thị, không giữ chỗ.
2. **Tạo.** Mỗi lần tài xế bấm "Nạp" sinh một UUID v4 (giữ nguyên khi gửi lại sau lỗi mạng):
   ```
   POST /billing/top-ups   Idempotency-Key: <uuid>   Content-Type: application/json
   {"amount_vnd":200000,"points_to_redeem":600}
   → 201 {top_up_id, status:"pending", amount_vnd, points_redeemed, points_discount_vnd,
          amount_paid_vnd, created_at, expires_at, payment_url}
   ```
   `points_to_redeem` bỏ trống / `null` / 0 = không dùng điểm. Gửi lại cùng key cùng body → **200**
   cùng top-up; cùng key khác body → 409 `idempotency_conflict`. Mở `payment_url` (trình duyệt /
   webview); URL hết hạn lúc `expires_at` (15 phút).
3. **Đang có top-up chưa xong** — rẽ nhánh theo `error`, **không** theo việc có `payment_url`:
   - `top_up_pending` → hỏi "Bạn còn giao dịch nạp chưa thanh toán, tiếp tục?" và mở lại
     `payment_url` trong body lỗi;
   - `pending_top_up_confirming` → báo "Giao dịch trước đang được xác nhận, thử lại sau ít phút"
     (thường ~2 phút sau `expires_at`; khi ngân hàng xác nhận chậm tối đa ~1 giờ, ~1 giờ 15 khi
     VNPay trả RC 94). Không có `payment_url`.
4. **Kết quả.** Return URL chỉ để hiển thị — **không** coi là đã nạp. Poll
   `GET /billing/top-ups/{top_up_id}` tới khi `status` rời `pending` (`credited` → đọc lại
   `GET /credit`; `failed` / `expired` → báo chưa nạp được). Tiền chỉ được cộng khi VNPay báo qua
   IPN có chữ ký hoặc querydr.
5. **422** là lỗi luật nghiệp vụ (BR-P22: 50.000–2.000.000 ₫ mỗi lần, số dư sau nạp ≤ 5.000.000 ₫
   tính đủ `amount_vnd`; BR-P35: ≥ 500 điểm, không quá điểm còn hiệu lực, không quá 50 % số tiền).
   CSMS không tự hạ số điểm: gọi lại `quote` rồi để tài xế chọn.
6. **Hoàn tiền (T32 Phần 10a).** `GET /billing/top-ups/{top_up_id}` có thêm `refund_status` khi
   Admin đã hoàn top-up (refund `kind = top_up`); **không có key = chưa có refund kind top_up**.
   Trường này **chỉ có ở GET {id}**, response `POST /billing/top-ups` (kể cả gửi lại cùng key) không
   có, nên đừng tìm ở đó. Trong schema `TopUp` của OpenAPI nó là trường tuỳ chọn, không nằm trong
   `required`, không nullable. Ý nghĩa:
   - `requested`: Admin đã quyết định hoàn, CSMS đang chờ gửi VNPay;
   - `done`: VNPay đã nhận yêu cầu hoàn (tiền về tài khoản tài xế sau, do VNPay / ngân hàng);
   - `failed`: gửi không được, đang chờ Admin xử lý.
   `status = refunded` mà `refund_status` khác `done` → hiện **"Đang hoàn tiền"**, không hiện "Đã
   hoàn tiền". Hoàn khoản trễ (`late_payment`) không làm đổi trường này.
7. **Xem hoá đơn điện tử (T32 Phần 14, UC-PAY-02).** `GET /billing/top-ups/{top_up_id}` có
   `invoice`: `null` khi chưa có hoá đơn, hoặc `{status, invoice_no, issued_at, file_available}`
   (`status`: `requested` / `issued` / `failed` / `needs_review`). Chỉ có ở GET {id}.
   - **Chỉ hiện nút "Xem hoá đơn" khi `invoice.status = issued` và `invoice.file_available = true`**
     (`false` khi CSMS chạy nhà cung cấp giả).
   - Bấm nút → `POST /billing/top-ups/{top_up_id}/invoice-link` (JWT, không body) →
     `{url, expires_at}` → mở `url` bằng **trình duyệt ngoài**, như `payment_url`. Không cần thư
     viện xem PDF: Chrome tự mở.
   - **Trang PDF mở chậm, ~20–25 s** (nhà cung cấp hoá đơn mất ~21 s mỗi lần tải, không cache;
     server chờ tối đa 45 s). App nên báo trước, vd. "Đang tải hoá đơn, có thể mất khoảng 20 giây".
   - Link sống **5 phút**, dùng lại được trong hạn. **Mỗi lần bấm gọi lại `invoice-link`, đừng lưu
     link.** Quá hạn thì trang báo "Link xem hoá đơn đã hết hạn…", tài xế quay lại app bấm lần nữa.
   - Lỗi của `invoice-link` (JSON): 404 `not_found` (không có hoá đơn); 409 `invoice_not_issued` +
     `status` (báo "Hoá đơn đang được phát hành, thử lại sau"); 404 `invoice_file_unavailable`.
     Route file trả lỗi dạng văn bản cho trình duyệt; 502 `provider_error` = nhà cung cấp hoá đơn
     lỗi, cho thử lại.

## 14a. T149 — điểm thưởng (cho Sơn, màn hình Loyalty, UC-PAY-04)

Route ở `driver/loyalty.http.ts`, số tính ở `LoyaltyService.summary` (billing). OpenAPI 0.16.0.

1. **`GET /loyalty`** →
   `{status, points_available, points_expiring_soon, expiring_within_days, expiring_soon, points_earned_total, points_redeemed_total, as_of}`.
   - `points_available`: điểm còn dùng được lúc `as_of`, **cùng số** với `points_available` của
     `GET /billing/top-ups/quote` (cả hai phát lại lô earn tại `now()` của CSMS, WF-02 D11).
   - "Sắp hết hạn": hiện `points_expiring_soon` (tổng) và, nếu cần chi tiết, từng lô trong
     `expiring_soon` = `[{expires_at, points}]`, sắp hạn tăng dần; `expiring_within_days` = 30 (SRS
     màn hình 15). Mỗi lần earn là một lô hạn 12 tháng (BR-P36).
   - `points_earned_total` = tổng đã tích; `points_redeemed_total` = số ròng đã dùng (đã trừ phần
     trả lại khi top-up bị hoàn).
   - Chưa có tài khoản điểm → 200, `status: "none"`, mọi số 0, `expiring_soon: []`.
2. **`GET /loyalty/transactions?page=&page_size=`** → `{items, total, page, page_size}`, mới nhất
   trước; phân trang giống `/credit/transactions`. Mỗi dòng: `transaction_id`, `entry_no`,
   `transaction_type` (`earn` / `redeem` / `restore` / `expire` / `adjust`), `points` (dương cộng,
   âm trừ), `expires_at` (null được), `session_id`, `top_up_id` (id chuỗi, null được), `created_at`.
   Dòng `adjust` luôn `points = 0` (top-up định dùng điểm nhưng lúc cộng tiền điểm đã hết hạn / bị
   dùng) — app có thể ẩn.
3. **Giới hạn hiện tại:** job hết hạn hằng ngày (WF-02 Phần 13) chưa có. Lô quá hạn đã **không**
   còn trong `points_available`, nhưng lịch sử **chưa có dòng `expire`** cho lô đó tới khi job chạy.
   Đừng cộng / trừ lịch sử để suy ra số dư; luôn dùng `points_available`.
4. Không query lạ (400 `invalid_input`); 401 / 403 / 405 như `/credit`; 500 `internal_error` khi
   sổ điểm hỏng; 503 `loyalty_unavailable` khi server không kèm billing.

## 15. FE-17 — tài xế báo lỗi súng (UC-CHG-05, BR-P42)

`POST /api/driver/v1/connectors/{connector_id}/fault-reports`, body `{"description": "…"}` (chỉ mô tả, 5–500 ký tự sau khi bỏ khoảng trắng hai đầu; không có loại lỗi — khớp ERD Report 4). Không cần `Idempotency-Key`: CSMS tự từ chối báo cáo trùng.

| Trả về | Khi nào |
|---|---|
| **201** `{report_id, report_no, connector_id, reported_at, fault_event_id, reported_issue}` | Đã ghi. `fault_event_id` null = chưa đủ điều kiện, báo cáo chờ gộp (AD-7). `reported_issue: true` = súng đã mang nhãn và bị ẩn khỏi tìm kiếm. App hiện MSG11 "Thanks — the operator has been notified". |
| 400 `invalid_description` / `invalid_input` | Mô tả ngắn / dài / có ký tự điều khiển; JSON hỏng hoặc có trường lạ; id súng sai dạng |
| 401 / 403 | Như mọi route tài xế (§6) |
| 404 `not_found` | Súng không có, hoặc trụ không `in_service`, hoặc operator không `active` |
| 409 `duplicate_report` | Cùng tài xế, cùng súng trong 60 s (bấm hai lần); không ghi gì |
| 415 / 413 / 405 | Không phải `application/json`; quá 16 KiB; method khác POST |

Luật (WF-04-PLAN Q75–Q81, 11/11/2026):

- Súng (hoặc cả trụ) đang có sự cố mở → báo cáo gắn vào sự cố đó.
- **2 tài xế khác nhau trong 2 giờ**, hoặc **1 tài xế khi súng `Faulted` / `Unavailable` hoặc trụ Offline** → CSMS tạo sự cố `driver_report`, báo Operator, **ẩn súng** khỏi `/stations` (cả `sort=smart`) và gắn mọi báo cáo chờ trong 2 giờ.
- Cùng một tài xế báo nhiều lần chỉ tính một. Ở đường một tài xế, trong 2 giờ một tài xế chỉ tự mở được **một** sự cố trên một trụ; báo cáo ở súng khác vẫn `201`, `reported_issue: false`, chờ tài xế thứ hai (T131).
- Nhãn hiện ở `GET /connectors/by-code/{code}/{no}` (`reported_issue`). Nhãn xoá khi Operator đóng sự cố, hoặc **một phiên trên súng hoàn tất bình thường** (bắt đầu sau khi có sự cố theo giờ trụ đã đối soát, > 0 Wh, không dừng vì EmergencyStop / PowerLoss / Other). Súng đổi trạng thái (kể cả `Available`) **không** xoá nhãn (BR-P42, D-G 14/11); báo cáo gắn vào một sự cố của trụ (Faulted / Offline) cũng giữ nhãn khi sự cố đó tự đóng — chuyển sang một sự cố `driver_report` (T141, D-X 17/11) — ADR-0019.

## 16. T96 — xếp hạng gợi ý theo đường bộ Vietmap

## Arrival SoC and optional target SoC — accepted 30/11/2026

Supersedes the suggestion target80/brief-road/range-reserve policy only; active-session time-left bulk80 remains unchanged (ADR-0023).
`sort=smart` accepts optional finite `soc_percent` 0..100 inclusive. Optional finite `target_soc_percent` has no default, requires current SoC and must satisfy current SoC < target <= 100; absent current SoC ignores the target for old APK compatibility; with current SoC, target <= current is invalid_search. Current SoC 80..100 without target remains valid. The erroneous uncommitted desired_energy_kwh input is retired and rejected. SoC alone ranks drive + arrival wait; an explicit target adds supported charging duration. Neither input means road_nearest. Target 80 is only an explicit user choice.

Filter ownership, connector type, operational/fresh state, faults and lifecycle first. For both suggestion modes select at most six coordinate-bearing candidates by straight-line distance/numeric ID before routing and pagination; retain explicit radius only, no SoC-derived radius or implicit expansion. Existing DB release, bounded concurrency/cache/quota/deadline/cancellation guards remain. Each successful real Vietmap route independently calculates arrival, wait and charging. Missing routes are excluded, never replaced with aerial distance or zero wait. route_coverage reports candidates/succeeded/unavailable/partial before reach filtering and pagination. Any valid route sets ranking_source=vietmap_route; all routes unavailable returns items=[] and provider_unavailable. Valid routes that are all unreachable return an empty list without a provider error. `total` counts the bounded post-feasibility candidates.

Catalog capacity is nominal, not verified usable. Low-confidence baseline: consumption = catalog capacity / (rated range × range_factor); default range_factor=.75 once. Road energy = actual road km × baseline consumption; arrival SoC = current SoC − road energy / nominal capacity ×100. Missing/invalid capacity, range or route means unknown, never a default battery/zero consumption. Provenance is catalog_nominal_proxy/catalog_capacity_range_conservative, quality=uncalibrated. No measured/manufacturer accuracy claim. No separate road_factor, reserve_km, traffic or accessory energy multiplier is applied. Legacy config keys remain accepted for compatibility but do not drive forecasts. Configurable SMART_SEARCH_ARRIVAL_OK_SOC=10 and SMART_SEARCH_ARRIVAL_TIGHT_SOC=5 define >=10 ok, >=5 tight, >0 risky, <=0 unreachable; classify unrounded. These are uncalibrated policy thresholds, not an optimal Vietnam policy. Unreachable is excluded. Order reach first, then known total before incomplete duration, total, congestion only with batch-wide coverage, distance, numeric ID. Unknown is its own class, never zero.

For each actual Vietmap route, battery need = nominal capacity * (target - arrival SoC) / 100; metered need = battery need / configured charge_efficiency (.85 policy assumption). est_energy_kwh is this computed metered need, never the target input. Duration = metered need / min(known vehicle max DC kW, connector kW or pillar fallback) * 60. Upper cost uses computed metered need and the canonical tariff maximum. Missing arrival/capacity means null energy/cost/duration; missing power means null duration. Target >80 is accepted, with null duration/total and taper_model_unavailable; no invented full curve. No target means null energy/cost/charge duration, with drive+wait ranking. Rank/classify unrounded. Voltage compatibility remains unknown.

Mobile shows a collapsed optional Muốn sạc tới (%) / Target battery (%) field, initially blank. Current SoC is optional 0..100. Target requires current SoC, must exceed it and be <=100; validation explains this. Display the requested target even when energy is unknown. Editing either field invalidates results; auth/vehicle/origin/request guards remain. Target is forecast intent only: no provider/router/lookup/charging-form prefill, stop mode or automatic limit. All four charging modes remain independently selected and validated.

Existing provider ranking budgets: 24/30 per driver, 108/120 global per minute; concurrency admission 3/4, two route workers, four-second batch deadline, two-minute cache. Cache/coalesced hits do not spend calls. Selected routes retain reserved budget. No new provider call or database mutation in local tests.

### Không nhập SoC — selection_mode=road_nearest (29/11/2026)

Vẫn `sort=smart`, bỏ soc_percent; chỉ để trống được Flutter gửi như vậy; 80..100 vẫn gửi SoC. Response mới tách
selection_mode=smart/road_nearest khỏi ranking_source. No-SoC không còn dùng brief list như nearest.

Candidate policy `nearest_six_by_straight_line`: giữ ownership/compatibility/text/status/fault/lifecycle
filters và radius_km nếu nhập; lấy tối đa 6 trạm có tọa độ + ít nhất một súng online fresh available/in_use/
freeing_soon, theo Haversine rồi numeric site ID, trước pagination. Không có SoC/radius thì không có bán kính
suy diễn: shortlist có thể lấy từ toàn bộ DB matching. Đây không phải bảo đảm 3 trạm gần nhất toàn mạng.

Các tuyến thành công dùng cùng guard/cache/quota hiện có; route thiếu bị loại riêng, coverage báo phần thiếu. Sort actual distance_m, duration_s, numeric ID;
page mặc định 3 cho no-SoC sort=smart, Flutter gửi page_size=3. total là số routed candidates≤6, không
phải tổng match DB; page 2 dùng cùng nhóm/cache. Chỉ road_estimate là mét/giây đường bộ. estimate=null,
smart_unavailable_reason=no_soc chỉ giải thích không có charging model; reach/total/wait/charge/cost vẫn null.

Success: selection_mode=road_nearest,candidate_policy=nearest_six_by_straight_line,ranking_source=vietmap_route.
Missing origin/consent/eligible candidates: nearest_unavailable_reason=no_location/location_consent_required/
no_candidates. Chỉ khi mọi tuyến đều thiếu/lỗi/deadline/quota mới trả provider_unavailable.
Các trường hợp không thành công trả ranking_source=unavailable,items=[],total=0, không road_nearest giả.
Caller cancel vẫn bỏ late response, không hủy shared cache work của caller khác. SoC smart theo ADR-0025, không dùng brief làm đường bộ. `sort=name/distance` giữ hành vi cũ, không tự gọi provider.

Flutter chỉ dùng “Gần theo đường đi” khi mode+source xác nhận; “Cách chọn trạm” thu gọn giải thích nhóm
ứng viên. Old server thiếu selection_mode là compatible list/thứ tự đường bộ chưa xác nhận; không gọi
Haversine là road distance. Explicit disclosure/submit vẫn cần cho blank battery. [Task](../tasks/mb-road-nearest.md).

### Chỉ đường và giao thông theo đoạn

- `GET /stations/{site_id}/route` có thể trả thêm `instructions`, `traffic_segments` và
  `congested_distance_m`. Hai mốc `start_index/end_index` tính từ 0, gồm cả hai đầu theo
  `geometry.coordinates`. Bước rẽ có thể nằm tại một điểm. `sign` giữ dấu gốc, `duration_s`
  làm tròn lên từ mili giây. `text` dùng tên đường khi thiếu nội dung và có thể rỗng.
- Đoạn giao thông có ít nhất một cạnh, được sắp theo tuyến và có thể chung điểm đầu/cuối.
  Mức là `low`, `moderate`, `heavy`, `severe` hoặc `unknown`. Khoảng trống hoặc
  `unknown` nghĩa là chưa có thông tin. Geometry, khoảng cách và ETA vẫn trả khi thiếu các trường
  bổ sung. `traffic_quality: unknown` là giá trị tương thích client cũ.
- Cả truy vấn chi tiết và truy vấn gợi ý xin `annotations=congestion,congestion_distance`.
  Route và `road_estimate` chỉ trả `congested_distance_m` khi các đoạn có mức đã biết phủ toàn bộ
  geometry và từng đoạn `heavy/severe` có số mét với cặp chỉ số trùng khớp. Giá trị 0 xác nhận
  không có mét ùn tắc nặng trong dữ liệu đầy đủ. Dữ liệu khuyết không dùng để phân hạng. Số mét
  chỉ phá hòa khi cùng reach và cùng tổng phút, không thêm thời gian phạt.

Đối chiếu [Route v4](https://maps.vietmap.vn/docs/vi/map-api/route-version/route-v4/),
[Routing Agent Doc](https://maps.vietmap.vn/docs/assets/agents/routing.txt) và
[bản Playground công khai](https://tools.vietmap.vn/playground/assets/index-DQkfeQKM.js).
Playground dùng `paths[0].annotations` và các hàng `{ first, last, value }`. Mẫu công khai ghi
nhận mảng số mét có cả mức nhẹ. CSMS ghép theo cặp chỉ số và chỉ cộng heavy/severe.

## 17. Bốn chế độ sạc — hợp đồng backend WP3

Khi quyết toán phiên có yêu cầu sạc đã xác nhận, `energy_wh` ghi đủ điện năng thực giao.
`amount_vnd` là số thực trừ, tối đa bằng khoản giữ của phiên và số dư khả dụng sau khi bảo vệ
các khoản giữ khác. Điểm thưởng tính trên số thực trừ. Nếu trụ tiếp tục cấp điện trong lúc
mất mạng, nhà vận hành chịu phần vượt. Có thể đối chiếu bằng tổng `exact_amount_milli_vnd`
của các khung giá, chia 1.000 và làm tròn một lần, rồi trừ số tiền trên bảng kê.


`POST /charges` nhận đúng một shape dưới đây cùng `connector_id`, `vehicle_id` là chuỗi ID thật.
Không nhận trường hạn mức của mode khác, trường lạ, số lẻ, chuỗi số, zero hoặc giá trị vượt
9.007.199.254.740.991; thiếu mode là `invalid_input`, mode lạ là `unsupported_mode` (400).

| mode | Trường riêng | Điều kiện dừng tự động |
|---|---|---|
| `full` | không có | BMS/trụ gửi StopTransaction; vẫn cho manual stop và cutoff credit chung. SoC 100% từ app/telemetry không tự dừng |
| `timed` | `duration_minutes`: phút nguyên dương | Thời gian CSMS từ `received_started_at` đạt số phút, gồm pause; recovery sweep mỗi 10 giây, sống qua restart, không cần MeterValues hay điện thoại mở |
| `energy_kwh` | `energy_limit_wh`: Wh nguyên dương | Wh quan sát hợp lệ đạt hạn mức; giữ chính xác phần Wh lẻ khi so sánh |
| `amount_vnd` | `amount_limit_vnd`: VND nguyên dương | Ước tính tích lũy theo chính sách T134 đạt mục tiêu: nội suy mẫu ở biên tariff; fallback toàn phiên dùng tariff lúc CSMS nhận start |

Energy/money chỉ gửi lệnh dừng sau khi mẫu hợp lệ quan sát được đạt ngưỡng; điện năng và tiền
thực tế có thể vượt mục tiêu trong khoảng lấy mẫu, truyền lệnh và trụ thực sự dừng. Đây không
phải hard cap hoặc predictive stop. Timed có độ trễ sweep danh nghĩa tới 10 giây, cộng thời gian
xử lý/lệnh; lúc offline hoặc quá tải có thể lâu hơn. Chỉ StopTransaction thật chứng minh đã dừng.

```json
{"connector_id":"12","vehicle_id":"3","mode":"full"}
{"connector_id":"12","vehicle_id":"3","mode":"timed","duration_minutes":30}
{"connector_id":"12","vehicle_id":"3","mode":"energy_kwh","energy_limit_wh":20000}
{"connector_id":"12","vehicle_id":"3","mode":"amount_vnd","amount_limit_vnd":100000}
```

Snapshot thêm `mode`, `max_duration_minutes`, `max_amount_vnd`; vẫn giữ `max_energy_wh` và mọi
trường cũ. Cap không áp dụng tự động: trả 202 `requiresconfirmation`, command/session null,
chỉ cap đúng mode có giá trị; tài xế đồng ý rồi gửi key mới. Full giữ toàn bộ credit khả dụng;
timed giữ `ceil(min(kW connector, kW xe) × phút × giá cao nhất / 60)` VND, yêu cầu công suất
connector có giá trị (xe chưa có max thì connector vẫn là cận vật lý an toàn). Energy giữ
ceil(Wh × giá cao nhất / 1000), amount giữ số VND chọn. Mọi mode phải đạt minimum credit,
không gửi lệnh nếu không đạt. Cùng key/body không tạo phiên/lệnh nữa; đổi mode hay hạn mức với
key cũ là 409. Hash energy cũ giữ nguyên.

Progress thêm `billing_mode`, `limit_value` gốc (null/phút/Wh/VND theo mode), `elapsed_seconds`
(giây nguyên, dừng tại CSMS receipt của StopTransaction). `consumed_wh` vẫn Wh nguyên, làm tròn
xuống chỉ để hiển thị. Thiếu/xung đột/stale/replayed telemetry trả null/unknown, không coi là zero.
`metered_cost_vnd_estimate` là ước tính được dùng cho money cutoff. `metered_cost_quality` là
`exact` (đủ mẫu hoặc giá áp dụng là một tariff), `interpolated` (nội suy tại biên giá), hoặc
`unknown` (estimate null). `metered_cost_clock` là `cp`, `cp_offset`, `csms` hoặc null. Đồng hồ và
mẫu đo được đọc từ StartTransaction/MeterValues thật; không tạo StopTransaction giả để tính tiền.
Theo T134, mẫu thưa qua ranh giới được nội suy bằng cùng `meterAt` và làm tròn Wh tại biên như
quyết toán; clock offset đo được từ các cụm live được cộng vào trục giờ. Khi resolver không tin
đồng hồ, **toàn phiên dùng đúng tariff lúc CSMS nhận start**, không chia theo từng giờ nhận mẫu.
`metered_cost_vnd_min` / `max` vẫn cho biết cận từ số đo; ví dụ 2 kWh qua hai tariff 1.000/5.000
với thời gian bằng nhau: min=2.000, max=10.000, estimate=6.000, quality=`interpolated`. Money limit
6.000 dừng theo estimate đã duyệt, không đợi cận min đạt 6.000. Những trường này không ghi ledger.
Mất socket trong offline grace giữ `consumed_wh` quan sát cuối và quality `observed`; `is_online`
cảnh báo mất liên lạc. Số cũ này không được dùng để tự cắt: cutoff luôn kiểm fresh/current epoch.
Raw replay flag không đủ để loại một cụm live có clock offset được T134 xác minh; replay thật,
epoch lạ, sample xung đột hoặc thiếu bằng chứng vẫn không cho phép tự cắt theo meter.

`estimated_cost_vnd` cũ vẫn là **ước tính tối đa theo giá cao nhất**, không phải actual cost.
Tính từ milliWh chính xác rồi ceil một lần ra VND, trước khi floor Wh cho hiển thị:
99.999 Wh ở 5.000 VND/kWh trả maximum 500 VND, dù `consumed_wh` hiển thị 99.
Cutoff credit chung dùng số đo chính xác × giá cao nhất (BR-P19); nếu credit khả dụng đã bằng
hoặc dưới reserve, số dư tự nó đủ chứng minh cần dừng dù chỉ có SoC/chưa có mẫu energy. Không
bịa số Wh. Chỉ gửi lệnh tới trụ online, fresh, đúng registry epoch. Khi trụ offline/stale,
chỉ phiên `timed` đã đến hạn được thử lại qua DB sweep khi kết nối hợp lệ trở lại. Các mode
còn lại đánh giá lại cutoff khi nhận MeterValues mới hợp lệ; bằng chứng từ số dư không phụ
thuộc mẫu energy. RemoteStop Accepted chỉ là ACK, không đánh dấu đã dừng và không quyết toán.
StopTransaction thật quyết toán một lần theo BR-P20/45; giữ nguyên chính sách T134 đã merge,
shortfall và billing review.

Migration `0026_driver_charge_modes.sql` áp sau `0025_e-invoice-vat-rate.sql`; không sửa 0025.
Trong `driver_charge_intents`, `mode` dùng enum `billing_mode` có sẵn, NOT NULL DEFAULT
`energy_kwh`; thêm bốn bigint nullable `duration_minutes`, `amount_limit_vnd`,
`max_duration_minutes`, `max_amount_vnd`; `energy_limit_wh` thành nullable. CHECK buộc đúng
một hạn mức nguyên dương theo mode (full không có) và cap không âm chỉ ở mode tương ứng.
Hàng energy cũ giữ nguyên Wh, request hash và idempotency key; `sessions.billing_mode` và
`sessions.limit_value` dùng cột có sẵn, không thêm schema phiên hoặc đổi đơn vị dữ liệu cũ.

### Nghiên cứu nguồn và lựa chọn

Các nguồn chính thức và commit đã khảo sát được ghim dưới đây. Áp dụng khái niệm vào mã riêng,
không sao chép source hoặc thêm dependency. Ma trận edge case và kết quả kiểm chứng:
[docs/testing/T96-FOUR-CHARGE-MODES.md](../testing/T96-FOUR-CHARGE-MODES.md).

| Nguồn, giấy phép | Fit/kiến trúc | Điều áp dụng, tradeoff |
|---|---|---|
| [evcc core/loadpoint.go](https://github.com/evcc-io/evcc/blob/1d62b732f81caa53ae827b38bed0e5380776a1a7/core/loadpoint.go), [session tests](https://github.com/evcc-io/evcc/blob/1d62b732f81caa53ae827b38bed0e5380776a1a7/core/loadpoint_session_test.go), MIT | Energy limit trong control loop và metric reset theo phiên; vòng đời phiên phù hợp hơn phụ thuộc UI | Sweep CSMS + baseline theo transaction; thêm durability Postgres và locking vì nhiều CSMS worker. Không kéo Go runtime/dependency vào NestJS |
| [SAP OCPP16IncomingRequestService.ts](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/1d0f190e4ea659a68efb83c86ecbdf12b25cda4b/src/charging-station/ocpp/1.6/OCPP16IncomingRequestService.ts), [RemoteStopUnlock tests](https://github.com/SAP/e-mobility-charging-stations-simulator/blob/1d0f190e4ea659a68efb83c86ecbdf12b25cda4b/tests/charging-station/ocpp/1.6/OCPP16IncomingRequestService-RemoteStopUnlock.test.ts), Apache-2.0 | Simulator xử lý RemoteStop; phân biệt ACK với StopTransaction là điều kiện cần cho billing | Giữ stop intent/attempt và chờ effect thật, test qua ocpp-rpc. Không nhận ACK làm bằng chứng debit; không kéo simulator/dependency mới |

Security giữ owner/vehicle/connector validation, khóa phiên, epoch fencing, reserved auto-key và
idempotency hiện có. Dữ liệu meter/clock không chắc chắn không được coi là tiền đã trả; cận trên
chỉ bảo vệ credit. Hai dự án có scope/stack khác nên implementation giữ kiến trúc hiện tại,
không port source; attribution bằng URL/commit/license trên, không phát sinh mã sao chép cần header.

## 18. BE-50 — giá trước khi sạc (cho Sơn, Screen 5 và Screen 8)

OpenAPI 0.18.0. Mỗi item của `GET /stations` và response `GET /connectors/by-code/{code}/{no}` có thêm
trường `tariff` (schema `DriverTariffPreview`): biểu giá **hôm nay** của trạm. CSMS ưu tiên giá riêng đang hiệu lực và dùng giá chung của operator khi trạm chưa có giá riêng. Không có
route mới; client cũ bỏ qua trường lạ nên không vỡ.

```json
"tariff": {
  "currency": "VND", "unit": "kWh", "timezone": "Asia/Ho_Chi_Minh",
  "effective_date": "2026-11-28",
  "current": { "band": "normal", "time_start": "11:30", "time_end": "17:00", "price_per_kwh_vnd": 3800 },
  "max_price_per_kwh_vnd": 5500,
  "periods": [
    { "band": "off_peak", "time_start": "00:00", "time_end": "04:00", "price_per_kwh_vnd": 2800 },
    { "band": "normal", "time_start": "04:00", "time_end": "09:30", "price_per_kwh_vnd": 3800 }
  ]
}
```

- `periods` là danh sách khoảng giờ `[time_start, time_end)` theo giờ VN, phủ 00:00–24:00. Một band có
  thể lặp lại (seed: `normal` ×3, `peak` ×2), nên app **không** gộp thành map band → giá khi hiển thị
  lịch; gộp chỉ để in "Cao điểm 5.500 đ/kWh: 09:30–11:30, 17:00–20:00".
- `current` là khung lúc CSMS trả lời. App không tự tính lại khung theo giờ điện thoại; khi qua
  `current.time_end` thì gọi lại API (hoặc làm mới khi mở lại màn).
- `max_price_per_kwh_vnd` dùng **cùng điều kiện SQL** với `POST /charges` khi giữ tạm credit
  (BR-P18/P19), nên con số hiển thị luôn bằng con số giữ tiền. Câu gợi ý trên sheet Start: "Giữ tạm theo
  giá cao nhất hôm nay X đ/kWh; tiền thực tế tính theo khung giờ lúc sạc, xem ở bảng kê."
- `tariff: null` = operator chưa có biểu giá → `POST /charges` sẽ trả `tariff_unavailable`; app tắt nút
  Start sớm và hiện câu chữ đã có cho mã đó.
- Chỉ để hiển thị. Tiền thật do quyết toán tính theo khung giờ lúc sạc (đồng hồ trụ, dung sai 300 s,
  `reconciliation/tariff-clock.ts`); ưu đãi gói và khuyến mãi trừ lúc quyết toán (T259) nên không hiện ở đây. Giá hiện
  trên màn hình trụ (HMI) không có giá trị: OCPP 1.6 không gửi giá xuống trụ, CSMS là nguồn sự thật.
- VAT: câu chữ "đã gồm VAT" chờ WP5 (Khang) chốt; trước đó app ghi "Giá do đơn vị vận hành niêm yết".

## 18a. QA-17 — model trụ và xe nào phù hợp (cho Sơn, Screen 5 và Screen 8)

OpenAPI 0.21.0. Mỗi súng trong `GET /stations`, và response `GET /connectors/by-code/{code}/{no}`, có
thêm hai trường. Không có route mới. Client cũ gặp trường lạ thì bỏ qua, nên không vỡ.

```json
"charger_model": {
  "code": "RHDC120K-YJ-EU", "vendor": "Ruihua", "series": "YJ-EU",
  "min_voltage_v": 200, "max_voltage_v": 1000, "max_current_a": 200
},
"vehicle_fit": { "compatible": true, "effective_kw": 50, "limited_by": "vehicle" }
```

- **`charger_model`** lấy từ danh mục model trụ: bảng `charge_point_models`, migration 0034, dựng theo
  tài liệu nhà sản xuất.
  - Có hai dòng máy:
    - D1: 150–1000 V;
    - YJ-EU: 200–1000 V.

    Cả hai đều có 2 súng CCS2.
  - Trường này là `null` khi trụ khai model tự do (các trụ mẫu cũ `DC-120`, `AC-22`). Khi đó app chỉ
    hiện công suất như trước.
- **`vehicle_fit`** cho biết súng này hợp với xe đang chọn (`vehicle_id`) đến đâu.
  - `/stations` và `/connectors/by-code` vốn chỉ trả súng cùng đầu nối với xe, nên ở hai route này
    `compatible` luôn là `true`.
  - `effective_kw` = min(công suất súng, `max_dc_kw` của xe).
  - Câu gợi ý trên app theo `limited_by`:

    | `limited_by` | Câu gợi ý | Ví dụ |
    |---|---|---|
    | `vehicle` | "Xe của bạn sạc tối đa X kW ở súng này" | VF e34 50 kW ở trụ 120 kW |
    | `charger` | "Súng tối đa X kW" | |
    | `null` | Chỉ hiện X kW | |

  - App **không** tự tính lại con số này.
- **Điện áp và dòng chỉ để hiển thị.** Danh mục xe chưa có điện áp pin, nên CSMS chưa kết luận theo điện
  áp.
- **Tính năng chạy khi nào.** Trụ phải được admin đăng ký theo model ở màn 29 (`model_code`) thì mới
  có `charger_model`. Simulator vẽ đúng hình D1 hoặc YJ-EU theo `series`.

## 18b. QA-18 — thông số pin xe trong phiên (cho Sơn, Screen 9 — đang sạc)

Thay đổi:

- OpenAPI 0.22.0, ADR-0022.
- `GET` tiến trình phiên (`getSessionProgress`) có thêm hai trường `ev_info` và `ev_fit`.
- Không có route mới. Client cũ gặp trường lạ thì bỏ qua.

```json
"ev_info": {
  "max_voltage_v": 450, "max_current_a": 300, "max_power_kw": 150, "battery_capacity_kwh": 75,
  "energy_needed_kwh": 52.5, "soc_at_report": 30, "soc_now": 42, "full_soc": 100, "bulk_soc": 80,
  "reported_at": "2026-11-29T08:00:01Z"
},
"ev_fit": {
  "voltage_ok": true, "effective_kw": 90, "limited_by": "charger",
  "est_minutes_to_bulk": 19, "est_minutes_to_full": 29
}
```

**Nguồn dữ liệu.**

- Trụ DC biết các thông số này nhờ xe báo khi cắm súng, qua chuẩn CCS2 (DIN 70121 / ISO 15118-2).
- OCPP 1.6J chỉ có measurand SoC, nên trụ gửi phần còn lại bằng `DataTransfer` riêng của PowerMe
  (`vn.powerme.evinfo`, ADR-0022).
- Hiện chỉ **simulator** gửi bản tin này. Trụ thật và trụ AC thì `ev_info` / `ev_fit` = `null`, app hiện
  như trước.

**Câu gợi ý trên app.**

| Trường hợp | App hiển thị |
|---|---|
| `effective_kw` có giá trị | "Xe đang nhận tối đa ~X kW" |
| `limited_by = charger` | Thêm "(giới hạn bởi trụ)" |
| `limited_by = vehicle` | Thêm "(giới hạn bởi xe)" |
| `est_minutes_to_bulk` | "Khoảng Y phút nữa tới {bulk_soc} %" |
| `est_minutes_to_bulk = 0` | "Đã qua {bulk_soc} %" |
| `voltage_ok = false` | "Xe không tương thích điện áp với trụ này" (hiếm) |

**Hai con số đều là cận trên / lạc quan.**

- Dùng điện áp **tối đa** của xe.
- Không tính việc công suất giảm dần khi pin gần đầy.
- Không tính hai súng dùng chung công suất trụ.

Vì vậy app luôn ghi "khoảng". Thời gian còn lại có cấu trúc (`time_left`) dùng service §3; ev_fit vẫn là thông tin khả năng riêng.

**`soc_now`** là SoC mới nhất từ `MeterValues`, cập nhật theo nhịp mẫu. `soc_at_report` là SoC lúc trụ báo
(đầu phiên).

**Riêng tư.** Bản tin không có VIN hay EVCCID. CSMS không lưu định danh xe từ trụ.

## 18c. QA-24 — thông số mẫu xe có nguồn và mức tin cậy (cho Sơn, màn thêm xe và màn gợi ý trạm)

**Thay đổi** (OpenAPI 0.26.0, migration 0037). Không có route mới cho tài xế; client cũ gặp trường lạ thì bỏ qua.

- `GET /vehicle-models`:
  - chỉ trả mẫu **còn hiệu lực** (Admin ẩn được mẫu cũ);
  - mỗi mẫu có thêm `spec_source`, `spec_source_url`, `spec_confidence`;
  - tài xế **chọn thẳng một mẫu** trong danh sách (Sơn chốt 30/11), không có cấp hãng → mẫu → phiên bản.
- Xe của tài xế (`/me`, `POST /vehicles`, `PATCH /vehicles/{id}`) có thêm `spec_source` và `spec_confidence`.
- Gợi ý / tìm trạm: kết quả có thêm `vehicle_spec_confidence`. Mọi ước tính của trang (tầm đi, thời gian
  sạc, chi phí tối đa) đều dựa trên thông số của mẫu xe đang chọn.
- `POST /vehicles` với mẫu đã bị ẩn → 400 `unknown_vehicle_model`, như mẫu không tồn tại. Xe đã thêm
  từ trước vẫn giữ nguyên.

```json
"spec_source": "manufacturer",
"spec_source_url": "https://vinfastauto.com/vn_vi/vf-8",
"spec_confidence": { "level": "high", "reasons": [] }
```

**Mức tin cậy.** CSMS tính bằng hàm `vehicle_spec_confidence`, app không tự tính:

1. Điểm gốc theo nguồn: hãng công bố 2, bên thứ ba 1, ước lượng hoặc chưa xác minh 0.
2. Trừ 1 điểm cho mỗi thông số lõi bị thiếu: pin, tầm đi, công suất DC (xe AC `type2` không cần công suất DC).
3. Quy ra mức: ≥ 2 là `high`, 1 là `medium`, ≤ 0 là `low`.

**Câu gợi ý trên app.**

| `level` | App hiển thị (cạnh ước tính) |
|---|---|
| `high` | "Tin cậy cao" |
| `medium` | "Tin cậy trung bình" |
| `low` | "Tham khảo" (thông số chưa được xác minh) |

Muốn giải thích thêm thì dịch `reasons`:

| Mã | Câu |
|---|---|
| `source_third_party` | nguồn bên thứ ba |
| `source_estimate` | chỉ là ước lượng |
| `source_unverified` | chưa xác minh nguồn |
| `missing_battery` | thiếu dung lượng pin |
| `missing_range` | thiếu tầm đi |
| `missing_dc_power` | thiếu công suất DC |

Nếu có `spec_source_url`, màn chọn xe có thể hiện link "Nguồn".

**Dữ liệu sau deploy.** Mọi mẫu có sẵn đều ở `unverified` (mức thấp) cho tới khi Admin điền nguồn ở màn
"Mẫu xe" trên dashboard. Migration không tự gán nguồn cho dữ liệu seed.

**T220 — Hiệu lực và tương thích.** Tìm trạm, tra theo mã súng và tìm tuyến dùng mapping dòng xe–đầu nối theo AC/DC. Trạm tạm ngừng và trụ ngoài vận hành bị ẩn. Súng tạm ngừng vẫn hiện trong tìm kiếm thông thường và tra mã với `suspended: true`; bắt đầu sạc trả `409 connector_suspended`. Bắt đầu ở trạm tạm ngừng trả `409 site_suspended`. Công suất giới hạn theo mapping. ETA sạc AC dùng công suất súng nếu thiếu giới hạn AC của xe. ETA sạc DC cần giới hạn DC đã biết.

OCPP 1.6 `Authorize` qua RFID trả `Invalid` khi trạm tạm ngừng, trụ ngoài `in_service` hoặc trụ không còn súng hoạt động. Khung `Authorize` qua RFID chỉ mang mã thẻ. Với trụ có cả súng hoạt động và súng tạm ngừng, việc vô hiệu hóa đúng súng tại trụ thuộc T227.

## 19. T96 — Navigation SDK Android foreground

Mở rộng được người dùng duyệt 28/11/2026; backend local, chưa nghiệm thu native SDK.
[ADR 0021](../adr/0021-vietmap-navigation-capability.md) và [task/evidence](../tasks/t96-vietmap-navigation.md).
Giữ Route v4 preview và external maps; không tự bắt đầu sạc khi đến nơi, không iOS/background.

| Request tương đối `/api/driver/v1` | Auth | Thành công |
| --- | --- | --- |
| POST `/navigation-sessions` | Bearer driver thường | 201, metadata + token |
| POST `/navigation-sessions/{id}/renew` | Bearer owner thường | 200, metadata, không trả lại token |
| DELETE `/navigation-sessions/{id}` | Bearer owner thường | 204, idempotent; owner khác khi ID còn sống → 404 |
| GET `/navigation-sessions/{id}/sdk/route/directions/v5/mapbox/driving-traffic/{coordinates}` | X-PowerMe-Navigation | 200, Mapbox Directions v5 JSON cho SDK |

Create chỉ nhận object JSON ≤16 KiB, đúng các field sau (tất cả bắt buộc):

```json
{"vehicle_id":"2","site_id":"3","location_consent":true}
```

Destination do server resolve bằng cùng lookup sở hữu xe/connector compatibility/operator active
của selected Route; không nhận origin/destination của client, không gọi paid Route để validate.
Metadata gồm `id` UUID v4, `destination:{latitude,longitude}`, `expires_at` UTC ISO,
`renew_after_seconds:60`, `proxy_base_url:/api/driver/v1/navigation-sessions/{id}/sdk/route/`.
Create thêm `token` random 256 bit base64url 43 ký tự. Renew/DELETE không body và không query;
renew giữ nguyên token. App dùng Dio/Bearer refresh thường cho quản lý lease, không đặt JWT
trong header SDK. Resolve proxy_base_url bằng configured API URL (leading slash trỏ root origin),
không chứa token và không hardcode host. Retrofit nối `directions/v5/...` vào base có trailing slash.

SDK gửi `X-PowerMe-Navigation: <token>`; không Bearer bắt buộc trên đúng route này, mọi API khác
vẫn Bearer như cũ. Header lặp bị từ chối. GET chỉ có đúng hai tọa độ `lon,lat;lon,lat`, có thể có
đuôi `.json`; không intermediate waypoint/profile khác. Đích phải cách tọa độ server ≤2 m;
origin được di chuyển khi reroute. Sai method 405; body/chunked body, query trùng/lạ, tọa độ sai
hoặc đích thay thế 400. Không generic host/path/query proxy. Header capability không forward.

Query allowlist (mỗi tên tối đa một lần): `alternatives` boolean, `geometries=polyline6`,
`overview=full`, `steps=true`, `voice_instructions=true`, `banner_instructions=true`,
`language=vi|en|en-US|vi-VN`, `voice_units=metric|imperial`, `continue_straight`, `roundabout_exits`,
`enable_refresh` boolean; `annotations` là danh sách distance/duration/speed/congestion/
congestion_numeric/maxspeed, `exclude` là toll/motorway/ferry/unpaved; `bearings` hai slot
`angle,tolerance` hoặc rỗng, angle 0–360/tolerance 0–180. `apikey`/`access_token` chỉ chấp nhận
placeholder công khai `powerme-navigation`; server bỏ cả hai rồi chèn Search key riêng.
Geometries/overview/steps/voice/banner mặc định server như trên khi SDK bỏ qua. Không nhận
radiuses, approaches, URL/credential tùy ý; actual native build sẽ xác nhận allowlist.

Lease chỉ RAM 180 giây, renew khuyến nghị 60 giây; một active lease/driver, tối đa 512.
Create mới thu hồi cũ; restart mất lease. Expired/absent/wrong token → 401
`navigation_unauthorized`; owner renew expired/không sở hữu → 404. Renew sau expiry không hồi sinh.
Create/renew/SDK recheck active driver/xe còn sở hữu/trạm tương thích; eligibility thất bại thu hồi,
đích server đã đổi → 409 `navigation_destination_changed`. Auth Bearer hỏng không được thu hồi
lease hợp lệ của người khác. Cancel/HTTP close abort provider; kiểm lại lease sau DB await ngăn
forward sau cancel. Chỉ lưu token hash, scope và destination trong store; không persist origin/token.

Budget riêng không dùng search/ranking cache: 12 route/phút/driver, 120/phút global,
concurrency 1/driver, 8 global; budget map tối đa 1024 entry. 429
`navigation_busy`/`navigation_rate_limited`, Retry-After 60. Quota upstream tài khoản vẫn chung.
Upstream cố định `https://maps.vietmap.vn/api/navigations/route/directions/v5/mapbox/driving-traffic/...`,
GET, redirect:error, timeout 8 giây, response JSON tối đa 1 MiB. Giữ nguyên payload Mapbox v5
hợp lệ (route/leg/step, voiceInstructions/bannerInstructions, polyline6; arrival step có thể một điểm).
Không trả v4 DTO hoặc tự sinh traffic/voice/geometry. Provider lỗi → 503
`provider_unavailable`, detail reason hữu hạn như §MB03; không raw body/key/URL.
`Cache-Control:no-store` cho thành công/lỗi. Thiếu key → 503 `provider_unavailable/unconfigured`.

## 20. Time-left và thời gian chờ lúc đến — extension 29/11/2026

GET /stations trả time_left trên từng connector và trên station (súng được chọn), cùng
wait_at_arrival={min_minutes,max_minutes,source,computed_at}. Khi thiếu SoC/location hoặc không chọn năng lượng để
ước lượng hành trình, wait_at_arrival của station/cổng là null; không gán ETA giả trên app.

Với target=charging_end, connector Charging fresh/online và range usable, wait tại ETA =
[max(0,min-ETA),max(0,max-ETA)], source=time_left_limit/history/soc_curve. ETA ban đầu dùng
brief backend hiện có; sau Route thật, mọi connector được xét lại và súng tốt nhất có thể đổi.
est_wait_min cũ bằng upper bound; est_total_min=drive+upper wait+charge. Không tính lại ranking,
giá hay chờ trên Flutter. Khoảng sau trừ ETA có thể là số lẻ; UI làm tròn nhãn ra ngoài bội 5 phút.

Available thật dùng brief_available; Finishing dùng brief_freeing_soon (mặc định 5); In use không
có charging-end usable (kể cả bulk_soc, unknown, ambiguous, stale/paused) dùng brief_in_use
(mặc định 30). Giá trị đến từ config brief hiện có, không phải một history giả. Offline/unavailable/
unknown status không có upper bound và source=unknown. Một dự báo 0 không làm available_now=true.
Source brief là giả định theo status, không phải thời gian rút súng đo được.

Batch reader dùng 4 set queries cho toàn bộ cổng ứng viên, không canonical billing loop mỗi cổng.
Timed/history và SoC milestone dùng cùng pure estimator với endpoint; energy chỉ nhận single live
epoch, start clock aligned, cumulative monotonic nonreplay current epoch và không conflict evidence.
Epoch/replay/clock phức tạp rơi về history/unknown. Cost batch có canonical_cost_batch_unavailable
và dùng history có thật hoặc brief; endpoint/progress vẫn hỗ trợ canonical cost §3. Không khẳng
định mọi tier batch có độ phủ ngang endpoint. Source/target/quality đi nguyên tới app.

Consent trước Route, shortlist <=6, concurrency, quota/cache/deadline giữ nguyên; reach/radius và unknown Route theo ADR-0025. Không gọi Vietmap thật trong kiểm thử local. EXPLAIN trên fixture 50 cổng và
số query cố định không chứng minh p95 hay chi phí với lịch sử lớn; xem task phase 2.


Flutter extension: các trường estimate là optional khi giao tiếp server cũ. Omitted/null/invalid/future
kind/target/source không làm mất status/progress/billing hợp lệ; phần estimate hiện unknown. App giữ
range/source/as-of; mặc định summary ngắn + chevron ≥48dp, source/as-of/occupancy mở theo tap với
Semantics expanded state; 80% luôn visible. App nhận fractional arrival bounds và chỉ round outward lúc format. Old est_wait_min
chỉ hiện với nhãn nguồn unknown, không suy history/arrival evidence. List compact một labelled busy
connector; detail giữ selected snapshot theo từng connector, tải lại search/reselect để cập nhật.
Không per-card polling/HTTP; progress dùng existing auth-scoped refresh/poll. 80% milestone khác
charging end/Available; source/status không đổi vì range về 0. Mobile checks là local fixture evidence,
không staging/NFR acceptance; xem task phase 3.

Client/server compatibility requires the matching target-SoC contract. Do not invent a default target or silently discard user intent. Active-session time-left bulk80 remains independent. Local disposable PostgreSQL evidence is not device/staging acceptance; runtime rebuild/install/restart remains with primary after review.

PR298 compatibility: without origin/route consent, no-SoC smart requests retain the ordinary paginated list, without road selection/provenance or provider I/O. Non-smart name/distance lists leave time_left nullable and skip the four-query batch, except the explicit freeing_soon filter. Smart SoC ranking retains batch estimates. This saves meter/history reads at the cost of optional list estimates; connector time-left remains available on demand.


### Partial Vietmap ranking — local fix 30/11/2026 (OpenAPI 0.26.1)

Supersedes the complete-shortlist routing requirement above. At most six candidates, two workers,
4,000 ms deadline and existing shared cache/quota budgets remain. Route slots retain candidate
association even when completion is out of order. Completed valid routes survive another route's
failure, quota rejection or deadline; unresolved routes are excluded in both modes.
`route_coverage` is additive/optional: `{candidates,succeeded,unavailable,partial}` before reach
filtering/pagination; succeeded + unavailable = candidates, partial means both counts are positive.
No-SoC ranks successful routes by road distance/duration/numeric ID; SoC retains reach priority,
then drive + known wait, with charging duration only for an explicit target. Unknown wait stays null.
Nearest means only within successful routes of the bounded shortlist, never globally nearest.
All routing failure returns empty items/provider_unavailable; no eligible candidates returns
no_candidates; routes valid but all unreachable returns empty items without provider_unavailable.
Structured station_routing logs contain only site IDs, durations, cache outcomes, safe error enums/status,
counts and deadline/cancellation flags. No keys, URLs, coordinates, identity or raw error text.
Flutter accepts absent coverage, reports partial results, distinguishes provider failure and empty
feasible results. Same-input refresh retains prior results with an updating notice; changes in battery,
target, session, vehicle or origin do not reuse that list. Local tests do not establish staging p95.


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

Local checks: 7 RoadDiscovery unit tests (real 4/6-second deadlines), 82 HTTP integration
tests against a dedicated embedded Postgres lab, 31 Flutter tests and the final one-shot
retry regression passed. TypeScript and Flutter analyzer passed. Vietmap responses were
controlled fixtures; no live provider, staging DB mutation or deployment in this slice.

### Đặt chỗ trên đường tới trạm

Các route dưới /api/driver/v1 dùng JWT tài xế. POST /reservations và POST /reservations/preview nhận vehicle_id, connector_id dạng chuỗi, latitude, longitude dạng số và location_consent=true. CSMS lấy ETA đường bộ cho đúng trạm. Preview trả eta_seconds, buffer_minutes, hold_minutes, eligible và chính sách: held_vnd=20000, late_cancel_fee_vnd=10000, no_show_fee_vnd=20000, free_cancel_grace_seconds=60, late_cancel_window_seconds=300, policy_version="eta-tariff-v1". eligible chỉ xác nhận cửa sổ ETA, không đảm bảo đủ Charging Credit; preview chưa giữ tiền/súng. CSMS làm tròn ETA lên phút, cộng 3 phút hoặc 5 phút nếu biểu giá hiệu lực của trạm đang cao điểm (giờ Việt Nam), giữ tối thiểu 5 phút. Tổng trên 15 phút thì tạo lượt trả 409 reservation_too_far, chưa giữ tiền. Thiếu ETA thì chưa cho đặt. App đếm ngược theo expires_at được chốt khi tạo lượt. Sau khi trụ nhận ReserveNow, API trả mã pin 6 chữ số một lần, reservation_no, expires_at và held_vnd. Trên màn hình trụ, chọn số súng và nhập mã trước expires_at. Trụ ghi nhận theo giờ thực ngay cả khi mất kết nối. Khi có mạng, bản ghi đến đúng giờ giải tỏa 20.000 ₫; thời điểm CSMS nhận bản ghi không quyết định phí. GET /reservations?status=active và GET /reservations/{number} tra cứu. POST /reservations/{number}/cancel yêu cầu trụ xác nhận hủy. Hủy sớm miễn phí, 60 giây đầu miễn phí; từ giây 60, hủy trong 5 phút cuối thu 10.000 ₫, vắng mặt có xác nhận thu 20.000 ₫. Lịch sử được lưu để đối soát.


## T238 — booking management and delivery recovery

Driver create persists `delivery_state=pending_dispatch` and the 20000 VND hold
before ReserveNow. Active Accepted returns 201; an exception, timeout or malformed
response after dispatch returns 202 `delivery_unknown`, including
reservation_no/expires_at/held_vnd/outcome and a one-time PIN. Inspect the existing
reservation instead of blindly creating another. Explicit Rejected, Faulted,
Occupied or Unavailable, or definitely offline before dispatch, voids/releases.
No plaintext PIN is persisted or returned by reads/history/logs. A terminal state
observed during dispatch returns 202 with that actual status/outcome and no PIN.

`delivery_state` and `expiry_reason` are visible in driver/staff lists and detail.
Existing ChargeRecoveryService runs on bootstrap and every 10 seconds, at most
100 due rows per tick, using DB time and credit-account then reservation locks;
locked work can be skipped and retried. It sends no RPC and does not resend
ReserveNow. Pending/unknown delivery expires voided, releases the hold and charges
no no-show fee (`reserve_unconfirmed_expiry`). An absent receipt cannot penalize
an unconfirmed reservation. Legacy rows default accepted, preserving old fees.
Database state never fabricates physical availability; actual OCPP status still
controls station discovery.

`POST /api/operator/v1/reservations/{number}/cancel` requires an active Operator
with exact current operator/site, JSON `{reason}` (trimmed nonempty, <=2000 Unicode
characters) and `Idempotency-Key` (1–128 ASCII letters/digits/`._:-`). Guard and
scope precede body/query validation; the mutation transaction rechecks and locks
the account, operator and current assignment. Wrong scope is 404; wrong role 403;
missing auth 401. Admin cancellation remains 405, `Allow: OPTIONS`.

The server records actor, operator/driver cause, reason, key and requested_at
before network dispatch. A dedicated durable cancellation table leaves the
existing immutable note audit table unchanged. Driver and Operator cancellation
share one pending-intent constraint: first pending intent wins. Same key replays
the same action without another RPC; changed payload conflicts. Only definitely
rejected/offline actions may be retried with a new key. Unknown/accepted driver
intents keep their origin until evidence; Operator cannot adopt an old driver
receipt merely because its timestamp is recent.

Operator cancellation requires PowerMe vendor DataTransfer `Cancel` under
`vn.powerme.reservation`, carrying `{actionId,number,gun}`. Compatible simulator
or firmware must return Accepted with JSON `{actionId,number,gun,outcome:"cancelled",at}`
or emit a custom Outcome `{number,gun,outcome:"cancelled",at,cancelActionId}`.
All identifiers and valid event times must match the durable intent. This is a
project-owned protocol, not an extra standard OCPP CancelReservation field.
UnknownVendorId/UnknownMessageId/Rejected is rejection; a bare Accepted, invalid
evidence or transport failure is unknown. There is no generic-command fallback.
Unsupported hardware cannot be reported as successfully cancelled.

Confirmed Operator cancellation voids without reservation_fee and releases the
hold. Rejected/offline requests do not claim physical cancellation or waive normal
fees. An uncertain/pending Operator request keeps the hold until matching evidence
or expires_at; at expiry it voids without a fee, with result expired_unconfirmed
and expiry_reason operator_cancel_unconfirmed_expiry. This is an explicit
operational no-fee expiry policy, not proof the device cancelled. No endless hold,
blind resend or refund of settled fees. Arrived evidence can fulfill while an
intent is pending; terminal states cannot be regressed by late replies/events.
If the charge point accepts a driver's cancellation and no timestamped receipt
arrives by expiry, the reservation is voided without a fee with
`expiry_reason=driver_cancel_receipt_missing`. With a receipt, the 60-second
grace and 10000 VND late cancellation rules still apply. The 20000 VND no-show
rule applies to accepted holds without a confirmed cancellation. Cancellation
receipts tolerate up to one second of charge point clock lag.

Driver cancellation summaries/history expose only cause/result/requested_at and
stable message_code, never freeform staff reason or actor PII. Staff detail/list
may include the reason. These fields support an **in-app/server message**; UI
delivery and actual push notification/SDK are not implemented. Alternatives use
existing station search, with no new ranking.

Staff list filters: status/site_id/driver_id/date_from/date_to. Driver list:
status/site_id/vehicle_id/date_from/date_to. All lists/collections retain
`{items,total,page,page_size}`: page default 1, maximum 10000; size default 50,
1–100; offset <=100000; no repeated/unknown filters. Calendar dates are inclusive
ICT dates, converted by DB to UTC bounds. Detail arrays remain ten-item previews
with collection_pages metadata. Separate reads can observe concurrent total changes.

| Collection | Preview | Type filter | Status filter | Date |
|---|---|---|---|---|
| events | timeline | created/status_changed/cancellation_requested; staff also note_updated | booking status | occurred_at |
| actions (staff only) | management_actions | note | none | recorded_at |
| transactions | fee_transactions | credit transaction enum | none | created_at |
| sessions | sessions | app_qr/rfid/hmi_password/free_vend | session status | received_started_at |
| connectors | guns | ccs2/chademo/gbt/type2 | real OCPP status | created_at |

Collections retain bounded paging/date/type filters, status where supported,
scope-before-filter validation, id DESC (connectors number ASC/id ASC), and actual
FK associations. Driver /actions is always 404. Legacy vehicle/policy snapshots
remain nullable and history_complete=false rather than fabricated. Verified QR
owner/vehicle/connector/session FK and replay/single claim remain intact. No
credential/PIN/hash/idTag/token/GPS is exposed. Driver fee_vnd stays bigint string;
management fee_vnd stays integer. Notes only change note/version/time and retain
their audit, without extending PIN/cooldown deadlines.

## T222 — session lists and durable status history (03/12/2026)

OpenAPI 0.31.0 is the T222 contract. See [the write audit and research](../tasks/t222-session-history.md).
Session date filters use RFC 3339 timestamps with a timezone, uppercase `T` and `Z`,
seconds 00–59 and up to 3 fractional digits. The input and normalized UTC year must both be
0001–9999. List filters use inclusive `from` and exclusive `to` against CSMS `received_started_at`.
Both supplied with `from >= to` are 400; unknown or duplicate query keys are 400.
ID combinations with no matching rows return an empty page, not an existence oracle.

GET `/api/driver/v1/sessions` adds from/to/site_id/vehicle_id to view/page/page_size.
It retains owner-only rows, default page_size 20/max 100, page max 100000, one MVCC snapshot for
count/page, and active-view checks including received_stopped_at IS NULL (bad meterStop stays stopped).
Vehicle filters only match a vehicle owned by the session owner.

GET `/api/driver/v1/sessions/{id}/status-history` returns items/total/page/page_size, owner-only.
Filters from_status/to_status/event/from/to, with time against occurred_at; default page_size 50,
maximum 100, page max 100000; occurred_at DESC then ID DESC. Never returns actor or freeform notes.
Existing same-status decisions/evidence are retained; no rows means an empty history, no backfill.
Owner check precedes query validation: foreign/missing session is 404 even with invalid query.
401/403 are unchanged; malformed IDs/query 400, unsupported method 405, auth unavailable 503.

## T235 — nhiều súng trên một trụ (API 0.32.0)

API hỗ trợ 1–8 súng (A–H), model chuẩn hoá số súng theo vị trí 1..count và không nhận 0/9.
Số súng của trụ tự do có thể không liên tiếp: QR và gateway tra đúng connector_no hiện có.
Connector 0 giữ nghĩa toàn trụ của OCPP, không phải súng hay mã QR. T220/T227, phạm vi trạm,
phân quyền, trạng thái vận hành và bảo vệ phiên giữ nguyên. Không thêm đường dẫn API.
Mobile T230 vẫn cần mở regex QR từ 1/2 sang 1..8; T235 này không xác nhận sạc gun 3 trên điện thoại.


### T238 — Giá hiện tại và bộ lọc sạc siêu nhanh

GET /api/driver/v1/stations thêm sort=price: sắp xếp toàn bộ kết quả đã lọc theo
đơn giá tariff.current.price_per_kwh_vnd (VND/kWh) tăng dần trước khi phân trang.
Dùng phút giờ server Asia/Ho_Chi_Minh, lịch mới nhất còn hiệu lực và giá riêng trạm
ưu tiên giá chung Operator. Giá 0 hợp lệ; thiếu lịch/khung hiện tại xếp cuối, đồng
giá theo site_id dạng số. Không dùng giá cao nhất ngày hay tổng chi phí dự đoán.

Thêm charging_speed=ultra_fast; Tất cả bỏ tham số, giá trị all không hợp lệ.
Chỉ giữ súng DC tương thích có max_power_kw đã biết >=150; nếu rated_power_kw của
trụ đã biết thì min(hai công suất) >=150. Null max_power_kw không được suy ra từ
tổng trụ. AC/type2 và giới hạn nhận của xe không quyết định nhãn phần cứng này.
Công suất tức thời vẫn phụ thuộc xe, pin và chia tải.

availability và công suất phải khớp cùng súng trước khi gom trạm; connectors khi
lọc ultra_fast chỉ chứa súng đạt cả hai điều kiện, nên súng AC rảnh không làm trạm
có súng nhanh đang bận thành sạc siêu nhanh rảnh. Kết hợp q, bán kính, xe, mọi
kiểu sort và total/phân trang. Không truyền bộ lọc giữ danh sách cũ. sort=price
không gọi Vietmap; sort=smart không SoC vẫn theo đường bộ Vietmap hiện hữu.

## Đăng ký qua OTP email

Trên form đăng ký, gửi hoặc gửi lại mã qua `POST /auth/registration-otp` với `email`. CSMS trả `expires_in: 300`, `resend_after: 60` (giây). Gọi `POST /auth/register` với trường `otp` gồm sáu chữ số cùng email. Mã dùng một lần, hết hạn hoặc sai trả `400 otp_invalid_or_expired`. Giới hạn 5 lần nhập, 5 lượt gửi/email/giờ và 30 lượt/IP/giờ. Quá giới hạn gửi trả 429. Gửi mail lỗi trả 503. CSMS một instance giữ thử thách trong RAM; sau khi CSMS khởi động lại, người dùng cần xin mã mới. Với Gmail, đặt `REGISTRATION_EMAIL_PROVIDER=gmail`, `REGISTRATION_GMAIL_USER` và `REGISTRATION_GMAIL_APP_PASSWORD` trên CSMS; Gmail đã xác thực là địa chỉ gửi. Với Resend (mặc định), cấu hình `RESEND_API_KEY` và địa chỉ gửi đã xác minh `REGISTRATION_EMAIL_FROM` trên CSMS.

## T271 — thông báo push và email từ máy chủ (OpenAPI 0.38.0, phần B 0.41.0)

Từ T271, CSMS tự gửi push (Firebase Cloud Messaging HTTP v1) và email, kể cả khi app đã đóng. Phần A
dựng nền: đăng ký thiết bị, hàng đợi, bộ gửi, thử lại, nhật ký. Phần B (T271-B) quét phiên và tự đưa bốn
mốc của `progress` vào hàng đợi, huỷ khi khách đã rút súng hoặc xe sạc lại. Quyết định:
[ADR-0033](../adr/0033-thong-bao-push-fcm-va-email.md) phần A và B.

| Method | Đường dẫn | Kết quả |
|---|---|---|
| `PUT` | `/me/push-device` | body `{registration_kind, registration_id, platform}` → 204 |
| `DELETE` | `/me/push-device` | không body → 204, gọi lại vẫn 204 |

- Bearer như các route `/me/*`. Method khác → 405 `Allow: PUT, DELETE, OPTIONS`; có query → 400;
  khoá lạ, `registration_kind` ∉ {`fid`,`token`}, `platform` ≠ `android`, `registration_id` không phải
  10–1024 ký tự `[A-Za-z0-9_:.-]` → 400 `invalid_input`; Content-Type khác JSON → 415.
- Một phiên đăng nhập (claim `sid`) một thiết bị. Mã mới của cùng phiên thay mã cũ. Mã đang thuộc tài
  khoản khác hoặc phiên khác (đổi tài khoản trên cùng máy) → dòng cũ bị thu hồi: push của người cũ
  không tới máy này nữa. Tối đa 10 thiết bị còn hiệu lực mỗi tài xế.
- `POST /auth/logout` thu hồi thiết bị của phiên đó; `POST /me/logout-all` thu hồi mọi thiết bị.
  Thiết bị không đăng ký lại trong thời hạn refresh token (`DRIVER_API_REFRESH_TTL_S`, mặc định 30
  ngày) không nhận push.
- Ai nhận gì (quy tắc Ân): push tới mọi máy tài xế đang đăng nhập; "ngừng sạc" và "bắt đầu tính phí"
  gửi thêm email. Thông báo chỉ để nhắc: gửi lỗi không đổi tiền, không có nhánh miễn phí.

### Cho Sơn

- **Khi nào gọi:** `PUT` ngay sau đăng nhập / đăng ký, mỗi lần mở app (kể cả khi mã không đổi: CSMS dựa
  vào lần gọi này để biết máy còn dùng), và khi Firebase báo mã đổi (dùng callback của đúng loại mã
  đang dùng: FID hoặc token). `DELETE` khi
  người dùng tắt thông báo trong app. Đăng xuất không cần gọi `DELETE` trước (CSMS tự thu hồi).
- **`fid` hay `token`:** dùng `firebase_messaging` ≥ 17 thì gửi `registration_kind: "fid"` với Firebase
  Installation ID. Nếu bản đó không hợp với Gradle hiện tại thì gửi `"token"` với registration token.
  CSMS đặt đúng trường (`message.fid` / `message.token`).
- **Kênh Android `charging_alerts_v1`:** app phải tự tạo kênh này lúc khởi động, mức quan trọng cao
  (`Importance.high`). Thiếu kênh thì Android 8+ dùng kênh mặc định, có thể không kêu.
- **Thân tin:** `notification {title, body}` để hệ thống tự hiện khi app đóng; `data` có bốn khoá, đều là
  chuỗi:

  | Khoá | Ví dụ | Ý nghĩa |
  |---|---|---|
  | `kind` | `charging_ended` | `target_soc_reached`, `charging_ended`, `idle_grace_ending`, `idle_fee_started` |
  | `session_id` | `"1234"` | phiên sạc |
  | `notice_key` | `charging_ended@2026-12-10T02:30:00.000Z` | `<kind>@<ISO notice_at>`, **trùng khoá `key` của `progress`** (T253-D) lúc gửi |
  | `episode_at` | `2026-12-10T01:10:00.000Z` | 0.41.0: lần ngừng sạc, trùng `episode_at` của `notices` |

- **Bấm thông báo** mở đúng màn phiên `session_id`.
- **Không báo trùng (0.41.0):** app chống báo trùng theo `(session_id, kind, episode_at)`, chung cho push,
  `progress.notices` và thông báo cục bộ của #433. Không dùng `notice_key` để chống trùng nữa: máy chủ có
  thể dời `notice_at` (ví dụ xe báo đầy pin sau đó, mốc D lùi lại) nên `notice_key` của push và `key` của
  một lần gọi `progress` trước đó có thể khác nhau. Push cũ không có `episode_at` thì dùng `notice_key`. Android `tag` = `session-<id>`: cùng
  phiên thì thông báo mới thay thông báo cũ trên khay.
- **"Buộc dừng"** app trong Cài đặt Android thì máy không nhận push cho tới khi người dùng mở lại app
  (hành vi của Android, không sửa được ở máy chủ).
- Thử trên máy thật: lấy `id` dòng `driver_push_devices` rồi chạy
  `node apps/csms/scripts/send-test-push.mjs <id>` (cần `npm run build -w @powerme/csms`,
  `DATABASE_URL`, `FCM_SERVICE_ACCOUNT_BASE64`).

### Phần B — máy chủ tự gửi gì, khi nào (T271-B, 0.41.0)

| `kind` | Khi nào | Email | Tiêu đề |
|---|---|---|---|
| `target_soc_reached` | xe báo SoC ≥ mức đặt trước, phiên chưa dừng; một lần mỗi phiên | không | Pin đã đạt mức đặt trước |
| `charging_ended` | tại D (cùng `at` của `notices`); phiên chưa dừng thì chỉ khi xe đã ngừng ≥ 60 giây | có | Xe đã ngừng sạc |
| `idle_grace_ending` | `fee_starts_at − 2 phút`; hết hạn đúng lúc bắt đầu tính phí | không | Sắp tính phí chiếm chỗ |
| `idle_fee_started` | `fee_starts_at`; mức phí trong câu là mức **lúc gửi** | có | Đang tính phí chiếm chỗ |

- Ba loại sau: mỗi loại một lần cho mỗi lần ngừng sạc (`episode_at`), trên mỗi máy đang đăng nhập.
- **Không gửi** khi: khách đã rút súng hoặc đã có phiên kế tiếp trên súng; xe sạc lại; phiên dừng khi trụ
  mất mạng (bản tin phát lại); quá 30 phút sau mốc (CSMS tắt lâu). Phiên không thu phí chiếm chỗ vẫn có
  `charging_ended` với câu "Vui lòng rút súng khi thuận tiện", không có hai loại về phí.
- Ngay trước mỗi lần gửi, máy chủ kiểm lại; dòng đã chờ mà khách rút súng thì huỷ. Nội dung soạn lại lúc
  gửi (gửi muộn sau giờ tính phí thì câu là "Phí chiếm chỗ đã tính từ {giờ}…").
- Máy đăng nhập **sau** mốc không nhận thông báo của mốc đó.
- Khách vẫn có thể nhận thông báo nếu rút súng đúng trong lúc đang gửi (vài trăm ms).

## T259 — gói thành viên (OpenAPI 0.42.0, cho Sơn, T260)

[ADR-0037](../adr/0037-goi-thanh-vien-tru-vi.md). Gói dùng ở mọi trạm; mỗi tài xế tối đa một gói chưa hết
hạn. Trả bằng ví, **không có hoá đơn VAT** và không tích điểm. Gói tháng tự gia hạn, gói năm thì không.

Quyền lợi của gói áp vào tiền phiên sạc từ 0.43.0, xem "Ưu đãi áp vào tiền phiên" ở dưới.

| Route | Việc |
|---|---|
| `GET /subscription-plans` | `{items: [Plan]}`, gói đang bán, giá thấp trước, không phân trang |
| `GET /subscriptions/current` | `{subscription: null}` hoặc gói của tôi |
| `POST /subscriptions` | `{plan_id}` + `Idempotency-Key` → 201, body như `current` |
| `POST /subscriptions/current/switch` | như trên; gói tháng → gói năm |
| `POST /subscriptions/current/cancel` | không body → 200; hiệu lực cuối kỳ, không hoàn tiền |
| `GET /subscriptions/receipts` | biên nhận, mới nhất trước, `page`, `page_size` (mặc định 20) |

- **Gửi lại cùng key, cùng nội dung → 200**, không trừ tiền lần hai. Body là gói **hiện tại**, kể cả khi gói
  đó đã ngưng bán. Cùng key khác nội dung hoặc khác route → 409 `idempotency_conflict`.
- **`status`**: `active` | `cancel_scheduled`. Hết hạn thì `subscription: null`.
- **`renewal`** là `null` khi gói không tự gia hạn (gói năm, hoặc đã huỷ). `reminder_due` = còn từ 3 ngày trở
  xuống (MSG51); `missing_vnd` = số còn thiếu **lúc này**.
- **Tới hạn mà tiền đang bị giữ** (phiên sạc, đặt chỗ, phiên RFID chưa quyết toán): máy chủ thử lại 5 phút một
  lần, tối đa 24 giờ. Trong lúc đó `status` vẫn `active`, `current_period_end` đã qua; mua gói mới → 409
  `subscription_exists`, nhưng huỷ và đổi sang năm được.
- **Đổi sang năm** trừ đủ giá gói năm, kỳ mới bắt đầu ngay, **không trừ lại phần tháng còn dư**: app nói rõ
  trước khi xác nhận. Gói tháng đã hẹn huỷ vẫn đổi được (`can_switch_to_annual = true` khi có gói năm đang bán).
- **422 `insufficient_credit`**: `missing_vnd` tính trên số dư khả dụng nên có thể thiếu dù số dư hiển thị đủ.
  Còn phiên RFID chưa quyết toán thì `missing_vnd` có thể là 0: hiện `detail`, không hiện MSG50.
- **Điểm hoà vốn** do app tự tính: `price_vnd ÷ (giá khung bình thường × % giảm khung bình thường)` ra số kWh,
  ghi rõ là ước tính.
- Chưa có "bỏ huỷ", push hay email nhắc gia hạn.

### Ưu đãi áp vào tiền phiên (T259 phần K + B, 0.43.0)

[ADR-0038](../adr/0038-uu-dai-ap-luc-quyet-toan.md).

- **Khuyến mãi tự áp**, tài xế không nhập mã. Mỗi phiên tối đa **một** mã: mã giảm nhiều tiền nhất trong các
  mã còn hạn lúc bắt đầu sạc. Gói thành viên áp trước (gói đang dùng lúc bắt đầu sạc), khuyến mãi tính trên
  phần còn lại.
- **Giá sàn:** tổng giảm không đưa giá xuống dưới giá vốn điện, nên tiền giảm thật có thể nhỏ hơn % ghi trên
  mã hoặc gói. App hiện số máy chủ trả ở `discounts`, **không tự tính lại từ %**.
- Chi phí tạm tính lúc đang sạc và tiền giữ **chưa trừ ưu đãi**: app ghi "Ưu đãi được trừ khi kết thúc phiên".
- Nhãn bảng kê: "Ưu đãi gói" / "Membership discount" (kèm tên gói), "Khuyến mãi" / "Promotion" (kèm mã), số âm.
- Phí chiếm chỗ không được giảm bằng khuyến mãi. Phút miễn phí thêm của gói **không có trường mới**:
  `progress.idle`, `notices` và `idle_fee` đã tính theo số phút của phiên.
- Phiên nhân viên gán cho tài xế sau khi sạc (thẻ lạ) không có ưu đãi nào.

**`GET /promotions`** — khuyến mãi đang chạy, sắp hết hạn trước; không phân trang, không nhận query.

```json
{
  "items": [
    {
      "promotion_id": "7",
      "promotion_code": "TET2027",
      "discount_type": "percent",
      "discount_value": 10,
      "valid_from": "2027-01-04T17:00:00.000Z",
      "valid_to": "2027-01-20T17:00:00.000Z"
    }
  ]
}
```

`discount_type`: `percent` (`discount_value` là %) hoặc `fixed_vnd` (`discount_value` là VND mỗi phiên). Không có
mã nào → `items: []`, app ẩn khu vực này.
