// "Resgate e conversão": students who came to class and have no active plan.
// The admin picks who gets a ChatPro flow; the journey engine sends one message
// per minute and re-checks everything right before each send.
import {loadJourneyPeople,loadJourneyFactsMany,loadJourneyFacts,localParts,parseJSON,journeyRemoved,resolvePerson,utcStamp} from './journey-data.mjs';
import {consentFor} from './journey-automations.mjs';

const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const day=v=>String(v||'').slice(0,10);
const OPT_OUT=/não deseja contato|nao deseja contato|revogou.*whatsapp/i;
export const RESCUE_LIMIT=50;

export async function setupRescue(db){
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS club_rescue_sends(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,batch_id TEXT NOT NULL,student_id TEXT NOT NULL,name TEXT,phone TEXT,flow_id TEXT NOT NULL,status TEXT NOT NULL,detail TEXT,authorize_all INTEGER NOT NULL DEFAULT 0,spam_days INTEGER NOT NULL DEFAULT 7,actor TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)"),
  db.prepare('CREATE INDEX IF NOT EXISTS idx_rescue_sends_status ON club_rescue_sends(status,id)'),
  db.prepare('CREATE INDEX IF NOT EXISTS idx_rescue_sends_student ON club_rescue_sends(unit,student_id)')
 ]);
}

// Same rule as checkout: status 1/active, already started, not ended, not cancelled.
export function activeContract(contracts,today){
 return contracts.find(c=>['1','active','ativo'].includes(String(c.membership_status||'').trim().toLowerCase())&&(!day(c.start_date)||day(c.start_date)<=today)&&(!day(c.end_date)||day(c.end_date)>=today)&&(!day(c.cancel_date)||day(c.cancel_date)>today))||null;
}
export function lastPlan(contracts,today){
 return [...contracts].filter(c=>day(c.start_date)&&day(c.start_date)<=today).sort((a,b)=>day(b.end_date||b.start_date).localeCompare(day(a.end_date||a.start_date)))[0]||null;
}

// Every WhatsApp the system recorded for each EVO id, newest first.
export async function sendHistory(db,unit,skipRescueId=0,skipAbsenceId=0){
 const [journey,rescue,absence,notes,birthday,welcome,missions]=await Promise.all([
  all(db,"SELECT student_id id,flow_id flow,created_at at FROM club_journey_deliveries WHERE unit=? AND status IN ('accepted','sending','uncertain')",unit).catch(()=>[]),
  all(db,"SELECT student_id id,flow_id flow,updated_at at FROM club_rescue_sends WHERE unit=? AND id<>? AND status IN ('accepted','sending','uncertain')",unit,skipRescueId).catch(()=>[]),
  all(db,"SELECT student_id id,flow_id flow,updated_at at FROM club_absence_sends WHERE unit=? AND id<>? AND status IN ('accepted','sending','uncertain')",unit,skipAbsenceId).catch(()=>[]),
  all(db,"SELECT evo_member_id id,note,created_at at FROM club_new_student_interventions WHERE unit=? AND note LIKE '[CHATPRO:%' AND note NOT LIKE '[CHATPRO:journey-%' AND note NOT LIKE '[CHATPRO:rescue-%' AND note NOT LIKE '[CHATPRO:absence-%'",unit).catch(()=>[]),
  all(db,"SELECT member_id id,flow_id flow,sent_at at FROM club_whatsapp_birthday_dispatch WHERE unit=? AND status='sent'",unit).catch(()=>[]),
  all(db,"SELECT evo_member_id id,flow_id flow,sent_at at FROM club_whatsapp_new_dispatch WHERE unit=? AND status='sent'",unit).catch(()=>[]),
  all(db,"SELECT member_id id,flow_id flow,updated_at at FROM club_whatsapp_mission_dispatch WHERE state='sent'").catch(()=>[])
 ]);
 const out=new Map(),add=(rows,source)=>{for(const r of rows){let at;try{at=utcStamp(String(r.at||''))}catch{at=null}if(!at)continue;const flow=r.flow??String(r.note||'').match(/Fluxo (\d+)/)?.[1]??null;const k=String(r.id);if(!out.has(k))out.set(k,[]);out.get(k).push({at,flowId:flow==null?null:String(flow),source});}};
 add(journey,'jornada');add(rescue,'resgate');add(absence,'faltas');add(notes,'whatsapp');add(birthday,'aniversario');add(welcome,'boas-vindas');add(missions,'missao');
 for(const list of out.values())list.sort((a,b)=>b.at.localeCompare(a.at));
 return out;
}
const sendsOf=(history,ids)=>ids.flatMap(id=>history.get(String(id))||[]).sort((a,b)=>b.at.localeCompare(a.at));

