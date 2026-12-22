-- =============================================================================
-- PowerMe CSMS — migration 0057_idle-fee (T253 phần C: phí chiếm chỗ trừ vào ví, BR-P67)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0056.
-- Schema Drizzle (apps/csms/src/db/schema/enums.ts, billing.ts, tariffs.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0057.md. Quyết định: ADR-0029 (phần C).
--
-- 1. credit_transaction_type thêm 'idle_fee': phí chiếm chỗ là một dòng sổ cái riêng, không cộng vào
--    session_debit tiền điện. Tối đa một dòng mỗi phiên (unique index một phần), luôn có session_id.
-- 2. session_tariff_snapshots: kết quả tính phí chiếm chỗ — lúc ngừng cấp điện, lúc dừng đếm, lý do,
--    dòng sổ cái (idle_debit_id). Năm cột kết quả cùng NULL (chưa chốt) hoặc cùng có giá trị.
-- 3. Index một phần cho vòng quét (idle_fee_vnd IS NULL).
-- 4. Phiên đã dừng trước migration: chốt 0 phút, 0 đồng, lý do before_rollout — không thu ngược.
--
-- GHI CHÚ VỀ TRANSACTION (như 0027): PostgreSQL không cho DÙNG giá trị enum vừa ADD VALUE trong cùng
-- transaction, mà CHECK và index ở bước 1 tham chiếu 'idle_fee'. Hai transaction tường minh trong một
-- file (migrate.mjs và helper test gửi cả file bằng một simple query). Khối 2 lỗi thì giá trị enum đã
-- commit nhưng _migrations không ghi 0057; chạy lại an toàn nhờ IF NOT EXISTS.
-- FK mới (idle_debit_id) NO ACTION (C3), có index nhờ UNIQUE (A5).
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

-- 1a. Enum (transaction riêng, phải COMMIT trước khi dùng).
BEGIN;
ALTER TYPE credit_transaction_type ADD VALUE IF NOT EXISTS 'idle_fee';
COMMIT;

BEGIN;

-- 1b. Một phiên tối đa một dòng phí chiếm chỗ; dòng luôn gắn phiên.
CREATE UNIQUE INDEX credit_transactions_one_idle_fee_per_session
  ON credit_transactions (session_id) WHERE transaction_type = 'idle_fee';
ALTER TABLE credit_transactions
  ADD CONSTRAINT credit_transactions_idle_fee_check
  CHECK (transaction_type <> 'idle_fee' OR session_id IS NOT NULL);

-- 2. Kết quả tính phí chiếm chỗ trên snapshot.
ALTER TABLE session_tariff_snapshots
  ADD COLUMN delivery_ended_at timestamptz,
  ADD COLUMN idle_ended_at     timestamptz,
  ADD COLUMN idle_end_reason   text,
  ADD COLUMN idle_debit_id     bigint REFERENCES credit_transactions (id),
  ADD CONSTRAINT session_tariff_snapshots_idle_debit_id_key UNIQUE (idle_debit_id),
  ADD CONSTRAINT session_tariff_snapshots_idle_reason_check CHECK (
    idle_end_reason IN ('not_charged', 'offline_stop', 'fault', 'released', 'disconnected',
                        'next_session', 'cap', 'timeout', 'account_closed', 'before_rollout')
  ),
  ADD CONSTRAINT session_tariff_snapshots_idle_result_check CHECK (
    (idle_minutes IS NULL AND idle_fee_vnd IS NULL AND idle_end_reason IS NULL
      AND delivery_ended_at IS NULL AND idle_ended_at IS NULL)
    OR (idle_minutes IS NOT NULL AND idle_fee_vnd IS NOT NULL AND idle_end_reason IS NOT NULL
      AND delivery_ended_at IS NOT NULL AND idle_ended_at IS NOT NULL)
  ),
  ADD CONSTRAINT session_tariff_snapshots_idle_debit_check CHECK (
    (coalesce(idle_fee_vnd, 0) > 0) = (idle_debit_id IS NOT NULL)
  );

-- 3. Vòng quét chỉ đọc snapshot chưa chốt.
CREATE INDEX session_tariff_snapshots_idle_pending_idx
  ON session_tariff_snapshots (session_id) WHERE idle_fee_vnd IS NULL;

-- 4. Phiên đã dừng trước khi triển khai: không thu ngược.
UPDATE session_tariff_snapshots n
SET idle_minutes = 0, idle_fee_vnd = 0, idle_end_reason = 'before_rollout',
    delivery_ended_at = s.received_stopped_at, idle_ended_at = s.received_stopped_at,
    updated_at = now()
FROM sessions s
WHERE s.id = n.session_id AND s.received_stopped_at IS NOT NULL AND n.idle_fee_vnd IS NULL;

COMMENT ON COLUMN session_tariff_snapshots.idle_minutes IS
  'T253 (0056/0057): số phút chiếm chỗ đã tính (gồm phút miễn phí), không vượt mốc trần. NULL = chưa chốt.';
COMMENT ON COLUMN session_tariff_snapshots.idle_fee_vnd IS
  'T253 (0056/0057): phí chiếm chỗ đã thu (VND). NULL = chưa chốt; > 0 ⇔ có idle_debit_id.';
COMMENT ON COLUMN session_tariff_snapshots.delivery_ended_at IS
  'T253 (0057): lúc ngừng cấp điện, giờ CSMS nhận (StopTransaction, hoặc SuspendedEV khi pin đầy). Bắt đầu đếm.';
COMMENT ON COLUMN session_tariff_snapshots.idle_ended_at IS
  'T253 (0057): lúc dừng đếm, giờ CSMS nhận (rút súng, lỗi, mất kết nối, phiên sau, trần, 24 giờ).';
COMMENT ON COLUMN session_tariff_snapshots.idle_end_reason IS
  'T253 (0057): not_charged · offline_stop · fault · released · disconnected · next_session · cap · timeout · account_closed · before_rollout (phiên dừng trước 0057, không thu).';
COMMENT ON COLUMN session_tariff_snapshots.idle_debit_id IS
  'T253 (0057): dòng credit_transactions idle_fee của phiên; NULL khi phí 0.';

COMMIT;
