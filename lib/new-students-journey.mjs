// Novos Alunos v2: one read for the page (stages, stop points, conversion,
// flows already received, aggregators) and the manual move/remove actions.
// Reads synchronized D1 data only; no EVO or ChatPro requests here.
import {loadJourneyPeople,loadJourneyFactsMany,localParts,parseJSON,utcStamp,journeyRemoved,journeyStageOf,manualStage,STAGE_ORDER,REMOVED_MARK,RESTORED_MARK} from './journey-data.mjs';
import {setupJourney,triggerMode,schedulesFor,authorizeAll,nextExecution} from './journey-automations.mjs';
import {journeySnapshot} from './journey-plan.mjs';

export const STAGES=[
 {rule:'new',label:'Cadastrou',hint:'cadastro feito, sem aula agendada'},
 {rule:'awaiting_attendance',label:'Agendou a 1ª aula',hint:'tem aula marcada'},
 {rule:'no_show',label:'Faltou',hint:'agendou e não veio'},
 {rule:'attended',label:'Veio na 1ª aula',hint:'1 presença'},
 {rule:'returned',label:'Voltou (2ª aula ou mais)',hint:'2 presenças ou mais'},
 {rule:'inactive',label:'Parou de vir',hint:'7 dias ou mais sem aula'},
 {rule:'converted',label:'Virou contrato',hint:'comprou um plano'}
];
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const addDays=(day,n)=>{const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const spanDays=(a,b)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/864e5)+1;

export function journeyPeriod(fromIn,toIn,now=new Date()){
 const today=localParts(now).day;
 let from=DAY.test(String(fromIn||''))?String(fromIn):today.slice(0,8)+'01',to=DAY.test(String(toIn||''))?String(toIn):today;
 if(to<from)[from,to]=[to,from];
 if(spanDays(from,to)>370)from=addDays(to,-369);
 const len=spanDays(from,to);
 return {from,to,prevFrom:addDays(from,-len),prevTo:addDays(from,-1),days:len,today};
}

function aggregatorOf(p,f){
 if(f.conversion?.conversionCategory==='other')return null;
 const cat=f.conversion?.category;
 if(cat==='wellhub'||cat==='totalpass')return cat;
 if(p.totalpassId)return 'totalpass';
 if(p.wellhubId)return 'wellhub';
 return null;
}

