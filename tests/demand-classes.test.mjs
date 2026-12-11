// Agenda sob Demanda (PR 1): tabelas, rotas do aluno e confirmação automática.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createDemandClass,demandRoute,ensureDemandTables,resetDemandForTests,startsAtMs} from '../lib/demand-classes.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
  run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
const db={prepare:q=>stmt(q),batch:async list=>{for(const s of list)await s.run()}};
const json=(d,status=200)=>({status,body:d});

// A migration e o ensure criam o mesmo esquema.
sql.exec(readFileSync(new URL('../migrations/20261211_demand_classes.sql',import.meta.url),'utf8'));
resetDemandForTests();await ensureDemandTables(db);
const idx=sql.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name LIKE 'demand_%' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
assert.deepEqual(idx,['idx_demand_classes_deadline','idx_demand_classes_unit_date','idx_demand_interest_member','uq_demand_interest_bike','uq_demand_interest_member']);

const NOW=Date.parse('2026-12-11T12:00:00Z');// 09:00 em SP
const call=(member,method,path,body,now=NOW)=>demandRoute({method,json:async()=>body},db,new URL('https://w'+path),member,json,{now});
const ana={id:1},bia={id:2},caio={id:3},duda={id:4};

// Criação: validações e prazo.
await assert.rejects(createDemandClass(db,{unit:'bike',name:'X',date:'2026-12-12',time:'06:00',goal:40},NOW),/META_INVALIDA/);
await assert.rejects(createDemandClass(db,{unit:'bike',name:'X',date:'2026-12-11',time:'10:00',goal:3,deadlineHours:12},NOW),/PRAZO_JA_PASSOU/);
// Prazo exato (dia e hora escolhidos): até o início da aula e no futuro.
await assert.rejects(createDemandClass(db,{unit:'bike',name:'X',date:'2026-12-12',time:'10:00',goal:3,deadlineAt:startsAtMs('2026-12-12','10:30')},NOW),/PRAZO_DEPOIS_DA_AULA/);
await assert.rejects(createDemandClass(db,{unit:'bike',name:'X',date:'2026-12-12',time:'10:00',goal:3,deadlineAt:NOW-1},NOW),/PRAZO_JA_PASSOU/);
{const id=await createDemandClass(db,{unit:'bike',name:'Relâmpago',date:'2026-12-12',time:'10:00',goal:3,deadlineAt:startsAtMs('2026-12-12','09:30')},NOW);
 const r=sql.prepare('SELECT deadline_at,deadline_hours FROM demand_classes WHERE id=?').get(id);assert.equal(r.deadline_at,startsAtMs('2026-12-12','09:30'));assert.equal(r.deadline_hours,1);
 sql.prepare('DELETE FROM demand_classes WHERE id=?').run(id);}
const bikeId=await createDemandClass(db,{unit:'bike',name:'Bike Pop Sunrise',teacher:'Camila',date:'2026-12-13',time:'06:00',goal:3,deadlineHours:12},NOW);
const gymId=await createDemandClass(db,{unit:'gym',name:'HIIT Tardão',date:'2026-12-14',time:'20:30',goal:2,capacity:2},NOW);
const c0=sql.prepare('SELECT * FROM demand_classes WHERE id=?').get(bikeId);
assert.equal(c0.deadline_at,startsAtMs('2026-12-13','06:00')-12*36e5);assert.equal(c0.capacity,34);assert.equal(c0.fee_cents,2500);

// Sem login.
assert.equal((await call(null,'GET','/demand/classes?unit=bike')).status,401);

// Lista.
let r=await call(ana,'GET','/demand/classes?unit=bike');
assert.equal(r.status,200);assert.equal(r.body.classes.length,1);
assert.deepEqual(r.body.classes[0],{id:bikeId,unit:'bike',name:'Bike Pop Sunrise',teacher:'Camila',date:'2026-12-13',time:'06:00',end:'06:45',goal:3,capacity:34,interested:0,deadlineAt:c0.deadline_at,feeCents:2500,status:'open',open:true,full:false,mine:null});

// Interesse: validações.
const join=(m,body)=>call(m,'POST','/demand/interest',{class_id:bikeId,pay_method:'wellhub',bike:7,accept_rules:true,...body});
assert.equal((await join(ana,{accept_rules:false})).body.error,'ACEITE_AS_REGRAS');
assert.equal((await join(ana,{pay_method:'pix'})).body.error,'ESCOLHA_A_FORMA_DE_RESERVA');
assert.equal((await join(ana,{bike:null})).body.error,'ESCOLHA_A_BIKE');
assert.equal((await join(ana,{bike:35})).body.error,'ESCOLHA_A_BIKE');

