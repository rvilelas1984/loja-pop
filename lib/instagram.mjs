// Instagram Direct (connection test, Bike Pop only): receives messages from Meta's webhook and replies inside the 24 h window.
// Worker secrets: IG_BIKE_TOKEN (system user token), IG_APP_SECRET (signs the webhook), IG_VERIFY_TOKEN (webhook check).
// D1 cost: 1 insert per message; the admin page reads at most 50 messages through the created_at index. No cron.
export const GRAPH='https://graph.facebook.com/v24.0';
export const BIKE_ID='17841464759692545'; // @studiobikepop (public account id)
export const WINDOW_MS=24*3600000,KEEP_DAYS=90,MAX_BYTES=1000,MAX_BODY=262144;
const fail=(status,error,detail)=>({status,body:{ok:false,error,...(detail?{detail}:{})}});
const ok=body=>({status:200,body:{ok:true,...body}});
let ready=false,lastRejection=0;
export function resetInstagramForTests(){ready=false;lastRejection=0}
export async function ensureInstagram(db){
 if(ready)return;
 await db.prepare(`CREATE TABLE IF NOT EXISTS club_instagram_messages(mid TEXT PRIMARY KEY,contact_id TEXT NOT NULL,
  direction TEXT NOT NULL,body TEXT,attachment TEXT,actor TEXT,created_at INTEGER NOT NULL)`).run();
 await db.prepare('CREATE INDEX IF NOT EXISTS idx_instagram_time ON club_instagram_messages(created_at)').run();
 await db.prepare('CREATE INDEX IF NOT EXISTS idx_instagram_contact ON club_instagram_messages(contact_id,direction,created_at)').run();
 await db.prepare('CREATE TABLE IF NOT EXISTS club_instagram_state(name TEXT PRIMARY KEY,at INTEGER NOT NULL)').run();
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
const save=(db,m,actor=null)=>db.prepare(`INSERT INTO club_instagram_messages(mid,contact_id,direction,body,attachment,actor,created_at) VALUES(?,?,?,?,?,?,?)
 ON CONFLICT(mid) DO UPDATE SET actor=COALESCE(excluded.actor,actor)`).bind(m.mid,m.contact,m.direction,m.text,m.attachment,actor,m.at).run();

export async function instagramWebhook(env,request,now=Date.now()){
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
 for(const m of parseMessages(data)){
  if(m.deleted)await env.DB.prepare('DELETE FROM club_instagram_messages WHERE mid=?').bind(m.mid).run();
  else await save(env.DB,{...m,at:m.at||now});
 }
 await mark(env.DB,'received',now);
 return text('EVENT_RECEIVED');
}

async function graph(env,path,body,fetcher){
 let r;try{r=await fetcher(GRAPH+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+env.IG_BIKE_TOKEN,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)})}
 catch{return {error:'META_SEM_RESPOSTA'}}
 const d=await r.json().catch(()=>null);
 if(!r.ok||d?.error)return {error:'META_RECUSOU',detail:`${d?.error?.message||'HTTP '+r.status}${d?.error?.code?` (código ${d.error.code}${d.error.error_subcode?'/'+d.error.error_subcode:''})`:''}`.slice(0,400)};
 return {data:d||{}};
}
async function status(env,now){
 await ensureInstagram(env.DB);
 await env.DB.prepare('DELETE FROM club_instagram_messages WHERE created_at<?').bind(now-KEEP_DAYS*86400000).run();
 const marks=Object.fromEntries((await env.DB.prepare('SELECT name,at FROM club_instagram_state').all()).results.map(r=>[r.name,r.at]));
 const rows=(await env.DB.prepare('SELECT mid,contact_id,direction,body,attachment,actor,created_at FROM club_instagram_messages ORDER BY created_at DESC LIMIT 50').all()).results;
 return ok({secrets:{token:!!env.IG_BIKE_TOKEN,app:!!env.IG_APP_SECRET,verify:!!env.IG_VERIFY_TOKEN},receivedAt:marks.received||null,rejectedAt:marks.rejected||null,now,windowMs:WINDOW_MS,messages:rows});
}
// Admin actions: check (reads the account), subscribe (turns on delivery) and send (reply only).
export async function instagramAdmin(env,method,input={},actor='',now=Date.now(),fetcher=(...a)=>fetch(...a)){
 if(method==='GET')return status(env,now);
 if(!env.IG_BIKE_TOKEN)return fail(409,'FALTA_TOKEN');
 if(input.action==='check'){
  const r=await graph(env,`/${BIKE_ID}?fields=username`,null,fetcher);
  return r.error?fail(502,r.error,r.detail):ok({username:r.data.username||null});
 }
 if(input.action==='subscribe'){
  const r=await graph(env,`/${BIKE_ID}/subscribed_apps`,{subscribed_fields:'messages'},fetcher);
  return r.error?fail(502,r.error,r.detail):r.data.success===false?fail(502,'META_RECUSOU'):ok({});
 }
 if(input.action!=='send')return fail(400,'ACAO_INVALIDA');
 const contact=String(input.contact||''),text=String(input.text||'').trim();
 if(!/^\d{1,30}$/.test(contact))return fail(400,'CONTATO_INVALIDO');
 if(!text)return fail(400,'MENSAGEM_VAZIA');
 if(new TextEncoder().encode(text).length>MAX_BYTES)return fail(400,'MENSAGEM_LONGA');
 await ensureInstagram(env.DB);
 const last=await env.DB.prepare("SELECT created_at FROM club_instagram_messages WHERE contact_id=? AND direction='in' ORDER BY created_at DESC LIMIT 1").bind(contact).first();
 if(!last)return fail(409,'SEM_MENSAGEM_RECEBIDA');
 if(now-last.created_at>=WINDOW_MS)return fail(409,'PRAZO_24H');
 const r=await graph(env,`/${BIKE_ID}/messages`,{recipient:{id:contact},message:{text}},fetcher);
 if(r.error)return fail(502,r.error==='META_SEM_RESPOSTA'?'ENVIO_INCERTO':r.error,r.detail);
 // Already delivered: a failure to record must not invite a second send.
 try{await save(env.DB,{mid:String(r.data.message_id||'local-'+crypto.randomUUID()),contact,direction:'out',text,attachment:null,at:now},String(actor).slice(0,80)||null)}
 catch(e){console.error('INSTAGRAM_SAVE_FAILED',String(e?.message||e));return ok({saved:false})}
 return ok({saved:true});
}
