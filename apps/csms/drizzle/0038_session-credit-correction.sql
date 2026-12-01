-- =============================================================================
-- PowerMe CSMS — migration 0038_session-credit-correction (T151, BR-P54, BR-P37)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0037. Schema Drizzle
-- (apps/csms/src/db/schema/enums.ts, billing.ts) phải khớp.
--
-- Vì sao: phiên csms_billed đã quyết toán bị trừ sai (mất thẻ, tranh chấp, trụ báo sai kWh) chưa
-- có cách trả lại tiền. R3 v2 Table 13 #11: sửa bằng bút toán bù, không sửa dòng session_debit.
-- Admin ghi một dòng `adjustment` DƯƠNG lý do `session_correction` cho phiên; dòng đó phải mang
-- người ghi, ghi chú, khoá chống trùng (Idempotency-Key) và số điểm đã trừ / không trừ được của
-- lần sửa (BR-P37), để màn hình và lần gửi lại dựng đúng kết quả mà không UPDATE sổ cái.
--
-- Giá trị / cột mới:
--   credit_adjustment_reason + session_correction  Admin trả lại tiền của một phiên (T151)
--   created_by_user_id   Admin ghi (FK admins, như refunds.requested_by — B5)
--   note                 lý do Admin nhập, 10–500 ký tự sau trim
--   idempotency_key      Idempotency-Key của request, UNIQUE toàn bảng (8–64 ký tự, hợp đồng §2.5)
--   points_reversed      điểm đã trừ ở lần sửa này
--   points_not_reversed  điểm cần trừ mà tài khoản không còn (bỏ qua, không để điểm âm)
-- Năm cột có giá trị ⇔ adjustment_reason = session_correction (CHECK hai nhánh), và khi đó
-- session_id NOT NULL, amount_vnd > 0.
--
-- Tiền kiểm: tới 0037 không code nào ghi các cột này; dòng có sẵn để NULL, không UPDATE dòng sổ
-- nào. NOTICE báo số dòng adjustment có sẵn (đều có lý do khác session_correction).
--
-- GHI CHÚ VỀ TRANSACTION: PostgreSQL không cho DÙNG giá trị enum vừa ADD VALUE trong cùng
-- transaction (CHECK / index so với 'session_correction'). Như 0027: transaction 1 chỉ thêm giá
-- trị và COMMIT, transaction 2 mới dùng (migrate.mjs và helper test gửi cả file bằng một simple
-- query, COMMIT ở giữa có hiệu lực).
--
-- Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper test/helpers/apply-migrations.ts).
-- =============================================================================

-- 1. Enum (transaction riêng, phải COMMIT trước khi dùng).
BEGIN;
ALTER TYPE credit_adjustment_reason ADD VALUE IF NOT EXISTS 'session_correction';
COMMIT;

BEGIN;

DO $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n FROM credit_transactions WHERE transaction_type = 'adjustment';
  RAISE NOTICE '0038: % dòng adjustment có sẵn, các cột mới để NULL', n;
END
$$;

-- 2. Cột của lần sửa phiên.
ALTER TABLE credit_transactions
  ADD COLUMN created_by_user_id bigint REFERENCES admins (user_id),
  ADD COLUMN note text,
  ADD COLUMN idempotency_key text,
  ADD COLUMN points_reversed integer,
  ADD COLUMN points_not_reversed integer;

ALTER TABLE credit_transactions
  ADD CONSTRAINT credit_transactions_idempotency_key_key UNIQUE (idempotency_key);

-- 3. CHECK: dòng session_correction luôn đủ năm cột + phiên + tiền dương; mọi dòng khác để cả năm
--    cột NULL. Viết hai nhánh tường minh (không dùng "A = B": amount_vnd > 0 nằm trong B thì dòng
--    tiền âm mang cột vẫn lọt). IS NOT DISTINCT FROM vì adjustment_reason NULL ở dòng không phải
--    adjustment (NULL = '…' cho NULL, CHECK để lọt).
ALTER TABLE credit_transactions
  ADD CONSTRAINT credit_transactions_session_correction_check CHECK (
    CASE WHEN adjustment_reason IS NOT DISTINCT FROM 'session_correction' THEN
      created_by_user_id IS NOT NULL AND note IS NOT NULL AND idempotency_key IS NOT NULL
      AND session_id IS NOT NULL AND points_reversed IS NOT NULL
      AND points_not_reversed IS NOT NULL AND amount_vnd > 0
    ELSE
      created_by_user_id IS NULL AND note IS NULL AND idempotency_key IS NULL
      AND points_reversed IS NULL AND points_not_reversed IS NULL
    END
  ),
  ADD CONSTRAINT credit_transactions_note_check
    CHECK (note IS NULL OR (note = btrim(note) AND char_length(note) BETWEEN 10 AND 500)),
  ADD CONSTRAINT credit_transactions_idempotency_key_check
    CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 8 AND 64),
  ADD CONSTRAINT credit_transactions_points_reversed_check
    CHECK (points_reversed IS NULL OR points_reversed >= 0),
  ADD CONSTRAINT credit_transactions_points_not_reversed_check
    CHECK (points_not_reversed IS NULL OR points_not_reversed >= 0);

-- 4. Index: các lần sửa của một phiên (màn Admin, kiểm trần); FK người ghi (test A5).
CREATE INDEX credit_transactions_session_corrections_idx ON credit_transactions (session_id)
  WHERE adjustment_reason = 'session_correction';
CREATE INDEX credit_transactions_created_by_user_id_idx ON credit_transactions (created_by_user_id)
  WHERE created_by_user_id IS NOT NULL;

COMMENT ON COLUMN credit_transactions.created_by_user_id IS
  'T151: Admin ghi lần sửa phiên (session_correction); NULL với mọi dòng khác.';
COMMENT ON COLUMN credit_transactions.note IS
  'T151: ghi chú của Admin cho lần sửa phiên, 10–500 ký tự đã trim; NULL với mọi dòng khác.';
COMMENT ON COLUMN credit_transactions.idempotency_key IS
  'T151: Idempotency-Key của request sửa phiên, UNIQUE (gửi lại cùng key trả kết quả cũ).';
COMMENT ON COLUMN credit_transactions.points_reversed IS
  'T151/BR-P37: điểm đã trừ ở lần sửa phiên này.';
COMMENT ON COLUMN credit_transactions.points_not_reversed IS
  'T151/BR-P37: điểm cần trừ nhưng tài khoản không còn (bỏ qua, không để điểm âm).';

COMMIT;
