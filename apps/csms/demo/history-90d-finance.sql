CREATE TEMP TABLE h90_topups ON COMMIT DROP AS
WITH inserted AS (
  INSERT INTO top_ups(gateway_reference,gateway_transaction_no,credit_account_id,amount_vnd,
    amount_paid_vnd,points_redeemed,points_discount_vnd,status,idempotency_key,created_at,expires_at,
    completed_at,refunded_at,updated_at)
  SELECT 'T248-TOP-'||t.n,CASE WHEN t.status IN ('credited','refunded') THEN '248'||t.n END,
    a.id,t.amount,t.amount-t.used*10,t.used,t.used*10,t.status::top_up_status,'t248-topup-'||t.n,
    to_timestamp(t.at-60),to_timestamp(t.at+840),to_timestamp(CASE WHEN t.status='expired' THEN t.at+840 ELSE t.at END),
    CASE WHEN t.status='refunded' THEN to_timestamp(t.at+3600) END,
    to_timestamp(CASE t.status WHEN 'refunded' THEN t.at+3600 WHEN 'expired' THEN t.at+840 ELSE t.at END)
  FROM h90_topup t JOIN h90_drivers d ON d.n=t.driver JOIN credit_accounts a ON a.driver_id=d.driver_id
  ORDER BY t.n RETURNING *
)
SELECT t.*,i.id,i.credit_account_id,i.amount_paid_vnd,i.created_at,i.completed_at
FROM h90_topup t JOIN inserted i ON i.gateway_reference='T248-TOP-'||t.n;
CREATE UNIQUE INDEX ON h90_topups(n);

INSERT INTO e_invoices(invoice_no,top_up_id,status,amount_vnd,vat_rate,vat_amount_vnd,
  created_at,issued_at,updated_at,next_attempt_at)
SELECT CASE WHEN t.n NOT IN (28,29,30) THEN 'T248-VAT-'||t.n END,t.id,
  CASE WHEN t.n IN (28,29,30) THEN 'failed' ELSE 'issued' END::e_invoice_status,
  t.amount_paid_vnd,x.rate,round(t.amount_paid_vnd*x.rate::numeric/(100+x.rate)),t.completed_at,
  CASE WHEN t.n NOT IN (28,29,30) THEN t.completed_at+interval '5 seconds' END,t.completed_at+interval '5 seconds',
  CASE WHEN t.n IN (28,29,30) THEN timestamptz '2099-01-01 00:00:00+00' END
FROM h90_topups t CROSS JOIN LATERAL
  (SELECT CASE WHEN t.completed_at<timestamptz '2027-01-01 00:00:00+07' THEN 8 ELSE 10 END rate) x
WHERE t.status IN ('credited','refunded');

INSERT INTO refunds(top_up_id,kind,amount_vnd,status,requested_by,gateway_refund_no,failure_reason,
  created_at,completed_at,updated_at)
SELECT t.id,'top_up',t.amount_paid_vnd,r.status::refund_status,p.admin_id,
  CASE WHEN r.status='done' THEN '2489'||r.topup END,
  CASE WHEN r.status='failed' THEN 'Cổng thanh toán từ chối (demo)' END,to_timestamp(r.at-60),
  CASE WHEN r.status='done' THEN to_timestamp(r.at) END,to_timestamp(r.at)
FROM h90_refund r JOIN h90_topups t ON t.n=r.topup CROSS JOIN h90_parameters p;

INSERT INTO payment_status_events(kind,ref_id,from_status,to_status,source,actor_user_id,at)
SELECT 'top_up',t.id,x.prev,x.next,x.src::payment_status_event_source,
  CASE x.src WHEN 'create' THEN d.driver_id WHEN 'admin' THEN p.admin_id END,x.at
FROM h90_topups t JOIN h90_drivers d ON d.n=t.driver CROSS JOIN h90_parameters p
CROSS JOIN LATERAL (VALUES (NULL,'pending','create',t.created_at,true),
  ('pending',CASE WHEN t.status='refunded' THEN 'credited' ELSE t.status END,
   CASE WHEN t.status='expired' THEN 'expire' ELSE 'ipn' END,t.completed_at,true),
  ('credited','refunded','admin',to_timestamp(t.at+3600),t.status='refunded')) x(prev,next,src,at,enabled)
