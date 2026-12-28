import {cleanSensorHealth} from './pop-live-sensor-health.mjs';
import {individualIds} from './pop-free-access.mjs';
import {participantPhotos} from './pop-live-photos.mjs';
import {popLiveGames,ensureGameTables} from './pop-live-games.mjs';
import {winnerCard} from './pop-live-winners.mjs';
// Teacher APK API. Uses existing official agenda, check-ins and Pop Live tables.
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})};
const parse=x=>{try{return JSON.parse(x||'{}')}catch{return {}}};
const rows=async q=>(await q.all()).results||[];
const validUnit=u=>['bike','gym'].includes(u);
export function validateRules(r){
 if(!r||!['none','calories','distance','zone'].includes(r.type)||!['kcal','z3','z4','z5'].includes(r.podium)||typeof r.showTV!=='boolean')fail('REGRAS_INVALIDAS');
 if(r.type!=='none'&&(!Number.isFinite(r.target)||r.target<=0||r.target>1000000))fail('META_INVALIDA');
 if(r.type==='zone'&&(!Number.isInteger(r.zone)||r.zone<1||r.zone>5))fail('ZONA_INVALIDA');
 return {type:r.type,target:r.type==='none'?0:r.target,zone:r.type==='zone'?r.zone:0,podium:r.podium,showTV:r.showTV};
}
export function consolidate(input,duration,rules,unit){
 if(!Array.isArray(input)||input.length>200)fail('RESULTADOS_INVALIDOS');
 const seen=new Set();
 const people=input.map(p=>{
  const member_id=String(p.member_id||''),watch=String(p.watch||'');
  if(!/^\d+$/.test(member_id)||seen.has(member_id)||!/^\d{1,6}$/.test(watch))fail('PARTICIPANTE_INVALIDO');
  seen.add(member_id);
  if(!Number.isFinite(p.kcal)||p.kcal<0||p.kcal>duration/60*50+1)fail('CALORIAS_INVALIDAS');
  if(!Array.isArray(p.zones)||p.zones.length!==5||p.zones.some(n=>!Number.isFinite(n)||n<0)||p.zones.reduce((a,b)=>a+b,0)>duration+2)fail('TEMPO_INVALIDO');
  const extra={};
  for(const [key,max] of Object.entries({hr_avg:240,hr_max:260,rpm_avg:250,rpm_max:300,speed_avg_kmh:120,speed_max_kmh:150,distance_km:300})){
   if(p[key]==null)continue;
   if(typeof p[key]!=='number'||!Number.isFinite(p[key])||p[key]<0||p[key]>max)fail('METRICA_INVALIDA');
   extra[key]=p[key];
  }
  // Time on the terrain the teacher commanded (Bike "Zona do professor" ranking). Optional: a bad value is
  // dropped, never blocks closing the class.
  const cueS=Number(p.cue_s),cueIn=Number(p.cue_in);
  if(p.cue_s!=null&&Number.isFinite(cueS)&&cueS>=0&&cueS<=duration+3&&Number.isFinite(cueIn)&&cueIn>=0&&cueIn<=cueS+1){extra.cue_s=Math.round(cueS);extra.cue_in=Math.round(Math.min(cueIn,cueS))}
  const sensor_types=Array.isArray(p.sensor_types)?[...new Set(p.sensor_types)]:[unit==='bike'?'cadence':'heart_rate'];
  // APKs anteriores não enviavam sensor_types; para sessões Bike o dispositivo é de cadência.
  if(unit==='bike'&&sensor_types.length===1&&sensor_types[0]==='heart_rate'&&
     (extra.rpm_avg!=null||extra.rpm_max!=null||extra.speed_avg_kmh!=null||extra.speed_max_kmh!=null||extra.distance_km!=null||p.virtual_route!=null)&&
     extra.hr_avg==null&&extra.hr_max==null) sensor_types[0]='cadence';
  if(sensor_types.length>3||sensor_types.some(t=>!['heart_rate','cadence','speed'].includes(t)))fail('SENSOR_INVALIDO');
  if((extra.hr_avg!=null||extra.hr_max!=null)&&!sensor_types.includes('heart_rate'))fail('SENSOR_INCOMPATIVEL');
  if((extra.rpm_avg!=null||extra.rpm_max!=null)&&!sensor_types.includes('cadence'))fail('SENSOR_INCOMPATIVEL');
  if((extra.speed_avg_kmh!=null||extra.speed_max_kmh!=null||extra.distance_km!=null)&&!sensor_types.includes('speed')&&!sensor_types.includes('cadence'))fail('SENSOR_INCOMPATIVEL');
  if(p.virtual_route!=null){
   if(!sensor_types.includes('cadence')||!Array.isArray(p.virtual_route)||p.virtual_route.length>1000)fail('PERCURSO_INVALIDO');
   const allowed=new Set(['recuperacao','subida_ingreme','subida_moderada','plano','reta_rapida','sprint','sprint_intenso']);
   let totalSeconds=0,totalKm=0;
   for(const segment of p.virtual_route){
    if(!segment||!allowed.has(segment.kind)||!Number.isFinite(segment.seconds)||segment.seconds<0||!Number.isFinite(segment.km)||segment.km<0)fail('PERCURSO_INVALIDO');
    totalSeconds+=segment.seconds;totalKm+=segment.km;
   }
   if(totalSeconds>duration+3||totalKm>(extra.distance_km||0)+0.05)fail('PERCURSO_INVALIDO');
   extra.virtual_route=p.virtual_route;
  }
  return {member_id,watch,kcal:p.kcal,zones:p.zones,sensor_types,...extra};
 });
 const rankings=Object.fromEntries(['kcal','z3','z4','z5'].map(key=>[key,people.map(p=>({member_id:p.member_id,watch:p.watch,value:key==='kcal'?p.kcal:p.zones[Number(key[1])-1]})).sort((a,b)=>b.value-a.value||a.member_id.localeCompare(b.member_id))]));
 const total=people.reduce((s,p)=>s+p.kcal,0),progress=rules.type==='calories'?total:rules.type==='distance'?Math.round(people.reduce((s,p)=>s+(p.distance_km||0),0)*1000)/1000:rules.type==='zone'?people.reduce((s,p)=>s+p.zones[rules.zone-1],0):0;
 return {people,rankings,podium:rankings[rules.podium].slice(0,3),total,progress,target:rules.target,achieved:rules.type!=='none'&&progress>=rules.target,duration};
}
// Optional WhatsApp of a visitor pre-registration (Modo Disputa lead). Never blocks the pre-registration.
async function saveDraftPhone(db,id,raw){
 const phone=String(raw||'').replace(/\D/g,'').replace(/^55(?=\d{10,11}$)/,'');
 if(!/^\d{10,11}$/.test(phone))return;
 try{await db.prepare('ALTER TABLE pop_live_manual_drafts ADD COLUMN phone TEXT').run()}catch{}
 try{await db.prepare('UPDATE pop_live_manual_drafts SET phone=? WHERE id=?').bind(phone,id).run()}catch{}
}
// O professor não associa a uma bike quem escolheu o monitoramento individual nesta aula.
async function blockIndividual(db,sid,memberId){
 const s=await db.prepare('SELECT unit,source,source_class_id FROM pop_live_sessions WHERE id=?').bind(sid).first();
 if(s&&s.source==='d1'&&(await individualIds(db,s.unit,s.source_class_id)).has(String(memberId)))fail('ALUNO_EM_MONITORAMENTO_INDIVIDUAL',409);
}
// Altura em centímetros para o Pop Live. O Pop Fit (app do aluno) grava em metros (1,72) e o Pop Live em
// centímetros (172), na mesma coluna pop_fit_profile.height: sem converter, o tablet recebia 1.72, recusava
// e pedia a altura de novo a cada aula.
export function heightCm(v){const n=Number(String(v??'').replace(',','.'));if(!Number.isFinite(n)||n<=0)return null;const cm=n>=0.8&&n<=2.5?Math.round(n*1000)/10:n;return cm>=100&&cm<=230?cm:null}
export async function participants(db,s){
 const result=s.source==='manual'?[]:await rows(db.prepare(`SELECT c.evo_member_id member_id,c.member_name name,d.reference_number watch,d.ble_identifier,
 m.birth_date,mm.personal_json,(SELECT o.sex FROM pop_live_health_overrides o WHERE o.member_id=m.id) override_sex,p.height,
 COALESCE((SELECT h.weight_kg FROM pop_fit_weight_history h WHERE h.member_id=m.id ORDER BY h.recorded_at DESC,h.id DESC LIMIT 1),(SELECT e.weight FROM pop_fit_entries e WHERE e.member_id=m.id AND e.weight>0 ORDER BY e.updated_at DESC,e.rowid DESC LIMIT 1),p.initial_weight) weight
 FROM checkin_reservation_snapshots c
 LEFT JOIN pop_live_session_devices a ON a.session_id=? AND a.member_id=c.evo_member_id
 LEFT JOIN pop_live_devices d ON d.id=a.device_id AND d.active=1 AND d.device_type=CASE WHEN ?='bike' THEN 'cadence' ELSE 'heart_rate' END
 LEFT JOIN members m ON (CASE WHEN c.unit='gym' THEN CAST(m.gym_client_id AS TEXT) ELSE CAST(m.evo_member_id AS TEXT) END)=c.evo_member_id
 LEFT JOIN pop_fit_profile p ON p.member_id=m.id
 LEFT JOIN evo_member_master mm ON mm.unit=c.unit AND mm.evo_member_id=c.evo_member_id
 WHERE c.unit=? AND c.session_id=? AND c.activity_date=substr(?,1,10) AND c.checked_in=1 AND c.removed=0
 AND lower(COALESCE(c.status,'')) NOT IN ('cancelled','canceled','cancelado','cancelada')
 ORDER BY c.slot_number LIMIT 200`).bind(s.id,s.unit,s.unit,s.source_class_id,s.starts_at));
 const unique=new Map();
 for(const p of result){
  const personal=parse(p.personal_json),birth=String(p.birth_date||personal.birthDate||'').slice(0,10);
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'});
  const age=/^\d{4}-\d{2}-\d{2}$/.test(birth)?Number(today.slice(0,4))-Number(birth.slice(0,4))-(today.slice(5)<birth.slice(5)?1:0):null;
  const gender=String(p.override_sex||personal.gender||personal.sex||personal.genderDescription||'').toLowerCase(),sex=['m','male','masculino'].includes(gender)?'m':['f','female','feminino'].includes(gender)?'f':null;
  unique.set(String(p.member_id),{member_id:String(p.member_id),name:p.name,watch:p.watch||null,age,weight:p.weight,height:heightCm(p.height),sex,max:age?208-.7*age:null,profileComplete:!!(age>=12&&age<=110&&p.weight>=20&&p.weight<=300&&sex)});
 }
 // Alunos que fizeram check-in exclusivo pelo Club Pop (sem gerar presença EVO).
 let linked=[];try{linked=await rows(db.prepare(`SELECT a.member_id,d.reference_number watch,m.first_name,m.last_name,m.birth_date,
   (SELECT sex FROM pop_live_health_overrides WHERE member_id=m.id) override_sex,
   p.height,COALESCE((SELECT h.weight_kg FROM pop_fit_weight_history h WHERE h.member_id=m.id ORDER BY h.recorded_at DESC,h.id DESC LIMIT 1),(SELECT e.weight FROM pop_fit_entries e WHERE e.member_id=m.id AND e.weight>0 ORDER BY e.updated_at DESC,e.rowid DESC LIMIT 1),p.initial_weight) weight,
   mm.personal_json
   FROM pop_live_session_devices a JOIN pop_live_devices d ON d.id=a.device_id AND d.active=1 AND d.device_type=CASE WHEN ?='bike' THEN 'cadence' ELSE 'heart_rate' END
   LEFT JOIN members m ON (CAST(800000000000+m.id AS TEXT)=a.member_id OR (CASE WHEN ?='gym' THEN CAST(m.gym_client_id AS TEXT) ELSE CAST(m.evo_member_id AS TEXT) END)=a.member_id)
   LEFT JOIN pop_fit_profile p ON p.member_id=m.id
   LEFT JOIN evo_member_master mm ON mm.unit=CASE WHEN CAST(a.member_id AS INTEGER)>=800000000000 THEN CASE WHEN ?='gym' THEN 'bike' ELSE 'gym' END ELSE ? END AND mm.evo_member_id=CASE WHEN CAST(a.member_id AS INTEGER)>=800000000000 THEN CASE WHEN ?='gym' THEN CAST(m.evo_member_id AS TEXT) ELSE CAST(m.gym_client_id AS TEXT) END ELSE a.member_id END
   WHERE a.session_id=?`).bind(s.unit,s.unit,s.unit,s.unit,s.unit,s.id));}catch(e){if(!/no such (column|table)/i.test(String(e.message)))throw e;}
 // Temporary participants are joined only by their reserved internal ID.
 const drafts=await rows(db.prepare(`SELECT a.member_id,d.reference_number watch,t.full_name name,t.birth_date,t.weight_kg weight,t.height_cm height,t.sex
 FROM pop_live_session_devices a JOIN pop_live_devices d ON d.id=a.device_id
 JOIN pop_live_manual_drafts t ON a.member_id=CAST(900000000000+t.id AS TEXT) \n WHERE a.session_id=? AND t.status IN ('pending_review','verified_internal','linked')`).bind(s.id));
 for(const p of drafts){
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'}),birth=p.birth_date;
  const age=Number(today.slice(0,4))-Number(birth.slice(0,4))-(today.slice(5)<birth.slice(5)?1:0);
  unique.set(String(p.member_id),{member_id:String(p.member_id),name:p.name,watch:p.watch,age,weight:p.weight,height:heightCm(p.height),sex:p.sex,max:208-.7*age,profileComplete:!!(age>=12&&age<=110&&p.weight>=20&&p.weight<=300&&['m','f'].includes(p.sex)),temporary:true});
 }
 const excluded=await rows(db.prepare('SELECT member_id FROM pop_live_session_exclusions WHERE session_id=?').bind(s.id));
 const excludedIds=new Set(excluded.map(x=>String(x.member_id)));
 // Escolheu monitoramento individual (Bike Pop Free) nesta aula: não aparece no telão.
 if(s.source==='d1')for(const id of await individualIds(db,s.unit,s.source_class_id))excludedIds.add(id);
 for(const id of excludedIds)unique.delete(id);
 for(const p of linked){
   if(excludedIds.has(String(p.member_id))||unique.has(String(p.member_id)))continue;
   const personal=parse(p.personal_json),birth=String(p.birth_date||personal.birthDate||'').slice(0,10);
   const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'});
   const age=/^\d{4}-\d{2}-\d{2}$/.test(birth)?Number(today.slice(0,4))-Number(birth.slice(0,4))-(today.slice(5)<birth.slice(5)?1:0):null;
   const gender=String(p.override_sex||personal.gender||personal.sex||personal.genderDescription||'').toLowerCase(),sex=['m','male','masculino'].includes(gender)?'m':['f','female','feminino'].includes(gender)?'f':null;
   unique.set(String(p.member_id),{member_id:String(p.member_id),name:[p.first_name,p.last_name].filter(Boolean).join(' ')||'Aluno Pop',watch:p.watch,age,weight:p.weight,height:heightCm(p.height),sex,max:age?208-.7*age:null,profileComplete:!!(age>=12&&age<=110&&p.weight>=20&&p.weight<=300&&sex)});
 }
 return [...unique.values()];
}
async function body(request,maxBytes=150000){
 const reader=request.body?.getReader();if(!reader)return {};
 let size=0,parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes){await reader.cancel();fail('CORPO_MUITO_GRANDE',413)}parts.push(value)}
 const bytes=new Uint8Array(size);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length}try{return JSON.parse(new TextDecoder().decode(bytes))}catch{fail('JSON_INVALIDO')}
}
async function suggestedList(db,s){
 if(s.source==='manual'&&/^event-activity-\d+$/.test(s.source_class_id)){
  const students=await rows(db.prepare(`SELECT m.id reserved_id,COALESCE(NULLIF(CASE WHEN ?='gym' THEN m.gym_client_id ELSE m.evo_member_id END,''),800000000000+m.id) member_id,
   trim(coalesce(m.first_name,'')||' '||coalesce(m.last_name,'')) name,n.seat_number slot_number,n.created_at FROM pop_live_event_enrollments n JOIN members m ON m.id=n.member_id WHERE n.activity_id=? ORDER BY n.seat_number,name`).bind(s.unit,Number(s.source_class_id.slice(15))));
  return {students,updated_at:students.reduce((v,p)=>p.created_at>v?p.created_at:v,'')||null};
 }
 // Pop Play (Cabo de Guerra ou corrida do Pop Play): sugere quem reservou a próxima aula de Bike da grade,
 // quem costuma chegar antes e pedalar esperando a aula começar. Uma leitura da grade + a lista de reservas.
 if(s.source==='manual'&&(s.source_class_id==='pop-play'||await popPlayRound(db,s.id))){
  const next=await db.prepare(`SELECT id_activity_session id,activity_date,substr(start_time,1,5) start_time,activity_name name FROM evo_attendance_sessions
   WHERE unit=? AND activity_date BETWEEN date('now','-3 hours') AND date('now','-3 hours','+1 day')
   AND lower(status) NOT IN ('cancelled','canceled','cancelado','cancelada')
   AND datetime(activity_date||'T'||substr(start_time,1,5)||':00')>=datetime('now','-3 hours','-15 minutes')
   ORDER BY activity_date,start_time LIMIT 1`).bind(s.unit).first();
  if(!next)return {students:[],updated_at:null,next_class:null};
  const r=await reservations(db,s.unit,String(next.id),next.activity_date);
  return {...r,next_class:{name:next.name,date:next.activity_date,time:next.start_time}};
 }
 if(s.source!=='d1'||!s.source_class_id)return {students:[],updated_at:null};
 return reservations(db,s.unit,String(s.source_class_id),s.starts_at);
}
async function popPlayRound(db,sid){
 try{return !!(await db.prepare("SELECT 1 FROM pop_live_game_rounds r JOIN pop_live_game_events e ON e.id=r.event_id WHERE r.session_id=? AND e.location='pop-play'").bind(sid).first())}catch{return false}
}
async function reservations(db,unit,classId,startsAt){
 const list=await rows(db.prepare(`SELECT c.evo_member_id AS member_id,MAX(c.member_name) AS name,
      MIN(CASE WHEN c.slot_number>0 THEN c.slot_number ELSE NULL END) AS slot_number,
      MAX(c.updated_at) AS updated_at
      FROM checkin_reservation_snapshots c
      WHERE c.unit=? AND c.session_id=? AND c.activity_date=substr(?,1,10)
        AND c.removed=0 AND c.evo_member_id IS NOT NULL AND trim(c.evo_member_id)<>''
      GROUP BY c.evo_member_id ORDER BY slot_number,name LIMIT 200`)
      .bind(unit,classId,startsAt));
 const solo=await individualIds(db,unit,classId);
 return {students:list.filter(x=>!solo.has(String(x.member_id))).map(({member_id,name,slot_number})=>({member_id,name,slot_number})),updated_at:list.reduce((v,p)=>p.updated_at>v?p.updated_at:v,'')||null};
}
// Aula Pop Live parada: em andamento há mais de 1 hora sem ninguém encerrar é finalizada pelo
// servidor, sem resultados e marcada como automática (auto:true). Os resultados ficam no aparelho
// e continuam sendo aceitos quando ele sincronizar o encerramento.
export const AUTO_FINISH_MS=3600000;
export async function autoFinishStaleSessions(db,now=Date.now()){
 const stale=(await db.prepare("SELECT id,unit,started_at,rules_json FROM pop_live_sessions WHERE status='running' AND started_at IS NOT NULL AND started_at<? LIMIT 50").bind(now-AUTO_FINISH_MS).all()).results||[];
 let finished=0;
 for(const s of stale){
  let rules;try{rules=validateRules(JSON.parse(s.rules_json||'{}'))}catch{rules={type:'none',target:0,zone:0,podium:'kcal',showTV:false}}
  const empty={...consolidate([],AUTO_FINISH_MS/1000,rules,s.unit),auto:true,autoFinishedAt:now};
  const r=await db.prepare("UPDATE pop_live_sessions SET status='finished',finished_at=?,results_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='running'").bind(Number(s.started_at)+AUTO_FINISH_MS,JSON.stringify(empty),s.id).run();
  finished+=Number(r.meta?.changes||0);
 }
 return {finished};
}
export async function popLiveOperation(request,env,url,json,deps={}){
 try{
  const db=env.DB,token=(request.headers.get('authorization')||'').replace(/^Bearer /i,'').trim();
  // deps.staff: chamada interna da Central Pop Live (lib/pop-live-desk.mjs), depois de validar o login da equipe.
  if(!deps.staff){
   if(!/^[0-9a-f-]{36}$/i.test(token))fail('APP_NAO_AUTORIZADO',401);
   if(!(await db.prepare('SELECT active FROM pop_live_app_tokens WHERE token=?').bind(token).first())?.active)fail('APP_NAO_AUTORIZADO',403);
  }
  const path=url.pathname;
  if(path.startsWith('/pop-live/games/')){const gb=request.method==='POST'?await body(request,100000):{};return await popLiveGames(request,db,path,gb,json);}
  if(path==='/pop-live/classes'&&request.method==='GET'){
   const unit=url.searchParams.get('unit');if(!validUnit(unit))fail('UNIDADE_INVALIDA');
   await ensureGameTables(db);
   const classes=await rows(db.prepare(`SELECT a.id_activity_session id,a.unit,a.activity_date,a.start_time,a.activity_name name,a.instructor_name teacher,
 p.id monitored_id,p.status monitored_status FROM evo_attendance_sessions a
 LEFT JOIN pop_live_sessions p ON p.unit=a.unit AND p.source='d1' AND p.source_class_id=a.id_activity_session AND substr(p.starts_at,1,10)=a.activity_date
 WHERE a.unit=? AND a.activity_date BETWEEN date('now','-3 hours') AND date('now','-3 hours','+7 days')
 AND lower(a.status) NOT IN ('cancelled','canceled','cancelado','cancelada')
 AND datetime(a.activity_date||'T'||substr(a.start_time,1,5)||':00')>=datetime('now','-3 hours','-2 hours')
 UNION ALL
 SELECT 'manual-'||id,unit,substr(starts_at,1,10),substr(starts_at,12,5),class_name,teacher_name,id,status
 FROM pop_live_sessions WHERE unit=? AND source='manual' AND id NOT IN (SELECT session_id FROM pop_live_game_rounds) AND COALESCE(source_class_id,'')<>'pop-play'
 AND ((status='running') OR (status='planned' AND date(starts_at) BETWEEN date('now','-3 hours') AND date('now','-3 hours','+7 days')
 AND datetime(starts_at,'+'||duration_minutes||' minutes')>=datetime('now','-3 hours')))
 ORDER BY activity_date,start_time LIMIT 200`).bind(unit,unit));
   return json({ok:true,timezone:'America/Sao_Paulo',classes});
  }
  // Final results include the virtual route for every rider in the class.
  const isFinish=request.method==='POST'&&/^\/pop-live\/sessions\/\d+\/finish$/.test(path);
  const isCard=request.method==='POST'&&/^\/pop-live\/sessions\/\d+\/winner-card$/.test(path);
  const b=request.method==='GET'?{}:await body(request,isFinish?900000:isCard?2200000:150000);
  if(path==='/pop-live/sessions'&&request.method==='POST'){
   const manual=String(b.class_id).match(/^manual-([1-9]\d*)$/);
   if(manual&&validUnit(b.unit)){
    const session=await db.prepare("SELECT * FROM pop_live_sessions WHERE id=? AND unit=? AND source='manual'").bind(Number(manual[1]),b.unit).first();
    if(!session)fail('AULA_NAO_ENCONTRADA',404);
    return json({ok:true,session});
   }
   if(!validUnit(b.unit)||!/^\d+$/.test(String(b.class_id)))fail('AULA_INVALIDA');
   const c=await db.prepare('SELECT * FROM evo_attendance_sessions WHERE unit=? AND id_activity_session=?').bind(b.unit,String(b.class_id)).first();
   if(!c||['cancelled','canceled','cancelado','cancelada'].includes(c.status))fail('AULA_NAO_ENCONTRADA',404);
   const starts=c.activity_date+'T'+String(c.start_time).slice(0,5)+':00';
   await db.prepare("INSERT INTO pop_live_sessions(source,source_class_id,unit,class_name,starts_at,teacher_name) VALUES('d1',?,?,?,?,?) ON CONFLICT DO NOTHING").bind(String(b.class_id),b.unit,c.activity_name,starts,c.instructor_name).run();
   const session=await db.prepare("SELECT * FROM pop_live_sessions WHERE source='d1' AND unit=? AND source_class_id=? AND starts_at=?").bind(b.unit,String(b.class_id),starts).first();
   return json({ok:true,session});
  }
  // Test-only isolated manual draft; never creates an EVO identity, check-in or active member.
  const draftRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/manual-drafts$/);
  if(draftRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const session=await db.prepare('SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(Number(draftRoute[1])).first();
   if(!session||!['planned','running'].includes(session.status)||!validUnit(session.unit))fail('AULA_NAO_ELEGIVEL',409);
   const name=String(b.name||'').trim().replace(/\s+/g,' ');
   const birth=String(b.birth_date||''),weight=Number(b.weight_kg),height=Number(b.height_cm);
   // Older APKs may omit an operation key; CPF hash still deduplicates retries.
   const key=String(b.idempotency_key||crypto.randomUUID());
   if(name.length<5||name.length>120||!name.includes(' ')||!/^\d{4}-\d{2}-\d{2}$/.test(birth)||!Number.isFinite(Date.parse(birth))||weight<20||weight>350||height<100||height>230||!/^[0-9a-f-]{36}$/i.test(key))fail('DADOS_INVALIDOS');
   const cpf=String(b.cpf||'').replace(/\D/g,'');
   if(!/^\d{11}$/.test(cpf)||/^([0-9])\1{10}$/.test(cpf))fail('CPF_INVALIDO');
   const digits=cpf.split('').map(Number),check=n=>(digits.slice(0,n).reduce((sum,d,i)=>sum+d*(n+1-i),0)*10)%11%10;
   if(check(9)!==digits[9]||check(10)!==digits[10])fail('CPF_INVALIDO');
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(cpf));
   const hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
   const known=await db.prepare("SELECT id,full_name,birth_date FROM pop_live_manual_drafts WHERE cpf_hash=? AND status IN ('pending_review','verified_internal','linked') LIMIT 1").bind(hash).first();
   if(known){if(known.birth_date!==birth||known.full_name.toLowerCase()!==name.toLowerCase())fail('CPF_JA_CADASTRADO_CONFERIR_DADOS',409);await saveDraftPhone(db,known.id,b.phone);return json({ok:true,draft_id:known.id,status:'pending_review',existing:true});}
   // Recover a prior pre-registration created before CPF persistence, without deleting it.
   const legacy=await db.prepare("SELECT id FROM pop_live_manual_drafts WHERE unit=? AND cpf_hash IS NULL AND birth_date=? AND lower(full_name)=lower(?) AND status='pending_review' ORDER BY id DESC LIMIT 1").bind(session.unit,birth,name).first();
   if(legacy){
    await db.prepare("UPDATE pop_live_manual_drafts SET cpf_hash=? WHERE id=? AND cpf_hash IS NULL").bind(hash,legacy.id).run();
    return json({ok:true,draft_id:legacy.id,status:'pending_review',existing:true,recovered_legacy:true});
   }
   const existing=await db.prepare('SELECT id,unit,session_id FROM pop_live_manual_drafts WHERE idempotency_key=?').bind(key).first();
   if(existing){if(existing.unit!==session.unit||existing.session_id!==session.id)fail('CHAVE_JA_UTILIZADA',409);return json({ok:true,draft_id:existing.id,status:'pending_review',duplicate:true});}
   const similar=await rows(db.prepare(`SELECT id,first_name,last_name FROM members
     WHERE birth_date=? AND lower(trim(first_name||' '||last_name))=lower(?) AND (CASE WHEN ?='gym' THEN gym_client_id ELSE evo_member_id END) IS NOT NULL LIMIT 5`).bind(birth,name,session.unit));
   await db.prepare(`INSERT INTO pop_live_manual_drafts(unit,session_id,full_name,birth_date,weight_kg,height_cm,status,idempotency_key,cpf_hash)
     VALUES(?,?,?,?,?,?,'pending_review',?,?)`).bind(session.unit,session.id,name,birth,weight,height,key,hash).run();
   const draft=await db.prepare('SELECT id FROM pop_live_manual_drafts WHERE idempotency_key=?').bind(key).first();
   await saveDraftPhone(db,draft.id,b.phone);
   return json({ok:true,draft_id:draft.id,status:'pending_review',possible_matches:similar.map(x=>({member_id:x.id,name:[x.first_name,x.last_name].join(' ')})),requires_manual_review:true});
  }
  // A reserved internal numeric key identifies a draft only inside Pop Live; it is NEVER an EVO ID.
 const draftAssign=path.match(/^\/pop-live\/sessions\/(\d+)\/manual-drafts\/(\d+)\/assign$/);
 if(draftAssign){
  if(request.method!=='POST')fail('METODO_INVALIDO',405);
  const sid=Number(draftAssign[1]),draftId=Number(draftAssign[2]),deviceId=Number(b.device_id),sex=String(b.sex||'').toLowerCase();
  const session=await db.prepare("SELECT id,unit,status FROM pop_live_sessions WHERE id=?").bind(sid).first();
  if(!session||!['planned','running'].includes(session.status))fail('AULA_NAO_ELEGIVEL',409);
  const draft=await db.prepare("SELECT * FROM pop_live_manual_drafts WHERE id=? AND status IN ('pending_review','verified_internal','linked')").bind(draftId).first();
  if(!draft)fail('PRE_CADASTRO_NAO_ENCONTRADO',404);
  if(!['m','f'].includes(sex))fail('SEXO_OBRIGATORIO');
  const device=await db.prepare("SELECT id,reference_number FROM pop_live_devices WHERE id=? AND active=1 AND device_type=? AND (CASE WHEN ?='gym' THEN unit_gym ELSE unit_bike END)=1").bind(deviceId,session.unit==='gym'?'heart_rate':'cadence',session.unit).first();
  if(!device)fail('DISPOSITIVO_INDISPONIVEL',404);
  const weight=b.weight_kg==null?Number(draft.weight_kg):Number(b.weight_kg);
  if(!Number.isFinite(weight)||weight<20||weight>350)fail('PESO_INVALIDO');
  const internalId=String(900000000000+draftId);
  const occupied=await db.prepare("SELECT member_id FROM pop_live_session_devices WHERE session_id=? AND device_id=?").bind(sid,deviceId).first();
  if(occupied&&String(occupied.member_id)!==internalId)fail('DISPOSITIVO_EM_USO',409);
  await db.batch([
   db.prepare("UPDATE pop_live_manual_drafts SET sex=?,weight_kg=? WHERE id=? AND status IN ('pending_review','verified_internal','linked')").bind(sex,weight,draftId),
   db.prepare("DELETE FROM pop_live_session_devices WHERE session_id=? AND member_id=? AND device_id<>?").bind(sid,internalId,deviceId),
   db.prepare("INSERT OR IGNORE INTO pop_live_session_devices(session_id,device_id,member_id) VALUES(?,?,?)").bind(sid,deviceId,internalId)
  ]);
  const check=await db.prepare("SELECT 1 ok FROM pop_live_session_devices WHERE session_id=? AND device_id=? AND member_id=?").bind(sid,deviceId,internalId).first();
  if(!check)fail('VINCULO_NAO_CONFIRMADO',409);
  return json({ok:true,assigned:true,draft_id:draftId,device_id:deviceId,reference_number:device.reference_number,internal_member_id:internalId,attendance_created:false});
 }
  // Teacher: spend one EVO request to import a student that lookup could not find.
  const evoSyncRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/evo-sync$/);
  if(evoSyncRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const session=await db.prepare('SELECT * FROM pop_live_sessions WHERE id=?').bind(Number(evoSyncRoute[1])).first();
   if(!session||!['planned','running'].includes(session.status)||!validUnit(session.unit))fail('AULA_NAO_ELEGIVEL',409);
   if(typeof deps.evoImport!=='function')fail('EVO_SYNC_INDISPONIVEL',503);
   const mode=b.mode==='id'?'id':'cpf',value=String(b.value||'').replace(/\D/g,'');
   // Rate limit: at most 20 tablet-triggered EVO imports per class session.
   await db.prepare("CREATE TABLE IF NOT EXISTS pop_live_evo_sync_log(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id INTEGER NOT NULL,unit TEXT NOT NULL,mode TEXT NOT NULL,ok INTEGER NOT NULL,error TEXT,evo_member_id TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
   const used=await db.prepare('SELECT COUNT(*) n FROM pop_live_evo_sync_log WHERE session_id=?').bind(session.id).first();
   if(Number(used?.n||0)>=20)fail('LIMITE_SINCRONIZACAO_EVO',429);
   const r=await deps.evoImport(session.unit,mode,value);
   if(r.error!=='CPF_OU_ID_INVALIDO')await db.prepare('INSERT INTO pop_live_evo_sync_log(session_id,unit,mode,ok,error,evo_member_id) VALUES(?,?,?,?,?,?)').bind(session.id,session.unit,mode,r.ok?1:0,r.ok?null:r.error,r.ok?String(r.idMember):null).run();
   if(!r.ok)fail(r.error,r.status||502);
   return json({ok:true,imported:true,unit:r.unit,name:r.name,evo_requests:1});
  }
 // Teacher lookup: resolve the class unit completely before trying the other unit.
  const lookupRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/lookup$/);
  if(lookupRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const session=await db.prepare('SELECT * FROM pop_live_sessions WHERE id=?').bind(Number(lookupRoute[1])).first();
   if(!session||!['planned','running'].includes(session.status)||!validUnit(session.unit))fail('AULA_NAO_ELEGIVEL',409);
   const cpf=String(b.cpf||'').replace(/\D/g,''),value=String(b.member_id||'');let hash;
   if(cpf){
    if(!/^\d{11}$/.test(cpf)||/^([0-9])\1{10}$/.test(cpf))fail('CPF_INVALIDO');
    const digits=cpf.split('').map(Number),check=n=>(digits.slice(0,n).reduce((sum,d,i)=>sum+d*(n+1-i),0)*10)%11%10;
    if(check(9)!==digits[9]||check(10)!==digits[10])fail('CPF_INVALIDO');
    hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(cpf))),x=>x.toString(16).padStart(2,'0')).join('');
   }else if(!/^[0-9]{1,12}$/.test(value))fail('ID_EVO_INVALIDO');
   let reserved=null;
   if(b.reserved_id){
    const aid=/^event-activity-(\d+)$/.exec(session.source_class_id||'');
    if(!aid)fail('RESERVA_INVALIDA');
    reserved=await db.prepare('SELECT m.* FROM pop_live_event_enrollments n JOIN members m ON m.id=n.member_id WHERE n.activity_id=? AND m.id=?').bind(Number(aid[1]),Number(b.reserved_id)).first();
    if(!reserved)fail('RESERVA_NAO_ENCONTRADA',404);
   }
   for(const unit of [session.unit,session.unit==='gym'?'bike':'gym']){
    const column=unit==='gym'?'gym_client_id':'evo_member_id';
    if(reserved&&unit===session.unit&&!reserved[column]&&(reserved.gym_client_id||reserved.evo_member_id))continue;
    let matches=reserved?[{...reserved,unit_evo_id:String(reserved[column]||800000000000+reserved.id)}]:await rows(db.prepare(`SELECT id,first_name,last_name,birth_date,CAST(${column} AS TEXT) unit_evo_id FROM members WHERE ${cpf?'cpf_hash=? AND '+column+' IS NOT NULL':'CAST('+column+' AS TEXT)=?'} LIMIT 2`).bind(cpf?hash:value));
    if(matches.length>1)fail('CADASTRO_DUPLICADO_REQUER_AUDITORIA',409);
    if(!matches.length){
     const masters=await rows(db.prepare(`SELECT evo_member_id,personal_json FROM evo_member_master WHERE unit=? AND is_current=1 AND ${cpf?"(replace(replace(replace(CAST(json_extract(personal_json,'$.document') AS TEXT),'.',''),'-',''),' ','')=? OR replace(replace(replace(CAST(json_extract(personal_json,'$.documentId') AS TEXT),'.',''),'-',''),' ','')=?)":'CAST(evo_member_id AS TEXT)=?'} LIMIT 2`).bind(unit,...(cpf?[cpf,cpf]:[value])));
     if(masters.length>1)fail('CADASTRO_DUPLICADO_REQUER_AUDITORIA',409);
     if(masters.length){
      const master=masters[0],personal=parse(master.personal_json);
      matches=await rows(db.prepare(`SELECT id,first_name,last_name,birth_date,CAST(${column} AS TEXT) unit_evo_id FROM members WHERE CAST(${column} AS TEXT)=? LIMIT 2`).bind(String(master.evo_member_id)));
      if(!matches.length){
       // Cadastro EVO incompleto: diz o que falta para o tablet pedir ao aluno (nunca usa o ID EVO como CPF).
       const name=[personal.firstName,personal.lastName].filter(Boolean).join(' ')||personal.name||personal.registerName||'',birth=personal.birthDate||null,doc=cpf||String(personal.document||personal.documentId||'').replace(/\D/g,''),okCpf=/^\d{11}$/.test(doc);
       const missing=[...(okCpf?[]:['cpf']),...(birth?[]:['birth_date']),...(name.trim().includes(' ')?[]:['name'])];
       return json({ok:true,found:true,requires_registration:true,missing,source_unit:unit,member:{source_unit:unit,source_evo_id:String(master.evo_member_id),name,birth_date:birth,cpf:okCpf?doc:''}});
      }
     }
    }
    if(!matches.length)continue;
    if(matches.length>1)fail('CADASTRO_DUPLICADO_REQUER_AUDITORIA',409);
    const m=matches[0],cross=unit!==session.unit;
    const profile=await db.prepare('SELECT initial_weight,height FROM pop_fit_profile WHERE member_id=?').bind(m.id).first();
    const w=await db.prepare('SELECT weight_kg FROM pop_fit_weight_history WHERE member_id=? ORDER BY recorded_at DESC,id DESC LIMIT 1').bind(m.id).first();
    const override=await db.prepare('SELECT sex FROM pop_live_health_overrides WHERE member_id=?').bind(m.id).first();
    const master=await db.prepare('SELECT personal_json FROM evo_member_master WHERE unit=? AND evo_member_id=? ORDER BY is_current DESC LIMIT 1').bind(unit,m.unit_evo_id).first();
    const personal=parse(master?.personal_json),gender=String(personal.gender??personal.sex??personal.genderDescription??'').trim().toLowerCase();
    const sex=override?.sex||(['m','male','masculino','masculine'].includes(gender)?'m':['f','female','feminino','feminine'].includes(gender)?'f':null);
    return json({ok:true,found:true,unit:session.unit,cross_unit:cross,source_unit:unit,canEditWeight:true,member:{member_id:cross?String(800000000000+Number(m.id)):m.unit_evo_id,source_unit:unit,source_evo_id:m.unit_evo_id,name:[m.first_name,m.last_name].filter(Boolean).join(' '),birth_date:m.birth_date||personal.birthDate,weight:w?.weight_kg??profile?.initial_weight??null,height:heightCm(profile?.height),sex}});
   }
   if(cpf){
    const draft=await db.prepare("SELECT id,full_name,birth_date,weight_kg,height_cm,sex FROM pop_live_manual_drafts WHERE cpf_hash=? AND status IN ('pending_review','verified_internal','linked') ORDER BY CASE WHEN unit=? THEN 0 ELSE 1 END,id DESC LIMIT 1").bind(hash,session.unit).first();
    if(draft)return json({ok:true,found:true,temporary:true,draft_id:draft.id,member:{name:draft.full_name,birth_date:draft.birth_date,weight:draft.weight_kg,height:draft.height_cm,sex:draft.sex,temporary:true,draft_id:draft.id}});
   }
   return json({ok:true,found:false,unit:session.unit,reason:'ALUNO_NAO_ENCONTRADO',manualDraftAllowed:true});
  }
  // Teacher-authorized profile correction, scoped to a selected student in this session.
  // Sex overrides never mutate the EVO source. Weight updates retain their own history.
  // Height (cm) fills the student's Pop Fit profile when EVO has none, the same field the student edits in Pop Fit.
  const healthRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/members\/(\d+)\/health$/);
  if(healthRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const session=await db.prepare('SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(Number(healthRoute[1])).first();
   if(!session||!['planned','running'].includes(session.status)||!validUnit(session.unit))fail('AULA_NAO_ELEGIVEL',409);
   const memberId=healthRoute[2];
   const selected=await db.prepare(`SELECT m.id FROM pop_live_selected_members p JOIN members m ON m.id=p.member_id WHERE p.session_id=? AND p.evo_member_id=? AND p.unit=? LIMIT 1`).bind(session.id,memberId,session.unit).first();
   if(!selected)fail('ALUNO_NAO_SELECIONADO',409);
   const sex=String(b.sex||'').trim().toLowerCase();
   const hasSex=Object.prototype.hasOwnProperty.call(b,'sex');
   const hasWeight=Object.prototype.hasOwnProperty.call(b,'weight');
   const hasHeight=b.height!=null&&b.height!=='';
   if(!hasSex&&!hasWeight&&!hasHeight)fail('DADOS_NAO_INFORMADOS');
   if(hasSex&&!['m','f'].includes(sex))fail('SEXO_INVALIDO');
   const weight=Number(b.weight);
   if(hasWeight&&(!Number.isFinite(weight)||weight<20||weight>350))fail('PESO_INVALIDO');
   // Accepts centimetres or metres (1,72 → 172).
   const rawHeight=Number(String(b.height??'').replace(',','.')),height=rawHeight>=1&&rawHeight<=2.5?Math.round(rawHeight*1000)/10:rawHeight;
   if(hasHeight&&(!Number.isFinite(height)||height<100||height>230))fail('ALTURA_INVALIDA');
   const key=String(b.idempotency_key||'');
   if(hasWeight&&!/^[0-9a-f-]{36}$/i.test(key))fail('CHAVE_INVALIDA');
   if(hasSex)await db.prepare(`INSERT INTO pop_live_health_overrides(member_id,sex,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(member_id) DO UPDATE SET sex=excluded.sex,updated_at=CURRENT_TIMESTAMP`).bind(selected.id,sex).run();
   if(hasWeight){
    const existing=await db.prepare('SELECT member_id,weight_kg,session_id FROM pop_fit_weight_history WHERE idempotency_key=?').bind(key).first();
    if(existing){
     if(existing.member_id!==selected.id||existing.weight_kg!==weight||existing.session_id!==session.id)fail('CHAVE_JA_UTILIZADA',409);
    }else{
     await db.prepare(`INSERT INTO pop_fit_weight_history(member_id,weight_kg,source,session_id,actor_id,idempotency_key) VALUES(?,?,'pop_live_teacher',?,NULL,?)`).bind(selected.id,weight,session.id,key).run();
    }
   }
   if(hasHeight)await db.prepare(`INSERT INTO pop_fit_profile(member_id,height,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(member_id) DO UPDATE SET height=excluded.height,updated_at=CURRENT_TIMESTAMP`).bind(selected.id,height).run();
   return json({ok:true,saved:true,sex:hasSex?sex:undefined,weight:hasWeight?weight:undefined,height:hasHeight?height:undefined});
  }
  // Explicit teacher selection: only links to the monitoring session, never records attendance.
  const selectRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/select-member$/);
  if(selectRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const session=await db.prepare('SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(Number(selectRoute[1])).first();
   if(!session||!['planned','running'].includes(session.status)||!validUnit(session.unit))fail('AULA_NAO_ELEGIVEL',409);
   const id=String(b.member_id||'');
   if(!/^[0-9]{1,12}$/.test(id))fail('ID_EVO_INVALIDO');
   const cross=Number(id)>=800000000000&&Number(id)<900000000000;
   const member=cross?await db.prepare('SELECT id,first_name,last_name,evo_member_id,gym_client_id FROM members WHERE id=?').bind(Number(id)-800000000000).first():
    await db.prepare(`SELECT id,first_name,last_name FROM members
    WHERE (CASE WHEN ?='gym' THEN CAST(gym_client_id AS TEXT) ELSE CAST(evo_member_id AS TEXT) END)=? LIMIT 1`).bind(session.unit,id).first();
   if(!member)fail('ALUNO_NAO_ENCONTRADO',404);
   await blockIndividual(db,session.id,id);
   await db.prepare(`INSERT OR IGNORE INTO pop_live_selected_members(session_id,member_id,unit,evo_member_id)
    VALUES(?,?,?,?)`).bind(session.id,member.id,session.unit,id).run();
   return json({ok:true,selected:true,member_id:id,name:[member.first_name,member.last_name].filter(Boolean).join(' '),attendance_created:false,checkin_confirmed:false});
  }
  // Removing a monitoring assignment never removes an EVO attendance or the student's profile.
  // Works before and during the class (not after it ended).
  const removeRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/remove-member$/);
  if(removeRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const sid=Number(removeRoute[1]),memberId=String(b.member_id||'');
   if(!/^\d{1,12}$/.test(memberId))fail('ID_EVO_INVALIDO');
   const session=await db.prepare('SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(sid).first();
   // Also allowed while the class is running: the student leaves the screen and the sensor is freed.
   if(!session||!['planned','running'].includes(session.status))fail('AULA_NAO_ELEGIVEL',409);
   const existing=await db.prepare('SELECT device_id FROM pop_live_session_devices WHERE session_id=? AND member_id=?').bind(sid,memberId).first();
   await db.batch([
    db.prepare('INSERT OR IGNORE INTO pop_live_session_exclusions(session_id,member_id) VALUES(?,?)').bind(sid,memberId),
    db.prepare('DELETE FROM pop_live_session_devices WHERE session_id=? AND member_id=?').bind(sid,memberId),
    db.prepare('DELETE FROM pop_live_selected_members WHERE session_id=? AND unit=? AND evo_member_id=?').bind(sid,session.unit,memberId)
   ]);
   return json({ok:true,removed:true,member_id:memberId,device_released:!!existing,attendance_preserved:true});
  }
  // Device catalog and explicit assignment, independent from official EVO attendance.
  const deviceRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/devices$/);
  const assignRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/assign-device$/);
  if(deviceRoute||assignRoute){
   const sid=Number((deviceRoute||assignRoute)[1]);
   const session=await db.prepare('SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(sid).first();
   if(!session||!validUnit(session.unit)||!['planned','running'].includes(session.status))fail('AULA_NAO_ELEGIVEL',409);
   if(deviceRoute){
    if(request.method!=='GET')fail('METODO_INVALIDO',405);
    const devices=await rows(db.prepare(`SELECT d.id,d.reference_number,d.display_name,d.device_type,
      CASE WHEN l.device_id IS NULL THEN 0 ELSE 1 END occupied
      FROM pop_live_devices d LEFT JOIN pop_live_session_devices l ON l.device_id=d.id AND l.session_id=?
      WHERE d.active=1 AND (CASE WHEN ?='gym' THEN d.unit_gym ELSE d.unit_bike END)=1
      ORDER BY d.device_type,CAST(d.reference_number AS INTEGER),d.reference_number,d.id LIMIT 100`).bind(sid,session.unit));
    return json({ok:true,unit:session.unit,devices});
   }
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const id=String(b.member_id||''),deviceId=Number(b.device_id);
   if(!/^[0-9]{1,12}$/.test(id)||!Number.isSafeInteger(deviceId)||deviceId<=0)fail('DADOS_INVALIDOS');
   await blockIndividual(db,sid,id);
   const selected=await db.prepare('SELECT member_id FROM pop_live_selected_members WHERE session_id=? AND unit=? AND evo_member_id=?').bind(sid,session.unit,id).first();
   if(!selected)fail('SELECIONE_ALUNO_ANTES',409);
   const device=await db.prepare(`SELECT id,reference_number,device_type FROM pop_live_devices WHERE id=? AND active=1 AND (CASE WHEN ?='gym' THEN unit_gym ELSE unit_bike END)=1 AND device_type=?`).bind(deviceId,session.unit,session.unit==='bike'?'cadence':'heart_rate').first();
   if(!device)fail('DISPOSITIVO_INDISPONIVEL',404);
   const busy=await db.prepare('SELECT member_id FROM pop_live_session_devices WHERE session_id=? AND device_id=?').bind(sid,deviceId).first();
   if(busy&&String(busy.member_id)!==id)fail('DISPOSITIVO_EM_USO',409);
   const eligible=`EXISTS(SELECT 1 FROM pop_live_selected_members p JOIN pop_live_sessions s ON s.id=p.session_id
     WHERE p.session_id=? AND p.evo_member_id=? AND s.status IN ('planned','running'))`;
   const saved=await db.batch([
    db.prepare(`DELETE FROM pop_live_session_devices WHERE session_id=? AND member_id=? AND device_id<>? AND ${eligible}
     AND NOT EXISTS(SELECT 1 FROM pop_live_session_devices WHERE session_id=? AND device_id=?)`).bind(sid,id,deviceId,sid,id,sid,deviceId),
    db.prepare(`INSERT OR IGNORE INTO pop_live_session_devices(session_id,device_id,member_id) SELECT ?,?,? WHERE ${eligible}`).bind(sid,deviceId,id,sid,id),
    db.prepare(`DELETE FROM pop_live_session_exclusions WHERE session_id=? AND member_id=?
     AND EXISTS(SELECT 1 FROM pop_live_session_devices WHERE session_id=? AND member_id=? AND device_id=?)`).bind(sid,id,sid,id,deviceId),
    db.prepare('SELECT 1 ok FROM pop_live_session_devices WHERE session_id=? AND member_id=? AND device_id=?').bind(sid,id,deviceId)
   ]);
   if(!saved[3].results?.length)fail('VINCULO_NAO_CONFIRMADO',409);
   return json({ok:true,assigned:true,member_id:id,device_id:device.id,reference_number:device.reference_number,device_type:device.device_type,attendance_created:false});
  }
  // Troca de Bike: manter métricas vinculadas ao aluno na mesma sessão.
  const swapRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/switch-bike$/);
  if(swapRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const sid=Number(swapRoute[1]),id=String(b.member_id||''),deviceId=Number(b.device_id);
   if(!/^\d{1,12}$/.test(id)||!Number.isSafeInteger(deviceId)||deviceId<=0)fail('DADOS_INVALIDOS');
   const session=await db.prepare('SELECT id,unit,status FROM pop_live_sessions WHERE id=?').bind(sid).first();
   if(!session||session.unit!=='bike'||!['planned','running'].includes(session.status))fail('AULA_NAO_ELEGIVEL',409);
   const current=await db.prepare('SELECT a.device_id,d.reference_number watch FROM pop_live_session_devices a JOIN pop_live_devices d ON d.id=a.device_id WHERE a.session_id=? AND a.member_id=?').bind(sid,id).first();
   if(!current)fail('ALUNO_SEM_BIKE_NA_AULA',409);
   const next=await db.prepare("SELECT id,reference_number FROM pop_live_devices WHERE id=? AND active=1 AND unit_bike=1 AND device_type='cadence'").bind(deviceId).first();
   if(!next)fail('BIKE_INDISPONIVEL',404);
   if(current.device_id===next.id)return json({ok:true,swapped:true,member_id:id,old_watch:current.watch,watch:next.reference_number,unchanged:true});
   const occupied=await db.prepare('SELECT member_id FROM pop_live_session_devices WHERE session_id=? AND device_id=?').bind(sid,deviceId).first();
   if(occupied)fail('BIKE_OCUPADA',409);
   const update=await db.prepare(`UPDATE pop_live_session_devices SET device_id=? WHERE session_id=? AND member_id=? AND device_id=? AND NOT EXISTS(SELECT 1 FROM pop_live_session_devices WHERE session_id=? AND device_id=?)`).bind(deviceId,sid,id,current.device_id,sid,deviceId).run();
   if(update.meta?.changes!==1)fail('TROCA_NAO_CONFIRMADA',409);
   return json({ok:true,swapped:true,member_id:id,old_watch:current.watch,watch:next.reference_number,device_id:next.id});
  }
  // Read-only profile lookup limited to confirmed participants in an official class.
  const profileRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/members\/(\d+)\/profile$/);
  if(profileRoute){
   if(request.method!=='GET')fail('METODO_INVALIDO',405);
   const session=await db.prepare('SELECT * FROM pop_live_sessions WHERE id=?').bind(Number(profileRoute[1])).first();
   if(!session||session.source!=='d1'||session.status!=='planned')fail('AULA_NAO_ELEGIVEL',409);
   const participant=(await participants(db,session)).find(p=>p.member_id===profileRoute[2]);
   if(!participant)fail('CHECKIN_REAL_OBRIGATORIO',409);
   const ids=await rows(db.prepare(`SELECT id FROM members WHERE (CASE WHEN ?='gym' THEN CAST(gym_client_id AS TEXT) ELSE CAST(evo_member_id AS TEXT) END)=? LIMIT 2`).bind(session.unit,profileRoute[2]));
   if(ids.length!==1)fail('CADASTRO_NAO_IDENTIFICADO_UNICAMENTE',409);
   const history=await rows(db.prepare('SELECT weight_kg,recorded_at,source FROM pop_fit_weight_history WHERE member_id=? ORDER BY recorded_at DESC,id DESC LIMIT 12').bind(ids[0].id));
   return json({ok:true,member:{member_id:participant.member_id,name:participant.name,age:participant.age,weight:participant.weight,height:participant.height,sex:participant.sex,watch:participant.watch,profileComplete:participant.profileComplete},weight_history:history});
  }
  // Authenticated teacher-device weight update. Never modifies EVO attendance.
  const weightRoute=path.match(/^\/pop-live\/sessions\/(\d+)\/members\/(\d+)\/weight$/);
  if(weightRoute){
   if(request.method!=='POST')fail('METODO_INVALIDO',405);
   const session=await db.prepare('SELECT id,unit,source,status FROM pop_live_sessions WHERE id=?').bind(Number(weightRoute[1])).first();
   if(!session||session.source!=='d1'||session.status!=='planned')fail('AULA_NAO_ELEGIVEL',409);
   const memberId=weightRoute[2],weight=Number(b.weight),key=String(b.idempotency_key||'');
   if(!Number.isFinite(weight)||weight<20||weight>350||!/^[0-9a-f-]{36}$/i.test(key))fail('PESO_OU_CHAVE_INVALIDA');
   const eligible=await db.prepare(`SELECT 1 ok FROM checkin_reservation_snapshots
     WHERE unit=? AND evo_member_id=? AND session_id=(SELECT source_class_id FROM pop_live_sessions WHERE id=?)
     AND activity_date=(SELECT substr(starts_at,1,10) FROM pop_live_sessions WHERE id=?)
     AND checked_in=1 AND removed=0 AND lower(COALESCE(status,'')) NOT IN ('cancelled','canceled','cancelado','cancelada') LIMIT 1`).bind(session.unit,memberId,session.id,session.id).first();
   if(!eligible)fail('CHECKIN_REAL_OBRIGATORIO',409);
   const members=await rows(db.prepare(`SELECT id FROM members WHERE (CASE WHEN ?='gym' THEN CAST(gym_client_id AS TEXT) ELSE CAST(evo_member_id AS TEXT) END)=? LIMIT 2`).bind(session.unit,memberId));
   if(members.length!==1)fail('CADASTRO_NAO_IDENTIFICADO_UNICAMENTE',409);
   const existing=await db.prepare('SELECT member_id,weight_kg,session_id FROM pop_fit_weight_history WHERE idempotency_key=?').bind(key).first();
   if(existing){
    if(existing.member_id!==members[0].id||existing.weight_kg!==weight||existing.session_id!==session.id)fail('CHAVE_JA_UTILIZADA',409);
    return json({ok:true,saved:true,duplicate:true,weight});
   }
   await db.prepare(`INSERT INTO pop_fit_weight_history(member_id,weight_kg,source,session_id,actor_id,idempotency_key)
     VALUES(?,?,'pop_live_teacher',?,NULL,?)`).bind(members[0].id,weight,session.id,key).run();
   return json({ok:true,saved:true,weight});
  }
  const match=path.match(/^\/pop-live\/sessions\/(\d+)(?:\/(participants|suggested|refresh-suggested|start|finish|close|results|audit|challenges|winner-card))?$/);
  if(!match)fail('ROTA_INVALIDA',404);
  const s=await db.prepare('SELECT * FROM pop_live_sessions WHERE id=?').bind(Number(match[1])).first();
  if(!s||!['manual','d1'].includes(s.source))fail('SESSAO_NAO_ENCONTRADA',404);
  const action=match[2];
  if(request.method==='GET'){
   if(action==='participants')return json({ok:true,participants:await participantPhotos(db,s.unit,await participants(db,s),url.origin),remote_active:Number(s.remote_until||0)>Date.now()});
   if(action==='suggested')return json({ok:true,...await suggestedList(db,s)});
   if(action==='audit'){
    const devices=await rows(db.prepare('SELECT device_id,member_id,result_json FROM pop_live_session_devices WHERE session_id=? ORDER BY device_id').bind(s.id));
    const performances=await rows(db.prepare('SELECT member_id FROM pop_live_member_performance WHERE session_id=?').bind(s.id));
    const saved=new Set(performances.map(p=>Number(p.member_id)));
    const pending=[];
    for(const d of devices){
     const raw=String(d.member_id||'');
     const internal=/^800000\d+$/.test(raw)?Number(raw)-800000000000:null;
     const candidates=await rows(db.prepare('SELECT id,first_name,last_name FROM members WHERE id=? OR CAST(evo_member_id AS TEXT)=? OR CAST(gym_client_id AS TEXT)=? LIMIT 3').bind(internal||-1,raw,raw));
     const unique=[...new Map(candidates.map(m=>[m.id,m])).values()];
     const member=unique.length===1?unique[0]:null;
     const reason=!d.result_json?'RESULTADO_AUSENTE':!raw?'ALUNO_NAO_IDENTIFICADO':unique.length>1?'IDENTIDADE_AMBIGUA':!member?'CADASTRO_NAO_LOCALIZADO':!saved.has(member.id)?'DESEMPENHO_SEM_VINCULO':null;
     if(reason)pending.push({device_id:d.device_id,raw_member_id:raw,candidate:member||null,reason,has_result:!!d.result_json});
    }
    return json({ok:true,session_id:s.id,unit:s.unit,devices_with_results:devices.filter(d=>!!d.result_json).length,linked_performances:performances.length,pending,consistent:pending.length===0&&devices.filter(d=>!!d.result_json).length===performances.length});
   }
   if(action==='results')return json({ok:true,status:s.status,results:parse(s.results_json)});
   if(!action)return json({ok:true,session:s});fail('METODO_INVALIDO',405);
  }
  if(request.method!=='POST')fail('METODO_INVALIDO',405);
  // Refresh the class reservations from EVO on the instructor's request, the same update the
  // Aulas e Check-in admin screen performs. One EVO request per class every 30 s at most.
  if(action==='refresh-suggested'){
   if(s.source!=='d1'||!s.source_class_id)return json({ok:true,refreshed:false,...await suggestedList(db,s)});
   if(!['planned','running'].includes(s.status))fail('AULA_ENCERRADA',409);
   if(typeof deps.refreshReservations!=='function')fail('ATUALIZACAO_INDISPONIVEL',503);
   await db.prepare('CREATE TABLE IF NOT EXISTS pop_live_suggested_refresh(session_id INTEGER PRIMARY KEY,refreshed_at INTEGER NOT NULL)').run();
   const now=Date.now();
   const claim=await db.prepare('INSERT INTO pop_live_suggested_refresh(session_id,refreshed_at) VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET refreshed_at=excluded.refreshed_at WHERE excluded.refreshed_at-pop_live_suggested_refresh.refreshed_at>=30000').bind(s.id,now).run();
   let refreshed=false;
   if(claim.meta?.changes){await deps.refreshReservations(s);refreshed=true;}
   return json({ok:true,refreshed,...await suggestedList(db,s)});
  }
  // This assignment contract is ready for the authenticated Club Pop check-in adapter.
  // It never creates a check-in or infers a watch from a bike/slot number.
  if(action==='participants'){
   if(s.source==='manual')fail('TESTE_USA_DISPOSITIVOS_DA_UNIDADE',409);
   if(s.status!=='planned')fail('ASSOCIACAO_BLOQUEADA',409);
   const eligible=(await participants(db,s)).find(p=>p.member_id===String(b.member_id));
   if(!eligible)fail('CHECKIN_REAL_OBRIGATORIO',409);
   const d=await db.prepare("SELECT id FROM pop_live_devices WHERE reference_number=? AND active=1 AND device_type='heart_rate' AND ((?='bike' AND unit_bike=1) OR (?='gym' AND unit_gym=1))").bind(String(b.watch),s.unit,s.unit).first();
   if(!d)fail('RELOGIO_NAO_CADASTRADO',404);
   const existing=await db.prepare('SELECT member_id,device_id FROM pop_live_session_devices WHERE session_id=? AND (device_id=? OR member_id=?)').bind(s.id,d.id,String(b.member_id)).first();
   if(existing&&(existing.member_id!==String(b.member_id)||existing.device_id!==d.id))fail('RELOGIO_OU_ALUNO_JA_ASSOCIADO',409);
   await db.prepare('INSERT INTO pop_live_session_devices(session_id,device_id,member_id) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(s.id,d.id,String(b.member_id)).run();
   return json({ok:true});
  }
  if(!/^[0-9a-f-]{36}$/i.test(b.operation_key||''))fail('CHAVE_INVALIDA');
  if(action==='start'){
   const rules=validateRules(b.rules);
   // Distance goal (km) needs the bike cadence sensors; Gym classes have no distance.
   if(rules.type==='distance'&&s.unit!=='bike')fail('META_INVALIDA');
   const storedRules=rules;
   // goal_type has a legacy CHECK (ranking/collective/zone) in D1: a distance goal is stored as
   // collective there; the real goal type stays in rules_json.
   const now=Date.now();
   await db.prepare("UPDATE pop_live_sessions SET status='running',rules_json=?,operation_key=?,started_at=?,goal_type=?,goal_value=?,goal_zone=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='planned'").bind(JSON.stringify(storedRules),b.operation_key,now,rules.type==='none'?'ranking':rules.type==='calories'?'collective':rules.type==='distance'?'collective':'zone',rules.target,rules.zone,s.id).run();
   const current=await db.prepare('SELECT * FROM pop_live_sessions WHERE id=?').bind(s.id).first();
   if(current.operation_key!==b.operation_key||JSON.stringify(validateRules(parse(current.rules_json)))!==JSON.stringify(rules))fail('SESSAO_JA_INICIADA',409);
   return json({ok:true,session:current});
  }
  if(s.operation_key!==b.operation_key)fail('SESSAO_EM_OUTRO_APARELHO',409);
  // Vencedores dos desafios da aula (pódio de cada desafio), enviados pelo tablet no fim da aula.
  if(action==='challenges'&&request.method==='POST'){
   if(!['finished','closed'].includes(s.status))fail('AULA_NAO_ENCERRADA',409);
   const list=cleanChallenges(b.challenges);if(!list)fail('DESAFIOS_INVALIDOS');
   await ensureClassChallenges(db);
   if(list.length)await db.batch(list.map(c=>db.prepare('INSERT OR IGNORE INTO pop_live_class_challenges(session_id,seq,type,title,finished_at,podium_json) VALUES(?,?,?,?,?,?)').bind(s.id,c.seq,c.type,c.title,c.at,JSON.stringify(c.podium))));
   return json({ok:true,saved:list.length});
  }
  // Parabéns no WhatsApp ao 1º lugar de cada ranking: uma imagem por aluno, enviada uma única vez.
  if(action==='winner-card'){
   if(typeof deps.winnerDeps!=='function')fail('WHATSAPP_INDISPONIVEL',503);
   return json({ok:true,...await winnerCard(db,s,b,deps.winnerDeps(s))});
  }
  if(action==='finish'){
   // Aula encerrada automaticamente pelo servidor (parada mais de 1 hora): os dados do aparelho
   // ainda são aceitos quando ele sincronizar, para nada se perder.
   const pending=s.status==='finished'&&parse(s.results_json)?.auto===true;
   if((s.status==='finished'&&!pending)||s.status==='closed')return json({ok:true,session:s});
   if(s.status!=='running'&&!pending)fail('ESTADO_INVALIDO',409);
   // Sem limite de duração: uma aula esquecida aberta por horas ainda precisa poder ser encerrada.
   const at=Number(b.finished_at);if(!Number.isSafeInteger(at)||at<s.started_at||at>Date.now()+60000)fail('HORARIO_INVALIDO');
   const results=consolidate(b.people,(at-s.started_at)/1000,parse(s.rules_json),s.unit);
   // Saúde dos sensores das bikes (Central Pop Live). Opcional: dado inválido é descartado.
   if(s.unit==='bike'){const sh=cleanSensorHealth(b.sensor_health,(at-s.started_at)/1000);if(sh)results.sensor_health=sh}
   const assigned=s.source==='manual'?await participants(db,s):await rows(db.prepare('SELECT a.member_id,d.reference_number watch FROM pop_live_session_devices a JOIN pop_live_devices d ON d.id=a.device_id WHERE session_id=?').bind(s.id));
   for(const p of results.people)if(!assigned.some(a=>a.member_id===p.member_id))fail('PARTICIPANTE_NAO_ASSOCIADO',409);
   await db.prepare("UPDATE pop_live_sessions SET status='finished',finished_at=?,results_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND (status='running' OR (status='finished' AND json_extract(results_json,'$.auto')=1)) AND operation_key=?").bind(at,JSON.stringify(results),s.id,b.operation_key).run();
   return json({ok:true,session:await db.prepare('SELECT * FROM pop_live_sessions WHERE id=?').bind(s.id).first()});
  }
  if(action==='close'){
   if(s.status==='closed')return json({ok:true,saved:true,session:s});
   if(s.status!=='finished')fail('FINALIZE_ANTES_DE_ENCERRAR',409);
   const results=parse(s.results_json);
   // Encerrada automaticamente: espera o aparelho mandar os resultados antes de fechar de vez.
   if(results.auto===true)fail('FINALIZE_ANTES_DE_ENCERRAR',409);
   // Aulas manuais monitoradas também geram desempenho no Pop Fit, sem criar presença EVO.
   const performance=[];
   for(const p of results.people||[]){
    // Accept direct EVO IDs from either unit and cross-unit temporary IDs (800000000000 + members.id).
    const raw=String(p.member_id);
    const internal=/^800000\d+$/.test(raw)?Number(raw)-800000000000:-1;
    const matches=await rows(db.prepare("SELECT id FROM members WHERE id=? OR CAST(gym_client_id AS TEXT)=? OR CAST(evo_member_id AS TEXT)=? LIMIT 3").bind(internal,raw,raw));
    const unique=[...new Set(matches.map(x=>x.id))];
    // Never assign an ambiguous identity. The device's raw result is retained for audit.
    if(unique.length!==1)continue;
    const m={id:unique[0]};
    const t=p.sensor_types||['heart_rate'],hr=t.includes('heart_rate'),cad=t.includes('cadence'),speed=t.includes('speed');
    performance.push(db.prepare(`INSERT INTO pop_live_member_performance
    (session_id,member_id,unit,sensor_types_json,duration_seconds,hr_avg,hr_max,calories_estimated,zones_seconds_json,rpm_avg,rpm_max,speed_avg_kmh,speed_max_kmh,distance_km,metric_quality_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(session_id,member_id) DO NOTHING`).bind(s.id,m.id,s.unit,JSON.stringify(t),Math.round(results.duration||0),hr?p.hr_avg??null:null,hr?p.hr_max??null:null,p.kcal,hr?JSON.stringify(p.zones):null,cad?p.rpm_avg??null:null,cad?p.rpm_max??null:null,(speed||cad)?p.speed_avg_kmh??null:null,(speed||cad)?p.speed_max_kmh??null:null,(speed||cad)?p.distance_km??null:null,cad&&(p.virtual_route||p.cue_s!=null)?JSON.stringify({...(p.virtual_route?{virtual_route:p.virtual_route}:{}),...(p.cue_s!=null?{cue_s:p.cue_s,cue_in:p.cue_in}:{})}):'{}'));
   }
   // D1 batch is transactional: every individual result and close marker commit together.
   await db.batch([
    ...performance,
    ...(s.source==='manual'?[]:results.people).map(p=>db.prepare('UPDATE pop_live_session_devices SET result_json=? WHERE session_id=? AND member_id=?').bind(JSON.stringify(p),s.id,p.member_id)),
    db.prepare("UPDATE pop_live_sessions SET status='closed',closed_at=?,close_key=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='finished' AND operation_key=?").bind(Date.now(),b.operation_key,s.id,b.operation_key)
   ]);
   return json({ok:true,saved:true,session:await db.prepare('SELECT * FROM pop_live_sessions WHERE id=?').bind(s.id).first()});
  }
  fail('ROTA_INVALIDA',404);
 }catch(e){if(!e.status)console.error('pop_live_operation_failed',e.message);return json({ok:false,error:e.status?e.message:'POP_LIVE_INDISPONIVEL'},e.status||503)}
}


