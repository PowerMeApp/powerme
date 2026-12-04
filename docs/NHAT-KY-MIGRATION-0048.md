# Migration 0048 — Lịch sử thông số dòng xe (T229)

Thêm `vehicle_model_spec_events`: model, trường, giá trị trước/sau, nguồn, actor và thời điểm.
Model 1–N events để đọc lịch sử ở detail, user 1–N events để đối soát người sửa; actor null khi seed/system.
Trigger ghi trong transaction của model/mapping. Index theo model/thời điểm/ID; trigger append-only chặn sửa/xóa event.
Trigger cap mapping giữ giới hạn không vượt scalar model đã biết. Mapping và scalar sử dụng cơ chế đồng bộ T220 hiện có.
Không backfill lịch sử giả; dữ liệu trước migration không có event. Không sửa migration đã merge.

Kiểm chứng: reset/migrate trên DB embedded riêng và bộ test T229/QA24/seed/QR; không chạy staging.
Rollback code không xóa bảng audit; không rollback bằng cách xóa lịch sử. Khi deploy cần kiểm số migration 0048 với main/PR khác lần cuối.

## Lưu ý runtime local sau đổi số migration

DB đang chạy `t229_demo` đã ghi lịch sử migration T229 cũ `0047_vehicle_model_spec_events`. Không migrate/reseed DB đó sau khi đổi tên file sang 0048: SQL có thể bị chạy lặp. Không sửa tay lịch sử, không thay dữ liệu hay dừng backend hiện tại. Trước lần chạy tương lai, dùng DB/data directory mới hoặc lập phương án đối chiếu an toàn lịch sử migration chưa merge. Không áp dụng thay đổi này lên staging trong phiên chuẩn bị commit.
