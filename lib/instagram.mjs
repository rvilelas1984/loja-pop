// Instagram Direct (Bike Pop): WhatsApp-style inbox, replies inside Meta's 24 h window and keyword auto-replies.
// Worker secrets: IG_BIKE_TOKEN (system user token), IG_APP_SECRET (signs the webhook), IG_VERIFY_TOKEN (webhook check).
// D1 cost: a received message = a few indexed rows; an idle open inbox reads 1 row per check; the list reads at most
// 40 contacts and a conversation at most 60 messages, always by index. No cron; the purge runs once a day on use.
import {matchRule,splitReply,keywordList,SEED_RULES} from './instagram-rules.mjs';
import {popyForChat,popyOpenQuestions,popySuggest,popyLearn,popyPurge,popyView,popyAction} from './popy.mjs';
export const GRAPH='https://graph.facebook.com/v24.0';
export const BIKE_ID='17841464759692545'; // @studiobikepop (public account id)
export const WINDOW_MS=24*3600000,KEEP_DAYS=90,MAX_BYTES=1000,MAX_BODY=262144,LIST=40,CHAT=60;
export const HUMAN_PAUSE_MS=12*3600000,REPEAT_MS=24*3600000,FRESH_MS=30*60000,SENDING_MS=60000;
const fail=(status,error,detail)=>({status,body:{ok:false,error,...(detail?{detail}:{})}});
const ok=body=>({status:200,body:{ok:true,...body}});
let ready=false,lastRejection=0;
export function resetInstagramForTests(){ready=false;lastRejection=0}
export async function ensureInstagram(db){
 if(ready)return;
 const run=q=>db.prepare(q).run();
 const had=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='club_instagram_contacts'").first();
 if(!had){
  await run(`CREATE TABLE IF NOT EXISTS club_instagram_messages(mid TEXT PRIMARY KEY,contact_id TEXT NOT NULL,
   direction TEXT NOT NULL,body TEXT,attachment TEXT,actor TEXT,created_at INTEGER NOT NULL)`);
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_time ON club_instagram_messages(created_at)');
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_contact ON club_instagram_messages(contact_id,direction,created_at)');
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_chat ON club_instagram_messages(contact_id,created_at)');
  await run('CREATE TABLE IF NOT EXISTS club_instagram_state(name TEXT PRIMARY KEY,at INTEGER NOT NULL)');
  await run('CREATE TABLE IF NOT EXISTS club_instagram_auto(contact_id TEXT NOT NULL,rule_id INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(contact_id,rule_id))');
  await run(`CREATE TABLE IF NOT EXISTS club_instagram_rules(id INTEGER PRIMARY KEY,title TEXT NOT NULL,keywords TEXT NOT NULL,reply TEXT NOT NULL,
   enabled INTEGER NOT NULL DEFAULT 0,position INTEGER NOT NULL,uses INTEGER NOT NULL DEFAULT 0)`);
  for(const r of SEED_RULES)await db.prepare('INSERT OR IGNORE INTO club_instagram_rules(id,title,keywords,reply,enabled,position) VALUES(?,?,?,?,?,?)').bind(r.id,r.title,r.keywords,r.reply,r.enabled?1:0,r.id).run();
  // The connection test stored Meta's echo of a reply as a second message.
  await run(`DELETE FROM club_instagram_messages WHERE direction='out' AND actor IS NULL AND EXISTS(SELECT 1 FROM club_instagram_messages b
   WHERE b.contact_id=club_instagram_messages.contact_id AND b.direction='out' AND b.actor IS NOT NULL AND b.body=club_instagram_messages.body AND abs(b.created_at-club_instagram_messages.created_at)<120000)`);
  // Last, so an interrupted setup starts over.
  await run(`CREATE TABLE IF NOT EXISTS club_instagram_contacts(contact_id TEXT PRIMARY KEY,username TEXT,name TEXT,profile_at INTEGER NOT NULL DEFAULT 0,
   last_at INTEGER NOT NULL,last_in_at INTEGER NOT NULL DEFAULT 0,last_mid TEXT,last_text TEXT,last_dir TEXT,unread INTEGER NOT NULL DEFAULT 0,
   waiting INTEGER NOT NULL DEFAULT 0,human_at INTEGER NOT NULL DEFAULT 0,sending_until INTEGER NOT NULL DEFAULT 0,auto_error TEXT)`);
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_contacts_last ON club_instagram_contacts(last_at)');
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_contacts_waiting ON club_instagram_contacts(waiting,last_at)');
  await run(`INSERT OR IGNORE INTO club_instagram_contacts(contact_id,last_at,last_in_at,last_mid,last_text,last_dir,unread,waiting)
   SELECT contact_id,MAX(created_at),(SELECT COALESCE(MAX(created_at),0) FROM club_instagram_messages i WHERE i.contact_id=m.contact_id AND i.direction='in'),
   mid,body,direction,direction='in',direction='in' FROM club_instagram_messages m GROUP BY contact_id`);
 }
 ready=true;
}
const mark=(db,name,now)=>db.prepare('INSERT INTO club_instagram_state(name,at) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET at=excluded.at').bind(name,now).run();
function same(a,b){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
export async function signBody(secret,bytes){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return 'sha256='+[...new Uint8Array(await crypto.subtle.sign('HMAC',key,bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
}

// Meta sends messages in entry[].messaging[]; some deliveries use entry[].changes[] with the same object in value.
export function parseMessages(data,accountId=BIKE_ID){
 if(data?.object!=='instagram'||!Array.isArray(data.entry))return [];
 const out=[];
 for(const entry of data.entry){
  const events=[...(Array.isArray(entry?.messaging)?entry.messaging:[]),...(Array.isArray(entry?.changes)?entry.changes.filter(c=>c?.field==='messages').map(c=>c.value):[])];
  for(const e of events){
   const m=e?.message,from=String(e?.sender?.id||''),to=String(e?.recipient?.id||'');if(!m?.mid)continue;
   const sent=from===accountId;if(!sent&&to!==accountId)continue;
   const contact=sent?to:from;if(!contact||contact===accountId)continue;
   let at=Number(e.timestamp);if(at>0&&at<1e12)at*=1000;
   out.push({mid:String(m.mid),contact,direction:sent?'out':'in',deleted:!!m.is_deleted,text:typeof m.text==='string'?m.text.slice(0,4000):null,
    attachment:m.attachments?.[0]?.type?String(m.attachments[0].type).slice(0,40):null,at:at>0?at:null});
  }
 }
 return out;
}
const LABEL={image:'📷 Foto',video:'🎬 Vídeo',audio:'🎤 Áudio',share:'🔗 Publicação compartilhada',ig_reel:'🎬 Reel',reel:'🎬 Reel',story_mention:'⭐ Marcou vocês no story'};
const preview=m=>(m.text||LABEL[m.attachment]||(m.attachment?'📎 Anexo':'Mensagem')).slice(0,120);
// Returns true only the first time a message arrives (Meta repeats deliveries).
async function saveIn(db,m){
 const r=await db.prepare("INSERT OR IGNORE INTO club_instagram_messages(mid,contact_id,direction,body,attachment,created_at) VALUES(?,?,'in',?,?,?)").bind(m.mid,m.contact,m.text,m.attachment,m.at).run();
 if(!r.meta?.changes)return false;
 await db.prepare(`INSERT INTO club_instagram_contacts(contact_id,last_at,last_in_at,last_mid,last_text,last_dir,unread,waiting) VALUES(?,?,?,?,?,'in',1,1)
  ON CONFLICT(contact_id) DO UPDATE SET last_at=excluded.last_at,last_in_at=MAX(last_in_at,excluded.last_in_at),last_mid=excluded.last_mid,last_text=excluded.last_text,last_dir='in',unread=unread+1,waiting=1`)
  .bind(m.contact,m.at,m.at,m.mid,preview(m)).run();
 return true;
}
// Echo of something sent by the account. Meta's echo of our own reply carries another id, so it is matched by text.
async function saveEcho(db,m,now){
 const c=await db.prepare('SELECT sending_until FROM club_instagram_contacts WHERE contact_id=?').bind(m.contact).first(),ours=!!c&&c.sending_until>now;
 const r=await db.prepare(`INSERT OR IGNORE INTO club_instagram_messages(mid,contact_id,direction,body,attachment,created_at) SELECT ?,?,'out',?,?,?
  WHERE NOT EXISTS(SELECT 1 FROM club_instagram_messages WHERE contact_id=? AND direction='out' AND created_at>? AND actor IS NOT NULL AND body=?)`)
  .bind(m.mid,m.contact,m.text,m.attachment,m.at,m.contact,m.at-120000,m.text).run();
 if(!r.meta?.changes||ours)return;
 await db.prepare(`INSERT INTO club_instagram_contacts(contact_id,last_at,last_mid,last_text,last_dir,human_at) VALUES(?,?,?,?,'out',?)
  ON CONFLICT(contact_id) DO UPDATE SET last_at=excluded.last_at,last_mid=excluded.last_mid,last_text=excluded.last_text,last_dir='out',human_at=excluded.human_at,waiting=0,unread=0`)
  .bind(m.contact,m.at,m.mid,preview(m),m.at).run();
}
// Sends one text and records it. The echo may arrive before this returns: sending_until marks it as ours.
async function deliver(env,contact,text,actor,human,now,fetcher){
 await env.DB.prepare('UPDATE club_instagram_contacts SET sending_until=? WHERE contact_id=?').bind(now+SENDING_MS,contact).run();
 const r=await graph(env,`/${BIKE_ID}/messages`,{recipient:{id:contact},message:{text}},fetcher);
 if(r.error)return r;
 // Already delivered: a failure to record must not invite a second send.
 try{
  const mid=String(r.data.message_id||'local-'+crypto.randomUUID());
  await env.DB.prepare("DELETE FROM club_instagram_messages WHERE contact_id=? AND direction='out' AND created_at>? AND actor IS NULL AND body=?").bind(contact,now-5000,text).run();
  await env.DB.prepare(`INSERT INTO club_instagram_messages(mid,contact_id,direction,body,actor,created_at) VALUES(?,?,'out',?,?,?)
   ON CONFLICT(mid) DO UPDATE SET actor=excluded.actor`).bind(mid,contact,text,actor,now).run();
  await env.DB.prepare(`UPDATE club_instagram_contacts SET last_at=?,last_mid=?,last_text=?,last_dir='out'${human?',waiting=0,unread=0,auto_error=NULL,human_at='+Number(now):''} WHERE contact_id=?`).bind(now,mid,text.slice(0,120),contact).run();
  await mark(env.DB,'changed',now);
 }catch(e){console.error('INSTAGRAM_SAVE_FAILED',String(e?.message||e));return {saved:false}}
 return {saved:true};
}
// Keyword auto-reply. Quiet when switched off, when a person of the team answered in the last 12 h, when the same
// answer already went to this contact in the last 24 h, and for late deliveries.
export async function autoReply(env,m,now,fetcher){
 const db=env.DB;if(!env.IG_BIKE_TOKEN||!m.text||now-m.at>FRESH_MS)return null;
 if(!(await db.prepare("SELECT at FROM club_instagram_state WHERE name='auto'").first())?.at)return null;
 const rule=matchRule(m.text,(await db.prepare('SELECT id,title,keywords,reply FROM club_instagram_rules WHERE enabled=1 ORDER BY position').all()).results);if(!rule)return null;
 const c=await db.prepare('SELECT human_at FROM club_instagram_contacts WHERE contact_id=?').bind(m.contact).first();
 if(c?.human_at>now-HUMAN_PAUSE_MS)return null;
 const claim=await db.prepare('INSERT INTO club_instagram_auto(contact_id,rule_id,at) VALUES(?,?,?) ON CONFLICT(contact_id,rule_id) DO UPDATE SET at=excluded.at WHERE at<=?').bind(m.contact,rule.id,now,now-REPEAT_MS).run();
 if(!claim.meta?.changes)return null;
 let sent=0;
 for(const part of splitReply(rule.reply,MAX_BYTES)){
  const r=await deliver(env,m.contact,part,'🤖 '+rule.title,false,now+sent,fetcher);
  if(r.error){
   await db.prepare('UPDATE club_instagram_contacts SET auto_error=? WHERE contact_id=?').bind(`${rule.title}: ${r.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300),m.contact).run();
   if(!sent&&r.error==='META_RECUSOU')await db.prepare('DELETE FROM club_instagram_auto WHERE contact_id=? AND rule_id=?').bind(m.contact,rule.id).run();
   await mark(db,'changed',now);return {rule:rule.id,sent,error:r.error};
  }
  sent++;
 }
 await db.prepare('UPDATE club_instagram_rules SET uses=uses+1 WHERE id=?').bind(rule.id).run();
 return {rule:rule.id,sent};
}
// Name and @ of who wrote: one request per contact per week, and never blocks the conversation.
async function loadProfile(env,contact,now,fetcher){
 if(!env.IG_BIKE_TOKEN)return;
 const claim=await env.DB.prepare('UPDATE club_instagram_contacts SET profile_at=? WHERE contact_id=? AND profile_at<?').bind(now,contact,now-7*86400000).run();
 if(!claim.meta?.changes)return;
 const r=await graph(env,`/${contact}?fields=name,username`,null,fetcher);if(r.error){console.warn('INSTAGRAM_PROFILE',r.detail||r.error);return}
 await env.DB.prepare('UPDATE club_instagram_contacts SET name=?,username=? WHERE contact_id=?').bind(String(r.data.name||'').slice(0,120)||null,String(r.data.username||'').slice(0,60)||null,contact).run();
 await mark(env.DB,'changed',now);
}

export async function instagramWebhook(env,request,ctx,now=Date.now(),fetcher=(...a)=>fetch(...a)){
 const text=(t,status=200)=>new Response(t,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
 if(request.method==='GET'){
  const q=new URL(request.url).searchParams;
  return env.IG_VERIFY_TOKEN&&q.get('hub.mode')==='subscribe'&&same(q.get('hub.verify_token')||'',env.IG_VERIFY_TOKEN)?text(q.get('hub.challenge')||''):text('forbidden',403);
 }
 if(request.method!=='POST')return text('method not allowed',405);
 if(!env.IG_APP_SECRET)return text('not configured',503);
 if(Number(request.headers.get('content-length'))>MAX_BODY)return text('too large',413);
 const bytes=new Uint8Array(await request.arrayBuffer());if(bytes.length>MAX_BODY)return text('too large',413);
 if(!same(request.headers.get('x-hub-signature-256')||'',await signBody(env.IG_APP_SECRET,bytes))){
  // Shows a wrong app secret on the test page. At most one write per minute, since anyone can call this address.
  if(now-lastRejection>60000){lastRejection=now;await ensureInstagram(env.DB);await mark(env.DB,'rejected',now)}
  return text('bad signature',401);
 }
 let data;try{data=JSON.parse(new TextDecoder().decode(bytes))}catch{return text('bad json',400)}
 await ensureInstagram(env.DB);
 for(const raw of parseMessages(data)){
  const m={...raw,at:raw.at||now};
  if(m.deleted){
   await env.DB.prepare('DELETE FROM club_instagram_messages WHERE mid=?').bind(m.mid).run();
   await env.DB.prepare("UPDATE club_instagram_contacts SET last_text='Mensagem apagada' WHERE contact_id=? AND last_mid=?").bind(m.contact,m.mid).run();
  }else if(m.direction==='out')await saveEcho(env.DB,m,now);
  else if(await saveIn(env.DB,m))ctx.waitUntil(Promise.allSettled([autoReply(env,m,now,fetcher),loadProfile(env,m.contact,now,fetcher)])
   .then(rs=>rs.forEach(r=>{if(r.status==='rejected')console.error('INSTAGRAM_AFTER_RECEIVE',String(r.reason?.message||r.reason))})));
 }
 await mark(env.DB,'received',now);await mark(env.DB,'changed',now);
 return text('EVENT_RECEIVED');
}

async function graph(env,path,body,fetcher){
 let r;try{r=await fetcher(GRAPH+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+env.IG_BIKE_TOKEN,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)})}
 catch{return {error:'META_SEM_RESPOSTA'}}
 const d=await r.json().catch(()=>null);
 if(!r.ok||d?.error)return {error:'META_RECUSOU',detail:`${d?.error?.message||'HTTP '+r.status}${d?.error?.code?` (código ${d.error.code}${d.error.error_subcode?'/'+d.error.error_subcode:''})`:''}`.slice(0,400)};
 return {data:d||{}};
}
const states=async db=>Object.fromEntries((await db.prepare('SELECT name,at FROM club_instagram_state').all()).results.map(r=>[r.name,r.at]));
async function purge(db,now,last){
 if(last>now-86400000)return;
 await mark(db,'purged',now);const old=now-KEEP_DAYS*86400000;
 for(const q of ['DELETE FROM club_instagram_messages WHERE created_at<?','DELETE FROM club_instagram_contacts WHERE last_at<?','DELETE FROM club_instagram_auto WHERE at<?'])await db.prepare(q).bind(old).run();
 await popyPurge(db,old);
}
async function view(env,q,admin,now){
 const db=env.DB;await ensureInstagram(db);
 if(q.view==='rules'){
  const auto=!!(await db.prepare("SELECT at FROM club_instagram_state WHERE name='auto'").first())?.at;
  return ok({auto,admin,rules:(await db.prepare('SELECT id,title,keywords,reply,enabled,uses FROM club_instagram_rules ORDER BY position').all()).results});
 }
 if(q.view==='popy')return ok(await popyView(env,now));
 if(q.view==='setup'){const s=await states(db);return ok({secrets:{token:!!env.IG_BIKE_TOKEN,app:!!env.IG_APP_SECRET,verify:!!env.IG_VERIFY_TOKEN},receivedAt:s.received||null,rejectedAt:s.rejected||null})}
 if(q.view==='chat'){
  const id=String(q.contact||'');
  const contact=await db.prepare('SELECT contact_id,username,name,last_in_at,last_dir,waiting,unread,human_at,auto_error FROM club_instagram_contacts WHERE contact_id=?').bind(id).first();
  if(!contact)return fail(404,'CONTATO_INVALIDO');
  const messages=(await db.prepare('SELECT mid,direction,body,attachment,actor,created_at FROM club_instagram_messages WHERE contact_id=? ORDER BY created_at DESC LIMIT ?').bind(id,CHAT).all()).results.reverse();
  const lastIn=messages.findLast(m=>m.direction==='in');
  return ok({popy:await popyForChat(db,id,lastIn?.mid),lastIn:lastIn?.mid||null,contact,messages,now,windowMs:WINDOW_MS,humanPauseMs:HUMAN_PAUSE_MS});
 }
 const since=Number(q.since)||0;
 if(since){const c=await db.prepare("SELECT at FROM club_instagram_state WHERE name='changed'").first();if((c?.at||0)<=since)return ok({unchanged:true})}
 const s=await states(db);await purge(db,now,s.purged||0);
 const before=Number(q.before)||9e15,waiting=q.filter==='waiting';
 const contacts=(await db.prepare(`SELECT contact_id,username,name,last_at,last_text,last_dir,unread,waiting,auto_error FROM club_instagram_contacts WHERE ${waiting?'waiting=1 AND ':''}last_at<? ORDER BY last_at DESC LIMIT ?`).bind(before,LIST).all()).results;
 return ok({contacts,more:contacts.length===LIST,version:s.changed||1,auto:!!s.auto,admin,...(admin?{asks:await popyOpenQuestions(db)}:{})});
}
async function ruleAction(db,input){
 const id=Number(input.id)||0;
 if(input.action==='rule_delete'){await db.prepare('DELETE FROM club_instagram_rules WHERE id=?').bind(id).run();return ok({})}
 if(input.action==='rule_up'){
  const r=await db.prepare('SELECT position FROM club_instagram_rules WHERE id=?').bind(id).first();
  const up=r&&await db.prepare('SELECT id,position FROM club_instagram_rules WHERE position<? ORDER BY position DESC LIMIT 1').bind(r.position).first();
  if(up){await db.prepare('UPDATE club_instagram_rules SET position=? WHERE id=?').bind(up.position,id).run();await db.prepare('UPDATE club_instagram_rules SET position=? WHERE id=?').bind(r.position,up.id).run()}
  return ok({});
 }
 const title=String(input.title||'').trim().slice(0,60),keys=keywordList(input.keywords),reply=String(input.reply||'').trim();
 if(!title)return fail(400,'FALTA_TITULO');if(!keys.length||keys.length>40)return fail(400,'PALAVRAS_INVALIDAS');if(!reply||reply.length>3000)return fail(400,'RESPOSTA_INVALIDA');
 if(id){await db.prepare('UPDATE club_instagram_rules SET title=?,keywords=?,reply=?,enabled=? WHERE id=?').bind(title,keys.join(', '),reply,input.enabled?1:0,id).run();return ok({})}
 const t=await db.prepare('SELECT COUNT(*) n,COALESCE(MAX(position),0) p FROM club_instagram_rules').first();if(t.n>=40)return fail(400,'MUITAS_REGRAS');
 await db.prepare('INSERT INTO club_instagram_rules(title,keywords,reply,enabled,position) VALUES(?,?,?,?,?)').bind(title,keys.join(', '),reply,input.enabled?1:0,t.p+1).run();return ok({});
}
const ADMIN_ONLY=new Set(['check','subscribe','auto','rule_save','rule_delete','rule_up']);
// GET views: list (default), chat, rules, setup. POST actions below. The reception reads and replies; only the admin configures.
export async function instagramAdmin(env,method,input={},actor={},now=Date.now(),fetcher=(...a)=>fetch(...a)){
 const admin=actor.role==='admin',db=env.DB;
 if(method==='GET')return ['setup','popy'].includes(input.view)&&!admin?fail(403,'NAO_AUTORIZADO'):view(env,input,admin,now);
 const popy=String(input.action||'').startsWith('popy_');
 if((popy||ADMIN_ONLY.has(input.action))&&!admin)return fail(403,'NAO_AUTORIZADO');
 await ensureInstagram(db);
 if(popy){const r=await popyAction(env,input,actor,now,fetcher);return r.error?fail(400,r.error,r.detail):ok(r)}
 if(['check','subscribe'].includes(input.action)){
  if(!env.IG_BIKE_TOKEN)return fail(409,'FALTA_TOKEN');
  const check=input.action==='check',r=await graph(env,`/${BIKE_ID}${check?'?fields=username':'/subscribed_apps'}`,check?null:{subscribed_fields:'messages'},fetcher);
  return r.error?fail(502,r.error,r.detail):r.data.success===false?fail(502,'META_RECUSOU'):ok({username:r.data.username||null});
 }
 if(input.action==='auto'){await mark(db,'auto',input.on?now:0);await mark(db,'changed',now);return ok({auto:!!input.on})}
 if(String(input.action||'').startsWith('rule_'))return ruleAction(db,input);
 if(input.action==='simulate'){
  const rule=matchRule(String(input.text||''),(await db.prepare('SELECT id,title,keywords,reply FROM club_instagram_rules WHERE enabled=1 ORDER BY position').all()).results);
  return ok({title:rule?.title||null,parts:rule?splitReply(rule.reply,MAX_BYTES):[]});
 }
 const contact=String(input.contact||'');if(!/^\d{1,30}$/.test(contact))return fail(400,'CONTATO_INVALIDO');
 if(input.action==='read'){await db.prepare('UPDATE club_instagram_contacts SET unread=0 WHERE contact_id=?').bind(contact).run();return ok({})}
 if(input.action==='done'){await db.prepare('UPDATE club_instagram_contacts SET waiting=0,unread=0,auto_error=NULL WHERE contact_id=?').bind(contact).run();await mark(db,'changed',now);return ok({})}
 if(input.action==='suggest'){const r=await popySuggest(env,contact,!!input.force,now,fetcher);return r.error?fail(409,r.error,r.detail):ok(r)}
 if(input.action!=='send')return fail(400,'ACAO_INVALIDA');
 if(!env.IG_BIKE_TOKEN)return fail(409,'FALTA_TOKEN');
 const text=String(input.text||'').trim();if(!text)return fail(400,'MENSAGEM_VAZIA');
 if(new TextEncoder().encode(text).length>MAX_BYTES)return fail(400,'MENSAGEM_LONGA');
 const c=await db.prepare('SELECT last_in_at FROM club_instagram_contacts WHERE contact_id=?').bind(contact).first();
 if(!c?.last_in_at)return fail(409,'SEM_MENSAGEM_RECEBIDA');
 if(now-c.last_in_at>=WINDOW_MS)return fail(409,'PRAZO_24H');
 const r=await deliver(env,contact,text,String(actor.name||'Equipe').slice(0,80),true,now,fetcher);
 if(!r.error)await popyLearn(db,contact,text,!!input.popy,now).catch(e=>console.error('POPY_LEARN',String(e?.message||e)));
 return r.error?fail(502,r.error==='META_SEM_RESPOSTA'?'ENVIO_INCERTO':r.error,r.detail):ok({saved:r.saved});
}
