# Thiết kế CSDL mức vật lý — CSMS PowerMe

**Ngày:** 23/10/2026
**Task:** T11 / BE-06 — thiết kế CSDL mức vật lý
**Người chịu trách nhiệm:** Ngô Văn Minh Trí (WP2)
**Nguồn:** mô hình logic T10 (Ân, 20/10/2026) · state machine T12/T13 · ADR-0005, 0007, 0008, 0009, 0010, 0011, 0012 · `docs/PACKAGE-DIAGRAM-CSMS.md` (bảng → module chủ) · `apps/csms/lab/README.md` (định dạng trace)
**Sản phẩm:** `apps/csms/src/db/schema/*.ts` (Drizzle) · `apps/csms/drizzle/0000_init.sql` + `apps/csms/drizzle/0001_quyet-dinh-be-11.sql` + `apps/csms/drizzle/0002_tach-ket-noi-khoi-lifecycle.sql` + `apps/csms/drizzle/0003_billing-wf02.sql` + `apps/csms/drizzle/0015_billing-refunds-wf02.sql` (migration viết tay; các file khác xem từng dòng Cập nhật) · tài liệu này
**Cập nhật 02/01/2027 (0064, T259 phần K + B — WP5, ưu đãi phiên sạc, BR-P74):** `session_tariff_segments` thêm `plan_discount_milli_vnd`, `promo_discount_milli_vnd`; `charging_statements` thêm `driver_subscription_id` (FK, index), `plan_discount_vnd`, `promo_discount_vnd`; mặc định 0 / NULL, không backfill. Chi tiết: `docs/NHAT-KY-MIGRATION-0064.md`.

**Cập nhật 02/01/2027 (0063, T259 phần A — WP5, gói thành viên, BR-P72, BR-P73):** enum `credit_transaction_type` thêm `subscription_fee` (CHECK `credit_transactions_subscription_fee_check`: số âm, không kèm top-up / phiên / đặt chỗ); bốn bảng mới `subscription_plans`, `plan_benefits`, `driver_subscriptions`, `subscription_periods`; trigger `subscription_plan_immutable`, `plan_benefits_immutable` chặn sửa gói đã mở bán. Không seed, không đổi dữ liệu cũ. Mô tả: mục "T259 · Gói thành viên" ở cuối. Chi tiết: `docs/NHAT-KY-MIGRATION-0063.md`.

**Cập nhật 22/12/2026 (0061, T253 phần C — WP5, phí chiếm chỗ trừ vào ví, BR-P67):** enum `credit_transaction_type` thêm `idle_fee` (unique index một phần `credit_transactions_one_idle_fee_per_session`, CHECK `credit_transactions_idle_fee_check` bắt buộc `session_id`); `session_tariff_snapshots` thêm `delivery_ended_at`, `idle_ended_at`, `idle_end_reason`, `idle_debit_id` (FK `credit_transactions`, UNIQUE) cùng ba CHECK và index quét; phiên đã dừng trước 0061 chốt `before_rollout` 0 đồng. Chi tiết: `docs/NHAT-KY-MIGRATION-0061.md`.
**Cập nhật 21/12/2026 (0053, T251-C — WP5, đường cong sạc theo mẫu xe, BR-P79):** cột mới `vehicle_models.voltage_class` (400/800 V); bảng mới `vehicle_charge_curves` — mỗi dòng một điểm [SoC %, kW DC tối đa] của một mẫu xe, có cờ giả định và nguồn. Dữ liệu sinh từ `simulator/d1-hmi/vehicle-profiles.json` vào `demo/seed-app.sql` (`scripts/gen-vehicle-curves.mjs`), migration không nạp. `charge_point_models` RHDC120K-D1 200 → 250 A theo manual D1 V1.1 mục 1.4 (chỉ khi còn số gốc). `audit_vehicle_model_specs` ghi thêm `voltage_class`. Mô tả: §3.3 và mục "Đường cong sạc theo mẫu xe" ở cuối. Nhật ký: `docs/NHAT-KY-MIGRATION-0053.md`.

**Cập nhật 04/12/2026 (0051, T236 — WP5, che thông tin cá nhân tài xế):** bảng mới `pii_access_log` — mỗi lần Admin xem đầy đủ PII của một tài xế (`POST /admin/v1/users/{id}/pii-reveal`) một dòng, ghi cùng transaction với lúc đọc; chỉ lưu tên trường và lý do, không lưu giá trị. Không backfill, không đổi bảng cũ. Mô tả: §3.1. Nhật ký: `docs/NHAT-KY-MIGRATION-0051.md`.

**Cập nhật 04/12/2026 (0050, T233 — WP5, điều chỉnh credit có duyệt, lịch sử trạng thái thanh toán):** bảng mới `credit_adjustments` (enum mới `credit_adjustment_status`, `manual_adjustment_reason`) — Admin cộng / trừ credit thủ công, vượt ngưỡng chờ Admin khác duyệt, dòng sổ cái vẫn là `adjustment` / `manual` nối qua `credit_transaction_id`; bảng mới `payment_status_events` (enum mới `payment_status_event_kind`, `payment_status_event_source`) — mỗi chuyển `top_ups.status` / `refunds.status` một dòng. Không backfill, không đổi bảng cũ (CHECK của `credit_transactions` giữ nguyên). Mô tả: §3.6. Nhật ký: `docs/NHAT-KY-MIGRATION-0050.md`.

**Cập nhật 03/12/2026 (0044, T228 — WP5, state machine tài khoản):** bảng mới `user_status_events` (enum mới `user_status_event`) — lịch sử khoá / mở khoá / đóng tài khoản kèm người làm, lý do, thời điểm; bảng mới `account_closure_reviews` — việc CSKH khi Admin đóng tài khoản tài xế còn số dư (Billing Exceptions). Không backfill, không đổi bảng cũ. Mô tả: §3.1, §3.6. Nhật ký: `docs/NHAT-KY-MIGRATION-0044.md`.

**Cập nhật 01/12/2026 (0038, T151 — WP5, Admin sửa số tiền phiên):** enum `credit_adjustment_reason` thêm `session_correction`; `credit_transactions` thêm `created_by_user_id` (FK → `admins`), `note`, `idempotency_key` (UNIQUE), `points_reversed`, `points_not_reversed` (nullable). CHECK `credit_transactions_session_correction_check`: dòng `session_correction` đủ năm cột + `session_id` + `amount_vnd > 0`, dòng khác để cả năm cột NULL; CHECK độ dài ghi chú (10–500, đã trim), key (8–64), điểm ≥ 0; index các lần sửa theo phiên và FK người ghi. Không UPDATE dòng sổ nào. Nhật ký: `docs/NHAT-KY-MIGRATION-0038.md`.
**Cập nhật 29/11/2026 (0036, T162 — WP5, đóng tài khoản):** enum mới `credit_adjustment_reason` (`manual` · `closure_non_refundable` · `closure_waiver`) và cột `credit_transactions.adjustment_reason` (nullable); CHECK `credit_transactions_adjustment_reason_check` `(transaction_type = 'adjustment') = (adjustment_reason IS NOT NULL)`. Dòng `adjustment` có sẵn được gán `manual` (không code nghiệp vụ nào ghi `adjustment` trước 0036). Đóng tài khoản (D6) dựng lại số không hoàn được / số từ bỏ theo lý do, không theo thời điểm. Nhật ký: `docs/NHAT-KY-MIGRATION-0036.md`.
**Cập nhật 27/11/2026 (0032, hoàn tiền thủ công — WP5):** cột mới `refunds.failure_reason text` (CHECK `refunds_failure_reason_check`: `failed` ⇒ có lý do; `refunds_failure_reason_length_check`: 1–1000 ký tự; dòng `failed` có sẵn được điền từ `last_error_message`); bỏ `refunds_next_attempt_check` và DEFAULT `now()` của `refunds.next_attempt_at` (không còn worker refund). `done` từ nay = Admin đã nhập mã hoàn của cổng merchant. Cột của luồng gửi tự động cũ giữ, không ghi. Nhật ký: `docs/NHAT-KY-MIGRATION-0032.md`.
**Cập nhật 24/11/2026 (T32 Phần 9a, chỉ tài liệu):** ghi rõ `refunds.status = 'done'` = VNPay đã nhận yêu cầu hoàn, không có nghĩa tiền đã về tài khoản tài xế.
**Cập nhật 23/11/2026 (0028, T32 Phần 9a — WP5, hoàn tiền):** cột mới `refunds.confirmed_via_query boolean NOT NULL DEFAULT false` (refund `done` nhờ querydr thấy lệnh hoàn, không có mã lệnh hoàn); `refunds_gateway_refund_no_check` nới thành `status <> 'done' OR gateway_refund_no IS NOT NULL OR confirmed_via_query`; CHECK mới `refunds_confirmed_via_query_check`. Nhật ký: `docs/NHAT-KY-MIGRATION-0028.md`.
**Cập nhật 19/11/2026 (0027, T32 Phần 8c — WP5, việc nền theo lease):** cột mới `unfinished_claims integer NOT NULL DEFAULT 0` (CHECK `<bảng>_unfinished_claims_check` `>= 0`) trên `top_ups`, `e_invoices`, `invoice_adjustments`, `refunds`: số lần giữ chỗ liên tiếp chưa ra kết quả (`claimDue` tăng, tx2 commit đặt về 0; vượt 5 thì bảng chuyển dòng sang trạng thái cần Admin xem). Enum `top_up_exception_kind` thêm `retry_exhausted`; CHECK `top_ups_exception_kind_status_check` cho `retry_exhausted` đi với `expired`. COMMENT `top_ups.next_attempt_at` theo lịch querydr mới (2/15/30/45/60, + 75 khi RC 94). File có hai transaction (enum commit trước). Nhật ký: `docs/NHAT-KY-MIGRATION-0027.md`.

**Cập nhật 17/11/2026 (0025, T32 Phần 7 — WP5, hoá đơn điện tử):** `e_invoices` thêm `vat_rate smallint NOT NULL` (không DEFAULT; CHECK `e_invoices_vat_rate_check` `IN (0, 5, 8, 10)`): thuế suất GTGT đã dùng, theo thời điểm thu tiền (`top_ups.completed_at`: 8 trước 2027-01-01 00:00 giờ Việt Nam, 10 từ mốc đó). Dòng có sẵn được backfill theo cùng quy tắc. Hoá đơn điều chỉnh (Phần 9) dùng cột này. Nhật ký: `docs/NHAT-KY-MIGRATION-0025.md`.

**Cập nhật 16/11/2026 (0023, T134 — quyết định D-I ngày 14/11, BR-P02):** `sessions.priced_clock` nhận thêm `cp_offset` (giờ trụ cộng độ lệch đo được), `reconciliation_record_type` thêm `tariff_clock_offset` và `tariff_boundary_interpolated` (17/11: số đo tại biên khung giá được nội suy thay vì giữ phiên), `charge_tariff_boundary_evidence.pricing_clock` nhận thêm `cp_offset`. Không đổi dòng nào. Nhật ký: `docs/NHAT-KY-MIGRATION-0023.md`; nhật ký của 0020 (T101, viết bổ sung): `docs/NHAT-KY-MIGRATION-0020.md`.

**Cập nhật 16/11/2026 (0024, T32 Phần 8b bổ sung — WP5, lần trả mâu thuẫn):** bảng mới `top_up_payment_conflicts` (enum mới `top_up_payment_conflict_reason` = `extra_payment` · `amount_differs`, `payment_result_source` = `ipn` · `querydr` · `recheck`): mỗi lần trả thành công mâu thuẫn với kết quả đã ghi trên top-up một dòng; UNIQUE `(top_up_id, gateway_transaction_no)`; CHECK `amount_vnd >= 0`, `reviewed_at` ⇔ `reviewed_by` (→ `admins`), đã xem thì `review_note` không rỗng; index `reviewed_by` (A5) và partial `(created_at) WHERE reviewed_at IS NULL`. Không đụng `top_ups`. Số 0023 để cho T134. Nhật ký: `docs/NHAT-KY-MIGRATION-0024.md`.

**Cập nhật 13/11/2026 (0021, T32 Phần 6 — WP5, IPN VNPay):** CHECK `top_ups_late_payment_status_check` nới thành `late_gateway_ref IS NULL OR status <> 'pending'` — khoản trễ (thanh toán thành công có `vnp_TransactionNo` khác khoản đã ghi) nhận trên mọi trạng thái trừ `pending`, gồm cả lần trả thứ hai cho top-up `credited` / `refunded` (T116); COMMENT `late_*` (`late_gateway_ref` = `vnp_TransactionNo`, `late_paid_at` = `vnp_PayDate` hoặc lúc nhận IPN; bỏ cửa sổ 1 giờ). Cột mới `top_ups.next_attempt_at` (nullable, lịch querydr T127; backfill pending = `expires_at + 2 phút`) + partial index `top_ups_pending_next_attempt_idx (next_attempt_at) WHERE status = 'pending'` (đề xuất, Trí review). Enum mới `top_up_exception_kind` (`unresolved_04`, `unresolved_07`, `loyalty_error`) + cột `top_ups.exception_kind`, `exception_reviewed_at` + CHECK `top_ups_exception_reviewed_check`, `top_ups_exception_kind_status_check`. Partial UNIQUE `loyalty_transactions_one_adjust_per_top_up` (tiền kiểm dừng migrate nếu dữ liệu cũ có top-up > 1 dòng `adjust`). COMMENT `credit_accounts.closure_refunded_at` theo D1 (09/11) và `top_ups.completed_at` (lúc rời `pending`). Nhật ký: `docs/NHAT-KY-MIGRATION-0021.md`.

**Cập nhật 12/11/2026 (0019, T32 Phần 5 — WP5, tạo top-up VNPay):** `top_ups.idempotency_key` UNIQUE **theo tài khoản** `(credit_account_id, idempotency_key)` (`top_ups_account_idempotency_key_key`, thay UNIQUE một cột `top_ups_idempotency_key_key` của 0000) và nới `varchar(64)` → `varchar(100)` (hợp đồng 8–100 ký tự); bỏ index một cột `top_ups_credit_account_id_idx` (UNIQUE mới có cột đầu `credit_account_id` nên phủ FK — test A5 trả 0 hàng); cột mới `request_hash varchar(64)` nullable (NULL = dòng không tạo qua API); partial UNIQUE `top_ups_one_pending_per_account_key ON (credit_account_id) WHERE status = 'pending'` (mỗi tài khoản tối đa một top-up pending, D2). Tiền kiểm dừng migrate nếu dữ liệu cũ có tài khoản > 1 pending. Nhật ký: `docs/NHAT-KY-MIGRATION-0019.md`.
**Cập nhật 10/11/2026 (0016, BE-23 / T110 — quyết định T109 của Ân, 09/11):** bỏ thẻ RFID ví. `rfid_card_kind` còn `online` · `free_vend` (bỏ `wallet`), `payment_mode` còn `csms_billed` · `unattributed` (bỏ `station_wallet`). Dữ liệu cũ: thẻ `wallet` → `online` (giữ `driver_id`, `status`; chưa gắn tài xế thì `Authorize` trả `Invalid` theo BE-19), phiên `station_wallet` → `unattributed` (giữ `origin`, `id_tag`, `rfid_card_id`, `driver_id`, meter, đối soát). Hai enum tạo lại như 0009; không cột / CHECK / index / default nào khác phụ thuộc. `session_origin` không đổi (không có `rfid_wallet` trong DB). Nhật ký: `docs/NHAT-KY-MIGRATION-0016.md`.
**Cập nhật 04/11/2026 (đợt 2, 0014, BE-16):** C1 — 48 cột mã/định danh chuẩn đổi `text` → `varchar(n)` theo độ dài thật (nguồn từng độ dài: OCPP, RFC 5321, E.164, mã số thuế, VNPay, code, hoặc giả định [A] của Ân); văn bản tự do (tên, địa chỉ, mô tả, ghi chú, lý do, băm) giữ `text`; hai CHECK `char_length ≤ 20` (`rfid_cards.card_identifier`, `driver_charge_intents.id_tag`) được thay bằng chính kiểu `varchar(20)`. C2 — thêm 7 cột `created_at` và 19 cột `updated_at` (`NOT NULL DEFAULT now()`) cho 21 bảng còn thiếu; quy ước: mọi UPDATE thô phải đặt `updated_at = now()` (test quét mã nguồn), `db.update()` của Drizzle tự đặt qua `$onUpdate`. Chi tiết: `docs/NHAT-KY-ERD-ALIGNMENT.md` mục 6.
**Cập nhật 04/11/2026 (0010–0012, BE-16 — đồng bộ Physical ERD v1.0):** thêm bảng `admins`; `sessions.reservation_id` và `credit_transactions.reservation_id` (UNIQUE; enum `reservation_fee`); 20 index cho FK chưa có index; bỏ FK dư `sessions_charge_point_id_fkey`; quy tắc `ON DELETE` theo loại quan hệ (mục 4.4); `reconciliation_records.reviewed_by` trỏ `operator_staff`. Nhật ký + cách kiểm: `docs/NHAT-KY-ERD-ALIGNMENT.md`. Chưa làm ở đợt này: B1, B3, B4, B5 (C1, C2 làm ở đợt 2 — 0014).
**Cập nhật 04/11/2026 (0015, T32 — WP5, hoàn tiền và lịch quét billing):** bảng mới `refunds` (enum mới `refund_kind`, `refund_status`; STM-10; `requested_by` → `admins`); `invoice_adjustments` thêm `refund_id`, `status`, `attempt_count`, `last_error_*`, `next_attempt_at`, `provider_adjustment_no`, `issued_at` thành nullable; `e_invoices` thêm `next_attempt_at` (backfill cho hoá đơn `requested`/`failed`); index quét `(status, next_attempt_at)` và `top_ups (status, expires_at)`; **B5:** bỏ `top_ups.refunded_by` cùng hai CHECK của nó (Admin quyết định hoàn nằm ở `refunds.requested_by`). `closure_refunded_at`, `late_refunded_at` đổi nghĩa thành lúc refund tương ứng `done`. Nhật ký: `docs/NHAT-KY-MIGRATION-0015.md`.
**Cập nhật 01/11/2026 (0009):** bỏ giá trị `free` của `payment_mode` theo quyết định của Trí; free vend → `unattributed`, phân biệt với thẻ lạ qua `origin = free_vend` và không có `unknown_id_tag`. Enum được tạo lại còn ba giá trị.

