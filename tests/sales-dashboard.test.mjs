import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {salesDashboard,salesUnits,validateRange,isAggregator} from '../lib/sales-dashboard.mjs';

// Adaptador mínimo com a mesma interface do D1 (prepare/bind/all/run) sobre SQLite em memória.
export function d1(sqlite){return {prepare(sql){let args=[];const st={bind(...a){args=a;return st},async all(){return {results:sqlite.prepare(sql).all(...args)}},async run(){sqlite.prepare(sql).run(...args);return {meta:{}}},async first(){return sqlite.prepare(sql).get(...args)??null}};return st}}}

export function seed(){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE evo_member_contracts(unit TEXT,evo_member_id TEXT,contract_key TEXT,id_membership TEXT,id_member_membership TEXT,category_id TEXT,membership_name TEXT,membership_status TEXT,start_date TEXT,end_date TEXT,cancel_date TEXT,sale_date TEXT,is_additional INTEGER,raw_json TEXT,source_run_id TEXT,synced_at TEXT);
  CREATE TABLE evo_member_service_sales(unit TEXT,id_sale TEXT,id_sale_item TEXT,evo_member_id TEXT,id_prospect TEXT,id_service TEXT,service_name TEXT,sale_date TEXT,quantity INTEGER,removed INTEGER,raw_json TEXT,synced_at TEXT);
  CREATE TABLE evo_students(unit TEXT,evo_member_id TEXT,display_name TEXT,membership_status TEXT,fitcoins REAL,is_current INTEGER,last_run TEXT,updated_at TEXT);`);
  const c=db.prepare("INSERT INTO evo_member_contracts(unit,evo_member_id,contract_key,category_id,membership_name,membership_status,end_date,sale_date,raw_json,synced_at) VALUES(?,?,?,?,?,?,?,?,?,'2026-12-05 08:45:57')");
  c.run('bike','1','k1',null,'Plano recorrente 12 aulas','1','2099-01-01','2026-12-02T00:00:00',JSON.stringify({saleValue:216,name:'Ana Rodrigues'}));
  c.run('gym','2','k2',null,'Plano recorrente 12 aulas','1','2099-01-01','2026-12-03T00:00:00',JSON.stringify({saleValue:168,name:'Bruno Lima'}));
  c.run('bike','3','k3','5','TOTALPASS','1','2099-01-01','2026-12-01T00:00:00',JSON.stringify({saleValue:0,name:'Carla'}));
  c.run('bike','4','k4',null,'Plano recorrente 8 aulas','expired','2026-11-01','2026-10-01T00:00:00',JSON.stringify({saleValue:169.9,name:'Diego'}));
  c.run('gym','5','k5',null,'Plano recorrente 8 aulas','1','2026-11-30','2026-11-01T00:00:00',JSON.stringify({saleValue:128}));
  const s=db.prepare("INSERT INTO evo_member_service_sales(unit,id_sale,id_sale_item,evo_member_id,service_name,sale_date,quantity,removed,raw_json,synced_at) VALUES(?,?,?,?,?,?,1,?,?,'2026-12-05 02:15:55')");
  s.run('bike','10','1','1','Aula Avulsa','2026-12-04T21:16:01',0,JSON.stringify({item:{saleValue:20}}));
  s.run('bike','11','1',null,'Experimental horário Livre','2026-12-04T10:00:00',0,JSON.stringify({item:{saleValue:25}}));
  s.run('bike','12','1','1','Aula Avulsa','2026-12-04T11:00:00',1,JSON.stringify({item:{saleValue:99}}));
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
  assert.equal(r.contracts.length,3);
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
  assert.deepEqual(key,['bike:Plano recorrente 12 aulas:1','bike:TOTALPASS:1','gym:Plano recorrente 12 aulas:1']);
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
