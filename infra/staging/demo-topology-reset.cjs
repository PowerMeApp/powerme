const {Client}=require('pg');
const {hashChargePointPassword}=require('./dist/stations/charge-point-credential.js');
(async()=>{
 if(process.env.CONFIRM_DEMO_TOPOLOGY!=='RESET_STAGING_DEMO') throw Error('Explicit staging confirmation required');
 const plan=JSON.parse(process.env.DEMO_TOPOLOGY_JSON);
 if(plan.sites.length!==5||plan.sites.some(s=>s.charge_points.length!==2||s.charge_points.some(p=>!Number.isInteger(p.connectors)||p.connectors<1||p.connectors>4))) throw Error('Invalid topology');
 const password=process.env.DEMO_CHARGE_POINT_PASSWORD, staffPassword=process.env.DEMO_STAFF_PASSWORD;
 if(!password||password.length<16||!staffPassword||staffPassword.length<12) throw Error('Missing configured demo passwords');
 const cpHash=await hashChargePointPassword(password), staffHash=await hashChargePointPassword(staffPassword);
 const c=new Client({connectionString:process.env.DATABASE_URL});await c.connect();
 try{
 await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='15s'");
 const root=['sites','top_ups','credit_transactions','loyalty_transactions'];
 const closure=(await c.query(`WITH RECURSIVE affected(oid) AS (SELECT unnest($1::regclass[])::oid UNION SELECT f.conrelid FROM pg_constraint f JOIN affected a ON f.confrelid=a.oid WHERE f.contype='f') SELECT oid::regclass::text name FROM affected ORDER BY name`,[root])).rows.map(x=>x.name);
 if(['users','drivers','vehicles','vehicle_models','operators','admins','credit_accounts','loyalty_accounts','charge_point_models'].some(t=>closure.includes(t))) throw Error('Unexpected protected table in reset closure');
 console.log('RESET_TABLES',JSON.stringify(closure));
 const staff=(await c.query('SELECT user_id,operator_id,staff_role FROM operator_staff')).rows;
 for(const table of ['tariff_plans','tariff_periods']) await c.query(`CREATE TEMP TABLE keep_${table} AS SELECT * FROM ${table} WHERE site_id IS NULL`);
 await c.query('TRUNCATE sites,top_ups,credit_transactions,loyalty_transactions CASCADE');
 for(const table of ['tariff_plans','tariff_periods']) await c.query(`INSERT INTO ${table} OVERRIDING SYSTEM VALUE SELECT * FROM keep_${table}`);
 for(const row of staff) await c.query('INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,$3,NULL)',[row.user_id,row.operator_id,row.staff_role]);
 await c.query("UPDATE credit_accounts SET balance_vnd=0,status=CASE WHEN status='closed' THEN status ELSE 'active'::credit_account_status END,updated_at=now()");
 await c.query('UPDATE loyalty_accounts SET points_balance=0,updated_at=now()');
 await c.query(`INSERT INTO credit_accounts(driver_id,status,balance_vnd) SELECT d.user_id,'active',0 FROM drivers d JOIN users u ON u.id=d.user_id WHERE u.account_status='active' ON CONFLICT(driver_id) DO NOTHING`);
 const accounts=(await c.query("SELECT id FROM credit_accounts WHERE status='active' ORDER BY id")).rows;
 for(const {id} of accounts){
 const t=(await c.query(`INSERT INTO top_ups(gateway_reference,credit_account_id,amount_vnd,points_discount_vnd,amount_paid_vnd,status,idempotency_key,expires_at,completed_at)
 VALUES($1,$2,500000,0,500000,'credited',$1,now()+interval '15 minutes',now()) RETURNING id`,['DEMO-SEED-'+id,id])).rows[0];
 await c.query("INSERT INTO credit_transactions(credit_account_id,entry_no,transaction_type,amount_vnd,balance_after_vnd,top_up_id) VALUES($1,1,'top_up',500000,500000,$2)",[id,t.id]);
 await c.query('UPDATE credit_accounts SET balance_vnd=500000 WHERE id=$1',[id]);
 }
 const op=(await c.query("SELECT id FROM operators WHERE status='active' ORDER BY (tax_code='0312345678') DESC,id LIMIT 1")).rows[0];if(!op)throw Error('No active demo operator');
 for(let s=0;s<5;s++){
 const site=plan.sites[s];const siteId=(await c.query(`INSERT INTO sites(site_code,operator_id,site_name,address,latitude,longitude,status) VALUES($1,$2,$3,$4,$5,$6,'active') RETURNING id`,[site.site_code,op.id,site.name,'Trạm giả lập phục vụ demo, TP.HCM',10.77+s*0.008,106.69+s*0.006])).rows[0].id;
 const email=s===0?'staff.demo@powerme.test':`staff.demo${s+1}@powerme.test`;
 const user=(await c.query(`INSERT INTO users(email,full_name,role,account_status,password_hash) VALUES($1,$2,'operator_staff','active',$3) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash,account_status='active' WHERE users.role='operator_staff' RETURNING id`,[email,'Operator '+site.name,staffHash])).rows[0];if(!user)throw Error('Account role conflict');
 await c.query(`INSERT INTO operator_staff(user_id,operator_id,staff_role,site_id) VALUES($1,$2,'manager',$3) ON CONFLICT(user_id) DO UPDATE SET operator_id=excluded.operator_id,staff_role=excluded.staff_role,site_id=excluded.site_id`,[user.id,op.id,siteId]);
 for(let p=0;p<2;p++){
 const point=site.charge_points[p];const guns=Array.from({length:point.connectors},(_,i)=>({no:i+1,type:'ccs2',max_current_a:200}));const modelCode='DEMO-DC120-'+point.connectors;
 const model=(await c.query(`INSERT INTO charge_point_models(code,vendor,series,display_prefix,rated_power_kw,connector_type,connector_count,min_voltage_v,max_voltage_v,max_current_a,connectors) VALUES($1,'PowerMe','D1','DEMO',120,'ccs2',$2,150,1000,200,$3) ON CONFLICT(code) DO UPDATE SET connectors=excluded.connectors RETURNING id`,[modelCode,point.connectors,JSON.stringify(guns)])).rows[0];
 const cp=(await c.query(`INSERT INTO charge_points(serial_number,display_code,site_id,model,model_id,rated_power_kw,lifecycle,basic_auth_password_hash,free_vend_tag) VALUES($1,$2,$3,$4,$5,120,'awaiting_connection',$6,'HMI-FREEVEND') RETURNING id`,[point.serial,`PM-DEMO-HCM-${s+1}${p+1}`,siteId,modelCode,model.id,cpHash])).rows[0];
 for(let no=1;no<=point.connectors;no++)await c.query("INSERT INTO connectors(charge_point_id,connector_no,connector_type,max_power_kw,status) VALUES($1,$2,'ccs2',60,'Unavailable')",[cp.id,no]);
 console.log('DEMO_POINT',site.name,point.serial,point.connectors,'operator='+email);
 }
 }
 const check=(await c.query('SELECT (SELECT count(*)::int FROM sites) sites,(SELECT count(*)::int FROM charge_points) points,(SELECT count(*)::int FROM connectors) guns')).rows[0];
 if(check.sites!==5||check.points!==10||check.guns!==plan.sites.flatMap(s=>s.charge_points).reduce((n,p)=>n+p.connectors,0))throw Error('Post-seed count mismatch');
 await c.query('COMMIT');console.log('SEED_COMMITTED',JSON.stringify(check));
 }catch(e){await c.query('ROLLBACK');throw e}finally{await c.end()}
})().catch(e=>{console.error(e.message);process.exitCode=1});

