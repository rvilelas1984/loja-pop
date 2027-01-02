// Popy takes over: general switch with an end time, one conversation, flows first, handing to the team, no double answers.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {instagramAdmin,instagramWebhook,instagramFollowTick,instagramHookTick,signBody,resetInstagramForTests,BIKE_ID} from '../lib/instagram.mjs';
import {resetPopyForTests,MODEL} from '../lib/popy.mjs';
import {INTRO,MAX_A_DAY,onlyHello} from '../lib/popy-takeover.mjs';
const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...a).changes)}})});
const env={DB:{prepare:q=>stmt(q)},IG_BIKE_TOKEN:'T',IG_APP_SECRET:'app',ANTHROPIC_API_KEY:'K',POPY_WAIT_MS:0};resetInstagramForTests();resetPopyForTests();
const now=Date.parse('2027-01-04T22:00:00Z'),M=60000,H=3600000,ADM={role:'admin',name:'Ana'},REC={role:'reception',name:'Bia'};
let ai=[],out=[],next=null,meta=null,seq=0,mid=0;
const answer=(o={})=>Response.json({id:'m',type:'message',role:'assistant',model:MODEL,stop_reason:'end_turn',usage:{input_tokens:1000,output_tokens:200},content:[{type:'text',text:JSON.stringify({resposta:'A aula dura 45 minutos. Quer experimentar?',chamar_equipe:false,motivo:'',duvidas:[],...o})}]});
const net=async(u,o)=>{u=String(u);if(u.includes('anthropic')){ai.push(JSON.parse(o.body).messages[0].content);return next?next():answer()}if(u.endsWith('/messages')){if(meta)return meta();const b=JSON.parse(o.body);out.push([b.recipient.id,b.message.text]);return Response.json({message_id:'o'+(++seq)})}return Response.json({})};
const event=async(x,t)=>{const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{messaging:[x]}]})),w=[];const r=await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil:p=>w.push(p)},t,net);assert.equal(r.status,200);return Promise.all(w)};
const say=(from,text,t=now,x={})=>event({sender:{id:from},recipient:{id:BIKE_ID},timestamp:t,message:{mid:'i'+(++mid),text,...x}},t);
const echo=(to,text,t)=>event({sender:{id:BIKE_ID},recipient:{id:to},timestamp:t,message:{mid:'e'+(++mid),text,is_echo:true}},t);
const act=(i,who=ADM,t=now)=>instagramAdmin(env,'POST',i,who,t,net),get=(q,who=ADM,t=now)=>instagramAdmin(env,'GET',q,who,t,net);
const row=id=>({...sql.prepare('SELECT popy,popy_at,popy_note,waiting,robot,follow_at FROM club_instagram_contacts WHERE contact_id=?').get(id)}),clear=()=>{ai=[];out=[]};
assert.ok(onlyHello('Oi, boa noite!! Tudo bem?'));assert.ok(!onlyHello('Oi, tem ducha?'));

// Off: nobody is answered. Only the admin takes all; the reception may put her in one conversation.
await say('1','Quanto dura a aula?');assert.equal(ai.length+out.length,0);
assert.equal((await act({action:'popy_take',on:true},REC)).status,403);assert.equal((await act({action:'brain',contact:'1',on:true},REC)).body.error,'POPY_DESLIGADA');
assert.equal((await act({action:'popy_take',on:true,until:now-1})).body.error,'HORARIO_INVALIDO');
await act({action:'popy_on',on:true});await say('1','Quanto dura?',now+1);assert.equal(out.length,0,'suggesting is not taking over');

// One conversation: answers the waiting message now, introduces herself once, and nobody else is touched.
let r=await act({action:'brain',contact:'1',on:true},REC,now+M);assert.equal(r.body.sent,1);assert.deepEqual(out,[['1',INTRO+'\n\nA aula dura 45 minutos. Quer experimentar?']]);
assert.match(ai[0],/vai direto para o cliente/);assert.equal(row('1').waiting,0);assert.equal((await get({view:'chat',contact:'1'},REC,now+M)).body.brain,true);
assert.equal((await get({view:'chat',contact:'1'},REC,now+M)).body.messages.at(-1).actor,'🧠 Popy');
await say('2','Tem ducha?',now+M);assert.equal(out.length,1);
await say('1','E serve para iniciante?',now+2*M);assert.equal(out.length,2);assert.ok(!out[1][1].includes(INTRO));
// A person of the team answers, in the Club or in the Instagram app: she leaves.
await act({action:'send',contact:'1',text:'Oi, sou a Bia!'},REC,now+3*M);await say('1','Legal, e agora?',now+4*M);assert.equal(out.length,3);assert.equal(row('1').popy,0);
await act({action:'brain',contact:'1',on:true},REC,now+5*M);assert.equal(out.length,4);await echo('1','respondi pelo celular',now+6*M);await say('1','Certo, obrigada! E amanhã?',now+7*M);assert.equal(out.length,4);

