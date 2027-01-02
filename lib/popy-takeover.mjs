// Popy takes over: she answers by herself, in every conversation until a chosen time or in one conversation only.
// The flows answer first, for free; she answers what no flow did. She leaves a conversation when a person of the team
// writes in it, and calls the team when she must. Each answer is claimed before sending, so it never goes out twice.
// D1 cost: nothing while switched off; the cron search uses an index of the few conversations waiting for her.
import {normalize,splitReply,fillText} from './instagram-rules.mjs';
import {popyThink,hasScript} from './popy.mjs';
import {GYM_INTRO} from './gym-knowledge.mjs';
import {openTask} from './instagram-tasks.mjs';
export const ACTOR='🧠 Popy',HOOK_ACTOR='🧠 Popy · viu a mensagem',HOOKS_A_DAY=3,HOOK_WAIT=120000,MAX_A_DAY=25,NO_END=9e15,RETRY=3;
export const INTRO='Oi! Eu sou a Popy, assistente virtual da equipe Bike Pop, e hoje vou te ajudar. 💜';
// The admin writes the introduction. Customers must know that it is not a person: the text has to say so.
const SAYS_IT=/assistente (virtual|digital)|atend\w* (virtual|digital)|intelig[eê]ncia artificial|(^|[^\p{L}])IA([^\p{L}]|$)|rob[oôó]|autom[aá]tic/iu;
export async function introSave(db,input,now,mark){
 const t=String(input.text||'').trim();if(!t||t.length>300)return {error:'APRESENTACAO_INVALIDA'};if(!SAYS_IT.test(t.normalize('NFC')))return {error:'APRESENTACAO_SEM_AVISO'};
 await db.prepare('UPDATE club_instagram_follow SET intro=? WHERE id=1').bind(t).run();await mark(db,'changed',now);return {};
}
export const introOf=async db=>(await db.prepare('SELECT intro FROM club_instagram_follow WHERE id=1').first())?.intro||(db.gym?GYM_INTRO:INTRO);
const HOLD='Vou confirmar essa informação com a nossa equipe e já te respondemos por aqui, tá? 💜',
 MEDIA='Recebi por aqui! 💜 Eu não consigo ver fotos e vídeos nem ouvir áudios, mas a nossa equipe vai conferir. Se preferir, me escreva a sua dúvida.';
const MEMORY=30; // Messages she reads: enough for the whole discovery script.
const LEASE=90000,DAY=86400000,LATE=30*60000,WINDOW=DAY-5*60000;
// Column popy of a conversation: 1 switched on here, 0 follows the general switch, -1 switched off here, -2 handed to
// the team. An answer of the team ends 1 and -2; only -1 stays.
export const TEAM_ANSWERED='popy=CASE WHEN popy=-1 THEN -1 ELSE 0 END,popy_at=0,popy_try=0,popy_note=NULL';
export async function ensureTakeover(db,mark){
 if(!await db.prepare("SELECT at FROM club_instagram_state WHERE name='intro'").first()){
  await db.prepare('ALTER TABLE club_instagram_follow ADD COLUMN intro TEXT').run().catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
  await mark(db,'intro',Date.now());
 }
 if(await db.prepare("SELECT at FROM club_instagram_state WHERE name='takeover'").first())return;
 for(const c of ['popy INTEGER NOT NULL DEFAULT 0','popy_at INTEGER NOT NULL DEFAULT 0','popy_try INTEGER NOT NULL DEFAULT 0','popy_note TEXT'])await db.prepare('ALTER TABLE club_instagram_contacts ADD COLUMN '+c).run().catch(e=>{if(!/duplicate column/i.test(String(e?.message)))throw e});
 await db.prepare('CREATE INDEX IF NOT EXISTS idx_instagram_popy ON club_instagram_contacts(popy_at) WHERE popy_at>0').run();
 await mark(db,'takeover',Date.now());
}
// {ready: Popy is on, since, until} from the state rows. since/until: the general switch.
export const takeOf=(s,now)=>({ready:!!s.popy,on:!!s.popy&&s.popy_until>now,since:s.popy_since||0,until:s.popy_until||0});
export const takeState=async(db,now)=>takeOf(Object.fromEntries((await db.prepare("SELECT name,at FROM club_instagram_state WHERE name IN ('popy','popy_since','popy_until')").all()).results.map(r=>[r.name,r.at])),now);
export const popyActive=(c,take)=>!!c&&take.ready&&(c.popy===1||c.popy===0&&take.on&&!(c.human_at>=take.since));
const HELLO=new Set('oi oii oie ola opa ei hey hello hi e ai eai bom boa dia tarde noite tudo bem bao td blz beleza gente pessoal'.split(' '));
export const onlyHello=t=>normalize(t).split(' ').every(w=>!w||HELLO.has(w));

