-- Các bảng tạm được tạo trong cùng giao dịch bởi seed-history-90d.mjs.
INSERT INTO charge_point_models
  (code,vendor,series,display_prefix,rated_power_kw,connector_type,connector_count,
   min_voltage_v,max_voltage_v,max_current_a,connectors,created_at,updated_at)
SELECT code,'PowerMe Demo','DEMO','H90',kw,types[1]::connector_type,2,
  CASE WHEN types[1]='type2' THEN 220 ELSE 150 END,
  CASE WHEN types[1]='type2' THEN 400 ELSE 1000 END,amps,
  (SELECT jsonb_agg(jsonb_build_object('connector_no',i,'connector_type',types[i],'max_power_kw',kw))
   FROM generate_series(1,2) i),p.begin_at,p.begin_at
FROM h90_model CROSS JOIN h90_parameters p
ON CONFLICT (code) DO NOTHING;

-- T247: năm tài khoản nhân viên của cùng một công ty, theo phạm vi trạm của T270.
CREATE TEMP TABLE h90_company ON COMMIT DROP AS
SELECT id AS operator_id FROM operators WHERE tax_code='0312345678' AND status='active';
INSERT INTO users(email,full_name,role,account_status,password_hash,created_at,updated_at)
SELECT 'operator'||i||'.t248@powerme.test','Quản lý demo '||i,'operator_staff','active',
  p.staff_hash,p.begin_at,p.begin_at
FROM generate_series(1,5) i CROSS JOIN h90_parameters p;
CREATE TEMP TABLE h90_staff ON COMMIT DROP AS
SELECT i AS n,o.operator_id,u.id AS user_id
FROM generate_series(1,5) i
JOIN users u ON u.email='operator'||i||'.t248@powerme.test'
CROSS JOIN h90_company o;
INSERT INTO operator_staff(user_id,operator_id,staff_role)
SELECT user_id,operator_id,'manager' FROM h90_staff;

INSERT INTO sites (site_code,operator_id,operator_user_id,site_name,address,latitude,longitude,
  status,created_at,updated_at)
SELECT s.code,g.operator_id,g.user_id,'PowerMe '||s.name,s.name||' (địa chỉ mô phỏng)',s.lat,s.lon,
  'active',p.begin_at+(86400*s.opens)*interval '1 second',p.begin_at
FROM h90_site s JOIN h90_staff g ON g.n=s.operator CROSS JOIN h90_parameters p
ON CONFLICT(site_code) DO UPDATE SET operator_id=excluded.operator_id,operator_user_id=excluded.operator_user_id,
  site_name=excluded.site_name,created_at=excluded.created_at,updated_at=now();

UPDATE sites s SET operator_id=g.operator_id,operator_user_id=g.user_id,updated_at=now()
FROM (VALUES('HCM-DEMO-01',1),('HCM-ONB-FPT-01',4),('DN-ONB-FPT-01',3),('CT-ONB-FPT-01',3)) x(code,n)
JOIN h90_staff g ON g.n=x.n WHERE s.site_code=x.code;

CREATE TEMP TABLE h90_managed_sites ON COMMIT DROP AS
SELECT s.id,s.site_code,s.operator_id,s.operator_user_id,h.opens
FROM sites s LEFT JOIN h90_site h ON h.code=s.site_code
WHERE s.operator_user_id IN (SELECT user_id FROM h90_staff);

INSERT INTO site_assignment_events(site_id,operator_user_id,actor_id,action,created_at)
SELECT s.id,s.operator_user_id,p.admin_id,'assign',p.begin_at+coalesce(s.opens,0)*interval '1 day'
FROM h90_managed_sites s CROSS JOIN h90_parameters p;
INSERT INTO site_assignment_events(site_id,operator_user_id,actor_id,action,created_at)
SELECT s.id,s.operator_user_id,p.admin_id,x.action,p.begin_at+x.offset_days*interval '1 day'
FROM h90_managed_sites s CROSS JOIN h90_parameters p
CROSS JOIN (VALUES ('unassign',20),('assign',21)) x(action,offset_days)
WHERE s.site_code='HCM-APP-Q10-01';
INSERT INTO site_status_events(site_id,from_status,to_status,actor_user_id,reason,at)
SELECT s.id,x.prev,x.next,p.admin_id,'Bảo trì theo lịch (dữ liệu demo)',p.begin_at+x.offset_days*interval '1 day'
FROM h90_managed_sites s CROSS JOIN h90_parameters p
CROSS JOIN (VALUES ('active','suspended',70),('suspended','active',72)) x(prev,next,offset_days)
WHERE s.site_code='HCM-APP-PN-01';

