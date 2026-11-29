# Kịch bản demo: lắp trụ ở khu vực chưa có trụ (QA-15)

Câu chuyện kể trước hội đồng: nhà vận hành đã thuê xong mặt bằng ở Đại học FPT nhưng chưa có trụ.
Hôm nay họ lắp trụ đầu tiên. Ngay khi trụ nối vào hệ thống, tài xế mở app là thấy trạm mới trên bản
đồ, có giá và có súng sẵn sàng. Không cần ai nhập tay dữ liệu trụ vào app.

Use case: UC-ADM-03 (admin khai thiết bị), UC-OPS-01 (operator onboard), STM-3 #1–#3
(`registered → awaiting_connection → in_service`), FR-21 (tài xế thấy trạng thái trạm).

## Chuẩn bị (đã có trên staging từ 29/11/2026)

- **Ba trạm trống** của operator mẫu (`demo/seed-app.sql`, QA-15). Chưa có chức năng gỡ trụ, nên mỗi lần
  diễn tập trên staging dùng hết một trạm:

  | Mã trạm | Tên | Dành cho |
  |---|---|---|
  | `HCM-ONB-FPT-01` | PowerMe Dai hoc FPT TP.HCM | **buổi hội đồng 09/12** — không ai đụng trước ngày đó |
  | `DN-ONB-FPT-01` | PowerMe Dai hoc FPT Da Nang | tổng duyệt 04/12 |
  | `CT-ONB-FPT-01` | PowerMe Dai hoc FPT Can Tho | **đã dùng** 29/11 (trụ `QA15-CT-0001`, mã `PM-D1-CT-0001`) |

- `.env` của VM có `SIMULATOR_HMI_URL=http://simulator:8100`. Có biến này thì onboard xong CSMS tự báo
  simulator, trụ hiện "Chờ kích hoạt" (QA-16). CSMS không gửi mật khẩu.
