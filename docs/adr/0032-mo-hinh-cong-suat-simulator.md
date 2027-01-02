# ADR-0032 — Mô hình công suất sạc của simulator theo xe, độ chai pin và dòng súng

| | |
|---|---|
| Trạng thái | Chấp nhận |
| Ngày | 17/12/2026 |
| Người quyết định | WP5 |
| Liên quan | Task T251 (PR A, B, C), BR-P79, ADR-0022 |
| Cập nhật | 21/12/2026: T251-C thêm 3 xe, nối đường cong vào CSMS (migration 0053), RHDC120K-D1 250 A |

## Bối cảnh

Hội đồng ngày 06/12 yêu cầu simulator sát thực tế hơn: mỗi mẫu xe và mỗi model trụ có cấu hình riêng, pin chai thì thời gian sạc phải khác.

Trước T251, `simulator/d1-hmi/model.mjs` chỉ có một xe 75 kWh và hàm `taper(soc)` chung (giữ 100 % tới SoC 80 % rồi giảm tuyến tính). Ticker trong `station.mjs` chia đều công suất định mức cho các súng đang sạc và không giới hạn theo dòng của súng. Vì vậy xe 400 V trên súng 200 A nhận được nhiều hơn mức thực tế, và mọi xe đều sạc giống nhau.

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

Khi hai giới hạn bằng nhau, `limitedBy` lấy giới hạn đứng trước theo thứ tự trên. Trụ hiện trường này trên HMI (mục "Nối vào trụ" bên dưới); app đối chiếu lý do giảm công suất qua Power.Offered và Temperature (BR-P76).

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
- Model trụ lạ thì không có giới hạn dòng (`gunMaxA = Infinity`) và dùng nhiệt độ mặc định 55 / 20 / 10 (xem mục "Nối vào trụ"). Trụ demo cũ `D1-120` dùng giới hạn của `RHDC120K-D1` (alias, 250 A), vì migration 0034 đã gán nó vào model này.
- 8 xe: VF 3, VF 5 Plus, VF 8 Plus, Atto 3, Ioniq 5 (PR A) và VF 6 Plus, Geely EX2, BYD M6 (PR C). Đường cong M6 hoàn toàn là giả định (không có đường cong công bố); đường cong EX2 phần lớn là giả định (nguồn chỉ có vài điểm), cả hai chỉnh cho khớp thời gian công bố.

### Đối chiếu với nguồn (SoH 100 %, 30 °C, trụ không giới hạn)

| Xe | Khoảng SoC | Mô hình | Nguồn |
|---|---|---|---|
| VF 3 | 10–70 % | 35,0 phút | 36 phút |
| VF 5 Plus | 10–70 % | 32,4 phút | 33 phút |
| VF 8 Plus | 10–80 % | 41,6 phút | 43,6 phút |
| Atto 3 | 10–80 % | 34,4 phút | khoảng 35 phút |
| Ioniq 5 | 10–80 % | 15,7 phút | 15,9 phút (hãng công bố 18 phút) |
| VF 6 Plus | 10–70 % | 25,2 phút | 25 phút (VinFast Indonesia) |
| VF 6 Plus | 10–80 % | 33,3 phút | 35 phút (evkx, ước lượng; ev-database 29 phút) |
| Geely EX2 | 10–80 % | 28,1 phút | 28,7 phút (evkx) |
| Geely EX2 | 30–80 % | 20,9 phút | hãng 25 phút, nguồn khác 21 phút |
| BYD M6 | 30–80 % | 30,8 phút | 30 phút (BYD Indonesia) |

VF 8 Plus: lúc làm PR A trang evkx ghi 10–80 % trong 43 phút 35 giây, nay ghi 44 phút 31 giây (44,5 phút), lệch mô hình 6,5 %. Đường cong giữ nguyên có chủ ý (T251-C không đối chiếu lại từng điểm); test 5a giữ số 41,6 phút của mô hình.

### Nối vào trụ (PR B)

`station.mjs` dùng mô hình trong mỗi nhịp mô phỏng (250 ms). Cắm súng không chọn xe thì trụ giữ hành vi cũ: pin 75 kWh, `taper(soc)`, áp 350 + SoC × 0,7 V, không giới hạn dòng súng. Cắm súng kèm xe mẫu (`plug {vehicle, sohPct, soc, batteryTempC, targetSoc, onFull}`) thì công suất tính theo công thức ở trên.

