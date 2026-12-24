import {executeFitcoinReward} from "../lib/fitcoin-reward.js";
import crypto from "crypto";
const WORKER="https://club-pop-api.renato-vilelas-personal.workers.dev";
function adminRole(req){const key=process.env.ADMIN_KEY;if(!key)return null;const raw=String(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("clubpop_admin="));if(!raw)return null;const p=raw.slice(14).split(".");const eq=(a,b)=>{try{return a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b))}catch{return false}};const sig=v=>crypto.createHmac("sha256",key).update(v).digest("hex");if(p.length===2){const [e,s]=p;return Number(e)>=Date.now()&&eq(s,sig(e))?"admin":null}if(p.length!==3)return null;const [a,e,s]=p;if(Number(e)<Date.now()||!eq(s,sig(a+"."+e)))return null;if(["admin","reception"].includes(a))return a;try{const u=JSON.parse(Buffer.from(a,"base64url").toString());return ["admin","reception"].includes(u?.role)?u.role:null}catch{return null}}
function adminValid(req){return !!adminRole(req)}
export default async function handler(req,res){
 const route=String(req.query.route||"").trim(),isAdmin=route.startsWith("admin-")||route==="whatsapp"||route==="whatsapp-config";
 const allowed=new Set(["sync","mine","eligibility","fitcoins","whatsapp","whatsapp-config","admin-list","admin-winner","admin-export","admin-review-status","admin-review","admin-early-close","admin-early-close-status","admin-sync-batch","admin-generate-batch","review-request","admin-review-list","admin-review-update","review-status","pop-draws","lucky-draw-status"]);
 if(!allowed.has(route))return res.status(404).json({ok:false,error:"ROTA_NAO_ENCONTRADA"});
 const role=adminRole(req);
 if(route==="lucky-draw-status"){
  if(role!=="admin")return res.status(403).json({ok:false,error:"ACESSO_RESTRITO"});
  try{const r=await fetch(WORKER+"/admin/lucky-draw-status?promotion="+encodeURIComponent(String(req.query.promotion||"")),{headers:{"x-clubpop-admin-cookie":String(req.headers.cookie||"")},cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(r.status).send(await r.text())}
  catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(route==="pop-draws"){
  if(role!=="admin")return res.status(403).json({ok:false,error:"ACESSO_RESTRITO"});
  if(!["GET","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});
  try{const upstream=await fetch(WORKER+"/admin/pop-draws"+(req.query.action==="classes"?"?action=classes&unit="+encodeURIComponent(String(req.query.unit||""))+"&start="+encodeURIComponent(String(req.query.start||""))+"&end="+encodeURIComponent(String(req.query.end||"")):""),{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="POST"?JSON.stringify(req.body||{}):undefined,cache:"no-store"});res.setHeader("Cache-Control","no-store");return res.status(upstream.status).send(await upstream.text())}
  catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }
 if(isAdmin&&!role)return res.status(401).json({ok:false,error:"Sessão administrativa inválida"});if(role==="reception"&&isAdmin&&route!=="admin-list")return res.status(403).json({ok:false,error:"Acesso restrito à consulta"});
 
 if(route==="whatsapp-config"){
  if(!["GET","PUT","POST"].includes(req.method))return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});
  if(role!=="admin")return res.status(403).json({ok:false,error:"ACESSO_RESTRITO"});
  try{
   const action=String(req.query.action||"status");
   if(!["status","save","test","units","birthday-status","birthday-save","new-students-status","new-students-save","movement-status"].includes(action))return res.status(400).json({ok:false,error:"ACAO_INVALIDA"});
   const selectedUnit=String(req.query.unit||req.body?.unit||"").toLowerCase();if(["birthday-status","birthday-save","new-students-status","new-students-save","movement-status"].includes(action)&&!["bike","gym","club"].includes(selectedUnit))return res.status(400).json({ok:false,error:"UNIDADE_INVALIDA"});const upstream=await fetch(WORKER+"/admin/chatpro-config?action="+encodeURIComponent(action)+(selectedUnit?"&unit="+encodeURIComponent(selectedUnit):"")+(action==="movement-status"?"&month="+encodeURIComponent(String(req.query.month||"")):""),{method:req.method,headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:req.method==="GET"?undefined:JSON.stringify(req.body||{}),cache:"no-store"});
   res.setHeader("Cache-Control","no-store");
   return res.status(upstream.status).send(await upstream.text());
  }catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
 }

 if(route==="whatsapp"){
 if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});
 if(role!=="admin")return res.status(403).json({ok:false,error:"ACESSO_RESTRITO"});
 const action=String(req.body?.action||"");
 if(!["find","send","flows","fields"].includes(action))return res.status(400).json({ok:false,error:"ACAO_INVALIDA"});
 if(action==="send"&&req.body?.confirm!==true)return res.status(400).json({ok:false,error:"CONFIRMACAO_ENVIO_OBRIGATORIA"});
 try{
  const upstream=await fetch(WORKER+"/admin/chatpro-config?action="+encodeURIComponent(action),{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(req.body||{}),cache:"no-store"});
  res.setHeader("Cache-Control","no-store");return res.status(upstream.status).send(await upstream.text());
 }catch{return res.status(502).json({ok:false,error:"WORKER_INDISPONIVEL"})}
}
 if(route==="fitcoins"){if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});try{const r=await executeFitcoinReward({bearer:req.headers.authorization,source:"promotion",sourceId:req.body?.promotionId});return res.status(200).json(r)}catch(e){return res.status(e.status||500).json({ok:false,error:e.message,detail:e.detail||null})}}
 if(route==="review-status"){if(req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});const headers={"Content-Type":"application/json"};if(req.headers.authorization)headers.Authorization=req.headers.authorization;const promotion=String(req.query.promotion||"");try{const r=await fetch(WORKER+"/promotion-review/status?promotion="+encodeURIComponent(promotion),{headers});return res.status(r.status).send(await r.text())}catch(e){return res.status(502).json({ok:false,error:"Falha ao consultar análise"})}} if(route==="review-request"){if(req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});const headers={"Content-Type":"application/json"};if(req.headers.authorization)headers.Authorization=req.headers.authorization;try{const r=await fetch(WORKER+"/promotion-review/request",{method:"POST",headers,body:JSON.stringify(req.body||{})});return res.status(r.status).send(await r.text())}catch(e){return res.status(502).json({ok:false,error:"Falha ao registrar análise"})}}
 if(route==="admin-review-list"||route==="admin-review-update"){const method=route==="admin-review-list"?"GET":"POST";if(req.method!==method)return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});const headers={"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")};const path=route==="admin-review-list"?"/promotion-review/admin/list":"/promotion-review/admin/update";try{const r=await fetch(WORKER+path,{method,headers,body:method==="POST"?JSON.stringify(req.body||{}):undefined});return res.status(r.status).send(await r.text())}catch(e){return res.status(502).json({ok:false,error:"Falha ao consultar análises"})}}
 if(route==="sync"&&req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});
 if(["mine","eligibility"].includes(route)&&req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});
 const headers={"Content-Type":"application/json"};
 if(isAdmin)headers["x-clubpop-admin-cookie"]=String(req.headers.cookie||"");else if(req.headers.authorization)headers.Authorization=req.headers.authorization;
 const qs=new URLSearchParams();const promotion=String(req.query.promotion||req.body?.promotionId||"");if(promotion)qs.set("promotion",promotion);if(req.query.period)qs.set("period",String(req.query.period));if(req.query.number)qs.set("code",String(req.query.number));if(isAdmin&&!["admin-review-list","admin-review-update"].includes(route)&&!promotion)return res.status(400).json({ok:false,error:"Informe a promoção"});
 if(isAdmin&&!["admin-sync-batch","admin-generate-batch","admin-review","admin-early-close"].includes(route)&&req.method!=="GET")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});if(["admin-sync-batch","admin-generate-batch","admin-review"].includes(route)&&req.method!=="POST")return res.status(405).json({ok:false,error:"METODO_NAO_PERMITIDO"});const workerRoute=isAdmin?"/promotion-numbers/admin/"+route.slice(6):"/promotion-numbers/"+route;
 try{const r=await fetch(WORKER+workerRoute+(qs.size?"?"+qs:""),{method:req.method,headers,body:req.method==="POST"?JSON.stringify(req.body||{}):undefined});const text=await r.text();res.status(r.status);res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type",r.headers.get("content-type")||"application/json; charset=utf-8");return res.send(text)}
 catch(e){return res.status(502).json({ok:false,error:"Falha de comunicação com números da sorte",detail:String(e.message||e)})}
}
const BASE="https://conectawebhook.com.br";
function digits(v){return String(v||"").replace(/\D/g,"")}
async function parse(r){const t=await r.text();try{return t?JSON.parse(t):{}}catch{return {raw:t}}}
async function cw(path,opts={}){const key=process.env.CONECTAWEBHOOK_API_KEY;if(!key)throw Object.assign(new Error("CONECTAWEBHOOK_API_KEY não configurada no ambiente."),{status:503});const headers={"content-type":"application/json","API-KEY":key,...(opts.headers||{})};const r=await fetch(BASE+path,{...opts,headers});const data=await parse(r);if(!r.ok){const e=new Error(data.error_message||data.detail||("ConectaWebhook HTTP "+r.status));e.status=r.status;e.remote=data;throw e}return data}
// Each test send is recorded in the Central do WhatsApp (worker /admin/whatsapp-log; phone stored masked).
async function recordTest(req,ok,error,phone,flow){try{await fetch(WORKER+"/admin/whatsapp-log",{method:"POST",headers:{"Content-Type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify({ok,error,phone:digits(phone),flow:String(flow||"")})})}catch{}}
async function whatsappHandler(req,res){if(!adminValid(req))return res.status(401).json({ok:false,error:"Sessão administrativa inválida"});if(req.method!=="POST")return res.status(405).json({ok:false,error:"Método não permitido"});try{const b=req.body||{};if(b.action==="find"){const phone=digits(b.phone);if(phone.length<10)return res.status(400).json({ok:false,error:"Informe o telefone com DDD/DDI."});const subscriber=await cw("/subscriber/get_by_phone/"+encodeURIComponent(phone)+"/");return res.status(200).json({ok:true,subscriber})}if(b.action==="send"){let sid=String(b.subscriber_id||"").trim();const flow=Number(b.flow);if(!Number.isInteger(flow)||flow<=0)return res.status(400).json({ok:false,error:"Informe um ID de fluxo válido."});if(!sid){const phone=digits(b.phone);if(phone.length<10)return res.status(400).json({ok:false,error:"Informe o telefone ou Subscriber ID."});const sub=await cw("/subscriber/get_by_phone/"+encodeURIComponent(phone)+"/");sid=String(sub.id||"");}if(!sid)return res.status(404).json({ok:false,error:"Subscriber não encontrado."});const result=await cw("/subscriber/"+encodeURIComponent(sid)+"/send_flow/",{method:"POST",body:JSON.stringify({flow})});await recordTest(req,true,null,b.phone,flow);return res.status(200).json({ok:true,subscriber_id:sid,flow,result})}return res.status(400).json({ok:false,error:"Ação inválida."})}catch(e){if(req.body?.action==="send")await recordTest(req,false,e.message,req.body.phone,req.body.flow);return res.status(e.status||500).json({ok:false,error:e.message,remote:e.remote||undefined})}}
