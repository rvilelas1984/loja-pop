// Service purchases from EVO Sales API. Unlike the service catalog, these rows are linked to a member.
import {syncSchedule,nextSyncRun} from './new-students-journey.mjs';
const saoPauloDay=(d=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(d);
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const dateOK=s=>/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(s||''))&&!Number.isNaN(Date.parse(s+'T12:00:00Z'));
export async function ensureServiceSalesTables(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS evo_member_service_sales(unit TEXT NOT NULL,id_sale TEXT NOT NULL,id_sale_item TEXT NOT NULL,evo_member_id TEXT,id_prospect TEXT,id_service TEXT,service_name TEXT NOT NULL,sale_date TEXT,quantity INTEGER NOT NULL DEFAULT 1,removed INTEGER NOT NULL DEFAULT 0,raw_json TEXT,synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,id_sale,id_sale_item))").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_member_service_sales ON evo_member_service_sales(unit,evo_member_id,sale_date)").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_member_service_sales_date ON evo_member_service_sales(unit,sale_date)").run();
 // Itens de contrato vendidos (mesma consulta /api/v2/sales, sem chamada extra à EVO): data da venda separada do início do contrato.
 await db.prepare("CREATE TABLE IF NOT EXISTS evo_member_contract_sales(unit TEXT NOT NULL,id_sale TEXT NOT NULL,id_sale_item TEXT NOT NULL,evo_member_id TEXT,id_membership TEXT,id_member_membership TEXT,membership_name TEXT NOT NULL,sale_date TEXT,start_date TEXT,sale_value REAL,removed INTEGER NOT NULL DEFAULT 0,raw_json TEXT,synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,id_sale,id_sale_item))").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_member_contract_sales ON evo_member_contract_sales(unit,sale_date)").run();
 // Produtos vendidos (água, acessórios…), também da mesma consulta de vendas.
 await db.prepare("CREATE TABLE IF NOT EXISTS evo_member_product_sales(unit TEXT NOT NULL,id_sale TEXT NOT NULL,id_sale_item TEXT NOT NULL,evo_member_id TEXT,id_product TEXT,product_name TEXT NOT NULL,sale_date TEXT,quantity INTEGER NOT NULL DEFAULT 1,sale_value REAL,removed INTEGER NOT NULL DEFAULT 0,raw_json TEXT,synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,id_sale,id_sale_item))").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_member_product_sales ON evo_member_product_sales(unit,sale_date)").run();
 // Recebimentos (parcelas/pagamentos) de cada venda: forma de pagamento, valor bruto, valor líquido e data de recebimento.
 await db.prepare("CREATE TABLE IF NOT EXISTS evo_sale_receivables(unit TEXT NOT NULL,id_receivable TEXT NOT NULL,id_sale TEXT,evo_member_id TEXT,description TEXT,amount REAL,amount_paid REAL,payment_type TEXT,due_date TEXT,receiving_date TEXT,installment INTEGER,total_installments INTEGER,canceled INTEGER NOT NULL DEFAULT 0,sale_removed INTEGER NOT NULL DEFAULT 0,raw_json TEXT,synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(unit,id_receivable))").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_sale_receivables_sale ON evo_sale_receivables(unit,id_sale)").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS evo_service_sales_sync_runs(id TEXT PRIMARY KEY,unit TEXT NOT NULL,date_from TEXT NOT NULL,date_to TEXT NOT NULL,next_skip INTEGER NOT NULL DEFAULT 0,requests INTEGER NOT NULL DEFAULT 0,saved INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'pending',error TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
}
// Normaliza um recebível da EVO (a EVO escreve "ammount"). Sem id não dá para guardar sem duplicar.
export function receivableRow(r){
 const id=String(r?.idReceivable??r?.id??'');if(!id||id==='0')return null;
 const n=v=>{const x=Number(v);return Number.isFinite(x)?Math.round(x*100)/100:null},d=v=>v?String(v).slice(0,19):null;
 const type=String(r.paymentType?.name??r.paymentType??r.paymentMethod?.name??r.paymentMethod??'').trim().slice(0,60)||null;
 return {id,description:String(r.description||'').slice(0,250)||null,amount:n(r.ammount??r.amount),paid:n(r.ammountPaid??r.amountPaid),type,due:d(r.dueDate),receiving:d(r.receivingDate),installment:Number(r.currentInstallment)||null,total:Number(r.totalInstallments)||null,canceled:r.canceled||r.cancellationDate?1:0};
}
export async function serviceSalesPage(env,getEvoConfig,{unit,from,to,skip=0,runId}){
 if(!['bike','gym'].includes(unit)||!dateOK(from)||!dateOK(to)||from>to||skip<0||!Number.isInteger(skip)||skip>100000)return {ok:false,error:'PARAMETROS_INVALIDOS'};
 await ensureServiceSalesTables(env.DB);
 const cfg=await getEvoConfig(env,unit);
 const qs=new URLSearchParams({dateSaleStart:from,dateSaleEnd:to,take:'100',skip:String(skip),showReceivables:'true',onlyMembership:'false'});
 const url='https://evo-integracao-api.w12app.com.br/api/v2/sales?'+qs;
 const response=await fetch(url,{headers:{Authorization:'Basic '+btoa(cfg.dns+':'+cfg.token),Accept:'application/json'},signal:AbortSignal.timeout(25000),cache:'no-store'});
 try{await env.DB.prepare("INSERT INTO evo_request_log(unit,purpose,method,endpoint,status,ok) VALUES(?,'service_sales_sync','GET','/api/v2/sales',?,?)").bind(unit,response.status,response.ok?1:0).run()}catch{}
 if(!response.ok)throw Error('EVO_HTTP_'+response.status);
 const payload=await response.json();
 const sales=Array.isArray(payload)?payload:Array.isArray(payload?.items)?payload.items:Array.isArray(payload?.data)?payload.data:Array.isArray(payload?.results)?payload.results:Array.isArray(payload?.sales)?payload.sales:Array.isArray(payload?.data?.items)?payload.data.items:null;
 if(!sales||sales.length>100)throw Error('FORMATO_VENDAS_EVO_INESPERADO');
 let saved=0,ignored=0,contracts=0,receivables=0,products=0;
 for(const sale of sales){
   const idSale=String(sale.idSale||'');if(!idSale){ignored++;continue}
   const items=Array.isArray(sale.saleItens)?sale.saleItens:Array.isArray(sale.saleItems)?sale.saleItems:[];
   const member=String(sale.idMember||sale.member?.idMember||'')||null,saleDate=String(sale.saleDate||'').slice(0,19),removed=sale.removed?1:0;
   // A EVO tira da venda a cobrança estornada (ou trocada) em vez de marcá-la: a que sumiu vira cancelada.
   if(Array.isArray(sale.receivables)){const ids=sale.receivables.map(x=>receivableRow(x)?.id);
     if(ids.every(Boolean))await env.DB.prepare("UPDATE evo_sale_receivables SET canceled=1,synced_at=CURRENT_TIMESTAMP WHERE unit=? AND id_sale=? AND canceled=0"+(ids.length?" AND id_receivable NOT IN ("+ids.map(()=>'?').join(',')+")":"")).bind(unit,idSale,...ids).run();}
   for(const r of Array.isArray(sale.receivables)?sale.receivables:[]){const row=receivableRow(r);if(!row)continue;
     await env.DB.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,evo_member_id,description,amount,amount_paid,payment_type,due_date,receiving_date,installment,total_installments,canceled,sale_removed,raw_json,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(unit,id_receivable) DO UPDATE SET id_sale=excluded.id_sale,evo_member_id=excluded.evo_member_id,description=excluded.description,amount=excluded.amount,amount_paid=excluded.amount_paid,payment_type=excluded.payment_type,due_date=excluded.due_date,receiving_date=excluded.receiving_date,installment=excluded.installment,total_installments=excluded.total_installments,canceled=excluded.canceled,sale_removed=excluded.sale_removed,raw_json=excluded.raw_json,synced_at=CURRENT_TIMESTAMP").bind(unit,row.id,idSale,member,row.description,row.amount,row.paid,row.type,row.due,row.receiving,row.installment,row.total,row.canceled,removed,JSON.stringify(r).slice(0,4000)).run();receivables++}
   for(let i=0;i<items.length;i++){
     const item=items[i],serviceId=String(item.idService||''),itemId=String(item.idSaleItem||'index-'+i),membershipId=String(item.idMembership||'');
     if((!serviceId||serviceId==='0')&&membershipId&&membershipId!=='0'){
       await env.DB.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,id_membership,id_member_membership,membership_name,sale_date,start_date,sale_value,removed,raw_json,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(unit,id_sale,id_sale_item) DO UPDATE SET evo_member_id=excluded.evo_member_id,id_membership=excluded.id_membership,id_member_membership=excluded.id_member_membership,membership_name=excluded.membership_name,sale_date=excluded.sale_date,start_date=excluded.start_date,sale_value=excluded.sale_value,removed=excluded.removed,raw_json=excluded.raw_json,synced_at=CURRENT_TIMESTAMP").bind(unit,idSale,itemId,member,membershipId,String(item.idMemberMembership||'')||null,String(item.item||item.description||'Contrato EVO').replace(/^Contrato\s*-\s*/i,'').trim().slice(0,250),saleDate,String(item.membershipStartDate||'').slice(0,19)||null,Number(item.saleValue??item.itemValue??0)||0,removed,JSON.stringify({saleId:idSale,item}).slice(0,10000)).run();contracts++;continue}
     const productId=String(item.idProduct||'');
     if((!serviceId||serviceId==='0')&&productId&&productId!=='0'){
       await env.DB.prepare("INSERT INTO evo_member_product_sales(unit,id_sale,id_sale_item,evo_member_id,id_product,product_name,sale_date,quantity,sale_value,removed,raw_json,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(unit,id_sale,id_sale_item) DO UPDATE SET evo_member_id=excluded.evo_member_id,id_product=excluded.id_product,product_name=excluded.product_name,sale_date=excluded.sale_date,quantity=excluded.quantity,sale_value=excluded.sale_value,removed=excluded.removed,raw_json=excluded.raw_json,synced_at=CURRENT_TIMESTAMP").bind(unit,idSale,itemId,member,productId,String(item.item||item.description||'Produto EVO').replace(/^Produto\s*-\s*/i,'').trim().slice(0,250),saleDate,Number(item.quantity||1),Number(item.saleValue??item.itemValue??0)||0,removed,JSON.stringify({saleId:idSale,item}).slice(0,10000)).run();products++;continue}
     if(!serviceId||serviceId==='0')continue;
     await env.DB.prepare("INSERT INTO evo_member_service_sales(unit,id_sale,id_sale_item,evo_member_id,id_prospect,id_service,service_name,sale_date,quantity,removed,raw_json,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(unit,id_sale,id_sale_item) DO UPDATE SET evo_member_id=excluded.evo_member_id,id_prospect=excluded.id_prospect,id_service=excluded.id_service,service_name=excluded.service_name,sale_date=excluded.sale_date,quantity=excluded.quantity,removed=excluded.removed,raw_json=excluded.raw_json,synced_at=CURRENT_TIMESTAMP").bind(unit,idSale,itemId,member,String(sale.idProspect||'')||null,serviceId,String(item.item||item.description||'Serviço EVO').slice(0,250),String(sale.saleDate||'').slice(0,19),Number(item.quantity||1),sale.removed?1:0,JSON.stringify({saleId:idSale,item}).slice(0,10000)).run();saved++;
   }
 }
 const nextSkip=skip+sales.length,done=sales.length<100;
 if(runId){await env.DB.prepare("INSERT INTO evo_service_sales_sync_runs(id,unit,date_from,date_to,next_skip,requests,saved,status,updated_at) VALUES(?,?,?,?,?,1,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET next_skip=excluded.next_skip,requests=requests+1,saved=saved+excluded.saved,status=excluded.status,error=NULL,updated_at=CURRENT_TIMESTAMP").bind(runId,unit,from,to,nextSkip,saved,done?'done':'running').run()}
 return {ok:true,unit,from,to,skip,nextSkip,pageSize:100,received:sales.length,saved,contracts,receivables,products,ignored,done};
}
export async function serviceSalesAdmin(request,env,url,getEvoConfig){
 const unit=String(url.searchParams.get('unit')||'bike');
 if(!['bike','gym'].includes(unit))return json({ok:false,error:'UNIDADE_INVALIDA'},400);
 await ensureServiceSalesTables(env.DB);
 if(request.method==='GET'){
  const today=saoPauloDay();
  const [last,summary,schedule,lastDone,running,rows,from,runs]=await Promise.all([
   env.DB.prepare("SELECT * FROM evo_service_sales_sync_runs WHERE unit=? ORDER BY updated_at DESC LIMIT 1").bind(unit).first(),
   env.DB.prepare("SELECT COUNT(*) items,COUNT(DISTINCT evo_member_id) members,MAX(synced_at) last_sync FROM evo_member_service_sales WHERE unit=?").bind(unit).first(),
   env.DB.prepare("SELECT times_json FROM evo_sync_schedules WHERE unit=? AND kind='service_sales'").bind(unit).first(),
   env.DB.prepare("SELECT id,date_from,date_to,updated_at FROM evo_service_sales_sync_runs WHERE unit=? AND status='done' ORDER BY updated_at DESC LIMIT 1").bind(unit).first(),
   env.DB.prepare("SELECT id,date_from,date_to,updated_at FROM evo_service_sales_sync_runs WHERE unit=? AND status='running' AND updated_at>=datetime('now','-15 minutes') ORDER BY updated_at DESC LIMIT 1").bind(unit).first(),
   env.DB.prepare("SELECT kind,times_json FROM evo_sync_schedules WHERE unit=? AND kind LIKE 'service_sales%'").bind(unit).all().then(r=>r.results||[]),
   incrementalStart(env.DB,unit,today),
   // Histórico linha a linha na Central de Automação (mesmo padrão das outras sincronizações).
   env.DB.prepare("SELECT id,status,date_from,date_to,saved,requests,next_skip,error,updated_at FROM evo_service_sales_sync_runs WHERE unit=? ORDER BY updated_at DESC LIMIT 12").bind(unit).all().then(r=>r.results||[])
  ]);
  // "Executar agora": the same window the scheduled run would read (last finished day up to today).
  return json({ok:true,unit,last,runs,summary,schedule:schedule?JSON.parse(schedule.times_json):[],today,window:{from,to:today},lastDone,running,next:nextSyncRun(syncSchedule(rows,'service_sales'))});
 }
 const b=await request.json().catch(()=>({}));
 if(b.action==='schedule')return json({ok:false,error:'CONFIGURAR_EM_HORARIOS_PADRAO'},400);
 if(b.action!=='page')return json({ok:false,error:'ACAO_INVALIDA'},400);
 const from=String(b.from||''),to=String(b.to||''),skip=Number(b.skip||0);
 if(!dateOK(from)||!dateOK(to)||from>to||Math.round((Date.parse(to)-Date.parse(from))/86400000)>31)return json({ok:false,error:'PERIODO_INVALIDO_MAX_32_DIAS'},400);
 const runId=String(b.runId||('manual-'+unit+'-'+from+'-'+to)).slice(0,120);
 try{return json(await serviceSalesPage(env,getEvoConfig,{unit,from,to,skip,runId}))}
 catch(e){await env.DB.prepare("INSERT INTO evo_service_sales_sync_runs(id,unit,date_from,date_to,status,error) VALUES(?,?,?,?,'failed',?) ON CONFLICT(id) DO UPDATE SET status='failed',error=excluded.error,updated_at=CURRENT_TIMESTAMP").bind(runId,unit,from,to,String(e.message||e).slice(0,400)).run();return json({ok:false,error:String(e.message||e)},502)}
}
// Janela incremental: começa no último dia já concluído (automático ou manual), sem repetir dias já lidos.
// Cobre fins de semana e dias sem execução; no máximo 7 dias para trás; sem histórico, ontem.
// Pagamentos feitos depois chegam pela varredura de contratos ativos, sem consulta extra de vendas.
export async function incrementalStart(db,unit,day){
 const dayMs=Date.parse(day+'T12:00:00Z'),iso=ms=>new Date(ms).toISOString().slice(0,10),floor=iso(dayMs-6*864e5);
 const last=await db.prepare("SELECT MAX(date_to) d FROM evo_service_sales_sync_runs WHERE unit=? AND status='done' AND date_to<=?").bind(unit,day).first();
 const d=dateOK(last?.d)?last.d:iso(dayMs-864e5);
 return d<floor?floor:d;
}
export const SALES_PAGES_PER_RUN=5;
export async function scheduledServiceSales(env,getEvoConfig){
 await ensureServiceSalesTables(env.DB);
 const schedules=(await env.DB.prepare("SELECT unit,times_json FROM evo_sync_schedules WHERE kind='service_sales'").all()).results||[];
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const parts=Object.fromEntries(fmt.formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
 const minute=parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute,day=minute.slice(0,10);
 const dow=new Date(day+'T12:00:00Z').getUTCDay();
 for(const s of schedules){
  let times=[],days=[1,2,3,4,5,6],groups=[];try{times=JSON.parse(s.times_json||'[]')}catch{}
  const config=(await env.DB.prepare("SELECT kind,times_json FROM evo_sync_schedules WHERE unit=? AND kind IN ('service_sales_days','service_sales_combinations')").bind(s.unit).all()).results||[];
  for(const row of config){try{if(row.kind.endsWith('_days'))days=JSON.parse(row.times_json);else groups=JSON.parse(row.times_json)}catch{}}
  const due=groups.length?groups.some(g=>g.days.includes(dow)&&g.times.includes(minute.slice(11,16))):days.includes(dow)&&times.includes(minute.slice(11,16));
  if(!due)continue;
  const id='auto-'+s.unit+'-'+minute;
  const existing=await env.DB.prepare("SELECT id FROM evo_service_sales_sync_runs WHERE id=?").bind(id).first();if(existing)continue;
  const pending=await env.DB.prepare("SELECT id,date_from,date_to,next_skip FROM evo_service_sales_sync_runs WHERE unit=? AND id LIKE 'auto-%' AND status='running' ORDER BY updated_at LIMIT 1").bind(s.unit).first();
  const runId=pending?.id||id,from=pending?.date_from||await incrementalStart(env.DB,s.unit,day),to=pending?.date_to||day,skip=Number(pending?.next_skip||0);
  if(!pending)await env.DB.prepare("INSERT INTO evo_service_sales_sync_runs(id,unit,date_from,date_to,status) VALUES(?,?,?,?,'running')").bind(runId,s.unit,from,to).run();
  // Até SALES_PAGES_PER_RUN páginas de 100 vendas por horário (antes era 1: um dia com mais de 100 vendas
  // só terminava no horário seguinte). São as mesmas consultas à EVO, feitas de uma vez.
  try{let at=skip;for(let page=0;page<SALES_PAGES_PER_RUN;page++){const r=await serviceSalesPage(env,getEvoConfig,{unit:s.unit,from,to,skip:at,runId});if(!r?.ok||r.done)break;at=r.nextSkip}}
  catch(e){await env.DB.prepare("UPDATE evo_service_sales_sync_runs SET status='failed',error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(String(e.message||e).slice(0,400),runId).run()}
 }
}
