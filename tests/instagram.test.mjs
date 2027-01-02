// Instagram Direct: webhook check, signature, parsing, 24 h window, reply and no token leak.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {awake,dueAt,nextFollow} from '../lib/instagram-follow.mjs';
import {instagramFollowTick,instagramWebhook,instagramAdmin,signBody,resetInstagramForTests,BIKE_ID,GRAPH} from '../lib/instagram.mjs';
import {closingText,onlyThanks,CLOSING,matchRule,splitReply,keywordList,buttonList,greeting,SEED_RULES,FLOW_SEED} from '../lib/instagram-rules.mjs';
const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...a).changes)}})});
const env={POPY_WAIT_MS:0,DB:{prepare:q=>stmt(q)},IG_BIKE_TOKEN:'TOKEN-X',IG_APP_SECRET:'app',IG_VERIFY_TOKEN:'verify'};
resetInstagramForTests();
const U='https://w.test/instagram/webhook',now=Date.parse('2027-01-01T15:00:00Z'),H=3600000;
const ADM={role:'admin',name:'Ana'},REC={role:'reception',name:'Bia'};
const one=(q,...a)=>{const r=sql.prepare(q).get(...a);return r&&{...r}},count=()=>one('SELECT COUNT(*) n FROM club_instagram_messages').n;
let calls=[],reply=null,seq=0;
const meta=async(u,o)=>{calls.push([u,o]);if(reply)return reply(u,o);return Response.json(u.endsWith('/messages')?{message_id:'api'+(++seq)}:u.includes('name,username')?{name:'Maria Souza',username:'maria.s'}:u.includes('fields')?{username:'studiobikepop'}:{success:true})};
const sends=()=>calls.filter(c=>c[0].endsWith('/messages')).map(c=>JSON.parse(c[1].body).message.text);
const post=async(data,t=now,secret='app')=>{const b=new TextEncoder().encode(JSON.stringify(data)),wait=[];
 const r=await instagramWebhook(env,new Request(U,{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody(secret,b)}}),{waitUntil:p=>wait.push(p)},t,meta);await Promise.all(wait);return r};
const event=(mid,from,to,at,message)=>({object:'instagram',entry:[{id:BIKE_ID,messaging:[{sender:{id:from},recipient:{id:to},timestamp:at,message:{mid,...message}}]}]});
const say=(mid,from,text,t=now)=>post(event(mid,from,BIKE_ID,t,{text}),t),echo=(mid,to,text,t=now)=>post(event(mid,BIKE_ID,to,t,{text,is_echo:true}),t);
const get=(q={},who=ADM,t=now)=>instagramAdmin(env,'GET',q,who,t,meta),act=(i,who=ADM,t=now)=>instagramAdmin(env,'POST',i,who,t,meta);

// Keywords and splitting.
const R=[{id:1,keywords:'experimental, mais informações'},{id:2,keywords:'oi, aula'}];
assert.equal(matchRule('Quero MAIS INFORMACOES!!',R).id,1);assert.equal(matchRule('tem aulas amanhã?',R).id,2);
assert.equal(matchRule('a oitava',R),null);assert.equal(matchRule('Oi, aula experimental',R).id,1,'the first rule wins');
assert.equal(matchRule('🔥',R),null);assert.deepEqual(keywordList('Aula, aulá ;x\n Plano'),['Aula','Plano']);
assert.equal(splitReply(SEED_RULES[0].reply,1000).length,1,'the first answer fits one message');
const long=SEED_RULES[0].reply+'\n\n'+SEED_RULES[0].reply,parts=splitReply(long,1000);
assert.ok(parts.length===2&&parts.every(p=>new TextEncoder().encode(p).length<=1000));
assert.equal(parts.join('').replace(/\s/g,''),long.replace(/\s/g,''),'nothing is lost');
assert.ok(splitReply('é'.repeat(1700),1000).every(p=>new TextEncoder().encode(p).length<=1000));

// Upgrade from the connection test: existing messages become conversations and the doubled reply is removed.
sql.exec(`CREATE TABLE club_instagram_messages(mid TEXT PRIMARY KEY,contact_id TEXT NOT NULL,direction TEXT NOT NULL,body TEXT,attachment TEXT,actor TEXT,created_at INTEGER NOT NULL);
 INSERT INTO club_instagram_messages VALUES('o1','11','in','Bom dia',NULL,NULL,${now-5000}),('o2','11','out','Bem',NULL,'Administrador',${now-4000}),('o3','11','out','Bem',NULL,NULL,${now-3000}),('o4','12','in','Tem aula amanhã',NULL,NULL,${now-2000})`);
let r=await get();
assert.deepEqual(r.body.contacts.map(c=>[c.contact_id,c.last_text,c.waiting,c.unread]),[['12','Tem aula amanhã',1,1],['11','Bem',0,0]]);
assert.equal(count(),3);assert.equal(r.body.auto,false,'auto-replies start switched off');

// Webhook check and signature.
r=await instagramWebhook(env,new Request(U+'?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=123'));
assert.deepEqual([r.status,await r.text()],[200,'123']);
assert.equal((await instagramWebhook(env,new Request(U+'?hub.mode=subscribe&hub.verify_token=no&hub.challenge=1'))).status,403);
assert.equal((await instagramWebhook({...env,IG_VERIFY_TOKEN:undefined},new Request(U+'?hub.mode=subscribe&hub.verify_token=&hub.challenge=1'))).status,403);
assert.equal((await post(event('x','55',BIKE_ID,now,{text:'oi'}),now,'wrong')).status,401);assert.equal(count(),3);
assert.equal((await get({view:'setup'})).body.rejectedAt,now);

// Receiving: once per message, other accounts ignored, unsent messages removed, name loaded.
await say('a','55','aula experimental');assert.equal(sends().length,0,'switched off: no reply');
assert.equal(one("SELECT username FROM club_instagram_contacts WHERE contact_id='55'").username,'maria.s');
await say('a','55','aula experimental');assert.equal(one("SELECT unread FROM club_instagram_contacts WHERE contact_id='55'").unread,1);
await post(event('c','66','999',now,{text:'outra conta'}));assert.equal(count(),4);
await post({object:'instagram',entry:[{changes:[{field:'messages',value:{sender:{id:'77'},recipient:{id:BIKE_ID},timestamp:String(now/1000),message:{mid:'d',attachments:[{type:'image'}]}}}]}]});
assert.equal(one("SELECT last_text FROM club_instagram_contacts WHERE contact_id='77'").last_text,'📷 Foto');
await post(event('d','77',BIKE_ID,now,{is_deleted:true}));assert.equal(one("SELECT last_text FROM club_instagram_contacts WHERE contact_id='77'").last_text,'Mensagem apagada');