// Pure: everything the page shows, from loaded people/facts/rows.
export function buildJourneyOverview({people,facts,deliveries=[],overrides=[],automations=[],period,now=new Date()}){
 const ov=new Map(overrides.map(o=>[String(o.student_id),o]));
 const nowMs=+new Date(now),students=[],aggregators=[],previous={total:0,converted:0};
 for(const p of people){
  const f=facts.get(p.id);if(!f)continue;
  const inCohort=p.day>=period.from&&p.day<=period.to,inPrev=p.day>=period.prevFrom&&p.day<=period.prevTo;
  if(!inCohort&&!inPrev)continue;
  const agg=aggregatorOf(p,f);
  if(inPrev){if(!agg&&!journeyRemoved(f.contacts)){previous.total++;if(f.converted)previous.converted++;}continue;}
  if(agg){aggregators.push({id:p.id,name:p.name,day:p.day,kind:agg,attendanceCount:f.present.length,lastAttendance:f.present.at(-1)?.day||null});continue;}
  const natural=journeyStageOf(p,f,now),manual=manualStage(ov.get(p.id),natural),removed=journeyRemoved(f.contacts);
  const future=f.bookings.filter(b=>+new Date(b.at)>nowMs),past=f.bookings.filter(b=>+new Date(b.at)<=nowMs);
  const ids=new Set(p.ids.map(String));
  const flows=deliveries.filter(d=>ids.has(String(d.student_id))).map(d=>({flowId:String(d.flow_id),automationId:d.automation_id,rule:d.rule||null,status:d.status,at:d.created_at,manual:String(d.event_key||'').startsWith('manual:')})).sort((a,b)=>String(a.at).localeCompare(String(b.at)));
  students.push({
   id:p.id,name:p.name,day:p.day,registeredAt:p.registeredAt,hasPhone:!!p.phone,identityIssue:p.identityReason||(p.ambiguous?'IDENTIDADE_AMBIGUA':null),
   stage:manual?manual.rule:natural.rule,stageAt:manual?manual.at:natural.at,natural:natural.rule,
   manual:manual?{rule:manual.rule,at:manual.at,note:manual.note}:null,
   removed:removed?{at:utcStamp(removed.created_at),note:String(removed.note).slice(REMOVED_MARK.length).trim()}:null,
   attendanceCount:f.present.length,firstAttendance:f.present[0]?.day||null,lastAttendance:f.present.at(-1)?.day||null,attendances:f.present.slice(0,12).map(a=>a.day),
   nextBooking:future[0]?{day:future[0].day,time:String(future[0].time||'').slice(0,5)}:null,
   firstBooking:f.bookings[0]?{day:f.bookings[0].day,time:String(f.bookings[0].time||'').slice(0,5)}:null,
   lastPastBooking:past.at(-1)?{day:past.at(-1).day,time:String(past.at(-1).time||'').slice(0,5)}:null,
   converted:f.converted?{day:f.conversion.conversionDay,contract:String(f.converted.membership_name||f.converted.name||'Contrato')}:null,
   flows
  });
 }
 const active=students.filter(s=>!s.removed),stageCount=Object.fromEntries(STAGES.map(s=>[s.rule,0]));
 for(const s of active)stageCount[s.stage]=(stageCount[s.stage]||0)+1;
 const converted=active.filter(s=>s.converted).sort((a,b)=>String(b.converted.day).localeCompare(String(a.converted.day)));
 const pct=(n,d)=>d?Math.round(n*1000/d)/10:0;
 // Stop points: where students who have not bought yet are right now.
 const stops=STAGES.filter(s=>s.rule!=='converted').map(s=>({rule:s.rule,label:s.label,count:stageCount[s.rule]||0}));
 const sentBy=new Map();for(const d of deliveries)if(d.status==='accepted')sentBy.set(d.automation_id,(sentBy.get(d.automation_id)||0)+1);
 return {
  ok:true,period,stages:STAGES.map(s=>({...s,count:stageCount[s.rule]||0})),stops,
  conversion:{total:active.length,converted:converted.length,pct:pct(converted.length,active.length),previous:{...previous,pct:pct(previous.converted,previous.total)},list:converted.map(s=>({id:s.id,name:s.name,day:s.converted.day,contract:s.converted.contract,registered:s.day,days:Math.max(0,spanDays(s.day,s.converted.day)-1)}))},
  students:students.sort((a,b)=>String(b.day).localeCompare(String(a.day))||a.name.localeCompare(b.name)),
  removedCount:students.length-active.length,
  aggregators:aggregators.sort((a,b)=>String(b.day).localeCompare(String(a.day))),
  automations:automations.map(a=>({id:a.id,rule:a.rule,name:a.name,flowId:String(a.flow_id),enabled:!!a.enabled&&!!a.activated_at,mode:triggerMode(a),schedules:schedulesFor(a),delay:Number(a.delay_days)||0,authorizeAll:authorizeAll(a),sent:sentBy.get(a.id)||0,nextRun:a.enabled&&a.activated_at&&triggerMode(a)!=='instant'?nextExecution(a,now):null,updatedAt:a.updated_at})),
  recentSends:deliveries.slice(-60).reverse().map(d=>({automationId:d.automation_id,studentId:String(d.student_id),name:parseJSON(d.detail,{}).studentName||people.find(p=>p.ids.includes(String(d.student_id)))?.name||String(d.student_id),flowId:String(d.flow_id),status:d.status,at:d.created_at}))
 };
}

