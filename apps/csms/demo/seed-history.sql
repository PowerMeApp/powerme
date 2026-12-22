-- T232: dữ liệu lịch sử giả cho demo local và staging. Chỉ chạy sau seed.sql + seed-app.sql.
DO $seed$
DECLARE
  local_day date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  funding_at timestamptz := now() - interval '20 days';
  refund_at timestamptz := funding_at + interval '3 days';
  vat smallint := CASE WHEN funding_at < timestamptz '2027-01-01 00:00:00+07' THEN 8 ELSE 10 END;
  demo_site sites%ROWTYPE;
  admin_id bigint;
  history_driver bigint;
  credit_id bigint;
  loyalty_id bigint;
  funding_id bigint;
  refunded_id bigint;
  history_vehicle bigint;
  dc_point bigint;
  dc_connector connectors%ROWTYPE;
  ac_connector connectors%ROWTYPE;
  plug connectors%ROWTYPE;
  first_rate tariff_periods%ROWTYPE;
  second_rate tariff_periods%ROWTYPE;
  slot time;
  started timestamptz;
  stopped timestamptz;
  session_state session_status;
  anonymous boolean;
  paid boolean;
  energy bigint;
  meter_start bigint;
  amount bigint;
  points bigint;
  balance bigint := 1800000;
  point_balance bigint := 0;
  entry bigint := 3;
  loyalty_entry bigint := 0;
  session_key bigint;
  debit_key bigint;
  earn_key bigint;
