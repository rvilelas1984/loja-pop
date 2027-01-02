// Instagram Direct of the Gym Pop: the same engine of the Bike Pop over its own tables, so that no conversation, text or
// price of one unit reaches the other. For now only the inbox: no robot, flows, comments or Popy.
// Worker secret: IG_GYM_TOKEN. The webhook address, app secret and verify token are the same (one Meta app for both).
import {instagramAdmin,receiveMessages,ensureInstagram,graph,BIKE_ID} from './instagram.mjs';
export const gymSql=q=>q.replace(/\b(club|idx)_(instagram|popy)_/g,'$1_gym_$2_');
const gymDb=db=>({gym:true,prepare:q=>db.prepare(gymSql(q)),batch:a=>db.batch(a)});
const fail=(status,error,detail)=>({status,body:{ok:false,error,...(detail?{detail}:{})}});
const ACCOUNT='CREATE TABLE IF NOT EXISTS club_gym_instagram_account(id TEXT PRIMARY KEY,username TEXT,at INTEGER NOT NULL)';
const account=db=>db.prepare('SELECT id,username FROM club_gym_instagram_account LIMIT 1').first().catch(e=>{if(/no such table/i.test(String(e?.message)))return null;throw e});
const gymEnv=(env,id)=>Object.assign(Object.create(env),{DB:gymDb(env.DB),IG_BIKE_TOKEN:env.IG_GYM_TOKEN,IG_ACCOUNT_ID:id||'0'});
// The account comes from the token itself: nobody types a number. Never the one of the Bike Pop.
async function connect(env,now,fetcher){
 const r=await graph({IG_BIKE_TOKEN:env.IG_GYM_TOKEN},'/me/accounts?fields=name,instagram_business_account{id,username}&limit=50',null,fetcher);if(r.error)return fail(502,r.error,r.detail);
 const all=(r.data.data||[]).map(p=>p.instagram_business_account).filter(a=>/^\d{5,30}$/.test(a?.id||'')&&a.id!==BIKE_ID),named=all.filter(a=>/gym/i.test(a.username||'')),pick=named.length===1?named[0]:all.length===1?all[0]:null;
 if(!pick)return fail(409,all.length?'GYM_VARIAS_CONTAS':'GYM_SEM_CONTA',all.length?all.map(a=>'@'+a.username).join(', '):'');
 await env.DB.prepare(ACCOUNT).run();await env.DB.batch([env.DB.prepare('DELETE FROM club_gym_instagram_account'),env.DB.prepare('INSERT INTO club_gym_instagram_account(id,username,at) VALUES(?,?,?)').bind(pick.id,pick.username||null,now)]);
 return {id:pick.id,username:pick.username||null};
}
// Deliveries of the same webhook that are not of the Bike Pop. Costs no read while only the Bike Pop receives.
export async function gymWebhook(env,data,ctx,now,fetcher){
 if(!env.IG_GYM_TOKEN||!Array.isArray(data?.entry)||data.entry.every(e=>String(e?.id||BIKE_ID)===BIKE_ID))return;
 const a=await account(env.DB);if(!a)return;
 const g=gymEnv(env,a.id);await ensureInstagram(g.DB);await receiveMessages(g,data,ctx,now,fetcher,false);
}
const VIEWS=new Set(['list','chat','setup']),ACTIONS=new Set(['check','subscribe','read','done','reopen','send']);
export async function gymInstagramAdmin(env,method,input={},actor={},now=Date.now(),fetcher=(...a)=>fetch(...a)){
 if(!(method==='GET'?VIEWS.has(input.view||'list'):ACTIONS.has(input.action)))return fail(400,'AINDA_NAO_NO_GYM');
 let a=await account(env.DB);
 if(method==='POST'&&['check','subscribe'].includes(input.action)){
  if(actor.role!=='admin')return fail(403,'NAO_AUTORIZADO');if(!env.IG_GYM_TOKEN)return fail(409,'FALTA_TOKEN');
  a=await connect(env,now,fetcher);if(a.status)return a;
 }
 if(input.action==='send'||input.action==='done'&&String(input.text||'').trim())if(!env.IG_GYM_TOKEN)return fail(409,'FALTA_TOKEN');
 return instagramAdmin(gymEnv(env,a?.id),method,input,actor,now,fetcher);
}
