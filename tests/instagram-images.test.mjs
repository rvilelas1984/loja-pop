// Images of the Instagram: library, flows, Popy's choice, sent by the team, Meta's echo and failures.
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import worker from '../club-pop-worker.mjs';
import {instagramAdmin,instagramWebhook,signBody,resetInstagramForTests,BIKE_ID} from '../lib/instagram.mjs';
import {resetPopyForTests,MODEL} from '../lib/popy.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec('CREATE TABLE members(id,evo_member_id,gym_client_id,first_name,last_name);CREATE TABLE redemptions(id,member_id,redemption_type,status,requested_at,completed_at,source_type,title,details,unit,handled_by,handled_at);CREATE TABLE gym_loyalty_redeems(id,member_id,mission_name,credits,state,delivered_at,delivered_by)');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...a).changes)}})});
const r2=new Map(),env={MEDIA_BUCKET:{put:async(k,b,o)=>{r2.set(k,{body:b,...o})},get:async k=>r2.get(k)||null},DB:{prepare:q=>stmt(q)},AUTO_SYNC_SECRET:'s',IG_BIKE_TOKEN:'T',IG_APP_SECRET:'app',ANTHROPIC_API_KEY:'K',POPY_WAIT_MS:0};resetInstagramForTests();resetPopyForTests();
let now=Date.now()-3600000,mid=0,seq=0,next={},fail=false,sent=[],ask='';
const net=async(u,o)=>{u=String(u);if(u.includes('anthropic')){ask=JSON.parse(o.body).messages[0].content;return Response.json({id:'m',type:'message',role:'assistant',model:MODEL,stop_reason:'end_turn',usage:{input_tokens:9,output_tokens:9},content:[{type:'text',text:JSON.stringify({resposta:'Que notícia boa!',chamar_equipe:false,quer_fechar:false,motivo:'',duvidas:[],...next})}]})}
 if(u.endsWith('/messages')){if(fail&&(fail===true||JSON.parse(o.body).message.attachment))return Response.json({error:{message:'x'}},{status:400});sent.push(JSON.parse(o.body));return Response.json({message_id:'o'+(++seq)})}return Response.json({name:'Lucas',username:'lucas.fit'})};
const say=async(from,text,t=now+=1000)=>{const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{messaging:[{sender:{id:from},recipient:{id:BIKE_ID},timestamp:t,message:{mid:'i'+(++mid),text}}]}]})),w=[];await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil:p=>w.push(p)},t,net);await Promise.all(w)};
const act=(i,who={role:'admin',name:'Ana'})=>instagramAdmin(env,'POST',i,who,now+=1000,net);
const get=(q,who={role:'admin'})=>instagramAdmin(env,'GET',q,who,now,net),kinds=()=>sent.splice(0).map(x=>x.message.attachment?'IMG '+x.message.attachment.payload.url.split('/').pop():x.message.text.slice(0,30)),c=id=>sql.prepare('SELECT * FROM club_instagram_contacts WHERE contact_id=?').get(id);
const JPG=Buffer.from([0xff,0xd8,0xff,1,2]).toString('base64'),REC={role:'reception',name:'Bia'};

// Library: only the admin, only images, with a name and when Popy uses it.
await get({view:'list'});const base={action:'image_save',title:'Grade de aulas',use_when:'perguntarem horários',data:JPG};
assert.equal((await act(base,REC)).status,403);assert.equal((await act({...base,data:''})).body.error,'FALTA_IMAGEM');assert.equal((await act({...base,data:Buffer.from('<svg>').toString('base64')})).body.error,'IMAGEM_INVALIDA');
assert.equal((await act({...base,title:''})).body.error,'FALTA_NOME_IMAGEM');assert.equal((await act({...base,use_when:''})).body.error,'FALTA_QUANDO_IMAGEM');assert.equal((await act({...base,data:Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(3200000)]).toString('base64')})).body.error,'IMAGEM_GRANDE');
assert.ok((await act(base)).body.ok);await act({...base,title:'Planos',use_when:'perguntarem preço'});await act({...base,title:'Vencida',valid_until:'2026-01-01'});
let d=(await get({view:'rules'})).body;const [grade,planos,vencida]=d.images;assert.equal(d.images.length,3);
const web=p=>worker.fetch(new Request('https://w.test'+p),env,{waitUntil(){}});let w=await web('/instagram/image/'+grade.file);assert.equal(w.status,200);assert.equal(w.headers.get('content-type'),'image/jpeg');assert.equal((await web('/instagram/image/../segredo')).status,404);assert.equal((await web('/instagram/image/00000000-0000-0000-0000-000000000000.jpg')).status,404);

