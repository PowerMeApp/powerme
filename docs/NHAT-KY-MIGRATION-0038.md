# Nhật ký migration 0038 — Admin sửa số tiền phiên bằng bút toán bù (T151)

Ngày 01/12/2026. File `0038_session-credit-correction.sql`, sau 0037 (#307). Ân chốt 01/12: T151 lấy
0038, T172 (Trí, PR #314) lấy 0039; PR nào merge sau thì tự đổi số trước khi merge.

Thêm:

- Enum `credit_adjustment_reason` thêm giá trị `session_correction`.
- Năm cột trên `credit_transactions`, đều nullable:
  - `created_by_user_id bigint` FK `admins(user_id)`, NO ACTION;
  - `note text`;
  - `idempotency_key text`, UNIQUE `credit_transactions_idempotency_key_key`;
  - `points_reversed integer`, `points_not_reversed integer`.
- CHECK `credit_transactions_session_correction_check`, viết hai nhánh:
  - dòng `session_correction`: đủ năm cột, `session_id NOT NULL`, `amount_vnd > 0`;
  - mọi dòng khác: cả năm cột NULL.
- CHECK phụ:
  - `credit_transactions_note_check`: ghi chú đã trim, dài 10–500 ký tự;
  - `credit_transactions_idempotency_key_check`: key dài 8–64 ký tự (schema `IdempotencyKey`, hợp đồng §2.5);
  - `credit_transactions_points_reversed_check`, `credit_transactions_points_not_reversed_check`: ≥ 0.
- Index:
  - `credit_transactions_session_corrections_idx (session_id) WHERE adjustment_reason = 'session_correction'`;
  - `credit_transactions_created_by_user_id_idx … WHERE created_by_user_id IS NOT NULL` (test A5: FK nào cũng có index).

Drizzle: `src/db/schema/enums.ts`, `src/db/schema/billing.ts`. Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md`
(mục `credit_transactions`). ERD vật lý: `diagrams/report4/erd-physical/powerme_physical.dbml`.

## Vì sao

Phiên `csms_billed` đã quyết toán mà bị trừ sai (mất thẻ, tranh chấp, trụ báo sai kWh) hiện chưa có cách
trả lại tiền, nên BR-P54 đang ghi là giới hạn. R3 v2 Table 13 #11 yêu cầu sửa bằng bút toán bù, không sửa
dòng cũ. Mỗi lần Admin sửa ghi một dòng `adjustment` **dương**, lý do `session_correction`, gắn
`session_id` của phiên. Dòng `session_debit` không đổi.

Màn Admin và lần gửi lại cùng Idempotency-Key phải dựng lại được người ghi, ghi chú, số điểm đã trừ và số
điểm không trừ được của từng lần sửa. Sổ cái chỉ thêm dòng, không UPDATE, nên các số này nằm luôn trên
dòng tiền của lần sửa. Cách khác là bảng riêng, hoặc FK từ dòng điểm sang dòng tiền; cách đó cần thêm
bảng hoặc thêm cột trên `loyalty_transactions`, và nhiều dòng điểm của một lần sửa vẫn phải cộng lại.

FK người ghi trỏ `admins(user_id)` như `refunds.requested_by` (B5), để DB đảm bảo người ghi là Admin.

## Transaction

PostgreSQL không cho dùng giá trị enum vừa `ADD VALUE` trong cùng transaction, mà CHECK và index ở đây so
với `'session_correction'`. Vì vậy file có hai transaction, giống 0027:
1. transaction đầu chỉ `ALTER TYPE … ADD VALUE IF NOT EXISTS` rồi COMMIT;
2. transaction sau mới thêm cột và ràng buộc.

`migrate.mjs` và `test/helpers/apply-migrations.ts` gửi cả file bằng một simple query, nên COMMIT ở giữa
có hiệu lực.

## Dữ liệu cũ

Tới 0037 chưa code nào ghi các cột này. Dòng có sẵn để NULL hết, khớp nhánh "không phải lần sửa" của
CHECK. Migration không UPDATE dòng sổ nào, chỉ `RAISE NOTICE` số dòng `adjustment` có sẵn.

## Code đi kèm

- `CreditLedgerService.post`:
  - nhận `ref.correction` (bắt buộc ⇔ `session_correction` ⇔ có `sessionId`), số tiền phải dương;
  - INSERT thêm năm cột.
- `SessionCorrectionService.correct` (mới): khoá phiên → ví → điểm (D9), kiểm trần sau khi khoá, đảo điểm
  rồi ghi dòng tiền.
- `LoyaltyService.reverseForSessionCorrection` + `loyalty-lots.ts`: `adjust` âm có `expires_at` trừ đúng
  một lô (BR-P37); `pointsToReverse`, `planReversal`.
- Route: `operator-api/admin-sessions.ts`.
- Driver API: lịch sử credit thêm `adjustment_reason`.

## Kiểm

`test/migration-0038.integration.test.ts` (T151-14):
- chỉ một file 0038, schema TS khớp;
- áp tới 0037, chèn dòng `adjustment` sẵn, áp 0038 → không lỗi enum, tiền giữ nguyên, cột mới NULL;
- CHECK chặn dòng `session_correction` thiếu từng cột hoặc có tiền âm;
- CHECK chặn dòng loại khác mang cột mới (cả dòng tiền âm);
- ghi chú / key sai độ dài, key trùng, điểm âm, người ghi không phải Admin đều bị từ chối.

`test/migration-0036.integration.test.ts` chỉ kiểm ba giá trị đầu của enum. `erd-alignment*` vẫn đạt.

## Rollback

Lùi code mà giữ DB: không có gì vỡ. Code cũ không ghi `session_correction`, và các cột NULL khớp CHECK.
Lùi hẳn:
- `DROP INDEX` hai index;
- `ALTER TABLE credit_transactions DROP CONSTRAINT` năm CHECK và UNIQUE;
- `DROP COLUMN` năm cột.

Giá trị enum không gỡ được bằng `ALTER TYPE`. Để lại thì vô hại, vì không còn dòng nào dùng.
