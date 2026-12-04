-- Dữ liệu mẫu cho APP TÀI XẾ trên staging (BE-27) — nạp sau demo/seed.sql bằng scripts/seed-demo.mjs.
--
-- Vì sao tồn tại: app Flutter (Sơn) cần dữ liệu thật trên staging thay vì DB local: nhiều trạm quanh
-- TP.HCM để thử tìm trạm theo toạ độ / loại cổng / VinFast-only (#98), mẫu xe có thông số pin để
-- smart search tính được, và tài xế mẫu theo kịch bản BM04 (DS-01 đủ tiền, DS-02 thiếu tiền, DS-03
-- có điểm). Đặt ở file riêng (không sửa seed.sql) để seed.sql giữ đúng dữ liệu demo Review 2.
--
-- Idempotent: ON CONFLICT DO NOTHING / WHERE NOT EXISTS. Chạy lại không nhân đôi dòng, KHÔNG xoá và
-- KHÔNG sửa dữ liệu phát sinh (phiên, sổ cái, trạng thái súng, lifecycle). Mật khẩu tài xế mẫu KHÔNG
-- nằm ở đây (repo public): seed-demo.mjs băm DEMO_DRIVER_PASSWORD rồi ghi users.password_hash.
--
-- Quyết định đáng chú ý:
--   * Dùng lại operator mẫu của seed.sql (0312345678) và biểu giá theo khung giờ của nó — file này
--     cần seed.sql chạy trước (seed-demo.mjs làm đúng thứ tự). Operator không có thì không seed gì.
--   * Trụ mới ở lifecycle 'in_service' (station-search chỉ trả trụ in_service) nhưng KHÔNG có
--     credential (basic_auth_password_hash NULL ⇒ mọi kết nối OCPP bị 401) và chưa từng kết nối
--     (is_online=false, last_message_at NULL). App thấy các súng này ở driver_status 'offline'.
--     Trạng thái súng chỉ đến từ OCPP (StatusNotification), nên để mặc định 'Unavailable'; chỉ trụ
--     demo RH24D1-00001 (seed.sql, chạy simulator) có trạng thái sống và bắt đầu sạc được.
--     OfflineAlertService bỏ qua trụ chưa từng kết nối (COALESCE(last_message_at, online_changed_at)
--     NULL) nên không sinh sự cố "Offline" giả.
--   * BE-41 (Sơn cần cho màn bản đồ): hai trạm ở Làng Đại học. `PMAPP-TD-03A` (Nhà Văn hoá Sinh
--     viên) như các trụ trên: luôn mất kết nối. `PMAPP-TD-04A` (ga metro Đại học Quốc gia) là trụ
--     ĐƯỢC NỐI THƯỜNG TRỰC trên staging: seed-demo.mjs ghi credential cho nó (cùng
--     DEMO_CHARGE_POINT_PASSWORD) và dịch vụ `demo-station` của infra/staging chạy trụ kịch bản `app`
--     với serial này, nên app thấy trụ online và bấm sạc thử được. Không có dịch vụ đó (local, test)
--     thì nó cũng mất kết nối như các trụ khác.
--   * Toạ độ là vị trí gần đúng của các địa danh có thật; tên trạm, địa chỉ, công suất là GIẢ.
--     Thông số mẫu xe lấy gần đúng từ công bố của hãng — đủ cho smart search, không dùng làm số liệu.
--   * Không thẻ ví / station_wallet (đang bị bỏ ở PR #110). Không thẻ RFID: app bắt đầu bằng QR/súng.

BEGIN;

-- Trạm (site) quanh TP.HCM ---------------------------------------------------------------
INSERT INTO sites (site_code, operator_id, site_name, address, latitude, longitude)
SELECT v.code, o.id, v.name, v.address, v.lat, v.lng
FROM operators o
CROSS JOIN (VALUES
  ('HCM-APP-Q1-01',  'PowerMe Ben Thanh', 'Le Loi, Phuong Ben Thanh, Quan 1, TP.HCM',          10.772500, 106.698000),
  ('HCM-APP-Q3-01',  'PowerMe Ho Con Rua', 'Vo Van Tan, Phuong Vo Thi Sau, Quan 3, TP.HCM',     10.782700, 106.695900),
  ('HCM-APP-Q10-01', 'PowerMe Van Hanh Mall', 'Su Van Hanh, Phuong 12, Quan 10, TP.HCM',           10.770600, 106.669400),
  ('HCM-APP-PN-01',  'PowerMe Phan Xich Long', 'Phan Xich Long, Phuong 2, Phu Nhuan, TP.HCM',       10.800600, 106.689800),
  ('HCM-APP-BT-01',  'PowerMe Landmark 81', 'Dien Bien Phu, Phuong 22, Binh Thanh, TP.HCM',      10.795000, 106.721900),
  ('HCM-APP-TD-01',  'PowerMe Thao Dien', 'Xuan Thuy, Phuong Thao Dien, TP Thu Duc, TP.HCM',   10.803400, 106.733600),
  ('HCM-APP-Q7-01',  'VinFast Crescent Mall', 'Ton Dat Tien, Phuong Tan Phu, Quan 7, TP.HCM',      10.729300, 106.718900),
  ('HCM-APP-TD-02',  'VinFast Vinhomes Grand Park', 'Nguyen Xien, Phuong Long Binh, TP Thu Duc, TP.HCM', 10.842900, 106.838200),
  ('HCM-APP-TB-01',  'VinFast Cong Hoa', 'Cong Hoa, Phuong 4, Tan Binh, TP.HCM',              10.801200, 106.652700),
  ('HCM-APP-TD-03',  'PowerMe Nha Van hoa Sinh vien', 'Khu do thi DHQG-HCM, Phuong Dong Hoa, Di An, Binh Duong', 10.875200, 106.800900),
  ('HCM-APP-TD-04',  'PowerMe Metro Lang Dai hoc', 'Ga Dai hoc Quoc gia (metro so 1), Xa lo Ha Noi, TP Thu Duc, TP.HCM', 10.866000, 106.801000)
) AS v(code, name, address, lat, lng)
WHERE o.tax_code = '0312345678'
ON CONFLICT ON CONSTRAINT sites_site_code_key DO NOTHING;

-- QA-15: trạm TRỐNG (chưa có trụ) cho kịch bản demo "lắp trụ ở khu vực chưa có trụ" -----------
--   Admin khai serial (màn 29) → operator onboard trụ vào trạm này (màn 19) → "Nối bằng simulator"
--   (QA-13) → trụ hiện trên trang tổng HMI và nối OCPP (awaiting_connection → in_service) → tài xế
--   tải lại bản đồ thì thấy trạm mới. Trạm không có trụ in_service thì station-search không trả,
--   nên trước khi onboard bản đồ không có gì ở đây.
--   Chưa có chức năng gỡ trụ, nên mỗi lần diễn tập trên staging "dùng hết" một trạm: ĐH FPT TP.HCM
--   để dành cho buổi hội đồng; Đà Nẵng và Cần Thơ cho các lần diễn tập. Không có trụ / súng nào ở đây.
--   Mã site mở đầu bằng tỉnh (HCM/DN/CT) vì mã in trên trụ lấy tỉnh từ đó (PM-<model>-<tỉnh>-<nnnn>).
INSERT INTO sites (site_code, operator_id, site_name, address, latitude, longitude)
SELECT v.code, o.id, v.name, v.address, v.lat, v.lng
FROM operators o
CROSS JOIN (VALUES
  ('HCM-ONB-FPT-01', 'PowerMe Dai hoc FPT TP.HCM', 'Lo E2a-7, Duong D1, Khu Cong nghe cao, Phuong Long Thanh My, TP Thu Duc, TP.HCM', 10.841100, 106.809800),
  ('DN-ONB-FPT-01',  'PowerMe Dai hoc FPT Da Nang', 'Khu do thi FPT City, Phuong Hoa Hai, Quan Ngu Hanh Son, Da Nang',               15.968600, 108.260800),
  ('CT-ONB-FPT-01',  'PowerMe Dai hoc FPT Can Tho', '600 Nguyen Van Cu noi dai, Phuong An Binh, Quan Ninh Kieu, Can Tho',          10.012500, 105.732400)
) AS v(code, name, address, lat, lng)
WHERE o.tax_code = '0312345678'
ON CONFLICT ON CONSTRAINT sites_site_code_key DO NOTHING;

-- Trụ: in_service, không credential, chưa từng kết nối (xem đầu file) -----------------------
INSERT INTO charge_points (
  serial_number, display_code, site_id, model, firmware_version, rated_power_kw,
  lifecycle, reports_soc, supports_reservation
)
SELECT v.serial, v.display_code, s.id, v.model, 'demo-1.0', v.rated_kw, 'in_service', v.dc, v.dc
FROM sites s
JOIN (VALUES
  ('PMAPP-Q1-01A',  'PM-DC120-HCM-0101', 'HCM-APP-Q1-01',  'DC-120', 120, true),
  ('PMAPP-Q1-01B',  'PM-AC22-HCM-0102',  'HCM-APP-Q1-01',  'AC-22',   22, false),
  ('PMAPP-Q3-01A',  'PM-DC60-HCM-0201',  'HCM-APP-Q3-01',  'DC-60',   60, true),
  ('PMAPP-Q10-01A', 'PM-AC7-HCM-0301',   'HCM-APP-Q10-01', 'AC-7',     7, false),
  ('PMAPP-PN-01A',  'PM-DC30-HCM-0401',  'HCM-APP-PN-01',  'DC-30',   30, true),
  ('PMAPP-BT-01A',  'PM-DC120-HCM-0501', 'HCM-APP-BT-01',  'DC-120', 120, true),
  ('PMAPP-TD-01A',  'PM-DC50-HCM-0601',  'HCM-APP-TD-01',  'DC-50',   50, true),
  ('PMAPP-TD-01B',  'PM-AC22-HCM-0602',  'HCM-APP-TD-01',  'AC-22',   22, false),
  ('PMAPP-Q7-01A',  'PM-DC150-HCM-0701', 'HCM-APP-Q7-01',  'DC-150', 150, true),
  ('PMAPP-TD-02A',  'PM-DC60-HCM-0801',  'HCM-APP-TD-02',  'DC-60',   60, true),
  ('PMAPP-TD-02B',  'PM-AC11-HCM-0802',  'HCM-APP-TD-02',  'AC-11',   11, false),
  ('PMAPP-TB-01A',  'PM-DC60-HCM-0901',  'HCM-APP-TB-01',  'DC-60',   60, true),
  ('PMAPP-TD-03A',  'PM-DC60-HCM-1001',  'HCM-APP-TD-03',  'DC-60',   60, true),
  ('PMAPP-TD-04A',  'PM-DC120-HCM-1101', 'HCM-APP-TD-04',  'DC-120', 120, true)
) AS v(serial, display_code, site_code, model, rated_kw, dc) ON v.site_code = s.site_code
ON CONFLICT ON CONSTRAINT charge_points_serial_number_key DO NOTHING;

-- Súng: CCS2 / Type2 / CHAdeMO, công suất khác nhau; status mặc định 'Unavailable' (chỉ OCPP đổi) ---
INSERT INTO connectors (charge_point_id, connector_no, connector_type, max_power_kw)
SELECT cp.id, v.no, v.kind::connector_type, v.kw
FROM charge_points cp
JOIN (VALUES
  ('PMAPP-Q1-01A',  1, 'ccs2',    120),
  ('PMAPP-Q1-01A',  2, 'ccs2',     60),
  ('PMAPP-Q1-01B',  1, 'type2',    22),
  ('PMAPP-Q3-01A',  1, 'ccs2',     60),
  ('PMAPP-Q3-01A',  2, 'chademo',  50),
  ('PMAPP-Q10-01A', 1, 'type2',     7),
  ('PMAPP-Q10-01A', 2, 'type2',     7),
  ('PMAPP-PN-01A',  1, 'ccs2',     30),
  ('PMAPP-BT-01A',  1, 'ccs2',     60),
  ('PMAPP-BT-01A',  2, 'ccs2',     60),
  ('PMAPP-TD-01A',  1, 'ccs2',     50),
  ('PMAPP-TD-01A',  2, 'chademo',  50),
  ('PMAPP-TD-01B',  1, 'type2',    22),
  ('PMAPP-TD-01B',  2, 'type2',    22),
  ('PMAPP-Q7-01A',  1, 'ccs2',    150),
  ('PMAPP-Q7-01A',  2, 'ccs2',     75),
  ('PMAPP-TD-02A',  1, 'ccs2',     60),
  ('PMAPP-TD-02A',  2, 'ccs2',     60),
  ('PMAPP-TD-02B',  1, 'type2',    11),
  ('PMAPP-TD-02B',  2, 'type2',    11),
  ('PMAPP-TB-01A',  1, 'ccs2',     60),
  ('PMAPP-TB-01A',  2, 'ccs2',     60),
  ('PMAPP-TD-03A',  1, 'ccs2',     60),
  ('PMAPP-TD-03A',  2, 'ccs2',     60),
  ('PMAPP-TD-04A',  1, 'ccs2',    120),
  ('PMAPP-TD-04A',  2, 'ccs2',     60)
) AS v(serial, no, kind, kw) ON v.serial = cp.serial_number
ON CONFLICT ON CONSTRAINT connectors_charge_point_id_connector_no_key DO NOTHING;

-- Mẫu xe (thông số gần đúng; NULL max_dc_kw = xe chỉ sạc AC) ---------------------------------
INSERT INTO vehicle_models (
  brand, model_name, connector_type, battery_capacity_kwh, rated_range_km, max_dc_kw
)
SELECT v.brand, v.model, v.kind::connector_type, v.kwh, v.km, v.dc_kw
FROM (VALUES
  ('VinFast', 'VF 3',          'ccs2',    18.64, 210,  30::numeric),
  ('VinFast', 'VF 5 Plus',     'ccs2',    37.23, 326,  50::numeric),
  ('VinFast', 'VF e34',        'ccs2',    41.90, 318,  60::numeric),
  ('VinFast', 'VF 8 Plus',     'ccs2',    87.70, 457, 150::numeric),
  ('Hyundai', 'Ioniq 5',       'ccs2',    72.60, 451, 220::numeric),
  ('BYD',     'Atto 3',        'ccs2',    60.48, 410,  88::numeric),
  ('Nissan',  'Leaf',          'chademo', 40.00, 270,  50::numeric),
  ('Wuling',  'HongGuang MiniEV', 'type2', 14.50, 170, NULL::numeric)
) AS v(brand, model, kind, kwh, km, dc_kw)
ON CONFLICT ON CONSTRAINT vehicle_models_brand_model_name_key DO NOTHING;

-- Demo Leaf có cả CHAdeMO DC và Type 2 AC. Còn hỗ trợ test seed ở migration cũ.
DO $seed$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'vehicle_models'
               AND column_name = 'max_ac_kw') THEN
    UPDATE vehicle_models SET max_ac_kw = 6.6
      WHERE brand = 'Nissan' AND model_name = 'Leaf' AND max_ac_kw IS NULL;
  END IF;
END $seed$;

-- T229: nguồn cho phần AC mới; các số pin/range/DC cũ vẫn là ước lượng demo.
-- Không nâng toàn bộ model thành manufacturer chỉ vì một thông số được xác minh.
DO $t229$
BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
           AND table_name='vehicle_models' AND column_name='max_ac_kw') THEN
 UPDATE vehicle_models m SET max_ac_kw=v.kw, spec_source='estimate',
   spec_source_url=v.url, spec_source_note=v.note
 FROM (VALUES
 ('Hyundai','Ioniq 5',10.5::numeric,'https://www.hyundai.news/newsroom/dam/eu/uk/20210507_ioniq_5/hyundai-uk-ioniq-5-specs-tech.pdf','AC 10.5 kW: hãng, bản UK 72.6 kWh; pin/range/DC còn là seed ước lượng.'),
 ('BYD','Atto 3',7::numeric,'https://www.byd.com/content/dam/byd-site/vn/proudct-specs/new-catalogue-2024/Brochure%20Catalogue_BYD_ATTO%203_VN_view.pdf','AC Type 2 7 kW: brochure VN; các thông số demo khác cần xác minh đúng phiên bản.'),
 ('Nissan','Leaf',6.6::numeric,'https://www.nissan.ph/content/dam/Nissan/ph/brochures/leaf_brochure.pdf','AC 6.6 kW: brochure 40 kWh; mapping Type 2 theo cấu hình demo, cần xác minh thị trường.'),
 ('VinFast','VF 5 Plus',6.6::numeric,'https://vinfastauto.com/vn_vi/dat-coc-xe-dien-vf5','AC 6.6 kW: thông số hãng; các thông số demo còn lại chưa xác minh phiên bản.')
 ) AS v(brand,name,kw,url,note)
 WHERE m.brand=v.brand AND m.model_name=v.name AND m.specs_updated_by IS NULL
   AND m.spec_source IN ('unverified','estimate')
   AND (m.max_ac_kw IS DISTINCT FROM v.kw OR m.spec_source_url IS DISTINCT FROM v.url);
 END IF;