// Why a student cannot be picked (or null). Order: the hardest stop first.
function blockOf({p,f,active,sends,days,queued,now}){
 if(active)return 'TEM_PLANO_ATIVO';
 if(!f?.present?.length)return 'SEM_AULA';
 if(journeyRemoved(f.contacts))return 'REMOVIDO_DA_JORNADA';
 if(f.contacts.some(c=>OPT_OUT.test(c.note||'')))return 'PEDIU_PARA_NAO_RECEBER';
 if(p.ambiguous||p.identityReason)return 'CONFLITO_CADASTRO';
 if(!p.phone)return 'SEM_CELULAR';
 if(queued)return 'NA_FILA';
 if(days>0&&sends[0]&&+new Date(now)-Date.parse(sends[0].at)<days*864e5)return 'RECEBEU_RECENTE';
 return null;
}
const clampDays=v=>{const n=Math.floor(Number(v));return Number.isFinite(n)?Math.min(90,Math.max(0,n)):7};

export async function rescueList(db,unit,query={},now=new Date()){
 await setupRescue(db);
 const today=localParts(now).day,days=clampDays(query.days??7);
 const from=/^\d{4}-\d{2}-\d{2}$/.test(query.from||'')?query.from:today.slice(0,8)+'01',to=/^\d{4}-\d{2}-\d{2}$/.test(query.to||'')?query.to:today;
 const everyone=await loadJourneyPeople(db,unit,now);
 const people=everyone.filter(p=>!p.wellhubId&&!p.totalpassId);
 const [facts,contracts,history,queue,recent]=await Promise.all([
  loadJourneyFactsMany(db,unit,people,now),
  all(db,'SELECT evo_member_id,membership_name,membership_status,start_date,end_date,cancel_date FROM evo_member_contracts WHERE unit=?',unit),
  sendHistory(db,unit),
  all(db,"SELECT student_id FROM club_rescue_sends WHERE unit=? AND status IN ('queued','sending')",unit),
  all(db,"SELECT id,student_id,name,flow_id,status,detail,created_at,updated_at FROM club_rescue_sends WHERE unit=? ORDER BY id DESC LIMIT 200",unit)
 ]);
 const byMember=new Map();for(const c of contracts){const k=String(c.evo_member_id);if(!byMember.has(k))byMember.set(k,[]);byMember.get(k).push(c);}
 const queued=new Set(queue.map(q=>String(q.student_id)));
 const students=[];
 for(const p of people){
  const f=facts.get(p.id);if(!f?.present?.length)continue;
  const last=f.present.at(-1).day;if(last<from||last>to)continue;
  const cs=p.memberIds.flatMap(id=>byMember.get(String(id))||[]),active=activeContract(cs,today);if(active)continue;
  const plan=lastPlan(cs,today),sends=sendsOf(history,p.ids);
  students.push({id:p.id,name:p.name,registered:p.day,classes:f.present.length,lastClass:last,daysSinceClass:Math.max(0,Math.round((Date.parse(today+'T12:00:00Z')-Date.parse(last+'T12:00:00Z'))/864e5)),
   pastPlan:plan?{name:plan.membership_name||'Plano',end:day(plan.cancel_date||plan.end_date)||null}:null,
   lastSend:sends[0]||null,sendsInWindow:days?sends.filter(s=>+new Date(now)-Date.parse(s.at)<days*864e5).length:0,
   blocked:blockOf({p,f,active,sends,days,queued:queued.has(p.id),now})});
 }
 students.sort((a,b)=>b.lastClass.localeCompare(a.lastClass)||a.name.localeCompare(b.name));
 const names=new Map(everyone.map(p=>[p.id,p.name]));
 const since=+new Date(now)-30*864e5,stamp=t=>Date.parse(utcStamp(String(t)));
 return {ok:true,from,to,days,students,
  aggregatorsOut:everyone.length-people.length,
  queue:{count:queue.length},
  recent:recent.filter(r=>['accepted','sending','queued'].includes(r.status)).slice(0,30).map(r=>({id:r.id,studentId:r.student_id,name:r.name||names.get(r.student_id)||r.student_id,flowId:r.flow_id,status:r.status,at:r.updated_at})),
  problems:recent.filter(r=>['failed_before_send','uncertain','blocked'].includes(r.status)&&stamp(r.updated_at)>=since).slice(0,50).map(r=>({id:r.id,studentId:r.student_id,name:r.name||names.get(r.student_id)||r.student_id,flowId:r.flow_id,status:r.status,reason:r.status==='uncertain'?'CHATPRO_NAO_CONFIRMOU':r.status==='failed_before_send'?'CHATPRO_RECUSOU':String(r.detail||''),detail:r.status==='failed_before_send'?String(r.detail||'').slice(0,200):null,at:r.updated_at}))};
}