- Staging chạy bản có QA-16 (#286, từ `review-35`). Bản cũ hơn chỉ có nút "Nối bằng simulator" (QA-13).
- Một **serial mới, chưa khai bao giờ** (khai rồi là hết dùng được). Ví dụ `RH24D1-FPT-0901`.
- App đăng nhập bằng `app.ds01@powerme.test`. Xe mặc định VF 8 Plus dùng đầu **CCS2**, nên súng
  khai ở bước 3 phải là `ccs2`. Nếu khai `type2` thì trạm **không hiện** với xe này, nhìn như lỗi.

Kiểm trạm còn trống (trên VM, `~/powerme/infra/staging`):

```sh
docker compose exec -T postgres sh -c 'psql -U $POSTGRES_USER -d $POSTGRES_DB -c "SELECT s.site_code,
  (SELECT count(*) FROM charge_points cp WHERE cp.site_id=s.id) AS so_tru
  FROM sites s WHERE s.site_code LIKE '"'"'%-ONB-FPT-01'"'"' ORDER BY 1"'
```

## Các bước trình diễn

| # | Ai, ở đâu | Làm gì | Thấy gì |
|---|---|---|---|
| 1 | Tài xế, app → bản đồ | Kéo tới ĐH FPT, hoặc đứng tại trường để GPS định vị | Quanh trường chưa có trạm |
| 2 | Admin, dashboard màn 29 (`/admin/login`) | "Đăng ký trụ": serial mới, model `D1-120`, 120 kW | Trụ ở trạng thái `registered` |
| 3 | Operator, dashboard màn 19 (`/operator/login`) | Onboard serial vào trạm "PowerMe Dai hoc FPT TP.HCM". Súng 1: `ccs2` 120 kW; súng 2: `ccs2` 60 kW | Hộp thoại hiện mã trụ `PM-D1-HCM-…`, địa chỉ OCPP, tên đăng nhập, mật khẩu (**chỉ một lần**) |
| 4 | Simulator HMI, trang tổng `/` | Mở trang tổng (không bấm gì ở dashboard) | Trụ mới đã có tên trạm FPT, nhãn **"Chờ kích hoạt"**, súng "Chưa nối". Dashboard vẫn ghi "Chờ kết nối" |
| 5 | Kỹ thuật viên lắp trụ, trang trụ `/tru/<serial>` | Nhập **mật khẩu** từ hộp thoại bước 3, bấm **Kích hoạt** (có thể cố ý nhập sai một lần để cho thấy trụ bị từ chối và chờ nhập lại) | Trụ nối CSMS, chip mạng thành Online; trụ 3D có tem QR mã mới. Dashboard đổi sang hoạt động |
| 6 | Tài xế, app | **Tải lại bản đồ** (tìm lại / mở lại màn). App không tự làm mới | Trạm FPT hiện ra, 2 súng Available, có giá theo khung giờ hiện tại |
| 7 | (tuỳ chọn) | Quét QR trên trụ 3D, hoặc nhập mã `PM-D1-HCM-…/1` → bắt đầu sạc như DS-01 | Phiên sạc trên trụ vừa lắp |

Ở bước 7, phải bấm sạc trên app **trước**, rồi mới "Cắm súng" trên HMI. Súng đã cắm sẵn (`Preparing`)
thì app bị từ chối `connector_unavailable` (khoảng hở đã biết, BR-P38).

## Kết quả diễn tập 29/11/2026 (staging `review-34`, trạm Cần Thơ, gọi đúng các API mà màn 29/19 và app gọi)

```
1. bản đồ tài xế quanh CT-ONB-FPT-01 TRƯỚC khi onboard: 0 trạm
2. admin khai serial (màn 29): 201 registered
3. operator onboard (màn 19): PM-D1-CT-0001 awaiting_connection simulator_available = true
4. "Nối bằng simulator": 200 {"identity":"QA15-CT-0001","spec":"dc120:120/60"}
5. bản đồ tài xế SAU khi nối (+4 s): PowerMe Dai hoc FPT Can Tho, súng 1 available 120 kW,
   súng 2 available 60 kW, giá peak 5.500 đ/kWh
```

Trang tổng simulator liệt kê `QA15-CT-0001 | PowerMe Dai hoc FPT Can Tho · DC 120 kW`. Lần diễn tập này
dùng nút QA-13 cũ, vì staging lúc đó chưa có QA-16. Luồng "Chờ kích hoạt" đã chạy đầu-cuối ở local
29/11 (xem PR #286): onboard → chờ → sai mật khẩu 401 quay lại chờ → đúng mật khẩu → `in_service` →
bản đồ tài xế thấy 2 súng Available.

## Nếu hỏng

| Triệu chứng | Nguyên nhân hay gặp | Xử lý |
|---|---|---|
| Trang tổng không có trụ mới sau onboard | thiếu `SIMULATOR_HMI_URL` trong `.env` VM, hoặc simulator không trả lời trong 3 s (onboard vẫn thành công) | Bấm "Nối bằng simulator" ở màn 19, hoặc chép tay 3 ô sang trang tổng `/#them` (QA-12) |
| Kích hoạt báo "CSMS từ chối mật khẩu" | chép sai / thiếu ký tự | Chép lại đúng ô "Mật khẩu"; trụ vẫn ở "Chờ kích hoạt" nên thử lại được |
| Mất mật khẩu (đã đóng hộp thoại) | mật khẩu chỉ hiện một lần, CSMS chưa có chức năng cấp lại | Dùng serial và trạm dự phòng khác |
| 409 `serial_already_registered` ở màn 29 | serial đã khai | Dùng serial khác |
| Tài xế không thấy trạm | chưa tải lại bản đồ; súng khác đầu của xe; bán kính tìm quá nhỏ | Tải lại; kiểm `ccs2`; kéo bản đồ tới trường |
| Súng hiện "không rõ" thay vì Available | trụ chưa gửi StatusNotification | Chờ vài giây rồi tải lại |
