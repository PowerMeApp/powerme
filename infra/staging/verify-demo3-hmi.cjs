const assert=require('node:assert/strict');
const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 const base='http://127.0.0.1:3000',hmi='http://simulator:8100';let token,siteId,changed=false;
 const request=async(url,body)=>{const r=await fetch(url,{...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},signal:AbortSignal.timeout(30000)});return {status:r.status,body:await r.json()}};
 try{
 const site=(await db.query("SELECT id,status FROM sites WHERE site_code='HCM-DEMO-3'")).rows[0];assert.equal(site?.status,'active');siteId=site.id;
 const points=(await db.query('SELECT serial_number FROM charge_points WHERE site_id=$1 ORDER BY serial_number',[siteId])).rows;assert.equal(points.length,2);
 const states=async()=>Promise.all(points.map(async p=>{const r=await request(hmi+'/api/'+p.serial_number+'/state');assert.equal(r.status,200);return {serial:p.serial_number,connectors:r.body.connectors}}));
 let before=await states();assert.equal(before.flatMap(p=>p.connectors).length,5);assert(before.flatMap(p=>p.connectors).every(c=>c.status==='Available'&&!c.tx));console.log('HMI_BEFORE',JSON.stringify(before.map(p=>({serial:p.serial,guns:p.connectors.map(c=>({id:c.id,status:c.status}))}))));
 const auth=await request(base+'/api/auth/v1/login',{email:'staff.demo3@powerme.test',password:process.env.DEMO_STAFF_PASSWORD});assert.equal(auth.status,200);token=auth.body.access_token;assert(token);
 const suspend=await request(base+'/api/operator/v1/sites/'+siteId+'/suspend',{reason:'PR #410 acceptance: Demo3 HMI suspension'});assert.equal(suspend.status,200);changed=true;assert(!suspend.body.warnings?.length,JSON.stringify(suspend.body.warnings));
 const locked=await states();assert(locked.flatMap(p=>p.connectors).every(c=>c.status==='Unavailable'&&c.inoperative));console.log('HMI_SUSPENDED',JSON.stringify(locked.map(p=>({serial:p.serial,guns:p.connectors.map(c=>({id:c.id,status:c.status,inoperative:c.inoperative}))}))));
 for(const p of locked)for(const c of p.connectors){const r=await request(hmi+'/api/'+p.serial+'/plug',{connector:c.id});assert.equal(r.status,400);assert.equal(r.body.ok,false);console.log('PLUG_BLOCKED',p.serial,c.id);}
 const resumed=await request(base+'/api/operator/v1/sites/'+siteId+'/resume',{reason:'PR #410 acceptance: restore Demo3 operation'});assert.equal(resumed.status,200);changed=false;assert(!resumed.body.warnings?.length);
 const opened=await states();assert(opened.flatMap(p=>p.connectors).every(c=>c.status==='Available'&&!c.inoperative));console.log('HMI_RESUMED',JSON.stringify(opened.map(p=>({serial:p.serial,guns:p.connectors.map(c=>({id:c.id,status:c.status}))}))));
 const serial=points[0].serial_number;let plugged=false;
 try{const r=await request(hmi+'/api/'+serial+'/plug',{connector:1});assert.equal(r.status,200);plugged=true;assert.equal((await states())[0].connectors[0].status,'Preparing');console.log('PLUG_AFTER_RESUME_OK');}finally{if(plugged)assert.equal((await request(hmi+'/api/'+serial+'/unplug',{connector:1})).status,200)}
 const counts=(await db.query('SELECT (SELECT count(*) FROM sites) sites,(SELECT count(*) FROM charge_points) points')).rows[0];assert.deepEqual(counts,{sites:'5',points:'10'});assert.equal(process.env.SEPAY_EINVOICE_REF_PREFIX,'PM-D261205-0CCABA');console.log('DEMO3_ACCEPTANCE_PASS');
 }finally{if(changed&&token&&siteId){const r=await request(base+'/api/operator/v1/sites/'+siteId+'/resume',{reason:'PR #410 acceptance cleanup'});if(r.status!==200)console.error('DEMO3_RESTORE_REQUIRED',r.status)}await db.end()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
