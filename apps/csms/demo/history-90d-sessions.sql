-- Mỗi booking đi qua active rồi trạng thái cuối để trigger ghi đúng lịch sử.
CREATE TEMP TABLE h90_bookings (n int PRIMARY KEY, session int, id bigint, state text) ON COMMIT DROP;
DO $booking$
DECLARE booking record; booking_id bigint;
BEGIN
  FOR booking IN
    SELECT b.*, d.driver_id, g.id AS connector_id, v.vehicle_id
    FROM h90_booking b JOIN h90_drivers d ON d.n=b.driver
    JOIN h90_guns g ON g.key=b.point AND g.connector_no=b.gun
    JOIN h90_vehicles v ON v.n=b.driver AND v.second=b.second ORDER BY b.created,b.n
  LOOP
    INSERT INTO reservations(driver_id,connector_id,vehicle_id,status,hold_mode,created_at,expires_at,
      updated_at,delivery_state,policy_version,eta_seconds,tariff_band,buffer_minutes,hold_minutes,history_complete)
    VALUES (booking.driver_id,booking.connector_id,booking.vehicle_id,'active','reserve_now',
      to_timestamp(booking.created),to_timestamp(booking.expires),to_timestamp(booking.created),'accepted',
      't248-demo',CASE WHEN booking.band='peak' THEN 420 ELSE 540 END,
      booking.band,CASE WHEN booking.band='peak' THEN 5 ELSE 3 END,12,true) RETURNING id INTO booking_id;
    UPDATE reservations SET status=booking.state::reservation_status,status_occurred_at=to_timestamp(booking.ended),
      updated_at=to_timestamp(booking.ended) WHERE id=booking_id;
    INSERT INTO h90_bookings VALUES(booking.n,booking.session,booking_id,booking.state);
  END LOOP;
END
$booking$;

CREATE TEMP TABLE h90_sessions ON COMMIT DROP AS
WITH inserted AS (
  INSERT INTO sessions(connector_id,charge_point_id,connector_no,id_tag,driver_id,vehicle_id,rfid_card_id,
    reservation_id,promotion_id,origin,payment_mode,status,cp_started_at,received_started_at,cp_stopped_at,
    received_stopped_at,meter_start_wh,meter_stop_wh,stop_reason,delivered_offline,energy_wh,total_cost_vnd,
    priced_clock,priced_ended_at,created_at,updated_at)
  SELECT g.id,g.cp_id,g.connector_no,coalesce(rc.card_identifier,CASE WHEN x.origin='free_vend' THEN 'T248-FREE'
    ELSE 'T248-S-'||x.n END),d.driver_id,v.vehicle_id,rc.id,b.id,promo.id,
    x.origin::session_origin,CASE WHEN x.origin='free_vend' THEN 'unattributed' ELSE 'csms_billed' END::payment_mode,
    CASE WHEN x.failed THEN 'failed' WHEN x.review THEN 'review' ELSE 'reconciled' END::session_status,
    to_timestamp(x.start),to_timestamp(x.start),to_timestamp(x.stop),to_timestamp(x.stop+CASE WHEN x.offline THEN 60 ELSE 0 END),
    x.meter,x.meter+x.wh,CASE WHEN x.fault THEN 'Other' WHEN x.failed THEN 'Other' ELSE 'Local' END,x.offline,
    x.wh,x.cost,CASE WHEN x.cost IS NOT NULL THEN 'cp' END,
    CASE WHEN x.cost IS NOT NULL THEN to_timestamp(x.stop) END,to_timestamp(x.start),to_timestamp(x.stop+CASE WHEN x.offline THEN 60 ELSE 0 END)
  FROM h90_session x JOIN h90_guns g ON g.key=x.point AND g.connector_no=x.gun
  LEFT JOIN h90_drivers d ON d.n=x.driver LEFT JOIN h90_vehicles v ON v.n=x.driver AND v.second=x.second
  LEFT JOIN rfid_cards rc ON rc.driver_id=d.driver_id AND x.origin='rfid'
  LEFT JOIN h90_bookings b ON b.session=x.n
  LEFT JOIN promotions promo ON x.promo AND promo.promotion_code='T248-HN-10'
  ORDER BY x.n RETURNING id,connector_id,cp_started_at
)
SELECT x.*,i.id,g.id AS connector_id,g.cp_id,g.operator_id,g.operator_user_id,g.site_id
FROM h90_session x JOIN h90_guns g ON g.key=x.point AND g.connector_no=x.gun
JOIN inserted i ON i.connector_id=g.id AND i.cp_started_at=to_timestamp(x.start);
CREATE UNIQUE INDEX ON h90_sessions(n);