BEGIN
  SELECT * INTO STRICT demo_site FROM sites WHERE site_code = 'HCM-APP-Q1-01';
  SELECT id INTO STRICT admin_id FROM users WHERE email = 'admin.demo@powerme.test';
  -- Email duy nhất là khoá một lần: khối này chạy nguyên tử, lần seed tiếp theo giữ nguyên lịch sử.
  INSERT INTO users (email, full_name, role, account_status)
  VALUES ('app.history@powerme.test', 'Tài xế demo lịch sử', 'driver', 'active')
  ON CONFLICT (email) DO NOTHING RETURNING id INTO history_driver;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO drivers (user_id, consent_version, consent_given_at)
  VALUES (history_driver, '2026-09', funding_at);
  INSERT INTO vehicles (plate_number, driver_id, vehicle_model_id, is_default)
  SELECT '51K-932.01', history_driver, id, true FROM vehicle_models
    WHERE brand = 'VinFast' AND model_name = 'VF 8 Plus'
    RETURNING id INTO STRICT history_vehicle;
  INSERT INTO credit_accounts (driver_id, status, balance_vnd)
  VALUES (history_driver, 'active', 0) RETURNING id INTO credit_id;
  INSERT INTO loyalty_accounts (driver_id, points_balance)
  VALUES (history_driver, 0) RETURNING id INTO loyalty_id;

  INSERT INTO users (email, full_name, role, account_status)
  VALUES ('app.history.suspended@powerme.test', 'Tài xế demo bị khóa', 'driver', 'suspended');
  INSERT INTO drivers (user_id, consent_version, consent_given_at)
  SELECT id, '2026-09', funding_at FROM users WHERE email = 'app.history.suspended@powerme.test';

  INSERT INTO charge_points (serial_number, display_code, site_id, model, rated_power_kw, lifecycle)
  VALUES ('PMDEMO-T232-01', 'PM-DC60-HCM-9320', demo_site.id, 'DC-60', 60, 'in_service')
  RETURNING id INTO dc_point;
  INSERT INTO connectors (charge_point_id, connector_no, connector_type, max_power_kw)
  VALUES (dc_point, 1, 'ccs2', 60) RETURNING * INTO dc_connector;
  INSERT INTO connectors (charge_point_id, connector_no, connector_type, max_power_kw, operational_status)
  VALUES (dc_point, 2, 'ccs2', 60, 'suspended');
  SELECT c.* INTO STRICT ac_connector FROM connectors c
    JOIN charge_points cp ON cp.id = c.charge_point_id
    WHERE cp.serial_number = 'PMAPP-Q1-01B' AND c.connector_no = 1;

  INSERT INTO charge_point_lifecycle_events (charge_point_id, "from", "to", event, actor_user_id, reason, at)
  VALUES (dc_point, 'in_service', 'disabled', 'DISABLE', admin_id, 'Bảo trì định kỳ (demo)', funding_at),
         (dc_point, 'disabled', 'in_service', 'ENABLE', admin_id, 'Đã kiểm tra sau bảo trì (demo)', funding_at + interval '1 day');

  WITH events AS (
    INSERT INTO fault_events (charge_point_id, connector_id, source, error_code, status, raised_at,
                              resolved_at)
    VALUES (dc_point, dc_connector.id, 'driver_report', NULL, 'raised', now() - interval '2 days', NULL),
           (dc_point, dc_connector.id, 'driver_report', NULL, 'resolved',
             now() - interval '5 days', now() - interval '4 days')
    RETURNING id, raised_at, resolved_at
  )
  INSERT INTO fault_reports (driver_id, connector_id, fault_event_id, description, reported_at, cleared_at)
  SELECT history_driver, dc_connector.id, id,
         CASE WHEN resolved_at IS NULL THEN 'Chốt cắm khó khóa (demo)' ELSE 'Vỏ tay cầm lỏng (demo)' END,
         raised_at, resolved_at
  FROM events;

  -- Chỉ dùng giao dịch cuối vòng đời để seed không kích hoạt worker gọi cổng thanh toán.
  INSERT INTO top_ups (gateway_reference, gateway_transaction_no, credit_account_id, amount_vnd,
    amount_paid_vnd, status, idempotency_key, created_at, expires_at, completed_at, refunded_at, updated_at)
  SELECT 'T232-' || tag, CASE WHEN state IN ('credited', 'refunded') THEN 'DEMO-' || tag END,
    credit_id, amount_vnd, amount_vnd, state::top_up_status, 't232-' || lower(tag), at,
    at + interval '15 minutes',
    CASE WHEN state = 'expired' THEN at + interval '15 minutes' ELSE at + interval '2 minutes' END,
    CASE WHEN state = 'refunded' THEN refund_at END,
    CASE WHEN state = 'refunded' THEN refund_at
         WHEN state = 'expired' THEN at + interval '15 minutes' ELSE at + interval '2 minutes' END
  FROM (VALUES
    ('CREDITED', balance, 'credited', funding_at),
    ('REFUNDED', 100000, 'refunded', funding_at + interval '1 day'),
    ('FAILED', 150000, 'failed', now() - interval '10 days'),
    ('EXPIRED', 200000, 'expired', now() - interval '8 days')
  ) AS t(tag, amount_vnd, state, at);

  SELECT id INTO STRICT funding_id FROM top_ups WHERE gateway_reference = 'T232-CREDITED';
  SELECT id INTO STRICT refunded_id FROM top_ups WHERE gateway_reference = 'T232-REFUNDED';
  INSERT INTO credit_transactions (credit_account_id, entry_no, transaction_type, amount_vnd,
                                   balance_after_vnd, top_up_id, created_at)
  VALUES (credit_id, 1, 'top_up', balance, balance, funding_id, funding_at + interval '2 minutes'),
         (credit_id, 2, 'top_up', 100000, balance + 100000, refunded_id, funding_at + interval '1 day 2 minutes'),
         (credit_id, 3, 'refund', -100000, balance, refunded_id, refund_at);
  INSERT INTO refunds (top_up_id, kind, amount_vnd, status, requested_by, gateway_refund_no,
                       created_at, completed_at, updated_at)
  VALUES (refunded_id, 'top_up', 100000, 'done', admin_id, 'T232-REFUND-001',
          refund_at, refund_at + interval '10 minutes', refund_at + interval '10 minutes');
  INSERT INTO e_invoices (invoice_no, top_up_id, status, amount_vnd, vat_rate, vat_amount_vnd,
                          created_at, issued_at, updated_at)
  VALUES ('T232-VAT-001', funding_id, 'issued', balance, vat,
          round(balance::numeric * vat / (100 + vat)), funding_at + interval '2 minutes',
          funding_at + interval '3 minutes', funding_at + interval '3 minutes');

  FOR i IN 0..23 LOOP
    slot := (ARRAY[time '09:00', time '16:30', time '19:30'])[1 + i % 3];
    started := (local_day - 14 + i / 3 + slot) AT TIME ZONE 'Asia/Ho_Chi_Minh';
    stopped := started + interval '1 hour';
    anonymous := i IN (5, 17);
    session_state := CASE WHEN i IN (8, 20) THEN 'failed' WHEN i IN (4, 16) THEN 'review'
                          WHEN i % 4 = 0 THEN 'reconciled' ELSE 'closed' END;
    paid := NOT anonymous AND session_state IN ('closed', 'reconciled');
    plug := CASE WHEN i % 3 = 0 THEN ac_connector ELSE dc_connector END;
    energy := CASE WHEN session_state = 'failed' THEN 0 ELSE 4000 + 2000 * (i % 6) END;
    meter_start := 100000 + 20000 * i;

    IF paid THEN
      -- Dùng biểu giá demo trong seed.sql để giữ đúng ba mốc giao khung giá của kịch bản.
      SELECT * INTO STRICT first_rate FROM tariff_periods
      WHERE operator_id = demo_site.operator_id AND site_id IS NULL AND region_id IS NULL
        AND time_start <= slot AND time_end = slot + interval '30 minutes'
        AND effective_from = DATE '2026-01-01';
      SELECT * INTO STRICT second_rate FROM tariff_periods
      WHERE operator_id = demo_site.operator_id AND site_id IS NULL AND region_id IS NULL
        AND time_start = slot + interval '30 minutes' AND time_end >= slot + interval '1 hour'
        AND effective_from = DATE '2026-01-01';
      amount := energy / 2000 * (first_rate.price_per_kwh_vnd + second_rate.price_per_kwh_vnd);
    END IF;

    INSERT INTO sessions (connector_id, charge_point_id, connector_no, id_tag, driver_id, vehicle_id,
      origin, payment_mode, status, cp_started_at, received_started_at, cp_stopped_at,
      received_stopped_at, meter_start_wh, meter_stop_wh, stop_reason, delivered_offline,
      energy_wh, total_cost_vnd, priced_clock, priced_ended_at, created_at, updated_at)
    VALUES (plug.id, plug.charge_point_id, plug.connector_no, 'T232-HISTORY-' || i,
      CASE WHEN NOT anonymous THEN history_driver END, CASE WHEN NOT anonymous THEN history_vehicle END,
      CASE WHEN anonymous THEN 'free_vend'::session_origin ELSE 'app_qr'::session_origin END,
      CASE WHEN anonymous THEN 'unattributed'::payment_mode ELSE 'csms_billed'::payment_mode END,
      session_state, started, started, stopped, stopped, meter_start, meter_start + energy,
      CASE WHEN session_state = 'failed' THEN 'Other' ELSE 'Local' END, session_state = 'reconciled',
      energy, CASE WHEN paid THEN amount END, CASE WHEN paid THEN 'cp' END,
      CASE WHEN paid THEN stopped END, started, stopped)
    RETURNING id INTO session_key;

    INSERT INTO meter_values (session_id, cp_timestamp, received_at, measurand, value, unit, context)
    SELECT session_key, started + sample * interval '15 minutes', started + sample * interval '15 minutes',
           'Energy.Active.Import.Register', meter_start + energy * sample / 4, 'Wh', 'Sample.Periodic'
    FROM generate_series(0, 4) AS sample;

    IF paid THEN
      INSERT INTO session_tariff_segments (session_id, tariff_period_id, segment_start, segment_end,
                                          energy_wh, amount_vnd, exact_amount_milli_vnd)
      VALUES (session_key, first_rate.id, started, started + interval '30 minutes',
              energy / 2, energy / 2000 * first_rate.price_per_kwh_vnd, energy / 2 * first_rate.price_per_kwh_vnd),
             (session_key, second_rate.id, started + interval '30 minutes', stopped,
              energy / 2, energy / 2000 * second_rate.price_per_kwh_vnd, energy / 2 * second_rate.price_per_kwh_vnd);
      entry := entry + 1;
      balance := balance - amount;
      INSERT INTO credit_transactions (credit_account_id, entry_no, transaction_type, amount_vnd,
                                       balance_after_vnd, session_id, created_at)
      VALUES (credit_id, entry, 'session_debit', -amount, balance, session_key, stopped) RETURNING id INTO debit_key;

      points := amount / 1000;
      point_balance := point_balance + points;
      loyalty_entry := loyalty_entry + 1;
      INSERT INTO loyalty_transactions (loyalty_account_id, entry_no, transaction_type, points, expires_at,
                                        session_id, created_at)
      VALUES (loyalty_id, loyalty_entry, 'earn', points, stopped + interval '12 months', session_key, stopped)
      RETURNING id INTO earn_key;

      INSERT INTO charging_statements (session_id, driver_id, energy_wh, amount_vnd, earned_points,
                                       debit_id, loyalty_entry_id, created_at)
      VALUES (session_key, history_driver, energy, amount, points, debit_key, earn_key, stopped);
    END IF;
  END LOOP;

  UPDATE credit_accounts SET balance_vnd = balance WHERE id = credit_id;
  UPDATE loyalty_accounts SET points_balance = point_balance WHERE id = loyalty_id;
END
$seed$;
