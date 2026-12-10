// Faltas: students who booked a class and did not come (EVO status 1).
// The page ranks who misses most; each automation keeps a list of new
// absences and, at its scheduled time, queues one ChatPro flow per student.
// The journey engine sends them one at a time (shared 30 s gap) and checks
// everything again right before each send.
import {localParts,parseJSON,utcStamp,phoneFrom} from './journey-data.mjs';
import {sendHistory} from './rescue.mjs';

const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const OPT_OUT=/não deseja contato|nao deseja contato|revogou.*whatsapp/i;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
export const ABSENCE_LIMIT=50,MAX_BACK_DAYS=60;
const addDays=(d,n)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
const int=(v,min,max,def)=>{const n=Math.floor(Number(v));return Number.isFinite(n)?Math.min(max,Math.max(min,n)):def};
const stamp=t=>{try{return Date.parse(utcStamp(String(t||'')))}catch{return NaN}};

export async function setupAbsences(db){
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS club_absence_automations(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,name TEXT NOT NULL,flow_id TEXT NOT NULL,min_absences INTEGER NOT NULL DEFAULT 1,window_days INTEGER NOT NULL DEFAULT 30,schedules_json TEXT NOT NULL DEFAULT '[]',spam_days INTEGER NOT NULL DEFAULT 0,authorize_all INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 0,deleted INTEGER NOT NULL DEFAULT 0,activated_at TEXT,actor TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS club_absence_sends(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,automation_id INTEGER NOT NULL,student_id TEXT NOT NULL,name TEXT,phone TEXT,flow_id TEXT NOT NULL,absence_key TEXT NOT NULL,absence_date TEXT,absences INTEGER,slot TEXT,status TEXT NOT NULL,detail TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(unit,automation_id,student_id,absence_key))"),
  db.prepare('CREATE INDEX IF NOT EXISTS idx_absence_sends_status ON club_absence_sends(status,id)'),
  db.prepare('CREATE INDEX IF NOT EXISTS idx_absence_sends_student ON club_absence_sends(unit,student_id)'),
  // The same absence never produces two messages, whichever automation found it.
  db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS uq_absence_once ON club_absence_sends(unit,student_id,absence_key) WHERE status IN ('queued','sending','accepted','uncertain')"),
  db.prepare("CREATE TABLE IF NOT EXISTS club_absence_runs(unit TEXT NOT NULL,automation_id INTEGER NOT NULL,slot TEXT NOT NULL,queued INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,PRIMARY KEY(unit,automation_id,slot))")
 ]);
}

export const schedulesOf=a=>parseJSON(a.schedules_json||'[]',[]).filter(s=>Array.isArray(s.days)&&/^\d\d:\d\d$/.test(String(s.time)));
export function validSchedules(input){
 if(!Array.isArray(input)||!input.length||input.length>12)throw Error('DIAS_OU_HORARIO_INVALIDOS');
 return input.map(x=>{if(!Array.isArray(x.days)||!x.days.length||x.days.some(d=>!/^[0-6]$/.test(String(d)))||!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x.time)))throw Error('DIAS_OU_HORARIO_INVALIDOS');return {days:[...new Set(x.days.map(String))].sort(),time:String(x.time)}});
}
// The latest scheduled time of a given day that is not after `now`, as "YYYY-MM-DD HH:MM".
export function dueSlot(a,now=new Date()){
 const p=localParts(now),wd=String(new Date(p.day+'T12:00:00Z').getUTCDay()),hm=p.time;
 const t=schedulesOf(a).filter(s=>s.days.map(String).includes(wd)&&s.time<=hm).map(s=>s.time).sort().pop();
 return t?p.day+' '+t:null;
}
export function nextRun(a,now=new Date()){
 for(let i=0;i<8;i++){
  const day=localParts(+new Date(now)+i*864e5).day,wd=String(new Date(day+'T12:00:00Z').getUTCDay());
  const t=schedulesOf(a).filter(s=>s.days.map(String).includes(wd)).map(s=>Date.parse(day+'T'+s.time+':00-03:00')).filter(t=>t>+new Date(now)).sort((x,y)=>x-y)[0];
  if(t)return new Date(t).toISOString();
 }
 return null;
}

