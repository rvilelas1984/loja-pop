// Instagram of the Gym Pop: own account and tables, no automatic answer, nothing of one unit on the other.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {instagramAdmin,instagramWebhook,signBody,resetInstagramForTests,BIKE_ID} from '../lib/instagram.mjs';
import {gymInstagramAdmin,gymFollowTick,unitsAlert,syncUnitTasks,unitTaskDone,gymSql} from '../lib/instagram-gym.mjs';
import {resetPopyForTests,MODEL} from '../lib/popy.mjs';
import {GYM_NUDGE,GYM_CLASSES,GYM_MENU,classTimes,GYM_FLOWS,GYM_KNOWLEDGE,GYM_INTRO} from '../lib/gym-knowledge.mjs';
const sql=new DatabaseSync(':memory:'),log=[];
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>{log.push(q);return sql.prepare(q).get(...a)||null},all:async()=>{log.push(q);return {results:sql.prepare(q).all(...a)}},run:async()=>{log.push(q);return {meta:{changes:Number(sql.prepare(q).run(...a).changes)}}}});
const env={DB:{prepare:q=>stmt(q),batch:async a=>{for(const x of a)await x.run()}},IG_BIKE_TOKEN:'TB',IG_GYM_TOKEN:'TG',IG_APP_SECRET:'app',IG_VERIFY_TOKEN:'v',ANTHROPIC_API_KEY:'k',POPY_WAIT_MS:0};let ai=[],says={};
const GYM='17841400000000001',now=Date.parse('2027-01-04T15:00:00Z');resetInstagramForTests();resetPopyForTests();
const NAMES={[GYM]:'studiogympop',7777777:'a',8888888:'b'};let calls=[],scopes=null,pages=[];
let refuse=false;const net=async(u,o)=>{u=String(u);if(refuse&&/messaging_seen/.test(o?.body||''))return Response.json({error:{message:'Sem visto',code:100}},{status:400});if(u.includes('anthropic')){ai.push(JSON.parse(o.body));return Response.json({id:'m',type:'message',role:'assistant',model:MODEL,stop_reason:'end_turn',usage:{input_tokens:9,output_tokens:9},content:[{type:'text',text:JSON.stringify({resposta:'Que bom!',chamar_equipe:false,quer_fechar:false,motivo:'',duvidas:[],imagens:[],...says})}]})}calls.push([u.replace(/^.*v24\.0/,''),o.headers.Authorization,o.body?JSON.parse(o.body):null]);if(u.includes('/debug_token'))return scopes?Response.json({data:{granular_scopes:[{scope:'instagram_basic',target_ids:scopes},{scope:'ads_read',target_ids:['999999']}]}}):Response.json({error:{message:'x',code:100}},{status:400});if(u.includes('/me/accounts'))return Response.json({data:pages.map(id=>({instagram_business_account:{id}}))});const id=u.match(/\/(\d+)\?fields=username$/)?.[1];if(id)return NAMES[id]?Response.json({username:NAMES[id]}):Response.json({error:{message:'sem acesso',code:10}},{status:400});if(u.endsWith('/messages'))return Response.json({message_id:'o'+calls.length});return Response.json({success:true,name:'Lia'})};
let mid=0;const hook=async(acc,from,text,x={})=>{const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{id:acc,messaging:x.comment?undefined:[{sender:{id:x.echo?acc:from},recipient:{id:x.echo?from:acc},timestamp:now,message:{mid:'m'+(++mid),text,...(x.echo?{is_echo:true}:{})}}],...(x.comment?{changes:[{field:'comments',value:{id:'c'+mid,text,from:{id:from,username:'u'}}}]}:{})}]})),w=[];const r=await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil:p=>w.push(p)},now,net);await Promise.all(w);return r.status};
const ADM={role:'admin',name:'Ana'},REC={role:'reception',name:'Bia'},gym=(i,who=ADM,at=now)=>gymInstagramAdmin(env,'POST',i,who,at,net),see=(q={},who=ADM)=>gymInstagramAdmin(env,'GET',q,who,now,net),bike=(q={})=>instagramAdmin(env,'GET',q,ADM,now,net);
assert.equal(gymSql("UPDATE club_instagram_contacts; club_popy_questions; idx_instagram_popy; club_tasks"),"UPDATE club_gym_instagram_contacts; club_gym_popy_questions; idx_gym_instagram_popy; club_tasks");

