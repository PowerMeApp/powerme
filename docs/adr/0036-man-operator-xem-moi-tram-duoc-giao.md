# ADR-0036 — Màn Operator xem mọi trạm được giao, bỏ ô chọn trạm

| | |
|---|---|
| Trạng thái | Đề xuất |
| Ngày | 31/12/2026 |
| Người quyết định | WP4 |
| Liên quan | Task T246, T270, ADR-0034 (gán trạm trực tiếp), BR-P58, BR-P63 |

## Bối cảnh

Từ T270 (ADR-0034) một tài khoản nhân viên vận hành phụ trách được nhiều trạm. T246 làm màn Operator
theo kiểu "trạm đang chọn": ô chọn trạm ở thanh trên gửi `X-Site-Id`, CSMS lọc mọi dữ liệu theo đúng
một trạm (thiếu header thì lấy trạm ưu tiên hoặc trạm đầu tiên). Muốn so hai trạm, hay xem việc cần
xử lý của cả ca, người dùng phải đổi trạm qua lại; đổi trạm còn xoá mọi dữ liệu đã tải. Nghĩa
(31/12/2026) yêu cầu bỏ ô chọn trạm: bảng hiện dữ liệu của mọi trạm, trang nào cần thì có ô tìm trạm.

## Quyết định

- Một request Operator bao phủ **mọi trạm đang được giao** cho tài khoản. `site_id` (query) thu hẹp
  về một trạm; trạm không được giao → 404 `not_found`; chưa được giao trạm nào → 403
  `site_not_assigned` (BR-P63, như cũ). RolesGuard đọc danh sách trạm từ DB ở mỗi request, nên bỏ
  gán có hiệu lực ngay (ADR-0034 không đổi).
- Code CSMS dùng `scopeSites(principal)` (trạm `site_id`, nếu có, hoặc mọi trạm được giao) và lọc
  `st.id = ANY(...)`. Route một đối tượng (trụ, phiên, sự cố, đặt chỗ, lệnh) kiểm "thuộc một trạm
  được giao" thay cho "đúng trạm đang chọn".
- `X-Site-Id` vẫn được nhận như cùng bộ lọc `site_id` để client cũ không hỏng; dashboard không gửi nữa.
- Ghi giá riêng của trạm cần nêu trạm (`site_id`); tài khoản chỉ có một trạm thì được bỏ trống. Nhiều
  trạm mà không nêu → 400 `site_id_required`.
- Dashboard: bỏ ô chọn trạm. Trụ sạc, Phiên sạc, Sự cố, Đặt chỗ, Doanh thu và Tổng quan có ô "Trạm"
  (gõ để lọc theo mã, tên, địa chỉ) khi tài khoản có từ hai trạm; Biểu giá chọn trạm ngay trên trang.

## Hệ quả

**Được:**

- Thấy việc của mọi trạm trên một bảng; không phải đổi trạm, không mất dữ liệu đã tải.
- Một quy tắc phạm vi cho mọi route (`scopeSites`), thay cho hai khái niệm "trạm đang chọn" và
  "trạm được giao".

**Mất:**

- `GET /operator/v1/me` không còn "trạm đang chọn": `site_id` / `current_site_id` chỉ là trạm mặc
  định (trạm ưu tiên còn được gán, hoặc trạm đầu), không giới hạn dữ liệu.
- Truy vấn lọc theo danh sách trạm thay cho một trạm; số trạm của một tài khoản nhỏ nên không đáng kể.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Giữ ô chọn trạm (T246 ban đầu) | Người dùng yêu cầu bỏ; phải đổi trạm qua lại |
| Chỉ ẩn ô chọn trên dashboard | Tài khoản nhiều trạm chỉ thấy trạm mặc định, các trạm khác không vào được |