// Every booking state in a period: 0 presença, 1 falta, 2 falta justificada.
async function states(db,unit,from,to){
 return all(db,"SELECT evo_member_id id,id_activity_session k,attendance_date d,start_time t,activity_name a,evo_status s,raw_json r FROM evo_member_attendance_states WHERE unit=? AND attendance_date BETWEEN ? AND ? ORDER BY attendance_date,start_time",unit,from,to);
}
// Name and WhatsApp number of each student (EVO master, else the name from the class list).
async function profiles(db,unit,ids){
 const out=new Map();if(!ids.length)return out;
 for(let i=0;i<ids.length;i+=400){
  const part=ids.slice(i,i+400);
  for(const m of await all(db,'SELECT evo_member_id id,personal_json p,contacts_json c FROM evo_member_master WHERE unit=? AND evo_member_id IN (SELECT value FROM json_each(?))',unit,JSON.stringify(part))){
   const p=parseJSON(m.p,{});out.set(String(m.id),{name:p.name||[p.firstName,p.lastName].filter(Boolean).join(' ')||null,phone:phoneFrom(m.c,p)});
  }
 }
 return out;
}
async function optOuts(db,unit){
 const rows=await all(db,"SELECT evo_member_id id,note FROM club_new_student_interventions WHERE unit=?",unit).catch(()=>[]);
 return new Set(rows.filter(r=>OPT_OUT.test(r.note||'')).map(r=>String(r.id)));
}
async function consents(db,unit,now){
 const at=new Date(now).toISOString();
 const rows=await all(db,'SELECT student_id id,phone FROM club_journey_consents WHERE unit=? AND revoked_at IS NULL AND consented_at<=? AND expires_at>?',unit,at,at).catch(()=>[]);
 return new Set(rows.map(r=>r.id+'|'+r.phone));
}
const nameOf=(row,prof)=>prof?.name||parseJSON(row?.r,{}).name||'Aluno';

// Ranking and indicators for the period.
export async function absencesView(db,unit,query={},now=new Date()){
 await setupAbsences(db);
 const today=localParts(now).day;
 const from=DATE.test(query.from||'')?query.from:today.slice(0,8)+'01',to=DATE.test(query.to||'')?query.to:today;
 const rows=await states(db,unit,from,to);
 const by=new Map(),act=new Map(),hour=new Map(),wd=new Map();
 const tot={bookings:0,present:0,absences:0,justified:0};
 for(const r of rows){
  const s=Number(r.s);tot.bookings++;if(s===0)tot.present++;else if(s===1)tot.absences++;else if(s===2)tot.justified++;
  const k=String(r.id);if(!by.has(k))by.set(k,{id:k,present:0,absences:0,justified:0,list:[],row:r});
  const m=by.get(k);m.row=r;if(s===0)m.present++;else if(s===1){m.absences++;m.list.push({date:r.d,time:r.t||'',activity:r.a||''})}else if(s===2)m.justified++;
  for(const [map,key] of [[act,r.a||'Sem nome'],[hour,String(r.t||'').slice(0,5)||'—'],[wd,String(new Date(r.d+'T12:00:00Z').getUTCDay())]]){
   if(!map.has(key))map.set(key,{key,bookings:0,absences:0});const g=map.get(key);g.bookings++;if(s===1)g.absences++;
  }
 }
 const ids=[...by.values()].filter(m=>m.absences).map(m=>m.id);
 const [prof,history,sync]=await Promise.all([profiles(db,unit,ids),sendHistory(db,unit),db.prepare('SELECT MAX(synced_at) at FROM evo_member_attendance_states WHERE unit=?').bind(unit).first()]);
 const students=[...by.values()].filter(m=>m.absences).map(m=>{
  const p=prof.get(m.id),last=m.list.at(-1),sends=history.get(m.id)||[];
  return {id:m.id,name:nameOf(m.row,p),hasPhone:!!p?.phone,absences:m.absences,present:m.present,justified:m.justified,rate:m.absences/(m.absences+m.present),lastAbsence:last,list:m.list.slice(-20).reverse(),lastSend:sends[0]||null};
 }).sort((a,b)=>b.absences-a.absences||b.rate-a.rate||a.name.localeCompare(b.name,'pt-BR'));
 const groups=map=>[...map.values()].map(g=>({...g,rate:g.bookings?g.absences/g.bookings:0}));
 return {ok:true,unit,from,to,today,syncedAt:sync?.at||null,totals:{...tot,students:students.length,rate:(tot.present+tot.absences)?tot.absences/(tot.present+tot.absences):0},
  byActivity:groups(act).sort((a,b)=>b.absences-a.absences||b.bookings-a.bookings),
  byHour:groups(hour).sort((a,b)=>a.key.localeCompare(b.key)),
  byWeekday:groups(wd).sort((a,b)=>a.key.localeCompare(b.key)),
  students,...await automationsView(db,unit,now)};
}