// Flow: image first, then the text with the buttons. An expired one does not go.
const flow=d.rules.find(r=>r.title==='Horários');await act({action:'rule_save',...flow,images:[grade.id,vencida.id]});assert.equal((await get({view:'rules'})).body.rules.find(r=>r.id===flow.id).images,grade.id+','+vencida.id);
const {images,...oldScreen}=flow;await act({action:'rule_save',...oldScreen});assert.equal((await get({view:'rules'})).body.rules.find(r=>r.id===flow.id).images,grade.id+','+vencida.id,'an old screen keeps them');
const sim=(await act({action:'simulate',text:'horários',first:false})).body.steps;assert.ok(sim[0].image.endsWith(grade.file));assert.ok(sim.at(-1).buttons.length);
await act({action:'auto',on:true});await say('1','Horários');let k=kinds();assert.equal(k.filter(x=>x.startsWith('IMG')).length,1);assert.equal(k.at(-2),'IMG '+grade.file);assert.match(k.at(-1),/Nossa grade/);
d=(await get({view:'chat',contact:'1'})).body;const pic=d.messages.find(m=>m.image);assert.ok(pic.image.endsWith(grade.file));assert.equal(pic.body,'🖼️ Grade de aulas');

// Meta's echo of our image, even late, is not a person of the team.
const echo=async(to,t)=>{now=t;const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{messaging:[{sender:{id:BIKE_ID},recipient:{id:to},timestamp:t,message:{mid:'e'+(++mid),is_echo:true,attachments:[{type:'image',payload:{url:'x'}}]}}]}]}));await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil(){}},t,net)};
const n=()=>sql.prepare("SELECT COUNT(*) n FROM club_instagram_messages WHERE contact_id='1'").get().n,before=n();await echo('1',now+30000);assert.equal(n(),before);assert.equal(c('1').human_at,0);
await echo('1',now+300000);assert.equal(n(),before+1);assert.ok(c('1').human_at>0,'a photo sent by a person counts');

// Refused image: the text goes all the same and the team sees why.
fail='img';await say('2','Horários');assert.match(kinds().at(-1),/Nossa grade/);assert.match(c('2').auto_error,/Imagem “Grade de aulas”/);fail=false;

// Popy: chooses by number, after her text, never an expired one nor one already sent.
await act({action:'auto',on:false});await act({action:'popy_on',on:true});await act({action:'popy_take',on:true});
next={resposta:'Olha a nossa tabela!',imagens:[planos.id,vencida.id,99]};await say('3','Quanto custa?');k=kinds();assert.equal(k.length,2);assert.equal(k[1],'IMG '+planos.file);assert.match(ask,/Planos\. Quando usar: perguntarem preço/);assert.doesNotMatch(ask,/Vencida/);assert.equal(c('3').waiting,0);
await say('3','E o pacote?');assert.equal(kinds().length,1);assert.doesNotMatch(ask,/Planos\. Quando/);assert.match(ask,/Studio: 🖼️ Planos/);
fail='img';await say('4','Quanto custa?');assert.equal(kinds().length,1);assert.match(c('4').auto_error,/Imagem/);fail=false;
const t=(await act({action:'popy_test',text:'preço?'})).body;assert.equal(t.images[0].id,planos.id);assert.ok(t.imageBase);

// The team, reception included, sends from the library; Popy leaves.
kinds();assert.ok((await act({action:'send_image',contact:'3',image:grade.id},REC)).body.ok);assert.equal(kinds()[0],'IMG '+grade.file);assert.ok(c('3').human_at>0);
assert.equal((await act({action:'send_image',contact:'3',image:vencida.id},REC)).body.error,'IMAGEM_NAO_ENCONTRADA');await act({action:'image_delete',id:grade.id});await act({action:'auto',on:true});await act({action:'popy_take',on:false});await say('5','Horários');assert.ok(kinds().every(x=>!x.startsWith('IMG')),'a deleted image leaves the flow');
console.log('ok: imagens do Instagram');