// The introduction already says hello.
const noHello=t=>{const r=t.replace(/^\s*(?:oi+e?|ol[áa])(?![\p{L}\p{N}])[^\p{L}\p{N}]+/iu,'');return r?r[0].toUpperCase()+r.slice(1):t};
const COLS='contact_id,popy,popy_at,popy_try,popy_note,last_in_at,last_dir,human_at';
const load=(db,contact)=>db.prepare(`SELECT ${COLS} FROM club_instagram_contacts WHERE contact_id=?`).bind(contact).first();
const myAnswers=async(db,contact,now)=>(await db.prepare("SELECT COUNT(*) n FROM club_instagram_messages WHERE contact_id=? AND direction='out' AND created_at>? AND actor LIKE '🧠 Popy%'").bind(contact,now-DAY).first()).n;
// Her hook. Returns {text}, {skip} when it would only bother, or {error}. Who calls has already claimed it, and sends it.
export async function popyHook(env,contact,now,fetcher,timeout=35000){
 const db=env.DB,mine=await myAnswers(db,contact,now),hooks=(await db.prepare('SELECT COUNT(*) n FROM club_instagram_messages WHERE contact_id=? AND created_at>? AND actor=?').bind(contact,now-DAY,HOOK_ACTOR).first()).n;
 if(hooks>=HOOKS_A_DAY||mine>=MAX_A_DAY)return {skip:true};
 const turns=(await db.prepare('SELECT direction,body,attachment,actor,created_at FROM club_instagram_messages WHERE contact_id=? ORDER BY created_at DESC LIMIT '+MEMORY).bind(contact).all()).results.reverse(),intro=fillText(await introOf(db),now);
 const r=await popyThink(env,turns,contact,now,fetcher,{auto:true,first:!mine,intro,timeout,hook:true});
 if(r.error)return {error:r.error};if(!r.reply||r.call||r.close)return {skip:true};
 const text=mine?r.reply:intro+'\n\n'+noHello(r.reply);return new TextEncoder().encode(text).length>1000?{skip:true}:{text};
}
// A received message that no flow answered. Waits a little, since people write in several short messages: the last one answers all.
export async function popyIncoming(env,m,now,fetcher,io){
 const db=env.DB,start=Date.now(),clock=()=>now+Date.now()-start;
 if(now-m.at>LATE||!m.text&&!['image','video','audio'].includes(m.attachment))return null;
 if(!popyActive(await load(db,m.contact),await takeState(db,now)))return null;
 await db.prepare("UPDATE club_instagram_contacts SET popy_at=?,popy_try=0 WHERE contact_id=? AND last_in_at<=?").bind(now,m.contact,m.at).run();
 const wait=env.POPY_WAIT_MS??5000;if(wait)await new Promise(r=>setTimeout(r,wait));
 const c=await load(db,m.contact);if(!c||c.last_in_at>m.at)return null;
 return popyAnswer(env,m.contact,clock(),fetcher,io,18000);
}
export async function popyAnswer(env,contact,now,fetcher,io,timeout=35000){
 const db=env.DB,start=Date.now(),clock=()=>now+Date.now()-start,c=await load(db,contact);
 if(!c?.popy_at||c.popy_at>now)return null;
 const drop=()=>db.prepare('UPDATE club_instagram_contacts SET popy_at=0,popy_try=0 WHERE contact_id=? AND popy_at=?').bind(contact,c.popy_at).run();
 if(!env.IG_BIKE_TOKEN||!popyActive(c,await takeState(db,now))||c.last_dir!=='in'||now-c.last_in_at>=WINDOW){await drop();return null}
 const lease=now+LEASE,claim=await db.prepare('UPDATE club_instagram_contacts SET popy_at=?,popy_try=popy_try+1 WHERE contact_id=? AND popy_at=?').bind(lease,contact,c.popy_at).run();
 if(!claim.meta?.changes)return null;
 // note: what the team must see. team: Popy leaves the conversation. close: wants to buy; she stays, and the reception gets an urgent task.
 const flag=async(note,team,close)=>{const f=await db.prepare(`UPDATE club_instagram_contacts SET popy_note=?,waiting=1,popy_at=CASE WHEN popy_at=? THEN 0 ELSE popy_at END${team?',popy=-2,robot=0,follow_at=0,follow_step=0,human_at='+Number(clock()):''} WHERE contact_id=? AND human_at=?`).bind(String(note).slice(0,400),lease,contact,c.human_at).run();if(f.meta?.changes&&(team||close))await openTask(db,contact,note,close,clock());await io.mark(db,'changed',clock())};
 const turns=(await db.prepare('SELECT direction,body,attachment,actor,created_at FROM club_instagram_messages WHERE contact_id=? ORDER BY created_at DESC LIMIT '+MEMORY).bind(contact).all()).results.reverse();
 const mine=await myAnswers(db,contact,now);
 if(mine>=MAX_A_DAY){await flag(`A Popy já respondeu ${MAX_A_DAY} vezes em 24 horas e parou.`,true);return {stopped:true}}
 const intro=fillText(await introOf(db),now),last=turns.findLast(t=>t.direction==='in');let r;
 if(!last?.body)r={reply:MEDIA,note:'Enviou um arquivo que a Popy não consegue ver.'};
 else{
  try{r=await popyThink(env,turns,contact,now,fetcher,{auto:true,first:!mine,intro,timeout})}catch(e){console.error('POPY_TAKEOVER',String(e?.message||e));r={error:'POPY_ERRO'}}
  if(r.error){
   if(['POPY_OCUPADA','POPY_SEM_RESPOSTA','POPY_ERRO'].includes(r.error)&&c.popy_try+1<RETRY&&clock()-c.last_in_at<LATE)await db.prepare('UPDATE club_instagram_contacts SET popy_at=? WHERE contact_id=? AND popy_at=?').bind(clock()+30000,contact,lease).run();
   else await flag(r.error);
   return {error:r.error};
  }
  if(!r.reply)r={...r,reply:HOLD};
 }
 // Nothing goes out if, meanwhile, the customer wrote again, a person of the team answered or she was switched off.
 if(!popyActive(await load(db,contact),await takeState(db,clock()))){await db.prepare('UPDATE club_instagram_contacts SET popy_at=0,popy_try=0 WHERE contact_id=? AND popy_at=?').bind(contact,lease).run();return null}
 if(!(await db.prepare('UPDATE club_instagram_contacts SET popy_at=0,popy_try=0 WHERE contact_id=? AND popy_at=? AND last_in_at=? AND human_at=?').bind(contact,lease,c.last_in_at,c.human_at).run()).meta?.changes)return null;
 let sent=0;
 for(const text of splitReply(mine?r.reply:intro+'\n\n'+noHello(r.reply),1000)){
  const s=await io.deliver(env,contact,text,ACTOR,false,clock()+sent,fetcher);
  if(s.error){if(r.call||r.close)await flag(r.note,!!r.call,!!r.close);await db.prepare('UPDATE club_instagram_contacts SET auto_error=? WHERE contact_id=?').bind(`Popy: ${s.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300),contact).run();await io.mark(db,'changed',clock());return {sent,error:s.error}}
  sent++;
 }
 // An image that fails does not undo the answer: the team sees it in the conversation.
 for(const i of r.images||[]){
  const s=await io.deliver(env,contact,'',ACTOR,false,clock()+sent,fetcher,[],i);
  if(s.error)await db.prepare('UPDATE club_instagram_contacts SET auto_error=? WHERE contact_id=?').bind(`Imagem “${i.title}”: ${s.detail||'a Meta não respondeu; confira no Instagram'}`.slice(0,300),contact).run();else sent++;
 }
 if(r.note)await flag(r.note,!!r.call,!!r.close);
 else{
  // Answered without doubts: out of "Não respondidas", unless an earlier question still waits for the team.
  await db.prepare('UPDATE club_instagram_contacts SET waiting=0,unread=0 WHERE contact_id=? AND last_in_at=? AND popy_note IS NULL').bind(contact,c.last_in_at).run();await io.mark(db,'changed',clock());
  if(!c.popy_note){await io.schedule(db,contact,clock(),c.last_in_at,0);await io.hook(env,contact,clock(),fetcher)}
 }
 return {sent,note:r.note||null};
}
// Worker cron: conversations that were waiting when she was switched on, and answers that could not be made in time.
export async function popyTick(env,now,fetcher,io){
 const due=(await env.DB.prepare('SELECT contact_id FROM club_instagram_contacts WHERE popy_at>0 AND popy_at<=? ORDER BY popy_at LIMIT 10').bind(now).all()).results,start=Date.now();let sent=0;
 for(const c of due){if(Date.now()-start>200000)break;const r=await popyAnswer(env,c.contact_id,now+Date.now()-start,fetcher,io).catch(e=>console.error('POPY_TICK',String(e?.message||e)));sent+=r?.sent||0}
 return sent;
}
// General switch. until 0 = until someone switches it off. pending: also the conversations already waiting for an answer.
export async function popyTake(env,input,now,io){
 const db=env.DB;
 if(!input.on){await io.mark(db,'popy_until',0);await db.prepare('UPDATE club_instagram_contacts SET popy_at=0,popy_try=0 WHERE popy_at>0 AND popy<>1').run();await io.mark(db,'changed',now);return {}}
 if(!env.ANTHROPIC_API_KEY)return {error:'POPY_SEM_CHAVE'};
 const until=Number(input.until)||0;if(until&&!(until>now+60000&&until<now+31*DAY))return {error:'HORARIO_INVALIDO'};
 const cur=await takeState(db,now);if(!cur.ready)await io.mark(db,'popy',now);
 if(!cur.on)await io.mark(db,'popy_since',now); // A new end time does not take back what the team already answered.
 await io.mark(db,'popy_until',until||NO_END);
 const r=input.pending?await db.prepare(`UPDATE club_instagram_contacts SET popy_at=?,popy_try=0 WHERE contact_id IN (SELECT contact_id FROM club_instagram_contacts WHERE waiting=1 AND last_at>? AND last_in_at>? AND last_dir='in' AND resolved=0 AND popy=0 ORDER BY last_at DESC LIMIT 30)`).bind(now,now-WINDOW,now-WINDOW).run():null;
 await io.mark(db,'changed',now);return {pending:r?.meta?.changes||0};
}
// One conversation. Switched on with the customer waiting: answers now.
export async function popyOne(env,contact,on,now,fetcher,io){
 const db=env.DB,take=await takeState(db,now);if(on&&!take.ready)return {error:'POPY_DESLIGADA'};if(on&&!env.ANTHROPIC_API_KEY)return {error:'POPY_SEM_CHAVE'};
 const r=await db.prepare(`UPDATE club_instagram_contacts SET popy=?,popy_try=0,popy_at=${on?`CASE WHEN last_dir='in' AND last_in_at>${Number(now-WINDOW)} THEN ${Number(now)} ELSE 0 END,popy_note=NULL`:'0'} WHERE contact_id=?`).bind(on?1:take.on?-1:0,contact).run();
 if(!r.meta?.changes)return {error:'CONTATO_INVALIDO'};
 await io.mark(db,'changed',now);if(!on)return {sent:0};
 const a=await popyAnswer(env,contact,now,fetcher,io);return {sent:a?.sent||0,failed:!!a?.error};
}
// Button of the chat: Popy enters a conversation already started, asks permission for the discovery script and goes on alone.
// Unlike an answer, it also works when the last message was ours. Nothing is sent, nor changed, when it cannot start.
export async function popyScript(env,contact,now,fetcher,io){
 const db=env.DB,start=Date.now(),clock=()=>now+Date.now()-start,take=await takeState(db,now);
 if(!take.ready)return {error:'POPY_DESLIGADA'};if(!env.ANTHROPIC_API_KEY)return {error:'POPY_SEM_CHAVE'};if(!env.IG_BIKE_TOKEN)return {error:'FALTA_TOKEN'};
 if(!await hasScript(db,now))return {error:'SEM_ROTEIRO'};
 const c=await load(db,contact);if(!c)return {error:'CONTATO_INVALIDO'};if(!c.last_in_at)return {error:'SEM_MENSAGEM_RECEBIDA'};if(now-c.last_in_at>=WINDOW)return {error:'PRAZO_24H'};
 const mine=await myAnswers(db,contact,now);if(mine>=MAX_A_DAY)return {error:'POPY_LIMITE_CONVERSA'};
 // Same claim as an answer: two touches, or an answer on the way, never send twice.
 const lease=now+LEASE;if(!(await db.prepare('UPDATE club_instagram_contacts SET popy_at=? WHERE contact_id=? AND popy_at=0').bind(lease,contact).run()).meta?.changes)return {error:'POPY_RESPONDENDO'};
 const back=async r=>{await db.prepare('UPDATE club_instagram_contacts SET popy_at=0 WHERE contact_id=? AND popy_at=?').bind(contact,lease).run();return r};
 const turns=(await db.prepare('SELECT direction,body,attachment,actor,created_at FROM club_instagram_messages WHERE contact_id=? ORDER BY created_at DESC LIMIT '+MEMORY).bind(contact).all()).results.reverse();
 const intro=fillText(await introOf(db),now);let r;
 try{r=await popyThink(env,turns,contact,now,fetcher,{auto:true,first:!mine,intro,start:true})}catch(e){console.error('POPY_SCRIPT',String(e?.message||e));r={error:'POPY_ERRO'}}
 if(r.error)return back({error:r.error,detail:r.detail});
 if(r.call)return back({error:'ROTEIRO_NAO_COMBINA',detail:r.note});
 if(!r.reply)return back({error:'POPY_ERRO',detail:r.note});
 if(!(await db.prepare('UPDATE club_instagram_contacts SET popy=1,popy_at=0,popy_try=0,popy_note=NULL,resolved=0 WHERE contact_id=? AND popy_at=? AND last_in_at=? AND human_at=?').bind(contact,lease,c.last_in_at,c.human_at).run()).meta?.changes)return back({error:'CONVERSA_MUDOU'});
 let sent=0;
 for(const text of splitReply(mine?r.reply:intro+'\n\n'+noHello(r.reply),1000)){
  const s=await io.deliver(env,contact,text,ACTOR,false,clock()+sent,fetcher);
  if(s.error){if(!sent)await db.prepare('UPDATE club_instagram_contacts SET popy=? WHERE contact_id=? AND popy=1').bind(c.popy,contact).run();await io.mark(db,'changed',clock());return {error:s.error==='META_SEM_RESPOSTA'?'ENVIO_INCERTO':s.error,detail:s.detail}}
  sent++;
 }
 await db.prepare('UPDATE club_instagram_contacts SET waiting=0,unread=0 WHERE contact_id=? AND last_in_at=?').bind(contact,c.last_in_at).run();await io.mark(db,'changed',clock());
 await io.schedule(db,contact,clock(),c.last_in_at,0);return {sent};
}