// Idle inbox check is cheap; list filter.
const v=(await get()).body.version;assert.equal((await get({since:String(v)})).body.unchanged,true);
assert.deepEqual((await get({filter:'waiting'})).body.contacts.map(c=>c.contact_id).sort(),['12','55','77']);

// Flows: the untouched drafts are upgraded; welcome is switched off here so the keyword checks below stand alone.
const flow=t=>one('SELECT * FROM club_instagram_rules WHERE title=?',t);
assert.ok(!flow('Endereço'));assert.equal(flow('Onde fica').enabled,1);assert.equal(one('SELECT COUNT(*) n FROM club_instagram_rules').n,8);
for(const f of FLOW_SEED){for(const b of buttonList(f.buttons)){assert.ok([...b].length<=20,b);assert.ok(one('SELECT 1 x FROM club_instagram_rules WHERE title=? AND enabled=1',b),'button without a flow: '+b)}assert.equal(splitReply(f.reply,1000).length,1,f.title)}
resetInstagramForTests();sql.exec("DELETE FROM club_instagram_state WHERE name='flows'");await get();assert.equal(one('SELECT COUNT(*) n FROM club_instagram_rules').n,8,'an interrupted upgrade can run again');
const wid=flow('Boas-vindas').id;await act({action:'rule_save',...flow('Boas-vindas'),enabled:false});
// Auto-reply.
await act({action:'auto',on:true});calls=[];
await say('b1','80','Quero mais informações',now+1000);
assert.equal(sends().length,1);assert.deepEqual(one("SELECT waiting,last_dir,human_at FROM club_instagram_contacts WHERE contact_id='80'"),{waiting:1,last_dir:'out',human_at:0});
await echo('meta-id','80',sends()[0],now+2000);
assert.equal(one("SELECT COUNT(*) n FROM club_instagram_messages WHERE contact_id='80'").n,2,'the echo is not stored twice');
assert.equal(one("SELECT human_at FROM club_instagram_contacts WHERE contact_id='80'").human_at,0,'our own echo is not a person');
calls=[];await say('b1','80','Quero mais informações',now+1000);await say('b2','80','experimental',now+3000);assert.equal(sends().length,1,'the flow does not repeat in 24 h');assert.match(sends()[0],/^Recebi a sua mensagem/);calls=[];
await say('b3','80','experimental',now+25*H);assert.equal(sends().length,1,'again after 24 h');
calls=[];await say('b4','81','bom dia');assert.match(sends()[0],/^Recebi a sua/,'welcome switched off: never silent');assert.equal(one("SELECT popy_note n FROM club_instagram_contacts WHERE contact_id='81'").n,null,'a hello needs no task');calls=[];
await post(event('b5','82',BIKE_ID,now-2*H,{text:'experimental'}));assert.equal(sends().length,0,'late delivery');
// A person replying from the Instagram app pauses the robot for 12 h.
await echo('h1','83','Oi, sou a Bia',now);await say('b6','83','experimental',now+H);assert.equal(sends().length,0);
await say('b7','83','experimental',now+13*H);assert.equal(sends().length,1);
// Echo arriving before the send returns is still ours.
calls=[];reply=async(u,o)=>{if(u.endsWith('/messages')){await echo('early'+(++seq),'84',JSON.parse(o.body).message.text,now);return Response.json({message_id:'api'+seq})}return Response.json({})};
await say('b8','84','experimental');
assert.deepEqual(one("SELECT (SELECT COUNT(*) FROM club_instagram_messages WHERE contact_id='84') n,human_at h FROM club_instagram_contacts WHERE contact_id='84'"),{n:2,h:0});
// Refused by Meta: shown in the conversation, and a next message may try again.
reply=async()=>Response.json({error:{message:'Sem permissão',code:10}},{status:400});
await say('b9','85','experimental');assert.match((await get({view:'chat',contact:'85'})).body.contact.auto_error,/Sem permissão \(código 10\)/);
reply=null;calls=[];await say('b10','85','experimental');assert.equal(sends().length,1);

// Welcome: first message only, greeting by the hour in São Paulo, then the keyword flow or the question with buttons.
await act({action:'rule_save',...flow('Boas-vindas'),enabled:true});calls=[];
const last=()=>JSON.parse(calls.filter(c=>c[0].endsWith('/messages')).at(-1)[1].body).message;
await say('w1','90','oi');assert.equal(sends().length,2);assert.match(sends()[0],/^Boa tarde! Seja bem-vindo/);assert.equal(last().quick_replies.length,6);assert.deepEqual(last().quick_replies[1],{content_type:'text',title:'Planos e valores',payload:'Planos e valores'});
calls=[];await say('w2','90','oi',now+60000);assert.equal(sends().length,1,'not greeted twice');assert.match(sends()[0],/^Recebi a sua/);calls=[];
await say('w3','90','Planos e valores',now+120000);assert.match(sends()[0],/169,90/);
calls=[];await say('w4','91','Onde fica?',now+12*H);assert.equal(sends().length,2);assert.match(sends()[0],/^Boa noite!/);assert.match(sends()[1],/Teixeira Lott/);
assert.deepEqual([9,15,21,3].map(h=>greeting(Date.parse('2027-01-05T00:00:00Z')+(h+3)*H)),['Bom dia','Boa tarde','Boa noite','Boa noite']);
// Someone the team talked to recently is not new; after 30 days without talking, greeted again.
await echo('w5','92','Oi, tudo bem?',now-20*24*H);calls=[];await say('w6','92','bom dia');assert.match(sends()[0],/Seja bem-vindo/,'who only says hello gets the menu');calls=[];
await say('w7','92','bom dia',now+31*24*H);assert.equal(sends().length,2);
// A flow past its date stays quiet; asking for the team pauses the robot; refused buttons go without them.
calls=[];await say('w8','90','quanto custa?',now+32*24*H);assert.equal(sends().filter(t=>/169,90/.test(t)).length,0);
calls=[];await say('w9','93','atendente');assert.match(sends()[1],/Nossa equipe/);await say('w10','93','horários',now+H);assert.equal(sends().length,2);
calls=[];reply=async(u,o)=>u.endsWith('/messages')&&JSON.parse(o.body).message.quick_replies?Response.json({error:{message:'x',code:100}},{status:400}):Response.json({message_id:'z'+(++seq)});await say('w11','94','oi');reply=null;
assert.equal(last().quick_replies,undefined);assert.equal(one("SELECT auto_error FROM club_instagram_contacts WHERE contact_id='94'").auto_error,null);
assert.equal((await act({action:'rule_save',...flow('Horários'),buttons:'a,b,c,d,e,f,g,h,i,j,k'})).body.error,'BOTOES_INVALIDOS');
await act({action:'rule_delete',id:wid});assert.ok(flow('Boas-vindas'),'the welcome can only be switched off');
let sm=(await act({action:'simulate',text:'oi',first:true})).body;assert.equal(sm.title,'Boas-vindas');assert.equal(sm.steps.at(-1).buttons.length,6);

