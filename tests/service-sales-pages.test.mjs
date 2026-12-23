// Sincronização agendada de vendas: lê várias páginas de 100 no mesmo horário (antes lia só 1).
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {scheduledServiceSales,serviceSalesAdmin,SALES_PAGES_PER_RUN} from '../lib/service-sales-sync.mjs';
const sql=new DatabaseSync(':memory:');
const stmt=(q,a=[])=>({bind:(...v)=>stmt(q,v),first:async()=>sql.prepare(q).get(...a)||null,all:async()=>({results:sql.prepare(q).all(...a)}),
 run:async()=>{const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes)}}}});
const env={DB:{prepare:q=>stmt(q),batch:async l=>{for(const s of l)await s.run()}}};
sql.exec(`CREATE TABLE evo_sync_schedules(unit TEXT,kind TEXT,times_json TEXT);
CREATE TABLE evo_request_log(unit TEXT,purpose TEXT,method TEXT,endpoint TEXT,status INTEGER,ok INTEGER);`);
const now=new Date(),hm=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
const dow=new Date(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(now)+'T12:00:00Z').getUTCDay();
sql.prepare('INSERT INTO evo_sync_schedules VALUES(?,?,?)').run('bike','service_sales',JSON.stringify([hm]));
sql.prepare('INSERT INTO evo_sync_schedules VALUES(?,?,?)').run('bike','service_sales_days',JSON.stringify([dow]));
const sale=n=>({idSale:n,idMember:5000+n,saleDate:'2026-12-22T10:00:00',saleItens:[{idSaleItem:1,idMembership:7,item:'Contrato - Plano Mensal',membershipStartDate:'2027-01-11T00:00:00'}],receivables:[]});
const pages=[100,100,30],skips=[];
globalThis.fetch=async url=>{const u=new URL(String(url));const skip=Number(u.searchParams.get('skip'));skips.push(skip);const i=skip/100;
 return new Response(JSON.stringify(Array.from({length:pages[i]||0},(_,k)=>sale(skip+k+1))),{status:200})};
await scheduledServiceSales(env,async()=>({dns:'x',token:'y'}));
assert.deepEqual(skips,[0,100,200],'três páginas no mesmo horário');
const run=sql.prepare('SELECT status,next_skip,requests FROM evo_service_sales_sync_runs').get();
assert.deepEqual({...run},{status:'done',next_skip:230,requests:3});
assert.equal(sql.prepare("SELECT COUNT(*) n FROM evo_member_contract_sales WHERE start_date LIKE '2027-01-11%'").get().n,230);
assert.ok(SALES_PAGES_PER_RUN>=3);
// Central de Automação: o histórico vem linha a linha (últimas execuções).
const res=await serviceSalesAdmin(new Request('https://x.test/admin/service-sales?unit=bike'),env,new URL('https://x.test/admin/service-sales?unit=bike'),async()=>({}));
const body=await res.json();
assert.equal(body.ok,true);assert.ok(Array.isArray(body.runs));
assert.deepEqual(body.runs.map(r=>[r.status,r.saved,r.requests]),[['done',0,3]]);
console.log('PASS service-sales-pages');
