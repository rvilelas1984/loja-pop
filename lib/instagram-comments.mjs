// Instagram comments on posts and reels: a comment with a keyword gets one private message (Direct) and, if wanted, a
// public answer. Meta allows a single Direct per comment, within 7 days; the talk goes on only if the person answers.
// D1 cost: a comment without a keyword = a few rows; nothing runs while there are no comments.
import {matchRule,keywordList,buttonList,fillText,spToday,MAX_BUTTONS,BUTTON_LEN,MAX_ROWS} from './instagram-rules.mjs';
const DAY=86400000,FRESH=DAY,BYTES=950,size=t=>new TextEncoder().encode(t).length,bad=(error,detail)=>({error,...(detail?{detail}:{})});
const SEED={title:'Aula experimental',keywords:'aula experimental, experimental, aulaexperimental, eu quero, quero participar, quero experimentar',valid_until:'2027-01-31',
 reply:'Oi! Vimos o seu comentário 💜🚴‍♀️\n\nA aula experimental no Studio Bike Pop está em promoção: R$ 20,00 até 31 de janeiro!\n\nQuer agendar a sua? Responda por aqui que a gente te ajuda. 👇',
 buttons:'Aula experimental, Horários, Onde fica',public_reply:'Te chamamos no Direct! 💜\nOlha o seu Direct! 💜🚴‍♀️'};