WHERE x.enabled;

INSERT INTO payment_status_events(kind,ref_id,from_status,to_status,source,actor_user_id,at)
SELECT 'refund',r.id,x.prev,x.next,'admin',r.requested_by,x.at
FROM h90_topups t JOIN refunds r ON r.top_up_id=t.id
CROSS JOIN LATERAL (VALUES (NULL,'requested',r.created_at,true),
  ('requested',r.status::text,r.updated_at,r.status<>'requested')) x(prev,next,at,enabled)
WHERE x.enabled;

INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,balance_after_vnd,
  session_id,top_up_id,reservation_id,adjustment_reason,created_at)
SELECT a.id,l.entry,l.type::credit_transaction_type,l.amount,l.balance,s.id,t.id,b.id,
  CASE WHEN l.type='adjustment' THEN 'manual'::credit_adjustment_reason END,to_timestamp(l.at)
FROM h90_ledger l JOIN h90_drivers d ON d.n=l.driver JOIN credit_accounts a ON a.driver_id=d.driver_id
LEFT JOIN h90_sessions s ON l.type='session_debit' AND s.n=l.ref
LEFT JOIN h90_topups t ON l.type IN ('top_up','refund') AND t.n=l.ref
LEFT JOIN h90_bookings b ON l.type='reservation_fee' AND b.n=l.ref
ORDER BY l.driver,l.entry;

INSERT INTO credit_adjustments(user_id,credit_account_id,amount_vnd,reason_code,note,status,idempotency_key,
  created_by,credit_transaction_id,created_at,updated_at)
SELECT d.driver_id,a.id,x.amount,'compensation','Điều chỉnh tín dụng phục vụ demo','applied',
  't248-adjust-'||x.n,p.admin_id,ct.id,to_timestamp(x.at),to_timestamp(x.at)
FROM h90_adjustment x JOIN h90_drivers d ON d.n=x.driver JOIN credit_accounts a ON a.driver_id=d.driver_id
JOIN h90_ledger l ON l.type='adjustment' AND l.ref=x.n
JOIN credit_transactions ct ON ct.credit_account_id=a.id AND ct.entry_no=l.entry CROSS JOIN h90_parameters p;

INSERT INTO loyalty_transactions(loyalty_account_id,entry_no,transaction_type,points,expires_at,
  session_id,top_up_id,created_at)
SELECT a.id,l.entry,l.type::loyalty_transaction_type,l.points,
  CASE WHEN l.type='earn' THEN to_timestamp(l.at)+interval '12 months' END,s.id,t.id,to_timestamp(l.at)
FROM h90_loyalty l JOIN h90_drivers d ON d.n=l.driver JOIN loyalty_accounts a ON a.driver_id=d.driver_id
LEFT JOIN h90_sessions s ON l.type='earn' AND s.n=l.ref
LEFT JOIN h90_topups t ON l.type='redeem' AND t.n=l.ref
ORDER BY l.driver,l.entry;

UPDATE credit_accounts a SET balance_vnd=x.balance,
  status=CASE WHEN x.balance<0 THEN 'in_shortfall' ELSE 'active' END::credit_account_status,updated_at=now()
FROM (SELECT DISTINCT ON (driver) driver,balance FROM h90_ledger ORDER BY driver,entry DESC) x
JOIN h90_drivers d ON d.n=x.driver WHERE a.driver_id=d.driver_id;
UPDATE loyalty_accounts a SET points_balance=x.balance,updated_at=now()
FROM (SELECT driver,sum(points) AS balance FROM h90_loyalty GROUP BY driver) x
JOIN h90_drivers d ON d.n=x.driver WHERE a.driver_id=d.driver_id;
INSERT INTO charging_statements(session_id,driver_id,energy_wh,amount_vnd,earned_points,debit_id,loyalty_entry_id,created_at)
SELECT s.id,d.driver_id,s.wh,s.cost,l.points,c.id,l.id,c.created_at
FROM h90_sessions s JOIN h90_drivers d ON d.n=s.driver JOIN credit_transactions c
ON c.session_id=s.id AND c.transaction_type='session_debit'
JOIN loyalty_transactions l ON l.session_id=s.id AND l.transaction_type='earn';
