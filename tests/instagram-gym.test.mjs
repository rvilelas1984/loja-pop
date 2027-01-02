// Instagram of the Gym Pop: own account and tables, no automatic answer, nothing of one unit on the other.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {instagramAdmin,instagramWebhook,signBody,resetInstagramForTests,BIKE_ID} from '../lib/instagram.mjs';
import {gymInstagramAdmin,gymSql} from '../lib/instagram-gym.mjs';
import {resetPopyForTests} from '../lib/popy.mjs';
const sql=new DatabaseSync(':memory:'),log=[];
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>{log.push(q);return sql.prepare(q).get(...a)||null},all:async()=>{log.push(q);return {results:sql.prepare(q).all(...a)}},run:async()=>{log.push(q);return {meta:{changes:Number(sql.prepare(q).run(...a).changes)}}}});
const env={DB:{prepare:q=>stmt(q),batch:async a=>{for(const x of a)await x.run()}},IG_BIKE_TOKEN:'TB',IG_GYM_TOKEN:'TG',IG_APP_SECRET:'app',IG_VERIFY_TOKEN:'v',ANTHROPIC_API_KEY:'k'};
const GYM='17841400000000001',now=Date.parse('2027-01-04T15:00:00Z');resetInstagramForTests();resetPopyForTests();
const NAMES={[GYM]:'studiogympop',7777777:'a',8888888:'b'};let calls=[],scopes=null,pages=[];
const net=async(u,o)=>{u=String(u);calls.push([u.replace(/^.*v24\.0/,''),o.headers.Authorization,o.body?JSON.parse(o.body):null]);if(u.includes('/debug_token'))return scopes?Response.json({data:{granular_scopes:[{scope:'instagram_basic',target_ids:scopes},{scope:'ads_read',target_ids:['999999']}]}}):Response.json({error:{message:'x',code:100}},{status:400});if(u.includes('/me/accounts'))return Response.json({data:pages.map(id=>({instagram_business_account:{id}}))});const id=u.match(/\/(\d+)\?fields=username$/)?.[1];if(id)return NAMES[id]?Response.json({username:NAMES[id]}):Response.json({error:{message:'sem acesso',code:10}},{status:400});if(u.endsWith('/messages'))return Response.json({message_id:'o'+calls.length});return Response.json({success:true,name:'Lia'})};
let mid=0;const hook=async(acc,from,text,x={})=>{const b=new TextEncoder().encode(JSON.stringify({object:'instagram',entry:[{id:acc,messaging:[{sender:{id:x.echo?acc:from},recipient:{id:x.echo?from:acc},timestamp:now,message:{mid:'m'+(++mid),text,...(x.echo?{is_echo:true}:{})}}]}]})),w=[];const r=await instagramWebhook(env,new Request('https://w.test/',{method:'POST',body:b,headers:{'x-hub-signature-256':await signBody('app',b)}}),{waitUntil:p=>w.push(p)},now,net);await Promise.all(w);return r.status};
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

// What is not ready stays closed, and no text of the bike was copied.
for(const a of ['auto','popy_take','popy_on','comment_on','rule_save','brain','script','suggest','send_image'])assert.equal((await gym({action:a,contact:'5',on:true})).body.error,'AINDA_NAO_NO_GYM');
for(const view of ['rules','popy','comments'])assert.equal((await see({view})).body.error,'AINDA_NAO_NO_GYM');
for(const t of ['instagram_rules','popy_knowledge','instagram_comment_rules','instagram_images'])assert.equal(sql.prepare('SELECT COUNT(*) n FROM club_gym_'+t).get().n,0);
assert.ok((await bike({view:'rules'})).body.rules.length>5);
env.IG_GYM_TOKEN='';assert.equal((await gym({action:'send',contact:'5',text:'x'})).body.error,'FALTA_TOKEN');
console.log('ok: Instagram do Gym Pop');
