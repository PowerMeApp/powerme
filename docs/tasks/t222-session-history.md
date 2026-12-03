# T222 — Danh sách phiên và lịch sử trạng thái

## Phạm vi và hợp đồng

Bản nền: `bfa6775879c7cf9472221bc39f6a429c75379e03`. T222 chỉ mở rộng API đọc; không thay đổi cách tính tiền, quyền thao tác, schema hoặc tạo lịch sử giả cho dữ liệu cũ.

- Operator bỏ `queue`: trả mọi phiên thuộc đúng trạm đang được gán, lọc status/payment_mode/charge_point_id/connector_id/from/to, phân trang SQL và tổng không bị giới hạn 500. `queue=unattributed|review` vẫn là hàng đợi quyết định cũ, chỉ nhận queue/page/page_size, giới hạn 500 dòng; ghép filter danh sách chung với queue trả 400.
- Admin: giữ q/page/page_size; thêm status/site_id/charge_point_id/connector_id/driver_id/payment_mode/from/to. Không có operator_id.
- Driver: giữ view/page/page_size; thêm from/to/site_id/vehicle_id, luôn giới hạn driver_id của token. Phiên đã có received_stopped_at không còn là active dù meter_stop_wh bị null.
- Lịch sử: GET `/api/{operator|admin|driver}/v1/sessions/{id}/status-history`, lọc from_status/to_status/event/from/to và phân trang. Kiểm owner/site trước query; phiên ngoài phạm vi và phiên không tồn tại cùng trả 404. Driver không nhận actor/note tự do.
- Admin detail có preview tối đa 100 dòng mỗi meter_values/pauses/reconciliation_records và *_total. Các route con cùng tên dùng dấu gạch ngang có filter và phân trang để đọc đầy đủ. Operator detail chưa có các mảng telemetry này.

Ngày danh sách lọc theo `received_started_at`; lịch sử theo occurred_at; telemetry theo received_at/paused_at/created_at. Khoảng `[from,to)` dùng thời điểm RFC 3339 có múi giờ, `T` và `Z` viết hoa, giây 00–59 và tối đa 3 chữ số phần giây. Năm đầu vào và năm sau khi quy về UTC đều trong 0001–9999. Khoảng đảo/rỗng, query lặp hoặc không biết trả 400. Các trang và count của mỗi collection dùng cùng câu SQL/snapshot; ba preview Admin là các lần đọc riêng, không cam kết một snapshot chung giữa ba mảng.

## Nghiên cứu trước khi hoàn thiện

Đã đọc mã và test SteVe tại commit `3fd8cda4722822214f744329bc48dba349456514` (tag steve-3.14.1):