END $t229$;

-- Ảnh mẫu xe (BE-38, migration 0022): ảnh trên Wikimedia Commons, giấy phép CC BY-SA 4.0, kèm dòng
-- ghi công phải hiện cạnh ảnh. `Special:FilePath/<tên file>?width=640` chuyển hướng tới ảnh thu nhỏ.
-- Chỉ điền khi mẫu xe CHƯA có ảnh: chạy lại seed không ghi đè ảnh đã đổi tay.
-- Bọc trong DO + EXECUTE: file seed này còn được nạp trên schema TRƯỚC 0022 (test các migration cũ
-- dựng DB ở đúng phiên bản của chúng), khi đó cột chưa có và khối này tự bỏ qua.
DO $seed$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'vehicle_models'
               AND column_name = 'image_url') THEN
    EXECUTE $sql$
UPDATE vehicle_models m
   SET image_url = 'https://commons.wikimedia.org/wiki/Special:FilePath/' || v.file || '?width=640',
       image_credit = v.credit
FROM (VALUES
  ('VinFast', 'VF 3',             'VinFast_VF_3_HCMC.jpg',                                  'Vnsg304 / Wikimedia Commons, CC BY-SA 4.0'),
  ('VinFast', 'VF 5 Plus',        '2025_VinFast_VF_5_in_Vinfast_Blue,_front_left.jpg',      'Ethan Llamas / Wikimedia Commons, CC BY-SA 4.0'),
  ('VinFast', 'VF e34',           '2024_VinFast_VFe34,_06-14-2024.jpg',                     'Ethan Llamas / Wikimedia Commons, CC BY-SA 4.0'),
  ('VinFast', 'VF 8 Plus',        'VinFast_VF_8_DSC_8474.jpg',                              'Alexander Migl / Wikimedia Commons, CC BY-SA 4.0'),
  ('Hyundai', 'Ioniq 5',          'Hyundai_Ioniq_5_IAA_2021_1X7A0189.jpg',                  'Alexander Migl / Wikimedia Commons, CC BY-SA 4.0'),
  ('BYD',     'Atto 3',           'BYD_Atto_3_1X7A6495.jpg',                                'Alexander Migl / Wikimedia Commons, CC BY-SA 4.0'),
  ('Nissan',  'Leaf',             'Nissan_Leaf_(ZE1)_DSC_7096.jpg',                         'Alexander Migl / Wikimedia Commons, CC BY-SA 4.0'),
  ('Wuling',  'HongGuang MiniEV', '2021_Wuling_Hongguang_Mini_EV_side_trimmed.jpg',         'Lamva / Wikimedia Commons, CC BY-SA 4.0')
) AS v(brand, model, file, credit)
WHERE m.brand = v.brand AND m.model_name = v.model AND m.image_url IS NULL;
    $sql$;
  END IF;
