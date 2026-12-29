-- Dữ liệu mẫu cho demo Review 2 (BE-09) — nạp bằng script trong repo để demo lặp lại được.
--
-- Vì sao tồn tại: hướng dẫn Review 2 mục 9.2 yêu cầu dữ liệu mẫu được nạp bằng script, không gõ
-- tay. File này idempotent (ON CONFLICT DO NOTHING / WHERE NOT EXISTS): chạy lại không nhân đôi
-- dòng và không đụng tới phiên/meter đã phát sinh. Muốn làm lại từ đầu: `npm run demo:reset`.
--
-- Tên cột/enum đối chiếu với src/db/schema/*.ts và drizzle/0000_init.sql + 0001_quyet-dinh-be-11.sql.
-- Quyết định đáng chú ý:
--   * Trụ seed ở lifecycle 'awaiting_connection' — đúng như test tích hợp EXP-01. Gateway
--     (connection-registry.open) tự chuyển sang 'in_service' khi socket mở, không chờ Boot (STM-3).
--   * Hai connector (1, 2), mặc định status 'Unavailable' cho tới StatusNotification đầu tiên.
--   * Thẻ lạ KHÔNG được seed (kịch bản DS-03c cần một idTag không có trong rfid_cards).
--   * Giá VND/kWh ở đây là GIÁ MẪU để demo, không phải biểu giá thật của PowerMe.

BEGIN;

-- Operator + site (TP.HCM) -------------------------------------------------------------
INSERT INTO operators (tax_code, legal_name, address, status)
VALUES ('0312345678', 'Cong ty PowerMe Demo', '1 Nguyen Hue, Quan 1, TP.HCM', 'active')
ON CONFLICT ON CONSTRAINT operators_tax_code_key DO NOTHING;

INSERT INTO sites (site_code, operator_id, site_name, address, latitude, longitude)
SELECT 'HCM-DEMO-01', o.id, 'Tram sac demo Quan 1', '1 Nguyen Hue, Quan 1, TP.HCM', 10.776889, 106.700806
FROM operators o
WHERE o.tax_code = '0312345678'
ON CONFLICT ON CONSTRAINT sites_site_code_key DO NOTHING;

-- Trụ D1-120 và hai súng ---------------------------------------------------------------
INSERT INTO charge_points (
  serial_number, display_code, site_id, model, firmware_version, rated_power_kw,
  lifecycle, reports_soc, supports_reservation
)
SELECT 'RH24D1-00001', 'PM-D1-HCM-0001', s.id, 'D1-120', '4.0.4.22', 120,
       'awaiting_connection', true, true
FROM sites s
WHERE s.site_code = 'HCM-DEMO-01'
ON CONFLICT ON CONSTRAINT charge_points_serial_number_key DO NOTHING;

INSERT INTO connectors (charge_point_id, connector_no, connector_type, max_power_kw)
SELECT cp.id, n.no, 'ccs2', 60
FROM charge_points cp
CROSS JOIN (VALUES (1), (2)) AS n(no)
WHERE cp.serial_number = 'RH24D1-00001'
ON CONFLICT ON CONSTRAINT connectors_charge_point_id_connector_no_key DO NOTHING;

-- Hai tài xế mẫu, mỗi người Charging Credit 500.000 VND -----------------------------------
-- Tài xế thứ hai (T110) giữ thẻ DEMO-CARD-0002 cho súng B, thay thẻ ví DEMO-WALLET-0001 đã bỏ.
-- BE-30: số GIẢ dạng E.164 (users_phone_number_key UNIQUE từ 0017). Số đã có người khác dùng thì
-- tạo tài xế mẫu không có số, thay vì làm hỏng cả seed.
INSERT INTO users (email, full_name, phone_number, role, account_status)
SELECT v.email, v.full_name,
       CASE WHEN EXISTS (SELECT 1 FROM users x WHERE x.phone_number = v.phone) THEN NULL ELSE v.phone END,
       'driver', 'active'
FROM (VALUES
  ('driver.demo@powerme.test', 'Nguyen Van Demo', '+84900000001'),
  ('driver2.demo@powerme.test', 'Tran Thi Demo', '+84900000002')
) AS v(email, full_name, phone)
ON CONFLICT ON CONSTRAINT users_email_key DO NOTHING;

INSERT INTO drivers (user_id, consent_version, consent_given_at)
SELECT u.id, '2026-09', now()
FROM users u
WHERE u.email IN ('driver.demo@powerme.test', 'driver2.demo@powerme.test')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO credit_accounts (driver_id, status, balance_vnd)
SELECT u.id, 'active', 500000
FROM users u
WHERE u.email IN ('driver.demo@powerme.test', 'driver2.demo@powerme.test')
ON CONFLICT ON CONSTRAINT credit_accounts_driver_id_key DO NOTHING;

-- Sổ cái cần một top_up làm gốc (CHECK credit_transactions_top_up_check).
-- expires_at bắt buộc từ migration 0003 (BR-P13: tạo + 15 phút); created_at mặc định now().
INSERT INTO top_ups (
  gateway_reference, credit_account_id, amount_vnd, points_discount_vnd, amount_paid_vnd,
  status, idempotency_key, expires_at, completed_at
)
SELECT v.ref, ca.id, 500000, 0, 500000, 'credited', v.idem,
       now() + interval '15 minutes', now()
FROM credit_accounts ca
JOIN users u ON u.id = ca.driver_id
JOIN (VALUES
  ('driver.demo@powerme.test', 'DEMO-TOPUP-0001', 'demo-seed-topup-0001'),
  ('driver2.demo@powerme.test', 'DEMO-TOPUP-0002', 'demo-seed-topup-0002')
) AS v(email, ref, idem) ON v.email = u.email
-- Không chỉ tên constraint: UNIQUE idempotency đổi tên ở 0019, mà seed còn chạy trên DB trước 0019
-- (test migration-0017). Trùng gateway_reference / key của chính các dòng này cũng bỏ qua.
ON CONFLICT DO NOTHING;

INSERT INTO credit_transactions (
  credit_account_id, entry_no, transaction_type, amount_vnd, balance_after_vnd, top_up_id
)
SELECT t.credit_account_id, 1, 'top_up', 500000, 500000, t.id
FROM top_ups t
WHERE t.idempotency_key IN ('demo-seed-topup-0001', 'demo-seed-topup-0002')
ON CONFLICT ON CONSTRAINT credit_transactions_account_entry_no_key DO NOTHING;

-- Free vend của HMI (mật khẩu 123456 trên màn hình) gửi StartTransaction idTag 'HMI-FREEVEND' không Authorize;
-- sessions.service classifyIdTag nhận ra qua charge_points.free_vend_tag → origin=free_vend, payment_mode=unattributed
-- (giá trị free bỏ ở migration 0009).
UPDATE charge_points SET free_vend_tag = 'HMI-FREEVEND'
WHERE serial_number = 'RH24D1-00001' AND free_vend_tag IS NULL;

-- Thẻ RFID mẫu (thẻ lạ cố ý KHÔNG có ở đây; tên khớp simulator/d1-hmi/model.mjs CARDS) -------------------------------------------------
--   DEMO-CARD-0001  : online, gắn tài xế mẫu, active   → origin=rfid, payment_mode=csms_billed
--   DEMO-CARD-0002  : online, gắn tài xế mẫu 2, active → origin=rfid, payment_mode=csms_billed (súng B)
--   Thẻ ví DEMO-WALLET-0001 bỏ từ T110 (quyết định T109: không còn thẻ wallet / station_wallet). DB demo
--   cũ đã có thẻ này: migration 0016 đổi thành online, chưa gắn tài xế → Authorize trả Invalid (BR-P23).
--   DEMO-BLOCKED-01 : online, blocked                    → Authorize trả Blocked (HMI không có nút thẻ này; dùng scripted-station ds-01b)
--   DEMO-UNKNOWN-999 (nút "thẻ lạ" của HMI) và UNKNOWN-TAG-99 (ds-03c) cố ý không seed
INSERT INTO rfid_cards (card_identifier, card_kind, driver_id, status)
SELECT 'DEMO-CARD-0001', 'online', u.id, 'active'
FROM users u
WHERE u.email = 'driver.demo@powerme.test'
ON CONFLICT ON CONSTRAINT rfid_cards_card_identifier_key DO NOTHING;

INSERT INTO rfid_cards (card_identifier, card_kind, driver_id, status)
SELECT 'DEMO-CARD-0002', 'online', u.id, 'active'
FROM users u
WHERE u.email = 'driver2.demo@powerme.test'
ON CONFLICT ON CONSTRAINT rfid_cards_card_identifier_key DO NOTHING;

INSERT INTO rfid_cards (card_identifier, card_kind, driver_id, status)
VALUES ('DEMO-BLOCKED-01', 'online', NULL, 'blocked')
ON CONFLICT ON CONSTRAINT rfid_cards_card_identifier_key DO NOTHING;

-- WF-05 / T119: who the console acts as, and one charge point waiting to be onboarded ------------
-- No login yet (RolesGuard is T103): the console calls ChargePointOnboardingService with the user
-- ids in CONSOLE_ACTOR_ADMIN_ID / CONSOLE_ACTOR_STAFF_ID. This file gives them no password_hash (the
-- repo is public); on staging scripts/seed-demo.mjs sets one from DEMO_STAFF_PASSWORD (T128) so they
-- can sign in to the dashboard (FE-01a). Without that variable they cannot log in anywhere.
INSERT INTO users (email, full_name, role, account_status)
VALUES ('admin.demo@powerme.test', 'Admin Demo', 'admin', 'active'),
       ('staff.demo@powerme.test', 'Staff Demo', 'operator_staff', 'active')
ON CONFLICT ON CONSTRAINT users_email_key DO NOTHING;

INSERT INTO admins (user_id)
SELECT u.id FROM users u
WHERE u.email = 'admin.demo@powerme.test'
ON CONFLICT (user_id) DO NOTHING;

-- ADR-0035: admin.demo là Admin chính. Migration 0060 chạy TRƯỚC seed này trên DB mới (lúc đó chưa
-- có Admin nào để chọn), nên seed tự gán. Chỉ khi chưa có Admin chính nào: chạy lại seed (mỗi lần
-- khởi động demo) không giành lại quyền đã được chuyển cho người khác. Bỏ qua trên schema trước 0060
-- (test nâng cấp nạp seed này lên DB cũ).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'admins' AND column_name = 'is_master') THEN
    EXECUTE $q$
      UPDATE admins SET is_master = true
      WHERE user_id = (SELECT id FROM users WHERE email = 'admin.demo@powerme.test')
        AND NOT EXISTS (SELECT 1 FROM admins WHERE is_master)
    $q$;
  END IF;
END $$;

-- Staff of the demo operator, i.e. the operator of site HCM-DEMO-01.
INSERT INTO operator_staff (user_id, operator_id, staff_role)
SELECT u.id, o.id, 'manager'
FROM users u
CROSS JOIN operators o
WHERE u.email = 'staff.demo@powerme.test' AND o.tax_code = '0312345678'
ON CONFLICT (user_id) DO NOTHING;

-- T209 (BR-P58, migration 0040): one Operator account per site. The demo staff works on site
-- HCM-DEMO-01 (the simulator charge point). Wrapped in DO + EXECUTE: this file is still loaded on
-- schemas before 0040 (tests of older migrations), where the column does not exist yet.
DO $seed$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'operator_staff'
               AND column_name = 'site_id') THEN
    EXECUTE $sql$
UPDATE operator_staff os SET site_id = s.id
FROM users u, sites s
WHERE u.id = os.user_id AND u.email = 'staff.demo@powerme.test'
  AND s.site_code = 'HCM-DEMO-01' AND os.site_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM operator_staff o2 WHERE o2.site_id = s.id);
    $sql$;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'sites'
               AND column_name = 'operator_user_id') THEN
    WITH assigned AS (
      UPDATE sites s SET operator_user_id=os.user_id,updated_at=now()
      FROM operator_staff os JOIN users u ON u.id=os.user_id
      WHERE u.email='staff.demo@powerme.test' AND u.role='operator_staff' AND u.account_status='active'
        AND os.operator_id=s.operator_id AND s.site_code='HCM-DEMO-01'
        AND s.operator_user_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM site_assignment_events e WHERE e.site_id=s.id)
      RETURNING s.id,s.operator_user_id
    )
    INSERT INTO site_assignment_events(site_id,operator_user_id,action)
    SELECT id,operator_user_id,'assign' FROM assigned;
  END IF;
END
$seed$;

-- SIM-0005: what registerDevice() writes (Admin registry step, STM-3 #1): lifecycle 'registered',
-- no site, no display code, no credential, no connectors. DS-09 onboards it through the console.
INSERT INTO charge_points (serial_number, model, rated_power_kw, lifecycle)
VALUES ('SIM-0005', 'D1-120', 120, 'registered')
ON CONFLICT ON CONSTRAINT charge_points_serial_number_key DO NOTHING;

-- Bảng giá mẫu (giờ địa phương; khung qua nửa đêm tách hai dòng) ---------------------------
INSERT INTO tariff_periods (operator_id, band, time_start, time_end, price_per_kwh_vnd, effective_from)
SELECT o.id, v.band::tariff_band, v.t_start::time, v.t_end::time, v.price, DATE '2026-01-01'
FROM operators o
CROSS JOIN (VALUES
  ('off_peak', '00:00', '04:00', 2800),
  ('normal',   '04:00', '09:30', 3800),
  ('peak',     '09:30', '11:30', 5500),
  ('normal',   '11:30', '17:00', 3800),
  ('peak',     '17:00', '20:00', 5500),
  ('normal',   '20:00', '22:00', 3800),
  ('off_peak', '22:00', '24:00', 2800)
) AS v(band, t_start, t_end, price)
WHERE o.tax_code = '0312345678'
ON CONFLICT ON CONSTRAINT tariff_periods_operator_band_range_key DO NOTHING;

-- T253 (0056): dòng giá ghi ngoài API chưa có phiên bản. Gom theo (operator, trạm, ngày bắt đầu)
-- thành phiên bản đã công bố, như adoptIn (operator-api/tariff-plans.ts): draft → bậc phí mặc
-- định (= DEFAULT_IDLE_FEE) → published, rồi gắn dòng giá. Chạy lại không có dòng nào chưa gắn → không
-- làm gì. Không đổi mức giá. DB chưa tới 0056 (test migration cũ nạp seed này lên schema cũ) → bỏ qua;
-- plpgsql chỉ phân tích câu lệnh khi chạy tới nên các cột mới không làm khối lỗi.
DO $adopt$
DECLARE
  created bigint[];
BEGIN
  IF to_regclass('public.idle_fee_steps') IS NULL THEN
    RETURN;
  END IF;
  WITH g AS (
    SELECT operator_id, site_id, effective_from, min(created_at) AS created_at,
      jsonb_agg(jsonb_build_object(
        'band', band::text,
        'time_start', to_char(time_start, 'HH24:MI'),
        'time_end', CASE WHEN time_end = '24:00:00' THEN '24:00' ELSE to_char(time_end, 'HH24:MI') END,
        'price_per_kwh_vnd', price_per_kwh_vnd,
        'days', to_jsonb(days)
      ) ORDER BY time_start, days[1]) AS periods
    FROM tariff_periods WHERE tariff_version_id IS NULL
    GROUP BY operator_id, site_id, effective_from
  ), ins AS (
    INSERT INTO tariff_versions (operator_id, site_id, periods, effective_from, version_no,
                                 created_at, updated_at)
    SELECT g.operator_id, g.site_id, g.periods, g.effective_from,
      coalesce((SELECT max(v.version_no) FROM tariff_versions v WHERE v.operator_id = g.operator_id
        AND v.site_id IS NOT DISTINCT FROM g.site_id AND v.version_no > 0), 0)
        + row_number() OVER (PARTITION BY g.operator_id, g.site_id ORDER BY g.effective_from),
      g.created_at, g.created_at
    FROM g
    RETURNING id
  )
  SELECT array_agg(id) INTO created FROM ins;
  IF created IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO idle_fee_steps (tariff_version_id, from_minute, to_minute, vnd_per_minute)
  SELECT v.id, s.f, s.t, s.p FROM unnest(created) AS v(id)
  CROSS JOIN (VALUES (11, 60, 1000), (61, 120, 2000), (121, NULL, 4000)) AS s(f, t, p);
  UPDATE tariff_versions SET status = 'published', published_at = now(), updated_at = now()
  WHERE id = ANY (created);
  UPDATE tariff_periods tp SET tariff_version_id = v.id, updated_at = now()
  FROM tariff_versions v
  WHERE v.id = ANY (created) AND tp.tariff_version_id IS NULL AND tp.operator_id = v.operator_id
    AND tp.site_id IS NOT DISTINCT FROM v.site_id AND tp.effective_from = v.effective_from;
END
$adopt$;

COMMIT;