export async function rescueAction(db,unit,b,who,now=new Date()){
 await setupRescue(db);
 const action=String(b.action||''),at=new Date(now).toISOString();
 if(b.confirm!==true)throw Error('CONFIRMACAO_OBRIGATORIA');
 if(action==='rescue-send'){
  const ids=[...new Set((Array.isArray(b.ids)?b.ids:[]).map(String))],flow=String(b.flowId||''),days=clampDays(b.days);
  if(!ids.length||ids.some(x=>!/^[0-9]{1,15}$/.test(x)))throw Error('ALUNOS_INVALIDOS');
  if(ids.length>RESCUE_LIMIT)throw Error('LIMITE_50_ALUNOS_POR_ENVIO');
  if(!/^\d{1,15}$/.test(flow)||Number(flow)<=0)throw Error('FLUXO_INVALIDO');
  // Selection is by student, so eligibility is checked again regardless of the period.
  const list=await rescueList(db,unit,{from:'2000-01-01',to:'2999-12-31',days},now),by=new Map(list.students.map(s=>[s.id,s]));
  const ok=ids.filter(id=>by.has(id)&&!by.get(id).blocked);
  if(!ok.length)return {ok:true,queued:0,skipped:ids.length};
  const batch='rescue-'+localParts(now).slot.replace(/[^0-9]/g,'')+'-'+crypto.randomUUID().slice(0,8);
  await db.batch(ok.map(id=>db.prepare("INSERT INTO club_rescue_sends(unit,batch_id,student_id,name,flow_id,status,authorize_all,spam_days,actor,created_at,updated_at) VALUES(?,?,?,?,?,'queued',?,?,?,?,?)").bind(unit,batch,id,by.get(id).name,flow,b.authorizeAll===true?1:0,days,String(who).slice(0,120),at,at)));
  return {ok:true,queued:ok.length,skipped:ids.length-ok.length};
 }
 const id=Number(b.sendId);if(!Number.isSafeInteger(id)||id<=0)throw Error('ENVIO_INDIVIDUAL_OBRIGATORIO');
 if(action==='rescue-retry'){
  const r=await db.prepare("UPDATE club_rescue_sends SET status='queued',detail=NULL,updated_at=? WHERE id=? AND unit=? AND status IN ('failed_before_send','blocked')").bind(at,id,unit).run();
  if(!r.meta?.changes)throw Error('REENVIO_NAO_SEGURO');return {ok:true};
 }
 if(action==='rescue-resolve'){
  const r=await db.prepare("UPDATE club_rescue_sends SET status=?,detail=?,updated_at=? WHERE id=? AND unit=? AND status='uncertain'").bind(b.sent===true?'accepted':'failed_before_send',b.sent===true?'CONFERIDO_NO_CHATPRO_ENVIADO':'CONFERIDO_NO_CHATPRO_NAO_ENVIADO',at,id,unit).run();
  if(!r.meta?.changes)throw Error('ENVIO_JA_CONFERIDO');return {ok:true};
 }
 throw Error('ACAO_INVALIDA');
}