**Nhiệt độ trụ.** Trụ tự tính nhiệt độ theo môi trường và tải; người demo chỉ đặt nhiệt độ môi trường.

```
T_mới = T + (T_môi trường + fullLoadRiseC × tải/công suất định mức − T) × (1 − exp(−dt / (thermalTauMin × 60)))
công suất trụ lúc này = công suất định mức × chargerDerate(T, derateStartC)
chargerDerate: nội suy [mốc → 1] [mốc + 10 → 0,5] [mốc + 20 → 0,2], kẹp hai đầu (không về 0)
```

Dùng `exp` để ổn định khi chạy ×20 (bước 5 s mô phỏng). Nhiệt độ mới áp cho nhịp sau. Ở môi trường 30 °C, trụ chạy đầy tải chỉ lên 50 °C nên không giảm công suất; ở 45 °C, Ioniq 5 sạc 20–80 % trên trụ 120 kW làm trụ lên khoảng 60 °C và công suất trụ cho phép còn khoảng 91 kW.

| Trường (`charger-profiles.json`) | Giá trị | Nguồn |
|---|---|---|
| `cooling` | `forced_air` | Manual D1 V1.1 mục 1.4; catalogue YJ-EU |
| `derateStartC` | 55 | Dòng D1: manual mục 1.4 ("Derating above 55 °C"). Dòng YJ-EU: **giả định** (catalogue chỉ ghi nhiệt độ vận hành tới +55 °C) |
| `fullLoadRiseC` | 20 | **Giả định**, cả 8 model |
| `thermalTauMin` | 10 | **Giả định**, cả 8 model |
| Độ dốc sau mốc (0,5 ở +10 °C, 0,2 ở +20 °C) | | **Giả định** |