// Robot of one conversation: works with the general switch off, answers what is waiting, and a person's reply ends it.
await act({action:'auto',on:false});await say('r1','95','E o valor?');calls=[];
r=await act({action:'robot',contact:'95',on:true},REC);assert.equal(r.body.sent,1);assert.match(sends()[0],/169,90/,'no welcome in the middle of a conversation');
assert.equal((await get({view:'chat',contact:'95'},REC)).body.robotOn,true);await say('r2','95','onde fica?',now+1000);assert.equal(sends().length,2);
await act({action:'send',contact:'95',text:'Oi, é a Bia'},REC,now+2000);assert.equal((await get({view:'chat',contact:'95'},REC)).body.robotOn,false);await say('r3','95','horários',now+3000);assert.equal(sends().length,3);
r=await act({action:'robot',contact:'95',on:true},REC,now+4000);assert.equal(r.body.sent,1,'switching on overrides the pause');
await echo('r4','95','pelo app',now+20000);assert.equal(one("SELECT robot FROM club_instagram_contacts WHERE contact_id='95'").robot,0);
await say('r5','96','xyz');r=await act({action:'robot',contact:'96',on:true});assert.deepEqual([r.body.sent,r.body.tried],[0,true]);
await act({action:'auto',on:true});await act({action:'robot',contact:'96',on:false});calls=[];await say('r6','96','onde fica?',now+1000);assert.equal(sends().length,0,'switched off here only');
await act({action:'send',contact:'96',text:'oi'},REC);assert.equal(one("SELECT robot FROM club_instagram_contacts WHERE contact_id='96'").robot,-1);
assert.equal((await act({action:'robot',contact:'999',on:true})).status,404);assert.ok((await get({view:'rules'},REC)).body.greeting);

// Nobody is left without an answer (2027-01-02: "Como agendar uma aula?" matched no keyword and the robot kept quiet).
sql.exec(`CREATE TABLE IF NOT EXISTS club_tasks(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,source TEXT NOT NULL,source_key TEXT NOT NULL,category TEXT NOT NULL,title TEXT NOT NULL,problem TEXT NOT NULL,evo_member_id TEXT,aggregator_origin TEXT,aggregator_id TEXT,assigned_staff_id INTEGER,assigned_name TEXT,status TEXT NOT NULL DEFAULT 'pending',completed_by INTEGER,completed_name TEXT,completed_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,student_name TEXT,priority TEXT,last_action_by TEXT,last_action_at TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(unit,source,source_key))`);
{const M1=60000,ct=id=>one('SELECT popy_note,waiting FROM club_instagram_contacts WHERE contact_id=?',id),task=id=>sql.prepare("SELECT problem,priority FROM club_tasks WHERE source_key LIKE ? AND status<>'closed'").all('ig:'+id+':%').map(x=>({...x}));await act({action:'rule_save',...flow('Boas-vindas'),enabled:true});
for(const t of ['Como agendar uma aula?','Posso experimentar antes de me inscrever?','Como posso experimentar isso na prática?','quero agendar','gostaria de marcar uma aula'])assert.equal((await act({action:'simulate',text:t})).body.title,'Aula experimental',t);
assert.equal((await act({action:'simulate',text:'não consegui agendar'})).body.title,null,'somebody has to help');assert.equal((await act({action:'simulate',text:'já agendei a aula experimental'})).body.title,'Já agendei');
calls=[];await say('n1','850','oi');calls=[];await say('n2','850','Posso levar um amigo?',now+M1);assert.equal(sends().length,1);assert.match(sends()[0],/equipe vai te responder/);assert.equal(JSON.parse(calls.find(c=>c[0].endsWith('/messages'))[1].body).message.quick_replies.length,5);assert.match(ct('850').popy_note,/Posso levar um amigo/);assert.equal(ct('850').waiting,1);assert.equal(task('850').length,1);
await say('n3','850','E criança pode?',now+2*M1);assert.equal(sends().length,1,'said once a day');assert.equal(task('850').length,1,'one task');assert.match(task('850')[0].problem,/criança/);
await say('n4','850','horários',now+3*M1);assert.match(sends().at(-1),/grade/,'the robot goes on');assert.match(ct('850').popy_note,/criança/,'still waiting for a person');
await act({action:'send',contact:'850',text:'Pode sim!'},REC,now+4*M1);assert.equal(ct('850').popy_note,null);calls=[];await say('n5','850','e cachorro?',now+5*M1);assert.equal(sends().length,0,'the team is talking');
// A thank-you needs no answer; photo and audio do; a shared post comes with its own text.
await say('n6','851','oi');calls=[];await say('n7','851','obrigada!',now+M1);assert.equal(sends().length,0);assert.equal(ct('851').popy_note,null);
await post(event('n8','851',BIKE_ID,now+2*M1,{attachments:[{type:'ig_post'}]}),now+2*M1);assert.equal(sends().length,0);await post(event('n9','851',BIKE_ID,now+3*M1,{attachments:[{type:'audio'}]}),now+3*M1);assert.equal(sends().length,1);assert.match(ct('851').popy_note,/áudio/);
// Robot switched off: silence, as the team asked for.
await act({action:'auto',on:false});calls=[];await say('na','852','Posso levar um amigo?');assert.equal(sends().length,0);await act({action:'auto',on:true});
// Refused by Meta: the task is there all the same.
await say('nb','853','oi');reply=()=>Response.json({error:{message:'Bloqueado',code:10}},{status:400});await say('nc','853','Posso levar um amigo?',now+M1);reply=null;assert.equal(task('853').length,1);
assert.equal((await act({action:'lost_save',text:'x'},REC)).status,403);assert.equal((await act({action:'lost_save',text:' '})).body.error,'FALTA_ACOMPANHAMENTO');assert.equal((await act({action:'lost_save',text:'é'.repeat(500)})).body.error,'ENCERRAMENTO_LONGO');const was=(await get({view:'rules'})).body.lost;await act({action:'lost_save',text:'Já te respondo',buttons:'Horários'});assert.deepEqual({...(await get({view:'rules'})).body.lost},{text:'Já te respondo',buttons:'Horários'});await act({action:'lost_save',...was})}

