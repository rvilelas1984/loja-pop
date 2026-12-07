import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {aggregatorConversions,aggregatorOrigin,isOwnPlan,salesDashboard,salesUnits,validateRange,isAggregator,receiptKind,payStatus,contractName,paymentType,receivedOf,paidOf} from '../lib/sales-dashboard.mjs';
import {receivableRow,ensureServiceSalesTables,serviceSalesPage,incrementalStart} from '../lib/service-sales-sync.mjs';

// Adaptador mínimo com a mesma interface do D1 (prepare/bind/all/run) sobre SQLite em memória.
export function d1(sqlite){return {prepare(sql){let args=[];const st={bind(...a){args=a;return st},async all(){return {results:sqlite.prepare(sql).all(...args)}},async run(){sqlite.prepare(sql).run(...args);return {meta:{}}},async first(){return sqlite.prepare(sql).get(...args)??null}};return st}}}

export function seed(){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE evo_member_contracts(unit TEXT,evo_member_id TEXT,contract_key TEXT,id_membership TEXT,id_member_membership TEXT,category_id TEXT,membership_name TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT,sale_date TEXT,is_additional INTEGER,raw_json TEXT,source_run_id TEXT,synced_at TEXT);
  CREATE TABLE evo_member_service_sales(unit TEXT,id_sale TEXT,id_sale_item TEXT,evo_member_id TEXT,id_prospect TEXT,id_service TEXT,service_name TEXT,sale_date TEXT,quantity INTEGER,removed INTEGER,raw_json TEXT,synced_at TEXT);
  CREATE TABLE evo_member_contract_sales(unit TEXT,id_sale TEXT,id_sale_item TEXT,evo_member_id TEXT,id_membership TEXT,id_member_membership TEXT,membership_name TEXT,sale_date TEXT,start_date TEXT,sale_value REAL,removed INTEGER DEFAULT 0,raw_json TEXT,synced_at TEXT,PRIMARY KEY(unit,id_sale,id_sale_item));
  CREATE TABLE evo_sale_receivables(unit TEXT,id_receivable TEXT,id_sale TEXT,evo_member_id TEXT,description TEXT,amount REAL,amount_paid REAL,payment_type TEXT,due_date TEXT,receiving_date TEXT,installment INTEGER,total_installments INTEGER,canceled INTEGER DEFAULT 0,sale_removed INTEGER DEFAULT 0,raw_json TEXT,synced_at TEXT,PRIMARY KEY(unit,id_receivable));
  CREATE TABLE evo_member_product_sales(unit TEXT,id_sale TEXT,id_sale_item TEXT,evo_member_id TEXT,id_product TEXT,product_name TEXT,sale_date TEXT,quantity INTEGER DEFAULT 1,sale_value REAL,removed INTEGER DEFAULT 0,raw_json TEXT,synced_at TEXT,PRIMARY KEY(unit,id_sale,id_sale_item));
  CREATE TABLE evo_students(unit TEXT,evo_member_id TEXT,display_name TEXT,membership_status TEXT,fitcoins REAL,is_current INTEGER,last_run TEXT,updated_at TEXT);`);
  const c=db.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,category_id,membership_name,membership_status,end_date,sale_date,raw_json,synced_at) VALUES(?,?,?,?,?,?,?,?,?,'2026-12-05 08:45:57')");
  c.run('bike','1','k1',null,'Plano recorrente 12 aulas','1','2099-01-01','2026-12-02T00:00:00',JSON.stringify({saleValue:216,name:'Ana Rodrigues',receivables:[
    {idReceivable:6001,ammount:108,ammountPaid:104.5,paymentType:{name:'CartaoCredito'},receivingDate:'2026-12-03T00:00:00',canceled:false},
    {idReceivable:6002,ammount:108,ammountPaid:104.5,paymentType:{name:'CartaoCredito'},receivingDate:'2099-01-03T00:00:00',canceled:false},
    {idReceivable:6003,ammount:216,paymentType:{name:'Pix'},dueDate:'2026-12-02T00:00:00',canceled:true}]}));
  // Mesma venda 901 também no espelho de vendas: não pode contar duas vezes (nem o recebível 5001).
  c.run('bike','8','k6',null,'Pop Pass','1','2099-01-01','2026-12-04T00:00:00',JSON.stringify({idSale:901,saleValue:300,name:'Fernanda Alves',receivables:[{idReceivable:5001,ammount:300,ammountPaid:300,paymentType:{name:'Pix'},receivingDate:'2026-12-04T00:00:00'}]}));
  c.run('gym','2','k2',null,'Plano recorrente 12 aulas','1','2099-01-01','2026-12-03T00:00:00',JSON.stringify({saleValue:168,name:'Bruno Lima'}));
  c.run('bike','3','k3','5','TOTALPASS','1','2099-01-01','2026-12-01T00:00:00',JSON.stringify({saleValue:0,name:'Carla'}));
  c.run('bike','4','k4',null,'Plano recorrente 8 aulas','expired','2026-11-01','2026-10-01T00:00:00',JSON.stringify({saleValue:169.9,name:'Diego'}));
  c.run('gym','5','k5',null,'Plano recorrente 8 aulas','1','2026-11-30','2026-11-01T00:00:00',JSON.stringify({saleValue:128}));
  const s=db.prepare("INSERT INTO evo_member_service_sales(unit,id_sale,id_sale_item,evo_member_id,service_name,sale_date,quantity,removed,raw_json,synced_at) VALUES(?,?,?,?,?,?,1,?,?,'2026-12-05 02:15:55')");
  s.run('bike','10','1','1','Aula Avulsa','2026-12-04T21:16:01',0,JSON.stringify({item:{saleValue:20}}));
  s.run('bike','11','1',null,'Experimental horário Livre','2026-12-04T10:00:00',0,JSON.stringify({item:{saleValue:25}}));
  s.run('bike','12','1','1','Aula Avulsa','2026-12-04T11:00:00',1,JSON.stringify({item:{saleValue:99}}));
  const v=db.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,id_membership,membership_name,sale_date,start_date,sale_value,removed,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,'2026-12-05 10:00:00')");
  // Vendido hoje, ainda não pago, começa em 05/01 (caso “vendemos hoje, início 05/01”).
  v.run('bike','900','1','7','55','Plano recorrente 8 aulas','2026-12-05T10:00:00','2027-01-05T00:00:00',169.9,0);
  v.run('bike','901','1','8','56','Pop Pass','2026-12-04T09:00:00','2026-12-05T00:00:00',300,0);
  v.run('bike','902','1','7','55','Plano recorrente 8 aulas','2026-12-05T11:00:00',null,169.9,1);
  const rv=db.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,evo_member_id,amount,amount_paid,payment_type,due_date,receiving_date,canceled,sale_removed,synced_at) VALUES(?,?,?,?,?,?,?,?,?,?,0,'2026-12-05 10:00:00')");
  rv.run('bike','5000','900','7',169.9,null,'SaldoDevedor','2027-01-05T00:00:00',null,0);
  rv.run('bike','5001','901','8',300,300,'Pix','2026-12-04T00:00:00','2026-12-04T00:00:00',0);
  rv.run('bike','5002','901','8',50,null,'Pix','2026-12-04T00:00:00',null,1);
  db.prepare("INSERT INTO evo_students(unit,evo_member_id,display_name,is_current) VALUES('bike','7','Joana Luz',1)").run();
  db.prepare("INSERT INTO evo_students(unit,evo_member_id,display_name,is_current) VALUES('bike','1','Ana R.',1)").run();
  return db;
}

test('unit rule: bike only bike, gym only gym, club sums both',async()=>{
  const db=d1(seed());
  const bike=await salesDashboard(db,{units:['bike'],from:'2026-12-01',to:'2026-12-05'});
  assert.deepEqual([...new Set(bike.contracts.map(x=>x.u))],['bike']);
  const gym=await salesDashboard(db,{units:['gym'],from:'2026-12-01',to:'2026-12-05'});
  assert.deepEqual(gym.contracts.map(x=>[x.n,x.v]),[['Plano recorrente 12 aulas',168]]);
  assert.equal(gym.services.length,0);
  const club=await salesDashboard(db,{units:['bike','gym'],from:'2026-12-01',to:'2026-12-05'});
  const sum=xs=>xs.reduce((a,x)=>a+x.v,0);
  assert.equal(sum(club.contracts),sum(bike.contracts)+sum(gym.contracts));
  assert.equal(club.evoRequestsMade,0);
});

test('contracts carry value, member name and aggregator flag; period is respected',async()=>{
  const r=await salesDashboard(d1(seed()),{units:['bike','gym'],from:'2026-12-01',to:'2026-12-05'});
  assert.equal(r.contracts.length,5);
  const ana=r.contracts.find(x=>x.m==='Ana Rodrigues');assert.equal(ana.v,216);assert.equal(ana.agg,0);
  assert.equal(r.contracts.find(x=>x.n==='TOTALPASS').agg,1);
});

test('services: removed sales ignored, value from saleValue, prospects without name',async()=>{
  const r=await salesDashboard(d1(seed()),{units:['bike'],from:'2026-12-04',to:'2026-12-04'});
  assert.equal(r.services.length,2);
  assert.equal(r.services.reduce((a,x)=>a+x.v,0),45);
  assert.equal(r.services.find(x=>x.n==='Aula Avulsa').m,'Ana R.');
  assert.equal(r.services.find(x=>x.n.startsWith('Experimental')).m,'');
});

test('active contracts: only status active and not ended, grouped by unit and name',async()=>{
  const r=await salesDashboard(d1(seed()),{units:['bike','gym'],from:'2026-12-01',to:'2026-12-05'});
  const key=r.active.map(a=>a.u+':'+a.n+':'+a.c).sort();
  assert.deepEqual(key,['bike:Plano recorrente 12 aulas:1','bike:Pop Pass:1','bike:TOTALPASS:1','gym:Plano recorrente 12 aulas:1']);
  assert.ok(r.coverage.servico.bike.since==='2026-12-04'&&!r.coverage.servico.gym);
});

test('unit permission and period validation',()=>{
  assert.deepEqual(salesUnits('club',['bike']),{units:['bike']});
  assert.deepEqual(salesUnits('gym',['bike']),{error:'UNIDADE_NAO_AUTORIZADA'});
  assert.deepEqual(salesUnits('xpto',[]),{error:'UNIDADE_INVALIDA'});
  assert.equal(validateRange('2026-12-05','2026-12-01'),'PERIODO_INVALIDO');
  assert.equal(validateRange('2024-01-01','2026-12-01'),'PERIODO_MAXIMO_800_DIAS');
  assert.equal(validateRange('2026-11-01','2026-12-05'),null);
  assert.equal(isAggregator('4','x'),true);assert.equal(isAggregator(null,'WELLHUB (GYMPASS)'),true);assert.equal(isAggregator(null,'Contrato especial Agregadores (Gympass)'),false);
});

test('menu lists Vendas under Financeiro and page uses the admin shell and real route',()=>{
  const common=fs.readFileSync(new URL('../admin-common.js',import.meta.url),'utf8'),page=fs.readFileSync(new URL('../admin-vendas.html',import.meta.url),'utf8');
  assert.match(common,/\["Financeiro",\[\["Vendas","\/admin-vendas\.html"\]/);
  assert.match(page,/<script src="\/admin-common\.js"><\/script>/);
  assert.match(page,/\/api\/admin-auth\?route=vendas&/);
  assert.doesNotMatch(page,/Math\.random|rnd\(\)/);
});

test('PDF report uses the current filters and the shared jsPDF loader',()=>{
  const page=fs.readFileSync(new URL('../admin-vendas.html',import.meta.url),'utf8');
  assert.match(page,/id="pdfBtn"/);
  assert.match(page,/jspdf@2\.5\.2\/dist\/jspdf\.umd\.min\.js/);
  // O relatório usa os mesmos filtros da tela: período, unidade, nome e agregadores.
  assert.match(page,/function stats\(kind,r\)\{\n  const all=SALES\.filter\(s=>s\.kind===kind&&okUnit\(s\)&&okQ\(s\)&&okAgg\(s\)\)/);
  const fn=page.slice(page.indexOf('async function makePdf'),page.indexOf("document.getElementById('pdfBtn')"));
  for(const used of ['range()',"stats('contrato',r)","stats('servico',r)",'activeRows()','doc.save(fn)'])assert.ok(fn.includes(used),used);
});

test('summary PDF keeps only the filtered sales: no comparison, active contracts or student list',()=>{
  const page=fs.readFileSync(new URL('../admin-vendas.html',import.meta.url),'utf8');
  assert.match(page,/id="pdfSumBtn"[^>]*>PDF resumido</);
  assert.match(page,/id="pdfBtn"[^>]*>PDF completo</);
  assert.match(page,/getElementById\('pdfSumBtn'\)\.addEventListener\('click',e=>makePdf\(e\.currentTarget,'resumo'\)\)/);
  const fn=page.slice(page.indexOf('async function makePdf'),page.indexOf("document.getElementById('pdfBtn')"));
  assert.match(fn,/detail=!sum&&/);
  assert.match(fn,/if\(!sum\)\{const A=activeRows\(\);/);
  assert.match(fn,/\.\.\.\(sum\?\[\]:\[\['Comparado com'/);
  assert.match(fn,/\(sum\?'-resumo':''\)\+'\.pdf'/);
});

test('contract sales count on the sale date, carry the start date and payment status, no duplicates',async()=>{
  const r=await salesDashboard(d1(seed()),{units:['bike'],from:'2026-12-04',to:'2026-12-05'});
  const joana=r.contracts.find(x=>x.m==='Joana Luz');
  assert.deepEqual([joana.n,joana.d.slice(0,10),joana.s,joana.v,joana.p],['Plano recorrente 8 aulas','2026-12-05','2027-01-05',169.9,'pendente']);
  const pop=r.contracts.filter(x=>x.n==='Pop Pass');
  assert.equal(pop.length,1);assert.equal(pop[0].p,'pago');assert.equal(pop[0].m,'Fernanda Alves');
  assert.equal(r.contracts.filter(x=>x.d.startsWith('2026-12-05')).length,1,'venda removida não conta');
});

test('receipts are separate from sales: received, scheduled card installments and open balances',async()=>{
  const db=d1(seed());
  const dez=await salesDashboard(db,{units:['bike','gym'],from:'2026-12-01',to:'2026-12-31'});
  const ids=dez.receipts.map(x=>x.k+':'+x.v+':'+x.d.slice(0,10)).sort();
  // 6001 cartão recebido 03/12; 5001 Pix 04/12 só uma vez; cancelados fora; a venda de hoje (início 05/01) não entra em dezembro.
  assert.deepEqual(ids,['recebido:108:2026-12-03','recebido:300:2026-12-04']);
  assert.equal(dez.receipts.find(x=>x.v===108).l,104.5);
  const jan=await salesDashboard(db,{units:['bike'],from:'2027-01-01',to:'2027-01-31'});
  assert.deepEqual(jan.receipts.map(x=>x.k+':'+x.v+':'+x.m),['aberto:169.9:Joana Luz']);
  // Próximos recebimentos não dependem do período escolhido (janela à frente de hoje).
  const hoje=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());
  assert.ok(dez.upcoming.every(x=>x.d.slice(0,10)>hoje&&x.d.slice(0,10)<=dez.upcomingUntil));
  assert.equal(receiptKind({pt:'CartaoCredito',d:'2099-01-03'},'2026-12-05'),'agendado');
  assert.equal(receiptKind({pt:'CreditoVenda',d:'2026-12-01'},'2026-12-05'),'credito');
  assert.equal(receiptKind({pt:'SaldoDevedor',v:0},'2026-12-05'),null);
  assert.equal(payStatus([{pt:'Pix',v:100},{pt:'SaldoDevedor',v:50}]),'parcial');
  assert.equal(payStatus([]),null);
});

test('sales sync stores contract items and receivables from the same EVO page',async()=>{
  const sql=new DatabaseSync(':memory:');
  sql.exec("CREATE TABLE evo_request_log(unit TEXT,purpose TEXT,method TEXT,endpoint TEXT,status INTEGER,ok INTEGER)");
  const env={DB:d1(sql)};await ensureServiceSalesTables(env.DB);
  const page=[{idSale:900,idMember:7,saleDate:'2026-12-05T10:00:00',removed:false,
    saleItens:[{idSaleItem:1,item:'Plano recorrente 8 aulas',idMembership:55,idMemberMembership:77,membershipStartDate:'2027-01-05T00:00:00',saleValue:169.9},{idSaleItem:2,item:'Aula Avulsa',idService:9,saleValue:20,quantity:1},{idSaleItem:3,item:'Água 500ml',idProduct:31,saleValue:5,quantity:2}],
    receivables:[{idReceivable:5000,ammount:169.9,ammountPaid:0,paymentType:{name:'SaldoDevedor'},dueDate:'2027-01-05T00:00:00',canceled:false}]}];
  const urls=[];const real=globalThis.fetch;globalThis.fetch=async u=>{urls.push(String(u));return new Response(JSON.stringify(page),{status:200})};
  try{
    const out=await serviceSalesPage(env,async()=>({dns:'x',token:'y'}),{unit:'bike',from:'2026-12-05',to:'2026-12-05'});
    assert.equal(urls.length,1,'uma única chamada à EVO');assert.match(urls[0],/showReceivables=true/);
    assert.deepEqual([out.saved,out.contracts,out.receivables,out.products],[1,1,1,1]);
    assert.deepEqual({...sql.prepare('SELECT product_name n,quantity q,sale_value v FROM evo_member_product_sales').get()},{n:'Água 500ml',q:2,v:5});
    assert.deepEqual({...sql.prepare('SELECT membership_name n,start_date s,sale_value v FROM evo_member_contract_sales').get()},{n:'Plano recorrente 8 aulas',s:'2027-01-05T00:00:00',v:169.9});
    assert.deepEqual({...sql.prepare('SELECT payment_type t,amount a,due_date d FROM evo_sale_receivables').get()},{t:'SaldoDevedor',a:169.9,d:'2027-01-05T00:00:00'});
  }finally{globalThis.fetch=real}
  assert.equal(receivableRow({ammount:1}),null);
  assert.equal(receivableRow({idReceivable:1,cancellationDate:'2026-12-01'}).canceled,1);
});

test('session-based sale names group with the contract name',()=>{
  assert.equal(contractName('Plano recorrente 8 aulas (8 sessões)'),'Plano recorrente 8 aulas');
  assert.equal(contractName('Contrato adicional Massagem  (1 sessões)'),'Contrato adicional Massagem');
  assert.equal(contractName('Aula Avulsa ( Período matutino) (1 sessões)'),'Aula Avulsa (Período matutino)');
  assert.equal(contractName('Pacote 8 Aulas (Parceiro)'),'Pacote 8 Aulas (Parceiro)');
});

test('manual import waits and retries when EVO answers 429',()=>{
  const page=fs.readFileSync(new URL('../admin-automacao.html',import.meta.url),'utf8');
  assert.match(page,/if\(!\/429\/\.test\(e\.message\)\|\|tries>=5\)throw e/);
});

test('aggregator payouts (EVO payment type 15) get a name and receipts show what they refer to',async()=>{
  assert.equal(paymentType('15'),'RepasseAgregador');assert.equal(paymentType('Pix'),'Pix');
  const sql=seed();
  sql.prepare("INSERT INTO evo_member_service_sales(unit,id_sale,id_sale_item,service_name,sale_date,quantity,removed,raw_json) VALUES('bike','950','1','Repasse Totalpass','2026-11-20T09:00:00',1,0,'{}')").run();
  sql.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,amount,amount_paid,payment_type,due_date,receiving_date,canceled,sale_removed,synced_at) VALUES('bike','7000','950',17.3,NULL,'15','2026-11-21T09:33:22','2026-11-21T09:33:22',0,0,'2026-12-05')").run();
  const r=await salesDashboard(d1(sql),{units:['bike'],from:'2026-11-21',to:'2026-11-21'});
  assert.deepEqual(r.receipts.map(x=>[x.pt,x.k,x.v,x.n]),[['RepasseAgregador','recebido',17.3,'Repasse Totalpass']]);
  const dez=await salesDashboard(d1(sql),{units:['bike'],from:'2026-12-04',to:'2026-12-04'});
  assert.equal(dez.receipts.find(x=>x.v===300).n,'Pop Pass');
});

test('zero-value add-on contracts (e.g. bundled massage) do not count as contract sales',async()=>{
  const sql=seed();
  sql.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,membership_name,sale_date,sale_value,removed,raw_json) VALUES('bike','900','2','7','Contrato adicional Massagem  (1 sessões)','2026-12-05T10:00:00',0,0,?)").run(JSON.stringify({item:{additionalType:'Fixed'}}));
  sql.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,membership_name,sale_date,sale_value,removed,raw_json) VALUES('bike','903','1','7','Experimental Manhã (1 sessões)','2026-12-05T08:00:00',0,0,?)").run(JSON.stringify({item:{additionalType:null}}));
  sql.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,membership_name,membership_status,end_date,sale_date,is_additional,raw_json) VALUES('bike','9','k9','Contrato adicional Massagem','1','2099-01-01','2026-12-03T00:00:00',1,?)").run(JSON.stringify({saleValue:0,idSale:777}));
  sql.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,membership_name,membership_status,end_date,sale_date,is_additional,raw_json) VALUES('bike','10','k10','Contrato adicional Massagem ','1','2099-01-01','2026-12-03T00:00:00',0,?)").run(JSON.stringify({saleValue:0,idSale:778}));
  const r=await salesDashboard(d1(sql),{units:['bike'],from:'2026-12-01',to:'2026-12-05'});
  assert.ok(!r.contracts.some(x=>x.n.startsWith('Contrato adicional')));
  assert.ok(r.contracts.some(x=>x.n==='Experimental Manhã'),'contrato de R$ 0 que não é adicional continua');
});

test('scheduled sales sync reads only days not yet covered (weekends included, max 7 days back)',async()=>{
  const sql=new DatabaseSync(':memory:');const db=d1(sql);await ensureServiceSalesTables(db);
  assert.equal(await incrementalStart(db,'bike','2026-12-07'),'2026-12-06','sem histórico: ontem');
  const run=sql.prepare("INSERT INTO evo_service_sales_sync_runs(id,unit,date_from,date_to,status) VALUES(?,?,?,?,?)");
  run.run('auto-bike-fri','bike','2026-12-03','2026-12-04','done');
  run.run('auto-gym-x','gym','2026-12-06','2026-12-07','done');
  run.run('auto-bike-fail','bike','2026-12-05','2026-12-07','failed');
  assert.equal(await incrementalStart(db,'bike','2026-12-07'),'2026-12-04','segunda pega sexta, sábado e domingo');
  run.run('auto-bike-mon','bike','2026-12-04','2026-12-07','done');
  assert.equal(await incrementalStart(db,'bike','2026-12-07'),'2026-12-07','segunda execução do dia: só hoje');
  assert.equal(await incrementalStart(db,'bike','2026-12-30'),'2026-12-24','limite de 7 dias');
});

test('payment status follows the active contract when it was read after the sale (paid later)',async()=>{
  const sql=seed();
  // Venda 900 (Joana) estava a pagar no espelho de vendas; depois o contrato ativo foi lido já pago.
  sql.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,membership_name,membership_status,end_date,sale_date,raw_json,synced_at) VALUES('bike','7','k900','Plano recorrente 8 aulas','1','2099-01-01','2026-12-05T10:00:00',?,'2026-12-06 12:00:00')").run(JSON.stringify({idSale:900,saleValue:169.9,receivables:[{idReceivable:5000,ammount:0,paymentType:{name:'SaldoDevedor'},receivingDate:'2026-12-06T00:00:00'},{idReceivable:5100,ammount:169.9,ammountPaid:169.9,paymentType:{name:'Pix'},receivingDate:'2026-12-06T00:00:00'}]}));
  const r=await salesDashboard(d1(sql),{units:['bike'],from:'2026-12-05',to:'2026-12-05'});
  assert.equal(r.contracts.find(x=>x.m==='Joana Luz').p,'pago');
});

test('each sold item shows how much of it was already received (until today)',async()=>{
  const sql=seed();
  // Venda 904: pacote 264 em 2 parcelas de cartão, uma já recebida e outra futura; junto um serviço de 36.
  sql.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,membership_name,sale_date,sale_value,removed,raw_json) VALUES('bike','904','1','8','Pacote 12 Aulas','2026-12-03T10:00:00',264,0,'{}')").run();
  sql.prepare("INSERT INTO evo_member_service_sales(unit,id_sale,id_sale_item,evo_member_id,service_name,sale_date,quantity,removed,raw_json) VALUES('bike','904','2','8','Aula Avulsa','2026-12-03T10:00:00',1,0,?)").run(JSON.stringify({item:{saleValue:36}}));
  const rv=sql.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,amount,amount_paid,payment_type,due_date,receiving_date,canceled,sale_removed,synced_at) VALUES('bike',?,'904',150,145,'CartaoCredito',?,?,0,0,'2026-12-05')");
  rv.run('8001','2026-12-03T00:00:00','2026-12-04T00:00:00');rv.run('8002','2099-01-03T00:00:00','2099-01-03T00:00:00');
  const r=await salesDashboard(d1(sql),{units:['bike'],from:'2026-12-01',to:'2026-12-05'});
  const pac=r.contracts.find(x=>x.n==='Pacote 12 Aulas'),svc=r.services.find(x=>x.m==='Fernanda Alves'||x.n==='Aula Avulsa'&&x.d.startsWith('2026-12-03'));
  assert.equal(pac.r,132);assert.equal(svc.r,18,'150 recebidos divididos 264/36');
  assert.equal(r.contracts.find(x=>x.m==='Joana Luz').r,0,'saldo devedor não é recebido');
  assert.equal(r.contracts.find(x=>x.n==='Pop Pass').r,300);
  assert.equal(receivedOf([{pt:'CreditoVenda',v:10,d:'2026-12-01'},{pt:'Pix',v:5,d:'2026-12-01'}],'2026-12-05'),5);
  // Pago: inclui a parcela de cartão que ainda vai cair; saldo devedor não conta.
  assert.equal(pac.pg,264);assert.equal(svc.pg,36,'300 pagos divididos 264/36');
  assert.equal(r.contracts.find(x=>x.m==='Joana Luz').pg,0,'saldo devedor não é pago');
  assert.equal(paidOf([{pt:'SaldoDevedor',v:50},{pt:'CartaoCredito',v:100,d:'2099-01-01'},{pt:'CreditoVenda',v:10}]),110);
});

test('product sales are listed apart and receipts point to the product',async()=>{
  const sql=seed();
  sql.prepare("INSERT INTO evo_member_product_sales(unit,id_sale,id_sale_item,evo_member_id,product_name,sale_date,quantity,sale_value,removed) VALUES('bike','960','1','1','Água 500ml','2026-12-04T18:00:00',2,10,0)").run();
  sql.prepare("INSERT INTO evo_member_product_sales(unit,id_sale,id_sale_item,product_name,sale_date,quantity,sale_value,removed) VALUES('bike','961','1','Gel','2026-12-04T18:00:00',1,8,1)").run();
  sql.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,amount,amount_paid,payment_type,due_date,receiving_date,canceled,sale_removed,synced_at) VALUES('bike','9001','960',10,10,'Dinheiro','2026-12-04T18:00:00','2026-12-04T18:00:00',0,0,'2026-12-05')").run();
  const r=await salesDashboard(d1(sql),{units:['bike'],from:'2026-12-04',to:'2026-12-04'});
  assert.deepEqual(r.products.map(x=>[x.n,x.q,x.v,x.r,x.m]),[['Água 500ml',2,10,10,'Ana R.']]);
  assert.equal(r.receipts.find(x=>x.v===10&&x.pt==='Dinheiro').n,'Água 500ml');
  assert.ok(!r.services.some(x=>x.n==='Água 500ml'));
});

test('Pix agendado (status open, sem recebimento) não conta como pago nem recebido',async()=>{
  const {isUnpaid}=await import('../lib/sales-dashboard.mjs');
  const pix=d=>({pt:'Pix',v:169.9,d,st:'open',rd:null});
  const list=[pix('2026-12-07'),pix('2027-01-07')];
  assert.equal(isUnpaid(list[0]),true);
  assert.equal(receiptKind(list[0],'2026-12-06'),'previsto');
  assert.equal(receiptKind(list[0],'2026-12-08'),'aberto');
  assert.equal(paidOf(list),0);
  assert.equal(receivedOf(list,'2027-02-01'),0);
  assert.equal(payStatus(list),'pendente');
  // Pago: a EVO muda para received e preenche a data de recebimento.
  const paid={pt:'Pix',v:169.9,d:'2026-12-07T10:00:00',st:'received',rd:'2026-12-07T10:00:00'};
  assert.equal(receiptKind(paid,'2026-12-08'),'recebido');
  assert.equal(payStatus([paid,list[1]]),'parcial');
  // Espelho de contratos (sem status): Pix sem data de recebimento ainda não foi pago; cartão segue como aprovado.
  assert.equal(isUnpaid({pt:'Pix',v:10,rd:null}),true);
  assert.equal(isUnpaid({pt:'CartaoCredito',v:10,rd:null}),false);
  assert.equal(isUnpaid({pt:'Pix',v:10}),false);
});

test('estorno: a cobrança que a EVO tira da venda vira cancelada e a venda sai dos totais',async()=>{
  const sql=seed();sql.exec("CREATE TABLE evo_request_log(unit TEXT,purpose TEXT,method TEXT,endpoint TEXT,status INTEGER,ok INTEGER)");
  const env={DB:d1(sql)};await ensureServiceSalesTables(env.DB);
  // Renovação automática paga no cartão, e uma venda com duas cobranças (uma delas trocada depois).
  sql.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,id_membership,membership_name,sale_date,start_date,sale_value,removed,synced_at) VALUES('bike','960','1','7','55','Plano recorrente 8 aulas','2026-12-05T00:00:00','2026-12-06T00:00:00',169.9,0,'2026-12-05 10:00:00')").run();
  sql.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,evo_member_id,amount,amount_paid,payment_type,due_date,receiving_date,canceled,sale_removed,synced_at) VALUES('bike','8000','960','7',169.9,165.3,'CartaoCredito','2027-01-04T00:00:00','2027-01-04T00:00:00',0,0,'2026-12-05 10:00:00')").run();
  const before=await salesDashboard(d1(sql),{units:['bike'],from:'2026-12-05',to:'2026-12-05'});
  assert.equal(before.contracts.filter(x=>x.d.startsWith('2026-12-05T00')).length,1);
  const page=[{idSale:960,idMember:7,saleDate:'2026-12-05T00:00:00',removed:false,saleItens:[{idSaleItem:1,item:'Plano recorrente 8 aulas',idMembership:55,saleValue:169.9}],receivables:[]},
    {idSale:901,idMember:8,saleDate:'2026-12-04T09:00:00',removed:false,saleItens:[{idSaleItem:1,item:'Pop Pass',idMembership:56,saleValue:300}],receivables:[{idReceivable:5001,ammount:300,ammountPaid:300,paymentType:{name:'Pix'},receivingDate:'2026-12-04T00:00:00'}]}];
  const real=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify(page),{status:200});
  try{await serviceSalesPage(env,async()=>({dns:'x',token:'y'}),{unit:'bike',from:'2026-12-04',to:'2026-12-05'})}finally{globalThis.fetch=real}
  assert.equal(sql.prepare("SELECT canceled c FROM evo_sale_receivables WHERE id_receivable='8000'").get().c,1);
  assert.equal(sql.prepare("SELECT canceled c FROM evo_sale_receivables WHERE id_receivable='5001'").get().c,0);
  const after=await salesDashboard(d1(sql),{units:['bike'],from:'2026-12-04',to:'2026-12-05'});
  assert.equal(after.contracts.some(x=>x.d.startsWith('2026-12-05T00')),false);
  assert.deepEqual(after.reversed.map(x=>[x.k,x.n,x.v,x.m]),[['contrato','Plano recorrente 8 aulas',169.9,'Joana Luz']]);
  assert.equal(after.upcoming.some(x=>x.v===169.9&&x.pt==='CartaoCredito'),false);
  assert.ok(after.contracts.some(x=>x.n==='Pop Pass'),'venda com cobrança válida continua');
  // Sale with no receivables ever (zero value) is not treated as reversed.
  assert.equal(after.reversed.length,1);
});

test('previsão de cobranças recorrentes: próxima cobrança da EVO, cancelamento agendado e estorno',async()=>{
  const {renewalForecast,addMonths}=await import('../lib/sales-dashboard.mjs');
  assert.equal(addMonths('2026-01-31',1),'2026-02-28');assert.equal(addMonths('2026-12-08',1),'2027-01-08');
  const sql=seed();
  sql.exec("CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,memberships_json TEXT)");
  const ms=(id,name,list)=>sql.prepare("INSERT INTO evo_member_master VALUES('bike',?,1,?,?)").run(id,JSON.stringify({firstName:name,lastName:'Teste'}),JSON.stringify(list));
  const c=(o)=>({idMemberMembership:1,name:'Plano recorrente 8 aulas',membershipStatus:'active',valueNextMonth:169.9,nextCharge:null,cancelDateOn:null,cancelDate:null,flAdditionalMembership:false,...o});
  // Próxima cobrança em 20/12 e depois 20/01.
  ms('31','Ana',[c({idMemberMembership:11,nextCharge:'2026-12-20T00:00:00'}),c({idMemberMembership:12,name:'Contrato adicional Massagem',valueNextMonth:0,nextCharge:'2026-12-20T00:00:00',flAdditionalMembership:true})]);
  // Mudou de plano: recorrente com cancelamento agendado para 28/12 (cobrança seria 29/12); Pop Pass no cartão começa em janeiro, cobra em 04/02.
  ms('32','Bia',[c({idMemberMembership:21,nextCharge:'2026-12-29T00:00:00',cancelDateOn:'2026-12-28T03:00:00'}),c({idMemberMembership:22,name:'Pop Pass (Cartão de credito)',membershipStatus:'in queue',valueNextMonth:300,nextCharge:'2027-02-04T00:00:00'})]);
  // Cobrança era hoje (espelho de ontem) e a renovação foi estornada: fora.
  ms('33','Cris',[c({idMemberMembership:31,nextCharge:'2026-12-07T00:00:00'})]);
  sql.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,membership_name,sale_date,start_date,sale_value,removed,raw_json) VALUES('bike','s33','1','33','Plano recorrente 8 aulas','2026-12-07T00:00:00','2026-12-08T00:00:00',169.9,0,?)").run(JSON.stringify({item:{idMembershipRenewed:31}}));
  sql.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,amount,payment_type,canceled,sale_removed) VALUES('bike','r33','s33',169.9,'CartaoCredito',1,0)").run();
  // Cobrança era hoje e a renovação aconteceu: próxima em 07/01.
  ms('34','Duda',[c({idMemberMembership:41,valueNextMonth:216,name:'Plano recorrente 12 aulas',nextCharge:'2026-12-07T00:00:00'})]);
  sql.prepare("INSERT INTO evo_member_contract_sales(unit,id_sale,id_sale_item,evo_member_id,membership_name,sale_date,start_date,sale_value,removed,raw_json) VALUES('bike','s34','1','34','Plano recorrente 12 aulas','2026-12-07T00:00:00','2026-12-08T00:00:00',216,0,?)").run(JSON.stringify({item:{idMembershipRenewed:41}}));
  sql.prepare("INSERT INTO evo_sale_receivables(unit,id_receivable,id_sale,amount,payment_type,canceled,sale_removed) VALUES('bike','r34','s34',216,'CartaoCredito',0,0)").run();
  // Contrato vencido ou cancelado não entra.
  ms('35','Eva',[c({idMemberMembership:51,membershipStatus:'canceled',nextCharge:'2026-12-15T00:00:00'}),c({idMemberMembership:52,membershipStatus:'expired',nextCharge:'2026-12-16T00:00:00'})]);
  const out=await renewalForecast(d1(sql),['bike'],'2026-12-07','2027-01-31');
  assert.deepEqual(out.map(x=>[x.d,x.m,x.n,x.v]),[['2026-12-20','Ana Teste','Plano recorrente 8 aulas',169.9],['2027-01-07','Duda Teste','Plano recorrente 12 aulas',216],['2027-01-20','Ana Teste','Plano recorrente 8 aulas',169.9]]);
});

test('contratos adicionais (ex.: massagem) vêm marcados à parte e não se confundem com contrato ativo',async()=>{
  const sql=seed();
  sql.exec("CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,memberships_json TEXT)");
  sql.prepare("INSERT INTO evo_member_master VALUES('bike','1',1,'{}',?)").run(JSON.stringify([{name:'Cadeira de massagem ',flAdditionalMembership:true,membershipStatus:'active'},{name:'Plano recorrente 12 aulas',flAdditionalMembership:false,membershipStatus:'active'}]));
  const c=sql.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,category_id,membership_name,membership_status,end_date,sale_date,raw_json,synced_at) VALUES(?,?,?,?,?,?,?,?,?,'2026-12-05 08:00:00')");
  c.run('bike','1','a1',null,'Cadeira de massagem','1','2099-01-01','2026-12-02T00:00:00','{}');
  c.run('bike','2','a2',null,'Contrato adicional Massagem ','1','2099-01-01','2026-12-02T00:00:00','{}');
  const r=await salesDashboard(d1(sql),{units:['bike','gym'],from:'2026-12-01',to:'2026-12-05'});
  const by=n=>r.active.find(a=>a.n===n);
  assert.equal(by('Cadeira de massagem').add,1,'marcado pela EVO');
  assert.equal(by('Contrato adicional Massagem').add,1,'pelo nome, mesmo sem o espelho de alunos');
  assert.equal(by('Plano recorrente 12 aulas').add,undefined);
  // Sem a tabela do espelho de alunos a página continua abrindo.
  const r2=await salesDashboard(d1(seed()),{units:['bike'],from:'2026-12-01',to:'2026-12-05'});
  assert.ok(r2.active.every(a=>!a.add));
});

test('canibalismo: aluno de TotalPass/Wellhub que depois comprou plano pago nosso',async()=>{
  const sql=seed();
  const c=sql.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,category_id,membership_name,membership_status,end_date,sale_date,raw_json,synced_at) VALUES(?,?,?,?,?,'expired',NULL,?,?,'2026-12-05 08:00:00')");
  let k=0;const add=(u,id,cat,n,d,v)=>c.run(u,id,'cv'+(k++),cat,n,d,JSON.stringify({saleValue:v,name:'Aluno '+id}));
  // 50: TotalPass, aula avulsa paga (não conta), depois plano recorrente pago => converte.
  add('bike','50','5','TOTALPASS','2026-09-01T10:00:00',0);add('bike','50',null,'Aula Avulsa (Período especial)','2026-09-10T10:00:00',30);
  add('bike','50',null,'Plano recorrente 8 aulas','2026-11-20T10:00:00',169.9);add('bike','50',null,'Plano recorrente 8 aulas','2026-12-20T10:00:00',169.9);
  // 51: Wellhub e só aula avulsa paga => não converte, mas entra em "só avulsa".
  add('bike','51','4','WELLHUB (GYMPASS)','2026-10-01T10:00:00',0);add('bike','51',null,'Aula Avulsa','2026-10-02T10:00:00',60);
  // 52: plano nosso antes do agregador, nada depois => não converte.
  add('bike','52',null,'Pacote 12 Aulas','2026-05-01T10:00:00',264);add('bike','52','5','TOTALPASS','2026-06-01T10:00:00',0);
  // 53: Wellhub, plano de valor zero (parceria) não conta; depois Pop Pass pago => converte, origem Wellhub.
  add('gym','53','4','WELLHUB (GYMPASS)','2026-08-01T10:00:00',0);add('gym','53','1','Pacote 8 Aulas (Parceria)','2026-08-15T10:00:00',0);add('gym','53',null,'Pop Pass (Agregadores)','2026-09-01T10:00:00',149.9);
  // Tipo pela ficha EVO dos alunos atuais: valor da próxima mensalidade => recorrente (mesmo sem "recorrente" no nome).
  sql.exec("CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,memberships_json TEXT)");
  sql.prepare("INSERT INTO evo_member_master VALUES('bike','99',1,'{}',?)").run(JSON.stringify([{name:'Plano recorrente 8 aulas',valueNextMonth:0,membershipStatus:'expired'},{name:'Plano recorrente 8 aulas ',valueNextMonth:169.9,membershipStatus:'active'},{name:'Pacote 12 Aulas',valueNextMonth:0,membershipStatus:'active'}]));
  sql.prepare("INSERT INTO evo_member_master VALUES('gym','98',1,'{}',?)").run(JSON.stringify([{name:'Pop Pass (Agregadores)',valueNextMonth:149.9,membershipStatus:'active'}]));
  const r=await aggregatorConversions(d1(sql),['bike','gym']);
  const ids=r.list.map(x=>x.m).sort();
  assert.deepEqual(ids,['Aluno 50','Aluno 53']);
  const a=r.list.find(x=>x.m==='Aluno 50');
  assert.equal(a.o,'TotalPass');assert.equal(a.n,'Plano recorrente 8 aulas');assert.equal(a.v,169.9);assert.equal(a.d.slice(0,10),'2026-11-20');assert.equal(a.days,80);assert.equal(a.back,0);
  assert.equal(r.list.find(x=>x.m==='Aluno 53').o,'Wellhub');
  assert.equal(a.t,'recorrente');assert.equal(r.list.find(x=>x.m==='Aluno 53').t,'recorrente','Pop Pass é recorrente pelo dado da EVO');
  assert.equal(r.onlyAvulsa.bike,1);assert.ok(r.users.bike>=3);
  assert.equal(aggregatorOrigin(null,'Pop Pass (Agregadores)'),null);assert.equal(aggregatorOrigin(null,'Aula Avulsa Totalpass'),'TotalPass');
  assert.equal(isOwnPlan('Experimental Manhã'),false);assert.equal(isOwnPlan('Plano recorrente Pop Pass'),true);
  const d=await salesDashboard(d1(sql),{units:['bike','gym'],from:'2026-11-01',to:'2026-11-30'});
  assert.equal(d.conversions.list.length,2);
});

test('tipo do contrato: pacote quando a EVO nunca traz próxima mensalidade; sem ficha, sem tipo',async()=>{
  const sql=seed();
  const c=sql.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,category_id,membership_name,membership_status,end_date,sale_date,raw_json,synced_at) VALUES('bike',?,?,?,?,'expired',NULL,?,?,'2026-12-05 08:00:00')");
  c.run('60','t1','5','TOTALPASS','2026-01-01T10:00:00','{}');c.run('60','t2',null,'Pacote 12 Aulas','2026-02-01T10:00:00',JSON.stringify({saleValue:264,name:'Aluno 60'}));
  c.run('61','t3','4','WELLHUB (GYMPASS)','2026-01-01T10:00:00','{}');c.run('61','t4',null,'Pacote Especial Inverno','2026-02-01T10:00:00',JSON.stringify({saleValue:200,name:'Aluno 61'}));
  sql.exec("CREATE TABLE evo_member_master(unit TEXT,evo_member_id TEXT,is_current INTEGER,personal_json TEXT,memberships_json TEXT)");
  sql.prepare("INSERT INTO evo_member_master VALUES('bike','99',1,'{}',?)").run(JSON.stringify([{name:'Pacote 12 Aulas',valueNextMonth:0}]));
  const r=await aggregatorConversions(d1(sql),['bike']);
  assert.equal(r.list.find(x=>x.m==='Aluno 60').t,'pacote');
  assert.equal(r.list.find(x=>x.m==='Aluno 61').t,null);
});
