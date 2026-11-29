# Nhật ký migration 0035 — thông số pin xe theo phiên (QA-18, ADR-0022)

Ngày 29/11/2026. File `0035_session-ev-charging-needs.sql`, áp sau 0034 (QA-17, PR #288). Phải merge #288
trước.

Thêm bảng `session_ev_charging_needs`:

| Cột | Ghi chú |
|---|---|
| `session_id` | PK, FK → `sessions`, quy tắc xoá mặc định |
| `ev_max_voltage_v`, `ev_max_current_a` | bắt buộc |
| `ev_max_power_w`, `ev_energy_capacity_wh`, `energy_amount_wh` | tuỳ chọn |
| `state_of_charge`, `full_soc`, `bulk_soc` | tuỳ chọn, `smallint` |
| `cp_timestamp` | đồng hồ trụ trong payload, có thể null |
| `received_at` | đồng hồ CSMS lúc nhận |
| `created_at`, `updated_at` | |

Có 4 CHECK giới hạn khoảng giá trị:

- điện áp 1–1500 V, dòng 1–1000 A;
- công suất ≤ 1 MW;
- năng lượng ≤ 500 kWh;
- các mức SoC 0–100.

Drizzle: `src/db/schema/sessions.ts` (`sessionEvChargingNeeds`). Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md`,
bảng kỹ thuật.

**Dùng để làm gì.** Trụ DC gửi `DataTransfer` với `vendorId` `vn.powerme.evinfo`, `messageId`
`NotifyEVChargingNeeds`, `data` theo `DCChargingParameters` của OCPP 2.0.1. Bản tin này mang thông số pin
mà xe báo cho trụ qua DIN 70121 / ISO 15118-2.

- `EvChargingNeedsService.record` ghi một dòng mỗi phiên, bản tin sau ghi đè bản trước.
- Chỉ ghi vào phiên của chính trụ gửi, đối chiếu theo `transaction_no`, `charge_point_id` và `connector_no`.
- Driver API `GET` tiến trình phiên đọc bảng này để trả `ev_info` / `ev_fit`.

**Kiểm:**

- `test/qa18-ev-charging-needs.integration.test.ts`: lưu, ghi đè, chặn phiên của trụ khác, payload sai
  → `Rejected`, `messageId` lạ → `UnknownMessageId`, vendor khác giữ hành vi cũ, Driver API `ev_info` /
  `ev_fit`.
- `erd-alignment*`, `migrate-script` vẫn đạt.

**Rollback:** chỉ code QA-18 đọc hoặc ghi bảng này. Lùi code là đủ: `DataTransfer` `vn.powerme.evinfo` lại
chỉ được ghi log như vendor khác. Không cần xoá bảng.
