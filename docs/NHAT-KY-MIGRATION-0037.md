# Nhật ký migration 0037 — nguồn thông số mẫu xe và mức tin cậy (QA-24)

Ngày 30/11/2026. File `0037_vehicle-model-specs-source.sql`, sau 0036 (#292). Lúc soạn, không có PR
nào đang mở dùng số này.

## Thêm gì

**Cột mới của `vehicle_models`:**

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `spec_source` | `text NOT NULL DEFAULT 'unverified'` | `manufacturer` (hãng công bố), `third_party` (báo, diễn đàn, trang so sánh), `estimate` (ước lượng) hoặc `unverified` (chưa xác minh) |
| `spec_source_url` | `text` | link nguồn, https, tối đa 500 ký tự |
| `spec_source_note` | `text` | ghi chú, 1–300 ký tự |
| `specs_updated_at` | `timestamptz` | lần Admin sửa thông số gần nhất |
| `specs_updated_by` | `bigint REFERENCES users(id)` | Admin sửa lần gần nhất |
| `is_active` | `boolean NOT NULL DEFAULT true` | `false` = ẩn khỏi danh sách chọn xe |

**CHECK mới:**

- `vehicle_models_spec_source_check`: `spec_source` chỉ nhận 4 giá trị trên.
- `vehicle_models_spec_source_url_check`: link phải là https, không có khoảng trắng, tối đa 500 ký tự.
- `vehicle_models_spec_source_url_required_check`: nguồn `manufacturer` hoặc `third_party` bắt buộc có link.
- `vehicle_models_spec_source_note_check`: ghi chú 1–300 ký tự.

**Index mới:** `vehicle_models_specs_updated_by_idx`, vì mọi khoá ngoại phải có index (ERD A5).

**Hàm mới:** `vehicle_spec_confidence(src, battery_kwh, range_km, dc_kw, conn) → jsonb {level, reasons}`.
Hàm `IMMUTABLE` và không đọc bảng nào.

**Drizzle:** sửa `src/db/schema/sessions.ts` (bảng `vehicleModels`).
**Thiết kế vật lý:** sửa `docs/THIET-KE-CSDL-VAT-LY.md`, mục `vehicle_models`.

## Vì sao

App tài xế lọc cổng hợp xe và ước tính tầm đi, thời gian sạc, chi phí từ ba thông số của mẫu xe: dung
lượng pin, tầm đi và công suất DC tối đa. Tới 0036, các số này chỉ nạp từ seed: không ai biết lấy từ đâu,
và Admin không sửa được.

Luồng QA-24 có bốn bước:

1. Admin cập nhật thông số kèm nguồn.
2. Tài xế chọn một mẫu xe trong danh sách. Không có cấp hãng → mẫu → phiên bản (Sơn chốt 30/11).
3. Backend lọc trạm và tính gợi ý từ thông số.
4. App hiện kết quả kèm mức tin cậy.

## Mức tin cậy

Cách tính:

1. Điểm gốc theo nguồn: `manufacturer` 2 điểm, `third_party` 1 điểm, `estimate` và `unverified` 0 điểm.
2. Trừ 1 điểm cho mỗi thông số lõi bị thiếu (null hoặc ≤ 0):
   - dung lượng pin;
   - tầm đi;
   - công suất DC, chỉ tính với xe không phải `type2` (xe AC không có công suất DC).
3. Quy ra mức: ≥ 2 là `high`, 1 là `medium`, ≤ 0 là `low`.

Mảng `reasons` liệt kê lý do bị hạ mức: `source_third_party`, `source_estimate`, `source_unverified`,
`missing_battery`, `missing_range`, `missing_dc_power`.

Cả ba nơi trả mức tin cậy đều gọi cùng một hàm này, qua hằng `SPEC_CONFIDENCE_SQL` trong
`sessions/vehicle-fit.ts`:

- danh sách mẫu xe (`GET /api/driver/v1/vehicle-models`);
- xe của tài xế (`VEHICLE_JSON`, dùng trong `/me` và các route xe);
- gợi ý trạm (`vehicle_spec_confidence` của kết quả tìm kiếm).

## Dữ liệu cũ

Mọi dòng có trước 0037 nhận `spec_source = 'unverified'` và `is_active = true`. Migration **không** điền
nguồn cho dữ liệu seed: không có link đã kiểm thì không ghi là "hãng công bố". Vì vậy sau khi deploy, mọi
mẫu xe hiện mức "thấp" cho tới khi Admin điền nguồn ở màn "Mẫu xe".

`UNIQUE (brand, model_name)` giữ nguyên. Phiên bản xe vẫn nằm trong tên mẫu như trước ("VF 8 Plus").
Seed `demo/seed-app.sql` không cần sửa.

## Kiểm chứng

`test/qa24-vehicle-model-specs.integration.test.ts` 6/6, chạy trên Postgres nhúng:

- dòng seed ra mức "thấp";
- route Admin chặn đúng vai trò;
- nguồn hãng công bố ra "cao", thiếu công suất DC hạ còn "trung bình";
- nguồn bên thứ ba ra "trung bình";
- trùng tên → 409, thân request sai → 400;
- mẫu bị ẩn biến khỏi danh sách chọn xe, xe tài xế đã thêm vẫn giữ;
- gợi ý trạm trả mức tin cậy.