// The day a list is about: yesterday by default; another past day can be looked up.
export function listDay(now=new Date(),day){
 const today=localParts(now).day,y=addDays(today,-1);
 if(day==null||day==='')return y;
 const d=String(day);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||d>y||d<addDays(today,-MAX_BACK_DAYS))throw Error('DIA_INVALIDO');
 return d;
}
// Who is on an automation's list: students with an unjustified absence on `day`
// (yesterday by default) that has not produced a message yet, with at least N
// absences in the window ending that day.
export async function candidates(db,unit,a,now=new Date(),cache={},day){
 const target=listDay(now,day),win=int(a.window_days,1,90,30);
 const key=unit+'|'+win+'|'+target;
 cache[key]??=await states(db,unit,addDays(target,-win),target);
 const per=new Map(),came=new Map();
 for(const r of cache[key]){const k=String(r.id);
  if(Number(r.s)===1){if(!per.has(k))per.set(k,[]);per.get(k).push(r);}
  else if(Number(r.s)===0&&r.d===target){if(!came.has(k))came.set(k,[]);came.get(k).push(r);}}
 cache.done??={};cache.taken??=new Set((await all(db,"SELECT student_id,absence_key FROM club_absence_sends WHERE unit=? AND status IN ('queued','sending','accepted','uncertain')",unit)).map(r=>r.student_id+'|'+r.absence_key));cache.done[a.id]??=!a.id?new Map():new Map((await all(db,'SELECT student_id,absence_key,status,id FROM club_absence_sends WHERE unit=? AND automation_id=?',unit,a.id)).map(r=>[r.student_id+'|'+r.absence_key,r]));
 const found=[];
 for(const [id,list] of per){
  const last=list.at(-1);if(last.d!==target)continue;
  const count=list.filter(r=>r.d>addDays(last.d,-win)&&r.d<=last.d).length;
  if(count<int(a.min_absences,1,20,1))continue;
  if(cache.done[a.id].has(id+'|'+last.k)||cache.taken.has(id+'|'+last.k))continue;
  // Came to another class in the same period of the day (before or after the
  // missed one): no absence message. A class in another period is a separate booking.
  const later=(came.get(id)||[]).find(r=>String(r.k)!==String(last.k)&&samePeriod(r.t,last.t));
  found.push({id,row:last,key:String(last.k),date:last.d,time:last.t||'',activity:last.a||'',count,later:later?{time:later.t||'',activity:later.a||''}:null});
 }
 if(!found.length)return [];
 cache.prof??=new Map();const missing=found.map(c=>c.id).filter(id=>!cache.prof.has(id));
 for(const [k,v] of await profiles(db,unit,missing))cache.prof.set(k,v);
 cache.history??=await sendHistory(db,unit);cache.opt??=await optOuts(db,unit);cache.consent??=await consents(db,unit,now);
 cache.queued??=new Set((await all(db,"SELECT student_id FROM club_absence_sends WHERE unit=? AND status IN ('queued','sending')",unit)).map(r=>String(r.student_id)));
 return found.map(c=>{
  const p=cache.prof.get(c.id),sends=cache.history.get(c.id)||[];
  return {id:c.id,name:nameOf(c.row,p),phone:p?.phone||'',key:c.key,date:c.date,time:c.time,activity:c.activity,count:c.count,lastSend:sends[0]||null,cameLater:c.later,
   blocked:c.later?'VEIO_EM_OUTRA_AULA':blockOf({phone:p?.phone,optOut:cache.opt.has(c.id),sends,spamDays:a.spam_days,consent:!!a.authorize_all||cache.consent.has(c.id+'|'+(p?.phone||'')),queued:cache.queued.has(c.id),now})};
 }).sort((x,y)=>y.count-x.count||y.date.localeCompare(x.date)||x.name.localeCompare(y.name,'pt-BR'));
}
function blockOf({phone,optOut,sends,spamDays,consent,queued,now}){
 if(optOut)return 'PEDIU_PARA_NAO_RECEBER';
 if(!phone)return 'SEM_CELULAR';
 if(queued)return 'NA_FILA';
 const days=Number(spamDays)||0;
 if(days>0&&sends[0]&&+new Date(now)-Date.parse(sends[0].at)<days*864e5)return 'RECEBEU_RECENTE';
 if(!consent)return 'SEM_AUTORIZACAO';
 return null;
}

