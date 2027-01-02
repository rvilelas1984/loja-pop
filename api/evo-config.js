function attendanceInstructorName(d){for(const v of [d?.instructor,d?.instructorName,d?.teacher,d?.teacherName,d?.employeeName,d?.employee?.name,d?.instructor?.name,d?.instructors?.[0]?.name]){if(typeof v==="string"&&v.trim())return v.trim().slice(0,160)}return null}
import linksUteisHandler from "../lib/links-uteis-handler.js";
import crypto from "crypto";
import { session as adminSession } from "./admin-auth.js";
function attendanceClassFinished(date,time,now=new Date()) {const x=String(time||"").trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);if(!x||!/^\d{4}-\d{2}-\d{2}$/.test(String(date)))return false;let h=Number(x[1]),minute=Number(x[2]);if(x[3]){if(h<1||h>12)return false;h=h%12+(x[3].toUpperCase()==="PM"?12:0)}if(h>23||minute>59)return false;const local=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now),v=t=>local.find(p=>p.type===t)?.value||"";const today=v("year")+"-"+v("month")+"-"+v("day");if(date<today)return true;if(date>today)return false;return h*60+minute+60<=Number(v("hour"))*60+Number(v("minute"));}
import { attendanceWeekStarts } from "../lib/evo-attendance-weeks.js";
import { parseActiveReport } from "../lib/evo-active-report.js";
import { verifyServiceRequest, getEvoTransport } from "../lib/evo-transport.js";
import { fetchEvoMemberDetail, missingEvoFields } from "../lib/evo-member-detail.js";
const WORKER="https://club-pop-api.renato-vilelas-personal.workers.dev";
function proxyAuth(req,unit,route){const sess=adminSession(req);if(!sess||!(unit==="all"&&route==="teacher-view"?sess.units?.some(u=>u==="bike"||u==="gym"):sess.units?.includes(unit))||!["admin","reception","teacher"].includes(sess.role))return null;const secret=process.env.AUTO_SYNC_SECRET;if(!secret)return null;const claims=Buffer.from(JSON.stringify({role:sess.teacher&&route==="teacher-view"?"teacher":sess.role,units:sess.units,permissions:sess.permissions||[],id:sess.id||null,name:sess.name||"",teacherId:sess.teacherId||null,t:Date.now(),unit,route,method:req.method})).toString("base64url");return claims+"."+crypto.createHmac("sha256",secret).update(claims).digest("hex")}
export default async function handler(req,res){
 if(req.query.route==="admin-star-adjust"){
 const unit=String(req.query.unit||"");const user=adminSession(req);
 if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
 if(!["bike","gym"].includes(unit)||!user||user.role!=="admin"||!user.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
 const signed=proxyAuth(req,unit,"admin-star-adjust");if(!signed)return res.status(503).json({ok:false,error:"ASSINATURA_INDISPONIVEL"});
 const query=new URLSearchParams({unit,q:String(req.query.q||"").slice(0,100)});
 try{const r=await fetch(WORKER+"/admin/star-adjust?"+query,{method:req.method,headers:{"x-clubpop-proxy-auth":signed,"Content-Type":"application/json"},...(req.method==="POST"?{body:JSON.stringify(req.body||{})}:{}),cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="links-uteis") return linksUteisHandler(req,res);
 if(req.query.route==="instagram"){
 if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
 const unit=req.query.unit==="gym"?"gym":"bike",user=adminSession(req),perms=user?.permissions||[];if(!user||!user.units?.includes(unit)||user.role!=="admin"&&!(user.role==="reception"&&(perms.includes("*")||perms.includes("/admin-instagram.html"))))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
 const qs=new URLSearchParams(unit==="gym"?{unit}:{});for(const k of ["view","contact","filter","before","since"])if(req.query[k])qs.set(k,String(req.query[k]).slice(0,40));
 const signed=proxyAuth(req,unit,"instagram");if(!signed)return res.status(503).json({ok:false,error:"ASSINATURA_INDISPONIVEL"});
 try{const r=await fetch(WORKER+"/admin/instagram?"+qs,{method:req.method,headers:{"x-clubpop-proxy-auth":signed,"Content-Type":"application/json"},...(req.method==="POST"?{body:JSON.stringify(req.body||{})}:{}),cache:"no-store",signal:AbortSignal.timeout(50000)});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="checkin-stars"){
 const unit=String(req.query.unit||"");const user=adminSession(req);
 if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
 if(!["bike","gym"].includes(unit)||!user||!["admin","reception"].includes(user.role)||!user.units?.includes(unit)||user.role==="reception"&&!((user.permissions||[]).includes("*")||(user.permissions||[]).includes("/tela-checkin.html")))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
 const signed=proxyAuth(req,unit,"checkin-stars");if(!signed)return res.status(503).json({ok:false,error:"ASSINATURA_INDISPONIVEL"});
 try{const r=await fetch(WORKER+"/admin/checkin-stars?unit="+unit,{method:"POST",headers:{"x-clubpop-proxy-auth":signed,"content-type":"application/json"},body:JSON.stringify({ids:req.body?.ids||[]}),cache:"no-store",signal:AbortSignal.timeout(10000)});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="hall-conquests-display"){
 const unit=String(req.query.unit||"");const user=adminSession(req);
 if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
 if(!["bike","gym"].includes(unit)||!user||user.role!=="admin"||!user.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
 const signed=proxyAuth(req,unit,"hall-conquests");if(!signed)return res.status(503).json({ok:false,error:"ASSINATURA_INDISPONIVEL"});
 try{const r=await fetch(WORKER+"/admin/hall-conquests/display?unit="+unit,{method:"POST",headers:{"x-clubpop-proxy-auth":signed,"Content-Type":"application/json"},body:JSON.stringify(req.body||{}),cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="hall-conquests-settings"){
 const unit=String(req.query.unit||"");if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
 const user=adminSession(req);if(!["bike","gym"].includes(unit)||!user||!user.units?.includes(unit)||!["admin","reception"].includes(user.role)||req.method==="POST"&&user.role!=="admin")return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
 const signed=proxyAuth(req,unit,"hall-conquests");if(!signed)return res.status(503).json({ok:false,error:"ASSINATURA_INDISPONIVEL"});
 try{const r=await fetch(WORKER+"/admin/hall-conquests/settings?unit="+unit,{method:req.method,headers:{"x-clubpop-proxy-auth":signed,"Content-Type":"application/json"},...(req.method==="POST"?{body:JSON.stringify(req.body||{})}:{}),cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="hall-conquests"){
 const unit=String(req.query.unit||"");if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
 const user=adminSession(req);if(!["bike","gym"].includes(unit)||!user||!["admin","reception"].includes(user.role)||!user.units?.includes(unit)||user.role==="reception"&&!((user.permissions||[]).includes("*")||(user.permissions||[]).includes("/admin-alunos-evo.html")))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
 const signed=proxyAuth(req,unit,"hall-conquests");if(!signed)return res.status(503).json({ok:false,error:"ASSINATURA_INDISPONIVEL"});
 try{const r=await fetch(WORKER+"/admin/hall-conquests?unit="+unit+"&date="+encodeURIComponent(String(req.query.date||"")),{headers:{"x-clubpop-proxy-auth":signed},cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="bike-stars"||req.query.route==="gym-stars"){
 const rankingUnit=req.query.route==="gym-stars"?"gym":"bike";
 const user=adminSession(req);
 if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
 if(!user||user.role!=="admin"||!user.units?.includes(rankingUnit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
 const q=new URLSearchParams();for(const k of ["page","q","min","max","order"])if(req.query[k]!=null)q.set(k,String(req.query[k]));
 try{const r=await fetch(WORKER+"/admin/"+rankingUnit+"-stars?"+q,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }

 if(req.query.route==="partner-campaign-event"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"bike");if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{const r=await fetch(WORKER+"/partner-campaign-event?unit="+unit,{method:"POST",headers:{"Content-Type":"application/json",Authorization:String(req.headers.authorization||"")},body:JSON.stringify(req.body||{}),cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="partner-portal"){
  const sess=adminSession(req),act=String(req.query.action||"overview");
  if(!sess||sess.role!=="admin")return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!/^[a-z-]{3,30}$/.test(act))return res.status(400).json({ok:false,error:"ACAO_INVALIDA"});
  const post=req.method==="POST";if(!post&&!(req.method==="GET"&&act==="overview"))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{const r=await fetch(WORKER+"/admin/partner-portal/"+act,{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),Accept:"application/json","Content-Type":"application/json"},body:post?JSON.stringify(req.body||{}):undefined,cache:"no-store",signal:AbortSignal.timeout(20000)});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="partner-performance"){
  const sess=adminSession(req),unit=String(req.query.unit||"club").toLowerCase();
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  if(!sess||sess.role!=="admin")return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!["club","bike","gym"].includes(unit)||(unit!=="club"&&!sess.units?.includes(unit)))return res.status(403).json({ok:false,error:"UNIDADE_NAO_PERMITIDA"});
  const qs=new URLSearchParams({unit,partnerId:String(req.query.partnerId||""),month:String(req.query.month||"")});
  try{const r=await fetch(WORKER+"/admin/partner-performance?"+qs,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),Accept:"application/json"},cache:"no-store",signal:AbortSignal.timeout(20000)});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="achievements-mission-history"){
  const sess=adminSession(req),unit=String(req.query.unit||"club").toLowerCase();
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  if(!sess||sess.role!=="admin")return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!["bike","gym","club"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  if(unit!=="club"&&!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"UNIDADE_NAO_PERMITIDA"});
  try{
    const r=await fetch(WORKER+"/admin/mission-redemptions",{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),Accept:"application/json"},cache:"no-store",signal:AbortSignal.timeout(20000)});
    const data=await r.json();if(!r.ok)return res.status(r.status).json(data);
    const allowed=unit==="club"?(sess.units||[]):[unit];
    res.setHeader("Cache-Control","no-store");
    return res.status(200).json({ok:true,redemptions:(data.redemptions||[]).filter(x=>allowed.includes(x.unit))});
  }catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
if(req.query.route==="partner-voucher-history"){
  const sess=adminSession(req),unit=String(req.query.unit||"club").toLowerCase();
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  if(!sess||sess.role!=="admin")return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!["bike","gym","club"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  if(unit!=="club"&&!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"UNIDADE_NAO_PERMITIDA"});
  try{
   const r=await fetch(WORKER+"/admin/partner-voucher-history?unit="+encodeURIComponent(unit),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),Accept:"application/json"},cache:"no-store",signal:AbortSignal.timeout(20000)});
   const raw=await r.text();res.setHeader("Cache-Control","no-store");
   let data;try{data=JSON.parse(raw)}catch{return res.status(502).json({ok:false,error:"RESPOSTA_INVALIDA_WORKER"})}
   return res.status(r.status).json(data);
  }catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
if(String(req.query.route||"")==="tasks"){const unit=String(req.query.unit||"bike");if(!["bike","gym","club"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});const signed=proxyAuth(req,unit,"tasks");if(!signed)return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});try{const r=await fetch(WORKER+"/admin/tasks?unit="+encodeURIComponent(unit)+(req.query.alert?"&alert=1":"")+(req.query.studentId?"&studentId="+encodeURIComponent(String(req.query.studentId)):""),{method:req.method,headers:{"x-clubpop-proxy-auth":signed,"content-type":"application/json"},...(req.method==="POST"?{body:JSON.stringify(typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{})}:{}),cache:"no-store"});const txt=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(txt)}catch{return res.status(502).json({ok:false,error:"FALHA_D1"})}}
 if(req.query.route==='shop-sales-import') {
  res.setHeader('Cache-Control','no-store');
  if(!['GET','POST'].includes(req.method))return res.status(405).json({ok:false,error:'METODO_INVALIDO'});
  const unit=String(req.query.unit||''),sess=adminSession(req);
  if(!['bike','gym'].includes(unit)||sess?.role!=='admin'||!sess.units?.includes(unit))return res.status(403).json({ok:false,error:'NAO_AUTORIZADO'});
  const signed=proxyAuth(req,unit,'shop-sales-import');
  if(!signed)return res.status(503).json({ok:false,error:'CHAVE_AUTENTICACAO_INTERNA_AUSENTE'});
  try {
   const body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
   const r=await fetch(WORKER+'/admin/shop-sales-import?unit='+unit,{method:req.method,headers:{'Content-Type':'application/json','x-clubpop-proxy-auth':signed},...(req.method==='POST'?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(25000)});
   res.setHeader('Content-Type','application/json; charset=utf-8');return res.status(r.status).send(await r.text());
  }catch{return res.status(502).json({ok:false,error:'FALHA_CONEXAO_WORKER'})}
 }
 if(req.query.route==="csv-import"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.body?.unit||"");if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{const r=await fetch(WORKER+"/admin/evo-csv-import",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(req.body||{}),cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }

 if(req.query.route==="aggregator-branch-default"){if(!["GET","PUT"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});const unit=String(req.query.unit||"");const sess=adminSession(req);if(!["bike","gym"].includes(unit)||!sess||sess.role!=="admin"||!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});const key=process.env.AUTO_SYNC_SECRET;if(!key)return res.status(503).json({ok:false,error:"CHAVE_AUTENTICACAO_INTERNA_AUSENTE"});const claims=Buffer.from(JSON.stringify({role:sess.role,units:sess.units,t:Date.now(),unit})).toString("base64url"),signature=crypto.createHmac("sha256",key).update(claims).digest("hex");try{const r=await fetch(WORKER+"/admin/aggregator-branch-default?unit="+encodeURIComponent(unit),{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-proxy-auth":claims+"."+signature},body:req.method==="PUT"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}}
 if(req.query.route==="aggregator-sales-batch"){if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});const sess=adminSession(req);const unitRequested=String(req.query.unit||req.body?.unit||"bike");if(!sess||sess.role!=="admin"||!sess.units?.includes(unitRequested))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});const key=process.env.AUTO_SYNC_SECRET;if(!key)return res.status(503).json({ok:false,error:"CHAVE_AUTENTICACAO_INTERNA_AUSENTE"});const stamp=Date.now();const claims=Buffer.from(JSON.stringify({role:sess.role,units:sess.units,t:stamp,unit:unitRequested})).toString("base64url");const signature=crypto.createHmac("sha256",key).update(claims).digest("hex");const unit=String(req.query.unit||req.body?.unit||"bike"),month=String(req.query.month||req.body?.month||"2026-09");try{const r=await fetch(WORKER+"/admin/aggregator-sales-batch?unit="+encodeURIComponent(unit)+"&month="+encodeURIComponent(month),{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-proxy-auth":claims+"."+signature},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}}

 if(req.query.route==="aggregator-sales-match"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.body?.unit||req.query.unit||"bike").toLowerCase();if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{const r=await fetch(WORKER+"/admin/aggregator-sales-match",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify({...req.body,unit}),cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }

 if(req.query.route==="teacher-view"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false});
  const unit=String(req.query.unit||"bike");const signed=proxyAuth(req,unit,"teacher-view");if(!signed)return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  const q=new URLSearchParams();for(const k of ["unit","month","teacher","action","session_id"])if(typeof req.query[k]==="string")q.set(k,req.query[k]);
  try{const r=await fetch(WORKER+"/staff/teacher-view?"+q,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-proxy-auth":signed},body:req.method==="POST"?JSON.stringify(typeof req.body==="string"?JSON.parse(req.body):req.body||{}):undefined,cache:"no-store"});res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_AO_CARREGAR_PROFESSOR"})}
 }

 if(req.query.route==="benefit-vouchers"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"bike"),admin=req.query.admin==="1";
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{
   const response=await fetch(WORKER+(admin?"/admin/benefit-vouchers":"/benefit-vouchers")+"?unit="+unit,{method:req.method,headers:{"Content-Type":"application/json",...(admin?{"x-clubpop-admin-cookie":String(req.headers.cookie||"")}:{Authorization:String(req.headers.authorization||"")})},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});
   res.status(response.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await response.text());
  }catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }

 if(req.query.route==="mercadopago-config"){
  res.setHeader("Cache-Control","no-store");
  if(!["GET","PUT","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||""),environment=String(req.query.environment||"test"),action=String(req.query.action||"status");
  if(!["bike","gym","club"].includes(unit)||!["test","production"].includes(environment)||!["status","save","test","pix-readiness"].includes(action))return res.status(400).json({ok:false,error:"PARAMETROS_INVALIDOS"});
  try{const qs=new URLSearchParams({unit,environment,action});const r=await fetch(WORKER+"/admin/mercadopago-config?"+qs,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="GET"?undefined:JSON.stringify(req.body||{}),cache:"no-store"});res.status(r.status);res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text())}
  catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }


 if(req.query.route==="modalities-catalog"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{const r=await fetch(WORKER+"/admin/evo-modalities-catalog?unit="+unit,{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const body=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(body)}
  catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="journey-item-classification"){
  if(!["GET","PUT","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{
   const r=await fetch(WORKER+"/admin/journey-item-classification?unit="+unit,{method:req.method,headers:{"content-type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method!=="GET"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});
   res.setHeader("Cache-Control","no-store");return res.status(r.status).json(await r.json());
  }catch{return res.status(502).json({ok:false,error:"FALHA_CLASSIFICACAO"})}
 }
 if(req.query.route==="roleta-whatsapp"||req.query.route==="roleta-flows"){
  if(!["GET","POST"].includes(req.method)||req.query.route==="roleta-flows"&&req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{const r=await fetch(WORKER+"/admin/"+req.query.route,{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"content-type":"application/json"},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_WHATSAPP_ROLETA"})}
 }
 if(req.query.route==="roleta-prizes"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{const r=await fetch(WORKER+"/admin/roleta-prizes",{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"content-type":"application/json"},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_PREMIOS_ROLETA"})}
 }
 if(req.query.route==="product-catalog"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{const r=await fetch(WORKER+"/admin/evo-product-catalog?unit="+encodeURIComponent(unit),{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text());}catch{return res.status(502).json({ok:false,error:"FALHA_CATALOGO_PRODUTOS"})}
 }
 if(req.query.route==="service-catalog"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{
   const r=await fetch(WORKER+"/admin/evo-service-catalog?unit="+unit,{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});
   const body=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(body);
  }catch{return res.status(502).json({ok:false,error:"FALHA_CATALOGO_SERVICOS"})}
 }
 if(req.query.route==="voucher-automation"){
  if(!["GET","PUT"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{
   const voucherType=String(req.query.type||"contract").toLowerCase();if(!["contract","service"].includes(voucherType))return res.status(400).json({ok:false,error:"TIPO_INVALIDO"});
   const response=await fetch(WORKER+"/admin/voucher-automation?unit="+unit+"&type="+voucherType,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="PUT"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});
   const body=await response.text();res.status(response.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(body);
  }catch{return res.status(502).json({ok:false,error:"FALHA_AUTOMACAO_VOUCHERS"})}
 }
 if(req.query.route==="voucher-status"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{
   const r=await fetch(WORKER+"/admin/club-voucher-status?unit="+unit,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});
   const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t);
  }catch{return res.status(502).json({ok:false,error:"FALHA_STATUS_D1"})}
 }
 if(req.query.route==="voucher-models"){
  res.setHeader("Cache-Control","no-store");
  if(!["GET","POST","PUT"].includes(req.method))return res.status(405).json({ok:false});
  const unit=String(req.method==="GET"?req.query.unit:req.body?.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  try{
   const r=await fetch(WORKER+"/admin/club-voucher-models"+(req.method==="GET"?"?unit="+unit:""),{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="GET"?undefined:JSON.stringify(req.body||{}),cache:"no-store"});
   const t=await r.text();res.status(r.status);res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t);
  }catch{return res.status(502).json({ok:false,error:"FALHA_MODELOS_D1"})}
 }
 if(req.query.route==="voucher-run-now"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{const r=await fetch(WORKER+"/admin/voucher-run-now",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(req.body||{}),cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text());}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="roleta-settings"){try{if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});const r=await fetch(WORKER+"/admin/roleta-settings",{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"Content-Type":"application/json"},...(req.method==="POST"?{body:JSON.stringify(req.body||{})}:{})});res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text());}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}}
 if(req.query.route==="roleta-analytics"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{const q=new URLSearchParams();for(const key of ["period","start","end"]){if(req.query[key])q.set(key,String(req.query[key]));}
   const r=await fetch(WORKER+"/admin/roleta-analytics?"+q.toString(),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});
   res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text());
  }catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="roleta-voucher-issue"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{
   const r=await fetch(WORKER+"/admin/roleta-voucher-issue",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(req.body||{}),cache:"no-store"});
   res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text());
  }catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="voucher-create"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{
   const r=await fetch(WORKER+"/admin/club-voucher-manual",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(req.body||{}),cache:"no-store"});
   res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text());
  }catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }

 if(req.query.route==="verify-service"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST")return res.status(405).json({ok:false});
  const body=typeof req.body==="string"?req.body:JSON.stringify(req.body||{});
  const valid=body.length<=8192&&verifyServiceRequest(body,String(req.headers["x-evo-timestamp"]||""),String(req.headers["x-evo-signature"]||""),process.env.ADMIN_KEY);
  return res.status(valid?200:401).json({ok:valid,serviceVerified:valid});
 }
 if(req.query.route==="student-pin-reset"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const sess=adminSession(req),unit=String(req.body?.unit||"");
  if(!sess||!["admin","reception"].includes(sess.role)||!["bike","gym"].includes(unit)||!sess.units?.includes(unit)||sess.role==="reception"&&!(sess.permissions||[]).some(p=>["*","/admin-alunos-evo.html"].includes(p)))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  try{const r=await fetch(WORKER+"/admin/student-pin-reset",{method:"POST",headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"content-type":"application/json"},body:JSON.stringify(req.body||{}),cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="student-pin-whatsapp"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const sess=adminSession(req),unit=String(req.body?.unit||"");
  if(!sess||!["admin","reception"].includes(sess.role)||!["bike","gym"].includes(unit)||!sess.units?.includes(unit)||sess.role==="reception"&&!(sess.permissions||[]).some(p=>["*","/admin-alunos-evo.html"].includes(p)))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  try{const r=await fetch(WORKER+"/admin/student-pin-whatsapp",{method:"POST",headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"content-type":"application/json"},body:JSON.stringify(req.body||{}),cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="manual-activation"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.method==="GET"?req.query.unit:req.body?.unit||"bike");
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"SESSAO_NECESSARIA"});
  try{const r=await fetch(WORKER+"/admin/manual-student-activation"+(req.method==="GET"?"?unit="+encodeURIComponent(unit):""),{method:req.method,headers:{"x-clubpop-admin-cookie":cookie,"content-type":"application/json"},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(await r.text())}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="student-find-one"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||""),unit=String(req.body?.unit||"bike").toLowerCase()==="gym"?"gym":"bike",name=String(req.body?.name||"").trim(),cpf=String(req.body?.cpf||"").replace(/\D/g,"");
  if(!name&&!cpf)return res.status(400).json({ok:false,error:"DADOS_BUSCA_INVALIDOS"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const evo=getEvoTransport(unit);let url="https://evo-integracao.w12app.com.br/api/v1/members/basic?";if(cpf)url+="document="+encodeURIComponent(cpf);else url+="name="+encodeURIComponent(name);
   const rr=await evo.fetch(url);if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_BUSCA_HTTP_"+rr.status,requests:1});
   const raw=await rr.json(),list=Array.isArray(raw)?raw:Array.isArray(raw?.data)?raw.data:Array.isArray(raw?.members)?raw.members:raw?[raw]:[];
   const norm=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim(),target=norm(name);
   const candidates=list.map(x=>({idMember:Number(x.idMember||x.id||0),name:String(x.name||[x.firstName,x.lastName].filter(Boolean).join(" ")).trim(),document:String(x.document||x.cpf||"").replace(/\D/g,"")})).filter(x=>x.idMember>0);
   const exact=cpf?candidates.filter(x=>x.document===cpf):candidates.filter(x=>norm(x.name)===target);
   if(exact.length!==1)return res.status(200).json({ok:true,found:false,ambiguous:exact.length>1,candidates:exact.slice(0,5),requests:1});
   const id=exact[0].idMember,detail=await evo.fetch("https://evo-integracao.w12app.com.br/api/v2/members/"+encodeURIComponent(id));if(!detail.ok)return res.status(502).json({ok:false,error:"EVO_ALUNO_HTTP_"+detail.status,requests:2});
   const rawDetail=await detail.json(),x=Array.isArray(rawDetail)?rawDetail[0]:(rawDetail?.data||rawDetail?.member||rawDetail);if(!x)return res.status(404).json({ok:false,error:"ALUNO_NAO_ENCONTRADO",requests:2});
   const wr=await fetch(WORKER+"/admin/evo-student-sync-one",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,idMember:id,member:x}),cache:"no-store"}),wd=await wr.json().catch(()=>({}));if(!wr.ok||!wd.ok)return res.status(wr.status||502).json({ok:false,error:wd.error||"FALHA_ATUALIZAR_D1",requests:2});
   return res.json({...wd,ok:true,found:true,requests:2});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_BUSCAR_ALUNO"});}
 }
 if(req.query.route==="student-merge-one"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"SESSAO_NECESSARIA"});
  try{const r=await fetch(WORKER+"/admin/evo-student-merge",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify(req.body||{}),cache:"no-store"}),d=await r.json().catch(()=>({}));return res.status(r.status).json(d)}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="student-manual-edit"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"SESSAO_NECESSARIA"});
  try{const r=await fetch(WORKER+"/admin/student-manual-edit",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify(req.body||{}),cache:"no-store"}),d=await r.json().catch(()=>({}));return res.status(r.status).json(d)}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="member-conflict-resolve"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"SESSAO_NECESSARIA"});
  try{const r=await fetch(WORKER+"/admin/member-conflict-resolve",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify(req.body||{}),cache:"no-store"}),d=await r.json().catch(()=>({}));return res.status(r.status).json(d)}catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_WORKER"})}
 }
 if(req.query.route==="student-sync-one"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||""),unit=String(req.body?.unit||"bike").toLowerCase()==="gym"?"gym":"bike",id=String(req.body?.idMember||"").replace(/\D/g,"");
  if(!id)return res.status(400).json({ok:false,error:"ID_EVO_INVALIDO"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   // Número de visitante (aula experimental) não é ID de aluno: avisa sem consultar a EVO.
   try{const pr=await fetch(WORKER+"/admin/evo-prospect-check",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,idMember:id}),cache:"no-store"}),pd=await pr.json().catch(()=>({}));
    if(pr.ok&&pd.ok&&pd.prospect)return res.status(409).json({ok:false,error:"ID_DE_VISITANTE",requests:0,unit,idMember:id,visitor:{name:pd.name||"",date:pd.date||null,time:pd.time||null,activity:pd.activity||null}});
   }catch{}
   // D1 primeiro: se o aluno já está no espelho D1 desta unidade, não gasta requisição EVO (a menos que peçam "Atualizar na EVO").
   if(!req.body?.forceEvo){
    try{const lr=await fetch(WORKER+"/admin/evo-student-sync-one",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,idMember:Number(id),fromD1:true}),cache:"no-store"}),ld=await lr.json().catch(()=>({}));
     if(lr.ok&&ld.ok)return res.json({...ld,ok:true,requests:0,source:"d1",missing:[...(ld.hasCpf?[]:["cpf"]),...(ld.after?.birthDate?[]:["birth_date"]),...(String(ld.name||"").trim().includes(" ")?[]:["last_name"])]});
     if(lr.status===409||(lr.status>=400&&ld.error&&ld.error!=="NAO_ESTA_NO_D1"))return res.status(lr.status).json({ok:false,error:ld.error,requests:0,unit,idMember:id,conflict:ld.conflict||null,source:"d1"});
    }catch{}
   }
   const evo=getEvoTransport(unit),got=await fetchEvoMemberDetail(evo,id);
   if(!got.ok)return res.status(got.status).json({ok:false,error:got.error,requests:got.requests,unit,idMember:id,diagnostic:got.diagnostic||"",stage:got.stage||"consulta_detalhe_evo"});
   const x=got.member,requests=got.requests,missing=missingEvoFields(x);
   const payload={unit,idMember:Number(x.idMember||id),member:x};
   const wr=await fetch(WORKER+"/admin/evo-student-sync-one",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify(payload),cache:"no-store"}),wd=await wr.json().catch(()=>({}));if(!wr.ok||!wd.ok)return res.status(wr.status||502).json({ok:false,error:wd.error||"FALHA_ATUALIZAR_D1",requests,unit,idMember:id,conflict:wd.conflict||null});
   return res.json({...wd,ok:true,requests,source:got.source,missing});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_SINCRONIZAR_ALUNO"});}
 }
 if(req.query.route==="student-segments"){
  if(!["GET","POST","DELETE"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=req.query.unit==="gym"?"gym":"bike",id=Number(req.query.id||0);
  try{const url=WORKER+"/admin/student-segments?unit="+unit+(id>0?"&id="+id:"");
   const r=await fetch(url,{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"Content-Type":"application/json"},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});
   const body=await r.text();res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.status(r.status).send(body);
  }catch{return res.status(502).json({ok:false,error:"SEGMENTOS_INDISPONIVEIS"})}
 }
 if(req.query.route==="student-management"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=req.query.unit==="gym"?"gym":"bike",window=[30,60,90].includes(Number(req.query.window))?Number(req.query.window):90;
  try{const url=WORKER+"/admin/student-management?unit="+unit+"&window="+window;
   const r=await fetch(url,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});
   const body=await r.text();res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.status(r.status).send(body);
  }catch{return res.status(502).json({ok:false,error:"GESTAO_ALUNOS_INDISPONIVEL"})}
 }
 if(req.query.route==="student-center-refresh-evo"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=req.body?.unit==="gym"?"gym":"bike",id=String(req.body?.id||"").trim();
  if(!/^\d{1,12}$/.test(id))return res.status(400).json({ok:false,error:"ID_INVALIDO"});
  const cookie=String(req.headers.cookie||"");
  try{
    const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));
    if(!auth.ok||session.role!=="admin"||!(session.units||[]).includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
    const evo=getEvoTransport(unit),rr=await evo.fetch("https://evo-integracao.w12app.com.br/api/v2/members/"+encodeURIComponent(id));
    if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status});
    const raw=await rr.json(),member=Array.isArray(raw)?raw[0]:(raw?.data||raw?.member||raw);
    if(!member||String(member.idMember||member.id||"")!==id)return res.status(404).json({ok:false,error:"ALUNO_NAO_ENCONTRADO_EVO"});
    const wr=await fetch(WORKER+"/admin/evo-student-sync-one",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,idMember:Number(id),member}),cache:"no-store"});
    const d=await wr.json().catch(()=>({}));if(!wr.ok||!d.ok)return res.status(wr.status).json({ok:false,error:d.error||"FALHA_SINCRONIZACAO"});
    return res.json({ok:true,unit,id,requests:1});
  }catch(e){return res.status(502).json({ok:false,error:String(e.message||"EVO_INDISPONIVEL").slice(0,120)})}
 }
 if(req.query.route==="student-center-contact"){
  const unit=req.method==="GET"?req.query.unit:req.body?.unit,id=String(req.method==="GET"?req.query.id:req.body?.id||"").trim();
  if(!["bike","gym"].includes(unit)||!/^\d{1,12}$/.test(id)||!["GET","POST"].includes(req.method))return res.status(400).json({ok:false,error:"PARAMETROS_INVALIDOS"});
  const query="?unit="+unit+"&id="+encodeURIComponent(id);
  try{const r=await fetch(WORKER+"/admin/student-center-contact"+query,{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"Content-Type":"application/json"},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"CHATPRO_INDISPONIVEL"})}
 }
 if(req.query.route==="student-center-pop-credits"){
  const id=String(req.query.id||"").trim();
  if(!/^\d{1,12}$/.test(id)||!["GET","POST"].includes(req.method))return res.status(400).json({ok:false,error:"PARAMETROS_INVALIDOS"});
  try{const r=await fetch(WORKER+"/admin/student-center-pop-credits?id="+encodeURIComponent(id),{method:req.method,headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"Content-Type":"application/json"},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}catch{return res.status(502).json({ok:false,error:"POP_CREDITO_INDISPONIVEL"})}
 }
 if(req.query.route==="student-center-search"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const q=String(req.query.q||"").trim().slice(0,80),unit=req.query.unit==="gym"?"gym":"bike";
  try{const r=await fetch(WORKER+"/admin/student-center-search?unit="+unit+"&q="+encodeURIComponent(q),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}
  catch{return res.status(502).json({ok:false,error:"BUSCA_ALUNOS_INDISPONIVEL"})}
 }
 if(req.query.route==="student-center"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const id=String(req.query.id||"").trim();
  if(!/^\d{1,12}$/.test(id))return res.status(400).json({ok:false,error:"ID_INVALIDO"});
  try{const r=await fetch(WORKER+"/admin/student-center?id="+encodeURIComponent(id)+"&unit="+encodeURIComponent(["bike","gym","club"].includes(req.query.unit)?req.query.unit:"bike"),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}
  catch{return res.status(502).json({ok:false,error:"CENTRAL_ALUNO_INDISPONIVEL"})}
 }
 if(req.query.route==="students"){if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike";try{const r=await fetch(WORKER+"/admin/evo-students?unit="+unit,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao consultar alunos EVO"})}}
 if(req.query.route==="active-count"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  const unit=String(req.query.unit||"bike").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"});
   const session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const evo=getEvoTransport(unit);
   const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v2/management/activeclients");
   if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status,requests:1});
   const {ids,...report}=parseActiveReport(Buffer.from(await rr.arrayBuffer()));
   return res.json({ok:true,unit,...report,requests:1,source:"activeclients",scope:"clientes com contratos ativos; não representa toda a população de agregadores, suspensos e VIPs",checkedAt:new Date().toISOString()});
  }catch(e){return res.status(502).json({ok:false,error:e.code||"EVO_RELATORIO_INVALIDO",message:"Não foi possível validar o relatório de alunos ativos. Nenhum total foi estimado."})}
 }
 if(req.query.route==="vip-category-diagnostic"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  if(String(req.query.unit||"bike").toLowerCase()!=="bike")return res.status(423).json({ok:false,error:"DIAGNOSTICO_GYM_BLOQUEADO"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const evo=getEvoTransport("bike");
   const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v1/membership/category");
   if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status,requests:1});
   const raw=await rr.json(),rows=Array.isArray(raw)?raw:(Array.isArray(raw?.data)?raw.data:[]);
   const safe=rows.map(x=>({id:x.idMembershipCategory??x.id??null,name:x.name??x.description??x.nameMembershipCategory??null})); 
   const vip=safe.filter(x=>/vip/i.test(String(x.name||""))).map(v=>{const source=rows.find(x=>(x.name??x.description??x.nameMembershipCategory)===v.name)||{};return {...v,categoryCode:source.idCategoryMembership??source.idCategory??source.idMembershipCategory??source.id??source.code??source.categoryId??null,fields:Object.keys(source).sort()}});
   return res.json({ok:true,unit:"bike",requests:1,totalCategories:safe.length,vip,categories:safe});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_CATEGORIA_VIP"});}
 }
 if(req.query.route==="vip-checkpoint"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"Método não permitido"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{const body=typeof req.body==="string"?JSON.parse(req.body):req.body||{};const r=await fetch(WORKER+"/admin/evo-vip-checkpoint",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit:"bike",...body})}),d=await r.json().catch(()=>({}));return res.status(r.status).json(d)}catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_CHECKPOINT_VIP"})}
 }
 if(req.query.route==="vip-count-diagnostic"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  if(String(req.query.unit||"bike").toLowerCase()!=="bike")return res.status(423).json({ok:false,error:"DIAGNOSTICO_GYM_BLOQUEADO"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const skip=Math.max(0,Number(req.query.skip)||0),evo=getEvoTransport("bike");
   const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v3/membermembership?statusMemberMembership=1&showVips=true&showAggregators=true&take=25&skip="+skip);
   if(rr.status===429)return res.status(200).json({ok:true,paused:true,nextSkip:skip,requests:1});
   if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status,requests:1,nextSkip:skip});
   const rows=await rr.json();if(!Array.isArray(rows)||rows.length>25)return res.status(502).json({ok:false,error:"EVO_RESPOSTA_INVALIDA",requests:1,nextSkip:skip});
   const vipRows=rows.filter(x=>Number(x.idCategoryMembership??x.idMembershipCategory)===1);
   const vipMembers=[...new Set(vipRows.map(x=>Number(x.idMember)).filter(Number.isInteger))];
   const status={};for(const x of vipRows){const k=String(x.statusMemberMembership??"null");status[k]=(status[k]||0)+1}
   const vipDetails=vipRows.map(x=>({idMember:x.idMember,status:x.statusMemberMembership??null,start:x.startDate??x.startDateMembership??x.dateStart??null,end:x.endDate??x.endDateMembership??x.dateEnd??null,cancel:x.cancelDate??x.cancellationDate??null,fields:Object.keys(x).sort()}));
   return res.json({ok:true,paused:false,done:rows.length<25,nextSkip:skip+rows.length,requests:1,batchContracts:rows.length,vipContracts:vipRows.length,vipMemberIds:vipMembers,status,vipDetails});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_CONTAGEM_VIP"});}
 }
 if(req.query.route==="vip-diagnostic"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  const unit=String(req.query.unit||"bike").toLowerCase();
  if(unit!=="bike")return res.status(423).json({ok:false,error:"DIAGNOSTICO_GYM_BLOQUEADO"});
  const cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"});
   const session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const evo=getEvoTransport("bike"), rows=[]; let skip=0,requests=0;
   while(requests<20){
    const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v3/membermembership?statusMemberMembership=1&showVips=true&showAggregators=false&take=25&skip="+skip);
    requests++;
    if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status,requests});
    const batch=await rr.json();
    if(!Array.isArray(batch)||batch.length>25)return res.status(502).json({ok:false,error:"EVO_VIP_RESPOSTA_INVALIDA",requests});
    rows.push(...batch);
    if(batch.length<25)break;
    skip+=25;
   }
   const uniqueMembers=[...new Set(rows.map(x=>Number(x.idMember)).filter(Number.isInteger))];
   const categories={}; for(const x of rows){const k=String(x.idMembershipCategory??"null");categories[k]=(categories[k]||0)+1}
   return res.json({ok:true,unit:"bike",contracts:rows.length,uniqueMembers:uniqueMembers.length,requests,categories,sample:rows.slice(0,3).map(x=>({idMember:x.idMember,idMembership:x.idMembership,nameMembership:x.nameMembership,idMembershipCategory:x.idMembershipCategory,statusMemberMembership:x.statusMemberMembership}))});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_DIAGNOSTICO_VIP"});}
 }
 if(req.query.route==="contracts-summary"){
  res.setHeader("Cache-Control","no-store"); if(req.method!=="GET")return res.status(405).json({ok:false});
  const unit=String(req.query.unit||"bike").toLowerCase();if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{const wr=await fetch(WORKER+"/admin/evo-contracts-summary?unit="+unit,{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"}),wd=await wr.json().catch(()=>({}));return res.status(wr.status).json(wd)}catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_RESUMO_CONTRATOS"})}
 }
 if(req.query.route==="bike-membership-diagnostic"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  if(String(req.query.unit||"bike").toLowerCase()!=="bike")return res.status(403).json({ok:false,error:"SOMENTE_BIKE_POP"});
  const cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"});
   const session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Administrador necessário"});
   const evo=getEvoTransport("bike");
   const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v3/membership?active=true&take=200&skip=0");
   if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status,requests:1});
   const raw=await rr.json();
   const rows=Array.isArray(raw)?raw:(Array.isArray(raw?.lista)?raw.lista:(Array.isArray(raw?.list)?raw.list:(Array.isArray(raw?.data)?raw.data:(Array.isArray(raw?.items)?raw.items:(Array.isArray(raw?.results)?raw.results:null)))));
   if(!rows)return res.status(502).json({ok:false,error:"FORMATO_EVO_INESPERADO",requests:1,fields:Object.keys(raw||{}).slice(0,12),fieldTypes:Object.fromEntries(Object.entries(raw||{}).slice(0,12).map(([k,v])=>[k,Array.isArray(v)?"array":typeof v]))});
   const unique=[...new Map(rows.filter(x=>Number.isSafeInteger(Number(x.idMembership??x.id))&&Number(x.idMembership??x.id)>0&&x.inactive!==true).map(x=>[String(x.idMembership??x.id),{id:Number(x.idMembership??x.id),name:String(x.nameMembership||x.name||x.description||x.displayName||"").slice(0,150),branchId:x.idBranch??null}])).values()];
   return res.json({ok:true,unit:"bike",source:"EVO_API_V3_MEMBERSHIP",requests:1,totalActive:unique.length,returnedRows:rows.length,reportedTotal:raw?.qtde??null,complete:rows.length<200&&(!Number.isFinite(Number(raw?.qtde))||Number(raw.qtde)<=rows.length),sampleFields:rows[0]?Object.keys(rows[0]).slice(0,15):[],contracts:unique});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_DIAGNOSTICO_EVO"});}
 }
 if(req.query.route==="contract-categories"){
  res.setHeader("Cache-Control","no-store");
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
   const target=WORKER+"/admin/evo-contract-categories?unit="+unit;
   if(req.method==="GET"){const r=await fetch(target,{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"});return res.status(r.status).json(await r.json());}
   const evo=getEvoTransport(unit),er=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v1/membership/category");
   if(!er.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+er.status,requests:1});
   const raw=await er.json(),rows=Array.isArray(raw)?raw:(Array.isArray(raw?.data)?raw.data:null);
   if(!rows||!rows.length||rows.length>300)return res.status(422).json({ok:false,error:"LISTA_CATEGORIAS_INVALIDA",requests:1});
   const categories=rows.map(x=>({id:x.idCategoryMembership??x.idMembershipCategory??x.id,name:x.name??x.nameMembershipCategory}));
   if(categories.some(x=>!Number.isSafeInteger(Number(x.id))||Number(x.id)<0||!String(x.name||"").trim())||new Set(categories.map(x=>String(x.id))).size!==categories.length)return res.status(422).json({ok:false,error:"DADOS_CATEGORIAS_INCONSISTENTES",requests:1});
   const wr=await fetch(target,{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({categories,complete:true}),cache:"no-store"}),data=await wr.json().catch(()=>({}));
   return res.status(wr.status).json({...data,requests:1,source:"EVO_API_V1_MEMBERSHIP_CATEGORY"});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_CATEGORIAS"});}
 }
 if(req.query.route==="contract-catalog"){
  res.setHeader("Cache-Control","no-store");
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
   const target=WORKER+"/admin/evo-contract-catalog?unit="+unit;
   if(req.method==="GET"){const r=await fetch(target,{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"});return res.status(r.status).json(await r.json());}
   const evo=getEvoTransport(unit);
   const er=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v3/membership?active=true&take=200&skip=0");
   if(!er.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+er.status,requests:1});
   const raw=await er.json(),list=Array.isArray(raw?.lista)?raw.lista:Array.isArray(raw?.list)?raw.list:(Array.isArray(raw)?raw:null);
   if(!list)return res.status(502).json({ok:false,error:"FORMATO_EVO_INVALIDO",requests:1});
   const reportedTotal=Number(raw?.qtde??list.length);
   if(!Number.isSafeInteger(reportedTotal)||reportedTotal<1||reportedTotal!==list.length||list.length>200)return res.status(422).json({ok:false,error:"LISTA_EVO_INCOMPLETA",requests:1,reportedTotal,returned:list.length});
   const contracts=list.map(x=>({id:x.idMembership??x.id,name:x.nameMembership??x.name??x.description??x.displayName,categoryId:x.idCategoryMembership??x.idMembershipCategory??x.categoryId??x.category?.id??null,category:x.categoryName??x.nameCategory??x.category?.name??(typeof x.category==="string"?x.category:null)??"Sem categoria"}));
   if(contracts.some(x=>!Number.isSafeInteger(Number(x.id))||Number(x.id)<=0||!x.name)||new Set(contracts.map(x=>String(x.id))).size!==contracts.length)return res.status(422).json({ok:false,error:"DADOS_EVO_INCONSISTENTES",requests:1});
   const wr=await fetch(target,{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({contracts,reportedTotal,complete:true}),cache:"no-store"}),data=await wr.json().catch(()=>({}));
   return res.status(wr.status).json({...data,requests:1,source:"EVO_API_V3_MEMBERSHIP"});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_CATALOGO"});}
 }
 if(req.query.route==="contracts-list"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="GET")return res.status(405).json({ok:false});
  const unit=String(req.query.unit||"bike").toLowerCase();if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{const wr=await fetch(WORKER+"/admin/evo-contracts-list?unit="+unit,{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"}),wd=await wr.json().catch(()=>({}));return res.status(wr.status).json(wd)}catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_LISTA_CONTRATOS"})}
 }
 if(req.query.route==="reset-contracts-scan"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
   const rr=await fetch(WORKER+"/admin/evo-contracts-reset",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit:String(req.query.unit||req.body?.unit||"bike").toLowerCase(),confirm:"INICIAR_NOVA_VARREDURA"}),cache:"no-store"}),d=await rr.json().catch(()=>({}));
   return res.status(rr.status).json(d);
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_REINICIAR_CONTRATOS"})}
 }
 if(req.query.route==="contracts-run-log"){
  if(req.method!=="POST")return res.status(405).json({ok:false});
  const unit=String(req.query.unit||req.body?.unit||"bike").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false});
  const rr=await fetch(WORKER+"/admin/evo-contracts-run-log",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify({...req.body,unit})});
  return res.status(rr.status).json(await rr.json().catch(()=>({ok:false,error:"FALHA_REGISTRO"})));
 }
 if(req.query.route==="sync-contracts"){
  res.setHeader("Cache-Control","no-store"); if(req.method!=="POST")return res.status(405).json({ok:false});
  const body=typeof req.body==="string"?JSON.parse(req.body):req.body||{},unit=String(req.query.unit||body.unit||"bike").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));
   if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const cp=await fetch(WORKER+"/admin/evo-contracts-checkpoint?unit="+unit,{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"}),cd=await cp.json().catch(()=>({}));
   if(!cp.ok||!cd.ok)return res.status(cp.status||502).json({ok:false,error:cd.error||"FALHA_CHECKPOINT_CONTRATOS"});
   const requestedSkip=Math.max(0,Number(body.skip)||0),skip=requestedSkip,take=600,evo=getEvoTransport(unit),rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v3/membermembership?statusMemberMembership=1&showVips=true&showAggregators=true&take="+take+"&skip="+skip);
   if(rr.status===429)return res.json({ok:true,paused:true,skip,requests:1,checkpoint:skip});
   if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status,requests:1});
   const rows=await rr.json();if(!Array.isArray(rows)||rows.length>take)return res.status(502).json({ok:false,error:"EVO_RESPOSTA_INVALIDA",requests:1});
   const wr=await fetch(WORKER+"/admin/evo-contracts-ingest",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,skip,rows,done:rows.length===0,nextSkip:skip+rows.length})}),wd=await wr.json().catch(()=>({}));
   if(!wr.ok||!wd.ok)return res.status(wr.status||502).json({ok:false,error:wd.error||"FALHA_GRAVAR_CONTRATOS",requests:1});
   return res.json({...wd,requests:1,batch:rows.length,nextSkip:skip+rows.length,done:rows.length===0});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_SYNC_CONTRATOS"})}
 }
 const runBikeDailyAddon=async(req,secret)=>{try{if(!secret)return {ok:false,error:"AUTO_SYNC_SECRET_AUSENTE"};const host=String(req.headers.host||"");if(!host)return {ok:false,error:"HOST_AUSENTE"};const protocol=host.includes("localhost")?"http":"https";const response=await fetch(protocol+"://"+host+"/api/evo-config?route=bike-daily-registrations",{method:"POST",headers:{"x-auto-sync-secret":secret},signal:AbortSignal.timeout(45000)});const data=await response.json().catch(()=>({ok:false,error:"RESPOSTA_INVALIDA"}));return {...data,ok:response.ok&&data.ok===true};}catch(e){return {ok:false,error:String(e.message||e)}}};
 if(req.query.route==="sync-registrations-range"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie,Accept:"application/json"}});
  const user=await auth.json().catch(()=>({}));
  if(!auth.ok||user.role!=="admin")return res.status(403).json({ok:false,error:"ACESSO_NEGADO"});
  const b=typeof req.body==="string"?JSON.parse(req.body):req.body||{};
  const unit=b.unit==="gym"?"gym":"bike",category=b.category,from=String(b.from||""),to=String(b.to||"");
  if(!["client","opportunity"].includes(category)||!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return res.status(400).json({ok:false,error:"PERIODO_INVALIDO"});
  const startMs=Date.parse(from+"T12:00:00Z"),endMs=Date.parse(to+"T12:00:00Z");
  if(!Number.isFinite(startMs)||!Number.isFinite(endMs)||endMs-startMs>30*86400000)return res.status(400).json({ok:false,error:"MAXIMO_31_DIAS"});
  const evo=getEvoTransport(unit),endpoint=category==="client"?"/api/v2/members":"/api/v1/prospects",secret=String(process.env.AUTO_SYNC_SECRET||"");
  if(!secret)return res.status(503).json({ok:false,error:"AUTO_SYNC_SECRET_AUSENTE"});
  let requests=0,found=0,inserted=0;const days=[],byDay=new Map();
  try{
   let all=[],complete=false,take=600,skip=0;
   while(skip<60000){
    const url="https://evo-integracao-api.w12app.com.br"+endpoint+"?registerDateStart="+encodeURIComponent(from)+"&registerDateEnd="+encodeURIComponent(to)+"&take="+take+"&skip="+skip;
    const rr=await evo.fetch(url);requests++;
    if(rr.status===400&&take>50){
     const smaller=take===600?500:take===500?250:take===250?100:50;
     take=smaller;continue;
    }
    if(!rr.ok){const diagnostic=(await rr.text().catch(()=>"")).slice(0,240);throw Error("EVO_HTTP_"+rr.status+(diagnostic?" · "+diagnostic:""));}
    const payload=await rr.json(),rows=Array.isArray(payload)?payload:Array.isArray(payload?.data)?payload.data:Array.isArray(payload?.items)?payload.items:null;
    if(!rows||rows.length>take)throw Error("FORMATO_EVO_INVALIDO");
    all.push(...rows);skip+=rows.length;if(rows.length<take){complete=true;break;}
   }
   if(!complete)throw Error("LIMITE_PAGINACAO");
   for(const row of all){
    const raw=String(row?.registerDate??row?.registrationDate??row?.createdAt??row?.createDate??"");
    const day=/^\d{4}-\d{2}-\d{2}/.test(raw)?raw.slice(0,10):/^\d{2}\/\d{2}\/\d{4}/.test(raw)?raw.slice(6,10)+"-"+raw.slice(3,5)+"-"+raw.slice(0,2):"";
    if(!day||day<from||day>to)continue;
    if(!byDay.has(day))byDay.set(day,[]);
    byDay.get(day).push(row);
   }
   for(const [day,rows] of [...byDay].sort((a,b)=>a[0].localeCompare(b[0]))){
    let dayFound=0,dayInserted=0;
    for(let i=0;i<rows.length;i+=100){
     const wr=await fetch(WORKER+"/internal/evo-daily-registrations",{method:"POST",headers:{"Content-Type":"application/json","x-auto-sync-secret":secret},body:JSON.stringify({unit,category,day,rows:rows.slice(i,i+100),requests:i===0?requests:0})});
     const data=await wr.json().catch(()=>({}));
     if(!wr.ok||!data.ok)throw Error(data.error||"FALHA_D1 em "+day);
     dayFound+=Number(data.found||0);dayInserted+=Number(data.inserted||0);
    }
    found+=dayFound;inserted+=dayInserted;days.push({day,found:dayFound,inserted:dayInserted});
   }
   return res.json({ok:true,unit,category,from,to,requests,found,inserted,days});
  }catch(e){return res.status(502).json({ok:false,error:String(e.message||e),unit,category,from,to,requests,found,inserted,days});}
 }
 if(req.query.route==="sync-opportunities"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=req.query.unit==="gym"?"gym":"bike",cookie=String(req.headers.cookie||"");
  if(!cookie)return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie,Accept:"application/json"}});
  const user=await auth.json().catch(()=>({}));if(!auth.ok||user.role!=="admin")return res.status(403).json({ok:false,error:"ACESSO_NEGADO",authStatus:auth.status});
  const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"}).format(new Date()),evo=getEvoTransport(unit);let requests=0,all=[];
  try{
   for(let skip=0;skip<500;skip+=50){
    const url="https://evo-integracao-api.w12app.com.br/api/v1/prospects?registerDateStart="+day+"&registerDateEnd="+day+"&take=50&skip="+skip;
    const rr=await evo.fetch(url);requests++;if(!rr.ok){const diagnostic=(await rr.text().catch(()=>"")).slice(0,500);throw Error("EVO_HTTP_"+rr.status+(diagnostic?" · "+diagnostic:""));}
    const payload=await rr.json(),rows=Array.isArray(payload)?payload:Array.isArray(payload?.data)?payload.data:Array.isArray(payload?.items)?payload.items:null;
    if(!rows)throw Error("FORMATO_EVO_INVALIDO");all.push(...rows);if(rows.length<50)break;
   }
   let saved=0;for(let i=0;i<all.length;i+=100){
    const wr=await fetch(WORKER+"/internal/evo-daily-registrations",{method:"POST",headers:{"Content-Type":"application/json","x-auto-sync-secret":String(process.env.AUTO_SYNC_SECRET||"")},body:JSON.stringify({unit,category:"opportunity",day,rows:all.slice(i,i+100),requests:i===0?requests:0})});
    const data=await wr.json().catch(()=>({}));if(!wr.ok||!data.ok)throw Error(data.error||"ERRO_GRAVACAO_D1");saved+=Number(data.found||0);
   }
   if(!all.length){const wr=await fetch(WORKER+"/internal/evo-daily-registrations",{method:"POST",headers:{"Content-Type":"application/json","x-auto-sync-secret":String(process.env.AUTO_SYNC_SECRET||"")},body:JSON.stringify({unit,category:"opportunity",day,rows:[],requests})});if(!wr.ok)throw Error("ERRO_GRAVACAO_D1")}
   return res.json({ok:true,unit,day,found:all.length,saved,requests});
  }catch(e){return res.status(502).json({ok:false,error:String(e.message||e),requests})}
 }
 if(req.query.route==="bike-daily-registrations"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const secret=String(req.headers["x-auto-sync-secret"]||"");
  if(!secret||secret!==String(process.env.AUTO_SYNC_SECRET||""))return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const evo=getEvoTransport("bike"),results={ok:true,unit:"bike",day,stages:{}};
  for(const [category,endpoint] of [["client","/api/v2/members"],["opportunity","/api/v1/prospects"]]){
   let requests=0;
   try{
    let all=[],take=50;
    for(let skip=0;skip<500;skip+=take){
     const url="https://evo-integracao-api.w12app.com.br"+endpoint+"?registerDateStart="+day+"&registerDateEnd="+day+"&take="+take+"&skip="+skip;
     const rr=await evo.fetch(url);requests++;
     if(!rr.ok)throw Error("EVO_MEMBERS_HTTP_"+rr.status);
     const payload=await rr.json();
     const rows=Array.isArray(payload)?payload:Array.isArray(payload?.data)?payload.data:Array.isArray(payload?.items)?payload.items:null;
     if(!rows)throw Error("FORMATO_EVO_INVALIDO");
     all.push(...rows);
     if(rows.length<take)break;
    }
    for(let offset=0;offset<Math.max(all.length,1);offset+=100){
     const wr=await fetch(WORKER+"/internal/evo-daily-registrations",{method:"POST",headers:{"Content-Type":"application/json","x-auto-sync-secret":secret},body:JSON.stringify({unit:"bike",category,day,rows:all.slice(offset,offset+100),requests:offset===0?requests:0})});
     const saved=await wr.json().catch(()=>({}));
     if(!wr.ok||!saved.ok)throw Error(saved.error||"FALHA_D1");
     const prev=results.stages[category]||{found:0,inserted:0,requests:0};
     results.stages[category]={...saved,found:Number(prev.found||0)+Number(saved.found||0),inserted:Number(prev.inserted||0)+Number(saved.inserted||0),requests:Number(prev.requests||0)+Number(saved.requests||0)};
    }
   }catch(e){results.ok=false;results.stages[category]={ok:false,error:String(e.message||e),requests};}
  }
  return res.status(results.ok?200:207).json(results);
 }
 if(req.query.route==="auto-sync-students"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false});const secret=String(req.headers["x-auto-sync-secret"]||"");if(!secret||secret!==String(process.env.AUTO_SYNC_SECRET||""))return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});const unit=String(req.query.unit||"bike").toLowerCase();if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const job=async data=>{const r=await fetch(WORKER+"/internal/evo-current-job",{method:"POST",headers:{"Content-Type":"application/json","x-auto-sync-secret":secret},body:JSON.stringify({unit,...data})}),d=await r.json().catch(()=>({}));if(!r.ok||!d.ok){const e=new Error(d.error||"FALHA_ESPELHO");e.httpStatus=r.status;throw e}return d};let runId="",requests=0;
  try{let state=await job({action:"begin"});runId=state.runId;const evo=getEvoTransport(unit);let reportIds;for(let cycle=0;cycle<260;cycle++){const skip=Number(state.nextSkip||0),pageSize=Number(state.pageSize||25);if(skip===0){requests++;const ar=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v2/management/activeclients");if(!ar.ok)throw Error("EVO_ACTIVECLIENTS_HTTP_"+ar.status);reportIds=parseActiveReport(Buffer.from(await ar.arrayBuffer())).ids;}requests++;const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v2/members?status=1&showMemberships=true&take="+pageSize+"&skip="+skip);if(!rr.ok)throw Error("EVO_MEMBERS_HTTP_"+rr.status);const rows=await rr.json();if(!Array.isArray(rows)||rows.length>pageSize||rows.some(m=>m.status!=="Active"||!Number.isInteger(m.idMember)||m.idMember<=0||!["Active","Suspended"].includes(m.membershipStatus)))throw Error("EVO_POPULACAO_INVALIDA");const todayBR=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()),membershipRows=m=>Array.isArray(m.memberships)?m.memberships:Array.isArray(m.memberMemberships)?m.memberMemberships:Array.isArray(m.membership)?m.membership:[];const students=rows.map(m=>{const memberships=membershipRows(m),vipMemberships=memberships.filter(x=>{if(Number(x?.idCategoryMembership??x?.idMembershipCategory??x?.membershipCategory?.idCategoryMembership??x?.membershipCategory?.id)!==1)return false;const end=String(x?.endDate??x?.endDateMembership??x?.dateEnd??x?.end??"").slice(0,10),cancel=String(x?.cancelDate??x?.cancellationDate??x?.dateCancel??"").slice(0,10);return(!end||end>=todayBR)&&(!cancel||cancel>=todayBR)});return{id:String(m.idMember),name:[m.firstName,m.lastName].filter(Boolean).join(" ").slice(0,200),status:m.membershipStatus,gympass:Boolean(m.gympassId),totalpass:Boolean(m.codeTotalpass),gympassId:m.gympassId==null?null:String(m.gympassId),codeTotalpass:m.codeTotalpass==null?null:String(m.codeTotalpass),fitcoins:typeof m.totalFitCoins==="number"?m.totalFitCoins:null,vip:vipMemberships.length>0,vipMemberships:vipMemberships.map(x=>({idMembership:x.idMembership??x.idMemberMembership??null,idCategoryMembership:x.idCategoryMembership??x.idMembershipCategory??x.membershipCategory?.idCategoryMembership??x.membershipCategory?.id??null,status:x.statusMemberMembership??x.status??null,start:x.startDate??x.startDateMembership??x.dateStart??x.start??null,end:x.endDate??x.endDateMembership??x.dateEnd??x.end??null,cancel:x.cancelDate??x.cancellationDate??x.dateCancel??null})),raw:m}});state=await job({action:"ingest",runId,skip,pageSize,reportIds,students});if(state.done){const dailyRegistrations=null;return res.json({...state,ok:true,unit,requests,automatic:true,...(dailyRegistrations?{dailyRegistrations}: {})});}}throw Error("LIMITE_DE_LOTES_EXCEDIDO");}catch(e){if(runId){try{await job({action:"fail",runId,requests,error:e.message})}catch{}}return res.status(e.httpStatus||502).json({ok:false,unit,error:e.message||"FALHA_SYNC_AUTOMATICA",requests,automatic:true})}
 }
 if(["sync-students","auto-sync-students-batch"].includes(req.query.route)){
  const automatic=req.query.route==="auto-sync-students-batch";
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"Método não permitido"});
  const body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  const unit=String(req.query.unit||body.unit||"bike").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const cookie=String(req.headers.cookie||""),secret=String(req.headers["x-auto-sync-secret"]||"");
  if(automatic&&(!secret||secret!==String(process.env.AUTO_SYNC_SECRET||"")))return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!automatic&&!cookie)return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
  const jobPath=automatic?"/internal/evo-current-job":"/admin/evo-current-job";
  const jobHeaders=automatic?{"x-auto-sync-secret":secret}:{"x-clubpop-admin-cookie":cookie};
  const job=async data=>{
   const r=await fetch(WORKER+jobPath,{method:"POST",headers:{"Content-Type":"application/json",...jobHeaders},body:JSON.stringify({unit,...data})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.ok){const e=new Error(d.error||"FALHA_ESPELHO");e.httpStatus=r.status;throw e;}
   return d;
  };
  let runId=String(body.runId||""),requests=0;
  try{
   const state=await job({action:runId?'check':'begin',runId});runId=state.runId;
   const skip=Number(state.nextSkip),pageSize=Number(state.pageSize||25),evo=getEvoTransport(unit);let reportIds;
   if(skip===0){requests++;const rr=await evo.fetch('https://evo-integracao-api.w12app.com.br/api/v2/management/activeclients');if(!rr.ok)throw new Error('EVO_MEMBERS_HTTP_'+rr.status);reportIds=parseActiveReport(Buffer.from(await rr.arrayBuffer())).ids;}
   requests++;
   const rr=await evo.fetch('https://evo-integracao-api.w12app.com.br/api/v2/members?status=1&showMemberships=true&take='+pageSize+'&skip='+skip,automatic&&unit==='bike'?{timeoutMs:60000}:{});
   if(!rr.ok)throw new Error('EVO_MEMBERS_HTTP_'+rr.status);
   const rows=await rr.json();
   if(!Array.isArray(rows)||rows.length>pageSize||rows.some(m=>m.status!=='Active'||!Number.isInteger(m.idMember)||m.idMember<=0||!['Active','Suspended'].includes(m.membershipStatus)))throw new Error('EVO_POPULACAO_INVALIDA');
   const vipCategoryId=1,todayBR=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
   const membershipRows=m=>Array.isArray(m.memberships)?m.memberships:Array.isArray(m.memberMemberships)?m.memberMemberships:Array.isArray(m.membership)?m.membership:[];
   const students=rows.map(m=>{const memberships=membershipRows(m),vipMemberships=memberships.filter(x=>{if(Number(x?.idCategoryMembership??x?.idMembershipCategory??x?.membershipCategory?.idCategoryMembership??x?.membershipCategory?.id)!==vipCategoryId)return false;const end=String(x?.endDate??x?.endDateMembership??x?.dateEnd??x?.end??"").slice(0,10),cancel=String(x?.cancelDate??x?.cancellationDate??x?.dateCancel??"").slice(0,10);return (!end||end>=todayBR)&&(!cancel||cancel>=todayBR)});return {id:String(m.idMember),name:[m.firstName,m.lastName].filter(Boolean).join(' ').slice(0,200),status:m.membershipStatus,gympass:Boolean(m.gympassId),totalpass:Boolean(m.codeTotalpass),gympassId:m.gympassId==null?null:String(m.gympassId),codeTotalpass:m.codeTotalpass==null?null:String(m.codeTotalpass),fitcoins:typeof m.totalFitCoins==='number'?m.totalFitCoins:null,vip:vipMemberships.length>0,vipMemberships:vipMemberships.map(x=>({idMembership:x.idMembership??x.idMemberMembership??null,idCategoryMembership:x.idCategoryMembership??x.idMembershipCategory??x.membershipCategory?.idCategoryMembership??x.membershipCategory?.id??null,status:x.statusMemberMembership??x.status??null,start:x.startDate??x.startDateMembership??x.dateStart??x.start??null,end:x.endDate??x.endDateMembership??x.dateEnd??x.end??null,cancel:x.cancelDate??x.cancellationDate??x.dateCancel??null})),raw:m}});
   const d=await job({action:'ingest',runId,skip,pageSize,reportIds,students});
   const dailyRegistrations=null;
   return res.json({...d,requests,batchMembers:students.length,batchLinks:students.length,source:'members-current-filtered',...(dailyRegistrations?{dailyRegistrations}:{})});
  }catch(e){if(runId){try{await job({action:'fail',runId,requests,error:e.message})}catch{}}return res.status(e.httpStatus||502).json({ok:false,error:e.message||'FALHA_SYNC_ALUNOS',requests});}
 }
 if(req.query.route==="attendance-control-d1"){res.setHeader("Cache-Control","no-store");if(req.method!=="GET")return res.status(405).json({ok:false});try{const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:String(req.headers.cookie||"")},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});const unit=req.query.unit==="gym"?"gym":"bike",id=String(req.query.idMember||"").replace(/\D/g,""),start=String(req.query.start||""),end=String(req.query.end||""),month=start.slice(0,7);if(!id||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(start)||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(end)||start>end||month!==end.slice(0,7))return res.status(400).json({ok:false,error:"Período inválido"});const base=process.env.WORKER_BASE_URL||"https://club-pop-api.renato-vilelas-personal.workers.dev";const rr=await fetch(base+"/admin/evo-test-client?unit="+unit+"&id="+encodeURIComponent(id)+"&month="+encodeURIComponent(month),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const d=await rr.json().catch(()=>({}));if(!rr.ok)return res.status(rr.status).json({ok:false,error:d.error||"Falha na leitura D1"});const rows=(d.attendanceRows||[]).filter(x=>String(x.attendance_date||"")>=start&&String(x.attendance_date||"")<=end).map(x=>({idActivitySession:x.idActivitySession,date:x.attendance_date,startTime:x.start_time,activity:x.activity_name}));return res.json({ok:true,total:rows.length,rows});}catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_D1"});}}
 if(req.query.route==="session-details-sync"){
  if(req.method!=="POST")return res.status(405).json({ok:false});
  const r=await fetch(WORKER+"/admin/evo-attendance-state-reconcile",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(req.body||{})});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text());
 }
 if(req.query.route==="attendance-control-apply"){res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});try{const cookie=String(req.headers.cookie||""),auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});const unit=req.body?.unit==="gym"?"gym":"bike",id=String(req.body?.idMember||""),month=String(req.body?.month||"");if(!/^\d+$/.test(id)||!/^\d{4}-\d{2}$/.test(month))return res.status(400).json({ok:false,error:"PARAMETROS_INVALIDOS"});const [y,m]=month.split("-").map(Number),start=month+"-01",end=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10),evo=getEvoTransport(unit);const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v2/activities/member/sessions?"+new URLSearchParams({idMember:id,dateStart:start,dateEnd:end,skip:"0",take:"200"}));if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status});const raw=await rr.json(),rows=(Array.isArray(raw)?raw:(raw?.items||raw?.data||[])).filter(x=>x?.presenca===true&&x?.isFinalized===true);const payload={unit,idMember:id,start,end,rows:rows.map(x=>({idActivitySession:String(x.idActivitySession??x.idAtividadeSessao??x.idActivitieSession??""),date:String(x.date||x.activityDate||x.startDate||"").slice(0,10),startTime:String(x.startTime||x.time||"").slice(0,5),activity:String(x.activityName||x.name||"Bike Pop").slice(0,200)}))};const wr=await fetch(WORKER+"/admin/evo-attendance-reconcile-member",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify(payload)}),wd=await wr.json().catch(()=>({}));return res.status(wr.status).json({...wd,requests:1,evoTotal:rows.length})}catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_RECONCILIACAO"})}}
 if(req.query.route==="attendance-control-check"){res.setHeader("Cache-Control","no-store");if(req.method!=="GET")return res.status(405).json({ok:false});const cookie=String(req.headers.cookie||"");try{const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});const unit=req.query.unit==="gym"?"gym":"bike",id=String(req.query.idMember||"").replace(/\D/g,""),start=String(req.query.start||""),end=String(req.query.end||"");if(!id||!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end))return res.status(400).json({ok:false,error:"PARAMETROS_INVALIDOS"});const evo=getEvoTransport(unit),rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v2/activities/member/sessions?idMember="+id+"&dateStart="+start+"&dateEnd="+end+"&skip=0&take=100");if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status});const raw=await rr.json(),rows=(Array.isArray(raw)?raw:(raw?.items||raw?.data||[])).filter(x=>x?.presenca===true&&x?.isFinalized===true);return res.json({ok:true,idMember:id,start,end,total:rows.length,rows:rows.map(x=>({date:x.date||x.activityDate||x.startDate||null,startTime:x.startTime||x.time||null,idActivitySession:x.idActivitySession??x.idAtividadeSessao??x.idActivitieSession??null,activity:x.activityName||x.name||null,presenca:x.presenca,isFinalized:x.isFinalized}))});}catch(e){return res.status(502).json({ok:false,error:e.code||e.message||"FALHA_CONTROLE"});}}
 if(req.query.route==="attendance-states-summary"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||""),unit=String(req.query.unit||""),start=String(req.query.start||""),end=String(req.query.end||"");
  if(unit!=="bike"||!/^\d{4}-\d{2}$/.test(start)||!/^\d{4}-\d{2}$/.test(end)||start>end)return res.status(400).json({ok:false,error:"PERIODO_INVALIDO"});
  try{const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  const r=await fetch(WORKER+"/admin/evo-attendance-states-summary?unit="+unit+"&start="+start+"&end="+end,{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"});return res.status(r.status).json(await r.json());}catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_D1"});}
 }
 if(req.query.route==="attendance-history-import"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"Método não permitido"});
  const cookie=String(req.headers.cookie||""),unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike",start=String(req.query.start||""),end=String(req.query.end||"");if(!/^\d{4}-\d{2}$/.test(start)||!/^\d{4}-\d{2}$/.test(end)||start>end)return res.status(400).json({ok:false,error:"PERIODO_INVALIDO"});
  try{const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const evo=getEvoTransport(unit);let requests=0;
   const qr=await fetch(WORKER+"/admin/evo-attendance-import-queue?unit="+encodeURIComponent(unit)+"&start="+encodeURIComponent(start)+"&end="+encodeURIComponent(end),{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"}),qd=await qr.json().catch(()=>({}));if(!qr.ok||!qd.ok)return res.status(qr.status||502).json({ok:false,error:qd.error||"ANALISE_NAO_PERSISTIDA"});const queue=Array.isArray(qd.sessions)?qd.sessions:[],ids=queue.map(x=>String(x.id)),doneCount=queue.filter(x=>String(x.status||"").toLowerCase()==="done").length,pending=queue.filter(x=>req.query.complement==="1"?String(x.status||"").toLowerCase()==="done":String(x.status||"").toLowerCase()!=="done").slice(req.query.complement==="1"?Math.max(0,Math.min(10000,Number(req.query.offset)||0)):0,(req.query.complement==="1"?Math.max(0,Math.min(10000,Number(req.query.offset)||0)):0)+25).map(x=>({id:String(x.id),date:x.date}));let saved=0,classesDone=0;
   for(const s of pending){requests++;const dr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v1/activities/schedule/detail?idActivitySession="+s.id);if(dr.status===429)return res.status(200).json({ok:true,paused:true,reason:"EVO_HTTP_429",period:start+" a "+end,requests,classesFound:ids.length,alreadyProcessed:doneCount,batchClasses:classesDone,presencesSaved:saved,remaining:Math.max(0,ids.length-doneCount-classesDone),complete:false});if(!dr.ok)return res.status(502).json({ok:false,error:"EVO_DETALHE_HTTP_"+dr.status,requests,classesDone,saved});const p=await dr.json(),d=Array.isArray(p)&&p.length===1?p[0]:p;if(!d||String(d.idActivitySession)!==s.id||![4,6].includes(Number(d.status))||!Array.isArray(d.enrollments))throw Error("DETALHE_INVALIDO");const mt=String(d.startTime||"").trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);if(!mt)throw Error("HORARIO_INVALIDO");let h=Number(mt[1]);if(mt[3])h=h%12+(mt[3].toUpperCase()==="PM"?12:0);const st=String(h).padStart(2,"0")+":"+mt[2],rows=[],seen=new Set();for(const e of d.enrollments){if(![0,1,2].includes(e.status))throw Error("STATUS_INVALIDO");if(e.removed===true||!Number.isSafeInteger(e.idMember)||e.idMember<=0)continue;const mid=String(e.idMember);if(seen.has(mid))throw Error("PARTICIPANTE_DUPLICADO");seen.add(mid);if(e.status===0)rows.push({id:mid,date:s.date,startTime:st,activity:String(d.name||"").slice(0,200),idActivitySession:s.id,presenca:true,isFinalized:true,raw:e})}
    const ir=await fetch(WORKER+"/admin/evo-attendance-ingest-class",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,sessionId:s.id,date:s.date,startTime:st,activity:String(d.name||"").slice(0,200),instructorName:attendanceInstructorName(d),rows,enrollmentStates:d.enrollments.filter(e=>e.removed!==true&&Number.isSafeInteger(e.idMember)&&[0,1,2].includes(e.status))})}),id=await ir.json().catch(()=>({}));if(!ir.ok||!id.ok)throw Error(id.error||"FALHA_GRAVACAO_AULA");saved+=Number(id.saved||0);classesDone++}
   return res.json({ok:true,period:start+" a "+end,weeks:0,requests,classesFound:ids.length,alreadyProcessed:doneCount,batchClasses:classesDone,presencesSaved:saved,remaining:Math.max(0,ids.length-doneCount-classesDone),complete:ids.length<=doneCount+classesDone});
  }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_IMPORTACAO_HISTORICA"});}
 }
 if(req.query.route==="attendance-history-estimate"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"Método não permitido"});
  const cookie=String(req.headers.cookie||""),unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike",start=String(req.query.start||""),end=String(req.query.end||"");
  if(!/^\d{4}-\d{2}$/.test(start)||!/^\d{4}-\d{2}$/.test(end)||start>end)return res.status(400).json({ok:false,error:"PERIODO_INVALIDO"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
   const qr=await fetch(WORKER+"/admin/evo-attendance-import-queue?unit="+encodeURIComponent(unit)+"&start="+encodeURIComponent(start)+"&end="+encodeURIComponent(end),{headers:{"x-clubpop-admin-cookie":cookie},cache:"no-store"}),qd=await qr.json().catch(()=>({}));
   if(qr.ok&&qd.ok&&Array.isArray(qd.sessions)&&qd.sessions.length){
    const rows=qd.sessions,done=rows.filter(x=>String(x.status||"").toLowerCase()==="done").length,pending=rows.length-done;
    return res.json({ok:true,source:"d1_queue",period:start+" a "+end,weeks:0,requests:0,classesFound:rows.length,alreadyProcessed:done,pendingClasses:pending,estimatedTotalRequests:pending});
   }
   const [sy,sm]=start.split("-").map(Number),[ey,em]=end.split("-").map(Number),from=new Date(Date.UTC(sy,sm-1,1)),to=new Date(Date.UTC(ey,em,0)),evo=getEvoTransport(unit),all=new Map();let requests=0,weeks=0;
   for(const date of attendanceWeekStarts(start,end)){requests++;weeks++;const rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v1/activities/schedule?date="+date+"&showFullWeek=true&onlyAvailables=false&take=100");if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_GRADE_HTTP_"+rr.status,requests,weeks});const raw=await rr.json(),list=Array.isArray(raw)?raw:(Array.isArray(raw?.data)?raw.data:[]);for(const x of list){const day=String(x?.activityDate||x?.date||"").slice(0,10),id=x?.idAtividadeSessao??x?.idActivitySession??x?.idActivitieSession;if(day<from.toISOString().slice(0,10)||day>to.toISOString().slice(0,10)||Number(x?.status)!==6||!Number.isSafeInteger(Number(id))||Number(id)<=0)continue;all.set(String(id),{id:String(id),date:day});}}
   const discovered=[...all.values()];for(let i=0;i<discovered.length;i+=100){const pr=await fetch(WORKER+"/admin/evo-attendance-import-queue",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,sessions:discovered.slice(i,i+100)})}),pd=await pr.json().catch(()=>({}));if(!pr.ok||!pd.ok)throw Error(pd.error||"FALHA_PERSISTIR_FILA");}
   const ids=[...all.keys()];let processed=[];for(let i=0;i<ids.length;i+=100){const pr=await fetch(WORKER+"/admin/evo-attendance-sessions",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,sessionIds:ids.slice(i,i+100)}),cache:"no-store"}),pd=await pr.json().catch(()=>({}));if(!pr.ok||!pd.ok)throw Error(pd.error||"FALHA_CONTROLE_SESSOES");processed.push(...(pd.processed||[]));}
   const done=new Set(processed.map(String)),pending=ids.filter(id=>!done.has(id));return res.json({ok:true,source:"evo",period:start+" a "+end,weeks,requests,classesFound:ids.length,alreadyProcessed:ids.length-pending.length,pendingClasses:pending.length,estimatedTotalRequests:requests+pending.length});
  }catch(err){return res.status(502).json({ok:false,error:err.message||"FALHA_ESTIMATIVA_HISTORICA"});}
 }