- [TransactionRepositoryImpl.java](https://github.com/steve-community/steve/blob/3fd8cda4722822214f744329bc48dba349456514/src/main/java/de/rwth/idsg/steve/repository/impl/TransactionRepositoryImpl.java): getTransactions/getConditions áp cùng điều kiện charge box, connector, user, active/stopped và thời gian; getDetails xử lý giới hạn meter values của zombie transaction để không lấy lẫn phiên sau.
- [TransactionRepositoryImplIT.java](https://github.com/steve-community/steve/blob/3fd8cda4722822214f744329bc48dba349456514/src/test/java/de/rwth/idsg/steve/repository/impl/TransactionRepositoryImplIT.java): integration test getTransactions/getDetails và getDetailsForZombieTransactionDoesNotIncludeNextTransactionStartValue. Test list upstream chủ yếu kiểm truy vấn chạy được; T222 cần thêm ca filter, phân trang và phạm vi tenant.
- [LICENSE GPL-3.0](https://github.com/steve-community/steve/blob/3fd8cda4722822214f744329bc48dba349456514/LICENSE.txt).

So sánh: SteVe phù hợp tham khảo cách gom predicate ở repository và kiểm telemetry bằng DB thật; kiến trúc Java/Spring/jOOQ và mô hình EVSE khác Nest/PostgreSQL của PowerMe. PowerMe giữ thư viện sẵn có, SQL tham số hóa, danh sách cột cố định và CTE count/page. Không sao chép mã GPL, không thêm dependency hay chạy source bên ngoài. Cách viết riêng giảm chi phí bảo trì/giấy phép, còn offset paging có thể chậm ở trang rất sâu; chưa thêm index khi chưa có số đo. Yêu cầu scope operator theo trạm và driver owner được kiểm riêng trong PowerMe, không suy ra từ upstream.

## Audit mọi đường ghi trạng thái

Tìm cả raw SQL `UPDATE sessions`, Drizzle `.update(sessions)` và các lệnh insert lịch sử trong `apps/csms/src`. Không phát hiện đường đổi `sessions.status` cần bổ sung writer; giữ cơ chế hiện có, không thêm trigger thứ hai.

| Đường đi | Writer hiện có | Bằng chứng kiểm thử liên quan |
|---|---|---|
| StartTransaction, offline/live, pause/resume | sessions.service.ts: recordHistory/transition, cùng transaction với session | session-history.integration.test.ts: chuỗi liên tục, pause/resume, rollback khi ghi history thất bại |
| StopTransaction, reconcile, mẫu muộn | sessions.service.ts: recordHistory sau STOP_TRANSACTION và RECONCILE_OK/CONFLICT; transition cho LATE_SAMPLE_CONFLICT | session-history.integration.test.ts: orphaned reconcile, conflict, late sample và guard đã debit |
| Operator resolve | session-review.service.ts: update + OPERATOR_RESOLVED history trong transaction | be18-operator-resolve.integration.test.ts; fe12-operator-sessions.integration.test.ts |
| Operator assign/close | unattributed-session.service.ts: trace cùng transaction; đây là quyết định, giữ from_status = to_status | be24-unattributed.integration.test.ts; fe12-operator-sessions.integration.test.ts |
| Dừng app, hết hạn mức, RemoteStop rejected | driver-charging.service.ts: các update stopping/rollback kèm insert history | driver-charges.integration.test.ts; driver-sessions.integration.test.ts |
| Dừng bảo vệ RFID | rfid-credit-protection.ts: update stopping và insert history cùng transaction | rfid-credit-cutoff.integration.test.ts (test sẵn có; không thuộc lượt chạy T222 này) |
| Hard cap orphaned | session-timers.service.ts: STM + update + history + reconciliation cùng transaction | be18-hard-cap.integration.test.ts, gồm chạy lại không tạo event trùng |
| Start timeout trước StartTransaction | driver-charging.service.ts: expireStaleStarts ghi driver_charge_intent_events START_TIMEOUT | be18-hard-cap.integration.test.ts và driver-charges.integration.test.ts; chưa có sessions row nên không tạo status history giả |
| Recovery sau restart | charge-recovery.service.ts gọi lại writer của charging/timers/settlement; không có update status riêng | be18-hard-cap.integration.test.ts; driver-charges.integration.test.ts |

Các update khác chỉ ghi công tơ, tiền, payment_mode hoặc driver_id; không phải chuyển sessions.status. Các event cùng trạng thái như bằng chứng meter hoặc quyết định operator vẫn có ý nghĩa và không được deduplicate theo cặp from/to. Lịch sử append-only hiện có được dùng nguyên trạng.

## Kiểm chứng và giới hạn

Mốc lịch sử PR #370 tại `047ed2c`: build và typecheck CSMS, git diff --check đều qua. Hai YAML parse được; 540 reference nội bộ Driver và 1.241 reference Operator/Admin đều resolve; 44 và 123 operationId tương ứng không trùng. Kiểm ba chiều giữ nguyên mọi thay đổi T222 và nội dung main, ngoại trừ bump version Operator/Admin 0.21.0; Driver giữ 0.31.0. Toàn bộ 154 path và 242 schema ngoài T222 bằng main. Đây là kiểm cú pháp/reference, không thay thế một bộ validator OpenAPI đầy đủ.

Kết quả lịch sử trước rebase (DB PostgreSQL nhúng riêng, không staging):
- Lượt T222 ban đầu: 5 suites, 96/96 pass; log `E:/Project/PowerMe/.review/t222-api-96-raw.log`.
- Lượt mở rộng audit: 8 suites pass (136 test); 1 suite Driver bị chặn ở setup với 46 test fail do DB không rỗng. Hai suite driver-charges và driver-sessions cùng đọc MB03_TEST_DATABASE_URL, nên không được chạy gộp với cùng DB. Log `E:/Project/PowerMe/.review/t222-extended-raw.log` giữ nguyên lỗi này.
- Chạy riêng driver-sessions.integration.test.ts bằng --runTestsByPath, DB mới: 46/46 pass (4,194 s), không sửa guard. Log `E:/Project/PowerMe/.review/t222-driver-sessions-raw.log`. Không tuyên bố lượt gộp xanh.
- Kết quả cuối theo các suite chạy tách DB: **182/182 test pass** = 136 test ở 8 suite còn lại + 46 test Driver chạy riêng. Lượt T222 96 test trước đó có phần trùng, không cộng thêm vào 182.

Chưa smoke staging, chưa nối UI. Dữ liệu legacy không có history vẫn trả trang rỗng, không backfill suy đoán. T222 không biến intent chưa thành phiên thành sessions row.

Kiểm rebase PR #370 (03/12/2026): **125/125 test pass, 8/8 suites** bằng Node 24.22.1 và harness PostgreSQL nhúng riêng: 96 test API đọc T222 + 29 test ở t177-disable-enable, wf05-onboarding-http và qa23-charge-point-specs. Log: `E:/Project/PowerMe/.review/t222-pr370-rebase-tests.log`; kết quả Jest: `E:/Project/PowerMe/.review/t222-pr370-rebase-jest.json`. Không cộng lượt này vào 182 test lịch sử.

Rebase giữ cả phần T227 và T222 trong hợp đồng; block connector T227 giữ nguyên trước guard API chung. Main lúc kiểm thử là `bbd3dc0edc08d1b896e497abcd398cd680eceab6`; sau đó rebase tiếp lên `22c03da01dfbd6366b9684aad8c5358309a83bb9`, chỉ thêm nhãn test T214 ở ba file billing, không đổi mã runtime hoặc các suite đã chạy. Remote PR #370 trước rebase: `0b840984587a45ffb2bb7e0b00f94405e1724d36`, giữ làm exact force-with-lease. Tại thời điểm ghi lại lượt kiểm này, nhánh local đã commit qua rebase và đang chờ primary review.