END
$seed$;

-- Tài xế mẫu theo kịch bản BM04 (mật khẩu do seed-demo.mjs đặt từ DEMO_DRIVER_PASSWORD) --------
--   app.ds01@powerme.test  DS-01  200.000 VND, VF 8 Plus (mặc định) + Nissan Leaf
--   app.ds02@powerme.test  DS-02   30.000 VND (dưới CHARGE_MINIMUM_START_VND 50.000), VF e34
--   app.ds03@powerme.test  DS-03  100.000 VND + 600 điểm (>= 500 điểm tối thiểu để dùng), Ioniq 5 + MiniEV
-- Số điện thoại GIẢ dạng E.164 để đăng nhập bằng SĐT (BE-30; users_phone_number_key UNIQUE từ 0017).
-- Số đã có người khác dùng thì tài xế mẫu không có số, thay vì làm hỏng cả seed.
INSERT INTO users (email, full_name, phone_number, role, account_status)
SELECT v.email, v.full_name,
       CASE WHEN EXISTS (SELECT 1 FROM users x WHERE x.phone_number = v.phone) THEN NULL ELSE v.phone END,
       'driver', 'active'
FROM (VALUES
  ('app.ds01@powerme.test', 'Tran Van Du Tien', '+84900000101'),
  ('app.ds02@powerme.test', 'Le Thi It Tien',   '+84900000102'),
  ('app.ds03@powerme.test', 'Pham Van Co Diem', '+84900000103')
) AS v(email, full_name, phone)
ON CONFLICT ON CONSTRAINT users_email_key DO NOTHING;

