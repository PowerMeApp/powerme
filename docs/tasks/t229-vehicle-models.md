# T229 — Dòng xe: mapping, lịch sử, detail

## Phạm vi

Hoàn thiện BE và dashboard theo task T229 ngày 03/12/2026. Danh sách và mọi collection detail có filter/paging; Admin-only. Không thay đổi staging hoặc cài dependency.

- Catalog có tìm kiếm, trạng thái, paging và link detail; bỏ trường VinFast trong form/import/schema/table.
- Mapping POST/PATCH/DELETE theo khóa model + connector + dòng điện; giới hạn công suất nullable, không vượt model đã biết; cùng transaction với audit.
- Detail sáu tab: thông tin/nguồn, mapping, cổng thuộc trạm tương thích T220, xe đang dùng, thống kê theo khoảng ngày, lịch sử thông số.
- Các thao tác xác nhận dùng Mantine Modal sẵn có; lỗi giữ trong modal, không dùng window.confirm/alert.
- Trạm/trụ liên kết sang trang trạm Admin có thật; hiện tại Admin không có route detail riêng cho trụ. ID tài xế là thông tin, không gắn link filter không được hỗ trợ.
- Ẩn model chỉ ngăn thêm mới; kiểm thử QR/OCPP chứng minh xe đã có vẫn sạc được.

## CSDL

Migration 0048 thêm `vehicle_model_spec_events`. Model 1–N events, user 1–N events; actor nullable cho seed/system. Trigger ghi scalar/mapping cùng transaction, append-only; no-op không ghi lịch sử giả. Không dựng lịch sử quá khứ. Giữ bảng mapping của T220. Xem nhật ký migration 0048.

## Tham chiếu thiết kế

Đã gọi Stitch download_file và đọc HTML thực, không chỉ xem thumbnail:

- Project `15851926270206344411`.
- Main `2400e8c8db244a0ba1d945b28ea960b8`, HTML `8d45ce3600184938bfb31a7f13420e7c`.
- Dialog `b083c3851ce2432e88c3ede1a30cf675`, HTML `bb8c411148a94a76afb8df1d5abe7713`.
- Áp dụng header/spec strip/sáu tab/filter/table/dialog; không copy theme xanh navy hoặc ảnh xe sinh. Giữ Mantine, token black/graphite, Inter và component dùng chung.
- Tham chiếu: https://stitch.google.com/projects/15851926270206344411

## Nghiên cứu source và lựa chọn

Primary đã đọc evcc (MIT), commit `760ba9ac23a82f1c0c7a6f824ab3ed2bcc984ba2`:

- https://github.com/evcc-io/evcc/blob/760ba9ac23a82f1c0c7a6f824ab3ed2bcc984ba2/core/loadpoint_effective.go
- https://github.com/evcc-io/evcc/blob/760ba9ac23a82f1c0c7a6f824ab3ed2bcc984ba2/core/loadpoint_effective_test.go

`effectiveMaxCurrent` chọn giới hạn nhỏ nhất đã biết của loadpoint/vehicle/charger; test current 10 A so với loadpoint 16 A cho 10 A, unknown 0 dùng giới hạn khác. Phù hợp nguyên tắc T220 min công suất; Go/charging-control không phù hợp để mang nguyên kiến trúc CRUD Admin vào Nest/SQL. Không copy code, không chạy upstream hay thêm dependency.

Đã đọc thêm source và test RTK Query chính chủ:

- https://github.com/reduxjs/redux-toolkit/blob/78e9a12f1176e2eace65731f76f9ef7168e881cb/packages/toolkit/src/query/react/buildHooks.ts
- https://github.com/reduxjs/redux-toolkit/blob/78e9a12f1176e2eace65731f76f9ef7168e881cb/packages/toolkit/src/query/tests/buildHooks.test.tsx

Giữ RTK Query đang có: query args phân biệt model/tab/filter/page, dùng currentData để không hiển thị dữ liệu query cũ; mutation invalidate tag model. So với tự thêm cache, cách này ít dependency và theo test refetch/argument-change của upstream. Nguồn RTK ghim SHA `78e9a12f1176e2eace65731f76f9ef7168e881cb` từ remote master; không copy source. Backend tự kiểm quyền/query/giới hạn và không nhận actor từ client.

## Seed và nguồn

Seed model insert chạy trigger T220 nên mapping chính được tạo sau migration; scalar max_ac_kw kích hoạt mapping AC. Không cần nạp mapping trước khi model tồn tại. Bốn mẫu có nguồn AC mới; không nâng cả model thành manufacturer vì các số seed khác còn ước lượng:

