# ADR-0022 — Thông số pin xe qua DataTransfer `vn.powerme.evinfo` trong OCPP 1.6J

| | |
|---|---|
| Trạng thái | Đề xuất |
| Ngày | 29/11/2026 |
| Người quyết định | WP2 (Trí) |
| Liên quan | QA-17 (danh mục model trụ), QA-18, migration 0035, Driver API §18b, ADR-0004 |

## Bối cảnh

App cần biết "xe của tôi sạc được bao nhanh ở trụ này, bao lâu thì tới 80 %". Trụ DC CCS2 thật có
dữ liệu đó: xe báo cho trụ qua DIN 70121 / ISO 15118-2.

- **Bắt buộc:** `EVMaximumVoltageLimit`, `EVMaximumCurrentLimit`.
- **Tuỳ chọn:** `EVMaximumPowerLimit`, `EVEnergyCapacity`, `EVEnergyRequest`, SoC, `FullSOC`, `BulkSOC`.

OCPP 1.6J không chuyển được các thông số này lên CSMS:

- Enum measurand của `MeterValues` là danh sách đóng, 22 giá trị. Chỉ có `SoC`; không có dung lượng
  pin, điện áp hay dòng tối đa của xe.
- OCPP 1.6 không hỗ trợ ISO 15118. Phần mở rộng "1.6 + ISO 15118" của OCA chỉ có Plug & Charge.
- Chỉ OCPP 2.0.1 có bản tin riêng là `NotifyEVChargingNeeds` (`DCChargingParameters`).
- Theo OCA ("Customizing OCPP Implementations"), cách mở rộng 1.6 cho dữ liệu theo phiên là
  `DataTransfer`, với `vendorId` dạng reverse-DNS.

Đã có tiền lệ chuyển bản tin 2.0 sang 1.6J bằng `DataTransfer`: extension `iso15118` của has-to-be (2019),
dùng `messageId` = tên action 2.0 và `data` = payload JSON.

Ràng buộc: PowerMe ở lại 1.6J (ADR-0004). Trụ thật Ruihua D1 / YJ-EU **chưa được xác nhận** có gửi bản tin
nào như vậy.

## Quyết định

Chúng ta định nghĩa một `DataTransfer` riêng của PowerMe, trụ gửi lên CSMS:

| Trường | Giá trị |
|---|---|
| `vendorId` | `vn.powerme.evinfo` |
| `messageId` | `NotifyEVChargingNeeds` |
| `data` | Chuỗi JSON, mô tả bên dưới |

Nội dung `data`:

```json
{
  "connectorId": 1,
  "transactionId": 123,
  "timestamp": "2026-11-29T08:00:00Z",
  "chargingNeeds": {
    "requestedEnergyTransfer": "DC",
    "dcChargingParameters": {
      "evMaxVoltage": 450,
      "evMaxCurrent": 300,
      "evMaxPower": 150000,
      "evEnergyCapacity": 75000,
      "energyAmount": 52500,
      "stateOfCharge": 30,
      "fullSoC": 100,
      "bulkSoC": 80
    }
  }
}
```

Tên trường giữ nguyên như `DCChargingParameters` của OCPP 2.0.1, nên lên 2.0.1 chỉ là đổi bao thư.
`transactionId` nằm trong `data` vì schema `DataTransfer.req` của 1.6 không có trường đó.

1. **Trụ** gửi bản tin ngay sau khi `StartTransaction` có `transactionId`. Lúc offline, bản tin được
   xếp hàng như `MeterValues`. Trụ AC không gửi. Simulator d1-hmi gửi xe mô phỏng 450 V / 300 A /
   150 kW / 75 kWh.
2. **CSMS** lưu một dòng mỗi phiên vào `session_ev_charging_needs` (migration 0035); bản tin sau ghi đè
   bản trước. CSMS chỉ ghi vào phiên của **chính trụ gửi**, đối chiếu theo `transaction_no`,
   `charge_point_id` và `connector_no`. Mã trả về:

   | Trường hợp | Trả về |
   |---|---|
   | Payload hợp lệ | `Accepted` |
   | Payload sai dạng, hoặc không có phiên khớp | `Rejected` |
   | `messageId` khác | `UnknownMessageId` |
   | `vendorId` khác | `Accepted`, chỉ ghi log (như trước) |

3. **Driver API** `GET` tiến trình phiên có thêm:
   - `ev_info`: thông số xe và SoC mới nhất. SoC lấy từ `MeterValues` nếu có, không thì lấy trong bản báo.
   - `ev_fit`: `voltage_ok`, `effective_kw` = min(súng, công suất xe, điện áp xe × min(dòng xe, dòng
     trụ)), `limited_by`, số phút ước tính tới `BulkSOC` / `FullSOC`.

   Không có dữ liệu thì cả hai là `null`.

## Hệ quả

**Được:**

- App hiện được công suất thực xe nhận và thời gian ước tính, dựa trên chính xe đang cắm, không chỉ
  danh mục xe.
- Payload trùng tên trường với OCPP 2.0.1, nên lên 2.0.1 không phải đổi dữ liệu.
- CSMS khác (SteVe, CitrineOS) nhận được bản tin này mà không lỗi. `DataTransfer` là bản tin chuẩn của
  1.6; bên nhận không hiểu thì trả `UnknownVendorId`.

**Mất:**

- Đây là **lệch chuẩn có chủ ý**. Trụ thật phải được nạp firmware hỗ trợ `vn.powerme.evinfo` thì mới
  dùng được. Hiện chỉ simulator gửi.
- Ước tính lạc quan:
  - lấy điện áp **tối đa** của xe;
  - không tính đường cong giảm công suất cuối pin;
  - không tính hai súng dùng chung công suất trụ.
- Thêm một bảng; thêm một truy vấn mỗi lần app hỏi tiến trình phiên.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Nhét thông số vào `MeterValues` bằng measurand tự đặt | Enum measurand là danh sách đóng; CSMS hoặc trụ kiểm schema strict sẽ từ chối cả frame |
| Dùng configuration key | Đó là cấu hình tĩnh của trụ, không theo từng phiên hay từng xe |
| Lên OCPP 2.0.1 để dùng `NotifyEVChargingNeeds` | Đổi cả tầng gateway (ADR-0004) và mọi luồng nghiệp vụ, quá lớn so với thời gian còn lại |
| `vendorId` `org.openchargealliance.*` hoặc `iso15118` | Không phải namespace của PowerMe. Đợt nghiên cứu cũng không xác nhận được `org.openchargealliance.iso15118pnc` là chuẩn OCA |
| Chỉ dùng danh mục xe (`vehicle_models`) | Đã có (QA-17 `vehicle_fit`), nhưng không biết SoC hay dung lượng thật của chiếc xe đang cắm |