-- Tài xế mẫu đã có từ trước mà chưa có số (vd số bị chiếm lúc tạo): điền số nếu số còn trống.
-- Không bao giờ ghi đè một số đã có (app / người vận hành có thể đã đổi).
UPDATE users u
SET phone_number = v.phone, updated_at = now()
FROM (VALUES
  ('app.ds01@powerme.test', '+84900000101'),
  ('app.ds02@powerme.test', '+84900000102'),
  ('app.ds03@powerme.test', '+84900000103')
) AS v(email, phone)
WHERE u.email = v.email
  AND u.phone_number IS NULL
  AND NOT EXISTS (SELECT 1 FROM users x WHERE x.phone_number = v.phone);

INSERT INTO drivers (user_id, consent_version, consent_given_at)
SELECT u.id, '2026-09', now()
FROM users u
WHERE u.email IN ('app.ds01@powerme.test', 'app.ds02@powerme.test', 'app.ds03@powerme.test')
  AND u.role = 'driver'
ON CONFLICT (user_id) DO NOTHING;

-- Xe của tài xế mẫu. Biển số GIẢ (dải 51K-90x), mỗi tài xế đúng một xe mặc định.
INSERT INTO vehicles (plate_number, driver_id, vehicle_model_id, is_default)
SELECT v.plate, d.user_id, m.id, v.is_default
FROM (VALUES
  ('51K-901.01', 'app.ds01@powerme.test', 'VinFast', 'VF 8 Plus',        true),
  ('51K-901.02', 'app.ds01@powerme.test', 'Nissan',  'Leaf',             false),
  ('51K-902.01', 'app.ds02@powerme.test', 'VinFast', 'VF e34',           true),
  ('51K-903.01', 'app.ds03@powerme.test', 'Hyundai', 'Ioniq 5',          true),
  ('51K-903.02', 'app.ds03@powerme.test', 'Wuling',  'HongGuang MiniEV', false)
) AS v(plate, email, brand, model, is_default)
JOIN users u ON u.email = v.email
JOIN drivers d ON d.user_id = u.id
JOIN vehicle_models m ON m.brand = v.brand AND m.model_name = v.model
-- Tài xế đã tự đặt xe mặc định khác (qua app) thì xe seed vào không mặc định, khỏi vấp unique index.
WHERE NOT (v.is_default AND EXISTS (SELECT 1 FROM vehicles x WHERE x.driver_id = d.user_id AND x.is_default))
-- BE-34 (0018): biển đã có — kể cả xe tài xế đã GỠ qua app — thì không nạp lại (seed không hồi sinh
-- xe đã gỡ). So theo khoá chữ + số như index vehicles_plate_key_active.
  AND NOT EXISTS (SELECT 1 FROM vehicles x
                  WHERE upper(regexp_replace(x.plate_number, '[^A-Za-z0-9]', '', 'g'))
                      = upper(regexp_replace(v.plate, '[^A-Za-z0-9]', '', 'g')))
