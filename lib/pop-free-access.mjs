import {ensureFreeRides} from "./pop-free.mjs";
const BRT=3*3600e3;
// Bike Pop Free é um serviço pago: cada pedal precisa de uma liberação da recepção.
// O aluno pede pelo celular (fica "aguardando"), a recepção sincroniza o cadastro com a EVO e libera
// escolhendo a forma de pagamento. A liberação vale até o fim do dia e é usada no "Iniciar treino".
export const ACCESS_KINDS={totalpass:"Check-in TotalPass",wellhub:"Check-in Wellhub (Gympass)",avulsa:"Aula avulsa (paga na recepção)",aula:"Aluno da aula (reserva)"};
const MANUAL_KINDS=new Set(["totalpass","wellhub","avulsa"]);
// Aluno reservado na aula que está acontecendo (de 30 min antes até 60 min depois do início) já pagou ou fez
// check-in: pode trocar o telão pelo monitoramento individual sem passar pela recepção.
export const CLASS_BEFORE_MIN=30,CLASS_AFTER_MIN=60;
export async function classAccess(db,evoId,now=Date.now(),soon=false){
  const id=String(evoId||"");if(!/^\d+$/.test(id))return null;
  const local=new Date(now-BRT).toISOString(),day=local.slice(0,10),min=Number(local.slice(11,13))*60+Number(local.slice(14,16));
  let rows;
  try{rows=(await db.prepare("SELECT session_id,start_time,activity_name,slot_number FROM checkin_reservation_snapshots WHERE unit='bike' AND evo_member_id=? AND activity_date=? AND removed=0 ORDER BY start_time").bind(id,day).all()).results||[]}
  catch(e){if(String(e.message||e).includes("no such table"))return null;throw e}
  for(const r of rows){const m=/^(\d{2}):(\d{2})/.exec(String(r.start_time||""));if(!m)continue;const start=Number(m[1])*60+Number(m[2]);
    const c={session_id:String(r.session_id),time:m[1]+":"+m[2],name:String(r.activity_name||"Bike Pop"),bike:r.slot_number?String(r.slot_number):""};
    if(min>=start-CLASS_BEFORE_MIN&&min<=start+CLASS_AFTER_MIN)return soon?null:c;
    // Aula de hoje que ainda vai abrir: o aluno espera sem precisar da recepção.
    if(soon&&min<start-CLASS_BEFORE_MIN){const o=start-CLASS_BEFORE_MIN;return {...c,opens_at:String(Math.floor(o/60)).padStart(2,"0")+":"+String(o%60).padStart(2,"0")}}}
  return null;
}
export const classSoon=(db,evoId,now=Date.now())=>classAccess(db,evoId,now,true);
const iso=ms=>new Date(ms).toISOString();
export const dayStart=now=>Date.parse(new Date(now-BRT).toISOString().slice(0,10)+"T00:00:00.000Z")+BRT;
export const dayEnd=now=>dayStart(now)+86400e3-1;

export async function ensureFreeAccess(db){
  await db.prepare("CREATE TABLE IF NOT EXISTS pop_free_access(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',kind TEXT,requested_at TEXT,released_at TEXT,released_by TEXT,valid_until TEXT,ride_id INTEGER,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS pop_free_access_member ON pop_free_access(member_id,status)").run();
}
// Pedido de outro dia ou liberação vencida não valem mais.
async function expireOld(db,now){
  await db.prepare("UPDATE pop_free_access SET status='expired' WHERE (status='released' AND valid_until<?) OR (status='pending' AND requested_at<?)").bind(iso(now),iso(dayStart(now))).run();
}
const out=r=>r?{id:r.id,status:r.status,kind:r.kind||"",kind_label:ACCESS_KINDS[r.kind]||"",requested_at:r.requested_at||null,released_at:r.released_at||null,valid_until:r.valid_until||null}:{status:"none"};