-- Chỉ thay đổi trạng thái trụ seed cũ trên DB thử riêng. Giữ nhận dạng trụ simulator Metro.
UPDATE charge_points cp SET lifecycle='decommissioned',updated_at=now()
FROM h90_managed_sites s WHERE cp.site_id=s.id AND s.opens IS NOT NULL AND cp.serial_number<>'PMAPP-TD-04A';

INSERT INTO charge_points(serial_number,display_code,site_id,model,model_id,rated_power_kw,
  lifecycle,reports_soc,supports_reservation,is_online,last_message_at,created_at,updated_at,free_vend_tag,basic_auth_password_hash)
SELECT 'T248-CP-'||d.key,'PM-H90-'||d.key,s.id,m.code,m.id,m.rated_power_kw,'in_service',
  m.connector_type<>'type2',true,false,NULL,p.begin_at+s.opens*interval '1 day',p.begin_at,'T248-FREE',p.charge_point_hash
FROM h90_point d JOIN h90_managed_sites s ON s.site_code=d.site JOIN charge_point_models m ON m.code=d.code
CROSS JOIN h90_parameters p WHERE d.site<>'HCM-APP-TD-04';

UPDATE charge_points cp SET model=m.code,model_id=m.id,rated_power_kw=m.rated_power_kw,
  reports_soc=true,supports_reservation=true,free_vend_tag='T248-FREE',
  basic_auth_password_hash=coalesce(cp.basic_auth_password_hash,p.charge_point_hash),updated_at=now()
FROM charge_point_models m CROSS JOIN h90_parameters p WHERE cp.serial_number='PMAPP-TD-04A' AND m.code='RHDC120K-D1';

CREATE TEMP TABLE h90_points ON COMMIT DROP AS
SELECT d.*,cp.id AS cp_id,s.id AS site_id,s.operator_id,s.operator_user_id,s.opens
FROM h90_point d JOIN charge_points cp ON cp.serial_number=
  CASE WHEN d.site='HCM-APP-TD-04' THEN 'PMAPP-TD-04A' ELSE 'T248-CP-'||d.key END
JOIN h90_managed_sites s ON s.site_code=d.site;
INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status,created_at,updated_at)
SELECT q.cp_id,i,q.types[i]::connector_type,q.kw,'Available',p.begin_at+q.opens*interval '1 day',p.begin_at
FROM h90_points q CROSS JOIN h90_parameters p CROSS JOIN generate_series(1,2) i
ON CONFLICT(charge_point_id,connector_no) DO UPDATE
SET connector_type=excluded.connector_type,max_power_kw=excluded.max_power_kw,updated_at=now();
CREATE TEMP TABLE h90_guns ON COMMIT DROP AS
SELECT q.key,c.id,c.connector_no,c.connector_type,q.cp_id,q.operator_id,q.operator_user_id,q.site_id
FROM h90_points q JOIN connectors c ON c.charge_point_id=q.cp_id;
CREATE UNIQUE INDEX ON h90_guns(key,connector_no);

INSERT INTO promotions (promotion_code,operator_id,discount_type,discount_value,valid_from,valid_to,
  created_by,updated_by,created_at,updated_at)
SELECT x.code,g.operator_id,'percent',10,p.end_at+x.opens*interval '1 day',p.end_at+x.closes*interval '1 day',
  p.admin_id,p.admin_id,p.begin_at,p.begin_at
FROM (VALUES ('T248-HN-10',-60,-46),('T248-NEXT',2,16)) x(code,opens,closes)
CROSS JOIN h90_company g CROSS JOIN h90_parameters p;

