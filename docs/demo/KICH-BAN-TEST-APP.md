# Kịch bản test app tài xế PowerMe trên staging

Dành cho cả nhóm khi test tay app Flutter (bản build trỏ vào staging), trước buổi tổng duyệt 04/12/2026 và Defense 1.1 lúc 09:00 Chủ nhật 06/12/2026.
Mỗi ca ghi **Đạt / Lỗi / Bỏ qua**. Ca nào lỗi thì báo theo mẫu ở cuối file.

> Tài liệu này **không có mật khẩu**. Tài khoản và mật khẩu xin Trí gửi riêng. Không dán mật khẩu vào
> issue, PR hay nhóm chat chung.

## 0. Chuẩn bị

### 0.1 Bản app

- APK do Sơn build, `config/api.local.json` trỏ `https://<domain staging>/api/driver/v1`.
- Bản release chỉ nhận `https`. Nếu app chỉ hiện "Không thể kết nối với dịch vụ PowerMe." thì
  cấu hình API sai, báo Sơn.
- Dẫn đường trong app chỉ có trên **Android**, và chỉ khi bản build có khoá Vietmap.

### 0.2 Tài khoản

Ba tài xế mẫu dùng chung một mật khẩu:

| Tài khoản | Dùng cho | Ví lúc 29/11 |
|---|---|---|
| `app.ds01@powerme.test` | Sạc thường (nhóm D) | ~49.000 ₫, 148 điểm |
| `app.ds02@powerme.test` | Ca **không đủ tiền** (D6). Đừng nạp thêm cho tài khoản này | 30.000 ₫ |
| `app.ds03@powerme.test` | Nạp tiền và điểm (nhóm F), sạc thêm nếu cần | 100.000 ₫, 600 điểm |

- Mỗi tài khoản chỉ sạc được **một phiên một lúc**. Nhiều người test cùng lúc thì **chia tài khoản**
  hoặc tự **đăng ký tài khoản mới** (ca A3). Tài khoản mới có ví 0 ₫ nên chưa sạc được.
- Ví hết tiền thì báo Trí, **đừng** cố nạp qua VNPay (xem F2).

### 0.3 Trụ để sạc thử

Chỉ trụ **đang online** mới sạc được. Các trụ khác vẫn hiện trên bản đồ nhưng đang offline.

| Mã in trên trụ (nhập trong app) | Trạm | Loại |
|---|---|---|
| `PM-DC120-HCM-1101` | PowerMe Metro Làng Đại học | DC 120 kW, súng 1 120 kW, súng 2 60 kW |
| `PM-DEMO-HCM-1105` | PowerMe Metro Làng Đại học | DC, 2 súng |
| `PM-DEMO2-HCM-1106` | PowerMe Nhà Văn hoá Sinh viên | DC, 1 súng |
| `PM-D1-CT-0001` | PowerMe Đại học FPT Cần Thơ | DC 120 kW, 2 súng |

- Mã cổng nhập trong app có dạng `<mã trụ>/<số súng>`, ví dụ `PM-DC120-HCM-1101/1`.
- Xe mặc định phải dùng chuẩn **CCS2**, nếu không app báo "Không tìm thấy cổng phù hợp".

### 0.4 Trụ giả lập (simulator)

Staging không có trụ thật. "Cắm súng vào xe" làm trên trang simulator:

1. Mở `https://<domain staging>/sim/` (tài khoản `sim`, mật khẩu xin Trí).
2. Bấm **Mở trang trụ** của trụ cần dùng. Trang trụ có hình trụ, mã QR từng súng và bảng điều khiển.
3. Ở súng cần dùng, bấm **Cắm súng**. Trụ DC hiện thanh kéo "Pin xe (demo)" để chỉnh % pin xe.
4. Muốn sạc nhanh hơn, chọn **Tốc độ mô phỏng** ×10 hoặc ×20 trên trang trụ.

