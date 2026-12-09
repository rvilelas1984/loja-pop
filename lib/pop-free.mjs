// Bike Pop Free: the student rides alone for up to 45 minutes. The phone reads the bike's cadence sensor
// over Web Bluetooth; the server only reserves the bike, limits the time and saves the result in Pop Fit.
export const FREE_RIDE_MS=45*60*1000;
const GRACE_MS=2*60*1000; // late finish (bad signal, phone locked) still saves the ride

export async function ensureFreeRides(db){
  await db.prepare("CREATE TABLE IF NOT EXISTS pop_free_rides(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,device_id INTEGER NOT NULL,bike_number TEXT,started_at TEXT NOT NULL,ends_at TEXT NOT NULL,finished_at TEXT,status TEXT NOT NULL DEFAULT 'active',weight REAL,metrics TEXT NOT NULL DEFAULT '{}',activity_id INTEGER)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS pop_free_rides_active ON pop_free_rides(status,ends_at)").run();
}

// "XOSS_VOR_C2119 • 81:F7" → "XOSS_VOR_C2119": the advertised name the browser can filter by.
export function sensorName(bleName){return String(bleName||"").split(" • ")[0].trim().slice(0,60)}
const bikeNo=d=>String(d.bike_number??d.reference_number??"");
const iso=ms=>new Date(ms).toISOString();

async function closeExpired(db,now){
  await db.prepare("UPDATE pop_free_rides SET status='expired',finished_at=ends_at WHERE status='active' AND ends_at<?").bind(iso(now-GRACE_MS)).run();
}

// Reservada ao conectar; o tempo de 45 min só começa no "Iniciar treino" (freeGo). Pedais antigos não têm a marca.
const goFlag=r=>{try{return !!JSON.parse(r.metrics||"{}").go}catch{return false}};
function rideOut(r,d){
  return {id:r.id,bike_number:String(r.bike_number||""),started_at:r.started_at,ends_at:r.ends_at,
    sensor_name:sensorName(d?.ble_name),weight:r.weight==null?null:Number(r.weight),go:goFlag(r)};
}

// Treinos do Popy feitos por este aluno (contagem por treino) e as últimas escolhas de nível e estilo.
const LEVELS=new Set(["iniciante","avancado","experiente","profissional"]),STYLES=new Set(["retas","subidas","mesclado"]);
export async function popyStats(db,memberId){
  const out={done:{},level:"",style:""};
  try{
    const rows=await db.prepare("SELECT extra_metrics FROM pop_fit_manual_activities WHERE member_id=? AND extra_metrics LIKE '%\"workout\"%' ORDER BY id DESC LIMIT 500").bind(memberId).all();
    for(const r of rows.results||[]){let w;try{w=JSON.parse(r.extra_metrics||"{}").workout}catch{continue}
      if(!w||typeof w.id!=="string")continue;out.done[w.id]=(out.done[w.id]||0)+1;
      if(!out.level&&LEVELS.has(w.level))out.level=w.level;if(!out.style&&STYLES.has(w.style))out.style=w.style}
  }catch(e){if(!String(e.message||e).includes("no such table"))throw e}
  return out;
}
export function cleanWorkout(w){
  if(!w||typeof w!=="object")return null;
  const id=String(w.id||"");if(!/^[a-z]{2,20}$/.test(id))return null;
  const name=String(w.name||"").replace(/[<>]/g,"").trim().slice(0,40);if(!name)return null;
  return {id,name,level:LEVELS.has(w.level)?w.level:"",style:STYLES.has(w.style)?w.style:""};
}

// Busy: an active free ride by someone else, or the bike is assigned in a class that is running now.
// evoId: o aluno da aula pode usar a própria bike dele, mesmo com a aula em andamento no Pop Live.
export async function freeBikes(db,memberId,now=Date.now(),evoId=null){
  const own=String(evoId||"");
  await ensureFreeRides(db);await closeExpired(db,now);
  const rows=await db.prepare(`SELECT d.id,d.reference_number,d.bike_number,d.ble_name,
    EXISTS(SELECT 1 FROM pop_free_rides f WHERE f.device_id=d.id AND f.status='active' AND f.ends_at>? AND f.member_id<>?) free_busy,
    EXISTS(SELECT 1 FROM pop_live_session_devices a JOIN pop_live_sessions s ON s.id=a.session_id WHERE a.device_id=d.id AND s.status='running' AND NOT (?<>'' AND a.member_id=?)) class_busy
    FROM pop_live_devices d WHERE d.active=1 AND d.unit_bike=1 AND d.device_type='cadence'`).bind(iso(now),memberId,own,own).all();
  const bikes=(rows.results||[]).map(d=>({number:bikeNo(d),available:!(Number(d.free_busy)||Number(d.class_busy)),has_sensor:!!sensorName(d.ble_name),sensor_name:sensorName(d.ble_name)}))
    .filter(b=>b.number).sort((a,b)=>Number(a.number)-Number(b.number)||a.number.localeCompare(b.number));
  const mine=await db.prepare("SELECT f.*,d.ble_name FROM pop_free_rides f JOIN pop_live_devices d ON d.id=f.device_id WHERE f.member_id=? AND f.status='active' AND f.ends_at>? ORDER BY f.id DESC LIMIT 1").bind(memberId,iso(now)).first();
  return {bikes,active:mine?rideOut(mine,mine):null,popy:await popyStats(db,memberId)};
}