- Hyundai Ioniq 5 72.6 kWh, AC 10.5 kW: https://www.hyundai.news/newsroom/dam/eu/uk/20210507_ioniq_5/hyundai-uk-ioniq-5-specs-tech.pdf (trang 4, bản UK).
- BYD Atto 3 VN, Type 2 AC 7 kW: https://www.byd.com/content/dam/byd-site/vn/proudct-specs/new-catalogue-2024/Brochure%20Catalogue_BYD_ATTO%203_VN_view.pdf
- Nissan Leaf 40 kWh AC 6.6 kW: https://www.nissan.ph/content/dam/Nissan/ph/brochures/leaf_brochure.pdf ; mapping Type 2 là cấu hình demo, cần xác minh thị trường.
- VF 5 Plus AC 6.6 kW: https://vinfastauto.com/vn_vi/dat-coc-xe-dien-vf5

Các mẫu khác giữ unknown, không tự gán công suất. Seed không ghi đè model Admin đã sửa. Bản EU Atto 3 có AC 11 kW nên không dùng thay dữ liệu VN 7 kW.

## Kiểm chứng trước commit ban đầu

- DB Postgres embedded riêng; T229 + QA24 + seed-app + driver-charges: **58/58 pass**, 4 suites. Gồm HTTP auth/filter/paging, mapping CRUD/concurrency/no-op, dry-run/rollback, mapping-only import, null cap, unknown query, compatible connector có dữ liệu, thống kê 10 kWh/1 giờ; QR/OCPP thực với model đã ẩn.
- Detail UI độc lập: **3/3 pass** sau format/header. Catalog và detail tổng **9/9 pass** sau khi cập nhật fixture trường mới `max_ac_kw:null`.
- Backend build/typecheck đạt; OpenAPI tại thời điểm kiểm thử trước rebase: internal references hợp lệ.
- Đã khôi phục dependency đúng lockfile vào thư mục riêng bằng `npm ci --ignore-scripts --no-audit --no-fund`; không thêm/sửa dependency hay lockfile. Dashboard typecheck sạch và Vite production build đạt (cảnh báo chunk lớn và annotation của Zod). Ảnh trình duyệt do người dùng cung cấp được lưu nguyên bản bên dưới.
- Trạng thái lịch sử tại lần kiểm thử trên: chưa commit/push; không thay DB staging.

## Chuẩn bị commit và rebase — 04/12/2026

- Người dùng cho phép giữ T229 trong một PR vượt 400 dòng; chỉ chuẩn bị commit/rebase để primary review, chưa push.
- Main đích `cc8dbc9df34796f6fe375a6dcb56cb03a381f14e` đã gồm T222 #370, T228, booking T238 và pricing T234. Giữ nguyên các thay đổi đó.
- Main có migration 0044/0045/0046; PR #366 đang dùng 0047 cho site status. Đổi riêng T229 sang số trống kế tiếp `0048_vehicle_model_spec_events.sql`; không sửa migration đã merge. Đã kiểm các PR tính năng mở #366/#365/#357.
- Hợp đồng Operator/Admin canonical tăng từ main `0.23.0` lên `0.24.0` cho T229; giữ các path/schema mới của main.
- Không cài dependency, thay cấu hình môi trường, chạy migration trên DB đang dùng, khởi động lại hay dừng app của người dùng.

## Ảnh kiểm tra do người dùng cung cấp

![T229 — các trạm tương thích với dòng xe](../screenshots/t229-vehicle-model-compatible-sites.png)

Copy nguyên byte từ ảnh clipboard người dùng cung cấp, không crop/chỉnh sửa. SHA-256: `e9248027a364e8185c869e6697c6c22ca8fcd99551799a950803345ea34a66ea`.

## Kiểm chứng sau rebase

- Rebase lên `cc8dbc9df34796f6fe375a6dcb56cb03a381f14e`; giải quyết query allowlist bằng cách giữ T228 và thêm T229, giữ tài liệu/schema T222/T228/booking/pricing.
- Node `24.22.1` có sẵn từ `backend-runtime`; không cài dependency. Backend và dashboard typecheck/build đều đạt. Vite chỉ cảnh báo annotation Zod/chunk lớn và output ngoài project root. Build output kiểm chứng nằm riêng trong `tmp`, không ghi đè runtime.
- Dashboard focused tests: **9/9 pass**, 2 files (catalog + detail).
- OpenAPI `0.24.0`: **1511 internal references**, **143 operation IDs** duy nhất; toàn bộ path của main ngoài vehicle-models và **206 schema không thuộc T229** giữ nguyên. Prefix migration không trùng.
- Migration T229 đổi riêng số file từ 0047 sang 0048 vì PR #366 đã dùng 0047; nội dung SQL giữ nguyên. DB kiểm thử mới riêng biệt; không migrate/reseed `t229_demo`. Xem cảnh báo runtime trong nhật ký 0048.
- Backend sau rebase: **50/50 pass**, 4 suites (T229, T228 admin customers, admin sessions, operator sessions) trên DB mới riêng biệt; toàn bộ migration gồm 0048 áp thành công. Harness đã dừng DB kiểm thử của chính nó. Bộ **58 backend tests** phía trên là bằng chứng lịch sử trước rebase, không phải lần chạy mới.
- Commit local để primary review; chưa push, chưa tạo/cập nhật PR. Không thay môi trường hay runtime đang chạy.