// Manual reply.
calls=[];
assert.equal((await act({action:'send',contact:'88',text:'oi'})).body.error,'SEM_MENSAGEM_RECEBIDA');
assert.equal((await act({action:'send',contact:'55',text:'oi'},ADM,now+25*H)).body.error,'PRAZO_24H');
assert.equal((await act({action:'send',contact:'55/x',text:'oi'})).body.error,'CONTATO_INVALIDO');
assert.equal((await act({action:'send',contact:'55',text:'é'.repeat(501)})).body.error,'MENSAGEM_LONGA');
assert.equal(calls.length,0,'nothing blocked reaches Meta');
assert.equal((await act({action:'send',contact:'55',text:' Olá! '},REC)).body.saved,true);assert.deepEqual(sends(),['Olá!']);
assert.deepEqual(one("SELECT waiting,unread FROM club_instagram_contacts WHERE contact_id='55'"),{waiting:0,unread:0});
assert.equal((await get({view:'chat',contact:'55'},REC)).body.messages.at(-1).actor,'Bia');
reply=async()=>{throw new Error('timeout')};assert.equal((await act({action:'send',contact:'55',text:'x'})).body.error,'ENVIO_INCERTO');reply=null;
await act({action:'done',contact:'12'});assert.equal(one("SELECT waiting FROM club_instagram_contacts WHERE contact_id='12'").waiting,0);
// Resolved: leaves the list, stays in its own tab, and a new message brings it back.
const ids=async filter=>(await get({filter},REC)).body.contacts.map(c=>c.contact_id);
assert.ok(!(await ids()).includes('12'));assert.deepEqual(await ids('resolved'),['12']);
await act({action:'reopen',contact:'12'},REC);assert.ok((await ids()).includes('12'));await act({action:'done',contact:'12'},REC);
await act({action:'done',contact:'77'});await say('back1','77','oi de novo',now+1000);assert.ok((await ids()).includes('77'));assert.deepEqual(await ids('resolved'),['12']);

// Rules: only the admin changes them.
assert.equal((await act({action:'auto',on:true},REC)).status,403);assert.equal((await act({action:'rule_save',title:'x',keywords:'aa',reply:'y'},REC)).status,403);assert.equal((await get({view:'setup'},REC)).status,403);
assert.equal((await act({action:'rule_save',title:'Horários',keywords:' , ',reply:'y'})).body.error,'PALAVRAS_INVALIDAS');
await act({action:'rule_save',title:'Sapatilha',keywords:'sapatilha, pedal',reply:'Tênis comum',enabled:true});
const rules=(await get({view:'rules'})).body.rules;assert.equal(rules.length,9);assert.equal(rules[1].title,'Já agendei');assert.equal(rules[0].kind,'welcome');
await act({action:'rule_up',id:rules[8].id});assert.equal((await get({view:'rules'})).body.rules[7].title,'Sapatilha');await act({action:'rule_up',id:rules[1].id});assert.equal((await get({view:'rules'})).body.rules[1].id,rules[1].id);
assert.equal((await act({action:'simulate',text:'precisa de sapatilhas?'})).body.title,'Sapatilha');
await act({action:'rule_delete',id:rules[8].id});assert.equal((await act({action:'simulate',text:'precisa de sapatilhas?'})).body.title,null);
calls=[];assert.equal((await act({action:'check'})).body.username,'studiobikepop');assert.equal((await act({action:'subscribe'})).status,200);assert.equal(calls[1][0],`${GRAPH}/${BIKE_ID}/subscribed_apps`);
assert.equal((await instagramAdmin({...env,IG_BIKE_TOKEN:''},'POST',{action:'check'},ADM,now,meta)).body.error,'FALTA_TOKEN');
// Goodbye when resolving.
assert.match(closingText(CLOSING,'renato Vilelas',now),/^Renato, muito obrigado/);assert.match(closingText(CLOSING,'🔥',now),/^Muito obrigado/);assert.equal(closingText('Obrigado, {nome}! Até',null,now),'Obrigado! Até');assert.equal(closingText('Oi {nome}','$& ana',now),'Oi Ana');
for(const t of ['Obrigada!!','muito obrigado 💜','👍','ok, valeu','Tá bom'])assert.ok(onlyThanks(t),t);for(const t of ['obrigada, e o valor','ok?','','quero','às 18','Отлично',null])assert.ok(!onlyThanks(t),String(t));
await say('c1','400','oi');const bye=(await get({view:'chat',contact:'400'},REC)).body.closing;assert.match(bye,/^Maria, muito obrigado/);
calls=[];reply=()=>Response.json({error:{message:'Bloqueado',code:10}},{status:400});assert.equal((await act({action:'done',contact:'400',text:bye},REC)).body.error,'META_RECUSOU');assert.equal(one("SELECT resolved FROM club_instagram_contacts WHERE contact_id='400'").resolved,0,'not resolved when it was not sent');reply=null;
calls=[];assert.equal((await act({action:'done',contact:'400',text:bye},REC)).status,200);assert.deepEqual(sends(),[bye]);assert.ok((await ids('resolved')).includes('400'));
await say('c2','400','Obrigada! 💜',now+1000);assert.ok((await ids('resolved')).includes('400'));assert.equal((await get({view:'chat',contact:'400'},REC)).body.messages.at(-1).body,'Obrigada! 💜');
await say('c3','400','obrigada, e o valor',now+2000);assert.ok((await ids('waiting')).includes('400'));
assert.equal((await act({action:'done',contact:'400',text:bye},REC,now+25*H)).body.error,'PRAZO_24H');await act({action:'done',contact:'400'},REC,now+25*H);assert.ok((await ids('resolved')).includes('400'));
assert.equal((await act({action:'closing_save',text:'x'},REC)).status,403);assert.equal((await act({action:'closing_save',text:'é'.repeat(500)})).body.error,'ENCERRAMENTO_LONGO');await act({action:'closing_save',text:'Tchau, {nome}'});assert.equal((await get({view:'chat',contact:'400'},REC)).body.closing,'Tchau, Maria');

