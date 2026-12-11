// Agenda sob Demanda (PR 3): motor de WhatsApp. Eventos, checagem horária, liga/desliga e nada duplicado.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createDemandClass,demandRoute,startsAtMs} from '../lib/demand-classes.mjs';
import {demandAdminRoute} from '../lib/demand-admin.mjs';
import {demandTick,onDemandConfirmed,onDemandInterest,fillTemplate,lastcallAt,automationSettings} from '../lib/demand-whatsapp.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
  run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
const db={prepare:q=>stmt(q),batch:async l=>{for(const s of l)await s.run()}};
const json=(d,status=200)=>({status,body:d});
for(const f of ['20261211_demand_classes','20261212_demand_admin','20261213_demand_whatsapp'])sql.exec(readFileSync(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
sql.exec('CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id TEXT,gym_client_id TEXT,first_name TEXT,last_name TEXT);CREATE TABLE evo_service_catalog(unit TEXT,evo_service_id TEXT,service_name TEXT,price REAL,is_active INTEGER)');
for(let i=1;i<=8;i++)sql.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run(i,String(9000+i),null,['Ana','Bia','Caio','Duda','Enzo','Fabi','Gui','Hana'][i-1],'Teste');

let sent=[];const send=async m=>{sent.push(m);return m.memberId===4?'no_phone':'sent'};
const kinds=()=>sent.map(m=>m.label);
let NOW=Date.parse('2026-12-11T12:00:00Z');// sex 09:00 SP
const student=(id,cid,bike,deps={})=>demandRoute({method:'POST',json:async()=>({class_id:cid,pay_method:'wellhub',bike,accept_rules:true})},db,new URL('https://w/demand/interest'),{id},json,{now:NOW,...deps});
const admin=(body,actor={name:'Adm',role:'admin'},deps={})=>demandAdminRoute({method:body?'POST':'GET',json:async()=>body},db,new URL('https://w/admin/demand'),actor,json,{now:NOW,...deps});

// Texto: variáveis preenchidas, bike só no Bike Pop.
const c0={name:'Bike Pop Sunrise',class_date:'2026-12-13',start_time:'06:00',duration_min:45,teacher:'Camila',unit:'bike',deadline_at:startsAtMs('2026-12-12','18:00'),fee_cents:2500,goal:5,interested:3};
assert.equal(fillTemplate('{nome}|{aula}|{dia}|{hora}|{professor}|{bike}|{prazo}|{quando}|{taxa}|{faltam}',c0,{first_name:'Ana Maria',bike:7},NOW),
  'Ana|Bike Pop Sunrise|dom 13/12|06:00|Camila|07|18:00|amanhã|R$ 25,00|2');
// Uma informação por linha: sem professor some o " com {professor}" e a linha "Professor:"; sem bike (academia) some a linha da bike.
assert.equal(fillTemplate('Oi {nome}\n\n⏰ {hora} com {professor}\n\nProfessor: {professor}\n\nBike: {bike}\n\nFim',{...c0,teacher:''},{first_name:'Ana',bike:7},NOW),'Oi Ana\n\n⏰ 06:00\n\nBike: 07\n\nFim');
assert.equal(fillTemplate('Oi {nome}\n\nProfessor: {professor}\n\nBike: {bike}\n\nFim',{...c0,unit:'gym'},{first_name:'Ana'},NOW),'Oi Ana\n\nProfessor: Camila\n\nFim');
assert.equal(fillTemplate('⏰ {hora} com {professor}',c0,{first_name:'Ana'},NOW),'⏰ 06:00 com Camila');
// Lembrete do prazo: 8h do dia; 20h da véspera se o prazo for antes das 10h.
assert.equal(lastcallAt(startsAtMs('2026-12-12','18:00')),startsAtMs('2026-12-12','08:00'));
assert.equal(lastcallAt(startsAtMs('2026-12-13','06:00')),startsAtMs('2026-12-12','20:00'));

// Padrões: motor ligado; "quase lá" e "taxa" desligados.
let s=await automationSettings(db);assert.equal(s.engine,true);
assert.deepEqual(s.automations.filter(a=>a.enabled).map(a=>a.key),['confirm','miss','lastcall','remind','cancelled']);

// Aula A: meta 3, prazo sáb 18:00. Bater a meta pela rota do aluno dispara a confirmação para todos.
const A=await createDemandClass(db,{unit:'bike',name:'Sunrise',teacher:'Camila',date:'2026-12-13',time:'06:00',goal:3,deadlineHours:12},NOW);
const events=[];const deps={onConfirmed:id=>events.push(onDemandConfirmed(db,send,id,NOW)),onInterest:id=>events.push(onDemandInterest(db,send,id,NOW))};
await student(1,A,1,deps);await student(2,A,2,deps);
await Promise.all(events);assert.deepEqual(sent,[],'quase lá desligado por padrão');
await student(4,A,4,deps);await Promise.all(events);
assert.deepEqual(sent.map(m=>[m.memberId,m.label]),[[1,'Turma fechou: confirmar reservas'],[2,'Turma fechou: confirmar reservas'],[4,'Turma fechou: confirmar reservas']]);
assert.match(sent[0].text,/Oi, Ana! A aula sob demanda \*Sunrise\* vai acontecer!\n\nData: [\s\S]*Bike: 🚲 01/);
assert.equal(sent[0].unit,'bike');
assert.equal(sql.prepare("SELECT state FROM demand_notifications WHERE interest_id=(SELECT id FROM demand_interests WHERE member_id=4 AND class_id=?) AND kind='confirm'").get(A).state,'no_phone');
// Repetir o evento não reenvia.
sent=[];await onDemandConfirmed(db,send,A,NOW);assert.deepEqual(sent,[]);

// Aula B (meta 5, regra cancelar) e C (meta 5, regra "me avisar"), prazo sáb 18:00.
const B=await createDemandClass(db,{unit:'bike',name:'Night',date:'2026-12-13',time:'06:00',goal:5,deadlineHours:12},NOW);
const C=await createDemandClass(db,{unit:'gym',name:'HIIT',date:'2026-12-13',time:'06:00',goal:5,capacity:20,deadlineHours:12,onMiss:'manual'},NOW);
// Liga o "quase lá": 3 de 5 → avisa uma vez.
await admin({action:'automation',key:'almost',enabled:true,template:'🔥 {nome}, faltam {faltam}!'});
sent=[];for(const m of [5,6])await student(m,B,m,deps);await Promise.all(events);assert.deepEqual(sent,[]);
await student(7,B,7,deps);await Promise.all(events);
assert.deepEqual(sent.map(m=>[m.memberId,m.text]),[[5,'🔥 Enzo, faltam 2!'],[6,'🔥 Enzo, faltam 2!'.replace('Enzo','Fabi')],[7,'🔥 Gui, faltam 2!']]);
sent=[];await onDemandInterest(db,send,B,NOW);assert.deepEqual(sent,[],'quase lá só uma vez por aula');
for(const m of [5,6])await demandRoute({method:'POST',json:async()=>({class_id:C,pay_method:'totalpass',accept_rules:true})},db,new URL('https://w/demand/interest'),{id:m},json,{now:NOW});

// Recepção não altera automações; admin sim.
assert.equal((await admin({action:'automation',key:'remind',enabled:false,template:'x'},{name:'R',role:'reception'})).body.error,'SO_ADMIN_ALTERA_AUTOMACOES');
assert.equal((await admin({action:'automation',key:'remind',enabled:true,template:'  '})).body.error,'MENSAGEM_VAZIA');
let g=await admin(null);assert.equal(g.body.whatsapp.canEdit,true);assert.equal(g.body.whatsapp.automations.find(a=>a.key==='almost').enabled,true);

// Checagem horária antes da hora do lembrete: nada.
sent=[];NOW=startsAtMs('2026-12-12','07:23');let t=await demandTick(db,send,NOW);
assert.deepEqual(t,{confirmed:0,cancelled:0,lastcall:0,remind:0});assert.deepEqual(sent,[]);
// 08:23 do dia do prazo: lembrete para B e C (A já confirmada).
t=await demandTick(db,send,startsAtMs('2026-12-12','08:23'));NOW=startsAtMs('2026-12-12','08:23');
assert.equal(t.lastcall,5);assert.ok(sent.every(m=>/A turma fecha hoje às 18:00/.test(m.text)));
assert.deepEqual(sent.map(m=>m.memberId).sort(),[5,5,6,6,7]);
sent=[];await demandTick(db,send,startsAtMs('2026-12-12','09:23'));assert.deepEqual(sent,[],'lembrete do prazo uma vez');

// Depois do prazo: B (sem meta, regra cancelar) é cancelada e avisada; C fica para o admin decidir.
sent=[];t=await demandTick(db,send,startsAtMs('2026-12-12','18:23'));
assert.equal(t.cancelled,1);assert.deepEqual(sent.map(m=>m.memberId),[5,6,7]);assert.match(sent[0].text,/não atingiu o mínimo/);
assert.equal(sql.prepare('SELECT status FROM demand_classes WHERE id=?').get(B).status,'cancelled');
assert.equal(sql.prepare('SELECT status FROM demand_classes WHERE id=?').get(C).status,'open');
assert.equal(sql.prepare("SELECT COUNT(*) n FROM demand_interests WHERE class_id=? AND status='active'").get(B).n,0);
sent=[];await demandTick(db,send,startsAtMs('2026-12-12','19:23'));assert.deepEqual(sent,[]);

// 3 h antes da aula confirmada: lembrete uma vez.
sent=[];await demandTick(db,send,startsAtMs('2026-12-13','02:23'));assert.deepEqual(sent,[]);
t=await demandTick(db,send,startsAtMs('2026-12-13','03:23'));assert.equal(t.remind,2);
assert.deepEqual(sent.map(m=>m.memberId),[1,2,4]);assert.match(sent[0].text,/sua aula \*Sunrise\* é hoje!\n\nHora: ⏰ 06:00\n\nProfessor: Camila/);
sent=[];await demandTick(db,send,startsAtMs('2026-12-13','04:23'));assert.deepEqual(sent,[]);

// Motor desligado: nem cancela nem envia.
const D=await createDemandClass(db,{unit:'bike',name:'Off',date:'2026-12-20',time:'10:00',goal:3,deadlineHours:12},startsAtMs('2026-12-13','04:23'));
await admin({action:'automation',key:'engine',enabled:false});
t=await demandTick(db,send,startsAtMs('2026-12-20','00:23'));assert.equal(t.skipped,'motor_desligado');
assert.equal(sql.prepare('SELECT status FROM demand_classes WHERE id=?').get(D).status,'open');
await admin({action:'automation',key:'engine',enabled:true});

// Cancelamento pelo admin avisa quem estava na lista.
NOW=startsAtMs('2026-12-12','19:00');const E=await createDemandClass(db,{unit:'bike',name:'Extra',date:'2026-12-20',time:'10:00',goal:3,deadlineHours:12},NOW);
await student(8,E,8);sent=[];const after=[];
await admin({action:'cancel',class_id:E},{name:'Adm',role:'admin'},{onCancelled:id=>after.push((async()=>{const {onDemandCancelled}=await import('../lib/demand-whatsapp.mjs');return onDemandCancelled(db,send,id,NOW)})())});
await Promise.all(after);assert.deepEqual(sent.map(m=>[m.memberId,m.label]),[[8,'Aula cancelada pela equipe']]);
// Aula relâmpago: prazo exato 1h depois de criada. Sem lembrete de prazo; checagem a cada 10 min cancela logo após o prazo.
NOW=startsAtMs('2026-12-21','14:30');const Q=await createDemandClass(db,{unit:'bike',name:'Relâmpago',date:'2026-12-21',time:'16:30',goal:5,deadlineAt:startsAtMs('2026-12-21','15:30')},NOW);
await student(8,Q,9);sent=[];t=await demandTick(db,send,startsAtMs('2026-12-21','15:03'));assert.equal(t.lastcall,0);assert.deepEqual(sent,[]);
t=await demandTick(db,send,startsAtMs('2026-12-21','15:33'));assert.equal(t.cancelled,1);assert.deepEqual(sent.map(m=>m.memberId),[8]);
// Texto + fluxo: a mensagem leva o fluxo escolhido; voltar para "Texto" tira o fluxo. Só admin escolhe.
assert.equal((await admin({action:'automation_flow',key:'cancelled',flow:55,flowName:'Promo'},{name:'R',role:'reception'})).body.error,'SO_ADMIN_ALTERA_AUTOMACOES');
let fw=await admin({action:'automation_flow',key:'cancelled',flow:55,flowName:'Promo'},{name:'Adm',role:'admin'});
assert.deepEqual((({flow,flowName})=>({flow,flowName}))(fw.body.whatsapp.automations.find(a=>a.key==='cancelled')),{flow:55,flowName:'Promo'});
NOW=startsAtMs('2026-12-21','16:00');const F=await createDemandClass(db,{unit:'bike',name:'Flow',date:'2026-12-23',time:'10:00',goal:3,deadlineHours:12},NOW);
await student(8,F,10);sent=[];{const after2=[];
await admin({action:'cancel',class_id:F},{name:'Adm',role:'admin'},{onCancelled:id=>after2.push((async()=>{const {onDemandCancelled}=await import('../lib/demand-whatsapp.mjs');return onDemandCancelled(db,send,id,NOW)})())});
await Promise.all(after2);}assert.equal(sent[0].flow,55);
fw=await admin({action:'automation_flow',key:'cancelled',flow:null},{name:'Adm',role:'admin'});
assert.equal(fw.body.whatsapp.automations.find(a=>a.key==='cancelled').flow,null);
console.log('ok demand-whatsapp');
