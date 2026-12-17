# ADR-0032 — Mô hình công suất sạc của simulator theo xe, độ chai pin và dòng súng

| | |
|---|---|
| Trạng thái | Chấp nhận |
| Ngày | 17/12/2026 |
| Người quyết định | WP5 |
| Liên quan | Task T251 (PR A), BR-P79, ADR-0022 |

## Bối cảnh

Hội đồng ngày 06/12 yêu cầu simulator sát thực tế hơn: mỗi mẫu xe và mỗi model trụ có cấu hình riêng, pin chai thì thời gian sạc phải khác.

Trước T251, `simulator/d1-hmi/model.mjs` chỉ có một xe 75 kWh và hàm `taper(soc)` chung (giữ 100 % tới SoC 80 % rồi giảm tuyến tính). Ticker trong `station.mjs` chia đều công suất định mức cho các súng đang sạc và không giới hạn theo dòng của súng. Vì vậy xe 400 V trên trụ 200 A nhận được nhiều hơn mức thực tế, và mọi xe đều sạc giống nhau.

BR-P79: mỗi mẫu xe có dung lượng pin khả dụng, lớp điện áp 400/800 V, kW AC tối đa, kW DC tối đa, loại đầu nối và đường cong SoC → kW. Xe không có mẫu chỉ dùng công suất đầu nối.

T251 chia thành 4 PR. A là mô hình thuần (ADR này). B nối mô hình vào trụ và gửi thêm thông số đo. C thêm bảng `vehicle_charge_curves` ở CSMS. D là cây kịch bản.

## Quyết định

Chúng ta thêm `simulator/d1-hmi/power-model.mjs`, gồm các hàm thuần, và hai file dữ liệu: `vehicle-profiles.json` (5 xe) và `charger-profiles.json` (8 model Ruihua, chép đúng số của `charge_point_models` ở migration 0034). Công suất một súng được tính như sau:

```
P = min( công suất trụ cấp cho súng                 → limitedBy "charger"
         dòng tối đa súng × áp pin(SoC) / 1000 (DC)  → "gun_current"
         trần súng (connectors.max_power_kw)         → "gun_power"
         profile Smart Charging                      → "profile"
         đường cong xe(SoC hiệu dụng) × f_SoH × f_T  → "vehicle"  (≤ maxDcKw; AC thêm ≤ maxAcKw) )
```

Khi hai giới hạn bằng nhau, `limitedBy` lấy giới hạn đứng trước theo thứ tự trên. PR B dùng trường này để đối chiếu lý do giảm công suất hiển thị trên app.

### Hệ số (đều là giả định của nhóm, không phải số đo)

| Đại lượng | Công thức / bảng | Ghi chú |
|---|---|---|
| Áp pin | `nominalV × (0,94 + 0,12 × SoC/100)` | Áp pin dao động ±6 % quanh mức danh định và tăng theo SoC |
| Hệ số SoH | `h × (1 − 0,5 × (1 − h))`, `h = SoH/100` | SoH 70 % cho hệ số 0,595 |
| SoC hiệu dụng | `min(100, SoC + (100 − SoH) × 0,5 × SoC/100)` | Pin chai giảm công suất sớm hơn |
| Dung lượng | `usableKwh × SoH/100` | |
| Hệ số nhiệt | nội suy `[−10 °C 0,2] [0 0,4] [10 0,65] [20 0,9] [25 1] [40 1] [45 0,8] [50 0,5] [55 0]`, kẹp hai đầu | Từ 55 °C trở lên thì 0 kW |
| Điện áp AC | 400 V nếu trần súng > 7,4 kW, ngược lại 230 V | Giữ như `station.mjs`; AC không áp giới hạn dòng súng |

SoC, SoH và nhiệt độ phải nằm trong miền hợp lệ (SoC 0–100, SoH 50–100, nhiệt độ −30 đến 70 °C). Giá trị ngoài miền làm hàm ném lỗi tiếng Việt. Các giới hạn kW được phép bằng 0, khi Smart Charging cắt công suất hoặc phiên sau không còn phần chia.

### Chia công suất trụ (`allocateOffered`)

| Cách | Mỗi phiên nhận |
|---|---|
| `equal_active` (mặc định, giống hành vi hiện tại) | công suất định mức / số phiên đang sạc |
| `static` | công suất định mức / số súng, kể cả súng trống |
| `first_come` | phiên bắt đầu trước lấy đủ nhu cầu, phiên sau dùng phần còn lại |