// Entra, não entra duas vezes, bike ocupada não conta vaga.
r=await join(ana,{});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.confirmed,false);assert.equal(r.body.class.interested,1);assert.deepEqual(r.body.class.mine,{payMethod:'wellhub',bike:7,acceptedAt:NOW,canWithdraw:true});
assert.equal((await join(ana,{bike:8})).body.error,'VOCE_JA_ESTA_NESTA_AULA');
r=await join(bia,{bike:7});assert.equal(r.status,409);assert.equal(r.body.error,'BIKE_OCUPADA');
assert.equal(sql.prepare('SELECT interested FROM demand_classes WHERE id=?').get(bikeId).interested,1,'vaga devolvida quando a bike já estava ocupada');

// Mapa: a bike da Ana aparece ocupada para a Bia e como "minha" para a Ana.
assert.deepEqual((await call(bia,'GET','/demand/room?class_id='+bikeId)).body.taken,[7]);
r=await call(ana,'GET','/demand/room?class_id='+bikeId);assert.deepEqual(r.body.taken,[]);assert.equal(r.body.myBike,7);

// Retirar e voltar libera a bike.
r=await call(ana,'POST','/demand/withdraw',{class_id:bikeId});assert.equal(r.status,200);assert.equal(r.body.class.interested,0);
assert.equal((await call(ana,'POST','/demand/withdraw',{class_id:bikeId})).body.error,'VOCE_NAO_ESTA_NESTA_AULA');
r=await join(bia,{bike:7,pay_method:'totalpass'});assert.equal(r.status,200);
r=await join(ana,{bike:9,pay_method:'credits'});assert.equal(r.status,200);

// Terceiro interessado bate a meta: aula confirmada na hora, callback chamado.
let confirmedId=null;
r=await demandRoute({method:'POST',json:async()=>({class_id:bikeId,pay_method:'wellhub',bike:12,accept_rules:true})},db,new URL('https://w/demand/interest'),caio,json,{now:NOW,onConfirmed:id=>{confirmedId=id}});
assert.equal(r.body.confirmed,true);assert.equal(r.body.class.status,'confirmed');assert.equal(confirmedId,bikeId);
assert.equal(sql.prepare('SELECT confirmed_at FROM demand_classes WHERE id=?').get(bikeId).confirmed_at,NOW);

// Depois de confirmada: ninguém desiste e ninguém novo entra.
assert.equal((await call(ana,'POST','/demand/withdraw',{class_id:bikeId})).body.error,'AULA_CONFIRMADA_NAO_PODE_DESISTIR');
assert.equal((await join(duda,{bike:20})).body.error,'TURMA_JA_FECHOU');
r=await call(ana,'GET','/demand/classes?unit=bike');assert.equal(r.body.classes[0].mine.canWithdraw,false);assert.equal(r.body.classes[0].status,'confirmed');

// Gym: sem bike; lotação respeitada.
const gjoin=(m,body)=>call(m,'POST','/demand/interest',{class_id:gymId,pay_method:'totalpass',accept_rules:true,...body});
assert.equal((await gjoin(ana,{bike:3})).body.error,'AULA_SEM_BIKE');
assert.equal((await gjoin(ana,{})).status,200);

// Prazo: depois do deadline não entra nem sai, e some da lista para quem não está nela.
const gymDeadline=sql.prepare('SELECT deadline_at FROM demand_classes WHERE id=?').get(gymId).deadline_at;
const after=gymDeadline+1;
assert.equal((await call(bia,'POST','/demand/interest',{class_id:gymId,pay_method:'wellhub',accept_rules:true},after)).body.error,'PRAZO_ENCERRADO');
assert.equal((await call(ana,'POST','/demand/withdraw',{class_id:gymId},after)).body.error,'PRAZO_ENCERRADO');
assert.equal((await call(bia,'GET','/demand/classes?unit=gym',null,after)).body.classes.length,0);
const mineAfter=(await call(ana,'GET','/demand/classes?unit=gym',null,after)).body.classes;
assert.equal(mineAfter.length,1);assert.equal(mineAfter[0].open,false);

// Lotação (2 vagas, meta 2): o segundo confirma; o terceiro recebe TURMA_JA_FECHOU.
assert.equal((await gjoin(bia,{})).body.confirmed,true);
assert.equal((await gjoin(caio,{})).body.error,'TURMA_JA_FECHOU');

// Aula que já terminou some da lista.
assert.equal((await call(ana,'GET','/demand/classes?unit=bike',null,startsAtMs('2026-12-13','07:00'))).body.classes.length,0);
console.log('ok demand-classes');