export async function newStudentsJourney(db,unit,query={},now=new Date()){
 await setupJourney(db);
 const period=journeyPeriod(query.from,query.to,now);
 const all=await loadJourneyPeople(db,unit,now);
 const people=all.filter(p=>p.day>=period.prevFrom&&p.day<=period.to);
 const [facts,deliveries,overrides,automations]=await Promise.all([
  loadJourneyFactsMany(db,unit,people,now),
  rows(db,'SELECT d.id,d.automation_id,d.student_id,d.flow_id,d.event_key,d.status,d.detail,d.created_at,a.rule FROM club_journey_deliveries d LEFT JOIN club_journey_automations a ON a.id=d.automation_id WHERE d.unit=? ORDER BY d.id',unit),
  rows(db,'SELECT student_id,rule,note,created_at FROM club_journey_stage_overrides WHERE unit=?',unit),
  rows(db,'SELECT a.*,s.activated_at FROM club_journey_automations a LEFT JOIN club_journey_automation_state s ON s.automation_id=a.id WHERE a.unit=? AND COALESCE(s.deleted,0)=0 ORDER BY a.id',unit)
 ]);
 const out=buildJourneyOverview({people,facts,deliveries,overrides,automations,period,now});
 const runs=await rows(db,"SELECT id,automation_id,student_id,status,detail,created_at FROM club_journey_automation_runs WHERE unit=? ORDER BY id DESC LIMIT 3000",unit).catch(()=>[]);
 // Students already waiting in a queued run, so the page does not offer to send them again.
 const queued=await rows(db,"SELECT automation_id,people_json,cursor FROM club_journey_executions WHERE unit=? AND status IN ('queued','running') AND people_json IS NOT NULL",unit).catch(()=>[]);
 out.inQueue={};for(const q of queued){const ids=(parseJSON(q.people_json,[])||[]).slice(Number(q.cursor)||0).map(String);(out.inQueue[q.automation_id]||=[]).push(...ids);}
 out.problems=journeyProblems({runs,deliveries,automations,removed:new Set(out.students.filter(x=>x.removed).map(x=>x.id)),now});
 out.sync=await journeySyncStatus(db,unit,now);
 return out;
}

// What feeds this page, as scheduled in Automação: last success, last failure, next run.
export const SYNC_KINDS=[['client','Cadastros de clientes'],['opportunity','Oportunidades'],['student','Alunos (celular e agregador)'],['reservation','Reservas'],['attendance','Presenças'],['contract','Contratos']];
const parseList=t=>{try{const x=JSON.parse(t||'[]');return Array.isArray(x)?x:[]}catch{return []}};
export function syncSchedule(rows,kind){
 const get=k=>rows.find(r=>r.kind===k)?.times_json;
 const combos=get(kind+'_combinations');
 if(combos)return parseList(combos).filter(g=>Array.isArray(g.days)&&Array.isArray(g.times)).map(g=>({days:g.days.map(Number),times:g.times.map(String)}));
 const days=get(kind+'_days')?parseList(get(kind+'_days')).map(Number):[1,2,3,4,5,6];
 return [{days,times:parseList(get(kind)).map(String)}];
}
export function nextSyncRun(groups,now=new Date()){
 for(let i=0;i<8;i++){
  const day=localParts(+new Date(now)+i*864e5).day,wd=new Date(day+'T12:00:00Z').getUTCDay();
  const t=groups.filter(g=>g.days.includes(wd)).flatMap(g=>g.times).filter(x=>/^\d\d:\d\d$/.test(x)).map(x=>Date.parse(day+'T'+x+':00-03:00')).filter(t=>t>+new Date(now)).sort((a,b)=>a-b)[0];
  if(t)return new Date(t).toISOString();
 }
 return null;
}
export async function journeySyncStatus(db,unit,now=new Date()){
 const [schedules,runs,engine]=await Promise.all([
  rows(db,'SELECT kind,times_json FROM evo_sync_schedules WHERE unit=?',unit).catch(()=>[]),
  rows(db,"SELECT kind,MAX(CASE WHEN status='done' THEN updated_at END) ok,MAX(CASE WHEN status='failed' THEN updated_at END) failed FROM evo_sync_schedule_runs WHERE unit=? AND kind IN ('client','opportunity','student','reservation','attendance','contract') GROUP BY kind",unit).catch(()=>[]),
  db.prepare('SELECT last_tick,last_error FROM club_journey_engine WHERE id=1').first().catch(()=>null)
 ]);
 const items=SYNC_KINDS.map(([kind,label])=>{
  const r=runs.find(x=>x.kind===kind)||{},ok=utcStamp(r.ok),failed=utcStamp(r.failed),groups=syncSchedule(schedules,kind);
  const stale=!ok||+new Date(now)-Date.parse(ok)>50*3600000;
  return {kind,label,lastOk:ok,lastFailed:failed,failedAfterOk:!!failed&&(!ok||failed>ok),next:nextSyncRun(groups,now),schedule:groups,status:failed&&(!ok||failed>ok)?'failed':stale?'stale':'ok'};
 });
 return {items,engine:{lastTick:engine?.last_tick||null,error:engine?.last_error||null,ok:!!engine?.last_tick&&+new Date(now)-Date.parse(engine.last_tick)<5*60000}};
}