// General switch: takes who was waiting (by the cron), also where the team wrote before, and new messages right away.
clear();r=await act({action:'popy_take',on:true,until:now+10*H,pending:true},ADM,now+10*M);assert.equal(r.body.pending,2);assert.equal(out.length,0);
await instagramFollowTick(env,now+11*M,net);assert.deepEqual(out.map(x=>x[0]).sort(),['1','2']);await instagramFollowTick(env,now+12*M,net);assert.equal(out.length,2,'once');
let l=(await get({view:'list'},REC,now+12*M)).body;assert.ok(l.take.on&&l.contacts.every(c=>c.brain));
await act({action:'send',contact:'2',text:'Oi, aqui é a Bia'},REC,now+13*M);clear();await say('2','ok, e o preço do tênis?',now+14*M);assert.equal(out.length,0,'the team took this one');
await act({action:'popy_take',on:true,until:now+11*H},ADM,now+15*M);await say('2','alguém?',now+16*M);assert.equal(out.length,0,'a new end time does not take it back');
await act({action:'brain',contact:'1',on:false},REC,now+16*M);await say('1','oi?',now+17*M);assert.equal(out.length,0);assert.equal(row('1').popy,-1);

sql.exec('UPDATE club_instagram_follow SET enabled=1');
// Flows first and for free. A question in the first message goes to her, a plain greeting to the welcome.
await act({action:'auto',on:true});clear();await say('3','Onde fica?',now+20*M);assert.equal(ai.length,0);assert.ok(out.some(x=>/Teixeira Lott/.test(x[1])));
await say('3','E posso levar meu filho pra assistir?',now+21*M);assert.equal(ai.length,1);
clear();await say('4','Boa noite!',now+20*M);assert.equal(ai.length,0);assert.ok(out.length);clear();await say('5','Oi, dá pra ir de bermuda?',now+20*M);assert.equal(ai.length,1);assert.equal(out.length,1);assert.ok(out[0][1].startsWith(INTRO));
assert.ok(row('5').follow_at>0,'follow-up scheduled');

// Does not know, made-up fact, delicate subject, asked for a person, file.
clear();next=()=>answer({resposta:'Oi! 💜 vou confirmar com a equipe!',duvidas:['Pode levar cachorro?']});await say('6','Pode levar cachorro?',now+20*M);assert.equal(out[0][1],INTRO+'\n\nVou confirmar com a equipe!');assert.match(row('6').popy_note,/cachorro/);assert.equal(row('6').waiting,1);assert.equal(row('6').follow_at,0);
next=null;await say('6','E tem água?',now+22*M);assert.match(row('6').popy_note,/cachorro/,'still waits for the team');assert.equal(row('6').waiting,1);
clear();next=()=>answer({resposta:'Custa R$ 7,00'});await say('7','Quanto custa a toalha?'.replace('Quanto custa','Vocês alugam'),now+20*M);assert.equal(out.length,1);assert.ok(!out[0][1].includes('7,00')&&/confirmar/.test(out[0][1]));assert.match(row('7').popy_note,/7/);
clear();next=()=>answer({resposta:'Sinto muito! A equipe vai te ajudar.',chamar_equipe:true,motivo:'reclamação'});await say('8','Fui mal atendida',now+20*M);assert.equal(out.length,1);assert.equal(row('8').popy,-2);assert.match(row('8').popy_note,/reclamação/);
await say('8','Cadê?',now+21*M);assert.equal(out.length,1,'the team has it');next=null;
await act({action:'send',contact:'8',text:'Oi, vamos resolver'},REC,now+22*M);assert.deepEqual([row('8').popy,row('8').popy_note],[0,null]);
clear();await say('9','Quero falar com uma pessoa',now+20*M);assert.equal(ai.length,0);assert.equal(row('9').popy,-2);
await say('10','Oi',now+20*M);clear();await say('10',undefined,now+21*M,{attachments:[{type:'audio'}]});assert.equal(ai.length,0);assert.match(out[0][1],/áudios/);assert.ok(row('10').popy_note);