Hai người **không dùng chung một súng** cùng lúc. Trước khi cắm, báo trong nhóm "mình lấy súng 1 trụ 1101".

## A. Tài khoản

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| A1 | Mở app, nhập email tài xế mẫu và mật khẩu đúng, bấm **ĐĂNG NHẬP** | Vào tab **Khám phá** |
| A2 | Nhập sai mật khẩu | Báo "Email, số điện thoại hoặc mật khẩu chưa đúng.", không vào được |
| A3 | **Chưa có tài khoản? → Đăng ký ngay**, đồng ý quyền riêng tư, điền họ tên, email, mật khẩu ≥ 8 ký tự | Tạo được tài khoản, đăng nhập được. Nếu app ghi "Đăng ký hiện chưa khả dụng." thì bản build chưa bật đăng ký: ghi **Bỏ qua** và báo Sơn |
| A4 | Đăng ký lại với email vừa dùng | Báo "Email này đã được đăng ký…" |
| A5 | **Tài khoản → Sửa hồ sơ**: đổi họ tên, lưu | Tên mới hiện lại. Email không sửa được |
| A6 | **Tài khoản → Đăng xuất**, đăng nhập lại | Về màn đăng nhập, đăng nhập lại bình thường |

## B. Xe

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| B1 | **Tài khoản → Quản lý xe → Thêm xe**: tìm mẫu xe (vd. VinFast VF 8), nhập biển số, tick **Đặt làm xe mặc định**, **Lưu xe** | Xe hiện trong danh sách, có nhãn mặc định |
| B2 | Thêm xe với biển số đã có | Báo "Biển số này đã được đăng ký." |
| B3 | Đổi xe mặc định sang một xe chỉ có cổng AC (Type 2), quay lại **Khám phá** | Danh sách trạm đổi theo: chỉ còn cổng hợp với xe |
| B4 | Đặt lại xe CCS2 làm mặc định trước khi sang nhóm D | — |

## C. Tìm trạm

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| C1 | Tab **Khám phá**: xem bản đồ, bấm **Xem danh sách**, gõ "Metro" ở ô tìm kiếm | Có trạm PowerMe Metro Làng Đại học. Số "N trạm phù hợp" đổi theo ô tìm kiếm |
| C2 | Lọc **Có thể sạc** rồi **Mất kết nối** | Trạm có trụ online nằm ở bộ lọc đầu, trạm có trụ offline nằm ở bộ lọc sau |
| C3 | Mở **Chi tiết trạm** Metro Làng Đại học | Có danh sách cổng (mã trụ, số cổng, loại, công suất, trạng thái) và thẻ **Biểu giá sạc**: giá hiện tại, các khung giờ Thấp điểm / Bình thường / Cao điểm, giờ Việt Nam |
| C4 | Trong chi tiết trạm bấm **Xem đường đi** (cần chọn điểm đi) | Hiện quãng đường và thời gian ước tính |
| C5 | **Khám phá → Gợi ý trạm**: chọn điểm đi (**Dùng vị trí của tôi** hoặc **Chọn địa chỉ**), nhập **Pin hiện tại** 30, bấm **Xem gợi ý** | Có danh sách trạm với thời gian chờ, thời gian sạc ước tính và chi phí tối đa ước tính |
| C6 | Như C5 nhưng nhập pin 85 | Hiện “Gần theo đường đi”, tối đa 3 trạm theo đường bộ khi đủ dữ liệu; không ước tính sạc lên 80%. |
| C7 | (Android) Chi tiết trạm → **Dẫn đường trong ứng dụng** → đồng ý chia sẻ GPS → **Bắt đầu dẫn đường** | Bản đồ dẫn đường chạy, có giọng nói, bấm **Kết thúc** thoát được. Nếu không thấy nút thì bản build thiếu khoá Vietmap: ghi **Bỏ qua** |
| C8 | Giữ điểm đi và quyền chia sẻ như C5, để trống Pin hiện tại, bấm **Xem gợi ý** | Hiện “Gần theo đường đi”. Khi có đủ kết quả định tuyến, đối chiếu tối đa 3 trạm theo quãng đường bộ. Nếu định tuyến lỗi, app báo chưa xác nhận thứ tự. |

