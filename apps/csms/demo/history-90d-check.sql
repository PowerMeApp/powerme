WITH ledger_entries AS (
  SELECT c.credit_account_id,c.entry_no,c.balance_after_vnd,
    row_number() OVER w AS expected_entry,sum(c.amount_vnd) OVER w AS expected_balance
  FROM credit_transactions c JOIN credit_accounts a ON a.id=c.credit_account_id
  JOIN h90_drivers d ON d.driver_id=a.driver_id
  WINDOW w AS (PARTITION BY c.credit_account_id ORDER BY c.entry_no)
), meter AS (
  SELECT m.session_id,count(*) AS n,min(m.value) FILTER (WHERE m.measurand='Energy.Active.Import.Register') AS first,
    max(m.value) FILTER (WHERE m.measurand='Energy.Active.Import.Register') AS last
  FROM meter_values m JOIN h90_sessions s ON s.id=m.session_id GROUP BY m.session_id
), priced AS (
  SELECT p.session_id,sum(p.energy_wh) AS wh,sum(p.amount_vnd) AS gross,
    round(sum(p.exact_amount_milli_vnd)/1000.0) AS rounded_once
  FROM session_tariff_segments p JOIN h90_sessions s ON s.id=p.session_id GROUP BY p.session_id
), checked AS (
  SELECT s.*,lag(s.stop) OVER (PARTITION BY s.connector_id ORDER BY s.start) AS previous_gun,
    lag(s.stop) OVER (PARTITION BY s.driver ORDER BY s.start) AS previous_driver
  FROM h90_sessions s
), issues AS (
  SELECT 'inventory_counts' AS rule, 1::bigint AS count
  WHERE (SELECT count(*) FROM h90_points)<>34 OR (SELECT count(*) FROM h90_guns)<>68
    OR (SELECT count(*) FROM h90_drivers)<>741 OR (SELECT count(*) FROM h90_vehicles)<>791
    OR (SELECT count(*) FROM h90_sessions) NOT BETWEEN 17680 AND 23920
    OR (SELECT count(*) FROM h90_bookings)<>700
  UNION ALL SELECT 'overlap',count(*) FROM checked WHERE start<previous_gun OR (driver IS NOT NULL AND start<previous_driver)
  UNION ALL SELECT 'fault_overlap',count(*) FROM checked c JOIN fault_events f ON f.connector_id=c.connector_id
    WHERE c.start<extract(epoch FROM coalesce(f.resolved_at,(SELECT end_at FROM h90_parameters)))
      AND c.stop>extract(epoch FROM f.raised_at)
  UNION ALL SELECT 'paused_site',count(*) FROM checked c JOIN h90_site s ON s.code='HCM-APP-PN-01'
    JOIN sites real ON real.site_code=s.code AND real.id=c.site_id CROSS JOIN h90_parameters p
    WHERE to_timestamp(c.start)<p.begin_at+interval '72 days' AND to_timestamp(c.stop)>p.begin_at+interval '70 days'
  UNION ALL SELECT 'missing_meter_or_wrong_energy',count(*) FROM h90_sessions s LEFT JOIN meter m ON m.session_id=s.id
    WHERE NOT s.failed AND (m.last IS DISTINCT FROM (s.meter+s.wh)::numeric OR m.first IS DISTINCT FROM s.meter::numeric)
  UNION ALL SELECT 'bad_settlement',count(*) FROM h90_sessions s LEFT JOIN priced p ON p.session_id=s.id
    LEFT JOIN charging_statements cs ON cs.session_id=s.id LEFT JOIN credit_transactions t ON t.id=cs.debit_id
    WHERE (s.cost IS NOT NULL AND (p.wh IS DISTINCT FROM s.wh::numeric OR p.gross IS DISTINCT FROM p.rounded_once
       OR s.cost IS DISTINCT FROM (p.gross-CASE WHEN s.promo THEN floor(p.gross/10) ELSE 0 END)::bigint
       OR cs.amount_vnd IS DISTINCT FROM s.cost OR t.amount_vnd IS DISTINCT FROM -s.cost))
      OR (s.cost IS NULL AND (cs.session_id IS NOT NULL OR p.session_id IS NOT NULL))
  UNION ALL SELECT 'credit_entry',count(*) FROM ledger_entries WHERE entry_no<>expected_entry OR balance_after_vnd<>expected_balance
  UNION ALL SELECT 'credit_balance',count(*) FROM h90_drivers d JOIN credit_accounts a ON a.driver_id=d.driver_id
    WHERE a.balance_vnd IS DISTINCT FROM (SELECT sum(l.amount) FROM h90_ledger l WHERE l.driver=d.n)
  UNION ALL SELECT 'loyalty_balance',count(*) FROM h90_drivers d JOIN loyalty_accounts a ON a.driver_id=d.driver_id
    WHERE a.points_balance IS DISTINCT FROM (SELECT coalesce(sum(l.points),0) FROM h90_loyalty l WHERE l.driver=d.n)
  UNION ALL SELECT 'company_scope',1 WHERE
    (SELECT count(*) FROM operators)<>1
    OR (SELECT count(*) FROM h90_company)<>1
    OR (SELECT count(*) FROM h90_managed_sites)<>32
    OR (SELECT count(*) FROM h90_staff g JOIN operator_staff a ON a.user_id=g.user_id
      JOIN h90_company o ON o.operator_id=a.operator_id)<>5
    OR EXISTS(SELECT 1 FROM h90_managed_sites s WHERE s.operator_id IS DISTINCT FROM (SELECT operator_id FROM h90_company))
    OR (SELECT count(*) FROM h90_versions)<>2
    OR EXISTS(SELECT 1 FROM promotions f CROSS JOIN h90_company o
      WHERE f.promotion_code IN ('T248-HN-10','T248-NEXT') AND f.operator_id<>o.operator_id)
  UNION ALL SELECT 'assigned_sites',count(*) FROM h90_staff g
    WHERE (SELECT count(*) FROM h90_managed_sites s WHERE s.operator_user_id=g.user_id AND s.opens IS NOT NULL)
      <> (ARRAY[8,9,5,6,0])[g.n]
  UNION ALL SELECT 'unsafe_worker',count(*) FROM h90_topups h JOIN top_ups t ON t.id=h.id
    LEFT JOIN e_invoices e ON e.top_up_id=t.id
    WHERE t.status='pending' OR e.status='requested' OR (e.status='failed' AND e.next_attempt_at<=now())
  UNION ALL SELECT 'historical_tru_online',count(*) FROM h90_points p JOIN charge_points cp ON cp.id=p.cp_id
    WHERE p.site<>'HCM-APP-TD-04' AND (cp.is_online OR cp.last_message_at IS NOT NULL)
), totals AS (
  SELECT site_id,count(*) AS count,count(*) FILTER(WHERE NOT fault AND NOT failed) AS success,
    sum(stop-start) FILTER(WHERE NOT failed) AS seconds
  FROM h90_sessions GROUP BY site_id
), per_site AS (
  SELECT f.site_code,s.opens,s.count,s.count_success,
    round(s.utilisation,2) AS utilisation,round(s.success_rate,2) AS success_rate,
    CASE WHEN s.opens>0 THEN 'new' WHEN s.utilisation<3 THEN 'close'
      WHEN s.utilisation>=12 AND s.success_rate>=96 THEN 'invest'
      WHEN s.utilisation>=12 THEN 'upgrade'
      WHEN s.utilisation<7 AND s.success_rate<96 THEN 'restrict' ELSE 'keep' END AS ranking
  FROM h90_managed_sites f JOIN totals t ON t.site_id=f.id
  CROSS JOIN LATERAL (
    SELECT f.opens,t.count,t.success AS count_success,
      100.0*t.success/t.count AS success_rate,
      100.0*t.seconds/((90-f.opens-CASE WHEN f.site_code='HCM-APP-PN-01' THEN 2 ELSE 0 END)*86400
         *(SELECT count(*) FROM h90_guns g WHERE g.site_id=f.id)) AS utilisation
  ) s
)
SELECT
 (SELECT count(*) FROM h90_site) AS sites, (SELECT count(*) FROM h90_points) AS charge_points,
 (SELECT count(*) FROM h90_guns) AS connectors, (SELECT count(*) FROM h90_drivers WHERE n<>741) AS drivers,
 (SELECT count(*) FROM h90_vehicles WHERE n<>741) AS vehicles,
 (SELECT count(*) FROM h90_drivers WHERE rfid AND n<>741) AS driver_rfid_cards,
 (SELECT count(*) FROM h90_sessions WHERE NOT failed) AS sessions,
 (SELECT count(*) FROM h90_sessions WHERE failed) AS failed_starts,
 (SELECT count(*) FROM h90_sessions WHERE review) AS review_sessions,
 (SELECT count(*) FROM h90_sessions WHERE offline) AS reconciled_offline_sessions,
 (SELECT coalesce(sum(wh),0) FROM h90_sessions) AS wh,
 (SELECT coalesce(sum(cost),0) FROM h90_sessions) AS revenue_vnd,
 (SELECT count(*) FROM meter_values m JOIN h90_sessions s ON s.id=m.session_id) AS meter_values,
 (SELECT count(*) FROM h90_segment) AS tariff_segments,
 (SELECT count(*) FROM h90_topups) AS topups, (SELECT count(*) FROM h90_refund) AS refunds,
 (SELECT count(*) FROM h90_adjustment) AS credit_adjustments,
 (SELECT count(*) FROM h90_ledger) AS credit_transactions, (SELECT count(*) FROM h90_loyalty) AS loyalty_transactions,
 (SELECT count(*) FROM ledger_entries l JOIN credit_accounts a ON a.id=l.credit_account_id
   WHERE l.entry_no=1 AND a.balance_vnd<0) AS wallets_in_shortfall,
 (SELECT count(*) FROM h90_bookings) AS bookings,
 (SELECT jsonb_object_agg(x.state,x.n) FROM (SELECT state,count(*) AS n FROM h90_bookings GROUP BY state) x) AS booking_statuses,
 (SELECT count(*) FROM e_invoices e JOIN h90_topups t ON t.id=e.top_up_id) AS invoices,
 (SELECT coalesce(jsonb_object_agg(rule,count),'{}') FROM issues WHERE count>0) AS violations,
 (SELECT jsonb_agg(per_site ORDER BY site_code) FROM per_site) AS rankings;