const COLS='id,title,keywords,reply,buttons,public_reply,enabled,valid_until,uses';
export async function ensureComments(db){
 if(await db.prepare("SELECT at FROM club_instagram_state WHERE name='comments'").first())return;
 const run=q=>db.prepare(q).run();
 await run(`CREATE TABLE IF NOT EXISTS club_instagram_comment_rules(id INTEGER PRIMARY KEY,title TEXT NOT NULL,keywords TEXT NOT NULL,reply TEXT NOT NULL,buttons TEXT,
  public_reply TEXT,enabled INTEGER NOT NULL DEFAULT 1,valid_until TEXT,uses INTEGER NOT NULL DEFAULT 0)`);
 await run(`CREATE TABLE IF NOT EXISTS club_instagram_comments(comment_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,username TEXT,body TEXT,rule_id INTEGER NOT NULL,
  title TEXT NOT NULL,status TEXT NOT NULL,detail TEXT,at INTEGER NOT NULL)`);
 await run('CREATE INDEX IF NOT EXISTS idx_instagram_comments_at ON club_instagram_comments(at)');
 await run('CREATE INDEX IF NOT EXISTS idx_instagram_comments_user ON club_instagram_comments(user_id,rule_id,at)');
 if(!db.gym)await db.prepare(`INSERT OR IGNORE INTO club_instagram_comment_rules(id,title,keywords,reply,buttons,public_reply,valid_until) VALUES(1,?,?,?,?,?,?)`).bind(SEED.title,SEED.keywords,SEED.reply,SEED.buttons,SEED.public_reply,SEED.valid_until).run();
 await db.prepare("INSERT INTO club_instagram_state(name,at) VALUES('comments',?) ON CONFLICT(name) DO NOTHING").bind(Date.now()).run();
}
export function parseComments(data,accountId){
 if(data?.object!=='instagram'||!Array.isArray(data.entry))return [];
 const out=[];
 for(const e of data.entry){
  let at=Number(e?.time);if(at>0&&at<1e12)at*=1000;
  for(const c of Array.isArray(e?.changes)?e.changes:[]){
   const v=c?.value,id=String(v?.id||''),user=String(v?.from?.id||'');
   if(c?.field!=='comments'||!/^[\w-]{1,100}$/.test(id)||!user||user===accountId)continue;
   out.push({id,user,username:v.from.username?String(v.from.username).slice(0,60):null,text:typeof v.text==='string'?v.text.slice(0,1000):null,nested:!!v.parent_id,at:at>0?at:null});
  }
 }
 return out;
}
const liveRules=async(db,now)=>(await db.prepare(`SELECT ${COLS} FROM club_instagram_comment_rules WHERE enabled=1 AND (valid_until IS NULL OR valid_until>=?) ORDER BY id`).bind(spToday(now)).all()).results;
export const isOn=async db=>!!(await db.prepare("SELECT at FROM club_instagram_state WHERE name='comments_on'").first())?.at;
// io: {graph,mark,account}. Returns what happened, for the tests.
export async function commentReply(env,c,now,fetcher,io){
 const db=env.DB;await io.mark(db,'comment_seen',now);
 if(!env.IG_BIKE_TOKEN||c.at&&now-c.at>FRESH||!await isOn(db))return null;
 let text=c.text;if(text===null){const r=await io.graph(env,`/${c.id}?fields=text`,null,fetcher);text=String(r.data?.text||'')}
 const rule=matchRule(text,await liveRules(db,now));if(!rule)return null;
 // Several comments of the same person: one Direct a day for each rule.
 if(await db.prepare("SELECT 1 FROM club_instagram_comments WHERE user_id=? AND rule_id=? AND at>? AND status<>'failed' LIMIT 1").bind(c.user,rule.id,now-DAY).first())return null;
 if(!(await db.prepare("INSERT OR IGNORE INTO club_instagram_comments(comment_id,user_id,username,body,rule_id,title,status,at) VALUES(?,?,?,?,?,?,'sending',?)").bind(c.id,c.user,c.username,text.slice(0,300),rule.id,rule.title,now).run()).meta?.changes)return null;
 const end=(status,detail)=>db.prepare('UPDATE club_instagram_comments SET status=?,detail=? WHERE comment_id=?').bind(status,detail?String(detail).slice(0,300):null,c.id).run();
 await db.prepare('UPDATE club_instagram_contacts SET sending_until=? WHERE contact_id=?').bind(now+60000,c.user).run(); // Our echo is not a person of the team.
 const buttons=buttonList(rule.buttons),send=message=>io.graph(env,`/${io.account}/messages`,{recipient:{comment_id:c.id},message},fetcher);
 let sent=fillText(rule.reply,now),r=await send({text:sent,...(buttons.length?{quick_replies:buttons.map(b=>({content_type:'text',title:b,payload:b}))}:{})});
 if(buttons.length&&r.error==='META_RECUSOU'){const plain=sent+'\n\n'+buttons.map(b=>'▪️ '+b).join('\n'),first=r;if(size(plain)<=1000)sent=plain;r=await send({text:sent});if(r.error)r=first.detail===r.detail?first:r}
 if(r.error){await end(r.error==='META_RECUSOU'?'failed':'unknown',r.detail||'A Meta não respondeu. Confira no Instagram.');await io.mark(db,'changed',now);return {error:r.error}}
 // Already delivered: a failure to record must not invite a second send.
 try{
  await end('sent');
  const contact=String(r.data.recipient_id||c.user),mid=String(r.data.message_id||'comment-'+c.id),actor=`📣 Comentou “${text.trim().slice(0,50)}”`;
  await db.prepare("DELETE FROM club_instagram_messages WHERE contact_id=? AND direction='out' AND created_at>? AND actor IS NULL AND body=?").bind(contact,now-5000,sent).run();
  await db.prepare("INSERT INTO club_instagram_messages(mid,contact_id,direction,body,actor,created_at) VALUES(?,?,'out',?,?,?) ON CONFLICT(mid) DO UPDATE SET actor=excluded.actor").bind(mid,contact,sent,actor,now).run();
  await db.prepare(`INSERT INTO club_instagram_contacts(contact_id,username,last_at,last_mid,last_text,last_dir,sending_until) VALUES(?,?,?,?,?,'out',?)
   ON CONFLICT(contact_id) DO UPDATE SET username=COALESCE(username,excluded.username),last_at=excluded.last_at,last_mid=excluded.last_mid,last_text=excluded.last_text,last_dir='out',resolved=0,
   sending_until=excluded.sending_until,human_at=CASE WHEN human_at>=? THEN 0 ELSE human_at END`).bind(contact,c.username,now,mid,sent.slice(0,120),now+10000,now-5000).run();
  await db.prepare('UPDATE club_instagram_comment_rules SET uses=uses+1 WHERE id=?').bind(rule.id).run();await io.mark(db,'changed',now);
 }catch(e){console.error('INSTAGRAM_COMMENT_SAVE',String(e?.message||e))}
 // Meta only accepts answers to main comments. Alternates the lines, so the post does not fill with equal answers.
 const lines=publicLines(rule.public_reply);if(!lines.length||c.nested)return {sent:true};
 const n=[...c.id].reduce((a,x)=>(a*31+x.charCodeAt(0))>>>0,7),p=await io.graph(env,`/${c.id}/replies`,{message:lines[n%lines.length]},fetcher);
 if(p.error)await end('sent','Direct enviado, mas a resposta pública falhou: '+(p.detail||'a Meta não respondeu'));
 return {sent:true,public:!p.error};
}
const publicLines=t=>String(t||'').split('\n').map(x=>x.trim()).filter(Boolean);
export async function commentsView(db,now){
 const s=Object.fromEntries((await db.prepare("SELECT name,at FROM club_instagram_state WHERE name IN ('comments_on','comment_seen')").all()).results.map(r=>[r.name,r.at]));
 return {on:!!s.comments_on,seenAt:s.comment_seen||null,today:spToday(now),rules:(await db.prepare(`SELECT ${COLS} FROM club_instagram_comment_rules ORDER BY id`).all()).results,
  flows:(await db.prepare("SELECT title,valid_until FROM club_instagram_rules WHERE enabled=1 AND kind<>'welcome' ORDER BY position").all()).results,
  recent:(await db.prepare('SELECT username,body,title,status,detail,at FROM club_instagram_comments ORDER BY at DESC LIMIT 20').all()).results};
}
export async function commentsAction(env,input,now,fetcher,io){
 const db=env.DB,id=Number(input.id)||0;
 if(input.action==='comment_on'){await io.mark(db,'comments_on',input.on?now:0);return {}}
 if(input.action==='comment_delete'){await db.prepare('DELETE FROM club_instagram_comment_rules WHERE id=?').bind(id).run();return {}}
 if(input.action==='comment_simulate'){const r=matchRule(String(input.text||''),await liveRules(db,now));return {rule:r?{title:r.title,reply:fillText(r.reply,now),buttons:buttonList(r.buttons),lines:publicLines(r.public_reply)}:null}}
 if(input.action==='comment_connect'){
  if(!env.IG_BIKE_TOKEN)return bad('FALTA_TOKEN');
  // Reading a comment first shows a missing permission before the delivery of messages is touched.
  const c=await io.graph(env,`/${io.account}/media?fields=id,comments.limit(1){id}&limit=3`,null,fetcher);if(c.error)return bad(c.error,c.detail);
  const r=await io.graph(env,`/${io.account}/subscribed_apps`,{subscribed_fields:'messages,comments'},fetcher);return r.error?bad(r.error,r.detail):r.data.success===false?bad('META_RECUSOU'):{};
 }
 if(input.action!=='comment_save')return bad('ACAO_INVALIDA');
 const title=String(input.title||'').trim().slice(0,60),keys=keywordList(input.keywords),reply=String(input.reply||'').trim(),buttons=buttonList(input.buttons),lines=publicLines(input.public_reply),until=String(input.valid_until||'');
 if(!title)return bad('FALTA_TITULO');if(!keys.length||keys.length>40)return bad('PALAVRAS_INVALIDAS');if(!reply||size(reply)>BYTES)return bad('DIRECT_INVALIDO');
 if(buttons.length>MAX_BUTTONS||buttons.some(b=>[...b].length>BUTTON_LEN))return bad('BOTOES_INVALIDOS');if(lines.length>10||lines.some(l=>l.length>300))return bad('PUBLICA_INVALIDA');
 if(until&&!/^\d{4}-\d\d-\d\d$/.test(until))return bad('DATA_INVALIDA');
 const v=[title,keys.join(', '),reply,buttons.join(', '),lines.join('\n'),input.enabled?1:0,until||null];
 if(id){await db.prepare('UPDATE club_instagram_comment_rules SET title=?,keywords=?,reply=?,buttons=?,public_reply=?,enabled=?,valid_until=? WHERE id=?').bind(...v,id).run();return {}}
 if((await db.prepare('SELECT COUNT(*) n FROM club_instagram_comment_rules').first()).n>=MAX_ROWS)return bad('MUITAS_REGRAS');
 await db.prepare('INSERT INTO club_instagram_comment_rules(title,keywords,reply,buttons,public_reply,enabled,valid_until) VALUES(?,?,?,?,?,?,?)').bind(...v).run();return {};
}
