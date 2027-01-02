-- =============================================================================
-- PowerMe CSMS — migration 0063_subscriptions (T259 phần A: gói thành viên, FR-27, BR-P72, BR-P73)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0062.
-- Schema Drizzle (apps/csms/src/db/schema/enums.ts, billing.ts, subscriptions.ts) phải khớp file này.
-- Nhật ký từng thay đổi + cách kiểm: docs/NHAT-KY-MIGRATION-0063.md. Quyết định: ADR-0037.
--
-- 1. credit_transaction_type thêm 'subscription_fee': phí gói là một dòng sổ cái âm, không gắn
--    top-up, phiên hay đặt chỗ; nối ngược qua subscription_periods.credit_transaction_id.
-- 2. subscription_plans + plan_benefits: gói có phiên bản, draft → published → retired. Bản đã mở
--    bán không sửa được (trigger, SQLSTATE 23514) vì người đang dùng giữ giá và quyền lợi của bản đó.
-- 3. driver_subscriptions: mỗi tài xế tối đa một gói chưa hết hạn.
-- 4. subscription_periods: mỗi lần thu tiền một dòng (biên nhận, nguồn của số liệu theo ngày).
--
-- Mọi mốc giờ của driver_subscriptions và subscription_periods (trừ updated_at) do ứng dụng ghi từ
-- CÙNG một `now`, nên created_at của hai bảng KHÔNG có DEFAULT.
--
-- GHI CHÚ VỀ TRANSACTION (như 0027, 0061): PostgreSQL không cho DÙNG giá trị enum vừa ADD VALUE trong
-- cùng transaction, mà CHECK ở bước 1b tham chiếu 'subscription_fee'. Hai transaction tường minh trong
-- một file; khối 2 lỗi thì chạy lại an toàn nhờ IF NOT EXISTS.
-- FK NO ACTION (C3), mỗi FK có index (A5). Không seed gói nào.
-- Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

-- 1a. Enum (transaction riêng, phải COMMIT trước khi dùng).
BEGIN;
ALTER TYPE credit_transaction_type ADD VALUE IF NOT EXISTS 'subscription_fee';
COMMIT;

BEGIN;

-- 1b. Phí gói: số âm, không tham chiếu.
ALTER TABLE credit_transactions
  ADD CONSTRAINT credit_transactions_subscription_fee_check CHECK (
    transaction_type <> 'subscription_fee'
    OR (amount_vnd < 0 AND top_up_id IS NULL AND session_id IS NULL AND reservation_id IS NULL)
  );

