# Hợp đồng REST cho Operator Dashboard và Admin Console (T98) — onboarding, sự cố, doanh thu

**Ngày:** 10/11/2026 · **sửa 12/11/2026** (BE-31: theo code FE-01a #118 / FE-01b #119 và ADR-0018)
· **sửa lần 2 12/11/2026** (BE-33: Ân chốt access 900 s + refresh — T125; danh sách giao dịch Admin +
CSV — T108) · **sửa 20/11/2026** (T108a: 4 route doanh thu đã chạy, `unsettled`, K2 / K3 / K6, §4)
**Task:** T98 — hợp đồng API Operator/Admin, cần có trước T97 (Nghĩa nối dashboard) và T108 (màn hình doanh thu)
**Người chịu trách nhiệm:** Ngô Văn Minh Trí (WP2) — hợp đồng; route theo cột "Người làm" ở §3
**File hợp đồng:** [`operator-admin-api.openapi.yaml`](operator-admin-api.openapi.yaml) (OpenAPI 3.1, v0.56.0 — 02/01/2027)
**Mẫu theo:** [`DRIVER-API-HOP-DONG.md`](DRIVER-API-HOP-DONG.md) và [`driver-api.openapi.yaml`](driver-api.openapi.yaml)
— cùng quy ước JSON, lỗi, id chuỗi, phân trang.
**Trạng thái trên `main` 9c90f34:** đăng nhập và RolesGuard **đã chạy** (FE-01a #118,
[ADR-0018](../adr/0018-dang-nhap-dashboard-jwt.md)): `POST /api/auth/v1/login`,
`GET /api/operator/v1/me`, `GET /api/admin/v1/me`. Phần xác thực trong tài liệu này theo đúng code
đó; chỗ code và bản 10/11 khác nhau thì **code thắng** (Trí chốt 12/11) — **trừ thời hạn token và
refresh**: Ân (PM) chốt 12/11 access token 900 s + `POST /api/auth/v1/refresh` (T125, §2.2b), nên ở
hai điểm đó hợp đồng là **đích** và code #118 là hiện trạng cần sửa. Các route nghiệp vụ còn lại
chưa có: logic đang ở console `/api/admin/*` **không xác thực, chỉ loopback** (ADR-0011, ADR-0017),
hoặc là service chưa có route, hoặc chưa có code. Tài liệu này không viết code endpoint.

---

## 1. Vì sao cần hợp đồng này ngay

Hai việc đang chờ: Nghĩa nối dashboard thật (T97) và Khang/Nghĩa làm màn hình doanh thu (T108).
Dashboard trên nhánh `wp4/fe-01-dashboard-shell` (20c8a6b, chưa merge) đang gọi mock với đường dẫn
tự đặt (`/api/v1/operator/pillars`, `/api/admin/devices`…, camelCase, id số). Console thật lại ở
`/api/admin/*`, snake_case, không xác thực, không lọc operator. Không chốt một hợp đồng thì mỗi bên
nối theo một kiểu và phải sửa lại.

Tình huống chuỗi phải chạy ở Review 3: nhân viên của operator A đăng nhập → thấy 3 trụ của A, không
thấy trụ của operator B → súng 2 của `PM-D1-HCM-0001` báo `Faulted` → acknowledge → Reset bị chặn vì
súng 1 đang sạc (409 `sessions_active`) → xác nhận lần hai → Reset Accepted → cuối tháng xuất CSV
doanh thu, tổng CSV bằng đúng số trên màn hình. Cùng lúc token của tài xế gọi `/api/operator/v1/faults`
nhận 403 (F-13).

## 2. Nguyên tắc

### 2.1 Hai bề mặt, một tiến trình

| Bề mặt | Base path | Role JWT | Ai dùng | Màn hình SRS |
|---|---|---|---|---|
| Đăng nhập | `/api/auth/v1` | công khai | nhân viên operator và Admin, chung một endpoint đăng nhập và một endpoint refresh | Table 5 #16, #26 |
| Operator | `/api/operator/v1` | `operator_staff` | nhân viên một operator đối tác | Table 5 #16–#25 |
| Admin | `/api/admin/v1` | `admin` | quản trị PowerMe | Table 5 #26–#33 |

Cùng cổng 3000 và cùng listener với console và Driver API (ADR-0017, ADR-0018: một handler raw HTTP
chọn theo tiền tố, không Nest controller, không cổng mới). `ConsoleServer` chuyển mọi URL khớp
`OPERATOR_API_PATH` = `^/api/(auth|operator|admin)/v1(/|?|$)` sang `operator-api.http.ts`
**trước** các route console, nên `/api/admin/v1/*` không bao giờ lọt vào `/api/admin/*` chưa xác
thực (ADR-0018 #7). Console `/api/admin/*` và `/api/operator/charge-points/{id}/activate` (không `v1`) giữ
cho demo đến khi các route ở đây chạy, rồi bỏ — xem §5.

Bảng ủy quyền màn hình (Table 6) tách hẳn hai role: Operator không mở màn hình Admin và ngược lại.
Hợp đồng giữ đúng như vậy — **không endpoint nghiệp vụ nào cho cả hai role** (chỉ đăng nhập và
refresh là chung). Admin xem dữ liệu vận hành qua các route chỉ đọc của chính mình (`/admin/v1/sessions`,
`/reconciliation-records`, `/ocpp-messages`).

### 2.2 Xác thực (đã chạy — FE-01a #118, ADR-0018; access 900 s + refresh từ T125 — §2.2b)

Code: `apps/csms/src/users/auth.ts` (IAuth, `StaffAccounts.login`), `users/roles-guard.ts`
(RolesGuard), `operator-api/operator-api.http.ts` (route); type phía dashboard
`packages/shared/src/api/auth.ts`; test `apps/csms/test/fe01-dashboard-auth.integration.test.ts`
(TC-F13-01..03).

**Đăng nhập — `POST /api/auth/v1/login`**, một endpoint cho cả hai vai trò. Token mang `role`; màn
đăng nhập của mỗi khu vực trên dashboard (`/operator/login` màn 16, `/admin/login` màn 26) tự từ chối
vai trò còn lại và không lưu token (FE-01b #119).

- Body `{email, password}`, đúng hai khoá chuỗi; khoá lạ (vd `role`) → 400 `invalid_input`.
  `Content-Type: application/json` (không thì 415 `unsupported_media_type`), body ≤ 16 KiB (413
  `payload_too_large`), chỉ `POST` (405 + `Allow`). Email được `trim()` + chữ thường, không kiểm
  định dạng; email > 254 ký tự hoặc mật khẩu > 128 ký tự → 401, không phải 400.
- 200 → `{access_token, token_type: "Bearer", expires_in: 900, refresh_token, refresh_expires_in, user}`;
  `user` cùng hình dạng với `/me` (cuối mục này). `Cache-Control: no-store`. `refresh_expires_in` =
  `DASHBOARD_JWT_REFRESH_TTL_S` (mặc định 43 200). Làm mới access token: §2.2b (T125).

| Tình huống đăng nhập | Kết quả |
|---|---|
| Sai email, sai mật khẩu, user là tài xế, `operator_staff` thiếu dòng `operator_staff`, `admin` thiếu dòng `admins` | cùng **401** `invalid_credentials`; email không tồn tại vẫn băm giả một lần để thời gian như nhau |
| Mật khẩu đúng, `account_status` ≠ `active` (`suspended`, `closed`…) | **403** `account_locked` — chỉ báo **sau** khi mật khẩu đúng |
| Mật khẩu đúng, nhân viên của Operator ≠ `active` | **403** `operator_inactive` — cũng chỉ sau mật khẩu đúng |
| 5 lần sai / 60 s theo email + IP, hoặc 20 lần / 60 s theo IP | **429** `too_many_attempts` + `Retry-After` (giây), khoá 15 phút, kể cả khi mật khẩu đúng; quá 20 lần đang băm song song từ một IP → 429 `Retry-After: 1` |
| `DASHBOARD_JWT_*` để trống cả ba | **503** `auth_unavailable` |

Bộ đếm thử sai là một instance riêng của dashboard (cùng số với BR-P49 / BE-21, không chung bộ đếm
với tài xế), nằm trong bộ nhớ một tiến trình (ADR-0002) và lấy IP từ `req.socket.remoteAddress` —
xem §2.7 về proxy.

**Token.** JWT HS256 `typ: JWT`, claim `sub` (users.id), `role` (`operator_staff` | `admin`, đúng
enum `user_role` — "Operator" chỉ là nhãn UI), `iss`, `aud`, `iat`, `exp`, `jti`; nhân viên có thêm
`operator_id` (ADR-0035: không còn `staff_role`). Thời hạn: `exp` = `iat` + **900 s**, làm mới bằng refresh token
(§2.2b; ADR-0018 #3 đã sửa theo quyết định 12/11). Đăng xuất = xoá token ở trình duyệt; không thu hồi được từng token, bù bằng
việc kiểm DB ở mỗi request (và ở mỗi lần refresh).

**Khoá ký riêng.** `DASHBOARD_JWT_SECRET_BASE64` (base64 chuẩn của ≥ 32 byte ngẫu nhiên),
`DASHBOARD_JWT_ISSUER`, `DASHBOARD_JWT_AUDIENCE` — **không dùng chung** khoá, issuer hay audience với
Driver API (`DRIVER_API_JWT_*`). Lộ một khoá chỉ mở một bề mặt. Hệ quả:

- Token tài xế gọi `/api/operator/v1/*` hoặc `/api/admin/v1/*` → **403 `forbidden`**: guard thử xác
  minh bằng khoá Driver API, đúng và `role = driver` thì là "token hợp lệ của vai trò khác" (F-13).
  Nếu Driver API chưa cấu hình khoá, guard không nhận ra được và trả 401.
- Token dashboard gọi `/api/driver/v1/*` → **401 `unauthorized`** (Driver API chỉ biết khoá của
  mình).

**Không có header dev** kiểu `X-Driver-Id` / `X-Operator-Id` cho hai bề mặt này (ADR-0018: loại vì
giới hạn theo Operator không chứng minh được).

**`/me`.** `GET /api/operator/v1/me` và `GET /api/admin/v1/me` trả `DashboardUser` **phẳng**, không
lồng object `operator`:

| Trường | Kiểu | Nhân viên | Admin |
|---|---|---|---|
| `user_id` | chuỗi số (bigint) | có | có |
| `email` | chuỗi (như lưu trong DB) | có | có |
| `full_name` | chuỗi | có | có |
| `role` | `operator_staff` \| `admin` | `operator_staff` | `admin` |
| `operator_id` | chuỗi số | có, không null | **vắng mặt** |
| `operator_name` | chuỗi (`operators.legal_name`) | có, không null | **vắng mặt** |

ADR-0035 bỏ `staff_role` (một vai trò Operator). Với Admin hai khoá cuối không có trong JSON (không phải `null`) — TS shared khai báo là trường tuỳ chọn
(`operator_id?: string`…). Response đăng nhập dùng đúng type này (`LoginResponse.user`). Ở `/me`,
`operator_id` lấy từ lần đọc DB của guard ở chính request đó, không từ token.

### 2.2b Quyết định 12/11 — access token 900 s + refresh (T125, đã có code)

**Ân (PM) chốt 12/11**: giữ **một** `POST /api/auth/v1/login` cho nhân viên và Admin (ADR-0018 #1
không đổi), nhưng access token sống **900 s** và có **refresh token**. Code: T125 (Nghĩa) —
`StaffAccounts.refresh` trong `apps/csms/src/users/auth.ts`, test
`apps/csms/test/fe01-dashboard-auth.integration.test.ts` ("T125 refresh token"). ADR-0018 mục 3 đã
sửa tại chỗ (ADR còn "Đề xuất" nên được sửa; nay "Chấp nhận") — N13, N15 đóng.

Tình huống: nhân viên kỹ thuật mở Operator Dashboard đầu ca 7:00, dashboard poll trụ 5 s cả buổi. Với
access 900 s, mỗi 15 phút dashboard đổi refresh token lấy access mới mà không hỏi lại mật khẩu. 10:30
Admin khoá tài khoản (UC-ADM-01): request kế tiếp bị RolesGuard chặn 403 `account_locked` như hiện
nay, và lần refresh kế tiếp cũng 403 — token bị lộ chỉ dùng được tối đa 15 phút sau khi người đó rời
máy, thay vì 8 giờ.

**`POST /api/auth/v1/refresh`** — thiết kế theo Driver API `/auth/refresh` (BE-21,
`apps/csms/src/driver/driver-account.ts` `refresh()`, `driver-api.openapi.yaml`), chỉ khác khoá ký và
thời hạn:

| Điểm | Hợp đồng |
|---|---|
| Vào | công khai (`security: []`); `Content-Type: application/json` (415), body ≤ 16 KiB (413), chỉ `POST` (405), body đúng một khoá `{refresh_token}` (khoá lạ → 400 `invalid_input`) |
| Ra 200 | `{access_token, token_type: "Bearer", expires_in: 900}` — **không** có refresh token mới, **không** có `user` (như Driver `AccessToken`; cần hồ sơ mới thì gọi `/me`). `Cache-Control: no-store` |
| Refresh token | JWT HS256 cùng khoá / `iss` / `aud` `DASHBOARD_JWT_*`, header **`typ: refresh+jwt`**, claim **`token_use: refresh`**, `sub`, `iat`, `exp`, `jti`, **không có `role`**; nhân viên có thêm `operator_id` |
| Không dùng thay nhau | RolesGuard đòi `typ: JWT` + `role` → refresh token gọi `/operator/v1`, `/admin/v1` nhận 401; route refresh đòi `typ: refresh+jwt` + `token_use: refresh` → access token gửi vào nhận 401 `invalid_refresh_token`; refresh token tài xế (khoá khác) → 401 |
| Kiểm DB mỗi lần | user không còn → 401 `invalid_refresh_token`; `users.role` không phải `operator_staff`/`admin` hoặc thiếu dòng `operator_staff`/`admins` → 403 `forbidden`; role DB khác role lúc đăng nhập (token có `operator_id` ⇔ lúc đăng nhập là nhân viên) hoặc `operator_id` DB khác claim → 401 `invalid_refresh_token` (đăng nhập lại — giống guard xử lý nhân viên bị chuyển Operator); `account_status ≠ active` → 403 `account_locked`; Operator ≠ `active` → 403 `operator_inactive`. Access mới lấy `role`, `operator_id`, `staff_role` từ lần đọc DB này |
| Xoay vòng | **không** — một refresh token dùng nhiều lần tới khi hết hạn; thời hạn tính từ lúc đăng nhập, hết thì đăng nhập lại (không có bảng refresh token nên không để phiên kéo dài vô hạn, như BE-21) |
| Thời hạn | `DASHBOARD_JWT_REFRESH_TTL_S`. **Nghĩa chốt 16/11 (N14):** mặc định 43 200 s (**12 giờ** — một ca làm việc kể cả giao ca), giới hạn 3 600 … 86 400, ngoài khoảng → CSMS không khởi động (như `DRIVER_API_REFRESH_TTL_S`, 30 ngày cho app tài xế — dashboard ngắn hơn vì máy dùng chung ở trạm) |
| Thử sai | không có bộ đếm (Driver API cũng không) — refresh token có chữ ký, không đoán được |
| Lỗi khác | `DASHBOARD_JWT_*` trống cả ba → 503 `auth_unavailable`; `Origin` lạ → 403 `forbidden_origin` |
| Đăng xuất | vẫn là dashboard xoá cả hai token; không có `/logout` phía server |

Đã đổi trong T125: `DASHBOARD_TOKEN_TTL_S` = 900 (`users/auth.ts`), guard kiểm tuổi từ `iat` ≤ 900 s;
`LoginResponse` / `RefreshRequest` / `RefreshResponse` trong `packages/shared/src/api/auth.ts`;
`infra/staging` có `DASHBOARD_JWT_REFRESH_TTL_S` (tuỳ chọn, trống = mặc định); test thêm ca refresh
token dùng làm access và ngược lại, token tài xế, khoá tài khoản / Operator giữa hai lần refresh,
nhân viên bị chuyển Operator. Dashboard (FE-01b, cùng PR): gặp 401 thì gọi refresh **một lần** (các
request hỏng cùng lúc chờ chung), có access mới thì gửi lại; refresh bị từ chối → đăng xuất; mất mạng
khi refresh → giữ phiên. Phiên kết thúc khi refresh token hết hạn (`apps/dashboard/src/core/api/api.ts`,
`core/auth/authSlice.ts`).

### 2.2a RolesGuard, CORS, query string (hành vi hiện tại)

RolesGuard chạy **trước khi khớp route** trên **mọi** `/api/operator/v1/*` và `/api/admin/v1/*`, kể
cả đường dẫn chưa có route: không có token hợp lệ → 401, có token đúng vai trò → 404 `not_found`.
Thứ tự:

1. Đúng **một** header `Authorization: Bearer <jwt>` (≤ 8 192 ký tự). Thiếu, hai header, sai dạng,
   sai chữ ký / iss / aud, hết hạn (kiểm `exp` và tuổi từ `iat` ≤ 900 s, không dung sai đồng
   hồ), refresh token (`typ: refresh+jwt`) dùng làm access
   → **401 `unauthorized`** — trừ token tài xế hợp lệ → **403 `forbidden`** (ở trên).
2. `role` trong token khác bề mặt (token admin gọi `/operator/v1`, token nhân viên gọi
   `/admin/v1`) → **403 `forbidden`**.
3. Đọc lại DB ở **mỗi request** (`users` ⟕ `admins` ⟕ `operator_staff` ⟕ `operators`):
   - user không còn → 401; `users.role` khác bề mặt → 403 `forbidden`;
   - `account_status` ≠ `active` → **403 `account_locked`** (khoá tài khoản có hiệu lực ở request kế
     tiếp, không chờ token hết hạn — TC-F13-03);
   - T272: `users.password_change_required` → **403 `password_change_required`** trừ `GET …/me` và
     `PUT /auth/v1/me/password` (đổi mật khẩu lần đầu, mục "Tài khoản dashboard");
   - Admin thiếu dòng `admins` → 403 `forbidden`;
   - nhân viên không còn dòng `operator_staff`, hoặc `operator_id` trong DB khác claim (bị chuyển
     Operator) → **401** (đăng nhập lại); Operator ≠ `active` → **403 `operator_inactive`**;
   - T270: quyền của nhân viên lấy từ các trạm được gán trực tiếp cho tài khoản trong cùng đơn vị.
     Chưa được gán trạm trả **403 `site_not_assigned`** trên route nghiệp vụ. `/me` vẫn trả hồ sơ.

Trên route theo trạm, `X-Site-Id` chọn một trạm trong phạm vi mà CSMS đã kiểm tra từ DB. Nếu không có
header, dùng trạm ưu tiên còn được phép hoặc trạm hợp lệ đầu tiên. Các route `/sites/{id}/…` kiểm trạm
trong đường dẫn. Danh sách `GET /operator/v1/sites` trả mọi trạm trong phạm vi.

**CORS — hiện chỉ localhost.** Có header `Origin` mà không khớp
`http(s)://localhost | 127.0.0.1 | [::1]` (cổng bất kỳ) → **403 `forbidden_origin`** trước mọi kiểm
tra khác, ở cả đăng nhập lẫn route có guard. Preflight `OPTIONS` từ localhost → 204, cho phép
`Authorization, Content-Type, Idempotency-Key, X-Site-Id` và `GET, POST, PUT, PATCH, DELETE, OPTIONS`. Request không có `Origin`
(curl, test) không bị chặn. Đủ cho Vite dev (`127.0.0.1:5173`, proxy `/api` không đổi Origin);
**chưa đủ cho staging** — xem §2.7.

**Query string — hiện bị 400 trước guard.** Mọi URL có query (kể cả `?` rỗng) dưới
`/api/{auth,operator,admin}/v1` nhận **400 `invalid_input`**, trước cả RolesGuard (nên một request
không token mà có query nhận 400, không phải 401). Đây là hành vi của v0.1 khi chỉ có `/me`; **sẽ
đổi** khi viết route danh sách đầu tiên (tham số `page`, `status`, `from`… trong YAML là hợp đồng cho
lúc đó) — khi đổi, giữ thứ tự guard trước, kiểm tham số sau.

**Lỗi tầng xác thực.** Body vẫn `{error, detail}` nhưng hiện `detail` = chính mã lỗi (chưa có câu
tiếng Việt); 500 → `internal_error`. Mọi response có `Cache-Control: no-store`. 401 hiện **không**
gửi header `WWW-Authenticate`.

### 2.3 Phạm vi dữ liệu theo operator

**Từ T209 (BR-P58, quyết định của Ân 01/12/2026): phạm vi là MỘT TRẠM.** Mỗi trạm có tối đa một tài
khoản Operator (`operator_staff.site_id`, UNIQUE, migration 0041); tài khoản chỉ thấy và chỉ tác động
lên trụ của trạm đó. Id thuộc trạm khác — kể cả trạm khác của cùng đơn vị — trả **404 `not_found`**
như không tồn tại; tham số `site_id` (lọc `charge-points`, `revenue`) khác trạm của mình cũng **404**
(trước T209: kết quả rỗng 200). Bảng route và cách lọc: mục "T209" cuối file. Đoạn dưới là quy tắc
cũ theo đơn vị, vẫn đúng ở mức đơn vị (trạm luôn thuộc đơn vị của tài khoản).

Mọi route `/operator/v1` chỉ trả và chỉ cho tác động lên trụ thuộc site của operator người gọi
(BR-P11, BR-P16). Tài nguyên của operator khác trả **404 `not_found`** như không tồn tại
(cách của `SessionReviewService`: không lộ dữ liệu liên-operator). Ngoại lệ có sẵn trong code:
onboarding vào site của operator khác trả 403 `site_of_other_operator` (SD-5a) vì site là thứ người
dùng chọn từ danh sách của mình, nhận 403 nghĩa là dashboard có lỗi.

Tham số **lọc** của danh sách và báo cáo (`site_id` của `charge-points` và của `revenue`) chỉ thu hẹp
trong phạm vi operator người gọi: id của operator khác cho kết quả **rỗng** (200), như id không tồn
tại — cùng cách `GET /operator/v1/charge-points?site_id=` đang làm (T108, 20/11).

### 2.4 JSON, lỗi, phân trang

- snake_case, id bigint dạng chuỗi, tiền VND nguyên, điện năng Wh nguyên, thời điểm ISO 8601 UTC,
  ngày (`date`) theo lịch Asia/Ho_Chi_Minh — như Driver API §8.
- Lỗi luôn `{error, detail}` (tầng xác thực hiện để `detail` = mã lỗi — §2.2a). Mã đã có trong code giữ nguyên văn: `ConsoleError` (`station_offline`,
  `sessions_active`, `fault_not_acknowledged`, `reset_in_progress`, `station_error`…),
  `OnboardingError`, `SessionReviewError`, `ChargingError` (`recovery_*`).
- Danh sách: `page` (từ 1) + `page_size` (1–100, mặc định 50) → `{items, total, page, page_size}`,
  giống `/stations` của tài xế. Riêng nhật ký OCPP giữ con trỏ `after` + `limit` (≤ 500) của console vì
  màn hình poll đuôi log.
- Phiên chỉ có `payment_mode` ∈ {`csms_billed`, `unattributed`}; thẻ RFID chỉ có
  `card_kind` ∈ {`online`, `free_vend`} — theo T110 (đang làm song song). Charging Credit giữ đúng
  tên Charging Credit (khoản trả trước, ADR-0013).

### 2.5 Lệnh và idempotency

- Lệnh xuống trụ qua `POST /operator/v1/charge-points/{id}/commands` trả **202** + `RemoteCommand`
  (bảng `remote_commands` đã có, migration 0001), kết quả đọc ở `GET /commands/{id}` — đúng WP2 §4.2
  "lệnh điều khiển là bất đồng bộ". Console hiện chờ đồng bộ tối đa 15 s rồi trả 200; route mới không
  chờ.
- Ngoại lệ có chủ đích: `POST /faults/{id}/reset` **giữ đồng bộ** như console (WF-04) vì kết quả
  Accepted/Rejected quyết định trạng thái sự cố (STM-6 t4/t6) ngay trong response.
- Header `Idempotency-Key` (8–64 ký tự; 64 vì cột `remote_commands.idempotency_key` là varchar(64))
  bắt buộc ở: gửi lệnh, Reset sự cố, đặt biểu giá, thử lại hoá đơn. ⊕ 27/11 (hoàn tiền thủ công): các lệnh
  hoàn tiền (`top-ups/{id}/refund`, `late-refund`, `refunds/{id}/confirm|fail|redo`) **nhận key nhưng
  không lưu** (như đặt biểu giá): gửi lại bị chặn bởi state machine (STM-4 / STM-10) và UNIQUE mã hoàn của
  cổng, nên không có `idempotency_conflict`. Cùng key +
  cùng body trong 24 giờ → trả lại response cũ, không gửi lệnh lần hai; cùng key khác body → 409
  `idempotency_conflict`. Tình huống: nhân viên bấm "Dừng sạc", Wi-Fi rớt, dashboard gửi lại cùng key →
  CSMS không gửi RemoteStop thứ hai.
- Các hành động đi theo state machine (acknowledge, close, resolve, lock…) không cần key: gọi lại lần
  hai trả 409 `invalid_transition` / `not_in_review`, không ghi gì.

### 2.6 Realtime

Không có trong v0.1. Dashboard poll REST (danh sách trụ 5 s, sự cố 5 s, lệnh đang chờ 2 s). Khi có
SSE/Socket.IO (`alert.raised`, `alert.updated`, `alert.resolved`, `command.result` — WP2 §4.3, WF-04 #8)
thì sự kiện chỉ là gợi ý, REST vẫn là sự thật (ADR-0006).

### 2.7 Triển khai / bảo mật

Tình huống: FE-01d mở dashboard trên staging qua Caddy (`https://$DOMAIN/`), CSMS vẫn một cổng 3000.
Cổng đó đang chở **cả** console cũ chưa xác thực lẫn các bề mặt có JWT, nên phải giữ bốn luật:

1. **Caddy chỉ chuyển đúng các tiền tố có xác thực**: `/api/auth/v1/*`, `/api/operator/v1/*`,
   `/api/admin/v1/*` (và `/api/driver/*` cho app tài xế — Driver API tự kiểm JWT). **Không** chuyển
   nguyên `/api/*`, cũng không chuyển `/api/admin/*` hay `/api/operator/*`: console cũ ở
   `/api/admin/*` (RemoteStop, Reset sự cố, ngắt kết nối trụ, đăng ký serial `POST /api/admin/charge-points`)
   và `/api/operator/charge-points/{id}/activate` **chưa xác thực** và chạy chung cổng 3000 — chỉ được tới
   bằng SSH tunnel như hiện nay (`infra/staging/Caddyfile`, `DEV-ACCESS.md`). Khớp có dấu `/` sau
   `v1` (`/api/admin/v1/*`), **không** viết `/api/admin/v1*`: `/api/admin/v1abc` không khớp
   `OPERATOR_API_PATH` nên CSMS giao nó cho console chưa xác thực. Phác thảo:

   ```caddy
   @authed path /api/auth/v1/* /api/operator/v1/* /api/admin/v1/* /api/driver/*
   handle @authed {
   	reverse_proxy csms:3000
   }
   ```

   Còn `CONSOLE_ALLOW_NON_LOOPBACK=true` trong compose staging thì luật này là hàng rào duy nhất;
   mỗi lần sửa Caddyfile phải thử `curl https://$DOMAIN/api/admin/stations` → không được ra 200.
2. **Giới hạn đăng nhập phải đọc IP thật sau proxy.** `StaffAccounts.login` nhận
   `req.socket.remoteAddress`; sau Caddy đó là IP của Caddy, nên mọi người dùng chung một bộ đếm
   "20 lần / 60 s theo IP" (một kẻ dò mật khẩu khoá đăng nhập của cả nhóm 15 phút) và bộ đếm
   "email + IP" thành "theo email". Trước khi mở qua Caddy, route đăng nhập phải lấy giá trị **cuối**
   của `X-Forwarded-For` khi có cờ tin proxy, như `OCPP_TRUST_PROXY` của cổng OCPP
   (`ocpp-server.ts` `clientIp`). Driver API (`driver.http.ts`) đang cùng tình trạng. Việc của code
   (Nghĩa / FE-01d), hợp đồng chỉ ghi yêu cầu.
3. **CORS khi cùng origin.** Trình duyệt gửi header `Origin` cả với `POST` cùng origin, nên khi
   dashboard ở `https://$DOMAIN` gọi `POST /api/auth/v1/login`, listener hiện tại (chỉ cho phép
   localhost) sẽ trả 403 `forbidden_origin`. FE-01d cần thêm origin staging vào danh sách cho phép
   (đọc từ biến môi trường, không dùng `*`) — câu hỏi N8.
4. **Đặt đủ cả ba `DASHBOARD_JWT_*` cùng lúc.** `DASHBOARD_JWT_SECRET_BASE64` (sinh
   `openssl rand -base64 32`, **khác** `DRIVER_API_JWT_SECRET_BASE64`), `DASHBOARD_JWT_ISSUER`,
   `DASHBOARD_JWT_AUDIENCE` (sau T125 thêm `DASHBOARD_JWT_REFRESH_TTL_S`, tuỳ chọn, đề xuất mặc định
   43 200). Trống cả ba → CSMS chạy, mọi route dashboard 503 `auth_unavailable`;
   **đặt thiếu một** (hoặc khoá không phải base64 chuẩn của ≥ 32 byte) → `loadDashboardAuthConfig`
   ném lỗi và **CSMS không khởi động**. Trên main 9c90f34, `infra/staging/docker-compose.yml` chưa
   truyền ba biến này vào `csms` và `lib.sh check_env` chưa kiểm chúng (Driver API đã có cả hai) —
   cần thêm trước FE-01d.

Khi đổi khoá dashboard, mọi token đang dùng mất hiệu lực (nhân viên đăng nhập lại); không ảnh hưởng
token tài xế.

## 3. Bảng endpoint theo nhóm

Trạng thái: **đã chạy** = route có trên main, có JWT (đăng nhập đã chạy nhưng thời hạn token còn phải
sửa theo T125) · **console** = logic đã chạy ở console
`/api/admin/*` (chưa xác thực, chưa lọc operator), phải chuyển sang đây · **service** = hàm service có
trong code, chưa có route · **in progress** = đang làm ở nhánh khác · **planned** = chưa có code. Cột
"Người làm" theo WP vì BM04 (nộp 09/11) không có trong repo — Trí sửa nếu lệch phân công. Đường dẫn bỏ
tiền tố `/api`.

### 3.1 Đăng nhập, refresh và hồ sơ người gọi (4)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `POST /auth/v1/login` | công khai | F-13, UC-ACC-04/05, BR-P16, ADR-0018, T125 | **implemented** (900 s + refresh, T125) · Nghĩa (#118, T125) | một endpoint cho nhân viên và Admin; mã lỗi ở §2.2; trả kèm `refresh_token`, `refresh_expires_in` (§2.2b) |
| `POST /auth/v1/refresh` | công khai | F-13, UC-ACC-04/05, BR-P16, T125 (theo BE-21) | **implemented** · Nghĩa (T125) | đổi refresh token lấy access 900 s; không xoay vòng; kiểm lại DB mỗi lần (§2.2b) |
| `GET /auth/v1/me`, `PATCH /auth/v1/me` | operator_staff, admin | F-13, ADR-0035 | **implemented** 0.51.0 · Nghĩa · `account-routes.ts` | hồ sơ của mình; sửa họ tên, SĐT (mục "Tài khoản dashboard") |
| `PUT /auth/v1/me/password` | operator_staff, admin | F-13, NFR-SEC-01, ADR-0035, T272 | **implemented** 0.51.0 · Nghĩa | đổi mật khẩu; mọi phiên khác đăng xuất; trả cặp token mới. T272: cũng là bước bắt buộc của lần đăng nhập đầu |
| `POST /auth/v1/password/reset` | công khai | F-13, ADR-0035, T272 | **implemented** 0.51.0 · Nghĩa | đặt lại mật khẩu bằng mã trong link Admin cho gửi (`POST /admin/v1/users/{id}/password-reset`). T272: không có route tự xin link (`/password/forgot` đã bỏ) |
| `GET /operator/v1/me` | operator_staff | BR-P16, Table 5 #17 | **đã chạy** (FE-01a #118) · Nghĩa | `DashboardUser` phẳng có `operator_id`, `operator_name` |
| `GET /admin/v1/me` | admin | Table 5 #27 | **đã chạy** (FE-01a #118) · Nghĩa | `DashboardUser` không có ba trường Operator |

Bản 10/11 có `POST /{operator,admin}/v1/auth/login` và `/auth/refresh` (6 route). Bản sửa đầu 12/11
(BE-31) bỏ theo ADR-0018: một đăng nhập chung, không refresh. Bản sửa lần 2 12/11 (BE-33) theo quyết
định của Ân: vẫn **một** đăng nhập chung, nhưng **một** refresh chung `/api/auth/v1/refresh` (không
tách theo bề mặt — refresh token không mang `role`, role đọc lại từ DB). Không có `logout` phía server
(`/api/auth/v1/logout` → 404); đăng xuất là xoá token ở dashboard.

### 3.2 Onboarding và sổ đăng ký trụ (11)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /operator/v1/sites` | operator_staff | UC-OPS-01, BR-P11 | **implemented** FE-02 · Nghĩa · `operator-sites.ts` | ô chọn site trong sheet onboarding (màn 19); chỉ site của operator trong token, sắp theo `site_code`; chỉ nhận `page`, `page_size` (1–100, mặc định 50), key khác → 400; trả `SitePage` |
| `POST /operator/v1/charge-points/{id}/activate` | operator_staff | UC-OPS-01, FR-09 | T172 | Body JSON `{}`. Giao sai đơn vị hoặc không có trụ → 404. Đã kích hoạt → 409. Trạm của trụ đang tạm ngừng → 409 `site_suspended` (T224, không ghi gì). Thành công → 201, mật khẩu một lần và thông tin OCPP. |
| `GET /operator/v1/charge-points/unassigned` | operator_staff | UC-OPS-01 | T172 | Danh sách trụ registered tại các site thuộc đơn vị trong token. Hỗ trợ q, page, page_size. |
| `POST /operator/v1/charge-points/{id}/credential` | operator_staff | UC-OPS-01, BR-P49, TC-F09-13 | **done** · `charge-point-onboarding.ts` → `ChargePointOnboardingService.reissueCredential` | cấp **mật khẩu mới** cho trụ của operator trong token đang `awaiting_connection` (mật khẩu lúc onboard bị mất, hoặc kích hoạt lại cho demo); body rỗng / `{}`, query → 400; trụ không có hoặc của operator khác → 404 `charge_point_not_found`; lifecycle khác → 409 `not_awaiting_connection`; 200 `OnboardResult` (mật khẩu hiện **một lần**, `no-store`, không log; mật khẩu cũ hết hiệu lực) |
| `POST /operator/v1/charge-points/{id}/simulator` | operator_staff | UC-OPS-01, QA-12 | **done** QA-13 · `charge-point-simulator.ts` · Trí | **chỉ staging**: có `SIMULATOR_HMI_URL` mới tồn tại (không có → 404 như route lạ). Body đúng `{password}` (mật khẩu vừa hiện khi onboard); kiểm với bản băm đã lưu → sai 403 `wrong_password`; trụ của operator khác / không có → 404; chưa onboard → 409 `invalid_lifecycle`. CSMS gửi identity + mật khẩu + cấu hình từ DB (`dc120:120/60`, `ac22:22`) sang simulator HMI `POST /api/stations` (QA-12), trả 200 `{identity, spec}`; simulator đã có trụ → 409 `already_in_simulator`; không gọi được (5 s) → 502 `simulator_unreachable`. Response onboard có thêm `simulator_available: true` khi bật, để màn 19 hiện nút "Nối bằng simulator". Không lưu/log mật khẩu. **QA-16 (OpenAPI 0.5.0):** onboard xong CSMS tự gọi simulator `POST /api/stations/pending` (identity + cấu hình + mã + tên + địa chỉ, **không có mật khẩu**, timeout 3 s) → simulator hiện trụ "Chờ kích hoạt"; người demo nhập mật khẩu ở trang trụ để nối. Response onboard thêm `simulator_pending` (true = simulator đã nhận; false = lỗi/không trả lời, onboard vẫn 201). Route này vẫn giữ: simulator coi nó là kích hoạt trụ đang chờ |
| `PUT /operator/v1/charge-points/{id}/specs` | operator_staff (ADR-0035: mọi nhân viên, trước là chỉ `manager`) | UC-OPS-01, UC-ADM-03 (phần "update"), QA-23 | **done** QA-23 · `charge-point-specs.ts` · Trí | nhân viên của đơn vị sửa thông số trụ của đơn vị mình **trong CSMS** (không gửi lệnh xuống trụ): body `{rated_power_kw?, connectors: [{connector_no, connector_type, max_power_kw}]}` liệt kê **đúng** các súng hiện có (không thêm / bớt súng); `rated_power_kw` bỏ = giữ nguyên, `null` = không rõ; `max_power_kw` `null` = không rõ, nếu có thì ≤ kW trụ. Trụ không có / của operator khác → 404 `charge_point_not_found`; lifecycle ngoài `awaiting_connection`/`in_service`/`disabled` → 409 `invalid_lifecycle`; trụ có phiên chưa kết thúc (pending/active/paused/stopping/orphaned) → 409 `session_in_progress`; trụ theo danh mục model (QA-17): kW trụ và loại đầu nối cố định → gửi khác 400 `model_mismatch`, chỉ hạ được kW từng súng; body sai / trường lạ (kể cả `operator_id`) → 400 `invalid_input`; query → 400. 200 `ChargePointSpecs`. Ghi log ai đổi gì (chưa có bảng audit). Chi tiết trụ (`GET …/charge-points/{id}`) có thêm `catalog_model_code` để màn 20 khoá ô theo model. Simulator giữ cấu hình lúc onboard cho tới khi thêm lại |
| `POST /operator/v1/charge-points/{id}/disable` | operator_staff | UC-OPS-02, STM-3 #4, ADR-0016 | **done** T177 · `charge-point-onboarding.ts` · Ân | `in_service → disabled` (lifecycle cũ `offline` tính như `in_service`). Body `{note?}` (1…500 ký tự, chỉ ghi log CSMS — chưa có bảng lịch sử lifecycle); trường lạ / note rỗng → 400 `invalid_input`. Trụ không có / trạm khác / Operator khác → 404 `charge_point_not_found`; sai trạng thái → 409 `invalid_transition`; trụ có phiên chưa kết thúc (pending/active/paused/stopping/orphaned) hoặc lệnh bắt đầu từ app/dashboard đang chờ (`driver_charge_intents` chưa nhả súng) → 409 `session_running`. Khoá các súng rồi khoá trụ (cùng thứ tự với lệnh bắt đầu). 200 `LifecycleResult`. Trụ `disabled` vẫn được nối OCPP (`mayConnect`) nhưng tài xế không thấy trong tìm trạm, không tra được mã in / QR, `POST /charges` và lệnh bắt đầu từ dashboard → 409 `connector_unavailable`; quẹt thẻ RFID (kể cả free vend) → OCPP `Authorize` trả `Invalid`. Không gửi `ChangeAvailability` xuống trụ (A2), nên trụ tự cho sạc bằng danh sách thẻ cục bộ / lúc mất mạng thì CSMS vẫn ghi nhận phiên (ADR-0012) |
| `POST /operator/v1/charge-points/{id}/enable` | operator_staff | UC-OPS-02, STM-3 #5 | **done** T177 · `charge-point-onboarding.ts` · Ân | `disabled → in_service`; body, 400 / 404 / 409 `invalid_transition` như `disable`. 200 `LifecycleResult` |
| `GET /admin/v1/network/charge-points` | admin | UC-ADM-07, BR-P38/P39, Table 5 #31 | **implemented** FE-18 · Nghĩa · `admin-network.ts` | màn 31: trụ của mọi operator (trừ dữ liệu lab), cùng trường trực tiếp như `GET /operator/v1/charge-points` (súng, Offline, `status_quality`) + `operator {id, legal_name}` + `open_faults {total, top_severity}`; lọc như màn 18 + `operator_id`; chưa có uptime / utilisation (BR-P43, chờ API metrics) |
| `GET /admin/v1/charge-points` | admin | UC-ADM-03, UC-ADM-07, FR-15 | **partial** BE-44 · `charge-point-onboarding.ts` · Trí | đã làm: `lifecycle`, `q` (tiền tố số seri, mã trụ hoặc model, không phân biệt hoa thường, ≤ 48 ký tự), `page`/`page_size`, mới nhất trước, `RegistryChargePoint` (kèm operator, site; không bao giờ có băm/mật khẩu); chưa làm: `operator_id` (→ 400 `invalid_input`); màn 29 (FE-15) lọc theo `lifecycle`, ô tìm số seri, mục "Chờ đưa vào vận hành" |
| `POST /admin/v1/charge-points` | admin | UC-ADM-03 | T172 | `{serial_number, model_code, site_id}`. Admin có thể đăng ký lại seri cũ còn registered chưa gán site. Trả 201 với site, operator, model. Seri đã gán → 409. Gắn vào trạm đang tạm ngừng → 409 `site_suspended` (T224, không tạo dòng). |
| `GET /admin/v1/charge-point-models` | admin | UC-ADM-03, FR-15 | **done** QA-17 · Trí; T173 · `admin-charge-point-models.ts` · Nghĩa | danh mục model trụ (bảng `charge_point_models`, migration 0034 + 0039), gồm cả model đã ẩn. `active=true` chỉ trả model đang dùng được: màn 29 dựng ô chọn model từ đây. Thêm / sửa / nhập file: §3.8e |
| `GET /admin/v1/charge-points/{id}` | admin | UC-ADM-03 | planned · Ân | |
| `PATCH /admin/v1/charge-points/{id}` | admin | UC-ADM-03, BR-P53, MSG33 | **done** T206 · `charge-point-onboarding.ts` · Trí | đổi site trước khi kích hoạt: body `{site_id}`; chỉ khi trụ `registered`, khác → 409 `not_registered`; trạm đích đang tạm ngừng → 409 `site_suspended` (T224); site / trụ không có → 404; test TC-F14-08. Sửa model, firmware, kW, bảo hành: chưa có task |
| `PUT /admin/v1/charge-points/{id}/free-vend-tag` | admin | UC-ADM-05, BR-P08, BR-P09, ADR-0012 | **done** T196 · `admin-free-vend-tag.ts` · Nghĩa | `{free_vend_tag}`: chuỗi 1–20 ký tự ASCII in được (không khoảng trắng đầu / cuối) hoặc `null` = tắt; chỉ áp cho phiên bắt đầu sau đó (BR-P08). Trả `RegistryChargePoint`. Trụ không có → 404 `charge_point_not_found`; trụ `registered` / `decommissioned` → 409 `charge_point_not_onboarded`; tag trùng mã thẻ đã đăng ký → 409 `tag_conflicts_with_card`; chiều ngược lại `POST …/rfid-cards` trùng tag → 409 `card_conflicts_with_free_vend_tag` (hai chiều cùng một khoá advisory). Màn: sổ đăng ký trụ (màn 29), nút "Đặt mã" / "Sửa mã" từng dòng (mã chỉ hiện trong hộp thoại). Test `test/adm05-free-vend-tag.integration.test.ts` (16 ca) |
| `POST /admin/v1/charge-points/{id}/decommission` | admin | STM-3 #6 | planned · Ân | |

### 3.2b QA-25 — Admin dựng trạm và trụ theo model (30/11/2026)

Bên vận hành nền tảng là bên nhập trụ Ruihua về bán. Khi một đơn vị mua trụ (ví dụ 3 trụ `RHDC120K-D1`
cho trạm Thủ Đức), Admin tạo trạm cho đơn vị đó và chọn **model + số lượng**. CSMS sinh serial
`{mã model}-{nnnnn}` (ví dụ `RHDC120K-D1-00003`) cho từng trụ và **chỉ đăng ký** trụ ở trạm đó
(`registered`), như "Đăng ký trụ" ở sổ đăng ký (WF-05 phương án A).

Trụ chưa có mã in, súng hay mật khẩu. Đơn vị vận hành thấy trụ ở "Chờ kích hoạt"
(`GET /operator/v1/charge-points/unassigned`) và kích hoạt từng trụ ở màn 19
(`POST /operator/v1/charge-points/{id}/activate`): lúc đó CSMS mới sinh mã in `PM-{tiền tố}-{tỉnh}-{nnnn}`,
súng theo danh mục model (QA-17) và mật khẩu Basic Auth (hiện **một lần** cho đơn vị), trụ sang
`awaiting_connection`, và simulator (nếu có) hiện trụ "Chờ kích hoạt". Trước đây trụ vào thẳng
`awaiting_connection` với mật khẩu trả cho Admin, bỏ qua bước kích hoạt của đơn vị. Màn dashboard là
"Trạm & trụ" (`/admin/sites`).

| Endpoint | Role | Trạng thái | Ghi chú |
|---|---|---|---|
| `GET /admin/v1/sites` | admin | **done** QA-25, T224 · `admin-sites.ts` | `{items: AdminSite[], total, page, page_size}`, mới nhất trước. Mỗi trạm có số trụ (tổng, `in_service`, `awaiting_connection`), `models` (`[{model_code, count}]`; trụ `decommissioned` không tính), `status` (`active` / `suspended`) và `has_operator`. T224: lọc ở server bằng `q` (chuỗi con của mã / tên / địa chỉ, bỏ dấu, ≤ 100 ký tự), `status`, `has_operator=true|false`, `operator_id`, `page`, `page_size` (1–500, mặc định 50 — ô chọn trạm tải một lần 500); key khác (kể cả `vinfast_only`), lặp hoặc sai dạng → 400 |
| `GET /admin/v1/sites/{id}` | admin | **done** T224 · `getAdminSite` | một `AdminSite` (trang trạm); không có → 404 `site_not_found`; có query → 400 |
| `POST /admin/v1/sites` | admin | **done** QA-25 · `ChargePointOnboardingService.provisionSite` | tạo trạm cho đơn vị, có thể kèm trụ. 201 `ProvisionSiteResult` |
| `PATCH /admin/v1/sites/{id}` | admin | **done** T207 · `admin-sites.ts` `updateAdminSite` | UC-ADM-11, BR-P53. Sửa `site_name`, `address`, `latitude` + `longitude` (đi cùng nhau, null = xoá); gửi tập con bất kỳ, ít nhất một trường. `site_code` → 400 `invalid_input` ("site_code cannot be changed"); thân rỗng, trường lạ (kể cả `operator_id`) hoặc có query → 400; trạm không có → 404 `site_not_found`. 200 = `AdminSite` như GET. Chỉ sửa dòng `sites` + `updated_at`, không đụng trụ / mã in. Log `site updated: <site_code> by admin <id>`. Test TC-F14-09 |
| `POST /admin/v1/sites/{id}/charge-points` | admin | **done** QA-25 | thêm trụ vào trạm có sẵn, body `{charge_points}` (1–20 trụ). 201 `ProvisionSiteResult`; trạm không có → 404 `site_not_found`; trạm đang tạm ngừng → 409 `site_suspended` (T224, không trụ nào được tạo) |

**Body tạo trạm:**

- bắt buộc `operator_id`, `site_code`, `site_name` (1–120 ký tự);
- `site_code` viết hoa, tối đa 20 ký tự, tỉnh đứng đầu (ví dụ `HCM-TD-03`): phần trước dấu `-` đầu tiên
  là phần tỉnh của mã in;
- tuỳ chọn `address` (tối đa 300 ký tự), `latitude` + `longitude` (đi cùng nhau);
- `charge_points`: `[{model_code, count}]`, mỗi model một dòng, tổng 0–20 trụ.

Công suất, loại súng và số súng **khoá theo model**, không có trường để khai tay; gửi trường lạ → 400
`invalid_input`. Sau khi tạo, quản lý của đơn vị chỉnh thông số ở trang trụ (QA-23).

**Lỗi.** Mọi lỗi đều không để lại dòng nào (một transaction):

- trùng mã trạm → 409 `site_code_exists`;
- model không có trong danh mục → 400 `unknown_model`;
- đơn vị không có → 404 `operator_not_found`;
- đơn vị bị khoá hoặc đã đóng → 409 `operator_not_active`.

**Response.** `charge_points` liệt kê trụ vừa đăng ký: `charge_point_id`, `serial_number`, `model_code`,
`lifecycle: "registered"`. Không có `display_code`, `ocpp_url`, `identity`, `password`,
`simulator_available`, `simulator_pending` (các trường này thuộc response kích hoạt ở màn 19). Trong
`site`, trụ mới tính vào `charge_points` nhưng chưa vào `awaiting_connection`.

**Danh sách trụ của đơn vị.** `GET /operator/v1/charge-points` bỏ trụ `registered` trừ khi lọc
`lifecycle=registered` (trụ chưa kích hoạt nằm ở "Chờ kích hoạt", không lẫn vào danh sách với trạng thái
"mất kết nối").

### 3.3 Giám sát trụ và lệnh từ xa (7)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /operator/v1/summary` | operator_staff | UC-OPS-02/03, Table 5 #17 | **done** FE-03 · `operator-monitoring.ts` · Nghĩa | số trụ theo trạng thái, súng theo nhóm BR-P38, sự cố mở theo mức, hàng việc review / unattributed (cùng luật `listPending`) / T72 (`driver_charge_intents.state='unknown'` chưa gắn phiên) |
| `GET /operator/v1/charge-points` | operator_staff | UC-OPS-02, FR-10, BR-P10, BR-P38/39 | **done** FE-03 · `operator-monitoring.ts` · Nghĩa | lọc `site_id`, `lifecycle` (mặc định ẩn `decommissioned`), `online`, tìm riêng `charge_point_q` (mã / serial / ID trụ) và `site_q` (mã / tên / ID trạm) — FE-07, không phân biệt hoa thường và dấu, ≤ 100 ký tự, cả hai thì phải khớp cả hai; page/page_size; trạng thái OCPP nguyên văn từng súng + `status_quality` (offline 900 s / stale 2 × heartbeat, cùng ngưỡng Driver API); `site.latitude` / `site.longitude` (null nếu trạm chưa có toạ độ) cho bản đồ màn 18 (FE-03c); **thứ tự**: trụ có sự cố đang mở trước, rồi trụ có súng `Faulted`, rồi trụ mất kết nối, sau đó `site_code`, `serial_number` (màn 18 và màn 31 dùng chung) |
| `GET /operator/v1/charge-points/{id}` | operator_staff | UC-OPS-02/04, Table 5 #20 | **done** FE-05 · `operator-monitoring.ts` · Nghĩa | súng, sự cố mở (cùng DTO màn 21, có `allowed_actions`), 20 lệnh gần nhất; trụ của Operator khác hoặc không có → 404; trụ `decommissioned` vẫn xem được theo id |
| `GET /operator/v1/charge-points/{id}/metrics` | operator_staff | UC-OPS-02, FR-10, BR-P43 | đã có | Hai cửa sổ 7 và 30 ngày trong `items`; `connector_no=null` là toàn trụ |
| `POST /operator/v1/charge-points/{id}/commands` | operator_staff | UC-OPS-04, FR-11, BR-P01/P06/P07 | **console** (chỉ remote_stop) · Trí | `action` ∈ `remote_start`, `remote_stop`, `reset`; 202; Idempotency-Key |
| `GET /operator/v1/commands/{id}` | operator_staff | UC-OPS-04 | planned · Trí | đọc `remote_commands` |
| `GET /operator/v1/ocpp-messages` | operator_staff | FE-08, PKG-2 | **console** `messages` · Nghĩa | chỉ trụ của operator; Table 6 chưa có màn hình này (câu hỏi N3) |

### 3.4 Sự cố (6)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /operator/v1/faults` | operator_staff | UC-OPS-03, FR-10, STM-6 | **done** FE-04 · `FaultActions` · Nghĩa | `status=open\|all\|raised\|acknowledged\|resetting\|resolved`, page/page_size → `{items, total, page, page_size}`; lọc `charge_point_id` (FE-05, vẫn giới hạn theo Operator); lọc `severity=critical\|major\|minor\|none` (màn 21 "Mức độ", cùng mức độ hiện trên dòng, tính từ `error_code`) |
| `POST /operator/v1/fault-reports/{reportId}/reject` | operator_staff | UC-OPS-03, WF-04 | Từ chối báo cáo đang chờ của đơn vị | Lưu người xử lý, loại báo cáo khỏi ngưỡng BR-P42. Trả `{id}`; 404 khác đơn vị, 409 `report_not_waiting` nếu đã xử lý hoặc gắn sự cố |
| `GET /operator/v1/fault-reports` | operator_staff | UC-OPS-03, BR-P42, WF-04 | **đã chạy** (màn 21 "Báo cáo chờ xác minh") · Nghĩa · `operator-faults.ts` | `status=waiting` (mặc định, giá trị duy nhất), page/page_size → `{items, total, page, page_size}`. Mỗi dòng một súng có báo cáo tài xế **chưa** thành sự cố: `fault_event_id IS NULL`, chưa xoá nhãn, trong 2 giờ; chỉ trụ của Operator người gọi. Trường: `display_code`, `connector_no`, `connector_status`, `driver_count`, `report_count`, `first/last_reported_at`, `expires_at` (báo cáo mới nhất + 2 giờ), `latest_description`, `latest_report_id`. BR-P42 không đổi: dòng rời danh sách khi tài xế thứ hai báo (thành sự cố ở `GET /faults`) hoặc hết 2 giờ |
| `GET /operator/v1/faults/{id}` | operator_staff | UC-OPS-03, F-05, BR-P58 | **done** · `operator-fault-detail.ts` · Nghĩa | trang chi tiết sự cố màn 21 cho mọi loại sự cố: dòng như danh sách + `source`, `site_id`, `connector_id`, `session` (phiên đang sạc trên súng lúc phát sinh, suy theo súng + thời gian; null nếu không có), `acknowledged_by`, `status_event` (StatusNotification làm phát sinh: mã lỗi OCPP, mã hãng, info; null nếu mất kết nối / tài xế báo), `reports` (mọi báo cáo tài xế, đủ nội dung; `driver_id` null), `resets` (lệnh Reset từ lúc phát sinh, kèm `sent_at`, `error`), `timeline`. Sự cố đơn vị khác hoặc trạm khác (T209) → 404; có query → 400 |
| `POST /operator/v1/faults/{id}/acknowledge` | operator_staff | STM-6 t2 | **console** · Nghĩa | console ghi `acknowledged_by = null`; route mới ghi người gọi |
| `POST /operator/v1/faults/{id}/reset` | operator_staff | STM-6 t4, BR-P07, WF-04 #12 | **console** `resetFault` · Nghĩa | đồng bộ; `type`/`force` chuyển từ query vào body; Idempotency-Key |
| `POST /operator/v1/faults/{id}/close` | operator_staff | STM-6 t7, BR-P42 | **console** · Nghĩa | |
| `GET /operator/v1/faults/stats` | operator_staff | UC-OPS-02, UC-OPS-03 | **đã chạy** (thống kê trang tổng quan, màn 17) | `from`, `to` (ngày, tối đa 366 ngày, như `revenue`); sự cố **phát sinh** trong kỳ của trụ thuộc Operator người gọi: theo ngày (UTC+7) × mức độ, theo nguồn (`faulted` / `offline` / `driver_report`), số đã `resolved`, thời gian xử lý trung bình (giây), 5 trụ nhiều sự cố nhất. Mức độ tính từ `error_code` như danh sách. `operator_id` → 400 |
| `GET /admin/v1/faults/stats` | admin | UC-ADM-07 | **đã chạy** (thống kê trang tổng quan, màn 27) | như route operator, toàn nền tảng (bỏ trạm lab như `/admin/v1/summary`), lọc `operator_id` |
| `GET /operator/v1/home-summary` | operator_staff | UC-OPS-09, BR-P63 | **đã chạy** 0.47.0 · Nghĩa · `home-summary.ts` | thẻ doanh thu trang tổng quan (màn 17) của trạm đang chọn: hôm nay, 7 ngày, tháng này, tháng trước, kèm % so với kỳ trước, và 30 ngày theo ngày; không nhận tham số; chưa được gán trạm → 403 `site_not_assigned` |
| `GET /admin/v1/home-summary` | admin | UC-ADM-10 | **đã chạy** 0.47.0 · Nghĩa | như route operator, toàn nền tảng (màn 27) |
| `GET /admin/v1/faults` | admin | UC-OPS-03, STM-6 | **đã chạy** (T226, tab Sự cố trang trụ Admin) · Nghĩa · `operator-faults.ts` | như `GET /operator/v1/faults` (cùng tham số, cùng kết quả) nhưng mọi Operator; chỉ xem: `POST /admin/v1/faults/{id}/…` → 404 |
| `GET /admin/v1/faults/{id}` | admin | UC-OPS-03 | **đã chạy** (trang chi tiết sự cố của Admin) · Nghĩa · `operator-fault-detail.ts` | như route operator nhưng mọi Operator; `allowed_actions` rỗng, `reports[].driver_id` có giá trị (link trang khách hàng) |

### 3.5 Phiên, đối soát, phiên review / unattributed, khôi phục T72 (15)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /operator/v1/sessions` | operator_staff | UC-OPS-05, FR-13, BR-P08 | **partial** FE-12 · `operator-sessions.ts` · Nghĩa (route) / Trí (service) | đã làm: `queue=unattributed\|review` (mặc định unattributed) + page/page_size, lọc theo operator của token (màn 23); mỗi dòng có `charge_point_serial`, `charge_point_id`, `site_id`, `site_name` (link trang trụ / trạm); chưa làm: lọc status/payment_mode/trụ/thời gian |
| `GET /operator/v1/sessions/{id}` | operator_staff | UC-OPS-05, FR-16, BR-P45 | **done** T221 · Khang · `operator-sessions.ts` | chỉ đọc, chỉ trạm của token (trạm khác → 404); trường + phân rã khung giờ ở §3.9b; T241 kèm `meter_values` (100 mẫu mới nhất) + `meter_values_total` cho biểu đồ điện năng; tạm dừng / bản ghi đối soát: chỉ Admin |
| `GET /operator/v1/sessions/{id}/meter-values` | operator_staff | UC-OPS-05, BR-P58 | **done** T241 · `session-collections.ts` | chỉ đọc, như route admin (§T222: `measurand`, `from`, `to`, phân trang); phiên trạm khác / không có → 404 (kiểm phạm vi trước khi kiểm query); `/pauses`, `/reconciliation-records` vẫn chỉ Admin (Operator → 404) |
| `POST /operator/v1/sessions/{id}/resolve` | operator_staff | UC-OPS-05, STM-1 #17 | **done** FE-12 · bọc `SessionReviewService.resolveReview` · Nghĩa (route) / Trí (service) | body `{resolution, note}`; actor = staff của token |
| `POST /operator/v1/sessions/{id}/assignment-options` | operator_staff | UC-OPS-05 | Tìm tài xế trước khi gán phiên thuộc đơn vị | `{query}` (2–254 ký tự); trả tối đa 10 tài xế đủ điều kiện và `amount_vnd` dự kiến (null nếu chưa tính được) |
| `POST /operator/v1/sessions/{id}/assign` | operator_staff | UC-OPS-05, BR-P06/P08 | **done** FE-12 · bọc `UnattributedSessionService.assign` · Nghĩa (route) / Trí (service, T102) | body `{driver_id, note, expected_amount_vnd?}`; 409 nếu số tiền thay đổi hoặc BR-P08 / đã quyết định, 422 `driver_not_eligible` |
| `POST /operator/v1/sessions/{id}/close` | operator_staff | UC-OPS-05 | **done** FE-12 · bọc `UnattributedSessionService.close` · Nghĩa (route) / Trí (service, T102) | body `{reason, note}` (`reason` a-z0-9_, ≤ 40) |
| `GET /operator/v1/reconciliation-records` | operator_staff | UC-OPS-05, FR-16, Table 7 #6–7 | **console** `reconciliation` · Trí | |
| `GET /operator/v1/charge-intents` | operator_staff | UC-OPS-04, T72 | planned · Trí | hàng việc start không rõ; chưa có hàm liệt kê |
| `GET /operator/v1/charge-intents/{id}/recovery` | operator_staff | T72 | **service** `startRecovery` · Trí | |
| `POST …/charge-intents/{id}/begin-recovery` | operator_staff | T72 | **service** `beginStartRecovery` · Trí | `{note}` bằng chứng bắt buộc |
| `POST …/charge-intents/{id}/complete-recovery` | operator_staff | T72 | **service** `completeStartRecovery` · Trí | |
| `POST …/charge-intents/{id}/restore-connector` | operator_staff | T72 | **service** `restoreRecoveredConnector` · Trí | |
| `POST …/charge-intents/{id}/retry-recovery` | operator_staff | T72 | **service** `retryStartRecovery` · Trí | `{kind: fence\|restore, note}`; RemoteStart không bao giờ gửi lại |
| `POST …/charge-intents/{id}/approve-late-start` | operator_staff | T72, UC-OPS-05 | **service** `approveLateStart` · Trí | |
| `POST /operator/v1/sessions/{id}/recover-stop` | operator_staff | BR-P01, T72, BE-17 | **service** `recoverStop` · Trí | 202 |
| `POST /operator/v1/sessions/{id}/tariff-boundary` | operator_staff | BR-P02, BR-P45, T72 | **service** `recordTariffBoundary` · Trí | 204 |

### 3.6 Biểu giá và khuyến mãi (8, T257: + 6 route giá nháp)

**T209 (02/12, OpenAPI 0.15.0):** Operator chỉ **xem** giá (`GET`); PUT / POST / PATCH trên đường dẫn
operator → **403 `forbidden`**. Admin ghi giá của từng đơn vị dưới `/admin/v1/operators/{operatorId}/…`
cùng body, cùng kết quả, cùng mã lỗi như bốn dòng ghi bên dưới (logic FE-06 giữ nguyên, chỉ đổi người
gọi); đơn vị không có → 404 `operator_not_found`. Cách tính giá không đổi.

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /operator/v1/tariffs` | operator_staff | UC-OPS-06, FR-12, BR-P02 | **implemented** FE-06 · Nghĩa · `operator-pricing.ts` | bản đang hiệu lực + bản sắp hiệu lực; `at` (ngày, mặc định hôm nay giờ VN); 3 band; không `site_id` = biểu chung của đơn vị, `site_id` = trạm của mình (QA-29; trạm khác → 404, T209) |
| `PUT /operator/v1/tariffs?site_id=` | operator_staff | UC-OPS-06, BR-P02, BR-P45, BR-P58 | **implemented** FE-06 · Nghĩa; QA-29 · Trí; T209 · Ân | biểu giá riêng cho **trạm của mình**, từ ngày mai; thiếu `site_id` → 400 `site_id_required` (biểu chung do Admin đặt); trạm khác → 404; các quy tắc khác như dòng Admin |
| `GET /admin/v1/operators/{id}/tariffs` | admin | UC-OPS-06, BR-P58 | **implemented** T209 · Ân | như route operator, cho đơn vị `{id}`; `site_id` tùy chọn (mọi trạm của đơn vị) |
| `PUT /admin/v1/operators/{id}/tariffs` (trước T209: `PUT /operator/v1/tariffs`) | admin | UC-OPS-06, BR-P02, BR-P45, BR-P58 | **implemented** FE-06 · Nghĩa · `operator-pricing.ts` | phủ kín 24 h, không chồng (400 `tariff_gap_or_overlap`); `effective_from` ≥ hôm nay (400 `effective_from_in_past`); không sửa bản cũ (chỉ đặt `effective_to`); bản chưa hiệu lực từ ngày đó trở đi bị thay; bản bắt đầu hôm nay đã có phiên dùng → 409 `schedule_in_use`; `Idempotency-Key` nhận nhưng không lưu |
| `GET /operator/v1/promotions` | operator_staff | UC-OPS-07, FR-12 | **implemented** FE-06 · Nghĩa | `active`, `q` (một phần mã, bỏ dấu), `state=running\|upcoming\|ended`, `from`/`to` (thời điểm ISO, hiệu lực chồng khoảng), `page`/`page_size`; mọi lọc chạy ở server (T210); `active` tính từ `valid_from ≤ now < valid_to`; chỉ xem (T209) |
| `GET /admin/v1/operators/{id}/promotions` | admin | UC-OPS-07, BR-P58 | **implemented** T209 · Ân | như route operator, cho đơn vị `{id}` |
| `POST /admin/v1/operators/{id}/promotions` (trước T209: `POST /operator/v1/promotions`) | admin | UC-OPS-07, BR-P58 | **implemented** FE-06 · Nghĩa | mã duy nhất toàn nền tảng (409 `promotion_code_taken`); chỉ lưu, chưa áp dụng khi tính tiền (K6) |
| `PATCH /admin/v1/operators/{id}/promotions/{pid}` (trước T209: `PATCH /operator/v1/promotions/{id}`) | admin | UC-OPS-07, BR-P58 | **implemented** FE-06 · Nghĩa | loại, giá trị, thời gian; không đổi mã; đã hết hạn → 409 `promotion_expired`; của operator khác → 404 |
| `POST /admin/v1/operators/{id}/promotions/{pid}/deactivate` (trước T209: `POST /operator/v1/promotions/{id}/deactivate`) | admin | UC-OPS-07, BR-P58 | **implemented** FE-06 · Nghĩa | `valid_to = now()` (bảng không có cột active); chưa bắt đầu thì `valid_from` lùi về trước đó; đã hết hạn → 409 `promotion_expired` |
| `GET /operator/v1/tariff-plans`, `GET /admin/v1/operators/{id}/tariff-plans` | operator_staff / admin | UC-OPS-06, BR-P58 | **implemented** T210c · Nghĩa · `tariff-plans.ts` | lịch sử biểu giá (mới nhất trước); lọc `scope=default\|site`, `site_id`, `state=upcoming\|in_use\|ended\|replaced`, `from`/`to` (ngày, chồng khoảng áp dụng; biểu giá bị thay tính ngày bắt đầu), `page`/`page_size`; Operator thấy trạm mình + biểu giá chung, `site_id` trạm khác → 404. T253 (0.39.0): mục có `version_no` |
| `POST …/tariff-plans` | operator_staff / admin | UC-OPS-06, BR-P02, BR-P45 | **implemented** T210c · Nghĩa | `{site_id?, effective_from, periods}` → 201, tạo **và áp dụng ngay** từ ngày đó (00:00 giờ VN; trạm từ ngày mai, giá chung từ hôm nay, 400 `effective_from_in_past`); giá cùng phạm vi bắt đầu đúng ngày đó bị thay (giữ trong lịch sử, `state: replaced`; đã có phiên dùng → 409 `schedule_in_use`); giá đang mở kết thúc ngày trước; giá sắp áp dụng khác ngày được giữ; Operator: chỉ trạm mình (`site_id: null` → 403). T253 (0.39.0): `periods[].days` (khung theo thứ, mỗi thứ phủ kín), Admin thêm `idle_fee` (400 `invalid_idle_fee`; Operator gửi → 403) |
| `GET …/tariff-plans/current?site_id=` | operator_staff / admin | UC-OPS-06, QA-29 | **implemented** T210c · Nghĩa | giá đang áp dụng của trạm và biểu giá chung (`source` `site`\|`operator`, như `tariffScope`) |
| `POST …/tariff-plans/use-default` | operator_staff / admin | UC-OPS-06, QA-29 | **implemented** T210c · Nghĩa | `{site_id?, effective_from ≥ ngày mai}`: giá riêng bắt đầu đúng ngày đó bị thay, giá riêng đang mở kết thúc ngày trước, giá riêng sau đó giữ nguyên; trạm dùng giá chung; không có giá chung ngày đó → 409 `no_default_tariff` |
| `GET …/tariff-plans/{pid}` | operator_staff / admin | UC-OPS-06, BR-P02 | **implemented** T210c · Nghĩa | chi tiết: khung giờ, ngày bắt đầu / kết thúc, trạng thái, người tạo, `replaced_at` / `replaced_by`. Không có sửa, xoá hay áp dụng lại: biểu giá chỉ được tạo mới |
| `POST /admin/v1/tariff-versions` | admin | FR-24, BR-P69 | **implemented** T257 · Khang · `admin-tariff-versions.ts` | `{operator_id, site_id?, effective_from, periods}` → 201 nháp; không có dòng `tariff_periods` nên không ảnh hưởng tính tiền; ngày dự kiến được phép đã qua; giá ≤ 100 000 đ/kWh; đơn vị / trạm không có → 404 |
| `GET /admin/v1/tariff-versions` | admin | FR-24 | **implemented** T257 · Khang | chỉ nháp, mới sửa trước; `operator_id`, `site_id`, `page`/`page_size` tùy chọn |
| `GET /admin/v1/tariff-versions/{id}` | admin | FR-24, BR-P65 | **implemented** T257 · Khang | phiên bản ở mọi trạng thái; `version_no: null` khi còn nháp |
| `PUT /admin/v1/tariff-versions/{id}` | admin | FR-24, BR-P65 | **implemented** T257 · Khang | `{effective_from, periods}` (thay cả hai); không còn là nháp → 409 `tariff_version_immutable` (trước khi kiểm body) |
| `DELETE /admin/v1/tariff-versions/{id}` | admin | FR-24, BR-P65 | **implemented** T257 · Khang | 204; không còn là nháp → 409 `tariff_version_immutable` |
| `POST /admin/v1/tariff-versions/{id}/publish` | admin | FR-24, BR-P65, BR-P69 | **implemented** T257 · Khang | `effective_from` và `expected_draft` là tùy chọn. Pricing Lab gửi `expected_draft` gồm ngày nháp và các khung giá đã mô phỏng. Nháp đã đổi → 409 `tariff_draft_changed`; cùng quy tắc với `POST …/tariff-plans` (xem mục T257-C cuối file) |

GET `/operator/v1/tariffs` và cả hai route tariffs của Admin nhận `site_id` tùy chọn; PUT của Operator bắt buộc `site_id` bằng trạm của tài khoản (T209). Trạm khác (khác đơn vị, hoặc với Operator là trạm khác trạm mình) trả 404. Giá riêng chỉ bắt đầu từ ngày mai (giờ Việt Nam). Khi chọn trạm, `source` cho biết giá đang dùng là giá của trạm hay giá chung.

### 3.7 Doanh thu, giao dịch và CSV (6)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /operator/v1/revenue` | operator_staff | UC-OPS-09, FR-18, BR-P46 | **đã chạy** (T108a) · Khang | `from`, `to` (ngày), `group_by=charge_point\|site\|day`, `site_id`; `operator_id` → 400 |
| `GET /operator/v1/revenue.csv` | operator_staff | UC-OPS-09, BR-P46 | **đã chạy** (T108a) · Khang | cùng truy vấn với JSON |
| `GET /admin/v1/revenue` | admin | UC-ADM-10, BR-P46 | **đã chạy** (T108a) · Khang; `site_id` T173 · Nghĩa | thêm `group_by=operator`, `operator_id`; `site_id` (T173) cho trang một trạm của Admin |
| `GET /admin/v1/revenue.csv` | admin | UC-ADM-10, BR-P46 | **đã chạy** (T108a) · Khang | |
| `GET /admin/v1/transactions` | admin | UC-ADM-10, BR-P46, Table 5 #35 | **đã chạy** (T108b) · Khang | danh sách phiên đã dừng; lọc `from`/`to` (ngày, bắt buộc), `operator_id`, `site_id`, `charge_point_id`, `kind`, `origin`; page/page_size; `totals`, `pending_reconciliation`, `unsettled` của cả kết quả lọc |
| `GET /admin/v1/transactions.csv` | admin | UC-ADM-10, BR-P46 | **đã chạy** (T108b) · Khang | cùng tham số và truy vấn, không phân trang (`page` / `page_size` → 400), dòng cuối `TOTAL`, tối đa 100 000 dòng; đuôi `.csv` như `revenue.csv` |

Định nghĩa ở §4; danh sách giao dịch ở §4.1. Chỉ Admin: màn 35 "Transactions & Revenue" (Table 5)
thuộc Platform Administration; Operator xem doanh thu trạm mình qua `/operator/v1/revenue`.

### 3.8 Tài khoản, role, thẻ RFID (19)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /admin/v1/users` | admin | UC-ADM-01, FR-14, BR-P05 | **implemented** T161 · Nghĩa · `admin-users.ts` | lọc `role`, `account_status`, `operator_id`, `q`; xem §3.8b. T228: `role=staff_all` = `operator_staff` hoặc `admin` (màn Tài khoản nhân sự) |
| `POST /admin/v1/users` | admin | UC-ADM-01/02, BR-P16, BR-P58 | **implemented** FE-19 · Nghĩa · `admin-user-actions.ts` | chỉ `operator_staff`/`admin`; tài xế tự đăng ký (consent BR-P05). T209: `operator_staff` bắt buộc `site_id` (trạm đã có tài khoản → 409 `site_has_operator`, không có → 404 `site_not_found`); đơn vị lấy theo trạm |
| `GET /admin/v1/users/{id}` | admin | UC-ADM-01 | **implemented** FE-19 · Nghĩa | |
| `PATCH /admin/v1/users/{id}` | admin | UC-ADM-01, BR-P58 | **implemented** FE-19 · Nghĩa | họ tên, điện thoại (chuẩn hoá BE-30, `null` xoá; trùng → 409 `phone_taken`). T209: `site_id` giao / đổi / bỏ (`null`) trạm của tài khoản Operator, 409 `site_has_operator`. T228: tài khoản tài xế → 403 `driver_profile_self_only` (kiểm trước body) |
| `PUT /admin/v1/users/{id}/role` | admin | UC-ADM-02, BR-P16 | **implemented** FE-19 · Nghĩa | một role mỗi user; tài xế không đổi role được (409) |
| `POST /admin/v1/users/{id}/lock` | admin | UC-ADM-01, F-13 | **implemented** FE-19 · Nghĩa | `active → suspended`, có hiệu lực ở request kế tiếp |
| `POST /admin/v1/users/{id}/unlock` | admin | UC-ADM-01, F-13 | **implemented** FE-19 · Nghĩa | `closed` không mở lại |
| `POST /admin/v1/users/{id}/password-reset` | admin | F-13, ADR-0035, T272 | **implemented** 0.51.0 · Nghĩa · `admin-user-actions.ts` | gửi link đặt lại mật khẩu tới email chính chủ; nhân viên Operator: Admin bất kỳ, Admin: chỉ Admin chính; 202 (mục "Tài khoản dashboard") |
| `GET /admin/v1/audit-events` | admin (Admin chính) | NFR-SEC-01, ADR-0035 | **implemented** 0.51.0 · Nghĩa · `accounts/admin-audit.ts` | nhật ký thay đổi tài khoản |
| `POST /admin/v1/users/{id}/close` | admin | UC-ADM-01, F-13, WF-02 D6 | **implemented** T228 · Khang · `admin-user-actions.ts` → `billing/admin-account-closure.ts` | tài xế `suspended → closed`, body `{note}`; xem §3.8f |
| `GET /admin/v1/users/{id}/status-events` | admin | UC-ADM-01, F-13 | **implemented** T228 · Khang · `admin-customers.ts` | lịch sử khoá / mở khoá / đóng, mọi role; §3.8f |
| `GET /admin/v1/users/{id}/credit-transactions` | admin | UC-ADM-01 | **implemented** T228 · Khang · `admin-customers.ts` | trang khách hàng, chỉ tài xế; §3.8f; lọc `transaction_type`, `from`, `to` (T233b, §3.9f) |
| `GET /admin/v1/users/{id}/top-ups` | admin | UC-ADM-01, UC-ADM-08 | **implemented** T228 · Khang · `admin-customers.ts` | kèm refund và hoá đơn điện tử; §3.8f |
| `GET /admin/v1/users/{id}/refunds` | admin | UC-ADM-01, WF-02 D1 | **implemented** T228 · Khang · `admin-customers.ts` | refund + điều chỉnh credit, `type`; §3.8f |
| `GET /admin/v1/users/{id}/loyalty` | admin | UC-ADM-01, UC-PAY-04 | **implemented** T228 · Khang · `admin-customers.ts` | tóm tắt điểm + lịch sử; §3.8f |
| `GET /admin/v1/users/{id}/rfid-cards` | admin | UC-ADM-01, UC-ADM-04 | **implemented** T228 · Khang · `admin-customers.ts` | §3.8f |
| `GET /admin/v1/users/{id}/vehicles` | admin | UC-ADM-01 | **implemented** T228 · Khang · `admin-customers.ts` | gồm xe đã gỡ; §3.8f |
| `GET /admin/v1/operators` | admin | UC-ADM-02, BR-P11 | **implemented** FE-18 · Nghĩa · `admin-operators.ts` | để gán nhân viên và lọc báo cáo (màn 31, 28); `status`, `q` (tên hoặc mã số thuế, 0.47.0), `page`/`page_size` (1–100, mặc định 50), sắp theo tên; không có operator lab (LOADTEST01) |
| `GET /admin/v1/rfid-cards` | admin | UC-ADM-04, FR-15, BR-P15 | **implemented local (chưa merge/deploy)** WP3/T146 · `admin-rfid-cards.ts` | |
| `POST /admin/v1/rfid-cards` | admin | UC-ADM-04, BR-P15, BR-P23 | **implemented local (chưa merge/deploy)** WP3/T146 · `admin-rfid-cards.ts` | `card_kind` ∈ `online`, `free_vend` |
| `PATCH /admin/v1/rfid-cards/{id}` | admin | UC-ADM-04, BR-P15 | **implemented local (chưa merge/deploy)** WP3/T146 · `admin-rfid-cards.ts` | gắn/bỏ tài xế, khoá/mở; không đổi loại |

### 3.8a WP3/T146 — sổ thẻ RFID (26/11/2026)

Ba route RFID chạy trên listener CSMS hiện có, sau RolesGuard Admin, trước kiểm query chung.
Không có route xoá. Sai phương thức trả 405 kèm Allow; JWT/role/account được kiểm trước
method, query, body và cả child path lỗi. OPTIONS/CORS giữ quy tắc chung. Chỉ JSON object
≤16 KiB cho POST/PATCH (415 sai media, 413 quá lớn); GET không nhận body. Lỗi luôn
{error, detail}, detail = mã lỗi; không trả lỗi SQL.

GET nhận đúng các bộ lọc card_kind=online|free_vend, status=unlinked|active|blocked,
driver_id (chuỗi bigint dương ≤9223372036854775807), q (tiền tố idTag 1–20 ký tự),
page=1..10000, page_size=1..100 (mặc định 50). Không nhận key lạ/trùng. q là tiền tố
nguyên văn, phân biệt hoa/thường; %, _ và backslash là ký tự thường, không phải wildcard.
ORDER BY id DESC xác định thứ tự; total/items cùng snapshot REPEATABLE READ của một response.
Các lần gọi page riêng có thể thấy dữ liệu mới; API không cấp cursor snapshot xuyên request.
Mọi id tài nguyên được giữ là chuỗi, không chuyển Number. Timestamp trả ISO UTC.

POST chỉ nhận card_identifier, card_kind và driver_id tùy chọn/null. UID không rỗng/trắng,
không control/unpaired surrogate, tối đa 20 Unicode scalar; giữ nguyên từng ký tự, kể cả
số 0 đầu, không trim/chuyển decimal/hex/case. UID/kind bất biến sau đăng ký.
driver_id phải có cả drivers/user đúng role driver (không tự tạo tài khoản); trạng thái
tài xế/credit vẫn do Authorize kiểm theo BR-P23. Không cần credit để đăng ký/liên kết thẻ.

| Thao tác | online | free_vend trong registry |
|---|---|---|
| POST không tài xế | unlinked | active, không tài xế |
| POST có tài xế | active | 409 card_kind_has_no_driver |
| PATCH gắn/đổi tài xế, không status | active, trừ blocked giữ blocked | Có tài xế → 409 |
| PATCH driver_id=null, không status | unlinked, trừ blocked giữ blocked | active/blocked giữ nguyên |
| PATCH status=blocked | blocked, giữ liên kết hiện có | blocked |
| PATCH status=active | Cần tài xế sau cập nhật, thiếu → 400 invalid_input | active, không tài xế |

PATCH phải có ít nhất một trong driver_id, status=active|blocked; không cho gửi unlinked.
Đổi liên kết không tự mở khoá; có thể gắn và mở khoá cùng request. Lock FOR UPDATE tuần tự
hoá thay đổi đồng thời; driver được kiểm trong transaction, lỗi rollback toàn bộ.
issued_at giữ nguyên; mỗi PATCH thành công cập nhật updated_at.
404 driver_not_found cho driver không tồn tại/không đúng quan hệ; 404 not_found cho card
không có; 409 card_already_registered từ unique constraint kể cả cuộc đua đăng ký;
400 invalid_input cho path/id/query/body không hợp lệ. Gửi driver cho free_vend trả 409
card_kind_has_no_driver cả POST/PATCH. Phiên đã bắt đầu giữ owner/payment_mode đã chụp;
không gửi RemoteStop, không thay session, billing hay ledger khi quản lý thẻ.

Phạm vi free_vend: hợp đồng API hiện tại và SessionsService có registry kind free_vend,
active không cần driver. Ghi chú STM-8 v1.1 cũ chỉ nói tag cấu hình theo Charge Point;
registry kind này được hỗ trợ theo hợp đồng hiện tại, không thay đổi cấu hình
charge_points.free_vend_tag, không thêm endpoint per-station, không sửa diagram/policy.

Nghiên cứu trước triển khai (primary đã đọc source/test, không chạy mã upstream):
[SteVe controller](https://github.com/steve-community/steve/blob/d5a5d1e6d1d717279c369e88cbe1bb3c533efc93/src/main/java/de/rwth/idsg/steve/web/api/OcppTagsRestController.java),
[service](https://github.com/steve-community/steve/blob/d5a5d1e6d1d717279c369e88cbe1bb3c533efc93/src/main/java/de/rwth/idsg/steve/service/OcppTagService.java),
[REST tests](https://github.com/steve-community/steve/blob/d5a5d1e6d1d717279c369e88cbe1bb3c533efc93/src/test/java/de/rwth/idsg/steve/web/api/OcppTagsRestControllerTest.java),
[GPLv3 license](https://github.com/steve-community/steve/blob/d5a5d1e6d1d717279c369e88cbe1bb3c533efc93/LICENSE.txt).
SteVe có registry service riêng, bộ lọc, create201, validation400/duplicate422/notfound404,
và Authorize xét blocked/expired. Java/Spring generic OcppTag không phù hợp trực tiếp với
kind/driver/409 contract của PowerMe; thêm stack/dependency sẽ tăng bảo trì. Chọn pattern
nội bộ charge-point-onboarding/admin-platform: TypeScript/native HTTP/RolesGuard/pg,
không dependency mới, giữ server-side role checks, SQL tham số và transaction. Chỉ áp dụng
ý tưởng tách registry và nhóm test hợp đồng; không sao chép GPL code, không cài/chạy upstream.

Kiểm chứng local: test/admin-rfid-cards.integration.test.ts (53 cases HTTP/Postgres),
fe01-dashboard-auth (13), card-authorize (25), tổng 91 pass trên Node 24.22.3 và DB riêng
port 5546. Chưa nghiệm thu staging/hardware. Runner riêng được allowlist thêm suite RFID:
npm run test:driver-discovery -w @powerme/csms -- test/admin-rfid-cards.integration.test.ts
(cần MB03_ALLOW_CREATE_TEST_DATABASE=true và admin URL private của owned local cluster).
Collection và template rỗng: apps/csms/postman/PowerMe-T146-Admin-RFID.postman_collection.json,
PowerMe-T146-Local.postman_environment.json. Không import credentials/token vào workspace cloud.
Script login chỉ dùng pm.variables.set (trong một Collection Runner run); Send riêng lẻ phải
điền giá trị private local/current, shared vẫn rỗng. Không ghi token vào collection/global/shared env.

### 3.8c FE-19 — tạo / sửa / đổi role / khoá tài khoản (27/11/2026)

Làm cho màn 28 (Users & Roles), đúng OpenAPI. Admin chỉ tạo `operator_staff` hoặc `admin`; tài xế tự
đăng ký (consent BR-P05) nên không tạo được và không đổi role được (409 `role_change_not_allowed`).

- `POST /users`: email hạ chữ thường, trùng (không phân biệt hoa thường) → 409 `email_taken`;
  `phone_number` chuẩn hoá BE-30, trùng → 409 `phone_taken`; `operator_id` không có → 404
  `operator_not_found`; `initial_password` bắt buộc (ADR-0035: luật mật khẩu, 10–128 ký tự), băm scrypt như mật khẩu đăng nhập, gửi cho người dùng trong email chào mừng; ghi
  `users` + `admins` hoặc `operator_staff` trong một transaction. 201 `UserAccount`.
- `PUT /users/{id}/role`: đổi chính mình → 409 `cannot_change_own_role`; xoá dòng role cũ, thêm dòng
  role mới. Token cũ hết dùng được ở request kế tiếp (RolesGuard đọc lại DB; refresh trả 401).
- `POST /users/{id}/lock` / `unlock`: body `{note}` 1–500 ký tự; `active → suspended` /
  `suspended → active`, sai trạng thái (kể cả `closed`) → 409 `invalid_transition`; khoá chính mình
  → 409 `cannot_lock_self`. Có hiệu lực ở request kế tiếp (403 `account_locked`), cả Driver API.
  ~~Ghi chú chỉ ghi vào log~~ — từ T228 ghi chú lưu vào `user_status_events` kèm Admin và thời điểm
  (§3.8f).
- Route hành động không nhận query string (400); chỉ `GET /users` (danh sách) nhận query.
- Test: `test/fe19-admin-user-actions.integration.test.ts` (9 ca HTTP / Postgres).

### 3.8f T228 — state machine tài khoản, Admin đóng tài khoản, trang khách hàng (03/12/2026)

OpenAPI 0.23.0. Mọi chuyển `users.account_status` đi qua **một** hàm
(`users/account-state-machine.ts`, `transitionAccount`), trong transaction của bên gọi, khoá dòng
`users` sau ví (thứ tự khoá của T162 giữ nguyên), và ghi một dòng `user_status_events` (migration 0044)
cùng transaction.

Đường dẫn `/users/{id}` và các route con của khách hàng dùng ID thập phân dương trong miền
PostgreSQL `bigint` (tối đa `9223372036854775807`). ID ngoài miền trả `404 not_found`.

| Sự kiện | Từ → đến | Ai | Lý do (`reason`) |
|---|---|---|---|
| `lock` | `active → suspended` | Admin, mọi role (không tự khoá: 409 `cannot_lock_self`) | body `note` |
| `unlock` | `suspended → active` | Admin, mọi role | body `note` |
| `self_close` | `active → closed` | tài xế tự đóng (T162, giữ D-AF / D-AG) | `driver_self_close` (cố định) |
| `admin_close` | `suspended → closed` | Admin, chỉ tài khoản tài xế | body `note` |

Mọi cặp khác (vd. `closed →` bất kỳ, Admin đóng tài khoản `active`, đóng tài khoản staff, khoá khi
đã `suspended`) → 409 `invalid_transition`. Đóng (`self_close` / `admin_close`) tăng `token_version`:
token cũ của app 401 ngay.

- `POST /users/{id}/close` `{note}` (1–500): chỉ tài xế `suspended`. Chặn bởi lý do của T162
  `session_unsettled`, `top_up_pending`, `rfid_hold`, `reservation_active` (API 0.31.0, kèm
  `reservation_no`), `connector_not_released` (API 0.48.0, T253: phí chiếm chỗ chưa chốt vì súng chưa
  rút, kèm `session_id`) → 409 `{error: 'account_closure_blocked', detail, blockers[]}` (cùng dạng với preview
  của app). Admin **không** huỷ được đặt chỗ (API đặt chỗ của Admin chỉ đọc): với `reservation_active`
  chờ đặt chỗ hết hạn (tối đa 15 phút), hoặc nhờ nhân viên vận hành trạm huỷ (không phí), rồi đóng lại;
  hết hạn thì phí không đến vẫn ghi vào ví của tài khoản đang khoá, đúng luật hiện có. Số dư âm và refund đang mở **không** chặn. Thẻ
  `active → blocked` (D-AF). **Không** ghi sổ, không tạo refund, không huỷ điểm. **Ví giữ nguyên trạng
  thái** (`active` / `in_shortfall`): ledger từ chối gần hết bút toán trên ví `closed`, nên đóng ví sẽ
  chặn CSKH ghi sổ về sau. Số dư ≠ 0 → một dòng `account_closure_reviews`, hiện ở
  `GET /billing/exceptions` mục `closed_account_balances` và được đếm vào
  `GET /summary` → `billing_exceptions.closed_account_balances` (cùng điều kiện). 200
  `{user, balance_vnd, closure_review_id, cards_blocked}`.
- `POST /billing/account-closures/{id}/resolve` `{note}` (1–1000): CSKH đã xử lý tiền; chỉ ghi người,
  lúc, ghi chú, không động vào tiền. Đã xử lý → 409 `already_reviewed`; id lạ → 404. Dòng ra khỏi danh
  sách mở. (Đặt dưới `/billing/…` như các route Billing Exceptions khác.)
- `PATCH /users/{id}` với tài khoản tài xế → 403 `driver_profile_self_only`, kiểm trước khi đọc body.
- Trang khách hàng `GET /users/{id}/credit-transactions | top-ups | refunds | loyalty | rfid-cards |
  vehicles`: chỉ tài xế (id không có, hoặc là staff / admin → 404 `not_found`); `status-events` dùng
  cho mọi role. Query chỉ `page` (1–10000), `page_size` (1–100, mặc định 50); key lạ / lặp → 400;
  RolesGuard chạy trước (401 / 403). `{items, total, page, page_size}`, mới nhất trước.
  - `credit-transactions`: dùng lại `creditTransactions` của Driver API (cùng dạng item).
  - `top-ups`: kèm `refund_status` (refund `top_up`) và `invoice {status, invoice_no, issued_at}`.
  - `refunds`: `refunds` + `credit_transactions.adjustment_reason IS NOT NULL` bằng UNION ALL, mỗi dòng
    `type: refund | adjustment`.
  - `loyalty`: `{summary, items, …}` như `GET /api/driver/v1/loyalty` + `/loyalty/transactions`.
  - `rfid-cards`: như `GET /rfid-cards?driver_id=`. `vehicles`: gồm xe đã gỡ (`removed`, `removed_at`).
  - Phiên của khách: `GET /sessions?driver_id=` (T222), không ở đây.
- Test: `test/t228-account-state.integration.test.ts` (19 ca), `test/t228-admin-customers.integration.test.ts`
  (21 ca), `test/migration-0044.integration.test.ts`; self_close trong
  `account-closure.integration.test.ts`; phiên đang chạy khi bị khoá trong
  `wf01-driver-charging.integration.test.ts`.

### 3.8b T161 — danh sách tài khoản `GET /admin/v1/users` (27/11/2026)

Làm trước cho ô chọn tài xế của màn 30 (RFID Cards): `?role=driver&account_status=active&q=…`.
Các route khác của §3.8 (tạo, sửa, đổi role, khoá / mở khoá) vẫn planned (Trí).

- Sau RolesGuard Admin; sai phương thức 405. Bộ lọc đều tuỳ chọn, mỗi key tối đa một lần, key
  lạ / giá trị sai → 400 `invalid_input`: `role` ∈ `driver|operator_staff|admin`,
  `account_status` ∈ `active|suspended|closed`, `operator_id` (nhân viên của Operator đó),
  `q`, `page` (1–10000), `page_size` (1–100, mặc định 50).
- `q` 2–100 ký tự (bỏ khoảng trắng đầu cuối): email hoặc họ tên **chứa** `q`, không phân biệt
  hoa thường; `%`, `_`, `\` là ký tự thường. Thêm cho T161: hoặc số điện thoại **bằng** `q` sau
  khi chuẩn hoá BE-30 (`0901…`, `84901…`, `+84 901…` cùng một số).
- Trả `UserAccountPage` (OpenAPI): `operator` chỉ có với `operator_staff`,
  còn lại `null`. Thứ tự `id DESC`; total / items cùng snapshot REPEATABLE READ.
- Không lọc dữ liệu lab (NFR-03 / RQ1) như `GET /admin/v1/summary`; tìm theo `q` nên ít gặp.
- Test: `test/t161-admin-users.integration.test.ts` (8 ca HTTP / Postgres).

### 3.8d QA-24 — danh mục mẫu xe và nguồn thông số (30/11/2026)

Admin quản lý mẫu xe mà tài xế chọn trong app. Mỗi mẫu xe có nguồn thông số, và CSMS tính mức tin cậy từ
nguồn đó (migration 0037, `docs/NHAT-KY-MIGRATION-0037.md`). Màn dashboard tương ứng là "Mẫu xe" (`/admin/vehicle-models`).

| Endpoint | Role | Trạng thái | Ghi chú |
|---|---|---|---|
| `GET /admin/v1/vehicle-models` | admin | **done** QA-24 · `admin-vehicle-models.ts` | trả `{items,total,page,page_size}`, gồm cả mẫu đã ẩn, mẫu đang hiện xếp trước. Mỗi dòng có `vehicles_in_use`, `spec_confidence` và người/thời điểm sửa gần nhất. T229: nhận `q,brand,is_active,connector_type,page,page_size` |
| `POST /admin/v1/vehicle-models` | admin | **done** QA-24 | xem body và lỗi bên dưới |
| `PATCH /admin/v1/vehicle-models/{id}` | admin | **done** QA-24 | sửa bất kỳ tập con nào của các trường; `{}` → 400; id không có → 404 `vehicle_model_not_found` |

**Body của POST.** Bắt buộc `brand` (1–60 ký tự), `model_name` (1–80), `connector_type`, `spec_source`.
Các trường tuỳ chọn:

- `battery_capacity_kwh`: (0, 1000];
- `rated_range_km`: số nguyên trong (0, 2000];
- `max_dc_kw`, `max_ac_kw`: (0, 1000] hoặc null;
- `is_active`;
- `spec_source_url`: https, tối đa 500 ký tự;
- `spec_source_note`: tối đa 300 ký tự.

**Lỗi.**

- Trường lạ, kể cả `specs_updated_by` → 400 `invalid_input`.
- `manufacturer` hoặc `third_party` mà không có link → 400 `source_url_required`.
- Trùng (`brand`, `model_name`) → 409 `vehicle_model_exists`.
- Thành công: POST trả 201, PATCH trả 200, cả hai kèm `AdminVehicleModel`.

**Không có DELETE.** Muốn bỏ mẫu xe thì đặt `is_active=false`: mẫu biến khỏi danh sách chọn xe của
tài xế, còn xe tài xế đã thêm vẫn giữ.

**Ghi nhận.** Mỗi lần ghi đặt `specs_updated_at=now()` và `specs_updated_by` = Admin của token, không
lấy từ body. Trường mới phía tài xế xem `DRIVER-API-HOP-DONG.md` §18c.

### 3.8e T173 — danh mục model trụ và nhập file danh mục (01/12/2026)

Admin quản lý danh mục model trụ Ruihua trên màn "Model trụ" (`/admin/charge-point-models`), và nhập
nhiều dòng từ file cho cả model trụ lẫn mẫu xe (§3.8d). Migration 0039 (`docs/NHAT-KY-MIGRATION-0039.md`)
thêm `connectors` (súng theo thứ tự), `specs`, `is_active`.

| Endpoint | Role | Trạng thái | Ghi chú |
|---|---|---|---|
| `GET /admin/v1/charge-point-models[?active=true]` | admin | **done** T173 · `admin-charge-point-models.ts` | `{items: ChargePointModel[]}`; model đang dùng được xếp trước. Mỗi dòng có `connectors`, `specs`, `is_active`, `in_use` (số trụ gắn model) |
| `POST /admin/v1/charge-point-models` | admin | **done** T173 | body `ChargePointModelInput` → 201 |
| `PATCH /admin/v1/charge-point-models/{id}` | admin | **done** T173 | tập con các trường; gộp với giá trị cũ rồi kiểm cả model → 200 |
| `POST /admin/v1/charge-point-models/import[?dry_run=1]` | admin | **done** T173 | `{rows: ChargePointModelInput[]}`, 1–100 dòng, khớp theo `code` |
| `POST /admin/v1/vehicle-models/import[?dry_run=1]` | admin | **done** T173 · `admin-vehicle-models.ts` | `{rows: VehicleModelInput[]}`, 1–100 dòng, khớp theo (`brand`, `model_name`) |

**Body model trụ.** Bắt buộc `code` (`^[A-Za-z0-9._-]{2,20}$`), `vendor` (≤ 20), `series` (≤ 10),
`display_prefix` (`^[A-Z0-9]{1,6}$`), `rated_power_kw` > 0, `min_voltage_v` < `max_voltage_v` (số
nguyên ≤ 2000), `connectors`: 1–2 súng `{type: ccs2|chademo|gbt|type2, max_current_a}` theo thứ tự.
Tuỳ chọn `specs` (≤ 20 cặp tên → chữ, chỉ để hiển thị) và `is_active` (mặc định true).

**Cột tóm tắt.** Mỗi lần lưu, CSMS ghi lại `connector_type` = loại súng 1, `connector_count` = số súng,
`max_current_a` = dòng lớn nhất. Driver API, gợi ý trạm và thời gian còn lại vẫn đọc các cột này.

**Kích hoạt trụ.** `POST /operator/v1/charge-points/{id}/activate` (và cấp trụ theo lô §3.2b) sinh súng
theo `connectors`: súng 2 của model CCS2 + GB/T là `gbt`. Mỗi súng tối đa bằng `rated_power_kw`.

**Luật.**

- Không có DELETE. `is_active=false` ẩn model khỏi `?active=true`; đăng ký trụ mới hoặc cấp trụ theo lô
  với model ẩn → 409 `model_inactive`. Trụ đã đăng ký giữ model.
- Model có `in_use` > 0 chỉ đổi được `is_active` và `specs`; đổi trường khác → 409 `model_in_use`.
- Trùng `code` → 409 `model_code_taken`. Lỗi kiểm → 400 `invalid_input`, `detail` liệt kê mọi lỗi.

**Nhập file (cả hai danh mục).** Dashboard đọc dán từ Excel, CSV hoặc xlsx thành JSON rồi gọi:

1. `?dry_run=1` (hoặc `true`): kiểm từng dòng, trả `ImportResult` = `{dry_run, rows: [{row, key, action:
   create|update|unchanged|null, errors[]}], created, updated, unchanged}`. Không ghi gì.
2. Không có `dry_run`: ghi mọi dòng trong một transaction (khoá bảng, hai lần nhập cùng lúc không tạo
   trùng). Có dòng lỗi → 422 `import_invalid`, thân = `ImportResult` + `error`, `detail`, không ghi dòng nào.

Lỗi theo dòng gồm: trùng khoá với dòng trước, model đang có trụ dùng bị đổi trường khoá, và với mẫu xe,
nguồn `manufacturer` / `third_party` thiếu link. Thân nhập file nhận tới 256 KB (route khác 16 KB).
Mẫu xe nhập file ghi `specs_updated_at` / `specs_updated_by` như POST; trường tuỳ chọn bỏ trống lấy mặc
định (null, `is_active=true`).

Test: `test/t173-charge-point-models.integration.test.ts`.

### 3.9 Tổng quan nền tảng (5) và ngoại lệ thanh toán (10)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /admin/v1/summary` | admin | UC-ADM-07, Table 5 #27 | **done** FE-14 · `admin-platform.ts` · Nghĩa | thống kê chung (20/11): số Operator (đang hoạt động), số trạm, mạng lưới (trụ đang hoạt động online / offline, súng theo nhóm BR-P38, sự cố đang mở theo mức); user theo vai trò (+ bị khoá), trụ theo vòng đời + online (luật offline như operator API), thẻ theo trạng thái, ngoại lệ thanh toán mở theo UC-ADM-08 (khoản trễ chưa hoàn, hoá đơn `needs_review`, refund `failed`; T228: tài khoản Admin đóng còn số dư chưa xử lý, `closed_account_balances`) |
| `GET /admin/v1/sessions?q=` | admin | UC-ADM-07, FR-19, BR-P54 | **done** T151 · Khang · `admin-sessions.ts` | chỉ đọc; tìm theo mã phiên / email tài xế (§3.9a). T222 thêm lọc `status`, `site_id`, `charge_point_id`, `connector_id`, `driver_id`, `payment_mode`, `from`, `to` và phân trang; `operator_id` chưa được hỗ trợ. |
| `GET /admin/v1/sessions/{id}` | admin | UC-ADM-07, BR-P54 | **done** T151 · Khang · `admin-sessions.ts` | chỉ đọc + số đã trừ / đã sửa / còn sửa được + các lần sửa (§3.9a); phân rã khung giờ T221 (§3.9b); T222 trả `meter_values` / `pauses` / `reconciliation_records` thật, tối đa 100 dòng mỗi mảng kèm tổng; xem đầy đủ bằng collection có filter và phân trang (§T222). Admin không giải quyết phiên của operator |
| `POST /admin/v1/sessions/{id}/credit-corrections` | admin | BR-P54, BR-P37, R3 Table 13 #11 | **done** T151 · Khang · `admin-sessions.ts` | bút toán bù cho phiên đã trừ sai (§3.9a) |
| `GET /admin/v1/reconciliation-records` | admin | UC-ADM-07, FR-16 | **console** · Trí | |
| `GET /admin/v1/ocpp-messages` | admin | UC-ADM-07, FE-08 | **console** · Nghĩa | |
| `GET /admin/v1/billing/exceptions` | admin | UC-ADM-08, BR-P13, BR-P44, WF-02 D4 | **done** · Khang · `admin-billing.ts` | màn Billing Exceptions, chỉ đọc: `{generated_at, limit, late_payments, invoices_needs_review, top_up_exceptions, payment_conflicts, closed_account_balances}` (mục cuối: T228, §3.8f), mỗi mục `{total, items}` (tối đa 200 dòng). Thay hai route planned `GET …/top-ups/late-payments` và `GET …/e-invoices?status=needs_review` (đã bỏ ở 0.14.0, T189) |
| `GET /admin/v1/billing/top-ups` | admin | UC-ADM-08, BR-P21 | **done** T233 · Khang · `admin-payments.ts` | màn Giao dịch thanh toán, tab Nạp tiền: mọi top-up, lọc `status`, `from`, `to`, `used_points`, `invoice_status`, `q`; phân trang (§3.9d). Thay mục planned `?status=credited` |
| `GET /admin/v1/billing/top-ups/{id}` | admin | UC-ADM-08, STM-4 | **done** T233 · Khang · `admin-payments.ts` | chi tiết nạp tiền: lịch sử trạng thái, cổng thanh toán, hoá đơn, refund, bút toán, `recheck_eligible` (§3.9d) |
| `GET /admin/v1/billing/refunds/{id}` | admin | STM-10, BR-P51 | **done** T233b · Khang · `admin-payments.ts` | chi tiết hoàn tiền: top-up gốc, đợt đóng tài khoản, lịch sử, hoá đơn điều chỉnh, bút toán, `actions` (§3.9f) |
| `GET /admin/v1/billing/refunds/all` | admin | STM-10, BR-P51 | **done** T233 · Khang · `admin-payments.ts` | refund mọi trạng thái, lọc `status`, `kind`, `from`, `to`; phân trang, mới nhất trước (§3.9d). Hàng chờ CSKH `GET …/billing/refunds` giữ nguyên |
| `GET /admin/v1/billing/ledger` | admin | FR-07, BR-P54 | **done** T233 · Khang · `admin-payments.ts` | sổ cái toàn hệ thống, lọc `driver_id` (T233b), `transaction_type`, `adjustment_reason`, `from`, `to` (§3.9d) |
| `POST /admin/v1/users/{id}/credit-adjustments` | admin | BR-P54 | **done** T233 · Khang · `admin-credit-adjustments.ts` | điều chỉnh credit thủ công + `Idempotency-Key`; 201 ghi sổ / 202 chờ duyệt (§3.9d) |
| `GET /admin/v1/credit-adjustments` | admin | BR-P54 | **done** T233 · Khang · `admin-credit-adjustments.ts` | danh sách / hàng chờ duyệt (`status`), phân trang |
| `POST /admin/v1/credit-adjustments/{id}/approve` | admin | BR-P54 | **done** T233 · Khang · `admin-credit-adjustments.ts` | Admin khác người tạo duyệt → ghi sổ; 409 `self_approval_forbidden` / `invalid_transition` / `account_closed` / `closed_account_overdraw` |
| `POST /admin/v1/credit-adjustments/{id}/reject` | admin | BR-P54 | **done** T233 · Khang · `admin-credit-adjustments.ts` | body `{note}`; người tạo được tự từ chối (= huỷ); 409 `invalid_transition` |
| `POST /admin/v1/billing/top-ups/{id}/refund` | admin | SD-2e, BR-P21, BR-P51 | **done** · Khang · `admin-billing.ts` | 202 `{refund_id, status: requested, amount_vnd}`; 404 `not_found`; 409 `not_refundable` / `account_closed`; 422 `insufficient_available_balance` (WF-02 D10) |
| `POST /admin/v1/billing/top-ups/{id}/late-refund` | admin | SD-2e, BR-P13, BR-P51 | **done** · Khang · `admin-billing.ts` | 202 như trên (`amount_vnd` = khoản trễ); 404; 409 `no_late_payment` / `already_requested` |
| `POST /admin/v1/billing/top-ups/{id}/recheck` | admin | SD-2b, STM-4, BR-P13, WF-02 D4 | **done** · Khang · `admin-billing.ts` | "Kiểm tra lại" top-up `expired` còn ngoại lệ chưa ngã ngũ (querydr một lần). 200 `{top_up_id, result}`; `still_unresolved` thêm `reason`, `response_code?`, `transaction_status?`, `retry_after_minutes: 15`, `hint` (trường body, **không** có header `Retry-After`); 404; 409 `not_eligible` + `reason`; 503 `payment_unconfigured` |
| `POST /admin/v1/billing/top-ups/{id}/exception-reviewed` | admin | BR-P13, WF-02 D4 | **done** · Khang · `admin-billing.ts` | 200 `{top_up_id, exception_kind, exception_reviewed_at, already_reviewed}`; 404; 409 `no_exception` |
| `POST /admin/v1/billing/payment-conflicts/{id}/review` | admin | BR-P13, WF-02 D10 | **done** · Khang · `admin-billing.ts` | body `{note}` (1–1000 ký tự) → 200 `{conflict_id, reviewed_at, reviewed_by, review_note}`; 404; 409 `already_reviewed` |
| `POST /admin/v1/billing/account-closures/{id}/resolve` | admin | UC-ADM-08, WF-02 D6 | **done** T228 · Khang · `admin-billing.ts` | body `{note}` (1–1000) → 200 `{review_id, resolved_at, resolved_by, resolution_note}`; 404; 409 `already_reviewed`; không động vào tiền (§3.8f) |
| `POST /admin/v1/billing/e-invoices/{id}/retry` | admin | SD-2c, STM-7, BR-P44 | **done** · Khang · `admin-billing.ts` | `needs_review → requested`, giữ `attempt_count`, worker gửi ở lượt sau. 202 `{e_invoice_id, status: requested, attempt_count}`; 404; 409 `invalid_state` |
| `GET /admin/v1/billing/refunds?status=requested\|failed` | admin | STM-10, BR-P51, WF-02 D1 | **done** · Khang · `admin-billing.ts` | danh sách chờ CSKH: mặc định `requested` + `failed` (gồm `account_closure`), cũ nhất trước, `{generated_at, limit, total, items}`; item đủ để tra giao dịch trên cổng (WF-02 D10). ⊕ T162 (29/11, OpenAPI 0.7.0): item thêm `blocks_account_closure` (boolean, suy ra, không cột) = refund `requested` / `failed`, kind khác `account_closure`, tài khoản chưa `closed` — refund này đang chặn tài xế đóng tài khoản (lý do `refund_open`, WF-02 D6). Mã `closure_ref` (`DC-{driver_id}-{giờ VN}`) tài xế báo CSKH: tra tài xế bằng `GET /admin/v1/users/{driver_id}`; chưa có route tra theo nguyên mã |
| `POST /admin/v1/billing/refunds/{id}/confirm` | admin | SD-2e, STM-10 #2, BR-P51 | **done** · Khang · `admin-billing.ts` | body `{gateway_refund_no}` → 200 `{refund_id, status: done, gateway_refund_no, completed_at, already_done}`; 409 `refund_no_used` / `invalid_transition` |
| `POST /admin/v1/billing/refunds/{id}/fail` | admin | SD-2e, STM-10 #3, BR-P51 | **done** · Khang · `admin-billing.ts` | body `{reason}` → 200 `{refund_id, status: failed, failure_reason}`; 409 `invalid_transition` |
| `POST /admin/v1/billing/refunds/{id}/redo` | admin | SD-2e, STM-10 #4, BR-P51 | **done** · Khang · `admin-billing.ts` | 200 `{refund_id, status: requested}`; 409 `invalid_transition` |

Không còn route Admin "hoàn tiền tài khoản đóng": hệ thống tự hoàn khi tài xế đóng (WF-02 D6, 09/11),
nên `credit-accounts/{id}/closure-refund` trong mock dashboard bỏ.

### 3.9a T151 — Admin sửa số tiền phiên bằng bút toán bù (01/12/2026)

Phiên `csms_billed` đã quyết toán mà bị trừ sai (mất thẻ, tranh chấp, trụ báo sai kWh) được trả lại tiền
bằng một dòng `adjustment` **dương**, lý do `session_correction` (migration 0038). Dòng `session_debit`,
bảng kê của phiên và các dòng sổ cũ không đổi (R3 v2 Table 13 #11). Không có hoá đơn điều chỉnh: hoá đơn
điện tử xuất theo top-up, không theo phiên. Code: `operator-api/admin-sessions.ts` →
`billing/session-correction.service.ts`.

**`GET /admin/v1/sessions`** — query (khoá lạ → 400 `invalid_input`):
- `q` (sau trim 1–254 ký tự):
  - toàn chữ số → phiên có mã bằng `q`, **hoặc** email tài xế chứa `q`;
  - còn lại → email tài xế chứa `q`.
  Không phân biệt hoa thường; `%` `_` `\` theo nghĩa đen, như `admin-users`.
- `page` (mặc định 1), `page_size` (1–50, mặc định 50).
- Thiếu `q` → phiên mới nhất.

Trả `{items, total, page, page_size}`, phiên mới nhất trước. Mỗi item gồm:
- các trường `SessionListItem`: `id, transaction_no, charge_point_id, serial_number, connector_no, id_tag,
  origin, payment_mode, status, started_at, ended_at, meter_start_wh, meter_stop_wh, energy_wh,
  stop_reason, delivered_offline, debit_vnd`. `started_at` / `ended_at` theo đồng hồ CSMS
  (`received_*`);
- trường T151:
  - `driver` (`{id, email}` hoặc `null`), `site_id`, `site_name`;
  - `corrected_vnd`: tổng các lần sửa.
- T253 phần C (API 0.48.0): `idle_fee_vnd`, `idle_minutes` — phí chiếm chỗ đã chốt (dòng sổ cái
  `idle_fee`; 0 = không thu) và số phút đã tính; `null` khi chưa chốt hoặc phiên không có phiên bản giá.
  `debit_vnd` vẫn chỉ là tiền điện. Có cả ở danh sách / chi tiết phiên của Operator.

**`GET /admin/v1/sessions/{id}`** — item như trên, thêm:
- `cp_started_at`, `cp_stopped_at`;
- `points_earned`: điểm earn của phiên, `null` nếu không có dòng earn;
- `correctable_vnd` = `debit_vnd − corrected_vnd`, bằng 0 khi không sửa được;
- `correction_blocked_reason`: `null` · `session_not_billed` · `account_closed` · `fully_corrected`
  (dashboard dùng để ẩn nút);
- `corrections[]`, cũ trước: `{id, created_at, amount_vnd, balance_after_vnd, created_by: {id, email},
  note, points_reversed, points_not_reversed}`.

Không có phiên → 404 `not_found`.

**`POST /admin/v1/sessions/{id}/credit-corrections`**
- Header `Idempotency-Key` bắt buộc, đúng một header, theo schema `IdempotencyKey` (8–64 ký tự
  `[A-Za-z0-9._:-]`). Thiếu, sai hoặc lặp → 400 `invalid_idempotency_key`.
- Khác các lệnh hoàn tiền (§2.5, nhận key nhưng không lưu): key **được lưu** ở
  `credit_transactions.idempotency_key` (UNIQUE, không hết hạn), vì bút toán bù không có khoá tự nhiên
  nào khác.
- Body `{amount_vnd, note}`:
  - `amount_vnd`: số nguyên > 0, tiền trả lại cho tài xế;
  - `note`: 10–500 ký tự sau trim, lưu bản đã trim.
  Trường lạ / sai kiểu → 400 `invalid_input`.
- Thành công → **201** kèm `{id, session_id, amount_vnd, balance_after_vnd, points_reversed,
  points_not_reversed, corrected_vnd, correctable_vnd, created_by: {id, email}, note, created_at}`.
  `corrected_vnd` / `correctable_vnd` tính tới chính lần sửa này.
- Gửi lại cùng key + cùng (phiên, số tiền, ghi chú) → **200**, đúng body cũ, không ghi gì.

| Điều kiện | HTTP | `error` |
|---|---|---|
| body / query sai, trường lạ | 400 | `invalid_input` |
| thiếu / sai / lặp header Idempotency-Key | 400 | `invalid_idempotency_key` |
| không token / token sai | 401 | như guard |
| không phải admin | 403 | như guard |
| phiên không tồn tại | 404 | `not_found` |
| phiên không `csms_billed`, không có tài xế, hoặc chưa có `session_debit` | 409 | `session_not_billed` |
| tổng đã sửa + `amount_vnd` > số đã trừ | 409 | `correction_exceeds_debit` |
| ví tài xế đã đóng (hoàn qua luồng đóng tài khoản) | 409 | `account_closed` |
| cùng key, khác phiên / số tiền / ghi chú | 409 | `idempotency_conflict` |
| CSMS dựng thiếu service billing | 503 | `billing_unavailable` |

**Ghi trong một transaction**, khoá theo thứ tự D9 của quyết toán: phiên → `credit_accounts` →
`loyalty_accounts`. Tổng đã sửa được đọc sau khi khoá ví, nên hai request song song không vượt được số đã
trừ. Bút toán bù cộng vào ví như tiền vào: ví đang âm mà sau bù đủ mức tối thiểu (BR-P18) thì tài xế sạc
lại được bằng app lẫn thẻ RFID.

**Điểm (BR-P37, Ân chốt 01/12).** Điểm cần trừ ở lần này:
`min(earn, floor(earn × tổng_đã_sửa_sau_lần_này / debit)) − Σ(points_reversed + points_not_reversed của
các lần trước)`, tối thiểu 0.
- Tính trên tổng tích luỹ nên nhiều lần sửa nhỏ không bị floor làm lệch. Sửa hết debit thì trừ đúng bằng
  điểm earn.
- Chỉ trừ điểm còn sống: lô earn của chính phiên trước, thiếu thì các lô khác theo FIFO. Mỗi lô một dòng
  `loyalty_transactions` loại `adjust` (points âm), kèm `session_id` và `expires_at` của lô.
- Phần thiếu ghi vào `points_not_reversed` và bỏ qua thật: không để điểm âm, lần sau không đòi lại.
- Phiên không có dòng earn → không ghi dòng điểm.

**Ghi nhận.** Người ghi lấy từ token, lưu ở `created_by_user_id` (FK `admins`), không lấy từ body. Log có
cấu trúc `session_credit_correction` gồm `session_id, admin_id, credit_transaction_id, amount_vnd,
points_reversed, points_not_reversed`, **không** ghi ghi chú. App tài xế thấy dòng này trong lịch sử
Charging Credit với `adjustment_reason = session_correction` (`DRIVER-API-HOP-DONG.md`).

### 3.9b T221 — phân rã khung giờ trong chi tiết phiên (03/12/2026, OpenAPI 0.17.0)

`GET /admin/v1/sessions/{id}` và route mới `GET /operator/v1/sessions/{id}` cùng trả năm trường (hàm
chung `sessions/session-breakdown.ts`; bảng kê của app tài xế dùng cùng hàm). Mọi số đọc từ dữ liệu đã
chốt lúc quyết toán (`session_tariff_segments`, `charging_statements`), **không tính lại giá**.

| Trường | Ý nghĩa |
|---|---|
| `segments[] {label, from, to, energy_wh, price_per_kwh_vnd, amount_vnd}` | một dòng mỗi phần phiên trong một khung giá, sắp theo `from`; `label` = `tariff_periods.band`; giá lấy qua `tariff_period_id` |
| `gross_vnd` | tiền cả phiên làm tròn **một lần** trên tổng milli-VND (BR-P45), **trước ưu đãi** và trước khi giới hạn theo credit |
| `rounding_vnd` | `gross_vnd − Σ segments[].amount_vnd`; có thể âm, độ lớn không quá số dòng |
| `discounts {plan, promotion}` | (0.56.0, T259) ưu đãi đã trừ: `plan {plan_name, amount_vnd}`, `promotion {promotion_code, amount_vnd}`; phần không giảm đồng nào là `null` |
| `credit_capped_vnd` | `gross_vnd − ưu đãi − số đã trừ` (`charging_statements.amount_vnd`): phần không trừ vì khoản giữ / số dư không đủ lúc quyết toán; phiên thường = 0 |

`segments[].amount_vnd` = `round_half_up(exact_amount_milli_vnd / 1000)`, làm tròn riêng từng dòng
(dòng cũ chưa có `exact_amount_milli_vnd` dùng `amount_vnd` đã lưu). Bất biến:
`Σ segments[].amount_vnd + rounding_vnd − ưu đãi gói − khuyến mãi − credit_capped_vnd = debit_vnd`. Phiên
chưa quyết toán → `segments: []`, ba số và `discounts` là `null`. Sửa tiền phiên (§3.9a) không đổi các số này.

**`GET /operator/v1/sessions/{id}`** (mới, chỉ đọc, role `operator_staff`, tài khoản đã giao trạm):
- Chỉ phiên trên trạm của token (`st.operator_id` + `st.id` từ RolesGuard). Trạm khác hoặc không có
  phiên → **404** `not_found` (không 403, để không lộ phiên có tồn tại hay không).
- id sai dạng (`/sessions/abc`) hoặc có query → 400 `invalid_input`; không token → 401; sai role
  (admin, tài xế) → 403.
- Trường: như item admin (§3.9a) + `cp_started_at`, `cp_stopped_at` + bốn trường trên, **bỏ**
  `driver`, `corrections`, `points_earned`, `correctable_vnd`, `correction_blocked_reason` (không lộ
  thêm thông tin tài xế so với `GET /operator/v1/sessions`; T236 sẽ che theo role sau).
- T241: thêm `meter_values` (tối đa 100 mẫu mới nhất, cùng dạng `MeterValue` của Admin) và
  `meter_values_total`; không có `pauses` / `reconciliation_records`.

```json
{
  "id": "812", "transaction_no": 41, "charge_point_id": "9", "serial_number": "RH-D1-0009",
  "connector_no": 1, "id_tag": "APP-7F3A", "origin": "app_qr", "payment_mode": "csms_billed",
  "status": "reconciled", "started_at": "2026-12-03T04:30:00.000Z",
  "ended_at": "2026-12-03T05:30:00.000Z", "meter_start_wh": 1000, "meter_stop_wh": 3000,
  "energy_wh": 2000, "stop_reason": "Remote", "delivered_offline": false, "debit_vnd": 8400,
  "site_id": "3", "site_name": "Trạm Quận 7", "corrected_vnd": 0,
  "cp_started_at": "2026-12-03T04:30:00.000Z", "cp_stopped_at": "2026-12-03T05:30:00.000Z",
  "segments": [
    { "label": "normal", "from": "2026-12-03T04:30:00.000Z", "to": "2026-12-03T05:00:00.000Z",
      "energy_wh": 800, "price_per_kwh_vnd": 3000, "amount_vnd": 2400 },
    { "label": "peak", "from": "2026-12-03T05:00:00.000Z", "to": "2026-12-03T05:30:00.000Z",
      "energy_wh": 1200, "price_per_kwh_vnd": 5000, "amount_vnd": 6000 }
  ],
  "gross_vnd": 8400, "rounding_vnd": 0,
  "discounts": { "plan": null, "promotion": null }, "credit_capped_vnd": 0
}
```

### 3.9d T233 — điều chỉnh credit có duyệt, lịch sử trạng thái thanh toán, Giao dịch thanh toán (04/12/2026, OpenAPI 0.25.0)

Code: `operator-api/admin-credit-adjustments.ts` → `billing/credit-adjustment.service.ts`;
`operator-api/admin-payments.ts` → `billing/payments.query.ts`. Bảng mới `credit_adjustments`,
`payment_status_events` (migration 0050). Logic quyền và trạng thái ở BE; dashboard chỉ hiển thị.

**Điều chỉnh credit thủ công** (state machine `billing/credit-adjustment-state-machine.ts`):
- `POST /admin/v1/users/{id}/credit-adjustments`:
  - body `{amount_vnd, reason_code, note}`, không trường lạ;
  - `amount_vnd`: số nguyên ≠ 0, |giá trị| ≤ 1.000.000.000, âm = trừ ví;
  - `reason_code`: `compensation` · `cs_promotion` · `correction` · `other`;
  - `note`: 10–500 ký tự sau trim;
  - header `Idempotency-Key` bắt buộc, đúng một header, 8–64 ký tự `[A-Za-z0-9._:-]` (như T151);
    sai → 400 `invalid_idempotency_key`;
  - `{id}` phải là tài xế; không có / staff / admin → 404.
  - |`amount_vnd`| ≤ `CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND` (mặc định 500.000) → **201**, đã ghi
    đúng một dòng sổ `adjustment` lý do `manual`, `status = applied`.
  - Lớn hơn → **202** `status = pending_approval`, chưa ghi sổ.
  - Gửi lại cùng key + cùng (tài xế, số tiền, lý do, ghi chú) → cùng mã HTTP và cùng yêu cầu (trạng thái
    hiện tại), không ghi thêm. Cùng key khác nội dung → 409 `idempotency_conflict`.
  - Tài xế chưa có ví → tạo ví rồi ghi.
  - Ví `active` / `in_shortfall` được trừ xuống âm (`in_shortfall`). Ví `closed`: cộng → 409
    `account_closed`; trừ quá số dư → 409 `closed_account_overdraw`; không tạo dòng nào.
- `POST /admin/v1/credit-adjustments/{id}/approve` (không body) → 200, ghi sổ lúc duyệt.
  - Người tạo tự duyệt → 409 `self_approval_forbidden`.
  - Đã `applied` / `rejected` → 409 `invalid_transition` + `from`.
  - Ví đổi trạng thái / số dư trước lúc duyệt → 409 `account_closed` / `closed_account_overdraw`;
    yêu cầu vẫn chờ.
- `POST /admin/v1/credit-adjustments/{id}/reject` body `{note}` (1–500 ký tự sau trim) → 200 `rejected`.
  - Người tạo được tự từ chối (= huỷ yêu cầu của mình).
  - Đã xử lý → 409 `invalid_transition`.
- `GET /admin/v1/credit-adjustments?status=pending_approval|applied|rejected&page&page_size` →
  `{items, total, page, page_size}`, mới nhất trước.
- Item `CreditAdjustment`: `{id, driver: {id, full_name, email}, amount_vnd, reason_code, note, status,
  created_by: {id, email}, created_at, decided_by, decided_at, decision_note, credit_transaction_id,
  balance_after_vnd}`.
- App tài xế chỉ thấy dòng sổ `adjustment_reason = manual` (DRIVER-API-HOP-DONG, "Điều chỉnh từ CSKH").
- Trang khách hàng `GET …/users/{id}/refunds`: dòng `manual` do T233 ghi có `note` / `created_by`.

**Lịch sử trạng thái thanh toán:** mỗi chuyển `top_ups.status` / `refunds.status` là một dòng
`payment_status_events` `{from_status, to_status, source, actor, at}`, ghi cùng transaction.
- `source`:
  - `create`: tài xế tạo top-up;
  - `ipn` / `querydr`: kết quả thanh toán;
  - `expire`: hết lịch querydr / hết lượt giữ chỗ;
  - `admin`: thao tác Admin;
  - `system`: refund do đóng tài khoản.
  - `recheck`, `return` có trong enum nhưng không có đường ghi.
- Không ghi khi không đổi trạng thái (IPN lặp, khoản trễ, mâu thuẫn).
- Không có lịch sử trước 0050.

**Màn Giao dịch thanh toán** — mọi danh sách:
- query lạ / lặp / sai giá trị → 400 `invalid_input`;
- `page` 1–10000, `page_size` 1–100 (mặc định 50), mới nhất trước;
- `from` / `to`: ngày giờ Việt Nam `YYYY-MM-DD`, mỗi đầu tuỳ chọn; có cả hai mà from > to hoặc quá 366
  ngày → 400 `invalid_period`.

Các route:
- `GET /admin/v1/billing/top-ups`:
  - lọc `status`, `from`, `to` (theo `created_at`), `used_points=true|false`,
    `invoice_status=requested|issued|failed|needs_review|none`, `q` (1–100 ký tự: khớp đúng
    `gateway_reference` / mã giao dịch VNPay, hoặc email tài xế chứa `q`);
  - item = `CustomerTopUp` + `gateway_transaction_no` + `driver` (`ExceptionDriver`).
- `GET /admin/v1/billing/refunds/all?status=requested|done|failed&kind&from&to`: item = `RefundQueueItem`
  + `completed_at`, `gateway_refund_no`. `GET …/billing/refunds` (hàng chờ CSKH) không đổi.
- `GET /admin/v1/billing/ledger?transaction_type&adjustment_reason&from&to`: item như sổ cái của app +
  `credit_adjustment_id` + `driver`.
- `GET /admin/v1/billing/top-ups/{id}` (không query; không có → 404) trả:
  - `top_up`: item ở trên + `expires_at`, `refunded_at`, `exception_reviewed_at`, `late_payment`,
    `driver.email`;
  - `recheck_eligible`: BE trả lời nút "Kiểm tra lại" có được bấm không;
  - `status_events[]`, `payment_conflicts[]`;
  - `invoice` (kèm `adjustments[]`) hoặc `null`;
  - `refunds[]` (mỗi refund kèm `status_events[]`);
  - `ledger_entries[]`.

### 3.9f T233b — chi tiết hoàn tiền, lọc sổ cái tài xế (04/12/2026, OpenAPI 0.27.0)

Code: `operator-api/admin-payments.ts`, `billing/payments.query.ts` (`refundDetail`).

- `GET /admin/v1/billing/refunds/{id}` (chỉ Admin, không query; không có / id sai dạng → 404) trả:
  - `refund`: item của `GET …/billing/refunds/all` + `driver.email` (bản che T236); `requested_by` vẫn là
    id như hàng chờ CSKH, thêm `requester: {id, email}` hoặc `null` (hệ thống);
  - `top_up`: tóm tắt top-up gốc (để mở `…/top-ups/{id}`);
  - `closure`: chỉ `kind = account_closure` — `closed_at`, `closure_refunded_at`, `closure_ref` và mọi
    refund của đợt đóng. Refund `account_closure` chỉ sinh khi tài xế tự đóng (T162); Admin đóng (T228)
    không tạo refund mà tạo `account_closure_reviews`, nên refund không có review để nối;
  - `status_events[]` (`payment_status_events`, `kind = refund`), `invoice_adjustment` hoặc `null`;
  - `ledger_entries[]` theo `ledger_scope`: `refund` = dòng `refund` của chính top-up (ghi lúc quyết định
    hoàn; refund `failed` không đảo — `ledger_note` nói rõ); `closure` = dòng `refund` không top-up +
    `adjustment` `closure_*` có `created_at` = `credit_accounts.closed_at` (cùng `now()` của transaction
    đóng), chung cho cả đợt; `none` = khoản trả trễ, không vào ví;
  - `actions: {confirm, fail, redo}` theo STM-10 (`RefundStateMachine.canApply`).
- Lọc sổ cái tài xế (luật chung ở `billing/ledger-filter.ts`):
  - `GET /admin/v1/users/{id}/credit-transactions` nhận thêm `transaction_type`, `from`, `to` (tuỳ chọn,
    giống hệt Driver API `GET /credit/transactions`, cùng hàm `creditTransactions`); view khác của trang
    khách hàng vẫn chỉ nhận `page`, `page_size`;
  - `GET /admin/v1/billing/ledger` nhận thêm `driver_id` (sai dạng → 400; không có tài xế → trang rỗng,
    không 404), kết hợp được với loại / lý do / ngày;
  - mỗi dòng giữ `session_id` / `top_up_id` / `reservation_id` để mở phiên / lần nạp.

### 3.9e T236 — Admin xem đầy đủ thông tin cá nhân tài xế có lý do (04/12/2026, OpenAPI 0.26.0)

Code: `operator-api/admin-pii.ts`; bảng mới `pii_access_log` (migration 0051). Quy tắc che và tìm ở mục
"Che thông tin cá nhân (T236)" cuối file.

- `POST /admin/v1/users/{id}/pii-reveal` body `{fields, reason}`:
  - `fields`: mảng khác rỗng, không lặp, con của `full_name` · `email` · `phone_number` ·
    `plate_numbers` · `rfid_uids`;
  - `reason`: 10–500 ký tự sau trim; khoá lạ → 400;
  - sai → 400 `invalid_input`, **không** ghi nhật ký;
  - `{id}` không có / staff / admin → 404;
  - ghi một dòng `pii_access_log` (admin, tài xế, `fields`, `reason`) **cùng transaction** với lúc đọc,
    rồi trả đúng các trường được xin: `plate_numbers` = `[{vehicle_id, plate_number, removed_at}]` (cả
    xe đã gỡ), `rfid_uids` = `[{card_id, card_identifier}]`, kèm `driver_id` và
    `access_log: {id, created_at}`;
  - `Cache-Control: no-store` (như mọi JSON của router); log ứng dụng không ghi giá trị.
- `GET /admin/v1/users/{id}/pii-access-log?page&page_size` → `{items, total, page, page_size}`, mới nhất
  trước; mỗi dòng `{id, admin: {id, email}, fields, reason, created_at}`. `{id}` không phải tài xế → 404.
- Operator / tài xế gọi hai route → 403; không token → 401. Không có route sửa / xoá nhật ký.

### 3.9c T234 — Price Simulator (03/12/2026, OpenAPI 0.21.0)

| Endpoint | Role | UC / FR / BR | Trạng thái · người làm | Ghi chú |
|---|---|---|---|---|
| `GET /admin/v1/pricing/templates` | admin | T234, BR-P45 | **done** T234 · Khang · `admin-pricing-simulator.ts` | `{fx, templates}`: 7 bảng giá mẫu (`sessions/pricing-templates.json`), tỷ giá tham khảo cố định |
| `POST /admin/v1/pricing/simulate` | admin | T234, T221, T134, BR-P45, BR-P02 | **done** T234 · Khang · `admin-pricing-simulator.ts` | body `{source, tariffs}` → `{source, results[]}`; chỉ đọc |

**Không có công thức thứ hai.** Phiên thật đi qua `ChargeSettlementService.priceStoppedSession`: cùng
trục giờ (`pricingTimeline`, đồng hồ `cp` / `cp_offset` / `csms`), cùng chuỗi số đo, cùng
`splitByWindows`; nguồn bảng giá là tham số (`TariffSource`), mặc định là bảng giá trạm của phiên
**có** bằng chứng biên — đúng đường quyết toán dùng. Profile đi thẳng `splitByWindows` với hai điểm số đo
(start, 0) → (end, `energy_wh`) (công suất đều). Route chạy trong transaction `READ ONLY`.

- `source`: đúng một trong `{session_id}` (phiên phải có `charging_statements`, không thì 409
  `session_not_settled`) hoặc `{profile: {start, end, energy_wh}}` (thời điểm có múi giờ, `end > start`,
  ≤ 366 ngày, `energy_wh` nguyên dương ≤ 10 000 000).
- `tariffs`: 1–8 phần tử không trùng, mỗi phần tử là id mẫu hoặc `{site: id}` (bảng giá thật của trạm).
  Trạm của chính phiên: dùng bằng chứng biên như quyết toán. Trạm khác và mẫu: không dùng bằng chứng
  biên (gắn với biên của trạm phiên), số đo tại biên nội suy. Đồng hồ `csms`: cả phiên một khung lúc
  bắt đầu (T134), mẫu cũng vậy.
- Band của mẫu đặt theo **giờ Việt Nam**, như thể trạm ở VN áp bảng giá đó (để giờ cao điểm so được
  trên cùng một phiên); `timezone` của mẫu chỉ để hiển thị. `days` xét theo ngày VN; band vắt ngày
  (22:00–06:00) chỉ được với `days: all`.
- Mỗi kết quả: `tariff {kind, id, name}` (`id` = id mẫu hoặc `site:<id>`), `segments[]` (cùng hình dạng
  §3.9b; `amount_vnd` làm tròn riêng từng dòng), `energy_total_vnd` (= `grossOf`, làm tròn một lần),
  `rounding_vnd`, `time_fee_vnd` (round(số phút thực × `per_minute_vnd`), tách khỏi tiền điện, 0 khi mẫu
  không có), `total_vnd`. Nguồn phiên thêm `actual_billed_vnd`, `diff_vnd` = `total_vnd −
  actual_billed_vnd`, `credit_capped_vnd` (như §3.9b): phiên bị kẹp credit có `diff_vnd ≠ 0` kể cả với
  chính bảng giá trạm. 0.56.0 (T259): thêm `discounts_vnd` = ưu đãi gói + khuyến mãi đã trừ; các mức giá giả
  lập **chưa trừ ưu đãi** nên phiên có ưu đãi cũng có `diff_vnd ≠ 0`.
- Lỗi: 400 `invalid_input` (mọi body sai, trường lạ) · 401 / 403 (Operator 403) · 404
  `session_not_found` / `site_not_found` · 409 `session_not_settled` / `tariff_not_priceable` (bảng giá
  trạm hở hoặc chồng trên khoảng thời gian, kèm `tariff`) · 503 `simulator_unavailable`.

```json
{
  "source": { "kind": "profile", "start": "2026-12-02T14:00:00.000Z",
    "end": "2026-12-03T00:00:00.000Z", "energy_wh": 10000 },
  "results": [
    { "tariff": { "kind": "template", "id": "cn-2-khung", "name": "TQ — 2 khung peak / valley" },
      "segments": [
        { "label": "Peak", "from": "2026-12-02T14:00:00.000Z", "to": "2026-12-02T15:00:00.000Z",
          "energy_wh": 1000, "price_per_kwh_vnd": 5455, "amount_vnd": 5455 },
        { "label": "Valley", "from": "2026-12-02T15:00:00.000Z", "to": "2026-12-02T23:00:00.000Z",
          "energy_wh": 8000, "price_per_kwh_vnd": 4262, "amount_vnd": 34096 },
        { "label": "Peak", "from": "2026-12-02T23:00:00.000Z", "to": "2026-12-03T00:00:00.000Z",
          "energy_wh": 1000, "price_per_kwh_vnd": 5455, "amount_vnd": 5455 }
      ],
      "energy_total_vnd": 45006, "rounding_vnd": 0, "time_fee_vnd": 0, "total_vnd": 45006 }
  ]
}
```

### 3.10 Số liệu

Cập nhật 23/11/2026 theo x-status của YAML sau T108b (#200) và FE-07: đã chạy 9 → 13 (auth +1, giám sát +3).
BE-44 (25/11): 13 → 16 (onboard, đăng ký serial, sổ trụ — `GET` mới làm một phần bộ lọc).
27/11 (T32 Phần 10a, review Ân #212): bỏ `POST /admin/v1/billing/refunds/{id}/retry` vì hoàn tiền làm
thủ công (WF-02 D1, D-AC / SRS BR-P51), 76 → 75.
27/11 (PR ghi nhận hoàn thủ công): `top-ups/{id}/refund`, `late-refund`, `GET refunds` → done; thêm
`refunds/{id}/confirm`, `fail`, `redo`; 75 → 78, đã chạy 19 → 25, planned 31 → 28.
28/11 (thống kê trang tổng quan): thêm `GET /operator/v1/faults/stats` và `GET /admin/v1/faults/stats`, 78 → 80,
đã chạy 25 → 27.
02/12 (WF-04, màn 21 "Báo cáo chờ xác minh"): thêm `GET /operator/v1/fault-reports`, 80 → 81, đã chạy 27 → 28.
02/12 (T189, OpenAPI 0.14.0): thêm `GET /admin/v1/billing/exceptions`, `top-ups/{id}/recheck`,
`top-ups/{id}/exception-reviewed`, `payment-conflicts/{id}/review` (đã chạy, trước chưa ghi); `e-invoices/{id}/retry`
planned → done; bỏ hai route planned `top-ups/late-payments`, `e-invoices` (dữ liệu nằm trong `exceptions`).
81 → 83, đã chạy 28 → 33, planned 28 → 25. Kèm sửa số của T206 #323 (`PATCH /admin/v1/charge-points/{id}`
đã chạy, trước vẫn tính planned): đã chạy 33 → 34, planned 25 → 24.

02/12 (T209, OpenAPI 0.15.0): bốn route ghi giá (`PUT tariffs`, `POST promotions`, `PATCH promotions/{id}`,
`POST …/deactivate`) chuyển từ `/operator/v1` sang `/admin/v1/operators/{id}/…`, thêm hai `GET` cho Admin;
83 → 85. Dòng "Biểu giá & khuyến mãi" của bảng còn ghi 6 planned từ trước FE-06 (đã chạy từ 25/11):
sửa thành 8 đã chạy, nên đã chạy 34 → 42, planned 24 → 18. Operator: 41 → 37, Admin: 40 → 46.

02/12 (T209 gộp với QA-29 của Trí, OpenAPI 0.15.0): `PUT /operator/v1/tariffs?site_id=` trở lại cho Operator,
chỉ cho trạm của mình (biểu giá riêng của trạm); biểu chung vẫn do Admin. 85 → 86, đã chạy 42 → 43,
Operator 37 → 38. Chưa đếm lại hai route QA-29 (`assignment-options`, `fault-reports/{id}/reject`).
Bảng dưới chưa sửa theo dòng này (còn 85 / 42); sửa ở T177.

02/12 (T177, OpenAPI 0.16.0): `POST /operator/v1/charge-points/{id}/disable` và `…/enable` planned → done.
Vẫn 86 endpoint; dòng "Biểu giá & khuyến mãi" 8 → 9 (bản QA-29 ở trên), đã chạy 43 → 45, planned 18 → 16.

03/12 (T234, OpenAPI 0.21.0): thêm `GET /admin/v1/pricing/templates` và `POST /admin/v1/pricing/simulate`
(đã chạy, §3.9c); 86 → 88, đã chạy 45 → 47. Chưa đếm lại các route T221 / T225 trong bảng.

04/12 (T233, OpenAPI 0.25.0): `GET /admin/v1/billing/top-ups` planned → done; thêm 7 route đã chạy
(§3.9d): `GET …/billing/top-ups/{id}`, `GET …/billing/refunds/all`, `GET …/billing/ledger`,
`POST …/users/{id}/credit-adjustments`, `GET …/credit-adjustments`, `POST …/credit-adjustments/{id}/approve`
và `…/reject`. Bảng dưới chỉ cộng nhóm T233.

04/12 (T210c, OpenAPI 0.26.0, migration 0052): lịch sử biểu giá. Thêm 5 route cho mỗi phía (Operator
`/operator/v1/tariff-plans…`, Admin `/admin/v1/operators/{id}/tariff-plans…`), đã chạy: danh sách (lịch
sử), tạo giá mới từ một ngày (áp dụng ngay), chi tiết, bảng giá đang áp dụng (`current`), dùng giá chung
(`use-default`). Không sửa, không xoá, không dùng lại biểu giá; giá mới cùng ngày bắt đầu thay giá sắp
áp dụng (giữ trong lịch sử). PUT `tariffs` cũ vẫn chạy và đi cùng đường tạo giá mới.
`Promotion` thêm `created_by` / `updated_by` / `ended_by` (`PersonRef`, null trước 0052). Cách tính tiền
không đổi. Bảng dưới cộng 10 route vào nhóm "Biểu giá & khuyến mãi".
04/12 (T236, OpenAPI 0.26.0): thêm 2 route đã chạy (§3.9e): `POST …/users/{id}/pii-reveal`,
`GET …/users/{id}/pii-access-log`. Bảng dưới chỉ cộng nhóm T236.

04/12 (T233b, OpenAPI 0.27.0): thêm 1 route đã chạy (§3.9f): `GET …/billing/refunds/{id}`; thêm tham số lọc
cho `…/users/{id}/credit-transactions` và `…/billing/ledger` (không thêm route). Bảng dưới chỉ cộng nhóm T233.

28/12 (T257, OpenAPI 0.42.0): thêm 2 route Admin đã chạy (mục T257-B cuối file):
`POST …/pricing-lab/simulations`, `GET …/competitor-prices`. Bảng dưới chỉ cộng nhóm T257.

28/12 (T257-C, OpenAPI 0.47.0): thêm 6 route Admin đã chạy cho giá nháp (§3.6, mục T257-C cuối file):
`GET/POST …/tariff-versions`, `GET/PUT/DELETE …/tariff-versions/{id}`, `POST …/tariff-versions/{id}/publish`.
Bảng dưới cộng 6 route vào nhóm "Biểu giá & khuyến mãi".

28/12 (T271-B, OpenAPI 0.52.0): thêm 1 route Admin đã chạy (mục T271-B cuối file):
`GET …/sessions/{id}/notifications`. Route này là dòng 121 của ma trận; dòng 115–120 là các route giá nháp, #446 đã đánh số lại.
Bảng dưới chỉ cộng nhóm T271.

02/01/2027 (T259, OpenAPI 0.55.0): thêm 8 route Admin đã chạy cho gói thành viên (mục T259 cuối file), dòng
125–132 của ma trận. Bảng dưới chỉ cộng nhóm T259. Số 0.53.0, 0.54.0 và dòng 122–124 dành cho #454, #455.

02/01/2027 (T259 phần K + B, OpenAPI 0.56.0): không thêm route Admin / Operator; thêm trường ở chi tiết phiên,
danh sách khuyến mãi, Pricing Lab và giả lập giá (mục T259 cuối file).

**86 endpoint** (bản 02/12 trước QA-29: 85; trước T209: 83; bản 01/12 trước T189: 81; bản 27/11 trước hoàn thủ công: 75; bản 10/11: 76; bản BE-31 12/11: 73): 2 dưới `/api/auth/v1` (đăng nhập và refresh,
công khai — hai route công khai duy nhất), 41 dưới `/api/operator/v1`, 40 dưới `/api/admin/v1`. So
với BE-31: +1 refresh (T125), +2 giao dịch Admin (T108).

| Nhóm | Tổng | đã chạy | console | service | in progress | planned |
|---|---|---|---|---|---|---|
| Đăng nhập, refresh & `/me` | 4 | 4 | 0 | 0 | 0 | 0 |
| Onboarding & sổ trụ | 10 | 6 | 0 | 0 | 0 | 4 |
| Giám sát & lệnh | 7 | 3 | 2 | 0 | 0 | 2 |
| Sự cố | 7 | 3 | 4 | 0 | 0 | 0 |
| Phiên, đối soát, T72 | 15 | 0 | 3 | 9 | 2 | 1 |
| Biểu giá & khuyến mãi | 25 | 25 | 0 | 0 | 0 | 0 |
| Doanh thu & giao dịch | 6 | 6 | 0 | 0 | 0 | 0 |
| Tài khoản & role | 8 | 0 | 0 | 0 | 0 | 8 |
| Thẻ RFID | 3 | 3 | 0 | 0 | 0 | 0 |
| Tổng quan nền tảng | 5 | 0 | 5 | 0 | 0 | 0 |
| Ngoại lệ thanh toán | 12 | 12 | 0 | 0 | 0 | 0 |
| Giả lập giá (T234) | 2 | 2 | 0 | 0 | 0 | 0 |
| Điều chỉnh credit & giao dịch thanh toán (T233) | 8 | 8 | 0 | 0 | 0 | 0 |
| Xem đầy đủ PII tài xế (T236) | 2 | 2 | 0 | 0 | 0 | 0 |
| Pricing Lab (T257) | 2 | 2 | 0 | 0 | 0 | 0 |
| Thông báo theo phiên (T271) | 1 | 1 | 0 | 0 | 0 | 0 |
| Gói thành viên (T259) | 8 | 8 | 0 | 0 | 0 | 0 |
| **Cộng** | **125** | **85** | **14** | **9** | **2** | **15** |

## 4. Doanh thu theo BR-P46

BR-P46 (từ #124 đã có trong `report3-srs.md`, Table 13, bản 09/11): doanh thu chỉ đếm phiên
`csms_billed` đã `reconciled`, mỗi phiên một lần, theo kỳ của giờ kết thúc phiên (UTC+7); tổng theo
trạm, theo Operator và toàn nền tảng luôn bằng tổng các phiên đó; PowerMe không chia tiền, không chi
trả — chia với chủ trạm do công ty khách hàng tự quyết toán ngoài hệ thống. Hợp đồng thêm: operator
chỉ thấy trạm của mình, CSV khớp màn hình.

Hợp đồng biến luật thành truy vấn:

| Luật | Trong API |
|---|---|
| Chỉ `csms_billed` đã `reconciled` | ~~`csms_billed_revenue_vnd` = Σ `credit_transactions.amount_vnd` (giá trị tuyệt đối) loại `session_debit` của phiên `payment_mode = csms_billed AND status = reconciled`~~ → thay bởi T108 20/11: phiên vào doanh thu = `payment_mode = csms_billed` **và** `status = reconciled` **và có dòng `session_debit`**; `csms_billed_revenue_vnd` = Σ \|`amount_vnd`\| của các dòng đó; `csms_billed_session_count` và `csms_billed_energy_wh` chỉ đếm các phiên này. Doanh thu là giá trị credit đã trừ cho phiên: không trừ điểm đổi lúc nạp, gồm cả phần thiếu đang nằm trong số dư âm (BR-P20) |
| Đã đối soát nhưng chưa trừ tiền (T108) | phiên `csms_billed` `reconciled` **chưa có** `session_debit` (thẻ RFID chưa trừ tiền — T115; quyết toán treo: `promotion_unsupported`, `late_start_operator_review`, `missing_meter`, `invalid_energy`, `policy_unconfigured`…) không vào doanh thu, không vào `csms_billed_session_count`; đếm ở `unsettled: {session_count, by_reason}`. `reason` = `charge_settlement_jobs.reason` khi job `pending`; job `ineligible/account_closed` → `account_closed` (T158, đã dừng tự thử lại, chưa thu nợ); không có job hoặc job `ineligible` khác → `ineligible`; job `posted` mà không có debit → `posted_without_debit` (lệch sổ, cần kiểm tra). Mỗi phiên tối đa một job (`session_id` là khoá chính) |
| Mỗi phiên một lần | unique index `credit_transactions_one_debit_per_session` đã bảo đảm một `session_debit` mỗi phiên; báo cáo join theo phiên, không theo dòng sổ cái khác |
| Phiên unattributed là dòng riêng (UC-OPS-09) | `unattributed_session_count`, `unattributed_energy_wh` — **không có cột tiền** (không có ai để thu). Gồm mọi phiên `payment_mode = unattributed` đã dừng (`closed`, `review`, `reconciled`), **kể cả free vend** (`origin = free_vend`). Số này không so với hàng đợi unattributed của FE-03 / BE-24, vì hàng đợi chỉ đếm phiên chưa xử lý |
| Phiên chưa đối soát xong | không vào doanh thu; đếm ở `pending_reconciliation.session_count` (phiên `csms_billed` ở `closed` / `review`) để người xem biết số còn có thể tăng. Phiên đang chạy, `orphaned`, `failed` không vào nhóm nào (K11); phiên trên trụ chưa gắn site cũng không |
| Một truy vấn (T108) | `rows`, `totals`, `pending_reconciliation`, `unsettled` tính trong **một câu SQL** (`GROUPING SETS ((nhóm), ())`), nên luôn khớp nhau; Σ `rows` = `totals`. **Chỉ trả nhóm có phiên** được tính (`csms_billed` hoặc `unattributed`); giao diện tự điền ngày trống. Thứ tự: `day` tăng dần; nhóm khác theo tên operator → tên site → serial → id |
| Operator chỉ thấy trạm của mình | `/operator/v1/revenue` lọc theo operator từ DB; `/admin/v1/revenue` toàn nền tảng, nhóm/lọc theo operator. Route operator không nhận `operator_id` (gửi lên → 400 `invalid_input`); `site_id` của operator khác → báo cáo rỗng như site không tồn tại (§2.3) |
| CSV khớp màn hình | `revenue.csv` nhận đúng tham số và chạy đúng truy vấn của JSON; cùng thứ tự dòng, dòng cuối `TOTAL` bằng `totals` |
| Định dạng CSV (K9, T108) | UTF-8 có BOM, dấu phẩy, CRLF, RFC 4180 (bọc `"…"` khi có phẩy / ngoặc kép / xuống dòng). Cột: các trường `RevenueRow` (`key` … `day`), rồi `RevenueBucket`, cuối cùng `generated_at`. Dòng cuối `TOTAL` (`key = TOTAL`, cột nhóm trống) là dòng **duy nhất** có `generated_at` — "tính đến lúc", UTC+7 có offset (`2026-11-20T09:15:00+07:00`). Tiền và Wh là số nguyên không dấu nghìn; `null` → ô trống. **Chống CSV injection:** ô chuỗi bắt đầu bằng `=`, `+`, `-`, `@`, tab hoặc CR được thêm `'` ở đầu (tên site / operator do người dùng nhập). Tên tệp `revenue_<from>_<to>.csv` |
| Không phí, không chia | không có trường `platform_fee`, `owner_share` (K1 đóng: D6 09/11 — không phí, không chia) |
| Kỳ báo cáo (K3, Trí chốt 12/11) | phiên `reconciled` vào kỳ theo **đúng mốc giờ quyết toán đã dùng để tính giá** — giờ trụ (`cp_stopped_at`) khi đồng hồ trụ đã được kiểm, hoặc giờ CSMS (`received_stopped_at`) khi rơi về; ~~cách lưu mốc này chờ #120 (T101, Sơn) chốt, trước đó dùng `COALESCE(cp_stopped_at, received_stopped_at)`~~ → thay bởi T108 20/11: mốc đã lưu ở `sessions.priced_ended_at` (#120 / T134), nên dùng `COALESCE(priced_ended_at, cp_stopped_at, received_stopped_at)` — hai mốc sau chỉ cho phiên chưa được tính giá. So mốc này với hai mốc `timestamptz`, không ép `::date`. Phiên `closed` / `review` (đếm ở unattributed / `pending_reconciliation`) vào kỳ theo `received_stopped_at`. Chia ngày theo UTC+7 (Asia/Ho_Chi_Minh, `[from 00:00, to + 1 ngày 00:00)` giờ VN); kỳ ≤ 366 ngày |
| Kỳ cũ có thể đổi | phiên đối soát muộn rơi vào kỳ của mốc giờ sạc, không vào kỳ lúc đối soát → báo cáo tháng trước có thể tăng sau khi đã xem; JSON có `generated_at`, màn hình và CSV ghi "tính đến lúc …" |

Tình huống kiểm: tháng 11 operator A có 40 phiên app, 3 phiên thẻ online, 2 phiên thẻ lạ. 1 phiên app
vẫn ở `review`. Báo cáo: `csms_billed_session_count = 42`, doanh thu = Σ 42 khoản trừ,
`unattributed_session_count = 2`, `pending_reconciliation.session_count = 1`. Operator resolve phiên
đó ngày 03/12 → báo cáo **tháng 11** xem lại có 43 phiên (phiên rơi vào ngày sạc, không vào tháng 12), CSV
đổi theo; màn hình ghi "tính đến lúc 03/12 09:15" để người xem biết vì sao số khác lần trước.

Tình huống kiểm `unsettled` (T108): cùng tháng, thêm 1 phiên app treo (job `pending`
`promotion_unsupported`, lý do chỉ còn ở dữ liệu trước T259 K + B) và 1 phiên thẻ RFID chưa trừ tiền (job `ineligible`), cả hai đã
`reconciled`. Doanh thu và `csms_billed_session_count` không đổi;
`unsettled = {session_count: 2, by_reason: {promotion_unsupported: 1, ineligible: 1}}`. Thêm một dòng
`adjustment` gắn phiên, hay một top-up của cùng tài xế, cũng không đổi doanh thu (K2). Test:
`apps/csms/test/fe16-revenue-report.integration.test.ts`, `fe16-revenue-route.integration.test.ts`.

### 4.1 Danh sách giao dịch Admin + CSV (UC-ADM-10, T108 — cột do Khang và Nghĩa chốt)

SRS: UC-ADM-10 "View Transactions & Revenue" (Must) — "Admin sees transactions and revenue per
Operator and period and exports them (CSV) for the client company's own settlement"; màn 35 (Table 5)
— "Amount charged per Operator and period; transaction list; CSV export". Phần "amount per Operator
and period" là `GET /admin/v1/revenue` (§3.7); phần "transaction list" là hai route mới:

- `GET /api/admin/v1/transactions` — JSON, phân trang `page`/`page_size`.
- `GET /api/admin/v1/transactions.csv` — **chọn đuôi `.csv`**, không `?format=csv`, cho nhất quán với
  `revenue.csv` đã có: một đường dẫn một kiểu response (`application/json` hoặc `text/csv`), dễ khai
  báo trong OpenAPI và dễ phân quyền / log; tham số lọc giữ y nguyên.

Tình huống: cuối tháng 11 kế toán công ty khách hàng cần đối chiếu tiền với Operator A. Admin mở màn
35, chọn 01/11–30/11, Operator A → bảng 45 dòng (42 `csms_billed`, 2 `unattributed`, 1
`pending_reconciliation`), ô tổng = 42 khoản trừ = đúng số `GET /admin/v1/revenue?operator_id=A` cùng
kỳ. Bấm "Xuất CSV" → tệp 45 dòng + dòng `TOTAL`, mở bằng Excel thấy đúng tiếng Việt và giờ VN.

**Một dòng là gì.** Một **phiên sạc đã dừng** (một OCPP transaction), không phải một dòng sổ cái
`credit_transactions`. Lý do: BR-P46 đếm theo phiên; top-up, hoàn tiền và hoá đơn điện tử
(`top_ups`, `refunds`, `e_invoices` — HĐĐT gắn `top_up_id`, không gắn phiên) thuộc ví của tài xế,
không thuộc Operator nào, nên không lọc theo Operator / trạm được. Phương án "sổ cái" để ở câu hỏi K7.

**Lọc.** `from`, `to` (ngày, bắt buộc, ≤ 366 ngày, như doanh thu), `operator_id`, `site_id` (trạm),
`charge_point_id`, `kind` (loại), `origin` (enum `session_origin`); id dạng `^[1-9][0-9]{0,18}$`;
tham số lạ hoặc trùng → 400 `invalid_input`. `site_id` / `charge_point_id` không thuộc `operator_id`
đã lọc → kết quả rỗng (200), không lỗi. JSON phân trang `page` (1–10 000) + `page_size` (1–100, mặc
định 50); trang vượt cuối → `items: []`, `total` và các tổng vẫn đúng. **`.csv` không phân trang**:
gửi `page` / `page_size` → 400 `invalid_input`. `kind`:

| `kind` | Điều kiện | Tiền |
|---|---|---|
| ~~`csms_billed`~~ | ~~`payment_mode = csms_billed` và `status = reconciled`~~ → thay bởi T108b 20/11 (dòng dưới) | |
| `csms_billed` | `payment_mode = csms_billed`, `status = reconciled` **và có** dòng `session_debit` | `amount_vnd` = \|`session_debit`\|, vào doanh thu |
| `unsettled` | `payment_mode = csms_billed`, `status = reconciled`, **chưa có** `session_debit` | `null`; `unsettled_reason` như `RevenueReport.unsettled.by_reason` (§4) |
| `pending_reconciliation` | `payment_mode = csms_billed`, đã dừng, chưa `reconciled` (`closed`, `review`) | `null` — chưa vào doanh thu |
| `unattributed` | `payment_mode = unattributed`, gồm cả free vend | `null` — chỉ Wh (K5) |

~~**Ghi chú cho T108b (20/11, sau T108a):** doanh thu nay đòi có `session_debit` (§4), nên `kind`
`csms_billed` phải thêm điều kiện đó, và `TransactionKind` cần thêm kind `unsettled`~~ → xong ở
T108b 20/11: bảng trên dùng đúng `KIND_SQL`, `STOPPED_SQL`, `PERIOD_AT_SQL`, `UNSETTLED_REASON_SQL`
và cùng phép join của `apps/csms/src/operator-api/revenue-report.ts`.

Xếp kỳ theo **K3 đã chốt** (§4): `reconciled` theo mốc giờ quyết toán đã dùng để tính giá
(~~dự phòng `COALESCE(cp_stopped_at, received_stopped_at)` tới khi #120 chốt cách lưu~~ → thay bởi
T108 20/11: `COALESCE(priced_ended_at, cp_stopped_at, received_stopped_at)`, §4), còn lại theo
`received_stopped_at`; ngày UTC+7. Thứ tự cố định `period_at` giảm dần, rồi `session_id` giảm dần —
CSV giữ đúng thứ tự này. Phiên đang chạy, `orphaned`, `failed` không có (K11).

**Khớp với doanh thu.** Response có `totals` (`RevenueBucket`), `pending_reconciliation` và
`unsettled` (cùng hình `RevenueReport.unsettled`) tính trên **toàn bộ** kết quả lọc, không chỉ trang
đang xem, cùng `generated_at` ("tính đến lúc …"). Không lọc `kind` / `site_id` / `charge_point_id` /
`origin` thì ba khối này **bằng đúng** khối tương ứng của `GET /admin/v1/revenue` cùng `from`, `to`,
`operator_id`; có lọc thì tính trên đúng tập đã lọc. Trang `items`, `total` và các tổng lấy từ **một
câu SQL** (một snapshot), như báo cáo doanh thu. `Σ amount_vnd` của mọi dòng `csms_billed` =
`totals.csms_billed_revenue_vnd`. Test: `apps/csms/test/fe16-transactions.integration.test.ts`,
`fe16-transactions-route.integration.test.ts`.

**Giá trị null (T108b 20/11).** `energy_wh = null` nghĩa là phiên **thiếu số đo công tơ**, không phải
0 Wh: JSON trả `null`, CSV để ô trống; các tổng (`RevenueBucket`, Σ `energy_wh` của dòng `TOTAL`) bỏ
qua null nhưng phiên vẫn được đếm ở `*_session_count` và vẫn có `amount_vnd` nếu có debit. Phiên
`reconciled` có `received_stopped_at = null` vẫn vào kỳ qua `priced_ended_at` / `cp_stopped_at` (K3),
khi đó `stopped_at = null`. Phiên `closed` / `review` có `received_stopped_at = null` không vào kỳ
nào — không có trong danh sách, doanh thu hay `pending_reconciliation`.

**Cột — đã chốt (T108b 20/11, Khang và Nghĩa).** ~~Cột ứng viên — ĐỀ XUẤT~~. Lấy từ schema thật
(`apps/csms/src/db/schema/sessions.ts`, `billing.ts`, `stations.ts`, `tariffs.ts`). Schema
`TransactionRow` trong YAML ghi đúng bảng này (24 cột, đều có mặt trong JSON, giá trị có thể `null`
như ghi chú).

| # | Cột | Nguồn | Ghi chú |
|---|---|---|---|
| 1 | `session_id` | `sessions.id` | id chuỗi |
| 2 | `transaction_no` | `sessions.transaction_no` | transactionId OCPP — số trụ / kỹ thuật đối chiếu |
| 3 | `kind` | dẫn xuất (bảng trên) | |
| 4 | `session_status` | `sessions.status` | `reconciled`, `closed`, `review` |
| 5 | `payment_mode` | `sessions.payment_mode` | `csms_billed`, `unattributed` |
| 6 | `origin` | `sessions.origin` | `app_qr`, `rfid`, `hmi_password`, `free_vend` |
| 7–8 | `operator_id`, `operator_name` | `operators.id`, `legal_name` qua site của trụ | |
| 9–11 | `site_id`, `site_code`, `site_name` | `sites` | luôn có — ~~null nếu trụ chưa gắn site~~ → T108b 20/11: phiên ở trụ chưa gắn site không vào danh sách (inner join như §4) |
| 12–13 | `charge_point_id`, `serial_number` | `charge_points` | |
| 14 | `connector_no` | `sessions.connector_no` | |
| 15 | `started_at` | `sessions.received_started_at` | đồng hồ CSMS (ADR-0009) — K12 đã chốt |
| 16 | `stopped_at` | `sessions.received_stopped_at` | `null` được (phiên `reconciled` vào kỳ qua mốc khác — ghi chú null ở trên) |
| 17 | `period_at` | mốc K3 (`PERIOD_AT_SQL`) | để người xem biết vì sao phiên nằm ở ngày này |
| 18 | `period_day` | ngày của `period_at`, UTC+7 | |
| 19 | `energy_wh` | `sessions.energy_wh` | Wh nguyên; `null` = thiếu số đo công tơ, không phải 0 |
| 20 | `amount_vnd` | \|`credit_transactions.amount_vnd`\| của dòng `session_debit` (unique theo phiên) | VND nguyên; chỉ có khi `kind = csms_billed`, còn lại `null` (K12 đã chốt: `session_debit`, không `total_cost_vnd`) |
| 21 | `unsettled_reason` | `UNSETTLED_REASON_SQL` (§4) | chỉ có khi `kind = unsettled`, còn lại `null` — T108b 20/11 |
| 22 | `driver_id` | `sessions.driver_id` | null với unattributed; **không** xuất email / điện thoại (K8) |
| 23 | `promotion_code` | `promotions.promotion_code` | khuyến mãi đã áp cho phiên; null nếu không có (T259) |
| 24 | `delivered_offline` | `sessions.delivered_offline` | phiên trụ gửi bù sau khi nối lại — giải thích vì sao kỳ cũ đổi |
| — | ~~`platform_fee`, `owner_share`~~ | — | **không có** (BR-P46, D6) |
| — | ~~`adjustment_vnd`~~ | — | **không có** — K2: T108 v1 chưa cộng adjustment |

**Định dạng CSV — đã chốt (K9 ở T108a, T108b 20/11).** Giống `revenue.csv`: UTF-8 **có BOM**, dấu
phân cách **phẩy**, CRLF, RFC 4180 (chuỗi có phẩy / ngoặc kép / xuống dòng thì bọc `"…"`), chống CSV
injection như `revenue.csv` (ô chuỗi bắt đầu bằng `=`, `+`, `-`, `@`, tab, CR được thêm `'`). Dòng đầu
là 24 cột `TransactionRow` theo thứ tự bảng trên, rồi `generated_at`. Dòng dữ liệu theo đúng thứ tự
JSON, `generated_at` để trống; tiền và Wh số nguyên không dấu nghìn, ô trống cho `null`. Mọi cột thời
điểm (`started_at`, `stopped_at`, `period_at`, `generated_at`) ghi **UTC+7 có offset**
(`2026-11-03T16:20:00+07:00`); JSON vẫn UTC `Z`. **Dòng cuối `TOTAL`:** `session_id = TOTAL`,
`amount_vnd` = `totals.csms_billed_revenue_vnd`, `energy_wh` = Σ `energy_wh` của **mọi** dòng trong tệp
(mọi `kind`, bỏ qua null), `generated_at` có giá trị ("tính đến lúc"), các cột khác trống. Tên tệp
`transactions_<from>_<to>.csv`. **Ngưỡng (K10): 100 000 dòng** — kết quả lọc lớn hơn → 400
`export_too_large`, không gửi tệp cắt dở; chia kỳ nhỏ hơn.

## 5. Ánh xạ từ console hiện tại

### 5.1 Route console → endpoint hợp đồng

| Console (`apps/csms/src/console/console.router.ts`) | Hàm | Thành | Phải thêm |
|---|---|---|---|
| `GET /` (trang HTML), `GET /health` | `CONSOLE_PAGE_HTML`, `health` | giữ nguyên, ngoài hợp đồng | — |
| `GET /api/admin/stations` | `ConsoleQueries.stations` | `GET /operator/v1/charge-points` và `GET /admin/v1/charge-points` | lọc operator, id/site/display_code, súng có `connector_id`, phân trang |
| `GET /api/admin/summary` | `ConsoleQueries.summary` | `GET /admin/v1/summary` (một phần) | user, thẻ, ngoại lệ; operator có `summary` riêng mới |
| `GET /api/admin/sessions?limit` | `ConsoleQueries.sessions` | `GET /operator/v1/sessions`, `GET /admin/v1/sessions` | lọc operator, `queue`, page/page_size thay `limit` |
| `GET /api/admin/sessions/{id}` | `ConsoleQueries.session` | `GET /operator/v1/sessions/{id}`, `GET /admin/v1/sessions/{id}` | 404 cho phiên của operator khác |
| `GET /api/admin/reconciliation?limit` | `ConsoleQueries.reconciliation` | `GET /{operator,admin}/v1/reconciliation-records` | lọc operator / phiên / `kind` |
| `GET /api/admin/messages?limit&after` | `ConsoleQueries.messages` | `GET /admin/v1/ocpp-messages`, `GET /operator/v1/ocpp-messages` | lọc trụ và operator; `station` → `charge_point_serial` |
| `POST /api/admin/sessions/{id}/remote-stop` | `ConsoleCommands.remoteStop` | `POST /operator/v1/charge-points/{id}/commands` `{action: remote_stop, session_id}` | 202 thay vì chờ 15 s, ghi `remote_commands`, Idempotency-Key |
| `GET /api/admin/faults?status&limit` | `ConsoleCommands.faults` | `GET /operator/v1/faults` | lọc operator, page/page_size |
| `POST /api/admin/faults/{id}/acknowledge` | `acknowledgeFault` | `POST /operator/v1/faults/{id}/acknowledge` | `acknowledged_by` = người gọi |
| `POST /api/admin/faults/{id}/reset?type&force` | `resetFault` | `POST /operator/v1/faults/{id}/reset` | `type`/`force` vào body, `requested_by`, Idempotency-Key |
| `POST /api/admin/faults/{id}/close` | `closeFault` | `POST /operator/v1/faults/{id}/close` | người gọi |
| `POST /api/admin/stations/{serial}/disconnect` | `ConsoleCommands.disconnect` | **không chuyển** — công cụ mô phỏng sự cố cho demo/thí nghiệm, chỉ ở console loopback | — |

Đổi kiểu chung khi chuyển: console trả id dạng **số** (`id: 12`) và dùng `station`/`serial` làm khoá
trụ; hợp đồng trả id **chuỗi** và `charge_point_id` + `serial_number`. Đổi ở tầng route (mapper), không
đổi service.

### 5.2 Mock dashboard (`wp4/fe-01-dashboard-shell`, `src/core/api/api.ts`) → hợp đồng

| Mock | Hợp đồng |
|---|---|
| `POST /api/v1/auth/login` | `POST /api/auth/v1/login` — một endpoint cho hai form đăng nhập (Table 5 #16, #26), mỗi form tự từ chối vai trò kia (ADR-0018; đã nối ở FE-01b #119) |
| `/api/v1/operator/*` | `/api/operator/v1/*` |
| `/pillars`, `/pillars/{id}` | `/charge-points`, `/charge-points/{id}` (T90 đổi tên) |
| `POST /pillars/{id}/commands` `{action: Reset\|UnlockConnector\|RemoteStopTransaction}` | `POST /charge-points/{id}/commands` `{action: reset\|remote_stop\|remote_start}`; UnlockConnector chưa có (N2) |
| `POST /faults/{id}/reset?type=` | body `{type, force}` |
| `GET /sessions?queue=`, `POST /sessions/{id}/resolve {note}` | giữ đường dẫn; body thêm `resolution` |
| `/charge-intents/{id}/{begin-recovery\|approve-late-start\|restore-connector}` | giữ; thêm `complete-recovery`, `retry-recovery`, `GET …/recovery` |
| `GET/PUT /tariffs {periods}` | giữ đường dẫn; body `{effective_from, periods}`, band theo enum DB (mục 6 #3) |
| `GET /analytics/revenue` → `PillarRevenue[]` | `GET /revenue` → `RevenueReport`; `utilisationPercent` không thuộc doanh thu, lấy từ `/charge-points/{id}/metrics` |
| `GET /tickets` | ngoài v0.1 (UC-OPS-08 là Should) |
| `/api/admin/devices`, `/cards`, `/free-vend-tags` | `/api/admin/v1/charge-points`, `/rfid-cards`, `PUT /charge-points/{id}/free-vend-tag` |
| `PATCH /api/admin/users/{id} {role}` | `PUT /api/admin/v1/users/{id}/role` |
| `/api/admin/system-health`, `/policy-templates` | ngoài v0.1 (UC-ADM-07 phần health, UC-ADM-06 là Should); dùng `summary` + `ocpp-messages` |
| `/api/admin/billing/*` | `/api/admin/v1/billing/*` (WF-02 D8 ghi `/api/admin/billing/…` — câu hỏi K4) |
| camelCase, `id: number`, `role: 'operator'` | snake_case, `id: string`, `role: 'operator_staff'` |

## 6. Chỗ SRS mơ hồ và lựa chọn của hợp đồng

| # | Mơ hồ | Chọn | Vì sao |
|---|---|---|---|
| 1 | Doanh thu: UC-OPS-09 trong SRS 24/10 là "Revenue Analytics" (Should); bản vẽ lại sau Review 2 (T91) đổi thành "View Revenue Share" và thêm UC-ADM-09 "Configure Platform Fee Rate", UC-ADM-10 "View Platform Revenue", màn hình ghi "charged · platform fee · own share". BR-P46 lại nói không tính phí/chia | Theo BR-P46: không có phí, không chia; UC-ADM-09 không có endpoint | K1 **đóng** (D6 09/11: không phí, không chia); bản vẽ Revenue Share / Platform Fee cần sửa theo (A5) |
| 2 | UC-ADM-10 và BR-P46 chưa có trong `report3-srs.md` (bản 24/10) | Từ #124 (T126) đã có: UC-ADM-10 "View Transactions & Revenue" (Table 4), màn 35 (Table 5), BR-P46 (Table 13) — hợp đồng dẫn theo bản đó | đóng; "transaction list" của UC-ADM-10 thành `/admin/v1/transactions` (§4.1) |
| 2a | Thời hạn token dashboard: ADR-0018 #3 ghi 8 giờ, không refresh; Ân chốt 12/11 access 900 s + refresh | Theo quyết định 12/11: 900 s + `/api/auth/v1/refresh` | **đóng** (T125, 16/11): code và ADR-0018 #3 đã theo quyết định 12/11 |
| 3 | Biểu giá: SRS UC-OPS-06 ghi 4 khung Sharp / Peak / Shoulder / Off-peak "for their sites"; DB `tariff_band` có 3 giá trị (`off_peak`, `normal`, `peak`) và `tariff_periods` theo **operator**, không theo site | Theo DB: 3 band, biểu giá theo operator | đổi enum là migration — câu hỏi K2/N4; mock dashboard đang dùng 4 tên SRS |
| 4 | UC-ADM-04 còn ghi loại thẻ thứ hai và Table 5 #30 cũng vậy | Chỉ `online`, `free_vend` | theo T110 |
| 5 | Role: tác vụ nói "operator", DB là `operator_staff` + `staff_role` (`manager`, `technician`); SRS không phân quyền theo `staff_role` | ADR-0035 (28/12/2026): bỏ `staff_role` khỏi API, token và dashboard — một vai trò Operator; QA-23 (sửa thông số trụ) mở cho mọi nhân viên. Cột DB còn lại, mặc định `manager`, không dùng | không bịa phân quyền SRS không có (N5) |
| 6 | UC-ADM-01 "create … driver accounts" nhưng tài xế phải tự cho consent (BR-P05) | Admin chỉ tạo `operator_staff`/`admin`; xem, sửa, khoá được mọi role | consent không thể do người khác cho |
| 7 | UC-OPS-04 "remotely starts" — không nói idTag nào, ai trả tiền | `remote_start` bắt buộc `id_tag`, đi Authorize + phân loại như mọi phiên (BR-P06, BR-P08) | không đẻ ra phương thức thanh toán mới (T1) |
| 8 | FE-05 dashboard có "mở khoá súng" (UnlockConnector); SRS Table 7 #2 không có | Không đưa vào v0.1 | không có trong tập bản tin FR-16 (N2) |
| 9 | Ai tạo operator và site — SRS không có UC | Chỉ `GET /admin/v1/operators`, `GET /operator/v1/sites`; tạo bằng seed | A3 |
| 10 | UC-ADM-07 "Monitor Platform Health" (SRS) đổi thành "Monitor Charge Point Network" trong bản vẽ mới | Admin có `charge-points`, `sessions`, `reconciliation-records`, `ocpp-messages` chỉ đọc; không có `system-health` | Should; phần health là hạ tầng |
| 11 | Doanh thu tính vào ngày nào: lúc dừng hay lúc reconciled; và theo đồng hồ nào | Phiên `reconciled`: mốc giờ quyết toán đã dùng để tính giá (giờ trụ đã kiểm, hoặc giờ CSMS khi rơi về — ~~chờ #120~~ → T108 20/11: `priced_ended_at`, #120 / T134), dự phòng `COALESCE(cp_stopped_at, received_stopped_at)`; phiên `closed` / `review`: `received_stopped_at`; ngày UTC+7 | K3 Trí chốt 12/11: doanh thu và tiền đã trừ dựa trên cùng một mốc giờ, nên tổng theo ngày khớp với khung giá đã áp; phiên đối soát muộn vẫn rơi đúng ngày sạc, kỳ cũ có thể đổi → "tính đến lúc …" (§4) |
| 12 | BM04 (F-09, F-10, F-13, F-14, F-16, NFR-05) không có trong repo | Dùng nguyên văn F-13 và NFR-05 trong yêu cầu T98; FR theo phiếu v1.3 | Trí bổ sung file BM04 nếu số F lệch FR |

## 7. Câu hỏi mở

**Nghĩa (dashboard, T97)**

| # | Câu hỏi | Đề xuất |
|---|---|---|
| N1 | Chấp nhận snake_case + id chuỗi + base `/api/operator/v1` thay cho camelCase/id số/`/api/v1/operator` của mock? | Có — sinh client từ OpenAPI (WP2 §4) để không sửa tay |
| N2 | UnlockConnector có bắt buộc cho demo không? Nếu có cần thêm vào SRS Table 7 #2 trước | Bỏ khỏi v0.1 |
| N3 | Operator có cần trình xem bản tin OCPP (FE-08)? Table 6 không có màn hình này cho Operator | Giữ endpoint lọc theo operator, thêm dòng vào Table 5/6 |
| N4 | Màn hình biểu giá theo 3 band DB hay 4 khung SRS? | 3 band đến khi có migration |
| N5 | `technician` có bị cấm sửa biểu giá/khuyến mãi, xem doanh thu không? | Hết câu hỏi: ADR-0035 bỏ chức vụ |
| N6 | Chu kỳ poll 5 s có đủ cho Review 3 hay cần SSE ngay? | Poll; SSE sau |
| N7 | `summary` operator có đủ trường như `OperatorSummary` của mock (thêm `uncertain_starts`)? | Theo schema `OperatorSummary` trong YAML |
| N8 | FE-01d qua Caddy cùng origin: trình duyệt gửi `Origin: https://$DOMAIN` với `POST /api/auth/v1/login` → hiện 403 `forbidden_origin`. Thêm danh sách origin từ biến môi trường? (§2.7 #3) | Có, biến môi trường, không `*` |
| N9 | Bộ giới hạn đăng nhập sau Caddy: đọc giá trị cuối của `X-Forwarded-For` theo cờ nào — dùng lại `OCPP_TRUST_PROXY` hay biến riêng? Driver API cùng tình trạng (§2.7 #2) | Biến riêng cho cổng 3000, cùng cách lấy giá trị cuối như `ocpp-server.ts` |
| N10 | Khi có route danh sách: bỏ luật "có query → 400" và kiểm tham số **sau** guard (để request không token luôn 401)? | Có |
| N11 | `detail` của lỗi xác thực hiện bằng mã lỗi; dashboard tự dịch mã hay CSMS trả câu tiếng Việt như các bề mặt khác? | CSMS trả câu tiếng Việt, mã giữ nguyên |
| N12 | Ai thêm `DASHBOARD_JWT_*` vào `infra/staging/docker-compose.yml`, `init-env.sh` và `lib.sh check_env` trước FE-01d (§2.7 #4)? | FE-01d, theo mẫu `DRIVER_API_JWT_*` |
| N13 | ADR-0018 còn trạng thái "Đề xuất" dù code đã merge — chuyển "Chấp nhận"? | **Đóng 16/11 (T125):** đã chuyển "Chấp nhận" cùng lúc sửa mục 3 |
| N14 | Thời hạn refresh token dashboard (`DASHBOARD_JWT_REFRESH_TTL_S`): mặc định bao nhiêu, giới hạn nào? (§2.2b) | **Đóng 16/11 (Nghĩa):** 43 200 s (12 giờ, một ca kể cả giao ca), giới hạn 3 600 … 86 400 |
| N15 | ADR-0018 #3 ("8 giờ, không refresh") và dòng loại "Access 15 phút + refresh token" trái quyết định 12/11 của Ân — sửa ADR-0018 hay viết ADR mới thay mục 3? Ai làm? | **Đóng 16/11 (T125):** sửa tại chỗ — ADR-0018 còn "Đề xuất" nên quy tắc "không sửa ADR đã Chấp nhận" chưa áp dụng (như ADR-0011 sửa 25/10); có ghi chú ngày sửa ở mục 3. Số 0019 đã dùng cho ADR báo lỗi của tài xế |
| N16 | Ai làm T125 (đổi 8 h → 900 s, thêm refresh, sửa FE-01b gọi refresh)? | **Đóng:** Nghĩa |
| N17 | Refresh trả về có kèm `user` không? Hợp đồng chọn **không** (như Driver API) — dashboard đã có `user` từ lúc đăng nhập | Không; cần thì gọi `/me` |
| N18 | Role DB đổi giữa hai lần refresh (nhân viên → Admin, hoặc bị chuyển Operator): hợp đồng trả 401 `invalid_refresh_token` (đăng nhập lại), không lặng lẽ phát access với role mới | Giữ 401 — khu vực dashboard đang mở gắn với role lúc đăng nhập |
| N19 | Dashboard giữ refresh token ở đâu? ADR-0018 #8 để access trong `sessionStorage`; refresh token sống lâu hơn nên lộ qua XSS thì thiệt hơn | `sessionStorage` như access (đóng tab là mất); cookie httpOnly để sau vì cần CSRF + đổi CORS |
| N20 | Cột danh sách giao dịch Admin (§4.1) — màn 35 cần cột nào, bỏ cột nào? | Bảng 23 cột ứng viên ở §4.1; chốt cùng Khang |

**Khang (doanh thu T108, ngoại lệ thanh toán)**

| # | Câu hỏi | Đề xuất |
|---|---|---|
| ~~K1~~ | ~~Chốt BR-P46 "không phí/không chia" với bản vẽ Revenue Share + UC-ADM-09~~ | **Đóng** — D6 09/11: không phí, không chia. Còn việc Ân sửa bản vẽ (A5) |
| K2 | Doanh thu có trừ `adjustment` gắn phiên không? Nguồn: SRS Table 7 #11 — "amendments create compensating entries, never edits" (bút toán bù khi sửa phiên; BR-P20 chỉ là số dư âm, không phải nguồn của luật này) | ~~Có, nếu `adjustment` mang `session_id`; xác nhận cách ghi~~ → T108 20/11: **T108 v1 chưa cộng adjustment gắn phiên; xem lại khi có luồng sửa phiên** (chỉ `session_debit`) |
| ~~K3~~ | ~~Xếp kỳ theo `ended_at` hay ngày reconciled?~~ | **Đã chốt** (Trí 12/11): `reconciled` theo đúng mốc giờ quyết toán dùng để tính giá (giờ trụ đã kiểm / giờ CSMS khi rơi về — ~~chờ #120 chốt cách lưu~~ → T108 20/11: đã lưu ở `priced_ended_at`, #120 / T134), dự phòng `COALESCE(cp_stopped_at, received_stopped_at)`; `closed` / `review` theo `received_stopped_at`; chia kỳ UTC+7; kỳ cũ có thể đổi → "tính đến lúc …". Chi tiết §4 |
| K4 | Đường dẫn admin billing: `/api/admin/billing/…` (WF-02 D8) hay `/api/admin/v1/billing/…` (hợp đồng này)? | `/api/admin/v1/…` để một bề mặt có một tiền tố và một cơ chế JWT |
| K5 | Phiên unattributed có cần giá ước tính (Table 7 #11 "reports separately") không? | Không có tiền trong v0.1; chỉ phiên + Wh |
| K6 | Khuyến mãi áp vào giá lúc quyết toán chưa? Nếu chưa, `promotions` chỉ là CRUD | ~~Ghi rõ trong T108~~ → T108 20/11: **chưa** — quyết toán treo mọi phiên có `promotion_id` (job `pending` `promotion_unsupported`), nên phiên đó không vào doanh thu mà nằm ở `unsettled` (§4). T108 không sửa quyết toán. **Đóng 02/01/2027 (T259 phần K + B, ADR-0038):** quyết toán tự áp một khuyến mãi lợi nhất sau ưu đãi gói; phiên đang treo `promotion_unsupported` được tính ở lượt thử lại kế tiếp |
| ~~K7~~ | ~~"Giao dịch" của UC-ADM-10 là **phiên sạc** (một dòng một phiên, lọc được theo Operator / trạm) hay **dòng sổ cái** (`credit_transactions`: top-up, trừ phiên, hoàn, adjustment)?~~ | **Đã chốt** (T108b 20/11): phiên sạc — top-up / hoàn / HĐĐT không thuộc Operator; sổ cái thuộc màn Billing Exceptions |
| ~~K8~~ | ~~CSV có cần thông tin tài xế (email, điện thoại) không? Tệp gửi cho công ty khách hàng~~ | **Đã chốt** (T108b 20/11): chỉ `driver_id`; không xuất dữ liệu cá nhân (BR-P05) |
| K9 | Định dạng CSV: UTF-8 có BOM? dấu phẩy hay chấm phẩy (Excel locale VN mặc định dùng `;`)? thời điểm UTC+7 có offset hay UTC? tiền số nguyên không dấu nghìn? | BOM + phẩy + UTC+7 có offset + số nguyên — cùng quy ước với `revenue.csv` (đổi thì đổi cả hai) |
| ~~K10~~ | ~~Ngưỡng số dòng của `transactions.csv` (không phân trang)~~ | **Đã chốt** (T108b 20/11): 100 000 dòng → quá thì 400 `export_too_large`, chia kỳ nhỏ hơn |
| ~~K11~~ | ~~Phiên `orphaned` / `failed` có hiện trong danh sách giao dịch không (không có tiền)?~~ | **Đã chốt** (T108b 20/11): không — không vào doanh thu, xem ở `/admin/v1/sessions` |
| ~~K12~~ | ~~`started_at` theo đồng hồ CSMS hay trụ; `amount_vnd` lấy từ `session_debit` hay `sessions.total_cost_vnd` (hai số có luôn bằng nhau không)?~~ | **Đã chốt** (T108b 20/11): CSMS (`received_started_at`); `session_debit` — đúng nguồn của doanh thu |

**Ân (onboarding T119, sổ trụ, thẻ)**

| # | Câu hỏi | Đề xuất |
|---|---|---|
| A1 | Mất mật khẩu trụ: cần `POST /operator/v1/charge-points/{id}/credential` (cấp lại, ADR-0011 "chưa có")? | Thêm ở v0.2, đổi băm + đóng socket cũ |
| A2 | `disable`/`enable` có gửi `ChangeAvailability` xuống trụ không, hay chỉ chặn ở CSMS? | Chỉ CSMS trong v0.1; BR-P07 cho phần cấu hình |
| A3 | Ai tạo operator, site? | Seed đến khi có UC |
| A4 | Free-vend tag trùng `card_identifier` thẻ đã đăng ký → 409? | Có (`tag_conflicts_with_card`) |
| A5 | Sửa bản vẽ Revenue Share / Platform Fee theo K1 | — |

**Trí (tự giữ)**: T1 `remote_start` của operator có cần thật cho Review 3 không; ~~T2 xác thực nhân viên
dùng chung bộ đếm thử sai với tài xế hay riêng~~ — đã trả lời bằng code FE-01a: **riêng** (một
`ChargePointLoginLimiter` cho dashboard, cùng số 5 / 20 / 60 s / 15 phút); ~~T3 cập nhật SRS
(UC-ADM-09/10, BR-P46, T110)~~ — xong ở #124 (T126).

## 8. Kiểm chứng

```bash
npm ci --ignore-scripts
# parse YAML (js-yaml có sẵn trong node_modules)
node -e "require('js-yaml').load(require('fs').readFileSync('docs/api/operator-admin-api.openapi.yaml','utf8'))"
npx prettier --check docs/api/operator-admin-api.openapi.yaml docs/api/OPERATOR-ADMIN-API-HOP-DONG.md
```

Ngoài parse, một script tạm (không commit) đã kiểm: mọi `$ref` nội bộ giải được, `operationId` duy
nhất, path param khớp template, mọi operation có `x-roles`/`x-status`/`x-owner`/`x-refs`, mọi route
có bearer khai báo 401 và 403, route công khai có `security: []`, role khớp bề mặt, và không còn tên
payment_mode / loại thẻ mà T110 bỏ; từ 12/11 kiểm thêm `x-status` thuộc tập 5 giá trị (có
`implemented`), không còn component thừa. Bản BE-33 (12/11, lần 2) kiểm thêm **mọi** operation — cả
hai route công khai — có 401 và 403, và đếm 76 operation (2 auth / 39 operator / 35 admin);
`RefreshRequest`, `InvalidRefreshToken` có lại cho T125 (đặt tên như Driver API), cùng
`DashboardAccessToken`, `RefreshForbidden`, `TransactionPage`, `TransactionRow`, `TransactionKind`,
`TransactionsBadRequest`. Hai operation đăng nhập / refresh từng có khoá `x-target` ghi đích T125;
bỏ khi T125 có code (16/11), cả hai nay `x-status: implemented`.
Ma trận ở §9 sinh từ `x-roles` bằng chính script đó. `prettier --check` qua vì `.prettierignore` bỏ
qua `docs/` và `**/*.md` (bảng viết tay), không phải vì file đã được định dạng. **Chưa chạy
Redocly** vì chưa có trong dependency (không tự tải công cụ chưa được duyệt — như Driver API §10).

## 9. Ma trận role × endpoint (NFR-05)

Sinh từ `x-roles` trong YAML. ✓ = được gọi · 403 = token hợp lệ nhưng sai role (F-13) · 401 = không
token hoặc token hỏng / hết hạn. Hai route công khai là `POST /api/auth/v1/login` và
`POST /api/auth/v1/refresh`: ai cũng gọi được, chỉ nhân viên hoặc Admin đăng nhập thành công (tài xế
nhận 401 `invalid_credentials`), chỉ refresh token dashboard còn hạn của user còn đủ điều kiện mới đổi
được access (refresh token tài xế, access token hay token hết hạn → 401 `invalid_refresh_token`;
tài khoản bị khoá → 403 `account_locked`). Refresh token dùng làm Bearer ở mọi route có ✓ → 401. Test tự
động của NFR-05 nên lặp bảng này: với mỗi endpoint × mỗi role, gọi bằng token của role đó và so mã
trạng thái (2xx/4xx nghiệp vụ khác với 401/403). Ba điều kiện của hành vi hiện tại (§2.2a):

- gọi **không kèm query string** — hiện có query thì nhận 400 trước guard;
- cột `driver` = 403 chỉ khi CSMS có cấu hình `DRIVER_API_JWT_*` (guard cần khoá đó để nhận ra token
  tài xế), không thì 401;
- route chưa viết vẫn ra đúng 401 / 403 của bảng (guard chạy trước khi khớp route); token đúng vai trò
  nhận 404 cho tới khi route có. `test/fe01-dashboard-auth.integration.test.ts` (TC-F13-01) đã kiểm
  đúng điều này cho `/me` và một đường dẫn chưa có (`/x`) ở cả hai bề mặt.

**Test tự động (T195, 01/12):** `apps/csms/test/nfr05-role-matrix.integration.test.ts` (TC-NFR-05) đọc
mọi operation trong YAML theo `x-roles` (99 operation ngày 01/12, không còn 76 như bảng dưới) và gọi
mỗi operation × {không token, driver, operator_staff, admin} qua HTTP thật: không token → 401, sai role
→ 403, đúng role → không 401 / 403; hai route công khai không bao giờ 403. Thêm bốn route billing đã
chạy trên main nhưng YAML chưa có (`GET …/billing/exceptions`, `POST …/top-ups/{id}/recheck`,
`…/top-ups/{id}/exception-reviewed`, `…/payment-conflicts/{id}/review` — T189 bổ sung), tự bỏ khỏi danh
sách phụ khi YAML có. Kết quả 01/12: 104/104 ca đạt. Operation mới thêm vào YAML được kiểm mà không
sửa test.

| # | Endpoint | Không token | driver | operator_staff | admin | Trạng thái |
|---|---|---|---|---|---|---|
| 1 | `POST /api/auth/v1/login` | công khai | — | — | — | implemented (900 s + refresh, T125) |
| 2 | `POST /api/auth/v1/refresh` | công khai | — | — | — | implemented (T125) |
| 3 | `GET /api/operator/v1/me` | 401 | 403 | ✓ | 403 | implemented |
| 4 | `GET /api/admin/v1/me` | 401 | 403 | 403 | ✓ | implemented |
| 5 | `GET /api/operator/v1/sites` | 401 | 403 | ✓ | 403 | implemented (FE-02) |
| 6 | `GET /api/operator/v1/charge-points` | 401 | 403 | ✓ | 403 | implemented (FE-03) |
| 7 | `POST /api/operator/v1/charge-points/{id}/activate` | 401 | 403 | ✓ | 403 | implemented (BE-44) |
| 8 | `GET /api/operator/v1/charge-points/{chargePointId}` | 401 | 403 | ✓ | 403 | implemented (FE-05) |
| 9 | `GET /api/operator/v1/charge-points/{chargePointId}/metrics` | 401 | 403 | ✓ | 403 | planned |
| 10 | `POST /api/operator/v1/charge-points/{chargePointId}/disable` | 401 | 403 | ✓ | 403 | implemented (T177) |
| 11 | `POST /api/operator/v1/charge-points/{chargePointId}/enable` | 401 | 403 | ✓ | 403 | implemented (T177) |
| 12 | `GET /api/admin/v1/charge-points` | 401 | 403 | 403 | ✓ | partial (BE-44) |
| 13 | `POST /api/admin/v1/charge-points` | 401 | 403 | 403 | ✓ | implemented (BE-44) |
| 14 | `GET /api/admin/v1/charge-points/{chargePointId}` | 401 | 403 | 403 | ✓ | planned |
| 15 | `PATCH /api/admin/v1/charge-points/{chargePointId}` | 401 | 403 | 403 | ✓ | implemented (T206) |
| 16 | `PUT /api/admin/v1/charge-points/{chargePointId}/free-vend-tag` | 401 | 403 | 403 | ✓ | planned |
| 17 | `POST /api/admin/v1/charge-points/{chargePointId}/decommission` | 401 | 403 | 403 | ✓ | planned |
| 18 | `GET /api/operator/v1/summary` | 401 | 403 | ✓ | 403 | implemented (FE-03) |
| 19 | `POST /api/operator/v1/charge-points/{chargePointId}/commands` | 401 | 403 | ✓ | 403 | console |
| 20 | `GET /api/operator/v1/commands/{commandId}` | 401 | 403 | ✓ | 403 | planned |
| 21 | `GET /api/operator/v1/ocpp-messages` | 401 | 403 | ✓ | 403 | console |
| 22 | `GET /api/operator/v1/faults` | 401 | 403 | ✓ | 403 | console |
| 23 | `POST /api/operator/v1/faults/{faultId}/acknowledge` | 401 | 403 | ✓ | 403 | console |
| 24 | `POST /api/operator/v1/faults/{faultId}/reset` | 401 | 403 | ✓ | 403 | console |
| 25 | `POST /api/operator/v1/faults/{faultId}/close` | 401 | 403 | ✓ | 403 | console |
| 26 | `GET /api/operator/v1/sessions` | 401 | 403 | ✓ | 403 | console |
| 27 | `GET /api/operator/v1/sessions/{sessionId}` | 401 | 403 | ✓ | 403 | console |
| 28 | `POST /api/operator/v1/sessions/{sessionId}/resolve` | 401 | 403 | ✓ | 403 | service |
| 29 | `POST /api/operator/v1/sessions/{sessionId}/assign` | 401 | 403 | ✓ | 403 | in_progress |
| 30 | `POST /api/operator/v1/sessions/{sessionId}/close` | 401 | 403 | ✓ | 403 | in_progress |
| 31 | `GET /api/operator/v1/reconciliation-records` | 401 | 403 | ✓ | 403 | console |
| 32 | `GET /api/operator/v1/charge-intents` | 401 | 403 | ✓ | 403 | planned |
| 33 | `GET /api/operator/v1/charge-intents/{intentId}/recovery` | 401 | 403 | ✓ | 403 | service |
| 34 | `POST /api/operator/v1/charge-intents/{intentId}/begin-recovery` | 401 | 403 | ✓ | 403 | service |
| 35 | `POST /api/operator/v1/charge-intents/{intentId}/complete-recovery` | 401 | 403 | ✓ | 403 | service |
| 36 | `POST /api/operator/v1/charge-intents/{intentId}/restore-connector` | 401 | 403 | ✓ | 403 | service |
| 37 | `POST /api/operator/v1/charge-intents/{intentId}/retry-recovery` | 401 | 403 | ✓ | 403 | service |
| 38 | `POST /api/operator/v1/charge-intents/{intentId}/approve-late-start` | 401 | 403 | ✓ | 403 | service |
| 39 | `POST /api/operator/v1/sessions/{sessionId}/recover-stop` | 401 | 403 | ✓ | 403 | service |
| 40 | `POST /api/operator/v1/sessions/{sessionId}/tariff-boundary` | 401 | 403 | ✓ | 403 | service |
| 41 | `GET /api/operator/v1/tariffs` | 401 | 403 | ✓ | 403 | implemented (FE-06) |
| 42 | `PUT /api/admin/v1/operators/{operatorId}/tariffs` | 401 | 403 | 403 | ✓ | implemented (T209; trước là `PUT /api/operator/v1/tariffs`) |
| 43 | `GET /api/operator/v1/promotions` | 401 | 403 | ✓ | 403 | implemented (FE-06) |
| 44 | `POST /api/admin/v1/operators/{operatorId}/promotions` | 401 | 403 | 403 | ✓ | implemented (T209; trước là route operator) |
| 45 | `PATCH /api/admin/v1/operators/{operatorId}/promotions/{promotionId}` | 401 | 403 | 403 | ✓ | implemented (T209; trước là route operator) |
| 46 | `POST /api/admin/v1/operators/{operatorId}/promotions/{promotionId}/deactivate` | 401 | 403 | 403 | ✓ | implemented (T209; trước là route operator) |
| 47 | `GET /api/operator/v1/revenue` | 401 | 403 | ✓ | 403 | planned |
| 48 | `GET /api/operator/v1/revenue.csv` | 401 | 403 | ✓ | 403 | planned |
| 49 | `GET /api/admin/v1/revenue` | 401 | 403 | 403 | ✓ | planned |
| 50 | `GET /api/admin/v1/revenue.csv` | 401 | 403 | 403 | ✓ | planned |
| 51 | `GET /api/admin/v1/transactions` | 401 | 403 | 403 | ✓ | planned |
| 52 | `GET /api/admin/v1/transactions.csv` | 401 | 403 | 403 | ✓ | planned |
| 53 | `GET /api/admin/v1/users` | 401 | 403 | 403 | ✓ | implemented (T161) |
| 54 | `POST /api/admin/v1/users` | 401 | 403 | 403 | ✓ | implemented (FE-19) |
| 55 | `GET /api/admin/v1/users/{userId}` | 401 | 403 | 403 | ✓ | implemented (FE-19) |
| 56 | `PATCH /api/admin/v1/users/{userId}` | 401 | 403 | 403 | ✓ | implemented (FE-19) |
| 57 | `PUT /api/admin/v1/users/{userId}/role` | 401 | 403 | 403 | ✓ | implemented (FE-19) |
| 58 | `POST /api/admin/v1/users/{userId}/lock` | 401 | 403 | 403 | ✓ | implemented (FE-19) |
| 59 | `POST /api/admin/v1/users/{userId}/unlock` | 401 | 403 | 403 | ✓ | implemented (FE-19) |
| 59a | `POST /api/admin/v1/users/{userId}/close` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 59b | `GET /api/admin/v1/users/{userId}/status-events` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 59c | `GET /api/admin/v1/users/{userId}/credit-transactions` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 59d | `GET /api/admin/v1/users/{userId}/top-ups` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 59e | `GET /api/admin/v1/users/{userId}/refunds` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 59f | `GET /api/admin/v1/users/{userId}/loyalty` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 59g | `GET /api/admin/v1/users/{userId}/rfid-cards` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 59h | `GET /api/admin/v1/users/{userId}/vehicles` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 60 | `GET /api/admin/v1/operators` | 401 | 403 | 403 | ✓ | implemented (FE-18) |
| 60a | `GET /api/admin/v1/network/charge-points` | 401 | 403 | 403 | ✓ | implemented (FE-18) |
| 61 | `GET /api/admin/v1/rfid-cards` | 401 | 403 | 403 | ✓ | implemented local (chưa merge/deploy) · WP3/T146 |
| 62 | `POST /api/admin/v1/rfid-cards` | 401 | 403 | 403 | ✓ | implemented local (chưa merge/deploy) · WP3/T146 |
| 63 | `PATCH /api/admin/v1/rfid-cards/{cardId}` | 401 | 403 | 403 | ✓ | implemented local (chưa merge/deploy) · WP3/T146 |
| 64 | `GET /api/admin/v1/summary` | 401 | 403 | 403 | ✓ | implemented (FE-14) |
| 65 | `GET /api/admin/v1/sessions` | 401 | 403 | 403 | ✓ | implemented (T151) |
| 66 | `GET /api/admin/v1/sessions/{sessionId}` | 401 | 403 | 403 | ✓ | implemented (T151) |
| 66a | `POST /api/admin/v1/sessions/{sessionId}/credit-corrections` | 401 | 403 | 403 | ✓ | implemented (T151) |
| 67 | `GET /api/admin/v1/reconciliation-records` | 401 | 403 | 403 | ✓ | console |
| 68 | `GET /api/admin/v1/ocpp-messages` | 401 | 403 | 403 | ✓ | console |
| 69 | `GET /api/admin/v1/billing/top-ups` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69a | `GET /api/admin/v1/billing/top-ups/{topUpId}` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69b | `GET /api/admin/v1/billing/refunds/all` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69b1 | `GET /api/admin/v1/billing/refunds/{refundId}` | 401 | 403 | 403 | ✓ | implemented (T233b) |
| 69c | `GET /api/admin/v1/billing/ledger` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69d | `POST /api/admin/v1/users/{userId}/credit-adjustments` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69e | `GET /api/admin/v1/credit-adjustments` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69f | `POST /api/admin/v1/credit-adjustments/{adjustmentId}/approve` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69g | `POST /api/admin/v1/credit-adjustments/{adjustmentId}/reject` | 401 | 403 | 403 | ✓ | implemented (T233) |
| 69h | `POST /api/admin/v1/users/{userId}/pii-reveal` | 401 | 403 | 403 | ✓ | implemented (T236) |
| 69i | `GET /api/admin/v1/users/{userId}/pii-access-log` | 401 | 403 | 403 | ✓ | implemented (T236) |
| 70 | `POST /api/admin/v1/billing/top-ups/{topUpId}/refund` | 401 | 403 | 403 | ✓ | implemented (hoàn thủ công) |
| 71 | `GET /api/admin/v1/billing/exceptions` | 401 | 403 | 403 | ✓ | implemented (T189: thay `top-ups/late-payments` planned) |
| 72 | `POST /api/admin/v1/billing/top-ups/{topUpId}/late-refund` | 401 | 403 | 403 | ✓ | implemented (hoàn thủ công) |
| 73 | `POST /api/admin/v1/billing/top-ups/{topUpId}/recheck` | 401 | 403 | 403 | ✓ | implemented (T189: thay `e-invoices` planned) |
| 73a | `POST /api/admin/v1/billing/top-ups/{topUpId}/exception-reviewed` | 401 | 403 | 403 | ✓ | implemented |
| 73b | `POST /api/admin/v1/billing/payment-conflicts/{conflictId}/review` | 401 | 403 | 403 | ✓ | implemented |
| 73c | `POST /api/admin/v1/billing/account-closures/{reviewId}/resolve` | 401 | 403 | 403 | ✓ | implemented (T228) |
| 74 | `POST /api/admin/v1/billing/e-invoices/{invoiceId}/retry` | 401 | 403 | 403 | ✓ | implemented |
| 75 | `GET /api/admin/v1/billing/refunds` | 401 | 403 | 403 | ✓ | implemented (hoàn thủ công) |
| 76 | `POST /api/admin/v1/billing/refunds/{refundId}/confirm` | 401 | 403 | 403 | ✓ | implemented (hoàn thủ công) |
| 77 | `POST /api/admin/v1/billing/refunds/{refundId}/fail` | 401 | 403 | 403 | ✓ | implemented (hoàn thủ công) |
| 78 | `POST /api/admin/v1/billing/refunds/{refundId}/redo` | 401 | 403 | 403 | ✓ | implemented (hoàn thủ công) |
| 79 | `GET /api/operator/v1/faults/stats` | 401 | 403 | ✓ | 403 | implemented |
| 80 | `GET /api/admin/v1/faults/stats` | 401 | 403 | 403 | ✓ | implemented |
| 81 | `GET /api/operator/v1/fault-reports` | 401 | 403 | ✓ | 403 | implemented |
| 82 | `GET /api/admin/v1/operators/{operatorId}/tariffs` | 401 | 403 | 403 | ✓ | implemented (T209) |
| 83 | `GET /api/admin/v1/operators/{operatorId}/promotions` | 401 | 403 | 403 | ✓ | implemented (T209) |
| 84 | `PUT /api/operator/v1/tariffs` | 401 | 403 | ✓ | 403 | implemented (QA-29 + T209: chỉ `site_id` của trạm mình) |
| 85 | `GET /api/admin/v1/pricing/templates` | 401 | 403 | 403 | ✓ | implemented (T234) |
| 86 | `POST /api/admin/v1/pricing/simulate` | 401 | 403 | 403 | ✓ | implemented (T234) |
| 87–91 | `GET/POST /api/operator/v1/tariff-plans`, `GET …/current`, `POST …/use-default`, `GET …/{id}` | 401 | 403 | ✓ | 403 | implemented (T210c; tạo biểu giá chung → 403, trạm khác → 404) |
| 92–96 | cùng 5 route dưới `/api/admin/v1/operators/{operatorId}/tariff-plans…` | 401 | 403 | 403 | ✓ | implemented (T210c) |
| 99–101 | `GET /api/operator/v1/sessions/{id}/telemetry-series`, `…/ocpp-frames`, `…/ocpp-frames/{frameId}` | 401 | 403 | ✓ | 403 | implemented (T252, 0.38.0) |
| 102–104 | cùng 3 route dưới `/api/admin/v1/sessions/{id}/…` | 401 | 403 | 403 | ✓ | implemented (T252, 0.38.0) |
| 105 | `POST /api/admin/v1/pricing-lab/simulations` | 401 | 403 | 403 | ✓ | implemented (T257, 0.42.0) |
| 106 | `GET /api/admin/v1/competitor-prices` | 401 | 403 | 403 | ✓ | implemented (T257, 0.42.0) |
| 107 | `GET /api/operator/v1/home-summary` | 401 | 403 | ✓ | 403 | implemented (0.47.0) |
| 108 | `GET /api/admin/v1/home-summary` | 401 | 403 | 403 | ✓ | implemented (0.47.0) |
| 109 | `GET /api/auth/v1/me` | 401 | 403 | ✓ | ✓ | implemented (0.51.0) |
| 110 | `PATCH /api/auth/v1/me` | 401 | 403 | ✓ | ✓ | implemented (0.51.0) |
| 111 | `PUT /api/auth/v1/me/password` | 401 | 403 | ✓ | ✓ | implemented (0.51.0) |
| 112 | `POST /api/admin/v1/users/{userId}/password-reset` | 401 | 403 | 403 | ✓ (Admin đích: Admin chính) | implemented (0.51.0, T272) |
| 113 | `POST /api/auth/v1/password/reset` | công khai | — | — | — | implemented (0.51.0) |
| 114 | `GET /api/admin/v1/audit-events` | 401 | 403 | 403 | ✓ (Admin chính) | implemented (0.51.0) |
| 115–120 | `GET/POST /api/admin/v1/tariff-versions`, `GET/PUT/DELETE …/{id}`, `POST …/{id}/publish` | 401 | 403 | 403 | ✓ | implemented (T257, 0.47.0) |
| 121 | `GET /api/admin/v1/sessions/{sessionId}/notifications` | 401 | 403 | 403 | ✓ | implemented (T271-B, 0.52.0) |
| 125–126 | `GET/POST /api/admin/v1/subscription-plans` | 401 | 403 | 403 | ✓ | implemented (T259, 0.55.0) |
| 127–129 | `GET/PUT/DELETE /api/admin/v1/subscription-plans/{id}` | 401 | 403 | 403 | ✓ | implemented (T259, 0.55.0) |
| 130–131 | `POST /api/admin/v1/subscription-plans/{id}/publish`, `…/retire` | 401 | 403 | 403 | ✓ | implemented (T259, 0.55.0) |
| 132 | `GET /api/admin/v1/subscription-stats` | 401 | 403 | 403 | ✓ | implemented (T259, 0.55.0) |

T209 (BR-P58): ✓ ở cột `operator_staff` nghĩa là tài khoản **đã được giao trạm**; tài khoản chưa giao
trạm nhận 403 `site_not_assigned` ở mọi dòng `operator_staff` trừ `/me`. Test NFR-05 vì vậy giao cho
tài khoản staff của nó một trạm. POST / PATCH lên `/api/operator/v1/promotions…` vẫn được RolesGuard nhận
(route còn khai các method đó) rồi trả 403 `forbidden` (khuyến mãi: Operator chỉ xem). `PUT
/api/operator/v1/tariffs` không có `site_id` trả 400 `site_id_required` (dòng 84).

## RFID credit protection — 27/11/2026

Operator CP detail và Admin summary có `rfid_credit_protection` độc lập recent_commands: total, exhausted_stops, held_vnd chuỗi bigint, limit=50 và items. Items chứa session/connector, `charge_point_code` (mã hiển thị của trụ hoặc số seri nếu chưa có mã), hold/state/reason, stop reason/state/attempts/limit/last command/due/exhausted/error, account và settlement reason. Exhausted ưu tiên, không bị mất sau 20 lệnh mới; Operator scope qua site, trụ khác 404. Phiên active không đưa vào revenue/unsettled. [Luồng và giới hạn](../tasks/rfid-credit-protection.md), schema `RfidCreditProtection` trong OpenAPI.


### Điều khiển trụ khi nhân viên hỗ trợ tài xế (FR-10/11)

Từ màn 20, staff gọi POST dưới `/operator/v1/charge-points/{id}/commands/`. CSMS xác định đơn vị và nhân viên qua phiên đăng nhập.

T226 (04/12/2026): `POST …/commands/driver` nhận `{query}` (2–254 ký tự, một phần tên hoặc email) cho ô gợi ý
tài xế của tab "Lệnh": tối đa 10 tài xế `active` có ít nhất một xe, cùng luật với ô tìm tài xế khi gán phiên
(`assignmentOptions`), trả `{items: [{driver_id, full_name, email, vehicles: [{vehicle_id, plate_number,
model_name, is_default}]}]}`, xe mặc định đứng đầu. Dạng cũ `{email}` (khớp đúng email) vẫn trả `{vehicles}`.
Sai dạng → 400; trụ không thuộc trạm của tài khoản → 404.

| Đường dẫn con | Dữ liệu | Kết quả |
| --- | --- | --- |
| `driver` | Email chính xác | Danh sách xe đang dùng, tên và biển số để xác nhận |
| `start` | ID tài xế, xe, súng, mục tiêu Wh, request_id | Kết quả yêu cầu bắt đầu. Dùng luồng giữ tín dụng và quyết toán của tài xế |
| `stop` | session_id, request_id | Mã lệnh và phản hồi của trụ. Phiên kết thúc khi có chỉ số chốt |
| `reset` | request_id | Phản hồi Reset mềm. Trụ mất kết nối hoặc còn phiên mở trả 409 |

Giữ nguyên request_id khi gửi lại một thao tác. Doanh thu theo trạm và kỳ lấy từ bảng kê đã quyết toán.

### T206 — Đổi site trước khi kích hoạt

Admin gửi `PATCH /api/admin/v1/charge-points/{id}` với đúng một trường `site_id` nguyên dương. Trả 200 kèm dòng sổ đăng ký; chọn lại cùng site giữ nguyên mã. Khi đổi site, trụ đã có mã in được cấp mã theo tỉnh của site đích, trụ chưa có mã sẽ nhận mã lúc kích hoạt. 400 cho query hoặc body sai; 401 thiếu token; 403 sai vai trò; 404 `site_not_found` hoặc `charge_point_not_found`; 409 `not_registered` nếu đã kích hoạt.

### T209 — Một tài khoản Operator cho mỗi trạm (BR-P58, 02/12/2026)

Quyết định của Ân 01/12/2026. Migration 0041: `operator_staff.site_id` (FK `sites`, NULL được) +
UNIQUE (`site_id`). RolesGuard đọc `site_id` từ DB vào principal (không bao giờ từ request); tài khoản
chưa giao trạm → 403 `site_not_assigned` trên mọi route `/api/operator/v1` trừ `/me`. `/me` trả thêm
`site_id`, `site_code`, `site_name`.

| Route operator | Cách lọc theo trạm |
|---|---|
| `GET /sites` | chỉ trạm của mình (1 dòng) |
| `GET /charge-points`, `GET /charge-points/{id}`, `/metrics`, `/summary` | `charge_points.site_id` = trạm; `site_id` lọc khác trạm → 404 |
| `GET /charge-points/unassigned`, `POST …/activate`, `POST …/credential` | trụ gán vào trạm của mình (service onboarding đọc `site_id` của tài khoản) |
| `PUT …/specs`, `POST …/simulator` | trụ của trạm mình, khác → 404 |
| `POST …/commands/driver|reset|stop`, `POST …/commands/start` | trụ của trạm mình, khác → 404 |
| `GET /sessions?queue=`, `POST /sessions/{id}/assign|close|resolve` | phiên trên trụ của trạm mình (`lockOperatorSession` kiểm lại `site_id`) |
| `GET /faults`, `POST /faults/{id}/…`, `GET /faults/stats`, `GET /fault-reports` | sự cố / báo cáo trên trụ của trạm mình |
| `GET /revenue`, `GET /revenue.csv` | chỉ trạm mình; `site_id` khác → 404 |
| `GET /tariffs`, `PUT /tariffs?site_id=` | xem biểu chung của đơn vị và biểu của trạm mình; ghi **chỉ biểu riêng của trạm mình** (QA-29 của Trí: trạm có biểu riêng đang hiệu lực thì dùng, không thì biểu chung); `site_id` trạm khác → 404 |
| `GET /promotions`, `POST …/reject` báo cáo chờ | khuyến mãi theo đơn vị, chỉ xem; từ chối báo cáo tài xế chỉ trên trụ của trạm mình (QA-29) |
| `POST /charge-points/{id}/disable`, `…/enable` (T177) | trụ của trạm mình, khác → 404 |

Admin: `POST /admin/v1/users` với `role = operator_staff` bắt buộc `site_id`; `PATCH /admin/v1/users/{id}`
đổi hoặc bỏ trạm; `GET /admin/v1/users` trả `site_id`, `site_code`. Một trạm đã có tài khoản → 409
`site_has_operator`. Test: `apps/csms/test/t209-operator-per-site.integration.test.ts` (TC-BRP58-01…06).

### T225 — Quản lý vòng đời trụ (Operator/Admin API 0.19.0)

- Admin tạm ngừng hoặc mở lại trụ mọi trạm qua `POST /admin/v1/charge-points/{id}/disable` và `/enable`. Body `{reason}` từ 1 đến 500 ký tự. Operator chỉ quản lý trụ của trạm được giao.
- `GET /admin/v1/charge-points/{id}/detail` dùng cùng dữ liệu với chi tiết trụ của Operator. `GET /admin/v1/charge-points` nhận bộ lọc `site_id`.
- Admin xem kết nối qua `GET /admin/v1/charge-points/{id}/connections`. Admin và Operator xem lifecycle qua `GET /api/{admin|operator}/v1/charge-points/{id}/lifecycle-events`. Các route lịch sử trả tối đa 100 dòng gần nhất trong `items` và vẫn có dữ liệu khi trụ đã gỡ.
- Lịch sử ghi REGISTER, ACTIVATE, FIRST_CONNECT, DISABLE, ENABLE và DECOMMISSION. FIRST_CONNECT do hệ thống ghi nên actor là null. Tạm ngừng, mở lại và gỡ trụ ghi người thực hiện, thời điểm và lý do trong cùng transaction với trạng thái.
- OCPP trả Scheduled, Rejected hoặc không xác nhận thì API giữ thay đổi vòng đời và trả `warnings`. Trụ disabled gửi BootNotification sẽ nhận lại lệnh Inoperative. Khi có súng tạm ngừng hoặc được T72 giữ Inoperative, CSMS gửi lệnh theo từng súng để tránh mở các súng đó dù chỉ trong chốc lát.

### T227 — Quản lý trạng thái vận hành từng súng (Operator/Admin API 0.20.0)

- Operator gọi `POST /operator/v1/connectors/{id}/suspend` hoặc `/resume` với body `{reason}` (1–500 ký tự). Admin gọi thao tác ghi trả 403. Ngoài trạm được giao hoặc không thấy súng trả 404. Trụ đã tạm ngừng/gỡ, trạng thái súng không cho phép chuyển hoặc súng đang có phiên/lệnh bắt đầu chờ trả 409.
- `operational_status` là trạng thái quản trị, độc lập với `status` do OCPP báo. Súng tạm ngừng vẫn xuất hiện cho tài xế theo T220. CSMS chỉ gửi ChangeAvailability cho đúng số súng và không gửi Operative cho súng đang bị giữ bởi T72. Phản hồi trụ từ chối, hẹn hoặc im lặng được ghi và trả trong `warnings`, trạng thái quản trị đã lưu. Khi trụ Boot lại, CSMS đồng bộ lại lệnh tạm ngừng và yêu cầu hoạt động lại của từng súng theo trạng thái quản trị, vòng đời trụ và điều kiện giữ súng T72.
- Admin và Operator đọc `GET /{admin|operator}/v1/connectors/{id}/status-history`, `/admin-events`, `/fault-reports`. Phân trang `page`/`page_size` (T226 bổ sung bên dưới; trước đây tối đa 100 mục mới nhất). Operator chỉ đọc được lịch sử súng thuộc cả trạm được giao và đơn vị của tài khoản; ngoài phạm vi trả 404. Báo lỗi theo súng không trả định danh tài xế.
- `PUT /operator/v1/charge-points/{id}/specs` yêu cầu `reason`, giữ quyền manager. Cùng transaction, ghi lý do, người thao tác và thông số trước/sau vào `connector_admin_events`. Khi đổi kW trụ, lịch sử thể hiện ảnh hưởng trên tất cả súng.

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
Driver 60-second grace, late last-five-minute 10000 VND and accepted no-show
20000 VND rules, ETA and tariff logic remain unchanged.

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

OpenAPI 0.22.0 is the T222 contract. See [the write audit and research](../tasks/t222-session-history.md).
Session date filters use RFC 3339 timestamps with a timezone, uppercase `T` and `Z`,
seconds 00–59 and up to 3 fractional digits. The input and normalized UTC year must both be
0001–9999. List filters use inclusive `from` and exclusive `to` against CSMS `received_started_at`.
Both supplied with `from >= to` are 400; unknown or duplicate query keys are 400.
ID combinations with no matching rows return an empty page, not an existence oracle.

Operator: absent `queue` lists all sessions of the currently assigned site, newest `started_at`,
then ID descending, with status/payment_mode/charge_point_id/connector_id/from/to/page/page_size.
Default page_size 50, maximum 100, page 1–100000; totals are not capped at 500.
Explicit `queue=unattributed|review` preserves the existing decision projection, 500-row ceiling,
and accepts only queue/page/page_size (combining general filters with queue is 400).
T223 (03/12/2026): each general row also has `needs_action` (`assign` = the unattributed queue rule,
`resolve` = `review`; empty = nothing to decide) and `not_assignable_reason` (as in the queue), and
`needs_action=true` keeps only those rows (any other value → 400). `GET /operator/v1/sessions/{id}`
returns the same two fields, so the session page shows only the decisions still open. The dashboard shows one
"Phiên sạc" table with these labels and actions; `/operator/session-queue` redirects to it.
Admin: q/status/site_id/charge_point_id/connector_id/driver_id/payment_mode/from/to/page/page_size;
page_size defaults/maxes at 50 and page max is 10000. No operator_id filter.

GET `/api/operator|admin/v1/sessions/{id}/status-history` returns items/total/page/page_size.
Operator is scoped to the current assigned site; admin sees all. Filters: from_status/to_status/event/
from/to, with time against occurred_at; page 1–100000, page_size default 50/max 100.
Owner/site check precedes query validation, so foreign/missing sessions are 404 even for bad queries.
Same-status decision/evidence events are preserved; old sessions without rows return empty history.

Admin detail now includes real meter_values/pauses/reconciliation_records, each at most 100 rows,
newest timestamp then ID first, and corresponding *_total. GET sibling `/meter-values`, `/pauses`,
`/reconciliation-records` pages through full data with default page_size 50/max 100, page max 100000.
All accept from/to against received_at/paused_at/created_at respectively and a measurand/pause_cause/
record_type exact filter. No driver notes/actor exposure is introduced. Operator detail telemetry
remains unimplemented; T222 does not claim otherwise. Auth errors remain 401/403; invalid input 400,
foreign/missing session 404, unsupported method 405. These are read routes with no state transitions.

**T241 (05/12/2026) — biểu đồ điện năng cho Operator, kiểm quyền phiên.** Theo quyết định 04/12, biểu
đồ điện năng chỉ có trên Dashboard, cho cả Admin và Operator. Operator xem **chỉ đọc** phiên của trạm
mình: `GET /operator/v1/sessions/{id}` trả thêm `meter_values` + `meter_values_total` (như Admin), và
`GET /operator/v1/sessions/{id}/meter-values` mở cho `operator_staff` (cùng filter / phân trang như
route admin). Phiên trạm khác hoặc không tồn tại → 404 `not_found`, kể cả khi query sai. `pauses` /
`reconciliation_records` (chi tiết và collection) vẫn chỉ Admin. Quyền thao tác không đổi: dừng phiên
chỉ qua `POST /operator/v1/charge-points/{id}/commands/stop` của Operator (token admin → 403; không có
route dừng phía `/admin/v1` → 404); sửa số tiền phiên chỉ Admin
(`POST /admin/v1/sessions/{id}/credit-corrections`, có lý do 10–500 ký tự + lịch sử `corrections[]`;
token Operator → 403).

### T224 — Trạm Hoạt động / Tạm ngừng, lịch sử trạng thái, sự cố của trạm (03/12/2026)

Trạm có hai trạng thái `active` (Hoạt động) và `suspended` (Tạm ngừng), đổi qua lại, **không xoá**
(giữ lịch sử phiên và doanh thu). Migration 0047: bảng `site_status_events` (cột `sites.status` có từ 0042 của T220)
(`site_id`, `from_status`, `to_status`, `actor_user_id`, `reason`, `at`). Tạm ngừng **không** đổi vòng
đời trụ; trụ chỉ dùng được khi trạm đang hoạt động (phía tài xế đã chặn từ T220). Mọi chuyển
trạng thái đi qua một hàm `siteTransition` (`operator-api/site-status.ts`).

Sau khi commit, cả hai mặt Admin/Operator đồng bộ OCPP `ChangeAvailability` tới các trụ của trạm.
Tạm ngừng trạm khóa mọi súng; hoạt động lại giữ nguyên trụ `disabled`, súng `suspended` và súng đang
được giữ để phục hồi phiên. Đồng bộ lại cả khi nối lại WebSocket không có BootNotification.
Kết quả 200 có thể có `warnings: string[]`: trạng thái đã lưu nhưng có trụ chưa xác nhận lệnh;
dashboard phải hiện cảnh báo này. Trạm không tạm ngừng được nếu còn phiên `orphaned` chưa có
StopTransaction, cũng như các phiên/lệnh bắt đầu đang chạy khác.

| Endpoint | Role | Ghi chú |
|---|---|---|
| `POST /{admin\|operator}/v1/sites/{id}/suspend` | admin (mọi trạm), operator_staff (trạm của mình) | body `{reason}` bắt buộc (1–500 ký tự sau khi cắt khoảng trắng; thiếu, rỗng, trường lạ → 400 `invalid_input`). 200 `{site_id, status, event}`. Đã tạm ngừng → 409 `site_already_suspended`; trạm còn phiên `pending\|active\|paused\|stopping` hoặc lệnh bắt đầu sạc chưa thành phiên (`driver_charge_intents` chưa nhả súng) → 409 `site_has_running_session` (kèm `running_sessions`) |
| `POST /{admin\|operator}/v1/sites/{id}/resume` | như trên | body `{reason}` bắt buộc. Đang hoạt động → 409 `site_already_active` |
| `GET /{admin\|operator}/v1/sites/{id}/status-events` | như trên | `{items: SiteStatusEvent[]}` cả lịch sử, mới trước; mỗi dòng có người thực hiện (`actor_user_id`, `actor_name`, `actor_email`) và lý do |
| `GET /{admin\|operator}/v1/sites/{id}/faults` | như trên | sự cố của mọi trụ trong trạm, mới trước, `SiteFaultPage`. Query `status=all\|open\|raised\|acknowledged\|resetting\|resolved` (mặc định `all`), `from`, `to` (ngày giờ Việt Nam `YYYY-MM-DD`, năm 0001–9999, gồm cả hai đầu, `to ≥ from`), `page`, `page_size` (1–100) |

Phạm vi: người thực hiện lấy từ token. Operator gọi trạm khác của đơn vị hay trạm không có → 404
`site_not_found` (kể cả khi bộ lọc hoặc các trường JSON sai); Admin gọi trạm không có → 404. Sai role → 403, không token → 401.
`GET /operator/v1/sites` trả thêm `status`. Test: `apps/csms/test/t224-site-status.integration.test.ts`,
`src/operator-api/site-status.spec.ts`, `test/migration-0047.integration.test.ts`.

## T229 — Dòng xe, mapping và lịch sử (OpenAPI 0.24.0)

Admin đọc `/api/admin/v1/vehicle-models/{id}`. Danh sách thêm `q,brand,is_active,connector_type,page,page_size`, trả `items,total,page,page_size`.
Các collection `/connector-types`, `/compatible-sites`, `/vehicles`, `/spec-events` có filter và paging (20 mặc định, tối đa 100).
`from` bao gồm, `to` không bao gồm; RFC3339 có múi giờ. Query lạ/trùng bị 400.
Mapping: POST collection; PATCH/DELETE `/{connector_type}/{current}`. Type 2 là AC, còn lại DC. `max_kw` nullable; số dương không quá 1000 và không vượt giới hạn model đã biết. Trùng khóa 409; vượt công suất 422; thiếu model/mapping 404. DELETE không cần body.
Import nhận `connector_mappings` (mảng JSON); bỏ cột giữ mapping cũ, `[]` xóa mapping. Dry-run không ghi; batch lỗi không ghi dòng nào. CSV/Excel dùng JSON trong ô mapping.
Ẩn mẫu xe chỉ chặn thêm mới; xe tài xế đã thêm vẫn sạc được.
Trạm tương thích dùng T220: site active, trụ in_service, cổng operative và đúng loại súng/dòng điện. Không bảo đảm cổng đang trống. Xe đang dùng trả ID, biển số, mặc định/ngày gỡ; không mở rộng email/số điện thoại. Che dữ liệu theo T236 khi task đó hoàn tất.
Thống kê lọc theo giờ bắt đầu phiên: kWh trung bình trên mẫu có công tơ và thời lượng hợp lệ; công suất = tổng kWh / tổng giờ, không phải công suất tức thời. Thiếu mẫu trả null.
Migration 0048 thêm lịch sử append-only; thay đổi và event cùng transaction, no-op không tạo event. Không dựng lại lịch sử trước migration.

## T235 — nhiều súng trên một trụ (API 0.25.0)

API hỗ trợ 1–8 súng (A–H), model chuẩn hoá số súng theo vị trí 1..count và không nhận 0/9.
Số súng của trụ tự do có thể không liên tiếp: QR và gateway tra đúng connector_no hiện có.
Connector 0 giữ nghĩa toàn trụ của OCPP, không phải súng hay mã QR. T220/T227, phạm vi trạm,
phân quyền, trạng thái vận hành và bảo vệ phiên giữ nguyên. Không thêm đường dẫn API.
Mobile T230 vẫn cần mở regex QR từ 1/2 sang 1..8; T235 này không xác nhận sạc gun 3 trên điện thoại.

## Che thông tin cá nhân (T236, OpenAPI 0.26.0)

Phương án b: che ở BE, ngay chỗ dựng JSON (`users/pii-mask.ts`, một chỗ duy nhất). Dashboard hiển thị
đúng chuỗi API trả, không tự che. Tên trường và kiểu giữ nguyên nên `packages/shared` không đổi.

**Ai thấy gì**
- Operator: luôn bản che, không có cách xem đầy đủ.
- Admin: mặc định bản che; xem đầy đủ qua `pii-reveal` (§3.9e), có lý do, ghi `pii_access_log`.
- Tài xế (Driver API): thấy đủ dữ liệu của mình, không đổi.
- Không che: tài khoản staff / admin (màn Tài khoản nhân sự, `/me`, `created_by`, `decided_by`,
  `actor`, `closed_by` khi là staff), thẻ RFID chưa gán tài xế (kể cả free-vend). `actor` / `closed_by`
  là **chính tài xế** (tự đóng tài khoản) thì che như tài xế.
- Lịch sử phiên / giao dịch không bị ẩn, chỉ giới hạn theo role như cũ. Vị trí tài xế: không áp dụng
  (DB không lưu vị trí tài xế; toạ độ chỉ có ở `sites`).

**Quy tắc che** (tiền tố `***` cố định, không lộ độ dài)

| Trường | Bản che | Ví dụ |
|---|---|---|
| Họ tên | ký tự đầu mỗi từ (grapheme, NFC); từ dài hơn 1 ký tự thêm `***` | `Nguyễn Văn A` → `N*** V*** A` |
| Email | ký tự đầu phần tên + `***@` + tên miền | `an.nguyen@gmail.com` → `a***@gmail.com` |
| SĐT | `***` + 3 số cuối | `+84901234512` → `***512` |
| Biển số | `***` + 3 ký tự cuối | `51A-123.45` → `***.45` |
| UID thẻ / `id_tag` | `***` + 4 ký tự cuối | `04A1B2C3D4` → `***C3D4` |

`null` giữ `null`; chuỗi không dài hơn phần giữ lại → `***`; email không có `@` hoặc phần tên một ký tự
→ không lộ phần tên.

**Route đã che**: Operator — `POST …/charge-points/{id}/commands/driver` (cả dạng `{email}`),
`POST …/sessions/{id}/assignment-options`, `id_tag` của `GET …/sessions` (danh sách, chi tiết, hàng đợi
`unattributed` / `review`). Admin — `GET/PATCH …/users[/{id}]` và lock / unlock / close / role (dòng tài
xế), `…/users/{id}/vehicles`, `…/users/{id}/rfid-cards`, `…/users/{id}/status-events` (actor là tài xế),
`…/rfid-cards` (thẻ đã gán), `…/sessions[/{id}]`, `…/credit-adjustments` (list, tạo, duyệt, từ chối),
`…/billing/top-ups[/{id}]`, `…/billing/refunds`, `…/billing/refunds/all`, `…/billing/ledger`,
`…/billing/exceptions`, `…/vehicle-models/{id}/vehicles`. Billing chỉ che trường đang có, không thêm
trường.

**Quy tắc tìm** (Admin `users?q` dòng tài xế, `sessions?q`, `billing/top-ups?q`, Operator `{query}` của
assignment-options và commands/driver): email khớp chính xác (không phân biệt hoa thường, trim); SĐT
khớp chính xác sau `normalizePhoneNumber`; biển số khớp chính xác theo khoá của index 0018 (bỏ khoảng
trắng, `-`, `.`, in hoa) trên mọi xe của tài xế; UID thẻ khớp chính xác (phân biệt hoa thường); họ tên
chứa `q` (ILIKE, `%` `_` `\` là ký tự thường). Một phần email không còn ra kết quả. `sessions?q` còn
khớp mã phiên và `id_tag` chính xác; `rfid-cards?q` là UID chính xác (trước là tiền tố);
`vehicle-models/{id}/vehicles?q` là biển số theo khoá. Tài khoản staff / admin (`role=staff_all`, …)
giữ cách tìm cũ (email / tên chứa, SĐT chính xác).

## T226 bổ sung — sự cố đã đóng cho Admin, cờ OCPP bất thường (API 0.28.0)

Thêm `GET /admin/v1/faults` (chỉ xem, mọi Operator) để tab Sự cố trang trụ của Admin xem cả sự cố đã đóng,
không chỉ `open_faults`. Xác nhận / khởi động lại / đóng sự cố vẫn chỉ Operator. Lịch sử trạng thái súng
không đổi route: dashboard hiện thêm cờ `unexpected_transition`, `vendor_error_code`, `info` mà route đã trả.
`GET /admin/v1/charge-points/{id}/detail` nay trả cả trụ `registered` chưa gán trạm với `site: null`
(trước đây 404 dù Sổ đăng ký có link tới); danh sách mạng lưới và route Operator không đổi.
Thêm `GET /admin/v1/charge-points/{id}/metrics` (Admin, mọi trạm, cả trụ chưa gán trạm): cùng số liệu
với route Operator, cho tab Hiệu suất trang trụ của Admin (trước đây dashboard gọi route chưa có → 404).

## T226 bổ sung — phân trang và lọc lịch sử súng ở server (review-57)

`GET /{admin|operator}/v1/connectors/{id}/status-history`, `/admin-events`, `/fault-reports` nhận
`page` (mặc định 1) và `page_size` (1–100, mặc định 50), trả `{items, total, page, page_size}`, mới nhất
trước như cũ. Trước đây mọi query string (kể cả `page=2`) bị 400 ở cả hai vai trò và route cắt cứng 100
dòng. Phạm vi xét trước: súng không có hoặc ngoài trạm/đơn vị của Operator → 404 kể cả khi tham số sai;
sau đó khóa lạ / trùng, `page` < 1, `page_size` ngoài 1–100 → 400 `invalid_input`. Quá trang cuối trả
`items: []` kèm `total`.

`status-history` thêm `previous_status` từng dòng (trạng thái sự kiện liền trước theo `received_at, id`,
null ở sự kiện đầu tiên) và `unexpected_total` (số dòng `unexpected_transition` trên toàn lịch sử), đều
tính trên cả lịch sử trước khi lọc và cắt trang.

Lọc cũng ở server, trước khi đếm và cắt trang (`total` = số dòng khớp lọc; `unexpected_total` vẫn là cả
lịch sử, không theo lọc):

| Route | Bộ lọc riêng | Cột thời gian của `from` / `to` |
|---|---|---|
| `status-history` | `to_status` = một trong 9 trạng thái OCPP | `received_at` |
| `admin-events` | `kind` = `suspend` \| `resume` \| `specs_change` | `at` |
| `fault-reports` | `cleared` = `true` (Đã xử lý) \| `false` (Đang mở) | `reported_at` |

`from` (bao gồm) / `to` (không bao gồm) theo RFC 3339, `from` < `to`. Giá trị sai, khóa của route khác
(vd. `kind` trên `status-history`) hoặc `status` → 400 `invalid_input`.

Drawer súng (Admin và Operator): mỗi tab một pager 10 dòng/trang ("Hiển thị 11–20 / 133 sự kiện"); đổi
bộ lọc (khoảng ngày, "Trạng thái sau", "Trạng thái báo lỗi") gửi lại truy vấn từ trang 1. Cột "từ" dùng
`previous_status`, cảnh báo đếm theo `unexpected_total`. Không còn lọc / phân trang trong trình duyệt.

Management booking list/detail rows additionally return `charge_point_id` (string ID), projected from the existing scoped charge-point join. Dashboards use the display code as link text to existing charge-point details; older responses without the additive field remain readable. No new booking filter, permission, fee behavior or database migration is introduced.

## Tạo trạm chỉ đăng ký trụ, đơn vị kích hoạt (WF-05 phương án A, API 0.29.0)

`POST /admin/v1/sites` và `POST /admin/v1/sites/{id}/charge-points` (QA-25) nay chỉ đăng ký trụ ở trạm
(`registered`), không còn đi thẳng `awaiting_connection`. Response `charge_points` chỉ còn
`charge_point_id`, `serial_number`, `model_code`, `lifecycle: "registered"`; bỏ `display_code`, `ocpp_url`,
`identity`, `password`, `simulator_available`, `simulator_pending`. Mã in, súng và mật khẩu sinh khi đơn vị
kích hoạt (`POST /operator/v1/charge-points/{id}/activate`, màn 19), mật khẩu hiện một lần cho đơn vị;
simulator được báo lúc đó. `GET /operator/v1/charge-points` bỏ trụ `registered` trừ khi lọc
`lifecycle=registered`. Không có migration.

## "Tạo trạm" thành trang riêng, gợi ý địa chỉ (API 0.30.0)

Hai route mới, chỉ `admin`, cho ô "Địa chỉ" của "Tạo trạm" (`/admin/sites/new`) và "Sửa trạm":

- `GET /admin/v1/places/autocomplete?q=&latitude=&longitude=` → `{ items: AddressSuggestion[] }`
  (`ref_id`, `display`, `name`, `address`; tối đa 10). `q` 2–120 ký tự, không ký tự điều khiển
  (sai: 400 `invalid_search`); toạ độ tuỳ chọn, phải có đủ cả hai (sai: 400 `invalid_input`).
- `GET /admin/v1/places/resolve?ref_id=` → gợi ý kèm `latitude`, `longitude`. `ref_id` dạng
  `auto:…` / `geocode:…` (sai: 400 `invalid_input`).
- `GET /admin/v1/places/reverse?latitude=&longitude=` → `{ items: AddressSuggestion[] }`, địa chỉ tại
  điểm đó, gần nhất trước (Vietmap `reverse/v3`; `ref_id` dạng `vm:…`, không đưa vào `resolve`). Bắt
  buộc đủ hai toạ độ hợp lệ (sai: 400 `invalid_input`). Dashboard gọi khi Admin bấm bản đồ hoặc gõ
  Vĩ độ / Kinh độ, rồi điền ô "Địa chỉ"; `autocomplete` nhận vị trí ghim làm `latitude`/`longitude`.

Dùng lại bộ tìm Vietmap của Driver API (`driver/vietmap.ts`, khoá `VIETMAP_SEARCH_API_KEY` chỉ ở CSMS)
và cùng bộ đệm 2 phút + hạn mức (`ProviderCache`, khoá theo Admin; vượt: 429 `provider_rate_limited` /
`provider_busy`). Chưa cấu hình khoá hoặc Vietmap lỗi: 503 `places_unavailable` (`detail` là lý do);
dashboard vẫn cho gõ tay và chọn trên bản đồ.

Không đổi route trạm: trạm vẫn có thể tạo khi chưa có tài khoản Operator (dashboard bỏ qua bước gắn
tài khoản khi chọn "Chưa gắn tài khoản"); gắn, đổi hoặc gỡ (`PATCH /admin/v1/users/{id}` với
`site_id`, hoặc `site_id: null`) ở trang trạm. Không có migration.

## T228b bổ sung — đặt chỗ đang giữ tiền chặn đóng tài khoản (API 0.31.0)

`POST /admin/v1/users/{id}/close` có thêm lý do chặn `reservation_active` (`ClosureBlocker` thêm mã này và
trường `reservation_no`, số đặt chỗ công khai). Admin không có route huỷ đặt chỗ, nên chờ đặt chỗ hết hạn,
hoặc nhờ nhân viên vận hành trạm huỷ (không phí), rồi đóng lại; hết hạn thì phí không đến vẫn ghi vào ví của
tài khoản đang khoá. Tài xế tự đóng (Driver API 0.34.0)
cũng bị chặn bởi mã này. Không thêm route, không đổi mã lỗi. Kèm sửa (không đổi hợp đồng): nạp, bắt
đầu sạc, đặt chỗ đọc lại trạng thái tài khoản dưới khoá ví, nên request đã qua xác thực trước lúc
Admin đóng commit sẽ nhận mã lỗi đã có (`account_closed` / `forbidden` / `account_locked`), không tạo
dữ liệu cho tài khoản đã đóng.

## Trang chi tiết sự cố — `GET /{operator|admin}/v1/faults/{id}` (API 0.32.0)

Thêm route chi tiết một sự cố cho trang `/operator/faults/:id` và `/admin/faults/:id` (mở từ `#N` ở màn 21,
tab Sự cố của trụ và của trạm). Operator: chỉ trạm của mình (T209), khác trạm / khác đơn vị → 404. Admin:
mọi Operator, chỉ xem (`allowed_actions: []`), thấy `driver_id` của báo cáo. Trường mới so với dòng danh
sách: `source`, `site_id`, `connector_id`, `session`, `acknowledged_by`, `status_event`, `reports`,
`resets`, `timeline` (lược đồ `FaultDetail`). Không đổi route cũ, không có migration.

## T270 — Phạm vi Operator theo trạm

- `GET /api/operator/v1/sites` trả các trạm được giao trực tiếp. `X-Site-Id` chọn trạm cho request,
  mặc định là trạm ưu tiên còn hợp lệ hoặc trạm có ID nhỏ nhất. `/me` trả `site_id` đang chọn.
- Chọn trạm ngoài phạm vi trả 404. Tài khoản chưa được gán trạm trả 403 `site_not_assigned`.
  Thu hồi quyền có hiệu lực ngay với token đang dùng, từ request kế tiếp.
- Các API khu vực của T245 đã được gỡ. Admin dùng các API gán trạm trực tiếp của T270.

## Dữ liệu bị cắt trên dashboard — `energy-series`, `settled` (API 0.34.0)

- `GET /{operator|admin}/v1/sessions/{id}/energy-series`: điện năng (kWh) và công suất (kW) của **trọn
  phiên** cho biểu đồ, tối đa 500 điểm cách đều mỗi đường, kèm tổng số mẫu thật. Trước đây biểu đồ dùng
  `meter_values` trong chi tiết phiên (100 mẫu mới nhất, chung mọi measurand) nên phiên dài mất phần đầu.
  Operator chỉ đọc phiên của trạm đang chọn (`X-Site-Id`, T270); ngoài phạm vi → 404, chưa được gán trạm →
  403 `site_not_assigned`. `meter_values` trong chi tiết giữ nguyên.
- `GET /admin/v1/sessions?settled=true`: chỉ phiên đã trừ tiền, lọc trước khi phân trang (màn Giả lập giá).

Không đổi route cũ, không có migration.

## T252 — Session Telemetry Inspector (UI-51, API 0.38.0)

Ba route chỉ đọc cho tab "Đo đạc" và "Bản tin OCPP" của trang phiên (UC-OPS-14, FR-26, BR-P75/P76), cho
Operator (trạm đang chọn, `X-Site-Id`) và Admin (mọi phiên). Mẫu mới trong lúc sạc đến qua WebSocket T249
(`session-telemetry.md`); các route này là lịch sử và bản tin gốc.

- **`GET …/sessions/{id}/telemetry-series`**: mọi measurand của trọn phiên (điện năng, công suất, công suất
  cho phép, dòng, điện áp, SoC, nhiệt độ), mỗi đường tối đa 500 điểm, mỗi điểm giữ `frame_id` của bản tin
  MeterValues sinh ra nó. `reasons` là các lần lý do giảm công suất đổi, cùng luật với socket.
  `current_reason` là lý do đang áp dụng, luôn `null` khi phiên đã kết thúc (lý do cuối vẫn ở
  `reasons`).
- **`GET …/sessions/{id}/ocpp-frames`**: bản tin của phiên kèm bản tin trả lời, cũ trước, lọc `action`,
  phân trang (mặc định 50, tối đa 200). Chỉ đọc trong khoảng thời gian của phiên để chạm đúng partition.
  `StartTransaction` được gắn theo transaction ID trong phản hồi. Trạng thái và lệnh bảo trì theo
  súng cung cấp ngữ cảnh. `RemoteStartTransaction` thiếu transaction ID nên không gắn vào phiên.
- **`GET …/sessions/{id}/ocpp-frames/{frameId}`**: JSON gốc và bản tin cặp (cùng message id và
  epoch, chiều ngược lại). `idTag`, `parentIdTag` được che như T236 ở mọi độ sâu.

`energy-series` giữ nguyên cho client cũ. Không có migration (dùng `meter_values.message_log_id` của 0054).

## T270 · Gán trạm trực tiếp (API 0.45.0)

- `GET /admin/v1/site-assignments` trả `{operators, unassigned_sites}`. Mỗi Operator có
  `operator_user_id`, `operator_id`, `full_name`, `account_status`, `operator_status` và `sites`.
  Mỗi trạm có `site_id`, `site_code`, `site_name`, `operator_id`.
- `PUT /admin/v1/sites/{siteId}/operator` nhận duy nhất `operator_user_id` dạng chuỗi ID hoặc
  `null` để bỏ gán. Kết quả gồm `site_id` và `operator_user_id`. Trạm đã thuộc Operator khác
  trả `409 site_has_operator`; yêu cầu lặp lại không ghi thêm lịch sử.
- `GET /admin/v1/sites/{siteId}/assignment-events` trả `items` gồm `id`, `site_id`,
  `operator_user_id`, `actor_id`, `action` và `created_at`, mới nhất trước.

## T253 — bảng giá có phiên bản, khung giờ theo thứ (API 0.39.0)

Migration 0056, [ADR-0029](../adr/0029-bang-gia-co-phien-ban-va-phi-chiem-cho.md). Route giữ nguyên
(`…/tariff-plans`, `…/tariffs`); không bỏ, không đổi nghĩa trường cũ. Giá chỉ có hai phạm vi như
trước: giá riêng của trạm → giá chung.

- Mỗi biểu giá là một **phiên bản đã công bố** (BR-P65): `version_no` theo phạm vi, không sửa được;
  bản nháp không xuất hiện ở các route này.
- `periods[].days` (BR-P66): thứ ISO 1–7, không trùng, lưu tăng dần; bỏ trống = đủ 7 thứ. Mỗi thứ phải
  phủ kín 00:00–24:00 → không thì 400 `tariff_gap_or_overlap`; `days` sai → 400 `invalid_input`; vẫn tối
  đa 24 dòng. `GET /tariffs` chỉ trả `days` khi khung không đủ 7 thứ.
- **Phí chiếm chỗ** (BR-P67, Admin): `idle_fee {grace_min, cap_vnd, on_ac, steps[]}` ở
  `POST …/tariff-plans`; sai (kể cả `grace_min` / `from_minute` / `to_minute` > 100 000) → 400
  `invalid_idle_fee`. Bỏ trống: chép từ phiên bản đang áp cho phạm vi
  đó vào ngày bắt đầu (đọc trước khi bản cùng ngày bị thay), không có thì mặc định. Chi tiết biểu giá
  trả `idle_fee`. Phí này thu ở T253 phần C (API 0.48.0, mục dưới).
- Operator gửi `idle_fee` → 403. Operator đọc được giá trạm mình và giá chung; giá của trạm khác →
  404, không hiện trong danh sách.
- Driver API không đổi: xem trước và giữ tiền chỉ lấy dòng giá của thứ hôm nay.

## T257-B — Pricing Lab (API 0.42.0)

Hai route chỉ Admin (Operator → 403) cho màn Pricing Lab (F-19, BR-P77): thử một bộ giá nháp trên
các phiên **đã quyết toán** thật rồi so doanh thu và lãi gộp với số đã thu, kèm bảng giá đối thủ để
tham khảo. Nháp chỉ nằm trong body: không lưu, không công bố, không đụng quyết toán (transaction
`READ ONLY`). Mã nguồn: `operator-api/admin-pricing-lab.ts`, `sessions/pricing-replay.ts`,
`sessions/pricing-lab.ts`; kiểu dùng chung `packages/shared/src/api/pricingLab.ts`.

- **`POST /admin/v1/pricing-lab/simulations`** — body `{site_ids?, from, to, periods, assumptions?}`.
  - `site_ids`: bỏ / `null` / rỗng = mọi trạm, tối đa 200; trạm không có → 404 `site_not_found`.
  - `from`, `to`: ngày Việt Nam, tối đa 90 ngày tính cả hai đầu. Lấy phiên có `charging_statements`
    bắt đầu (giờ CSMS nhận) trong khoảng đó; phiên miễn phí, chưa quyết toán không được tính.
  - `periods`: 1–24 khung `{band, time_start, time_end, price_per_kwh_vnd, days?}`, phủ kín 7 × 24 giờ
    và không chồng (cùng luật biểu giá tuần), sai → 400 `tariff_gap_or_overlap`. Khung qua nửa đêm
    tách làm hai dòng; `time_end` được là `24:00`.
  - `assumptions`: `voltage` `low` (mặc định) / `medium` theo giá EVN cho trạm sạc (QĐ 2892/QĐ-BCT,
    hiệu lực 01/11/2026), `efficiency_percent` số nguyên 50–100 (mặc định 95), `vat_percent`
    0/5/8/10 (mặc định thuế suất đang áp lúc gọi). Câu trả lời ghi lại giả định đã áp và nguồn EVN.
  - Khoá lạ ở bất kỳ cấp nào → 400 `invalid_input`. Đang chạy một mô phỏng khác → 409
    `simulation_busy` (màn hình hiện "thử lại sau", không tự gọi lại liên tục). Truy vấn quá 20 s →
    503 `simulation_timeout` (gợi ý thu hẹp trạm / khoảng ngày).
- **`GET /admin/v1/competitor-prices?country=&item=`** — 24 dòng nạp ở migration 0062, chỉ đọc,
  Việt Nam trước. `stale` = quá 90 ngày kể từ `check_date` (hiện nhãn "cần kiểm lại");
  `usable_as_default` = `confidence` khác `low` (chỉ các dòng này được chọn sẵn để so sánh).
  `vat_included` có thể `null` (nguồn không ghi rõ).

**Đọc kết quả.** `totals`, `by_band` (chỉ khung có trong nháp, thứ tự `off_peak`, `normal`, `peak`) và
`by_site` cùng một hình dạng: `energy_wh`, hai nhánh `actual` / `draft` (doanh thu gồm VAT, trước VAT,
giá vốn điện, lãi gộp, lãi gộp / kWh, giá bình quân / kWh), `diff_revenue_vnd`, `diff_margin_vnd`;
`totals` và `by_site` có thêm `sessions`, `credit_capped_vnd`, `discounts_vnd` (0.56.0, T259).

- `actual` và `draft` đều là doanh thu **trước ưu đãi** gói và khuyến mãi, để so hai bộ giá công bằng; tiền
  ưu đãi đã trừ nằm ở `discounts_vnd`.
- `actual` là số tính lúc quyết toán, **trước** khi kẹp theo số dư (phần bị kẹp ở
  `credit_capped_vnd`), chưa trừ khoản Admin trả lại sau đó (`session_correction`).
- `draft` giữ nguyên số phiên, giờ sạc và điện năng; chỉ đổi giá. Lãi gộp = doanh thu trước VAT −
  điện năng × giá EVN ÷ hiệu suất; hai nhánh cùng VAT, cùng giá vốn.
- `energy_wh` và `revenue_vnd` khớp tuyệt đối giữa `totals`, tổng `by_band`, tổng `by_site`. Các số
  suy ra (trước VAT, giá vốn, lãi gộp, số trung bình) làm tròn riêng từng khối, nên cộng các nhóm có
  thể lệch `totals` **vài đồng** — màn hình hiển thị số CSMS trả, không tự cộng lại.
- Số trung bình / kWh là `null` khi `energy_wh` = 0 (hiện "—"). Không có phiên nào → mọi khối bằng 0,
  `by_band` vẫn đủ khung của nháp, `by_site` rỗng.
- `skipped.by_reason` (`missing_timeline`, `segments_inconsistent`, `not_priceable`): phiên không dựng
  lại được, **không** nằm trong các khối trên. `notes` là các giả định, hiển thị nguyên văn.

## T257-C — giá nháp, công bố thành phiên bản (API 0.47.0)

[ADR-0029](../adr/0029-bang-gia-co-phien-ban-va-phi-chiem-cho.md) mục "Giá nháp". Không có migration:
nháp là dòng `tariff_versions` có `status = 'draft'` và **không có dòng `tariff_periods` nào**. Mọi chỗ
tính tiền và hiện giá (quyết toán, giữ tiền, giá tài xế thấy, phiên bản lưu vào phiên, `/tariffs`,
`/tariff-plans`) chỉ đọc `tariff_periods` hoặc đã lọc bỏ nháp, nên nháp không ảnh hưởng gì (BR-P69).
Chỉ Admin; Operator gọi bất kỳ route nào → 403, không đổi gì.

- **Công bố** (`POST /admin/v1/tariff-versions/{id}/publish`) đi cùng đường với
  `POST …/tariff-plans`, trong một transaction: giá chung sớm nhất từ hôm nay, giá trạm sớm nhất từ
  ngày mai (400 `effective_from_in_past`, nháp vẫn là nháp — gửi `effective_from` mới để công bố ngày
  khác); phí chiếm chỗ chép từ phiên bản đang áp cho phạm vi đó **lúc công bố**, không phải lúc lưu
  nháp; bản cùng phạm vi cùng ngày bị thay (`retired`; đã có phiên dùng → 409 `schedule_in_use`, không
  dòng giá nào bị ghi hay xoá); bản đang mở kết thúc ngày trước; bản sắp áp khác ngày được giữ.
- **Số phiên bản:** nháp trả `version_no: null`. Công bố cấp số dương kế tiếp của phạm vi, nên số đã
  công bố luôn liền nhau, theo **thứ tự công bố** (không phải thứ tự tạo nháp). Xoá nháp hay tạo giá
  trực tiếp lúc đang có nháp không làm nhảy số. Trong DB nháp giữ số âm tạm (−1, −2…) cho khỏi trùng
  ràng buộc `UNIQUE (operator_id, site_id, version_no)`; số này không ra API.
- **Bất biến:** `PUT`, `DELETE`, `publish` trên bản `published` hoặc `retired` → 409
  `tariff_version_immutable`, bất kể body (body phải là JSON object; không phải → 400, thiếu
  Content-Type → 415, như mọi route).
- **Đồng thời:** mọi route ghi khoá đơn vị trước rồi mới khoá nháp, như tạo giá trực tiếp. Hai lần
  công bố cùng lúc → một 200, một 409; công bố và sửa cùng lúc → công bố đúng một trong hai bản trọn
  vẹn (hoặc PUT nhận 409).

**Cho người làm màn hình (phần D):**

1. Tạo nháp (`POST /tariff-versions`) → sửa (`PUT`) bao nhiêu lần cũng được.
2. Mô phỏng bằng Pricing Lab (#443) với đúng khung giá của nháp.
3. Công bố (`POST /tariff-versions/{id}/publish`) → dẫn sang lịch sử giá bằng
   `GET /admin/v1/operators/{operator_id}/tariff-plans/{id}` (cùng `id`).

Công bố lấy **nội dung nháp đang lưu trong DB**, không phải nội dung đang hiện trên màn. Người dùng
sửa giá sau lần mô phỏng cuối thì màn hình phải `PUT` rồi mô phỏng lại trước khi cho bấm công bố.
Request công bố luôn gửi body JSON, tối thiểu `{}`. Sau 409 `tariff_version_immutable` thì tải lại
nháp: có người đã công bố hoặc nháp không còn.

## Sắp xếp, phân trang, bộ lọc và trang chi tiết (API 0.46.0)

**Sắp xếp.** `?sort=<cột>&order=asc|desc` (thiếu `order` = `asc`). Mỗi route có danh sách cột riêng trong
OpenAPI. Cột lạ, `order` không kèm `sort`, tham số lặp → 400 `invalid_input`. Ô trống luôn ở cuối; khi bằng
nhau thì theo thứ tự cũ của route, nên lật trang không trùng, không sót. Không có `sort` thì thứ tự như trước.
Không sắp được theo họ tên, email, SĐT, UID của tài xế vì thứ tự sẽ lộ giá trị đã che (T236); riêng danh sách
nhân sự (`role` là tài khoản nhân sự) sắp được theo `full_name`, `email`.

| Danh sách | Route |
|---|---|
| Trụ (Operator, mạng lưới, sổ đăng ký) | `/operator/v1/charge-points`, `/admin/v1/network/charge-points`, `/admin/v1/charge-points` |
| Phiên, sự cố, đặt chỗ, doanh thu | `/{operator\|admin}/v1/sessions`, `/faults`, `/reservations`, `/revenue` |
| Trạm, tài khoản, thẻ RFID, model trụ, mẫu xe | `/admin/v1/sites`, `/users`, `/rfid-cards`, `/charge-point-models`, `/vehicle-models` |
| Giao dịch, nạp tiền, hoàn tiền | `/admin/v1/transactions`, `/billing/top-ups`, `/billing/refunds/all` |

**Phân trang ở server** (trước đây dashboard tự cắt hoặc bị giới hạn 100 / 200 dòng)
- `/charge-points/{id}/lifecycle-events` và `/connections`: `page`, `page_size`, `from`, `to`, `state`;
  trả thêm `total`, `page`, `page_size`.
- `/{operator|admin}/v1/revenue`: có `page` thì CSMS tìm (`q`, `site_q`), sắp xếp, cắt trang và điền ngày
  trống; `totals` vẫn là tổng cả kỳ. Không có `page` thì như cũ. CSV không nhận các tham số này.
- `/billing/exceptions`: `page_size` và số trang riêng của từng mục. `/billing/refunds`: `page`, `page_size`,
  thêm `blocking_total`.
- Danh sách trụ: thêm `online`, đếm trên cả danh sách lọc.

**Bộ lọc mới**
- `/faults`: `from`, `to`, `site_id`. `/operator/v1/sessions`: `q` (mã phiên, mã giao dịch, mã trụ; không tìm
  theo tài xế). `/admin/v1/sessions`: `rfid_card_id`. `/admin/v1/charge-points`: `model_id`.
  `/billing/refunds/all`: `q`. `/charge-point-models`: `q`, `connector_type`, `active=false`, `page`.

**Route chi tiết mới** (Admin): `GET /admin/v1/charge-point-models/{id}`, `GET /admin/v1/rfid-cards/{id}`.
**Trường mới:** `model_id` ở sổ đăng ký trụ, `vehicle_model_id` ở xe của khách hàng.

Không có migration.

## Tính ở server thay cho trình duyệt — `home-summary`, tìm đơn vị vận hành (API 0.47.0)

- **`GET /{operator|admin}/v1/home-summary`** (mới): bốn thẻ doanh thu của trang tổng quan (hôm nay, 7 ngày,
  tháng này, tháng trước) với phần trăm so với kỳ trước, và 30 ngày theo ngày cho hai biểu đồ. Trước đây
  dashboard tải doanh thu theo ngày của tối đa 62 ngày rồi tự cộng. Operator: trạm đang chọn (`X-Site-Id`).
- **`GET /admin/v1/operators?q=`**: tìm theo tên hoặc mã số thuế. Ô lọc "Đơn vị vận hành" và "Trạm sạc" của
  danh sách giao dịch tìm trên server (`/admin/v1/operators`, `/admin/v1/sites?operator_id=`), thay cho hai
  báo cáo doanh thu tải cả kỳ chỉ để lấy tên; ô lọc nay có mọi đơn vị và trạm, không chỉ nơi có doanh thu.

Không có migration. Đơn vị mặc định ở form tài khoản nhân sự chưa đổi trong phần này.

## T253 phần C — phí chiếm chỗ (API 0.48.0)

Migration 0061, [ADR-0029 phần C](../adr/0029-bang-gia-co-phien-ban-va-phi-chiem-cho.md). Không thêm route.

- Sổ cái có loại dòng **`idle_fee`** (phí chiếm chỗ, âm, luôn có `session_id`, tối đa một dòng mỗi phiên;
  phí 0 đồng thì không ghi dòng). Bộ lọc `transaction_type` của `…/billing/ledger`,
  `…/users/{id}/credit-transactions` và lịch sử giao dịch đặt chỗ nhận thêm `idle_fee`.
- Phiên Admin / Operator thêm `idle_fee_vnd`, `idle_minutes` (§3.9). Sửa số tiền phiên (T151) chỉ sửa
  tiền điện; trả lại phí chiếm chỗ sai dùng điều chỉnh credit thủ công (T233).
- Đóng tài khoản (tài xế và Admin) bị chặn bởi `connector_not_released` khi còn phiên đã tất toán mà phí
  chiếm chỗ chưa chốt.

## Tài khoản dashboard — Admin chính, hồ sơ, mật khẩu, email tài khoản (API 0.51.0, ADR-0035, T272)

**Admin chính** (`admins.is_master`, migration 0060): **đúng một, cố định** (index duy nhất
`admins_single_master_key`; không có route cấp / gỡ). Migration đặt Admin đang hoạt động có id nhỏ nhất; DB
demo mới thì `demo/seed.sql` đặt `admin.demo`. Admin chính: tạo Admin và nhân viên Operator, thấy và quản
lý mọi tài khoản, là người **duy nhất đổi vai trò** (`PUT …/role`, kể cả đổi đơn vị / trạm qua route này),
xem nhật ký (`GET /admin/v1/audit-events`). **Admin thường:** tạo và quản lý nhân viên Operator; danh sách
`GET /admin/v1/users` không có Admin khác (chỉ chính mình), `GET /admin/v1/users/{id}` của Admin khác → 404;
việc của Admin chính → 403 `master_admin_required`. Việc nhạy cảm (tạo / khoá / mở khoá Admin, đổi vai trò
từ hoặc sang Admin) kèm `current_password` của người làm: thiếu → 403 `reauth_required`, sai → 403
`invalid_current_password`. Admin chính không bị khoá hay đổi vai trò: chỉ họ tác động được lên Admin, và
không ai tự khoá mình (`cannot_lock_self`) hay tự đổi vai trò (`cannot_change_own_role`).

**Tạo tài khoản và kích hoạt.** `POST /admin/v1/users` (nhân viên Operator và Admin): Admin đặt
`initial_password` (bắt buộc, phải đạt luật mật khẩu). Hệ thống gửi email chào mừng: họ tên, vai trò, email
đăng nhập, mật khẩu đó và link trang đăng nhập (`<DASHBOARD_PUBLIC_URL>/operator/login` hoặc `/admin/login`).
Trong hàng đợi mật khẩu chỉ ở dạng mã hoá (AES-256-GCM, khoá dẫn xuất từ `DASHBOARD_JWT_SECRET_BASE64`) và
bị xoá khỏi dòng khi email kết thúc; không bao giờ vào log. Tài khoản `activated: false` ("chờ kích hoạt")
tới lần đăng nhập thành công đầu tiên (`users.activated_at`, nhật ký `account_activated`). Mật khẩu không
hết hạn. Trạm của Operator đã ngừng (`status ≠ active`) → 409 `operator_inactive`, cả khi
tạo lẫn khi chuyển trạm (`PATCH`), vì nhân viên đó không đăng nhập được; dashboard không đưa các trạm này vào
danh sách chọn. `UserAccount` thêm `is_master`, `activated`.

**Đổi mật khẩu bắt buộc ở lần đăng nhập đầu (T272).** Tài khoản do Admin tạo có
`users.password_change_required = true`. `POST /auth/v1/login` trả `user.password_change_required`
(`GET /auth/v1/me`, `GET /operator/v1/me`, `GET /admin/v1/me` cũng có). Khi cờ còn true, RolesGuard trả 403
`password_change_required` cho **mọi** route cần đăng nhập, trừ `GET /auth/v1/me`, `GET
/{operator,admin}/v1/me` và `PUT /auth/v1/me/password`; token mới từ `/auth/v1/refresh` cũng vậy (cờ đọc
từ DB). `PUT /me/password` thành công (mật khẩu mới phải khác mật khẩu Admin đặt) hoặc `POST
/password/reset` thành công đặt cờ về false, một lần duy nhất. Tài khoản có trước (seed, tài khoản cũ):
false. Dashboard: gặp cờ hoặc mã lỗi này thì chỉ mở màn `/{operator,admin}/first-password`.

**Quên mật khẩu → nhờ Admin (T272).** Không có route công khai xin link (`POST /auth/v1/password/forgot`
đã bỏ → 404; trang đăng nhập chỉ ghi "liên hệ quản trị viên"). `POST /admin/v1/users/{id}/password-reset`,
body `{}` (khoá khác → 400 `invalid_input`) → 202 `{status: "accepted"}`: hàng đợi email đặt lại tới email
của chính chủ (mã một lần, 30 phút, tạo lúc gửi), nhật ký `password_reset_requested` với Admin đã bấm.
Nhân viên Operator: Admin bất kỳ. Admin: chỉ Admin chính (403 `master_admin_required`). Chính mình → 409
`cannot_reset_self`; tài xế → 403 `driver_password_self_only`; tài khoản không hoạt động → 409
`account_not_active`; id không có → 404. Không hỏi lại mật khẩu (link chỉ đến hộp thư chính chủ). Mật
khẩu cũ vẫn dùng được tới khi chủ tài khoản đặt mật khẩu mới; link mới huỷ link cũ.

**Của mình** (cả hai vai trò, `/api/auth/v1`): `GET|PATCH /me` (họ tên, SĐT; nhân viên thấy đơn vị,
các trạm, `password_change_required`), `PUT /me/password` (mật khẩu hiện tại + mới; trả cặp token mới),
`POST /password/reset` (công khai, `{token, new_password}`; mọi lỗi của mã là 400 `invalid_token`; mật khẩu
không đạt luật thì mã vẫn dùng được).

**Luật mật khẩu:** 10–128 ký tự; không phổ biến (`password_too_common`); không chứa email / họ tên
(`password_contains_identity`); khác mật khẩu cũ khi đổi (`password_unchanged`). Băm scrypt (ADR-0011).

**Phiên:** token dashboard thêm claim `ver` = `users.token_version`. Đổi hoặc đặt lại mật khẩu tăng số này,
nên mọi access / refresh token cũ → 401 ngay ở request kế tiếp. Token phát trước bản này không có `ver` →
đăng nhập lại một lần sau khi deploy.

**Mã một lần:** 32 byte ngẫu nhiên; DB chỉ lưu SHA-256 (`account_tokens`); link
`<DASHBOARD_PUBLIC_URL>/reset-password#token=…` (mã sau `#`, không vào log máy chủ hay Referer); đặt lại 30
phút; cấp mã mới hoặc đổi mật khẩu huỷ mọi mã cũ.

**Email tài khoản** (`account_emails`, việc nền `account-email-send`, cùng hộp thư với OTP và T271): chào mừng
(kèm mật khẩu ban đầu), đặt lại mật khẩu, báo đổi mật khẩu, khoá / mở khoá, đổi vai trò. Tiêu đề không chứa
mã. Biến mới: `ACCOUNT_EMAIL_ENABLED` (mặc định false), `DASHBOARD_PUBLIC_URL` (https, chỉ localhost được
http), `ACCOUNT_EMAIL_LOG_LINKS` (chỉ demo cục bộ: ghi link vào log khi không gửi được).

**Giới hạn tần suất** (`rate-limit.ts`, chạy trước RolesGuard và trước khi đọc body; 429
`too_many_attempts` + `Retry-After`): link đặt lại do Admin gửi 3 / 15 phút / tài khoản nhận; đặt lại bằng mã
10 / 15 phút / IP; đổi mật khẩu 5 lần sai / 15 phút / người; sửa hồ sơ 20 / phút; hành động tài khoản của Admin 30 / phút / Admin; mật khẩu xác nhận (`current_password`) sai 5
lần / 15 phút / Admin. Đăng nhập giữ bộ đếm riêng (§2.2).

**Nhật ký** (`admin_audit_events`, chỉ thêm): mọi thay đổi trên, kèm người làm, người bị đổi, IP; không có mật
khẩu hay mã.

Migration 0060 (`docs/NHAT-KY-MIGRATION-0060.md`). Không đổi route cũ ngoài các trường thêm vào `UserAccount`
và `CreateStaffUserRequest.initial_password` tối thiểu 10 ký tự (luật mật khẩu); T272 thêm
`DashboardUser.password_change_required`, mã lỗi 403 `password_change_required` và route
`POST /admin/v1/users/{id}/password-reset`, bỏ `POST /auth/v1/password/forgot`.

## T271-B — thông báo theo phiên cho Admin (API 0.52.0)

[ADR-0033 phần B](../adr/0033-thong-bao-push-fcm-va-email.md). Không có migration (bảng `session_notifications`
của 0059).

- **`GET /api/admin/v1/sessions/{id}/notifications`**: mọi dòng thông báo của phiên, cũ trước theo
  `created_at, id`; mỗi kênh × thiết bị một dòng. Các trường: `id`, `kind`, `channel`, `title`, `body`,
  `notice_at`, `episode_at`, `status`, `status_reason`, `attempt_count`, `sent_at`, `created_at`,
  `device_id`, `platform`.
- Không trả email, mã đăng ký Firebase hay `provider_message_id` (BR-P68, ADR-0033 phần A).
- Chỉ Admin (Operator 403). Phiên không có → 404, có query → 400, phương thức khác → 405 kèm `Allow`.
  Không phân trang: mỗi phiên chỉ vài chục dòng.
- Cách đọc `status`: `pending` (chờ gửi, có thể đang hoãn với `notice_deferred` khi mốc dời sang sau),
  `sent`, `failed` (hết lượt thử hoặc lỗi không thử lại), `cancelled` (vd. `connector_released`,
  `charging_resumed`, `idle_window_closed`), `expired` (quá 30 phút sau mốc), `skipped` (không có kênh,
  vd. email tắt).

## T259 — gói thành viên (API 0.55.0, cho Nghĩa, T261)

[ADR-0037](../adr/0037-goi-thanh-vien-tru-vi.md), migration 0063. Chỉ Admin (Operator 403). Gói áp toàn mạng.

Quyền lợi áp vào tiền phiên từ 0.56.0, xem "Ưu đãi áp vào tiền phiên" ở dưới.

| Route | Việc |
|---|---|
| `GET /admin/v1/subscription-plans?status=&plan_code=&page=&page_size=` | mọi phiên bản, mới sửa trước |
| `POST /admin/v1/subscription-plans` | → 201 nháp; mã mới → bản 1, mã đã có → bản nháp kế tiếp |
| `GET /admin/v1/subscription-plans/{id}` | chi tiết |
| `PUT /admin/v1/subscription-plans/{id}` | sửa nháp, gửi đủ mọi trường; không có `plan_code`, `billing_period` |
| `DELETE /admin/v1/subscription-plans/{id}` | → 204, xoá nháp |
| `POST /admin/v1/subscription-plans/{id}/publish` | mở bán; bản cùng mã đang bán tự ngưng |
| `POST /admin/v1/subscription-plans/{id}/retire` | ngưng bán; người đang dùng không bị ảnh hưởng |
| `GET /admin/v1/subscription-stats?from=&to=` | số liệu theo ngày VN, tối đa 366 ngày |

- **Luật dữ liệu:** `plan_code` 3–30 ký tự `A-Z 0-9 -`; `name` 1–80, `description` 1–300 ký tự hoặc `null`
  (bỏ khoảng trắng hai đầu trước khi đếm); `price_vnd` 1.000–5.000.000; `energy_discount_pct` đủ ba khung, số
  nguyên 0–50; `extra_grace_min` 0–120; ít nhất một quyền lợi lớn hơn 0. Sai hoặc trường lạ → 400 `invalid_input`.
- **409:** `subscription_plan_immutable` (sửa, xoá, mở bán bản không còn là nháp), `plan_not_published`,
  `plan_draft_exists`, `plan_period_mismatch` (bản mới khác `billing_period`).
- **Giữ giá:** người đang dùng bản 1 giữ giá và quyền lợi bản 1, kể cả khi gia hạn sau lúc bản 2 mở bán.
- **`active_subscribers`** = mọi gói chưa hết hạn của phiên bản, gồm đã hẹn huỷ.
- **Số liệu:** `now` không theo kỳ. `period.expired` theo lý do; đổi sang năm chỉ tính ở `switches`. `plans[]`
  gồm phiên bản còn người dùng hoặc có doanh thu trong kỳ; `plans[].active` chỉ đếm `active`. Ngày sai, ngược
  hoặc quá dài → 400 `invalid_input`. Doanh thu gói **không** cộng vào báo cáo doanh thu sạc.
- Sổ cái có loại dòng **`subscription_fee`** (âm, không tham chiếu phiên / top-up / đặt chỗ); bộ lọc của
  `GET …/billing/ledger` và `…/users/{id}/credit-transactions` nhận thêm giá trị này. Nhãn "Phí gói thành viên".

### Ưu đãi áp vào tiền phiên (T259 phần K + B, 0.56.0)

[ADR-0038](../adr/0038-uu-dai-ap-luc-quyet-toan.md), migration 0064. Lúc quyết toán: trừ ưu đãi gói, rồi **một**
khuyến mãi lợi nhất (BR-P74), không xuống dưới giá vốn điện.

- **Chi tiết phiên** (Admin và Operator): thêm `discounts` (§3.9b); `null` khi chưa quyết toán. `credit_capped_vnd`
  chỉ còn là phần thiếu credit, không gồm tiền giảm.
- **Danh sách khuyến mãi** (Admin và Operator): mỗi dòng thêm `applied_sessions` (số phiên đã được giảm) và
  `discount_total_vnd` (tổng tiền đã giảm). Chỉ tính phiên có số giảm lớn hơn 0.
- **Pricing Lab:** `totals` và `by_site` thêm `discounts_vnd`. **Giả lập giá:** kết quả nguồn phiên thêm
  `discounts_vnd`.
- Sửa khuyến mãi giữa phiên thì phiên đó quyết toán theo giá trị mới; "Ngừng" vẫn áp cho phiên đã bắt đầu.
- Doanh thu (§4) đọc `session_debit` nên là số **sau ưu đãi**.
