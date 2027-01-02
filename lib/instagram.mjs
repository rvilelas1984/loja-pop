// Instagram Direct (Bike Pop): WhatsApp-style inbox, replies inside Meta's 24 h window and keyword auto-replies.
// Worker secrets: IG_BIKE_TOKEN (system user token), IG_APP_SECRET (signs the webhook), IG_VERIFY_TOKEN (webhook check).
// D1 cost: a received message = a few indexed rows; an idle open inbox reads 1 row per check; the list reads at most
// 40 contacts and a conversation at most 60 messages, always by index. The purge runs once a day on use. Follow-ups: every 5 minutes, one search in an index of the
// few conversations that have one scheduled.
import {FOLLOW_DEFAULT,FOLLOW_SEED,BOOKED,nextFollow,awake,inWindow,NUDGE_DEFAULT,NUDGE_SEED,hookLines,hookTexts} from './instagram-follow.mjs';
import {planReply,greeting,fillText,closingText,onlyThanks,CLOSING,CLOSING_GYM,spToday,keywordList,buttonList,MAX_BUTTONS,BUTTON_LEN,SEED_RULES,FLOW_SEED,BOOK_WORDS,LOST} from './instagram-rules.mjs';
import {isOn as commentsOn,ensureComments,parseComments,commentReply,commentsView,commentsAction} from './instagram-comments.mjs';
import {ensure as ensurePopy,popyForChat,popyOpenQuestions,popySuggest,popyLearn,popyPurge,popyView,popyAction} from './popy.mjs';
import {ensureTakeover,popyActive,popyHook,HOOK_ACTOR,HOOK_WAIT,takeOf,takeState,onlyHello,popyIncoming,popyTick,popyTake,popyOne,popyScript,introSave,introOf,TEAM_ANSWERED} from './popy-takeover.mjs';
import {seedGym,seedGymComments,seedGymClasses,GYM_NUDGE} from './gym-knowledge.mjs';
import {gymWebhook} from './instagram-gym.mjs';
import {openTask} from './instagram-tasks.mjs';
import {ensureImages,allImages,liveImages,flowImages,usedImage,imagesAction,idList,imageLabel,sentFile,IMAGE_BASE,MAX_FLOW_IMAGES} from './instagram-images.mjs';
export const GRAPH='https://graph.facebook.com/v24.0';
export const BIKE_ID='17841464759692545'; // @studiobikepop (public account id)
export const WINDOW_MS=24*3600000,KEEP_DAYS=90,MAX_BYTES=1000,MAX_BODY=262144,LIST=40,CHAT=60;
export const HUMAN_PAUSE_MS=12*3600000,REPEAT_MS=24*3600000,FRESH_MS=30*60000,SENDING_MS=60000,NEW_TALK_MS=30*86400000;
const H1=3600000;
const fail=(status,error,detail)=>({status,body:{ok:false,error,...(detail?{detail}:{})}});
const ok=body=>({status:200,body:{ok:true,...body}});
// One setup per unit: the Gym Pop runs over its own tables (instagram-gym.mjs), without the texts of the Bike Pop.
let ready={},lastRejection=0;
const unitOf=db=>db.gym?'gym':'bike',accountOf=env=>env.IG_ACCOUNT_ID||BIKE_ID;
export function resetInstagramForTests(){ready={};lastRejection=0}
export async function ensureInstagram(db){
 const unit=unitOf(db),seeds=x=>db.gym?[]:x;if(ready[unit])return;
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
  for(const r of seeds(SEED_RULES))await db.prepare('INSERT OR IGNORE INTO club_instagram_rules(id,title,keywords,reply,enabled,position) VALUES(?,?,?,?,?,?)').bind(r.id,r.title,r.keywords,r.reply,r.enabled?1:0,r.id).run();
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
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='flows'").first()){
  for(const c of ["kind TEXT NOT NULL DEFAULT ''","ask TEXT","buttons TEXT","valid_until TEXT"])await run('ALTER TABLE club_instagram_rules ADD COLUMN '+c).catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
  for(const f of seeds(FLOW_SEED)){
   const old=f.old&&SEED_RULES.find(r=>r.title===f.old);
   if(old){const r=await db.prepare('UPDATE club_instagram_rules SET title=?,keywords=?,reply=?,buttons=?,valid_until=?,enabled=1 WHERE title=? AND reply=? AND enabled=0').bind(f.title,f.keywords,f.reply,f.buttons,f.valid_until||null,old.title,old.reply).run();if(r.meta?.changes)continue}
   await db.prepare(`INSERT INTO club_instagram_rules(title,keywords,reply,enabled,position,kind,ask,buttons,valid_until)
    SELECT ?,?,?,1,COALESCE((SELECT MAX(position) FROM club_instagram_rules),0)+1,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM club_instagram_rules WHERE title=?)`).bind(f.title,f.keywords,f.reply,f.kind||'',f.ask||null,f.buttons,f.valid_until||null,f.title).run();
  }
  await mark(db,'flows',Date.now()); // Last, so an interrupted upgrade starts over.
 }
 // Robot of one conversation: 0 follows the general switch, 1 switched on here, -1 switched off here.
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='robot'").first()){
  await run('ALTER TABLE club_instagram_contacts ADD COLUMN robot INTEGER NOT NULL DEFAULT 0').catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
  await mark(db,'robot',Date.now());
 }
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='follow'").first()){
  const add=(t,c)=>run(`ALTER TABLE ${t} ADD COLUMN ${c}`).catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
  for(const c of ['follow_at INTEGER NOT NULL DEFAULT 0','follow_step INTEGER NOT NULL DEFAULT 0','follow_rule INTEGER NOT NULL DEFAULT 0','resolved INTEGER NOT NULL DEFAULT 0'])await add('club_instagram_contacts',c);
  for(const c of ['follow TEXT','follow_buttons TEXT','follow_off INTEGER NOT NULL DEFAULT 0'])await add('club_instagram_rules',c);
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_follow ON club_instagram_contacts(follow_at) WHERE follow_at>0');
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_resolved ON club_instagram_contacts(resolved,last_at)');
  await run(`CREATE TABLE IF NOT EXISTS club_instagram_follow(id INTEGER PRIMARY KEY,enabled INTEGER NOT NULL,minutes INTEGER NOT NULL,hours INTEGER NOT NULL,
   from_h INTEGER NOT NULL,to_h INTEGER NOT NULL,text1 TEXT NOT NULL,buttons1 TEXT NOT NULL,text2 TEXT NOT NULL,buttons2 TEXT NOT NULL)`);
  const f=FOLLOW_DEFAULT;await db.prepare('INSERT OR IGNORE INTO club_instagram_follow(id,enabled,minutes,hours,from_h,to_h,text1,buttons1,text2,buttons2) VALUES(1,?,?,?,?,?,?,?,?,?)').bind(f.enabled,f.minutes,f.hours,f.from_h,f.to_h,f.text1,f.buttons1,f.text2,f.buttons2).run();
  if(!db.gym)await db.prepare(`INSERT INTO club_instagram_rules(title,keywords,reply,enabled,position,buttons,follow_off) SELECT ?,?,?,1,COALESCE((SELECT MIN(position) FROM club_instagram_rules),1)-1,?,1
   WHERE NOT EXISTS(SELECT 1 FROM club_instagram_rules WHERE title=?)`).bind(BOOKED.title,BOOKED.keywords,BOOKED.reply,BOOKED.buttons,BOOKED.title).run();
  for(const s of seeds(FOLLOW_SEED))await db.prepare('UPDATE club_instagram_rules SET follow=?,follow_buttons=? WHERE title=? AND follow IS NULL').bind(s.follow,s.follow_buttons,s.title).run();
  await mark(db,'follow',Date.now());
 }
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='closing'").first()){
  await run('ALTER TABLE club_instagram_follow ADD COLUMN closing TEXT').catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
  await db.prepare('UPDATE club_instagram_follow SET closing=? WHERE id=1 AND closing IS NULL').bind(db.gym?CLOSING_GYM:CLOSING).run();
  await mark(db,'closing',Date.now());
 }
 // When the person last saw the conversation. Everything we sent until then was seen.
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='seen'").first()){
  await run('ALTER TABLE club_instagram_contacts ADD COLUMN seen_at INTEGER NOT NULL DEFAULT 0').catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
  await mark(db,'seen',Date.now());
 }
 await ensureComments(db);await ensureTakeover(db,mark);await ensureImages(db,mark);if(db.gym){await ensurePopy(db);await seedGym(db,mark);await seedGymComments(db,mark);await seedGymClasses(db,mark)}
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='nudge'").first())await ensureNudge(db,run);
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='lost'").first())await ensureLost(db,run);
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='popy_hook'").first()){
  await run('ALTER TABLE club_instagram_contacts ADD COLUMN hook_at INTEGER NOT NULL DEFAULT 0').catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
  await run('CREATE INDEX IF NOT EXISTS idx_instagram_hook ON club_instagram_contacts(hook_at) WHERE hook_at>0');await mark(db,'popy_hook',Date.now());
 }
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='hooks'").first()){
  // Several texts for each hook. One that the admin already changed stays as it is.
  for(const x of db.gym?GYM_NUDGE:NUDGE_SEED)await db.prepare('UPDATE club_instagram_rules SET seen_text=? WHERE title=? AND seen_text=?').bind(hookTexts(x),x.title,x.text).run();
  await db.prepare('UPDATE club_instagram_follow SET seen_text=? WHERE id=1 AND seen_text=?').bind(hookTexts(NUDGE_DEFAULT),NUDGE_DEFAULT.seen_text).run();await mark(db,'hooks',Date.now());
 }
 ready[unit]=true;
}
async function ensureLost(db,run){
 for(const c of ['lost_text TEXT','lost_buttons TEXT'])await run('ALTER TABLE club_instagram_follow ADD COLUMN '+c).catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
 await db.prepare('UPDATE club_instagram_follow SET lost_text=?,lost_buttons=? WHERE id=1 AND lost_text IS NULL').bind(LOST.text,LOST.buttons).run();
 const r=await db.prepare("SELECT id,keywords FROM club_instagram_rules WHERE title='Aula experimental' AND kind=''").first();
 if(r)await db.prepare('UPDATE club_instagram_rules SET keywords=? WHERE id=?').bind(keywordList(r.keywords+', '+BOOK_WORDS).slice(0,40).join(', '),r.id).run();
 await mark(db,'lost',Date.now());
}
async function ensureNudge(db,run){
 const add=(t,c)=>run(`ALTER TABLE ${t} ADD COLUMN ${c}`).catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e}),n=NUDGE_DEFAULT;
 await add('club_instagram_contacts','hooked_in INTEGER NOT NULL DEFAULT 0');
 for(const c of ['seen_text TEXT','seen_buttons TEXT'])await add('club_instagram_rules',c);
 for(const c of ['seen_on INTEGER','seen_text TEXT','seen_buttons TEXT'])await add('club_instagram_follow',c);
 await db.prepare('UPDATE club_instagram_follow SET seen_on=?,seen_text=?,seen_buttons=? WHERE id=1 AND seen_text IS NULL').bind(n.seen_on,n.seen_text,n.seen_buttons).run();
 for(const x of db.gym?GYM_NUDGE:NUDGE_SEED)await db.prepare('UPDATE club_instagram_rules SET seen_text=?,seen_buttons=? WHERE title=? AND seen_text IS NULL').bind(x.text,x.buttons,x.title).run();
 await mark(db,'nudge',Date.now()); // Last, so an interrupted upgrade starts over.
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
// Read receipts (messaging_seen). By time, not by message: Meta's id of our own message is not always the one we stored.
export function parseSeen(data,accountId=BIKE_ID){
 if(data?.object!=='instagram'||!Array.isArray(data.entry))return [];
 return data.entry.flatMap(e=>[...(Array.isArray(e?.messaging)?e.messaging:[]),...(Array.isArray(e?.changes)?e.changes.filter(c=>c?.field==='messaging_seen').map(c=>c.value):[])])
  .filter(e=>e?.read&&String(e.recipient?.id||'')===accountId&&e.sender?.id&&String(e.sender.id)!==accountId)
  .map(e=>{let at=Number(e.timestamp);if(at>0&&at<1e12)at*=1000;return {contact:String(e.sender.id),at:at>0?at:null}});
}
export const seenFailed=e=>{console.error('INSTAGRAM_SEEN',String(e?.message||e));return 0}; // Never stops a message from being received.
export async function receiveSeen(env,data,now,ctx,fetcher){
 const db=env.DB,list=parseSeen(data,accountOf(env));
 for(const s of list){
  const at=Math.min(s.at||now,now),c=await db.prepare('SELECT last_at,last_dir,seen_at FROM club_instagram_contacts WHERE contact_id=?').bind(s.contact).first();
  if(!c||c.seen_at>=at||c.last_dir==='out'&&c.seen_at>=c.last_at)continue;
  // Stored even before our message is: the receipt may arrive while it is still being recorded.
  await db.prepare('UPDATE club_instagram_contacts SET seen_at=? WHERE contact_id=? AND seen_at<?').bind(at,s.contact,at).run();
  if(c.last_dir==='out'&&at>=c.last_at){await mark(db,'seen_last',now);await mark(db,'changed',now);ctx?.waitUntil(hookSafe(env,s.contact,now,fetcher))}
 }
 return list.length;
}
const LABEL={image:'📷 Foto',video:'🎬 Vídeo',audio:'🎤 Áudio',share:'🔗 Publicação compartilhada',ig_reel:'🎬 Reel',reel:'🎬 Reel',story_mention:'⭐ Marcou vocês no story'};
const preview=m=>(m.text||LABEL[m.attachment]||(m.attachment?'📎 Anexo':'Mensagem')).slice(0,120);
// Returns true only the first time a message arrives (Meta repeats deliveries).
async function saveIn(db,m){
 const r=await db.prepare("INSERT OR IGNORE INTO club_instagram_messages(mid,contact_id,direction,body,attachment,created_at) VALUES(?,?,'in',?,?,?)").bind(m.mid,m.contact,m.text,m.attachment,m.at).run();
 if(!r.meta?.changes)return false;
 if(onlyThanks(m.text)){
  const k=await db.prepare("UPDATE club_instagram_contacts SET last_at=?,last_in_at=MAX(last_in_at,?),last_mid=?,last_text=?,last_dir='in',follow_at=0,follow_step=0 WHERE contact_id=? AND resolved=1").bind(m.at,m.at,m.mid,preview(m),m.contact).run();
  if(k.meta?.changes)return true;
 }
 await db.prepare(`INSERT INTO club_instagram_contacts(contact_id,last_at,last_in_at,last_mid,last_text,last_dir,unread,waiting) VALUES(?,?,?,?,?,'in',1,1)
  ON CONFLICT(contact_id) DO UPDATE SET last_at=excluded.last_at,last_in_at=MAX(last_in_at,excluded.last_in_at),last_mid=excluded.last_mid,last_text=excluded.last_text,last_dir='in',unread=unread+1,waiting=1,resolved=0,follow_at=0,follow_step=0`)
  .bind(m.contact,m.at,m.at,m.mid,preview(m)).run();
 return true;
}
// Echo of something sent by the account. Meta's echo of our own reply carries another id, so it is matched by text.
async function saveEcho(db,m,now){
 const c=await db.prepare('SELECT sending_until FROM club_instagram_contacts WHERE contact_id=?').bind(m.contact).first(),ours=!!c&&c.sending_until>now;
 const r=await db.prepare(`INSERT OR IGNORE INTO club_instagram_messages(mid,contact_id,direction,body,attachment,created_at) SELECT ?,?,'out',?,?,?
  WHERE NOT EXISTS(SELECT 1 FROM club_instagram_messages WHERE contact_id=? AND direction='out' AND created_at>? AND actor IS NOT NULL AND (body=? OR ? AND attachment LIKE 'img:%'))`)
  .bind(m.mid,m.contact,m.text,m.attachment,m.at,m.contact,m.at-120000,m.text,m.attachment==='image'&&!m.text?1:0).run();
 if(!r.meta?.changes||ours)return;
 await db.prepare(`INSERT INTO club_instagram_contacts(contact_id,last_at,last_mid,last_text,last_dir,human_at) VALUES(?,?,?,?,'out',?)
  ON CONFLICT(contact_id) DO UPDATE SET last_at=excluded.last_at,last_mid=excluded.last_mid,last_text=excluded.last_text,last_dir='out',human_at=excluded.human_at,robot=MIN(robot,0),${TEAM_ANSWERED},waiting=0,unread=0,follow_at=0,follow_step=0`)
  .bind(m.contact,m.at,m.mid,preview(m),m.at).run();
}
// Sends one text, or one image of the library, and records it. The echo may arrive before this returns: sending_until marks it as ours.
async function deliver(env,contact,text,actor,human,now,fetcher,buttons=[],image=null){
 if(image)text=imageLabel(image);
 await env.DB.prepare('UPDATE club_instagram_contacts SET sending_until=? WHERE contact_id=?').bind(now+SENDING_MS,contact).run();
 const send=message=>graph(env,`/${accountOf(env)}/messages`,{recipient:{id:contact},message},fetcher);
 let r=await send(image?{attachment:{type:'image',payload:{url:IMAGE_BASE+image.file}}}:{text,...(buttons.length?{quick_replies:buttons.map(b=>({content_type:'text',title:b,payload:b}))}:{})});
 if(buttons.length&&r.error==='META_RECUSOU')r=await send({text}); // Without the buttons rather than no answer.
 if(r.error)return r;
 // Already delivered: a failure to record must not invite a second send.
 try{
  const mid=String(r.data.message_id||'local-'+crypto.randomUUID());
  await env.DB.prepare("DELETE FROM club_instagram_messages WHERE contact_id=? AND direction='out' AND created_at>? AND actor IS NULL AND (body=? OR ? AND body IS NULL AND attachment='image')").bind(contact,now-5000,text,image?1:0).run();
  await env.DB.prepare(`INSERT INTO club_instagram_messages(mid,contact_id,direction,body,attachment,actor,created_at) VALUES(?,?,'out',?,?,?,?)
   ON CONFLICT(mid) DO UPDATE SET actor=excluded.actor,body=excluded.body,attachment=excluded.attachment`).bind(mid,contact,text,image?'img:'+image.file:null,actor,now).run();
  if(image)await usedImage(env.DB,image.id);
  await env.DB.prepare(`UPDATE club_instagram_contacts SET last_at=?,last_mid=?,last_text=?,last_dir='out',sending_until=${Number(now)+10000}${human?',waiting=0,unread=0,auto_error=NULL,follow_at=0,follow_step=0,robot=MIN(robot,0),'+TEAM_ANSWERED+',human_at='+Number(now):''} WHERE contact_id=?`).bind(now,mid,text.slice(0,120),contact).run();
  await mark(env.DB,'changed',now);
 }catch(e){console.error('INSTAGRAM_SAVE_FAILED',String(e?.message||e));return {saved:false}}
 return {saved:true};
}
// Automatic flows: welcome on the first message of a conversation (30 days without talking) and flows by keyword. Quiet when switched off, when a person of the team answered in the last 12 h, when the same
// answer already went to this contact in the last 24 h, and for late deliveries.
const robotOn=(c,auto,now)=>c?.robot===1||c?.robot===0&&auto&&!(c.human_at>now-HUMAN_PAUSE_MS);
export async function autoReply(env,m,now,fetcher,known=false,brain=false){
 const db=env.DB;if(!env.IG_BIKE_TOKEN||now-m.at>FRESH_MS||!m.text&&!['image','video','audio'].includes(m.attachment))return null;
 const c=await db.prepare('SELECT human_at,robot,last_in_at FROM club_instagram_contacts WHERE contact_id=?').bind(m.contact).first();
 if(!robotOn(c,await autoOn(db),now))return null;
 const first=!known&&!await db.prepare('SELECT 1 FROM club_instagram_messages WHERE contact_id=? AND created_at>? AND mid<>? LIMIT 1').bind(m.contact,m.at-NEW_TALK_MS,m.mid).first();
 const plan=planReply(m.text,await activeRules(db),first||!brain&&!known&&!!m.text&&onlyHello(m.text),now,MAX_BYTES),claimed=new Set();
 // A question in the first message: Popy answers it, rather than the generic welcome.
 if(brain&&plan.welcome&&!plan.flow&&m.text&&!onlyHello(m.text))return null;
 for(const r of [plan.welcome,plan.flow])if(r&&(await db.prepare('INSERT INTO club_instagram_auto(contact_id,rule_id,at) VALUES(?,?,?) ON CONFLICT(contact_id,rule_id) DO UPDATE SET at=excluded.at WHERE at<=?').bind(m.contact,r.id,now,now-REPEAT_MS).run()).meta?.changes)claimed.add(r.id);
 const steps=plan.steps.filter(s=>claimed.has(s.rule.id)),done=new Set();let sent=0,pics=claimed.has(plan.flow?.id)?await flowImages(db,plan.flow,now):[],lost=null;
 for(const s of steps){
  // The images go before the text of their flow, which ends with the buttons. Without one of them, the text still goes.
  if(s.rule===plan.flow){for(const i of pics){const r=await deliver(env,m.contact,'','🤖 '+s.rule.title,false,now+sent,fetcher,[],i);if(r.error)lost=`Imagem “${i.title}”: ${r.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300);else sent++}pics=[]}
  const r=await deliver(env,m.contact,s.text,'🤖 '+s.rule.title,false,now+sent,fetcher,s.buttons);
  if(r.error){
   await db.prepare('UPDATE club_instagram_contacts SET auto_error=? WHERE contact_id=?').bind(`${s.rule.title}: ${r.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300),m.contact).run();
   if(r.error==='META_RECUSOU')for(const id of claimed)if(!done.has(id))await db.prepare('DELETE FROM club_instagram_auto WHERE contact_id=? AND rule_id=?').bind(m.contact,id).run();
   await mark(db,'changed',now);return {sent,error:r.error};
  }
  sent++;done.add(s.rule.id);
 }
 if(lost)await db.prepare('UPDATE club_instagram_contacts SET auto_error=? WHERE contact_id=?').bind(lost,m.contact).run();
 for(const id of done)await db.prepare('UPDATE club_instagram_rules SET uses=uses+1 WHERE id=?').bind(id).run();
 // Asked for a person: the robot leaves the conversation to the team.
 if(plan.flow?.kind==='team'&&done.has(plan.flow.id)){await db.prepare('UPDATE club_instagram_contacts SET human_at=?,robot=0,popy=-2,popy_at=0,popy_note=? WHERE contact_id=?').bind(now,'Pediu para falar com a equipe.',m.contact).run();await openTask(db,m.contact,'Pediu para falar com a equipe.',false,now)}
 else{const r=plan.flow||plan.welcome;if(sent&&r&&!r.follow_off){await schedule(db,m.contact,now,c.last_in_at,r.id);const h=await hookSafe(env,m.contact,now+sent,fetcher);sent+=h.sent}} // With the chat open, the receipt comes before the follow-up is stored.
 return {sent};
}
// The robot is on and no flow answered: says that the message arrived, once a day, and always calls the team with a task.
const MEDIA_IN={image:'uma foto',video:'um vídeo',audio:'um áudio'};
async function lost(env,m,now,fetcher){
 const db=env.DB;if(!env.IG_BIKE_TOKEN||now-m.at>FRESH_MS||!m.text&&!MEDIA_IN[m.attachment]||m.text&&onlyThanks(m.text))return;
 const wait=env.POPY_WAIT_MS??5000;if(wait)await new Promise(r=>setTimeout(r,wait)); // People split one sentence in several messages.
 const c=await db.prepare('SELECT human_at,robot,popy,last_in_at,last_dir FROM club_instagram_contacts WHERE contact_id=?').bind(m.contact).first();
 if(!robotOn(c,await autoOn(db),now)||c.last_dir!=='in')return; // Somebody, or a flow, answered meanwhile.
 if(c.last_in_at>m.at){const later=(await db.prepare("SELECT body FROM club_instagram_messages WHERE contact_id=? AND direction='in' AND created_at>? LIMIT 5").bind(m.contact,m.at).all()).results;if(later.some(x=>x.body&&!onlyThanks(x.body)))return} // The last one answers for all.
 if(!m.text||!onlyHello(m.text)){
  const note=m.text?`O robô não soube responder: “${[...m.text].slice(0,200).join('')}”`:`Enviou ${MEDIA_IN[m.attachment]}.`;
  await db.prepare('UPDATE club_instagram_contacts SET popy_note=?,waiting=1 WHERE contact_id=?').bind(note,m.contact).run();await openTask(db,m.contact,note,false,now);
 }
 if((await db.prepare('INSERT INTO club_instagram_auto(contact_id,rule_id,at) VALUES(?,-900,?) ON CONFLICT(contact_id,rule_id) DO UPDATE SET at=excluded.at WHERE at<=?').bind(m.contact,now,now-REPEAT_MS).run()).meta?.changes){
  const f=await db.prepare('SELECT lost_text,lost_buttons FROM club_instagram_follow WHERE id=1').first(),r=await deliver(env,m.contact,fillText(f.lost_text,now),'🤖 Recebido',false,now,fetcher,buttonList(f.lost_buttons));
  if(r.error)await db.prepare('UPDATE club_instagram_contacts SET auto_error=? WHERE contact_id=?').bind(`Recebido: ${r.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300),m.contact).run();
 }
 await mark(db,'changed',now);
}
// A received message: the flows first and, where Popy took over, she answers what they did not.
async function answer(env,m,now,fetcher){
 const db=env.DB,c=await db.prepare('SELECT popy,human_at FROM club_instagram_contacts WHERE contact_id=?').bind(m.contact).first(),brain=popyActive(c,await takeState(db,now));
 const a=await autoReply(env,m,now,fetcher,false,brain);if(!brain){if(!a?.sent&&!a?.error)await lost(env,m,now,fetcher);return}
 if(a?.sent||a?.error)await db.prepare('UPDATE club_instagram_contacts SET popy_at=0 WHERE contact_id=? AND popy_at>0').bind(m.contact).run();
 else await popyIncoming(env,m,now,fetcher,IO);
}
const closing=async db=>(await db.prepare('SELECT closing FROM club_instagram_follow WHERE id=1').first())?.closing||'';
const followConfig=db=>db.prepare('SELECT enabled,minutes,hours,from_h,to_h,text1,buttons1,text2,buttons2,seen_on,seen_text,seen_buttons FROM club_instagram_follow WHERE id=1').first();
// Only while the customer has not written again since what is being answered.
async function schedule(db,contact,now,lastIn,rule){
 const cfg=await followConfig(db);if(!cfg?.enabled)return 0;
 const n=nextFollow(1,now,lastIn,cfg);if(!n.at)return 0;
 await db.prepare("UPDATE club_instagram_contacts SET follow_at=?,follow_step=?,follow_rule=? WHERE contact_id=? AND last_in_at=? AND last_dir='out'").bind(n.at,n.step,rule,contact,lastIn).run();
 await mark(db,'changed',now);
 return n.at;
}
// What the person was talking about: the flow being followed, the last one that answered or the one their last words ask for.
async function subject(db,c,now){
 const rules=(await activeRules(db)).filter(r=>!(r.valid_until&&r.valid_until<spToday(now))),by=id=>rules.find(r=>r.id===id);if(c.follow_rule)return by(c.follow_rule);
 const a=await db.prepare("SELECT a.rule_id FROM club_instagram_auto a JOIN club_instagram_rules r ON r.id=a.rule_id WHERE a.contact_id=? AND a.rule_id>0 AND a.at>? AND r.kind='' AND r.follow_off=0 ORDER BY a.at DESC LIMIT 1").bind(c.contact_id,now-WINDOW_MS).first();if(a)return by(a.rule_id);
 const m=await db.prepare("SELECT body FROM club_instagram_messages WHERE contact_id=? AND direction='in' AND body<>'' ORDER BY created_at DESC LIMIT 1").bind(c.contact_id).first();
 const f=m?planReply(m.body,rules,false,now,MAX_BYTES).flow:null;return f?.kind===''?f:undefined;
}
// Seen and not answered: a hook about that subject goes at once. One hook for each message of the customer, however many
// receipts arrive, at most once a day for each subject. The text is drawn among those of the flow that this person never got. Only where a follow-up is pending, so all that stops the follow-up stops it too; the other questions still go.
export async function hook(env,contact,now,fetcher,due=false){
 const db=env.DB,start=Date.now(),c=await db.prepare('SELECT contact_id,last_at,last_in_at,last_dir,seen_at,human_at,robot,popy,follow_at,follow_step,follow_rule,hooked_in FROM club_instagram_contacts WHERE contact_id=?').bind(contact).first();
 if(!env.IG_BIKE_TOKEN||!c?.follow_at||c.last_dir!=='out'||c.seen_at<c.last_at||c.hooked_in===c.last_in_at||!inWindow(now,c.last_in_at))return {sent:0};
 const cfg=await followConfig(db);if(!cfg?.enabled||!cfg.seen_on)return {sent:0};
 const brain=popyActive(c,await takeState(db,now)),on=robotOn(c,await autoOn(db),now);if(!brain&&!on)return {sent:0};
 if(brain){
  // Where Popy answers she writes the hook. After a message of hers the person is usually typing: she waits two minutes.
  const last=await db.prepare("SELECT actor FROM club_instagram_messages WHERE contact_id=? AND direction='out' ORDER BY created_at DESC LIMIT 1").bind(contact).first(),hers=!!last?.actor?.startsWith('🧠');
  if(hers&&!due){await db.prepare('UPDATE club_instagram_contacts SET hook_at=? WHERE contact_id=? AND last_at=?').bind(now+HOOK_WAIT,contact,c.last_at).run();return {sent:0}}
  const n=nextFollow(c.follow_step,now,c.last_in_at,cfg);
  if(!(await db.prepare("UPDATE club_instagram_contacts SET hooked_in=last_in_at,hook_at=0,follow_at=?,follow_step=? WHERE contact_id=? AND follow_at=? AND last_in_at=? AND last_at=? AND last_dir='out' AND hooked_in<>last_in_at").bind(n.at,n.step,contact,c.follow_at,c.last_in_at,c.last_at).run()).meta?.changes)return {sent:0};
  const r=await popyHook(env,contact,now,fetcher,due?35000:18000).catch(e=>{console.error('POPY_HOOK',String(e?.message||e));return {error:'POPY_ERRO'}}),t=now+Date.now()-start;
  // Nothing goes out if, while she was writing, anybody spoke or she was switched off.
  const x=await db.prepare('SELECT last_at,last_in_at,human_at,robot,popy FROM club_instagram_contacts WHERE contact_id=?').bind(contact).first();
  if(!x||x.last_at!==c.last_at||x.last_in_at!==c.last_in_at||x.human_at!==c.human_at||!popyActive(x,await takeState(db,t)))return {sent:0};
  if(r.text)return sendHook(env,contact,r.text,HOOK_ACTOR,t,fetcher,[]);
  if(r.skip||hers||!on)return {sent:0}; // She could not write it: after an answer of the robot, one of the ready hooks goes.
  const rule=await subject(db,c,now),text=await readyHook(db,contact,rule,cfg,now);return text?sendHook(env,contact,text,'🤖 Viu a mensagem',t,fetcher,buttonList(rule?.seen_text?rule.seen_buttons:cfg.seen_buttons)):{sent:0};
 }
 const rule=await subject(db,c,now),next=nextFollow(c.follow_step,now,c.last_in_at,cfg); // The next question counts from here, never right after the hook.
 const key=-1000-(rule?.id||0);if(await db.prepare('SELECT 1 FROM club_instagram_auto WHERE contact_id=? AND rule_id=? AND at>?').bind(contact,key,now-REPEAT_MS).first())return {sent:0};
 const text=await readyHook(db,contact,rule,cfg,now);if(!text)return {sent:0};
 const claim=await db.prepare("UPDATE club_instagram_contacts SET hooked_in=last_in_at,follow_at=?,follow_step=? WHERE contact_id=? AND follow_at=? AND last_in_at=? AND last_at=? AND last_dir='out' AND hooked_in<>last_in_at").bind(next.at,next.step,contact,c.follow_at,c.last_in_at,c.last_at).run();
 if(!claim.meta?.changes)return {sent:0};
 await db.prepare('INSERT INTO club_instagram_auto(contact_id,rule_id,at) VALUES(?,?,?) ON CONFLICT(contact_id,rule_id) DO UPDATE SET at=excluded.at').bind(contact,key,now).run();
 return sendHook(env,contact,text,'🤖 Viu a mensagem',now,fetcher,buttonList(rule?.seen_text?rule.seen_buttons:cfg.seen_buttons));
}
// One of the texts of that flow, or of the general ones, that this person never got.
async function readyHook(db,contact,rule,cfg,now){
 const plain=t=>t.replace(/Bom dia|Boa tarde|Boa noite/gi,'').trim(),got=new Set((await db.prepare("SELECT body FROM club_instagram_messages WHERE contact_id=? AND actor='🤖 Viu a mensagem'").bind(contact).all()).results.map(x=>plain(x.body||'')));
 const texts=hookLines(rule?.seen_text||cfg.seen_text).map(t=>fillText(t,now)).filter(t=>!got.has(plain(t)));return texts[Math.floor(Math.random()*texts.length)]||'';
}
async function sendHook(env,contact,text,actor,now,fetcher,buttons){
 const db=env.DB,r=await deliver(env,contact,text,actor,false,now,fetcher,buttons);
 if(r.error){await db.prepare('UPDATE club_instagram_contacts SET auto_error=? WHERE contact_id=?').bind(`Gancho: ${r.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300),contact).run();await mark(db,'changed',now)}
 return {sent:r.error?0:1};
}
// Worker cron, every minute: hooks of Popy whose two minutes are over. hook() checks again that the person is still quiet.
export async function instagramHookTick(env,now=Date.now(),fetcher=(...a)=>fetch(...a)){
 if(!env.IG_BIKE_TOKEN)return {sent:0};const db=env.DB;await ensureInstagram(db);let sent=0;
 for(const c of (await db.prepare('SELECT contact_id,hook_at FROM club_instagram_contacts WHERE hook_at>0 AND hook_at<=? ORDER BY hook_at LIMIT 10').bind(now).all()).results)
  if((await db.prepare('UPDATE club_instagram_contacts SET hook_at=0 WHERE contact_id=? AND hook_at=?').bind(c.contact_id,c.hook_at).run()).meta?.changes)sent+=(await hookSafe(env,c.contact_id,now,fetcher,true)).sent;
 return {sent};
}
const hookSafe=(...a)=>hook(...a).catch(e=>{console.error('INSTAGRAM_HOOK',String(e?.message||e));return {sent:0}});
// Worker cron. Each attempt is claimed before sending, so it never goes out twice, and goes at most once a day per person.
export async function instagramFollowTick(env,now=Date.now(),fetcher=(...a)=>fetch(...a)){
 if(!env.IG_BIKE_TOKEN)return {sent:0};
 const db=env.DB;await ensureInstagram(db);await popyTick(env,now,fetcher,IO);
 const due=(await db.prepare('SELECT contact_id,last_in_at,last_dir,human_at,robot,popy,follow_at,follow_step,follow_rule FROM club_instagram_contacts WHERE follow_at>0 AND follow_at<=? ORDER BY follow_at LIMIT 10').bind(now).all()).results;
 if(!due.length)return {sent:0};
 const cfg=await followConfig(db),auto=await autoOn(db),rules=await activeRules(db),take=await takeState(db,now);let sent=0;
 for(const c of due){
  const move=async n=>!!(await db.prepare('UPDATE club_instagram_contacts SET follow_at=?,follow_step=? WHERE contact_id=? AND follow_at=? AND last_in_at=?').bind(n.at,n.at?n.step:0,c.contact_id,c.follow_at,c.last_in_at).run()).meta?.changes;
  if(!cfg?.enabled||!robotOn(c,auto,now)&&!popyActive(c,take)||c.last_dir!=='out'||!inWindow(now,c.last_in_at)){await move({at:0});await mark(db,'changed',now);continue}
  const open=awake(now,cfg);if(open>now){await move(inWindow(open,c.last_in_at)?{at:open,step:c.follow_step}:{at:0});continue}
  if(!await move(c.follow_step===1?nextFollow(2,now,c.last_in_at,cfg):{at:0}))continue;
  const once=await db.prepare('INSERT INTO club_instagram_auto(contact_id,rule_id,at) VALUES(?,?,?) ON CONFLICT(contact_id,rule_id) DO UPDATE SET at=excluded.at WHERE at<=?').bind(c.contact_id,-c.follow_step,now,now-REPEAT_MS+H1).run();
  if(!once.meta?.changes)continue;
  const rule=rules.find(r=>r.id===c.follow_rule&&!(r.valid_until&&r.valid_until<spToday(now))),own=c.follow_step===1&&rule?.follow;
  const text=fillText(own||cfg['text'+c.follow_step],now),buttons=buttonList(own?rule.follow_buttons:cfg['buttons'+c.follow_step]);
  const r=await deliver(env,c.contact_id,text,'🤖 Acompanhamento '+c.follow_step,false,now,fetcher,buttons);
  if(r.error){await db.prepare('UPDATE club_instagram_contacts SET follow_at=0,follow_step=0,auto_error=? WHERE contact_id=?').bind(`Acompanhamento: ${r.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300),c.contact_id).run();await mark(db,'changed',now)}
  else sent++;
 }
 return {sent};
}
const autoOn=async db=>!!(await db.prepare("SELECT at FROM club_instagram_state WHERE name='auto'").first())?.at;
const RULE_COLS='id,title,keywords,reply,enabled,uses,kind,ask,buttons,valid_until,follow,follow_buttons,follow_off,images,seen_text,seen_buttons';
const activeRules=async db=>(await db.prepare(`SELECT ${RULE_COLS} FROM club_instagram_rules WHERE enabled=1 ORDER BY position`).all()).results;
// Name and @ of who wrote: one request per contact per week, and never blocks the conversation.
async function loadProfile(env,contact,now,fetcher){
 if(!env.IG_BIKE_TOKEN)return;
 const claim=await env.DB.prepare('UPDATE club_instagram_contacts SET profile_at=? WHERE contact_id=? AND profile_at<?').bind(now,contact,now-7*86400000).run();
 if(!claim.meta?.changes)return;
 const r=await graph(env,`/${contact}?fields=name,username`,null,fetcher);if(r.error){console.warn('INSTAGRAM_PROFILE',r.detail||r.error);return}
 await env.DB.prepare('UPDATE club_instagram_contacts SET name=?,username=? WHERE contact_id=?').bind(String(r.data.name||'').slice(0,120)||null,String(r.data.username||'').slice(0,60)||null,contact).run();
 await mark(env.DB,'changed',now);
}

// Stores and answers the messages of one account. Returns how many were of this account.
export async function receiveMessages(env,data,ctx,now,fetcher){
 const list=parseMessages(data,accountOf(env));
 for(const raw of list){
  const m={...raw,at:raw.at||now};
  if(m.deleted){
   await env.DB.prepare('DELETE FROM club_instagram_messages WHERE mid=?').bind(m.mid).run();
   await env.DB.prepare("UPDATE club_instagram_contacts SET last_text='Mensagem apagada' WHERE contact_id=? AND last_mid=?").bind(m.contact,m.mid).run();
  }else if(m.direction==='out')await saveEcho(env.DB,m,now);
  else if(await saveIn(env.DB,m))ctx.waitUntil(Promise.allSettled([answer(env,m,now,fetcher),loadProfile(env,m.contact,now,fetcher)])
   .then(rs=>rs.forEach(r=>{if(r.status==='rejected')console.error('INSTAGRAM_AFTER_RECEIVE',String(r.reason?.message||r.reason))})));
 }
 if(env.DB.gym&&list.length){await mark(env.DB,'received',now);await mark(env.DB,'changed',now)}
 return list.length;
}
// Only comments on posts of this account: one on a post of the Gym Pop must not get the text of the Bike Pop.
export function receiveComments(env,data,ctx,now,fetcher){
 const id=accountOf(env),list=parseComments({...data,entry:Array.isArray(data?.entry)?data.entry.filter(e=>String(e?.id||BIKE_ID)===id):[]},id);
 for(const c of list)ctx.waitUntil(commentReply(env,c,now,fetcher,ioOf(env)).catch(e=>console.error('INSTAGRAM_COMMENT',String(e?.message||e))));
 return list.length;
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
 const comments=receiveComments(env,data,ctx,now,fetcher),seen=await receiveSeen(env,data,now,ctx,fetcher).catch(seenFailed);
 await gymWebhook(env,data,ctx,now,fetcher).catch(e=>console.error('INSTAGRAM_GYM',String(e?.message||e)));
 if(!await receiveMessages(env,data,ctx,now,fetcher)&&data.entry?.length&&data.entry.every(e=>e?.id&&String(e.id)!==BIKE_ID))return text('EVENT_RECEIVED');
 if(!comments&&!seen){await mark(env.DB,'received',now);await mark(env.DB,'changed',now)}
 return text('EVENT_RECEIVED');
}

export async function graph(env,path,body,fetcher){
 let r;try{r=await fetcher(GRAPH+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+env.IG_BIKE_TOKEN,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)})}
 catch{return {error:'META_SEM_RESPOSTA'}}
 const d=await r.json().catch(()=>null);
 if(!r.ok||d?.error)return {error:'META_RECUSOU',detail:`${d?.error?.message||'HTTP '+r.status}${d?.error?.code?` (código ${d.error.code}${d.error.error_subcode?'/'+d.error.error_subcode:''})`:''}`.slice(0,400)};
 return {data:d||{}};
}
// Read receipts are asked for too; if Meta refuses them, the messages are switched on all the same.
async function subscribe(env,fields,fetcher){
 const go=f=>graph(env,`/${accountOf(env)}/subscribed_apps`,{subscribed_fields:f},fetcher),r=await go(fields+',messaging_seen');
 return r.error==='META_RECUSOU'?{...await go(fields),seen:false,why:r.detail}:{...r,seen:!r.error};
}
const IO={graph,mark,deliver,schedule,hook:hookSafe,subscribe},ioOf=env=>({...IO,account:accountOf(env)});
const states=async db=>Object.fromEntries((await db.prepare('SELECT name,at FROM club_instagram_state').all()).results.map(r=>[r.name,r.at]));
async function purge(db,now,last){
 if(last>now-86400000)return;
 await mark(db,'purged',now);const old=now-KEEP_DAYS*86400000;
 for(const q of ['DELETE FROM club_instagram_messages WHERE created_at<?','DELETE FROM club_instagram_contacts WHERE last_at<?','DELETE FROM club_instagram_auto WHERE at<?','DELETE FROM club_instagram_comments WHERE at<?'])await db.prepare(q).bind(old).run();
 await popyPurge(db,old);
}
async function view(env,q,admin,now){
 const db=env.DB;await ensureInstagram(db);
 if(q.view==='rules'){
  const auto=await autoOn(db);
  return ok({closing:await closing(db),lost:await db.prepare('SELECT lost_text text,lost_buttons buttons FROM club_instagram_follow WHERE id=1').first(),auto,admin,greeting:greeting(now),today:new Date(now).toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'}),follow:await followConfig(db),images:await allImages(db),imageBase:IMAGE_BASE,rules:(await db.prepare(`SELECT ${RULE_COLS} FROM club_instagram_rules ORDER BY kind<>'welcome',position`).all()).results});
 }
 if(q.view==='comments')return ok(await commentsView(db,now));
 if(q.view==='popy')return ok({...await popyView(env,now),intro:await introOf(db)});
 if(q.view==='setup'){const s=await states(db);return ok({secrets:{token:!!env.IG_BIKE_TOKEN,app:!!env.IG_APP_SECRET,verify:!!env.IG_VERIFY_TOKEN},receivedAt:s.received||null,rejectedAt:s.rejected||null,seenAt:s.seen_last||null})}
 if(q.view==='chat'){
  const id=String(q.contact||'');
  const contact=await db.prepare('SELECT contact_id,username,name,last_at,last_in_at,last_dir,seen_at,waiting,unread,human_at,robot,popy,popy_note,auto_error,resolved,follow_at,follow_step FROM club_instagram_contacts WHERE contact_id=?').bind(id).first();
  if(!contact)return fail(404,'CONTATO_INVALIDO');
  const messages=(await db.prepare('SELECT mid,direction,body,attachment,actor,created_at FROM club_instagram_messages WHERE contact_id=? ORDER BY created_at DESC LIMIT ?').bind(id,CHAT).all()).results.reverse().map(m=>{const f=sentFile(m.attachment);return f?{...m,image:IMAGE_BASE+f}:m});
  const lastIn=messages.findLast(m=>m.direction==='in');
  const take=await takeState(db,now);
  return ok({brain:popyActive(contact,take),closing:closingText(await closing(db),contact.name,now),robotOn:robotOn(contact,await autoOn(db),now),popy:await popyForChat(db,id,lastIn?.mid,now),lastIn:lastIn?.mid||null,contact,messages,now,windowMs:WINDOW_MS,humanPauseMs:HUMAN_PAUSE_MS});
 }
 const since=Number(q.since)||0;
 if(since){const c=await db.prepare("SELECT at FROM club_instagram_state WHERE name='changed'").first();if((c?.at||0)<=since)return ok({unchanged:true})}
 const s=await states(db);await purge(db,now,s.purged||0);
 const before=Number(q.before)||9e15,waiting=q.filter==='waiting';
 // bot: the robot is on for this person and answered in the last 24 h, was switched on here or has a question scheduled.
 const auto=!!s.auto,take=takeOf(s,now);
 const contacts=(await db.prepare(`SELECT contact_id,username,name,last_at,last_text,last_dir,seen_at,unread,waiting,auto_error,human_at,robot,popy,popy_note,follow_at,
  EXISTS(SELECT 1 FROM club_instagram_auto a WHERE a.contact_id=club_instagram_contacts.contact_id AND a.at>${Number(now)-REPEAT_MS}) recent FROM club_instagram_contacts WHERE ${waiting?'waiting=1':q.filter==='resolved'?'resolved=1':'resolved=0'} AND last_at<? ORDER BY last_at DESC LIMIT ?`).bind(before,LIST).all()).results.map(({human_at,robot,popy,recent,...c})=>({...c,brain:q.filter!=='resolved'&&popyActive({human_at,popy},take),bot:q.filter!=='resolved'&&robotOn({human_at,robot},auto,now)&&!!(robot===1||recent||c.follow_at)}));
 return ok({contacts,more:contacts.length===LIST,version:s.changed||1,auto,take:{ready:take.ready,on:take.on,until:take.until},admin,...(admin?{asks:await popyOpenQuestions(db)}:{})});
}
const bytes=t=>new TextEncoder().encode(t).length,FOLLOW_BYTES=950,badHooks=t=>{const l=hookLines(t);return l.length>20||l.some(x=>bytes(x)>FOLLOW_BYTES)}; // Room for the greeting inside Meta's 1000 bytes.
async function followSave(db,input){
 const n=(v,a,b)=>{const x=Number(v);return Number.isInteger(x)&&x>=a&&x<=b?x:null},m=n(input.minutes,5,720),h=n(input.hours,2,22),from=n(input.from_h,0,23),to=n(input.to_h,1,24);
 if(m===null||h===null||from===null||to===null||to<=from||h*60<=m)return fail(400,'TEMPO_INVALIDO');
 const t1=String(input.text1||'').trim(),t2=String(input.text2||'').trim(),b1=buttonList(input.buttons1),b2=buttonList(input.buttons2);
 if(!t1||!t2)return fail(400,'FALTA_ACOMPANHAMENTO');if(Math.max(bytes(t1),bytes(t2))>FOLLOW_BYTES)return fail(400,'ACOMPANHAMENTO_LONGO');
 if([b1,b2].some(l=>l.length>MAX_BUTTONS||l.some(b=>[...b].length>BUTTON_LEN)))return fail(400,'BOTOES_INVALIDOS');
 // A screen opened before the "seen" question existed does not send these fields: what is stored stays.
 const has=input.seen_text!==undefined,st=has?String(input.seen_text||'').trim():null,sb=buttonList(input.seen_buttons);
 if(has&&!st)return fail(400,'FALTA_ACOMPANHAMENTO');if(has&&badHooks(st))return fail(400,'GANCHO_LONGO');
 if(sb.length>MAX_BUTTONS||sb.some(b=>[...b].length>BUTTON_LEN))return fail(400,'BOTOES_INVALIDOS');
 await db.prepare('UPDATE club_instagram_follow SET enabled=?,minutes=?,hours=?,from_h=?,to_h=?,text1=?,buttons1=?,text2=?,buttons2=?,seen_on=COALESCE(?,seen_on),seen_text=COALESCE(?,seen_text),seen_buttons=COALESCE(?,seen_buttons) WHERE id=1').bind(input.enabled?1:0,m,h,from,to,t1,b1.join(', '),t2,b2.join(', '),has?input.seen_on?1:0:null,st,has?sb.join(', '):null).run();
 if(!input.enabled)await db.prepare('UPDATE club_instagram_contacts SET follow_at=0,follow_step=0 WHERE follow_at>0').run();
 return ok({});
}
async function ruleAction(db,input){
 const id=Number(input.id)||0;
 if(input.action==='rule_delete'){await db.prepare("DELETE FROM club_instagram_rules WHERE id=? AND kind<>'welcome'").bind(id).run();return ok({})}
 if(input.action==='rule_up'){
  const r=await db.prepare('SELECT position FROM club_instagram_rules WHERE id=?').bind(id).first();
  const up=r&&await db.prepare('SELECT id,position FROM club_instagram_rules WHERE position<? AND kind<>\'welcome\' ORDER BY position DESC LIMIT 1').bind(r.position).first();
  if(up){await db.prepare('UPDATE club_instagram_rules SET position=? WHERE id=?').bind(up.position,id).run();await db.prepare('UPDATE club_instagram_rules SET position=? WHERE id=?').bind(r.position,up.id).run()}
  return ok({});
 }
 const cur=id?await db.prepare('SELECT kind FROM club_instagram_rules WHERE id=?').bind(id).first():null,welcome=cur?.kind==='welcome';
 const ask=welcome?String(input.ask||'').trim().slice(0,900):null,buttons=buttonList(input.buttons),until=String(input.valid_until||'');
 if(buttons.length>MAX_BUTTONS||buttons.some(b=>[...b].length>BUTTON_LEN))return fail(400,'BOTOES_INVALIDOS');if(until&&!/^\d{4}-\d\d-\d\d$/.test(until))return fail(400,'DATA_INVALIDA');
 const title=String(input.title||'').trim().slice(0,60),keys=keywordList(input.keywords),reply=String(input.reply||'').trim();
 if(!title)return fail(400,'FALTA_TITULO');if(!welcome&&!keys.length||keys.length>40)return fail(400,'PALAVRAS_INVALIDAS');if(!reply||reply.length>3000)return fail(400,'RESPOSTA_INVALIDA');
 // A screen opened before the follow-up existed does not send these fields: what is stored stays.
 const follow=input.follow===undefined?null:String(input.follow||'').trim(),fb=buttonList(input.follow_buttons),off=input.follow_off===undefined?null:input.follow_off?1:0;
 if(fb.length>MAX_BUTTONS||fb.some(b=>[...b].length>BUTTON_LEN))return fail(400,'BOTOES_INVALIDOS');if(follow&&bytes(follow)>FOLLOW_BYTES)return fail(400,'ACOMPANHAMENTO_LONGO');
 const seen=input.seen_text===undefined?null:String(input.seen_text||'').trim(),sb=buttonList(input.seen_buttons);
 if(sb.length>MAX_BUTTONS||sb.some(b=>[...b].length>BUTTON_LEN))return fail(400,'BOTOES_INVALIDOS');if(seen&&badHooks(seen))return fail(400,'GANCHO_LONGO');
 // A screen opened before the images existed does not send this field either.
 const pics=input.images==null?null:idList(input.images).slice(0,MAX_FLOW_IMAGES).join(',');
 if(id){await db.prepare('UPDATE club_instagram_rules SET title=?,keywords=?,reply=?,enabled=?,ask=?,buttons=?,valid_until=?,follow=COALESCE(?,follow),follow_buttons=COALESCE(?,follow_buttons),follow_off=COALESCE(?,follow_off),images=COALESCE(?,images),seen_text=COALESCE(?,seen_text),seen_buttons=COALESCE(?,seen_buttons) WHERE id=?').bind(title,keys.join(', '),reply,input.enabled?1:0,ask,buttons.join(', '),until||null,follow,follow===null?null:fb.join(', '),off,pics,seen,seen===null?null:sb.join(', '),id).run();return ok({})}
 const t=await db.prepare('SELECT COUNT(*) n,COALESCE(MAX(position),0) p FROM club_instagram_rules').first();if(t.n>=40)return fail(400,'MUITAS_REGRAS');
 await db.prepare('INSERT INTO club_instagram_rules(title,keywords,reply,enabled,position,buttons,valid_until,follow,follow_buttons,follow_off,images,seen_text,seen_buttons) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(title,keys.join(', '),reply,input.enabled?1:0,t.p+1,buttons.join(', '),until||null,follow,fb.join(', '),off||0,pics,seen||'',sb.join(', ')).run();return ok({});
}
const ADMIN_ONLY=new Set(['closing_save','lost_save','follow_save','check','subscribe','auto','rule_save','rule_delete','rule_up']);
// GET views: list (default), chat, rules, setup. POST actions below. The reception reads and replies; only the admin configures.
export async function instagramAdmin(env,method,input={},actor={},now=Date.now(),fetcher=(...a)=>fetch(...a)){
 const admin=actor.role==='admin',db=env.DB;
 if(method==='GET')return ['setup','popy','comments'].includes(input.view)&&!admin?fail(403,'NAO_AUTORIZADO'):view(env,input,admin,now);
 const popy=String(input.action||'').startsWith('popy_'),comment=String(input.action||'').startsWith('comment_'),image=['image_save','image_delete'].includes(input.action);
 if((popy||comment||image||ADMIN_ONLY.has(input.action))&&!admin)return fail(403,'NAO_AUTORIZADO');
 await ensureInstagram(db);
 if(input.action==='popy_take'){const r=await popyTake(env,input,now,IO);return r.error?fail(400,r.error):ok(r)}
 if(input.action==='popy_intro'){const r=await introSave(db,input,now,mark);return r.error?fail(400,r.error):ok(r)}
 if(popy){const r=await popyAction(env,input,actor,now,fetcher);return r.error?fail(400,r.error,r.detail):ok(r)}
 if(image){const r=await imagesAction(env,input,actor,now);return r.error?fail(400,r.error):ok(r)}
 if(comment){const r=await commentsAction(env,input,now,fetcher,ioOf(env));return r.error?fail(r.error.startsWith('META')?502:400,r.error,r.detail):ok(r)}
 if(['check','subscribe'].includes(input.action)){
  if(!env.IG_BIKE_TOKEN)return fail(409,'FALTA_TOKEN');
  if(input.action==='subscribe'){const r=await subscribe(env,await commentsOn(db)?'messages,comments':'messages',fetcher);return r.error?fail(502,r.error,r.detail):r.data.success===false?fail(502,'META_RECUSOU'):ok({seen:r.seen,...(r.seen?{}:{detail:r.why})})}
  const r=await graph(env,`/${accountOf(env)}?fields=username`,null,fetcher);
  return r.error?fail(502,r.error,r.detail):ok({username:r.data.username||null});
 }
 if(input.action==='auto'){await mark(db,'auto',input.on?now:0);await mark(db,'changed',now);return ok({auto:!!input.on})}
 if(String(input.action||'').startsWith('rule_'))return ruleAction(db,input);
 if(input.action==='lost_save'){const t=String(input.text||'').trim(),b=buttonList(input.buttons);if(!t)return fail(400,'FALTA_ACOMPANHAMENTO');if(bytes(t)>FOLLOW_BYTES)return fail(400,'ENCERRAMENTO_LONGO');if(b.length>MAX_BUTTONS||b.some(x=>[...x].length>BUTTON_LEN))return fail(400,'BOTOES_INVALIDOS');await db.prepare('UPDATE club_instagram_follow SET lost_text=?,lost_buttons=? WHERE id=1').bind(t,b.join(', ')).run();return ok({})}
 if(input.action==='closing_save'){const t=String(input.text||'').trim();if(bytes(t)>FOLLOW_BYTES)return fail(400,'ENCERRAMENTO_LONGO');await db.prepare('UPDATE club_instagram_follow SET closing=? WHERE id=1').bind(t).run();return ok({})}
 if(input.action==='follow_save')return followSave(db,input);
 if(input.action==='simulate'){
  const p=planReply(String(input.text||''),await activeRules(db),!!input.first,now,MAX_BYTES);
  return ok({title:[p.welcome?.title,p.flow?.title].filter(Boolean).join(' + ')||null,steps:[...p.steps.filter(x=>x.rule!==p.flow),...(await flowImages(db,p.flow,now)).map(i=>({text:imageLabel(i),image:IMAGE_BASE+i.file,buttons:[]})),...p.steps.filter(x=>x.rule===p.flow)].map(x=>({text:x.text,buttons:x.buttons,...(x.image?{image:x.image}:{})}))});
 }
 const contact=String(input.contact||'');if(!/^\d{1,30}$/.test(contact))return fail(400,'CONTATO_INVALIDO');
 if(input.action==='read'){await db.prepare('UPDATE club_instagram_contacts SET unread=0 WHERE contact_id=?').bind(contact).run();return ok({})}
 if(input.action==='robot'){
  const r=await db.prepare(`UPDATE club_instagram_contacts SET robot=?${input.on?'':',follow_at=0,follow_step=0'} WHERE contact_id=?`).bind(input.on?1:-1,contact).run();if(!r.meta?.changes)return fail(404,'CONTATO_INVALIDO');
  await mark(db,'changed',now);if(!input.on)return ok({sent:0});
  // Switched on with the customer waiting: answers the last message now, if a flow fits it.
  const c=await db.prepare('SELECT last_dir,last_in_at,waiting FROM club_instagram_contacts WHERE contact_id=?').bind(contact).first();
  // The team spoke last: the robot takes over the follow-up of this conversation. Already seen: the hook goes now.
  if(c.last_dir==='out'&&c.last_in_at){const followAt=await schedule(db,contact,now,c.last_in_at,0);return ok({sent:0,followAt,hooked:!!(await hookSafe(env,contact,now,fetcher)).sent})}
  if(!env.IG_BIKE_TOKEN||!c.waiting||c.last_dir!=='in'||now-c.last_in_at>=WINDOW_MS)return ok({sent:0});
  const last=await db.prepare("SELECT mid,body FROM club_instagram_messages WHERE contact_id=? AND direction='in' ORDER BY created_at DESC LIMIT 1").bind(contact).first();
  const a=last?.body?await autoReply(env,{contact,mid:last.mid,text:last.body,at:now},now,fetcher,true):null;
  return ok({sent:a?.sent||0,tried:true,failed:!!a?.error});
 }
 if(input.action==='script'){const r=await popyScript(env,contact,now,fetcher,IO);return r.error?fail(409,r.error,r.detail):ok(r)}
 if(input.action==='brain'){const r=await popyOne(env,contact,!!input.on,now,fetcher,IO);return r.error?fail(409,r.error):ok(r)}
 // Resolved leaves the list until the customer writes again or someone reopens it.
 if(input.action==='reopen'){await db.prepare('UPDATE club_instagram_contacts SET resolved=0 WHERE contact_id=?').bind(contact).run();await mark(db,'changed',now);return ok({})}
 // With a goodbye: it is sent first, and the conversation is only resolved if Meta accepted it.
 if(input.action==='done'&&String(input.text||'').trim()){const r=await sendText(env,contact,input.text,actor,now,fetcher);if(r.status)return r}
 if(input.action==='done'){await db.prepare(`UPDATE club_instagram_contacts SET waiting=0,unread=0,auto_error=NULL,resolved=1,follow_at=0,follow_step=0,${TEAM_ANSWERED} WHERE contact_id=?`).bind(contact).run();await mark(db,'changed',now);return ok({})}
 if(input.action==='suggest'){const r=await popySuggest(env,contact,!!input.force,now,fetcher);return r.error?fail(409,r.error,r.detail):ok(r)}
 if(input.action==='send_image'){const i=(await liveImages(db,now)).find(x=>x.id===Number(input.image));if(!i)return fail(400,'IMAGEM_NAO_ENCONTRADA');const r=await sendText(env,contact,'',actor,now,fetcher,i);return r.status?r:ok({saved:r.saved})}
 if(input.action!=='send')return fail(400,'ACAO_INVALIDA');
 const r=await sendText(env,contact,input.text,actor,now,fetcher);if(r.status)return r;
 await popyLearn(db,contact,String(input.text).trim(),!!input.popy,now).catch(e=>console.error('POPY_LEARN',String(e?.message||e)));
 return ok({saved:r.saved});
}
// The team sent a ready answer (⚡), with or without words of their own: it is the robot's text, so a robot that was on
// goes on, with the hook and the questions of that flow. What a person writes, or a robot already paused, stays as it was.
async function readyAnswer(db,contact,was,text,image,now){
 if(!robotOn(was,await autoOn(db),now)||popyActive(was,await takeState(db,now)))return;
 const flat=t=>String(t||'').replace(/\s+/g,' ').trim(),said=flat(text);
 const rule=(await activeRules(db)).find(r=>r.kind!=='team'&&(image?idList(r.images).includes(image.id):said.includes(flat(fillText(r.reply,now)))));if(!rule)return;
 const back=await db.prepare("UPDATE club_instagram_contacts SET robot=?,human_at=? WHERE contact_id=? AND human_at=? AND last_in_at=? AND last_dir='out'").bind(was.robot,was.human_at,contact,now,was.last_in_at).run();
 if(back.meta?.changes){await mark(db,'changed',now);if(!rule.follow_off)await schedule(db,contact,now,was.last_in_at,rule.id)}
}
// A reply written by the team. Returns {saved} or an answer with the error.
async function sendText(env,contact,value,actor,now,fetcher,image=null){
 const db=env.DB;if(!env.IG_BIKE_TOKEN)return fail(409,'FALTA_TOKEN');
 const text=String(value||'').trim();if(!text&&!image)return fail(400,'MENSAGEM_VAZIA');
 if(new TextEncoder().encode(text).length>MAX_BYTES)return fail(400,'MENSAGEM_LONGA');
 const c=await db.prepare('SELECT last_in_at,human_at,robot,popy FROM club_instagram_contacts WHERE contact_id=?').bind(contact).first();
 if(!c?.last_in_at)return fail(409,'SEM_MENSAGEM_RECEBIDA');
 if(now-c.last_in_at>=WINDOW_MS)return fail(409,'PRAZO_24H');
 const r=await deliver(env,contact,text,String(actor.name||'Equipe').slice(0,80),true,now,fetcher,[],image);
 if(!r.error&&r.saved)await readyAnswer(db,contact,c,text,image,now).catch(e=>console.error('INSTAGRAM_READY',String(e?.message||e)));
 return r.error?fail(502,r.error==='META_SEM_RESPOSTA'?'ENVIO_INCERTO':r.error,r.detail):{saved:r.saved};
}