// ----- Vencedores dos desafios da aula -----
export const CLASS_CHALLENGE_TYPES=['distance','rpm','speed','zoneRpm','zoneSpeed','steady','ladder','teams','classRpm','classSpeed','survival','relay'];
let classChallengesReady=false;
export async function ensureClassChallenges(db){
 if(classChallengesReady)return;
 await db.prepare(`CREATE TABLE IF NOT EXISTS pop_live_class_challenges(session_id INTEGER NOT NULL,seq INTEGER NOT NULL,type TEXT NOT NULL,title TEXT NOT NULL,finished_at INTEGER,podium_json TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(session_id,seq))`).run();
 classChallengesReady=true;
}
const txt=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n?v.trim():null;
const memberId=v=>v===null||v===undefined||v===''?null:/^\d{1,12}$/.test(String(v))?String(v):undefined;
export function cleanChallenges(raw){
 if(!Array.isArray(raw)||raw.length>50)return null;const out=[],seen=new Set();
 for(const c of raw){
  const seq=Number(c?.seq),title=txt(c?.title,80),at=Number(c?.at);
  if(!Number.isInteger(seq)||seq<1||seq>50||seen.has(seq)||!CLASS_CHALLENGE_TYPES.includes(c?.type)||!title||!Array.isArray(c?.podium)||c.podium.length<1||c.podium.length>3)return null;
  const podium=[];
  for(const p of c.podium){
   const place=Number(p?.place),name=txt(p?.name,80),value=txt(p?.value,40),mid=memberId(p?.member_id),bike=p?.bike===undefined||p?.bike===null?null:Number(p.bike);
   if(!Number.isInteger(place)||place<1||place>3||!name||!value||mid===undefined||(bike!==null&&!(Number.isInteger(bike)&&bike>=1&&bike<=60)))return null;
   let members;
   if(p.members!==undefined){if(!Array.isArray(p.members)||p.members.length>12)return null;members=[];for(const m of p.members){const n=txt(m?.name,80),id=memberId(m?.member_id),bk=m?.bike===undefined||m?.bike===null?null:Number(m.bike),hv=m?.value!==undefined&&m?.value!==null,mv=hv?txt(m.value,40):null;if(!n||id===undefined||(bk!==null&&!(Number.isInteger(bk)&&bk>=1&&bk<=60))||(hv&&!mv))return null;members.push({name:n,member_id:id,bike:bk,...(mv?{value:mv}:{})})}}
   podium.push({place,name,value,member_id:mid,bike,...(members?{members}:{})});
  }
  seen.add(seq);out.push({seq,type:c.type,title,at:Number.isSafeInteger(at)&&at>0?at:null,podium});
 }
 return out;
}