async function automationsView(db,unit,now){
 const autos=await all(db,'SELECT * FROM club_absence_automations WHERE unit=? AND deleted=0 ORDER BY min_absences DESC,id',unit);
 const cache={},since=+new Date(now)-30*864e5;
 const recent=await all(db,"SELECT id,automation_id,student_id,name,flow_id,absence_date,absences,status,detail,created_at,updated_at FROM club_absence_sends WHERE unit=? ORDER BY id DESC LIMIT 300",unit);
 return {automations:await Promise.all(autos.map(async a=>{
  const list=await candidates(db,unit,a,now,cache),mine=recent.filter(r=>r.automation_id===a.id);
  return {id:a.id,name:a.name,flowId:a.flow_id,minAbsences:a.min_absences,windowDays:a.window_days,spamDays:a.spam_days,authorizeAll:!!a.authorize_all,enabled:!!a.enabled,activatedAt:a.activated_at,schedules:schedulesOf(a),nextRun:a.enabled?nextRun(a,now):null,
   day:listDay(now),list:list.map(({phone,...c})=>c),
   queue:mine.filter(r=>['queued','sending'].includes(r.status)).map(r=>({id:r.id,studentId:r.student_id,name:r.name,status:r.status})),
   sent:mine.filter(r=>r.status==='accepted').slice(0,10).map(r=>({id:r.id,studentId:r.student_id,name:r.name,date:r.absence_date,count:r.absences,at:r.updated_at})),
   problems:mine.filter(r=>['failed_before_send','uncertain','blocked'].includes(r.status)&&stamp(r.updated_at)>=since).slice(0,30).map(r=>({id:r.id,studentId:r.student_id,name:r.name,status:r.status,reason:r.status==='uncertain'?'CHATPRO_NAO_CONFIRMOU':r.status==='failed_before_send'?'CHATPRO_RECUSOU':String(r.detail||''),detail:r.status==='failed_before_send'?String(r.detail||'').slice(0,200):null,at:r.updated_at}))};
 }))};
}

async function queue(db,unit,a,ids,slot,now,day){
 const list=await candidates(db,unit,a,now,{},day),by=new Map(list.map(c=>[c.id,c])),at=new Date(now).toISOString();
 const ok=(ids?ids.filter(id=>by.has(id)):[...by.keys()]).filter(id=>!by.get(id).blocked);
 if(ok.length)await db.batch(ok.map(id=>{const c=by.get(id);return db.prepare("INSERT OR IGNORE INTO club_absence_sends(unit,automation_id,student_id,name,phone,flow_id,absence_key,absence_date,absences,slot,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,'queued',?,?)").bind(unit,a.id,id,c.name,c.phone,a.flow_id,c.key,c.date,c.count,slot,at,at)}));
 return {queued:ok.length,skipped:(ids||[...by.keys()]).length-ok.length};
}

