// Popy: suggestion, made-up facts blocked, questions, learning with approval, privacy, monthly limit and permissions.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {instagramAdmin,instagramWebhook,signBody,resetInstagramForTests,BIKE_ID} from '../lib/instagram.mjs';
import {redact,inventedFact,resetPopyForTests,MODEL} from '../lib/popy.mjs';
import {KNOWLEDGE_SEED} from '../lib/popy-knowledge.mjs';
const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...a).changes)}})});
const env={DB:{prepare:q=>stmt(q)},IG_BIKE_TOKEN:'T',IG_APP_SECRET:'app'};resetInstagramForTests();resetPopyForTests();
const now=Date.parse('2027-01-02T12:00:00Z'),ADM={role:'admin',name:'Ana'},REC={role:'reception',name:'Bia'};
let ai=[],next=null,seq=0;
const answer=(o={},x={})=>Response.json({id:'m',type:'message',role:'assistant',model:MODEL,stop_reason:'end_turn',usage:{input_tokens:1000,output_tokens:200,cache_read_input_tokens:0,cache_creation_input_tokens:0},content:[{type:'text',text:JSON.stringify({resposta:'Oi! 💜 A aula avulsa está por R$ 20,00. Qual horário prefere?',chamar_equipe:false,motivo:'',duvidas:[],...o})}],...x});
const net=async(u,o)=>{u=String(u);if(u.includes('anthropic')){ai.push({body:JSON.parse(o.body),headers:new Headers(o.headers)});return next?next():answer()}return Response.json(u.endsWith('/messages')?{message_id:'o'+(++seq)}:{})};
const say=async(mid,from,text,t=now)=>{const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{messaging:[{sender:{id:from},recipient:{id:BIKE_ID},timestamp:t,message:{mid,text}}]}]})),w=[];
 const r=await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil:p=>w.push(p)},t,net);await Promise.all(w);assert.equal(r.status,200)};
const get=(q,who=ADM,t=now)=>instagramAdmin(env,'GET',q,who,t,net),act=(i,who=ADM,t=now)=>instagramAdmin(env,'POST',i,who,t,net);
const view=async(t=now)=>(await get({view:'popy'},ADM,t)).body,suggest=(c,f,t=now)=>act({action:'suggest',contact:c,force:f},REC,t);

// Privacy and made-up facts.
assert.equal(redact('sou a@b.com, 11 98888-7777, CPF 123.456.789-00, @maria.s, R$ 189,90 às 7h15'),'sou [e-mail] [número], CPF [número], [perfil], R$ 189,90 às 7h15');
const K=KNOWLEDGE_SEED.map(k=>k.content).join('\n');
for(const good of ['Pop Pass por R$ 169,90/mês','aula de R$ 20 às 07:15','https://clubpopfit.com.br/whatsapp-pop!','clubpopfit.com.br/aula-experimental','tenho 1,50 m'])assert.equal(inventedFact(good,K,'',''),null,good);
assert.equal(inventedFact('fica R$ 99',K,'vi por R$ 99',''),'R$ 99','a price quoted by the customer is not a fact');
assert.equal(inventedFact('veja https://outro.com/x',K,'',''),'outro.com/x');assert.equal(inventedFact('aula às 13h',K,'',''),'13');assert.equal(inventedFact('sim, às 13h não temos',K,'tem às 13h?',''),null);

// Off by default, needs the key, admin only.
await say('a','55','Quanto custa? meu zap 11988887777');
assert.equal((await suggest('55')).body.error,'POPY_DESLIGADA');assert.equal((await get({view:'chat',contact:'55'},REC)).body.popy.on,false);
assert.equal((await act({action:'popy_on',on:true})).body.error,'POPY_SEM_CHAVE');env.ANTHROPIC_API_KEY='KEY-X';
for(const a of ['popy_on','popy_save','popy_test','popy_limit'])assert.equal((await act({action:a,on:true},REC)).status,403);assert.equal((await get({view:'popy'},REC)).status,403);
assert.equal((await act({action:'popy_on',on:true})).status,200);assert.equal(ai.length,0);

// Suggestion: one request per message, no personal data, never sent by itself.
let r=await suggest('55');assert.match(r.body.suggestion.reply,/R\$ 20,00/);
assert.equal((await suggest('55')).body.suggestion.status,'ready');assert.equal(ai.length,1,'not asked twice for the same message');
const sent=ai[0].body,text=JSON.stringify(sent);assert.equal(sent.model,MODEL);assert.ok(!text.includes('988887777')&&!text.includes('"55"'));assert.match(sent.system[0].text,/169,90/);assert.equal(seq,0);
assert.equal((await get({view:'chat',contact:'55'},REC)).body.popy.suggestion.status,'ready');assert.equal((await get({view:'chat',contact:'55'},REC)).body.contact.last_dir,'in');
assert.ok((await view()).spentUsd>=0.008);await suggest('55',true);assert.equal(ai.length,2,'the button asks again');
next=()=>answer({resposta:'Hoje sai por R$ 15,00!'});r=await suggest('55',true);assert.equal(r.body.suggestion.reply,null);assert.match(r.body.suggestion.note,/15/);