// Manual actions. The student id is the first EVO registration id of the person.
export async function newStudentsJourneyAction(db,unit,b,actor){
 await setupJourney(db);
 const action=String(b.action||''),id=String(b.id||''),note=String(b.note||'').trim().slice(0,500),who=String(actor?.email||actor?.username||actor?.id||'admin');
 if(action==='send-now')return sendStageNow(db,unit,b,who);
 if(!/^[0-9]{1,15}$/.test(id))throw Error('ALUNO_INVALIDO');
 const registered=await db.prepare("SELECT 1 found FROM evo_daily_registrations WHERE unit=? AND evo_id=? AND category IN ('client','opportunity') LIMIT 1").bind(unit,id).first();
 if(!registered)throw Error('ALUNO_NAO_ENCONTRADO');
 const log=text=>db.prepare("INSERT INTO club_new_student_interventions(unit,evo_member_id,kind,note) VALUES(?,?,'contact',?)").bind(unit,id,text);
 if(action==='move'){
  const rule=String(b.rule||'');
  if(!STAGE_ORDER.includes(rule)||rule==='converted')throw Error('ETAPA_INVALIDA');
  await db.batch([
   db.prepare("INSERT INTO club_journey_stage_overrides(unit,student_id,rule,note,actor,created_at) VALUES(?,?,?,?,?,datetime('now')) ON CONFLICT(unit,student_id) DO UPDATE SET rule=excluded.rule,note=excluded.note,actor=excluded.actor,created_at=excluded.created_at").bind(unit,id,rule,note,who),
   log('[MOVIDO_DE_ETAPA] '+rule+(note?' · '+note:''))
  ]);
  return {ok:true};
 }
 if(action==='clear-move'){await db.batch([db.prepare('DELETE FROM club_journey_stage_overrides WHERE unit=? AND student_id=?').bind(unit,id),log('[ETAPA_AUTOMATICA_RESTAURADA]')]);return {ok:true};}
 if(action==='remove'){
  if(!note)throw Error('MOTIVO_OBRIGATORIO');
  await db.batch([db.prepare('DELETE FROM club_journey_stage_overrides WHERE unit=? AND student_id=?').bind(unit,id),log(REMOVED_MARK+' '+note)]);
  return {ok:true};
 }
 if(action==='restore'){await db.prepare("INSERT INTO club_new_student_interventions(unit,evo_member_id,kind,note) VALUES(?,?,'contact',?)").bind(unit,id,RESTORED_MARK+(note?' '+note:'')).run();return {ok:true};}
 throw Error('ACAO_INVALIDA');
}

// "Enviar agora": queue the stage's flow for students who are in that stage right now.
// The engine re-checks everything (stage, removal, phone, consent, once per flow)
// before each send; only the activation date and the schedule are skipped.
export async function sendStageNow(db,unit,b,who,now=new Date()){
 const rule=String(b.rule||''),ids=[...new Set((Array.isArray(b.ids)?b.ids:[]).map(String))];
 if(!STAGE_ORDER.includes(rule)||rule==='converted')throw Error('ETAPA_INVALIDA');
 if(b.confirm!==true)throw Error('CONFIRMACAO_OBRIGATORIA');
 if(!ids.length||ids.some(x=>!/^[0-9]{1,15}$/.test(x)))throw Error('ALUNOS_INVALIDOS');
 if(ids.length>50)throw Error('LIMITE_50_ALUNOS_POR_ENVIO');
 const a=await db.prepare('SELECT a.id,a.flow_id,COALESCE(s.revision,1) revision FROM club_journey_automations a LEFT JOIN club_journey_automation_state s ON s.automation_id=a.id WHERE a.unit=? AND a.rule=? AND a.enabled=1 AND COALESCE(s.deleted,0)=0 AND s.activated_at IS NOT NULL ORDER BY a.id DESC LIMIT 1').bind(unit,rule).first();
 if(!a)throw Error('AUTOMACAO_DEVE_ESTAR_ATIVA');
 const snap=await journeySnapshot(db,unit,now,false),inStage=new Set(snap.people.filter(p=>!p.removed&&p.events.get(rule)?.current).map(p=>String(p.id)));
 const queue=ids.filter(x=>inStage.has(x));
 if(!queue.length)return {ok:true,queued:false,count:0,skipped:ids.length};
 const slot='now-'+localParts(now).slot.replace(/[^0-9]/g,'')+'-'+crypto.randomUUID().slice(0,8);
 await db.prepare('INSERT INTO club_journey_executions(unit,automation_id,revision,slot,people_json,created_at,detail) VALUES(?,?,?,?,?,?,?)').bind(unit,a.id,a.revision,slot,JSON.stringify(queue),new Date(now).toISOString(),'ENVIO_AGORA_PELA_PAGINA · '+who.slice(0,80)).run();
 return {ok:true,queued:true,count:queue.length,skipped:ids.length-queue.length};
}

