// Agenda sob Demanda: botões do WhatsApp (código da reserva, webhook do ChatPro, regras de "vou" / "não vou").
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createDemandClass,demandRoute,startsAtMs} from '../lib/demand-classes.mjs';
import {demandAdminRoute} from '../lib/demand-admin.mjs';
import {demandTick} from '../lib/demand-whatsapp.mjs';
import {handleDemandReply,parseReply,newReplyCode} from '../lib/demand-reply.mjs';

const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
  run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
const db={prepare:q=>stmt(q),batch:async l=>{for(const s of l)await s.run()}};
const json=(d,status=200)=>({status,body:d});
for(const f of ['20261211_demand_classes','20261212_demand_admin','20261213_demand_whatsapp','20261214_demand_whatsapp_reply'])sql.exec(readFileSync(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
sql.exec('CREATE TABLE members(id INTEGER PRIMARY KEY,evo_member_id TEXT,gym_client_id TEXT,first_name TEXT,last_name TEXT);CREATE TABLE evo_service_catalog(unit TEXT,evo_service_id TEXT,service_name TEXT,price REAL,is_active INTEGER)');
for(let i=1;i<=4;i++)sql.prepare('INSERT INTO members VALUES(?,?,?,?,?)').run(i,String(9000+i),null,['Ana','Bia','Caio','Duda'][i-1],'Teste');
const admin=(body,actor={name:'Adm',role:'admin'},deps={})=>demandAdminRoute({method:body?'POST':'GET',json:async()=>body},db,new URL('https://w/admin/demand'),actor,json,{now:NOW,...deps});
const student=(id,cid,bike)=>demandRoute({method:'POST',json:async()=>({class_id:cid,pay_method:'wellhub',bike,accept_rules:true})},db,new URL('https://w/demand/interest'),{id},json,{now:NOW});
let NOW=Date.parse('2026-12-11T12:00:00Z');// sex 09:00 SP

// Leitura do corpo do ChatPro: código e resposta em qualquer lugar.
const code0=newReplyCode();assert.match(code0,/^SD[0-9A-F]{24}$/);
assert.deepEqual(parseReply(JSON.stringify({codigo:code0,resposta:'vou'})),{code:code0,resposta:'vou'});
assert.deepEqual(parseReply(JSON.stringify({root:{codigo:code0.toLowerCase(),resposta:'Não vou'}})),{code:code0,resposta:'nao_vou'});
assert.deepEqual(parseReply('lixo'),{code:null,resposta:null});

// Configuração: só admin; precisa de fluxo e campo para ligar.
assert.equal((await admin({action:'buttons',enabled:true,flow:7},{name:'R',role:'reception'})).body.error,'SO_ADMIN_ALTERA_AUTOMACOES');
assert.equal((await admin({action:'buttons',enabled:true,flow:7})).body.error,'ESCOLHA_FLUXO_E_CAMPO');
let r=await admin({action:'buttons',enabled:true,flow:7,flowName:'Confirmar interesse',field:31,fieldName:'codigo-demanda'});
assert.deepEqual([r.body.buttons.enabled,r.body.buttons.flow,r.body.buttons.field],[true,7,31]);
r=await admin({action:'chatpro_options'},undefined,{chatproOptions:async()=>({flows:[{id:7,name:'Confirmar interesse'}],fields:[{id:31,name:'codigo-demanda'}]})});
assert.equal(r.body.flows[0].id,7);

// Lembrete do prazo com botões: cada reserva recebe um código, e o envio leva fluxo, campo e código.
const A=await createDemandClass(db,{unit:'bike',name:'Sunset',date:'2026-12-13',time:'23:00',goal:5,deadlineHours:12},NOW);
for(const [m,b] of [[1,3],[2,4],[3,5]])assert.equal((await student(m,A,b)).status,200);
const sent=[];const send=async m=>{sent.push(m);return 'sent'};
await demandTick(db,send,startsAtMs('2026-12-13','08:03'));
assert.equal(sent.length,3);assert.ok(sent.every(m=>m.buttons&&m.buttons.flow===7&&m.buttons.field===31&&/^SD/.test(m.buttons.code)));
const codeOf=m=>sql.prepare('SELECT reply_code FROM demand_interests WHERE class_id=? AND member_id=?').get(A,m).reply_code;
assert.equal(sent.find(m=>m.memberId===1).buttons.code,codeOf(1));

// "Vou": marca a confirmação (uma vez).
NOW=startsAtMs('2026-12-13','08:10');
let x=await handleDemandReply(db,JSON.stringify({codigo:codeOf(1),resposta:'vou'}),NOW);
assert.equal(x.resultado,'confirmado');assert.match(x.mensagem,/Bike: 🚲 03/);
assert.deepEqual(x.notify,{memberId:1,unit:'bike',name:'Ana'});// o sistema responde o aluno pelo WhatsApp
assert.equal((await handleDemandReply(db,JSON.stringify({codigo:codeOf(1),resposta:'vou'}),NOW)).resultado,'ja_respondido');
// "Não vou" antes do prazo: retira o interesse sem custo e libera a vaga.
x=await handleDemandReply(db,JSON.stringify({codigo:codeOf(2),resposta:'nao_vou'}),NOW);
assert.equal(x.resultado,'desistiu');assert.match(x.mensagem,/Nada foi cobrado e a bike foi liberada/);
assert.equal(sql.prepare('SELECT status FROM demand_interests WHERE class_id=? AND member_id=2').get(A).status,'withdrawn');
assert.equal(sql.prepare('SELECT interested FROM demand_classes WHERE id=?').get(A).interested,2);
assert.equal((await handleDemandReply(db,JSON.stringify({codigo:codeOf(2),resposta:'vou'}),NOW)).resultado,'reserva_inativa');
// Código errado ou ausente.
{const y=await handleDemandReply(db,JSON.stringify({codigo:newReplyCode(),resposta:'vou'}),NOW);assert.equal(y.resultado,'codigo_invalido');assert.equal(y.notify,null);}
assert.equal((await handleDemandReply(db,JSON.stringify({codigo:null,resposta:'vou'}),NOW)).resultado,'sem_codigo');
// Painel mostra a resposta e a última chamada recebida.
const people=(await demandAdminRoute({method:'GET'},db,new URL('https://w/admin/demand?class_id='+A),{name:'Adm',role:'admin'},json,{now:NOW})).body.people;
assert.equal(people.find(p=>p.name==='Ana Teste').waReply,'vou');
const g=await admin(null);assert.equal(g.body.whatsapp.lastReply.result,'sem_codigo');assert.equal(g.body.whatsapp.buttons.enabled,true);
assert.equal((await admin(null,{name:'R',role:'reception'})).body.whatsapp.lastReply,null);
// Painel de confirmações: quantos receberam, quantos vão, quantos desistiram.
{const c=(await admin(null)).body.classes.find(c=>c.id===A);assert.deepEqual(c.wa,{asked:3,yes:1,no:1});
 assert.equal(people.find(p=>p.name==='Bia Teste').status,'withdrawn');assert.equal(people.find(p=>p.name==='Bia Teste').waReply,'nao_vou');
 const caio=people.find(p=>p.name==='Caio Teste');assert.deepEqual([caio.waAsked,caio.waSent,caio.waReply],[true,'sent',null]);}
// Pedir confirmação agora: só para quem ainda não recebeu.
const asked=[];const ask=id=>{asked.push(id)};
assert.equal((await admin({action:'ask_confirm',class_id:A},undefined,{onAskConfirm:ask})).body.error,'TODOS_JA_RECEBERAM');
assert.equal((await student(4,A,6)).status,200);
r=await admin({action:'ask_confirm',class_id:A},undefined,{onAskConfirm:ask});
assert.deepEqual([r.status,r.body.sending,asked],[200,1,[A]]);
assert.equal((await admin({action:'ask_confirm',class_id:A},undefined,{})).body.error,'WHATSAPP_NAO_CONFIGURADO');
await admin({action:'automation',key:'lastcall',enabled:false,template:'Oi {nome}'});
assert.equal((await admin({action:'ask_confirm',class_id:A},undefined,{onAskConfirm:ask})).body.error,'LEMBRETE_DESLIGADO');
await admin({action:'automation',key:'lastcall',enabled:true,template:'Oi {nome}'});
// "Não vou" depois do prazo (aula confirmada): nada muda.
sql.prepare("UPDATE demand_classes SET status='confirmed' WHERE id=?").run(A);
x=await handleDemandReply(db,JSON.stringify({codigo:codeOf(3),resposta:'nao_vou'}),startsAtMs('2026-12-13','08:20'));
assert.equal(x.resultado,'prazo_encerrado');
assert.equal((await admin({action:'ask_confirm',class_id:A},undefined,{onAskConfirm:ask})).body.error,'SO_ANTES_DO_PRAZO');
assert.equal(sql.prepare('SELECT status FROM demand_interests WHERE class_id=? AND member_id=3').get(A).status,'active');

// Botões desligados: o lembrete sai só como texto.
await admin({action:'buttons',enabled:false,flow:7,field:31});
const B=await createDemandClass(db,{unit:'bike',name:'Night',date:'2026-12-14',time:'23:00',goal:5,deadlineHours:12},startsAtMs('2026-12-13','08:20'));
NOW=startsAtMs('2026-12-13','08:20');await student(4,B,9);
sent.length=0;await demandTick(db,send,startsAtMs('2026-12-14','08:03'));
assert.equal(sent.length,1);assert.equal(sent[0].buttons,undefined);
console.log('ok demand-reply');
