// Ex-alunos: quem já teve contrato na EVO e hoje não tem nenhum ativo (nem na fila, nem trancado).
// A recepção escolhe quem recebe WhatsApp (texto, fluxo do ChatPro ou texto + fluxo) e acompanha a conversão:
// ex-aluno contatado que fecha um contrato novo depois do contato.
//
// Leituras no D1 (o plano tem limite mensal):
// - Abrir a página lê 1 linha (lista pronta em club_exstudent_cache) + os envios da unidade (tabela pequena).
// - A lista é remontada no máximo a cada 6 h, ou no botão "Atualizar lista": lê os contratos da unidade
//   (índice por unidade, ~12 mil linhas na Bike) e o cadastro só dos ex-alunos (chave primária).
// - A fila manda 2 mensagens por minuto; fila vazia = 1 leitura por minuto (índice status,id).
//   Cada envio confere os contratos daquele aluno pelo índice (unit,evo_member_id).

import {evoContacts} from './evo-contacts.mjs';
import {scopedRanking,linkedGymIds} from './conquest-events.mjs';
import {rankingBase as bikeBase} from './admin-bike-ranking.mjs';
import {rankingBase as gymBase} from './admin-gym-ranking.mjs';
export const EX_BATCH_LIMIT=200;
export const EX_PER_TICK=2;
export const EX_CACHE_MS=6*36e5;
const CACHE_V=8;
const MODES=['text','flow','both'];
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const day=v=>{const s=String(v||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:null};
export const spToday=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date(now));

let ready=false;
export function resetExStudentsForTests(){ready=false}
export async function setupExStudents(db){
 if(ready)return;
 await db.batch([
  db.prepare(`CREATE TABLE IF NOT EXISTS club_exstudent_sends(id INTEGER PRIMARY KEY AUTOINCREMENT,unit TEXT NOT NULL,batch_id TEXT NOT NULL,
   evo_member_id TEXT NOT NULL,name TEXT,phone TEXT,mode TEXT NOT NULL,text TEXT,flow_id INTEGER,flow_name TEXT,status TEXT NOT NULL,detail TEXT,spam_days INTEGER NOT NULL DEFAULT 0,
   actor TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,sent_at TEXT,converted_at TEXT,converted_contract TEXT)`),
  db.prepare('CREATE INDEX IF NOT EXISTS idx_exstudent_sends_status ON club_exstudent_sends(status,id)'),
  db.prepare('CREATE INDEX IF NOT EXISTS idx_exstudent_sends_member ON club_exstudent_sends(unit,evo_member_id)'),
  db.prepare('CREATE TABLE IF NOT EXISTS club_exstudent_cache(unit TEXT PRIMARY KEY,built_at INTEGER NOT NULL,data_json TEXT NOT NULL)')
 ]);
 ready=true;
}

// Datas: as colunas novas, ou o registro completo da EVO (contratos antigos só têm as datas lá).
const CONTRACT_SQL=`SELECT evo_member_id id,contract_key mm,membership_name name,lower(trim(coalesce(membership_status,''))) status,
 substr(coalesce(start_date,json_extract(raw_json,'$.membershipStart')),1,10) start,
 substr(coalesce(end_date,json_extract(raw_json,'$.membershipEnd')),1,10) end_day,
 substr(coalesce(nullif(cancel_date,''),json_extract(raw_json,'$.cancelDate')),1,10) cancel,
 substr(coalesce(sale_date,json_extract(raw_json,'$.saleDate')),1,10) sale
 FROM evo_member_contracts WHERE unit=?`;

// Contrato que ainda vale hoje: ativo dentro do prazo, na fila para começar ou trancado.
// Na dúvida, conta como vigente: a lista não pode trazer ninguém com contrato valendo.
// - na fila para começar ou trancado;
// - não cancelado e com fim hoje ou depois, seja qual for o código de status (a EVO usa "2" em contratos
//   de Wellhub/TotalPass ainda dentro do prazo);
// - ativo ("1") sem data de fim, ou que terminou há até 7 dias (renovação que ainda não sincronizou).
export const RENEWAL_GRACE_DAYS=7;
export function isCurrent(c,today){
 if(['in queue','suspended'].includes(c.status))return true;
 if(['canceled','cancelado','cancelled'].includes(c.status)||day(c.cancel)&&day(c.cancel)<=today)return false;
 const end=day(c.end_day);
 if(end&&end>=today)return true;
 if(!['1','active','ativo'].includes(c.status))return false;
 if(!end)return true;
 return Date.parse(today+'T12:00:00Z')-Date.parse(end+'T12:00:00Z')<=RENEWAL_GRACE_DAYS*864e5;
}
const endOf=c=>day(c.cancel)&&(!day(c.end_day)||day(c.cancel)<day(c.end_day))?day(c.cancel):day(c.end_day);