// Follow-up of who stopped answering. 15:00Z = 12h in São Paulo.
const M=60000,tick=t=>instagramFollowTick(env,t,meta),fc=id=>one('SELECT follow_at,follow_step FROM club_instagram_contacts WHERE contact_id=?',id),cfg=(await get({view:'rules'})).body.follow;
assert.equal(cfg.enabled,0,'starts switched off');await act({action:'auto',on:true});
await say('f0','300','aula experimental');assert.equal(fc('300').follow_at,0);
assert.equal((await act({action:'follow_save',...cfg,enabled:true},REC)).status,403);for(const bad of [{minutes:4},{hours:23},{from_h:21},{minutes:300,hours:5},{minutes:''}])assert.equal((await act({action:'follow_save',...cfg,...bad})).body.error,'TEMPO_INVALIDO');
await act({action:'follow_save',...cfg,enabled:true});
await say('f1','301','aula experimental');assert.deepEqual(fc('301'),{follow_at:now+30*M,follow_step:1});calls=[];
await tick(now+29*M);assert.equal(sends().length,0);await Promise.all([tick(now+30*M),tick(now+30*M)]);
assert.equal(sends().length,1,'never twice');assert.match(sends()[0],/conseguiu agendar a sua aula experimental/);assert.equal(JSON.parse(calls[0][1].body).message.quick_replies[0].title,'Já agendei');
assert.deepEqual(fc('301'),{follow_at:now+20*H,follow_step:2},'12 h later is midnight: waits for 8h');
await tick(now+19*H);assert.equal(sends().length,1);await tick(now+20*H);assert.equal(sends().length,2);assert.match(sends()[1],/^Bom dia! .*[^]*whatsapp-pop/);assert.equal(fc('301').follow_at,0);await tick(now+21*H);assert.equal(sends().length,2,'stops after the second');
// The list shows who the robot is following.
await say('bt1','330','horários');const bot=async(id,t=now)=>{const c=(await get({},REC,t)).body.contacts.find(x=>x.contact_id===id);return [c.bot,c.follow_at>0]};
assert.deepEqual(await bot('330'),[true,true]);await act({action:'send',contact:'330',text:'oi'},REC);assert.deepEqual(await bot('330'),[false,false],'the team took over');
await act({action:'robot',contact:'330',on:true},REC);assert.equal((await bot('330'))[0],true);await act({action:'done',contact:'330'},REC);assert.equal((await get({filter:'resolved'},REC)).body.contacts.find(x=>x.contact_id==='330').bot,false);
// An answer cancels; "já agendei a aula experimental" is a thank-you without a new follow-up.
await say('f2','302','aula experimental');await say('f3','302','já agendei a aula experimental',now+5*M);assert.equal(one("SELECT actor FROM club_instagram_messages WHERE contact_id='302' ORDER BY created_at DESC LIMIT 1").actor,'🤖 Já agendei');assert.equal(fc('302').follow_at,0);
await say('f4','303','quanto custa');await say('f5','303','entendi, obrigada',now+M);assert.equal(fc('303').follow_at,0,'waiting for the team, not for the customer');
// The team, the phone app, "resolvido", switching the robot off and asking for a person all cancel.
for(const [id,f] of [['310',()=>act({action:'send',contact:'310',text:'oi'},REC,now+M)],['311',()=>echo('f6','311','pelo app',now+M)],['312',()=>act({action:'done',contact:'312'})],['313',()=>act({action:'robot',contact:'313',on:false})],['314',()=>say('f7','314','falar com a equipe',now+M)]]){
 await say('g'+id,id,'horários');assert.ok(fc(id).follow_at>0,id);if(id==='311')await new Promise(r=>r()),sql.prepare("UPDATE club_instagram_contacts SET sending_until=0 WHERE contact_id='311'").run();await f();assert.equal(fc(id).follow_at,0,id);
}
calls=[];await tick(now+31*M);assert.equal(sends().length,0);
// The general question, after a person answered and switched the robot on here.
await act({action:'send',contact:'310',text:'Te espero!'},REC,now+2*M);r=await act({action:'robot',contact:'310',on:true},REC,now+3*M);assert.equal(r.body.followAt,now+33*M);
assert.equal((await get({view:'chat',contact:'310'},REC)).body.contact.follow_step,1);await tick(now+35*M);assert.match(sends().at(-1),/Ficou alguma dúvida/);
// Robot switched off in between, refusal by Meta, and a screen that does not know the new fields.
await say('fw1','320','horários');await act({action:'auto',on:false});calls=[];await tick(now+40*M);assert.equal(sends().length,0);assert.equal(fc('320').follow_at,0);await act({action:'auto',on:true});
await say('fw2','321','horários');reply=()=>Response.json({error:{message:'Bloqueado',code:10}},{status:400});await tick(now+40*M);reply=null;assert.equal(fc('321').follow_at,0);assert.match(one("SELECT auto_error FROM club_instagram_contacts WHERE contact_id='321'").auto_error,/Acompanhamento: Bloqueado/);
const exp=(await get({view:'rules'})).body.rules.find(x=>x.title==='Aula experimental');const {follow,follow_buttons,follow_off,...oldScreen}=exp;await act({action:'rule_save',...oldScreen});assert.deepEqual({...(await get({view:'rules'})).body.rules.find(x=>x.id===exp.id)},{...exp,buttons:''});
await act({action:'rule_save',...exp,follow:'',follow_off:true});await say('fw3','322','aula experimental');assert.equal(fc('322').follow_at,0);
await say('fw4','323','horários');await act({action:'follow_save',...cfg,enabled:false});assert.equal(fc('323').follow_at,0);
// Saw the message: a hook about the subject of the conversation goes at once, and the other questions still go.
{const rnd=Math.random;Math.random=()=>0;await act({action:'follow_save',...cfg,enabled:true});await act({action:'rule_save',...exp});
const saw=(id,t,x={})=>post({object:'instagram',entry:[{id:BIKE_ID,messaging:[{sender:{id},recipient:{id:BIKE_ID},timestamp:t,read:{mid:'x'},...x}]}]},t),last=id=>one("SELECT body,actor FROM club_instagram_messages WHERE contact_id=? AND direction='out' ORDER BY created_at DESC LIMIT 1",id),n=()=>sends().length;
await say('v1','800','quanto custa');calls=[];await Promise.all([saw('800',now+3*M),saw('800',now+3*M)]);
assert.equal(n(),1,'at once and never twice');assert.match(sends()[0],/Quantas vezes por semana/);assert.equal(last('800').actor,'🤖 Viu a mensagem');assert.deepEqual(fc('800'),{follow_at:now+33*M,follow_step:1},'the 30 min question stays');
await saw('800',now+4*M);assert.equal(n(),1,'seeing the hook does not bring another');await tick(now+33*M);assert.equal(n(),2);assert.match(sends()[1],/Conseguiu ver os planos/);await saw('800',now+34*M);assert.equal(n(),2);assert.equal(fc('800').follow_step,2);
// The same subject again the next day: another text, never the same one; with none left, no hook.
const hooksOf=id=>sql.prepare("SELECT body FROM club_instagram_messages WHERE contact_id=? AND actor='🤖 Viu a mensagem'").all(id).map(x=>x.body);
for(let d=1;d<7;d++){await say('v1b'+d,'800','quanto custa',now+25*d*H);for(let i=1;i<4;i++)await saw('800',now+25*d*H+i*M);assert.equal(hooksOf('800').length,Math.min(d+1,4))}assert.equal(new Set(hooksOf('800')).size,4,'never the same text');
sql.prepare("DELETE FROM club_instagram_contacts WHERE contact_id='800'").run();
await say('v2','800','horários',now+40*M);calls=[];await saw('800',now+41*M);assert.match(sends()[0],/Encontrou um horário bom/);
await say('v2b','809','quanto custa');sql.prepare('INSERT INTO club_instagram_auto VALUES(?,?,?)').run('809',-1000-one("SELECT id FROM club_instagram_rules WHERE title='Planos e valores'").id,now-M);calls=[];await saw('809',now+M);assert.equal(n(),0);assert.equal(fc('809').follow_at,now+30*M);
// Already answered, the team talking, robot off: nothing. Robot switched on again by the team: on the next time it is seen.
await say('v3','801','horários');await say('v4','801','entendi, obrigada',now+M);calls=[];await saw('801',now+2*M);assert.equal(n(),0);
await say('v5','802','horários');await act({action:'send',contact:'802',text:'oi'},REC,now+M);calls=[];await saw('802',now+2*M);assert.equal(n(),0);
await act({action:'robot',contact:'802',on:true},REC,now+5*M);assert.equal(n(),1,'already seen: the hook goes when the robot is switched on');assert.match(sends()[0],/Encontrou um horário bom/);assert.equal(fc('802').follow_at,now+35*M);
for(const on of [false,true,false,true])await act({action:'robot',contact:'802',on},REC,now+6*M);assert.equal(n(),1,'switching it off and on does not repeat');
await say('v5b','814','horários');await act({action:'send',contact:'814',text:'Conseguiu?'},REC,now+M);calls=[];r=await act({action:'robot',contact:'814',on:true},REC,now+2*M);assert.deepEqual([r.body.hooked,n()],[false,0],'not seen yet');await saw('814',now+3*M);assert.match(sends()[0],/Encontrou um horário bom/);
// The real case: the team sent the ready answer, it was seen and nobody spoke; the subject comes from the words of the customer.
await act({action:'auto',on:false});await say('v5c','815','Como agendar uma aula?');await act({action:'send',contact:'815',text:'Olá! Agende aqui'},REC,now+M);await saw('815',now+2*M);await act({action:'auto',on:true});calls=[];r=await act({action:'robot',contact:'815',on:true},REC,now+20*M);assert.equal(r.body.hooked,true);assert.match(sends()[0],/Vamos escolher a sua aula/);
// Nobody answered by flow: the subject comes from the words of the customer.
await act({action:'auto',on:false});await say('v6','803','vocês aceitam totalpass?');await act({action:'auto',on:true});await act({action:'send',contact:'803',text:'Bom dia'},REC,now+M);await act({action:'robot',contact:'803',on:true},REC,now+2*M);calls=[];await saw('803',now+3*M);assert.match(sends()[0],/Você já usa TotalPass/);
// The chat was open: the receipt arrives while the answer is still being sent.
calls=[];let early=true;reply=(u,o)=>{if(early&&/\/messages$/.test(String(u))){early=false;sql.prepare("UPDATE club_instagram_contacts SET seen_at=? WHERE contact_id='804'").run(now+M)}return Response.json(String(u).endsWith('/messages')?{message_id:'api'+(++seq)}:{success:true})};await say('v7','804','horários');reply=null;assert.equal(n(),3,'welcome, flow and hook');assert.match(sends()[2],/Encontrou um horário bom/);
// The team sends a ready answer (⚡): the robot goes on and the hook of that flow goes when it is seen. Words of a person pause it.
{const st=id=>one('SELECT robot,human_at,waiting,follow_step FROM club_instagram_contacts WHERE contact_id=?',id),ready=(await get({view:'rules'})).body.rules.find(x=>x.title==='Horários').reply;
await say('vr1','812','oi');await say('vr2','812','xyz',now+M);await act({action:'send',contact:'812',text:'Oi, Sirlei!\n\n'+ready},REC,now+2*M);assert.deepEqual({...st('812')},{robot:0,human_at:0,waiting:0,follow_step:1});calls=[];await saw('812',now+3*M);assert.equal(n(),1);assert.match(sends()[0],/Encontrou um horário bom/);
await say('vr3','812','onde fica',now+4*M);assert.match(sends().at(-1),/Teixeira Lott/,'the robot answers the next question');
await act({action:'send',contact:'812',text:'Sou a Bia, te ajudo'},REC,now+5*M);assert.ok(st('812').human_at>0);calls=[];await act({action:'send',contact:'812',text:ready},REC,now+6*M);assert.ok(st('812').human_at>0,'already in the hands of a person');await saw('812',now+7*M);assert.equal(n(),1);assert.equal(fc('812').follow_at,0);
await say('vr4','813','oi');await act({action:'robot',contact:'813',on:true});await act({action:'send',contact:'813',text:ready},REC,now+M);assert.equal(st('813').robot,1,'switched on here stays on')}
// A flow without its own hook uses the general one; then switched off, flow without follow-up, Meta's refusal, past the window.
await act({action:'rule_save',...(await get({view:'rules'})).body.rules.find(x=>x.title==='Onde fica'),seen_text:''});await say('v8','805','onde fica');calls=[];await saw('805',now+M);assert.match(sends()[0],/Estou por aqui/);
await act({action:'follow_save',...cfg,enabled:true,seen_on:false});await say('v9','806','horários');calls=[];await saw('806',now+M);assert.equal(n(),0);
const {seen_on,seen_text,seen_buttons,...old}=cfg;await act({action:'follow_save',...old,enabled:true});assert.equal((await get({view:'rules'})).body.follow.seen_on,0,'an old screen changes nothing');
for(const [bad,e] of [[{seen_text:' '},'FALTA_ACOMPANHAMENTO'],[{seen_text:'é'.repeat(500)},'GANCHO_LONGO'],[{seen_text:Array.from({length:21},(_,i)=>'oi '+i).join('\n')},'GANCHO_LONGO'],[{seen_buttons:'x'.repeat(21)},'BOTOES_INVALIDOS']])assert.equal((await act({action:'follow_save',...cfg,...bad})).body.error,e);
await act({action:'follow_save',...cfg,enabled:true});await act({action:'rule_save',...exp,follow_off:true});await say('va','807','aula experimental');calls=[];await saw('807',now+M);assert.equal(n(),0);
await say('vb','808','horários');reply=()=>Response.json({error:{message:'Bloqueado',code:10}},{status:400});await saw('808',now+M);reply=null;assert.match(one("SELECT auto_error e FROM club_instagram_contacts WHERE contact_id='808'").e,/Gancho: Bloqueado/);
await say('vc','810','horários');calls=[];await saw('810',now+24*H);assert.equal(n(),0);
// Changing the subject brings the hook of the new one; the draw uses every line; lines left empty do not count.
await say('vd','811','aula experimental',now);await act({action:'rule_save',...exp});await say('vd1','811','onde fica',now+M);await saw('811',now+2*M);await say('vd2','811','horários',now+3*M);await saw('811',now+4*M);await say('vd3','811','quanto custa',now+5*M);await saw('811',now+6*M);assert.equal(hooksOf('811').length,3);
await act({action:'rule_save',...(await get({view:'rules'})).body.rules.find(x=>x.title==='Horários'),seen_text:' A \n\n{saudação}, B\nA\n'});const got=new Set();for(const [i,x] of [0,.4,.6,.99].entries()){Math.random=()=>x;const id='82'+i;await say('ve'+i,id,'horários');await saw(id,now+M);got.add(hooksOf(id)[0])}assert.deepEqual([...got].sort(),['A','Boa tarde, B']);Math.random=rnd;
const {NUDGE_SEED,NUDGE_DEFAULT}=await import('../lib/instagram-follow.mjs'),all=(await get({view:'rules'})).body.rules;
for(const x of [...NUDGE_SEED,{title:'Horários',buttons:NUDGE_DEFAULT.seen_buttons}]){assert.ok(all.some(r=>r.title===x.title),x.title);for(const b of x.buttons.split(', '))assert.ok(all.some(r=>r.title===b),b)}
await act({action:'rule_save',...exp,follow:'',follow_off:true});await act({action:'follow_save',...cfg,enabled:false})}
// Times: never at night, never past Meta's window.
const sp=s=>Date.parse(s+'-03:00');assert.equal(awake(sp('2027-01-02T22:10:00'),cfg),sp('2027-01-03T08:00:00'));assert.equal(awake(sp('2027-01-02T20:59:00'),cfg),sp('2027-01-02T20:59:00'));
assert.equal(dueAt(2,sp('2027-01-03T08:00:00'),sp('2027-01-02T20:40:00'),cfg),sp('2027-01-03T10:00:00'),'two hours between the questions');
assert.deepEqual(nextFollow(1,now+23.9*H,now,cfg),{step:0,at:0});
assert.ok(sql.prepare('EXPLAIN QUERY PLAN SELECT * FROM club_instagram_contacts WHERE follow_at>0 AND follow_at<=? ORDER BY follow_at LIMIT 10').all(1).every(x=>/SEARCH .*idx_instagram_follow/.test(x.detail)));