// Changes while she thinks: a newer message, the team or the switch. Never two answers.
clear();next=async()=>{next=null;await say('11','Ah, e tem estepe?',now+31*M);return answer({resposta:'Resposta velha'})};await say('11','Dá pra ir de bermuda?',now+30*M);assert.equal(out.length,1);assert.ok(!/velha/.test(out[0][1]));
clear();next=async()=>{next=null;await act({action:'send',contact:'12',text:'Oi!'},REC,now+30*M);return answer()};await say('12','Dá pra ir de bermuda?',now+30*M);assert.deepEqual(out,[['12','Oi!']]);
clear();next=async()=>{next=null;await act({action:'popy_take',on:false});return answer()};await say('13','Dá pra ir de bermuda?',now+30*M);assert.equal(out.length,0);
await act({action:'popy_take',on:true,until:now+10*H},ADM,now+32*M);
clear();const a=say('14','Dá pra ir de bermuda?',now+33*M),b=instagramFollowTick(env,now+33*M,net);await Promise.all([a,b]);assert.equal(out.filter(x=>x[0]==='14').length,1);

// API down: tried again by the cron, then left to the team. Limit: left to the team at once. Meta did not answer: not repeated.
clear();next=()=>Response.json({type:'error',error:{type:'x',message:'x'}},{status:529});await say('15','Dá pra ir de bermuda?',now+40*M);assert.ok(row('15').popy_at>0);
next=null;await instagramFollowTick(env,now+45*M,net);assert.equal(out.filter(x=>x[0]==='15').length,1);
next=()=>Response.json({type:'error',error:{type:'x',message:'x'}},{status:529});await say('16','Dá pra ir de bermuda?',now+40*M);await instagramFollowTick(env,now+45*M,net);await instagramFollowTick(env,now+50*M,net);assert.deepEqual([row('16').popy_at,row('16').popy_note],[0,'POPY_OCUPADA']);next=null;
await act({action:'popy_limit',usd:0});clear();await say('17','Dá pra ir de bermuda?',now+40*M);assert.equal(ai.length,0);assert.equal(row('17').popy_note,'POPY_LIMITE');await act({action:'popy_limit',usd:50});
clear();let tries=0;meta=()=>{tries++;throw new Error('timeout')};await say('18','Dá pra ir de bermuda?',now+40*M);meta=null;await instagramFollowTick(env,now+45*M,net);assert.equal(tries,1);assert.equal(out.filter(x=>x[0]==='18').length,0);

// Introduction written by the admin; it must say that she is not a person.
assert.equal((await act({action:'popy_intro',text:'x'},REC)).status,403);assert.equal((await act({action:'popy_intro',text:''})).body.error,'APRESENTACAO_INVALIDA');
for(const t of ['Oi! Meu nome é Renato e hoje vou te ajudar','Sou da academia, e quero te ajudar'])assert.equal((await act({action:'popy_intro',text:t})).body.error,'APRESENTACAO_SEM_AVISO');
await act({action:'popy_intro',text:'{saudação}! Sou a Lia, assistente virtual do Renato.'});assert.match((await get({view:'popy'})).body.intro,/Lia/);
clear();await say('30','Dá pra ir de bermuda?',now+50*M);assert.match(out[0][1],/^Boa noite! Sou a Lia, assistente virtual do Renato\.\n\n/);assert.match(ai[0],/Sou a Lia/);