// Aluno: situação atual (liberado pela recepção > aluno da aula agora > aguardando > nada).
export async function accessState(db,memberId,now=Date.now(),evoId=null){
  await ensureFreeAccess(db);await expireOld(db,now);
  const r=await db.prepare("SELECT * FROM pop_free_access WHERE member_id=? AND status IN ('released','pending') ORDER BY CASE status WHEN 'released' THEN 0 ELSE 1 END,id LIMIT 1").bind(memberId).first();
  if(r&&r.status==="released")return out(r);
  const c=await classAccess(db,evoId,now);
  if(c)return {status:"released",kind:"aula",kind_label:"Aluno da aula das "+c.time,auto:true,class:c};
  const later=await classSoon(db,evoId,now);
  return later?{...out(r),class_soon:later}:out(r);
}
// Aluno: entrou no Bike Pop Free sem liberação → cria o pedido que aparece na tela da recepção.
export async function requestAccess(db,memberId,now=Date.now(),evoId=null){
  const s=await accessState(db,memberId,now,evoId);if(s.status!=="none"||s.class_soon)return s;
  await db.prepare("INSERT INTO pop_free_access(member_id,status,requested_at) VALUES(?,'pending',?)").bind(memberId,iso(now)).run();
  return accessState(db,memberId,now);
}
export async function hasRelease(db,memberId,now=Date.now(),evoId=null){return (await accessState(db,memberId,now,evoId)).status==="released"}
// "Iniciar treino": usa uma liberação (uma por pedal). Atômico: dois cliques não gastam duas.
export async function useRelease(db,memberId,rideId,now=Date.now(),evoId=null){
  await ensureFreeAccess(db);await expireOld(db,now);
  const r=await db.prepare("UPDATE pop_free_access SET status='used',ride_id=? WHERE id=(SELECT id FROM pop_free_access WHERE member_id=? AND status='released' ORDER BY id LIMIT 1) AND status='released' RETURNING id").bind(rideId,memberId).first();
  if(r)return {id:r.id};
  // Sem liberação da recepção: vale a reserva na aula de agora. Fica registrado na lista da recepção.
  const c=await classAccess(db,evoId,now);
  if(c){
    await db.prepare("UPDATE pop_free_access SET status='cancelled',released_at=COALESCE(released_at,?) WHERE member_id=? AND status='pending'").bind(iso(now),memberId).run();
    const ins=await db.prepare("INSERT INTO pop_free_access(member_id,status,kind,requested_at,released_at,released_by,valid_until,ride_id) VALUES(?,'used','aula',?,?,?,?,?) RETURNING id").bind(memberId,iso(now),iso(now),"Automático · aula das "+c.time+(c.bike?" · bike "+c.bike:""),iso(now),rideId).first();
    // Começou o pedal individual na aula: sai do telão (mesmo se entrou pelo cartão do Bike Pop Free).
    await chooseIndividual(db,{memberId,evoId,sessionId:c.session_id},now);
    return {id:ins.id,auto:true};
  }
  return {error:"AGUARDANDO_LIBERACAO",status:403};
}

// ---- Recepção ----
const maskCpf=last4=>/^\d{4}$/.test(String(last4||""))?"•••.•••.•"+String(last4).slice(0,2)+"-"+String(last4).slice(2):"";
function memberOut(m){
  const name=[m.first_name,m.last_name].filter(Boolean).join(" ").trim()||"Aluno sem nome";
  return {member_id:Number(m.id),name,cpf:maskCpf(m.cpf_last4),evo_id:m.evo_member_id?String(m.evo_member_id):"",synced:!!(m.evo_member_id||m.gym_client_id)};
}
const MEMBER_COLS="m.id,m.first_name,m.last_name,m.cpf_last4,m.evo_member_id,m.gym_client_id";

// Lista do dia (pedidos e liberações) e, se houver, a busca por nome, CPF (hash) ou ID EVO.
export async function adminList(db,{q="",cpfHash=null}={},now=Date.now()){
  await ensureFreeAccess(db);await ensureFreeRides(db);await expireOld(db,now);
  const rows=await db.prepare(`SELECT a.*,${MEMBER_COLS},(SELECT f.status FROM pop_free_rides f WHERE f.id=a.ride_id) ride_status
    FROM pop_free_access a JOIN members m ON m.id=a.member_id
    WHERE a.status IN ('pending','released') OR (a.status='used' AND a.released_at>=?) OR (a.status='cancelled' AND a.released_at>=?)
    ORDER BY a.id DESC LIMIT 200`).bind(iso(dayStart(now)),iso(dayStart(now))).all();
  const items=(rows.results||[]).map(r=>({...out(r),released_by:r.released_by||"",ride_status:r.ride_status||"",...memberOut(r)}));
  let found=[];const text=String(q||"").trim().slice(0,80);
  if(cpfHash||text.length>=3){
    let res;
    if(cpfHash)res=await db.prepare(`SELECT ${MEMBER_COLS} FROM members m WHERE m.cpf_hash=? LIMIT 5`).bind(cpfHash).all();
    else if(/^\d{1,12}$/.test(text))res=await db.prepare(`SELECT ${MEMBER_COLS} FROM members m WHERE CAST(m.evo_member_id AS TEXT)=? OR m.gym_client_id=? LIMIT 5`).bind(text,text).all();
    else{const like="%"+text.replace(/[%_]/g,"").toLowerCase()+"%";res=await db.prepare(`SELECT ${MEMBER_COLS} FROM members m WHERE lower(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')) LIKE ? ORDER BY m.first_name LIMIT 20`).bind(like).all()}
    found=(res.results||[]).map(memberOut);
    for(const f of found){const s=await accessState(db,f.member_id,now,f.evo_id);f.access=s}
  }
  return {items,found,kinds:ACCESS_KINDS};
}
export async function adminMember(db,memberId){
  const id=Number(memberId);if(!Number.isSafeInteger(id)||id<1)return null;
  return db.prepare(`SELECT ${MEMBER_COLS},m.cpf_hash FROM members m WHERE m.id=?`).bind(id).first();
}
export async function adminRelease(db,{memberId,kind,by},now=Date.now()){
  if(!MANUAL_KINDS.has(kind))return {error:"TIPO_INVALIDO",status:400};
  const m=await adminMember(db,memberId);if(!m)return {error:"ALUNO_NAO_ENCONTRADO",status:404};
  if(!(m.evo_member_id||m.gym_client_id))return {error:"SINCRONIZE_COM_EVO",status:409};
  const s=await accessState(db,m.id,now);
  if(s.status==="released")return {error:"JA_LIBERADO",status:409,access:s};
  const who=String(by||"").slice(0,80),until=iso(dayEnd(now));
  if(s.status==="pending")await db.prepare("UPDATE pop_free_access SET status='released',kind=?,released_at=?,released_by=?,valid_until=? WHERE id=? AND status='pending'").bind(kind,iso(now),who,until,s.id).run();
  else await db.prepare("INSERT INTO pop_free_access(member_id,status,kind,requested_at,released_at,released_by,valid_until) VALUES(?,'released',?,?,?,?,?)").bind(m.id,kind,iso(now),iso(now),who,until).run();
  return {access:await accessState(db,m.id,now),member:memberOut(m)};
}
// Liberação ainda não usada (ou pedido) pode ser cancelada.
export async function adminCancel(db,{id},now=Date.now()){
  await ensureFreeAccess(db);
  const n=Number(id);if(!Number.isSafeInteger(n)||n<1)return {error:"LIBERACAO_INVALIDA",status:400};
  const r=await db.prepare("UPDATE pop_free_access SET status='cancelled',released_at=COALESCE(released_at,?) WHERE id=? AND status IN ('pending','released') RETURNING id").bind(iso(now),n).first();
  return r?{cancelled:r.id}:{error:"LIBERACAO_JA_USADA",status:409};
}