## D. Sạc

Mọi ca nhóm D dùng `app.ds01` (hoặc `app.ds03`) và một súng đang trống trong bảng 0.3.

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| D1 | Tab **Sạc** → **Nhập mã thủ công** → gõ `PM-DC120-HCM-1101/1` → **Kiểm tra cổng sạc** | Màn **Xác nhận đầu sạc**: cổng "Trống", chuẩn sạc của xe, biểu giá |
| D2 | Gõ mã sai, ví dụ `PM-DC120-HCM-1101/9` | Báo mã chưa đúng hoặc không tìm thấy cổng, không đi tiếp |
| D3 | **Quét QR**: dùng camera quét mã QR của súng trên trang trụ `/sim/` (màn hình máy tính) | Mở đúng cổng đó như D1 |
| D4 | **Sạc theo kWh.** Trên `/sim/` bấm **Cắm súng** ở súng đó. Trong app chọn **Theo kWh**, nhập 1, **Bắt đầu sạc** | Ba bước Gửi yêu cầu → Trụ phản hồi → Phiên bắt đầu. Màn đang sạc: kWh và tạm tính tăng dần. Đạt 1 kWh thì phiên tự dừng |
| D5 | Sau D4 (hoặc D6, D7): chờ phiên chốt, rồi trên `/sim/` bấm **Rút súng** | App hiện **Bảng kê phiên sạc**: "Đã quyết toán", điện năng, tín dụng đã trừ, điểm nhận được. Số dư ví giảm đúng số tiền trừ |
| D6 | **Sạc đầy, dừng tay.** Cắm súng, chọn **Sạc đầy**, bắt đầu. Sau khoảng 1 phút bấm **Dừng sạc → Xác nhận dừng sạc** | Bốn bước dừng chạy hết, phiên về "Đã dừng" rồi "Đã đối soát", có bảng kê |
| D7 | **Theo thời gian** 2 phút, và **Theo số tiền** 10.000 ₫ (hai lần sạc riêng) | Phiên tự dừng khi đủ thời gian / đủ tiền (có thể lệch nhẹ do nhịp gửi số đo) |
| D8 | **Chưa cắm súng.** Bấm bắt đầu sạc khi chưa bấm Cắm súng trên `/sim/` | App báo đang chờ trụ, nhắc cắm súng. Cắm trong khoảng thời gian chờ thì phiên bắt đầu, quá hạn thì phiên không thành công và **không bị trừ tiền** |
| D9 | **Không đủ tiền.** Đăng nhập `app.ds02` (30.000 ₫), chọn **Sạc đầy** | Báo tín dụng dưới mức tối thiểu hoặc không đủ, gợi ý **Nạp tín dụng**. Không có phiên nào được tạo, số dư vẫn 30.000 ₫ |
| D10 | **Cổng bận.** Người A đang sạc ở một súng. Người B nhập đúng mã súng đó | Người B thấy cổng đang bận, không bắt đầu được |
| D11 | **Mất kết nối giữa phiên.** Đang sạc thì trên trang trụ `/sim/` nhập 60 ở ô **Rớt mạng (s)** rồi bấm **Rớt mạng** | App hiện "Mất kết nối" hoặc "Số liệu sạc có thể chưa được cập nhật." Khi trụ nối lại, phiên chạy tiếp và cuối cùng vẫn có bảng kê |
| D12 | Trong lúc sạc mở tab **Tín dụng** | "Đang giữ cho phiên" > 0. Sau khi quyết toán, số giữ về 0 |
| D13 | Mở phiên đang sạc và chi tiết cổng đang dùng; kiểm tra khi có và thiếu dữ liệu ước tính | Khi có dữ liệu, hiện khoảng phút kèm nguồn; ở phiên có mục tiêu pin có thể hiện “Đến mốc pin 80%”. Khi thiếu dữ liệu, hiện “Chưa rõ thời gian còn lại”. |