// "Iniciar treino": os 45 minutos começam agora. Só vale uma vez por pedal.
// consume: usa a liberação da recepção antes de começar os 45 minutos (Bike Pop Free é pago).
export async function freeGo(db,memberId,{ride},now=Date.now(),consume=null){
  await ensureFreeRides(db);
  const id=Number(ride);if(!Number.isSafeInteger(id)||id<1)return {error:"PEDAL_INVALIDO",status:400};
  const r=await db.prepare("SELECT f.*,d.ble_name FROM pop_free_rides f JOIN pop_live_devices d ON d.id=f.device_id WHERE f.id=? AND f.member_id=?").bind(id,memberId).first();
  if(!r||r.status!=="active"||Date.parse(r.ends_at)<=now)return {error:"PEDAL_INVALIDO",status:404};
  if(goFlag(r))return {ride:rideOut(r,r),already:true};
  if(consume){const c=await consume(id);if(c&&c.error)return c}
  await db.prepare("UPDATE pop_free_rides SET started_at=?,ends_at=?,metrics=? WHERE id=? AND status='active'").bind(iso(now),iso(now+FREE_RIDE_MS),JSON.stringify({go:1}),id).run();
  return {ride:rideOut({...r,started_at:iso(now),ends_at:iso(now+FREE_RIDE_MS),metrics:'{"go":1}'},r)};
}

// gate: confere a liberação antes de reservar uma bike nova (retomar o mesmo pedal não precisa).
export async function freeStart(db,memberId,{bike,weight},now=Date.now(),gate=null,evoId=null){
  const own=String(evoId||"");
  await ensureFreeRides(db);await closeExpired(db,now);
  const n=String(bike||"").trim();
  if(!/^\d{1,4}$/.test(n))return {error:"BIKE_INVALIDA",status:400};
  const w=Number(weight);const kg=w>=20&&w<=300?Math.round(w*10)/10:null;
  const d=await db.prepare("SELECT id,reference_number,bike_number,ble_name FROM pop_live_devices WHERE active=1 AND unit_bike=1 AND device_type='cadence' AND COALESCE(CAST(bike_number AS TEXT),reference_number)=? ORDER BY id LIMIT 1").bind(n).first();
  if(!d)return {error:"BIKE_INVALIDA",status:404};
  if(!sensorName(d.ble_name))return {error:"BIKE_SEM_SENSOR",status:409};
  const mine=await db.prepare("SELECT * FROM pop_free_rides WHERE member_id=? AND status='active' AND ends_at>? ORDER BY id DESC LIMIT 1").bind(memberId,iso(now)).first();
  if(mine&&Number(mine.device_id)===Number(d.id))return {ride:rideOut(mine,d),resumed:true};
  const busy=await db.prepare(`SELECT
    EXISTS(SELECT 1 FROM pop_free_rides f WHERE f.device_id=? AND f.status='active' AND f.ends_at>? AND f.member_id<>?) free_busy,
    EXISTS(SELECT 1 FROM pop_live_session_devices a JOIN pop_live_sessions s ON s.id=a.session_id WHERE a.device_id=? AND s.status='running' AND NOT (?<>'' AND a.member_id=?)) class_busy`).bind(d.id,iso(now),memberId,d.id,own,own).first();
  if(Number(busy?.free_busy)||Number(busy?.class_busy))return {error:"BIKE_EM_USO",status:409};
  if(gate){const g=await gate();if(g&&g.error)return g}
  // One ride at a time: switching bikes before pedaling cancels the previous reservation.
  if(mine)await db.prepare("UPDATE pop_free_rides SET status='cancelled',finished_at=? WHERE id=?").bind(iso(now),mine.id).run();
  const r=await db.prepare("INSERT INTO pop_free_rides(member_id,device_id,bike_number,started_at,ends_at,weight) VALUES(?,?,?,?,?,?) RETURNING *")
    .bind(memberId,d.id,bikeNo(d),iso(now),iso(now+FREE_RIDE_MS),kg).first();
  return {ride:rideOut(r,d)};
}

