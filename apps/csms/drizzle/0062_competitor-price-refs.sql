-- =============================================================================
-- PowerMe CSMS — migration 0062_competitor-price-refs (T257-B: giá đối thủ tham khảo cho Pricing Lab)
--
-- Migration VIẾT TAY (ADR-0008), áp LÊN DB đã có 0000 … 0056. 0057–0061 do PR khác giữ (T270, T271-A,
-- T253-C, …); migrate.mjs áp theo tên file và chỉ bỏ qua file đã áp, nên vào trước vẫn chạy. File này
-- không tham chiếu bảng nào khác.
-- Schema Drizzle (apps/csms/src/db/schema/competitor-prices.ts) phải khớp với file này.
-- Nhật ký + cách kiểm: docs/NHAT-KY-MIGRATION-0062.md.
--
-- 1. Bảng competitor_price_refs: giá công bố của các mạng sạc khác (Việt Nam và nước ngoài), chỉ để
--    tham khảo khi Admin đặt giá nháp. Không cột nào nối vào tính tiền.
--    vat_included NULL = nguồn không ghi rõ (unknown). source_date là text vì có nguồn chỉ ghi năm-tháng.
--    price giữ nguyên số và đơn vị của nguồn; price_vnd là số đã quy đổi do người nhập dữ liệu ghi.
-- 2. Nạp 24 dòng dữ liệu T258 (Ân, kiểm 23/12/2026), chép nguyên, không sửa số.
--
-- Chạy lại không lỗi và không nhân đôi: CREATE TABLE IF NOT EXISTS + UNIQUE (operator, country, tier,
-- charger_type, item, time_band) + ON CONFLICT DO NOTHING. Không FK nên không cần index phụ (24 dòng).
-- Cả file trong MỘT transaction. Áp dụng: node apps/csms/scripts/migrate.mjs.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS competitor_price_refs (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator      varchar(100) NOT NULL,
  country       char(2) NOT NULL,
  tier          varchar(100) NOT NULL,
  charger_type  varchar(50) NOT NULL,
  item          varchar(16) NOT NULL,
  time_band     varchar(100) NOT NULL,
  price         numeric(14, 4) NOT NULL,
  currency      char(3) NOT NULL,
  unit          varchar(16) NOT NULL,
  price_vnd     bigint NOT NULL,
  vat_included  boolean,
  source_url    varchar(500) NOT NULL,
  source_date   text NOT NULL,
  check_date    date NOT NULL,
  confidence    varchar(8) NOT NULL,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT competitor_price_refs_item_check CHECK (item IN ('energy', 'idle')),
  CONSTRAINT competitor_price_refs_unit_check CHECK (unit IN ('per_kwh', 'per_minute', 'per_session')),
  CONSTRAINT competitor_price_refs_confidence_check CHECK (confidence IN ('high', 'medium', 'low')),
  CONSTRAINT competitor_price_refs_country_check CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT competitor_price_refs_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT competitor_price_refs_source_date_check CHECK (source_date ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$'),
  CONSTRAINT competitor_price_refs_source_url_check CHECK (source_url ~ '^https://'),
  CONSTRAINT competitor_price_refs_price_check CHECK (price >= 0 AND price_vnd >= 0),
  CONSTRAINT competitor_price_refs_key UNIQUE (operator, country, tier, charger_type, item, time_band)
);
COMMENT ON TABLE competitor_price_refs IS
  'T257: giá công bố của mạng sạc khác, chỉ để tham khảo khi đặt giá nháp; không dùng để tính tiền.';
COMMENT ON COLUMN competitor_price_refs.vat_included IS 'NULL = nguồn không ghi rõ đã gồm VAT hay chưa.';
COMMENT ON COLUMN competitor_price_refs.price_vnd IS 'Giá quy đổi sang VND do người nhập ghi (không tự quy đổi).';
COMMENT ON COLUMN competitor_price_refs.source_date IS 'Ngày của nguồn: YYYY-MM-DD hoặc YYYY-MM khi nguồn chỉ ghi tháng.';
COMMENT ON COLUMN competitor_price_refs.check_date IS 'Ngày nhóm đối chiếu nguồn; quá 90 ngày thì API báo stale.';

INSERT INTO competitor_price_refs (operator, country, tier, charger_type, item, time_band, price,
  currency, unit, price_vnd, vat_included, source_url, source_date, check_date, confidence, note)
VALUES
  ('V-Green', 'VN', 'standard', 'AC+DC', 'energy', 'all day', 3858, 'VND', 'per_kwh', 3858, true, 'https://vgreen.net/vi/san-pham-dich-vu', '2024-03-19', '2026-12-23', 'high', 'Flat price since 19/03/2024. Many VinFast owners charge free under VinFast policy.'),
  ('V-Green', 'VN', 'standard', 'DC', 'idle', 'minute 1-10', 0, 'VND', 'per_minute', 0, true, 'https://vgreen.net/vi/san-pham-dich-vu', '2025-11-01', '2026-12-23', 'high', 'Grace period after charging ends'),
  ('V-Green', 'VN', 'standard', 'DC', 'idle', 'minute 11-60', 1000, 'VND', 'per_minute', 1000, true, 'https://vgreen.net/vi/san-pham-dich-vu', '2025-11-01', '2026-12-23', 'high', 'Cap 1,000,000 VND per time (cap reported by a dealer site)'),
  ('V-Green', 'VN', 'standard', 'DC', 'idle', 'minute 61-120', 2000, 'VND', 'per_minute', 2000, true, 'https://vgreen.net/vi/san-pham-dich-vu', '2025-11-01', '2026-12-23', 'high', NULL),
  ('V-Green', 'VN', 'standard', 'DC', 'idle', 'minute 121+', 4000, 'VND', 'per_minute', 4000, true, 'https://vgreen.net/vi/san-pham-dich-vu', '2025-11-01', '2026-12-23', 'high', NULL),
  ('Charge+', 'VN', 'standard', 'DC', 'energy', '09:00-22:00', 8000, 'VND', 'per_kwh', 8000, true, 'https://www.chargeplus.com/vn-viet/timeofusepricing', '2026-11-01', '2026-12-23', 'high', 'Time-of-use programme at 16 stations'),
  ('Charge+', 'VN', 'off-peak', 'DC', 'energy', '22:00-09:00', 6400, 'VND', 'per_kwh', 6400, true, 'https://www.chargeplus.com/vn-viet/timeofusepricing', '2026-11-01', '2026-12-23', 'high', 'Same 16 stations, 20% lower'),
  ('Charge+', 'VN', 'standard', 'AC', 'energy', 'all day', 6000, 'VND', 'per_kwh', 6000, NULL, 'https://vnexpress.net/sac-oto-dien-tai-viet-nam-ton-bao-nhieu-tien-4903387.html', '2025-06', '2026-12-23', 'low', 'AC 22 kW. News from June 2025, not confirmed on the operator page'),
  ('EBOOST', 'VN', 'standard', 'not stated', 'energy', 'all day', 7900, 'VND', 'per_kwh', 7900, NULL, 'https://eboost.vn/vi/goi-sac-va-uu-dai/', '2026-03-10', '2026-12-23', 'medium', 'DERIVED: 100 kWh package is 6,990/kWh stated as 12% saving, so base is about 7,900. Base price is not printed on the page'),
  ('EBOOST', 'VN', 'package 100 kWh', 'not stated', 'energy', 'all day', 6990, 'VND', 'per_kwh', 6990, NULL, 'https://eboost.vn/vi/goi-sac-va-uu-dai/', '2026-03-10', '2026-12-23', 'high', '699,000 VND, valid 30 days'),
  ('EBOOST', 'VN', 'package 300 kWh', 'not stated', 'energy', 'all day', 6497, 'VND', 'per_kwh', 6497, NULL, 'https://eboost.vn/vi/goi-sac-va-uu-dai/', '2026-03-10', '2026-12-23', 'high', '1,949,000 VND, valid 90 days'),
  ('EBOOST', 'VN', 'package 600 kWh', 'not stated', 'energy', 'all day', 5998, 'VND', 'per_kwh', 5998, NULL, 'https://eboost.vn/vi/goi-sac-va-uu-dai/', '2026-03-10', '2026-12-23', 'high', '3,599,000 VND, valid 180 days'),
  ('EverCharge', 'VN', 'standard', 'not stated', 'energy', '00:00-04:00', 2950, 'VND', 'per_kwh', 2950, NULL, 'https://vnexpress.net/sac-oto-dien-tai-viet-nam-ton-bao-nhieu-tien-4903387.html', '2025-06', '2026-12-23', 'low', 'One station in Vinh Phuc, June 2025. Check the app before use'),
  ('EverCharge', 'VN', 'standard', 'not stated', 'energy', '04:00-09:30', 3489, 'VND', 'per_kwh', 3489, NULL, 'https://vnexpress.net/sac-oto-dien-tai-viet-nam-ton-bao-nhieu-tien-4903387.html', '2025-06', '2026-12-23', 'low', 'Same station and date'),
  ('IONITY', 'DE', 'direct (no account)', 'DC', 'energy', 'all day', 0.72, 'EUR', 'per_kwh', 20660, true, 'https://ladechef.de/tarife/ionity/', '2026-12-14', '2026-12-23', 'medium', 'Minimum price, some sites higher'),
  ('IONITY', 'DE', 'app, no plan', 'DC', 'energy', 'all day', 0.68, 'EUR', 'per_kwh', 19512, true, 'https://ladechef.de/tarife/ionity/', '2026-12-14', '2026-12-23', 'medium', 'Minimum price'),
  ('IONITY', 'DE', 'Motion plan', 'DC', 'energy', 'all day', 0.51, 'EUR', 'per_kwh', 14634, true, 'https://ladechef.de/tarife/ionity/', '2026-12-14', '2026-12-23', 'medium', 'Plan fee 5.99 EUR/month. Another site lists 0.53 for the annual plan'),
  ('IONITY', 'DE', 'Power plan', 'DC', 'energy', 'all day', 0.41, 'EUR', 'per_kwh', 11764, true, 'https://ladechef.de/tarife/ionity/', '2026-12-14', '2026-12-23', 'medium', 'Plan fee 11.99 EUR/month. Another site lists 0.42 for the annual plan'),
  ('Tesla Supercharger', 'US', 'non-Tesla, no plan', 'DC', 'energy', 'average', 0.65, 'USD', 'per_kwh', 17121, false, 'https://evcostguide.com/tesla-supercharger-cost/', '2026-11', '2026-12-23', 'medium', 'US average, varies by site and hour'),
  ('Tesla Supercharger', 'US', 'member', 'DC', 'energy', 'average', 0.44, 'USD', 'per_kwh', 11590, false, 'https://evcostguide.com/tesla-supercharger-cost/', '2026-11', '2026-12-23', 'medium', 'Plan fee 12.99 USD/month for non-Tesla cars'),
  ('Tesla Supercharger', 'US', 'all', 'DC', 'idle', 'busy site, after 5 min', 0.5, 'USD', 'per_minute', 13170, false, 'https://ev.guru/en-us/magazine/tesla-supercharger-cost-non-tesla-ev-2026/', '2026-11', '2026-12-23', 'medium', 'Congestion fee, only when the site is busy'),
  ('Electrify America', 'US', 'guest', 'DC', 'energy', 'example', 0.56, 'USD', 'per_kwh', 14750, false, 'https://evmilecost.com/public-charging-networks-and-memberships/electrify-america-vs-tesla-supercharger-cost/', '2026-12', '2026-12-23', 'medium', 'Varies by station. The operator page prints no amount'),
  ('Electrify America', 'US', 'Pass+', 'DC', 'energy', 'example', 0.42, 'USD', 'per_kwh', 11063, false, 'https://evmilecost.com/public-charging-networks-and-memberships/electrify-america-vs-tesla-supercharger-cost/', '2026-12', '2026-12-23', 'medium', 'Plan fee 7 USD/month, about 25% saving'),
  ('Electrify America', 'US', 'all', 'DC', 'idle', 'after 10 min', 0.4, 'USD', 'per_minute', 10536, false, 'https://evmilecost.com/public-charging-networks-and-memberships/electrify-america-vs-tesla-supercharger-cost/', '2026-12', '2026-12-23', 'medium', NULL)
ON CONFLICT ON CONSTRAINT competitor_price_refs_key DO NOTHING;

COMMIT;