Tổng công suất đã chia không bao giờ vượt công suất định mức. Mỗi phiên phải trỏ tới một súng có thật và mỗi súng chỉ có một phiên, sai thì hàm ném lỗi.

### Dữ liệu

- Mỗi xe có `sources` (trường, url, ghi chú). Trường nào không có nguồn thì phải nằm trong `assumed`; file JSON được kiểm lúc import. Simulator không gọi mạng lúc chạy.
- Model trụ lạ thì không có giới hạn dòng (`gunMaxA = Infinity`). Trụ demo cũ `D1-120` dùng giới hạn của `RHDC120K-D1` (alias), vì migration 0034 đã gán nó vào model này.

### Đối chiếu với nguồn (SoH 100 %, 30 °C, trụ không giới hạn)

| Xe | Khoảng SoC | Mô hình | Nguồn |
|---|---|---|---|
| VF 3 | 10–70 % | 35,0 phút | 36 phút |
| VF 5 Plus | 10–70 % | 32,4 phút | 33 phút |
| VF 8 Plus | 10–80 % | 41,6 phút | 43,6 phút |
| Atto 3 | 10–80 % | 34,4 phút | khoảng 35 phút |
| Ioniq 5 | 10–80 % | 15,7 phút | 15,9 phút (hãng công bố 18 phút) |

## Hệ quả

**Được:**

- Thời gian sạc thay đổi theo mẫu xe, độ chai pin, nhiệt độ pin và model trụ. Có thể trình bày trước hội đồng kèm nguồn của từng số.
- Giới hạn dòng súng có hiệu lực: VF 8 Plus (403 V) trên súng 200 A ở SoC 50 % chỉ nhận 80,6 kW, trên súng 250 A nhận 96 kW (lúc này xe là giới hạn).
- Khi trụ là nút thắt, pin chai đầy nhanh hơn và nhận ít kWh hơn, vì dung lượng nhỏ hơn: VF 8 Plus với trụ cấp 30 kW, sạc 20–60 % mất 70,2 phút ở SoH 100 % và 49,1 phút ở SoH 70 %. Đây là kết quả đúng của mô hình và có test giữ lại.
- Chỉ dùng hàm thuần nên test chạy nhanh, không cần CSMS (`power-model.test.mjs` nằm trong CI).

**Mất / giới hạn:**

- Đây là mô hình thực nghiệm có tham số, không mô phỏng điện hoá. Các hệ số SoH, nhiệt độ và áp pin là giả định của nhóm.
- Bỏ qua tổn hao khoảng 5 % giữa trụ và pin. Hiệu suất 0,95 trong `charger-profiles.json` chỉ để tham khảo, không nhân vào công suất.
- Nhiệt độ pin cố định trong `simulateCharge`; mô hình chưa tính pin nóng lên khi sạc.
- Đường cong của VF 3, VF 5 Plus và Atto 3 được chỉnh cho khớp thời gian công bố, không phải số đo. Đường cong VF 8 Plus và Ioniq 5 lấy từ evkx.net: trang Ioniq 5 tự ghi là ước lượng, trang VF 8 không nói rõ là đo hay ước lượng.
- Có số lệch với seed DB và manual mà PR này chưa xử lý. VF 3 DC: seed ghi 30 kW, mô hình dùng 24 kW. VF 8 Plus DC: seed ghi 150 kW, mô hình dùng 110 kW. Dòng súng: mỗi model trụ ghi nguồn (dòng D1: manual D1 V1.1 mục 1.4; dòng YJ-EU: catalogue Ruihua 2026 trang 15 của file PDF). RHDC120K-D1 theo DB là 200 A nhưng manual mục 1.4 ghi tối đa 250 A; mô hình giữ 200 A theo DB, T251-C sẽ sửa cả DB lẫn simulator.
- Phải giữ `charger-profiles.json` khớp tay với `charge_point_models`. PR C chuyển đường cong xe sang CSMS.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Mô hình điện hoá hoặc mạch tương đương (ECM) của pin | Cần tham số cell mà nhóm không có nguồn; quá nặng so với mục đích demo và kiểm thử CSMS |
| Giữ `taper(soc)` chung và chỉ đổi dung lượng pin | Mọi xe vẫn sạc giống nhau, không thể hiện được giới hạn dòng súng và kiến trúc 800 V |
| Đọc đường cong từ DB của CSMS ngay trong PR này | Simulator không đọc DB (đóng vai trụ); bảng `vehicle_charge_curves` thuộc PR C |
