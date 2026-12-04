import crypto from "node:crypto";
const OWNER="rvilelas1984",REPO="loja-pop",PATH="data/club-pop.json",DRAFT_PATH="data/club-pop-landing-draft.json",BRANCH="main";
const WORKER="https://club-pop-api.renato-vilelas-personal.workers.dev";
// Content saves are server-side API operations. GitHub writes remain only as legacy fallback until D1 content storage is activated.
const seed="{\n  \"version\": 1,\n  \"products\": [\n    {\n      \"id\": \"camisa-rosa-neon\",\n      \"name\": \"Camisa Poliamida - Rosa neon\",\n      \"category\": \"Roupas\",\n      \"price\": 69.9,\n      \"fitcoins\": 300,\n      \"discountPrice\": 49.9,\n      \"stock\": 15,\n      \"status\": \"Ativo\",\n      \"featured\": true,\n      \"imageUrl\": \"\",\n      \"description\": \"Camisa Bike Pop em poliamida, cor rosa neon.\"\n    },\n    {\n      \"id\": \"agua\",\n      \"name\": \"Água mineral\",\n      \"category\": \"Hidratação\",\n      \"price\": 5,\n      \"fitcoins\": 120,\n      \"discountPrice\": 3,\n      \"stock\": 50,\n      \"status\": \"Ativo\",\n      \"featured\": false,\n      \"imageUrl\": \"\",\n      \"description\": \"Água mineral.\"\n    }\n  ],\n  \"banners\": [],\n  \"benefits\": [],\n  \"missions\": {\n    \"presence\": {\n      \"active\": true,\n      \"title\": \"Missão Frequência\",\n      \"start\": \"2026-09-01\",\n      \"end\": \"2026-09-30\",\n      \"firstMilestone\": 8,\n      \"maxGoal\": 12,\n      \"rewards8\": [\n        \"Massagem • 10 minutos\",\n        \"Bioimpedância\"\n      ],\n      \"rewards12\": [\n        \"Massagem • 15 minutos\",\n        \"1 Aula Avulsa\"\n      ]\n    },\n    \"consistency\": {\n      \"active\": true,\n      \"title\": \"3 dias por semana\",\n      \"start\": \"2026-09-01\",\n      \"end\": \"2026-09-30\",\n      \"daysPerWeek\": 3,\n      \"weeks\": 4,\n      \"rewards\": [\n        \"Prêmio da Missão Constância\"\n      ]\n    }\n  }\n}";
function adminCookieValid(req){const key=process.env.ADMIN_KEY;if(!key)return false;const raw=String(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("clubpop_admin="));if(!raw)return false;const p=raw.slice("clubpop_admin=".length).split(".");let signed,exp,s;if(p.length===2){[exp,s]=p;signed=exp}else if(p.length===3){const [first,e,sig]=p;exp=e;s=sig;signed=first+"."+exp}else return false;if(!exp||!s||Number(exp)<Date.now())return false;const expected=crypto.createHmac("sha256",key).update(signed).digest("hex");try{return s.length===expected.length&&crypto.timingSafeEqual(Buffer.from(s),Buffer.from(expected))}catch{return false}}
function send(res,status,obj){res.status(status).setHeader("content-type","application/json; charset=utf-8");res.setHeader("cache-control","no-store");res.send(JSON.stringify(obj))}
async function gh(path,opt={}){const token=process.env.GITHUB_TOKEN;const h={"accept":"application/vnd.github+json","user-agent":"club-pop",...(opt.headers||{})};if(token)h.authorization="Bearer "+token;return fetch("https://api.github.com"+path,{...opt,headers:h})}
export default async function handler(req,res){
 if(req.method==="GET"){
  if(req.query?.draft==="1"){
   try{const r=await gh(`/repos/${OWNER}/${REPO}/contents/${DRAFT_PATH}?ref=${BRANCH}`);if(!r.ok)throw Error("draft unavailable");const j=await r.json();return send(res,200,JSON.parse(Buffer.from(j.content,"base64").toString("utf8")))}catch{return send(res,503,{error:"Rascunho indisponível."})}
  }
  try{const r=await fetch(WORKER+"/content-store",{cache:"no-store"});if(!r.ok)throw Error("D1 unavailable");const j=await r.json();if(!j.ok||!j.content)throw Error("Invalid D1 content");
   // Leitura pública (alunos): cache no CDN por 60s evita acionar a função a cada abertura de página. O admin continua sem cache.
   if(req.query?.pub==="1"){res.status(200).setHeader("content-type","application/json; charset=utf-8");res.setHeader("cache-control","public, max-age=0, s-maxage=60, stale-while-revalidate=300");return res.send(JSON.stringify(j.content))}
   return send(res,200,j.content)}catch{return send(res,503,{error:"Conteúdo indisponível. Tente novamente."})}
 }
 if(!["PUT","PATCH"].includes(req.method))return send(res,405,{error:"Método não permitido"});
 if(!adminCookieValid(req)&&(!process.env.ADMIN_KEY||req.headers["x-admin-key"]!==process.env.ADMIN_KEY))return send(res,401,{error:"Sessão administrativa inválida."});
 if(!process.env.GITHUB_TOKEN && !(req.method==="PATCH" && (typeof req.body==="string"?JSON.parse(req.body):req.body)?.section==="landingPageRebuild"))return send(res,503,{error:"GITHUB_TOKEN ainda não configurado no Vercel."});
 try{
  if(req.query?.draft==="1"){const body=typeof req.body==="string"?JSON.parse(req.body):req.body;if(!body||body.section!=="landingPage")return send(res,400,{error:"Rascunho inválido."});let sha;try{const cur=await gh(`/repos/${OWNER}/${REPO}/contents/${DRAFT_PATH}?ref=${BRANCH}`);if(cur.ok)sha=(await cur.json()).sha}catch{}const draftData={landingPageDraft:body.value};const payload={message:"Atualiza rascunho da Landing Page",content:Buffer.from(JSON.stringify(draftData,null,2)).toString("base64"),branch:BRANCH,...(sha?{sha}:{})};const wr=await gh(`/repos/${OWNER}/${REPO}/contents/${DRAFT_PATH}`,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});if(!wr.ok)throw new Error(await wr.text());return send(res,200,{ok:true,draft:true})}
  if(req.query?.publish==="1"){const dr=await gh(`/repos/${OWNER}/${REPO}/contents/${DRAFT_PATH}?ref=${BRANCH}`);if(!dr.ok)return send(res,404,{error:"Nenhum rascunho para publicar."});const dj=await dr.json(),draft=JSON.parse(Buffer.from(dj.content,"base64").toString("utf8")).landingPageDraft;req.body={section:"landingPage",value:draft};}

  const current=await fetch(WORKER+"/content-store",{cache:"no-store"});if(!current.ok)throw Error("Falha ao ler D1");const cj=await current.json();if(!cj.ok||!cj.content)throw Error("Conteúdo D1 inválido");
  const body=typeof req.body==="string"?JSON.parse(req.body):req.body;
  let next=body;
  if(req.method==="PATCH"){
   const allowed=new Set(["missionList","promotions","landingPage","landingPageV3","landingPageRebuild"]);
   if(!body||!allowed.has(body.section)||(!["landingPage","landingPageRebuild"].includes(body.section)&&!Array.isArray(body.value)))return send(res,400,{error:"Seção inválida para atualização."});
   const currentData=cj.content;
   if(body.section==="landingPageRebuild"){const v=body.value;const ids=["identity","carousel","hero","features","how","promotion","missions","partners","header","footer"];if(!v||v.version!==1||!Array.isArray(v.blocks)||v.blocks.length!==10||!ids.every(id=>v.blocks.some(b=>b.id===id&&b.fields&&typeof b.fields==="object"))||JSON.stringify(v).length>150000)return send(res,400,{error:"Landing inválida: confira os dez blocos."});next={...currentData,landingPageRebuild:{...v,publishedAt:new Date().toISOString()}};}else next={...currentData,[body.section]:body.value};
  }
  const wr=await fetch(WORKER+"/content-store",{method:"PUT",headers:{"content-type":"application/json","x-clubpop-admin-cookie":String(req.headers.cookie||"")},body:JSON.stringify(next)});
  const saved=await wr.json().catch(()=>({}));if(!wr.ok||!saved.ok)throw new Error(saved.error||"Falha ao salvar conteúdo no D1");
  return send(res,200,{ok:true,storage:"d1"});
 }catch(e){return send(res,500,{error:"Não foi possível salvar o conteúdo.",detail:String(e.message||e).slice(0,300)})}
}