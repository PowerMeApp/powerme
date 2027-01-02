# T248 — Dữ liệu mô phỏng 90 ngày

Bộ dữ liệu phục vụ demo Doanh thu, phiên sạc và Analytics theo [đặc tả T247](https://docs.google.com/document/d/13-9DwFuU8hH3sQWRU3IwRTv2wawzw87UVPzDRu672UY/edit). Ví dụ, Admin xem HCM-APP-BT-01 có lưu lượng cao và nên đầu tư, còn HCM-APP-TB-01 có lưu lượng tương tự nhưng nhiều lỗi và cần nâng cấp. Số liệu là giả định của nhóm.

## Chạy trên PostgreSQL local

1. Tạo một database rỗng tên `powerme_t248_local` trên PostgreSQL loopback. Dùng Postgres 16 của dự án hoặc Postgres nhúng trong `apps/csms/demo/db-embedded.mjs`.
2. Đặt `T248_DATABASE_URL` trỏ đúng DB vừa tạo. Dùng biến môi trường của phiên làm việc hoặc kho bí mật local cho thông tin kết nối.
3. Từ gốc repo, chạy lệnh dưới đây. `--prepare` áp migrations và nạp `seed.sql` cùng `seed-app.sql` trước khi nạp dữ liệu 90 ngày.

```bash
node apps/csms/demo/seed-history-90d.mjs --prepare --anchor 2026-12-29 --seed 247
node --test apps/csms/demo/history-90d.test.mjs
```

Ngày neo là ngày Việt Nam. Lệnh mẫu sinh phiên từ 30/09 đến hết 28/12/2026. Chạy lại cùng ngày neo và seed sẽ trả bản tổng kết đã lưu với `reused: true`. Khi cần xác minh khả năng tái lập từ đầu hoặc đổi tham số, tạo một DB khác cùng tiền tố `powerme_t248_`. Không có thao tác xoá schema trong bộ sinh. Bộ test PostgreSQL chạy khi có `T248_DATABASE_URL`, dùng bộ mẫu với ngày neo trên.

Để mở dashboard hoặc nối simulator trên DB local, build CSMS trước (`npm run build -w @powerme/csms`):

- `T248_STAFF_PASSWORD` cấp mật khẩu local cho Admin nền chưa có mật khẩu và 5 tài khoản `operator1.t248@powerme.test` đến `operator5.t248@powerme.test`. Operator 2 phụ trách 6 trạm Hà Nội và 3 trạm Hải Phòng. Operator 5 thử HTTP `403 site_not_assigned`.
- `T248_DRIVER_PASSWORD` cấp mật khẩu cho `app.ds04@powerme.test`. Tài khoản này có VF 8 Plus, thẻ `DEMO-CARD-0003` và 60.000 đồng từ một dòng nạp ví. Tạo DB riêng mới để dựng lại số dư sau khi diễn tập.
- `T248_CHARGE_POINT_PASSWORD` là mật khẩu demo để cấu hình OCPP simulator local. Nó được băm khi tạo trụ. Trụ Metro giữ serial `PMAPP-TD-04A` và ưu tiên credential nền nếu có. Các trụ lịch sử để offline và không có `last_message_at` khi seed xong. Chỉ nối các trụ cần demo.
- Bỏ trống các biến mật khẩu khi chỉ chạy kiểm thử dữ liệu. Chọn cổng CSMS/dashboard local riêng và dùng duy nhất một CSMS trên DB này.

## Phạm vi của bộ mẫu

- 28 trạm và 34 trụ, 68 súng. Công ty PowerMe Demo có bốn tài khoản Operator được gán trạm và một tài khoản chưa được gán. Bốn trạm nền phục vụ các kịch bản trực tiếp nằm ngoài bảng xếp hạng. Các vị trí trạm và tên tài xế sinh cho demo.
- Các phiên dựa trên đường cong T251, giới hạn công suất và dòng của trụ, loại súng và số phiên đồng thời. Phiên AC và DC có nhịp lấy mẫu riêng. Có 30 phiên DC mẫu đo mỗi 30 giây và có mẫu tại ranh giới biểu giá. Có sự cố, lưu vết kết nối, phiên phát lại, phiên cần xem lại và trạm tạm ngừng hai ngày.
- Hai phiên bản biểu giá chung của công ty, theo giờ và theo thứ. Tiền được phân bổ theo năng lượng ở từng khung rồi làm tròn một lần. Phiên có thu tiền có bảng kê và sổ cái. Schema khuyến mãi hiện chỉ có phạm vi công ty. Bộ sinh chỉ gắn đợt giảm giá Hà Nội vào các phiên lịch sử đã tính sẵn của 6 trạm HN; luồng quyết toán hiện tại chưa tự áp khuyến mãi. Có snapshot phiên bản giá. Phí chiếm chỗ và gói thành viên thuộc đợt B.
- Booking có các trạng thái cuối và lịch sử từ lúc đặt, gồm hủy muộn và phí không đến. Có đúng 5 ví thiếu hụt từ ca RFID. Ba hóa đơn lỗi lịch sử được để lịch thử lại xa, và các khoản chờ hoàn là luồng thủ công. Bộ dữ liệu không gửi thanh toán hay hóa đơn thật.

## Chuẩn bị bản nạp staging về sau

Tạo DB ứng viên riêng, chạy bộ sinh rồi nghiệm thu trên DB ứng viên trước. Khi đội đã chốt dùng bộ này cho T265, sao lưu DB staging và xác nhận cách giữ các tài khoản hội đồng, phiên #51 và các trụ QA theo T262 trước khi thay dữ liệu. Không dùng `infra/staging/seed.sh --reset` cho lượt kiểm thử T248 vì lệnh đó dựng lại toàn bộ DB hiện có. PR này chỉ chuẩn bị dữ liệu và kiểm thử local.

## Kết quả kiểm thử local

Ngày neo 29/12/2026, seed 247. Hai lần gọi cùng tham số cho cùng mã kiểm tra và lần sau không thêm dòng.

| Chỉ số | Số lượng |
| --- | ---: |
| Phiên sạc / lần bắt đầu thất bại | 20.924 / 485 |
| Phiên chờ duyệt / phát lại đã đối soát | 10 / 309 |
| Điện năng | 491.622,688 kWh |
| Doanh thu từ sạc / dòng đo | 2.090.805.790 ₫ / 1.025.979 |
| Phân đoạn giá / đặt chỗ | 22.466 / 700 |
| Nạp tiền / hoàn tiền / hóa đơn | 9.814 / 27 / 9.259 |
| Dòng sổ cái tín dụng / điểm | 29.875 / 21.348 |

Bộ sinh nạp và kiểm tra các ràng buộc trong 94–115 giây qua hai lần nạp PostgreSQL nhúng độc lập, cùng mã kiểm tra. API báo cáo theo ngày trả 90 dòng trong 0,82 giây trên máy thử, tổng thu khớp sổ cái. Màn Admin → Doanh thu & giao dịch hiển thị đúng tổng cho kỳ 30/09–28/12/2026. Xếp hạng mô phỏng theo ngưỡng T247 cho đúng 10 trạm tham chiếu. Loại lỗi và số liệu là dữ liệu demo.
