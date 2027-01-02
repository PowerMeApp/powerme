# T270 · Admin gán trạm trực tiếp cho Operator

## Quy tắc

Mỗi tài khoản Operator có thể phụ trách nhiều trạm. Mỗi trạm có tối đa một tài khoản phụ trách, hoặc
để trống để Admin quản lý. `sites.operator_id` vẫn là mã đơn vị vận hành của trạm. Dùng
`sites.operator_user_id` nullable, có FK và index, để lưu tài khoản được giao quyền. Chỉ gán tài
khoản Operator đang hoạt động. PowerMe phục vụ một công ty khách hàng (BR-P11, BR-P16; quyết định
29/11 và 01/12/2026), nên mọi trạm và mọi tài khoản cùng trỏ tới dòng duy nhất của bảng
`operators`. "Cùng đơn vị" không phải quy tắc gán riêng: CSMS chỉ giữ ràng buộc toàn vẹn
`sites.operator_id = operator_staff.operator_id` (dữ liệu lệch thì 404 `operator_staff_not_found`)
vì các truy vấn của Operator vẫn lọc theo `operator_id`. Ví dụ, Admin gán Demo1 và Demo2 cho cùng một Operator.
Tài khoản này chuyển giữa hai trạm trong dashboard, còn truy cập trạm Demo3 trả 404.

## Hợp đồng cho T246

| API Admin | Kết quả |
| --- | --- |
| `GET /api/admin/v1/site-assignments` | Danh sách Operator, các trạm đã gán và các trạm còn trống. |
| `PUT /api/admin/v1/sites/{id}/operator` | Nhận `{operator_user_id: "42"}` để gán hoặc `{operator_user_id: null}` để bỏ gán. Trả `{site_id, operator_user_id}`. |
| `GET /api/admin/v1/sites/{id}/assignment-events` | Lịch sử theo trạm, gồm Operator, Admin thực hiện, hành động và thời điểm. |

Gán trạm đang thuộc tài khoản khác trả `409 site_has_operator`. Admin cần bỏ gán trước khi giao
trạm cho người khác. Khóa hàng trạm trong transaction. Cập nhật quyền và ghi lịch sử chỉ thêm trong
cùng transaction. Gửi lại cùng giá trị không phát sinh thêm sự kiện.

`rolesGuard` đọc quyền từ DB ở mỗi request. Giữ `X-Site-Id` và dùng trạm hợp lệ mặc định khi người
dùng chưa chọn. `GET /api/operator/v1/me` trả `site_id` đang chọn. Danh sách trạm trả tất cả trạm
được gán trực tiếp và bỏ trường khu vực. Operator chưa có trạm nhận `403 site_not_assigned`. Khi đã có trạm và chọn trạm ngoài quyền,
trả 404. Telemetry WebSocket kiểm lại danh sách trạm được gán trong mỗi lượt đọc.

**Bổ sung 31/12/2026 (T246, ADR-0036):** bỏ "trạm đang chọn". Request Operator bao phủ mọi trạm được
gán; `site_id` (query) thu hẹp về một trạm, trạm ngoài quyền vẫn 404. `X-Site-Id` vẫn được nhận như
cùng bộ lọc; dashboard bỏ ô chọn trạm.

## Chuyển dữ liệu và triển khai

1. Sau khi #436 merge, kiểm migration biểu giá không tham chiếu `regions` và xác nhận số migration
   còn trống trên `main`. Giữ nguyên migration 0055 đã chạy. Tăng phiên bản Operator/Admin API từ
   bản thực tế trên `main` lúc mở PR.
2. Sao lưu trước deploy. Chạy [SQL đối chiếu](t270-preflight.sql) trước migration. Nếu một trạm có
   đúng một Operator đang có quyền thì giữ người đó. Nếu có nhiều người, chỉ chọn khi có đúng một
   người được gán đúng trạm theo `operator_staff.site_id` cũ. Các trường hợp còn lại để trống và
   xuất danh sách để Admin rà. Giữ bản sao lịch sử khu vực trong backup trước khi bỏ bảng cũ.
3. Cập nhật luồng tạo/sửa nhân sự và seed để gán theo trạm. Rà `admin-sites` (lọc trạm có người),
   `operator-sites`, `roles-guard`, onboarding, telemetry, dashboard chọn trạm, Shared API và
   hai bản hợp đồng. Bỏ route `/regions` và `/sites/{id}/region`, cập nhật ADR-0028 và ERD.
4. Trong migration dọn dẹp sau 0057, gỡ trigger/hàm `ensure_site_region` và
   `sync_legacy_staff_region`, rồi gỡ FK/cột và bảng khu vực sau khi xác nhận không còn phụ thuộc.

Đối chiếu staging trước #436: 17 trạm, 14 trạm có đúng một tài khoản đủ điều kiện, 3 trạm chưa có
ứng viên, không có trạm mơ hồ. Không thấy FK từ bảng ngoài phạm vi T245. Cần chạy lại sau #436, ngay
trước khi chuyển dữ liệu.

## Xác nhận

- TC-F17-03/04 xác nhận Operator thấy đủ 5 trạm hoặc đúng 1 trạm.
- TC-F17-05/06 kiểm tra 403 khi chưa được gán và 404 với trạm ngoài phạm vi.
- TC-F17-07 kiểm tra gán trùng trả 409, kể cả hai Admin gán đồng thời. Lịch sử chỉ chứa lần thay đổi
  hợp lệ và API bỏ gán có hiệu lực với token cũ ở request tiếp theo.
- Chạy trên bản sao dữ liệu có 0055/0056: quyền không mơ hồ được giữ, trạm mơ hồ được liệt kê, quyền
  truy vấn telemetry và onboarding theo trạm khớp với dashboard.