const LIMITS={distance:60,speedAvg:120,speedMax:120,rpmAvg:250,rpmMax:250,calories:3000};
function clean(m,maxSec){
  const out={};const src=m&&typeof m==="object"&&!Array.isArray(m)?m:{};
  const sec=Math.round(Math.min(Math.max(Number(src.seconds)||0,0),maxSec));
  out.seconds=sec;
  for(const [k,max] of Object.entries(LIMITS)){const v=Number(src[k]);out[k]=Number.isFinite(v)&&v>=0?Math.min(v,max):0}
  out.distance=Math.round(out.distance*100)/100;out.calories=Math.round(out.calories);
  for(const k of ["speedAvg","speedMax"])out[k]=Math.round(out[k]*10)/10;
  for(const k of ["rpmAvg","rpmMax"])out[k]=Math.round(out[k]);
  return out;
}
// Percurso virtual enviado pelo celular: só faixas conhecidas, até 400 trechos, sem passar do tempo do treino.
const ROUTE_KINDS=new Set(["recuperacao","subida_ingreme","subida_moderada","plano","reta_rapida","sprint"]);
export function cleanRoute(route,maxSec){
  if(!Array.isArray(route))return [];
  const out=[];let total=0;
  for(const x of route.slice(0,400)){
    if(!x||!ROUTE_KINDS.has(x.kind))continue;
    const s=Math.min(Math.max(0,Math.round(Number(x.seconds)||0)),Math.max(0,maxSec-total));if(!s)continue;
    const km=Math.min(Math.max(0,Number(x.km)||0),s*120/3600);
    out.push({kind:x.kind,seconds:s,km:Math.round(km*1000)/1000});total+=s;
  }
  return out;
}
function brt(isoStr){const t=new Date(Date.parse(isoStr)-3*3600e3).toISOString();return {date:t.slice(0,10),time:t.slice(11,16)}}

export async function freeFinish(db,memberId,{ride,metrics,reason,workout},now=Date.now()){
  await ensureFreeRides(db);
  const id=Number(ride);if(!Number.isSafeInteger(id)||id<1)return {error:"PEDAL_INVALIDO",status:400};
  const r=await db.prepare("SELECT * FROM pop_free_rides WHERE id=? AND member_id=?").bind(id,memberId).first();
  if(!r)return {error:"PEDAL_INVALIDO",status:404};
  const wk=cleanWorkout(workout);
  if(r.activity_id||r.status==="finished")return {ok:true,already:true,activity_id:r.activity_id||null,metrics:JSON.parse(r.metrics||"{}")};
  const started=Date.parse(r.started_at),elapsed=Math.min(now,Date.parse(r.ends_at)+GRACE_MS)-started;
  const m=clean(metrics,Math.min(FREE_RIDE_MS,Math.max(0,elapsed))/1000);
  const end=reason==="time"?"time":"user";
  let activityId=null;
  // Under a minute of pedaling is a test or a mistake: free the bike and keep Pop Fit clean.
  if(m.seconds>=60&&(m.distance>0||m.rpmAvg>0)){
    await db.prepare("CREATE TABLE IF NOT EXISTS pop_fit_manual_activities(id INTEGER PRIMARY KEY AUTOINCREMENT,member_id INTEGER NOT NULL,activity_name TEXT NOT NULL,activity_date TEXT NOT NULL,start_time TEXT,calories INTEGER,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,extra_metrics TEXT NOT NULL DEFAULT '{}')").run();
    const {date,time}=brt(r.started_at);
    const extra={unit:"bike",source:"bike-pop-free",bike:String(r.bike_number||""),distance:m.distance,speedAvg:m.speedAvg,speedMax:m.speedMax,duration:Math.round(m.seconds/6)/10,rpmAvg:m.rpmAvg,rpmMax:m.rpmMax,route:cleanRoute(metrics?.route,m.seconds)};
    if(wk)extra.workout=wk;
    const a=await db.prepare("INSERT INTO pop_fit_manual_activities(member_id,activity_name,activity_date,start_time,calories,extra_metrics) VALUES(?,?,?,?,?,?) RETURNING id")
      .bind(memberId,"Bike Pop Free",date,time,m.calories||null,JSON.stringify(extra)).first();
    activityId=a?.id??null;
  }
  await db.prepare("UPDATE pop_free_rides SET status='finished',finished_at=?,metrics=?,activity_id=? WHERE id=?")
    .bind(iso(Math.min(now,Date.parse(r.ends_at)+GRACE_MS)),JSON.stringify({...m,end,...(wk?{workout:wk.name}:{})}),activityId,id).run();
  return {ok:true,activity_id:activityId,saved:!!activityId,metrics:m};
}