// Before connecting: an unknown account is ignored, and the Bike Pop alone costs no gym read.
assert.equal(await hook(GYM,'5','Oi'),200);await instagramAdmin(env,'POST',{action:'auto',on:true},ADM,now,net);log.length=0;await hook(BIKE_ID,'9','Qual o endereço?');assert.ok(!log.some(q=>q.includes('club_gym_')));
assert.ok(calls.some(c=>c[1]==='Bearer TB'&&c[2]?.message?.text),'the bike robot goes on answering');
assert.equal((await gym({action:'check'},REC)).status,403);assert.equal((await see({},ADM)).body.contacts.length,0);
const err=async i=>(await gym({action:'check',...i})).body.error;
assert.equal(await err(),'GYM_SEM_CONTA');scopes=[BIKE_ID];assert.equal(await err(),'GYM_SEM_CONTA');scopes=['7777777','8888888'];assert.equal(await err(),'GYM_VARIAS_CONTAS');
assert.equal(await err({account:BIKE_ID}),'GYM_NUMERO_INVALIDO');assert.equal(await err({account:'EAAB-token'}),'GYM_NUMERO_INVALIDO');assert.equal(await err({account:'5555555'}),'META_RECUSOU');
const forget=()=>sql.exec('DELETE FROM club_gym_instagram_account');assert.equal((await see({view:'setup'})).body.account,null);
scopes=null;pages=[BIKE_ID,GYM];assert.equal((await gym({action:'check'})).body.username,'studiogympop');forget();pages=[];assert.equal((await gym({action:'check',account:GYM})).body.username,'studiogympop');
// The typed number stays: nothing is asked again, and a wrong one typed later does not erase it.
calls=[];assert.equal((await gym({action:'check'})).body.username,'studiogympop');assert.equal(calls.length,1);assert.equal(await err({account:'5555555'}),'META_RECUSOU');assert.equal((await see({view:'setup'})).body.account,'studiogympop');
forget();scopes=[GYM];assert.equal((await gym({action:'check'})).body.username,'studiogympop');assert.ok(!JSON.stringify((await gym({action:'check'})).body).includes('TG'));
calls=[];assert.ok((await gym({action:'subscribe'})).body.ok);assert.ok(calls.some(c=>c[0]===`/${GYM}/subscribed_apps`&&c[1]==='Bearer TG'));

// Received by the gym only, and nobody answers by machine, even with the words of a flow of the bike.
calls=[];await hook(GYM,'5','Qual o endereço e o preço?');assert.ok(!calls.some(c=>c[0].endsWith('/messages')));assert.ok(calls.every(c=>c[1]==='Bearer TG'));
let l=(await see()).body.contacts;assert.deepEqual(l.map(c=>c.contact_id),['5']);assert.equal(l[0].waiting,1);assert.equal(l[0].name,'Lia');assert.deepEqual((await bike()).body.contacts.map(c=>c.contact_id),['9']);

