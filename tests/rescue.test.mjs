import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {rescueList,rescueAction,rescueTick,activeContract} from '../lib/rescue.mjs';

// Minimal D1 over node:sqlite.
function d1(){
 const s=new DatabaseSync(':memory:');
 const stmt=(sql,args=[])=>({bind:(...a)=>stmt(sql,a),all:async()=>({results:s.prepare(sql).all(...args)}),first:async()=>s.prepare(sql).get(...args)??null,run:async()=>{const r=s.prepare(sql).run(...args);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
 return {raw:s,prepare:sql=>stmt(sql),batch:async list=>{const out=[];for(const x of list)out.push(await x.run());return out}};
}
const SCHEMA=`
CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER DEFAULT 1,personal_json TEXT DEFAULT '{}',contacts_json TEXT DEFAULT '[]',integrations_json TEXT DEFAULT '{}',raw_json TEXT DEFAULT '{}',PRIMARY KEY(unit,evo_member_id));
CREATE TABLE evo_member_identity_aliases(unit TEXT,legacy_evo_member_id TEXT,principal_evo_member_id TEXT);
CREATE TABLE evo_daily_registrations(unit TEXT,category TEXT,evo_id TEXT,register_day TEXT,register_at TEXT,display_name TEXT,payload_json TEXT,first_seen_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,category,evo_id));
CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,start_time TEXT,synced_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE checkin_reservation_snapshots(unit TEXT,session_id TEXT,activity_date TEXT,start_time TEXT,evo_member_id TEXT,removed INTEGER DEFAULT 0,status TEXT,checked_in INTEGER DEFAULT 0);
CREATE TABLE evo_prospect_reservations(unit TEXT,session_id TEXT,prospect_id TEXT,activity_date TEXT,start_time TEXT,status TEXT);
CREATE TABLE evo_member_contracts(unit TEXT,evo_member_id TEXT,contract_key TEXT,category_id TEXT,membership_name TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT);
CREATE TABLE club_new_student_interventions(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,evo_member_id TEXT,kind TEXT,note TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE club_journey_deliveries(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,automation_id INTEGER,person_id TEXT,student_id TEXT,phone TEXT,flow_id TEXT,event_key TEXT,execution_id INTEGER,status TEXT,detail TEXT,created_at TEXT,updated_at TEXT);
CREATE TABLE club_journey_identities(unit TEXT,token TEXT,person_id TEXT,PRIMARY KEY(unit,token));
CREATE TABLE club_journey_consents(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,person_id TEXT,student_id TEXT,phone TEXT,evidence TEXT,consented_at TEXT,expires_at TEXT,revoked_at TEXT,actor TEXT,created_at TEXT);
CREATE TABLE club_whatsapp_birthday_dispatch(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT,send_date TEXT,member_id INTEGER,scheduled_time TEXT,flow_id TEXT,status TEXT,sent_at TEXT,error TEXT);
`;
const now=new Date('2026-12-06T15:00:00Z');
function seed(){
 const db=d1();db.raw.exec(SCHEMA);
 const person=(id,name,phone,extra={})=>{
  db.raw.prepare("INSERT INTO evo_daily_registrations(unit,category,evo_id,register_day,register_at,display_name,payload_json) VALUES('bike','client',?,?,?,?,?)").run(id,'2026-11-20','2026-11-20T10:00:00',name,JSON.stringify({cellphone:phone,...extra}));
  db.raw.prepare("INSERT INTO evo_member_master(unit,evo_member_id,personal_json,contacts_json,integrations_json) VALUES('bike',?,?,?,?)").run(id,JSON.stringify({name}),JSON.stringify(phone?[{contactType:'Cellphone',description:phone}]:[]),JSON.stringify(extra.gympassId?{gympassId:extra.gympassId}:{}));
 };
 const came=(id,dayStr)=>db.raw.prepare("INSERT INTO evo_member_attendance(unit,evo_member_id,attendance_key,attendance_date,start_time) VALUES('bike',?,?,?,'08:00')").run(id,id+dayStr,dayStr);
 person('1','Ana Livre','11999990001');came('1','2026-12-02');came('1','2026-12-04');
 person('2','Bruno Plano','11999990002');came('2','2026-12-03');db.raw.prepare("INSERT INTO evo_member_contracts VALUES('bike','2','c1','1','Mensal','1','2026-12-04',NULL,NULL)").run();
 person('3','Carla Antiga','11999990003');came('3','2026-11-25');// outside December
 person('4','Davi Recente','11999990004');came('4','2026-12-01');
 db.raw.prepare("INSERT INTO club_journey_deliveries(unit,automation_id,person_id,student_id,phone,flow_id,event_key,execution_id,status,created_at,updated_at) VALUES('bike',18,'p4','4','x','777','attendance:2026-12-01',1,'accepted','2026-12-04T15:00:00Z','2026-12-04T15:00:00Z')").run();
 person('5','Eva Sem Celular','');came('5','2026-12-02');
 person('6','Fábio Wellhub','11999990006',{gympassId:'gp1'});came('6','2026-12-02');
 person('7','Gil Nunca Veio','11999990007');
 person('8','Hana Vencido','11999990008');came('8','2026-12-05');db.raw.prepare("INSERT INTO evo_member_contracts VALUES('bike','8','c2','1','Trimestral','expired','2026-08-01','2026-11-01',NULL)").run();
 db.raw.prepare("INSERT INTO club_whatsapp_birthday_dispatch(unit,send_date,member_id,scheduled_time,flow_id,status,sent_at) VALUES('bike','2026-11-01',8,'09:00','555','sent','2026-11-01 12:00:00')").run();
 return db;
}

test('contrato ativo segue a regra do checkout',()=>{
 assert.ok(activeContract([{membership_status:'1',start_date:'2026-12-01'}],'2026-12-06'));
 assert.equal(activeContract([{membership_status:'expired',start_date:'2026-08-01',end_date:'2026-11-01'}],'2026-12-06'),null);
 assert.equal(activeContract([{membership_status:'1',start_date:'2026-12-10'}],'2026-12-06'),null,'ainda não começou');
 assert.equal(activeContract([{membership_status:'active',start_date:'2026-11-01',cancel_date:'2026-12-01'}],'2026-12-06'),null,'cancelado');
});

test('lista: fez aula no período, sem plano ativo, sem agregador; mostra último envio e bloqueia recente',async()=>{
 const db=seed();
 const r=await rescueList(db,'bike',{from:'2026-12-01',to:'2026-12-06',days:7},now);
 const by=Object.fromEntries(r.students.map(s=>[s.id,s]));
 assert.deepEqual(Object.keys(by).sort(),['1','4','5','8'],'sem plano ativo (2), fora do período (3), Wellhub (6) e nunca veio (7) ficam fora');
 assert.equal(r.aggregatorsOut,1);
 assert.equal(by['1'].blocked,null);assert.equal(by['1'].classes,2);assert.equal(by['1'].lastClass,'2026-12-04');
 assert.equal(by['4'].blocked,'RECEBEU_RECENTE');assert.equal(by['4'].lastSend.flowId,'777');assert.equal(by['4'].lastSend.source,'jornada');
 assert.equal(by['5'].blocked,'SEM_CELULAR');
 assert.equal(by['8'].blocked,null,'aniversário há mais de 7 dias não bloqueia');assert.equal(by['8'].lastSend.source,'aniversario');assert.equal(by['8'].pastPlan.name,'Trimestral');
 const loose=await rescueList(db,'bike',{from:'2026-12-01',to:'2026-12-06',days:0},now);
 assert.equal(loose.students.find(s=>s.id==='4').blocked,null,'sem a caixa, quem recebeu pode ser escolhido');
 const wide=await rescueList(db,'bike',{from:'2026-12-01',to:'2026-12-06',days:40},now);
 assert.equal(wide.students.find(s=>s.id==='8').blocked,'RECEBEU_RECENTE');
});

test('envio: só entra quem pode, sai 1 por vez, confere de novo e bloqueia quem comprou plano',async()=>{
 const db=seed(),sent=[],contacts=[];
 await assert.rejects(rescueAction(db,'bike',{action:'rescue-send',ids:['1'],flowId:'900'},'x',now),/CONFIRMACAO/);
 const q=await rescueAction(db,'bike',{action:'rescue-send',ids:['1','4','5','8','2'],flowId:'900',days:7,authorizeAll:true,confirm:true},'admin',now);
 assert.deepEqual([q.queued,q.skipped],[2,3]);
 const listed=await rescueList(db,'bike',{from:'2026-12-01',to:'2026-12-06',days:7},now);
 assert.equal(listed.queue.count,2);assert.equal(listed.students.find(s=>s.id==='1').blocked,'NA_FILA');
 // Hana buys a plan before her turn.
 db.raw.prepare("INSERT INTO evo_member_contracts VALUES('bike','8','c3','1','Mensal','1','2026-12-06',NULL,NULL)").run();
 const adapters={send:async(b,check)=>{await check();sent.push([b.studentId,b.flow,b.phone]);return {contactCreated:true}},recordContact:async(b,flow)=>{contacts.push([b.studentId,flow]);return {contactRecorded:true}}};
 assert.equal(await rescueTick(db,adapters,now),true);
 assert.deepEqual(sent,[['1',900,'5511999990001']]);assert.deepEqual(contacts,[['1',900]]);
 assert.equal(await rescueTick(db,adapters,new Date(+now+60000)),false,'a fila acabou: Hana foi barrada');
 const rows=db.raw.prepare('SELECT student_id,status,detail FROM club_rescue_sends ORDER BY id').all().map(r=>[r.student_id,r.status,r.status==='accepted'?'':r.detail]);
 assert.deepEqual(rows,[['1','accepted',''],['8','blocked','TEM_PLANO_ATIVO']]);
 // Ana now shows the rescue send as her last message and is blocked for 7 days.
 const after=await rescueList(db,'bike',{from:'2026-12-01',to:'2026-12-06',days:7},new Date(+now+120000));
 const ana=after.students.find(s=>s.id==='1');assert.equal(ana.blocked,'RECEBEU_RECENTE');assert.equal(ana.lastSend.source,'resgate');
 assert.equal(after.problems.find(p=>p.studentId==='8').reason,'TEM_PLANO_ATIVO');
});

test('sem autorização marcada: só recebe quem tem consentimento registrado',async()=>{
 const db=seed();
 await rescueAction(db,'bike',{action:'rescue-send',ids:['1'],flowId:'900',days:7,authorizeAll:false,confirm:true},'admin',now);
 const adapters={send:async()=>{throw Error('nao deveria enviar')},recordContact:async()=>({contactRecorded:true})};
 await rescueTick(db,adapters,now);
 assert.equal(db.raw.prepare('SELECT detail FROM club_rescue_sends').get().detail,'SEM_CONSENTIMENTO_COMPROVADO_OU_EXPIRADO');
});

test('falha do ChatPro antes de enviar pode ser repetida; sem confirmação vira conferência',async()=>{
 const db=seed();
 await rescueAction(db,'bike',{action:'rescue-send',ids:['1','8'],flowId:'900',days:7,authorizeAll:true,confirm:true},'admin',now);
 const boom=(before)=>({send:async()=>{const e=Error('INSTANCIA_DESCONECTADA');e.beforeSend=before;throw e},recordContact:async()=>({contactRecorded:true})});
 await rescueTick(db,boom(true),now);await rescueTick(db,boom(false),now);
 const [a,b]=db.raw.prepare('SELECT id,status FROM club_rescue_sends ORDER BY id').all();
 assert.equal(a.status,'failed_before_send');assert.equal(b.status,'uncertain');
 await rescueAction(db,'bike',{action:'rescue-retry',sendId:a.id,confirm:true},'admin',now);
 await assert.rejects(rescueAction(db,'bike',{action:'rescue-retry',sendId:b.id,confirm:true},'admin',now),/REENVIO_NAO_SEGURO/);
 await rescueAction(db,'bike',{action:'rescue-resolve',sendId:b.id,sent:true,confirm:true},'admin',now);
 assert.deepEqual(db.raw.prepare('SELECT status FROM club_rescue_sends ORDER BY id').all().map(r=>r.status),['queued','accepted']);
});
