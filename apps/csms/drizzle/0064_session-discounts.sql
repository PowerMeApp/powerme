-- =============================================================================
-- PowerMe CSMS — migration 0064_session-discounts (T259 phần K + B: ưu đãi phiên sạc, BR-P74)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0063.
-- Schema Drizzle: apps/csms/src/db/schema/tariffs.ts (session_tariff_segments). Bảng
-- charging_statements chỉ có ở SQL (0004), không có trong schema TS.
-- Nhật ký + cách kiểm: docs/NHAT-KY-MIGRATION-0064.md. Quyết định: ADR-0038.
--
-- 1. session_tariff_segments: milli-VND đã giảm của từng khung, theo gói và theo khuyến mãi.
--    exact_amount_milli_vnd vẫn là tiền TRƯỚC giảm.
-- 2. charging_statements: gói đã áp và hai khoản giảm (VND). Mã khuyến mãi đã áp ở sessions.promotion_id.
--
-- Mọi cột mới có DEFAULT 0 hoặc NULL: phiên đã quyết toán không đổi một đồng, không backfill.
-- FK NO ACTION (C3), có index (A5). Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================
BEGIN;

ALTER TABLE session_tariff_segments
  ADD COLUMN plan_discount_milli_vnd numeric(40, 0) NOT NULL DEFAULT 0,
  ADD COLUMN promo_discount_milli_vnd numeric(40, 0) NOT NULL DEFAULT 0,
  ADD CONSTRAINT session_tariff_segments_discount_check CHECK (
    plan_discount_milli_vnd >= 0 AND promo_discount_milli_vnd >= 0
  );

ALTER TABLE charging_statements
  ADD COLUMN driver_subscription_id bigint REFERENCES driver_subscriptions (id),
  ADD COLUMN plan_discount_vnd bigint NOT NULL DEFAULT 0,
  ADD COLUMN promo_discount_vnd bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT charging_statements_discount_check CHECK (
    plan_discount_vnd >= 0 AND promo_discount_vnd >= 0
    AND (plan_discount_vnd = 0 OR driver_subscription_id IS NOT NULL)
  );

CREATE INDEX charging_statements_driver_subscription_id_idx
  ON charging_statements (driver_subscription_id);

COMMIT;