// ---- Enviar o treino pelo WhatsApp: imagem do resumo (se o ChatPro aceitar) + texto com o link do Pop Fit ----
export const POP_FIT_LINK="https://app.clubpopfit.com.br/pop-fit.html";
const MAX_SHARES=3,MAX_IMAGE=1.5*1024*1024;
const mmss=s=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(Math.round(s%60)).padStart(2,"0");
const br=(n,d)=>Number(n||0).toFixed(d).replace(".",",");
export function shareText(name,m){
  const lines=["🚴 *Bike Pop Free* — treino concluído"+(name?", "+name:"")+"!",...(m.workout?["🤖 Treino com o Popy: *"+String(m.workout).slice(0,40)+"*"]:[]),"",
    "⏱ Tempo: "+mmss(m.seconds||0),"📍 Distância: "+br(m.distance,2)+" km","🔥 Calorias: "+Math.round(m.calories||0)+" kcal",
    "🔄 RPM médio: "+Math.round(m.rpmAvg||0)+(m.rpmMax?" (máx. "+Math.round(m.rpmMax)+")":""),"⚡ Velocidade média: "+br(m.speedAvg,1)+" km/h","",
    "Veja os detalhes do seu desempenho no Pop Fit: "+POP_FIT_LINK];
  return lines.join("\n");
}
// data:image/(jpeg|png);base64,... → bytes, only real JPEG/PNG files up to 1.5 MB.
export function decodeImage(dataUrl){
  const m=/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl||""));
  if(!m||m[2].length>MAX_IMAGE*4/3+8)return null;
  let bin;try{bin=atob(m[2])}catch{return null}
  const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0));
  const jpeg=bytes[0]===0xff&&bytes[1]===0xd8,png=bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47;
  if(m[1]==="jpeg"?!jpeg:!png)return null;
  return {bytes,type:"image/"+m[1],ext:m[1]==="jpeg"?"jpg":"png"};
}
export const maskPhone=p=>"("+p.slice(0,2)+") •••••-"+p.slice(-4);

// deps: phone() → 11 digits or "", putImage(key,bytes,type), imageUrl(key), sendImage(phone,url,name), sendText(phone,text,name), token()
export async function freeShare(db,memberId,{ride,image},deps){
  await ensureFreeRides(db);
  try{await db.prepare("ALTER TABLE pop_free_rides ADD COLUMN share_count INTEGER NOT NULL DEFAULT 0").run()}catch(e){if(!String(e.message||e).includes("duplicate column"))throw e}
  const id=Number(ride);if(!Number.isSafeInteger(id)||id<1)return {error:"PEDAL_INVALIDO",status:400};
  const r=await db.prepare("SELECT * FROM pop_free_rides WHERE id=? AND member_id=?").bind(id,memberId).first();
  if(!r)return {error:"PEDAL_INVALIDO",status:404};
  if(r.status!=="finished")return {error:"PEDAL_NAO_ENCERRADO",status:409};
  if(Number(r.share_count||0)>=MAX_SHARES)return {error:"LIMITE_DE_ENVIOS",status:429};
  const phone=String(await deps.phone()||"");
  if(!/^\d{11}$/.test(phone))return {error:"SEM_CELULAR",status:409};
  let m={};try{m=JSON.parse(r.metrics||"{}")}catch{}
  await db.prepare("UPDATE pop_free_rides SET share_count=share_count+1 WHERE id=?").bind(id).run();
  let imageSent=false;
  const img=image?decodeImage(image):null;
  if(img){
    try{
      const key="pop-free/"+deps.token()+"."+img.ext;
      await deps.putImage(key,img.bytes,img.type);
      await deps.sendImage(phone,deps.imageUrl(key),deps.name||"");imageSent=true;
    }catch(e){imageSent=false}
  }
  await deps.sendText(phone,shareText(deps.name||"",m),deps.name||"");
  return {ok:true,image_sent:imageSent,phone:maskPhone(phone)};
}
