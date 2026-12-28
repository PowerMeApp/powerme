# Migration 0062 · Giá đối thủ tham khảo (T257-B)

- Tạo `competitor_price_refs`: giá công bố của các mạng sạc khác, ở Việt Nam và nước ngoài. Pricing Lab chỉ dùng bảng này để Admin so sánh khi đặt giá nháp. Không luồng tính tiền nào đọc bảng này.
- Cột: `operator`, `country` (2 chữ hoa), `tier`, `charger_type`, `item` (`energy` | `idle`), `time_band`, `price` (số và đơn vị của nguồn), `currency` (3 chữ hoa), `unit` (`per_kwh` | `per_minute` | `per_session`), `price_vnd` (số quy đổi do người nhập ghi), `vat_included` (NULL = nguồn không ghi rõ), `source_url` (https), `source_date` (text, `YYYY-MM-DD` hoặc `YYYY-MM`), `check_date`, `confidence` (`high` | `medium` | `low`), `note`, `created_at`, `updated_at`.
- Có CHECK cho mọi cột liệt kê, cho dạng mã nước, mã tiền, ngày nguồn và URL, và cho `price`, `price_vnd` ≥ 0. UNIQUE `(operator, country, tier, charger_type, item, time_band)` để nạp lại không nhân đôi. Bảng không có FK nên không cần index phụ.
- Nạp 24 dòng dữ liệu T258 do Ân thu thập và kiểm ngày 23/12/2026. Dữ liệu được chép nguyên, không sửa số. Giá trị `yes`, `no`, `unknown` được lưu thành `true`, `false`, `NULL`.
- `CREATE TABLE IF NOT EXISTS` và `ON CONFLICT DO NOTHING`: chạy lại file trên DB đã có bảng không lỗi và không thêm dòng. Test `t257b-competitor-prices` kiểm việc này.
- API đọc: `GET /api/admin/v1/competitor-prices` (chỉ Admin). `stale` = quá 90 ngày kể từ `check_date` theo ngày Việt Nam. `usable_as_default` = `confidence` khác `low`.
- Áp bằng `node apps/csms/scripts/migrate.mjs`, trong một transaction. Lùi: `DROP TABLE competitor_price_refs;` và xoá dòng `0062_competitor-price-refs` trong `_migrations`. Không bảng nào phụ thuộc bảng này.
- Pricing Lab (`POST /api/admin/v1/pricing-lab/simulations`) không cần migration. Câu đọc phiên quét `charging_statements` và `sessions` theo PK. Đo trên 20.790 phiên, phần này mất khoảng 80 ms ở DB. Chưa thêm index `sessions(received_started_at)`; xem xét khi số phiên đã quyết toán lớn hơn nhiều.