ON CONFLICT DO NOTHING;

-- Ví credit: số dư = sổ cái (một top_up gốc + một dòng credit_transactions entry 1) ---------------
-- Chỉ nạp khi ví CHƯA có dòng sổ cái nào: ví đã phát sinh giao dịch (app đã sạc/nạp) thì giữ nguyên,
-- không chèn top-up vào giữa sổ cái đang chạy.
INSERT INTO credit_accounts (driver_id, status, balance_vnd)
SELECT d.user_id, 'active', 0
FROM drivers d
JOIN users u ON u.id = d.user_id
WHERE u.email IN ('app.ds01@powerme.test', 'app.ds02@powerme.test', 'app.ds03@powerme.test')
ON CONFLICT ON CONSTRAINT credit_accounts_driver_id_key DO NOTHING;

-- expires_at bắt buộc (migration 0003, BR-P13: tạo + 15 phút); trạng thái credited ngay.
INSERT INTO top_ups (
  gateway_reference, credit_account_id, amount_vnd, points_discount_vnd, amount_paid_vnd,
  status, idempotency_key, expires_at, completed_at
)
SELECT 'APP-SEED-TOPUP-' || v.tag, ca.id, v.amount, 0, v.amount, 'credited',
       'app-seed-topup-' || lower(v.tag), now() + interval '15 minutes', now()