INSERT INTO driver_charge_intents(driver_id,connector_id,vehicle_id,idempotency_key,request_hash,id_tag,
  energy_limit_wh,reserved_vnd,session_id,state,rejection_reason,created_at,updated_at,mode,reservation_id)
SELECT d.driver_id,s.connector_id,v.vehicle_id,'t248-start-'||s.n,md5('t248-start-'||s.n),'T248-S-'||s.n,
  greatest(s.wh,1),coalesce(s.cost,0),s.id,CASE WHEN s.failed THEN 'rejected' ELSE 'settled' END,
  CASE WHEN s.failed THEN 'remote_start_rejected' END,to_timestamp(s.start-20),to_timestamp(s.stop),'energy_kwh',b.id
FROM h90_sessions s JOIN h90_drivers d ON d.n=s.driver JOIN h90_vehicles v ON v.n=s.driver AND v.second=s.second
LEFT JOIN h90_bookings b ON b.session=s.n WHERE s.origin='app_qr';

INSERT INTO session_status_history(session_id,from_status,to_status,event,actor,occurred_at)
SELECT s.id,h.prev::session_status,h.next::session_status,h.event,h.actor,to_timestamp(h.at)
FROM h90_sessions s
CROSS JOIN LATERAL (VALUES
  (NULL,CASE WHEN s.failed THEN 'pending' ELSE 'active' END,CASE WHEN s.failed THEN 'REMOTE_START_ACCEPTED' ELSE 'START_TRANSACTION' END,'station',s.start,true),
  ('pending','failed','START_TIMEOUT','station',s.stop,s.failed),
  ('active','orphaned','STATION_OFFLINE','system',s.stop-15,s.offline),
  ('active','closed','STOP_TRANSACTION','station',s.stop,NOT s.failed AND NOT s.offline),
  (CASE WHEN s.offline THEN 'orphaned' ELSE 'closed' END,CASE WHEN s.review THEN 'review' ELSE 'reconciled' END,CASE WHEN s.review THEN 'RECONCILE_CONFLICT' ELSE 'RECONCILE_OK' END,
    'system',s.stop+CASE WHEN s.offline THEN 60 ELSE 0 END,NOT s.failed)
) h(prev,next,event,actor,at,enabled) WHERE h.enabled ORDER BY s.n,h.at;
INSERT INTO reconciliation_records(session_id,record_no,record_type,energy_difference_wh,reviewed_by,
  reviewed_at,resolution,created_at,updated_at)
SELECT s.id,1,CASE WHEN s.review THEN 'meter_gap' ELSE 'replay' END::reconciliation_record_type,
  CASE WHEN s.review THEN 300 END,CASE WHEN s.offline THEN s.operator_user_id END,
  CASE WHEN s.offline THEN to_timestamp(s.stop+60) END,
  CASE WHEN s.offline THEN 'Trụ gửi bù sau khi nối lại (demo)' END,to_timestamp(s.stop),to_timestamp(s.stop+CASE WHEN s.offline THEN 60 ELSE 0 END)
FROM h90_sessions s WHERE s.offline OR s.review;

INSERT INTO session_tariff_segments(session_id,tariff_period_id,segment_start,segment_end,energy_wh,
  amount_vnd,exact_amount_milli_vnd,created_at)
SELECT x.id,r.tariff_id,to_timestamp(s.start),to_timestamp(s.stop),s.wh,s.amount,s.exact,to_timestamp(x.stop)
FROM h90_segment s JOIN h90_sessions x ON x.n=s.n
JOIN h90_rates r ON r.operator_id=x.operator_id AND r.demo_version=s.version AND r.i=s.period;
INSERT INTO session_tariff_snapshots(session_id,tariff_version_id,created_at,updated_at)
SELECT x.id,v.id,to_timestamp(x.start),to_timestamp(x.start)
FROM h90_sessions x JOIN h90_versions v ON v.operator_id=x.operator_id AND v.demo_version=x.version
WHERE NOT x.failed AND x.origin<>'free_vend';

