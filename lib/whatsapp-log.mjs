// Central do WhatsApp: one record for every WhatsApp the system sends (or tries to send), whatever the origin.
// Privacy: the phone is stored masked and verification codes / PINs are never stored (only a label).
// D1 cost: each send = 1 insert + 1 upsert on a tiny daily counter. The admin page reads at most 50 rows per
// page (index on created_at, or source+created_at) and the summary reads the daily counter (a few dozen rows).
// Records older than 90 days are deleted by the cron (indexed range delete).
export const SOURCES={
 birthday:'Aniversariantes',new_students:'Novos alunos do dia',journey:'Jornada de novos alunos',absence:'Faltas',rescue:'Resgate e conversão',
 trial:'Aula experimental',booking:'Reserva de bike',mission:'Missões',pop_free:'Pop Free',partner:'Portal do parceiro',demand:'Aula sob demanda',
 pin:'PIN do aluno',ex_students:'Ex-alunos',roleta:'Roleta Pop',pop_live_winner:'Vencedores da aula (Pop Live)',manual:'Gestão de alunos (manual)',test:'Teste WhatsApp'
};
export const KEEP_DAYS=90;
let ready=false;
export async function ensureWhatsappLog(db){
 if(ready)return;
 await db.prepare(`CREATE TABLE IF NOT EXISTS club_whatsapp_log(id INTEGER PRIMARY KEY AUTOINCREMENT,created_at INTEGER NOT NULL,
  source TEXT NOT NULL,unit TEXT,member_ref TEXT,name TEXT,phone_mask TEXT,kind TEXT,flow_id TEXT,label TEXT,
  status TEXT NOT NULL,error TEXT,actor TEXT)`).run();
 await db.prepare('CREATE INDEX IF NOT EXISTS idx_whatsapp_log_time ON club_whatsapp_log(created_at)').run();
 await db.prepare('CREATE INDEX IF NOT EXISTS idx_whatsapp_log_source ON club_whatsapp_log(source,created_at)').run();
 await db.prepare('CREATE INDEX IF NOT EXISTS idx_whatsapp_log_status ON club_whatsapp_log(status,created_at)').run();
 await db.prepare(`CREATE TABLE IF NOT EXISTS club_whatsapp_daily(day TEXT NOT NULL,source TEXT NOT NULL,status TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(day,source,status))`).run();
 ready=true;
}
export function resetWhatsappLogForTests(){ready=false}

// "5521987654321" → "(21) •••••-4321". Anything else keeps only the last 4 digits.
export function maskPhone(phone){
 let d=String(phone||'').replace(/\D/g,'');if(d.length>=12&&d.startsWith('55'))d=d.slice(2);
 if(d.length<4)return d?'••••':'';
 return d.length>=10?'('+d.slice(0,2)+') •••••-'+d.slice(-4):'•••••-'+d.slice(-4);
}
export function spDay(ms){return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date(ms))}
const cut=(v,n)=>v==null||v===''?null:String(v).slice(0,n);

// Never throws: a failure to record must not change the send itself.
export async function logWhatsapp(db,e,now=Date.now()){
 if(!db)return false;
 try{
  await ensureWhatsappLog(db);
  const source=SOURCES[e?.source]?e.source:'manual',status=['sent','failed','skipped'].includes(e?.status)?e.status:'sent';
  await db.prepare(`INSERT INTO club_whatsapp_log(created_at,source,unit,member_ref,name,phone_mask,kind,flow_id,label,status,error,actor)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(now,source,cut(e.unit,10),cut(e.member,40),cut(e.name,120),maskPhone(e.phone)||null,
   cut(e.kind||(e.flow?'flow':'text'),10),cut(e.flow,30),cut(e.label,120),status,cut(e.error,300),cut(e.actor,80)).run();
  await db.prepare(`INSERT INTO club_whatsapp_daily(day,source,status,n) VALUES(?,?,?,1)
   ON CONFLICT(day,source,status) DO UPDATE SET n=n+1`).bind(spDay(now),source,status).run();
  return true;
 }catch(err){console.error('WHATSAPP_LOG_FAILED',String(err?.message||err));return false}
}
// Runs a send and records its result (sent, or failed with the error; an error marked skipped = stopped on
// purpose before sending). The send's own result or error is kept.
export async function trackWhatsapp(db,entry,send){
 let result;
 try{result=await send()}catch(e){await logWhatsapp(db,{...entry,status:e?.skipped?'skipped':'failed',error:String(e?.message||e)});throw e}
 await logWhatsapp(db,{...entry,status:'sent'});return result;
}

const DAY=86400000;
// Filters: source, unit, status, from/to (YYYY-MM-DD, São Paulo), q (name), before (id, for "ver mais").
export async function whatsappLogList(db,f={},now=Date.now()){
 await ensureWhatsappLog(db);
 const day=/^\d{4}-\d{2}-\d{2}$/;
 const from=day.test(f.from||'')?Date.parse(f.from+'T00:00:00-03:00'):now-7*DAY;
 const to=day.test(f.to||'')?Date.parse(f.to+'T00:00:00-03:00')+DAY:now+60000;
 const where=['created_at>=?','created_at<?'],args=[from,to];
 if(SOURCES[f.source]){where.push('source=?');args.push(f.source)}
 if(['bike','gym','club'].includes(f.unit)){where.push('unit=?');args.push(f.unit)}
 if(['sent','failed','skipped'].includes(f.status)){where.push('status=?');args.push(f.status)}
 const q=String(f.q||'').trim().slice(0,60);if(q){where.push("name LIKE ? ESCAPE '\\'");args.push('%'+q.replace(/[\\%_]/g,m=>'\\'+m)+'%')}
 const before=Math.floor(Number(f.before)||0);if(before>0){where.push('id<?');args.push(before)}
 const limit=Math.min(100,Math.max(1,Math.floor(Number(f.limit)||50)));
 const rows=(await db.prepare(`SELECT id,created_at,source,unit,member_ref,name,phone_mask,kind,flow_id,label,status,error,actor
  FROM club_whatsapp_log WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`).bind(...args,limit+1).all()).results||[];
 return {items:rows.slice(0,limit),more:rows.length>limit,next:rows.length>limit?rows[limit-1].id:null};
}
// Today and the last 7 days, by origin and result (from the daily counter).
export async function whatsappLogSummary(db,now=Date.now()){
 await ensureWhatsappLog(db);
 const today=spDay(now),first=spDay(now-6*DAY);
 const rows=(await db.prepare('SELECT day,source,status,n FROM club_whatsapp_daily WHERE day>=? AND day<=?').bind(first,today).all()).results||[];
 const pack=list=>{const o={sent:0,failed:0,skipped:0,by_source:{}};for(const r of list){o[r.status]=(o[r.status]||0)+Number(r.n);const s=o.by_source[r.source]??={sent:0,failed:0,skipped:0};s[r.status]+=Number(r.n)}return o};
 return {today:pack(rows.filter(r=>r.day===today)),week:pack(rows),from:first,to:today};
}
export async function purgeWhatsappLog(db,now=Date.now()){
 await ensureWhatsappLog(db);
 await db.prepare('DELETE FROM club_whatsapp_log WHERE created_at<?').bind(now-KEEP_DAYS*DAY).run();
 await db.prepare('DELETE FROM club_whatsapp_daily WHERE day<?').bind(spDay(now-KEEP_DAYS*DAY)).run();
}