FROM (VALUES
  ('app.ds01@powerme.test', 'DS01', 200000),
  ('app.ds02@powerme.test', 'DS02',  30000),
  ('app.ds03@powerme.test', 'DS03', 100000)
) AS v(email, tag, amount)
JOIN users u ON u.email = v.email
JOIN credit_accounts ca ON ca.driver_id = u.id
WHERE NOT EXISTS (SELECT 1 FROM credit_transactions ct WHERE ct.credit_account_id = ca.id)
-- Không chỉ tên constraint (đổi tên ở 0019; seed còn chạy trên DB trước 0019, xem seed.sql).
ON CONFLICT DO NOTHING;

INSERT INTO credit_transactions (
  credit_account_id, entry_no, transaction_type, amount_vnd, balance_after_vnd, top_up_id
)
SELECT t.credit_account_id, 1, 'top_up', t.amount_vnd, t.amount_vnd, t.id
FROM top_ups t
WHERE t.idempotency_key IN ('app-seed-topup-ds01', 'app-seed-topup-ds02', 'app-seed-topup-ds03')
  AND NOT EXISTS (SELECT 1 FROM credit_transactions ct WHERE ct.credit_account_id = t.credit_account_id)
ON CONFLICT ON CONSTRAINT credit_transactions_account_entry_no_key DO NOTHING;

