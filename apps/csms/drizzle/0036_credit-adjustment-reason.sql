-- =============================================================================
-- PowerMe CSMS — migration 0036_credit-adjustment-reason (T162, WF-02 D6 đóng tài khoản)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0035. Schema Drizzle
-- (apps/csms/src/db/schema/enums.ts, billing.ts) phải khớp.
--
-- Vì sao: đóng tài khoản (D6, bổ sung 29/11) ghi hai loại dòng `adjustment` âm khác nghĩa —
-- phần dư không hoàn được (D6 d) và tài xế từ bỏ số dư (waive, D-AG). Gọi lại lệnh đóng phải
-- dựng lại đúng từng số từ sổ, nên mỗi dòng adjustment mang lý do. D6 (b) cũ nhận ra dòng ghi
-- lúc đóng bằng `created_at = closed_at`; lọc theo lý do không phụ thuộc thời điểm và không lẫn
-- dòng ghi tay.
--
-- Giá trị:
--   manual                  dòng ghi tay / dữ liệu test / mọi dòng adjustment có trước 0036;
--                           không code nghiệp vụ nào ghi (D6 b không bao giờ đếm loại này)
--   closure_non_refundable  phần dư không hoàn được lúc đóng (vd. phần giảm giá bằng điểm)
--   closure_waiver          tài xế chọn từ bỏ số dư lúc đóng
--
-- Tiền kiểm: tới 0035 không code nào ghi `adjustment` (seed chỉ ghi top_up); dòng có sẵn chỉ có
-- thể do ghi tay / test → gán `manual`, báo số dòng bằng NOTICE. Đây là lần duy nhất UPDATE
-- dòng sổ cái: chỉ điền cột metadata mới, không đổi tiền / số dư (bảng không có trigger
-- append-only).
--
-- Một transaction. Áp dụng: node apps/csms/scripts/migrate.mjs (hoặc helper
-- test/helpers/apply-migrations.ts).
-- =============================================================================

BEGIN;

CREATE TYPE credit_adjustment_reason AS ENUM ('manual', 'closure_non_refundable', 'closure_waiver');

ALTER TABLE credit_transactions ADD COLUMN adjustment_reason credit_adjustment_reason;

DO $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n FROM credit_transactions WHERE transaction_type = 'adjustment';
  RAISE NOTICE '0036: % dòng adjustment có sẵn được gán adjustment_reason = manual', n;
END
$$;

UPDATE credit_transactions SET adjustment_reason = 'manual' WHERE transaction_type = 'adjustment';

ALTER TABLE credit_transactions
  ADD CONSTRAINT credit_transactions_adjustment_reason_check
  CHECK ((transaction_type = 'adjustment') = (adjustment_reason IS NOT NULL));

COMMENT ON COLUMN credit_transactions.adjustment_reason IS
  'T162/D6: lý do của dòng adjustment — bắt buộc khi transaction_type = adjustment, NULL với loại khác. manual = ghi tay / test / dòng trước 0036; closure_non_refundable, closure_waiver = ghi lúc đóng tài khoản.';

COMMIT;