// Answer from the account of the gym; the echo does not repeat it.
calls=[];assert.ok((await gym({action:'send',contact:'5',text:'Oi, Lia!'},REC)).body.ok);assert.deepEqual([calls[0][0],calls[0][1]],[`/${GYM}/messages`,'Bearer TG']);await hook(GYM,'5','Oi, Lia!',{echo:true});
const chat=(await see({view:'chat',contact:'5'},REC)).body;assert.equal(chat.messages.length,2);assert.equal(chat.contact.waiting,0);assert.equal(chat.popy.on,false);assert.ok(!/Bike|🚴/.test(chat.closing));
assert.equal((await gym({action:'send',contact:'9',text:'x'})).status,409,'a customer of the bike does not exist here');
assert.equal((await gym({action:'send',contact:'5',text:'x'},REC,now+25*3600000)).body.error,'PRAZO_24H');assert.ok((await gym({action:'done',contact:'5',text:''})).body.ok);assert.equal((await see({filter:'resolved'})).body.contacts.length,1);

// Its own texts, all facts of the gym, and everything switched off until the admin decides.
const rules=(await see({view:'rules'})).body,brain=(await see({view:'popy'})).body,texts=JSON.stringify([GYM_FLOWS,GYM_KNOWLEDGE]);
const ALL=[...GYM_FLOWS,...GYM_CLASSES];assert.equal(rules.rules.length,ALL.length);assert.equal(rules.auto,false);assert.ok(!rules.follow.enabled);assert.equal(brain.on,false);assert.equal(brain.limitUsd,5);assert.equal(brain.knowledge.length,GYM_KNOWLEDGE.length+1);assert.equal(brain.intro,GYM_INTRO);
for(const n of GYM_NUDGE){assert.ok(!/Bike|🚴/.test(n.text)&&rules.rules.find(r=>r.title===n.title)?.seen_text===n.text,n.title);for(const b of n.buttons.split(', '))assert.ok(ALL.some(r=>r.title===b),b)}
assert.ok(rules.rules.every(r=>r.seen_text||['Já agendei','Falar com a equipe'].includes(r.title)));
assert.ok(!/🚴|sapatilha|pedal|20,00|189,90[^/ ]*(?= por R)|aula-experimental/.test(texts));assert.ok(GYM_FLOWS.every(f=>f.buttons.split(', ').filter(Boolean).every(b=>[...b].length<=20&&GYM_FLOWS.some(x=>x.title===b))));
for(const f of GYM_FLOWS)assert.ok(new TextEncoder().encode(f.reply).length<=1000,f.title);
for(const a of ['comment_on','comment_save','comment_connect'])assert.equal((await gym({action:a,on:true},REC)).status,403);assert.equal((await see({view:'comments'},REC)).status,403);assert.equal((await gym({action:'popy_on',on:true},REC)).status,403);
// A text changed or deleted by the admin does not come back.
await gym({action:'rule_delete',id:rules.rules.find(x=>x.title==='Já agendei').id});resetInstagramForTests();resetPopyForTests();assert.equal((await see({view:'rules'})).body.rules.length,ALL.length-1);