-- 2. Gói.
CREATE TABLE subscription_plans (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_code      text NOT NULL,
  version_no     int NOT NULL,
  name           text NOT NULL,
  description    text,
  billing_period text NOT NULL,
  price_vnd      bigint NOT NULL,
  status         text NOT NULL DEFAULT 'draft',
  created_by     bigint REFERENCES users (id),
  published_by   bigint REFERENCES users (id),
  published_at   timestamptz,
  retired_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subscription_plans_code_version_key UNIQUE (plan_code, version_no),
  CONSTRAINT subscription_plans_code_check CHECK (plan_code ~ '^[A-Z0-9-]{3,30}$' AND version_no >= 1),
  CONSTRAINT subscription_plans_text_check CHECK (
    char_length(name) BETWEEN 1 AND 80
    AND (description IS NULL OR char_length(description) BETWEEN 1 AND 300)
  ),
  CONSTRAINT subscription_plans_period_check CHECK (billing_period IN ('monthly', 'annual')),
  CONSTRAINT subscription_plans_price_check CHECK (price_vnd BETWEEN 1000 AND 5000000),
  CONSTRAINT subscription_plans_status_check CHECK (
    (status = 'draft' AND published_at IS NULL AND published_by IS NULL AND retired_at IS NULL)
    OR (status = 'published' AND published_at IS NOT NULL AND retired_at IS NULL)
    OR (status = 'retired' AND published_at IS NOT NULL AND retired_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX subscription_plans_one_published ON subscription_plans (plan_code) WHERE status = 'published';
CREATE UNIQUE INDEX subscription_plans_one_draft ON subscription_plans (plan_code) WHERE status = 'draft';
CREATE INDEX subscription_plans_created_by_idx ON subscription_plans (created_by);
CREATE INDEX subscription_plans_published_by_idx ON subscription_plans (published_by);

CREATE TABLE plan_benefits (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id bigint NOT NULL REFERENCES subscription_plans (id),
  kind    text NOT NULL,
  band    tariff_band,
  value   int NOT NULL,
  CONSTRAINT plan_benefits_plan_kind_band_key UNIQUE NULLS NOT DISTINCT (plan_id, kind, band),
  CONSTRAINT plan_benefits_value_check CHECK (
    CASE kind
      WHEN 'energy_discount_pct' THEN band IS NOT NULL AND value BETWEEN 1 AND 50
      WHEN 'extra_grace_min' THEN band IS NULL AND value BETWEEN 1 AND 120
      ELSE false
    END
  )
);

-- 3. Gói của tài xế.
CREATE TABLE driver_subscriptions (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  driver_id              bigint NOT NULL REFERENCES drivers (user_id),
  plan_id                bigint NOT NULL REFERENCES subscription_plans (id),
  origin                 text NOT NULL,
  status                 text NOT NULL DEFAULT 'active',
  started_at             timestamptz NOT NULL,
  anchor_at              timestamptz NOT NULL,
  anchor_period_no       int NOT NULL DEFAULT 1,
  current_period_no      int NOT NULL DEFAULT 1,
  current_period_start   timestamptz NOT NULL,
  current_period_end     timestamptz NOT NULL,
  next_attempt_at        timestamptz,
  renewal_deferred_since timestamptz,
  cancelled_at           timestamptz,
  ended_at               timestamptz,
  end_reason             text,
  idempotency_key        text NOT NULL,
  created_at             timestamptz NOT NULL,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_subscriptions_driver_key_key UNIQUE (driver_id, idempotency_key),
  CONSTRAINT driver_subscriptions_origin_check CHECK (origin IN ('purchase', 'switch')),
  CONSTRAINT driver_subscriptions_key_check CHECK (char_length(idempotency_key) BETWEEN 8 AND 64),
  CONSTRAINT driver_subscriptions_period_check CHECK (
    current_period_end > current_period_start
    AND anchor_period_no >= 1 AND current_period_no >= anchor_period_no
  ),
  CONSTRAINT driver_subscriptions_status_check CHECK (
    status IN ('active', 'cancel_scheduled', 'expired')
    AND (status <> 'active' OR cancelled_at IS NULL)
    AND (status <> 'cancel_scheduled' OR cancelled_at IS NOT NULL)
  ),
  CONSTRAINT driver_subscriptions_end_reason_check CHECK (
    end_reason IN ('cancelled', 'term_ended', 'insufficient_credit', 'account_suspended',
                   'account_closed', 'switched')
  ),
  CONSTRAINT driver_subscriptions_expired_check CHECK (
    (status = 'expired') = (ended_at IS NOT NULL)
    AND (status = 'expired') = (end_reason IS NOT NULL)
    AND (status = 'expired') = (next_attempt_at IS NULL)
  )
);
CREATE UNIQUE INDEX driver_subscriptions_one_open ON driver_subscriptions (driver_id) WHERE status <> 'expired';
CREATE INDEX driver_subscriptions_due_idx ON driver_subscriptions (next_attempt_at) WHERE status <> 'expired';
CREATE INDEX driver_subscriptions_plan_id_idx ON driver_subscriptions (plan_id);

-- 4. Kỳ đã thu tiền = biên nhận.
CREATE TABLE subscription_periods (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subscription_id       bigint NOT NULL REFERENCES driver_subscriptions (id),
  period_no             int NOT NULL,
  kind                  text NOT NULL,
  period_start          timestamptz NOT NULL,
  period_end            timestamptz NOT NULL,
  amount_vnd            bigint NOT NULL,
  credit_transaction_id bigint NOT NULL REFERENCES credit_transactions (id),
  created_at            timestamptz NOT NULL,
  CONSTRAINT subscription_periods_sub_no_key UNIQUE (subscription_id, period_no),
  CONSTRAINT subscription_periods_credit_transaction_id_key UNIQUE (credit_transaction_id),
  CONSTRAINT subscription_periods_kind_check CHECK (
    kind IN ('purchase', 'renewal', 'switch') AND (kind = 'renewal') = (period_no > 1)
  ),
  CONSTRAINT subscription_periods_values_check CHECK (
    period_no >= 1 AND amount_vnd > 0 AND period_end > period_start
  )
);
CREATE INDEX subscription_periods_created_at_idx ON subscription_periods (created_at);

-- 5. Chống sửa bản đã mở bán (mẫu tariff_version_immutable, idle_fee_steps_immutable của 0056).
CREATE FUNCTION subscription_plan_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'subscription_plan_immutable: gói % đã mở bán, không xoá được', OLD.id
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (
    NEW.status = 'draft'
    OR to_jsonb(NEW) - '{status,retired_at,updated_at}'::text[]
       <> to_jsonb(OLD) - '{status,retired_at,updated_at}'::text[]
  ) THEN
    RAISE EXCEPTION 'subscription_plan_immutable: gói % đã mở bán, không sửa được', OLD.id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER subscription_plan_immutable BEFORE UPDATE OR DELETE ON subscription_plans
FOR EACH ROW EXECUTE FUNCTION subscription_plan_immutable();

CREATE FUNCTION plan_benefits_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM subscription_plans
  WHERE status <> 'draft'
    AND (id = CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.plan_id END
      OR id = CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.plan_id END);
  IF FOUND THEN
    RAISE EXCEPTION 'subscription_plan_immutable: quyền lợi của gói đã mở bán không sửa được'
      USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER plan_benefits_immutable BEFORE INSERT OR UPDATE OR DELETE ON plan_benefits
FOR EACH ROW EXECUTE FUNCTION plan_benefits_immutable();

COMMENT ON TABLE subscription_plans IS
  'T259 (0063, BR-P72): phiên bản gói thành viên, áp toàn mạng. draft → published → retired; bản đã mở bán không sửa được (trigger subscription_plan_immutable).';
COMMENT ON TABLE plan_benefits IS
  'T259 (0063): quyền lợi của một phiên bản gói. energy_discount_pct theo khung giờ (%), extra_grace_min (phút miễn phí chiếm chỗ thêm). Thiếu dòng = 0.';
COMMENT ON TABLE driver_subscriptions IS
  'T259 (0063, STM-12): gói của tài xế. Tối đa một dòng chưa expired mỗi tài xế. Mốc giờ do ứng dụng ghi từ một now.';
COMMENT ON COLUMN driver_subscriptions.anchor_at IS
  'Mốc neo tính kỳ theo lịch giờ VN: cuối kỳ n = anchor_at + (n - anchor_period_no + 1) tháng (gói năm × 12). Đặt lại khi gia hạn trễ quá 48 giờ.';
COMMENT ON COLUMN driver_subscriptions.next_attempt_at IS
  'Lúc vòng quét subscription-renew xét gói. NULL ⇔ expired.';
COMMENT ON COLUMN driver_subscriptions.renewal_deferred_since IS
  'Lần đầu hoãn gia hạn vì tiền đang bị giữ; quá 24 giờ thì hết hạn. NULL = không hoãn.';
COMMENT ON TABLE subscription_periods IS
  'T259 (0063): mỗi lần thu phí gói một dòng — biên nhận của tài xế, nguồn của subscription-stats. Không có hoá đơn VAT.';

COMMIT;
