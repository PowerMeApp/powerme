-- =============================================================================
-- PowerMe CSMS — migration 0050_credit-adjustments-payment-events (T233: điều chỉnh credit thủ
-- công có duyệt, lịch sử trạng thái thanh toán)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0048. Số 0047 (#366) và 0049 (#376) do PR
-- khác giữ chỗ, chưa merge; migrate.mjs sắp theo tên file và chỉ bỏ qua file đã áp, nên 0050 vào
-- trước hai số đó vẫn áp được và ngược lại.
-- Schema Drizzle (apps/csms/src/db/schema/enums.ts, billing.ts) phải khớp với file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0050.md.
--
-- 1. Enum credit_adjustment_status, manual_adjustment_reason, payment_status_event_kind,
--    payment_status_event_source.
-- 2. Bảng credit_adjustments: yêu cầu điều chỉnh credit của Admin. Dưới ngưỡng ghi sổ ngay
--    (applied), trên ngưỡng chờ Admin khác duyệt (pending_approval → applied | rejected). Dòng sổ
--    cái vẫn là credit_transactions `adjustment` + adjustment_reason = 'manual' (qua
--    CreditLedgerService.post), nối bằng credit_transaction_id. Người tạo / lý do / ghi chú / khoá
--    nằm ở đây vì CHECK credit_transactions_session_correction_check (0038) cấm các cột đó trên
--    mọi dòng không phải session_correction — không sửa CHECK đó.
-- 3. Bảng payment_status_events: mỗi chuyển top_ups.status (STM-4) và refunds.status (STM-10) một
--    dòng, ghi cùng transaction bởi billing/payment-status-events.ts (không trigger).
-- 4. Index (mọi FK có index, A5) + COMMENT.
--
-- Không backfill: lịch sử trạng thái cũ không có nguồn (chỉ có log). Bảng mới, không có dữ liệu
-- cũ. FK NO ACTION (C3). Cả file trong MỘT transaction. Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

-- 1. Enum.
CREATE TYPE credit_adjustment_status AS ENUM ('pending_approval', 'applied', 'rejected');
COMMENT ON TYPE credit_adjustment_status IS
  'T233: pending_approval (vượt ngưỡng, chờ Admin khác duyệt) → applied | rejected; applied ngay khi ≤ ngưỡng. applied / rejected là cuối (billing/credit-adjustment-state-machine.ts).';

CREATE TYPE manual_adjustment_reason AS ENUM ('compensation', 'cs_promotion', 'correction', 'other');
COMMENT ON TYPE manual_adjustment_reason IS
  'T233: lý do nội bộ của điều chỉnh credit thủ công (không trả cho app tài xế). Khác credit_adjustment_reason (0036) của dòng sổ cái.';

CREATE TYPE payment_status_event_kind AS ENUM ('top_up', 'refund');

CREATE TYPE payment_status_event_source AS ENUM (
  'create', 'ipn', 'querydr', 'expire', 'admin', 'recheck', 'return', 'system'
);
COMMENT ON TYPE payment_status_event_source IS
  'T233: create = tài xế tạo top-up; ipn / querydr = kết quả thanh toán; expire = hết lịch querydr / hết lượt giữ chỗ (unresolved_04/07, retry_exhausted); admin = thao tác Admin; system = refund do đóng tài khoản. recheck và return giữ chỗ, không có đường ghi (recheck không đổi status; return URL không ghi DB).';

-- 2. Điều chỉnh credit thủ công.
CREATE TABLE credit_adjustments (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id                bigint NOT NULL REFERENCES users (id),
  credit_account_id      bigint NOT NULL REFERENCES credit_accounts (id),
  amount_vnd             bigint NOT NULL,
  reason_code            manual_adjustment_reason NOT NULL,
  note                   text NOT NULL,
  status                 credit_adjustment_status NOT NULL,
  idempotency_key        text NOT NULL,
  created_by             bigint NOT NULL REFERENCES admins (user_id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  decided_by             bigint REFERENCES admins (user_id),
  decided_at             timestamptz,
  decision_note          text,
  credit_transaction_id  bigint REFERENCES credit_transactions (id),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_adjustments_idempotency_key_key UNIQUE (idempotency_key),
  CONSTRAINT credit_adjustments_credit_transaction_id_key UNIQUE (credit_transaction_id),
  CONSTRAINT credit_adjustments_amount_check CHECK (amount_vnd <> 0),
  CONSTRAINT credit_adjustments_note_check CHECK (
    note = btrim(note) AND char_length(note) BETWEEN 10 AND 500
  ),
  CONSTRAINT credit_adjustments_decision_note_check CHECK (
    decision_note IS NULL OR (decision_note = btrim(decision_note) AND char_length(decision_note) BETWEEN 1 AND 500)
  ),
  CONSTRAINT credit_adjustments_idempotency_key_check CHECK (
    char_length(idempotency_key) BETWEEN 8 AND 64
  ),
  CONSTRAINT credit_adjustments_applied_check CHECK (
    (status = 'applied') = (credit_transaction_id IS NOT NULL)
  ),
  CONSTRAINT credit_adjustments_decided_check CHECK (
    (decided_by IS NULL) = (decided_at IS NULL)
    AND (status <> 'pending_approval' OR decided_by IS NULL)
    AND (status <> 'rejected' OR (decided_by IS NOT NULL AND decision_note IS NOT NULL))
    AND (decision_note IS NULL OR status = 'rejected')
  ),
  CONSTRAINT credit_adjustments_four_eyes_check CHECK (
    status <> 'applied' OR decided_by IS NULL OR decided_by <> created_by
  )
);

CREATE INDEX credit_adjustments_user_id_idx ON credit_adjustments (user_id, created_at);
CREATE INDEX credit_adjustments_credit_account_id_idx ON credit_adjustments (credit_account_id);
CREATE INDEX credit_adjustments_created_by_idx ON credit_adjustments (created_by);
CREATE INDEX credit_adjustments_decided_by_idx ON credit_adjustments (decided_by)
  WHERE decided_by IS NOT NULL;
CREATE INDEX credit_adjustments_status_created_idx ON credit_adjustments (status, created_at);

COMMENT ON TABLE credit_adjustments IS
  'T233: điều chỉnh credit thủ công của Admin. Dòng sổ cái (adjustment, manual) chỉ ghi qua CreditLedgerService.post; khoá credit_adjustments trước credit_accounts.';
COMMENT ON COLUMN credit_adjustments.amount_vnd IS
  'Dương = cộng ví, âm = trừ ví. |amount| > CREDIT_ADJUSTMENT_APPROVAL_THRESHOLD_VND → chờ duyệt.';
COMMENT ON COLUMN credit_adjustments.decided_by IS
  'Admin duyệt / từ chối. NULL khi ghi ngay dưới ngưỡng. Duyệt phải khác người tạo (four_eyes_check); người tạo được tự từ chối (= huỷ).';
COMMENT ON COLUMN credit_adjustments.idempotency_key IS
  'Header Idempotency-Key của POST tạo: cùng key + cùng nội dung → trả kết quả cũ; khác → 409.';

-- 3. Lịch sử trạng thái top-up / refund.
CREATE TABLE payment_status_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind           payment_status_event_kind NOT NULL,
  ref_id         bigint NOT NULL,
  from_status    text,
  to_status      text NOT NULL,
  source         payment_status_event_source NOT NULL,
  actor_user_id  bigint REFERENCES users (id),
  at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_status_events_status_check CHECK (
    (kind = 'top_up'
      AND to_status IN ('pending', 'credited', 'failed', 'expired', 'refunded')
      AND (from_status IS NULL OR from_status IN ('pending', 'credited', 'failed', 'expired', 'refunded')))
    OR (kind = 'refund'
      AND to_status IN ('requested', 'done', 'failed')
      AND (from_status IS NULL OR from_status IN ('requested', 'done', 'failed')))
  ),
  CONSTRAINT payment_status_events_change_check CHECK (
    from_status IS NULL OR from_status <> to_status
  ),
  CONSTRAINT payment_status_events_create_check CHECK (
    from_status IS NOT NULL OR source IN ('create', 'admin', 'system')
  ),
  CONSTRAINT payment_status_events_actor_check CHECK (
    CASE WHEN source IN ('create', 'admin') THEN actor_user_id IS NOT NULL
         ELSE actor_user_id IS NULL END
  )
);

CREATE INDEX payment_status_events_ref_idx ON payment_status_events (kind, ref_id, at);
CREATE INDEX payment_status_events_actor_user_id_idx ON payment_status_events (actor_user_id)
  WHERE actor_user_id IS NOT NULL;

COMMENT ON TABLE payment_status_events IS
  'T233: mỗi chuyển top_ups.status / refunds.status một dòng, cùng transaction (billing/payment-status-events.ts). Chỉ thêm, không sửa. Không backfill lịch sử trước 0050.';
COMMENT ON COLUMN payment_status_events.ref_id IS
  'top_ups.id (kind = top_up) hoặc refunds.id (kind = refund). Đa hình nên không có FK; hai bảng đó không xoá dòng.';
COMMENT ON COLUMN payment_status_events.from_status IS
  'NULL khi tạo (top-up pending, refund requested). Text + CHECK theo kind vì hai enum khác nhau.';

COMMIT;
