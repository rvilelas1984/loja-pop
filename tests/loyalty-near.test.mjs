// Missão Fidelidade · Próximos a ganhar: lista e incentivo pelo WhatsApp (fila do motor único).
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loyaltyNear,loyaltyNearSend,nearText} from '../lib/loyalty-near.mjs';

const sql=new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,evo_member_id TEXT,gym_client_id TEXT);
CREATE TABLE evo_member_attendance(unit TEXT,evo_member_id TEXT,attendance_key TEXT,attendance_date TEXT,start_time TEXT,PRIMARY KEY(unit,evo_member_id,attendance_key));
INSERT INTO members VALUES(1,'Ana','Silva','101',NULL),(2,'Bruno','Melo','102',NULL),(3,'Carla','Reis','103',NULL);`);
const stmt=q=>{let p=[];return {bind(...a){p=a;return this},async first(){return sql.prepare(q).get(...p)||null},async all(){return {results:sql.prepare(q).all(...p)}},async run(){return {meta:{changes:sql.prepare(q).run(...p).changes}}}}};
const DB={prepare:stmt};
const add=(id,n,two=false)=>{for(let i=1;i<=n;i++){const d='2026-12-'+String(i).padStart(2,'0');sql.prepare("INSERT INTO evo_member_attendance VALUES('bike',?,?,?,'07:00')").run(id,d+'a',d);if(two)sql.prepare("INSERT INTO evo_member_attendance VALUES('bike',?,?,?,'19:00')").run(id,d+'b',d)}};
add('101',7);add('102',5);add('103',8);add('999',6);add('104',2);
const mission={id:'fp',type:'loyalty',name:'FIEL AO POP',unit:'bike',status:'Ativo',start:'2026-12-01',goals:[{id:'g',value:8,rewards:[{type:'pop_credit',amount:1}]}]};

let d=await loyaltyNear(DB,{mission,today:'2026-12-24',maxMissing:3});
assert.deepEqual(d.rows.map(r=>[r.evoId,r.stamps,r.missing,!!r.memberId]),[['101',7,1,true],['999',6,2,false],['102',5,3,true]]);
assert.equal(d.rows[0].lastDay,'2026-12-07');assert.equal(d.end,'2026-12-31');assert.equal(d.prize,'1 Pop Crédito');
assert.equal((await loyaltyNear(DB,{mission,today:'2026-12-24',maxMissing:1})).rows.length,1);
// Regra de carimbos por dia vale aqui também.
const m2={...mission,stampsPerDay:2,stampsPerDayFrom:'2026-12'};sql.exec("DELETE FROM evo_member_attendance WHERE evo_member_id='102'");add('102',3,true);
assert.deepEqual((await loyaltyNear(DB,{mission:m2,today:'2026-12-24'})).rows.find(r=>r.evoId==='102').stamps,6);
sql.exec("DELETE FROM evo_member_attendance WHERE evo_member_id='102'");add('102',5);

assert.equal(nearText(undefined,{name:'Ana Silva',stamps:7,need:8,mission,month:'2026-12',end:'2026-12-31'}),'Oi, Ana! 💪 Faltam só 1 aula para você completar o Cartão Fidelidade de dezembro e ganhar 1 Pop Crédito! Você tem até 31/12. Bora? 🔥');

// Validações.
assert.equal((await loyaltyNearSend(DB,{mission,today:'2026-12-24',evoIds:['bike:101'],mode:'x',text:'a'})).error,'TIPO_DE_ENVIO_INVALIDO');
assert.equal((await loyaltyNearSend(DB,{mission,today:'2026-12-24',evoIds:['bike:101'],mode:'text_flow',text:'a'})).error,'ESCOLHA_O_FLUXO');
assert.equal((await loyaltyNearSend(DB,{mission,today:'2026-12-24',evoIds:['bike:101'],mode:'text',text:' '})).error,'ESCREVA_O_TEXTO');
assert.equal((await loyaltyNearSend(DB,{mission,today:'2026-12-24',evoIds:[],mode:'text',text:'a'})).error,'SELECIONE_ALUNOS');

// Texto + fluxo: entra na fila; quem saiu da faixa ou não tem cadastro não recebe.
let r=await loyaltyNearSend(DB,{mission,today:'2026-12-24',evoIds:['bike:101','bike:102','bike:103','bike:999'],mode:'text_flow',text:'Oi {nome}, faltam {faltam} ({carimbos}/{meta}) até {fim}',flow:55});
assert.deepEqual([r.queued,r.already,r.notNear,r.noClub],[2,0,1,1]);
const q=sql.prepare('SELECT member_id,rule_key,flow_id,payload FROM club_whatsapp_mission_dispatch ORDER BY id').all().map(x=>({...x,p:JSON.parse(x.payload)}));
assert.deepEqual(q.map(x=>[x.member_id,x.rule_key,x.flow_id]),[[1,'near:2026-12:2026-12-24',55],[2,'near:2026-12:2026-12-24',55]]);
assert.deepEqual([q[0].p.text,q[0].p.flow,q[0].p.flowAfter,q[0].p.unit,q[0].p.evoId],['Oi Ana, faltam 1 aula (7/8) até 31/12',null,55,'bike','101']);
// Mesmo dia: não repete. Outro dia: pode. Só fluxo: sem texto.
assert.deepEqual((await loyaltyNearSend(DB,{mission,today:'2026-12-24',evoIds:['bike:101'],mode:'text',text:'x'})).already,1);
r=await loyaltyNearSend(DB,{mission,today:'2026-12-26',evoIds:['bike:101'],mode:'flow',flow:77});assert.equal(r.queued,1);
const last=JSON.parse(sql.prepare('SELECT payload FROM club_whatsapp_mission_dispatch ORDER BY id DESC').get().payload);assert.deepEqual([last.text,last.flow,last.flowAfter],[null,77,null]);
d=await loyaltyNear(DB,{mission,today:'2026-12-26'});assert.equal(d.rows.find(x=>x.evoId==='101').nudges,2);

// Telas e servidor.
const w=readFileSync(new URL('../club-pop-worker.mjs',import.meta.url),'utf8'),adm=readFileSync(new URL('../admin-missoes.html',import.meta.url),'utf8'),api=readFileSync(new URL('../api/evo-config.js',import.meta.url),'utf8');
assert.ok(w.includes('view==="near-send"')&&w.includes('b.confirm!==true')&&w.includes('const fa=Number(payload.flowAfter)||0'));
assert.ok(adm.includes('data-mon="near"')&&adm.includes("['text_flow','Texto + fluxo']")&&adm.includes('Enviar para '));
assert.ok(api.includes('"near","near-send"'));
console.log('PASS loyalty-near');
