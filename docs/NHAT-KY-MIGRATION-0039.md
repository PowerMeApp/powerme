# Nhật ký migration 0039 — súng theo thứ tự, thông số thêm, ẩn/hiện model trụ (T173)

Ngày 01/12/2026. File `0039_charge-point-model-connectors.sql`, sau 0038 (T151). Nhật ký 0038 ghi Ân
giữ số 0039 cho T172 (Trí, PR #314), nhưng #314 đã merge mà không có migration, nên T173 lấy 0039.
PR nào merge sau thì tự đổi số trước khi merge.

Thêm trên `charge_point_models`:

- `connectors jsonb NOT NULL`: mảng súng `[{no, type, max_current_a}]`, `type` ∈ `ccs2|chademo|gbt|type2`.
  CHECK `charge_point_models_connectors_check`: là mảng, 1–2 phần tử. Kiểm từng phần tử nằm ở API
  (`admin-charge-point-models.ts`, `checkModel`).
- `specs jsonb NOT NULL DEFAULT '{}'`: thông số catalogue chỉ để hiển thị (IP, khối lượng, dây sạc,
  phiên bản OCPP…). CHECK `charge_point_models_specs_check`: là object.
- `is_active boolean NOT NULL DEFAULT true`: false = ẩn khỏi ô chọn model khi đăng ký trụ.

Backfill: mỗi model cũ có `connector_count` súng cùng `connector_type` và `max_current_a` (8 model seed
đều 2 súng CCS2). Thêm cột nullable, backfill, rồi `SET NOT NULL`, trong một transaction.

Drizzle: `src/db/schema/stations.ts` (`chargePointModels`, kiểu `CatalogConnector`). Thiết kế vật lý:
`docs/THIET-KE-CSDL-VAT-LY.md` (mục `charge_point_models`). ERD vật lý
(`diagrams/report4/erd-physical/powerme_physical.dbml`) chưa có bảng này từ 0034, nên chưa sửa.

## Vì sao

Admin cần quản lý danh mục model trên dashboard (màn "Model trụ": thêm, sửa, ẩn, nhập từ file) theo
WF-05 phương án A. Bảng 0034 chỉ lưu một loại súng × số súng nên không lưu được trụ hai súng khác loại,
ví dụ YJ-EUG: súng A CCS2 200 A, súng B GB/T 250 A. Kích hoạt trụ nay sinh súng theo `connectors`.

Chọn JSON thay vì bảng con `charge_point_model_connectors`: model có tối đa 2 súng, luôn đọc/ghi cả
mảng cùng model, không truy vấn theo từng súng. Giữ ba cột phẳng làm tóm tắt để Driver API, gợi ý trạm,
thời gian còn lại và đối chiếu BootNotification không phải đổi.

## Kiểm

- `test/t173-charge-point-models.integration.test.ts`: backfill, CRUD, khoá model đang dùng, model ẩn,
  kích hoạt sinh súng CCS2 + GB/T, nhập file (dry run, chặn khi có dòng lỗi).
- `test/qa17-charge-point-models.integration.test.ts`: CHECK mới (mảng rỗng bị từ chối).