CREATE TEMP TABLE h90_versions ON COMMIT DROP AS
WITH sequence_base AS (
  SELECT g.operator_id,coalesce(max(t.version_no),0) AS previous_no
  FROM h90_company g LEFT JOIN tariff_versions t ON t.operator_id=g.operator_id AND t.site_id IS NULL
  GROUP BY g.operator_id
), inserted AS (
  INSERT INTO tariff_versions (operator_id,version_no,effective_from,created_by,published_by,published_at,
    periods,created_at,updated_at,status)
  SELECT g.operator_id,g.previous_no+v.no,x.rate_day,p.admin_id,p.admin_id,x.rate_at,
    (SELECT jsonb_agg(jsonb_build_object('band',b.band,'time_start',b.start_time,'time_end',b.end_time,
      'days',b.days,'price_per_kwh_vnd',CASE v.no WHEN 1 THEN b.first_rate ELSE b.second_rate END) ORDER BY b.i)
     FROM h90_period b),x.rate_at,x.rate_at,'published'
  FROM sequence_base g CROSS JOIN h90_parameters p CROSS JOIN (VALUES (1,90),(2,30)) v(no,age)
  CROSS JOIN LATERAL (SELECT p.end_at-v.age*interval '1 day' rate_at,
    ((p.end_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-v.age) rate_day) x
  RETURNING id,operator_id,version_no,effective_from,created_at
)
SELECT t.id,t.operator_id,t.version_no-g.previous_no AS demo_version,t.effective_from,t.created_at
FROM inserted t JOIN sequence_base g ON g.operator_id=t.operator_id;

INSERT INTO tariff_periods (operator_id,tariff_version_id,band,time_start,time_end,days,price_per_kwh_vnd,
  effective_from,created_at,updated_at)
SELECT v.operator_id,v.id,b.band::tariff_band,b.start_time::time,b.end_time::time,b.days,
  CASE v.demo_version WHEN 1 THEN b.first_rate ELSE b.second_rate END,v.effective_from,v.created_at,v.created_at
FROM h90_versions v CROSS JOIN h90_period b;

CREATE TEMP TABLE h90_rates ON COMMIT DROP AS
SELECT v.operator_id,v.demo_version,b.i,t.id AS tariff_id
FROM tariff_periods t JOIN h90_versions v ON v.id=t.tariff_version_id
JOIN h90_period b ON b.start_time::time=t.time_start AND b.end_time::time=t.time_end AND b.days=t.days;

INSERT INTO users(email,full_name,role,account_status,password_hash,created_at,updated_at)
SELECT CASE WHEN d.n=741 THEN 'app.ds04@powerme.test' ELSE 't248.driver.'||d.n||'@powerme.test' END,
  d.name||' (demo)', 'driver','active',CASE WHEN d.n=741 THEN p.driver_hash END,p.begin_at-interval '1 day',p.begin_at
FROM h90_driver d CROSS JOIN h90_parameters p;
CREATE TEMP TABLE h90_drivers ON COMMIT DROP AS
SELECT d.*,u.id AS driver_id FROM h90_driver d JOIN users u
ON u.email=CASE WHEN d.n=741 THEN 'app.ds04@powerme.test' ELSE 't248.driver.'||d.n||'@powerme.test' END;
CREATE UNIQUE INDEX ON h90_drivers(n);
INSERT INTO drivers(user_id,consent_version,consent_given_at)
SELECT d.driver_id,'2026-09',p.begin_at-interval '1 day' FROM h90_drivers d CROSS JOIN h90_parameters p;
INSERT INTO vehicles(plate_number,driver_id,vehicle_model_id,is_default,created_at,updated_at)
SELECT '99H-'||lpad((d.n*2+v.second::int)::text,5,'0'),d.driver_id,m.id,NOT v.second,
  p.begin_at-interval '1 day',p.begin_at
FROM h90_drivers d CROSS JOIN h90_parameters p
CROSS JOIN LATERAL (VALUES(d.brand,d.model,false),(d.second_brand,d.second_model,true)) v(brand,name,second)
JOIN vehicle_models m ON m.brand=v.brand AND m.model_name=v.name;

CREATE TEMP TABLE h90_vehicles ON COMMIT DROP AS
SELECT d.n,v.id AS vehicle_id,NOT v.is_default AS second
FROM h90_drivers d JOIN vehicles v ON v.driver_id=d.driver_id;
CREATE UNIQUE INDEX ON h90_vehicles(n,second);
INSERT INTO rfid_cards(card_identifier,card_kind,driver_id,status,issued_at,updated_at)
SELECT CASE WHEN d.n=741 THEN 'DEMO-CARD-0003' ELSE 'T248-CARD-'||d.n END,
  'online',d.driver_id,'active',p.begin_at-interval '1 day',p.begin_at
FROM h90_drivers d CROSS JOIN h90_parameters p WHERE d.rfid;
INSERT INTO credit_accounts(driver_id,balance_vnd,created_at,updated_at)
SELECT d.driver_id,0,p.begin_at-interval '1 day',p.begin_at-interval '1 day' FROM h90_drivers d CROSS JOIN h90_parameters p;
INSERT INTO loyalty_accounts(driver_id,points_balance,created_at,updated_at)
SELECT d.driver_id,0,p.begin_at-interval '1 day',p.begin_at-interval '1 day' FROM h90_drivers d CROSS JOIN h90_parameters p;
