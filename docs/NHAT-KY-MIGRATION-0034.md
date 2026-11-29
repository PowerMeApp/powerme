# Nhật ký migration 0034 — danh mục model trụ (QA-17)

Ngày 29/11/2026. File `0034_charge-point-models.sql`, sau 0033.

Thêm:

- Bảng `charge_point_models`. Mỗi dòng là một model trụ, gồm các cột:
  - `code`: mã của nhà sản xuất, cũng là chuỗi trụ gửi trong `BootNotification.chargePointModel`;
  - `vendor`, `series`;
  - `display_prefix`: tiền tố của mã in trên trụ;
  - `rated_power_kw`, `connector_type`, `connector_count`;
  - `min_voltage_v`, `max_voltage_v`, `max_current_a`.

  Có UNIQUE `code` và 6 CHECK (xem `docs/THIET-KE-CSDL-VAT-LY.md`).
- Cột `charge_points.model_id`: bigint, có thể null, FK tới `charge_point_models`; kèm index
  `charge_points_model_id_idx`.
- Dữ liệu danh mục 8 dòng, lấy từ tài liệu thầy gửi:

  | Dòng | Công suất | Điện áp ra | Dòng tối đa | Súng | Nguồn |
  |---|---|---|---|---|---|
  | D1 (`RHDC…K-D1`) | 60 / 80 / 120 / 160 kW | 150–1000 V DC | 200 A (160 kW: 250 A) | 2 × CCS2 | manual D1 V1.1, mục 1.4 |
  | YJ-EU (`RHDC…K-YJ-EU`) | 60 / 80 / 120 / 160 kW | 200–1000 V DC | 200 A | 2 × CCS2 | catalogue Ruihua 2026, tr. 15 |

  Manual YJ-EU ghi 250 A cho bản 80–160 kW, còn catalogue 2026 ghi 200 A cho mọi công suất. Lấy theo
  catalogue vì là tài liệu mới hơn.
- Trụ demo gốc `model = 'D1-120'` (`demo/seed.sql`, `RH24D1-00001`) được gán `RHDC120K-D1` và giữ nguyên
  chuỗi `model`. Các trụ khác giữ `model_id` NULL, như trước QA-17.

Drizzle: `src/db/schema/stations.ts` (`chargePointModels`, `chargePoints.modelId`).

Dùng để làm gì:

1. **Màn 29: admin đăng ký trụ theo model** (UC-ADM-03).
   - `POST /api/admin/v1/charge-points {serial_number, model_code}`: `model` lấy theo `code`, công suất lấy
     từ danh mục.
   - `GET /api/admin/v1/charge-point-models` trả danh mục để dashboard dựng ô chọn.
2. **Màn 19: operator onboard** (UC-OPS-01).
   - Trụ có `model_id` thì không cần gửi `connectors`. CSMS tự sinh `connector_count` súng
     `connector_type`, mỗi súng tối đa `rated_power_kw`.
   - Nếu vẫn gửi `connectors` thì phải khớp model, nếu không trả 400.
   - Mã in là `PM-{display_prefix}-{tỉnh}-{nnnn}`, ví dụ `PM-YJ-HCM-0001`.
3. **Simulator** nhận thêm `model` và `series` ở `POST /api/stations/pending` (QA-16), để vẽ đúng D1 hay
   YJ-EU và gửi đúng `chargePointModel`.
4. **BootNotification:** model trụ báo khác model đã đăng ký thì ghi cảnh báo vào log, không chặn
   Boot.
5. **Driver API** `/stations`, `/connectors/by-code`: mỗi súng có thêm
   - `charger_model`: mã, dòng máy, điện áp, dòng;
   - `vehicle_fit`: công suất thực tế = min(súng, xe), và bên nào giới hạn.

Kiểm:

- `test/qa17-charge-point-models.integration.test.ts`: danh mục, CHECK, đăng ký, onboard, simulator,
  Boot, Driver API.
- `erd-alignment*.integration.test.ts`, `migrate-script.integration.test.ts`,
  `be44-onboarding-routes`, `wf05-onboarding*` vẫn đạt.

Rollback: bảng và cột chỉ được code QA-17 đọc hoặc ghi. Lùi code về bản trước là đủ: code cũ bỏ qua
`model_id`, còn trụ đã onboard theo model vẫn có súng và mã in bình thường. Không cần xoá bảng.
