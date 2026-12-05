# Price Simulator công khai

Giao diện độc lập tại `/price-simulator/`, không yêu cầu đăng nhập. Không cài thêm dependency,
không cần bundler. Tiền được tính bởi CSMS, giao diện chỉ chuyển kW × giờ thành Wh và hiển thị kết quả.
Trang Admin vẫn phục vụ kiểm tra phiên thật và biểu giá trạm theo quyền truy cập hiện có.

## Chạy local

Chạy CSMS theo hướng dẫn dự án, bật console HTTP (mặc định `127.0.0.1:3000`), sau đó:

```powershell
$env:CSMS_URL = 'http://127.0.0.1:3000'
node simulator/price-simulator/server.mjs
```

Mở `http://127.0.0.1:8110/price-simulator/`. Trên Bash dùng
`CSMS_URL=http://127.0.0.1:3000 node simulator/price-simulator/server.mjs`.
`PRICE_SIMULATOR_HOST` mặc định `127.0.0.1`, `PRICE_SIMULATOR_PORT` mặc định `8110`.
Proxy local chỉ chuyển hai API công khai, không chuyển Authorization, Cookie hay API quản trị.

## API công khai

- `GET /api/public/v1/pricing/templates`: danh mục nghiên cứu hiện có, tỷ giá chụp tại `fx.as_of`,
  ghi chú từng bảng và `methodology` gồm công thức, giả định, nguồn và phiên bản.
- `POST /api/public/v1/pricing/simulate`: profile giả định và từ 1 đến 8 ID biểu giá có trong danh mục.

```json
{
  "source": {
    "profile": {
      "start": "2026-12-02T21:00:00+07:00",
      "end": "2026-12-03T07:00:00+07:00",
      "energy_wh": 10000
    }
  },
  "tariffs": ["cn-2-khung", "vn-dong-gia"]
}
```

Kết quả có `source`, `results`, `methodology_version`. Mỗi kết quả có `tariff`, `segments`
(`label`, `from`, `to`, `energy_wh`, `price_per_kwh_vnd`, `amount_vnd`), `energy_total_vnd`,
`rounding_vnd`, `time_fee_vnd`, `total_vnd`. Khoản điều chỉnh làm tròn là tiền điện tổng trừ tổng
các dòng đã làm tròn. Mọi số tiền là VND. Các khung giờ áp theo giờ Việt Nam như Admin simulator.

Chỉ nhận JSON object, tối đa 16 KiB, thời gian đọc 5 giây, phiên tối đa 7 ngày và 10.000.000 Wh.
Không nhận ID phiên thật, ID trạm, đơn giá tuỳ ý, khoá thừa, query string hay biểu giá trùng.
API không truy vấn DB. Lỗi có `{ "error": "..." }`, mã 400/413/415/408 theo đầu vào,
405 sai method, 404 sai endpoint, 429 kèm `Retry-After`, 409 nếu không thể phủ đủ khung giá.
Giới hạn 30 yêu cầu/phút/IP cho cả hai API, bộ đếm tối đa 1.024 IP trên mỗi tiến trình CSMS.
Chỉ tin proxy IP khi `DRIVER_API_TRUST_PROXY=true`; staging chỉ cho Caddy truy cập listener.
Nếu triển khai nhiều replica cần bộ giới hạn dùng chung.

## Phương pháp và giới hạn dữ liệu

`sessions/pricing-simulation.ts` dùng `pricing-core.ts` (`splitByWindows`, `grossOf`) như quyết toán.
Admin và public simulator cùng dùng helper cho profile, phân rã, làm tròn và phí thời gian.
Profile giả định cấp điện đều, khác chuỗi công tơ thực tế của một phiên thật.

Trang hiển thị nguyên nguồn, ghi chú, khung ngày, đơn giá gốc, đơn giá quy đổi và ngày tỷ giá của
`pricing-templates.json`. Đây là ảnh chụp nghiên cứu, không phải báo giá trực tiếp. Ví dụ mẫu
`vn-3-khung` đang đơn giản hoá ngày thường thành thứ Hai–thứ Sáu và dùng lịch khung giờ cũ.
Đọc ghi chú nguồn cùng Quyết định 963/QĐ-BCT được dẫn trên trang khi đối chiếu lịch thực tế.
Giá điện đầu vào và giá bán dịch vụ sạc cần được hiểu theo mục đích của từng mẫu.
Mô hình chi phí Việt Nam giải thích cơ sở xây dựng giá, không tự tính lại đơn giá của danh mục.

## Triển khai

Image `powerme-price-simulator` được build cùng tag CSMS trong `deploy-staging.yml`.
Compose chạy service `price-simulator:8110` không publish cổng ra host, không có secret hay DB.
Caddy phục vụ `/price-simulator/` và chỉ cho hai endpoint public chính xác tới CSMS.
`CSMS_URL` chỉ dùng cho proxy local; staging gọi API cùng origin qua Caddy.
Không cần migration hay seed. `deploy.sh` kiểm cả trang và catalog qua HTTPS trước khi báo thành công.
Rollback sang tag trước tính năng sẽ dừng service public nếu tag đó chưa có image.

## Kiểm tra

```sh
node --test simulator/price-simulator/*.test.mjs
npm test -w @powerme/csms -- --runInBand --runTestsByPath src/public-api/pricing.http.spec.ts src/sessions/pricing-core.spec.ts src/sessions/pricing-templates.spec.ts
```

Đối chiếu HTTP public/Admin và hồi quy phiên thật nằm trong
`apps/csms/test/t234-pricing-simulator.integration.test.ts`. Chỉ chạy với `DATABASE_URL` trỏ vào
DB test riêng vì fixture xoá và tạo lại schema public. CI đã chạy file này cùng các test CSMS.