INSERT INTO connector_status_events(charge_point_id,connector_no,connector_id,status,error_code,cp_timestamp,received_at)
SELECT s.cp_id,s.gun,s.connector_id,h.status::connector_status,h.error,to_timestamp(h.at),to_timestamp(h.at)
FROM h90_sessions s JOIN h90_point p ON p.key=s.point
CROSS JOIN LATERAL (VALUES
  ('Preparing','NoError',s.start-15,true),
  ('Charging','NoError',s.start,NOT s.failed),
  ('Finishing','NoError',s.stop,NOT s.failed AND NOT s.fault),
  ('Faulted','ConnectorLockFailure',s.stop,s.fault),
  ('Available','NoError',s.stop+10,NOT s.fault),
  ('Available','NoError',s.stop+CASE WHEN p.code='RHDC80K-YJ-EU' THEN 7200 ELSE 3600 END-20,s.fault)
) h(status,error,at,enabled) WHERE h.enabled;

INSERT INTO fault_events(charge_point_id,connector_id,source,error_code,status,raised_at,acknowledged_by,
  acknowledged_at,resolved_at,updated_at)
SELECT s.cp_id,s.connector_id,'ocpp','ConnectorLockFailure','resolved',to_timestamp(s.stop),s.operator_user_id,
  to_timestamp(s.stop+300),r.ends,r.ends
FROM h90_sessions s JOIN h90_point p ON p.key=s.point
CROSS JOIN LATERAL (SELECT to_timestamp(s.stop+CASE WHEN p.code='RHDC80K-YJ-EU' THEN 7200 ELSE 3600 END-20) ends) r
WHERE s.fault;
INSERT INTO fault_events(charge_point_id,connector_id,source,error_code,status,raised_at,updated_at)
SELECT s.cp_id,g.id,'ocpp','ConnectorLockFailure','raised',p.end_at-interval '15 seconds',p.end_at-interval '15 seconds'
FROM h90_points s JOIN h90_guns g ON g.key=s.key AND g.connector_no=1 CROSS JOIN h90_parameters p
WHERE s.site IN ('HCM-APP-TB-01','HCM-APP-TD-03','HN-LB-01','HP-HA-01','DN-HC-01','CT-NK-01');

INSERT INTO fault_reports(driver_id,connector_id,description,reported_at,updated_at)
SELECT d.driver_id,x.connector_id,'Kiểm tra khóa đầu cắm (dữ liệu mô phỏng)',to_timestamp(x.stop+5),to_timestamp(x.stop+5)
FROM h90_sessions x JOIN h90_drivers d ON d.n=x.driver
WHERE x.fault AND x.stop<(SELECT extract(epoch FROM end_at)-60 FROM h90_parameters)
ORDER BY x.n LIMIT 45;

-- Mỗi đoạn WebSocket đã đóng. Phiên phát lại chia epoch tại lúc đứt và lúc mở lại.
WITH edges AS (
  SELECT q.cp_id,p.begin_at+q.opens*interval '1 day' AS reconnect,NULL::timestamptz AS lost
  FROM h90_points q CROSS JOIN h90_parameters p
  UNION ALL SELECT cp_id,to_timestamp(stop+60),to_timestamp(stop-15)
  FROM h90_sessions WHERE offline
), intervals AS (
  SELECT cp_id,reconnect,lead(lost) OVER w AS next_loss,row_number() OVER w AS epoch
  FROM edges WINDOW w AS (PARTITION BY cp_id ORDER BY reconnect)
)
INSERT INTO charge_point_connections(charge_point_id,epoch,opened_at,closed_at,close_reason)
SELECT cp_id,epoch,reconnect,coalesce(next_loss,p.end_at),CASE WHEN next_loss IS NULL THEN 'demo' ELSE '1006' END
FROM intervals CROSS JOIN h90_parameters p
WHERE coalesce(next_loss,p.end_at)>reconnect;


-- Registry OCPP phải cấp epoch lớn hơn lịch sử khi trụ demo thật sự kết nối.
UPDATE charge_points cp SET current_epoch=x.epoch,updated_at=now()
FROM (SELECT c.charge_point_id,max(c.epoch) AS epoch FROM charge_point_connections c
  JOIN h90_points q ON q.cp_id=c.charge_point_id GROUP BY c.charge_point_id) x
WHERE cp.id=x.charge_point_id AND cp.current_epoch<x.epoch;

UPDATE connectors c SET status='Faulted',status_changed_at=f.raised_at,updated_at=now()
FROM fault_events f JOIN h90_guns g ON g.id=f.connector_id
WHERE c.id=g.id AND f.status='raised';