// Exatamente um celular válido no cadastro EVO (mesma regra das outras automações).
// Dois formatos no cadastro EVO guardado no D1:
// - lista de contatos [{contactType:'Cellphone',description:'(21) 9…'}] (cadastros sincronizados recentemente);
// - objeto {email, phone} (cadastros antigos, a maioria dos ex-alunos). O phone pode trazer mais de um número
//   separado por vírgula, normalmente o mesmo repetido com e sem o 55.
const normPhone=v=>{const d=String(v||'').replace(/\D/g,'');return d.length>=12&&d.startsWith('55')?d.slice(2):d};
export function mobileOf(contactsJson){
 const found=evoContacts(contactsJson).filter(x=>/cell|celular|mobile/i.test(String(x?.contactType||''))).map(x=>x.description);
 const phones=[...new Set(found.map(normPhone).filter(x=>/^\d{10,11}$/.test(x)))];
 return phones.length===1?phones[0]:null;
}
// CPF do cadastro, normalizado como no índice idx_evo_master_document_any (sem pontos e traço).
// Usado só para ligar a mesma pessoa entre Bike e Gym; nunca vai para a tela.
export function docOf(personalJson){let o={};try{o=JSON.parse(personalJson||'{}')}catch{}const d=String(o.document||'').trim().replace(/[.-]/g,'');return /^\d{11}$/.test(d)?d:null}
const OTHER={bike:'gym',gym:'bike'};
// CPFs de quem tem contrato valendo na outra unidade (contratos ou aluno atual na sincronização da EVO).
async function otherUnitActiveDocs(db,unit,today){
 const other=OTHER[unit],ids=new Set();
 const by=new Map();for(const c of await all(db,CONTRACT_SQL,other)){const k=String(c.id);if(!by.has(k))by.set(k,[]);by.get(k).push(c)}
 for(const [id,cs] of by)if(cs.some(c=>isCurrent(c,today)))ids.add(id);
 for(const r of await all(db,'SELECT evo_member_id id FROM evo_member_master WHERE unit=? AND is_current=1',other))ids.add(String(r.id));
 const list=[...ids],docs=new Set();
 for(let i=0;i<list.length;i+=90){const part=list.slice(i,i+90);for(const r of await all(db,`SELECT personal_json p FROM evo_member_master WHERE unit=? AND evo_member_id IN (${part.map(()=>'?').join(',')})`,other,...part)){const d=docOf(r.p);if(d)docs.add(d)}}
 return docs;
}
// Último acesso que a EVO guarda no cadastro (vale para qualquer época, também antes do histórico no D1).
export function lastAccessOf(accessJson){let o={};try{o=JSON.parse(accessJson||'{}')}catch{}const d=String(o.lastAccessDate||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(d)?d:null}
const fullName=p=>{let o={};try{o=JSON.parse(p||'{}')}catch{}return [o.firstName,o.lastName].map(x=>String(x||'').trim()).filter(Boolean).join(' ')||String(o.registerName||'').trim()};

// Primeiro contrato vendido no dia do contato ou depois. Com data de venda, só ela vale: uma venda feita
// antes do contato (mesmo que o contrato comece depois) não é conversão. Sem data de venda, vale o início.
// Troca de plano (ex.: Pix agendado → cartão): o contrato trocado fica cancelado e o novo vale. A data da
// conversão é a da primeira venda depois do contato; o nome é o do contrato que segue valendo.
export const cancelledContract=c=>['canceled','cancelado','cancelled'].includes(c.status)||!!day(c.cancel);
export function conversionOf(contracts,sentDay){
 if(!day(sentDay))return null;
 const after=contracts.map(c=>({c,at:day(c.sale)||day(c.start)})).filter(x=>x.at&&x.at>=sentDay).sort((a,b)=>a.at.localeCompare(b.at));
 if(!after.length)return null;
 const live=after.filter(x=>!cancelledContract(x.c)),pick=live.length?live[live.length-1]:after[0];
 return {at:after[0].at,contract:String(pick.c.name||'Contrato')};
}
// Venda cujo contrato (mesmo idMemberMembership) já foi cancelado na EVO conta como cancelada.
const markCancelledSales=(sales,contracts)=>{const gone=new Set(contracts.filter(c=>c.mm&&cancelledContract(c)).map(c=>String(c.mm)));
 return sales.map(v=>v.mm&&gone.has(String(v.mm))?{...v,status:'canceled'}:v)};

// Vendas de contrato da EVO já gravadas no D1 (sincronização de vendas): têm a data da venda e a data de início,
// inclusive de contrato que só começa no futuro (a sincronização de contratos só traz contratos ativos).
// Leitura pelo índice (unit, sale_date), só das vendas recentes. Nenhuma consulta à EVO.
export const SALES_LOOKBACK_DAYS=90;
const SALES_SQL=`SELECT evo_member_id id,id_member_membership mm,membership_name name,'' status,substr(start_date,1,10) start,NULL end_day,NULL cancel,substr(sale_date,1,10) sale
 FROM evo_member_contract_sales WHERE unit=? AND sale_date>=? AND removed=0 AND evo_member_id IS NOT NULL
 AND lower(membership_name) NOT LIKE '%adicional%'`; // contrato adicional (ex.: massagem) não é volta nem conversão
const salesSince=today=>new Date(Date.parse(today+'T12:00:00Z')-SALES_LOOKBACK_DAYS*864e5).toISOString().slice(0,10);
async function recentSales(db,unit,today,memberId=null){
 try{return await all(db,SALES_SQL+(memberId?' AND evo_member_id=?':''),unit,salesSince(today),...(memberId?[String(memberId)]:[]))}
 catch{return []} // tabela ainda não criada: segue só com os contratos
}
// Contrato vendido que começa hoje ou depois: a pessoa já voltou (contrato na fila).
export const startsLater=(sale,today)=>!!day(sale.start)&&day(sale.start)>=today;

// Monta a lista da unidade e marca as conversões dos contatos já feitos.
// Estrelas do Hall (1 estrela = 1 presença) de uma lista de alunos, pela mesma conta do ranking, em blocos de 90.
// Gym: os IDs ligados (evo_member_id <-> gym_client_id) entram juntos, como no Hall.
export async function starsOf(db,unit,ids){
 const out=new Map(),base=unit==='gym'?gymBase:bikeBase;
 for(let i=0;i<ids.length;i+=90){
  const part=ids.slice(i,i+90),scope=unit==='gym'?[...await linkedGymIds(db,part)]:part;
  for(const r of (await db.prepare(scopedRanking(base,unit)+'SELECT evo_member_id,stars FROM totals').bind(JSON.stringify(scope)).all()).results||[]){
   const k=String(r.evo_member_id),n=Math.max(0,Number(r.stars)||0);if(n>(out.get(k)||0))out.set(k,n);
  }
 }
 return out;
}
export async function buildExStudents(db,unit,now=Date.now()){
 await setupExStudents(db);
 const today=spToday(now),contracts=await all(db,CONTRACT_SQL,unit),by=new Map();
 // Cadastros antigos unidos a outro (duplicados resolvidos) não entram: o cadastro principal representa a pessoa.
 const merged=new Set((await all(db,'SELECT legacy_evo_member_id id FROM evo_member_identity_aliases WHERE unit=?',unit).catch(()=>[])).map(x=>String(x.id)));
 for(const c of contracts){const k=String(c.id);if(!by.has(k))by.set(k,[]);by.get(k).push(c)}
 const sales=markCancelledSales(await recentSales(db,unit,today),contracts),salesBy=new Map(),queued=new Set();
 for(const v of sales){const k=String(v.id);if(!salesBy.has(k))salesBy.set(k,[]);salesBy.get(k).push(v);if(startsLater(v,today)&&!cancelledContract(v))queued.add(k)}
 const ex=[];
 for(const [id,cs] of by){
  if(cs.some(c=>isCurrent(c,today))||merged.has(id)||queued.has(id))continue;
  const past=cs.filter(c=>endOf(c)&&endOf(c)<=today);if(!past.length)continue;
  const last=past.sort((a,b)=>endOf(b).localeCompare(endOf(a)))[0];
  ex.push({id,contract:String(last.name||'Contrato'),end:endOf(last),cancelled:!!day(last.cancel)&&last.cancel<=(day(last.end_day)||'9999')||last.status==='canceled',contracts:cs.length});
 }
 // Cadastro só dos ex-alunos, pela chave primária (unit, evo_member_id), em blocos.
 const people=new Map();
 for(let i=0;i<ex.length;i+=90){
  const ids=ex.slice(i,i+90).map(x=>x.id);
  for(const r of await all(db,`SELECT evo_member_id id,is_current cur,personal_json p,contacts_json c,access_json a FROM evo_member_master WHERE unit=? AND evo_member_id IN (${ids.map(()=>'?').join(',')})`,unit,...ids))people.set(String(r.id),{name:fullName(r.p),phone:mobileOf(r.c),current:Number(r.cur)===1,doc:docOf(r.p),access:lastAccessOf(r.a)});
 }
 // is_current=1 = a sincronização de alunos da EVO diz que a pessoa é aluna hoje: fica de fora.
 // Contrato valendo na outra unidade (mesmo CPF): também fica de fora.
 const otherDocs=await otherUnitActiveDocs(db,unit,today);
 const kept=ex.filter(x=>people.has(x.id)&&!people.get(x.id).current&&!(people.get(x.id).doc&&otherDocs.has(people.get(x.id).doc)));
 // Presenças = as mesmas estrelas do Hall (histórico + presenças + ajuste manual), lidas só para os ex-alunos.
 const stars=await starsOf(db,unit,kept.map(x=>String(x.id)));
 const students=kept.map(x=>{const p=people.get(x.id);return {...x,name:p.name||'Aluno '+x.id,phone:p.phone,visits:stars.get(String(x.id))||0,lastSeen:p.access||null}});
 // Conversões: contato enviado + contrato novo depois do contato. Fica gravado no envio.
 const sent=await all(db,"SELECT id,evo_member_id,sent_at,converted_at,converted_contract FROM club_exstudent_sends WHERE unit=? AND status='sent'",unit);
 const marks=[];
 for(const s of sent){
  const k=String(s.evo_member_id),conv=conversionOf([...(by.get(k)||[]),...(salesBy.get(k)||[])],String(s.sent_at||'').slice(0,10));
  if(conv&&(conv.at!==s.converted_at||conv.contract.slice(0,120)!==s.converted_contract))marks.push(db.prepare('UPDATE club_exstudent_sends SET converted_at=?,converted_contract=? WHERE id=?').bind(conv.at,conv.contract.slice(0,120),s.id));
  // Marcada antes por engano (ex.: venda anterior ao contato): desmarca.
  else if(!conv&&s.converted_at)marks.push(db.prepare('UPDATE club_exstudent_sends SET converted_at=NULL,converted_contract=NULL WHERE id=?').bind(s.id));
 }
 if(marks.length)await db.batch(marks);
 const data={v:CACHE_V,students,today,contractsRead:contracts.length};
 await db.prepare('INSERT INTO club_exstudent_cache(unit,built_at,data_json) VALUES(?,?,?) ON CONFLICT(unit) DO UPDATE SET built_at=excluded.built_at,data_json=excluded.data_json').bind(unit,now,JSON.stringify(data)).run();
 return {...data,builtAt:now};
}

export async function exStudentsView(db,unit,{refresh=false}={},now=Date.now()){
 await setupExStudents(db);
 let cache=await db.prepare('SELECT built_at,data_json FROM club_exstudent_cache WHERE unit=?').bind(unit).first();
 let data;
 const old=cache&&JSON.parse(cache.data_json);
 if(refresh||!old||old.v!==CACHE_V||now-Number(cache.built_at)>EX_CACHE_MS)data=await buildExStudents(db,unit,now);
 else{data=old;data.builtAt=Number(cache.built_at)}
 const sends=await all(db,"SELECT id,evo_member_id member,name,mode,flow_name flowName,status,detail,created_at createdAt,sent_at sentAt,converted_at convertedAt,converted_contract convertedContract FROM club_exstudent_sends WHERE unit=? ORDER BY id DESC LIMIT 3000",unit);
 const last=new Map();for(const s of sends)if(s.status==='sent'&&!last.has(s.member))last.set(s.member,s.sentAt);
 const queued=new Set(sends.filter(s=>['queued','sending'].includes(s.status)).map(s=>s.member));
 return {ok:true,unit,today:data.today,builtAt:data.builtAt,
  students:data.students.map(s=>({id:s.id,name:s.name,contract:s.contract,end:s.end,cancelled:s.cancelled,visits:s.visits||0,lastSeen:s.lastSeen||null,hasPhone:!!s.phone,phoneEnd:s.phone?s.phone.slice(-4):null,lastSent:last.get(s.id)||null,queued:queued.has(s.id)})),
  queue:{queued:sends.filter(s=>s.status==='queued').length,sending:sends.filter(s=>s.status==='sending').length},
  sends:sends.map(({detail,...s})=>({...s,detail:s.status==='sent'?null:detail}))};
}

// Texto com {nome} → primeiro nome do aluno.
export function fillText(text,name){const first=String(name||'').trim().split(/\s+/)[0]||'';return String(text||'').replace(/\{nome\}/gi,first)}

export async function exStudentsAction(db,unit,b,who,now=Date.now()){
 await setupExStudents(db);
 const action=String(b.action||''),at=new Date(now).toISOString();
 if(action==='send'){
  if(b.confirm!==true)throw Error('CONFIRMACAO_OBRIGATORIA');
  const ids=[...new Set((Array.isArray(b.ids)?b.ids:[]).map(String))];
  if(!ids.length||ids.some(x=>!/^\d{1,15}$/.test(x)))throw Error('ALUNOS_INVALIDOS');
  if(ids.length>EX_BATCH_LIMIT)throw Error('LIMITE_200_POR_ENVIO');
  const mode=String(b.mode||'');if(!MODES.includes(mode))throw Error('MODO_INVALIDO');
  const text=String(b.text||'').trim(),flow=Number(b.flowId)||0;
  if(mode!=='flow'&&(!text||text.length>1500))throw Error('TEXTO_OBRIGATORIO');
  if(mode!=='text'&&!(Number.isSafeInteger(flow)&&flow>0))throw Error('FLUXO_OBRIGATORIO');
  const days=Math.min(90,Math.max(0,Math.floor(Number(b.days??7))||0));
  const view=await exStudentsView(db,unit,{},now),by=new Map(view.students.map(s=>[s.id,s]));
  const since=new Date(now-days*864e5).toISOString();
  const ok=ids.filter(id=>{const s=by.get(id);return s&&s.hasPhone&&!s.queued&&!(days&&s.lastSent&&s.lastSent>=since)});
  if(!ok.length)return {ok:true,queued:0,skipped:ids.length};
  const batch='ex-'+at.replace(/\D/g,'').slice(0,12)+'-'+crypto.randomUUID().slice(0,6);
  await db.batch(ok.map(id=>db.prepare("INSERT INTO club_exstudent_sends(unit,batch_id,evo_member_id,name,mode,text,flow_id,flow_name,status,spam_days,actor,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'queued',?,?,?,?)")
   .bind(unit,batch,id,by.get(id).name,mode,mode==='flow'?null:text,mode==='text'?null:flow,mode==='text'?null:String(b.flowName||'').slice(0,120)||null,days,String(who).slice(0,120),at,at)));
  return {ok:true,queued:ok.length,skipped:ids.length-ok.length};
 }
 if(action==='cancel-queue'){
  const r=await db.prepare("UPDATE club_exstudent_sends SET status='cancelled',detail='CANCELADO_PELA_RECEPCAO',updated_at=? WHERE unit=? AND status='queued'").bind(at,unit).run();
  return {ok:true,cancelled:Number(r.meta?.changes)||0};
 }
 throw Error('ACAO_INVALIDA');
}

// Confere de novo um aluno da fila logo antes do envio (o contrato pode ter mudado desde a lista).
export async function exStudentCheck(db,unit,memberId,now=Date.now()){
 const today=spToday(now);
 const cs=await all(db,CONTRACT_SQL+' AND evo_member_id=?',unit,String(memberId));
 if(cs.some(c=>isCurrent(c,today)))return {reason:'VOLTOU_A_SER_ALUNO'};
 if(markCancelledSales(await recentSales(db,unit,today,memberId),cs).some(v=>startsLater(v,today)&&!cancelledContract(v)))return {reason:'VOLTOU_A_SER_ALUNO'};
 const m=await db.prepare('SELECT is_current cur,personal_json p,contacts_json c FROM evo_member_master WHERE unit=? AND evo_member_id=?').bind(unit,String(memberId)).first();
 if(!m)return {reason:'CADASTRO_NAO_ENCONTRADO'};
 if(Number(m.cur)===1)return {reason:'VOLTOU_A_SER_ALUNO'};
 // Outra unidade: mesmo CPF pelo índice de documento, depois os contratos dessa pessoa pelo índice (unit,evo_member_id).
 const doc=docOf(m.p);
 if(doc){
  const other=OTHER[unit];
  for(const o of await all(db,"SELECT evo_member_id id,is_current cur FROM evo_member_master WHERE replace(replace(trim(json_extract(personal_json,'$.document')),'.',''),'-','')=? AND unit=?",doc,other)){
   if(Number(o.cur)===1||(await all(db,CONTRACT_SQL+' AND evo_member_id=?',other,String(o.id))).some(c=>isCurrent(c,today)))return {reason:'ALUNO_NA_OUTRA_UNIDADE'};
  }
 }
 const phone=mobileOf(m.c);if(!phone)return {reason:'SEM_CELULAR'};
 return {phone,name:fullName(m.p)};
}

// Cron (1x por minuto): envia até EX_PER_TICK mensagens da fila.
// send({phone,name,text,flow,unit,member}) faz o envio no ChatPro (texto, fluxo ou os dois).
export async function exStudentsTick(db,send,now=Date.now()){
 await setupExStudents(db);
 await db.prepare("UPDATE club_exstudent_sends SET status='uncertain',detail='EXECUCAO_INTERROMPIDA_CONFERIR_CHATPRO' WHERE status='sending' AND updated_at<?").bind(new Date(now-600000).toISOString()).run();
 let sent=0;
 for(let tries=0;tries<EX_PER_TICK+3&&sent<EX_PER_TICK;tries++){
  const row=await db.prepare("SELECT * FROM club_exstudent_sends WHERE status='queued' ORDER BY id LIMIT 1").first();if(!row)break;
  const at=new Date(now).toISOString();
  const claim=await db.prepare("UPDATE club_exstudent_sends SET status='sending',updated_at=? WHERE id=? AND status='queued'").bind(at,row.id).run();if(!claim.meta?.changes)continue;
  const set=(status,detail,extra='')=>db.prepare(`UPDATE club_exstudent_sends SET status=?,detail=?,updated_at=?${extra} WHERE id=?`).bind(status,detail,new Date().toISOString(),row.id);
  let check;try{check=await exStudentCheck(db,row.unit,row.evo_member_id,now)}catch(e){await set('failed',String(e.message||'FALHA_VERIFICACAO').slice(0,200)).run();continue}
  if(check.reason){await set('skipped',check.reason).run();continue}
  // Antispam: outro envio desta página para o mesmo aluno nos últimos N dias.
  const days=Number(row.spam_days)||0;
  if(days){const prev=await db.prepare("SELECT id FROM club_exstudent_sends WHERE unit=? AND evo_member_id=? AND status='sent' AND sent_at>=? LIMIT 1").bind(row.unit,row.evo_member_id,new Date(now-days*864e5).toISOString()).first();if(prev){await set('skipped','RECEBEU_MENSAGEM_RECENTE').run();continue}}
  await db.prepare('UPDATE club_exstudent_sends SET phone=? WHERE id=?').bind(check.phone,row.id).run();
  try{
   await send({unit:row.unit,member:row.evo_member_id,phone:check.phone,name:check.name||row.name,text:row.mode==='flow'?null:fillText(row.text,check.name||row.name),flow:row.mode==='text'?null:Number(row.flow_id)});
   await db.prepare("UPDATE club_exstudent_sends SET status='sent',detail=NULL,sent_at=?,updated_at=? WHERE id=?").bind(at,new Date().toISOString(),row.id).run();sent++;
  }catch(e){await set('failed',String(e.message||'FALHA_CHATPRO').slice(0,200)).run()}
 }
 return sent;
}
