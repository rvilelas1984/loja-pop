// Reception tasks from the Instagram: created by Popy and by the flow, one per conversation, shared, closed by the answer or by hand.
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import worker from '../club-pop-worker.mjs';
import {instagramAdmin,instagramWebhook,signBody,resetInstagramForTests,BIKE_ID} from '../lib/instagram.mjs';
import {resetPopyForTests,MODEL} from '../lib/popy.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec('CREATE TABLE members(id,evo_member_id,gym_client_id,first_name,last_name);CREATE TABLE redemptions(id,member_id,redemption_type,status,requested_at,completed_at,source_type,title,details,unit,handled_by,handled_at);CREATE TABLE gym_loyalty_redeems(id,member_id,mission_name,credits,state,delivered_at,delivered_by)');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...a).changes)}})});
const env={DB:{prepare:q=>stmt(q)},AUTO_SYNC_SECRET:'s',IG_BIKE_TOKEN:'T',IG_APP_SECRET:'app',ANTHROPIC_API_KEY:'K',POPY_WAIT_MS:0};resetInstagramForTests();resetPopyForTests();
let now=Date.now()-3600000,mid=0,seq=0,next={},fail=false,sent=[];
const net=async(u,o)=>{u=String(u);if(u.includes('anthropic'))return Response.json({id:'m',type:'message',role:'assistant',model:MODEL,stop_reason:'end_turn',usage:{input_tokens:9,output_tokens:9},content:[{type:'text',text:JSON.stringify({resposta:'Que notícia boa!',chamar_equipe:false,quer_fechar:false,motivo:'',duvidas:[],...next})}]});
 if(u.endsWith('/messages')){if(fail)return Response.json({error:{message:'x'}},{status:400});sent.push(JSON.parse(o.body));return Response.json({message_id:'o'+(++seq)})}return Response.json({name:'Lucas',username:'lucas.fit'})};
const say=async(from,text,t=now+=1000)=>{const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{messaging:[{sender:{id:from},recipient:{id:BIKE_ID},timestamp:t,message:{mid:'i'+(++mid),text}}]}]})),w=[];await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil:p=>w.push(p)},t,net);await Promise.all(w)};
const act=(i,who={role:'admin',name:'Ana'})=>instagramAdmin(env,'POST',i,who,now+=1000,net);
const sign=(a,unit,method)=>{const p=Buffer.from(JSON.stringify({t:Date.now(),method,unit,route:'tasks',units:['bike','gym'],...a})).toString('base64url');return p+'.'+createHmac('sha256','s').update(p).digest('hex')};
const api=async(method,q,a,body,unit='bike')=>{const r=await worker.fetch(new Request('https://w.test/admin/tasks?unit='+unit+q,{method,headers:{'x-clubpop-proxy-auth':sign(a,unit,method),'content-type':'application/json'},body:body&&JSON.stringify(body)}),env,{waitUntil(){}});return {status:r.status,...await r.json()}};
const RITA={role:'reception',id:7,name:'Rita',permissions:['/admin-tarefas.html']},PAULA={role:'reception',id:8,name:'Paula',permissions:['/admin-tarefas.html','/admin-instagram.html']};
const tasks=async(a=RITA,unit)=>{const d=await api('GET','',a,null,unit);assert.equal(d.status,200,JSON.stringify(d));return d.tasks.filter(t=>t.source==='instagram')};

assert.deepEqual((await tasks()),[]); // Creates the tables.
await act({action:'popy_on',on:true});await act({action:'popy_take',on:true});
await say('1','Quanto custa?');assert.equal((await tasks()).length,0,'an ordinary answer makes no task');

// Wants to close: urgent task, seen by every receptionist, and Popy stays to answer.
next={quer_fechar:true,motivo:'Quer o Pop Pass'};await say('1','Fechou, quero o Pop Pass!');
let t=await tasks();assert.equal(t.length,1);assert.equal(t[0].priority,'urgent');assert.equal(t[0].status,'pending');assert.match(t[0].problem,/Quer fechar: Quer o Pop Pass/);assert.match(t[0].student_name,/lucas\.fit/);assert.equal((await tasks(PAULA)).length,1);
const n=sent.length;next={quer_fechar:true,motivo:'Quer o Pop Pass no Pix, CPF 123.456.789-09'};await say('1','No Pix');assert.equal(sent.length,n+1,'she still answers');
t=await tasks();assert.equal(t.length,1,'one task per conversation');assert.match(t[0].problem,/Pix/);assert.doesNotMatch(t[0].problem,/123/);
next={};await say('1','Obrigada');assert.equal((await tasks())[0].status,'pending','an ordinary answer does not close it');
assert.deepEqual((await api('GET','&alert=1',RITA)).instagram,{open:1,urgent:1});assert.deepEqual((await api('GET','&alert=1',{...RITA,units:['gym']},null,'gym')).instagram,{open:0,urgent:0});
assert.equal((await tasks(RITA,'gym')).length,0);assert.equal((await api('GET','',RITA)).instagram,false);assert.equal((await api('GET','',PAULA)).instagram,true);

// The answer of the team closes it, with the name.
await act({action:'send',contact:'1',text:'Oi, aqui é a Bia!'},{role:'reception',name:'Bia'});assert.deepEqual((await api('GET','&alert=1',RITA)).instagram,{open:0,urgent:0});
t=await tasks();assert.equal(t[0].status,'closed');assert.match(t[0].completed_name,/Bia/);

// Needs a person: normal task, Popy leaves. Closed by hand, and only once.
next={chamar_equipe:true,motivo:'Dor no joelho'};await say('2','Estou com dor no joelho');t=(await tasks()).filter(x=>x.status!=='closed');assert.equal(t.length,1);assert.equal(t[0].priority,'normal');
assert.equal((await api('POST','',RITA,{action:'instagram_done',key:'x'})).status,400);assert.equal((await api('POST','',RITA,{action:'instagram_done',key:t[0].source_key},'gym')).changed,0,'a task of one unit is not closed from the other');assert.equal((await api('POST','',{...RITA,units:['bike']},{action:'instagram_done',key:t[0].source_key},'gym')).status,403);
assert.equal((await api('POST','',RITA,{action:'instagram_done',key:t[0].source_key})).changed,1);assert.equal((await api('POST','',RITA,{action:'instagram_done',key:t[0].source_key})).changed,0);
assert.equal((await tasks()).find(x=>x.source_key===t[0].source_key).completed_name,'Rita');const c=sql.prepare("SELECT popy,popy_note,waiting FROM club_instagram_contacts WHERE contact_id='2'").get();assert.equal(c.popy_note,null);assert.equal(c.popy,0);assert.equal(c.waiting,1,'the conversation stays in the inbox');
assert.equal(sql.prepare('SELECT COUNT(*) n FROM club_task_history').get().n,2);

// Meta refused her answer: the reception is called all the same. Without the tables nobody stays unanswered.
fail=true;next={quer_fechar:true,motivo:'Pacote de 8'};await say('3','Quero o pacote de 8');assert.equal((await tasks()).filter(x=>x.status==='pending').length,1);fail=false;
sql.exec('DROP TABLE club_tasks');const k=sent.length,ce=console.error;console.error=()=>{};await say('4','Quero fechar');console.error=ce;assert.equal(sent.length,k+1);
console.log('ok: tarefas do Instagram');
