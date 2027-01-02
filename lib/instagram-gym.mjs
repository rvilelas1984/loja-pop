// Instagram Direct of the Gym Pop: the same engine of the Bike Pop over its own tables, so that no conversation, text or
// price of one unit reaches the other. Its texts are in gym-knowledge.mjs.
// Worker secret: IG_GYM_TOKEN. The webhook address, app secret and verify token are the same (one Meta app for both).
import {syncInstagramTasks,openTasks,instagramTaskDone} from './instagram-tasks.mjs';
import {instagramAdmin,instagramFollowTick,instagramHookTick,receiveMessages,receiveComments,receiveSeen,seenFailed,ensureInstagram,graph,BIKE_ID} from './instagram.mjs';
export const gymSql=q=>q.replace(/\b(club|idx)_(instagram|popy)_/g,'$1_gym_$2_');
export const gymDb=db=>({gym:true,prepare:q=>db.prepare(gymSql(q)),batch:a=>db.batch(a)});
const fail=(status,error,detail)=>({status,body:{ok:false,error,...(detail?{detail}:{})}});
const ACCOUNT='CREATE TABLE IF NOT EXISTS club_gym_instagram_account(id TEXT PRIMARY KEY,username TEXT,at INTEGER NOT NULL)';
const account=db=>db.prepare('SELECT id,username FROM club_gym_instagram_account LIMIT 1').first().catch(e=>{if(/no such table/i.test(String(e?.message)))return null;throw e});
const gymEnv=(env,id)=>Object.assign(Object.create(env),{DB:gymDb(env.DB),IG_BIKE_TOKEN:env.IG_GYM_TOKEN,IG_ACCOUNT_ID:id||'0'});
// The account comes from the token itself: first the accounts it was given (the token may have no Page), then its Pages.
// If Meta shows neither, the admin types the number that appears under the account in Meta's panel. Never the Bike Pop.
async function connect(env,typed,now,fetcher){
 const g={IG_BIKE_TOKEN:env.IG_GYM_TOKEN},call=path=>graph(g,path,null,fetcher),names=[];
 if(typed&&!/^\d{5,30}$/.test(typed)||typed===BIKE_ID)return fail(400,'GYM_NUMERO_INVALIDO');
 let ids=typed?[typed]:[];
 if(!typed){
  const d=await call('/debug_token?input_token='+encodeURIComponent(env.IG_GYM_TOKEN));if(d.error==='META_SEM_RESPOSTA')return fail(502,d.error);
  ids=(d.data?.data?.granular_scopes||[]).filter(x=>String(x?.scope).startsWith('instagram_')).flatMap(x=>x.target_ids||[]);
  if(!ids.some(x=>String(x)!==BIKE_ID)){const p=await call('/me/accounts?fields=instagram_business_account{id}&limit=50');ids=(p.data?.data||[]).map(x=>x.instagram_business_account?.id)}
 }
 // Asking the name also proves that the token reaches the account.
 let refused=null;for(const id of [...new Set(ids.map(String))].filter(x=>/^\d{5,30}$/.test(x)&&x!==BIKE_ID).slice(0,10)){const r=await call(`/${id}?fields=username`);if(r.data?.username)names.push({id,username:String(r.data.username).slice(0,60)});else refused=r}
 const named=names.filter(a=>/gym/i.test(a.username)),pick=names.length===1?names[0]:named.length===1?named[0]:null;
 if(!pick)return names.length?fail(409,'GYM_VARIAS_CONTAS',names.map(a=>'@'+a.username).join(', ')):refused?.error?fail(502,refused.error,refused.detail):fail(409,'GYM_SEM_CONTA');
 await env.DB.prepare(ACCOUNT).run();await env.DB.batch([env.DB.prepare('DELETE FROM club_gym_instagram_account'),env.DB.prepare('INSERT INTO club_gym_instagram_account(id,username,at) VALUES(?,?,?)').bind(pick.id,pick.username,now)]);
 return pick;
}
// Deliveries of the same webhook that are not of the Bike Pop. Costs no read while only the Bike Pop receives.
export async function gymWebhook(env,data,ctx,now,fetcher){
 if(!env.IG_GYM_TOKEN||!Array.isArray(data?.entry)||data.entry.every(e=>String(e?.id||BIKE_ID)===BIKE_ID))return;
 const a=await account(env.DB);if(!a)return;
 const g=gymEnv(env,a.id);await ensureInstagram(g.DB);receiveComments(g,data,ctx,now,fetcher);await receiveSeen(g,data,now,ctx,fetcher).catch(seenFailed);await receiveMessages(g,data,ctx,now,fetcher);
}
// Worker cron: follow-ups and waiting answers of Popy. Two reads while there is nothing to send.
export async function gymFollowTick(env,now=Date.now(),fetcher=(...a)=>fetch(...a)){
 if(!env.IG_GYM_TOKEN)return {sent:0};const a=await account(env.DB);return a?instagramFollowTick(gymEnv(env,a.id),now,fetcher):{sent:0};
}
export async function gymHookTick(env,now=Date.now(),fetcher=(...a)=>fetch(...a)){
 if(!env.IG_GYM_TOKEN)return {sent:0};const a=await account(env.DB);return a?instagramHookTick(gymEnv(env,a.id),now,fetcher):{sent:0};
}
// Reception tasks: one shared table, and each unit reads its own conversations.
const dbOf=(db,unit)=>unit==='gym'?gymDb(db):db,unitsOf=u=>u==='club'?['bike','gym']:[u];
export const syncUnitTasks=async(db,unit)=>{for(const u of unitsOf(unit))await syncInstagramTasks(dbOf(db,u))};
export const unitTaskDone=(db,unit,key,who,now)=>instagramTaskDone(dbOf(db,unit==='gym'?'gym':'bike'),key,who,now);
// For the notice on the reception pages: the sum of the units this person works in.
export async function unitsAlert(db,units){const t={open:0,urgent:0};for(const u of ['bike','gym'])if(units.includes(u)){const r=await openTasks(dbOf(db,u));t.open+=r.open;t.urgent+=r.urgent}return t}
export async function gymInstagramAdmin(env,method,input={},actor={},now=Date.now(),fetcher=(...a)=>fetch(...a)){
 let a=await account(env.DB);
 if(method==='POST'&&['check','subscribe'].includes(input.action)){
  if(actor.role!=='admin')return fail(403,'NAO_AUTORIZADO');if(!env.IG_GYM_TOKEN)return fail(409,'FALTA_TOKEN');
  // Already connected: both buttons use the stored account. It is only looked for again with another number.
  if(input.account||!a){a=await connect(env,String(input.account||'').trim(),now,fetcher);if(a.status)return a}
 }
 if(input.action==='comment_connect'&&!a&&env.IG_GYM_TOKEN)return fail(409,'GYM_SEM_CONTA');
 if(input.action==='send'||input.action==='done'&&String(input.text||'').trim())if(!env.IG_GYM_TOKEN)return fail(409,'FALTA_TOKEN');
 const r=await instagramAdmin(gymEnv(env,a?.id),method,input,actor,now,fetcher);
 if(input.view==='setup'&&r.body.ok)r.body.account=a?.username||null;
 return r;
}