// Button that starts the discovery script in a conversation already started, even when the last message was ours.
const go=(id,at,who=REC)=>act({action:'script',contact:id},who,at),T=now+55*M;
await act({action:'popy_take',on:false});clear();await say('40','Queria voltar a treinar',T);await act({action:'send',contact:'40',text:'Que bom!'},REC,T+M);clear();
assert.equal((await go('40',T+2*M)).body.error,'SEM_ROTEIRO');assert.equal((await get({view:'chat',contact:'40'},REC,T)).body.popy.script,false);
await act({action:'popy_save',topic:'Roteiro: descobrir o objetivo',content:'1. Permissão. 2. De 1 a 10, que nota?'});assert.equal((await get({view:'chat',contact:'40'},REC,T)).body.popy.script,true);
next=()=>answer({resposta:'Motivo delicado',chamar_equipe:true,motivo:'falou de doença'});let g=await go('40',T+2*M);assert.equal(g.body.error,'ROTEIRO_NAO_COMBINA');assert.match(JSON.stringify(g.body),/doença/);assert.equal(out.length,0);assert.deepEqual([row('40').popy,row('40').popy_at],[0,0]);
next=()=>answer({resposta:'Aula por R$ 1,00'});assert.equal((await go('40',T+2*M)).body.error,'POPY_ERRO');assert.equal(out.length,0);
next=async()=>{next=null;await act({action:'send',contact:'40',text:'Oi de novo'},REC,T+2*M);return answer()};assert.equal((await go('40',T+2*M)).body.error,'CONVERSA_MUDOU');assert.equal(out.length,1);assert.equal(row('40').popy,0);
clear();next=()=>answer({resposta:'Posso te fazer umas perguntinhas?'});const two=await Promise.all([go('40',T+3*M),go('40',T+3*M)]);assert.equal(two.filter(x=>x.body.ok).length,1);assert.equal(out.length,1);assert.match(out[0][1],/Posso te fazer/);assert.match(ai[0],/mensagem de abertura/);assert.equal(row('40').popy,1);assert.equal(row('40').popy_at,0);
clear();next=()=>answer({resposta:'De 1 a 10, que nota você dá?'});await say('40','Pode sim',T+4*M);assert.match(out[0][1],/De 1 a 10/);assert.ok(!/mensagem de abertura/.test(ai[0]));
clear();meta=()=>Response.json({error:{message:'fora',code:10}},{status:400});await say('41','Oi, tem bermuda?',T);clear();assert.equal((await go('41',T+M)).body.error,'META_RECUSOU');assert.equal(row('41').popy,0);meta=null;
assert.equal((await go('41',T+25*H)).body.error,'PRAZO_24H');next=null;await act({action:'popy_take',on:true,until:now+10*H},ADM,now+59*M);

// Daily cap, end time, and switching Popy off ends everything.
clear();for(let i=0;i<MAX_A_DAY+2;i++)await say('19','Pergunta '+String.fromCharCode(97+i)+' sobre bermuda',now+60*M+i*1000);assert.equal(out.length,MAX_A_DAY);assert.equal(row('19').popy,-2);
clear();await say('20','Dá pra ir de bermuda?',now+10*H+M);assert.equal(out.filter(x=>x[0]==='20'&&/45 minutos/.test(x[1])).length,0,'past the end time');
await act({action:'popy_take',on:true,until:0},ADM,now+11*H);await say('21','Dá pra ir de bermuda?',now+100*H);assert.ok(out.some(x=>x[0]==='21'));
await act({action:'popy_on',on:false});await act({action:'popy_on',on:true});clear();await say('22','Dá pra ir de bermuda?',now+101*H);assert.equal(ai.length,0,'does not come back by itself');
assert.match(JSON.stringify(sql.prepare('EXPLAIN QUERY PLAN SELECT contact_id FROM club_instagram_contacts WHERE popy_at>0 AND popy_at<=1 ORDER BY popy_at LIMIT 10').all()),/idx_instagram_popy/);
console.log('popy-takeover ok');