export async function absenceAction(db,unit,b,actor,adapters={},now=new Date()){
 await setupAbsences(db);
 const action=String(b.action||''),at=new Date(now).toISOString(),who=String(actor?.email||actor?.username||actor?.id||'admin').slice(0,120);
 // Who would receive with these settings now (also before the automation is saved).
 if(action==='preview'){
  const min=int(b.minAbsences,1,20,1),win=int(b.windowDays,1,90,30),saved=b.id?await db.prepare('SELECT * FROM club_absence_automations WHERE unit=? AND id=? AND deleted=0').bind(unit,Number(b.id)).first():null;
  const a={...(saved||{id:0,enabled:0,activated_at:null}),min_absences:min,window_days:win,spam_days:0,authorize_all:b.authorizeAll===true?1:0};
  const day=listDay(now,b.day);
  return {ok:true,day,list:(await candidates(db,unit,a,now,{},day)).map(({phone,...c})=>c)};
 }
 if(actor?.role!=='admin')throw Error('SOMENTE_ADMINISTRADOR');
 const get=async id=>{const a=await db.prepare('SELECT * FROM club_absence_automations WHERE unit=? AND id=? AND deleted=0').bind(unit,Number(id)).first();if(!a)throw Error('AUTOMACAO_NAO_ENCONTRADA');return a};
 if(action==='save'){
  const name=String(b.name||'').trim(),flow=String(b.flowId||''),min=Number(b.minAbsences),win=Number(b.windowDays),spam=Number(b.spamDays??0),on=b.enabled===true;
  if(!name||name.length>80||!/^\d{1,15}$/.test(flow)||Number(flow)<=0||!Number.isInteger(min)||min<1||min>20||!Number.isInteger(win)||win<1||win>90||!Number.isInteger(spam)||spam<0||spam>90)throw Error('CONFIGURACAO_INVALIDA');
  const sched=validSchedules(b.schedules);
  if(on&&adapters.validateFlow)await adapters.validateFlow(unit,flow);
  const prev=b.id?await get(b.id):null;
  // A new activation starts the list from the day before; edits keep it.
  const activated=on?(prev?.enabled&&prev.activated_at?prev.activated_at:at):null;
  if(prev)await db.prepare('UPDATE club_absence_automations SET name=?,flow_id=?,min_absences=?,window_days=?,schedules_json=?,spam_days=?,authorize_all=?,enabled=?,activated_at=?,actor=?,updated_at=? WHERE id=?').bind(name,flow,min,win,JSON.stringify(sched),spam,b.authorizeAll===true?1:0,on?1:0,activated,who,at,prev.id).run();
  else await db.prepare('INSERT INTO club_absence_automations(unit,name,flow_id,min_absences,window_days,schedules_json,spam_days,authorize_all,enabled,activated_at,actor,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(unit,name,flow,min,win,JSON.stringify(sched),spam,b.authorizeAll===true?1:0,on?1:0,activated,who,at,at).run();
  // Paused or edited: what was waiting is not sent with the old settings.
  if(prev&&(!on||prev.flow_id!==flow))await db.prepare("UPDATE club_absence_sends SET status='blocked',detail='AUTOMACAO_PAUSADA_OU_EDITADA',updated_at=? WHERE automation_id=? AND status='queued'").bind(at,prev.id).run();
  return {ok:true};
 }
 if(action==='delete'){
  const a=await get(b.id);
  await db.batch([db.prepare('UPDATE club_absence_automations SET deleted=1,enabled=0,updated_at=? WHERE id=?').bind(at,a.id),db.prepare("UPDATE club_absence_sends SET status='blocked',detail='AUTOMACAO_EXCLUIDA',updated_at=? WHERE automation_id=? AND status='queued'").bind(at,a.id)]);
  return {ok:true};
 }
 if(b.confirm!==true)throw Error('CONFIRMACAO_OBRIGATORIA');
 if(action==='send-now'){
  const a=await get(b.id);if(!a.enabled)throw Error('AUTOMACAO_DEVE_ESTAR_ATIVA');
  const ids=[...new Set((Array.isArray(b.ids)?b.ids:[]).map(String))];
  if(!ids.length||ids.some(x=>!/^\d{1,15}$/.test(x)))throw Error('ALUNOS_INVALIDOS');
  if(ids.length>ABSENCE_LIMIT)throw Error('LIMITE_50_ALUNOS_POR_ENVIO');
  return {ok:true,...await queue(db,unit,a,ids,'now-'+localParts(now).slot,now,listDay(now,b.day))};
 }
 const id=Number(b.sendId);if(!Number.isSafeInteger(id)||id<=0)throw Error('ENVIO_INDIVIDUAL_OBRIGATORIO');
 if(action==='retry'){
  const r=await db.prepare("UPDATE club_absence_sends SET status='queued',detail=NULL,updated_at=? WHERE id=? AND unit=? AND status IN ('failed_before_send','blocked') AND automation_id IN (SELECT id FROM club_absence_automations WHERE enabled=1 AND deleted=0)").bind(at,id,unit).run().catch(()=>({meta:{changes:0}}));
  if(!r.meta?.changes)throw Error('REENVIO_NAO_SEGURO');return {ok:true};
 }
 if(action==='resolve'){
  const r=await db.prepare("UPDATE club_absence_sends SET status=?,detail=?,updated_at=? WHERE id=? AND unit=? AND status='uncertain'").bind(b.sent===true?'accepted':'failed_before_send',b.sent===true?'CONFERIDO_NO_CHATPRO_ENVIADO':'CONFERIDO_NO_CHATPRO_NAO_ENVIADO',at,id,unit).run();
  if(!r.meta?.changes)throw Error('ENVIO_JA_CONFERIDO');return {ok:true};
 }
 throw Error('ACAO_INVALIDA');
}

// Periods of the day: morning (before 12:00) and afternoon/evening (from 12:00).
export const periodOf=t=>String(t||'').slice(0,5)<'12:00'?'manha':'tarde_noite';
export const samePeriod=(a,b)=>!!a&&!!b&&periodOf(a)===periodOf(b);
// Right before a send: the absence is still unjustified, same phone, no opt-out, no recent message.
export async function absenceCheck(db,row,now=new Date()){
 const a=await db.prepare('SELECT * FROM club_absence_automations WHERE id=?').bind(row.automation_id).first();
 if(!a||a.deleted||!a.enabled)return {reason:'AUTOMACAO_PAUSADA_OU_EDITADA'};
 if(String(a.flow_id)!==String(row.flow_id))return {reason:'AUTOMACAO_PAUSADA_OU_EDITADA'};
 const twice=await db.prepare("SELECT 1 FROM club_absence_sends WHERE unit=? AND student_id=? AND absence_key=? AND id<>? AND status IN ('sending','accepted','uncertain')").bind(row.unit,row.student_id,row.absence_key,row.id).first();
 if(twice)return {reason:'FALTA_JA_AVISADA'};
 const st=await db.prepare('SELECT evo_status s,attendance_date d,start_time t FROM evo_member_attendance_states WHERE unit=? AND evo_member_id=? AND id_activity_session=?').bind(row.unit,row.student_id,row.absence_key).first();
 if(!st||Number(st.s)!==1)return {reason:'FALTA_JUSTIFICADA_OU_CORRIGIDA'};
 const others=(await db.prepare("SELECT start_time t FROM evo_member_attendance_states WHERE unit=? AND evo_member_id=? AND attendance_date=? AND evo_status=0 AND id_activity_session<>?").bind(row.unit,row.student_id,st.d,String(row.absence_key)).all()).results||[];
 if(others.some(o=>samePeriod(o.t,st.t)))return {reason:'VEIO_EM_OUTRA_AULA'};
 const p=(await profiles(db,row.unit,[String(row.student_id)])).get(String(row.student_id));
 const history=await sendHistory(db,row.unit,0,row.id),sends=history.get(String(row.student_id))||[];
 const reason=blockOf({phone:p?.phone,optOut:(await optOuts(db,row.unit)).has(String(row.student_id)),sends,spamDays:a.spam_days,consent:!!a.authorize_all||(await consents(db,row.unit,now)).has(row.student_id+'|'+(p?.phone||'')),queued:false,now});
 return {reason:reason==='RECEBEU_RECENTE'?'RECEBEU_MENSAGEM_RECENTE':reason,phone:p?.phone||'',name:p?.name||row.name};
}

// Called every minute by the journey engine. Scheduled lists are queued even when
// the minute's send is taken; one message goes out only when `canSend`.
export async function absenceTick(db,adapters,now=new Date(),{canSend=true}={}){
 await setupAbsences(db);
 const at=new Date(now).toISOString(),today=localParts(now).day;
 for(const a of await all(db,'SELECT * FROM club_absence_automations WHERE enabled=1 AND deleted=0')){
  const slot=dueSlot(a,now);if(!slot)continue;
  // A time earlier than the activation does not count, and a slot is queued once.
  if(a.activated_at&&Date.parse(slot.replace(' ','T')+':00-03:00')<Math.floor(stamp(a.activated_at)/60000)*60000)continue;
  const claim=await db.prepare('INSERT OR IGNORE INTO club_absence_runs(unit,automation_id,slot,created_at) VALUES(?,?,?,?)').bind(a.unit,a.id,slot,at).run();
  if(!claim.meta?.changes)continue;
  const r=await queue(db,a.unit,a,null,slot,now);
  await db.prepare('UPDATE club_absence_runs SET queued=? WHERE unit=? AND automation_id=? AND slot=?').bind(r.queued,a.unit,a.id,slot).run();
 }
 await db.prepare("UPDATE club_absence_sends SET status='uncertain',detail='EXECUCAO_INTERROMPIDA_CONFERIR_CHATPRO' WHERE status='sending' AND updated_at<?").bind(new Date(+now-600000).toISOString()).run();
 // A list is for its day: what did not go out by the next day is not sent late.
 await db.prepare("UPDATE club_absence_sends SET status='blocked',detail='JANELA_EXPIRADA',updated_at=? WHERE status='queued' AND created_at<?").bind(at,new Date(Date.parse(addDays(today,-1)+'T00:00:00-03:00')).toISOString()).run();
 if(!canSend)return false;
 for(let tries=0;tries<5;tries++){
  const row=await db.prepare("SELECT * FROM club_absence_sends WHERE status='queued' ORDER BY absences DESC,id LIMIT 1").first();if(!row)return false;
  const claim=await db.prepare("UPDATE club_absence_sends SET status='sending',updated_at=? WHERE id=? AND status='queued'").bind(at,row.id).run();if(!claim.meta?.changes)continue;
  const set=(status,detail)=>db.prepare('UPDATE club_absence_sends SET status=?,detail=?,updated_at=? WHERE id=?').bind(status,detail,new Date().toISOString(),row.id).run();
  let check;try{check=await absenceCheck(db,row,now)}catch(e){await set('blocked',String(e.message||'FALHA_VERIFICACAO').slice(0,200));continue}
  if(check.reason){await set('blocked',check.reason);continue}
  await db.prepare('UPDATE club_absence_sends SET phone=?,name=? WHERE id=?').bind(check.phone,check.name,row.id).run();
  try{
   const result=await adapters.send({unit:row.unit,studentId:row.student_id,studentName:check.name,phone:check.phone,flow:Number(row.flow_id),hasOptIn:true,journey:true,batchId:'absence-'+row.id},async()=>{const c=await absenceCheck(db,row,adapters.clock?adapters.clock():new Date());if(c.reason)throw Error(c.reason);if(c.phone!==check.phone)throw Error('TELEFONE_ALTERADO');});
   await set('accepted',JSON.stringify({provider:'ChatPro',providerId:result?.providerId||null,contactCreated:!!result?.contactCreated}));
   await adapters.recordContact?.({unit:row.unit,studentId:row.student_id,journey:true,batchId:'absence-'+row.id,hasOptIn:true},Number(row.flow_id)).catch(()=>{});
  }catch(e){
   const cur=await db.prepare('SELECT status FROM club_absence_sends WHERE id=?').bind(row.id).first();
   if(cur?.status!=='accepted'){const reason=String(e.message||'FALHA_CHATPRO').slice(0,200);await set(e.beforeSend===true?(/^(AUTOMACAO_PAUSADA_OU_EDITADA|FALTA_JA_AVISADA|FALTA_JUSTIFICADA_OU_CORRIGIDA|VEIO_EM_OUTRA_AULA|PEDIU_PARA_NAO_RECEBER|SEM_CELULAR|RECEBEU_MENSAGEM_RECENTE|SEM_AUTORIZACAO|TELEFONE_ALTERADO)$/.test(reason)?'blocked':'failed_before_send'):'uncertain',reason);}
  }
  return true;
 }
 return false;
}