// The right flow for each question, in the gym only.
const flow=async text=>(await gym({action:'simulate',text})).body;
for(const [q,title] of [['Quanto custa o pilates?','Planos e valores'],['Que horas tem aula?','Horários'],['Que horas tem yoga?','Yoga'],['como funciona o pilates?','Pilates Pop'],['O que é ritbox','Ritbox'],['queria dançar','FitDance'],['tem fit dance?','FitDance'],['vocês tem zumba?','Zumba'],['tem funcional?','Burn Pop'],['aula de jump','Jump Pop'],['step é difícil?','Step Pop'],['quero melhorar minha flexibilidade','Alongamento'],['Alongamento & Mobilidade','Alongamento'],['ioga','Yoga'],['qual a diferença entre yoga e pilates?','Nossas aulas'],['quais modalidades vocês tem?','Nossas aulas'],['tem yoga no totalpass?','TotalPass e Wellhub'],['aula experimental de jump','Aula experimental'],['Tem estacionamento?','Onde fica'],['aceita gympass?','TotalPass e Wellhub'],['quero uma aula experimental','Aula experimental']])assert.equal((await flow(q)).title,title,q);
// Each class: its own times, taken from the schedule; every button opens a flow; fits in one message of Meta.
assert.equal(classTimes('Yoga'),'Segunda: 20h15\nTerça: 18h15\nQuarta: 8h30 e 20h15\nQuinta: 18h15');assert.equal(classTimes('Burn Pop').split('\n')[0],'Segunda: 7h15, 8h30 e 21h15');
assert.equal(GYM_CLASSES.slice(0,8).flatMap(c=>classTimes(c.title==='Alongamento'?'Alongamento & Mobilidade':c.title).match(/\d+h\d*/g)).length,GYM_KNOWLEDGE.find(k=>k.topic==='Grade de aulas').content.split('\n').slice(0,5).join().match(/\d+h\d*/g).length,'every class of the schedule is in a flow');
for(const f of [...GYM_CLASSES,{title:'menu',...GYM_MENU}]){assert.ok(new TextEncoder().encode(f.reply).length<=1000&&!/Bike|🚴|undefined/.test(f.reply),f.title);for(const b of [f.buttons,f.follow_buttons||'Yoga'].join(', ').split(', '))assert.ok([...b].length<=20&&ALL.some(x=>x.title===b),b)}
{const r=(await see({view:'rules'})).body.rules,pos=t=>r.findIndex(x=>x.title===t);assert.ok(pos('Planos e valores')<pos('Nossas aulas')&&pos('Nossas aulas')<pos('Burn Pop')&&pos('Zumba')<pos('Horários'));assert.equal(r.find(x=>x.title==='Nossas aulas').buttons,GYM_MENU.buttons)}
// A list of classes rewritten by the admin stays as it is, and the flows still enter.
{const was=sql.prepare("SELECT reply FROM club_gym_instagram_rules WHERE title='Nossas aulas'").get().reply;sql.exec("UPDATE club_gym_instagram_rules SET reply='Meu texto' WHERE title='Nossas aulas';DELETE FROM club_gym_instagram_rules WHERE title='Yoga';DELETE FROM club_gym_instagram_state WHERE name='gym_classes'");resetInstagramForTests();resetPopyForTests();const r=(await see({view:'rules'})).body.rules;assert.equal(r.find(x=>x.title==='Nossas aulas').reply,'Meu texto');assert.equal(r.filter(x=>x.title==='Yoga').length,1);assert.equal(r.length,ALL.length-1);assert.equal(new Set(r.map(x=>x.title)).size,r.length);sql.prepare("UPDATE club_gym_instagram_rules SET reply=? WHERE title='Nossas aulas'").run(was)}
await gym({action:'auto',on:true});calls=[];await hook(GYM,'21','Qual o endereço?');const sentTo=()=>calls.filter(c=>c[2]?.message);assert.ok(sentTo().length);assert.ok(sentTo().every(c=>c[0]===`/${GYM}/messages`&&c[1]==='Bearer TG'));assert.ok(sentTo().some(c=>/760/.test(c[2].message.text))&&!sentTo().some(c=>/806|Bike Pop!/.test(c[2].message.text)));