**Cập nhật 25/10/2026 (BE-11):** áp migration 0001 — `payment_mode` có `unattributed`, đổi `pillar_timestamp` → `cp_timestamp`, thêm bảng `remote_commands` và `session_status_history`, cột `orphaned_at` / `replayed` / `epoch`, `reconciliation_record_type` có `conflict` + `late_sample`. Nhật ký từng thay đổi và cách kiểm: `docs/NHAT-KY-MIGRATION-0001.md`.
**Cập nhật 26/10/2026 (T61, ADR-0016 D-C):** áp migration 0002 — `charge_points` có thêm `is_online boolean not null default false` và `online_changed_at timestamptz null`; `lifecycle` chỉ còn nghĩa hành chính, giá trị enum `offline` thành **legacy** (không còn được ghi; hàng cũ được backfill sang `in_service` + `is_online=false`). `last_message_at` đóng vai `last_seen_at` của ADR-0016 nên **không thêm cột trùng**.
**Cập nhật 27/10/2026 (T73, LERD-1 v0.4):** áp migration 0003 — thuộc tính billing WF-02: `top_ups` thêm `gateway_transaction_no`, `points_redeemed`, `expires_at` (NOT NULL, hàng cũ backfill `created_at + 15 phút`), `refunded_at`, `refunded_by`, `late_gateway_ref` (UNIQUE), `late_paid_at`, `late_amount_vnd`, `late_refunded_at`; `top_ups.gateway_reference` **đổi nghĩa** thành `vnp_TxnRef` (do CSMS sinh) và thành NOT NULL; `e_invoices` thêm `last_error_kind` (enum mới `e_invoice_error_kind`), `last_error_message`, `last_attempt_at`; `credit_accounts` thêm `closed_at`, `closure_refunded_at`; UNIQUE sổ cái theo top-up đổi thành `(top_up_id, transaction_type)`; `loyalty_transaction_type` thêm `restore`; 12 CHECK mới và UNIQUE partial `gateway_transaction_no` (trong đó 4 ràng buộc Trí duyệt bổ sung 27/10/2026 trên PR #60). Không làm ở DB: cửa sổ trả muộn 1 giờ (service kiểm, tham số cấu hình) và `refund_status` (Planned). Mỗi ràng buộc kèm use case: mục 4 và `docs/NHAT-KY-MIGRATION-0003.md` mục 2.

**Cập nhật 27/10/2026 (WP3 T72):** bổ sung mục 4.3 về trigger quyết toán phiên, thử lại và ranh giới lỗi; giữ nguyên tác giả cùng số liệu lịch sử sau 0003.

> Nguồn sự thật về cấu trúc DB là **migration SQL viết tay** (ADR-0008). Schema Drizzle phải khớp từng cột với SQL — mục 8 ghi cách đối chiếu đã chạy.

---

## 1. Quy ước áp dụng cho mọi bảng

| Quy ước | Giá trị | Nguồn |
|---|---|---|
| Khoá chính | `id bigint GENERATED ALWAYS AS IDENTITY`; bảng mở rộng của `users` dùng `user_id` làm PK/FK | T11 |
| Business key của ERD | `UNIQUE` riêng, không làm PK | T11 |
| Tên bảng / cột | `snake_case`, số nhiều cho bảng | T11 |
| Thời gian | `timestamptz`, lưu UTC | ADR-0009 |
| Mã / định danh chuẩn | `varchar(n)` theo độ dài thật (0014); văn bản tự do là `text` | hướng dẫn ERD §9.1, Ân |
| Kiểm toán | `created_at` (hoặc thời điểm sự kiện) và `updated_at` cho bảng có dòng đổi sau khi tạo; UPDATE thô phải tự đặt `updated_at = now()` | hướng dẫn ERD §9.1, Ân; 0014 |
| Hai đồng hồ | bảng nhận dữ liệu từ trụ có cả `cp_timestamp` (đồng hồ trụ, **không tin**; trước 0001 `connector_status_events` gọi là `pillar_timestamp`) lẫn `received_at` (đồng hồ CSMS, **tin**) | ADR-0009 |
| Điện năng | Wh, `bigint` | ADR-0009 |
| Tiền | VND, `bigint` | ADR-0009 |
| Enum | `CREATE TYPE ... AS ENUM` qua `pgEnum` của Drizzle; giá trị khớp T12/T13 | T11 |
| Cột dẫn xuất (`/x` trong ERD) | cột thường, **cập nhật cùng transaction với dòng ledger** | T10 §5.6 |
| Partition | `meter_values`, `ocpp_message_log` — `PARTITION BY RANGE (received_at)` theo tháng, tạo sẵn 2026-10 → 2027-01 + `DEFAULT` | ADR-0007 |

**Số liệu sau migration 0014 (đợt 2):** cột 391 → **417** (+26 cột kiểm toán; 391 gồm `ocpp_message_log.validation_error` của BE-07 #82), ràng buộc 231 → **229** và CHECK 58 → **56** (bỏ 2 CHECK `char_length ≤ 20`); bảng 43, FK 82, index 152, enum 30 không đổi.

**Số liệu sau migration 0012 (04/11/2026)** — đếm bằng truy vấn trên Postgres 17 beta nhúng đã áp 0000 → 0012, cùng cách đếm ở đoạn dưới, so với trạng thái 0009 (trước BE-16): **43 bảng** (42 → 43, thêm `admins`; +10 partition con), **390 cột** (387 → 390: `admins.user_id`, `sessions.reservation_id`, `credit_transactions.reservation_id`), **231 ràng buộc PK/UNIQUE/FK/CHECK** (225 → 231), trong đó **82 FK** (80 → 82: +`admins`, +2 `reservation_id`, −`sessions_charge_point_id_fkey`) và **58 CHECK** (57 → 58: `credit_transactions_reservation_fee_check`), **152 index** (129 → 152: 20 index A5, 2 UNIQUE `reservation_id`, PK `admins`), **15 index partial** (không đổi), **30 enum / 120 giá trị** (119 → 120: `reservation_fee`). Quy tắc xoá của 82 FK: 7 `CASCADE`, 7 `RESTRICT`, 68 thường (`NO ACTION`) — trước đó 2 / 1 / 77.

Số liệu sau migration 0003 (**đếm bằng truy vấn trên Postgres thật đã áp 0000 → 0003**, không đếm trên văn bản): **34 bảng** (+10 partition con của `meter_values`, `ocpp_message_log`), **30 enum** (120 giá trị), **102 index** (kể cả index do PK/UNIQUE tạo, trong đó 10 partial), **39 CHECK**, **54 FK**, **311 cột**, 5 sequence cho số nghiệp vụ, 2 trigger append-only (`ocpp_message_log`, `session_status_history`).

Cách đếm (bỏ partition con và bảng theo dõi `_migrations`): bảng = `pg_class` có `relkind IN ('r','p')` và `NOT relispartition`; index = `pg_indexes`; partial index = `pg_index.indpred IS NOT NULL`; **CHECK = `pg_constraint` với `contype = 'c'`** (không tính NOT NULL — Postgres 17 không lưu NOT NULL ở đây, Postgres 18 lưu với `contype = 'n'` nên phải loại); enum = `count(DISTINCT enumtypid)` của `pg_enum`; sequence nghiệp vụ = `relkind = 'S'` không phải sequence của cột identity. Số cũ sau 0000 (32 / 28 / 94 / 7 / 24) tái hiện đúng bằng cùng truy vấn; 0001 cộng 2 bảng, 1 enum, 6 index (2 partial), 3 CHECK, 3 FK, 25 cột, 1 trigger; **0002 chỉ cộng 2 cột** (`is_online`, `online_changed_at`: 295 → 297; các số còn lại không đổi — đếm lại bằng đúng truy vấn ở cả trạng thái 0001 và 0002). **0003** cộng 1 enum (`e_invoice_error_kind`) và 3 giá trị enum (`restore`, `transient`, `data`: 117 → 120), 14 cột (297 → 311), 12 CHECK (27 → 39), 1 FK (`top_ups.refunded_by`), 2 index (UNIQUE `late_gateway_ref`, UNIQUE partial `gateway_transaction_no`: 9 → 10 partial; index partial ledger được thay, không cộng) — đếm bằng cùng truy vấn ở trạng thái 0002 (tái hiện 34/29/117/100/9/27/53/297) và 0003.

Sau **0015** (đếm 04/11/2026, Postgres 16.4, cùng truy vấn; trạng thái 0012 tái hiện đúng số của `NHAT-KY-ERD-ALIGNMENT.md`: 43 bảng, 30 enum (120), 152 index (15 partial), 58 CHECK, 82 FK, 390 cột; 0013 của BE-07 cộng 1 cột → 391; 0014 đợt 2 → 417 cột, 56 CHECK): **44 bảng, 32 enum (126 giá trị), 163 index (16 partial), 66 CHECK, 84 FK, 442 cột**. 0015 cộng 1 bảng (`refunds`), 2 enum (6 giá trị), 11 index (1 partial: `refunds_one_per_top_up_and_kind`), 12 CHECK và bỏ 2 (`top_ups_refunded_by_check`, `top_ups_refunded_by_required_check`), 3 FK và bỏ 1 (`top_ups_refunded_by_fkey`), 26 cột và bỏ 1 (`top_ups.refunded_by`); sequence nghiệp vụ vẫn 5.

Sau **0016** (đếm 10/11/2026, Postgres 17 beta nhúng, cùng truy vấn; trạng thái 0015 tái hiện đúng 44 / 32 (126) / 163 (16) / 66 / 84 / 442): **44 bảng, 32 enum (124 giá trị), 163 index (16 partial), 66 CHECK, 84 FK, 442 cột**. 0016 chỉ bỏ 2 giá trị enum (`payment_mode.station_wallet`, `rfid_card_kind.wallet`: 126 → 124); không đổi bảng, cột, index, CHECK hay FK.

Sau **0019** (đếm 12/11/2026, Postgres 16.4, cùng truy vấn, trên DB dựng từ 0000 → 0018 rồi áp 0019; trạng thái 0017 tái hiện đúng 44 / 32 (124) / 163 (16) / 66 / 84 / 442 — 0017 của BE-30 đổi index thường `users_phone_number_idx` thành UNIQUE, không đổi số; trạng thái 0018 của BE-34 là 44 / 32 (124) / 163 (17) / 67 / 84 / 443: thêm `vehicles.removed_at`, CHECK `vehicles_removed_not_default`, và thay UNIQUE `vehicles_plate_number_key` bằng unique index biểu thức partial `vehicles_plate_key_active`): **44 bảng, 32 enum (124 giá trị), 163 index (18 partial), 67 CHECK, 84 FK, 444 cột**. 0019 bỏ 2 index (`top_ups_idempotency_key_key`, `top_ups_credit_account_id_idx`) và thêm 2 (`top_ups_account_idempotency_key_key`, partial `top_ups_one_pending_per_account_key`), cộng 1 cột (`top_ups.request_hash`).

Sau **0021** (đếm 13/11/2026, Postgres 16.4, cùng truy vấn, trên DB dựng từ 0000 → 0020 rồi áp 0021; trạng thái 0020 của T101 là 44 / 32 (125) / 163 (18) / 69 / 84 / 447): **44 bảng, 33 enum (128 giá trị), 165 index (20 partial), 71 CHECK, 84 FK, 450 cột**. 0021 cộng enum `top_up_exception_kind` (3 giá trị), 2 index partial (`top_ups_pending_next_attempt_idx`, UNIQUE `loyalty_transactions_one_adjust_per_top_up`), 2 CHECK (`top_ups_exception_reviewed_check`, `top_ups_exception_kind_status_check`; `top_ups_late_payment_status_check` thay tại chỗ), 3 cột của `top_ups` (`next_attempt_at`, `exception_kind`, `exception_reviewed_at`).

---

## 2. Ánh xạ Conceptual → Logical → Physical

Trả lời T10 §2: tên bảng thật, module chủ theo `PACKAGE-DIAGRAM-CSMS.md`.

### LERD-1 Charging & Billing

| Conceptual | Logical (Ân) | Physical (bảng thật) | Module chủ | Ghi chú |
|---|---|---|---|---|
| Người dùng | User | `users` | users | một bảng, cột `role` |
| Tài xế | Driver | `drivers` | users | mở rộng, PK = `user_id` |
| Mẫu xe | VehicleModel | `vehicle_models` | sessions | |
| Xe | Vehicle | `vehicles` | sessions | |
| Thẻ RFID | RfidCard | `rfid_cards` | users (sổ thẻ) | ADR-0012 gọi là `id_tags` |
| Súng sạc | Connector | `connectors` | stations | |
| Phiên sạc | ChargingSession | `sessions` | sessions | package diagram gọi `transactions` — xem mục 7 |
| Tạm dừng | SessionPause | `session_pauses` | sessions | bảng thật |
| Mẫu đo | MeterReading | `meter_values` | sessions | partition |
| Khung giá | TariffPeriod | `tariff_periods` | tariffs (WP5) | |
| Đoạn tính giá | SessionTariffSegment | `session_tariff_segments` | tariffs (WP5) | |
| Khuyến mãi | Promotion | `promotions` | tariffs (WP5) | |
| Bản ghi đối soát | ReconciliationRecord | `reconciliation_records` | reconciliation | |
| Ví tín dụng | CreditAccount | `credit_accounts` | billing (WP5) | |
| Sổ cái ví | CreditTransaction | `credit_transactions` | billing (WP5) | |
| Nạp ví | TopUp | `top_ups` | billing (WP5) | |
| Hoá đơn điện tử | EInvoice | `e_invoices` | billing (WP5) | |
| Điều chỉnh hoá đơn | InvoiceAdjustment | `invoice_adjustments` | billing (WP5) | |
| Tài khoản điểm | LoyaltyAccount | `loyalty_accounts` | billing (WP5) | |
| Sổ cái điểm | LoyaltyTransaction | `loyalty_transactions` | billing (WP5) | |

### LERD-2 Operations & Administration

| Conceptual | Logical (Ân) | Physical (bảng thật) | Module chủ | Ghi chú |
|---|---|---|---|---|
| Nhân viên vận hành | OperatorStaff | `operator_staff` | users | mở rộng, PK = `user_id` |
| Quản trị viên | Admin | `admins` | users | bảng mở rộng của `users` (ISA, một bảng mỗi subtype) từ 0011 — trước đó **không tạo bảng**, chỉ `users.role = 'admin'` |
| Đơn vị vận hành | Operator | `operators` | stations | |
| Trạm | Site | `sites` | stations | |
| Lịch sử trạng thái trạm | SiteStatusEvent | `site_status_events` | stations | 0047 / T224, chỉ thêm |
| Trụ sạc | ChargePoint    | `charge_points` | stations | |
| Sự kiện trạng thái súng | ConnectorStatusEvent | `connector_status_events` | stations | |
| Sự cố | FaultEvent | `fault_events` | stations | |
| Báo lỗi của tài xế | FaultReport | `fault_reports` | stations | |
| Phiếu bảo trì «Should» | MaintenanceTicket | `maintenance_tickets` | stations | tạo tối thiểu |
| Mẫu chính sách «Should» | PolicyTemplate | `policy_templates` | users | tạo tối thiểu |
| Đặt chỗ «Should» | Reservation | `reservations` | stations | tạo tối thiểu |

### Bảng kỹ thuật — chỉ có ở mức vật lý

| Bảng | Module chủ | Vì sao có |
|---|---|---|
| `ocpp_message_log` | ocpp-gateway | nhật ký frame append-only, ghi trước handler (ADR-0005) |
| `charge_point_connections` | stations | epoch kết nối — nền phát hiện phát lại (EXP-01) |
| `remote_commands` | ocpp-gateway | lệnh CSMS → trụ bất đồng bộ (`202 + commandId`), migration 0001 (BM02 F08) |
| `session_status_history` | sessions | lịch sử chuyển trạng thái phiên, append-only, migration 0001 (BM02 F13) |
| `charge_point_offline_auth_checks` | stations (ghi bởi ocpp-gateway) | kết quả kiểm authorize offline sau mỗi BootNotification, append-only, migration 0030 (T150, BR-P52) |
| `driver_refresh_revocations` | users (ghi bởi Driver API) | refresh token đã thu hồi khi tài xế "đăng xuất thiết bị này", append-only, migration 0033 (BE-49, UC-ACC-05) |
| `charge_point_models` | stations | danh mục model trụ theo tài liệu nhà sản xuất (Ruihua D1, YJ-EU); admin chọn khi đăng ký, onboard sinh súng theo model, migration 0034 (QA-17); súng theo thứ tự, thông số thêm, ẩn/hiện: 0039 (T173) |
| `session_ev_charging_needs` | sessions (ghi bởi ocpp-gateway) | thông số pin xe trụ DC báo qua DataTransfer `vn.powerme.evinfo` (DCChargingParameters của OCPP 2.0.1), một dòng mỗi phiên, bản sau ghi đè; Driver API dùng cho `ev_info` / `ev_fit`, migration 0035 (QA-18, ADR-0022) |
| `vehicle_charge_curves` | sessions | đường cong SoC → kW DC tối đa theo mẫu xe, sinh từ `simulator/d1-hmi/vehicle-profiles.json` vào seed (BR-P79, T251-C), migration 0053 |

---

## 3. Mô tả từng bảng

Định dạng: mục đích · cột quan trọng · khoá/ràng buộc · partition nếu có. Cột `created_at`/`updated_at` có ở hầu hết bảng và không nhắc lại.

### 3.1. Module `users`

**`users`** — mọi người dùng, phân biệt bằng `role` (`driver` · `operator_staff` · `admin`).
Cột: `email` (BK), `full_name`, `phone_number`, `role`, `account_status` (`active` · `suspended` · `closed`), `password_hash` (argon2, null nếu chưa đặt), `token_version` (0033 / BE-49: `integer NOT NULL DEFAULT 0`, CHECK `users_token_version_check` ≥ 0; tăng khi tài xế "đăng xuất mọi thiết bị", token Driver API có claim `ver` khác bị từ chối).
Khoá: PK `id`; UNIQUE `email`; UNIQUE `phone_number` (`users_phone_number_key`, từ 0017 / BE-30 — thay index thường; NULL không đụng nhau; giá trị E.164 do Driver API chuẩn hoá).

**`drivers`** — mở rộng của `users` khi `role = driver`. Chỉ tồn tại vì Driver có thuộc tính riêng.
Cột: `user_id` (PK, FK → `users`, `ON DELETE CASCADE`), `consent_version`, `consent_given_at`.
Mọi FK "tới tài xế" trong schema trỏ vào `drivers.user_id`, không trỏ `users.id` — DB tự chặn việc gán phiên/xe/ví cho một tài khoản không phải tài xế.

**`admins`** (0011) — mở rộng của `users` khi `role = admin`; hoàn tất ISA (mỗi subtype một bảng). Không có thuộc tính riêng.
Cột: `user_id` (PK, FK → `users`, `ON DELETE CASCADE`). Migration backfill từ `users.role = 'admin'`. **Quy ước:** mọi nơi tạo user admin phải chèn thêm một dòng `admins` cùng transaction (hiện chỉ test và công cụ seed ngoài repo; `demo/seed.sql` không tạo admin). Lý do tồn tại: FK "chỉ Admin" (vd `policy_templates.created_by`, B1 — Nghĩa, chưa làm) có đích thật thay vì dựa vào `role`. `policy_templates.created_by` vẫn → `users` cho tới khi B1 xong.

**`operator_staff`** — mở rộng của `users` khi `role = operator_staff`.
Cột: `user_id` (PK, FK → `users`), `operator_id` (FK → `operators`), `staff_role` (`manager` · `technician`; **không dùng** từ 0060 / ADR-0035, mặc định `manager`), `site_id` (FK → `sites`, null được; 0041 / T209).
UNIQUE `operator_staff_site_id_key (site_id)` (0041, BR-P58): một trạm tối đa một tài khoản Operator; NULL = chưa giao trạm (nhiều NULL được), tài khoản đó bị 403 `site_not_assigned` ở operator API. Trạm phải thuộc `operator_id` của tài khoản: Admin API giữ (giao trạm thì `operator_id` theo đơn vị của trạm), DB không có CHECK. Nhật ký: `docs/NHAT-KY-MIGRATION-0041.md`.
Các FK "người xử lý" (`fault_events.acknowledged_by`, `fault_reports.cleared_by`, `maintenance_tickets.assigned_to`) trỏ vào đây.

**`driver_refresh_revocations`** (0033 / BE-49) — refresh token bị thu hồi khi tài xế đăng xuất một thiết bị. Mỗi lần đăng nhập là một phiên thiết bị: `jti` của refresh token, chép vào claim `sid` của access token; Driver API từ chối token có `jti`/`sid` nằm ở bảng này.
Cột: `jti` (PK, `uuid`), `user_id` (FK → `drivers`, FK thường), `revoked_at`, `expires_at` (= `exp` của refresh token; quá mốc này dòng vô hại, có thể dọn).
Khoá: PK `jti`; index `driver_refresh_revocations_user_id_idx` cho FK. Chỉ ghi thêm (`ON CONFLICT DO NOTHING` khi đăng xuất lại).

**`user_status_events`** (0044 / T228) — lịch sử trạng thái tài khoản: mỗi chuyển `users.account_status` một dòng, ghi cùng transaction bởi state machine tài khoản (`users/account-state-machine.ts`, chỗ duy nhất đổi `account_status`). Chỉ thêm.
Cột: `user_id` (FK → `users`), `from_status` / `to_status` (`user_account_status`, CHECK khác nhau), `event` (enum `user_status_event`: `lock` · `unlock` · `self_close` · `admin_close`), `actor_user_id` (FK → `users`: Admin, hoặc chính tài xế khi `self_close`), `reason` (`text NOT NULL`, CHECK không rỗng: ghi chú Admin nhập hoặc `driver_self_close`), `created_at`.
Index `(user_id, created_at)` (route `GET /admin/v1/users/{id}/status-events`), `(actor_user_id)` (A5). Không backfill (lý do khoá cũ chỉ có trong log). Nhật ký: `docs/NHAT-KY-MIGRATION-0044.md`.

**`pii_access_log`** (0051 / T236) — nhật ký Admin xem đầy đủ thông tin cá nhân tài xế. Mọi route Operator / Admin khác trả bản che (`users/pii-mask.ts`); `operator-api/admin-pii.ts` ghi một dòng **cùng transaction** với lúc đọc rồi mới trả giá trị. Chỉ thêm (không `updated_at`, code không UPDATE / DELETE); không lưu giá trị PII.
Cột: `admin_user_id` (FK → `users`, Admin xem), `driver_user_id` (FK → `users`, tài xế bị xem), `fields` (`text[] NOT NULL`, CHECK khác rỗng và là tập con của `full_name` · `email` · `phone_number` · `plate_numbers` · `rfid_uids`; route chặn trường lặp), `reason` (`text NOT NULL`, CHECK `char_length(btrim(reason))` 10–500), `created_at`.
Index `(admin_user_id)` (A5), `(driver_user_id, created_at DESC)` (A5 + route `GET /admin/v1/users/{id}/pii-access-log`, mới nhất trước). FK NO ACTION (C3). Nhật ký: `docs/NHAT-KY-MIGRATION-0051.md`.

### 3.2. Module `stations`

**`operators`** — đơn vị vận hành. Cột: `tax_code` (BK), `legal_name`, `address`, `status`. UNIQUE `tax_code`.

**`sites`** — trạm/địa điểm của operator. Cột: `site_code` (BK), `operator_id` (FK), `site_name`, `address`, `latitude`/`longitude` `numeric(9,6)`, `status` (`text` CHECK `active` · `suspended`, NOT NULL DEFAULT `active`; 0042 / T220, lịch sử đổi ở `site_status_events` 0047 / T224). UNIQUE `site_code`. Trạm không bị xoá; tạm ngừng không đổi vòng đời trụ.

**`site_status_events`** (0047 / T224) — lịch sử Hoạt động / Tạm ngừng của trạm, chỉ thêm. Cột: `site_id` (FK → `sites`), `from_status` / `to_status` (`text`, CHECK cùng tập giá trị `sites.status`), `actor_user_id` (FK → `users`, người thực hiện lấy từ token), `reason text` (bắt buộc), `at timestamptz DEFAULT now()`. CHECK `from_status <> to_status`, CHECK `char_length(btrim(reason))` 1–500. Index `(site_id, at DESC)` (trang trạm đọc lịch sử), `(actor_user_id)` (FK).

**`charge_point_models`** (0034 / QA-17) — danh mục model trụ, lấy từ tài liệu nhà sản xuất (catalogue Ruihua 2026 tr.15 cho YJ-EU, manual D1 V1.1 mục 1.4 cho D1); seed 8 dòng `RHDC{60,80,120,160}K-D1` và `RHDC{60,80,120,160}K-YJ-EU`. Dòng tối đa mỗi súng 200 A, riêng RHDC160K-D1 và RHDC120K-D1 250 A (RHDC120K-D1 nhập 200 A ở 0034, sửa ở 0053 theo manual).

0039 / T173 thêm: `connectors jsonb NOT NULL` (súng theo thứ tự `[{no, type, max_current_a}]`, CHECK mảng có độ dài bằng connector_count (0049); backfill từ `connector_type` × `connector_count`), `specs jsonb NOT NULL DEFAULT '{}'` (CHECK là object; thông số catalogue chỉ hiển thị), `is_active boolean NOT NULL DEFAULT true` (false = ẩn khỏi ô chọn khi đăng ký). `connector_type`, `connector_count`, `max_current_a` giữ làm cột tóm tắt (súng 1, số súng, dòng lớn nhất), API ghi lại mỗi lần lưu.
Cột: `code` (BK, mã nhà sản xuất = chuỗi trụ gửi trong `BootNotification.chargePointModel`), `vendor`, `series` (`D1` · `YJ-EU`; simulator vẽ hình theo cột này), `display_prefix` (tiền tố mã in trên trụ: `D1`, `YJ`), `rated_power_kw numeric(7,2)`, `connector_type`, `connector_count smallint`, `min_voltage_v` / `max_voltage_v` / `max_current_a integer`.
Khoá: UNIQUE `code`; CHECK `code` (2–20 ký tự `[A-Za-z0-9._-]`), `display_prefix` (1–6 chữ in hoa / số), `rated_power_kw > 0`, `connector_count >= 1` (API 1–8), `0 < min_voltage_v < max_voltage_v`, `max_current_a > 0`.

**`charge_points`** — trụ sạc (ChargePoint).
Cột: `serial_number` (BK, định danh kỹ thuật, đuôi URL `/ocpp/{serialNumber}` — ADR-0009), `display_code` (mã người vận hành đọc, `PM-D1-HCM-0001`, null tới khi onboard — ADR-0009), `site_id` (FK, null tới khi gắn trạm), `model`, `model_id` (0034 / QA-17: FK → `charge_point_models`, null = model tự do trước QA-17; có thì `model` = `code` của model, onboard sinh súng theo model và mã in dùng `display_prefix`), `firmware_version`, `rated_power_kw numeric(7,2)`, `warranty_until date`, `lifecycle` (vòng đời **hành chính**, STM-3 v0.3: `registered` → `awaiting_connection` → `in_service` ⇄ `disabled` → `decommissioned`; giá trị `offline` còn trong enum nhưng là **legacy**, không còn được ghi — T61), `free_vend_tag` (idTag của chế độ free vend, ADR-0012), `reports_soc`, `supports_reservation`, `current_epoch` (lần kết nối hiện tại), `basic_auth_password_hash` (scrypt, dạng `scrypt$N$r$p$salt$hash`, Security Profile 2 — ADR-0011 sửa 25/10), `last_message_at` (lần cuối nhận tin, CSMS clock = `last_seen_at` của ADR-0016), `is_online` (socket OCPP đang mở; **độc lập với `lifecycle`**: trụ `disabled` vẫn có thể online, `in_service` có thể offline; do `ocpp-gateway` đặt khi mở/đóng socket và khi quét khởi động lại), `online_changed_at` (lần cuối `is_online` đổi; null nếu chưa từng kết nối).
Khoá: UNIQUE `serial_number`, UNIQUE `display_code`; index `site_id`, `model_id`.

**`connectors`** — súng sạc, API hỗ trợ 1–8 mỗi trụ (T235); DB giữ cận dưới >=1.
Cột: `charge_point_id` (FK), `connector_no smallint` (API 1–8: súng A–H), `connector_type` (`ccs2` mặc định), `max_power_kw`, `status` (9 giá trị OCPP nguyên văn, mặc định `Unavailable`), `status_changed_at`.
Khoá: UNIQUE `(charge_point_id, connector_no)`; CHECK `connector_no >= 1`; UNIQUE siêu khoá `(id, charge_point_id, connector_no)` để `sessions` tham chiếu bộ ba (xem `sessions`).
`connector_no = 0` là toàn trụ theo OCPP 1.6 và **không có dòng** ở đây.

**`connector_status_events`** — mọi `StatusNotification` đã nhận. CSMS phản chiếu, không từ chối (T13): chuyển trạng thái bất thường so với bảng OCPP vẫn ghi, gắn cờ `unexpected_transition = true`.
Cột: `charge_point_id` (FK), `connector_no` (0 = toàn trụ; >=1 = súng), `connector_id` (FK, **null khi `connector_no = 0`**), `status`, `error_code` (mặc định `NoError`), `vendor_error_code`, `info`, `cp_timestamp` (đồng hồ trụ; đổi tên từ `pillar_timestamp` ở migration 0001), `received_at` (đồng hồ CSMS), `unexpected_transition`.
Khoá: UNIQUE `(charge_point_id, connector_no, received_at)`; CHECK `connector_no >= 0`; CHECK `(connector_no = 0) = (connector_id IS NULL)`; index `(connector_id, received_at)`.

**`charge_point_connections`** — mỗi lần trụ mở WebSocket là một epoch (EXP-01). Bản tin có `cp_timestamp` sớm hơn `opened_at` của epoch hiện tại là ứng viên phát lại.
Cột: `charge_point_id` (FK), `epoch`, `opened_at`, `closed_at`, `close_reason` (mã đóng WS, ví dụ `1012 superseded`), `remote_address`.
Khoá: UNIQUE `(charge_point_id, epoch)`.

**`charge_point_offline_auth_checks`** — T150 / BR-P52 (migration 0030). Mỗi lần CSMS kiểm cấu hình authorize offline sau BootNotification là một dòng, chỉ ghi thêm. Dòng mới nhất của trụ là cờ `offline_card_risk` trên dashboard; trụ chưa có dòng nào được API coi là rủi ro (`not_checked`).
Cột: `charge_point_id` (FK), `epoch`, `started_at`, `completed_at`, `config_values jsonb` (`{key: {value, readonly} | null}`, null cả cột = GetConfiguration không có phản hồi), `change_results jsonb` (`{key: Accepted | Rejected | RebootRequired | NotSupported | timeout | error | skipped}`), `supported_feature_profiles`, `offline_card_risk`, `risk_reason varchar(40)`, `fallback_profile_status varchar(20)` (TxDefaultProfile dự phòng; `unsupported` = không có SmartCharging; null = tắt hoặc không cần).
Khoá: CHECK `risk_reason` khác null ⇔ `offline_card_risk`; CHECK `completed_at >= started_at`; index `(charge_point_id, id DESC)`.

### 3.3. Module `sessions`

**`rfid_cards`** — sổ đăng ký thẻ (ADR-0012 gọi `id_tags`). Người vận hành phát hành thẻ nên biết thẻ nào là thẻ ví.
Cột: `card_identifier` (BK — giá trị idTag trên dây, `varchar(20)` theo OCPP 1.6 IdToken — thay CHECK cũ ở 0014), `card_kind` (`online` · `free_vend`; `wallet` bỏ ở 0016 — T109, thẻ ví cũ thành `online`), `driver_id` (FK → `drivers`, null khi chưa gán), `status` (`unlinked` · `active` · `blocked`), `issued_at`.

**`vehicle_models`** — danh mục mẫu xe. UNIQUE `(brand, model_name)`; `connector_type`, `battery_capacity_kwh`, `rated_range_km`, `max_dc_kw`, `max_ac_kw` (0042; `is_vinfast` bỏ ở 0042), `voltage_class` (0053: 400 / 800, NULL = chưa rõ; đường cong ở `vehicle_charge_curves`); `image_url` (https, nullable) và `image_credit` (ghi công ảnh, chỉ có khi có `image_url`) từ migration 0022 (BE-38). Từ migration 0037 (QA-24): `spec_source` (`manufacturer` | `third_party` | `estimate` | `unverified`, mặc định `unverified`), `spec_source_url` (https, bắt buộc khi `manufacturer`/`third_party`), `spec_source_note` (≤ 300), `specs_updated_at`, `specs_updated_by` → `users`, `is_active` (false = ẩn khỏi danh sách chọn xe, xe đã thêm vẫn giữ). Hàm `vehicle_spec_confidence(...)` → `{level, reasons}` tính mức tin cậy từ nguồn và độ đủ thông số (`NHAT-KY-MIGRATION-0037.md`).

**`vehicles`** — xe của tài xế. `plate_number` (BK trong xe đang dùng), `driver_id` (FK → `drivers`), `vehicle_model_id` (FK), `is_default`, `removed_at` (0018 / BE-34: xoá mềm — tài xế gỡ xe, dòng giữ cho lịch sử phiên). Partial UNIQUE `(driver_id) WHERE is_default` — một xe mặc định mỗi tài xế; CHECK `vehicles_removed_not_default` (xe đã gỡ không mặc định). Từ 0018 biển số duy nhất theo unique index `vehicles_plate_key_active` trên `upper(regexp_replace(plate_number, '[^A-Za-z0-9]', '', 'g')) WHERE removed_at IS NULL` (thay UNIQUE `vehicles_plate_number_key`): `51K-901.01` và `51k90101` là một biển; biển của xe đã gỡ đăng ký lại được.

**`sessions`** — phiên sạc = một giao dịch OCPP. Bảng trung tâm của hệ thống.
Cột định danh: `transaction_no integer` (BK; `transactionId` CSMS cấp cho trụ qua sequence `sessions_transaction_no_seq`, kiểu int32 vì OCPP 1.6), `connector_id`, `charge_point_id`, `connector_no`, `id_tag` (idTag nguyên văn trong `StartTransaction`, kể cả khi không tra được thẻ).
Cột liên kết tuỳ chọn: `driver_id`, `vehicle_id`, `rfid_card_id`, `promotion_id`, `reservation_id` (0011, FK → `reservations`, **UNIQUE** — một đặt chỗ được hoàn tất bởi tối đa một phiên, BR-P29; mới có cột + ràng buộc, chưa có code gán lúc bắt đầu phiên — thuộc tính năng đặt chỗ, mức Should). `charge_point_id` không còn FK trực tiếp tới `charge_points` (0011/A6): FK tổng hợp `sessions_connector_fk (connector_id, charge_point_id, connector_no)` → `connectors` đã phủ, và `connectors.charge_point_id` → `charge_points`; cột và khoá chống trùng ADR-0010 giữ nguyên.
Cột phân loại (ADR-0012): `origin` (`app_qr` · `rfid` · `hmi_password` · `free_vend`), `payment_mode` (`csms_billed` · `unattributed` — giá trị cuối thêm ở 0001 cho idTag lạ, chưa biết ai thu tiền; `free` dành cho free vend tồn tại từ 0000 tới 0008 và bị bỏ ở 0009, free vend nay là `unattributed` với `origin = free_vend`; `station_wallet` (thẻ ví, trụ tự thu) tồn tại từ 0000 tới 0015 và bị bỏ ở 0016 theo T109, phiên cũ thành `unattributed`), `billing_mode` (`full` · `timed` · `energy_kwh` · `amount_vnd`) + `limit_value` (phút / Wh / VND tuỳ `billing_mode`).
Cột trạng thái: `status` — 9 giá trị theo T12/T13: `pending` → `active` ⇄ `paused` → `stopping` → `closed` → (`review` →) `reconciled`; nhánh lỗi `orphaned`, `failed`. `closed → review` khi đối soát phát hiện conflict; `review → reconciled` khi operator giải quyết.
Cột thời gian (ADR-0009, hai đồng hồ): `cp_started_at` / `received_started_at`, `cp_stopped_at` / `received_stopped_at`. `StartedAt`/`EndedAt` của ERD ánh xạ sang cặp này.
Cột đo: `meter_start_wh`, `meter_stop_wh`, `stop_reason` (Reason OCPP nguyên văn), `delivered_offline` (engine đối soát gán).
Cột `orphaned_at` (0001, `timestamptz` null): **lần đầu** phiên bị chuyển sang `orphaned` (đồng hồ CSMS). Giữ nguyên khi `orphaned → active` (T13 #18) và khi bị orphaned lần hai, nên `orphaned_at IS NOT NULL` nghĩa là "phiên này từng mất kết nối"; null = chưa từng. Mốc từng lần nằm ở `session_status_history`.
Cột dẫn xuất: `energy_wh`, `total_cost_vnd` — cập nhật cùng transaction lúc đóng phiên / ghi ledger.
Cột tính giá (0020, T101; 0023, T134): `priced_clock text` — đồng hồ đã dùng khi quyết toán: `cp` (giờ trụ) · `cp_offset` (giờ trụ cộng độ lệch đo được, từ 0023) · `csms` (giờ nhận của CSMS, cả phiên một khung giá); `priced_ended_at timestamptz` — mốc dừng dùng khi tính giá (K3 nhóm doanh thu theo ngày của mốc này). CHECK `sessions_priced_clock_check`: hai cột cùng NULL (chưa quyết toán, hoặc quyết toán trước 0020) hoặc cùng có giá trị. Quy tắc chọn đồng hồ: `docs/T101-TARIFF-CLOCK.md`.
Khoá:
- UNIQUE `transaction_no`.
- **UNIQUE `(charge_point_id, connector_no, id_tag, meter_start_wh, cp_started_at)`** — ADR-0010, khoá tự nhiên chống `StartTransaction` phát lại; handler bắt lỗi unique và trả lại đúng `transaction_no` cũ.
- FK tổng hợp `(connector_id, charge_point_id, connector_no)` → `connectors (id, charge_point_id, connector_no)` — ba cột luôn nhất quán dù khoá ADR-0010 dùng `charge_point_id + connector_no` còn ERD dùng `connector_id`.
- CHECK `meter_stop_wh >= meter_start_wh`; CHECK `limit_value > 0`.
- Index `(connector_id, received_started_at)`, `driver_id`, `status`.

Timeout và ngưỡng skew của state machine **không nằm trong DB**: xem `XAC-NHAN-STATE-MACHINE-T13.md` mục 1.3 — biến cấu hình `SESSION_START_TIMEOUT_S=120`, `SESSION_HARD_CAP_H=24`, `REPLAY_SKEW_THRESHOLD_S=5`, đã thêm vào `infra/.env.example`.

**`session_pauses`** — khoảng tạm dừng trong phiên (`SuspendedEV` / `SuspendedEVSE`). Bảng thật, không JSON.
Cột: `session_id` (FK), `paused_at`, `resumed_at` (null khi đang dừng), `pause_cause` (`ev` · `evse`). UNIQUE `(session_id, paused_at)`; CHECK `resumed_at >= paused_at`.

**`session_status_history`** (0001, BM02 F13) — lịch sử chuyển trạng thái phiên; **mỗi chuyển được state machine T13 chấp nhận = một dòng**, ghi trong cùng transaction với `UPDATE sessions.status` (`SessionsService.transition()` / luồng StartTransaction / StopTransaction).
Cột: `session_id` (FK → `sessions`), `from_status` (`session_status`, **null** cho chuyển từ INITIAL ● — T13 #1, #2), `to_status`, `event` (tên event state machine: `START_TRANSACTION`, `STATION_OFFLINE`, `RECONCILE_OK`…), `actor` (`station` = frame của trụ gây ra · `system` = CSMS tự quyết, mặc định `system`; dành chỗ cho `users.id` khi có thao tác operator #17), `note` (vết: `message_log_id=…`, `replayed`, kết luận đối soát), `occurred_at` (đồng hồ CSMS; chuyển cùng một frame có cùng `occurred_at` nên xếp theo `id`).
Khoá: index `(session_id, occurred_at)`. **Append-only**: trigger `session_status_history_no_update_delete` chặn UPDATE/DELETE giống `ocpp_message_log`. FK `ON DELETE RESTRICT` — **không** dùng `CASCADE` vì `CASCADE` xoá dòng con bằng DELETE nên đụng chính trigger chặn DELETE và báo lỗi khó hiểu; `RESTRICT` nói thẳng "không xoá phiên còn lịch sử" (muốn dọn dữ liệu thử phải `DISABLE TRIGGER` có chủ ý).
Chuỗi thật của tx3 trong trace EXP-01: `● → active (START_TRANSACTION)` · `active → orphaned (STATION_OFFLINE)` · `orphaned → active (LIVE_MESSAGE)` · `active → closed (STOP_TRANSACTION)` · `closed → review (RECONCILE_CONFLICT)`.

**`meter_values`** — một `SampledValue` = một dòng. **Partition theo tháng trên `received_at`.**
Cột: `session_id` (FK), `cp_timestamp` (đồng hồ trụ), `received_at` (đồng hồ CSMS, khoá partition), `measurand` (nguyên văn OCPP: `Energy.Active.Import.Register`, `Power.Active.Import`, `SoC`, `Voltage`, `Current.Import`…), `value numeric(14,3)`, `unit`, `context`, `phase`, và (0001) `replayed boolean NOT NULL DEFAULT false` (ReplayDetector phán **cả frame** chứa mẫu là phát lại — 6 MeterValues phát lại của tx3 = 30 dòng `replayed = true`, trong đó 6 dòng `Energy.Active.Import.Register`), `epoch integer` (null) = `charge_point_connections.epoch` lúc frame tới. Dòng có trước 0001 nhận `replayed = false` / `epoch = NULL` (chưa phân loại); chỉ dòng ghi sau 0001 đáng tin.
Khoá: PK `(id, received_at)` — Postgres bắt PK/UNIQUE của bảng partition phải chứa khoá partition. Vì thế **BK `(session_id, cp_timestamp, measurand)` của ERD không thể là UNIQUE**; chỉ có index thường trên bộ đó. Dedupe là việc của engine đối soát (`reconciliation_records.record_type = duplicate`), đúng tinh thần ADR-0005 "lưu hết, xử lý sau".
Partition: `meter_values_2026_10` … `_2027_01` + `meter_values_default`. Job BullMQ hằng tháng tạo partition tháng kế (ADR-0007).

### 3.4. Module `tariffs` (WP5)

**`tariff_periods`** — khung giá theo giờ trong ngày của operator. `band` (`off_peak` · `normal` · `peak`), `time_start`/`time_end` (`time`, giờ địa phương; khung qua nửa đêm tách hai dòng), `price_per_kwh_vnd bigint`, `effective_from`/`effective_to` (`date`). `site_id` tùy chọn, tham chiếu `sites`. NULL là biểu giá chung. UNIQUE NULLS NOT DISTINCT `(operator_id, site_id, band, time_start, time_end, effective_from)`; CHECK giá ≥ 0, `effective_to >= effective_from`. Từ 0056 (T253): `tariff_version_id` (FK `tariff_versions`, trước là `plan_id`), `days smallint[]` (thứ áp dụng, ISO 1 = thứ Hai … 7 = Chủ nhật, mặc định đủ 7; CHECK 1–7 phần tử trong 1–7); UNIQUE thêm `days` (giữ tên `tariff_periods_operator_band_range_key`). Giá chỉ có hai phạm vi; chọn giá (`tariffScope`): giá trạm → giá chung, rồi lọc theo thứ của ngày.

**`tariff_plans`** (0052, T210c) — lịch sử biểu giá, chỉ thêm (không sửa, không xoá, không dùng lại). `site_id` NULL = biểu giá chung (Admin tạo), có = giá riêng của trạm (Operator tạo). `periods jsonb` = các khung giờ như người dùng nhập (CHECK mảng 1–24 phần tử; phủ đủ ngày kiểm ở API); `effective_from date NOT NULL` = ngày bắt đầu (00:00 giờ VN); `replaced_at` / `replaced_by` (FK `tariff_plans`, CHECK `replaced_by` cần `replaced_at`) = bị thay trước khi bắt đầu bởi giá mới cùng ngày, hoặc trạm về giá chung từ ngày đó; `created_by` FK `users`. Khi tạo, các khung giờ được ghi ngay vào `tariff_periods` với `plan_id` (FK, index); ngày kết thúc và trạng thái (sắp áp dụng / đang dùng / đã kết thúc / đã bị thay thế) suy từ các dòng đó và `replaced_at`. Tính tiền vẫn chỉ đọc `tariff_periods` (`tariffScope`). `promotions.created_by` / `updated_by` / `ended_by` (FK `users`, index) ghi người tạo / sửa / ngừng khuyến mãi. Nhật ký: `docs/NHAT-KY-MIGRATION-0052.md`. **Từ 0056 bảng đổi tên thành `tariff_versions`** (xem dưới).

**`tariff_versions`** (0056, T253, trước là `tariff_plans`) — phiên bản biểu giá (BR-P65). Phạm vi: `site_id` (giá riêng của trạm), NULL = giá chung. `version_no int NOT NULL`, UNIQUE NULLS NOT DISTINCT `(operator_id, site_id, version_no)`. `status` `draft` → `published` → `retired`, CHECK `(status = 'retired') = (replaced_at IS NOT NULL)`; `published_at`, `published_by` (FK `users`, index). Biểu phí chiếm chỗ theo phiên bản (BR-P67): `idle_grace_min` (mặc định 10), `idle_cap_vnd` (1 000 000; 0 = không thu), `idle_on_ac` (true); `session_fee_vnd` (0, chưa dùng). Trigger `tariff_version_immutable`: bản không còn `draft` chỉ đổi được `status`, `replaced_at`, `replaced_by`, `updated_at`, không quay lại `draft`. Nhật ký: `docs/NHAT-KY-MIGRATION-0056.md`, [ADR-0029](adr/0029-bang-gia-co-phien-ban-va-phi-chiem-cho.md).

**`idle_fee_steps`** (0056) — bậc phí chiếm chỗ: PK `(tariff_version_id, from_minute)`, FK CASCADE → `tariff_versions`, `to_minute` (NULL = không giới hạn), `vnd_per_minute`; CHECK ≥ 0, `to_minute ≥ from_minute`. Trigger chặn ghi khi phiên bản cha không còn `draft`.

**`session_tariff_snapshots`** (0056) — phiên bản giá áp cho phiên, ghi trong transaction StartTransaction (ngày VN lúc nhận; bản tin phát lại: giờ trụ): PK/FK `session_id` RESTRICT → `sessions`, `tariff_version_id` NOT NULL (FK, index), `idle_minutes`, `idle_fee_vnd` (NULL = chưa chốt), `created_at`, `updated_at`. Không có dòng = không thu phí chiếm chỗ. Từ 0061 (phần C): `delivery_ended_at` (lúc ngừng cấp điện), `idle_ended_at` (lúc dừng đếm), `idle_end_reason` (CHECK: `not_charged` · `offline_stop` · `fault` · `released` · `disconnected` · `next_session` · `cap` · `timeout` · `account_closed` · `before_rollout`), `idle_debit_id` (FK NO ACTION → `credit_transactions`, UNIQUE). CHECK `…_idle_result_check`: năm cột kết quả cùng NULL hoặc cùng có giá trị; CHECK `…_idle_debit_check`: `idle_fee_vnd > 0` ⇔ có `idle_debit_id`. Index một phần `session_tariff_snapshots_idle_pending_idx (session_id) WHERE idle_fee_vnd IS NULL` cho vòng quét `IdleFeeService`.

**`promotions`** — `promotion_code` (BK), `operator_id`, `discount_type` (`percent` · `fixed_vnd`), `discount_value` (CHECK: percent ≤ 100), `valid_from`/`valid_to`. Từ 0052 có `created_by` / `updated_by` / `ended_by` FK `users` (NULL = trước 0052 hoặc chưa kết thúc sớm), mỗi cột một index. Quyết toán tự áp một mã lợi nhất còn hạn lúc bắt đầu sạc và ghi vào `sessions.promotion_id` (T259, ADR-0038).

**`session_tariff_segments`** — phiên cắt theo khung giá. PK `(session_id, tariff_period_id)` theo ERD; `segment_start`/`segment_end`, `energy_wh`, `amount_vnd`. Tổng `amount_vnd` = `sessions.total_cost_vnd` = số đã trừ (sau ưu đãi). `exact_amount_milli_vnd` là milli-VND **trước** ưu đãi; từ 0064 phần đã giảm của khung ở `plan_discount_milli_vnd` và `promo_discount_milli_vnd` (CHECK ≥ 0). Bảng kê `charging_statements` (0004) từ 0064 có `driver_subscription_id` (gói của phiên, kể cả khi giảm 0 đồng), `plan_discount_vnd`, `promo_discount_vnd` (CHECK ≥ 0; giảm theo gói thì phải có gói).

### 3.5. Module `reconciliation`

**`reconciliation_records`** — kết quả engine đối soát (BE-07).
Cột: `session_id` (FK), `record_no` (từ 1, BK cùng `session_id`), `record_type` (`replay` · `duplicate` · `meter_gap` · `orphan_stop` · `unknown_id_tag` — theo package diagram và ADR-0012 — cộng `conflict` · `late_sample` thêm ở 0001, BM02 F10; `tariff_clock_fallback` thêm ở 0020, `tariff_clock_offset` và `tariff_boundary_interpolated` thêm ở 0023 — ba loại này do quyết toán ghi, mỗi phiên tối đa một bản ghi mỗi loại, xem `docs/T101-TARIFF-CLOCK.md`), `gap_start`/`gap_end`, `energy_difference_wh`, `reviewed_by` (FK → `operator_staff`, từ 0012/B2 — D14: chỉ nhân viên vận hành duyệt; trước đó → `users`), `reviewed_at`, `resolution`.
Khoá: UNIQUE `(session_id, record_no)`; CHECK `(reviewed_by IS NULL) = (reviewed_at IS NULL)`; partial index `(record_type, created_at) WHERE reviewed_at IS NULL` cho màn hình "cần xử lý".
Quy ước ghi từ 0001 (`ReconciliationService.recordVerdict`): đối soát do **StopTransaction** kết luận `conflict` → `record_type = conflict`; đối soát lại do **mẫu muộn** → `late_sample` (kết luận vẫn ở tiền tố `resolution`: `conflict (late_sample): …` hoặc `gap_detected (late_sample): …`); `meter_gap` chỉ còn cho `gap_detected` thuần. Trước 0001 conflict và mẫu muộn lưu là `meter_gap` + tiền tố `resolution`; bản ghi cũ **không bị sửa** và console vẫn đọc được (nhánh tương thích trong `console.mappers.reconciliationKind` và `console.queries.IS_CONFLICT`, có test).
Bản ghi `conflict` có `resolution` mở đầu `meter_evidence_conflict` (bản tin lặp mang số đo khác bản đã lưu) không phải xung đột điện năng của đối soát: `IS_CONFLICT` và `reconciliation_by_type.conflict` loại nó khỏi bộ đếm, `reconciliationKind` trả loại hiển thị `meter_evidence_conflict` (T134).

### 3.6. Module `billing` (WP5)

**`credit_accounts`** — ví tín dụng, **đúng một mỗi tài xế** (UNIQUE `driver_id`). `status` (`active` · `in_shortfall` · `closed`), `balance_vnd` (dẫn xuất), (0003) `closed_at` (CHECK: có giá trị ⇔ `status = 'closed'`), `closure_refunded_at` (từ 0015: lúc **mọi** refund `account_closure` của ví đã `done` — hệ thống tự hoàn, Admin không thao tác, SD-2f; trước 0015 mô tả là "Admin hoàn xong"; từ 0021 (D1, 09/11): lúc đóng không tạo refund nào thì `= closed_at`, NULL chỉ có nghĩa "chưa hoàn xong"; CHECK: chỉ khi đã có `closed_at` và không trước nó).

**`top_ups`** — nạp ví qua cổng. `gateway_reference` (BK, UNIQUE; **từ 0003 là `vnp_TxnRef` do CSMS sinh lúc tạo top-up, NOT NULL** — trước 0003 mô tả là `vnp_TransactionNo`, nullable), `credit_account_id`, `amount_vnd`, `points_redeemed` (0003, `integer ≥ 0`, mặc định 0), `points_discount_vnd` (CHECK 0003: `points_redeemed = 0` ⇔ `points_discount_vnd = 0`, tỉ lệ không ghi cứng), `amount_paid_vnd` (dẫn xuất, CHECK `= amount_vnd - points_discount_vnd`), `status` (`pending` · `credited` · `failed` · `expired` · `refunded`), `idempotency_key` (`varchar(100)` từ 0019; UNIQUE **theo tài khoản** `(credit_account_id, idempotency_key)` từ 0019 — app retry không tạo trùng, hai tài xế trùng key không chặn nhau; UNIQUE này cũng là index của FK `credit_account_id`, thay index một cột của 0000), `request_hash` (0019, `varchar(64)` nullable — sha256 hex của `[amount_vnd, points_to_redeem]` tài xế gửi, cùng key khác hash → 409; NULL = dòng seed / trước 0019), `gateway_transaction_no` (0003, `vnp_TransactionNo`, null tới khi cổng báo đã trả; UNIQUE partial khi có), `expires_at` (0003, NOT NULL không DEFAULT — TopUpService đặt tạo + 15 phút theo BR-P13; CHECK `> created_at`), `completed_at`, `refunded_at` (0003; CHECK: có ⇔ `status = 'refunded'`; từ 0015 là lúc Admin **quyết định** hoàn, còn tiền về nguồn theo `refunds`) — `refunded_by` của 0003 (FK → `users`, hai CHECK) **bỏ ở 0015 (B5)**: Admin nào quyết định nằm ở `refunds.requested_by` (kind `top_up`), `late_gateway_ref` (0003, UNIQUE; từ 0021 ghi rõ là **`vnp_TransactionNo`** của khoản trễ) / `late_paid_at` (`vnp_PayDate`, thiếu thì lúc nhận IPN) / `late_amount_vnd` (`vnp_Amount / 100`) (CHECK: ba cột cùng null hoặc cùng có, `late_amount_vnd ≥ 0`; ~~chỉ khi `status = 'expired'`~~ từ 0021: mọi trạng thái trừ `pending`) / `late_refunded_at` (từ 0015: lúc refund `late_payment` chuyển `done`; CHECK: chỉ khi có `late_paid_at` và không trước nó) — khoản trễ: thanh toán thành công có `vnp_TransactionNo` khác khoản đã ghi, tới sau khi top-up không còn `pending` (`expired`, `failed`, và từ 0021 lần trả thứ hai cho top-up `credited` / `refunded`, T116), không cộng ví, chờ Admin hoàn (SD-2d, SD-2e). `completed_at` (nghĩa từ 0021): lúc rời `pending` (credited / failed / expired), không đổi khi hoàn hoặc ghi khoản trễ; chưa CHECK. `next_attempt_at` (0021, nullable): lần querydr kế tiếp của top-up `pending` (~~`expires_at` + 2 rồi + 5, 10, 20, 40, 60 phút~~ → từ T32 Phần 8c: + 2 rồi + 15, 30, 45, 60 phút, thêm + 75 chỉ khi lần hỏi ở + 60 trả RC 94), NULL khi không còn `pending`; partial index `top_ups_pending_next_attempt_idx`. `unfinished_claims` (0027): số lần vòng quét giữ chỗ liên tiếp chưa ra kết quả; vượt 5 → `expired` + `retry_exhausted`. `exception_kind` (0021, enum `top_up_exception_kind`, nullable): `loyalty_error` (đã cộng tiền nhưng sổ điểm hỏng, chỉ khi `credited` / `refunded`; Phần 6) · `unresolved_04` / `unresolved_07` (querydr tới hạn vẫn chưa ngã ngũ, chỉ khi `expired`; Phần 8) · `retry_exhausted` (0027: hết lượt giữ chỗ, chỉ khi `expired`; Phần 8c); `exception_reviewed_at` (0021): lúc Admin đánh dấu đã xem (Phần 10), chỉ khi có `exception_kind`. LATE_WINDOW (cửa sổ trả muộn 1 giờ) bỏ 11/11 (T117): không còn cửa sổ, `expired` là trạng thái cuối. Trạng thái gửi hoàn về cổng nằm ở bảng `refunds` (0015), không phải cột của `top_ups`. Index `(status, expires_at)` (0015) cho vòng quét top-up `pending` quá hạn (D7). Partial UNIQUE `(credit_account_id) WHERE status = 'pending'` (0019): mỗi tài khoản tối đa một top-up pending (D2).

**`credit_transactions`** — sổ cái ví, append-only. `entry_no` tăng dần trong từng ví (BK cùng `credit_account_id`), `transaction_type` (`top_up` · `session_debit` · `refund` · `adjustment` · `reservation_fee` — thêm ở 0010, BR-P27 · `idle_fee` — 0061, BR-P67: phí chiếm chỗ, tối đa một dòng mỗi phiên (unique index một phần trên `session_id`), CHECK bắt buộc `session_id`), `reservation_id` (0011, FK → `reservations`, UNIQUE — một khoản phí cho mỗi đặt chỗ; CHECK `(transaction_type = 'reservation_fee') = (reservation_id IS NOT NULL)`), `amount_vnd` (âm = trừ), `balance_after_vnd` (dẫn xuất), `session_id`, `top_up_id`, `adjustment_reason` (0036, enum `credit_adjustment_reason`: `manual` · `closure_non_refundable` · `closure_waiver` · `session_correction` (0038); CHECK `(transaction_type = 'adjustment') = (adjustment_reason IS NOT NULL)`). Từ 0038 (T151): lần Admin sửa số tiền phiên là dòng `adjustment` dương `session_correction` mang `created_by_user_id` (→ `admins`), `note`, `idempotency_key` (UNIQUE), `points_reversed`, `points_not_reversed` — có ⇔ `session_correction`; dòng `session_debit` không bao giờ sửa.
Khoá: partial UNIQUE `(session_id) WHERE transaction_type = 'session_debit'` — một phiên chỉ bị trừ một lần; partial UNIQUE `(top_up_id, transaction_type) WHERE top_up_id IS NOT NULL` (`credit_transactions_one_per_top_up_and_type`, từ 0003; trước là `(top_up_id)`) — một top-up có tối đa một dòng `top_up` (cộng một lần) và một dòng `refund`; CHECK loại `session_debit` phải có `session_id`, loại `top_up` phải có `top_up_id`.

**`e_invoices`** — hoá đơn VAT cho top-up credited. `invoice_no` (BK, null khi còn `requested`/`failed`), `top_up_id` (**UNIQUE** — một hoá đơn mỗi top-up), `status` (`requested` · `issued` · `failed` · `needs_review`), `amount_vnd` (số thực thu `top_ups.amount_paid_vnd`, đã gồm VAT), `vat_amount_vnd` (phần thuế nằm trong tổng), `issued_at`, `attempt_count`, (0025) `vat_rate` (thuế suất %, theo thời điểm thu tiền, NOT NULL không DEFAULT), (0003) `last_error_kind` (enum `e_invoice_error_kind`: `transient` · `data`), `last_error_message`, `last_attempt_at`. (0015) `next_attempt_at` (lịch quét của worker, DEFAULT `now()`, +5 phút / 30 phút / 2 giờ sau lỗi tạm thời; hàng `requested`/`failed` có sẵn được backfill `now()`). CHECK: `issued` phải có `invoice_no` và `issued_at`; `last_error_kind` chỉ khi có `last_attempt_at`; (0015) `requested`/`failed` phải có `next_attempt_at`. (0027) `unfinished_claims` (lần giữ chỗ liên tiếp chưa ra kết quả, `>= 0`; vượt 5 → `needs_review`, Admin retry đặt về 0). Index `(status, next_attempt_at)`.

**`refunds`** (0015) — hoàn tiền về nguồn thanh toán (STM-10: `requested` → `done` | `failed`, `failed` → `requested` khi Admin ~~retry~~ làm lại). ⊕ **Từ 0032 hoàn tiền làm thủ công** (D-AC / BR-P51): CSKH hoàn trên cổng merchant, Admin ghi nhận; `done` = Admin đã nhập mã hoàn của cổng (`gateway_refund_no`, UNIQUE), `completed_at` = lúc ghi nhận; `failure_reason` (0032) bắt buộc khi `failed`, giữ khi làm lại; `attempt_count`, `last_error_*`, `last_attempt_at`, `next_attempt_at` (bỏ DEFAULT và CHECK), `unfinished_claims`, `confirmed_via_query` là cột của luồng gửi tự động cũ (#208), không ghi. Mô tả 0015 bên dưới giữ để tra lịch sử. `top_up_id` (FK, TopUp 1 – 0..* Refund), `kind` (`top_up` · `late_payment` · `account_closure`), `amount_vnd` (> 0; không vượt số đã trả — RefundService kiểm), `status` (`done` = VNPay đã nhận yêu cầu hoàn: RC 00 + TS 00 / 05 / 06, hoặc querydr thấy lệnh hoàn; không có nghĩa tiền đã về tài khoản tài xế, VNPay / ngân hàng chuyển sau, ta không có kênh báo về), `attempt_count` (tối đa 4, Admin retry không reset), `requested_by` (FK → `admins (user_id)`; NULL = hệ thống tạo khi đóng tài khoản; thay `top_ups.refunded_by`, B5), `last_error_kind` (dùng chung enum `e_invoice_error_kind`), `last_error_message`, `last_attempt_at`, `gateway_refund_no` (`varchar(20)`, mã hoàn VNPay, UNIQUE), `next_attempt_at` (DEFAULT `now()`), `created_at`, `updated_at` (C2), `completed_at`. Khoá: partial UNIQUE `(top_up_id, kind) WHERE kind IN ('top_up','late_payment')`; CHECK `account_closure` hoặc có `requested_by`; `done` ⇔ `completed_at`; `done` ⇒ `gateway_refund_no`; `last_error_kind` ⇒ `last_attempt_at`; `requested` ⇒ `next_attempt_at`; (0027) `unfinished_claims >= 0` (cột bộ đếm lease, xử lý khi hết lượt ở Phần 9). Index `(status, next_attempt_at)`, `(top_up_id)`, `(requested_by)`; ba FK giữ thường (mục 4.4).

**`top_up_payment_conflicts`** (0024) — lần trả **thành công** mâu thuẫn với kết quả đã ghi trên top-up (TopUp 1 – 0..*): `top_up_id` (FK, NO ACTION), `gateway_transaction_no` (`vnp_TransactionNo`, `varchar(100)` như `top_ups.late_gateway_ref`), `amount_vnd` (số VNPay thực trừ, ≥ 0), `paid_at` (`vnp_PayDate`, thiếu → lúc ghi), `source` (`ipn` · `querydr` · `recheck`), `reason` (`extra_payment`: đã có khoản trễ, thêm lần trả khác giao dịch · `amount_differs`: cùng giao dịch đã cộng / đã ghi khoản trễ, khác số tiền), `created_at`, `updated_at`, `reviewed_at` / `reviewed_by` (→ `admins.user_id`, cùng có hoặc cùng trống) / `review_note` (bắt buộc khi đã xem). Khoá: UNIQUE `(top_up_id, gateway_transaction_no)` (VNPay gửi lại không thêm dòng; phủ FK `top_up_id`, A5). Index `reviewed_by` (A5), partial `(created_at) WHERE reviewed_at IS NULL` (danh sách chưa xem của Billing Exceptions, Phần 10). TopUpService ghi bằng `INSERT … ON CONFLICT DO NOTHING`, không đụng `top_ups` (`late_*`, `exception_kind`).

**`invoice_adjustments`** — `e_invoice_id` + `adjustment_no` (BK), `reason`, `amount_vnd`, `issued_at` (từ 0015 nullable, không DEFAULT — chỉ có khi `issued`). (0015) `refund_id` (FK → `refunds`, UNIQUE: Refund 1 – 0..1 InvoiceAdjustment; tạo sau khi refund `done`), `status` (enum `e_invoice_status`, cùng STM-7 với `e_invoices`), `attempt_count`, `last_error_kind` / `last_error_message` / `last_attempt_at`, `next_attempt_at`, `provider_adjustment_no` (`varchar(20)`, UNIQUE), `created_at`, `updated_at` (C2; cần vì `issued_at` nay NULL tới khi issued). CHECK: `issued` ⇒ có `issued_at` và `provider_adjustment_no`; `last_error_kind` ⇒ `last_attempt_at`; `requested`/`failed` ⇒ `next_attempt_at`; `attempt_count >= 0`; (0027) `unfinished_claims >= 0` (cột bộ đếm lease, xử lý khi hết lượt ở Phần 9). Index `(status, next_attempt_at)`.

**`loyalty_accounts`** — đúng một mỗi tài xế (UNIQUE `driver_id`); `points_balance` (dẫn xuất).

**`loyalty_transactions`** — `loyalty_account_id` + `entry_no` (BK), `transaction_type` (`earn` · `redeem` · `expire` · `adjust` · `restore` — `restore` thêm ở 0003 cho điểm trả lại khi top-up bị hoàn, BR-P37; quyết định 26/10/2026 giữ tên của 0000, không dùng `earned/redeemed/restored/expired` của ERD), `points`, `expires_at`, `session_id`, `top_up_id`. Partial UNIQUE `loyalty_transactions_one_adjust_per_top_up ON (top_up_id) WHERE transaction_type = 'adjust' AND top_up_id IS NOT NULL` (0021): mỗi top-up tối đa một dòng `adjust` (`points = 0`, điểm đã dùng hết hạn trước lúc cộng tiền, D3 ⊕); sổ điểm hỏng lúc cộng tiền ghi ở `top_ups.exception_kind`, không bằng dòng `adjust`.

**`account_closure_reviews`** (0044 / T228) — Admin đóng tài khoản tài xế đang khoá mà ví còn số dư ≠ 0: một việc cho CSKH, hiện ở Billing Exceptions (`closed_account_balances`) và được đếm ở `GET /admin/v1/summary`. Đóng tài khoản **không** ghi sổ, không tạo refund, ví giữ nguyên trạng thái; "Đã xử lý" chỉ ghi người, lúc, ghi chú.
Cột: `user_id` (FK → `users`, UNIQUE `account_closure_reviews_user_id_key`: `closed` là trạng thái cuối), `credit_account_id` (FK → `credit_accounts`), `balance_vnd` (số dư lúc đóng, CHECK `<> 0`, âm được), `created_at`, `created_by` (→ `admins.user_id`), `resolved_at` / `resolved_by` (→ `admins.user_id`) / `resolution_note` (CHECK `account_closure_reviews_resolved_check`: cùng NULL hoặc cùng có, ghi chú không rỗng), `updated_at`.
Index cho từng FK (A5) + partial `(created_at) WHERE resolved_at IS NULL` (danh sách mở). Nhật ký: `docs/NHAT-KY-MIGRATION-0044.md`.

**`credit_adjustments`** (0050 / T233) — Admin điều chỉnh credit thủ công cho tài xế. |`amount_vnd`| ≤ `CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND` (mặc định 500.000) → `applied` ngay; lớn hơn → `pending_approval`, một Admin **khác** duyệt (`applied`, ghi sổ lúc duyệt) hoặc từ chối (`rejected`; người tạo được tự từ chối = huỷ). Dòng sổ cái chỉ ghi qua `CreditLedgerService.post` (`adjustment`, `adjustment_reason = 'manual'`); khoá `credit_adjustments` trước `credit_accounts`.
Cột: `user_id` (FK → `users`), `credit_account_id` (FK → `credit_accounts`), `amount_vnd` (CHECK `<> 0`), `reason_code` (`manual_adjustment_reason`: `compensation` · `cs_promotion` · `correction` · `other`, không trả cho app), `note` (trim 10–500), `status`, `idempotency_key` (UNIQUE, 8–64), `created_by` / `decided_by` (→ `admins.user_id`), `created_at`, `decided_at`, `decision_note` (chỉ khi `rejected`, trim 1–500), `credit_transaction_id` (FK → `credit_transactions`, UNIQUE), `updated_at`. CHECK: `applied` ⇔ có `credit_transaction_id`; `decided_by` / `decided_at` cùng NULL hoặc cùng có, `pending_approval` chưa quyết, `rejected` có người quyết + ghi chú; `applied` có người duyệt ⇒ người duyệt ≠ người tạo. Index cho từng FK (A5) + `(status, created_at)` (hàng chờ). Nhật ký: `docs/NHAT-KY-MIGRATION-0050.md`.

**`payment_status_events`** (0050 / T233) — lịch sử trạng thái thanh toán: mỗi chuyển `top_ups.status` (STM-4) / `refunds.status` (STM-10) một dòng, ghi cùng transaction bởi `billing/payment-status-events.ts` (không trigger). Chỉ thêm (không `updated_at`).
Cột: `kind` (`top_up` · `refund`), `ref_id` (id top-up / refund; đa hình, không FK), `from_status` (NULL khi tạo) / `to_status` (`text`, CHECK theo `kind`: giá trị của `top_up_status` hoặc `refund_status`; `from <> to`), `source` (`create` · `ipn` · `querydr` · `expire` · `admin` · `recheck` · `return` · `system`; `recheck` / `return` không có đường ghi), `actor_user_id` (FK → `users`; bắt buộc khi `create` / `admin`, NULL khi khác), `at`. Index `(kind, ref_id, at)`, `(actor_user_id)`.

### 3.7. Vận hành (LERD-2) — `fault_events`, `fault_reports`, «Should»

**`fault_events`** — sự cố trên trụ/súng. `event_no` (BK, sequence), `charge_point_id`, `connector_id` (null = toàn trụ), `source` (`ocpp` · `driver_report` · `operator`), `error_code` (ChargePointErrorCode nguyên văn), `status` (`raised` · `acknowledged` · `resetting` · `resolved`), `raised_at`, `acknowledged_by` (FK → `operator_staff`), `acknowledged_at`, `resolved_at`, `reset_command_id` (FK → `remote_commands`, null được — lệnh Reset đang chờ khi `resetting`; migration `0008`, FE-04). Partial index `WHERE status <> 'resolved'`; UNIQUE `(charge_point_id, COALESCE(connector_id, 0)) WHERE status <> 'resolved'` — một sự cố mở cho mỗi connector (migration `0008`).

**`fault_reports`** — tài xế báo lỗi từ app. `report_no` (BK), `driver_id`, `connector_id`, `description`, `reported_at`, `fault_event_id` (null tới khi operator gắn), `cleared_at`, `cleared_by` (FK → `operator_staff`).

**`maintenance_tickets`** «Should» — `ticket_no` (BK), `fault_event_id`, `assigned_to` (null khi chưa giao), `status` (`open` · `in_progress` · `closed`), `opened_at`, `closed_at`. CHECK `(status = 'closed') = (closed_at IS NOT NULL)`.

**`policy_templates`** «Should» — `template_code` (BK), `created_by` (FK → `users`, admin), `template_type text`, `content`.

**`reservations`** «Should» — `reservation_no integer` (BK; `reservationId` gửi xuống trụ, int32), `driver_id`, `connector_id`, `status` (`active` · `fulfilled` · `cancelled_free` · `cancelled_late` · `expired_no_show` · `voided`), `hold_mode` (`reserve_now` — gửi `ReserveNow` xuống trụ · `csms_only` — chỉ giữ chỗ phía CSMS), `created_at`, `expires_at`.
Khoá: **partial UNIQUE `(connector_id) WHERE status = 'active'`** và **`(driver_id) WHERE status = 'active'`** — phát hiện EXP-02: tính duy nhất phải nằm ở DB, không ở thư viện.

### 3.8. Module `ocpp-gateway`

**`ocpp_message_log`** — mọi frame OCPP hai chiều, **ghi trước khi gọi handler** (ADR-0005). **Partition theo tháng trên `received_at`.**
Cột (khớp định dạng trace của lab): `charge_point_id`, `epoch`, `direction` (`in` · `out`), `message_type` (2 CALL · 3 CALLRESULT · 4 CALLERROR), `unique_id` (MessageId OCPP-J), `action` (chỉ CALL), `cp_timestamp` (từ payload nếu có), `received_at`, `raw jsonb`, và (0001) `replayed boolean` (**null** = không phân loại được: frame không có `cp_timestamp`, CALLRESULT/CALLERROR, chiều ra; `true`/`false` = phán quyết `ReplayDetector`). Cột phải được truyền **ngay lúc INSERT** (`OcppServer.processCall` → `OcppMessageLogger.log`) vì trigger append-only chặn UPDATE. Dòng có trước 0001 để null.
Khoá: PK `(id, received_at)`; CHECK `message_type IN (2,3,4)`; CHECK `(message_type = 2) = (action IS NOT NULL)`; index `(charge_point_id, received_at)`, `(charge_point_id, unique_id)` (ghép CALL ↔ CALLRESULT), `(action, received_at)`.
Append-only ở mức DB: trigger `ocpp_message_log_no_update_delete` từ chối mọi UPDATE/DELETE; xoá dữ liệu cũ bằng `DROP TABLE` partition (không qua trigger).
Partition: `ocpp_message_log_2026_10` … `_2027_01` + `_default`.

**`remote_commands`** (0001, BM02 F08) — lệnh CSMS → trụ, **bất đồng bộ**: API trả `202 + commandId` (xem `WP2-KIEN-TRUC-TECHSTACK.md`), kết quả (CALLRESULT / timeout) cập nhật dòng này. Chỉ có bảng + schema TS; code gửi lệnh là việc của BE-04.
Cột: `charge_point_id` (FK), `connector_no` (null/0 = cả trụ; >=1 = súng), `action` (tên action OCPP nguyên văn: `RemoteStartTransaction`, `RemoteStopTransaction`, `Reset`, `UnlockConnector`, `ChangeAvailability`, `ChangeConfiguration`, `GetConfiguration`, `TriggerMessage`, `DataTransfer`…), `payload jsonb`, `status` (`remote_command_status`: `pending` mặc định · `sent` · `accepted` · `rejected` · `timeout` · `failed`), `requested_by` (FK → `users`, null = CSMS tự phát sinh), `idempotency_key` (null), `requested_at` (mặc định `now()`), `sent_at`, `responded_at`, `response jsonb`, `error`.
Khoá: CHECK `connector_no IS NULL OR connector_no >= 0`; CHECK `sent_at >= requested_at`; CHECK `responded_at` chỉ khi đã có `sent_at` và `>= sent_at` (lệnh `failed` trước khi gửi vì trụ offline thì không có `sent_at`); partial UNIQUE `(idempotency_key) WHERE idempotency_key IS NOT NULL`; index `(charge_point_id, requested_at DESC)`; partial index `(status) WHERE status IN ('pending','sent')` cho worker quét lệnh dang dở.

---

## 4. Danh sách UNIQUE / CHECK / partial index và nghiệp vụ nó bảo vệ

### 4.1. Ràng buộc T10 §5 và ADR

| # | Ràng buộc | Bảng | Nghiệp vụ |
|---|---|---|---|
| 1 | UNIQUE `credit_accounts.driver_id`, UNIQUE `loyalty_accounts.driver_id` | billing | một ví và một tài khoản điểm cho mỗi tài xế (T10 §5.1) |
| 2 | CHECK `connector_no >= 1` + UNIQUE `(charge_point_id, connector_no)` | connectors | API giới hạn 1–8 súng mỗi trụ (T235); DB giữ định danh >=1 |
| 3a | UNIQUE `top_ups.gateway_reference` (NOT NULL từ 0003), UNIQUE `top_ups (credit_account_id, idempotency_key)` (0019; trước đó UNIQUE riêng `idempotency_key`) | billing | IPN của VNPay luôn tìm được đúng một top-up bằng `vnp_TxnRef`; app retry không tạo top-up thứ hai, hai tài xế trùng key không chặn nhau (T10 §5.3, BR-P13, UC-PAY-01, WF-02 D2) |
| 3b | partial UNIQUE `credit_transactions (top_up_id, transaction_type) WHERE top_up_id IS NOT NULL` (0003; trước là `(top_up_id)`) | billing | một top-up cộng ví đúng một lần (`top_up`) và hoàn tối đa một lần (`refund`); index cũ chặn luôn dòng hoàn (T10 §5.3, BR-P13, BR-P21, SD-2c E) |
| 3c | UNIQUE `top_ups.late_gateway_ref` (0003) | billing | IPN muộn bị VNPay gửi lại không ghi khoản muộn lần hai (BR-P13, SD-2c D) |
| 3d | partial UNIQUE `top_ups (gateway_transaction_no) WHERE gateway_transaction_no IS NOT NULL` (0003, duyệt 27/10) | billing | một giao dịch VNPay chỉ cộng cho đúng một top-up — IPN phát lại / lỗi code gắn cùng `vnp_TransactionNo` vào top-up thứ hai bị từ chối (BR-P13) |
| 4 | partial UNIQUE `credit_transactions (session_id) WHERE transaction_type = 'session_debit'` | billing | một phiên chỉ bị trừ tiền một lần (T10 §5.4) |
| 5 | UNIQUE `e_invoices.top_up_id` | billing | một hoá đơn cho mỗi top-up (T10 §5.5) |
| 6 | mọi cột tiền/Wh là `bigint`; cột dẫn xuất là cột thường có chú thích | toàn bộ | không lỗi làm tròn; snapshot cập nhật cùng transaction (T10 §5.6, ADR-0009) |
| 7 | partial UNIQUE `reservations (connector_id) WHERE status='active'`, `(driver_id) WHERE status='active'` | reservations | một đặt chỗ active mỗi súng và mỗi tài xế — tại DB, không ở thư viện (EXP-02) |
| 8 | UNIQUE `sessions (charge_point_id, connector_no, id_tag, meter_start_wh, cp_started_at)` | sessions | `StartTransaction` phát lại không sinh giao dịch thứ hai (ADR-0010) |
| 9 | `cp_*` cạnh `received_at` ở `sessions`, `meter_values`, `connector_status_events`, `ocpp_message_log` | — | chênh lệch hai đồng hồ là tín hiệu phát hiện replay (ADR-0009) |
| 10 | trigger chặn UPDATE/DELETE trên `ocpp_message_log` | ocpp-gateway | nhật ký chỉ thêm, không sửa (ADR-0005) |
| 11 | trigger chặn UPDATE/DELETE trên `session_status_history` + FK `ON DELETE RESTRICT` (0001) | sessions | lịch sử chuyển trạng thái không bị sửa/xoá âm thầm, kể cả khi xoá phiên cha |
| 12 | partial UNIQUE `remote_commands (idempotency_key) WHERE idempotency_key IS NOT NULL` (0001) | ocpp-gateway | client retry `POST /commands` không sinh lệnh thứ hai xuống trụ |

### 4.2. Ràng buộc bổ sung ở mức vật lý

| Ràng buộc | Bảng | Nghiệp vụ |
|---|---|---|
| FK tổng hợp `(connector_id, charge_point_id, connector_no)` → `connectors` | sessions | ba cột định danh súng không bao giờ lệch nhau |
| CHECK `meter_stop_wh >= meter_start_wh` | sessions | trụ báo meter lùi là dữ liệu cần đối soát, không phải phiên hợp lệ |
| CHECK `(connector_no = 0) = (connector_id IS NULL)` | connector_status_events | sự kiện toàn trụ không gắn súng; sự kiện súng phải gắn súng |
| UNIQUE `(charge_point_id, connector_no, received_at)` | connector_status_events | BK của ERD (Connector + ReceivedAt), mở rộng cho `connector_no = 0` |
| UNIQUE `(charge_point_id, epoch)` | charge_point_connections | epoch không trùng trong một trụ |
| `card_identifier varchar(20)` (trước 0014: CHECK `char_length <= 20`) | rfid_cards | giới hạn idTag của OCPP 1.6 |
| partial UNIQUE `vehicles (driver_id) WHERE is_default` | vehicles | một xe mặc định mỗi tài xế |
| partial UNIQUE `vehicles_plate_key_active` (khoá chữ + số của biển) `WHERE removed_at IS NULL` | vehicles | biển số duy nhất trong xe đang dùng (0018, BE-34) |
| CHECK `amount_paid_vnd = amount_vnd - points_discount_vnd` | top_ups | cột dẫn xuất không lệch nguồn |
| partial UNIQUE `top_ups (credit_account_id) WHERE status = 'pending'` (0019) | top_ups | tài xế không có hai top-up chờ trả cùng lúc — tránh trả hai lần cho hai lệnh nạp; DB chặn cả đường ghi ngoài API (WF-02 D2, BR-P22) |
| CHECK loại `session_debit` phải có `session_id`; loại `top_up` phải có `top_up_id` | credit_transactions | ledger không có dòng "trừ tiền phiên" mà không biết phiên nào |
| CHECK `(transaction_type = 'adjustment') = (adjustment_reason IS NOT NULL)` (0036) | credit_transactions | mọi dòng điều chỉnh có lý do; đóng tài khoản dựng lại đúng số không hoàn được / số từ bỏ (D6) |
| CHECK `credit_transactions_session_correction_check` (0038) | credit_transactions | lần sửa số tiền phiên luôn có người ghi, ghi chú, khoá, số điểm, phiên và tiền dương; dòng khác không mang các cột này (T151) |
| CHECK `issued` ⇒ có `invoice_no` và `issued_at` | e_invoices | không có hoá đơn "đã phát hành" mà không có số |
| `vat_rate` NOT NULL không DEFAULT; CHECK `vat_rate IN (0, 5, 8, 10)` (0025) | e_invoices | hoá đơn điều chỉnh khi hoàn dùng đúng thuế suất của hoá đơn gốc (BR-P14), không suy ngược từ số thuế đã làm tròn; code quên truyền thuế suất thì DB chặn |
| `expires_at` NOT NULL; CHECK `expires_at > created_at` (0003) | top_ups | mọi top-up có hạn để job hết hạn quét được, hạn không trước lúc tạo (BR-P13) |
| CHECK `points_redeemed >= 0` (0003) | top_ups | không có top-up "dùng âm điểm" làm tăng số dư điểm (BR-P35) |
| CHECK `(points_redeemed = 0) = (points_discount_vnd = 0)` (0003, duyệt 27/10) | top_ups | đổi 500 điểm lấy 5.000 VND: lỗi ghi giảm giá mà 0 điểm sẽ cho tiêu điểm không trừ số dư, và hoàn (STM-4 #7) không trả đúng số điểm (BR-P35, BR-P37, UC-PAY-03); tỉ lệ 100 điểm = 1.000 VND là chính sách, không ghi cứng |
| CHECK `(status = 'refunded') = (refunded_at IS NOT NULL)` (0003) | top_ups | màn Billing Exceptions và đối soát biết top-up được hoàn lúc nào (STM-4 #7, UC-ADM-08) |
| ~~CHECK `refunded_by` ⇒ `refunded_at`; FK `refunded_by` → `users` (0003)~~ — bỏ ở 0015 cùng cột (B5) | top_ups | không có "người hoàn" cho top-up chưa hoàn; người hoàn là tài khoản có thật (UC-ADM-08; role do `RolesGuard` kiểm, DB không kiểm) |
| ~~CHECK `status <> 'refunded' OR refunded_by IS NOT NULL` (0003, duyệt 27/10)~~ — bỏ ở 0015 (B5); "Admin nào hoàn" nay do `refunds_requested_by_check` + FK `refunds.requested_by` → `admins` giữ | top_ups | hoàn top-up là thao tác tay của Admin, sổ kiểm toán phải biết Admin nào hoàn (STM-4 #7, UC-ADM-08); hoàn khi đóng ví ghi ở `credit_accounts`, không bị ảnh hưởng |
| CHECK ba cột `late_*` cùng null hoặc cùng có, `late_amount_vnd >= 0` (0003) | top_ups | Admin thấy đủ mã, lúc nhận, số tiền của khoản muộn cần hoàn (SD-2c D, UC-ADM-08) |
| CHECK `late_gateway_ref IS NULL OR status = 'expired'` (0003, duyệt 27/10) → `… OR status <> 'pending'` (0021) | top_ups | khoản trễ chỉ ghi khi top-up không còn `pending` (top-up `pending` thì IPN cộng tiền, không phải khoản trễ); từ 0021 nhận cả lần trả thứ hai trên `credited` / `refunded` (T116) để Admin hoàn (BR-P13, UC-ADM-08) |
| CHECK `exception_reviewed_at` ⇒ `exception_kind`; `loyalty_error` chỉ khi `credited` / `refunded`, `unresolved_04/07` chỉ khi `expired` (0021); `retry_exhausted` chỉ khi `expired` (0027) | top_ups | Billing Exceptions chỉ hiện ngoại lệ đúng trạng thái (UC-ADM-08); Admin không đánh dấu đã xem khi không có ngoại lệ |
| Partial UNIQUE `loyalty_transactions_one_adjust_per_top_up` (0021) | loyalty_transactions | IPN / querydr lặp không ghi hai dòng `adjust` cho một top-up (D3 ⊕) |
| CHECK `late_refunded_at` ⇒ có `late_paid_at` và `>=` nó (0003) | top_ups | Admin chỉ hoàn khoản muộn đã thực nhận (BR-P13, UC-ADM-08) |
| CHECK `last_error_kind` ⇒ `last_attempt_at`; kiểu enum `e_invoice_error_kind` (0003) | e_invoices | job chỉ tự thử lại lỗi `transient`, lỗi `data` sang `needs_review`; Admin biết lần lỗi xảy ra lúc nào (BR-P44, UC-ADM-08) |
| CHECK `(status = 'closed') = (closed_at IS NOT NULL)` (0003) | credit_accounts | biết ví đóng lúc nào để hoàn số dư về các top-up gần nhất (UC-ACC-02, BR-P21) |
| CHECK `closure_refunded_at` ⇒ có `closed_at` và `>=` nó (0003) | credit_accounts | số dư chỉ được hoàn khi ví đã đóng (BR-P21, UC-ADM-08) |
| partial UNIQUE `refunds (top_up_id, kind) WHERE kind IN ('top_up','late_payment')` (0015) | refunds | Admin bấm hoàn hai lần, hoặc hai Admin cùng hoàn, không tạo hai lệnh hoàn VNPay cho cùng một top-up (SD-2e, D1) |
| CHECK `kind = 'account_closure' OR requested_by IS NOT NULL`; FK `requested_by` → `admins` (0015) | refunds | hoàn top-up / khoản trễ là quyết định của Admin, phải biết Admin nào (DB chặn tài xế / nhân viên); hoàn khi đóng tài khoản do hệ thống tạo (SD-2f) |
| CHECK `(status = 'done') = (completed_at IS NOT NULL)`; `done` ⇒ `gateway_refund_no` (UNIQUE) hoặc `confirmed_via_query` (0015, nới ở 0028) | refunds | refund chỉ `done` khi VNPay đã nhận yêu cầu hoàn: có mã hoàn, hoặc querydr thấy lệnh hoàn; một mã hoàn không gắn hai refund (D1) |
| CHECK `NOT confirmed_via_query OR (status = 'done' AND gateway_refund_no IS NULL)` (0028) | refunds | Cờ "xác nhận qua querydr" chỉ có trên dòng `done` và không đi cùng mã hoàn, để đối soát phân biệt được hai đường xác nhận (D1) |
| CHECK `requested` ⇒ `next_attempt_at`; tương tự `requested`/`failed` ⇒ `next_attempt_at` ở `e_invoices`, `invoice_adjustments` (0015; bản `refunds` bỏ ở 0032 vì không còn worker refund) | e_invoices, invoice_adjustments | việc còn chờ luôn có lịch nên worker quét DB (D7) không bỏ sót |
| CHECK `status <> 'failed' OR failure_reason IS NOT NULL`; `failure_reason` 1–1000 ký tự (0032) | refunds | CSKH / Admin biết vì sao cổng từ chối hoàn; lý do giữ khi làm lại (BR-P51) |
| CHECK `last_error_kind` ⇒ `last_attempt_at`; `amount_vnd > 0`; `attempt_count >= 0` (0015) | refunds, invoice_adjustments | Admin xem refund / điều chỉnh `failed` biết lần lỗi xảy ra lúc nào; không có lệnh hoàn 0 đồng |
| CHECK `<bảng>_unfinished_claims_check` `unfinished_claims >= 0` (0027) | top_ups, e_invoices, invoice_adjustments, refunds | Bộ đếm lần giữ chỗ chưa ra kết quả của việc nền theo lease (D7): dòng lỗi lặp không quay vòng mãi mà chuyển sang trạng thái cần Admin xem |
| UNIQUE `invoice_adjustments.refund_id`; CHECK `issued` ⇒ `issued_at` + `provider_adjustment_no` (0015) | invoice_adjustments | một refund điều chỉnh hoá đơn đúng một lần (D5); không có điều chỉnh "đã phát hành" mà không có số |

**Đã cân nhắc, không làm ở DB (Trí, 27/10/2026):** CHECK `late_paid_at > expires_at + 1 giờ` — LATE_WINDOW (BR-P13) là tham số cấu hình; ghi cứng thì đổi tham số phải viết migration, nên TopUpService kiểm. `refund_status` (requested / done / failed) cho lần gọi hoàn tiền với cổng thất bại (SD-2c "not modelled yet") — **Planned** ở 0003; **đã làm ở 0015** thành bảng `refunds` (WF-02 v2.0, SD-2e). Không làm ở 0015: CHECK `refunds.amount_vnd ≤ top_ups.amount_paid_vnd` (chéo bảng — RefundService kiểm).
| CHECK `(status='closed') = (closed_at IS NOT NULL)` | maintenance_tickets | đóng phiếu phải có thời điểm |
| CHECK `(message_type = 2) = (action IS NOT NULL)` | ocpp_message_log | CALL có action; CALLRESULT/CALLERROR không |
| CHECK `(reviewed_by IS NULL) = (reviewed_at IS NULL)` | reconciliation_records | "đã xử lý" phải có cả người lẫn lúc |
| CHECK percent ≤ 100, `valid_to > valid_from` | promotions | giá trị khuyến mãi hợp lệ |
| CHECK `connector_no IS NULL OR connector_no >= 0` (0001) | remote_commands | lệnh nhắm cả trụ (null/0) hoặc số súng thực tế (>=1) |
| CHECK `sent_at >= requested_at`; CHECK `responded_at` chỉ khi đã gửi và `>= sent_at` (0001) | remote_commands | trình tự thời gian của một lệnh không đảo ngược |

---

### 4.3. WP3 T72 — trigger, function và index quyết toán (27/10/2026)

Phạm vi FR-05, UC-CHG-03/04, BR-P04/34, NFR-OCPP-03: WP3 phối hợp WP2 ghi bằng chứng, WP5 quyết toán. [Migration 0005](../apps/csms/drizzle/0005_wp3_t72_recovery.sql) định nghĩa:

```sql
CREATE TRIGGER wp3_session_settlement
AFTER INSERT OR UPDATE OF received_stopped_at,status ON sessions
FOR EACH ROW EXECUTE FUNCTION wp3_queue_settlement();
```

Function kiểm `NEW.received_stopped_at IS NOT NULL`, không chỉ chuyển NULL → có giá trị. INSERT phiên đã dừng hoặc UPDATE hai cột trên khi đã có mốc dừng đều được xử lý, kể cả gán lại cùng giá trị:

- Tạo `charge_settlement_jobs` mặc định `pending/stop_observed`; `ON CONFLICT(session_id)` chỉ cập nhật `next_attempt_at=now(), updated_at=now()` khi job còn `pending`; giữ nguyên `posted`/`ineligible`.
- Đặt `driver_charge_intents.connector_released_at=coalesce(connector_released_at,now())` theo phiên, giữ mốc cũ và `reserved_vnd`. Chỉ bỏ khóa giữ connector của intent; không đổi trạng thái OCPP sang Available hay hoàn credit dự phòng.

**Transaction và lỗi:** [SessionsService.onStopTransaction](../apps/csms/src/sessions/sessions.service.ts) ghi mốc dừng, trigger/job, giải phóng connector và đối soát cùng transaction DB; lỗi trigger hoặc bước ghi sau đó rollback toàn bộ transaction này. [OcppHandlers](../apps/csms/src/ocpp-gateway/ocpp-handlers.ts) gọi `onStopTransaction` ngoài `try`: lỗi lưu vẫn dẫn tới CALLERROR. Chỉ `onStopped` tiếp theo được bắt lỗi riêng; sau khi lưu thành công, lỗi billing không hủy bằng chứng dừng và handler trả Accepted. Không phải mọi lỗi đều được ACK.

**Job và tiền:** PK `charge_settlement_jobs.session_id` giữ một job/phiên; partial index `charge_settlement_jobs_due(next_attempt_at) WHERE state='pending'` hỗ trợ quét đến hạn. Chống thu trùng còn cần partial UNIQUE `session_debit` ([0000](../apps/csms/drizzle/0000_init.sql)), UNIQUE `earn`/phiên, PK `charging_statements.session_id` ([0004](../apps/csms/drizzle/0004_wp3_t31_charging.sql)) và khóa `FOR UPDATE` trên phiên, ví, tài khoản điểm. [ChargeSettlementService](../apps/csms/src/sessions/charge-settlement.service.ts) ghi debit, điểm, số dư, đoạn giá, statement và đặt reserve về 0 trong transaction riêng; lỗi thì rollback phần tiền. Job được cập nhật sau đó; nếu tiến trình dừng giữa hai bước, thử lại nhận `already_posted` từ statement đã tồn tại.

**Điều kiện và thử lại (T148):** cần policy, `csms_billed`, Driver và một nhánh:
app_qr có intent khớp; RFID có chủ captured trong sessions; hoặc origin khác free_vend
có history `UNATTRIBUTED_ASSIGNED` (BE-24). Cần reconciled, meter cuối/energy khớp,
đủ giá; từ T259 trừ ưu đãi gói rồi một khuyến mãi trước khi giới hạn theo credit. T134 giữ clock CP/offset/CSMS và nội suy biên; BR-P45
round tổng một lần. D9 dùng `CreditLedgerService.post` rồi
`LoyaltyService.earnForSession` trên cùng PoolClient, khóa session → credit → loyalty.
Không tra lại card owner/status lúc stop. Free vend/unattributed không thu.
Thiếu account → pending/credit_account_missing; closed → pending/account_closed;
in_shortfall được âm thêm theo BR-P20. Giữ các reason phục hồi/review hiện có.
Statement thuộc phiên; e-invoice thuộc top-up.

**Khôi phục RFID 0029 (sync 25/11 sau 0028 refund; chỉ kiểm DB test mới, chưa staging):** chỉ job thiếu/ineligible của stopped RFID
có chủ, csms_billed, closed/review/reconciled, stop không sau thời điểm migration,
chưa statement và chưa session debit → pending/t148_rfid_recovered. Giữ attempts,
pending/posted và mọi tiền/loyalty/session; không đổi trigger 0005 (vẫn queue mọi
stopped session và chỉ wake pending). Không đổi schema TS/DBML.
[Nhật ký 0029](NHAT-KY-MIGRATION-0029.md), [test 0029](../apps/csms/test/migration-0029.integration.test.ts)
và [T148](tasks/t148-rfid-settlement.md) ghi tiêu chí, idempotency và giới hạn triển khai.


[ChargeRecoveryService](../apps/csms/src/sessions/charge-recovery.service.ts) quét ngay khi bootstrap, rồi mỗi 10 giây; `retryPending()` mặc định lấy tối đa 25 job đến hạn. Lịch thử lại pending/lỗi billing là sau 30 giây nếu cập nhật metadata thành công; trigger có thể đưa job pending về hạn ngay. DB giữ job qua restart; WP3 dùng timer, không dùng BullMQ.

**Backfill và số đếm:** 0005 lấy mọi phiên có mốc dừng: có statement → `posted/already_posted`, chưa có → `pending/recovered_stop`; đồng thời đặt mốc giải phóng connector cho intent liên quan. Đây là trigger riêng ngoài hai trigger append-only lịch sử ở mục 1. Các tổng sau 0003 giữ nguyên, không phải tổng đầy đủ đến 0007; lượt này chưa kiểm catalog DB.

**Kiểm thử có sẵn, chỉ đọc tham chiếu, chưa chạy lại:** [WF01 integration](../apps/csms/test/wf01-driver-charging.integration.test.ts) có `T72 persists retry work and ACKs stop despite a real ledger write failure`, `T72 review exposes pending reason and resumes after reconciliation`, `T72 pending billing frees the stopped connector but preserves its credit liability`; [migration WP3](../apps/csms/test/migration-wp3.integration.test.ts) có `upgrades a populated #60 database, preserves billing, and enforces earn/segment keys`.

**Nói ngắn với hội đồng:** “Trigger lưu việc quyết toán cùng bằng chứng dừng. Worker thử lại khi đủ dữ liệu; khóa và ràng buộc sổ cái chống thu trùng. Lỗi ghi dừng vẫn báo lỗi OCPP; lỗi billing sau đó được xử lý riêng.”

---

### 4.4. Quy tắc xoá theo loại quan hệ (0012/C3, 04/11/2026)

Nguồn: hướng dẫn ERD 8.1 quy tắc 5–6 và 9.1 (Ân, file `0011_physical-guide-alignment.sql` mục C3): thành phần cấu thành → `ON DELETE CASCADE`; kết hợp/tập hợp → FK thường (`NO ACTION`); **ngoại lệ** — cấu thành mà giữ tiền, pháp lý hay kiểm toán → `ON DELETE RESTRICT`, vì phải lưu theo quy định lưu chứng từ kế toán và dòng cha được **đóng bằng trạng thái, không bao giờ xoá**. Đếm sau 0012 trên 82 FK: 7 CASCADE (4 mới + `drivers`/`operator_staff`/`admins` → `users`), 7 RESTRICT (6 mới + `session_status_history` từ 0001), 68 thường. Sau 0015: 84 FK — thêm 3 FK thường (`refunds.top_up_id`, `refunds.requested_by`, `invoice_adjustments.refund_id`: kết hợp, không phải cha cấu thành), bỏ `top_ups_refunded_by_fkey` (B5) → 70 thường.

| FK | Quy tắc | Tình huống thực tế |
|---|---|---|
| `connectors.charge_point_id` → `charge_points` | CASCADE | gỡ một trụ khỏi hệ thống (đăng ký nhầm, chưa có phiên) kéo theo hai súng |
| `connector_status_events.charge_point_id` → `charge_points` | CASCADE | nhật ký trạng thái súng chỉ có nghĩa cùng trụ của nó |
| `tariff_periods.operator_id` → `operators` | CASCADE | bảng giá thuộc về operator; xoá operator thử nghiệm xoá luôn bảng giá |
| `tariff_versions.operator_id` → `operators` | CASCADE | (0052, T210c; tên bảng `tariff_plans` đến 0056) lịch sử biểu giá thuộc về operator, cùng lý do với `tariff_periods` |
| `idle_fee_steps.tariff_version_id` → `tariff_versions` | CASCADE | (0056, T253) bậc phí chiếm chỗ là một phần của phiên bản giá |
| `session_pauses.session_id` → `sessions` | CASCADE | khoảng tạm dừng là một phần của phiên |
| `credit_transactions.credit_account_id` → `credit_accounts` | RESTRICT | sổ cái ví: ví đóng bằng `status = closed`, không xoá |
| `loyalty_transactions.loyalty_account_id` → `loyalty_accounts` | RESTRICT | sổ cái điểm |
| `invoice_adjustments.e_invoice_id` → `e_invoices` | RESTRICT | điều chỉnh hoá đơn điện tử là chứng từ thuế |
| `meter_values.session_id` → `sessions` | RESTRICT | bằng chứng điện năng (bảng partition: FK ở bảng cha lan xuống mọi partition) |
| `reconciliation_records.session_id` → `sessions` | RESTRICT | kết quả đối soát là hồ sơ kiểm toán |
| `session_tariff_snapshots.session_id` → `sessions` | RESTRICT | (0056, T253) phiên bản giá đã áp là căn cứ tính phí chiếm chỗ |
| `session_tariff_segments.session_id` → `sessions` | RESTRICT | dòng tính tiền của phiên |
| `session_status_history.session_id` → `sessions` | RESTRICT (từ 0001) | trigger append-only chặn DELETE — CASCADE sẽ đụng trigger |

FK **không** nằm trong bảng giữ nguyên thường — kể cả `credit_transactions.session_id/top_up_id`, `loyalty_transactions.session_id/top_up_id` và `session_tariff_segments.tariff_period_id` (theo đúng danh sách C3 của Ân: chỉ FK tới cha cấu thành). Hệ quả khi dọn dữ liệu (test, seed): xoá **con trước** rồi mới xoá cha, hoặc `TRUNCATE … CASCADE`; xoá một `sessions` còn dòng đối soát/meter/đoạn giá sẽ báo lỗi FK (SQLSTATE 23503, `update or delete on table … violates foreign key constraint`).

## 5. Trả lời bốn câu của Ân (T10) — theo quyết định T11 của Trí

1. **User / Driver / OperatorStaff / Admin là một bảng hay nhiều bảng?** Một bảng `users` có cột `role`, cộng hai bảng mở rộng **chỉ khi subtype có thuộc tính riêng**: `drivers` (`user_id` PK/FK, `consent_version`, `consent_given_at`) và `operator_staff` (`user_id` PK/FK, `operator_id`, `staff_role`). **Không tạo `admins`** — Admin không có thuộc tính riêng, `role = 'admin'` là đủ; `policy_templates.created_by` trỏ `users.id`. *(Đã thay đổi 04/11/2026: Ân duyệt "ERD Alignment Decisions" 31/10 — có bảng `admins` (0011) cho đủ ba subtype; `policy_templates.created_by` → `admins` là B1, Nghĩa, chưa làm.)*
2. **Bảng thẻ tên gì?** `rfid_cards`, không phải `id_tags`. Cột `card_identifier` chứa giá trị idTag trên dây. ADR-0012 vẫn gọi khái niệm là "sổ đăng ký thẻ `id_tags`" — cần cập nhật ADR (mục 7).
3. **SessionPause có cần bảng riêng không?** Có — `session_pauses` là bảng thật với `paused_at`, `resumed_at`, `pause_cause`, không lưu JSON trong `sessions`. Lý do: cần truy vấn "tổng thời gian tạm dừng" cho `billing_mode = timed` và cần UNIQUE `(session_id, paused_at)`.
4. **Tên bảng thật là gì?** Bảng ở mục 2. Tóm tắt khác tên so với ERD: ChargePoint → `charge_points`; ChargingSession → `sessions`; MeterReading → `meter_values`; RfidCard → `rfid_cards`.

---

## 6. Chỗ mô hình logic của Ân lệch ADR — đã xử lý thế nào

| Chỗ lệch | Xử lý |
|---|---|
| MeterReading chỉ có `ReadingTime`, thiếu `received_at` (ADR-0009 bắt buộc hai đồng hồ) | `meter_values` có `cp_timestamp` (= ReadingTime) **và** `received_at`; `received_at` là khoá partition |
| ChargingSession chỉ có `StartedAt`/`EndedAt` | tách thành `cp_started_at`/`received_started_at`, `cp_stopped_at`/`received_stopped_at` |
| ChargingSession không có `id_tag` nhưng khoá ADR-0010 cần nó | thêm `sessions.id_tag text NOT NULL` (idTag nguyên văn); `rfid_card_id` vẫn là FK tuỳ chọn cho thẻ tra được |
| ChargingSession BK = `TransactionNo`; ADR-0010 cần khoá tự nhiên | giữ cả hai: UNIQUE `transaction_no` + UNIQUE khoá tự nhiên 5 cột |
| ChargePoint thiếu `display_code` (ADR-0009), `current_epoch`, `basic_auth_password_hash` (ADR-0011)    | thêm cả ba vào `charge_points` |
| ERD không có `ocpp_message_log`, `charge_point_connections` (ADR-0005, EXP-01) | tạo ở mức vật lý, ghi rõ "bảng kỹ thuật" |
| MeterReading BK `(ChargingSession, ReadingTime, Measurand)` không thể UNIQUE trên bảng partition | chỉ index thường; dedupe giao cho engine đối soát (mục 3.3) |
| ConnectorStatusEvent gắn `Connector(FK)` nhưng OCPP có `connectorId = 0` (toàn trụ) | thêm `charge_point_id` + `connector_no` (0 = cả trụ, >=1 = súng), `connector_id` null khi 0 |
| ADR-0009 ghi `origin`: `app · rfid_online · rfid_wallet · hmi_password · free_vend` và `payment_mode`: `... · unattributed`; T12/T13 chốt `app_qr · rfid · hmi_password · free_vend` và `... · free` | **dùng giá trị T12/T13** (`origin` giữ nguyên). **Cập nhật 25/10/2026:** `payment_mode` bổ sung `unattributed` (migration 0001) cho idTag lạ. **Cập nhật 01/11/2026:** bỏ `free` (migration 0009), `payment_mode` khớp hẳn ADR-0009/0012 |
| `PACKAGE-DIAGRAM-CSMS.md` gọi bảng là `transactions`, `id_tags`, `remote_commands` | dùng `sessions`, `rfid_cards` theo T11. **Cập nhật 25/10/2026:** `remote_commands` đã tạo ở migration 0001 (mục 3.8) |

---

## 7. Chỗ cần Trí / Khang / Nghĩa xác nhận

Những chỗ tôi phải chọn một giá trị để schema biên dịch được, nhưng không có nguồn chốt. Tôi chọn phương án hẹp nhất và ghi ở đây thay vì tự quyết.

**Cho Trí (WP2):**

> **Cập nhật 25/10/2026:** mục 1 đã được Trí duyệt (giữ nguyên giá trị, **chưa có Khang/Nghĩa duyệt riêng**); mục 2 đã xử lý (ADR có mục "Cập nhật 25/10/2026", Known Gap G6 đóng); mục 3 đã làm (`remote_commands` ở 0001); mục 5 đã làm (`cp_timestamp`). Các mục còn lại giữ nguyên là câu hỏi mở.

1. **Enum chưa có nguồn giá trị** — *đã duyệt bởi Trí 25/10/2026, chưa có Khang/Nghĩa duyệt riêng; 0001 không đổi giá trị nào.* Tôi tự đặt: `user_account_status` (active/suspended/closed), `operator_status` (như trên), `staff_role` (manager/technician), `connector_type` (ccs2/chademo/gbt/type2), `fault_source` (ocpp/driver_report/operator), `maintenance_ticket_status` (open/in_progress/closed), `reservation_hold_mode` (reserve_now/csms_only — suy từ EXP-02), `tariff_band` (off_peak/normal/peak — theo ba khung giờ EVN), `discount_type` (percent/fixed_vnd), `credit_transaction_type` (top_up/session_debit/refund/adjustment), `loyalty_transaction_type` (earn/redeem/expire/adjust).
2. **ADR-0009 / ADR-0012 lệch enum T12/T13** (`origin`, `payment_mode`, tên `id_tags`). Schema theo T12/T13; hai ADR cần một dòng "Ghi chú trạng thái" cập nhật. *01/11/2026: `payment_mode` đã khớp ADR sau 0009; chỉ còn `origin` và tên bảng `rfid_cards` khác ADR, hai ADR đã ghi.*
3. **`remote_commands`** có trong package diagram (module `stations`) nhưng không có trong T10. ~~Tạo ở BE-04 hay thêm vào migration 0001?~~ **Đã thêm vào 0001 (chỉ bảng; code gửi lệnh vẫn là BE-04).** Bảng đặt ở nhóm `ocpp-gateway` trong schema TS (không phải `stations` như package diagram) vì lệnh đi qua gateway; đổi thư mục không ảnh hưởng DB.
4. **`meter_values.session_id NOT NULL`** theo ERD → `MeterValues` không kèm `transactionId` (ngoài phiên) sẽ không lưu được vào bảng này (frame thô vẫn còn trong `ocpp_message_log`). Nếu BE-06 cần lưu cả mẫu ngoài phiên thì đổi thành nullable + thêm `connector_id`.
5. **`connector_status_events.pillar_timestamp`** giữ tên của Ân; các bảng khác dùng `cp_timestamp` (ADR-0009). ~~Có muốn đổi không?~~ **Đã đổi thành `cp_timestamp` ở 0001** (`RENAME COLUMN`, dữ liệu giữ nguyên — có test nâng cấp).
6. **`sessions.stop_reason` là `text`** (không enum) để trụ báo gì cũng ghi được; `connectors.status` lại là enum 9 giá trị theo quyết định T13. Hai cách khác nhau cho hai cột — chấp nhận hay enum hoá `stop_reason` (11 giá trị Reason của OCPP 1.6)?
7. **`users.password_hash`** không có trong T10; thêm vì `users` module xác thực JWT. Nếu đăng nhập OTP thuần thì bỏ.
8. **Partition tạo sẵn 2026-10 → 2027-01**: thử nghiệm M5/M6 (11–12/2026) nằm trong khoảng; dữ liệu khác rơi vào `_default`. Job BullMQ tạo partition kế là việc của BE-06 hay BE-07?

**Cho Khang (WP5 — billing/tariffs):**

9. **`tariff_periods` không có ràng buộc chống chồng khung giờ** giữa các dòng (cần `EXCLUDE USING gist` + extension `btree_gist`). Hiện chỉ UNIQUE 5 cột. Có cần không?
10. **`session_tariff_segments` PK `(session_id, tariff_period_id)`** theo ERD: một phiên không thể đi qua cùng một khung giá hai lần (ví dụ phiên dài qua hai ngày). Với `SESSION_HARD_CAP_H=24` thì vẫn có thể xảy ra ở biên. Chấp nhận, hay đổi PK sang `id` + UNIQUE `(session_id, segment_start)`?
11. ~~**`top_ups.gateway_reference` nullable** (chưa có khi tạo lệnh nạp). ERD để BK — cần xác nhận với luồng VNPay thật: `vnp_TxnRef` do mình sinh (có ngay) hay `vnp_TransactionNo` của VNPay (có sau)?~~ **Đã chốt 26/10/2026, làm ở 0003:** `gateway_reference` = `vnp_TxnRef` (NOT NULL), `vnp_TransactionNo` ở cột mới `gateway_transaction_no`.
12. **`e_invoices.invoice_no` nullable** khi còn `requested`/`failed`.
13. **`promotions.discount_value bigint`** dùng chung cho percent (0..100) và VND; tách hai cột nếu Khang muốn rõ hơn.

**Cho Nghĩa (WP1 — ERD/SDD):**

14. Cập nhật ERD T10 theo mục 6: thêm `received_at` cho MeterReading, cặp `cp_*/received_*` cho ChargingSession, `id_tag` cho ChargingSession, ba cột mới của ChargePoint, và ghi hai bảng kỹ thuật ở phụ lục.
15. ~~`Admin` không có bảng — ERD nên vẽ là role, không vẽ entity.~~ **Thay đổi 04/11/2026:** Ân duyệt ISA đủ ba subtype; DB có bảng `admins` (0011), Logical/Physical ERD vẽ `Admin` là entity. Mục này không còn hiệu lực.

---

## 8. Kiểm chứng đã chạy

```bash
npm run typecheck -w @powerme/csms            # tsc --noEmit, TypeScript 5.9.3 — qua
npx drizzle-kit export --sql                  # DDL sinh từ schema TS, dùng để đối chiếu
```

Đối chiếu SQL viết tay ↔ DDL Drizzle: nạp cả hai vào PGlite (Postgres chạy trong tiến trình, không cần Docker) rồi so `information_schema.columns`, `pg_constraint`, `pg_indexes`, `pg_enum`. Kết quả: **270 cột, 138 ràng buộc, 94 index, 28 enum khớp cả hai phía**; khác biệt duy nhất là partition (Drizzle không biểu diễn được, đúng ADR-0008).

Chạy migration trên PGlite và thử ràng buộc: `connector_no = 3`, `StartTransaction` phát lại, bộ ba súng lệch, hai ví một tài xế, hai đặt chỗ active cùng súng / cùng tài xế, UPDATE/DELETE `ocpp_message_log`, hai `session_debit` một phiên, sự kiện toàn trụ gắn súng — **tất cả bị từ chối đúng**; dòng `meter_values` có `received_at` tháng 10/2026 vào `meter_values_2026_10`, dòng tháng 5/2027 vào `meter_values_default`.

**Cập nhật 25/10/2026 (migration 0001) — đối chiếu bằng máy trên Postgres 17 thật** (script đối chiếu: `drizzle-kit export --sql` nạp vào DB nháp `schema_ts`, `0000 + 0001` nạp vào DB nháp `schema_sql`, so `information_schema.columns`, `pg_constraint`, `pg_indexes`, `pg_enum`, bỏ partition con):

| | SQL (0000+0001) | Drizzle TS | Khớp |
|---|---|---|---|
| cột | 295 | 295 | 295 |
| ràng buộc (PK/UNIQUE/FK/CHECK) | 146 | 146 | 146 |
| index | 100 | 100 | 100 |
| enum | 29 | 29 | 29 |

Hai khác biệt đã xử lý để ra 0 khác biệt: (1) tên FK — SQL dùng `*_fkey` (mặc định Postgres), Drizzle sinh `*_fk`; FK được so theo **định nghĩa** (cột, bảng đích, `ON DELETE`), 53/53 khớp; (2) `requested_at DESC` — Drizzle mặc định sinh `DESC NULLS LAST`, Postgres mặc định `DESC NULLS FIRST`; schema TS khai `.desc().nullsFirst()` cho khớp SQL. Trigger, function, sequence, `COMMENT` không nằm trong phép so (Drizzle không biểu diễn).

**Giới hạn của phép kiểm:** Postgres nhúng của máy dev là **17.x beta** (xem `demo/db-embedded.mjs`); CI chạy Postgres 16.4. Migration chỉ dùng cú pháp có từ Postgres 12 (`ADD VALUE` trong transaction, `RENAME COLUMN`, `ADD COLUMN` trên bảng partition) nên không kỳ vọng khác biệt, nhưng kết quả trên 16.4 do CI xác nhận, không phải do lần chạy cục bộ này.

Áp dụng migration lên Postgres thật — tuần tự, có bảng theo dõi `_migrations`:

```bash
DATABASE_URL=postgresql://… node apps/csms/scripts/migrate.mjs
```

**Migration 0002 (T61):** đã thử áp lên DB có sẵn 0000 + 0001 + dữ liệu (test `migration-0002.integration.test.ts`, và `demo/migrate.mjs` trên DB nháp ở trạng thái 0001): backfill đúng, chạy lại không áp gì. Số cột 297 là đếm bằng truy vấn trên SQL; hai cột mới ở schema TS (`stations.ts`) được khai tay khớp SQL — **chưa chạy lại phép đối chiếu máy `drizzle-kit export` cho 0002**.

**Migration 0003 (T73):** test `migration-0003.integration.test.ts` (31 test) dựng DB ở 0002 có ví, 2 top-up, dòng ledger, hoá đơn, điểm rồi áp 0003 (backfill, dữ liệu còn nguyên, mỗi ràng buộc mới có ca hợp lệ và ca bị từ chối, tiền kiểm 4 kịch bản: `gateway_reference` NULL, top-up `refunded`, giảm giá điểm, ví `closed`). Đã chạy thêm: DB ở 0002 + `demo/seed.sql` bản `main` cũ → `scripts/migrate.mjs` áp 0003 → `scripts/seed-demo.mjs` (seed mới) thoát 0. **Đối chiếu máy chạy lại cho 0003** (`drizzle-kit export --sql` nạp vào DB nháp, sau khi tạo trước 5 sequence nghiệp vụ mà DDL Drizzle tham chiếu, so với DB đã áp 0000 → 0003 trên Postgres 17 beta nhúng): **311/311 cột, 160/160 ràng buộc PK/UNIQUE/FK/CHECK (so cả định nghĩa CHECK), 30/30 enum (so cả thứ tự giá trị), 102/102 index**; khác biệt duy nhất là 6 index của hai bảng partition (`ON ONLY` ở SQL), đúng ADR-0008.

**Migration 0015 (T32):** test `migration-0015.integration.test.ts` dựng DB ngay trước 0015 (0000 → 0014) có ví, top-up và hoá đơn `requested` / `issued` / `failed` rồi áp 0015 (backfill `next_attempt_at`, kiểu/default cột, index, FK và quy tắc xoá, B5, COMMENT, mỗi ràng buộc mới có ca hợp lệ và ca bị từ chối, DB sạch, tiền kiểm hai kịch bản). `scripts/migrate.mjs` áp 0000 → 0015 lên DB trống, chạy lại không áp gì. **Đối chiếu máy** (`drizzle-kit export --sql` nạp vào DB nháp, so với DB đã áp 0000 → 0015 trên Postgres 16.4, trên 8 bảng billing + `admins`): cột, ràng buộc (FK so theo định nghĩa), index, enum khớp; khác biệt duy nhất là `loyalty_transactions_one_earn_per_session` của 0004 chưa có trong `billing.ts` — có từ trước, như `NHAT-KY-ERD-ALIGNMENT.md` mục 3.

DB demo đã có 0000 (dựng trước khi có `_migrations`) được ghi nhận 0000 là đã áp rồi chạy 0001 lên dữ liệu hiện có (đã thử trên DB demo thật và bằng test `migration-0001.integration.test.ts`). Dùng `psql -f` rời từng file vẫn chạy được SQL nhưng không ghi `_migrations`.

---

## 9. Giới hạn đã biết

1. **Không có FK từ `reconciliation_records` tới `ocpp_message_log` (BM02 F11).** `ocpp_message_log` là bảng partition theo `received_at`; Postgres bắt khoá chính của bảng partition chứa cột khoá partition, nên khoá chính là `(id, received_at)`, và một FK chỉ bằng `id` **không thể** tham chiếu tới (FK cần UNIQUE/PK đúng bộ cột được tham chiếu). Muốn có FK thật phải thêm cột `received_at` vào `reconciliation_records` và dùng FK tổng hợp `(message_log_id, message_log_received_at)`; đã cân nhắc và **không làm** — thêm cột chỉ để thoả FK, và chính sách xoá partition cũ (ADR-0007) sẽ phải tính tới FK đó (chưa đánh giá). Hiện tại liên kết là chuỗi `message_log_id=N` nằm trong `resolution` (và trong `session_status_history.note`); không có ràng buộc toàn vẹn, chỉ có quy ước. Tra ngược dùng `ocpp_message_log (id)` kèm khoảng `received_at` của bản ghi đối soát để partition pruning hoạt động.
2. **Dòng có trước 0001 không có `replayed`/`epoch`/`orphaned_at` đáng tin.** `meter_values.replayed` mặc định `false` (không phân biệt được "live" với "chưa phân loại"), `meter_values.epoch` null, `ocpp_message_log.replayed` null (không backfill được vì bảng append-only chặn UPDATE). Console vẫn dựng cờ `replayed` bằng chính `ReplayDetector` từ `cp_timestamp` + epoch nên không phụ thuộc cột mới.
3. **`session_status_history` chỉ ghi chuyển do `SessionsService` thực hiện.** Chuyển #1, #3, #4, #7, #8, #9a, #17 và `HARD_CAP_EXCEEDED` chưa có trigger thật (xem `docs/ITERATION-1-WF03.md` mục 4) nên chưa sinh dòng; khi cài, mọi chỗ gọi `stateMachine.apply` phải đi qua cùng `transition()`.
4. **`remote_commands` mới có bảng.** Không có code ghi/đọc; cột `status` và các CHECK là thiết kế, chưa qua vòng đời thật (BE-04).
5. **Bản ghi đối soát cũ** (trước 0001) giữ dạng `meter_gap` + tiền tố `resolution`; không migrate dữ liệu cũ sang `conflict`/`late_sample` để không sửa bản ghi đối soát đã có người xem. Console có nhánh tương thích.

## RFID credit protection — migration 0031

`rfid_credit_holds`: PK/FK session_id, FK credit_account_id, amount_vnd bigint ≥0, held/released, reason, created_at/updated_at/released_at; release state and timestamp agree. Account FK index plus partial outstanding(account,session). `rfid_stop_jobs`: PK/FK session_id, reason, state, attempts, immutable attempt_limit, FK current_command_id, next_attempt_at, exhausted_at, last_error and timestamps. attempts bounded by positive limit; exhausted requires timestamp. Command FK and partial due indexes. Partial sessions(driver_id,id) for owned RFID csms_billed exposure. No historical reservations or financial writes; [migration journal](NHAT-KY-MIGRATION-0031.md), [ADR 0020](adr/0020-rfid-credit-protection.md).

### Lịch sử vận hành từng súng (T227)

Bảng `connector_admin_events` lưu sự kiện `suspend`, `resume` và `specs_change`. Hai khóa ngoại tham chiếu súng và tài khoản thực hiện. Giá trị trước/sau lưu ở dạng JSONB; lý do sau khi bỏ khoảng trắng đầu/cuối dài từ 1 đến 500 ký tự. Xem [nhật ký migration 0045](NHAT-KY-MIGRATION-0045.md).

## Migration 0046 — booking management and durable command recovery

Migration 0046 follows the numbers set aside for T228 (0044) and T227 (0045).
Reservations retain nullable
vehicle/ETA/tariff snapshots, immutable legacy history semantics, status occurrence
time, operational note/version/time and fixed existing fee policy. New
delivery_state defaults accepted for historical rows, with pending_dispatch,
unknown, rejected and offline alternatives for new commands; expiry_reason
explains reserve or operational unconfirmed expiry or a missing receipt for a
driver cancellation accepted by the charge point. A partial expiry index supports
bounded recovery. Credit is held by active status, without changing the ledger.

reservation_cancellations stores UUID id, reservation FK, user actor FK, cause
(driver/operator), optional reason/key (mandatory for operator), requested_at and
result. Result is pending/unknown/accepted/rejected/offline/cancelled/
expired_unconfirmed/superseded. Unique reservation/key makes replay durable;
a partial unique reservation index serializes pending/unknown/accepted intents.
Note-only reservation_actions remains unchanged. reservation_events retains its
composite note action FK and gains a same-reservation composite cancellation FK.
The cancellation actor and both composite event foreign keys have matching indexes.
Created/status transitions remain trigger-recorded; cancellation_requested is
written atomically with the durable intent. No synthetic legacy events or fee trigger.

Recovery locks credit account before reservation, rechecks DB-time expiry and
current state, processes <=100 candidates with SKIP LOCKED and never performs RPC.
Unconfirmed reservation expiry and uncertain Operator cancellation expiry void
without fee. Rejected/offline Operator requests do not waive normal fees. Ledger
settlement and terminal-state checks prevent refunds or duplicate fees.

driver_charge_intents keeps its nullable verified reservation FK/index, captured
for the correct fulfilled owner/vehicle/connector within three minutes and consumed
once into sessions.reservation_id. Existing sessions FK/unique, physical replay,
RFID and billing behavior remain intact. No full mapping of the preexisting raw
SQL driver_charge_intents table is introduced.


### Lịch sử thông số dòng xe (T229)

`vehicle_model_spec_events` (migration 0048) tham chiếu `vehicle_models` và `users`.
Quan hệ model 1–N event lưu các lần sửa scalar và mapping; actor nullable cho seed/system.
Trigger ghi trước/sau, nguồn và thời điểm trong cùng transaction; append-only để giữ dấu vết.
Mapping loại súng tiếp tục dùng bảng T220 `vehicle_model_connector_types`, không thêm bảng tương thích khác.

### T235 — trụ nhiều súng (migration 0049)

DB chỉ giữ cận dưới: connectors.connector_no >=1; status events và remote_commands >=0
(remote_commands cho phép null). UNIQUE và FK định danh súng giữ nguyên. Model có
connector_count >=1 và jsonb_array_length(connectors)=connector_count. API dùng một
MAX_CONNECTORS_PER_CP=8 trong backend; SQL không đặt trần 8. OCPP log giữ frame thô,
không có cột connector_no riêng. Mã 0 chỉ dùng ngữ nghĩa toàn trụ khi giao thức cho phép.

### Đường cong sạc theo mẫu xe (T251, migration 0053)

`vehicle_charge_curves` (PK `vehicle_model_id, soc_pct`; FK → `vehicle_models`, NO ACTION): điểm
[SoC %, `max_kw`] xe nhận ở SoH 100 %, pin 25–40 °C. `is_assumed` = đường cong của mẫu là giả định;
không giả định thì bắt buộc `source_url` (https, ≤ 500). `source_note` ≤ 300. Nguồn duy nhất là
`simulator/d1-hmi/vehicle-profiles.json`; `apps/csms/scripts/gen-vehicle-curves.mjs` sinh khối SQL vào
`apps/csms/demo/seed-app.sql`, CI chạy `--check`. Seed chạy lại không nhân đôi và không đụng
`updated_at` khi dữ liệu không đổi. `vehicle_models.voltage_class` chỉ được seed đặt khi Admin chưa sửa
mẫu (`specs_updated_by IS NULL`), vì trigger lịch sử ghi actor là `specs_updated_by`. Mẫu không có trong
JSON không có đường cong.

### T245 · Phạm vi khu vực lịch sử (0055, đã gỡ ở 0058)

`sites.region_id` bắt buộc và lập chỉ mục. `regions` giữ mã duy nhất, tên và thời điểm lưu trữ. `operator_region_assignments` dùng khóa ghép `(operator_user_id, region_id)` và lưu người gán. `region_assignment_events` chỉ ghi thêm, lưu hành động gán/bỏ gán, người thực hiện và thời điểm. Cột `operator_staff.site_id` dùng làm trạm ưu tiên để tương thích dashboard hiện tại.

### T270 · Gán trạm trực tiếp (0057)

`sites.operator_user_id` là FK nullable có chỉ mục đến `operator_staff.user_id`. Lịch sử
`site_assignment_events` ghi trạm, Operator, Admin thực hiện, hành động và thời điểm. Lịch sử chỉ
cho phép ghi thêm. Migration 0057 chuyển các quyền T245 có thể xác định người phụ trách duy nhất.
Admin xử lý các trạm còn lại qua API gán trạm trực tiếp. Migration 0058 gỡ schema khu vực sau khi 0057 lưu quyền gán trạm.

### T271 · Thiết bị nhận push và hàng đợi thông báo (0059)

`driver_push_devices` (FK `driver_id` → `drivers`): mã Firebase của từng phiên đăng nhập
(`login_session_id` = claim `sid`, `token_version` = claim `ver` lúc đăng ký), loại `fid` hoặc
`token`, chỉ `android`. `registration_id` UNIQUE; thu hồi thì đặt NULL kèm `revoked_at` và
`revoked_reason` (CHECK cặp), không xoá dòng. Thiết bị còn hiệu lực khi chưa thu hồi,
`token_version = users.token_version`, sid không nằm trong `driver_refresh_revocations` và
`last_seen_at` trong TTL refresh token. `session_notifications` (FK `session_id`, `driver_id`,
`device_id`): hàng đợi gửi push / email kiêm nhật ký kết quả; `device_id` có ⇔ kênh `push`;
`UNIQUE NULLS NOT DISTINCT (session_id, kind, episode_at, channel, device_id)` chống gửi trùng kể cả
sau khởi động lại; partial index `(next_attempt_at) WHERE status = 'pending'` cho worker giữ chỗ có hạn
(`billing/due-rows.ts`). Nhật ký: `docs/NHAT-KY-MIGRATION-0059.md`, ADR-0033.

### ADR-0035 · Admin chính, mã một lần, email và nhật ký tài khoản (0060)

`admins.is_master`: Admin chính duy nhất, cố định (partial unique index `admins_single_master_key`), quản lý Admin khác.
`account_tokens` (FK `user_id`): mã đặt lại mật khẩu (link Admin cho gửi, T272), chỉ lưu SHA-256 32 byte
(`token_hash` UNIQUE), dùng một lần (`used_at`), huỷ khi có mã mới hoặc đổi mật khẩu (`voided_at`).
`account_emails` (FK `user_id`): hàng đợi email tài khoản kiêm nhật ký, cùng cột giữ chỗ có hạn với
`session_notifications` (`next_attempt_at`, `unfinished_claims`, partial index `WHERE status = 'pending'`);
không chứa mã (tạo lúc gửi); mật khẩu ban đầu của email chào mừng chỉ ở dạng mã hoá, xoá khi xong.
`users.activated_at`: NULL = tài khoản nhân viên / Admin chờ kích hoạt (chưa đăng nhập lần nào). `users.password_change_required` (T272): true = mật khẩu do Admin đặt, phải đổi trước khi dùng API khác. `admin_audit_events` (FK `actor_user_id`, `target_user_id`): nhật ký chỉ thêm
(trigger) của thay đổi tài khoản nhạy cảm. Nhật ký: `docs/NHAT-KY-MIGRATION-0060.md`, ADR-0035.

### T257 · Giá đối thủ tham khảo (0062)

`competitor_price_refs`: giá công bố của mạng sạc khác, chỉ để Admin tham khảo trong Pricing Lab. Không luồng tính tiền nào đọc bảng này. Cột `price` giữ số và đơn vị của nguồn. `price_vnd` là số quy đổi do người nhập ghi. `vat_included` NULL nghĩa là nguồn không ghi rõ. `source_date` là text vì có nguồn chỉ ghi năm-tháng. CHECK: `item` (`energy` | `idle`), `unit` (`per_kwh` | `per_minute` | `per_session`), `confidence` (`high` | `medium` | `low`), mã nước 2 chữ hoa, mã tiền 3 chữ hoa, ngày nguồn `YYYY-MM[-DD]`, URL https, giá ≥ 0. UNIQUE `(operator, country, tier, charger_type, item, time_band)`. Migration nạp 24 dòng T258 và chạy lại không nhân đôi. Nhật ký: `docs/NHAT-KY-MIGRATION-0062.md`.

### T259 · Gói thành viên (0063)

`subscription_plans`: phiên bản gói, áp toàn mạng. UNIQUE `(plan_code, version_no)`; mỗi mã tối đa một bản `published` và một bản `draft` (unique một phần). `billing_period` (`monthly` | `annual`), `price_vnd` 1.000–5.000.000. `status` `draft` → `published` → `retired`, khớp `published_at` / `retired_at`. Trigger `subscription_plan_immutable`: bản khác nháp chỉ đổi được `status`, `retired_at`, `updated_at`, không quay lại nháp, không xoá.

`plan_benefits` (FK `plan_id`): `energy_discount_pct` theo `band` (1–50 %) và `extra_grace_min` không có `band` (1–120 phút). Thiếu dòng = 0. UNIQUE NULLS NOT DISTINCT `(plan_id, kind, band)`. Trigger `plan_benefits_immutable` chặn thêm, sửa, xoá khi gói không còn nháp.

`driver_subscriptions` (FK `driver_id` → `drivers`, `plan_id`): gói của tài xế, tối đa một dòng chưa `expired` mỗi tài xế. `status` `active` | `cancel_scheduled` | `expired`; `expired` ⇔ có `ended_at` và `end_reason` ⇔ `next_attempt_at` NULL. `anchor_at` + `anchor_period_no` là mốc tính kỳ theo lịch giờ VN. UNIQUE `(driver_id, idempotency_key)`. Index một phần `(next_attempt_at)` cho vòng quét.

`subscription_periods` (FK `subscription_id`, `credit_transaction_id` UNIQUE): mỗi lần thu phí một dòng, là biên nhận và nguồn số liệu theo ngày. `created_at` là lúc thu do ứng dụng ghi, không DEFAULT; không đọc ngày từ `credit_transactions.created_at`.

Nhật ký: `docs/NHAT-KY-MIGRATION-0063.md`, ADR-0037.