// "Envios com problema": per automation and student, the latest outcome when it was
// not a send. Internal scheduling outcomes (already sent, before activation, outside
// the slot...) are not problems and stay out.
const NOT_A_PROBLEM=new Set(['EVENTO_JA_ACEITO','FLUXO_JA_RECEBIDO','EVENTO_ANTERIOR_IDENTIFICADO_COM_ATRASO','EVENTO_ANTERIOR_A_ATIVACAO','EVENTO_ANTERIOR_A_CRIACAO','EVENTO_FORA_DA_PROGRAMACAO','EVENTO_FORA_DO_DIA','EVENTO_IDENTIFICADO_APOS_HORARIO','FORA_DA_FASE','FORA_DA_JORNADA','FORA_DA_JORNADA_ATUAL','REMOVIDO_DA_JORNADA','AUTOMACAO_PAUSADA_OU_EDITADA','RESERVA_CONCORRENTE','EVENTO_JA_RESERVADO','REENVIO_MANUAL_AGUARDANDO_EXECUCAO','ENVIO_ANTERIOR_EXIGE_CONFERENCIA','DIA_SEM_PROGRAMACAO']);
export function journeyProblems({runs=[],deliveries=[],automations=[],removed=new Set(),now=new Date(),days=30}){
 const autos=new Map(automations.map(a=>[a.id,a])),since=+new Date(now)-days*864e5,stampOf=t=>Date.parse(String(t||'').includes('T')?t:String(t||'').replace(' ','T')+'Z');
 const sent=new Set(deliveries.filter(d=>['accepted','sending','retry'].includes(d.status)).map(d=>String(d.flow_id)+'|'+d.student_id));
 const out=new Map();
 // Provider outcomes first: they carry the delivery and the provider message.
 for(const d of [...deliveries].reverse()){
  const a=autos.get(d.automation_id),key=d.automation_id+'|'+d.student_id;
  if(!a||out.has(key)||stampOf(d.created_at)<since)continue;
  if(!['failed_before_send','uncertain'].includes(d.status)){out.set(key,null);continue;}
  out.set(key,{automationId:d.automation_id,studentId:String(d.student_id),name:parseJSON(d.detail,{}).studentName||null,kind:d.status==='uncertain'?'uncertain':'failed',reason:d.status==='uncertain'?'CHATPRO_NAO_CONFIRMOU':'CHATPRO_RECUSOU',detail:typeof d.detail==='string'&&!d.detail.startsWith('{')?d.detail.slice(0,200):null,deliveryId:d.id,at:d.created_at});
 }
 for(const r of runs){
  const a=autos.get(r.automation_id),key=r.automation_id+'|'+r.student_id;
  if(!a||out.has(key)||stampOf(r.created_at)<since)continue;
  const x=parseJSON(r.detail,{}),reason=String(x.reason||'');
  if(r.status==='accepted'||!['blocked','failed','uncertain'].includes(r.status)||NOT_A_PROBLEM.has(reason)){out.set(key,null);continue;}
  out.set(key,{automationId:r.automation_id,studentId:String(r.student_id),name:x.name||null,kind:'blocked',reason,detail:null,deliveryId:null,at:r.created_at});
 }
 return [...out.values()].filter(p=>p&&!removed.has(p.studentId)&&!sent.has(String(autos.get(p.automationId).flow_id)+'|'+p.studentId)).sort((a,b)=>stampOf(b.at)-stampOf(a.at)).slice(0,100);
}