// Popy: the prompt and the knowledge of the gym, its own cost, and a task for the reception of the gym.
await gym({action:'auto',on:false});await gym({action:'popy_take',on:true});says={resposta:'Oba! Já avisei a recepção.',quer_fechar:true,motivo:'Mensal no Pix'};
sql.exec("CREATE TABLE club_tasks(id INTEGER PRIMARY KEY,unit,source,source_key,category,title,problem,student_name,status,priority,completed_name,completed_at,last_action_by,last_action_at,created_at DEFAULT CURRENT_TIMESTAMP,updated_at,UNIQUE(unit,source,source_key));CREATE TABLE club_task_history(id INTEGER PRIMARY KEY,task_id,unit,actor_name,old_status,new_status)");
await hook(GYM,'22','Quero fechar o mensal no Pix');const sys=ai.at(-1).system[0].text;assert.ok(sys.includes('do Gym Pop, studio de aulas coletivas em Carapicuíba')&&sys.includes('não a modalidade')&&!sys.includes('studio de bike indoor Bike Pop,')&&!sys.includes('sapatilha'));
assert.ok(sentTo().at(-1)[2].message.text.includes('equipe Gym Pop'));const one=()=>sql.prepare('SELECT * FROM club_tasks').all();assert.deepEqual([one().length,one()[0].unit,one()[0].priority,one()[0].status],[1,'gym','urgent','pending']);
assert.deepEqual(await unitsAlert(env.DB,['bike']),{open:0,urgent:0});assert.deepEqual(await unitsAlert(env.DB,['club','bike','gym']),{open:1,urgent:1});await syncUnitTasks(env.DB,'bike');assert.equal(one()[0].status,'pending');
assert.equal(await unitTaskDone(env.DB,'bike',one()[0].source_key,'Rita',now),0);assert.equal(await unitTaskDone(env.DB,'gym',one()[0].source_key,'Rita',now),1);assert.equal(one()[0].status,'closed');assert.equal(sql.prepare('SELECT unit FROM club_task_history').get().unit,'gym');
const cost=t=>sql.prepare(`SELECT COUNT(*) n FROM ${t} WHERE name LIKE 'popy_cost%'`).get().n;assert.deepEqual([cost('club_gym_instagram_state'),cost('club_instagram_state')],[1,0]);assert.equal((await bike({view:'popy'})).body.on,false);
// Popy never says a price of the other unit.
says={resposta:'A avulsa custa R$ 20,00!'};calls=[];await hook(GYM,'23','Quanto é uma aula solta?');assert.ok(!sentTo().some(c=>/20,00/.test(c[2].message.text)));

