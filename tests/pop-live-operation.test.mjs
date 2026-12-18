import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {popLiveOperation,validateRules,consolidate,autoFinishStaleSessions} from '../lib/pop-live-operation.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec(`
CREATE TABLE pop_live_app_tokens(token TEXT PRIMARY KEY,active INTEGER);
CREATE TABLE evo_attendance_sessions(unit TEXT,id_activity_session TEXT,activity_date TEXT,start_time TEXT,activity_name TEXT,instructor_name TEXT,status TEXT);
CREATE TABLE pop_live_sessions(id INTEGER PRIMARY KEY,source TEXT,source_class_id TEXT,unit TEXT,class_name TEXT,starts_at TEXT,teacher_name TEXT,duration_minutes INTEGER DEFAULT 60,goal_type TEXT,goal_value REAL,goal_zone INTEGER,status TEXT DEFAULT 'planned',updated_at TEXT);
CREATE TABLE pop_live_devices(id INTEGER PRIMARY KEY,reference_number TEXT,display_name TEXT,ble_identifier TEXT,active INTEGER,device_type TEXT,unit_bike INTEGER,unit_gym INTEGER);
CREATE TABLE pop_live_session_devices(session_id INTEGER,device_id INTEGER,member_id TEXT,PRIMARY KEY(session_id,device_id));
CREATE TABLE checkin_reservation_snapshots(unit TEXT,session_id TEXT,activity_date TEXT,evo_member_id TEXT,member_name TEXT,checked_in INTEGER,removed INTEGER,status TEXT,slot_number INTEGER);
CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id TEXT,gym_client_id TEXT,birth_date TEXT,first_name TEXT,last_name TEXT,cpf_hash TEXT);
CREATE TABLE pop_fit_profile(member_id INTEGER PRIMARY KEY,height REAL,initial_weight REAL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE pop_fit_entries(member_id INTEGER,weight REAL,updated_at TEXT);
CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT,is_current INTEGER DEFAULT 1);
`);
sql.exec(readFileSync(new URL('../migrations/20261104_pop_live_operation.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/20261105_pop_live_member_performance.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/20261105_pop_live_manual_drafts.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/20261105_pop_fit_weight_history.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/20261105_pop_live_selected_members.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/20261105_pop_live_health_overrides.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/20261105_pop_live_session_exclusions.sql',import.meta.url),'utf8'));
const token='11111111-1111-4111-8111-111111111111',key='22222222-2222-4222-8222-222222222222';
sql.prepare('INSERT INTO pop_live_app_tokens VALUES(?,1)').run(token);
sql.exec("INSERT INTO evo_attendance_sessions VALUES('gym','123',date('now','-3 hours'),'23:59','Aula oficial','Professor','scheduled'); INSERT INTO pop_live_devices(id,reference_number,ble_identifier,active,device_type,unit_bike,unit_gym) VALUES(1,'21','AA:BB:CC:DD:EE:FF',1,'heart_rate',1,1); INSERT INTO members(id,evo_member_id,gym_client_id,birth_date,first_name,last_name) VALUES(1,'77','88','1986-01-01','Test','Student'); INSERT INTO pop_fit_profile(member_id,height,initial_weight) VALUES(1,170,75); INSERT INTO evo_member_master(unit,evo_member_id,personal_json) VALUES('gym','88','{\"gender\":\"Female\"}');");
const DB={prepare(query){let params=[];return {readOnly:/^SELECT/i.test(query.trim()),bind(...p){params=p;return this},async first(){return sql.prepare(query).get(...params)||null},async all(){return {results:sql.prepare(query).all(...params)}},async run(){const r=sql.prepare(query).run(...params);return {meta:{changes:r.changes,last_row_id:r.lastInsertRowid}}}}},async batch(items){sql.exec('BEGIN');try{const r=[];for(const i of items)r.push(i.readOnly?await i.all():await i.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
const call=async(path,data,t=token)=>{const request=new Request('https://test'+path,{method:data?'POST':'GET',headers:{authorization:'Bearer '+t},body:data?JSON.stringify(data):undefined});return popLiveOperation(request,{DB},new URL(request.url),(body,status=200)=>({body,status}));};
assert.equal((await call('/pop-live/classes?unit=gym',null,'bad')).status,401);
assert.equal((await call('/pop-live/classes?unit=gym')).body.classes[0].id,'123');
let a=await call('/pop-live/sessions',{unit:'gym',class_id:'123'});assert.equal(a.status,200);const id=a.body.session.id;
assert.equal((await call('/pop-live/sessions',{unit:'gym',class_id:'123'})).body.session.id,id);
const route='/pop-live/sessions/'+id;
assert.equal((await call(route+'/participants',{member_id:'88',watch:'21'})).status,409);
sql.exec("INSERT INTO checkin_reservation_snapshots VALUES('gym','123',date('now','-3 hours'),'88','Aluno real',1,0,'checked_in',1)");
assert.equal((await call(route+'/participants',{member_id:'88',watch:'21'})).status,200);
assert.equal((await call(route+'/participants',null,'bad')).status,401);
const p=(await call(route+'/participants')).body.participants[0];assert.equal(p.photoUrl,null);assert.equal(p.watch,'21');assert.equal(p.profileComplete,true);
sql.exec("CREATE TABLE club_profile_photos(member_id INTEGER PRIMARY KEY,photo_token TEXT);INSERT INTO club_profile_photos VALUES(1,'33333333-3333-4333-8333-333333333333')");
assert.equal((await call(route+'/participants')).body.participants[0].photoUrl,'https://test/member/profile-photo/image/33333333-3333-4333-8333-333333333333');
assert.equal((await call(route+'/participants',null,'bad')).status,401);
const rules={type:'zone',target:10,zone:3,podium:'z3',showTV:false};
assert.throws(()=>validateRules({...rules,target:-1}));
// Distance goal (km): Bike only; progress is the class's summed distance.
const distanceRules={type:'distance',target:30,zone:0,podium:'kcal',showTV:true};
assert.deepEqual(validateRules(distanceRules),{type:'distance',target:30,zone:0,podium:'kcal',showTV:true});
const kmResult=consolidate([{member_id:'1',watch:'5',kcal:300,zones:[0,0,600,0,0],sensor_types:['cadence'],distance_km:12.4},{member_id:'2',watch:'6',kcal:250,zones:[0,0,600,0,0],sensor_types:['cadence'],distance_km:18.1}],2700,distanceRules,'bike');
assert.equal(kmResult.progress,30.5);assert.equal(kmResult.achieved,true);
assert.equal(consolidate([{member_id:'1',watch:'5',kcal:300,zones:[0,0,600,0,0],sensor_types:['cadence'],distance_km:10}],2700,distanceRules,'bike').achieved,false);
// Teacher-zone time (Bike ranking): kept when consistent, dropped (never blocking the close) when not.
{const base={member_id:'1',watch:'5',kcal:300,zones:[0,0,600,0,0],sensor_types:['cadence'],distance_km:10};
 const ok=consolidate([{...base,cue_s:1200.4,cue_in:900.6}],2700,distanceRules,'bike').people[0];assert.deepEqual([ok.cue_s,ok.cue_in],[1200,901]);
 for(const bad of [{cue_s:5000,cue_in:10},{cue_s:100,cue_in:500},{cue_s:-1,cue_in:0},{cue_s:'x',cue_in:1}]){const p=consolidate([{...base,...bad}],2700,distanceRules,'bike').people[0];assert.equal(p.cue_s,undefined)}
 assert.equal(consolidate([base],2700,distanceRules,'bike').people[0].cue_s,undefined,'older tablets send nothing');}
assert.equal((await call(route+'/start',{operation_key:key,rules:distanceRules})).body.error,'META_INVALIDA','Gym class cannot use a distance goal');
a=await call(route+'/start',{operation_key:key,rules});assert.equal(a.body.session.status,'running');const started=a.body.session.started_at;
assert.equal((await call(route+'/start',{operation_key:key,rules})).body.session.started_at,started);
assert.equal((await call(route+'/start',{operation_key:key,rules:{...rules,podium:'z5'}})).status,409);
assert.equal((await call(route+'/close',{operation_key:key})).status,409);
const people=[{member_id:'88',watch:'21',kcal:2,zones:[0,0,10,0,0]}];
assert.throws(()=>consolidate(people,1,rules));
// Aula parada: até 1 hora não encerra; depois de 1 hora o servidor encerra sem perder os dados do aparelho.
assert.equal((await autoFinishStaleSessions(DB,started+3599000)).finished,0);
assert.equal((await autoFinishStaleSessions(DB,started+3600001)).finished,1);
{const auto=sql.prepare('SELECT status,finished_at,results_json FROM pop_live_sessions WHERE started_at=?').get(started);assert.equal(auto.status,'finished');assert.equal(auto.finished_at,started+3600000);assert.equal(JSON.parse(auto.results_json).auto,true);}
assert.equal((await call(route+'/close',{operation_key:key})).status,409,'auto-finished class waits for the tablet results before closing');
a=await call(route+'/finish',{operation_key:key,finished_at:started+10000,people,sensor_health:[{bike:2,spikes:1,lost_s:0,ride_s:5,rpm_max:90}]});assert.equal(a.status,200);
assert.equal(JSON.parse(sql.prepare('SELECT results_json FROM pop_live_sessions WHERE started_at=?').get(started).results_json).sensor_health,undefined,'saúde dos sensores só na Bike (esta aula é Gym)');
assert.equal(JSON.parse(sql.prepare('SELECT results_json FROM pop_live_sessions WHERE started_at=?').get(started).results_json).people.length,1,'late results from the tablet are kept');
assert.equal(JSON.parse(sql.prepare('SELECT results_json FROM pop_live_sessions WHERE started_at=?').get(started).results_json).auto,undefined);
assert.equal((await call(route+'/finish',{operation_key:key,finished_at:started+10000,people})).body.session.finished_at,started+10000);
// Vencedores dos desafios da aula: o tablet envia o pódio no fim; repetir não duplica; dados fora do formato são recusados.
{const ch=[{seq:1,type:'distance',title:'Corrida de distância',at:started+5000,podium:[{place:1,name:'Ana Paula',value:'0,80 km',bike:3,member_id:'88'},{place:2,name:'Bruno',value:'0,70 km',bike:5,member_id:null}]},
 {seq:2,type:'teams',title:'Equipes Secretas',podium:[{place:1,name:'Equipe A',value:'1,20 km',members:[{name:'Ana Paula',bike:3,member_id:'88',value:'0,70 km'},{name:'Caio',bike:7,member_id:null}]}]}];
 let r=await call(route+'/challenges',{operation_key:key,challenges:ch});assert.equal(r.status,200);assert.equal(r.body.saved,2);
 r=await call(route+'/challenges',{operation_key:key,challenges:ch});assert.equal(r.status,200);
 const sid=sql.prepare('SELECT id FROM pop_live_sessions WHERE started_at=?').get(started).id;
 assert.deepEqual(sql.prepare('SELECT seq,type,title FROM pop_live_class_challenges WHERE session_id=? ORDER BY seq').all(sid).map(x=>[x.seq,x.type,x.title]),[[1,'distance','Corrida de distância'],[2,'teams','Equipes Secretas']]);
 assert.deepEqual(JSON.parse(sql.prepare('SELECT podium_json FROM pop_live_class_challenges WHERE session_id=? AND seq=2').get(sid).podium_json)[0].members.map(m=>m.value??null),['0,70 km',null]);
 for(const bad of [[{...ch[0],type:'apagar'}],[{...ch[1],podium:[{...ch[1].podium[0],members:[{name:'X',member_id:null,value:'x'.repeat(41)}]}]}],[{...ch[0],podium:[]}],[{...ch[0],podium:[{place:4,name:'X',value:'1'}]}],[{...ch[0],podium:[{place:1,name:'X',value:'1',member_id:'abc'}]}],[ch[0],ch[0]],'x'])
  assert.equal((await call(route+'/challenges',{operation_key:key,challenges:bad})).body.error,'DESAFIOS_INVALIDOS');
 assert.equal((await call(route+'/challenges',{operation_key:'00000000-0000-4000-8000-000000000000',challenges:ch})).body.error,'SESSAO_EM_OUTRO_APARELHO');}
a=await call(route+'/close',{operation_key:key});assert.equal(a.body.saved,true);assert.equal(a.body.session.status,'closed');
assert.equal((await call(route+'/close',{operation_key:key})).body.saved,true);
assert.equal(sql.prepare('SELECT COUNT(*) n FROM pop_live_member_performance').get().n,1);
assert.equal(sql.prepare('SELECT calories_estimated FROM pop_live_member_performance').get().calories_estimated,2);
assert.equal(JSON.parse(sql.prepare('SELECT result_json FROM pop_live_session_devices').get().result_json).kcal,2);
assert.equal((await call(route+'/results')).body.results.podium[0].member_id,'88');
assert.equal(sql.prepare('SELECT count(*) n FROM pop_live_sessions').get().n,1);
console.log('PASS: auth, official class, idempotent creation, actual check-in required, profile lookup, frozen rules, transitions, validation, rankings and atomic idempotent close (SQLite adapter).');

// Manual sessions must work on the existing APK without an EVO class or check-in.
const manualId=Number(sql.prepare("INSERT INTO pop_live_sessions(source,unit,class_name,starts_at) VALUES('manual','gym','Teste',datetime('now','-3 hours'))").run().lastInsertRowid);
const manualClass='manual-'+manualId;
const linkedBefore=sql.prepare('SELECT count(*) n FROM pop_live_session_devices').get().n;
assert.equal((await call('/pop-live/classes?unit=bike')).body.classes.some(c=>c.id===manualClass),false);
assert.ok((await call('/pop-live/classes?unit=gym')).body.classes.some(c=>c.id===manualClass));
assert.equal((await call('/pop-live/sessions',{unit:'bike',class_id:manualClass})).status,404);
assert.equal((await call('/pop-live/sessions',{unit:'gym',class_id:manualClass})).body.session.id,manualId);
const manualRoute='/pop-live/sessions/'+manualId;
assert.deepEqual((await call(manualRoute+'/participants')).body.participants,[]);
sql.prepare('INSERT INTO pop_live_session_devices(session_id,device_id,member_id) VALUES(?,?,?)').run(manualId,1,'88');
const monitor=(await call(manualRoute+'/participants')).body.participants[0];
assert.equal(monitor.member_id,'88');assert.equal(monitor.watch,'21');
const startedManual=(await call(manualRoute+'/start',{operation_key:key,rules})).body.session;
assert.equal(startedManual.status,'running');
assert.equal((await call(manualRoute+'/finish',{operation_key:key,finished_at:startedManual.started_at,people:[{member_id:'88',watch:'21',kcal:0,zones:[0,0,0,0,0]}]})).body.session.status,'finished');
assert.equal((await call(manualRoute+'/close',{operation_key:key})).body.session.status,'closed');
assert.equal(sql.prepare('SELECT count(*) n FROM pop_live_session_devices').get().n,linkedBefore+1);
// Manual monitored sessions now also save performance; verify this session and idempotency.
assert.equal(sql.prepare('SELECT count(*) n FROM pop_live_member_performance WHERE session_id=?').get(manualId).n,1);
assert.equal((await call(manualRoute+'/close',{operation_key:key})).body.saved,true);
assert.equal(sql.prepare('SELECT count(*) n FROM pop_live_member_performance WHERE session_id=?').get(manualId).n,1);

const cpfHash=createHash('sha256').update('52998224725').digest('hex');
sql.prepare('UPDATE members SET cpf_hash=? WHERE id=1').run(cpfHash);
const selectionSession=Number(sql.prepare("INSERT INTO pop_live_sessions(source,unit,class_name,starts_at) VALUES('manual','gym','Pesquisa CPF',datetime('now','-3 hours'))").run().lastInsertRowid);
const selectionRoute='/pop-live/sessions/'+selectionSession;
const foundByCpf=await call(selectionRoute+'/lookup',{cpf:'52998224725'});
assert.equal(foundByCpf.status,200);
assert.equal(foundByCpf.body.found,true);
assert.equal(foundByCpf.body.member.member_id,'88');
assert.equal((await call(selectionRoute+'/lookup',{cpf:'11111111111'})).status,400);
// Cadastro EVO incompleto (sem CPF, nascimento e sobrenome): avisa o que falta e nunca devolve o ID EVO como CPF.
sql.exec(`INSERT INTO evo_member_master(unit,evo_member_id,personal_json,is_current) VALUES('gym','7700770','{"firstName":"Fulana Semdoc"}',1)`);
sql.exec(`INSERT INTO evo_member_master(unit,evo_member_id,personal_json,is_current) VALUES('gym','7700771','{"firstName":"Ciclana"}',1)`);
const incomplete=await call(selectionRoute+'/lookup',{member_id:'7700770'});
assert.equal(incomplete.body.requires_registration,true);
assert.deepEqual(incomplete.body.missing,['cpf','birth_date']);
assert.equal(incomplete.body.member.cpf,'');
assert.equal(incomplete.body.member.name,'Fulana Semdoc');
assert.deepEqual((await call(selectionRoute+'/lookup',{member_id:'7700771'})).body.missing,['cpf','birth_date','name']);
const selection=await call(selectionRoute+'/select-member',{member_id:'88'});
assert.equal(selection.status,200);
assert.equal(selection.body.selected,true);
assert.equal(selection.body.attendance_created,false);
assert.equal((await call(selectionRoute+'/lookup',{member_id:'88'})).body.member.sex,'f');
assert.equal((await call(selectionRoute+'/members/88/health',{sex:'invalid'})).status,400);
const health=await call(selectionRoute+'/members/88/health',{sex:'m',weight:82,idempotency_key:'33333333-3333-4333-8333-333333333333'});
assert.equal(health.status,200);
assert.equal(health.body.saved,true);
assert.equal((await call(selectionRoute+'/lookup',{member_id:'88'})).body.member.sex,'m');
assert.equal((await call(selectionRoute+'/lookup',{member_id:'88'})).body.member.weight,82);
assert.equal(sql.prepare('SELECT count(*) n FROM pop_fit_weight_history').get().n,1);
// Height missing in EVO: the teacher fills it (cm or metres); it lands in the Pop Fit profile, like the student's own edit.
assert.equal((await call(selectionRoute+'/members/88/health',{height:'90'})).status,400);
const tall=await call(selectionRoute+'/members/88/health',{height:'1,68'});
assert.equal(tall.status,200);assert.equal(tall.body.height,168);
assert.equal((await call(selectionRoute+'/lookup',{member_id:'88'})).body.member.height,168);
// Altura salva pelo aluno no Pop Fit (em metros): o tablet recebe em centímetros e não pede de novo.
sql.exec("UPDATE pop_fit_profile SET height=1.74 WHERE member_id=(SELECT member_id FROM pop_fit_profile WHERE height=168)");
assert.equal((await call(selectionRoute+'/lookup',{member_id:'88'})).body.member.height,174);
sql.exec("UPDATE pop_fit_profile SET height=168 WHERE height=1.74");
assert.equal(sql.prepare('SELECT initial_weight w FROM pop_fit_profile WHERE member_id=1').get().w,75,'weight in the profile untouched');

assert.equal((await call(selectionRoute+'/select-member',{member_id:'88'})).body.selected,true);
assert.equal(sql.prepare('SELECT COUNT(*) n FROM pop_live_selected_members').get().n,1);
console.log('PASS: CPF hash lookup, CPF validation and monitoring selection without check-in.');
sql.prepare("INSERT INTO pop_live_devices(id,reference_number,device_type,active,unit_gym,unit_bike) VALUES(501,'TEST-501','heart_rate',1,1,0)").run();
const available=await call(selectionRoute+'/devices');
assert.equal(available.status,200);
assert.ok(available.body.devices.some(d=>d.id===501));
const assigned=await call(selectionRoute+'/assign-device',{member_id:'88',device_id:501});
assert.equal(assigned.status,200);
assert.equal(assigned.body.assigned,true);
assert.equal(assigned.body.attendance_created,false);
assert.equal(sql.prepare('SELECT COUNT(*) n FROM pop_live_session_devices WHERE session_id=?').get(selectionSession).n,1);
console.log('PASS: unit device listing and monitoring assignment without attendance.');
const manualParticipants=await call(selectionRoute+'/participants');
assert.equal(manualParticipants.status,200);
assert.ok(manualParticipants.body.participants.some(p=>p.member_id==='88'&&p.watch==='TEST-501'));
assert.equal(manualParticipants.body.participants.length,1);
assert.equal(manualParticipants.body.participants[0].name,'Test Student');
console.log('PASS: manually linked student appears in participants without EVO check-in.');


for(const [unit,target,sensor,type] of [['bike','965062',12,'cadence'],['gym','88',21,'heart_rate']]){
 const sid=unit==='bike'?35:36,api='/pop-live/sessions/'+sid,day='2026-11-05';
 sql.prepare("INSERT INTO pop_live_sessions(id,unit,source,source_class_id,starts_at) VALUES(?,?,'d1','777',?)").run(sid,unit,day+'T18:15:00');
 sql.prepare("INSERT INTO pop_live_devices(id,reference_number,device_type,active,unit_gym,unit_bike) VALUES(?,?,?,1,?,?)").run(sensor,String(sensor+100),type,Number(unit==='gym'),Number(unit==='bike'));
 if(unit==='bike')sql.prepare("UPDATE members SET evo_member_id=? WHERE id=1").run(target);
 const snapshot=sql.prepare("INSERT INTO checkin_reservation_snapshots VALUES (?,'777',?,?,?,1,0,'checked_in',?)");
 snapshot.run(unit,day,target,'Aluno teste',1);snapshot.run(unit,day,'999','Outro',2);
 const attendance=()=>sql.prepare("SELECT * FROM checkin_reservation_snapshots WHERE unit=? AND session_id='777' ORDER BY slot_number").all(unit);
 const before=attendance();
 const select=()=>call(api+'/select-member',{member_id:target});
 const assign=(device_id=sensor)=>call(api+'/assign-device',{member_id:target,device_id});
 const list=async()=>(await call(api+'/participants')).body.participants;
 await select();assert.equal((await assign()).status,200);
 assert.ok((await list()).some(p=>p.member_id===target&&p.watch));
 const other=(await list()).find(p=>p.member_id==='999');
 const removed=await call(api+'/remove-member',{member_id:target});
 assert.equal(removed.status,200);assert.equal(removed.body.device_released,true);
 assert.equal((await call(api+'/remove-member',{member_id:target})).body.removed,true);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM pop_live_session_exclusions WHERE session_id=? AND member_id=?").get(sid,target).n,1);
 assert.equal((await call(api+'/devices')).body.devices.find(d=>d.id===sensor).occupied,0);
 for(let i=0;i<2;i++)assert.deepEqual(await list(),[other]);
 await select();assert.equal((await assign(987654)).status,404);assert.deepEqual(await list(),[other]);
 assert.equal((await assign()).status,200);assert.ok((await list()).some(p=>p.member_id===target&&p.watch));
 assert.deepEqual(attendance(),before);
 console.log('PASS remove, release, refresh, failed and successful re-enrollment, other participant and original attendance:',unit);
 // During the class: removal works and frees the sensor; after the class it is refused.
 sql.prepare("UPDATE pop_live_sessions SET status='running' WHERE id=?").run(sid);
 const live=await call(api+'/remove-member',{member_id:target});
 assert.equal(live.status,200);assert.equal(live.body.removed,true);assert.equal(live.body.device_released,true);
 assert.deepEqual(await list(),[other]);
 assert.equal((await call(api+'/devices')).body.devices.find(d=>d.id===sensor).occupied,0);
 sql.prepare("UPDATE pop_live_sessions SET status='finished' WHERE id=?").run(sid);
 assert.equal((await call(api+'/remove-member',{member_id:'999'})).status,409);
 assert.deepEqual(await list(),[other]);
 sql.prepare("UPDATE pop_live_sessions SET status='planned' WHERE id=?").run(sid);
 console.log('PASS remove during a running class and refused after it ended:',unit);
}

// Teacher admission has no commercial contract dependency (no contracts table exists here).
sql.exec("INSERT INTO members(id,evo_member_id,gym_client_id,birth_date,first_name,last_name) VALUES(21,'121',NULL,'1980-01-01','Bike','Only'),(22,NULL,'122','1980-01-01','Gym','Only');");
for(const unit of ['gym','bike'])for(const status of ['planned','running']){
 const sid=Number(sql.prepare("INSERT INTO pop_live_sessions(source,unit,status,class_name,starts_at) VALUES('manual',?,?, 'Admission',datetime('now'))").run(unit,status).lastInsertRowid),r='/pop-live/sessions/'+sid;
 const localId=unit==='gym'?'122':'121',otherId=unit==='gym'?'121':'122';
 assert.equal((await call(r+'/lookup',{member_id:localId})).body.member.source_unit,unit);
 const cross=await call(r+'/lookup',{member_id:otherId});assert.equal(cross.status,200);assert.equal(cross.body.cross_unit,true);
 const mid=cross.body.member.member_id;
 assert.equal((await call(r+'/select-member',{member_id:mid})).status,200);
 assert.equal((await call(r+'/members/'+mid+'/health',{sex:'f',weight:70,idempotency_key:crypto.randomUUID()})).status,200);
 const did=unit==='gym'?501:502;
 sql.prepare("INSERT OR IGNORE INTO pop_live_devices(id,reference_number,device_type,active,unit_gym,unit_bike) VALUES(502,'502','cadence',1,0,1)").run();
 assert.equal((await call(r+'/assign-device',{member_id:mid,device_id:did})).body.assigned,true);
 const people=(await call(r+'/participants')).body.participants;assert.equal(people.find(p=>p.member_id===mid).sex,'f');
 assert.equal((await call(r+'/lookup',{member_id:'99999999999'})).body.manualDraftAllowed,true);
 sql.prepare("UPDATE pop_live_sessions SET status='finished' WHERE id=?").run(sid);
 assert.equal((await call(r+'/lookup',{member_id:otherId})).status,409);
 assert.equal((await call(r+'/assign-device',{member_id:mid,device_id:did})).status,409);
}
const lateId=Number(sql.prepare("INSERT INTO pop_live_sessions(source,unit,status,class_name,starts_at) VALUES('manual','gym','running','Late manual',datetime('now'))").run().lastInsertRowid);
const late='/pop-live/sessions/'+lateId;
const draft=await call(late+'/manual-drafts',{name:'Manual Student',cpf:'11144477735',birth_date:'1985-01-01',weight_kg:70,height_cm:170,idempotency_key:crypto.randomUUID()});assert.equal(draft.status,200);
assert.equal((await call(late+'/manual-drafts/'+draft.body.draft_id+'/assign',{device_id:501,sex:'f',weight_kg:72})).body.assigned,true);
assert.equal((await call(late+'/participants')).body.participants[0].weight,72);
assert.equal((await call(late+'/lookup',{cpf:'11144477735'})).body.temporary,true);
console.log('PASS: both units, local priority, cross-unit ID, no contracts, late health/device assignment, manual late admission and finished-class rejection');
{
// Bike Pop Free: aluno agendado que escolheu monitoramento individual sai do telão, dos sugeridos e não pode ser associado.
const {chooseIndividual,chooseGroup}=await import('../lib/pop-free-access.mjs');
try{sql.exec("ALTER TABLE checkin_reservation_snapshots ADD COLUMN updated_at TEXT")}catch{}
sql.exec("INSERT INTO evo_attendance_sessions VALUES('bike','777',date('now','-3 hours'),'23:59','Bike Pop','Professor','scheduled')");
sql.exec("INSERT INTO checkin_reservation_snapshots VALUES('bike','777',date('now','-3 hours'),'555','Renato Solo',1,0,'0',25,NULL),('bike','777',date('now','-3 hours'),'556','Outra Turma',1,0,'0',26,NULL)");
sql.exec("INSERT INTO members(id,evo_member_id,first_name,last_name,cpf_hash) VALUES(9555,'555','Renato','Solo','x9555'),(9556,'556','Outra','Turma','x9556')");
const bs=(await call('/pop-live/sessions',{unit:'bike',class_id:'777'})).body.session.id,br='/pop-live/sessions/'+bs;
const ids=async()=>(await call(br+'/participants')).body.participants.map(p=>p.member_id).sort();
const sug=async()=>(await call(br+'/suggested')).body.students.map(p=>String(p.member_id)).sort();
assert.deepEqual(await ids(),['555','556']);assert.deepEqual(await sug(),['555','556']);
assert.equal((await chooseIndividual(DB,{memberId:9556,evoId:'556',sessionId:'999'})).error,'SEM_RESERVA_NESTA_AULA');
assert.equal((await chooseIndividual(DB,{memberId:9555,evoId:'555',sessionId:'777'})).individual,true);
assert.deepEqual(await ids(),['556']);assert.deepEqual(await sug(),['556']);
const sel=await call(br+'/select-member',{member_id:'555'});assert.equal(sel.status,409);assert.equal(sel.body.error,'ALUNO_EM_MONITORAMENTO_INDIVIDUAL');
await chooseGroup(DB,{evoId:'555',sessionId:'777'});
assert.deepEqual(await ids(),['555','556']);assert.equal((await call(br+'/select-member',{member_id:'555'})).status,200);
console.log('PASS: individual fora do telão, dos sugeridos e da associação; voltar para grupo reabre');
}