Tham khảo cho mốc giảm công suất: một nghiên cứu đo trụ DC làm mát bằng gió ở Qatar thấy công suất cấp giảm nhanh khi bộ chỉnh lưu gần 55 °C (https://elmi.hbku.edu.qa/en/publications/impact-of-extreme-climatic-conditions-on-fast-ev-charger-performa/); datasheet trụ Sungrow CDC 120/160 kW làm mát bằng gió ghi giảm công suất từ 50 °C. Các trụ thật khác nhau, nên mốc nằm ở cấu hình từng model, không đặt cứng trong code. Mỗi model có trường `assumed` liệt kê trường nào là giả định; file được kiểm lúc import.

**`availableKw`.** `allocateOffered` trả thêm `availableKw`, là công suất sẵn có cho phiên đó (`equal_active`, `static`: bằng `offeredKw`; `first_come`: phần còn lại trước khi phiên đó lấy). Trụ truyền `availableKw` vào `chargePower`, không truyền `offeredKw`. Với `first_come`, `offeredKw` đúng bằng nhu cầu của phiên nên hai giới hạn bằng nhau, `limitedBy` ra `charger` thay vì nguyên nhân thật, và Power.Offered tụt theo đường cong pin khiến app hiểu nhầm là trụ chia công suất. `chargePower` trả thêm `powerOfferedKw` = min của 4 giới hạn phía trụ (không tính xe); đây là số trụ gửi trong Power.Offered.

**SuspendedEV.** Xe từ chối nhận điện khi SoC ≥ SoC mục tiêu, hoặc khi `vehicleAcceptKw` bằng 0 (ví dụ pin 55 °C). Điều kiện xét bằng `vehicleAcceptKw`, không xét công suất thực: phiên tạm dừng không được chia công suất nên công suất thực luôn bằng 0 và phiên sẽ không bao giờ sạc lại.

| Tình huống | Trụ làm |
|---|---|
| Đạt mục tiêu, `onFull = stop` | `StopTransaction` reason `Other`, `Finishing` tới khi rút súng (như pin đầy trước đây) |
| Đạt mục tiêu với `onFull = suspend`, hoặc pin ngoài nhiệt độ cho phép | `SuspendedEV` một lần; phiên vẫn mở, 0 kW, Power.Offered và Current.Offered = 0, MeterValues vẫn gửi đều |
| Hết lý do từ chối (kéo SoC xuống, pin về nhiệt độ thường) | `Charging`, sạc tiếp |
| Công suất 0 do Smart Charging hoặc hết phần chia | Giữ `Charging` (như T150) |

Chỉ chuyển trạng thái khi súng đang `Charging` hoặc `SuspendedEV`, vì `startTx` gán phiên trước khi gửi `Charging`. Sau BootNotification, súng đang tạm dừng báo `SuspendedEV`. CSMS đã nhận sẵn: `SuspendedEV` đưa phiên sang `paused` và ghi `session_pauses`, `Charging` đưa về `active`.

**MeterValues.** Giữ 5 mẫu cũ (tên, đơn vị, thứ tự), thêm vào cuối Power.Offered (W), Current.Offered (A) và Temperature (`Celsius`, `location: "Body"`). Temperature là **nhiệt độ trụ**, không phải nhiệt độ pin: bảng `meter_values` không lưu `location` và khử trùng theo (phiên, giờ trụ, measurand, phase, unit), nên mỗi MeterValues chỉ có một mẫu Temperature. Nhiệt độ pin chỉ hiện trên HMI. Config key `MeterValuesSampledData` (ghi được) chọn tập con của 8 measurand.

### Nối vào CSMS (PR C)

- CSMS có cột `vehicle_models.voltage_class` và bảng `vehicle_charge_curves` (migration 0053): mỗi điểm [SoC %, kW] kèm `is_assumed`, `source_url`, `source_note`. Bộ sinh dữ liệu 90 ngày (T248) và các task sau đọc bảng này; chưa có route hay màn hình.
- Nguồn duy nhất vẫn là `vehicle-profiles.json`. Ảnh Docker của CSMS không có `simulator/`, nên `apps/csms/scripts/gen-vehicle-curves.mjs` sinh khối SQL vào `apps/csms/demo/seed-app.sql` (giữa hai dòng `BEGIN/END GENERATED vehicle_charge_curves`); CSMS không đọc JSON lúc chạy. CI chạy `gen-vehicle-curves.mjs --check`: sửa JSON mà quên sinh lại thì CI đỏ.
- `is_assumed` = `curve` nằm trong `assumed`; url và ghi chú lấy từ nguồn của trường `curve`. Ghi chú dài hơn 300 ký tự thì script báo lỗi, không cắt.
- Seed chạy lại không nhân đôi, điểm đổi thì cập nhật, điểm bỏ khỏi JSON thì xoá (chỉ của các xe trong file), không đổi thì không đụng `updated_at`. `voltage_class` chỉ đặt khi Admin chưa sửa mẫu (`specs_updated_by IS NULL`): trigger lịch sử ghi actor là `specs_updated_by`, nên seed sửa mẫu Admin đã sửa sẽ bị ghi là Admin đổi. Xe chỉ có trong DB (VF e34, Leaf, MiniEV) không có đường cong, `voltage_class` NULL.
- Staging chỉ có 3 xe mới và đường cong sau khi chạy seed.

### Cây kịch bản (PR D)

- **6 điểm rẽ** (`simulator/d1-hmi/scenarios/tree.json`):
  1. Loại trụ: RHDC60K-D1, RHDC120K-YJ-EU (súng 200 A), RHDC120K-D1 (250 A), RHDC160K-D1, AC `ac22:22`.
  2. Xe: 8 mẫu, đọc từ `vehicle-profiles.json`.
  3. Pin: mới, SoH 85, SoH 70, lạnh 5 °C, nóng 47 °C.
  4. SoC đầu → mục tiêu: 10→80, 20→100, 50→80, 80→100.
  5. Sự kiện: không có, súng 2 cắm giữa phiên, profile, trụ nóng 45 °C, [tiền] mất mạng 60 s rồi nối lại, [tiền] mất mạng qua lúc kết thúc.
  6. Kết thúc: đầy → Stop, [tiền] SuspendedEV rồi rút súng sau 75 phút, Local, dừng từ app, [tiền] rút súng, [tiền] lỗi súng, [tiền] hết ngân sách.
- **Ràng buộc** (generator ghi số tổ hợp bị loại kèm lý do):
  - xe phải cắm được súng (`compatible()`);
  - súng 2 cần trụ 2 súng;
  - mất mạng qua lúc kết thúc không ghép với dừng từ app hay hết ngân sách, vì CSMS không gửi được lệnh tới trụ offline;
  - mất mạng rồi nối lại + đầy → Stop cần phiên ≥ 35 phút mô phỏng.
- **Giảm tổ hợp**: pairwise tham lam (AETG), PRNG mulberry32 seed 251, 50 ứng viên mỗi vòng (lên 200 nếu vượt 60 ca, vẫn tất định). Mọi cặp mức hợp lệ xuất hiện ít nhất một lần. Cận dưới là 8 xe × 7 kết thúc = 56; kết quả 58 ca, phủ 501/501 cặp. ID `KB-01…` theo thứ tự sinh.
- **"Giữ mọi nhánh rủi ro tiền"** nghĩa là gieo trước, rồi mới chạy pairwise:
  - mọi tổ hợp (sự kiện [tiền] × kết thúc [tiền]) hợp lệ: 2 × 4 − 1 = 7;
  - "không có sự kiện" × từng kết thúc [tiền]: 4.

  Ba điểm rẽ còn lại của các ca gieo được chọn sao cho tăng nhiều cặp mới nhất. Ngoài ra gieo 2 ca trụ nóng tải cao (ioniq5 trên RHDC120K-D1, vf8 trên RHDC60K-D1), vì trụ chỉ giảm công suất từ 55 °C, mà ở môi trường 45 °C chỉ tải ≥ ~50 % công suất trụ mới tới mức đó. Kỳ vọng "giảm công suất" và mã `station_limiting_power` chỉ ghi cho ca dự đoán tới 55 °C.
- **Bước chạy** `{ at, action, args }`: `action` là hành động có thật của `station.act`, hoặc `csms.remoteStop` / `csms.setChargingProfile` / `csms.budgetStop`. `at` là:
  - `start`;
  - `{ soc }`: chỉ dùng cho trụ DC, vì trụ AC không gửi SoC nên đổi sang phút theo vết sạc dự kiến;
  - `{ simMin }` tính từ đầu phiên;
  - `{ status, simMin }` tính từ lúc vào trạng thái;
  - kèm `net: 'online' | 'offline'`.

  Mỗi bước có thời hạn; hết hạn thì ca không đạt, runner không treo. TxProfile gửi ở SoC đầu + 1, vì cần transactionId. Hết ngân sách ở phía trụ là RemoteStopTransaction (ADR-0020), nên trụ báo reason Remote như dừng từ app.
- **Mất mạng**: `drop` tính bằng giây thật, trụ thử nối lại mỗi 30 s thật (EXP-01). Catalog ghi giây thật kèm khoảng phút mô phỏng ở ×20. Runner offline chạy ×speed nên co thời gian mạng theo hệ số 20/speed, để khoảng offline tính theo đồng hồ mô phỏng giống HMI. Phát lại giữ `REPLAY_LOSS` 0,25 của trụ: bỏ đúng ⌊n×0,25⌋ MeterValues, tất định. Kỳ vọng tiền vì thế dựa vào meterStop − meterStart, không cộng MeterValues.
- **Hai chế độ chạy** (`run.mjs`):
  - Offline (CI): trụ + CSMS giả cùng tiến trình, kiểm tự động kỳ vọng phía trụ. Tốc độ mặc định ×480: mức cao nhất mà thời gian sạc còn lệch ≤ 3 % so với `simulateCharge`, đo khi chạy song song 6 ca trên 2 lõi (×240 lệch 1,04 %, ×480 lệch 2,33 %).
  - `--hmi`: gọi HMI ×20 qua HTTP, in bảng minh chứng cho T263.

  CI chạy toàn bộ catalog ở ×240 (lệch ~1 %, khoảng 3,6 phút), không ở ×480: biên 0,7 % so với mức 3 % dễ đỏ ngẫu nhiên trên runner GitHub. Ở máy mặc định vẫn ×480 (~2 phút). `--quick` (7 ca, đủ mỗi mức điểm 5 và 6) để chạy nhanh ở máy.
- **Giới hạn**:
  - Chế độ `--hmi` cần người thao tác bước CSMS (dừng trên app; tài xế số dư thấp cho ca hết ngân sách — seed không có sẵn). CSMS chưa có lệnh gửi SetChargingProfile, nên kỳ vọng profile trên staging ghi "cần kiểm ở T263".
  - Phí chiếm chỗ (`idle_fee`, ADR-0029) tính theo giờ CSMS nhận bản tin. Ở ×20, 75 phút mô phỏng chưa tới 4 phút giờ thật nên runner ra 0 đ; muốn thấy phí phải để súng cắm 75 phút giờ thật. Generator tính kỳ vọng bằng chính `resolveIdleWindow` và `idleFee` của CSMS (`scenarios/idle-expect.mjs`).
  - Kỳ vọng phía CSMS là chữ dẫn file:dòng, T263 kiểm trên staging; runner không đọc DB.

## Hệ quả

**Được:**

- Thời gian sạc thay đổi theo mẫu xe, độ chai pin, nhiệt độ pin và model trụ. Có thể trình bày trước hội đồng kèm nguồn của từng số.
- Giới hạn dòng súng có hiệu lực: VF 8 Plus (403 V) ở SoC 50 % trên RHDC120K-YJ-EU (súng 200 A) chỉ nhận 80,6 kW, giới hạn là dòng súng; trên RHDC120K-D1 (250 A từ T251-C) nhận 96 kW, 238 A, lúc này xe là giới hạn.
- Khi trụ là nút thắt, pin chai đầy nhanh hơn và nhận ít kWh hơn, vì dung lượng nhỏ hơn: VF 8 Plus với trụ cấp 30 kW, sạc 20–60 % mất 70,2 phút ở SoH 100 % và 49,1 phút ở SoH 70 %. Đây là kết quả đúng của mô hình và có test giữ lại.
- Chỉ dùng hàm thuần nên test chạy nhanh, không cần CSMS (`power-model.test.mjs` nằm trong CI). Phần nối vào trụ có `station-power.test.mjs` (CSMS giả), cũng nằm trong CI.
- App giải thích được vì sao sạc chậm (BR-P76): pin gần đầy, trụ chia công suất, hoặc trụ nóng.

**Mất / giới hạn:**

- Đây là mô hình thực nghiệm có tham số, không mô phỏng điện hoá. Các hệ số SoH, nhiệt độ và áp pin là giả định của nhóm.
- Bỏ qua tổn hao khoảng 5 % giữa trụ và pin. Hiệu suất 0,95 trong `charger-profiles.json` chỉ để tham khảo, không nhân vào công suất.
- Nhiệt độ pin cố định trong `simulateCharge`; mô hình chưa tính pin nóng lên khi sạc.
- Đường cong của VF 3, VF 5 Plus, Atto 3 và BYD M6, cùng phần lớn đường cong Geely EX2, được chỉnh cho khớp thời gian công bố, không phải số đo (M6 không có đường cong công bố nào; EX2 chỉ có vài điểm). Đường cong VF 8 Plus, Ioniq 5 và VF 6 Plus lấy từ evkx.net: trang Ioniq 5 và VF 6 tự ghi là ước lượng, trang VF 8 không nói rõ là đo hay ước lượng.
- Số lệch với seed DB và manual mà PR A để lại đã xử lý ở T251-C: VF 3 DC 30 → 24 kW, VF 8 Plus DC 150 → 110 kW, Ioniq 5 DC 220 → 221 kW (đỉnh đường cong evkx; để 220 thì điểm 40 % vượt mức tối đa), RHDC120K-D1 200 → 250 A theo manual D1 V1.1 mục 1.4 (migration 0053; manual còn dòng "Output current range 5–200A" mâu thuẫn, nhóm theo dòng "Maximum output current"). Dòng YJ-EU giữ 200 A theo catalogue Ruihua 2026 trang 15 của file PDF. Seed chỉ sửa DB đã có khi còn đúng số cũ và Admin chưa sửa mẫu.
- Phải giữ `charger-profiles.json` khớp tay với `charge_point_models`. Đường cong xe thì có script và CI giữ khớp (mục "Nối vào CSMS").
- Trụ chưa gửi `SuspendedEVSE`: công suất 0 do Smart Charging hay do hết phần chia vẫn báo `Charging`.
- Phiên đang `SuspendedEV` không được chia công suất; khi xe nhận lại, phiên vào lại phép chia ở nhịp sau.
- Nhiệt độ pin do người demo đặt và không tự thay đổi khi sạc.
- Mức tản nhiệt (`fullLoadRiseC`, `thermalTauMin`) của 8 model đang giống nhau vì chưa có số đo để nói dòng nào tản nhiệt tốt hơn.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Mô hình điện hoá hoặc mạch tương đương (ECM) của pin | Cần tham số cell mà nhóm không có nguồn; quá nặng so với mục đích demo và kiểm thử CSMS |
| Giữ `taper(soc)` chung và chỉ đổi dung lượng pin | Mọi xe vẫn sạc giống nhau, không thể hiện được giới hạn dòng súng và kiến trúc 800 V |
| Đọc đường cong từ DB của CSMS ngay trong PR này | Simulator không đọc DB (đóng vai trụ); bảng `vehicle_charge_curves` thuộc PR C |