// Comments on posts and reels.
const cm=(id,user,text,t=now,x={},seen=t)=>post({object:'instagram',entry:[{id:BIKE_ID,time:Math.floor(t/1000),changes:[{field:'comments',value:{id,from:{id:user,username:'u'+user},text,media:{id:'m1',media_product_type:'REELS'},...x}}]}]},seen);
const cst=id=>one('SELECT status,detail,username FROM club_instagram_comments WHERE comment_id=?',id),posts=()=>calls.filter(c=>c[1]?.method==='POST').map(c=>[c[0].replace(GRAPH,''),JSON.parse(c[1].body)]);
calls=[];await cm('k0','700','eu quero');assert.equal(posts().length,0,'starts switched off');assert.ok((await get({view:'comments'})).body.seenAt);
assert.equal((await get({view:'comments'},REC)).status,403);assert.equal((await act({action:'comment_on',on:true},REC)).status,403);await act({action:'comment_on',on:true});
assert.equal(splitReply((await get({view:'comments'})).body.rules[0].reply,950).length,1);
await cm('k1','700','lindo demais 🔥');await cm('k2',BIKE_ID,'eu quero');await cm('k3','700','eu quero',now-2*24*H,{},now);assert.equal(posts().length,0);
reply=u=>Response.json(u.endsWith('/messages')?{recipient_id:'700',message_id:'cm1'}:{id:'pub'});await cm('k4','700','EU QUERO!!');reply=null;
assert.equal(posts().length,2);assert.deepEqual([posts()[0][0],posts()[0][1].recipient],[`/${BIKE_ID}/messages`,{comment_id:'k4'}]);assert.equal(posts()[0][1].message.quick_replies.length,3);assert.equal(posts()[1][0],'/k4/replies');assert.match(posts()[1][1].message,/Direct/);
assert.equal(cst('k4').status,'sent');r=await get({view:'chat',contact:'700'},REC);assert.equal(r.body.messages[0].actor,'📣 Comentou “EU QUERO!!”');assert.equal(r.body.contact.last_in_at,0);assert.equal((await act({action:'send',contact:'700',text:'oi'},REC)).body.error,'SEM_MENSAGEM_RECEBIDA');
calls=[];await cm('k4','700','EU QUERO!!');await cm('k5','700','eu quero de novo',now+H);assert.equal(posts().length,0,'one a day for each person');
// The echo is ours, and the answer continues in the flows without a second welcome.
await post(event('cmx',BIKE_ID,'700',now+500,{text:r.body.messages[0].body,is_echo:true}),now+500);assert.equal(one("SELECT human_at FROM club_instagram_contacts WHERE contact_id='700'").human_at,0);
await act({action:'rule_save',...flow('Boas-vindas'),enabled:true});calls=[];await say('cma','700','Horários',now+M);assert.equal(sends().length,1);assert.match(sends()[0],/grade de aulas/);
// Echo that arrives before Meta's answer, on a person unknown until now.
reply=async u=>{if(!u.endsWith('/messages'))return Response.json({id:'p'});const body=JSON.parse(calls.at(-1)[1].body).message.text;reply=null;await echo('ce1','701',body,now);return Response.json({recipient_id:'701',message_id:'cm2'})};
await cm('k6','701','eu quero');assert.deepEqual(one("SELECT human_at,(SELECT COUNT(*) FROM club_instagram_messages WHERE contact_id='701') n FROM club_instagram_contacts WHERE contact_id='701'"),{human_at:0,n:1});
// Buttons refused: goes as text. Everything refused, no answer, and a public answer refused.
reply=(u,o)=>JSON.parse(o.body).message?.quick_replies?Response.json({error:{message:'no',code:100}},{status:400}):Response.json({recipient_id:'702',message_id:'cm3'});calls=[];await cm('k7','702','eu quero');assert.match(posts()[1][1].message.text,/▪️ Horários/);assert.equal(cst('k7').status,'sent');
reply=()=>Response.json({error:{message:'Sem permissão',code:10}},{status:400});await cm('k8','703','eu quero');assert.deepEqual([cst('k8').status,cst('k8').detail],['failed','Sem permissão (código 10)']);assert.equal(one("SELECT 1 x FROM club_instagram_contacts WHERE contact_id='703'"),undefined);
reply=async()=>{throw new Error('timeout')};await cm('k9','704','eu quero');assert.equal(cst('k9').status,'unknown');calls=[];reply=null;await cm('k9b','704','eu quero',now+M);assert.equal(posts().length,0,'not repeated when it may have arrived');
reply=u=>u.endsWith('/messages')?Response.json({recipient_id:'705',message_id:'cm5'}):Response.json({error:{message:'x',code:1}},{status:400});await cm('k10','705','eu quero');assert.match(cst('k10').detail,/resposta pública falhou/);reply=null;
calls=[];await cm('k11','706','eu quero',now,{parent_id:'k4'});assert.equal(posts().length,1,'no public answer inside a thread');
reply=u=>u.includes('fields=text')?Response.json({text:'eu quero'}):Response.json({recipient_id:'707',message_id:'cm7'});await cm('k12','707',undefined);assert.equal(cst('k12').status,'sent');reply=null;
// Rules, test without sending, expiry and connection.
for(const [t,hit] of [['AULA EXPERIMENTAL',1],['Aula experimental 🔥',1],['experimental',1],['quero fazer aula experimental!',1],['Eu quero',1],['#aulaexperimental',1],['que aula top!',0],['🔥🔥',0]])assert.equal(!!(await act({action:'comment_simulate',text:t})).body.rule,!!hit,t);
const cr=(await get({view:'comments'})).body.rules[0];for(const [x,e] of [[{title:''},'FALTA_TITULO'],[{keywords:''},'PALAVRAS_INVALIDAS'],[{reply:'é'.repeat(500)},'DIRECT_INVALIDO'],[{buttons:'x'.repeat(21)},'BOTOES_INVALIDOS'],[{public_reply:'x'.repeat(301)},'PUBLICA_INVALIDA']])assert.equal((await act({action:'comment_save',...cr,...x})).body.error,e);
assert.equal((await act({action:'comment_simulate',text:'quero experimentar'})).body.rule.title,'Aula experimental');assert.equal((await act({action:'comment_simulate',text:'eu quero'},ADM,Date.parse('2027-02-01T12:00:00Z'))).body.rule,null);
await act({action:'comment_save',...cr,id:0,title:'Outra',keywords:'bike'});assert.equal((await get({view:'comments'})).body.rules.length,2);
calls=[];assert.equal((await act({action:'comment_connect'})).status,200);assert.equal(posts()[0][1].subscribed_fields,'messages,comments,messaging_seen');
reply=()=>Response.json({error:{message:'Sem permissão',code:10}},{status:400});calls=[];assert.equal((await act({action:'comment_connect'})).body.error,'META_RECUSOU');assert.equal(posts().length,0);reply=null;
assert.ok(sql.prepare("EXPLAIN QUERY PLAN SELECT 1 FROM club_instagram_comments WHERE user_id='1' AND rule_id=1 AND at>1").all().every(x=>/SEARCH .*INDEX/.test(x.detail)));

await get({},ADM,now+130*24*H);assert.equal(count(),0,'old messages are purged');
// Every list and conversation query uses an index.
for(const q of ["SELECT * FROM club_instagram_contacts WHERE waiting=1 AND last_at<9 ORDER BY last_at DESC LIMIT 40","SELECT * FROM club_instagram_contacts WHERE resolved=0 AND last_at<9 ORDER BY last_at DESC LIMIT 40","SELECT * FROM club_instagram_messages WHERE contact_id='1' ORDER BY created_at DESC LIMIT 60"])
 assert.ok(sql.prepare('EXPLAIN QUERY PLAN '+q).all().every(x=>/SEARCH .*INDEX/.test(x.detail)),q);
console.log('instagram ok');