// What she does not know becomes one question, counted per person, with the team's reply as a draft.
next=()=>answer({resposta:'Vou confirmar com a equipe! 💜',duvidas:['O armário tem cadeado?']});
await suggest('55',true);await suggest('55',true);await say('b','66','precisa de cadeado?');await suggest('66');
let v=await view();assert.deepEqual(v.questions.map(q=>[q.question,q.asks]),[['O armário tem cadeado?',2]]);
await act({action:'send',contact:'66',text:'Oi! Traga o seu cadeado 😉'},REC);v=await view();assert.match(v.questions[0].draft,/cadeado/);assert.ok(!v.knowledge.some(k=>/cadeado/.test(k.content)),'nothing is learned without approval');
await act({action:'popy_save',question:v.questions[0].id,topic:'Cadeado',content:'O aluno traz o cadeado.'});
v=await view();assert.equal(v.questions.length,0);assert.ok(v.knowledge.some(k=>k.topic==='Cadeado'));
assert.equal((await act({action:'popy_ignore',question:1})).body.error,'PERGUNTA_RESOLVIDA');
next=null;await say('c','77','Quanto é a aula avulsa?');r=await suggest('77');assert.match(ai.at(-1).body.system[0].text,/traz o cadeado/);

// Edited suggestion: counted, and offered as something to teach.
await act({action:'send',contact:'77',text:'A avulsa é R$ 20 e vale 15 dias!',popy:true},REC);
await say('d','78','Quanto é a aula avulsa hoje?');r=await suggest('78');await act({action:'send',contact:'78',text:r.body.suggestion.reply,popy:true},REC);
v=await view();assert.deepEqual([v.same,v.edited,v.questions.map(q=>q.kind).join()],[1,1,'edit']);

// Expired prices leave the knowledge by themselves.
const feb=Date.parse('2027-02-01T12:00:00Z'),jan31=Date.parse('2027-02-01T02:30:00Z');
await say('e','88','Preço?',jan31);await suggest('88',false,jan31);assert.match(ai.at(-1).body.system[0].text,/169,90/,'still January 31 in São Paulo');
await say('f','88','Preço?',feb);await suggest('88',false,feb);assert.ok(!/169,90/.test(ai.at(-1).body.system[0].text));

// Errors: clear reason, no automatic repeat, no key leak; limit stops new requests.
await say('g','99','oi');for(const [status,code] of [[401,'POPY_CHAVE_RECUSADA'],[429,'POPY_OCUPADA'],[529,'POPY_OCUPADA'],[400,'POPY_ERRO']]){next=()=>Response.json({type:'error',error:{type:'x',message:'motivo'}},{status});r=await suggest('99',true);assert.deepEqual([r.status,r.body.error],[409,code]);assert.ok(!JSON.stringify(r).includes('KEY-X'))}
const n=ai.length;assert.equal((await suggest('99')).body.suggestion.status,'error');assert.equal(ai.length,n);
for(const stop of ['refusal','max_tokens','schema_enforcement_failed']){next=()=>answer({},{stop_reason:stop});assert.ok((await suggest('99',true)).body.error)}
next=()=>{throw new Error('down')};assert.equal((await suggest('99',true)).body.error,'POPY_SEM_RESPOSTA');next=null;
await act({action:'popy_limit',usd:0.01});const m=ai.length;assert.equal((await suggest('99',true)).body.error,'POPY_LIMITE');assert.equal(ai.length,m);assert.equal((await act({action:'popy_limit',usd:-1})).body.error,'LIMITE_INVALIDO');
await act({action:'popy_limit',usd:10});
// Test box works, deadline respected, old data leaves.
r=await act({action:'popy_test',text:'Quanto é?'});assert.match(r.body.reply,/20,00/);
assert.equal((await suggest('99',true,now+25*3600000)).body.error,'PRAZO_24H');
await get({},ADM,now+200*86400000);assert.equal(sql.prepare('SELECT COUNT(*) n FROM club_popy_suggestions').get().n,0);assert.ok((await view()).knowledge.length>=KNOWLEDGE_SEED.length);
console.log('popy ok');
