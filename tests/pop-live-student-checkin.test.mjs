// Student check-in: class open flag, closed-class gate, weight date.
// (harness copied from pop-live-access)
//: visitor account (signup), Pop Live-only session, student entering through Pop Live,
// first access telling "not found" apart, and the Pop Live dash data.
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
CREATE TABLE IF NOT EXISTS evo_member_contracts(unit TEXT,evo_member_id TEXT,id_membership TEXT,membership_name TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT);
CREATE TABLE IF NOT EXISTS evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT,contacts_json TEXT,raw_json TEXT,is_current INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS gym_member_links(member_id INTEGER,gym_client_id TEXT,status TEXT);
CREATE TABLE IF NOT EXISTS evo_attendance_sessions(unit TEXT,id_activity_session TEXT,activity_date TEXT,start_time TEXT,activity_name TEXT,instructor_name TEXT,status TEXT);
CREATE TABLE IF NOT EXISTS checkin_reservation_snapshots(unit TEXT,session_id TEXT,activity_date TEXT,evo_member_id TEXT,member_name TEXT,checked_in INTEGER,removed INTEGER,status TEXT,slot_number INTEGER);
CREATE TABLE IF NOT EXISTS pop_fit_profile(member_id INTEGER PRIMARY KEY,height REAL,initial_weight REAL,updated_at TEXT);
CREATE TABLE IF NOT EXISTS pop_fit_entries(member_id INTEGER,weight REAL,updated_at TEXT);
CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,source TEXT,source_class_id TEXT,unit TEXT,class_name TEXT,starts_at TEXT,teacher_name TEXT,duration_minutes INTEGER DEFAULT 60,goal_type TEXT,goal_value REAL,goal_zone INTEGER,status TEXT DEFAULT 'planned',updated_at TEXT);
CREATE TABLE pop_live_devices(id INTEGER PRIMARY KEY,reference_number TEXT,display_name TEXT,ble_identifier TEXT,active INTEGER,device_type TEXT,unit_bike INTEGER,unit_gym INTEGER);
CREATE TABLE pop_live_session_devices(session_id INTEGER,device_id INTEGER,member_id TEXT,connected_at TEXT,PRIMARY KEY(session_id,device_id));`);
for(const f of ['migrations/20261104_pop_live_operation.sql','migrations/20261105_pop_live_member_performance.sql','migrations/20261105_pop_live_health_overrides.sql','migrations/20261126_pop_live_games.sql'])sql.exec(readFileSync(f,'utf8'));
const stmt=(text,args=[])=>({bind:(...v)=>stmt(text,v),first:async()=>sql.prepare(text).get(...args)||null,all:async()=>({results:sql.prepare(text).all(...args)}),run:async()=>{const r=sql.prepare(text).run(...args);return {meta:{changes:r.changes,last_row_id:Number(r.lastInsertRowid)}}}});
const DB={prepare:t=>stmt(t),batch:async list=>{const out=[];for(const s of list)out.push(await s.run());return out}};
const env={DB};
const call=async(path,body,token)=>{const r=await worker.fetch(new Request('https://worker'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,{waitUntil(){}});return {status:r.status,body:await r.json().catch(()=>({}))}};

sql.exec(`INSERT INTO pop_live_devices(id,reference_number,display_name,active,device_type,unit_bike,unit_gym) VALUES(1,'24','Relógio 24',1,'heart_rate',0,1),(2,'25','Relógio 25',1,'heart_rate',0,1);`);
const now=new Date(Date.now()-3*3600e3+10*60e3),pad=n=>String(n).padStart(2,'0');
const day=now.toISOString().slice(0,10),hm=pad(now.getUTCHours())+':'+pad(now.getUTCMinutes());
sql.exec(`INSERT INTO evo_attendance_sessions VALUES('gym','777','${day}','${hm}:00','Burn Pop','Renato','scheduled');`);
const s=await call('/auth/pop-live-signup',{name:'Marina Alves',cpf:'11144477735',birthDate:'1994-04-12',sex:'f',phone:'11955550123',email:'marina@exemplo.com',pin:'258036',terms:true});
const t=s.body.token;assert.ok(t);
const L=a=>call('/pop-live/student?unit=gym&action='+a,null,t);
const find=async()=>(await L('classes')).body.classes.find(c=>c.id==='777');
let c=await find();assert.equal(c.open,false);assert.equal(c.count,0);
const body={class_id:'777',device_type:'heart_rate',device_number:'24'};
// A student can check in even when the teacher has not opened the class yet: the session is created then.
let r=await call('/pop-live/student?unit=gym&action=checkin',body,t);assert.equal(r.status,200,JSON.stringify(r.body));
c=await find();assert.equal(c.open,true);
assert.equal((await find()).count,1);
assert.equal((await L('status&class_id=777')).body.already_registered,true);
// Weight date comes back after saving.
assert.equal((await call('/pop-live/student?unit=gym&action=health',{weight:68.5,height:165},t)).status,200);
const h=(await L('health')).body.health;assert.equal(h.weight,68.5);assert.match(h.weight_at,/^\d{4}-\d{2}-\d{2}$/);
// Bike Pop Free sends sex as "M"/"F"; the table only accepts "m"/"f" (CHECK), which used to break the whole save.
r=await call('/pop-live/student?unit=gym&action=health',{weight:'72,5',height:'1,70',sex:'F'},t);assert.equal(r.status,200,JSON.stringify(r.body));
const h2=(await L('health')).body.health;assert.equal(h2.weight,72.5);assert.equal(h2.height,170);assert.equal(h2.sex,'F');
assert.equal(sql.prepare('SELECT sex FROM pop_live_health_overrides').get().sex,'f');
assert.equal((await call('/pop-live/student?unit=gym&action=health',{weight:72,sex:'m'},t)).status,200);
assert.equal((await L('health')).body.health.sex,'M');assert.equal((await L('health')).body.health.height,170);
assert.equal((await call('/pop-live/student?unit=gym&action=health',{weight:72,sex:'X'},t)).body.error,'SEXO_INVALIDO');
// Entrada rápida: aula agendada de hoje aberta para check-in, com a vaga (bike) reservada; fora da janela não aparece.
{const mid=String(800000000000+Number(sql.prepare('SELECT id FROM members ORDER BY id DESC LIMIT 1').get().id));
 assert.equal((await L('booked-now')).body.class,null);
 sql.exec(`INSERT INTO checkin_reservation_snapshots(unit,session_id,activity_date,evo_member_id,removed,slot_number) VALUES('gym','777','${day}','${mid}',0,7)`);
 let q=(await L('booked-now')).body;assert.equal(q.class.id,'777');assert.equal(q.class.name,'Burn Pop');assert.equal(q.slot,7);
 const later=new Date(now.getTime()+3*3600e3),hm2=pad(later.getUTCHours())+':'+pad(later.getUTCMinutes());
 if(later.toISOString().slice(0,10)===day){sql.exec(`UPDATE evo_attendance_sessions SET start_time='${hm2}:00' WHERE id_activity_session='777'`);assert.equal((await L('booked-now')).body.class,null);sql.exec(`UPDATE evo_attendance_sessions SET start_time='${hm}:00' WHERE id_activity_session='777'`)}
 sql.exec(`UPDATE checkin_reservation_snapshots SET removed=1`);assert.equal((await L('booked-now')).body.class,null);}
// Pop Games e Pop Play abrem sessões pelo tablet, mas são jogos: não aparecem como aula para o aluno nem aceitam check-in.
{sql.exec(`INSERT INTO pop_live_sessions(id,source,source_class_id,unit,class_name,starts_at,status) VALUES
  (900,'manual','aula-avulsa','gym','Aulão de sábado','${day}T${hm}:00','planned'),
  (901,'manual','event-activity-5','gym','Desafio de Distância','${day}T${hm}:00','planned'),
  (902,'manual','pop-play','gym','Pop Play · Cabo de Guerra','${day}T${hm}:00','planned');
  INSERT INTO pop_live_game_rounds(session_id,event_id,game_type,config_json) VALUES(901,1,'distance','{}');`);
 const ids=(await L('classes')).body.classes.map(c=>c.id);
 assert.ok(ids.includes('manual-900'),'aula manual continua aparecendo');
 assert.ok(!ids.includes('manual-901')&&!ids.includes('manual-902'),'jogos não aparecem: '+ids);
 for(const id of ['manual-901','manual-902']){const x=await call('/pop-live/student?unit=gym&action=checkin',{class_id:id,device_type:'heart_rate',device_number:'25'},t);assert.equal(x.status,409);assert.equal(x.body.error,'AULA_FORA_DA_JANELA_DE_CHECKIN')}}
console.log('ok');