// ---- Aula com monitoramento individual: o aluno não aparece no telão nem nos sugeridos do tablet ----
export async function ensureClassChoice(db){
  await db.prepare("CREATE TABLE IF NOT EXISTS pop_free_class_individual(unit TEXT NOT NULL,session_id TEXT NOT NULL,evo_member_id TEXT NOT NULL,member_id INTEGER,chosen_at TEXT NOT NULL,PRIMARY KEY(unit,session_id,evo_member_id))").run();
}
// Só vale para uma reserva do próprio aluno, hoje, nessa aula. Tira o aluno da bike associada no tablet, se houver.
export async function chooseIndividual(db,{memberId,evoId,sessionId},now=Date.now()){
  const evo=String(evoId||""),sid=String(sessionId||"");
  if(!/^\d+$/.test(evo)||!/^\d+$/.test(sid))return {error:"AULA_INVALIDA",status:400};
  const day=new Date(now-BRT).toISOString().slice(0,10);
  let booked=null;
  try{booked=await db.prepare("SELECT 1 ok FROM checkin_reservation_snapshots WHERE unit='bike' AND session_id=? AND evo_member_id=? AND activity_date=? AND removed=0 LIMIT 1").bind(sid,evo,day).first()}
  catch(e){if(!String(e.message||e).includes("no such table"))throw e}
  if(!booked)return {error:"SEM_RESERVA_NESTA_AULA",status:409};
  await ensureClassChoice(db);
  await db.prepare("INSERT INTO pop_free_class_individual(unit,session_id,evo_member_id,member_id,chosen_at) VALUES('bike',?,?,?,?) ON CONFLICT(unit,session_id,evo_member_id) DO UPDATE SET chosen_at=excluded.chosen_at").bind(sid,evo,Number(memberId)||null,iso(now)).run();
  for(const t of ["pop_live_session_devices","pop_live_selected_members"]){
    const col=t==="pop_live_selected_members"?"evo_member_id":"member_id";
    try{await db.prepare(`DELETE FROM ${t} WHERE ${col}=? AND session_id IN (SELECT id FROM pop_live_sessions WHERE unit='bike' AND source='d1' AND source_class_id=? AND status IN ('planned','running'))`).bind(evo,sid).run()}
    catch(e){if(!String(e.message||e).includes("no such table"))throw e}
  }
  return {individual:true,session_id:sid};
}
export async function chooseGroup(db,{evoId,sessionId}){
  await ensureClassChoice(db);
  await db.prepare("DELETE FROM pop_free_class_individual WHERE unit='bike' AND session_id=? AND evo_member_id=?").bind(String(sessionId||""),String(evoId||"")).run();
  return {individual:false};
}
export async function individualIds(db,unit,sessionId){
  if(unit!=="bike"||!sessionId)return new Set();
  try{const r=await db.prepare("SELECT evo_member_id FROM pop_free_class_individual WHERE unit='bike' AND session_id=?").bind(String(sessionId)).all();return new Set((r.results||[]).map(x=>String(x.evo_member_id)))}
  catch(e){if(String(e.message||e).includes("no such table"))return new Set();throw e}
}
