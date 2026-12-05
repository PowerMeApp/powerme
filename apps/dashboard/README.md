# @powerme/dashboard — Operator Dashboard + Admin Console (WP4)

| | |
|---|---|
| Chủ sở hữu | WP4 — Trần Trọng Nghĩa |
| Stack | React 19 + Vite + TypeScript, Redux Toolkit / RTK Query, React Router, React Hook Form + Zod (form, D43) |
| Thiết kế | Report 4 PKG-2 (presentation → features → core → foundation), SRS Table 5 / 6, Fig 10 / 11 |
| Backend | CSMS operator API (`/api/auth/v1`, `/api/operator/v1`, `/api/admin/v1`) — ADR-0018 |

## Chạy

Dashboard gọi CSMS thật (không có dữ liệu mô phỏng). Ở máy dev, Vite chuyển `/api` sang CSMS (cùng origin như Caddy trên staging).

```bash
# 1. CSMS có khoá đăng nhập dashboard (ADR-0018)
export DASHBOARD_JWT_SECRET_BASE64=$(openssl rand -base64 32)
DASHBOARD_JWT_ISSUER=powerme-local DASHBOARD_JWT_AUDIENCE=powerme-dashboard \
  npm run demo -w @powerme/csms -- --reset --port-offset 200

# 2. Dashboard (CSMS_URL mặc định http://127.0.0.1:3000; demo với --port-offset 200 dùng 3200)
CSMS_URL=http://127.0.0.1:3200 npm run dev -w @powerme/dashboard   # http://127.0.0.1:5173
```

Tài khoản demo `staff.demo@powerme.test` (Operator) và `admin.demo@powerme.test` (Admin) có trong `seed.sql` nhưng chưa có mật khẩu.

```bash
npm test -w @powerme/dashboard        # Vitest + Testing Library (fetch giả, không cần CSMS)
npm run typecheck -w @powerme/dashboard
npm run build -w @powerme/dashboard
```

## Màn hình (SRS Table 5)

| # | Màn hình | Route | Trạng thái |
|---|---|---|---|
| 16 | Login — Operator Dashboard | `/operator/login` | FE-01b |
| 17 | Operator Dashboard (hub) | `/operator` | FE-01b (khung; số liệu ở FE-03 / FE-04) |
| 19 | Charge Point Onboarding (sheet, UC-OPS-01) | nút "Onboard trụ sạc" trên `/operator/charge-points` | FE-02 (+ `GET /api/operator/v1/sites`) |
| 24 | Pricing & Promotions (UC-OPS-06/07) | `/operator/pricing` | FE-06 (`GET /api/operator/v1/tariffs[?site_id=]`, `PUT …/tariffs?site_id=<trạm mình>`; khuyến mãi chỉ xem `GET /api/operator/v1/promotions` — T209; khuyến mãi chỉ lưu, chưa áp dụng khi tính tiền — K6) |
| 24 (Admin) | Giá & khuyến mãi | `/admin/pricing` | T210 (`GET`/`PUT /api/admin/v1/operators/{id}/tariffs[?site_id=]`: biểu giá mặc định công ty + từng trạm; `GET`/`POST …/promotions`, `PATCH …/promotions/{pid}`, `POST …/promotions/{pid}/deactivate`; chưa có lịch sử áp dụng khuyến mãi vì CSMS chưa áp mã — K6) |
| 18, 20–23, 25 | Charge Points, Charge Point Detail, Fault Alerts, Maintenance Tickets, Unattributed Sessions, Station Revenue | `/operator/…` | FE-03 … FE-07, FE-12, FE-13 |
| 26 | Login — Admin Console | `/admin/login` | FE-01b |
| 27 | Admin Dashboard (hub) | `/admin` | FE-01b (khung; số liệu ở FE-14) |
| 29 | Device Registry (UC-ADM-03) | `/admin/charge-points` | FE-15 (API BE-44 `GET`/`POST /api/admin/v1/charge-points`; chỉ xem + đăng ký serial, chưa sửa) |
| 30 | RFID Cards (Card Registry, UC-ADM-04) | `/admin/rfid-cards` | T161 (API T146 + tìm tài xế `GET /api/admin/v1/users`) |
| 31 | Charge Point Network Monitor (UC-ADM-07) | `/admin/network` | FE-18 (`GET /api/admin/v1/network/charge-points`, `GET /api/admin/v1/operators`; chưa có uptime / utilisation, chờ API metrics) |
| 28 | Users & Roles (UC-ADM-01/02) | `/admin/users` | FE-19 (`/api/admin/v1/users` tạo / sửa / đổi vai trò / khoá; ghi chú khoá chỉ vào log) |
| 32–33 | Billing Exceptions + Refund / Retry (sheet) (UC-ADM-08) | `/admin/billing` | FE-09 (API của Khang, PR #212: danh sách 4 mục, thử lại hoá đơn, kiểm tra lại / đã xem, xử lý trả mâu thuẫn; hoàn tiền thủ công chờ T152) |

## Đặt chỗ — T238

- Danh sách và chi tiết: `/operator/reservations`, `/operator/reservations/:number`,
  `/admin/reservations`, `/admin/reservations/:number`, dùng guard theo vai trò hiện có.
- Danh sách và từng tab lịch sử, ghi chú, giao dịch, phiên sạc, súng dùng bộ lọc và phân trang
  máy chủ. Chỉ Admin có bộ lọc ID trạm; tài xế được lọc bằng ID.
- Hai vai trò được sửa ghi chú bằng `PATCH` với `note_version`. Xung đột giữ bản nháp,
  yêu cầu tải phiên bản mới và chọn dùng phiên bản đó trước khi lưu tiếp.
- Chỉ Operator được gửi yêu cầu hủy qua `ConfirmDialog`. Kết quả chưa rõ giữ khóa yêu cầu,
  kiểm tra lại bằng GET, không tự gửi lại hoặc xác nhận hoàn tiền. Thử lại sau từ chối/offline
  giữ nguyên lý do. `fulfilled` là “Đã xác nhận tới trạm”, không phải đã sạc xong.
- Bằng chứng thiết kế, nghiên cứu, lệnh kiểm tra và giới hạn: [T238](T238-booking-dashboard.md).

## Quy tắc chung

- Mỗi màn đăng nhập chỉ nhận đúng vai trò của mình (D31); Operator không bao giờ vào `/admin/*` và ngược lại (Table 6).
- Phiên nằm trong `authSlice` (sessionStorage); tự đăng xuất khi token hết hạn hoặc CSMS trả 401 / 403 phiên không còn hợp lệ.
- Không hiện số giả: màn chưa có dữ liệu thì không có ô số (D36).
- Dùng đúng thuật ngữ GLOSSARY: Charge Point (trụ sạc), Charging Station, Connector (súng), FaultEvent. Một trụ hai súng luôn hiện hai trạng thái Connector độc lập.
- Kiểu dữ liệu API lấy từ `@powerme/shared`.
- Form: React Hook Form + Zod (`components/Field.tsx`); lỗi của từng ô hiện màu đỏ ngay dưới ô đó, lỗi máy chủ về một ô (ví dụ 409 serial) cũng hiện dưới ô đó.