> Màn đang sạc trên app **hiện chưa có % pin và kW** (đang làm ở QA-21). Ca nào thấy thiếu hai số này
> thì đừng báo lỗi. Nhìn % pin trên trang trụ `/sim/`.

## E. Lịch sử

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| E1 | Tab **Lịch sử** | Các phiên vừa sạc có nguồn "Ứng dụng / QR", giờ bắt đầu/kết thúc, cổng, điện năng, số tiền |
| E2 | Bấm **Xem bảng kê** một phiên đã quyết toán | Khớp số trên màn bảng kê lúc vừa sạc xong |
| E3 | Bấm **Theo dõi phiên** một phiên đang chạy | Mở lại đúng màn đang sạc |

## F. Tín dụng và điểm

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| F1 | Tab **Tín dụng** | Có số dư khả dụng, số dư, đang giữ, danh sách giao dịch. Mỗi phiên đã sạc có một dòng "Thanh toán phiên sạc" |
| F2 | **Nạp tín dụng**: nhập 50.000, chọn dùng 500 điểm, xem tóm tắt, bấm **Thanh toán qua VNPay** | Tóm tắt đúng (tổng thanh toán giảm theo điểm, tín dụng nhận đủ 50.000). Trang VNPay sandbox mở ra. **Chỉ test tới đây**: staging không gọi ra được VNPay nên số dư có thể không cập nhật. Bấm **Huỷ** trên trang VNPay, đừng đóng tab |
| F3 | Nhập số tiền 10.000 hoặc 3.000.000 | App chặn: chỉ nhận từ 50.000 đến 2.000.000 ₫ |
| F4 | **Tài khoản → Điểm thưởng** | Điểm khả dụng, lịch sử điểm. Mỗi phiên đã quyết toán có một dòng "Tích điểm" (1 điểm / 1.000 ₫) |

## G. Báo lỗi cổng sạc

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| G1 | Chi tiết trạm → **Báo lỗi cổng sạc** → chọn cổng, nhập mô tả ≥ 5 ký tự → **Gửi báo lỗi** | "Đã nhận báo lỗi" kèm mã báo lỗi và thời gian |
| G2 | Gửi lại ngay cho cùng cổng trong vòng 60 giây | Báo đã gửi, không tạo báo lỗi trùng |
| G3 | Nhập mô tả 3 ký tự | Không gửi được |

## H. Linh tinh

| Mã | Các bước | Kết quả mong đợi |
|---|---|---|
| H1 | **Tài khoản** → đổi ngôn ngữ sang English rồi về Tiếng Việt | Chữ trên các màn đổi theo |
| H2 | Tắt mạng điện thoại khi đang ở màn đang sạc, bật lại | App báo chưa cập nhật được, có nút **Thử cập nhật**, bật mạng thì số liệu về lại |
| H3 | Xoay ngang, chữ to (cỡ chữ hệ thống lớn) ở vài màn chính | Không tràn chữ, không che nút |

## Báo lỗi

Mỗi lỗi một tin (hoặc một issue GitHub, nhãn `bug`, **không** ghi mật khẩu):

```
[Mã ca] D6 — Dừng sạc xong không hiện bảng kê
Máy / bản app: Samsung A54, Android 14, APK ngày 30/11
Tài khoản: app.ds01
Trụ / súng: PM-DC120-HCM-1101/1
Giờ xảy ra (giờ VN): 30/11 14:32
Mã phiên sạc (nếu có): …
Các bước: 1… 2… 3…
Thấy gì: …   Mong đợi: …
Ảnh / video: (đính kèm)
```

Mã phiên sạc và giờ xảy ra giúp tra nhật ký OCPP trên CSMS nhanh nhất. Đừng bỏ qua hai dòng này.