// Follow-up of the gym by its own cron; and comments: each post answers with the text and the token of its own unit.
says={};await gym({action:'follow_save',enabled:true,minutes:30,hours:12,from_h:0,to_h:24,text1:'E aí?',buttons1:'',text2:'Oi?',buttons2:''});await hook(GYM,'24','Oi, tudo bem com vocês?');calls=[];assert.equal((await gymFollowTick(env,now+31*60000,net)).sent,1);assert.ok(sentTo().every(c=>c[0]===`/${GYM}/messages`));
const ev=async(acc,e,t=now)=>{const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{id:acc,messaging:[{sender:{id:'77'},recipient:{id:acc},timestamp:t,read:{mid:'outro'},...e}]}]}));const w=[],r=(await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil:p=>w.push(p)},Math.max(now,t),net)).status;await Promise.all(w);return r};
const cv=(await see({view:'comments'})).body;assert.equal(cv.on,true);assert.equal(cv.rules.length,1);assert.ok(cv.rules[0].enabled&&!cv.rules[0].valid_until);assert.ok(!/Bike|🚴/.test(JSON.stringify(cv.rules)));assert.ok(cv.rules[0].buttons.split(', ').every(b=>GYM_FLOWS.some(f=>f.title===b)));
calls=[];assert.ok((await gym({action:'comment_connect'})).body.ok);assert.ok(calls.every(c=>c[1]==='Bearer TG'&&!c[0].includes(BIKE_ID)));assert.equal(calls.at(-1)[2].subscribed_fields,'messages,comments,messaging_seen');calls=[];await gym({action:'subscribe'});assert.equal(calls.at(-1)[2].subscribed_fields,'messages,comments,messaging_seen','keeps the comments on');
calls=[];await hook(GYM,'31','eu quero',{comment:true});let pub=calls.filter(c=>c[0].endsWith('/replies'));assert.equal(sentTo().length,1+pub.length);assert.ok(calls.every(c=>c[1]==='Bearer TG'));assert.equal(sentTo()[0][0],`/${GYM}/messages`);assert.ok(sentTo()[0][2].recipient.comment_id&&/Gym Pop é GRÁTIS/.test(sentTo()[0][2].message.text));assert.match(pub[0][2].message,/Gym Pop é GRÁTIS/);
calls=[];await hook(GYM,'31','eu quero',{comment:true});await hook(GYM,'32','que lindo',{comment:true});await hook(GYM,GYM,'eu quero',{comment:true});assert.equal(sentTo().length,0,'once a day, only with a keyword, never ourselves');
await gym({action:'comment_delete',id:cv.rules[0].id});await gym({action:'comment_on',on:false});resetInstagramForTests();resetPopyForTests();const cz=(await see({view:'comments'})).body;assert.deepEqual([cz.on,cz.rules.length],[false,0],'what the admin removes stays removed');
await instagramAdmin(env,'POST',{action:'comment_on',on:true},ADM,now,net);calls=[];await hook(BIKE_ID,'31','eu quero',{comment:true});assert.ok(sentTo().length&&sentTo().every(c=>c[1]==='Bearer TB'));
assert.ok((await bike({view:'rules'})).body.rules.every(x=>!/Gym Pop!|sala 7/.test(x.reply)));
// Seen: by time, in the unit of the message only, with one write for each message of ours.
{for(const [acc,call,t] of [[GYM,gym,'club_gym_instagram_'],[BIKE_ID,(i,w)=>instagramAdmin(env,'POST',i,w||ADM,now,net),'club_instagram_']]){const seen=()=>sql.prepare(`SELECT seen_at FROM ${t}contacts WHERE contact_id='77'`).get().seen_at,st=n=>sql.prepare(`SELECT at FROM ${t}state WHERE name=?`).get(n)?.at||0;
await hook(acc,'77','Oi, pessoal, tudo certo?');await ev(acc,{},now-1);assert.equal(seen(),now-1);assert.equal(st('seen_last'),0,'nothing of ours to see yet');
assert.ok((await call({action:'send',contact:'77',text:'Tudo! E você?'})).body.ok);const last=sql.prepare(`SELECT last_at FROM ${t}contacts WHERE contact_id='77'`).get().last_at;assert.ok(seen()<last,'a new message is not seen yet');
assert.equal(await ev(acc,{},last+5000),200);assert.equal(seen(),last+5000);assert.equal(st('changed'),last+5000);const c=(acc===GYM?await see({view:'chat',contact:'77'}):await instagramAdmin(env,'GET',{view:'chat',contact:'77'},ADM,now,net)).body.contact;assert.ok(c.seen_at>=c.last_at);
await ev(acc,{},last+9000);assert.equal(seen(),last+5000,'already seen: no more writes');await ev(acc,{sender:{id:acc},recipient:{id:'77'}},last+9500);await ev(acc,{sender:{id:'999'}},last+9500);assert.equal(seen(),last+5000)}
// Meta refuses the receipts: messages and comments are switched on all the same, and the screen is told.
// The hook of the gym: its own account and token.
{await gym({action:'popy_take',on:false});await gym({action:'auto',on:true});await hook(GYM,'26','quanto custa');const at=sql.prepare("SELECT last_at FROM club_gym_instagram_contacts WHERE contact_id='26'").get().last_at;calls=[];await ev(GYM,{sender:{id:'26'}},at+60000);assert.equal(sentTo().length,1);assert.equal(sentTo()[0][0],`/${GYM}/messages`);assert.equal(sentTo()[0][1],'Bearer TG');assert.match(sentTo()[0][2].message.text,/Quantas vezes por semana/)}
refuse=true;calls=[];const r=(await gym({action:'subscribe'})).body;refuse=false;assert.deepEqual([r.ok,r.seen],[true,false]);assert.match(r.detail,/Sem visto/);assert.ok(!/seen/.test(calls.at(-1)[2].subscribed_fields));assert.equal((await gym({action:'subscribe'})).body.seen,true)}
env.IG_GYM_TOKEN='';assert.equal((await gym({action:'send',contact:'5',text:'x'})).body.error,'FALTA_TOKEN');
console.log('ok: Instagram do Gym Pop');