-- balance_vnd chỉ được đặt khi sổ cái của ví đúng là một dòng top-up seed (lần chạy đầu).
UPDATE credit_accounts ca
SET balance_vnd = ct.balance_after_vnd, updated_at = now()
FROM credit_transactions ct
JOIN top_ups t ON t.id = ct.top_up_id
WHERE ct.credit_account_id = ca.id
  AND ct.entry_no = 1
  AND t.idempotency_key IN ('app-seed-topup-ds01', 'app-seed-topup-ds02', 'app-seed-topup-ds03')
  AND ca.balance_vnd = 0
  AND NOT EXISTS (SELECT 1 FROM credit_transactions x WHERE x.credit_account_id = ca.id AND x.entry_no > 1);

-- Điểm thưởng: ví điểm cho cả ba; DS-03 có một lô earn 600 điểm, hạn 12 tháng (LOYALTY mặc định) ----
-- Lô earn seed không gắn phiên (session_id NULL) — chỉ được phép vì unique index earn/phiên là partial.
INSERT INTO loyalty_accounts (driver_id, points_balance)
SELECT d.user_id, 0
FROM drivers d
JOIN users u ON u.id = d.user_id
WHERE u.email IN ('app.ds01@powerme.test', 'app.ds02@powerme.test', 'app.ds03@powerme.test')
ON CONFLICT ON CONSTRAINT loyalty_accounts_driver_id_key DO NOTHING;

INSERT INTO loyalty_transactions (loyalty_account_id, entry_no, transaction_type, points, expires_at)
SELECT la.id, 1, 'earn', 600, now() + interval '12 months'
FROM loyalty_accounts la
JOIN users u ON u.id = la.driver_id
WHERE u.email = 'app.ds03@powerme.test'
  AND NOT EXISTS (SELECT 1 FROM loyalty_transactions lt WHERE lt.loyalty_account_id = la.id)
