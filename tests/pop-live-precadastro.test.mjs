// Pop Live never leaves a student out: first access looks the CPF up in the EVO and queues the automation's
// student sync; whatever the result, the app can create a pre-registration "aguardando validação", which the
// admin links to the EVO student (classes move with it) or keeps as a visitor.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../club-pop-worker.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(readFileSync('tests/currency-schema.sql','utf8'));
sql.exec(`CREATE TABLE IF NOT EXISTS auth_sessions(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER,token_hash TEXT,expires_at TEXT,revoked_at TEXT);
CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY,actor_type TEXT,actor_id TEXT,action TEXT,entity_type TEXT,entity_id TEXT,metadata_json TEXT,created_at TEXT);
CREATE TABLE IF NOT EXISTS club_settings(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT);
CREATE TABLE IF NOT EXISTS evo_contract_catalog(tenant_key TEXT,unit TEXT,evo_contract_id TEXT,contract_name TEXT,is_active INTEGER);
CREATE TABLE IF NOT EXISTS evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT,contacts_json TEXT,raw_json TEXT,is_current INTEGER DEFAULT 1,synced_at TEXT,PRIMARY KEY(unit,evo_member_id));
CREATE TABLE IF NOT EXISTS gym_member_links(member_id INTEGER,gym_client_id TEXT UNIQUE,link_source TEXT,status TEXT);
CREATE TABLE IF NOT EXISTS evo_unit_config(unit TEXT PRIMARY KEY,dns TEXT,token TEXT,expires_at TEXT,enabled INTEGER);
CREATE TABLE IF NOT EXISTS evo_request_log(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,purpose TEXT,method TEXT,endpoint TEXT,status INTEGER,ok INTEGER,ref TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,source TEXT,source_class_id TEXT,unit TEXT,class_name TEXT,starts_at TEXT,status TEXT);
CREATE TABLE pop_live_session_devices(session_id INTEGER,device_id INTEGER,member_id TEXT,connected_at TEXT,result_json TEXT,PRIMARY KEY(session_id,device_id));
CREATE TABLE pop_live_records(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id INTEGER,record_key TEXT,label TEXT,kind TEXT,sex TEXT,member_ref TEXT,name TEXT,value_s REAL,race_date TEXT,voided INTEGER DEFAULT 0,void_reason TEXT,created_at TEXT);
CREATE TABLE pop_fit_profile(member_id INTEGER PRIMARY KEY,height REAL,initial_weight REAL,updated_at TEXT);
CREATE TABLE pop_fit_entries(member_id INTEGER,unit TEXT,attendance_key TEXT,weight REAL,height REAL,calories REAL,updated_at TEXT,extra_metrics TEXT,PRIMARY KEY(member_id,unit,attendance_key));`);
for(const f of ['migrations/20261105_pop_live_member_performance.sql','migrations/20261105_pop_live_health_overrides.sql','migrations/20261105_pop_fit_weight_history.sql'])sql.exec(readFileSync(f,'utf8'));
const stmt=(text,args=[])=>({bind:(...v)=>stmt(text,v),first:async()=>sql.prepare(text).get(...args)||null,all:async()=>({results:sql.prepare(text).all(...args)}),run:async()=>{const r=sql.prepare(text).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
const DB={prepare:t=>stmt(t),batch:async list=>{const out=[];for(const s of list)out.push(await s.run());return out}};
const env={DB};
const call=async(path,body,token,method)=>{const r=await worker.fetch(new Request('https://worker'+path,{method:method||(body?'POST':'GET'),headers:{'Content-Type':'application/json','x-clubpop-admin-cookie':'adm=1',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,{waitUntil(){}});return {status:r.status,body:await r.json().catch(()=>({}))}};
const sha=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');

// EVO credentials for both units; the mock answers by unit (Basic auth) and records every request.
sql.exec(`INSERT INTO evo_unit_config VALUES('bike','bikedns','t1','2099-12-31',1),('gym','gymdns','t2','2099-12-31',1);`);
const ANA='52998224725',CARLA='39053344705',DIEGO='16899535009',ELIS='11144477735';
const evo={bike:new Map([[ANA,{idMember:100,firstName:'Ana',lastName:'Aluna',document:ANA,email:'ana@exemplo.com',birthDate:'1990-01-01T00:00:00'}],
  [CARLA,{idMember:300,firstName:'Carla',lastName:'Nova',document:CARLA,birthDate:'1988-05-05T00:00:00',contacts:[{contactType:'E-mail',description:'carla@exemplo.com'}]}]]),
  gym:new Map([[ELIS,{idMember:400,firstName:'Elis',lastName:'Gym',document:ELIS,email:'elis@exemplo.com',birthDate:'1995-02-02'}]])};
const calls=[];
globalThis.fetch=async(url,init={})=>{
  const u=new URL(String(url));
  if(u.hostname==='loja-pop-green.vercel.app')return Response.json({ok:true,role:'admin',email:'admin@teste'});
  const auth=String(init.headers?.Authorization||'');const unit=auth.includes(btoa('gymdns:t2'))?'gym':'bike';
  calls.push(unit+' '+u.pathname);
  if(u.pathname==='/api/v1/members/basic'){const m=evo[unit].get(u.searchParams.get('document'));return Response.json(m?[{idMember:m.idMember,firstName:m.firstName,document:m.document}]:[])}
  const id=Number(u.pathname.split('/').pop());const m=[...evo[unit].values()].find(x=>x.idMember===id);
  return m?Response.json(m):new Response('{}',{status:404});
};

// Ana: Bike Pop student (active contract) already in the Club records, no PIN yet.
sql.exec(`INSERT INTO evo_contract_catalog VALUES('club-pop','bike','10','Plano Bike',1);
INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,id_membership,membership_name,membership_status,start_date,end_date,cancel_date,raw_json) VALUES('bike','100','k1','10','Plano Bike','active','2020-01-01','2099-01-01',NULL,'{}');
INSERT INTO evo_member_master(unit,evo_member_id,personal_json,raw_json) VALUES('bike','100','{"firstName":"Ana","lastName":"Aluna","document":"${ANA}","email":"ana@exemplo.com","birthDate":"1990-01-01"}','{}');`);
sql.prepare("INSERT INTO members(evo_member_id,cpf_hash,cpf_last4,first_name,last_name) VALUES(100,?,?,'Ana','Aluna')").run(await sha(ANA),ANA.slice(-4));
const anaId=sql.prepare('SELECT id FROM members WHERE evo_member_id=100').get().id;

// 1) Data that do not match: one EVO lookup per unit (bike finds Ana: basic + full record; gym: basic only),
//    the automation's sync queued for both units, and the app is told it can create the pre-registration.
const fa=await call('/auth/first-access',{cpf:ANA,email:'ana.nova@exemplo.com',birthDate:'1990-01-01',app:'live'});
assert.equal(fa.body.error,'DADOS_NAO_CONFEREM');assert.equal(fa.body.canSignup,true);assert.equal(fa.body.evoChecked,true);
assert.deepEqual(calls.sort(),['bike /api/v1/members/basic','bike /api/v2/members/100','gym /api/v1/members/basic']);
const queued=sql.prepare("SELECT unit,status,scheduled_minute FROM evo_sync_schedule_runs WHERE kind='student' ORDER BY unit").all();
assert.deepEqual(queued.map(r=>r.unit+':'+r.status),['bike:retry','gym:retry']);assert.ok(queued.every(r=>r.scheduled_minute.endsWith('-cadastro')));
assert.equal(sql.prepare("SELECT COUNT(*) n FROM evo_request_log WHERE purpose='first_access_lookup'").get().n,3);
// The Club Pop entry (no app=live) keeps its message, without the pre-registration offer.
assert.equal((await call('/auth/first-access',{cpf:ANA,email:'ana.nova@exemplo.com',birthDate:'1990-01-01'})).body.canSignup,undefined);
// Cooldown: the same CPF again does not call the EVO, and no second sync is queued.
calls.length=0;
assert.equal((await call('/auth/first-access',{cpf:ANA,email:'ana.nova@exemplo.com',birthDate:'1990-01-01',app:'live'})).body.evoChecked,false);
assert.equal(calls.length,0);assert.equal(sql.prepare("SELECT COUNT(*) n FROM evo_sync_schedule_runs").get().n,2);

// 2) A student only in the EVO (not yet synced to D1): the lookup brings the record and first access goes on.
const fc=await call('/auth/first-access',{cpf:CARLA,email:'carla@exemplo.com',birthDate:'1988-05-05',app:'live'});
assert.equal(fc.status,200,JSON.stringify(fc.body));assert.ok(fc.body.challenge);
assert.equal(sql.prepare("SELECT is_current FROM evo_member_master WHERE unit='bike' AND evo_member_id='300'").get().is_current,1);

// 3) Pre-registration with Ana's CPF and other data: a separate record ("pendente"), never Ana's.
const pre={name:'Ana Aluna',cpf:ANA,birthDate:'1990-01-01',sex:'f',phone:'11955550123',email:'ana.nova@exemplo.com',pin:'258036',terms:true};
const su=await call('/auth/pop-live-signup',pre);assert.equal(su.status,200,JSON.stringify(su.body));
assert.equal(su.body.member.pendingValidation,true);assert.equal(su.body.member.reason,'dados_nao_conferem');
const P=sql.prepare("SELECT id,evo_member_id,cpf_hash FROM members WHERE cpf_hash LIKE 'pendente:%'").get();
assert.ok(P&&P.id!==anaId);assert.equal(P.evo_member_id,null);
assert.equal(sql.prepare('SELECT pin_hash FROM members WHERE id=?').get(anaId).pin_hash,null);
assert.equal((await call('/auth/pop-live-signup',pre)).body.error,'CONTA_JA_CRIADA');
// Logs in through Pop Live only, as a visitor: no access to Ana's Club data.
assert.equal((await call('/auth/login',{cpf:ANA,pin:'258036'})).body.error,'CADASTRO_EM_VALIDACAO');
const li=await call('/auth/login',{cpf:ANA,pin:'258036',app:'live'});assert.equal(li.status,200);assert.equal(li.body.member.scope,'live');assert.equal(li.body.member.pendingValidation,true);
assert.equal(li.body.member.evoMemberId,null);
const dash=await call('/pop-live/student?unit=bike&action=dash',null,li.body.token);assert.equal(dash.body.visitor,true);assert.equal(dash.body.pending_validation,true);
// A class while pending: device and Pop Fit result under the pre-registration.
sql.exec(`INSERT INTO pop_live_sessions VALUES(1,'evo','9001','bike','Bike Pop','2026-12-12 18:00:00','closed');`);
sql.prepare('INSERT INTO pop_live_session_devices(session_id,device_id,member_id) VALUES(1,7,?)').run(String(800000000000+P.id));
sql.prepare("INSERT INTO pop_live_member_performance(session_id,member_id,unit,calories_estimated,status) VALUES(1,?,'bike',420,'final')").run(P.id);

// 4) Admin panel: the pre-registration with the reason, classes done and the Club student with the same CPF.
const list=await call('/admin/pop-live-precadastros');assert.equal(list.status,200,JSON.stringify(list.body));
const row=list.body.pending.find(x=>x.member_id===P.id);
assert.equal(row.reason,'dados_nao_conferem');assert.equal(row.classes,1);assert.equal(row.cpf_last4,ANA.slice(-4));assert.equal(row.phone,'11955550123');
assert.deepEqual(row.suggestion,{unit:'bike',evo_id:'100',name:'Ana Aluna'});
assert.equal(JSON.stringify(list.body).includes(ANA),false);

// 5) Validate and link to EVO 100 (one EVO request): the pre-registration joins Ana with its class and PIN.
calls.length=0;
const v=await call('/admin/pop-live-precadastros',{action:'validate',member_id:P.id,unit:'bike',evo_id:'100'});
assert.equal(v.status,200,JSON.stringify(v.body));assert.equal(v.body.merged,true);assert.equal(v.body.member_id,anaId);assert.deepEqual(calls,['bike /api/v2/members/100']);
assert.equal(sql.prepare('SELECT member_id FROM pop_live_member_performance WHERE session_id=1').get().member_id,anaId);
assert.equal(sql.prepare('SELECT member_id FROM pop_live_session_devices WHERE session_id=1').get().member_id,'100');
assert.equal(sql.prepare('SELECT status FROM members WHERE id=?').get(P.id).status,'MERGED');
assert.equal(sql.prepare('SELECT validation_status FROM pop_live_accounts WHERE member_id=?').get(anaId).validation_status,'validated');
assert.equal((await call('/auth/me',null,li.body.token)).status,401);
// Ana now logs in with that PIN and gets the full Club Pop session (active contract).
const al=await call('/auth/login',{cpf:ANA,pin:'258036',app:'live'});assert.equal(al.status,200);assert.equal(al.body.member.scope,'club');assert.equal(al.body.member.id,anaId);

// 6) Not found anywhere: pre-registration; the admin keeps it as a visitor.
const diego=await call('/auth/pop-live-signup',{...pre,name:'Diego Visita',cpf:DIEGO,email:'diego@exemplo.com',birthDate:'1992-03-03'});
assert.equal(diego.body.member.reason,'nao_encontrado');
const dId=sql.prepare('SELECT id FROM members WHERE cpf_last4=?').get(DIEGO.slice(-4)).id;
assert.equal((await call('/admin/pop-live-precadastros',{action:'keep_visitor',member_id:dId})).body.ok,true);
assert.equal((await call('/admin/pop-live-precadastros')).body.pending.length,0);
assert.equal((await call('/auth/login',{cpf:DIEGO,pin:'258036',app:'live'})).body.member.scope,'live');

// 7) A Gym Pop student who signed up before being synced: validation links that same record (no merge).
const elis=await call('/auth/pop-live-signup',{...pre,name:'Elis Gym',cpf:ELIS,email:'elis.antigo@exemplo.com',birthDate:'1995-02-02'});
assert.equal(elis.status,200,JSON.stringify(elis.body));
const eId=sql.prepare('SELECT id FROM members WHERE cpf_last4=?').get(ELIS.slice(-4)).id;
assert.equal((await call('/admin/pop-live-precadastros',{action:'validate',member_id:eId,unit:'gym',evo_id:'999'})).body.error,'EVO_CONSULTA_404');
const ve=await call('/admin/pop-live-precadastros',{action:'validate',member_id:eId,unit:'gym',evo_id:'400'});
assert.equal(ve.status,200,JSON.stringify(ve.body));assert.equal(ve.body.merged,false);
assert.equal(sql.prepare('SELECT gym_client_id FROM members WHERE id=?').get(eId).gym_client_id,'400');
assert.equal((await call('/admin/pop-live-precadastros',{action:'validate',member_id:eId,unit:'gym',evo_id:'400'})).body.error,'PRE_CADASTRO_NAO_ENCONTRADO');
console.log('PASS Pop Live pre-registration: EVO lookup with cooldown, sync queued, never blocked, admin validation and merge');