if(req.query.route==="attendance-day-test"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"Método não permitido"});
  const cookie=String(req.headers.cookie||""),date=String(req.query.date||"");
  let syncProgress={classesFound:0,newClasses:0,alreadyProcessed:0,presencesSaved:0};
  const logFailure=async(status,body)=>{try{const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike";await fetch(WORKER+"/admin/evo-automation-run-log",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,kind:"attendance",status:"failed",detail:{manual:true,date,...syncProgress,error:body.error||"FALHA",sessionId:body.sessionId||null,requests:body.requests||0,diagnostic:body.diagnostic||null}}),cache:"no-store"});}catch{}return res.status(status).json(body);};
if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return await logFailure(400,{ok:false,error:"DATA_INVALIDA"});
  try{
   const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return await logFailure(401,{ok:false,error:"Sessão administrativa necessária"});
   const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike",evo=getEvoTransport(unit);let requests=1;
   const sr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v1/activities/schedule?date="+encodeURIComponent(date)+"&showFullWeek=false&onlyAvailables=false&take=100");if(!sr.ok)return await logFailure(502,{ok:false,error:"EVO_GRADE_HTTP_"+sr.status,requests});
   const raw=await sr.json(),list=Array.isArray(raw)?raw:(Array.isArray(raw?.data)?raw.data:[]),sessions=[];
   for(const s of list){const d=String(s?.activityDate||s?.date||"").slice(0,10);if(d!==date||![4,6].includes(Number(s?.status)))continue;const id=s?.idAtividadeSessao??s?.idActivitySession??s?.idActivitieSession;if(!Number.isSafeInteger(Number(id))||Number(id)<=0)continue;sessions.push({id:String(id),date:d});}
   const unique=[...new Map(sessions.map(x=>[x.id,x])).values()];
   const pr=await fetch(WORKER+"/admin/evo-attendance-sessions",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,sessionIds:unique.map(x=>x.id)}),cache:"no-store"}),pd=await pr.json().catch(()=>({}));if(!pr.ok||!pd.ok)return await logFailure(pr.status||502,{ok:false,error:pd.error||"FALHA_CONTROLE_SESSOES",requests});
   const done=new Set((pd.processed||[]).map(String)),pending=unique.filter(x=>!done.has(x.id));syncProgress={classesFound:unique.length,newClasses:pending.length,alreadyProcessed:unique.length-pending.length,presencesSaved:0};let saved=0,participants=0;
   for(const s of pending){requests++;const dr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v1/activities/schedule/detail?idActivitySession="+encodeURIComponent(s.id));if(!dr.ok)return await logFailure(502,{ok:false,error:"EVO_DETALHE_HTTP_"+dr.status,requests,sessionId:s.id});
    const payload=await dr.json(),d=Array.isArray(payload)&&payload.length===1?payload[0]:payload;if(!d||String(d.idActivitySession)!==s.id||![4,6].includes(Number(d.status))||!Array.isArray(d.enrollments)){const diagnostic={expectedSessionId:s.id,receivedSessionId:d?.idActivitySession??null,receivedStatus:d?.status??null,hasEnrollments:Array.isArray(d?.enrollments),payloadShape:Array.isArray(payload)?"array":typeof payload,reason:!d?"DETAIL_EMPTY":String(d.idActivitySession)!==s.id?"SESSION_ID_MISMATCH":![4,6].includes(Number(d.status))?"STATUS_NOT_4_OR_6":"ENROLLMENTS_NOT_ARRAY"};return await logFailure(502,{ok:false,error:"DETALHE_AULA_INVALIDO",requests,sessionId:s.id,diagnostic});}
    const tm=String(d.startTime||"").trim(),m=tm.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);if(!m)return await logFailure(502,{ok:false,error:"HORARIO_AULA_INVALIDO",requests,sessionId:s.id});let h=Number(m[1]);if(m[3])h=h%12+(m[3].toUpperCase()==="PM"?12:0);const startTime=String(h).padStart(2,"0")+":"+m[2],rows=[],seen=new Set();if(!attendanceClassFinished(date,startTime))continue;
    for(const e of d.enrollments){if(![0,1,2].includes(e.status))return await logFailure(502,{ok:false,error:"STATUS_PRESENCA_DESCONHECIDO",requests,sessionId:s.id});if(e.removed===true||!Number.isSafeInteger(e.idMember)||e.idMember<=0)continue;const id=String(e.idMember);if(seen.has(id))return await logFailure(502,{ok:false,error:"PARTICIPANTE_DUPLICADO",requests,sessionId:s.id});seen.add(id);if(e.status===0)rows.push({id,date,startTime,activity:String(d.name||"").slice(0,200),idActivitySession:s.id,presenca:true,isFinalized:true});}
    participants+=seen.size;const ir=await fetch(WORKER+"/admin/evo-attendance-ingest-class",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,sessionId:s.id,date,startTime,activity:String(d.name||"").slice(0,200),instructorName:attendanceInstructorName(d),rows}),cache:"no-store"}),id=await ir.json().catch(()=>({}));if(!ir.ok||!id.ok)return await logFailure(ir.status||502,{ok:false,error:id.error||"FALHA_GRAVACAO_AULA",requests,sessionId:s.id});saved+=Number(id.saved||0);syncProgress.presencesSaved=saved;
   }
   const detail={manual:true,...syncProgress,requests};try{await fetch(WORKER+"/admin/evo-automation-run-log",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,kind:"attendance",status:"done",detail})})}catch{}return res.json({ok:true,unit,date,requests,classesFound:unique.length,alreadyProcessed:unique.length-pending.length,newClasses:pending.length,participants,saved});
  }catch(e){return await logFailure(502,{ok:false,error:e.message||"FALHA_SYNC_PRESENCAS_DIA"});}
 }
 if(req.query.route==="test-presence"){
 res.setHeader("Cache-Control","no-store");if(req.method!=="POST")return res.status(405).json({ok:false,error:"Método não permitido"});
 const id=String(req.query.id||"").trim(),cookie=String(req.headers.cookie||"");if(!/^[0-9]+$/.test(id))return res.status(400).json({ok:false,error:"ID_CLIENTE_INVALIDO"});
 try{const auth=await fetch("https://loja-pop-green.vercel.app/api/admin-auth?route=me",{headers:{Cookie:cookie},cache:"no-store"}),session=await auth.json().catch(()=>({}));if(!auth.ok||session.role!=="admin")return res.status(401).json({ok:false,error:"Sessão administrativa necessária"});
 const now=new Date(),parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(now),ym=parts.slice(0,7),dateStart=ym+"-01T00:00:00",dateEnd=parts+"T23:59:59";
 const qs=new URLSearchParams({idMember:id,dateStart,dateEnd,skip:"0",take:"100"}),evo=getEvoTransport("bike"),rr=await evo.fetch("https://evo-integracao-api.w12app.com.br/api/v2/activities/member/sessions?"+qs.toString());if(!rr.ok)return res.status(502).json({ok:false,error:"EVO_HTTP_"+rr.status,requests:1});
 const raw=await rr.json(),rows=Array.isArray(raw)?raw:(Array.isArray(raw?.items)?raw.items:(Array.isArray(raw?.data)?raw.data:[])),present=rows.filter(x=>x?.presenca===true&&x?.isFinalized===true);
 const attendance=present.map(x=>({idActivitySession:x.idActivitySession??x.idActivitieSession??null,date:x.date??x.dateStart??null,startTime:x.startTime??null,activity:x.activitieName??x.activityName??null,presenca:x.presenca,isFinalized:x.isFinalized}));
 const save=await fetch(WORKER+"/admin/evo-test-presence",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit:"bike",id,period:{dateStart,dateEnd},rows:attendance}),cache:"no-store"}),saved=await save.json().catch(()=>({}));if(!save.ok||!saved.ok)return res.status(save.status||502).json({ok:false,error:saved.error||"FALHA_AO_SALVAR_PRESENCAS",requests:1});
 return res.json({ok:true,id,requests:1,count:present.length,totalSessionsReturned:rows.length,period:{dateStart,dateEnd},rows:attendance,summary:saved.summary,saved:saved.saved});
 }catch(e){return res.status(502).json({ok:false,error:e.message||"FALHA_TESTE_PRESENCAS"});}
 }
 if(req.query.route==="test-client"){
  res.setHeader("Cache-Control","no-store");if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike",id=String(req.query.id||"").trim();
  try{const r=await fetch(WORKER+"/admin/evo-test-client?unit="+encodeURIComponent(unit)+"&id="+encodeURIComponent(id),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao consultar cliente de teste"})}
 }
 if(req.query.route==="dashboard-diagnostic"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike";
  try{const r=await fetch(WORKER+"/admin/evo-dashboard-diagnostic?unit="+unit,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao calcular cobertura do Dashboard"})}
 }
 if(req.query.route==="sync-now"){
  return res.status(409).json({ok:false,error:"Use Alunos EVO → Sincronizar alunos. A varredura histórica foi desativada."});
 }

 if(req.query.route==="automation-manual-log"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const cookie=String(req.headers.cookie||"");if(!cookie)return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});
  const unit=String(req.query.unit||"bike").toLowerCase();if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});
  const body=typeof req.body==="string"?JSON.parse(req.body):req.body||{};
  if(!["student","opportunity","client"].includes(body.kind)||!["done","failed"].includes(body.status))return res.status(400).json({ok:false,error:"DADOS_INVALIDOS"});
  try{const r=await fetch(WORKER+"/admin/evo-automation-run-log",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":cookie},body:JSON.stringify({unit,kind:body.kind,status:body.status,detail:{manual:true,total:Number(body.detail?.total||0),requests:Number(body.detail?.requests||0),batches:Number(body.detail?.batches||0),runId:String(body.detail?.runId||"").slice(0,80),found:Number(body.detail?.found||0),saved:Number(body.detail?.saved??body.detail?.inserted??0),inserted:Number(body.detail?.inserted||0),from:String(body.detail?.from||"").slice(0,10),to:String(body.detail?.to||"").slice(0,10),error:String(body.detail?.error||"").slice(0,180)}})});return res.status(r.status).json(await r.json())}catch(e){return res.status(502).json({ok:false,error:"FALHA_REGISTRO_HISTORICO"})}
 }
 if(req.query.route==="student-refresh-by-id"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const sess=adminSession(req),unit=String(req.body?.unit||""),id=String(req.body?.id||"");
  if(!sess||sess.role!=="admin"||!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!["bike","gym"].includes(unit)||!/^[0-9]{1,15}$/.test(id))return res.status(400).json({ok:false,error:"PARAMETROS_INVALIDOS"});
  try{
   const evo=getEvoTransport(unit),r=await evo.fetch("https://evo-integracao.w12app.com.br/api/v2/members/"+encodeURIComponent(id));
   if(!r.ok)return res.status(r.status===404?404:502).json({ok:false,error:r.status===404?"ID_NAO_ENCONTRADO_NA_EVO":"EVO_HTTP_"+r.status});
   const raw=await r.json(),m=Array.isArray(raw)?raw[0]:(raw?.data||raw?.member||raw);
   if(!m||String(m.idMember||m.id)!==id)return res.status(409).json({ok:false,error:"IDENTIDADE_DIVERGENTE"});
   const wr=await fetch(WORKER+"/admin/evo-student-sync-one",{method:"POST",headers:{"content-type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify({unit,idMember:Number(id),member:m}),cache:"no-store"});
   const wd=await wr.json().catch(()=>({}));
   if(!wr.ok||!wd.ok)return res.status(wr.status||502).json({ok:false,error:wd.error||"ERRO_ATUALIZAR_D1"});
   return res.json({...wd,ok:true,id,name:wd.name||m.name||""});
  }catch{return res.status(502).json({ok:false,error:"FALHA_CONEXAO_EVO_OU_WORKER"})}
 }
 if(req.query.route==="new-students-evo-id-check"){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const sess=adminSession(req),unit=String(req.body?.unit||""),ids=req.body?.ids;
  if(!sess||sess.role!=="admin"||!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!["bike","gym"].includes(unit)||!Array.isArray(ids)||ids.length<1||ids.length>10||ids.some(x=>!/^[0-9]{1,15}$/.test(String(x))))return res.status(400).json({ok:false,error:"IDS_INVALIDOS"});
  try{
   const evo=getEvoTransport(unit),results=[];
   for(const id of [...new Set(ids.map(String))]){
    try{
     const r=await evo.fetch("https://evo-integracao.w12app.com.br/api/v2/members/"+encodeURIComponent(id));
     if(r.status===404){
      // A 404 can mean an unavailable endpoint, not necessarily a deleted member.
      // Cross-check the basic search by ID before declaring an orphan.
      let confirmed=false;
      try{
       const probe=await evo.fetch("https://evo-integracao.w12app.com.br/api/v1/members/basic?idMember="+encodeURIComponent(id));
       if(probe.ok){
        const data=await probe.json(),list=Array.isArray(data)?data:Array.isArray(data?.data)?data.data:Array.isArray(data?.members)?data.members:[data];
        confirmed=!list.some(m=>String(m?.idMember||m?.id||"")===id);
       }
      }catch{}
      results.push({id,status:confirmed?"not_found":"unverified",httpStatus:404,reason:confirmed?"not_found_on_both_queries":"detail_404_unconfirmed"});
      continue;
     }
     if(!r.ok){results.push({id,status:"error",httpStatus:r.status});continue}
     const raw=await r.json(),m=Array.isArray(raw)?raw[0]:(raw?.data||raw?.member||raw);
     if(!m||!Number(m.idMember||m.id)){results.push({id,status:"unverified"});continue}
     if(String(m.idMember||m.id)!==id){results.push({id,status:"mismatch",returnedId:String(m.idMember||m.id)});continue}
     const found={id,status:"found",name:String(m.name||[m.firstName,m.lastName].filter(Boolean).join(" ")),documentLast4:String(m.document||m.cpf||"").replace(/\D/g,"").slice(-4)};
     // Reuse the member detail already fetched; no second EVO request.
     try{
      const wr=await fetch(WORKER+"/admin/evo-student-sync-one",{method:"POST",headers:{"content-type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify({unit,idMember:Number(id),member:m}),cache:"no-store"});
      const wd=await wr.json().catch(()=>({}));
      found.d1Updated=wr.ok&&wd.ok;
      found.d1Error=found.d1Updated?null:(wd.error||"SYNC_D1_FAILED");
      found.createdInMaster=!!wd.createdInMaster;
     }catch{found.d1Updated=false;found.d1Error="WORKER_UNAVAILABLE"}
     const contracts=m.contracts||m.memberships||m.memberContracts;
     found.contractInfo=Array.isArray(contracts)?{count:contracts.length,active:contracts.filter(c=>c.isActive===true||String(c.status||"").toLowerCase()==="active").length}:null;
     results.push(found);
    }catch{results.push({id,status:"error"})}
   }
   return res.status(200).json({ok:true,unit,results,checkedAt:new Date().toISOString()});
  }catch{return res.status(502).json({ok:false,error:"FALHA_CONSULTA_EVO"})}
 }
 if(req.query.route==="new-students-identity-merge"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const sess=adminSession(req),unit=String(req.body?.unit||"");
  if(!sess||sess.role!=="admin"||!["bike","gym"].includes(unit)||!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  try{
   const r=await fetch(WORKER+"/admin/new-students-identity-merge",{method:"POST",headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"content-type":"application/json"},body:JSON.stringify(req.body||{}),cache:"no-store"});
   res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");
   return res.send(await r.text());
  }catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="new-students-identity-delete"){
  if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const sess=adminSession(req),unit=String(req.body?.unit||"");
  if(!sess||sess.role!=="admin"||!["bike","gym"].includes(unit)||!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  try{
   const r=await fetch(WORKER+"/admin/new-students-identity-delete",{method:"POST",headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||""),"content-type":"application/json"},body:JSON.stringify(req.body||{}),cache:"no-store"});
   res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");
   return res.send(await r.text());
  }catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(req.query.route==="new-students-identity-audit"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"bike")==="gym"?"gym":"bike";
  const from=String(req.query.from||""),to=String(req.query.to||"");
  try{
   const q=new URLSearchParams({unit,from,to});
   const r=await fetch(WORKER+"/admin/new-students-identity-audit?"+q,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});
   res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");
   return res.send(await r.text());
  }catch{return res.status(502).json({ok:false,error:"FALHA_AUDITORIA_IDENTIDADE"})}
 }
 if(req.query.route==="new-students"){if(req.method!=="GET")return res.status(405).json({ok:false});const unit=String(req.query.unit||"bike")==="gym"?"gym":"bike",day=String(req.query.day||""),from=String(req.query.from||day),to=String(req.query.to||day);try{const r=await fetch(WORKER+"/admin/new-students?unit="+unit+"&from="+encodeURIComponent(from)+"&to="+encodeURIComponent(to),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")}});const t=await r.text();res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_NOVOS_ALUNOS"})}}
 if(req.query.route==="absences"){if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false});const unit=String(req.query.unit||"bike")==="gym"?"gym":"bike",q="unit="+unit+"&from="+encodeURIComponent(String(req.query.from||""))+"&to="+encodeURIComponent(String(req.query.to||""));try{const r=await fetch(WORKER+"/admin/absences?"+q,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});const t=await r.text();res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_FALTAS"})}}
 if(req.query.route==="whatsapp-log"){if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false});const qs=new URLSearchParams();for(const k of ["source","unit","status","from","to","q","before","limit"])if(req.query[k])qs.set(k,String(req.query[k]).slice(0,80));try{const r=await fetch(WORKER+"/admin/whatsapp-log?"+qs,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});const t=await r.text();res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_CENTRAL_WHATSAPP"})}}
 if(req.query.route==="trial-funnel"){if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false});const q="days="+encodeURIComponent(String(req.query.days||""));try{const r=await fetch(WORKER+"/admin/trial-funnel?"+q,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});const t=await r.text();res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_FUNIL"})}}
 if(req.query.route==="new-students-journey"){if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false});const unit=String(req.query.unit||"bike")==="gym"?"gym":"bike",q="unit="+unit+"&from="+encodeURIComponent(String(req.query.from||""))+"&to="+encodeURIComponent(String(req.query.to||""))+(req.query.view==="rescue"?"&view=rescue&days="+encodeURIComponent(String(req.query.days||"")):"");try{const r=await fetch(WORKER+"/admin/new-students-journey?"+q,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});const t=await r.text();res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_JORNADA"})}}
 if(req.query.route==="new-students-intervention"){if(req.method!=="POST")return res.status(405).json({ok:false});try{const r=await fetch(WORKER+"/admin/new-students/interventions",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(req.body||{})});const t=await r.text();res.status(r.status).setHeader("Cache-Control","no-store").setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_INTERVENCAO"})}}
 if(req.query.route==="reservation-run"){if(req.method!=="POST")return res.status(405).json({ok:false});const unit=String(req.body?.unit||"");if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});try{const r=await fetch(WORKER+"/admin/evo-reservation-run",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify({unit})});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_EXECUCAO_RESERVAS"})}}
 if(req.query.route==="instructor-link-run"){if(req.method!=="POST")return res.status(405).json({ok:false});const unit=String(req.body?.unit||"");if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});try{const r=await fetch(WORKER+"/admin/evo-instructor-link-run",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify({unit,date:req.body?.date||null})});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_EXECUCAO_PROFESSORES"})}}
 if(req.query.route==="automation-runs"){if(req.method!=="GET")return res.status(405).json({ok:false});const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike";try{const r=await fetch(WORKER+"/admin/evo-automation-runs?unit="+unit,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao consultar histórico de automações"})}}
 if(req.query.route==="missions-panel"){
  const sess=adminSession(req);
  if(!sess||sess.role!=="admin")return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const view=String(req.query.view||"winners"),mission=String(req.query.mission||"");
  if(!["winners","whatsapp","pending","process","near","near-send"].includes(view))return res.status(400).json({ok:false,error:"ACAO_INVALIDA"});
  try{
   const max=(/^\d{1,2}$/.test(String(req.query.max||""))?"&max="+req.query.max:"")+(["bike","gym"].includes(String(req.query.unit||""))?"&unit="+req.query.unit:"");
   const r=await fetch(WORKER+"/admin/missions-panel?view="+encodeURIComponent(view)+"&mission="+encodeURIComponent(mission)+max,{method:req.method,headers:{"content-type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?(view==="near-send"?JSON.stringify(req.body||{}):"{}"):undefined,signal:AbortSignal.timeout(55000)});
   const result=await r.json();res.setHeader("Cache-Control","no-store");return res.status(r.status).json(result);
  }catch(e){return res.status(502).json({ok:false,error:"FALHA_PAINEL_MISSOES",detail:String(e.message||e)})}
 }
 if(req.query.route==="service-sales-sync"){
  const unit=String(req.query.unit||req.body?.unit||"bike");
  const sess=adminSession(req);
  if(!sess||sess.role!=="admin"||!sess.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  try{
   const r=await fetch(WORKER+"/admin/evo-service-sales-sync?unit="+encodeURIComponent(unit),{method:req.method,headers:{"content-type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,signal:AbortSignal.timeout(30000)});
   const result=await r.json();return res.status(r.status).json(result);
  }catch(e){return res.status(502).json({ok:false,error:"FALHA_SINCRONIZACAO_SERVICOS",detail:String(e.message||e)})}
 }
 if(req.query.route==="sync-schedules"){if(!["GET","PUT"].includes(req.method))return res.status(405).json({ok:false});let body={};if(req.method==="PUT"){try{body=typeof req.body==="string"?JSON.parse(req.body):req.body||{}}catch{return res.status(400).json({ok:false,error:"JSON_INVALIDO"})}}const unit=String(req.query.unit||body.unit||"bike").toLowerCase()==="gym"?"gym":"bike";try{const r=await fetch(WORKER+"/admin/evo-sync-schedules?unit="+unit,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="PUT"?JSON.stringify(body):undefined,cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao acessar horários"})}}
 if(req.query.route==="sync-summary"){if(req.method!=="GET")return res.status(405).json({ok:false});const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike";try{const r=await fetch(WORKER+"/admin/evo-sync-summary?unit="+unit,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao consultar resumo"})}}
 if(req.query.route==="sync-config"){if(!["GET","PUT"].includes(req.method))return res.status(405).json({ok:false,error:"Método não permitido"});const unit=String(req.query.unit||req.body?.unit||"bike").toLowerCase()==="gym"?"gym":"bike";try{const r=await fetch(WORKER+"/admin/evo-sync-config?unit="+unit,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="PUT"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao acessar configuração de sincronização"})}}
 if(req.query.route==="evo-requests"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  const unit=String(req.query.unit||"bike").toLowerCase()==="gym"?"gym":"bike",days=Math.max(1,Math.min(60,Number(req.query.days||14)));
  try{const r=await fetch(WORKER+"/admin/evo-requests?unit="+unit+"&days="+days,{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao consultar requisições EVO"})}
 }
 if(req.query.route==="staff-users"){if(!["GET","POST","PUT"].includes(req.method))return res.status(405).json({ok:false});try{const me=await fetch(new URL("/api/admin-auth?route=me","https://loja-pop-green.vercel.app"),{headers:{Cookie:String(req.headers.cookie||""),Accept:"application/json"},cache:"no-store"}),md=await me.json().catch(()=>({}));if(!me.ok||md.role!=="admin")return res.status(401).json({ok:false,error:"NAO_AUTORIZADO"});const staffBody=typeof req.body==="string"?JSON.parse(req.body):{...(req.body||{})};if(req.method==="PUT"&&staffBody.id==="legacy-reception"&&!String(staffBody.pin||"").trim())staffBody.pin=String(process.env.RECEPTION_PIN||"");const r=await fetch(WORKER+"/admin/staff-users",{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||""),"x-clubpop-admin-role":"admin"},body:req.method==="GET"?undefined:JSON.stringify(staffBody),cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");if(req.method==="GET"&&r.ok&&process.env.RECEPTION_PIN){try{const d=JSON.parse(t);d.users=Array.isArray(d.users)?d.users:[];if(!d.users.some(u=>u.legacyReception||String(u.name||"").toLowerCase()==="recepção"))d.users.unshift({id:"legacy-reception",name:"Recepção",email:"Acesso por PIN",enabled:true,units:d.legacyAccess?.units||["bike"],permissions:d.legacyAccess?.permissions||["/tela-checkin.html","/admin-resgates.html","/admin-transacoes.html","/admin-numeros-sorte.html","/admin-alunos-evo.html"],legacyReception:true});return res.status(r.status).send(JSON.stringify(d))}catch{}}return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao acessar usuários"})}}
 if(req.query.route==="shared-unit-access"){
  if(!["GET","PUT"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const session=adminSession(req);
  if(!session||session.role!=="admin")return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  try{
   const r=await fetch(WORKER+"/admin/shared-unit-access",{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="PUT"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});
   res.setHeader("Cache-Control","no-store");return res.status(r.status).json(await r.json());
  }catch{return res.status(502).json({ok:false,error:"FALHA_CONFIGURACAO_ACESSO"})}
 }
 if(req.query.route==="auto-link-history"){if(req.method!=="GET")return res.status(405).json({ok:false});try{const r=await fetch(WORKER+"/admin/auto-link-history",{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao consultar histórico de vínculos"})}}
 if(req.query.route==="auto-link"){if(!["GET","PUT","POST"].includes(req.method))return res.status(405).json({ok:false});const qs=new URLSearchParams();if(req.query.action)qs.set("action",String(req.query.action));try{const r=await fetch(WORKER+"/admin/auto-link"+(qs.toString()?"?"+qs:""),{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="GET"?undefined:JSON.stringify(req.body||{}),cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao acessar vínculos automáticos"})}}
 if(["unit-management","member-link","unit-theme"].includes(String(req.query.route||""))){
  const route=String(req.query.route),pub=route==="unit-theme",path=pub?"/public/unit-theme":"/admin/"+route;
  const qs=new URLSearchParams(); if(req.query.unit)qs.set("unit",String(req.query.unit)); if(req.query.cpf)qs.set("cpf",String(req.query.cpf));
  const headers={"Content-Type":"application/json"}; if(!pub)headers["x-clubpop-admin-cookie"]=String(req.headers.cookie||"");
  try{const r=await fetch(WORKER+path+(qs.toString()?"?"+qs:""),{method:req.method,headers,body:["GET","HEAD"].includes(req.method)?undefined:JSON.stringify(req.body||{})});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao acessar gerenciamento da unidade"})}
 }
 if(req.query.route==="journey-automations"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||"");
  const session=adminSession(req);
  if(!["bike","gym"].includes(unit)||!session||!["admin","reception"].includes(session.role)||!session.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  try{const r=await fetch(WORKER+"/admin/journey-automations?unit="+unit,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_COMUNICACAO_AUTOMACAO"})}
 }
 if(req.query.route==="equipment-maintenance"){
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_INVALIDO"});
  const unit=String(req.query.unit||req.body?.unit||"");
  const session=adminSession(req);
  if(!["bike","gym"].includes(unit)||!session||!["admin","reception"].includes(session.role)||!session.units?.includes(unit))return res.status(403).json({ok:false,error:"NAO_AUTORIZADO"});
  try{const r=await fetch(WORKER+"/admin/equipment-maintenance?unit="+unit,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"FALHA_COMUNICACAO_MANUTENCAO"})}
 }
 if(req.query.route==="mission-modalities"){
  if(req.method!=="GET")return res.status(405).json({ok:false,error:"Método não permitido"});
  const unit=String(req.query.unit||"bike").toLowerCase();
  if(!["bike","gym"].includes(unit))return res.status(400).json({ok:false,error:"Unidade inválida"});
  try{const r=await fetch(WORKER+"/admin/mission-modalities?unit="+encodeURIComponent(unit),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")}});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao consultar modalidades no D1"})}
 }
 if(req.query.route==="checkin-layouts"){
  if(!["GET","PUT"].includes(req.method))return res.status(405).json({ok:false,error:"Método não permitido"});
  const unit=String(req.query.unit||req.body?.unit||"bike").toLowerCase().replace(/[^a-z0-9_-]/g,"").slice(0,40);
  const qs=new URLSearchParams({unit});
  try{const r=await fetch(WORKER+"/admin/checkin-layouts?"+qs,{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="PUT"?JSON.stringify({...req.body,unit}):undefined});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch{return res.status(502).json({ok:false,error:"Falha ao acessar layouts de check-in"})}
 }
 if(!["GET","PUT","POST"].includes(req.method))return res.status(405).json({ok:false,error:"Método não permitido"});
 const headers={"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")};
 const unit=String(req.query.unit||req.body?.unit||"bike").toLowerCase().replace(/[^a-z0-9_-]/g,"").slice(0,40);
 try{const r=await fetch(WORKER+"/admin/evo-config?unit="+encodeURIComponent(unit),{method:req.method,headers,body:req.method==="GET"?undefined:JSON.stringify({...req.body,unit})});const t=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");return res.send(t)}catch(e){return res.status(502).json({ok:false,error:"Falha de comunicação com configuração EVO"})}
}