ON CONFLICT ON CONSTRAINT loyalty_transactions_account_entry_no_key DO NOTHING;

-- T209 (BR-P58, migration 0040): one Operator account per site, so the WF-05 rehearsal (QA-15:
-- onboard a charge point into the empty site HCM-ONB-FPT-01) needs its own account. Same operator
-- as staff.demo; no password here (public repo): scripts/seed-demo.mjs sets DEMO_STAFF_PASSWORD.
INSERT INTO users (email, full_name, role, account_status)
VALUES ('staff.onboard.demo@powerme.test', 'Staff Onboard Demo', 'operator_staff', 'active')
ON CONFLICT ON CONSTRAINT users_email_key DO NOTHING;

INSERT INTO operator_staff (user_id, operator_id, staff_role)
SELECT u.id, o.id, 'manager'
FROM users u CROSS JOIN operators o
WHERE u.email = 'staff.onboard.demo@powerme.test' AND o.tax_code = '0312345678'
ON CONFLICT (user_id) DO NOTHING;

DO $seed$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'operator_staff'
               AND column_name = 'site_id') THEN
    EXECUTE $sql$
UPDATE operator_staff os SET site_id = s.id
FROM users u, sites s
WHERE u.id = os.user_id AND u.email = 'staff.onboard.demo@powerme.test'
  AND s.site_code = 'HCM-ONB-FPT-01' AND os.site_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM operator_staff o2 WHERE o2.site_id = s.id);
    $sql$;
  END IF;
END
$seed$;

UPDATE loyalty_accounts la
SET points_balance = 600, updated_at = now()
FROM users u
WHERE u.id = la.driver_id
  AND u.email = 'app.ds03@powerme.test'
  AND la.points_balance = 0
  AND (SELECT count(*) FROM loyalty_transactions lt WHERE lt.loyalty_account_id = la.id) = 1
  AND EXISTS (SELECT 1 FROM loyalty_transactions lt
              WHERE lt.loyalty_account_id = la.id AND lt.entry_no = 1
                AND lt.transaction_type = 'earn' AND lt.points = 600);

COMMIT;

-- T235: fictional four-gun demonstration, not manufacturer specifications.
DO $t235$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='charge_point_models_connectors_check'
             AND pg_get_constraintdef(oid) LIKE '%connector_count%') THEN
    INSERT INTO charge_point_models(code,vendor,series,display_prefix,rated_power_kw,connector_type,
      connector_count,min_voltage_v,max_voltage_v,max_current_a,connectors,specs)
    VALUES ('DEMO-MIXED-4','PowerMe demo','D1','DEMO',120,'ccs2',4,150,1000,200,
      '[{"no":1,"type":"ccs2","max_current_a":200},{"no":2,"type":"ccs2","max_current_a":200},
        {"no":3,"type":"gbt","max_current_a":200},{"no":4,"type":"type2","max_current_a":32}]',
      '{"Source":"Fictional demo; not manufacturer specifications"}') ON CONFLICT (code) DO NOTHING;
    INSERT INTO charge_points(serial_number,display_code,site_id,model,model_id,rated_power_kw,
      lifecycle,reports_soc,supports_reservation)
    SELECT 'PM-DEMO-MIXED-4','PM-DEMO-HCM-0235',s.id,m.code,m.id,120,'in_service',true,true
      FROM sites s CROSS JOIN charge_point_models m
      WHERE s.site_code='HCM-DEMO-01' AND m.code='DEMO-MIXED-4'
      ON CONFLICT (serial_number) DO NOTHING;
    INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw)
    SELECT cp.id,g.no,g.kind::connector_type,g.kw FROM charge_points cp
      CROSS JOIN (VALUES(1,'ccs2',60),(2,'ccs2',60),(3,'gbt',60),(4,'type2',22)) g(no,kind,kw)
      WHERE cp.serial_number='PM-DEMO-MIXED-4'
      ON CONFLICT (charge_point_id,connector_no) DO NOTHING;
  END IF;
END $t235$;