// Checks one queued student right before sending (also inside the provider call).
export async function rescueCheck(db,unit,studentId,spamDays,sendId,now=new Date()){
 const p=(await loadJourneyPeople(db,unit,now)).find(x=>x.id===String(studentId));
 if(!p)return {reason:'FORA_DA_JORNADA'};
 // This send's own row is not a previous message.
 const [f,cs,history]=await Promise.all([loadJourneyFacts(db,unit,p,now),all(db,`SELECT membership_status,start_date,end_date,cancel_date FROM evo_member_contracts WHERE unit=? AND evo_member_id IN (${p.memberIds.map(()=>'?').join(',')||"''"})`,unit,...p.memberIds),sendHistory(db,unit,Number(sendId)||0)]);
 const sends=sendsOf(history,p.ids);
 const reason=blockOf({p,f,active:activeContract(cs,localParts(now).day),sends,days:Number(spamDays)||0,queued:false,now});
 return {reason:reason==='RECEBEU_RECENTE'?'RECEBEU_MENSAGEM_RECENTE':reason,person:p};
}

// Called by the journey engine tick when it still has a send slot.
export async function rescueTick(db,adapters,now=new Date()){
 await setupRescue(db);
 await db.prepare("UPDATE club_rescue_sends SET status='uncertain',detail='EXECUCAO_INTERROMPIDA_CONFERIR_CHATPRO' WHERE status='sending' AND updated_at<?").bind(new Date(+now-600000).toISOString()).run();
 for(let tries=0;tries<5;tries++){
  const row=await db.prepare("SELECT * FROM club_rescue_sends WHERE status='queued' ORDER BY id LIMIT 1").first();if(!row)return false;
  const at=new Date(now).toISOString();
  const claim=await db.prepare("UPDATE club_rescue_sends SET status='sending',updated_at=? WHERE id=? AND status='queued'").bind(at,row.id).run();if(!claim.meta?.changes)continue;
  const set=(status,detail)=>db.prepare('UPDATE club_rescue_sends SET status=?,detail=?,updated_at=? WHERE id=?').bind(status,detail,new Date().toISOString(),row.id).run();
  let check;try{check=await rescueCheck(db,row.unit,row.student_id,row.spam_days,row.id,now)}catch(e){await set('blocked',String(e.message||'FALHA_VERIFICACAO').slice(0,200));continue}
  if(check.reason){await set('blocked',check.reason);continue}
  const p=check.person;
  if(!row.authorize_all){const personId=await resolvePerson(db,row.unit,p).catch(()=>null);if(!personId||!await consentFor(db,row.unit,personId,p.phone,now)){await set('blocked','SEM_CONSENTIMENTO_COMPROVADO_OU_EXPIRADO');continue}}
  await db.prepare('UPDATE club_rescue_sends SET phone=?,name=? WHERE id=?').bind(p.phone,p.name,row.id).run();
  try{
   const result=await adapters.send({unit:row.unit,studentId:p.id,studentName:p.name,phone:p.phone,flow:Number(row.flow_id),hasOptIn:true,journey:true,batchId:'rescue-'+row.id},async()=>{const c=await rescueCheck(db,row.unit,row.student_id,row.spam_days,row.id,adapters.clock?adapters.clock():new Date());if(c.reason)throw Error(c.reason);if(c.person.phone!==p.phone)throw Error('TELEFONE_ALTERADO');});
   await set('accepted',JSON.stringify({provider:'ChatPro',providerId:result?.providerId||null,contactCreated:!!result?.contactCreated,linkedIds:p.ids}));
   for(const id of p.ids)await adapters.recordContact({unit:row.unit,studentId:id,journey:true,batchId:'rescue-'+row.id,hasOptIn:true},Number(row.flow_id)).catch(()=>{});
  }catch(e){
   const cur=await db.prepare('SELECT status FROM club_rescue_sends WHERE id=?').bind(row.id).first();
   if(cur?.status!=='accepted'){const reason=String(e.message||'FALHA_CHATPRO').slice(0,200);await set(e.beforeSend===true?(/^(TEM_PLANO_ATIVO|REMOVIDO_DA_JORNADA|PEDIU_PARA_NAO_RECEBER|RECEBEU_MENSAGEM_RECENTE|CONFLITO_CADASTRO|SEM_CELULAR|SEM_AULA|FORA_DA_JORNADA|TELEFONE_ALTERADO)$/.test(reason)?'blocked':'failed_before_send'):'uncertain',reason);}
  }
  return true;
 }
 return false;
}
