import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {absencesView,absenceAction,absenceTick,candidates,dueSlot,samePeriod} from '../lib/absences.mjs';

function d1(){
 const s=new DatabaseSync(':memory:');
 const stmt=(sql,args=[])=>({bind:(...a)=>stmt(sql,a),all:async()=>({results:s.prepare(sql).all(...args)}),first:async()=>s.prepare(sql).get(...args)??null,run:async()=>{const r=s.prepare(sql).run(...args);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
 return {raw:s,prepare:sql=>stmt(sql),batch:async list=>{const out=[];for(const x of list)out.push(await x.run());return out}};
}
const SCHEMA=`
CREATE TABLE evo_member_attendance_states(unit TEXT,evo_member_id TEXT,id_activity_session TEXT,attendance_date TEXT,start_time TEXT,activity_name TEXT,evo_status INTEGER,justified_absence INTEGER,raw_json TEXT,synced_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,evo_member_id,id_activity_session));
CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,personal_json TEXT DEFAULT '{}',contacts_json TEXT DEFAULT '[]',PRIMARY KEY(unit,evo_member_id));
CREATE TABLE club_new_student_interventions(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,evo_member_id TEXT,kind TEXT,note TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE club_journey_deliveries(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,automation_id INTEGER,person_id TEXT,student_id TEXT,phone TEXT,flow_id TEXT,event_key TEXT,execution_id INTEGER,status TEXT,detail TEXT,created_at TEXT,updated_at TEXT);
CREATE TABLE club_journey_consents(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,person_id TEXT,student_id TEXT,phone TEXT,evidence TEXT,consented_at TEXT,expires_at TEXT,revoked_at TEXT,actor TEXT,created_at TEXT);
`;
// Sunday 06/12/2026 12:00 in São Paulo.
const now=new Date('2026-12-06T15:00:00Z');
const admin={role:'admin',email:'adm@test'};
function seed(){
 const db=d1();db.raw.exec(SCHEMA);
 const person=(id,name,phone)=>db.raw.prepare("INSERT INTO evo_member_master(unit,evo_member_id,personal_json,contacts_json) VALUES('bike',?,?,?)").run(id,JSON.stringify({name}),JSON.stringify(phone?[{contactType:'Cellphone',description:phone}]:[]));
 const st=(id,k,day,status,act='Bike Pop',time='07:00')=>db.raw.prepare("INSERT INTO evo_member_attendance_states(unit,evo_member_id,id_activity_session,attendance_date,start_time,activity_name,evo_status,justified_absence,raw_json) VALUES('bike',?,?,?,?,?,?,?,?)").run(id,k,day,time,act,status,status===2?1:0,JSON.stringify({name:'Nome '+id}));
 person('1','Ana Falta','11999990001');st('1','s1','2026-12-05',1);st('1','s2','2026-12-02',0);
 person('2','Bruno Muito','11999990002');for(const [k,d] of [['a','2026-11-20'],['b','2026-11-27'],['c','2026-12-01'],['d','2026-12-05']])st('2',k,d,1);st('2','e','2026-12-03',0);
 person('3','Carla Justificou','11999990003');st('3','j','2026-12-05',2);
 person('4','Davi Sem Celular','');st('4','x','2026-12-05',1);
 person('5','Eva Antiga','11999990005');st('5','old','2026-11-25',1);
 person('6','Fábio Presente','11999990006');st('6','p','2026-12-05',0);
 return db;
}
const auto=(over={})=>({action:'save',name:'Faltou',flowId:'900',minAbsences:1,windowDays:30,spamDays:7,authorizeAll:true,enabled:true,schedules:[{days:['0','1','2','3','4','5','6'],time:'10:00'}],...over});

test('ranking: mais faltas primeiro, justificada à parte',async()=>{
 const db=seed(),v=await absencesView(db,'bike',{from:'2026-11-01',to:'2026-12-06'},now);
 assert.deepEqual(v.students.map(s=>s.id),['2','4','5','1']); // empate em faltas: maior taxa primeiro
 assert.equal(v.students[0].absences,4);assert.equal(v.students[0].present,1);
 assert.equal(v.totals.absences,7);assert.equal(v.totals.justified,1);assert.equal(v.totals.present,3);
 assert.equal(v.byActivity[0].key,'Bike Pop');
 const day=await absencesView(db,'bike',{from:'2026-12-05',to:'2026-12-05'},now);
 assert.deepEqual(day.students.map(s=>s.id).sort(),['1','2','4']);
});

test('lista da automação: faltas de ontem, regra de N faltas e bloqueios',async()=>{
 const db=seed();
 await absenceAction(db,'bike',auto(),admin,{},new Date('2026-12-05T09:00:00Z'));
 const a=await db.prepare('SELECT * FROM club_absence_automations').first();
 const list=await candidates(db,'bike',a,now);
 // Only yesterday's absences: Eva's is old; Carla's was justified.
 assert.deepEqual(list.map(c=>c.id),['2','1','4']);
 assert.equal(list.find(c=>c.id==='4').blocked,'SEM_CELULAR');
 assert.equal(list.find(c=>c.id==='2').count,4);
 await absenceAction(db,'bike',auto({id:a.id,name:'Faltas repetidas',minAbsences:3,windowDays:30}),admin,{},now);
 const rep=await db.prepare('SELECT * FROM club_absence_automations').first();
 assert.deepEqual((await candidates(db,'bike',rep,now)).map(c=>c.id),['2']);
});

test('no horário a lista vai para a fila; o motor envia 1 e recheca antes',async()=>{
 const db=seed(),sent=[];
 await absenceAction(db,'bike',auto(),admin,{},new Date('2026-12-05T09:00:00Z'));
 const adapters={send:async(b,before)=>{await before();sent.push(b.studentId);return {providerId:'m1'}},recordContact:async()=>({contactRecorded:true})};
 // 09:59: nothing yet.
 assert.equal(await absenceTick(db,adapters,new Date('2026-12-06T12:59:00Z')),false);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM club_absence_sends").first()).n,0);
 // 10:00 queues Ana and Bruno (Davi has no phone) and sends the one with more absences first.
 assert.equal(await absenceTick(db,adapters,new Date('2026-12-06T13:00:00Z')),true);
 assert.deepEqual(sent,['2']);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM club_absence_sends WHERE status='queued'").first()).n,1);
 // Same slot is not queued twice.
 await absenceTick(db,adapters,new Date('2026-12-06T13:00:30Z'),{canSend:false});
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM club_absence_sends").first()).n,2);
 // Ana's absence becomes justified before her turn: blocked, not sent.
 db.raw.prepare("UPDATE evo_member_attendance_states SET evo_status=2 WHERE evo_member_id='1'").run();
 await absenceTick(db,adapters,new Date('2026-12-06T13:01:00Z'));
 assert.deepEqual(sent,['2']);
 assert.equal((await db.prepare("SELECT detail FROM club_absence_sends WHERE student_id='1'").first()).detail,'FALTA_JUSTIFICADA_OU_CORRIGIDA');
 // Bruno already got this absence: off the list now.
 const a=await db.prepare('SELECT * FROM club_absence_automations').first();
 assert.equal((await candidates(db,'bike',a,new Date('2026-12-06T13:05:00Z'))).some(c=>c.id==='2'),false);
});

test('anti-spam: quem recebeu WhatsApp há poucos dias fica de fora',async()=>{
 const db=seed();
 db.raw.prepare("INSERT INTO club_journey_deliveries(unit,automation_id,person_id,student_id,phone,flow_id,event_key,execution_id,status,created_at,updated_at) VALUES('bike',1,'p','1','x','5','e',1,'accepted','2026-12-04T15:00:00Z','2026-12-04T15:00:00Z')").run();
 await absenceAction(db,'bike',auto(),admin,{},new Date('2026-12-05T09:00:00Z'));
 const a=await db.prepare('SELECT * FROM club_absence_automations').first();
 assert.equal((await candidates(db,'bike',a,now)).find(c=>c.id==='1').blocked,'RECEBEU_RECENTE');
 await db.prepare('UPDATE club_absence_automations SET spam_days=1').run();
 assert.equal((await candidates(db,'bike',{...a,spam_days:1},now)).find(c=>c.id==='1').blocked,null);
});

test('sem autorização geral, só quem tem autorização registrada',async()=>{
 const db=seed();
 await absenceAction(db,'bike',auto({authorizeAll:false}),admin,{},new Date('2026-12-05T09:00:00Z'));
 const a=await db.prepare('SELECT * FROM club_absence_automations').first();
 assert.equal((await candidates(db,'bike',a,now)).find(c=>c.id==='1').blocked,'SEM_AUTORIZACAO');
 db.raw.prepare("INSERT INTO club_journey_consents(unit,person_id,student_id,phone,evidence,consented_at,expires_at) VALUES('bike','p','1','5511999990001','ficha','2026-01-01T00:00:00Z','2027-12-31T00:00:00Z')").run();
 assert.equal((await candidates(db,'bike',a,now)).find(c=>c.id==='1').blocked,null);
});

test('enviar agora, pausar e horários',async()=>{
 const db=seed();
 await absenceAction(db,'bike',auto(),admin,{},new Date('2026-12-05T09:00:00Z'));
 const a=await db.prepare('SELECT * FROM club_absence_automations').first();
 const r=await absenceAction(db,'bike',{action:'send-now',id:a.id,ids:['1','4'],confirm:true},admin,{},now);
 assert.deepEqual([r.queued,r.skipped],[1,1]);
 await absenceAction(db,'bike',auto({id:a.id,enabled:false}),admin,{},now);
 assert.equal((await db.prepare("SELECT status FROM club_absence_sends").first()).status,'blocked');
 await assert.rejects(absenceAction(db,'bike',{action:'send-now',id:a.id,ids:['1'],confirm:true},admin,{},now),/AUTOMACAO_DEVE_ESTAR_ATIVA/);
 await assert.rejects(absenceAction(db,'bike',auto({schedules:[]}),admin,{},now),/DIAS_OU_HORARIO_INVALIDOS/);
 await assert.rejects(absenceAction(db,'bike',auto(),{role:'reception'},{},now),/SOMENTE_ADMINISTRADOR/);
 assert.equal(dueSlot({schedules_json:JSON.stringify([{days:['1','2'],time:'10:00'}])},new Date('2026-12-07T13:30:00Z')),'2026-12-07 10:00');
 assert.equal(dueSlot({schedules_json:JSON.stringify([{days:['1','2'],time:'10:00'}])},now),null);
});

test('a mesma falta nunca gera duas mensagens, mesmo com duas automações',async()=>{
 const db=seed(),sent=[];
 const t=new Date('2026-12-05T09:00:00Z');
 await absenceAction(db,'bike',auto({spamDays:0}),admin,{},t);
 await absenceAction(db,'bike',auto({name:'Repetidas',minAbsences:3,windowDays:30,spamDays:0}),admin,{},t);
 const adapters={send:async(b,before)=>{await before();sent.push(b.studentId);return {}},recordContact:async()=>({contactRecorded:true})};
 // 10:00: both lists have Bruno for the same absence; he is queued once.
 await absenceTick(db,adapters,new Date('2026-12-06T13:00:00Z'),{canSend:false});
 const rows=db.raw.prepare("SELECT automation_id,status FROM club_absence_sends WHERE student_id='2'").all();
 assert.equal(rows.length,1);
 for(let m=1;m<5;m++)await absenceTick(db,adapters,new Date(Date.parse('2026-12-06T13:00:00Z')+m*60000));
 assert.equal(sent.filter(x=>x==='2').length,1);
 // Nobody is listed again for an absence that already got a message.
 for(const a of db.raw.prepare('SELECT * FROM club_absence_automations').all())assert.equal((await candidates(db,'bike',a,new Date('2026-12-06T13:10:00Z'))).some(c=>c.id==='2'),false);
 // Enviar agora for the same absence does nothing.
 const a=db.raw.prepare('SELECT * FROM club_absence_automations WHERE min_absences=1').get();
 assert.equal((await absenceAction(db,'bike',{action:'send-now',id:a.id,ids:['2'],confirm:true},admin,{},new Date('2026-12-06T13:10:00Z'))).queued,0);
 // A new absence on the next day is a new message.
 db.raw.prepare("INSERT INTO evo_member_attendance_states(unit,evo_member_id,id_activity_session,attendance_date,start_time,activity_name,evo_status,justified_absence,raw_json) VALUES('bike','2','z','2026-12-07','07:00','Bike Pop',1,0,'{}')").run();
 // Listed the day after it happened.
 assert.equal((await candidates(db,'bike',a,new Date('2026-12-07T15:00:00Z'))).some(c=>c.id==='2'),false);
 assert.equal((await candidates(db,'bike',a,new Date('2026-12-08T15:00:00Z'))).some(c=>c.id==='2'),true);
});

test('lista automática é de ontem; outro dia só por consulta e enviar agora',async()=>{
 const db=seed(),t=new Date('2026-12-05T09:00:00Z');
 await absenceAction(db,'bike',auto({spamDays:0}),admin,{},t);
 const a=db.raw.prepare('SELECT * FROM club_absence_automations').get();
 // Eva missed on 25/11: not in yesterday's list, but found when that day is looked up.
 const p=await absenceAction(db,'bike',{action:'preview',id:a.id,day:'2026-11-25',minAbsences:1,windowDays:30,authorizeAll:true},admin,{},now);
 assert.equal(p.day,'2026-11-25');assert.deepEqual(p.list.map(c=>c.id),['5']);
 // Bruno on 01/12 counts 3 absences in the 30 days up to that day.
 const p2=await absenceAction(db,'bike',{action:'preview',day:'2026-12-01',minAbsences:1,windowDays:30,authorizeAll:true},admin,{},now);
 assert.deepEqual(p2.list.map(c=>[c.id,c.count]),[['2',3]]);
 await assert.rejects(absenceAction(db,'bike',{action:'preview',day:'2026-12-06',minAbsences:1,windowDays:30},admin,{},now),/DIA_INVALIDO/);
 await assert.rejects(absenceAction(db,'bike',{action:'preview',day:'2026-09-01',minAbsences:1,windowDays:30},admin,{},now),/DIA_INVALIDO/);
 // The scheduled run sends only yesterday's list.
 const sent=[],adapters={send:async b=>{sent.push(b.studentId);return {}},recordContact:async()=>({})};
 await absenceTick(db,adapters,new Date('2026-12-06T13:00:00Z'),{canSend:false});
 assert.deepEqual(db.raw.prepare("SELECT student_id FROM club_absence_sends ORDER BY student_id").all().map(r=>r.student_id),['1','2']);
 // Enviar agora for another day queues that day's absence, once.
 assert.equal((await absenceAction(db,'bike',{action:'send-now',id:a.id,day:'2026-11-25',ids:['5'],confirm:true},admin,{},now)).queued,1);
 assert.equal((await absenceAction(db,'bike',{action:'send-now',id:a.id,day:'2026-11-25',ids:['5'],confirm:true},admin,{},now)).queued,0);
 assert.equal(db.raw.prepare("SELECT absence_key k FROM club_absence_sends WHERE student_id='5'").get().k,'old');
});

test('prévia da lista antes de salvar (também para recepção)',async()=>{
 const db=seed();
 const r=await absenceAction(db,'bike',{action:'preview',minAbsences:1,windowDays:30,authorizeAll:true},{role:'reception'},{},now);
 assert.deepEqual(r.list.map(c=>c.id),['2','1','4']);
 assert.equal('phone' in r.list[0],false);
 const r3=await absenceAction(db,'bike',{action:'preview',minAbsences:3,windowDays:30,authorizeAll:true},admin,{},now);
 assert.deepEqual(r3.list.map(c=>c.id),['2']);
});

test('fez outra aula no mesmo período do dia, antes ou depois da falta: sai da lista',async()=>{
 const db=seed(),t=new Date('2026-12-05T09:00:00Z');
 // Ana: falta às 07:00, presente às 08:00 no mesmo dia.
 db.raw.prepare("INSERT INTO evo_member_attendance_states(unit,evo_member_id,id_activity_session,attendance_date,start_time,activity_name,evo_status,justified_absence,raw_json) VALUES('bike','1','s1b','2026-12-05','08:00','Bike Pop',0,0,'{}')").run();
 // Bruno: presente às 06:00, falta às 07:00 — também não recebe.
 db.raw.prepare("INSERT INTO evo_member_attendance_states(unit,evo_member_id,id_activity_session,attendance_date,start_time,activity_name,evo_status,justified_absence,raw_json) VALUES('bike','2','early','2026-12-05','06:00','Bike Pop',0,0,'{}')").run();
 // Davi: falta às 07:00, presente às 19:15 — outro período, é outra reserva: falta conta.
 db.raw.prepare("INSERT INTO evo_member_attendance_states(unit,evo_member_id,id_activity_session,attendance_date,start_time,activity_name,evo_status,justified_absence,raw_json) VALUES('bike','4','night','2026-12-05','19:15','Bike Pop',0,0,'{}')").run();
 await absenceAction(db,'bike',auto({spamDays:0}),admin,{},t);
 const a=db.raw.prepare('SELECT * FROM club_absence_automations').get();
 const list=await candidates(db,'bike',a,now),ana=list.find(c=>c.id==='1');
 assert.equal(list.find(c=>c.id==='4').cameLater,null);assert.notEqual(list.find(c=>c.id==='4').blocked,'VEIO_EM_OUTRA_AULA');
 assert.equal(ana.blocked,'VEIO_EM_OUTRA_AULA');assert.equal(ana.cameLater.time,'08:00');
 assert.equal(list.find(c=>c.id==='2').blocked,'VEIO_EM_OUTRA_AULA');assert.equal(list.find(c=>c.id==='2').cameLater.time,'06:00');
 const sent=[],adapters={send:async(b,before)=>{await before();sent.push(b.studentId);return {}},recordContact:async()=>({})};
 await absenceTick(db,adapters,new Date('2026-12-06T13:00:00Z'));
 assert.deepEqual(sent,[]);
 assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM club_absence_sends WHERE student_id IN ('1','2')").get().n,0);
 // Check-in arrives after the list was queued: checked again right before sending.
 const db2=seed();await absenceAction(db2,'bike',auto({spamDays:0}),admin,{},t);
 await absenceTick(db2,adapters,new Date('2026-12-06T13:00:00Z'),{canSend:false});
 db2.raw.prepare("INSERT INTO evo_member_attendance_states(unit,evo_member_id,id_activity_session,attendance_date,start_time,activity_name,evo_status,justified_absence,raw_json) VALUES('bike','2','late','2026-12-05','08:00','Bike Pop',0,0,'{}')").run();
 const sent2=[];await absenceTick(db2,{...adapters,send:async(b,before)=>{await before();sent2.push(b.studentId);return {}}},new Date('2026-12-06T13:01:00Z'));
 assert.equal(sent2.includes('2'),false);
 assert.equal(db2.raw.prepare("SELECT detail FROM club_absence_sends WHERE student_id='2'").get().detail,'VEIO_EM_OUTRA_AULA');
 // Períodos: manhã (antes das 12:00) e tarde/noite (a partir das 12:00).
 assert.equal(samePeriod('19:15','17:15'),true);assert.equal(samePeriod('19:15','18:15'),true);assert.equal(samePeriod('12:00','21:15'),true);
 assert.equal(samePeriod('19:15','08:30'),false);assert.equal(samePeriod('11:59','12:00'),false);assert.equal(samePeriod('06:00','07:00'),true);assert.equal(samePeriod('','07:00'),false);
});