// The hook of Popy: the person saw the message and went quiet.
{const T=now+200*H;next=null;meta=null;await act({action:'auto',on:true},ADM,T);await act({action:'popy_take',on:true},ADM,T);sql.exec('UPDATE club_instagram_follow SET enabled=1,seen_on=1');
const saw=(id,t)=>event({sender:{id},recipient:{id:BIKE_ID},timestamp:t,read:{mid:'x'}},t),tick=t=>instagramHookTick(env,t,net),actor=id=>sql.prepare("SELECT actor FROM club_instagram_messages WHERE contact_id=? AND direction='out' ORDER BY created_at DESC LIMIT 1").get(id).actor,hk=id=>sql.prepare('SELECT hook_at,follow_at FROM club_instagram_contacts WHERE contact_id=?').get(id);
// After a message of hers: two minutes, once, in her own words.
await say('60','Queria voltar a treinar',T);clear();await saw('60',T+M);assert.equal(ai.length,0,'the person may be typing');assert.equal(hk('60').hook_at,T+3*M);await tick(T+2*M);assert.equal(ai.length,0);
next=()=>answer({resposta:'Você prefere treinar de manhã ou à noite? 💜'});await Promise.all([tick(T+3*M),tick(T+3*M)]);assert.equal(ai.length,1);assert.deepEqual(out,[['60','Você prefere treinar de manhã ou à noite? 💜']]);assert.match(ai[0],/gancho curto/);assert.equal(actor('60'),'🧠 Popy · viu a mensagem');assert.ok(hk('60').follow_at>=T+33*M,'the usual question stays');
await saw('60',T+4*M);await tick(T+10*M);assert.equal(ai.length,1,'once for each message of the customer');
// Answered in time: no hook. And her next answer does not introduce herself again.
next=null;await say('60','De manhã',T+11*M);clear();await saw('60',T+12*M);await say('60','Às 7h15',T+13*M);assert.equal(out.length,1);assert.ok(!/Lia/.test(out[0][1]));clear();await tick(T+14*M);assert.equal(ai.length+out.length,0);
// She finds that it would bother, or the team must help: silence.
await saw('60',T+15*M);next=()=>answer({resposta:''});await tick(T+17*M);assert.equal(ai.length,1);assert.equal(out.length,0);
next=null;await say('61','Dá pra parcelar?',T);clear();await saw('61',T+M);next=()=>answer({resposta:'Oi',chamar_equipe:true,motivo:'x'});await tick(T+3*M);assert.equal(out.length,0);assert.equal(row('61').popy_note,null);
// A made-up fact never goes out.
next=null;await say('62','Dá pra ir de bermuda?',T);clear();await saw('62',T+M);next=()=>answer({resposta:'Hoje custa R$ 7,77, quer vir?'});await tick(T+3*M);assert.equal(out.length,0);
// After an answer of the robot she writes at once; when she cannot, one of the ready hooks goes.
next=null;await say('63','Onde fica?',T);clear();next=()=>answer({resposta:'Você mora aqui perto? 💜'});await saw('63',T+M);assert.equal(out.length,1);assert.match(out[0][1],/Sou a Lia[^]*mora aqui perto/);
next=null;await say('64','Onde fica?',T);clear();next=()=>Response.json({type:'error',error:{type:'x',message:'x'}},{status:529});await saw('64',T+M);assert.equal(out.length,1);assert.equal(actor('64'),'🤖 Viu a mensagem');
// The person, the team or the switch while she writes or waits.
next=null;await say('65','Onde fica?',T);clear();next=async()=>{next=null;await act({action:'send',contact:'65',text:'Oi, sou a Bia'},REC,T+M+1);return answer({resposta:'Você mora perto?'})};await saw('65',T+M);assert.deepEqual(out.map(x=>x[1]),['Oi, sou a Bia']);
await say('66','Dá pra ir de chinelo?',T);await saw('66',T+M);await act({action:'send',contact:'66',text:'Oi, sou a Bia'},REC,T+2*M);clear();await saw('66',T+2*M+1);await tick(T+5*M);assert.equal(ai.length+out.length,0);
// At most three a day.
for(let i=0;i<5;i++){next=null;await say('67','Pergunta '+i+' sobre bermuda',T+i*10*M);await saw('67',T+i*10*M+M);next=()=>answer({resposta:'Vamos juntos '+'abcde'[i]+'?'});await tick(T+i*10*M+3*M)}
assert.equal(sql.prepare("SELECT COUNT(*) n FROM club_instagram_messages WHERE contact_id='67' AND actor LIKE '%viu%'").get().n,3);
// Switched off in the settings, and the reading of the cron uses the index.
sql.exec('UPDATE club_instagram_follow SET seen_on=0');next=null;await say('68','Dá pra ir de tênis?',T);clear();await saw('68',T+M);await tick(T+5*M);assert.equal(ai.length+out.length,0);
assert.ok(sql.prepare('EXPLAIN QUERY PLAN SELECT contact_id,hook_at FROM club_instagram_contacts WHERE hook_at>0 AND hook_at<=? ORDER BY hook_at LIMIT 10').all(1).every(x=>/SEARCH .*idx_instagram_hook/.test(x.detail)))}
